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

const { precisaDaPaginaAnterior, candidatas, desdeDaEspera, jaEstaEsperando, esperandoNaConta, _esquecerEsperas, MAX_LEITURAS_POR_PEDIDO, JANELA_DA_ESPERA_DIAS } = await import('./chatwoot-esperando-atendimento.js');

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
  // contato interno marcado no ATRIBUTO do contato (sem a etiqueta) também fica fora, como na porta da Sofia (chatwoot-porta.ts)
  assert.deepEqual(candidatas([conv(30, { meta: { sender: { identifier: '5511999990000', custom_attributes: { interno: 'sim' } } } }), conv(31, { meta: { sender: { identifier: '5511999990001', custom_attributes: { interno: 'nao' } } } })] as never, { agoraMs: AGORA, robos: ROBOS, conectorEhSofia: false }).map((x) => x.id), [31]);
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

test('esperandoNaConta: pedidos SIMULTÂNEOS dividem a leitura em andamento — 5 abas frias sobre 47 candidatas leem 47 vezes, não 235', async () => {
  _esquecerEsperas();
  const conversas = Array.from({ length: 47 }, (_, i) => conv(500 + i, { last_activity_at: seg(60), last_non_activity_message: msg(0, 60) }));
  const lidas = new Map<number, number>(); let soltar!: () => void; const portao = new Promise<void>((r) => { soltar = r; });
  const ler = async (id: number) => { lidas.set(id, (lidas.get(id) ?? 0) + 1); await portao; return [msg(0, 60)]; };
  const pedidos = Array.from({ length: 5 }, () => esperandoNaConta(4, conversas as never, { agoraMs: AGORA, robos: ROBOS, conectorEhSofia: false, ler }));
  await new Promise((r) => setTimeout(r, 20)); // todos os 5 já pediram e as leituras estão em andamento
  soltar();
  const rs = await Promise.all(pedidos);
  assert.equal([...lidas.values()].reduce((t, n) => t + n, 0), 47, 'uma leitura por conversa, não uma por aba');
  assert.ok([...lidas.values()].every((n) => n === 1));
  for (const r of rs) { assert.equal(r.itens.length, 47); assert.equal(r.parcial, false); }
});

test('esperandoNaConta: a leitura em andamento que FALHA não fica presa — as abas que a dividiam entram provisórias e a seguinte lê de novo', async () => {
  _esquecerEsperas();
  const conversas = [conv(1, { last_activity_at: seg(60), last_non_activity_message: msg(0, 60) })];
  let n = 0; let falha = true;
  const ler = async () => { n++; await new Promise((r) => setTimeout(r, 10)); if (falha) throw new Error('rede'); return [msg(1, 10)]; };
  const base = { agoraMs: AGORA, robos: ROBOS, conectorEhSofia: false, ler };
  const [a, b] = await Promise.all([esperandoNaConta(1, conversas as never, base), esperandoNaConta(1, conversas as never, base)]);
  assert.equal(n, 1); assert.equal(a.parcial, true); assert.equal(b.parcial, true);
  falha = false;
  const c = await esperandoNaConta(1, conversas as never, base);
  assert.equal(n, 2, 'a promessa que falhou saiu do mapa'); assert.deepEqual(c.itens, []);
});

test('esperandoNaConta: sem leitura (falhou ou passou do teto) só entra provisória a conversa cuja ÚLTIMA mensagem é do paciente — robô, disparo e nota não (a nossa mensagem de espera conta como do paciente: ele estava esperando)', async () => {
  _esquecerEsperas();
  const conversas = [
    conv(1, { last_activity_at: seg(60), last_non_activity_message: msg(0, 60) }), // paciente
    conv(2, { last_activity_at: seg(60), last_non_activity_message: msg(1, 60, { sender: { type: 'user', id: 2 }, content: 'Lembrete', content_attributes: { regua: true } }) }), // régua/disparo
    conv(3, { last_activity_at: seg(60), last_non_activity_message: msg(3, 60) }), // template do robô
    conv(4, { last_activity_at: seg(60), last_non_activity_message: notaDaDemora(60) }), // nota
    conv(5, { last_activity_at: seg(60), last_non_activity_message: aviso(60) }), // a nossa mensagem de espera: só sai com o paciente esperando e some se a equipe responde depois
    conv(6, { last_activity_at: seg(60), last_non_activity_message: undefined }), // sem informação
  ];
  const r = await esperandoNaConta(1, conversas as never, { agoraMs: AGORA, robos: ROBOS, conectorEhSofia: false, ler: async () => { throw new Error('rede'); } });
  assert.deepEqual(r.itens.map((x) => x.id).sort((a, b) => a - b), [1, 5]); assert.equal(r.parcial, true);
  // e o mesmo vale para o que passou do teto de leituras
  _esquecerEsperas();
  const muitas = Array.from({ length: MAX_LEITURAS_POR_PEDIDO + 5 }, (_, i) => conv(100 + i, { last_activity_at: seg(60), last_non_activity_message: i % 2 ? msg(0, 60) : notaDaDemora(60) }));
  const t = await esperandoNaConta(1, muitas as never, { agoraMs: AGORA, robos: ROBOS, conectorEhSofia: false, ler: async () => [msg(1, 10)] });
  assert.equal(t.parcial, true); assert.equal(t.itens.length, 2, 'das 5 sem leitura (ids 250..254 pela ordem), só as do paciente');
});

test('precisaDaPaginaAnterior: só quando a página veio cheia e NENHUMA mensagem dela é resposta da equipe/Sofia ou passagem (robô e paciente não encerram a espera)', () => {
  const doPaciente = Array.from({ length: 20 }, (_, i) => msg(0, 100 - i));
  assert.equal(precisaDaPaginaAnterior(doPaciente, o), true, 'cheia, só paciente: o paciente pode ter começado antes');
  assert.equal(precisaDaPaginaAnterior([...doPaciente.slice(0, 18), msg(3, 50), msg(1, 40, { sender: { type: 'user', id: 2 }, content: 'Lembrete', content_attributes: { regua: true } })], o), true, 'robô e régua não encerram a espera: o começo dela pode estar na página anterior');
  assert.equal(precisaDaPaginaAnterior(doPaciente.slice(0, 19), o), false, 'página não cheia = a conversa inteira');
  assert.equal(precisaDaPaginaAnterior([...doPaciente.slice(0, 19), aviso(5)], o), true, 'o aviso de espera não é resposta');
  assert.equal(precisaDaPaginaAnterior([msg(1, 200), ...doPaciente.slice(0, 19)], o), false, 'tem resposta de gente na página');
  assert.equal(precisaDaPaginaAnterior([msg(1, 200, { sender: { type: 'agent_bot', id: 1 } }), ...doPaciente.slice(0, 19)], o), false, 'a Sofia respondeu: o piso');
  assert.equal(precisaDaPaginaAnterior([passagem(200), ...doPaciente.slice(0, 19)], o), false, 'a passagem da Sofia abre a espera');
});

test('esperandoNaConta: a leitura guardada vale só para QUEM é robô: o /profile que falhou (só o 2) e voltou (2 e 22) refaz a leitura em vez de prender a conclusão errada', async () => {
  _esquecerEsperas();
  let leituras = 0;
  const doConector = msg(1, 30, { sender: { type: 'user', id: 22 }, content: 'Mensagem automática' });
  const m60 = msg(0, 60); const m20 = msg(0, 20);
  const c = [conv(1, { last_activity_at: seg(20), last_non_activity_message: m20 })];
  const ler = async () => { leituras++; return [m60, doConector, m20]; };
  const sem = await esperandoNaConta(4, c as never, { agoraMs: AGORA, robos: new Set([2]), conectorEhSofia: false, ler });
  assert.deepEqual(sem.itens.map((x) => x.desde), [seg(20) * 1000], 'sem saber quem é o conector, a fala dele conta como gente: a espera abre na 2ª mensagem do paciente');
  const com = await esperandoNaConta(4, c as never, { agoraMs: AGORA, robos: new Set([2, 22]), conectorEhSofia: false, ler });
  assert.equal(leituras, 2, 'o conjunto de robôs mudou: relê');
  assert.deepEqual(com.itens.map((x) => x.desde), [seg(60) * 1000], 'o conector é robô: o paciente espera desde a 1ª mensagem');
});

test('esperandoNaConta: passado o PRAZO o pedido responde com o que já leu (parcial) sem esperar a fila do freio; a leitura segue em segundo plano e o pedido seguinte a encontra guardada', async () => {
  _esquecerEsperas();
  let leituras = 0;
  const conversas = [conv(1, { last_activity_at: seg(60), last_non_activity_message: msg(0, 60) }), conv(2, { last_activity_at: seg(60), last_non_activity_message: msg(0, 60) })];
  let soltar!: () => void; const fila = new Promise<void>((r) => { soltar = r; });
  const ler = async (id: number) => { leituras++; if (id === 2) await fila; return [msg(1, 10)]; }; // a 2 fica na fila do freio até eu soltar
  const a = await esperandoNaConta(1, conversas as never, { agoraMs: AGORA, robos: ROBOS, conectorEhSofia: false, ler, prazoMs: 30 }); // sem o prazo isto nunca voltaria
  assert.equal(a.parcial, true);
  assert.deepEqual(a.itens.map((x) => x.id), [2], 'a 1 foi lida (a equipe respondeu); a 2 entra provisória (o paciente falou por último)');
  soltar(); await new Promise((r) => setTimeout(r, 20)); // a leitura em andamento termina e se guarda
  const b = await esperandoNaConta(1, conversas as never, { agoraMs: AGORA, robos: ROBOS, conectorEhSofia: false, ler, prazoMs: 30 });
  assert.equal(leituras, 2, 'a leitura que estava em andamento terminou e foi guardada: nada lido de novo');
  assert.equal(b.parcial, false); assert.deepEqual(b.itens, []);
});

test('esperandoNaConta: com a NOSSA mensagem de espera por último e a leitura falhando, a conversa já entra (a espera é mais velha que o aviso), sem esperar o aviso completar 5 min', async () => {
  _esquecerEsperas();
  const recente = [conv(1, { last_activity_at: seg(1), last_non_activity_message: aviso(1) })];
  const r = await esperandoNaConta(1, recente as never, { agoraMs: AGORA, robos: ROBOS, conectorEhSofia: false, ler: async () => { throw new Error('rede'); } });
  assert.deepEqual(r.itens.map((x) => x.id), [1]); assert.equal(r.parcial, true);
  assert.equal(r.itens[0]!.desde, seg(1) * 1000 - 5 * 60_000, 'conta desde 5 min antes do aviso (o mínimo da demora), não desde o aviso');
});
