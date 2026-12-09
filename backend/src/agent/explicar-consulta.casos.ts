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
  /** duas opções em dois dias, as horas diferentes (quarta 9h, quinta 15h) */
  doisDiasHorasDiferentes: `Tenho quarta-feira, 04/11, às 09h, ou quinta-feira, 05/11, às 15h. ${PERGUNTA}`,
  /** hora com minuto, pergunta «Qual prefere?» */
  comMinutoPrefere: 'Tenho quarta-feira, 04/11, às 10h15 ou às 15h. Qual prefere?',
  /** UM horário e os botões «Pode ser | Prefiro outro» (as duas palavras são resposta, não horário) */
  umComBotoesPodeSer: 'Posso reservar quarta-feira, 04/11, às 09h pra você?\n[[botoes: Pode ser | Prefiro outro]]',
  /** UM horário e «Posso confirmar?» com os botões Confirmar / Outro horário */
  umConfirmar: 'Tenho quarta-feira, 04/11, às 09h. Posso confirmar?\n[[botoes: Confirmar | Outro horário]]',
  /** outra pergunta no fim */
  outraPergunta: 'Tenho quarta-feira, 04/11, às 09h ou às 10h. Você tem convênio?',
} as const;

/** [oferta, fala do paciente, é aceite (escolheu UM horário)?] */
export type CasoDeAceite = [oferta: string, fala: string, espera: boolean];
const U6 = 'Tenho quarta-feira, 04/11, às 09h. Posso reservar pra você?';
const OFERTAS_6 = {
  q: 'Tenho quarta-feira, 04/11, às 09h ou às 15h. Qual fica melhor pra você?',
  q3: 'Tenho quarta-feira, 04/11, às 09h, às 14h ou às 16h. Qual prefere?',
  qq: 'Tenho quarta-feira, 04/11, às 09h, ou quinta-feira, 05/11, às 15h. Qual fica melhor pra você?',
  botaoPodeSer: 'Tenho quarta-feira, 04/11, às 09h ou às 15h. Qual prefere?\n[[botoes: Pode ser | Prefiro outro]]',
  hojeAmanha: 'Tenho hoje às 15h ou amanhã às 15h. Qual prefere?',
  umConfirmarRemarcar: `${U6}\n[[botoes: Confirmar | Remarcar]]`,
  umFechadoOutro: `${U6}\n[[botoes: Fechado | Prefiro outro]]`,
  umPerfeitoCancelar: `${U6}\n[[botoes: Perfeito | Cancelar]]`,
  umComDoisBotoesDeHora: `${U6}\n[[botoes: Quarta 9h | Quinta 10h]]`,
  doisComDoisBotoesDeHora: 'Tenho quarta-feira, 04/11, às 09h ou quinta-feira, 05/11, às 10h. Qual prefere?\n[[botoes: Quarta 9h | Quinta 10h]]',
  botoesDeHoraSemTexto: 'Qual horário prefere?\n[[botoes: Quarta 9h | Quinta 10h]]',
} as const;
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
  // sondas do sênior (3ª e 4ª rodadas) e achados da lista, nos dois sentidos
  [OFERTAS.mesmoDia, 'de manhã', false],
  [OFERTAS.mesmoDia, 'ok, de manhã', false],
  [OFERTAS.mesmoDia, 'pela manhã', false],
  [OFERTAS.mesmoDia, 'manha', false],
  [OFERTAS.mesmoDia, 'MANHÃ', false],
  [OFERTAS.mesmoDia, 'quarta de manhã', false],
  [OFERTAS.mesmoDia, 'quarta pela manhã, pode ser', false],
  [OFERTAS.mesmoDia, 'Quarta', false],
  [OFERTAS.mesmoDia, 'quarta sim', false],
  [OFERTAS.mesmoDia, 'sim, quarta', false],
  [OFERTAS.duasTardes, 'a tarde', false],
  [OFERTAS.duasTardes, 'pode ser a tarde', false],
  [OFERTAS.duasTardes, 'quarta à tarde', false],
  [OFERTAS.mesmoDia, 'dia 04', false],
  [OFERTAS.mesmoDia, 'pode ser dia 4', false],
  [OFERTAS.mesmoDia, '04/11', false],
  [OFERTAS.mesmoDia, 'beleza', false],
  [OFERTAS.mesmoDia, 'ok vou ver com meu marido', false],
  [OFERTAS.mesmoDia, 'às 11', false],
  [OFERTAS.mesmoDia, 'sexta', false],
  [OFERTAS.um, 'ok vou ver', false],
  [OFERTAS.mesmoDia, 'pode ser às 10', true],
  [OFERTAS.mesmoDia, '9:00', true],
  [OFERTAS.mesmoDia, 'Às 9H', true],
  [OFERTAS.mesmoDia, 'as 9', true],
  [OFERTAS.mesmoDia, 'pode ser as 10h', true],
  [OFERTAS.mesmoDia, 'quarta às 10', true],
  [OFERTAS.mesmoDia, 'o segundo', true],
  [OFERTAS.doisDiasHorasDiferentes, 'quinta', true],
  [OFERTAS.doisDiasHorasDiferentes, 'pode ser quinta', true],
  [OFERTAS.doisDiasHorasDiferentes, 'quarta', true],
  [OFERTAS.doisDiasHorasDiferentes, 'à tarde', true],
  [OFERTAS.doisDiasHorasDiferentes, 'de manhã', true],
  [OFERTAS.manhaETarde, 'de manhã', true],
  [OFERTAS.um, 'quarta sim', true],
  [OFERTAS.comMinutoPrefere, '10h15', true],
  [OFERTAS.comMinutoPrefere, 'às 15h', true],
  [OFERTAS.comMinutoPrefere, '15', true],
  [OFERTAS.comMinutoPrefere, '10:15', true],
  [OFERTAS.umComBotoes, 'Confirmar', false], // 12ª rodada: "confirmar" saiu do DECIDE; igual à main
  [OFERTAS.umConfirmar, 'Confirmar', false], // 8ª rodada: era aceite (igual à main; «Posso confirmar?» solto não é aceite)
  [OFERTAS.umConfirmar, 'sim', false], // 8ª rodada: era aceite (igual à main)
  [OFERTAS.manhaETarde, 'o último, de manhã', false],
  [OFERTAS.manhaETarde, 'o primeiro, à tarde', false],
  [OFERTAS.manhaETarde, 'o primeiro, de manhã', true],
  [OFERTAS.manhaETarde, 'o último, à tarde', true],
  [OFERTAS.mesmoDia, 'o primeiro, às 10', false],
  [OFERTAS.mesmoDia, 'o último, às 9', false],
  [OFERTAS.mesmoDia, 'o primeiro, às 9', true],
  [OFERTAS.mesmoDia, 'o primeiro e o último', false],
  [OFERTAS.doisDias, 'o último, terça', false],
  [OFERTAS.doisDias, 'o último, quinta', true],
  [OFERTAS.comMinutoPrefere, '10h15 e 15', false],
  [OFERTAS.comMinuto, '10h15 e 15', false],
  [OFERTAS.mesmoDia, '9 ou 10', false],
  [OFERTAS.umComBotoesPodeSer, 'Pode ser', true],
  [OFERTAS.umComBotoesPodeSer, 'ok vou ver', false],
  [OFERTAS.mesmoDia, 'a segunda', false],
  [OFERTAS.amanha, 'pode ser amanhã', false],
  // 6ª rodada: sondas do sênior (q687) e botões que NÃO são horário («Confirmar», «Remarcar»…): rótulo sem dia, turno ou hora não é opção de horário
  [OFERTAS_6.q, 'o último, às 9', false], [OFERTAS_6.q, 'o primeiro, à tarde', false], [OFERTAS_6.q, 'a última, pela manhã', false], [OFERTAS_6.q, 'o segundo de manhã', false], [OFERTAS_6.q, 'o primeiro de tarde', false],
  [OFERTAS_6.q3, 'o primeiro da tarde', false], [OFERTAS_6.q3, 'o último de manhã', false], [OFERTAS_6.q3, 'à tarde', false], [OFERTAS_6.q3, 'o último', true], [OFERTAS_6.q3, 'o segundo', true],
  [OFERTAS_6.qq, 'o último de quarta', false], [OFERTAS_6.qq, 'o primeiro, quinta', false], [OFERTAS_6.qq, 'o primeiro, quarta', true],
  [OFERTAS_6.q, 'às 9 não dá', false], [OFERTAS_6.q, 'às 9? ok', false], [OFERTAS_6.q, 'pode ser às 9 ou às 15', false], [OFERTAS_6.q, 'qualquer um dos dois', false], [OFERTAS_6.q, 'tanto faz', false],
  [OFERTAS_6.botaoPodeSer, 'Pode ser', false], [OFERTAS_6.hojeAmanha, 'às 15', false], [OFERTAS_6.hojeAmanha, 'hoje às 15', true], [OFERTAS_6.hojeAmanha, 'amanhã', true], [OFERTAS_6.hojeAmanha, 'o primeiro', true],
  [OFERTAS_6.q, 'sim', false], [OFERTAS_6.q, 'ok de manhã não', false], [OFERTAS_6.q, 'manhã não', false], [OFERTAS_6.q, 'de manhã nem pensar', false], [OFERTAS_6.q, 'tarde nao', false],
  [OFERTAS_6.umConfirmarRemarcar, 'Confirmar', false], // 12ª rodada: "confirmar" saiu do DECIDE; igual à main
   [OFERTAS_6.umConfirmarRemarcar, 'Remarcar', false], [OFERTAS_6.umConfirmarRemarcar, 'Cancelar', false], [OFERTAS_6.umConfirmarRemarcar, 'Prefiro outro', false],
  [OFERTAS_6.umConfirmarRemarcar, 'Fechado', true], [OFERTAS_6.umConfirmarRemarcar, 'Perfeito', true], [OFERTAS_6.umConfirmarRemarcar, 'Sim', true],
  [OFERTAS_6.umFechadoOutro, 'Fechado', true], [OFERTAS_6.umPerfeitoCancelar, 'Perfeito', true], [OFERTAS_6.umPerfeitoCancelar, 'Cancelar', false],
  [OFERTAS_6.umComDoisBotoesDeHora, 'Quarta 9h', true], [OFERTAS_6.umComDoisBotoesDeHora, 'Quinta 10h', true],
  [OFERTAS_6.doisComDoisBotoesDeHora, 'Quarta 9h', true], [OFERTAS_6.doisComDoisBotoesDeHora, 'Quinta 10h', true], [OFERTAS_6.doisComDoisBotoesDeHora, 'Confirmar', false],
  [OFERTAS_6.botoesDeHoraSemTexto, 'Quarta 9h', true], [OFERTAS_6.botoesDeHoraSemTexto, 'Quinta 10h', true], [OFERTAS_6.botoesDeHoraSemTexto, 'ok', false],
  // 6ª rodada (sênior): «confirmar» com OUTRO objeto não é pergunta do horário. 11ª rodada: «confirmar» NÃO tem regra própria; vale o que a main já fazia (pergunta com horário/agend/reserv)
  ['Tenho quarta-feira, 04/11, às 09h livre. Posso confirmar se você tem convênio?', 'sim', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Posso confirmar o seu e-mail?', 'sim', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Posso confirmar seu nome completo?', 'pode', false],
  ['Posso confirmar sua consulta?\n[[botoes: Sim | Não]]', 'Sim', false],
  ['Posso confirmar sua consulta?\n[[botoes: Sim | Não]]', 'sim', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Posso confirmar a consulta?', 'sim', false], // 11ª rodada: regra do confirmar retirada; igual à main
  ['Tenho quarta-feira, 04/11, às 09h livre. Posso confirmar a reserva?', 'pode', true],
  ['Tenho quarta-feira, 04/11, às 09h livre. Posso confirmar pra você?', 'sim', false], // 11ª rodada: regra do confirmar retirada; igual à main
  ['Tenho quarta-feira, 04/11, às 09h livre. Posso confirmar o horário?\n[[botoes: Sim | Não]]', 'Sim', true],
  ['Tenho quarta-feira, 04/11, às 09h livre. Você confirma que a dor é na lombar?', 'sim', false],
  // 8ª rodada (sênior): «confirmar» no FIM da pergunta, sem objeto de marcação, não é aceite
  ['Tenho quarta-feira, 04/11, às 09h livre. Seu e-mail é esse mesmo, posso confirmar?', 'sim', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Antes, tem convênio? Posso confirmar?', 'sim', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. O telefone de contato é este mesmo, posso confirmar?', 'sim', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Você vem com acompanhante, posso confirmar?', 'sim', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Seu CPF termina em 00, confirmo?', 'sim', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Você não tem convênio, certo? Posso confirmar?', 'sim', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Seu nome completo é esse, posso confirmar?', 'pode', false],
  // 9ª rodada (sênior): «confirmar a consulta/marcação» + outro assunto não é aceite
  ['Tenho quarta-feira, 04/11, às 09h livre. Posso confirmar a consulta depois que você me passar o convênio?', 'sim', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Para confirmar a consulta, você tem convênio?', 'sim', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Antes de confirmar a marcação: a dor é na lombar?', 'sim', false],
  // 10ª rodada (sênior): «confirmar» + objeto no fim de pergunta de OUTRO assunto não é aceite
  ['Tenho quarta-feira, 04/11, às 09h livre. Você tem convênio para eu confirmar a consulta?', 'sim', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Seu nome completo é esse mesmo, para eu confirmar a marcação?', 'sim', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. A dor é na lombar mesmo, posso confirmar a consulta?', 'sim', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Você vem com acompanhante, aí eu confirmo pra você?', 'sim', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Confirmo a marcação?', 'pode', false], // 11ª rodada: regra do confirmar retirada; igual à main
  ['Tenho quarta-feira, 04/11, às 09h livre. Então, posso confirmar a consulta?', 'sim', false], // 11ª rodada: regra do confirmar retirada; igual à main
  ['Tenho quarta-feira, 04/11, às 09h livre. Confirmo pra você?', 'pode', false], // 11ª rodada: regra do confirmar retirada; igual à main
  // 11ª rodada (sênior, s10-687): a afirmação de OUTRO assunto vem antes do «posso confirmar pra você?» (a main recusa)
  ['Tenho quarta-feira, 04/11, às 09h livre. O seu convênio precisa de autorização da operadora. Posso confirmar pra você?', 'sim', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Alguns planos cobrem a fisioterapia, outros não. Posso confirmar pra você?', 'sim', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Não sei se o estacionamento é conveniado. Confirmo pra você?', 'sim', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. O valor da avaliação eu preciso checar com a recepção. Posso confirmar pra você?', 'pode', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Antes, tem convênio? Posso confirmar a consulta?', 'sim', false],
  // 12ª rodada (sênior, s11-687): «confirmar» como fala do paciente não escolhe horário (a main também recusa)
  ['Sua consulta de quarta-feira, 04/11, às 09h continua de pé?\n[[botoes: Confirmar | Remarcar]]', 'Confirmar', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Prefere esse horário ou quer que eu confirme seu convênio antes?', 'pode confirmar', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Fica bom esse horário ou prefere que eu confirme antes com o fisioterapeuta?', 'pode confirmar', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Posso confirmar o horário com a clínica e te retorno?', 'pode confirmar', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Pra eu marcar, você pode confirmar seu nome completo?', 'confirmar', false],
  ['Tenho quarta-feira, 04/11, às 09h livre. Posso confirmar o agendamento?', 'sim', true],
  ['Tenho quarta-feira, 04/11, às 09h livre. Posso confirmar esse horário?', 'pode', true],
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
  // 6ª rodada: duração NÃO é número de preço: a frase fica (a regra é pela forma: número seguido de hora(s)/h/min/minuto(s))
  ['duração «30 minutos» fica', 'COMO É A CONSULTA: A avaliação dura 30 minutos, com conversa, exame físico e testes de movimento do seu caso.\n', 'A avaliação dura 30 minutos, com conversa, exame físico e testes de movimento do seu caso.'],
  ['duração «1h30» fica', 'COMO É A CONSULTA: A avaliação leva 1h30, com conversa, exame físico e testes de movimento do seu caso.\n', 'A avaliação leva 1h30, com conversa, exame físico e testes de movimento do seu caso.'],
  ['duração «duas horas» fica', 'COMO É A CONSULTA: A avaliação leva duas horas, com conversa, exame físico e testes de movimento do seu caso.\n', 'A avaliação leva duas horas, com conversa, exame físico e testes de movimento do seu caso.'],
  ['«uma» é artigo, não número', 'COMO É A CONSULTA: Você faz uma avaliação completa, com conversa, exame físico e testes de movimento para o seu caso.\n', 'Você faz uma avaliação completa, com conversa, exame físico e testes de movimento para o seu caso.'],
  ['«10 sessões» é número fora de duração: a frase sai (lado seguro)', 'COMO É A CONSULTA: A avaliação dura 1 hora, com exame físico e testes de movimento. O plano costuma ter 10 sessões, ajustadas ao seu caso.\n', 'A avaliação dura 1 hora, com exame físico e testes de movimento.'],
];

const INSTRUCAO_DA_FICHA = 'COMO É A CONSULTA: se o paciente perguntar, explique que a avaliação dura 1 hora com exame físico e testes de movimento';
const TEXTO_DIRETO = 'COMO É A CONSULTA: A avaliação dura 1 hora, com conversa, exame físico e testes de movimento';
/**
 * Qualquer menção a dinheiro derruba a frase onde está (e as seguintes): o texto da consulta sai SEM dinheiro, ou não sai (null). A tabela não fixa qual das duas, só que NÃO sobra dinheiro nele
 * (a main devolvia null em todas; uma explicação mais curta também é segura). [nome, ficha]
 */
export const FICHAS_COM_DINHEIRO: Array<[nome: string, ficha: string]> = [
  ...['; o valor é duzentos reais à vista.', ', e custa 250 reais.', '; investimento de 250 no dia.', '; o pagamento é feito na recepção.', ', no valor de 250.', '; a consulta custa duzentos e cinquenta.', '. Valor da consulta 250 reais.', '; aceitamos débito e crédito.', '; antecipado sai mais barato.', ' (preço: 250).', '; entrada de 50 no dia.', '; com desconto no Pix.', '; taxa de reserva de 30.', '; sai por 250 reais.', '. O pagamento é à vista.', '; sinal de 50.', '; parcelamos em 3 vezes.'].map(
    (resto): [string, string] => [`instrução + «${resto.trim()}»`, `${INSTRUCAO_DA_FICHA}${resto}\n`],
  ),
  ...['; o valor é duzentos reais à vista.', '. Custa 250 reais.', '; pagamento na recepção.', '; investimento de 250.', '. Valor da consulta: 250.'].map((resto): [string, string] => [`texto direto + «${resto.trim()}»`, `${TEXTO_DIRETO}${resto}\n`]),
  ['instrução + pagamento em caixa alta na linha', `${INSTRUCAO_DA_FICHA}; FORMAS DE PAGAMENTO: Pix ou cartão, sinal de R$ 50.\n`],
  ['instrução + pagamento só com a inicial maiúscula', `${INSTRUCAO_DA_FICHA}. Formas de pagamento: Pix ou cartão.\n`],
  ['instrução + travessão e «Valores»', `COMO É A CONSULTA: quando o paciente perguntar, diga que a avaliação dura 1 hora com exame físico e testes de movimento — Valores: R$ 250 antecipado.\n`],
  ['instrução + barra vertical e «Pagamento»', `${INSTRUCAO_DA_FICHA} | Pagamento: Pix.\n`],
  ['instrução + «valores:» em minúscula', `${INSTRUCAO_DA_FICHA}. valores: R$ 250.\n`],
  ['instrução + pagamento sem dois-pontos', `${INSTRUCAO_DA_FICHA}, e o pagamento é no Pix ou cartão com sinal de 50 reais.\n`],
  // 6ª rodada: preço SEM palavra de dinheiro (número que não é duração). As 20 finais das sondas do sênior (q687), na ficha com instrução e na ficha com o texto embaixo do rótulo.
  ...[
    '; fica 250 no dia.',
    '; sai por 250.',
    '; tudo por 199 nesta semana.',
    '; promoção de 199 até sexta.',
    '; em até 10x sem juros.',
    '; honorários de 250.',
    '; mensalidade de 300 no plano.',
    '; reserve com 50 de adiantamento.',
    '; a avaliação sai por duzentos.',
    ', por 250,00.',
    '; 250 na hora, 200 antes.',
    '; tarifa única de 250.',
    '; o retorno é cortesia, a avaliação 250.',
    '; e a primeira sessão sai 150.',
    '. Fica R$250.',
    '; R$ 250.',
    ' — 250 conto.',
    '; pacote de 10 sessões por 900.',
    '; 50% off na primeira.',
    '; quem paga antes ganha 100 de abatimento.',
  ].flatMap((resto): Array<[string, string]> => [
    [`6ª rodada, instrução + «{resto.trim()}»`, `${INSTRUCAO_DA_FICHA}${resto}\n`],
    [`6ª rodada, texto embaixo + «${resto.trim()}»`, `COMO É A CONSULTA:\nA avaliação dura 1 hora, com conversa, exame físico e testes de movimento${resto}\n`],
  ]),
];

/** Os rótulos da ficha que se SEGUEM um ao outro: o texto acaba no PRIMEIRO rótulo depois do começo (`matchAll`), não só se o primeiro rótulo não estiver no começo. */
export const FICHAS_COM_ROTULO_SEGUINTE: CasoDeFicha[] = [
  ['rótulo no começo e outro depois, na mesma linha', 'COMO É A CONSULTA: AVALIAÇÃO COMPLETA: conversa, exame físico e testes de movimento em 1 hora. VALORES E CONDIÇÕES: consultar a recepção da clínica.\n', 'AVALIAÇÃO COMPLETA: conversa, exame físico e testes de movimento em 1 hora.'],
  ['«Conte com…» é o texto, não instrução', 'COMO É A CONSULTA: Conte com uma avaliação de 1 hora, com exame físico, testes de movimento e plano para o seu caso.\n', 'Conte com uma avaliação de 1 hora, com exame físico, testes de movimento e plano para o seu caso.'],
  ['«responda com o texto abaixo» e o texto embaixo', 'COMO É A CONSULTA: quando o paciente perguntar, responda com o texto abaixo\n"A avaliação dura 1 hora, com exame físico, testes de movimento e plano de tratamento."\n', 'A avaliação dura 1 hora, com exame físico, testes de movimento e plano de tratamento.'],
  // PERDE um texto legítimo, de propósito (lado seguro: «Durante o atendimento:» é lido como outro rótulo da ficha, e o texto que fosse dele não entra no prompt)
  ['«Durante o atendimento:» embaixo → sem texto (lado seguro)', 'COMO É A CONSULTA:\nDurante o atendimento: o fisioterapeuta ouve a sua história, faz testes de movimento e monta o plano.\n', null],
  // PERDE um texto legítimo, de propósito: «sinal» e «valor» cortam em qualquer sentido
  ['«sinal» no sentido clínico corta o texto (lado seguro)', 'COMO É A CONSULTA: A avaliação dura 1 hora e o especialista investiga a causa da dor, com exame físico e testes de movimento, sem sinal de cirurgia.\n', null],
];
