/**
 * Organização do cartão pela IA: as regras, com conversas parecidas com as reais de Salto e Tatuí (nomes e telefones tirados).
 * Cada caso passa pelo caminho inteiro: o que a IA devolveria → `conferirFatos` (a prova) → `montarPlano` (a decisão).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FalaDaConversa } from './sugestao-motivo.js';
import { lerConfigDaUnidade, lerParametros, parametrosDe, parametrosParaProducao, SUGESTOES_DA_UNIDADE, type ConfigDaUnidade } from './organizacao-ia-config.js';
import {
  cidadeDaRegiao,
  classificarTemperatura,
  conferirFatos,
  diaDeRetomar,
  montarPlano,
  resumirConversa,
  type CartaoParaOrganizar,
  type FatosBrutos,
  type MudancaDeCampo,
  type MudancaDeEtapa,
  type Plano,
} from './organizacao-ia-regras.js';
import { instrucao } from './organizacao-ia-leitura.js';

// terça-feira 22/12/2026, 15:00 (Brasília)
const AGORA = Date.parse('2026-12-22T18:00:00Z') / 1000;
const HOJE = '2026-12-22';
const CAL = { hoje: HOJE, agora: AGORA, diasDaAgenda: [1, 2, 3, 4, 5] };
const SALTO = SUGESTOES_DA_UNIDADE['doutor-hernia-salto'];
const TATUI = SUGESTOES_DA_UNIDADE['doutor-hernia-tatui'];

const min = (m: number) => AGORA - m * 60;
const hora = (h: number) => AGORA - h * 3600;
type A = FalaDaConversa['autor'];
const fala = (autor: A, texto: string, em: number): FalaDaConversa => ({ autor, texto, em });
const AD = 'Olá! Tenho interesse e queria mais informações, por favor.';

function cartao(extra: Partial<CartaoParaOrganizar> = {}): CartaoParaOrganizar {
  return {
    slug: 'doutor-hernia-salto', etapa: 'QUALIFICACAO', etapaNome: 'EM QUALIFICAÇÃO', qualificacao: null, queixa: null, regiaoDaDor: null, cidade: null,
    temCampoCidade: true, retomarEmEpoch: null, ultimosMeus: {}, temConsultaMarcada: false, etiquetaQueSegura: null, pausarIa: false,
    contaTemNoFollowUp: true, consultaNaFranquia: null, ...extra,
  };
}

function organizar(falas: FalaDaConversa[], brutos: FatosBrutos, c: Partial<CartaoParaOrganizar> = {}, config: ConfigDaUnidade = SALTO): Plano & { recusas: string[] } {
  const { fatos, recusas } = conferirFatos(brutos, falas);
  const plano = montarPlano({ cartao: cartao(c), fatos, conversa: resumirConversa(falas), cal: CAL, config });
  return { ...plano, recusas };
}
const campos = (p: Plano) => p.mudancas.filter((m): m is MudancaDeCampo => m.tipo === 'campo');
const etapa = (p: Plano) => p.mudancas.find((m): m is MudancaDeEtapa => m.tipo === 'etapa');
const campo = (p: Plano, nome: string) => campos(p).find((m) => m.campo === nome);

// ── QUENTE: os três juntos ──────────────────────────────────────────────────────────────────────────────────

const CONVERSA_QUENTE = [
  fala('PACIENTE', AD, hora(5)),
  fala('SOFIA', 'Bom dia! Me chamo Sofia, secretária da Clínica Doutor Hérnia de Salto. Com quem eu falo?', hora(5) + 60),
  fala('PACIENTE', 'Tenho dor lombar há 2 anos e desce pela perna, quero agendar uma avaliação', hora(4)),
  fala('SOFIA', 'Em que cidade o senhor mora?', hora(4) + 60),
  fala('PACIENTE', 'Moro em Salto, tem horário amanhã de manhã?', hora(3)),
];
const BRUTOS_QUENTE: FatosBrutos = {
  cidade: 'Salto', trecho_cidade: 'Moro em Salto, tem horário amanhã de manhã?',
  dor_tratada: 'sim', regiao_da_dor: 'Lombar', trecho_dor: 'Tenho dor lombar há 2 anos e desce pela perna, quero agendar uma avaliação',
  queixa: 'dor lombar há 2 anos e desce pela perna', trecho_queixa: 'Tenho dor lombar há 2 anos e desce pela perna, quero agendar uma avaliação',
  quer_avaliar: 'sim', trecho_intencao: 'Moro em Salto, tem horário amanhã de manhã?', situacao: 'nenhuma',
};

test('Quente: mora na região + dor que a clínica trata + pediu horário → grava Quente, queixa, região e cidade; etapa fica', () => {
  const p = organizar(CONVERSA_QUENTE, BRUTOS_QUENTE);
  assert.equal(p.temperatura?.temperatura, 'Quente');
  assert.equal(campo(p, 'qualificacao')?.depois, 'Quente');
  assert.equal(campo(p, 'cidade')?.depois, 'Salto');
  assert.equal(campo(p, 'regiao_dor')?.depois, 'Lombar');
  assert.match(campo(p, 'queixa')?.depois ?? '', /dor lombar/);
  assert.equal(etapa(p), undefined);
  assert.ok(campo(p, 'qualificacao')?.trecho, 'o registro leva a frase do paciente');
});

test('Quente em Tatuí: com a lista de cidades vazia (à espera da Dra. Luana) ninguém é Quente — fica Morno e diz o que falta', () => {
  const falas = CONVERSA_QUENTE.map((f) => ({ ...f, texto: f.texto.replace('Salto', 'Tatuí') }));
  const brutos = { ...BRUTOS_QUENTE, cidade: 'Tatuí', trecho_cidade: 'Moro em Tatuí, tem horário amanhã de manhã?', trecho_intencao: 'Moro em Tatuí, tem horário amanhã de manhã?' };
  const p = organizar(falas, brutos, { slug: 'doutor-hernia-tatui', temCampoCidade: false }, TATUI);
  assert.equal(p.temperatura?.temperatura, 'Morno');
  assert.match(p.temperatura?.porque ?? '', /ainda não definiu a região/);
  // com a lista preenchida passa a ser Quente
  const comLista = organizar(falas, brutos, { slug: 'doutor-hernia-tatui', temCampoCidade: false }, { ...TATUI, cidades: ['Tatuí', 'Cerquilho'] });
  assert.equal(comLista.temperatura?.temperatura, 'Quente');
  // Tatuí não tem o campo ⌂ Cidade: não grava, e diz por quê
  assert.equal(campo(comLista, 'cidade'), undefined);
  assert.ok(comLista.pulos.some((x) => x.oQue === 'cidade'));
});

test('Morno: só perguntou o preço (mesmo com dor e cidade) — pergunta de preço NÃO é intenção de marcar', () => {
  const falas = [
    fala('PACIENTE', AD, hora(6)),
    fala('SOFIA', 'Bom dia! Como posso ajudar?', hora(6) + 60),
    fala('PACIENTE', 'Tenho dor na coluna lombar. Qual o valor da consulta? Moro em Itu', hora(5)),
  ];
  const p = organizar(falas, { cidade: 'Itu', trecho_cidade: 'Tenho dor na coluna lombar. Qual o valor da consulta? Moro em Itu', dor_tratada: 'sim', trecho_dor: 'Tenho dor na coluna lombar. Qual o valor da consulta? Moro em Itu', quer_avaliar: 'nao_sei' });
  assert.equal(p.temperatura?.temperatura, 'Morno');
  assert.match(p.temperatura?.porque ?? '', /intenção de marcar/);
  assert.equal(campo(p, 'qualificacao')?.depois, 'Morno');
});

test('Morno: cidade não dita fica Morno até aparecer; cidade fora da lista também (confirmar), e nunca vira Frio por isso', () => {
  const semCidade = organizar(CONVERSA_QUENTE.slice(0, 3), { ...BRUTOS_QUENTE, cidade: null, trecho_cidade: null, quer_avaliar: 'sim', trecho_intencao: 'Tenho dor lombar há 2 anos e desce pela perna, quero agendar uma avaliação' });
  assert.equal(semCidade.temperatura?.temperatura, 'Morno');
  assert.match(semCidade.temperatura?.porque ?? '', /cidade \(não disse onde mora\)/);
  const falas = [...CONVERSA_QUENTE.slice(0, 4), fala('PACIENTE', 'Moro em Sorocaba, tem horário amanhã?', hora(3))];
  const fora = organizar(falas, { ...BRUTOS_QUENTE, cidade: 'Sorocaba', trecho_cidade: 'Moro em Sorocaba, tem horário amanhã?', trecho_intencao: 'Moro em Sorocaba, tem horário amanhã?' });
  assert.equal(fora.temperatura?.temperatura, 'Morno');
  assert.match(fora.temperatura?.porque ?? '', /fora da lista/);
});

test('Quente: a cidade que já está no cartão vale (Salto tem o campo ⌂ Cidade)', () => {
  const falas = CONVERSA_QUENTE.slice(0, 3);
  const p = organizar(falas, { dor_tratada: 'sim', trecho_dor: 'Tenho dor lombar há 2 anos e desce pela perna, quero agendar uma avaliação', quer_avaliar: 'sim', trecho_intencao: 'Tenho dor lombar há 2 anos e desce pela perna, quero agendar uma avaliação' }, { cidade: 'Indaiatuba' });
  assert.equal(p.temperatura?.temperatura, 'Quente');
});

test('conversa por parente (filho, mãe): a mesma regra, olhando o paciente — a frase do parente prova', () => {
  const falas = [
    fala('PACIENTE', AD, hora(5)),
    fala('SOFIA', 'Bom dia! Com quem eu falo?', hora(5) + 60),
    fala('PACIENTE', 'É para minha mãe, ela tem dor lombar forte e formigamento na perna. Moramos em Itu. Tem como marcar para quinta?', hora(4)),
  ];
  const t = 'É para minha mãe, ela tem dor lombar forte e formigamento na perna. Moramos em Itu. Tem como marcar para quinta?';
  const p = organizar(falas, { cidade: 'Itu', trecho_cidade: t, dor_tratada: 'sim', trecho_dor: t, quer_avaliar: 'sim', trecho_intencao: t });
  assert.equal(p.temperatura?.temperatura, 'Quente');
});

test('a IA inventa a frase: sem a frase do paciente o fato vira «não sei» e NÃO vira Quente nem campo', () => {
  const p = organizar(CONVERSA_QUENTE, { ...BRUTOS_QUENTE, trecho_intencao: 'quero marcar para sexta às 14h por favor', quer_avaliar: 'sim', queixa: 'hérnia de disco L4-L5 com compressão', trecho_queixa: 'tenho hérnia de disco L4-L5' });
  assert.equal(p.temperatura?.temperatura, 'Morno');
  assert.equal(campo(p, 'queixa'), undefined, 'queixa com palavra que o paciente não disse não é gravada');
  assert.ok(p.recusas.some((r) => /intenção/.test(r)));
});

test('dor que a clínica não trata (joelho) → Frio; a lista extra da unidade a transforma em dor tratada', () => {
  const falas = [fala('PACIENTE', AD, hora(5)), fala('SOFIA', 'Bom dia!', hora(5) + 60), fala('PACIENTE', 'Estou com dor no joelho, moro em Salto, quero marcar', hora(4))];
  const b: FatosBrutos = { cidade: 'Salto', trecho_cidade: 'Estou com dor no joelho, moro em Salto, quero marcar', dor_tratada: 'nao', trecho_dor: 'Estou com dor no joelho, moro em Salto, quero marcar', quer_avaliar: 'sim', trecho_intencao: 'Estou com dor no joelho, moro em Salto, quero marcar' };
  assert.equal(organizar(falas, b).temperatura?.temperatura, 'Frio');
  // com «joelho» na lista extra a IA responderia «sim» (o pedido leva a lista): Quente
  assert.equal(organizar(falas, { ...b, dor_tratada: 'sim' }, {}, { ...SALTO, doresExtras: ['joelho'] }).temperatura?.temperatura, 'Quente');
});

test('outra cidade que não vai viajar → Frio, sem mudar de etapa (a perda-ia cuida do resto)', () => {
  const falas = [fala('PACIENTE', AD, hora(30)), fala('SOFIA', 'Em que cidade o senhor mora?', hora(30) + 60), fala('PACIENTE', 'Moro em Campinas e não consigo ir até aí', hora(29))];
  const p = organizar(falas, { cidade: 'Campinas', trecho_cidade: 'Moro em Campinas e não consigo ir até aí', situacao: 'outra_cidade', trecho_situacao: 'Moro em Campinas e não consigo ir até aí' });
  assert.equal(p.temperatura?.temperatura, 'Frio');
  assert.equal(etapa(p), undefined);
});

test('paciente que já está em tratamento: não mexe em nada', () => {
  const falas = [fala('PACIENTE', 'Bom dia, sou paciente do doutor, já faço o tratamento aí, preciso remarcar a sessão', hora(2))];
  const p = organizar(falas, { situacao: 'ja_em_tratamento', trecho_situacao: 'sou paciente do doutor, já faço o tratamento aí' });
  assert.deepEqual(p.mudancas, []);
  assert.match(p.pulos[0].porque, /em tratamento/);
});

// ── etapa: «Não interagiu» (24 h) e «Não deu continuidade» (N dias) ─────────────────────────────────────────

const SO_ANUNCIO = (horasAtras: number): FalaDaConversa[] => [
  fala('PACIENTE', AD, hora(horasAtras)),
  fala('SOFIA', 'Bom dia! Me chamo Sofia, secretária da Clínica Doutor Hérnia de Salto. Com quem eu falo?', hora(horasAtras) + 60),
];

test('«Não interagiu»: só o anúncio, a clínica falou, 25 h depois da 1ª mensagem → Frio + PERDIDO «Não interagiu»', () => {
  const p = organizar(SO_ANUNCIO(25), {});
  const e = etapa(p);
  assert.equal(e?.alvo, 'PERDIDO');
  assert.equal(e?.motivoDePerda, 'Não interagiu');
  assert.equal(campo(p, 'qualificacao')?.depois, 'Frio');
});

test('«Não interagiu» NÃO acontece antes de 24 h, nem se a clínica nunca respondeu, nem se o paciente falou por último', () => {
  assert.equal(etapa(organizar(SO_ANUNCIO(20), {})), undefined, '20 h: cedo');
  assert.equal(etapa(organizar([fala('PACIENTE', AD, hora(40))], {})), undefined, 'ninguém respondeu: é fila de atendimento');
  const p = organizar([...SO_ANUNCIO(40), fala('PACIENTE', 'Bom dia', hora(30))], {});
  assert.equal(etapa(p), undefined, 'o paciente falou por último');
  assert.ok(p.pulos.some((x) => /devendo a resposta|ninguém|falou por último/.test(x.porque)));
});

test('«Não interagiu» respeita as travas: sem NO_FOLLOW_UP na conta, Quente, pausada, etiqueta e GANHO/TRATAMENTO/AGENDADO não são tocados', () => {
  assert.equal(etapa(organizar(SO_ANUNCIO(30), {}, { contaTemNoFollowUp: false })), undefined);
  assert.equal(etapa(organizar(SO_ANUNCIO(30), {}, { pausarIa: true })), undefined);
  assert.deepEqual(organizar(SO_ANUNCIO(30), {}, { etiquetaQueSegura: 'NO_FOLLOW_UP' }).mudancas, []);
  assert.deepEqual(organizar(SO_ANUNCIO(30), {}, { etapa: 'OUTRA', etapaNome: 'GANHO / CONCLUÍDO' }).mudancas, []);
  assert.equal(etapa(organizar(SO_ANUNCIO(30), {}, { etapa: 'AGENDADO', etapaNome: 'AGENDADO' })), undefined);
  // Quente nunca é perdido por robô, nem aqui
  const q = organizar(SO_ANUNCIO(30), {}, { qualificacao: 'Quente' });
  assert.equal(etapa(q), undefined);
  assert.ok(q.pulos.some((x) => /Quente nunca vai a PERDIDO/.test(x.porque)));
});

test('«Não deu continuidade»: conversou e parou há 3 dias → só o FRIO vai a PERDIDO; com 2 dias não; Quente e Morno nunca', () => {
  const conversa = (diasParado: number): FalaDaConversa[] => [
    fala('PACIENTE', AD, hora(24 * (diasParado + 1))),
    fala('SOFIA', 'Bom dia! Com quem eu falo?', hora(24 * (diasParado + 1)) + 60),
    fala('PACIENTE', 'Sou a Maria, estou com dor na lombar e queria saber como funciona o tratamento', hora(24 * (diasParado + 1)) + 600),
    fala('SOFIA', 'Maria, o tratamento é conservador, sem cirurgia. Quer agendar uma avaliação?', hora(24 * diasParado)),
  ];
  const b: FatosBrutos = { dor_tratada: 'sim', trecho_dor: 'estou com dor na lombar e queria saber como funciona o tratamento' };
  const tres = organizar(conversa(3), b, { qualificacao: 'Frio' });
  assert.equal(etapa(tres)?.motivoDePerda, 'Não deu continuidade ao atendimento');
  assert.equal(etapa(organizar(conversa(2), b, { qualificacao: 'Frio' })), undefined);
  assert.equal(etapa(organizar(conversa(5), b, { qualificacao: 'Quente' })), undefined);
  // o prazo é por unidade
  assert.equal(etapa(organizar(conversa(2), b, { qualificacao: 'Frio' }, { ...SALTO, diasNaoDeuContinuidade: 2 }))?.alvo, 'PERDIDO');
});

// ── revisão do sênior (22/12) e decisão do João (28/12) ─────────────────────────────────────────────────────

const PARADO_HA_4_DIAS = [
  fala('PACIENTE', AD, hora(24 * 5)),
  fala('SOFIA', 'Bom dia! Com quem eu falo?', hora(24 * 5) + 60),
  fala('PACIENTE', 'Sou a Maria, estou com dor na lombar e queria saber como funciona o tratamento', hora(24 * 5) + 600),
  fala('SOFIA', 'Quer agendar uma avaliação?', hora(24 * 4)),
];
const DOR: FatosBrutos = { dor_tratada: 'sim', trecho_dor: 'estou com dor na lombar e queria saber como funciona o tratamento' };

/** roda a regra duas vezes, aplicando no cartão o que a 1ª rodada gravaria (como o worker faria) */
function duasRodadas(c: Partial<CartaoParaOrganizar>, falas = PARADO_HA_4_DIAS, b = DOR) {
  const um = organizar(falas, b, c);
  const q = campo(um, 'qualificacao')?.depois;
  const dois = organizar(falas, b, q ? { ...c, qualificacao: q, ultimosMeus: { qualificacao: q } } : c);
  return [um, dois];
}

test('Quente que a PRÓPRIA automação gravou não é rebaixado com rebaixa_quente=false, e não vai a PERDIDO em 2 rodadas', () => {
  for (const p of duasRodadas({ qualificacao: 'Quente', ultimosMeus: { qualificacao: 'Quente' } })) {
    assert.equal(campo(p, 'qualificacao'), undefined);
    assert.equal(etapa(p), undefined);
  }
});

test('Morno parado fica Morno e não perde por robô — da SDR, meu, ou o que a regra acabou de dar', () => {
  for (const c of [{ qualificacao: 'Morno' }, { qualificacao: 'Morno', ultimosMeus: { qualificacao: 'Morno' } }, {}]) {
    for (const p of duasRodadas(c)) {
      assert.equal(etapa(p), undefined, JSON.stringify(c));
      assert.notEqual(campo(p, 'qualificacao')?.depois, 'Frio');
    }
  }
  // nem o Morno cuja conversa a regra daria Frio (só anúncio, ou «sem dinheiro»): a trava de 26/10 vale para todo motivo
  for (const u of [{}, { ultimosMeus: { qualificacao: 'Morno' } }]) {
    const p = organizar(SO_ANUNCIO(30), {}, { qualificacao: 'Morno', ...u });
    assert.equal(etapa(p), undefined);
    assert.equal(campo(p, 'qualificacao'), undefined);
  }
  const semDinheiro = [fala('PACIENTE', AD, hora(40)), fala('PACIENTE', 'Infelizmente não tenho condições de pagar, obrigada', hora(30)), fala('SOFIA', 'Tudo bem!', hora(29))];
  const p = organizar(semDinheiro, { situacao: 'sem_dinheiro', trecho_situacao: 'não tenho condições de pagar' }, { qualificacao: 'Morno' });
  assert.equal(etapa(p), undefined);
});

test('«Salto de Pirapora» não vira Quente mesmo com a IA devolvendo só «Salto» (nem quando o cartão já diz «Salto»)', () => {
  for (const onde of ['Moro em Salto de Pirapora', 'sou de salto grande', 'Moro em Salto do Itararé mesmo']) {
    const frase = `Tenho dor lombar, quero agendar uma avaliação. ${onde}`;
    const b: FatosBrutos = { cidade: 'Salto', trecho_cidade: frase, dor_tratada: 'sim', trecho_dor: frase, quer_avaliar: 'sim', trecho_intencao: frase };
    for (const c of [{}, { cidade: 'Salto' }]) {
      const p = organizar([fala('PACIENTE', frase, hora(2))], b, c);
      assert.equal(p.temperatura?.temperatura, 'Morno', `${onde} ${JSON.stringify(c)}`);
      assert.equal(campo(p, 'cidade'), undefined);
    }
  }
  for (const onde of ['Moro em Salto, tem horário?', 'sou de Salto SP', 'moro em salto de sp', 'Salto/SP', 'moro em Salto no centro']) {
    const frase = `Tenho dor lombar, quero agendar uma avaliação. ${onde}`;
    const b: FatosBrutos = { cidade: 'Salto', trecho_cidade: frase, dor_tratada: 'sim', trecho_dor: frase, quer_avaliar: 'sim', trecho_intencao: frase };
    assert.equal(organizar([fala('PACIENTE', frase, hora(2))], b).temperatura?.temperatura, 'Quente', onde);
  }
});

test('«marcou» envelhece: antigo, sem hora ou desmarcado depois não leva para CONFERIR NA FRANQUIA', () => {
  const t = 'Ficou agendado para quinta, 24/12, às 15h.';
  const b: FatosBrutos = { marcou: 'sim', trecho_marcou: t };
  const conversa = (h: number, ...depois: FalaDaConversa[]) => [fala('PACIENTE', AD, hora(h + 1)), fala('PACIENTE', 'Pode ser quinta às 15h', hora(h) - 60), fala('SOFIA', t, hora(h)), ...depois];
  const alvo = (falas: FalaDaConversa[]) => etapa(organizar(falas, b, { consultaNaFranquia: false }))?.alvo;
  assert.equal(alvo(conversa(5)), 'CONFERIR');
  assert.equal(alvo(conversa(5, fala('SOFIA', 'Se precisar remarcar é só avisar', hora(4)))), 'CONFERIR', 'o aviso padrão da clínica não desmarca');
  assert.notEqual(alvo(conversa(24 * 10)), 'CONFERIR', '10 dias atrás');
  assert.notEqual(alvo(conversa(5, fala('PACIENTE', 'Vou precisar desmarcar, não vou conseguir ir', hora(2)))), 'CONFERIR');
  assert.notEqual(alvo(conversa(5, fala('EQUIPE', 'Sua consulta foi cancelada, ok?', hora(2)))), 'CONFERIR');
  assert.notEqual(alvo([fala('PACIENTE', AD, hora(5)), { autor: 'SOFIA', texto: t }]), 'CONFERIR', 'sem hora');
});

// ── etapa: EM ESPERA ────────────────────────────────────────────────────────────────────────────────────────

const VAI_PENSAR = [
  fala('PACIENTE', AD, hora(5)),
  fala('SOFIA', 'Bom dia! Com quem eu falo?', hora(5) + 60),
  fala('PACIENTE', 'Tenho dor na lombar. Qual o valor?', hora(4)),
  fala('SOFIA', 'A avaliação é R$ 350, ou R$ 250 antecipado. Quer ver um horário?', hora(4) + 60),
  fala('PACIENTE', 'Vou pensar e converso com minha esposa, depois te falo', hora(3)),
];

test('«vou pensar»: EM ESPERA + «Retomar em» daqui a 7 dias úteis da clínica (o padrão da unidade), motivo «Vai decidir»', () => {
  const p = organizar(VAI_PENSAR, { dor_tratada: 'sim', trecho_dor: 'Tenho dor na lombar. Qual o valor?', situacao: 'vai_pensar', trecho_situacao: 'Vou pensar e converso com minha esposa, depois te falo' });
  const e = etapa(p);
  assert.equal(e?.alvo, 'ESPERA');
  assert.equal(e?.motivoDaEspera, 'Vai decidir');
  assert.equal(e?.retomarEm, '2026-12-29', '22/12 + 7 dias = terça 29/12');
  assert.equal(e?.origemDaData, 'padrao');
});

test('«volto dia 4»: a data dita pelo paciente vale; data no passado ou longe demais cai no padrão; o padrão pula fim de semana', () => {
  const b: FatosBrutos = { situacao: 'volta_com_data', trecho_situacao: 'Vou pensar e converso com minha esposa, depois te falo', data_para_voltar: '2027-01-04' };
  assert.equal(etapa(organizar(VAI_PENSAR, b))?.retomarEm, '2027-01-04');
  assert.equal(etapa(organizar(VAI_PENSAR, b))?.origemDaData, 'paciente');
  assert.equal(etapa(organizar(VAI_PENSAR, { ...b, data_para_voltar: '2026-12-01' }))?.origemDaData, 'padrao');
  assert.equal(etapa(organizar(VAI_PENSAR, { ...b, data_para_voltar: '2029-01-01' }))?.origemDaData, 'padrao');
  assert.equal(diaDeRetomar('2026-12-22', 4, [1, 2, 3, 4, 5]), '2026-12-28', '26/12 é sábado → segunda 28');
  assert.equal(etapa(organizar(VAI_PENSAR, { ...b, data_para_voltar: null }, {}, { ...SALTO, diasRetomarPadrao: 3 }))?.retomarEm, '2026-12-25');
});

test('sem data combinada e `dias_retomar_padrao: null`: EM ESPERA com o motivo e SEM «Retomar em»; o plano diz isso', () => {
  const semPadrao = { ...SALTO, diasRetomarPadrao: null };
  const b: FatosBrutos = { situacao: 'vai_pensar', trecho_situacao: 'Vou pensar e converso com minha esposa, depois te falo' };
  const e = etapa(organizar(VAI_PENSAR, b, {}, semPadrao));
  assert.equal(e?.alvo, 'ESPERA');
  assert.equal(e?.motivoDaEspera, 'Vai decidir');
  assert.equal(e?.retomarEm, undefined);
  assert.equal(e?.origemDaData, 'sem_data');
  assert.match(e?.porque ?? '', /sem data combinada: não preencho «Retomar em»/);
  // já em EM ESPERA: completa o motivo se falta; com motivo não sobra nada a gravar
  const emEspera = { etapa: 'ESPERA' as const, etapaNome: 'EM ESPERA' };
  assert.equal(etapa(organizar(VAI_PENSAR, b, emEspera, semPadrao))?.soCampos, true);
  assert.equal(etapa(organizar(VAI_PENSAR, b, { ...emEspera, motivoDaEspera: 'Vai decidir' }, semPadrao)), undefined);
});

test('`dias_retomar_padrao: null` e o paciente DEU data: vale a data, respeitando `max_dias_retomar`', () => {
  const semPadrao = { ...SALTO, diasRetomarPadrao: null };
  const b: FatosBrutos = { situacao: 'volta_com_data', trecho_situacao: 'Vou pensar e converso com minha esposa, depois te falo', data_para_voltar: '2027-01-04' };
  const e = etapa(organizar(VAI_PENSAR, b, {}, semPadrao));
  assert.equal(e?.retomarEm, '2027-01-04');
  assert.equal(e?.origemDaData, 'paciente');
  const longe = etapa(organizar(VAI_PENSAR, { ...b, data_para_voltar: '2029-01-01' }, {}, semPadrao));
  assert.equal(longe?.retomarEm, undefined);
  assert.match(longe?.porque ?? '', /fora do prazo aceito/);
});

test('«vou pensar» dito ANTES e superado pelo que veio depois não vale (a frase tem de estar no fim da conversa)', () => {
  const falas = [...VAI_PENSAR, fala('SOFIA', 'Claro! Qualquer dúvida estou aqui.', hora(3) + 60), fala('PACIENTE', 'Na verdade pode marcar sim, quarta de manhã serve', hora(1)), fala('PACIENTE', 'Moro em Salto', hora(1) + 30), fala('PACIENTE', 'Pode confirmar?', hora(1) + 60)];
  const { fatos, recusas } = conferirFatos({ situacao: 'vai_pensar', trecho_situacao: 'Vou pensar e converso com minha esposa, depois te falo' }, falas);
  assert.equal(fatos.situacao, 'nenhuma');
  assert.ok(recusas.some((r) => /superada/.test(r)));
});

test('já em EM ESPERA com «Retomar em»: não mexe; sem data: só completa os campos (não troca de etapa)', () => {
  const b: FatosBrutos = { situacao: 'vai_pensar', trecho_situacao: 'Vou pensar e converso com minha esposa, depois te falo' };
  assert.equal(etapa(organizar(VAI_PENSAR, b, { etapa: 'ESPERA', etapaNome: 'EM ESPERA', retomarEmEpoch: AGORA + 86400 * 5 })), undefined);
  const semData = etapa(organizar(VAI_PENSAR, b, { etapa: 'ESPERA', etapaNome: 'EM ESPERA' }));
  assert.equal(semData?.soCampos, true);
  // quem tem «Retomar em» em outra etapa: alguém decidiu esperar
  assert.equal(etapa(organizar(VAI_PENSAR, b, { retomarEmEpoch: AGORA + 86400 * 5 })), undefined);
});

test('sem dinheiro: «vou me organizar» → EM ESPERA «Financeiro agora não»; encerrou → PERDIDO «Sem condições financeira» (Frio) depois de 24 h calado', () => {
  const volta = organizar([...VAI_PENSAR.slice(0, 4), fala('PACIENTE', 'Agora não tenho como, vou me organizar e te chamo no mês que vem', hora(3))], { situacao: 'sem_dinheiro_volta', trecho_situacao: 'Agora não tenho como, vou me organizar e te chamo no mês que vem' });
  assert.equal(etapa(volta)?.motivoDaEspera, 'Financeiro agora não');
  const encerrou = [
    fala('PACIENTE', AD, hora(34)), fala('SOFIA', 'Bom dia! Com quem eu falo?', hora(34) + 60), fala('PACIENTE', 'Tenho dor na lombar. Qual o valor?', hora(33)),
    fala('SOFIA', 'A avaliação é R$ 350, ou R$ 250 antecipado. Quer ver um horário?', hora(33) + 60),
    fala('PACIENTE', 'Não tenho condição nenhuma de pagar isso, obrigada', hora(30)), fala('SOFIA', 'Entendo, fico à disposição.', hora(30) + 60),
  ];
  const b: FatosBrutos = { situacao: 'sem_dinheiro', trecho_situacao: 'Não tenho condição nenhuma de pagar isso, obrigada' };
  const p = organizar(encerrou, b);
  assert.equal(etapa(p)?.motivoDePerda, 'Sem condições financeira');
  assert.equal(campo(p, 'qualificacao')?.depois, 'Frio');
  // no meio da conversa (calado há 2 h) NÃO fecha
  const cedo = organizar([...VAI_PENSAR.slice(0, 4), fala('PACIENTE', 'Não tenho condição nenhuma de pagar isso, obrigada', hora(2))], b);
  assert.equal(etapa(cedo), undefined);
  assert.match(cedo.pulos.map((x) => x.porque).join(' '), /espero 24 h/);
});

test('só aceita plano de saúde: Frio + PERDIDO «Plano de Saúde»', () => {
  const falas = [fala('PACIENTE', AD, hora(30)), fala('SOFIA', 'Somos particulares, não atendemos por convênio.', hora(30) + 60), fala('PACIENTE', 'Só consigo se for pelo plano de saúde então, obrigado', hora(29)), fala('SOFIA', 'Entendo!', hora(29) + 60)];
  const p = organizar(falas, { situacao: 'plano_de_saude', trecho_situacao: 'Só consigo se for pelo plano de saúde então, obrigado' });
  assert.equal(etapa(p)?.motivoDePerda, 'Plano de Saúde');
  assert.equal(p.temperatura?.temperatura, 'Frio');
});

// ── etapa: CONFERIR NA FRANQUIA ─────────────────────────────────────────────────────────────────────────────

test('diz que marcou e a franquia não tem a consulta → CONFERIR NA FRANQUIA; franquia com consulta: nada; sem conseguir conferir: nada', () => {
  const falas = [fala('PACIENTE', AD, hora(5)), fala('SOFIA', 'Bom dia!', hora(5) + 60), fala('PACIENTE', 'Pode ser quinta às 15h', hora(4)), fala('SOFIA', 'Perfeito! Ficou agendado para quinta, 24/12, às 15h.', hora(4) + 60)];
  const b: FatosBrutos = { marcou: 'sim', trecho_marcou: 'Ficou agendado para quinta, 24/12, às 15h.' };
  assert.equal(etapa(organizar(falas, b, { consultaNaFranquia: false }))?.alvo, 'CONFERIR');
  assert.equal(etapa(organizar(falas, b, { consultaNaFranquia: true })), undefined);
  const nulo = organizar(falas, b, { consultaNaFranquia: null });
  assert.equal(etapa(nulo), undefined);
  assert.ok(nulo.pulos.some((x) => /não consegui conferir a agenda/.test(x.porque)));
  // «marcou» sem frase da conversa não vale
  assert.equal(etapa(organizar(falas, { marcou: 'sim', trecho_marcou: 'consulta confirmada para sexta às 9h' }, { consultaNaFranquia: false })), undefined);
});

// ── avaliou e não fechou ────────────────────────────────────────────────────────────────────────────────────

test('avaliou e não fechou: «decidindo agora» → EM NEGOCIAÇÃO; deu data → EM ESPERA + «Retomar em»; senão nada', () => {
  const falas = [fala('PACIENTE', 'Doutor, gostei da avaliação, estou decidindo agora e já te respondo', hora(2)), fala('SOFIA', 'Combinado!', hora(2) - 60)];
  const comp = { etapa: 'COMPARECEU' as const, etapaNome: 'COMPARECEU' };
  assert.equal(etapa(organizar(falas, { situacao: 'decidindo_agora', trecho_situacao: 'gostei da avaliação, estou decidindo agora e já te respondo' }, comp))?.alvo, 'NEGOCIACAO');
  const data = etapa(organizar(falas, { situacao: 'volta_com_data', data_para_voltar: '2027-01-11', trecho_situacao: 'gostei da avaliação, estou decidindo agora e já te respondo' }, comp));
  assert.equal(data?.alvo, 'ESPERA');
  assert.equal(data?.retomarEm, '2027-01-11');
  assert.equal(etapa(organizar(falas, {}, comp)), undefined);
  // «vou pensar» SEM data na avaliação: a SDR decide
  assert.equal(etapa(organizar(falas, { situacao: 'vai_pensar', trecho_situacao: 'gostei da avaliação, estou decidindo agora e já te respondo' }, comp)), undefined);
});

test('AGENDADO e NÃO COMPARECEU nunca mudam de etapa (vêm do CRM); o campo vazio ainda é preenchido', () => {
  const falas = CONVERSA_QUENTE;
  for (const e of ['AGENDADO', 'NAO_COMPARECEU'] as const) {
    const p = organizar(falas, { ...BRUTOS_QUENTE, situacao: 'vai_pensar', trecho_situacao: 'Moro em Salto, tem horário amanhã de manhã?' }, { etapa: e, etapaNome: e });
    assert.equal(etapa(p), undefined, e);
  }
  const ag = organizar(falas, BRUTOS_QUENTE, { etapa: 'AGENDADO', etapaNome: 'AGENDADO' });
  assert.equal(campo(ag, 'qualificacao')?.depois, 'Quente', 'quem tem consulta marcada é Quente');
});

// ── dois escritores no mesmo campo ──────────────────────────────────────────────────────────────────────────

test('★ Qualificação: nunca sobrescreve outro escritor — só SOBE para Quente com os três critérios; Quente não é rebaixado sem ordem', () => {
  const morna = organizar(CONVERSA_QUENTE, BRUTOS_QUENTE, { qualificacao: 'Morno' });
  assert.equal(campo(morna, 'qualificacao')?.depois, 'Quente', 'sobe');
  const certa = organizar(CONVERSA_QUENTE, BRUTOS_QUENTE, { qualificacao: 'Quente' });
  assert.equal(campo(certa, 'qualificacao'), undefined, 'já está certa');
  const falas = [fala('PACIENTE', AD, hora(5)), fala('SOFIA', 'Oi!', hora(5) + 60), fala('PACIENTE', 'Qual o valor da consulta de vocês?', hora(4))];
  const quenteDeOutro = organizar(falas, {}, { qualificacao: 'Quente' });
  assert.equal(campo(quenteDeOutro, 'qualificacao'), undefined);
  assert.ok(quenteDeOutro.pulos.some((x) => /não rebaixo/.test(x.porque)));
  assert.equal(campo(organizar(falas, {}, { qualificacao: 'Quente' }, { ...SALTO, rebaixaQuente: true }), 'qualificacao')?.depois, 'Morno');
  // Morno de outro escritor que a regra daria Frio: respeita (só sobe)
  const frio = organizar(SO_ANUNCIO(5), {}, { qualificacao: 'Morno' });
  assert.equal(campo(frio, 'qualificacao'), undefined);
});

test('★ Qualificação: o que EU gravei posso revisar; se alguém mudou depois de mim, respeito (nada de regravação eterna)', () => {
  const minhaRevisao = organizar(CONVERSA_QUENTE.slice(0, 3), { dor_tratada: 'sim', trecho_dor: 'Tenho dor lombar há 2 anos' }, { qualificacao: 'Frio', ultimosMeus: { qualificacao: 'Frio' } });
  assert.equal(campo(minhaRevisao, 'qualificacao')?.depois, 'Morno');
  const alguemMudou = organizar(CONVERSA_QUENTE, BRUTOS_QUENTE, { qualificacao: 'Frio', ultimosMeus: { qualificacao: 'Morno' } });
  assert.equal(campo(alguemMudou, 'qualificacao'), undefined);
  assert.ok(alguemMudou.pulos.some((x) => /alguém mudou/.test(x.porque)));
});

test('campos de texto/lista: só preenche VAZIO (nunca sobrescreve a SDR)', () => {
  const p = organizar(CONVERSA_QUENTE, BRUTOS_QUENTE, { queixa: 'lombar (SDR)', regiaoDaDor: 'Lombar', cidade: 'Salto' });
  assert.equal(campo(p, 'queixa'), undefined);
  assert.equal(campo(p, 'regiao_dor'), undefined);
  assert.equal(campo(p, 'cidade'), undefined);
});

// ── pedaços ─────────────────────────────────────────────────────────────────────────────────────────────────

test('cidadeDaRegiao: a cidade INTEIRA (acento, caixa, «/SP», «moro em»); «Salto de Pirapora» e «Salto Grande» NÃO são Salto', () => {
  assert.equal(cidadeDaRegiao(SALTO.cidades, 'ITU - SP'), 'itu');
  assert.equal(cidadeDaRegiao(SALTO.cidades, 'Salto/SP'), 'salto');
  assert.equal(cidadeDaRegiao(SALTO.cidades, 'moro em Itupeva'), 'itupeva');
  assert.equal(cidadeDaRegiao(SALTO.cidades, 'Indaiatuba'), 'indaiatuba');
  assert.equal(cidadeDaRegiao(SALTO.cidades, 'Salto de Pirapora'), null);
  assert.equal(cidadeDaRegiao(SALTO.cidades, 'Salto Grande'), null);
  assert.equal(cidadeDaRegiao(SALTO.cidades, 'Itu Velho'), null);
  assert.equal(cidadeDaRegiao(['Tatuí'], 'tatui'), 'tatui');
  assert.equal(cidadeDaRegiao([], 'Salto'), null);
  assert.equal(cidadeDaRegiao(SALTO.cidades, ''), null);
});

test('quem só mandou foto de exame/arquivo NÃO é «não interagiu» (mandou algo): o cartão fica', () => {
  const falas = [fala('PACIENTE', AD, hora(40)), fala('SOFIA', 'Bom dia! Com quem eu falo?', hora(40) + 60), fala('PACIENTE', '[imagem]', hora(39)), fala('SOFIA', 'Recebi o exame, obrigada!', hora(39) + 60)];
  assert.equal(etapa(organizar(falas, {})), undefined);
  assert.equal(resumirConversa(falas).falasSubstantivas, 1);
});

test('★ Qualificação não é mexida em quem já avaliou (COMPARECEU / EM NEGOCIAÇÃO): a temperatura da conversa não se aplica', () => {
  const falas = [fala('PACIENTE', AD, hora(40)), fala('SOFIA', 'Oi!', hora(40) + 60)];
  const p = organizar(falas, {}, { etapa: 'COMPARECEU', etapaNome: 'COMPARECEU' });
  assert.equal(campo(p, 'qualificacao'), undefined);
  assert.ok(p.pulos.some((x) => /já passou da avaliação/.test(x.porque)));
});

test('classificarTemperatura: consulta marcada é Quente sem precisar repetir a intenção', () => {
  assert.equal(classificarTemperatura(SALTO, conferirFatos({}, []).fatos, { falasSubstantivas: 0 }, null, true).temperatura, 'Quente');
});

test('config SÓ PARA TESTE (sugestões + o que o JSON da unidade trocar): override, valor inválido cai na sugestão, unidade de fora não existe', () => {
  assert.deepEqual(lerConfigDaUnidade('doutor-hernia-salto', null)?.cidades, ['Salto', 'Itu', 'Indaiatuba', 'Itupeva']);
  assert.deepEqual(lerConfigDaUnidade('doutor-hernia-tatui', {})?.cidades, []);
  assert.equal(lerConfigDaUnidade('doutor-hernia-salto', null)?.diasRetomarPadrao, 7);
  assert.equal(lerConfigDaUnidade('doutor-hernia-salto', null)?.diasNaoDeuContinuidade, 3);
  assert.equal(lerConfigDaUnidade('doutor-hernia-salto', null)?.notaNoCartao, false);
  const c = lerConfigDaUnidade('doutor-hernia-tatui', { organizacao_ia: { cidades: ['Tatuí', 'Cerquilho'], dias_nao_deu_continuidade: 5, hora_varredura_final: '19:15', nota_no_cartao: true, dores_extras: ['joelho'] } });
  assert.deepEqual(c?.cidades, ['Tatuí', 'Cerquilho']);
  assert.equal(c?.diasNaoDeuContinuidade, 5);
  assert.equal(c?.horaVarreduraFinal, '19:15');
  assert.equal(c?.notaNoCartao, true);
  assert.deepEqual(c?.doresExtras, ['joelho']);
  const ruim = lerConfigDaUnidade('doutor-hernia-salto', { organizacao_ia: { cidades: 'Salto', dias_nao_deu_continuidade: -4, hora_varredura_final: '25:99', nota_no_cartao: 'sim' } });
  assert.deepEqual(ruim?.cidades, SALTO.cidades);
  assert.equal(ruim?.diasNaoDeuContinuidade, 3);
  assert.equal(ruim?.horaVarreduraFinal, null);
  assert.equal(ruim?.notaNoCartao, false);
  assert.equal(lerConfigDaUnidade('doutor-hernia-imperatriz', {}), null);
});

// ── PRODUÇÃO: nada fixo no código; sem os parâmetros confirmados da clínica a automação não roda ─────────────────

const salvo = (slug: string, extra: Record<string, unknown> = {}) => ({ organizacao_ia: { ...parametrosDe(SUGESTOES_DA_UNIDADE[slug], true), ...extra } });

test('produção: sem `organizacao_ia`, ou com parametros_confirmados falso, NÃO vale — as sugestões nunca entram sozinhas', () => {
  for (const intents of [null, {}, { organizacao_ia: {} }, salvo('doutor-hernia-salto', { parametros_confirmados: false }), salvo('doutor-hernia-salto', { parametros_confirmados: 'true' })]) {
    const r = parametrosParaProducao('doutor-hernia-salto', intents);
    assert.equal(r?.ok, false);
    assert.match(r && !r.ok ? r.motivo : '', /aguardando os parâmetros da Dra\. Luana/);
  }
  assert.equal(parametrosParaProducao('doutor-hernia-imperatriz', salvo('doutor-hernia-salto')), null, 'unidade fora da automação');
});

test('produção: confirmado + TODAS as chaves válidas vale; chave faltando ou inválida recusa e diz qual (não completa nada com sugestão)', () => {
  const ok = parametrosParaProducao('doutor-hernia-salto', salvo('doutor-hernia-salto'));
  assert.equal(ok?.ok, true);
  const semCidades = salvo('doutor-hernia-salto');
  delete (semCidades.organizacao_ia as Record<string, unknown>).cidades;
  const r1 = parametrosParaProducao('doutor-hernia-salto', semCidades);
  assert.equal(r1?.ok, false);
  assert.match(r1 && !r1.ok ? r1.motivo : '', /«cidades»/);
  const r2 = parametrosParaProducao('doutor-hernia-salto', salvo('doutor-hernia-salto', { dias_retomar_padrao: 0, sem_dinheiro_encerrou: 'talvez', hora_varredura_final: '7h' }));
  for (const k of ['dias_retomar_padrao', 'sem_dinheiro_encerrou', 'hora_varredura_final']) assert.match(r2 && !r2.ok ? r2.motivo : '', new RegExp(`«${k}»`));
  // lista vazia de cidades é um valor VÁLIDO (Tatuí enquanto ela não responde): a regra então não dá Quente a ninguém
  const tatui = parametrosParaProducao('doutor-hernia-tatui', salvo('doutor-hernia-tatui'));
  assert.equal(tatui?.ok && tatui.config.cidades.length, 0);
  // null na hora da varredura é válido (= fim da agenda + 30 min)
  assert.equal(lerParametros({ ...parametrosDe(SALTO, true), hora_varredura_final: null }).problemas.length, 0);
});

test('produção: o arquivo ops/organizacao-ia/parametros.json vale para o código, com as respostas da Dra. Luana (28/12)', async () => {
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const arq = JSON.parse(readFileSync(fileURLToPath(new URL('../../../ops/organizacao-ia/parametros.json', import.meta.url)), 'utf8')) as Record<string, Record<string, unknown>>;
  const cidades: Record<string, string[]> = {
    'doutor-hernia-salto': ['Salto', 'Indaiatuba', 'Pirapora do Bom Jesus', 'Monte Mor', 'Elias Fausto', 'Porto Feliz', 'Cabreúva'],
    'doutor-hernia-tatui': ['Tatuí', 'Araçoiaba da Serra', 'Capela do Alto'],
  };
  for (const slug of Object.keys(cidades)) {
    const r = parametrosParaProducao(slug, { organizacao_ia: arq[slug] });
    assert.ok(r?.ok, `${slug}: ${r && !r.ok ? r.motivo : ''}`);
    assert.deepEqual(r.config.cidades, cidades[slug]);
    assert.equal(r.config.diasRetomarPadrao, null);
    assert.equal(r.config.diasNaoDeuContinuidade, 3);
    assert.equal(r.config.horasNaoInteragiu, 24);
    assert.equal(r.config.notaNoCartao, true);
    assert.equal(r.config.horaVarreduraFinal, null);
    assert.equal(r.config.rebaixaQuente, false);
    assert.equal(r.config.exigeRespostaDaClinica, true);
    assert.equal(r.config.doresExtras.length, 10);
    assert.match(instrucao(r.config.doresExtras), /TAMBÉM trata: dor na coluna lombar \(lombalgia\)/);
  }
});

test('`dias_retomar_padrao: null` vale em produção; chave ausente continua sendo recusada', () => {
  const r = parametrosParaProducao('doutor-hernia-salto', salvo('doutor-hernia-salto', { dias_retomar_padrao: null }));
  assert.equal(r?.ok && r.config.diasRetomarPadrao, null);
  const sem = salvo('doutor-hernia-salto');
  delete (sem.organizacao_ia as Record<string, unknown>).dias_retomar_padrao;
  const r2 = parametrosParaProducao('doutor-hernia-salto', sem);
  assert.match(r2 && !r2.ok ? r2.motivo : '', /«dias_retomar_padrao»/);
});

test('as regras de dinheiro, plano e os nomes dos motivos vêm da config: «nada» não mexe; outro nome de motivo é usado', () => {
  const encerrou = [
    fala('PACIENTE', AD, hora(34)), fala('SOFIA', 'Bom dia! Com quem eu falo?', hora(34) + 60), fala('PACIENTE', 'Tenho dor na lombar. Qual o valor?', hora(33)),
    fala('SOFIA', 'A avaliação é R$ 350. Quer ver um horário?', hora(33) + 60), fala('PACIENTE', 'Não tenho condição nenhuma de pagar isso, obrigada', hora(30)), fala('SOFIA', 'Entendo.', hora(30) + 60),
  ];
  const b: FatosBrutos = { situacao: 'sem_dinheiro', trecho_situacao: 'Não tenho condição nenhuma de pagar isso, obrigada' };
  assert.equal(etapa(organizar(encerrou, b, {}, { ...SALTO, regraDinheiro: { voltando: 'espera', encerrou: 'nada' } })), undefined);
  assert.equal(etapa(organizar(encerrou, b, {}, { ...SALTO, motivos: { ...SALTO.motivos, semCondicoes: 'Sem condições financeiras' } }))?.motivoDePerda, 'Sem condições financeiras');
  const plano = [fala('PACIENTE', AD, hora(30)), fala('SOFIA', 'Somos particulares.', hora(30) + 60), fala('PACIENTE', 'Só consigo se for pelo plano de saúde então, obrigado', hora(29)), fala('SOFIA', 'Entendo!', hora(29) + 60)];
  const bp: FatosBrutos = { situacao: 'plano_de_saude', trecho_situacao: 'Só consigo se for pelo plano de saúde então, obrigado' };
  assert.equal(etapa(organizar(plano, bp, {}, { ...SALTO, regraPlano: 'nada' })), undefined);
  assert.equal(etapa(organizar(plano, bp))?.motivoDePerda, 'Plano de Saúde');
  const volta = [...encerrou.slice(0, 4), fala('PACIENTE', 'Agora não tenho como, vou me organizar e te chamo no mês que vem', hora(3))];
  const bv: FatosBrutos = { situacao: 'sem_dinheiro_volta', trecho_situacao: 'Agora não tenho como, vou me organizar e te chamo no mês que vem' };
  assert.equal(etapa(organizar(volta, bv, {}, { ...SALTO, regraDinheiro: { voltando: 'nada', encerrou: 'perdido' } })), undefined);
  assert.equal(etapa(organizar(volta, bv, {}, { ...SALTO, motivosDaEspera: { vaiDecidir: 'Vai decidir', financeiro: 'Sem dinheiro agora' } }))?.motivoDaEspera, 'Sem dinheiro agora');
});

test('fala curta COM conteúdo que contém a frase do anúncio é fala («queria informações sobre dor lombar, moro em Salto»); o anúncio puro continua não sendo', () => {
  const texto = 'Oi, queria informações sobre dor lombar com formigamento, moro em Salto';
  assert.equal(resumirConversa([fala('PACIENTE', texto, hora(3))]).falasSubstantivas, 1);
  assert.equal(resumirConversa([fala('PACIENTE', AD, hora(3))]).falasSubstantivas, 0);
  assert.equal(resumirConversa([fala('PACIENTE', 'Olá! Tenho interesse e queria mais informações, por favor. Bom dia', hora(3))]).falasSubstantivas, 0);
  assert.equal(resumirConversa([fala('PACIENTE', 'Olá, estava navegando e gostaria de mais informações sobre tratamento', hora(3))]).falasSubstantivas, 0);
});

test('a conversa diz que marcou e a franquia CONFIRMA a consulta: nem EM ESPERA nem PERDIDO (o cartão é do CRM)', () => {
  const t = 'Ficou agendado para quinta, 24/12, às 15h.';
  const falas = [fala('PACIENTE', AD, hora(100)), fala('SOFIA', 'Bom dia!', hora(100) + 60), fala('PACIENTE', 'Pode ser quinta 15h por favor', hora(99)), fala('SOFIA', t, hora(99) + 60)];
  const p = organizar(falas, { marcou: 'sim', trecho_marcou: t }, { consultaNaFranquia: true, qualificacao: 'Morno' });
  assert.equal(etapa(p), undefined);
  assert.ok(p.pulos.some((x) => /franquia tem a consulta marcada/.test(x.porque)));
});

// ── achados do /code-review ─────────────────────────────────────────────────────────────────────────────────

test('resposta curta é interação: «Lombar» e «Itu» não viram «Não interagiu»; só o cumprimento e o anúncio continuam sendo nada', () => {
  for (const curta of ['Lombar', 'Itu', 'Valor?', 'Tenho interesse. Moro em Itu']) {
    const p = organizar([...SO_ANUNCIO(30), fala('PACIENTE', curta, hora(29)), fala('SOFIA', 'Entendi!', hora(29) + 60)], {});
    assert.equal(etapa(p), undefined, curta);
  }
  for (const nada of ['Oi', 'Bom dia', 'ok', 'Olá, tudo bem?']) {
    const p = organizar([...SO_ANUNCIO(30), fala('PACIENTE', nada, hora(29)), fala('SOFIA', 'Entendi!', hora(29) + 60)], {});
    assert.equal(etapa(p)?.motivoDePerda, 'Não interagiu', nada);
  }
});

test('a cidade só vale com a frase que a cita (ou a resposta que É a cidade): «a clínica é em Salto?» sem trecho não vira Quente', () => {
  const frase = 'Tenho dor lombar e quero agendar. A clínica é em Salto? Tem horário?';
  const b: FatosBrutos = { cidade: 'Salto', dor_tratada: 'sim', trecho_dor: frase, quer_avaliar: 'sim', trecho_intencao: frase };
  assert.equal(organizar([fala('PACIENTE', frase, hora(2))], b).temperatura?.temperatura, 'Morno');
  const curta = [fala('PACIENTE', frase, hora(2)), fala('SOFIA', 'Em que cidade mora?', hora(2) + 60), fala('PACIENTE', 'Itu', hora(1))];
  assert.equal(organizar(curta, { ...b, cidade: 'Itu', trecho_cidade: 'Itu' }).temperatura?.temperatura, 'Quente');
});

test('«Salto de manhã» não é outra cidade', () => {
  const frase = 'Tenho dor lombar, quero agendar. Moro aqui em Salto de manhã estou livre';
  const b: FatosBrutos = { cidade: 'Salto', trecho_cidade: frase, dor_tratada: 'sim', trecho_dor: frase, quer_avaliar: 'sim', trecho_intencao: frase };
  assert.equal(organizar([fala('PACIENTE', frase, hora(2))], b).temperatura?.temperatura, 'Quente');
});

test('quem avaliou e já tem «Retomar em» posto por alguém: não sobrescrevo a data', () => {
  const falas = [fala('PACIENTE', 'Vou ver e volto a falar dia 05/01', hora(3))];
  const p = organizar(falas, { situacao: 'volta_com_data', data_para_voltar: '2027-01-05', trecho_situacao: 'volto a falar dia 05/01' }, { etapa: 'COMPARECEU', etapaNome: 'COMPARECEU', retomarEmEpoch: AGORA + 86_400 });
  assert.equal(etapa(p), undefined);
});

// ── o relógio do «Não interagiu» é o do paciente (2ª revisão do sênior) ─────────────────────────────────────

const MODELO_DA_CLINICA = fala('EQUIPE', 'Olá! A Clínica Doutor Hérnia de Salto está com avaliação especial este mês. Quer saber mais?', hora(48));

test('a clínica falou primeiro (modelo há 2 dias) e o paciente respondeu há 40 min: nada de Frio nem de PERDIDO', () => {
  const p = organizar([MODELO_DA_CLINICA, fala('PACIENTE', 'Oi, tenho interesse', min(40)), fala('SOFIA', 'Olá! Me chamo Sofia. Com quem eu falo?', min(39))], {});
  assert.deepEqual(p.mudancas, []);
});

test('contato que volta: o anúncio foi há dias, mas o paciente escreveu há 40 min: o prazo recomeça', () => {
  const p = organizar([fala('PACIENTE', AD, hora(24 * 20)), MODELO_DA_CLINICA, fala('PACIENTE', 'Oi', min(40)), fala('SOFIA', 'Olá! Tudo bem?', min(39))], {});
  assert.deepEqual(p.mudancas, []);
});

test('paciente que nunca escreveu (só a clínica falou): mesmo depois do prazo, nada de Frio, PERDIDO nem NO_FOLLOW_UP', () => {
  for (const em of [hora(20), hora(48), hora(24 * 30)]) assert.deepEqual(organizar([{ ...MODELO_DA_CLINICA, em }], {}).mudancas, []);
  assert.deepEqual(organizar([], {}).mudancas, []);
});

test('controle: veio do anúncio há 40 min: sem mudança', () => {
  assert.deepEqual(organizar([fala('PACIENTE', AD, min(40)), fala('SOFIA', 'Olá! Com quem eu falo?', min(39))], {}).mudancas, []);
});

test('COMPARECEU: motivo que sobrou de uma espera anterior não segura a data nova; se o diário viu o cartão em EM ESPERA depois da fala, segura', () => {
  const b: FatosBrutos = { situacao: 'volta_com_data', trecho_situacao: 'Vou pensar e converso com minha esposa, depois te falo', data_para_voltar: '2027-01-04' };
  const compareceu = { etapa: 'COMPARECEU' as const, etapaNome: 'COMPARECEU', motivoDaEspera: 'Vai decidir' };
  assert.equal(etapa(organizar(VAI_PENSAR, b, compareceu))?.alvo, 'ESPERA');
  assert.equal(etapa(organizar(VAI_PENSAR, b, { ...compareceu, vistoNaEsperaEm: AGORA })), undefined);
});
