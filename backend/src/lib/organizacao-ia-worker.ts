/**
 * A IA lê a conversa de cada lead de Salto e Tatuí e organiza o cartão da Kommo (campos + etapa). Pedido da Dra. Luana (22/12/2026).
 * Regras em `organizacao-ia-regras.ts`; parâmetros por unidade em `organizacao-ia-config.ts`; pedido à IA em `organizacao-ia-leitura.ts`.
 *
 * QUANDO: durante o dia, de 10 em 10 min, quem tem conversa parada há ~30 min (o aviso à Meta sai no mesmo dia); mais UMA varredura
 * no fim do expediente (hora de `config.horaVarreduraFinal`, senão o fim da agenda + 30 min) que pega o que escapou e o que depende de
 * tempo («não interagiu» depois de 24 h, «conversou e parou» depois de N dias).
 *
 * O QUE FAZ: ★ Qualificação, ⌂ Cidade, ✎ Queixa, ⚕ Região da dor (só campo vazio, com a frase do paciente) e UMA mudança de etapa
 * (EM ESPERA + «Retomar em», PERDIDO, EM NEGOCIAÇÃO, CONFERIR NA FRANQUIA). Os avisos à Meta saem pelo fluxo que já existe (n8n lê
 * o cartão quando o campo/etapa muda): esta automação NÃO fala com a Meta.
 *
 * O QUE NUNCA FAZ: apagar cartão, mandar mensagem ao paciente, religar robô/salesbot, tocar em GANHO/TRATAMENTO/AGENDADO, nem escrever
 * sem a chave `organizacao-ia` em «ligado» na unidade. Em «seco» a conversa é lida e a IA RODA (centavos); só o Kommo não é tocado.
 *
 * DOIS ESCRITORES NO MESMO CAMPO: a ★ Qualificação também é escrita por `preenche-campos` (só campo vazio) e pela Sofia. Aqui:
 * nunca sobrescreve valor de outro escritor, exceto SUBIR para Quente com os três critérios provados. Morno parado fica Morno: só o
 * Frio parado vai a PERDIDO (João, 28/12). Se alguém mudou o campo DEPOIS de mim, respeito; no máximo 2 gravações por campo e cartão
 * em 24 h (subir para Quente não conta).
 *
 * IDEMPOTÊNCIA: o diário (`organizacao_ia_registros`) guarda a última mensagem lida e os fatos. Conversa sem mensagem nova NÃO volta
 * à IA (reaproveita os fatos e só refaz a conta, que depende do relógio); plano igual ao anterior não gera linha nova.
 */
import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { registrarSimulacao } from './so-no-papel.js';
import { fusoDaUnidade } from './fuso.js';
import { dataLocalISO } from './feriados.js';
import { normalizar } from './franquia-sync.js';
import { carregarFunis, type Funis } from './franquia-sync-worker.js';
import { createKommoClient, valoresDoCampo, caixinhaMarcada, type KommoClient, type KommoFieldType, type KommoLead } from '../services/kommo.service.js';
import { calculateCost } from '../services/openai.service.js';
import { chamarAnthropic } from './cadastro-triagem-ia.js';
import { lerFalasDoCartao, transcreverAudios } from './conversa-do-cartao.js';
import type { FalaDaConversa } from './sugestao-motivo.js';
import { contaTemEtiqueta } from './sofia-fecha-quente-morno.js';
import { ETIQUETAS_DE_NAO_CONTATAR } from './nao-contatar.js';
import { ETIQUETA_CURRICULO } from './nao-paciente.js';
import { temEtiqueta } from './rotina-nucleo.js';
import { ehNumeroInterno } from './numeros-internos.js';
import { grupoDaUnidade, pularCartao, type GrupoDoCrm } from './crm-compartilhado.js';
import { consultaJaOcorreu, comConsultaFutura, travaDaPerdaAutomatica } from './trava-perda.js';
import { fecharOuSegurar, franquiaDoPaciente } from './parados-worker.js';
import { CAMPO, TAG_SEM_REGUA, type DecisaoParado } from './parados.js';
import { ETAPA } from './franquia-move.js';
import { agoraLocalISO } from '../agent/consulta-que-passou.js';
import { instrucao, montarPedido, lerFatosBrutos } from './organizacao-ia-leitura.js';
import { parametrosParaProducao, UNIDADES_DA_ORGANIZACAO, type ConfigDaUnidade, type ResultadoDaConfig } from './organizacao-ia-config.js';
import { ajustesNoPreenchido, blocoDoCartao, partesDoRelatorio, enviarRelatorio, relatorioLigado } from './organizacao-ia-relatorio.js';
import { linkDoCartao } from './exame-de-imagem.js';
import {
  NOME_DO_CAMPO,
  conferirFatos,
  montarPlano,
  resumirConversa,
  type CampoOrganizado,
  type CartaoParaOrganizar,
  type EtapaDoCartao,
  type Fatos,
  type Mudanca,
  type MudancaDeEtapa,
  type Plano,
  type ResumoDaConversa,
} from './organizacao-ia-regras.js';

export const ID_ORGANIZACAO_IA = 'organizacao-ia';
export const estadoDaOrganizacaoIa = (slug: string, raw: string | undefined = process.env.ORGANIZACAO_IA_SLUGS): Estado => estadoDaAutomacao(slug, ID_ORGANIZACAO_IA, raw);

// ─── os números (cada um com variável de ambiente para ajustar sem deploy de código) ─────────────────────────

const inteiro = (v: string | undefined, padrao: number): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : padrao;
};
export const RODADA_MS = inteiro(process.env.ORGANIZACAO_IA_RODADA_MIN, 10) * 60_000;
/** conversa «parada»: tanto tempo sem mensagem de ninguém (decisão do João: ~30 min) */
export const PARADA_MS = inteiro(process.env.ORGANIZACAO_IA_PARADA_MIN, 30) * 60_000;
/** quanto para trás olhar os eventos de chat numa rodada do dia, e na varredura final */
const OLHAR_DURANTE_S = 8 * 3600;
const OLHAR_FINAL_S = 36 * 3600;
/** o dia de trabalho da automação (hora local): fora dele as rodadas «durante» não rodam (a final tem a hora dela) */
export const DIA_COMECA_H = inteiro(process.env.ORGANIZACAO_IA_DIA_COMECA_H, 7);
export const DIA_TERMINA_H = inteiro(process.env.ORGANIZACAO_IA_DIA_TERMINA_H, 21);
/** tetos por unidade por rodada: conversas LIDAS no Kommo (1 a 6 chamadas cada), chamadas à IA, cartões ESCRITOS */
export const MAX_LEITURAS = inteiro(process.env.ORGANIZACAO_IA_MAX_LEITURAS, 25);
export const MAX_IA = inteiro(process.env.ORGANIZACAO_IA_MAX_IA, 20);
export const MAX_ESCRITAS = inteiro(process.env.ORGANIZACAO_IA_MAX_ESCRITAS, 10);
/** a varredura final tem teto maior (recolhe o dia inteiro) */
export const FATOR_FINAL = 3;
/** o teto de custo: chamadas à IA por unidade por dia e por cartão por dia */
export const MAX_IA_UNIDADE_DIA = inteiro(process.env.ORGANIZACAO_IA_MAX_UNIDADE_DIA, 400);
export const MAX_IA_CARTAO_DIA = 3;
/** gravações do MESMO campo no MESMO cartão em 24 h (anti-regravação) */
export const MAX_GRAVACOES_POR_CAMPO_DIA = 2;
const FALHAS_DA_IA_QUE_ENCERRAM = 3;
const RECUO_DA_IA_BASE_MS = 30 * 60_000;
const RECUO_DA_IA_MAX_MS = 2 * 3_600_000;
const recuoDaIa = new Map<string, { ate: number; espera: number }>();
export function _zerarRecuoDaIaParaTeste(): void {
  recuoDaIa.clear();
}
const MAX_AUDIOS = 3;
const PAUSA_LEITURA_MS = 250;
const PAUSA_ESCRITA_MS = 400;
export const MODELO = process.env.ORGANIZACAO_IA_MODELO?.trim() || 'claude-haiku-5-5';
const MAX_TOKENS = 600;
const TIMEOUT_IA_MS = 30_000;
const CACHE_TTL_MS = 10 * 60_000;
const TAMANHO_DA_NOTA = 400;

export type Rodada = 'durante' | 'final';

// ─── o diário ────────────────────────────────────────────────────────────────────────────────────────────────

export interface Registro {
  unitId: string;
  kommoLeadId: number;
  modo: 'seco' | 'ligado';
  rodada: Rodada;
  criadoEm: Date;
  ultimaMsgId: string | null;
  ultimaMsgEm: Date | null;
  etapaAntes: string | null;
  etapaDepois: string | null;
  resultado: 'sem_mudanca' | 'planejou' | 'aplicou' | 'aplicou_parte' | 'pulou' | 'erro';
  motivoPulo: string | null;
  fatos: { fatos: Fatos; resumo: ResumoDaConversa; recusas: string[]; /** nome do cartão MASCARADO («Maria S.»), só para os exemplos legíveis */ nome?: string } | null;
  plano: Plano | null;
  aplicado: { feito: string[]; falhou: string[]; relatorio?: string } | null;
  modelo: string | null;
  tokensEntrada: number | null;
  tokensSaida: number | null;
  custoUsd: number | null;
  duracaoMs: number | null;
}

export interface Diario {
  /** os registros mais recentes dos cartões (mais novo primeiro) */
  dosCartoes(unitId: string, leadIds: number[], desde: Date): Promise<Registro[]>;
  /**
   * Por cartão que o diário já viu em EM ESPERA (lido lá, ou levado para lá por esta automação): até que mensagem a conversa ia na
   * última vez (epoch s). SEM limite de idade: a decisão de quem tirou o cartão de lá não vence em 30 dias.
   */
  vistosNaEspera(unitId: string, leadIds: number[]): Promise<Map<number, number>>;
  /** quantas chamadas à IA a unidade gastou no dia local */
  chamadasDeIaDesde(unitId: string, desde: Date): Promise<number>;
  /** a varredura final de hoje já rodou? */
  finalDesde(unitId: string, desde: Date): Promise<boolean>;
  gravar(r: Registro): Promise<void>;
}

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as object;

export const diarioReal: Diario = {
  async dosCartoes(unitId, leadIds, desde) {
    if (!leadIds.length) return [];
    const linhas = await prisma.organizacaoIaRegistro.findMany({ where: { unitId, kommoLeadId: { in: leadIds }, criadoEm: { gte: desde } }, orderBy: { criadoEm: 'desc' }, take: 20_000 });
    return linhas.map((l) => ({
      unitId: l.unitId,
      kommoLeadId: l.kommoLeadId,
      modo: l.modo as Registro['modo'],
      rodada: l.rodada as Rodada,
      criadoEm: l.criadoEm,
      ultimaMsgId: l.ultimaMsgId,
      ultimaMsgEm: l.ultimaMsgEm,
      etapaAntes: l.etapaAntes,
      etapaDepois: l.etapaDepois,
      resultado: l.resultado as Registro['resultado'],
      motivoPulo: l.motivoPulo,
      fatos: l.fatos as Registro['fatos'],
      plano: l.plano as unknown as Plano | null,
      aplicado: l.aplicado as Registro['aplicado'],
      modelo: l.modelo,
      tokensEntrada: l.tokensEntrada,
      tokensSaida: l.tokensSaida,
      custoUsd: l.custoUsd === null ? null : Number(l.custoUsd),
      duracaoMs: l.duracaoMs,
    }));
  },
  async vistosNaEspera(unitId, leadIds) {
    if (!leadIds.length) return new Map();
    // `etapaDepois` só é gravada com a etapa aplicada no modo ligado; no seco é plano, não fato
    const linhas = await prisma.organizacaoIaRegistro.findMany({
      where: { unitId, kommoLeadId: { in: leadIds }, OR: [{ etapaAntes: { startsWith: 'EM ESPERA', mode: 'insensitive' } }, { modo: 'ligado', etapaDepois: 'EM ESPERA' }] },
      orderBy: { criadoEm: 'desc' },
      distinct: ['kommoLeadId'],
      select: { kommoLeadId: true, ultimaMsgEm: true, criadoEm: true },
    });
    return new Map(linhas.map((l) => [l.kommoLeadId, Math.floor((l.ultimaMsgEm ?? l.criadoEm).getTime() / 1000)]));
  },
  async chamadasDeIaDesde(unitId, desde) {
    return prisma.organizacaoIaRegistro.count({ where: { unitId, criadoEm: { gte: desde }, modelo: { not: null } } });
  },
  async finalDesde(unitId, desde) {
    return (await prisma.organizacaoIaRegistro.count({ where: { unitId, criadoEm: { gte: desde }, rodada: 'final' } })) > 0;
  },
  async gravar(r) {
    await prisma.organizacaoIaRegistro.create({
      data: {
        unitId: r.unitId,
        kommoLeadId: r.kommoLeadId,
        modo: r.modo,
        rodada: r.rodada,
        criadoEm: r.criadoEm,
        ultimaMsgId: r.ultimaMsgId,
        ultimaMsgEm: r.ultimaMsgEm,
        etapaAntes: r.etapaAntes,
        etapaDepois: r.etapaDepois,
        resultado: r.resultado,
        motivoPulo: r.motivoPulo,
        fatos: r.fatos ? json(r.fatos) : undefined,
        plano: r.plano ? json(r.plano) : undefined,
        aplicado: r.aplicado ? json(r.aplicado) : undefined,
        modelo: r.modelo,
        tokensEntrada: r.tokensEntrada,
        tokensSaida: r.tokensSaida,
        custoUsd: r.custoUsd,
        duracaoMs: r.duracaoMs,
      },
    });
  },
};

// ─── as dependências (a rede, atrás de uma porta, para o teste usar Kommo e IA de mentira) ───────────────────

export type KommoDaOrganizacao = Pick<
  KommoClient,
  'getLead' | 'getContactPhone' | 'leadsComMensagemDesde' | 'listTalks' | 'listTalkMessages' | 'gravarCamposDoLead' | 'moverCartao' | 'addLeadNote' | 'listarCamposDoCartao' | 'listLeadTags' | 'listLeadsPorEtapa'
> &
  Partial<Pick<KommoClient, 'setLeadStatus'>>;

export interface DefinicaoDoCampo {
  id: number;
  name: string;
  type: string;
  enums?: Array<{ id: number; value: string }> | null;
}

export interface RespostaDaIa {
  texto: string;
  entrada: number;
  saida: number;
  custoUsd: number;
}

export interface DepsDaOrganizacao {
  agora: () => Date;
  estado: (slug: string) => Estado;
  /** os parâmetros da unidade: EM PRODUÇÃO só valem confirmados e completos (`parametrosParaProducao`); `null` = unidade fora da automação */
  config: (unit: Unit) => ResultadoDaConfig | null;
  kommo: (unit: Unit) => KommoDaOrganizacao;
  funis: (unit: Unit, kommo: KommoDaOrganizacao) => Promise<Pick<Funis, 'comercialId' | 'tratamentoId' | 'nomeDe' | 'idDe'> | null>;
  campos: (unit: Unit, kommo: KommoDaOrganizacao) => Promise<DefinicaoDoCampo[]>;
  grupo: (unit: Unit) => Promise<GrupoDoCrm | null>;
  falas: (kommo: KommoDaOrganizacao, leadId: number) => Promise<{ falas: FalaDaConversa[]; ultimaId: string }>;
  transcrever: (unit: Unit, falas: FalaDaConversa[]) => Promise<void>;
  perguntar: (unit: Unit, system: string, user: string) => Promise<RespostaDaIa | null>;
  /** a franquia tem consulta por vir? `null` = não consegui conferir (nunca lança) */
  consultaNaFranquia: (unit: Unit, lead: KommoLead) => Promise<boolean | null>;
  contaTemNoFollowUp: (unit: Unit, kommo: KommoDaOrganizacao) => Promise<boolean>;
  fecharPerdido: (unit: Unit, kommo: KommoDaOrganizacao, funis: Pick<Funis, 'comercialId'>, leadId: number, etapa: string, d: DecisaoParado, cartao: KommoLead) => Promise<'fechou' | 'travado' | 'sem-etiqueta' | 'nada'>;
  diario: Diario;
  simular: typeof registrarSimulacao;
  /** o relatório ao grupo da secretária: chave própria, desligada */
  relatorio: { ligado: (slug: string) => boolean; enviar: (grupo: string, texto: string) => Promise<boolean> };
  pausa: (ms: number) => Promise<void>;
}

// ─── o cartão em dados ───────────────────────────────────────────────────────────────────────────────────────

const NOME = {
  qualificacao: /^★ ?qualifica[çc][ãa]o/i,
  queixa: /^✎ ?queixa$/i,
  regiaoDaDor: /^⚕ ?regi[ãa]o da dor$/i,
  cidade: /^⌂ ?cidade$/i,
  motivoEspera: /^⊘ ?motivo da espera$/i,
  motivoNaoAgendamento: /^⊘ ?motivo do n[ãa]o agendamento$/i,
  retomarEm: /^◷ ?retomar em$/i,
} as const;

export interface CamposDaConta {
  qualificacao: DefinicaoDoCampo | null;
  queixa: DefinicaoDoCampo | null;
  regiaoDaDor: DefinicaoDoCampo | null;
  cidade: DefinicaoDoCampo | null;
  motivoEspera: DefinicaoDoCampo | null;
  retomarEm: DefinicaoDoCampo | null;
}

export function camposDaConta(defs: readonly DefinicaoDoCampo[]): CamposDaConta {
  const acha = (r: RegExp) => defs.find((d) => r.test(d.name.trim())) ?? null;
  return {
    qualificacao: acha(NOME.qualificacao),
    queixa: acha(NOME.queixa),
    regiaoDaDor: acha(NOME.regiaoDaDor),
    cidade: acha(NOME.cidade),
    motivoEspera: acha(NOME.motivoEspera),
    retomarEm: acha(NOME.retomarEm),
  };
}

function valorTexto(lead: Pick<KommoLead, 'custom_fields_values'>, campo: DefinicaoDoCampo | null): string | null {
  if (!campo) return null;
  const c = (lead.custom_fields_values ?? []).find((x) => x.field_id === campo.id);
  const v = (c?.values ?? [])
    .map((x) => (x.value === undefined || x.value === null ? '' : String(x.value).trim()))
    .filter(Boolean)
    .join('; ');
  return v === '' ? null : v;
}

function epochDoCampo(lead: Pick<KommoLead, 'custom_fields_values'>, campo: DefinicaoDoCampo | null): number | null {
  const raw = valorTexto(lead, campo);
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** A etapa do cartão no vocabulário da regra. Só o funil COMERCIAL conta; 142/143 e o funil TRATAMENTO são `OUTRA`. */
export function etapaDoCartao(lead: Pick<KommoLead, 'pipeline_id' | 'status_id'>, funis: Pick<Funis, 'comercialId' | 'nomeDe'>): { etapa: EtapaDoCartao; nome: string } {
  if (lead.pipeline_id !== funis.comercialId) return { etapa: 'OUTRA', nome: funis.nomeDe(lead.pipeline_id, lead.status_id)?.status ?? 'outro funil' };
  const nome = funis.nomeDe(lead.pipeline_id, lead.status_id)?.status ?? String(lead.status_id);
  if (lead.status_id === 142 || lead.status_id === 143) return { etapa: 'OUTRA', nome };
  const n = normalizar(nome);
  let etapa: EtapaDoCartao = 'OUTRA';
  if (n.includes('incoming') || n.includes('entrada')) etapa = 'ENTRADA';
  else if (n.includes('qualifica')) etapa = 'QUALIFICACAO';
  else if (n === 'em espera') etapa = 'ESPERA';
  else if (n.includes('conferir')) etapa = 'CONFERIR';
  else if (n === 'agendado') etapa = 'AGENDADO';
  else if (n.includes('nao compareceu')) etapa = 'NAO_COMPARECEU';
  else if (n === 'compareceu') etapa = 'COMPARECEU';
  else if (n.includes('negocia')) etapa = 'NEGOCIACAO';
  return { etapa, nome };
}

/** O que cada campo tinha quando ESTA automação gravou por último (do diário), para reconhecer quem mexeu depois. */
export function ultimosMeus(registros: readonly Registro[]): Partial<Record<CampoOrganizado, string>> {
  const out: Partial<Record<CampoOrganizado, string>> = {};
  for (const r of registros) {
    if (r.modo !== 'ligado' || !r.plano || !r.aplicado) continue;
    for (const m of r.plano.mudancas) {
      if (m.tipo !== 'campo' || out[m.campo] !== undefined) continue;
      if (r.aplicado.feito.includes(m.campo)) out[m.campo] = m.depois;
    }
  }
  return out;
}

/** Quantas vezes o campo foi gravado por esta automação no cartão nas últimas 24 h. */
export function gravacoesDoCampo(registros: readonly Registro[], campo: CampoOrganizado, agora: Date): number {
  return registros.filter((r) => r.modo === 'ligado' && r.aplicado?.feito.includes(campo) && agora.getTime() - r.criadoEm.getTime() < 24 * 3_600_000).length;
}

export function cartaoParaOrganizar(o: {
  unit: Pick<Unit, 'slug'>;
  lead: KommoLead;
  funis: Pick<Funis, 'comercialId' | 'nomeDe'>;
  campos: CamposDaConta;
  registros: readonly Registro[];
  agoraEpoch: number;
  pausarIaFieldId: number | null;
  contaTemNoFollowUp: boolean;
  consultaNaFranquia: boolean | null;
  vistoNaEsperaEm: number | null;
}): CartaoParaOrganizar {
  const { lead, campos } = o;
  const { etapa, nome } = etapaDoCartao(lead, o.funis);
  const etiqueta = [...ETIQUETAS_DE_NAO_CONTATAR, ETIQUETA_CURRICULO].find((t) => temEtiqueta(lead, t)) ?? null;
  const pausada = o.pausarIaFieldId !== null && caixinhaMarcada((lead.custom_fields_values ?? []).find((c) => c.field_id === o.pausarIaFieldId)?.values?.[0]?.value);
  const jaConsultou = consultaJaOcorreu(lead);
  return {
    slug: o.unit.slug,
    // quem já consultou/faltou e está numa etapa de ANTES do agendamento é jornada da franquia: fica como está
    etapa: jaConsultou && (etapa === 'ENTRADA' || etapa === 'QUALIFICACAO' || etapa === 'ESPERA') ? 'OUTRA' : etapa,
    etapaNome: jaConsultou && etapa !== 'COMPARECEU' ? `${nome} (consulta já aconteceu)` : nome,
    qualificacao: valorTexto(lead, campos.qualificacao),
    queixa: valorTexto(lead, campos.queixa),
    regiaoDaDor: valorTexto(lead, campos.regiaoDaDor),
    cidade: valorTexto(lead, campos.cidade),
    temCampoCidade: campos.cidade !== null,
    retomarEmEpoch: epochDoCampo(lead, campos.retomarEm),
    motivoDaEspera: valorTexto(lead, campos.motivoEspera),
    vistoNaEsperaEm: o.vistoNaEsperaEm,
    opcoesDoMotivoDaEspera: campos.motivoEspera?.enums?.map((e) => e.value) ?? [],
    ultimosMeus: ultimosMeus(o.registros),
    temConsultaMarcada: comConsultaFutura(lead, o.agoraEpoch),
    etiquetaQueSegura: etiqueta,
    pausarIa: pausada,
    contaTemNoFollowUp: o.contaTemNoFollowUp,
    consultaNaFranquia: o.consultaNaFranquia,
  };
}

// ─── o resumo de uma rodada ──────────────────────────────────────────────────────────────────────────────────

export interface ResumoDaRodada {
  unidade: string;
  rodada: Rodada;
  seco: boolean;
  candidatos: number;
  lidos: number;
  chamadasIa: number;
  reaproveitados: number;
  semMensagemNova: number;
  comMudanca: number;
  aplicados: number;
  pulados: number;
  erros: number;
  custoUsd: number;
  encerrou?: string;
}

const resumoNovo = (unit: Unit, rodada: Rodada, seco: boolean): ResumoDaRodada => ({
  unidade: unit.slug, rodada, seco, candidatos: 0, lidos: 0, chamadasIa: 0, reaproveitados: 0, semMensagemNova: 0, comMudanca: 0, aplicados: 0, pulados: 0, erros: 0, custoUsd: 0,
});

const erroPermanente = (err: unknown) => /\b403\b|Invalid scope/i.test(String(err));
const assinatura = (p: Plano | null) => JSON.stringify((p?.mudancas ?? []).map((m) => (m.tipo === 'campo' ? [m.campo, m.antes, m.depois] : ['etapa', m.antes, m.depois, m.retomarEm ?? null])));
/** O instante da meia-noite local da unidade (do dia de `agora`). */
export const inicioDoDiaLocal = (agora: Date, tz: string): Date => {
  const base = new Date(`${dataLocalISO(agora, tz)}T00:00:00Z`);
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(base);
  const n = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0);
  const parede = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour') % 24, n('minute'), n('second'));
  return new Date(base.getTime() - (parede - base.getTime()));
};

// ─── uma rodada numa unidade ─────────────────────────────────────────────────────────────────────────────────

export async function rodarUnidade(unit: Unit, rodada: Rodada, deps: DepsDaOrganizacao): Promise<ResumoDaRodada> {
  const estado = deps.estado(unit.slug);
  const seco = estado !== 'ligado';
  const resumo = resumoNovo(unit, rodada, seco);
  if (estado === 'desligado') return { ...resumo, encerrou: 'chave desligada' };
  const parametros = deps.config(unit);
  if (!parametros) return { ...resumo, encerrou: 'unidade fora da automação' };
  // sem os parâmetros da Dra. Luana carregados e confirmados a automação NÃO lê conversa, NÃO chama a IA e NÃO registra nada (nem em seco)
  if (!parametros.ok) return { ...resumo, encerrou: parametros.motivo };
  const config = parametros.config;
  if (!unit.kommoAccessToken) return { ...resumo, encerrou: 'unidade sem credencial do Kommo' };

  const agora = deps.agora();
  const recuo = recuoDaIa.get(unit.id);
  if (recuo && recuo.ate > agora.getTime()) return { ...resumo, encerrou: `a IA falhou há pouco: recuo até ${new Date(recuo.ate).toISOString().slice(11, 16)}Z` };
  const agoraEpoch = Math.floor(agora.getTime() / 1000);
  const tz = fusoDaUnidade(unit);
  const kommo = deps.kommo(unit);
  const funis = await deps.funis(unit, kommo);
  if (!funis) return { ...resumo, encerrou: 'não achei o funil COMERCIAL da conta' };
  const campos = camposDaConta(await deps.campos(unit, kommo));
  if (!campos.qualificacao) return { ...resumo, encerrou: 'a conta não tem o campo ★ Qualificação' };
  const grupo = await deps.grupo(unit);
  const fator = rodada === 'final' ? FATOR_FINAL : 1;
  const tetoLeituras = MAX_LEITURAS * fator;
  const tetoIa = MAX_IA * fator;
  const tetoEscritas = MAX_ESCRITAS * fator;
  const inicioDoDia = inicioDoDiaLocal(agora, tz);
  const iaHoje = await deps.diario.chamadasDeIaDesde(unit.id, inicioDoDia);

  // 1) quem teve mensagem (uma consulta de eventos da conta) e quem está parado há ~30 min
  const olhar = rodada === 'final' ? OLHAR_FINAL_S : OLHAR_DURANTE_S;
  const eventos = await kommo.leadsComMensagemDesde(agoraEpoch - olhar);
  const ultimaDe = (id: number) => {
    const e = eventos.get(id);
    return e ? Math.max(e.entradaEm, e.saidaEm) : 0;
  };
  const parados = [...eventos.keys()].filter((id) => ultimaDe(id) * 1000 <= agora.getTime() - (rodada === 'final' ? 10 * 60_000 : PARADA_MS));

  // 2) o estoque (só na varredura final): cartões abertos de entrada e qualificação, que dependem de TEMPO e não de mensagem nova
  const ids = new Set<number>(parados);
  const porId = new Map<number, KommoLead>();
  if (rodada === 'final') {
    // a entrada tem dois nomes nas contas da rede («Incoming leads» e «Etapa de leads de entrada»): vale o que a conta tiver
    const etapasDoEstoque = [funis.idDe('COMERCIAL', ETAPA.INC) ?? funis.idDe('COMERCIAL', 'Incoming leads'), funis.idDe('COMERCIAL', ETAPA.QUALIFICACAO), funis.idDe('COMERCIAL', ETAPA.COMPARECEU)];
    for (const alvo of etapasDoEstoque) {
      if (!alvo) continue;
      for (let page = 1; page <= 8; page++) {
        const pag = await kommo.listLeadsPorEtapa(alvo.pipelineId, alvo.statusId, 250, page, true, 'desc');
        for (const l of pag) {
          ids.add(l.id);
          porId.set(l.id, l);
        }
        if (pag.length < 250) break;
      }
    }
  }
  resumo.candidatos = ids.size;
  if (!ids.size) return resumo;

  // 3) o diário dos candidatos (idempotência, anti-regravação e «quem mexeu depois de mim»): 30 dias de memória; a EM ESPERA não vence
  const registros = await deps.diario.dosCartoes(unit.id, [...ids], new Date(agora.getTime() - 30 * 86_400_000));
  const porLead = new Map<number, Registro[]>();
  for (const r of registros) porLead.set(r.kommoLeadId, [...(porLead.get(r.kommoLeadId) ?? []), r]);
  const vistosNaEspera = await deps.diario.vistosNaEspera(unit.id, [...ids]);

  // na rodada do dia, a mensagem mais recente primeiro. Na final, quem há mais tempo não é lido primeiro (nunca lido = 0): senão o
  // teto de leituras gasta sempre com os mesmos e o fim do estoque nunca é avaliado
  const lidoEm = (id: number) => (rodada === 'final' ? (porLead.get(id)?.[0]?.criadoEm.getTime() ?? 0) : 0);
  const fila = [...ids].sort((a, b) => lidoEm(a) - lidoEm(b) || ultimaDe(b) - ultimaDe(a) || (porId.get(b)?.updated_at ?? 0) - (porId.get(a)?.updated_at ?? 0));
  const temNoFollowUp = await deps.contaTemNoFollowUp(unit, kommo).catch(() => false);
  const pausarIaFieldId = unit.kommoPausedFieldId ?? null;
  let falhasDaIa = 0;
  let escritas = 0;
  const relatados: string[] = [];

  for (const leadId of fila) {
    if (resumo.lidos >= tetoLeituras || resumo.chamadasIa >= tetoIa || escritas >= tetoEscritas) {
      resumo.encerrou = 'teto da rodada: o resto fica para a próxima';
      break;
    }
    if (iaHoje + resumo.chamadasIa >= MAX_IA_UNIDADE_DIA) {
      resumo.encerrou = `teto de ${MAX_IA_UNIDADE_DIA} chamadas à IA por dia nesta unidade`;
      break;
    }
    if (falhasDaIa >= FALHAS_DA_IA_QUE_ENCERRAM) {
      // IA fora do ar (ou sem chave) não deixa linha no diário e portanto não conta no teto do dia: recuo da unidade, dobrando até 2 h
      const anterior = recuoDaIa.get(unit.id);
      const espera = Math.min((anterior && anterior.ate > agora.getTime() - 3_600_000 ? anterior.espera * 2 : RECUO_DA_IA_BASE_MS), RECUO_DA_IA_MAX_MS);
      recuoDaIa.set(unit.id, { ate: agora.getTime() + espera, espera });
      resumo.encerrou = 'a IA falhou várias vezes seguidas';
      break;
    }
    const meus = porLead.get(leadId) ?? [];
    const ultimo = meus[0];
    const eventoEm = ultimaDe(leadId);
    // mensagem nova? Sem registro anterior, sim. Com ele, só se o Kommo mostra mensagem depois da última que li.
    const haMensagemNova = !ultimo?.ultimaMsgEm || eventoEm > Math.floor(ultimo.ultimaMsgEm.getTime() / 1000) + 2;
    // «sem mensagem nova» só vale quando a janela de eventos COBRE o tempo desde o último registro (senão não dá para afirmar)
    const coberto = !!ultimo && Math.floor(ultimo.criadoEm.getTime() / 1000) >= agoraEpoch - olhar;
    const semMensagemNova = !!ultimo?.fatos && coberto && !haMensagemNova;
    const precisaRepetir = !ultimo || ultimo.resultado === 'erro' || ultimo.resultado === 'pulou';
    if (rodada === 'durante' && !haMensagemNova && !precisaRepetir) {
      resumo.semMensagemNova++;
      continue; // a rodada do dia só trata conversa que mudou; o que depende de tempo é da varredura final
    }
    if (meus.filter((r) => r.modelo && r.criadoEm >= inicioDoDia).length >= MAX_IA_CARTAO_DIA || meus.filter((r) => r.resultado === 'erro' && r.criadoEm >= inicioDoDia).length >= 6) {
      resumo.pulados++;
      continue;
    }
    const inicio = Date.now();
    try {
      // 4) o cartão (e os portões baratos)
      const lead = porId.get(leadId) ?? (await kommo.getLead(leadId));
      if (!lead || typeof lead !== 'object' || !Number.isInteger((lead as KommoLead).id)) {
        resumo.pulados++;
        continue; // cartão apagado ou juntado a outro
      }
      const l = lead as KommoLead;
      const nome = mascararNome(l.name);
      const funilOk = l.pipeline_id === funis.comercialId && l.status_id !== 142 && l.status_id !== 143 && !l.closed_at;
      if (!funilOk || temEtiqueta(l, ETIQUETA_CURRICULO)) {
        resumo.pulados++;
        continue;
      }
      if (pularCartao(grupo, unit.id, l, {})) {
        resumo.pulados++;
        continue;
      }
      const { etapa, nome: etapaNome } = etapaDoCartao(l, funis);
      if (etapa === 'OUTRA' || etapa === 'AGENDADO' || etapa === 'NAO_COMPARECEU') {
        resumo.pulados++;
        continue; // nada a organizar aqui (AGENDADO e adiante são do CRM)
      }
      const contato = (l._embedded?.contacts ?? []).find((c) => c.is_main)?.id ?? l._embedded?.contacts?.[0]?.id;
      const telefone = contato ? await kommo.getContactPhone(contato).catch(() => null) : null;
      if (telefone && ehNumeroInterno(telefone)) {
        resumo.pulados++;
        continue;
      }

      // 5) a conversa e os fatos: reaproveita se não há mensagem nova
      let fatos: Fatos;
      let resumoConversa: ResumoDaConversa;
      let recusas: string[] = [];
      let ultimaId: string | null = ultimo?.ultimaMsgId ?? null;
      let ultimaEm: Date | null = ultimo?.ultimaMsgEm ?? null;
      let chamou: RespostaDaIa | null = null;
      let releu = false;
      if (semMensagemNova && ultimo?.fatos) {
        fatos = ultimo.fatos.fatos;
        resumoConversa = ultimo.fatos.resumo;
        recusas = ultimo.fatos.recusas;
        resumo.reaproveitados++;
      } else {
        resumo.lidos++;
        releu = true;
        await deps.pausa(PAUSA_LEITURA_MS);
        const lida = await deps.falas(kommo, leadId);
        ultimaId = lida.ultimaId;
        resumoConversa = resumirConversa(lida.falas);
        ultimaEm = resumoConversa.ultimaEm ? new Date(resumoConversa.ultimaEm * 1000) : null;
        if (ultimo && ultimo.ultimaMsgId === lida.ultimaId && ultimo.fatos) {
          // a mesma conversa (o evento era de outra coisa): reaproveita os fatos
          fatos = ultimo.fatos.fatos;
          recusas = ultimo.fatos.recusas;
          resumo.reaproveitados++;
        } else if (resumoConversa.falasDoPaciente === 0) {
          fatos = conferirFatos({}, lida.falas).fatos;
        } else {
          await deps.transcrever(unit, lida.falas);
          resumoConversa = resumirConversa(lida.falas);
          const cidadeDoCartao = valorTexto(l, campos.cidade);
          const r = await deps.perguntar(unit, instrucao(config.doresExtras), montarPedido(lida.falas, { hoje: dataLocalISO(agora, tz), cidadeDoCartao, etapa: etapaNome, unidade: unit.name }));
          resumo.chamadasIa++;
          if (!r) {
            falhasDaIa++;
            resumo.erros++;
            continue; // a IA não respondeu: nada é decidido nem registrado (tenta na próxima)
          }
          falhasDaIa = 0;
          resumo.custoUsd += r.custoUsd;
          chamou = r;
          const brutos = lerFatosBrutos(r.texto);
          if (!brutos) {
            resumo.erros++;
            await registrarPulo(deps, unit, leadId, seco, rodada, agora, etapaNome, 'não consegui ler a resposta da IA', ultimaId, ultimaEm, r, Date.now() - inicio);
            continue;
          }
          const c = conferirFatos(brutos, lida.falas);
          fatos = c.fatos;
          recusas = c.recusas;
        }
      }

      // 6) a franquia (só quando a conversa diz que marcou e o cartão ainda não tem consulta)
      let consultaNaFranquia: boolean | null = null;
      if (fatos.marcou === 'sim') consultaNaFranquia = await deps.consultaNaFranquia(unit, l);

      // 7) o plano
      const cartao = cartaoParaOrganizar({ unit, lead: l, funis, campos, registros: meus, agoraEpoch, pausarIaFieldId, contaTemNoFollowUp: temNoFollowUp, consultaNaFranquia, vistoNaEsperaEm: vistosNaEspera.get(leadId) ?? null });
      const plano = montarPlano({ cartao, fatos, conversa: resumoConversa, cal: { hoje: dataLocalISO(agora, tz), agora: agoraEpoch, diasDaAgenda: unit.spineAgendaDays ?? [1, 2, 3, 4, 5] }, config });
      // anti-regravação: o campo que já gravei 2 vezes nas últimas 24 h não é gravado de novo. SUBIR para Quente não entra no teto:
      // barrar isso atrasava (ou perdia) o aviso de lead quente; descer e trocar de lado continuam contidos
      plano.mudancas = plano.mudancas.filter((m) => {
        if (m.tipo !== 'campo' || (m.campo === 'qualificacao' && m.depois === 'Quente')) return true;
        if (gravacoesDoCampo(meus, m.campo, agora) < MAX_GRAVACOES_POR_CAMPO_DIA) return true;
        plano.pulos.push({ oQue: m.campo, porque: `já gravei este campo ${MAX_GRAVACOES_POR_CAMPO_DIA} vezes nas últimas 24 h neste cartão: parei para não brigar com outro escritor` });
        return false;
      });
      if (plano.mudancas.some((m) => m.tipo === 'etapa' && m.alvo === 'PERDIDO')) {
        // a trava da perda automática (consulta futura, pagou o antecipado, Quente/Morno) vale JÁ no plano — no seco também —, olhando o cartão COMO ESTÁ
        const trava = travaDaPerdaAutomatica(l, agoraEpoch);
        if (trava) segurarOPerdido(plano, `trava da perda automática: ${trava.motivo}`);
      }
      const mesmaConversa = !!ultimo && ultimo.ultimaMsgId === ultimaId;
      // plano igual ao do último registro NO MESMO MODO, na mesma conversa: nada de linha nova (idempotência)
      // «pulou» não conta: o plano não foi aplicado e tem de ser tentado de novo. E a final que RELEU um cartão sem nada a fazer anota
      // a leitura: é o que o manda para o fim da fila
      if (!(rodada === 'final' && releu && !plano.mudancas.length) && mesmaConversa && ultimo.modo === (seco ? 'seco' : 'ligado') && assinatura(ultimo.plano) === assinatura(plano) && ultimo.resultado !== 'erro' && ultimo.resultado !== 'pulou' && !chamou) {
        resumo.semMensagemNova++;
        continue;
      }
      if (!plano.mudancas.length) {
        await deps.diario.gravar(registro({ nome, unit, leadId, seco, rodada, agora, etapaAntes: etapaNome, etapaDepois: null, resultado: 'sem_mudanca', motivoPulo: plano.pulos[0]?.porque ?? null, fatos, resumoConversa, recusas, plano, aplicado: null, ultimaId, ultimaEm, chamou, inicio }));
        continue;
      }
      resumo.comMudanca++;

      // o bloco deste cartão no relatório à secretária, para as mudanças dadas (null = nada que a equipe tivesse preenchido)
      const bloco = (mudancas: Mudanca[]) => {
        const linhas = ajustesNoPreenchido(mudancas, cartao.ultimosMeus, cartao.etapa);
        return linhas.length ? blocoDoCartao(linkDoCartao(unit, leadId), leadId, nome, linhas) : null;
      };

      // 8) seco: só registra (diário + a tela «Só no papel»)
      if (seco) {
        plano.relatorio = bloco(plano.mudancas) ?? undefined;
        for (const m of plano.mudancas) {
          if (m.tipo === 'campo') deps.simular(unit, ID_ORGANIZACAO_IA, { leadId, acao: 'gravaria', alvo: nomeDoCampo(m.campo), valor: m.depois, noCartao: m.antes, deEtapa: etapaNome, motivo: motivoDaTela(m) });
          else deps.simular(unit, ID_ORGANIZACAO_IA, { leadId, acao: 'moveria', alvo: m.depois, deEtapa: m.antes, valor: m.motivoDePerda ?? m.motivoDaEspera ?? null, motivo: motivoDaTela(m) });
        }
        await deps.diario.gravar(registro({ nome, unit, leadId, seco, rodada, agora, etapaAntes: etapaNome, etapaDepois: etapaDepoisDe(plano), resultado: 'planejou', motivoPulo: null, fatos, resumoConversa, recusas, plano, aplicado: null, ultimaId, ultimaEm, chamou, inicio }));
        continue;
      }

      // 9) ligado: relê o cartão e confere TUDO de novo antes de escrever (a SDR pode ter mexido nesse meio tempo)
      const fresco = await kommo.getLead(leadId);
      const etiquetado = [...ETIQUETAS_DE_NAO_CONTATAR, ETIQUETA_CURRICULO].find((t) => temEtiqueta(fresco, t));
      const mudou = etiquetado ? `ganhou a etiqueta ${etiquetado}` : cartaoMudou(l, fresco);
      if (mudou) {
        resumo.pulados++;
        await deps.diario.gravar(registro({ nome, unit, leadId, seco, rodada, agora, etapaAntes: etapaNome, etapaDepois: null, resultado: 'pulou', motivoPulo: `o cartão mudou enquanto a IA lia (${mudou}): não escrevi`, fatos, resumoConversa, recusas, plano, aplicado: null, ultimaId, ultimaEm, chamou, inicio }));
        continue;
      }
      if (deps.estado(unit.slug) !== 'ligado') {
        resumo.encerrou = 'a chave foi desligada enquanto a IA lia';
        break;
      }
      await deps.pausa(PAUSA_ESCRITA_MS);
      const aplicado = await aplicarPlano({ unit, kommo, funis, deps, lead: fresco, etapaNome, plano, campos, config });
      escritas++;
      resumo.aplicados += aplicado.feito.length ? 1 : 0;
      const falhou = aplicado.falhou.length > 0;
      const relato = bloco(plano.mudancas.filter((m) => aplicado.feito.includes(m.tipo === 'campo' ? m.campo : 'etapa')));
      if (relato) relatados.push(relato);
      await deps.diario.gravar(registro({ nome, unit, leadId, seco, rodada, agora, etapaAntes: etapaNome, etapaDepois: aplicado.feito.includes('etapa') ? etapaDepoisDe(plano) : null, resultado: falhou ? (aplicado.feito.length ? 'aplicou_parte' : 'erro') : 'aplicou', motivoPulo: falhou ? aplicado.falhou.join(' | ').slice(0, 500) : null, fatos, resumoConversa, recusas, plano, aplicado: { ...aplicado, ...(relato ? { relatorio: relato } : {}) }, ultimaId, ultimaEm, chamou, inicio }));
      logger.warn({ unit: unit.slug, leadId, feito: aplicado.feito, falhou: aplicado.falhou, antes: etapaNome, depois: etapaDepoisDe(plano) }, 'organizacao-ia: cartão organizado');
    } catch (err) {
      resumo.erros++;
      logger.warn({ err: String(err), unit: unit.slug, leadId }, 'organizacao-ia: erro num cartão — pulei');
      if (erroPermanente(err)) {
        // conta sem escopo de conversas: não adianta insistir cartão a cartão
        resumo.encerrou = 'o Kommo recusou a leitura de conversas (403): confira o escopo do token';
        break;
      }
    }
  }
  if (relatados.length && deps.relatorio.ligado(unit.slug)) {
    if (!config.grupoDoRelatorio) logger.warn({ unit: unit.slug }, 'organizacao-ia: relatório ligado sem `grupo_relatorio` nos parâmetros — não mandei (o texto está no diário)');
    else {
      // em partes: a Evolution corta em 1500 letras e responde ok
      const partes = partesDoRelatorio(relatados);
      let falharam = 0;
      for (const parte of partes) {
        if (!(await deps.relatorio.enviar(config.grupoDoRelatorio, parte).catch(() => false))) falharam++;
        await deps.pausa(PAUSA_ESCRITA_MS);
      }
      if (falharam) logger.warn({ unit: unit.slug, cartoes: relatados.length, partes: partes.length, falharam }, 'organizacao-ia: parte do relatório não saiu (o texto está no diário)');
    }
  }
  return resumo;
}

function registro(o: {
  nome?: string;
  unit: Unit;
  leadId: number;
  seco: boolean;
  rodada: Rodada;
  agora: Date;
  etapaAntes: string | null;
  etapaDepois: string | null;
  resultado: Registro['resultado'];
  motivoPulo: string | null;
  fatos: Fatos;
  resumoConversa: ResumoDaConversa;
  recusas: string[];
  plano: Plano | null;
  aplicado: Registro['aplicado'];
  ultimaId: string | null;
  ultimaEm: Date | null;
  chamou: RespostaDaIa | null;
  inicio: number;
}): Registro {
  return {
    unitId: o.unit.id,
    kommoLeadId: o.leadId,
    modo: o.seco ? 'seco' : 'ligado',
    rodada: o.rodada,
    criadoEm: o.agora,
    ultimaMsgId: o.ultimaId,
    ultimaMsgEm: o.ultimaEm,
    etapaAntes: o.etapaAntes,
    etapaDepois: o.etapaDepois,
    resultado: o.resultado,
    motivoPulo: o.motivoPulo,
    fatos: { fatos: o.fatos, resumo: o.resumoConversa, recusas: o.recusas, ...(o.nome ? { nome: o.nome } : {}) },
    plano: o.plano,
    aplicado: o.aplicado,
    modelo: o.chamou ? MODELO : null,
    tokensEntrada: o.chamou?.entrada ?? null,
    tokensSaida: o.chamou?.saida ?? null,
    custoUsd: o.chamou?.custoUsd ?? null,
    duracaoMs: Date.now() - o.inicio,
  };
}

async function registrarPulo(deps: DepsDaOrganizacao, unit: Unit, leadId: number, seco: boolean, rodada: Rodada, agora: Date, etapaNome: string, motivo: string, ultimaId: string | null, ultimaEm: Date | null, r: RespostaDaIa, duracaoMs: number): Promise<void> {
  await deps.diario.gravar({
    unitId: unit.id, kommoLeadId: leadId, modo: seco ? 'seco' : 'ligado', rodada, criadoEm: agora, ultimaMsgId: ultimaId, ultimaMsgEm: ultimaEm,
    etapaAntes: etapaNome, etapaDepois: null, resultado: 'erro', motivoPulo: motivo, fatos: null, plano: null, aplicado: null,
    modelo: MODELO, tokensEntrada: r.entrada, tokensSaida: r.saida, custoUsd: r.custoUsd, duracaoMs,
  });
}

function etapaDepoisDe(p: Plano): string | null {
  const e = p.mudancas.find((m): m is MudancaDeEtapa => m.tipo === 'etapa');
  return e && !e.soCampos ? e.depois : null;
}

/** «Maria Aparecida da Silva» → «Maria S.». O nome inteiro nunca vai para o diário (só o primeiro nome e a inicial do último). */
export function mascararNome(nome: string | null | undefined): string {
  const partes = (nome ?? '').replace(/[0-9/()\-_.]+/g, ' ').trim().split(/\s+/).filter((x) => x.length > 1 && !/^(lead|de|da|do|dos|das|e)$/i.test(x));
  if (!partes.length) return 'sem nome';
  const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1).toLowerCase();
  return partes.length === 1 ? cap(partes[0]) : `${cap(partes[0])} ${partes[partes.length - 1].charAt(0).toUpperCase()}.`;
}


/** Tira do plano o PERDIDO (e o Frio que só existia para ele) e diz por quê. */
export function segurarOPerdido(plano: Plano, porque: string): void {
  plano.mudancas = plano.mudancas.filter((m) => !(m.tipo === 'etapa' && m.alvo === 'PERDIDO') && !(m.tipo === 'campo' && m.campo === 'qualificacao' && m.depois === 'Frio'));
  plano.pulos.push({ oQue: 'etapa', porque: `PERDIDO seguro: ${porque}` });
}

export const nomeDoCampo = (c: CampoOrganizado) => NOME_DO_CAMPO[c];

function motivoDaTela(m: Mudanca): string {
  const base = m.porque;
  return (m.trecho ? `${base} · paciente: «${m.trecho}»` : base).slice(0, 480);
}

/** O cartão mudou entre a leitura e a escrita? (etapa ou os campos que a regra olhou) */
export function cartaoMudou(antes: KommoLead, depois: KommoLead): string | null {
  if (antes.status_id !== depois.status_id || antes.pipeline_id !== depois.pipeline_id) return 'mudou de etapa';
  if (depois.closed_at) return 'foi fechado';
  const v = (l: KommoLead) => JSON.stringify((l.custom_fields_values ?? []).map((c) => [c.field_id, (c.values ?? []).map((x) => x.value ?? null)]).sort());
  // só a SDR/outro robô mexendo em campo importa, e só o que a regra olha; o `updated_at` sozinho muda com qualquer toque
  return v(antes) === v(depois) ? null : 'um campo foi alterado';
}

// ─── aplicar (só com a chave «ligado») ───────────────────────────────────────────────────────────────────────

interface AplicarEntrada {
  unit: Unit;
  kommo: KommoDaOrganizacao;
  funis: Pick<Funis, 'comercialId' | 'idDe'>;
  deps: DepsDaOrganizacao;
  lead: KommoLead;
  etapaNome: string;
  plano: Plano;
  campos: CamposDaConta;
  config: ConfigDaUnidade;
}

type ItemDoLote = { field_id: number; values: Array<Record<string, unknown>> };

/** O PATCH de campo no formato do Kommo, já com o tipo da conta. Lança se a conta não tem o campo ou o valor não cabe nele. */
function itemDeCampo(def: DefinicaoDoCampo | null, nome: string, valor: string | number | string[]): ItemDoLote {
  if (!def) throw new Error(`a conta não tem o campo ${nome}`);
  return { field_id: def.id, values: valoresDoCampo(def.id, def.type as KommoFieldType, valor, def.enums ?? []) };
}

export async function aplicarPlano(a: AplicarEntrada): Promise<{ feito: string[]; falhou: string[] }> {
  const { unit, kommo, lead, plano, campos } = a;
  const feito: string[] = [];
  const falhou: string[] = [];
  const itens: Array<{ chave: string; item: ItemDoLote }> = [];
  const defDoCampo: Record<CampoOrganizado, DefinicaoDoCampo | null> = { qualificacao: campos.qualificacao, queixa: campos.queixa, regiao_dor: campos.regiaoDaDor, cidade: campos.cidade };
  for (const m of plano.mudancas) {
    if (m.tipo !== 'campo') continue;
    try {
      // o campo de lista só aceita opção que a conta tem (valoresDoCampo cai em texto se não achar: aqui recusamos)
      const def = defDoCampo[m.campo];
      if (def && (def.type === 'select' || def.type === 'radiobutton') && !(def.enums ?? []).some((e) => normalizar(e.value) === normalizar(m.depois))) throw new Error(`a opção «${m.depois}» não existe no campo ${nomeDoCampo(m.campo)}`);
      itens.push({ chave: m.campo, item: itemDeCampo(def, nomeDoCampo(m.campo), m.depois) });
    } catch (err) {
      falhou.push(`${m.campo}: ${String(err).slice(0, 160)}`);
    }
  }
  const etapa = plano.mudancas.find((m): m is MudancaDeEtapa => m.tipo === 'etapa');

  try {
    if (etapa && etapa.alvo !== 'PERDIDO') {
      // ESPERA / NEGOCIAÇÃO / CONFERIR: etapa + campos num PATCH só (se o Kommo recusar um valor, o cartão não anda sem ele)
      const extra: Array<{ chave: string; item: ItemDoLote }> = [];
      if (etapa.alvo === 'ESPERA') {
        try {
          // o motivo que alguém já escolheu fica
          if (etapa.motivoDaEspera && valorTexto(lead, campos.motivoEspera) === null) {
            // a opção tem de existir na conta: sem ela o Kommo recusaria o PATCH inteiro
            const cabe = (campos.motivoEspera?.enums ?? []).some((e) => normalizar(e.value) === normalizar(etapa.motivoDaEspera as string));
            if (cabe) extra.push({ chave: 'motivo_espera', item: itemDeCampo(campos.motivoEspera, '⊘ Motivo da espera', etapa.motivoDaEspera) });
            // sem data E sem motivo a espera não diz nada a ninguém: o cartão não anda
            else if (etapa.origemDaData === 'sem_data') throw new Error(`sem data para retomar e a opção «${etapa.motivoDaEspera}» do motivo da espera não existe nesta conta: não movi`);
            // com data, move sem o motivo e diz que faltou (aplicou_parte)
            else if (campos.motivoEspera) falhou.push(`motivo da espera: a opção «${etapa.motivoDaEspera}» não existe no campo desta conta (movi sem o motivo)`);
          }
          // sem data combinada (`dias_retomar_padrao: null`) o cartão anda sem «Retomar em»
          if (etapa.origemDaData !== 'sem_data') {
            if (!campos.retomarEm) throw new Error('a conta não tem o campo ◷ Retomar em');
            extra.push({ chave: 'retomar_em', item: itemDeCampo(campos.retomarEm, '◷ Retomar em', Math.floor(Date.parse(`${etapa.retomarEm}T12:00:00Z`) / 1000)) });
          }
        } catch (err) {
          // o que a espera precisa (a data, ou o motivo quando não há data) não entra: não movo
          falhou.push(`etapa: ${String(err).slice(0, 160)}`);
          return finalizarCampos(kommo, lead.id, itens, feito, falhou);
        }
      }
      const todos = [...itens, ...extra];
      if (etapa.soCampos) {
        if (todos.length) await kommo.gravarCamposDoLead(lead.id, todos.map((x) => x.item));
        feito.push(...todos.map((x) => x.chave));
      } else {
        const alvo = a.funis.idDe('COMERCIAL', etapa.alvo === 'ESPERA' ? ETAPA.ESPERA : etapa.alvo === 'NEGOCIACAO' ? ETAPA.NEGOCIACAO : ETAPA.CONFERIR);
        if (!alvo) {
          falhou.push(`etapa: a conta não tem a etapa ${etapa.depois}`);
          return finalizarCampos(kommo, lead.id, itens, feito, falhou);
        }
        await kommo.moverCartao(lead.id, { statusId: alvo.statusId, pipelineId: alvo.pipelineId, campos: todos.map((x) => x.item) });
        feito.push(...todos.map((x) => x.chave), 'etapa');
      }
    } else if (etapa && etapa.alvo === 'PERDIDO') {
      // primeiro o fecho do `parados` (NO_FOLLOW_UP antes do status, motivo, loss reason, trava da perda automática, nota); a ★ só
      // esfria DEPOIS dele: cartão que o fecho segurou não pode ficar Frio e aberto, sem a proteção contra os outros robôs
      const d: DecisaoParado = {
        para: 'PERDIDO',
        regra: `a IA leu a conversa: ${etapa.porque}`,
        dias: 0,
        motivoPerda: etapa.motivoDePerda,
        campo: etapa.motivoDePerda ? { nome: CAMPO.MOTIVO_NAO_AGENDAMENTO, opcao: etapa.motivoDePerda } : undefined,
        semRegua: true,
        etiquetas: [TAG_SEM_REGUA],
        etiquetaObrigatoria: true,
        nota: `Movido de ${a.etapaNome} para PERDIDO pela IA, que leu a conversa. Motivo: ${etapa.motivoDePerda}. ${etapa.porque}. Etiqueta ${TAG_SEM_REGUA} aplicada antes: a régua de PERDIDO não manda mensagem. Se o paciente voltar a escrever, a Sofia retoma.`,
      };
      const r = await a.deps.fecharPerdido(unit, kommo, a.funis, lead.id, a.etapaNome, d, lead);
      if (r === 'fechou') feito.push('etapa');
      else falhou.push(`etapa: PERDIDO não foi feito (${r === 'travado' ? 'a trava da perda automática segurou o cartão' : r === 'sem-etiqueta' ? 'a etiqueta NO_FOLLOW_UP não entrou' : 'o cartão mudou de etapa no meio'})`);
      await finalizarCampos(kommo, lead.id, r === 'fechou' ? itens : itens.filter((x) => x.chave !== 'qualificacao'), feito, falhou);
    } else if (itens.length) {
      await kommo.gravarCamposDoLead(lead.id, itens.map((x) => x.item));
      feito.push(...itens.map((x) => x.chave));
    }
  } catch (err) {
    falhou.push(`${String(err).slice(0, 200)}`);
  }

  // a nota curta (chave opcional, desligada até a Dra. Luana responder): nunca impede o resto
  if (a.config.notaNoCartao && feito.length) {
    // a etapa vem primeiro: a nota é cortada em TAMANHO_DA_NOTA e uma queixa longa não pode comer o aviso da espera sem data
    const texto = `IA organizou o cartão: ${plano.mudancas.filter((m) => foiFeita(m, feito)).sort((x, y) => Number(y.tipo === 'etapa') - Number(x.tipo === 'etapa')).map((m) => (m.tipo === 'campo' ? `${nomeDoCampo(m.campo)} → ${m.depois}` : m.soCampos ? `EM ESPERA completada${m.retomarEm ? ` (retomar em ${m.retomarEm.split('-').reverse().join('/')})` : esperaSemData(m, feito)}` : `etapa → ${m.depois}${esperaSemData(m, feito)}`)).join('; ')}.`;
    await kommo.addLeadNote(lead.id, texto.slice(0, TAMANHO_DA_NOTA)).catch((err) => logger.warn({ err: String(err), unit: unit.slug, leadId: lead.id }, 'organizacao-ia: não consegui deixar a nota'));
  }
  return { feito, falhou };
}

/** A mudança entrou no cartão? `soCampos` não move a etapa: vale o motivo ou a data que ela gravou. */
const foiFeita = (m: Mudanca, feito: readonly string[]): boolean =>
  m.tipo === 'campo' ? feito.includes(m.campo) : m.soCampos ? feito.includes('motivo_espera') || feito.includes('retomar_em') : feito.includes('etapa');

/** O que a nota diz da espera sem data (só cita o motivo que de fato entrou). */
function esperaSemData(m: MudancaDeEtapa, feito: readonly string[]): string {
  if (m.origemDaData !== 'sem_data') return '';
  const porque = m.dataRecusada ? `data do paciente (${m.dataRecusada.split('-').reverse().join('/')}) fora do prazo` : 'sem data combinada';
  return ` (${feito.includes('motivo_espera') ? `motivo da espera: ${m.motivoDaEspera}; ` : ''}${porque}, «Retomar em» não preenchido)`;
}

async function finalizarCampos(kommo: KommoDaOrganizacao, leadId: number, itens: Array<{ chave: string; item: ItemDoLote }>, feito: string[], falhou: string[]): Promise<{ feito: string[]; falhou: string[] }> {
  try {
    if (itens.length) {
      await kommo.gravarCamposDoLead(leadId, itens.map((x) => x.item));
      feito.push(...itens.map((x) => x.chave));
    }
  } catch (err) {
    falhou.push(String(err).slice(0, 200));
  }
  return { feito, falhou };
}

// ─── as dependências de verdade ──────────────────────────────────────────────────────────────────────────────

const cacheFunis = new Map<string, { em: number; funis: Funis }>();
const cacheCampos = new Map<string, { em: number; defs: DefinicaoDoCampo[] }>();

export const depsReais: DepsDaOrganizacao = {
  agora: () => new Date(),
  estado: (slug) => estadoDaOrganizacaoIa(slug),
  config: (unit) => parametrosParaProducao(unit.slug, unit.pipelineIntents),
  kommo: (unit) => createKommoClient(unit),
  funis: async (unit, kommo) => {
    const hit = cacheFunis.get(unit.id);
    if (hit && Date.now() - hit.em < CACHE_TTL_MS) return hit.funis;
    const funis = await carregarFunis(kommo as KommoClient);
    if (funis) cacheFunis.set(unit.id, { em: Date.now(), funis });
    return funis;
  },
  campos: async (unit, kommo) => {
    const hit = cacheCampos.get(unit.id);
    if (hit && Date.now() - hit.em < CACHE_TTL_MS) return hit.defs;
    const defs = (await kommo.listarCamposDoCartao()) as DefinicaoDoCampo[];
    cacheCampos.set(unit.id, { em: Date.now(), defs });
    return defs;
  },
  grupo: (unit) => grupoDaUnidade(unit.id),
  falas: (kommo, leadId) => lerFalasDoCartao(kommo as KommoClient, leadId),
  transcrever: (unit, falas) => transcreverAudios(unit, falas, MAX_AUDIOS),
  perguntar: async (unit, system, user) => {
    const r = await chamarAnthropic(unit, { modelo: MODELO, maxTokens: MAX_TOKENS, timeoutMs: TIMEOUT_IA_MS, system, user });
    if (!r.ok) {
      logger.warn({ unit: unit.slug, motivo: r.motivo }, 'organizacao-ia: a IA não leu a conversa — não fiz nada');
      return null;
    }
    return { texto: r.texto, entrada: r.entrada, saida: r.saida, custoUsd: calculateCost(MODELO, r.entrada, r.saida) };
  },
  consultaNaFranquia: async (unit, lead) => {
    // sem o CRM da franquia ligado, `franquiaDoPaciente` responderia «nada consta»: isso é «não sei», não «não tem consulta»
    if (!unit.spineEnabled || !unit.spineToken) return null;
    try {
      const f = await franquiaDoPaciente(unit, lead.id, lead.name ?? null, Math.floor(Date.now() / 1000));
      return f.consultaFutura || f.emAndamento;
    } catch (err) {
      logger.warn({ err: String(err), unit: unit.slug, leadId: lead.id }, 'organizacao-ia: não consegui conferir a agenda da franquia');
      return null;
    }
  },
  contaTemNoFollowUp: async (unit, kommo) => (await contaTemEtiqueta(unit, kommo as KommoClient, TAG_SEM_REGUA)) === true,
  fecharPerdido: (unit, kommo, funis, leadId, etapa, d, cartao) => fecharOuSegurar(unit, kommo as KommoClient, funis as Funis, leadId, etapa, d, false, ID_ORGANIZACAO_IA, cartao),
  diario: diarioReal,
  simular: registrarSimulacao,
  relatorio: { ligado: (slug) => relatorioLigado(slug), enviar: enviarRelatorio },
  pausa: (ms) => new Promise((r) => setTimeout(r, ms)),
};

// ─── o relógio ───────────────────────────────────────────────────────────────────────────────────────────────

/** Hora local da unidade como minutos do dia. */
export function minutoLocal(agora: Date, tz: string): number {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour12: false, hour: '2-digit', minute: '2-digit' }).formatToParts(agora);
  return (Number(p.find((x) => x.type === 'hour')?.value ?? 0) % 24) * 60 + Number(p.find((x) => x.type === 'minute')?.value ?? 0);
}

/** A hora da varredura final: a da config, senão o fim da agenda da clínica + 30 min (minutos do dia). */
export function minutoDaVarreduraFinal(unit: Pick<Unit, 'spineAgendaEnd'>, config: Pick<ConfigDaUnidade, 'horaVarreduraFinal'>): number {
  const hhmm = config.horaVarreduraFinal ?? unit.spineAgendaEnd ?? '18:00';
  const [h, m] = hhmm.split(':').map(Number);
  const base = (Number.isFinite(h) ? h : 18) * 60 + (Number.isFinite(m) ? m : 0);
  return config.horaVarreduraFinal ? base : base + 30;
}

/** Qual rodada vale agora nesta unidade: a final (uma vez por dia, a partir da hora dela), a do dia, ou nenhuma. */
export const MAX_TENTATIVAS_DA_FINAL = 3;
const tentativasDaFinal = new Map<string, number>();
export function _zerarTentativasDaFinalParaTeste(): void {
  tentativasDaFinal.clear();
}

export async function qualRodada(unit: Unit, config: ConfigDaUnidade, deps: Pick<DepsDaOrganizacao, 'agora' | 'diario'>): Promise<Rodada | null> {
  const agora = deps.agora();
  const tz = fusoDaUnidade(unit);
  const min = minutoLocal(agora, tz);
  if (min >= minutoDaVarreduraFinal(unit, config)) {
    // a final que falha ou que não achou cartão nenhum NÃO deixa linha no diário: sem este teto ela se repetiria a cada 10 min
    // e tiraria as rodadas do dia do ar (cada tentativa é uma varredura inteira de eventos e de etapas)
    const chave = `${unit.id}:${dataLocalISO(agora, tz)}`;
    if ((tentativasDaFinal.get(chave) ?? 0) < MAX_TENTATIVAS_DA_FINAL && !(await deps.diario.finalDesde(unit.id, inicioDoDiaLocal(agora, tz)))) {
      tentativasDaFinal.set(chave, (tentativasDaFinal.get(chave) ?? 0) + 1);
      if (tentativasDaFinal.size > 50) for (const k of tentativasDaFinal.keys()) if (!k.endsWith(dataLocalISO(agora, tz))) tentativasDaFinal.delete(k);
      return 'final';
    }
  }
  return min >= DIA_COMECA_H * 60 && min < DIA_TERMINA_H * 60 ? 'durante' : null;
}

let timer: NodeJS.Timeout | null = null;
let rodando = false;

const avisadoSemParametros = new Map<string, number>();
/** A chave está ligada mas os parâmetros não: avisa no log, no máximo de 6 em 6 horas por unidade (não é erro; é a espera combinada). */
function avisarSemParametros(slug: string, motivo: string): void {
  if (Date.now() - (avisadoSemParametros.get(slug) ?? 0) < 6 * 3_600_000) return;
  avisadoSemParametros.set(slug, Date.now());
  logger.warn({ unit: slug, motivo }, 'organizacao-ia: a chave está em seco/ligado, mas os parâmetros da clínica não estão carregados — não fiz nada');
}

export async function varrerTudo(deps: DepsDaOrganizacao = depsReais): Promise<ResumoDaRodada[]> {
  const out: ResumoDaRodada[] = [];
  const unidades = await prisma.unit.findMany({ where: { slug: { in: [...UNIDADES_DA_ORGANIZACAO] } } });
  for (const u of unidades) {
    try {
      if (deps.estado(u.slug) === 'desligado') continue;
      const parametros = deps.config(u);
      if (!parametros) continue;
      if (!parametros.ok) {
        avisarSemParametros(u.slug, parametros.motivo);
        continue;
      }
      const config = parametros.config;
      const rodada = await qualRodada(u, config, deps);
      if (!rodada) continue;
      const r = await rodarUnidade(u, rodada, deps);
      // final que terminou sem bater em teto está feita, mesmo sem ter achado cartão para registrar (senão repetiria a cada 10 min)
      if (rodada === 'final' && !r.encerrou) tentativasDaFinal.set(`${u.id}:${dataLocalISO(deps.agora(), fusoDaUnidade(u))}`, MAX_TENTATIVAS_DA_FINAL);
      out.push(r);
      logger.info({ ...r }, 'organizacao-ia: rodada');
    } catch (err) {
      logger.warn({ err: String(err), unit: u.slug }, 'organizacao-ia: a rodada falhou');
    }
  }
  return out;
}

async function tick(): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    await varrerTudo();
  } catch (err) {
    // banco fora na hora da rodada: sem isto a rejeição derruba o processo inteiro do agente
    logger.warn({ err: String(err) }, 'organizacao-ia: a varredura falhou');
  } finally {
    rodando = false;
  }
}

export function startOrganizacaoIaWorker(): void {
  if (timer) return;
  timer = setInterval(() => void tick(), RODADA_MS);
  logger.info({ unidades: UNIDADES_DA_ORGANIZACAO, rodadaMin: RODADA_MS / 60_000 }, 'organizacao-ia: worker iniciado (cada unidade só roda com a chave em «seco» ou «ligado»)');
}

export function stopOrganizacaoIaWorker(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

