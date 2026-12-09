#!/usr/bin/env node
/**
 * Tira o token da Meta (Ads) do `cfg` e do log de falha, nos fluxos «DD · Rastreio CTWA» VIVOS.
 *
 * O problema (medido 08/12): o nó «Config» põe `tokenAds` dentro de `cfg`, e `cfg` viaja em TODO item do fluxo. Resultado:
 *  - o histórico de execuções do n8n (retenção de 14 dias, EXECUTIONS_DATA_MAX_AGE=336) guarda o token em texto puro:
 *    3.224 execuções hoje, em 17 dos 18 fluxos que têm execução guardada (Bebedouro tem token vazio);
 *  - o nó «Log — falha na Kommo» grava `JSON.stringify($json)` e o `$json` de um nó que falhou carrega o item inteiro, `cfg` inclusive:
 *    ctwa_logs id 230136 (07/12, Trauma) tem o token em texto puro.
 *
 * O conserto: o único nó que usa o token («Resolver anuncio (Graph API)») passa a ler a MESMA expressão de `$env` direto, sem passar por
 * item nem por json; `tokenAds` sai do `cfg`; o log de falha derruba, em qualquer profundidade, chaves com nome de token/segredo.
 * Qualquer outro nó que leia `cfg.tokenAds` (o nó de reserva do reserva-ads.mjs) também passa a ler `$env`. A expressão de cada unidade
 * (`$env.META_ADS_TOKEN_<UNIDADE> || $env.META_ADS_TOKEN || ''`) é lida do próprio Config da unidade: nunca se inventa token de outra.
 *
 * É patch sobre a EXPORTAÇÃO VIVA, como o reserva-ads.mjs. NÃO regerar fluxo com build-unidades.mjs: o gerador tem o «Avaliar busca» antigo.
 * Idempotente. Ordem com o reserva-ads.mjs: tanto faz (o reserva-ads aceita o Config já limpo); se o de reserva for aplicado DEPOIS deste,
 * o nó de reserva volta a ler `cfg.tokenAds` (vazio): rode este de novo para ele ler o $env.
 *
 * Uso (só arquivos locais; nada vai ao n8n sem --put, e quem aplica é o João):
 *   node tirar-token-do-cfg.mjs --entrada <pasta com os JSON exportados> --saida <pasta> [--so <id>] [--put [--incluir-parados]]
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { aplicarNoN8n } from '../../lib-n8n-put.mjs';
import { FLUXOS_PERMITIDOS as DOS_17 } from './reserva-ads.mjs';

/** LISTA FECHADA: os 21 fluxos «DD · Rastreio CTWA» do n8n (os 17 do reserva-ads + Trauma, Magalhães, Petrópolis e Timbó). Qualquer outro id é recusado. */
export const FLUXOS_PERMITIDOS = Object.freeze({
  ...DOS_17,
  '2p7jyjdK5bu4J3iX': 'Instituto Trauma', cZZa95zy5u50SFAt: 'Magalhães Advocacia', VeNPwjuOIYgbapdV: 'Petrópolis', P4H8290pOc1eoiw5: 'Timbó',
});

export const NO_GRAPH = 'Resolver anuncio (Graph API)';
export const NO_LOG_FALHA = 'Log — falha na Kommo';

/**
 * Nome de chave que o log de falha NÃO grava: `token`, `tokenAds`, `access_token`, `authorization`, `apiKey`/`x-api-key`, `secret`, `password`, `senha`,
 * `kommoToken`/`webhookSecret` (sufixo), `*_token`, `token_*`; NÃO pega palavras comuns que só contêm o trecho no meio («secretaria», «tokenizer»).
 * Fica como texto porque vai dentro da expressão do n8n.
 */
export const REGEX_SEGREDO = '/^(token|tokenads|accesstoken|access_token|authorization|api[-_]?key|secret|clientsecret|appsecret|password|senha)$|(^|_|-)(token|secret)(_|-|$)|(token|secret|api[-_]?key)$/i';
/** Segunda camada: valor com cara de token da Meta («EAA...») sai do texto mesmo que a chave tenha outro nome (ex.: URL de erro com access_token=). */
export const REPLACER_SEM_SEGREDO = `(k, v) => (${REGEX_SEGREDO}.test(k) ? undefined : (typeof v === 'string' ? v.replace(/EAA[A-Za-z0-9]{20,}/g, '[token]') : v))`;

const EXPR_TOKEN = /^(\$env\.META_ADS_TOKEN_[A-Z0-9_]+ \|\| )?\$env\.META_ADS_TOKEN \|\| ''$/;
const LINHA_TOKEN = /^[ \t]*tokenAds: (.+),[ \t]*$/m;
/** O comentário que acompanha a linha em todos os fluxos medidos em 08/12; sai junto (não vira comentário solto). */
const COMENTARIO_ANTIGO = `  // Token de leitura de Ads (ads_read + business_management). Sem ele o nó do
  // Graph responde erro e a atribuicao fica so com o id do anuncio — foi o que
  // aconteceu por 712 execucoes, com a credencial apagada e ninguem vendo.
`;

function no(wf, nome) {
  const n = wf.nodes.find((x) => x.name === nome);
  if (!n) throw new Error(`nó não encontrado: ${nome}`);
  return n;
}

/** Troca `cfg.tokenAds` por `(expr)` em todo texto dos parâmetros de um nó (menos o Config). `$json.cfg.tokenAds` vira `(expr)` inteiro. */
function trocarUsos(valor, expr) {
  if (typeof valor === 'string') return valor.replace(/\$json\.cfg\.tokenAds/g, () => `(${expr})`).replace(/\bcfg\.tokenAds\b/g, () => `(${expr})`);
  if (Array.isArray(valor)) return valor.map((v) => trocarUsos(v, expr));
  if (valor && typeof valor === 'object') return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, trocarUsos(v, expr)]));
  return valor;
}

/** Devolve uma CÓPIA do fluxo sem o token no cfg e sem segredo no log de falha. Idempotente. */
export function semTokenNoCfg(wf) {
  if (!Object.hasOwn(FLUXOS_PERMITIDOS, wf.id)) {
    throw new Error(`fluxo ${wf.id} (${wf.name}) fora da lista fechada dos 21 — recuso`);
  }
  const novo = JSON.parse(JSON.stringify(wf));

  // 1) a expressão do token desta unidade: do Config (antes do patch) ou do nó do Graph (depois)
  const config = no(novo, 'Config');
  const graph = no(novo, NO_GRAPH);
  const params = graph.parameters?.queryParameters?.parameters;
  const pToken = params?.find((p) => p.name === 'access_token');
  if (!pToken) throw new Error('nó do Graph sem o parâmetro access_token — fluxo diferente do esperado');
  let expr;
  const linha = LINHA_TOKEN.exec(config.parameters.jsCode);
  if (linha) {
    expr = linha[1].trim();
    if (!EXPR_TOKEN.test(expr)) throw new Error(`Config.tokenAds com expressão inesperada (${expr.slice(0, 60)}) — recuso`);
    if (pToken.value !== '={{ $json.cfg.tokenAds }}') throw new Error(`access_token do Graph com valor inesperado (${String(pToken.value).slice(0, 60)}) — recuso`);
  } else {
    const m = /^=\{\{ (.+) \}\}$/.exec(String(pToken.value));
    if (!m || !EXPR_TOKEN.test(m[1])) throw new Error('Config sem tokenAds e Graph sem expressão de $env: não sei de onde vem o token — recuso');
    expr = m[1]; // já aplicado
  }

  // 2) Config: tokenAds sai do cfg
  if (linha) {
    const semComentario = config.parameters.jsCode.replace(COMENTARIO_ANTIGO + linha[0], () => linha[0]);
    config.parameters.jsCode = semComentario.replace(LINHA_TOKEN, () => '  // tokenAds NÃO fica no cfg: o cfg viaja em todo item e é gravado no histórico de execuções do n8n. O nó do Graph lê o $env direto.');
  }
  // 3) Graph e qualquer outro nó que lia cfg.tokenAds passam a ler o $env
  pToken.value = `={{ ${expr} }}`;
  for (const n of novo.nodes) {
    if (n.name === 'Config' || n.name === NO_GRAPH) continue;
    n.parameters = trocarUsos(n.parameters, expr);
  }
  // 4) log de falha sem segredo
  const logFalha = no(novo, NO_LOG_FALHA);
  const qr = logFalha.parameters?.options?.queryReplacement ?? '';
  if (!qr.includes('JSON.stringify($json, (k, v)') ) {
    if (!qr.includes('JSON.stringify($json)')) throw new Error('âncora do log de falha não encontrada — recuso');
    logFalha.parameters.options.queryReplacement = qr.replace('JSON.stringify($json)', () => `JSON.stringify($json, ${REPLACER_SEM_SEGREDO})`);
  }
  // 5) prova: nenhum resto de tokenAds fora do comentário
  const resto = JSON.stringify(novo.nodes).replace(/tokenAds NÃO fica no cfg/g, '').includes('tokenAds');
  if (resto) throw new Error('ainda há referência a tokenAds depois do patch — recuso');
  return novo;
}

const FLAGS = new Set(['--entrada', '--saida', '--so', '--put', '--incluir-parados']);

async function principal(argv) {
  for (const a of argv.filter((x) => x.startsWith('--'))) if (!FLAGS.has(a)) throw new Error(`argumento desconhecido: ${a} (use --flag valor, sem "=")`);
  const arg = (nome) => { const i = argv.indexOf(nome); return i >= 0 ? argv[i + 1] : null; };
  const entrada = arg('--entrada');
  const saida = arg('--saida');
  if (!entrada || !saida) throw new Error('uso: node tirar-token-do-cfg.mjs --entrada <pasta> --saida <pasta> [--so <id>] [--put [--incluir-parados]]');
  if (resolve(entrada) === resolve(saida)) throw new Error('--entrada e --saida precisam ser pastas DIFERENTES (a entrada é o backup/rollback)');
  for (const f of ['--so', '--entrada', '--saida']) {
    if (argv.includes(f) && (!arg(f) || arg(f).startsWith('--'))) throw new Error(`${f} precisa de um valor`);
  }
  const so = arg('--so');
  if (so && !Object.hasOwn(FLUXOS_PERMITIDOS, so)) throw new Error(`--so ${so}: não é um dos 21 ids permitidos`);
  const lidos = readdirSync(entrada).filter((x) => x.endsWith('.json')).map((f) => ({ arquivo: f, original: JSON.parse(readFileSync(resolve(entrada, f), 'utf8')) }));
  const vistos = new Set();
  for (const { arquivo, original } of lidos) {
    if (vistos.has(original.id)) throw new Error(`${arquivo}: fluxo ${original.id} repetido na pasta de entrada`);
    vistos.add(original.id);
  }
  if (so && !vistos.has(so)) throw new Error(`--so ${so}: esse fluxo não está na pasta de entrada`);
  const faltam = so ? [] : Object.entries(FLUXOS_PERMITIDOS).filter(([id]) => !vistos.has(id)).map(([, n]) => n);
  if (faltam.length) console.log(`aviso: ${faltam.length} dos 21 não estão na entrada (${faltam.join(', ')}) — esses continuam com o token no histórico`);
  const fluxos = lidos.filter(({ original }) => !so || original.id === so).map(({ arquivo, original }) => ({ arquivo, original, novo: semTokenNoCfg(original) }));
  if (argv.includes('--incluir-parados') && !argv.includes('--put')) throw new Error('--incluir-parados só faz sentido com --put');
  if (argv.includes('--put') && !fluxos.length) throw new Error('--put com a pasta de entrada vazia: exporte os fluxos antes. Nada foi aplicado.');
  mkdirSync(saida, { recursive: true });
  for (const { arquivo, original, novo } of fluxos) {
    writeFileSync(resolve(saida, arquivo), `${JSON.stringify(novo, null, 2)}\n`);
    console.log(`gerado   ${arquivo} (${original.name})`);
  }
  if (argv.includes('--put')) console.log(`APLICADO ${(await aplicarNoN8n(fluxos, { incluirParados: argv.includes('--incluir-parados') })).length} fluxos`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
}
