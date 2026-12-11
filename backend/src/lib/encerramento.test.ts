import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ehEncerramento, ehEncerramentoRepetido, JANELA_ENCERRAMENTO_MS, soConcordouDepoisDaDespedida } from './encerramento.js';

const t0 = new Date('2026-09-04T04:32:00-03:00');
const seg = (s: number) => new Date(t0.getTime() + s * 1000);

/** A conversa real do Carlos (Parauapebas, 04/09/2026), na ordem em que aconteceu. */
const carlos = [
  { role: 'assistant', content: 'Carlos, o próximo sábado com vaga é dia 14/09. Tenho 13h ou 14h da tarde disponíveis 😊 Qual fica melhor pra você?', createdAt: seg(-60) },
  { role: 'user', content: 'Irei verificar aí aviso vcs', createdAt: seg(0) },
  { role: 'user', content: 'Obrigado pelo atendimento', createdAt: seg(2) },
  { role: 'assistant', content: 'Combinado, Carlos! 😊 Fico no aguardo do seu retorno pra garantir o sábado dia 14/09 às 13h ou 14h pra você. Qualquer coisa é só me chamar por aqui, tá bom? 💙', createdAt: seg(10) },
  { role: 'user', content: 'Ok obrigado', createdAt: seg(60) },
  { role: 'assistant', content: 'Eu que agradeço, Carlos! 😊 Foi um prazer conversar com você, e vou ficar de olho aqui pra te ajudar quando decidir. Cuide-se e até breve! 💙🙏', createdAt: seg(70) },
];

test('o que é encerramento e o que não é', () => {
  for (const s of ['Ok obrigado', 'obrigada!', 'valeu 🙏', '🙏', '👍', 'tá bom, obrigado', 'Obrigado pelo atendimento', 'até mais', 'de nada', 'blz']) {
    assert.equal(ehEncerramento(s), true, `deveria ser encerramento: ${s}`);
  }
  for (const s of ['Obrigado, mas qual o valor?', 'ok, e sábado tem?', 'Vcs aceitam o plano Hapvida?', 'Não dá tô no trabalho', 'Irei verificar aí aviso vcs', 'obrigado, pode marcar 13h']) {
    assert.equal(ehEncerramento(s), false, `NÃO deveria ser encerramento: ${s}`);
  }
});

test('Carlos: "Ok obrigado" recebe despedida (1ª vez); "🙏" depois da despedida fica sem resposta', () => {
  // no momento do "Ok obrigado", a última mensagem da IA respondia a "Irei verificar…", que não é encerramento
  assert.equal(ehEncerramentoRepetido('Ok obrigado', carlos.slice(0, 4), seg(60)), false);
  // depois de "Eu que agradeço…", o "🙏" é o 2º encerramento em sequência
  assert.equal(ehEncerramentoRepetido('🙏', carlos, seg(75)), true);
});

test('pergunta depois da despedida SEMPRE responde, mesmo curta', () => {
  assert.equal(ehEncerramentoRepetido('e sábado?', carlos, seg(75)), false);
  assert.equal(ehEncerramentoRepetido('qual o valor?', carlos, seg(75)), false);
});

test('agradecimento horas depois é conversa nova — responde', () => {
  assert.equal(ehEncerramentoRepetido('obrigado', carlos, new Date(seg(70).getTime() + JANELA_ENCERRAMENTO_MS + 1000)), false);
});

test('sem histórico ou com a última mensagem sendo do paciente, não bloqueia', () => {
  assert.equal(ehEncerramentoRepetido('obrigado', [], seg(0)), false);
  assert.equal(ehEncerramentoRepetido('🙏', carlos.slice(0, 5), seg(65)), false, 'a IA ainda não respondeu ao "Ok obrigado"');
});

test('resposta a uma PERGUNTA da Sofia nunca é despedida (teste gravado da Açailândia, 05/10/2026)', () => {
  // "Sim" duas vezes seguidas: a 2ª era a confirmação do horário e foi engolida como "despedida repetida"
  const conversa = [
    { role: 'assistant' as const, content: 'Consegui pra sexta-feira, 09/10, às 7h da manhã — funciona pra você?', createdAt: seg(0) },
    { role: 'user' as const, content: 'Sim', createdAt: seg(28) },
    { role: 'assistant' as const, content: 'Pra fechar, você consegue confirmar que vem mesmo sexta-feira, 09/10, às 7h da manhã? É só pra eu garantir seu horário certo 😊', createdAt: seg(52) },
  ];
  assert.equal(ehEncerramentoRepetido('Sim', conversa, seg(63)), false);
  assert.equal(ehEncerramentoRepetido('não', conversa, seg(63)), false);
});

// João, 11/12/2026: «a IA parece que não sabe finalizar uma conversa… sempre tem algo a falar» (caixa 10: «Fico no aguardo então!» → «Tá bem» → mais uma despedida)
test('«tá bem», «está bem», «tá certo», «ótimo» são encerramento; «bem» sozinho e frase com conteúdo não', () => {
  for (const t of ['Tá bem', 'tá bem!', 'Está bem', 'ta bem obrigada', 'Tá certo', 'tá ótimo', 'Ótimo', 'ok tá bem 👍']) assert.equal(ehEncerramento(t), true, t);
  for (const t of ['bem', 'tá bem, e quanto custa', 'tá bem, vou ver com meu marido', 'estou bem melhor']) assert.equal(ehEncerramento(t), false, t);
});

test('soConcordouDepoisDaDespedida: despedida nossa sem pergunta + só concordância = conversa acabou', () => {
  const despedida = 'Fico no aguardo então! Se precisar de mais alguma coisa antes de decidir o dia, é só me chamar aqui 😊';
  assert.equal(soConcordouDepoisDaDespedida(['Tá bem'], despedida), true);
  assert.equal(soConcordouDepoisDaDespedida(['Ok', 'obrigada 🙏'], despedida), true);
  assert.equal(soConcordouDepoisDaDespedida(['Obrigada!'], 'Combinado! Qualquer coisa é só me chamar por aqui ☺'), true);
  assert.equal(soConcordouDepoisDaDespedida(['👍'], 'Sem pressa, fico à disposição.'), true);
  // a nossa fala pergunta: o «tá bem» é RESPOSTA
  assert.equal(soConcordouDepoisDaDespedida(['Tá bem'], 'Fico no aguardo! Posso já reservar sexta às 10h?'), false);
  // «sim»/«isso»/«uhum» são RESPOSTA, nunca encerramento (sênior, 11/12)
  for (const t of ['Sim', 'Sim\nObrigada', 'isso', 'uhum 👍']) assert.equal(soConcordouDepoisDaDespedida([t], despedida), false, t);
  // a nossa fala pede uma ação («quando puder me confirma»): o «ok»/«👍» é a resposta (sênior, 11/12)
  for (const nossa of ['Consigo deixar reservado amanhã às 9h. Quando puder me confirma 😊', 'Me manda o comprovante quando puder, fico no aguardo 🙏', 'Fico no aguardo! Responda SIM para confirmar.']) {
    for (const t of ['Ok', '👍', 'Obrigada']) assert.equal(soConcordouDepoisDaDespedida([t], nossa), false, `${nossa} → ${t}`);
  }
  // a nossa fala não é despedida (informa e segue a conversa)
  assert.equal(soConcordouDepoisDaDespedida(['Ok'], 'A consulta é R$ 350, ou R$ 250 no Pix antecipado.'), false);
  // o paciente traz conteúdo, pergunta, cumprimenta ou diz «não»
  for (const t of ['Tá bem, mas quanto custa?', 'quero marcar pra sexta', 'Bom dia', 'Oi', 'Não', 'não obrigada']) assert.equal(soConcordouDepoisDaDespedida([t], despedida), false, t);
  // sem fala nossa antes ou turno vazio
  assert.equal(soConcordouDepoisDaDespedida(['Tá bem'], null), false);
  assert.equal(soConcordouDepoisDaDespedida([], despedida), false);
});

test('ehEncerramentoRepetido: depois de uma despedida nossa, o «tá bem» fica sem resposta mesmo que o turno anterior tivesse conteúdo', () => {
  const agora = new Date('2026-12-11T14:00:00-03:00');
  const h = (min: number, role: string, content: string) => ({ role, content, createdAt: new Date(agora.getTime() - min * 60_000) });
  const hist = [h(3, 'user', 'Tá bem, vou verificar direitinho qual dia posso'), h(2, 'assistant', 'Fico no aguardo então! Qualquer coisa é só me chamar aqui 😊')];
  assert.equal(ehEncerramentoRepetido('Tá bem', hist, agora), true);
  // a fala nossa tinha pergunta: responde
  const comPergunta = [hist[0]!, h(2, 'assistant', 'Fico no aguardo! Quer que eu já veja sexta?')];
  assert.equal(ehEncerramentoRepetido('Tá bem', comPergunta, agora), false);
  // fora da janela de 15 min (Kommo): conversa nova
  assert.equal(ehEncerramentoRepetido('Tá bem', hist, new Date(agora.getTime() + JANELA_ENCERRAMENTO_MS)), false);
});

