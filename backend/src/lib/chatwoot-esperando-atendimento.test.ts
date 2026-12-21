/**
 * «Esperando atendimento» no servidor (#848, 21/12/2026): a espera da equipe medida pelas MENSAGENS (a regra da demora), não pelo waiting_since — que o Chatwoot zera com a nossa mensagem de espera.
 * Tudo inventado (o repositório é público).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { candidatas, desdeDaEspera, jaEstaEsperando, esperandoNaConta, _esquecerEsperas, MAX_LEITURAS_POR_PEDIDO, JANELA_DA_ESPERA_DIAS } = await import('./chatwoot-esperando-atendimento.js');

const AGORA = Date.UTC(2026, 11, 21, 15, 0, 0);
const seg = (minAtras: number) => Math.floor(AGORA / 1000) - minAtras * 60;
const ROBOS = new Set([2, 14]);
const msg = (tipo: number, minAtras: number, o: Record<string, unknown> = {}) => ({ id: Math.round(Math.random() * 1e9), message_type: tipo, created_at: seg(minAtras), private: false, content: 'texto', sender: tipo === 0 ? { type: 'contact', id: 9 } : { type: 'user', id: 7 }, content_attributes: {}, attachments: [], ...o });
const aviso = (min: number) => msg(1, min, { sender: { type: 'user', id: 2 }, content: 'Recebemos sua mensagem 😊', content_attributes: { demora_espera: true } });
const notaDaDemora = (min: number) => msg(1, min, { private: true, sender: { type: 'user', id: 2 }, content: 'Aviso da demora' });
const passagem = (min: number) => msg(1, min, { private: true, sender: { type: 'agent_bot', id: 1 }, content: '🙋 Sofia passou esta conversa para a equipe: dor lombar' });
const o = { robos: ROBOS, conectorEhSofia: false, esperandoHumano: false };
const conv = (id: number, extra: Record<string, unknown> = {}) => ({ id, status: 'open', labels: [], last_activity_at: seg(30), meta: { sender: { identifier: '5511999990000' } }, last_non_activity_message: msg(0, 30), ...extra });

test('espera pelas MENSAGENS: o aviso «Recebemos sua mensagem» e a nota da demora NÃO tiram o paciente da espera (o waiting_since do Chatwoot zera com eles)', () => {
  const desde = desdeDaEspera([msg(0, 960), aviso(955), notaDaDemora(950)], o);
  assert.equal(desde, (seg(960)) * 1000, 'conta desde a mensagem do paciente, não desde o aviso nem da nota');
  assert.equal(desdeDaEspera([msg(0, 60), aviso(55)], o), seg(60) * 1000);
  // o paciente escreveu mais de uma vez: conta da 1ª mensagem sem resposta
  assert.equal(desdeDaEspera([msg(0, 120), msg(0, 100), aviso(115)], o), seg(120) * 1000);
});

test('espera pelas MENSAGENS: resposta de gente, do celular da unidade ou da Sofia encerra a espera; a régua e o conector não contam como resposta; a passagem da Sofia abre a espera', () => {
  assert.equal(desdeDaEspera([msg(0, 60), aviso(55), msg(1, 20)], o), null, 'a equipe respondeu depois do aviso');
  assert.equal(desdeDaEspera([msg(0, 60), msg(1, 20, { sender: null, content_attributes: { external_echo: true } })], o), null, 'eco do celular da unidade é gente');
  assert.equal(desdeDaEspera([msg(0, 60), msg(1, 20, { sender: { type: 'agent_bot', id: 1 } })], o), null, 'a Sofia respondeu: o piso');
  assert.equal(desdeDaEspera([msg(0, 60), msg(1, 20, { sender: { type: 'user', id: 2 }, content: 'Lembrete da consulta', content_attributes: { regua: true } })], o), seg(60) * 1000, 'a régua (conector) não é resposta');
  assert.equal(desdeDaEspera([msg(0, 90), msg(1, 80), passagem(30)], { ...o, esperandoHumano: true }), seg(30) * 1000, 'a Sofia passou e a etiqueta continua: espera desde a passagem');
  assert.equal(desdeDaEspera([msg(0, 90), msg(1, 80), passagem(30)], o), null, 'sem a etiqueta a passagem não abre espera');
  assert.equal(desdeDaEspera([], o), null);
  // sem a Sofia pelo robô do CRM: a fala dela sai pelo conector em texto livre e conta como resposta
  assert.equal(desdeDaEspera([msg(0, 60), msg(1, 20, { sender: { type: 'user', id: 2 }, content: 'Oi! Posso ajudar?' })], { ...o, conectorEhSofia: true }), null);
});

test('mínimos: 5 min para entrar (a conversa que está sendo respondida naquele segundo não pisca), 10 min com a Sofia atendendo; sem espera não entra', () => {
  assert.equal(jaEstaEsperando(AGORA - 299_000, false, AGORA), false); assert.equal(jaEstaEsperando(AGORA - 300_000, false, AGORA), true);
  assert.equal(jaEstaEsperando(AGORA - 599_000, true, AGORA), false); assert.equal(jaEstaEsperando(AGORA - 600_000, true, AGORA), true);
  assert.equal(jaEstaEsperando(null, false, AGORA), false);
});

test('candidatas: abertas, com movimento na semana, sem grupo nem contato interno, e cuja última mensagem NÃO é resposta de gente ou da Sofia (nota privada, aviso, régua e paciente são candidatas)', () => {
  const lista = [
    conv(1), // última do paciente
    conv(2, { last_non_activity_message: notaDaDemora(30) }), // a nota da demora é a última
    conv(3, { last_non_activity_message: aviso(30) }),
    conv(4, { last_non_activity_message: msg(1, 30) }), // a equipe respondeu por último
    conv(5, { last_non_activity_message: msg(1, 30, { sender: { type: 'agent_bot', id: 1 } }) }), // a Sofia
    conv(6, { status: 'resolved' }), conv(7, { labels: ['interno'] }), conv(8, { meta: { sender: { identifier: '120363000@g.us' } } }),
    conv(9, { last_activity_at: seg((JANELA_DA_ESPERA_DIAS + 1) * 1440) }), conv(10, { last_non_activity_message: undefined }),
    conv(11, { labels: ['esperando-humano', 'sofia-atendendo'] }), conv(1), // repetida
    { id: 'x' }, null,
  ];
  const c = candidatas(lista as never, { agoraMs: AGORA, robos: ROBOS, conectorEhSofia: false });
  assert.deepEqual(c.map((x) => x.id), [1, 2, 3, 10, 11]);
  assert.equal(c.find((x) => x.id === 11)!.esperandoHumano, true); assert.equal(c.find((x) => x.id === 11)!.sofiaAtendendo, true);
  // com a Sofia falando pelo conector, a fala dele não faz da conversa uma candidata
  assert.deepEqual(candidatas([conv(20, { last_non_activity_message: msg(1, 30, { sender: { type: 'user', id: 2 }, content: 'Oi!' }) })] as never, { agoraMs: AGORA, robos: ROBOS, conectorEhSofia: true }), []);
});

test('esperandoNaConta: o caso medido em produção (nota da demora por último, waiting_since zerado) aparece; quem a equipe respondeu e quem escreveu há 3 min não; do que espera há mais tempo para o menos', async () => {
  _esquecerEsperas();
  const conversas = [
    conv(3077, { waiting_since: null, last_activity_at: seg(960), last_non_activity_message: notaDaDemora(950) }),
    conv(3126, { waiting_since: null, last_activity_at: seg(1500), last_non_activity_message: notaDaDemora(1490) }),
    conv(3133, { waiting_since: null, last_activity_at: seg(4000 - 3900), last_non_activity_message: notaDaDemora(95) }),
    conv(4000, { last_activity_at: seg(60), last_non_activity_message: aviso(55) }),
    conv(4001, { last_activity_at: seg(3), last_non_activity_message: msg(0, 3) }),
  ];
  const mensagens: Record<number, unknown[]> = {
    3077: [msg(0, 960), aviso(955), notaDaDemora(950)], 3126: [msg(0, 1500), aviso(1495), notaDaDemora(1490)], 3133: [msg(0, 100), aviso(95), notaDaDemora(95)],
    4000: [msg(0, 120), aviso(115), msg(1, 60), aviso(55)], 4001: [msg(0, 3)],
  };
  const r = await esperandoNaConta(1, conversas as never, { agoraMs: AGORA, robos: ROBOS, conectorEhSofia: false, ler: async (id) => mensagens[id]! });
  assert.deepEqual(r.itens.map((x) => x.id), [3126, 3077, 3133], 'o que espera há mais tempo primeiro; 4000 (a equipe respondeu) e 4001 (3 min) fora');
  assert.equal(r.parcial, false);
});

test('esperandoNaConta: leitura guardada por conta (só relê quando a conversa muda), pedido repetido não lê nada; conta diferente não divide a leitura', async () => {
  _esquecerEsperas();
  let leituras = 0; const msgs = [msg(0, 60)];
  const ler = async () => { leituras++; return msgs; };
  const c1 = [conv(1, { last_activity_at: seg(60), last_non_activity_message: msg(0, 60) })];
  const base = { agoraMs: AGORA, robos: ROBOS, conectorEhSofia: false, ler };
  await esperandoNaConta(7, c1 as never, base); await esperandoNaConta(7, c1 as never, base); await esperandoNaConta(7, c1 as never, base);
  assert.equal(leituras, 1, 'três pedidos (três abas): uma leitura');
  await esperandoNaConta(8, c1 as never, base); assert.equal(leituras, 2, 'outra conta: leitura própria');
  await esperandoNaConta(7, [conv(1, { last_activity_at: seg(1), last_non_activity_message: msg(0, 1) })] as never, base); assert.equal(leituras, 3, 'a conversa mudou: relê');
  await esperandoNaConta(7, [conv(1, { last_activity_at: seg(1), labels: ['esperando-humano'], last_non_activity_message: msg(0, 1) })] as never, base); assert.equal(leituras, 4, 'etiqueta da Sofia mudou: relê');
});

test('esperandoNaConta: leitura que falha NÃO é guardada e a conversa entra provisoriamente (errar para o lado de mostrar), com parcial; passando do teto de leituras o resto também entra provisório', async () => {
  _esquecerEsperas();
  let falha = true; let chamadas = 0;
  const conversas = [conv(1, { last_activity_at: seg(60), last_non_activity_message: msg(0, 60) })];
  const base = { agoraMs: AGORA, robos: ROBOS, conectorEhSofia: false, ler: async () => { chamadas++; if (falha) throw new Error('rede'); return [msg(1, 10)]; } };
  const a = await esperandoNaConta(1, conversas as never, base);
  assert.deepEqual(a.itens.map((x) => x.id), [1]); assert.equal(a.parcial, true);
  falha = false;
  const b = await esperandoNaConta(1, conversas as never, base);
  assert.deepEqual(b.itens, [], 'a leitura seguinte achou a resposta da equipe'); assert.equal(b.parcial, false); assert.equal(chamadas, 2, 'a falha não ficou guardada');
  _esquecerEsperas();
  const muitas = Array.from({ length: MAX_LEITURAS_POR_PEDIDO + 20 }, (_, i) => conv(100 + i, { last_activity_at: seg(60), last_non_activity_message: msg(0, 60) }));
  let lidas = 0;
  const c = await esperandoNaConta(1, muitas as never, { agoraMs: AGORA, robos: ROBOS, conectorEhSofia: false, ler: async () => { lidas++; return [msg(1, 10)]; } });
  assert.equal(lidas, MAX_LEITURAS_POR_PEDIDO); assert.equal(c.parcial, true);
  assert.equal(c.itens.length, 20, 'as 20 que não deu para ler agora entram provisoriamente; as lidas (equipe respondeu) saem');
  const d = await esperandoNaConta(1, muitas as never, { agoraMs: AGORA, robos: ROBOS, conectorEhSofia: false, ler: async () => { lidas++; return [msg(1, 10)]; } });
  assert.equal(d.itens.length, 0); assert.equal(d.parcial, false, 'no pedido seguinte as 20 restantes são lidas');
});

test('esperandoNaConta: com a etiqueta sofia-atendendo só entra depois de 10 min; no máximo 200 no chip', async () => {
  _esquecerEsperas();
  const c = [conv(1, { labels: ['sofia-atendendo'], last_activity_at: seg(8), last_non_activity_message: msg(0, 8) }), conv(2, { labels: ['sofia-atendendo'], last_activity_at: seg(12), last_non_activity_message: msg(0, 12) })];
  const r = await esperandoNaConta(1, c as never, { agoraMs: AGORA, robos: ROBOS, conectorEhSofia: false, ler: async (id) => [msg(0, id === 1 ? 8 : 12)] });
  assert.deepEqual(r.itens.map((x) => x.id), [2]);
  _esquecerEsperas();
  const muitas = Array.from({ length: 260 }, (_, i) => conv(1000 + i, { last_activity_at: seg(60), last_non_activity_message: msg(0, 60) }));
  const m = await esperandoNaConta(1, muitas as never, { agoraMs: AGORA, robos: ROBOS, conectorEhSofia: false, ler: async () => [msg(0, 60)] });
  assert.equal(m.itens.length, 200);
});
