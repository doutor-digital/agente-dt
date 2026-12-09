// Lê o relatório JUnit que o `node --test` grava e lista os testes que CAÍRAM (arquivo + título). Só lê; não decide nada.
//
// Uso:  node relogio-falhas.mjs <junit.xml> <saida.json> [rotulo-do-relogio]
// Escreve <saida.json> = {relogio, falhas:[{arquivo, titulo}]} e imprime a lista em markdown (vai para o resumo do job).
// O arquivo vem da primeira linha da pilha que cai em `*.test.ts`; se não achar, fica «(arquivo não identificado)».
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const desescapar = (s) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

export function lerFalhas(xml) {
  const falhas = [];
  // <testcase name="..." ... failure="...">…</testcase> — só os que têm o atributo `failure`
  // atributos sempre entre aspas (o reporter escapa as aspas de dentro), então `>` solto dentro de um valor não quebra a leitura
  const re = /<testcase((?:\s+[\w:-]+="[^"]*")*)\s*(?:\/>|>([\s\S]*?)<\/testcase>)/g;
  let m;
  while ((m = re.exec(xml))) {
    const attrs = m[1];
    const corpoBruto = m[2] ?? '';
    if (!/\sfailure="/.test(attrs) && !/<failure\b/.test(corpoBruto)) continue;
    // teste marcado `todo` (falha CONHECIDA, que não derruba a rodada) ou pulado: o JUnit do Node traz o atributo failure mesmo assim
    if (/<skipped\b/.test(corpoBruto)) continue;
    const nome = /\bname="([^"]*)"/.exec(attrs);
    // o reporter escapa duas vezes as aspas (&amp;quot;): desescapa até estabilizar
    let titulo = nome ? nome[1] : '(sem título)';
    for (let i = 0; i < 3; i++) titulo = desescapar(titulo);
    const corpo = desescapar(corpoBruto);
    // Node 24 grava `file="…/backend/src/x.test.ts"` no testcase; se faltar, cai na primeira linha da pilha que aponta para um *.test.ts
    const doAtributo = /\sfile="([^"]*)"/.exec(attrs);
    const arq = (doAtributo && [null, doAtributo[1]]) || /([\w./@-]*src\/[\w./@-]+\.test\.ts)(?::\d+)?/.exec(corpo) || /([\w./@-]+\.test\.ts)/.exec(titulo);
    falhas.push({ arquivo: arq ? arq[1].replace(/^.*?(backend\/)?(src\/)/, '$2') : '(arquivo não identificado)', titulo });
  }
  return falhas;
}

export function emMarkdown(falhas, limite = 40) {
  if (!falhas.length) return '_Nenhum teste com falha no relatório (a rodada pode ter caído por outro motivo: veja o log)._\n';
  const linhas = falhas.slice(0, limite).map((f) => `- \`${f.arquivo}\` — ${f.titulo.replace(/\s+/g, ' ').slice(0, 200)}`);
  if (falhas.length > limite) linhas.push(`- … e mais ${falhas.length - limite}`);
  return linhas.join('\n') + '\n';
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [, , xmlPath, saida, rotulo = ''] = process.argv;
  const xml = existsSync(xmlPath) ? readFileSync(xmlPath, 'utf8') : '';
  const falhas = lerFalhas(xml);
  writeFileSync(saida, JSON.stringify({ relogio: rotulo, falhas }, null, 2));
  process.stdout.write(emMarkdown(falhas));
}
