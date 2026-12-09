// Higiene do PR: três conferências sobre o que o PR mexeu, sem rodar nada do código.
//   (a) mudança de comportamento do agente SEM teste;
//   (b) arquivo que não devia entrar no repositório (público);
//   (c) migração do banco que o deploy start-first não aguenta.
//
// Uso:  node higiene-do-pr.mjs --base <rev> [--head <rev>]
// Variáveis: HIGIENE_MODO (ausente/«aviso» = anotação amarela, saída 0; «barrar» = falha), PR_LABELS (JSON com os nomes das etiquetas do PR).
// Saída de emergência do item (a): etiqueta `sem-teste-justificado` no PR.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// ---------- (a) o que conta como «mudança de comportamento» ----------
export const COMPORTAMENTO = [
  { re: /^backend\/src\/agent\/(?!.*\.test\.).*\.ts$/, rotulo: 'backend/src/agent/**' },
  { re: /^backend\/src\/agent\/prompt-composer\.ts$/, rotulo: 'compositor de prompt' },
  { re: /^backend\/src\/agent\/graph\.ts$/, rotulo: 'graph.ts' },
  { re: /^backend\/src\/controllers\/(?!.*\.test\.)[^/]*webhook[^/]*\.ts$/, rotulo: 'controller de webhook' },
];
export const ETIQUETA_SEM_TESTE = 'sem-teste-justificado';
const ehTeste = (c) => /\.test\.[cm]?[jt]sx?$/.test(c) || /^backend\/src\/eval\//.test(c);

export function mudancaSemTeste(arquivos, etiquetas = []) {
  if (etiquetas.includes(ETIQUETA_SEM_TESTE)) return [];
  const mexeuEmTeste = arquivos.some((a) => ehTeste(a.caminho));
  if (mexeuEmTeste) return [];
  const afetados = arquivos.filter((a) => COMPORTAMENTO.some((c) => c.re.test(a.caminho)) && !ehTeste(a.caminho));
  return afetados.map((a) => ({
    tipo: 'sem-teste',
    arquivo: a.caminho,
    linha: 1,
    texto: `mexe em comportamento do agente (${COMPORTAMENTO.find((c) => c.re.test(a.caminho)).rotulo}) e o PR não toca em nenhum *.test.ts nem em backend/src/eval/**. Regra do dono: nenhuma mudança de prompt, modelo ou fluxo vai a produção sem teste de regressão. Se não cabe teste, ponha a etiqueta ${ETIQUETA_SEM_TESTE} e diga o porquê no PR.`,
  }));
}

// ---------- (b) arquivo que não devia entrar ----------
export const LIMITE_BYTES = 1024 * 1024;
export function arquivoProibido(caminho, bytes = 0) {
  const nome = caminho.split('/').pop();
  const partes = caminho.split('/');
  if (/\.bak/i.test(nome)) return 'cópia de segurança (.bak) esquecida';
  if (/^\.env(\..*)?$/.test(nome) && nome !== '.env.example') return 'arquivo .env (pode ter segredo; só .env.example entra)';
  if (/\.(pem|p12|pfx|key)$/i.test(nome)) return 'chave ou certificado (.pem/.p12/.pfx/.key)';
  if (partes.includes('scratchpad')) return 'pasta scratchpad/ (rascunho de trabalho)';
  if (partes.includes('graphify-out')) return 'pasta graphify-out/ (saída de ferramenta local)';
  if (bytes > LIMITE_BYTES) return `arquivo de ${(bytes / 1024 / 1024).toFixed(1)} MB (limite 1 MB; o repositório é público e o histórico não encolhe)`;
  return null;
}

// ---------- (c) migração perigosa ----------
const PERIGOS_SQL = [
  [/\bDROP\s+TABLE\b/i, 'DROP TABLE'],
  [/\bDROP\s+COLUMN\b/i, 'DROP COLUMN'],
  [/\bALTER\s+COLUMN\b[^;]*\b(SET\s+DATA\s+)?TYPE\b/i, 'mudança de tipo de coluna'],
  [/\bSET\s+NOT\s+NULL\b/i, 'SET NOT NULL'],
  [/\bTRUNCATE\b/i, 'TRUNCATE'],
  [/\bDELETE\s+FROM\b/i, 'DELETE FROM'],
];
export const PORQUE_MIGRACAO =
  'o deploy é start-first com 1 réplica: a versão velha do código roda alguns segundos contra o banco JÁ migrado. Faça em duas fases (primeiro acrescente/aceite os dois formatos, num deploy; só depois remova, em outro).';

export function migracaoPerigosa(linhasAdicionadas) {
  const achados = [];
  for (const l of linhasAdicionadas) {
    if (!/^backend\/prisma\/migrations\/.+\.sql$/.test(l.arquivo)) continue;
    if (/^\s*--/.test(l.texto)) continue; // comentário SQL
    for (const [re, nome] of PERIGOS_SQL) {
      if (re.test(l.texto)) achados.push({ tipo: 'migracao', arquivo: l.arquivo, linha: l.linha, texto: `${nome} em migração: ${PORQUE_MIGRACAO}` });
    }
  }
  return achados;
}

// campos de cada model do schema.prisma: {Model: {campo: 'Tipo?'}}
export function camposDoSchema(texto) {
  const modelos = {};
  let atual = null;
  for (const l of texto.split('\n')) {
    const abre = /^\s*model\s+(\w+)\s*\{/.exec(l);
    if (abre) {
      atual = abre[1];
      modelos[atual] = {};
      continue;
    }
    if (atual && /^\s*\}/.test(l)) {
      atual = null;
      continue;
    }
    if (!atual) continue;
    const campo = /^\s*(\w+)\s+([\w]+(?:\[\])?\??)(\s|$)/.exec(l);
    if (campo && !l.trim().startsWith('//') && !l.trim().startsWith('@@')) modelos[atual][campo[1]] = campo[2];
  }
  // campo de relação (o tipo é outro model) não é coluna: sai da conta
  for (const campos of Object.values(modelos)) {
    for (const [nome, tipo] of Object.entries(campos)) if (modelos[tipo.replace(/\[\]|\?/g, '')]) delete campos[nome];
  }
  return modelos;
}

export function schemaRemocoes(antes, depois) {
  const a = camposDoSchema(antes);
  const d = camposDoSchema(depois);
  const achados = [];
  for (const [modelo, campos] of Object.entries(a)) {
    if (!d[modelo]) {
      achados.push({ tipo: 'schema', arquivo: 'backend/prisma/schema.prisma', linha: 1, texto: `model ${modelo} REMOVIDO do schema: ${PORQUE_MIGRACAO}` });
      continue;
    }
    for (const [campo, tipo] of Object.entries(campos)) {
      if (!(campo in d[modelo])) {
        achados.push({ tipo: 'schema', arquivo: 'backend/prisma/schema.prisma', linha: 1, texto: `campo ${modelo}.${campo} REMOVIDO do schema (a coluna sai do código; se a migração a apaga, vale o aviso): ${PORQUE_MIGRACAO}` });
      } else if (d[modelo][campo] !== tipo) {
        achados.push({ tipo: 'schema', arquivo: 'backend/prisma/schema.prisma', linha: 1, texto: `campo ${modelo}.${campo} mudou de ${tipo} para ${d[modelo][campo]}: ${PORQUE_MIGRACAO}` });
      }
    }
  }
  return achados;
}

// ---------- ler o PR ----------
let DIRETORIO; // só o teste muda (repositório de mentira); no workflow é o diretório atual
function git(args) {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, cwd: DIRETORIO });
}

export function linhasAdicionadas(diff) {
  const saida = [];
  let arquivo = null;
  let linha = 0;
  for (const l of diff.split('\n')) {
    if (l.startsWith('+++ ')) {
      arquivo = l === '+++ /dev/null' ? null : l.replace(/^\+\+\+ (b\/)?/, '');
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

export function arquivosDoPr(base, head) {
  // -M: renomeado conta como um arquivo só (o caminho novo)
  const saida = git(['diff', '--name-status', '-M', '--no-color', base, head]);
  return saida
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [status, ...caminhos] = l.split('\t');
      return { status: status[0], caminho: caminhos[caminhos.length - 1] };
    });
}

function tamanho(head, caminho) {
  try {
    return Number(git(['cat-file', '-s', `${head}:${caminho}`]).trim());
  } catch {
    return 0;
  }
}

function argumento(nome) {
  const i = process.argv.indexOf(nome);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

export function analisarPr({ base, head, etiquetas, cwd }) {
  DIRETORIO = cwd;
  const arquivos = arquivosDoPr(base, head);
  const achados = [];

  achados.push(...mudancaSemTeste(arquivos, etiquetas));

  for (const a of arquivos) {
    if (a.status === 'D') continue;
    const motivo = arquivoProibido(a.caminho, tamanho(head, a.caminho));
    if (motivo) achados.push({ tipo: 'proibido', arquivo: a.caminho, linha: 1, texto: motivo });
  }

  const sqls = arquivos.filter((a) => a.status !== 'D' && /^backend\/prisma\/migrations\/.+\.sql$/.test(a.caminho)).map((a) => a.caminho);
  if (sqls.length) {
    const diff = git(['diff', '-U0', '--no-color', '--no-ext-diff', base, head, '--', ...sqls]);
    achados.push(...migracaoPerigosa(linhasAdicionadas(diff)));
  }
  if (arquivos.some((a) => a.caminho === 'backend/prisma/schema.prisma' && a.status !== 'D')) {
    let antes = '';
    try {
      antes = git(['show', `${base}:backend/prisma/schema.prisma`]);
    } catch {
      /* arquivo novo: nada a comparar */
    }
    if (antes) achados.push(...schemaRemocoes(antes, git(['show', `${head}:backend/prisma/schema.prisma`])));
  }
  return achados;
}

function principal() {
  const modo = (process.env.HIGIENE_MODO || 'aviso').trim().toLowerCase() === 'barrar' ? 'barrar' : 'aviso';
  const base = argumento('--base');
  const head = argumento('--head') || 'HEAD';
  if (!base) {
    console.error('Uso: --base <rev> [--head <rev>]');
    process.exit(2);
  }
  let etiquetas = [];
  try {
    etiquetas = JSON.parse(process.env.PR_LABELS || '[]');
  } catch {
    /* etiquetas ilegíveis = nenhuma */
  }
  const achados = analisarPr({ base, head, etiquetas });
  const nivel = modo === 'barrar' ? 'error' : 'warning';
  const titulos = { 'sem-teste': 'Mudança de comportamento sem teste', proibido: 'Arquivo que não devia entrar', migracao: 'Migração perigosa', schema: 'Schema do Prisma' };
  for (const a of achados) console.log(`::${nivel} file=${a.arquivo},line=${a.linha},title=${titulos[a.tipo]}::${a.texto}`);
  const resumo = [
    '## Higiene do PR',
    '',
    `Modo: **${modo}** (variável \`HIGIENE_MODO\`).`,
    '',
    achados.length ? '| conferência | arquivo | o que |\n|---|---|---|' : 'Nada a apontar.',
    ...achados.map((a) => `| ${titulos[a.tipo]} | \`${a.arquivo}\` | ${a.texto.replace(/\|/g, '\\|')} |`),
  ].join('\n');
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, resumo + '\n');
  else console.log(resumo);
  console.log(`${achados.length} achado(s), modo ${modo}.`);
  if (achados.length && modo === 'barrar') process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) principal();
