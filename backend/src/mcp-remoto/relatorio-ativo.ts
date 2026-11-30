/**
 * As leituras (franquia + Kommo + vínculos do banco) que o conector remoto já mantém de pé, entregues a quem mais precisar delas
 * dentro do mesmo processo — hoje a aba «Resultados» da tela /agente/:slug. Sem segunda cópia das contas, dos tokens e do ritmo
 * por token: uma leitura só fala com a franquia, venha do conector ou da tela.
 *
 * `producao.ts` guarda aqui quando o conector sobe; sem `MCP_URL_PUBLICA` (ou antes da subida) fica vazio e quem pede recebe `undefined`.
 */
import type { DepsRelatorio } from './relatorio.js';

let ativo: DepsRelatorio | undefined;

export function guardarDepsDoRelatorio(deps: DepsRelatorio | undefined): void {
  ativo = deps;
}

export function depsDoRelatorio(): DepsRelatorio | undefined {
  return ativo;
}
