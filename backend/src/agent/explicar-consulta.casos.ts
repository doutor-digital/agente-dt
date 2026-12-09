/**
 * Tabelas de frases do «explicar a consulta» nas DUAS direções. Só dados de teste: frases inventadas, nenhuma conversa real.
 * Usadas por `explicar-consulta.test.ts` e por quem quiser rodar a MESMA tabela na main e no ramo (os dois módulos exportam as mesmas funções).
 */

/** Agora (relógio da unidade) nos testes: segunda-feira, 02/11/2026. */
export const AGORA_LOCAL = '2026-11-02T14:22';

const PERGUNTA = 'Qual fica melhor pra você?';
export const OFERTAS = {
  /** duas opções, MESMO dia, MESMO turno */
  mesmoDia: `Tenho quarta-feira, 04/11, às 09h ou às 10h. ${PERGUNTA}`,
  /** MESMO dia, um de manhã e um à tarde */
  manhaETarde: `Tenho quarta-feira, 04/11, às 09h ou às 15h. ${PERGUNTA}`,
  /** MESMO dia, as duas à tarde */
  duasTardes: `Tenho quarta-feira, 04/11, às 14h ou às 16h. ${PERGUNTA}`,
  /** dois dias */
  doisDias: `Tenho terça-feira, 03/11, às 10h ou quinta-feira, 05/11, às 16h. ${PERGUNTA}`,
  /** dois dias, MESMA hora */
  doisDiasMesmaHora: `Tenho quarta-feira, 04/11, às 09h ou quinta-feira, 05/11, às 09h. ${PERGUNTA}`,
  /** hora com minuto */
  comMinuto: `Tenho quarta-feira, 04/11, às 10h15 ou às 15h. ${PERGUNTA}`,
  /** «amanhã» */
  amanha: `Tenho amanhã, às 09h ou às 15h. ${PERGUNTA}`,
  /** UM horário só */
  um: 'Posso reservar quarta-feira, 04/11, às 09h pra você?',
  /** UM horário com botões de confirmar/outro */
  umComBotoes: 'Posso reservar quarta-feira, 04/11, às 09h pra você?\n[[botoes: Confirmar | Outro horário]]',
  /** botões só com o dia */
  botoesDia: 'Qual dia fica melhor pra marcar?\n[[botoes: Terça | Quinta]]',
  /** outra pergunta no fim */
  outraPergunta: 'Tenho quarta-feira, 04/11, às 09h ou às 10h. Você tem convênio?',
} as const;

/** [oferta, fala do paciente, é aceite (escolheu UM horário)?] */
export type CasoDeAceite = [oferta: string, fala: string, espera: boolean];
export const ACEITE: CasoDeAceite[] = [
  // dia ou turno que NÃO separa as opções: não escolhe (o defeito do sênior)
  [OFERTAS.mesmoDia, 'quarta', false],
  [OFERTAS.mesmoDia, 'pode ser quarta', false],
  [OFERTAS.mesmoDia, 'quarta-feira', false],
  [OFERTAS.mesmoDia, 'de manhã', false],
  [OFERTAS.mesmoDia, 'ok, de manhã', false],
  [OFERTAS.mesmoDia, 'pode ser de manhã', false],
  [OFERTAS.mesmoDia, 'à tarde', false],
  [OFERTAS.duasTardes, 'à tarde', false],
  [OFERTAS.duasTardes, 'de tarde, pode ser', false],
  [OFERTAS.duasTardes, 'de manhã', false],
  [OFERTAS.amanha, 'pode ser amanhã', false],
  [OFERTAS.amanha, 'amanhã', false],
  [OFERTAS.doisDiasMesmaHora, '9h', false],
  [OFERTAS.doisDiasMesmaHora, 'às 9', false],
  // dia ou turno que separa: UMA opção sobra
  [OFERTAS.manhaETarde, 'de manhã', true],
  [OFERTAS.manhaETarde, 'à tarde', true],
  [OFERTAS.manhaETarde, 'pode ser de tarde', true],
  [OFERTAS.doisDias, 'quinta', true],
  [OFERTAS.doisDias, 'pode ser terça', true],
  [OFERTAS.doisDias, 'sim, de manhã', true],
  [OFERTAS.doisDias, 'à tarde', true],
  [OFERTAS.doisDias, 'quarta', false],
  [OFERTAS.doisDias, 'terça e quinta', false],
  [OFERTAS.doisDiasMesmaHora, 'quarta', true],
  [OFERTAS.doisDiasMesmaHora, 'quinta às 9', true],
  [OFERTAS.amanha, 'amanhã às 15h', true],
  [OFERTAS.amanha, 'amanhã à tarde', true],
  [OFERTAS.amanha, 'amanhã de manhã', true],
  [OFERTAS.mesmoDia, 'quarta às 9', true],
  [OFERTAS.mesmoDia, 'quarta às 15h', false],
  [OFERTAS.mesmoDia, 'quarta de manhã', false],
  // a hora
  [OFERTAS.mesmoDia, '9h', true],
  [OFERTAS.mesmoDia, 'às 10', true],
  [OFERTAS.mesmoDia, '10 por favor', true],
  [OFERTAS.mesmoDia, '10:00', true],
  [OFERTAS.mesmoDia, 'as 9h00', true],
  [OFERTAS.mesmoDia, '9 e 10', false],
  [OFERTAS.mesmoDia, '15h', false],
  [OFERTAS.mesmoDia, '9h30', false],
  [OFERTAS.comMinuto, '10h15', true],
  [OFERTAS.comMinuto, 'às 10h15, pode ser', true],
  [OFERTAS.comMinuto, '15h', true],
  [OFERTAS.comMinuto, '10h15 e 15h', false],
  [OFERTAS.comMinuto, '10h30', false],
  // a posição
  [OFERTAS.mesmoDia, 'o primeiro', true],
  [OFERTAS.mesmoDia, 'o último', true],
  [OFERTAS.mesmoDia, 'a primeira', true],
  // aceite genérico NÃO escolhe entre duas opções
  [OFERTAS.mesmoDia, 'sim', false],
  [OFERTAS.mesmoDia, 'ok', false],
  [OFERTAS.mesmoDia, 'pode ser', false],
  [OFERTAS.mesmoDia, 'beleza, obrigada', false],
  [OFERTAS.mesmoDia, 'qualquer um', false],
  [OFERTAS.mesmoDia, 'tanto faz', false],
  [OFERTAS.mesmoDia, 'o mais cedo', false],
  [OFERTAS.mesmoDia, 'a segunda', false],
  [OFERTAS.mesmoDia, 'vou ver com meu marido', false],
  [OFERTAS.mesmoDia, 'prefiro outro dia', false],
  // um horário só: o aceite genérico vale; o que não é aceite, não
  [OFERTAS.um, 'sim', true],
  [OFERTAS.um, 'ok', true],
  [OFERTAS.um, 'pode ser', true],
  [OFERTAS.um, 'pode ser quarta', true],
  [OFERTAS.um, '9h', true],
  [OFERTAS.um, '10h', false],
  [OFERTAS.um, 'ok vou ver com meu marido', false],
  [OFERTAS.um, 'certo, obrigado', false],
  [OFERTAS.umComBotoes, 'sim', true],
  [OFERTAS.umComBotoes, 'ok', true],
  [OFERTAS.botoesDia, 'ok', false],
  [OFERTAS.botoesDia, 'terça', true],
  [OFERTAS.botoesDia, 'pode ser quinta', true],
  [OFERTAS.botoesDia, 'terça e quinta', false],
  [OFERTAS.botoesDia, '9h', false],
  [OFERTAS.outraPergunta, 'sim', false],
];

const PAGAMENTO = 'Formas de pagamento: Pix ou cartão em até 3x, com sinal de R$ 50 para reservar.';
const AVALIACAO = 'A avaliação dura 1 hora, com exame físico, testes de movimento e plano de tratamento para o seu caso.';
/** [nome, a ficha, o texto da consulta esperado (null = «não há texto»)] */
export type CasoDeFicha = [nome: string, ficha: string, espera: string | null];
export const FICHAS: CasoDeFicha[] = [
  ['texto na mesma linha, sem instrução', `COMO É A CONSULTA: ${AVALIACAO}\n${PAGAMENTO}\n`, AVALIACAO],
  ['rótulo sozinho, texto embaixo, outro rótulo depois', `COMO É A CONSULTA:\n${AVALIACAO}\n${PAGAMENTO}\n`, AVALIACAO],
  ['rótulo desconhecido «Investimento:» embaixo', `COMO É A CONSULTA:\n${AVALIACAO}\nInvestimento: R$ 250 antecipado no Pix ou R$ 350 no dia.\n`, AVALIACAO],
  ['pagamento embaixo sem dois-pontos', `COMO É A CONSULTA: responda com este texto:\n"${AVALIACAO}"\nPagamento só no Pix, com sinal de R$ 50 para reservar.\n`, AVALIACAO],
  ['«explique que» + pagamento na MESMA linha (com «;» e rótulo em caixa alta)', `COMO É A CONSULTA: se o paciente perguntar, explique que ${AVALIACAO.replace(/\.$/, '')}; FORMAS DE PAGAMENTO: Pix ou cartão, sinal de R$ 50.\n`, AVALIACAO.replace(/\.$/, '')],
  ['«explique que» + rótulo depois do ponto', `COMO É A CONSULTA: se o paciente perguntar, explique que ${AVALIACAO} Formas de pagamento: Pix ou cartão.\n`, AVALIACAO],
  ['«explique que» + travessão e rótulo', `COMO É A CONSULTA: quando o paciente perguntar, explique que ${AVALIACAO.replace(/\.$/, '')} — Pagamento: Pix ou cartão, sinal de R$ 50.\n`, AVALIACAO.replace(/\.$/, '')],
  ['sem instrução, rótulo na mesma linha depois do ponto', `COMO É A CONSULTA: ${AVALIACAO} Valores e sinal: R$ 250 antecipado, sinal de R$ 50.\n`, AVALIACAO],
  ['sem instrução, rótulo em caixa alta na mesma linha', `COMO É A CONSULTA: ${AVALIACAO} FORMAS DE PAGAMENTO: Pix ou cartão.\n`, AVALIACAO],
  ['sem instrução, barra vertical e rótulo', `COMO É A CONSULTA: ${AVALIACAO} | Pagamento: Pix ou cartão.\n`, AVALIACAO],
  ['«Responda:» + texto na mesma linha', `COMO É A CONSULTA: Responda: ${AVALIACAO}\n`, AVALIACAO],
  ['«Responda:» + texto + pagamento na mesma linha', `COMO É A CONSULTA: Responda: ${AVALIACAO} Pagamento: Pix.\n`, AVALIACAO],
  ['frase de pagamento sem rótulo na mesma linha', `COMO É A CONSULTA: ${AVALIACAO} O sinal de R$ 50 é pago no Pix.\n`, AVALIACAO],
  ['texto legítimo com verbo de instrução depois da vírgula', 'COMO É A CONSULTA: A consulta dura 1 hora, fale à vontade sobre a sua dor, o especialista escuta e examina com calma.\n', 'A consulta dura 1 hora, fale à vontade sobre a sua dor, o especialista escuta e examina com calma.'],
  ['texto legítimo com dois-pontos no meio (não é rótulo)', 'COMO É A CONSULTA:\nA avaliação dura 1 hora: conversa sobre a dor, exame físico e plano de tratamento.\nO especialista explica tudo em linguagem simples.\n\nFormas de pagamento: Pix.', 'A avaliação dura 1 hora: conversa sobre a dor, exame físico e plano de tratamento.\nO especialista explica tudo em linguagem simples.'],
  ['texto legítimo com «hora» e «tratamento» na mesma linha', `COMO É A CONSULTA: ${AVALIACAO}`, AVALIACAO],
  ['só a instrução, sem conteúdo', `COMO É A CONSULTA: quando o paciente perguntar, explique com calma.\n${PAGAMENTO}\n`, null],
  ['instrução termina em dois-pontos e embaixo vem OUTRO rótulo', `COMO É A CONSULTA: quando o paciente perguntar, responda com este texto:\n${PAGAMENTO}\n`, null],
  ['rótulo sozinho e embaixo só uma linha em caixa alta', 'COMO É A CONSULTA:\nAVALIAÇÃO COMPLETA: conversa, exame físico, testes e plano de tratamento, em cerca de 1 hora de atendimento.\n', null],
  ['texto curto demais', 'COMO É A CONSULTA: Conversa e exame.\n', null],
  ['a ficha não tem o rótulo', `${PAGAMENTO}\n`, null],
];
