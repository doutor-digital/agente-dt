/**
 * Transforma os passos de uma execução em itens de cascata (início e duração em ms desde o começo).
 *
 * Como a posição é calculada (e por quê é só uma estimativa):
 *  - O servidor grava `createdAt` de cada passo NO MOMENTO em que o registra, em geral logo depois de o passo terminar.
 *  - Passo com `latencyMs`: a barra TERMINA em `createdAt − início da execução` e tem `latencyMs` de comprimento.
 *  - Passo sem duração: vira um marcador na hora em que foi gravado.
 *  - O total é o maior entre a duração gravada da execução e o fim do último passo, para nada ficar fora da régua.
 */
import type { ExecucaoDetalhe } from '../../contratos';
import type { ItemDaLinha } from '../../componentes/LinhaDoTempo';

export function montarCascata(e: Pick<ExecucaoDetalhe, 'createdAt' | 'latencyMs' | 'steps'>): { itens: ItemDaLinha[]; totalMs: number } {
  const t0 = Date.parse(e.createdAt);
  const ordenados = [...e.steps].sort((a, b) => a.sequence - b.sequence);
  let maior = 0;
  const itens = ordenados.map((p): ItemDaLinha => {
    const fim = Math.max(0, Date.parse(p.createdAt) - t0);
    const dur = p.latencyMs != null && p.latencyMs >= 0 ? p.latencyMs : null;
    const inicio = dur == null ? fim : Math.max(0, fim - dur);
    maior = Math.max(maior, fim, inicio + (dur ?? 0));
    return { id: p.id, tipo: p.kind, titulo: p.title, ordem: p.sequence, inicioMs: inicio, duracaoMs: dur };
  });
  return { itens, totalMs: Math.max(e.latencyMs ?? 0, maior, 1) };
}
