/**
 * A regra da Suzanne com trava (18/12/2026): valor da consulta depois da dor. A decisão é pura; aqui se prende cada ramo dela.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avaliarValorDaConsulta, dorNoCartao, instrucaoRefazerComOValor, precoDepoisDaDorEstado, respostaTemOValor, tituloDoPasso, UNIDADES_DA_REGRA_DE_PRECO } from './preco-depois-da-dor.js';
import type { Fala } from './repeticao.js';

const P = (texto: string): Fala => ({ papel: 'paciente', texto });
const IA = (texto: string): Fala => ({ papel: 'ia', texto });

const SEM_VALOR = 'Só me conta antes: há quanto tempo você sente essa dor?';
const COM_VALOR = 'A consulta com o nosso especialista é R$ 350 no dia, ou R$ 250 pagando antes no Pix. Tenho amanhã às 9h ou às 10h30, qual fica melhor?';

// ── de cara: NÃO dispara ──────────────────────────────────────────────────────────────────────

test('de cara: pediu o valor e ainda não contou a dor → a Sofia segura (não dispara)', () => {
  const v = avaliarValorDaConsulta({ falas: [P('Oi, qual o valor da consulta?')], resposta: 'Oi! Me conta um pouquinho o que você sente: onde dói?' });
  assert.equal(v.dispara, false);
  assert.equal(v.semTrava, 'de-cara');
});

test('de cara, em rajada: «tratamento de hérnia» + «quanto custa a consulta?» na MESMA rajada é o primeiro contato (caso agrupadas-preco)', () => {
  const v = avaliarValorDaConsulta({ falas: [P('Boa tarde\nqueria saber sobre o tratamento de hérnia\nquanto custa a consulta?')], resposta: SEM_VALOR });
  assert.equal(v.dispara, false);
  assert.equal(v.semTrava, 'de-cara');
});

test('de cara: a Sofia só cumprimentou e o paciente pergunta o valor logo depois (nenhuma queixa dita)', () => {
  const v = avaliarValorDaConsulta({ falas: [P('Oi'), IA('Olá! Como posso te ajudar?'), P('Quanto é a consulta?')], resposta: 'Claro! Me conta o que você sente?' });
  assert.equal(v.dispara, false);
  assert.equal(v.semTrava, 'de-cara');
});

test('sem pedido de valor nesta rajada: nada a cobrar', () => {
  const v = avaliarValorDaConsulta({ falas: [P('Tenho dor na lombar há 2 anos')], resposta: SEM_VALOR });
  assert.equal(v.dispara, false);
  assert.equal(v.semTrava, 'sem-pedido');
});

// ── contou a dor: dispara ─────────────────────────────────────────────────────────────────────

test('caso dor-depois-preco: contou a hérnia e depois «Quanto é a consulta?» sem valor na resposta → dispara', () => {
  const v = avaliarValorDaConsulta({
    falas: [P('Olá, tenho hérnia de disco na lombar, dói muito para andar'), IA('Sinto muito! Há quanto tempo você sente isso?'), P('Quanto é a consulta?')],
    resposta: SEM_VALOR,
  });
  assert.equal(v.dispara, true);
  assert.equal(v.motivo, 'contou-a-dor');
  assert.equal(v.dorVia, 'conversa');
});

test('o CARTÃO conta como dor (dado estruturado), mesmo que a fala anterior não diga nada clínico', () => {
  const v = avaliarValorDaConsulta({
    falas: [P('Oi'), IA('Olá! Como posso te ajudar?'), P('Quanto custa a consulta?')],
    fatos: { queixa: 'dor lombar há 2 anos' },
    resposta: SEM_VALOR,
  });
  assert.equal(v.dispara, true);
  assert.equal(v.motivo, 'contou-a-dor');
  assert.equal(v.dorVia, 'cartao');
});

test('o cartão aceita os apelidos da queixa (dor, localizacao_dor, queixa_principal) e o tempo da dor', () => {
  for (const chave of ['queixa', 'dor', 'localizacao_dor', 'queixa_principal', 'tempo_dor', 'tempo_de_dor']) {
    assert.equal(dorNoCartao({ [chave]: 'lombar' }), true, chave);
  }
});

test('cartão vazio, «não informado» ou sem a chave não é dor', () => {
  assert.equal(dorNoCartao(null), false);
  assert.equal(dorNoCartao({}), false);
  assert.equal(dorNoCartao({ queixa: '' }), false);
  assert.equal(dorNoCartao({ queixa: 'não informado' }), false);
  assert.equal(dorNoCartao({ queixa: '—' }), false);
  assert.equal(dorNoCartao({ cidade: 'Imperatriz', nome: 'Maria' }), false);
});

// ── 2ª vez e recusa: dispara mesmo sem dor ────────────────────────────────────────────────────

test('2ª vez: perguntou o valor, a Sofia perguntou da dor, ele pergunta de novo → dispara sem precisar de dor', () => {
  const v = avaliarValorDaConsulta({
    falas: [P('Qual o valor da consulta?'), IA('Me conta um pouquinho o que você sente?'), P('E o valor?')],
    resposta: SEM_VALOR,
  });
  assert.equal(v.dispara, true);
  assert.equal(v.motivo, 'perguntou_de_novo');
});

test('recusou contar: «só quero saber o valor» ou «não quero contar» → dispara', () => {
  const a = avaliarValorDaConsulta({ falas: [P('Qual o valor da consulta?'), IA('Me conta o que você sente?'), P('Só quero saber o valor, por favor')], resposta: SEM_VALOR });
  assert.equal(a.dispara, true);
  const b = avaliarValorDaConsulta({ falas: [P('Qual o valor da consulta? Não quero contar nada agora')], resposta: SEM_VALOR });
  assert.equal(b.dispara, true);
  assert.equal(b.motivo, 'pediu_so_o_valor');
});

// ── tratamento: nunca ─────────────────────────────────────────────────────────────────────────

test('valor do TRATAMENTO/sessões não dispara, mesmo depois de contar a dor', () => {
  const v = avaliarValorDaConsulta({
    falas: [P('Tenho hérnia de disco na lombar'), IA('Sinto muito! Há quanto tempo?'), P('Quanto custa o tratamento?')],
    resposta: SEM_VALOR,
  });
  assert.equal(v.dispara, false);
  assert.equal(v.semTrava, 'tratamento');
});

test('«quanto custam as sessões?» também fica de fora', () => {
  const v = avaliarValorDaConsulta({
    falas: [P('Tenho dor na cervical'), IA('Entendi! Há quanto tempo?'), P('Quanto custam as sessões?')],
    resposta: SEM_VALOR,
  });
  assert.equal(v.dispara, false);
});

// ── a resposta já tem o valor ─────────────────────────────────────────────────────────────────

test('a resposta já traz o valor → não dispara', () => {
  const v = avaliarValorDaConsulta({
    falas: [P('Tenho hérnia de disco na lombar'), IA('Há quanto tempo?'), P('Quanto é a consulta?')],
    resposta: COM_VALOR,
  });
  assert.equal(v.dispara, false);
  assert.equal(v.semTrava, 'ja-tem-valor');
});

test('respostaTemOValor: «R$ 350», «R$350,00», «350 reais»; sem número não conta', () => {
  assert.equal(respostaTemOValor('É R$ 350 no dia'), true);
  assert.equal(respostaTemOValor('É R$350,00'), true);
  assert.equal(respostaTemOValor('Sai por 350 reais'), true);
  assert.equal(respostaTemOValor('O valor a gente passa na consulta'), false);
  assert.equal(respostaTemOValor(''), false);
});

test('resposta vazia: nada a conferir', () => {
  assert.equal(avaliarValorDaConsulta({ falas: [P('Quanto é a consulta?')], resposta: '   ' }).semTrava, 'sem-resposta');
});

// ── a instrução e o rastro ────────────────────────────────────────────────────────────────────

test('a instrução manda dizer o valor da unidade, só o da consulta, com 2 horários reais e UMA pergunta', () => {
  const i = instrucaoRefazerComOValor({ motivo: 'contou-a-dor', frase: 'R$ 350 no dia, ou R$ 250 pagando antes no Pix' });
  assert.match(i, /R\$ 350 no dia, ou R\$ 250 pagando antes no Pix/);
  assert.match(i, /consultar_horarios/);
  assert.match(i, /nunca o do tratamento/);
  assert.match(i, /UMA pergunta/);
  assert.match(i, /não é fala do paciente/);
});

test('sem a frase das fontes, a instrução não inventa número: manda usar o que está nas fontes', () => {
  const i = instrucaoRefazerComOValor({ motivo: 'perguntou_de_novo', frase: null });
  assert.doesNotMatch(i, /R\$/);
  assert.match(i, /nas suas fontes/);
});

test('o CRM leva a resposta reprovada DENTRO da instrução (o laço a tira do histórico)', () => {
  const i = instrucaoRefazerComOValor({ motivo: 'contou-a-dor', frase: null, resposta: 'Me conta antes, há quanto tempo?' });
  assert.match(i, /SUA RESPOSTA:/);
  assert.match(i, /Me conta antes, há quanto tempo\?/);
});

test('o título do passo no rastro é estável (é por ele que se conta) e cada resultado é distinto', () => {
  const resultados = ['seco', 'refeita', 'refeita-sem-valor', 'refeita-com-ferramenta', 'falhou', 'sem-voltas', 'plano-b'] as const;
  const titulos = resultados.map((resultado) => tituloDoPasso({ motivo: 'contou-a-dor', resultado }));
  assert.equal(new Set(titulos).size, resultados.length);
  for (const t of titulos) assert.match(t, /^💲 Valor da consulta depois da dor/);
});

// ── a chave e a lista de unidades ─────────────────────────────────────────────────────────────

test('a lista é a das 9 da Suzanne + as gêmeas -resgate; Salto, Tatuí e as outras clínicas FICAM FORA', () => {
  for (const base of ['acailandia', 'araguaina', 'balsas', 'canaa', 'imperatriz', 'maraba', 'parauapebas', 'porto', 'rioverde']) {
    assert.ok(UNIDADES_DA_REGRA_DE_PRECO.includes(`doutor-hernia-${base}`), base);
  }
  assert.ok(UNIDADES_DA_REGRA_DE_PRECO.includes('parauapebas-resgate'));
  for (const fora of ['doutor-hernia-salto', 'doutor-hernia-tatui', 'salto-resgate', 'tatui-resgate', 'doutor-hernia-caxias', 'doutor-hernia-serra', 'imperatriz-financeiro', 'imperatriz-tratamento']) {
    assert.ok(!UNIDADES_DA_REGRA_DE_PRECO.includes(fora), fora);
  }
});

test('chave: desligada por padrão; ligada só nas unidades da lista; Salto/Tatuí nunca, nem com «*»', () => {
  assert.equal(precoDepoisDaDorEstado('doutor-hernia-parauapebas', {}), 'desligado');
  assert.equal(precoDepoisDaDorEstado('doutor-hernia-parauapebas', { PRECO_DEPOIS_DA_DOR_SLUGS: 'doutor-hernia-parauapebas' }), 'ligado');
  assert.equal(precoDepoisDaDorEstado('doutor-hernia-salto', { PRECO_DEPOIS_DA_DOR_SLUGS: '*' }), 'desligado');
  assert.equal(precoDepoisDaDorEstado('doutor-hernia-tatui', { PRECO_DEPOIS_DA_DOR_SLUGS: 'doutor-hernia-tatui' }), 'desligado');
  assert.equal(precoDepoisDaDorEstado(null, { PRECO_DEPOIS_DA_DOR_SLUGS: '*' }), 'desligado');
});
