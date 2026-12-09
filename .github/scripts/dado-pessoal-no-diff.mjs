// Procura DADO PESSOAL nas linhas ADICIONADAS de um diff (o repositório é público). Não olha o que já estava lá, não olha linha removida.
//
// Uso:  node dado-pessoal-no-diff.mjs --base <rev> [--head <rev>]     (roda `git diff -U0 base head`)
//       git diff -U0 ... | node dado-pessoal-no-diff.mjs --stdin
// Modo (variável DADO_PESSOAL_MODO): ausente ou «aviso» → anotação amarela e saída 0; «barrar» → anotação vermelha e saída 1.
//
// O que acha:
//   cpf       CPF com dígito verificador VÁLIDO (com máscara, ou 11 dígitos soltos SE a linha tem a palavra «cpf»)
//   telefone  celular brasileiro (DDD + 9 + 8 dígitos): com máscara em qualquer formato, ou sem máscara com 55 na frente, ou 11 dígitos soltos
//             SE a linha fala de telefone/whatsapp. Descarta o «obviamente fictício» (dígitos repetidos, sequências, 99999-9999…)
//   email     endereço de domínio PESSOAL (gmail, hotmail, outlook, yahoo, icloud, uol, bol, terra, live, msn, proton…), menos nomes de exemplo
// Saídas permitidas:
//   - marcador `dado-ficticio` na linha (ou na linha logo acima): a linha inteira é ignorada;
//   - `.github/dado-pessoal-permitidos.txt`: valores permitidos (um por linha: `cpf|telefone|email  valor  # motivo`) e caminhos (`caminho  glob`).
// A saída MASCARA o valor (2 primeiros e 2 últimos dígitos; e-mail: 2 primeiras letras + domínio). O valor achado NUNCA é impresso.
//
// O QUE ISTO NÃO É: nome de pessoa não se detecta por expressão regular. Um paciente chamado «Maria da Silva» passa sem aviso; só revisão
// humana e o hábito de usar nome inventado pegam isso. Também não pega endereço, data de nascimento nem dado em imagem/PDF.
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const MARCADOR = 'dado-ficticio';
const ARQUIVOS_IGNORADOS = /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|\.github\/dado-pessoal-permitidos\.txt)$/;

// ---------- CPF ----------
export function cpfValido(digitos) {
  if (!/^\d{11}$/.test(digitos)) return false;
  if (/^(\d)\1{10}$/.test(digitos)) return false;
  const dv = (n) => {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += Number(digitos[i]) * (n + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(digitos[9]) && dv(10) === Number(digitos[10]);
}

// ---------- telefone ----------
const DDDS = new Set(
  '11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38 41 42 43 44 45 46 47 48 49 51 53 54 55 61 62 63 64 65 66 67 68 69 71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 91 92 93 94 95 96 97 98 99'.split(' '),
);

// o «obviamente fictício»: assinante (os 8 dígitos depois do 9) repetido, em sequência ou com cara de exemplo
export function assinanteFicticio(oito) {
  if (/^(\d)\1{7}$/.test(oito)) return true; // 99999999, 00000000
  if (/^(\d{4})\1$/.test(oito)) return true; // 12341234
  if (/^(\d{2})\1{3}$/.test(oito)) return true; // 12121212
  const crescente = '01234567890123456789';
  const decrescente = '98765432109876543210';
  for (let i = 0; i + 6 <= 8; i++) {
    const trecho = oito.slice(i, i + 6);
    if (crescente.includes(trecho) || decrescente.includes(trecho)) return true; // 123456, 987654
  }
  if (/(\d)\1(\d)\2(\d)\3/.test(oito)) return true; // 112233
  if (/(\d)\1{3}$/.test(oito) || /^(\d)\1{3}/.test(oito)) return true; // 0000, 1111, 9999 no começo ou no fim
  return false;
}

export function telefoneFicticio(ddd, oito) {
  return assinanteFicticio(oito);
}

const PALAVRA_DE_TELEFONE = /(tel(efone)?|fone|phone|whats?(app)?|zap|celular|cel\b|contato|n[uú]mero|remotejid|wa_id|@s\.whatsapp|@c\.us|msisdn)/i;
const PALAVRA_DE_CPF = /\bcpf\b/i;

// ---------- e-mail ----------
const DOMINIOS_PESSOAIS = [
  'gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.com.br', 'outlook.com', 'outlook.com.br', 'live.com', 'msn.com', 'yahoo.com',
  'yahoo.com.br', 'icloud.com', 'me.com', 'uol.com.br', 'bol.com.br', 'terra.com.br', 'ig.com.br', 'globo.com', 'globomail.com',
  'proton.me', 'protonmail.com', 'zoho.com', 'aol.com', 'gmx.com',
];
const EMAIL_RE = new RegExp(`(?<![\\w.+-])([\\w.+-]{1,64})@(${DOMINIOS_PESSOAIS.map((d) => d.replace(/\./g, '\\.')).join('|')})(?![\\w-])`, 'gi');
const EMAIL_DE_EXEMPLO = /^(exemplo?|example|teste?s?|test(e|s|er)?|fulano|ciclano|beltrano|usuario|user|nome|paciente|cliente|seu|sua|email|e-?mail|fake|ficticio|falso|foo|bar|baz|xxx+|abc|admin|contato|noreply|no-?reply|nao-?responda|sample|demo|dummy|qualquer|alguem|pessoa|joao\.?silva|maria\.?silva|nome\.?sobrenome|[a-z])$/i;

// ---------- máscara ----------
export function mascarar(tipo, valor) {
  if (tipo === 'email') {
    const [local, dominio] = valor.split('@');
    return `${local.slice(0, 2)}***@${dominio}`;
  }
  const d = valor.replace(/\D/g, '');
  if (d.length <= 4) return '*'.repeat(d.length);
  return `${d.slice(0, 2)}${'*'.repeat(d.length - 4)}${d.slice(-2)}`;
}

// ---------- achar nas linhas ----------
const CPF_COM_MASCARA = /(?<![\d.\-/])(\d{3})\.(\d{3})\.(\d{3})-(\d{2})(?![\d])/g;
const ONZE_DIGITOS = /(?<![\d.\-/+])(\d{11})(?![\d])/g;
// 55? DDD 9 8dígitos com máscara opcional entre os blocos. Três blocos: (DDD) 9XXXX-XXXX · DDD 9XXXX-XXXX · +55 ... · 9 XXXX-XXXX
const TEL_MASCARA = /(?<![\d\w])(?:\+?55[\s.-]?)?\(?(\d{2})\)?[\s.-]?(9)[\s.-]?(\d{4})[\s.-]?(\d{4})(?![\d])/g;

export function acharNaLinha(texto) {
  const achados = [];
  const visto = new Set();
  const somar = (tipo, valor, bruto) => {
    const chave = `${tipo}:${valor}`;
    if (visto.has(chave)) return;
    visto.add(chave);
    achados.push({ tipo, valor, mascarado: mascarar(tipo, bruto ?? valor) });
  };

  for (const m of texto.matchAll(CPF_COM_MASCARA)) {
    const d = m[1] + m[2] + m[3] + m[4];
    if (cpfValido(d)) somar('cpf', d);
  }
  if (PALAVRA_DE_CPF.test(texto)) {
    for (const m of texto.matchAll(ONZE_DIGITOS)) if (cpfValido(m[1])) somar('cpf', m[1]);
  }

  const falaDeTelefone = PALAVRA_DE_TELEFONE.test(texto);
  for (const m of texto.matchAll(TEL_MASCARA)) {
    const [inteiro, ddd, nove, bloco1, bloco2] = m;
    if (!DDDS.has(ddd)) continue;
    const temMascara = /[\s().+-]/.test(inteiro);
    const temCodigoPais = /^\+?55/.test(inteiro) && inteiro.replace(/\D/g, '').length >= 13;
    // 11 dígitos nus (DDD + 9 + 8 dígitos, sem máscara) só contam se a linha fala de telefone; com máscara ou com o 55 na frente, sempre
    if (!temMascara && !temCodigoPais && !falaDeTelefone) continue;
    const oito = bloco1 + bloco2;
    if (telefoneFicticio(ddd, oito)) continue;
    // CPF válido com 11 dígitos nus que por azar parece celular: deixa para o detector de CPF
    const digitos = ddd + nove + oito;
    if (!temMascara && PALAVRA_DE_CPF.test(texto) && cpfValido(digitos)) continue;
    somar('telefone', digitos);
  }

  for (const m of texto.matchAll(EMAIL_RE)) {
    const local = m[1];
    if (EMAIL_DE_EXEMPLO.test(local)) continue;
    somar('email', `${local}@${m[2]}`.toLowerCase());
  }
  return achados;
}

// ---------- lista de permitidos ----------
export function lerPermitidos(texto) {
  const valores = new Set();
  const caminhos = [];
  for (const crua of texto.split('\n')) {
    const linha = crua.replace(/#.*/, '').trim();
    if (!linha) continue;
    const [primeiro, ...resto] = linha.split(/\s+/);
    if (['cpf', 'telefone', 'email'].includes(primeiro) && resto[0]) {
      valores.add(`${primeiro}:${primeiro === 'email' ? resto[0].toLowerCase() : resto[0].replace(/\D/g, '')}`);
    } else if (primeiro === 'caminho' && resto[0]) {
      caminhos.push(globParaRegex(resto[0]));
    }
  }
  return { valores, caminhos };
}

function globParaRegex(glob) {
  const re = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\u0000/g, '.*');
  return new RegExp(`^${re}$`);
}

// ---------- ler o diff ----------
export function linhasAdicionadas(diff) {
  const saida = [];
  let arquivo = null;
  let linha = 0;
  for (const l of diff.split('\n')) {
    if (l.startsWith('+++ ')) {
      arquivo = l === '+++ /dev/null' ? null : l.replace(/^\+\+\+ (b\/)?/, '').replace(/^"|"$/g, '');
      continue;
    }
    if (l.startsWith('--- ') || l.startsWith('diff ') || l.startsWith('index ')) continue;
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) {
      linha = Number(h[1]);
      continue;
    }
    if (arquivo && l.startsWith('+')) {
      saida.push({ arquivo, linha, texto: l.slice(1) });
      linha += 1;
    }
  }
  return saida;
}

export function analisar(diff, permitidos = { valores: new Set(), caminhos: [] }) {
  const achados = [];
  let anterior = { arquivo: null, texto: '' };
  for (const l of linhasAdicionadas(diff)) {
    const linhaAcimaMarcada = anterior.arquivo === l.arquivo && anterior.texto.includes(MARCADOR);
    anterior = l;
    if (ARQUIVOS_IGNORADOS.test(l.arquivo)) continue;
    if (permitidos.caminhos.some((r) => r.test(l.arquivo))) continue;
    if (l.texto.includes(MARCADOR) || linhaAcimaMarcada) continue;
    if (l.texto.length > 20000) continue; // minificado/base64: o ruído seria só falso positivo
    for (const a of acharNaLinha(l.texto)) {
      if (permitidos.valores.has(`${a.tipo}:${a.valor}`)) continue;
      achados.push({ arquivo: l.arquivo, linha: l.linha, tipo: a.tipo, mascarado: a.mascarado });
    }
  }
  return achados;
}

// ---------- principal ----------
function argumento(nome) {
  const i = process.argv.indexOf(nome);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function principal() {
  const modo = (process.env.DADO_PESSOAL_MODO || 'aviso').trim().toLowerCase() === 'barrar' ? 'barrar' : 'aviso';
  let diff;
  if (process.argv.includes('--stdin')) {
    diff = readFileSync(0, 'utf8');
  } else {
    const base = argumento('--base');
    const head = argumento('--head') || 'HEAD';
    if (!base) {
      console.error('Uso: --base <rev> [--head <rev>] ou --stdin');
      process.exit(2);
    }
    diff = execFileSync('git', ['-c', 'core.quotepath=false', 'diff', '-U0', '--no-color', '--no-ext-diff', '--diff-filter=AMR', base, head], {
      encoding: 'utf8',
      maxBuffer: 512 * 1024 * 1024,
    });
  }
  const aqui = dirname(fileURLToPath(import.meta.url));
  const arquivoPermitidos = join(aqui, '..', 'dado-pessoal-permitidos.txt');
  const permitidos = existsSync(arquivoPermitidos) ? lerPermitidos(readFileSync(arquivoPermitidos, 'utf8')) : { valores: new Set(), caminhos: [] };
  const achados = analisar(diff, permitidos);

  const nivel = modo === 'barrar' ? 'error' : 'warning';
  for (const a of achados) {
    console.log(`::${nivel} file=${a.arquivo},line=${a.linha},title=Dado pessoal no diff::${a.tipo} ${a.mascarado} (se for inventado, ponha o marcador ${MARCADOR} na linha)`);
  }
  const resumo = [
    '## Dado pessoal no diff',
    '',
    `Modo: **${modo}** (variável \`DADO_PESSOAL_MODO\`). Só as linhas ADICIONADAS são lidas; o valor nunca é impresso.`,
    '',
    achados.length ? '| arquivo:linha | tipo | valor mascarado |\n|---|---|---|' : 'Nada encontrado.',
    ...achados.map((a) => `| \`${a.arquivo}:${a.linha}\` | ${a.tipo} | \`${a.mascarado}\` |`),
    '',
    `Limite: nome de pessoa não se detecta por expressão regular; revisão humana continua necessária.`,
  ].join('\n');
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, resumo + '\n');
  else console.log(resumo);
  console.log(`${achados.length} achado(s), modo ${modo}.`);
  if (achados.length && modo === 'barrar') process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) principal();
