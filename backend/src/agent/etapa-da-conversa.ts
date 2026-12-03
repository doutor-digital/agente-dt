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
import { fatosDoResultado, horariosDoResultado } from './fatos-do-turno.js';
import type { TraceRecorder } from './trace-recorder.js';

export const ID_ETAPA_NO_ESTADO = 'etapa-no-estado';

export function etapaNoEstadoEstado(slug: string, raw: string | undefined = process.env.ETAPA_NO_ESTADO_SLUGS): Estado {
  return estadoDaAutomacao(slug, ID_ETAPA_NO_ESTADO, raw);
}

export const ETAPAS = ['acolher', 'qualificar', 'oferecer', 'confirmar', 'pagar', 'agendado', 'paciente', 'pos_consulta'] as const;
export type Etapa = (typeof ETAPAS)[number];

/** Depois de quantas horas a lista de horários que `consultar_horarios` devolveu deixa de valer (outro paciente pode ter tomado a vaga). */
export const HORAS_ATE_VENCER = 12;

/** O carimbo que `consultar_horarios` grava no estado (canal `consultaDeHorarios`): QUANDO foi consultada e o que devolveu. */
export interface ConsultaDeHorarios {
  /** Instante da consulta (ISO). */
  em: string;
  /** «AAAA-MM-DD HH:MM», como `horariosDoResultado`. */
  horarios: string[];
  /** O turno em que a consulta foi feita: duas consultas do MESMO turno (dias diferentes) somam as listas em vez de a última apagar a primeira. */
  traceId?: string;
}

/**
 * O reducer do carimbo. O paciente escolhe um horário de QUALQUER lista que a Sofia lhe mostrou, não só da última: por isso as listas se somam
 * (1) no mesmo turno e (2) entre turnos enquanto a anterior ainda vale (menos de `HORAS_ATE_VENCER` h). Dentro da soma, a consulta nova SUBSTITUI a
 * velha para o mesmo dia (a vaga que sumiu da lista nova não vale mais). Uma consulta de mais de 12 h antes é descartada.
 * `em` é o da consulta MAIS VELHA que ainda contribui com um horário: a soma envelhece junto com o horário mais antigo, e uma cadeia de consultas
 * a menos de 12 h uma da outra não mantém uma vaga «fresca» para sempre (o custo é reconsultar um pouco antes do necessário, nunca marcar de lista vencida).
 */
export function mesclarConsultaDeHorarios(prev: ConsultaDeHorarios | null | undefined, next: ConsultaDeHorarios | null | undefined): ConsultaDeHorarios | null {
  if (!next) return prev ?? null;
  if (!prev) return next;
  const mesmoTurno = !!prev.traceId && prev.traceId === next.traceId;
  const idadeH = (Date.parse(next.em) - Date.parse(prev.em)) / 3_600_000;
  if (!mesmoTurno && !(Number.isFinite(idadeH) && idadeH >= 0 && idadeH < HORAS_ATE_VENCER)) return next;
  const diasDaNova = new Set(next.horarios.map((h) => h.slice(0, 10)));
  // no mesmo turno a lista anterior do mesmo dia também fica: o modelo pode consultar o mesmo dia duas vezes e a união é a mais larga
  const dasAnteriores = prev.horarios.filter((h) => mesmoTurno || !diasDaNova.has(h.slice(0, 10)));
  const em = dasAnteriores.length > 0 && Date.parse(prev.em) < Date.parse(next.em) ? prev.em : next.em;
  return { ...next, em, horarios: [...new Set([...dasAnteriores, ...next.horarios])].sort() };
}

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
  /** O paciente mandou um comprovante (lido pela visão) depois da última marcação/cancelamento: pagou (a unidade com taxa de reserva não gera Pix). */
  comprovanteDepoisDaOferta: boolean;
  /** «HH:MM» que só existem na consulta vencida (para o `validar`). */
  horariosVencidos: string[];
}

// ── horas ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// o `h` só vale como hora quando não começa uma palavra («2 hérnias», «dia 12 hoje» não são horários)
const HORA_NO_TEXTO = /(?<![\d:])(\d{1,2})\s*(?:(?::|h(?![\p{L}]))\s*(\d{2})?|horas?(?![\p{L}]))(?![\d])/giu;

const AS_HORA_SEM_H = /(?<![\p{L}\d])[àa]s\s+(\d{1,2})(?![\d:/\p{L}]|\s+e\s+(?:meia|\d))/giu;
const E_MEIA = /(?<![\d:])(\d{1,2})\s+e\s+meia(?![\p{L}])/giu;

/** As horas («HH:MM») que um texto cita: «10h30», «10:30», «às 15h», «15 horas». Não confunde com data («03/12») nem valor. */
export function horasNoTexto(texto: string): Set<string> {
  const out = new Set<string>();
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
const temTexto = (m: MensagemSimples) => m.tipo === 'ai' && m.texto.trim().length > 0;

/**
 * Aceite do horário na fala do paciente: ele disse uma das horas oferecidas, o dia (da semana, do mês, «hoje/amanhã») de uma data oferecida, uma
 * ordinal («a primeira», «o segundo») OU um «sim/pode/quero/isso…» — e não adiou («te confirmo mais tarde»).
 * Largo de propósito (na dúvida, marca: recusar quem aceitou custa uma consulta; marcar sem aceite custa uma mensagem de desfazer).
 */
const ORDINAL = '(?:primeir[oa]|segund[oa]|terceir[oa]|[úu]ltim[oa])';
const ACEITE = new RegExp(
  `(?<![\\p{L}\\p{N}_])(?:si+m+|pode(?:\\s+ser)?|quero|fechado|fechou|combinado|confirmo|confirma(?:do)?|marca(?:do)?|topo|aceito|ok|okay|beleza|blz|perfeito|bora|show|certo|uhum|isso(?:\\s+mesmo)?|ess[ea]\\s+(?:mesm[oa]|hor[áa]rio|a[ií]|dia)|t[áa]\\s+bom|(?:a|o)\\s+${ORDINAL}|${ORDINAL}\\s+op[çc][ãa]o)(?![\\p{L}\\p{N}_])|👍`,
  'iu',
);

const DIAS_DA_SEMANA: Record<string, number> = { domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6 };
const semAcento = (t: string) => t.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const diaDaSemana = (data: string) => new Date(`${data}T12:00:00Z`).getUTCDay();

/** A transcrição de imagem/PDF («[imagem do cliente]: COMPROVANTE…») NÃO é fala do paciente: nunca escolhe horário nem aceita nada. */
const semAnexos = (fala: string) => fala.replace(/\[(?:imagem|arquivo) do cliente\]:[\s\S]*?(?=\[(?:imagem|arquivo) do cliente\]:|$)/g, ' ');
/** O trecho recusa o dia («quinta eu não posso», «hoje não dá»)? Citar o dia para dizer que NÃO serve não é escolhê-lo. */
const RECUSA_DO_DIA = /(?<![a-z])(?:nao|nem|nunca|jamais|impossivel|infelizmente|ocupad[oa]|compromisso|ja tenho)(?![a-z])/;
/** «desde o dia 10», «depois do dia 5»: o dia é de outra coisa (a dor, a cirurgia), não da consulta. */
const DIA_DE_OUTRA_COISA = /(?:desde|depois d[eo]|antes d[eo]|ate|faz|ha|apos)\s+(?:o\s+|a\s+)?$/;

/** O paciente disse o DIA de uma data oferecida («quinta», «dia 10», «10/12», «amanhã») e não o recusou? `agoraLocal` = «AAAA-MM-DDTHH:mm» da unidade. */
export function escolheuODia(fala: string, horariosOferecidos: readonly string[], agoraLocal: string): boolean {
  const datas = [...new Set(horariosOferecidos.map((h) => h.slice(0, 10)))];
  if (datas.length === 0) return false;
  // «de segunda a sexta» é o funcionamento da clínica, não o dia escolhido
  const todo = semAcento(semAnexos(fala)).replace(/(?<![a-z])(?:domingo|segunda|terca|quarta|quinta|sexta|sabado)\s+(?:a|ate)\s+(?:domingo|segunda|terca|quarta|quinta|sexta|sabado)(?![a-z])/g, ' ');
  const hoje = agoraLocal.slice(0, 10);
  const mais = (n: number) => new Date(Date.parse(`${hoje}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  // cada oração (vírgula, ponto, «mas», quebra de linha) é julgada sozinha: «quinta não, sexta sim» escolhe a sexta
  for (const t of todo.split(/[.,;!?\n]+|(?<![a-z])mas(?![a-z])/)) {
    if (RECUSA_DO_DIA.test(t)) continue;
    for (const m of t.matchAll(/(?<![a-z])(domingo|segunda|terca|quarta|quinta|sexta|sabado)(?![a-z])/g)) {
      if (datas.some((d) => diaDaSemana(d) === DIAS_DA_SEMANA[m[1]])) return true;
    }
    for (const m of t.matchAll(/(?<![\d/])(?:dia\s+)?(\d{1,2})\s*(?:\/|\.)\s*(\d{1,2})(?![\d])|(?<![\d/])dia\s+(\d{1,2})(?![\d/:h])/g)) {
      if (DIA_DE_OUTRA_COISA.test(t.slice(0, m.index))) continue;
      const dia = Number(m[1] ?? m[3]);
      const mes = m[2] ? Number(m[2]) : null;
      if (datas.some((d) => Number(d.slice(8, 10)) === dia && (mes == null || Number(d.slice(5, 7)) === mes))) return true;
    }
    if (/(?<![a-z])depois de amanha(?![a-z])/.test(t)) {
      if (datas.includes(mais(2))) return true;
    } else if (/(?<![a-z])amanha(?![a-z])/.test(t) && datas.includes(mais(1))) return true;
    if (/(?<![a-z])hoje(?![a-z])/.test(t) && datas.includes(hoje)) return true;
  }
  return false;
}

/**
 * Aceitou? Cada mensagem é lida na ordem: o que escolhe/aceita (hora ou dia oferecido, ordinal, «sim/pode/isso…») LIGA o aceite; o que adia («te confirmo
 * mais tarde», «vou ver com meu marido») DESLIGA — e uma escolha DEPOIS do adiamento religa. Vale o estado no fim.
 */
export function aceitouOHorario(
  falas: string | readonly string[],
  horariosOferecidos: readonly string[],
  opcoes: { palavraDeAceite?: boolean; agoraLocal?: string } = {},
): boolean {
  const lista = (typeof falas === 'string' ? [falas] : falas).map(semAnexos).filter((f) => f.trim());
  if (lista.length === 0) return false;
  const oferecidas = new Set(horariosOferecidos.map((h) => (h.length >= 16 ? soHora(h) : h)));
  const agoraLocal = opcoes.agoraLocal ?? new Date().toISOString().slice(0, 16);
  let aceitou = false;
  for (const fala of lista) {
    if (adiouConfirmacao(fala)) {
      aceitou = false;
      continue;
    }
    const escolheu = [...horasNoTexto(fala)].some((h) => oferecidas.has(h)) || escolheuODia(fala, horariosOferecidos, agoraLocal);
    // «quero», «pode», «ok»… só respondem a uma oferta que o paciente JÁ viu; sem oferta anterior («quero marcar uma consulta») a palavra não é aceite
    if (escolheu || (opcoes.palavraDeAceite !== false && ACEITE.test(fala))) aceitou = true;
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
  const falasDesdeAOferta = (ofertaFeita ? ms.slice(iOferta + 1).filter((m) => m.tipo === 'human').map((m) => m.texto) : [falaDesdeAUltimaResposta(ms)]).filter((t) => t.trim());
  // o comprovante só vale como pagamento de ESTA negociação: depois de uma oferta já feita (sem oferta ainda não há o que pagar; o sinal gerado tem o
  // próprio caminho, `iSinal`), da última marcação e do último cancelamento, e com menos de 48 h quando a leitura traz a hora de recebimento
  const iComprovanteBruto = ultimoIndice(ms, ehComprovanteRecente(e.agora));
  const iComprovante = iOferta >= 0 && iComprovanteBruto > iOferta && iComprovanteBruto > iMarcou && iComprovanteBruto > iCancelou ? iComprovanteBruto : -1;
  const comprovanteDepoisDaOferta = iComprovante >= 0;
  // quem já pagou o sinal, marcou, é paciente ou já passou não precisa mais da lista: a validade da consulta só vale enquanto a venda não andou
  const vence = (etapa: Etapa) => etapa === 'acolher' || etapa === 'qualificar' || etapa === 'oferecer' || etapa === 'confirmar';
  const r = (etapa: Etapa, motivo: string): ResultadoDaEtapa => ({
    etapa,
    motivo,
    consultouAgenda,
    idadeDaConsultaHoras: idadeOk,
    consultaVelha: consultaVelha && vence(etapa),
    ofertaFeita,
    falasDesdeAOferta,
    comprovanteDepoisDaOferta,
    horariosVencidos: consultaVelha && vence(etapa) ? horariosVencidos : [],
  });

  // Cancelada: a franquia diz «cancelada» OU o último evento da conversa é o cancelamento (e nada foi marcado depois). Nesse caso a data que ficou no
  // cartão é de uma consulta que não existe mais: não é «agendado» (remarcar o quê?) nem «pós-consulta» (perguntar como foi o que não houve).
  const marcouDepois = iMarcou >= 0 && iMarcou > iCancelou;
  const cancelada = !marcouDepois && (e.consultaMarcada?.estado === 'cancelada' || iCancelou >= 0);
  const marcada = e.consultaMarcada && e.consultaMarcada.estado !== 'cancelada' ? e.consultaMarcada : null;
  if (marcada?.quando) {
    return passou(marcada.quando, e.agoraLocal) ? r('pos_consulta', 'a consulta marcada já passou') : r('agendado', 'consulta marcada ainda por vir');
  }
  if (marcada && !marcada.quando) return r('agendado', 'consulta marcada (sem data lida)');
  // «paciente» só no funil de tratamento ou ganho (142). «Agendado» e as etapas depois dele (inclusive «Não compareceu») NÃO são paciente: sem data
  // de consulta no cartão, seguem o que a conversa mostra.
  if (e.cartao?.ehPaciente) return r('paciente', 'o cartão está no funil de tratamento ou ganho');
  const noCartao = cancelada ? null : (e.cartao?.consultaNoCartao ?? null);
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
  pos_consulta: 'A consulta dele já passou: pergunte como foi e ofereça o próximo passo; não confirme nem repita o horário antigo.',
};

/** O bloco curto da etapa (vai no FIM do prompt, depois do que é cacheado). */
export function blocoDaEtapa(r: ResultadoDaEtapa): string {
  const agenda = r.consultaVelha
    ? `A última consulta à agenda tem ${Math.floor(r.idadeDaConsultaHoras ?? HORAS_ATE_VENCER)} h e está VENCIDA: os horários dela não valem mais (outro paciente pode ter ocupado). ` +
      'Antes de citar, repetir ou confirmar QUALQUER horário, chame consultar_horarios de novo e use só a lista nova. Se o paciente pergunta "ainda tem aquele horário?", a resposta vem da consulta nova.'
    : r.consultouAgenda
      ? 'A agenda já foi consultada neste atendimento: ofereça só horários dessa consulta.'
      : r.etapa === 'acolher' || r.etapa === 'qualificar' || r.etapa === 'oferecer'
        ? 'Você AINDA NÃO consultou a agenda neste atendimento: nunca escreva dia nem horário de consulta sem antes chamar consultar_horarios — horário que não saiu dela é inventado.'
        : '';
  return [
    '<etapa_da_conversa>',
    `Etapa: ${r.etapa} — ${PROXIMO_PASSO[r.etapa]}`,
    agenda,
    'Isto é apoio: as regras da unidade valem mais.',
    '</etapa_da_conversa>',
  ]
    .filter(Boolean)
    .join('\n');
}

export function podeAgendar(
  r: Pick<ResultadoDaEtapa, 'etapa' | 'consultaVelha' | 'consultouAgenda' | 'ofertaFeita' | 'falasDesdeAOferta'>,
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
  if (aceitouOHorario(r.falasDesdeAOferta, p.horariosOferecidos, { palavraDeAceite: r.ofertaFeita, agoraLocal: p.agoraLocal })) return { pode: true };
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
  pagar: [['já fiz o pix', 'Obrigada! Vou conferir o comprovante e já te confirmo por aqui. 😊']],
};

/** Hash estável (FNV-1a de 32 bits) da chave: escolhe os exemplos sem sorteio. */
export function hashDaChave(chave: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < chave.length; i++) {
    h ^= chave.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Até 2 trocas da etapa, a partir de um ponto escolhido pela chave (leadId + etapa). Sem exemplo para a etapa: ''. */
export function exemplosDaEtapa(etapa: Etapa, chave: string): string {
  const pool = EXEMPLOS_DA_ETAPA[etapa];
  if (!pool?.length) return '';
  const n = Math.min(2, pool.length);
  const inicio = hashDaChave(`${chave}:${etapa}`) % pool.length;
  const trocas = Array.from({ length: n }, (_, k) => pool[(inicio + k) % pool.length]);
  return [
    '<exemplos_desta_etapa>',
    'Só o tom e a ordem da conversa; nunca copie deles dia, horário, valor ou nome — esses vêm das ferramentas e do paciente.',
    ...trocas.map(([p, s]) => `Paciente: ${p}\nSofia: ${s}`),
    '</exemplos_desta_etapa>',
  ].join('\n');
}

/** O texto que entra no fim do prompt do turno. */
export function textoDaEtapaNoPrompt(r: ResultadoDaEtapa, chaveDosExemplos: string): string {
  return [blocoDaEtapa(r), exemplosDaEtapa(r.etapa, chaveDosExemplos)].filter(Boolean).join('\n\n');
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
