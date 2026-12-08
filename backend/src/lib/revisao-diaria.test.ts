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
  revisaoIncompleta,
  textoDoResumo,
  TETO_DA_AMOSTRA,
  type Candidata,
  type ConversaLida,
  type DepsDaRevisao,
} from './revisao-diaria.js';
import { passoDaUnidade, estadoDaRevisao, modeloDoJuiz, zapDaRevisaoLigado, regraMaisProxima, envDoZap, talvezRevisar, type DepsDoRelogio } from './revisao-diaria-worker.js';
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
  assert.ok(!t.includes('✅') && t.includes('INCOMPLETA'));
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

function relogio(o: { estado?: 'desligado' | 'seco' | 'ligado'; zap?: boolean; lease?: 'minha' | 'de-outro' | 'erro'; agora?: Date; passoFalha?: boolean; enviou?: boolean; mundo?: Parameters<typeof mundo>[0] } = {}) {
  const enviados: string[] = [];
  const leases: string[] = [];
  const liberados: string[] = [];
  const ttls: number[] = [];
  const w = mundo(o.mundo);
  if (o.passoFalha) w.deps.lerConversas = async () => { throw new Error('Chatwoot fora'); };
  const d: DepsDoRelogio = {
    agora: () => o.agora ?? SETE_E_MEIA,
    unidades: () => [{ slug: 'doutor-hernia-parauapebas', caixa: 3 }],
    estado: () => o.estado ?? 'ligado',
    depsDaCaixa: () => w.deps,
    reivindicar: async (nome, ttl) => {
      leases.push(nome);
      ttls.push(ttl);
      return o.lease ?? 'minha';
    },
    liberar: async (nome) => void liberados.push(nome),
    enviarAoJoao: async (t) => {
      enviados.push(t);
      return o.enviou ?? true;
    },
    zapLigado: () => o.zap ?? true,
  };
  return { d, enviados, leases, liberados, ttls, w };
}
const U = { slug: 'doutor-hernia-parauapebas', caixa: 3 };

test('ligado com o zap ligado: revisa e manda UM resumo ao João', async () => {
  const r = relogio();
  const out = await passoDaUnidade(r.d, U);
  assert.equal(out.desfecho, 'revisada-e-enviada');
  assert.equal(r.enviados.length, 1);
  // o mesmo lease duas vezes: curto enquanto o passo roda, 36 h depois de o dia estar feito
  assert.deepEqual(r.leases, ['revisao-diaria:2026-12-08:doutor-hernia-parauapebas:3', 'revisao-diaria:2026-12-08:doutor-hernia-parauapebas:3']);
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

// ── a revisão INCOMPLETA (1 lida e 59 sem veredito não é «nenhum erro») ───────────────────────────────────────

test('1 revisada e 59 sem veredito: o resumo NUNCA diz «✅ Nenhum erro» — diz INCOMPLETA e o tamanho do buraco', () => {
  const t = textoDoResumo({ dia: '2026-12-07', unidade: 'parauapebas', revisadas: 1, semVeredito: 59, suspeitas: [], sinais: [] });
  assert.ok(!t.includes('✅') && !t.includes('Nenhum erro provável'), t);
  assert.ok(t.includes('INCOMPLETA') && t.includes('59 de 60'), t);
  // com casos achados também avisa, e lista o que achou
  const c = textoDoResumo({ dia: '2026-12-07', unidade: 'parauapebas', revisadas: 10, semVeredito: 50, suspeitas: [{ link: 'https://crm.exemplo/c/1', rotulo: 'repetida' }], sinais: [] });
  assert.ok(c.includes('INCOMPLETA') && c.includes('1. repetida — https://crm.exemplo/c/1'), c);
});

test('o limite é 20%: 12 de 60 ainda vale; 13 de 60 não', () => {
  assert.equal(revisaoIncompleta(48, 12), false);
  assert.equal(revisaoIncompleta(47, 13), true);
  assert.equal(revisaoIncompleta(60, 0), false);
  assert.ok(textoDoResumo({ dia: '2026-12-07', unidade: 'p', revisadas: 48, semVeredito: 12, suspeitas: [], sinais: [] }).startsWith('✅'));
  assert.ok(!textoDoResumo({ dia: '2026-12-07', unidade: 'p', revisadas: 47, semVeredito: 13, suspeitas: [], sinais: [] }).includes('✅'));
});

function conversasDeSofia(n: number): ConversaLida[] {
  return Array.from({ length: n }, (_, i) => ({ id: 500 + i, fatos: {}, mensagens: [m('sofia', ontem(9, i % 60), `mensagem ${i}`)] }));
}

test('o passo com o juiz respondendo 1 de 10: marca incompleta e o texto diz INCOMPLETA', async () => {
  let n = 0;
  const { deps } = mundo({ conversas: conversasDeSofia(10), julgar: () => { if (++n === 1) return '{"veredito":"ok","motivos":[],"explicacao":""}'; throw new Error('timeout'); } });
  const r = await passoDaRevisao(deps, { agora: SETE_E_MEIA, unidade: 'parauapebas' });
  assert.equal(r.revisadas, 1);
  assert.equal(r.semVeredito, 9);
  assert.equal(r.incompleta, true);
  assert.ok(!r.texto.includes('✅') && r.texto.includes('INCOMPLETA'));
});

test('a segunda tentativa do dia soma o que a primeira já tinha revisado (suspeitas incluídas) e não repete o juiz nelas', async () => {
  const { deps, pedidos } = mundo({ conversas: conversasDeSofia(5), jaFeitas: ['500:101', '501:102'] });
  deps.revisoesDoDia = async () => [{ conversationId: 500, regra: 'sofia', veredito: 'suspeita', motivos: ['repetida'] }, { conversationId: 501, regra: 'sofia', veredito: 'ok', motivos: [] }];
  const r = await passoDaRevisao(deps, { agora: SETE_E_MEIA, unidade: 'parauapebas' });
  assert.equal(r.revisadas, 2 + pedidos.length, 'as 2 de antes + as desta passada');
  assert.equal(r.suspeitas, 1);
  assert.ok(r.texto.includes('https://crm.exemplo/c/500'));
});

test('worker: revisão incompleta fora da última tentativa SOLTA o lease, não manda zap e não dá o dia por feito', async () => {
  let n = 0;
  const r = relogio({ mundo: { conversas: conversasDeSofia(10), julgar: () => { if (++n === 1) return '{"veredito":"ok","motivos":[],"explicacao":""}'; throw new Error('timeout'); } } });
  const out = await passoDaUnidade(r.d, U);
  assert.equal(out.desfecho, 'incompleta');
  assert.equal(r.enviados.length, 0);
  assert.deepEqual(r.liberados, r.leases.slice(0, 1));
});

test('worker: na ÚLTIMA tentativa o resumo sai mesmo, dizendo INCOMPLETA, e o lease sobe para 36 h', async () => {
  let n = 0;
  const r = relogio({ mundo: { conversas: conversasDeSofia(10), julgar: () => { if (++n === 1) return '{"veredito":"ok","motivos":[],"explicacao":""}'; throw new Error('timeout'); } } });
  const out = await passoDaUnidade(r.d, U, { ultimaTentativa: true });
  assert.equal(out.desfecho, 'revisada-e-enviada');
  assert.equal(r.enviados.length, 1);
  assert.ok(r.enviados[0].includes('INCOMPLETA') && !r.enviados[0].includes('✅'));
  assert.ok(r.ttls[0] <= 60 * 60_000, 'o passo roda com lease curto');
  assert.equal(r.ttls[r.ttls.length - 1], 36 * 3_600_000, 'e só depois de terminar o dia é segurado por 36 h');
});

// ── o lease preso a dono morto ────────────────────────────────────────────────────────────────────────────────

test('o lease do passo é CURTO (dono morto no meio do passo não segura o dia por 36 h)', async () => {
  const r = relogio();
  await passoDaUnidade(r.d, U);
  assert.ok(r.ttls[0] <= 60 * 60_000, `ttl do passo: ${r.ttls[0]}`);
  assert.equal(r.ttls.length, 2, 'reivindica curto, termina e renova para 36 h');
  assert.equal(r.ttls[1], 36 * 3_600_000);
});

test('«sem-lease» NÃO resolve o dia: se o dono morreu, o passo seguinte (lease vencido) retoma', async () => {
  const r = relogio({ lease: 'de-outro', agora: new Date('2026-12-20T10:30:00.000Z') });
  await talvezRevisar(r.d);
  await talvezRevisar(r.d);
  assert.equal(r.leases.length, 2, 'tentou de novo no segundo passo, não deu o dia por resolvido');
});

// ── regra mais próxima: o registro do portão não entra ────────────────────────────────────────────────────────

test('regraMaisProxima ignora «cerebro:<regra>» (o registro do portão, gravado na mesma tabela, mais perto no tempo)', () => {
  const t = Date.parse('2026-12-07T13:00:00.000Z');
  const lista = [{ em: t - 90_000, regra: 'consulta-vespera' }, { em: t - 1_000, regra: 'cerebro:consulta-vespera' }];
  assert.equal(regraMaisProxima(lista, t), 'consulta-vespera');
  assert.equal(regraMaisProxima([{ em: t, regra: 'cerebro:x' }], t), null, 'só o registro do portão: não há regra');
  assert.equal(regraMaisProxima([{ em: t - 500_000, regra: 'consulta-vespera' }], t), null, 'fora da folga de 2 min');
  assert.equal(regraMaisProxima(undefined, t), null);
});

// ── a instância do zap é variável ─────────────────────────────────────────────────────────────────────────────

test('envDoZap: sem a variável, o ambiente é o mesmo; com ela, só a URL (e a chave, se dada) desta revisão muda', () => {
  const base = { EVOLUTION_ALERT_URL: 'http://evo/message/sendText/relatorios', EVOLUTION_ALERT_VALUE: 'k1' } as NodeJS.ProcessEnv;
  assert.equal(envDoZap(base), base);
  const a = envDoZap({ ...base, REVISAO_DIARIA_EVOLUTION_URL: 'http://evo/message/sendText/9103' });
  assert.equal(a.EVOLUTION_ALERT_URL, 'http://evo/message/sendText/9103');
  assert.equal(a.EVOLUTION_ALERT_VALUE, 'k1');
  const b = envDoZap({ ...base, REVISAO_DIARIA_EVOLUTION_URL: 'http://evo/message/sendText/9103', REVISAO_DIARIA_EVOLUTION_VALUE: 'k2' });
  assert.equal(b.EVOLUTION_ALERT_VALUE, 'k2');
  assert.equal(base.EVOLUTION_ALERT_URL, 'http://evo/message/sendText/relatorios', 'o ambiente original não é mexido');
});

test('conversas que NÃO foram lidas: o resumo não diz «✅ Nenhum erro» e a tentativa fica incompleta', async () => {
  const t = textoDoResumo({ dia: '2026-12-07', unidade: 'parauapebas', revisadas: 3, semVeredito: 0, suspeitas: [], sinais: [], naoLidas: 12 });
  assert.ok(!t.includes('✅') && t.includes('INCOMPLETA') && t.includes('12 conversas ativas não foram lidas'), t);
  const { deps } = mundo();
  deps.conversasNaoLidas = () => 5;
  const r = await passoDaRevisao(deps, { agora: SETE_E_MEIA, unidade: 'parauapebas' });
  assert.equal(r.naoLidas, 5);
  assert.equal(r.incompleta, true);
  assert.ok(!r.texto.includes('✅') || r.texto.includes('INCOMPLETA'));
});

test('segunda tentativa do dia: o teto de 60 inclui o que a primeira já gravou (não gasta mais que o prometido)', async () => {
  const conversas = conversasDeSofia(100);
  const { deps, pedidos } = mundo({ conversas });
  deps.revisoesDoDia = async () => Array.from({ length: 40 }, (_, i) => ({ conversationId: 900 + i, regra: 'sofia', veredito: 'ok', motivos: [] }));
  const r = await passoDaRevisao(deps, { agora: SETE_E_MEIA, unidade: 'parauapebas' });
  assert.equal(pedidos.length, 20, '60 do dia − 40 já gravadas = 20 chamadas ao juiz');
  assert.equal(r.revisadas, 60);
});

test('worker: o lease passou para outro processo DURANTE o passo: não manda o resumo (ele manda)', async () => {
  const r = relogio();
  let chamada = 0;
  const original = r.d.reivindicar;
  r.d.reivindicar = async (nome, ttl) => (++chamada === 1 ? original(nome, ttl) : 'de-outro');
  const out = await passoDaUnidade(r.d, U);
  assert.equal(out.desfecho, 'sem-lease');
  assert.equal(r.enviados.length, 0);
});

// ── Parauapebas tem DUAS caixas (2 quase parada, 3 a real): tudo é por unidade E caixa ────────────────────────

test('duas caixas na mesma unidade: o lease, o «resolvido» e as falhas são por caixa — a caixa 3 (a real) é lida mesmo depois da 2', async () => {
  const leases = new Map<string, number>();
  const lidas: Record<number, number> = { 2: 0, 3: 0 };
  const enviados: string[] = [];
  const conversas3 = conversasDeSofia(4);
  const d: DepsDoRelogio = {
    agora: () => new Date('2026-12-08T10:00:00.000Z'),
    unidades: () => [{ slug: 'doutor-hernia-parauapebas', caixa: 2 }, { slug: 'doutor-hernia-parauapebas', caixa: 3 }],
    estado: () => 'ligado',
    depsDaCaixa: (_s, caixa) => {
      const w = mundo({ conversas: caixa === 3 ? conversas3 : [] });
      const lerOriginal = w.deps.lerConversas;
      w.deps.lerConversas = async (o) => { lidas[caixa]++; return lerOriginal(o); };
      return w.deps;
    },
    reivindicar: async (nome, ttl) => { leases.set(nome, ttl); return 'minha'; },
    liberar: async (nome) => void leases.delete(nome),
    enviarAoJoao: async (t) => { enviados.push(t); return true; },
    zapLigado: () => true,
  };
  await talvezRevisar(d);
  assert.deepEqual(lidas, { 2: 1, 3: 1 }, 'as duas caixas foram lidas');
  assert.deepEqual([...leases.keys()].sort(), ['revisao-diaria:2026-12-08:doutor-hernia-parauapebas:2', 'revisao-diaria:2026-12-08:doutor-hernia-parauapebas:3']);
  assert.equal(enviados.length, 1, 'só a caixa que tem conversa manda resumo; a vazia não manda um «✅» por ela');
  assert.ok(enviados[0].includes('caixa 3'), enviados[0]);
  await talvezRevisar(d);
  assert.deepEqual(lidas, { 2: 1, 3: 1 }, 'as duas já estão resolvidas: não repete');
});

test('juiz mudo na 2ª tentativa com revisões do dia já gravadas: devolve INCOMPLETA com as suspeitas que já existem, não lança', async () => {
  const { deps } = mundo({ conversas: conversasDeSofia(3), julgar: () => { throw new Error('401'); } });
  deps.revisoesDoDia = async () => [
    { conversationId: 900, regra: 'consulta-vespera', veredito: 'suspeita', motivos: ['repetida'] },
    ...Array.from({ length: 2 }, (_, i) => ({ conversationId: 901 + i, regra: 'sofia', veredito: 'ok', motivos: [] as string[] })),
  ];
  const r = await passoDaRevisao(deps, { agora: SETE_E_MEIA, unidade: 'parauapebas' });
  assert.equal(r.revisadas, 3);
  assert.equal(r.semVeredito, 3);
  assert.equal(r.incompleta, true);
  assert.ok(r.texto.includes('INCOMPLETA') && r.texto.includes('https://crm.exemplo/c/900') && !r.texto.includes('✅'), r.texto);
  // sem nada gravado antes, o juiz mudo continua falhando o passo
  const sem = mundo({ conversas: conversasDeSofia(3), julgar: () => { throw new Error('401'); } });
  await assert.rejects(passoDaRevisao(sem.deps, { agora: SETE_E_MEIA, unidade: 'parauapebas' }), /o juiz não respondeu/);
});

test('renovação do lease com erro de banco: tenta de novo e o resumo sai', async () => {
  const r = relogio();
  let n = 0;
  const original = r.d.reivindicar;
  r.d.reivindicar = async (nome, ttl) => (++n === 2 ? 'erro' : original(nome, ttl));
  const out = await passoDaUnidade(r.d, U);
  assert.equal(n, 3, '1 do passo + a renovação com erro + 1 nova tentativa');
  assert.equal(out.desfecho, 'revisada-e-enviada');
});

test('as 3 tentativas do dia são espaçadas (30 min): uma queda de 20 min não as gasta todas', async () => {
  let agora = Date.parse('2026-12-08T10:00:00.000Z'); // 07:00 em Belém
  const enviados: string[] = [];
  let lidas = 0;
  const d: DepsDoRelogio = {
    agora: () => new Date(agora),
    unidades: () => [{ slug: 'doutor-hernia-parauapebas', caixa: 7 }],
    estado: () => 'ligado',
    depsDaCaixa: () => {
      const w = mundo({ julgar: () => { throw new Error('429'); } });
      const lerOriginal = w.deps.lerConversas;
      w.deps.lerConversas = async (o) => { lidas++; return lerOriginal(o); };
      return w.deps;
    },
    reivindicar: async () => 'minha',
    liberar: async () => undefined,
    enviarAoJoao: async (t) => { enviados.push(t); return true; },
    zapLigado: () => true,
  };
  for (let i = 0; i < 4; i++) { await talvezRevisar(d); agora += 10 * 60_000; } // 07:00, 07:10, 07:20, 07:30
  assert.equal(lidas, 2, 'só 07:00 e 07:30 tentaram; 07:10 e 07:20 esperaram');
  for (let i = 0; i < 8; i++) { await talvezRevisar(d); agora += 10 * 60_000; } // até 08:50
  assert.equal(lidas, 3, 'a 3ª tentativa às 08:00 e depois desiste (não repete)');
  assert.equal(enviados.length, 1, 'e avisa o João que a revisão NÃO rodou, em vez de calar');
  assert.ok(enviados[0].includes('NÃO rodou') && enviados[0].includes('caixa 7'), enviados[0]);
});
