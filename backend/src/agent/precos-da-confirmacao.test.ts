/**
 * O valor da confirmação padronizada SEGUE A FORMA DE PAGAMENTO — provado com o texto de preços REAL de Salto e Tatuí (fixtures/precos-salto-tatui.ts).
 * O #643 errava os dois: Pix antecipado sem valor informado saía 250 (certo: 200), e pagar na clínica com 200 informado saía «200$» (certo: 250).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { precosDaFonte as precosCompletos, valorDaConfirmacao } from './precos-da-confirmacao.js';

/** Os preços lidos, sem os campos internos (`leu`, `semForma`). */
const precosDaFonte = (t: string) => {
  const { leu: _leu, semForma: _semForma, ...resto } = precosCompletos(t);
  return resto;
};
import { PRECOS_SALTO, PRECOS_TATUI } from './fixtures/precos-salto-tatui.js';

test('lê os três preços do texto real de Salto: 250 no dia, 200 antecipado, 150 de conveniado', () => {
  assert.deepEqual(precosDaFonte(PRECOS_SALTO), { noDia: 250, antecipado: 200, conveniado: 150, ambiguo: { noDia: false, antecipado: false } });
});

test('lê os preços do texto real de Tatuí: 250 no dia, 200 antecipado, sem conveniado — a frase «não pode achar que custa R$ 200,00» não conta', () => {
  assert.deepEqual(precosDaFonte(PRECOS_TATUI), { noDia: 250, antecipado: 200, conveniado: null, ambiguo: { noDia: false, antecipado: false } });
});

for (const [nome, fontes] of [['Salto', PRECOS_SALTO], ['Tatuí', PRECOS_TATUI]] as const) {
  test(`${nome}: o valor segue a forma — Pix antecipado = 200; na clínica ou forma não dita = 250 (sem valor informado)`, () => {
    assert.equal(valorDaConfirmacao(fontes, 'pix_antecipado', undefined), 200);
    assert.equal(valorDaConfirmacao(fontes, 'na_clinica', undefined), 250);
    assert.equal(valorDaConfirmacao(fontes, undefined, undefined), 250);
  });

  test(`${nome}: o valor informado só vale se bate com a forma — pagar na clínica com 200 NÃO sai «200$»`, () => {
    assert.equal(valorDaConfirmacao(fontes, 'na_clinica', 200), null, 'o paciente paga 250 no dia: a linha do valor sai, nunca 200');
    assert.equal(valorDaConfirmacao(fontes, undefined, 200), null, 'forma não dita = valor do dia');
    assert.equal(valorDaConfirmacao(fontes, 'na_clinica', 250), 250);
    assert.equal(valorDaConfirmacao(fontes, 'pix_antecipado', 200), 200);
    assert.equal(valorDaConfirmacao(fontes, 'pix_antecipado', 250), null, 'antecipado com 250 informado: não bate');
    assert.equal(valorDaConfirmacao(fontes, 'na_clinica', 99999), null, 'número que ninguém escreveu: nunca');
  });
}

test('exceção marcada: o valor de CONVENIADO (150, Salto) vale em qualquer forma; Tatuí não tem conveniado, então 150 não vale', () => {
  assert.equal(valorDaConfirmacao(PRECOS_SALTO, 'na_clinica', 150), 150);
  assert.equal(valorDaConfirmacao(PRECOS_SALTO, 'pix_antecipado', 150), 150);
  assert.equal(valorDaConfirmacao(PRECOS_TATUI, 'na_clinica', 150), null);
});

test('preço que as fontes não trazem: null (nunca chute) — e a reserva só entra onde o leitor nada achou', () => {
  assert.equal(valorDaConfirmacao('Sem preço aqui.', 'na_clinica', undefined), null);
  assert.equal(valorDaConfirmacao('Só o dia: R$ 300,00 no dia.', 'pix_antecipado', undefined), null, 'antecipado não existe: NÃO usa o do dia no lugar');
  assert.equal(valorDaConfirmacao('Sem preço aqui.', 'na_clinica', undefined, { noDia: 350 }), 350);
  assert.equal(valorDaConfirmacao(PRECOS_SALTO, 'na_clinica', undefined, { noDia: 999 }), 250, 'o que o leitor achou vence a reserva');
});

test('formatos: milhar, NBSP depois do R$, centavos, ponto dentro de «ex.:»', () => {
  const ok = { noDia: 1250.5, antecipado: 1000, conveniado: null, ambiguo: { noDia: false, antecipado: false } };
  assert.deepEqual(precosDaFonte('Avaliação: R$ 1.250,50 pagando no dia. R$ 1.000 antecipado.'), ok);
  assert.deepEqual(precosDaFonte('Avaliação: R$ 1.250,50 pagando no dia; R$ 1.000 antecipado.'), ok, 'NBSP depois do R$ e «;» fechando a frase');
  assert.equal(precosDaFonte('Avaliação (ex.: consulta inicial) R$ 250 pagando no dia.').noDia, 250, 'o ponto de «ex.:» não corta a frase');
});

test('dois preços diferentes para a mesma coisa = ambíguo = null (a equipe resolve) — e NÃO cai na reserva, que chutaria um deles', () => {
  const dois = 'R$ 250,00 pagando no dia.\nR$ 300,00 pagando no dia.\nR$ 200,00 antecipado.';
  const p = precosDaFonte(dois);
  assert.equal(p.noDia, null);
  assert.equal(p.ambiguo.noDia, true);
  assert.equal(valorDaConfirmacao(dois, 'na_clinica', undefined, { noDia: 250 }), null, 'a reserva não desfaz a ambiguidade');
  assert.equal(valorDaConfirmacao(dois, 'pix_antecipado', undefined, { antecipado: 999 }), 200, 'o antecipado segue certo');
});

test('a pista MAIS PRÓXIMA do valor manda (frase que cita a outra forma depois) e conveniado de uma cláusula não contamina a seguinte', () => {
  assert.equal(precosDaFonte('R$ 250,00 pagando no dia (sem o desconto do pagamento antecipado).').noDia, 250);
  assert.equal(precosDaFonte('R$ 250,00 pagando no dia (sem o desconto do pagamento antecipado).').antecipado, null);
  const c = precosDaFonte('Conveniado paga R$ 150,00 para conveniados, particular R$ 250,00 pagando no dia.');
  assert.equal(c.noDia, 250);
  assert.equal(c.conveniado, 150);
});

test('nits do review: «sem pagamento antecipado», «R$ 250,00.» no fim da frase, «convênio» com acento, preço de OUTRO produto', () => {
  const sem = precosDaFonte('R$ 250,00 pagando no dia (sem o desconto do pagamento antecipado).');
  assert.equal(sem.noDia, 250);
  assert.equal(sem.antecipado, null, '«sem pagamento antecipado» não é antecipado');
  assert.equal(precosDaFonte('Sem pagamento antecipado: R$ 250,00 na clínica.').antecipado, null);
  // o ponto de fecho logo depois dos centavos não cola a frase seguinte
  const fim = precosDaFonte('Avaliação R$ 250,00. Pagando antecipado R$ 200,00.');
  assert.equal(fim.antecipado, 200);
  assert.equal(fim.noDia, null, 'o 250 é de uma frase sem forma dita; o 200 de outra, antecipada');
  assert.equal(precosDaFonte('Avaliação na clínica R$ 250,00. Antecipado: R$ 200,00.').noDia, 250);
  assert.equal(precosDaFonte('Para quem tem convênio, R$ 150,00.').conveniado, 150, 'convênio com acento');
  // preço de outro produto com «no dia» não deixa o valor da avaliação ambíguo
  const comSessao = precosDaFonte('- R$ 250,00 pagando no dia, na clínica.\n- Sessão avulsa: R$ 150,00 no dia.\n- Pacote de 10 sessões R$ 1.500,00 na clínica.');
  assert.equal(comSessao.noDia, 250);
  assert.equal(comSessao.ambiguo.noDia, false);
  assert.equal(precosDaFonte('A consulta de avaliação e a sessão custam R$ 250,00 no dia.').noDia, 250, 'a frase que também fala da avaliação conta');
});

test('nits do 2º review: «sem fila e com pagamento antecipado», «consulta de retorno», «dia 10.» não quebram a leitura', () => {
  assert.equal(precosDaFonte('Sem fila e com pagamento antecipado R$ 200,00.').antecipado, 200, 'o «sem» é de outro assunto');
  const retorno = precosDaFonte('- R$ 250,00 pagando no dia.\n- Retorno: consulta de retorno R$ 100,00 no dia.');
  assert.equal(retorno.noDia, 250);
  assert.equal(retorno.ambiguo.noDia, false);
  assert.equal(precosDaFonte('Valores a partir do dia 10. R$ 200 antecipado e R$ 250 no dia.').antecipado, 200);
});

test('rótulo ANTES do valor: «Antecipado R$ 200, no dia R$ 250» — o 200 é antecipado e o 250 é do dia (o «no dia» é rótulo do 250)', () => {
  const p = precosDaFonte('Antecipado R$ 200, no dia R$ 250.');
  assert.equal(p.antecipado, 200);
  assert.equal(p.noDia, 250);
  assert.equal(valorDaConfirmacao('Antecipado R$ 200, no dia R$ 250.', 'na_clinica', undefined), 250);
  assert.equal(valorDaConfirmacao('Antecipado R$ 200, no dia R$ 250.', 'pix_antecipado', undefined), 200);
  // o formato de sufixo segue igual
  const s = precosDaFonte('R$ 250 no dia, R$ 200 antecipado.');
  assert.equal(s.noDia, 250);
  assert.equal(s.antecipado, 200);
});

test('frase com «sessão»: só o valor da sessão sai, o da avaliação na mesma frase fica', () => {
  const p = precosDaFonte('Sessão avulsa R$ 150 no dia, avaliação R$ 250 no dia.');
  assert.equal(p.noDia, 250);
  assert.equal(p.ambiguo.noDia, false);
});

test('vírgula: «R$ 250, pagando no dia, ou R$ 200 se antecipar» — o rótulo entre os valores é do primeiro quando o segundo tem o seu', () => {
  const p = precosDaFonte('Avaliação R$ 250, pagando no dia, ou R$ 200 se antecipar.');
  assert.equal(p.noDia, 250);
  assert.equal(p.antecipado, 200);
});
