// Quando a EQUIPE muda a etapa para «Agendado» e a qualificação está vazia: «Quente» (auditoria de 17/12/2026: a conversa 3071, consulta em 07/01 marcada pela atendente, sem qualificação).
import { test, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { naQualificacaoDoAgendado } = await import('./chatwoot-qualificacao-do-agendado.js');
const { criarContextoChatwoot } = await import('../mcp-remoto/chatwoot.js');
const { _semearParaTeste } = await import('./automacoes-estado.js');

const CAIXAS = { 7: 'clinica-exemplo' } as const;
const CTX = criarContextoChatwoot({ url: 'http://chatwoot.invalid', token: 't', conta: 1 } as never);

/** o que a trava de etapa exige para «Agendado» (chatwoot-etapa-exige.ts) */
const CHEIO = { etapa: 'Agendado', data_consulta: '2027-01-07', hora_consulta: '09:00', categoria_consulta: 'Avaliação', quem_agendou: 'cleia' };

function aviso(o: { de?: Record<string, unknown>; para?: Record<string, unknown> } = {}) {
  const para = o.para ?? { ...CHEIO };
  return { event: 'conversation_updated', id: 3071, inbox_id: 7, labels: [], custom_attributes: para, changed_attributes: [{ custom_attributes: { previous_value: o.de ?? { etapa: 'Sofia qualifica' }, current_value: para } }] };
}

function porta(o: { lista?: string[]; viva?: Record<string, unknown> } = {}) {
  const gravou: Array<Record<string, unknown>> = [];
  const p = {
    valoresDoAtributo: async () => o.lista ?? ['Quente', 'Morno', 'Frio'],
    conversa: async () => ({ id: 3071, nome: 'x', telefone: null, attrs: o.viva ?? { etapa: 'Agendado', data_consulta: '2027-01-07' }, etiquetas: [], grupo: false, interno: false }),
    gravarAtributos: async (_id: number, parcial: Record<string, unknown>) => {
      gravou.push(parcial);
    },
  };
  return { p: p as never, gravou };
}

/** o relógio fixo (18/12/2026 12h em Brasília): a consulta «de pé» depende do dia de hoje, e a data dos testes (07/01/2027) não pode envelhecer */
const AGORA = new Date('2026-12-18T15:00:00Z');
const roda = (corpo: unknown, p: ReturnType<typeof porta>, extra: { ligada?: boolean; ctx?: boolean; trava?: boolean; agora?: Date } = {}) =>
  naQualificacaoDoAgendado(corpo, 1, { caixas: CAIXAS, contexto: () => (extra.ctx === false ? null : CTX), porta: () => p.p, ligada: () => extra.ligada !== false, travaAtiva: () => extra.trava !== false, unidade: async () => null, agora: () => extra.agora ?? AGORA });

beforeEach(() => _semearParaTeste([]));
afterEach(() => {
  delete process.env.CHATWOOT_SOFIA_CAMPOS_DO_CARTAO;
});

test('a equipe põe «Agendado» (com a data) e a qualificação está vazia → grava Quente, só ela', async () => {
  const p = porta();
  assert.equal(await roda(aviso(), p), 'gravado');
  assert.deepEqual(p.gravou, [{ qualificacao: 'Quente' }]);
});

test('o Morno (do sistema, de dias antes) SOBE para Quente quando a equipe põe «Agendado»; se a releitura mostra que a pessoa passou para Frio, não', async () => {
  const p = porta();
  assert.equal(await roda(aviso({ para: { ...CHEIO, qualificacao: 'Morno' } }), p), 'gravado');
  assert.deepEqual(p.gravou, [{ qualificacao: 'Quente' }]);
  const frio = porta({ viva: { etapa: 'Agendado', qualificacao: 'Frio' } });
  assert.equal(await roda(aviso({ para: { ...CHEIO, qualificacao: 'Morno' } }), frio), 'ja-tem');
  assert.deepEqual(frio.gravou, []);
});

test('NÃO grava: já classificada (no aviso ou lida de novo), sem data (a trava de etapa vai devolver), outra etapa, nosso código, chave desligada, conta sem «Quente»', async () => {
  let p = porta();
  assert.equal(await roda(aviso({ para: { ...CHEIO, qualificacao: 'Frio' } }), p), 'ja-tem');
  assert.equal(await roda(aviso({ para: { ...CHEIO, qualificacao: 'Quente' } }), p), 'ja-tem');
  p = porta({ viva: { etapa: 'Agendado', qualificacao: 'Frio' } });
  assert.equal(await roda(aviso(), p), 'ja-tem', 'a pessoa classificou no meio-tempo');
  p = porta();
  assert.equal(await roda(aviso({ para: { etapa: 'Agendado' } }), p), 'ignorado', 'sem nenhum dado');
  // a trava de etapa roda no MESMO aviso e desfaz «Agendado» a que falta qualquer dado da etapa: não se qualifica o que vai ser desfeito
  for (const falta of ['data_consulta', 'hora_consulta', 'categoria_consulta', 'quem_agendou']) {
    const { [falta]: _fora, ...resto } = CHEIO as Record<string, string>;
    assert.equal(await roda(aviso({ para: resto }), p), 'ignorado', `sem ${falta}`);
  }
  // a releitura já não é «Agendado» (a trava devolveu, ou a pessoa mudou de novo)
  assert.equal(await roda(aviso(), porta({ viva: { etapa: 'Sofia qualifica' } })), 'ignorado');
  assert.equal(await roda(aviso({ para: { ...CHEIO, etapa: 'Perdido' } }), p), 'ignorado');
  assert.equal(await roda(aviso({ de: { etapa: 'Agendado' }, para: { ...CHEIO, qualificacao: '' } }), p), 'ignorado', 'a etapa não mudou');
  assert.equal(await roda({ ...aviso(), event: 'message_created' }, p), 'ignorado');
  assert.equal(await roda({ ...aviso(), inbox_id: 99 }, p), 'ignorado', 'caixa que não é da Sofia');
  assert.equal(await roda(aviso(), p, { ligada: false }), 'ignorado', 'Sofia do CRM desligada nesta unidade');
  assert.equal(await roda(aviso(), p, { ctx: false }), 'ignorado');
  assert.equal(await roda(aviso(), porta({ lista: ['Alta', 'Baixa'] })), 'sem-valor-na-conta');
  process.env.CHATWOOT_SOFIA_CAMPOS_DO_CARTAO = '0';
  assert.equal(await roda(aviso(), p), 'ignorado');
  assert.deepEqual(p.gravou, []);
});

test('trava de etapa DESLIGADA nesta caixa: basta a data da consulta (os outros campos não são desfeitos por ninguém); paciente de Sessão/Tratamento nunca', async () => {
  const soData = { etapa: 'Agendado', data_consulta: '2027-01-07' };
  const p = porta();
  assert.equal(await roda(aviso({ para: soData }), p, { trava: false }), 'gravado');
  assert.equal(await roda(aviso({ para: soData }), porta(), { trava: true }), 'ignorado');
  assert.equal(await roda(aviso({ para: { etapa: 'Agendado' } }), porta(), { trava: false }), 'ignorado', 'sem data nem assim');
  for (const t of [{ funil: 'Tratamento' }, { categoria_consulta: 'Sessão' }, { etapa_tratamento: 'Em tratamento' }]) assert.equal(await roda(aviso({ para: { ...CHEIO, ...t } }), porta()), 'ignorado', JSON.stringify(t));
});

test('mudança que foi do NOSSO código (a etapa_origem mudou junto) não passa por aqui: os escritores nossos já gravam a qualificação', async () => {
  const marca = `sistema:codigo:${Date.now()}-abcdef`;
  const corpo = aviso({ de: { etapa: 'Sofia qualifica' }, para: { ...CHEIO, etapa_origem: marca } });
  const p = porta();
  assert.equal(await roda(corpo, p), 'ignorado');
  assert.deepEqual(p.gravou, []);
});

test('nunca lança: a porta falhando vira «falhou»', async () => {
  const p = porta();
  (p.p as { gravarAtributos: unknown }).gravarAtributos = async () => {
    throw new Error('Chatwoot 500');
  };
  assert.equal(await roda(aviso(), p), 'falhou');
});

test('«Agendado» com consulta PASSADA não vira Quente (a equipe move cartão velho): hoje e o futuro gravam; desmarcada/atendida não; vale com a trava ligada ou desligada (Codex pós-mescla 18/12)', async () => {
  for (const trava of [false, true]) {
    const base = { ...CHEIO };
    const passada = porta();
    assert.equal(await roda(aviso({ para: { ...base, data_consulta: '2026-12-17' } }), passada, { trava }), 'ignorado', `ontem, trava=${trava}`);
    assert.equal(await roda(aviso({ para: { ...base, data_consulta: '2025-03-10' } }), passada, { trava }), 'ignorado', `ano passado, trava=${trava}`);
    assert.deepEqual(passada.gravou, []);
    const hoje = porta();
    assert.equal(await roda(aviso({ para: { ...base, data_consulta: '2026-12-18' } }), hoje, { trava }), 'gravado', `hoje, trava=${trava}`);
    assert.deepEqual(hoje.gravou, [{ qualificacao: 'Quente' }]);
    const futura = porta();
    assert.equal(await roda(aviso({ para: { ...base, data_consulta: '2027-01-07' } }), futura, { trava }), 'gravado', `futura, trava=${trava}`);
    for (const situacao_consulta of ['Desmarcado', 'Atendido', 'Não compareceu', 'Remarcado']) {
      const p = porta();
      assert.equal(await roda(aviso({ para: { ...base, situacao_consulta } }), p, { trava }), 'ignorado', situacao_consulta);
      assert.deepEqual(p.gravou, []);
    }
  }
});

test('o «hoje» é o da UNIDADE: às 23h30 em Boa Vista (UTC−4) ainda é o dia anterior ao de Brasília — a consulta de «hoje» lá não some cedo', async () => {
  // 19/12 03:30 UTC = 18/12 23:30 em Boa Vista (UTC−4) e já 19/12 00:30 em Brasília (UTC−3)
  const agora = new Date('2026-12-19T03:30:00Z');
  const hojeBV = porta();
  assert.equal(await naQualificacaoDoAgendado(aviso({ para: { ...CHEIO, data_consulta: '2026-12-18' } }), 1, { caixas: CAIXAS, contexto: () => CTX, porta: () => hojeBV.p, ligada: () => true, travaAtiva: () => true, unidade: async () => ({ businessHoursTimezone: 'America/Boa_Vista' }), agora: () => agora }), 'gravado');
  const hojeSP = porta();
  assert.equal(await naQualificacaoDoAgendado(aviso({ para: { ...CHEIO, data_consulta: '2026-12-18' } }), 1, { caixas: CAIXAS, contexto: () => CTX, porta: () => hojeSP.p, ligada: () => true, travaAtiva: () => true, unidade: async () => ({ businessHoursTimezone: 'America/Sao_Paulo' }), agora: () => agora }), 'ignorado');
});

test('a releitura também confere a consulta: a equipe trocou para data passada ou desmarcou no meio-tempo → não grava', async () => {
  for (const viva of [{ etapa: 'Agendado', data_consulta: '2026-12-01' }, { etapa: 'Agendado', data_consulta: '2027-01-07', situacao_consulta: 'Desmarcado' }, { etapa: 'Agendado' }]) {
    const p = porta({ viva });
    assert.equal(await roda(aviso(), p), 'ignorado', JSON.stringify(viva));
    assert.deepEqual(p.gravou, []);
  }
  const ok = porta({ viva: { etapa: 'Agendado', data_consulta: '2026-12-18' } });
  assert.equal(await roda(aviso(), ok), 'gravado');
});
