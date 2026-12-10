/**
 * O que a FRANQUIA sabe de um paciente que a Sofia não marcou.
 *
 * O bloco `<consulta_do_paciente>` só enxergava consulta com vínculo (`spine_lead_links`), isto é,
 * consulta que a própria Sofia marcou. Consulta marcada pela recepção ficava invisível — furo aceito
 * em ago/2026. Em 06/10/2026 ele custou caro em Taubaté (lead 4851114): a recepção marcou o Paulo em
 * 05/10 às 19:30, ele compareceu e fechou tratamento, e no dia seguinte a Sofia pediu que ele
 * confirmasse "amanhã, terça, 06/10, às 7h" — um horário que nunca existiu.
 *
 * Só roda quando o cartão já diz que a pessoa agendou ou é paciente (`jaAgendadoOuPaciente`): é
 * exatamente quem a recepção marcou por fora, e o filtro segura o consumo da API da franquia.
 */
import type { Unit } from '@prisma/client';
import { logger } from '../lib/logger.js';
import { ehConsulta } from '../lib/franquia-sync.js';
import { tratamentoAberto, type TratamentoParaEtapa } from '../lib/franquia-move.js';
import { idClientDoLead } from '../lib/franquia-sync-worker.js';
import { chaveDoTelefone, consultarIndice } from '../lib/franquia-indice-telefones.js';
import { estadoDaAutomacao, type Estado } from '../lib/automacoes-estado.js';
import { UNIDADES_FORA_DAS_FALTAS } from '../lib/automacoes.js';
import { comTimeout } from '../lib/com-timeout.js';
import { TIMEOUT_FRANQUIA_MS } from '../lib/paciente-em-tratamento.js';
import { comQuemVaiSerAtendido } from '../lib/nome-do-profissional.js';
import { fusoDaUnidade } from '../lib/fuso.js';
import { SPINE_STATUS, SpineService, instanteNoFuso, type SpineClientDetail, type SpineSchedule } from './spine.service.js';

export interface AgendamentoNaFranquia {
  /** "2026-10-05T19:30", hora local da unidade */
  quando: string;
  categoria: string | null;
  /** avaliação ou retorno (não sessão de tratamento) */
  consulta: boolean;
  especialista: string | null;
}

export interface PacienteNaFranquia {
  idClient: number;
  emTratamento: boolean;
  /** o próximo agendamento ainda de pé (agendado ou confirmado), de qualquer categoria */
  proximo: AgendamentoNaFranquia | null;
  /** o próximo ainda de pé que é avaliação/retorno (pula as sessões): quem está em tratamento sempre tem sessão antes da consulta */
  proximaConsulta: AgendamentoNaFranquia | null;
  /** a consulta (avaliação/retorno) atendida mais recente, dentro de JANELA_ATENDIDA_DIAS */
  ultimaConsultaAtendida: AgendamentoNaFranquia | null;
}

function paraAgendamento(s: SpineSchedule): AgendamentoNaFranquia | null {
  if (!s.dayLocal || !s.timeLocal) return null;
  return {
    quando: `${s.dayLocal}T${s.timeLocal}`,
    categoria: s.categoryName,
    consulta: ehConsulta(s),
    especialista: comQuemVaiSerAtendido(s.physicalTherapist),
  };
}

/**
 * Avaliação atendida há mais tempo que isso não conta: quem foi avaliado em 2024, teve alta e volta
 * com dor nova é lead de novo — tem de poder ouvir sobre a avaliação.
 */
const JANELA_ATENDIDA_DIAS = 90;

function diasAntes(local: string, dias: number): string {
  const t = Date.parse(`${local.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(t) ? local : `${new Date(t - dias * 86_400_000).toISOString().slice(0, 10)}T00:00`;
}

/** PURA: dado o histórico da franquia e a hora local da unidade ("YYYY-MM-DDTHH:mm"), o que importa para a conversa. */
export function resumirPaciente(
  idClient: number,
  schedules: SpineSchedule[],
  treatments: TratamentoParaEtapa[],
  agoraLocal: string,
): PacienteNaFranquia {
  const agora = agoraLocal.slice(0, 16);
  const comHora = schedules
    .map((s) => ({ s, a: paraAgendamento(s) }))
    .filter((x): x is { s: SpineSchedule; a: AgendamentoNaFranquia } => x.a !== null);

  const deFuturo = comHora
    .filter(({ s, a }) => a.quando >= agora && (s.idStatus === SPINE_STATUS.AGENDADO || s.idStatus === SPINE_STATUS.CONFIRMADO))
    .sort((x, y) => x.a.quando.localeCompare(y.a.quando));

  const desde = diasAntes(agora, JANELA_ATENDIDA_DIAS);
  const atendidas = comHora
    .filter(({ s, a }) => a.consulta && a.quando <= agora && a.quando >= desde && s.idStatus === SPINE_STATUS.ATENDIDO)
    .sort((x, y) => y.a.quando.localeCompare(x.a.quando));

  return {
    idClient,
    emTratamento: treatments.some(tratamentoAberto),
    proximo: deFuturo[0]?.a ?? null,
    proximaConsulta: deFuturo.find(({ a }) => a.consulta)?.a ?? null,
    ultimaConsultaAtendida: atendidas[0]?.a ?? null,
  };
}

/** Não diz nada à Sofia: sem consulta futura, sem tratamento e sem consulta atendida. */
export function nadaADizer(p: PacienteNaFranquia | null): boolean {
  return !p || (!p.emTratamento && !p.proximo && !p.ultimaConsultaAtendida);
}

/**
 * 10 min: curto o bastante para a Sofia ver a consulta que a recepção acabou de marcar, longo o
 * bastante para uma conversa inteira custar uma busca só. Vale para o "não achei" também.
 */
const TTL_MS = 10 * 60_000;
const MAX_ENTRADAS = 2_000;
/** `whatsapp` = o número que a FICHA traz (só na busca pelo telefone; fica no cache, nunca no `PacienteNaFranquia` que o Kommo e os logs leem). */
const cache = new Map<string, { em: number; valor: PacienteNaFranquia | null; whatsapp?: string | null }>();
/** Falha (erro ou tempo estourado) NÃO entra no cache de acerto, mas ganha este: sem ele, franquia lenta faria cada mensagem esperar o teto de novo. */
const TTL_FALHA_MS = 3 * 60_000;
const falhas = new Map<string, number>();
/** Das falhas de 3 min da busca pelo telefone, as que foram o TEMPO esgotado (o resto é erro): sem isto, depois de um estouro os 3 min seguintes saem como «erro». */
const falhasPorTempo = new Map<string, number>();
/** Dois turnos seguidos do mesmo lead esperam a MESMA busca, em vez de repetir as chamadas à franquia. */
const emVoo = new Map<string, Promise<PacienteNaFranquia | null>>();
/** Cada termo é uma chamada à franquia; quem decide é o telefone, e os primeiros termos já são os nomes inteiros. */
const MAX_TERMOS = 5;

/** Quando a última busca de cada cartão FALHOU (erro ou franquia fora): o serviço devolve `null` nos dois casos («não achei» e «falhou»), e o registro do contexto precisa distinguir. */
const ultimaFalha = new Map<string, number>();
/** A busca deste cartão falhou depois de `desde` (ms)? Só leitura; quem chama é o registro da montagem de contexto. */
export function falhouNaFranquia(unitId: string, leadId: number, desde: number): boolean {
  return (ultimaFalha.get(`${unitId}:${leadId}`) ?? 0) >= desde;
}

/** A busca PELO TELEFONE deste cartão falhou há menos de 3 min (erro ou franquia lenta)? Só leitura, para o registro do contexto. */
export function falhouNaFranquiaPeloTelefone(unitId: string, leadId: number): boolean {
  const quando = falhas.get(`${unitId}:${leadId}:tel`);
  return !!quando && Date.now() - quando < TTL_FALHA_MS;
}

/**
 * O que a busca pelo telefone deste cartão tem GUARDADO agora (um acerto, ou um «não achei» com o índice fresco), com a idade em segundos; null = nada guardado
 * (nunca buscou, venceu, falhou, ou o índice não estava pronto e a busca não provou nada). Só leitura: quem chama distingue o «não achei» provado do «não deu para saber».
 */
export function leituraEmCachePeloTelefone(unitId: string, leadId: number): { idadeS: number; paciente: PacienteNaFranquia | null; whatsapp: string | null } | null {
  const hit = cache.get(`${unitId}:${leadId}:tel`);
  if (!hit || Date.now() - hit.em >= TTL_MS) return null;
  return { idadeS: Math.round((Date.now() - hit.em) / 1000), paciente: hit.valor, whatsapp: hit.whatsapp ?? null };
}

/** A falha de 3 min da busca pelo telefone foi o TEMPO esgotado (e não um erro)? Só leitura, para o registro do contexto. */
export function falhouPorTempoPeloTelefone(unitId: string, leadId: number): boolean {
  const quando = falhasPorTempo.get(`${unitId}:${leadId}:tel`);
  return !!quando && Date.now() - quando < TTL_FALHA_MS;
}

/**
 * A busca pelo telefone estourou o tempo DESTE turno (teto curto = o que sobrou da busca por nome)? Esse estouro não grava a falha de 3 min (não prova franquia fora do ar),
 * então `falhouNaFranquiaPeloTelefone` não o vê; o registro do contexto precisa dele para não dizer «vazia» de uma busca que rodou e não terminou. Só leitura.
 */
const estouroDoTurnoPeloTelefone = new Map<string, number>();
export function estourouNaBuscaPeloTelefone(unitId: string, leadId: number, desde: number): boolean {
  return (estouroDoTurnoPeloTelefone.get(`${unitId}:${leadId}:tel`) ?? 0) >= desde;
}
function anotarEstouroPeloTelefone(k: string, err: unknown): void {
  if (!/timeout de \d+ ms/.test(String(err))) return;
  if (estouroDoTurnoPeloTelefone.size >= MAX_ENTRADAS) estouroDoTurnoPeloTelefone.clear();
  estouroDoTurnoPeloTelefone.set(k, Date.now());
}

/** A busca PELO TELEFONE deste cartão já tem resposta fresca em cache (inclusive «não achei»)? Só leitura. A resposta que chega depois do teto de um turno enche este cache: com ela à mão não há falha a avisar. */
export function buscaPeloTelefoneEmCache(unitId: string, leadId: number): boolean {
  const hit = cache.get(`${unitId}:${leadId}:tel`);
  return !!hit && Date.now() - hit.em < TTL_MS;
}

/** Há resposta fresca da busca por NOME em cache para este cartão (só leitura: não pergunta nada)? Serve à chave `falha-nao-e-silencio`: com resposta em cache não há falha a lembrar. */
export function franquiaEmCache(unitId: string, leadId: number): boolean {
  const hit = cache.get(`${unitId}:${leadId}`);
  return !!hit && Date.now() - hit.em < TTL_MS;
}

/** Erro da franquia: não é "não é paciente" — fica sem o bloco e NÃO entra no cache. */
class FalhaDaFranquia extends Error {}

export async function pacienteNaFranquia(
  unit: Unit,
  leadId: number,
  nomes: Array<string | null | undefined>,
  telefone: string | null | undefined,
): Promise<PacienteNaFranquia | null> {
  if (!unit.spineEnabled || !unit.spineToken) return null;
  const k = `${unit.id}:${leadId}`;
  const hit = cache.get(k);
  if (hit && Date.now() - hit.em < TTL_MS) return hit.valor;
  const voando = emVoo.get(k);
  if (voando) return voando;

  const busca = buscar(unit, leadId, nomes, telefone)
    .then((valor) => {
      if (cache.size >= MAX_ENTRADAS) cache.clear();
      cache.set(k, { em: Date.now(), valor });
      return valor;
    })
    .catch((err) => {
      logger.warn({ err: String(err), unit: unit.slug, leadId }, 'paciente-na-franquia: busca falhou — sem bloco');
      if (ultimaFalha.size >= MAX_ENTRADAS) ultimaFalha.clear();
      ultimaFalha.set(k, Date.now());
      return null;
    })
    .finally(() => emVoo.delete(k));
  emVoo.set(k, busca);
  return busca;
}

async function buscar(
  unit: Unit,
  leadId: number,
  nomes: Array<string | null | undefined>,
  telefone: string | null | undefined,
): Promise<PacienteNaFranquia | null> {
  // Título do cartão (a recepção costuma escrever o nome completo) e nome do WhatsApp, separados
  // por " / " — `termosDeBuscaDoNome` trata cada um como uma pessoa. Só vale quem bate o telefone.
  const nome = [...new Set(nomes.map((n) => n?.trim()).filter(Boolean))].join(' / ') || null;
  const idClient = await idClientDoLead(unit, leadId, nome, { fone: telefone, soPorTelefone: true, maxTermos: MAX_TERMOS });
  if (!idClient) return null;
  const r = await SpineService.getClient(unit, idClient);
  if (!r.ok) throw new FalhaDaFranquia(`getClient(${idClient}): ${r.error ?? 'falhou'}`);
  if (!r.data?.client) return null;
  const agora = instanteNoFuso(new Date(), fusoDaUnidade(unit));
  return resumirPaciente(idClient, r.data.client.schedules, r.data.client.treatments, agora);
}

export const ID_CONSULTA_PELO_TELEFONE = 'consulta-pelo-telefone';

/** O estado da chave na unidade; Caxias e Petrópolis valem «desligado» mesmo com `*` ou linha gravada (pedido do João). */
export function estadoConsultaPeloTelefone(slug: string, env: NodeJS.ProcessEnv = process.env): Estado {
  if (UNIDADES_FORA_DAS_FALTAS.includes(slug)) return 'desligado';
  return estadoDaAutomacao(slug, ID_CONSULTA_PELO_TELEFONE, env.CONSULTA_PELO_TELEFONE_SLUGS);
}

/**
 * A MESMA pergunta, mas pelo TELEFONE (chave `consulta-pelo-telefone`) — para o cartão novo e vazio de quem já tem cadastro na franquia.
 *
 * Caso real (Petrópolis, lead 5979131, 16/11/2026): o WhatsApp era de uma familiar, o cartão «Lead 25 16/11/2026» e a consulta (17/11 11:30) estava no
 * nome do paciente. O cartão nem dizia que ele agendou, então `perguntarAFranquia` deu falso, a Sofia NÃO consultou nada e escreveu «olhei aqui e
 * não encontrei nenhuma consulta marcada em seu nome» — um «olhei» que nunca aconteceu (o passo do turno é «IA respondeu (sem tool call)»).
 * A busca por NOME (acima) não acharia mesmo: o nome do cartão e o do WhatsApp não são o do paciente. O índice local de telefones da franquia
 * (`franquia_telefones`) já sabia o cadastro 378192 desde 10/11.
 *
 * Só LÊ (nada é gravado nem carimbado no cartão): o telefone é de UM cadastro no índice (o mais antigo), e família divide WhatsApp. Por isso
 * o prompt (bloco `<cadastro_pelo_telefone>`, etiqueta própria) só diz que EXISTE cadastro — nada de consulta, tratamento, atendimento, data, nome nem
 * fisioterapeuta — e manda perguntar «em nome de quem está?» e acionar a equipe por tarefa, em vez de afirmar. Quem chama só usa «achou ou não». Telefone fora do índice,
 * ficha que não veio, franquia fora do ar ou LENTA = `null`, e a Sofia fica como hoje. A busca inteira (índice + ficha) tem teto de
 * `TIMEOUT_FRANQUIA_MS` (a Sofia espera este bloco antes de responder: sem teto, a franquia lenta seguraria cada mensagem por até 30 s) e a
 * falha fica 3 min em cache, para a espera não se repetir a cada mensagem do mesmo cartão.
 */
export async function pacienteNaFranquiaPeloTelefone(
  unit: Unit,
  leadId: number,
  telefone: string | null | undefined,
  deps: {
    indice?: typeof consultarIndice;
    ficha?: (idClient: number) => Promise<(Pick<SpineClientDetail, 'schedules' | 'treatments'> & Partial<Pick<SpineClientDetail, 'whatsapp'>>) | null>;
    agora?: () => Date;
    /** O teto DESTA chamada (a sobra do teto da busca por nome, por exemplo). Padrão: o teto cheio. */
    timeoutMs?: number;
    /** O teto cheio (só para teste). Padrão: `TIMEOUT_FRANQUIA_MS`. */
    tetoCheioMs?: number;
  } = {},
): Promise<PacienteNaFranquia | null> {
  if (!unit.spineEnabled || !unit.spineToken) return null;
  const chave = chaveDoTelefone(telefone);
  if (!chave) return null;
  const k = `${unit.id}:${leadId}:tel`;
  const hit = cache.get(k);
  if (hit && Date.now() - hit.em < TTL_MS) return hit.valor;
  // Falha recente (franquia lenta ou fora): não espera de novo a cada mensagem — a Sofia segue sem o bloco até o cache curto vencer.
  const falhou = falhas.get(k);
  if (falhou && Date.now() - falhou < TTL_FALHA_MS) return null;
  const voando = emVoo.get(k);
  // quem pega uma busca já em andamento respeita o PRÓPRIO teto (a busca é de outro turno e pode ter teto maior)
  const tetoCheio = deps.tetoCheioMs ?? TIMEOUT_FRANQUIA_MS;
  const teto = deps.timeoutMs ?? tetoCheio;
  if (voando) return comTimeout(voando, teto).catch((err) => { anotarEstouroPeloTelefone(k, err); return null; });
  // O acerto entra no cache de DENTRO da busca: se a franquia responder depois do teto, o resultado tardio não se perde (o próximo turno o usa).
  const guardar = (valor: PacienteNaFranquia | null, whatsapp: string | null = null): PacienteNaFranquia | null => {
    if (cache.size >= MAX_ENTRADAS) cache.clear();
    cache.set(k, { em: Date.now(), valor, whatsapp });
    falhasPorTempo.delete(k);
    return valor;
  };
  const busca = comTimeout((async (): Promise<PacienteNaFranquia | null> => {
    const resposta = await (deps.indice ?? consultarIndice)(unit.id, chave);
    const idClient = resposta.entradas.find((e) => e.origem === 'paciente' && e.id)?.id ?? null;
    // «não achei» só fica em cache com o índice FRESCO: índice ainda carregando (chave recém-ligada) ou vencido não prova que o telefone não é de paciente.
    if (!idClient) return resposta.fresco ? guardar(null) : null;
    let ficha: (Pick<SpineClientDetail, 'schedules' | 'treatments'> & Partial<Pick<SpineClientDetail, 'whatsapp'>>) | null;
    if (deps.ficha) ficha = await deps.ficha(idClient);
    else {
      const r = await SpineService.getClient(unit, idClient);
      if (!r.ok) throw new FalhaDaFranquia(`getClient(${idClient}): ${r.error ?? 'falhou'}`);
      ficha = r.data?.client ?? null; // cadastro apagado/fundido na franquia: «não achei» vale e fica no cache, como na busca por nome
    }
    if (!ficha) return guardar(null);
    const agora = instanteNoFuso((deps.agora ?? (() => new Date()))(), fusoDaUnidade(unit));
    return guardar(resumirPaciente(idClient, ficha.schedules, ficha.treatments, agora), ficha.whatsapp ?? null);
  })(), teto)
    .catch((err) => {
      // o `leadId` NEGATIVO é o cartão do Atende e carrega os 8 últimos dígitos do telefone do paciente: não vai ao log (no máximo os 4 finais, como o resto da casa)
      const quem = leadId >= 0 ? { leadId } : { final: String(-leadId - 1).padStart(8, '0').slice(-4) };
      logger.warn({ err: String(err), unit: unit.slug, ...quem }, 'paciente-na-franquia: busca pelo telefone falhou ou estourou o tempo — sem bloco');
      // O teto CURTO de um turno (sobra do teto da busca por nome) estourar não é prova de franquia fora do ar: só grava a falha de 3 min quando o teto CHEIO estoura
      // (ou a franquia/o banco erra de verdade). Senão uma mensagem apertada de tempo apagaria o bloco das próximas.
      const soTetoCurto = teto < tetoCheio && /timeout de \d+ ms/.test(String(err));
      anotarEstouroPeloTelefone(k, err);
      if (!soTetoCurto) {
        if (falhas.size >= MAX_ENTRADAS) falhas.clear();
        falhas.set(k, Date.now());
        if (/timeout de \d+ ms/.test(String(err))) {
          if (falhasPorTempo.size >= MAX_ENTRADAS) falhasPorTempo.clear();
          falhasPorTempo.set(k, Date.now());
        }
        else falhasPorTempo.delete(k);
      }
      return null;
    })
    .finally(() => emVoo.delete(k));
  emVoo.set(k, busca);
  return busca;
}
