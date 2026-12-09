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
// A negação vem COLADA ao verbo («não deixe de usar», «não precisa usar», «não esqueça de usar» não proíbem). Frase com limite ou condição («não use emoji demais»,
// «sem emoji quando o paciente fala de dor», «não use emoji, exceto no cumprimento») NÃO é proibição total: só a total liga o filtro.
const PROIBE_EMOJI = new RegExp(
  String.raw`\b(?:sem|nenhum|nenhuma|zero|proibid[oa])\s+(?:uso\s+de\s+)?emojis?\b|` +
    String.raw`\b(?:nao|nunca)\s+(?:quero\s+que\s+(?:voce\s+)?)?(?:use|usar|utilize|utilizar|mande|mandar|envie|enviar|coloque|colocar|escreva|escrever|ponha|bote)\s+(?:nenhum\s+|qualquer\s+)?emojis?\b`,
);
const COM_LIMITE_OU_CONDICAO = new RegExp(
  String.raw`\b(?:demais|excess\w+|exceto|salvo|a\s+nao\s+ser|moderac\w+|poucos?|muitos?|quando|se|durante|apos|depois\s+de|antes\s+de|ate|` +
    String.raw`(?:so|somente|apenas)\s+(?:se|quando|no|na)|em\s+(?!toda|todas|todo|todos|nenhum|nenhuma|qualquer|suas|seus|as\s+respostas|as\s+mensagens)\w+|` +
    String.raw`(?:nas?|nos?)\s+(?:mensagens?|conversas?|assuntos?|casos?|momentos?|situacoes?)\s+(?:de|com|sobre|em)|(?:no|na)\s+(?:cumprimento|saudacao|despedida|abertura))\b`,
);
/** A frase proíbe emoji POR INTEIRO (sem limite nem condição)? */
const proibicaoTotal = (frase: string): boolean => PROIBE_EMOJI.test(frase) && !COM_LIMITE_OU_CONDICAO.test(frase);

const frasesDe = (texto: string): string[] => semAcento(texto).split(/[.;!?\n]+/);

/** Linha que fala DE proibir emoji («NÃO use emoji 😊 nem 🙏»): os emojis dela são exemplos do que NÃO fazer, não os que a unidade autoriza. */
const linhaQueProibe = (linha: string): boolean => PROIBE_EMOJI.test(semAcento(linha));
/** Linha de aviso («evite 😊», «nunca use 🙏», «exemplo ruim», ❌): o emoji nela é exemplo do que NÃO fazer. */
const linhaDeAviso = (linha: string): boolean => /\b(?:evit\w+|proibid\w+|ruim|ruins|errad[oa]s?|(?:nao|nunca)\s+(?:use|usar|mande|envie|coloque))\b/.test(semAcento(linha)) || linha.includes('❌');
/** O título de uma lista de exemplos do que NÃO fazer («Exemplo ruim:», «Respostas erradas»): as linhas até o próximo parágrafo também não autorizam nada. */
const titulosDeExemploRuim = (linha: string): boolean => /(?:exemplos?|respostas?|mensagens?)\s+(?:ruim|ruins|errad[oa]s?|a\s+evitar|proibid[oa]s?)\s*:?\s*$/.test(semAcento(linha).trim());

function textosDaUnidade(u: UnidadeParaEmoji): string[] {
  return [u.sourcePapel, u.systemPrompt, u.sourceProdutos, u.sourceNegocio, u.confirmationTemplate, u.personaGreeting, u.outOfHoursMessage].filter(
    (t): t is string => typeof t === 'string' && t.trim() !== '',
  );
}

/** O texto manda USAR emoji («use um 🙏 ao se despedir», «termine com emoji»)? Então o tom formal sozinho não prova proibição. */
const PEDE_EMOJI = /\b(?:use|usar|utilize|utilizar|coloque|colocar|termine|finalize|feche|mande)\b[^.\n]{0,40}(?:emojis?|\p{Extended_Pictographic})/u;

const doTexto = new WeakMap<object, { proibe: boolean; abertura: boolean }>();

/**
 * O texto da unidade proíbe emoji POR INTEIRO (papel e prompt: «não use emoji», «sem emoji»)? Ou o tom é formal, não há paleta de emojis cadastrada e o texto
 * não manda usar emoji em lugar nenhum.
 */
export function unidadeProibeEmoji(u: UnidadeParaEmoji): boolean {
  const regras = [u.sourcePapel, u.systemPrompt].filter((t): t is string => !!t);
  if (regras.some((t) => frasesDe(t).some(proibicaoTotal))) return true;
  const semPaleta = !(u.personaEmojis ?? []).some((e) => !!e && e.trim() !== '');
  return u.personaTone === 'formal' && semPaleta && !regras.some((t) => PEDE_EMOJI.test(semAcento(t)));
}

/** A linha que ABRE o bloco da abertura: o título «PRIMEIRA MENSAGEM…» ou o passo «1. SAUDAÇÃO — …» (com ou sem numeração, marcador ou negrito). */
const LINHA_DA_ABERTURA = /^[\s>#*_\-•\d.):]*(primeira\s+mensagem|saudacao)\b(.*)$/;
/** O texto da abertura COMEÇA por uma saudação (entre aspas ou não): «Olá, bom dia! …». «Cumprimente com bom dia…» é instrução, não texto para copiar. */
const COMECA_COM_SAUDACAO = /^[\s"“”'«»>*_\-•\d.)\\]*(?:ola|oi|oie|bom\s+dia|boa\s+tarde|boa\s+noite|bem[- ]vind[oa])\b/;
/** Uma fala LITERAL entre aspas que começa por saudação e é um texto de verdade (25+ caracteres), não «Oi!»: «- Mulher: "Olá, bom dia {nome}! Tudo bem com a senhora? …"». */
const SAUDACAO_ENTRE_ASPAS = /["“«]\s*\\?\[?\s*(?:ola|oi|oie|bom\s+dia|boa\s+tarde|boa\s+noite|bem[- ]vind[oa])\b[^"”»\n]{25,}/;
/** Quantas linhas depois do título a saudação literal pode demorar (a linha do título costuma trazer só a instrução: «cumprimente pelo turno…»). */
const LINHAS_ATE_A_SAUDACAO = 6;

/**
 * A abertura está ESCRITA no papel: um título «PRIMEIRA MENSAGEM» (ou o passo «1. SAUDAÇÃO») cujo texto, no resto da linha ou nas próximas linhas, traz a saudação
 * LITERAL: entre aspas e começando por saudação («"Olá, bom dia {nome}! Tudo bem…"»), ou o texto que começa direto por ela («Primeira mensagem: Olá, bom dia!»).
 * Só o título, ou «Primeira mensagem: cumprimente com bom dia e peça o nome» sem um texto para copiar, é regra de comportamento: não conta.
 * Os dois formatos reais (Salto: título + instrução + «- Mulher: "Olá, bom dia…"»; Tatuí: «1. SAUDAÇÃO — …» + «"Olá, [bom dia/…] {nome}! …"») entram.
 */
export function unidadeTemAberturaFixa(u: UnidadeParaEmoji): boolean {
  for (const t of [u.sourcePapel, u.systemPrompt]) {
    if (!t) continue;
    const linhas = semAcento(t).split(/\r?\n/);
    for (let i = 0; i < linhas.length; i++) {
      const m = LINHA_DA_ABERTURA.exec(linhas[i]);
      if (!m) continue;
      const resto = m[2].replace(/\([^)\n]*\)/g, ' ').replace(/^[\s:–—-]+/, '');
      if (COMECA_COM_SAUDACAO.test(resto)) return true;
      const janela = [linhas[i], ...linhas.slice(i + 1).filter((l) => l.trim() !== '').slice(0, LINHAS_ATE_A_SAUDACAO)];
      if (janela.some((l) => SAUDACAO_ENTRE_ASPAS.test(l))) return true;
      // título sem nada no resto da linha e texto da abertura na linha seguinte, sem aspas
      if (resto.trim() === '' && COMECA_COM_SAUDACAO.test(linhas.slice(i + 1).find((l) => l.trim() !== '') ?? '')) return true;
    }
  }
  return false;
}

/** O perfil desta unidade AGORA. Chave desligada: nada muda em lugar nenhum. */
export function perfilDeEmojiDaUnidade(u: UnidadeParaEmoji, ligado: boolean = emojiDaUnidadeLigado(u.slug)): PerfilDeEmoji {
  if (!ligado) return SEM_PERFIL_DE_EMOJI;
  // o que vem do TEXTO da unidade (as regexes sobre o papel inteiro) é calculado uma vez por objeto de unidade; só a chave é lida de novo
  let texto = doTexto.get(u);
  if (!texto) {
    texto = { proibe: unidadeProibeEmoji(u), abertura: unidadeTemAberturaFixa(u) };
    doTexto.set(u, texto);
  }
  return { semEmoji: texto.proibe, aberturaFixa: texto.abertura };
}

// ── o emoji no texto ────────────────────────────────────────────────────────────────────────────────────────────────

// Um emoji inteiro: bandeira, ou pictograma (+ seletor de variação, tom de pele e sequência com ZWJ). ©, ® e ™ são «pictográficos» no Unicode mas não são emoji de conversa.
const EMOJI_FONTE = String.raw`\p{Regional_Indicator}{2}|(?![\u00A9\u00AE\u2122])\p{Extended_Pictographic}[\uFE0E\uFE0F]?\p{Emoji_Modifier}?[\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}[\uFE0E\uFE0F]?\p{Emoji_Modifier}?)*`;
const EMOJI = new RegExp(EMOJI_FONTE, 'gu');

/** A identidade do emoji: sem seletor de variação nem tom de pele (☺ e ☺️ são o mesmo; o envio até arranca o seletor). */
const chaveDoEmoji = (e: string): string => e.replace(/[\uFE0E\uFE0F]/g, '').replace(/\p{Emoji_Modifier}/gu, '');

/** Os emojis que os textos da PRÓPRIA unidade trazem (menos os das linhas que proíbem emoji, que são exemplos do que não fazer). */
export function emojisDaUnidade(u: UnidadeParaEmoji): Set<string> {
  const achados = new Set<string>();
  for (const texto of textosDaUnidade(u)) {
    let emExemploRuim = false;
    for (const linha of texto.split(/\r?\n/)) {
      if (linha.trim() === '') {
        emExemploRuim = false;
        continue;
      }
      if (titulosDeExemploRuim(linha)) emExemploRuim = true;
      if (emExemploRuim || linhaQueProibe(linha) || linhaDeAviso(linha)) continue;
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
