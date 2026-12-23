/**
 * Acerto do #862 (sênior, 22/12/2026): «boa noite de sono» dita de manhã não é o período do dia. «Te desejo uma ótima noite» de manhã continua sendo.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextoDoFollowUp, deslizeDoFollowUp } from './follow-up.js';
import { agoraLocalISO } from './consulta-que-passou.js';

const FUSO = 'America/Sao_Paulo';
const MANHA = new Date('2026-12-21T11:03:00Z'); // seg 08:03 em Brasília

test('«boa noite de sono» de manhã não é deslize de período; «ótima noite» de manhã continua sendo', () => {
  const c = contextoDoFollowUp('PACIENTE: oi', MANHA, FUSO);
  const agora = agoraLocalISO(FUSO, MANHA);
  assert.equal(deslizeDoFollowUp('Maria, essa dor tem te deixado ter uma boa noite de sono?', c, agora), null);
  assert.equal(deslizeDoFollowUp('Quer voltar a ter uma ótima noite de sono? Posso ver um horário.', c, agora), null);
  assert.equal(deslizeDoFollowUp('Qualquer coisa me chama. Te desejo uma ótima noite!', c, agora), 'periodo-errado');
  assert.equal(deslizeDoFollowUp('Fique bem e tenha uma boa noite.', c, agora), 'periodo-errado');
  // como DESEJO de despedida, «noite de sono» é o mesmo erro de período
  assert.equal(deslizeDoFollowUp('Qualquer coisa me chama. Tenha uma boa noite de sono!', c, agora), 'periodo-errado');
  assert.equal(deslizeDoFollowUp('Te desejo uma ótima noite de sono.', c, agora), 'periodo-errado');
  assert.equal(deslizeDoFollowUp('Espero que você tenha uma boa noite de sono.', c, agora), 'periodo-errado');
  // limite conhecido (documentado em follow-up.ts): o «ter» faz o desejo indireto parecer assunto
  assert.equal(deslizeDoFollowUp('Espero que você consiga ter uma boa noite de sono.', c, agora), null);
  assert.equal(deslizeDoFollowUp('Quando você conseguir dormir uma boa noite de sono, me conta como foi.', c, agora), null);
  assert.equal(deslizeDoFollowUp('Tenha uma boa noite de sono hoje. Boa noite!', c, agora), 'periodo-errado', 'o «Boa noite!» solto continua pegando');
});
