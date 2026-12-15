import { test } from 'node:test';
import assert from 'node:assert/strict';

import { conversaJaAcabou, ehEncerramento, ehEncerramentoRepetido, JANELA_ENCERRAMENTO_MS, semMuletaParaProcurarPergunta, semPerguntaMuletaNoFim, type FalaComHora } from './encerramento.js';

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
/** a nossa fala de antes, sem pergunta nem proposta: o «ok obrigada» seguinte é o fim da conversa */
const RECADO = 'Te mandei o endereço da clínica aqui em cima. Combinado?';

test('conversaJaAcabou: o caso da caixa 10 — «Combinado?» → «Sim, obrigada» → despedida → «Tá bem» fica sem resposta', () => {
  assert.equal(conversaJaAcabou(conversa(['ele', 'vou ver qual dia posso'], ['eu', 'Sem problema! Me avisa que eu vejo os horários. Combinado?'], ['ele', 'Sim\nObrigada'], ['eu', DESPEDIDA], ['ele', 'Tá bem'])), true);
  // o resto do vocabulário de concordar, no turno atual
  for (const dele of ['Ok', 'ok, obrigada!', '👍', 'Está bem', 'tá certo 🙏', 'Tá ótimo, valeu', 'Obrigada\nTá bem']) {
    assert.equal(conversaJaAcabou(conversa(['eu', RECADO], ['ele', 'Ok obrigada'], ['eu', DESPEDIDA], ['ele', dele])), true, dele);
  }
  // o nosso bloco pode ter mais de uma fala (equipe + Sofia)
  assert.equal(conversaJaAcabou(conversa(['eu', RECADO], ['ele', 'Obrigada'], ['eu', 'Por nada!'], ['eu', 'Qualquer coisa estou à disposição'], ['ele', 'Tá bem'])), true);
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
  assert.equal(conversaJaAcabou(conversa(['eu', RECADO], ['ele', 'Obrigada'], ['eu', 'Fico no aguardo! Quer que eu já reserve sexta às 10h?'], ['ele', 'Tá bem'])), false);
  assert.equal(conversaJaAcabou(conversa(['eu', RECADO], ['ele', 'Obrigada'], ['eu', 'Por nada! Tenho sexta às 10h livre também. Fico no aguardo'], ['ele', 'Tá bem'])), false);
  // a pergunta pode estar em qualquer fala do nosso bloco
  assert.equal(conversaJaAcabou(conversa(['eu', RECADO], ['ele', 'Obrigada'], ['eu', 'Consegue vir quinta?'], ['eu', 'Qualquer dúvida estou à disposição'], ['ele', 'Tá bem'])), false);
});

test('conversaJaAcabou: o turno atual não é só concordar — anexo, conteúdo, pergunta, cumprimento, «não», «sim»', () => {
  for (const dele of [null, 'Tá bem, e quanto fica no cartão?', 'Bom dia', 'Oi', 'Não', 'Sim', 'isso', 'Tá bem, amanhã eu mando o comprovante']) {
    assert.equal(conversaJaAcabou(conversa(['eu', RECADO], ['ele', 'Ok obrigada'], ['eu', DESPEDIDA], ['ele', dele])), false, String(dele));
  }
  // anexo no turno de antes também desliga
  assert.equal(conversaJaAcabou(conversa(['ele', null], ['eu', DESPEDIDA], ['ele', 'Tá bem'])), false);
});

test('conversaJaAcabou: passou de 15 min da nossa despedida, ou faltam partes da conversa → responde', () => {
  const c = conversa(['eu', RECADO], ['ele', 'Ok obrigada'], ['eu', DESPEDIDA], ['ele', 'Tá bem']);
  c[3]!.em = new Date(c[2]!.em.getTime() + JANELA_ENCERRAMENTO_MS + 60_000);
  assert.equal(conversaJaAcabou(c), false);
  assert.equal(conversaJaAcabou(conversa(['eu', DESPEDIDA], ['ele', 'Tá bem'])), false, 'sem turno do paciente antes');
  assert.equal(conversaJaAcabou(conversa(['ele', 'Ok obrigada'], ['eu', DESPEDIDA], ['ele', 'Tá bem'])), false, 'sem fala nossa antes do turno anterior: a conversa está começando');
  assert.equal(conversaJaAcabou(conversa(['eu', RECADO], ['ele', 'Ok obrigada'], ['eu', DESPEDIDA])), false, 'a última é nossa');
  assert.equal(conversaJaAcabou([]), false);
});

test('conversaJaAcabou: fala do paciente sem texto (visualização única, enquete, «só no celular») ou fala da equipe no nosso bloco → responde (sênior, 5ª revisão)', () => {
  assert.equal(conversaJaAcabou(conversa(['eu', RECADO], ['ele', 'Ok obrigada'], ['eu', DESPEDIDA], ['ele', 'Tá bem'], ['ele', ''])), false);
  const c = conversa(['eu', RECADO], ['ele', 'Ok obrigada'], ['eu', 'Vou pedir pra doutora te mandar as orientações e te aviso'], ['ele', 'Tá bem']);
  assert.equal(conversaJaAcabou(c), true, 'da Sofia: cala');
  c[2]!.daEquipe = true;
  assert.equal(conversaJaAcabou(c), false, 'da equipe: responde');
});

test('conversaJaAcabou: fora de ordem no tempo, ordena antes', () => {
  assert.equal(conversaJaAcabou(conversa(['eu', RECADO], ['ele', 'Ok obrigada'], ['eu', DESPEDIDA], ['ele', 'Tá bem']).reverse()), true);
});

test('«Tá bem», «está bem», «ótimo» NÃO entram no vocabulário global (vazariam para o «concordou» do grafo e para os alertas de sem resposta)', () => {
  for (const t of ['Tá bem', 'Está bem', 'Ótimo']) assert.equal(ehEncerramento(t), false, t);
});

test('semPerguntaMuletaNoFim: só a muleta inteira no fim, depois de ponto/exclamação/quebra/emoji', () => {
  assert.equal(semPerguntaMuletaNoFim('Sem problema! Me avisa que eu vejo os horários. Combinado?'), 'Sem problema! Me avisa que eu vejo os horários. Combinado!');
  assert.equal(semPerguntaMuletaNoFim('Me avisa quando decidir 😊 Fechado? 🙏'), 'Me avisa quando decidir 😊 Fechado! 🙏');
  assert.equal(semPerguntaMuletaNoFim('Fico no aguardo!\nBeleza?'), 'Fico no aguardo!\nBeleza!');
  // fica como está
  for (const t of [
    'Te mando sexta os horários, ok?',
    'Te mando o link do Pix amanhã cedo. Pode ser?',
    'Fico no aguardo. Tudo bem?',
    'Quer que eu reserve quinta às 10h?',
    'Está tudo combinado?',
    // «Certo?» e «Ok?» confirmam um dado (sênior, 11/12)
    'Deixei anotado: Maria Silva. Certo?',
    'Fico no aguardo!\nOk?',
  ]) assert.equal(semPerguntaMuletaNoFim(t), t, t);
});

// sênior, 3ª revisão (11/12): travas de FORMA — a janela vale para a conversa encadeada, fala nossa sem texto e cumprimento desligam a regra
test('conversaJaAcabou: a régua ou a equipe dias depois de uma despedida é conversa nova — o «tá bem» merece resposta', () => {
  const dias = (c: FalaComHora[], k: number, d: number) => { for (let j = k; j < c.length; j++) c[j]!.em = new Date(c[j]!.em.getTime() + d * 86_400_000); return c; };
  // a régua 4 dias depois oferece ver um horário, sem «?»
  assert.equal(conversaJaAcabou(dias(conversa(['eu', RECADO], ['ele', 'Tá bom, obrigada'], ['eu', 'Por nada! Até mais'], ['eu', 'Oi! Passando para lembrar que posso ver um horário para você esta semana.'], ['ele', 'Tá bem']), 3, 4)), false);
  // a equipe dias depois: «a doutora liberou um encaixe essa semana, posso te colocar»
  assert.equal(conversaJaAcabou(dias(conversa(['eu', RECADO], ['ele', 'Obrigada'], ['eu', 'A doutora liberou um encaixe essa semana, posso te colocar'], ['ele', 'Tá bem']), 2, 3)), false);
  // a nossa resposta veio muito depois do «obrigada» dele
  assert.equal(conversaJaAcabou(dias(conversa(['eu', RECADO], ['ele', 'Obrigada'], ['eu', DESPEDIDA], ['ele', 'Tá bem']), 2, 1)), false);
});

test('conversaJaAcabou: fala nossa sem texto (áudio ou foto da equipe) pode ser proposta — a regra não vale', () => {
  assert.equal(conversaJaAcabou(conversa(['eu', RECADO], ['ele', 'Obrigada'], ['eu', ''], ['ele', 'Tá bem'])), false);
  assert.equal(conversaJaAcabou(conversa(['eu', RECADO], ['ele', 'Obrigada'], ['eu', null], ['ele', 'Tá bem'])), false);
  assert.equal(conversaJaAcabou(conversa(['eu', ''], ['ele', 'Obrigada'], ['eu', DESPEDIDA], ['ele', 'Tá bem'])), false, 'no bloco de antes também');
});

test('conversaJaAcabou: cumprimento no turno de antes é começo de conversa, não fim', () => {
  assert.equal(conversaJaAcabou(conversa(['eu', RECADO], ['ele', 'Bom dia'], ['eu', 'A avaliação custa R$ 150 e dura uma hora.'], ['ele', 'Tá bem'])), false);
  assert.equal(conversaJaAcabou(conversa(['ele', 'Bom dia'], ['eu', 'A avaliação custa R$ 150 e dura uma hora.'], ['ele', 'Tá bem'])), false);
});

test('conversaJaAcabou: a fala de antes propunha horário (mesmo com a muleta «Combinado?») — o «sim, obrigada» foi aceite e o «ok» seguinte merece resposta', () => {
  assert.equal(conversaJaAcabou(conversa(['eu', 'Posso deixar quinta às 10h com sinal de R$ 50. Combinado?'], ['ele', 'Sim, obrigada'], ['eu', 'Já já te mando a chave'], ['ele', 'Ok'])), false);
  // limite: a proposta que o reconhecedor de oferta não enxerga («Quinta às 10h com sinal de R$ 50. Combinado?») ainda conta como recado
});

test('conversaJaAcabou: o nosso bloco tem número (hora por extenso, valor, data) — é proposta, o «ok» é resposta (sênior, 4ª revisão)', () => {
  for (const nossa of ['Consegui! Separei quinta às 10 horas pra você', 'Tenho vaga às 9 da manhã', 'O sinal fica R$ 50. Fico no aguardo', 'Fica para o dia 18. Fico no aguardo']) {
    assert.equal(conversaJaAcabou(conversa(['eu', 'O valor é R$ 350.'], ['ele', 'Ok'], ['eu', nossa], ['ele', 'Ok'])), false, nossa);
  }
});

test('conversaJaAcabou: o nosso bloco fala de hora («Separei quinta às 10h…», «Te espero quinta às 10h») — o «tá bem» é resposta', () => {
  assert.equal(conversaJaAcabou(conversa(['eu', RECADO], ['ele', 'Obrigada'], ['eu', 'Separei quinta às 10h. Fico no aguardo'], ['ele', 'Tá bem'])), false);
  assert.equal(conversaJaAcabou(conversa(['eu', RECADO], ['ele', 'Obrigada'], ['eu', 'Por nada! Te espero quinta às 10h'], ['ele', 'Tá bem'])), false);
  // a confirmação com hora no bloco de ANTES é o fecho normal: «obrigada» → despedida → «🙏» fica sem resposta
  assert.equal(conversaJaAcabou(conversa(['eu', 'Consulta confirmada para quinta às 10h ✅'], ['ele', 'Obrigada'], ['eu', 'Por nada! Qualquer coisa é só me chamar'], ['ele', '🙏'])), true);
});

// ── a muleta «combinado?» no MEIO da despedida (conversa 3799, caixa 10, 12/12/2026) ──────────────────────

const DESPEDIDA_3799 = 'Por nada, Claudenir! 😊 Fico feliz em ajudar. Qualquer coisa antes de segunda é só me chamar, combinado? Melhoras, viu! 💙';
const CONFIRMACAO_3799 = '✅ Agendamento confirmado, Claudenir!\n\n📍 Rua C, 455-A, Sala 101 — Parauapebas/PA';

test('conversaJaAcabou: a despedida real da conversa 3799 («…é só me chamar, combinado? Melhoras») — o «Obrigada» seguinte fica sem resposta', () => {
  assert.equal(conversaJaAcabou(conversa(['eu', CONFIRMACAO_3799], ['ele', 'Muito obrigado'], ['eu', DESPEDIDA_3799], ['ele', 'Obrigada'])), true);
});

test('conversaJaAcabou: a muleta no meio só destrava a despedida — o resto da regra segue igual (pergunta de verdade, número, equipe, conteúdo, janela)', () => {
  const com = (nossa: string, dele = 'Obrigada') => conversaJaAcabou(conversa(['eu', CONFIRMACAO_3799], ['ele', 'Muito obrigado'], ['eu', nossa], ['ele', dele]));
  // continuam sendo PERGUNTA (a Sofia responde): consentimento, dado, pergunta aberta, e a muleta junto de uma pergunta de verdade
  for (const nossa of [
    'Por nada! Te mando o Pix amanhã cedo, pode ser? Melhoras!',
    'Por nada! Qualquer coisa é só me chamar, tá bom? Melhoras!',
    'Por nada! Qualquer coisa é só me chamar, tudo bem? Melhoras!',
    'Por nada! Seu nome é Claudenir, certo? Melhoras!',
    'Por nada! Quer que eu veja outro dia, combinado? Qual dia fica melhor pra você?',
    'Por nada! O consultório está fechado? Melhoras!',
    'Por nada! Você está combinado? Melhoras!',
    // muleta como ÚLTIMA coisa depois de vírgula é pergunta de verdade (review): o pedido fica sem resposta se calar
    'Por nada! Me manda seu CPF aqui, combinado?',
    'Por nada! Te mando sexta os horários, combinado?',
    'Por nada! Posso te ligar amanhã, beleza? 🙏',
  ]) assert.equal(com(nossa), false, nossa);
  // número continua proposta; fala da equipe e conteúdo do paciente também
  assert.equal(com('Por nada! Te espero segunda às 8h, combinado? Melhoras!'), false);
  assert.equal(com(DESPEDIDA_3799, 'Obrigada, e o endereço?'), false);
  assert.equal(com(DESPEDIDA_3799, 'Obrigada, mas posso remarcar?'), false);
  assert.equal(com(DESPEDIDA_3799, 'Não'), false);
  const daEquipe = conversa(['eu', CONFIRMACAO_3799], ['ele', 'Muito obrigado'], ['eu', DESPEDIDA_3799], ['ele', 'Obrigada']);
  daEquipe[2]!.daEquipe = true;
  assert.equal(conversaJaAcabou(daEquipe), false, 'da equipe: responde');
  const tarde = conversa(['eu', CONFIRMACAO_3799], ['ele', 'Muito obrigado'], ['eu', DESPEDIDA_3799], ['ele', 'Obrigada']);
  tarde[3]!.em = new Date(tarde[2]!.em.getTime() + JANELA_ENCERRAMENTO_MS + 1000);
  assert.equal(conversaJaAcabou(tarde), false, 'passou de 15 min');
  // mais de uma muleta, ou muleta com emoji/quebra de linha, também libera
  assert.equal(com('Por nada!\nFechado? 💙 Qualquer coisa me chama. Beleza? 🙏'), true);
  assert.equal(com('Por nada! Combinado? Beleza?'), true, 'duas muletas seguidas');
  assert.equal(com('Por nada! Qualquer coisa me chama. Combinado? 💙'), true, 'muleta no fim depois de ponto, como na regra do envio');
  // sem a muleta, a despedida de sempre continua valendo
  assert.equal(com('Por nada, Claudenir! 😊 Qualquer coisa é só me chamar. Melhoras, viu! 💙'), true);
});

test('semMuletaParaProcurarPergunta: tira só as quatro palavras da muleta, a frase inteira entre pontuação', () => {
  assert.equal(semMuletaParaProcurarPergunta(DESPEDIDA_3799).includes('?'), false);
  assert.equal(semMuletaParaProcurarPergunta('Me avisa, beleza? 🙏 E o Pix, blz?'), 'Me avisa, beleza 🙏 E o Pix, blz?', 'a última, depois de vírgula, é pergunta');
  assert.equal(semMuletaParaProcurarPergunta('Me avisa. Combinado? 🙏'), 'Me avisa. Combinado 🙏');
  for (const t of ['Pode ser?', 'Tá bom?', 'Tudo bem?', 'Ok?', 'Certo?', 'Tá?', 'Está tudo combinado?', 'O consultório está fechado?', 'Você gostou da beleza?', 'Qual fechado?']) {
    assert.equal(semMuletaParaProcurarPergunta(t), t, t);
  }
  // o conjunto de palavras é o MESMO de semPerguntaMuletaNoFim (nenhuma palavra nova)
  for (const w of ['Combinado', 'Fechado', 'Beleza', 'Blz']) {
    assert.notEqual(semPerguntaMuletaNoFim(`Me avisa. ${w}?`), `Me avisa. ${w}?`, w);
    assert.equal(semMuletaParaProcurarPergunta(`Me avisa, ${w}? Melhoras!`).includes('?'), false, w);
  }
});

test('conversaJaAcabou: o paciente SÓ agradeceu — o «?» da nossa fala de antes («…chega 15 minutos antes, tá?») não deixa nada em aberto; horário oferecido ou «ok/sim» junto do obrigado, sim', () => {
  const tag = 'Agendamento confirmado, Claudenir! Chega uns 15 minutos antes, tá? Te esperamos! 💙';
  const com = (antes: string, p1: string, p2 = 'Obrigada') => conversaJaAcabou(conversa(['eu', antes], ['ele', p1], ['eu', DESPEDIDA_3799], ['ele', p2]));
  assert.equal(com(tag, 'Muito obrigado'), true);
  assert.equal(com(tag, 'Obrigada pelo atendimento'), true);
  assert.equal(com(tag, 'Valeu 🙏'), true);
  // junto do agradecimento há resposta/aceite → o «?» da fala de antes vale (a regra do Kommo, igual à main)
  for (const p1 of ['Ok obrigado', 'Sim, obrigada', 'Tá bom, obrigada', 'Beleza, valeu', 'Obrigada, e o endereço?', 'Obrigada, não', '🙏', 'Ok']) assert.equal(com(tag, p1), false, p1);
  // pergunta que pede dado, confirma dado, pede consentimento ou fecha a fala NÃO é cortesia, mesmo com «Muito obrigado» (review, 2 rodadas)
  for (const antes of [
    'Qual o seu nome completo?', 'Me passa seu nome completo, por favor? Qual?', 'Seu CPF?', 'Posso reservar o horário pra você, pode ser?', 'Tá bom? Me manda o nome completo, por favor. Qual o seu telefone?',
    'Me manda seu CPF, ok?', 'Posso reservar essa vaga pra você, tá?', 'Posso te enviar o orçamento por aqui, tá?', 'Deixei anotado: Maria Silva. Certo?', 'Tudo certo? Me confirma o nome?', 'Qualquer dúvida é só chamar, né?',
    'Te esperamos, viu?', 'Você conseguiu abrir o link https://dr.com.br/agendar?',
  ]) assert.equal(com(antes, 'Muito obrigado'), false, antes);
  // cortesia com MAIS TEXTO depois (a de 3799): tá? / né? / viu? e as muletas
  for (const antes of ['Chega uns 15 minutos antes, tá? Te esperamos! 💙', 'Te esperamos, viu? Até segunda!', 'Qualquer dúvida é só chamar, né? Estamos aqui 💙', 'Qualquer coisa é só chamar, combinado? Até segunda!']) assert.equal(com(antes, 'Muito obrigado'), true, antes);
  assert.equal(com('Chega uns 15 minutos antes, tá? Te esperamos! 💙', 'Grato'), true);
  assert.equal(com('Chega uns 15 minutos antes, tá? Te esperamos! 💙', 'Agradeço'), true);
  // oferta de horário na fala de antes continua valendo, mesmo com «Muito obrigado»
  assert.equal(com('Tenho quinta às 10h livre. Quer? Tá?', 'Muito obrigado'), false);
  assert.equal(com('Posso reservar quinta às 10h pra você, tá?', 'Obrigado'), false);
  // sem «?» na de antes nada muda, e o que vem depois continua valendo (turno atual com conteúdo, bloco nosso com «?» de verdade)
  assert.equal(com('Agendamento confirmado! Até segunda.', 'Muito obrigado'), true);
  assert.equal(com(tag, 'Muito obrigado', 'Obrigada, posso levar meu irmão?'), false);
  assert.equal(conversaJaAcabou(conversa(['eu', tag], ['ele', 'Muito obrigado'], ['eu', 'Por nada! Quer que eu veja os horários de outro dia?'], ['ele', 'Obrigada'])), false);
});

test('conversaJaAcabou: o «?» de um link (mapa da confirmação) não é pergunta — nas regras 2 e 4', () => {
  const mapa = 'Como chegar: https://www.google.com/maps/search/?api=1&query=Rua+C%2C+455-A';
  // regra 4: a confirmação do agendamento traz o mapa; o paciente só agradeceu e a Sofia só se despediu
  assert.equal(conversaJaAcabou(conversa(['eu', `Agendamento confirmado, Claudenir! ${mapa}\nChega uns 15 minutos antes, tá? Te esperamos! 💙`], ['ele', 'Muito obrigado'], ['eu', DESPEDIDA_3799], ['ele', 'Obrigada'])), true);
  assert.equal(conversaJaAcabou(conversa(['eu', `Seu endereço: ${mapa}`], ['ele', 'Ok obrigada'], ['eu', DESPEDIDA], ['ele', 'Tá bem'])), true);
  assert.equal(conversaJaAcabou(conversa(['eu', RECADO], ['ele', 'Ok obrigada'], ['eu', 'Por nada! Qualquer coisa é só chamar. https://maps.example.com/search/?api=abc&query=Rua'], ['ele', 'Tá bem'])), false, 'regra 2: link com «?» na nossa despedida segue barrando, como na main');
  assert.equal(conversaJaAcabou(conversa(['eu', RECADO], ['ele', 'Ok obrigada'], ['eu', `Por nada! Qualquer coisa é só chamar. ${mapa}`], ['ele', 'Tá bem'])), false, 'número no link: igual à main');
  // a pergunta colada no link (com emoji, aspas) continua pergunta, na regra 2 e na 4
  for (const fim of ['https://dr.com.br/agendar?', 'https://dr.com.br/agendar?💙', '("https://dr.com.br/agendar?")']) {
    assert.equal(conversaJaAcabou(conversa(['eu', RECADO], ['ele', 'Ok obrigada'], ['eu', `Por nada! Conseguiu abrir ${fim}`], ['ele', 'Tá bem'])), false, fim);
    assert.equal(conversaJaAcabou(conversa(['eu', `Conseguiu abrir ${fim}`], ['ele', 'Ok obrigada'], ['eu', DESPEDIDA], ['ele', 'Tá bem'])), false, fim);
  }
  // pergunta de verdade junto do link continua pergunta
  assert.equal(conversaJaAcabou(conversa(['eu', RECADO], ['ele', 'Ok obrigada'], ['eu', `Por nada! ${mapa} Qual o seu nome?`], ['ele', 'Tá bem'])), false);
  assert.equal(conversaJaAcabou(conversa(['eu', `Seu endereço: ${mapa} Qual o seu nome?`], ['ele', 'Muito obrigado'], ['eu', DESPEDIDA_3799], ['ele', 'Obrigada'])), false);
});

// sênior, 12/12 (1ª reprovação do #812): sondas com texto inventado — o ramo calava paciente que ainda precisava de algo
test('conversaJaAcabou: o «?» se procura MENSAGEM POR MENSAGEM — duas mensagens nossas seguidas não viram «mais texto depois»', () => {
  const F = (nossa: boolean, texto: string, min: number) => ({ nossa, texto, em: new Date(h0.getTime() + min * 60_000) });
  // regra 2: pedido com muleta na 1ª mensagem, «Melhoras!» na 2ª
  assert.equal(conversaJaAcabou([F(true, 'Tudo certo por aqui.', 0), F(false, 'Muito obrigado', 1), F(true, 'Por nada! Me manda seu CPF aqui, combinado?', 2), F(true, 'Melhoras! 💙', 2.1), F(false, 'Tá bem', 3)]), false);
  // regra 4: «tá?» no fim da 1ª mensagem, «Te esperamos!» na 2ª
  assert.equal(conversaJaAcabou([F(true, 'Posso reservar essa vaga pra você, tá?', 0), F(true, 'Te esperamos!', 0.1), F(false, 'Muito obrigado', 1), F(true, 'Por nada! Até mais 💙', 2), F(false, 'Obrigada', 3)]), false);
  // a conversa 3799 (muleta e cortesia DENTRO da mesma mensagem) continua calando, mesmo em duas mensagens
  assert.equal(conversaJaAcabou([F(true, 'Agendado! Chega uns 15 minutos antes, tá? Te esperamos! 💙', 0), F(true, 'Como chegar: https://x.com/maps/?api=1', 0.1), F(false, 'Muito obrigado', 1), F(true, DESPEDIDA_3799, 2), F(false, 'Obrigada', 3)]), true);
});

test('conversaJaAcabou: a muleta da regra 2 só vale depois de um agradecimento PURO — «Sim»/«Ok obrigada» antes aceitou uma proposta e o «Ok» seguinte merece resposta', () => {
  const c = (p1: string, nossa: string, turno = 'Ok') => conversaJaAcabou(conversa(['eu', 'Consegui encaixar você.'], ['ele', p1], ['eu', nossa], ['ele', turno]));
  for (const p1 of ['Sim', 'Ok', 'Ok obrigada', 'Sim, obrigada', 'Beleza, valeu']) assert.equal(c(p1, 'Posso confirmar então, combinado? Assim garanto a vaga.'), false, p1);
  assert.equal(c('Muito obrigado', 'Por nada! Qualquer coisa é só chamar, combinado? Melhoras 💙', 'Obrigada'), true);
  // sem muleta, a regra 2 de sempre (a main)
  assert.equal(c('Ok obrigada', 'Por nada! Qualquer coisa é só chamar 💙'), true);
});

test('conversaJaAcabou: «tá/né/viu» é cortesia só DEPOIS DE VÍRGULA — no começo de frase é pergunta', () => {
  const c = (antes: string) => conversaJaAcabou(conversa(['eu', antes], ['ele', 'Muito obrigado'], ['eu', 'Por nada! Até mais 💙'], ['ele', 'Obrigada']));
  for (const antes of ['Oi! Viu? Te mandei o orçamento acima', 'Tá? Me confirma o nome depois', 'Né? Te mando amanhã']) assert.equal(c(antes), false, antes);
  assert.equal(c('Chega uns 15 minutos antes, tá? Te esperamos! 💙'), true);
  assert.equal(c('Te esperamos, viu? Até segunda!'), true);
});
