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

/** Uma mensagem pública da conversa do CRM, na ordem do tempo: do paciente (`nossa: false`) ou nossa (Sofia, equipe, robô). `texto` sem valor = mensagem do paciente com anexo. */
export interface FalaComHora {
  nossa: boolean;
  texto: string | undefined;
  em: Date;
}

/** «Tá bem», «está certo», «tá ótimo»: concordar. Só vale DENTRO de `conversaJaAcabou`, para o turno atual: no vocabulário de `ehEncerramento` vazaria para o «concordou» do grafo e para os alertas de «sem resposta» (sênior, 11/12/2026). */
const CONCORDA = /(?<![\p{L}])(?:t|est)[áa]\s+(?:bem|certo|[óo]timo)(?![\p{L}])/giu;
/** Cumprimento («bom dia», «oi») é o paciente voltando a falar; «não» pode ser desistência; «sim», «isso», «uhum» são RESPOSTA. Nos três a Sofia responde. */
const NAO_E_SO_CONCORDAR = /(?<![\p{L}])(?:bom\s+dia|boa\s+tarde|boa\s+noite|ol[áa]|oi+e?|n[ãa]o|sim|isso|uhum|aham)(?![\p{L}])/iu;

function soConcorda(linha: string): boolean {
  if (NAO_E_SO_CONCORDAR.test(linha)) return false;
  const resto = linha.toLowerCase().replace(CONCORDA, ' ');
  if (!resto.replace(/[\s.!,;:…]+/g, '')) return true;
  return ehEncerramento(resto);
}

/**
 * A pergunta-muleta no fim da resposta («… me avisa que eu vejo os horários. Combinado?»): pede mais uma resposta e a conversa não acaba (caixa 10, 11/12/2026: «vou ver qual
 * dia posso» → «… Combinado?» → «Sim, obrigada» → «Fico no aguardo então!» → «Tá bem» → mais uma despedida). Só a ÚLTIMA frase, e só quando ela é a muleta inteira («Combinado?»,
 * «Certo?», «Fechado?», «Ok?», «Beleza?» + emoji), depois de ponto, exclamação ou quebra de linha. Depois de vírgula fica («… te mando sexta os horários, ok?» é pergunta de
 * verdade), e «Pode ser?» / «Tudo bem?» também (pedem consentimento: «Te mando o link do Pix amanhã cedo. Pode ser?»).
 */
const MULETA_NO_FIM =
  /(^|[.!…\n]\s*|\p{Extended_Pictographic}\p{Emoji_Modifier}?\u{FE0F}?\s*)((?:combinado|certo|fechado|ok|beleza|blz)\s*)\?+(\s*(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{FE0F}\u{200D}]\s*)*)$/iu;

export function semPerguntaMuletaNoFim(resposta: string): string {
  return resposta.replace(MULETA_NO_FIM, (_t, antes: string, muleta: string, emoji: string) => `${antes}${muleta.trimEnd()}!${emoji}`);
}

/**
 * A conversa do CRM já acabou e o paciente só concordou de novo: a Sofia não responde e a equipe não deve resposta (João, 11/12/2026: «a IA parece que não sabe finalizar
 * uma conversa… sempre tem algo a falar»; caixa 10: «Sim, obrigada» → «Fico no aguardo então! … é só me chamar» → «Tá bem» → mais uma despedida).
 *
 * É a regra do Kommo (`ehEncerramentoRepetido`): um «ok, obrigada» recebe UMA despedida; o próximo, em seguida, fica sem resposta. Sem lista de frases de despedida — só a
 * forma da conversa, do fim para o começo:
 *  1. o turno atual do paciente é só concordar («tá bem», «ok, obrigada», «👍»), sem anexo, sem «?», sem cumprimento, «não» ou «sim»;
 *  2. o nosso bloco antes dele (Sofia, equipe e robô seguidos) não tem pergunta nem oferece horário, e acabou há no máximo 15 min;
 *  3. o turno do paciente antes do nosso bloco também era só encerramento (`ehEncerramento`, o vocabulário do Kommo);
 *  4. e esse turno não respondia a uma pergunta nossa (salvo a muleta «Combinado?» no fim): «Quer que eu veja os horários?» → «Sim» → «Posso reservar quinta às 10h…» → «Ok»
 *     é aceite, não despedida.
 *
 * Limite declarado: uma oferta sem «?» e sem horário escrito depois de um «ok, obrigada» que não respondia pergunta («Posso deixar reservado pra você. Fico no aguardo» → «Ok»)
 * fica sem resposta — como já fica no Kommo. O paciente que quer marcar escreve de novo e a Sofia atende.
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
  if (!turno.length || !nosso.length || !anterior.length) return false;
  // 1. ele só concordou
  if (turno.some((f) => f.texto === undefined)) return false;
  const linhas = turno.flatMap((f) => f.texto!.split(/\n+/)).map((l) => l.trim()).filter(Boolean);
  if (!linhas.length || !linhas.every(soConcorda)) return false;
  // 2. a nossa fala era despedida: sem pergunta, sem horário oferecido, e há pouco
  if (turno[0]!.em.getTime() - nosso.at(-1)!.em.getTime() > JANELA_ENCERRAMENTO_MS) return false;
  const nossoTexto = nosso.map((f) => f.texto ?? '').join('\n');
  if (nossoTexto.includes('?') || horariosOferecidos(nossoTexto, turno[0]!.em.toISOString()).length) return false;
  // 3. o turno antes dela também era encerramento
  if (anterior.some((f) => f.texto === undefined || !ehEncerramento(f.texto))) return false;
  // 4. e não era resposta a uma pergunta nossa
  return !semPerguntaMuletaNoFim(antes.map((f) => f.texto ?? '').join('\n').trim()).includes('?');
}
