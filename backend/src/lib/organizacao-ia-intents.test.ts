/**
 * `units.pipeline_intents.organizacao_ia` é um OBJETO no meio de uma coluna em que toda outra chave é um id. Dois lugares leem essa coluna inteira
 * e quebrariam com ele (achado do /code-review): a API da tela de unidade (`pipelineIntentsSchema`, devolve o JSON inteiro ao salvar) e o prompt da
 * Sofia (`renderPipelineIntents`, que vira «mover_etapa(statusId)» toda chave que não está na lista de configuração).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pipelineIntentsSchema } from './pipeline-intents-schema.js';
import { parametrosDe, SUGESTOES_DA_UNIDADE } from './organizacao-ia-config.js';

const completo = (confirmado: boolean) => parametrosDe(SUGESTOES_DA_UNIDADE['doutor-hernia-salto'], confirmado);

test('a tela de unidade salva `organizacao_ia` (objeto) junto dos ids de sempre — e continua recusando objeto em qualquer outra chave', () => {
  const base = { waiting_deferred: 113199867, scheduled_meeting: 113199875 };
  assert.equal(pipelineIntentsSchema.safeParse({ ...base, organizacao_ia: completo(true) }).success, true);
  assert.equal(pipelineIntentsSchema.safeParse({ ...base, organizacao_ia: completo(false) }).success, true);
  assert.equal(pipelineIntentsSchema.safeParse({ ...base, organizacao_ia: {} }).success, true, 'não confirmado pode estar incompleto (a automação não roda)');
  assert.equal(pipelineIntentsSchema.safeParse({ ...base, outra_chave: completo(true) }).success, false, 'objeto só na chave dos parâmetros');
  assert.equal(pipelineIntentsSchema.safeParse({ ...base, organizacao_ia: 5 }).success, false);
  assert.equal(pipelineIntentsSchema.safeParse({ ...base, organizacao_ia: [] }).success, false);
  assert.equal(pipelineIntentsSchema.safeParse({ ...base, waiting_deferred: { x: 1 } }).success, false);
});

test('`organizacao_ia` CONFIRMADO e incompleto/inválido é recusado ao salvar (a automação não pode ficar meio configurada)', () => {
  const r = pipelineIntentsSchema.safeParse({ organizacao_ia: { ...completo(true), dias_retomar_padrao: 0, cidades: 'Salto' } });
  assert.equal(r.success, false);
  assert.match(JSON.stringify(r.success ? [] : r.error.issues), /dias_retomar_padrao/);
});

test('o prompt da Sofia NÃO transforma `organizacao_ia` em «mover para a etapa [object Object]»: a chave está na lista de configuração', () => {
  const fonte = readFileSync(fileURLToPath(new URL('../agent/prompt-composer.ts', import.meta.url)), 'utf8');
  const bloco = fonte.slice(fonte.indexOf('const PIPELINE_INTENT_CONFIG_KEYS = new Set(['), fonte.indexOf(']);', fonte.indexOf('const PIPELINE_INTENT_CONFIG_KEYS')));
  assert.match(bloco, /'organizacao_ia'/);
});
