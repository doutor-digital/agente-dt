/**
 * De onde sai cada grupo da lista de resgate (01/12/2026). Só LÊ: Kommo e franquia. Nada é escrito em cartão, paciente ou etapa.
 *
 *  Kommo (o cartão traz o id e o telefone do contato — identidade exata):
 *   - lead-perdido       cartão CRIADO nos últimos 7 dias (e há mais de 24 h: a Sofia ainda está na conversa de quem chegou hoje) que está em PERDIDO
 *   - lead-semana        cartão criado nos últimos 7 dias (há mais de 24 h), ABERTO em entrada/qualificação/espera, sem consulta no cartão
 *   - nao-compareceu     cartão em NÃO COMPARECEU com «◷ Data da Consulta» nos últimos N dias (padrão 90)
 *   - avaliou-nao-fechou cartão em COMPARECEU ou EM NEGOCIAÇÃO com consulta nos últimos N dias, sem «✓ Fechou tratamento» nem «⚕ Tratamento fechado»
 *     (a mesma regra que o João já usou nas listas da 3C: «agendou e não fechou»)
 *   - confirmar          cartão em AGENDADO com «◷ Data da Consulta» de hoje até hoje + `confDias` (só a PRÉ-seleção: quem decide a data e a hora é a franquia)
 *  Franquia:
 *   - CONF e FALTOU (a decisão é da AGENDA da franquia, lida pelo `idClient` EXATO do cartão — o «⚙ idClient (franquia)» do cartão ou o vínculo que a Sofia gravou ao marcar; nunca por nome):
 *     a pessoa do cartão vai com a agenda dela e quem decide `ag`, `df`, «a próxima consulta futura», «remarcou» e «compareceu» é `montarLista`. Sem `idClient`, sem franquia ou
 *     com o cadastro de OUTRO telefone, a pessoa fica de fora (regra 6: sem `ag` válido não é CONF nem FALTOU).
 *   - fechou-nao-iniciou tratamento com status «não iniciado», criado entre 3 e N dias atrás. Identidade: o `idClient` da franquia (`crm:<id>`); o telefone
 *     vem do cadastro desse id (`GET /clients/{id}`), nunca de busca por nome.
 *
 *  FICA FORA (a decisão é do cartão do Kommo, a mesma da lista de recuperação): etiqueta de não contatar/currículo/fora do escopo, «✓ Opt-out WhatsApp»,
 *  motivo de perda encerrado (os dois campos ⊘ e o motivo nativo), ◷ Retomar em (hoje ou futuro) e consulta futura no cartão. Quem vem da franquia
 *  só entra com telefone válido no cadastro e se NENHUM cartão do Kommo que esse telefone achar a tirar (as MESMAS regras); quem não tem cartão nenhum não tem marca de «não quer contato» em lugar nenhum e entra. Na dúvida (telefone ausente ou inválido, Kommo fora) fica de fora.
 *
 *  NÃO ENTRA, e é contado à parte: avaliação/exame desmarcado ou faltoso que só existe na AGENDA da franquia. A agenda traz o nome do paciente e não o
 *  `idClient`; casar por nome com um cadastro (ou com um cartão) é palpite que vira dado permanente. Quem confere o seco vê o tamanho do que ficou de fora.
 */
import type { KommoClient, KommoLead } from '../services/kommo.service.js';
import { caixinhaMarcada } from '../services/kommo.service.js';
import { SPINE_STATUS, somarDias, type SpineSchedule, type SpineTreatment } from '../services/spine.service.js';
import { dataLocalISO } from './feriados.js';
import { CAMPOS_SYNC, normalizar } from './franquia-sync.js';
import { ETAPA, type Funil } from './franquia-move.js';
import type { Funis } from './franquia-sync-worker.js';
import { epochDoValor, valorDoCampo } from './ponte-fila.js';
import { contatoPrincipal, cartaoMostraConsulta, pessoaDoCartao, porQueNaoTocar, type MotivosNativos } from './rotina-nucleo.js';
import { CONF_DIAS_PADRAO, ORIGENS, chaveDaJanela, chaveDoTelefone, decidirDaFranquia, relogioDaUnidade, temHorarioFuturoMarcado, telefoneDaLista, variantesDoTelefone, type AgendamentoDaPessoa, type Candidato, type Origem } from './resgate-lista.js';

const DIA_S = 86_400;
const ID_PERDIDO = 143;
/** Páginas de 250 cartões lidas por etapa (mais recentes primeiro): o resgate não varre a conta inteira. */
const PAGINAS_POR_ETAPA = 3;
const PAGINAS_DA_SEMANA = 4;
/** Tratamentos «não iniciado» conferidos por unidade (uma chamada de cadastro e uma de telefone cada). */
const TRATAMENTOS_CONFERIDOS = 60;
const PAUSA_MS = 250;
/** O ritmo próprio da rotina no Kommo: no máximo ~2 chamadas por segundo (o limitador do processo, compartilhado com a Sofia, deixa 5,5/s: a rotina não pode ocupar tudo). */
export const RITMO_KOMMO_MS = 500;
/** Pessoas conferidas (outros cartões) por vez, e quantas conferências no máximo por lista, como múltiplo do teto: o corte do teto vem DEPOIS das exclusões, com este freio. */
const LOTE_DE_CONFERENCIA = 20;
const CONFERENCIAS_POR_VAGA = 2;

export type KommoDaLista = Pick<KommoClient, 'listLeadsNaJanela' | 'listLeadsPorEtapa' | 'listLossReasons' | 'contatosBasicos' | 'listLeadsPorTelefone' | 'leadsDoContato' | 'listLeadsPorIds'>;

export interface ClienteDaFranquia {
  whatsapp: string | null;
  agendamentos?: ReadonlyArray<{
    idStatus: number | null;
    dateAttendanceUtc: string | null;
    idSchedule?: number | null;
    categoryName?: string | null;
    /** dia e hora NO FUSO DA UNIDADE (a franquia já devolve assim): viram o `ag` */
    dayLocal?: string | null;
    timeLocal?: string | null;
  }>;
  tratamentos?: ReadonlyArray<{ idTreatment: number | null; statusName: string | null }>;
}

export interface FranquiaDaLista {
  tratamentos(): Promise<{ ok: boolean; erro?: string; truncada?: boolean; tratamentos: SpineTreatment[] }>;
  /** o cadastro do `idClient`: WhatsApp, agenda e tratamentos dele (a mesma resposta traz tudo); `null` = a franquia não conhece esse id; erro da API lança */
  cliente(idClient: number): Promise<ClienteDaFranquia | null>;
  agenda(de: string, ate: string): Promise<{ ok: boolean; truncada?: boolean; agendamentos: SpineSchedule[] }>;
}

export interface EntradaDaColeta {
  agora: Date;
  tz: string;
  /** janela dos fatos antigos (consulta, fechamento), em dias */
  dias: number;
  /** teto da lista: a coleta lê um pouco além disto (a lista corta depois, depois de tirar repetidos) */
  maximo: number;
  funis: Funis | null;
  kommo: KommoDaLista;
  /** sem franquia na unidade = só o Kommo */
  franquia: FranquiaDaLista | null;
  /** o CONF olha de hoje até hoje + isto (dias); sem ele, `CONF_DIAS_PADRAO` */
  confDias?: number;
  /** o `idClient` da franquia que o cartão JÁ SABE (campo «⚙ idClient» ou vínculo da Sofia); null = não sabe. Sem este resolvedor, CONF e FALTOU não saem. */
  idClientDoCartao?: (lead: KommoLead) => Promise<IdClientDoCartao>;
  /** CONF e FALTOU gastam vaga? (padrão sim) Falso quando não vão ao RH (unidade ligada sem a trava): lidos só para os bloqueios, sem tomar o lugar de quem vai gravado */
  confFaltouContaVaga?: boolean;
  /** o teto do CONF (vagas à parte do resgate); sem ele, o mesmo de `maximo` */
  maximoConf?: number;
  /** o fuso da unidade (o do `ag` e do «já passou»); sem ele, `tz` */
  tzDaUnidade?: string;
  /**
   * `chaveDaJanela` de quem já esteve na lista desta unidade na janela. Quem está aqui NÃO gasta vaga nem leitura (Kommo, franquia): a coleta corta o resgate no teto ANTES de a lista
   * ser montada, e sem isto as vagas iam para quem o filtro da lista tira depois, deixando a gente nova de fora. CONF e FALTOU só são conhecidos depois de lida a agenda (a chave leva a consulta).
   */
  jaListados?: ReadonlySet<string>;
  /** quanto esperar uma leitura de cadastro na franquia (padrão 20 s) e quanto tempo a unidade pode gastar lendo agendas (padrão 10 min): passou, o disjuntor abre */
  timeoutFranquiaMs?: number;
  orcamentoFranquiaMs?: number;
  pausaMs?: number;
  /** intervalo mínimo entre duas chamadas da rotina ao Kommo; sem ele vale `pausaMs` (0 no teste desliga) e, sem os dois, `RITMO_KOMMO_MS` */
  ritmoMs?: number;
  /**
   * Aceita a lista SEM o grupo da franquia quando a FRANQUIA está fora do ar (lista de tratamentos incompleta, cadastros sem conferir). Falso (o padrão): isso derruba a
   * rodada, que tenta de novo daqui a pouco — o grupo de maior prioridade não pode sumir do dia sem ninguém ver. O worker liga depois de 2 falhas DA FRANQUIA.
   */
  toleraFranquia?: boolean;
  /**
   * O mesmo para o KOMMO (sem funil, motivos de perda ilegíveis, outros cartões sem conferir, busca por telefone falhando). Separado de propósito: a franquia cair não
   * pode fazer o Kommo passar a ser tolerado. O worker liga depois de 2 falhas DO KOMMO.
   */
  toleraKommo?: boolean;
}

export interface Coleta {
  candidatos: Candidato[];
  /** quem ficou de fora e por quê (só contagem; nunca nome nem telefone) */
  fora: Record<string, number>;
  /** a agenda da franquia que não entra por falta de id exato (avaliação e exame desmarcados/faltosos nos últimos 14 dias) */
  foraSemIdExato: { avaliacao: number; exame: number } | null;
  avisos: string[];
  /** do grupo da franquia: quantos NÃO tinham cartão no Kommo nem pelo telefone com 9 nem sem (entram: não há marca de «não quer contato» em lugar nenhum) */
  franquiaSemCartao?: number;
  /** quantas agendas da franquia foram lidas (CONF/FALTOU) e quantas falharam */
  agendas?: { tentados: number; falhas: number };
}

const conta = (m: Record<string, number>, k: string, n = 1) => void (m[k] = (m[k] ?? 0) + n);
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

const diaDoEpoch = (s: number, tz: string): string => dataLocalISO(new Date(s * 1000), tz);

/** Cartão que já fechou o tratamento (o «não fechou» não vale): «✓ Fechou tratamento» marcado ou «⚕ Tratamento fechado» preenchido. */
export function cartaoFechouTratamento(lead: Pick<KommoLead, 'custom_fields_values'>): boolean {
  const f = valorDoCampo(lead.custom_fields_values, CAMPOS_SYNC.FECHOU_TRAT);
  if (caixinhaMarcada(f) || /^\s*sim\s*$/i.test(String(f ?? ''))) return true;
  const t = String(valorDoCampo(lead.custom_fields_values, CAMPOS_SYNC.TRAT_FECHADO) ?? '').trim();
  return t !== '' && t !== 'false' && t !== '0';
}

/** O dia (AAAA-MM-DD, no fuso da unidade) da «◷ Data da Consulta» do cartão, ou null. */
export function diaDaConsultaNoCartao(lead: Pick<KommoLead, 'custom_fields_values'>, tz: string): string | null {
  const s = epochDoValor(valorDoCampo(lead.custom_fields_values, CAMPOS_SYNC.DATA_CONSULTA));
  return s === null ? null : diaDoEpoch(s, tz);
}

interface DoCartao {
  lead: KommoLead;
  origem: Origem;
  dt: string;
}

/** Os cartões do Kommo que entram (antes de buscar nome e telefone). */
async function cartoesDoKommo(e: EntradaDaColeta, motivosNativos: MotivosNativos | null, coleta: Coleta): Promise<DoCartao[]> {
  const { kommo, funis, tz, agora } = e;
  const agoraEpoch = Math.floor(agora.getTime() / 1000);
  const hoje = dataLocalISO(agora, tz);
  const ate = somarDias(hoje, -1);
  const desde = somarDias(hoje, -e.dias);
  const lidos: DoCartao[] = [];
  const etapa = (nome: string): number | null => funis?.idDe('COMERCIAL' as Funil, nome)?.statusId ?? null;
  if (!funis) {
    // sem o funil COMERCIAL (a leitura das etapas falhou ou a conta mudou) o Kommo inteiro some da lista: não é uma lista, é um dia perdido
    if (!e.toleraKommo) throw new Error('kommo: sem o funil COMERCIAL — a lista sairia sem os grupos do Kommo');
    coleta.avisos.push('sem-funil');
    return lidos;
  }
  const tira = (lead: KommoLead, soNaoContatar = false): string | null => {
    const r = porQueNaoTocar(lead, { agora: agoraEpoch, tz, pausarIaFieldId: null, conferirMotivoMorto: true, motivosNativos, soNaoContatar });
    return r ? r.codigo : null;
  };

  // 1. os cartões da semana: criados entre 7 dias e 24 h atrás
  const semana = await kommo.listLeadsNaJanela('created_at', agoraEpoch - 7 * DIA_S, agoraEpoch - DIA_S, PAGINAS_DA_SEMANA, true);
  if (semana.truncado) coleta.avisos.push('semana-truncada');
  const abertas = new Set([etapa(ETAPA.INC), etapa(ETAPA.QUALIFICACAO), etapa(ETAPA.ESPERA)].filter((x): x is number => x !== null));
  for (const lead of semana.leads) {
    if (lead.pipeline_id !== funis.comercialId) {
      conta(coleta.fora, 'outro-funil');
      continue;
    }
    const dt = diaDoEpoch(lead.created_at ?? agoraEpoch, tz);
    let origem: Origem | null = null;
    if (lead.status_id === ID_PERDIDO) origem = 'lead-perdido';
    else if (abertas.has(lead.status_id)) origem = cartaoMostraConsulta(lead) ? null : 'lead-semana';
    if (!origem) {
      conta(coleta.fora, 'semana-etapa-ou-consulta');
      continue;
    }
    const porque = tira(lead);
    if (porque) conta(coleta.fora, porque);
    else lidos.push({ lead, origem, dt });
  }

  // 2. os cartões que foram à consulta (ou faltaram) e não fecharam
  const etapas: Array<[string, Origem]> = [[ETAPA.NAO_COMPARECEU, 'nao-compareceu'], [ETAPA.COMPARECEU, 'avaliou-nao-fechou'], [ETAPA.NEGOCIACAO, 'avaliou-nao-fechou']];
  for (const [nome, origem] of etapas) {
    const statusId = etapa(nome);
    if (statusId === null) {
      coleta.avisos.push(`sem-etapa:${nome}`);
      continue;
    }
    for (let page = 1; page <= PAGINAS_POR_ETAPA; page++) {
      const lote = await kommo.listLeadsPorEtapa(funis.comercialId, statusId, 250, page, true, 'desc');
      for (const lead of lote) {
        const dia = diaDaConsultaNoCartao(lead, tz);
        if (!dia) {
          conta(coleta.fora, 'sem-data-da-consulta');
          continue;
        }
        if (dia < desde || dia > ate) {
          conta(coleta.fora, 'consulta-fora-da-janela');
          continue;
        }
        if (origem === 'avaliou-nao-fechou' && cartaoFechouTratamento(lead)) {
          conta(coleta.fora, 'ja-fechou');
          continue;
        }
        const porque = tira(lead);
        if (porque) conta(coleta.fora, porque);
        else lidos.push({ lead, origem, dt: dia });
      }
      if (lote.length < 250) break;
      if (page === PAGINAS_POR_ETAPA) coleta.avisos.push(`etapa-truncada:${nome}`);
    }
  }

  // 3. os cartões AGENDADOS dos próximos dias (CONF): a consulta futura é o MOTIVO de estarem aqui, então só valem as travas de «não chamar» (etiqueta, opt-out, motivo encerrado)
  const idAgendado = etapa(ETAPA.AGENDADO);
  if (idAgendado === null) coleta.avisos.push(`sem-etapa:${ETAPA.AGENDADO}`);
  else {
    const ateConf = somarDias(hoje, e.confDias ?? CONF_DIAS_PADRAO);
    for (let page = 1; page <= PAGINAS_POR_ETAPA; page++) {
      const lote = await kommo.listLeadsPorEtapa(funis.comercialId, idAgendado, 250, page, true, 'desc');
      for (const lead of lote) {
        const dia = diaDaConsultaNoCartao(lead, tz);
        if (!dia) {
          conta(coleta.fora, 'sem-data-da-consulta');
          continue;
        }
        if (dia < hoje || dia > ateConf) {
          conta(coleta.fora, 'consulta-fora-da-janela');
          continue;
        }
        const porque = tira(lead, true);
        if (porque) conta(coleta.fora, porque);
        else lidos.push({ lead, origem: 'confirmar', dt: dia });
      }
      if (lote.length < 250) break;
      if (page === PAGINAS_POR_ETAPA) coleta.avisos.push(`etapa-truncada:${ETAPA.AGENDADO}`);
    }
  }
  return lidos;
}

/** `'discordam'`: o campo «⚙ idClient» do cartão e o vínculo da Sofia apontam para pacientes diferentes — dúvida, a pessoa fica de fora (com código próprio). */
export type IdClientDoCartao = number | null | 'discordam';

/** Estado da leitura de agendas na franquia: o disjuntor, o relógio e a contagem do que foi lido. */
interface LeituraDaFranquia {
  tentados: number;
  falhas: number;
  /** falhas SEGUIDAS (qualquer leitura boa zera) */
  seguidas: number;
  leituras: number;
  /** só o tempo gasto ESPERANDO a franquia (o Kommo, o ritmo dele e as pausas não contam: uma franquia saudável não cai por causa do Kommo lento) */
  gastoMs: number;
  /** por que parou de ler por FALHAS (disjuntor aberto): a rodada falha, ou segue sem CONF/FALTOU se a franquia for tolerada */
  parou: string | null;
  /** por que parou de ler por LIMITE (tempo ou leituras estourados): para com aviso e a rodada segue — franquia lenta, não doente */
  limite: string | null;
}

const LEITURAS_POR_VAGA = 2;
export const FALHAS_SEGUIDAS_ATE_PARAR = 5;
export const TIMEOUT_DA_FRANQUIA_MS = 20_000;
export const ORCAMENTO_DA_FRANQUIA_MS = 10 * 60_000;

function comTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  if (ms <= 0) return p;
  return new Promise<T>((ok, no) => {
    const t = setTimeout(() => no(new Error('franquia: tempo esgotado')), ms);
    p.then((v) => { clearTimeout(t); ok(v); }, (err) => { clearTimeout(t); no(err); });
  });
}

/**
 * Quem FICA da lista, em ordem de prioridade, decidido CARTÃO A CARTÃO e só depois juntado por pessoa (a pessoa de um cartão que a regra descarta — faltou mas já voltou, por
 * exemplo — continua elegível pelo OUTRO cartão dela, como B). Para cada cartão, na ordem das portas, da mais barata para a mais cara:
 *  1. a pessoa já ficou por um cartão de maior prioridade → `mesma-pessoa`;
 *  2. CONF e FALTOU: a agenda da franquia pelo idClient EXATO do cartão, o telefone do cadastro conferido contra o do cartão e as regras da Suzanne (`decidirDaFranquia`) — quem
 *     a regra descarta NÃO gasta vaga nem conferência;
 *  3. os OUTROS cartões da pessoa no Kommo: quem já tem outro cartão ABERTO (a Sofia ou a equipe está com ele), em GANHO ou com marca de «não quer contato» sai.
 *     Os cartões que são candidatos desta mesma coleta não contam como «outros». Não conseguir perguntar = a pessoa fica de fora (na dúvida).
 *
 * VAGAS SEPARADAS: o CONF tem a dele e o resgate (A, B, FALTOU) a sua; um não come o outro. O CORTE DO TETO VEM DEPOIS DAS EXCLUSÕES: confere em lotes e para quando os dois
 * grupos têm vagas cheias (ou quando gastou o freio de conferências no Kommo). Quem sobra sem conferir vira `alem-do-teto`.
 * A franquia tem DISJUNTOR: depois de `FALHAS_SEGUIDAS_ATE_PARAR` falhas seguidas a rodada FALHA NA HORA (ou segue sem CONF/FALTOU quando a franquia é tolerada); depois de passar do
 * orçamento de TEMPO da franquia (só o que se esperou por ela) ou do limite de leituras, a leitura PARA com aviso e a rodada segue. Uma franquia lenta não pode comer a janela das 07h às 12h
 * das outras unidades.
 *
 * QUEM TEM CONSULTA MARCADA NÃO É RESGATE: o cartão de CONF que a porta recusa (sem idClient, fora da janela, vaga cheia, disjuntor…) e o de FALTOU recusado cuja agenda mostra horário futuro
 * BLOQUEIAM a pessoa para os outros cartões dela (`consulta-marcada-em-outro-cartao`). O FALTOU recusado bloqueia com QUALQUER horário futuro de pé na agenda lida (consulta ou sessão); sem agenda lida
 * (sem idClient, franquia fora) não bloqueia: ali a pessoa pode ir como B se foi atendida. Um CONF que não ficou (teto, outro cartão, o que for) também bloqueia.
 */
async function escolherQuemFica(
  e: EntradaDaColeta, motivosNativos: MotivosNativos | null, lidos: DoCartao[], coleta: Coleta, leitura: LeituraDaFranquia,
  daFranquia: Map<number, { agenda: AgendamentoDaPessoa[]; whatsapp: string | null }>, contatosDe: (ids: number[]) => Promise<Map<number, { nome: string | null; telefone: string | null }>>,
): Promise<DoCartao[]> {
  const agoraEpoch = Math.floor(e.agora.getTime() / 1000);
  const idsLidos = new Set(lidos.map((i) => i.lead.id));
  const ordenados = [...lidos].sort((a, b) => ORIGENS[a.origem].ordem - ORIGENS[b.origem].ordem || (a.dt < b.dt ? 1 : a.dt > b.dt ? -1 : 0) || a.lead.id - b.lead.id);
  const vagasResgate = Math.ceil(e.maximo * 1.1) + 5;
  const vagasConf = Math.ceil((e.maximoConf ?? e.maximo) * 1.1) + 5;
  const ehConfOuFaltou = (i: DoCartao) => ORIGENS[i.origem].g === 'CONF' || ORIGENS[i.origem].g === 'FALTOU';
  const ehConf = (i: DoCartao) => ORIGENS[i.origem].g === 'CONF';
  const relogio = relogioDaUnidade(e.agora, e.tzDaUnidade ?? e.tz);
  const confDias = e.confDias ?? CONF_DIAS_PADRAO;
  const maxLeituras = (vagasConf + vagasResgate) * LEITURAS_POR_VAGA;
  const orcamentoMs = e.orcamentoFranquiaMs ?? ORCAMENTO_DA_FRANQUIA_MS;
  const timeoutMs = e.timeoutFranquiaMs ?? TIMEOUT_DA_FRANQUIA_MS;

  const fica: DoCartao[] = [];
  const pessoas = new Set<string>();
  /** a pessoa → os cartões CONF/FALTOU dela nesta coleta (para saber se algum a bloqueia) */
  const confFaltouDaPessoa = new Map<string, DoCartao[]>();
  for (const i of lidos) if (ehConfOuFaltou(i)) confFaltouDaPessoa.set(pessoaDoCartao(i.lead), [...(confFaltouDaPessoa.get(pessoaDoCartao(i.lead)) ?? []), i]);
  const vereditos = new Map<number, 'admitido' | 'bloqueia' | 'solto'>();
  const agendaLida = new Map<number, AgendamentoDaPessoa[]>();
  let nConf = 0;
  let nResgate = 0;
  const cheio = (i: DoCartao) => (ehConfOuFaltou(i) && !contaVaga ? false : ehConf(i) ? nConf >= vagasConf : nResgate >= vagasResgate);
  const freio = Math.max((vagasConf + vagasResgate) * 2, LOTE_DE_CONFERENCIA);
  let tentados = 0;
  let falhas = 0;
  let proximo = 0;
  /** cartões que já foram contados em `fora` (um cartão, um motivo: a coleta não conta o mesmo cartão duas vezes) */
  const contados = new Set<number>();
  const marca = (i: DoCartao, codigo: string) => {
    if (contados.has(i.lead.id)) return;
    contados.add(i.lead.id);
    conta(coleta.fora, codigo);
  };
  let idClientTentados = 0;
  let idClientFalhas = 0;
  let idClientSeguidas = 0;
  let idClientParou = false;
  /** CONF e FALTOU contam vaga? Não quando não vão ao RH (unidade ligada sem a trava da Suzanne): senão tomariam o lugar do que vai gravado */
  const contaVaga = e.confFaltouContaVaga !== false;

  /** A porta da franquia para CONF e FALTOU. true = a pessoa tem `ag` (e `df`) válidos pelas regras e pode gastar vaga. */
  const admitirPelaFranquia = async (i: DoCartao): Promise<boolean> => {
    if (!e.franquia || !e.idClientDoCartao) {
      marca(i, 'sem-franquia-para-agenda');
      return false;
    }
    if (leitura.parou) {
      marca(i, 'franquia-parou-de-ler');
      return false;
    }
    if (leitura.gastoMs > orcamentoMs) {
      if (!leitura.limite) {
        leitura.limite = 'franquia-orcamento-de-tempo';
        coleta.avisos.push(leitura.limite);
      }
      marca(i, 'franquia-parou-de-ler');
      return false;
    }
    if (leitura.leituras >= maxLeituras) {
      if (!leitura.limite) {
        leitura.limite = 'franquia-limite-de-leituras';
        coleta.avisos.push(leitura.limite);
      }
      marca(i, 'agenda-alem-do-limite-de-leituras');
      return false;
    }
    const falhou = (): false => {
      leitura.tentados++;
      leitura.falhas++;
      leitura.seguidas++;
      marca(i, 'nao-consegui-conferir');
      if (leitura.seguidas >= FALHAS_SEGUIDAS_ATE_PARAR) {
        leitura.parou = 'franquia-falhas-seguidas';
        coleta.avisos.push(leitura.parou);
        // franquia não tolerada: a rodada cai AGORA, sem gastar o freio do Kommo (a próxima tentativa é daqui a 30 min); tolerada, segue sem CONF/FALTOU
        if (!e.toleraFranquia) throw new Error(`franquia: parei de ler as agendas (${leitura.parou}: ${leitura.falhas} falhas em ${leitura.tentados} leituras) — a lista ficaria sem CONF e FALTOU`);
      }
      return false;
    };
    // DISJUNTOR PRÓPRIO do idClient (campos do Kommo, vínculo no banco): 5 falhas seguidas e a coleta PARA de tentar lê-lo (CONF bloqueia a pessoa, FALTOU fica solto);
    // no fim lança o erro do Kommo se não tolerado. Não alimenta o disjuntor da franquia e não martela o Kommo.
    if (idClientParou) {
      marca(i, 'idclient-parou-de-ler');
      return false;
    }
    let idClient: IdClientDoCartao;
    idClientTentados++;
    try {
      idClient = await e.idClientDoCartao(i.lead);
      idClientSeguidas = 0;
    } catch {
      idClientFalhas++;
      idClientSeguidas++;
      if (idClientSeguidas >= FALHAS_SEGUIDAS_ATE_PARAR) {
        idClientParou = true;
        coleta.avisos.push('idclient-falhas-seguidas');
        // Kommo não tolerado: cai NA HORA, como a franquia (a próxima tentativa é daqui a 30 min); tolerado, segue sem CONF/FALTOU
        if (!e.toleraKommo) throw new Error(`kommo: não consegui ler o idClient de ${idClientFalhas} de ${idClientTentados} cartões — a lista ficaria sem CONF e FALTOU`);
      }
      marca(i, 'nao-consegui-ler-idclient');
      return false;
    }
    if (idClient === 'discordam') {
      marca(i, 'idclient-do-cartao-e-do-vinculo-discordam');
      return false;
    }
    if (!idClient) {
      marca(i, 'cartao-sem-idclient');
      return false;
    }
    leitura.leituras++;
    let cliente: ClienteDaFranquia | null;
    const antes = Date.now();
    try {
      cliente = await comTimeout(e.franquia.cliente(idClient), timeoutMs);
    } catch {
      leitura.gastoMs += Date.now() - antes;
      return falhou();
    }
    leitura.gastoMs += Date.now() - antes;
    const pausa = e.pausaMs ?? PAUSA_MS;
    if (pausa) await dormir(pausa);
    leitura.tentados++;
    leitura.seguidas = 0;
    if (!cliente) {
      marca(i, 'franquia-nao-conhece-o-idclient');
      return false;
    }
    // o cadastro tem de ser da MESMA linha telefônica do contato do cartão (quando os dois têm telefone): `⚙ idClient` gravado errado não vira a agenda de outra pessoa
    const contato = contatoPrincipal(i.lead);
    const doCartao = telefoneDaLista(contato !== null ? (await contatosDe([contato])).get(contato)?.telefone : null);
    const doCadastro = telefoneDaLista(cliente.whatsapp);
    if (doCartao && doCadastro && chaveDoTelefone(doCartao) !== chaveDoTelefone(doCadastro)) {
      marca(i, 'idclient-de-outro-telefone');
      return false;
    }
    const agenda: AgendamentoDaPessoa[] = (cliente.agendamentos ?? []).map((s) => ({
      idSchedule: s.idSchedule ?? null,
      idStatus: s.idStatus,
      categoria: s.categoryName ?? null,
      ag: s.dayLocal && s.timeLocal ? `${s.dayLocal}T${s.timeLocal}` : null,
    }));
    agendaLida.set(i.lead.id, agenda);
    const d = decidirDaFranquia(i.origem, agenda, { ...relogio, confDias });
    if (!d.ok) {
      marca(i, `franquia-${d.descarte}`);
      return false;
    }
    daFranquia.set(i.lead.id, { agenda, whatsapp: cliente.whatsapp });
    return true;
  };

  /** O veredito da porta da franquia de um cartão CONF/FALTOU (uma vez só): admitido, bloqueia a pessoa (tem consulta marcada) ou solto (nada sabido que a prenda). */
  const veredito = async (i: DoCartao): Promise<'admitido' | 'bloqueia' | 'solto'> => {
    const guardado = vereditos.get(i.lead.id);
    if (guardado) return guardado;
    let v: 'admitido' | 'bloqueia' | 'solto';
    if (ehConf(i) && cheio(i)) v = 'bloqueia'; // CONF sem vaga: a pessoa TEM consulta marcada, só não coube na lista de confirmação
    else if (await admitirPelaFranquia(i)) v = 'admitido';
    else if (ehConf(i)) v = 'bloqueia'; // CONF recusado (sem idClient, fora da janela, disjuntor…): o cartão AGENDADO continua sendo uma consulta marcada
    else v = temHorarioFuturoMarcado(agendaLida.get(i.lead.id) ?? [], relogio.agoraLocal) ? 'bloqueia' : 'solto'; // FALTOU recusado: prende se a agenda LIDA mostra qualquer horário futuro (consulta OU sessão); sem agenda lida (sem idClient, franquia fora) não prende
    vereditos.set(i.lead.id, v);
    return v;
  };
  /** Algum OUTRO cartão CONF/FALTOU desta pessoa a bloqueia para ESTE cartão (que não é de CONF)? */
  const outroCartaoBloqueia = async (i: DoCartao): Promise<boolean> => {
    if (ehConf(i)) return false; // o cartão de CONF é a própria consulta marcada: um FALTOU antigo da mesma pessoa não o tira
    for (const o of confFaltouDaPessoa.get(pessoaDoCartao(i.lead)) ?? []) if (o.lead.id !== i.lead.id && o.origem !== i.origem && (await veredito(o)) === 'bloqueia') return true; // mesma origem = mesma pessoa duas vezes: a junção cuida
    return false;
  };
  const noLote = new Set<string>();
  const jaListados = e.jaListados ?? new Set<string>();
  /** CONF/FALTOU admitido pela franquia cuja MESMA consulta já esteve na lista: fica de fora sem gastar vaga (a pessoa segue «tomada», para o outro cartão dela não entrar no lugar) */
  const mesmaConsultaJaListada = (i: DoCartao): boolean => {
    const franq = daFranquia.get(i.lead.id);
    if (!franq || jaListados.size === 0) return false;
    const d = decidirDaFranquia(i.origem, franq.agenda, { ...relogio, confDias });
    return d.ok && jaListados.has(chaveDaJanela(String(i.lead.id), ORIGENS[i.origem].g, d.ag));
  };

  // sem a trava (CONF/FALTOU não vão ao RH) só o resgate pede vaga: o laço não segue por causa do CONF
  while (proximo < ordenados.length && ((contaVaga && nConf < vagasConf) || nResgate < vagasResgate) && tentados < freio) {
    const lote = ordenados.slice(proximo, proximo + Math.min(LOTE_DE_CONFERENCIA, freio - tentados));
    proximo += lote.length;
    // os telefones do lote de uma vez (a porta da franquia confere o telefone antes de gastar vaga)
    await contatosDe(lote.filter(ehConfOuFaltou).map((i) => contatoPrincipal(i.lead)).filter((x): x is number => x !== null));
    const outrosDe = new Map<number, number[]>();
    const recusados = new Set<number>();
    noLote.clear();
    for (const i of lote) {
      // resgate (A, B, C) que já esteve na lista: não gasta vaga nem leitura. A pessoa segue «tomada» (o outro cartão dela não entra no lugar: seria a mesma pessoa de novo)
      if (!ehConfOuFaltou(i) && jaListados.has(chaveDaJanela(String(i.lead.id), ORIGENS[i.origem].g))) {
        marca(i, 'ja-esteve-na-lista');
        pessoas.add(pessoaDoCartao(i.lead));
        recusados.add(i.lead.id);
        continue;
      }
      if (cheio(i)) {
        marca(i, 'alem-do-teto');
        recusados.add(i.lead.id);
        continue;
      }
      if (pessoas.has(pessoaDoCartao(i.lead)) || noLote.has(pessoaDoCartao(i.lead))) {
        marca(i, 'mesma-pessoa'); // a mesma pessoa no mesmo lote não lê a franquia duas vezes
        recusados.add(i.lead.id);
        continue;
      }
      if (await outroCartaoBloqueia(i)) {
        marca(i, 'consulta-marcada-em-outro-cartao');
        recusados.add(i.lead.id);
        continue;
      }
      if (ehConfOuFaltou(i) && (await veredito(i)) !== 'admitido') {
        recusados.add(i.lead.id);
        continue;
      }
      if (ehConfOuFaltou(i) && mesmaConsultaJaListada(i)) {
        marca(i, 'ja-esteve-na-lista');
        if (contaVaga || ehConf(i)) pessoas.add(pessoaDoCartao(i.lead));
        if (ehConf(i)) vereditos.set(i.lead.id, 'bloqueia'); // a consulta está marcada, só não é desta lista: segura os outros cartões da pessoa
        recusados.add(i.lead.id);
        continue;
      }
      if (!contaVaga && ehConfOuFaltou(i)) {
        // CONF/FALTOU que não vão ao RH: lidos só para os bloqueios — não gastam o freio de conferências do Kommo, e o FALTOU não segura a pessoa para o B
        if (ehConf(i)) noLote.add(pessoaDoCartao(i.lead));
        continue;
      }
      noLote.add(pessoaDoCartao(i.lead));
      const contato = contatoPrincipal(i.lead);
      if (contato === null) continue;
      tentados++;
      const todos = await e.kommo.leadsDoContato(contato);
      if (todos === null) {
        falhas++;
        outrosDe.set(i.lead.id, [-1]); // marca «não consegui»
        continue;
      }
      // todo cartão que esta coleta leu (inclusive o que perdeu na junção por pessoa) já passou pelas próprias travas: não é «outro»
      const outros = todos.filter((id) => id !== i.lead.id && !idsLidos.has(id));
      if (outros.length > 0) outrosDe.set(i.lead.id, outros);
    }
    const ids = [...new Set([...outrosDe.values()].flat().filter((id) => id > 0))];
    const cartoes = new Map((ids.length ? await e.kommo.listLeadsPorIds(ids) : []).map((l) => [l.id, l] as const));
    for (const i of lote) {
      if (recusados.has(i.lead.id)) continue;
      const outros = outrosDe.get(i.lead.id);
      let motivo: string | null = null;
      if (outros?.[0] === -1) motivo = 'nao-consegui-ver-outros-cartoes';
      else if (outros) {
        const lidosOutros = outros.map((id) => cartoes.get(id));
        motivo = lidosOutros.some((l) => !l) // um id que o contato lista e o Kommo não devolve: na dúvida, fora
          ? 'nao-consegui-ver-outros-cartoes'
          : lidosOutros.some((l) => l!.status_id !== ID_PERDIDO)
            ? 'outro-cartao-aberto-ou-ganho'
            : lidosOutros.some((l) => porQueNaoTocar(l!, { agora: agoraEpoch, tz: e.tz, pausarIaFieldId: null, conferirMotivoMorto: true, motivosNativos }))
              ? 'outro-cartao-nao-quer'
              : null;
      }
      const pessoa = pessoaDoCartao(i.lead);
      // quem tem consulta marcada em outro cartão CONF/FALTOU desta pessoa (que acabou de ser cortado nesta mesma passada, por exemplo) não entra
      const bloqueada = !motivo && (await outroCartaoBloqueia(i));
      const porque = motivo ?? (bloqueada ? 'consulta-marcada-em-outro-cartao' : pessoas.has(pessoa) ? 'mesma-pessoa' : cheio(i) ? 'alem-do-teto' : null);
      if (porque) {
        marca(i, porque);
        // um CONF que NÃO ficou (teto, outro cartão, o que for) continua sendo uma consulta marcada: bloqueia a pessoa para os outros cartões dela
        if (ehConf(i)) vereditos.set(i.lead.id, 'bloqueia');
        continue;
      }
      if (contaVaga || ehConf(i)) pessoas.add(pessoa);
      if (ehConf(i)) {
        if (contaVaga) nConf++;
      } else if (contaVaga || !ehConfOuFaltou(i)) nResgate++;
      fica.push(i);
    }
  }
  if (falhas > 0 && falhas * 2 >= tentados) {
    if (!e.toleraKommo) throw new Error(`kommo: não consegui ver os outros cartões de ${falhas} de ${tentados} pessoas`);
    coleta.avisos.push('outros-cartoes-nao-conferidos');
  }
  // quem nem chegou a ser conferido (e que ainda não foi contado por outro motivo) é «além do teto»
  const alemDoTeto = ordenados.slice(proximo).filter((c) => !contados.has(c.lead.id)).length;
  if (alemDoTeto > 0) coleta.fora['alem-do-teto'] = (coleta.fora['alem-do-teto'] ?? 0) + alemDoTeto;
  // o idClient dos cartões CONF/FALTOU que não deu para ler (campos do Kommo, vínculo no banco) é falha DO KOMMO, não da franquia: metade ou mais derruba a rodada (ou segue avisando, se tolerada)
  if (idClientParou || (idClientFalhas > 0 && idClientFalhas * 2 >= idClientTentados)) {
    if (!e.toleraKommo) throw new Error(`kommo: não consegui ler o idClient de ${idClientFalhas} de ${idClientTentados} cartões — a lista ficaria sem CONF e FALTOU`);
    coleta.avisos.push('idclient-ilegivel');
  }
  return fica;
}

/** O Kommo da rotina com ritmo PRÓPRIO: uma chamada a cada `ritmoMs` (módulo inteiro, as unidades rodam em fila), por cima do limitador do processo que a Sofia também usa. */
let proximaVez = 0;
async function esperarAVez(ritmoMs: number): Promise<void> {
  if (ritmoMs <= 0) return;
  const agora = Date.now();
  const vez = Math.max(agora, proximaVez);
  proximaVez = vez + ritmoMs;
  if (vez > agora) await dormir(vez - agora);
}
export function _zerarRitmo(): void {
  proximaVez = 0;
}
function comRitmo(kommo: KommoDaLista, ritmoMs: number): KommoDaLista {
  if (ritmoMs <= 0) return kommo;
  const nomes: Array<keyof KommoDaLista> = ['listLeadsNaJanela', 'listLeadsPorEtapa', 'listLossReasons', 'contatosBasicos', 'listLeadsPorTelefone', 'leadsDoContato', 'listLeadsPorIds'];
  const out = { ...kommo } as Record<string, unknown>;
  for (const n of nomes) {
    const original = kommo[n] as (...a: unknown[]) => Promise<unknown>;
    out[n] = async (...a: unknown[]) => {
      await esperarAVez(ritmoMs);
      return original.apply(kommo, a);
    };
  }
  return out as unknown as KommoDaLista;
}

export async function coletar(entrada: EntradaDaColeta): Promise<Coleta> {
  const e: EntradaDaColeta = { ...entrada, kommo: comRitmo(entrada.kommo, entrada.ritmoMs ?? entrada.pausaMs ?? RITMO_KOMMO_MS) };
  const coleta: Coleta = { candidatos: [], fora: {}, foraSemIdExato: null, avisos: [], franquiaSemCartao: 0 };
  let motivosNativos: MotivosNativos | null = null;
  try {
    motivosNativos = new Map((await e.kommo.listLossReasons()).map((m) => [m.id, m.name] as const));
  } catch {
    // sem a lista dos motivos, `porQueNaoTocar` tira TODO cartão com `loss_reason_id` (quase todo PERDIDO): o grupo «perdido» sumiria calado do dia
    if (!e.toleraKommo) throw new Error('kommo: não li os motivos de perda — o grupo «perdido» sairia quase vazio');
    coleta.avisos.push('motivos-de-perda-ilegiveis');
  }

  // O Kommo é a fonte principal: se falhar, a rodada falha inteira (lança) — lista pela metade parece lista completa.
  const lidos = await cartoesDoKommo(e, motivosNativos, coleta);
  const leitura: LeituraDaFranquia = { tentados: 0, falhas: 0, seguidas: 0, leituras: 0, gastoMs: 0, parou: null, limite: null };
  const daFranquia = new Map<number, { agenda: AgendamentoDaPessoa[]; whatsapp: string | null }>();
  const contatosGuardados = new Map<number, { nome: string | null; telefone: string | null }>();
  const contatosDe = async (ids: number[]) => {
    const faltam = [...new Set(ids)].filter((id) => !contatosGuardados.has(id));
    if (faltam.length > 0) for (const [id, v] of await e.kommo.contatosBasicos(faltam)) contatosGuardados.set(id, v);
    return contatosGuardados;
  };
  const finalistas = await escolherQuemFica(e, motivosNativos, lidos, coleta, leitura, daFranquia, contatosDe);
  const contatos = await contatosDe(finalistas.map((c) => contatoPrincipal(c.lead)).filter((x): x is number => x !== null));
  for (const c of finalistas) {
    const idContato = contatoPrincipal(c.lead);
    const dados = idContato !== null ? contatos.get(idContato) : undefined;
    const franq = daFranquia.get(c.lead.id);
    coleta.candidatos.push({ k: String(c.lead.id), origem: c.origem, nome: dados?.nome ?? c.lead.name ?? null, telefone: dados?.telefone ?? null, dt: c.dt, ...(franq ? { agenda: franq.agenda } : {}) });
  }
  coleta.agendas = { tentados: leitura.tentados, falhas: leitura.falhas };
  // franquia que parou (disjuntor) ou metade ou mais das agendas sem conferir é lista sem CONF/FALTOU, não lista completa (a mesma regra do grupo «fechou e não iniciou»)
  if (leitura.parou || (leitura.falhas > 0 && leitura.falhas * 2 >= leitura.tentados)) {
    if (!e.toleraFranquia) throw new Error(leitura.parou ? `franquia: parei de ler as agendas (${leitura.parou}: ${leitura.falhas} falhas em ${leitura.tentados} leituras) — a lista ficaria sem CONF e FALTOU` : `franquia: não consegui ler a agenda de ${leitura.falhas} de ${leitura.tentados} pessoas — a lista ficaria sem CONF e FALTOU`);
    coleta.avisos.push('franquia-agenda-falhou');
  }

  if (e.franquia) await doFranquia(e, e.franquia, motivosNativos, coleta);
  return coleta;
}

const ehNaoIniciado = (statusName: string | null | undefined): boolean => normalizar(statusName).includes('nao iniciado');

async function doFranquia(e: EntradaDaColeta, franquia: FranquiaDaLista, motivosNativos: MotivosNativos | null, coleta: Coleta): Promise<void> {
  const hoje = dataLocalISO(e.agora, e.tz);
  const agoraEpoch = Math.floor(e.agora.getTime() / 1000);

  // a agenda que NÃO entra por falta de id exato — só a contagem
  try {
    const ag = await franquia.agenda(somarDias(hoje, -14), somarDias(hoje, -1));
    if (ag.ok && !ag.truncada) {
      const fora = { avaliacao: 0, exame: 0 };
      for (const s of ag.agendamentos) {
        if (s.idStatus !== SPINE_STATUS.DESMARCADO && s.idStatus !== SPINE_STATUS.NAO_COMPARECEU) continue;
        const cat = normalizar(s.categoryName);
        if (cat.includes('exame')) fora.exame++;
        else if (cat.includes('avalia')) fora.avaliacao++;
      }
      coleta.foraSemIdExato = fora;
    }
  } catch {
    coleta.foraSemIdExato = null;
  }

  const tr = await franquia.tratamentos();
  if (!tr.ok || tr.truncada) {
    const aviso = tr.truncada ? 'tratamentos-incompletos' : 'tratamentos-indisponiveis';
    if (!e.toleraFranquia) throw new Error(`franquia: ${aviso} — a lista ficaria sem o grupo «fechou e não iniciou»`);
    coleta.avisos.push(aviso);
    return; // sem a lista inteira não se decide quem «não iniciou»: o grupo fica de fora desta lista (e o aviso vai nas contagens)
  }
  const desde = somarDias(hoje, -e.dias);
  const ate = somarDias(hoje, -3);
  const candidatos = tr.tratamentos
    .filter((t) => t.idClient !== null && ehNaoIniciado(t.statusName) && t.created && !Number.isNaN(Date.parse(t.created)))
    .map((t) => ({ t, dia: dataLocalISO(new Date(t.created as string), e.tz) }))
    .filter((x) => x.dia >= desde && x.dia <= ate)
    .sort((a, b) => (a.dia < b.dia ? 1 : a.dia > b.dia ? -1 : 0) || (a.t.idClient as number) - (b.t.idClient as number));
  // uma pessoa com dois tratamentos «não iniciado» gasta UMA vaga (o mais recente)
  const vistos = new Set<number>();
  const todosUnicos = candidatos.filter((x) => (vistos.has(x.t.idClient as number) ? false : (vistos.add(x.t.idClient as number), true)));
  // quem já esteve na lista na janela não gasta conferência (cadastro + Kommo) nem vaga dos TRATAMENTOS_CONFERIDOS: a vaga é de gente nova
  const jaListados = e.jaListados ?? new Set<string>();
  const unicos = todosUnicos.filter((x) => !jaListados.has(chaveDaJanela(`crm:${x.t.idClient}`, ORIGENS['fechou-nao-iniciou'].g)));
  if (unicos.length < todosUnicos.length) conta(coleta.fora, 'ja-esteve-na-lista', todosUnicos.length - unicos.length);
  const pendentes = unicos.slice(0, TRATAMENTOS_CONFERIDOS);
  if (unicos.length > pendentes.length) coleta.fora['alem-do-teto-franquia'] = unicos.length - pendentes.length;
  const pausa = e.pausaMs ?? PAUSA_MS;
  let tentados = 0;
  let falhasFranquia = 0;
  let falhasKommo = 0;
  for (const { t, dia } of pendentes) {
    const k = `crm:${t.idClient}`;
    tentados++;
    let c: ClienteDaFranquia | null;
    try {
      c = await franquia.cliente(t.idClient as number);
    } catch {
      falhasFranquia++;
      conta(coleta.fora, 'nao-consegui-conferir');
      if (pausa) await dormir(pausa);
      continue;
    }
    const tel = telefoneDaLista(c?.whatsapp);
    if (!tel) {
      conta(coleta.fora, 'sem-whatsapp-valido-na-franquia'); // sem telefone não há como conferir o cartão («não quero mais»): na dúvida, fora
    } else if (c?.agendamentos?.some((s) => (s.idStatus === SPINE_STATUS.AGENDADO || s.idStatus === SPINE_STATUS.CONFIRMADO || s.idStatus === SPINE_STATUS.REMARCADO) && s.dateAttendanceUtc && Date.parse(s.dateAttendanceUtc) > e.agora.getTime())) {
      conta(coleta.fora, 'franquia-sessao-futura'); // já tem horário marcado (sessão ou consulta): não precisa de resgate
    } else if (c?.tratamentos?.some((x) => x.idTreatment !== t.idTreatment && normalizar(x.statusName).includes('andamento'))) {
      conta(coleta.fora, 'franquia-outro-tratamento-em-andamento'); // fechou outro e está em tratamento: o «não iniciado» é lixo antigo ou segunda via
    } else {
      // O Kommo guarda o celular com e sem o nono dígito (87% sem): procura pelas DUAS formas, senão quase ninguém é achado e o opt-out passa em branco
      try {
        const achados = new Map<number, KommoLead>();
        for (const forma of variantesDoTelefone(tel)) for (const l of await e.kommo.listLeadsPorTelefone(forma)) achados.set(l.id, l);
        if (achados.size === 0) coleta.franquiaSemCartao = (coleta.franquiaSemCartao ?? 0) + 1;
        const tiraAlgum = [...achados.values()].some((l) => porQueNaoTocar(l, { agora: agoraEpoch, tz: e.tz, pausarIaFieldId: null, conferirMotivoMorto: true, motivosNativos }));
        if (tiraAlgum) conta(coleta.fora, 'cartao-nao-quer');
        else coleta.candidatos.push({ k, origem: 'fechou-nao-iniciou', nome: t.clientName, telefone: tel, dt: dia });
      } catch {
        falhasKommo++; // o Kommo caiu no meio: é falha DO KOMMO (não vira tolerância da franquia)
        conta(coleta.fora, 'nao-consegui-conferir');
      }
    }
    if (pausa) await dormir(pausa);
  }
  // a franquia respondeu a lista mas não os cadastros (ou o Kommo não respondeu a busca): metade ou mais sem conferir é lista sem o grupo, não lista completa
  if (falhasFranquia > 0 && falhasFranquia * 2 >= tentados) {
    if (!e.toleraFranquia) throw new Error(`franquia: não consegui conferir ${falhasFranquia} de ${tentados} cadastros — a lista ficaria sem o grupo «fechou e não iniciou»`);
    coleta.avisos.push('franquia-conferencia-falhou');
  }
  if (falhasKommo > 0 && falhasKommo * 2 >= tentados) {
    if (!e.toleraKommo) throw new Error(`kommo: a busca por telefone falhou em ${falhasKommo} de ${tentados} pessoas do grupo «fechou e não iniciou»`);
    coleta.avisos.push('kommo-busca-por-telefone-falhou');
  }
}
