/**
 * A leitura da resposta a um disparo. As falas são as REAIS dos 63 que responderam aos disparos da Magalhães até 07/12/2026 (sem telefone),
 * mais as do paciente que a leitura NÃO pode pegar: etiqueta errada tira gente real da lista.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lerRespostaDeDisparo } from './resposta.js';

const U200E = '‎'; // o WhatsApp Business põe esta marca invisível antes da saudação automática

test('mensagem automática de empresa → automatica (as vistas nas ondas 1, 2 e 3)', () => {
  const reais = [
    `${U200E}Ronilsa Maria agradece seu contato. Como podemos ajudar?`,
    `${U200E}Adriana Origginal Auto Center agradece seu contato. Como podemos ajudar?😊😉`,
    '```Olá,  Agradecemos por entrar em contato com a TOLEDO FIBRA.   Para tratar de assuntos referente a: (FINANCEIRO, SUPORTE, SAC ou  DÚVIDAS). Entre em contato com nosso canal```',
    `${U200E}Climed agradece o seu contato, como podemos ajudar?`,
    'Olá,😃 Sou a Aline da equipe comercial da Aranet Ananás e Araguaina. Para agilizar seu atendimento, digite: 🔹*CPF do assinante*',
    'Olá! 👋 Você entrou em contato com o *Carijó Assados* estamos *fechandos* no momento! Nossos *horários* de funcionamento são:',
    'Seja bem vindo a  *Assistência  Técnica da Dona Lú Purificadores*🌏💧',
    'Olá! Seja bem-vindo (a) à Equipe Psicossocial da CEPEMA de Araguaína.  Recebemos sua mensagem e, em breve, um membro da nossa equipe realizará o atendimento.',
    '🌸 Olá! Seja muito bem-vinda à Clínica do Bem-Estar!    Deseja  um horário? Quem sabe temos ainda  horários disponíveis para esta semana.',
    'Olá Cliente seja bem vindo(a) ao @almocodalu_araguaina 🥰     EM QUE PODEMOS AJUDAR???👩🏼‍🍳',
    `${U200E}Laluh estética e salão agradece seu contato. Como podemos ajudar? Adiante o assunto para agilizarmos seu atendimento.`,
    '👋🏾 Olá, tudo bem?   ⏳ Nosso horário de atendimento é de segunda a sexta apenas com hora marcada.  🔴SERVIÇOS REALIZADOS:',
  ];
  for (const t of reais) assert.equal(lerRespostaDeDisparo(t), 'automatica', t.slice(0, 50));
});

test('outros jeitos de a empresa se anunciar', () => {
  for (const t of ['Esta é uma mensagem automática. Retornaremos em breve.', 'Mensagem automática, não responda', 'Estamos fechados no momento, voltamos amanhã', 'Digite 1 para falar com o financeiro', 'Em breve um atendente vai falar com você', 'Foi engano mesmo, perdão pelo incômodo', 'Número errado', 'Você errou o número', 'Bom dia, foi engano, desculpa', 'Esse número está errado']) {
    assert.equal(lerRespostaDeDisparo(t), 'automatica', t);
  }
});

test('botão que quer conversar → botao (rótulos dos modelos aprovados e dos novos)', () => {
  for (const t of ['Quero saber mais', 'quero saber mais', ' Quero saber mais. ', 'QUERO SABER MAIS!', 'Quero saber meu direito', 'Sim, quero uma análise', 'Sim, quero uma analise', 'Conheço alguém']) {
    assert.equal(lerRespostaDeDisparo(t), 'botao', t);
  }
});

test('gente de verdade NUNCA é lida como automática nem como botão', () => {
  const gente = [
    'Boa tarde',
    'Bom dia',
    'Quem é',
    'Como você achou meu contato?',
    'Mas foi porque chegou primeiro no meu celular',
    'Olá! Tenho interesse e queria mais informações, por favor.',
    'Olá, vim pelo site e gostaria de mais informações.',
    'Para receber retroativo inss',
    'Eu sou aposentada.',
    'Não tenho benefício',
    'Não meu amigo não tenho esse pomblema não',
    'Sair',
    '.',
    '🛍️',
    '',
    'Quero saber mais sobre o meu benefício que foi cortado em março', // pergunta dele, não o botão
    'Seja bem-vindo? Quem é você?', // «seja bem-vindo» sem «a/ao» no fim não é saudação de empresa
    'Meu horário de atendimento no INSS é amanhã',
    'Obrigado pelo contato, vou pensar',
    'Isso é mensagem automática?',
    'Esta mensagem é automática?',
    'Vocês estão fechando a unidade?',
    'Estamos fechando o contrato hoje, tudo certo',
    'Não foi engano, eu pedi essa informação',
    // os casos que o sênior reproduziu (PR 615): pergunta, «não» em qualquer ponto, condicional e engano de OUTRA coisa
    'É número errado?',
    'Você errou o número?',
    'Não é o número errado não, sou eu mesma',
    'Se for número errado me avisa',
    'mandei a foto errada, foi engano',
    'Foi engano? Não entendi',
    'Foi engano não, eu pedi sim',
    'Não é número errado, sou eu mesmo',
  ];
  for (const t of gente) assert.equal(lerRespostaDeDisparo(t), null, t);
  assert.equal(lerRespostaDeDisparo(null), null);
  assert.equal(lerRespostaDeDisparo(undefined), null);
});

test('botão que RECUSA não é «Respondeu disparo»', () => {
  for (const t of ['Não é comigo', 'Agora não', 'Não conheço', 'Não quero']) assert.equal(lerRespostaDeDisparo(t), null, t);
});

test('gente que começa negando não é a frase pronta de uma empresa', () => {
  for (const t of ['Não, você entrou em contato com a pessoa errada, estamos fechados pra isso', 'Não agradeço o contato, para de mandar']) assert.equal(lerRespostaDeDisparo(t), null, t);
  assert.equal(lerRespostaDeDisparo('Climed agradece o seu contato, como podemos ajudar?'), 'automatica');
});
