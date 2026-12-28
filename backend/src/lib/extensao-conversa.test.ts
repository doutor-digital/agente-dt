import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { acharPorNome, acharPorTelefone, conversaDaUnidade, estadoDaIaNaConversa, montarCartao, nomeDaExtensao, telefoneDaExtensao, type ConversaCw } from './extensao-conversa.js';
import { crmDeMentira } from './extensao-apoio-teste.js';
import { franquiaParaOPainel } from './extensao-franquia.js';

const CAIXAS = { vale: new Set([3]) };
const conv = (id: number, inbox: number, extra: Partial<ConversaCw> = {}): ConversaCw => ({ id, inbox_id: inbox, status: 'open', labels: [], custom_attributes: {}, last_activity_at: 100, ...extra });

describe('telefone e nome vindos da extensão', () => {
  it('só dígitos; sem DDI vira Brasil; curto ou lixo = null', () => {
    assert.equal(telefoneDaExtensao('+55 94 98432-5883'), '5594984325883');
    assert.equal(telefoneDaExtensao('(94) 98432-5883'), '5594984325883');
    assert.equal(telefoneDaExtensao('94 8432-5883'), '559484325883');
    assert.equal(telefoneDaExtensao('5883'), null);
    // 11 dígitos de outro país (EUA) NÃO ganham «55» (viraria um número brasileiro inventado); aqui só vale número de 12+ dígitos (Brasil com DDI)
    assert.equal(telefoneDaExtensao('14155552671'), null);
    assert.equal(telefoneDaExtensao('94984325883'), '5594984325883');
    assert.equal(telefoneDaExtensao('1234567890123456'), null);
    assert.equal(telefoneDaExtensao({ x: 1 }), null);
    assert.equal(telefoneDaExtensao(null), null);
  });
  it('o nome perde controle e espaço demais, e some se for curto', () => {
    assert.equal(nomeDaExtensao('  Maria \n  da   Silva '), 'Maria da Silva');
    assert.equal(nomeDaExtensao('M'), null);
    assert.equal(nomeDaExtensao(42), null);
    assert.equal(nomeDaExtensao('x'.repeat(200))!.length, 80);
  });
});

describe('achar a conversa (só a unidade do token)', () => {
  const crm = () =>
    crmDeMentira([
      { id: 1, name: 'Maria da Silva', phone_number: '+5594984325883', conversas: [conv(10, 3, { last_activity_at: 50 }), conv(11, 3, { last_activity_at: 90 }), conv(12, 4, { last_activity_at: 999 })] },
      { id: 2, name: 'Maria Souza', phone_number: '+5511999990000', conversas: [conv(20, 3)] },
      { id: 3, name: 'Maria de Outra Clínica', phone_number: '+5594911112222', conversas: [conv(30, 99)] },
    ]);

  it('telefone: a conversa mais ativa DAS CAIXAS DA UNIDADE (a caixa 4 de histórico e a 99 de outra clínica não contam)', async () => {
    const r = await acharPorTelefone(crm(), CAIXAS, '5594984325883');
    assert.equal(r.tipo, 'achada');
    if (r.tipo === 'achada') {
      assert.equal(r.conversa.id, 11);
      assert.equal(r.outras, 1);
    }
  });
  it('o histórico copiado da Kapso na virada nunca é «a conversa do paciente», mesmo sendo a única', async () => {
    const copia = conv(40, 3, { status: 'resolved', labels: ['historico'], last_activity_at: 999, additional_attributes: { meta_conversation_id: 'kapso:5594984325883' } } as Partial<ConversaCw>);
    const so = crmDeMentira([{ id: 1, name: 'Maria da Silva', phone_number: '+5594984325883', conversas: [copia] }]);
    assert.equal((await acharPorTelefone(so, CAIXAS, '5594984325883')).tipo, 'nada');
  });
  it('telefone que casa só pelos 8 últimos dígitos mas com DDD diferente não casa', async () => {
    const r = await acharPorTelefone(crm(), CAIXAS, '5511984325883');
    assert.equal(r.tipo, 'nada');
  });
  it('telefone de contato que só tem conversa em outra clínica = nada (não vaza que existe)', async () => {
    const r = await acharPorTelefone(crm(), CAIXAS, '5594911112222');
    assert.equal(r.tipo, 'nada');
  });
  it('NOME nunca escolhe: devolve candidatos (com só os 4 últimos dígitos) e fica nisso', async () => {
    const r = await acharPorNome(crm(), CAIXAS, 'Maria');
    assert.equal(r.tipo, 'candidatos');
    if (r.tipo === 'candidatos') {
      assert.deepEqual(r.candidatos.map((c) => c.conversa).sort(), [11, 20]);
      assert.ok(r.candidatos.every((c) => c.telefoneFinal?.length === 4));
      assert.ok(!JSON.stringify(r).includes('5594984325883'), 'o telefone inteiro não sai');
      assert.ok(!JSON.stringify(r).includes('Outra Clínica'), 'contato de outra clínica não aparece');
    }
  });
  it('conversaDaUnidade: id de outra clínica, de histórico, inexistente e inválido dão a MESMA resposta (null)', async () => {
    const c = crm();
    assert.equal((await conversaDaUnidade(c, CAIXAS, 11))?.id, 11);
    assert.equal(await conversaDaUnidade(c, CAIXAS, 12), null);
    assert.equal(await conversaDaUnidade(c, CAIXAS, 30), null);
    assert.equal(await conversaDaUnidade(c, CAIXAS, 9999), null);
    assert.equal(await conversaDaUnidade(c, CAIXAS, -1), null);
    assert.equal(await conversaDaUnidade(c, CAIXAS, Number.NaN), null);
  });
  it('conversaDaUnidade: o histórico copiado da Kapso na virada não recebe escrita (pausa, sinal)', async () => {
    const copia = conv(40, 3, { status: 'resolved', labels: ['historico'], additional_attributes: { meta_conversation_id: 'kapso:5594984325883' } } as Partial<ConversaCw>);
    const so = crmDeMentira([{ id: 1, name: 'Maria da Silva', phone_number: '+5594984325883', conversas: [copia] }]);
    assert.equal(await conversaDaUnidade(so, CAIXAS, 40), null);
  });
});

describe('o cartão', () => {
  it('a IA só está ativa se a automação está ligada, a unidade não está pausada e a conversa não tem a etiqueta', () => {
    const livre = { labels: [], custom_attributes: {} };
    assert.equal(estadoDaIaNaConversa(livre, 'ligado', false).ativa, true);
    assert.equal(estadoDaIaNaConversa(livre, 'seco', false).ativa, false, 'em seco a IA não responde de verdade');
    assert.equal(estadoDaIaNaConversa(livre, 'desligado', false).ativa, false);
    assert.equal(estadoDaIaNaConversa(livre, 'ligado', true).ativa, false);
    const pausada = estadoDaIaNaConversa({ labels: ['ia-pausada'], custom_attributes: { ia_pausada_por: 'Ana', ia_pausada_em: '2026-12-03T12:00:00Z' } }, 'ligado', false);
    assert.equal(pausada.ativa, false);
    assert.equal(pausada.pausadaNaConversa, true);
    assert.equal(pausada.pausadaPor, 'Ana');
  });

  it('mostra etapa, etapa de tratamento e situação; esconde a etiqueta de pausa; e só os 4 últimos dígitos do telefone', () => {
    const c = conv(11, 3, {
      labels: ['ia-pausada', 'veio-de-anuncio'],
      custom_attributes: { etapa: 'Agendado', etapa_tratamento: 'Em tratamento', situacao_consulta: 'Confirmado' },
      meta: { assignee: { id: 5, name: 'Ana' }, sender: { name: 'Maria', phone_number: '+5594984325883' } },
    });
    const cartao = montarCartao(c, null, estadoDaIaNaConversa(c, 'ligado', false), 2);
    assert.equal(cartao.etapa, 'Agendado');
    assert.equal(cartao.etapaTratamento, 'Em tratamento');
    assert.equal(cartao.situacaoConsulta, 'Confirmado');
    assert.deepEqual(cartao.etiquetas, ['veio-de-anuncio']);
    assert.equal(cartao.contato.telefoneFinal, '5883');
    assert.equal(cartao.conversa.atendente, 'Ana');
    assert.equal(cartao.outrasConversas, 2);
    assert.ok(!JSON.stringify(cartao).includes('5594984325883'));
  });
});

describe('a franquia no painel', () => {
  const agora = new Date('2026-12-03T15:00:00Z');
  it('franquia fora do ar NÃO diz que não é paciente', () => {
    const r = franquiaParaOPainel({ tipo: 'indisponivel', motivo: 'índice de telefones vencido (40 h)' }, null, agora);
    assert.equal(r.situacao, 'indisponivel');
    assert.equal(r.conectada, true);
    // o texto do erro (pode trazer endereço interno) nunca vai ao navegador
    assert.ok(!JSON.stringify(r).includes('índice'));
    assert.equal(r.motivo, 'A franquia não respondeu agora.');
  });
  it('unidade sem franquia conectada é dita assim', () => {
    assert.equal(franquiaParaOPainel({ tipo: 'indisponivel', motivo: 'unidade sem franquia conectada' }, null, agora).conectada, false);
  });
  it('lead e não achou passam como estão', () => {
    assert.equal(franquiaParaOPainel({ tipo: 'lead' }, null, agora).situacao, 'lead');
    assert.equal(franquiaParaOPainel({ tipo: 'nao_achou' }, null, agora).situacao, 'nao_achou');
  });
  it('paciente com ficha: próxima sessão, sessões e o tratamento em andamento', () => {
    const ficha = {
      schedules: [
        { idSchedule: 1, idTreatment: 9, idStatus: 3, statusName: 'Atendido', clientName: 'M', categoryName: 'Sessão', physicalTherapist: 'Dr. X', dateAttendanceUtc: '2026-11-20T15:00:00Z', dateAttendanceLocal: null, dayLocal: '2026-11-20', timeLocal: '12:00', isBusy: false, requiresManualValidation: false },
        { idSchedule: 2, idTreatment: 9, idStatus: 1, statusName: 'Agendado', clientName: 'M', categoryName: 'Sessão', physicalTherapist: 'Dr. X', dateAttendanceUtc: '2026-12-10T15:00:00Z', dateAttendanceLocal: null, dayLocal: '2026-12-10', timeLocal: '12:00', isBusy: false, requiresManualValidation: false },
      ],
      treatments: [{ idTreatment: 8, idStatus: 46, statusName: 'Finalizado', typeName: 'Antigo' }, { idTreatment: 9, idStatus: 45, statusName: 'Em andamento', typeName: 'Hérnia' }],
    };
    const r = franquiaParaOPainel({ tipo: 'paciente', idClient: 77, tratamentoAtivo: true, sessaoFutura: true, avaliacaoRecente: false }, ficha as never, agora);
    assert.equal(r.situacao, 'paciente');
    assert.equal(r.tratamento?.status, 'Em andamento');
    assert.equal(r.tratamento?.tipo, 'Hérnia');
    assert.ok(r.sessoes);
    assert.ok(!('idClient' in r), 'o id do paciente na franquia não vai para o navegador');
  });
});
