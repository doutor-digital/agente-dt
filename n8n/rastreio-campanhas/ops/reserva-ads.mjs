#!/usr/bin/env node
/**
 * Segunda chance para o nome da campanha: token de reserva na consulta ao Graph.
 *
 * O problema (medido 07/12/2026): o nó "Resolver anuncio (Graph API)" consulta o anúncio com o token
 * da PRÓPRIA unidade. Quando o anúncio pertence a outra conta de anúncios (a campanha da rede
 * «CAMPEÕES DA REDE» / «🎯 LEADS», criada na conta da Araguaína) o Graph responde 400 «does not exist, cannot
 * be loaded due to missing permissions», e o Bebedouro tem o token com a sessão invalidada. O fluxo segue
 * "com sucesso" — grava o ID do anúncio e deixa campanha, conjunto e nome vazios, sem uma falha sequer no log.
 * 08/12: `META_ADS_TOKEN_REDE` NÃO existe nos serviços do n8n e `META_ADS_TOKEN` está invalidado (401); só `META_ADS_TOKEN_ARAGUAINA`
 * lê esses anúncios (conta de anúncios da Araguaína), por isso ele entra na lista de reserva — sem env nova e sem reinício do n8n.
 * Em 25/11–07/12: 267 cartões (Bebedouro 110, Imperatriz 69, Açailândia 37, Balsas 28, Boituva 19, Porto 3, Rio Verde 1).
 *
 * A correção: um nó novo entre o Graph e o "Normalizar atribuicao". Só age no item que voltou com erro:
 * tenta de novo com os tokens das envs `META_ADS_TOKEN_REDE`, `META_ADS_TOKEN_ARAGUAINA` e `META_ADS_TOKEN` (lidas dentro do nó, nunca
 * copiadas para o `cfg`, que é gravado em todo item e no histórico de execuções), um por vez, e devolve a primeira resposta com `id`. Se nenhum servir, devolve o item ORIGINAL — o mesmo
 * comportamento de hoje. Sai sempre 1 item por entrada, na mesma ordem (o "Normalizar" casa por índice).
 * O token vai no header Authorization, nunca na URL: mensagem de erro de HTTP costuma imprimir a URL.
 *
 * Uso (só arquivos locais; nada vai ao n8n sem --put, e quem aplica é o João):
 *   node reserva-ads.mjs --entrada <pasta com os JSON exportados> --saida <pasta> [--put [--incluir-parados]]
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { aplicarNoN8n } from '../../lib-n8n-put.mjs';

/**
 * LISTA FECHADA: os 17 fluxos "DD · Rastreio CTWA · <unidade>" das unidades Hérnia que entram neste conserto
 * (README de rastreio-campanhas, "Ids dos fluxos"). Qualquer outro id é recusado: Caxias e Petrópolis (fora
 * do escopo, IA suspensa), Instituto Trauma, Magalhães Advocacia, Timbó (cancelou em 25/11) e qualquer fluxo novo.
 * Conferido no n8n em 07/12: 21 fluxos "DD · Rastreio CTWA" ativos; os 4 de fora são Trauma, Magalhães, Petrópolis e
 * Timbó. Caxias não tem fluxo de rastreio.
 */
export const FLUXOS_PERMITIDOS = Object.freeze({
  '2bBAZljomcdn72n5': 'Araguaína', kyUteT0dasgmOWfd: 'Açailândia', '8CUvdGSlSOlBsCQv': 'Balsas', s0P0k4LgtE4ZowOn: 'Bebedouro',
  WVnjX7btih9keQkU: 'Boituva', byDObl5viTi7f0Su: 'Canaã', KYlwvjE89c1s6zsQ: 'Capivari', NkP8hCoipc3lrdfT: 'Cerquilho',
  '4T4HALkkLJtcNAY1': 'Imperatriz', eoiopbEAkLVYEOrF: 'Marabá', FMguVfgaBzRj5oih: 'Parauapebas', BNurr5MrqLCe39Tv: 'Porto Nacional',
  '6AXBn7s68UyLotuR': 'Rio Verde', QfBUEjUUSkzRTooz: 'Salto', HASTT3Gs5DrHgUyy: 'Serra', dM2abgE5y4ir2qGR: 'Tatuí', F6QHzoMgrUcGxsYt: 'Taubaté',
});

export const NO_GRAPH = 'Resolver anuncio (Graph API)';
export const NO_RESERVA = 'Resolver anuncio (token reserva)';
const NO_NORMALIZAR = 'Normalizar atribuicao';

/** O código do nó. `__FIELDS__` é trocado (como literal JSON) pelos mesmos campos do nó HTTP, para os dois nunca divergirem. */
export const CODIGO_RESERVA = `// Segunda chance do Graph: o token da unidade não enxerga anúncio de OUTRA conta (campanha da rede)
// ou está com a sessão invalidada. Só mexe em item que voltou com erro; o resto passa direto.
// Saída: 1 item por entrada, na mesma ordem (o próximo nó casa por índice).
const entradas = $input.all();
try {
  if (!this || !this.helpers || typeof this.helpers.httpRequest !== 'function') throw new Error('sem this.helpers.httpRequest neste n8n');
  const cfg = $('Config').first().json.cfg;
  const contexto = $('Contexto do anuncio').all();
  // Ordem: token da rede (se um dia existir), o da Araguaína (é a conta de anúncios das campanhas da rede; medido 08/12: ele lê 100% dos ids ...0119), o global.
  const reservas = [...new Set([$env.META_ADS_TOKEN_REDE, $env.META_ADS_TOKEN_ARAGUAINA, $env.META_ADS_TOKEN].filter((t) => t && t !== cfg.tokenAds))];
  const campos = __FIELDS__;
  const jaVistos = new Map();
  const saida = [];
  const URL_DO_GRAPH = /^https:[/][/]graph[.]facebook[.]com[/]v[0-9]+[.][0-9]+[/][0-9]+$/; // só consulta anúncio por id numérico: o token da rede não vai a outro caminho (sem barra invertida: este texto vive dentro de um template literal)
  const limite = Date.now() + 60000; // prazo total do nó: passou disso, devolve o que falta como veio
  const errosPorToken = [];

  for (let i = 0; i < entradas.length; i++) {
    const g = entradas[i].json || {};
    const ctx = (contexto[i] && contexto[i].json) || {};
    const url = ctx.urlGraph;
    // Post/reel orgânico (sem anúncio) falha no Graph de propósito: não gasta chamada nem arrisca marcar como anúncio.
    if (!g.error || !reservas.length || !url || !ctx.ehAnuncio || !URL_DO_GRAPH.test(url) || Date.now() > limite) { saida.push(entradas[i]); continue; }

    let achou = jaVistos.get(url);
    if (achou === undefined) {
      achou = null;
      for (const [k, token] of reservas.entries()) {
        try {
          const r = await this.helpers.httpRequest({
            method: 'GET', url, qs: { fields: campos }, headers: { Authorization: 'Bearer ' + token }, json: true, timeout: 10000,
          });
          if (r && r.id) { achou = r; break; }
        } catch (e) {
          // esse token também não enxerga: tenta o próximo. No log vai só o TIPO do erro de CADA token (a mensagem pode ter a URL)
          errosPorToken.push('reserva' + (k + 1) + '=' + String((e && e.response && e.response.status) || (e && e.cause && e.cause.response && e.cause.response.status) || (e && e.httpCode) || (e && e.statusCode) || (e && e.code) || (e && e.name) || 'erro').slice(0, 40));
        }
      }
      jaVistos.set(url, achou);
    }
    saida.push(achou ? { json: achou } : entradas[i]);
  }

  if (errosPorToken.length) console.log('reserva-ads: nenhum token de reserva serviu para algum anúncio (erros: ' + errosPorToken.slice(0, 6).join(', ') + ')');
  return saida;
} catch (e) {
  // qualquer falha inesperada (Config, contexto, env, helper ausente): devolve o lote INTACTO, como se este nó não existisse.
  // Sem isso o n8n trocaria o lote por um único item de erro e o Normalizar zeraria a campanha de todos.
  // Mas NÃO em silêncio: o motivo vai ao log e a cada item (campo reservaErro, sem URL nem token).
  const motivo = String((e && e.message) || e).slice(0, 120);
  console.log('reserva-ads: o nó não rodou (' + motivo + '); lote devolvido intacto');
  return entradas.map((it) => ({ ...it, json: { ...(it.json || {}), reservaErro: motivo } }));
}
`;

function no(wf, nome) {
  const n = wf.nodes.find((x) => x.name === nome);
  if (!n) throw new Error(`nó não encontrado: ${nome}`);
  return n;
}

/** Devolve uma CÓPIA do fluxo com o nó de reserva ligado. Idempotente. */
export function aplicarReservaAds(wf) {
  if (!Object.hasOwn(FLUXOS_PERMITIDOS, wf.id)) {
    throw new Error(`fluxo ${wf.id} (${wf.name}) fora da lista fechada dos 17 — recuso (Petrópolis, Trauma, Magalhães, Timbó e fluxos novos não entram; Caxias não tem fluxo)`);
  }
  const novo = JSON.parse(JSON.stringify(wf));

  // aceita o Config já limpo por tirar-token-do-cfg.mjs (o token então vem do $env no nó do Graph)
  if (!/tokenAds:|tokenAds NÃO fica no cfg/.test(no(novo, 'Config').parameters.jsCode)) throw new Error('Config sem tokenAds — fluxo diferente do esperado');

  const graph = no(novo, NO_GRAPH);
  const campos = (graph.parameters.queryParameters.parameters.find((p) => p.name === 'fields') || {}).value;
  if (!campos) throw new Error('nó do Graph sem o parâmetro fields');
  if (String(campos).startsWith('=') || String(campos).includes('{{')) throw new Error('o parâmetro fields do nó do Graph é uma expressão do n8n; este patch só aceita texto fixo');
  const codigo = CODIGO_RESERVA.replace('__FIELDS__', () => JSON.stringify(campos));

  let reserva = novo.nodes.find((n) => n.name === NO_RESERVA);
  if (reserva) reserva.parameters.jsCode = codigo;
  else {
    reserva = {
      id: 'resolver-anuncio-token-reserva',
      name: NO_RESERVA,
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [graph.position[0] + 112, graph.position[1] + 160],
      parameters: { jsCode: codigo },
      onError: 'continueRegularOutput',
      alwaysOutputData: true,
    };
    novo.nodes.push(reserva);
  }

  const ligacao = novo.connections[NO_GRAPH]?.main?.[0];
  if (!ligacao) throw new Error('o nó do Graph não tem saída ligada');
  const alvos = ligacao.map((l) => l.node);
  if (!(alvos.length === 1 && (alvos[0] === NO_NORMALIZAR || alvos[0] === NO_RESERVA))) {
    throw new Error(`o nó do Graph está ligado a ${alvos.join(', ')} — esperava só ${NO_NORMALIZAR}`);
  }
  novo.connections[NO_GRAPH].main[0] = [{ node: NO_RESERVA, type: 'main', index: 0 }];
  novo.connections[NO_RESERVA] = { main: [[{ node: NO_NORMALIZAR, type: 'main', index: 0 }]] };
  return novo;
}

const FLAGS = new Set(['--entrada', '--saida', '--so', '--put', '--incluir-parados']);

async function principal(argv) {
  // flag desconhecida ou na forma --flag=valor vira erro: nada é ignorado calado
  for (const a of argv.filter((x) => x.startsWith('--'))) if (!FLAGS.has(a)) throw new Error(`argumento desconhecido: ${a} (use --flag valor, sem "=")`);
  const arg = (nome) => { const i = argv.indexOf(nome); return i >= 0 ? argv[i + 1] : null; };
  const entrada = arg('--entrada');
  const saida = arg('--saida');
  if (!entrada || !saida) throw new Error('uso: node reserva-ads.mjs --entrada <pasta> --saida <pasta> [--so <id>] [--put [--incluir-parados]]');
  if (resolve(entrada) === resolve(saida)) throw new Error('--entrada e --saida precisam ser pastas DIFERENTES (a entrada é o backup/rollback)');
  for (const f of ['--so', '--entrada', '--saida']) {
    if (argv.includes(f) && (!arg(f) || arg(f).startsWith('--'))) throw new Error(`${f} precisa de um valor`);
  }
  // 1) lê tudo, aplica --so (isola o fluxo ANTES do patch) e valida o resto em memória; só depois escreve
  const so = arg('--so');
  if (so && !Object.hasOwn(FLUXOS_PERMITIDOS, so)) throw new Error(`--so ${so}: não é um dos 17 ids permitidos`);
  const lidos = readdirSync(entrada).filter((x) => x.endsWith('.json')).map((f) => ({ arquivo: f, original: JSON.parse(readFileSync(resolve(entrada, f), 'utf8')) }));
  const vistos = new Set();
  for (const { arquivo, original } of lidos) {
    if (vistos.has(original.id)) throw new Error(`${arquivo}: fluxo ${original.id} repetido na pasta de entrada`);
    vistos.add(original.id);
  }
  if (so && !vistos.has(so)) throw new Error(`--so ${so}: esse fluxo não está na pasta de entrada`);
  const fluxos = lidos.filter(({ original }) => !so || original.id === so).map(({ arquivo, original }) => ({ arquivo, original, novo: aplicarReservaAds(original) }));
  if (argv.includes('--incluir-parados') && !argv.includes('--put')) throw new Error('--incluir-parados só faz sentido com --put');
  if (argv.includes('--put') && !fluxos.length) throw new Error('--put com a pasta de entrada vazia: exporte os fluxos antes. Nada foi aplicado.');
  const faltam = so ? [] : Object.entries(FLUXOS_PERMITIDOS).filter(([id]) => !vistos.has(id)).map(([, n]) => n);
  if (faltam.length) console.log(`aviso: ${faltam.length} dos 17 não estão na entrada (${faltam.join(', ')})`);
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
