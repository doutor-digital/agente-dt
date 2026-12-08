/**
 * Indicador diário: respostas da IA JÁ ENTREGUES ao paciente que a verificação de saída de hoje (`verificarSaida`) barraria,
 * por dia, unidade e regra. Meta: 0 nos dias depois do último conserto do detector. NÃO imprime o texto das mensagens.
 *
 * Como rodar (de dentro de backend/, Node 22):
 *   1. ler as respostas (só leitura; o arquivo tem TEXTO DE PACIENTE: fora do repositório, apagar depois):
 *        <receita de leitura do banco> scripts/saidas-entregues-para-medir.sql > /caminho/seguro/linhas.jsonl
 *   2. medir:
 *        pnpm exec tsx scripts/saidas-barradas-pelo-detector.ts /caminho/seguro/linhas.jsonl [--desde AAAA-MM-DD] [--falhar-se-houver]
 *
 * `--desde`: só conta respostas a partir desse dia. `--falhar-se-houver`: código de saída 2 se algum caso for achado (para alarme diário).
 * Código 3 = medição inválida (arquivo vazio, ou linhas quebradas): NÃO é «zero casos».
 * O dia vem do `created_at` do banco, sem converter fuso.
 */
import { readFileSync } from 'node:fs';
import { medirSaidasBarradas, relatorioDasSaidasBarradas, type LinhaEntregue } from '../src/lib/saidas-barradas-medicao.js';

const args = process.argv.slice(2);
const arquivo = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--desde');
const desdeI = args.indexOf('--desde');
const desde = desdeI >= 0 ? args[desdeI + 1] : null;
const falhar = args.includes('--falhar-se-houver');

if (!arquivo || (desdeI >= 0 && !/^\d{4}-\d{2}-\d{2}$/.test(desde ?? ''))) {
  console.error('uso: tsx scripts/saidas-barradas-pelo-detector.ts <linhas.jsonl> [--desde AAAA-MM-DD] [--falhar-se-houver]');
  process.exit(1);
}

const linhas: LinhaEntregue[] = [];
let ignoradas = 0;
let lidas = 0;
for (const l of readFileSync(arquivo, 'utf8').split('\n')) {
  const t = l.trim();
  if (!t.startsWith('{')) continue; // cabeçalho e rodapé do psql
  try {
    const r = JSON.parse(t) as LinhaEntregue;
    if (typeof r.c !== 'string' || typeof r.at !== 'string' || typeof r.slug !== 'string') throw new Error('linha sem os campos esperados');
    lidas++;
    if (desde && r.at.slice(0, 10) < desde) continue;
    linhas.push(r);
  } catch {
    ignoradas++;
  }
}

// Falha ALTO: arquivo vazio ou quebrado nunca pode ser lido como «0 casos» (o alarme diário ficaria cego).
if (ignoradas > 0 || lidas === 0) {
  console.error(`medição inválida: ${lidas} linhas lidas, ${ignoradas} linhas com JSON quebrado ou sem os campos esperados — nada foi medido`);
  process.exit(3);
}

const m = medirSaidasBarradas(linhas);
console.log(relatorioDasSaidasBarradas(m));
if (falhar && m.barradas > 0) process.exit(2);
