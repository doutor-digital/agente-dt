/**
 * ROBÔ CONVERSANDO COM ROBÔ (R-081, Balsas, Olímpia, Rio Verde e Taubaté, 25–26/10/2026; mesmo desenho do caso do Cerquilho, 07/12).
 *
 * Quando o «paciente» é a resposta automática de uma conta comercial («obrigado por entrar em contato, em breve retornaremos»), um menu de robô («digite 1»)
 * ou outra IA, a Sofia responde, o outro lado responde de novo, e a conversa vira um laço que gasta resposta e polui o cartão.
 *
 * O QUE JÁ EXISTIA E NÃO COBRIA ESTE CASO
 *  - `calar-paciente-em-tratamento` (paciente-em-tratamento*.ts) cala o telefone que está em `NUMEROS_INTERNOS` — uma lista escrita à mão, hoje com 6 números
 *    (a equipe e os alertas), que NÃO tem os números das clínicas da rede nem o de disparo. Robô de fora, ou de outra unidade que não está na lista, passa.
 *  - `agent/conversa-entre-sofias.ts` NÃO detecta robô: é a memória que uma Sofia (resgate) passa à outra (comercial) sobre o MESMO paciente no mesmo cartão.
 *
 * ESTA REGRA (chave `calar-robo-do-outro-lado`, nasce DESLIGADA, tem «só no papel») lê o que o «paciente» escreveu nos últimos 3 dias e cala a Sofia quando há
 * sinal FORTE de que o outro lado é automático. Por quê chave nova e não estender `calar-paciente-em-tratamento`: aquela chave está LIGADA em várias unidades; pôr
 * uma regra nova dentro dela a ligaria em todas de uma vez, sem «só no papel» e sem a prova de cada unidade.
 *
 * O LIMITE É PROPOSITALMENTE CONSERVADOR (paciente de verdade repete a mesma frase e NÃO pode ser calado). SÓ UMA REGRA: cala quando, nos últimos 3 dias, pelo menos 2 mensagens do
 * «paciente» têm cara de resposta automática E a mensagem que está chegando agora também tem essa cara — saudação de conta comercial («obrigado por entrar em contato», «em breve
 * retornaremos», «nosso horário de atendimento», «estamos fora do horário»), menu de robô («digite 1», «em que posso ajudar?») ou o outro lado se dizendo robô
 * («sou um robô», «sou a Ana, assistente virtual»).
 *  Repetição de mensagem NÃO é sinal: foi apagada (revisão do sênior, 10/12/2026), porque a regra «mesma frase 3 vezes em 30 minutos + 1 automática» calava o comerciante que
 *  repete «quero marcar consulta» com a mensagem de ausência da conta no meio. UMA saudação automática sozinha também não cala (é só a conta comercial respondendo uma vez).
 *  Não cala pelo tempo de resposta (o horário das mensagens vem do webhook e não é confiável a ponto de calar alguém) nem por conversa longa (não há prova de robô).
 *  Ficaram DE FORA, de propósito: «mensagem automática» e «resposta automática» (o paciente pergunta «isso é mensagem automática?») e
 *  «assistente/atendente virtual de/da/do…» (o paciente reclama «a assistente virtual de vocês não resolve»). Só vale o robô que SE DIZ robô na primeira pessoa.
 *
 * LIMITES DECLARADOS: (1) só impede a Sofia de RESPONDER — a escada de follow-up, a cutucada e a régua de lembretes não consultam esta chave (ficam para quando
 * o `follow-up-worker` estiver livre) e CONTINUAM mandando para o número calado; (2) toda mensagem gravada como recebida conta como fala do «paciente», inclusive
 * texto colado pela equipe; (3) reconhecedor de fala por regex: só as frases listadas acima; um robô que responde com texto livre, sem saudação nem menu (outra IA
 * conversando de verdade), NÃO é reconhecido — esse caso precisa do número em `NUMEROS_INTERNOS`; (4) quem escreve «obrigada por entrar em contato» (ou outra das frases acima)
 * 2 vezes em 3 dias é calado: foi 1 mensagem em 30 dias na rede toda, sem palavra de paciente; a nota no cartão diz o motivo e a próxima mensagem normal é respondida.
 *
 * O QUE ACONTECE: ligada, a Sofia não responde àquela mensagem e deixa UMA nota por dia no cartão com o motivo. Só isso: NÃO sai aviso para grupo nem Telegram; o que fica é a nota
 * no cartão e o registro do turno («Sofia calada — parece robô do outro lado»). A decisão é refeita a CADA mensagem que chega: enquanto a mensagem de agora tiver o sinal, a Sofia
 * segue calada; a primeira mensagem sem cara de automática é respondida normalmente. A equipe também pode: responder pelo celular da clínica,
 * apertar «Passar para a Sofia» (vale só para aquele turno, 3 minutos) ou desligar a chave da unidade. Em «só no papel» só registra («ficaria calada»).
 * Nunca lança: qualquer falha = a Sofia responde como sempre.
 */
import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { avisoRecente, marcarAviso } from './aviso-dedupe.js';
import { createKommoClient } from '../services/kommo.service.js';

export const ID_DA_AUTOMACAO_ROBO = 'calar-robo-do-outro-lado';
export const REGRA_NOTA_ROBO = 'robo-do-outro-lado';

export function estadoDoRobo(slug: string, raw: string | undefined = process.env.CALAR_ROBO_DO_OUTRO_LADO_SLUGS): Estado {
  return estadoDaAutomacao(slug, ID_DA_AUTOMACAO_ROBO, raw);
}

/** Quanto da conversa conta: sinal mais velho que isto não vale (o laço de robô acontece em horas, e a memória do cartão não deve ser eterna). */
export const JANELA_DIAS = 3;
/** Quantas mensagens com cara de automática calam sozinhas. */
export const AUTOMATICAS_PARA_CALAR = 2;
/** Duas mensagens iguais com menos de 10 s entre si são a mesma (o webhook às vezes entrega duas vezes). */
const DUPLICADA_MS = 10_000;
const LEITURA_MAX = 60;

/**
 * As frases. A fonte é POSIX-compatível (sem \b, sem lookahead) e serve ao JS (`RegExp`, flag `i`) e ao SQL do Postgres (`~*`): a MESMA medida da PR é a que o
 * código usa. «Horário de atendimento» sozinho NÃO está aqui: paciente de verdade pergunta isso; só «NOSSO horário de atendimento».
 */
export const SAUDACAO_AUTOMATICA_FONTE =
  'obrigad[oa] por (entrar em )?contato|em breve (retornaremos|responderemos|entraremos em contato)|nosso hor[aá]rio de atendimento|estamos fora do hor[aá]rio';
export const MENU_DE_ROBO_FONTE =
  'digite (o n[uú]mero|a op[cç][aã]o|[0-9])|escolha uma das op[cç][oõ]es|(^|[^a-zà-ú])(em que|como) (posso|podemos) (te |lhe |vos )?ajudar( voc[eê]| hoje)*([?!.:,]|$)';
export const SE_DIZ_ROBO_FONTE =
  'sou (a|o) [a-zçáàâãéêíóôõú]+( [a-zçáàâãéêíóôõú]+){0,2},? (a |o )?(assistente|atendente) virtual|sou um (rob[oô]|bot)([^a-zà-ú]|$)|sou uma (ia|intelig[eê]ncia artificial)([^a-zà-ú]|$)';
/** As três juntas — o que o SQL da medição e o JS usam. */
export const CARA_DE_AUTOMATICA_FONTE = `${SAUDACAO_AUTOMATICA_FONTE}|${MENU_DE_ROBO_FONTE}|${SE_DIZ_ROBO_FONTE}`;

const CARA_DE_AUTOMATICA = new RegExp(CARA_DE_AUTOMATICA_FONTE, 'i');

export interface FalaDoOutroLado {
  texto: string;
  em: Date;
}

export interface SinaisDeRobo {
  /** mensagens (sem duplicata) com cara de resposta automática */
  automaticas: number;
  /** a ÚLTIMA fala (a que está chegando) tem cara de automática — sem isto a regra (a) não cala: quem voltou a escrever normal é gente */
  ultimaAutomatica: boolean;
}

const normalizar = (t: string): string => t.toLowerCase().replace(/\s+/g, ' ').trim();

/** Puro: conta os sinais nas falas do «paciente». Só olha os últimos `JANELA_DIAS` dias. */
export function contarSinais(falas: ReadonlyArray<FalaDoOutroLado>, agora: Date): SinaisDeRobo {
  const desde = agora.getTime() - JANELA_DIAS * 86_400_000;
  const recentes = falas
    .filter((f) => f.em.getTime() >= desde && f.texto.trim())
    .map((f) => ({ n: normalizar(f.texto), t: f.em.getTime() }))
    .sort((a, b) => a.t - b.t);
  // tira a entrega dupla do webhook: a mesma fala com menos de 10 s de diferença
  const unicas = recentes.filter((f, i) => !recentes.slice(0, i).some((g) => g.n === f.n && f.t - g.t < DUPLICADA_MS));
  const automaticas = unicas.filter((f) => CARA_DE_AUTOMATICA.test(f.n)).length;
  const ultima = unicas[unicas.length - 1];
  const ultimaAutomatica = !!ultima && CARA_DE_AUTOMATICA.test(ultima.n);
  return { automaticas, ultimaAutomatica };
}

export interface DecisaoDoRobo {
  calar: boolean;
  motivo: string | null;
}

/**
 * Puro: a Sofia cala? Só com 2 ou mais falas com cara de automática nos últimos 3 dias E a fala que está chegando agora também tem essa cara.
 * Repetição não é sinal e uma automática sozinha NUNCA cala. Quem teve 2 automáticas na segunda e escreve «quero marcar consulta» na quinta é gente.
 */
export function decidirRobo(s: SinaisDeRobo): DecisaoDoRobo {
  if (s.ultimaAutomatica && s.automaticas >= AUTOMATICAS_PARA_CALAR) {
    return { calar: true, motivo: `${s.automaticas} mensagens com cara de resposta automática (saudação de conta comercial, menu de robô ou «sou o assistente virtual»)` };
  }
  return { calar: false, motivo: null };
}

/** A nota do cartão: diz o motivo e o que a equipe faz. */
export function notaDoRobo(motivo: string): string {
  return (
    `🤖 A Sofia parou de responder: parece que o outro lado é um robô (${motivo}). ` +
    'Se for uma pessoa de verdade, responda você mesmo pelo celular da clínica. Esta nota aparece no máximo 1 vez por dia.'
  );
}

export interface ResultadoDaPortaRobo {
  estado: Exclude<Estado, 'desligado'>;
  decisao: DecisaoDoRobo;
  sinais: SinaisDeRobo;
  /** a nota foi deixada agora (só ligada, 1x/dia por cartão) */
  anotou: boolean;
}

export interface DepsDaPortaRobo {
  /** as falas do paciente deste cartão nos últimos 3 dias */
  ler?: (unitId: string, leadId: number, desde: Date) => Promise<FalaDoOutroLado[]>;
  anotar?: (unit: Unit, leadId: number, texto: string) => Promise<boolean>;
  agora?: () => Date;
  estado?: Estado;
}

async function lerDoBanco(unitId: string, leadId: number, desde: Date): Promise<FalaDoOutroLado[]> {
  const msgs = await prisma.message.findMany({
    where: { role: 'user', createdAt: { gte: desde }, conversation: { unitId, leadId: String(leadId) } },
    orderBy: { createdAt: 'desc' },
    take: LEITURA_MAX,
    select: { content: true, createdAt: true },
  });
  return msgs.map((m) => ({ texto: m.content ?? '', em: m.createdAt }));
}

/** O robô manda várias mensagens de uma vez e os turnos correm juntos: só um deles deixa a nota (a marca do dia só é gravada depois que o Kommo confirma). */
const notasEmAndamento = new Set<string>();

async function anotarNoCartao(unit: Unit, leadId: number, texto: string): Promise<boolean> {
  const k = `${unit.id}:${leadId}`;
  if (notasEmAndamento.has(k)) return false;
  notasEmAndamento.add(k);
  try {
    if (await avisoRecente(unit.id, leadId, REGRA_NOTA_ROBO)) return false;
    const nota = await createKommoClient(unit).addLeadNote(leadId, texto);
    if (!nota?.id) return false;
    await marcarAviso(unit.id, leadId, REGRA_NOTA_ROBO);
    return true;
  } finally {
    notasEmAndamento.delete(k);
  }
}

/**
 * A porta do webhook: `null` = chave desligada ou nada a decidir (a Sofia segue). Ligada, devolve a decisão e, se calou, deixa a nota (1 por dia).
 * A mensagem que está chegando já foi gravada na conversa antes do turno (webhook.controller, `addMessage` do recebimento), então a leitura do banco a inclui. Nunca lança.
 */
export async function portaRoboDoOutroLado(
  args: { unit: Unit; leadId: number },
  deps: DepsDaPortaRobo = {},
): Promise<ResultadoDaPortaRobo | null> {
  const { unit, leadId } = args;
  const estado = deps.estado ?? estadoDoRobo(unit.slug);
  if (estado === 'desligado') return null;
  try {
    const agora = (deps.agora ?? (() => new Date()))();
    const desde = new Date(agora.getTime() - JANELA_DIAS * 86_400_000);
    const falas = await (deps.ler ?? lerDoBanco)(unit.id, leadId, desde);
    const sinais = contarSinais(falas, agora);
    const decisao = decidirRobo(sinais);
    let anotou = false;
    if (decisao.calar && estado === 'ligado') {
      try {
        anotou = await (deps.anotar ?? anotarNoCartao)(unit, leadId, notaDoRobo(decisao.motivo ?? ''));
      } catch (err) {
        logger.warn({ err: String(err), unit: unit.slug, leadId }, 'robo-do-outro-lado: falha ao deixar a nota (segue calada)');
      }
    }
    return { estado, decisao, sinais, anotou };
  } catch (err) {
    logger.warn({ err: String(err), unit: unit.slug, leadId }, 'robo-do-outro-lado: porta falhou — a Sofia responde como sempre');
    return null;
  }
}
