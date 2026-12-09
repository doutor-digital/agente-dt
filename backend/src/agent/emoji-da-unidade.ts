/**
 * O emoji que a UNIDADE autoriza (chave `emoji-da-unidade`, por unidade, nasce DESLIGADA).
 *
 * Caso (09/12/2026, Salto): a Dra. Luana escreveu «não gosto de emojis, não quero que use emojis. Somente no que foi mandado com emoji». O papel
 * da unidade já dizia «NÃO use emoji», e a 1ª resposta de uma conversa nova saiu «Bom dia! 😊 Que bom seu interesse! …». Os blocos que o CÓDIGO põe no
 * prompt mandam o contrário e vêm depois do papel, onde pesam mais: o `<primeiro_turno>` («Saudação calorosa + emoji», «Use 2-3 emojis…», exemplo com
 * «Que bom te receber por aqui! 🌷»), o `<coleta_nome>`, os exemplos da etapa (`EXEMPLOS_DA_ETAPA`, quase todos com 😊). O modelo copia por cima do papel.
 *
 * CHAVE LIGADA = ESTA UNIDADE NÃO USA EMOJI. Ninguém adivinha isso pelo texto do papel («sem emoji» com condição, tom formal…): quem liga a chave decidiu.
 * Três partes, todas atrás da MESMA chave:
 *  1. o prompt: `<primeiro_turno>`, `<coleta_nome>`, `<coleta_origem>` e os exemplos da etapa entram sem emoji; a paleta e o «No máximo um emoji» do roteiro saem;
 *  2. unidade com ABERTURA FIXA no papel (a saudação escrita, palavra por palavra): o `<primeiro_turno>` genérico («PRIORIDADE MÁXIMA», 2 a 4 frases,
 *     «Que bom te receber…»), o pedido de saudação do `<coleta_nome>` e os exemplos de `acolher` não entram, porque contradizem o roteiro;
 *  3. garantia na SAÍDA (`tirarEmojiNaoAutorizado`): o prompt é pedido, não garantia. Sai todo emoji que NÃO aparece nos textos da própria unidade (papel, prompt,
 *     produtos, negócio, modelo de confirmação, saudação, recado fora do horário). O ✨ que o roteiro dela traz fica; o 😊 do modelo sai. Vale na resposta do
 *     grafo, na régua e nas mensagens montadas pelo código (cartão de chegada, confirmação D-1, respostas ao «1/2» do D-1).
 *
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
  /** A chave está ligada: esta unidade não usa emoji (prompt sem emoji e saída filtrada). */
  semEmoji: boolean;
  /** A unidade tem a abertura escrita no papel E a chave está ligada: o `<primeiro_turno>` genérico e os exemplos de `acolher` saem. */
  aberturaFixa: boolean;
}

export const SEM_PERFIL_DE_EMOJI: PerfilDeEmoji = { semEmoji: false, aberturaFixa: false };

const semAcento = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Linha que fala DE emoji para proibir/evitar («NÃO use emoji 😊 nem 🙏», «evite 🙏»): os emojis dela são exemplos do que NÃO fazer. Só filtra o que a unidade AUTORIZA; não decide nada. */
const linhaDeAviso = (linha: string): boolean => {
  const l = semAcento(linha);
  return linha.includes('❌') || /\b(?:evit\w+|proibid\w+|ruim|ruins|errad[oa]s?)\b/.test(l) || (/\bemojis?\b/.test(l) && /\b(?:sem|nao|nunca|nenhum|nenhuma)\b/.test(l)) || /\b(?:nao|nunca)\s+(?:use|usar|mande|envie|coloque)\b/.test(l);
};
/** O título de uma lista de exemplos do que NÃO fazer («Exemplo ruim:», «Respostas erradas»): as linhas até o próximo parágrafo também não autorizam nada. */
const titulosDeExemploRuim = (linha: string): boolean => /(?:exemplos?|respostas?|mensagens?)\s+(?:ruim|ruins|errad[oa]s?|a\s+evitar|proibid[oa]s?)\s*:?\s*$/.test(semAcento(linha).trim());

const comTexto = (ts: Array<string | null | undefined>): string[] => ts.filter((t): t is string => typeof t === 'string' && t.trim() !== '');

/** Texto de INSTRUÇÃO (fala COM o modelo, inclusive as fichas de produtos e negócio; pode citar emoji só para proibir: «evite 😊», «Exemplo ruim:»): as linhas de aviso não autorizam emoji. */
const textosDeInstrucao = (u: UnidadeParaEmoji): string[] => comTexto([u.sourcePapel, u.systemPrompt, u.sourceProdutos, u.sourceNegocio]);
/** Texto que a unidade escreveu para o PACIENTE (modelo de confirmação, saudação, recado fora do horário): todo emoji dele é autorizado, mesmo numa linha «Evite atrasos ⏰» ou «❌ Falta sem aviso». */
const textosParaOPaciente = (u: UnidadeParaEmoji): string[] => comTexto([u.confirmationTemplate, u.personaGreeting, u.outOfHoursMessage]);

const doTexto = new WeakMap<object, { abertura: boolean; autorizados?: Set<string> }>();

/**
 * A linha que ABRE o bloco da abertura: o título «PRIMEIRA MENSAGEM…» ou o passo «1. SAUDAÇÃO — sempre a primeira mensagem…» (com ou sem numeração, marcador ou negrito).
 * «Saudação: sempre cordial» NÃO abre: sem «primeira mensagem» na linha é regra de tom, não o texto da abertura.
 */
const LINHA_DA_ABERTURA = /^[\s>#*_\-•\d.):]*(?:primeira\s+mensagem\b(.*)|saudacao\b(.*\bprimeira\s+mensagem\b.*))$/;
/** A linha do título diz que o texto é FIXO («palavra por palavra», «COMPLETA», «sempre a primeira mensagem»): sem isso, uma fala entre aspas é só exemplo de tom. */
const DIZ_QUE_E_FIXA = /palavra\s+por\s+palavra|\bcompleta\b|\bexatamente\b|\bliteral\b|sem\s+resumir|sempre\s+a\s+primeira\s+mensagem/;
/** O texto da abertura COMEÇA por uma saudação (entre aspas ou não): «Olá, bom dia! …». «Cumprimente com bom dia…» é instrução, não texto para copiar. */
const COMECA_COM_SAUDACAO = /^[\s"“”'«»>*_\-•\d.)\\]*(?:ola|oi|oie|bom\s+dia|boa\s+tarde|boa\s+noite|bem[- ]vind[oa])\b/;
/** Uma fala LITERAL entre aspas que começa por saudação e é um texto de verdade (25+ caracteres), não «Oi!»: «- Mulher: "Olá, bom dia {nome}! Tudo bem com a senhora? …"». */
const SAUDACAO_ENTRE_ASPAS = /["“«]\s*\\?\[?\s*(?:ola|oi|oie|bom\s+dia|boa\s+tarde|boa\s+noite|bem[- ]vind[oa])\b[^"”»\n]{25,}/;
/** Quantas linhas depois do título a saudação literal pode demorar (a linha do título costuma trazer só a instrução: «cumprimente pelo turno…»). */
const LINHAS_ATE_A_SAUDACAO = 6;

/**
 * A abertura está ESCRITA no papel: um título «PRIMEIRA MENSAGEM» (ou o passo «1. SAUDAÇÃO») cujo texto, no resto da linha ou nas próximas linhas, traz a saudação
 * LITERAL: entre aspas e começando por saudação («"Olá, bom dia {nome}! Tudo bem…"»), com a linha do título dizendo que é fixa («palavra por palavra», «sempre a primeira mensagem»), ou o texto que começa direto por ela («Primeira mensagem: Olá, bom dia!»).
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
      const resto = (m[1] ?? '').replace(/\([^)\n]*\)/g, ' ').replace(/^[\s:–—-]+/, '');
      if (COMECA_COM_SAUDACAO.test(resto)) return true;
      const janela = [linhas[i], ...linhas.slice(i + 1).filter((l) => l.trim() !== '').slice(0, LINHAS_ATE_A_SAUDACAO)];
      if (DIZ_QUE_E_FIXA.test(linhas[i]) && janela.some((l) => SAUDACAO_ENTRE_ASPAS.test(l))) return true;
      // título sem nada no resto da linha e texto da abertura na linha seguinte, sem aspas
      if (resto.trim() === '' && COMECA_COM_SAUDACAO.test(linhas.slice(i + 1).find((l) => l.trim() !== '') ?? '')) return true;
    }
  }
  return false;
}

/** O perfil desta unidade AGORA. Chave desligada: nada muda em lugar nenhum. Chave ligada: a unidade NÃO usa emoji (quem ligou decidiu; o papel não é adivinhado). */
export function perfilDeEmojiDaUnidade(u: UnidadeParaEmoji, ligado: boolean = emojiDaUnidadeLigado(u.slug)): PerfilDeEmoji {
  if (!ligado) return SEM_PERFIL_DE_EMOJI;
  // a leitura do TEXTO da unidade (regexes sobre o papel inteiro) é feita uma vez por objeto de unidade; só a chave é lida de novo
  let lido = doTexto.get(u);
  if (lido === undefined) {
    lido = { abertura: unidadeTemAberturaFixa(u) };
    doTexto.set(u, lido);
  }
  const abertura = lido.abertura;
  return { semEmoji: true, aberturaFixa: abertura };
}

// ── o emoji no texto ────────────────────────────────────────────────────────────────────────────────────────────────

// Um emoji inteiro: bandeira, ou pictograma (+ seletor de variação, tom de pele e sequência com ZWJ). ©, ® e ™ são «pictográficos» no Unicode mas não são emoji de conversa.
const EMOJI_FONTE = String.raw`\p{Regional_Indicator}{2}|(?![\u00A9\u00AE\u2122])\p{Extended_Pictographic}[\uFE0E\uFE0F]?\p{Emoji_Modifier}?[\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}[\uFE0E\uFE0F]?\p{Emoji_Modifier}?)*`;
const EMOJI = new RegExp(EMOJI_FONTE, 'gu');
// «(😊)» e também «(\n😊\n)»: parênteses que só tinham emoji saem inteiros, mesmo em linhas diferentes
const EMOJI_ENTRE_PARENTESES = new RegExp(String.raw`\(\s*((?:${EMOJI_FONTE})(?:\s*(?:${EMOJI_FONTE}))*)\s*\)`, 'gu');

/** A identidade do emoji: sem seletor de variação nem tom de pele (☺ e ☺️ são o mesmo; o envio até arranca o seletor). */
const chaveDoEmoji = (e: string): string => e.replace(/[\uFE0E\uFE0F]/g, '').replace(/\p{Emoji_Modifier}/gu, '');

/** Os emojis que os textos da PRÓPRIA unidade trazem. No papel e no prompt, menos os das linhas de aviso (exemplos do que não fazer); no que ela escreveu para o paciente, todos. */
export function emojisDaUnidade(u: UnidadeParaEmoji): Set<string> {
  const achados = new Set<string>();
  for (const texto of textosParaOPaciente(u)) for (const m of texto.matchAll(EMOJI)) achados.add(chaveDoEmoji(m[0]));
  for (const texto of textosDeInstrucao(u)) {
    let emExemploRuim = false;
    for (const linha of texto.split(/\r?\n/)) {
      if (linha.trim() === '') {
        emExemploRuim = false;
        continue;
      }
      if (titulosDeExemploRuim(linha)) emExemploRuim = true;
      if (emExemploRuim || linhaDeAviso(linha)) continue;
      for (const m of linha.matchAll(EMOJI)) achados.add(chaveDoEmoji(m[0]));
    }
  }
  return achados;
}

/**
 * SÓ para o texto FIXO do código (`semEmojiNoTextoDoCodigo`); na resposta da IA o ponto cairia no meio da frase («para 📅 Quinta-feira» → «para. Quinta-feira»).
 * O emoji saía de uma fronteira de frase («…com você, Maria 🙏 Eles te chamam»): sem ele, «Maria Eles» cola duas frases. Letra ou número antes (olhando
 * através de fechamento de negrito/parêntese/aspas), palavra com maiúscula depois, e uma frase com corpo (3 palavras ou mais desde o último ponto ou quebra
 * de linha): o emoji fazia o papel do ponto, então o ponto entra no lugar. Rótulo e saudação curtos («Olá 👋 Maria», «Endereço 📍 Rua das Flores») NÃO
 * são fronteira de frase: ali fica o espaço de sempre.
 */
const fronteiraDeFrase = (antes: string, seguinte: string | undefined): boolean => {
  if (seguinte === undefined || !/\p{Lu}/u.test(seguinte)) return false;
  const base = antes.replace(/[*_~)”»’"']+$/u, '').trimEnd();
  if (!/[\p{L}\p{N}]$/u.test(base)) return false;
  const frase = base.split(/[.!?\n]/).pop() ?? '';
  const palavras = frase.match(/[\p{L}\p{N}]+/gu) ?? [];
  // título, artigo ou preposição antes do emoji («com o Doutor 🩺 Silva», «com a 👩‍⚕️ Dra.»): o nome continua, não é fim de frase
  if (/^(?:dr|dra|doutor|doutora|sr|sra|de|da|do|dos|das|com|na|no|nas|nos|para|a|o|as|os|e|em|via|à|às|ao|aos|pela|pelo|pelas|pelos|um|uma|pra|pro|num|numa|até|sem|por|sobre|entre|ou|que|como|se)$/iu.test(palavras[palavras.length - 1] ?? '')) return false;
  return palavras.length >= 3;
};
/** O que ABRE algo: o espaço depois dele sai junto com o emoji («“😊 aqui”», «(👍 aqui)», «*😊 Olá*»). A aspa reta fica de fora: abre e fecha. */
const ABRE = /[“«‘(\[{*_~]/;
/** Quantas aspas retas há na linha de `texto[i]` ANTES de `i`. */
const aspasAntes = (texto: string, i: number): number => (texto.slice(texto.lastIndexOf('\n', i - 1) + 1, i).match(/"/g) ?? []).length;
/** `ABRE`, ou aspa reta que abre: com o emoji colado dos dois lados (`porContagem`) a contagem de aspas da linha antes dela é par («*"😊Oi"*», «:"😊Oi"»); em qualquer caso ela abre se está no começo do texto / depois de espaço ou abertura (aspa solta antes não muda isso); em «"oi"😊 Depois» ela FECHA. */
const abreAlgo = (texto: string, ini: number, porContagem: boolean): boolean => {
  const a = texto[ini - 1];
  return a !== undefined && (ABRE.test(a) || (a === '"' && ((porContagem && aspasAntes(texto, ini - 1) % 2 === 0) || ini < 2 || /[\s(\[{]/.test(texto[ini - 2]))));
};
/**
 * A aspa reta em `texto[i]` FECHA a citação só se (1) já havia uma aspa reta aberta antes DELA NA MESMA LINHA (quantidade ímpar) e (2) o que vem depois é
 * fim do texto, espaço ou pontuação que FECHA (`, . ; : ! ? ) ] ” »`, menos reticência); qualquer outra coisa (letra, número, `*`, `_`, `-`, `...`, `…`) fica como no #698, que mantém o espaço. Aspa sem abertura antes («👉"*SIM*"», «😊"...e foi"», «👉"#1"») ABRE: o espaço antes dela fica.
 */
const fechaAspaReta = (texto: string, i: number): boolean => {
  if (aspasAntes(texto, i) % 2 === 0) return false;
  const prox = texto[i + 1];
  if (prox === '…' || (prox === '.' && texto[i + 2] === '.')) return false; // reticência pode abrir a fala («5" 😊"...e foi»): fica como no #698
  return prox === undefined || /[\s,.;:!?)\]”»]/u.test(prox);
};
const FECHA_FRASE = /[,.;:!?)…\]”»]/;
const MARCA_DE_NEGRITO = /[*_~]/;

/** `fronteiraDeFrase`: só para texto fixo do código (veja `fronteiraDeFrase`). */
export interface OpcoesDoFiltro {
  fronteiraDeFrase?: boolean;
}

/**
 * Tira da `texto` os emojis fora de `autorizados` (chaves de `emojisDaUnidade`; vazio = todos saem) sem mexer no resto: quebras de linha ficam, o
 * *negrito* do WhatsApp continua fechando colado na palavra, e o espaço em volta do emoji some junto («Bom dia! 😊 Que bom» → «Bom dia! Que bom»).
 * Se só sobrasse espaço (a mensagem era só emoji) devolve o texto como veio: quem entrega já descarta resposta sem palavra.
 */
export function tirarEmojiNaoAutorizado(texto: string, autorizados: ReadonlySet<string> = new Set(), opcoes: OpcoesDoFiltro = {}): { texto: string; removidos: string[] } {
  if (!texto) return { texto, removidos: [] };
  const original = texto;
  // «(😊)» sem o emoji sobraria «()»: os parênteses saem junto, se TODO o conteúdo é emoji a tirar
  texto = texto.replace(EMOJI_ENTRE_PARENTESES, (todo: string, dentro: string) =>
    [...dentro.matchAll(EMOJI)].every((m) => !autorizados.has(chaveDoEmoji(m[0]))) ? dentro : todo,
  );
  // numeral em keycap («1️⃣ quinta 09:00  2️⃣ sexta 10:30») perde o enfeite e fica o número: tirar o número deixaria a lista sem sentido
  const keycaps: string[] = [];
  const comDigitos = texto.replace(/([0-9#*])\uFE0F?\u20E3/g, (m: string, d: string) => {
    if (autorizados.has(chaveDoEmoji(m))) return m;
    keycaps.push(m);
    return d;
  });
  if (keycaps.length > 0) {
    const r = tirarEmojiNaoAutorizado(comDigitos, autorizados, opcoes);
    return { texto: r.texto, removidos: [...keycaps, ...r.removidos] };
  }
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

  // a contagem de palavras da frase olha o que JÁ SAIU (com os pontos já postos), não o texto original
  const pontoNaFronteira = (antes: string, seguinte: string | undefined): boolean => opcoes.fronteiraDeFrase === true && fronteiraDeFrase(antes, seguinte);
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
      // a linha só tinha emoji: leva a quebra (\n ou \r\n) junto, em vez de deixar uma linha em branco a mais
      if (iniDeLinha && fimDeLinha) {
        const quebra = seguinte === '\n' ? 1 : seguinte === '\r' && texto[fim + 1] === '\n' ? 2 : 0;
        if (quebra) {
          fim += quebra;
          // «texto\n\n😊\n\ntexto»: sem a linha sobrariam duas em branco
          if (/\n\r?\n$/.test(saida) && (texto[fim] === '\n' || (texto[fim] === '\r' && texto[fim + 1] === '\n'))) fim += texto[fim] === '\n' ? 1 : 2;
        } else if (anterior === '\n') saida = saida.slice(0, -1);
      }
    } else if (teveDepois) {
      // «*😊 Olá*»: o espaço depois da abertura do negrito sairia junto, senão o WhatsApp deixa de ver o negrito
      const abre = !teveAntes && abreAlgo(texto, ini, false);
      troca = abre ? '' : pontoNaFronteira(saida, seguinte) ? '. ' : ' ';
    } else if (seguinte !== undefined && (FECHA_FRASE.test(seguinte) || MARCA_DE_NEGRITO.test(seguinte) || (seguinte === '"' && teveAntes && fechaAspaReta(texto, fim)))) {
      troca = ''; // «Oi 😊, tudo» → «Oi, tudo»; «*Olá 😊*» → «*Olá*»
    } else if (teveAntes) {
      troca = pontoNaFronteira(saida, seguinte) ? '. ' : ' ';
    } else {
      // «Olá!😊Tudo» → «Olá! Tudo»; só não separa o que abre algo («(😊Oi)», «*😊Oi*»)
      troca = abreAlgo(texto, ini, true) ? '' : pontoNaFronteira(saida, seguinte) ? '. ' : ' ';
    }
    saida += troca;
    cursor = fim;
  }
  saida += texto.slice(cursor);
  if (saida.trim() === '') return { texto: original, removidos: [] };
  return { texto: saida, removidos: fora.map((f) => f.emoji) };
}

/** A saída final da unidade: só emoji que os textos dela trazem. Sem o perfil `semEmoji`, devolve o MESMO texto. */
export function semEmojiDaUnidade(texto: string, u: UnidadeParaEmoji, perfil: PerfilDeEmoji = perfilDeEmojiDaUnidade(u), opcoes: OpcoesDoFiltro = {}): { texto: string; removidos: string[] } {
  if (!perfil.semEmoji || !texto) return { texto, removidos: [] };
  // os emojis autorizados saem de dezenas de KB de texto: calculados uma vez por objeto de unidade (o cache de unidades já renova o objeto quando o cadastro muda)
  let lido = doTexto.get(u);
  if (lido === undefined) {
    lido = { abertura: unidadeTemAberturaFixa(u) };
    doTexto.set(u, lido);
  }
  lido.autorizados ??= emojisDaUnidade(u);
  return tirarEmojiNaoAutorizado(texto, lido.autorizados, opcoes);
}

/**
 * Para as mensagens montadas pelo CÓDIGO (textos fixos e conhecidos): o mesmo filtro, mais duas coisas que só valem aqui, onde se sabe o que o texto
 * diz: o emoji que fazia o papel do ponto entre duas frases vira «. » («…você, Maria 🙏 Eles te chamam» → «…Maria. Eles te chamam»), e a mensagem que
 * terminava no emoji («…já te respondo por aqui 🙏») não fica sem ponto final. Na resposta do MODELO nada disso: ali o texto é livre.
 * Com a chave desligada devolve o MESMO texto.
 */
export function semEmojiNoTextoDoCodigo(texto: string, u: UnidadeParaEmoji): string {
  const r = semEmojiDaUnidade(texto, u, undefined, { fronteiraDeFrase: true });
  if (r.removidos.length === 0) return texto;
  const original = texto.trimEnd();
  const acabavaNoEmoji = !/[\p{L}\p{N}]$/u.test(original) && new RegExp(`(?:${EMOJI_FONTE})$`, 'u').test(original);
  if (!acabavaNoEmoji) return r.texto;
  // o ponto só entra se o emoji estava na MESMA linha do texto («…por aqui 🙏»), não numa linha só dele («…https://…\n\n💙»), e nunca colado em endereço
  const ultimaLinha = original.slice(original.lastIndexOf('\n') + 1).replace(EMOJI, '');
  if (!/[\p{L}\p{N}]/u.test(ultimaLinha) || /(?:https?:\/\/|www\.)\S*\s*$/iu.test(ultimaLinha)) return r.texto;
  // o ponto vai antes das quebras de linha / espaços do fim («…por aqui 🙏\n» → «…por aqui.\n»)
  const base = r.texto.trimEnd();
  return /[\p{L}\p{N}]$/u.test(base) ? `${base}.${r.texto.slice(base.length)}` : r.texto;
}
