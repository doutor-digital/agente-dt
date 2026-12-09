// Lê o relatório JSON do Stryker (esquema mutation-testing-elements) e escreve a nota de mutação e a lista dos mutantes que SOBREVIVERAM.
//
// Uso:  node mutacao-resumo.mjs <mutation.json> <saida-compacta.json> [nome-do-modulo]
// Nota = (mortos + timeout) / (mortos + timeout + sobreviventes + sem cobertura) × 100. Mutante que não compilou ou foi ignorado fica fora da conta.
// Imprime markdown (vai para o resumo do job). Não há nota mínima: o primeiro passo é medir.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MORTOS = new Set(['Killed', 'Timeout']);
const VIVOS = new Set(['Survived', 'NoCoverage']);

export function resumir(relatorio) {
  const contagem = {};
  const sobreviventes = [];
  for (const [arquivo, dados] of Object.entries(relatorio.files ?? {})) {
    for (const m of dados.mutants ?? []) {
      contagem[m.status] = (contagem[m.status] ?? 0) + 1;
      if (VIVOS.has(m.status)) {
        sobreviventes.push({
          arquivo,
          linha: m.location?.start?.line ?? 0,
          mutador: m.mutatorName,
          trocado: String(m.replacement ?? '').replace(/\s+/g, ' ').slice(0, 140),
          status: m.status,
        });
      }
    }
  }
  const mortos = (contagem.Killed ?? 0) + (contagem.Timeout ?? 0);
  const vivos = (contagem.Survived ?? 0) + (contagem.NoCoverage ?? 0);
  const valido = mortos + vivos;
  const nota = valido ? Math.round((mortos / valido) * 1000) / 10 : null;
  sobreviventes.sort((a, b) => a.arquivo.localeCompare(b.arquivo) || a.linha - b.linha);
  return { nota, mortos, vivos, valido, contagem, sobreviventes };
}

export function emMarkdown(nome, r, limite = 80) {
  const linhas = [
    `## Teste de mutação: ${nome}`,
    '',
    r.nota === null ? 'Nenhum mutante válido no relatório.' : `**Nota de mutação: ${r.nota}%** (${r.mortos} mortos de ${r.valido} válidos; ${r.vivos} sobreviveram).`,
    '',
    `Por status: ${Object.entries(r.contagem).map(([k, v]) => `${k} ${v}`).join(', ') || '—'}.`,
    '',
  ];
  if (r.sobreviventes.length) {
    linhas.push('Mutantes que SOBREVIVERAM (nenhum teste caiu quando o código foi trocado assim):', '', '| arquivo:linha | mutador | virou | status |', '|---|---|---|---|');
    for (const s of r.sobreviventes.slice(0, limite)) {
      linhas.push(`| \`${s.arquivo}:${s.linha}\` | ${s.mutador} | \`${s.trocado.replace(/\|/g, '\\|').replace(/`/g, "'")}\` | ${s.status} |`);
    }
    if (r.sobreviventes.length > limite) linhas.push(`| … | | mais ${r.sobreviventes.length - limite} no JSON do artefato | |`);
  }
  return linhas.join('\n') + '\n';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [, , entrada, saida, nome = 'módulo'] = process.argv;
  const r = resumir(JSON.parse(readFileSync(entrada, 'utf8')));
  writeFileSync(saida, JSON.stringify({ modulo: nome, ...r }, null, 2));
  process.stdout.write(emMarkdown(nome, r));
}
