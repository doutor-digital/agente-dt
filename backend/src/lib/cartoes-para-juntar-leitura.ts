/**
 * A LEITURA do «Cartões para juntar»: só GET no Kommo, nenhuma escrita. Usada pelo worker (seco/ligado) e pelo relatório sob demanda
 * (que vale também para Caxias e Petrópolis). Regras do que conta como duplicado em `cartoes-para-juntar.ts`.
 *
 * Como acha o duplicado «novo × velho» (o caso comum, medido em 02/12/2026): lê os cartões ABERTOS criados na janela, pega o telefone
 * de cada contato e, para cada telefone, procura os contatos da conta com aquele número (`buscarContatosPorTelefone`, a busca de
 * texto do Kommo) e os cartões deles. O Kommo compara telefone como TEXTO: a busca vai pelos 8 últimos dígitos e o resultado é
 * conferido de novo aqui com DDD (`chaveDoTelefone`), então número de outra cidade nunca entra.
 *
 * Gentil com a conta (ela é dividida com o atendimento da Sofia): no máximo `maxBuscas` buscas por telefone por leitura, com pausa
 * entre elas, e só nos telefones de cartões abertos criados na janela. Limite conhecido: lê só o 1º telefone de cada contato (`telefonesDosContatos`);
 * contato com 2 números pode perder o par pelo segundo. O que passar do teto fica para a leitura seguinte.
 */
import type { KommoClient, KommoLead, KommoPipeline } from '../services/kommo.service.js';
import { cartaoAberto, etapasDeEntrada } from './entrada-automatica.js';
import { TAG_JUNTAR, agruparParaJuntar, chaveDoTelefone, erroSemDados, type CartaoParaAgrupar, type GrupoParaJuntar } from './cartoes-para-juntar.js';

export type PortaDeLeitura = Pick<KommoClient, 'listLeadsNaJanela' | 'contatosBasicos' | 'listPipelines' | 'buscarContatosPorTelefone' | 'listLeadsPorIds'>;

export interface OpcoesDeLeitura {
  dias: number;
  /** teto de buscas por telefone (cada uma é uma chamada ao Kommo) */
  maxBuscas: number;
  agora: number;
  /** de onde começa a rodar a lista de telefones (o worker gira esse ponto a cada rodada: o teto de buscas não pode olhar sempre os mesmos) */
  inicio?: number;
  /** pausa entre as buscas; o teste zera */
  pausa?: (ms: number) => Promise<void>;
}

export interface Leitura {
  grupos: GrupoParaJuntar[];
  /** cartões abertos criados na janela que foram lidos */
  lidos: number;
  truncado: boolean;
  buscasFeitas: number;
  /** uma busca por telefone falhou (429, rede): o resultado é PARCIAL e a leitura parou de buscar */
  buscaInterrompida: boolean;
  /** classe + status do erro da busca (nunca a mensagem: ela leva o telefone) */
  avisoDaBusca: string | null;
  /** telefones que ficaram sem busca por causa do teto */
  telefonesSemBusca: number;
  /** início da janela (epoch s) */
  desde: number;
  /** os cartões abertos criados na janela (a qualidade — nome e origem — é medida sobre eles) */
  abertosDaJanela: KommoLead[];
}

const PAUSA_MS = 220;
const dormir = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const contatosDe = (l: KommoLead): number[] => (l._embedded?.contacts ?? []).map((c) => c.id);
const temAEtiqueta = (l: KommoLead): boolean => (l._embedded?.tags ?? []).some((t) => t.name === TAG_JUNTAR);

export async function lerGruposParaJuntar(kommo: PortaDeLeitura, op: OpcoesDeLeitura): Promise<Leitura> {
  const pausa = op.pausa ?? dormir;
  const desde = op.agora - op.dias * 86400;
  const funis: KommoPipeline[] = await kommo.listPipelines();
  const entrada = etapasDeEntrada(funis);

  const { leads, truncado } = await kommo.listLeadsNaJanela('created_at', desde, op.agora, 8, true);
  const abertos = leads.filter((l) => cartaoAberto(l, entrada));

  const basicos = await kommo.contatosBasicos([...new Set(abertos.flatMap(contatosDe))]);
  const telPorContato = new Map([...basicos].flatMap(([id, c]) => (c.telefone ? [[id, c.telefone] as const] : [])));
  const cartoes = new Map<number, CartaoParaAgrupar>();
  const recentes = new Set<number>();
  const telefoneBruto = new Map<string, string>(); // chave → um telefone cru para a busca
  for (const l of abertos) {
    const chaves: string[] = [];
    for (const cid of contatosDe(l)) {
      const tel = telPorContato.get(cid);
      const k = chaveDoTelefone(tel);
      if (tel && k) {
        chaves.push(k);
        if (!telefoneBruto.has(k)) telefoneBruto.set(k, tel);
      }
    }
    cartoes.set(l.id, { leadId: l.id, pipelineId: l.pipeline_id, statusId: l.status_id, criadoEm: l.created_at ?? 0, contatoIds: contatosDe(l), chaves, nomes: contatosDe(l).flatMap((id) => basicos.get(id)?.nome ?? []), jaEtiquetado: temAEtiqueta(l) });
    recentes.add(l.id);
  }

  // irmãos MAIS VELHOS: contatos da conta com o mesmo telefone e os cartões abertos deles
  const todas = [...telefoneBruto.keys()];
  const deslocamento = todas.length ? (op.inicio ?? 0) % todas.length : 0;
  const chavesABuscar = [...todas.slice(deslocamento), ...todas.slice(0, deslocamento)];
  let buscasFeitas = 0;
  let buscaInterrompida = false;
  let avisoDeBusca: string | null = null;
  const irmaosDeContato = new Map<number, { chaves: Set<string> }>();
  const leadIdsParaLer = new Set<number>();
  for (const k of chavesABuscar) {
    if (buscasFeitas >= op.maxBuscas) break;
    buscasFeitas++;
    if (buscasFeitas > 1) await pausa(PAUSA_MS);
    const bruto = telefoneBruto.get(k)!;
    let achados: Awaited<ReturnType<PortaDeLeitura['buscarContatosPorTelefone']>>;
    try {
      achados = await kommo.buscarContatosPorTelefone(bruto.replace(/\D+/g, '').slice(-8), 50);
    } catch (err) {
      // a mensagem do erro leva o telefone buscado, então nem vai para o log: devolve o PARCIAL e para de buscar (429 não se insiste)
      buscaInterrompida = true;
      avisoDeBusca = erroSemDados(err);
      break;
    }
    for (const c of achados) {
      // a busca é de texto: confere de novo, com DDD, que é a MESMA linha
      if (!c.telefones.some((t) => chaveDoTelefone(t) === k)) continue;
      const m = irmaosDeContato.get(c.id) ?? { chaves: new Set<string>() };
      m.chaves.add(k);
      irmaosDeContato.set(c.id, m);
      for (const id of c.leadIds) if (!cartoes.has(id)) leadIdsParaLer.add(id);
    }
  }

  if (leadIdsParaLer.size > 0) {
    const velhos = (await kommo.listLeadsPorIds([...leadIdsParaLer], { contatos: true })).filter((l) => cartaoAberto(l, entrada));
    const faltam = [...new Set(velhos.flatMap(contatosDe))].filter((id) => !basicos.has(id));
    const nomesExtras = faltam.length ? await kommo.contatosBasicos(faltam) : new Map<number, { nome: string | null; telefone: string | null }>();
    for (const l of velhos) {
      const chaves = new Set<string>();
      for (const cid of contatosDe(l)) for (const k of irmaosDeContato.get(cid)?.chaves ?? []) chaves.add(k);
      if (chaves.size === 0) continue;
      cartoes.set(l.id, {
        leadId: l.id, pipelineId: l.pipeline_id, statusId: l.status_id, criadoEm: l.created_at ?? 0, contatoIds: contatosDe(l), chaves: [...chaves],
        nomes: contatosDe(l).flatMap((id) => (basicos.get(id) ?? nomesExtras.get(id))?.nome ?? []), jaEtiquetado: temAEtiqueta(l),
      });
    }
  }

  // só interessa o grupo em que há cartão da janela: duplicado velho×velho é da faxina, não desta lista
  const grupos = agruparParaJuntar([...cartoes.values()]).filter((g) => g.cartoes.some((c) => recentes.has(c.leadId)));
  return { grupos, lidos: abertos.length, truncado, buscasFeitas, buscaInterrompida, avisoDaBusca: avisoDeBusca, telefonesSemBusca: Math.max(0, chavesABuscar.length - buscasFeitas), desde, abertosDaJanela: abertos };
}
