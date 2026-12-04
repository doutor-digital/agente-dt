/**
 * A última porta do simulador da clínica: DENTRO da simulação nenhuma chamada de rede que ESCREVE sai do processo.
 *
 * Por que existe, se as ferramentas e o cliente do Kommo já são simulados: o grafo de produção dispara muita coisa pelas beiradas
 * (aviso no Telegram, tarefa para a equipe, aviso por WhatsApp, Asaas). Conferir cada chamador uma vez é opinião; recusar a saída na
 * rede é prova. A regra é a mais curta que serve: dentro da simulação só passam (1) os provedores de modelo — a Sofia precisa pensar —
 * e (2) leituras (GET/HEAD/OPTIONS, e o POST `/search` da franquia, que só consulta). Qualquer outra escrita lança `ToqueNoMundoReal`.
 * Fora da simulação a guarda é transparente: uma consulta ao `AsyncLocalStorage` e a chamada original.
 *
 * Cobre `fetch` (o SDK da OpenAI/Anthropic/Google e o que o código chama direto) e `http`/`https.request` (o axios, que o Kommo, a
 * franquia, o Asaas e o Telegram usam). Não cobre o banco: escrita no banco da simulação é impedida na origem (ver `graph.ts`).
 */
import http from 'node:http';
import https from 'node:https';
import { contextoDaSimulacao, emSimulacao, registrarEfeitoBloqueado, ToqueNoMundoReal } from './contexto.js';

/**
 * Onde ficam os modelos que a Sofia usa. A chamada ao modelo é o ÚNICO custo real de um teste.
 * `SIMULACAO_HOSTS_LIBERADOS` (abaixo) vale pelo mesmo motivo e só serve para um MODELO (ex.: o servidor local de um teste): qualquer método passa para
 * esses hosts. Nunca ponha ali um host que também escreve (Kommo, franquia, Asaas, Evolution).
 */
const HOSTS_DE_MODELO = new Set(['api.openai.com', 'api.anthropic.com', 'generativelanguage.googleapis.com']);

const METODOS_DE_LEITURA = new Set(['GET', 'HEAD', 'OPTIONS']);

function hostsExtras(): Set<string> {
  return new Set(
    (process.env.SIMULACAO_HOSTS_LIBERADOS ?? '')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  );
}

export type DecisaoDeSaida = { ok: true } | { ok: false; motivo: string };

/** PURA: esta saída de rede é permitida dentro da simulação? */
export function decidirSaida(a: { host: string; metodo: string; caminho: string; hostDaFranquia?: string }): DecisaoDeSaida {
  const host = a.host.toLowerCase().replace(/:\d+$/, '');
  const metodo = a.metodo.toUpperCase();
  if (HOSTS_DE_MODELO.has(host) || hostsExtras().has(host)) return { ok: true };
  if (METODOS_DE_LEITURA.has(metodo)) return { ok: true };
  // a franquia consulta agenda e cadastro por POST …/search: é leitura (o cliente a trata como idempotente). SÓ para o host da franquia desta unidade:
  // um POST …/search em qualquer outro servidor (Kommo, Asaas, Evolution…) não é a consulta que conhecemos, e passaria.
  const caminho = a.caminho.split('?')[0].replace(/\/+$/, '');
  const franquia = a.hostDaFranquia?.toLowerCase().replace(/:\d+$/, '');
  if (metodo === 'POST' && /\/search$/.test(caminho) && franquia && host === franquia) return { ok: true };
  return { ok: false, motivo: `${metodo} ${host}${caminho}` };
}

function recusar(motivo: string): never {
  registrarEfeitoBloqueado('rede', motivo);
  throw new ToqueNoMundoReal('rede', motivo);
}

function conferir(a: { host: string; metodo: string; caminho: string }): void {
  const contexto = contextoDaSimulacao();
  if (!contexto) return;
  const d = decidirSaida({ ...a, hostDaFranquia: contexto.hostDaFranquia });
  if (!d.ok) recusar(d.motivo);
}

/** Extrai host/método/caminho dos argumentos de `http.request(...)` (url ou opções, opções, callback). */
export function destinoDoRequest(protocolo: 'http:' | 'https:', args: unknown[]): { host: string; metodo: string; caminho: string } {
  const [a, b] = args;
  let opcoes: Record<string, unknown> = {};
  let url: URL | null = null;
  if (typeof a === 'string') url = safeUrl(a, protocolo);
  else if (a instanceof URL) url = a;
  else if (a && typeof a === 'object') opcoes = a as Record<string, unknown>;
  if (b && typeof b === 'object' && typeof b !== 'function') opcoes = { ...opcoes, ...(b as Record<string, unknown>) };
  const host = String(opcoes.hostname ?? opcoes.host ?? url?.hostname ?? 'desconhecido');
  const metodo = String(opcoes.method ?? 'GET');
  const caminho = String(opcoes.path ?? (url ? url.pathname + url.search : '/'));
  return { host, metodo, caminho };
}

function safeUrl(s: string, protocolo: string): URL | null {
  try {
    return new URL(s);
  } catch {
    try {
      return new URL(s, `${protocolo}//localhost`);
    } catch {
      return null;
    }
  }
}

let instalada = false;

/** A guarda já foi instalada neste processo? `rodarSimulacaoDaClinica` recusa rodar sem ela (falha fechada: o Kommo simulado e os curtos-circuitos não cobrem Asaas, Evolution e a franquia). */
export function guardaInstalada(): boolean {
  return instalada;
}

/** Instala a guarda uma vez por processo. Idempotente. Chame no começo do boot, antes de criar qualquer cliente HTTP. */
export function instalarGuardaDeRede(): void {
  if (instalada) return;
  instalada = true;

  for (const [modulo, protocolo] of [
    [http, 'http:'],
    [https, 'https:'],
  ] as const) {
    const mod = modulo as unknown as { request: (...a: unknown[]) => unknown; get: (...a: unknown[]) => unknown };
    const request = mod.request;
    const get = mod.get;
    mod.request = function patchedRequest(this: unknown, ...args: unknown[]) {
      if (emSimulacao()) conferir(destinoDoRequest(protocolo, args));
      return request.apply(this, args);
    };
    mod.get = function patchedGet(this: unknown, ...args: unknown[]) {
      // `get` é sempre leitura (o Node força o método), mas a conferência é a mesma: o host importa para o modelo
      if (emSimulacao()) conferir({ ...destinoDoRequest(protocolo, args), metodo: 'GET' });
      return get.apply(this, args);
    };
  }

  const fetchOriginal = globalThis.fetch;
  if (typeof fetchOriginal === 'function') {
    globalThis.fetch = function patchedFetch(this: unknown, input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) {
      if (emSimulacao()) {
        try {
          const req = typeof input === 'object' && 'url' in (input as object) ? (input as Request) : null;
          const url = new URL(req ? req.url : String(input));
          conferir({ host: url.hostname, metodo: init?.method ?? req?.method ?? 'GET', caminho: url.pathname });
        } catch (err) {
          return Promise.reject(err);
        }
      }
      return fetchOriginal.call(this, input, init);
    } as typeof fetch;
  }
}
