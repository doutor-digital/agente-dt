import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ETIQUETAS_DE_NAO_CONTATAR, pediuParaNaoReceber, temNaoContatar } from './nao-contatar.js';
import { optOut, pediuParaNaoReceberNoCartao } from './etiquetas-auto.js';
import { porQueNaoTocar } from './rotina-nucleo.js';
import { normalizarNome } from './kommo-schema.js';
import { motivoParaSegurarNoEnvio } from './chatwoot-regua.js';
import { etiquetaDoContatoQueSegura } from './chatwoot-regua-contato.js';
import { triar, type Candidato } from './disparo/regras.js';

const cartao = (...tags: string[]) => ({ id: 1, created_at: 0, custom_fields_values: [], _embedded: { tags: tags.map((name, id) => ({ id, name })) } }) as never;
const GRAFIAS = [...ETIQUETAS_DE_NAO_CONTATAR, 'Fluxo · Nao perturbar', 'FLUXO · NÃO PERTURBAR', 'fluxo-nao-perturbar', 'não-perturbar', 'nao-perturbar', ' Sem-Follow-Up '];

test('a lista única tem as 4 de antes + «Fluxo · Não perturbar»', () => {
  assert.deepEqual([...ETIQUETAS_DE_NAO_CONTATAR], ['NO_FOLLOW_UP', 'NAO_PERTURBAR', 'BLOQUEADO_WHATSAPP', 'Fluxo · Opt-out WhatsApp', 'Fluxo · Não perturbar']);
});

test('toda grafia tira do follow-up, da rotina/resgate e da régua do CRM (conversa e contato)', () => {
  for (const e of GRAFIAS) {
    assert.ok(temNaoContatar(['Quente', e]), e);
    assert.ok(temNaoContatar([normalizarNome(e)]), `normalizada: ${e}`);
    assert.ok(optOut(cartao(e)), e);
    assert.equal(porQueNaoTocar(cartao(e), { agora: 0, tz: 'America/Sao_Paulo', pausarIaFieldId: null })?.codigo, 'nao-contatar', e);
    assert.ok(motivoParaSegurarNoEnvio({ limite: new Date(), pacienteAgora: null, sairEm: null, etiquetas: [e], ligada: true }), e);
    assert.ok(etiquetaDoContatoQueSegura([e]), e);
  }
  for (const e of ['Quente', 'Fluxo · Boas-vindas enviadas', 'follow-up', '']) assert.equal(temNaoContatar([e]), false, e);
});

test('lembrete: só o pedido explícito tira; «sem follow-up» não', () => {
  for (const e of ['Fluxo · Não perturbar', 'NAO_PERTURBAR', 'nao-perturbar', 'BLOQUEADO_WHATSAPP', 'Fluxo · Opt-out WhatsApp']) {
    assert.ok(pediuParaNaoReceber([e]), e);
    assert.ok(pediuParaNaoReceberNoCartao(cartao(e)), e);
  }
  for (const e of ['NO_FOLLOW_UP', 'sem-follow-up']) assert.equal(pediuParaNaoReceber([e]), false, e);
});

test('disparo: o cartão marcado tira a PESSOA, mesmo que o outro cartão do mesmo telefone venha antes', async () => {
  const base = { nome: 'Maria', telefoneBruto: '63999990000' };
  const candidatos: Candidato[] = [{ leadId: 1, ...base }, { leadId: 2, ...base, naoContatar: true }];
  const r = await triar(candidatos, { jaNaCampanha: new Set(), pediramSair: new Set(), franquia: () => 'livre' });
  assert.equal(r.elegiveis.length, 0);
  assert.equal(r.fora['nao-contatar'], 1);
});
