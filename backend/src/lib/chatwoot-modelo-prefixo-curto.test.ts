/**
 * O nome do modelo na Meta quando os modelos foram criados pela KAPSO (Imperatriz, 23/12/2026): a régua procurava `imperatriz_consulta_lembrete_vespera` e a WABA
 * tem `imp_consulta_lembrete_vespera_5avbzs` (prefixo curto + 6 caracteres aleatórios) — 0 das 40 chaves casavam e, fora da janela de 24 h, a régua calava com «template não aprovado».
 * A lista abaixo é a REAL da caixa 12 (aprovados, pt_BR, lida no Chatwoot em 23/12/2026) mais três modelos de fora do padrão (`dh_`, `lembrete_consulta_v3`).
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { TEXTOS_PARAU } from './chatwoot-regua-textos.js';
import {
  aplicarConfigs,
  configDaLinha,
  nomeDoModeloAprovado,
  nomeDoModeloNaMeta,
  prefixoCurtoDaCaixa,
  prefixoCurtoDaUnidade,
  SEMENTE_PARAUAPEBAS,
  type ConfigChatwootUnidade,
} from './chatwoot-unidades.js';

const APROVADOS_IMPERATRIZ = `
imp_alta_avaliacao_google_k7sq5t imp_alta_conclusao_5u02di imp_alta_pesquisa_nps_2bjrdf imp_alta_retorno_60d_tey69r imp_cancelamento_acolhimento_u5mkhn
imp_cancelamento_retorno_agendar_qb1j2j imp_cancelamento_retorno_confirmado_ps6ae8 imp_consulta_confirmacao_dia_mnkv8h imp_consulta_confirmada_xjgk61 imp_consulta_confirmada_yi2t30
imp_consulta_dados_pix_qgc0xz imp_consulta_falta_48h_aq2cmt imp_consulta_falta_mesmo_dia_q158f2 imp_consulta_lembrete_vespera_5avbzs imp_consulta_pos_atendimento_xh515h
imp_consulta_prepagamento_pendente_7gcjym imp_consulta_prepagamento_vv0b9y imp_consulta_preparo_qu6k0z imp_decisao_encerramento_7d_27a1jr imp_decisao_reengajamento_30d_he8pdj
imp_decisao_retomada_4d_nhrjhg imp_descadastro_confirmado_cubanf imp_espera_caro imp_espera_convenio imp_espera_decisao_oprhpt imp_espera_distancia imp_espera_exames_1a7lur
imp_espera_familia imp_espera_financeiro_xs1lsw imp_espera_horario imp_espera_nao_continuidade imp_espera_nao_interagiu imp_espera_outro imp_espera_retomada2_zem4g3
imp_espera_ultimo_toque imp_espera_viagem_ps72xo imp_financeiro_em_aberto_x1hbn3 imp_financeiro_pagamento_ok_imn6nb imp_financeiro_vencimento_3d_tqyhnw imp_financeiro_vencimento_hoje_mstci8
imp_lead_encerramento_120h_epbosm imp_lead_metodo_convite_96h_41r02q imp_lead_primeiro_contato_s6t071 imp_lead_reengajamento_48h_3e4ybx imp_outubro_rosa_resgate_d88f19
imp_outubro_rosa_resgate_v2_kocpdr imp_pendencia_documento_qvf86b imp_reativacao_dor_coluna_ve4rd2 imp_resgate_consulta_150_02uh8h imp_resgate_consulta_150_arte_pw0mit
imp_sdr_boas_vindas_programa_utinpj imp_sdr_confirmacao_retorno_z6qxab imp_sdr_reativacao_lead_frio_w6owxf imp_sdr_retomada_pos_ligacao_m6785i imp_sessao_aderencia_meio_b3qdfb
imp_sessao_confirmacao_dia_4uxpnm imp_sessao_falta_ce1i9s imp_sessao_lembrete_vespera_usqprb imp_solicitar_avaliacao_google_urknlf imp_tratamento_boas_vindas_6rwsz7
imp_tratamento_primeira_sessao_a9a7ke dh_resgate_antes_das_festas dh_resgate_sentimos_falta lembrete_consulta_v3_t3dsx4 outubro_rosa_resgate
`.split(/\s+/).filter(Boolean);

const aprovados = (nomes: readonly string[] = APROVADOS_IMPERATRIZ, n: number | null = 2) => new Map<string, number | null>(nomes.map((x) => [x, n] as const));
const BASES = Object.keys(TEXTOS_PARAU);
/** as 7 chaves da régua SEM modelo na WABA da Imperatriz (ficam caladas; o que a régua faz sem modelo é a nota «não aprovado», que não bloqueia nada) */
const SEM_MODELO = [
  'parau_consulta_dia_confirmada',
  'parau_consulta_lembrete_vespera_confirmada',
  'parau_sessao_dia_confirmada',
  'parau_sessao_lembrete_vespera_confirmada',
  'parau_rotina_aniversario',
  'parau_rotina_aniversario_tratamento',
  'parau_lead_sem_resposta_desculpa',
];

const UNIDADE = (slug: string, prefixo: string, caixa: number, extra: Partial<ConfigChatwootUnidade['dadosModelos']> = {}, caixaExtra: object = {}): ConfigChatwootUnidade => ({
  ...SEMENTE_PARAUAPEBAS,
  slug,
  contaId: caixa,
  subdominio: null,
  prefixoModelos: prefixo,
  kapsoPhoneNumberId: null,
  wabaId: null,
  envSufixo: slug.toUpperCase().replace(/[^A-Z0-9]/g, '_'),
  dadosModelos: { ...SEMENTE_PARAUAPEBAS.dadosModelos, nome: slug, ...extra },
  caixas: [{ id: caixa, tipo: 'cloud', ...caixaExtra }],
});

beforeEach(() => aplicarConfigs([SEMENTE_PARAUAPEBAS]));

test('sem prefixo curto: o nome é o de sempre (nenhuma unidade muda de comportamento)', () => {
  for (const b of BASES) {
    assert.equal(nomeDoModeloAprovado(b, 'imperatriz_', undefined, aprovados()), nomeDoModeloNaMeta(b, 'imperatriz_'), b);
    assert.equal(nomeDoModeloAprovado(b, 'parau_', undefined, aprovados([b])), b);
  }
});

test('Imperatriz (imp_): 33 das 40 chaves da régua acham o modelo real da Kapso; as 7 sem modelo continuam sem (nome exato, que vira a nota «não aprovado»)', () => {
  assert.equal(BASES.length, 40);
  const achou: string[] = [];
  const semModelo: string[] = [];
  const usados = new Set<string>();
  for (const b of BASES) {
    const nome = nomeDoModeloAprovado(b, 'imperatriz_', 'imp_', aprovados());
    if (aprovados().has(nome)) {
      achou.push(b);
      assert.ok(!usados.has(nome), `${nome} serviria a duas chaves`);
      usados.add(nome);
      assert.ok(nome.startsWith('imp_'), nome);
    } else {
      semModelo.push(b);
      assert.equal(nome, nomeDoModeloNaMeta(b, 'imperatriz_')); // a mensagem «não aprovado» cita o nome da régua
    }
  }
  assert.equal(achou.length, 33);
  assert.deepEqual(semModelo.sort(), [...SEM_MODELO].sort());
  assert.equal(nomeDoModeloAprovado('parau_consulta_lembrete_vespera', 'imperatriz_', 'imp_', aprovados()), 'imp_consulta_lembrete_vespera_5avbzs');
  assert.equal(nomeDoModeloAprovado('parau_sessao_lembrete_vespera', 'imperatriz_', 'imp_', aprovados()), 'imp_sessao_lembrete_vespera_usqprb');
});

test('o nome sem sufixo (imp_espera_caro) também casa; o nome exato da régua, quando existe, ganha de tudo', () => {
  assert.equal(nomeDoModeloAprovado('parau_espera_caro', 'imperatriz_', 'imp_', aprovados()), 'imp_espera_caro');
  const ambos = aprovados([...APROVADOS_IMPERATRIZ, 'imperatriz_consulta_lembrete_vespera']);
  assert.equal(nomeDoModeloAprovado('parau_consulta_lembrete_vespera', 'imperatriz_', 'imp_', ambos), 'imperatriz_consulta_lembrete_vespera');
});

test('a cauda tem de ter EXATAMENTE 6 caracteres sem «_»: consulta_falta não pega consulta_falta_48h; consulta_prepagamento não pega o pendente', () => {
  assert.equal(nomeDoModeloAprovado('parau_consulta_falta', 'imperatriz_', 'imp_', aprovados()), 'imperatriz_consulta_falta');
  assert.equal(nomeDoModeloAprovado('parau_consulta_prepagamento', 'imperatriz_', 'imp_', aprovados()), 'imp_consulta_prepagamento_vv0b9y');
  assert.equal(nomeDoModeloAprovado('parau_consulta_prepagamento_pendente', 'imperatriz_', 'imp_', aprovados()), 'imp_consulta_prepagamento_pendente_7gcjym');
  // cauda de 7 e de 5 caracteres: não é sufixo da Kapso
  assert.equal(nomeDoModeloAprovado('parau_x', 'imperatriz_', 'imp_', aprovados(['imp_x_abcdefg'])), 'imperatriz_x');
  assert.equal(nomeDoModeloAprovado('parau_x', 'imperatriz_', 'imp_', aprovados(['imp_x_abcde'])), 'imperatriz_x');
  assert.equal(nomeDoModeloAprovado('parau_x', 'imperatriz_', 'imp_', aprovados(['imp_x_abcdef'])), 'imp_x_abcdef');
  // maiúscula não é sufixo da Kapso
  assert.equal(nomeDoModeloAprovado('parau_x', 'imperatriz_', 'imp_', aprovados(['imp_x_ABCDEF'])), 'imperatriz_x');
});

test('duas unidades na MESMA WABA: o prefixo de uma nunca enxerga o modelo da outra', () => {
  const dividida = aprovados(['imp_consulta_lembrete_vespera_5avbzs', 'mar_consulta_lembrete_vespera_abc123', 'ma_consulta_lembrete_vespera_zzz999']);
  assert.equal(nomeDoModeloAprovado('parau_consulta_lembrete_vespera', 'imperatriz_', 'imp_', dividida), 'imp_consulta_lembrete_vespera_5avbzs');
  assert.equal(nomeDoModeloAprovado('parau_consulta_lembrete_vespera', 'maraba_', 'mar_', dividida), 'mar_consulta_lembrete_vespera_abc123');
  assert.equal(nomeDoModeloAprovado('parau_consulta_lembrete_vespera', 'marilia_', 'ma_', dividida), 'ma_consulta_lembrete_vespera_zzz999'); // «ma_» não é prefixo de «mar_…» (o «_» fecha)
  // unidade com curto e SEM o modelo dela: nunca cai no da vizinha
  assert.equal(nomeDoModeloAprovado('parau_consulta_lembrete_vespera', 'balsas_', 'bal_', dividida), 'balsas_consulta_lembrete_vespera');
  // a vizinha SEM curto configurado também não pega o dos outros
  assert.equal(nomeDoModeloAprovado('parau_consulta_lembrete_vespera', 'balsas_', undefined, dividida), 'balsas_consulta_lembrete_vespera');
});

test('duas versões aprovadas da mesma chave: a que pede o número certo de variáveis; senão a primeira em ordem alfabética (estável)', () => {
  const mapa = new Map<string, number | null>([
    ['imp_x_bbbbbb', 3],
    ['imp_x_aaaaaa', 2],
  ]);
  assert.equal(nomeDoModeloAprovado('parau_x', 'imperatriz_', 'imp_', mapa, 3), 'imp_x_bbbbbb');
  assert.equal(nomeDoModeloAprovado('parau_x', 'imperatriz_', 'imp_', mapa, 2), 'imp_x_aaaaaa');
  assert.equal(nomeDoModeloAprovado('parau_x', 'imperatriz_', 'imp_', mapa, 9), 'imp_x_aaaaaa');
  assert.equal(nomeDoModeloAprovado('parau_x', 'imperatriz_', 'imp_', mapa), 'imp_x_aaaaaa');
});

test('base que não é da régua (sem «parau_») e prefixo curto malformado: não mexe', () => {
  assert.equal(nomeDoModeloAprovado('outubro_rosa_resgate', 'imperatriz_', 'imp_', aprovados()), 'outubro_rosa_resgate');
  assert.equal(nomeDoModeloAprovado('parau_consulta_lembrete_vespera', 'imperatriz_', 'IMP', aprovados()), 'imperatriz_consulta_lembrete_vespera');
  assert.equal(nomeDoModeloAprovado('parau_consulta_lembrete_vespera', 'imperatriz_', '', aprovados()), 'imperatriz_consulta_lembrete_vespera');
});

test('o curto vem SÓ da configuração (dadosModelos.prefixoMetaCurto) e só vale na caixa que usa o prefixo da unidade', () => {
  aplicarConfigs([SEMENTE_PARAUAPEBAS, UNIDADE('doutor-hernia-imperatriz', 'imperatriz_', 12, { prefixoMetaCurto: 'imp_' })]);
  assert.equal(prefixoCurtoDaUnidade('doutor-hernia-imperatriz'), 'imp_');
  assert.equal(prefixoCurtoDaCaixa(12), 'imp_');
  assert.equal(prefixoCurtoDaUnidade('doutor-hernia-parauapebas'), undefined);
  assert.equal(prefixoCurtoDaCaixa(3), undefined);
  assert.equal(prefixoCurtoDaCaixa(999), undefined);
  // caixa com prefixo PRÓPRIO (outra WABA, outra convenção): o curto da unidade não vale nela
  aplicarConfigs([SEMENTE_PARAUAPEBAS, UNIDADE('doutor-hernia-imperatriz', 'imperatriz_', 12, { prefixoMetaCurto: 'imp_' }, { prefixoModelos: 'imp2_' })]);
  assert.equal(prefixoCurtoDaCaixa(12), undefined);
  assert.equal(prefixoCurtoDaUnidade('doutor-hernia-imperatriz'), 'imp_');
});

test('curto repetido em duas unidades (ou igual ao prefixo longo de outra) NÃO vale para nenhuma; formato inválido é ignorado', () => {
  aplicarConfigs([
    SEMENTE_PARAUAPEBAS,
    UNIDADE('a-imp', 'aimp_', 12, { prefixoMetaCurto: 'imp_' }),
    UNIDADE('b-imp', 'bimp_', 13, { prefixoMetaCurto: 'imp_' }),
    UNIDADE('c-ruim', 'cruim_', 14, { prefixoMetaCurto: 'IMP' }),
    UNIDADE('d-igual', 'dig_', 15, { prefixoMetaCurto: 'parau_' }),
  ]);
  assert.equal(prefixoCurtoDaUnidade('a-imp'), undefined);
  assert.equal(prefixoCurtoDaUnidade('b-imp'), undefined);
  assert.equal(prefixoCurtoDaUnidade('c-ruim'), undefined);
  assert.equal(prefixoCurtoDaUnidade('d-igual'), undefined);
});

test('configDaLinha guarda o curto válido e descarta o inválido (o resto da unidade fica como está)', () => {
  const linha = (dadosModelos: unknown) => ({
    unitId: 'u1',
    contaId: 6,
    prefixoModelos: 'imperatriz_',
    usuarioCelularId: null,
    gerenteId: null,
    metaAgendamentosDia: null,
    kapsoPhoneNumberId: null,
    wabaId: null,
    envSufixo: 'IMPERATRIZ',
    dadosModelos,
    unit: { slug: 'doutor-hernia-imperatriz' },
    caixas: [{ caixaId: 12, tipo: 'cloud', instanciaEvolution: null }],
  });
  const base = { nome: 'Doutor Hérnia Imperatriz', cidade: 'Imperatriz', endereco: 'Av. X, 1', mapa: 'https://maps.app.goo.gl/x' };
  assert.equal(configDaLinha(linha({ ...base, prefixoMetaCurto: 'imp_' })).dadosModelos.prefixoMetaCurto, 'imp_');
  assert.equal('prefixoMetaCurto' in configDaLinha(linha({ ...base, prefixoMetaCurto: 'Imp' })).dadosModelos, false);
  assert.equal('prefixoMetaCurto' in configDaLinha(linha({ ...base, prefixoMetaCurto: 7 })).dadosModelos, false);
  assert.equal('prefixoMetaCurto' in configDaLinha(linha(base)).dadosModelos, false);
});

test('guarda do desenho: nenhuma chave da régua é «outra chave + _ + 6 letras/dígitos» (senão o curto confundiria as duas)', () => {
  for (const a of BASES) {
    for (const b of BASES) {
      if (a === b || !b.startsWith(`${a}_`)) continue;
      assert.ok(!/^[a-z0-9]{6}$/.test(b.slice(a.length + 1)), `${b} seria lido como a chave ${a} com sufixo da Kapso`);
    }
  }
});
