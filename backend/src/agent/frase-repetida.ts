/**
 * A mesma frase da Sofia voltando igual — SÓ EM MODO SECO (medido em 08/12/2026).
 *
 * O caso é o FECHO: «Posso seguir e marcar a consulta pra terça-feira, 10h ou 16h?» escrito duas, três vezes, entre outras trocas, a um paciente que não respondeu a ele.
 * As travas que já existem não pegam isso: `repeticao.ts` só vê o pedido de nome e a MESMA pergunta em sequência (sem resposta no meio); `pergunta-respondida.ts` só trava o tema que o
 * paciente JÁ respondeu. Aqui a conferência é a mais simples: cada frase da resposta nova contra as últimas falas da própria Sofia.
 *
 * ESTE MÓDULO NÃO CORTA NEM REFAZ NADA. Ele só DETECTA e devolve o que registraria («repetiria — motivo, quantas palavras sairiam»), sem texto de paciente, para o grafo deixar um passo no rastro.
 * A resposta que sai é a MESMA de hoje, byte a byte, e não há chamada extra ao modelo. O corte de verdade só entra em outro PR, depois de alguém ler os disparos reais.
 * (Uma versão anterior cortava e refazia; foi reprovada em revisão por cortar o que não devia — lembrete automático, pedido de nome, oferta de outro dia — e essas exceções entram aqui
 * ANTES de medir, para o seco medir a regra certa.)
 *
 * O que NUNCA é «frase repetida» (volta igual por boa razão, e cortar apagaria o dado que o paciente precisa):
 *   - o turno que marcou, remarcou, cancelou ou confirmou consulta (a confirmação traz dia, hora, valor e endereço de novo);
 *   - frase com valor em R$, endereço, link, telefone/chave, a consulta/sessão que ele JÁ tem (lembrete e confirmação de presença) ou aviso de urgência/pronto-socorro;
 *   - pedido de NOME em qualquer redação («como posso te chamar», «me diz o nome de quem vai fazer a consulta») e de outro dado da marcação (nascimento, CPF, e-mail, telefone);
 *   - OFERTA com dia ou hora DIFERENTE da anterior («terça, 10h ou 16h» → «quinta, 10h ou 16h», «10h ou 16h» → «10h ou 17h»): é outra oferta, não a mesma frase;
 *   - os botões `[[botoes: …]]`; frase curta (menos de MIN_PALAVRAS palavras: «Perfeito!», «Combinado, te espero»);
 *   - AFIRMAÇÕES quando o paciente fez uma pergunta neste turno, com ou sem «?» («quanto tempo dura mesmo a consulta») — só as PERGUNTAS da Sofia voltam a ser conferidas;
 *   - o turno em que o paciente pede para repetir («pode repetir?», «não entendi»).
 * Atrás da chave `frase-repetida` (por unidade, nasce desligada). «seco» e «ligado» fazem a MESMA coisa nesta versão: registrar. Caxias e Petrópolis nunca.
 */
import { estadoDaAutomacao, type Estado } from '../lib/automacoes-estado.js';
import { UNIDADES_SEM_TRAVA_DE_REEMBOLSO } from '../lib/automacoes.js';
import { juntarFrases } from './horario-oferecido.js';
import { pedeNome, type Fala } from './repeticao.js';
import { frasesSemAbreviacao } from './sem-pronto-socorro.js';

/** Os turnos (traceId) que já deixaram o passo do seco: o `validar` pode refazer o turno e voltar ao mesmo ponto; cada traceId conta UMA vez. Limitado para não crescer sem fim. */
const turnosJaContados = new Set<string>();
export function contarUmaVezPorTurno(traceId: string | null | undefined): boolean {
  if (!traceId) return true;
  if (turnosJaContados.has(traceId)) return false;
  turnosJaContados.add(traceId);
  if (turnosJaContados.size > 5000) turnosJaContados.delete(turnosJaContados.values().next().value as string);
  return true;
}

export const ID_FRASE_REPETIDA = 'frase-repetida';

/** O estado da chave nesta unidade. Caxias e Petrópolis (como as outras chaves de conversa) são sempre `desligado`. */
export function fraseRepetidaEstado(slug: string | null | undefined, env: NodeJS.ProcessEnv = process.env): Estado {
  if (!slug || UNIDADES_SEM_TRAVA_DE_REEMBOLSO.includes(slug)) return 'desligado';
  return estadoDaAutomacao(slug, ID_FRASE_REPETIDA, env.FRASE_REPETIDA_SLUGS);
}

/** A unidade deve REGISTRAR o que repetiria (seco, ou ligado: nesta versão os dois só registram)? */
export const fraseRepetidaRegistra = (slug: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean => fraseRepetidaEstado(slug, env) !== 'desligado';

/** Quantas das últimas falas da Sofia entram na conferência (as de antes disso já são outra fase da conversa). */
export const ULTIMAS_FALAS_DA_SOFIA = 6;
/** Palavras em comum / palavras no total (Jaccard) a partir da qual duas frases são «a mesma». As frases do caso real são idênticas (1,0); 0,8 pega a mesma frase com 1–2 palavras trocadas. */
export const SIMILARIDADE_MINIMA = 0.8;
/** Frase com menos palavras que isto não conta («Perfeito, Ana!», «Combinado!»). */
export const MIN_PALAVRAS = 6;
/** Palavras (fora os botões) que o texto precisa ter depois de um corte hipotético para ainda ser uma resposta. */
export const MIN_PALAVRAS_DEPOIS_DO_CORTE = 5;

const semAcento = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const palavrasDe = (s: string): string[] => semAcento(s).split(/[^a-z0-9]+/).filter((w) => w.length > 0);

/** Similaridade (Jaccard) entre os conjuntos de palavras de duas frases, sem acento, caixa, pontuação nem emoji. */
export function similaridade(a: string, b: string): number {
  const A = new Set(palavrasDe(a));
  const B = new Set(palavrasDe(b));
  if (A.size === 0 || B.size === 0) return 0;
  let comuns = 0;
  for (const w of A) if (B.has(w)) comuns++;
  return comuns / (A.size + B.size - comuns);
}

// ── o que não conta ──────────────────────────────────────────────────────────────────────────────────────────────────

const ENDERECO = /(?<![\p{L}\p{N}_])(?:rua|avenida|av\.|travessa|alameda|pra[cç]a|rodovia|endere[cç]o|bairro|cep|andar|sala|km|n[º°])(?![\p{L}\p{N}_])/iu;
const LINK = /https?:\/\/|www\.|maps\.|goo\.gl|\.com\b|\.br\b/i;
const VALOR = /R\$\s*\d|\b\d+\s*reais\b/i;
const NUMERO_LONGO = /\d[\d\s().-]{7,}\d/; // telefone, chave Pix, CPF
const PIX = /\bpix\b|\bchave\b/i;
/** A consulta ou sessão que ele JÁ tem (lembrete, confirmação de presença): «a sua sessão é segunda-feira», «está tudo certo para o seu comparecimento?». */
const CONSULTA_QUE_JA_TEM =
  /sua\s+(?:consulta|sess[ãa]o)|seu\s+(?:hor[áa]rio|agendamento|comparecimento)|confirmar\s+(?:a\s+|sua\s+)?presen[çc]a|consulta\s+marcada|sess[ãa]o\s+marcada|(?:agendad|marcad|confirmad)[ao]|te\s+esper|agendamento\s+confirmado/i;
const URGENCIA = /pronto[- ]socorro|\bsamu\b|\b192\b|\b190\b|emerg[êe]ncia|urg[êe]ncia|sinais?\s+de\s+alerta/i;
const BOTOES = /^\s*\[\[\s*botoes\s*:/i;
const PEDE_PARA_REPETIR = /(?<![\p{L}])(?:repet(?:e|ir|a)|n[ãa]o\s+entendi|n[ãa]o\s+compreendi|como\s+assim|de\s+novo|outra\s+vez|pode\s+explicar|quais\s+eram|qual\s+era)(?![\p{L}])/iu;

/**
 * Pedido de dado que a marcação precisa (nome, nascimento, CPF, e-mail, telefone com DDD): o paciente ainda não deu, então pedir de novo NÃO é vício.
 * O pedido de NOME em qualquer redação vem de `pedeNome` (repeticao.ts: «como posso te chamar», «qual o seu nome»…) mais as formas de quem marca para outra pessoa («o nome de quem vai
 * fazer a consulta», «o nome do paciente»). Repetir o pedido de nome sem parar é assunto de `repeticao.ts`, não daqui.
 */
const PEDE_DADO_DA_MARCACAO = /(?<![\p{L}\p{N}_])(?:nome\s+completo|seu\s+nome|data\s+de\s+nascimento|nascimento|cpf|e-?mail|telefone|ddd|celular|whatsapp)(?![\p{L}\p{N}_])/iu;
const NOME_DE_OUTRA_PESSOA = /(?<![\p{L}\p{N}_])nome\s+(?:de\s+quem|do\s+paciente|da\s+paciente|da\s+pessoa|de\s+quem\s+vai)(?![\p{L}\p{N}_])/iu;
const pedeDado = (frase: string): boolean => pedeNome(frase) || NOME_DE_OUTRA_PESSOA.test(frase) || PEDE_DADO_DA_MARCACAO.test(frase);

/** A frase volta igual por boa razão (dado que o paciente precisa) e fica de fora da conferência. */
export function fraseIsenta(frase: string): boolean {
  return pedeDado(frase) || BOTOES.test(frase) || VALOR.test(frase) || ENDERECO.test(frase) || LINK.test(frase) || NUMERO_LONGO.test(frase) || PIX.test(frase) || CONSULTA_QUE_JA_TEM.test(frase) || URGENCIA.test(frase);
}

// ── dia e hora da oferta ──────────────────────────────────────────────────────────────────────────────────────────

const DIA_DA_SEMANA = /(?<![\p{L}])(segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo|hoje|amanh[ãa])(?:-feira)?(?![\p{L}])/giu;
/** «10h», «10h30», «10:30», «9 horas», «10 hrs», «10hs», «10h30min», «10 horas e 30 minutos» não: o minuto vem colado ao «h» («10h30min»). */
const HORA_DE_RELOGIO = /(?<![\d/])(\d{1,2})\s*(?:h(?:oras?|rs?|s)?(?:(\d{2})(?:\s*min(?:utos?)?)?)?(?![\p{L}\d])|:(\d{2}))/giu;
const DATA_NUMERICA = /(?<![\d/])\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?![\d/])/g;

/** Os dias, datas e horas que a frase cita, normalizados («terca», «10:00», «04/11»). Duas frases com marcadores diferentes são ofertas diferentes, mesmo com o resto das palavras igual. */
export function marcadoresDeAgenda(frase: string): Set<string> {
  const out = new Set<string>();
  for (const m of frase.matchAll(DIA_DA_SEMANA)) out.add(semAcento(m[1]!).replace('ç', 'c'));
  for (const m of frase.matchAll(HORA_DE_RELOGIO)) out.add(`${String(Number(m[1])).padStart(2, '0')}:${m[2] ?? m[3] ?? '00'}`);
  for (const m of frase.matchAll(DATA_NUMERICA)) out.add(m[0].split('/').map((x) => x.padStart(2, '0')).join('/'));
  return out;
}
const ehData = (m: string): boolean => /^\d\d\/\d\d(?:\/\d+)?$/.test(m);
/**
 * Mesma oferta? Os dias da semana e as horas têm de ser os mesmos. A DATA numérica só separa duas ofertas quando as duas a trazem («terça (09/12)» × «terça (16/12)»);
 * uma data a mais num lado que o outro lado já dá pelo dia da semana («terça (09/12), 10h ou 16h» × «terça, 10h ou 16h») é a mesma oferta com mais detalhe.
 */
const mesmosMarcadores = (a: string, b: string): boolean => {
  const A = marcadoresDeAgenda(a);
  const B = marcadoresDeAgenda(b);
  const semData = (x: Set<string>): Set<string> => new Set([...x].filter((m) => !ehData(m)));
  const dA = [...A].filter(ehData);
  const dB = [...B].filter(ehData);
  const A0 = semData(A);
  const B0 = semData(B);
  if (A0.size !== B0.size || ![...A0].every((x) => B0.has(x))) return false;
  if (dA.length === 0 && dB.length === 0) return true;
  if (dA.length > 0 && dB.length > 0) return dA.length === dB.length && dA.every((x) => B.has(x));
  // data só de um lado: é a mesma oferta se o outro lado já tem o dia da semana (a data é só detalhe); sem dia da semana, a data é o que o distingue
  const semDataLado = dA.length === 0 ? A0 : B0;
  return [...semDataLado].some((m) => /^[a-z]+$/.test(m));
};

// ── o paciente perguntou? ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * O paciente PERGUNTOU? (a pergunta sem «?» é comum no WhatsApp). ATENÇÃO: isto é uma LISTA DE FORMAS, não um reconhecedor que erra para «perguntou». Pergunta que está FORA da lista conta como
 * NÃO-pergunta e a afirmação repetida É registrada (conta a MAIS no seco). Exemplos que ficam fora (6ª rodada, sênior): «funciona sábado», «tem algum desconto», «serve pra hérnia», «preciso levar algo»,
 * «vocês ficam em qual bairro» (na amostra de 30 perguntas novas, 13 foram reconhecidas). Quando a lista reconhece, o efeito é a explicação repetida NÃO entrar na conta. Dentro da lista a pergunta é procurada
 *   - em CADA mensagem do turno («Boa tarde» + «qual o endereço da clínica» são duas mensagens: juntá-las num texto só escondia a pergunta atrás do cumprimento);
 *   - em CADA oração da mensagem (depois de vírgula, ponto, «;» ou quebra de linha: «Bom dia, onde fica a clínica»);
 *   - depois de cumprimento, conectivo ou introdução («oi quanto custa», «ok, mas quanto tempo dura», «queria saber onde fica», «me diz qual o valor»).
 * «pode ser às 9», «tem sim, terça fica bom», «como falei, terça» e «porque eu trabalho de manhã» (conjunção) NÃO são pergunta.
 */
/** Cumprimento, conectivo ou introdução vazia que abre a oração e que se tira para ver o que vem depois (SEM o «e»: «oi e o valor» precisa do «e» para ser lido). */
const SAUDACAO =
  String.raw`oi+|ol[áa]|opa|e\s+a[ií]|bom\s+dia|boa\s+tarde|boa\s+noite|tudo\s+bem|ent[ãa]o|ah|ok|certo|mas|desculpa|por\s+favor|pf|pfv|s[óo]\s+uma\s+d[úu]vida|tenho\s+uma\s+d[úu]vida`;
const SO_SAUDACAO = new RegExp(String.raw`^(?:(?:${SAUDACAO})(?![\p{L}\p{N}])[\s,!.:-]*)+`, 'iu');
const SAUDACAO_E_CONECTIVO = new RegExp(String.raw`^(?:(?:${SAUDACAO}|e)(?![\p{L}\p{N}])[\s,!.:-]*)+`, 'iu');
/**
 * Pedido de informação: «queria/quero/gostaria de/preciso saber», «me diz/fala/explica/conta», «pode me dizer». É pergunta por si só, venha o que vier depois
 * («gostaria de saber o valor», «me explica o tratamento»): não exige palavra interrogativa.
 */
const PEDIDO_DE_INFORMACAO = new RegExp(
  String.raw`^(?:me\s+(?:diz|diga|fala|fale|conta|informa|explica|esclarece)|pode\s+me\s+(?:dizer|falar|informar|explicar|contar)|(?:queria|quero|gostaria\s+de|preciso|precisava|precisaria)\s+(?:d[eao]s?\s+)?(?:mais\s+)?(?:saber|entender|perguntar|conhecer|informa\p{L}*|detalhes|valor|pre[çc]o|endere[çc]o|hor[áa]rios?)|(?:voc[eê]s?\s+)?sabe(?:m)?\s+(?:me\s+)?(?:dizer|informar|falar|explicar)|(?:me\s+)?(?:manda|mande|passa|passe|envia|envie|diz|diga|fala|fale|conta|explica|informa|informe)(?![\p{L}\p{N}])\s+(?:para\s+mim\s+|pra\s+mim\s+)?(?:o|a|os|as|um|uma|mais)?\s*(?:valor|pre[çc]o|endere[çc]o|localiza\p{L}*|hor[áa]rios?|telefone|informa\p{L}*|detalhes))(?![\p{L}\p{N}])`,
  'iu',
);
/** O sujeito na frente da pergunta («vocês atendem sábado», «vcs aceitam cartão»). */
/** A oração é só o ASSUNTO pedido («informações», «mais informações por favor», «e a localização», «e pra quinta», «e quanto fica»): pedido curto, sem verbo. */
const SO_O_ASSUNTO = /^(?:mais\s+)?(?:informa\p{L}*|localiza\p{L}*|endere[çc]o|valor|pre[çc]o|hor[áa]rios?|telefone|detalhes)(?:\s+por\s+favor)?$/iu;
const E_PERGUNTA_CURTA = /^e\s+(?!(?:eu|ele|ela|n[óo]s|voc[êe]s?|sim|n[ãa]o|ok|tudo|ent[ãa]o)(?![\p{L}]))(?:(?:o|a|os|as|pra|para|na|no|em|de|do|da)\s+)?\p{L}+(?:\s+\p{L}+)?$/iu;
const SUJEITO_NA_FRENTE = /^(?:voc[eê]s?|vcs?|a\s+cl[ií]nica|o\s+senhor|a\s+senhora)\s+/iu;
/** Verbo de «vocês fazem/trabalham com/oferecem…» (depois do sujeito, ou sozinho se não for «faz sim/sentido»). */
const VERBO_DE_OFERTA = /^(?:faz(?:em)?|trabalha(?:m)?|oferece(?:m)?|realiza(?:m)?|trata(?:m)?|cobra(?:m)?|possui(?:m)?|usa(?:m)?)(?![\p{L}])(?!\s+(?:sim|sentido|diferen[çc]a|efeito))/iu;
const ABRE_PERGUNTA =
  /^(?:quanto|quantos|quantas|qual(?!\s+nada|\s+(?:[eé]\s+)?melhor\s+(?:pra|para)\s+(?:mim|eu))|quais|onde(?!\s+eu\s)|quem\s+(?:vai|[eé]|atende|faz)|quando\s+(?:[eé]|fica|abre|funciona|tem|posso|podemos|d[aá])|por\s+que|o\s+que|que\s+horas|como\s+(?:funciona|[eé]|faz|fazem|fica|posso|marc\p{L}*|agend\p{L}*|fa[çc]o)|aceita(?:m)?|atende(?:m)?|existe|d[aá]\s+(?:pra|para)|tem\s+(?:como|vaga|hor[áa]rio|atendimento|estacionamento|desconto)|posso(?!\s+sim|\s+(?:[àa]s?|na|no|em|dia|hoje|amanh|segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)(?![\p{L}]))|precisa(?:m)?\s+(?:de|levar|trazer)|d[óo]i|machuca|tem\s+que\s+(?:pagar|levar|trazer|ir|fazer|ter|assinar|agendar|marcar|confirmar)|[eé]\s+(?:cirurgia|caro|barato|doloroso|perigoso|invasivo|demorado|longe|perto|r[aá]pido|seguro|dif[ií]cil))(?![\p{L}])/iu;
/** A palavra interrogativa no FIM da oração («a clínica fica onde», «o tratamento funciona como»). */
const INTERROGATIVA_NO_FIM = /(?:^|\s)(?:onde|como|quando|quanto|quantos|quantas|qual|quais)\s*$/iu;
/** «e o valor», «e o endereço» (a oração inteira, com o «e»: «o valor é alto» é afirmação). */
const E_O_ASSUNTO = /^e\s+(?:o|a|os|as)\s+(?:valor|pre[çc]o|endere[çc]o|hor[áa]rios?|custo|conv[êe]nio|telefone|dura[çc][ãa]o)(?![\p{L}])/iu;
const PERGUNTA_DE_SEMPRE = /quanto\s+tempo|quanto\s+custa|qual\s+(?:[oa]\s+)?(?:valor|pre[çc]o)|como\s+(?:[eé]|funciona)\s+a\s+consulta/iu;
const ORACOES = /[.!?,;:\n]+/;

function oracaoPergunta(oracao: string): boolean {
  const o = oracao.trim();
  if (!o) return false;
  const semSaudacao = o.replace(SO_SAUDACAO, '');
  if (E_O_ASSUNTO.test(o) || E_O_ASSUNTO.test(semSaudacao)) return true;
  const nucleo = o.replace(SAUDACAO_E_CONECTIVO, '');
  if (PEDIDO_DE_INFORMACAO.test(nucleo)) return true;
  const semSujeito = nucleo.replace(SUJEITO_NA_FRENTE, '');
  return (
    ABRE_PERGUNTA.test(nucleo) ||
    ABRE_PERGUNTA.test(semSujeito) ||
    INTERROGATIVA_NO_FIM.test(nucleo) ||
    SO_O_ASSUNTO.test(nucleo) ||
    E_PERGUNTA_CURTA.test(o.replace(SO_SAUDACAO, '')) ||
    (semSujeito !== nucleo && VERBO_DE_OFERTA.test(semSujeito)) ||
    VERBO_DE_OFERTA.test(nucleo)
  );
}

const mensagemPergunta = (mensagem: string): boolean => mensagem.includes('?') || PERGUNTA_DE_SEMPRE.test(mensagem) || mensagem.split(ORACOES).some(oracaoPergunta);

/** `fala` é UMA mensagem ou as mensagens do turno (cada uma conferida sozinha). */
export function pacientePerguntou(fala: string | ReadonlyArray<string>): boolean {
  return (typeof fala === 'string' ? [fala] : fala).some(mensagemPergunta);
}

// ── as frases ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** As frases (sem os botões) de uma fala. */
function frasesDe(texto: string): string[] {
  return frasesSemAbreviacao(texto)
    .map((p) => p.frase.trim())
    .filter((f) => /[\p{L}\p{N}]/u.test(f));
}

/** As frases das últimas falas da Sofia, da mais antiga para a mais recente. Só as que o paciente JÁ leu: o texto da Sofia depois da fala dele neste turno (rascunho antes de uma ferramenta) ainda não saiu. */
export function frasesDasUltimasFalas(falas: ReadonlyArray<Fala>, quantas = ULTIMAS_FALAS_DA_SOFIA): string[] {
  let fim = falas.length - 1;
  while (fim >= 0 && falas[fim]!.papel !== 'paciente') fim--;
  return falas
    .slice(0, fim + 1)
    .filter((f) => f.papel === 'ia')
    .slice(-quantas)
    .flatMap((f) => frasesDe(f.texto));
}

export interface EntradaDaConferencia {
  /** A resposta que o modelo escreveu agora. */
  texto: string;
  /** As falas da conversa até a do paciente deste turno (a resposta de agora NÃO está nelas). */
  falas: ReadonlyArray<Fala>;
  /** O turno marcou, remarcou, cancelou ou confirmou consulta (`consultaMarcadaNoTurno`): nada é repetição. */
  consultaMarcada?: boolean;
}

/** As mensagens do paciente neste turno (desde a última da Sofia), UMA A UMA: juntá-las num texto só esconde a pergunta atrás do cumprimento. */
function mensagensDoPacienteNoTurno(falas: ReadonlyArray<Fala>): string[] {
  let fim = falas.length - 1;
  while (fim >= 0 && falas[fim]!.papel !== 'paciente') fim--;
  const partes: string[] = [];
  for (let i = fim; i >= 0 && falas[i]!.papel === 'paciente'; i--) partes.unshift(falas[i]!.texto);
  return partes;
}

export interface FraseRepetida {
  frase: string;
  /** A maior similaridade com uma frase das últimas falas (0–1). */
  similaridade: number;
}

/** As frases da resposta que repetem uma das últimas falas da Sofia (e não são isentas), com a similaridade. Vazio = nada a registrar. */
export function conferirFrasesRepetidas(e: EntradaDaConferencia): FraseRepetida[] {
  if (e.consultaMarcada || !e.texto.trim()) return [];
  const anteriores = frasesDasUltimasFalas(e.falas).filter((f) => !fraseIsenta(f) && palavrasDe(f).length >= MIN_PALAVRAS);
  if (anteriores.length === 0) return [];
  const doPaciente = mensagensDoPacienteNoTurno(e.falas);
  if (doPaciente.some((m) => PEDE_PARA_REPETIR.test(m))) return [];
  const perguntou = pacientePerguntou(doPaciente);
  const achadas: FraseRepetida[] = [];
  for (const frase of frasesDe(e.texto)) {
    if (fraseIsenta(frase) || palavrasDe(frase).length < MIN_PALAVRAS) continue;
    // ele perguntou de novo: explicar de novo é resposta; só a PERGUNTA da Sofia repetida é vício
    if (perguntou && !frase.includes('?')) continue;
    // a mesma frase com OUTRO dia ou hora é outra oferta
    const iguais = anteriores.filter((a) => mesmosMarcadores(frase, a)).map((a) => similaridade(frase, a));
    const maior = Math.max(0, ...iguais);
    if (maior >= SIMILARIDADE_MINIMA) achadas.push({ frase, similaridade: Math.round(maior * 100) / 100 });
  }
  return achadas;
}

/** Só as frases (a forma curta de `conferirFrasesRepetidas`). */
export const frasesRepetidas = (e: EntradaDaConferencia): string[] => conferirFrasesRepetidas(e).map((r) => r.frase);

/** O texto sem essas frases, como o corte de verdade o faria (e sem os botões, se a frase tirada era a oferta de horário que eles repetem). Tudo repetido, ou sobraria sem conteúdo: o texto como veio. */
export function semAsFrases(texto: string, repetidas: ReadonlyArray<string>): string {
  if (repetidas.length === 0) return texto;
  const pedacos = frasesSemAbreviacao(texto);
  const ficam = pedacos.filter((p) => !repetidas.includes(p.frase.trim()));
  if (ficam.length === pedacos.length) return texto;
  const tirouHorario = repetidas.some((f) => /(?<![\d/])\d{1,2}\s*(?:h\d{0,2}(?![\p{L}])|:\d{2})/iu.test(f)); // hora de relógio («10h», «9h30», «14:00»), não «2 horas»
  const semBotoes = tirouHorario ? ficam.filter((p) => !BOTOES.test(p.frase)) : ficam;
  const final = juntarFrases(semBotoes);
  return temConteudoUtil(final) ? final : texto;
}

function temConteudoUtil(texto: string): boolean {
  return palavrasDoTexto(texto) >= MIN_PALAVRAS_DEPOIS_DO_CORTE;
}
/** Palavras de um texto, fora os botões. */
function palavrasDoTexto(texto: string): number {
  return palavrasDe(frasesSemAbreviacao(texto).filter((p) => !BOTOES.test(p.frase)).map((p) => p.frase).join(' ')).length;
}

// ── o que o modo seco registra ──────────────────────────────────────────────────────────────────────────────────────

export interface AnaliseDoSeco {
  /** Por que repetiria: o que voltou (pergunta, afirmação ou os dois). */
  motivo: string;
  frases: number;
  /** Palavras que o corte de verdade tiraria (0 = a resposta ficaria como veio: era toda repetida, ou sobraria sem conteúdo). */
  palavrasQueSairiam: number;
  palavrasNoTotal: number;
  /** A maior similaridade entre as frases achadas e as últimas falas (0–1). */
  similaridadeMaxima: number;
  /** O título do passo no rastro, sem texto de paciente. */
  titulo: string;
}

/**
 * O que o modo seco registra quando a resposta de agora REPETIRIA: o motivo e quantas palavras o corte tiraria — NUNCA as frases (que podem trazer nome, dia ou o que o paciente falou).
 * `null` quando não há o que registrar. Função pura: não muda a resposta, não chama o modelo.
 */
export function analiseDoSeco(e: EntradaDaConferencia): AnaliseDoSeco | null {
  const achadas = conferirFrasesRepetidas(e);
  if (achadas.length === 0) return null;
  const frases = achadas.map((a) => a.frase);
  const haPergunta = frases.some((f) => f.includes('?'));
  const haAfirmacao = frases.some((f) => !f.includes('?'));
  const motivo = haPergunta && haAfirmacao ? 'pergunta e afirmação repetidas' : haPergunta ? 'pergunta repetida' : 'afirmação repetida';
  const cortada = semAsFrases(e.texto, frases);
  const restariam = frasesSemAbreviacao(e.texto).filter((p) => !frases.includes(p.frase.trim()) && !BOTOES.test(p.frase)).length;
  const palavrasNoTotal = palavrasDoTexto(e.texto);
  const palavrasQueSairiam = cortada === e.texto ? 0 : Math.max(0, palavrasNoTotal - palavrasDoTexto(cortada));
  const consequencia = palavrasQueSairiam > 0 ? `cortaria ${palavrasQueSairiam} de ${palavrasNoTotal} palavras` : (restariam === 0 ? `ficaria como veio (era a resposta toda, ${palavrasNoTotal} palavras)` : `ficaria como veio (o resto ficaria sem conteúdo, ${palavrasNoTotal} palavras)`);
  return {
    motivo,
    frases: frases.length,
    palavrasQueSairiam,
    palavrasNoTotal,
    similaridadeMaxima: Math.max(...achadas.map((a) => a.similaridade)),
    titulo: `🔁 seco: repetiria — ${motivo} (${frases.length} ${frases.length === 1 ? 'frase' : 'frases'}); ${consequencia}`,
  };
}
