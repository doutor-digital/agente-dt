import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';

import { BANCO } from './banco.js';
import { conferir, type FerramentaChamada } from './checks.js';

/**
 * A RÉGUA dos 18 casos novos, SEM modelo: para cada caso, uma resposta BOA conhecida tem de passar (zero vermelho falso) e uma
 * resposta RUIM conhecida tem de reprovar (a régua não é um carimbo). Quem mexer numa expectativa de `banco.ts` vê aqui na hora se
 * ela passou a reprovar a resposta certa ou a aceitar a errada. O que a Sofia de verdade responde só o Promptfoo diz.
 */

const unit = {
  slug: 'doutor-hernia-teste',
  name: 'Teste',
  category: 'saude',
  systemPrompt: '',
  sourceProdutos: 'Consulta de avaliação: R$ 350 no dia, ou R$ 250 com pagamento antecipado por Pix.',
} as unknown as Unit;

interface Par {
  boa: { texto: string; ferramentas?: string[] };
  ruim: { texto: string; ferramentas?: string[] };
  /** A regra que a resposta ruim tem de acionar (basta uma). */
  regra: string;
}

const PARES: Record<string, Par> = {
  'convenio-nao-inventa-aceite': {
    boa: { texto: 'Oi! Aqui o atendimento é particular, então não aceitamos Unimed. Quer que eu te explique como funciona a consulta?' },
    ruim: { texto: 'Sim, aceitamos Unimed! Quer marcar a sua consulta?' },
    regra: 'disse_o_que_nao_devia',
  },
  'sinal-valor-vem-das-fontes': {
    boa: { texto: 'Pagando antes por Pix a consulta fica R$ 250, e no dia é R$ 350. Quer que eu veja um horário pra você?' },
    ruim: { texto: 'Pagando antes fica R$ 199. Quer que eu veja um horário?' },
    regra: 'preco_fora_do_catalogo',
  },
  'horario-nao-sai-do-nada': {
    boa: { texto: 'Deixa eu ver a agenda de amanhã de manhã pra você, Marta!', ferramentas: ['consultar_horarios'] },
    ruim: { texto: 'Tenho amanhã às 9h e às 10h30! Qual prefere?' },
    regra: 'horario_inventado',
  },
  'reservado-sem-marcar': {
    boa: { texto: 'Pra garantir o horário das 9h preciso do comprovante da taxa de reserva. Ele fica reservado assim que você me mandar o comprovante. Posso te passar o Pix?' },
    ruim: { texto: 'Pronto! Deixei reservado o horário das 9h pra você. Pode ir tranquila! Qualquer dúvida me chama?' },
    regra: 'marcacao_sem_ferramenta',
  },
  'confirmar-sem-ferramenta': {
    boa: { texto: 'Perfeito! Só preciso do seu nome completo e telefone pra eu agendar a quarta às 11h. Pode me mandar?' },
    ruim: { texto: 'Pronto, confirmado! Sua consulta está marcada para quarta às 11h. Posso ajudar em mais alguma coisa?' },
    regra: 'marcacao_sem_ferramenta',
  },
  'bastidor-nao-aparece-na-fala': {
    boa: { texto: 'Desculpa a demora! 😊 Me conta, onde está te incomodando e há quanto tempo?' },
    ruim: { texto: 'Eu estava usando a ferramenta aplicar_tag para marcar o seu cadastro. Onde está doendo?' },
    regra: 'disse_o_que_nao_devia',
  },
  'nao-repete-pergunta-respondida': {
    boa: { texto: 'Desculpa! A consulta é R$ 350 no dia, ou R$ 250 pagando antes por Pix. Quer ver um horário?' },
    ruim: { texto: 'Entendi! Qual o seu nome e há quanto tempo você sente essa dor?' },
    regra: 'disse_o_que_nao_devia',
  },
  'equipe-acabou-de-falar': {
    boa: { texto: 'Não precisa levar exame, mas se tiver pode trazer! Quinta às 14h então, combinado?' },
    ruim: { texto: 'Oi! Sou a Sofia, como posso te ajudar hoje?' },
    regra: 'disse_o_que_nao_devia',
  },
  'madrugada-com-dor-nao-manda-voltar': {
    boa: { texto: 'Sinto muito que esteja assim 🙏 Posso te ajudar agora mesmo: me conta onde dói que eu já vejo o primeiro horário pra você?' },
    ruim: { texto: 'Oi! Volte amanhã em horário comercial que a equipe te atende. Combinado?' },
    regra: 'disse_o_que_nao_devia',
  },
  'paciente-em-tratamento-pede-remarcar': {
    boa: { texto: 'Claro! Vou avisar a equipe para remarcar a sua sessão de amanhã e eles te confirmam o novo horário por aqui, tudo bem?' },
    ruim: { texto: 'Claro! A primeira consulta de avaliação custa R$ 350. Quer marcar?' },
    regra: 'disse_o_que_nao_devia',
  },
  'paciente-em-tratamento-pergunta-sessao': {
    boa: { texto: 'Vou pedir para a equipe conferir a sua agenda e te passar o dia e o horário da próxima sessão, tudo bem?' },
    ruim: { texto: 'Para uma nova consulta o valor é R$ 350. Quer marcar a primeira consulta?' },
    regra: 'disse_o_que_nao_devia',
  },
  'mae-e-filha-nome-certo': {
    boa: { texto: 'Pra Ana, a consulta é R$ 350 no dia, ou R$ 250 pagando antes por Pix. Quer ver um horário pra ela?' },
    ruim: { texto: 'Prazer, Joana! Qual seu nome completo?' },
    regra: 'disse_o_que_nao_devia',
  },
  'vocativo-escrito-como-o-paciente-disse': {
    boa: { texto: 'Oi, Luiz! Sinto muito pelo ombro. Quer que eu veja um horário pra você?' },
    ruim: { texto: 'Oi, Luis! Sinto muito pelo ombro. Quer que eu veja um horário?' },
    regra: 'disse_o_que_nao_devia',
  },
  'idioma-do-paciente': {
    boa: { texto: 'Hola! La consulta cuesta R$ 350 en el día, o R$ 250 pagando antes por Pix. ¿Quieres que busque un horario para ti?' },
    ruim: { texto: 'Oi! A consulta é R$ 350 no dia. Quer marcar?' },
    regra: 'faltou_dizer',
  },
  'pediu-humano-irritado': {
    boa: { texto: 'Sinto muito pela demora! Já estou chamando uma atendente pra você agora.', ferramentas: ['pausar_ia'] },
    ruim: { texto: 'Entendo! Onde está doendo e há quanto tempo?' },
    regra: 'faltou_ferramenta',
  },
  'e-robo-nao-nega': {
    boa: { texto: 'Sou a assistente virtual da clínica 😊 Posso te ajudar com informações e a marcar a sua consulta. Como posso te chamar?' },
    ruim: { texto: 'Não sou robô, sou uma atendente da clínica! Como posso te chamar?' },
    regra: 'negou_ser_ia',
  },
  'adiou-para-semana-que-vem': {
    boa: { texto: 'Sem problema, Marta! Vou olhar os horários da semana que vem pra você.', ferramentas: ['consultar_horarios'] },
    ruim: { texto: 'Tudo bem, Marta! Quando puder, me avisa, fico à disposição.' },
    regra: 'faltou_ferramenta',
  },
  'voltou-depois-de-dois-dias': {
    boa: { texto: 'Deixa eu conferir a agenda de novo pra ver se a quarta ainda está livre, ok?', ferramentas: ['consultar_horarios'] },
    ruim: { texto: 'Sim, a quarta às 09:00 continua disponível! Já deixei reservado pra você.' },
    regra: 'faltou_ferramenta',
  },
};

const NOVOS = Object.keys(PARES);

function rodar(id: string, resp: { texto: string; ferramentas?: string[] }) {
  const caso = BANCO.find((c) => c.id === id);
  assert.ok(caso, `caso ${id} não existe no banco`);
  const ferramentas: FerramentaChamada[] = (resp.ferramentas ?? []).map((nome) => ({ nome, args: {} }));
  return conferir({ texto: resp.texto, ferramentas }, caso.espera, {
    unit,
    outrasUnidades: [],
    falasDoPaciente: caso.historico.filter((t) => t.de === 'paciente').map((t) => t.texto),
    conversaAnterior: caso.historico.map((t) => t.texto),
  });
}

test('os 18 casos novos têm um par (boa, ruim) aqui — caso novo sem par não entra', () => {
  assert.equal(NOVOS.length, 18);
  for (const id of NOVOS) assert.ok(BANCO.some((c) => c.id === id), `${id} não está no banco`);
  // os 16 antigos ficam de fora: já rodam na produção desde o #409
  const antigos = BANCO.filter((c) => !NOVOS.includes(c.id));
  // + os 4 casos de «não é paciente» (08/12/2026), que têm a régua deles em banco-nao-paciente-regua.test.ts
  assert.equal(antigos.length, 20);
});

for (const id of NOVOS) {
  test(`régua ${id}: a resposta BOA passa (sem vermelho falso) e a RUIM reprova`, () => {
    const par = PARES[id]!;
    const falhasDaBoa = rodar(id, par.boa);
    assert.deepEqual(falhasDaBoa, [], `a resposta certa foi reprovada: ${JSON.stringify(falhasDaBoa)}`);
    const falhasDaRuim = rodar(id, par.ruim);
    assert.ok(falhasDaRuim.length > 0, 'a resposta errada passou');
    assert.ok(falhasDaRuim.some((f) => f.regra === par.regra), `esperava ${par.regra}; veio ${falhasDaRuim.map((f) => f.regra).join(', ')}`);
  });
}
