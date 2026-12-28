/**
 * Regra da Suzanne (22/12/2026): a IA NÃO promete «vou confirmar / te retorno / volto em instantes». Quando não sabe, avisa que vai pedir pra equipe responder e passa a
 * conversa (`pausar_ia`), sem prometer retorno nem prazo.
 *
 * ESCOPO (decisão do João, 23/12): só as 9 unidades da Suzanne e as gêmeas `-resgate` (`UNIDADES_DA_REGRA_DO_NAO_PROMETER_RETORNO`, em `lib/automacoes.ts`). Salto, Tatuí, Caxias,
 * Petrópolis e as outras clínicas recebem o texto de ANTES, byte a byte: cada frase aqui tem as duas versões e `fraseDaUnidade(slug, chave)` escolhe pela unidade.
 *
 * É O ÚNICO ARQUIVO do agente que pode ter a frase antiga («vou confirmar», «te retorno», «retorna em instantes», «a equipe confirma/envia … em seguida/em instantes»…): o teste
 * `sem-promessa-de-retorno.test.ts` varre o código-fonte e reprova essas frases em qualquer outro lugar (os padrões estão lá; uma promessa escrita de outro jeito passa).
 * Frase nova de «não sei» entra AQUI, com o antes e o depois.
 */
import { UNIDADES_DA_REGRA_DO_NAO_PROMETER_RETORNO } from '../lib/automacoes.js';

/** A unidade está na regra? Sem slug (prompt montado sem unidade, prévia) = fora: fica o texto de antes. */
export function semPromessaDeRetorno(slug: string | null | undefined): boolean {
  return !!slug && UNIDADES_DA_REGRA_DO_NAO_PROMETER_RETORNO.includes(slug);
}

const FRASES = {
  /** `renderRulesGlobal`, linha ANTI-ALUCINAÇÃO (o texto continua na linha seguinte, com 2 espaços). */
  'anti-alucinacao': {
    antes:
      'Se a informação não está em nenhum dos dois, responda: "Vou confirmar isso\n  com a equipe e te retorno, tá? 😊". Pequenas variações de tom OK; inventar fatos NÃO.',
    depois:
      'Se a informação não está em nenhum dos dois, NÃO diga "vou confirmar" nem "te retorno": diga que\n  vai pedir pra equipe responder e passe a conversa para a equipe. Inventar fatos NÃO.',
  },
  /** O follow-up (mensagem de saída) NÃO tem ferramenta: não passa a conversa; a regra é só não inventar e não prometer. */
  'anti-alucinacao-follow-up': {
    antes:
      'Se a informação não está em nenhum dos dois, responda: "Vou confirmar isso\n  com a equipe e te retorno, tá? 😊". Pequenas variações de tom OK; inventar fatos NÃO.',
    depois:
      'Se a informação não está em nenhum dos dois, NÃO invente e NÃO prometa retorno nem prazo: diga só o que as fontes dizem. Inventar fatos NÃO.',
  },
  'autochecagem-fontes': {
    antes:
      '- Tem algum VALOR, horário, endereço ou afirmação que eu não consigo confirmar nas <fontes>? Se sim, NÃO afirme — diga que confirma com a equipe ou na consulta.',
    depois:
      '- Tem algum VALOR, horário, endereço ou afirmação que eu não consigo confirmar nas <fontes>? Se sim, NÃO afirme — diga que vai pedir pra equipe responder (e passe a conversa), ou que isso se vê na consulta.',
  },
  'autochecagem-na-duvida': {
    antes: 'Na dúvida, PREFIRA confirmar depois a inventar agora: um "vou confirmar" nunca perde o paciente; uma informação errada, sim.',
    depois: 'Na dúvida, PREFIRA passar a conversa para a equipe a inventar agora: pedir pra equipe responder nunca perde o paciente; uma informação errada, sim.',
  },
  'consulta-nao-confirmada': {
    antes: 'Se ele perguntar, diga que vai confirmar com a equipe e retorna em instantes.',
    depois: 'Se ele perguntar, diga que vai pedir pra equipe responder e passe a conversa para a equipe (pausar_ia); sem prometer retorno nem prazo.',
  },
  'dia-da-consulta-na-etapa': {
    antes:
      '- Se ele perguntar o dia/horário da consulta e você não tiver certeza confirmada agora, diga que vai conferir com a equipe e retorna — NÃO afirme nem repita horário do histórico.',
    depois:
      '- Se ele perguntar o dia/horário da consulta e você não tiver certeza confirmada agora, diga que vai pedir pra equipe responder e passe a conversa para a equipe (pausar_ia), sem prometer retorno nem prazo — NÃO afirme nem repita horário do histórico.',
  },
  /** O exemplo do «sem horário que sirva»: a promessa de retorno sai, o pedido à secretária fica. */
  'sem-horario-encaixe': {
    antes: 'você e já te retorno. Pode',
    depois: 'você. Pode',
  },
  /**
   * Agenda pausada pela recepção e agenda que não pôde ser lida (UM caminho só, para os dois canais): NÃO cita a equipe, NÃO promete retorno e NÃO pausa a IA. Citar a equipe dispara a
   * trava da promessa do CRM (`criarTravaDaPromessa`, ligada por padrão), que manda `pausar_ia`; pausar por falha técnica da agenda pausaria a conversa de todos que pedissem horário,
   * e ninguém tira a pausa depois. O resto do atendimento (dúvidas, valor) segue; o paciente pede o horário de novo mais tarde.
   */
  'agenda-pausada-prompt': {
    antes: '- Se a agenda estiver pausada: diga que houve um imprevisto na agenda e que\n  você volta em instantes com os horários. NÃO ofereça nada nesse turno.',
    depois:
      '- Se a agenda estiver pausada: diga que houve um imprevisto na agenda e que por enquanto você não consegue ver\n  horários (não cite a equipe, não prometa retorno, dia, hora nem prazo). NÃO ofereça nada nesse turno\n  e NÃO passe a conversa por causa disso; siga com as outras dúvidas dele.',
  },
  'agenda-pausada-ferramenta': {
    antes: 'na agenda e que você retorna em instantes com os horários — sem prometer dia nem hora.',
    depois:
      'na agenda e que por enquanto você não consegue ver horários — sem citar a equipe e sem prometer retorno, dia, hora nem prazo. NÃO use pausar_ia por causa disso; siga com as outras dúvidas dele (valor, tratamento) e, se ele voltar a pedir horário depois, consulte de novo.',
  },
  'agenda-sem-leitura': {
    antes: 'NÃO ofereça horários; diga que a equipe confirma em seguida.',
    depois:
      'NÃO ofereça horários; diga que não conseguiu ver a agenda agora e que ele pode pedir o horário de novo daqui a pouco — sem citar a equipe e sem prometer retorno nem prazo. NÃO use pausar_ia por causa disso.',
  },
  /** `confirmar_presenca` sem a consulta confirmada na clínica: falha técnica não passa a conversa; só se ele perguntar do dia ou do horário. */
  'presenca-nao-confirmada': {
    antes: 'Agradeça e diga que a equipe confirma em seguida.',
    depois:
      'Agradeça, sem afirmar nada sobre a consulta e sem prometer retorno nem prazo. NÃO use pausar_ia por causa disso; só se ele perguntar do dia ou do horário, diga que vai pedir pra equipe responder e passe a conversa para a equipe.',
  },
  'dado-faltando-na-instrucao': {
    antes: 'diga que a equipe te envia em seguida.',
    depois: 'diga que vai pedir pra equipe te enviar por aqui, sem prometer retorno nem prazo.',
  },
  /** `agendar_consulta` com a agenda pausada pela recepção: igual ao `consultar_horarios` (não pausa a IA). */
  'agendar-agenda-pausada': {
    antes: 'houve uma intercorrência na agenda e que a equipe confirma o horário em seguida. ',
    depois: 'houve uma intercorrência na agenda e que por enquanto você não consegue marcar, sem citar a equipe e sem prometer retorno, dia, hora nem prazo. NÃO use pausar_ia por causa disso. ',
  },
  'sinal-equipe-confirma': {
    antes: 'Diga em UMA frase que a equipe confirma o pagamento do sinal por aqui em instantes (sem prometer prazo exato).',
    depois: 'Diga em UMA frase que a equipe vai confirmar o pagamento do sinal por aqui, sem prometer prazo, e passe a conversa para a equipe (pausar_ia).',
  },
  'sinal-equipe-envia': {
    antes: 'Diga em UMA frase que a equipe envia o Pix do sinal por aqui em instantes (sem prometer prazo exato).',
    depois: 'Diga em UMA frase que a equipe vai enviar o Pix do sinal por aqui, sem prometer prazo, e passe a conversa para a equipe (pausar_ia).',
  },
  /** `<confirmacao>` com o sinal: o link do Pix não veio. */
  'sem-link-do-sinal': {
    antes: 'Sem o link, diga que a equipe envia o Pix em instantes.',
    depois: 'Sem o link, diga que a equipe vai enviar o Pix por aqui, sem prometer prazo.',
  },
  /**
   * Leitura que FALHOU (agenda, etapa, cadastro na franquia): o fim da ordem «não afirme nem negue; diga que vai confirmar.» (avisos-de-leitura.ts e o aviso do CRM). Falha TÉCNICA
   * (timeout da franquia, índice de telefones desatualizado depois de reiniciar) NÃO manda pausar: só passa a conversa se o paciente perguntou de consulta ou de horário.
   */
  'leitura-falhou': {
    antes: 'diga que vai confirmar.',
    depois:
      'se ele perguntar da consulta, do horário ou do tratamento, diga que vai pedir pra equipe responder e passe a conversa para a equipe (pausar_ia), sem prometer retorno nem prazo; se não perguntou, siga o atendimento sem tocar nesse assunto e sem chamar pausar_ia.',
  },
  /** «Posso pagar antes?» quando a forma de pagamento não foi perguntada (`<confirmacao>` e `pix-depois-de-marcar`): o pedido fica registrado e a IA não promete retorno. */
  'pagar-antes-sem-oferta': {
    antes: 'diga que vai verificar com a equipe e chame resumir_lead_para_sdr (a promessa fica registrada)',
    depois: 'diga que vai pedir pra equipe responder (sem prometer retorno nem prazo) e chame resumir_lead_para_sdr (o pedido fica registrado)',
  },
  'pagar-antes-pix-depois': {
    antes: 'diga que vai verificar com a equipe, chame resumir_lead_para_sdr dizendo que ele quer pagar antes pelo Pix ',
    depois: 'diga que vai pedir pra equipe responder (sem prometer retorno nem prazo), chame resumir_lead_para_sdr dizendo que ele quer pagar antes pelo Pix ',
  },
  /** `agendar_consulta`, horário ocupado que talvez seja do próprio paciente, e o aviso à equipe não saiu. */
  'agenda-sem-conferir-sem-aviso': {
    antes:
      'O aviso à equipe NÃO saiu: NÃO prometa retorno da equipe. Diga em UMA frase que não conseguiu confirmar o horário agora e que vai verificar; se o paciente insistir, encaminhe a um atendente humano.',
    depois:
      'O aviso à equipe NÃO saiu: NÃO prometa retorno da equipe. Diga em UMA frase que não conseguiu confirmar o horário agora, sem prometer retorno nem prazo; se o paciente insistir, passe a conversa para a equipe (pausar_ia).',
  },
  /** CRM: a ferramenta `pausar_ia` falhou (não conseguiu avisar a equipe). */
  'pausar-falhou': {
    antes: 'NÃO consegui avisar a equipe agora. NÃO prometa retorno; diga que vai verificar.',
    depois:
      'NÃO consegui avisar a equipe agora. NÃO prometa retorno nem prazo e NÃO diga que a equipe vai responder; diga só que não conseguiu resolver isso agora e que ele pode escrever de novo daqui a pouco.',
  },
  /** Modelo de follow-up (`follow-up-presets.ts`, copiado para o banco quando a unidade aplica): a chave Pix não está nas fontes. O follow-up não tem ferramenta: só «não prometa». */
  'preset-chave-faltando': {
    antes: 'diga que a equipe manda a chave em seguida.',
    depois: 'não diga que a equipe manda a chave nem prometa retorno ou prazo; deixe a chave desta mensagem de fora.',
  },
  /** Exemplo da etapa «pagar» (sem comprovante ainda) mostrado ao modelo. */
  'exemplo-do-comprovante': {
    antes: 'Obrigada! Vou conferir o comprovante e já te confirmo por aqui. 😊',
    depois: 'Obrigada por avisar! 😊',
  },
  /** `<confirmacao>`: a unidade não tem o endereço cadastrado (a linha do local sai). */
  'endereco-faltando': {
    antes: 'diga que a equipe confirma o endereço',
    depois: 'NÃO diga que a equipe vai confirmar o endereço nem prometa retorno ou prazo',
  },
  /** `<confirmacao>`: a unidade não tem chave Pix nas fontes. */
  'chave-pix-faltando': {
    antes: 'A equipe envia a chave do PIX para garantir a vaga.',
    depois: 'Para garantir a vaga é preciso o pagamento antecipado por Pix, mas a chave NÃO está nas fontes: NÃO escreva chave nem lacuna nesta mensagem e NÃO prometa que a equipe envia.',
  },
  /** `renderRedeDeUnidades`, fim: a tarefa pedida ao modelo existe para a equipe responder à pergunta dele (não para ele prometer). */
  'rede-tarefa': {
    antes: 'a rede é maior que esta lista, e a equipe confirma.',
    depois: 'a rede é maior que esta lista, e a equipe vai responder à pergunta dele (sem prometer retorno nem prazo a ele).',
  },
  /** Unidade sem agenda conectada (sem token): mesmo caminho da agenda pausada — sem citar a equipe, sem promessa, sem pausar. */
  'agenda-nao-conectada-horarios': {
    antes: 'diga que a equipe entra em contato para marcar.',
    depois: 'diga que não consegue ver horários agora, sem citar a equipe e sem prometer retorno nem prazo. NÃO use pausar_ia por causa disso.',
  },
  'agenda-nao-conectada-agendar': {
    antes: 'diga que a equipe conclui o agendamento.',
    depois: 'diga que não consegue marcar agora, sem citar a equipe e sem prometer retorno nem prazo. NÃO use pausar_ia por causa disso.',
  },
  'agendar-equipe-avisada': {
    antes: 'Diga em UMA frase que vai confirmar com a equipe e responde ao paciente por aqui (sem prometer prazo).',
    depois: 'Diga em UMA frase que vai pedir pra equipe responder por aqui e passe a conversa para a equipe (pausar_ia); sem prometer retorno nem prazo.',
  },
  'cadastro-xara': {
    antes: 'equipe vai localizar o cadastro dele e retorna em seguida.',
    depois: 'equipe vai localizar o cadastro dele e responder por aqui (sem prometer retorno nem prazo); passe a conversa para a equipe (pausar_ia).',
  },
  'cadastro-recusado-outro-nome': {
    antes: 'usando o mesmo WhatsApp). NÃO agende — diga que a equipe vai confirmar o cadastro e retorna em seguida.',
    depois:
      'usando o mesmo WhatsApp). NÃO agende — diga que vai pedir pra equipe confirmar o cadastro e responder por aqui, e passe a conversa para a equipe (pausar_ia); sem prometer retorno nem prazo.',
  },
  'cadastro-recusado-varios': {
    antes: 'diga que a equipe vai confirmar o cadastro e retorna em seguida.',
    depois: 'diga que vai pedir pra equipe confirmar o cadastro e responder por aqui, e passe a conversa para a equipe (pausar_ia); sem prometer retorno nem prazo.',
  },
  /** `cancelar_consulta` e `remarcar_consulta` sem a consulta confirmada na clínica (a mesma frase nos dois). */
  'agendamento-nao-confirmado': {
    antes: 'NÃO cite dia nem hora. Diga que vai confirmar o agendamento com a equipe e retornar em instantes.',
    depois: 'NÃO cite dia nem hora. Diga que vai pedir pra equipe responder sobre o agendamento e passe a conversa para a equipe (pausar_ia); sem prometer retorno nem prazo.',
  },
  'atendem-isso': {
    antes: '  confirma com a equipe — sem inventar.',
    depois: '  vai pedir pra equipe responder e passe a conversa (pausar_ia), sem prometer retorno — sem inventar.',
  },
  'comprovante-recusado-equipe': {
    antes:
      'O paciente mandou um comprovante que o código NÃO aceitou e a equipe da clínica vai conferir: não marque, não prometa a marcação e diga que a equipe confere e retorna. Não explique motivos técnicos.',
    depois:
      'O paciente mandou um comprovante que o código NÃO aceitou e a equipe da clínica vai conferir: não marque, não prometa a marcação e diga que a equipe vai conferir e responder por aqui, sem prometer retorno nem prazo. Não explique motivos técnicos.',
  },
  'sinal-sem-aviso': {
    antes: 'O aviso à equipe NÃO saiu: NÃO prometa que a equipe envia. Diga em UMA frase que vai verificar e já retorna.',
    depois:
      'O aviso à equipe NÃO saiu: NÃO prometa que a equipe envia nem retorno. Diga em UMA frase que não conseguiu agora e passe a conversa para a equipe (pausar_ia), com o motivo.',
  },
  'oferta-da-campanha': {
    antes:
      '- NUNCA invente outro preço, desconto, parcelamento, brinde ou prazo. O que a oferta não diz, você não promete: diga que vai confirmar com a equipe.',
    depois:
      '- NUNCA invente outro preço, desconto, parcelamento, brinde ou prazo. O que a oferta não diz, você não promete: diga que vai pedir pra equipe responder e passe a conversa para a equipe (pausar_ia), sem prometer retorno.',
  },
  'rede-sem-unidade-no-estado': {
    antes:
      '  · NÃO HÁ UNIDADE DA LISTA NO ESTADO DELE → diga que vai confirmar com a equipe qual a unidade mais\n    próxima e ofereça o atendimento aqui, se ele puder vir.',
    depois:
      '  · NÃO HÁ UNIDADE DA LISTA NO ESTADO DELE → diga que vai pedir pra equipe responder qual a unidade mais\n    próxima (sem prometer retorno) e ofereça o atendimento aqui, se ele puder vir; se ele não puder, passe a conversa\n    para a equipe (pausar_ia).',
  },
  'divergencia-da-franquia': {
    antes:
      'Se o que está aqui divergir do que a equipe ou o paciente disseram nesta conversa (outro dia, outro horário, consulta remarcada ou cancelada), NÃO afirme data nem horário: diga que vai confirmar com a equipe, ou passe a conversa para a equipe.',
    depois:
      'Se o que está aqui divergir do que a equipe ou o paciente disseram nesta conversa (outro dia, outro horário, consulta remarcada ou cancelada), NÃO afirme data nem horário: diga que vai pedir pra equipe responder e passe a conversa para a equipe.',
  },
  /** O que o paciente lê quando o guardrail corta a resposta por lacuna («[chave]», marcador do roteiro). */
  'fallback-lacuna': {
    antes: 'Deixa eu confirmar esse dado com a equipe pra não te passar nada errado 🙏 Já te retorno por aqui, tá bem?',
    depois: 'Esse dado eu prefiro não te passar sem ter certeza, pra não errar 🙏 Em que mais posso te ajudar?',
  },
  /** O que o paciente lê quando o guardrail repetiria a mesma resposta (laço). */
  'fallback-loop': {
    antes: 'Deixa eu confirmar essa informação com a equipe pra não te passar nada errado 🙏 Já te retorno por aqui, tá bem?',
    depois: 'Essa informação eu prefiro não te passar sem ter certeza, pra não errar 🙏 Em que mais posso te ajudar?',
  },
  /** O que o paciente lê quando o guardrail troca a resposta por valor fora do catálogo (Kommo). */
  'fallback-preco': {
    antes: 'Sobre o valor, deixa eu confirmar direito pra não te passar informação errada 🙏 Já te falo por aqui, tá bem?',
    depois: 'Sobre o valor, prefiro não te passar sem ter certeza, pra não errar 🙏 Em que mais posso te ajudar?',
  },
  /** O mesmo, no CRM (a mensagem é segurada antes de sair). */
  'aviso-de-preco-segurado': {
    antes: 'Sobre o valor, deixa eu confirmar direito com a nossa equipe pra não te passar informação errada 🙏 Já te falo por aqui, tá bem?',
    depois: 'Sobre o valor, prefiro não te passar sem ter certeza, pra não errar 🙏 Vou pedir pra equipe te responder isso por aqui, tá bem?',
  },
} as const satisfies Record<string, { antes: string; depois: string }>;

export type ChaveDeFrase = keyof typeof FRASES;

/** A frase da unidade: a nova dentro da regra, a de antes (idêntica) fora dela. */
export function fraseDaUnidade(slug: string | null | undefined, chave: ChaveDeFrase): string {
  const f = FRASES[chave];
  return semPromessaDeRetorno(slug) ? f.depois : f.antes;
}

/** Todas as frases (antes e depois), para o teste conferir as duas versões. */
export function todasAsFrases(): ReadonlyArray<{ chave: ChaveDeFrase; antes: string; depois: string }> {
  return (Object.keys(FRASES) as ChaveDeFrase[]).map((chave) => ({ chave, antes: FRASES[chave].antes, depois: FRASES[chave].depois }));
}

/** As frases de preço segurado nas duas versões (a garantia do valor reconhece as duas: o texto depende da unidade). */
export function fraseDePrecoSegurado(): readonly string[] {
  return [FRASES['fallback-preco'].antes, FRASES['fallback-preco'].depois];
}

/**
 * `agendar_consulta` recusado pela franquia. Dentro da regra: recusa POR HORÁRIO (409/422, ou 400 «horário não disponível») = 1ª vez consulta de novo e oferece outro horário (sem promessa, sem pausar); 2ª seguida =
 * passa a conversa e a equipe é avisada por tarefa PRÓPRIA (`agenda_recusada`). Recusa INCERTA (timeout, rede, 5xx, 408/429: a consulta pode ter sido criada) não diz «ocupado», não oferece outro
 * horário, não conta como recusa e passa a conversa com a mesma tarefa. Fora da regra: o texto de antes.
 */
export function textoDaRecusaDaFranquia(slug: string | null | undefined, opcoes: { segundaVez: boolean; incerta?: boolean; foraDoHorario?: boolean; equipeAvisada: boolean }): string {
  if (!semPromessaDeRetorno(slug)) {
    return (
      'PARE AQUI: não chame agendar_consulta de novo neste turno e não tente ' +
      'outro horário agora. Responda ao paciente pedindo desculpas em UMA ' +
      'frase, sem termo técnico, diga que vai confirmar a melhor opção e ' +
      'que retorna em instantes. No próximo turno você consulta de novo.'
    );
  }
  if (opcoes.foraDoHorario) {
    // a clínica recusou (4xx) por um motivo que NÃO é o horário (token, permissão, dado inválido): a consulta NÃO foi criada e outro horário não resolve
    return (
      'PARE AQUI: a clínica recusou a marcação por um motivo que NÃO é o horário (a consulta NÃO foi criada). NÃO diga que marcou, NÃO diga que o horário foi ocupado, NÃO ofereça outro horário e NÃO chame agendar_consulta de novo. ' +
      (opcoes.equipeAvisada
        ? 'Responda pedindo desculpas em UMA frase, sem termo técnico, que não conseguiu marcar agora e que vai pedir pra equipe responder por aqui, e passe a conversa para a equipe (pausar_ia); sem prometer retorno nem prazo.'
        : 'O aviso à equipe NÃO saiu: NÃO prometa retorno da equipe. Responda pedindo desculpas em UMA frase, sem termo técnico, que não conseguiu marcar agora; se o paciente insistir, passe a conversa para a equipe (pausar_ia).')
    );
  }
  if (opcoes.incerta) {
    // timeout, queda de rede, 5xx, 408/429: a clínica pode ter criado a consulta antes do erro — não é «ocupado» e não oferece outro horário
    return (
      'PARE AQUI: a clínica não confirmou a marcação (se o erro foi de rede ou do servidor, a consulta PODE ter sido criada). NÃO diga que marcou, NÃO diga que o horário foi ocupado, NÃO ofereça outro horário e NÃO chame agendar_consulta de novo. ' +
      (opcoes.equipeAvisada
        ? 'Responda pedindo desculpas em UMA frase, sem termo técnico, que não conseguiu confirmar a marcação agora e que vai pedir pra equipe conferir e responder por aqui, e passe a conversa para a equipe (pausar_ia); sem prometer retorno nem prazo.'
        : 'O aviso à equipe NÃO saiu: NÃO prometa retorno da equipe. Responda pedindo desculpas em UMA frase, sem termo técnico, que não conseguiu confirmar a marcação agora; se o paciente insistir, passe a conversa para a equipe (pausar_ia).')
    );
  }
  if (!opcoes.segundaVez) {
    return (
      'PARE AQUI: não chame agendar_consulta de novo neste turno. Chame consultar_horarios, peça desculpas em UMA ' +
      'frase, sem termo técnico (o horário acabou de ser ocupado), e ofereça OUTRO horário da lista. ' +
      'Não prometa retorno nem prazo e NÃO passe a conversa para a equipe por causa desta recusa.'
    );
  }
  return (
    'A clínica recusou DE NOVO. PARE AQUI: não chame agendar_consulta nem ofereça outro horário agora. ' +
    (opcoes.equipeAvisada
      ? 'Responda pedindo desculpas em UMA frase, sem termo técnico, que vai pedir pra equipe responder por aqui, e passe a conversa para a equipe (pausar_ia); sem prometer retorno nem prazo.'
      : 'O aviso à equipe NÃO saiu: NÃO prometa retorno da equipe. Responda pedindo desculpas em UMA frase, sem termo técnico, que não conseguiu marcar agora; se o paciente insistir, encaminhe a um atendente humano.')
  );
}

/**
 * A intenção de um degrau de follow-up que JÁ está gravada no banco (a escada é copiada do modelo quando a unidade salva a regra): o texto antigo («a equipe manda a chave em seguida»)
 * não muda sozinho no banco, então é trocado na hora de montar a mensagem, só nas unidades da regra. Sem a frase ou fora da regra: o mesmo texto, nada muda.
 */
export function intencaoSemPromessa(intencao: string, slug: string | null | undefined): string {
  if (!semPromessaDeRetorno(slug)) return intencao;
  return intencao.split(FRASES['preset-chave-faltando'].antes).join(FRASES['preset-chave-faltando'].depois);
}

/**
 * O caso (e) da ferramenta `pausar_ia`: o paciente pergunta algo que não está nas fontes e a IA não sabe. Montado AQUI, na hora de montar a ferramenta, porque a descrição que vale
 * é a gravada em `agent_configs` (copiada do padrão na 1ª rodada da unidade), que vence o padrão de `tools.ts`: mexer só no padrão não chegaria às unidades que já estão no ar.
 * Acrescenta no FIM da descrição, uma vez só. Fora da regra: a descrição de antes, intacta.
 */
const CASO_E_DO_PAUSAR_IA =
  ' Além dos casos acima (o «APENAS» deles não vale para este) há o caso (e): o paciente perguntar algo que NÃO está nas fontes e você não sabe. Aí use pausar_ia com o motivo (nunca diga «vou confirmar» nem «te retorno»: ' +
  'avise em UMA frase que vai pedir pra equipe responder por aqui, sem prometer retorno nem prazo).';

export function descricaoDoPausarIa(slug: string | null | undefined, descricao: string): string {
  if (!semPromessaDeRetorno(slug)) return descricao;
  if (descricao.includes(CASO_E_DO_PAUSAR_IA.trim())) return descricao;
  return `${descricao}${CASO_E_DO_PAUSAR_IA}`;
}
