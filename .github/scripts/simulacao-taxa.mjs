// Taxa de FALHA por cenário (persona) da simulação semanal repetida: lê o JSON que o `eval:sim` grava (SIM_SAIDA) e escreve a tabela no resumo.
// O resumo do próprio `eval:sim` mostra a taxa de MARCAÇÃO; o que faltava era «em quantas das N repetições a persona reprovou, e por qual regra»
// (ex.: `idioma_errado` falhou uma vez e passou na reexecução: 1 de 3 = 33%, não «passou»).
//
// Uso:  node simulacao-taxa.mjs <simulacao.json>      Não lê chave, não chama modelo, não imprime texto de conversa: só persona, contagem e nome da regra.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function taxaPorCenario(saida) {
  const por = new Map();
  for (const v of saida.veredictos ?? []) {
    const e = por.get(v.persona) ?? { persona: v.persona, titulo: v.titulo ?? v.persona, n: 0, falhou: 0, regras: {} };
    e.n += 1;
    if (!v.passou) {
      e.falhou += 1;
      for (const f of new Set((v.falhas ?? []).map((x) => x.regra))) e.regras[f] = (e.regras[f] ?? 0) + 1;
    }
    por.set(v.persona, e);
  }
  return [...por.values()].sort((a, b) => b.falhou / b.n - a.falhou / a.n || a.persona.localeCompare(b.persona));
}

export function emMarkdown(linhas, gastoUsd) {
  if (!linhas.length) return '## Taxa de falha por cenário\n\nNenhum veredito no arquivo (a simulação não rodou ou parou antes da primeira persona).\n';
  const out = ['## Taxa de falha por cenário', '', '| cenário | repetições | reprovou | taxa de falha | regras que falharam (vezes) |', '|---|---|---|---|---|'];
  for (const e of linhas) {
    const regras = Object.entries(e.regras).map(([r, n]) => `${r} (${n})`).join(', ') || '—';
    out.push(`| ${e.titulo} | ${e.n} | ${e.falhou} | ${Math.round((e.falhou / e.n) * 100)}% | ${regras} |`);
  }
  const n = linhas.reduce((s, e) => s + e.n, 0);
  const f = linhas.reduce((s, e) => s + e.falhou, 0);
  out.push('', `Total: ${f} reprovação(ões) em ${n} conversas (${Math.round((f / n) * 100)}%).${gastoUsd != null ? ` Gasto estimado: US$ ${gastoUsd.toFixed(2)}.` : ''}`);
  out.push('Com poucas repetições a taxa é grossa (1 de 3 = 33%); olhe a tendência ao longo das semanas, não uma semana só.');
  return out.join('\n') + '\n';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const caminho = process.argv[2];
  if (!caminho || !existsSync(caminho)) {
    process.stdout.write('## Taxa de falha por cenário\n\nSem arquivo de resultado (a simulação não gravou).\n');
  } else {
    const saida = JSON.parse(readFileSync(caminho, 'utf8'));
    process.stdout.write(emMarkdown(taxaPorCenario(saida), saida.gasto?.usd));
  }
}
