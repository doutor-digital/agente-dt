/**
 * A ETAPA DA CONVERSA no estado do grafo (PR 4 do arq-langgraph).
 *
 * Hoje a Sofia descobre sozinha, a cada turno, em que pé está o atendimento («já ofereci horário? já gerei o sinal? ele já marcou?») relendo o
 * histórico — e erra: oferece horário que nunca consultou, repete como válido o horário de dois dias atrás, marca sem o paciente ter aceitado.
 * Aqui a etapa é CALCULADA EM CÓDIGO (nó `situar`, sem modelo) a partir do que as ferramentas provaram e do cartão, gravada no estado
 * (`etapa`, `etapaDesde`), e o que o modelo lê é um bloco curto no FIM do prompt (nunca no prefixo cacheado; as ferramentas não mudam).
 *
 * CHAVE `etapa-no-estado` (por unidade; env `ETAPA_NO_ESTADO_SLUGS`, padrão DESLIGADA; sem modo seco — decisão de 03/12/2026):
 *  - `ligado`    → o nó `situar` roda antes do agente, grava o passo «🧭 etapa: X (motivo)» e o canal; o fim do prompt ganha o bloco da etapa
 *                  e 2 trocas de exemplo (escolhidas por chave determinística, sem embedding); `agendar_consulta` recusa quem ainda não aceitou
 *                  (olhando TUDO o que o paciente escreveu desde a oferta, não só a última fala), cuja agenda consultada está vencida, ou com um
 *                  dia/hora que nenhuma consulta devolveu; o nó `validar` (se ligado) barra horário citado que só existe numa consulta vencida;
 *  - `desligado` → o grafo é o de sempre (START → agent, sem superstep a mais).
 *
 * Tudo aqui é função pura: o teste confere histórico → etapa em tabela, e o simulador usa as MESMAS funções.
 */
import type { DynamicStructuredTool } from '@langchain/core/tools';
import { estadoDaAutomacao, type Estado } from '../lib/automacoes-estado.js';
import { RESPOSTA_QUE_MARCA } from '../lib/comprovante-pix.js';
import { adiouConfirmacao } from './confirmacao-adiada.js';
import { comprovantesDoTexto } from './confirmacao-so-com-crm.js';
import { SEM_PERFIL_DE_EMOJI, tirarEmojiNaoAutorizado, type PerfilDeEmoji } from './emoji-da-unidade.js';
import { fatosDoResultado, horariosDoResultado } from './fatos-do-turno.js';
import type { TraceRecorder } from './trace-recorder.js';

export const ID_ETAPA_NO_ESTADO = 'etapa-no-estado';

export function etapaNoEstadoEstado(slug: string, raw: string | undefined = process.env.ETAPA_NO_ESTADO_SLUGS): Estado {
  return estadoDaAutomacao(slug, ID_ETAPA_NO_ESTADO, raw);
}

export const ETAPAS = ['acolher', 'qualificar', 'oferecer', 'confirmar', 'pagar', 'agendado', 'paciente', 'pos_consulta'] as const;
export type Etapa = (typeof ETAPAS)[number];

import { HORAS_ATE_VENCER, mesclarConsultaDeHorarios, type ConsultaDeHorarios } from './consulta-de-horarios.js';
import { fraseDaUnidade } from './sem-promessa-de-retorno.js';
import { nomeSoDepoisPelaRegraDoPreco, PASSO_DA_TAXA_COM_A_CHAVE_JA_ENVIADA, PASSO_DA_TAXA_DEPOIS_DO_HORARIO, PASSO_DE_QUEM_FALTOU, PASSO_DO_ANEXO_DEPOIS_DA_CHAVE, PASSO_DO_SINAL_JA_PAGO, type JeitoDaConversa } from './conversa-direta.js';
// reexportados: quem já importava daqui continua importando
export { HORAS_ATE_VENCER, mesclarConsultaDeHorarios, type ConsultaDeHorarios };

export interface MensagemSimples {
  tipo: 'human' | 'ai' | 'tool';
  /** Nome da ferramenta, nas mensagens `tool`. */
  nome?: string;
  texto: string;
}

export interface EntradaDaEtapa {
  mensagens: readonly MensagemSimples[];
  consultaDeHorarios: ConsultaDeHorarios | null;
  agora: Date;
  /** O que o Kommo/cartão diz (`estadoEtapaDoLead`). */
  cartao?: {
    jaAgendadoOuPaciente: boolean;
    consultaNoCartao?: string | null;
    /** Funil de TRATAMENTO ou status ganho (142): só estes são «paciente». «Agendado» e as etapas depois dele (inclusive «Não compareceu») não são. */
    ehPaciente?: boolean;
    /** Nome da etapa do Kommo («Agendado», «Não compareceu»…): distingue quem tem consulta marcada de quem faltou. */
    etapaDoCartao?: string | null;
  } | null;
  /** A consulta que a franquia/vínculo conhece (`consultaDoLead`). `quando` em hora local da unidade. */
  consultaMarcada?: { quando: string | null; estado: 'confirmada' | 'cancelada' | 'nao_confirmada' } | null;
  /** «AAAA-MM-DDTHH:mm» na hora local da unidade (mesmo relógio de `quando`). */
  agoraLocal: string;
}

export interface ResultadoDaEtapa {
  etapa: Etapa;
  /** Frase curta para o rastro («🧭 etapa: oferecer (…)»). Sem dado de paciente. */
  motivo: string;
  /** A agenda foi consultada neste atendimento? */
  consultouAgenda: boolean;
  /** Idade da última consulta em horas (null = sem carimbo: thread antigo ou nenhuma consulta). */
  idadeDaConsultaHoras: number | null;
  /** A última consulta tem mais de `HORAS_ATE_VENCER` horas: os horários dela não valem. Só conta enquanto a venda não andou (a partir de `pagar`, `agendado`… a lista não importa mais). */
  consultaVelha: boolean;
  /** A Sofia JÁ mostrou horários ao paciente em turno anterior (há resposta dela depois de uma consulta): só então um «sim/pode/quero» responde a uma oferta. */
  ofertaFeita: boolean;
  /**
   * O que o paciente escreveu DESDE a oferta (todas as mensagens, não só a última rajada): o bloco «confirmar» manda pedir nome e forma de pagamento
   * antes de marcar, então na hora de marcar a última fala é «Maria da Silva» ou «Pix» — a escolha do horário ficou para trás. Sem oferta anterior:
   * só a rajada atual (quem diz «quinta às 14h» sem nunca ter visto a lista). Só em memória: nunca vai a rastro nem a log.
   */
  falasDesdeAOferta: string[];
  /** Em paralelo a `falasDesdeAOferta`: o que a Sofia tinha dito por último ANTES de cada fala («Posso marcar quinta às 14h?»). Uma palavra de aceite só vale como resposta a um pedido de aceite. */
  respondeA: string[];
  /** O paciente mandou um comprovante (lido pela visão) depois da última marcação/cancelamento: pagou (a unidade com taxa de reserva não gera Pix). */
  comprovanteDepoisDaOferta: boolean;
  /** «HH:MM» que só existem na consulta vencida (para o `validar`). */
  horariosVencidos: string[];
  /**
   * O que o cartão e a consulta dizem e a decisão do SINAL precisa (`sinal-reaproveitavel.ts`); só existe quando algum deles vale (o objeto fica igual para as outras conversas).
   * `faltou`: só «não compareceu|faltou|no-show» com a consulta passada; `consultaCanceladaEm`: a consulta desmarcada/cancelada («AAAA-MM-DDTHH:mm»);
   * `ehPaciente`: funil de tratamento/ganho; `consultaPorVir`: já existe consulta ainda por vir (é remarcar).
   */
  contextoDoSinal?: { faltou: boolean; consultaCanceladaEm: string | null; ehPaciente: boolean; consultaPorVir: boolean };
  /** Unidade com taxa obrigatória: alguma fala da Sofia já trouxe a chave Pix da unidade (o nó do agente calcula; sem ele, falso). Só muda o texto de «confirmar» com a chave do valor ligada. */
  chavePixJaEnviada?: boolean;
  /** Unidade com taxa obrigatória: depois da chave o paciente mandou um anexo que não foi possível ler (`situacaoDaTaxa`): não pede a taxa de novo; diz que não conseguiu abrir e pede para reenviar. */
  anexoDepoisDaChave?: boolean;
  /** Unidade com taxa obrigatória: o código ACEITOU o comprovante (desta negociação, ou o sinal de uma consulta desmarcada/cancelada que `sinal-reaproveitavel.ts` provou): nenhuma taxa nem chave (`situacaoDaTaxa`). */
  sinalJaPago?: boolean;
  /** Unidade com taxa obrigatória: o cartão diz que faltou à consulta passada e nenhum comprovante desta negociação foi aceito: passa para a equipe (`situacaoDaTaxa`). */
  faltouPassada?: boolean;
}

// ── horas ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// o `h` só vale como hora quando não começa uma palavra («2 hérnias», «dia 12 hoje» não são horários)
const HORA_NO_TEXTO = /(?<![\d:])(\d{1,2})\s*(?:(?::|hs?(?![\p{L}]))\s*(\d{2})?|horas?(?![\p{L}]))(?![\d])/giu;
/** «10,30hs», «10.30h»: a vírgula/ponto entre hora e minuto (cola no relógio antes de partir a fala em orações). */
const HORA_COM_VIRGULA = /(?<![\d:,.])(\d{1,2})[,.](\d{2})(?=\s*hs?(?![\p{L}])|\s*horas?(?![\p{L}]))/giu;
const relogio = (t: string) => t.replace(HORA_COM_VIRGULA, '$1:$2');

const AS_HORA_SEM_H = /(?<![\p{L}\d])[àa]s\s+(\d{1,2})(?![\d:/\p{L}]|\s+e\s+(?:meia|\d))/giu;
const E_MEIA = /(?<![\d:])(\d{1,2})\s+e\s+meia(?![\p{L}])/giu;

/** As horas («HH:MM») que um texto cita: «10h30», «10:30», «às 15h», «15 horas». Não confunde com data («03/12») nem valor. */
export function horasNoTexto(bruto: string): Set<string> {
  const out = new Set<string>();
  const texto = relogio(bruto);
  for (const m of texto.matchAll(HORA_NO_TEXTO)) {
    const h = Number(m[1]);
    const min = m[2] ? Number(m[2]) : 0;
    if (h < 0 || h > 23 || min > 59) continue;
    out.add(`${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`);
  }
  // «9 e meia»
  for (const m of texto.matchAll(E_MEIA)) {
    const h = Number(m[1]);
    if (h >= 0 && h <= 23) out.add(`${String(h).padStart(2, '0')}:30`);
  }
  // «às 14», «as 9» (sem o h): o paciente escreve assim ao escolher o horário
  for (const m of texto.matchAll(AS_HORA_SEM_H)) {
    const h = Number(m[1]);
    if (h >= 0 && h <= 23) out.add(`${String(h).padStart(2, '0')}:00`);
  }
  return out;
}

/** «AAAA-MM-DD HH:MM» → «HH:MM». */
const soHora = (h: string) => h.slice(11, 16);

function ultimoIndice(ms: readonly MensagemSimples[], pred: (m: MensagemSimples) => boolean): number {
  for (let i = ms.length - 1; i >= 0; i--) if (pred(ms[i])) return i;
  return -1;
}

const ehConsultaComHorario = (m: MensagemSimples) => m.tipo === 'tool' && m.nome === 'consultar_horarios' && horariosDoResultado(m.texto).length > 0;
const ehMarcacao = (m: MensagemSimples) => m.tipo === 'tool' && (m.nome === 'agendar_consulta' || m.nome === 'remarcar_consulta') && RESPOSTA_QUE_MARCA.test(m.texto.trim());
const ehCancelamento = (m: MensagemSimples) => m.tipo === 'tool' && /^Consulta de .+ cancelada/.test(m.texto.trim());
const ehSinal = (m: MensagemSimples) => m.tipo === 'tool' && m.nome === 'gerar_sinal_pix' && !!fatosDoResultado('gerar_sinal_pix', m.texto)?.sinalGerado;
/** Comprovante lido pela visão na fala do paciente: nas unidades com taxa de reserva (Boa Vista) é assim que o sinal aparece — a Sofia nunca chama gerar_sinal_pix lá. */
const IDADE_MAXIMA_DO_COMPROVANTE_MS = 48 * 3_600_000;
const ehComprovanteRecente = (agora: Date) => (m: MensagemSimples) =>
  m.tipo === 'human' && comprovantesDoTexto(m.texto).some((c) => c.recebidoEm == null || (agora.getTime() - c.recebidoEm >= 0 && agora.getTime() - c.recebidoEm <= IDADE_MAXIMA_DO_COMPROVANTE_MS));
/** A etapa do Kommo de quem FALTOU/desmarcou: não tem consulta marcada. */
const ETAPA_SEM_CONSULTA = /n[aã]o\s+compareceu|faltou|no[\s-]?show|desmarc|cancelad/i;
/** A etapa do Kommo de quem FALTOU (nunca «desmarcou»/«cancelada», que são consultas que não aconteceram, sem culpa dele). */
const ETAPA_DE_FALTA = /n[aã]o\s+compareceu|faltou|no[\s-]?show/i;
/** A etapa do Kommo de quem DESMARCOU/cancelou: a consulta não se realizou. */
const ETAPA_DESMARCADA = /desmarc|cancelad/i;
const temTexto = (m: MensagemSimples) => m.tipo === 'ai' && m.texto.trim().length > 0;

/**
 * Aceite do horário na fala do paciente: ele disse uma das horas oferecidas, o dia (da semana, do mês, «hoje/amanhã») de uma data oferecida, uma
 * ordinal («a primeira», «o segundo») OU um «sim/pode/quero/isso…» — e não adiou («te confirmo mais tarde»).
 * Largo de propósito (na dúvida, marca: recusar quem aceitou custa uma consulta; marcar sem aceite custa uma mensagem de desfazer).
 */
const ORDINAL = '(?:primeir[oa]|segund[oa]|terceir[oa]|[úu]ltim[oa])';
const ORDINAL_DA_ESCOLHA = new RegExp(`(?<![\\p{L}\\p{N}_])(?:(?:a|o)\\s+${ORDINAL}|${ORDINAL}\\s+op[çc][ãa]o)(?![\\p{L}\\p{N}_])`, 'u');
/** A Sofia ofereceu ESCOLHA («10h30 ou 14h», «qual prefere?»): «a primeira» responde a ela mesmo sem ser pergunta de sim/não. */
export function ofereceuEscolha(sofia: string): boolean {
  return /(?<![a-z])(?:qual|quais|prefere)(?![a-z])/.test(sofia) || horasNoTexto(sofia.replace(/(?<![a-z])das\s+\d{1,2}(?::\d{2}|h)?\s+(?:as|a|ate)\s+\d{1,2}(?::\d{2}|h)?/g, ' ')).size >= 2;
}
const ACEITE = new RegExp(
  `(?<![\\p{L}\\p{N}_])(?:si+m+|pode(?:\\s+ser)?|quero|fechado|fechou|combinado|confirmo|confirma(?:do)?|marca(?:do)?|topo|aceito|ok|okay|beleza|blz|perfeito|bora|show|certo|uhum|isso(?:\\s+mesmo)?|ess[ea]\\s+(?:mesm[oa]|hor[áa]rio|a[ií]|dia)|t[áa]\\s+bom|(?:a|o)\\s+${ORDINAL}|${ORDINAL}\\s+op[çc][ãa]o)(?![\\p{L}\\p{N}_])|👍`,
  'iu',
);

const DIAS_DA_SEMANA: Record<string, number> = { domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6 };
const semAcento = (t: string) => t.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const diaDaSemana = (data: string) => new Date(`${data}T12:00:00Z`).getUTCDay();

/** A transcrição de imagem/PDF («[imagem do cliente]: COMPROVANTE…») NÃO é fala do paciente: nunca escolhe horário nem aceita nada. */
const semAnexos = (fala: string) => fala.replace(/\[(?:imagem|arquivo) do cliente\]:[\s\S]*?(?=\[(?:imagem|arquivo) do cliente\]:|$)/g, ' ');
/**
 * O trecho RECUSA (o dia, a hora, a oferta)? Citar o dia ou a hora para dizer que NÃO serve («quinta eu não posso», «às 14h não posso», «amanhã estou de plantão»,
 * «amanhã tenho uma consulta») não é escolhê-lo, e uma palavra de aceite no mesmo trecho («ok, mas nenhum desses serve») não vale.
 */
const RECUSA_DO_DIA =
  /(?<![a-z])(?:nao|nem|nunca|jamais|nenhum[a]?|impossivel|infelizmente|ocupad[oa]|compromisso|ja tenho|plantao|trabalho|trabalhando|viajando|viagem|viajar|tenho (?:um |uma )?(?:consulta|exame|medico|reuniao)|esperar|quando (?:eu )?(?:receber|puder|der))(?![a-z])|(?<![a-z])depois d[eoa] (?!amanha)|(?<![a-z])ate (?:amanha|logo|la|a?\s?(?:segunda|terca|quarta|quinta|sexta|sabado|domingo))(?![a-z])/;
/**
 * A recusa DIRETA do dia/hora («quinta não posso», «14h não dá», «quinta não tem como»). Só vale COM o dia ou a hora na mesma oração (ou na oração de antes: «quinta
 * eu sempre trabalho, não posso»). Não é recusa do dia: «não posso pagar/usar/enviar…» (é do dinheiro, não do dia), nem «infelizmente»/«impossível» soltos.
 */
const RECUSA_DIRETA = /(?<![a-z])nao (?:posso|da|consigo|rola|tem como|tenho como|vou poder|poderei|vou conseguir|serve|funciona|vai dar|vai ser (?:possivel|bom)|pode)(?![a-z])(?!(?:\s+(?:pra|para))?\s+(?:pagar|usar|comprar|transferir|enviar|mandar|depositar|parcelar|adiantar|faltar|atrasar|esquecer|perder|falhar)(?![a-z]))/;
/**
 * DESISTÊNCIA, em lista DIRIGIDA: zera o aceite que veio antes. Não é o «não» genérico — esse recusaria quem aceitou e só disse «não tenho Pix» ou «não precisa pagar nada».
 */
const DESISTENCIA =
  /nao vou mais|nao quero mais|nao tenho (?:mais )?interesse|desconsider|desist|deixa (?:pra|para) la|deixa quieto|esquec[ae]|nao vou (?:poder )?(?:ir|comparecer|marcar)|vou deixar (?:por enquanto|pra depois|para depois)|volto a falar|nenhum(?:a)? d(?:e|a|o)s?s?(?:es|as|ses|sas|queles|quelas)|(?:esse|este|esses|estes|aquele|aqueles|nesse|nesses)\s+horarios?\s+nao\s+(?:da|serve|posso|consigo|rola)|nao\s+(?:da|serve|rola)\s+(?:pra|para|nesse|nesses|nenhum)/;
/** «Na terça teria algum horário?», «quarta feira tem horário», «costumo ir dia de quinta»: o dia entra numa pergunta de disponibilidade ou num hábito, não é a escolha. */
/** «não tem problema», «não faz diferença», «não precisa de outro»: negam o PROBLEMA, não o horário. */
const NEGACAO_INOFENSIVA = /(?<![a-z])nao (?:tem|ha) (?:nenhum )?problema|(?<![a-z])nao faz diferenca|(?<![a-z])nao precisa (?:de )?(?:outro|mais)|(?<![a-z])sem problema/g;
const PERGUNTA_DE_DISPONIBILIDADE = /(?<![a-z])(?:tem|teria|tera|existe|ha|sera que|queria saber|algum|alguma|disponivel|disponiveis|costumo|geralmente|normalmente|sempre|quando)(?![a-z])/;
/** «desde o dia 10», «depois do dia 5»: o dia é de outra coisa (a dor, a cirurgia), não da consulta. */
const DIA_DE_OUTRA_COISA = /(?:desde|depois d[eo]|antes d[eo]|ate|faz|ha|apos)\s+(?:o\s+|a\s+)?$/;

/** O paciente disse o DIA de uma data oferecida («quinta», «dia 10», «10/12», «amanhã») e não o recusou? `agoraLocal` = «AAAA-MM-DDTHH:mm» da unidade. */
export function escolheuODia(fala: string, horariosOferecidos: readonly string[], agoraLocal: string): boolean {
  return diasCitados(fala, horariosOferecidos, agoraLocal).size > 0;
}

/**
 * As DATAS oferecidas que a fala cita. Com `citaMesmoRecusado` conta também a oração que recusa o dia ou que é pergunta/hábito («quinta não tem como», «quinta eu sempre
 * trabalho»): é para saber QUAL dia foi recusado, não para escolher.
 */
function diasCitados(fala: string, horariosOferecidos: readonly string[], agoraLocal: string, citaMesmoRecusado = false): Set<string> {
  const achados = new Set<string>();
  const datas = [...new Set(horariosOferecidos.map((h) => h.slice(0, 10)))];
  if (datas.length === 0) return achados;
  // «de segunda a sexta» é o funcionamento da clínica, não o dia escolhido
  const todo = semAcento(semAnexos(fala)).replace(/(?<![a-z])(?:domingo|segunda|terca|quarta|quinta|sexta|sabado)\s+(?:a|ate)\s+(?:domingo|segunda|terca|quarta|quinta|sexta|sabado)(?![a-z])/g, ' ');
  const hoje = agoraLocal.slice(0, 10);
  const mais = (n: number) => new Date(Date.parse(`${hoje}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  // cada oração (vírgula, ponto, «mas», quebra de linha) é julgada sozinha: «quinta não, sexta sim» escolhe a sexta
  for (const t of todo.split(/[.,;!?\n]+|(?<![a-z])mas(?![a-z])/)) {
    if (!citaMesmoRecusado && (RECUSA_DO_DIA.test(t.replace(NEGACAO_INOFENSIVA, ' ')) || PERGUNTA_DE_DISPONIBILIDADE.test(t))) continue;
    for (const m of t.matchAll(/(?<![a-z])(domingo|segunda|terca|quarta|quinta|sexta|sabado)(?![a-z])/g)) {
      // «a segunda» (o artigo colado, sem «-feira») é a SEGUNDA OPÇÃO da lista, não a segunda-feira
      if (m[1] === 'segunda' && /(?:^|[^a-z])(?:a|o)\s+$/.test(t.slice(0, m.index)) && !/^[\s-]+feira/.test(t.slice((m.index ?? 0) + m[0].length))) continue;
      for (const d of datas) if (diaDaSemana(d) === DIAS_DA_SEMANA[m[1]]) achados.add(d);
    }
    for (const m of t.matchAll(/(?<![\d/])(?:dia\s+)?(\d{1,2})\s*(?:\/|\.)\s*(\d{1,2})(?![\d])|(?<![\d/])dia\s+(\d{1,2})(?![\d/:h])/g)) {
      if (DIA_DE_OUTRA_COISA.test(t.slice(0, m.index))) continue;
      const dia = Number(m[1] ?? m[3]);
      const mes = m[2] ? Number(m[2]) : null;
      for (const d of datas) if (Number(d.slice(8, 10)) === dia && (mes == null || Number(d.slice(5, 7)) === mes)) achados.add(d);
    }
    if (/(?<![a-z])depois de amanha(?![a-z])/.test(t)) {
      if (datas.includes(mais(2))) achados.add(mais(2));
    } else if (/(?<![a-z])amanha(?![a-z])/.test(t) && datas.includes(mais(1))) achados.add(mais(1));
    if (/(?<![a-z])hoje(?![a-z])/.test(t) && datas.includes(hoje)) achados.add(hoje);
  }
  return achados;
}

/**
 * O que a Sofia disse ANTES é um PEDIDO de aceite: a ÚLTIMA pergunta dela (com a frase de antes, que costuma trazer o horário) fala de um horário, dia, vaga ou de
 * reservar, e é de sim/não («Posso reservar quinta às 14h?», «Topa vir nesse horário?»). Uma pergunta de ESCOLHA («Qual fica melhor, 13h ou 14h?»), de espera
 * («Fico no aguardo, combinado?») ou sobre outra coisa («Já fez algum tratamento?», «Tudo bem assim?») NÃO é: o «sim/ok» que vem depois não aceita horário nenhum.
 * Texto já sem acento e em minúsculas.
 */
export function pedeAceite(sofia: string): boolean {
  const frases = sofia.split(/(?<=[.!?\p{Extended_Pictographic}])\s+|\n+/u).filter(Boolean);
  // QUALQUER pergunta da mensagem pode ser a que o «sim» responde («Posso reservar quinta às 14h? E qual é o seu nome?»)
  return frases.some((f, i) => f.includes('?') && umaPerguntaPedeAceite(f, i > 0 ? frases[i - 1] : ''));
}

const HORARIO_NA_FRASE = /horario|vaga|encaixe|nesse|\d{1,2}\s*(?::|h(?![a-z]))|(?:segunda|terca|quarta|quinta|sexta|sabado|domingo|amanha|hoje)(?![a-z])/;
const VERBO_DE_MARCAR = /(?<![a-z])(?:posso|vou|quer que eu|quer|confirm|reserv|marc|agend|fecho|deixo)/;

function umaPerguntaPedeAceite(q: string, antes: string): boolean {
  if (/(?<![a-z])(?:aguard|retorn|respond|te aviso|fico no|com calma|mes que vem|alguma coisa|assim que)/.test(q)) return false;
  // «Quer que eu veja OUTRO dia/horário?»: oferece alternativa, o «sim» não aceita o horário que veio antes
  if (/(?<![a-z])(?:outro|outra|outros|outras)\s+(?:dia|dias|horario|horarios|data|datas|opcao|opcoes|hora)(?![a-z])|mais (?:cedo|tarde)|(?<![a-z])(?:ver|veja|olhar|olho|procurar|procuro) (?:mais )?(?:outro|outra)/.test(q) && !/(?:reserv|marc|agend|confirm)/.test(q)) return false;
  // «te mostrar os horários?», «te explicar?», «te chamar?»: pedem licença para falar, não para marcar
  if (/(?:mostr|ver (?:os )?horario|explic|perguntar|ajudar|chamar|falar|passar|mandar|enviar)/.test(q) && !/(?:reserv|marc|agend|confirm|fech)/.test(q)) return false;
  // «qual fica melhor?», «prefere 13h ou 14h?»: pergunta de ESCOLHA, o «sim» não escolhe nada
  const horas = new Set(q.match(/\d{1,2}\s*(?::\d{2}|h)/g) ?? []).size;
  if (/(?<![a-z])(?:qual|quais|que horas)(?![a-z])/.test(q) || (/(?<![a-z])prefere(?![a-z])/.test(q) && horas >= 2)) return false;
  // a própria pergunta pede o aceite («Posso reservar quinta às 14h?», «Confirma segunda às 14:30?», «Prefere quinta às 14h?»)…
  if (HORARIO_NA_FRASE.test(`${antes} ${q}`) && VERBO_DE_MARCAR.test(q)) return true;
  if (HORARIO_NA_FRASE.test(q) && /(?<![a-z])(?:topa|pode ser|fica bom|serve|consegue|vem|vir|combinado|fechado|prefere)(?![a-z])/.test(q)) return true;
  // …ou é uma pergunta CURTA que remete à frase de antes («Topa?», «Pode ser?», «Fica bom?»).
  return q.trim().split(/\s+/).length <= 6 && /(?<![a-z])(?:topa|pode ser|fica bom|combinado|fechado|bora|vamos|tudo bem assim)(?![a-z])/.test(q) && HORARIO_NA_FRASE.test(antes);
}
/**
 * O paciente adia, ressalva ou vai consultar outra pessoa («te retorno à tarde», «preciso de mais informações», «vou falar com minha mãe», «deixa eu ver com meu
 * marido»): desliga o aceite. Cada frase tem teste nos dois sentidos (`r5 (2)`): «tô sem grana», «sim, se der», «caso eu consiga», «antes queria saber o valor»
 * zeram; «me manda as informações do endereço», «se for melhor pra vocês» NÃO (são do paciente aceitando, não ressalvando). «vou esperar…» zera, e só NÃO zera quando NADA vem depois
 * («vou esperar», «vou esperar então», «vou esperar vocês», «vou esperar a sua confirmação», «a confirmação de vocês»): «vou esperar seu retorno sobre o valor», «vou esperar vocês
 * abrirem horário em janeiro», «sim, mas vou esperar», «na verdade vou esperar» e «a resposta do meu marido» zeram.
 */
const RESSALVA = new RegExp(
  [
    // adia ou vai consultar outra pessoa
    'te retorno|retorno a tarde|te aviso|ainda tenho duvida|vou pensar|vou falar com|vou conversar com|vou ver com|vou consultar|(?:deixa|deixe) eu (?:ver|falar|conversar|consultar|perguntar|combinar|alinhar) com|(?:deixa|deixe) eu (?:pensar|checar|consultar)|(?:preciso|tenho que|tenho de|vou ter que) (?:ver|falar|conversar|consultar|perguntar|combinar|alinhar) com',
    // pede informação antes de decidir
    '(?:preciso de|quero|queria|gostaria de) (?:mais )?informac(?:ao|oes)|(?:preciso|quero|queria|gostaria)(?: de)?\\s+d?[ao]s?\\s+(?:mais\\s+)?informac(?:ao|oes)|mais informac(?:ao|oes)|quero saber mais|queria saber mais|saber mais sobre|(?<!sem )(?<!nenhuma )(?<!nao tenho )duvida|(?:antes|primeiro)\\s+(?:de\\s+\\w+\\s+)?(?:eu\\s+)?(?:queria|quero|preciso|gostaria de|vou|posso)\\s+(?:de\\s+)?(?:saber|ver|perguntar|entender|conhecer)',
    // condicional: o «sim» vem com condição
    'so se|se for(?! possivel)(?! (?:melhor|mais facil|mais pratico|bom|conveniente) (?:pra|para) (?:voces|vcs|voce|vc|a clinica|clinica|o senhor|a senhora))|se der(?! certo(?! (?:no meu|na minha|nos meus|nas minhas|com o meu|com a minha|com meu|com minha|pra mim|para mim)(?![a-z])))|caso eu (?:consiga|possa|puder)|se eu (?:conseguir|puder)|depende|desde que',
    // dinheiro ou espera
    'caro|puxado|sem condicoes|nao tenho (?:o |a )?(?:dinheiro|grana)|sem (?:dinheiro|grana)|nao tenho como pagar|vou esperar(?!\\s+(?:voces?|vcs?)[^a-z0-9]*$|\\s+(?:(?:a|o|pela|pelo|por|de|da|do) )*(?:sua|seu) (?:confirmacao|retorno|resposta|ligacao|contato|mensagem|aviso)[^a-z0-9]*$|\\s+(?:(?:a|o|pela|pelo|por|de|da|do) )*(?:confirmacao|retorno|resposta|ligacao|contato|mensagem|aviso) (?:de voces|de vcs|da clinica|de clinica)[^a-z0-9]*$|(?:\\s+entao)?[^a-z0-9]*$)|(?<=(?:na verdade|so que|porem|contudo|todavia|entretanto)\\s+)vou esperar(?:\\s+entao)?[^a-z0-9]*$|mes que vem',
  ]
    .map((x) => `(?<![a-z])(?:${x})(?![a-z])`)
    .join('|'),
);

/** Uma palavra de aceite só vale numa resposta CURTA («sim», «pode ser esse mesmo»): «Sim minha mãe passa pomada…» responde a outra pergunta. */
const MAX_PALAVRAS_DO_ACEITE = 4;
const MAX_PALAVRAS_DO_DIA = 8;

/**
 * Aceitou? Cada mensagem é lida na ordem, oração por oração (vírgula, ponto, «mas», quebra de linha):
 *  - escolher (hora ou dia oferecido) ou aceitar («sim», «pode ser», ordinal… numa resposta curta e que não seja pergunta) LIGA o aceite;
 *  - oração com negação («não quero», «esse horário não dá», «às 14h não posso», «amanhã estou de plantão») não escolhe nem aceita nada;
 *  - DESISTÊNCIA («não vou mais», «desconsidere», «nenhum desses serve») e adiamento («te confirmo mais tarde») DESLIGAM — e uma escolha DEPOIS religa.
 * Vale o estado no fim.
 */
export function aceitouOHorario(
  falas: string | readonly string[],
  horariosOferecidos: readonly string[],
  opcoes: { palavraDeAceite?: boolean; agoraLocal?: string; respondeA?: readonly string[] } = {},
): boolean {
  const brutas = typeof falas === 'string' ? [falas] : falas;
  const pares = brutas.map((f, i) => {
    const antes = opcoes.respondeA ? semAcento(opcoes.respondeA[i] ?? '') : null;
    const inteira = antes;
    const proposta = antes === null ? null : antes.split(/(?<=[.!?\p{Extended_Pictographic}])\s+|\n+/u).filter(Boolean).slice(-2).join(' ');
    return { fala: semAnexos(f), pedido: antes === null ? true : pedeAceite(antes), escolha: antes === null ? true : ofereceuEscolha(antes), proposta, inteira };
  }).filter((x) => x.fala.trim());
  const lista = pares.map((x) => x.fala);
  if (lista.length === 0) return false;
  const oferecidas = new Set(horariosOferecidos.map((h) => (h.length >= 16 ? soHora(h) : h)));
  const agoraLocal = opcoes.agoraLocal ?? new Date().toISOString().slice(0, 16);
  let aceitou = false;
  // O QUE foi escolhido/aceito, como VAGAS inteiras («AAAA-MM-DD HH:MM»): a recusa só desliga o aceite se recusar uma dessas vagas — «sexta sim, quinta não posso»
  // escolhe a sexta. Dia e hora se cruzam pelas vagas oferecidas («quinta, mas às 14h não dá»; «sexta às 9h pode, quinta às 9h não posso»).
  const vagas = [...new Set(horariosOferecidos.map((h) => (h.length >= 16 ? `${h.slice(0, 10)} ${soHora(h)}` : `? ${h}`)))];
  const vagasDe = (horas: readonly string[], dias: ReadonlySet<string>) =>
    horas.length || dias.size ? vagas.filter((v) => (!horas.length || horas.includes(v.slice(-5))) && (!dias.size || dias.has(v.slice(0, 10)))) : [];
  let escolhidas = new Set<string>();
  let incerta = false; // o «sim» não disse QUAL vaga aceita (a Sofia não citou nenhuma): qualquer recusa direta de vaga oferecida desliga
  const zerar = () => {
    aceitou = false;
    escolhidas = new Set();
    incerta = false;
  };
  for (const [k, fala] of lista.entries()) {
    if (adiouConfirmacao(fala)) {
      zerar();
      continue;
    }
    const semMas = relogio(semAcento(fala));
    const masAntesDoEsperar = /(?<![a-z])mas[\s,.;…]*(?:na verdade\s+)?vou esperar(?![a-z])/.test(semMas);
    const normal = semMas.replace(/(?<![a-z])mas(?![a-z])/g, ',');
    // o dia/hora citado na oração de antes (a recusa pode vir numa oração sem dia: «quinta eu sempre trabalho, não posso»)
    let citadoAntes: { horas: string[]; dias: Set<string> } | null = null;
    for (const [, texto, fim] of normal.matchAll(/([^.,;!?\n]+)([.,;!?\n]*)/g)) {
      const citado = {
        horas: [...horasNoTexto(texto)].filter((h) => oferecidas.has(h)),
        dias: diasCitados(texto, horariosOferecidos, agoraLocal, true),
      };
      const antes = citadoAntes;
      if (texto.trim()) citadoAntes = citado;
      if (!texto.trim()) continue;
      // «sim, mas vou esperar»: o «mas» virou vírgula, então o «vou esperar» seco chega aqui sozinho; depois de «mas» ele é ressalva (a exceção é só para o «vou esperar» de quem já foi avisado)
      if (DESISTENCIA.test(texto) || RESSALVA.test(texto) || (masAntesDoEsperar && /^\s*vou esperar/.test(texto))) {
        zerar();
        continue;
      }
      if (RECUSA_DO_DIA.test(texto.replace(NEGACAO_INOFENSIVA, ' '))) {
        // «sim, mas quinta não posso», «ok, mas às 14h não dá»: recusar o dia ou a hora ESCOLHIDOS desliga o aceite que veio antes. Recusar OUTRO («sexta sim, quinta não
        // posso»), negar outra coisa («sim, não tenho Pix», «hoje não posso pagar») ou dizer «não sei usar o Waze» na frase do dia não toca nele.
        if (aceitou && RECUSA_DIRETA.test(texto)) {
          // sem dia na oração, herda o da oração de antes SÓ se esta for a negação seca («não posso», «não dá»): «lembrei que não posso hj à tarde» tem o próprio dia (que não reconheço)
          const seca = texto.trim().split(/\s+/).length <= 4;
          const alvo = citado.horas.length || citado.dias.size ? citado : seca ? antes : null;
          // negação seca sem dia nem hora na oração de antes («Sim. Não posso»): recusa o que foi aceito, seja o que for
          const recusadas = alvo && (alvo.horas.length || alvo.dias.size) ? vagasDe(alvo.horas, alvo.dias) : seca && !citado.horas.length && !citado.dias.size ? vagas : [];
          if (incerta ? recusadas.length > 0 : recusadas.some((v) => escolhidas.has(v))) {
            // tira só a vaga recusada: quem trocou a quinta pela sexta e depois recusa a quinta continua aceitando a sexta
            for (const v of recusadas) escolhidas.delete(v);
            if (incerta || escolhidas.size === 0) zerar();
          }
        }
        continue;
      }
      // um DIA solto só escolhe em frase curta: «Foi a venda hoje para o paciente Fulano…» cita o dia, não o escolhe
      const curta = texto.trim().split(/\s+/).length <= MAX_PALAVRAS_DO_DIA;
      const diasEscolhidos = curta ? diasCitados(texto, horariosOferecidos, agoraLocal) : new Set<string>();
      const escolheu = citado.horas.length > 0 || diasEscolhidos.size > 0;
      // «quero», «pode», «ok»… só respondem a uma oferta que o paciente JÁ viu; sem oferta anterior («quero marcar uma consulta») a palavra não é aceite
      const palavra = opcoes.palavraDeAceite !== false && (pares[k].pedido || (pares[k].escolha && ORDINAL_DA_ESCOLHA.test(texto))) && !fim.includes('?') && texto.trim().split(/\s+/).length <= MAX_PALAVRAS_DO_ACEITE && ACEITE.test(texto);
      if (escolheu || palavra) {
        aceitou = true;
        if (escolheu) {
          if (incerta) {
            escolhidas = new Set(); // a escolha explícita diz qual vaga o «sim» de antes aceitava
            incerta = false;
          }
          for (const v of vagasDe(citado.horas, diasEscolhidos)) escolhidas.add(v);
          if (!escolhidas.size) incerta = true; // «quinta às 9h» onde o 9h só existe na sexta: não sei qual vaga é; recusar qualquer uma desliga
        } else {
          // o «sim» aceita o que a Sofia propôs (as duas últimas frases dela; sem vaga nelas, a mensagem inteira; sem vaga nenhuma, qualquer recusa direta de uma vaga oferecida desliga)
          const dela = (t: string) => vagasDe([...horasNoTexto(t)].filter((h) => oferecidas.has(h)), diasCitados(t, horariosOferecidos, agoraLocal, true));
          const propostas = dela(pares[k].proposta ?? '');
          const lidas = propostas.length ? propostas : dela(pares[k].inteira ?? '');
          for (const v of lidas.length ? lidas : vagas) escolhidas.add(v);
          if (lidas.length !== 1 && !ORDINAL_DA_ESCOLHA.test(texto)) incerta = true; // a Sofia propôs 0 ou 2+ vagas («quinta 14h? ou sexta 9h?») e o «sim» não diz qual: recusar qualquer uma desliga («a segunda» escolhe uma das opções: recusar outra não derruba)
        }
      }
    }
  }
  return aceitou;
}

/** O que o paciente disse desde a última resposta da Sofia (rajada de mensagens). */
export function falaDesdeAUltimaResposta(ms: readonly MensagemSimples[]): string {
  const i = ultimoIndice(ms, temTexto);
  return ms
    .slice(i + 1)
    .filter((m) => m.tipo === 'human')
    .map((m) => m.texto)
    .join('\n');
}

/**
 * A janela da OFERTA: a última consulta com horários que a Sofia JÁ apresentou (há resposta dela depois) numa negociação ainda aberta (depois da
 * última marcação/cancelamento). Devolve o índice da primeira resposta da Sofia depois dela — o que o paciente escreveu dali em diante responde à
 * oferta, inclusive nome, pagamento e «isso» pedidos antes de marcar. -1 = nenhuma oferta feita.
 */
export function indiceDaOferta(ms: readonly MensagemSimples[], depoisDe = -1): number {
  for (let i = ms.length - 1; i > depoisDe; i--) {
    if (!ehConsultaComHorario(ms[i])) continue;
    const j = ms.findIndex((m, k) => k > i && temTexto(m));
    if (j >= 0) return j;
  }
  return -1;
}

function minutosDe(local: string): number | null {
  const t = Date.parse(`${local.slice(0, 16)}:00Z`);
  return Number.isNaN(t) ? null : t / 60_000;
}

/** A consulta (hora local) já ficou para trás? Folga de 4 h, como `consultaNoPassado`. */
function passou(quando: string | null | undefined, agoraLocal: string): boolean {
  if (!quando) return false;
  const q = minutosDe(quando);
  const a = minutosDe(agoraLocal);
  if (q == null || a == null) return false;
  return q + 240 < a;
}

/**
 * O dia e a hora («AAAA-MM-DDTHH:mm») da consulta que a ferramenta de marcar devolveu: «Consulta marcada para terça-feira, 08/09/2026 às 10:30»,
 * «Remarcada de … para quinta, 10/12/2026 às 14:00», «Consulta marcada para 2026-11-30 às 09:00». Numa remarcação vale a data NOVA (a que vem depois do
 * PRIMEIRO « para » que segue o «Remarcada de …»: a data antiga não tem «para» dentro). Data sem ano («10/12») assume o ano de `agoraLocal`, o seguinte se isso
 * cair mais de 6 meses para trás e o anterior se cair mais de 6 meses para a frente. Data que não existe («31/02»): null. Sem data legível: null.
 */
export function quandoDaMarcacao(texto: string, agoraLocal: string): string | null {
  const t = texto.trim();
  const resto = /^Remarcada de .*?\s+para\s+(.*)$/is.exec(t)?.[1] ?? /(?:marcada|remarcada)\s+para\s+(.*)$/is.exec(t)?.[1] ?? null;
  if (resto == null) return null;
  const hora = /(?:^|\s)[àa]s\s+(\d{1,2}):(\d{2})/.exec(resto);
  const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(resto);
  const br = /(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?(?![\d/])/.exec(resto);
  let ano: number, mes: number, dia: number;
  if (iso && (!br || (iso.index ?? 0) <= (br.index ?? 0))) {
    [ano, mes, dia] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  } else if (br) {
    dia = Number(br[1]);
    mes = Number(br[2]);
    const hoje = Date.parse(`${agoraLocal.slice(0, 10)}T12:00:00Z`);
    if (Number.isNaN(hoje)) return null;
    const existe = (a: number) => new Date(Date.UTC(a, mes, 0)).getUTCDate() >= dia;
    if (br[3]) ano = Number(br[3]);
    else {
      // sem ano: o ano (anterior, este ou seguinte) em que a data EXISTE e cai mais perto de hoje (29/02 só existe em bissexto)
      const y = new Date(hoje).getUTCFullYear();
      const perto = [y - 1, y, y + 1].filter(existe).sort((p, q) => Math.abs(Date.UTC(p, mes - 1, dia, 12) - hoje) - Math.abs(Date.UTC(q, mes - 1, dia, 12) - hoje));
      if (!perto.length) return null;
      ano = perto[0];
    }
  } else {
    return null;
  }
  // data que existe de verdade (31/02 não)
  if (mes < 1 || mes > 12 || dia < 1 || new Date(Date.UTC(ano, mes, 0)).getUTCDate() < dia) return null;
  const hh = hora ? String(Number(hora[1])).padStart(2, '0') : '23';
  const mm = hora ? hora[2] : '59';
  const quando = `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}T${hh}:${mm}`;
  return minutosDe(quando) == null ? null : quando;
}

/**
 * As falas do paciente depois do índice `desde` (incluso: a própria resposta da Sofia que fez a oferta, para a 1ª fala), cada uma com o que a Sofia tinha dito
 * por último antes dela. `desde` = -1 → a conversa toda.
 */
function falasEContexto(ms: readonly MensagemSimples[], desde: number): { falas: string[]; respondeA: string[] } {
  const falas: string[] = [];
  const respondeA: string[] = [];
  let ultimaDaSofia = desde >= 0 && temTexto(ms[desde]) ? ms[desde].texto : '';
  for (let i = desde + 1; i < ms.length; i++) {
    const m = ms[i];
    if (temTexto(m)) ultimaDaSofia = m.texto;
    else if (m.tipo === 'human' && m.texto.trim()) {
      falas.push(m.texto);
      respondeA.push(ultimaDaSofia);
    }
  }
  return { falas, respondeA };
}

/**
 * A etapa. Ordem de decisão (a primeira que casa): consulta futura marcada → agendado; consulta que passou → pos_consulta; cartão no funil de
 * tratamento ou ganho → paciente; consulta no cartão (a menos que tenha sido cancelada) → agendado/pos_consulta; marcou neste thread → agendado;
 * sinal gerado OU comprovante recebido e nada marcado depois → pagar; agenda consultada → confirmar (ele escolheu uma hora/dia oferecido, em
 * qualquer mensagem desde a oferta) ou oferecer; primeira conversa → acolher; senão qualificar. Pura: o teste confere cada linha.
 */
export function calcularEtapa(e: EntradaDaEtapa): ResultadoDaEtapa {
  const ms = e.mensagens;
  const iConsulta = ultimoIndice(ms, ehConsultaComHorario);
  const consultouAgenda = iConsulta >= 0;
  const idade = e.consultaDeHorarios ? (e.agora.getTime() - Date.parse(e.consultaDeHorarios.em)) / 3_600_000 : null;
  const idadeOk = idade != null && Number.isFinite(idade) ? Math.max(0, idade) : null;
  const consultaVelha = consultouAgenda && idadeOk != null && idadeOk >= HORAS_ATE_VENCER;
  const horariosOferecidos = e.consultaDeHorarios?.horarios ?? (consultouAgenda ? horariosDoResultado(ms[iConsulta].texto) : []);
  const horariosVencidos = consultaVelha ? [...new Set(horariosOferecidos.map(soHora))] : [];
  const iMarcou = ultimoIndice(ms, ehMarcacao);
  const iCancelou = ultimoIndice(ms, ehCancelamento);
  // a negociação em aberto começa na última marcação ou cancelamento: o que veio antes não é oferta desta
  const iOferta = indiceDaOferta(ms, Math.max(iMarcou, iCancelou));
  const ofertaFeita = iOferta >= 0;
  const { falas: falasDesdeAOferta, respondeA } = falasEContexto(ms, ofertaFeita ? iOferta : ultimoIndice(ms, temTexto));
  // o comprovante só vale como pagamento de ESTA negociação: depois de uma oferta já feita (sem oferta ainda não há o que pagar; o sinal gerado tem o
  // próprio caminho, `iSinal`), da última marcação e do último cancelamento, e com menos de 48 h quando a leitura traz a hora de recebimento
  const iComprovanteBruto = ultimoIndice(ms, ehComprovanteRecente(e.agora));
  const iComprovante = iOferta >= 0 && iComprovanteBruto > iOferta && iComprovanteBruto > iMarcou && iComprovanteBruto > iCancelou ? iComprovanteBruto : -1;
  // só quando o comprovante é o MOTIVO do `pagar`: um Pix de sinal gerado depois dele devolve o texto do sinal
  const comprovanteDepoisDaOferta = iComprovante >= 0 && iComprovante > ultimoIndice(ms, ehSinal);
  // quem já pagou o sinal, marcou, é paciente ou já passou não precisa mais da lista: a validade da consulta só vale enquanto a venda não andou
  const vence = (etapa: Etapa) => etapa === 'acolher' || etapa === 'qualificar' || etapa === 'oferecer' || etapa === 'confirmar';
  // o que o cartão e a consulta dizem do sinal (ver `ResultadoDaEtapa.contextoDoSinal`); lido na hora de montar o resultado, quando as consultas abaixo já foram contadas
  const contextoDoSinalDaConversa = (): Pick<ResultadoDaEtapa, 'contextoDoSinal'> => {
    const etapaDoCartao = e.cartao?.etapaDoCartao ?? '';
    const noCartao = e.cartao?.consultaNoCartao ?? null;
    const faltou = ETAPA_DE_FALTA.test(etapaDoCartao) && !!noCartao && passou(noCartao, e.agoraLocal);
    const consultaCanceladaEm =
      e.consultaMarcada?.estado === 'cancelada' && e.consultaMarcada.quando
        ? e.consultaMarcada.quando
        : ETAPA_DESMARCADA.test(etapaDoCartao) && !ETAPA_DE_FALTA.test(etapaDoCartao) && noCartao
          ? noCartao
          : null;
    const ehPaciente = !!e.cartao?.ehPaciente;
    const daFranquiaPorVir = !!e.consultaMarcada && e.consultaMarcada.estado !== 'cancelada' && !!e.consultaMarcada.quando && !passou(e.consultaMarcada.quando, e.agoraLocal);
    const daSofiaPorVir = iMarcou >= 0 && iMarcou > iCancelou && !passou(quandoDaMarcacao(ms[iMarcou].texto, e.agoraLocal), e.agoraLocal);
    const consultaPorVir = daFranquiaPorVir || daSofiaPorVir;
    return faltou || consultaCanceladaEm || ehPaciente || consultaPorVir ? { contextoDoSinal: { faltou, consultaCanceladaEm, ehPaciente, consultaPorVir } } : {};
  };
  const r = (etapa: Etapa, motivo: string): ResultadoDaEtapa => ({
    etapa,
    motivo,
    consultouAgenda,
    idadeDaConsultaHoras: idadeOk,
    consultaVelha: consultaVelha && vence(etapa),
    ofertaFeita,
    falasDesdeAOferta,
    respondeA,
    comprovanteDepoisDaOferta,
    horariosVencidos: consultaVelha && vence(etapa) ? horariosVencidos : [],
    ...contextoDoSinalDaConversa(),
  });

  // Cancelada: a franquia diz «cancelada» OU o último evento da conversa é o cancelamento (e nada foi marcado depois). Nesse caso a data que ficou no
  // cartão é de uma consulta que não existe mais: não é «agendado» (remarcar o quê?) nem «pós-consulta» (perguntar como foi o que não houve).
  // «Não compareceu»/«Desmarcou» com a data PASSADA no cartão: a consulta não aconteceu. Não é pós-consulta («pergunte como foi») nem «agendado»
  // por causa dela; segue a conversa e a Sofia reoferece. Mas o cartão pode continuar em «Não compareceu» com a data antiga e a franquia já ter uma
  // consulta NOVA (a equipe remarcou), ou a Sofia ter remarcado neste atendimento: só a consulta e a marcação cuja data JÁ passou são ignoradas;
  // a consulta futura (da franquia ou da Sofia) vence e a etapa é «agendado». Marcação sem data legível não prova nada: segue ignorada.
  const faltouPassada =
    ETAPA_SEM_CONSULTA.test(e.cartao?.etapaDoCartao ?? '') && !!e.cartao?.consultaNoCartao && passou(e.cartao.consultaNoCartao, e.agoraLocal);
  const aindaPorVir = (quando: string | null | undefined) => !!quando && !passou(quando, e.agoraLocal);
  const marcouDepois =
    iMarcou >= 0 && iMarcou > iCancelou && (!faltouPassada || aindaPorVir(quandoDaMarcacao(ms[iMarcou].texto, e.agoraLocal)));
  const cancelada = !marcouDepois && (e.consultaMarcada?.estado === 'cancelada' || iCancelou >= 0);
  const marcada =
    e.consultaMarcada && e.consultaMarcada.estado !== 'cancelada' && (!faltouPassada || aindaPorVir(e.consultaMarcada.quando)) ? e.consultaMarcada : null;
  if (marcada?.quando) {
    return passou(marcada.quando, e.agoraLocal) ? r('pos_consulta', 'a consulta marcada já passou') : r('agendado', 'consulta marcada ainda por vir');
  }
  if (marcada && !marcada.quando) return r('agendado', 'consulta marcada (sem data lida)');
  // «paciente» só no funil de tratamento ou ganho (142). «Agendado» e as etapas depois dele (inclusive «Não compareceu») NÃO são paciente: sem data
  // de consulta no cartão, seguem o que a conversa mostra.
  if (e.cartao?.ehPaciente) return r('paciente', 'o cartão está no funil de tratamento ou ganho');
  const noCartao = cancelada || faltouPassada ? null : (e.cartao?.consultaNoCartao ?? null);
  if (noCartao && passou(noCartao, e.agoraLocal)) return r('pos_consulta', 'a consulta do cartão já passou');
  if (noCartao) return r('agendado', 'consulta no cartão ainda por vir');
  // «Agendado» (ou depois) sem data legível e sem franquia que diga o contrário: já tem consulta; não vender de novo. Quem faltou/desmarcou NÃO tem.
  if (!cancelada && e.cartao?.jaAgendadoOuPaciente && !ETAPA_SEM_CONSULTA.test(e.cartao.etapaDoCartao ?? '')) return r('agendado', 'o cartão está numa etapa de agendado, sem data de consulta lida');

  if (marcouDepois) return r('agendado', 'marcou neste atendimento');

  const iSinal = ultimoIndice(ms, ehSinal);
  const iPago = Math.max(iSinal, iComprovante);
  if (iPago >= 0 && iPago > iMarcou && iPago > iCancelou) {
    return r('pagar', iSinal >= iComprovante ? 'o sinal já foi gerado e a consulta ainda não foi marcada' : 'o paciente mandou o comprovante e a consulta ainda não foi marcada');
  }

  if (consultouAgenda) {
    if (consultaVelha) return r('oferecer', `a última consulta à agenda tem ${Math.floor(idadeOk!)} h: vencida, é preciso consultar de novo`);
    // só a escolha EXPLÍCITA (hora, dia, ordinal) leva a «confirmar»; o «sim» solto é aceite para marcar (`podeAgendar`), mas não diz qual horário
    const escolheu = aceitouOHorario(falasDesdeAOferta, horariosOferecidos, { palavraDeAceite: false, agoraLocal: e.agoraLocal });
    return escolheu ? r('confirmar', 'o paciente escolheu um dos horários oferecidos') : r('oferecer', 'agenda consultada, sem escolha do paciente ainda');
  }
  if (!ms.some((m) => m.tipo === 'ai')) return r('acolher', 'primeiro turno da conversa');
  return r('qualificar', 'conversa em andamento, agenda ainda não consultada');
}

// ── o que o modelo lê ───────────────────────────────────────────────────────────────────────────────────────────────
const PROXIMO_PASSO: Record<Etapa, string> = {
  acolher: 'Cumprimente, peça o nome e entenda o motivo do contato. Não ofereça dia nem horário ainda.',
  qualificar: 'Entenda a queixa (onde dói, há quanto tempo, o que atrapalha). Quando o paciente quiser marcar, consulte a agenda ANTES de falar de dia ou horário.',
  oferecer: 'Ofereça só os horários que consultar_horarios devolveu e peça a escolha. Ainda não chame agendar_consulta.',
  confirmar: 'O paciente escolheu um horário oferecido: confirme o dia e a hora com ele, junte o que falta (nome, forma de pagamento) e só então chame agendar_consulta.',
  pagar: 'O link/Pix do sinal já foi enviado: não gere de novo. Aguarde o comprovante e siga as regras de pagamento da unidade.',
  agendado: 'A consulta já está marcada: oriente e tire dúvidas. Não ofereça outros horários nem marque de novo; se ele quiser mudar, use remarcar_consulta.',
  paciente: 'Ele já é paciente da clínica: atenda como paciente, sem vender avaliação.',
  pos_consulta: 'A consulta dele já passou: se foi, pergunte como foi e ofereça o próximo passo; se ele faltou, ofereça um novo horário pela agenda (consultar_horarios). Não confirme nem repita o horário antigo.',
};

/**
 * O «próximo passo» das etapas «acolher» e «qualificar» nas unidades com a REGRA DO PREÇO (<valor_e_horario>, `conversa-direta.ts`). SEM isto o bloco da etapa — que vai no FIM do prompt,
 * onde pesa mais — repetia o texto da rede («peça o nome», «o que atrapalha») e contradizia o <valor_e_horario> e o <coleta_nome>. `undefined` = a regra não vale na unidade: o texto de
 * SEMPRE, byte a byte (decisão do sênior no #882: Caxias, Timbó e as outras, mesmo com a chave `nome-na-hora-de-marcar`, ficam como na main).
 *  - acolher: o nome só depois do horário escolhido (sem agenda: na hora de marcar); a 1ª mensagem que já traz a dor segue o <valor_e_horario>, com as exceções e o sinal vago.
 *  - qualificar: UMA pergunta da dor; contou (e o valor ainda não foi dado), vem o valor + 2 horários (sem agenda: só o valor), sem pergunta de impacto.
 */
/** a pergunta que NÃO é do preço (convênio, endereço…) tem a resposta dela primeiro: o valor + 2 horários não a atropela */
const OUTRA_PERGUNTA = ' Se ele também perguntou outra coisa (convênio, endereço, atestado), responda isso primeiro, na mesma mensagem.';
const EXCECOES_DO_VALOR = ' Exceções (<valor_e_horario>): na 2ª pergunta do preço, ou se ele disser que só quer o valor ou que não quer contar, o valor vai na 1ª frase (siga <preco_insistido>).';
const sinalVago = (jeito: JeitoDaConversa): string =>
  jeito.semPerguntaDeAlerta
    ? ''
    : ' Fala vaga de sinal de alerta («dormência», «formigamento»): a pergunta de UM sinal vem antes do valor, menos na 2ª pergunta do preço ou no «só quero o valor» (aí o valor vai primeiro).';

/**
 * Taxa de reserva OBRIGATÓRIA (Boa Vista): o valor da consulta é o total com as duas partes e, junto dos horários, vai o pedido do antecipado no Pix (abate do total; a vaga só existe depois dele).
 * Só com agenda (sem agenda não há horário a garantir) e só quando o jeito traz `taxaObrigatoria`; em qualquer outra unidade o texto é o de sempre, byte a byte.
 */
const AVISO_DA_TAXA_NA_ETAPA = ` Esta unidade tem taxa de reserva obrigatória: depois dos horários, em UMA frase, o antecipado no Pix (a «taxa de agendamento») garante a vaga (ele abate do total; a chave Pix só vai depois que ele escolher o horário); nunca ofereça pagar na clínica; ${PASSO_DA_TAXA_DEPOIS_DO_HORARIO}.`;
const taxaNaEtapa = (jeito: JeitoDaConversa): string => (jeito.taxaObrigatoria && !jeito.semAgenda ? AVISO_DA_TAXA_NA_ETAPA : '');

/** A regra do preço vale nesta unidade (com ou sem agenda)? */
const comRegraDoPreco = (jeito: JeitoDaConversa | null | undefined): jeito is JeitoDaConversa => !!jeito && jeito.valorEHorario && !jeito.conduzirDireto;

/**
 * Etapa «confirmar» em unidade com TAXA obrigatória (Boa Vista) e a chave do valor ligada: escolhido o horário, o passo é a TAXA (Pix + comprovante). O texto de sempre manda «junte o que falta (nome,
 * forma de pagamento) e só então chame agendar_consulta» e o exemplo «Maria da Silva, vou pagar na clínica» marca a consulta: o contrário do `<agendamento>` da unidade (a vaga só existe com o comprovante).
 */
const CONFIRMAR_COM_TAXA_E_CHAVE_ENVIADA = `O paciente escolheu um horário oferecido e a taxa está em andamento: ${PASSO_DA_TAXA_COM_A_CHAVE_JA_ENVIADA}. Não peça forma de pagamento, não ofereça pagar na clínica e NÃO chame agendar_consulta antes do comprovante: ela recusa sem a prova do pagamento.`;
const CONFIRMAR_COM_ANEXO_DEPOIS_DA_CHAVE = `O paciente escolheu um horário oferecido: ${PASSO_DO_ANEXO_DEPOIS_DA_CHAVE}.`;
const CONFIRMAR_COM_TAXA = `O paciente escolheu um horário oferecido: ${PASSO_DA_TAXA_DEPOIS_DO_HORARIO}. Não peça forma de pagamento (só existe o Pix da taxa), não ofereça pagar na clínica e NÃO chame agendar_consulta antes do comprovante: ela recusa sem a prova do pagamento.`;
const EXEMPLOS_CONFIRMAR_COM_TAXA: ReadonlyArray<readonly [string, string]> = [
  ['pode ser esse mesmo', '[confirma o dia e a hora que ele escolheu e pede SÓ a taxa, sem nome nem forma de pagamento] Perfeito! Pra garantir esse horário, a taxa de agendamento é [o valor antecipado das regras da unidade] por Pix. [passa a chave Pix da unidade] Me manda o comprovante aqui?'],
  ['posso pagar tudo na clínica?', '[explica com gentileza que aqui o horário só é garantido com a taxa antecipada no Pix, que já faz parte do valor, e que o resto é no dia; não oferece pagar na clínica e não chama agendar_consulta] Pra garantir esse horário a taxa vai por Pix; me manda o comprovante aqui?'],
];

/** «confirmar» com a chave Pix JÁ enviada: nenhum exemplo mostra a chave de novo (o texto da etapa diz «NÃO a reenvie»); respondem a dúvida e lembram do comprovante. */
/** «confirmar» com um anexo depois da chave (comprovante ainda não lido): confere, não pede a taxa de novo. */
const EXEMPLOS_CONFIRMAR_COM_ANEXO_DEPOIS_DA_CHAVE: ReadonlyArray<readonly [string, string]> = [
  ['[foto enviada depois da chave]', '[não pede a taxa nem reenvia a chave, não diz que garantiu o horário e não promete conferir depois; diz que ainda não conseguiu abrir o arquivo] Ainda não consegui abrir o arquivo que você mandou. Pode reenviar o comprovante?'],
];
const EXEMPLOS_CONFIRMAR_COM_A_CHAVE_JA_ENVIADA: ReadonlyArray<readonly [string, string]> = [
  ['qual o endereço de vocês?', '[responde o endereço que está nas regras da unidade, sem repetir a chave Pix] Fica em [endereço da unidade]. Assim que fizer o Pix, me manda o comprovante aqui pra eu garantir o seu horário?'],
  ['posso pagar tudo na clínica?', '[explica com gentileza que aqui o horário só é garantido com a taxa antecipada no Pix, que já faz parte do valor, e que o resto é no dia; não oferece pagar na clínica, não reenvia a chave e não chama agendar_consulta] A taxa vai por Pix e já abate do total. Quando fizer, me manda o comprovante aqui?'],
];

export function proximoPassoDoJeito(etapa: Etapa, jeito: JeitoDaConversa | null | undefined, chaveJaEnviada = false, extras: { anexoDepoisDaChave?: boolean } = {}): string | undefined {
  if (!comRegraDoPreco(jeito)) return undefined;
  if (jeito.taxaObrigatoria && !jeito.semAgenda) {
    if (etapa === 'confirmar') {
      if (chaveJaEnviada && extras.anexoDepoisDaChave) return CONFIRMAR_COM_ANEXO_DEPOIS_DA_CHAVE;
      return chaveJaEnviada ? CONFIRMAR_COM_TAXA_E_CHAVE_ENVIADA : CONFIRMAR_COM_TAXA;
    }
    if (etapa === 'oferecer') return `${PROXIMO_PASSO.oferecer}${AVISO_DA_TAXA_NA_ETAPA}`;
  }
  const nome = nomeSoDepoisPelaRegraDoPreco(jeito);
  if (etapa === 'acolher' && nome) {
    // sem agenda não há horário a escolher: o nome vem na hora de marcar (a equipe marca)
    const quando = nome === 'marcar' ? 'ele é pedido só na hora de marcar' : nome === 'taxa' ? 'o nome completo só vem depois do comprovante da taxa' : 'o nome completo vem depois que ele escolher o horário';
    // 1ª mensagem que já traz a dor («tenho hérnia lombar, quanto custa?»): o <valor_e_horario> manda valor + 2 horários na MESMA mensagem; o bloco da etapa não pode calar isso
    // (nem as exceções e o sinal vago, que também valem na 1ª mensagem)
    return nome !== 'marcar'
      ? `Cumprimente. Se ele ainda não disse o que sente (o texto automático de um anúncio não conta), faça UMA pergunta sobre isso e NÃO escreva dia nem hora; só se ele já contou a dor (mesmo na 1ª mensagem), siga o <valor_e_horario>: o valor da consulta e DOIS horários, que só podem vir de consultar_horarios (chame antes de escrever qualquer dia ou hora). NÃO peça o nome agora: ${quando}.${taxaNaEtapa(jeito)}${OUTRA_PERGUNTA}${EXCECOES_DO_VALOR}${sinalVago(jeito)}`
      : `Cumprimente. Se ele ainda não disse o que sente (o texto automático de um anúncio não conta), faça UMA pergunta sobre isso; só se ele já contou a dor, siga o <valor_e_horario>: o valor da consulta, sem oferecer dia nem horário. NÃO peça o nome agora: ${quando}.${OUTRA_PERGUNTA}${EXCECOES_DO_VALOR}${sinalVago(jeito)}`;
  }
  if (etapa === 'qualificar') {
    // a condição vai NA FRENTE: quem já contou a dor (agora ou numa mensagem anterior) e só agora pergunta o preço leva o valor, não outra pergunta da dor; e o valor NÃO se repete a cada resposta
    const dor = 'Se você ainda não sabe o que ele sente, faça UMA pergunta (onde dói e há quanto tempo; não pergunte o que atrapalha). Se ele já contou a dor (agora ou antes) e você ainda NÃO deu o valor da consulta nesta conversa, responda na MESMA mensagem com o valor da consulta';
    return jeito.semAgenda
      ? `${dor}, sem oferecer dia nem horário e sem pergunta de impacto (<valor_e_horario>). Se você já deu o valor, NÃO o repita: responda só o que ele perguntou.${OUTRA_PERGUNTA}${EXCECOES_DO_VALOR}${sinalVago(jeito)}`
      : `${dor} e DOIS horários (consulte a agenda ANTES de falar de dia ou horário), sem pergunta de impacto (<valor_e_horario>). Se você já deu o valor, NÃO o repita nem consulte a agenda de novo à toa: siga com os horários que ele viu ou com a dúvida dele; se a agenda não devolveu horário, diga isso em UMA frase.${taxaNaEtapa(jeito)}${OUTRA_PERGUNTA}${EXCECOES_DO_VALOR}${sinalVago(jeito)}`;
  }
  return undefined;
}

/**
 * O que o CÓDIGO decidiu sobre o comprovante (lib/comprovante-pix.ts, `analisarConversa`): só ele diz se «não peça de novo» é verdade.
 * `desconhecida` = o texto do bloco não afirma nada (o nó `situar` roda antes da análise; unidade sem taxa de reserva não tem análise).
 */
export type SituacaoDoComprovante =
  | { situacao: 'aceito' }
  | { situacao: 'recusado'; codigo: string; destino: 'reenviar' | 'equipe' }
  | { situacao: 'desconhecida' }
  /** a unidade não tem conferência por código (sem taxa de reserva): vale o texto de sempre, as regras de pagamento dela */
  | { situacao: 'sem_analise' };

/** O que falta, por código da recusa (para a Sofia dizer ao paciente sem jargão). */
function oQueFaltaNoComprovante(codigo: string): string {
  if (codigo === 'sem_valor' || codigo === 'valor_menor') return 'o valor (tem que ser a taxa de reserva inteira)';
  if (codigo === 'sem_favorecido' || codigo === 'favorecido_diferente' || codigo === 'documento_diferente') return 'o destinatário (o Pix tem que ser para a chave da clínica)';
  if (codigo === 'sem_data' || codigo === 'comprovante_velho' || codigo === 'e2e_no_futuro') return 'a data (tem que ser um Pix recente)';
  return 'um comprovante legível do Pix feito para a chave da clínica';
}

/** `pagar` que veio do COMPROVANTE (taxa de reserva, Boa Vista): o comprovante JÁ chegou; não existe «Pix do sinal enviado» nem o que aguardar. */
export function passoDoComprovante(c: SituacaoDoComprovante, slug?: string | null): string {
  if (c.situacao === 'sem_analise') {
    return 'O paciente já mandou o comprovante: siga as regras de pagamento da unidade e, se elas mandam marcar com ele, marque com agendar_consulta; só diga que marcou depois que a ferramenta devolver.';
  }
  if (c.situacao === 'aceito') {
    return 'O paciente já mandou o comprovante e o código o ACEITOU: não peça de novo. Siga as regras de pagamento da unidade e marque com agendar_consulta; só diga que marcou depois que a ferramenta devolver.';
  }
  if (c.situacao === 'recusado') {
    return c.destino === 'equipe'
      ? fraseDaUnidade(slug, 'comprovante-recusado-equipe')
      : `O paciente mandou um comprovante que o código NÃO aceitou: não marque. Diga com gentileza o que falta (${oQueFaltaNoComprovante(c.codigo)}) e peça o comprovante certo. Não explique motivos técnicos.`;
  }
  return 'O paciente mandou um comprovante, mas você ainda não sabe se o código o aceitou: não prometa a marcação. A conferência acontece ao chamar agendar_consulta; se ela recusar, diga o que falta e peça o comprovante certo; só diga que marcou depois que a ferramenta devolver.';
}

/**
 * Chave `roteiro-conversao` ligada: o `<roteiro_de_conversa>` manda em acolher e qualificar (valor e horários juntos, sem esperar o paciente pedir
 * para marcar), e este bloco vai no FIM do prompt, onde pesa mais. Por isso, nessas duas etapas, o «próximo passo» aponta para o roteiro em vez de
 * mandar o contrário («não ofereça horário», «quando o paciente quiser marcar»). A regra de nunca falar de dia e hora sem consultar a agenda fica.
 */
const PROXIMO_PASSO_COM_ROTEIRO: Partial<Record<Etapa, string>> = {
  acolher: 'Siga o <roteiro_de_conversa>: cumprimente, responda o que ele perguntou e faça UMA pergunta sobre o que ele sente. Dia e horário só depois de chamar consultar_horarios.',
  oferecer:
    'Siga o <roteiro_de_conversa>: ofereça só os horários que consultar_horarios devolveu, DUAS opções, junto do valor da consulta se ele ainda não o ouviu, e termine numa pergunta que ele responde com uma palavra. Ainda não chame agendar_consulta.',
  qualificar:
    'Siga o <roteiro_de_conversa>: no máximo duas perguntas de queixa; as perguntas que a unidade exige antes de marcar (cidade, convênio, sinal de alerta, <falta_para_agendar>) vêm ANTES e continuam valendo. Só depois de cumpri-las, chame consultar_horarios por iniciativa sua e ofereça o valor e DUAS opções de horário juntos, sem esperar o paciente pedir para marcar. Dia e horário só os que a consulta devolveu.',
};

/**
 * O passo das etapas de venda (acolher, qualificar, oferecer, confirmar) de quem JÁ TEM o sinal pago (remarcação: vale o sinal da consulta que não se realizou) ou FALTOU à consulta passada, numa unidade com taxa
 * obrigatória e a chave do valor ligada. Vence o texto do roteiro e o aviso da taxa: nenhum pede a taxa nem a chave. `undefined` = o caso de sempre.
 */
function passoDoSinalOuDaFalta(r: Pick<ResultadoDaEtapa, 'etapa' | 'sinalJaPago' | 'faltouPassada'>, jeito: JeitoDaConversa | null | undefined): string | undefined {
  if (!comRegraDoPreco(jeito) || !jeito.taxaObrigatoria || jeito.semAgenda) return undefined;
  if (r.etapa !== 'acolher' && r.etapa !== 'qualificar' && r.etapa !== 'oferecer' && r.etapa !== 'confirmar') return undefined;
  if (r.faltouPassada) return `Ele quer marcar, mas ${PASSO_DE_QUEM_FALTOU}.`;
  if (!r.sinalJaPago) return undefined;
  if (r.etapa === 'confirmar') return `O paciente escolheu um horário oferecido e ${PASSO_DO_SINAL_JA_PAGO}. Não peça forma de pagamento nem ofereça pagar na clínica.`;
  if (r.etapa === 'oferecer') return `${PROXIMO_PASSO.oferecer} Aqui ${PASSO_DO_SINAL_JA_PAGO}.`;
  return `Siga o <valor_e_horario> (a dor primeiro; contou a dor: o valor da consulta e DOIS horários reais), mas SEM o pedido do antecipado: ${PASSO_DO_SINAL_JA_PAGO}.`;
}

/** O bloco curto da etapa (vai no FIM do prompt, depois do que é cacheado). `comRoteiro`: chave `roteiro-conversao` ligada nesta unidade. */
export function blocoDaEtapa(r: ResultadoDaEtapa, comprovante: SituacaoDoComprovante = { situacao: 'desconhecida' }, comRoteiro = false, slug?: string | null, jeito?: JeitoDaConversa | null): string {
  const agenda = r.consultaVelha
    ? `A última consulta à agenda tem ${Math.floor(r.idadeDaConsultaHoras ?? HORAS_ATE_VENCER)} h e está VENCIDA: os horários dela não valem mais (outro paciente pode ter ocupado). ` +
      'Antes de citar, repetir ou confirmar QUALQUER horário, chame consultar_horarios de novo e use só a lista nova. Se o paciente pergunta "ainda tem aquele horário?", a resposta vem da consulta nova.'
    : r.consultouAgenda
      ? 'A agenda já foi consultada neste atendimento: ofereça só horários dessa consulta.'
      : r.etapa === 'acolher' || r.etapa === 'qualificar' || r.etapa === 'oferecer'
        ? 'Você AINDA NÃO consultou a agenda neste atendimento: nunca escreva dia nem horário de consulta sem antes chamar consultar_horarios — horário que não saiu dela é inventado.'
        : '';
  // Roteiro ligado + regra do valor + taxa obrigatória (Boa Vista): o «próximo passo» é o da REGRA (dor antes do valor, valor + 2 horários + taxa, cidade sem bloquear, nome só depois do comprovante),
  // não o texto «siga o roteiro» (que mandava as perguntas exigidas, a cidade inclusive, ANTES dos horários e vem no fim do prompt, onde pesa mais). O roteiro segue valendo no jeito (tamanho, tom).
  const regraDoValorNoRoteiro = comRoteiro && comRegraDoPreco(jeito) && !!jeito.taxaObrigatoria && !jeito.semAgenda && (r.etapa === 'acolher' || r.etapa === 'qualificar' || r.etapa === 'oferecer');
  const passoEspecial = passoDoSinalOuDaFalta(r, jeito);
  const passoDoRoteiro = passoEspecial ? undefined : regraDoValorNoRoteiro && r.etapa === 'oferecer' ? `${PROXIMO_PASSO_COM_ROTEIRO.oferecer}${taxaNaEtapa(jeito)}` : regraDoValorNoRoteiro ? undefined : comRoteiro ? PROXIMO_PASSO_COM_ROTEIRO[r.etapa] : undefined;
  return [
    '<etapa_da_conversa>',
    `Etapa: ${r.etapa} — ${r.etapa === 'pagar' && r.comprovanteDepoisDaOferta ? passoDoComprovante(comprovante, slug) : (passoEspecial || passoDoRoteiro || proximoPassoDoJeito(r.etapa, jeito, !!r.chavePixJaEnviada, { anexoDepoisDaChave: r.anexoDepoisDaChave }) || PROXIMO_PASSO[r.etapa])}`,
    agenda,
    passoDoRoteiro
      ? 'Isto é apoio: as regras da unidade valem mais (valor, convênio, endereço, o que a clínica faz). O jeito de conduzir — a ordem, o tamanho, valor e horários juntos — é o do <roteiro_de_conversa>.'
      : 'Isto é apoio: as regras da unidade valem mais.',
    '</etapa_da_conversa>',
  ]
    .filter(Boolean)
    .join('\n');
}

export function podeAgendar(
  r: Pick<ResultadoDaEtapa, 'etapa' | 'consultaVelha' | 'consultouAgenda' | 'ofertaFeita' | 'falasDesdeAOferta'> & { respondeA: readonly string[] },
  p: { consultouNesteTurno: boolean; horariosOferecidos: readonly string[]; agoraLocal?: string },
): { pode: true } | { pode: false; motivo: string; texto: string } {
  // quem já está marcado / é paciente / já passou tem as próprias travas (remarcar, paciente em tratamento); quem já escolheu e gerou o sinal (ou mandou o
  // comprovante) só espera marcar
  if (r.etapa === 'agendado' || r.etapa === 'paciente' || r.etapa === 'pos_consulta' || r.etapa === 'pagar') return { pode: true };
  const agendaFresca = p.consultouNesteTurno || (r.consultouAgenda && !r.consultaVelha);
  if (!agendaFresca) {
    return {
      pode: false,
      motivo: r.consultaVelha ? 'a agenda consultada está vencida' : 'a agenda não foi consultada neste atendimento',
      texto:
        'Consulta NÃO marcada. ' +
        (r.consultaVelha ? 'A última consulta à agenda está VENCIDA (mais de 12 h): o horário pode ter sido ocupado. ' : 'Você ainda não consultou a agenda neste atendimento. ') +
        'Chame consultar_horarios agora, ofereça os horários que ela devolver e só marque depois que o paciente aceitar um deles. NÃO diga que está confirmado, agendado nem reservado.',
    };
  }
  if (r.etapa === 'confirmar') return { pode: true };
  // a escolha pode ter ficado várias mensagens para trás (nome, pagamento e «isso» vieram depois): olha o que ele escreveu desde a oferta, não só a última fala
  // Horário que só saiu da consulta DESTE turno o paciente nunca viu: «ainda quero marcar» (oferta de dias atrás) não aceita uma lista nova. Só escolha explícita (dia/hora).
  if (aceitouOHorario(r.falasDesdeAOferta, p.horariosOferecidos, { palavraDeAceite: r.ofertaFeita && !p.consultouNesteTurno, agoraLocal: p.agoraLocal, respondeA: r.respondeA })) return { pode: true };
  return {
    pode: false,
    motivo: 'o paciente ainda não aceitou um horário',
    texto:
      'Consulta NÃO marcada. O paciente ainda NÃO aceitou um horário (nada do que ele escreveu desde a oferta escolhe nem confirma um que você tenha oferecido). ' +
      'Não chame agendar_consulta e NÃO diga que está confirmado, agendado nem reservado: ofereça os horários da consulta e pergunte qual ele prefere.',
  };
}

/**
 * O dia e a hora que `agendar_consulta` recebeu NÃO saíram de nenhuma consulta à agenda desta conversa (a lista fresca, somada às que o paciente viu
 * e ainda valem)? Devolve o horário pedido, ou null (confere, ou não há como conferir: sem lista no estado ou argumento ilegível).
 */
export function horarioForaDaLista(args: unknown, horarios: readonly string[] | null | undefined): string | null {
  if (!horarios?.length || !args || typeof args !== 'object') return null;
  const { data, hora } = args as { data?: unknown; hora?: unknown };
  const d = typeof data === 'string' ? /^\d{4}-\d{2}-\d{2}/.exec(data.trim())?.[0] : null;
  const h = typeof hora === 'string' ? /(\d{1,2}):(\d{2})/.exec(hora) : null;
  if (!d || !h) return null;
  const pedido = `${d} ${h[1].padStart(2, '0')}:${h[2]}`;
  return horarios.some((x) => x.slice(0, 16) === pedido) ? null : pedido;
}

// ── few-shot por etapa ──────────────────────────────────────────────────────────────────────────────────────────────
/**
 * Trocas curtas de exemplo (tom e ordem, nunca fato): escritas à mão a partir das conversas que passaram na simulação (`eval/simulacao`) e no
 * banco dourado — sem dia, hora, valor, nome nem endereço, para o modelo não copiar dado. Escolhidas por chave determinística (leadId + etapa),
 * sem embedding nem busca: o mesmo paciente vê os mesmos exemplos no turno seguinte, e o teste prova.
 */
export const EXEMPLOS_DA_ETAPA: Partial<Record<Etapa, ReadonlyArray<readonly [string, string]>>> = {
  acolher: [
    ['oi, quero marcar uma consulta', 'Oi! 😊 Que bom te receber aqui. Antes de tudo, como posso te chamar? E me conta rapidinho o que está te incomodando.'],
    ['boa tarde, vocês atendem dor nas costas?', 'Boa tarde! Atendemos sim 😊 Qual o seu nome? E há quanto tempo essa dor nas costas está te incomodando?'],
    ['oi', 'Oi! Tudo bem? 😊 Sou a assistente virtual da clínica. Como posso te chamar, e no que posso te ajudar hoje?'],
  ],
  qualificar: [
    ['tô com dor no pescoço faz uns dois meses', 'Sinto muito por isso. 😕 Essa dor atrapalha o seu dia a dia, tipo para dormir ou trabalhar? Se quiser, já vejo um horário para você passar na avaliação.'],
    ['sim, atrapalha bastante', 'Entendi, vale a pena avaliar logo. Quer que eu veja os horários disponíveis para você?'],
    ['quanto custa a consulta?', '[responde o valor da avaliação que está nas regras da unidade, sem inventar nem adiar] Esse é o valor da avaliação. 😊 E me conta: há quanto tempo você sente essa dor?'],
  ],
  oferecer: [
    ['quero marcar, o que tem essa semana?', '[chama consultar_horarios e, com o que ela devolveu] Tenho estes horários livres: … Qual deles fica melhor para você?'],
    ['de manhã não consigo', '[consulta a agenda de novo e, só com o que ela devolveu] Para a tarde tenho: … Algum desses serve?'],
  ],
  confirmar: [
    ['pode ser esse mesmo', 'Perfeito! 😊 Só confirmando: [o dia e a hora que ele escolheu]. [pede o que falta para marcar, conforme as regras da unidade: nome completo e forma de pagamento]'],
    ['Maria da Silva, vou pagar na clínica', '[chama agendar_consulta com o dia e a hora que ele escolheu e SÓ DEPOIS, com o que ela devolveu] Pronto, sua consulta está marcada para [dia e hora que a ferramenta devolveu]! 😊'],
  ],
  pagar: [['já fiz o pix', fraseDaUnidade(null, 'exemplo-do-comprovante')]],
};

/** `pagar` depois de o comprovante CHEGAR: nada de «aguarde» nem de pedir o comprovante. */
export const EXEMPLOS_PAGAR_COM_COMPROVANTE: ReadonlyArray<readonly [string, string]> = [
  ['[comprovante enviado]', '[segue as regras de pagamento da unidade e, se o comprovante vale, chama agendar_consulta e SÓ DEPOIS, com o que ela devolveu] Recebi, obrigada! Sua consulta está marcada para [dia e hora que a ferramenta devolveu]. 😊'],
];
/** Comprovante que o código NÃO aceitou: nada de «marcada» nem de «aguarde». */
export const EXEMPLOS_PAGAR_COMPROVANTE_RECUSADO: ReadonlyArray<readonly [string, string]> = [
  ['[comprovante enviado]', '[NÃO chama agendar_consulta] Recebi, obrigada! 😊 Só que nesse comprovante [diz o que falta, sem jargão]. Consegue me mandar o comprovante certo? Assim já deixo seu horário reservado.'],
];

/** Hash estável (FNV-1a de 32 bits) da chave: escolhe os exemplos sem sorteio. */
export function hashDaChave(chave: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < chave.length; i++) {
    h ^= chave.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Os exemplos que combinam com o <valor_e_horario> e com «o nome só depois do horário» (mesma conta de `proximoPassoDoJeito`); `undefined` = os de sempre. */
function exemplosDoJeito(etapa: Etapa, jeito: JeitoDaConversa | null | undefined, chaveJaEnviada = false, extras: { anexoDepoisDaChave?: boolean } = {}): ReadonlyArray<readonly [string, string]> | undefined {
  if (!comRegraDoPreco(jeito)) return undefined;
  if (etapa === 'confirmar' && jeito.taxaObrigatoria && !jeito.semAgenda) return chaveJaEnviada && extras.anexoDepoisDaChave ? EXEMPLOS_CONFIRMAR_COM_ANEXO_DEPOIS_DA_CHAVE : chaveJaEnviada ? EXEMPLOS_CONFIRMAR_COM_A_CHAVE_JA_ENVIADA : EXEMPLOS_CONFIRMAR_COM_TAXA;
  const nome = nomeSoDepoisPelaRegraDoPreco(jeito);
  const comTaxa = (pool: ReadonlyArray<readonly [string, string]>) => (jeito.taxaObrigatoria && !jeito.semAgenda ? pool.map(([p, f]) => [p, f.replace(ENTRADA_DO_VALOR_DO_EXEMPLO, SAIDA_DO_VALOR_DO_EXEMPLO_COM_TAXA).replace(FIM_DOS_HORARIOS_DO_EXEMPLO, FIM_DOS_HORARIOS_DO_EXEMPLO_COM_TAXA)] as const) : pool);
  if (etapa === 'acolher' && nome) return nome !== 'marcar' ? comTaxa(EXEMPLOS_ACOLHER_VALOR_E_HORARIO) : EXEMPLOS_ACOLHER_NOME_DEPOIS;
  if (etapa === 'qualificar') return jeito.semAgenda ? EXEMPLOS_QUALIFICAR_VALOR_SEM_AGENDA : comTaxa(EXEMPLOS_QUALIFICAR_VALOR_E_HORARIO);
  return undefined;
}

/** Nos exemplos de valor + 2 horários, a unidade com taxa obrigatória diz o valor inteiro (total e as duas partes) e pede o antecipado junto dos horários (só troca o texto dentro dos colchetes). */
const ENTRADA_DO_VALOR_DO_EXEMPLO = 'dá o valor da consulta que está nas regras da unidade;';
const SAIDA_DO_VALOR_DO_EXEMPLO_COM_TAXA = 'dá o valor da consulta inteiro (o total e as duas partes, como estão nas regras da unidade);';
const FIM_DOS_HORARIOS_DO_EXEMPLO = 'só com o que ela devolveu]';
const FIM_DOS_HORARIOS_DO_EXEMPLO_COM_TAXA = 'só com o que ela devolveu; em UMA frase, diz que o antecipado no Pix garante o horário e abate do total]';

/** Até 2 trocas da etapa, a partir de um ponto escolhido pela chave (leadId + etapa). Sem exemplo para a etapa: ''. */
export function exemplosDaEtapa(etapa: Etapa, chave: string, comprovante: SituacaoDoComprovante | null = null, semEmoji = false, slug?: string | null, jeito?: JeitoDaConversa | null, chavePixJaEnviada = false, extras: { anexoDepoisDaChave?: boolean } = {}): string {
  const pool =
    etapa === 'pagar' && comprovante
      ? comprovante.situacao === 'aceito'
        ? EXEMPLOS_PAGAR_COM_COMPROVANTE
        : comprovante.situacao === 'sem_analise'
          ? EXEMPLOS_PAGAR_COM_COMPROVANTE
          : comprovante.situacao === 'recusado' && comprovante.destino === 'reenviar'
          ? EXEMPLOS_PAGAR_COMPROVANTE_RECUSADO
          : [] // desconhecida ou à equipe: sem exemplo é melhor que um exemplo que prometa ou peça de novo
      : exemplosDoJeito(etapa, jeito, chavePixJaEnviada, extras) ?? EXEMPLOS_DA_ETAPA[etapa];
  if (!pool?.length) return '';
  const n = Math.min(2, pool.length);
  const inicio = hashDaChave(`${chave}:${etapa}`) % pool.length;
  const trocas = Array.from({ length: n }, (_, k) => pool[(inicio + k) % pool.length]);
  // Unidade que proíbe emoji (chave `emoji-da-unidade`): o modelo copia o 😊 do exemplo por cima do «NÃO use emoji» do papel — os exemplos entram sem emoji.
  // o exemplo da etapa «pagar» prometia «já te confirmo»: nas unidades da regra do «não prometer retorno» entra o da regra (fora delas, o de sempre)
  const exemploAntes = fraseDaUnidade(null, 'exemplo-do-comprovante');
  const exemploDaUnidade = (t: string): string => (t === exemploAntes ? fraseDaUnidade(slug, 'exemplo-do-comprovante') : t);
  const fala = (t: string): string => (semEmoji ? tirarEmojiNaoAutorizado(exemploDaUnidade(t)).texto : exemploDaUnidade(t));
  return [
    '<exemplos_desta_etapa>',
    'Só o tom e a ordem da conversa; nunca copie deles dia, horário, valor ou nome — esses vêm das ferramentas e do paciente.',
    ...(semEmoji ? ['Esta unidade NÃO usa emoji: os exemplos estão sem e a sua resposta também fica sem (só vale o emoji que um texto fixo da unidade já traz).'] : []),
    ...trocas.map(([p, s]) => `Paciente: ${p}\nSofia: ${fala(s)}`),
    '</exemplos_desta_etapa>',
  ].join('\n');
}

/** O texto que entra no fim do prompt do turno. */
/** acolher quando o nome só vem depois do horário: os exemplos de sempre pedem o nome na 1ª frase («Antes de tudo, como posso te chamar?», «Qual o seu nome?»). */
const EXEMPLOS_ACOLHER_NOME_DEPOIS: ReadonlyArray<readonly [string, string]> = [
  ['oi, quero marcar uma consulta', 'Oi! 😊 Que bom te receber aqui. Me conta rapidinho o que está te incomodando?'],
  ['boa tarde, vocês atendem dor nas costas?', 'Boa tarde! Atendemos sim 😊 Onde você sente essa dor e há quanto tempo ela está te incomodando?'],
  ['oi', 'Oi! Tudo bem? 😊 No que posso te ajudar hoje?'],
];

/** acolher com <valor_e_horario> e agenda: os de cima, mais o da 1ª mensagem que JÁ traz a dor e o preço (valor + 2 horários na mesma mensagem). */
const EXEMPLOS_ACOLHER_VALOR_E_HORARIO: ReadonlyArray<readonly [string, string]> = [
  ...EXEMPLOS_ACOLHER_NOME_DEPOIS,
  ['tenho hérnia lombar e dói pra andar, quanto custa a consulta?', '[o valor ainda NÃO foi dado: acolhe em UMA frase, com as palavras dele; dá o valor da consulta que está nas regras da unidade; chama consultar_horarios e oferece DOIS horários, só com o que ela devolveu] Qual desses fica melhor para você?'],
];

/** qualificar com <valor_e_horario>: sem pergunta de impacto; a 1ª pergunta do preço (dor ainda desconhecida) leva UMA pergunta da dor, e o valor vem depois dela. */
const EXEMPLOS_QUALIFICAR_VALOR_E_HORARIO: ReadonlyArray<readonly [string, string]> = [
  ['quanto custa a consulta?', '[só porque ele ainda NÃO contou o que sente] Claro! 😊 Pra te orientar direitinho: onde está doendo e há quanto tempo?'],
  ['tô com dor no pescoço faz uns dois meses', '[o valor ainda NÃO foi dado: acolhe em UMA frase, com as palavras dele; dá o valor da consulta que está nas regras da unidade; chama consultar_horarios e oferece DOIS horários, só com o que ela devolveu] Qual desses fica melhor para você?'],
];
const EXEMPLOS_QUALIFICAR_VALOR_SEM_AGENDA: ReadonlyArray<readonly [string, string]> = [
  EXEMPLOS_QUALIFICAR_VALOR_E_HORARIO[0]!,
  ['tô com dor no pescoço faz uns dois meses', 'Sinto muito por isso. 😕 [dá o valor da consulta que está nas regras da unidade, sem oferecer dia nem horário]'],
];

export function textoDaEtapaNoPrompt(
  r: ResultadoDaEtapa,
  chaveDosExemplos: string,
  comprovante: SituacaoDoComprovante = { situacao: 'desconhecida' },
  comRoteiro = false,
  perfilDeEmoji: PerfilDeEmoji = SEM_PERFIL_DE_EMOJI,
  slug?: string | null,
  /** o jeito da conversa da unidade (`jeitoDaConversa`): o nome só depois do horário e o <valor_e_horario> mudam o passo e os exemplos de acolher e qualificar */
  jeito?: JeitoDaConversa | null,
): string {
  // Com o roteiro ligado, os exemplos de acolher, qualificar e oferecer saem: eles mostram pedir o nome primeiro e perguntar «quer que eu veja os horários?», o contrário do roteiro.
  // Unidade com a abertura escrita no papel (chave `emoji-da-unidade`): os exemplos de acolher («Oi! 😊 Que bom te receber aqui…») também contradizem o roteiro dela.
  const semExemplos = (comRoteiro && (r.etapa === 'acolher' || r.etapa === 'qualificar' || r.etapa === 'oferecer')) || (perfilDeEmoji.aberturaFixa && r.etapa === 'acolher');
  // quem já tem o sinal pago ou faltou: nenhum exemplo (os de venda pedem a taxa e a chave)
  const semExemplosDaTaxa = passoDoSinalOuDaFalta(r, jeito) !== undefined;
  const exemplos = semExemplos || semExemplosDaTaxa ? '' : exemplosDaEtapa(r.etapa, chaveDosExemplos, r.comprovanteDepoisDaOferta ? comprovante : null, perfilDeEmoji.semEmoji, slug, jeito, !!r.chavePixJaEnviada, { anexoDepoisDaChave: r.anexoDepoisDaChave });
  return [blocoDaEtapa(r, comprovante, comRoteiro, slug, jeito), exemplos].filter(Boolean).join('\n\n');
}

// ── a trava de agendar_consulta ─────────────────────────────────────────────────────────────────────────────────────────
/** Estado do turno: o nó do agente preenche a cada volta; a ferramenta lê (mesmo molde de `travarAgendamentoAdiado`). */
export interface TurnoDaEtapa {
  recusa: { motivo: string; texto: string } | null;
  /** Os horários que o paciente viu e ainda valem («AAAA-MM-DD HH:MM»): o `agendar_consulta` só marca um deles. null = sem lista no estado (thread antigo): não confere. */
  horariosValidos?: readonly string[] | null;
}

/**
 * Embrulha `agendar_consulta`: sem agenda fresca ou sem aceite do paciente (`podeAgendar`), ou com um dia/hora que não saiu de nenhuma consulta
 * (`horarioForaDaLista`), a ferramenta recusa SEM marcar e o modelo lê o que fazer.
 * Só vale com a chave `etapa-no-estado` ligada (quem chama já decidiu). `remarcar_consulta` tem a própria ferramenta e fica de fora.
 */
export function travarAgendamentoPelaEtapa(tools: DynamicStructuredTool[], turno: TurnoDaEtapa, recorder: Pick<TraceRecorder, 'step'>): DynamicStructuredTool[] {
  for (const tool of tools) {
    if (tool.name !== 'agendar_consulta') continue;
    const original = tool.func.bind(tool);
    tool.func = async (args: unknown, ...resto: unknown[]) => {
      let recusa = turno.recusa;
      if (!recusa) {
        const fora = horarioForaDaLista(args, turno.horariosValidos);
        if (fora) {
          recusa = {
            motivo: 'o dia e a hora pedidos não saíram da consulta à agenda',
            texto:
              `Consulta NÃO marcada. O horário ${fora} NÃO saiu de nenhuma consulta à agenda desta conversa (os que saíram: ${(turno.horariosValidos ?? []).slice(0, 12).join(', ')}). ` +
              'Marque SÓ um horário que consultar_horarios devolveu e o paciente escolheu; se ele quer outro dia ou hora, chame consultar_horarios de novo. NÃO diga que está confirmado, agendado nem reservado.',
          };
        }
      }
      if (!recusa) return original(args as never, ...(resto as never[]));
      await recorder.step({
        kind: 'ERROR',
        title: `🧭 agendar_consulta recusado pela etapa — ${recusa.motivo}`,
        payload: { motivo: recusa.motivo, args },
      });
      return recusa.texto;
    };
  }
  return tools;
}
