/**
 * Ler a RESPOSTA de quem recebeu um disparo — puro, sem rede nem banco.
 *
 * Duas leituras, as duas pedidas pela Suzanne (Magalhães, 06/12/2026):
 *  - `automatica`: a resposta é a mensagem automática de uma EMPRESA («Restaurante X agradece seu contato», «nosso horário de atendimento…») ou a pessoa
 *    avisa, SÓ nisso, que o número está errado («foi engano»).
 *    Quem respondeu assim é um número comercial que não é do paciente: a equipe não deve ligar. A etiqueta SOZINHA não tira o número da próxima
 *    onda: quem monta a lista lê a etiqueta da onda e só tira quem tem «número errado» no cartão (`candidatosDaEtiqueta` em `publico.ts` e
 *    `triar` em `regras.ts`, motivo `numero-errado`).
 *  - `botao`: a pessoa tocou num botão que quer conversar («Quero saber mais», «Sim, quero uma análise»): é a que a equipe liga no mesmo dia.
 *
 * O lado seguro do erro é NÃO etiquetar: etiqueta errada em «Número errado» tira uma pessoa real da lista, e em «Respondeu disparo» manda a equipe
 * ligar para quem não pediu. Por isso as duas listas são FECHADAS e escritas a partir de respostas reais (07/12/2026: 63 pessoas que responderam
 * aos disparos da Magalhães, 12 delas mensagem automática), e uma resposta de gente («Quem é?», «Boa tarde», «Olá, vim pelo site…») nunca casa.
 * Botão que RECUSA («Não é comigo», «Agora não») não é «Respondeu disparo»: ninguém liga para quem disse que não.
 */

export type LeituraDaResposta = 'automatica' | 'botao' | null;

/** Minúscula, sem acento, sem marcas invisíveis (o WhatsApp Business põe U+200E antes da saudação) e sem `*`/`_` de negrito. */
function limpar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[\p{Cf}*_~`]/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Frases que só uma EMPRESA escreve. Cada uma foi vista numa resposta real; nenhuma é coisa que um paciente diga.
 * Antes de aumentar a lista, ponha no teste a fala de gente que ela NÃO pode pegar.
 */
const FRASES_DE_EMPRESA: readonly RegExp[] = [
  /\bagradece (?:o |seu |o seu )?contato\b/, // «Climed agradece o seu contato, como podemos ajudar?»
  /\bagradecemos (?:por entrar em contato|o (?:seu )?contato|pelo (?:seu )?contato)\b/, // «Agradecemos por entrar em contato com a TOLEDO FIBRA»
  /\bvoce entrou em contato com\b/, // «Você entrou em contato com o Carijó Assados»
  /\bseja (?:muito )?bem[- ]?vind[oa]s?(?: ?\(a\))? (?:a|ao|as|aos|na|no) /, // «Seja bem-vindo (a) à Equipe Psicossocial…», «Seja bem vindo a Assistência…»
  /\bseja (?:muito )?bem[- ]?vind[oa]s?\b.*\bpara agilizar\b/,
  /\bnosso horario de (?:atendimento|funcionamento)\b/,
  /\bnossos horarios de (?:atendimento|funcionamento)\b/,
  /\bpara agilizar (?:o |seu |o seu )?atendimento\b/, // «Para agilizar seu atendimento, digite: CPF do assinante»
  // só a forma que a EMPRESA escreve: «Isso é uma mensagem automática?» é pergunta de gente e não casa
  /\besta e uma mensagem automatica\b/,
  /\bmensagem automatica\b.*\bnao (?:responda|precisa responder)\b/,
  /\bestamos fechados\b/,
  /\b(?:digite|selecione|escolha) (?:a opcao )?(?:\d|o numero)\b/, // menu numérico de empresa
  /\bem breve (?:um|uma) (?:atendente|membro da nossa equipe|consultor)\b/,
];

/**
 * A PESSOA avisando que o número não é dela («Foi engano mesmo, perdão pelo incômodo», «número errado»). Só vale se a mensagem INTEIRA for isso
 * (com cumprimento e pedido de desculpa em volta), sem «?» e sem «não» em ponto nenhum: «É número errado?», «Você errou o número?», «Não é o número
 * errado não, sou eu mesma», «Se for número errado me avisa» e «mandei a foto errada, foi engano» são conversa, não aviso, e NÃO casam.
 */
const ABRE_ENGANO = '(?:(?:oi|ola|bom dia|boa tarde|boa noite|desculpa|desculpe|perdao|me perdoa|ops|opa)[ ,.!]*)*';
const FECHA_ENGANO = '(?:[ ,.!]*(?:desculpa|desculpe|perdao|me perdoa|pelo incomodo|obrigad[oa]|tchau))*[ .!]*';
const AVISOS_DE_ENGANO = new RegExp(
  `^${ABRE_ENGANO}(?:(?:foi|e|era|eh) (?:um )?)?(?:engano(?: mesmo)?|numero errado(?: mesmo)?|(?:esse|este|o) numero (?:esta|e) errado)${FECHA_ENGANO}$|^${ABRE_ENGANO}(?:eu )?(?:voces? )?errou? o numero${FECHA_ENGANO}$|^${ABRE_ENGANO}voces errar[ao]m o numero${FECHA_ENGANO}$`,
);

/** Toque no botão que quer conversar. Texto INTEIRO da mensagem (o botão do WhatsApp chega como o rótulo dele, sozinho). */
const BOTOES_DE_INTERESSE: readonly string[] = [
  'quero saber mais', // todos os modelos coluna_* e bpc_*
  'quero saber meu direito', // coluna_direito_inss
  'sim, quero uma analise', // resgate_conversou_inss_aberto
  'conheco alguem', // indicacao_conhece_alguem_inss
];

export function lerRespostaDeDisparo(texto: string | null | undefined): LeituraDaResposta {
  const t = limpar(String(texto ?? ''));
  if (!t) return null;
  if (BOTOES_DE_INTERESSE.includes(t.replace(/[.!]+$/, ''))) return 'botao';
  // gente que começa negando («Não, você entrou em contato com a pessoa errada…») não é a frase pronta de uma empresa
  if (/^nao\b/.test(t)) return null;
  if (FRASES_DE_EMPRESA.some((r) => r.test(t))) return 'automatica';
  // aviso da pessoa: pergunta («?») ou qualquer «não» na mensagem tira da leitura, antes de olhar a frase
  if (!t.includes('?') && !/\bnao\b/.test(t) && AVISOS_DE_ENGANO.test(t)) return 'automatica';
  return null;
}
