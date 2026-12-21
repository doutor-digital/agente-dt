/**
 * A regra da Suzanne com trava (18/12/2026): valor da consulta depois da dor. A decisão é pura; aqui se prende cada ramo dela.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anteporOValor, avaliarValorDaConsulta, relatoForte, deveGarantirDepoisDoGuardrail, dorNoCartao, guardrailVenceOValor, relatouSintoma, instrucaoRefazerComOValor, precoDepoisDaDorEstado, refeitaSemHorarioInventado, respostaTemOValor, tituloDoPasso, UNIDADES_DA_REGRA_DE_PRECO, valorDoPlanoDaUnidade, valoresCitados, valoresComOPlano } from './preco-depois-da-dor.js';
import { FALLBACK_PRECO } from './guardrail.js';
import { valoresDaConsulta } from './prompt-composer.js';
import type { Fala } from './repeticao.js';
import type { Unit } from '@prisma/client';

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
    falas: [P('Oi, bom dia'), IA('Bom dia! Como posso te ajudar?'), P('Olá, tenho hérnia de disco na lombar, dói muito para andar'), IA('Sinto muito! Há quanto tempo você sente isso?'), P('Quanto é a consulta?')],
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
    falas: [P('Oi, bom dia'), IA('Bom dia! Como posso te ajudar?'), P('Tenho hérnia de disco na lombar'), IA('Sinto muito! Há quanto tempo?'), P('Quanto custa o tratamento?')],
    resposta: SEM_VALOR,
  });
  assert.equal(v.dispara, false);
  assert.equal(v.semTrava, 'tratamento');
});

test('«quanto custam as sessões?» também fica de fora', () => {
  const v = avaliarValorDaConsulta({
    falas: [P('Oi, bom dia'), IA('Bom dia! Como posso te ajudar?'), P('Tenho dor na cervical'), IA('Entendi! Há quanto tempo?'), P('Quanto custam as sessões?')],
    resposta: SEM_VALOR,
  });
  assert.equal(v.dispara, false);
});

// ── a resposta já tem o valor ─────────────────────────────────────────────────────────────────

test('a resposta já traz o valor → não dispara', () => {
  const v = avaliarValorDaConsulta({
    falas: [P('Oi, bom dia'), IA('Bom dia! Como posso te ajudar?'), P('Tenho hérnia de disco na lombar'), IA('Há quanto tempo?'), P('Quanto é a consulta?')],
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
  const resultados = ['seco', 'refeita', 'refeita-sem-valor', 'refeita-com-ferramenta', 'falhou', 'sem-voltas', 'plano-b', 'mudou-o-turno', 'valor-pelo-codigo'] as const;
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

// ── achados da revisão (18/12) ────────────────────────────────────────────────────────────────

test('o cartão «na lombar» é queixa (a palavra «na» não é «N/A»); «N/A» e vazio não são', () => {
  assert.equal(dorNoCartao({ queixa: 'na lombar há 2 anos' }), true);
  assert.equal(dorNoCartao({ queixa: 'na coluna' }), true);
  assert.equal(dorNoCartao({ queixa: 'N/A' }), false);
  assert.equal(dorNoCartao({ queixa: 'n/a.' }), false);
  assert.equal(dorNoCartao({ queixa: 'Nada' }), false);
});

test('valor de OUTRO serviço (cirurgia, ressonância, plano) não é pedido do valor da consulta', () => {
  for (const pergunta of ['E quanto custa a cirurgia?', 'Qual o valor da ressonância?', 'Quanto custa a infiltração?', 'Qual o valor do plano?']) {
    const v = avaliarValorDaConsulta({ falas: [P('Oi, bom dia'), IA('Bom dia! Como posso te ajudar?'), P('Tenho hérnia de disco na lombar'), IA('Sinto muito! Há quanto tempo?'), P(pergunta)], resposta: SEM_VALOR });
    assert.equal(v.dispara, false, pergunta);
  }
});

test('quem perguntou antes o valor do TRATAMENTO e agora pergunta «e a consulta?» está na 1ª vez (sem dor = segura)', () => {
  const v = avaliarValorDaConsulta({
    falas: [P('Quanto custa o tratamento?'), IA('O valor do tratamento é definido na consulta, depois que o especialista examina.'), P('E a consulta, quanto é?')],
    resposta: SEM_VALOR,
  });
  assert.equal(v.dispara, false);
  assert.equal(v.semTrava, 'de-cara');
});

test('duas perguntas de valor da consulta na MESMA rajada já são insistência', () => {
  const v = avaliarValorDaConsulta({ falas: [P('Qual o valor da consulta?\nPode me dizer o valor?')], resposta: SEM_VALOR });
  assert.equal(v.dispara, true);
  assert.equal(v.motivo, 'perguntou_de_novo');
});

test('valoresCitados: R$ 350, R$ 1.200,50, 250 reais', () => {
  assert.deepEqual(valoresCitados('É R$ 350 no dia, ou R$ 250 antes; o sinal é de R$ 50,00. Já 1.200 reais é outra coisa.'), [350, 250, 50, 1200]);
});

test('com os valores da unidade: só o sinal (R$ 50) ou o valor de OUTRA coisa não é o valor da consulta; o da unidade (ou o da oferta) é', () => {
  const valores = [350, 250];
  assert.equal(respostaTemOValor('O sinal é de R$ 50 agora por Pix.', valores), false);
  assert.equal(respostaTemOValor('O tratamento costuma ficar a partir de R$ 2.000.', valores), false);
  assert.equal(respostaTemOValor('A consulta é R$ 350 no dia ou R$ 250 antes.', valores), true);
  assert.equal(respostaTemOValor('A consulta com a oferta fica R$ 200.', [...valores, 200]), true);
  // sem os valores da unidade (fontes sem os dois valores claros) qualquer «R$ N» vale
  assert.equal(respostaTemOValor('Fica R$ 200.', []), true);
  assert.equal(respostaTemOValor('Fica R$ 200.'), true);
});

test('a decisão usa os valores da unidade: resposta só com o sinal continua «sem o valor» e dispara', () => {
  const falas = [P('Oi, bom dia'), IA('Bom dia! Como posso te ajudar?'), P('Tenho hérnia de disco na lombar'), IA('Sinto muito! Há quanto tempo?'), P('Quanto é a consulta?')];
  assert.equal(avaliarValorDaConsulta({ falas, resposta: 'O sinal para garantir a vaga é R$ 50. Me conta há quanto tempo?', valores: [350, 250] }).dispara, true);
  assert.equal(avaliarValorDaConsulta({ falas, resposta: 'O sinal para garantir a vaga é R$ 50. Me conta há quanto tempo?' }).dispara, false, 'sem os valores da unidade qualquer R$ vale');
});

// ── PLANO (Canaã, 21/12): o valor de quem tem plano conta como valor da consulta, só em conversa de plano e só o da ficha da unidade ──────
const FICHA_CANAA = [
  '| "Tenho convênio" / "tenho plano" | "Não atendemos pelo plano, mas pra quem tem plano de saúde a consulta fica R$ 200." + 2 horários |',
  'Convênio/plano de saúde → "não atendemos pelo plano, mas pra quem tem plano de saúde a consulta fica R$ 200". Quem NÃO disse que tem plano: "a consulta é R$ 350 no dia, ou R$ 250 garantindo com sinal de R$ 50" (nunca ofereça R$ 200 a quem não falou de plano; o «R$ 200 no dia» depois do sinal de R$ 50 é outra coisa)',
].join('\n');
const VALORES_CANAA = [350, 250];

test('PLANO: o valor de plano sai da ficha da unidade (Canaã → 200); sem valor de plano, ou com dois, é null', () => {
  assert.equal(valorDoPlanoDaUnidade([FICHA_CANAA], 250), 200);
  assert.equal(valorDoPlanoDaUnidade(['A consulta é R$ 350 no dia, ou R$ 250 garantindo com sinal de R$ 50.'], 250), null, 'unidade sem plano na ficha');
  assert.equal(valorDoPlanoDaUnidade(['Com plano de saúde: R$ 200. Com carteirinha da Unimed: R$ 150.'], 250), null, 'dois valores = tabela, fica de fora');
  assert.equal(valorDoPlanoDaUnidade(['O plano de tratamento sai R$ 200 por sessão.'], 250), null, '«plano de tratamento» não é convênio');
  assert.equal(valorDoPlanoDaUnidade([FICHA_CANAA], null), null, 'sem antecipado claro, nada');
});

const CONVERSA_PLANO = [P('Oi, tenho Unimed. Vocês atendem?'), IA('Oi! Me conta um pouquinho o que você sente?'), P('Tenho hérnia de disco na lombar, dói muito'), IA('Sinto muito! Há quanto tempo?'), P('Quanto fica a consulta?')];

test('PLANO (caso plano-direto da simulação): «tenho Unimed» na 1ª fala, contou a dor e pergunta o valor → «Como você tem Unimed, fica R$ 200» não dispara', () => {
  const valores = valoresComOPlano(VALORES_CANAA, valorDoPlanoDaUnidade([FICHA_CANAA], 250), CONVERSA_PLANO);
  assert.deepEqual(valores, [350, 250, 200]);
  const v = avaliarValorDaConsulta({ falas: CONVERSA_PLANO, resposta: 'Como você tem Unimed, a consulta fica R$ 200. Tenho amanhã às 9h ou às 10h30, qual fica melhor?', valores });
  assert.equal(v.dispara, false);
  assert.equal(v.semTrava, 'ja-tem-valor');
});

test('PLANO: a Sofia já disse o valor de plano antes → a nova pergunta não dispara', () => {
  const falas = [P('Tenho hérnia na cervical'), IA('Sinto muito! Você tem plano de saúde?'), P('tenho sim, Hapvida'), IA('Não atendemos pelo plano, mas pra quem tem plano de saúde a consulta fica R$ 200.'), P('e quanto é a consulta mesmo?')];
  const valores = valoresComOPlano(VALORES_CANAA, 200, falas);
  assert.equal(avaliarValorDaConsulta({ falas, resposta: 'Posso te encaixar amanhã às 9h?', valores }).dispara, false);
});

test('PLANO: na conversa de plano, só o sinal («o sinal da consulta é R$ 50») continua sem o valor → dispara', () => {
  const valores = valoresComOPlano(VALORES_CANAA, 200, CONVERSA_PLANO);
  assert.equal(avaliarValorDaConsulta({ falas: CONVERSA_PLANO, resposta: 'Para garantir a consulta, o sinal é R$ 50. Há quanto tempo dói?', valores }).dispara, true);
});

test('SEM PLANO: «R$ 200» (fora dos valores da unidade) continua disparando; «plano de tratamento» e «Bradesco» banco não fazem a conversa virar de plano', () => {
  const falas = [P('Oi, bom dia'), IA('Bom dia! Como posso te ajudar?'), P('Tenho hérnia de disco na lombar'), IA('Sinto muito! Há quanto tempo?'), P('Quanto é a consulta?')];
  assert.deepEqual(valoresComOPlano(VALORES_CANAA, 200, falas), VALORES_CANAA);
  assert.equal(avaliarValorDaConsulta({ falas, resposta: 'A consulta fica R$ 200. Tenho amanhã às 9h.', valores: valoresComOPlano(VALORES_CANAA, 200, falas) }).dispara, true);
  const tratamento = [P('Tenho hérnia de disco na lombar'), IA('Na consulta o especialista monta o seu plano de tratamento.'), P('pago no cartão do Bradesco. Quanto é a consulta?')];
  assert.deepEqual(valoresComOPlano(VALORES_CANAA, 200, tratamento), VALORES_CANAA);
});

test('PLANO em unidade SEM valor de plano na ficha: nada muda (um «com plano fica R$ 200» inventado continua disparando)', () => {
  const valores = valoresComOPlano(VALORES_CANAA, null, CONVERSA_PLANO);
  assert.deepEqual(valores, VALORES_CANAA);
  assert.equal(avaliarValorDaConsulta({ falas: CONVERSA_PLANO, resposta: 'Com plano a consulta fica R$ 200.', valores }).dispara, true);
});

test('a refeita só oferece horário com a agenda consultada NESTE turno e sem horário que já passou', () => {
  const AGORA = '2026-12-09T10:00'; // quarta-feira
  assert.equal(refeitaSemHorarioInventado('A consulta é R$ 350. Quer que eu veja os horários?', AGORA, false), true, 'sem horário nenhum: ok');
  assert.equal(refeitaSemHorarioInventado('A consulta é R$ 350. Tenho amanhã às 9h ou às 10h30, qual fica melhor?', AGORA, false), false, 'horário sem agenda consultada');
  assert.equal(refeitaSemHorarioInventado('A consulta é R$ 350. Tenho amanhã às 9h ou às 10h30, qual fica melhor?', AGORA, true), true, 'com a agenda consultada');
  assert.equal(refeitaSemHorarioInventado('A consulta é R$ 350. Tenho hoje às 8h ou amanhã às 9h, qual fica melhor?', AGORA, true), false, 'horário que já passou');
  assert.equal(refeitaSemHorarioInventado('A consulta é R$ 350. Prefere manhã ou tarde?', AGORA, true), false, '«manhã ou tarde?» no lugar de horários');
});

// ── 2ª rodada de revisão (18/12) ──────────────────────────────────────────────────────────────

const COM_PRECO_DA_SOFIA = 'Entendi! A consulta com o nosso especialista é R$ 350 no dia, ou R$ 250 pagando antes no Pix. Quer que eu veja os horários?';

test('«e a cirurgia, quanto custa?» depois de a 1ª pergunta da consulta ser segurada NÃO é insistência no valor da consulta', () => {
  const v = avaliarValorDaConsulta({ falas: [P('Qual o valor da consulta?'), IA('Me conta o que você sente?'), P('E a cirurgia, quanto custa?')], resposta: SEM_VALOR });
  assert.equal(v.dispara, false);
  assert.equal(v.semTrava, 'sem-pedido');
});

test('o valor do SINAL / da parcela / da taxa não é o valor da consulta', () => {
  for (const pergunta of ['Qual o valor do sinal?', 'Quanto é a parcela?', 'Quanto fica o desconto no Pix?', 'Qual a taxa?']) {
    const v = avaliarValorDaConsulta({ falas: [P('Oi, bom dia'), IA('Bom dia! Como posso te ajudar?'), P('Tenho hérnia de disco na lombar'), IA('Sinto muito! Há quanto tempo?'), P(pergunta)], resposta: SEM_VALOR });
    assert.equal(v.dispara, false, pergunta);
  }
});

test('a Sofia JÁ disse o valor da consulta: a pergunta de agora é outra e a trava não cobra o valor de novo', () => {
  const v = avaliarValorDaConsulta({
    falas: [P('Oi, bom dia'), IA('Bom dia! Como posso te ajudar?'), P('Tenho hérnia de disco na lombar'), IA(COM_PRECO_DA_SOFIA), P('Ok, e quanto fica no Pix mesmo?')],
    resposta: 'No Pix você garante o horário. Me passa seu nome completo?',
    valores: [350, 250],
  });
  assert.equal(v.dispara, false);
  assert.equal(v.semTrava, 'ja-tem-valor');
});

test('«eu já perguntei o valor» (cobra a resposta, sem repetir a palavra) ainda dispara quando a Sofia nunca disse o valor', () => {
  const v = avaliarValorDaConsulta({ falas: [P('Qual o valor da consulta?'), IA('Me conta o que você sente?'), P('Eu já perguntei o valor')], resposta: SEM_VALOR });
  assert.equal(v.dispara, true);
  assert.equal(v.motivo, 'perguntou_de_novo');
});

test('valoresDaConsulta: só soma o total (R$ 600) quando a unidade tem taxa de reserva; senão são o do dia e o antecipado', () => {
  const unit = (over: Record<string, unknown>) => ({ sourceProdutos: 'Consulta: R$ 350 no dia, ou R$ 250 com pagamento antecipado.', systemPrompt: '', ...over }) as unknown as Unit;
  assert.deepEqual(valoresDaConsulta(unit({})), [350, 250]);
  assert.deepEqual(valoresDaConsulta(unit({ spineBookingRequiresPayment: true })), [350, 250, 600]);
  assert.deepEqual(valoresDaConsulta(unit({ sourceProdutos: 'Consulta de avaliação. Valor sob consulta.' })), [], 'sem os dois valores nas fontes: vazio (qualquer R$ vale)');
  assert.deepEqual(valoresDaConsulta(unit({}), 'Consulta por R$ 200 até 21/12'), [350, 250, 200], 'o valor da oferta vigente também vale');
});

// ── o caminho seguro: a frase do valor posta pelo código ──────────────────────────────────────

test('anteporOValor: a frase das fontes vai ANTES da resposta que já ia sair; sem a frase (fontes sem os dois valores) a resposta não muda', () => {
  const frase = 'R$ 350 no dia, ou R$ 250 pagando antes no Pix';
  const saida = anteporOValor(SEM_VALOR, frase);
  assert.equal(saida, `A consulta com o nosso especialista é ${frase}.\n\n${SEM_VALOR}`);
  assert.equal(respostaTemOValor(saida, [350, 250]), true, 'a saída passa na própria conferência da trava');
  assert.equal(anteporOValor(SEM_VALOR, null), SEM_VALOR);
  assert.equal(anteporOValor('   ', frase), '   ', 'resposta vazia não vira só a frase');
});

test('a instrução proíbe as frases que seguraram o valor na bateria («já te explico», «só me conta antes»)', () => {
  const i = instrucaoRefazerComOValor({ motivo: 'contou-a-dor', frase: null });
  assert.match(i, /NÃO escreva «já te explico», «só me conta antes»/);
  assert.match(i, /o adiamento acabou/);
});

// ── 3ª rodada de revisão (18/12) ──────────────────────────────────────────────────────────────

test('«R$ 350.00» (à americana) é 350, não 35000; «R$ 1.200,50» é 1200,5', () => {
  assert.deepEqual(valoresCitados('A consulta é R$ 350.00 no dia'), [350]);
  assert.deepEqual(valoresCitados('A consulta é R$ 350,00 no dia'), [350]);
  assert.deepEqual(valoresCitados('R$ 1.200,50 e R$ 2.000 e 1.200 reais'), [1200.5, 2000, 1200]);
  assert.equal(respostaTemOValor('A consulta é R$ 350.00 no dia', [350, 250]), true);
});

test('o valor da OFERTA só entra se couber como preço de consulta (até o valor do dia): «a partir de R$ 2.000» do tratamento não', () => {
  const unit = { sourceProdutos: 'Consulta: R$ 350 no dia, ou R$ 250 com pagamento antecipado.', systemPrompt: '' } as unknown as Unit;
  assert.deepEqual(valoresDaConsulta(unit, 'Consulta por R$ 200 até 21/12; tratamento a partir de R$ 2.000'), [350, 250, 200]);
});

test('reescrita de SEGURANÇA do guardrail (pronto-socorro, alerta, regra clínica, lacuna) vence a regra do valor; tom e preço corrigido não', () => {
  for (const t of ['pronto_socorro_ou_cirurgia:1', 'clinico:cura', 'alerta_com_venda', 'lacuna:endereco', 'marcador_do_roteiro', 'sem_promessa_de_reembolso:1', 'sem_garantia_de_reembolso:1', 'mapa:link_inventado', 'preco:999']) {
    assert.equal(guardrailVenceOValor(['tom:x', t]), true, t);
  }
  for (const t of ['tom:ingles', 'preco_corrigido:340->350', 'antecipado_corrigido:200->250', 'data:amanha_que_e_hoje']) {
    assert.equal(guardrailVenceOValor([t]), false, t);
  }
});

// ── o texto pronto do anúncio não é «contar a dor» (coordenação, 18/12) ───────────────────────

const ANUNCIO = 'Olá! Tenho hérnia de disco e gostaria de agendar uma consulta!';

test('(a) texto pronto do anúncio → Sofia cumprimenta → «quanto custa?»: NÃO dispara (de cara)', () => {
  const v = avaliarValorDaConsulta({ falas: [P(ANUNCIO), IA('Olá! Aqui é a Sofia. Como posso te chamar?'), P('Quanto custa a consulta?')], resposta: SEM_VALOR });
  assert.equal(v.dispara, false);
  assert.equal(v.semTrava, 'de-cara');
});

test('(b) ele conta a dor DEPOIS da 1ª fala da Sofia e pede o valor: dispara, via conversa', () => {
  const v = avaliarValorDaConsulta({
    falas: [P(ANUNCIO), IA('Olá! Como posso te chamar?'), P('Maria. Sinto muito a lombar, dói para andar'), IA('Sinto muito, Maria! Há quanto tempo?'), P('Quanto custa a consulta?')],
    resposta: SEM_VALOR,
  });
  assert.equal(v.dispara, true);
  assert.equal(v.dorVia, 'conversa');
});

test('o anúncio + o cartão com a queixa, ou a 2ª pergunta, ou a recusa seguem disparando (só a fala pronta não conta)', () => {
  const falas = [P(ANUNCIO), IA('Olá! Como posso te chamar?'), P('Quanto custa a consulta?')];
  assert.equal(avaliarValorDaConsulta({ falas, fatos: { queixa: 'hérnia de disco' }, resposta: SEM_VALOR }).dispara, true);
  assert.equal(avaliarValorDaConsulta({ falas: [...falas, IA('Me conta o que você sente?'), P('E o valor?')], resposta: SEM_VALOR }).dispara, true);
  assert.equal(avaliarValorDaConsulta({ falas: [P(ANUNCIO), IA('Olá!'), P('Só quero saber o valor, não quero contar')], resposta: SEM_VALOR }).dispara, true);
});

test('sem nenhuma fala da IA ainda: só o RELATO FORTE conta (João 21/12: «já contou a dor, inclusive na 1ª fala»)', () => {
  // 1ª pessoa + lugar do corpo = já contou a dor
  const forte = avaliarValorDaConsulta({ falas: [P('Tenho hérnia de disco na lombar'), P('Quanto custa a consulta?')], resposta: SEM_VALOR });
  assert.equal(forte.dispara, true);
  assert.equal(forte.dorVia, 'conversa');
  // o texto pronto do anúncio (sem sintoma nem lugar) segue de cara
  const anuncio = avaliarValorDaConsulta({ falas: [P(ANUNCIO), P('Quanto custa a consulta?')], resposta: SEM_VALOR });
  assert.equal(anuncio.dispara, false);
  assert.equal(anuncio.semTrava, 'de-cara');
});

// ── dor + preço na 1ª fala (bateria 21/12: 7/11 unidades seguravam o valor) ───────────────────

test('(bateria 21/12) dor + preço na MESMA 1ª fala: dispara, via conversa', () => {
  for (const fala of [
    'Boa tarde, tenho hérnia de disco na lombar e dói muito pra andar. Quanto custa a consulta?',
    'Minha lombar dói faz 2 meses, quanto é a consulta?',
    'oi tenho dor no ciático desce pra perna, qual o valor da consulta',
    'Dor na cervical há 1 ano. Qual o valor da consulta?',
  ]) {
    const v = avaliarValorDaConsulta({ falas: [P(fala)], resposta: 'Sinto muito! Antes de te passar o valor certo, me conta: há quanto tempo?' });
    assert.equal(v.dispara, true, fala);
    assert.equal(v.motivo, 'contou-a-dor', fala);
  }
});

test('(bateria 21/12) dor contada na rajada DEPOIS da 1ª fala da Sofia, junto do pedido: dispara', () => {
  const v = avaliarValorDaConsulta({ falas: [P('Oi'), IA('Olá! Como posso te ajudar?'), P('Tenho hérnia na lombar e dói pra andar\nquanto custa a consulta?')], resposta: SEM_VALOR });
  assert.equal(v.dispara, true);
});

test('(bateria 21/12) seguem de cara: anúncio, pergunta de tratamento/informação, pergunta de atendimento', () => {
  for (const fala of [
    ANUNCIO + '\nQuanto custa a consulta?',
    'Boa tarde\nqueria saber sobre o tratamento de hérnia\nquanto custa a consulta?',
    'Gostaria de saber mais sobre o tratamento para dor na coluna. Quanto custa a consulta?',
    'Vocês atendem hérnia de disco? Quanto custa a consulta?',
    'Vi o anúncio sobre dor na coluna, quanto custa a consulta?',
  ]) {
    const v = avaliarValorDaConsulta({ falas: [P(fala)], resposta: SEM_VALOR });
    assert.equal(v.dispara, false, fala);
    assert.equal(v.semTrava, 'de-cara', fala);
  }
});

test('(bateria 21/12) relatoForte: sintoma explícito ou 1ª pessoa + lugar do corpo', () => {
  assert.equal(relatoForte('tenho hérnia de disco na lombar e dói muito pra andar'), true);
  assert.equal(relatoForte('Tenho hérnia de disco na lombar'), true);
  assert.equal(relatoForte('formigamento no braço direito'), true);
  assert.equal(relatoForte(ANUNCIO), false);
  assert.equal(relatoForte('tenho hérnia de disco'), false);
  assert.equal(relatoForte('quanto custa a consulta?'), false);
});

test('«qual o valor da consulta e do sinal?» também pede o valor da consulta (Codex); sem a palavra consulta, o sinal sozinho não', () => {
  const falas = (pergunta: string) => [P('Oi, bom dia'), IA('Bom dia! Como posso te ajudar?'), P('Tenho dor na lombar'), IA('Sinto muito! Há quanto tempo?'), P(pergunta)];
  assert.equal(avaliarValorDaConsulta({ falas: falas('Qual o valor da consulta e do sinal?'), resposta: SEM_VALOR }).dispara, true);
  assert.equal(avaliarValorDaConsulta({ falas: falas('Qual o valor do sinal?'), resposta: SEM_VALOR }).dispara, false);
});

// ── reprovação do sênior (18/12): 4 bloqueantes ───────────────────────────────────────────────

test('(3) relato de sintoma: pergunta («vocês atendem hérnia?», «é da clínica de coluna?») e menção a anúncio («vi o anúncio sobre hérnia») NÃO são dor contada', () => {
  for (const fala of ['vocês atendem hérnia de disco?', 'é da clínica de coluna?', 'vi o anúncio sobre hérnia', 'vi a propaganda de vocês sobre coluna', 'vcs tratam ciático?', 'tem tratamento pra hérnia?', 'Vim pelo Instagram, queria saber sobre a coluna']) {
    assert.equal(relatouSintoma(fala), false, fala);
  }
});

test('(3) relato de sintoma: «tenho hérnia e dói a perna», «minha lombar dói faz 2 meses», «sinto formigamento» CONTAM; relato + pergunta na mesma fala conta pelo relato', () => {
  for (const fala of ['tenho hérnia e dói a perna', 'minha lombar dói faz 2 meses', 'sinto formigamento no pé', 'estou com dor na cervical', 'meu joelho travou', 'Tenho dor na lombar, vocês atendem?', 'travei a coluna ontem']) {
    assert.equal(relatouSintoma(fala), true, fala);
  }
});

test('(3) as 3 falas da prova do sênior, depois da 1ª fala da Sofia, NÃO disparam a trava (nem de cara nem «já contou»)', () => {
  for (const fala of ['vocês atendem hérnia de disco?', 'é da clínica de coluna?', 'vi o anúncio sobre hérnia']) {
    const v = avaliarValorDaConsulta({
      falas: [P('Olá, tenho interesse'), IA('Olá! Como posso te ajudar?'), P(fala), IA('Atendemos sim! Me conta o que você sente?'), P('quanto custa a consulta?')],
      resposta: SEM_VALOR,
      valores: [350, 250],
    });
    assert.equal(v.dispara, false, fala);
    assert.equal(v.semTrava, 'de-cara', fala);
  }
});

test('(3) «tenho hérnia e dói a perna» e «minha lombar dói faz 2 meses» depois da 1ª fala da Sofia DISPARAM', () => {
  for (const fala of ['tenho hérnia e dói a perna', 'minha lombar dói faz 2 meses']) {
    const v = avaliarValorDaConsulta({
      falas: [P('Oi'), IA('Olá! Como posso te ajudar?'), P(fala), IA('Sinto muito! Há quanto tempo?'), P('quanto custa a consulta?')],
      resposta: SEM_VALOR,
      valores: [350, 250],
    });
    assert.equal(v.dispara, true, fala);
    assert.equal(v.dorVia, 'conversa');
  }
});

test('(2) o guardrail trocou por FALLBACK_PRECO («deixa eu confirmar direito o valor»): a garantia NÃO antepõe o valor; reescrita de tom sem valor, sim', () => {
  assert.equal(deveGarantirDepoisDoGuardrail({ rewritten: true, triggered: ['preco:999'], text: FALLBACK_PRECO }), false, 'gatilho preco:');
  assert.equal(deveGarantirDepoisDoGuardrail({ rewritten: true, triggered: ['tom:ingles'], text: FALLBACK_PRECO }), false, 'texto é a FALLBACK_PRECO');
  assert.equal(deveGarantirDepoisDoGuardrail({ rewritten: true, triggered: ['tom:ingles'], text: `${FALLBACK_PRECO} ` }), false, 'com espaço sobrando');
  assert.equal(deveGarantirDepoisDoGuardrail({ rewritten: false, triggered: [], text: 'Me conta mais?' }), false, 'não reescreveu');
  assert.equal(deveGarantirDepoisDoGuardrail({ rewritten: true, triggered: ['tom:ingles'], text: 'Entendi, só me conta há quanto tempo?' }), true);
  assert.equal(deveGarantirDepoisDoGuardrail({ rewritten: true, triggered: ['pronto_socorro_ou_cirurgia:1'], text: 'Procure um pronto-socorro.' }), false, 'segurança vence');
});

test('«quanto é o retorno?» (quem pergunta já é paciente) fica fora, mesmo escrito «consulta de retorno»', () => {
  for (const pergunta of ['Quanto é o retorno?', 'Qual o valor da consulta de retorno?']) {
    const v = avaliarValorDaConsulta({ falas: [P('Oi'), IA('Olá!'), P('Tenho dor na lombar'), IA('Sinto muito!'), P(pergunta)], resposta: SEM_VALOR });
    assert.equal(v.dispara, false, pergunta);
  }
});

test('oferta da campanha: «sinal de R$ 50» e «entrada de R$ 100» não são o valor da consulta; «consulta por R$ 200» é', () => {
  const unit = { sourceProdutos: 'Consulta: R$ 350 no dia, ou R$ 250 com pagamento antecipado.', systemPrompt: '' } as unknown as Unit;
  assert.deepEqual(valoresDaConsulta(unit, 'Consulta por R$ 200 até 21/12, com sinal de R$ 50'), [350, 250, 200]);
  assert.deepEqual(valoresDaConsulta(unit, 'R$ 50 de sinal e a consulta por R$ 200'), [350, 250, 200]);
  assert.deepEqual(valoresDaConsulta(unit, 'entrada de R$ 100 para garantir'), [350, 250]);
});

test('instrução com motivo inválido nunca vira «(undefined)»', () => {
  const i = instrucaoRefazerComOValor({ motivo: 'qualquer-coisa' as never, frase: null });
  assert.doesNotMatch(i, /undefined/);
  assert.match(i, /ele já contou o que sente/);
  assert.doesNotMatch(tituloDoPasso({ motivo: 'x' as never, resultado: 'seco' }), /undefined/);
});

// Fiação (só o texto-fonte): os dois caminhos usam o MESMO critério depois do guardrail; o Kommo atualiza `guard.text` (é o que o grafo devolve como `decision`);
// a instrução da refeita que foi à agenda NÃO sobrescreve a correção do `validar`.
test('fiação: graph.ts e chatwoot-sofia.ts usam deveGarantirDepoisDoGuardrail; graph.ts atualiza guard.text e mantém a instrução à parte da do validar', async () => {
  const { readFileSync } = await import('node:fs');
  const graph = readFileSync(new URL('./graph.ts', import.meta.url), 'utf8');
  const crm = readFileSync(new URL('../lib/chatwoot-sofia.ts', import.meta.url), 'utf8');
  assert.match(graph, /deveGarantirDepoisDoGuardrail\(guard\)/);
  assert.match(graph, /guard\.text = comValor/);
  assert.match(crm, /deveGarantirDepoisDoGuardrail\(\{[^}]*\}\)\) resposta = travaDoValor\.garantirOValor\(resposta\)/);
  assert.match(graph, /\[instrucoesDoFim, valorInstrucaoPendente\]/);
  assert.doesNotMatch(graph, /paraValidar\.instrucaoPendente = instrucao;/);
  assert.match(graph, /leadId: Number\(leadIdDaConversa \?\? state\.leadId\)/);
});
