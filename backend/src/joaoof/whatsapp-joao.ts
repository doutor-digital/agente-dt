/**
 * Joaoof no WhatsApp do João (01/12/2026: «no meu zap tbm!»). Os resumos 8h/18h, os avisos urgentes e os avisos de sistema que já saem pelo
 * Telegram saem TAMBÉM pelo WhatsApp pessoal dele, reaproveitando a Evolution dos alertas da VPS (`lib/alerta-whatsapp.ts`).
 *
 * Regras:
 *  - só o número do João (`JOAOOF_WHATSAPP_NUMERO`, ou o `ALERTA_WHATSAPP_NUMERO` dos alertas): nunca grupo, nunca outro número. A Evolution trata
 *    número com ≥ 18 dígitos como grupo (`<número>@g.us`), então só 10–15 dígitos (telefone com DDI) é aceito, e hífen (id antigo de grupo) é recusado;
 *  - chave `JOAOOF_WHATSAPP` = desligado (padrão) | ligado. Valor desconhecido = desligado. Em modo seco/desligado do Joaoof não manda nada;
 *  - sem a trava de 30 min do `avisarJoao`: cada resumo/aviso é único;
 *  - a Evolution corta em 1500 caracteres, então o texto é quebrado em partes ≤ 1500 (por linha/parágrafo, sem partir emoji) e mandado em ordem;
 *  - um canal falhar nunca derruba o outro nem lança. O retorno é true se QUALQUER canal entregou.
 */
import { enviarPelaEvolutionComResultado, type ResultadoDoEnvio } from '../lib/alerta-whatsapp.js';
import { logger } from '../lib/logger.js';
import { modoDoJoaoof } from './config.js';

/** Limite do `enviarPelaEvolution` (ele corta o texto aqui). */
export const LIMITE_ZAP = 1500;

/** JOAOOF_WHATSAPP: só `ligado` (ou 1/true/sim) liga; qualquer outra coisa é desligado. */
export function whatsappDoJoaoofLigado(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = String(env.JOAOOF_WHATSAPP ?? '').trim().toLowerCase();
  return v === 'ligado' || v === '1' || v === 'true' || v === 'sim';
}

export interface DestinoZap {
  url: string;
  header: string;
  valor: string;
  numero: string;
}

/** A Evolution + o número do João; null se desligado ou se faltar qualquer peça da configuração. */
export function destinoZapDoJoao(env: NodeJS.ProcessEnv = process.env): DestinoZap | null {
  if (!whatsappDoJoaoofLigado(env)) return null;
  const url = String(env.EVOLUTION_ALERT_URL ?? '').trim();
  const header = String(env.EVOLUTION_ALERT_HEADER ?? '').trim();
  const valor = String(env.EVOLUTION_ALERT_VALUE ?? '').trim();
  const bruto = String(env.JOAOOF_WHATSAPP_NUMERO ?? '').trim() || String(env.ALERTA_WHATSAPP_NUMERO ?? '').trim();
  // só telefone: JID (`…@g.us`, `…@s.whatsapp.net`) e id antigo de grupo com hífen (`5511…-16…`) são recusados; `+`, espaço e parênteses saem.
  // Depois de normalizar só 10–15 dígitos passam (E.164 tem no máximo 15): id de grupo só com dígitos (120363…, 18) a Evolution mandaria a um GRUPO.
  if (/[@-]/.test(bruto)) return null;
  const numero = bruto.replace(/\D/g, '');
  if (!url || !header || !valor || numero.length < 10 || numero.length > 15) return null;
  return { url, header, valor, numero };
}

/**
 * Quebra em partes de no máximo `max` unidades UTF-16 (a mesma conta do `slice(0, 1500)` da Evolution: nada é cortado depois), preferindo
 * parágrafo, depois linha, depois espaço. Emoji nunca é partido: a unidade mínima é o grafema (par substituto, ZWJ, tom de pele, bandeira).
 * Partes vazias não existem.
 */
export function dividirParaZap(texto: string, max: number = LIMITE_ZAP): string[] {
  const limpo = String(texto ?? '').trim();
  if (!limpo) return [];
  const graf = Array.from(new Intl.Segmenter('pt-BR', { granularity: 'grapheme' }).segment(limpo), (x) => x.segment);
  const partes: string[] = [];
  let ini = 0;
  while (ini < graf.length) {
    // maior prefixo que cabe em `max` unidades UTF-16 (ao menos 1 grafema, para sempre andar)
    let fim = ini;
    let tam = 0;
    while (fim < graf.length && (fim === ini || tam + graf[fim].length <= max)) tam += graf[fim++].length;
    let corte = fim;
    if (fim < graf.length) corte = ultimoCorte(graf, ini, fim);
    const parte = graf.slice(ini, corte).join('').trimEnd();
    if (parte) partes.push(parte);
    ini = corte;
    while (ini < graf.length && /^\s+$/.test(graf[ini])) ini++;
  }
  return partes;
}

/** Onde cortar a janela [ini, fim): depois do último parágrafo, senão da última linha, senão do último espaço, senão no limite. Só na segunda metade da janela. */
function ultimoCorte(graf: string[], ini: number, fim: number): number {
  const minimo = ini + Math.floor((fim - ini) / 2);
  const eBreak = (g: string) => /^\s*\n\s*$/.test(g);
  for (const sep of ['paragrafo', 'linha', 'espaco'] as const) {
    for (let i = fim - 1; i > minimo; i--) {
      const g = graf[i];
      const acha = sep === 'paragrafo' ? eBreak(g) && eBreak(graf[i - 1] ?? '') : sep === 'linha' ? eBreak(g) : /^\s+$/.test(g);
      if (acha) return sep === 'paragrafo' ? i - 1 : i;
    }
  }
  return fim;
}

/** A cópia do zap: o texto que pede resposta («Responda do seu jeito…») avisa que a resposta vale no Telegram — o zap é só leitura. */
function paraOZap(texto: string): string {
  return /Responda do seu jeito/i.test(texto) ? `${texto.trimEnd()}\n\n(responda no Telegram)` : texto;
}

export interface DepsEnvioDuplo {
  /** o canal de sempre; pode lançar ou devolver false */
  telegram: (texto: string) => Promise<boolean>;
  env?: NodeJS.ProcessEnv;
  /** o POST na Evolution (injetável para teste) */
  enviarZap?: (a: DestinoZap & { texto: string }) => Promise<ResultadoDoEnvio>;
}

/**
 * Manda o texto pelo Telegram e, com `JOAOOF_WHATSAPP=ligado` e o Joaoof `ligado`, também pelo WhatsApp do João.
 * Nunca lança. true se qualquer canal entregou (no zap: ao menos uma parte saiu; as perdas ficam no log).
 */
export async function enviarPelosCanais(texto: string, deps: DepsEnvioDuplo): Promise<boolean> {
  const env = deps.env ?? process.env;
  const [tg, zap] = await Promise.all([enviarTelegramSeguro(texto, deps.telegram), enviarZapSeguro(texto, env, deps.enviarZap ?? enviarPelaEvolutionComResultado)]);
  return tg || zap;
}

async function enviarTelegramSeguro(texto: string, telegram: DepsEnvioDuplo['telegram']): Promise<boolean> {
  try {
    return (await telegram(texto)) === true;
  } catch (err) {
    logger.warn({ err: String(err) }, 'joaoof: o Telegram falhou ao enviar (o WhatsApp segue)');
    return false;
  }
}

async function enviarZapSeguro(texto: string, env: NodeJS.ProcessEnv, enviar: NonNullable<DepsEnvioDuplo['enviarZap']>): Promise<boolean> {
  try {
    // o aviso só chega aqui com o Joaoof ligado, mas a regra do seco/desligado vale também para este canal
    if (modoDoJoaoof(env.JOAOOF_LIGADO) !== 'ligado') return false;
    if (!whatsappDoJoaoofLigado(env)) return false;
    const destino = destinoZapDoJoao(env);
    if (!destino) {
      // chave ligada mas sem destino válido: sem este log o zap simplesmente não chegaria e ninguém saberia por quê (sem segredo no log)
      logger.warn('joaoof: JOAOOF_WHATSAPP=ligado mas falta EVOLUTION_ALERT_URL/_HEADER/_VALUE ou o número é inválido (ou é grupo) — o zap não saiu');
      return false;
    }
    const partes = dividirParaZap(paraOZap(texto));
    let entregues = 0;
    for (const parte of partes) {
      // em ordem, uma de cada vez; uma parte que falha não impede as seguintes.
      // `incerto` (conectou e ficou sem resposta) conta como entregue: a mensagem PODE ter saído e repetir mandaria em dobro (mesma regra do chatwoot-sofia-parou)
      const r = await enviar({ ...destino, texto: parte });
      if (r === 'ok' || r === 'incerto') entregues++;
    }
    if (entregues < partes.length) logger.warn({ entregues, partes: partes.length }, 'joaoof: o WhatsApp não entregou todas as partes do aviso');
    else if (partes.length) logger.info({ partes: partes.length, entregues }, 'joaoof: aviso enviado ao WhatsApp do João');
    // «qualquer canal entregou»: com ao menos uma parte entregue o zap conta, para o aviso não ser reenviado inteiro (repetiria o que já saiu)
    return entregues > 0;
  } catch (err) {
    logger.warn({ err: String(err) }, 'joaoof: o WhatsApp falhou ao enviar (o Telegram segue)');
    return false;
  }
}
