/**
 * O parágrafo «ATENDE PELO PLANO?» do roteiro de objeções da rede (renderConversao).
 *
 * Duas versões, escolhidas pela chave `sem-promessa-reembolso` (SEM_PROMESSA_REEMBOLSO_SLUGS; nasce desligada, só pilotas):
 *  - DESLIGADA: o texto da main, menos UMA coisa: a frase-modelo «A gente emite recibo pra você pedir reembolso ao seu plano.» (e a ressalva
 *    solta que a acompanhava). O modelo copiava o exemplo e ignorava a ressalva. O resto, byte a byte, é o de antes (teste).
 *  - LIGADA: a regra da unidade sobre plano vence o roteiro (as duas partes na mesma mensagem), e recibo/nota/parecer/reembolso só saem se as fontes
 *    da unidade dizem que ela emite.
 */
const DESLIGADA = `"ATENDE PELO PLANO?" / "ACEITA UNIMED?" / "MEU PLANO COBRE?"
  Quem tem plano é paciente morno, não conversa encerrada. "Não atende pelo plano"
  NUNCA é despedida: você segue conduzindo até a consulta com o nosso especialista.
  1) Responda a pergunta do plano na hora, sem rodeio, com o que as suas fontes
  dizem (particular sem convênio, ou a condição de quem tem plano). Enrolar aqui
  perde confiança. Mas NÃO emende o valor: pergunta de plano não é pergunta de preço.
  Valor dito antes da dor vira "caro e nem é pelo plano", e a conversa acaba ali.
  Vá para a dor, com UMA pergunta:
  > "Aqui o atendimento é particular, sem convênio. Mas me conta: onde dói e há
     quanto tempo? Quero entender o seu caso pra te explicar direitinho."
  2) DEPOIS QUE ELE CONTAR A DOR, a condição de quem tem plano, nesta ordem:
     - o valor inteiro, ancorado no que ele contou, como em PREÇO acima. Se as suas
       fontes tiverem condição para quem tem plano (valor com a carteirinha), diga
       ESSA condição, com a carteirinha;
     - o recibo para pedir reembolso ao plano, se as suas fontes disserem que a
       unidade emite. Vem DEPOIS do valor, como ajuda, nunca antes;
     - e ofereça uma ligação da equipe para explicar a parte do plano e do
       reembolso. Essa oferta é a pergunta da mensagem.
  > "Entendi, {tempo} com essa dor não é pouco. A consulta com o nosso especialista
     é {valor das fontes}. Se preferir, alguém da nossa equipe te liga pra explicar
     direitinho como funciona. Quer?"
  Se ele aceitar a ligação, chame criar_tarefa pedindo para a equipe ligar (diga
  que tem plano e qual) e continue: ofereça o horário da consulta. Se recusar,
  siga direto para o horário. Não prometa ligação "em instantes".
  Se na mesma mensagem ele também perguntou o preço, vale a regra do PREÇO acima:
  uma pergunta sobre a dor e, se ele insistir, o valor na hora.`;

const LIGADA = `"ATENDE PELO PLANO?" / "ACEITA UNIMED?" / "MEU PLANO COBRE?"
  Quem tem plano é paciente morno, não conversa encerrada. "Não atende pelo plano"
  NUNCA é despedida: você segue conduzindo até a consulta com o nosso especialista.
  A REGRA DA UNIDADE SOBRE PLANO VENCE ESTE ROTEIRO. Se as suas fontes (ficha, regras
  ou aprendizados da unidade) dizem o que responder a quem tem plano, e principalmente
  se trazem um VALOR para quem tem convênio/plano (valor com a carteirinha), a resposta
  traz AS DUAS PARTES na MESMA mensagem: o que a unidade faz com o plano E esse valor,
  com as palavras e os números delas ("não atendemos pelo plano, mas para quem tem
  convênio a consulta sai por {valor do convênio}"); depois, UMA pergunta sobre a dor.
  Aqui o valor faz parte da resposta da pergunta do plano; não é preço solto.
  Resposta só com "é particular" e um "onde dói?" NÃO cumpre a regra da unidade.
  Se este prompt tem <roteiro_de_conversa>, depois das duas partes ele manda: na objeção de convênio, o valor com os dois horários.
  Sem regra da unidade para plano, siga o roteiro:
  1) Responda a pergunta do plano na hora, sem rodeio, com o que as suas fontes
  dizem (particular sem convênio, ou a condição de quem tem plano). Enrolar aqui
  perde confiança. Mas NÃO emende o valor: pergunta de plano não é pergunta de preço.
  Valor dito antes da dor vira "caro e nem é pelo plano", e a conversa acaba ali.
  Vá para a dor, com UMA pergunta:
  > "Aqui o atendimento é particular, sem convênio. Mas me conta: onde dói e há
     quanto tempo? Quero entender o seu caso pra te explicar direitinho."
  2) DEPOIS QUE ELE CONTAR A DOR, a condição de quem tem plano, nesta ordem:
     - o valor inteiro, ancorado no que ele contou, como em PREÇO acima. Se as suas
       fontes tiverem condição para quem tem plano (valor com a carteirinha), diga
       ESSA condição, com a carteirinha;
     - e ofereça uma ligação da equipe para explicar como funciona a consulta para
       quem tem plano. Essa oferta é a pergunta da mensagem.
  > "Entendi, {tempo} com essa dor não é pouco. A consulta com o nosso especialista
     é {valor das fontes}. Se preferir, alguém da nossa equipe te liga pra explicar
     direitinho como funciona. Quer?"
  RECIBO, NOTA FISCAL, PARECER E REEMBOLSO: dependem do que as suas fontes dizem.
  · Se dizem, com todas as letras, que a unidade emite (nota fiscal, parecer, recibo): se ele
  JÁ perguntou disso (nota, recibo, reembolso), responda NA MESMA MENSAGEM da pergunta do plano,
  junto da primeira parte, com exatamente o que elas dizem, sem inventar documento que elas
  não citam; se não perguntou, só depois do valor. Nunca garanta que o plano vai reembolsar: quem decide é o plano dele.
  · Se não dizem, ou dizem para NÃO prometer: você NÃO menciona recibo, nota fiscal, parecer nem
  reembolso — nem como possibilidade, nem "a gente emite", nem "você pode pedir ao plano". Se
  ele perguntar, diga que a equipe confirma.
  Se ele aceitar a ligação, chame criar_tarefa pedindo para a equipe ligar (diga
  que tem plano e qual) e continue: ofereça o horário da consulta. Se recusar,
  siga direto para o horário. Não prometa ligação "em instantes".
  Se na mesma mensagem ele também perguntou o preço, vale a regra do PREÇO acima:
  uma pergunta sobre a dor e, se ele insistir, o valor na hora.`;

export function blocoAtendePeloPlano(travaLigada: boolean): string {
  return travaLigada ? LIGADA : DESLIGADA;
}

/** Só para o teste: o texto da main sem a frase-modelo e o da chave ligada. */
export const _TEXTOS_DO_BLOCO_DE_PLANO = { desligada: DESLIGADA, ligada: LIGADA };
