/**
 * UM CÉREBRO SÓ na régua de cobrança do Kommo (chave `follow-up-um-cerebro`, padrão DESLIGADA).
 *
 * O que o Kommo já tem e o CRM novo não tinha: o texto do degrau NÃO é fixo — `runAgentFollowUp` o escreve lendo as últimas 12 falas da conversa, e o worker
 * já para quando a equipe falou por último, o paciente respondeu, há consulta marcada ou o paciente pediu para parar (`pediu-para-parar.ts`).
 * O que faltava é a CONFERÊNCIA do que o modelo escreveu contra o dado estruturado: a consulta que a franquia tem, o endereço da unidade, as outras cidades da
 * rede, links e promessa de vaga. É a mesma `recusarTexto` do portão do CRM novo (`chatwoot-um-cerebro-texto.ts`, sem uma segunda cópia), com os fatos tirados
 * do cadastro do Kommo. Nenhuma chamada a mais ao modelo: a conferência é função pura.
 *
 * A decisão sai de UM lugar (`decidirDoDegrau`) como união discriminada; quem envia faz `switch` exaustivo em `Decisao['tipo']` (follow-up-worker.ts → `enviarDegrau`).
 * Acrescentar um desfecho (por ex. `{ tipo: 'modelo', … }`) é uma variante aqui e um `case` lá — o compilador aponta o que faltar.
 *
 * Estados: desligada = nada é lido nem registrado (a régua é a da main); só no papel = decide e REGISTRA, o envio não muda; ligada = aplica.
 */
import type { Unit } from '@prisma/client';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { UNIDADES_FORA_DAS_FALTAS } from './automacoes.js';
import { consultaParaTexto, recusarTexto, rotuloDaRecusa, type FatosDoTexto, type MotivoDeRecusa } from './chatwoot-um-cerebro-texto.js';
import { registrarSimulacao } from './so-no-papel.js';
import { logger } from './logger.js';
import { fusoDaUnidade } from './fuso.js';
import { agendamentoDoVinculo } from '../agent/reserva-sem-marcar.js';
import { carregarRede, type UnidadeDaRede } from '../agent/rede-doutor-hernia.js';

export const ID_FOLLOW_UP_UM_CEREBRO = 'follow-up-um-cerebro';
export const AUTOMACAO_DA_SIMULACAO = ID_FOLLOW_UP_UM_CEREBRO;
/** O texto recusado ganha mais uma tentativa (o modelo escreve de novo no próximo ciclo); na seguinte o degrau é pulado. */
export const MAX_RECUSAS_POR_DEGRAU = 2;
const VALIDADE_DAS_RECUSAS_MS = 3_600_000;

/** O desfecho do portão. Todo consumidor faz `switch (d.tipo)` exaustivo (ver `desfechoImpossivel`). */
export type Decisao =
  /** o texto que o agente escreveu sai como está */
  | { tipo: 'mandar'; motivo: string }
  /**
   * o texto NÃO sai agora. `tentarDeNovo`: devolve o degrau e o agente escreve de novo no próximo ciclo; falso = o degrau fica queimado (já foi tentado
   * `MAX_RECUSAS_POR_DEGRAU` vezes) e a escada segue no degrau seguinte.
   */
  | { tipo: 'calar'; motivo: string; tentarDeNovo: boolean };

export type TipoDeDecisao = Decisao['tipo'];

/** Para o `default` do `switch`: se uma variante nova entrar em `Decisao` e faltar o `case`, o TypeScript não compila. */
export function desfechoImpossivel(x: never): never {
  throw new Error(`desfecho do portão não tratado: ${JSON.stringify(x)}`);
}

/** O estado da chave na unidade; Caxias e Petrópolis valem «desligado» mesmo com `*` ou linha gravada. */
export function estadoDoPortaoDoFollowUp(slug: string, env: NodeJS.ProcessEnv = process.env): Estado {
  if (UNIDADES_FORA_DAS_FALTAS.includes(slug)) return 'desligado';
  return estadoDaAutomacao(slug, ID_FOLLOW_UP_UM_CEREBRO, env.FOLLOW_UP_UM_CEREBRO_SLUGS);
}

/**
 * O que a régua do Kommo NÃO confere aqui, e por quê:
 *  - valor em reais: o guardrail da régua (`guardrailDaRegua`) já o confere com o catálogo e a oferta da campanha do paciente — conferir de novo contra uma lista
 *    menor recusaria oferta legítima.
 */
export const MOTIVOS_QUE_A_REGUA_JA_CONFERE: ReadonlySet<MotivoDeRecusa> = new Set<MotivoDeRecusa>(['valor-fora-dos-dados']);

/**
 * Sem consulta marcada o dia da semana e «hoje/amanhã» perto de «horário» são a oferta de VER a agenda («Quer que eu veja os horários de quinta?»), que o guardrail da
 * régua deixa passar de propósito (`horarioInventadoNoDegrau`: sem hora, não é oferta). Só com consulta no vínculo eles viram erro (a consulta é OUTRO dia).
 * Medido em 7 dias (1.076 degraus): conferir também sem consulta recusaria 52; assim, 24.
 */
export const SO_COM_CONSULTA: ReadonlySet<MotivoDeRecusa> = new Set<MotivoDeRecusa>(['dia-da-semana', 'data-errada']);
/** Data concreta escrita no texto (15/12, «15 de dezembro», «dia 15»): sem consulta, essa É invenção e continua recusada. */
const DATA_EXPLICITA = /\d{1,2}\s*\/\s*\d{1,2}|\d{1,2}\s+de\s+(?:janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)|\bdia\s+\d{1,2}\b/i;

export interface ContextoDoDegrau {
  slug: string;
  /** `AAAA-MM-DDTHH:mm` da consulta que a franquia tem para este lead (vínculo), ou null */
  consulta: string | null;
  rede: ReadonlyArray<UnidadeDaRede>;
  agora: Date;
}

/** Os fatos de que `recusarTexto` precisa, tirados do cadastro do Kommo (a rede) e do vínculo com a franquia. */
export function fatosDoDegrau(c: ContextoDoDegrau): FatosDoTexto {
  const minha = c.rede.find((u) => u.slug === c.slug);
  const cidadeDe = (u: UnidadeDaRede): string => u.cidade.split('/')[0]!.trim();
  const minhaCidade = minha ? cidadeDe(minha).toLowerCase() : '';
  return {
    agora: c.agora,
    consulta: c.consulta ? consultaParaTexto(c.consulta.slice(0, 10), c.consulta.slice(11, 16)) : null,
    unidade: {
      endereco: minha?.endereco?.trim() || null,
      // a régua não manda link: qualquer um que o modelo escreva é de fora
      mapa: null,
      outrasCidades: c.rede.filter((u) => u.slug !== c.slug).map(cidadeDe).filter((x) => x && x.toLowerCase() !== minhaCidade),
      valores: [],
    },
    // a cobrança nunca promete vaga nem horário novo (o prompt da régua já proíbe)
    podeFalarDeVaga: false,
    textoPronto: null,
  };
}

/** Em memória (1 h): quantas vezes o texto deste degrau já foi recusado e por quê. Um reinício zera; o pior é mais uma tentativa. */
const recusasPorDegrau = new Map<string, { n: number; ate: number; motivo: string }>();
/** O motivo da última recusa deste degrau (para o agente não repetir o erro na nova tentativa); null = nenhuma vigente. */
export function motivoDaRecusaAnterior(conversationId: string, indice: number, agora: number = Date.now()): string | null {
  const r = recusasPorDegrau.get(`${conversationId}|${indice}`);
  return r && r.ate > agora ? r.motivo : null;
}
export const esquecerRecusasDoDegrau = (): void => recusasPorDegrau.clear();

function recusasVigentes(k: string, agora: number): number {
  const r = recusasPorDegrau.get(k);
  if (!r) return 0;
  if (r.ate <= agora) {
    recusasPorDegrau.delete(k);
    return 0;
  }
  return r.n;
}

/** A decisão. PURA (a contagem de recusas é o único estado, e entra como número). */
export function decidirDoDegrau(texto: string, c: ContextoDoDegrau, recusasAnteriores: number): Decisao {
  const r = recusarTexto(texto, fatosDoDegrau(c));
  const dataExplicita = DATA_EXPLICITA.test(texto);
  const motivos = r ? r.todos.filter((m) => !MOTIVOS_QUE_A_REGUA_JA_CONFERE.has(m) && (c.consulta || !SO_COM_CONSULTA.has(m) || (m === 'data-errada' && dataExplicita))) : [];
  if (motivos.length === 0) return { tipo: 'mandar', motivo: 'o texto confere com a consulta e com os dados da unidade' };
  return { tipo: 'calar', motivo: rotuloDaRecusa(motivos[0]!), tentarDeNovo: recusasAnteriores + 1 < MAX_RECUSAS_POR_DEGRAU };
}

export interface DependenciasDoPortao {
  estado(slug: string): Estado;
  vinculo(unitId: string, leadId: number, fuso: string): Promise<string | null>;
  rede(): Promise<ReadonlyArray<UnidadeDaRede>>;
  /** grava para a tela (tipo no campo `valor`, motivo no campo `motivo`) */
  registrar(unit: { id: string; slug: string }, leadId: number, d: Decisao): void;
  agora(): Date;
}

/** O registro da tela: o TIPO da decisão vai no campo próprio `valor` (contável por tipo), o motivo no `motivo`. */
export function registrarDecisaoDoDegrau(unit: { id: string; slug: string }, leadId: number, d: Decisao): void {
  registrarSimulacao(unit, AUTOMACAO_DA_SIMULACAO, {
    leadId,
    acao: d.tipo === 'mandar' ? 'mandaria' : 'pularia',
    alvo: 'follow-up',
    valor: d.tipo,
    motivo: d.motivo,
  });
}

export const dependenciasReais: DependenciasDoPortao = {
  estado: (slug) => estadoDoPortaoDoFollowUp(slug),
  vinculo: agendamentoDoVinculo,
  rede: () => carregarRede(),
  registrar: registrarDecisaoDoDegrau,
  agora: () => new Date(),
};

export interface ResultadoDoPortao {
  /** o que o portão decidiu (é o que vai para o registro, em papel ou ligado) */
  decisao: Decisao;
  /** o que quem envia DEVE fazer: no papel é sempre «mandar» (o envio não muda); ligada, a própria decisão; desligada, «mandar» sem ter lido nada */
  aplicar: Decisao;
}

const MANDAR_COMO_SEMPRE: Decisao = { tipo: 'mandar', motivo: 'chave desligada' };

/**
 * Passa o texto que o agente escreveu pelo portão, ANTES de o degrau seguir para o Kommo.
 * Desligada: devolve «mandar» sem ler nada nem registrar (a régua é a da main). Qualquer falha do portão manda o texto como hoje: a régua não para por causa dele.
 */
export async function passarPeloPortaoDoDegrau(
  a: { unit: Pick<Unit, 'id' | 'slug'> & Partial<Pick<Unit, 'businessHoursTimezone' | 'spineTimezone'>>; leadId: number; conversationId: string; indice: number; texto: string },
  deps: DependenciasDoPortao = dependenciasReais,
): Promise<ResultadoDoPortao> {
  try {
    const estado = deps.estado(a.unit.slug);
    if (estado === 'desligado') return { decisao: MANDAR_COMO_SEMPRE, aplicar: MANDAR_COMO_SEMPRE };
    const agora = deps.agora();
    const [consulta, rede] = await Promise.all([deps.vinculo(a.unit.id, a.leadId, fusoDaUnidade(a.unit)), deps.rede()]);
    const chave = `${a.conversationId}|${a.indice}`;
    const decisao = decidirDoDegrau(a.texto, { slug: a.unit.slug, consulta, rede, agora }, recusasVigentes(chave, agora.getTime()));
    if (estado === 'ligado' && decisao.tipo === 'calar') {
      // só o LIGADO conta recusa: o papel não impede nada e não pode fazer o ligado desistir antes de tentar
      if (recusasPorDegrau.size > 5000) recusasPorDegrau.clear();
      recusasPorDegrau.set(chave, { n: recusasVigentes(chave, agora.getTime()) + 1, ate: agora.getTime() + VALIDADE_DAS_RECUSAS_MS, motivo: decisao.motivo });
    } else if (decisao.tipo === 'mandar') {
      recusasPorDegrau.delete(chave);
    }
    deps.registrar(a.unit, a.leadId, decisao);
    return { decisao, aplicar: estado === 'ligado' ? decisao : { tipo: 'mandar', motivo: 'só no papel: o envio não muda' } };
  } catch (err) {
    logger.warn({ err: String(err), unit: a.unit.slug, leadId: a.leadId }, `${ID_FOLLOW_UP_UM_CEREBRO}: o portão falhou — o degrau sai como sempre`);
    const d: Decisao = { tipo: 'mandar', motivo: 'o portão falhou: o texto sai como sempre' };
    return { decisao: d, aplicar: d };
  }
}
