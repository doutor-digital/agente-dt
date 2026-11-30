import { test } from 'node:test';
import assert from 'node:assert/strict';

import { cortarAberturaMetanarrativa, detectarVazamento } from './vazamento.js';

// ── 25–30/11/2026: o plano do turno entregue como fala, em 5 unidades (tabela `messages`, role = 'assistant') ──────
// O detector do main deixou passar os cinco primeiros. Nomes de paciente e de atendente trocados por termos genéricos.
const REAIS = {
  reagiu_com_joinha:
    'A pessoa só reagiu com 👍 à pergunta da equipe sobre a região da dor, sem responder de fato. Vou retomar gentilmente a pergunta.\n\nOi! 😊 Só confirmando: sua dor é mais na região lombar (parte baixa das costas) ou cervical (pescoço)?',
  resposta_nas_fontes:
    'A pergunta dele sobre Unimed já tem resposta nas fontes, vou responder direto, acolher a queixa e puxar o nome. Oiê! 😊 Fico feliz em te ajudar! Aqui o atendimento é particular (não fechamos com Unimed).',
  nome_de_verdade:
    'O nome que veio não parece um nome de verdade, então vou seguir sem registrar por enquanto e focar em te ajudar. Me conta: onde você sente a dor e há quanto tempo isso vem incomodando? 😊',
  lead_frio:
    'Esse padrão de mensagens repetidas (links de vídeo sem nenhuma resposta às perguntas de triagem) já foi marcado como lead frio anteriormente. Vou manter o atendimento tentando uma última vez de forma leve.',
  esta_repetindo:
    'Ela está repetindo a mensagem inicial, vou retomar de onde paramos sem repetir a pergunta de valor, focando na queixa. Oi! 😊 Então, já te passei os valores certos ali em cima, viu?',
  // este já era pego pelo main; fica como guarda
  chamada_precipitada:
    'Essa chamada de horários foi precipitada, ainda não entendi a queixa. Vou responder corretamente primeiro. Claro, já te explico tudo! Antes, me conta: onde é a sua dor e há quanto tempo ela começou?',
  // achado na varredura de 30 dias ao testar o padrão "nas fontes"
  nao_esta_nas_fontes:
    'Essa é uma pergunta sobre concorrência/outros fornecedores, que não está nas minhas fontes e não faz sentido eu responder — vou seguir com o atendimento.',
};

test('as frases reais de 25 a 30/11 são pegas como bastidor', () => {
  for (const [nome, msg] of Object.entries(REAIS)) {
    const v = detectarVazamento(msg);
    assert.ok(v, `${nome} deveria ser pego`);
    assert.equal(v!.tipo, 'bastidor_em_portugues', nome);
  }
});

test('fala de verdade com as mesmas palavras continua passando', () => {
  for (const m of [
    'Oi! 😊 Só confirmando: sua dor é mais na região lombar ou cervical?',
    'Ela pode vir junto com você, sem problema! Vou retomar o horário de quarta às 8h, tudo bem?',
    'A pessoa que vai acompanhar pode entrar na sala também 😊',
    'Entendi! Vou responder direto: aqui o atendimento é particular, a avaliação custa R$ 350.',
    'Sua mãe está repetindo os exercícios em casa? A dor desce para a perna?',
    'Ela está repetindo o exame amanhã? Assim que tiver o resultado, me manda por aqui 😊',
    'O nome do especialista que vai te atender aparece na confirmação 😊',
    'Vou seguir com o seu agendamento então: quarta às 9h, certo?',
    'Pode me dizer seu nome completo? Assim já deixo tudo registrado certinho.',
    'A triagem é feita na própria avaliação, com o especialista 😊',
    // frases normais que a 1ª versão destes padrões seguraria
    'Vou te fazer umas perguntas de triagem rapidinhas, tudo bem?',
    'Desculpa ter ficado sem responder de fato a sua dúvida! A avaliação dura cerca de 1 hora.',
    'Vou puxar o nome dela no sistema e já te confirmo o horário 😊',
    'Ela está repetindo a mesma pergunta várias vezes ao dia? Isso começou quando?',
    'Pode mandar o exame depois, sem repetir a pergunta de valor, já anotei aqui 😊',
    // revisão de 30/11: clínica, advocacia e loja. A versão anterior destes padrões barrava todas
    'Essa informação não está nas minhas fontes, vou confirmar com a equipe e já te retorno 😊',
    'O valor consta nas fontes pagadoras do seu informe de rendimentos.',
    'Essa informação está nas fontes oficiais do INSS, no site gov.br 😊',
    'O defeito está nas fontes de alimentação do notebook, o técnico troca amanhã.',
    'Sem problema! Vou seguir sem registrar seu e-mail então 😊',
    'A empresa te disse "vou seguir sem registrar sua carteira"? Isso é importante para o seu caso.',
    '"Gatinha123" não parece um nome de verdade 😅 como posso te chamar?',
    'Nosso CRM ajuda você a recuperar lead frio e vender mais 😊',
    'O paciente só reagiu bem depois da terceira sessão, cada caso é um caso 😊',
    'O cliente apenas reagiu à agressão, então cabe defesa no processo.',
    'Ela está repetindo a pergunta porque não viu minha resposta, desculpa! Vou responder agora: a consulta dela custa R$ 350 😊',
    'Vou retomar gentilmente o nosso papo: você conseguiu ver os horários que te mandei?',
    'O papel da recepção é acolher a queixa e puxar o nome da ficha.',
  ]) {
    assert.equal(detectarVazamento(m), null, m);
  }
});

test('o corte da abertura não apaga informação do paciente', () => {
  for (const m of [
    'Atendemos Bradesco sim, com reembolso. Já sobre Unimed, essa informação não está nas minhas fontes.\n\nQual dia fica melhor pra você?',
    'Aceitamos cartão em até 6x e temos estacionamento. Sobre o boleto, essa informação não está nas minhas fontes.\n\nVocê prefere manhã ou tarde?',
    'A informação do convênio não está nas minhas fontes, vou confirmar com a equipe 😊\n\nEnquanto isso, me conta: onde é a sua dor?',
    'Combinado, vou seguir sem registrar o e-mail. A consulta inclui avaliação completa com o fisioterapeuta.\n\nVocê prefere manhã ou tarde?',
  ]) {
    assert.equal(cortarAberturaMetanarrativa(m), m);
    assert.equal(detectarVazamento(m), null, m);
  }
});

test('o plano do 👍 sai e a pergunta ao paciente fica inteira', () => {
  const fala = REAIS.reagiu_com_joinha.split('\n\n')[1]!;
  assert.equal(cortarAberturaMetanarrativa(REAIS.reagiu_com_joinha), fala);
});
