/**
 * Régua do CRM × tabela canônica de motivos (fase 0 do follow-up, 24/12/2026).
 *
 * PROVA das 11 conversas de Parauapebas (conta 1) que estavam em «Perdido» com «Não perturbar», «Informação para terceiro», «Sem condições» ou
 * «Cancelamento de tratamento»: antes a régua mandava a elas a retomada 48/96/120 h e a reativação 30/60/90 d (só o motivo ENCERRADO de 7 nomes as segurava).
 * Os dados são os de produção em 24/12/2026 (motivo e etiquetas de cada uma). Datas: 2026-11-16 é segunda; Belém é UTC-3.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { candidatos, decidirRegua, type ConversaRegua, type DadosDaUnidade, type MensagemResumo, type Visto, type AjustesDaRegua } from './chatwoot-regua.js';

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
const pub = (quando: string, saida = false, privada = false, texto?: string): MensagemResumo => ({ saida, privada, autorId: saida ? 7 : null, autorTipo: saida ? 'user' : 'contact', criadaEm: Z(quando), ...(texto ? { texto } : {}) });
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

test('lembrete: a ETIQUETA de pedido explícito segura; «sem-follow-up» não', () => {
  const CONSULTA = { etapa: 'Agendado', situacao_consulta: 'Agendado', data_consulta: '2026-11-17', hora_consulta: '14:30' };
  const sai = (etiquetas: string[]) =>
    decidirRegua(conv(CONSULTA, etiquetas), { vistos: new Map(), feitos: new Set() }, Z('2026-11-16T17:30:00Z'), U).disparos.map((d) => d.regra);
  assert.deepEqual(sai(['sem-follow-up']), ['consulta-vespera']);
  for (const e of ['nao-perturbar', 'fluxo-nao-perturbar', 'Fluxo · Nao perturbar']) assert.deepEqual(sai([e]), [], e);
});

test('aniversário: motivo que encerra segura (agora também «Não perturbar»); «Cancelamento de tratamento» NÃO segura (comportamento de antes)', () => {
  const dec = (attrs: Record<string, unknown>) => decidirRegua({ ...conv(attrs), aniversarioEm: '2026-11-17' }, { vistos: new Map(), feitos: new Set() }, Z('2026-11-17T12:30:00Z'), U).disparos.map((d) => d.regra);
  assert.deepEqual(dec({}), ['aniversario']);
  assert.deepEqual(dec({ motivo_nao_agendamento: 'Não perturbar' }), []);
  assert.deepEqual(dec({ motivo_nao_agendamento: 'Sem interesse' }), []);
  assert.deepEqual(dec({ motivo_nao_agendamento: 'Cancelamento de tratamento' }), ['aniversario']);
});


// ── a regra simplificada depois da 2ª revisão do sênior (24/12, #900) ───────────────────────────────────────────────────
//  R1 o `motivo_nao_agendamento` é ATUAL em toda etapa de ANTES da avaliação; só é velho depois (Pós-consulta, Compareceu, Fechou, tratamento);
//  R2 «Sem condições» + data: só `espera-retomar` e `espera-retomada2`, e só com a data atual; NUNCA a reativação;
//  R3 os 7 motivos antigos no campo velho calam SÓ os esquecidos; R4 quem já é paciente só é calado por «Não perturbar» e SAIR no parabéns; R5 o tempo corre pelo `decidirRegua`.

const aqui = (attrs: Record<string, unknown>, vistos: Record<string, Visto> = BASE, extra: Partial<ConversaRegua> = {}, ajustes?: AjustesDaRegua) =>
  [...new Set(candidatos({ ...conv(attrs), ...extra } as ConversaRegua, new Map(Object.entries(vistos)), ajustes).map((k) => k.regra))].sort();
const ESPERA = { retomar_em: '2027-01-10', motivo_espera: 'Exames' };
const ESP = ['espera-retomada2', 'espera-retomar']; // em ordem alfabética (o que `aqui` devolve)
const ESP_NO_TEMPO = ['espera-retomar', 'espera-retomada2']; // na ordem em que saem (o que `varrer` devolve)
const REA = ['rotina-reativacao', 'exlead-60', 'exlead-90'];
const CLASSES_QUE_ENCERRAM = ['Informação para terceiro', 'Currículo', 'Financeiramente vulnerável', 'Caso enviado para a franquia', 'Sem interesse', 'Plano de saúde', 'Bandeira vermelha', 'Fornecedor/propaganda', 'Cancelamento de tratamento', 'Não perturbar'];

test('R1 antes da avaliação o motivo de não agendar é ATUAL: a espera e a reativação calam nas classes que encerram, em TODA etapa de antes (a medida do sênior)', () => {
  for (const etapa of ['Em espera', 'Resgate', 'Sofia qualifica', 'Esperando humano', 'Novo lead', 'Frio', 'Perdido', 'Agendado', '']) {
    for (const m of CLASSES_QUE_ENCERRAM) {
      const r = aqui({ ...(etapa ? { etapa } : {}), motivo_nao_agendamento: m, ...ESPERA });
      assert.deepEqual(r.filter((x) => [...ESP, ...REA].includes(x)), [], `${etapa || 'sem etapa'} · ${m}`);
    }
    // controle: motivo que trabalha segue com a espera
    assert.deepEqual(aqui({ ...(etapa ? { etapa } : {}), motivo_nao_agendamento: 'Vai se organizar', ...ESPERA }).filter((x) => ESP.includes(x)), ESP, `${etapa || 'sem etapa'} · controle`);
  }
});

test('R1b depois da avaliação o motivo de não agendar é VELHO: não cala a espera nem a decisão (Pós-consulta, Compareceu, Fechou, tratamento); o da avaliação cala', () => {
  const vPos = { ...BASE, etapa: visto('Pós-consulta', '2026-11-18T12:00:00Z') };
  for (const etapa of ['Pós-consulta', 'Compareceu', 'Fechou']) {
    for (const velho of CLASSES_QUE_ENCERRAM.filter((m) => m !== 'Não perturbar')) {
      assert.deepEqual(aqui({ etapa, motivo_nao_agendamento: velho, ...ESPERA }, vPos).filter((x) => ESP.includes(x)), ESP, `${etapa} · velho ${velho}`);
    }
    assert.deepEqual(aqui({ etapa, motivo_nao_fechamento: 'Plano de saúde', ...ESPERA }, vPos).filter((x) => ESP.includes(x)), [], `${etapa} · motivo da avaliação cala`);
  }
  assert.deepEqual(aqui({ funil: 'Tratamento', etapa_tratamento: 'Em tratamento', motivo_nao_agendamento: 'Sem interesse', ...ESPERA }), [], 'em tratamento a régua comercial nem roda');
});

test('R2 «Sem condições» + «Retomar em»: manda SÓ as duas da espera, SÓ com a data atual, e NUNCA a reativação; data velha e sem data: nada', () => {
  const PERD = { ...BASE, etapa: visto('Perdido', '2026-12-01T12:00:00Z') };
  const attrs = { etapa: 'Perdido', motivo_nao_agendamento: 'Sem condições', motivo_espera: 'Exames' };
  // o caso do sênior: data de 01/09/2026, anterior à entrada em Perdido (01/12): nada sai
  assert.deepEqual(aqui({ ...attrs, retomar_em: '2026-09-01' }, PERD), []);
  assert.deepEqual(aqui({ ...attrs }, PERD), [], 'sem data');
  // data atual: as duas da espera, nenhuma reativação
  assert.deepEqual(aqui({ ...attrs, retomar_em: '2027-01-10' }, PERD), ESP);
  for (const m of ['Sem condições', 'Sem condições financeiras']) assert.deepEqual(aqui({ etapa: 'Frio', motivo_nao_agendamento: m, ...ESPERA }), ESP, `Frio · ${m}`);
  // política da unidade: «cala» também a espera
  assert.deepEqual(aqui({ ...attrs, retomar_em: '2027-01-10' }, PERD, {}, { politicaDeMotivos: { semCondicoes: 'cala', semCondicoesComData: 'cala' } }), []);
  // pelo tempo (decidirRegua): só a espera sai, a reativação nunca
  const saiu = varrer(conv({ ...attrs, retomar_em: '2027-01-12' }), PERD, '2026-12-02T12:00:00Z', '2027-05-15T00:00:00Z');
  assert.deepEqual(saiu, ESP_NO_TEMPO);
  assert.deepEqual(varrer(conv({ ...attrs, retomar_em: '2026-09-01' }), PERD, '2026-12-02T12:00:00Z', '2027-05-15T00:00:00Z'), [], 'data velha: nada, nunca');
});

test('R3 os 7 motivos antigos no campo velho calam SÓ os esquecidos; a espera sai igual à main (Pós-consulta, «Sem interesse» velho, «me chama dia 10»)', () => {
  const vPos = { ...BASE, etapa: visto('Pós-consulta', '2026-11-18T12:00:00Z') };
  const NEG = ['esquecido-neg-1', 'esquecido-neg-2', 'esquecido-neg-3'];
  const r = aqui({ etapa: 'Pós-consulta', motivo_nao_agendamento: 'Sem interesse', ...ESPERA }, vPos);
  assert.deepEqual(r.filter((x) => ESP.includes(x)), ESP, 'a espera sai');
  assert.deepEqual(r.filter((x) => NEG.includes(x)), [], 'os esquecidos calam (paridade com o teste de «esquecidos»)');
  // um velho que NÃO é dos 7 não cala nem os esquecidos
  assert.deepEqual(aqui({ etapa: 'Pós-consulta', motivo_nao_agendamento: 'Sem condições', motivo_nao_fechamento: 'Decidir com a familia' }, vPos).filter((x) => NEG.includes(x)), NEG);
  assert.deepEqual(aqui({ etapa: 'Pós-consulta', motivo_nao_agendamento: 'Informação para terceiro' }, vPos).filter((x) => NEG.includes(x)), NEG);
});

test('R4 aniversário de quem é paciente (Entrada, Em tratamento, Alta, Fechou): só «Não perturbar» e SAIR calam; motivo de perda velho NÃO cala', () => {
  const com = (attrs: Record<string, unknown>, extra: Partial<ConversaRegua> = {}) => aqui(attrs, BASE, { aniversarioEm: '2026-11-17', ...extra }).filter((x) => x.startsWith('aniversario'));
  const pacientes: Array<Record<string, unknown>> = [
    { funil: 'Tratamento', etapa_tratamento: 'Entrada' },
    { funil: 'Tratamento', etapa_tratamento: 'Em tratamento' },
    { funil: 'Tratamento', etapa_tratamento: 'Alta' },
    { etapa: 'Fechou' },
  ];
  for (const p of pacientes) {
    for (const campo of ['motivo_nao_fechamento', 'motivo_nao_agendamento']) {
      for (const velho of ['Sem condições financeiras', 'Sem condições', 'Plano de saúde', 'Sem interesse', 'Financeiramente vulnerável']) {
        assert.equal(com({ ...p, [campo]: velho }).length, 1, `${JSON.stringify(p)} ${campo} ${velho}`);
      }
      assert.deepEqual(com({ ...p, [campo]: 'Não perturbar' }), [], `${JSON.stringify(p)} ${campo} Não perturbar`);
    }
    // SAIR na última fala do paciente
    assert.deepEqual(com(p, { ultima: pub('2026-11-17T11:00:00Z', false, false, 'sair') } as Partial<ConversaRegua>), [], `SAIR ${JSON.stringify(p)}`);
  }
  // quem ainda NÃO é paciente: o motivo atual cala (Perdido «Sem condições»; Pós-consulta com «Sem condições» da avaliação), o velho não
  assert.deepEqual(com({ etapa: 'Perdido', motivo_nao_agendamento: 'Sem condições' }), []);
  assert.deepEqual(com({ etapa: 'Pós-consulta', motivo_nao_fechamento: 'Sem condições financeiras' }), []);
  assert.equal(com({ etapa: 'Pós-consulta', motivo_nao_agendamento: 'Sem condições' }).length, 1);
});

test('R5 pelo `decidirRegua` ao longo do tempo: as classes que encerram nunca mandam nada com data; «Sem condições» só as 2 da espera; o controle mostra o que sai e o que NUNCA sai (comportamento antigo, registrado)', () => {
  const PERD = { ...BASE, etapa: visto('Perdido', '2026-12-01T12:00:00Z') };
  const FRIO = { ...BASE, etapa: visto('Frio', '2026-12-01T12:00:00Z') };
  const ate = '2027-05-15T00:00:00Z';
  for (const m of CLASSES_QUE_ENCERRAM) {
    assert.deepEqual(varrer(conv({ etapa: 'Perdido', motivo_nao_agendamento: m, retomar_em: '2027-01-12', motivo_espera: 'Exames' }), PERD, '2026-12-02T12:00:00Z', ate), [], `Perdido · ${m}`);
    assert.deepEqual(varrer(conv({ etapa: 'Frio', motivo_nao_agendamento: m, retomar_em: '2027-01-12', motivo_espera: 'Exames' }), FRIO, '2026-12-02T12:00:00Z', ate), [], `Frio · ${m}`);
  }
  assert.deepEqual(varrer(conv({ etapa: 'Frio', motivo_nao_agendamento: 'Sem condições', retomar_em: '2027-01-12', motivo_espera: 'Exames' }), FRIO, '2026-12-02T12:00:00Z', ate), ESP_NO_TEMPO);
  // controle em Frio: a escada inteira da espera e da reativação sai
  assert.deepEqual(varrer(conv({ etapa: 'Frio', motivo_nao_agendamento: 'Vai se organizar', retomar_em: '2027-01-12', motivo_espera: 'Exames' }), FRIO, '2026-12-02T12:00:00Z', ate), [...ESP_NO_TEMPO, ...REA]);
  // controle em Perdido COM data futura: a escada 48/96/120 h e a espera saem, mas a reativação de 30 d (contada da entrada em Perdido) cai ANTES da data e fica segurada
  // (`retomarFuturo`); como o de 60 e o de 90 exigem o de 30, NUNCA saem. É o comportamento de ANTES deste PR, não mudou: fica registrado aqui.
  assert.deepEqual(varrer(conv({ etapa: 'Perdido', motivo_nao_agendamento: 'Não interagiu', retomar_em: '2027-01-12', motivo_espera: 'Exames' }), PERD, '2026-12-02T12:00:00Z', ate), [...ESCADA, ...ESP_NO_TEMPO]);
});
