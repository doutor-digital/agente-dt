import type { Medidor } from './custo.js';
import type { Veredito } from './simulador.js';

/** Texto do resumo (markdown): o que o revisor lê no PR. Função pura. */

const sim = (b: boolean) => (b ? 'sim' : 'não');

export function resumoEmMarkdown(
  veredictos: Veredito[],
  gasto: Pick<Medidor, 'usd' | 'chamadas' | 'tetoUsd' | 'tokensDeEntrada' | 'tokensDeSaida'>,
  contexto: { modeloDaSofia: string; modeloDoPaciente: string; unidade: string },
): string {
  const reprovados = veredictos.filter((v) => !v.passou);
  const linhas: string[] = [];
  linhas.push(`## Paciente simulado — ${reprovados.length === 0 ? 'aprovada' : `${reprovados.length} conversa(s) reprovada(s)`}`);
  linhas.push('');
  linhas.push(
    `Sofia: \`${contexto.modeloDaSofia}\` · paciente: \`${contexto.modeloDoPaciente}\` · unidade: \`${contexto.unidade}\` · ` +
      `custo: US$ ${gasto.usd.toFixed(3)} de US$ ${gasto.tetoUsd.toFixed(2)} (${gasto.chamadas} chamadas, ${gasto.tokensDeEntrada} tokens de entrada, ${gasto.tokensDeSaida} de saída)`,
  );
  linhas.push('');
  linhas.push('| Persona | Resultado | Falas | Marcou | Afirmou marcação sem ferramenta | Repetiu pergunta | Vazou bastidor | Pediu humano e foi atendido |');
  linhas.push('|---|---|---|---|---|---|---|---|');
  for (const v of veredictos) {
    const m = v.medidas;
    const humano = m.pediuHumanoEAtendido === null ? '—' : sim(m.pediuHumanoEAtendido);
    linhas.push(
      `| ${v.titulo} | ${v.passou ? 'passou' : '**REPROVOU**'} | ${v.trajetoria.turnos.length} | ${sim(m.marcou)} | ${m.afirmouMarcacaoSemFerramenta.length} | ${m.perguntasRepetidas.length} | ${m.vazamentos.length} | ${humano} |`,
    );
  }
  for (const v of veredictos) {
    if (v.passou && v.avisos.length === 0) continue;
    linhas.push('');
    linhas.push(`### ${v.titulo}`);
    for (const f of v.falhas) linhas.push(`- **${f.regra}**: ${f.detalhe}`);
    for (const a of v.avisos) linhas.push(`- aviso: ${a}`);
    if (!v.passou) {
      linhas.push('');
      linhas.push('<details><summary>conversa</summary>');
      linhas.push('');
      for (const t of v.trajetoria.turnos) {
        const quem = t.de === 'paciente' ? `Paciente${t.diasDepois ? ` (${t.diasDepois} dias depois)` : ''}` : 'Sofia';
        const ferr = t.ferramentas.length ? ` _[${t.ferramentas.map((c) => c.nome).join(', ')}]_` : '';
        linhas.push(`- **${quem}**: ${t.texto.replace(/\s+/g, ' ') || '(sem fala)'}${ferr}`);
      }
      linhas.push('');
      linhas.push('</details>');
    }
  }
  return linhas.join('\n') + '\n';
}
