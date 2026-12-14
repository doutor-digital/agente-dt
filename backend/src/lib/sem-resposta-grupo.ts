/**
 * ALERTA NO GRUPO DA RECEPÇÃO: paciente 15 minutos sem NENHUMA resposta (pedido do João, 09/12/2026: «eu queria que elas vessem! no grupos mesmo
 * de WhatsApp»). O `alerta-sem-resposta` (sem-resposta-worker.ts) manda o aviso ao Telegram DELE e abre uma tarefa no cartão; quem precisa agir, a equipe
 * da clínica, não o vê. Esta chave leva o aviso ao MESMO grupo de WhatsApp da recepção que já recebe o `aviso-clinica-agendamento`
 * (`AVISO_CLINICA_AGENDAMENTO_DESTINOS`, instância `AVISO_CLINICA_AGENDAMENTO_EVOLUTION_*`; mesmo envio do alerta «Sofia parou»).
 *
 * CHAVE `alerta-sem-resposta-grupo` (por unidade; env `ALERTA_SEM_RESPOSTA_GRUPO_SLUGS`, padrão DESLIGADA, com «só no papel»). INDEPENDENTE da
 * `alerta-sem-resposta`: nenhuma liga a outra, e esta não mexe no que aquela faz (Telegram + tarefa, 5 min).
 *
 * A DETECÇÃO NÃO É COPIADA: usa as mesmas funções do worker antigo — candidatas do banco, conversa oficial do Kommo (a que a Sofia lê), `esperaDoPaciente`
 * (qualquer saída depois da fala do paciente, de equipe, Sofia ou robô, encerra a espera), `soAgradecimento` e `deveAlertar` (parametrizada com 15 min; o padrão
 * de 5 min de quem já usa não muda). Mesmo horário de atendimento (`dentroDoHorario`: dias da agenda, 8h–20h, sem feriado), mesma folga de 60 min depois da espera (mensagem de até 75 min; a volta de uma
 * queda não vira rajada). «Pausar IA» NÃO exclui, como no alerta antigo: a pausa tira a Sofia, não põe ninguém para responder — paciente com a IA pausada e
 * sem uma palavra da equipe é justamente o que o grupo precisa ver; quando a equipe responde (qualquer saída) a espera acaba e nada sai.
 *
 * UM ALERTA POR ESPERA: a marca fica em `card_alert` (regra `sem_resposta_grupo`, com QUANDO saiu) e vale até alguém responder (ou 12 h — `REALERTA_MS`).
 * NÃO DUPLICA o alerta de «passagem calada» (`erro-passa-a-equipe-avisa-grupo`, PR #708): se esse já tocou o grupo por este cartão durante ESTA espera,
 * este não sai (a marca daquele é lida pelo prefixo que ele mesmo monta; sem aquela chave nunca há marca e nada muda). A leitura é de um lado só: se
 * a passagem calada acontecer DEPOIS dos 15 min (a IA reativada caindo), pode sair um segundo toque — é um paciente que segue sem resposta. O prefixo da marca
 * vem de `prefixoDaMarcaDoAviso` (exportada por aquele módulo e usada nos dois lados; um teste liga os dois).
 *
 * TETO POR UNIDADE (`TETO_POR_HORA`, 6): no máximo 6 alertas por hora e unidade. O que passa do teto NÃO se perde de cara: fica sem marca e é reavaliado a cada 5 min — sai
 * quando abrir vaga, enquanto o paciente seguir esperando e a mensagem tiver menos de ~75 min. QUANDO ABRE VAGA ELA VAI PARA A CANDIDATA DE ÚLTIMA FALA MAIS ANTIGA: as candidatas são
 * percorridas da mais antiga para a mais nova PELA ÚLTIMA FALA DO PACIENTE gravada no banco (o banco as entrega da mais nova para a mais antiga) — quem escreve de novo vai para o fim da fila — e quem já estava na fila do teto não
 * espera os 5 min do recuo quando há vaga livre, senão o paciente que acabou de chegar aos 15 min levaria a vaga de quem está na frente. O que ESPERA HÁ 30 MIN OU MAIS
 * (tempo total de espera, não tempo na fila) e segue sem vaga dispara o AVISO ÚNICO do teto (1 por hora e unidade, sem nome, sem número): «o limite foi atingido, há mais
 * pacientes sem resposta, abra a lista no Kommo». As vagas vêm da memória e, depois de um reinício, são refeitas pelas marcas gravadas na última hora. LIMITES: (1) a marca é UMA
 * linha por cartão em `card_alert`: quem foi alertado duas vezes na mesma hora (esperas diferentes do mesmo cartão) conta uma vez depois de um reinício — o teto pode
 * deixar passar poucos alertas a mais nessa janela; (2) se o banco não responde a essa leitura, a unidade NÃO manda nada naquela varredura e tenta de novo na seguinte
 * (nunca vira «teto vazio»); (3) o aviso único do teto não é gravado: depois de um reinício, no máximo mais um.
 * Em «só no papel» o mesmo teto vale e o que passaria dele fica registrado como o aviso do teto.
 *
 * PACIENTE EM TRATAMENTO NÃO GERA AVISO (pedido da Dra. Luana, Salto/Tatuí, 14/12/2026: «não quero que fique mandando quando o paciente já estiver em
 * tratamento»): na HORA da varredura, cartão em funil cujo nome contém «TRATAMENTO» (sem acento/caixa; o id muda de conta para conta) — menos a etapa
 * 143 (tratamento cancelado: volta a ser lead) — ou na etapa 142 (ganho) de QUALQUER funil não manda. NÃO grava marca (saiu do tratamento, volta a valer)
 * e relê o cartão só depois de 5 min. Falha ao ler o cartão ou os funis no Kommo = manda como antes (nunca cala por erro).
 * «Sem resposta há 64h51» é esperado: a janela de ~75 min vale para a ÚLTIMA fala do paciente; o tempo do texto conta da PRIMEIRA fala sem resposta.
 *
 * CONTEÚDO: primeiro nome, minutos de espera e link do cartão. NUNCA telefone nem a fala do paciente (o Telegram do João leva a última mensagem; o grupo não),
 * e nada que admita falha técnica (o teste confere a constante).
 *
 * Quem recusa/erra: envio recusado pela Evolution NÃO grava a marca nem gasta vaga (tenta na próxima varredura); sem resposta (pode ter saído) grava e não repete.
 * Nada aqui lança nem atrasa o worker antigo.
 */
import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { enviarPelaEvolutionComResultado, type ResultadoDoEnvio } from './alerta-whatsapp.js';
import { prefixoDaMarcaDoAviso } from './erro-passa-a-equipe-aviso.js';
import { registrarSimulacao, type Simulacao } from './so-no-papel.js';
import { marcadoEm, marcarAviso } from './aviso-dedupe.js';
import { configDaEvolution, destinoDoAvisoClinica, linkDoCartao, marcadorNoBanco, nomeDeGente, primeiroNome, type Marcador } from './aviso-clinica-agendamento.js';
import { dentroDoHorario, humanizarEspera } from './sla-alert-worker.js';
import { createKommoClient, createKommoClientSemFreio } from '../services/kommo.service.js';
import { mensagensOficiais, type MensagemOficial } from '../services/kommo-talks.service.js';
import {
  JANELA_MS,
  MENSAGENS_LIDAS,
  REALERTA_MS,
  SWEEP_MS,
  candidatasDoBanco,
  deveAlertar,
  esperaDoPaciente,
  mesmaEsperaJaAlertada,
  soAgradecimento,
  type CandidataSemResposta,
} from './sem-resposta-worker.js';

export const AUTOMACAO_SEM_RESPOSTA_GRUPO = 'alerta-sem-resposta-grupo';
/** Regra em `card_alert`: UMA linha por cartão, com QUANDO o alerta saiu (a «mesma espera» é «nenhuma saída depois dele»). */
export const REGRA_SEM_RESPOSTA_GRUPO = 'sem_resposta_grupo';
/** Quanto o paciente espera antes do alerta ao grupo (decisão do João, 09/12/2026). */
export const ESPERA_GRUPO_MS = 15 * 60_000;
/** No máximo isto de alertas por hora e unidade (justificativa e medição no cabeçalho do PR). */
export const TETO_POR_HORA = 6;
/** Quem segue esperando sem vaga há tanto tempo dispara o aviso único do teto (antes disso uma vaga ainda deve abrir e o alerta normal sai). */
export const AVISO_DO_TETO_APOS_MS = 30 * 60_000;
/** Cartão que o Kommo não deixou ler, ou que ficou sem vaga: só se tenta de novo depois disto (não relê o Kommo a cada minuto). */
export const RECUO_DA_LEITURA_MS = 5 * 60_000;
/** Evolution que recusou: a unidade espera isto antes de tentar de novo (não bate numa Evolution fora do ar uma vez por candidata por minuto). */
export const RECUO_DA_EVOLUTION_MS = 5 * 60_000;
const HORA_MS = 60 * 60_000;

/**
 * OS TEXTOS — o único lugar para trocar (o João aprova a redação). `{nome}`, `{espera}` («16 min», «12h45») e `{link}` são preenchidos por `textoDoAlerta`; a linha do `{link}` some
 * quando a unidade não tem cartão no Kommo. Sem telefone, sem fala do paciente, sem admitir falha técnica.
 */
export const MODELO_DO_ALERTA = '🔔 *Paciente aguardando resposta*\n{nome}\nSem resposta há {espera}.\nCartão: {link}';
/** O aviso único de quando o teto é atingido: sem nome, sem número de pacientes. `{teto}` = alertas por hora. */
export const MODELO_DO_AVISO_DO_TETO =
  '🔔 *Vários pacientes aguardando resposta*\nO limite de {teto} avisos por hora foi atingido e ainda há pacientes sem resposta. Abra a lista de conversas no Kommo e confira quem está esperando.';

export const SEM_NOME_NO_ALERTA = 'paciente (sem nome)';

export function textoDoAlerta(d: { nome: string | null | undefined; esperaMs: number; link: string | null }): string {
  const nome = primeiroNome(d.nome) ?? SEM_NOME_NO_ALERTA;
  const espera = humanizarEspera(d.esperaMs); // como o alerta antigo: «16 min», «1h05», «12h45»
  return MODELO_DO_ALERTA.split('\n')
    .filter((linha) => d.link || !linha.includes('{link}'))
    .join('\n')
    .replace('{nome}', () => nome)
    .replace('{espera}', () => espera)
    .replace('{link}', () => d.link ?? '');
}

export const textoDoAvisoDoTeto = (teto: number = TETO_POR_HORA): string => MODELO_DO_AVISO_DO_TETO.replace('{teto}', () => String(teto));

export function estadoDoAlertaSemRespostaGrupo(slug: string, raw: string | undefined = process.env.ALERTA_SEM_RESPOSTA_GRUPO_SLUGS): Estado {
  return estadoDaAutomacao(slug, AUTOMACAO_SEM_RESPOSTA_GRUPO, raw);
}

export interface DepsSemRespostaGrupo {
  agora: () => Date;
  dentroDoHorario: (unit: Unit, agora: Date) => boolean;
  candidatas: (unit: Unit, de: Date, ate: Date) => Promise<CandidataSemResposta[]>;
  /** A conversa oficial do Kommo. null = não consegui ler (aí não se alerta no escuro). */
  oficiais: (unit: Unit, leadId: number) => Promise<MensagemOficial[] | null>;
  /** Quando saiu o último alerta de grupo deste cartão (marca `card_alert`), ou null. */
  alertadoEm: (unit: Unit, leadId: number) => Promise<Date | null>;
  marcarAlertado: (unit: Unit, leadId: number, quando: Date) => Promise<void>;
  /** Quando saíram os alertas de grupo da unidade na última hora (refaz as vagas do teto depois de um reinício). null = não consegui ler (aí a unidade não manda e tenta de novo). */
  alertasDaHora: (unit: Unit, agora: Date) => Promise<Date[] | null>;
  /** O alerta de passagem calada (#708) já tocou o grupo por este cartão desde `desde`? Erro na leitura = não (melhor um aviso a mais). */
  passagemCaladaJaAvisou: (unit: Unit, leadId: number, desde: Date, agora: Date) => Promise<boolean>;
  /** O cartão está AGORA em tratamento (`cartaoEmTratamento`)? Erro na leitura = não (manda como antes). */
  emTratamento: (unit: Unit, leadId: number) => Promise<boolean>;
  enviar: (a: { url: string; header: string; valor: string; numero: string; texto: string }) => Promise<ResultadoDoEnvio>;
  simular: (unit: Pick<Unit, 'id' | 'slug'>, automacao: string, s: Simulacao) => void;
  env: Partial<NodeJS.ProcessEnv>;
}

/** O mínimo do Prisma que a leitura das vagas usa (separado para o teste exercitar a consulta de verdade com um dublê). */
export interface LeitorDeAlertasDaHora {
  cardAlert: { findMany: (args: { where: Record<string, unknown>; select: { createdAt: true }; take: number }) => Promise<Array<{ createdAt: Date }>> };
}

/** As marcas `sem_resposta_grupo` da unidade na última hora, ou null se o banco não respondeu (NUNCA [] no erro: [] diria «teto vazio»). */
export async function alertasDaHoraNoBanco(unit: Pick<Unit, 'id'>, agora: Date, banco: LeitorDeAlertasDaHora = prisma as unknown as LeitorDeAlertasDaHora): Promise<Date[] | null> {
  try {
    const l = await banco.cardAlert.findMany({
      where: { unitId: unit.id, ruleKey: REGRA_SEM_RESPOSTA_GRUPO, createdAt: { gte: new Date(agora.getTime() - HORA_MS) } },
      select: { createdAt: true },
      take: 100,
    });
    return l.map((x) => x.createdAt);
  } catch {
    return null;
  }
}

/**
 * O alerta de passagem calada (#708) já tocou o grupo por este cartão desde o começo da espera? O prefixo é o MESMO que aquele módulo grava
 * (`prefixoDaMarcaDoAviso`). Erro na leitura = não (melhor um aviso a mais do que o paciente sem ninguém saber).
 */
export async function passagemCaladaJaAvisouNoBanco(
  unit: Pick<Unit, 'id'>,
  leadId: number,
  desde: Date,
  agora: Date,
  marcador: Pick<Marcador, 'houveRecente'> = marcadorNoBanco,
): Promise<boolean> {
  try {
    // a janela vai do começo da espera (+1 min de folga) até agora: a marca daquele alerta nasce depois da fala do paciente
    const janelaMs = Math.max(agora.getTime() - desde.getTime(), 0) + 60_000;
    return await marcador.houveRecente(unit.id, String(leadId), prefixoDaMarcaDoAviso(unit.id, leadId), janelaMs);
  } catch {
    return false;
  }
}

const GANHO = 142;
const PERDIDO = 143;
const semAcentoMaiusculo = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

/** PURA: funil cujo nome contém «TRATAMENTO» (menos a etapa 143, tratamento cancelado) ou etapa 142 (ganho) de qualquer funil. */
export function cartaoEmTratamento(
  lead: { pipeline_id?: number | null; status_id?: number | null },
  funis: ReadonlyArray<{ id: number; name: string }>,
): boolean {
  if (lead.status_id === GANHO) return true;
  if (lead.status_id === PERDIDO || lead.pipeline_id == null) return false;
  const funil = funis.find((f) => f.id === lead.pipeline_id);
  return !!funil && semAcentoMaiusculo(funil.name).includes('TRATAMENTO');
}

/** O mínimo do cliente do Kommo que a leitura usa (separado para o teste exercitar a leitura de verdade com um dublê). */
export interface LeitorDoCartao {
  getLead: (leadId: number) => Promise<{ pipeline_id?: number | null; status_id?: number | null }>;
  listPipelines: () => Promise<Array<{ id: number; name: string }>>;
}
const funisDaUnidade = new Map<string, { em: number; funis: Array<{ id: number; name: string }> }>();
const FUNIS_VALEM_MS = 10 * 60_000;

/** Lê o cartão e os funis (cache de 10 min por unidade). Qualquer erro = false: na dúvida o aviso sai como antes. */
export async function emTratamentoNoKommo(unit: Pick<Unit, 'id' | 'slug'>, leadId: number, kommo: LeitorDoCartao, agora = Date.now()): Promise<boolean> {
  try {
    const lead = await kommo.getLead(leadId);
    if (lead.status_id === GANHO) return true;
    let c = funisDaUnidade.get(unit.id);
    if (!c || agora - c.em >= FUNIS_VALEM_MS) {
      c = { em: agora, funis: await kommo.listPipelines() };
      funisDaUnidade.set(unit.id, c);
    }
    return cartaoEmTratamento(lead, c.funis);
  } catch (err) {
    logger.warn({ unit: unit.slug, leadId, err: (err as Error)?.message }, `${AUTOMACAO_SEM_RESPOSTA_GRUPO}: não li o cartão/funis no Kommo — sigo como antes (manda)`);
    return false;
  }
}

export const DEPS_SEM_RESPOSTA_GRUPO_PADRAO: DepsSemRespostaGrupo = {
  agora: () => new Date(),
  dentroDoHorario: (unit, agora) => dentroDoHorario(unit, agora),
  candidatas: candidatasDoBanco,
  oficiais: (unit, leadId) => mensagensOficiais(createKommoClient(unit), leadId, MENSAGENS_LIDAS).catch(() => null),
  alertadoEm: (unit, leadId) => marcadoEm(unit.id, leadId, REGRA_SEM_RESPOSTA_GRUPO),
  marcarAlertado: (unit, leadId, quando) => marcarAviso(unit.id, leadId, REGRA_SEM_RESPOSTA_GRUPO, quando),
  alertasDaHora: (unit, agora) => alertasDaHoraNoBanco(unit, agora),
  passagemCaladaJaAvisou: (unit, leadId, desde, agora) => passagemCaladaJaAvisouNoBanco(unit, leadId, desde, agora),
  // sem freio: um 429/403 aqui não pode segurar o Kommo da rede inteira (mesmo motivo das leituras listTalks acima)
  emTratamento: (unit, leadId) => emTratamentoNoKommo(unit, leadId, createKommoClientSemFreio(unit)),
  enviar: (a) => enviarPelaEvolutionComResultado(a),
  simular: registrarSimulacao,
  env: process.env,
};

// ── memória do processo ─────────────────────────────────────────────────────────────────────────────

/** Leads já conferidos e respondidos, pela última mensagem do paciente que vimos: não relê o Kommo a cada minuto. */
const conferidas = new Map<string, number>();
const CONFERIDA_VALE_MS = ESPERA_GRUPO_MS + JANELA_MS + 5 * 60_000;
/**
 * Quando saiu (ou, em «só no papel», TERIA saído) o alerta de cada cartão, na MEMÓRIA — além da marca do banco. «Só no papel» não grava no banco; e no ligado,
 * `marcarAviso` engole o erro de gravação: sem isto a próxima fala do paciente na mesma espera geraria um segundo alerta. Reinício esquece (no máximo um a mais).
 */
const alertadoNaMemoria = new Map<string, Date>();
/** unidade (ou `papel|unidade`) → instantes dos alertas da última hora (o teto). */
const vagasUsadas = new Map<string, number[]>();
/** unidade (ou `papel|unidade`) → quando saiu o último aviso do teto. */
const avisoDoTetoEm = new Map<string, number>();
/** cartão → até quando não reler o Kommo (a leitura falhou). */
const lerDepoisDe = new Map<string, number>();
/** cartão → até quando não reler o Kommo por estar na fila do teto. Vale só enquanto NÃO há vaga livre: abriu vaga, quem está na fila vai primeiro (o mais antigo antes). */
const naFilaDoTeto = new Map<string, number>();
/** unidade → até quando não tentar enviar (a Evolution recusou). */
const recuoDaUnidade = new Map<string, number>();
const jaDisseNoLog = new Set<string>();

function dizerUmaVez(unit: string, motivo: string, msg: string): void {
  const k = `${unit}|${motivo}`;
  if (jaDisseNoLog.has(k)) return;
  jaDisseNoLog.add(k);
  logger.warn({ unit }, msg);
}

function aparar<T>(m: Map<string, T>, vale: (v: T) => boolean): void {
  if (m.size > 20_000) for (const [k, v] of m) if (!vale(v)) m.delete(k);
}

/** Esquece a memória do LIMITE (vagas da hora, aviso único, fila do teto, recuo da Evolution): ao parar o worker nada dela sobra para uma nova partida (no ligado as vagas são refeitas pelas marcas do banco). */
function esquecerOLimite(): void {
  vagasUsadas.clear();
  avisoDoTetoEm.clear();
  naFilaDoTeto.clear();
  recuoDaUnidade.clear();
}

/** Só para teste. */
export function _esquecerSemRespostaGrupo(): void {
  conferidas.clear();
  alertadoNaMemoria.clear();
  lerDepoisDe.clear();
  jaDisseNoLog.clear();
  funisDaUnidade.clear();
  esquecerOLimite();
}

/** Reserva uma vaga do teto da unidade; false = teto atingido. A reserva é síncrona. */
function pegarVaga(chave: string, agora: number): boolean {
  const usadas = (vagasUsadas.get(chave) ?? []).filter((t) => agora - t < HORA_MS);
  if (usadas.length >= TETO_POR_HORA) {
    vagasUsadas.set(chave, usadas);
    return false;
  }
  usadas.push(agora);
  vagasUsadas.set(chave, usadas);
  return true;
}
function haVagaLivre(chave: string, agora: number): boolean {
  return (vagasUsadas.get(chave) ?? []).filter((t) => agora - t < HORA_MS).length < TETO_POR_HORA;
}
function devolverVaga(chave: string, agora: number): void {
  const usadas = vagasUsadas.get(chave) ?? [];
  const i = usadas.lastIndexOf(agora);
  if (i >= 0) usadas.splice(i, 1);
}

export interface ResumoSemRespostaGrupo {
  candidatas: number;
  enviados: number;
  simulados: number;
  /** passaram do teto nesta varredura (ficam para as próximas) */
  noTeto: number;
  /** já cobertos pelo alerta de passagem calada */
  cobertosPelaPassagem: number;
  /** cartão em tratamento (funil TRATAMENTO ou ganho): não avisa, sem marca */
  emTratamento: number;
  avisosDoTeto: number;
  respondidas: number;
  /** a leitura das marcas da última hora falhou: a unidade não mandou nada nesta varredura (tenta de novo na seguinte) */
  tetoDesconhecido: boolean;
}

/** Uma varredura numa unidade. Nunca lança por causa de um cartão. */
export async function verificarUnidadeSemRespostaNoGrupo(
  unit: Unit,
  estado: Estado,
  deps: DepsSemRespostaGrupo = DEPS_SEM_RESPOSTA_GRUPO_PADRAO,
): Promise<ResumoSemRespostaGrupo> {
  const resumo: ResumoSemRespostaGrupo = { candidatas: 0, enviados: 0, simulados: 0, noTeto: 0, cobertosPelaPassagem: 0, emTratamento: 0, avisosDoTeto: 0, respondidas: 0, tetoDesconhecido: false };
  if (estado === 'desligado') return resumo;
  const agora0 = deps.agora();
  if (!deps.dentroDoHorario(unit, agora0)) return resumo;
  if (estado === 'ligado' && agora0.getTime() < (recuoDaUnidade.get(unit.id) ?? 0)) return resumo;

  const destino = destinoDoAvisoClinica(unit.slug, deps.env.AVISO_CLINICA_AGENDAMENTO_DESTINOS);
  const cfg = configDaEvolution(deps.env);
  if (estado === 'ligado') {
    // Sem para onde mandar não se lê o Kommo à toa.
    if (!destino) {
      dizerUmaVez(unit.slug, 'destino', `${AUTOMACAO_SEM_RESPOSTA_GRUPO}: ligado, mas a unidade não tem destino em AVISO_CLINICA_AGENDAMENTO_DESTINOS — não mando`);
      return resumo;
    }
    if (!cfg) {
      dizerUmaVez(unit.slug, 'config', `${AUTOMACAO_SEM_RESPOSTA_GRUPO}: sem AVISO_CLINICA_AGENDAMENTO_EVOLUTION_URL/HEADER/VALUE — não mando`);
      return resumo;
    }
  }

  // «Só no papel» roda mesmo sem destino/instância (para mostrar o que sairia), mas a simulação diz que, ligado, NÃO sairia — como o #708.
  const semDestino = !destino ? 'SEM destino configurado (AVISO_CLINICA_AGENDAMENTO_DESTINOS): ligado, não sairia' : !cfg ? 'SEM instância configurada (AVISO_CLINICA_AGENDAMENTO_EVOLUTION_URL): ligado, não sairia' : null;
  const prefixo = estado === 'seco' ? 'papel|' : '';
  const chaveDoTeto = `${prefixo}${unit.id}`;
  const de = new Date(agora0.getTime() - ESPERA_GRUPO_MS - JANELA_MS);
  const ate = new Date(agora0.getTime() - ESPERA_GRUPO_MS);
  const doBanco = await deps.candidatas(unit, de, ate);
  resumo.candidatas = doBanco.length;
  // Quando abre vaga do teto ela vai para a de ÚLTIMA FALA mais antiga (a gravada no banco; quem escreve de novo vai para o fim): da mais antiga para a mais nova (o banco as entrega ao contrário, e o worker antigo depende disso).
  const candidatas = [...doBanco].sort((a, b) => a.ultimaDoPacienteEm.getTime() - b.ultimaDoPacienteEm.getTime());
  // Depois de um reinício a memória do teto está vazia: refaz as vagas pelas marcas gravadas na última hora.
  if (estado === 'ligado' && candidatas.length > 0 && !vagasUsadas.has(chaveDoTeto)) {
    const marcas = await deps.alertasDaHora(unit, agora0);
    if (!marcas) {
      // Não sei quantos alertas já saíram: não mando (um teto «vazio» por engano liberaria a rajada) e releio na próxima varredura.
      resumo.tetoDesconhecido = true;
      dizerUmaVez(unit.slug, 'teto', `${AUTOMACAO_SEM_RESPOSTA_GRUPO}: não consegui ler os alertas da última hora no banco — não mando até conseguir (tento de novo a cada varredura)`);
      return resumo;
    }
    vagasUsadas.set(chaveDoTeto, marcas.map((d) => d.getTime()));
  }

  for (const c of candidatas) {
    const agora = deps.agora(); // por cartão: a varredura de uma unidade cheia passa de 1 min e o «há N min» do texto tem de ser o de agora
    const chaveConferida = `${prefixo}${unit.id}:${c.leadId}:${c.ultimaDoPacienteEm.getTime()}`; // «só no papel» não gasta a conferência do ligado
    const visto = conferidas.get(chaveConferida);
    if (visto !== undefined && agora.getTime() - visto < CONFERIDA_VALE_MS) continue;
    if (agora.getTime() < (lerDepoisDe.get(chaveConferida) ?? 0)) continue;
    // Na fila do teto só se relê a cada 5 min, A NÃO SER que haja vaga livre: aí quem espera há mais tempo (este laço vai da mais antiga) é o primeiro a pegá-la.
    if (agora.getTime() < (naFilaDoTeto.get(chaveConferida) ?? 0) && !haVagaLivre(chaveDoTeto, agora.getTime())) continue;
    const conferida = () => {
      naFilaDoTeto.delete(chaveConferida);
      conferidas.set(chaveConferida, agora.getTime());
      aparar(conferidas, (t) => agora.getTime() - t < CONFERIDA_VALE_MS);
    };
    let vaga: string | null = null;
    try {
      const msgs = await deps.oficiais(unit, c.leadId);
      if (!msgs) {
        // sem a conversa oficial não se afirma «ninguém respondeu»; e não se bate no Kommo a cada minuto por ela (403 de unidade inteira)
        lerDepoisDe.set(chaveConferida, agora.getTime() + RECUO_DA_LEITURA_MS);
        aparar(lerDepoisDe, (t) => t > agora.getTime());
        continue;
      }
      const espera = esperaDoPaciente(msgs);
      if (!espera || soAgradecimento(espera.textos)) {
        resumo.respondidas++;
        conferida();
        continue;
      }
      if (!deveAlertar(espera, agora, ESPERA_GRUPO_MS)) continue;
      const chaveDoLead = `${prefixo}${unit.id}:${c.leadId}`;
      const esperaMs = agora.getTime() - espera.desde.getTime();

      // Uma vez por espera: no ligado a marca do banco; no papel, a da memória.
      const daMemoria = alertadoNaMemoria.get(chaveDoLead) ?? null;
      const doBancoMarca = estado === 'seco' ? null : await deps.alertadoEm(unit, c.leadId);
      const antes = daMemoria && doBancoMarca ? (daMemoria > doBancoMarca ? daMemoria : doBancoMarca) : (daMemoria ?? doBancoMarca);
      if (mesmaEsperaJaAlertada(msgs, antes, agora)) {
        conferida();
        continue;
      }
      // O alerta de passagem calada (#708) já tocou o grupo por esta espera: um só.
      if (await deps.passagemCaladaJaAvisou(unit, c.leadId, espera.desde, agora)) {
        resumo.cobertosPelaPassagem++;
        conferida();
        continue;
      }

      // Paciente em tratamento (Dra. Luana, 14/12): não avisa e NÃO marca — se sair do tratamento volta a valer; relê só depois de 5 min.
      if (await deps.emTratamento(unit, c.leadId)) {
        resumo.emTratamento++;
        logger.info({ unit: unit.slug, leadId: c.leadId, estado }, `${AUTOMACAO_SEM_RESPOSTA_GRUPO}: não avisa — paciente em tratamento (funil TRATAMENTO ou ganho)`);
        lerDepoisDe.set(chaveConferida, agora.getTime() + RECUO_DA_LEITURA_MS);
        aparar(lerDepoisDe, (t) => t > agora.getTime());
        continue;
      }

      // O teto por unidade. Sem vaga: NÃO marca, NÃO dá por conferida — reavalia daqui a 5 min e sai quando abrir vaga.
      if (!pegarVaga(chaveDoTeto, agora.getTime())) {
        resumo.noTeto++;
        naFilaDoTeto.set(chaveConferida, agora.getTime() + RECUO_DA_LEITURA_MS);
        aparar(naFilaDoTeto, (t) => t > agora.getTime());
        // Só quem já espera há muito sem vaga dispara o aviso único (antes disso uma vaga deve abrir e o alerta normal sai).
        const ultimoAviso = avisoDoTetoEm.get(chaveDoTeto);
        if (esperaMs >= AVISO_DO_TETO_APOS_MS && (ultimoAviso === undefined || agora.getTime() - ultimoAviso >= HORA_MS)) {
          avisoDoTetoEm.set(chaveDoTeto, agora.getTime());
          aparar(avisoDoTetoEm, (t) => agora.getTime() - t < HORA_MS);
          if (estado === 'seco') {
            resumo.avisosDoTeto++; // «só no papel»: conta o que TERIA saído (nada é enviado)
            deps.simular(unit, AUTOMACAO_SEM_RESPOSTA_GRUPO, {
              leadId: c.leadId,
              acao: 'mandaria',
              alvo: 'aviso do teto por hora',
              valor: textoDoAvisoDoTeto(),
              motivo: `o teto de ${TETO_POR_HORA} alertas por hora foi atingido e há paciente esperando há ${humanizarEspera(esperaMs)} sem vaga${semDestino ? ` — ${semDestino}` : ''}`,
            });
          } else {
            // Envio que LANÇA vale como recusado (como no alerta normal): para a varredura e tenta de novo depois do recuo. `incerto` (pode ter saído) vale como enviado: não repete na hora.
            const r = await deps.enviar({ ...cfg!, numero: destino!, texto: textoDoAvisoDoTeto() }).catch(() => 'recusado' as ResultadoDoEnvio);
            logger.warn({ unit: unit.slug, resultado: r }, `${AUTOMACAO_SEM_RESPOSTA_GRUPO}: teto de ${TETO_POR_HORA} alertas por hora atingido — aviso único ao grupo`);
            if (r === 'recusado') {
              // não saiu: tenta de novo depois do recuo — e a varredura da unidade PARA aqui, como no alerta normal (as outras candidatas também estão sem vaga)
              avisoDoTetoEm.delete(chaveDoTeto);
              recuoDaUnidade.set(unit.id, agora.getTime() + RECUO_DA_EVOLUTION_MS);
              break;
            }
            resumo.avisosDoTeto++; // só o que saiu (ok ou incerto), não o recusado
          }
        }
        continue;
      }
      vaga = chaveDoTeto;

      const texto = textoDoAlerta({ nome: nomeDeGente(c.contactName), esperaMs, link: linkDoCartao(unit, c.leadId) });

      if (estado === 'seco') {
        deps.simular(unit, AUTOMACAO_SEM_RESPOSTA_GRUPO, {
          leadId: c.leadId,
          acao: 'mandaria',
          alvo: 'alerta ao grupo da recepção',
          valor: texto,
          motivo: `paciente sem nenhuma resposta além do limite de espera, em horário de atendimento — avisaria o grupo da recepção${semDestino ? ` (${semDestino})` : ''}`,
        });
        alertadoNaMemoria.set(chaveDoLead, agora);
        aparar(alertadoNaMemoria, (t) => agora.getTime() - t.getTime() < REALERTA_MS);
        resumo.simulados++;
        vaga = null;
        conferida();
        continue;
      }

      // O envio de verdade nunca lança (devolve 'recusado'/'incerto'); se alguém trocar por outro que lança, vale como recusado: sem marca, sem gastar vaga, e a unidade para.
      const r = await deps.enviar({ ...cfg!, numero: destino!, texto }).catch(() => 'recusado' as ResultadoDoEnvio);
      if (r === 'recusado') {
        // não saiu: devolve a vaga, sem marca; e a unidade para por 5 min (a Evolution fora do ar não leva uma rajada de tentativas por minuto)
        devolverVaga(chaveDoTeto, agora.getTime());
        vaga = null;
        recuoDaUnidade.set(unit.id, agora.getTime() + RECUO_DA_EVOLUTION_MS);
        logger.warn({ unit: unit.slug, leadId: c.leadId }, `${AUTOMACAO_SEM_RESPOSTA_GRUPO}: a Evolution recusou o alerta — a unidade espera 5 min e tenta de novo`);
        break;
      }
      vaga = null;
      // `ok` e `incerto` (pode ter saído) gravam a marca: não repete. A memória vem ANTES: `marcarAviso` engole o erro do banco, e sem ela a próxima fala do paciente nesta espera geraria outro alerta.
      alertadoNaMemoria.set(chaveDoLead, agora);
      aparar(alertadoNaMemoria, (t) => agora.getTime() - t.getTime() < REALERTA_MS);
      await deps.marcarAlertado(unit, c.leadId, agora);
      resumo.enviados++;
      conferida();
      logger.info({ unit: unit.slug, leadId: c.leadId, esperaMin: Math.floor(esperaMs / 60_000), resultado: r }, `${AUTOMACAO_SEM_RESPOSTA_GRUPO}: alerta enviado ao grupo da recepção`);
    } catch (err) {
      if (vaga) devolverVaga(chaveDoTeto, agora.getTime());
      logger.warn({ err: String(err), unit: unit.slug, leadId: c.leadId }, `${AUTOMACAO_SEM_RESPOSTA_GRUPO}: falha ao conferir o cartão — segue`);
    }
  }
  return resumo;
}

let timer: NodeJS.Timeout | null = null;
let rodando = false;

async function varrer(): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    const unidades = await prisma.unit.findMany();
    for (const unit of unidades) {
      const estado = estadoDoAlertaSemRespostaGrupo(unit.slug);
      if (estado === 'desligado' || !unit.kommoSubdomain || !unit.kommoAccessToken) continue;
      const r = await verificarUnidadeSemRespostaNoGrupo(unit, estado).catch((err) => {
        logger.warn({ err: String(err), unit: unit.slug }, `${AUTOMACAO_SEM_RESPOSTA_GRUPO}: unidade falhou`);
        return null;
      });
      if (r && (r.enviados || r.simulados || r.noTeto || r.cobertosPelaPassagem || r.tetoDesconhecido)) logger.info({ unit: unit.slug, estado, ...r }, `${AUTOMACAO_SEM_RESPOSTA_GRUPO}: varredura`);
    }
  } catch (err) {
    logger.warn({ err: String(err) }, `${AUTOMACAO_SEM_RESPOSTA_GRUPO}: varredura falhou`);
  } finally {
    rodando = false;
  }
}

export function startSemRespostaGrupoWorker(): void {
  if (timer) return;
  timer = setInterval(() => void varrer(), SWEEP_MS);
  logger.info('sem-resposta-grupo: worker iniciado (chave alerta-sem-resposta-grupo por unidade; WhatsApp do grupo da recepção)');
}

export function stopSemRespostaGrupoWorker(): void {
  if (timer) clearInterval(timer);
  timer = null;
  esquecerOLimite();
}
