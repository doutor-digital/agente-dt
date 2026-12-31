/**
 * Eco AUTOMÁTICO do celular não pausa a Sofia (31/12/2026).
 *
 * Nas clínicas em coexistência (WhatsApp Business no celular + Chatwoot), o próprio aplicativo manda sozinho a «mensagem de boas-vindas» ou a «de ausência»
 * 2–5 s depois do 1º contato do paciente. Ela chega no Chatwoot como eco (saída sem remetente, `content_attributes.external_echo`) e `eventoDePausa` a tratava
 * como «respondeu pelo celular»: etiqueta `ia-pausada` e a Sofia nunca respondia ao lead novo (28–31/12: 242 pausas assim nas caixas 12–18).
 *
 * Só o tempo não separa (há gente/automação rápida com texto variável) e só a repetição também não (respostas prontas da equipe, lentas). Então o eco é
 * AUTOMÁTICO quando as DUAS coisas valem:
 *  (a) chegou até 10 s depois da última mensagem do paciente na conversa; e
 *  (b) o mesmo texto (normalizado, ≥ 40 caracteres) já saiu como eco em ≥ 2 OUTRAS conversas da mesma caixa nos últimos 14 dias.
 * Na dúvida (não leu o Chatwoot, não achou a mensagem do paciente) NÃO é automático: segue pausando, igual a antes. O pior caso é o comportamento de antes.
 *
 * A memória do (b) é do processo (mapa por caixa, limitado, sem migration): depois de um reinício, o 1º e o 2º eco de cada texto pausam de novo, como antes.
 * Os ecos são registrados SEMPRE (mesmo os que pausam): é assim que o texto «aprende» que é repetido.
 */

/** chave de emergência: `CHATWOOT_ECO_AUTOMATICO=0` volta ao comportamento de antes (todo eco pausa). Ligada por padrão. */
export const ecoAutomaticoLigado = (env: NodeJS.ProcessEnv = process.env): boolean => String(env.CHATWOOT_ECO_AUTOMATICO ?? '').trim() !== '0';

export const ATRASO_MAXIMO_S = 10;
export const MINIMO_DE_CARACTERES = 40;
export const OUTRAS_CONVERSAS_MINIMO = 2;
export const JANELA_MS = 14 * 24 * 3600_000;
const MAX_TEXTOS_POR_CAIXA = 300;
const MAX_CONVERSAS_POR_TEXTO = 12;
const MAX_NOTAS = 5000;
const MAX_AUTOMATICOS = 5000;

export const NOTA_ECO_AUTOMATICO = 'Mensagem automática do celular (boas-vindas/ausência) — a Sofia segue atendendo.';

/** minúsculas, espaços colapsados, sem as pontas */
export const normalizarTextoDoEco = (t: unknown): string => String(t ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

/** caixa → texto normalizado → (conversa → quando o eco saiu, ms) */
const porCaixa = new Map<number, Map<string, Map<number, number>>>();
/** conversas em que a nota já foi escrita (uma vez só) */
const comNota = new Set<number>();

export const _esquecerEcos = (): void => {
  porCaixa.clear();
  comNota.clear();
  automaticos.clear();
};

/** Em quantas OUTRAS conversas da caixa este texto já saiu como eco na janela? (texto já normalizado) */
export function conversasComOEco(caixa: number, conversa: number, texto: string, agora: number = Date.now()): number {
  const m = porCaixa.get(caixa)?.get(texto);
  if (!m) return 0;
  let n = 0;
  for (const [c, quando] of m) if (c !== conversa && agora - quando <= JANELA_MS) n++;
  return n;
}

/** Guarda que o eco saiu nesta conversa (o mapa é limitado: os textos e as conversas mais antigos saem primeiro). Texto curto não é guardado. */
export function registrarEco(caixa: number, conversa: number, texto: string, agora: number = Date.now()): void {
  if (texto.length < MINIMO_DE_CARACTERES) return;
  let textos = porCaixa.get(caixa);
  if (!textos) porCaixa.set(caixa, (textos = new Map()));
  let m = textos.get(texto);
  if (!m) {
    if (textos.size >= MAX_TEXTOS_POR_CAIXA) textos.delete(textos.keys().next().value as string);
    textos.set(texto, (m = new Map()));
  }
  m.delete(conversa); // reinsere no fim: a ordem do mapa é a do mais antigo para o mais novo
  m.set(conversa, agora);
  while (m.size > MAX_CONVERSAS_POR_TEXTO) m.delete(m.keys().next().value as number);
}

/** Os ecos tidos como automáticos (`conversa:mensagem`), do mais antigo para o mais novo: a Sofia lê a conversa 60 s depois do paciente e NÃO conta esses como «a equipe já respondeu». */
const automaticos = new Set<string>();
const chaveDoEco = (conversa: unknown, mensagem: unknown): string | null => {
  const c = Number(conversa);
  const m = Number(mensagem);
  return Number.isInteger(c) && c > 0 && Number.isInteger(m) && m > 0 ? `${c}:${m}` : null;
};
export function marcarEcoAutomatico(conversa: number, mensagem: number): void {
  const k = chaveDoEco(conversa, mensagem);
  if (!k) return;
  automaticos.delete(k);
  automaticos.add(k);
  while (automaticos.size > MAX_AUTOMATICOS) automaticos.delete(automaticos.values().next().value as string);
}
/** A mensagem (crua, da lista `conversations/:id/messages`) é um eco que o aplicativo do celular mandou sozinho? Sem `conversation_id` ou `id` na mensagem: não (como antes). */
export const ehEcoAutomatico = (m: any): boolean => {
  const k = chaveDoEco(m?.conversation_id, m?.id);
  return k !== null && automaticos.has(k);
};

/** A nota «mensagem automática» ainda não foi escrita nesta conversa? Marca como escrita. */
export function devoEscreverANota(conversa: number): boolean {
  if (comNota.has(conversa)) return false;
  if (comNota.size >= MAX_NOTAS) comNota.clear();
  comNota.add(conversa);
  return true;
}

const segundos = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v > 1e11 ? v / 1000 : v;
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v);
    if (Number.isFinite(n)) return n > 1e11 ? n / 1000 : n;
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t / 1000;
  }
  return null;
};

/**
 * Quantos segundos o eco `mensagem` saiu depois da última fala do PACIENTE (entrada) que veio antes dele? `null` = não deu para saber
 * (não achou o eco na página lida, ou não há fala do paciente antes dele nela).
 */
export function atrasoDoEcoEmSegundos(mensagens: readonly unknown[], mensagem: number): number | null {
  const lista = mensagens.filter((m): m is Record<string, any> => !!m && typeof m === 'object');
  const eco = lista.find((m) => Number(m.id) === mensagem);
  const tEco = segundos(eco?.created_at);
  if (!eco || tEco === null) return null;
  let ultima: number | null = null;
  for (const m of lista) {
    if (!(m.message_type === 0 || m.message_type === 'incoming') || m.private === true) continue;
    const t = segundos(m.created_at);
    if (t !== null && t <= tEco && (ultima === null || t > ultima)) ultima = t;
  }
  return ultima === null ? null : tEco - ultima;
}

export interface EcoParaConferir {
  caixa: number;
  conversa: number;
  mensagem: number | null;
  /** o texto como veio no aviso */
  texto: string;
}

/**
 * O eco é a mensagem automática do celular? Registra o eco (sempre) e só lê o Chatwoot quando o texto JÁ é repetido (barato: a leitura é rara).
 * Nunca lança: qualquer falha = false (pausa, como antes).
 */
export async function ecoEhAutomatico(
  e: EcoParaConferir,
  lerMensagens: (conversa: number) => Promise<readonly unknown[]>,
  agora: number = Date.now(),
): Promise<boolean> {
  try {
    const texto = normalizarTextoDoEco(e.texto);
    if (texto.length < MINIMO_DE_CARACTERES) return false;
    const repetido = conversasComOEco(e.caixa, e.conversa, texto, agora) >= OUTRAS_CONVERSAS_MINIMO;
    registrarEco(e.caixa, e.conversa, texto, agora);
    if (!repetido || !e.mensagem) return false;
    const atraso = atrasoDoEcoEmSegundos(await lerMensagens(e.conversa), e.mensagem);
    return atraso !== null && atraso >= 0 && atraso <= ATRASO_MAXIMO_S;
  } catch {
    return false;
  }
}
