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
    conversa: async () => ({ id: 3071, nome: 'x', telefone: null, attrs: o.viva ?? { etapa: 'Agendado' }, etiquetas: [], grupo: false, interno: false }),
    gravarAtributos: async (_id: number, parcial: Record<string, unknown>) => {
      gravou.push(parcial);
    },
  };
  return { p: p as never, gravou };
}

const roda = (corpo: unknown, p: ReturnType<typeof porta>, extra: { ligada?: boolean; ctx?: boolean; trava?: boolean } = {}) =>
  naQualificacaoDoAgendado(corpo, 1, { caixas: CAIXAS, contexto: () => (extra.ctx === false ? null : CTX), porta: () => p.p, ligada: () => extra.ligada !== false, travaAtiva: () => extra.trava !== false });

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
