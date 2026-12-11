import { test } from 'node:test';
import assert from 'node:assert/strict';

import { conversaJaAcabou, ehEncerramento, ehEncerramentoRepetido, JANELA_ENCERRAMENTO_MS, semPerguntaMuletaNoFim, type FalaComHora } from './encerramento.js';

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

// ── conversaJaAcabou (CRM Atende, João 11/12/2026: «a IA parece que não sabe finalizar uma conversa») ──

const h0 = new Date('2026-12-11T14:00:00-03:00');
/** a conversa como [quem, texto] a cada minuto; `null` = o paciente mandou anexo */
const conversa = (...falas: Array<['eu' | 'ele', string | null]>): FalaComHora[] =>
  falas.map(([quem, texto], k) => ({ nossa: quem === 'eu', texto: texto ?? undefined, em: new Date(h0.getTime() + k * 60_000) }));
const DESPEDIDA = 'Fico no aguardo então! Se precisar de algo antes de decidir, é só me chamar aqui 😊';

test('conversaJaAcabou: o caso da caixa 10 — «Combinado?» → «Sim, obrigada» → despedida → «Tá bem» fica sem resposta', () => {
  assert.equal(conversaJaAcabou(conversa(['ele', 'vou ver qual dia posso'], ['eu', 'Sem problema! Me avisa que eu vejo os horários. Combinado?'], ['ele', 'Sim\nObrigada'], ['eu', DESPEDIDA], ['ele', 'Tá bem'])), true);
  // o resto do vocabulário de concordar, no turno atual
  for (const dele of ['Ok', 'ok, obrigada!', '👍', 'Está bem', 'tá certo 🙏', 'Tá ótimo, valeu', 'Obrigada\nTá bem']) {
    assert.equal(conversaJaAcabou(conversa(['ele', 'Ok obrigada'], ['eu', DESPEDIDA], ['ele', dele])), true, dele);
  }
  // o nosso bloco pode ter mais de uma fala (equipe + Sofia)
  assert.equal(conversaJaAcabou(conversa(['ele', 'Obrigada'], ['eu', 'Por nada!'], ['eu', 'Qualquer coisa estou à disposição'], ['ele', 'Tá bem'])), true);
});

test('conversaJaAcabou: o turno de antes tinha conteúdo — a nossa fala respondeu a um pedido, o «ok» merece resposta (a regra do Kommo)', () => {
  assert.equal(conversaJaAcabou(conversa(['ele', 'vou ver qual dia posso'], ['eu', DESPEDIDA], ['ele', 'Tá bem'])), false);
  // os exemplos do sênior (11/12): oferta sem «?» depois de um pedido
  assert.equal(conversaJaAcabou(conversa(['ele', 'quero marcar'], ['eu', 'Posso deixar reservado quinta às 10h pra você. Fico no aguardo 😊'], ['ele', 'Ok'])), false);
  assert.equal(conversaJaAcabou(conversa(['ele', 'tem vaga essa semana'], ['eu', 'Separei quinta às 10h. Quando puder me avisa se fica bom 😊'], ['ele', 'Tá ótimo'])), false);
  assert.equal(conversaJaAcabou(conversa(['ele', 'amanhã cedo dá'], ['eu', 'Consigo encaixar você amanhã às 9h. Fico à disposição'], ['ele', 'Beleza'])), false);
});

test('conversaJaAcabou: o «sim» de antes respondia a uma pergunta nossa — a fala seguinte é continuação, não despedida', () => {
  assert.equal(conversaJaAcabou(conversa(['ele', 'oi'], ['eu', 'Quer que eu veja os horários pra você?'], ['ele', 'Sim'], ['eu', 'Posso deixar reservado pra você. Fico no aguardo'], ['ele', 'Ok'])), false);
  // a muleta «Combinado?» no fim não conta como pergunta (é o caso da caixa 10), mas uma pergunta antes dela conta
  assert.equal(conversaJaAcabou(conversa(['ele', 'oi'], ['eu', 'Quer quinta às 10h? Combinado?'], ['ele', 'Sim'], ['eu', DESPEDIDA], ['ele', 'Ok'])), false);
});

test('conversaJaAcabou: a nossa fala tinha pergunta ou oferecia horário — o «tá bem» é resposta', () => {
  assert.equal(conversaJaAcabou(conversa(['ele', 'Obrigada'], ['eu', 'Fico no aguardo! Quer que eu já reserve sexta às 10h?'], ['ele', 'Tá bem'])), false);
  assert.equal(conversaJaAcabou(conversa(['ele', 'Obrigada'], ['eu', 'Por nada! Tenho sexta às 10h livre também. Fico no aguardo'], ['ele', 'Tá bem'])), false);
  // a pergunta pode estar em qualquer fala do nosso bloco
  assert.equal(conversaJaAcabou(conversa(['ele', 'Obrigada'], ['eu', 'Consegue vir quinta?'], ['eu', 'Qualquer dúvida estou à disposição'], ['ele', 'Tá bem'])), false);
});

test('conversaJaAcabou: o turno atual não é só concordar — anexo, conteúdo, pergunta, cumprimento, «não», «sim»', () => {
  for (const dele of [null, 'Tá bem, e quanto fica no cartão?', 'Bom dia', 'Oi', 'Não', 'Sim', 'isso', 'Tá bem, amanhã eu mando o comprovante']) {
    assert.equal(conversaJaAcabou(conversa(['ele', 'Ok obrigada'], ['eu', DESPEDIDA], ['ele', dele])), false, String(dele));
  }
  // anexo no turno de antes também desliga
  assert.equal(conversaJaAcabou(conversa(['ele', null], ['eu', DESPEDIDA], ['ele', 'Tá bem'])), false);
});

test('conversaJaAcabou: passou de 15 min da nossa despedida, ou faltam partes da conversa → responde', () => {
  const c = conversa(['ele', 'Ok obrigada'], ['eu', DESPEDIDA], ['ele', 'Tá bem']);
  c[2]!.em = new Date(c[1]!.em.getTime() + JANELA_ENCERRAMENTO_MS + 60_000);
  assert.equal(conversaJaAcabou(c), false);
  assert.equal(conversaJaAcabou(conversa(['eu', DESPEDIDA], ['ele', 'Tá bem'])), false, 'sem turno do paciente antes');
  assert.equal(conversaJaAcabou(conversa(['ele', 'Ok obrigada'], ['eu', DESPEDIDA])), false, 'a última é nossa');
  assert.equal(conversaJaAcabou([]), false);
});

test('conversaJaAcabou: fora de ordem no tempo, ordena antes', () => {
  assert.equal(conversaJaAcabou(conversa(['ele', 'Ok obrigada'], ['eu', DESPEDIDA], ['ele', 'Tá bem']).reverse()), true);
});

test('«Tá bem», «está bem», «ótimo» NÃO entram no vocabulário global (vazariam para o «concordou» do grafo e para os alertas de sem resposta)', () => {
  for (const t of ['Tá bem', 'Está bem', 'Ótimo']) assert.equal(ehEncerramento(t), false, t);
});

test('semPerguntaMuletaNoFim: só a muleta inteira no fim, depois de ponto/exclamação/quebra/emoji', () => {
  assert.equal(semPerguntaMuletaNoFim('Sem problema! Me avisa que eu vejo os horários. Combinado?'), 'Sem problema! Me avisa que eu vejo os horários. Combinado!');
  assert.equal(semPerguntaMuletaNoFim('Me avisa quando decidir 😊 Certo? 🙏'), 'Me avisa quando decidir 😊 Certo! 🙏');
  assert.equal(semPerguntaMuletaNoFim('Fico no aguardo!\nOk?'), 'Fico no aguardo!\nOk!');
  // fica como está
  for (const t of [
    'Te mando sexta os horários, ok?',
    'Te mando o link do Pix amanhã cedo. Pode ser?',
    'Fico no aguardo. Tudo bem?',
    'Quer que eu reserve quinta às 10h?',
    'Está tudo combinado?',
  ]) assert.equal(semPerguntaMuletaNoFim(t), t, t);
});
