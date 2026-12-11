/**
 * LISTA DE RESGATE diária por unidade — a parte PURA (01/12/2026, pedido da Suzanne; formato novo de 02/12/2026).
 *
 * Todo dia às 07:00 (Brasília) cada unidade ganha UMA lista de gente a recuperar e a confirmar. Esta parte monta a lista e o corpo da linha que vai
 * para `pac_contato` do banco RH (`tipo='resgate_lista'`, `ref='carga:AAAA-MM-DD'`, `paciente='Lista do dia'`); ler a origem e gravar é do worker.
 *
 * O FORMATO é o da tela nova do painel: `observacao` é um JSON `{"leads":[{k,g,n,t,dt,ag,df,d,u,a}]}`.
 *   k  número do cartão do Kommo (ou `crm:<idClient>` de quem só existe na franquia), sempre o mesmo para a mesma pessoa
 *   g  CONF | FALTOU | A | B | C
 *   n  nome · t UM telefone (do contato do cartão; na dúvida, sem o campo) · dt o DIA DA LISTA
 *   ag data e hora da consulta no fuso da unidade, `AAAA-MM-DDTHH:MM` (OBRIGATÓRIO em CONF e FALTOU) · df dia da falta (OBRIGATÓRIO em FALTOU)
 *   d, u  textos curtos: NÃO preenchidos por esta rotina (o texto da Suzanne não os define; nada de inventar) · a o que fazer
 * As 7 regras da Suzanne moram AQUI, em `montarLista`: franquia é a fonte; CONF só a PRÓXIMA consulta futura; remarcação (inclusive para antes) e comparecimento
 * nunca geram FALTOU; uma pessoa por lista; sem `ag` válido não é CONF nem FALTOU; quem pediu para não ser chamado não vai.
 *
 * UMA LINHA POR UNIDADE E DIA, `ref` = `carga:AAAA-MM-DD`, sem fatiar: o corpo é CORTADO no fim (menor prioridade) quando passa do tamanho, nunca dividido em partes (partes com o
 * mesmo ref colidem no índice único do RH, e carga fatiada que para no meio fica incompleta para sempre).
 *
 * IDENTIDADE: `k` é SEMPRE o id da origem — o id do cartão do Kommo (só dígitos) ou `crm:<idClient da franquia>`. Nunca casa por nome:
 * quem não tem id exato de origem não entra (o worker conta quantos ficaram de fora, para quem confere o seco decidir).
 */
import { SPINE_STATUS, somarDias } from '../services/spine.service.js';
import { ehConsulta, normalizar } from './franquia-sync.js';

export const ID_RESGATE_LISTA = 'resgate-lista';
export const TIPO_NO_RH = 'resgate_lista';
export const PACIENTE_DA_LISTA = 'Lista do dia';
export const AUTOR_NO_RH = 'Rotina resgate-lista (agente-dt)';
/** O relógio é o de Brasília para todas as unidades (as do Norte/Nordeste/Goiás usam o mesmo horário). */
export const FUSO_DA_CARGA = 'America/Sao_Paulo';
export const HORA_DA_CARGA = 7;
/** Depois disto o dia perdeu a vez (servidor fora do ar o dia todo): a lista de hoje não sai, a de amanhã sai normal. */
export const HORA_LIMITE_DA_CARGA = 12;
export const MAXIMO_PADRAO = 150;
/**
 * Quem esteve na lista de uma unidade nos últimos tantos dias NÃO entra de novo (decisão do João, 10/12/2026: «põe o filtro na lista de resgate»).
 * 30 e não 1 ou 7: o grupo de candidatos é quase fixo (de 9 listas seguidas, ~85% das pessoas ficam de um dia para o outro), então qualquer janela curta faz a lista alternar
 * entre «quase vazia» e «a lista toda de volta» (com 1 dia: 123, 630, 201, 614…); com 30 dias a lista de cada dia fica só com gente nova e quem segue sem resposta volta uma vez por mês.
 * TEM de caber nos dias em que o corpo das listas fica guardado (`DIAS_COM_O_CORPO`, no worker): o filtro lê esse corpo.
 */
export const JANELA_SEM_REPETIR_DIAS = 30;
/**
 * A chave do filtro. Resgate (A, B, C) é UMA classe só, pelo `k`: quem esteve como A e hoje é B é a mesma pessoa a recuperar (229 casos em 9 listas). CONF e FALTOU são classes À PARTE
 * e levam a CONSULTA (`ag`) na chave: o fato é novo quando a consulta é outra. Quem foi lembrado do resgate e depois marcou (CONF), quem confirmou uma consulta e marcou OUTRA dentro da
 * janela, quem foi CONF e faltou, e a 2ª falta (outro `ag`) entram de novo; só a MESMA consulta (mesmo `ag`) repetida fica de fora.
 */
export const chaveDaJanela = (k: string, g: string | null | undefined, ag?: string | null): string => (g === 'CONF' || g === 'FALTOU' ? `${g}:${k}:${ag ?? ''}` : `R:${k}`);
/** Um corpo maior que isto não vai ao RH (o painel carrega a linha inteira): corta o fim da lista. */
export const TAMANHO_MAXIMO_DO_CORPO = 60_000; // em bytes

export type Origem = 'confirmar' | 'fechou-nao-iniciou' | 'lead-perdido' | 'nao-compareceu' | 'avaliou-nao-fechou' | 'lead-semana';
/** C existe no formato (lead frio), mas NENHUMA origem desta rotina o produz: o texto da Suzanne não diz o que é C, e não se inventa. */
export type GrupoDaLista = 'CONF' | 'FALTOU' | 'A' | 'B' | 'C';

/** Ordem de prioridade (quem fica no topo quando a lista passa do teto) e o grupo `g` de cada origem. */
export const ORIGENS: Record<Origem, { ordem: number; g: GrupoDaLista; acao: string }> = {
  confirmar: { ordem: 0, g: 'CONF', acao: 'Confirmar a presença na consulta; se não puder vir, remarcar para outro horário.' },
  'fechou-nao-iniciou': { ordem: 1, g: 'A', acao: 'Fechou o tratamento e ainda não começou: ligar, entender o que travou e oferecer o 1º horário.' },
  'lead-perdido': { ordem: 2, g: 'A', acao: 'Ligar, ouvir onde dói e há quanto tempo e oferecer 2 horários.' },
  'nao-compareceu': { ordem: 3, g: 'FALTOU', acao: 'Ligar com carinho: "Sentimos sua falta na consulta, está tudo bem? Vamos remarcar?" Oferecer 2 horários.' },
  'avaliou-nao-fechou': { ordem: 4, g: 'B', acao: 'Resgate: perguntar como está a dor e oferecer 2 horários.' },
  'lead-semana': { ordem: 5, g: 'B', acao: 'Queria agendar e a consulta não foi marcada: ligar e oferecer 2 horários.' },
};

/** Um agendamento da PESSOA na franquia, lido pelo `idClient` exato (nunca por nome). `ag` é `AAAA-MM-DDTHH:MM` no fuso da unidade. */
export interface AgendamentoDaPessoa {
  idSchedule: number | null;
  idStatus: number | null;
  categoria: string | null;
  ag: string | null;
}

/** Quem a origem entrega, já sem quem o cartão tira da lista (não quer contato, opt-out, motivo encerrado, consulta futura…). */
export interface Candidato {
  /** id da ORIGEM: cartão do Kommo (só dígitos) ou `crm:<idClient>` */
  k: string;
  origem: Origem;
  nome: string | null;
  /** telefone como a origem entrega (qualquer máscara); null = a origem não tem */
  telefone: string | null;
  /** AAAA-MM-DD do fato (consulta, criação do cartão, fechamento): só ordena; o `dt` da lista é o dia da lista */
  dt: string;
  /** tudo o que a franquia tem desta pessoa (pelo `idClient` exato). CONF e FALTOU SÓ valem com ela: é de lá que saem `ag` e `df`. */
  agenda?: ReadonlyArray<AgendamentoDaPessoa> | null;
  /** a pessoa pediu para não ser chamada (etiqueta, opt-out, motivo encerrado): a coleta já a tira; aqui é a trava final */
  naoChamar?: boolean;
}

export interface LeadDaLista {
  k: string;
  g: GrupoDaLista;
  n: string;
  t?: string;
  /** o DIA DA LISTA */
  dt: string;
  ag?: string;
  df?: string;
  d?: string;
  u?: string;
  a: string;
}

export interface CorpoDaLista {
  leads: LeadDaLista[];
}

/** Por que alguém que a origem entregou NÃO foi para a lista (só contagem). */
export type Descarte = 'bloqueado' | 'sem-ag' | 'data-invalida' | 'ag-longe' | 'conf-fora-da-janela' | 'faltou-futuro' | 'voltou';
const DESCARTES: Descarte[] = ['bloqueado', 'sem-ag', 'data-invalida', 'ag-longe', 'conf-fora-da-janela', 'faltou-futuro', 'voltou'];

/**
 * O que o seco mostra de cada lista: TUDO o que está aqui tem de ser ZERO na lista final (é conferido sobre o corpo pronto, não sobre o que a coleta
 * achou que fez). Só números — nunca nome nem telefone.
 */
export interface AuditoriaDaLista {
  /** CONF/FALTOU sem `ag` válido, FALTOU sem `df` válido, ou `dt` que não é data */
  semAgDfDataValida: number;
  /** `ag` a mais de 120 dias de hoje (para trás ou para frente) */
  agMaisDe120Dias: number;
  /** CONF cuja consulta já passou */
  confPassada: number;
  /** a mesma pessoa duas vezes (mesmo `k`, ou mesmo telefone E mesmo primeiro nome) */
  repetidos: number;
  /** quem pediu para não ser chamado e MESMO ASSIM está na lista (trava final; os bloqueios reais, retirados na coleta, vão em `bloqueadosRetirados` dos totais) */
  bloqueadosNaLista: number;
  /** FALTOU de quem compareceu depois, ou remarcou (inclusive para antes) */
  faltouDeQuemVoltou: number;
  /** gente que já esteve na lista dentro da janela e MESMO ASSIM saiu de novo (trava final do filtro) */
  jaListadosNaLista: number;
}

export interface ContagensDaLista {
  /** quantos entraram, por origem */
  porOrigem: Record<Origem, number>;
  porGrupo: Record<GrupoDaLista, number>;
  total: number;
  comTelefone: number;
  semTelefone: number;
  /** a mesma pessoa vinda de duas origens (mesmo id ou mesmo telefone): fica a de maior prioridade */
  repetidos: number;
  /** passaram do teto da lista */
  cortados: number;
  /** ficaram de fora por já terem estado na lista dentro da janela (`JANELA_SEM_REPETIR_DIAS`) */
  jaListados: number;
  /** entraram dois ou mais com o MESMO telefone e nomes diferentes (família no mesmo número): ficam todos, só se conta */
  telefoneCompartilhado: number;
  /** quem as regras da Suzanne tiraram da lista, por motivo */
  descartes: Record<Descarte, number>;
  /** o corpo gravado, em BYTES */
  bytes: number;
  auditoria: AuditoriaDaLista;
}

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const AG = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const K_KOMMO = /^\d{1,12}$/;
const K_CRM = /^crm:\d{1,12}$/;
/** O slug do Caixa vai para dentro de SQL e de filtro; só letras minúsculas, dígitos e hífen. */
export const SLUG_DO_CAIXA = /^[a-z0-9][a-z0-9-]{1,39}$/;
/** Uma consulta a mais de tantos dias de hoje (para trás ou para frente) não entra na lista: data assim é erro de cadastro, não consulta. */
export const AG_LIMITE_DIAS = 120;
/**
 * Sem a hora em que a franquia LANÇOU o desmarque (a ficha do paciente não a traz), «remarcou para antes» se lê assim: outra CONSULTA de pé ou atendida nos
 * tantos dias antes da falta já basta para não chamar a pessoa de faltosa. Na dúvida, a pessoa fica fora da lista.
 */
export const DIAS_DE_REMARCACAO_PARA_ANTES = 14;
/** O padrão da janela do CONF (hoje e os próximos dias). */
export const CONF_DIAS_PADRAO = 2;

export const refDaCarga = (dia: string): string => {
  if (!DATA.test(dia)) throw new Error(`dia inválido: ${dia}`);
  return `carga:${dia}`;
};

/** Data que existe no calendário (2026-02-30 não). */
export function dataReal(s: string): boolean {
  if (!DATA.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** `AAAA-MM-DDTHH:MM` de verdade: data que existe, hora 00–23, minuto 00–59. */
export function agValido(ag: string | null | undefined): ag is string {
  if (typeof ag !== 'string' || !AG.test(ag) || !dataReal(ag.slice(0, 10))) return false;
  return Number(ag.slice(11, 13)) <= 23 && Number(ag.slice(14, 16)) <= 59;
}

const diasEntre = (de: string, ate: string): number => Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000);

/** Agora, no fuso da unidade, como `AAAA-MM-DDTHH:MM` (a mesma régua do `ag`, comparável como texto). */
export function agoraNoFuso(agora: Date, tz: string): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(agora);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}`;
}

/**
 * Só dígitos com o 55 na frente. Vale telefone brasileiro: DDD de 11 a 99 e, com 11 dígitos, celular (começa em 9); 10 e 11 dígitos ganham o 55, 12 e 13 já
 * têm de começar em 55. Qualquer outra coisa (estrangeiro, lixo) não é telefone da lista: null.
 */
export function telefoneDaLista(bruto: string | null | undefined): string | null {
  // zero de tronco («011 99999-9999», «+55 011…») é comum em cadastro manual: sai antes de contar os dígitos
  const d = String(bruto ?? '').replace(/\D+/g, '').replace(/^0+/, '').replace(/^550+/, '55');
  let local: string;
  if (d.length === 10 || d.length === 11) local = d;
  else if ((d.length === 12 || d.length === 13) && d.startsWith('55')) local = d.slice(2);
  else return null;
  const ddd = Number(local.slice(0, 2));
  if (ddd < 11 || ddd > 99) return null;
  if (local.length === 11 && local[2] !== '9') return null;
  if (local.length === 10 && !/[2-9]/.test(local[2]!)) return null;
  return `55${local}`;
}

/**
 * As formas em que o MESMO celular pode estar escrito em outro cadastro: com e sem o nono dígito (87% dos contatos do Kommo destas unidades têm 12 dígitos, SEM o 9; a franquia
 * grava com ele). Entra o telefone da lista (55 + DDD + número) e saem as formas dele, a dele primeiro, sempre com o 55. Fixo (começa em 2 a 5) só tem uma forma.
 */
export function variantesDoTelefone(t: string): string[] {
  const ddd = t.slice(2, 4);
  const resto = t.slice(4);
  const formas = [t];
  if (resto.length === 9 && resto[0] === '9') formas.push(`55${ddd}${resto.slice(1)}`);
  else if (resto.length === 8 && /[6-9]/.test(resto[0]!)) formas.push(`55${ddd}9${resto}`);
  return formas;
}

/** Chave de comparação de telefone: DDD + os 8 últimos dígitos (cobre celular com e sem o 9; DDD diferente é outro telefone). */
export const chaveDoTelefone = (t: string): string => `${t.slice(2, 4)}${t.slice(-8)}`;

/** O nome como a recepção lê: sem o «IA-» / «N-» que a franquia põe em quem nasceu pela IA; vazio = «Paciente (sem nome)». */
export function nomeParaExibir(nome: string | null | undefined): string {
  return String(nome ?? '').replace(/^\s*(IA|N)\s*-\s*/i, '').trim() || 'Paciente (sem nome)';
}

/** O primeiro nome, sem acento nem caixa e sem o «IA-» / «N-» que a franquia põe em quem nasceu pela IA; vazio = sem nome. */
export function primeiroNomeNormalizado(nome: string | null | undefined): string {
  const limpo = String(nome ?? '').replace(/^\s*(IA|N)\s*-\s*/i, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  return limpo.split(/[^a-z0-9]+/).find((x) => x.length > 0) ?? '';
}

// ── as regras da franquia (puras: recebem a agenda da pessoa e devolvem a decisão) ────────────────

/** Consulta de pé: marcada, confirmada ou remarcada (a franquia muda a data no próprio registro e põe REMARCADO: a pessoa vem NAQUELA data). */
const DE_PE: ReadonlySet<number> = new Set([SPINE_STATUS.AGENDADO, SPINE_STATUS.CONFIRMADO, SPINE_STATUS.REMARCADO]);
/** A pessoa «voltou» a ter relação com a clínica: horário de pé ou atendida. */
const COM_CONSULTA: ReadonlySet<number> = new Set([...DE_PE, SPINE_STATUS.ATENDIDO]);

/** A PRÓXIMA consulta futura da pessoa (avaliação ou retorno, de pé, depois de agora), ou null. Só ela: nunca a segunda, nunca a de sessão. */
export function proximaConsultaFutura(agenda: ReadonlyArray<AgendamentoDaPessoa>, agoraLocal: string): string | null {
  const futuras = agenda
    .filter((s) => s.idStatus !== null && DE_PE.has(s.idStatus) && ehConsulta({ categoryName: s.categoria }) && agValido(s.ag) && s.ag > agoraLocal)
    .map((s) => s.ag as string)
    .sort();
  return futuras[0] ?? null;
}

/** A pessoa tem QUALQUER horário futuro de pé (consulta OU sessão, de qualquer categoria)? Quem tem não é resgate: já está marcada. */
export function temHorarioFuturoMarcado(agenda: ReadonlyArray<AgendamentoDaPessoa>, agoraLocal: string): boolean {
  return agenda.some((s) => s.idStatus !== null && DE_PE.has(s.idStatus) && agValido(s.ag) && s.ag > agoraLocal);
}

export interface Falta {
  idSchedule: number | null;
  /** a categoria da consulta que faltou (a «mesma» categoria é o que distingue remarcação de avaliação → retorno) */
  categoria: string | null;
  ag: string;
  /** o dia da falta */
  df: string;
}

/** A falta mais recente: consulta (avaliação ou retorno) com status «não compareceu», já passada. Desmarcação NÃO é falta aqui (ver o PR). */
export function ultimaFalta(agenda: ReadonlyArray<AgendamentoDaPessoa>, agoraLocal: string): { falta: Falta | null; futura: boolean } {
  const faltas = agenda.filter((s) => s.idStatus === SPINE_STATUS.NAO_COMPARECEU && ehConsulta({ categoryName: s.categoria }) && agValido(s.ag));
  const passadas = faltas.filter((s) => (s.ag as string) <= agoraLocal).sort((a, b) => (b.ag as string).localeCompare(a.ag as string));
  const s = passadas[0];
  if (!s) return { falta: null, futura: faltas.length > 0 };
  return { falta: { idSchedule: s.idSchedule, categoria: s.categoria, ag: s.ag as string, df: (s.ag as string).slice(0, 10) }, futura: false };
}

/**
 * A pessoa compareceu depois da falta, ou remarcou (inclusive PARA ANTES)? Então a falta antiga não é falta.
 *  - compareceu / tem horário depois: qualquer outro agendamento (consulta ou sessão) de pé ou atendido, a partir do horário da falta;
 *  - remarcou para antes: outra consulta DA MESMA CATEGORIA de pé ou atendida, mesmo que anterior à falta, até `DIAS_DE_REMARCACAO_PARA_ANTES` dias antes dela.
 *    (a mesma categoria é o que separa a remarcação do fluxo normal: avaliação atendida dias antes de um RETORNO que faltou NÃO apaga a falta do retorno.)
 */
export function voltouDepoisDaFalta(agenda: ReadonlyArray<AgendamentoDaPessoa>, falta: Falta): 'compareceu' | 'remarcou' | null {
  const limiteAntes = `${somarDias(falta.df, -DIAS_DE_REMARCACAO_PARA_ANTES)}T00:00`;
  for (const o of agenda) {
    if ((o.idSchedule !== null && o.idSchedule === falta.idSchedule) || o.idStatus === null || !COM_CONSULTA.has(o.idStatus) || !agValido(o.ag)) continue;
    if (o.ag >= falta.ag) return 'compareceu';
    if (ehConsulta({ categoryName: o.categoria }) && normalizar(o.categoria) === normalizar(falta.categoria) && o.ag >= limiteAntes) return 'remarcou';
  }
  return null;
}

/** O «agora» da unidade: a hora (`AAAA-MM-DDTHH:MM`) e o dia. Quem coleta e quem monta usam a MESMA régua. */
export function relogioDaUnidade(agora: Date, tz: string): { agoraLocal: string; hojeLocal: string } {
  const agoraLocal = agoraNoFuso(agora, tz);
  return { agoraLocal, hojeLocal: agoraLocal.slice(0, 10) };
}

export type DecisaoDaFranquia = { ok: true; ag: string; df?: string } | { ok: false; descarte: Descarte };

/**
 * A decisão de CONF e FALTOU a partir da agenda da pessoa (regras 2, 3, 4 e 6 da Suzanne). É a MESMA que `montarLista` aplica; a coleta a usa ANTES de gastar vaga,
 * para quem a regra ia descartar (voltou, fora da janela, sem falta) não ocupar o lugar de quem vai entrar.
 */
export function decidirDaFranquia(
  origem: Origem, agenda: ReadonlyArray<AgendamentoDaPessoa> | null | undefined, ctx: { agoraLocal: string; hojeLocal: string; confDias: number },
): DecisaoDaFranquia {
  if (!agenda || agenda.length === 0) return { ok: false, descarte: 'sem-ag' };
  if (ORIGENS[origem].g === 'CONF') {
    const ag = proximaConsultaFutura(agenda, ctx.agoraLocal);
    if (!ag) return { ok: false, descarte: 'sem-ag' };
    const dias = diasEntre(ctx.hojeLocal, ag.slice(0, 10));
    if (Math.abs(dias) > AG_LIMITE_DIAS) return { ok: false, descarte: 'ag-longe' };
    if (dias > ctx.confDias) return { ok: false, descarte: 'conf-fora-da-janela' };
    return { ok: true, ag };
  }
  const { falta, futura } = ultimaFalta(agenda, ctx.agoraLocal);
  if (!falta) return { ok: false, descarte: futura ? 'faltou-futuro' : 'sem-ag' };
  if (!dataReal(falta.df)) return { ok: false, descarte: 'data-invalida' };
  if (Math.abs(diasEntre(ctx.hojeLocal, falta.df)) > AG_LIMITE_DIAS) return { ok: false, descarte: 'ag-longe' };
  if (voltouDepoisDaFalta(agenda, falta)) return { ok: false, descarte: 'voltou' };
  return { ok: true, ag: falta.ag, df: falta.df };
}

// ── a montagem ────────────────────────────────────────────────────────────────────────────────

export interface EntradaDaMontagem {
  /** AAAA-MM-DD de hoje em Brasília: é o `dt` de toda a lista */
  hoje: string;
  /** o relógio: de quando é «já passou» */
  agora: Date;
  /** o fuso da unidade (o do `ag`); sem ele, o de Brasília */
  tz?: string;
  candidatos: ReadonlyArray<Candidato>;
  /** teto dos grupos de resgate (A, B, C e FALTOU) */
  maximo?: number;
  /** teto do CONF (conta à parte: a confirmação do dia não pode sumir por causa do resgate, nem o contrário) */
  maximoConf?: number;
  /** o CONF só vai até hoje + isto (dias); mais longe é a mesma consulta, mas de outro dia: não é desta lista */
  confDias?: number;
  /** `chaveDaJanela(k, g)` de quem esteve na lista desta unidade dentro de `JANELA_SEM_REPETIR_DIAS`: não entra de novo no mesmo tipo de lista (o filtro roda ANTES do teto, para a gente nova ocupar a vaga) */
  jaListados?: ReadonlySet<string>;
}

const kValido = (k: string): boolean => K_KOMMO.test(k) || K_CRM.test(k);

interface Preparado {
  c: Candidato;
  ag?: string;
  df?: string;
}

/**
 * Monta a lista: aplica as regras da Suzanne (sem `ag` válido não é CONF nem FALTOU; CONF = a próxima consulta futura; remarcou ou compareceu não é FALTOU;
 * quem pediu para não ser chamado não vai), tira repetidos (mesmo id, ou mesmo telefone E mesmo primeiro nome — quem tem duas origens fica com a de maior
 * prioridade), ordena (prioridade da origem; CONF pela hora da consulta; o resto pelo fato mais recente), corta no teto e escreve o corpo do painel.
 * Candidato com `k` fora do formato (nome, id interno…) é recusado: LANÇA, porque isso é bug de quem coletou, e uma lista com chave errada não se corrige depois.
 * `ag`/`df` que a franquia entregou torto NÃO lança: a pessoa só não vai (regra 6) e é contada.
 */
export function montarLista(e: EntradaDaMontagem): { corpo: CorpoDaLista; contagens: ContagensDaLista } {
  const maximo = Math.max(1, e.maximo ?? MAXIMO_PADRAO);
  const maximoConf = Math.max(1, e.maximoConf ?? MAXIMO_PADRAO);
  const confDias = Math.min(AG_LIMITE_DIAS, Math.max(0, e.confDias ?? CONF_DIAS_PADRAO));
  if (!dataReal(e.hoje)) throw new Error(`dia inválido: ${e.hoje}`);
  const { agoraLocal, hojeLocal } = relogioDaUnidade(e.agora, e.tz ?? FUSO_DA_CARGA);
  for (const c of e.candidatos) {
    if (!kValido(c.k)) throw new Error(`chave de origem inválida na lista (${c.origem}): só id do Kommo ou crm:<id>`);
    if (!DATA.test(c.dt)) throw new Error(`data inválida na lista (${c.origem}): ${c.dt}`);
  }
  const descartes = Object.fromEntries(DESCARTES.map((d) => [d, 0])) as Record<Descarte, number>;
  const jaListados = e.jaListados ?? new Set<string>();
  let jaListadosFora = 0;

  // 1. as regras da franquia: só passa quem tem `ag` (e `df`) que a franquia confirma
  const preparados: Preparado[] = [];
  for (const c of e.candidatos) {
    if (c.naoChamar) {
      descartes.bloqueado++;
      continue;
    }
    const g = ORIGENS[c.origem].g;
    // já esteve nesta lista, do mesmo tipo (resgate, CONF ou FALTOU) e, no CONF e no FALTOU, para a MESMA consulta, dentro da janela: fica de fora (antes do teto, para quem é novo ocupar a vaga)
    if (g !== 'CONF' && g !== 'FALTOU') {
      if (jaListados.has(chaveDaJanela(c.k, g))) {
        jaListadosFora++;
        continue;
      }
      preparados.push({ c });
      continue;
    }
    const d = decidirDaFranquia(c.origem, c.agenda, { agoraLocal, hojeLocal, confDias });
    if (!d.ok) {
      descartes[d.descarte]++;
      continue;
    }
    if (jaListados.has(chaveDaJanela(c.k, g, d.ag))) {
      jaListadosFora++;
      continue;
    }
    preparados.push({ c, ag: d.ag, ...(d.df ? { df: d.df } : {}) });
  }

  const ordenados = [...preparados].sort((a, b) => {
    const por = ORIGENS[a.c.origem].ordem - ORIGENS[b.c.origem].ordem;
    if (por) return por;
    if (a.ag && b.ag && a.c.origem === 'confirmar' && a.ag !== b.ag) return a.ag < b.ag ? -1 : 1; // o CONF mais cedo primeiro
    return (a.c.dt < b.c.dt ? 1 : a.c.dt > b.c.dt ? -1 : 0) || (a.c.k < b.c.k ? -1 : a.c.k > b.c.k ? 1 : 0);
  });

  // 2. repetidos e teto
  const ks = new Set<string>();
  /** telefone → primeiros nomes de quem já entrou com ele */
  const telefones = new Map<string, Set<string>>();
  const itens: Array<{ lead: LeadDaLista; p: Preparado }> = [];
  let repetidos = 0;
  let cortados = 0;
  let telefoneCompartilhado = 0;
  let noCorteConf = 0;
  let noCorteResgate = 0;
  for (const p of ordenados) {
    const c = p.c;
    const t = telefoneDaLista(c.telefone);
    const nome1 = primeiroNomeNormalizado(c.nome);
    const chave = t ? chaveDoTelefone(t) : null;
    const jaComEsteTelefone = chave ? telefones.get(chave) : undefined;
    // A MESMA pessoa: o mesmo id de origem, ou o mesmo telefone COM o mesmo primeiro nome (o cartão do Kommo e o cadastro da franquia de quem é a mesma pessoa).
    // Mesmo telefone e nome diferente é outra pessoa (mãe e filho no mesmo número): as duas ficam, e a lista só conta o compartilhamento.
    if (ks.has(c.k) || (jaComEsteTelefone && nome1 !== '' && jaComEsteTelefone.has(nome1))) {
      repetidos++;
      continue;
    }
    ks.add(c.k);
    if (chave) {
      if (jaComEsteTelefone) telefoneCompartilhado++;
      const nomes = jaComEsteTelefone ?? new Set<string>();
      if (nome1) nomes.add(nome1);
      telefones.set(chave, nomes);
    }
    const o = ORIGENS[c.origem];
    const conf = o.g === 'CONF';
    if (conf ? noCorteConf >= maximoConf : noCorteResgate >= maximo) {
      cortados++;
      continue;
    }
    if (conf) noCorteConf++;
    else noCorteResgate++;
    itens.push({ p, lead: { k: c.k, g: o.g, n: nomeParaExibir(c.nome), ...(t ? { t } : {}), dt: e.hoje, ...(p.ag ? { ag: p.ag } : {}), ...(p.df ? { df: p.df } : {}), a: o.acao } });
  }

  const corpoDe = (): CorpoDaLista => ({ leads: itens.map((i) => i.lead) });
  const bytesDe = (): number => Buffer.byteLength(JSON.stringify(corpoDe()), 'utf8');
  // o painel carrega a linha inteira: se passou do tamanho, corta o fim (as de menor prioridade) e conta como cortado
  while (itens.length > 1 && bytesDe() > TAMANHO_MAXIMO_DO_CORPO) {
    itens.pop();
    cortados++;
  }
  const porOrigem: Record<Origem, number> = { confirmar: 0, 'fechou-nao-iniciou': 0, 'lead-perdido': 0, 'nao-compareceu': 0, 'avaliou-nao-fechou': 0, 'lead-semana': 0 };
  const porGrupo: Record<GrupoDaLista, number> = { CONF: 0, FALTOU: 0, A: 0, B: 0, C: 0 };
  for (const i of itens) {
    porOrigem[i.p.c.origem]++;
    porGrupo[i.lead.g]++;
  }
  const corpo = corpoDe();
  const comTelefone = corpo.leads.filter((l) => l.t).length;
  return {
    corpo,
    contagens: {
      porOrigem, porGrupo, total: corpo.leads.length, comTelefone, semTelefone: corpo.leads.length - comTelefone, repetidos, cortados, jaListados: jaListadosFora, telefoneCompartilhado,
      descartes, bytes: bytesDe(), auditoria: auditar(itens, agoraLocal, hojeLocal, jaListados),
    },
  };
}

/**
 * A conferência do que SAIU (não do que a coleta achou que fez): tudo aqui tem de dar zero. Se um dia der diferente de zero, é bug nas regras — e o seco,
 * que só tem totais, mostra sem que ninguém precise abrir nome nem telefone.
 */
function auditar(itens: ReadonlyArray<{ lead: LeadDaLista; p: Preparado }>, agoraLocal: string, hojeLocal: string, jaListados: ReadonlySet<string>): AuditoriaDaLista {
  const a: AuditoriaDaLista = { semAgDfDataValida: 0, agMaisDe120Dias: 0, confPassada: 0, repetidos: 0, bloqueadosNaLista: 0, faltouDeQuemVoltou: 0, jaListadosNaLista: 0 };
  const ks = new Set<string>();
  const pessoas = new Set<string>();
  for (const { lead: l, p } of itens) {
    const exigeAg = l.g === 'CONF' || l.g === 'FALTOU';
    if (!dataReal(l.dt) || (exigeAg && !agValido(l.ag)) || (l.g === 'FALTOU' && (!l.df || !dataReal(l.df))) || (l.ag && !agValido(l.ag))) a.semAgDfDataValida++;
    if (agValido(l.ag) && Math.abs(diasEntre(hojeLocal, l.ag.slice(0, 10))) > AG_LIMITE_DIAS) a.agMaisDe120Dias++;
    if (l.g === 'CONF' && (!agValido(l.ag) || l.ag <= agoraLocal)) a.confPassada++;
    if (p.c.naoChamar) a.bloqueadosNaLista++;
    if (jaListados.has(chaveDaJanela(l.k, l.g, l.ag))) a.jaListadosNaLista++;
    if (l.g === 'FALTOU' && l.ag && l.df && p.c.agenda && voltouDepoisDaFalta(p.c.agenda, { ...(ultimaFalta(p.c.agenda, agoraLocal).falta ?? { idSchedule: null, categoria: null }), ag: l.ag, df: l.df })) a.faltouDeQuemVoltou++;
    // a mesma régua da montagem: sem primeiro nome não há como dizer «mesma pessoa» (duas famílias sem nome no mesmo número não são repetição)
    const nome1 = primeiroNomeNormalizado(p.c.nome);
    const pessoa = l.t && nome1 ? `${chaveDoTelefone(l.t)}|${nome1}` : null;
    if (ks.has(l.k) || (pessoa && pessoas.has(pessoa))) a.repetidos++;
    ks.add(l.k);
    if (pessoa) pessoas.add(pessoa);
  }
  return a;
}

/** Os códigos de `fora` que são «pediu para não ser chamado» (etiqueta, opt-out, motivo de perda encerrado — no cartão e nos outros cartões da pessoa). */
export const CODIGOS_DE_BLOQUEIO = ['nao-contatar', 'opt-out', 'motivo-morto', 'motivo-nativo-desconhecido', 'outro-cartao-nao-quer', 'cartao-nao-quer'] as const;

/** Quantas pessoas a coleta retirou por pedido de não contato: o bloqueio REAL (a auditoria da lista só prova que nenhum ficou). */
export function bloqueiosRetirados(fora: Readonly<Record<string, number>> | null | undefined): number {
  return CODIGOS_DE_BLOQUEIO.reduce((n, c) => n + (fora?.[c] ?? 0), 0);
}

/** Os totais que o seco escreve no log e no banco do agente: números, nunca nome nem telefone. */
export function totaisDoSeco(c: ContagensDaLista, extras: { fora?: Readonly<Record<string, number>>; agendas?: { tentados: number; falhas: number } | null } = {}): Record<string, number> {
  return {
    linhas: c.total, comTelefone: c.comTelefone, conf: c.porGrupo.CONF, faltou: c.porGrupo.FALTOU,
    semAgDfDataValida: c.auditoria.semAgDfDataValida, agMaisDe120Dias: c.auditoria.agMaisDe120Dias, confPassada: c.auditoria.confPassada,
    repetidos: c.auditoria.repetidos, bloqueadosNaLista: c.auditoria.bloqueadosNaLista, bloqueadosRetirados: bloqueiosRetirados(extras.fora),
    faltouDeQuemVoltou: c.auditoria.faltouDeQuemVoltou, jaListadosNaLista: c.auditoria.jaListadosNaLista, jaListadosFora: c.jaListados, agendasLidas: extras.agendas?.tentados ?? 0, agendasComFalha: extras.agendas?.falhas ?? 0, bytes: c.bytes,
  };
}

/**
 * O motivo de uma falha, que vai para o banco do agente (texto livre que quem confere o seco lê em SQL) e para o log. Mensagem de banco repete a LINHA
 * que falhou («Failing row contains (…)»), e a linha da lista tem nome e telefone de paciente: corta daí em diante e apaga qualquer sequência longa de dígitos.
 */
export function motivoSeguro(err: unknown, limite = 200): string {
  const bruto = err instanceof Error ? err.message : String(err ?? 'falhou');
  const sem = bruto.split(/Failing row|DETAIL:|Detail:/)[0]!.replace(/\d{8,}/g, '…').replace(/\s+/g, ' ').trim();
  return (sem || 'falhou').slice(0, limite);
}

// ── a linha do RH ─────────────────────────────────────────────────────────────────────────────

export interface LinhaDoRh {
  unidade: string;
  paciente: string;
  ref: string;
  tipo: typeof TIPO_NO_RH;
  observacao: string;
  autor: string;
}

/** A linha de `pac_contato`: 1 por unidade e dia. `paciente` (NOT NULL no RH) leva o rótulo fixo da lista, como pede o formato novo. */
export function linhaDoRh(unidadeDoCaixa: string, hoje: string, corpo: CorpoDaLista): LinhaDoRh {
  if (!SLUG_DO_CAIXA.test(unidadeDoCaixa)) throw new Error('slug da unidade do Caixa inválido');
  return {
    unidade: unidadeDoCaixa,
    paciente: PACIENTE_DA_LISTA,
    ref: refDaCarga(hoje),
    tipo: TIPO_NO_RH,
    observacao: JSON.stringify(corpo),
    autor: AUTOR_NO_RH,
  };
}

// ── o mapa de unidades (slug do CRM → slug do Caixa) ──────────────────────────────────────────

export interface UnidadeDoCaixa {
  slug: string;
  crm_slug: string | null;
  nome?: string | null;
  ativo?: boolean | null;
}

/**
 * `caixa_unidades` do RH: slug do CRM (`doutor-hernia-porto`) → slug do Caixa (`porto`). É o do Caixa que vai em `pac_contato.unidade`, porque a
 * regra de acesso do painel (`caixa_pode(unidade)`) olha ele: a lista de 26/11 saiu `portonacional` e o login de Porto não a via.
 * Só entra unidade ativa, com `crm_slug`, e slug dos dois lados num formato seguro. CRM sem Caixa não está no mapa: o worker pula (nunca adivinha).
 */
export function mapaDeUnidades(linhas: ReadonlyArray<UnidadeDoCaixa>): Map<string, { slug: string; nome: string }> {
  const m = new Map<string, { slug: string; nome: string }>();
  const ambiguos = new Set<string>();
  for (const l of linhas) {
    const crm = String(l.crm_slug ?? '').trim();
    const slug = String(l.slug ?? '').trim();
    if (l.ativo === false || !crm || !SLUG_DO_CAIXA.test(slug) || !SLUG_DO_CAIXA.test(crm)) continue;
    // dois (ou mais) Caixas para o mesmo CRM: ambíguo PARA SEMPRE, ninguém recebe (melhor sem lista do que na unidade errada)
    if (ambiguos.has(crm) || m.has(crm)) {
      ambiguos.add(crm);
      m.delete(crm);
      continue;
    }
    m.set(crm, { slug, nome: String(l.nome ?? '').trim() || slug });
  }
  return m;
}

// ── o relógio ─────────────────────────────────────────────────────────────────────────────────

/** Hoje (AAAA-MM-DD) e a hora em Brasília. */
export function diaEHoraDeBrasilia(agora: Date): { dia: string; hora: number } {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO_DA_CARGA, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(agora);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return { dia: `${g('year')}-${g('month')}-${g('day')}`, hora: Number(g('hour')) };
}

/** É hora da carga? Das 07:00 às 12:00 de Brasília (a janela longa é para o servidor que estava fora às 07:00 e para a nova tentativa depois de uma falha). */
export function horaDaCarga(agora: Date): boolean {
  const { hora } = diaEHoraDeBrasilia(agora);
  return hora >= HORA_DA_CARGA && hora < HORA_LIMITE_DA_CARGA;
}
