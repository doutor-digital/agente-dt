/**
 * Relógio de presença: um teste por regra. Ids e nomes FICTÍCIOS.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { automacaoPorId, verificarCatalogo } from './automacoes.js';
import {
  LIMITE_SEM_RESPONDER_MIN,
  MAX_ENVIOS_POR_CICLO,
  cicloPresenca,
  conversaEmEsperaDeRaw,
  decidirEpisodio,
  destinoDaPresenca,
  esperaMaisAntiga,
  membrosHumanos,
  mensagemDeRaw,
  montarResumo,
  primeiroNome,
  respostaDaConversa,
  textoDoAviso,
  textoDoResumo,
  type ConversaEmEspera,
  type EpisodioAberto,
  type MensagemDaConversa,
  type PortasDaPresenca,
  type PortasDoResumo,
} from './chatwoot-presenca.js';
import type { ConfigDoRodizio } from './chatwoot-rodizio.js';

const MIN = 60_000;
const AGORA = Date.UTC(2026, 11, 7, 15, 0, 0);
const ESC = { dias: [1], inicio: '08:00', fim: '18:00' };
const cfg: ConfigDoRodizio = { slug: 'doutor-hernia-exemplo', caixas: [10], agentes: [11, 12, 13, 20, 21, 22, 23, 24, 25, 26, 27, 28].map((id) => ({ id, escala: ESC })), esperaMin: 5, intervaloMin: 90, idadeMaxHoras: 48 };
const espera = (id: number, o: Partial<ConversaEmEspera> = {}): ConversaEmEspera => ({ id, donoId: null, etiquetas: [], status: 'open', esperaDesde: AGORA - 40 * MIN, ...o });

test('membros: só humanos (nunca 2, 3 e 7), sem repetir; busy conta como online', () => {
  const m = membrosHumanos({ payload: [{ id: 2, name: 'Robô', availability_status: 'online' }, { id: 3 }, { id: 7 }, { id: 11, name: 'Ana Souza', availability_status: 'online' }, { id: 12, name: 'Bia', availability_status: 'offline' }, { id: 13, name: 'Cris', availability_status: 'busy' }, { id: 11 }] });
  assert.deepEqual(m.map((x) => [x.id, x.online]), [[11, true], [12, false], [13, true]]);
});

test('primeiro nome: só o primeiro; vazio vira «agente N»', () => {
  assert.equal(primeiroNome('Ana Maria Souza', 5), 'Ana');
  assert.equal(primeiroNome('  ', 5), 'agente 5');
});

test('paciente esperando: conversa dela ou sem dona; não a de outra, não a da Sofia atendendo, não a fechada', () => {
  const l = [espera(1, { donoId: 12, esperaDesde: AGORA - 90 * MIN }), espera(2, { donoId: 11, esperaDesde: AGORA - 50 * MIN }), espera(3, { esperaDesde: AGORA - 45 * MIN }), espera(4, { etiquetas: ['sofia-atendendo'], esperaDesde: AGORA - 200 * MIN }), espera(5, { status: 'resolved', esperaDesde: AGORA - 300 * MIN }), espera(6, { esperaDesde: null })];
  assert.equal(esperaMaisAntiga(l, 11), AGORA - 50 * MIN);
  assert.equal(esperaMaisAntiga([espera(1, { donoId: 12 })], 11), null);
});

test('conversa crua: waiting_since em segundos e dono', () => {
  const c = conversaEmEsperaDeRaw({ id: 4, status: 'open', waiting_since: Math.floor(AGORA / 1000), meta: { assignee: { id: 11 } }, labels: [] });
  assert.deepEqual([c?.donoId, c?.esperaDesde], [11, Math.floor(AGORA / 1000) * 1000]);
  assert.equal(conversaEmEsperaDeRaw({ id: 4, waiting_since: null })?.esperaDesde, null);
});

test('episódio: abre com online + espera; fecha quando responde ou sai; passa de 30 min uma vez e avisa uma vez', () => {
  const aberto = (o: Partial<EpisodioAberto> = {}): EpisodioAberto => ({ id: 1, inicio: AGORA - 40 * MIN, passou30Em: null, avisadoEm: null, ...o });
  assert.deepEqual(decidirEpisodio({ online: true, esperaDesde: AGORA - MIN, aberto: null, agora: AGORA }), { acao: 'abrir' });
  assert.deepEqual(decidirEpisodio({ online: false, esperaDesde: AGORA - 40 * MIN, aberto: aberto(), agora: AGORA }), { acao: 'fechar' });
  assert.deepEqual(decidirEpisodio({ online: true, esperaDesde: null, aberto: aberto(), agora: AGORA }), { acao: 'fechar' });
  assert.deepEqual(decidirEpisodio({ online: true, esperaDesde: AGORA - 40 * MIN, aberto: aberto({ inicio: AGORA - 10 * MIN }), agora: AGORA }), { acao: 'nada' }); // online há 10 min só
  assert.deepEqual(decidirEpisodio({ online: true, esperaDesde: AGORA - 10 * MIN, aberto: aberto(), agora: AGORA }), { acao: 'nada' }); // paciente espera há 10 min só
  assert.deepEqual(decidirEpisodio({ online: true, esperaDesde: AGORA - 40 * MIN, aberto: aberto(), agora: AGORA }), { acao: 'passou', avisar: true });
  assert.deepEqual(decidirEpisodio({ online: true, esperaDesde: AGORA - 40 * MIN, aberto: aberto({ passou30Em: AGORA - 2 * MIN, avisadoEm: AGORA - 2 * MIN }), agora: AGORA }), { acao: 'nada' }); // 1 por episódio
  assert.equal(LIMITE_SEM_RESPONDER_MIN, 30);
});

test('destino: só número; grupo, e-mail e texto são recusados; JSON por unidade', () => {
  assert.equal(destinoDaPresenca('5511999990000', 'x'), '5511999990000');
  assert.equal(destinoDaPresenca('11999990000', 'x'), null); // sem o 55 a Evolution não entrega
  assert.equal(destinoDaPresenca('120363000000000000@g.us', 'x'), null);
  assert.equal(destinoDaPresenca('5511999990000-1600000000', 'x'), null);
  assert.equal(destinoDaPresenca('', 'x'), null);
  assert.equal(destinoDaPresenca(undefined, 'x'), null);
  assert.equal(destinoDaPresenca('{"a":"5511999990000"}', 'a'), '5511999990000');
  assert.equal(destinoDaPresenca('{"a":"5511999990000"}', 'b'), null);
  assert.equal(destinoDaPresenca('{ruim', 'a'), null);
});

function mundo(o: { membros?: Array<{ id: number; nome: string; online: boolean }>; conversas?: ConversaEmEspera[]; aberto?: Record<number, EpisodioAberto | null>; emHorario?: boolean; enviaOk?: boolean; noTurno?: number[] }) {
  const gravadas: unknown[] = [];
  const enviados: string[] = [];
  const log: string[] = [];
  const abertos = { ...(o.aberto ?? {}) };
  const p: PortasDaPresenca = {
    membros: async () => o.membros ?? [],
    conversasEmEspera: async () => o.conversas ?? [],
    turno: async () => o.noTurno ?? (o.membros ?? []).map((x) => x.id),
    gravarAmostras: async (l) => void gravadas.push(...l),
    episodioAberto: async (a) => abertos[a] ?? null,
    abrirEpisodio: async (a) => void log.push(`abrir ${a}`),
    atualizarEpisodio: async (id, c) => void log.push(`atualizar ${id} ${Object.keys(c).join(',')}`),
    enviar: async (t) => {
      enviados.push(t);
      return o.enviaOk ?? true;
    },
    emHorario: async () => o.emHorario ?? true,
    agora: () => AGORA,
  };
  return { p, gravadas, enviados, log };
}
const ep = (o: Partial<EpisodioAberto> = {}): EpisodioAberto => ({ id: 7, inicio: AGORA - 40 * MIN, passou30Em: null, avisadoEm: null, ...o });

test('ciclo: grava uma amostra por agente (online, no turno, esperando) e abre o episódio', async () => {
  const m = mundo({ membros: [{ id: 11, nome: 'Ana', online: true }, { id: 12, nome: 'Bia', online: false }], conversas: [espera(1, { esperaDesde: AGORA - MIN })], noTurno: [11, 12] });
  const r = await cicloPresenca(m.p, cfg, 'ligado', 'Exemplo', true);
  assert.deepEqual(m.gravadas, [{ agenteId: 11, status: 'online', noTurno: true, esperando: true }, { agenteId: 12, status: 'offline', noTurno: true, esperando: false }]);
  assert.equal(r.abertos, 1);
  assert.deepEqual(m.log, ['abrir 11']);
});

test('ciclo: aviso na hora, 1 vez por episódio, só primeiro nome e sem dado de paciente', async () => {
  const m = mundo({ membros: [{ id: 11, nome: 'Ana Souza', online: true }], conversas: [espera(1)], aberto: { 11: ep() } });
  const r1 = await cicloPresenca(m.p, cfg, 'ligado', 'Exemplo', true);
  assert.equal(r1.avisos, 1);
  assert.equal(m.enviados.length, 1);
  assert.equal(m.enviados[0], textoDoAviso('Exemplo', 'Ana'));
  assert.ok(!/Souza|\d{8}/.test(m.enviados[0]!));
  assert.deepEqual(m.log, ['atualizar 7 passou30Em', 'atualizar 7 avisadoEm']);
  // já avisado: nada
  const m2 = mundo({ membros: [{ id: 11, nome: 'Ana', online: true }], conversas: [espera(1)], aberto: { 11: ep({ passou30Em: AGORA - 2 * MIN, avisadoEm: AGORA - 2 * MIN }) } });
  await cicloPresenca(m2.p, cfg, 'ligado', 'Exemplo', true);
  assert.deepEqual(m2.enviados, []);
});

test('ciclo: aviso que não saiu NÃO marca avisado (tenta no próximo)', async () => {
  const m = mundo({ membros: [{ id: 11, nome: 'Ana', online: true }], conversas: [espera(1)], aberto: { 11: ep() }, enviaOk: false });
  await cicloPresenca(m.p, cfg, 'ligado', 'Exemplo', true);
  assert.deepEqual(m.log, ['atualizar 7 passou30Em']);
});

test('ciclo: seco coleta e loga, mas não envia; sem destino também não envia', async () => {
  const a = mundo({ membros: [{ id: 11, nome: 'Ana', online: true }], conversas: [espera(1)], aberto: { 11: ep() } });
  await cicloPresenca(a.p, cfg, 'seco', 'Exemplo', true);
  assert.deepEqual(a.enviados, []);
  assert.equal(a.gravadas.length, 1);
  const b = mundo({ membros: [{ id: 11, nome: 'Ana', online: true }], conversas: [espera(1)], aberto: { 11: ep() } });
  await cicloPresenca(b.p, cfg, 'ligado', 'Exemplo', false);
  assert.deepEqual(b.enviados, []);
});

test('ciclo: episódio fecha quando ela deixa de estar online com paciente esperando', async () => {
  const m = mundo({ membros: [{ id: 11, nome: 'Ana', online: true }], conversas: [], aberto: { 11: ep() } });
  await cicloPresenca(m.p, cfg, 'ligado', 'Exemplo', true);
  assert.deepEqual(m.log, ['atualizar 7 fim']);
});

test('ciclo: fora do horário da unidade não lê nem grava', async () => {
  const m = mundo({ emHorario: false, membros: [{ id: 11, nome: 'Ana', online: true }] });
  const r = await cicloPresenca(m.p, cfg, 'ligado', 'Exemplo', true);
  assert.equal(r.motivo, 'fora-do-horario');
  assert.deepEqual(m.gravadas, []);
});

test('ciclo: teto de envios por ciclo', async () => {
  const membros = Array.from({ length: MAX_ENVIOS_POR_CICLO + 3 }, (_, i) => ({ id: 20 + i, nome: `P${i}`, online: true }));
  const aberto = Object.fromEntries(membros.map((x) => [x.id, ep({ id: x.id })]));
  const m = mundo({ membros, conversas: [espera(1)], aberto });
  await cicloPresenca(m.p, cfg, 'ligado', 'Exemplo', true);
  assert.equal(m.enviados.length, MAX_ENVIOS_POR_CICLO);
});

test('ciclo: erro num agente não derruba os outros', async () => {
  const m = mundo({ membros: [{ id: 11, nome: 'Ana', online: true }, { id: 12, nome: 'Bia', online: true }], conversas: [espera(1)] });
  const original = m.p.episodioAberto;
  m.p.episodioAberto = async (a) => {
    if (a === 11) throw new Error('banco');
    return original(a);
  };
  const r = await cicloPresenca(m.p, cfg, 'ligado', 'Exemplo', true);
  assert.equal(r.falhas, 1);
  assert.equal(m.gravadas.length, 2);
});

const msg = (tipo: 0 | 1, minuto: number, remetente: number | null = null, privada = false): MensagemDaConversa => ({ tipo, privada, em: AGORA + minuto * MIN, remetente });

test('1ª resposta: do 1º recado sem resposta até a resposta DELA; resposta de outro zera; nota privada não conta', () => {
  const de = AGORA - 60 * MIN;
  const ate = AGORA + 600 * MIN;
  assert.deepEqual(respostaDaConversa([msg(0, 0), msg(0, 2), msg(1, 10, 11)], 11, de, ate), { atendida: true, primeiraRespostaMs: 10 * MIN });
  // a Sofia (usuário 2) responde primeiro: a espera zera e a dela não vale como 1ª resposta
  assert.deepEqual(respostaDaConversa([msg(0, 0), msg(1, 1, 2), msg(0, 5), msg(1, 9, 11)], 11, de, ate), { atendida: true, primeiraRespostaMs: 4 * MIN });
  assert.deepEqual(respostaDaConversa([msg(0, 0), msg(1, 1, 12), msg(1, 3, 11)], 11, de, ate), { atendida: true, primeiraRespostaMs: null });
  assert.deepEqual(respostaDaConversa([msg(0, 0), msg(1, 5, 11, true)], 11, de, ate), { atendida: false, primeiraRespostaMs: null });
  assert.deepEqual(respostaDaConversa([msg(0, 0)], 11, de, ate), { atendida: false, primeiraRespostaMs: null });
});

test('mensagem crua: tipo, remetente usuário e privada', () => {
  assert.deepEqual(mensagemDeRaw({ message_type: 1, private: false, created_at: 1000, sender: { id: 11, type: 'user' } }), { tipo: 1, privada: false, em: 1_000_000, remetente: 11 });
  assert.equal(mensagemDeRaw({ message_type: 2, created_at: 1 }), null);
  assert.equal(mensagemDeRaw({ message_type: 0, created_at: 1, sender: { id: 5, type: 'contact' } })?.remetente, null);
});

test('resumo: minutos online, offline no turno, atendidas, 1ª resposta média e vezes sem responder', async () => {
  const p: PortasDoResumo = {
    membros: async () => [{ id: 11, nome: 'Ana Souza', online: true }, { id: 12, nome: 'Bia', online: false }],
    totaisDoDia: async () => [{ agenteId: 11, amostrasOnline: 200, amostrasOfflineNoTurno: 15, vezesSemResponder: 1 }, { agenteId: 12, amostrasOnline: 0, amostrasOfflineNoTurno: 100, vezesSemResponder: 0 }],
    conversasDoDia: async () => ({ lista: [{ id: 1, donoId: 11 }, { id: 2, donoId: 11 }, { id: 3, donoId: 99 }, { id: 4, donoId: null }], truncada: false }),
    mensagens: async (c) => (c === 1 ? [msg(0, 0), msg(1, 4, 11)] : c === 2 ? [msg(0, 0), msg(1, 8, 11)] : c === 3 ? [msg(0, 0), msg(1, 2, 12)] : []),
  };
  const { linhas, parcial } = await montarResumo(p, cfg, AGORA - 60 * MIN, AGORA + 600 * MIN);
  assert.equal(parcial, false);
  assert.deepEqual(linhas[0], { nome: 'Ana', minOnline: 400, minOfflineNoTurno: 30, atendidas: 2, primeiraRespostaMin: 6, vezesSemResponder: 1 });
  assert.equal(linhas[1]!.nome, 'Bia');
  assert.deepEqual([linhas[1]!.atendidas, linhas[1]!.primeiraRespostaMin], [1, 2]); // respondeu uma conversa de dona de outra: conta para quem respondeu
  const t = textoDoResumo('Exemplo', '2026-12-07', linhas, parcial);
  assert.match(t, /07\/12/);
  assert.match(t, /Ana: online 6h40; offline no turno 30 min; 2 conversas; 1ª resposta 6 min; 1 vez/);
  assert.ok(!/Souza/.test(t));
});

test('resumo: teto de leituras de mensagens marca como parcial', async () => {
  let leituras = 0;
  const p: PortasDoResumo = {
    membros: async () => [{ id: 11, nome: 'Ana', online: true }],
    totaisDoDia: async () => [{ agenteId: 11, amostrasOnline: 1, amostrasOfflineNoTurno: 0, vezesSemResponder: 0 }],
    conversasDoDia: async () => ({ lista: Array.from({ length: 400 }, (_, i) => ({ id: i + 1, donoId: 11 })), truncada: false }),
    mensagens: async () => (leituras++, [msg(0, 0), msg(1, 1, 11)]),
  };
  const { parcial } = await montarResumo(p, cfg, AGORA - 60 * MIN, AGORA + 600 * MIN);
  assert.equal(parcial, true);
  assert.ok(leituras <= 150);
});

test('catálogo: chave por unidade, tem seco, nasce ligada (decisão da Suzanne) e não exige o seco antes', () => {
  const a = automacaoPorId('chatwoot-presenca');
  assert.ok(a);
  assert.equal(a!.chave, 'CRM_PRESENCA_SLUGS');
  assert.equal(a!.temSeco, true);
  assert.equal(a!.quandoVazio, 'todas');
  assert.ok(!a!.exigeSecoAntes);
  assert.deepEqual(verificarCatalogo(), []);
});

test('ciclo: episódio de ontem (aberto há mais de 6 h) é fechado e não gera aviso falso na manhã seguinte', async () => {
  const m = mundo({ membros: [{ id: 11, nome: 'Ana', online: true }], conversas: [espera(1, { esperaDesde: AGORA - 15 * 60 * MIN })], aberto: { 11: ep({ inicio: AGORA - 15 * 60 * MIN }) } });
  await cicloPresenca(m.p, cfg, 'ligado', 'Exemplo', true);
  assert.deepEqual(m.enviados, []);
  assert.deepEqual(m.log, ['atualizar 7 fim', 'abrir 11']);
});

test('ciclo: só entra quem está no rodízio (gerente/gestão que é membro da caixa fica de fora)', async () => {
  const m = mundo({ membros: [{ id: 11, nome: 'Ana', online: true }, { id: 99, nome: 'Gestora', online: true }], conversas: [espera(1)], noTurno: [11] });
  await cicloPresenca(m.p, cfg, 'ligado', 'Exemplo', true);
  assert.deepEqual(m.gravadas.map((g: any) => g.agenteId), [11]);
});

test('conversa sem dona só conta como espera de quem está no turno', () => {
  assert.equal(esperaMaisAntiga([espera(1)], 11, false), null);
  assert.equal(esperaMaisAntiga([espera(1)], 11, true), AGORA - 40 * MIN);
  assert.equal(esperaMaisAntiga([espera(1, { donoId: 11 })], 11, false), AGORA - 40 * MIN);
});
