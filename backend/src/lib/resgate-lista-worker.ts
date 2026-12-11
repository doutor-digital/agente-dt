/**
 * LISTA DE RESGATE diária — o worker (01/12/2026). Todo dia, das 07:00 às 12:00 de Brasília, monta a lista de cada unidade
 * (`resgate-lista-fontes.ts` lê, `resgate-lista.ts` decide) e:
 *  - «só no papel» (seco, o padrão): guarda a lista em `resgate_lista_dia` (modo `seco`) do banco do agente e NÃO escreve nada no RH;
 *  - ligado: grava UMA linha por unidade e dia em `pac_contato` do RH (`tipo='resgate_lista'`, `ref='carga:AAAA-MM-DD'`), sem duplicar ao repetir.
 *
 * Chave `resgate-lista` (RESGATE_LISTA_SLUGS; a tela de Automações liga por unidade). Fora da lista do `.env` e sem linha na tela vale «só no papel»
 * (`quandoVazio: 'seco'`): decide e guarda, não escreve no RH. «Ligado» exige ter passado pelo seco (`exigeSecoAntes`) e é por unidade.
 *
 * Quem conferir o seco lê, no banco do agente:  select unidade, dia, situacao, contagens, json from resgate_lista_dia where modo = 'seco' order by dia desc, unidade;
 * Só os TOTAIS (sem nome nem telefone):  select unidade, dia, situacao, contagens->'total' linhas, contagens->'comTelefone' com_tel, contagens->'porGrupo' grupos, contagens->'auditoria' zeros, contagens->'descartes' descartes, contagens->'bytes' bytes from resgate_lista_dia where modo = 'seco' order by dia desc, unidade;
 * (`auditoria` tem de ser tudo ZERO; o log da rodada leva os mesmos totais.) O formato da linha é o da tela nova: {"leads":[{k,g,n,t,dt,ag,df,d,u,a}]}, g = CONF|FALTOU|A|B|C.
 *
 * Uma lista por unidade, dia e modo: o dia é reivindicado no banco (único por unidade+dia+modo) ANTES de ler as origens, então repetir a rodada, reiniciar o
 * servidor ou ter dois processos não monta nem grava duas vezes. Falha leva a nova tentativa depois de 30 min (até 4 vezes por dia e por
 * unidade, dentro da janela das 07h às 12h); resposta incerta do RH vira `incerto` e a próxima tentativa CONFERE o RH antes de gravar.
 *
 * Privacidade: a lista tem nome e telefone (é o conteúdo da linha do RH) e fica só no banco do agente e no RH; o log leva SÓ contagens.
 */
import type { Unit } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { estadoDaAutomacao, estadoGravado, type Estado } from './automacoes-estado.js';
import { createKommoClient, type KommoLead } from '../services/kommo.service.js';
import { SpineService, somarDias } from '../services/spine.service.js';
import { contaDoKommo, grupoDaUnidade } from './crm-compartilhado.js';
import { camposDaConta, carregarFunis, idClientDoCartao } from './franquia-sync-worker.js';
import {
  AG_LIMITE_DIAS, CONF_DIAS_PADRAO, ID_RESGATE_LISTA, chaveDaJanela, JANELA_SEM_REPETIR_DIAS, MAXIMO_PADRAO, ORIGENS, diaEHoraDeBrasilia, refDaCarga, horaDaCarga, linhaDoRh, mapaDeUnidades, montarLista, FUSO_DA_CARGA,
  bloqueiosRetirados, motivoSeguro, totaisDoSeco, type ContagensDaLista, type CorpoDaLista,
} from './resgate-lista.js';
import { coletar, type Coleta, type FranquiaDaLista, type IdClientDoCartao, type KommoDaLista } from './resgate-lista-fontes.js';
import { GravacaoIncerta, rhDoPainel, type RhDaLista } from './resgate-lista-rh.js';

const INTERVALO_MS = 10 * 60_000;
const PRIMEIRA_MS = 5 * 60_000;
/** «Gravando» há mais que isto: o processo caiu no meio (deploy, queda). */
const PRESO_GRAVANDO_MS = 15 * 60_000;
/** Falhas por unidade e dia (cada uma espera `ESPERA_ENTRE_TENTATIVAS_MS` antes da próxima, para a janela das 07h às 12h valer de verdade). */
const TENTATIVAS_POR_DIA = 4;
const ESPERA_ENTRE_TENTATIVAS_MS = 30 * 60_000;
/** Depois de tantas falhas da MESMA fonte (franquia ou Kommo), a lista sai sem o que ela daria (com o aviso nas contagens). */
const FALHAS_ATE_TOLERAR = 2;
const PAUSA_ENTRE_UNIDADES_MS = 1_000;

/** O seco PADRÃO vale só para as unidades Doutor Hérnia (os campos e etapas do Kommo são os delas). Outro crm_slug (ex.: `default`, o Instituto Trauma, Kommo de outro cliente) só roda se alguém a ligou à mão (tela ou `.env`). */
export const ehDoutorHernia = (slug: string): boolean => slug.startsWith('doutor-hernia-');

export function estadoDaLista(slug: string, raw: string | undefined = process.env.RESGATE_LISTA_SLUGS): Estado {
  const estado = estadoDaAutomacao(slug, ID_RESGATE_LISTA, raw);
  if (estado === 'seco' && !ehDoutorHernia(slug) && estadoGravado(slug, ID_RESGATE_LISTA) === null) return 'desligado';
  return estado;
}

export interface Limites {
  maximo: number;
  confDias: number;
  dias: number;
}

let avisouDias = false;

/** `RESGATE_LISTA_MAX` (padrão 150, de 10 a 300; vale para o resgate e, à parte, para o CONF), `RESGATE_LISTA_CONF_DIAS` (padrão 2, de 1 a 30) e `RESGATE_LISTA_DIAS` (padrão 90, de 7 a 120: a lista não leva `ag` a mais de 120 dias). */
export function limitesDaLista(env: Partial<NodeJS.ProcessEnv> = process.env): Limites {
  const num = (v: string | undefined, padrao: number, min: number, max: number): number => {
    const n = Number(String(v ?? '').replace(/^['"]|['"]$/g, '').trim());
    return Number.isInteger(n) && n >= min && n <= max ? n : padrao;
  };
  // acima de 120 dias a lista não leva `ag` (erro de cadastro): vale 120 e o log AVISA (voltar a 90 calado esconderia que o ajuste não pegou)
  const dias = num(env.RESGATE_LISTA_DIAS, 90, 7, 365);
  if (dias > AG_LIMITE_DIAS && !avisouDias) {
    avisouDias = true; // uma vez por processo, não a cada rodada e unidade
    logger.warn({ pedido: dias, vale: AG_LIMITE_DIAS }, `${ID_RESGATE_LISTA}: RESGATE_LISTA_DIAS acima de ${AG_LIMITE_DIAS} — vale ${AG_LIMITE_DIAS} (a lista não leva consulta a mais de ${AG_LIMITE_DIAS} dias)`);
  }
  return { maximo: num(env.RESGATE_LISTA_MAX, MAXIMO_PADRAO, 10, 300), confDias: num(env.RESGATE_LISTA_CONF_DIAS, CONF_DIAS_PADRAO, 1, 30), dias: Math.min(dias, AG_LIMITE_DIAS) };
}

/**
 * A TRAVA DA ORDEM DA SUZANNE («não carregue listas FALTOU/CONF em produção ainda»): chave PRÓPRIA, `RESGATE_LISTA_CONF_FALTOU` = slugs do CRM separados por vírgula, DESLIGADA por padrão.
 * Enquanto a unidade não está nela, CONF e FALTOU NUNCA vão ao RH, mesmo com a unidade em «ligado» (o seco guarda tudo, como sempre). Só slug explícito vale (nada de «todas»).
 */
export function confFaltouNoRh(slug: string, raw: string | undefined = process.env.RESGATE_LISTA_CONF_FALTOU): boolean {
  const lista = String(raw ?? '').trim().replace(/^['"]|['"]$/g, '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  return lista.includes(slug.toLowerCase());
}

// ── o armazém (banco do agente) ───────────────────────────────────────────────────────────────

/** `vazia`: a coleta correu LIMPA (sem nenhum aviso) e a unidade não tem ninguém para o RH neste dia (não é falha, não gasta as tentativas e não repete no dia). Com aviso, é `falhou`. */
export type Situacao = 'pronta' | 'gravando' | 'gravado' | 'ja_gravado' | 'falhou' | 'incerto' | 'vazia';
export type Modo = 'seco' | 'ligado';

export interface LinhaDoDia {
  id: string;
  situacao: string;
  atualizadoEm: Date;
}

export interface ArmazemDoDia {
  achar(unitId: string, dia: string, modo: Modo): Promise<LinhaDoDia | null>;
  /** cria a linha `gravando`; false = já existe (outro processo ou rodada reivindicou) */
  reivindicar(a: { unitId: string; unidade: string; dia: string; modo: Modo }): Promise<boolean>;
  /** a unidade já teve uma lista montada em seco em algum dia ANTERIOR a este? É o que «ligado» exige antes de escrever no RH (o seco de hoje, montado agora há pouco, ainda não foi conferido por ninguém) */
  temSecoPronto(unitId: string, antesDoDia: string): Promise<boolean>;
  /**
   * As `chaveDaJanela(k, g, ag)` de quem JÁ ESTEVE na lista desta unidade, no mesmo modo, entre `desdeODia` (inclusive) e `antesDoDia` (exclusive). Só conta lista que chegou a quem a lê:
   * seco = `pronta`; ligado = `gravado` e `ja_gravado` (e o corpo é o que foi ao RH, sem o CONF/FALTOU retido pela trava da Suzanne). Seco e ligado nunca se misturam:
   * ninguém viu o seco, então ele não pode esconder gente da primeira lista ligada. `incerto` e `falhou` NÃO contam (não se sabe se alguém viu; esconder por 30 dias quem ninguém viu é pior que repetir).
   */
  jaListados(unitId: string, modo: Modo, desdeODia: string, antesDoDia: string): Promise<Set<string>>;
  /** pega de volta uma linha que ficou `falhou`, `incerto` ou `gravando` velha; true = esta rodada é a dona */
  retomar(id: string, situacaoAtual: string, atualizadoEm: Date): Promise<boolean>;
  /** zera o `json` das linhas de dias anteriores a `dia` (AAAA-MM-DD); devolve quantas */
  limparCorposAntes(dia: string): Promise<number>;
  concluir(id: string, d: { situacao: Situacao; json?: CorpoDaLista; contagens?: unknown; motivo?: string | null }): Promise<void>;
}

/** As contagens de um seco do FORMATO NOVO trazem a `auditoria` das regras da Suzanne; as do formato antigo (01/12) não. */
export function secoNoFormatoNovo(contagens: unknown): boolean {
  return !!contagens && typeof contagens === 'object' && !Array.isArray(contagens) && 'auditoria' in contagens;
}

/** As chaves do filtro (id da origem + tipo da lista; nunca nome nem telefone) de uma pilha de corpos de lista; corpo que não tem o formato esperado é ignorado. */
export function chavesDasListas(corpos: ReadonlyArray<unknown>): Set<string> {
  const chaves = new Set<string>();
  for (const c of corpos) {
    const leads = c && typeof c === 'object' ? (c as { leads?: unknown }).leads : null;
    if (!Array.isArray(leads)) continue;
    for (const l of leads) {
      const o = l && typeof l === 'object' ? (l as { k?: unknown; g?: unknown; ag?: unknown }) : null;
      if (o && typeof o.k === 'string' && o.k) chaves.add(chaveDaJanela(o.k, typeof o.g === 'string' ? o.g : null, typeof o.ag === 'string' ? o.ag : null));
    }
  }
  return chaves;
}

export const armazemDoDia: ArmazemDoDia = {
  async achar(unitId, dia, modo) {
    return prisma.resgateListaDia.findUnique({ where: { unitId_dia_modo: { unitId, dia, modo } }, select: { id: true, situacao: true, atualizadoEm: true } });
  },
  async reivindicar(a) {
    try {
      await prisma.resgateListaDia.create({ data: { unitId: a.unitId, unidade: a.unidade, dia: a.dia, modo: a.modo, situacao: 'gravando' } });
      return true;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return false;
      throw err;
    }
  },
  async temSecoPronto(unitId, antesDoDia) {
    // só vale o seco NO FORMATO NOVO (as contagens dele trazem a `auditoria`): o seco do formato antigo, de 01/12, não passou pelas regras de CONF/FALTOU
    const secos = await prisma.resgateListaDia.findMany({ where: { unitId, modo: 'seco', situacao: 'pronta', dia: { lt: antesDoDia } }, select: { contagens: true }, orderBy: { dia: 'desc' }, take: 30 });
    return secos.some((x) => secoNoFormatoNovo(x.contagens));
  },
  async jaListados(unitId, modo, desdeODia, antesDoDia) {
    const linhas = await prisma.resgateListaDia.findMany({
      where: { unitId, modo, situacao: { in: modo === 'seco' ? ['pronta'] : ['gravado', 'ja_gravado'] }, dia: { gte: desdeODia, lt: antesDoDia }, json: { not: Prisma.DbNull } },
      select: { json: true },
    });
    return chavesDasListas(linhas.map((l) => l.json));
  },
  async retomar(id, situacaoAtual, atualizadoEm) {
    // só vale se NINGUÉM mexeu na linha desde que ela foi lida (situação e hora iguais): duas rodadas não retomam a mesma linha
    const r = await prisma.resgateListaDia.updateMany({ where: { id, situacao: situacaoAtual, atualizadoEm }, data: { situacao: 'gravando', motivo: null } });
    return r.count === 1;
  },
  async limparCorposAntes(dia) {
    return (await prisma.resgateListaDia.updateMany({ where: { dia: { lt: dia }, json: { not: Prisma.DbNull } }, data: { json: Prisma.DbNull } })).count;
  },
  async concluir(id, d) {
    await prisma.resgateListaDia.update({
      where: { id },
      data: {
        situacao: d.situacao,
        ...(d.json ? { json: d.json as unknown as Prisma.InputJsonValue } : {}),
        ...(d.contagens ? { contagens: d.contagens as Prisma.InputJsonValue } : {}),
        motivo: d.motivo ?? null,
      },
    });
  },
};

/** Quanto tempo o corpo da lista (nome e telefone de paciente) fica no banco do agente; depois só ficam as contagens. */
export const DIAS_COM_O_CORPO = 45;

// O filtro «já esteve na lista» lê o corpo guardado: a janela não pode ser maior que `DIAS_COM_O_CORPO` (senão o filtro esqueceria gente antes da hora). Quem garante é o teste, não um erro na subida do servidor.

/** Limpa o `json` (nome e telefone) das linhas com mais de `DIAS_COM_O_CORPO` dias. NÃO apaga a linha: as contagens e a situação ficam. Melhor-esforço. */
export async function podarCorposAntigos(agora: Date, alvo: Pick<ArmazemDoDia, 'limparCorposAntes'> = armazemDoDia): Promise<number> {
  try {
    return await alvo.limparCorposAntes(diaEHoraDeBrasilia(new Date(agora.getTime() - DIAS_COM_O_CORPO * 86_400_000)).dia);
  } catch (err) {
    logger.warn({ err: motivoSeguro(err) }, `${ID_RESGATE_LISTA}: não consegui limpar os corpos antigos`);
    return 0;
  }
}

// ── a rodada de uma unidade ───────────────────────────────────────────────────────────────────

export interface ResumoDaCarga {
  unit: string;
  modo: Estado;
  dia: string;
  /** porque não rodou (ou parou) */
  motivo?: string;
  situacao?: Situacao;
  contagens?: ContagensDaLista;
  fora?: Record<string, number>;
  foraSemIdExato?: { avaliacao: number; exame: number } | null;
}

export interface DepsDaCarga {
  agora?: Date;
  estado?: Estado;
  env?: Partial<NodeJS.ProcessEnv>;
  /** ignora a hora da carga (só o teste e o «rodar agora» do console) */
  ignorarHorario?: boolean;
  armazem?: ArmazemDoDia;
  rh?: RhDaLista | null;
  /** slug do CRM → slug e nome no Caixa (de `caixa_unidades`); sem isto a unidade não roda */
  unidadesDoCaixa?: ReadonlyMap<string, { slug: string; nome: string }>;
  kommo?: KommoDaLista;
  franquia?: FranquiaDaLista | null;
  /** o `idClient` da franquia que o cartão já sabe; sem isto o worker monta o dele (campo «⚙ idClient» + vínculo da Sofia) */
  idClientDoCartao?: (lead: KommoLead) => Promise<IdClientDoCartao>;
  grupo?: unknown;
  funis?: Awaited<ReturnType<typeof carregarFunis>>;
  coletar?: typeof coletar;
  pausaMs?: number;
  /** intervalo mínimo entre chamadas da rotina ao Kommo (padrão 500 ms = ~2/s) */
  ritmoMs?: number;
}

/** `unidade|dia|modo` → falhas de hoje neste processo (o teto de tentativas por dia). Reiniciar o servidor zera: no pior caso são mais 3 tentativas. */
const falhasDoDia = new Map<string, number>();
/** o mesmo, só das falhas que vieram da FRANQUIA e só das do KOMMO: a tolerância é por fonte (a franquia cair não faz o Kommo passar a ser tolerado, nem o contrário) e não vale porque o RH recusou. */
const falhasDaFranquia = new Map<string, number>();
const falhasDoKommo = new Map<string, number>();
/** `unidade|dia|modo` → quando foi a última falha (a próxima tentativa espera). */
const ultimaFalha = new Map<string, number>();

export function _limparMemoriaDaCarga(): void {
  falhasDoDia.clear();
  falhasDaFranquia.clear();
  falhasDoKommo.clear();
  ultimaFalha.clear();
}

function franquiaDaUnidade(unit: Unit, dias: number): FranquiaDaLista | null {
  if (!unit.spineEnabled || !unit.spineToken) return null;
  return {
    tratamentos: () => SpineService.searchTreatments(unit, { meses: Math.ceil(dias / 30) + 1 }).then((x) => ({ ok: x.ok, erro: x.error, tratamentos: x.data?.treatments ?? [], truncada: x.data?.truncada })),
    async cliente(idClient) {
      const r = await SpineService.getClient(unit, idClient);
      if (!r.ok) throw new Error('franquia: cadastro indisponível');
      const c = r.data?.client;
      return c ? { whatsapp: c.whatsapp, agendamentos: c.schedules, tratamentos: c.treatments } : null;
    },
    agenda: (de, ate) => SpineService.searchSchedules(unit, { initialDate: de, endDate: ate, rowsPerPage: 100 }).then((x) => ({ ok: x.ok, truncada: x.data?.truncada, agendamentos: x.data?.schedules ?? [] })),
  };
}

/**
 * O `idClient` da franquia que o CARTÃO já sabe, lido de dois lugares que valem como identidade exata: o campo «⚙ idClient (franquia)» do cartão e o vínculo que a Sofia
 * gravou ao marcar (`spine_lead_links`). Se os dois existem e discordam, é dúvida: `'discordam'` (a pessoa fica de fora, com código próprio). Só LÊ.
 */
function idClientDoCartaoDaUnidade(unit: Unit, kommo: KommoDaLista): (lead: KommoLead) => Promise<IdClientDoCartao> {
  let campos: Promise<ReturnType<typeof camposDaConta>> | null = null;
  return async (lead) => {
    const lista = kommo as unknown as { listLeadCustomFields?: () => Promise<{ _embedded?: { custom_fields?: Parameters<typeof camposDaConta>[0] } } | undefined> };
    // UMA leitura dos campos por rodada, certa ou errada: se falhou, falha de novo SEM chamar o Kommo (não martelar /leads/custom_fields, que divide o limitador com a Sofia)
    campos ??= (async () => camposDaConta((await lista.listLeadCustomFields?.())?._embedded?.custom_fields ?? []))();
    const doCartao = idClientDoCartao(lead, await campos);
    const vinculo = await prisma.spineLeadLink.findUnique({ where: { unitId_kommoLeadId: { unitId: unit.id, kommoLeadId: lead.id } }, select: { spineIdClient: true } });
    const doVinculo = vinculo?.spineIdClient ?? null;
    if (doCartao && doVinculo && doCartao !== doVinculo) return 'discordam';
    return doCartao ?? doVinculo;
  };
}

function registrarFalha(chave: string, agora: Date): void {
  falhasDoDia.set(chave, (falhasDoDia.get(chave) ?? 0) + 1);
  ultimaFalha.set(chave, agora.getTime());
}

/** Uma unidade, um dia. Nunca lança. Devolve só contagens (nunca nome nem telefone). */
export async function rodarCarga(unit: Unit, deps: DepsDaCarga = {}): Promise<ResumoDaCarga> {
  const agora = deps.agora ?? new Date();
  const env = deps.env ?? process.env;
  const { dia } = diaEHoraDeBrasilia(agora);
  const modo = deps.estado ?? estadoDaLista(unit.slug, env.RESGATE_LISTA_SLUGS);
  const r: ResumoDaCarga = { unit: unit.slug, modo, dia };
  try {
    return await rodada(unit, deps, { agora, env, dia, modo }, r);
  } catch (err) {
    logger.warn({ err: motivoSeguro(err), unit: unit.slug }, `${ID_RESGATE_LISTA}: a lista de hoje falhou — tento de novo na próxima rodada`);
    return { ...r, motivo: 'falhou' };
  }
}

async function rodada(unit: Unit, deps: DepsDaCarga, ctx: { agora: Date; env: Partial<NodeJS.ProcessEnv>; dia: string; modo: Estado }, r: ResumoDaCarga): Promise<ResumoDaCarga> {
  const { agora, env, dia, modo } = ctx;
  if (modo === 'desligado') return { ...r, motivo: 'desligado' };
  if (!deps.ignorarHorario && !horaDaCarga(agora)) return { ...r, motivo: 'fora-do-horario' };
  const caixa = deps.unidadesDoCaixa?.get(unit.slug);
  if (!caixa) return { ...r, motivo: 'sem-caixa' }; // a unidade não está em caixa_unidades (ou o RH não respondeu): nunca se adivinha o slug do Caixa
  const grupo = deps.grupo !== undefined ? deps.grupo : await grupoDaUnidade(unit.id);
  if (grupo) return { ...r, motivo: 'kommo-dividido' }; // o cartão achado pode ser da outra unidade: fora desta versão
  let modoDaLinha: Modo = modo === 'ligado' ? 'ligado' : 'seco';
  if (modoDaLinha === 'ligado' && !deps.rh) return { ...r, motivo: 'sem-rh' };
  const armazem = deps.armazem ?? armazemDoDia;
  // «ligado» só depois de o seco ter rodado ao menos uma vez nesta unidade (a tela já exige; o `.env` não): a PRIMEIRA lista de uma unidade nunca vai direto ao RH —
  // sai como seco, para conferir, e o RH só recebe a partir do dia seguinte ao primeiro seco
  if (modoDaLinha === 'ligado' && !(await armazem.temSecoPronto(unit.id, dia))) {
    logger.warn({ unit: unit.slug, dia }, `${ID_RESGATE_LISTA}: unidade «ligada» sem nenhuma lista em seco antes — esta primeira sai em seco (nada vai ao RH)`);
    modoDaLinha = 'seco';
    r.motivo = 'primeira-lista-em-seco';
  }

  const chaveDeFalhas = `${unit.id}|${dia}|${modoDaLinha}`;
  if ((falhasDoDia.get(chaveDeFalhas) ?? 0) >= TENTATIVAS_POR_DIA) return { ...r, motivo: 'desistiu-por-hoje' };
  if (agora.getTime() - (ultimaFalha.get(chaveDeFalhas) ?? 0) < ESPERA_ENTRE_TENTATIVAS_MS) return { ...r, motivo: 'esperando-para-tentar-de-novo' };

  // 1. reivindicar o dia (único por unidade+dia+modo): só uma rodada, de um processo, segue
  const existente = await armazem.achar(unit.id, dia, modoDaLinha);
  let linhaId: string;
  if (!existente) {
    if (!(await armazem.reivindicar({ unitId: unit.id, unidade: caixa.slug, dia, modo: modoDaLinha }))) return { ...r, motivo: 'em-andamento' };
    linhaId = (await armazem.achar(unit.id, dia, modoDaLinha))?.id ?? '';
    if (!linhaId) return { ...r, motivo: 'em-andamento' };
  } else {
    if (['pronta', 'gravado', 'ja_gravado', 'vazia'].includes(existente.situacao)) return { ...r, motivo: 'ja-fez-hoje', situacao: existente.situacao as Situacao };
    const velho = agora.getTime() - existente.atualizadoEm.getTime() > PRESO_GRAVANDO_MS;
    if (existente.situacao === 'gravando' && !velho) return { ...r, motivo: 'em-andamento' };
    if (!(await armazem.retomar(existente.id, existente.situacao, existente.atualizadoEm))) return { ...r, motivo: 'em-andamento' };
    linhaId = existente.id;
  }

  // 2. quem já esteve na lista desta unidade na janela (fica de fora). Sem conseguir ler, a rodada FALHA e tenta de novo: lista sem o filtro repetiria as mesmas pessoas.
  let jaListados: ReadonlySet<string>;
  try {
    jaListados = await armazem.jaListados(unit.id, modoDaLinha, somarDias(dia, -JANELA_SEM_REPETIR_DIAS), dia);
  } catch (err) {
    registrarFalha(chaveDeFalhas, agora);
    logger.warn({ unit: unit.slug, dia, err: motivoSeguro(err) }, `${ID_RESGATE_LISTA}: não consegui ler as listas anteriores (filtro «já esteve na lista») — não monto a lista sem ele; tento de novo`);
    await armazem.concluir(linhaId, { situacao: 'falhou', motivo: `não li as listas anteriores: ${motivoSeguro(err)}` });
    throw err;
  }

  // 3. ler as origens e montar
  const limites = limitesDaLista(env);
  let coleta: Coleta;
  let lista: ReturnType<typeof montarLista>;
  let montagem: Omit<Parameters<typeof montarLista>[0], 'candidatos'>;
  try {
    const kommo: KommoDaLista = deps.kommo ?? createKommoClient(await contaDoKommo(unit));
    const funis = deps.funis !== undefined ? deps.funis : await carregarFunis(kommo as Parameters<typeof carregarFunis>[0]);
    coleta = await (deps.coletar ?? coletar)({
      agora, tz: FUSO_DA_CARGA, dias: limites.dias, maximo: limites.maximo, funis, kommo,
      franquia: deps.franquia !== undefined ? deps.franquia : franquiaDaUnidade(unit, limites.dias),
      confDias: limites.confDias,
      maximoConf: limites.maximo,
      // quem já esteve na lista não gasta vaga nem leitura no Kommo/franquia: a vaga é de gente nova (o `montarLista` confere de novo, no corpo pronto)
      jaListados,
      // «ligado» sem a trava da Suzanne: CONF e FALTOU não vão ao RH, então não gastam as vagas de quem vai (o seco mostra a lista completa, como ficará com a trava ligada)
      confFaltouContaVaga: modoDaLinha === 'seco' || confFaltouNoRh(unit.slug, env.RESGATE_LISTA_CONF_FALTOU),
      tzDaUnidade: unit.spineTimezone || FUSO_DA_CARGA,
      idClientDoCartao: deps.idClientDoCartao ?? idClientDoCartaoDaUnidade(unit, kommo),
      // depois de 2 falhas da MESMA fonte no dia aceita a lista sem o que ela daria (avisando nas contagens): melhor lista sem ele do que dia sem lista
      toleraFranquia: (falhasDaFranquia.get(chaveDeFalhas) ?? 0) >= FALHAS_ATE_TOLERAR,
      toleraKommo: (falhasDoKommo.get(chaveDeFalhas) ?? 0) >= FALHAS_ATE_TOLERAR,
      pausaMs: deps.pausaMs,
      ritmoMs: deps.ritmoMs,
    });
    montagem = { hoje: dia, agora, tz: unit.spineTimezone || FUSO_DA_CARGA, maximo: limites.maximo, maximoConf: limites.maximo, confDias: limites.confDias, jaListados };
    lista = montarLista({ ...montagem, candidatos: coleta.candidatos });
  } catch (err) {
    registrarFalha(chaveDeFalhas, agora);
    const fonte = err instanceof Error && err.message.startsWith('franquia:') ? falhasDaFranquia : falhasDoKommo;
    fonte.set(chaveDeFalhas, (fonte.get(chaveDeFalhas) ?? 0) + 1);
    await armazem.concluir(linhaId, { situacao: 'falhou', motivo: `não consegui montar a lista: ${motivoSeguro(err)}` });
    throw err;
  }
  const contagens: Record<string, unknown> = { ...lista.contagens, fora: coleta.fora, foraSemIdExato: coleta.foraSemIdExato, franquiaSemCartao: coleta.franquiaSemCartao ?? 0, avisos: coleta.avisos, agendas: coleta.agendas ?? null, bloqueadosRetirados: bloqueiosRetirados(coleta.fora) };
  r.contagens = lista.contagens;
  r.fora = coleta.fora;
  r.foraSemIdExato = coleta.foraSemIdExato;

  // 4. seco: guarda e acabou — nada vai ao RH
  if (modoDaLinha === 'seco') {
    await armazem.concluir(linhaId, { situacao: 'pronta', json: lista.corpo, contagens });
    // SÓ TOTAIS: nunca nome nem telefone. Os zeros da auditoria (sem ag/df/data, ag > 120 dias, CONF que já passou, repetido, bloqueado, FALTOU de quem voltou) são conferidos sobre o corpo pronto.
    logger.info({ unit: unit.slug, dia, ...totaisDoSeco(lista.contagens, { fora: coleta.fora, agendas: coleta.agendas }), descartes: lista.contagens.descartes, fora: coleta.fora, avisos: coleta.avisos }, `${ID_RESGATE_LISTA}: lista montada em seco — nada foi gravado no RH`);
    return { ...r, situacao: 'pronta' };
  }

  // 5. ligado: 1 linha no RH, conferindo antes e depois
  const rh = deps.rh!;
  // a trava da Suzanne: sem a chave da unidade, CONF e FALTOU ficam só no seco (guardado acima no `contagens`); o RH recebe o resto
  const comConfFaltou = confFaltouNoRh(unit.slug, env.RESGATE_LISTA_CONF_FALTOU);
  // Sem a chave, a lista do RH é montada SEM os candidatos CONF/FALTOU ANTES do teto: o FALTOU retido não pode comer a vaga de quem vai ser gravado.
  const listaRh = comConfFaltou ? lista : montarLista({ ...montagem, candidatos: coleta.candidatos.filter((c) => ORIGENS[c.origem].g !== 'CONF' && ORIGENS[c.origem].g !== 'FALTOU') });
  const corpoNoRh: CorpoDaLista = listaRh.corpo;
  // CONF/FALTOU retidos: contados ANTES do teto (o que a coleta achou), não do que coube na lista do seco
  const retidos = comConfFaltou ? 0 : coleta.candidatos.filter((c) => ORIGENS[c.origem].g === 'CONF' || ORIGENS[c.origem].g === 'FALTOU').length;
  // as contagens da linha «ligado» (e o resumo da rodada) são as do que VAI ao RH (a lista inteira, com CONF/FALTOU, é a do seco)
  const contagensRh: Record<string, unknown> = { ...contagens, ...listaRh.contagens, ...(retidos > 0 ? { confFaltouRetidos: retidos } : {}) };
  r.contagens = listaRh.contagens;
  if (retidos > 0) logger.info({ unit: unit.slug, dia, retidos }, `${ID_RESGATE_LISTA}: CONF e FALTOU ficaram de fora do RH (RESGATE_LISTA_CONF_FALTOU não liga esta unidade)`);
  // lista VAZIA nunca vai ao RH: o índice único (unidade+ref) queimaria o dia com uma linha sem ninguém.
  if (corpoNoRh.leads.length === 0) {
    // «vazia» (sem aviso, não é falha, não gasta tentativa, não repete no dia) SÓ quando a coleta correu limpa. Com QUALQUER aviso (funil ilegível, outros cartões sem conferir, agenda
    // da franquia que falhou…) a lista vazia pode ser a queda tolerada, não um dia sem ninguém: é «falhou» com os avisos no motivo, conta a falha e tenta de novo.
    if (coleta.avisos.length > 0) {
      registrarFalha(chaveDeFalhas, agora);
      await armazem.concluir(linhaId, { situacao: 'falhou', json: corpoNoRh, contagens: contagensRh, motivo: `lista vazia com avisos da coleta (${coleta.avisos.join(', ')}): não gravo; tento de novo`.slice(0, 300) });
      logger.warn({ unit: unit.slug, dia, avisos: coleta.avisos }, `${ID_RESGATE_LISTA}: lista vazia com avisos da coleta — não dou o dia por vazio (pode ter sido uma queda tolerada)`);
      return { ...r, situacao: 'falhou', motivo: 'falhou' };
    }
    // o RH pode JÁ ter a lista do dia (gravação incerta de antes, outro processo): confere SEMPRE antes de dar o dia por vazio
    let jaTem: boolean | null;
    try {
      jaTem = await rh.jaGravada(caixa.slug, refDaCarga(dia));
    } catch {
      jaTem = null;
    }
    if (jaTem === null) {
      registrarFalha(chaveDeFalhas, agora);
      await armazem.concluir(linhaId, { situacao: 'incerto', json: corpoNoRh, contagens: contagensRh, motivo: 'nao-consegui-conferir-o-rh' });
      return { ...r, situacao: 'incerto', motivo: 'incerto' };
    }
    if (jaTem) {
      await armazem.concluir(linhaId, { situacao: 'ja_gravado', json: corpoNoRh, contagens: contagensRh });
      return { ...r, situacao: 'ja_gravado' };
    }
    await armazem.concluir(linhaId, { situacao: 'vazia', json: corpoNoRh, contagens: contagensRh, motivo: 'sem-ninguem-para-o-rh' });
    logger.info({ unit: unit.slug, dia, retidos }, `${ID_RESGATE_LISTA}: ninguém para o RH hoje — nada gravado (a linha única do dia não é gasta com lista vazia)`);
    return { ...r, situacao: 'vazia', motivo: 'vazia' };
  }
  const linha = linhaDoRh(caixa.slug, dia, corpoNoRh);
  let desfecho: Awaited<ReturnType<RhDaLista['gravar']>>;
  try {
    desfecho = await rh.gravar(linha);
  } catch (err) {
    registrarFalha(chaveDeFalhas, agora);
    const incerto = err instanceof GravacaoIncerta;
    await armazem.concluir(linhaId, { situacao: incerto ? 'incerto' : 'falhou', json: corpoNoRh, contagens: contagensRh, motivo: motivoSeguro(err) });
    logger.warn({ unit: unit.slug, dia, incerto }, `${ID_RESGATE_LISTA}: ${incerto ? 'não sei se a lista foi gravada no RH (a próxima rodada confere antes)' : 'o RH recusou a lista'}`);
    return { ...r, situacao: incerto ? 'incerto' : 'falhou', motivo: incerto ? 'incerto' : 'falhou' };
  }
  // O RH respondeu: daqui em diante, erro do banco do agente NÃO é recusa do RH (a linha pode já estar lá): a linha local fica «gravando», fica velha e a
  // rodada seguinte a retoma, conferindo o RH antes de qualquer coisa.
  const situacao: Situacao = desfecho === 'gravado' ? 'gravado' : 'ja_gravado';
  await armazem.concluir(linhaId, { situacao, json: corpoNoRh, contagens: contagensRh });
  logger.info({ unit: unit.slug, dia, desfecho, ...totaisDoSeco(listaRh.contagens, { fora: coleta.fora, agendas: coleta.agendas }) }, `${ID_RESGATE_LISTA}: lista ${desfecho === 'gravado' ? 'gravada no RH' : 'já estava no RH'}`);
  return { ...r, situacao };
}

// ── o relógio ──────────────────────────────────────────────────────────────────────────────────

let primeira: NodeJS.Timeout | null = null;
let timer: NodeJS.Timeout | null = null;
let rodando = false;

const dormir = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** `agora` só o teste passa; em produção cada unidade lê o relógio na hora dela (a varredura leva dezenas de minutos: a hora e a espera entre tentativas não podem ser as do começo). */
export async function varrerTodas(agora?: Date, deps: Pick<DepsDaCarga, 'ignorarHorario' | 'pausaMs' | 'ritmoMs'> = {}): Promise<ResumoDaCarga[]> {
  if (rodando) return [];
  rodando = true;
  const feitos: ResumoDaCarga[] = [];
  try {
    if (!deps.ignorarHorario && !horaDaCarga(agora ?? new Date())) return feitos;
    // as unidades que podem entrar (têm Kommo) e estão ligadas ou «só no papel»
    const units = (await prisma.unit.findMany({ where: { isActive: true, kommoAccessToken: { not: null } } })).filter((u) => estadoDaLista(u.slug) !== 'desligado');
    if (units.length === 0) return feitos;
    await podarCorposAntigos(agora ?? new Date()); // uma vez por rodada (a janela é de 5 h): barato, e o corpo só fica 45 dias
    // o mapa do Caixa e a conta do RH: lidos uma vez por rodada; RH fora do ar = ninguém roda hoje (tenta de novo em 10 min)
    const rh = await rhDoPainel();
    let caixa: ReadonlyMap<string, { slug: string; nome: string }> | undefined;
    if (rh) {
      try {
        caixa = mapaDeUnidades(await rh.unidadesDoCaixa());
      } catch (err) {
        logger.warn({ err: err instanceof Error ? err.message : String(err) }, `${ID_RESGATE_LISTA}: não li caixa_unidades no RH — sem lista nesta rodada`);
      }
    } else {
      logger.warn(`${ID_RESGATE_LISTA}: sem conta do RH no painel de integrações — sem lista nesta rodada`);
    }
    for (const u of units) {
      const res = await rodarCarga(u, { agora: agora ?? new Date(), rh, unidadesDoCaixa: caixa, ...deps });
      feitos.push(res);
      if (res.motivo !== 'ja-fez-hoje' && res.motivo !== 'sem-caixa' && res.motivo !== 'desistiu-por-hoje') await dormir(deps.pausaMs ?? PAUSA_ENTRE_UNIDADES_MS);
    }
  } catch (err) {
    logger.error({ err: err instanceof Error ? err.message : String(err) }, `${ID_RESGATE_LISTA}: a rodada falhou antes de varrer`);
  } finally {
    rodando = false;
  }
  return feitos;
}

export function startResgateListaWorker(): void {
  if (timer || primeira) return;
  logger.info({ slugs: process.env.RESGATE_LISTA_SLUGS || '(vazio = «só no papel» em toda unidade com Kommo no Caixa)' }, `${ID_RESGATE_LISTA}: worker iniciado`);
  primeira = setTimeout(() => void varrerTodas(), PRIMEIRA_MS);
  primeira.unref();
  timer = setInterval(() => void varrerTodas(), INTERVALO_MS);
  timer.unref();
}

export function stopResgateListaWorker(): void {
  if (primeira) clearTimeout(primeira);
  if (timer) clearInterval(timer);
  primeira = null;
  timer = null;
}
