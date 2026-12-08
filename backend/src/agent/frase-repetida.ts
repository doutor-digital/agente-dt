/**
 * A mesma frase da Sofia voltando igual (medido em 08/12/2026).
 *
 * O caso real é o FECHO: «Posso seguir e marcar a consulta pra terça-feira, 10h ou 16h?» escrito duas, três vezes, entre outras trocas, a um paciente que não respondeu a ele.
 * As travas que já existem não pegam isso: `repeticao.ts` só vê o pedido de nome e a MESMA pergunta em sequência (sem resposta no meio); `pergunta-respondida.ts` só trava o tema que o
 * paciente JÁ respondeu. Aqui a conferência é a mais simples: cada frase da resposta nova contra as últimas falas da própria Sofia.
 *
 * Em código, depois do modelo e antes do guardrail:
 *   1. frase da resposta parecida demais (palavras em comum ≥ SIMILARIDADE_MINIMA) com uma frase de uma das últimas ULTIMAS_FALAS_DA_SOFIA falas dela = repetida;
 *   2. com repetida, pede ao modelo para refazer UMA vez, sem as frases;
 *   3. se a refeita não serve ou repete de novo, a frase repetida SAI do texto (o resto fica; se tudo era repetido, fica o texto como veio).
 *
 * O que NUNCA é «frase repetida» (volta igual por boa razão, e cortar apagaria o dado que o paciente precisa):
 *   - o turno que marcou, remarcou, cancelou ou confirmou consulta (a confirmação traz dia, hora, valor e endereço de novo);
 *   - frase com valor em R$, endereço (rua, avenida, CEP, link de mapa…), link, telefone/chave, data com hora de consulta que ele JÁ tem, ou aviso de urgência/pronto-socorro;
 *   - os botões `[[botoes: …]]`; frase curta (menos de MIN_PALAVRAS palavras: «Perfeito!», «Combinado, te espero»);
 *   - AFIRMAÇÕES quando o paciente fez uma pergunta neste turno (explicar de novo o que ele perguntou de novo é resposta, não vício) — só as PERGUNTAS da Sofia voltam a ser conferidas;
 *   - o turno em que o paciente pede para repetir («pode repetir?», «não entendi»).
 * Atrás da chave `frase-repetida` (por unidade, nasce desligada).
 */
import { estadoDaAutomacao } from '../lib/automacoes-estado.js';
import { UNIDADES_SEM_TRAVA_DE_REEMBOLSO } from '../lib/automacoes.js';
import { juntarFrases } from './horario-oferecido.js';
import type { Fala } from './repeticao.js';
import { frasesSemAbreviacao } from './sem-pronto-socorro.js';

export const ID_FRASE_REPETIDA = 'frase-repetida';

export function fraseRepetidaLigada(slug: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!slug || UNIDADES_SEM_TRAVA_DE_REEMBOLSO.includes(slug)) return false; // Caxias e Petrópolis nunca (como as outras chaves de conversa)
  return estadoDaAutomacao(slug, ID_FRASE_REPETIDA, env.FRASE_REPETIDA_SLUGS) === 'ligado';
}

/** Quantas das últimas falas da Sofia entram na conferência (as de antes disso já são outra fase da conversa). */
export const ULTIMAS_FALAS_DA_SOFIA = 6;
/** Palavras em comum / palavras no total (Jaccard) a partir da qual duas frases são «a mesma». As frases do caso real são idênticas (1,0); 0,8 pega a mesma frase com 1–2 palavras trocadas. */
export const SIMILARIDADE_MINIMA = 0.8;
/** Frase com menos palavras que isto não conta («Perfeito, Ana!», «Combinado!»). */
export const MIN_PALAVRAS = 6;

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
const CONSULTA_QUE_JA_TEM = /sua\s+consulta|seu\s+(?:hor[áa]rio|agendamento)|confirmar\s+(?:a\s+|sua\s+)?presen[çc]a|consulta\s+marcada|(?:agendad|marcad|confirmad)[ao]|te\s+esper|agendamento\s+confirmado/i;
const URGENCIA = /pronto[- ]socorro|\bsamu\b|\b192\b|\b190\b|emerg[êe]ncia|urg[êe]ncia|sinais?\s+de\s+alerta/i;
const BOTOES = /^\s*\[\[\s*botoes\s*:/i;
const PEDE_PARA_REPETIR = /(?<![\p{L}])(?:repet(?:e|ir|a)|n[ãa]o\s+entendi|n[ãa]o\s+compreendi|como\s+assim|de\s+novo|outra\s+vez|pode\s+explicar)(?![\p{L}])/iu;

/**
 * Pedido de dado que a marcação precisa (nome, nascimento, CPF, e-mail, telefone com DDD): o paciente ainda não deu, então pedir de novo NÃO é vício — cortar o pedido deixa a
 * conversa sem a pergunta que destrava a marcação (e sobra só a resposta paralela). Repetir o pedido de NOME sem parar é assunto de `repeticao.ts`, não daqui.
 */
const PEDE_DADO_DA_MARCACAO = /(?<![\p{L}\p{N}_])(?:nome\s+completo|seu\s+nome|(?:o\s+)?seu\s+nome|data\s+de\s+nascimento|nascimento|cpf|e-?mail|telefone|ddd|celular|whatsapp)(?![\p{L}\p{N}_])/iu;

/** A frase volta igual por boa razão (dado que o paciente precisa) e fica de fora da conferência. */
export function fraseIsenta(frase: string): boolean {
  return PEDE_DADO_DA_MARCACAO.test(frase) || BOTOES.test(frase) || VALOR.test(frase) || ENDERECO.test(frase) || LINK.test(frase) || NUMERO_LONGO.test(frase) || PIX.test(frase) || CONSULTA_QUE_JA_TEM.test(frase) || URGENCIA.test(frase);
}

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

/** A fala do paciente neste turno: as mensagens dele desde a última da Sofia. */
function falaDoPacienteNoTurno(falas: ReadonlyArray<Fala>): string {
  let fim = falas.length - 1;
  while (fim >= 0 && falas[fim]!.papel !== 'paciente') fim--;
  const partes: string[] = [];
  for (let i = fim; i >= 0 && falas[i]!.papel === 'paciente'; i--) partes.unshift(falas[i]!.texto);
  return partes.join(' ');
}

/** As frases da resposta que repetem uma das últimas falas da Sofia (e não são isentas). Vazio = nada a fazer. */
export function frasesRepetidas(e: EntradaDaConferencia): string[] {
  if (e.consultaMarcada || !e.texto.trim()) return [];
  const anteriores = frasesDasUltimasFalas(e.falas).filter((f) => !fraseIsenta(f) && palavrasDe(f).length >= MIN_PALAVRAS);
  if (anteriores.length === 0) return [];
  const doPaciente = falaDoPacienteNoTurno(e.falas);
  if (PEDE_PARA_REPETIR.test(doPaciente)) return [];
  const perguntou = doPaciente.includes('?');
  const achadas: string[] = [];
  for (const frase of frasesDe(e.texto)) {
    if (fraseIsenta(frase) || palavrasDe(frase).length < MIN_PALAVRAS) continue;
    // ele perguntou de novo: explicar de novo é resposta; só a PERGUNTA da Sofia repetida é vício
    if (perguntou && !frase.includes('?')) continue;
    if (anteriores.some((a) => similaridade(frase, a) >= SIMILARIDADE_MINIMA)) achadas.push(frase);
  }
  return achadas;
}

/** O texto sem essas frases (e sem os botões, se a frase tirada era a oferta de horário que eles repetem). Tudo repetido: devolve o texto como veio. */
export function semAsFrases(texto: string, repetidas: ReadonlyArray<string>): string {
  if (repetidas.length === 0) return texto;
  const pedacos = frasesSemAbreviacao(texto);
  const ficam = pedacos.filter((p) => !repetidas.includes(p.frase.trim()));
  if (ficam.length === pedacos.length) return texto;
  // a oferta de horários saiu: os botões com os mesmos horários ficariam soltos
  const tirouHorario = repetidas.some((f) => /(?<![\d/])\d{1,2}\s*(?:h\d{0,2}(?![\p{L}])|:\d{2})/iu.test(f)); // hora de relógio («10h», «9h30», «14:00»), não «2 horas»
  const semBotoes = tirouHorario ? ficam.filter((p) => !BOTOES.test(p.frase)) : ficam;
  const final = juntarFrases(semBotoes);
  // sobrou só botões, ou uma frase solta sem conteúdo («Que bom!»): não é resposta — fica o texto como veio
  return temConteudoUtil(final) ? final : texto;
}

/** Palavras (fora os botões) que o texto precisa ter depois do corte para ainda ser uma resposta. */
export const MIN_PALAVRAS_DEPOIS_DO_CORTE = 5;
function temConteudoUtil(texto: string): boolean {
  const semBotoes = frasesSemAbreviacao(texto).filter((p) => !BOTOES.test(p.frase)).map((p) => p.frase).join(' ');
  return palavrasDe(semBotoes).length >= MIN_PALAVRAS_DEPOIS_DO_CORTE;
}

/** A instrução que acompanha o pedido de refazer. */
export function instrucaoRefazerSemFraseRepetida(repetidas: ReadonlyArray<string>): string {
  return [
    'Você acabou de escrever frases que JÁ disse nesta conversa, quase iguais:',
    ...repetidas.map((f) => `- «${f.slice(0, 200)}»`),
    'Escreva de novo a resposta SEM essas frases e sem dizer a mesma coisa com outras palavras: responda só o que é novo para o paciente agora, em tom natural e curto.',
    'Se o paciente já viu essa pergunta ou convite e não respondeu, não insista nele: termine de outro jeito (uma pergunta diferente sobre o caso dele) ou sem pergunta.',
    'Escreva SÓ a mensagem que o paciente vai ler.',
  ].join('\n');
}

export type AcaoDaFraseRepetida = 'nada' | 'refeita' | 'cortada' | 'mantida';

export interface ResultadoDaFraseRepetida {
  texto: string;
  acao: AcaoDaFraseRepetida;
  repetidas: string[];
}

/**
 * O fluxo inteiro, com a chamada ao modelo injetada (o grafo passa a dele; o teste, uma de mentira).
 * `refazer` devolve o texto novo ou null se a chamada falhou/veio com ferramenta; `serve` confere as travas do turno que a refeita não pode desfazer (horário vencido, vazamento…).
 * Sem `refazer` (plano B respondendo, sem modelo) vai direto para o corte.
 */
export async function resolverFraseRepetida(
  entrada: EntradaDaConferencia,
  opcoes: {
    refazer?: (instrucao: string) => Promise<string | null>;
    serve?: (textoRefeito: string) => boolean | Promise<boolean>;
  } = {},
): Promise<ResultadoDaFraseRepetida> {
  const repetidas = frasesRepetidas(entrada);
  if (repetidas.length === 0) return { texto: entrada.texto, acao: 'nada', repetidas };
  // De onde sai o corte: da refeita, se ela serviu mas repetiu de novo (é a resposta mais nova); senão da original. O que foi para o paciente
  // sempre passou pelas travas do turno: a refeita cortada é conferida de novo, e «mantida» devolve a ORIGINAL (nunca a refeita).
  const bases: string[] = [];
  if (opcoes.refazer) {
    const refeita = (await opcoes.refazer(instrucaoRefazerSemFraseRepetida(repetidas)))?.trim() ?? '';
    const serve = !!refeita && (opcoes.serve ? await opcoes.serve(refeita) : true);
    if (serve) {
      if (frasesRepetidas({ ...entrada, texto: refeita }).length === 0) return { texto: refeita, acao: 'refeita', repetidas };
      bases.push(refeita); // refez e repetiu de novo: a frase sai da refeita
    }
  }
  bases.push(entrada.texto);
  for (const base of bases) {
    const cortada = semAsFrases(base, frasesRepetidas({ ...entrada, texto: base }));
    if (cortada === base) continue; // era tudo repetição (ou não sobrou texto): este não serve de base
    if (base !== entrada.texto && opcoes.serve && !(await opcoes.serve(cortada))) continue;
    return { texto: cortada, acao: 'cortada', repetidas };
  }
  return { texto: entrada.texto, acao: 'mantida', repetidas };
}
