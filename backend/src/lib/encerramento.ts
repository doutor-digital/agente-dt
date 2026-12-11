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

export interface MensagemHistorico {
  role: string; // 'user' | 'assistant' | ...
  content: string;
  createdAt: Date;
}

/** Janela em que a despedida da IA ainda "vale": depois disso, um novo "obrigado" é conversa nova. */
export const JANELA_ENCERRAMENTO_MS = 15 * 60_000;

const RE_PALAVRAS =
  /^(ok(ay|ei)?|okk+|blz|beleza|show|top|perfeito|certo|combinado|fechado|entendi|entendido|[óo]timo|obrigad[oa]s?|brigad[oa]|valeu|vlw|tks|thanks|thank you|grat[oa]|agrade[çc]o|de nada|por nada|tchau|at[ée] (mais|logo|breve|amanh[ãa])|bom dia|boa tarde|boa noite|boa semana|bom fim de semana|bom final de semana|abra[çc]os?|abs|fica com deus|deus aben[çc]oe|am[ée]m|sim|n[ãa]o|t[áa]|ta bom|t[áa] bom|tabom|tudo bem|isso|uhum|aham|👍|👍🏻|👍🏼|👍🏽|👍🏾|👍🏿|🙏|🙏🏻|🙏🏼|🙏🏽|🙏🏾|🙏🏿|❤️|❤|💙|💚|🤗|😊|☺️|☺|🙂|😉|😁|😄|✌️|👏|🫶)$/i;

/** Só emojis / pontuação / espaços (ex.: "🙏🙏", "👍!!"). */
const RE_SO_SIMBOLOS = /^[\p{Extended_Pictographic}\p{Emoji_Presentation}️‍\s.!,;:…]+$/u;

/** Expressões de 2–4 palavras que contam como uma só. */
const FRASES = [
  /\bt[áa] bom\b/g, /\btudo bem\b/g,
  // «Tá bem» (conversa da caixa 10, 11/12/2026: «Fico no aguardo então!» → «Tá bem» → a Sofia respondeu de novo): «bem» sozinho não é encerramento, a frase é
  /\b(?:t|est)[áa] (?:bem|certo|[óo]timo)\b/g, /\bde nada\b/g, /\bpor nada\b/g, /\bat[ée] (mais|logo|breve|amanh[ãa]|a pr[óo]xima)\b/g,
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
 * A fala NOSSA já fechava a conversa: «fico no aguardo», «qualquer coisa é só me chamar», «sem pressa», «até logo»… (veio de paciente-encerrou.ts, onde é a
 * condição do «concordou»). Sozinha não basta: quem usa confere também que a fala não tem pergunta.
 */
export const FECHO_DA_IA =
  /fico\s+(?:no\s+)?aguard|fico\s+[àa]\s+(?:sua\s+)?disposi|qualquer\s+(?:coisa|d[úu]vida)|[ée]\s+s[óo]\s+(?:me\s+)?chamar|sem\s+pressa|quando\s+(?:puder|quiser|decidir|estiver)|te\s+espero|at[ée]\s+(?:mais|logo|breve)|bom\s+descanso/i;

/** Cumprimento («bom dia», «oi») é o paciente voltando a falar, não concordando: a conversa reabre. */
export const CUMPRIMENTO = /(?<![\p{L}])(?:bom\s+dia|boa\s+tarde|boa\s+noite|ol[áa]|oi+e?)(?![\p{L}])/iu;

/** «Não» sozinho depois da despedida pode ser desistência: não é concordar. */
const NEGA = /(?<![\p{L}])n[ãa]o(?![\p{L}])/iu;

/** «Sim», «isso», «uhum» são RESPOSTA, nunca encerramento (a mesma regra de `RESPONDE_QUE_SIM` em paciente-encerrou.ts e de `PEDE_RESPOSTA` no sem-resposta-worker). */
const RESPONDE_QUE_SIM = /(?<![\p{L}])(?:sim|isso|uhum|aham)(?![\p{L}])/iu;

/**
 * A nossa fala pede uma AÇÃO do paciente agora («quando puder me confirma», «me manda o comprovante», «responda SIM»): o «ok»/«👍» seguinte é a resposta, não despedida
 * (sênior, 11/12/2026: «Consigo deixar reservado amanhã às 9h. Quando puder me confirma 😊» → «Ok» calaria a Sofia).
 */
const PEDE_ACAO =
  /\bme\s+(?:confirm|mand|envi|pass|diz|diga|fal[ae]\s+(?:qual|se|o\s+seu|seu)|respond)|\bconfirm(?:a|e|ar|ando)\b|\bresponda|\bresponde\s+(?:com|aqui|sim)|\b(?:mande|envie|digite|clique|toque|escolha|informe)\b|\bpode\s+(?:confirmar|me\s+mandar|enviar|mandar)|\bposso\s+(?:confirmar|reservar|marcar|agendar)/i;

/**
 * A conversa já estava fechada e o paciente só concordou: a nossa última fala era uma despedida SEM pergunta («Fico no aguardo então! Qualquer coisa é só me chamar»)
 * e o turno dele é só «tá bem», «ok, obrigada», «👍» (cada linha). Não há o que responder — responder vira mais uma despedida, e a próxima também
 * (João, 11/12/2026: «a IA parece que não sabe finalizar uma conversa… sempre tem algo a falar»).
 *
 * Fica de fora (responde normal): pergunta da nossa parte (o «sim» é RESPOSTA — Açailândia, 05/10/2026), fala nossa que pede uma ação («me confirma», «me manda»), qualquer
 * frase com conteúdo, «?» do paciente, cumprimento, «não» e «sim»/«isso»/«uhum» (sempre resposta).
 */
export function soConcordouDepoisDaDespedida(turnoDoPaciente: readonly string[], ultimaNossa: string | null | undefined): boolean {
  if (!ultimaNossa || ultimaNossa.includes('?') || !FECHO_DA_IA.test(ultimaNossa) || PEDE_ACAO.test(ultimaNossa)) return false;
  const linhas = turnoDoPaciente.flatMap((t) => String(t ?? '').split(/\n+/)).map((l) => l.trim()).filter(Boolean);
  if (linhas.length === 0) return false;
  if (linhas.some((l) => CUMPRIMENTO.test(l) || NEGA.test(l) || RESPONDE_QUE_SIM.test(l))) return false;
  return linhas.every((l) => ehEncerramento(l));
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
  // a nossa última fala já era uma despedida («fico no aguardo», «qualquer coisa é só me chamar»): o «tá bem» seguinte fica sem resposta, mesmo que o turno antes dela tivesse conteúdo
  if (soConcordouDepoisDaDespedida([mensagemAtual], ultima.content)) return true;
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
