/** A fonte da regex que separa OFERECER horário de só CONSULTAR a agenda. Mora aqui para o vigia e o contexto do aviso lerem a MESMA (sem import circular). Ver `respostaOfereceHorario`, em agendamento-perdido-worker.ts. */
export const HORARIO_NA_RESPOSTA_FONTE =
  '(^|[^0-9:])(([01]?[0-9]|2[0-3]):[0-5][0-9]|([01]?[0-9]|2[0-3]) ?h(rs?|s)?([^a-zà-ú]|$)|[0-9]{1,2} ?(da|de) ?(manh|tarde|noite)|às ?([01]?[0-9]|2[0-3])([^0-9/:a-zà-ú]|$))|meio[- ]?dia';
