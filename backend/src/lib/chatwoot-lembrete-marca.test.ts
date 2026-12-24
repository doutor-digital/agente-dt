/**
 * A conversa aberta pelo lembrete de consulta nasce com `waiting_since` (Chatwoot 4.19.1) e sem fala do paciente: a etiqueta `lembrete-consulta` faz as telas, o sino e a presença a ignorarem
 * até a 1ª mensagem DO PACIENTE (o webhook tira a etiqueta). Agora = 2026-11-12 15:00 UTC (12:00 em Belém).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ETIQUETA_LEMBRETE, eventoDePrimeiraFala, semFalaDoPaciente } from './chatwoot-lembrete-marca.js';
import { montarHoje } from './chatwoot-hoje.js';
import { conversaEmEsperaDeRaw } from './chatwoot-presenca.js';
import { montarQuadro } from './funil-chatwoot.js';
import { detectar, lerConversa } from './crm-avisos.js';

const AGORA = Date.parse('2026-11-12T15:00:00Z');
const s = (iso: string) => Math.floor(Date.parse(iso) / 1000);
function conv(id: number, o: Record<string, any> = {}) {
  return {
    id,
    inbox_id: 12,
    status: 'open',
    created_at: s('2026-11-12T14:50:00Z'),
    waiting_since: s('2026-11-12T14:50:00Z'),
    labels: [],
    custom_attributes: { etapa: 'Agendado', qualificacao: 'Quente' },
    meta: { sender: { name: `Paciente ${id}`, phone_number: '+5599981110001' }, assignee: { name: 'Cleia', id: 7 } },
    last_non_activity_message: null,
    ...o,
  };
}

test('a etiqueta: reconhece com ou sem caixa/espaço; outra etiqueta não vale', () => {
  assert.equal(ETIQUETA_LEMBRETE, 'lembrete-consulta');
  assert.equal(semFalaDoPaciente(['x', 'lembrete-consulta']), true);
  assert.equal(semFalaDoPaciente([' Lembrete-Consulta ']), true);
  assert.equal(semFalaDoPaciente(['lembrete']), false);
  assert.equal(semFalaDoPaciente(undefined), false);
});

test('Hoje: a conversa marcada não conta em «chegaram», «esperando», «faça agora» nem «agendaram»; sem a marca, conta tudo', () => {
  const sem = montarHoje([conv(1)], AGORA, new Set([1]));
  assert.equal(sem.numeros.chegaram, 1);
  assert.equal(sem.numeros.esperando, 1);
  assert.equal(sem.numeros.agendaram, 1);
  assert.equal(sem.facaAgora.length, 1);
  const com = montarHoje([conv(1, { labels: [ETIQUETA_LEMBRETE] })], AGORA, new Set([1]));
  assert.equal(com.numeros.chegaram, 0);
  assert.equal(com.numeros.esperando, 0);
  assert.equal(com.numeros.agendaram, 0);
  assert.deepEqual(com.facaAgora, []);
  assert.equal(com.porUsuario[0]!.esperando, 0);
  assert.equal(com.porUsuario[0]!.agendaram, 0);
  // a consulta continua na agenda do dia (a conversa existe para isso)
  const agenda = montarHoje([conv(1, { labels: [ETIQUETA_LEMBRETE], custom_attributes: { etapa: 'Agendado', data_consulta: '2026-11-12', situacao_consulta: 'Agendado' } })], AGORA, new Set());
  assert.equal(agenda.numeros.naAgenda, 1);
});

test('Hoje: com outra conversa normal ao lado, só a marcada some', () => {
  const h = montarHoje([conv(1, { labels: [ETIQUETA_LEMBRETE] }), conv(2)], AGORA, new Set([1, 2]));
  assert.equal(h.numeros.esperando, 1);
  assert.equal(h.numeros.agendaram, 1);
  assert.deepEqual(h.facaAgora.map((x) => x.id), [2]);
});

test('sino: conversa marcada não gera «paciente esperando»; sem a marca gera', () => {
  const crua = (labels: string[]) => ({ ...conv(1, { labels }), waiting_since: s('2026-11-12T14:30:00Z') });
  const lida = (labels: string[]) => lerConversa(crua(labels))!;
  assert.equal(lida([]).esperandoDesdeSeg, s('2026-11-12T14:30:00Z'));
  assert.equal(lida([ETIQUETA_LEMBRETE]).esperandoDesdeSeg, null);
  assert.ok(detectar(lida([]), 1, AGORA, 'America/Belem').some((a) => a.tipo === 'esperando'));
  assert.ok(!detectar(lida([ETIQUETA_LEMBRETE]), 1, AGORA, 'America/Belem').some((a) => a.tipo === 'esperando'));
});

test('presença: a conversa marcada não é paciente esperando', () => {
  assert.notEqual(conversaEmEsperaDeRaw(conv(1))!.esperaDesde, null);
  assert.equal(conversaEmEsperaDeRaw(conv(1, { labels: [ETIQUETA_LEMBRETE] }))!.esperaDesde, null);
});

test('quadro do funil: conversa vazia marcada não aparece como «a paciente fala por último»', () => {
  const cartao = (labels: string[]) => montarQuadro([{ data: { payload: [conv(1, { labels })] } }], ['Agendado'], new Map()).colunas[0]!.cartoes[0]!;
  assert.equal(cartao([]).ultimaDela, true);
  assert.equal(cartao([ETIQUETA_LEMBRETE]).ultimaDela, false);
});

test('1ª fala do paciente: só mensagem RECEBIDA, pública, em conversa marcada tira a etiqueta', () => {
  const evento = (o: Record<string, unknown> = {}, labels: string[] = [ETIQUETA_LEMBRETE]) => ({ event: 'message_created', message_type: 'incoming', private: false, conversation: { id: 55, labels }, ...o });
  assert.deepEqual(eventoDePrimeiraFala(evento()), { conversa: 55 });
  assert.deepEqual(eventoDePrimeiraFala(evento({ message_type: 0 })), { conversa: 55 });
  assert.equal(eventoDePrimeiraFala(evento({ message_type: 'outgoing' })), null); // o modelo da régua não tira
  assert.equal(eventoDePrimeiraFala(evento({ message_type: 1 })), null);
  assert.equal(eventoDePrimeiraFala(evento({ private: true })), null);
  assert.equal(eventoDePrimeiraFala(evento({ event: 'conversation_updated' })), null);
  assert.equal(eventoDePrimeiraFala(evento({}, ['outra'])), null);
  assert.equal(eventoDePrimeiraFala(evento({ conversation: { id: 'x', labels: [ETIQUETA_LEMBRETE] } })), null);
});
