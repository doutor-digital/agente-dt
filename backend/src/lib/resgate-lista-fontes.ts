/**
 * De onde sai cada grupo da lista de resgate (01/12/2026). Só LÊ: Kommo e franquia. Nada é escrito em cartão, paciente ou etapa.
 *
 *  Kommo (o cartão traz o id e o telefone do contato — identidade exata):
 *   - lead-perdido       cartão CRIADO nos últimos 7 dias (e há mais de 24 h: a Sofia ainda está na conversa de quem chegou hoje) que está em PERDIDO
 *   - lead-semana        cartão criado nos últimos 7 dias (há mais de 24 h), ABERTO em entrada/qualificação/espera, sem consulta no cartão
 *   - nao-compareceu     cartão em NÃO COMPARECEU com «◷ Data da Consulta» nos últimos N dias (padrão 90)
 *   - avaliou-nao-fechou cartão em COMPARECEU ou EM NEGOCIAÇÃO com consulta nos últimos N dias, sem «✓ Fechou tratamento» nem «⚕ Tratamento fechado»
 *     (a mesma regra que o João já usou nas listas da 3C: «agendou e não fechou»)
 *   - confirmar          cartão em AGENDADO com «◷ Data da Consulta» de hoje até hoje + `confDias` (só a PRÉ-seleção: quem decide a data e a hora é a franquia)
 *  Franquia:
 *   - CONF e FALTOU (a decisão é da AGENDA da franquia, lida pelo `idClient` EXATO do cartão — o «⚙ idClient (franquia)» do cartão ou o vínculo que a Sofia gravou ao marcar; nunca por nome):
 *     a pessoa do cartão vai com a agenda dela e quem decide `ag`, `df`, «a próxima consulta futura», «remarcou» e «compareceu» é `montarLista`. Sem `idClient`, sem franquia ou
 *     com o cadastro de OUTRO telefone, a pessoa fica de fora (regra 6: sem `ag` válido não é CONF nem FALTOU).
 *   - fechou-nao-iniciou tratamento com status «não iniciado», criado entre 3 e N dias atrás. Identidade: o `idClient` da franquia (`crm:<id>`); o telefone
 *     vem do cadastro desse id (`GET /clients/{id}`), nunca de busca por nome.
 *
 *  FICA FORA (a decisão é do cartão do Kommo, a mesma da lista de recuperação): etiqueta de não contatar/currículo/fora do escopo, «✓ Opt-out WhatsApp»,
 *  motivo de perda encerrado (os dois campos ⊘ e o motivo nativo), ◷ Retomar em (hoje ou futuro) e consulta futura no cartão. Quem vem da franquia
 *  só entra com telefone válido no cadastro e se NENHUM cartão do Kommo que esse telefone achar a tirar (as MESMAS regras); quem não tem cartão nenhum não tem marca de «não quer contato» em lugar nenhum e entra. Na dúvida (telefone ausente ou inválido, Kommo fora) fica de fora.
 *
 *  NÃO ENTRA, e é contado à parte: avaliação/exame desmarcado ou faltoso que só existe na AGENDA da franquia. A agenda traz o nome do paciente e não o
 *  `idClient`; casar por nome com um cadastro (ou com um cartão) é palpite que vira dado permanente. Quem confere o seco vê o tamanho do que ficou de fora.
 */
import type { KommoClient, KommoLead } from '../services/kommo.service.js';
import { caixinhaMarcada } from '../services/kommo.service.js';
import { SPINE_STATUS, somarDias, type SpineSchedule, type SpineTreatment } from '../services/spine.service.js';
import { dataLocalISO } from './feriados.js';
import { CAMPOS_SYNC, normalizar } from './franquia-sync.js';
import { ETAPA, type Funil } from './franquia-move.js';
import type { Funis } from './franquia-sync-worker.js';
import { epochDoValor, valorDoCampo } from './ponte-fila.js';
import { contatoPrincipal, cartaoMostraConsulta, pessoaDoCartao, porQueNaoTocar, type MotivosNativos } from './rotina-nucleo.js';
import { CONF_DIAS_PADRAO, ORIGENS, chaveDoTelefone, telefoneDaLista, variantesDoTelefone, type AgendamentoDaPessoa, type Candidato, type Origem } from './resgate-lista.js';

const DIA_S = 86_400;
const ID_PERDIDO = 143;
/** Páginas de 250 cartões lidas por etapa (mais recentes primeiro): o resgate não varre a conta inteira. */
const PAGINAS_POR_ETAPA = 3;
const PAGINAS_DA_SEMANA = 4;
/** Tratamentos «não iniciado» conferidos por unidade (uma chamada de cadastro e uma de telefone cada). */
const TRATAMENTOS_CONFERIDOS = 60;
const PAUSA_MS = 250;
/** O ritmo próprio da rotina no Kommo: no máximo ~2 chamadas por segundo (o limitador do processo, compartilhado com a Sofia, deixa 5,5/s: a rotina não pode ocupar tudo). */
export const RITMO_KOMMO_MS = 500;
/** Pessoas conferidas (outros cartões) por vez, e quantas conferências no máximo por lista, como múltiplo do teto: o corte do teto vem DEPOIS das exclusões, com este freio. */
const LOTE_DE_CONFERENCIA = 20;
const CONFERENCIAS_POR_VAGA = 2;

export type KommoDaLista = Pick<KommoClient, 'listLeadsNaJanela' | 'listLeadsPorEtapa' | 'listLossReasons' | 'contatosBasicos' | 'listLeadsPorTelefone' | 'leadsDoContato' | 'listLeadsPorIds'>;

export interface ClienteDaFranquia {
  whatsapp: string | null;
  agendamentos?: ReadonlyArray<{
    idStatus: number | null;
    dateAttendanceUtc: string | null;
    idSchedule?: number | null;
    categoryName?: string | null;
    /** dia e hora NO FUSO DA UNIDADE (a franquia já devolve assim): viram o `ag` */
    dayLocal?: string | null;
    timeLocal?: string | null;
  }>;
  tratamentos?: ReadonlyArray<{ idTreatment: number | null; statusName: string | null }>;
}

export interface FranquiaDaLista {
  tratamentos(): Promise<{ ok: boolean; erro?: string; truncada?: boolean; tratamentos: SpineTreatment[] }>;
  /** o cadastro do `idClient`: WhatsApp, agenda e tratamentos dele (a mesma resposta traz tudo); `null` = a franquia não conhece esse id; erro da API lança */
  cliente(idClient: number): Promise<ClienteDaFranquia | null>;
  agenda(de: string, ate: string): Promise<{ ok: boolean; truncada?: boolean; agendamentos: SpineSchedule[] }>;
}

export interface EntradaDaColeta {
  agora: Date;
  tz: string;
  /** janela dos fatos antigos (consulta, fechamento), em dias */
  dias: number;
  /** teto da lista: a coleta lê um pouco além disto (a lista corta depois, depois de tirar repetidos) */
  maximo: number;
  funis: Funis | null;
  kommo: KommoDaLista;
  /** sem franquia na unidade = só o Kommo */
  franquia: FranquiaDaLista | null;
  /** o CONF olha de hoje até hoje + isto (dias); sem ele, `CONF_DIAS_PADRAO` */
  confDias?: number;
  /** o `idClient` da franquia que o cartão JÁ SABE (campo «⚙ idClient» ou vínculo da Sofia); null = não sabe. Sem este resolvedor, CONF e FALTOU não saem. */
  idClientDoCartao?: (lead: KommoLead) => Promise<number | null>;
  pausaMs?: number;
  /** intervalo mínimo entre duas chamadas da rotina ao Kommo; sem ele vale `pausaMs` (0 no teste desliga) e, sem os dois, `RITMO_KOMMO_MS` */
  ritmoMs?: number;
  /**
   * Aceita a lista SEM o grupo da franquia quando a FRANQUIA está fora do ar (lista de tratamentos incompleta, cadastros sem conferir). Falso (o padrão): isso derruba a
   * rodada, que tenta de novo daqui a pouco — o grupo de maior prioridade não pode sumir do dia sem ninguém ver. O worker liga depois de 2 falhas DA FRANQUIA.
   */
  toleraFranquia?: boolean;
  /**
   * O mesmo para o KOMMO (sem funil, motivos de perda ilegíveis, outros cartões sem conferir, busca por telefone falhando). Separado de propósito: a franquia cair não
   * pode fazer o Kommo passar a ser tolerado. O worker liga depois de 2 falhas DO KOMMO.
   */
  toleraKommo?: boolean;
}

export interface Coleta {
  candidatos: Candidato[];
  /** quem ficou de fora e por quê (só contagem; nunca nome nem telefone) */
  fora: Record<string, number>;
  /** a agenda da franquia que não entra por falta de id exato (avaliação e exame desmarcados/faltosos nos últimos 14 dias) */
  foraSemIdExato: { avaliacao: number; exame: number } | null;
  avisos: string[];
  /** do grupo da franquia: quantos NÃO tinham cartão no Kommo nem pelo telefone com 9 nem sem (entram: não há marca de «não quer contato» em lugar nenhum) */
  franquiaSemCartao?: number;
}

const conta = (m: Record<string, number>, k: string, n = 1) => void (m[k] = (m[k] ?? 0) + n);
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

const diaDoEpoch = (s: number, tz: string): string => dataLocalISO(new Date(s * 1000), tz);

/** Cartão que já fechou o tratamento (o «não fechou» não vale): «✓ Fechou tratamento» marcado ou «⚕ Tratamento fechado» preenchido. */
export function cartaoFechouTratamento(lead: Pick<KommoLead, 'custom_fields_values'>): boolean {
  const f = valorDoCampo(lead.custom_fields_values, CAMPOS_SYNC.FECHOU_TRAT);
  if (caixinhaMarcada(f) || /^\s*sim\s*$/i.test(String(f ?? ''))) return true;
  const t = String(valorDoCampo(lead.custom_fields_values, CAMPOS_SYNC.TRAT_FECHADO) ?? '').trim();
  return t !== '' && t !== 'false' && t !== '0';
}

/** O dia (AAAA-MM-DD, no fuso da unidade) da «◷ Data da Consulta» do cartão, ou null. */
export function diaDaConsultaNoCartao(lead: Pick<KommoLead, 'custom_fields_values'>, tz: string): string | null {
  const s = epochDoValor(valorDoCampo(lead.custom_fields_values, CAMPOS_SYNC.DATA_CONSULTA));
  return s === null ? null : diaDoEpoch(s, tz);
}

interface DoCartao {
  lead: KommoLead;
  origem: Origem;
  dt: string;
}

/** Os cartões do Kommo que entram (antes de buscar nome e telefone). */
async function cartoesDoKommo(e: EntradaDaColeta, motivosNativos: MotivosNativos | null, coleta: Coleta): Promise<DoCartao[]> {
  const { kommo, funis, tz, agora } = e;
  const agoraEpoch = Math.floor(agora.getTime() / 1000);
  const hoje = dataLocalISO(agora, tz);
  const ate = somarDias(hoje, -1);
  const desde = somarDias(hoje, -e.dias);
  const lidos: DoCartao[] = [];
  const etapa = (nome: string): number | null => funis?.idDe('COMERCIAL' as Funil, nome)?.statusId ?? null;
  if (!funis) {
    // sem o funil COMERCIAL (a leitura das etapas falhou ou a conta mudou) o Kommo inteiro some da lista: não é uma lista, é um dia perdido
    if (!e.toleraKommo) throw new Error('kommo: sem o funil COMERCIAL — a lista sairia sem os grupos do Kommo');
    coleta.avisos.push('sem-funil');
    return lidos;
  }
  const tira = (lead: KommoLead, soNaoContatar = false): string | null => {
    const r = porQueNaoTocar(lead, { agora: agoraEpoch, tz, pausarIaFieldId: null, conferirMotivoMorto: true, motivosNativos, soNaoContatar });
    return r ? r.codigo : null;
  };

  // 1. os cartões da semana: criados entre 7 dias e 24 h atrás
  const semana = await kommo.listLeadsNaJanela('created_at', agoraEpoch - 7 * DIA_S, agoraEpoch - DIA_S, PAGINAS_DA_SEMANA, true);
  if (semana.truncado) coleta.avisos.push('semana-truncada');
  const abertas = new Set([etapa(ETAPA.INC), etapa(ETAPA.QUALIFICACAO), etapa(ETAPA.ESPERA)].filter((x): x is number => x !== null));
  for (const lead of semana.leads) {
    if (lead.pipeline_id !== funis.comercialId) {
      conta(coleta.fora, 'outro-funil');
      continue;
    }
    const dt = diaDoEpoch(lead.created_at ?? agoraEpoch, tz);
    let origem: Origem | null = null;
    if (lead.status_id === ID_PERDIDO) origem = 'lead-perdido';
    else if (abertas.has(lead.status_id)) origem = cartaoMostraConsulta(lead) ? null : 'lead-semana';
    if (!origem) {
      conta(coleta.fora, 'semana-etapa-ou-consulta');
      continue;
    }
    const porque = tira(lead);
    if (porque) conta(coleta.fora, porque);
    else lidos.push({ lead, origem, dt });
  }

  // 2. os cartões que foram à consulta (ou faltaram) e não fecharam
  const etapas: Array<[string, Origem]> = [[ETAPA.NAO_COMPARECEU, 'nao-compareceu'], [ETAPA.COMPARECEU, 'avaliou-nao-fechou'], [ETAPA.NEGOCIACAO, 'avaliou-nao-fechou']];
  for (const [nome, origem] of etapas) {
    const statusId = etapa(nome);
    if (statusId === null) {
      coleta.avisos.push(`sem-etapa:${nome}`);
      continue;
    }
    for (let page = 1; page <= PAGINAS_POR_ETAPA; page++) {
      const lote = await kommo.listLeadsPorEtapa(funis.comercialId, statusId, 250, page, true, 'desc');
      for (const lead of lote) {
        const dia = diaDaConsultaNoCartao(lead, tz);
        if (!dia) {
          conta(coleta.fora, 'sem-data-da-consulta');
          continue;
        }
        if (dia < desde || dia > ate) {
          conta(coleta.fora, 'consulta-fora-da-janela');
          continue;
        }
        if (origem === 'avaliou-nao-fechou' && cartaoFechouTratamento(lead)) {
          conta(coleta.fora, 'ja-fechou');
          continue;
        }
        const porque = tira(lead);
        if (porque) conta(coleta.fora, porque);
        else lidos.push({ lead, origem, dt: dia });
      }
      if (lote.length < 250) break;
      if (page === PAGINAS_POR_ETAPA) coleta.avisos.push(`etapa-truncada:${nome}`);
    }
  }

  // 3. os cartões AGENDADOS dos próximos dias (CONF): a consulta futura é o MOTIVO de estarem aqui, então só valem as travas de «não chamar» (etiqueta, opt-out, motivo encerrado)
  const idAgendado = etapa(ETAPA.AGENDADO);
  if (idAgendado === null) coleta.avisos.push(`sem-etapa:${ETAPA.AGENDADO}`);
  else {
    const ateConf = somarDias(hoje, e.confDias ?? CONF_DIAS_PADRAO);
    for (let page = 1; page <= PAGINAS_POR_ETAPA; page++) {
      const lote = await kommo.listLeadsPorEtapa(funis.comercialId, idAgendado, 250, page, true, 'desc');
      for (const lead of lote) {
        const dia = diaDaConsultaNoCartao(lead, tz);
        if (!dia) {
          conta(coleta.fora, 'sem-data-da-consulta');
          continue;
        }
        if (dia < hoje || dia > ateConf) {
          conta(coleta.fora, 'consulta-fora-da-janela');
          continue;
        }
        const porque = tira(lead, true);
        if (porque) conta(coleta.fora, porque);
        else lidos.push({ lead, origem: 'confirmar', dt: dia });
      }
      if (lote.length < 250) break;
      if (page === PAGINAS_POR_ETAPA) coleta.avisos.push(`etapa-truncada:${ETAPA.AGENDADO}`);
    }
  }
  return lidos;
}

/** A mesma pessoa em dois cartões (mesmo contato) fica uma vez, na origem de maior prioridade. */
function umaVezPorPessoa(itens: DoCartao[], coleta: Coleta): DoCartao[] {
  const ordenados = [...itens].sort((a, b) => ORIGENS[a.origem].ordem - ORIGENS[b.origem].ordem || (a.dt < b.dt ? 1 : a.dt > b.dt ? -1 : 0) || a.lead.id - b.lead.id);
  const vistas = new Set<string>();
  const out: DoCartao[] = [];
  for (const i of ordenados) {
    const p = pessoaDoCartao(i.lead);
    if (vistas.has(p)) {
      conta(coleta.fora, 'mesma-pessoa');
      continue;
    }
    vistas.add(p);
    out.push(i);
  }
  return out;
}


/**
 * Os OUTROS cartões da mesma pessoa (mesmo contato) dos que vão entrar. Quem já tem outro cartão ABERTO (a Sofia ou a equipe está com ele), em GANHO (já é
 * paciente) ou com marca de «não quer contato» (etiqueta, opt-out, motivo encerrado, retomar em, consulta futura) sai: ligar para quem já agendou noutro cartão
 * é o pior erro desta lista. Os cartões que são candidatos desta mesma coleta não contam como «outros». Não conseguir perguntar = a pessoa fica de fora (na dúvida).
 *
 * `admitir` é a PRIMEIRA porta (CONF e FALTOU precisam da agenda da franquia): quem não passa não gasta vaga nem conferência, senão CONF e FALTOU sem agenda tomavam o lugar de A e B.
 * O CORTE DO TETO VEM DEPOIS DAS EXCLUSÕES: confere em lotes, na ordem de prioridade, e para quando já tem `vagas` pessoas que ficam (ou quando gastou
 * `CONFERENCIAS_POR_VAGA` conferências por vaga — o freio de chamadas). Quem sobra sem conferir vira `alem-do-teto`.
 */
async function tirarQuemTemOutroCartao(e: EntradaDaColeta, motivosNativos: MotivosNativos | null, ordenados: DoCartao[], idsLidos: ReadonlySet<number>, vagas: number, coleta: Coleta, admitir: (i: DoCartao) => Promise<boolean>): Promise<DoCartao[]> {
  const agoraEpoch = Math.floor(e.agora.getTime() / 1000);
  const fica: DoCartao[] = [];
  const freio = Math.max(vagas * CONFERENCIAS_POR_VAGA, LOTE_DE_CONFERENCIA);
  let tentados = 0;
  let falhas = 0;
  let proximo = 0;
  while (proximo < ordenados.length && fica.length < vagas && tentados < freio) {
    const lote = ordenados.slice(proximo, proximo + Math.min(LOTE_DE_CONFERENCIA, freio - tentados));
    proximo += lote.length;
    const outrosDe = new Map<number, number[]>();
    const recusados = new Set<number>();
    for (const i of lote) {
      // primeiro a porta barata: quem não tem agenda na franquia nem gasta conferência de outros cartões (o freio) nem vaga
      if (!(await admitir(i))) {
        recusados.add(i.lead.id);
        continue;
      }
      const contato = contatoPrincipal(i.lead);
      if (contato === null) continue;
      tentados++;
      const todos = await e.kommo.leadsDoContato(contato);
      if (todos === null) {
        falhas++;
        outrosDe.set(i.lead.id, [-1]); // marca «não consegui»
        continue;
      }
      // todo cartão que esta coleta leu (inclusive o que perdeu na junção por pessoa) já passou pelas próprias travas: não é «outro»
      const outros = todos.filter((id) => id !== i.lead.id && !idsLidos.has(id));
      if (outros.length > 0) outrosDe.set(i.lead.id, outros);
    }
    const ids = [...new Set([...outrosDe.values()].flat().filter((id) => id > 0))];
    const cartoes = new Map((ids.length ? await e.kommo.listLeadsPorIds(ids) : []).map((l) => [l.id, l] as const));
    for (const i of lote) {
      if (recusados.has(i.lead.id)) continue;
      const outros = outrosDe.get(i.lead.id);
      if (!outros) {
        fica.push(i);
        continue;
      }
      if (outros[0] === -1) {
        conta(coleta.fora, 'nao-consegui-ver-outros-cartoes');
        continue;
      }
      const lidos = outros.map((id) => cartoes.get(id));
      const faltou = lidos.some((l) => !l); // um id que o contato lista e o Kommo não devolve: na dúvida, fora
      const motivo = faltou
        ? 'nao-consegui-ver-outros-cartoes'
        : lidos.some((l) => l!.status_id !== ID_PERDIDO)
          ? 'outro-cartao-aberto-ou-ganho'
          : lidos.some((l) => porQueNaoTocar(l!, { agora: agoraEpoch, tz: e.tz, pausarIaFieldId: null, conferirMotivoMorto: true, motivosNativos }))
            ? 'outro-cartao-nao-quer'
            : null;
      if (motivo) conta(coleta.fora, motivo);
      else fica.push(i);
    }
  }
  if (falhas > 0 && falhas * 2 >= tentados) {
    if (!e.toleraKommo) throw new Error(`kommo: não consegui ver os outros cartões de ${falhas} de ${tentados} pessoas`);
    coleta.avisos.push('outros-cartoes-nao-conferidos');
  }
  if (proximo < ordenados.length) coleta.fora['alem-do-teto'] = ordenados.length - proximo;
  return fica;
}

/** O Kommo da rotina com ritmo PRÓPRIO: uma chamada a cada `ritmoMs` (módulo inteiro, as unidades rodam em fila), por cima do limitador do processo que a Sofia também usa. */
let proximaVez = 0;
async function esperarAVez(ritmoMs: number): Promise<void> {
  if (ritmoMs <= 0) return;
  const agora = Date.now();
  const vez = Math.max(agora, proximaVez);
  proximaVez = vez + ritmoMs;
  if (vez > agora) await dormir(vez - agora);
}
export function _zerarRitmo(): void {
  proximaVez = 0;
}
function comRitmo(kommo: KommoDaLista, ritmoMs: number): KommoDaLista {
  if (ritmoMs <= 0) return kommo;
  const nomes: Array<keyof KommoDaLista> = ['listLeadsNaJanela', 'listLeadsPorEtapa', 'listLossReasons', 'contatosBasicos', 'listLeadsPorTelefone', 'leadsDoContato', 'listLeadsPorIds'];
  const out = { ...kommo } as Record<string, unknown>;
  for (const n of nomes) {
    const original = kommo[n] as (...a: unknown[]) => Promise<unknown>;
    out[n] = async (...a: unknown[]) => {
      await esperarAVez(ritmoMs);
      return original.apply(kommo, a);
    };
  }
  return out as unknown as KommoDaLista;
}

export async function coletar(entrada: EntradaDaColeta): Promise<Coleta> {
  const e: EntradaDaColeta = { ...entrada, kommo: comRitmo(entrada.kommo, entrada.ritmoMs ?? entrada.pausaMs ?? RITMO_KOMMO_MS) };
  const coleta: Coleta = { candidatos: [], fora: {}, foraSemIdExato: null, avisos: [], franquiaSemCartao: 0 };
  let motivosNativos: MotivosNativos | null = null;
  try {
    motivosNativos = new Map((await e.kommo.listLossReasons()).map((m) => [m.id, m.name] as const));
  } catch {
    // sem a lista dos motivos, `porQueNaoTocar` tira TODO cartão com `loss_reason_id` (quase todo PERDIDO): o grupo «perdido» sumiria calado do dia
    if (!e.toleraKommo) throw new Error('kommo: não li os motivos de perda — o grupo «perdido» sairia quase vazio');
    coleta.avisos.push('motivos-de-perda-ilegiveis');
  }

  // O Kommo é a fonte principal: se falhar, a rodada falha inteira (lança) — lista pela metade parece lista completa.
  const lidos = await cartoesDoKommo(e, motivosNativos, coleta);
  const idsLidos = new Set(lidos.map((i) => i.lead.id));
  const cartoes = umaVezPorPessoa(lidos, coleta);
  // os outros cartões da pessoa, em ordem de prioridade, até ter vagas de quem FICA (o teto corta depois das exclusões); só então nome e telefone
  // CONF e FALTOU: a agenda da franquia da PESSOA DESTE CARTÃO, lida aqui (e não depois do corte) para quem não a tem não gastar vaga de A e B
  const agendas = { tentados: 0, falhas: 0 };
  const daFranquia = new Map<number, { agenda: AgendamentoDaPessoa[]; whatsapp: string | null }>();
  const admitir = async (i: DoCartao): Promise<boolean> => {
    const g = ORIGENS[i.origem].g;
    if (g !== 'CONF' && g !== 'FALTOU') return true;
    const r = await agendaDoCartao(e, i.lead, coleta, agendas);
    if (r) daFranquia.set(i.lead.id, r);
    return r !== null;
  };
  const finalistas = await tirarQuemTemOutroCartao(e, motivosNativos, cartoes, idsLidos, Math.ceil(e.maximo * 1.1) + 5, coleta, admitir);
  const contatos = await e.kommo.contatosBasicos(finalistas.map((c) => contatoPrincipal(c.lead)).filter((x): x is number => x !== null));
  for (const c of finalistas) {
    const idContato = contatoPrincipal(c.lead);
    const dados = idContato !== null ? contatos.get(idContato) : undefined;
    const telefone = dados?.telefone ?? null;
    const franq = daFranquia.get(c.lead.id);
    if (franq) {
      // o cadastro tem de ser da MESMA linha telefônica do contato do cartão (quando os dois têm telefone): `⚙ idClient` gravado errado não vira a agenda de outra pessoa
      const doCartao = telefoneDaLista(telefone);
      const doCadastro = telefoneDaLista(franq.whatsapp);
      if (doCartao && doCadastro && chaveDoTelefone(doCartao) !== chaveDoTelefone(doCadastro)) {
        conta(coleta.fora, 'idclient-de-outro-telefone');
        continue;
      }
    }
    coleta.candidatos.push({ k: String(c.lead.id), origem: c.origem, nome: dados?.nome ?? c.lead.name ?? null, telefone, dt: c.dt, ...(franq ? { agenda: franq.agenda } : {}) });
  }
  // metade ou mais das agendas sem conferir é lista sem CONF/FALTOU, não lista completa (a mesma regra do grupo «fechou e não iniciou»)
  if (agendas.falhas > 0 && agendas.falhas * 2 >= agendas.tentados) {
    if (!e.toleraFranquia) throw new Error(`franquia: não consegui ler a agenda de ${agendas.falhas} de ${agendas.tentados} pessoas — a lista ficaria sem CONF e FALTOU`);
    coleta.avisos.push('franquia-agenda-falhou');
  }

  if (e.franquia) await doFranquia(e, e.franquia, motivosNativos, coleta);
  return coleta;
}

/**
 * A agenda da pessoa deste cartão na franquia, pelo `idClient` EXATO que o cartão já sabe (e o telefone do cadastro, para quem confere depois). `null` = a pessoa não entra
 * (o motivo vai em `fora`). Erro ao ler o `idClient` ou a franquia não é «a pessoa não tem agenda»: conta como falha, e a coleta decide (derruba a rodada ou tolera).
 */
async function agendaDoCartao(e: EntradaDaColeta, lead: KommoLead, coleta: Coleta, agendas: { tentados: number; falhas: number }): Promise<{ agenda: AgendamentoDaPessoa[]; whatsapp: string | null } | null> {
  if (!e.franquia || !e.idClientDoCartao) {
    conta(coleta.fora, 'sem-franquia-para-agenda');
    return null;
  }
  agendas.tentados++;
  let idClient: number | null;
  try {
    idClient = await e.idClientDoCartao(lead);
  } catch {
    agendas.falhas++;
    conta(coleta.fora, 'nao-consegui-conferir');
    return null;
  }
  if (!idClient) {
    agendas.tentados--; // não ler o idClient do cartão não é falha da franquia: é cartão que não sabe quem é
    conta(coleta.fora, 'cartao-sem-idclient');
    return null;
  }
  let cliente: ClienteDaFranquia | null;
  try {
    cliente = await e.franquia.cliente(idClient);
  } catch {
    agendas.falhas++;
    conta(coleta.fora, 'nao-consegui-conferir');
    return null;
  } finally {
    const pausa = e.pausaMs ?? PAUSA_MS;
    if (pausa) await dormir(pausa);
  }
  if (!cliente) {
    conta(coleta.fora, 'franquia-nao-conhece-o-idclient');
    return null;
  }
  return {
    whatsapp: cliente.whatsapp,
    agenda: (cliente.agendamentos ?? []).map((s) => ({
      idSchedule: s.idSchedule ?? null,
      idStatus: s.idStatus,
      categoria: s.categoryName ?? null,
      ag: s.dayLocal && s.timeLocal ? `${s.dayLocal}T${s.timeLocal}` : null,
    })),
  };
}

const ehNaoIniciado = (statusName: string | null | undefined): boolean => normalizar(statusName).includes('nao iniciado');

async function doFranquia(e: EntradaDaColeta, franquia: FranquiaDaLista, motivosNativos: MotivosNativos | null, coleta: Coleta): Promise<void> {
  const hoje = dataLocalISO(e.agora, e.tz);
  const agoraEpoch = Math.floor(e.agora.getTime() / 1000);

  // a agenda que NÃO entra por falta de id exato — só a contagem
  try {
    const ag = await franquia.agenda(somarDias(hoje, -14), somarDias(hoje, -1));
    if (ag.ok && !ag.truncada) {
      const fora = { avaliacao: 0, exame: 0 };
      for (const s of ag.agendamentos) {
        if (s.idStatus !== SPINE_STATUS.DESMARCADO && s.idStatus !== SPINE_STATUS.NAO_COMPARECEU) continue;
        const cat = normalizar(s.categoryName);
        if (cat.includes('exame')) fora.exame++;
        else if (cat.includes('avalia')) fora.avaliacao++;
      }
      coleta.foraSemIdExato = fora;
    }
  } catch {
    coleta.foraSemIdExato = null;
  }

  const tr = await franquia.tratamentos();
  if (!tr.ok || tr.truncada) {
    const aviso = tr.truncada ? 'tratamentos-incompletos' : 'tratamentos-indisponiveis';
    if (!e.toleraFranquia) throw new Error(`franquia: ${aviso} — a lista ficaria sem o grupo «fechou e não iniciou»`);
    coleta.avisos.push(aviso);
    return; // sem a lista inteira não se decide quem «não iniciou»: o grupo fica de fora desta lista (e o aviso vai nas contagens)
  }
  const desde = somarDias(hoje, -e.dias);
  const ate = somarDias(hoje, -3);
  const candidatos = tr.tratamentos
    .filter((t) => t.idClient !== null && ehNaoIniciado(t.statusName) && t.created && !Number.isNaN(Date.parse(t.created)))
    .map((t) => ({ t, dia: dataLocalISO(new Date(t.created as string), e.tz) }))
    .filter((x) => x.dia >= desde && x.dia <= ate)
    .sort((a, b) => (a.dia < b.dia ? 1 : a.dia > b.dia ? -1 : 0) || (a.t.idClient as number) - (b.t.idClient as number));
  // uma pessoa com dois tratamentos «não iniciado» gasta UMA vaga (o mais recente)
  const vistos = new Set<number>();
  const unicos = candidatos.filter((x) => (vistos.has(x.t.idClient as number) ? false : (vistos.add(x.t.idClient as number), true)));
  const pendentes = unicos.slice(0, TRATAMENTOS_CONFERIDOS);
  if (unicos.length > pendentes.length) coleta.fora['alem-do-teto-franquia'] = unicos.length - pendentes.length;
  const pausa = e.pausaMs ?? PAUSA_MS;
  let tentados = 0;
  let falhasFranquia = 0;
  let falhasKommo = 0;
  for (const { t, dia } of pendentes) {
    const k = `crm:${t.idClient}`;
    tentados++;
    let c: ClienteDaFranquia | null;
    try {
      c = await franquia.cliente(t.idClient as number);
    } catch {
      falhasFranquia++;
      conta(coleta.fora, 'nao-consegui-conferir');
      if (pausa) await dormir(pausa);
      continue;
    }
    const tel = telefoneDaLista(c?.whatsapp);
    if (!tel) {
      conta(coleta.fora, 'sem-whatsapp-valido-na-franquia'); // sem telefone não há como conferir o cartão («não quero mais»): na dúvida, fora
    } else if (c?.agendamentos?.some((s) => (s.idStatus === SPINE_STATUS.AGENDADO || s.idStatus === SPINE_STATUS.CONFIRMADO || s.idStatus === SPINE_STATUS.REMARCADO) && s.dateAttendanceUtc && Date.parse(s.dateAttendanceUtc) > e.agora.getTime())) {
      conta(coleta.fora, 'franquia-sessao-futura'); // já tem horário marcado (sessão ou consulta): não precisa de resgate
    } else if (c?.tratamentos?.some((x) => x.idTreatment !== t.idTreatment && normalizar(x.statusName).includes('andamento'))) {
      conta(coleta.fora, 'franquia-outro-tratamento-em-andamento'); // fechou outro e está em tratamento: o «não iniciado» é lixo antigo ou segunda via
    } else {
      // O Kommo guarda o celular com e sem o nono dígito (87% sem): procura pelas DUAS formas, senão quase ninguém é achado e o opt-out passa em branco
      try {
        const achados = new Map<number, KommoLead>();
        for (const forma of variantesDoTelefone(tel)) for (const l of await e.kommo.listLeadsPorTelefone(forma)) achados.set(l.id, l);
        if (achados.size === 0) coleta.franquiaSemCartao = (coleta.franquiaSemCartao ?? 0) + 1;
        const tiraAlgum = [...achados.values()].some((l) => porQueNaoTocar(l, { agora: agoraEpoch, tz: e.tz, pausarIaFieldId: null, conferirMotivoMorto: true, motivosNativos }));
        if (tiraAlgum) conta(coleta.fora, 'cartao-nao-quer');
        else coleta.candidatos.push({ k, origem: 'fechou-nao-iniciou', nome: t.clientName, telefone: tel, dt: dia });
      } catch {
        falhasKommo++; // o Kommo caiu no meio: é falha DO KOMMO (não vira tolerância da franquia)
        conta(coleta.fora, 'nao-consegui-conferir');
      }
    }
    if (pausa) await dormir(pausa);
  }
  // a franquia respondeu a lista mas não os cadastros (ou o Kommo não respondeu a busca): metade ou mais sem conferir é lista sem o grupo, não lista completa
  if (falhasFranquia > 0 && falhasFranquia * 2 >= tentados) {
    if (!e.toleraFranquia) throw new Error(`franquia: não consegui conferir ${falhasFranquia} de ${tentados} cadastros — a lista ficaria sem o grupo «fechou e não iniciou»`);
    coleta.avisos.push('franquia-conferencia-falhou');
  }
  if (falhasKommo > 0 && falhasKommo * 2 >= tentados) {
    if (!e.toleraKommo) throw new Error(`kommo: a busca por telefone falhou em ${falhasKommo} de ${tentados} pessoas do grupo «fechou e não iniciou»`);
    coleta.avisos.push('kommo-busca-por-telefone-falhou');
  }
}
