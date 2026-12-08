/**
 * Em que contas do Chatwoot o item «Não é paciente» do menu Etapa aparece: só onde a chave `nao-paciente-tipos` está ligada (por unidade, lista fechada no código).
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { contasComNaoPaciente } from './chatwoot-modo-whatsapp.js';
import { aplicarConfigs, SEMENTE_PARAUAPEBAS } from './chatwoot-unidades.js';

const VAR = 'NAO_PACIENTE_TIPOS_SLUGS';
const antes = process.env[VAR];
afterEach(() => {
  if (antes === undefined) delete process.env[VAR];
  else process.env[VAR] = antes;
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
});
const outra = (slug: string, contaId: number, caixa: number) => ({ ...SEMENTE_PARAUAPEBAS, slug, contaId, subdominio: null, prefixoModelos: `${slug.slice(-3)}_`, envSufixo: slug.slice(-6).toUpperCase(), caixas: [{ id: caixa, tipo: 'cloud' as const }] });

test('chave desligada em toda unidade: nenhuma conta (o menu fica como era)', () => {
  delete process.env[VAR];
  aplicarConfigs([SEMENTE_PARAUAPEBAS, outra('doutor-hernia-taubate', 12, 91)]);
  assert.deepEqual(contasComNaoPaciente(1), []);
});

test('ligada em Parauapebas (conta do ambiente) e Taubaté (conta própria): as duas contas; as outras unidades não entram', () => {
  process.env[VAR] = 'doutor-hernia-parauapebas,doutor-hernia-taubate';
  aplicarConfigs([SEMENTE_PARAUAPEBAS, outra('doutor-hernia-taubate', 12, 91), outra('doutor-hernia-marabá', 13, 92)]);
  assert.deepEqual(contasComNaoPaciente(1), [1, 12]);
});

test('Caxias e Petrópolis NUNCA, nem com «*»; unidade do ambiente sem a conta do ambiente conhecida não entra', () => {
  process.env[VAR] = '*';
  aplicarConfigs([outra('doutor-hernia-caxias', 20, 93), outra('doutor-hernia-petropolis', 21, 94), SEMENTE_PARAUAPEBAS]);
  assert.deepEqual(contasComNaoPaciente(null), []);
  assert.deepEqual(contasComNaoPaciente(1), [1]);
});
