import type { RunnableConfig } from '@langchain/core/runnables';
import { BaseCheckpointSaver, type Checkpoint, type CheckpointTuple } from '@langchain/langgraph';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';

/**
 * De onde vem o histórico de uma thread — SEMPRE somente leitura.
 *
 * O `voltar-no-tempo` lê os checkpoints reais da Sofia, mas nunca escreve neles. A garantia tem três camadas:
 *  1. `SaverSomenteLeitura`: `put`, `putWrites` e `deleteThread` estouram (e contam a tentativa);
 *  2. o `PostgresSaver` NUNCA chama `setup()` (que faz CREATE/INSERT de migração) e a conexão nasce com
 *     `default_transaction_read_only=on` (`urlSomenteLeitura`);
 *  3. nenhum nó executa nada: o grafo de leitura só decodifica snapshots; o checkpoint real só serve de fonte.
 */

export class EscritaNegadaError extends Error {
  constructor(operacao: string) {
    super(`voltar-no-tempo: ${operacao} no checkpointer real é proibido (a fonte é somente leitura)`);
    this.name = 'EscritaNegadaError';
  }
}

type Leitor = Pick<BaseCheckpointSaver, 'getTuple' | 'list'>;

export class SaverSomenteLeitura extends BaseCheckpointSaver {
  /** Quantas vezes alguém tentou escrever (o teste exige 0 depois de uma re-execução inteira). */
  tentativasDeEscrita = 0;
  /** Só a fonte Postgres tem: confere que a conexão NÃO aceita escrita (estoura se aceitar). */
  provarSomenteLeitura?: () => Promise<void>;

  constructor(private readonly leitor: Leitor) {
    super();
  }

  getTuple(config: RunnableConfig): Promise<CheckpointTuple | undefined> {
    return this.leitor.getTuple(config);
  }

  list(...args: Parameters<BaseCheckpointSaver['list']>): ReturnType<BaseCheckpointSaver['list']> {
    return this.leitor.list(...args);
  }

  async put(): Promise<RunnableConfig> {
    this.tentativasDeEscrita++;
    throw new EscritaNegadaError('put');
  }

  async putWrites(): Promise<void> {
    this.tentativasDeEscrita++;
    throw new EscritaNegadaError('putWrites');
  }

  async deleteThread(): Promise<void> {
    this.tentativasDeEscrita++;
    throw new EscritaNegadaError('deleteThread');
  }
}

/** A mesma URL com `options=-c default_transaction_read_only=on`: o Postgres recusa qualquer escrita desta conexão. Pura. */
export function urlSomenteLeitura(url: string): string {
  const u = new URL(url);
  const atual = u.searchParams.get('options') ?? '';
  if (!/default_transaction_read_only\s*=\s*on/.test(atual)) {
    u.searchParams.set('options', `${atual} -c default_transaction_read_only=on`.trim());
  }
  return u.toString();
}

/**
 * Recusa-se a seguir se o banco da sessão não é somente leitura (`default_transaction_read_only=on` na conexão, no usuário ou no banco, ou uma réplica).
 * `consultar` devolve o valor de `show default_transaction_read_only` e o de `select pg_is_in_recovery()`. Falhar ALTO: sem prova, não roda.
 */
export async function exigirBancoSomenteLeitura(consultar: () => Promise<{ somenteLeitura: string; emRecuperacao: boolean }>): Promise<void> {
  const r = await consultar();
  if (r.somenteLeitura !== 'on' && !r.emRecuperacao) {
    throw new Error(
      'voltar-no-tempo: o banco da conexão aceita escrita. Aponte VNT_DATABASE_URL/DATABASE_URL para uma réplica ou use `?options=-c default_transaction_read_only=on` / `ALTER DATABASE … SET default_transaction_read_only = on`.',
    );
  }
}

/** O checkpointer de produção (ou de uma réplica), só leitura. Não chama `setup()`. */
export function saverPostgresSomenteLeitura(connString: string): SaverSomenteLeitura {
  const pg = PostgresSaver.fromConnString(urlSomenteLeitura(connString));
  const saver = new SaverSomenteLeitura(pg);
  // `pool` é privado na tipagem do PostgresSaver; só o usamos para DOIS selects de conferência (nunca para escrever)
  const pool = (pg as unknown as { pool: { query(sql: string): Promise<{ rows: Array<Record<string, unknown>> }> } }).pool;
  saver.provarSomenteLeitura = () =>
    exigirBancoSomenteLeitura(async () => {
      const a = await pool.query('show default_transaction_read_only');
      const b = await pool.query('select pg_is_in_recovery() as r');
      return { somenteLeitura: String(a.rows[0]?.default_transaction_read_only ?? ''), emRecuperacao: Boolean(b.rows[0]?.r) };
    });
  return saver;
}

// ---------------------------------------------------------------------------------------------------------------------
// Dump em JSON (lido pelo `ssh + psql` de leitura da operação): as 3 tabelas do checkpointer de UMA thread.
// ---------------------------------------------------------------------------------------------------------------------

export interface DumpDaThread {
  thread_id: string;
  checkpoints: Array<{
    checkpoint_ns: string;
    checkpoint_id: string;
    parent_checkpoint_id: string | null;
    checkpoint: Record<string, unknown>;
    metadata: Record<string, unknown>;
  }>;
  /** `blob` em base64; `null` quando o canal estava vazio. */
  blobs: Array<{ checkpoint_ns: string; channel: string; version: string; type: string; blob: string | null }>;
  writes: Array<{ checkpoint_ns: string; checkpoint_id: string; task_id: string; idx: number; channel: string; type: string; blob: string | null }>;
}

/**
 * O SQL que exporta uma thread no formato de `DumpDaThread` — UM comando, para o `vps-ler-banco.sh` (BEGIN READ ONLY).
 * O id da thread vai entre aspas simples, com `'` dobrado: o valor sai de argumento de linha de comando.
 */
export function sqlDeExportacao(threadId: string): string {
  const t = threadId.replace(/'/g, "''");
  return [
    `select json_build_object('thread_id','${t}',`,
    `'checkpoints',(select coalesce(json_agg(json_build_object('checkpoint_ns',checkpoint_ns,'checkpoint_id',checkpoint_id,'parent_checkpoint_id',parent_checkpoint_id,'checkpoint',checkpoint,'metadata',metadata) order by checkpoint_id),'[]'::json) from checkpoints where thread_id='${t}'),`,
    `'blobs',(select coalesce(json_agg(json_build_object('checkpoint_ns',checkpoint_ns,'channel',channel,'version',version,'type',type,'blob',encode(blob,'base64'))),'[]'::json) from checkpoint_blobs where thread_id='${t}'),`,
    `'writes',(select coalesce(json_agg(json_build_object('checkpoint_ns',checkpoint_ns,'checkpoint_id',checkpoint_id,'task_id',task_id,'idx',idx,'channel',channel,'type',type,'blob',encode(blob,'base64')) order by checkpoint_id,task_id,idx),'[]'::json) from checkpoint_writes where thread_id='${t}'))`,
  ].join('');
}

const bytes = (b64: string | null): Uint8Array => (b64 ? new Uint8Array(Buffer.from(b64, 'base64')) : new Uint8Array());

/** Lê o dump com a MESMA decodificação do PostgresSaver (`serde.loadsTyped`), sem banco. */
export class SaverDeDump extends BaseCheckpointSaver {
  constructor(private readonly dump: DumpDaThread) {
    super();
  }

  private async montar(linha: DumpDaThread['checkpoints'][number]): Promise<CheckpointTuple> {
    const versoes = (linha.checkpoint.channel_versions ?? {}) as Record<string, string | number>;
    const channel_values: Record<string, unknown> = {};
    for (const [canal, versao] of Object.entries(versoes)) {
      const b = this.dump.blobs.find(
        (x) => x.checkpoint_ns === linha.checkpoint_ns && x.channel === canal && String(x.version) === String(versao),
      );
      if (!b || b.type === 'empty') continue;
      channel_values[canal] = await this.serde.loadsTyped(b.type, bytes(b.blob));
    }
    const pendingWrites = await Promise.all(
      this.dump.writes
        .filter((w) => w.checkpoint_ns === linha.checkpoint_ns && w.checkpoint_id === linha.checkpoint_id)
        .map(async (w) => [w.task_id, w.channel, await this.serde.loadsTyped(w.type, bytes(w.blob))] as [string, string, unknown]),
    );
    const cp = { ...linha.checkpoint, channel_values } as unknown as Checkpoint;
    return {
      config: { configurable: { thread_id: this.dump.thread_id, checkpoint_ns: linha.checkpoint_ns, checkpoint_id: linha.checkpoint_id } },
      checkpoint: cp,
      metadata: linha.metadata as never,
      parentConfig: linha.parent_checkpoint_id
        ? { configurable: { thread_id: this.dump.thread_id, checkpoint_ns: linha.checkpoint_ns, checkpoint_id: linha.parent_checkpoint_id } }
        : undefined,
      pendingWrites: pendingWrites as never,
    };
  }

  async getTuple(config: RunnableConfig): Promise<CheckpointTuple | undefined> {
    const { thread_id, checkpoint_ns = '', checkpoint_id } = config.configurable ?? {};
    if (thread_id !== this.dump.thread_id) return undefined;
    const doNs = this.dump.checkpoints.filter((c) => c.checkpoint_ns === checkpoint_ns);
    const linha = checkpoint_id
      ? doNs.find((c) => c.checkpoint_id === checkpoint_id)
      : [...doNs].sort((a, b) => (a.checkpoint_id < b.checkpoint_id ? 1 : -1))[0];
    return linha ? this.montar(linha) : undefined;
  }

  async *list(config: RunnableConfig, options?: { limit?: number; before?: RunnableConfig }): AsyncGenerator<CheckpointTuple> {
    const { thread_id, checkpoint_ns } = config.configurable ?? {};
    if (thread_id !== this.dump.thread_id) return;
    const antes = options?.before?.configurable?.checkpoint_id as string | undefined;
    const linhas = this.dump.checkpoints
      .filter((c) => (checkpoint_ns === undefined || checkpoint_ns === null || c.checkpoint_ns === checkpoint_ns) && (!antes || c.checkpoint_id < antes))
      .sort((a, b) => (a.checkpoint_id < b.checkpoint_id ? 1 : -1))
      .slice(0, options?.limit ?? undefined);
    for (const l of linhas) yield this.montar(l);
  }

  async put(): Promise<RunnableConfig> {
    throw new EscritaNegadaError('put (dump)');
  }
  async putWrites(): Promise<void> {
    throw new EscritaNegadaError('putWrites (dump)');
  }
  async deleteThread(): Promise<void> {
    throw new EscritaNegadaError('deleteThread (dump)');
  }
}

/** O dump envolvido na mesma trava do Postgres: quem usa a fonte não sabe a diferença. */
export function saverDeDump(dump: DumpDaThread): SaverSomenteLeitura {
  return new SaverSomenteLeitura(new SaverDeDump(dump));
}
