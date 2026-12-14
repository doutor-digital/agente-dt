/**
 * CAIXA QUE NÃO ENTREGA (14/12/2026). A caixa 3 de Parauapebas («WhatsApp oficial (antigo) · 5883», Channel::Whatsapp via Kapso) ficou muda em 08/12: o número passou a
 * entrar pela caixa 2 (Evolution) e o Kapso parou de receber (inscrição do webhook na Meta falhando). A régua não sabia: o Chatwoot ACEITA a mensagem (200), o envio
 * morre depois, sem `source_id`, e a régua gravava «mandei». Em 5 dias, 34 mensagens ao paciente saíram assim, e 6 lembretes foram dados como mandados pelas duas caixas.
 *
 * Aqui mora o que a régua precisa para NÃO falar por uma caixa assim:
 *  1. `caixaSemEntrega`: a caixa está parada se (a) o servidor foi avisado (`CRM_CAIXAS_SEM_ENVIO=3`, a mesma lista que já esconde a caixa do «Enviar por»; vale na hora) ou
 *     (b) uma caixa OFICIAL tem 5 ou mais saídas seguidas SEM o id do WhatsApp, a mais antiga com 6 h ou mais, e nada entregue depois (`semIdDoWhatsApp`; só lê o CRM).
 *     Aberto o episódio (b), ele FICA gravado até a caixa dar sinal de vida (uma saída com id ou uma mensagem de paciente depois do começo dele): a régua parou de escrever
 *     nela, então a prova velha não pode «vencer» por idade e reabrir a caixa sozinha. Leitura que falha, sem episódio aberto = não bloqueia (como era).
 *  2. A régua que segura um lembrete por caixa parada deixa UMA nota privada na conversa (a menina vê que ele NÃO saiu e por onde chamar). O desvio do lembrete para outra caixa
 *     ficou na branch feat/regua-desvio (sem PR).
 */
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { caixasSemEnvio } from './chatwoot-modo-whatsapp.js';
import { saidasDaCaixa, type SaidaLida } from './caixa-vigia-envio.js';
import { chamar, contextoDaCaixa, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';

const HORA = 3_600_000;
/** Saídas seguidas sem id do WhatsApp para a caixa valer como parada. */
export const MIN_SEM_ID = 5;
/** A mais antiga delas tem de ser mais velha que isto (um soluço de minutos não bloqueia a régua). */
export const HORAS_SEM_ID = 6;
/** Uma saída tem de ter pelo menos isto de idade para contar (o envio leva segundos; folga de 1 h como o vigia). */
export const GRACA_SEM_ID_MS = HORA;
/** Quanto do passado o detector lê. */
const JANELA_MS = 7 * 24 * HORA;
/** O veredito de uma caixa vale por isto (um ciclo da régua é de 10 min). */
const VALIDADE_DO_VEREDITO_MS = 9 * 60_000;
export const REGRA_EPISODIO = 'caixa-sem-entrega';
export const REGRA_EPISODIO_FIM = 'caixa-sem-entrega-fim';

// ── 1. o detector (puro) ─────────────────────────────────────────────────────────────────────────

export interface SemId {
  parada: boolean;
  /** quantas saídas seguidas sem id (depois da última que teve id ou foi entregue) */
  n: number;
  /** a mais antiga delas (ms) */
  desde: number | null;
}

/**
 * «N saídas seguidas sem id do WhatsApp por X horas»: depois da ÚLTIMA saída que teve id (ou virou entregue/lida), pelo menos `MIN_SEM_ID` saídas «enviadas» sem id, com mais de
 * 1 h de idade, e a mais antiga com `HORAS_SEM_ID` ou mais. Saída que FALHOU não entra (tem erro próprio, do destinatário ou do saldo: o vigia de envio parado cuida).
 * Saída sem a informação (`semId` ausente) vale como «tem id»: na dúvida a caixa NÃO é dada como parada. `depoisDe`: só conta o que veio depois (o fim do episódio anterior).
 */
export function semIdDoWhatsApp(saidas: readonly SaidaLida[], agora: number, depoisDe = 0): SemId {
  const todas = saidas.filter((s) => s.em > depoisDe);
  const comId = todas.filter((s) => s.semId !== true || s.status === 'delivered' || s.status === 'read');
  const ultimaComId = comId.length ? Math.max(...comId.map((s) => s.em)) : null;
  const seguidas = todas.filter((s) => s.semId === true && s.status === 'sent' && s.em <= agora - GRACA_SEM_ID_MS && (ultimaComId === null || s.em > ultimaComId));
  const desde = seguidas.length ? Math.min(...seguidas.map((s) => s.em)) : null;
  return { parada: seguidas.length >= MIN_SEM_ID && desde !== null && agora - desde >= HORAS_SEM_ID * HORA, n: seguidas.length, desde };
}

export interface CaixaSemEntrega {
  parada: boolean;
  motivo: 'configurada' | 'sem-id' | null;
  n: number;
  desde: number | null;
}

const NAO_PARADA: CaixaSemEntrega = { parada: false, motivo: null, n: 0, desde: null };
const veredictos = new Map<string, { em: number; v: CaixaSemEntrega }>();
export const _esquecerVeredictos = (): void => veredictos.clear();

/** O episódio «caixa sem entrega» guardado (uma linha por abertura e uma por fim, em `chatwoot_regua_disparo`, conversa 0). */
export interface MemoriaDoEpisodio {
  /** o episódio aberto e ainda sem fim; null = nenhum */
  aberto(caixa: number): Promise<{ desde: number } | null>;
  /** quando o último episódio terminou (ms); null = nunca. A prova velha de antes dele não conta. */
  ultimoFim(caixa: number): Promise<number | null>;
  abrir(caixa: number, desde: number, texto: string): Promise<void>;
  fechar(caixa: number, desde: number): Promise<void>;
}

export function memoriaNoBanco(): MemoriaDoEpisodio {
  return {
    async aberto(caixa) {
      const ult = await prisma.chatwootReguaDisparo.findFirst({ where: { caixa, conversationId: 0, regra: REGRA_EPISODIO }, orderBy: { criadoEm: 'desc' }, select: { chave: true } });
      if (!ult) return null;
      const fim = await prisma.chatwootReguaDisparo.findFirst({ where: { caixa, conversationId: 0, regra: REGRA_EPISODIO_FIM, chave: ult.chave }, select: { id: true } });
      const desde = Number(/^ep(\d+)$/.exec(ult.chave)?.[1]);
      return fim || !Number.isFinite(desde) ? null : { desde };
    },
    async ultimoFim(caixa) {
      const f = await prisma.chatwootReguaDisparo.findFirst({ where: { caixa, conversationId: 0, regra: REGRA_EPISODIO_FIM }, orderBy: { criadoEm: 'desc' }, select: { criadoEm: true } });
      return f ? f.criadoEm.getTime() : null;
    },
    async abrir(caixa, desde, texto) {
      try {
        await prisma.chatwootReguaDisparo.create({ data: { caixa, conversationId: 0, regra: REGRA_EPISODIO, chave: `ep${desde}`, modo: 'ligado', texto: texto.slice(0, 500) } });
      } catch (err) {
        if ((err as { code?: string })?.code !== 'P2002') throw err; // outra cópia do servidor já abriu: vale
      }
    },
    async fechar(caixa, desde) {
      try {
        await prisma.chatwootReguaDisparo.create({ data: { caixa, conversationId: 0, regra: REGRA_EPISODIO_FIM, chave: `ep${desde}`, modo: 'ligado', texto: 'a caixa deu sinal de vida' } });
      } catch (err) {
        if ((err as { code?: string })?.code !== 'P2002') throw err;
      }
    },
  };
}

export interface OpcoesDoVeredito {
  env?: NodeJS.ProcessEnv;
  agora?: number;
  /** a leitura das saídas (a do vigia de envio parado; o teste troca) */
  saidas?: (caixa: number, desdeMs: number) => Promise<SaidaLida[]>;
  /** o episódio gravado; sem ele o detector é sem memória (só o teste) */
  memoria?: MemoriaDoEpisodio;
  /** entrou mensagem de PACIENTE na caixa depois deste instante (ms)? Só lida com episódio aberto */
  entrouDepois?: (caixa: number, desdeMs: number) => Promise<boolean>;
}

/** O CRM lista as conversas da mais ativa para a menos: uma página basta para saber se alguém escreveu depois de `desdeMs`. */
export async function entrouMensagemDepois(ctx: ContextoChatwoot, caixa: number, desdeMs: number): Promise<boolean> {
  const r = (await chamar(ctx, 'GET', 'conversations', { query: { inbox_id: String(caixa), status: 'all', assignee_type: 'all', page: '1' }, baixa: true, origem: 'regua' })) as { data?: { payload?: unknown[] }; payload?: unknown[] } | null;
  const lista = (r?.data?.payload ?? r?.payload ?? []) as Array<{ last_non_activity_message?: { message_type?: unknown; created_at?: unknown } | null }>;
  return Array.isArray(lista) && lista.some((c) => Number(c?.last_non_activity_message?.message_type) === 0 && Number(c?.last_non_activity_message?.created_at) * 1000 > desdeMs);
}

/**
 * A caixa NÃO entrega? Configurada: sim, na hora. Senão, só uma caixa de WhatsApp OFICIAL (`oficial`) é examinada: o detector abre o episódio (e o grava); com episódio aberto a
 * caixa segue parada até uma saída com id/entregue, ou uma mensagem de paciente, depois do começo dele. Se o CRM não respondeu e não há episódio aberto, NÃO bloqueia (fica como
 * era; o aviso sai no log): trancar a régua por causa de uma leitura que falhou seria pior que o defeito.
 */
export async function caixaSemEntrega(ctx: ContextoChatwoot, caixa: number, oficial: boolean, o: OpcoesDoVeredito = {}): Promise<CaixaSemEntrega> {
  if (caixasSemEnvio(o.env ?? process.env).includes(caixa)) return { parada: true, motivo: 'configurada', n: 0, desde: null };
  if (!oficial) return NAO_PARADA;
  const agora = o.agora ?? Date.now();
  const chave = `${ctx.conta?.url ?? ''}|${ctx.conta?.conta ?? ''}|${caixa}`;
  const guardado = veredictos.get(chave);
  if (guardado && agora - guardado.em < VALIDADE_DO_VEREDITO_MS) return guardado.v;
  const guardar = (v: CaixaSemEntrega): CaixaSemEntrega => (veredictos.set(chave, { em: agora, v }), v);
  let aberto: { desde: number } | null = null;
  let fim: number | null = null;
  try {
    aberto = (await o.memoria?.aberto(caixa)) ?? null;
    fim = (await o.memoria?.ultimoFim(caixa)) ?? null;
  } catch (err) {
    logger.warn({ caixa, err: String(err).slice(0, 200) }, 'régua: não consegui ler o episódio «caixa sem entrega» — decido só pelo que o CRM mostra agora');
  }
  try {
    const saidas = await (o.saidas ?? ((cx, desde) => saidasDaCaixa(ctx, cx, desde)))(caixa, agora - JANELA_MS);
    if (aberto) {
      const voltou = saidas.some((s) => s.em > aberto!.desde && (s.semId === false || s.status === 'delivered' || s.status === 'read')) || (await (o.entrouDepois ?? ((cx, d) => entrouMensagemDepois(ctx, cx, d)))(caixa, aberto.desde));
      if (!voltou) return guardar({ parada: true, motivo: 'sem-id', n: 0, desde: aberto.desde });
      await o.memoria?.fechar(caixa, aberto.desde);
      logger.info({ caixa, desde: new Date(aberto.desde).toISOString() }, 'régua: a caixa deu sinal de vida — volta a falar por ela');
      return guardar(NAO_PARADA);
    }
    const r = semIdDoWhatsApp(saidas, agora, fim ?? 0);
    if (!r.parada || r.desde === null) return guardar(NAO_PARADA);
    await o.memoria?.abrir(caixa, r.desde, `${r.n} saídas seguidas sem id do WhatsApp desde ${new Date(r.desde).toISOString()}: a caixa não entrega`).catch((err) => logger.warn({ caixa, err: String(err).slice(0, 200) }, 'régua: não consegui gravar o episódio «caixa sem entrega»'));
    return guardar({ parada: true, motivo: 'sem-id', n: r.n, desde: r.desde });
  } catch (err) {
    logger.warn({ caixa, err: String(err).slice(0, 200) }, 'régua: não consegui conferir se a caixa entrega');
    // com episódio aberto a caixa SEGUE parada (a leitura falhar não é prova de que voltou); sem episódio, não bloqueia
    return aberto ? { parada: true, motivo: 'sem-id', n: 0, desde: aberto.desde } : NAO_PARADA;
  }
}
