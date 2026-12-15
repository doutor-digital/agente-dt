/**
 * A mensagem de GRUPO que a Evolution entrega (webhook `messages.upsert` ou `/chat/findMessages`) → a linha que o CRM guarda. Função PURA, sem rede e sem banco.
 *
 * Entra: texto, imagem, vídeo, áudio, documento, figurinha, contato, localização e enquete (as quatro últimas viram só um rótulo). Fica de fora (devolve null): reação, mensagem apagada/editada,
 * chave de criptografia, mensagem que não abriu (`secretEncryptedMessage`) e o que não é de GRUPO (`@g.us`). Quem escreveu = o telefone (`participantAlt`, quando a Evolution o traz) ou, sem
 * ele, o `lid`; o nome é o de perfil da própria pessoa. A chave de quem escreveu é a da foto.
 */

export type TipoDeMensagemDeGrupo = 'texto' | 'imagem' | 'audio' | 'video' | 'documento' | 'figurinha' | 'contato' | 'local' | 'enquete';

export interface RegistroDaEvolution {
  key?: { id?: string; fromMe?: boolean; remoteJid?: string; participant?: string; participantAlt?: string };
  pushName?: string;
  messageType?: string;
  messageTimestamp?: number | string | { low?: number };
  message?: Record<string, any>;
  contextInfo?: any;
}

export interface MensagemDeGrupo {
  waId: string;
  grupoJid: string;
  deMim: boolean;
  autorChave: string | null;
  autorNome: string | null;
  tipo: TipoDeMensagemDeGrupo;
  texto: string | null;
  arquivoNome: string | null;
  mime: string | null;
  tamanho: number | null;
  citada: { autor: string | null; texto: string } | null;
  enviadaEm: Date;
}

export const MAX_TEXTO = 8000;
const MAX_CITADA = 200;
/** as «capas» que a Evolution/WhatsApp põe em volta da mensagem de verdade */
const CAPAS = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension', 'documentWithCaptionMessage', 'groupMentionedMessage'];

export const ehJidDeGrupo = (jid: unknown): jid is string => typeof jid === 'string' && /^[0-9-]+@g\.us$/.test(jid);

function numero(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  if (v && typeof v === 'object' && typeof (v as { low?: unknown }).low === 'number') return (v as { low: number }).low;
  return null;
}

/** O horário em segundos (o WhatsApp manda segundos; um número em milissegundos também é aceito). Sem horário válido = null (a mensagem não entra: não dá para ordenar). */
export function horarioDaMensagem(r: RegistroDaEvolution): Date | null {
  const n = numero(r.messageTimestamp);
  if (n === null || n <= 0) return null;
  const ms = n > 1e12 ? n : n * 1000;
  const d = new Date(ms);
  // WhatsApp não tem mensagem de antes de 2009 nem do futuro distante: relógio torto não entra
  return d.getTime() > Date.UTC(2009, 0, 1) && d.getTime() < Date.now() + 24 * 3600_000 ? d : null;
}

/** Telefone (só dígitos) quando o jid é de telefone; `lid:<n>` quando é o identificador oculto; senão null. */
export function chaveDoJid(jid: unknown): string | null {
  const s = String(jid ?? '');
  const m = /^(\d{6,20})(?::\d+)?@(s\.whatsapp\.net|lid)$/.exec(s);
  if (!m) return null;
  return m[2] === 'lid' ? `lid:${m[1]}` : m[1]!;
}

/** Quem escreveu: o telefone se a Evolution o der (`participantAlt`), senão o que houver. */
export function autorDoRegistro(k: RegistroDaEvolution['key']): string | null {
  const tel = [k?.participantAlt, k?.participant].map(chaveDoJid).find((c) => c && !c.startsWith('lid:'));
  return tel ?? chaveDoJid(k?.participant) ?? chaveDoJid(k?.participantAlt);
}

function desembrulhar(msg: Record<string, any> | undefined): Record<string, any> | null {
  let m: any = msg;
  for (let i = 0; i < 5 && m && typeof m === 'object'; i++) {
    const capa = CAPAS.find((c) => m[c] && typeof m[c] === 'object' && m[c].message && typeof m[c].message === 'object');
    if (!capa) return m;
    m = m[capa].message;
  }
  return m && typeof m === 'object' ? m : null;
}

const limpo = (t: unknown, max: number): string | null => {
  const s = String(t ?? '').replace(/\u0000/g, '').trim();
  return s ? (s.length > max ? `${s.slice(0, max - 1)}…` : s) : null;
};

/** O texto curto de uma mensagem citada (resposta). */
function textoCitado(q: any): string {
  const m = desembrulhar(q) ?? {};
  const t = m.conversation ?? m.extendedTextMessage?.text ?? m.imageMessage?.caption ?? m.videoMessage?.caption ?? m.documentMessage?.caption;
  if (t) return limpo(t, MAX_CITADA) ?? '';
  if (m.imageMessage) return '📷 Foto';
  if (m.videoMessage) return '🎥 Vídeo';
  if (m.audioMessage) return '🎤 Áudio';
  if (m.documentMessage) return `📄 ${limpo(m.documentMessage.fileName ?? m.documentMessage.title, 80) ?? 'Documento'}`;
  if (m.stickerMessage) return 'Figurinha';
  return 'Mensagem';
}

export function normalizarMensagem(r: RegistroDaEvolution): MensagemDeGrupo | null {
  const waId = String(r?.key?.id ?? '').trim();
  const grupoJid = r?.key?.remoteJid;
  if (!waId || waId.length > 200 || !ehJidDeGrupo(grupoJid)) return null;
  const enviadaEm = horarioDaMensagem(r);
  if (!enviadaEm) return null;
  const m = desembrulhar(r.message);
  if (!m) return null;

  let tipo: TipoDeMensagemDeGrupo;
  let texto: string | null = null;
  let arquivoNome: string | null = null;
  let mime: string | null = null;
  let tamanho: number | null = null;
  let contexto: any = r.contextInfo;
  if (typeof m.conversation === 'string') {
    tipo = 'texto';
    texto = limpo(m.conversation, MAX_TEXTO);
  } else if (m.extendedTextMessage && typeof m.extendedTextMessage === 'object') {
    tipo = 'texto';
    texto = limpo(m.extendedTextMessage.text, MAX_TEXTO);
    contexto ??= m.extendedTextMessage.contextInfo;
  } else if (m.imageMessage) {
    tipo = 'imagem';
    texto = limpo(m.imageMessage.caption, MAX_TEXTO);
    mime = limpo(m.imageMessage.mimetype, 100);
    tamanho = numero(m.imageMessage.fileLength);
    contexto ??= m.imageMessage.contextInfo;
  } else if (m.videoMessage || m.ptvMessage) {
    const v = m.videoMessage ?? m.ptvMessage;
    tipo = 'video';
    texto = limpo(v.caption, MAX_TEXTO);
    mime = limpo(v.mimetype, 100);
    tamanho = numero(v.fileLength);
    contexto ??= v.contextInfo;
  } else if (m.audioMessage) {
    tipo = 'audio';
    mime = limpo(m.audioMessage.mimetype, 100);
    tamanho = numero(m.audioMessage.fileLength);
    contexto ??= m.audioMessage.contextInfo;
  } else if (m.documentMessage) {
    tipo = 'documento';
    texto = limpo(m.documentMessage.caption, MAX_TEXTO);
    arquivoNome = limpo(m.documentMessage.fileName ?? m.documentMessage.title, 200);
    mime = limpo(m.documentMessage.mimetype, 100);
    tamanho = numero(m.documentMessage.fileLength);
    contexto ??= m.documentMessage.contextInfo;
  } else if (m.stickerMessage) {
    tipo = 'figurinha';
  } else if (m.contactMessage || m.contactsArrayMessage) {
    tipo = 'contato';
    texto = limpo(m.contactMessage?.displayName ?? m.contactsArrayMessage?.displayName, 120);
  } else if (m.locationMessage || m.liveLocationMessage) {
    tipo = 'local';
    texto = limpo(m.locationMessage?.name ?? m.locationMessage?.address, 160);
  } else if (m.pollCreationMessage || m.pollCreationMessageV2 || m.pollCreationMessageV3) {
    tipo = 'enquete';
    texto = limpo((m.pollCreationMessage ?? m.pollCreationMessageV2 ?? m.pollCreationMessageV3).name, 300);
  } else {
    return null; // reação, apagada/editada, chave de criptografia, mensagem que não abriu…
  }
  // texto vazio de uma mensagem de texto (só espaço) não é mensagem
  if (tipo === 'texto' && !texto) return null;

  const q = contexto?.quotedMessage;
  const citada = q ? { autor: chaveDoJid(contexto?.participant), texto: textoCitado(q) } : null;
  const nome = limpo(r.pushName, 80);
  return {
    waId,
    grupoJid,
    deMim: r.key?.fromMe === true,
    autorChave: autorDoRegistro(r.key),
    autorNome: nome,
    tipo,
    texto,
    arquivoNome,
    mime,
    tamanho: tamanho !== null && tamanho >= 0 && tamanho <= 2_000_000_000 ? Math.floor(tamanho) : null,
    citada,
    enviadaEm,
  };
}

/** A linha curta da lista («Fulano: texto» sem o nome aqui): o texto, ou o rótulo do que veio. */
export function previaDaMensagem(m: { tipo: string; texto: string | null; arquivoNome?: string | null }): string {
  const t = (m.texto ?? '').replace(/\s+/g, ' ').trim();
  switch (m.tipo) {
    case 'imagem': return t ? `📷 ${t}` : '📷 Foto';
    case 'video': return t ? `🎥 ${t}` : '🎥 Vídeo';
    case 'audio': return '🎤 Áudio';
    case 'documento': return `📄 ${m.arquivoNome || t || 'Documento'}`;
    case 'figurinha': return 'Figurinha';
    case 'contato': return `👤 ${t || 'Contato'}`;
    case 'local': return `📍 ${t || 'Localização'}`;
    case 'enquete': return `📊 ${t || 'Enquete'}`;
    default: return t;
  }
}

/** O texto da mensagem com as menções «@5594…» trocadas pelo nome de quem se conhece (`nomes`: chave → nome). Sem nome, fica «@número». */
export function comMencoes(texto: string, nomes: ReadonlyMap<string, string>): string {
  return texto.replace(/@(\d{8,20})\b/g, (_t, n: string) => {
    const nome = nomes.get(n);
    return nome ? `@${nome}` : `@${n}`;
  });
}
