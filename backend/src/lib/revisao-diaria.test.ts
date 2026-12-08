import test from 'node:test';
import assert from 'node:assert/strict';
import {
  amostrar,
  estaNaHoraDaRevisao,
  hojeEmBelem,
  interpretarVeredito,
  montarPedidoDoJuiz,
  ontemEmBelem,
  passoDaRevisao,
  textoDoResumo,
  TETO_DA_AMOSTRA,
  type Candidata,
  type ConversaLida,
  type DepsDaRevisao,
} from './revisao-diaria.js';
import { passoDaUnidade, estadoDaRevisao, modeloDoJuiz, zapDaRevisaoLigado, type DepsDoRelogio } from './revisao-diaria-worker.js';
import type { MensagemDaConversa } from './sinal-de-erro.js';

// 08/12 10:30 UTC = 07:30 em Belém; «ontem» = 07/12
const SETE_E_MEIA = new Date('2026-12-08T10:30:00.000Z');
const ontem = (hora: number, min = 0) => new Date(Date.UTC(2026, 11, 7, hora + 3, min));
let seq = 100;
const m = (papel: MensagemDaConversa['papel'], em: Date, texto: string): MensagemDaConversa => ({ id: ++seq, papel, em, texto });

// ── o dia ─────────────────────────────────────────────────────────────────────────────────────────────────────

test('ontem em Belém: o dia e os dois instantes (UTC-3, sem horário de verão)', () => {
  const o = ontemEmBelem(SETE_E_MEIA);
  assert.equal(o.dia, '2026-12-07');
  assert.equal(o.de.toISOString(), '2026-12-07T03:00:00.000Z');
  assert.equal(o.ate.toISOString(), '2026-12-08T03:00:00.000Z');
});

test('a virada do dia é a de Belém, não a do UTC: 01:00 UTC do dia 8 ainda é noite do dia 7 em Belém', () => {
  assert.equal(hojeEmBelem(new Date('2026-12-08T01:00:00.000Z')), '2026-12-07');
  assert.equal(ontemEmBelem(new Date('2026-12-08T01:00:00.000Z')).dia, '2026-12-06');
  assert.equal(ontemEmBelem(new Date('2027-01-01T10:00:00.000Z')).dia, '2026-12-31');
});

test('a hora da revisão: de 7h até antes das 12h de Belém', () => {
  assert.equal(estaNaHoraDaRevisao(new Date('2026-12-08T09:59:00.000Z')), false); // 06:59
  assert.equal(estaNaHoraDaRevisao(new Date('2026-12-08T10:00:00.000Z')), true); // 07:00
  assert.equal(estaNaHoraDaRevisao(new Date('2026-12-08T14:59:00.000Z')), true); // 11:59
  assert.equal(estaNaHoraDaRevisao(new Date('2026-12-08T15:00:00.000Z')), false); // 12:00
});

// ── a amostra ─────────────────────────────────────────────────────────────────────────────────────────────────

const cand = (i: number, papel: 'sofia' | 'robo', comSinal = false): Candidata => ({ conversationId: i, mensagemId: i * 10, papel, em: ontem(8, i % 50), texto: `t${i}`, regra: papel === 'robo' ? 'consulta-vespera' : 'sofia', comSinal });

test('menos de 60 mensagens: entram todas', () => {
  const todas = Array.from({ length: 59 }, (_, i) => cand(i, i % 3 ? 'sofia' : 'robo'));
  assert.equal(amostrar(todas, '2026-12-07').length, 59);
});

test('mais de 60: o teto vale; com sinal do paciente primeiro, depois a régua, depois a Sofia sorteada (estável)', () => {
  const sinal = [cand(1, 'sofia', true), cand(2, 'robo', true)];
  const regua = Array.from({ length: 50 }, (_, i) => cand(100 + i, 'robo'));
  const sofia = Array.from({ length: 200 }, (_, i) => cand(1000 + i, 'sofia'));
  const a = amostrar([...sofia, ...regua, ...sinal], '2026-12-07');
  assert.equal(a.length, TETO_DA_AMOSTRA);
  const ids = new Set(a.map((c) => c.conversationId));
  assert.ok(ids.has(1) && ids.has(2), 'as que o paciente já reclamou entram sempre');
  assert.equal(regua.filter((c) => ids.has(c.conversationId)).length, 50, 'todas as da régua entram');
  assert.equal(sofia.filter((c) => ids.has(c.conversationId)).length, 8, 'o resto é da Sofia');
  // repetir o passo no mesmo dia escolhe as mesmas
  assert.deepEqual(amostrar([...sinal, ...regua, ...sofia], '2026-12-07').map((c) => c.mensagemId), a.map((c) => c.mensagemId));
  // outro dia, outro sorteio da Sofia
  assert.notDeepEqual(amostrar([...sinal, ...regua, ...sofia], '2026-12-06').map((c) => c.mensagemId), a.map((c) => c.mensagemId));
});

// ── o pedido e o veredito ─────────────────────────────────────────────────────────────────────────────────────

test('o pedido ao juiz: fatos, antes, a mensagem marcada, depois — e telefone mascarado', () => {
  const antes = m('paciente', ontem(9, 0), 'oi, meu fone é (94) 99111-2233');
  const alvo = m('robo', ontem(9, 5), 'Lembrando da sua consulta amanhã às 14h.');
  const depois = m('paciente', ontem(9, 10), 'já fui ontem');
  const c: Candidata = { conversationId: 1, mensagemId: alvo.id, papel: 'robo', em: alvo.em, texto: alvo.texto, regra: 'consulta-vespera', comSinal: false };
  const p = montarPedidoDoJuiz(c, [depois, alvo, antes], { data_consulta: '2026-12-09', hora_consulta: '14:00' });
  assert.ok(p.user.includes('data_consulta: 2026-12-09'));
  assert.ok(p.user.includes('[PACIENTE]') && p.user.includes('>>> [AUTOMÁTICA (régua/rotina)] Lembrando'));
  assert.ok(p.user.indexOf('oi, meu fone') < p.user.indexOf('>>>') && p.user.indexOf('>>>') < p.user.indexOf('já fui ontem'));
  assert.ok(!p.user.includes('99111-2233'), 'telefone não vai ao modelo');
  assert.ok(p.system.includes('SOMENTE um JSON'));
});

test('veredito: só aceita o formato; suspeita sem motivo válido não vira registro', () => {
  assert.deepEqual(interpretarVeredito('{"veredito":"ok","motivos":[],"explicacao":""}'), { veredito: 'ok', motivos: [], explicacao: '' });
  const s = interpretarVeredito('```json\n{"veredito":"suspeita","motivos":["repetida","tom-errado","inventado"],"explicacao":"liga (94) 99111-2233"}\n```');
  assert.deepEqual(s?.motivos, ['repetida', 'tom-errado']);
  assert.ok(!s?.explicacao.includes('99111'), 'a explicação também sai mascarada');
  assert.equal(interpretarVeredito('{"veredito":"suspeita","motivos":["inventado"]}'), null);
  assert.equal(interpretarVeredito('{"veredito":"talvez"}'), null);
  assert.equal(interpretarVeredito('não é json'), null);
  assert.equal(interpretarVeredito(''), null);
});

// ── o resumo ao João ──────────────────────────────────────────────────────────────────────────────────────────

test('sem nada no dia: a frase combinada', () => {
  const t = textoDoResumo({ dia: '2026-12-07', unidade: 'parauapebas', revisadas: 42, semVeredito: 0, suspeitas: [], sinais: [] });
  assert.ok(t.startsWith('✅ Nenhum erro provável ontem'));
  assert.ok(t.includes('42 mensagens revisadas'));
});

test('com casos: 1 linha por caso, com o link e o motivo; o excesso vira «e mais N»', () => {
  const suspeitas = Array.from({ length: 10 }, (_, i) => ({ link: `https://crm.exemplo/app/accounts/1/conversations/${i}`, rotulo: 'repetida (consulta-vespera)' }));
  const t = textoDoResumo({ dia: '2026-12-07', unidade: 'parauapebas', revisadas: 60, semVeredito: 2, suspeitas, sinais: [{ link: null, rotulo: 'diz que já foi à consulta' }] });
  assert.ok(t.includes('Revisão de ontem (07/12)'));
  assert.ok(t.includes('1. repetida (consulta-vespera) — https://crm.exemplo/app/accounts/1/conversations/0'));
  assert.ok(t.includes('… e mais 2 na tela de revisão'));
  assert.ok(t.includes('1. diz que já foi à consulta') && !t.includes('diz que já foi à consulta —'));
  assert.ok(!t.includes('✅'));
});

// ── o passo, com as portas falsas ─────────────────────────────────────────────────────────────────────────────

function mundo(opcoes: { julgar?: (user: string) => string; conversas?: ConversaLida[]; jaFeitas?: string[] } = {}) {
  const alvoErrado = m('robo', ontem(10, 0), 'Lembrando da sua consulta amanhã às 14h.');
  const resposta = m('paciente', ontem(10, 20), 'Já fui ontem');
  const sofiaMsg = m('sofia', ontem(11, 0), 'Oi! Como posso ajudar?');
  const conversas: ConversaLida[] = opcoes.conversas ?? [
    { id: 7, fatos: { data_consulta: '2026-12-09' }, mensagens: [alvoErrado, resposta] },
    { id: 8, fatos: {}, mensagens: [sofiaMsg] },
  ];
  const gravadas = { sinais: [] as unknown[], revisoes: [] as Array<{ dia: string; linhas: unknown[] }> };
  const pedidos: string[] = [];
  const deps: DepsDaRevisao = {
    async lerConversas() {
      return conversas;
    },
    regraDaMensagem: (_c, _em) => 'consulta-vespera',
    async julgar(p) {
      pedidos.push(p.user);
      if (opcoes.julgar) return opcoes.julgar(p.user);
      return p.user.includes('Lembrando') ? '{"veredito":"suspeita","motivos":["dado-nao-bate"],"explicacao":"consulta já aconteceu"}' : '{"veredito":"ok","motivos":[],"explicacao":""}';
    },
    async gravarSinais(s) {
      gravadas.sinais.push(...s);
      return s.length;
    },
    async gravarRevisoes(dia, linhas) {
      gravadas.revisoes.push({ dia, linhas });
    },
    linkDaConversa: (c) => `https://crm.exemplo/c/${c}`,
    async jaRevisadas() {
      return new Set(opcoes.jaFeitas ?? []);
    },
  };
  return { deps, gravadas, pedidos, alvoErrado, sofiaMsg };
}

test('o passo: acha o sinal, julga as 2 mensagens de ontem, grava com o dia de ontem e monta o resumo com os links', async () => {
  const { deps, gravadas } = mundo();
  const r = await passoDaRevisao(deps, { agora: SETE_E_MEIA, unidade: 'parauapebas' });
  assert.equal(r.dia, '2026-12-07');
  assert.equal(r.candidatas, 2);
  assert.equal(r.revisadas, 2);
  assert.equal(r.suspeitas, 1);
  assert.equal(r.sinaisNovos, 1);
  assert.equal(gravadas.revisoes[0].dia, '2026-12-07');
  assert.equal(gravadas.sinais.length, 1);
  assert.ok(r.texto.includes('data/hora/valor que não bate (consulta-vespera) — https://crm.exemplo/c/7'));
  assert.ok(r.texto.includes('diz que já foi à consulta — https://crm.exemplo/c/7'));
});

test('a falha do juiz numa mensagem não derruba as outras: conta «sem veredito» e segue', async () => {
  let n = 0;
  const { deps, gravadas } = mundo({
    julgar: () => {
      if (++n === 1) throw new Error('timeout');
      return '{"veredito":"ok","motivos":[],"explicacao":""}';
    },
  });
  const r = await passoDaRevisao(deps, { agora: SETE_E_MEIA, unidade: 'parauapebas' });
  assert.equal(r.semVeredito, 1);
  assert.equal(r.revisadas, 1);
  assert.equal((gravadas.revisoes[0].linhas as unknown[]).length, 1);
});

test('mensagem já revisada não gasta o modelo de novo (repetir o passo é barato)', async () => {
  const w = mundo();
  const jaFeitas = [`7:${w.alvoErrado.id}`, `8:${w.sofiaMsg.id}`];
  const { deps, pedidos } = mundo({ conversas: [{ id: 7, fatos: {}, mensagens: [w.alvoErrado] }, { id: 8, fatos: {}, mensagens: [w.sofiaMsg] }], jaFeitas });
  const r = await passoDaRevisao(deps, { agora: SETE_E_MEIA, unidade: 'parauapebas' });
  assert.equal(pedidos.length, 0);
  assert.equal(r.revisadas, 0);
  assert.ok(r.texto.startsWith('✅ Nenhum erro provável ontem'));
});

test('só entram mensagens de ONTEM: a de anteontem e a de hoje ficam de fora', async () => {
  const velha = m('sofia', new Date('2026-12-07T02:59:00.000Z'), 'ainda anteontem em Belém');
  const hoje = m('sofia', new Date('2026-12-08T03:00:00.000Z'), 'já é hoje em Belém');
  const { deps, pedidos } = mundo({ conversas: [{ id: 1, fatos: {}, mensagens: [velha, hoje] }] });
  const r = await passoDaRevisao(deps, { agora: SETE_E_MEIA, unidade: 'parauapebas' });
  assert.equal(pedidos.length, 0);
  assert.equal(r.candidatas, 0);
});

test('dia sem nenhuma mensagem automática: a frase do ✅ e nada gravado', async () => {
  const { deps, gravadas } = mundo({ conversas: [] });
  const r = await passoDaRevisao(deps, { agora: SETE_E_MEIA, unidade: 'parauapebas' });
  assert.ok(r.texto.startsWith('✅ Nenhum erro provável ontem'));
  assert.equal(gravadas.revisoes.length, 0);
});

test('o juiz MUDO (chave vencida, cota, 404): o passo FALHA, não vira «Nenhum erro provável»', async () => {
  const { deps, gravadas } = mundo({ julgar: () => { throw new Error('401'); } });
  await assert.rejects(passoDaRevisao(deps, { agora: SETE_E_MEIA, unidade: 'parauapebas' }), /o juiz não respondeu/);
  assert.equal(gravadas.revisoes.length, 0);
  // e se a mensagem chegasse a ser montada, ela nunca diz «✅»
  const t = textoDoResumo({ dia: '2026-12-07', unidade: 'parauapebas', revisadas: 0, semVeredito: 5, suspeitas: [], sinais: [] });
  assert.ok(!t.includes('✅') && t.includes('incompleta'));
});

test('o pedido da conversa só pede conversas ATIVAS desde o começo de ontem, mas lê as mensagens 48 h para trás', async () => {
  const w = mundo();
  let visto: { ativasDesde: Date; mensagensDesde: Date } | null = null;
  const lerOriginal = w.deps.lerConversas;
  w.deps.lerConversas = async (o) => { visto = o; return lerOriginal(o); };
  await passoDaRevisao(w.deps, { agora: SETE_E_MEIA, unidade: 'parauapebas' });
  assert.equal(visto!.ativasDesde.toISOString(), '2026-12-07T03:00:00.000Z');
  assert.equal(visto!.mensagensDesde.toISOString(), '2026-12-05T03:00:00.000Z');
});

test('a resposta de hoje cedo (00:20) a uma automática de ontem 23:50: prioriza a mensagem, mas só entra no resumo de AMANHÃ', async () => {
  const alvo = m('robo', ontem(23, 50), 'Lembrando da sua consulta de amanhã.');
  const resp = m('paciente', new Date('2026-12-08T03:20:00.000Z'), 'quem é você?');
  const { deps, gravadas } = mundo({ conversas: [{ id: 9, fatos: {}, mensagens: [alvo, resp] }] });
  const r = await passoDaRevisao(deps, { agora: SETE_E_MEIA, unidade: 'parauapebas' });
  assert.equal(gravadas.sinais.length, 1, 'o sinal já é gravado (idempotente)');
  assert.ok(!r.texto.includes('diz que'), 'mas não aparece no resumo de hoje');
});

// ── o relógio ─────────────────────────────────────────────────────────────────────────────────────────────────

function relogio(o: { estado?: 'desligado' | 'seco' | 'ligado'; zap?: boolean; lease?: 'minha' | 'de-outro' | 'erro'; agora?: Date; passoFalha?: boolean; enviou?: boolean } = {}) {
  const enviados: string[] = [];
  const leases: string[] = [];
  const liberados: string[] = [];
  const w = mundo();
  if (o.passoFalha) w.deps.lerConversas = async () => { throw new Error('Chatwoot fora'); };
  const d: DepsDoRelogio = {
    agora: () => o.agora ?? SETE_E_MEIA,
    unidades: () => [{ slug: 'doutor-hernia-parauapebas', caixa: 3 }],
    estado: () => o.estado ?? 'ligado',
    depsDaCaixa: () => w.deps,
    reivindicar: async (nome) => {
      leases.push(nome);
      return o.lease ?? 'minha';
    },
    liberar: async (nome) => void liberados.push(nome),
    enviarAoJoao: async (t) => {
      enviados.push(t);
      return o.enviou ?? true;
    },
    zapLigado: () => o.zap ?? true,
  };
  return { d, enviados, leases, liberados, w };
}
const U = { slug: 'doutor-hernia-parauapebas', caixa: 3 };

test('ligado com o zap ligado: revisa e manda UM resumo ao João', async () => {
  const r = relogio();
  const out = await passoDaUnidade(r.d, U);
  assert.equal(out.desfecho, 'revisada-e-enviada');
  assert.equal(r.enviados.length, 1);
  assert.deepEqual(r.leases, ['revisao-diaria:2026-12-08:doutor-hernia-parauapebas']);
});

test('SECO: revisa e grava, mas NÃO manda nada (nem com a chave do zap ligada)', async () => {
  const r = relogio({ estado: 'seco', zap: true });
  const out = await passoDaUnidade(r.d, U);
  assert.equal(out.desfecho, 'revisada');
  assert.equal(r.enviados.length, 0);
  assert.equal(out.resultado?.revisadas, 2, 'o seco julga e grava, só não fala');
});

test('ligado mas SEM a chave do zap: fica só na tela', async () => {
  const r = relogio({ estado: 'ligado', zap: false });
  assert.equal((await passoDaUnidade(r.d, U)).desfecho, 'revisada');
  assert.equal(r.enviados.length, 0);
});

test('desligado: não toca em nada, nem pede o lease; fora da hora também não', async () => {
  const a = relogio({ estado: 'desligado' });
  assert.equal((await passoDaUnidade(a.d, U)).desfecho, 'desligado');
  assert.equal(a.leases.length, 0);
  const b = relogio({ agora: new Date('2026-12-08T15:30:00.000Z') }); // 12:30 em Belém
  assert.equal((await passoDaUnidade(b.d, U)).desfecho, 'fora-da-hora');
  assert.equal(b.leases.length, 0);
});

test('lease de outro processo: não revisa nem manda (um resumo por dia)', async () => {
  const r = relogio({ lease: 'de-outro' });
  assert.equal((await passoDaUnidade(r.d, U)).desfecho, 'sem-lease');
  assert.equal(r.enviados.length, 0);
  assert.equal((await passoDaUnidade(relogio({ lease: 'erro' }).d, U)).desfecho, 'lease-com-erro', 'erro do banco NÃO é «resolvido»: o próximo passo tenta de novo');
});

test('o passo falha antes de terminar: solta o lease para o próximo passo tentar, e nada é enviado', async () => {
  const r = relogio({ passoFalha: true });
  assert.equal((await passoDaUnidade(r.d, U)).desfecho, 'falhou');
  assert.deepEqual(r.liberados, r.leases);
  assert.equal(r.enviados.length, 0);
});

test('o zap não saiu (Joaoof desligado): o resultado fica na tela e o desfecho diz «revisada»', async () => {
  const r = relogio({ enviou: false });
  assert.equal((await passoDaUnidade(r.d, U)).desfecho, 'revisada');
});

// ── as chaves ─────────────────────────────────────────────────────────────────────────────────────────────────

test('outra unidade é sempre desligada, mesmo com a lista cheia', () => {
  assert.equal(estadoDaRevisao('doutor-hernia-taubate', { CHATWOOT_SINAIS_SLUGS: '*' } as NodeJS.ProcessEnv), 'desligado');
});

test('a chave do zap: só «ligado» (ou 1/true/sim) liga; vazio e lixo desligam', () => {
  for (const v of ['ligado', 'LIGADO', '1', 'true', 'sim']) assert.equal(zapDaRevisaoLigado({ REVISAO_DIARIA_WHATSAPP: v } as NodeJS.ProcessEnv), true, v);
  for (const v of ['', 'seco', 'desligado', 'talvez', undefined]) assert.equal(zapDaRevisaoLigado({ REVISAO_DIARIA_WHATSAPP: v } as NodeJS.ProcessEnv), false, String(v));
});

test('o modelo do juiz: o da rede, e «claude-…» não vai à API da OpenAI', () => {
  assert.equal(modeloDoJuiz({} as NodeJS.ProcessEnv), 'gpt-4o-mini');
  assert.equal(modeloDoJuiz({ JUDGE_MODEL: 'gpt-4.1-mini' } as NodeJS.ProcessEnv), 'gpt-4.1-mini');
  assert.equal(modeloDoJuiz({ JUDGE_MODEL: 'claude-haiku-5-5' } as NodeJS.ProcessEnv), 'gpt-4o-mini');
  assert.equal(modeloDoJuiz({ JUDGE_MODEL: 'gemini-2.0-flash' } as NodeJS.ProcessEnv), 'gpt-4o-mini');
  assert.equal(modeloDoJuiz({ JUDGE_MODEL: 'o3-mini' } as NodeJS.ProcessEnv), 'o3-mini');
  assert.equal(modeloDoJuiz({ REVISAO_DIARIA_MODELO: 'gpt-4.1', JUDGE_MODEL: 'x' } as NodeJS.ProcessEnv), 'gpt-4.1');
});
