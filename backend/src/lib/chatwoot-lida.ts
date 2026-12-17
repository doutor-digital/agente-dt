/**
 * "LIDA" (✓✓ azul) no Chatwoot para o que sai pelo CELULAR da unidade (pedido do João, 12/11/2026).
 *
 * O Evolution só repassa "lida" ao Chatwoot quando a mensagem nasceu no Chatwoot: para a que a equipe manda pelo celular ele não
 * guarda o identificador do contato na caixa (`chatwootContactInboxSourceId` fica vazio) e o aviso morre. Aqui o agente-dt recebe
 * o webhook `messages.update` do Evolution (status READ/PLAYED de mensagem NOSSA), acha a conversa pelo telefone e chama o
 * `update_last_seen` da API pública do Chatwoot — o mesmo que o Evolution faria. Resultado: tudo o que mandamos até ali vira ✓✓.
 *
 *  - Não manda nada a ninguém: só marca "visto pelo contato".
 *  - Chave na URL (`?k=`), derivada do token do Chatwoot (sem env novo; o log mascara `k=`).
 *  - Só as instâncias do mapa. Grupo e contato sem telefone (@lid sem número alternativo) ficam de fora.
 *  - Um aviso de leitura costuma vir em rajada (várias mensagens lidas de uma vez): o mesmo telefone só é marcado 1× a cada 20 s.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { logger } from './logger.js';
import { INSTANCIA_CAIXA, contaDaCaixa } from './chatwoot-unidades.js';
import { chamar, contextoDaCaixa, contextoDoAmbiente, tokenParaChaveDaConta, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
// (import circular de propósito: `chatwoot-wa-presenca` usa `portaDaLidaDaCaixa` daqui, e nenhum dos dois usa o outro na carga do módulo, só dentro de funções)
import { registrarPresencaDoWebhook } from './chatwoot-wa-presenca.js';
import { registrarGrupoDoWebhook, depsPadraoDaEntrada } from './crm-grupos-entrada.js';
import { pedirFotoDoGrupo } from './crm-grupos-fotos.js';
import { consultaDaOrigem } from './chatwoot-entrega-origem.js';

/** instância do Evolution → caixa do Chatwoot */
export { INSTANCIA_CAIXA };
export const INTERVALO_MESMO_TELEFONE_MS = 20_000;
const VALIDADE_DO_ALVO_MS = 30 * 60_000;

export function chaveDaLida(tokenChatwoot: string): string {
  return createHmac('sha256', tokenChatwoot).update('evolution-lida-v1').digest('hex').slice(0, 32);
}

export function chaveDaLidaConfere(tokenChatwoot: string | undefined, recebida: unknown): boolean {
  if (!tokenChatwoot || typeof recebida !== 'string' || recebida.length !== 32) return false;
  const a = Buffer.from(chaveDaLida(tokenChatwoot));
  const b = Buffer.from(recebida);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface AvisoDeLeitura {
  instancia: string;
  /** só dígitos, com o 55 */
  telefone: string;
}

/** Corpo do webhook do Evolution → aviso de leitura de mensagem nossa, ou null. Aceita `data` objeto ou lista. */
export function avisoDaLeitura(corpo: any): AvisoDeLeitura | null {
  const evento = String(corpo?.event ?? '').toLowerCase().replace(/_/g, '.');
  if (evento !== 'messages.update') return null;
  const instancia = String(corpo?.instance ?? '').trim();
  if (!instancia) return null;
  const itens: any[] = Array.isArray(corpo?.data) ? corpo.data : [corpo?.data];
  for (const d of itens) {
    const status = String(d?.status ?? d?.update?.status ?? '').toUpperCase();
    if (status !== 'READ' && status !== 'PLAYED') continue;
    if (d?.fromMe !== true && d?.key?.fromMe !== true) continue;
    const jid = [d?.remoteJid, d?.remoteJidAlt, d?.key?.remoteJid, d?.key?.remoteJidAlt].find(
      (j): j is string => typeof j === 'string' && /@s\.whatsapp\.net$/.test(j),
    );
    if (!jid) continue;
    const telefone = jid.split('@')[0]!.replace(/\D/g, '');
    if (telefone.length < 10) continue;
    return { instancia, telefone };
  }
  return null;
}

export interface AvisoDeEntrega {
  instancia: string;
  /** só dígitos, com o 55; null = o aviso veio sem telefone usável (ex.: só `@lid`) e a conversa é achada pelo `keyId` */
  telefone: string | null;
  /** id da mensagem no WhatsApp (o que o Chatwoot guarda como `WAID:<id>` em `source_id`); null = o aviso não trouxe */
  keyId: string | null;
}

/** Corpo do webhook do Evolution → aviso de ENTREGA (DELIVERY_ACK) de mensagem nossa, ou null. Mesma leitura de telefone do aviso de leitura. */
export type MotivoDeDescarte = 'naoNossa' | 'grupo' | 'soLid' | 'semJid' | 'telefoneCurto';

type LeituraDaEntrega = { descarte: MotivoDeDescarte } | { telefone: string | null; keyId: string | null };

/**
 * Um item DELIVERY_ACK do Evolution: é entrega de mensagem NOSSA (`fromMe`)? Tem telefone usável (`@s.whatsapp.net` com 10+ dígitos)? Sem telefone mas com o
 * `keyId` (o caso do `@lid`, o id interno do WhatsApp que não é o telefone) o aviso vale: a conversa é achada pelo `WAID:<keyId>`. Sem nenhum dos dois, descarta
 * e diz por quê. `fromMe=false` é entrega de mensagem do PACIENTE: ignorar está certo.
 */
function lerEntrega(d: any): LeituraDaEntrega {
  if (d?.fromMe !== true && d?.key?.fromMe !== true) return { descarte: 'naoNossa' };
  const bruto = d?.keyId ?? d?.key?.id;
  const keyId = typeof bruto === 'string' && /^[A-Za-z0-9]{6,64}$/.test(bruto) ? bruto : null;
  const jids = [d?.remoteJid, d?.remoteJidAlt, d?.key?.remoteJid, d?.key?.remoteJidAlt].filter((j): j is string => typeof j === 'string');
  // grupo e lista de transmissão ficam de fora, como no «lida»
  if (jids.some((j) => /@(?:g\.us|broadcast)$/.test(j))) return { descarte: 'grupo' };
  const jid = jids.find((j) => /@s\.whatsapp\.net$/.test(j));
  if (jid) {
    const telefone = jid.split('@')[0]!.replace(/\D/g, '');
    if (telefone.length >= 10) return { telefone, keyId };
    return keyId ? { telefone: null, keyId } : { descarte: 'telefoneCurto' };
  }
  if (keyId) return { telefone: null, keyId };
  return { descarte: jids.some((j) => /@lid$/.test(j)) ? 'soLid' : 'semJid' };
}

function itensDeStatus(corpo: any, status: string): any[] {
  const evento = String(corpo?.event ?? '').toLowerCase().replace(/_/g, '.');
  if (evento !== 'messages.update') return [];
  const itens: any[] = Array.isArray(corpo?.data) ? corpo.data : [corpo?.data];
  return itens.filter((d) => String(d?.status ?? d?.update?.status ?? '').toUpperCase() === status);
}

export function avisosDaEntrega(corpo: any): AvisoDeEntrega[] {
  const instancia = String(corpo?.instance ?? '').trim();
  if (!instancia) return [];
  const avisos: AvisoDeEntrega[] = [];
  for (const d of itensDeStatus(corpo, 'DELIVERY_ACK')) {
    const l = lerEntrega(d);
    if (!('descarte' in l)) avisos.push({ instancia, telefone: l.telefone, keyId: l.keyId });
  }
  return avisos;
}

/** Só contagem (para o log; nunca jid, telefone nem id): por que os DELIVERY_ACK do corpo foram descartados, quantos valem e quantos valem sem telefone (só pelo keyId). */
export function descartesDaEntrega(corpo: any): Record<MotivoDeDescarte | 'validos' | 'soPeloKeyId', number> {
  const c = { naoNossa: 0, grupo: 0, soLid: 0, semJid: 0, telefoneCurto: 0, validos: 0, soPeloKeyId: 0 };
  for (const d of itensDeStatus(corpo, 'DELIVERY_ACK')) {
    const l = lerEntrega(d);
    if ('descarte' in l) c[l.descarte]++;
    else {
      c.validos++;
      if (!l.telefone) c.soPeloKeyId++;
    }
  }
  return c;
}

/** O primeiro aviso de entrega do corpo, ou null. */
export const avisoDaEntrega = (corpo: any): AvisoDeEntrega | null => avisosDaEntrega(corpo)[0] ?? null;

/** Só a contagem (para o log): quantos itens do corpo são DELIVERY_ACK e quantos são leitura (READ/PLAYED). Nunca o conteúdo. */
export function contarStatus(corpo: any): { entregas: number; leituras: number } {
  const evento = String(corpo?.event ?? '').toLowerCase().replace(/_/g, '.');
  if (evento !== 'messages.update') return { entregas: 0, leituras: 0 };
  const itens: any[] = Array.isArray(corpo?.data) ? corpo.data : [corpo?.data];
  let entregas = 0;
  let leituras = 0;
  for (const d of itens) {
    const status = String(d?.status ?? d?.update?.status ?? '').toUpperCase();
    if (status === 'DELIVERY_ACK') entregas++;
    else if (status === 'READ' || status === 'PLAYED') leituras++;
  }
  return { entregas, leituras };
}

/** Mesmo número? Compara DDI+DDD e os 8 últimos dígitos (o Brasil tem o mesmo celular com e sem o 9). */
export function mesmoTelefone(a: string, b: string): boolean {
  const x = a.replace(/\D/g, '');
  const y = b.replace(/\D/g, '');
  if (x.length < 10 || y.length < 10) return false;
  return x.slice(0, 4) === y.slice(0, 4) && x.slice(-8) === y.slice(-8);
}

/** A mesma regra de `mesmoTelefone` como chave de agrupamento (DDI+DDD e 8 últimos dígitos): telefones «iguais» dão a mesma chave. null = curto demais. */
export function chaveDoTelefone(t: string | undefined | null): string | null {
  const d = String(t ?? '').replace(/\D/g, '');
  return d.length < 10 ? null : `${d.slice(0, 4)}|${d.slice(-8)}`;
}

export interface Alvo {
  conversa: number;
  sourceId: string;
}

export interface PortaDaLida {
  inboxIdentifier(caixa: number): Promise<string | null>;
  alvo(caixa: number, telefone: string): Promise<Alvo | null>;
  marcar(identificador: string, alvo: Alvo): Promise<void>;
}

/** `origem`/`baixa`: quem pede (conta no log do Chatwoot) e se é trabalho de FUNDO (passa pelo freio de `chatwoot-limite`). Sem eles, o comportamento de sempre. */
export function portaDoChatwoot(ctx: ContextoChatwoot, o: { origem?: string; baixa?: boolean } = {}): PortaDaLida {
  const extra = { ...(o.origem ? { origem: o.origem } : {}), ...(o.baixa ? { baixa: true } : {}) };
  return {
    async inboxIdentifier(caixa) {
      const r = (await chamar(ctx, 'GET', `inboxes/${caixa}`, extra)) as { inbox_identifier?: unknown } | null;
      return typeof r?.inbox_identifier === 'string' && r.inbox_identifier ? r.inbox_identifier : null;
    },
    async alvo(caixa, telefone) {
      const busca = (await chamar(ctx, 'GET', 'contacts/search', { query: { q: telefone.slice(-8) }, ...extra })) as { payload?: any[] } | null;
      const contatos = (busca?.payload ?? []).filter((c) => typeof c?.phone_number === 'string' && mesmoTelefone(c.phone_number, telefone));
      let melhor: { conversa: number; contato: number; atividade: number } | null = null;
      for (const c of contatos) {
        const r = (await chamar(ctx, 'GET', `contacts/${Number(c.id)}/conversations`, extra)) as { payload?: any[] } | null;
        for (const conv of r?.payload ?? []) {
          if (Number(conv?.inbox_id) !== caixa) continue;
          const atividade = Number(conv?.last_activity_at) || 0;
          if (!melhor || atividade > melhor.atividade) melhor = { conversa: Number(conv.id), contato: Number(c.id), atividade };
        }
      }
      if (!melhor) return null;
      const ci = (await chamar(ctx, 'GET', `contacts/${melhor.contato}/contactable_inboxes`, extra)) as { payload?: any[] } | null;
      const sourceId = (ci?.payload ?? []).find((x) => Number(x?.inbox?.id) === caixa)?.source_id;
      return typeof sourceId === 'string' && sourceId ? { conversa: melhor.conversa, sourceId } : null;
    },
    async marcar(identificador, alvo) {
      const conta = ctx.conta;
      if (!conta) return;
      const url = `${conta.url}/public/api/v1/inboxes/${encodeURIComponent(identificador)}/contacts/${encodeURIComponent(alvo.sourceId)}/conversations/${alvo.conversa}/update_last_seen`;
      const r = await ctx.fetch(url, { method: 'POST', signal: AbortSignal.timeout(30_000) });
      if (!r.ok) throw new Error(`Chatwoot ${r.status} no update_last_seen da conversa ${alvo.conversa}`);
    },
  };
}

/** Estado em memória: identificador da caixa, alvo por telefone e a última marcação por telefone. */
export interface MemoriaDaLida {
  identificadores: Map<number, string>;
  alvos: Map<string, { alvo: Alvo; ate: number }>;
  ultima: Map<string, number>;
}
export const novaMemoriaDaLida = (): MemoriaDaLida => ({ identificadores: new Map(), alvos: new Map(), ultima: new Map() });

export type ResultadoDaLida = 'marcada' | 'ignorada' | 'repetida' | 'sem-conversa';

export async function processarLeitura(aviso: AvisoDeLeitura, porta: PortaDaLida, mem: MemoriaDaLida, agora: number): Promise<ResultadoDaLida> {
  const caixa = INSTANCIA_CAIXA[aviso.instancia];
  if (!caixa) return 'ignorada';
  const chave = `${caixa}:${aviso.telefone}`;
  const antes = mem.ultima.get(chave);
  if (antes !== undefined && agora - antes < INTERVALO_MESMO_TELEFONE_MS) return 'repetida';
  mem.ultima.set(chave, agora);
  let identificador = mem.identificadores.get(caixa);
  if (!identificador) {
    identificador = (await porta.inboxIdentifier(caixa)) ?? undefined;
    if (!identificador) return 'sem-conversa';
    mem.identificadores.set(caixa, identificador);
  }
  const guardado = mem.alvos.get(chave);
  let alvo = guardado && guardado.ate > agora ? guardado.alvo : null;
  if (!alvo) {
    alvo = await porta.alvo(caixa, aviso.telefone);
    if (!alvo) return 'sem-conversa';
    mem.alvos.set(chave, { alvo, ate: agora + VALIDADE_DO_ALVO_MS });
  }
  try {
    await porta.marcar(identificador, alvo);
  } catch (err) {
    // a conversa pode ter mudado (nova conversa do mesmo contato): esquece o alvo e tenta achar de novo uma vez
    mem.alvos.delete(chave);
    const novo = await porta.alvo(caixa, aviso.telefone);
    if (!novo) throw err;
    mem.alvos.set(chave, { alvo: novo, ate: agora + VALIDADE_DO_ALVO_MS });
    await porta.marcar(identificador, novo);
  }
  return 'marcada';
}

// ── "entregue" (✓✓ cinza) ───────────────────────────────────────────────────────────────────────────
//
// O Evolution manda `messages.update` com status DELIVERY_ACK para cada mensagem nossa que chegou ao aparelho, mas o agente-dt só
// repassava o "lida" (via update_last_seen): na caixa do número da unidade (Channel::Api) a mensagem ia de "enviada" direto a "lida".
// Aqui o aviso vira `PATCH conversations/<id>/messages/<id> {status: delivered}`. O Chatwoot (StatusUpdateService) só aceita avançar,
// mas não dependemos só dele: só mexemos em quem ainda está "sent".

export interface MensagemDaConversa {
  id: number;
  /** 1 = nossa (outgoing) */
  tipo: number;
  privada: boolean;
  /** 'sent' | 'delivered' | 'read' | 'failed' | 'progress' (o número do enum também é tolerado) */
  status: string;
  sourceId: string | null;
  /** quando o Chatwoot a criou (segundos desde 1970); null/ausente = o Chatwoot não disse */
  criadaEm?: number | null;
  /** o texto (vazio/ausente em mídia sem legenda) */
  conteudo?: string | null;
}

/**
 * O que a Evolution guardou da mensagem que ela mesma enviou (achada pelo `keyId` do aviso). É a ÚNICA ponte entre o id do WhatsApp e a mensagem do Chatwoot que nasceu no
 * Chatwoot (Sofia, régua, resposta da equipe pelo CRM): o Chatwoot grava essa mensagem SEM `source_id` e o aviso de entrega vem só com o `@lid` do paciente. Medido em 17/12: a
 * Evolution guarda o telefone verdadeiro (`key.remoteJid` @s.whatsapp.net), o texto e o horário do envio.
 */
export interface OrigemDaMensagem {
  /** só dígitos; null = a Evolution também só conhece o `@lid` */
  telefone: string | null;
  texto: string | null;
  /** segundos desde 1970 */
  enviadaEm: number | null;
}

export interface PortaDaEntrega extends PortaDaLida {
  mensagens(conversa: number): Promise<MensagemDaConversa[]>;
  /** pergunta à Evolution quem é a mensagem do `keyId` (null = ela não a conhece ou não está configurada para esta caixa). Ausente = só o caminho pelo `WAID`. */
  origem?(keyId: string): Promise<OrigemDaMensagem | null>;
  entregar(conversa: number, mensagem: number): Promise<void>;
  /** as conversas da caixa com atividade mais recente (a primeira página da lista, da mais nova para a mais velha) */
  recentes(caixa: number): Promise<number[]>;
}

const STATUS_POR_NUMERO = ['sent', 'delivered', 'read', 'failed'];
const normalizaStatus = (s: unknown): string => (typeof s === 'number' ? (STATUS_POR_NUMERO[s] ?? 'desconhecido') : String(s ?? '').toLowerCase());

export function portaDaEntregaDoChatwoot(ctx: ContextoChatwoot, origem?: PortaDaEntrega['origem']): PortaDaEntrega {
  return {
    ...portaDoChatwoot(ctx),
    ...(origem ? { origem } : {}),
    async mensagens(conversa) {
      const r = (await chamar(ctx, 'GET', `conversations/${conversa}/messages`)) as { payload?: any[] } | null;
      return (r?.payload ?? []).map((m) => ({
        id: Number(m?.id),
        tipo: Number(m?.message_type),
        privada: m?.private === true,
        status: normalizaStatus(m?.status),
        sourceId: typeof m?.source_id === 'string' && m.source_id ? m.source_id : null,
        criadaEm: Number.isFinite(Number(m?.created_at)) && Number(m.created_at) > 0 ? Number(m.created_at) : null,
        conteudo: typeof m?.content === 'string' ? m.content : null,
      }));
    },
    async recentes(caixa) {
      const r = (await chamar(ctx, 'GET', 'conversations', { query: { inbox_id: String(caixa), status: 'all', assignee_type: 'all', page: '1' } })) as { data?: { payload?: any[] }; payload?: any[] } | null;
      return (r?.data?.payload ?? r?.payload ?? []).map((c) => Number(c?.id)).filter((n) => Number.isInteger(n) && n > 0);
    },
    async entregar(conversa, mensagem) {
      await chamar(ctx, 'PATCH', `conversations/${conversa}/messages/${mensagem}`, { corpo: { status: 'delivered' } });
    },
  };
}

/**
 * Quais mensagens da conversa o aviso de entrega marca. Tudo parte da mensagem CONFIRMADA: a que tem o `WAID:<keyId>` do aviso.
 *  - a confirmada, se ainda está em "sent" (lida/entregue/falha nunca são mexidas: não há regressão);
 *  - as nossas, públicas, em "sent" e SEM `source_id` (a Sofia e parte das da equipe: o Evolution não grava o id nelas) criadas ANTES dela
 *    (id menor): o WhatsApp entrega na ordem, então o que veio antes de uma mensagem entregue também foi.
 * Mensagem criada DEPOIS da confirmada nunca é marcada (pode nem ter saído). Se o `keyId` é nulo ou não está nesta conversa não há âncora:
 * nada é marcado (uma sem id não é «provada» por aviso de outra mensagem). Quem tem OUTRO `source_id` espera o aviso dele.
 */
export function mensagensParaEntregar(msgs: MensagemDaConversa[], keyId: string | null): number[] {
  if (!keyId) return [];
  const ancora = msgs.find((m) => m.tipo === 1 && !m.privada && m.sourceId === `WAID:${keyId}` && Number.isFinite(m.id));
  if (!ancora) return [];
  return msgs
    .filter((m) => m.tipo === 1 && !m.privada && m.status === 'sent' && Number.isFinite(m.id) && (m.id === ancora.id || (m.sourceId === null && m.id < ancora.id)))
    .map((m) => m.id);
}

export type ResultadoDaEntrega = 'entregue' | 'ignorada' | 'repetida' | 'sem-conversa' | 'nada-a-marcar' | 'ambigua';

/** quanto o Chatwoot pode ter criado a mensagem ANTES de a Evolution a enviar (medido em 5 dias, 361 mensagens: de 1 a 20 s; a folga é o triplo) */
export const JANELA_DA_ORIGEM_S = 60;

/**
 * Janela das mensagens em «falhou» que CONTAM como possível dona do aviso. O Chatwoot marca «falhou» quando a chamada à Evolution estoura (Net::ReadTimeout, 60 s), mas a Evolution pode
 * enviar a mensagem depois mesmo assim: o aviso de entrega dela chega com a mensagem ainda «falhou» e, se a equipe reenviou o mesmo texto, a cópia nova (em «sent») não é a dona do aviso.
 * Por isso a janela é maior que a das «sent»: cobre o tempo do estouro (60 s) mais a demora do envio tardio. Contar demais só custa um ✓ a menos (nunca um ✓✓ errado).
 */
export const JANELA_DO_FALHOU_S = 300;

/** o texto sem o que a Evolution/o Chatwoot trocam no caminho: espaço, quebra, `*`/`_`/`~`/crase (formatação) e `\` (quebra de linha do editor do CRM). Medido em 17/12: 299 de 299 iguais assim. */
const soLetras = (t: string | null | undefined): string => String(t ?? '').toLowerCase().replace(/[\s*_~`\\]+/g, '');

/**
 * A mensagem do Chatwoot que a Evolution enviou (`origem`), ou um motivo. SEM palpite: só a que está em «sent», é nossa, pública, SEM `source_id` (as que têm outro id esperam o
 * aviso delas), foi criada até `JANELA_DA_ORIGEM_S` antes do envio E tem o MESMO texto que a Evolution enviou (mídia sem legenda: os dois vazios). Sobrou uma: é ela. Sobrou mais de
 * uma (ex.: o mesmo «ok» duas vezes na janela): `ambigua`, e nada é marcado. Nenhuma: `nenhuma`.
 * Mensagem de mesmo texto em «falhou» (até `JANELA_DO_FALHOU_S` antes do envio) também CONTA como candidata: o envio dela pode ter saído tarde e ser o dono do aviso; se há outra «sent» do
 * mesmo texto, é `ambigua` (não marca nenhuma). Só «falhou» e nenhuma «sent»: `nenhuma` (a «falhou» nunca é mexida).
 */
export function mensagemDaOrigem(msgs: MensagemDaConversa[], origem: OrigemDaMensagem): { id: number } | 'nenhuma' | 'ambigua' {
  if (origem.enviadaEm === null || !Number.isFinite(origem.enviadaEm)) return 'nenhuma';
  const enviada = origem.enviadaEm;
  const texto = soLetras(origem.texto);
  const candidatas = msgs.filter(
    (m) =>
      m.tipo === 1 &&
      !m.privada &&
      (m.status === 'sent' || m.status === 'failed') &&
      m.sourceId === null &&
      Number.isFinite(m.id) &&
      typeof m.criadaEm === 'number' &&
      m.criadaEm <= enviada + 5 &&
      enviada - m.criadaEm <= (m.status === 'failed' ? JANELA_DO_FALHOU_S : JANELA_DA_ORIGEM_S) &&
      soLetras(m.conteudo) === texto,
  );
  if (candidatas.length > 1) return 'ambigua';
  return candidatas.length === 1 && candidatas[0]!.status === 'sent' ? { id: candidatas[0]!.id } : 'nenhuma';
}

/** Estado em memória: o mesmo `keyId` repetido pelo Evolution não é refeito por 60 s. */
export const novaMemoriaDaEntrega = (): Map<string, number> => new Map();
const VALIDADE_DO_KEYID_MS = 60_000;
/** quantas conversas recentes da caixa são olhadas para achar o `WAID` quando o aviso não traz telefone */
const CONVERSAS_RECENTES_NO_LID = 6;

export async function processarEntrega(
  aviso: AvisoDeEntrega,
  porta: PortaDaEntrega,
  mem: MemoriaDaLida,
  vistos: Map<string, number>,
  agora: number,
): Promise<ResultadoDaEntrega> {
  const caixa = INSTANCIA_CAIXA[aviso.instancia];
  if (!caixa) return 'ignorada';
  if (aviso.keyId) {
    for (const [k, quando] of vistos) if (agora - quando > VALIDADE_DO_KEYID_MS) vistos.delete(k);
    if (vistos.has(`${caixa}:${aviso.keyId}`)) return 'repetida';
  }
  // A Evolution é consultada no máximo UMA vez por aviso, e só quando precisa: sem telefone no aviso (só `@lid`) ou quando o `WAID` não achou nada (mensagem que nasceu no Chatwoot).
  let origem: OrigemDaMensagem | null | undefined;
  let erroDaOrigem: unknown = null;
  const origemDoAviso = async (): Promise<OrigemDaMensagem | null> => {
    if (origem !== undefined) return origem;
    origem = null;
    if (!aviso.keyId || !porta.origem) return origem;
    try {
      origem = await porta.origem(aviso.keyId);
    } catch (err) {
      erroDaOrigem = err; // o caminho pelo WAID ainda pode servir; se nada marcar, o erro sobe (nunca silêncio)
    }
    return origem;
  };
  let telefone = aviso.telefone;
  const telefoneDoAviso = Boolean(telefone);
  if (!telefone && aviso.keyId) telefone = (await origemDoAviso())?.telefone ?? null;
  let conversa = 0;
  let msgs: MensagemDaConversa[] = [];
  let achouConversa = false;
  if (telefone) {
    const chave = `${caixa}:${telefone}`;
    const guardado = mem.alvos.get(chave);
    let alvo = guardado && guardado.ate > agora ? guardado.alvo : null;
    if (!alvo) {
      alvo = await porta.alvo(caixa, telefone);
      if (alvo) mem.alvos.set(chave, { alvo, ate: agora + VALIDADE_DO_ALVO_MS });
    }
    if (alvo) {
      conversa = alvo.conversa;
      msgs = await porta.mensagens(conversa);
      achouConversa = true;
    } else if (telefoneDoAviso) {
      if (erroDaOrigem) throw erroDaOrigem;
      return 'sem-conversa';
    }
    // telefone que só a Evolution deu e que o Chatwoot não achou (formato/9º dígito): segue para o `WAID` nas conversas recentes, como antes desta mudança
  }
  // acha a conversa pelo `WAID:<keyId>` entre as mais recentes DESTA caixa (a entrega chega logo depois do envio)
  const acharPeloWaid = async (): Promise<{ conversa: number; msgs: MensagemDaConversa[] } | null> => {
    const alvoId = `WAID:${aviso.keyId}`;
    for (const c of (await porta.recentes(caixa)).slice(0, CONVERSAS_RECENTES_NO_LID)) {
      const m = await porta.mensagens(c);
      if (m.some((x) => x.tipo === 1 && !x.privada && x.sourceId === alvoId)) return { conversa: c, msgs: m };
    }
    return null;
  };
  const temWaid = (ms: MensagemDaConversa[]): boolean => Boolean(aviso.keyId) && ms.some((m) => m.tipo === 1 && !m.privada && m.sourceId === `WAID:${aviso.keyId}`);
  if (!achouConversa) {
    // sem telefone usável (só `@lid`): acha a conversa pelo `WAID`. Sem achar, não marca.
    if (!aviso.keyId) return 'sem-conversa';
    const achada = await acharPeloWaid();
    if (!achada) {
      if (erroDaOrigem) throw erroDaOrigem;
      return 'sem-conversa';
    }
    conversa = achada.conversa;
    msgs = achada.msgs;
  }
  let ids = mensagensParaEntregar(msgs, aviso.keyId);
  let ambigua = false;
  // Só quando o `WAID` NÃO está na conversa (a mensagem nasceu no Chatwoot, sem `source_id`). Se ele está e a mensagem já foi entregue/lida, o aviso é desta mensagem e nenhuma outra pode ser «a dele».
  let temAncora = temWaid(msgs);
  if (!ids.length && aviso.keyId && !temAncora) {
    // a Evolution diz quando a mensagem foi enviada e o texto; só a ÚNICA candidata é marcada.
    const o = await origemDoAviso();
    if (o) {
      const achada = mensagemDaOrigem(msgs, o);
      if (achada === 'ambigua') ambigua = true;
      else if (achada !== 'nenhuma') ids = [achada.id];
    }
    // O telefone veio SÓ da Evolution e a conversa dele não marcou nada nem tem o `WAID`: a mensagem pode ser do celular da unidade, em OUTRA conversa (contato duplicado pelo `@lid`, ou alvo
    // velho em memória). Cai na busca de sempre, pelo `WAID` nas conversas recentes — o que o caminho antigo já fazia com aviso só de `@lid`.
    if (!ids.length && !telefoneDoAviso) {
      const achada = await acharPeloWaid();
      if (achada) {
        conversa = achada.conversa;
        msgs = achada.msgs;
        ids = mensagensParaEntregar(msgs, aviso.keyId);
        temAncora = true;
        ambigua = false;
      }
    }
  }
  for (const id of ids) await porta.entregar(conversa, id);
  // o keyId só é lembrado DEPOIS de o Chatwoot responder bem: se algo falhou, o aviso repetido pelo Evolution tenta de novo
  if (ids.length && aviso.keyId) vistos.set(`${caixa}:${aviso.keyId}`, agora);
  // O erro da Evolution só sobe se a mensagem do aviso não foi achada: com o `WAID` na conversa (mesmo já lida) o aviso foi resolvido sem ela, e «não consegui marcar» seria alarme falso.
  if (!ids.length && erroDaOrigem && !temAncora) throw erroDaOrigem;
  return ids.length ? 'entregue' : ambigua ? 'ambigua' : 'nada-a-marcar';
}

// ── a rota ─────────────────────────────────────────────────────────────────────────────────────────

/** A memória é uma só (as chaves já levam a caixa, que é única na instalação); a PORTA é uma por conta do Chatwoot. */
const memoriaDaLida = novaMemoriaDaLida();
const keyIdsDaEntrega = novaMemoriaDaEntrega();
const portasDaLida = new Map<string, { assinatura: string; porta: PortaDaLida }>();

/** Só para os testes. */
export const esquecerPortasDaLida = (): void => portasDaLida.clear();

/**
 * A porta do Chatwoot da CONTA da caixa. null = caixa de unidade sem conta válida (ou Chatwoot não configurado): RECUSA, nunca a conta 1.
 * Parauapebas: o contexto do ambiente, como sempre. A porta guardada vale enquanto a conta, o endereço e o token forem os mesmos: se a
 * configuração recarregou e algum mudou, a porta é refeita (a memória não tem nada da conta, então não se perde).
 */
export function portaDaLidaDaCaixa(caixa: number, e: NodeJS.ProcessEnv = process.env, o: { origem?: string; baixa?: boolean } = {}): PortaDaLida | null {
  const base = contextoDoAmbiente(e);
  if (!base) return null;
  const ctx = contextoDaCaixa(base, caixa, e);
  if (!ctx?.conta) return null;
  const assinatura = [ctx.conta.url, ctx.conta.conta, ctx.conta.token].join('\u0000');
  const k = `${ctx.conta.conta}:${o.origem ?? ''}:${o.baixa ? 'b' : ''}`;
  const guardada = portasDaLida.get(k);
  if (guardada && guardada.assinatura === assinatura) return guardada.porta;
  const porta = portaDoChatwoot(ctx, o);
  portasDaLida.set(k, { assinatura, porta });
  return porta;
}

/** POST /api/public/evolution/lida?k=<chave> — webhook `messages.update` do Evolution. Responde na hora; o trabalho segue depois. */
export function lidaEvolutionHandler(req: Request, res: Response): void {
  // A chave é da CONTA da caixa que a instância alimenta (derivada do token dela): a de Parauapebas não vale para a caixa de outra clínica.
  // a instância vem do corpo (qualquer evento dela, não só o de leitura): o Evolution manda outros e eles também precisam passar com a chave certa
  const instancia = String((req.body as { instance?: unknown } | undefined)?.instance ?? '').trim();
  const caixa = instancia ? INSTANCIA_CAIXA[instancia] : undefined;
  const aviso = avisoDaLeitura(req.body);
  let token: string | undefined = process.env.CHATWOOT_API_TOKEN?.trim(); // instância desconhecida ou aviso torto: só a chave do ambiente
  if (caixa) {
    const conta = contaDaCaixa(caixa); // número = conta própria; null = a do ambiente; undefined = clínica sem conta válida (nenhuma chave vale)
    token = typeof conta === 'number' ? tokenParaChaveDaConta(conta) : conta === null ? token : undefined;
  }
  if (!chaveDaLidaConfere(token, req.query.k)) {
    res.status(401).json({ error: 'chave inválida' });
    return;
  }
  res.json({ ok: true });
  // `PRESENCE_UPDATE` (digitando/online): só as contas de CHATWOOT_WA_PRESENCA_CONTAS; vazio = ignora sem tocar em nada. Nunca lança.
  if (caixa) void registrarPresencaDoWebhook(req.body);
  // `MESSAGES_UPSERT` de GRUPO escolhido na aba «Grupos» (chave `chatwoot-grupos`, desligada por padrão: sai na hora). Só grava na tabela dos grupos; nada vai ao Chatwoot nem ao paciente. Nunca lança.
  if (caixa) void registrarGrupoDoWebhook(req.body, { ...depsPadraoDaEntrada(), pedirFoto: pedirFotoDoGrupo });
  if (caixa) {
    const { entregas, leituras } = contarStatus(req.body);
    if (entregas || leituras) logger.info({ instancia, caixa, entregas, leituras, ...(entregas ? { descartes: descartesDaEntrega(req.body) } : {}) }, 'evolution-status');
  }
  // um aviso em lista pode trazer entrega E leitura: os dois são processados (um não esconde o outro)
  const entregasDoAviso = caixa ? avisosDaEntrega(req.body) : [];
  if (entregasDoAviso.length && caixa) {
    const base = contextoDoAmbiente(process.env);
    const ctx = base ? contextoDaCaixa(base, caixa, process.env) : null;
    if (!ctx?.conta) {
      logger.warn({ instancia, caixa }, 'evolution-entrega: a caixa não tem conta do Chatwoot válida — ignorado, sem chamar o Chatwoot');
    } else {
      const portaE = portaDaEntregaDoChatwoot(ctx, consultaDaOrigem(caixa, instancia));
      void (async () => {
        for (const entrega of entregasDoAviso) {
          try {
            const r = await processarEntrega(entrega, portaE, memoriaDaLida, keyIdsDaEntrega, Date.now());
            logger.info({ instancia, caixa, final: entrega.telefone?.slice(-4) ?? null, r }, 'evolution-entrega');
          } catch (err) {
            logger.warn({ err: String(err), instancia, final: entrega.telefone?.slice(-4) ?? null }, 'evolution-entrega: não consegui marcar como entregue');
          }
        }
      })();
    }
  }
  if (!aviso || !caixa) return; // instância que nenhuma unidade tem: ignorada, como sempre
  const porta = portaDaLidaDaCaixa(caixa);
  if (!porta) {
    logger.warn({ instancia: aviso.instancia, caixa }, 'evolution-lida: a caixa não tem conta do Chatwoot válida — ignorado, sem chamar o Chatwoot');
    return;
  }
  processarLeitura(aviso, porta, memoriaDaLida, Date.now())
    .then((r) => {
      if (r === 'marcada' || r === 'sem-conversa') logger.debug({ instancia: aviso.instancia, final: aviso.telefone.slice(-4), r }, 'evolution-lida');
    })
    .catch((err) => logger.warn({ err: String(err), instancia: aviso.instancia, final: aviso.telefone.slice(-4) }, 'evolution-lida: não consegui marcar como lida'));
}
