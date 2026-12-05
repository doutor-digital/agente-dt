/**
 * Override por unidade de como a IA chama quem atende (campo `professionalTitle`).
 *
 * Pedido da Dra. Luana, dona de Salto, por áudio ao João em 05/12/2026: a IA não deve chamar
 * quem atende de "fisioterapeuta", e sim de "a doutora especialista em coluna e nervo ciático"
 * — SEM o nome da profissional. O João autorizou SÓ PARA SALTO; o padrão da rede (e das outras
 * 17 unidades, campo vazio) continua sendo exatamente o texto de hoje.
 *
 * A regra vive em dois pontos de prompt-composer.ts: a regra geral de redação
 * (`renderRulesGlobal`, PROFISSIONAL) e a regra do cartão de confirmação de agendamento
 * (dentro de `renderAgenda`, "NUNCA chame quem atende de médico..."). Em ambos, proibir
 * MÉDICO/"consulta médica" nunca é liberado — é risco de conselho, não de nomenclatura.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { composeSystemPrompt, renderRulesGlobal } from './prompt-composer.js';

const TZ = 'America/Sao_Paulo';

/** Unidade mínima com a agenda da franquia ligada, igual ao fixture usado em pix-depois-de-marcar.test.ts. */
function unidade(over: Record<string, unknown> = {}): Unit {
  return {
    id: 'u-salto',
    slug: 'salto',
    name: 'Doutor Hérnia Salto',
    category: 'saude',
    spineEnabled: true,
    spineToken: 'tok',
    spineAiPaused: false,
    spineBookingRequiresPayment: false,
    acceptsAdvancePayment: true,
    spineTimezone: TZ,
    businessHoursTimezone: TZ,
    spineAgendaStart: '08:00',
    spineAgendaEnd: '18:00',
    spineLunchStart: '12:00',
    spineLunchEnd: '13:00',
    spineAgendaDays: [0, 1, 2, 3, 4, 5, 6],
    spineSlotMinutes: 60,
    spineDayHours: null,
    spineStaffPorTurno: null,
    pixKey: '12.345.678/0001-90',
    pixHolder: 'Clinica Salto LTDA',
    clinicAddress: 'Rua das Flores, 100',
    sourceProdutos: 'Consulta: R$ 350 no dia, ou R$ 250 com pagamento antecipado.',
    sinalPixCentavos: null,
    professionalTitle: null,
    ...over,
  } as unknown as Unit;
}

const REGRA_PROFISSIONAL_PADRAO =
  '- PROFISSIONAL: sempre "fisioterapeuta" junto do nome. Nunca chame de médico, nem a consulta de\n  consulta médica.';

const REGRA_CARTAO_PADRAO =
  '- NUNCA chame quem atende de médico, doutor, Dr. ou Dra.: quem faz a consulta é\n  FISIOTERAPEUTA. Se o paciente citar "o médico", ele está falando de outro\n  profissional, fora daqui — aí tudo bem usar a palavra.';

test('sem override (as outras 17 unidades): o prompt sai IDÊNTICO ao de hoje', () => {
  const u = unidade();
  const prompt = composeSystemPrompt({ unit: u });

  assert.ok(prompt.includes(REGRA_PROFISSIONAL_PADRAO), 'regra geral deveria continuar igual à de hoje');
  assert.ok(prompt.includes(REGRA_CARTAO_PADRAO), 'regra do cartão deveria continuar igual à de hoje');

  // renderRulesGlobal isolado (sem professionalTitle, sem o resto da Unit): mesmo texto de sempre.
  assert.equal(
    renderRulesGlobal({}).includes(REGRA_PROFISSIONAL_PADRAO),
    true,
  );
});

test('com override (Salto): as duas regras usam o tratamento da unidade, sem exigir "fisioterapeuta"', () => {
  const tratamento = 'a doutora especialista em coluna e nervo ciático';
  const u = unidade({ professionalTitle: tratamento });
  const prompt = composeSystemPrompt({ unit: u });

  assert.ok(
    prompt.includes(
      `- PROFISSIONAL: sempre chame quem atende de "${tratamento}" — sem citar o nome da\n  pessoa. Nunca chame de médico, nem a consulta de consulta médica.`,
    ),
    'regra geral deveria mandar usar o tratamento da unidade',
  );
  assert.ok(
    prompt.includes(
      `- Chame quem atende de "${tratamento}" — sem citar o nome da pessoa.\n  NUNCA chame de médico nem diga "consulta médica". Se o paciente citar "o médico", ele está\n  falando de outro profissional, fora daqui — aí tudo bem usar a palavra.`,
    ),
    'regra do cartão deveria mandar usar o tratamento da unidade',
  );

  // As duas regras ORIGINAIS (que exigiam "fisioterapeuta" e proibiam "doutor"/"Dra.") saem do prompt.
  assert.ok(!prompt.includes(REGRA_PROFISSIONAL_PADRAO), 'a regra padrão não deveria mais aparecer');
  assert.ok(!prompt.includes(REGRA_CARTAO_PADRAO), 'a regra padrão do cartão não deveria mais aparecer');

  // A parte que NUNCA muda, override ou não: proibido chamar de médico / "consulta médica".
  assert.match(prompt, /Nunca chame de médico, nem a consulta de consulta médica/);
  assert.match(prompt, /NUNCA chame de médico nem diga "consulta médica"/);
});

test('renderRulesGlobal isolado: override troca a linha, mas mantém a proibição de médico', () => {
  const tratamento = 'a doutora especialista em coluna e nervo ciático';
  const bloco = renderRulesGlobal({ professionalTitle: tratamento });
  assert.ok(bloco.includes(`sempre chame quem atende de "${tratamento}"`));
  assert.ok(bloco.includes('Nunca chame de médico, nem a consulta de consulta médica.'));
  assert.ok(!bloco.includes('sempre "fisioterapeuta" junto do nome'));
});
