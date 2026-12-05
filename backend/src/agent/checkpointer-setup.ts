import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';

/**
 * Quanto o `setup()` do checkpointer espera por um lock de tabela no boot antes de desistir.
 *
 * Por quê. O `setup()` do checkpoint-postgres 1.2.x roda `ALTER TABLE checkpoint_writes ADD COLUMN task_path` (migration v5), que pede
 * ACCESS EXCLUSIVE. Em produção `lock_timeout = 0` (espera para sempre) e o deploy é start-first: o contêiner velho segue atendendo
 * enquanto o novo roda o `setup()` ANTES do `listen`. Se um pg_dump (ACCESS SHARE em tudo, ~03:50) ou qualquer transação longa
 * segura a tabela, o ALTER entra na fila e TODA leitura/escrita de checkpoint atrás dele também — a Sofia inteira para.
 * Com o teto, o boot novo falha rápido (`boot falhou`, exit 1) e o Swarm devolve a imagem antiga; o ALTER é tudo-ou-nada e a
 * migration não é marcada, então a próxima tentativa recomeça limpa.
 */
export const LOCK_TIMEOUT_SETUP_MS = 5000;

/**
 * A mesma URL com `-c lock_timeout=<ms>` em `options`: o `pg` repassa a opção no startup, vale só para essas conexões.
 * Se a URL já traz `options` (ex.: `-c search_path=...`), o teto é ACRESCENTADO, não substitui.
 */
export function urlComLockTimeout(url: string, ms: number): string {
  const u = new URL(url);
  const existente = u.searchParams.get('options');
  u.searchParams.set('options', [existente, `-c lock_timeout=${Math.trunc(ms)}`].filter(Boolean).join(' '));
  return u.toString();
}

/**
 * Aplica as migrations do checkpointer num Pool PRÓPRIO, com `lock_timeout`, e o fecha. O Pool do dia a dia (sem essa opção)
 * não passa por aqui, então nenhuma consulta de runtime ganha teto novo.
 */
export async function aplicarMigrationsDoCheckpointer(url: string, lockTimeoutMs: number = LOCK_TIMEOUT_SETUP_MS): Promise<void> {
  const saverDoSetup = PostgresSaver.fromConnString(urlComLockTimeout(url, lockTimeoutMs));
  try {
    await saverDoSetup.setup();
  } finally {
    await saverDoSetup.end().catch(() => undefined);
  }
}
