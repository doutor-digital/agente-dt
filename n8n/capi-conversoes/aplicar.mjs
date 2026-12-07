#!/usr/bin/env node
/**
 * Leva o funil TRATAMENTO para os fluxos "DD · CTWA → Meta CAPI · Conversões (<unidade>)".
 *
 * Os fluxos CAPI vivem só no n8n (não há gerador no repo). Este script recebe a EXPORTAÇÃO de
 * cada um (JSON de `GET /api/v1/workflows/<id>`) e devolve o fluxo corrigido, sem tocar em mais nada:
 *   1. Config             → ganha o bloco `tratamento` (funil TRATAMENTO, etapa EM TRATAMENTO, idade máxima);
 *   2. Classificar etapa  → troca o código pelo de `classificar-etapa.v3.js`;
 *   3. Montar evento      → o filtro de funil passa a aceitar também o funil TRATAMENTO;
 *   4. Registrar descarte → Purchase descartado por falta de clique também RESERVA o event_id.
 * Cada passo se recusa a rodar se não achar a âncora EXATA: fluxo mexido na mão não é sobrescrito.
 * `--reverter` faz o caminho de volta (os 4 nós voltam ao que está no ar hoje), com a mesma recusa.
 *
 * Uso (só LEITURA e arquivos locais; nada vai ao n8n sem --put):
 *   node aplicar.mjs --entrada <pasta com os JSON exportados> --saida <pasta>            # gera os corrigidos
 *   node aplicar.mjs --reverter --entrada <pasta> --saida <pasta>                         # gera o rollback
 *   ... --max-idade-dias 30                                                                # muda a trava de idade (padrão 21; sem a flag mantém o que está no Config)
 *   ... --excluir bebedouro                                                                # segura uma unidade (repetível): nem gera nem aplica
 *   ... --put                                                                              # e faz PUT no n8n
 * `--put` exige N8N_API_URL e N8N_API_KEY no ambiente e usa `../lib-n8n-put.mjs` (updatedAt obrigatório,
 * devolve o fluxo ao estado `active` de antes). Quem aplica em produção é o João.
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const ler = (f) => readFileSync(resolve(aqui, f), 'utf8');
export const CODIGO_V3 = ler('classificar-etapa.v3.js');
/** O que está no ar hoje nos 17 fluxos (idêntico em todos): a única base que o patch aceita sobrescrever. Também serve de rollback. */
export const CODIGO_V2 = ler('classificar-etapa.v2.js');
export const MAPA = JSON.parse(ler('tratamento-por-unidade.json'));
export const DESCARTE_V2 = ler('registrar-descarte.v2.sql');
export const DESCARTE_V3 = ler('registrar-descarte.v3.sql');
/** O "Reservar envio" que o descarte v3 pressupõe (idêntico nos 17 fluxos vivos em 07/12): não devolve linha `descartado`. Se alguém o editou, o patch recusa. */
export const RESERVAR_V2 = ler('reservar-envio.v2.sql');
export const REPL_RESERVAR = "={{ [ $json.event_id, $json.event_name, $json.unidade, $json.destino, $json.ctwa_clid, $json.telefone || null, $json.kommo_lead_id || null, $json.wamid || null, $json.valor || null ] }}";
// o nó passa a levar o id do evento e a unidade como $7 e $8
export const REPL_V2 = "={{ [ $json.motivo, $json.event_name || null, $json.kommo_lead_id || null, $json.telefone || null, String($json.pipeline_id || ''), JSON.stringify({ event_id: $json.event_id, wamid: $json.wamid }) ] }}";
export const REPL_V3 = "={{ [ $json.motivo, $json.event_name || null, $json.kommo_lead_id || null, $json.telefone || null, String($json.pipeline_id || ''), JSON.stringify({ event_id: $json.event_id, wamid: $json.wamid }), $json.event_id || null, $('Config').first().json.cfg.unidade ] }}";

export const MAX_IDADE_DIAS = 21;
/** Só EM TRATAMENTO fecha venda. ALTA (142) NÃO entra: ex-paciente vai para a ALTA de propósito, sem passar pelo GANHO, justamente para não gerar Purchase. */
const CHAIN_GANHO = ['quente', 'agendado', 'compareceu', 'ganho'];

const GATE_V2 = "if (String(d.pipeline_id) !== cfg.pipelineId) {";
// sem o bloco `tratamento` o segundo termo é falso e o filtro é o da v2; com pipeline_id indefinido nunca casa
const GATE_V3 = "if (String(d.pipeline_id) !== cfg.pipelineId && !(cfg.tratamento && String(d.pipeline_id) === String(cfg.tratamento.pipelineId))) {";

const IDADE_NO_BLOCO = /"maxIdadeDias": (\d+)/;
const idadeValida = (n) => Number.isInteger(n) && n >= 1 && n <= 90;

const ANCORA_BLOCO = /\n  \/\/ v3: funil TRATAMENTO[^\n]*\n  tratamento:[^\n]*/;

/** O bloco que entra no Config da unidade. Pura: só monta o texto. */
export function blocoTratamento(u, maxIdadeDias = MAX_IDADE_DIAS) {
  const cadeia = { [u.emTratamento]: CHAIN_GANHO };
  return [
    '  // v3: funil TRATAMENTO: só EM TRATAMENTO fecha venda (a SDR pula o GANHO). A ALTA (142) NÃO emite: ex-paciente vai para lá de propósito.',
    `  tratamento: {"pipelineId": "${u.pipelineTratamento}", "maxIdadeDias": ${maxIdadeDias}, "cadeia": ${JSON.stringify(cadeia)}},`,
  ].join('\n');
}

function no(wf, nome) {
  const n = wf.nodes.find((x) => x.name === nome);
  if (!n) throw new Error(`nó não encontrado: ${nome}`);
  return n;
}

function confereComercial(js, u, unidade) {
  const pipeline = (js.match(/pipelineId:\s*'([^']*)'/) || [])[1];
  if (pipeline !== u.pipelineComercial) throw new Error(`[${unidade}] funil COMERCIAL do fluxo (${pipeline}) não bate com o mapa (${u.pipelineComercial})`);
}

/**
 * Devolve uma CÓPIA do fluxo corrigido. `unidade` = chave do tratamento-por-unidade.json.
 * `maxIdadeDias`: sem ele, mantém o valor que já está no Config (ou 21 na 1ª aplicação), nunca sobrescreve em
 * silêncio; com ele, é pedido explícito de mudança (só o número muda: o resto do bloco precisa ser o gerado).
 */
export function corrigirFluxo(wf, unidade, { maxIdadeDias = null } = {}) {
  const u = MAPA[unidade];
  if (!u) throw new Error(`unidade sem mapa do funil TRATAMENTO: ${unidade}`);
  if (maxIdadeDias !== null && !idadeValida(maxIdadeDias)) throw new Error(`maxIdadeDias inválido: ${maxIdadeDias} (inteiro de 1 a 90)`);
  const novo = JSON.parse(JSON.stringify(wf));

  const config = no(novo, 'Config');
  let js = config.parameters.jsCode;
  confereComercial(js, u, unidade);
  if (/\n\s*tratamento:\s*\{/.test(js)) {
    // já tem um bloco `tratamento`: só aceito se for o que eu geraria, a menos do número `maxIdadeDias`.
    // Editado de outro jeito (comentário, funil, cadeia, ALTA recolocada) é decisão de quem editou: recuso.
    const existente = js.match(ANCORA_BLOCO);
    const atual = existente && Number((existente[0].match(IDADE_NO_BLOCO) || [])[1]);
    if (!existente || !idadeValida(atual) || existente[0] !== `\n${blocoTratamento(u, atual)}`) {
      throw new Error(`[${unidade}] bloco \`tratamento\` do Config é diferente do gerado (editado na mão ou de outra versão), não sobrescrevo`);
    }
    js = js.replace(ANCORA_BLOCO, () => `\n${blocoTratamento(u, maxIdadeDias ?? atual)}`);
  } else {
    const ancora = /(\n\s*preAgendado:\s*\[[^\]]*\],)/;
    if (!ancora.test(js)) throw new Error(`[${unidade}] âncora preAgendado não encontrada no Config`);
    js = js.replace(ancora, (m) => `${m}\n${blocoTratamento(u, maxIdadeDias ?? MAX_IDADE_DIAS)}`);
  }
  config.parameters.jsCode = js;

  const classificar = no(novo, 'Classificar etapa');
  if (classificar.parameters.jsCode !== CODIGO_V2 && classificar.parameters.jsCode !== CODIGO_V3) {
    throw new Error(`[${unidade}] "Classificar etapa" não é idêntico à v2/v3 conhecida, não sobrescrevo`);
  }
  classificar.parameters.jsCode = CODIGO_V3;

  const montar = no(novo, 'Montar evento');
  if (!montar.parameters.jsCode.includes(GATE_V3)) {
    if (!montar.parameters.jsCode.includes(GATE_V2)) throw new Error(`[${unidade}] filtro de funil do "Montar evento" não encontrado`);
    montar.parameters.jsCode = montar.parameters.jsCode.replace(GATE_V2, GATE_V3);
  }

  // o descarte que reserva só funciona se o "Reservar envio" for o conhecido (não reaproveita `descartado`)
  const reservar = no(novo, 'Reservar envio');
  if (reservar.parameters.query !== RESERVAR_V2 || (reservar.parameters.options || {}).queryReplacement !== REPL_RESERVAR) {
    throw new Error(`[${unidade}] "Reservar envio" não é idêntico ao conhecido (reservar-envio.v2.sql): o descarte que reserva depende dele, não aplico`);
  }

  const descarte = no(novo, 'Registrar descarte');
  const opcoes = descarte.parameters.options || {};
  const ehV2 = descarte.parameters.query === DESCARTE_V2 && opcoes.queryReplacement === REPL_V2;
  const ehV3 = descarte.parameters.query === DESCARTE_V3 && opcoes.queryReplacement === REPL_V3;
  if (!ehV2 && !ehV3) throw new Error(`[${unidade}] "Registrar descarte" não é idêntico à v2/v3 conhecida, não sobrescrevo`);
  descarte.parameters.query = DESCARTE_V3;
  descarte.parameters.options = { ...opcoes, queryReplacement: REPL_V3 };
  return novo;
}

/** O caminho de volta: os 4 nós voltam ao que está no ar hoje. Recusa o que não for exatamente o que `corrigirFluxo` gera. */
export function reverterFluxo(wf, unidade) {
  const u = MAPA[unidade];
  if (!u) throw new Error(`unidade sem mapa do funil TRATAMENTO: ${unidade}`);
  const novo = JSON.parse(JSON.stringify(wf));

  const config = no(novo, 'Config');
  if (/\n\s*tratamento:\s*\{/.test(config.parameters.jsCode)) {
    const existente = config.parameters.jsCode.match(ANCORA_BLOCO);
    const atual = existente && Number((existente[0].match(IDADE_NO_BLOCO) || [])[1]);
    if (!existente || !idadeValida(atual) || existente[0] !== `\n${blocoTratamento(u, atual)}`) {
      throw new Error(`[${unidade}] bloco \`tratamento\` do Config é diferente do gerado, não removo`);
    }
    config.parameters.jsCode = config.parameters.jsCode.replace(ANCORA_BLOCO, '');
  }

  const classificar = no(novo, 'Classificar etapa');
  if (classificar.parameters.jsCode !== CODIGO_V2 && classificar.parameters.jsCode !== CODIGO_V3) throw new Error(`[${unidade}] "Classificar etapa" não é idêntico à v2/v3 conhecida, não sobrescrevo`);
  classificar.parameters.jsCode = CODIGO_V2;

  const montar = no(novo, 'Montar evento');
  if (montar.parameters.jsCode.includes(GATE_V3)) montar.parameters.jsCode = montar.parameters.jsCode.replace(GATE_V3, GATE_V2);
  else if (!montar.parameters.jsCode.includes(GATE_V2)) throw new Error(`[${unidade}] filtro de funil do "Montar evento" não encontrado`);

  const descarte = no(novo, 'Registrar descarte');
  const opcoes = descarte.parameters.options || {};
  const ehV2 = descarte.parameters.query === DESCARTE_V2 && opcoes.queryReplacement === REPL_V2;
  const ehV3 = descarte.parameters.query === DESCARTE_V3 && opcoes.queryReplacement === REPL_V3;
  if (!ehV2 && !ehV3) throw new Error(`[${unidade}] "Registrar descarte" não é idêntico à v2/v3 conhecida, não sobrescrevo`);
  descarte.parameters.query = DESCARTE_V2;
  descarte.parameters.options = { ...opcoes, queryReplacement: REPL_V2 };
  return novo;
}

/** Descobre a unidade pela própria Config do fluxo (`unidade: 'canaa'`). */
export function unidadeDoFluxo(wf) {
  return (no(wf, 'Config').parameters.jsCode.match(/unidade:\s*'([^']*)'/) || [])[1] ?? null;
}

/** Gera e valida TODOS os fluxos em memória (um fluxo estranho aborta sem escrever nada). */
export function prepararLote(arquivos, reverter = false, opcoes = {}) {
  const vistos = new Set();
  const excluir = new Set(opcoes.excluir || []);
  for (const e of excluir) if (!MAPA[e]) throw new Error(`--excluir ${e}: unidade fora do mapa dos 17`);
  return arquivos.map(({ arquivo, original }) => {
    if (vistos.has(original.id)) throw new Error(`${arquivo}: fluxo ${original.id} repetido na pasta de entrada`);
    vistos.add(original.id);
    const unidade = unidadeDoFluxo(original);
    if (!unidade || !MAPA[unidade]) throw new Error(`${arquivo}: unidade ${unidade ?? '?'} fora do mapa dos 17 (Caxias, Petrópolis e demais não entram). Exporte só os 17 fluxos CAPI.`);
    if (excluir.has(unidade)) return null; // unidade segurada de propósito: nem gera nem aplica
    return { arquivo, unidade, original, novo: reverter ? reverterFluxo(original, unidade) : corrigirFluxo(original, unidade, opcoes) };
  }).filter(Boolean);
}

/** `--put`: usa a lib do PR do rastreio (injetável para teste). */
export async function aplicarLote(fluxos, { lib, incluirParados = false } = {}) {
  const l = lib ?? await import('../lib-n8n-put.mjs').catch((e) => {
    throw new Error(`--put usa ../lib-n8n-put.mjs (PR do rastreio): mescle-o antes. (${e.code || e.message})`);
  });
  // fluxo que já está como deveria (PUT repetido depois de erro no meio do lote) não é reenviado: o PUT mexeria no
  // updatedAt e na ativação sem mudar nada
  const mudou = fluxos.filter(({ original, novo }) => JSON.stringify(original.nodes) !== JSON.stringify(novo.nodes));
  if (!mudou.length) return [];
  return l.aplicarNoN8n(mudou.map(({ original, novo }) => ({ original, novo })), { incluirParados });
}

const FLAGS = new Set(['--entrada', '--saida', '--reverter', '--max-idade-dias', '--excluir', '--put', '--incluir-parados']);

async function principal(argv) {
  // flag desconhecida ou na forma --flag=valor vira erro: nada é ignorado calado (um --revert digitado errado geraria a correção, não o rollback)
  for (const a of argv.filter((x) => x.startsWith('--'))) if (!FLAGS.has(a)) throw new Error(`argumento desconhecido: ${a} (use --flag valor, sem "=")`);
  const arg = (nome) => { const i = argv.indexOf(nome); return i >= 0 ? argv[i + 1] : null; };
  const excluir = argv.flatMap((a, i) => (a === '--excluir' ? [argv[i + 1]] : []));
  if (excluir.some((e) => !e || e.startsWith('--'))) throw new Error('--excluir precisa de uma unidade (ex.: --excluir bebedouro)');
  const entrada = arg('--entrada');
  const saida = arg('--saida');
  const reverter = argv.includes('--reverter');
  if (!entrada || !saida) throw new Error('uso: node aplicar.mjs [--reverter] --entrada <pasta> --saida <pasta> [--max-idade-dias N] [--excluir <unidade>]... [--put [--incluir-parados]]');
  if (resolve(entrada) === resolve(saida)) throw new Error('--entrada e --saida precisam ser pastas DIFERENTES (a entrada é o backup/rollback)');
  const arquivos = readdirSync(entrada).filter((x) => x.endsWith('.json')).map((f) => ({ arquivo: f, original: JSON.parse(readFileSync(resolve(entrada, f), 'utf8')) }));
  const idadeArg = arg('--max-idade-dias');
  if (reverter && argv.includes('--max-idade-dias')) throw new Error('--max-idade-dias não faz sentido com --reverter (o rollback remove o bloco com qualquer valor)');
  if (argv.includes('--max-idade-dias') && (idadeArg == null || idadeArg.startsWith('--'))) throw new Error('--max-idade-dias precisa de um número (1 a 90)');
  const fluxos = prepararLote(arquivos, reverter, { excluir, ...(!argv.includes('--max-idade-dias') ? {} : { maxIdadeDias: Number(idadeArg) }) });
  if (!fluxos.length) throw new Error('nenhum fluxo na entrada depois de --excluir');
  if (excluir.length) console.log(`segurado (--excluir): ${excluir.join(', ')}`);
  mkdirSync(saida, { recursive: true });
  for (const { arquivo, unidade, novo } of fluxos) {
    writeFileSync(resolve(saida, arquivo), `${JSON.stringify(novo, null, 2)}\n`);
    console.log(`${reverter ? 'revertido' : 'gerado   '} ${arquivo} (${unidade})`);
  }
  if (argv.includes('--put')) console.log(`APLICADO ${(await aplicarLote(fluxos, { incluirParados: argv.includes('--incluir-parados') })).length} fluxos`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
}
