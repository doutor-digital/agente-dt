#!/usr/bin/env node
/**
 * Preenche o NOME da campanha/conjunto/anúncio dos cartões que ficaram só com o ID do anúncio
 * (o Graph da unidade não enxergava a conta de anúncios da rede; ver RESERVA-ADS.md).
 *
 * MODO PADRÃO = SECO: lê o Kommo (só GET), conta e mostra o que escreveria. Não escreve nada.
 * Só `--gravar` escreve (um PATCH por cartão, só campo VAZIO, nunca sobrescreve: first-touch).
 *
 * Fonte da verdade = o CARTÃO do Kommo (campo «⌂ ID do anúncio» preenchido e «⌂ Campanha» vazio).
 * Não se usa o log do rastreio para escolher o anúncio: num clique #2 o cartão guarda o anúncio do
 * 1º clique (first-touch) e o log tem o do último; usar o log gravaria a campanha errada para sempre.
 *
 * Uso (tokens de arquivo, nunca na linha de comando, nunca impressos):
 *   1) node preencher-campanha-vazia.mjs --unidade balsas --token-arquivo <arq> --listar-anuncios
 *   2) resolver esses ids DENTRO do container do n8n (token da Araguaína não sai de lá):
 *        docker exec -i <worker> node - "<ids separados por vírgula>" < ops/resolver-anuncios-no-container.js > anuncios.json
 *   3) node preencher-campanha-vazia.mjs --unidade balsas --token-arquivo <arq> --anuncios anuncios.json [--desde 2026-12-01] [--gravar]
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UNIDADES } from './unidades.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));

/** Só estas unidades entram (as 3 do pedido da Suzanne de 08/12). Outra unidade: recusa. */
export const UNIDADES_PERMITIDAS = Object.freeze(['imperatriz', 'acailandia', 'balsas']);
/**
 * Só os 3 campos de NOME. As UTMs (utm_campaign/content/term) ficam de fora de propósito: o fluxo as tira da URL do clique, depois do
 * `url_tags` do criativo e só por último do nome; este script não lê o `url_tags`, então gravaria um valor que o fluxo não gravaria, e o
 * first-touch impediria de corrigir depois.
 */
export const CHAVES = ['campanha', 'conjunto', 'anuncio'];

const valorDe = (lead, fieldId) => {
  for (const f of lead.custom_fields_values || []) {
    if (Number(f.field_id) === Number(fieldId)) {
      const v = (f.values || [])[0]?.value;
      return v === '' || v === undefined ? null : v;
    }
  }
  return null;
};

/**
 * Decide o que escreveria num cartão. Pura (sem rede). Devolve {ler, motivo, campos[], patch}.
 * `anuncios` = {id: {name, campaign:{id,name}, adset:{id,name}} | null}.
 */
export function montarPreenchimento(lead, ids, anuncios) {
  const anuncioId = valorDe(lead, ids.anuncioId);
  if (!anuncioId) return { motivo: 'sem ID do anúncio no cartão', campos: [] };
  if (valorDe(lead, ids.campanha)) return { motivo: 'já tem campanha', campos: [] };
  const ad = anuncios[String(anuncioId)];
  if (!ad) return { motivo: 'anúncio não resolvido no Graph', campos: [] };
  if (!ad.campaign?.name) return { motivo: 'Graph não trouxe o nome da campanha', campos: [] };
  const novo = {
    campanha: ad.campaign.name,
    conjunto: ad.adset?.name,
    anuncio: ad.name,
  };
  const campos = [];
  const custom = [];
  for (const chave of CHAVES) {
    const v = novo[chave];
    if (!v || valorDe(lead, ids[chave])) continue; // só campo vazio
    campos.push(chave);
    custom.push({ field_id: Number(ids[chave]), values: [{ value: String(v) }] });
  }
  return { motivo: campos.length ? 'preencher' : 'nada vazio para preencher', campos, patch: campos.length ? { custom_fields_values: custom } : null };
}

/** Cartões candidatos: ID do anúncio preenchido e campanha vazia. */
export const candidatos = (leads, ids) => leads.filter((l) => valorDe(l, ids.anuncioId) && !valorDe(l, ids.campanha));

/** Pedido com até 4 tentativas em 429/5xx, esperando mais a cada vez (o Kommo limita ~7 req/s). Repetir PATCH é seguro: grava os mesmos valores. */
async function comRetry(url, opcoes, fetchImpl, esperaMs) {
  for (let t = 1; ; t++) {
    const r = await fetchImpl(url, opcoes);
    if ((r.status === 429 || r.status >= 500) && t < 4) { await new Promise((s) => setTimeout(s, Math.max(esperaMs, 1) * 10 * t)); continue; }
    return r;
  }
}
const getComRetry = (url, token, fetchImpl, esperaMs) => comRetry(url, { headers: { Authorization: `Bearer ${token}` } }, fetchImpl, esperaMs);

export async function lerLeads({ subdominio, token, desdeUnix, fetchImpl = fetch, esperaMs = 160 }) {
  const leads = [];
  for (let page = 1; ; page++) {
    const r = await getComRetry(`https://${subdominio}.kommo.com/api/v4/leads?filter[created_at][from]=${desdeUnix}&limit=250&page=${page}&order[created_at]=asc`, token, fetchImpl, esperaMs);
    if (r.status === 204) break;
    if (!r.ok) throw new Error(`Kommo GET leads página ${page}: HTTP ${r.status}`);
    const L = (await r.json())?._embedded?.leads || [];
    leads.push(...L);
    if (L.length < 250) break;
    await new Promise((s) => setTimeout(s, esperaMs));
  }
  return leads;
}

async function gravar({ subdominio, token, leadId, patch, fetchImpl = fetch, esperaMs = 160 }) {
  const r = await comRetry(`https://${subdominio}.kommo.com/api/v4/leads/${leadId}`, {
    method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
  }, fetchImpl, esperaMs);
  if (!r.ok) throw new Error(`PATCH lead ${leadId}: HTTP ${r.status}`);
}

const FLAGS = new Set(['--unidade', '--token-arquivo', '--anuncios', '--desde', '--listar-anuncios', '--gravar']);

/** Núcleo do CLI, com a rede injetável (os testes usam um Kommo de mentira). Devolve o resumo. */
export async function executar({ slug, token, desde = '2026-12-01', anuncios, gravando = false, listar = false, fetchImpl = fetch, log = console.log, esperaMs = 160 }) {
  if (!UNIDADES_PERMITIDAS.includes(slug)) throw new Error(`--unidade precisa ser uma de: ${UNIDADES_PERMITIDAS.join(', ')}`);
  const un = UNIDADES.find((u) => u.slug === slug);
  const ids = JSON.parse(readFileSync(resolve(aqui, 'campos-por-unidade.json'), 'utf8'))[slug];
  const desdeUnix = Math.floor(new Date(`${desde}T00:00:00-03:00`).getTime() / 1000);
  if (!Number.isFinite(desdeUnix)) throw new Error('--desde inválido (AAAA-MM-DD)');
  const leads = await lerLeads({ subdominio: un.subdominio, token, desdeUnix, fetchImpl, esperaMs });
  const cand = candidatos(leads, ids);
  if (listar) {
    log([...new Set(cand.map((l) => String(valorDe(l, ids.anuncioId))))].sort().join(','));
    return null;
  }
  const resumo = { unidade: slug, desde, modo: gravando ? 'GRAVAR' : 'SECO (nada é escrito)', leadsNoPeriodo: leads.length, candidatos: cand.length, preencheria: 0, camposTotal: 0, pulados: {}, gravados: 0, falhas: 0 };
  const pula = (motivo) => { resumo.pulados[motivo] = (resumo.pulados[motivo] || 0) + 1; };
  for (const l of cand) {
    let lead = l;
    let d = montarPreenchimento(lead, ids, anuncios);
    if (!d.patch) { pula(d.motivo); continue; }
    if (gravando) {
      // o fluxo pode ter escrito neste cartão desde a leitura em lote: relê e recalcula imediatamente antes do PATCH
      // só 200 traz o cartão: 204 (apagado/mesclado), 404 etc. viram «pulado»; erro de rede ou corpo inválido soma em falhas e segue
      try {
        const r = await getComRetry(`https://${un.subdominio}.kommo.com/api/v4/leads/${l.id}`, token, fetchImpl, esperaMs);
        if (r.status !== 200) { pula(`cartão não relido (HTTP ${r.status})`); continue; }
        lead = await r.json();
      } catch (e) { resumo.falhas += 1; log(`FALHA releitura do lead ${l.id}: ${String(e && e.message).slice(0, 80)}`); continue; }
      d = montarPreenchimento(lead, ids, anuncios);
      if (!d.patch) { pula(`${d.motivo} (mudou desde a leitura)`); continue; }
    }
    resumo.preencheria += 1;
    resumo.camposTotal += d.campos.length;
    log(`${gravando ? 'GRAVA ' : 'gravaria'} lead ${l.id}: ${d.campos.join(', ')} | campanha = ${anuncios[String(valorDe(lead, ids.anuncioId))].campaign.name}`);
    if (gravando) {
      try { await gravar({ subdominio: un.subdominio, token, leadId: l.id, patch: d.patch, fetchImpl, esperaMs }); resumo.gravados += 1; } catch (e) { resumo.falhas += 1; log(`FALHA ${e.message}`); }
      await new Promise((s) => setTimeout(s, esperaMs + 90)); // um cartão por vez: o Kommo tem corrida entre PATCHes concorrentes
    }
  }
  log(JSON.stringify(resumo));
  return resumo;
}

async function principal(argv) {
  for (const a of argv.filter((x) => x.startsWith('--'))) if (!FLAGS.has(a)) throw new Error(`argumento desconhecido: ${a} (use --flag valor, sem "=")`);
  const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
  const slug = arg('--unidade');
  if (!UNIDADES_PERMITIDAS.includes(slug)) throw new Error(`--unidade precisa ser uma de: ${UNIDADES_PERMITIDAS.join(', ')}`);
  const arqToken = arg('--token-arquivo');
  if (!arqToken) throw new Error('--token-arquivo é obrigatório (o token nunca vai na linha de comando)');
  const token = readFileSync(arqToken, 'utf8').match(/eyJ[\w\-.]+/)?.[0];
  if (!token) throw new Error('não achei um token no arquivo');
  const listar = argv.includes('--listar-anuncios');
  let anuncios = null;
  if (!listar) {
    if (!arg('--anuncios')) throw new Error('falta --anuncios <json> (ou use --listar-anuncios)');
    anuncios = JSON.parse(readFileSync(arg('--anuncios'), 'utf8'));
  }
  await executar({ slug, token, desde: arg('--desde') || undefined, anuncios, gravando: argv.includes('--gravar'), listar });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
}
