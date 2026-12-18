/**
 * O robô da própria Evolution (contato «+123456», criado em toda instância nova) não é paciente: a Sofia não pode responder a ele (aconteceu em Parauapebas, 09/12/2026, conversa 2830).
 * A régua já o filtrava (`conversaDoChatwoot`); a porta da Sofia (`mensagemDoPaciente`) agora também — vale para TODAS as unidades.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

const { mensagemDoPaciente } = await import('./chatwoot-ia.js');
const U = await import('./chatwoot-unidades.js');

afterEach(() => U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]));

const corpo = (sender: Record<string, unknown>, conversaMeta: Record<string, unknown> = {}) => ({
  event: 'message_created',
  message_type: 'incoming',
  private: false,
  id: 77,
  conversation: { id: 2830, inbox_id: 2, ...(Object.keys(conversaMeta).length ? { meta: { sender: conversaMeta } } : {}) },
  sender,
});

test('o contato «+123456» da Evolution nunca vira mensagem de paciente, onde quer que o Chatwoot ponha o telefone; paciente de verdade continua passando', () => {
  assert.equal(mensagemDoPaciente(corpo({ id: 5, name: 'Evolution', phone_number: '+123456' }))?.conversa, undefined);
  assert.equal(mensagemDoPaciente(corpo({ id: 5 }, { phone_number: '+123456' })), null, 'telefone só em conversation.meta.sender');
  assert.equal(mensagemDoPaciente({ ...corpo({ id: 5 }), contact: { phone_number: '+ 123456' } }), null, 'espaço no meio não engana');
  const paciente = mensagemDoPaciente(corpo({ id: 9, name: 'Maria', phone_number: '+5594999990000' }));
  assert.equal(paciente?.conversa, 2830);
  assert.equal(paciente?.slug, 'doutor-hernia-parauapebas');
  // um número que só COMEÇA parecido não é o robô
  assert.equal(mensagemDoPaciente(corpo({ id: 9, phone_number: '+1234567' }))?.conversa, 2830);
});
