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
/** Campos do nome que o rastreio gravaria, com a mesma derivação do fluxo (utm = nome da campanha/anúncio/conjunto). */
export const CHAVES = ['campanha', 'conjunto', 'anuncio', 'utmCampaign', 'utmContent', 'utmTerm'];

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
    utmCampaign: ad.campaign.name,
    utmContent: ad.name,
    utmTerm: ad.adset?.name,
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

export async function lerLeads({ subdominio, token, desdeUnix, fetchImpl = fetch, esperaMs = 160 }) {
  const leads = [];
  for (let page = 1; ; page++) {
    const r = await fetchImpl(`https://${subdominio}.kommo.com/api/v4/leads?filter[created_at][from]=${desdeUnix}&limit=250&page=${page}&order[created_at]=asc`, { headers: { Authorization: `Bearer ${token}` } });
    if (r.status === 204) break;
    if (!r.ok) throw new Error(`Kommo GET leads página ${page}: HTTP ${r.status}`);
    const L = (await r.json())?._embedded?.leads || [];
    leads.push(...L);
    if (L.length < 250) break;
    await new Promise((s) => setTimeout(s, esperaMs));
  }
  return leads;
}

async function gravar({ subdominio, token, leadId, patch, fetchImpl = fetch }) {
  const r = await fetchImpl(`https://${subdominio}.kommo.com/api/v4/leads/${leadId}`, {
    method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
  });
  if (!r.ok) throw new Error(`PATCH lead ${leadId}: HTTP ${r.status}`);
}

const FLAGS = new Set(['--unidade', '--token-arquivo', '--anuncios', '--desde', '--listar-anuncios', '--gravar']);

async function principal(argv) {
  for (const a of argv.filter((x) => x.startsWith('--'))) if (!FLAGS.has(a)) throw new Error(`argumento desconhecido: ${a} (use --flag valor, sem "=")`);
  const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
  const slug = arg('--unidade');
  if (!UNIDADES_PERMITIDAS.includes(slug)) throw new Error(`--unidade precisa ser uma de: ${UNIDADES_PERMITIDAS.join(', ')}`);
  const un = UNIDADES.find((u) => u.slug === slug);
  const ids = JSON.parse(readFileSync(resolve(aqui, 'campos-por-unidade.json'), 'utf8'))[slug];
  const arqToken = arg('--token-arquivo');
  if (!arqToken) throw new Error('--token-arquivo é obrigatório (o token nunca vai na linha de comando)');
  const token = readFileSync(arqToken, 'utf8').match(/eyJ[\w\-.]+/)?.[0];
  if (!token) throw new Error('não achei um token no arquivo');
  const desde = arg('--desde') || '2026-12-01';
  const desdeUnix = Math.floor(new Date(`${desde}T00:00:00-03:00`).getTime() / 1000);
  if (!Number.isFinite(desdeUnix)) throw new Error('--desde inválido (AAAA-MM-DD)');

  const leads = await lerLeads({ subdominio: un.subdominio, token, desdeUnix });
  const cand = candidatos(leads, ids);
  if (argv.includes('--listar-anuncios')) {
    console.log([...new Set(cand.map((l) => String(valorDe(l, ids.anuncioId))))].sort().join(','));
    return;
  }
  const arqAnuncios = arg('--anuncios');
  if (!arqAnuncios) throw new Error('falta --anuncios <json> (ou use --listar-anuncios)');
  const anuncios = JSON.parse(readFileSync(arqAnuncios, 'utf8'));
  const gravando = argv.includes('--gravar');
  const resumo = { unidade: slug, desde, modo: gravando ? 'GRAVAR' : 'SECO (nada é escrito)', leadsNoPeriodo: leads.length, candidatos: cand.length, preencheria: 0, camposTotal: 0, pulados: {}, gravados: 0, falhas: 0 };
  for (const l of cand) {
    const d = montarPreenchimento(l, ids, anuncios);
    if (!d.patch) { resumo.pulados[d.motivo] = (resumo.pulados[d.motivo] || 0) + 1; continue; }
    resumo.preencheria += 1;
    resumo.camposTotal += d.campos.length;
    console.log(`${gravando ? 'GRAVA ' : 'gravaria'} lead ${l.id}: ${d.campos.join(', ')} | campanha = ${anuncios[String(valorDe(l, ids.anuncioId))].campaign.name}`);
    if (gravando) {
      try { await gravar({ subdominio: un.subdominio, token, leadId: l.id, patch: d.patch }); resumo.gravados += 1; } catch (e) { resumo.falhas += 1; console.log(`FALHA ${e.message}`); }
      await new Promise((s) => setTimeout(s, 250)); // um cartão por vez: o Kommo tem corrida entre PATCHes concorrentes
    }
  }
  console.log(JSON.stringify(resumo));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
}
