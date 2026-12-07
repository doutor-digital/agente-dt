import type { BaseMessage } from '@langchain/core/messages';

import { textoDeConteudo } from './historico.js';

/**
 * Anonimização do que sai do `voltar-no-tempo` (relatório e caso dourado). Melhor esforço, em CÓDIGO (nenhuma IA lê a fala do paciente aqui):
 * telefone, CPF, e-mail, CEP, datas com ano, documento com rótulo (RG, CNH, SUS…), endereço no padrão «Rua X, 123», números longos
 * e os NOMES que a própria conversa revelou. NÃO pega tudo (ver a lista no LEIAME) — por isso o caso dourado nunca vai para o repositório
 * (que é PÚBLICO) e `achadosDeDadoPessoal` confere o resultado com um detector independente antes de gravar.
 */

const CAMPOS_DE_NOME = new Set(['nome', 'name', 'nomecompleto', 'nome_completo', 'nomepaciente', 'nome_paciente', 'paciente', 'responsavel']);
/** Palavras que não são nome nem depois de «meu nome é» (nem verbos que abrem frase: «Moro aqui»). */
const NAO_E_NOME = new Set([
  'de', 'da', 'do', 'dos', 'das', 'e', 'a', 'o', 'um', 'uma', 'com', 'para', 'por', 'em', 'na', 'no', 'que', 'quero', 'preciso', 'gostaria', 'queria', 'sou', 'estou',
  'tenho', 'vou', 'moro', 'fico', 'cheguei', 'pago', 'venho', 'trabalho', 'moramos', 'estamos', 'estava', 'fui', 'ando', 'ligo', 'ligando', 'falando', 'escrevendo',
]);
/** Palavra com inicial maiúscula que NÃO é nome de pessoa («Perfeito, Quarta-feira às 14h», abertura de frase). Comparada sem acento e sem caixa. */
const MAIUSCULA_QUE_NAO_E_NOME = new Set([
  'domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'amanha', 'hoje', 'ontem', 'janeiro', 'fevereiro', 'marco', 'abril', 'maio',
  'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro', 'pix', 'doutor', 'doutora', 'dr', 'dra', 'hernia', 'clinica', 'sofia',
  'obrigada', 'obrigado', 'certo', 'perfeito', 'combinado', 'pronto', 'beleza', 'claro', 'otimo', 'show', 'tudo', 'bem', 'bom', 'boa', 'dia', 'tarde', 'noite',
  'whatsapp', 'kommo', 'brasil', 'ok', 'oi', 'ola', 'ei', 'sim', 'nao', 'entendi', 'entao', 'olha', 'veja', 'desculpe', 'desculpa', 'infelizmente', 'lamento',
  'lembrando', 'atualmente', 'aqui', 'pois', 'vamos', 'posso', 'podemos', 'temos', 'nesse', 'nessa', 'neste', 'nesta', 'sobre', 'quanto', 'porem', 'mas', 'ja',
  'agora', 'assim', 'importante', 'atencao', 'lembre', 'fique', 'pode', 'tambem', 'ainda', 'excelente', 'maravilha', 'legal', 'tranquilo', 'tranquila', 'enfim',
  'resumindo', 'antes', 'depois', 'ate', 'se', 'eu', 'voce', 'qual', 'como', 'quando', 'onde', 'por', 'para', 'prazer', 'imagina',
]);
const SAUDACOES = new Set(['oi', 'ola', 'ei', 'bom', 'boa', 'dia', 'tarde', 'noite']);
const semAcento = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** «Oi Maria» → «Maria»: a saudação que veio colada ao nome não é parte dele. */
const semSaudacaoNoInicio = (candidato: string) => {
  const p = candidato.split(/\s+/);
  while (p.length > 1 && SAUDACOES.has(semAcento(p[0]))) p.shift();
  return p.join(' ');
};
/** Todas as palavras do candidato são nome possível? Uma só palavra comum (dia da semana, «Pix»…) descarta o candidato inteiro. */
const ehNomeDePessoa = (candidato: string) =>
  candidato
    .split(/[\s-]+/)
    .filter((p) => p && !NAO_E_NOME.has(p.toLowerCase()))
    .every((p) => !MAIUSCULA_QUE_NAO_E_NOME.has(semAcento(p)));

/** O bloco `<conversa_oficial>` que o webhook prega na fala do paciente (cópia de `semBlocoOficial` em lib/conversa-oficial.ts, que exige o ambiente). */
const semBlocoOficial = (texto: string) => texto.replace(/<conversa_oficial>[\s\S]*?<\/conversa_oficial>\s*/g, '').trim() || texto;

const escapar = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const VARIANTES: Record<string, string> = { a: 'aáàâãä', e: 'eéèêë', i: 'iíìîï', o: 'oóòôõö', u: 'uúùûü', c: 'cç', n: 'nñ' };
/** O nome como padrão que ignora caixa E acento: «João» casa «Joao», «JOÃO» e «joão». */
const padraoDoNome = (n: string) => [...n.normalize('NFD').replace(/\p{M}/gu, '')].map((c) => (VARIANTES[c.toLowerCase()] ? `[${VARIANTES[c.toLowerCase()]}]` : escapar(c))).join('');
const casaNome = (n: string) => new RegExp(`(?<![\\p{L}])${padraoDoNome(n)}(?![\\p{L}])`, 'giu');
const chaveDe = (x: string) => x.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function juntar(nomes: Iterable<string>): string[] {
  const set = new Set<string>();
  for (const bruto of nomes) {
    for (const parte of bruto.split(/\s+/)) {
      const p = parte.replace(/[^\p{L}'-]/gu, '');
      if (p.length >= 3 && !NAO_E_NOME.has(p.toLowerCase())) set.add(p);
    }
  }
  return [...set];
}

/** `oi` → `[oO][iI]`: a saudação ignora a caixa SEM ligar a flag `i` (com ela `\p{Lu}` aceita minúscula e o nome vira qualquer palavra). */
const ci = (s: string) => [...s].map((c) => (/\p{L}/u.test(c) ? `[${c.toLowerCase()}${c.toUpperCase()}]` : c)).join('');
const PALAVRA = String.raw`\p{Lu}[\p{L}'-]+`;
const NOME = String.raw`${PALAVRA}(?:\s+(?:d[aeo]s?\s+)?${PALAVRA}){0,3}`;
const INICIO_DE_FRASE = String.raw`(?:^|[.!?\n])\s*`;
const SAUDACAO = ['oi', 'olá', 'ola', 'ei', 'bom dia', 'boa tarde', 'boa noite', 'prazer', 'obrigada', 'obrigado'].map(ci).join('|');

/** Saudação/interjeição que costuma vir antes do nome na fala da Sofia («Oi, Maria!», «Que bom, Maria de Lurdes!»). */
const ANTES_DO_NOME = /(?:^|\s)(?:oi|olá|ola|prazer|que bom|claro|perfeito|certo|entendi|ótimo|otimo|show|até logo|ate logo|até mais|ate mais|imagina|tudo bem|por nada|combinado|pronto|beleza|obrigada|obrigado|bom dia|boa tarde|boa noite|ei)$/i;
/** «Perfeito, Maria!» — a ÚNICA forma em que as palavras do slug da unidade (cidade) são descartadas: ali «Araguaína» é lugar. */
const NOME_DEPOIS_DA_VIRGULA = new RegExp(String.raw`([\p{L}]+(?:\s+[\p{L}]+)?),\s+(${NOME})`, 'gu');
/** «Olá Maria,» «Oi Maria!» (sem vírgula depois da saudação). */
const SAUDACAO_E_NOME = new RegExp(String.raw`${INICIO_DE_FRASE}(?:${SAUDACAO})[,!]?\s+(${NOME})(?=\s*(?:[,!.?]|$))`, 'gu');
/** «Maria, tenho às 9h» — o nome no começo da frase, vírgula e continuação em minúscula. */
const NOME_NO_COMECO = new RegExp(String.raw`${INICIO_DE_FRASE}(${PALAVRA}(?:\s+(?:d[aeo]s?\s+)?${PALAVRA})?),\s+(?=\p{Ll})`, 'gu');
/** A Sofia pediu o nome? (a resposta curta que vem depois é o nome, em qualquer caixa) */
const PEDIU_O_NOME = /(?:qual|como)\b[^?.!]{0,40}\b(?:seu|sua|o|teu)\s+nome|\bseu nome\b[^?]*\?|nome completo|como (?:posso|devo|posso te|devo te) chamar|com quem (?:eu )?(?:falo|estou falando)/iu;
/** A resposta curta que é um PEDIDO, não um nome («quero marcar consulta»). */
const PEDIDO = /\b(?:quero|preciso|gostaria|queria|tenho|estou|vou|sou|marcar|agendar|consulta|hor[aá]rio|dor|dia)\b/iu;
const NAO_E_RESPOSTA_DE_NOME = new Set(['sim', 'nao', 'oi', 'ola', 'ok', 'obrigada', 'obrigado', 'bom', 'boa', 'dia', 'tarde', 'noite', 'tudo', 'bem', 'pode', 'claro', 'certo']);
/** A apresentação explícita («meu nome é», «me chamo»): o que vem depois, em qualquer caixa, até a 1ª palavra que não é nome (`cortarNoNome`). */
const MEU_NOME = new RegExp(
  String.raw`(?:[Mm][Ee][Uu] [Nn][Oo][Mm][Ee]\s*(?:(?:[Éé]|[Ee])\s+|[:–-]\s*)|\b[Nn][Oo][Mm][Ee](?:\s+[Cc][Oo][Mm][Pp][Ll][Ee][Tt][Oo])?\s*[:–-]\s*|[Mm][Ee] [Cc][Hh][Aa][Mm][Oo]\s+)(\p{L}[\p{L}'-]+(?:\s+\p{L}[\p{L}'-]+){0,4})`,
  'gu',
);
// «Aqui é Maria» / «aqui é a Maria» / «sou a joana»: sem artigo a inicial maiúscula é exigida («aqui é de Salto» não é nome); com artigo a palavra vale em qualquer caixa.
// «Aqui é Rio Verde» (sem artigo) VIRA nome: prefere-se esconder uma cidade a deixar passar a Maria
const AQUI_E = new RegExp(String.raw`[Aa]qui (?:é|e|eh)\s+(?:(?:a|o)\s+(\p{L}[\p{L}'-]+(?:\s+\p{L}[\p{L}'-]+){0,4})|(${NOME}))`, 'gu');
const SOU = new RegExp(String.raw`\b[Ss]ou\s+(?:(?:a|o)\s+(\p{L}[\p{L}'-]+(?:\s+\p{L}[\p{L}'-]+){0,4})|(${NOME}))`, 'gu');
/** «É a Maria, mãe do Pedro» (no começo da fala; o «É» acentuado, para não pegar «E a Maria?»). */
const E_A = new RegExp(String.raw`${INICIO_DE_FRASE}[Éé]\s+(?:a|o)\s+(${NOME})`, 'gu');
/** O nome do parente: «mãe do Pedro», «meu filho Pedro», «esposa Maria». */
const PARENTE = new RegExp(
  String.raw`(?:${['mãe', 'mae', 'pai', 'filho', 'filha', 'esposa', 'marido', 'irmão', 'irmao', 'irmã', 'irma', 'avó', 'avô', 'neto', 'neta', 'sobrinho', 'sobrinha', 'tia', 'tio', 'namorado', 'namorada', 'prima', 'primo', 'genro', 'nora', 'cunhado', 'cunhada', 'sogro', 'sogra'].map(ci).join('|')})\s+(?:d[aeo]s?\s+)?(${NOME})`,
  'gu',
);
/** «Maria aqui, dor na lombar» */
const NOME_AQUI = new RegExp(String.raw`(?:${INICIO_DE_FRASE}|[,!]\s+)(${NOME})\s+aqui\b`, 'gu');

/** Depois de «meu nome é», o nome vai até a 1ª palavra que não é nome (verbo, saudação, palavra comum); partícula («de», «da») só vale se o nome continua. */
function cortarNoNome(candidato: string, comum: (p: string) => boolean): string {
  const tokens = candidato.split(/\s+/);
  const ficam = [tokens[0]];
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i];
    if (/^d[aeo]s?$/i.test(t)) {
      const prox = tokens[i + 1];
      if (prox && !NAO_E_NOME.has(prox.toLowerCase()) && !MAIUSCULA_QUE_NAO_E_NOME.has(semAcento(prox)) && !comum(prox)) continue;
      break;
    }
    if (NAO_E_NOME.has(t.toLowerCase()) || MAIUSCULA_QUE_NAO_E_NOME.has(semAcento(t)) || SAUDACOES.has(semAcento(t)) || comum(t)) break;
    ficam.push(t);
  }
  return ficam.join(' ');
}

/**
 * Os nomes que a conversa mostrou: argumentos `nome` das ferramentas; do paciente, «meu nome é/:», «me chamo», «aqui é», «sou a», «Maria aqui» e a resposta
 * curta ao «qual o seu nome?»; da Sofia, o vocativo («Oi, Maria!», «Olá Maria,», «Maria, tenho às 9h»).
 * `slugDaUnidade`: as palavras do slug (cidade) — descartadas SÓ do padrão «Perfeito, X»; em qualquer outro padrão (ferramenta de cadastro, «meu nome é»…)
 * a paciente Olímpia da unidade Olímpia continua sendo nome.
 */
export function nomesDaConversa(mensagens: BaseMessage[], slugDaUnidade: readonly string[] = []): string[] {
  const slug = new Set(slugDaUnidade.map(chaveDe));
  const achados: string[] = [];
  const varrer = (v: unknown) => {
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (typeof x === 'string' && CAMPOS_DE_NOME.has(k.toLowerCase())) achados.push(x);
      else if (x && typeof x === 'object') varrer(x);
    }
  };
  // palavras que a Sofia escreve em MINÚSCULA são palavra comum («nesse», «consulta»), não nome: filtro para as frases que abrem com maiúscula sem ser nome
  const comuns = new Set<string>();
  for (const m of mensagens) if (m.getType() === 'ai') for (const p of textoDeConteudo(m.content).match(/\p{Ll}[\p{L}'-]+/gu) ?? []) comuns.add(p);
  const comum = (palavra: string) => comuns.has(palavra.toLowerCase());
  const aceitar = (candidato: string, filtrarComuns = false) => {
    const c = semSaudacaoNoInicio(candidato.trim());
    if (!ehNomeDePessoa(c)) return;
    achados.push(filtrarComuns ? c.split(/\s+/).filter((p) => !comum(p)).join(' ') : c);
  };

  let anterior = '';
  for (const m of mensagens) {
    const tipo = m.getType();
    const t = tipo === 'ai' || tipo === 'human' ? textoDeConteudo(m.content) : '';
    if (t) for (const x of semBlocoOficial(t).matchAll(PARENTE)) aceitar(x[1]);
    if (tipo === 'ai') {
      for (const c of (m as { tool_calls?: Array<{ args?: unknown }> }).tool_calls ?? []) varrer(c.args);
      for (const x of t.matchAll(NOME_DEPOIS_DA_VIRGULA)) {
        if (!ANTES_DO_NOME.test(x[1])) continue;
        const sem = x[2].split(/\s+/).filter((p) => !slug.has(chaveDe(p))).join(' ');
        if (sem) aceitar(sem);
      }
      for (const x of t.matchAll(SAUDACAO_E_NOME)) aceitar(x[1]);
      for (const x of t.matchAll(NOME_NO_COMECO)) aceitar(x[1], true);
    }
    if (tipo === 'human') {
      const fala = semBlocoOficial(t);
      for (const x of fala.matchAll(MEU_NOME)) aceitar(cortarNoNome(x[1], comum));
      for (const re of [AQUI_E, SOU]) for (const x of fala.matchAll(re)) aceitar(x[1] ? cortarNoNome(x[1], comum) : x[2], !!x[1]);
      for (const x of fala.matchAll(NOME_AQUI)) aceitar(x[1]);
      for (const x of fala.matchAll(E_A)) aceitar(x[1]);
      // resposta curta ao «qual o seu nome?» (em qualquer das últimas falas da Sofia desde a fala anterior do paciente): «maria silva», «Maria»
      const solto = fala.replace(/[.!,;]+$/u, '').trim();
      if (PEDIU_O_NOME.test(anterior) && !PEDIDO.test(solto) && /^[\p{L}'-]+(?:\s+[\p{L}'-]+){0,3}$/u.test(solto)) {
        const palavras = solto.split(/\s+/).filter((p) => !NAO_E_NOME.has(p.toLowerCase()) && !NAO_E_RESPOSTA_DE_NOME.has(semAcento(p)) && !comum(p));
        if (palavras.length) achados.push(palavras.join(' '));
      }
    }
    // «anterior» = TUDO o que a Sofia disse desde a última fala do paciente (a pergunta pode vir numa bolha e a seguinte ser outra)
    if (tipo === 'ai') anterior += `\n${t}`;
    else if (tipo === 'human') anterior = '';
  }
  return juntar(achados);
}

/** As palavras de via: as MESMAS no anonimizador e no detector (se uma só conhece «praça», o detector recusa o que o anonimizador não trocou). */
const VIA = String.raw`(?:[Rr]ua|[Aa]venida|[Aa]v\.?|[Tt]ravessa|[Aa]lameda|[Rr]odovia|[Ee]strada|[Pp]ra[çc]a)`;
/** O número não é endereço quando é hora: «às 10», «das 8h», «10 horas», «8:30». */
/** O número começa ali (nada de dígito antes) e não vem depois de «às», «até», «das»: hora, não endereço. */
const ANTES_DO_NUMERO = String.raw`(?<!\d)(?<!(?:^|\s)(?:às|as|até|ate|das)\s+)`;
const HORA_DEPOIS = String.raw`(?!\s*(?:h\b|hs?\b|horas?\b|:\d))`;
const COMPLEMENTO = String.raw`(?:,\s*(?:[Qq]d|[Qq]uadra|[Ll]t|[Ll]ote|[Cc]asa|[Aa]pto?|[Bb]loco|[Ss]ala)\.?\s*\w+)*`;
const ENDERECO_NUMERADO = new RegExp(String.raw`\b${VIA}\s+(?:[^,\n.;!?]{1,50}?,?\s*(?:n[ºo°.]*\s*)?)?${ANTES_DO_NUMERO}\d{1,5}\b${HORA_DEPOIS}${COMPLEMENTO}`, 'gu');

/** Cada padrão que `anonimizar` troca, na ORDEM em que roda (a data antes do telefone, o CPF antes do número longo). */
const SUBSTITUICOES: Array<[RegExp, string]> = [
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[EMAIL]'],
  // data com ano («12/03/1985», «12.03.85»): nascimento. Data sem ano («04/12») é consulta e fica
  // ISO com ano de nascimento («1980-03-15»); a ISO de consulta (2026-12-04) fica, é a data que a agenda deu
  [/\b(?:19\d{2}|200\d|201[0-4])-\d{1,2}-\d{1,2}\b/g, '[DATA]'],
  [/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/g, '[DATA]'],
  [/\b\d{1,2} de [a-zçãé]+ de \d{4}\b/giu, '[DATA]'],
  [/\b((?:nasci|nascid[oa]|nascimento)\b[^.!?\n]{0,25}?)\b(?:19|20)\d{2}\b/giu, '$1[DATA]'],
  // CPF com ponto, traço, espaço ou nada entre os grupos
  [/\b\d{3}[.\s]?\d{3}[.\s]?\d{3}[-.\s]?\d{2}\b/g, '[CPF]'],
  // cartão SUS (15 dígitos, em grupos 3-4-4-4) e documento com rótulo («RG 12.345.678-9», «CNH: 123456»)
  [/\b\d{3}[\s.]?\d{4}[\s.]?\d{4}[\s.]?\d{4}\b/g, '[DOCUMENTO]'],
  [/\b((?:rg|identidade|cnh|cns|cart[aã]o sus|cart[aã]o do sus|sus|t[ií]tulo de eleitor|passaporte|documento)\b\s*(?:n[ºo°.]*\s*)?[:-]?\s*)\d[\d.\-\sxX]{3,}[\dxX]/giu, '$1[DOCUMENTO]'],
  [/\b\d{2}\.?\d{3}-\d{3}\b/g, '[CEP]'],
  // «Rua das Flores, 123» / «Av. Brasil n° 45» / «Praça da Matriz, 45» / «Rua 7, Qd 12, Lt 5»
  [ENDERECO_NUMERADO, '[ENDERECO]'],
  // telefone com ou sem +55, DDD (com ou sem parênteses e zero), nono dígito e separador: «99999-8888», «9 9999-8888», «(063) 99999-8888», «3333-4444»
  [/(?<![\d/:.,])(?:\+?55[\s.-]?)?(?:\(?0?\d{2}\)?[\s.-]?)?(?:9[\s.-]?)?\d{4}[\s.-]?\d{4}(?!\d)/g, '[TELEFONE]'],
  [/(?<![\d/:.,])\d{7,}(?![\d/:])/g, '[NUMERO]'],
];

/** Troca telefone, CPF, e-mail, CEP, data com ano, documento, endereço, número longo e os nomes dados por marcadores. Pura. */
export function anonimizar(texto: string, nomes: readonly string[] = []): string {
  let t = texto;
  for (const [re, por] of SUBSTITUICOES) t = t.replace(re, por);
  for (const n of nomes) {
    if (n.length < 3) continue;
    t = t.replace(casaNome(n), '[NOME]');
  }
  return t;
}

/** O que é dado de identificação num objeto (args de ferramenta): anonimiza cada string, recursivo. */
export function anonimizarObjeto<T>(v: T, nomes: readonly string[]): T {
  if (typeof v === 'string') return anonimizar(v, nomes) as T;
  if (Array.isArray(v)) return v.map((x) => anonimizarObjeto(x, nomes)) as T;
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, anonimizarObjeto(x, nomes)])) as T;
  }
  return v;
}

/**
 * Um detector INDEPENDENTE e mais largo que `anonimizar`, para rodar sobre o que já foi anonimizado: o que ele acha é dado pessoal que escapou.
 * Devolve só o TIPO do achado (nunca o trecho — o trecho é o dado pessoal e não vai para log). Vazio = nada achado (não = nada existe: ver o LEIAME).
 */
export function achadosDeDadoPessoal(texto: string, nomes: readonly string[] = []): string[] {
  const achados: string[] = [];
  const quando = (tipo: string, re: RegExp) => {
    if (re.test(texto)) achados.push(tipo);
  };
  quando('e-mail', /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/);
  quando('7 ou mais dígitos seguidos (telefone, CPF, CEP, documento)', /\d(?:[\s.\-()]*\d){6,}/);
  quando('ano de nascimento', /\b(?:nasci|nascid[oa]|nascimento)\b[^.!?\n]{0,25}?\b(?:19|20)\d{2}\b/iu);
  quando('data com ano', /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b|\b(?:19\d{2}|200\d|201[0-4])-\d{1,2}-\d{1,2}\b|\b\d{1,2} de [a-zçãé]+ de \d{4}\b/iu);
  quando('endereço (rua/avenida + número)', new RegExp(String.raw`\b${VIA}\b[^\n.!?]{0,60}?${ANTES_DO_NUMERO}\d{1,5}\b${HORA_DEPOIS}`, 'iu'));
  for (const n of nomes) {
    if (n.length >= 3 && casaNome(n).test(texto)) {
      achados.push('nome da conversa');
      break;
    }
  }
  return achados;
}
