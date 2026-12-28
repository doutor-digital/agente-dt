#!/usr/bin/env node
/**
 * Morno deixa de virar aviso de «lead quente» à Meta (Salto e Tatuí). NÃO É APLICADO por este PR: quem aplica é o João, no mesmo dia em que
 * a organização do cartão pela IA for LIGADA (a IA passa a marcar Quente só com cidade da região + dor tratada + intenção de marcar).
 *
 * O que muda, em UM nó de cada fluxo «DD · CTWA → Meta CAPI · Conversões (Salto|Tatuí)»: no nó `Config`, a linha
 *     enumMorno: 175126,                // opção "Morno" (também gera Lead, desde 2026-10-30)
 * vira
 *     enumMorno: null,                  // era 175126: Morno NÃO gera Lead (organização por IA, 22/12/2026); `--reverter` devolve
 * O nó «Classificar etapa» (v2 hoje no ar, e v3 do repositório) já trata `cfg.enumMorno != null`: com `null`, `quente = soQuente` e o
 * LeadSubmitted (`quente-<lead>`) sai só para ★ Qualificação = Quente. O QualifiedLead já era só do Quente. Nada mais muda: etapas
 * (AddToCart, InitiateCheckout, Purchase) e a cadeia por etapa continuam iguais.
 *
 * O QUE NÃO DESFAZ: evento já enviado à Meta não volta. Quem foi Morno e já gerou `quente-<id>` continua contado; quem passar de Morno a
 * Quente depois não conta duas vezes (mesmo event_id). Só o que vier DEPOIS do patch muda.
 *
 * Uso (só LEITURA e arquivos locais; nada vai ao n8n sem --put):
 *   node so-quente.mjs --entrada <pasta com os JSON exportados> --saida <pasta>            # gera
 *   node so-quente.mjs --reverter --entrada <pasta> --saida <pasta>                         # gera o rollback
 *   ... --put                                                                               # e faz PUT no n8n (N8N_API_URL e N8N_API_KEY no ambiente; usa ../lib-n8n-put.mjs)
 * Recusa fluxo que não seja o de Salto ou Tatuí, e qualquer Config/«Classificar etapa» diferente do conhecido: fluxo mexido na mão não é sobrescrito.
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const UNIDADES = { salto: 'DD · CTWA → Meta CAPI · Conversões (Salto)', tatui: 'DD · CTWA → Meta CAPI · Conversões (Tatuí)' };
const LINHA_COM_MORNO = /^(\s*)enumMorno: (\d+),(\s*)\/\/ opção "Morno" \(também gera Lead, desde 2026-10-30\)$/m;
const LINHA_SEM_MORNO = /^(\s*)enumMorno: null,(\s*)\/\/ era (\d+): Morno NÃO gera Lead \(organização por IA, 22\/12\/2026\); `--reverter` devolve$/m;
/** o trecho do «Classificar etapa» que faz `enumMorno: null` valer (v2 e v3 têm) */
const USA_ENUM_MORNO = 'const quente = soQuente || (cfg.enumMorno != null && qualif === cfg.enumMorno);';

const no = (wf, nome) => {
  const n = (wf.nodes || []).find((x) => x.name === nome);
  if (!n) throw new Error(`fluxo ${wf.id}: nó «${nome}» não encontrado`);
  return n;
};

export function unidadeDoFluxo(wf) {
  const u = (no(wf, 'Config').parameters.jsCode.match(/unidade:\s*'([^']*)'/) || [])[1];
  if (!u || !UNIDADES[u]) throw new Error(`fluxo ${wf.id}: unidade «${u ?? '?'}» fora de Salto/Tatuí`);
  if (wf.name !== UNIDADES[u]) throw new Error(`fluxo ${wf.id}: o nome «${wf.name}» não é o esperado para ${u}`);
  return u;
}

export function aplicarFluxo(wf) {
  const u = unidadeDoFluxo(wf);
  const novo = JSON.parse(JSON.stringify(wf));
  const cfg = no(novo, 'Config');
  if (!no(novo, 'Classificar etapa').parameters.jsCode.includes(USA_ENUM_MORNO)) throw new Error(`[${u}] «Classificar etapa» não trata enumMorno nulo: não aplico`);
  if (LINHA_SEM_MORNO.test(cfg.parameters.jsCode)) return novo; // já aplicado: idempotente
  if (!LINHA_COM_MORNO.test(cfg.parameters.jsCode)) throw new Error(`[${u}] a linha do enumMorno no Config não é a conhecida: não aplico`);
  cfg.parameters.jsCode = cfg.parameters.jsCode.replace(LINHA_COM_MORNO, (_t, a, id, b) => `${a}enumMorno: null,${b}// era ${id}: Morno NÃO gera Lead (organização por IA, 22/12/2026); \`--reverter\` devolve`);
  return novo;
}

export function reverterFluxo(wf) {
  const u = unidadeDoFluxo(wf);
  const novo = JSON.parse(JSON.stringify(wf));
  const cfg = no(novo, 'Config');
  if (LINHA_COM_MORNO.test(cfg.parameters.jsCode)) return novo; // já como era
  if (!LINHA_SEM_MORNO.test(cfg.parameters.jsCode)) throw new Error(`[${u}] a linha do enumMorno no Config não é a gerada por este patch: não reverto`);
  cfg.parameters.jsCode = cfg.parameters.jsCode.replace(LINHA_SEM_MORNO, (_t, a, b, id) => `${a}enumMorno: ${id},${b}// opção "Morno" (também gera Lead, desde 2026-10-30)`);
  return novo;
}

/** O diff legível de um fluxo (só a linha que muda). */
export function diffDoConfig(antes, depois) {
  const l = (wf) => no(wf, 'Config').parameters.jsCode.split('\n');
  const a = l(antes);
  const d = l(depois);
  const out = [];
  a.forEach((linha, i) => { if (linha !== d[i]) out.push(`- ${linha}`, `+ ${d[i]}`); });
  return out.join('\n');
}

async function principal(argv) {
  const FLAGS = new Set(['--entrada', '--saida', '--reverter', '--put']);
  for (const a of argv.filter((x) => x.startsWith('--'))) if (!FLAGS.has(a)) throw new Error(`argumento desconhecido: ${a} (use --flag valor, sem "=")`);
  const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
  const [entrada, saida, reverter] = [arg('--entrada'), arg('--saida'), argv.includes('--reverter')];
  if (!entrada || !saida) throw new Error('uso: node so-quente.mjs [--reverter] --entrada <pasta> --saida <pasta> [--put]');
  if (resolve(entrada) === resolve(saida)) throw new Error('--entrada e --saida precisam ser pastas DIFERENTES (a entrada é o backup/rollback)');
  const arquivos = readdirSync(entrada).filter((x) => x.endsWith('.json')).map((f) => ({ arquivo: f, original: JSON.parse(readFileSync(resolve(entrada, f), 'utf8')) }));
  const fluxos = arquivos.map(({ arquivo, original }) => ({ arquivo, original, novo: reverter ? reverterFluxo(original) : aplicarFluxo(original) }));
  if (new Set(fluxos.map((f) => unidadeDoFluxo(f.original))).size !== fluxos.length) throw new Error('fluxo repetido na entrada');
  mkdirSync(saida, { recursive: true });
  for (const f of fluxos) {
    writeFileSync(resolve(saida, f.arquivo), `${JSON.stringify(f.novo, null, 2)}\n`);
    console.log(`${reverter ? 'revertido' : 'gerado   '} ${f.arquivo} (${unidadeDoFluxo(f.original)})\n${diffDoConfig(f.original, f.novo) || '(já estava assim)'}`);
  }
  if (argv.includes('--put')) {
    const lib = await import('../lib-n8n-put.mjs');
    const mudou = fluxos.filter((f) => JSON.stringify(f.original.nodes) !== JSON.stringify(f.novo.nodes));
    console.log(`APLICADO ${mudou.length ? (await lib.aplicarNoN8n(mudou.map(({ original, novo }) => ({ original, novo })))).length : 0} fluxos`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) principal(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
