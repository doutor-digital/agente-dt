/**
 * PARA QUE SERVE CADA MODELO — o dado que o cadastro não tinha (Modelos inteligentes, 10/12/2026).
 *
 * O catálogo (`modelos-catalogo.ts`) precisa dizer, de cada modelo, a FINALIDADE, QUANDO USAR e QUANDO NÃO USAR; a IA escolhe por isto e não por palavra-chave.
 * Onde guardar:
 *  - modelo da UNIDADE (`message_templates`): colunas `finalidade`, `quando_usar`, `quando_nao_usar` (a clínica edita na entrega C). Enquanto estiverem vazias,
 *    vale o mapa de PADRÕES abaixo — só para os nomes que a rede semeou igual em várias clínicas (Tem cura, Preciso operar…). Nome que nenhum dos dois cobre = «sem finalidade».
 *  - modelo da META e da RÉGUA: não existe tabela (o corpo mora na Meta e em `chatwoot-regua-textos.ts`), então o mapa em código é a fonte. Foi escrito a partir do NOME do modelo
 *    e do texto aprovado — nada foi inventado: a régua manda cada um sozinha, no momento do nome. Nunca se escreve de volta na Meta.
 */

export interface Finalidade {
  finalidade: string;
  quandoUsar: string;
  quandoNaoUsar: string | null;
}

const semAcento = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** A chave de um modelo da unidade no mapa de padrões: o nome sem acento, caixa nem pontuação. */
export const chaveDoNome = semAcento;

const NAO_REPETIR = 'A régua já envia este modelo sozinha no momento certo: não use se ele já foi enviado nesta conversa, nem fora do assunto dele.';

type Linha = readonly [finalidade: string, quandoUsar: string, quandoNaoUsar?: string];
const f = ([finalidade, quandoUsar, quandoNaoUsar]: Linha): Finalidade => ({ finalidade, quandoUsar, quandoNaoUsar: quandoNaoUsar ?? NAO_REPETIR });

/** Os modelos da régua / da Meta, pelo NOME BASE (`parau_…`, sem o prefixo da unidade). */
export const FINALIDADE_DA_REGUA: Readonly<Record<string, Finalidade>> = Object.fromEntries(
  Object.entries<Linha>({
    parau_lead_reengajamento_48h: ['Retomar o contato com quem parou de responder há cerca de 2 dias, perguntando como está a dor.', 'Lead que sumiu depois de começar a conversa, fora da janela de 24 h.'],
    parau_lead_metodo_convite_96h: ['Explicar o método (sem cirurgia) e convidar para a consulta presencial, 4 dias depois do último contato.', 'Lead frio que ainda não marcou a consulta.'],
    parau_lead_encerramento_120h: ['Avisar que o atendimento será encerrado por falta de retorno e deixar a porta aberta.', 'Último passo da escada de lead sem resposta (5 dias).'],
    parau_consulta_prepagamento: ['Pedir o pagamento antecipado para reservar a consulta pré-agendada.', 'Consulta pré-agendada em unidade com pagamento antecipado, antes da data.'],
    parau_consulta_prepagamento_pendente: ['Avisar que o horário segue reservado mas o pagamento não foi identificado.', 'Consulta pré-agendada com pagamento antecipado não identificado.'],
    parau_consulta_lembrete_vespera: ['Lembrar a consulta de amanhã (data, hora, endereço) e pedir a confirmação.', 'Véspera da consulta, para quem ainda não confirmou.'],
    parau_consulta_confirmacao_dia: ['Perguntar, no dia, se está tudo certo para o comparecimento.', 'Manhã do dia da consulta, para quem ainda não confirmou.'],
    parau_consulta_lembrete_vespera_confirmada: ['Lembrar a consulta de amanhã para quem JÁ confirmou (sem repetir a pergunta).', 'Véspera da consulta, paciente com consulta confirmada.'],
    parau_consulta_dia_confirmada: ['Lembrar, no dia, a consulta de quem já confirmou.', 'Manhã da consulta, paciente com consulta confirmada.'],
    parau_sessao_lembrete_vespera_confirmada: ['Lembrar a sessão de amanhã para quem já confirmou.', 'Véspera da sessão de tratamento, paciente confirmado.'],
    parau_sessao_dia_confirmada: ['Lembrar, no dia, a sessão de quem já confirmou.', 'Manhã da sessão, paciente confirmado.'],
    parau_consulta_preparo: ['Dizer o que levar e como se preparar para a consulta.', 'Depois de marcada a consulta, antes do dia.'],
    parau_consulta_falta_mesmo_dia: ['Acolher quem faltou à consulta de hoje e oferecer novo horário.', 'No dia em que o paciente faltou à consulta.'],
    parau_consulta_falta_48h: ['Lembrar que o horário segue disponível para remarcar, 2 dias depois da falta.', 'Paciente que faltou e não remarcou.'],
    parau_consulta_pos_atendimento: ['Perguntar se ficou dúvida do que o especialista explicou, no dia seguinte à consulta.', 'Dia seguinte a uma consulta realizada.'],
    parau_decisao_retomada_4d: ['Retomar com quem fez a consulta e ainda não iniciou o tratamento (dúvida no plano, agendar retorno).', '4 dias depois da consulta, sem decisão do paciente.'],
    parau_decisao_encerramento_7d: ['Avisar que o acompanhamento será encerrado por falta de retorno sobre o plano.', '7 dias depois da consulta, sem decisão do paciente.'],
    parau_decisao_reengajamento_30d: ['Retomar, cerca de um mês depois, perguntando como está a dor.', '30 dias depois da consulta, sem decisão do paciente.'],
    parau_espera_exames: ['Perguntar se o paciente já fez o exame que disse que faria antes de marcar.', 'Paciente em espera por exame.'],
    parau_espera_viagem: ['Perguntar se o paciente já voltou da viagem para marcar a consulta.', 'Paciente em espera por viagem.'],
    parau_espera_decisao: ['Perguntar, sem insistir, se ficou dúvida para o paciente que ia pensar.', 'Paciente em espera para decidir.'],
    parau_espera_financeiro: ['Perguntar se a situação financeira melhorou para ver um horário.', 'Paciente em espera por motivo financeiro.'],
    parau_espera_retomada2: ['Segunda e última passada para quem está em espera.', 'Paciente em espera que já recebeu uma retomada.'],
    parau_sdr_confirmacao_retorno: ['Confirmar a presença no retorno agendado.', 'Retorno agendado, atendente comercial.'],
    parau_sdr_retomada_pos_ligacao: ['Avisar que a atendente tentou ligar e perguntar se pode continuar por mensagem.', 'Depois de uma ligação não atendida.'],
    parau_sdr_reativacao_lead_frio: ['Reativar um lead frio, depois de um tempo sem conversa.', 'Lead frio, atendente comercial.'],
    parau_sdr_boas_vindas_programa: ['Dar as boas-vindas e enviar os próximos passos de quem teve a vaga no programa confirmada.', 'Vaga em programa confirmada.'],
    parau_rotina_aniversario: ['Parabenizar o paciente no aniversário.', 'Dia do aniversário. AINDA NÃO APROVADO na Meta.'],
    parau_rotina_aniversario_tratamento: ['Parabenizar no aniversário quem está em tratamento.', 'Dia do aniversário de paciente em tratamento. AINDA NÃO APROVADO na Meta.'],
    parau_sessao_lembrete_vespera: ['Lembrar a sessão de amanhã e pedir a confirmação.', 'Véspera da sessão, paciente que ainda não confirmou.'],
    parau_sessao_confirmacao_dia: ['Perguntar, no dia, se está tudo certo para a sessão.', 'Manhã da sessão, paciente que ainda não confirmou.'],
    parau_sessao_aderencia_meio: ['Incentivar a constância no meio do plano de sessões.', 'Paciente que já cumpriu boa parte das sessões.'],
    parau_alta_conclusao: ['Parabenizar pela conclusão do tratamento.', 'Paciente que recebeu alta.'],
    parau_alta_pesquisa_nps: ['Pedir uma nota de 0 a 10 de recomendação.', 'Depois da alta, uma vez só.'],
    parau_alta_retorno_60d: ['Convidar para o retorno de acompanhamento, 60 dias depois da alta.', '60 dias depois da alta.'],
    parau_cancelamento_acolhimento: ['Acolher o cancelamento e perguntar o motivo, para registrar.', 'Paciente que acabou de cancelar.'],
    parau_cancelamento_retorno_confirmado: ['Confirmar o retorno agendado (data, hora, endereço) depois de um cancelamento.', 'Retorno reagendado após cancelamento.'],
    parau_pendencia_documento: ['Perguntar se o paciente fez o exame pendente e oferecer agendar o retorno.', 'Paciente com exame ou documento pendente.'],
    parau_sessao_falta: ['Acolher quem faltou à sessão de hoje e oferecer reposição.', 'No dia em que o paciente faltou à sessão.'],
  }).map(([nome, l]) => [nome, f(l)]),
);

const g = (finalidade: string, quandoUsar: string, quandoNaoUsar: string | null = null): Finalidade => ({ finalidade, quandoUsar, quandoNaoUsar });

/**
 * Os nomes de modelo da UNIDADE que a rede semeou igual em várias clínicas (46 linhas em 10 unidades, medido em 10/12/2026), por `chaveDoNome(nome)`.
 * Só entram aqui os que o NOME e o texto deixam claro; os outros ficam «sem finalidade» de propósito.
 */
export const FINALIDADE_DOS_PADROES_DA_UNIDADE: Readonly<Record<string, Finalidade>> = {
  [chaveDoNome('Exercício em casa')]: g('Responder, sem passar exercício, a quem pede um exercício ou alongamento para aliviar a dor.', 'O paciente pede exercício ou alongamento para fazer em casa antes de avaliar.', 'Paciente que já está em tratamento e pergunta o exercício que o fisioterapeuta passou.'),
  [chaveDoNome('Preciso operar')]: g('Responder que quem define se precisa de cirurgia é o profissional, na avaliação.', 'O paciente pergunta se precisa ou vai precisar operar.', 'Paciente que só citou a cirurgia que já fez ou que o médico indicou, sem perguntar.'),
  [chaveDoNome('São médicos')]: g('Dizer que a equipe é de fisioterapeutas especializados em coluna e que quem atende é a assistente virtual.', 'O paciente pergunta se quem atende é médico.'),
  [chaveDoNome('Tem cura')]: g('Responder, sem prometer cura, que o fisioterapeuta diz na avaliação o que é possível.', 'O paciente pergunta se tem cura, se resolve.', 'Qualquer promessa de resultado.'),
  [chaveDoNome('Preço da avaliação')]: g('Informar o valor da avaliação (antecipado ou no dia).', 'O paciente pergunta quanto custa a avaliação ou a consulta.', 'Pergunta sobre o preço do tratamento.'),
  [chaveDoNome('Preço do tratamento')]: g('Explicar que o valor do tratamento depende do que o fisioterapeuta identificar na avaliação.', 'O paciente pergunta quanto custa o tratamento.', 'Pergunta sobre o preço da avaliação.'),
  [chaveDoNome('Áreas de atuação')]: g('Dizer em quais áreas do direito o escritório atua.', 'O paciente pergunta que tipo de causa o escritório atende.'),
  [chaveDoNome('Atende online / todo o Brasil')]: g('Confirmar que o atendimento é online e vale para todo o Brasil.', 'O cliente mora longe ou pergunta se atende em outra cidade.'),
  [chaveDoNome('É confiável / taxa de sucesso')]: g('Passar confiança sobre o escritório e a taxa de sucesso, sem prometer resultado.', 'O cliente pergunta se é golpe, se é confiável ou se dá certo.', 'Promessa de resultado em um caso específico.'),
  [chaveDoNome('Endereço / localização')]: g('Informar o endereço do escritório e que o atendimento pode ser online.', 'O cliente pergunta onde fica ou se atende presencial.'),
  [chaveDoNome('Horário de atendimento')]: g('Informar os dias e horários de atendimento.', 'O cliente pergunta o horário de funcionamento.'),
  [chaveDoNome('Instagram / redes')]: g('Passar o Instagram do escritório.', 'O cliente pede o Instagram ou as redes sociais.'),
  [chaveDoNome('Quem é o advogado / OAB')]: g('Dizer quem cuida do caso e há quanto tempo o escritório atua.', 'O cliente pergunta quem é o advogado, o número da OAB ou quem vai atender.'),
  [chaveDoNome('Telefone / contato')]: g('Passar os telefones de contato do escritório.', 'O cliente pede telefone ou outro número.'),
};

/** O nome legível de cada campo {{…}} dos modelos da régua (o que a variável PRECISA ter). */
export const ROTULO_DO_CAMPO: Readonly<Record<string, string>> = {
  'contact.name': 'primeiro nome do paciente',
  'lead.cf.2450736': 'data e hora da consulta',
  'lead.cf.2450928': 'data e hora da próxima sessão ou do retorno',
  'lead.cf.2451104': 'valor da consulta com pagamento antecipado',
  'lead.cf.2450732': 'nome da atendente da conversa',
  'lead.cf.2450750': 'nome do programa',
  'lead.cf.2450798': 'nome da unidade',
  'lead.cf.2451006': 'chave Pix da unidade',
  'lead.cf.2450998': 'data de vencimento',
  'lead.cf.2451112': 'valor da parcela',
  'lead.cf.2451110': 'valor da parcela',
};
