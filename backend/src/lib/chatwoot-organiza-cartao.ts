/**
 * Automação `chatwoot-organiza-cartao` (30/12/2026): um passo SEPARADO da Sofia que lê a conversa parada há ~30 min (e uma vez no fim do expediente) e preenche
 * os campos VAZIOS do cartão da conversa (cidade, idade, queixa, qualificacao). Não mexe no prompt nem na resposta da Sofia. A regra está em
 * `chatwoot-organiza-cartao-regras.ts`; modelo, tetos, relógio e diário (`organizacao_ia_registros`, com `kommo_lead_id` = id da CONVERSA) são os do `organizacao-ia` (#917).
 *
 * A única escrita no CRM é `gravarAtributos` na conversa. Antes dela a conversa é relida, e não se grava quando a própria gravação faria OUTRO caminho agir:
 * o `conversation_updated` dispara a etiqueta `falta-etapa` (resolvida) e a ponte das etiquetas `perdido-*`.
 */
import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { registrarSimulacao } from './so-no-papel.js';
import { UNIDADES_DO_ORGANIZA_CARTAO } from './automacoes.js';
import { fusoDaUnidade } from './fuso.js';
import { dataLocalISO } from './feriados.js';
import { chamarAnthropic } from './cadastro-triagem-ia.js';
import { calculateCost } from '../services/openai.service.js';
import { montarPedido } from './organizacao-ia-leitura.js';
import type { Plano } from './organizacao-ia-regras.js';
import {
  diarioReal, inicioDoDiaLocal, qualRodada, FATOR_FINAL, MAX_IA, MAX_IA_CARTAO_DIA, MAX_IA_UNIDADE_DIA, MAX_LEITURAS, MODELO, PARADA_MS, RODADA_MS,
  type Diario, type Registro, type RespostaDaIa, type Rodada,
} from './organizacao-ia-worker.js';
import type { ConfigDaUnidade } from './organizacao-ia-config.js';
import { contaChatwootDoAmbiente, contextoDaCaixa, contextoDoAmbiente, chamar, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { caixasDaAutomacao, ehUnidadeDemo } from './chatwoot-unidades.js';
import { paginasDaCaixa } from './chatwoot-caixa-lista.js';
import { conversaLidaDoChatwoot, texto } from './chatwoot-porta.js';
import { etapasDaCaixa } from './chatwoot-etapas.js';
import { juntarFalas } from './chatwoot-ia.js';
import { historicoSilencia, ehArquivo } from './chatwoot-regua.js';
import { eventoDeResolucao } from './chatwoot-resolver.js';
import { eventoDeEtiqueta } from './chatwoot-etiquetas.js';
import { ETIQUETA_PAUSA } from './chatwoot-pausa.js';
import { ehNaoLead } from './nao-lead.js';
import { ehNumeroInterno } from './numeros-internos.js';
import { fichaEmTratamento } from './chatwoot-paciente-em-tratamento.js';
import type { FalaDaConversa } from './sugestao-motivo.js';
import { decidirCartao, instrucaoDoOrganiza, lerResposta, temCampoVazio, ESPERA_A_VARREDURA_FINAL, type Achado, type Decisao } from './chatwoot-organiza-cartao-regras.js';

export const ID_ORGANIZA_CARTAO = 'chatwoot-organiza-cartao';
/** Fora das unidades do catálogo (`soNasUnidades`) é sempre desligado, mesmo que o `.env` ou uma linha velha digam outra coisa. */
export const estadoDoOrganiza = (slug: string): Estado =>
  UNIDADES_DO_ORGANIZA_CARTAO.includes(slug) ? estadoDaAutomacao(slug, ID_ORGANIZA_CARTAO, process.env.CHATWOOT_ORGANIZA_CARTAO_SLUGS) : 'desligado';

const MAX_TOKENS = 900;
const TIMEOUT_IA_MS = 30_000;
const JANELA_DURANTE_MS = 24 * 3_600_000;
const JANELA_FINAL_MS = 72 * 3_600_000;
/** a mesma leitura (200 páginas) do worker de eventos: pedindo menos, a nossa tomaria o lugar da guardada e ele releria tudo */
const MAX_PAGINAS_DA_LISTA = 200;
const VALIDADE_DA_LISTA_MS = 7 * 60_000;
const MAX_PAGINAS_DE_MENSAGENS = 5;
const FALHAS_QUE_ENCERRAM = 3;
const RECUO_MS = 30 * 60_000;
const SILENCIO_PARA_FRIO_MS = 3 * 3_600_000;
/** quem parou por isto é relido na rodada seguinte, mesmo sem mensagem nova */
export const ATIVIDADE_NOVA = 'houve atividade na conversa enquanto a IA lia';

/** O CRM e a IA atrás de uma porta, para o teste usar os de mentira. */
export interface Portas {
  agora(): Date;
  estado(slug: string): Estado;
  /** as conversas cruas das caixas da unidade, como o Chatwoot as lista */
  listar(): Promise<any[]>;
  mensagens(id: number, caixa: number): Promise<any[]>;
  /** relê a conversa e, em seguida, grava o que `montar` devolver (só chaves novas; null = nada) */
  gravar(id: number, caixa: number, montar: (fresca: any) => Record<string, unknown> | null): Promise<void>;
  perguntar(unit: Unit, system: string, user: string): Promise<RespostaDaIa | null>;
  diario: Pick<Diario, 'dosCartoes' | 'chamadasDeIaDesde' | 'finalDesde' | 'gravar'>;
  simular: typeof registrarSimulacao;
}

/** O Chatwoot SUBSTITUI o objeto de atributos: vai o que a conversa tem AGORA mais as chaves novas, num POST logo depois do GET. */
export async function gravarNaConversa(ctx: ContextoChatwoot, id: number, montar: (fresca: any) => Record<string, unknown> | null): Promise<void> {
  const fresca = (await chamar(ctx, 'GET', `conversations/${id}`, { origem: 'organiza-cartao' })) as any;
  if (Number(fresca?.id) !== id) throw new Error(`conversa ${id} não encontrada no Chatwoot`);
  const novos = montar(fresca);
  if (novos) await chamar(ctx, 'POST', `conversations/${id}/custom_attributes`, { corpo: { custom_attributes: { ...(fresca.custom_attributes ?? {}), ...novos } } });
}

const atividadeMs = (c: any): number => Number(c?.last_activity_at) * 1000 || 0;
const contatoDe = (c: any): Record<string, unknown> => c?.meta?.sender?.custom_attributes ?? {};
const papeis = (c: any) => conversaLidaDoChatwoot(c, etapasDaCaixa(Number(c?.inbox_id)));

/** Conversa em que não se mexe (null = pode). `depois` = os atributos como ficariam: é o que o aviso de `conversation_updated` levaria. */
export function motivoParaNaoTocar(c: any, depois: Record<string, unknown> = c?.custom_attributes ?? {}, agora: Date = new Date()): string | null {
  const lida = papeis(c);
  if (!lida) return 'sem id';
  if (lida.grupo) return 'grupo';
  if (lida.interno || ehNaoLead(lida.etiquetas, contatoDe(c)) || (lida.telefone && ehNumeroInterno(lida.telefone))) return 'não é paciente';
  if (historicoSilencia(c) || ehArquivo(c, agora)) return 'histórico arquivado';
  if (c.status === 'resolved' && lida.etiquetas.includes(ETIQUETA_PAUSA)) return 'resolvida com a IA pausada';
  const aviso = { event: 'conversation_updated', id: c.id, inbox_id: c.inbox_id, status: c.status, labels: lida.etiquetas, custom_attributes: depois, additional_attributes: c.additional_attributes, last_activity_at: c.last_activity_at };
  if (eventoDeEtiqueta(aviso)) return 'tem etiqueta de Perdido pendente (gravar a aplicaria)';
  if (eventoDeResolucao(aviso)?.acao) return 'gravar mudaria a etiqueta falta-etapa';
  return null;
}

export function falasParaLeitura(mensagens: any[]): FalaDaConversa[] {
  return juntarFalas(mensagens).map((f) => ({ autor: f.role === 'user' ? ('PACIENTE' as const) : ('EQUIPE' as const), texto: f.role === 'user' ? (f.digitado ?? f.content) : f.content }));
}

export interface Resumo {
  unidade: string;
  seco: boolean;
  candidatos: number;
  lidas: number;
  chamadasIa: number;
  comMudanca: number;
  gravadas: number;
  erros: number;
  custoUsd: number;
  encerrou?: string;
}

const recuo = new Map<string, number>();
export const _zerarRecuoDoOrganizaParaTeste = (): void => recuo.clear();

function linha(unit: Unit, c: any, r: Partial<Registro> & Pick<Registro, 'modo' | 'rodada' | 'criadoEm' | 'resultado'>): Registro {
  return {
    unitId: unit.id, kommoLeadId: Number(c.id), ultimaMsgId: null, ultimaMsgEm: new Date(atividadeMs(c)), etapaAntes: texto(c.custom_attributes?.etapa) || null, etapaDepois: null,
    motivoPulo: null, fatos: null, plano: null, aplicado: null, modelo: null, tokensEntrada: null, tokensSaida: null, custoUsd: null, duracaoMs: null, ...r,
  };
}

const planoDoDiario = (d: Decisao): Plano =>
  ({ mudancas: d.achados.map((a) => ({ tipo: 'campo', campo: a.campo, antes: null, depois: String(a.valor), porque: a.porque, trecho: a.trecho })), pulos: d.pulos, temperatura: null }) as unknown as Plano;

export async function organizarUnidade(unit: Unit, rodada: Rodada, p: Portas): Promise<Resumo> {
  const estado = p.estado(unit.slug);
  const seco = estado !== 'ligado';
  const modo = seco ? 'seco' : 'ligado';
  const resumo: Resumo = { unidade: unit.slug, seco, candidatos: 0, lidas: 0, chamadasIa: 0, comMudanca: 0, gravadas: 0, erros: 0, custoUsd: 0 };
  if (estado === 'desligado') return { ...resumo, encerrou: 'chave desligada' };
  const agora = p.agora();
  if ((recuo.get(unit.id) ?? 0) > agora.getTime()) return { ...resumo, encerrou: 'a IA falhou há pouco: recuo' };
  const tz = fusoDaUnidade(unit);
  const final = rodada === 'final';
  const janela = final ? JANELA_FINAL_MS : JANELA_DURANTE_MS;
  const parada = final ? 10 * 60_000 : PARADA_MS;
  const fila = (await p.listar()).filter((c) => {
    const t = atividadeMs(c);
    if (!(t > agora.getTime() - janela && t <= agora.getTime() - parada) || motivoParaNaoTocar(c, undefined, agora)) return false;
    return temCampoVazio(papeis(c)!.attrs, fichaEmTratamento(contatoDe(c)));
  });
  resumo.candidatos = fila.length;
  if (!fila.length) return resumo;

  const registros = await p.diario.dosCartoes(unit.id, fila.map((c) => Number(c.id)), new Date(agora.getTime() - 30 * 86_400_000));
  const inicioDoDia = inicioDoDiaLocal(agora, tz);
  const iaHoje = await p.diario.chamadasDeIaDesde(unit.id, inicioDoDia);
  const meusDe = (id: number) => registros.filter((r) => r.kommoLeadId === id);
  // na final, quem há mais tempo não é lido primeiro: senão o teto gasta sempre com os mesmos
  fila.sort((a, b) => (final ? (meusDe(Number(a.id))[0]?.criadoEm.getTime() ?? 0) - (meusDe(Number(b.id))[0]?.criadoEm.getTime() ?? 0) : 0) || atividadeMs(b) - atividadeMs(a));
  const fator = final ? FATOR_FINAL : 1;
  let falhas = 0;

  for (const c of fila) {
    if (resumo.lidas >= MAX_LEITURAS * fator || resumo.chamadasIa >= MAX_IA * fator) return { ...resumo, encerrou: 'teto da rodada' };
    if (iaHoje + resumo.chamadasIa >= MAX_IA_UNIDADE_DIA) return { ...resumo, encerrou: 'teto do dia' };
    const id = Number(c.id);
    const caixa = Number(c.inbox_id);
    const meus = meusDe(id);
    const ultimo = meus[0];
    const esperavaAFinal = final && ultimo?.motivoPulo === ESPERA_A_VARREDURA_FINAL;
    const mesmoModo = !!ultimo && ultimo.modo === modo && ultimo.resultado !== 'erro' && ultimo.motivoPulo !== ATIVIDADE_NOVA && !esperavaAFinal;
    // nada novo desde a última leitura (gravar atributo não mexe em `last_activity_at`)
    if (mesmoModo && ultimo.ultimaMsgEm && atividadeMs(c) <= ultimo.ultimaMsgEm.getTime()) continue;
    if (meus.filter((r) => r.modelo && r.criadoEm >= inicioDoDia).length >= MAX_IA_CARTAO_DIA) continue;
    const inicio = Date.now();
    const base = { modo, rodada, criadoEm: agora } as const;
    let custo: Partial<Registro> = {};
    try {
      resumo.lidas++;
      const mensagens = await p.mensagens(id, caixa);
      const falas = falasParaLeitura(mensagens);
      // a lista pode ter até 7 min: quem manda na hora da última mensagem é o que acabou de ser lido
      const lidaAte = Math.max(atividadeMs(c), ...mensagens.map((m) => Number(m?.created_at) * 1000 || 0));
      if (lidaAte > agora.getTime() - parada) continue;
      const ultimaMsgId = String(mensagens.filter((m) => m?.private !== true && (Number(m?.message_type) === 0 || Number(m?.message_type) === 1)).at(-1)?.id ?? 'vazia');
      // a atividade era de outra coisa (etiqueta, atribuição) ou o paciente não escreveu nada: sem IA
      if ((mesmoModo && ultimo.ultimaMsgId === ultimaMsgId) || !falas.some((f) => f.autor === 'PACIENTE')) {
        // a espera pela varredura final não pode se perder numa releitura sem mensagem nova
        const esperando = ultimo?.ultimaMsgId === ultimaMsgId && ultimo.motivoPulo === ESPERA_A_VARREDURA_FINAL;
        await p.diario.gravar(linha(unit, c, { ...base, resultado: 'sem_mudanca', ultimaMsgId, motivoPulo: esperando ? ESPERA_A_VARREDURA_FINAL : null }));
        continue;
      }
      const lida = papeis(c)!;
      // falha da IA também vai ao diário e conta nos tetos (a chamada pode ter sido cobrada)
      custo = { ultimaMsgId, modelo: MODELO };
      const r = await p.perguntar(unit, instrucaoDoOrganiza(), montarPedido(falas, { hoje: dataLocalISO(agora, tz), cidadeDoCartao: texto(lida.attrs.cidade) || null, etapa: texto(c.custom_attributes?.etapa), unidade: unit.name }));
      resumo.chamadasIa++;
      if (!r) {
        resumo.erros++;
        await p.diario.gravar(linha(unit, c, { ...base, ...custo, resultado: 'erro', motivoPulo: 'a IA não respondeu', duracaoMs: Date.now() - inicio }));
        custo = {};
        if (++falhas >= FALHAS_QUE_ENCERRAM) {
          recuo.set(unit.id, agora.getTime() + RECUO_MS);
          return { ...resumo, encerrou: 'a IA falhou várias vezes seguidas' };
        }
        continue;
      }
      falhas = 0;
      resumo.custoUsd += r.custoUsd;
      custo = { ultimaMsgId, modelo: MODELO, tokensEntrada: r.entrada, tokensSaida: r.saida, custoUsd: r.custoUsd, duracaoMs: Date.now() - inicio };
      const chamada = { ...base, ...custo };
      const leitura = lerResposta(r.texto);
      if (!leitura) {
        resumo.erros++;
        await p.diario.gravar(linha(unit, c, { ...chamada, resultado: 'pulou', motivoPulo: 'não consegui ler a resposta da IA' }));
        continue;
      }
      const decidir = (conversa: any) => {
        const l = papeis(conversa)!;
        return decidirCartao({ falas, leitura, attrs: l.attrs, contato: contatoDe(conversa), fichaEmTratamento: fichaEmTratamento(contatoDe(conversa)), hoje: dataLocalISO(agora, tz), podeFrio: final && agora.getTime() - lidaAte >= SILENCIO_PARA_FRIO_MS });
      };
      let d = decidir(c);
      const motivoPulo = d.pulos.find((x) => x.porque === ESPERA_A_VARREDURA_FINAL)?.porque ?? d.pulos[0]?.porque ?? null;
      if (!d.achados.length) {
        await p.diario.gravar(linha(unit, c, { ...chamada, resultado: 'sem_mudanca', motivoPulo, plano: planoDoDiario(d) }));
        continue;
      }
      resumo.comMudanca++;
      if (seco) {
        for (const a of d.achados) p.simular(unit, ID_ORGANIZA_CARTAO, { leadId: id, acao: 'gravaria', alvo: a.campo, valor: a.valor, noCartao: null, deEtapa: texto(c.custom_attributes?.etapa) || null, motivo: motivoDaTela(a) });
        await p.diario.gravar(linha(unit, c, { ...chamada, resultado: 'planejou', motivoPulo, plano: planoDoDiario(d) }));
        continue;
      }
      // ligado: relê e decide de novo sobre o cartão de AGORA (a equipe ou a Sofia podem ter gravado enquanto a IA lia)
      if (p.estado(unit.slug) !== 'ligado') return { ...resumo, encerrou: 'a chave foi desligada enquanto a IA lia' };
      let gravar: Record<string, unknown> = {};
      let pulou: string | null = null;
      await p.gravar(id, caixa, (fresca) => {
        d = decidir(fresca);
        const novos = Object.fromEntries(d.achados.map((a: Achado) => [a.campo, a.valor]));
        // o paciente escreveu (ou alguém mexeu) depois da nossa leitura: a Sofia pode estar no turno dela; fica para a próxima rodada
        pulou =
          atividadeMs(fresca) > lidaAte
            ? ATIVIDADE_NOVA
            : (motivoParaNaoTocar(fresca, { ...(fresca?.custom_attributes ?? {}), ...novos }, agora) ?? (d.achados.length ? null : 'os campos foram preenchidos enquanto a IA lia'));
        if (pulou) return null;
        gravar = novos;
        return novos;
      });
      if (pulou) {
        await p.diario.gravar(linha(unit, c, { ...chamada, resultado: 'pulou', motivoPulo: pulou, plano: planoDoDiario(d) }));
        continue;
      }
      resumo.gravadas++;
      await p.diario.gravar(linha(unit, c, { ...chamada, resultado: 'aplicou', motivoPulo, plano: planoDoDiario(d), aplicado: { feito: Object.keys(gravar), falhou: [] } }));
      logger.info({ unit: unit.slug, conversa: id, campos: Object.keys(gravar) }, 'organiza-cartao: cartão preenchido');
    } catch (err) {
      resumo.erros++;
      logger.warn({ err: String(err), unit: unit.slug, conversa: id }, 'organiza-cartao: erro numa conversa — pulei');
      // a IA já foi paga: sem linha no diário a falha de gravação se repetiria a cada 10 min sem contar em nenhum teto
      if (custo.modelo) await p.diario.gravar(linha(unit, c, { ...base, ...custo, resultado: 'erro', motivoPulo: String(err).slice(0, 300) })).catch(() => undefined);
    }
  }
  return resumo;
}

const motivoDaTela = (a: Achado): string => (a.trecho ? `${a.porque}: «${a.trecho}»` : a.porque);

export function portasReais(slug: string): Portas | null {
  const caixas = Object.entries(caixasDaAutomacao(ID_ORGANIZA_CARTAO)).filter(([, s]) => s === slug).map(([c]) => Number(c));
  const base = contextoDoAmbiente();
  if (!base || !caixas.length) return null;
  const ctxDe = (caixa: number) => {
    const ctx = contextoDaCaixa(base, caixa);
    if (!ctx) throw new Error(`caixa ${caixa} sem conta do Chatwoot`);
    return ctx;
  };
  return {
    agora: () => new Date(),
    estado: estadoDoOrganiza,
    async listar() {
      const todas: any[] = [];
      for (const caixa of caixas) {
        const r = await paginasDaCaixa(ctxDe(caixa), caixa, { maxPaginas: MAX_PAGINAS_DA_LISTA, validadeMs: VALIDADE_DA_LISTA_MS, origem: 'organiza-cartao' });
        todas.push(...(r.paginas.flat() as any[]));
      }
      return todas;
    },
    async mensagens(id, caixa) {
      // o Chatwoot devolve 20 por vez, das mais novas para trás: é preciso o começo para saber o que é o texto do anúncio
      let todas: any[] = [];
      for (let i = 0; i < MAX_PAGINAS_DE_MENSAGENS; i++) {
        const antes = todas[0]?.id;
        const r = (await chamar(ctxDe(caixa), 'GET', `conversations/${id}/messages`, { ...(antes ? { query: { before: String(antes) } } : {}), baixa: true, origem: 'organiza-cartao' })) as { payload?: any[] } | null;
        const pagina = Array.isArray(r?.payload) ? r.payload : [];
        todas = [...pagina, ...todas];
        if (pagina.length < 20) break;
      }
      return todas;
    },
    gravar: (id, caixa, montar) => gravarNaConversa(ctxDe(caixa), id, montar),
    async perguntar(unit, system, user) {
      const r = await chamarAnthropic(unit, { modelo: MODELO, maxTokens: MAX_TOKENS, timeoutMs: TIMEOUT_IA_MS, system, user });
      if (!r.ok) {
        logger.warn({ unit: unit.slug, motivo: r.motivo }, 'organiza-cartao: a IA não leu a conversa');
        return null;
      }
      return { texto: r.texto, entrada: r.entrada, saida: r.saida, custoUsd: calculateCost(MODELO, r.entrada, r.saida) };
    },
    diario: diarioReal,
    simular: registrarSimulacao,
  };
}

let timer: NodeJS.Timeout | null = null;
let rodando = false;

export async function varrerOrganiza(): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    const slugs = [...new Set(Object.values(caixasDaAutomacao(ID_ORGANIZA_CARTAO)))].filter((s) => !ehUnidadeDemo(s) && estadoDoOrganiza(s) !== 'desligado');
    for (const slug of slugs) {
      try {
        const portas = portasReais(slug);
        const unit = await prisma.unit.findUnique({ where: { slug } });
        if (!portas || !unit) continue;
        // o relógio é o do organizacao-ia: rodadas do dia e uma final, no fim da agenda da clínica + 30 min
        const rodada = await qualRodada(unit, { horaVarreduraFinal: null } as ConfigDaUnidade, { agora: portas.agora, diario: diarioReal });
        if (!rodada) continue;
        logger.info({ ...(await organizarUnidade(unit, rodada, portas)), rodada }, 'organiza-cartao: rodada');
      } catch (err) {
        logger.warn({ err: String(err), unit: slug }, 'organiza-cartao: a rodada falhou');
      }
    }
  } catch (err) {
    logger.warn({ err: String(err) }, 'organiza-cartao: a varredura falhou');
  } finally {
    rodando = false;
  }
}

export function startChatwootOrganizaCartaoWorker(): void {
  if (timer) return;
  if (!contaChatwootDoAmbiente()) {
    logger.info('organiza-cartao: sem CHATWOOT_API_TOKEN/CHATWOOT_CONTA_ID — worker não sobe');
    return;
  }
  timer = setInterval(() => void varrerOrganiza(), RODADA_MS);
  logger.info('organiza-cartao: worker iniciado');
}

export function stopChatwootOrganizaCartaoWorker(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
