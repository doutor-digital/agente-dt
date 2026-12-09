/**
 * Indicador da porta única de saída: quantas respostas da IA JÁ ENTREGUES ao paciente a verificação de hoje (`verificarSaida`) barraria,
 * por dia e por unidade. Pura: recebe linhas já lidas (veja backend/scripts/saidas-entregues-para-medir.sql) e devolve só contagens e ids de
 * execução — NUNCA o texto da mensagem, que é conversa de paciente.
 */
import { verificarSaida } from './verificar-saida.js';

export interface LinhaEntregue {
  /** id da execução (trace) que gerou a resposta; null na régua, reativação e cutucada (gravadas sem execução) */
  trace?: string | null;
  /** id da mensagem — usado quando não há execução */
  msg?: string | null;
  slug: string;
  /** quando a resposta foi gravada, no formato do banco (AAAA-MM-DDTHH:MM:SS…) */
  at: string;
  /** o texto entregue — só entra aqui para ser avaliado, nunca sai */
  c: string;
}

export interface GrupoBarrado {
  dia: string;
  unidade: string;
  regra: string;
  n: number;
  traces: string[];
}

export interface MedicaoDasSaidas {
  avaliadas: number;
  barradas: number;
  grupos: GrupoBarrado[];
}

export function medirSaidasBarradas(linhas: readonly LinhaEntregue[]): MedicaoDasSaidas {
  const grupos = new Map<string, GrupoBarrado>();
  let barradas = 0;
  for (const l of linhas) {
    const v = verificarSaida(l.c).vazamento;
    if (!v) continue;
    barradas++;
    const dia = String(l.at).slice(0, 10);
    const chave = `${dia}|${l.slug}|${v.tipo}`;
    const g = grupos.get(chave) ?? { dia, unidade: l.slug, regra: v.tipo, n: 0, traces: [] };
    g.n++;
    g.traces.push(l.trace ?? (l.msg ? `msg:${l.msg}` : '?'));
    grupos.set(chave, g);
  }
  const ordenados = [...grupos.values()].sort((a, b) => b.dia.localeCompare(a.dia) || a.unidade.localeCompare(b.unidade) || a.regra.localeCompare(b.regra));
  return { avaliadas: linhas.length, barradas, grupos: ordenados };
}

/** O relatório em texto: só dia, unidade, regra, contagem e ids de execução. */
export function relatorioDasSaidasBarradas(m: MedicaoDasSaidas): string {
  const linhas = [`mensagens avaliadas: ${m.avaliadas}`, `entregues que a verificação de hoje barraria: ${m.barradas}`];
  if (m.grupos.length > 0) {
    linhas.push('', 'dia        | unidade | regra | n | execuções (ou msg:id quando não há)');
    for (const g of m.grupos) linhas.push(`${g.dia} | ${g.unidade} | ${g.regra} | ${g.n} | ${g.traces.join(',')}`);
  }
  return linhas.join('\n');
}
