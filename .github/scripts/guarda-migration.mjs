// GUARDA DE MIGRATION (E1 do plano de segurança, 17/12/2026).
//
// Por que existe: o Dockerfile roda `prisma migrate deploy` no start do contêiner. Mesclou na main → deploy → a migration roda SOZINHA
// no banco de produção, sem botão e sem volta. Esta guarda lê SÓ os migration.sql novos/alterados do PR, dá um nível de risco por arquivo
// e FALHA o check quando o risco é ALTO ou CRÍTICO, a não ser que:
//   (1) o PR tenha a etiqueta `banco-aprovado-joao` (posta SÓ depois do «pode» do João, registrado), E
//   (2) cada arquivo ALTO/CRÍTICO tenha um bloco `-- rollback:` com o SQL (ou o caminho) de volta.
//
// Níveis (o pior comando do arquivo manda):
//   CRÍTICO  perde dado: DROP TABLE/SCHEMA/DATABASE, TRUNCATE, DELETE/UPDATE sem WHERE.
//   ALTO     trava ou quebra o código no ar: DROP COLUMN, ALTER COLUMN … TYPE, RENAME de tabela/coluna, SET NOT NULL,
//            ADD COLUMN NOT NULL sem DEFAULT, ADD CONSTRAINT (FK/UNIQUE/CHECK/PK) sem NOT VALID.
//   MÉDIO    CREATE INDEX sem CONCURRENTLY, UPDATE/DELETE com WHERE, outros DROP (índice, constraint, tipo, view, função).
//   BAIXO    o resto (tabela nova, coluna nullable ou com DEFAULT, índice CONCURRENTLY, ADD VALUE em enum…).
// Exceção sensata: ADD CONSTRAINT / ADD COLUMN NOT NULL / CREATE INDEX numa tabela CRIADA no mesmo arquivo é BAIXO (a tabela nasce vazia).
//
// Comentário (`-- …`, `/* … */`) e texto entre aspas simples NÃO contam: «-- antes era DROP TABLE» não barra. Código dentro de DO $$ … $$
// conta (ele roda: o miolo é classificado comando a comando). O que isto NÃO é: não mede o tamanho da tabela em produção nem o tempo de trava; isso continua no resumo de aprovação.
//
// Uso:  node guarda-migration.mjs --base <rev> [--head <rev>]
// Variáveis: PR_LABELS (JSON com os nomes das etiquetas), GITHUB_STEP_SUMMARY (opcional), GUARDA_RESUMO_ARQUIVO (opcional: grava o
// resumo em markdown nesse caminho, para o workflow comentar no PR). Sai 1 quando barra, 0 quando passa. Não usa segredo nenhum.
import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ETIQUETA_APROVADO = 'banco-aprovado-joao';
export const NIVEIS = ['BAIXO', 'MÉDIO', 'ALTO', 'CRÍTICO'];
const peso = (n) => NIVEIS.indexOf(n);
export const pior = (a, b) => (peso(a) >= peso(b) ? a : b);
const RE_MIGRATION = /^backend\/prisma\/migrations\/[^/]+\/migration\.sql$/;

// Tira comentário de linha, comentário de bloco (aninhado, como no Postgres) e o conteúdo de 'texto'. Mantém $$ … $$ (é código que roda).
export function limparSql(sql) {
  let out = '';
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    const d = sql[i + 1];
    if (c === '-' && d === '-') {
      while (i < n && sql[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && d === '*') {
      let prof = 1;
      i += 2;
      while (i < n && prof > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') { prof++; i += 2; continue; }
        if (sql[i] === '*' && sql[i + 1] === '/') { prof--; i += 2; continue; }
        i++;
      }
      out += ' ';
      continue;
    }
    // $tag$ … $tag$: pode ser corpo de DO (código que roda) ou texto. Limpa o miolo SOZINHO (um ' perdido lá dentro não engole o resto
    // do arquivo) e cerca com ';' para o comando de dentro começar um pedaço próprio.
    if (c === '$') {
      const tag = sql.slice(i).match(/^\$[A-Za-z_]?\w*\$/);
      if (tag) {
        const fim = sql.indexOf(tag[0], i + tag[0].length);
        const ate = fim === -1 ? n : fim;
        out += ' ; ' + limparSql(sql.slice(i + tag[0].length, ate)) + ' ; ';
        i = fim === -1 ? n : fim + tag[0].length;
        continue;
      }
    }
    if (c === "'") {
      const escapado = /[Ee]/.test(sql[i - 1] || '') && !/\w/.test(sql[i - 2] || ''); // E'…' aceita \'
      i++;
      while (i < n) {
        if (escapado && sql[i] === '\\') { i += 2; continue; }
        if (sql[i] === "'" && sql[i + 1] === "'") { i += 2; continue; }
        if (sql[i] === "'") { i++; break; }
        i++;
      }
      out += "''";
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

const nomeTabela = (s) => (s || '').replace(/"/g, '').split('.').pop().toLowerCase();
const NOME = String.raw`(?:"[^"]+"|[\wÀ-ÿ]+)(?:\.(?:"[^"]+"|[\wÀ-ÿ]+))?`; // nome com ou sem aspas, com acento, com schema

// Texto do pedaço a partir de `inicio`, só no nível 0 de parênteses (subquery e CTE não contam).
function nivelZero(s, inicio) {
  let prof = 0;
  let out = '';
  for (let i = inicio; i < s.length; i++) {
    if (s[i] === '(') prof++;
    else if (s[i] === ')') prof = Math.max(0, prof - 1);
    else if (prof === 0) out += s[i];
  }
  return out;
}

// Tabelas criadas no próprio arquivo (nascem vazias).
export function tabelasCriadas(limpo) {
  const set = new Set();
  const re = /\bCREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:"[^"]+"|[\wÀ-ÿ]+)(?:\.(?:"[^"]+"|[\wÀ-ÿ]+))?)/gi;
  for (const m of limpo.matchAll(re)) set.add(nomeTabela(m[1]));
  return set;
}

// Uma linha por achado: { nivel, motivo, trecho }.
export function classificarComando(cmd, criadas = new Set()) {
  const s = cmd.replace(/\s+/g, ' ').trim();
  if (!s) return [];
  const U = s.toUpperCase();
  const trecho = s.length > 140 ? `${s.slice(0, 137)}…` : s;
  const achados = [];
  const add = (nivel, motivo) => achados.push({ nivel, motivo, trecho });

  // Nada aqui exige que o comando comece o pedaço: dentro de DO $$ … $$ ele vem depois de BEGIN / IF … THEN.
  // ---- CRÍTICO ----
  if (/\bDROP\s+(TABLE|SCHEMA|DATABASE)\b/.test(U)) add('CRÍTICO', `DROP ${U.match(/\bDROP\s+(TABLE|SCHEMA|DATABASE)\b/)[1]} (apaga dado)`);
  if (/\bTRUNCATE\s+(?:TABLE\s+)?(?:ONLY\s+)?["\wÀ-ÿ]/.test(U)) add('CRÍTICO', 'TRUNCATE (apaga todas as linhas)');
  // WHERE que vale é o do comando de fora: o de subquery/CTE (entre parênteses ou antes do comando) não conta
  for (const m of U.matchAll(/\bDELETE\s+FROM\b/g)) {
    if (/\bWHERE\b/.test(nivelZero(U, m.index))) add('MÉDIO', 'DELETE com WHERE (apaga linhas: medir quantas em produção)');
    else add('CRÍTICO', 'DELETE sem WHERE (apaga a tabela toda)');
  }
  for (const m of U.matchAll(new RegExp(String.raw`(?:^|[\s(])UPDATE\s+(?:ONLY\s+)?${NOME}(?:\s+(?:AS\s+)?[\wÀ-ÿ]+)?\s+SET\b`, 'g'))) {
    if (/\bWHERE\b/.test(nivelZero(U, m.index))) add('MÉDIO', 'UPDATE com WHERE (backfill: medir quantas linhas em produção)');
    else add('CRÍTICO', 'UPDATE sem WHERE (reescreve a tabela toda)');
  }

  // ---- ALTER TABLE: cada cláusula separada por vírgula conta sozinha ----
  const COL = String.raw`(?:"[^"]+"|[\wÀ-ÿ]+)`;
  const alters = [...U.matchAll(new RegExp(String.raw`\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(${NOME})\s+`, 'g'))];
  alters.forEach((alter, k) => {
    const corpo = U.slice(alter.index + alter[0].length, k + 1 < alters.length ? alters[k + 1].index : U.length);
    const tabela = nomeTabela(alter[1]);
    const nova = criadas.has(tabela);
    const clausulas = corpo.split(/,(?=\s*(?:ADD|DROP|ALTER|RENAME|VALIDATE|SET|RESET|ENABLE|DISABLE|OWNER|REPLICA|INHERIT|NO\s+INHERIT)\b)/);
    for (const cl of clausulas) {
      const c = cl.trim();
      if (/^DROP\s+(COLUMN\b|(?!CONSTRAINT\b|DEFAULT\b|NOT\b|IDENTITY\b|EXPRESSION\b)(IF\s+EXISTS\s+)?["\wÀ-ÿ])/.test(c)) add('ALTO', 'DROP COLUMN (perde a coluna; o código no ar pode quebrar)');
      else if (/^DROP\s+CONSTRAINT\b/.test(c)) add('MÉDIO', 'DROP CONSTRAINT (tira uma garantia do banco)');
      if (new RegExp(String.raw`^ALTER\s+(COLUMN\s+)?${COL}\s+(SET\s+DATA\s+)?TYPE\b`).test(c)) add('ALTO', 'ALTER COLUMN … TYPE (reescreve a tabela e trava)');
      if (/\bSET\s+NOT\s+NULL\b/.test(c)) add(nova ? 'BAIXO' : 'ALTO', 'SET NOT NULL (varre a tabela com trava; falha se houver nulo)');
      if (/^SET\s+SCHEMA\b/.test(c)) add('ALTO', 'SET SCHEMA (a tabela muda de lugar; o código no ar não acha)');
      if (/^RENAME\s+TO\b/.test(c)) add('ALTO', 'RENAME de tabela (o código no ar ainda usa o nome velho)');
      else if (/^RENAME\s+CONSTRAINT\b/.test(c)) add('BAIXO', 'RENAME CONSTRAINT (só o nome da regra)');
      else if (/^RENAME\b/.test(c)) add('ALTO', 'RENAME de coluna (o código no ar ainda usa o nome velho)');
      if (/^ADD\s+(COLUMN\s+)?(?!CONSTRAINT\b|PRIMARY\b|UNIQUE\b|FOREIGN\b|CHECK\b|EXCLUDE\b)/.test(c) && /\bNOT\s+NULL\b/.test(c) && !/\bDEFAULT\b/.test(c) && !/\b(BIG|SMALL)?SERIAL\b|\bGENERATED\b/.test(c)) {
        add(nova ? 'BAIXO' : 'ALTO', 'ADD COLUMN NOT NULL sem DEFAULT (falha ou trava se a tabela tem linha)');
      }
      if (/^ADD\s+(CONSTRAINT\b|PRIMARY\s+KEY\b|UNIQUE\b|FOREIGN\s+KEY\b|CHECK\b|EXCLUDE\b)/.test(c) && !/\bNOT\s+VALID\b/.test(c) && !/\bUSING\s+INDEX\b/.test(c)) {
        add(nova ? 'BAIXO' : 'ALTO', 'ADD CONSTRAINT sem NOT VALID (varre a tabela com trava)');
      }
    }
  });

  // ---- tipos, índices e outros objetos ----
  if (/\bALTER\s+TYPE\b[^;]*\bRENAME\b/.test(U)) add('ALTO', 'RENAME em tipo/enum (o código no ar ainda usa o valor/nome velho)');
  for (const idx of U.matchAll(new RegExp(String.raw`\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+(CONCURRENTLY\s+)?.*?\bON\s+(?:ONLY\s+)?(${NOME})`, 'g'))) {
    if (!idx[1] && !criadas.has(nomeTabela(idx[2]))) add('MÉDIO', 'CREATE INDEX sem CONCURRENTLY (trava escrita na tabela enquanto cria)');
  }
  if (/\bALTER\s+INDEX\b.*\bRENAME\b/.test(U)) add('BAIXO', 'RENAME de índice (só o nome)');
  for (const d of U.matchAll(/\bDROP\s+(INDEX|TYPE|VIEW|MATERIALIZED\s+VIEW|FUNCTION|TRIGGER|SEQUENCE|EXTENSION|PROCEDURE|POLICY|RULE)\b/g)) add('MÉDIO', `DROP ${d[1]} (remove objeto do banco)`);

  if (!achados.length) add('BAIXO', 'sem comando perigoso');
  return achados;
}

// Procura o bloco «-- rollback:» no texto CRU (é comentário). Exige conteúdo: na mesma linha ou nas linhas de comentário logo abaixo.
export function temRollback(sqlCru) {
  const linhas = sqlCru.split(/\r?\n/);
  for (let i = 0; i < linhas.length; i++) {
    const m = linhas[i].match(/^\s*--\s*rollback\s*:\s*(.*)$/i);
    if (!m) continue;
    let texto = m[1].trim();
    for (let j = i + 1; j < linhas.length && /^\s*--/.test(linhas[j]); j++) texto += ' ' + linhas[j].replace(/^\s*--+/, '').trim();
    if (texto.replace(/\s+/g, '').length >= 5) return true;
  }
  return false;
}

export function classificarArquivo(sqlCru) {
  const limpo = limparSql(sqlCru);
  const criadas = tabelasCriadas(limpo);
  const achados = limpo.split(';').flatMap((cmd) => classificarComando(cmd, criadas));
  const perigosos = achados.filter((a) => a.motivo !== 'sem comando perigoso');
  const nivel = achados.reduce((acc, a) => pior(acc, a.nivel), 'BAIXO');
  return { nivel, achados: perigosos, rollback: temRollback(sqlCru) };
}

// Decide o check. arquivos: [{ caminho, status, sql }]
export function avaliar(arquivos, etiquetas = []) {
  const aprovado = etiquetas.includes(ETIQUETA_APROVADO);
  const resultado = arquivos.map((a) => {
    const r = classificarArquivo(a.sql);
    const perigoso = peso(r.nivel) >= peso('ALTO');
    const falta = [];
    if (perigoso && !aprovado) falta.push(`etiqueta \`${ETIQUETA_APROVADO}\` (só depois do «pode» do João)`);
    if (perigoso && !r.rollback) falta.push('bloco `-- rollback:` no SQL');
    return { ...a, ...r, barra: falta.length > 0, falta };
  });
  const nivelGeral = resultado.reduce((acc, r) => pior(acc, r.nivel), 'BAIXO');
  return { arquivos: resultado, nivelGeral, barra: resultado.some((r) => r.barra), aprovado };
}

export function montarResumo(av) {
  const L = ['<!-- guarda-migration -->', '## Guarda de migration'];
  if (!av.arquivos.length) {
    L.push('', 'Nenhum `migration.sql` novo ou alterado neste PR. ✅');
    return L.join('\n');
  }
  L.push('', `**Nível geral: ${av.nivelGeral}** — ${av.barra ? '❌ BARRADO' : '✅ passa'}`, '', '| Arquivo | Nível | Rollback | Situação |', '|---|---|---|---|');
  for (const a of av.arquivos) {
    L.push(`| \`${a.caminho}\`${a.status === 'M' ? ' (migration já existente ALTERADA)' : ''} | ${a.nivel} | ${a.rollback ? 'sim' : 'não'} | ${a.barra ? '❌ falta: ' + a.falta.join(' + ') : '✅'} |`);
  }
  for (const a of av.arquivos.filter((x) => x.achados.length)) {
    L.push('', `<details><summary>${a.caminho} — o que foi achado</summary>`, '');
    for (const f of a.achados) L.push(`- **${f.nivel}**: ${f.motivo} — \`${f.trecho.replace(/`/g, "'")}\``);
    L.push('', '</details>');
  }
  if (av.arquivos.some((a) => a.status === 'M')) L.push('', '⚠️ Editar migration que já rodou em produção não reaplica nada lá: o banco fica diferente do repositório. Prefira uma migration nova.');
  L.push('', 'Regra: ALTO/CRÍTICO só passa com a etiqueta `banco-aprovado-joao` E o bloco `-- rollback:` no SQL. O resumo de aprovação ao João leva risco, antes→depois, o que pode quebrar e o rollback.');
  return L.join('\n');
}

// ---------- git ----------
function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}
export function migrationsDoDiff(base, head) {
  const saida = git(['diff', '--name-status', '--no-renames', '--diff-filter=AM', base, head, '--', 'backend/prisma/migrations']);
  return saida
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\t'))
    .filter(([, caminho]) => RE_MIGRATION.test(caminho))
    .map(([status, caminho]) => ({ status, caminho, sql: git(['show', `${head}:${caminho}`]) }));
}

function main() {
  const args = process.argv.slice(2);
  const val = (k, def) => (args.includes(k) ? args[args.indexOf(k) + 1] : def);
  const base = val('--base');
  const head = val('--head', 'HEAD');
  if (!base) {
    console.error('uso: node guarda-migration.mjs --base <rev> [--head <rev>]');
    process.exit(2);
  }
  let etiquetas = [];
  try { etiquetas = JSON.parse(process.env.PR_LABELS || '[]') || []; } catch { etiquetas = []; }
  const av = avaliar(migrationsDoDiff(base, head), etiquetas);
  const resumo = montarResumo(av);
  console.log(resumo);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, resumo + '\n');
  if (process.env.GUARDA_RESUMO_ARQUIVO) writeFileSync(process.env.GUARDA_RESUMO_ARQUIVO, resumo + '\n');
  for (const a of av.arquivos.filter((x) => x.barra)) {
    console.log(`::error file=${a.caminho},line=1::Migration ${a.nivel}: falta ${a.falta.join(' + ')}`);
  }
  process.exit(av.barra ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
