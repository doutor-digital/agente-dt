/**
 * SINAL DE ERRO (08/12/2026) — o paciente responde a uma mensagem AUTOMÁTICA nossa (Sofia, régua, portão, rotina) em até 48 h com algo que
 * mostra que a mensagem estava errada: «já fui», «já marquei», «quem é?», «não marquei nada», «parem», «de novo?»…
 *
 * É o jeito mais barato de achar erro em HORAS, antes de a clínica reclamar: o paciente é o primeiro a perceber. Aqui só a parte PURA (sem rede,
 * sem banco): a lista de frases e a regra de «a quem ele respondeu». Quem lê o Chatwoot e grava é `revisao-diaria-worker.ts`.
 *
 * O que NÃO é sinal de erro (de propósito): pedir para remarcar ou cancelar («desmarca minha sessão», «consigo mudar o horário»), «ok, obrigada»,
 * e qualquer resposta a uma fala de GENTE (a equipe, inclusive o eco do celular da unidade): o alvo aqui é a automação, não a atendente.
 *
 * A lista nasceu das frases que já existem no código (`pediuParaSair`, `PADROES_DO_PACIENTE.repetiu_info`, `ehRespostaDeCortesia`) e das
 * respostas reais de 30 dias de Parauapebas. Medido: 1.195 respostas a uma saída em ≤ 48 h; 300 a uma mensagem automática (248 da Sofia,
 * 52 da régua). O lexicon é CONSERVADOR de propósito: sinal que não é erro vira ruído na revisão, e ruído mata o hábito de ler.
 */
import { pediuParaSair } from './campanha/metricas.js';
import { ehRespostaDeCortesia } from './cortesia.js';
import { semAcento, sinaisDoPaciente } from './radar-erros.js';

export const CATEGORIAS_DO_SINAL = [
  'ja-fui',
  'ja-marquei',
  'ja-paguei',
  'ja-cancelei',
  'nao-sou-eu',
  'quem-e',
  'numero-errado',
  'de-novo',
  'parem',
  'ja-falei',
  'nao-marquei',
  'errado',
  'nao-e-paciente',
  'numero-automatico',
] as const;
export type CategoriaDoSinal = (typeof CATEGORIAS_DO_SINAL)[number];

/** O que cada categoria quer dizer, em palavras de quem lê a lista. */
export const ROTULO_DO_SINAL: Readonly<Record<CategoriaDoSinal, string>> = {
  'ja-fui': 'diz que já foi à consulta',
  'ja-marquei': 'diz que já marcou/confirmou',
  'ja-paguei': 'diz que já pagou',
  'ja-cancelei': 'diz que já cancelou',
  'nao-sou-eu': 'diz que não é a pessoa',
  'quem-e': 'pergunta quem está falando',
  'numero-errado': 'diz que o número está errado',
  'de-novo': 'reclama que recebeu de novo',
  parem: 'pede para parar de mandar',
  'ja-falei': 'diz que já informou isso',
  'nao-marquei': 'diz que não marcou nada',
  errado: 'diz que a mensagem está errada ou não entendeu',
  'nao-e-paciente': 'é candidato a vaga/RH, não paciente',
  'numero-automatico': 'o número que respondeu é uma resposta automática',
};

/**
 * Sobre o texto SEM ACENTO e em minúsculas. As expressões são de FRASE, não de palavra solta: «novamente» e «outra vez» sozinhas aparecem em
 * «pode me mandar novamente o endereço», que não é erro.
 */
const FRASES: Readonly<Record<CategoriaDoSinal, RegExp>> = {
  'ja-fui': /\bja (fui|estive|compareci|passei ai|cheguei)\b|\bja fiz (a )?(consulta|avaliacao)\b|\bfui (ontem|hoje|la)\b/,
  'ja-marquei': /\bja (marquei|agendei|marcou|agendou|confirmei|marcaram|agendaram|tenho (consulta|horario|agendamento))\b|\bja (esta|ta) (marcad|agendad|confirmad)/,
  'ja-paguei': /\bja (paguei|fiz o pix|fiz pix|transferi|mandei o comprovante|enviei o comprovante|efetuei|quitei)\b|\bpix (ja )?(feito|enviado)\b/,
  'ja-cancelei': /\bja (cancelei|desmarquei|cancelaram|desmarcaram)\b|\bcancelei (a|minha|essa|aquela)\b/,
  'nao-sou-eu': /\bnao sou (eu|a |o |ela|ele)\b|\bpessoa errada\b|\bengano\b|\bnao e comigo\b|\bnao conheco\b|\bnao tenho (esse|nenhum) (cadastro|contato)\b/,
  'quem-e': /\bquem (e|eh) (voce|vc|ai|esse|essa|isso)\b|\bquem (esta|ta) (falando|ai)\b|\bcom quem (falo|eu falo|estou falando)\b|\bquem (te|lhe|vcs|voces) (deu|passou)\b|^quem (e|eh|fala|sao)[?!.,]/,
  'numero-errado': /\bnumero errado\b|\bnumero (nao|n) (e|eh)\b|\bwhatsapp errado\b|\b(este|esse) numero nao\b/,
  'de-novo': /\bde novo (essa|esta|a mesma|isso|mensagem)\b|\bmensagem de novo\b|^de novo[?! .]*$|\bja recebi\b|\brecebi (essa|esta|a mesma|isso)\b|\bmesma mensagem\b/,
  parem: /\b(pare|parem|parar) (de )?(me )?(mandar|enviar|ligar|chamar|encher)\b|\bnao quero mais (receber|mensagem|msg)\b|\bchega de mensagem\b|\bdescadastr/,
  'ja-falei': /\bja (foi )?(falado|dito|informado)\b|\bja falei isso\b|\bja (te |lhe |)(avisei|expliquei)\b/,
  // «não marquei NADA/essa consulta» é a resposta a um lembrete errado; «não marquei AINDA, quero marcar» e «não tenho horário de manhã» não são (ver `SEM_SINAL`)
  'nao-marquei': /\bnao (marquei|agendei)\s+(nada|nenhum|nenhuma|essa|esse|isso|consulta|sessao)\b|\bnao fiz (nenhum )?agendamento\b|\bnao tenho (nenhuma|nenhum|nada)\s+(consulta|agendamento|horario|marcad)|\bnao tenho (consulta|agendamento) (marcad|agendad)|\bnada marcado\b|\bnunca (marquei|agendei|pedi)\b|\beu nao (marquei|agendei)\b(?!\s+(ainda|ate agora|por enquanto))/,
  // «tá errado NÃO» quer dizer «não está errado»: ver `SEM_SINAL`
  errado: /\berrad[oa]\b|\bnao e isso\b|\bnao foi isso\b|\bnao era isso\b|^(que|qual) consulta[?! .]*$/,
  'nao-e-paciente': /\bcurriculo\b|\bcandidat[oa]\b|\bvaga de (emprego|trabalho)\b|\bprocesso seletivo\b|\bquero trabalhar\b/,
  'numero-automatico': /\b(apenas|somente|so) (para|pra) envio automatico\b|\bresposta automatica\b|\bnumero (nao e )?monitorado\b|\bnao (e )?monitorad[oa]\b/,
};

/**
 * Frases que parecem a categoria mas dizem o contrário: tirar a categoria quando a frase aparece.
 *  - «Não marquei ainda, quero marcar»: quer marcar, o lembrete não estava errado;
 *  - «Tá errado não» / «não está errado»: é «não está errado».
 */
const SEM_SINAL: ReadonlyArray<[CategoriaDoSinal, RegExp]> = [
  ['nao-marquei', /\b(quero|queria|gostaria de|preciso|vou|posso|pode|podemos|quer)\s+(marcar|agendar)\b|\bainda nao\b|\bnao (marquei|agendei) ainda\b/],
  ['errado', /\berrad[oa]\s+nao\b|\bnao\s+(esta|ta|tem|ha|foi|e)\s+(nada\s+)?errad[oa]\b/],
];

/** As categorias que a mensagem do paciente toca (vazia = não é sinal). `ehResposta…`: «ok, obrigada» nunca é sinal. */
export function detectarSinais(texto: string | null | undefined): CategoriaDoSinal[] {
  const bruto = String(texto ?? '').trim();
  if (!bruto || ehRespostaDeCortesia(bruto)) return [];
  const sem = semAcento(bruto).toLowerCase();
  const achadas = new Set<CategoriaDoSinal>();
  for (const c of CATEGORIAS_DO_SINAL) if (FRASES[c].test(sem)) achadas.add(c);
  for (const [c, nao] of SEM_SINAL) if (nao.test(sem)) achadas.delete(c);
  // as listas que o código já tinha — a fonte única de «pediu para sair» e «já te falei»
  if (pediuParaSair(bruto)) achadas.add('parem');
  if (sinaisDoPaciente(bruto).includes('repetiu_info')) achadas.add('ja-falei');
  return CATEGORIAS_DO_SINAL.filter((c) => achadas.has(c));
}

// ── a quem o paciente respondeu ──────────────────────────────────────────────────────────────────────────────────

/** Uma mensagem pública da conversa, já classificada (`classificarMensagem` do `crm-demora/regras.ts`: quem é quem). */
export interface MensagemDaConversa {
  id: number;
  papel: 'paciente' | 'sofia' | 'robo' | 'humano';
  em: Date;
  texto: string;
}

export interface SinalDeErro {
  respostaId: number;
  respostaEm: Date;
  textoResposta: string;
  categorias: CategoriaDoSinal[];
  automaticaId: number;
  automaticaPapel: 'sofia' | 'robo';
  textoAutomatico: string;
  automaticaEm: Date;
  minutosDepois: number;
}

/** O paciente tem até 48 h para reagir à mensagem automática; depois disso a resposta já é conversa nova. */
export const JANELA_DO_SINAL_MS = 48 * 60 * 60_000;

/**
 * Cada resposta do paciente é ligada à ÚLTIMA fala nossa antes dela. Se essa fala foi da Sofia ou do conector (régua, portão, rotina) e foi há
 * menos de 48 h, e a resposta toca uma frase da lista, é um sinal. Se a última fala foi de GENTE, não é (a atendente pode ter errado, mas esse
 * não é o erro que esta lista procura). `desde`: só responde a partir deste instante (a varredura de hoje não relê o que já registrou).
 */
export function acharSinais(mensagens: readonly MensagemDaConversa[], o: { desde?: Date } = {}): SinalDeErro[] {
  const ordem = [...mensagens].sort((a, b) => a.em.getTime() - b.em.getTime());
  const saida: SinalDeErro[] = [];
  let ultimaNossa: MensagemDaConversa | null = null;
  for (const m of ordem) {
    if (m.papel !== 'paciente') {
      ultimaNossa = m;
      continue;
    }
    if (!ultimaNossa || (ultimaNossa.papel !== 'sofia' && ultimaNossa.papel !== 'robo')) continue;
    if (o.desde && m.em.getTime() < o.desde.getTime()) continue;
    const dt = m.em.getTime() - ultimaNossa.em.getTime();
    if (dt < 0 || dt > JANELA_DO_SINAL_MS) continue;
    const categorias = detectarSinais(m.texto);
    if (categorias.length === 0) continue;
    saida.push({
      respostaId: m.id,
      respostaEm: m.em,
      textoResposta: m.texto,
      categorias,
      automaticaId: ultimaNossa.id,
      automaticaPapel: ultimaNossa.papel,
      textoAutomatico: ultimaNossa.texto,
      automaticaEm: ultimaNossa.em,
      minutosDepois: Math.round(dt / 60_000),
    });
  }
  return saida;
}

// ── sinal confirmado → caso de teste do portão ───────────────────────────────────────────────────────────────────

/**
 * Palavras que NÃO são nome mesmo logo depois de uma saudação («Olá Tudo bem», «Oi sua consulta») ou antes de uma vírgula («Amanhã, às 14h»).
 * Comparadas sem acento e em minúsculas. Sobrar aqui só deixa um nome aparecer (e a revisão humana pega); faltar aqui só mascara demais.
 */
const NAO_E_NOME = new Set(
  (
    'entendi entendido entendo compreendo imagina tranquilo tranquila lamento desculpa parabens abraco abracos tchau ah excelente com certeza tudo td bem bemvindo bemvinda bemvindoa bemvindos sua seu suas seus aqui como que estou estamos estava passando gostaria queria quero preciso posso pode podem obrigado obrigada ' +
    'boa bom dia tarde noite ola oi opa sim nao ok certo claro perfeito combinado beleza show valeu otimo pronto confirmado confirmada confirmo ' +
    'amanha hoje ontem agora lembrando lembrete lembramos aviso atencao importante desculpe desculpa infelizmente pois entao ainda ja so ' +
    'gente pessoal eu voce vc nos para pra por sobre vim vou vamos foi fui tenho tem temos meu minha meus minhas nosso nossa ' +
    'mae filha filho esposa marido mulher irma irmao pai avo neta neto sobrinha sobrinho amiga amigo secretaria recepcao atendente paciente ' +
    'clinica unidade sofia doutor doutora dra dr dona sr sra senhor senhora especialista hernia coluna digital fisioterapia fisioterapeuta ' +
    'consulta sessao horario retorno avaliacao agendamento atendimento sabado domingo segunda terca quarta quinta sexta ' +
    'janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro favor mensagem telefone numero ' +
    'a o as os um uma de da do das dos e na no em com se ao'
  ).split(/\s+/),
);
const CONECTORES = new Set(['da', 'de', 'do', 'das', 'dos', 'e', 'del']);

function chaveDaPalavra(w: string): string {
  return semAcento(w).toLowerCase().replace(/[^a-z]/g, '');
}
function ehNomeProvavel(w: string): boolean {
  const k = chaveDaPalavra(w);
  return k.length >= 2 && !NAO_E_NOME.has(k) && !/^(segunda|terca|quarta|quinta|sexta)(feira)?$/.test(k);
}
function comecaMaiuscula(w: string): boolean {
  return /^\p{Lu}/u.test(w);
}

/**
 * Gatilhos depois dos quais vem um nome: saudação, «aqui é a», «meu nome é», «sou», «falo com», parentesco («filha da», «mãe do») e título (dona, Dr., Dra.).
 * `minuscula`: aceita o nome em minúsculas («Oi, maria!»). Em «sou» e parentesco exige maiúscula, para «sou de longe» e «filha da clínica» não virarem nome.
 */
const GATILHOS: ReadonlyArray<{ re: string; minuscula: boolean }> = [
  { re: 'ol[aá]|oi|opa|bom dia|boa tarde|boa noite|prezad[oa]s?|querid[oa]s?|caro|cara', minuscula: true },
  { re: 'aqui (?:[eé]|eh|quem fala [eé])(?: (?:a|o))?|meu nome [eé](?: (?:a|o))?|me chamo|(?:eu )?falo com(?: (?:a|o))?|fala com(?: (?:a|o))?', minuscula: true },
  { re: 'sou(?: (?:a|o))?', minuscula: false },
  { re: '(?:filh[ao]|m[aã]e|esposa|marido|mulher|neta|neto|sobrinh[ao]|irm[aã]o?|pai|av[oó]|amig[ao]|cunhad[ao]|nora|genro)s? d[aeo]s?', minuscula: false },
  { re: 'dona|senhora?|sra?\\.?|dra?\\.?|doutora?', minuscula: true },
];
const GATILHO_RE = new RegExp(
  GATILHOS.map((g, i) => `(?<![\\p{L}\\p{N}])(?<g${i}>${g.re})(?![\\p{L}\\p{N}])`).join('|'),
  'giu',
);

/** Lê um nome (até 5 palavras, com «da/de/do» no meio) a partir de `de`; devolve o tamanho em caracteres, ou 0 se não achar nome. */
function tamanhoDoNome(texto: string, de: number, minuscula: boolean): number {
  const re = /[\p{L}][\p{L}'’-]*/uy;
  let pos = de;
  let fimDoNome = de;
  let palavras = 0;
  const prefixo = /^[\s,!:*_"'(–-]*/u.exec(texto.slice(de))?.[0] ?? '';
  // depois da saudação só pode haver espaço, vírgula, «!» e marcas de negrito: nada de quebra de frase
  if (/[.?\n]/.test(prefixo)) return 0;
  pos = de + prefixo.length;
  let primeiraMinuscula = false;
  for (;;) {
    re.lastIndex = pos;
    const m = re.exec(texto);
    if (!m) break;
    const w = m[0];
    const conector = CONECTORES.has(w.toLowerCase());
    if (palavras === 0) {
      if (conector || !ehNomeProvavel(w)) return 0;
      if (!comecaMaiuscula(w)) {
        if (!minuscula) return 0;
        primeiraMinuscula = true;
      }
    } else if (conector) {
      // «da» só entra se vier outro nome logo depois
      re.lastIndex = pos + w.length;
      const sep = /^[ \t]+/.exec(texto.slice(pos + w.length))?.[0] ?? '';
      re.lastIndex = pos + w.length + sep.length;
      const prox = sep ? re.exec(texto) : null;
      if (!prox || !ehNomeProvavel(prox[0]) || (!primeiraMinuscula && !comecaMaiuscula(prox[0]))) break;
    } else if (!ehNomeProvavel(w) || (!comecaMaiuscula(w) && !primeiraMinuscula) || palavras >= 5) {
      break;
    }
    palavras += 1;
    fimDoNome = pos + w.length;
    const sep = /^[ \t]+/.exec(texto.slice(fimDoNome))?.[0] ?? '';
    if (!sep) break;
    pos = fimDoNome + sep.length;
    // nome em minúsculas: no máximo 3 palavras (não varre a frase inteira)
    if (primeiraMinuscula && palavras >= 3) break;
  }
  return palavras === 0 ? 0 : fimDoNome - de - prefixo.length === 0 ? 0 : fimDoNome - (de + prefixo.length);
}

function mascararNomesPorGatilho(texto: string): string {
  let saida = '';
  let pos = 0;
  for (const m of texto.matchAll(GATILHO_RE)) {
    const ini = m.index ?? 0;
    const fimDoGatilho = ini + m[0].length;
    if (ini < pos) continue;
    const idx = GATILHOS.findIndex((_, i) => m.groups?.[`g${i}`] !== undefined);
    const prefixo = /^[\s,!:*_"'(–-]*/u.exec(texto.slice(fimDoGatilho))?.[0] ?? '';
    const n = tamanhoDoNome(texto, fimDoGatilho, GATILHOS[idx]?.minuscula ?? false);
    if (n === 0) continue;
    const inicioDoNome = fimDoGatilho + prefixo.length;
    saida += texto.slice(pos, inicioDoNome) + '<nome>';
    pos = inicioDoNome + n;
  }
  return saida + texto.slice(pos);
}

/** «Maria, sua consulta…» / «Maria Fernanda! Seu retorno…»: nome com maiúscula que abre a frase e vem seguido de vírgula ou «!». */
function mascararNomeQueAbreAFrase(texto: string): string {
  const re = /(^|[.!?]["')\]*_]*\s+|\n\s*)([*_]*)(\p{Lu}[\p{L}'’-]*(?:[ \t]+(?:d[aeo]s?[ \t]+)?\p{Lu}[\p{L}'’-]*){0,3})(?=[*_]*\s*[,!])/gu;
  return texto.replace(re, (todo, ini: string, marca: string, nome: string) => {
    const palavras = nome.split(/\s+/).filter((w) => !CONECTORES.has(w.toLowerCase()));
    if (palavras.some((w) => !ehNomeProvavel(w))) return todo;
    return `${ini}${marca}<nome>`;
  });
}

/** «Entendi, Fulana!» / «Obrigada, Fulana de Tal.»: interjeição ou despedida, vírgula e um nome com maiúscula. */
function mascararNomeDepoisDeInterjeicao(texto: string): string {
  const re = /(?<![\p{L}])(entendi|entendido|entendo|compreendo|perfeito|certo|claro|combinado|[óo]timo|excelente|obrigad[oa]|imagina|beleza|show|ok|sim|n[aã]o|pois|tranquil[oa]|lamento|sinto muito|desculpa|desculpe|parab[eé]ns|pronto|tudo bem|que bom|com certeza|por favor|at[eé] logo|at[eé] amanh[aã]|abra[cç]os?|tchau|bom saber|ah|opa)(\s*[,!]\s*)(\p{Lu}[\p{L}'’-]*(?:[ \t]+(?:d[aeo]s?[ \t]+)?\p{Lu}[\p{L}'’-]*){0,3})(?=[\s*_]*(?:[!?.,;:—–-]|$))/giu;
  return texto.replace(re, (todo, pal: string, sep: string, nome: string) => {
    const palavras = nome.split(/\s+/).filter((w) => !CONECTORES.has(w.toLowerCase()));
    if (palavras.some((w) => !ehNomeProvavel(w) || !comecaMaiuscula(w))) return todo;
    return `${pal}${sep}<nome>`;
  });
}

/**
 * Mascara o que identifica gente num texto de conversa: telefone/dígitos longos, e-mail, link e NOME (depois de saudação, «aqui é a», «meu nome é»,
 * parentesco, título, e o nome que abre a frase antes de vírgula). Cobre sobrenome, maiúsculas, minúsculas e negrito do WhatsApp.
 *
 * NÃO É ANONIMIZAÇÃO GARANTIDA. Nome no meio da frase sem gatilho («falei com a Maria ontem») escapa. Por isso o retorno é «mascarado» e quem
 * confirma o sinal lê o resultado ANTES de levá-lo ao repositório (o repositório é público). Nunca grava arquivo.
 */
export function mascararDados(texto: string): string {
  const base = String(texto ?? '')
    .replace(/https?:\/\/\S+|\bwa\.me\/\S+|\bwww\.\S+/gi, '<link>')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>')
    // telefone: 8+ dígitos com separadores, MENOS data (2026-12-08, 08/12/2026): a data errada é justamente o que o caso de teste precisa mostrar
    .replace(/\+?\d[\d\s().-]{6,}\d/g, (m) => {
      const t = m.trim();
      const data = /^\d{4}-\d{2}-\d{2}/.exec(t) ?? /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/.exec(t);
      if (data) {
        // a data fica; o que vier COLADO depois dela («2026-12-08 11999998888») ainda pode ser telefone
        const resto = t.slice(data[0].length);
        return resto.replace(/\D/g, '').length >= 8 ? `${data[0]} <numero>` : m;
      }
      return m.replace(/\D/g, '').length >= 8 ? '<numero>' : m;
    });
  return mascararNomeQueAbreAFrase(mascararNomeDepoisDeInterjeicao(mascararNomesPorGatilho(base)));
}
/** Nome antigo, mantido para quem já importa; faz o mesmo que `mascararDados` (e continua SEM garantia de anonimato). */
export const anonimizar = mascararDados;

export interface CasoDeTeste {
  /** a regra da régua (ou `sofia`/`robo`) que gerou a mensagem errada */
  regra: string;
  mensagemAutomatica: string;
  respostaDoPaciente: string;
  categorias: CategoriaDoSinal[];
  /** o que o teste do portão deve provar: nunca mais sair assim */
  esperado: 'nao-repetir-este-erro';
}

export function casoDeTeste(s: { regra: string | null; automaticaPapel: string; textoAutomatico: string; textoResposta: string; categorias: readonly string[] }): CasoDeTeste {
  const validas = s.categorias.filter((c): c is CategoriaDoSinal => (CATEGORIAS_DO_SINAL as readonly string[]).includes(c));
  return {
    regra: s.regra ?? s.automaticaPapel,
    mensagemAutomatica: mascararDados(s.textoAutomatico),
    respostaDoPaciente: mascararDados(s.textoResposta),
    categorias: validas,
    esperado: 'nao-repetir-este-erro',
  };
}
