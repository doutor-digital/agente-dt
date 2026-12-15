/**
 * Encerramento de conversa: quando NÃO responder.
 *
 * Caso real (Parauapebas, 04/09/2026, lead 25179568): o paciente fechou com
 * "Ok obrigado", a Sofia respondeu "Eu que agradeço…", ele mandou "🙏" e ela
 * respondeu de novo "Por nada…". Cada agradecimento virava mais uma despedida —
 * repetitivo e artificial. O agrupamento de mensagens (coalescer) não resolve
 * isso: as mensagens vieram com um minuto de intervalo e uma resposta no meio.
 *
 * Regra: um agradecimento/ok/emoji solto recebe UMA despedida. O segundo em
 * sequência (com a nossa despedida entre eles, há pouco tempo) fica sem resposta.
 * Pergunta, pedido ou qualquer frase com conteúdo não é encerramento e segue normal.
 */

import { horariosOferecidos } from '../agent/horario-oferecido.js';

export interface MensagemHistorico {
  role: string; // 'user' | 'assistant' | ...
  content: string;
  createdAt: Date;
}

/** Janela em que a despedida da IA ainda "vale": depois disso, um novo "obrigado" é conversa nova. */
export const JANELA_ENCERRAMENTO_MS = 15 * 60_000;

const RE_PALAVRAS =
  /^(ok(ay|ei)?|okk+|blz|beleza|show|top|perfeito|certo|combinado|fechado|entendi|entendido|obrigad[oa]s?|brigad[oa]|valeu|vlw|tks|thanks|thank you|grat[oa]|agrade[çc]o|de nada|por nada|tchau|at[ée] (mais|logo|breve|amanh[ãa])|bom dia|boa tarde|boa noite|boa semana|bom fim de semana|bom final de semana|abra[çc]os?|abs|fica com deus|deus aben[çc]oe|am[ée]m|sim|n[ãa]o|t[áa]|ta bom|t[áa] bom|tabom|tudo bem|isso|uhum|aham|👍|👍🏻|👍🏼|👍🏽|👍🏾|👍🏿|🙏|🙏🏻|🙏🏼|🙏🏽|🙏🏾|🙏🏿|❤️|❤|💙|💚|🤗|😊|☺️|☺|🙂|😉|😁|😄|✌️|👏|🫶)$/i;

/** Só emojis / pontuação / espaços (ex.: "🙏🙏", "👍!!"). */
const RE_SO_SIMBOLOS = /^[\p{Extended_Pictographic}\p{Emoji_Presentation}️‍\s.!,;:…]+$/u;

/** Expressões de 2–4 palavras que contam como uma só. */
const FRASES = [
  /\bt[áa] bom\b/g, /\btudo bem\b/g, /\bde nada\b/g, /\bpor nada\b/g, /\bat[ée] (mais|logo|breve|amanh[ãa]|a pr[óo]xima)\b/g,
  /\bbom dia\b/g, /\bboa tarde\b/g, /\bboa noite\b/g, /\bboa semana\b/g, /\bbom (fim|final) de semana\b/g,
  /\bfica com deus\b/g, /\bdeus aben[çc]oe\b/g, /\bthank you\b/g,
  // a frase mais longa antes: "muito obrigado" comido primeiro deixava "pelo atendimento" sobrando (Araguaína, 17/10/2026)
  /\b(?:muito )?obrigad[oa]s? pelo atendimento\b/g, /\b(?:muito )?obrigad[oa]s? pela aten[çc][ãa]o\b/g, /\bmuito obrigad[oa]s?\b/g,
  /\bum abra[çc]o\b/g,
];

/** "Ok obrigado", "valeu 🙏", "tá bom, obrigada!" — agradecimento/ok sem conteúdo novo. */
export function ehEncerramento(texto: string): boolean {
  let t = texto.trim().toLowerCase();
  if (!t || t.length > 60) return false;
  if (t.includes('?')) return false;
  if (RE_SO_SIMBOLOS.test(t)) return true;
  t = t.replace(/[.!,;:…]+/g, ' ');
  for (const f of FRASES) t = t.replace(f, ' ');
  const pedacos = t.split(/\s+/).filter(Boolean);
  if (pedacos.length > 4) return false;
  return pedacos.every((p) => RE_PALAVRAS.test(p) || RE_SO_SIMBOLOS.test(p));
}

/**
 * True quando a mensagem atual é um encerramento E a IA já respondeu a um
 * encerramento deste paciente há pouco: não responder de novo.
 *
 * `historico` = mensagens anteriores da conversa (sem a atual), qualquer ordem.
 */
export function ehEncerramentoRepetido(
  mensagemAtual: string,
  historico: MensagemHistorico[],
  agora: Date = new Date(),
): boolean {
  if (!ehEncerramento(mensagemAtual)) return false;
  const ordenado = [...historico].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const ultima = ordenado.at(-1);
  if (!ultima || ultima.role !== 'assistant') return false;
  if (agora.getTime() - ultima.createdAt.getTime() > JANELA_ENCERRAMENTO_MS) return false;
  // A Sofia perguntou: "Sim"/"Não"/"Certo" é RESPOSTA, não despedida. Teste gravado na Açailândia
  // (05/10/2026): o 2º "Sim" confirmava o horário e foi engolido — a consulta não foi marcada.
  if (ultima.content.includes('?')) return false;
  // O TURNO do paciente logo antes da nossa última resposta (mensagens seguidas dele,
  // que o coalescer juntou num pedido só) também era só encerramento? Se uma delas
  // tinha conteúdo ("Irei verificar aí aviso vcs" + "Obrigado"), a resposta da IA
  // foi a um pedido, não a uma despedida — e o "Ok obrigado" seguinte ainda merece uma.
  const turnoAnterior: MensagemHistorico[] = [];
  let i = ordenado.length - 1;
  while (i >= 0 && ordenado[i].role !== 'user') i--; // pula as respostas finais da IA
  while (i >= 0 && ordenado[i].role === 'user') turnoAnterior.push(ordenado[i--]);
  if (turnoAnterior.length === 0) return false;
  return turnoAnterior.every((m) => ehEncerramento(m.content));
}

// ── a conversa já acabou (CRM Atende): a mesma regra do Kommo, com hora e anexo ─────────────────────

/** Uma mensagem pública da conversa do CRM, na ordem do tempo: do paciente (`nossa: false`) ou nossa (Sofia, equipe, robô). `texto` sem valor ou vazio = mensagem com anexo (ou sem texto): a regra não vale. */
export interface FalaComHora {
  nossa: boolean;
  texto: string | undefined;
  em: Date;
  /** fala nossa escrita por GENTE da equipe (não a Sofia nem o robô): no nosso bloco, a regra não vale (a reclamação é sobre a IA; a conversa da equipe fica como sempre) */
  daEquipe?: boolean;
}

/** «Tá bem», «está certo», «tá ótimo»: concordar. Só vale DENTRO de `conversaJaAcabou`, para o turno atual: no vocabulário de `ehEncerramento` vazaria para o «concordou» do grafo e para os alertas de «sem resposta» (sênior, 11/12/2026). */
const CONCORDA = /(?<![\p{L}])(?:t|est)[áa]\s+(?:bem|certo|[óo]timo)(?![\p{L}])/giu;
/** Cumprimento («bom dia», «oi») é o paciente voltando a falar (ou começando): não é concordar. */
const CUMPRIMENTO = /(?<![\p{L}])(?:bom\s+dia|boa\s+tarde|boa\s+noite|ol[áa]|oi+e?)(?![\p{L}])/iu;
/** Além do cumprimento: «não» pode ser desistência; «sim», «isso», «uhum» são RESPOSTA. Nos três a Sofia responde. */
const NAO_E_SO_CONCORDAR = /(?<![\p{L}])(?:n[ãa]o|sim|isso|uhum|aham)(?![\p{L}])/iu;

function soConcorda(linha: string): boolean {
  if (CUMPRIMENTO.test(linha) || NAO_E_SO_CONCORDAR.test(linha)) return false;
  const resto = linha.toLowerCase().replace(CONCORDA, ' ');
  if (!resto.replace(/[\s.!,;:…]+/g, '')) return true;
  return ehEncerramento(resto);
}

/**
 * A pergunta-muleta no fim da resposta («… me avisa que eu vejo os horários. Combinado?»): pede mais uma resposta e a conversa não acaba (caixa 10, 11/12/2026: «vou ver qual
 * dia posso» → «… Combinado?» → «Sim, obrigada» → «Fico no aguardo então!» → «Tá bem» → mais uma despedida). Só a ÚLTIMA frase, e só quando ela é a muleta inteira («Combinado?»,
 * «Fechado?», «Beleza?» + emoji), depois de ponto, exclamação ou quebra de linha. «Certo?» e «Ok?» ficam: confirmam um dado («Deixei anotado: Maria Silva. Certo?»). Depois de vírgula fica («… te mando sexta os horários, ok?» é pergunta de
 * verdade), e «Pode ser?» / «Tudo bem?» também (pedem consentimento: «Te mando o link do Pix amanhã cedo. Pode ser?»).
 */
const MULETA_NO_FIM =
  /(^|[.!…\n]\s*|\p{Extended_Pictographic}\p{Emoji_Modifier}?\u{FE0F}?\s*)((?:combinado|fechado|beleza|blz)\s*)\?+(\s*(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{FE0F}\u{200D}]\s*)*)$/iu;

export function semPerguntaMuletaNoFim(resposta: string): string {
  return resposta.replace(MULETA_NO_FIM, (_t, antes: string, muleta: string, emoji: string) => `${antes}${muleta.trimEnd()}!${emoji}`);
}

/** Link não é fala: o «?» de uma URL («…/maps/search/?api=1&query=…») não é pergunta. Só para procurar «?» em `conversaJaAcabou`. A pontuação colada no fim («…abrir https://x.com/y?») fica: é a pergunta. */
const semLinks = (texto: string): string => texto.replace(/https?:\/\/\S+/gi, (url) => ` ${/[.,;:!?)\]»"'”’\p{Extended_Pictographic}\u{FE0F}]+$/u.exec(url)?.[0] ?? ''}`);

/**
 * «Pergunta» de cortesia: a muleta («combinado?») que não espera resposta, só para procurar «?» em `conversaJaAcabou`. O texto devolvido nunca é enviado.
 *
 * Caso real (caixa 10, conversa 3799, 12/12/2026): «Muito obrigado» → «Por nada! … Qualquer coisa antes de segunda é só me chamar, combinado? Melhoras, viu! 💙» → «Obrigada» → a Sofia respondeu
 * de novo, porque o «?» da muleta fazia a regra 2 recusar a despedida.
 *
 * Posições (lista fechada, nenhuma palavra nova além das quatro de `MULETA_NO_FIM`):
 *  - NO MEIO, com mais texto depois («…é só me chamar, combinado? Melhoras!»): vale também depois de vírgula, porque a pergunta não é a última coisa que a Sofia disse;
 *  - NO FIM, como `MULETA_NO_FIM`: só depois de ponto, exclamação, interrogação, reticências, quebra de linha ou emoji — «…me manda seu CPF, combinado?» (vírgula + fim) continua sendo pergunta.
 * A palavra é a frase inteira entre pontuação («O consultório está fechado?» fica). «Ok?», «Certo?», «Pode ser?», «Tudo bem?», «Tá bom?» e «Tá?» continuam sendo pergunta aqui.
 */
const FIM_DO_TEXTO = String.raw`(?=\s*(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{FE0F}\u{200D}]\s*)*$)`;
const SO_EMOJI_ANTES = String.raw`\p{Extended_Pictographic}\p{Emoji_Modifier}?\u{FE0F}?\s*`;

/**
 * tira o «?» das palavras dadas, DENTRO DE UMA MENSAGEM (quem chama passa uma por vez: duas mensagens nossas seguidas não viram «mais texto depois»).
 * No meio (mais texto depois), depois de vírgula ou não; no fim da mensagem, só depois de ponto/!/…/?/quebra/emoji, nunca depois de vírgula.
 * `soDepoisDeVirgula`: só no meio e só depois de vírgula («…antes, tá? Te esperamos!»), não no começo de frase («Viu? Te mandei o orçamento»).
 */
function tirarPerguntaDeCortesia(texto: string, palavras: string, soDepoisDeVirgula = false): string {
  const palavra = `(${palavras})\\s*\\?+`;
  const noFim = new RegExp(String.raw`(?<=(?:^|[.!…?\n])\s*|${SO_EMOJI_ANTES})${palavra}${FIM_DO_TEXTO}`, 'giu');
  const depois = String.raw`(?=\s*(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{FE0F}\u{200D}]\s*)*\p{L})`;
  const antes = soDepoisDeVirgula ? String.raw`(?<=,\s*)` : String.raw`(?<=(?:^|[,.!…?\n])\s*|${SO_EMOJI_ANTES})`;
  const noMeio = new RegExp(`${antes}${palavra}${depois}`, 'giu');
  return (soDepoisDeVirgula ? texto : texto.replace(noFim, '$1')).replace(noMeio, '$1');
}

const MULETAS = 'combinado|fechado|beleza|blz';

export function semMuletaParaProcurarPergunta(texto: string): string {
  return tirarPerguntaDeCortesia(texto, MULETAS);
}

/**
 * Só para a regra 4 e só quando o paciente SÓ agradeceu: o «tá?» / «né?» / «viu?» da nossa fala de antes, só DEPOIS DE VÍRGULA e quando vem MAIS TEXTO na mesma mensagem («Chega uns 15 minutos antes, tá? Te esperamos! 💙»), é cortesia.
 * Lista fechada de propósito (sênior, lição de 09/12: reconhecedor de fala não converge por remendo): «ok?» e «certo?» (confirmam um dado), «pode ser?» e «tá bom?» (pedem consentimento) e qualquer
 * pergunta de dado («Qual o seu nome completo?») continuam valendo, e a cortesia como ÚLTIMA coisa da fala («…pra você, tá?») também. Limite declarado: «Me manda o CPF, tá? Assim eu confirmo hoje.»
 * (pedido + cortesia + mais texto) passa por cortesia; só acontece depois de «Muito obrigado» puro e de uma despedida nossa sem «?», e a Sofia já teve a chance de repetir o pedido nessa despedida.
 */
function semCortesiaParaProcurarPergunta(mensagem: string): string {
  return tirarPerguntaDeCortesia(tirarPerguntaDeCortesia(mensagem, MULETAS), 't[áa]|n[ée]|viu', true);
}

/** O agradecimento puro: só estas palavras (e emoji/pontuação), pelo menos uma de agradecer. «Ok obrigada», «Sim, obrigada», «Obrigada, e o endereço?» ficam de fora. */
const PALAVRAS_DE_AGRADECER = /^(?:obrigad[oa]s?|brigad[oa]|valeu|vlw|tks|thanks|thank|grat[oa]|agrade[çc]o)$/;
const PALAVRAS_QUE_ACOMPANHAM = /^(?:muito|you|pelo|pela|atendimento|aten[çc][ãa]o)$/;

function soAgradeceu(turno: readonly FalaComHora[]): boolean {
  const palavras = turno.flatMap((f) => (f.texto ?? '').toLowerCase().replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter(Boolean));
  return palavras.some((p) => PALAVRAS_DE_AGRADECER.test(p)) && palavras.every((p) => PALAVRAS_DE_AGRADECER.test(p) || PALAVRAS_QUE_ACOMPANHAM.test(p));
}

/**
 * A conversa do CRM já acabou e o paciente só concordou de novo: a Sofia não responde e a equipe não deve resposta (João, 11/12/2026: «a IA parece que não sabe finalizar
 * uma conversa… sempre tem algo a falar»; caixa 10: «Sim, obrigada» → «Fico no aguardo então! … é só me chamar» → «Tá bem» → mais uma despedida).
 *
 * É a regra do Kommo (`ehEncerramentoRepetido`): um «ok, obrigada» recebe UMA despedida; o próximo, em seguida, fica sem resposta. Sem lista de frases de despedida — só a
 * forma da conversa, do fim para o começo:
 *  1. o turno atual do paciente é só concordar («tá bem», «ok, obrigada», «👍»), sem anexo, sem «?», sem cumprimento, «não» ou «sim»;
 *  2. o nosso bloco antes dele (Sofia, equipe e robô seguidos) foi a resposta IMEDIATA ao turno anterior: começou até 15 min depois dele, sem buraco de mais de 15 min por
 *     dentro, e o turno atual veio até 15 min depois (a régua ou a equipe dias depois de uma despedida é conversa nova — sênior, 11/12); toda fala do bloco tem texto (áudio
 *     ou foto nossa pode ser uma proposta), nenhuma tem «?» (salvo a muleta «combinado/fechado/beleza/blz?» — `semMuletaParaProcurarPergunta` — e só quando o turno anterior SÓ agradeceu), nenhuma tem número (hora, valor, data);
 *  3. o turno do paciente antes do nosso bloco também era só encerramento (`ehEncerramento`, o vocabulário do Kommo), sem anexo e sem cumprimento («Bom dia» é o começo da
 *     conversa, não o fim);
 *  4. e esse turno respondia a uma fala nossa (sem ela, a conversa está começando) que tem texto, não oferecia horário e não perguntava nada (salvo a muleta «Combinado?» no
 *     fim): «Quer que eu veja os horários?» → «Sim» → «Posso reservar…» → «Ok» é aceite, não despedida. Se o turno de antes SÓ agradeceu («Muito obrigado»), o «?» de cortesia dessa fala nossa não conta: lista fechada «tá?», «né?», «viu?» com MAIS TEXTO depois («Chega 15 min antes, tá? Te esperamos!») e as muletas («combinado?»…); «ok?», «certo?», «…pra você, tá?» no fim, pergunta de dado e oferta de horário contam (`semCortesiaParaProcurarPergunta`, uma mensagem por vez).
 *
 * O «?» de um link («…/maps/search/?api=1…») não conta como pergunta (`semLinks`), só na regra 4: a confirmação do agendamento leva o mapa e fazia a regra 4 recusar. Na regra 2 (a nossa despedida) o link com «?» continua barrando, como na main.
 *
 * Limites declarados (sênior, 4ª revisão), todos depois de um «ok, obrigada» que não respondia pergunta — o paciente que quer algo escreve de novo e a Sofia atende:
 *  - oferta sem «?» e sem número («Posso deixar reservado pra você. Fico no aguardo», «…ao meio-dia») → «Ok» fica sem resposta, como já fica no Kommo;
 *  - promessa nossa («Vou confirmar com a equipe e já te retorno!») → «Tá bem» também (nessa fala a Sofia costuma passar a conversa para a equipe);
 *  - no bloco de ANTES, horário sem palavra de oferta («Ficaria quinta às 10h» → «Certo» → «Perfeito!» → «Ok») conta como recado;
 *  - o alerta «sem resposta» da régua (chatwoot-regua.ts) só vê a última mensagem: depois de um «Tá bem» calado ele avisa a equipe à toa (barulho, não silêncio).
 * Nosso bloco com fala da EQUIPE (`daEquipe`) não vale para nenhum leitor (Sofia, alerta de demora, Cérebro): a reclamação é sobre a IA, e a conversa da equipe fica como antes.
 */
export function conversaJaAcabou(falas: readonly FalaComHora[]): boolean {
  const ordem = [...falas].sort((a, b) => a.em.getTime() - b.em.getTime());
  let i = ordem.length - 1;
  const pegar = (nossa: boolean): FalaComHora[] => {
    const bloco: FalaComHora[] = [];
    while (i >= 0 && ordem[i]!.nossa === nossa) bloco.unshift(ordem[i--]!);
    return bloco;
  };
  const turno = pegar(false);
  const nosso = pegar(true);
  const anterior = pegar(false);
  const antes = pegar(true);
  if (!turno.length || !nosso.length || !anterior.length || !antes.length) return false;
  // 1. ele só concordou — e toda fala do turno tem texto (foto de visualização única, enquete, «mensagem só no celular» chegam sem texto e sem anexo)
  if (turno.some((f) => !f.texto?.trim())) return false;
  const linhas = turno.flatMap((f) => f.texto!.split(/\n+/)).map((l) => l.trim()).filter(Boolean);
  if (!linhas.length || !linhas.every(soConcorda)) return false;
  // 2. a nossa fala foi a despedida logo em seguida ao turno anterior, e ele concordou logo depois: tudo encadeado, sem buraco de mais de 15 min
  const encadeado = [anterior.at(-1)!, ...nosso, turno[0]!];
  for (let k = 1; k < encadeado.length; k++) if (encadeado[k]!.em.getTime() - encadeado[k - 1]!.em.getTime() > JANELA_ENCERRAMENTO_MS) return false;
  const temTexto = (b: FalaComHora[]) => b.every((f) => !!f.texto?.trim());
  const nossoTexto = nosso.map((f) => f.texto!).join('\n');
  // a nossa despedida não tem número nenhum: hora («às 10 horas», «9 da manhã»), valor e data são proposta, não despedida (sênior, 4ª revisão: reconhecer hora não pega todas as formas)
  // a muleta «combinado?» não conta como pergunta só quando o paciente SÓ agradeceu antes («Muito obrigado»): depois de «Sim»/«Ok obrigada» («Posso confirmar então, combinado? Assim garanto a vaga.»)
  // o «Ok» é aceite de uma proposta e merece resposta (sênior, 12/12). Sempre uma mensagem por vez: duas mensagens nossas seguidas não viram «mais texto depois».
  const agradeceuSo = soAgradeceu(anterior);
  const perguntaNossa = (f: FalaComHora) => (agradeceuSo ? semMuletaParaProcurarPergunta(f.texto!) : f.texto!).includes('?');
  if (nosso.some((f) => f.daEquipe) || !temTexto(nosso) || nosso.some(perguntaNossa) || /\d/.test(nossoTexto)) return false;
  // o dia só serve para dar data aos horários; aqui só importa SE há horário oferecido (a confirmação «quinta às 10h, confirmada» é o fecho normal e não conta)
  const oferece = (t: string) => horariosOferecidos(t, turno[0]!.em.toISOString()).length > 0;
  // 3. o turno antes dela também era encerramento — e não um cumprimento de começo de conversa
  if (anterior.some((f) => f.texto === undefined || !ehEncerramento(f.texto) || CUMPRIMENTO.test(f.texto))) return false;
  // 4. e respondia a uma fala nossa que não perguntava nem propunha nada
  const antesTexto = antes.map((f) => f.texto ?? '').join('\n').trim();
  // …a não ser que o paciente SÓ agradeceu («Muito obrigado») e o «?» seja cortesia («Chega uns 15 minutos antes, tá?»): agradecer não aceita oferta nem responde pergunta de dado, então a cortesia
  // não deixa nada em aberto (conversa 3799, 12/12/2026). Horário oferecido e pergunta de verdade continuam valendo; «Ok obrigada», «Sim, obrigada» não são só agradecimento: aqui o «?» conta.
  // `soAgradeceu` depende de `ehEncerramento` (regra 3) já ter barrado «?» e número no turno: a ordem das regras importa.
  const semPergunta = !semPerguntaMuletaNoFim(semLinks(antesTexto)).includes('?');
  return temTexto(antes) && !oferece(antesTexto) && (semPergunta || (agradeceuSo && !antes.some((f) => semCortesiaParaProcurarPergunta(semLinks(f.texto ?? '')).includes('?'))));
}
