/**
 * O emoji que a UNIDADE autoriza (chave `emoji-da-unidade`, por unidade, nasce DESLIGADA).
 *
 * Caso (09/12/2026, Salto): a Dra. Luana escreveu «não gosto de emojis, não quero que use emojis. Somente no que foi mandado com emoji». O papel
 * da unidade já dizia «NÃO use emoji», e a 1ª resposta de uma conversa nova saiu «Bom dia! 😊 Que bom seu interesse! …». Os blocos que o CÓDIGO põe no
 * prompt mandam o contrário e vêm depois do papel, onde pesam mais: o `<primeiro_turno>` («Saudação calorosa + emoji», «Use 2-3 emojis…», exemplo com
 * «Que bom te receber por aqui! 🌷») e os exemplos da etapa (`EXEMPLOS_DA_ETAPA`, quase todos com 😊). O modelo copia o exemplo por cima do papel.
 *
 * Três partes, todas atrás da MESMA chave:
 *  1. unidade que PROÍBE emoji (`unidadeProibeEmoji`): o `<primeiro_turno>` e os exemplos da etapa entram sem emoji e dizem que a unidade não usa;
 *  2. unidade com ABERTURA FIXA no papel (um bloco «PRIMEIRA MENSAGEM» com a saudação palavra por palavra): o `<primeiro_turno>` genérico («PRIORIDADE
 *     MÁXIMA», 2 a 4 frases, «Que bom te receber…») e os exemplos de `acolher` não entram, porque contradizem o roteiro;
 *  3. garantia na SAÍDA (`tirarEmojiNaoAutorizado`): o prompt é pedido, não garantia. Na resposta final, sai todo emoji que NÃO aparece nos textos da
 *     própria unidade (papel, prompt, produtos, negócio, modelo de confirmação, saudação, recado fora do horário). O ✨ que o roteiro dela traz fica; o 😊 do modelo sai.
 *
 * Proibir emoji = o texto da unidade diz «sem emoji» / «não use emoji» (acento e caixa não importam), ou o tom é `formal` SEM paleta de emojis cadastrada.
 * Puro: sem banco, sem relógio, sem rede (a chave lê o cache de automações, como as outras).
 */
import { estadoDaAutomacao } from '../lib/automacoes-estado.js';

export const ID_EMOJI_DA_UNIDADE = 'emoji-da-unidade';

export function emojiDaUnidadeLigado(slug: string | null | undefined, raw: string | undefined = process.env.EMOJI_DA_UNIDADE_SLUGS): boolean {
  if (!slug) return false;
  return estadoDaAutomacao(slug, ID_EMOJI_DA_UNIDADE, raw) === 'ligado';
}

/** O que esta parte do código lê da unidade (o `Unit` do Prisma satisfaz). */
export interface UnidadeParaEmoji {
  slug?: string | null;
  personaTone?: string | null;
  personaEmojis?: string[] | null;
  personaGreeting?: string | null;
  outOfHoursMessage?: string | null;
  sourcePapel?: string | null;
  sourceProdutos?: string | null;
  sourceNegocio?: string | null;
  systemPrompt?: string | null;
  confirmationTemplate?: string | null;
}

export interface PerfilDeEmoji {
  /** A unidade proíbe emoji E a chave está ligada: prompt sem emoji e saída filtrada. */
  semEmoji: boolean;
  /** A unidade tem a abertura escrita no papel E a chave está ligada: o `<primeiro_turno>` genérico e os exemplos de `acolher` saem. */
  aberturaFixa: boolean;
}

export const SEM_PERFIL_DE_EMOJI: PerfilDeEmoji = { semEmoji: false, aberturaFixa: false };

const semAcento = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// A proibição inteira, sem condição: «sem emoji», «nenhum emoji», «zero emojis», «proibido emoji» / «não use emoji», «não quero que use emojis», «nunca mande emoji».
// A negação vem COLADA ao verbo («não deixe de usar», «não precisa usar», «não esqueça de usar» não proíbem) e o «emoji» não pode ser seguido de condição
// («sem emoji quando o paciente está com dor», «não use emoji em assunto de dor» limitam, não proíbem): só a proibição total liga o filtro.
const CONDICAO = String.raw`(?!\s+(?:em(?!\s+(?:nenhum|nenhuma|toda|todas|todo|todos|qualquer)\b)|quando|ao|durante|se|apos|depois|antes|com|ate|salvo|perante|a\s+nao\s+ser|exceto\s+(?:se|quando|que))\b)`;
const PROIBE_EMOJI = new RegExp(
  String.raw`(?:\b(?:sem|nenhum|nenhuma|zero|proibid[oa])\s+(?:uso\s+de\s+)?emojis?\b${CONDICAO})|` +
    String.raw`(?:\b(?:nao|nunca)\s+(?:quero\s+que\s+(?:voce\s+)?)?(?:use|usar|utilize|utilizar|mande|mandar|envie|enviar|coloque|colocar|escreva|escrever|ponha|bote)\s+(?:nenhum\s+|qualquer\s+)?emojis?\b${CONDICAO})`,
);

/** Linha que fala DE proibir emoji («NÃO use emoji 😊 nem 🙏»): os emojis dela são exemplos do que NÃO fazer, não os que a unidade autoriza. */
const linhaQueProibe = (linha: string): boolean => PROIBE_EMOJI.test(semAcento(linha));
/** Linha de aviso («evite 😊», «nunca use 🙏», «proibido…»): o emoji nela é exemplo do que NÃO fazer. */
const linhaDeAviso = (linha: string): boolean => /\b(?:evit\w+|nunca|proibid\w+|nao\s+(?:use|usar|mande|envie|coloque))\b/.test(semAcento(linha));

function textosDaUnidade(u: UnidadeParaEmoji): string[] {
  return [u.sourcePapel, u.systemPrompt, u.sourceProdutos, u.sourceNegocio, u.confirmationTemplate, u.personaGreeting, u.outOfHoursMessage].filter(
    (t): t is string => typeof t === 'string' && t.trim() !== '',
  );
}

/** O texto da unidade proíbe emoji? (papel e prompt) Ou o tom é formal e não há paleta de emojis cadastrada. */
export function unidadeProibeEmoji(u: UnidadeParaEmoji): boolean {
  if ([u.sourcePapel, u.systemPrompt].some((t) => !!t && linhaQueProibe(t))) return true;
  const semPaleta = !(u.personaEmojis ?? []).some((e) => !!e && e.trim() !== '');
  return u.personaTone === 'formal' && semPaleta;
}

/** Um bloco «PRIMEIRA MENSAGEM» no começo de uma linha do papel. */
const TITULO_DA_ABERTURA = /^[\s>#*\-•\d.):]*primeira\s+mensagem\b[^\n]*/gm;
const SAUDACAO = /\b(?:ola|oi|oie|bom\s+dia|boa\s+tarde|boa\s+noite|bem[- ]vind[oa])\b/;

/**
 * A abertura está ESCRITA no papel: um título «PRIMEIRA MENSAGEM» seguido (na mesma linha ou nas 3 linhas de texto depois) de uma saudação.
 * Só o título, ou «Primeira mensagem: pergunte o nome», é regra de comportamento, não texto para copiar: não conta.
 */
export function unidadeTemAberturaFixa(u: UnidadeParaEmoji): boolean {
  for (const t of [u.sourcePapel, u.systemPrompt]) {
    if (!t) continue;
    const texto = semAcento(t);
    for (const m of texto.matchAll(TITULO_DA_ABERTURA)) {
      const depois = texto.slice((m.index ?? 0) + m[0].length).split('\n').filter((l) => l.trim() !== '').slice(0, 3).join('\n');
      if (SAUDACAO.test(`${m[0]}\n${depois}`)) return true;
    }
  }
  return false;
}

/** O perfil desta unidade AGORA. Chave desligada: nada muda em lugar nenhum. */
export function perfilDeEmojiDaUnidade(u: UnidadeParaEmoji, ligado: boolean = emojiDaUnidadeLigado(u.slug)): PerfilDeEmoji {
  if (!ligado) return SEM_PERFIL_DE_EMOJI;
  return { semEmoji: unidadeProibeEmoji(u), aberturaFixa: unidadeTemAberturaFixa(u) };
}

// ── o emoji no texto ────────────────────────────────────────────────────────────────────────────────────────────────

// Um emoji inteiro: bandeira, ou pictograma (+ seletor de variação, tom de pele e sequência com ZWJ). ©, ® e ™ são «pictográficos» no Unicode mas não são emoji de conversa.
const EMOJI_FONTE = String.raw`\p{Regional_Indicator}{2}|(?![\u00A9\u00AE\u2122])\p{Extended_Pictographic}[\uFE0E\uFE0F]?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}[\uFE0E\uFE0F]?\p{Emoji_Modifier}?)*`;
const EMOJI = new RegExp(EMOJI_FONTE, 'gu');

/** A identidade do emoji: sem seletor de variação nem tom de pele (☺ e ☺️ são o mesmo; o envio até arranca o seletor). */
const chaveDoEmoji = (e: string): string => e.replace(/[\uFE0E\uFE0F]/g, '').replace(/\p{Emoji_Modifier}/gu, '');

/** Os emojis que os textos da PRÓPRIA unidade trazem (menos os das linhas que proíbem emoji, que são exemplos do que não fazer). */
export function emojisDaUnidade(u: UnidadeParaEmoji): Set<string> {
  const achados = new Set<string>();
  for (const texto of textosDaUnidade(u)) {
    for (const linha of texto.split(/\r?\n/)) {
      if (linhaQueProibe(linha) || linhaDeAviso(linha)) continue;
      for (const m of linha.matchAll(EMOJI)) achados.add(chaveDoEmoji(m[0]));
    }
  }
  return achados;
}

const FECHA_FRASE = /[,.;:!?)…\]]/;
const MARCA_DE_NEGRITO = /[*_~]/;
const ALFANUM = /[\p{L}\p{N}]/u;

/**
 * Tira da `texto` os emojis fora de `autorizados` (chaves de `emojisDaUnidade`; vazio = todos saem) sem mexer no resto: quebras de linha ficam, o
 * *negrito* do WhatsApp continua fechando colado na palavra, e o espaço em volta do emoji some junto («Bom dia! 😊 Que bom» → «Bom dia! Que bom»).
 * Se só sobrasse espaço (a mensagem era só emoji) devolve o texto como veio: quem entrega já descarta resposta sem palavra.
 */
export function tirarEmojiNaoAutorizado(texto: string, autorizados: ReadonlySet<string> = new Set()): { texto: string; removidos: string[] } {
  if (!texto) return { texto, removidos: [] };
  const fora: Array<{ ini: number; fim: number; emoji: string }> = [];
  for (const m of texto.matchAll(EMOJI)) {
    if (!autorizados.has(chaveDoEmoji(m[0]))) fora.push({ ini: m.index ?? 0, fim: (m.index ?? 0) + m[0].length, emoji: m[0] });
  }
  if (fora.length === 0) return { texto, removidos: [] };

  // emojis a tirar separados só por espaço formam UMA corrida («😊 🙏»): o espaço em volta dela é decidido uma vez
  const corridas: Array<{ ini: number; fim: number }> = [];
  for (const f of fora) {
    const ultima = corridas[corridas.length - 1];
    if (ultima && /^[ \t]*$/.test(texto.slice(ultima.fim, f.ini))) ultima.fim = f.fim;
    else corridas.push({ ini: f.ini, fim: f.fim });
  }

  let saida = '';
  let cursor = 0;
  for (const c of corridas) {
    let ini = c.ini;
    let fim = c.fim;
    while (ini > cursor && /[ \t]/.test(texto[ini - 1])) ini--;
    while (fim < texto.length && /[ \t]/.test(texto[fim])) fim++;
    const teveAntes = ini < c.ini;
    const teveDepois = fim > c.fim;
    const anterior = ini > 0 ? texto[ini - 1] : undefined;
    const seguinte = fim < texto.length ? texto[fim] : undefined;
    const iniDeLinha = anterior === undefined || anterior === '\n';
    const fimDeLinha = seguinte === undefined || seguinte === '\n' || seguinte === '\r';
    saida += texto.slice(cursor, ini);
    let troca: string;
    if (iniDeLinha || fimDeLinha) {
      troca = '';
      // a linha só tinha emoji: leva a quebra junto, em vez de deixar uma linha em branco a mais
      if (iniDeLinha && fimDeLinha) {
        if (seguinte === '\n') {
          fim++;
          // «texto\n\n😊\n\ntexto»: sem a linha sobrariam duas em branco
          if (saida.endsWith('\n\n') && texto[fim] === '\n') fim++;
        } else if (anterior === '\n') saida = saida.slice(0, -1);
      }
    } else if (teveDepois) {
      // «*😊 Olá*»: o espaço depois da abertura do negrito sairia junto, senão o WhatsApp deixa de ver o negrito
      troca = !teveAntes && anterior !== undefined && MARCA_DE_NEGRITO.test(anterior) ? '' : ' ';
    } else if (seguinte !== undefined && (FECHA_FRASE.test(seguinte) || MARCA_DE_NEGRITO.test(seguinte))) {
      troca = ''; // «Oi 😊, tudo» → «Oi, tudo»; «*Olá 😊*» → «*Olá*»
    } else if (teveAntes) {
      troca = ' ';
    } else {
      troca = anterior !== undefined && seguinte !== undefined && ALFANUM.test(anterior) && ALFANUM.test(seguinte) ? ' ' : '';
    }
    saida += troca;
    cursor = fim;
  }
  saida += texto.slice(cursor);
  if (saida.trim() === '') return { texto, removidos: [] };
  return { texto: saida, removidos: fora.map((f) => f.emoji) };
}

/** A saída final da unidade: só emoji que os textos dela trazem. Sem o perfil `semEmoji`, devolve o MESMO texto. */
export function semEmojiDaUnidade(texto: string, u: UnidadeParaEmoji, perfil: PerfilDeEmoji = perfilDeEmojiDaUnidade(u)): { texto: string; removidos: string[] } {
  if (!perfil.semEmoji || !texto) return { texto, removidos: [] };
  return tirarEmojiNaoAutorizado(texto, emojisDaUnidade(u));
}
