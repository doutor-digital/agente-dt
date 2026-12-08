/**
 * O valor da confirmação padronizada SEGUE A FORMA DE PAGAMENTO — provado com o texto de preços REAL de Salto e Tatuí (fixtures/precos-salto-tatui.ts).
 * O #643 errava os dois: Pix antecipado sem valor informado saía 250 (certo: 200), e pagar na clínica com 200 informado saía «200$» (certo: 250).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { precosDaFonte, valorDaConfirmacao } from './precos-da-confirmacao.js';
import { PRECOS_SALTO, PRECOS_TATUI } from './fixtures/precos-salto-tatui.js';

test('lê os três preços do texto real de Salto: 250 no dia, 200 antecipado, 150 de conveniado', () => {
  assert.deepEqual(precosDaFonte(PRECOS_SALTO), { noDia: 250, antecipado: 200, conveniado: 150 });
});

test('lê os preços do texto real de Tatuí: 250 no dia, 200 antecipado, sem conveniado — a frase «não pode achar que custa R$ 200,00» não conta', () => {
  assert.deepEqual(precosDaFonte(PRECOS_TATUI), { noDia: 250, antecipado: 200, conveniado: null });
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

test('formatos: milhar, NBSP depois do R$, centavos', () => {
  assert.deepEqual(precosDaFonte('Avaliação: R$ 1.250,50 pagando no dia. R$ 1.000 antecipado.'), { noDia: 1250.5, antecipado: 1000, conveniado: null });
});

test('dois preços diferentes para a mesma coisa = ambíguo = null (a equipe resolve)', () => {
  assert.equal(precosDaFonte('R$ 250,00 pagando no dia.\nR$ 300,00 pagando no dia.').noDia, null);
});
