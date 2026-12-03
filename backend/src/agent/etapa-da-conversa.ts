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
 *                  ou cuja agenda consultada está vencida; o nó `validar` (se ligado) barra horário citado que só existe numa consulta vencida;
 *  - `desligado` → o grafo é o de sempre (START → agent, sem superstep a mais).
 *
 * Tudo aqui é função pura: o teste confere histórico → etapa em tabela, e o simulador usa as MESMAS funções.
 */
import type { DynamicStructuredTool } from '@langchain/core/tools';
import { estadoDaAutomacao, type Estado } from '../lib/automacoes-estado.js';
import { RESPOSTA_QUE_MARCA } from '../lib/comprovante-pix.js';
import { adiouConfirmacao } from './confirmacao-adiada.js';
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
  cartao?: { jaAgendadoOuPaciente: boolean; consultaNoCartao?: string | null } | null;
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
  /** A Sofia JÁ mostrou horários ao paciente em turno anterior (há resposta dela depois da consulta): só então um «sim/pode/quero» responde a uma oferta. */
  ofertaFeita: boolean;
  /** «HH:MM» que só existem na consulta vencida (para o `validar`). */
  horariosVencidos: string[];
}

// ── horas ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// o `h` só vale como hora quando não começa uma palavra («2 hérnias», «dia 12 hoje» não são horários)
const HORA_NO_TEXTO = /(?<![\d:])(\d{1,2})\s*(?:(?::|h(?![\p{L}]))\s*(\d{2})?|horas?(?![\p{L}]))(?![\d])/giu;

/** As horas («HH:MM») que um texto cita: «10h30», «10:30», «às 15h», «15 horas». Não confunde com data («03/12») nem valor. */
export function horasNoTexto(texto: string): Set<string> {
  const out = new Set<string>();
  for (const m of texto.matchAll(HORA_NO_TEXTO)) {
    const h = Number(m[1]);
    const min = m[2] ? Number(m[2]) : 0;
    if (h < 0 || h > 23 || min > 59) continue;
    out.add(`${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`);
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

/**
 * Aceite do horário na fala do paciente: ele disse uma das horas oferecidas OU um «sim/pode/quero…» — e não adiou («te confirmo mais tarde»).
 * Largo de propósito (na dúvida, marca: recusar quem aceitou custa uma consulta; marcar sem aceite custa uma mensagem de desfazer).
 */
const ACEITE = /(?<![\p{L}\p{N}_])(?:sim|pode|quero|fechado|fechou|combinado|confirmo|confirmado|marca|topo|aceito|ok|okay|beleza|blz|perfeito|bora|show|certo|uhum|t[áa]\s+bom|o\s+(?:primeiro|segundo|terceiro|[úu]ltimo))(?![\p{L}\p{N}_])|👍/iu;

export function aceitouOHorario(falaDoPaciente: string, horariosOferecidos: readonly string[], opcoes: { palavraDeAceite?: boolean } = {}): boolean {
  if (!falaDoPaciente.trim()) return false;
  if (adiouConfirmacao(falaDoPaciente)) return false;
  const oferecidas = new Set(horariosOferecidos.map((h) => (h.length >= 16 ? soHora(h) : h)));
  for (const h of horasNoTexto(falaDoPaciente)) if (oferecidas.has(h)) return true;
  // «quero», «pode», «ok»… só respondem a uma oferta que o paciente JÁ viu; sem oferta anterior («quero marcar uma consulta») a palavra não é aceite
  return opcoes.palavraDeAceite !== false && ACEITE.test(falaDoPaciente);
}

/** O que o paciente disse desde a última resposta da Sofia (rajada de mensagens). */
export function falaDesdeAUltimaResposta(ms: readonly MensagemSimples[]): string {
  const i = ultimoIndice(ms, (m) => m.tipo === 'ai' && m.texto.trim().length > 0);
  return ms
    .slice(i + 1)
    .filter((m) => m.tipo === 'human')
    .map((m) => m.texto)
    .join('\n');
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
 * A etapa. Ordem de decisão (a primeira que casa): consulta futura marcada → agendado; consulta que passou → pos_consulta; cartão diz paciente →
 * paciente; marcou neste thread → agendado; sinal gerado e nada marcado depois → pagar; agenda consultada → confirmar (ele escolheu uma hora
 * oferecida) ou oferecer; primeira conversa → acolher; senão qualificar. Pura: o teste confere cada linha.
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
  const ofertaFeita = iConsulta >= 0 && ms.slice(iConsulta + 1).some((m) => m.tipo === 'ai' && m.texto.trim().length > 0);
  // quem já pagou o sinal, marcou, é paciente ou já passou não precisa mais da lista: a validade da consulta só vale enquanto a venda não andou
  const vence = (etapa: Etapa) => etapa === 'acolher' || etapa === 'qualificar' || etapa === 'oferecer' || etapa === 'confirmar';
  const r = (etapa: Etapa, motivo: string): ResultadoDaEtapa => ({
    etapa,
    motivo,
    consultouAgenda,
    idadeDaConsultaHoras: idadeOk,
    consultaVelha: consultaVelha && vence(etapa),
    ofertaFeita,
    horariosVencidos: consultaVelha && vence(etapa) ? horariosVencidos : [],
  });

  const marcada = e.consultaMarcada && e.consultaMarcada.estado !== 'cancelada' ? e.consultaMarcada : null;
  if (marcada?.quando) {
    return passou(marcada.quando, e.agoraLocal) ? r('pos_consulta', 'a consulta marcada já passou') : r('agendado', 'consulta marcada ainda por vir');
  }
  if (marcada && !marcada.quando) return r('agendado', 'consulta marcada (sem data lida)');
  const noCartao = e.cartao?.consultaNoCartao ?? null;
  if (noCartao && passou(noCartao, e.agoraLocal)) return r('pos_consulta', 'a consulta do cartão já passou');
  if (noCartao) return r('agendado', 'consulta no cartão ainda por vir');
  if (e.cartao?.jaAgendadoOuPaciente) return r('paciente', 'o cartão indica quem já agendou ou é paciente');

  const iMarcou = ultimoIndice(ms, ehMarcacao);
  const iCancelou = ultimoIndice(ms, ehCancelamento);
  if (iMarcou >= 0 && iMarcou > iCancelou) return r('agendado', 'marcou neste atendimento');

  const iSinal = ultimoIndice(ms, ehSinal);
  if (iSinal >= 0 && iSinal > iMarcou) return r('pagar', 'o sinal já foi gerado e a consulta ainda não foi marcada');

  if (consultouAgenda) {
    if (consultaVelha) return r('oferecer', `a última consulta à agenda tem ${Math.floor(idadeOk!)} h: vencida, é preciso consultar de novo`);
    const fala = falaDesdeAUltimaResposta(ms);
    const falouHoraOferecida = [...horasNoTexto(fala)].some((h) => horariosOferecidos.some((o) => soHora(o) === h));
    return falouHoraOferecida ? r('confirmar', 'o paciente citou um dos horários oferecidos') : r('oferecer', 'agenda consultada, sem escolha do paciente ainda');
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
  r: Pick<ResultadoDaEtapa, 'etapa' | 'consultaVelha' | 'consultouAgenda' | 'ofertaFeita'>,
  p: { consultouNesteTurno: boolean; falaDoPaciente: string; horariosOferecidos: readonly string[] },
): { pode: true } | { pode: false; motivo: string; texto: string } {
  // quem já está marcado / é paciente / já passou tem as próprias travas (remarcar, paciente em tratamento); quem já escolheu e gerou o sinal só espera marcar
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
  if (aceitouOHorario(p.falaDoPaciente, p.horariosOferecidos, { palavraDeAceite: r.ofertaFeita })) return { pode: true };
  return {
    pode: false,
    motivo: 'o paciente ainda não aceitou um horário',
    texto:
      'Consulta NÃO marcada. O paciente ainda NÃO aceitou um horário (a última fala dele não escolhe nem confirma nenhum que você tenha oferecido). ' +
      'Não chame agendar_consulta e NÃO diga que está confirmado, agendado nem reservado: ofereça os horários da consulta e pergunte qual ele prefere.',
  };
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
    ['quanto custa a consulta?', 'Te passo certinho o valor da avaliação. 😊 Antes, me conta há quanto tempo você sente essa dor, para eu já te direcionar bem?'],
  ],
  oferecer: [
    ['quero marcar, o que tem essa semana?', '[chama consultar_horarios e, com o que ela devolveu] Tenho estes horários livres: … Qual deles fica melhor para você?'],
    ['de manhã não consigo', '[consulta a agenda de novo e, só com o que ela devolveu] Para a tarde tenho: … Algum desses serve?'],
  ],
  confirmar: [
    ['pode ser esse mesmo', 'Perfeito! 😊 Só confirmando: [o dia e a hora que ele escolheu]. Posso marcar para você? Se sim, me passa seu nome completo.'],
    ['sim, pode marcar', 'Combinado! Estou finalizando o seu agendamento agora. 😊'],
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
}

/**
 * Embrulha `agendar_consulta`: sem agenda fresca ou sem aceite do paciente (`podeAgendar`), a ferramenta recusa SEM marcar e o modelo lê o que fazer.
 * Só vale com a chave `etapa-no-estado` ligada (quem chama já decidiu). `remarcar_consulta` tem a própria ferramenta e fica de fora.
 */
export function travarAgendamentoPelaEtapa(tools: DynamicStructuredTool[], turno: TurnoDaEtapa, recorder: Pick<TraceRecorder, 'step'>): DynamicStructuredTool[] {
  for (const tool of tools) {
    if (tool.name !== 'agendar_consulta') continue;
    const original = tool.func.bind(tool);
    tool.func = async (args: unknown, ...resto: unknown[]) => {
      const recusa = turno.recusa;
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
