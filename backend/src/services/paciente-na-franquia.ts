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
  /**
   * Achado SÓ pelo telefone (índice da franquia), sem o nome bater: o cadastro pode ser de outra pessoa da família que usa o mesmo WhatsApp
   * (mãe e filha). Quem lê não afirma «você já é paciente»: pergunta de quem é a consulta. Chave `consulta-pelo-telefone`.
   */
  peloTelefone?: boolean;
  /** SÓ com `peloTelefone`, e posto a CADA TURNO por quem monta o prompt (nunca vai ao cache): alguma fala do paciente disse o primeiro nome do cadastro (`nomeConferido`). */
  nomeConferido?: boolean;
  /**
   * SÓ com `peloTelefone`: o PRIMEIRO nome do cadastro que a franquia devolveu. É o que a Sofia compara com o nome que a pessoa disser antes de
   * contar dia, hora e fisioterapeuta. Sem nome vindo da franquia, o bloco não traz esses dados («a equipe confirma»). Nunca vai ao paciente.
   */
  primeiroNome?: string | null;
}

/** Títulos e tratamentos que não são nome (com ou sem ponto): «SR. JOSE» → «Jose», «DRA MARIA» → «Maria». */
const TITULOS = new Set(['sr', 'sra', 'srta', 'dr', 'dra', 'prof', 'profa']);

/**
 * «SERGIO SOARES RODRIGUES» → «Sergio». Só letras (o texto vai para o prompt); nome ilegível ou de 1 letra = null.
 * Pula inicial com ponto («A. MARIA» → «Maria») e título («SR. JOSE» → «Jose»); texto em NFC (acento decomposto não vira letra solta).
 */
export function primeiroNomeDoCadastro(nome: string | null | undefined): string | null {
  // A franquia põe «IA-» / «N-» na frente de quem nasceu pela IA (o mesmo `replace` de recuperacao-agenda e resgate-lista): sem tirar, o nome vira «Ia»
  // e o recurso morre para quem a própria Sofia marcou — e Iara, Iasmin e Iago passariam no «começa com».
  const texto = (nome ?? '').normalize('NFC').replace(/^\s*(IA|N)\s*-\s*/i, '');
  for (const palavra of texto.split(/\s+/)) {
    if (!palavra) continue;
    const comPonto = palavra.endsWith('.');
    const miolo = comPonto ? palavra.slice(0, -1) : palavra;
    const soLetras = /^\p{L}+$/u.test(miolo);
    if (soLetras && comPonto && miolo.length <= 2) continue; // «A.» / «MA.»: inicial, não nome
    if (soLetras && TITULOS.has(miolo.toLocaleLowerCase('pt-BR'))) continue; // «SR.» / «DR» / «DRA.»
    // separa em qualquer não-letra: «ANA-CLARA SOUZA» → «Ana» (quem diz «Ana» ou «Ana Clara» bate; «Anaclara» não bateria com ninguém)
    const limpo = (palavra.split(/[^\p{L}]+/u).find((t) => t.length > 0) ?? '').slice(0, 30);
    if (limpo.length < 2) return null;
    return limpo.charAt(0).toLocaleUpperCase('pt-BR') + limpo.slice(1).toLocaleLowerCase('pt-BR');
  }
  return null;
}

const semAcento = (t: string): string => t.normalize('NFC').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');

/**
 * O nome foi CONFERIDO? Alguma fala do PACIENTE nesta conversa (nunca o nome do perfil, o título do cartão nem fala da Sofia) tem uma palavra INTEIRA
 * igual ao primeiro nome do cadastro, sem acento e sem caixa («Ana» ≠ «Anabela»). É código, não o modelo, quem decide: só com isto o bloco do telefone
 * ganha dia, hora, fisioterapeuta e a marca que as travas de saída aceitam (lib/bloco-do-telefone.ts).
 */
export function nomeConferido(primeiroNome: string | null | undefined, falasDoPaciente: ReadonlyArray<string | null | undefined>): boolean {
  const alvo = semAcento(primeiroNome ?? '').trim();
  if (alvo.length < 2) return false;
  return falasDoPaciente.some((f) => semAcento(String(f ?? '')).split(/[^\p{L}]+/u).includes(alvo));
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
const cache = new Map<string, { em: number; valor: PacienteNaFranquia | null }>();
/** Falha (erro ou tempo estourado) NÃO entra no cache de acerto, mas ganha este: sem ele, franquia lenta faria cada mensagem esperar o teto de novo. */
const TTL_FALHA_MS = 3 * 60_000;
const falhas = new Map<string, number>();
/** Dois turnos seguidos do mesmo lead esperam a MESMA busca, em vez de repetir as chamadas à franquia. */
const emVoo = new Map<string, Promise<PacienteNaFranquia | null>>();
/** Cada termo é uma chamada à franquia; quem decide é o telefone, e os primeiros termos já são os nomes inteiros. */
const MAX_TERMOS = 5;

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
 * Caso Sérgio (Petrópolis, lead 5979131, 16/11/2026): o WhatsApp era da Natalia, o cartão «Lead 25 16/11/2026» e a consulta (17/11 11:30) estava no
 * nome do Sérgio. O cartão nem dizia que ele agendou, então `perguntarAFranquia` deu falso, a Sofia NÃO consultou nada e escreveu «olhei aqui e
 * não encontrei nenhuma consulta marcada em seu nome» — um «olhei» que nunca aconteceu (o passo do turno é «IA respondeu (sem tool call)»).
 * A busca por NOME (acima) não acharia mesmo: o nome do cartão e o do WhatsApp não são o do paciente. O índice local de telefones da franquia
 * (`franquia_telefones`) já sabia o cadastro 378192 desde 10/11.
 *
 * Só LÊ (nada é gravado nem carimbado no cartão): o telefone é de UM cadastro no índice (o mais antigo), e família divide WhatsApp. Por isso
 * o resultado vem com `peloTelefone: true` e o prompt pergunta «a consulta é em nome de quem?» em vez de afirmar. Telefone fora do índice,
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
    ficha?: (idClient: number) => Promise<(Pick<SpineClientDetail, 'schedules' | 'treatments'> & { name?: string | null }) | null>;
    agora?: () => Date;
    timeoutMs?: number;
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
  if (voando) return comTimeout(voando, deps.timeoutMs ?? TIMEOUT_FRANQUIA_MS).catch(() => null);
  // O acerto entra no cache de DENTRO da busca: se a franquia responder depois do teto, o resultado tardio não se perde (o próximo turno o usa).
  const guardar = (valor: PacienteNaFranquia | null): PacienteNaFranquia | null => {
    if (cache.size >= MAX_ENTRADAS) cache.clear();
    cache.set(k, { em: Date.now(), valor });
    return valor;
  };
  const busca = comTimeout((async (): Promise<PacienteNaFranquia | null> => {
    const resposta = await (deps.indice ?? consultarIndice)(unit.id, chave);
    const idClient = resposta.entradas.find((e) => e.origem === 'paciente' && e.id)?.id ?? null;
    // «não achei» só fica em cache com o índice FRESCO: índice ainda carregando (chave recém-ligada) ou vencido não prova que o telefone não é de paciente.
    if (!idClient) return resposta.fresco ? guardar(null) : null;
    let ficha: (Pick<SpineClientDetail, 'schedules' | 'treatments'> & { name?: string | null }) | null;
    if (deps.ficha) ficha = await deps.ficha(idClient);
    else {
      const r = await SpineService.getClient(unit, idClient);
      if (!r.ok) throw new FalhaDaFranquia(`getClient(${idClient}): ${r.error ?? 'falhou'}`);
      ficha = r.data?.client ?? null; // cadastro apagado/fundido na franquia: «não achei» vale e fica no cache, como na busca por nome
    }
    if (!ficha) return guardar(null);
    const agora = instanteNoFuso((deps.agora ?? (() => new Date()))(), fusoDaUnidade(unit));
    return guardar({ ...resumirPaciente(idClient, ficha.schedules, ficha.treatments, agora), peloTelefone: true, primeiroNome: primeiroNomeDoCadastro(ficha.name) });
  })(), deps.timeoutMs ?? TIMEOUT_FRANQUIA_MS)
    .catch((err) => {
      logger.warn({ err: String(err), unit: unit.slug, leadId }, 'paciente-na-franquia: busca pelo telefone falhou ou estourou o tempo — sem bloco');
      if (falhas.size >= MAX_ENTRADAS) falhas.clear();
      falhas.set(k, Date.now());
      return null;
    })
    .finally(() => emVoo.delete(k));
  emVoo.set(k, busca);
  return busca;
}
