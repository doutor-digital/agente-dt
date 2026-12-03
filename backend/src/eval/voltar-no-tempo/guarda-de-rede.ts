import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';

/**
 * Cinto de segurança do processo do `voltar-no-tempo`: só os hosts da lista (os provedores de IA) recebem HTTP. Qualquer outro —
 * Kommo, franquia, Chatwoot, Kapso — estoura antes de sair da máquina, mesmo que um dia alguém ligue uma ferramenta de verdade por engano.
 *
 * Cobre `fetch` (axios usa `http`/`https`, que também são trocados). Melhor esforço: um cliente criado ANTES de `instalarGuardaDeRede` que guardou
 * a função original (ou um `undici` importado direto) não é visto — o CLI instala a guarda antes de importar o compositor e as ferramentas. A garantia
 * principal é a de `repetir.ts` (nenhuma ferramenta executa); isto é o cinto de segurança. Banco de dados é TCP puro e não passa por aqui: a garantia dele é a
 * conexão somente leitura (fonte.ts / `exigirBancoSomenteLeitura`).
 */

export class RedeBloqueadaError extends Error {
  constructor(host: string) {
    super(`voltar-no-tempo: saída HTTP para «${host}» bloqueada (só os provedores de IA são permitidos)`);
    this.name = 'RedeBloqueadaError';
  }
}

export interface GuardaDeRede {
  /** Hosts que tentaram sair e foram barrados. */
  bloqueadas: string[];
  /** Hosts liberados que foram chamados. */
  liberadas: string[];
  desinstalar(): void;
}

function hostDe(entrada: unknown): string {
  try {
    if (typeof entrada === 'string') return new URL(entrada).hostname;
    if (entrada instanceof URL) return entrada.hostname;
    const o = entrada as { url?: string; hostname?: string; host?: string } | undefined;
    if (o?.url) return new URL(o.url).hostname;
    return (o?.hostname ?? o?.host ?? '').split(':')[0];
  } catch {
    return '';
  }
}

export function instalarGuardaDeRede(permitidos: readonly string[]): GuardaDeRede {
  const bloqueadas: string[] = [];
  const liberadas: string[] = [];
  const confere = (host: string) => {
    if (permitidos.some((p) => host === p || host.endsWith(`.${p}`))) {
      liberadas.push(host);
      return;
    }
    bloqueadas.push(host || '(desconhecido)');
    throw new RedeBloqueadaError(host || '(desconhecido)');
  };

  const fetchOriginal = globalThis.fetch;
  // async: quem usa `fetch` espera uma promessa rejeitada, não uma exceção síncrona
  globalThis.fetch = (async (entrada: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    confere(hostDe(entrada));
    return fetchOriginal(entrada, init);
  }) as typeof fetch;

  const originais = { hr: http.request, hg: http.get, sr: https.request, sg: https.get };
  const embrulhar = <T extends (...a: never[]) => unknown>(original: T): T =>
    ((...a: unknown[]) => {
      const primeiro = a[0];
      // request(url|options, ...): o host vem do 1º argumento; request(url, options) também
      confere(hostDe(primeiro) || hostDe(a[1]));
      return (original as unknown as (...x: unknown[]) => unknown)(...a);
    }) as unknown as T;
  http.request = embrulhar(originais.hr);
  http.get = embrulhar(originais.hg);
  https.request = embrulhar(originais.sr);
  https.get = embrulhar(originais.sg);
  syncBuiltinESMExports(); // `import { request } from 'node:https'` também enxerga a troca

  return {
    bloqueadas,
    liberadas,
    desinstalar() {
      globalThis.fetch = fetchOriginal;
      http.request = originais.hr;
      http.get = originais.hg;
      https.request = originais.sr;
      https.get = originais.sg;
      syncBuiltinESMExports();
    },
  };
}

/** Os hosts dos provedores de IA que a re-execução pode chamar. */
export const HOSTS_DE_IA = ['api.openai.com', 'api.anthropic.com', 'generativelanguage.googleapis.com'] as const;
