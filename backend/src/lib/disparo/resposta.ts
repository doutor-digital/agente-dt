/**
 * Ler a RESPOSTA de quem recebeu um disparo — puro, sem rede nem banco.
 *
 * Duas leituras, as duas pedidas pela Suzanne (Magalhães, 06/12/2026):
 *  - `automatica`: a resposta é a mensagem automática de uma EMPRESA («Restaurante X agradece seu contato», «nosso horário de atendimento…») ou a pessoa
 *    avisa, SÓ nisso, que o número está errado («foi engano»).
 *    Quem respondeu assim é um número comercial que não é do paciente: a equipe não deve ligar. Quem monta a lista tira da próxima onda o
 *    telefone de QUALQUER cartão da conta com «número errado» (não só os da lista desta onda), menos os que também têm «Respondeu disparo»
 *    (`chavesDeNumeroErradoDaConta` em `publico.ts` e `triar` em `regras.ts`, motivo `numero-errado`). Se a busca no Kommo falhar, tira só
 *    pelos cartões do lote e avisa no log.
 *  - `botao`: a pessoa tocou num botão que quer conversar («Quero saber mais», «Sim, quero uma análise»): é a que a equipe liga no mesmo dia.
 *
 * O lado seguro do erro é NÃO etiquetar: etiqueta errada em «Número errado» tira uma pessoa real da lista, e em «Respondeu disparo» manda a equipe
 * ligar para quem não pediu. Por isso as duas listas são FECHADAS e escritas a partir de mensagens automáticas reais de empresas (12 vistas nas ondas de
 * 07/12/2026), e uma resposta de gente («Quem é?», «Boa tarde», «Olá, vim pelo site…») nunca casa. Além de ancorar cada frase na forma que a empresa escreve,
 * toda mensagem com voz de gente («minha mãe», «filha dela», «pra mim») é descartada antes de olhar as frases (`VOZ_DE_GENTE`). Não há medição de
 * acerto sobre o universo das respostas: só os casos de `resposta.test.ts`.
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

/** Cumprimento no começo da mensagem (a empresa abre com «Olá!»). */
const ABRE_SAUDACAO = '(?:oi|ola|bom dia|boa tarde|boa noite|tudo bem|[^a-z0-9])*'; // inclui emoji e pontuação entre as palavras

/**
 * Frases que só uma EMPRESA escreve. Cada uma foi vista numa resposta real; nenhuma é coisa que um paciente diga.
 * Antes de aumentar a lista, ponha no teste a fala de gente que ela NÃO pode pegar.
 */
const FRASES_DE_EMPRESA: readonly RegExp[] = [
  // «<Empresa> agradece seu contato»: a empresa fala com VOCÊ («seu»). «Minha mãe agradece o contato» é gente falando de outra pessoa.
  /\bagradece (?:seu|o seu) contato\b/, // «Climed agradece o seu contato, como podemos ajudar?»
  /\bagradecemos (?:por entrar em contato|o (?:seu )?contato|pelo (?:seu )?contato)\b/, // «Agradecemos por entrar em contato com a TOLEDO FIBRA»
  // só no COMEÇO de uma frase, depois de cumprimento («Acho que você entrou em contato com a pessoa errada» é gente e não casa; «Oi, você entrou em
  // contato com a filha dela» casa aqui e cai na trava de parentesco)
  new RegExp(`(?:^|[.!?])${ABRE_SAUDACAO}voce entrou em contato com (?:a |o |as |os )?[a-z0-9]`), // «Você entrou em contato com o Carijó Assados»
  /\bseja (?:muito )?bem[- ]?vind[oa]s?(?: ?\(a\))? (?:a|ao|as|aos|na|no) /, // «Seja bem-vindo (a) à Equipe Psicossocial…», «Seja bem vindo a Assistência…»
  /\bseja (?:muito )?bem[- ]?vind[oa]s?\b.*\bpara agilizar\b/,
  /\bnosso horario de (?:atendimento|funcionamento)\b/,
  /\bnossos horarios de (?:atendimento|funcionamento)\b/,
  // «Para agilizar seu atendimento, DIGITE: CPF do assinante»: a empresa PEDE algo. «Para agilizar o atendimento segue meu CPF» é gente mandando o dado.
  /\bpara agilizar (?:o |seu |o seu )?atendimento,? (?:por favor,? )?(?:digite|informe|selecione|escolha)\b/,
  // só a forma que a EMPRESA escreve: «Esta é uma mensagem automática?» e «…, certo?» (pergunta de gente) não casam; «…, como podemos ajudar?» é de empresa
  /\besta e uma mensagem automatica\b(?!\s*\?)(?![ ,]*(?:ne|certo|correto|mesmo|ok)\s*\?)/,
  /\bmensagem automatica\b[^?]*\bnao (?:responda|precisa responder)\b/,
  // «Estamos fechados no momento / hoje / até as 8h»: aviso de horário. «Já estamos fechados com outro advogado» é gente que já contratou.
  /\bestamos fechados\b(?:[ ,.!]*$|, (?:voltamos|retornamos|retornaremos|abrimos|reabrimos|atendemos)| (?:no momento|neste momento|nesse momento|agora|hoje|por hoje|ate |das |aos |de segunda|de domingo|no feriado|no fim de semana|para (?:o )?(?:almoco|feriado|balanco)))/,
  // menu numérico: o número vem seguido do «para/pra/:/-» da opção («Digite 1 para o financeiro»). «Escolha 1 horário pra mim» é gente.
  /\b(?:digite|selecione|escolha|tecle|pressione) (?:a opcao |opcao )?\d+ ?(?:(?:para|pra|se|caso)\b|p\/|[-:=)])/,
  /\b(?:digite|selecione|escolha) o numero (?:da|de) opcao\b/,
  /\bem breve (?:um|uma) (?:atendente|membro da nossa equipe|consultor)\b/,
];

/**
 * Sinal de que quem escreve é GENTE falando de si ou da família («minha mãe», «filha dela», «pra mim»): nenhuma frase de empresa vale
 * numa mensagem assim. Uma empresa não fala da própria mãe nem pede «pra mim». Só palavras que a empresa não usa: «meu», «minha» e «mas» ficam de fora
 * de propósito («Minha Conta», «estamos fechados, mas voltamos amanhã» são de empresa). O lado seguro do erro é não etiquetar.
 */
const VOZ_DE_GENTE =
  /\b(?:mim|comigo|dela|dele|mae|pai|filha|filho|esposa|marido|irma|irmao|avo|avos|tia|tio|neta|neto|sogra|sogro|prima|primo)\b/;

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
  if (!VOZ_DE_GENTE.test(t) && FRASES_DE_EMPRESA.some((r) => r.test(t))) return 'automatica';
  // aviso da pessoa: pergunta («?») ou qualquer «não» na mensagem tira da leitura, antes de olhar a frase
  if (!t.includes('?') && !/\bnao\b/.test(t) && AVISOS_DE_ENGANO.test(t)) return 'automatica';
  return null;
}
