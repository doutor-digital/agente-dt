/**
 * Régua do CRM × tabela canônica de motivos (fase 0 do follow-up, 24/12/2026).
 *
 * PROVA das 11 conversas de Parauapebas (conta 1) que estavam em «Perdido» com «Não perturbar», «Informação para terceiro», «Sem condições» ou
 * «Cancelamento de tratamento»: antes a régua mandava a elas a retomada 48/96/120 h e a reativação 30/60/90 d (só o motivo ENCERRADO de 7 nomes as segurava).
 * Os dados são os de produção em 24/12/2026 (motivo e etiquetas de cada uma). Datas: 2026-11-16 é segunda; Belém é UTC-3.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decidirRegua, type ConversaRegua, type DadosDaUnidade, type MensagemResumo, type Visto, type AjustesDaRegua } from './chatwoot-regua.js';

const U: DadosDaUnidade = { nome: 'Doutor Hérnia Parauapebas', pixKey: 'pix@parau.com', valorAntecipado: 250 };
const Z = (s: string) => new Date(s);
const HORA = 3600_000;
const DIA = 24 * HORA;
const ESCADA = ['followup-48h', 'followup-96h', 'followup-120h'];
const REATIVACAO = ['rotina-reativacao', 'exlead-60', 'exlead-90'];
const DECISAO = ['decisao-4d', 'decisao-7d', 'decisao-30d'];

/** as 11 conversas de Parauapebas: [id interno, motivo_nao_agendamento, etiquetas] — como estavam no Chatwoot em 24/12/2026 */
const AS_11: Array<[number, string, string[]]> = [
  [37, 'Não perturbar', []],
  [3712, 'Informação para terceiro', ['anuncio']],
  [3769, 'Sem condições', ['anuncio', 'esperando-humano']],
  [3775, 'Cancelamento de tratamento', ['esperando-humano', 'sem-resposta', 'resolvida-auto']],
  [3867, 'Não perturbar', ['respondeu-pelo-celular', 'ia-pausada', 'resolvida-auto']],
  [3889, 'Informação para terceiro', ['anuncio', 'ia-pausada', 'resolvida-auto']],
  [3923, 'Não perturbar', ['esperando-humano', 'ia-pausada', 'respondeu-pelo-celular']],
  [3944, 'Não perturbar', ['reclamacao', 'esperando-humano']],
  [4050, 'Não perturbar', []],
  [4066, 'Sem condições', ['ia-pausada', 'resolvida-auto']],
  [4098, 'Não perturbar', ['ia-pausada', 'respondeu-pelo-celular']],
];

function conv(attrs: Record<string, unknown>, etiquetas: string[] = [], ultima: MensagemResumo | null = null): ConversaRegua {
  return { id: 10, nome: 'maria da silva', etiquetas, attrs, criadaEm: Z('2026-10-01T12:00:00Z'), atendente: 'Ana', ultima };
}
const visto = (valor: string, desde: string, inicial = false): Visto => ({ valor, desde: Z(desde), inicial });

/** varre de `de` até `ate` de 30 em 30 min (como o worker, acumulando o «feitos») e devolve as regras que saíram */
function varrer(c: ConversaRegua, vistos: Record<string, Visto>, de: string, ate: string, ajustes?: AjustesDaRegua): string[] {
  const feitos = new Set<string>();
  const feitosEm = new Map<string, Date>();
  const m = new Map(Object.entries(vistos));
  const saiu: string[] = [];
  for (let t = Z(de).getTime(); t <= Z(ate).getTime(); t += 30 * 60_000) {
    for (const d of decidirRegua(c, { vistos: m, feitos, feitosEm, mandados: feitos }, new Date(t), U, ajustes).disparos) {
      feitos.add(`${d.regra}|${d.chave}`);
      feitosEm.set(`${d.regra}|${d.chave}`, new Date(t));
      saiu.push(d.regra);
    }
  }
  return saiu;
}
const BASE = { _visto: visto('1', '2026-11-01T12:00:00Z') };
/** entrou em Perdido agora (retomada 48/96/120 h e reativação 30/60/90 d contadas daqui) */
const NOVO = { ...BASE, etapa: visto('Perdido', '2026-11-16T12:00:00Z') };
/** já estava em Perdido quando a régua a viu (o estoque antigo: só o 1º degrau da reativação) */
const ESTOQUE = { ...BASE, etapa: visto('Perdido', '2026-09-01T12:00:00Z', true) };
const DE = '2026-11-16T12:00:00Z';
const ATE = '2027-02-20T12:00:00Z';
/** o estoque antigo conta 30 d da criação da conversa (01/10): a varredura precisa começar antes disso para o controle disparar */
const DE_ESTOQUE = '2026-10-01T12:10:00Z';

for (const [id, motivo, etiquetas] of AS_11) {
  test(`Pbas conversa ${id} (Perdido, «${motivo}», etiquetas: ${etiquetas.join(',') || 'nenhuma'}): a retomada 48/96/120 h e a reativação 30/60/90 d NÃO saem`, () => {
    // com as etiquetas de verdade
    assert.deepEqual(varrer(conv({ etapa: 'Perdido', motivo_nao_agendamento: motivo }, etiquetas), NOVO, DE, ATE), [], 'entrou em Perdido agora');
    assert.deepEqual(varrer(conv({ etapa: 'Perdido', motivo_nao_agendamento: motivo }, etiquetas), ESTOQUE, DE_ESTOQUE, ATE), [], 'estoque antigo');
    // SÓ o motivo (sem nenhuma etiqueta de trava): quem segura é a tabela de motivos
    assert.deepEqual(varrer(conv({ etapa: 'Perdido', motivo_nao_agendamento: motivo }), NOVO, DE, ATE), [], 'só o motivo, entrou agora');
    assert.deepEqual(varrer(conv({ etapa: 'Perdido', motivo_nao_agendamento: motivo }), ESTOQUE, DE_ESTOQUE, ATE), [], 'só o motivo, estoque');
  });
}

test('CONTROLE: o mesmo Perdido com motivo que trabalha (ou sem motivo, ou motivo que a tabela não conhece) recebe a escada e a reativação, como antes', () => {
  for (const motivo of ['Não deu continuidade', 'Achou caro', 'Não interagiu', 'Motivo que a clínica inventou', undefined]) {
    const attrs = { etapa: 'Perdido', ...(motivo ? { motivo_nao_agendamento: motivo } : {}) };
    const saiu = varrer(conv(attrs), NOVO, DE, ATE);
    assert.deepEqual(ESCADA.filter((r) => saiu.includes(r)), ESCADA, String(motivo));
    assert.deepEqual(REATIVACAO.filter((r) => saiu.includes(r)), REATIVACAO, String(motivo));
  }
  assert.deepEqual(varrer(conv({ etapa: 'Perdido', motivo_nao_agendamento: 'Achou caro' }), ESTOQUE, DE_ESTOQUE, ATE), ['rotina-reativacao']);
});

test('todos os motivos de classe «encerra» ou «precisa de gente» calam (os 7 de antes e os que a lista antiga esquecia)', () => {
  for (const motivo of ['Sem interesse', 'Outra cidade', 'Mora em outra cidade', 'Plano de saúde', 'Clicou por engano', 'Outra patologia', 'Bandeira vermelha', 'Assinou contrato', 'Financeiramente vulnerável', 'Caso enviado para a franquia']) {
    assert.deepEqual(varrer(conv({ etapa: 'Perdido', motivo_nao_agendamento: motivo }), NOVO, DE, ATE), [], motivo);
  }
});

test('«Sem condições»: o padrão é o robô calar; a política da unidade (encaixe, sem tela) a deixa trabalhar', () => {
  const c = conv({ etapa: 'Perdido', motivo_nao_agendamento: 'Sem condições financeiras' });
  assert.deepEqual(varrer(c, NOVO, DE, ATE), []);
  const saiu = varrer(c, NOVO, DE, ATE, { politicaDeMotivos: { semCondicoes: 'trabalha' } });
  assert.deepEqual(ESCADA.filter((r) => saiu.includes(r)), ESCADA);
  assert.deepEqual(REATIVACAO.filter((r) => saiu.includes(r)), REATIVACAO);
});

test('«Lead morto»: sem a escada 48/96/120 h; a reativação 30/60/90 d fica como estava (o toque único em 90 dias é PR futuro)', () => {
  const saiu = varrer(conv({ etapa: 'Perdido', motivo_nao_agendamento: 'Lead morto' }), NOVO, DE, ATE);
  assert.deepEqual(saiu.filter((r) => ESCADA.includes(r)), []);
  assert.deepEqual(REATIVACAO.filter((r) => saiu.includes(r)), REATIVACAO);
});

// ── decisão pós-consulta (30 d) e o `motivo_nao_fechamento` ────────────────────────────────────────

const ATENDIDO = { situacao_consulta: 'Atendido', data_consulta: '2026-11-17', hora_consulta: '14:30' };
const decidir = (attrs: Record<string, unknown>, agora: string, etiquetas: string[] = []) =>
  decidirRegua(conv(attrs, etiquetas), { vistos: new Map(), feitos: new Set() }, Z(agora), U).disparos.map((d) => d.regra).sort();

test('decisão-30d: Perdido pós-consulta com motivo que encerra (em QUALQUER dos dois campos) NÃO recebe o «faz um mês…»; sem motivo ou com motivo que trabalha, recebe', () => {
  const dia30 = '2026-12-17T17:30:00Z';
  assert.deepEqual(decidir({ ...ATENDIDO, etapa: 'Perdido' }, dia30), ['decisao-30d'], 'controle');
  assert.deepEqual(decidir({ ...ATENDIDO, etapa: 'Perdido', motivo_nao_fechamento: 'Solicitado exames' }, dia30), ['decisao-30d'], 'motivo que trabalha');
  for (const m of ['Plano de saúde', 'Bandeira vermelha', 'Outra patologia', 'Mora em outra cidade', 'Assinou contrato', 'Financeiramente vulnerável', 'Caso enviado para a franquia']) {
    assert.deepEqual(decidir({ ...ATENDIDO, etapa: 'Perdido', motivo_nao_fechamento: m }, dia30), [], `Perdido, motivo_nao_fechamento ${m}`);
    assert.deepEqual(decidir({ ...ATENDIDO, etapa: 'Perdido', motivo_nao_agendamento: m }, dia30), [], `Perdido, motivo_nao_agendamento ${m}`);
    assert.deepEqual(decidir({ ...ATENDIDO, etapa: 'Pós-consulta', motivo_nao_fechamento: m }, dia30), [], `Pós-consulta, motivo_nao_fechamento ${m}`);
  }
});

test('Pós-consulta: um `motivo_nao_agendamento` VELHO (de quem depois agendou e foi atendido) NÃO cala a decisão; só o `motivo_nao_fechamento` da avaliação cala', () => {
  for (const [quando, regra] of [['2026-11-21T17:30:00Z', 'decisao-4d'], ['2026-11-24T17:30:00Z', 'decisao-7d'], ['2026-12-17T17:30:00Z', 'decisao-30d']] as const) {
    assert.deepEqual(decidir({ ...ATENDIDO, etapa: 'Pós-consulta', motivo_nao_agendamento: 'Plano de saúde', motivo_nao_fechamento: 'Decidir com a familia' }, quando), [regra], regra);
  }
});

test('decisão 4 e 7 dias (Pós-consulta) também param no motivo que encerra; com «Decidir com a família» (o caso real das 3 de Pbas) seguem', () => {
  const dia4 = '2026-11-21T17:30:00Z';
  const dia7 = '2026-11-24T17:30:00Z';
  for (const [quando, regra] of [[dia4, 'decisao-4d'], [dia7, 'decisao-7d']] as const) {
    assert.deepEqual(decidir({ ...ATENDIDO, etapa: 'Pós-consulta', motivo_nao_fechamento: 'Decidir com a familia' }, quando), [regra]);
    assert.deepEqual(decidir({ ...ATENDIDO, etapa: 'Pós-consulta', motivo_nao_fechamento: 'Plano de saúde' }, quando), []);
  }
});

// ── o que NÃO pode mudar ───────────────────────────────────────────────────────────────────────────

test('SERVIÇO não muda: o lembrete de consulta sai mesmo com motivo que encerra no cartão (motivo velho de quem remarcou)', () => {
  const CONSULTA = { etapa: 'Agendado', situacao_consulta: 'Agendado', data_consulta: '2026-11-17', hora_consulta: '14:30' };
  for (const m of ['Não perturbar', 'Plano de saúde', 'Sem condições']) {
    assert.deepEqual(decidir({ ...CONSULTA, motivo_nao_agendamento: m }, '2026-11-16T17:30:00Z'), ['consulta-vespera'], m);
  }
});

test('aniversário: motivo que encerra segura (agora também «Não perturbar»); «Cancelamento de tratamento» NÃO segura (comportamento de antes)', () => {
  const dec = (attrs: Record<string, unknown>) => decidirRegua({ ...conv(attrs), aniversarioEm: '2026-11-17' }, { vistos: new Map(), feitos: new Set() }, Z('2026-11-17T12:30:00Z'), U).disparos.map((d) => d.regra);
  assert.deepEqual(dec({}), ['aniversario']);
  assert.deepEqual(dec({ motivo_nao_agendamento: 'Não perturbar' }), []);
  assert.deepEqual(dec({ motivo_nao_agendamento: 'Sem interesse' }), []);
  assert.deepEqual(dec({ motivo_nao_agendamento: 'Cancelamento de tratamento' }), ['aniversario']);
});
