/**
 * HISTÓRICO ANTIGO do paciente dentro da conversa do CRM novo (Chatwoot «Doutor Digital Atende») — pedido e aprovação do João (08/12/2026): «as mensagens antigas vão aparecer?».
 *
 * O que o paciente já conversou ANTES do Atende mora em três lugares, e esta é a regra para juntá-los sem repetir nada (a tela só LÊ; nada vira mensagem no Chatwoot):
 *  1. Kommo  (fonte `kommo`, a mais completa: os dois lados + a Sofia) — o encaixe está pronto e DESLIGADO até chegar o token com permissão de chats;
 *  2. Kapso  (fonte `kapso`, o WhatsApp da própria clínica em coexistência: `history_sync` traz os DOIS lados, equipe e paciente; áudio e mídia vêm sem arquivo);
 *  3. Sofia  (fonte `sofia`, o banco do agente: só paciente + Sofia, sem a equipe).
 * A fonte de cima vale mais: uma mensagem de fonte mais baixa que cai DENTRO de um período que a fonte de cima já cobre é descartada (é a mesma conversa, vista por outro
 * lado); só o que a de cima não cobre entra («usar só nos períodos que o Kapso não cobre»). O CORTE: só entra o que veio ANTES da 1ª mensagem da conversa no Atende
 * (o que já está no Chatwoot não é repetido).
 *
 * A chave do paciente é o TELEFONE normalizado (`chaveDoFoneHistorico`): o celular brasileiro com e sem o 9 depois do DDD é a mesma pessoa. Nunca se casa por nome.
 * Este arquivo é PURO (sem rede, sem banco): as leituras e as gravações ficam em `chatwoot-historico-importar.ts` e no controller.
 */
import { chaveDoTelefone, foneParaWhatsApp } from './kommo-historico-crm.js';

export type FonteDoHistorico = 'kommo' | 'kapso' | 'sofia';
export type AutorDoHistorico = 'paciente' | 'equipe' | 'sofia';
export type TipoDoHistorico = 'texto' | 'audio' | 'arquivo';

/** A prioridade de cada fonte: a maior vale onde cobre. */
export const PRIORIDADE_DA_FONTE: Readonly<Record<FonteDoHistorico, number>> = { kommo: 3, kapso: 2, sofia: 1 };

/** Uma mensagem antiga, já normalizada (o que vai para a tabela `chatwoot_historico_antigo`, sem a conta e a unidade). */
export interface LinhaDoHistorico {
  fonte: FonteDoHistorico;
  /** o id da mensagem na fonte (wamid do Kapso, id da mensagem da Sofia, id da mensagem da Kommo): torna a importação idempotente */
  idExterno: string;
  foneChave: string;
  enviadaEm: Date;
  autor: AutorDoHistorico;
  tipo: TipoDoHistorico;
  texto: string | null;
  /** a origem fina na fonte (Kapso: history_sync | business_app | cloud_api) */
  detalhe: string | null;
}

/** O que a tela recebe de cada mensagem: sem telefone, sem ids. `em` é epoch em SEGUNDOS. */
export interface ItemDoHistorico {
  em: number;
  autor: AutorDoHistorico;
  tipo: TipoDoHistorico;
  texto: string | null;
}

export type Leitura = { ok: true; linha: LinhaDoHistorico } | { ok: false; motivo: string };

const TETO_DO_TEXTO = 20_000;

/** A chave do paciente: o telefone com DDI, e o celular com o 9 (forma canônica). `null` = não é um telefone que dê para casar. */
export function chaveDoFoneHistorico(bruto: unknown): string | null {
  // identificador de usuário do WhatsApp sem telefone («BR.1234…», BSUID): só dígitos não o torna telefone
  if (typeof bruto === 'string' && /[A-Za-z]/.test(bruto)) return null;
  const f = foneParaWhatsApp(typeof bruto === 'string' || typeof bruto === 'number' ? String(bruto) : '');
  return f ? chaveDoTelefone(f) : null;
}

/** Texto que vai para o banco e para a tela: sem NUL, sem surrogate solto, aparado, com teto. Vazio vira null. */
export function textoLimpo(bruto: unknown): string | null {
  if (typeof bruto !== 'string') return null;
  const t = bruto.replace(/\u0000/g, '').toWellFormed().trim();
  if (!t) return null;
  return Array.from(t).slice(0, TETO_DO_TEXTO).join('');
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

// ── Kapso ─────────────────────────────────────────────────────────────────────────────────────────

/** Tipos do Kapso que NÃO são mensagem para ler (erro de entrega, edição, reação, mensagem apagada, aviso do sistema, tipo que o WhatsApp não entregou). */
const TIPOS_IGNORADOS_DO_KAPSO = new Set(['errors', 'edit', 'reaction', 'revoke', 'system', 'unsupported', 'ephemeral', 'request_welcome']);
const TIPOS_DE_ARQUIVO_DO_KAPSO = new Set(['image', 'video', 'document', 'sticker', 'contacts', 'location', 'media_placeholder']);

/**
 * Uma mensagem do Kapso (`GET /platform/v1/whatsapp/messages`) vira uma linha do histórico, ou o MOTIVO de ter sido deixada de fora (o seco conta os motivos).
 *  - lado: `kapso.direction` (inbound = paciente, outbound = a equipe da clínica; no `history_sync` e no `business_app` é a equipe pelo celular);
 *  - o telefone do paciente é o do OUTRO lado: `from` na entrada, `to` na saída (cai em `kapso.phone_number`); contato só com BSUID (sem telefone) não dá para casar: sai;
 *  - mídia que veio sem arquivo (`media_placeholder`, «[Media - pending]») vira «Arquivo»; se o próprio WhatsApp marcou como tocada (`played`) é voz: «Áudio».
 */
export function linhaDoKapso(m: unknown): Leitura {
  const x = obj(m);
  const k = obj(x.kapso);
  const id = str(x.id);
  const tipoBruto = str(x.type) ?? '';
  if (!id) return { ok: false, motivo: 'sem-id' };
  if (TIPOS_IGNORADOS_DO_KAPSO.has(tipoBruto)) return { ok: false, motivo: `tipo-${tipoBruto}` };
  const direcao = k.direction === 'inbound' ? 'inbound' : k.direction === 'outbound' ? 'outbound' : null;
  if (!direcao) return { ok: false, motivo: 'sem-direcao' };
  const fone = chaveDoFoneHistorico(direcao === 'inbound' ? x.from : x.to) ?? chaveDoFoneHistorico(k.phone_number);
  if (!fone) return { ok: false, motivo: 'sem-telefone' };
  const segundos = Number(x.timestamp);
  if (!Number.isFinite(segundos) || segundos <= 0) return { ok: false, motivo: 'sem-hora' };

  const conteudo = str(k.content);
  let tipo: TipoDoHistorico;
  let texto: string | null = null;
  if (tipoBruto === 'text') {
    tipo = 'texto';
    texto = textoLimpo(obj(x.text).body ?? conteudo);
  } else if (tipoBruto === 'button') {
    tipo = 'texto';
    texto = textoLimpo(obj(x.button).text ?? conteudo);
  } else if (tipoBruto === 'interactive') {
    const i = obj(x.interactive);
    tipo = 'texto';
    texto = textoLimpo(obj(i.button_reply).title ?? obj(i.list_reply).title);
  } else if (tipoBruto === 'template') {
    tipo = 'texto';
    texto = textoLimpo(conteudo);
  } else if (tipoBruto === 'audio') {
    tipo = 'audio';
  } else if (TIPOS_DE_ARQUIVO_DO_KAPSO.has(tipoBruto)) {
    tipo = tipoBruto === 'media_placeholder' && obj(x.history_context).status === 'played' ? 'audio' : 'arquivo';
    // a legenda de uma foto/documento é texto de verdade; o «[Media - pending]» não é
    if (tipoBruto === 'image' || tipoBruto === 'video' || tipoBruto === 'document') texto = textoLimpo(obj(x[tipoBruto]).caption);
  } else {
    return { ok: false, motivo: `tipo-${tipoBruto || 'vazio'}` };
  }
  if (tipo === 'texto' && !texto) return { ok: false, motivo: 'sem-texto' };
  return { ok: true, linha: { fonte: 'kapso', idExterno: id, foneChave: fone, enviadaEm: new Date(segundos * 1000), autor: direcao === 'inbound' ? 'paciente' : 'equipe', tipo, texto, detalhe: str(k.origin) } };
}

// ── Sofia (banco do agente) ───────────────────────────────────────────────────────────────────────

export interface MensagemDaSofia {
  id: string;
  role: string;
  content: string;
  createdAt: Date;
  /** o telefone da conversa (`conversations.phone`) */
  phone: string | null;
  /** o cartão (lead) da conversa: serve para achar o telefone quando a conversa não o guardou (`conversations.lead_id`) */
  leadId?: string | null;
}

/** Só o que o paciente e a Sofia disseram (`user` e `assistant`); o resto (sistema, ferramenta) não é conversa. */
export function linhaDaSofia(m: MensagemDaSofia, fonePorLead?: ReadonlyMap<string, string>): Leitura {
  const autor: AutorDoHistorico | null = m.role === 'user' ? 'paciente' : m.role === 'assistant' ? 'sofia' : null;
  if (!autor) return { ok: false, motivo: `papel-${m.role}` };
  // sem telefone na conversa: o do cartão (lista lead → telefone que o seco/importação recebe); nunca por nome
  const fone = chaveDoFoneHistorico(m.phone) ?? (m.leadId && fonePorLead ? chaveDoFoneHistorico(fonePorLead.get(m.leadId)) : null);
  if (!fone) return { ok: false, motivo: 'sem-telefone' };
  const texto = textoLimpo(m.content);
  if (!texto) return { ok: false, motivo: 'sem-texto' };
  return { ok: true, linha: { fonte: 'sofia', idExterno: m.id, foneChave: fone, enviadaEm: m.createdAt, autor, tipo: 'texto', texto, detalhe: null } };
}

// ── Kommo (encaixe pronto, desligado até o token com permissão de chats) ──────────────────────────

export interface MensagemDaKommoParaHistorico {
  id: string;
  type?: string;
  text?: string | null;
  created_at: number;
  author?: { type?: string | null } | null;
  attachment?: { type?: string | null } | null;
}

/** Uma mensagem da conversa oficial da Kommo (`/talks/{id}/messages`). Entrada ou autor externo = paciente; o resto é a equipe (a Sofia, o robô e as atendentes). */
export function linhaDoKommo(m: MensagemDaKommoParaHistorico, telefone: string | null | undefined): Leitura {
  const fone = chaveDoFoneHistorico(telefone);
  if (!fone) return { ok: false, motivo: 'sem-telefone' };
  const id = str(m.id);
  if (!id) return { ok: false, motivo: 'sem-id' };
  if (!Number.isFinite(m.created_at) || m.created_at <= 0) return { ok: false, motivo: 'sem-hora' };
  const anexo = str(m.attachment?.type);
  const texto = textoLimpo(m.text);
  const tipo: TipoDoHistorico = anexo ? (anexo === 'voice' || anexo === 'audio' ? 'audio' : 'arquivo') : 'texto';
  if (tipo === 'texto' && !texto) return { ok: false, motivo: 'sem-texto' };
  const paciente = m.type === 'incoming' || (m.author?.type ?? '').toLowerCase() === 'external';
  return { ok: true, linha: { fonte: 'kommo', idExterno: id, foneChave: fone, enviadaEm: new Date(m.created_at * 1000), autor: paciente ? 'paciente' : 'equipe', tipo, texto, detalhe: null } };
}

// ── a montagem: prioridade por fonte + corte ──────────────────────────────────────────────────────

/** Mensagens da fonte de cima separadas por MAIS que isto são conversas diferentes (o buraco entre elas NÃO está coberto). */
export const SALTO_DA_COBERTURA_MS = 3 * 24 * 3600_000;
/** A folga nas pontas de cada período coberto. */
export const FOLGA_DA_COBERTURA_MS = 3600_000;

/** Os períodos que uma lista de horas cobre: horas seguidas a menos de `SALTO_DA_COBERTURA_MS` uma da outra formam um período (com a folga nas pontas). */
export function periodosCobertos(horas: readonly number[]): Array<[number, number]> {
  const o = [...horas].sort((a, b) => a - b);
  const r: Array<[number, number]> = [];
  for (const h of o) {
    const ult = r[r.length - 1];
    if (ult && h - ult[1] <= SALTO_DA_COBERTURA_MS) ult[1] = h;
    else r.push([h, h]);
  }
  return r.map(([a, b]) => [a - FOLGA_DA_COBERTURA_MS, b + FOLGA_DA_COBERTURA_MS]);
}

export interface Montagem {
  itens: ItemDoHistorico[];
  /** quantas passaram do corte e foram separadas por serem de fonte mais baixa já coberta (para o seco) */
  repetidasDeFonteBaixa: number;
  /** o histórico tinha mais que o teto: só as mais recentes (antes do corte) seguem */
  truncado: boolean;
}

export const TETO_DE_MENSAGENS_DA_TELA = 3000;

/**
 * Junta as linhas de UM paciente (todas as fontes) no que a tela mostra, em ordem de hora:
 *  1. tira a repetida (a mesma fonte + o mesmo id);
 *  2. de cima para baixo (Kommo, Kapso, Sofia), descarta a de fonte mais baixa que cai dentro de um período já coberto por uma fonte mais alta;
 *  3. corta: só o que veio ANTES de `corteEm` (a 1ª mensagem da conversa no Atende; `null` = sem corte).
 */
export function montarHistorico(linhas: readonly LinhaDoHistorico[], corteEm: Date | null, teto = TETO_DE_MENSAGENS_DA_TELA): Montagem {
  const vistas = new Set<string>();
  const unicas: LinhaDoHistorico[] = [];
  for (const l of linhas) {
    const k = `${l.fonte}|${l.idExterno}`;
    if (vistas.has(k)) continue;
    vistas.add(k);
    unicas.push(l);
  }
  const porFonte = new Map<FonteDoHistorico, LinhaDoHistorico[]>();
  for (const l of unicas) porFonte.set(l.fonte, [...(porFonte.get(l.fonte) ?? []), l]);
  const fontes = [...porFonte.keys()].sort((a, b) => PRIORIDADE_DA_FONTE[b] - PRIORIDADE_DA_FONTE[a]);
  const mantidas: LinhaDoHistorico[] = [];
  const cobertos: Array<[number, number]> = [];
  let repetidas = 0;
  for (const f of fontes) {
    const deste = porFonte.get(f)!;
    const fica = deste.filter((l) => {
      const t = l.enviadaEm.getTime();
      return !cobertos.some(([a, b]) => t >= a && t <= b);
    });
    repetidas += deste.length - fica.length;
    mantidas.push(...fica);
    // o que esta fonte cobre (as que ficaram) vale para as de baixo; as que ela descartou já estavam dentro de um período coberto
    cobertos.push(...periodosCobertos(fica.map((l) => l.enviadaEm.getTime())));
  }
  const corte = corteEm ? corteEm.getTime() : Infinity;
  const antes = mantidas.filter((l) => l.enviadaEm.getTime() < corte).sort((a, b) => a.enviadaEm.getTime() - b.enviadaEm.getTime() || PRIORIDADE_DA_FONTE[b.fonte] - PRIORIDADE_DA_FONTE[a.fonte] || a.idExterno.localeCompare(b.idExterno));
  const truncado = antes.length > teto;
  const final = truncado ? antes.slice(-teto) : antes;
  return { itens: final.map((l) => ({ em: Math.floor(l.enviadaEm.getTime() / 1000), autor: l.autor, tipo: l.tipo, texto: l.texto })), repetidasDeFonteBaixa: repetidas, truncado };
}
