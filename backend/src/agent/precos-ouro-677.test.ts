/**
 * TESTE-OURO do leitor de preços contra o que está no ar (#677). Falha se uma frase que hoje dá valor passar a dar vazio ou OUTRO valor,
 * ou se qualquer frase mudar sem estar em `MELHORAS_CONHECIDAS` (e, ao contrário, se uma «melhora» listada voltar a ser igual ao ar).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { FRASES_OURO_677, MELHORAS_CONHECIDAS, RESSALVAS_CONHECIDAS } from './fixtures/precos-frases-ouro.js';

const lerAgora = async (frase: string) => {
  const { valorDaMarcacao } = await import('./agenda-tools.js');
  const u = { sourceProdutos: frase, systemPrompt: '', acceptsAdvancePayment: true, spineBookingRequiresPayment: false, sinalPixCentavos: null } as never;
  return { clinica: valorDaMarcacao(u, 'na_clinica', undefined), pix: valorDaMarcacao(u, 'pix_antecipado', undefined) };
};

test('teste-ouro: nenhuma frase muda em relação ao ar (#677), a não ser as melhoras conhecidas, cada uma com o motivo', async () => {
  const mudancas: string[] = [];
  const naoListadas: string[] = [];
  for (const [frase, clinicaNoAr, pixNoAr] of FRASES_OURO_677) {
    const agora = await lerAgora(frase);
    const igualAoAr = agora.clinica === clinicaNoAr && agora.pix === pixNoAr;
    const conhecida = MELHORAS_CONHECIDAS[frase] ?? RESSALVAS_CONHECIDAS[frase];
    if (igualAoAr) {
      if (conhecida) mudancas.push(`«${frase}»: está na lista de melhoras mas voltou a ser igual ao ar`);
      continue;
    }
    if (!conhecida) naoListadas.push(`«${frase}»: ar ${clinicaNoAr}/${pixNoAr} → agora ${agora.clinica}/${agora.pix}`);
    else if (conhecida.clinica !== agora.clinica || conhecida.pix !== agora.pix) mudancas.push(`«${frase}»: esperado ${conhecida.clinica}/${conhecida.pix}, deu ${agora.clinica}/${agora.pix}`);
  }
  assert.deepEqual(naoListadas, [], 'frases que mudaram em relação ao ar sem estar em MELHORAS_CONHECIDAS');
  assert.deepEqual(mudancas, []);
});

test('teste-ouro: a lista de melhoras só tem frases do conjunto e todas têm motivo', () => {
  const frases = new Set(FRASES_OURO_677.map((f) => f[0]));
  for (const [frase, m] of [...Object.entries(MELHORAS_CONHECIDAS), ...Object.entries(RESSALVAS_CONHECIDAS)]) {
    assert.ok(frases.has(frase), `fora do conjunto: ${frase}`);
    assert.ok(m.motivo.length > 10, `sem motivo: ${frase}`);
  }
  assert.equal(frases.size, FRASES_OURO_677.length, 'frase repetida no conjunto');
});
