/**
 * Fase 2a do follow-up (14/12/2026): quem pediu para sair NUNCA mais recebe degrau da régua da Sofia no Kommo, e o envio relê a conversa no último instante.
 * Caso real (followup-auditoria-1412/dados/provas-2): Salto, 19/11–03/12, 12 pacientes responderam «Não quero receber» (botão da onda) e tomaram 21 degraus,
 * até 4 por pessoa («Tudo bem, vou te deixar em paz» repetido). No código antigo este arquivo nem importa (o módulo da trava não existia) e as checagens
 * de código-fonte abaixo falham: a régua não lia o pedido de saída nem relia nada antes do `sendChatReply`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { conversaPediuParaSair, MOTIVO_OPT_OUT_NO_CARTAO, MOTIVO_PEDIU_PARA_SAIR, vereditoNaHoraDoEnvio, type EstadoNaHoraDoEnvio } from './follow-up-trava-final.js';
import { optOut } from './etiquetas-auto.js';

const RESERVA = new Date('2026-12-02T15:00:00Z');
/** um degrau que DEVE sair: tudo limpo */
const limpo = (o: Partial<EstadoNaHoraDoEnvio> = {}): EstadoNaHoraDoEnvio => ({
  conversa: { followUpStoppedReason: null, followUpStep: 2 },
  passoReservado: 2,
  ultima: { role: 'assistant', createdAt: new Date('2026-12-02T14:00:00Z') },
  reservadoEm: RESERVA,
  textosDoPaciente: ['Oi, quanto custa a consulta?'],
  unidade: { followUpEnabled: true, emPausa: false },
  cartao: { pausada: false, naoContatar: false },
  ...o,
});

test('caso real de Salto: «Não quero receber» (resposta à onda) para a escada de vez', () => {
  // as falas como estão no banco (provas-2: leads 2679344, 2734630, 5031843, 4964733, 2856956, 3008476, 3158810, 3144658, 3142474)
  assert.equal(conversaPediuParaSair(['Olá', 'Não quero receber']), true);
  assert.deepEqual(vereditoNaHoraDoEnvio(limpo({ textosDoPaciente: ['Não quero receber'] })), { tipo: 'parar', motivo: MOTIVO_PEDIU_PARA_SAIR });
});

test('o «SAIR» do rodapé da onda (Araguaína, Balsas, Canaã) e as variações: nunca vira degrau', () => {
  for (const t of ['SAIR', 'sair', 'Sair.', '"SAIR"', 'Pare', 'STOP', 'não quero mais receber', 'Não desejo receber', 'me tira dessa lista', 'quero me descadastrar']) {
    assert.equal(conversaPediuParaSair(['Bom dia', t]), true, t);
    assert.equal(vereditoNaHoraDoEnvio(limpo({ textosDoPaciente: [t] })).tipo, 'parar', t);
  }
});

test('o que NÃO é pedido de saída segue com a escada (o reconhecedor é o mesmo do disparo, sem frase nova)', () => {
  for (const t of ['quero cancelar a consulta', 'vou sair do trabalho às 18h', 'pode parar de me ligar e mandar por aqui?', 'Quanto custa?']) {
    assert.equal(conversaPediuParaSair([t]), false, t);
  }
  assert.deepEqual(vereditoNaHoraDoEnvio(limpo()), { tipo: 'mandar' });
});

test('opt-out no cartão do Kommo (etiqueta NAO_PERTURBAR, NO_FOLLOW_UP, «✓ Opt-out WhatsApp»): para de vez', () => {
  assert.deepEqual(vereditoNaHoraDoEnvio(limpo({ cartao: { pausada: false, naoContatar: true } })), { tipo: 'parar', motivo: MOTIVO_OPT_OUT_NO_CARTAO });
  const cartao = (tags: string[], campo?: string) => ({ id: 1, created_at: 0, _embedded: { tags: tags.map((name, id) => ({ id, name })) }, custom_fields_values: campo ? [{ field_id: 9, field_name: '✓ Opt-out WhatsApp', values: [{ value: campo }] }] : [] }) as never;
  assert.equal(optOut(cartao(['NAO_PERTURBAR'])), true);
  assert.equal(optOut(cartao(['NO_FOLLOW_UP'])), true);
  assert.equal(optOut(cartao([], 'Sim')), true);
  assert.equal(optOut(cartao(['quente'])), false);
});

test('corrida (R3): o paciente respondeu enquanto a IA escrevia → não manda e não devolve o passo (a resposta já zerou a escada)', () => {
  // `addMessage` zerou o passo: não é mais o reservado
  assert.deepEqual(vereditoNaHoraDoEnvio(limpo({ conversa: { followUpStoppedReason: null, followUpStep: 0 } })).tipo, 'esperar');
  const v = vereditoNaHoraDoEnvio(limpo({ conversa: { followUpStoppedReason: null, followUpStep: 0 } }));
  assert.equal(v.tipo === 'esperar' && v.devolverPasso, false);
  // a Sofia (ou outra mensagem nossa) falou depois da reserva
  assert.equal(vereditoNaHoraDoEnvio(limpo({ ultima: { role: 'assistant', createdAt: new Date(RESERVA.getTime() + 3_000) } })).tipo, 'esperar');
  // o paciente respondeu E pediu para sair no mesmo instante: o SAIR manda (para de vez)
  assert.equal(vereditoNaHoraDoEnvio(limpo({ conversa: { followUpStoppedReason: null, followUpStep: 0 }, textosDoPaciente: ['SAIR'] })).tipo, 'parar');
});

test('relido no último instante: outra trava parou, a clínica desligou, a equipe pausou ou o cartão não deu para ler → não manda', () => {
  assert.equal(vereditoNaHoraDoEnvio(limpo({ conversa: { followUpStoppedReason: 'consulta marcada', followUpStep: 2 } })).tipo, 'esperar');
  assert.equal(vereditoNaHoraDoEnvio(limpo({ unidade: { followUpEnabled: false, emPausa: false } })).tipo, 'esperar');
  assert.equal(vereditoNaHoraDoEnvio(limpo({ unidade: { followUpEnabled: true, emPausa: true } })).tipo, 'esperar');
  assert.equal(vereditoNaHoraDoEnvio(limpo({ cartao: { pausada: true, naoContatar: false } })).tipo, 'esperar');
  assert.equal(vereditoNaHoraDoEnvio(limpo({ cartao: null })).tipo, 'esperar');
  assert.equal(vereditoNaHoraDoEnvio(limpo({ conversa: null })).tipo, 'esperar');
});

test('código: a régua confere o SAIR antes de reservar e relê tudo antes do sendChatReply; a chegada da mensagem cala a régua', () => {
  const worker = readFileSync(new URL('./follow-up-worker.ts', import.meta.url), 'utf8');
  const varrer = worker.slice(worker.indexOf('async function varrer('), worker.indexOf('async function textosDoPaciente('));
  assert.ok(varrer.indexOf('conversaPediuParaSair(') > 0 && varrer.indexOf('conversaPediuParaSair(') < varrer.indexOf('await enviarDegrau('), 'SAIR conferido antes do degrau');
  assert.ok(varrer.indexOf('estado.naoContatar') > 0 && varrer.indexOf('estado.naoContatar') < varrer.indexOf('await enviarDegrau('), 'opt-out do cartão conferido antes do degrau');
  const enviar = worker.slice(worker.indexOf('async function enviarDegrau('));
  // o ÚLTIMO `vereditoAgora` antes do envio é o do envio (o primeiro da função é o do fechamento do degrau pulado)
  assert.ok(enviar.lastIndexOf('const veredito = await vereditoAgora(unitCompleta', enviar.indexOf('kommo.sendChatReply(')) > 0, 'relê antes do envio');
  const conversas = readFileSync(new URL('../services/conversations.service.ts', import.meta.url), 'utf8');
  assert.match(conversas, /pediuParaSair\(p\.content\)/);
  assert.match(conversas, /pediuSair \? \{ followUpStoppedReason: MOTIVO_PEDIU_PARA_SAIR \}/);
});
