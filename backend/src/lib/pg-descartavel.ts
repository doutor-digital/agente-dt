import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

/**
 * Garante que um contêiner de Postgres descartável de TESTE seja removido mesmo quando o processo morre no meio (Ctrl+C,
 * timeout da suíte, SIGKILL): `after()` não roda nesses casos e o contêiner ficava de pé na máquina.
 *
 *  - saída normal, SIGINT e SIGTERM: remove na hora;
 *  - SIGKILL (nada roda no processo): um vigia separado, desligado do processo, espera o PID sumir e remove o contêiner.
 *
 * Só para arquivos de teste. Chame logo depois do `docker run`.
 */
export function protegerContainer(nome: string): void {
  const remover = () => {
    spawnSync('docker', ['rm', '-f', nome], { stdio: 'ignore' });
  };
  process.once('exit', remover);
  for (const sinal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(sinal, () => {
      remover();
      process.exit(sinal === 'SIGINT' ? 130 : 143);
    });
  }
  const vigia = spawn('sh', ['-c', `while kill -0 ${process.pid} 2>/dev/null; do sleep 2; done; docker rm -f ${nome} >/dev/null 2>&1`], {
    detached: true,
    stdio: 'ignore',
  });
  vigia.unref();
}

export interface PostgresDescartavel {
  nome: string;
  porta: string;
  /** Roda SQL num banco do contêiner, por TCP (`-h 127.0.0.1`), e devolve a saída. */
  psql(sql: string, banco?: string): string;
  /** URL de conexão do host para um banco do contêiner. */
  url(banco?: string): string;
}

/**
 * Sobe um Postgres descartável e só devolve quando ele ATENDE POR TCP.
 *
 * A imagem do postgres sobe primeiro um servidor TEMPORÁRIO do init (só no socket Unix, `listen_addresses=''`), desliga e sobe o
 * definitivo. Um `select 1` pelo socket passa no temporário, e a próxima consulta cai em "the database system is shutting
 * down" — era o teste que passava 1 em 4. O servidor definitivo é o único que escuta em 127.0.0.1, então a prontidão e todo
 * `psql` daqui vão por TCP, dentro do contêiner.
 */
export async function subirPostgresDescartavel(prefixo: string, argsDoServidor: string[] = []): Promise<PostgresDescartavel> {
  const nome = `${prefixo}-${randomUUID().slice(0, 8)}`;
  execFileSync('docker', ['run', '-d', '--rm', '--name', nome, '-e', 'POSTGRES_PASSWORD=x', '-p', '127.0.0.1::5432', 'postgres:16-alpine', ...argsDoServidor], {
    stdio: 'ignore',
  });
  protegerContainer(nome);
  const psql = (sql: string, banco = 'postgres') =>
    execFileSync('docker', ['exec', '-i', '-e', 'PGPASSWORD=x', nome, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-d', banco, '-v', 'ON_ERROR_STOP=1', '-qAt'], {
      input: sql,
    })
      .toString()
      .trim();
  try {
    for (let i = 0; ; i++) {
      if (spawnSync('docker', ['exec', '-e', 'PGPASSWORD=x', nome, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-tAc', 'select 1'], { stdio: 'ignore' }).status === 0) break;
      if (i > 120) throw new Error('postgres descartável não subiu em 60 s');
      await new Promise((r) => setTimeout(r, 500));
    }
    const porta = execFileSync('docker', ['port', nome, '5432/tcp']).toString().trim().split('\n')[0].split(':').pop() ?? '';
    return { nome, porta, psql, url: (banco = 'postgres') => `postgresql://postgres:x@127.0.0.1:${porta}/${banco}` };
  } catch (err) {
    spawnSync('docker', ['rm', '-f', nome], { stdio: 'ignore' });
    throw err;
  }
}
