#!/usr/bin/env node
/**
 * Leva o funil TRATAMENTO para os fluxos "DD · CTWA → Meta CAPI · Conversões (<unidade>)".
 *
 * Os fluxos CAPI vivem só no n8n (não há gerador no repo). Este script recebe a EXPORTAÇÃO de
 * cada um (JSON de `GET /api/v1/workflows/<id>`) e devolve o fluxo corrigido, sem tocar em mais nada:
 *   1. Config            → ganha o bloco `tratamento` (funil, etapas EM TRATAMENTO/ALTA, idade máxima);
 *   2. Classificar etapa → troca o código pelo de `classificar-etapa.v3.js`;
 *   3. Montar evento     → o filtro de funil passa a aceitar também o funil TRATAMENTO.
 * Cada passo se recusa a rodar se não achar a âncora exata: fluxo mexido na mão não é sobrescrito.
 *
 * Uso (só LEITURA e arquivos locais; nada vai ao n8n sem --put):
 *   node aplicar.mjs --entrada <pasta com os JSON exportados> --saida <pasta>            # gera os corrigidos
 *   node aplicar.mjs --entrada <pasta> --saida <pasta> --put                              # e faz PUT no n8n
 * `--put` exige N8N_API_URL e N8N_API_KEY no ambiente. Quem aplica em produção é o João.
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { aplicarNoN8n } from '../lib-n8n-put.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
export const CODIGO_V3 = readFileSync(resolve(aqui, 'classificar-etapa.v3.js'), 'utf8');
/** O que está no ar hoje nos 17 fluxos (idêntico em todos): a única base que o patch aceita sobrescrever. Também serve de rollback. */
export const CODIGO_V2 = readFileSync(resolve(aqui, 'classificar-etapa.v2.js'), 'utf8');
export const MAPA = JSON.parse(readFileSync(resolve(aqui, 'tratamento-por-unidade.json'), 'utf8'));

export const MAX_IDADE_DIAS = 21;
const CHAIN_GANHO = ['quente', 'agendado', 'compareceu', 'ganho'];

const GATE_V2 = "if (String(d.pipeline_id) !== cfg.pipelineId) {";
const GATE_V3 = "if (String(d.pipeline_id) !== cfg.pipelineId && String(d.pipeline_id) !== String((cfg.tratamento || {}).pipelineId)) {";

/** O bloco que entra no Config da unidade. Pura: só monta o texto. */
export function blocoTratamento(u) {
  const cadeia = { [u.emTratamento]: CHAIN_GANHO, [u.alta]: CHAIN_GANHO };
  return [
    '  // v3: funil TRATAMENTO também fecha venda (a SDR pula o GANHO). Status 142 = ALTA aqui, não GANHO.',
    `  tratamento: {"pipelineId": "${u.pipelineTratamento}", "maxIdadeDias": ${MAX_IDADE_DIAS}, "cadeia": ${JSON.stringify(cadeia)}},`,
  ].join('\n');
}

function no(wf, nome) {
  const n = wf.nodes.find((x) => x.name === nome);
  if (!n) throw new Error(`nó não encontrado: ${nome}`);
  return n;
}

/** Devolve uma CÓPIA do fluxo corrigido. `unidade` = chave do tratamento-por-unidade.json. */
export function corrigirFluxo(wf, unidade) {
  const u = MAPA[unidade];
  if (!u) throw new Error(`unidade sem mapa do funil TRATAMENTO: ${unidade}`);
  const novo = JSON.parse(JSON.stringify(wf));

  const config = no(novo, 'Config');
  let js = config.parameters.jsCode;
  const pipeline = (js.match(/pipelineId:\s*'([^']*)'/) || [])[1];
  if (pipeline !== u.pipelineComercial) throw new Error(`[${unidade}] funil COMERCIAL do fluxo (${pipeline}) não bate com o mapa (${u.pipelineComercial})`);
  if (/\n\s*tratamento:\s*\{/.test(js)) {
    js = js.replace(/\n  \/\/ v3: funil TRATAMENTO[^\n]*\n  tratamento:[^\n]*/, () => `\n${blocoTratamento(u)}`);
    if (!js.includes(blocoTratamento(u))) throw new Error(`[${unidade}] bloco \`tratamento\` do Config foi editado na mão — não sobrescrevo`);
  } else {
    const ancora = /(\n\s*preAgendado:\s*\[[^\]]*\],)/;
    if (!ancora.test(js)) throw new Error(`[${unidade}] âncora preAgendado não encontrada no Config`);
    js = js.replace(ancora, (m) => `${m}\n${blocoTratamento(u)}`);
  }
  config.parameters.jsCode = js;

  const classificar = no(novo, 'Classificar etapa');
  if (classificar.parameters.jsCode !== CODIGO_V2 && classificar.parameters.jsCode !== CODIGO_V3) {
    throw new Error(`[${unidade}] "Classificar etapa" não é idêntico à v2/v3 conhecida — não sobrescrevo`);
  }
  classificar.parameters.jsCode = CODIGO_V3;

  const montar = no(novo, 'Montar evento');
  if (!montar.parameters.jsCode.includes(GATE_V3)) {
    if (!montar.parameters.jsCode.includes(GATE_V2)) throw new Error(`[${unidade}] filtro de funil do "Montar evento" não encontrado`);
    montar.parameters.jsCode = montar.parameters.jsCode.replace(GATE_V2, GATE_V3);
  }
  return novo;
}

/** Descobre a unidade pela própria Config do fluxo (`unidade: 'canaa'`). */
export function unidadeDoFluxo(wf) {
  return (no(wf, 'Config').parameters.jsCode.match(/unidade:\s*'([^']*)'/) || [])[1] ?? null;
}

async function principal(argv) {
  const arg = (nome) => { const i = argv.indexOf(nome); return i >= 0 ? argv[i + 1] : null; };
  const entrada = arg('--entrada');
  const saida = arg('--saida');
  if (!entrada || !saida) throw new Error('uso: node aplicar.mjs --entrada <pasta> --saida <pasta> [--put]');
  mkdirSync(saida, { recursive: true });
  // 1) gera e valida TODOS antes de qualquer PUT: um fluxo estranho aborta o lote inteiro
  const fluxos = [];
  for (const f of readdirSync(entrada).filter((x) => x.endsWith('.json'))) {
    const original = JSON.parse(readFileSync(resolve(entrada, f), 'utf8'));
    const unidade = unidadeDoFluxo(original);
    if (!unidade || !MAPA[unidade]) { console.log(`pulado   ${f}: unidade ${unidade ?? '?'} sem mapa`); continue; }
    const novo = corrigirFluxo(original, unidade);
    writeFileSync(resolve(saida, f), `${JSON.stringify(novo, null, 2)}\n`);
    fluxos.push({ original, novo });
    console.log(`gerado   ${f} (${unidade})`);
  }
  if (argv.includes('--put')) console.log(`APLICADO ${(await aplicarNoN8n(fluxos)).length} fluxos`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
}
