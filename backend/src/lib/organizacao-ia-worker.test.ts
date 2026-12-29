/**
 * Organização do cartão pela IA, ponta a ponta com Kommo, IA, franquia e banco de mentira.
 *
 * Prova: chave desligada não faz nada; SECO lê e decide mas NÃO toca no Kommo (nenhuma escrita) e deixa o diário; conversa sem mensagem
 * nova não volta à IA; plano igual não gera linha nova; LIGADO escreve campo/etapa pelo caminho certo (EM ESPERA com «Retomar em» num
 * PATCH só, PERDIDO pelo fecho do `parados` com NO_FOLLOW_UP, campos antes); cartão que mudou enquanto a IA lia não é escrito; tetos por
 * rodada; IA fora do ar encerra a rodada; chave desligada no meio para.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import type { KommoLead } from '../services/kommo.service.js';
import type { FalaDaConversa } from './sugestao-motivo.js';
import type { Estado } from './automacoes-estado.js';
import {
  MAX_ESCRITAS,
  MAX_GRAVACOES_POR_CAMPO_DIA,
  MAX_LEITURAS,
  MAX_IA,
  aplicarPlano,
  depsReais,
  cartaoMudou,
  etapaDoCartao,
  gravacoesDoCampo,
  inicioDoDiaLocal,
  mascararNome,
  minutoDaVarreduraFinal,
  minutoLocal,
  qualRodada,
  _zerarTentativasDaFinalParaTeste,
  _zerarRecuoDaIaParaTeste,
  MAX_TENTATIVAS_DA_FINAL,
  rodarUnidade,
  ultimosMeus,
  camposDaConta,
  type DefinicaoDoCampo,
  type DepsDaOrganizacao,
  type KommoDaOrganizacao,
  type Registro,
} from './organizacao-ia-worker.js';
import { prisma } from './prisma.js';
import { relatorioLigado, partesDoRelatorio, blocoDoCartao } from './organizacao-ia-relatorio.js';
import { lerConfigDaUnidade, parametrosDe, SUGESTOES_DA_UNIDADE } from './organizacao-ia-config.js';
import type { FatosBrutos } from './organizacao-ia-regras.js';

// terça 22/12/2026, 15:00 em Brasília
const AGORA = new Date('2026-12-22T18:00:00Z');
const AGORA_S = Math.floor(AGORA.getTime() / 1000);
const hora = (h: number) => AGORA_S - Math.round(h * 3600);

const COMERCIAL = 100;
const ST = { ENTRADA: 1, QUALIF: 2, ESPERA: 3, CONFERIR: 4, AGENDADO: 5, NAO_COMP: 6, COMPARECEU: 7, NEGOCIACAO: 8 };
const NOMES: Record<number, string> = { 1: 'Incoming leads', 2: 'EM QUALIFICAÇÃO', 3: 'EM ESPERA', 4: 'CONFERIR NA FRANQUIA', 5: 'AGENDADO', 6: 'NÃO COMPARECEU', 7: 'COMPARECEU', 8: 'EM NEGOCIAÇÃO', 142: 'GANHO / CONCLUÍDO', 143: 'PERDIDO' };
const POR_NOME: Record<string, number> = { 'EM ESPERA': 3, 'EM NEGOCIAÇÃO': 8, 'CONFERIR NA FRANQUIA': 4, 'EM QUALIFICAÇÃO': 2, COMPARECEU: 7, 'Incoming leads': 1 };
const funis = {
  comercialId: COMERCIAL,
  tratamentoId: 200,
  nomeDe: (p: number, s: number) => (p === COMERCIAL && NOMES[s] ? { funil: 'COMERCIAL' as const, status: NOMES[s] } : null),
  idDe: (_f: string, nome: string) => (POR_NOME[nome] ? { pipelineId: COMERCIAL, statusId: POR_NOME[nome] } : null),
} as unknown as NonNullable<Awaited<ReturnType<DepsDaOrganizacao['funis']>>>;

const DEFS: DefinicaoDoCampo[] = [
  { id: 1, name: '★ Qualificação (Quente/Morno/Frio)', type: 'select', enums: [{ id: 10, value: 'Quente' }, { id: 11, value: 'Morno' }, { id: 12, value: 'Frio' }] },
  { id: 2, name: '✎ Queixa', type: 'textarea' },
  { id: 3, name: '⚕ Região da dor', type: 'select', enums: [{ id: 30, value: 'Lombar' }, { id: 31, value: 'Cervical' }, { id: 32, value: 'Torácica' }, { id: 33, value: 'Outra' }, { id: 34, value: 'Não informada' }] },
  { id: 4, name: '⌂ Cidade', type: 'textarea' },
  { id: 5, name: '⊘ Motivo da espera', type: 'select', enums: [{ id: 50, value: 'Vai decidir' }, { id: 51, value: 'Financeiro agora não' }] },
  { id: 6, name: '◷ Retomar em', type: 'date' },
];

function unidade(slug = 'doutor-hernia-salto', extra: Partial<Unit> = {}): Unit {
  return { id: `u-${slug}`, slug, name: 'Clínica Teste', kommoAccessToken: 'tk', pipelineIntents: null, spineAgendaDays: [1, 2, 3, 4, 5], spineAgendaEnd: '18:00', spineTimezone: 'America/Sao_Paulo', kommoPausedFieldId: null, ...extra } as unknown as Unit;
}

function lead(id: number, extra: Partial<KommoLead> & { campos?: Record<number, string | number> } = {}): KommoLead {
  const { campos = {}, ...resto } = extra;
  return {
    id, name: `Lead ${id}`, status_id: ST.QUALIF, pipeline_id: COMERCIAL, updated_at: hora(1), custom_fields_values: Object.entries(campos).map(([fid, v]) => ({ field_id: Number(fid), values: [{ value: v }] })),
    _embedded: { tags: [], contacts: [{ id: id * 10, is_main: true }] }, ...resto,
  } as unknown as KommoLead;
}

const AD = 'Olá! Tenho interesse e queria mais informações, por favor.';
const fala = (autor: FalaDaConversa['autor'], texto: string, em: number): FalaDaConversa => ({ autor, texto, em });
const CONVERSA_QUENTE = (h = 2): FalaDaConversa[] => [
  fala('PACIENTE', AD, hora(h + 2)), fala('SOFIA', 'Bom dia! Com quem eu falo?', hora(h + 2) + 60),
  fala('PACIENTE', 'Tenho dor lombar há 2 anos, quero agendar uma avaliação. Moro em Salto, tem horário amanhã?', hora(h)),
];
const BRUTOS_QUENTE: FatosBrutos = {
  cidade: 'Salto', trecho_cidade: 'Tenho dor lombar há 2 anos, quero agendar uma avaliação. Moro em Salto, tem horário amanhã?', dor_tratada: 'sim', regiao_da_dor: 'Lombar',
  trecho_dor: 'Tenho dor lombar há 2 anos, quero agendar uma avaliação. Moro em Salto, tem horário amanhã?', quer_avaliar: 'sim', trecho_intencao: 'Tenho dor lombar há 2 anos, quero agendar uma avaliação. Moro em Salto, tem horário amanhã?',
};

interface Mundo {
  estado: Estado;
  leads: Map<number, KommoLead>;
  falas: Map<number, FalaDaConversa[]>;
  brutos: Map<number, FatosBrutos | null>;
  eventos: Map<number, { entradaEm: number; saidaEm: number }>;
  registros: Registro[];
  escritas: string[];
  chamadasIa: number;
  leituras: number[];
  simuladas: Array<{ acao: string; alvo: string }>;
  fechamentos: Array<{ leadId: number; d: { motivoPerda?: string; etiquetas?: string[]; etiquetaObrigatoria?: boolean } }>;
  mudaAntesDeEscrever: ((id: number) => void) | null;
  ultimaLida: number;
  iaFalha: boolean;
  noFollowUp: boolean;
  franquia: boolean | null;
  desligaNoMeio: boolean;
  tetoCampo: number;
  relatorioLigado: boolean;
  relatorios: Array<{ grupo: string; texto: string }>;
}
let m: Mundo;

beforeEach(() => {
  _zerarTentativasDaFinalParaTeste();
  _zerarRecuoDaIaParaTeste();
  m = { estado: 'seco', leads: new Map(), falas: new Map(), brutos: new Map(), eventos: new Map(), registros: [], escritas: [], chamadasIa: 0, leituras: [], simuladas: [], fechamentos: [], mudaAntesDeEscrever: null, ultimaLida: 0, iaFalha: false, noFollowUp: true, franquia: null, desligaNoMeio: false, tetoCampo: 0, relatorioLigado: false, relatorios: [] };
});

function poeLead(id: number, falas: FalaDaConversa[], brutos: FatosBrutos | null, extra: Parameters<typeof lead>[1] = {}, ultimaMsgEm?: number) {
  m.leads.set(id, lead(id, extra));
  m.falas.set(id, falas);
  m.brutos.set(id, brutos);
  const ult = ultimaMsgEm ?? Math.max(...falas.map((f) => f.em ?? 0));
  m.eventos.set(id, { entradaEm: ult, saidaEm: 0 });
}

function deps(): DepsDaOrganizacao {
  const kommo = {
    getLead: async (id: number) => {
      const l = m.leads.get(id);
      if (!l) return '' as unknown as KommoLead;
      return l;
    },
    getContactPhone: async () => '+5511999990000',
    leadsComMensagemDesde: async () => m.eventos,
    listTalks: async () => [],
    listTalkMessages: async () => [],
    listarCamposDoCartao: async () => DEFS as never,
    listLeadTags: async () => [],
    listLeadsPorEtapa: async () => [],
    gravarCamposDoLead: async (id: number, campos: Array<{ field_id: number; values: Array<Record<string, unknown>> | null }>) => {
      if (m.mudaAntesDeEscrever) throw new Error('não devia escrever');
      m.escritas.push(`campos ${id} ${JSON.stringify(campos)}`);
    },
    moverCartao: async (id: number, p: { statusId: number; campos?: unknown[] }) => void m.escritas.push(`mover ${id} ${p.statusId} ${JSON.stringify(p.campos)}`),
    addLeadNote: async (id: number, t: string) => {
      m.escritas.push(`nota ${id} ${t}`);
      return { id: 1 };
    },
  } as unknown as KommoDaOrganizacao;
  return {
    agora: () => AGORA,
    estado: () => m.estado,
    // nos testes as SUGESTÕES valem (produção só vale com os parâmetros confirmados: ver o teste abaixo)
    config: (u) => {
      const c = lerConfigDaUnidade(u.slug, u.pipelineIntents);
      return c ? { ok: true as const, config: c } : null;
    },
    kommo: () => kommo,
    funis: async () => funis,
    campos: async () => DEFS,
    grupo: async () => null,
    falas: async (_k, leadId) => {
      m.leituras.push(leadId);
      m.ultimaLida = leadId;
      const f = m.falas.get(leadId) ?? [];
      return { falas: f.map((x) => ({ ...x })), ultimaId: `msg-${leadId}-${f.length}-${Math.max(...f.map((x) => x.em ?? 0))}` };
    },
    transcrever: async () => undefined,
    perguntar: async () => {
      m.chamadasIa++;
      if (m.iaFalha) return null;
      const b = m.brutos.get(m.ultimaLida);
      return { texto: JSON.stringify(b ?? {}), entrada: 2000, saida: 200, custoUsd: 0.0003 };
    },
    consultaNaFranquia: async () => m.franquia,
    contaTemNoFollowUp: async () => m.noFollowUp,
    fecharPerdido: async (_u, _k, _f, leadId, _e, d) => {
      m.fechamentos.push({ leadId, d });
      m.escritas.push(`perdido ${leadId}`);
      return 'fechou';
    },
    diario: {
      dosCartoes: async (_u, ids, desde) => m.registros.filter((r) => ids.includes(r.kommoLeadId) && r.criadoEm >= desde).sort((a, b) => b.criadoEm.getTime() - a.criadoEm.getTime()),
      vistosNaEspera: async (_u, ids) => {
        const vistos = new Map<number, number>();
        for (const r of [...m.registros].sort((a, b) => a.criadoEm.getTime() - b.criadoEm.getTime()))
          if (ids.includes(r.kommoLeadId) && (/^em espera/i.test(r.etapaAntes ?? '') || (r.modo === 'ligado' && r.etapaDepois === 'EM ESPERA'))) vistos.set(r.kommoLeadId, Math.floor((r.ultimaMsgEm ?? r.criadoEm).getTime() / 1000));
        return vistos;
      },
      chamadasDeIaDesde: async () => 0,
      finalDesde: async () => m.registros.some((r) => r.rodada === 'final'),
      gravar: async (r) => void m.registros.push(r),
    },
    simular: ((_u: unknown, _a: string, s: { acao: string; alvo: string }) => void m.simuladas.push({ acao: s.acao, alvo: s.alvo })) as DepsDaOrganizacao['simular'],
    relatorio: { ligado: () => m.relatorioLigado, enviar: async (grupo, texto) => (m.relatorios.push({ grupo, texto }), true) },
    pausa: async () => undefined,
  };
}

// ── a chave ─────────────────────────────────────────────────────────────────────────────────────────────────

test('chave DESLIGADA: não lê nada, não chama a IA, não escreve (nem o diário)', async () => {
  m.estado = 'desligado';
  poeLead(1, CONVERSA_QUENTE(), BRUTOS_QUENTE);
  const r = await rodarUnidade(unidade(), 'durante', deps());
  assert.equal(r.encerrou, 'chave desligada');
  assert.equal(m.leituras.length, 0);
  assert.equal(m.chamadasIa, 0);
  assert.equal(m.registros.length, 0);
});

test('unidade fora de Salto/Tatuí: a automação não existe lá', async () => {
  m.estado = 'ligado';
  poeLead(1, CONVERSA_QUENTE(), BRUTOS_QUENTE);
  const r = await rodarUnidade(unidade('doutor-hernia-imperatriz'), 'durante', deps());
  assert.equal(r.encerrou, 'unidade fora da automação');
  assert.equal(m.leituras.length, 0);
});

// ── SECO ────────────────────────────────────────────────────────────────────────────────────────────────────

test('SECO: lê a conversa, roda a IA, decide e registra — e NÃO escreve NADA no Kommo (nem campo, nem etapa, nem nota, nem fecho)', async () => {
  m.estado = 'seco';
  poeLead(1, CONVERSA_QUENTE(), BRUTOS_QUENTE);
  poeLead(2, [fala('PACIENTE', AD, hora(30)), fala('SOFIA', 'Bom dia! Com quem eu falo?', hora(30) + 60)], {}, {}, hora(30)); // «Não interagiu»
  poeLead(3, [fala('PACIENTE', AD, hora(6)), fala('SOFIA', 'Bom', hora(6) + 60), fala('PACIENTE', 'Tenho dor na lombar. Vou pensar e falo com minha esposa', hora(5))], { dor_tratada: 'sim', trecho_dor: 'Tenho dor na lombar. Vou pensar e falo com minha esposa', situacao: 'vai_pensar', trecho_situacao: 'Tenho dor na lombar. Vou pensar e falo com minha esposa' });
  const r = await rodarUnidade(unidade(), 'final', deps());
  assert.equal(r.seco, true);
  assert.deepEqual(m.escritas, [], 'nenhuma escrita no Kommo em seco');
  assert.equal(m.fechamentos.length, 0);
  assert.equal(m.chamadasIa, 3);
  assert.equal(m.registros.length, 3);
  assert.ok(m.registros.every((x) => x.modo === 'seco' && x.resultado === 'planejou'));
  const q = m.registros.find((x) => x.kommoLeadId === 1)!;
  assert.equal(q.plano?.mudancas.some((x) => x.tipo === 'campo' && x.campo === 'qualificacao' && x.depois === 'Quente'), true);
  assert.equal(q.modelo, 'claude-haiku-5-5');
  assert.equal(q.etapaAntes, 'EM QUALIFICAÇÃO');
  assert.ok(m.registros.find((x) => x.kommoLeadId === 2)?.etapaDepois === 'PERDIDO');
  assert.ok(m.registros.find((x) => x.kommoLeadId === 3)?.etapaDepois === 'EM ESPERA');
  assert.ok(m.simuladas.some((s) => s.acao === 'gravaria') && m.simuladas.some((s) => s.acao === 'moveria'), 'a tela «Só no papel» recebe o que faria');
});

test('idempotência: a mesma conversa na rodada seguinte NÃO volta à IA nem gera linha nova; mensagem nova volta', async () => {
  m.estado = 'seco';
  poeLead(1, CONVERSA_QUENTE(), BRUTOS_QUENTE);
  await rodarUnidade(unidade(), 'durante', deps());
  assert.equal(m.chamadasIa, 1);
  assert.equal(m.registros.length, 1);
  const r2 = await rodarUnidade(unidade(), 'durante', deps());
  assert.equal(m.chamadasIa, 1, 'sem mensagem nova: nada de IA');
  assert.equal(m.registros.length, 1);
  assert.equal(r2.semMensagemNova, 1);
  // a varredura final recalcula com os fatos guardados (o relógio mudou), sem IA, e plano igual não duplica
  const r3 = await rodarUnidade(unidade(), 'final', deps());
  assert.equal(m.chamadasIa, 1);
  assert.equal(m.registros.length, 1);
  assert.ok(r3.reaproveitados + r3.semMensagemNova >= 1);
  // chegou mensagem nova
  const novas = [...CONVERSA_QUENTE(), fala('PACIENTE', 'Pode ser quinta às 9h?', hora(0.6))];
  m.falas.set(1, novas);
  m.eventos.set(1, { entradaEm: hora(0.6), saidaEm: 0 });
  await rodarUnidade(unidade(), 'durante', deps());
  assert.equal(m.chamadasIa, 2);
});

test('conversa ainda ativa (menos de 30 min): espera esfriar; com mais de 30 min entra', async () => {
  m.estado = 'seco';
  poeLead(1, [...CONVERSA_QUENTE(), fala('PACIENTE', 'Estou aqui ainda', AGORA_S - 10 * 60)], BRUTOS_QUENTE);
  const r = await rodarUnidade(unidade(), 'durante', deps());
  assert.equal(r.candidatos, 0);
  assert.equal(m.leituras.length, 0);
  m.eventos.set(1, { entradaEm: AGORA_S - 40 * 60, saidaEm: 0 });
  await rodarUnidade(unidade(), 'durante', deps());
  assert.equal(m.leituras.length, 1);
});

test('a resposta da IA que não dá para ler não vira decisão nenhuma; IA fora do ar encerra a rodada depois de 3 falhas seguidas', async () => {
  m.estado = 'seco';
  for (let i = 1; i <= 6; i++) poeLead(i, CONVERSA_QUENTE(), BRUTOS_QUENTE);
  m.iaFalha = true;
  const r = await rodarUnidade(unidade(), 'durante', deps());
  assert.equal(r.encerrou, 'a IA falhou várias vezes seguidas');
  assert.equal(m.chamadasIa, 3);
  assert.equal(m.registros.length, 0, 'IA fora do ar: nada é registrado como leitura (tenta de novo depois)');
  assert.deepEqual(m.escritas, []);
  // a rodada seguinte (10 min depois) NÃO bate de novo na IA: a unidade recua (a falha não deixa linha no diário, então o teto do dia não a pegaria)
  const r2 = await rodarUnidade(unidade(), 'durante', deps());
  assert.match(r2.encerrou ?? '', /recuo/);
  assert.equal(m.chamadasIa, 3);
});

// ── LIGADO ──────────────────────────────────────────────────────────────────────────────────────────────────

test('LIGADO: grava Quente, região, queixa e cidade num PATCH só, com os ids/opções da conta — e deixa o diário «aplicou»', async () => {
  m.estado = 'ligado';
  poeLead(1, CONVERSA_QUENTE(), { ...BRUTOS_QUENTE, queixa: 'dor lombar há 2 anos', trecho_queixa: 'Tenho dor lombar há 2 anos, quero agendar uma avaliação. Moro em Salto, tem horário amanhã?' });
  const r = await rodarUnidade(unidade(), 'durante', deps());
  assert.equal(r.aplicados, 1);
  assert.equal(m.escritas.length, 1);
  const corpo = JSON.parse(m.escritas[0].replace(/^campos 1 /, '')) as Array<{ field_id: number; values: Array<Record<string, unknown>> }>;
  const porId = new Map(corpo.map((c) => [c.field_id, c.values[0]]));
  assert.equal(porId.get(1)?.enum_id, 10, 'Quente (id da opção na conta)');
  assert.equal(porId.get(3)?.enum_id, 30, 'Lombar');
  assert.equal(porId.get(4)?.value, 'Salto');
  assert.match(String(porId.get(2)?.value), /dor lombar/);
  const reg = m.registros[0];
  assert.equal(reg.resultado, 'aplicou');
  assert.equal(reg.modo, 'ligado');
  assert.deepEqual(reg.aplicado?.feito.sort(), ['cidade', 'qualificacao', 'queixa', 'regiao_dor']);
  // a próxima rodada: o cartão já está arrumado e nada se repete
  m.leads.set(1, lead(1, { campos: { 1: 'Quente', 2: 'dor lombar há 2 anos', 3: 'Lombar', 4: 'Salto' } }));
  await rodarUnidade(unidade(), 'final', deps());
  assert.equal(m.escritas.length, 1, 'nenhuma regravação');
});

test('LIGADO: «vou pensar» → etapa EM ESPERA com «Retomar em» e motivo, tudo no MESMO PATCH (o cartão não anda sem a data)', async () => {
  m.estado = 'ligado';
  const t = 'Tenho dor na lombar. Vou pensar e falo com minha esposa';
  poeLead(3, [fala('PACIENTE', AD, hora(6)), fala('SOFIA', 'Bom dia!', hora(6) + 60), fala('PACIENTE', t, hora(5))], { dor_tratada: 'sim', trecho_dor: t, situacao: 'vai_pensar', trecho_situacao: t });
  await rodarUnidade(unidade(), 'durante', deps());
  const mover = m.escritas.find((e) => e.startsWith('mover 3 3'));
  assert.ok(mover, `moveu para EM ESPERA: ${m.escritas.join(' | ')}`);
  const campos = JSON.parse(mover!.replace(/^mover 3 3 /, '')) as Array<{ field_id: number; values: Array<Record<string, unknown>> }>;
  assert.equal(campos.find((c) => c.field_id === 5)?.values[0].enum_id, 50, '«Vai decidir»');
  assert.equal(campos.find((c) => c.field_id === 6)?.values[0].value, Math.floor(Date.parse('2026-12-29T12:00:00Z') / 1000), 'Retomar em = +7 dias (29/12)');
  assert.equal(m.registros[0].etapaDepois, 'EM ESPERA');
});

const semPadrao = () => unidade('doutor-hernia-salto', { pipelineIntents: { organizacao_ia: { dias_retomar_padrao: null, nota_no_cartao: true } } as never });
const VOU_PENSAR = 'Tenho dor na lombar. Vou pensar e falo com minha esposa';
const poeQuemVaiPensar = (extra: Partial<FatosBrutos> = {}, cartao: Parameters<typeof lead>[1] = {}) =>
  poeLead(3, [fala('PACIENTE', AD, hora(6)), fala('SOFIA', 'Bom dia!', hora(6) + 60), fala('PACIENTE', VOU_PENSAR, hora(5))], { dor_tratada: 'sim', trecho_dor: VOU_PENSAR, situacao: 'vai_pensar', trecho_situacao: VOU_PENSAR, ...extra }, cartao);

test('LIGADO sem data e `dias_retomar_padrao: null`: EM ESPERA com o motivo, SEM «Retomar em», e a nota diz isso; a rodada seguinte não regrava', async () => {
  m.estado = 'ligado';
  poeQuemVaiPensar();
  await rodarUnidade(semPadrao(), 'durante', deps());
  const mover = m.escritas.find((e) => e.startsWith('mover 3 3'));
  assert.ok(mover, `moveu para EM ESPERA: ${m.escritas.join(' | ')}`);
  const campos = JSON.parse(mover!.replace(/^mover 3 3 /, '')) as Array<{ field_id: number; values: Array<Record<string, unknown>> }>;
  assert.equal(campos.find((c) => c.field_id === 5)?.values[0].enum_id, 50);
  assert.equal(campos.some((c) => c.field_id === 6), false, 'nada no «Retomar em»');
  assert.match(m.escritas.find((e) => e.startsWith('nota')) ?? '', /etapa → EM ESPERA \(motivo da espera: Vai decidir; sem data combinada, «Retomar em» não preenchido\)/);
  assert.equal(m.registros[0].resultado, 'aplicou');
  const antes = m.escritas.length;
  m.leads.set(3, lead(3, { status_id: ST.ESPERA, campos: { 1: 'Morno', 3: 'Lombar', 5: 'Vai decidir' } }));
  await rodarUnidade(semPadrao(), 'durante', deps());
  assert.equal(m.escritas.length, antes, 'já está em EM ESPERA com o motivo: nada a gravar');
});

test('sem data: quem a equipe tirou de EM ESPERA fica onde está até o paciente dizer algo novo', async () => {
  m.estado = 'ligado';
  poeQuemVaiPensar();
  await rodarUnidade(semPadrao(), 'durante', deps());
  const movidas = () => m.escritas.filter((e) => e.startsWith('mover 3 3')).length;
  assert.equal(movidas(), 1);
  m.leads.set(3, lead(3, { campos: { 1: 'Morno', 3: 'Lombar', 5: 'Vai decidir' } })); // voltou a EM QUALIFICAÇÃO
  await rodarUnidade(semPadrao(), 'final', deps());
  m.falas.get(3)!.push(fala('PACIENTE', 'ok, obrigado', hora(1)));
  m.eventos.set(3, { entradaEm: hora(1), saidaEm: 0 });
  await rodarUnidade(semPadrao(), 'durante', deps());
  assert.equal(movidas(), 1, 'não desfaz a decisão da equipe');
  m.falas.get(3)!.push(fala('PACIENTE', VOU_PENSAR, hora(0.75)));
  m.eventos.set(3, { entradaEm: hora(0.75), saidaEm: 0 });
  await rodarUnidade(semPadrao(), 'durante', deps());
  assert.equal(movidas(), 2, 'disse de novo: volta para EM ESPERA');
});

test('nota de quem já estava em EM ESPERA: diz o que foi completado, nunca sai vazia', async () => {
  m.estado = 'ligado';
  poeQuemVaiPensar({}, { status_id: ST.ESPERA, campos: { 1: 'Morno', 3: 'Lombar' } });
  await rodarUnidade(semPadrao(), 'durante', deps());
  assert.match(m.escritas.find((e) => e.startsWith('nota')) ?? '', /EM ESPERA completada \(motivo da espera: Vai decidir; sem data combinada/);
});

test('SECO sem data e padrão null: o registro diz que vai sem «Retomar em»', async () => {
  m.estado = 'seco';
  poeQuemVaiPensar();
  await rodarUnidade(semPadrao(), 'durante', deps());
  assert.deepEqual(m.escritas, []);
  const e = m.registros[0].plano?.mudancas.find((x) => x.tipo === 'etapa');
  assert.ok(e && e.tipo === 'etapa');
  assert.equal(e.retomarEm, undefined);
  assert.equal(e.origemDaData, 'sem_data');
  assert.match(e.porque, /não preencho «Retomar em»/);
});

test('LIGADO padrão null e o paciente DEU data: grava «Retomar em» como antes', async () => {
  m.estado = 'ligado';
  poeQuemVaiPensar({ situacao: 'volta_com_data', data_para_voltar: '2027-01-04' });
  await rodarUnidade(semPadrao(), 'durante', deps());
  const mover = m.escritas.find((e) => e.startsWith('mover 3 3'))!;
  const campos = JSON.parse(mover.replace(/^mover 3 3 /, '')) as Array<{ field_id: number; values: Array<Record<string, unknown>> }>;
  assert.equal(campos.find((c) => c.field_id === 6)?.values[0].value, Math.floor(Date.parse('2027-01-04T12:00:00Z') / 1000));
});

test('LIGADO: PERDIDO «Não interagiu» passa pelo fecho do parados com NO_FOLLOW_UP obrigatório; a temperatura (Frio) só é gravada DEPOIS do fecho', async () => {
  m.estado = 'ligado';
  poeLead(2, [fala('PACIENTE', AD, hora(30)), fala('SOFIA', 'Bom dia! Com quem eu falo?', hora(30) + 60)], {}, {}, hora(30));
  await rodarUnidade(unidade(), 'final', deps());
  assert.equal(m.fechamentos.length, 1);
  assert.equal(m.fechamentos[0].d.motivoPerda, 'Não interagiu');
  assert.equal(m.fechamentos[0].d.etiquetaObrigatoria, true);
  assert.deepEqual(m.fechamentos[0].d.etiquetas, ['NO_FOLLOW_UP']);
  const ordem = m.escritas.map((e) => e.split(' ')[0]);
  assert.deepEqual(ordem, ['perdido', 'campos'], 'o fecho primeiro; o Frio só depois que ele aconteceu');
  assert.equal(m.registros[0].resultado, 'aplicou');
});

test('LIGADO: cartão que MUDOU enquanto a IA lia não é escrito (a SDR pode ter mexido); fica no diário como «pulou» e tenta de novo', async () => {
  m.estado = 'ligado';
  poeLead(1, CONVERSA_QUENTE(), BRUTOS_QUENTE);
  const d = deps();
  const kommoBase = d.kommo({} as Unit);
  let n = 0;
  const kommoQueMuda = { ...kommoBase, getLead: async (id: number) => (++n >= 2 ? lead(id, { campos: { 1: 'Frio' } }) : kommoBase.getLead(id)) } as unknown as KommoDaOrganizacao;
  d.kommo = () => kommoQueMuda;
  const r = await rodarUnidade(unidade(), 'durante', d);
  assert.equal(m.escritas.length, 0);
  assert.equal(m.registros[0].resultado, 'pulou');
  assert.match(m.registros[0].motivoPulo ?? '', /mudou enquanto a IA lia/);
  assert.equal(r.aplicados, 0);
  // a rodada seguinte, com o cartão parado, tem de tentar de novo (o mesmo plano não pode engolir o «pulou»)
  d.kommo = () => kommoBase;
  await rodarUnidade(unidade(), 'durante', d);
  assert.ok(m.escritas.some((e) => e.startsWith('campos 1')), `tentou de novo: ${m.escritas.join(' | ')}`);
  assert.equal(m.registros.at(-1)?.resultado, 'aplicou');
});

test('LIGADO: PERDIDO que o fecho segura (trava, etiqueta que não entrou, cartão que andou) NÃO deixa o cartão Frio e aberto', async () => {
  for (const volta of ['travado', 'sem-etiqueta', 'nada'] as const) {
    m.estado = 'ligado';
    m.registros = [];
    m.escritas = [];
    poeLead(2, [fala('PACIENTE', AD, hora(30)), fala('SOFIA', 'Bom dia! Com quem eu falo?', hora(30) + 60)], {}, {}, hora(30));
    const d = deps();
    d.fecharPerdido = async () => volta;
    await rodarUnidade(unidade(), 'final', d);
    assert.ok(!m.escritas.some((e) => /"field_id":1,/.test(e)), `${volta}: ${m.escritas.join(' | ')}`);
  }
});

test('franquia: unidade sem o CRM da franquia ligado = «não consegui conferir» (null), nunca «não tem consulta»', async () => {
  for (const extra of [{ spineEnabled: false, spineToken: 'x' }, { spineEnabled: true, spineToken: null }]) {
    assert.equal(await depsReais.consultaNaFranquia(unidade('doutor-hernia-salto', extra as never), lead(1)), null);
  }
});

test('LIGADO: a conversa diz que marcou e a franquia não tem a consulta → CONFERIR NA FRANQUIA; franquia fora do ar → nada', async () => {
  m.estado = 'ligado';
  const t = 'Ficou agendado para quinta, 24/12, às 15h.';
  const falas = [fala('PACIENTE', AD, hora(6)), fala('SOFIA', 'Bom dia!', hora(6) + 60), fala('PACIENTE', 'Pode ser quinta 15h', hora(5)), fala('SOFIA', t, hora(5) + 60)];
  poeLead(4, falas, { marcou: 'sim', trecho_marcou: t });
  m.franquia = null;
  await rodarUnidade(unidade(), 'durante', deps());
  assert.ok(!m.escritas.some((e) => e.startsWith('mover')), 'sem conferir a franquia, não move');
  m.registros = [];
  m.franquia = false;
  await rodarUnidade(unidade(), 'durante', deps());
  assert.ok(m.escritas.some((e) => e.startsWith('mover 4 4')), 'moveu para CONFERIR NA FRANQUIA');
});

test('LIGADO: nota curta no cartão só com a chave `nota_no_cartao` (desligada por padrão)', async () => {
  m.estado = 'ligado';
  poeLead(1, CONVERSA_QUENTE(), BRUTOS_QUENTE);
  await rodarUnidade(unidade(), 'durante', deps());
  assert.ok(!m.escritas.some((e) => e.startsWith('nota')), 'sem a chave, sem nota');
  m.registros = [];
  m.escritas = [];
  m.leads.set(1, lead(1));
  await rodarUnidade(unidade('doutor-hernia-salto', { pipelineIntents: { organizacao_ia: { nota_no_cartao: true } } as never }), 'durante', deps());
  const nota = m.escritas.find((e) => e.startsWith('nota'));
  assert.ok(nota && nota.length < 500 && /Qualificação → Quente/.test(nota));
});

test('anti-regravação: o campo que já gravei 2 vezes em 24 h não é gravado de novo; e quem mexeu depois de mim é respeitado', async () => {
  m.estado = 'ligado';
  poeLead(1, CONVERSA_QUENTE(), BRUTOS_QUENTE);
  const gravou = (h: number): Registro => ({
    unitId: 'u-doutor-hernia-salto', kommoLeadId: 1, modo: 'ligado', rodada: 'durante', criadoEm: new Date(AGORA.getTime() - h * 3_600_000), ultimaMsgId: 'x', ultimaMsgEm: new Date((hora(9)) * 1000), etapaAntes: 'EM QUALIFICAÇÃO', etapaDepois: null,
    resultado: 'aplicou', motivoPulo: null, fatos: null, plano: { mudancas: [{ tipo: 'campo', campo: 'qualificacao', antes: null, depois: 'Morno', porque: 'x' }], pulos: [], temperatura: null }, aplicado: { feito: ['qualificacao'], falhou: [] }, modelo: null, tokensEntrada: null, tokensSaida: null, custoUsd: null, duracaoMs: null,
  });
  m.registros = [gravou(5), gravou(8)];
  assert.equal(gravacoesDoCampo(m.registros, 'qualificacao', AGORA), MAX_GRAVACOES_POR_CAMPO_DIA);
  assert.deepEqual(ultimosMeus(m.registros), { qualificacao: 'Morno' });
  // troca lateral (o meu Frio viraria Morno): o teto segura
  const t = 'Tenho dor lombar há 2 anos';
  poeLead(1, [fala('PACIENTE', AD, hora(3)), fala('PACIENTE', t, hora(2))], { dor_tratada: 'sim', trecho_dor: t });
  m.registros = [gravou(5), gravou(8)].map((r) => ({ ...r, plano: { mudancas: [{ tipo: 'campo' as const, campo: 'qualificacao' as const, antes: null, depois: 'Frio', porque: 'x' }], pulos: [], temperatura: null } }));
  m.leads.set(1, lead(1, { campos: { 1: 'Frio' } }));
  await rodarUnidade(unidade(), 'durante', deps());
  assert.ok(!m.escritas.some((e) => /"field_id":1,/.test(e)), 'a qualificação não foi regravada');
});

test('subir para Quente com os 3 critérios NÃO conta no teto: Frio → Morno → Quente no mesmo dia grava o Quente', async () => {
  m.estado = 'ligado';
  const gravou = (h: number, depois: string): Registro => ({
    unitId: 'u-doutor-hernia-salto', kommoLeadId: 1, modo: 'ligado', rodada: 'durante', criadoEm: new Date(AGORA.getTime() - h * 3_600_000), ultimaMsgId: 'x', ultimaMsgEm: new Date(hora(9) * 1000), etapaAntes: 'EM QUALIFICAÇÃO', etapaDepois: null,
    resultado: 'aplicou', motivoPulo: null, fatos: null, plano: { mudancas: [{ tipo: 'campo', campo: 'qualificacao', antes: null, depois, porque: 'x' }], pulos: [], temperatura: null }, aplicado: { feito: ['qualificacao'], falhou: [] }, modelo: null, tokensEntrada: null, tokensSaida: null, custoUsd: null, duracaoMs: null,
  });
  poeLead(1, CONVERSA_QUENTE(), BRUTOS_QUENTE, { campos: { 1: 'Morno' } });
  m.registros = [gravou(1, 'Morno'), gravou(2, 'Frio')];
  await rodarUnidade(unidade(), 'durante', deps());
  assert.ok(m.escritas.some((e) => /"field_id":1,"values":\[\{"enum_id":10/.test(e)), m.escritas.join(' | '));
});

test('cenário do sênior: só o anúncio (10:40), a dor (11:40), cidade e horário (12:40) → o Quente entra na mesma hora', async () => {
  m.estado = 'ligado';
  const base = hora(5);
  let qual: number | null = null;
  const nomes: Record<number, string> = { 10: 'Quente', 11: 'Morno', 12: 'Frio' };
  const gravadas: string[] = [];
  const t2 = 'Tenho dor lombar há 2 anos';
  const t3 = 'Moro em Salto, quero agendar a avaliação, tem horário amanhã?';
  const passos: Array<[FalaDaConversa[], FatosBrutos]> = [
    [[fala('PACIENTE', AD, base), fala('SOFIA', 'Bom dia! Com quem eu falo?', base + 60)], {}],
    [[fala('PACIENTE', t2, base + 3600)], { dor_tratada: 'sim', trecho_dor: t2 }],
    [[fala('PACIENTE', t3, base + 7200)], { dor_tratada: 'sim', trecho_dor: t2, cidade: 'Salto', trecho_cidade: t3, quer_avaliar: 'sim', trecho_intencao: t3 }],
  ];
  const falas: FalaDaConversa[] = [];
  for (const [i, [novas, brutos]] of passos.entries()) {
    falas.push(...novas);
    poeLead(1, [...falas], brutos, qual ? { campos: { 1: nomes[qual] } } : {});
    const d = deps();
    d.agora = () => new Date((base + i * 3600 + 40 * 60) * 1000);
    m.escritas = [];
    await rodarUnidade(unidade(), 'durante', d);
    const achou = /"field_id":1,"values":\[\{"enum_id":(\d+)/.exec(m.escritas.join(' '));
    if (achou) {
      qual = Number(achou[1]);
      gravadas.push(nomes[qual]);
    }
  }
  assert.deepEqual(gravadas, ['Morno', 'Quente']);
});

test('Frio de quem não respondeu só é gravado depois de `horas_nao_interagiu`; antes a qualificação fica como está', async () => {
  m.estado = 'ligado';
  const so = (h: number) => [fala('PACIENTE', AD, hora(h)), fala('SOFIA', 'Bom dia! Com quem eu falo?', hora(h) + 60)];
  poeLead(2, so(1), {}, {}, hora(1));
  await rodarUnidade(unidade(), 'durante', deps());
  assert.equal(m.escritas.length, 0, m.escritas.join(' | '));
  // a varredura final, sem mensagem nova, passado o prazo
  const d = deps();
  d.agora = () => new Date(AGORA.getTime() + 25 * 3_600_000);
  d.contaTemNoFollowUp = async () => false; // sem PERDIDO: só o campo
  await rodarUnidade(unidade(), 'final', d);
  assert.ok(m.escritas.some((e) => /"field_id":1,"values":\[\{"enum_id":12/.test(e)), m.escritas.join(' | '));
});

test('relatório com 30 cartões sai em partes de até 1500 letras, sem cortar cartão no meio e sem sumir nenhum', async () => {
  const blocos = Array.from({ length: 30 }, (_, i) => blocoDoCartao(`https://doutorherniasalto.kommo.com/leads/detail/${1000 + i}`, 1000 + i, 'Maria S.', ['★ Qualificação: Morno → Quente', 'Etapa: EM QUALIFICAÇÃO → EM ESPERA (retomar em 29/12/2026)']));
  const partes = partesDoRelatorio(blocos);
  assert.ok(partes.length > 1, `${partes.length} parte`);
  assert.ok(partes.every((p) => p.length <= 1500), partes.map((p) => p.length).join(','));
  for (const b of blocos) assert.equal(partes.filter((p) => p.includes(b)).length, 1);
});

test('relatório grande: cada parte vai ao grupo', async () => {
  m.estado = 'ligado';
  m.relatorioLigado = true;
  for (let i = 1; i <= MAX_ESCRITAS; i++) poeLead(i, CONVERSA_QUENTE(), BRUTOS_QUENTE, { campos: { 1: 'Morno' } });
  const u = unidade('doutor-hernia-salto', { kommoSubdomain: 'subdominio-bem-comprido-para-encher-a-mensagem-do-grupo-da-secretaria-de-salto-e-passar-do-limite', pipelineIntents: { organizacao_ia: { grupo_relatorio: '120363415681041746@g.us' } } as never });
  await rodarUnidade(u, 'durante', deps());
  assert.ok(m.relatorios.length > 1, `${m.relatorios.length} mensagem`);
  assert.ok(m.relatorios.every((r) => r.texto.length <= 1500));
  for (let i = 1; i <= MAX_ESCRITAS; i++) assert.ok(m.relatorios.some((r) => r.texto.includes(`/leads/detail/${i}\n`)), `cartão ${i}`);
});

// ── tetos ───────────────────────────────────────────────────────────────────────────────────────────────────

test('tetos por rodada: lê no máximo MAX_LEITURAS conversas e escreve no máximo MAX_ESCRITAS cartões; o resto fica para a próxima', async () => {
  m.estado = 'ligado';
  for (let i = 1; i <= 60; i++) poeLead(i, CONVERSA_QUENTE(), BRUTOS_QUENTE);
  const r = await rodarUnidade(unidade(), 'durante', deps());
  assert.ok(r.lidos <= MAX_LEITURAS);
  assert.ok(m.escritas.length <= MAX_ESCRITAS, `escritas ${m.escritas.length}`);
  assert.match(r.encerrou ?? '', /teto da rodada/);
  // a varredura final tem teto maior
  m.registros = [];
  m.escritas = [];
  const f = await rodarUnidade(unidade(), 'final', deps());
  assert.ok(f.lidos > r.lidos || m.escritas.length > MAX_ESCRITAS - 1);
});

// ── pedaços ─────────────────────────────────────────────────────────────────────────────────────────────────

test('etapaDoCartao: GANHO/PERDIDO (142/143) e outro funil são «OUTRA»; as etapas do COMERCIAL pelo nome', () => {
  assert.equal(etapaDoCartao({ pipeline_id: COMERCIAL, status_id: 142 }, funis).etapa, 'OUTRA');
  assert.equal(etapaDoCartao({ pipeline_id: COMERCIAL, status_id: 143 }, funis).etapa, 'OUTRA');
  assert.equal(etapaDoCartao({ pipeline_id: 200, status_id: 2 }, funis).etapa, 'OUTRA', 'funil TRATAMENTO');
  assert.equal(etapaDoCartao({ pipeline_id: COMERCIAL, status_id: ST.ENTRADA }, funis).etapa, 'ENTRADA');
  assert.equal(etapaDoCartao({ pipeline_id: COMERCIAL, status_id: ST.QUALIF }, funis).etapa, 'QUALIFICACAO');
  assert.equal(etapaDoCartao({ pipeline_id: COMERCIAL, status_id: ST.NAO_COMP }, funis).etapa, 'NAO_COMPARECEU');
  assert.equal(etapaDoCartao({ pipeline_id: COMERCIAL, status_id: ST.COMPARECEU }, funis).etapa, 'COMPARECEU');
  assert.equal(etapaDoCartao({ pipeline_id: COMERCIAL, status_id: ST.NEGOCIACAO }, funis).etapa, 'NEGOCIACAO');
});

test('cartaoMudou: etapa ou campo diferente = mudou; igual = não', () => {
  const a = lead(1, { campos: { 1: 'Morno' } });
  assert.equal(cartaoMudou(a, lead(1, { campos: { 1: 'Morno' } })), null);
  assert.match(cartaoMudou(a, lead(1, { campos: { 1: 'Frio' } })) ?? '', /campo/);
  assert.match(cartaoMudou(a, lead(1, { status_id: ST.ESPERA, campos: { 1: 'Morno' } })) ?? '', /etapa/);
});

test('o relógio: fim do dia = fim da agenda + 30 min (ou a hora da config); uma vez por dia; fora do dia nenhuma rodada', async () => {
  const u = unidade();
  const cfg = lerConfigDaUnidade(u.slug, null)!;
  assert.equal(minutoDaVarreduraFinal(u, cfg), 18 * 60 + 30);
  assert.equal(minutoDaVarreduraFinal(u, { ...cfg, horaVarreduraFinal: '19:15' }), 19 * 60 + 15);
  assert.equal(minutoLocal(new Date('2026-12-22T21:35:00Z'), 'America/Sao_Paulo'), 18 * 60 + 35);
  const com = (iso: string, jaFez = false) => ({ agora: () => new Date(iso), diario: { finalDesde: async () => jaFez } as unknown as DepsDaOrganizacao['diario'] });
  assert.equal(await qualRodada(u, cfg, com('2026-12-22T18:00:00Z')), 'durante'); // 15:00
  assert.equal(await qualRodada(u, cfg, com('2026-12-22T21:35:00Z')), 'final'); // 18:35
  assert.equal(await qualRodada(u, cfg, com('2026-12-22T21:35:00Z', true)), 'durante'); // a final de hoje já rodou
  assert.equal(await qualRodada(u, cfg, com('2026-12-23T01:30:00Z', true)), null); // 22:30, fora do dia
  assert.equal(await qualRodada(u, cfg, com('2026-12-22T09:00:00Z')), null); // 06:00
  assert.equal(inicioDoDiaLocal(new Date('2026-12-22T18:00:00Z'), 'America/Sao_Paulo').toISOString(), '2026-12-22T03:00:00.000Z');
});

test('aplicarPlano: campo de lista com opção que a conta não tem NÃO vira texto solto: falha e não grava', async () => {
  const escritas: unknown[] = [];
  const kommo = { gravarCamposDoLead: async (_id: number, c: unknown) => void escritas.push(c) } as unknown as KommoDaOrganizacao;
  const defs = camposDaConta(DEFS.map((d) => (d.id === 1 ? { ...d, enums: [{ id: 10, value: 'Quente' }] } : d)));
  const r = await aplicarPlano({
    unit: unidade(), kommo, funis, deps: deps(), lead: lead(1), etapaNome: 'EM QUALIFICAÇÃO', campos: defs, config: lerConfigDaUnidade('doutor-hernia-salto', null)!,
    plano: { mudancas: [{ tipo: 'campo', campo: 'qualificacao', antes: null, depois: 'Morno', porque: 'x' }], pulos: [], temperatura: null },
  });
  assert.deepEqual(escritas, []);
  assert.match(r.falhou[0], /não existe no campo/);
});

test('mascararNome: primeiro nome + inicial do último; nunca o nome inteiro; cartão «Lead 123 dd/mm» não vira nome', () => {
  assert.equal(mascararNome('Maria Aparecida da Silva'), 'Maria S.');
  assert.equal(mascararNome('JOÃO'), 'João');
  assert.equal(mascararNome('Lead 6483175 22/12/2026'), 'sem nome');
  assert.equal(mascararNome(null), 'sem nome');
});

test('SEM os parâmetros da Dra. Luana carregados e confirmados a automação não faz NADA, nem em seco: não lê conversa, não chama a IA, não registra', async () => {
  poeLead(1, CONVERSA_QUENTE(), BRUTOS_QUENTE);
  const { parametrosParaProducao } = await import('./organizacao-ia-config.js');
  for (const estado of ['seco', 'ligado'] as const) {
    m.estado = estado;
    for (const intents of [null, { organizacao_ia: { ...parametrosDe(SUGESTOES_DA_UNIDADE['doutor-hernia-salto'], false) } }]) {
      const d = deps();
      d.config = (u) => parametrosParaProducao(u.slug, u.pipelineIntents);
      const r = await rodarUnidade(unidade('doutor-hernia-salto', { pipelineIntents: intents as never }), 'durante', d);
      assert.match(r.encerrou ?? '', /aguardando os parâmetros da Dra\. Luana/);
    }
  }
  assert.equal(m.leituras.length, 0);
  assert.equal(m.chamadasIa, 0);
  assert.equal(m.registros.length, 0);
  assert.deepEqual(m.escritas, []);
  // confirmados e completos: aí sim roda
  const d = deps();
  d.config = (u) => parametrosParaProducao(u.slug, u.pipelineIntents);
  m.estado = 'seco';
  const r = await rodarUnidade(unidade('doutor-hernia-salto', { pipelineIntents: { organizacao_ia: parametrosDe(SUGESTOES_DA_UNIDADE['doutor-hernia-salto'], true) } as never }), 'durante', d);
  assert.equal(r.encerrou, undefined);
  assert.equal(m.chamadasIa, 1);
});

test('a varredura final que falha NÃO se repete a cada 10 min: no máximo 3 tentativas por dia, e as rodadas do dia voltam', async () => {
  const u = unidade();
  const cfg = lerConfigDaUnidade(u.slug, null)!;
  const d = { agora: () => new Date('2026-12-22T21:40:00Z'), diario: { finalDesde: async () => false } as unknown as DepsDaOrganizacao['diario'] };
  const sequencia: Array<string | null> = [];
  for (let i = 0; i < MAX_TENTATIVAS_DA_FINAL + 2; i++) sequencia.push(await qualRodada(u, cfg, d));
  assert.deepEqual(sequencia, ['final', 'final', 'final', 'durante', 'durante']);
});

test('PERDIDO seguro já no plano (seco também): a trava da perda automática olha o cartão COMO ESTÁ; a etiqueta «Morno» segura', async () => {
  m.estado = 'seco';
  poeLead(5, [fala('PACIENTE', AD, hora(30)), fala('SOFIA', 'Bom dia! Com quem eu falo?', hora(30) + 60)], {}, { _embedded: { tags: [{ name: 'Morno' }], contacts: [{ id: 50, is_main: true }] } } as never, hora(30));
  await rodarUnidade(unidade(), 'final', deps());
  assert.ok(!m.registros[0].plano?.mudancas.some((x) => x.tipo === 'etapa'));
  assert.ok(!m.registros[0].plano?.mudancas.some((x) => x.tipo === 'campo' && x.depois === 'Frio'), 'sem o fecho, sem o Frio');
  assert.match(m.registros[0].plano?.pulos.map((x) => x.porque).join(' ') ?? '', /trava da perda automática: Morno/);
});

test('a etapa de entrada tem dois nomes na rede («Incoming leads» e «Etapa de leads de entrada»): o estoque acha qualquer um', async () => {
  m.estado = 'seco';
  const chamadas: number[] = [];
  const d = deps();
  const k = d.kommo({} as Unit);
  d.kommo = () => ({ ...k, listLeadsPorEtapa: async (_p: number, st: number) => { chamadas.push(st); return []; } }) as unknown as KommoDaOrganizacao;
  const comNomeNovo = { ...funis, idDe: (f: Parameters<typeof funis.idDe>[0], nome: string) => (nome === 'Etapa de leads de entrada' ? { pipelineId: COMERCIAL, statusId: 1 } : nome === 'Incoming leads' ? null : funis.idDe(f, nome)) } as typeof funis;
  d.funis = async () => comNomeNovo;
  poeLead(9, CONVERSA_QUENTE(), BRUTOS_QUENTE);
  await rodarUnidade(unidade(), 'final', d);
  assert.ok(chamadas.includes(1), `estoque da entrada lido: ${chamadas.join(',')}`);
});

test('EM ESPERA sem a opção do «Motivo da espera» na conta: move sem o motivo e diz que faltou (aplicou_parte), não perde o cartão', async () => {
  m.estado = 'ligado';
  const t = 'Tenho dor na lombar. Vou pensar e falo com minha esposa';
  poeLead(3, [fala('PACIENTE', AD, hora(6)), fala('SOFIA', 'Bom dia!', hora(6) + 60), fala('PACIENTE', t, hora(5))], { dor_tratada: 'sim', trecho_dor: t, situacao: 'vai_pensar', trecho_situacao: t });
  const d = deps();
  d.campos = async () => DEFS.map((x) => (x.id === 5 ? { ...x, enums: [{ id: 51, value: 'Financeiro agora não' }] } : x));
  await rodarUnidade(unidade(), 'durante', d);
  const mover = m.escritas.find((e) => e.startsWith('mover 3 3'));
  assert.ok(mover, 'moveu');
  assert.ok(!/"field_id":5/.test(mover!), 'sem o motivo que a conta não tem');
  assert.equal(m.registros[0].resultado, 'aplicou_parte');
  assert.match(m.registros[0].motivoPulo ?? '', /não existe no campo/);
});

test('relatório: só o que a equipe já tinha preenchido, nasce calado, e com a chave própria manda UMA mensagem ao grupo da unidade', async () => {
  const u = unidade('doutor-hernia-salto', { kommoSubdomain: 'salto', pipelineIntents: { organizacao_ia: { grupo_relatorio: '120363415681041746@g.us' } } as never });
  const roda = async () => {
    m.registros = [];
    poeLead(1, CONVERSA_QUENTE(), BRUTOS_QUENTE, { campos: { 1: 'Morno' } }); // a equipe tinha posto Morno
    poeLead(2, CONVERSA_QUENTE(), BRUTOS_QUENTE); // cartão vazio: preencher não é alterar
    await rodarUnidade(u, 'durante', deps());
    return m.registros.find((r) => r.kommoLeadId === 1)!;
  };
  m.estado = 'seco';
  m.relatorioLigado = true;
  assert.match((await roda()).plano?.relatorio ?? '', /Morno → Quente/);
  assert.equal(m.relatorios.length, 0, 'no seco nada sai');
  m.estado = 'ligado';
  m.relatorioLigado = false;
  assert.match((await roda()).aplicado?.relatorio ?? '', /salto\.kommo\.com\/leads\/detail\/1\n★ Qualificação: Morno → Quente/);
  assert.equal(m.relatorios.length, 0, 'sem a chave própria nada sai');
  m.relatorioLigado = true;
  await roda();
  assert.equal(m.relatorios.length, 1);
  assert.equal(m.relatorios[0].grupo, '120363415681041746@g.us');
  assert.ok(!m.relatorios[0].texto.includes('/detail/2'), 'campo vazio preenchido não é relatado');
});

test('relatório: a chave nasce desligada', () => {
  assert.equal(relatorioLigado('doutor-hernia-salto', undefined), false);
  assert.equal(relatorioLigado('doutor-hernia-salto', ''), false);
});

test('etiqueta NO_FOLLOW_UP posta enquanto a IA lia: não escreve', async () => {
  m.estado = 'ligado';
  poeLead(1, CONVERSA_QUENTE(), BRUTOS_QUENTE);
  const d = deps();
  const k = d.kommo({} as Unit);
  let n = 0;
  d.kommo = () => ({ ...k, getLead: async (id: number) => (++n >= 2 ? lead(id, { _embedded: { tags: [{ name: 'NO_FOLLOW_UP' }], contacts: [{ id: 10, is_main: true }] } } as never) : k.getLead(id)) }) as unknown as KommoDaOrganizacao;
  await rodarUnidade(unidade(), 'durante', d);
  assert.equal(m.escritas.length, 0);
  assert.equal(m.registros[0].resultado, 'pulou');
});

test('EM ESPERA: o «Motivo da espera» que alguém já escolheu não é trocado', async () => {
  m.estado = 'ligado';
  const t = 'Tenho dor na lombar. Vou pensar e falo com minha esposa';
  poeLead(3, [fala('PACIENTE', AD, hora(6)), fala('SOFIA', 'Bom dia!', hora(6) + 60), fala('PACIENTE', t, hora(5))], { dor_tratada: 'sim', trecho_dor: t, situacao: 'vai_pensar', trecho_situacao: t }, { status_id: ST.ESPERA, campos: { 5: 'Financeiro agora não' } });
  await rodarUnidade(unidade(), 'durante', deps());
  assert.ok(m.escritas.length > 0);
  assert.ok(!m.escritas.some((e) => /"field_id":5,/.test(e)), m.escritas.join(' | '));
});

test('a varredura final alcança o estoque inteiro: quem já foi lido e não mudou vai para o fim da fila', async () => {
  m.estado = 'seco';
  const total = MAX_IA * 3 * 3; // na final o teto que manda é o da IA
  for (let i = 1; i <= total; i++) poeLead(i, [fala('PACIENTE', 'Qual o valor da consulta de vocês?', hora(3))], {});
  for (const dia of [0, 2, 4]) {
    const d = deps();
    d.agora = () => new Date(AGORA.getTime() + dia * 86_400_000);
    d.kommo = () => ({ ...deps().kommo({} as Unit), leadsComMensagemDesde: async () => new Map(), listLeadsPorEtapa: async (_p: number, st: number) => (st === ST.QUALIF ? [...m.leads.values()] : []) }) as unknown as KommoDaOrganizacao;
    await rodarUnidade(unidade(), 'final', d);
  }
  assert.equal(new Set(m.leituras).size, total);
});

test('com `rebaixa_quente` ligado, DESCER de Quente continua dentro do teto de 2 gravações', async () => {
  m.estado = 'ligado';
  const t = 'Tenho dor lombar há 2 anos';
  const u = unidade('doutor-hernia-salto', { pipelineIntents: { organizacao_ia: { rebaixa_quente: true } } as never });
  const gravou = (h: number): Registro => ({
    unitId: u.id, kommoLeadId: 1, modo: 'ligado', rodada: 'durante', criadoEm: new Date(AGORA.getTime() - h * 3_600_000), ultimaMsgId: 'x', ultimaMsgEm: new Date(hora(9) * 1000), etapaAntes: 'EM QUALIFICAÇÃO', etapaDepois: null,
    resultado: 'aplicou', motivoPulo: null, fatos: null, plano: { mudancas: [{ tipo: 'campo', campo: 'qualificacao', antes: null, depois: 'Quente', porque: 'x' }], pulos: [], temperatura: null }, aplicado: { feito: ['qualificacao'], falhou: [] }, modelo: null, tokensEntrada: null, tokensSaida: null, custoUsd: null, duracaoMs: null,
  });
  const roda = async (registros: Registro[]) => {
    m.registros = registros;
    m.escritas = [];
    poeLead(1, [fala('PACIENTE', AD, hora(3)), fala('PACIENTE', t, hora(2))], { dor_tratada: 'sim', trecho_dor: t }, { campos: { 1: 'Quente' } });
    await rodarUnidade(u, 'durante', deps());
    return m.escritas.some((e) => /"field_id":1,/.test(e));
  };
  assert.equal(await roda([]), true, 'com a chave, desce');
  assert.equal(await roda([gravou(5), gravou(8)]), false, 'com 2 gravações nas 24 h, o teto segura');
});

// ── quem saiu de EM ESPERA só volta se o paciente disser algo novo ──────────────────────────────────────────

const movidasAEspera = () => m.escritas.filter((e) => e.startsWith('mover 3 3')).length;
const noDia = (dias: number): DepsDaOrganizacao => ({ ...deps(), agora: () => new Date(AGORA.getTime() + dias * 86_400_000) });

test('a EQUIPE pôs em EM ESPERA, a IA só completou o motivo, a equipe tirou de lá: a IA não devolve', async () => {
  m.estado = 'ligado';
  poeQuemVaiPensar({}, { status_id: ST.ESPERA, campos: { 1: 'Morno', 3: 'Lombar' } });
  await rodarUnidade(semPadrao(), 'durante', deps());
  m.leads.set(3, lead(3, { campos: { 1: 'Morno', 3: 'Lombar', 5: 'Vai decidir' } }));
  await rodarUnidade(semPadrao(), 'final', deps());
  assert.equal(movidasAEspera(), 0);
  // e mesmo que a equipe apague o motivo junto, o diário lembra que o cartão esteve lá
  m.leads.set(3, lead(3, { campos: { 1: 'Morno', 3: 'Lombar' } }));
  await rodarUnidade(semPadrao(), 'final', noDia(1));
  assert.equal(movidasAEspera(), 0);
});

test('cartão fora de EM ESPERA com o motivo preenchido e sem nada no diário: a IA não leva para lá', async () => {
  m.estado = 'ligado';
  poeQuemVaiPensar({}, { campos: { 1: 'Morno', 3: 'Lombar', 5: 'Vai decidir' } });
  await rodarUnidade(semPadrao(), 'durante', deps());
  assert.equal(movidasAEspera(), 0);
  assert.match(m.registros[0].motivoPulo ?? '', /já esteve em EM ESPERA e saiu/);
});

test('a IA moveu há MAIS de 30 dias e alguém tirou: não devolve sem fala nova; com fala nova, devolve', async () => {
  m.estado = 'ligado';
  poeQuemVaiPensar();
  await rodarUnidade(semPadrao(), 'durante', deps());
  assert.equal(movidasAEspera(), 1);
  m.leads.set(3, lead(3, { campos: { 1: 'Morno', 3: 'Lombar' } })); // sem o motivo: só o diário sabe
  await rodarUnidade(semPadrao(), 'final', noDia(31));
  assert.equal(movidasAEspera(), 1);
  const nova = AGORA_S + 32 * 86_400;
  m.falas.get(3)!.push(fala('PACIENTE', VOU_PENSAR, nova));
  m.eventos.set(3, { entradaEm: nova, saidaEm: 0 });
  await rodarUnidade(semPadrao(), 'final', noDia(33));
  assert.equal(movidasAEspera(), 2);
});

test('pergunta nova que não fala em esperar não devolve o cartão', async () => {
  m.estado = 'ligado';
  poeQuemVaiPensar();
  await rodarUnidade(semPadrao(), 'durante', deps());
  m.leads.set(3, lead(3, { campos: { 1: 'Morno', 3: 'Lombar', 5: 'Vai decidir' } }));
  m.falas.get(3)!.push(fala('PACIENTE', 'Qual é o endereço de vocês?', hora(1)));
  m.eventos.set(3, { entradaEm: hora(1), saidaEm: 0 });
  await rodarUnidade(semPadrao(), 'durante', deps());
  assert.equal(movidasAEspera(), 1);
});

test('o banco é consultado SEM limite de idade para saber quem já esteve em EM ESPERA', async () => {
  const tabela = prisma.organizacaoIaRegistro as unknown as { findMany: (a: unknown) => Promise<unknown[]> };
  const original = tabela.findMany;
  let pedido: { where: Record<string, unknown>; distinct: string[] } | null = null;
  const quando = new Date('2026-09-01T12:00:00Z');
  tabela.findMany = async (a) => {
    pedido = a as NonNullable<typeof pedido>;
    return [{ kommoLeadId: 3, ultimaMsgEm: quando, criadoEm: AGORA }, { kommoLeadId: 4, ultimaMsgEm: null, criadoEm: quando }];
  };
  try {
    const vistos = await depsReais.diario.vistosNaEspera('u1', [3, 4]);
    assert.deepEqual([...vistos], [[3, quando.getTime() / 1000], [4, quando.getTime() / 1000]]);
  } finally {
    tabela.findMany = original;
  }
  assert.ok(pedido);
  assert.equal('criadoEm' in (pedido as { where: object }).where, false);
  assert.deepEqual((pedido as { distinct: string[] }).distinct, ['kommoLeadId']);
});

// ── sem data, o motivo é obrigatório para a etapa mudar ─────────────────────────────────────────────────────

const SEM_A_OPCAO = DEFS.map((x) => (x.id === 5 ? { ...x, enums: [{ id: 51, value: 'Financeiro agora não' }] } : x));

for (const [caso, defs] of [['a opção do motivo', SEM_A_OPCAO], ['o campo do motivo', DEFS.filter((x) => x.id !== 5)]] as const) {
  test(`sem data e sem ${caso} na conta: não move, não dá erro e não tenta gravar de novo`, async () => {
    for (const status_id of [ST.QUALIF, ST.ESPERA]) {
      m.estado = 'ligado';
      m.registros = [];
      m.escritas = [];
      poeQuemVaiPensar({}, { status_id, campos: { 1: 'Morno', 3: 'Lombar' } });
      const d = deps();
      d.campos = async () => defs;
      await rodarUnidade(semPadrao(), 'durante', d);
      await rodarUnidade(semPadrao(), 'durante', d);
      assert.deepEqual(m.escritas, []);
      assert.deepEqual(m.registros.map((r) => r.resultado), ['sem_mudanca']);
      assert.match(m.registros[0].motivoPulo ?? '', /não aceita o motivo da espera «Vai decidir»/);
    }
  });
}

test('aplicarPlano sem data: se o motivo não entra, a etapa NÃO muda (mesmo que o plano tenha chegado até aqui)', async () => {
  const d = deps();
  const r = await aplicarPlano({
    unit: semPadrao(), kommo: d.kommo(semPadrao()), funis, deps: d, lead: lead(3), etapaNome: 'EM QUALIFICAÇÃO', campos: camposDaConta(SEM_A_OPCAO), config: lerConfigDaUnidade('doutor-hernia-salto', null)!,
    plano: { pulos: [], temperatura: null, mudancas: [{ tipo: 'etapa', antes: 'EM QUALIFICAÇÃO', depois: 'EM ESPERA', alvo: 'ESPERA', porque: 'x', motivoDaEspera: 'Vai decidir', origemDaData: 'sem_data' }] },
  });
  assert.deepEqual(r.feito, []);
  assert.match(r.falhou.join(' '), /não movi/);
  assert.deepEqual(m.escritas, []);
});

test('data do paciente fora do prazo: nota e relatório dizem «fora do prazo», não «sem data combinada»', async () => {
  for (const data of ['2029-01-01', '2026-01-05']) {
    m.estado = 'ligado';
    m.registros = [];
    m.escritas = [];
    m.relatorios = [];
    m.relatorioLigado = true;
    poeQuemVaiPensar({ situacao: 'volta_com_data', data_para_voltar: data });
    const u = unidade('doutor-hernia-salto', { pipelineIntents: { organizacao_ia: { dias_retomar_padrao: null, nota_no_cartao: true, grupo_relatorio: 'g@g.us' } } as never });
    await rodarUnidade(u, 'durante', deps());
    const nota = m.escritas.find((e) => e.startsWith('nota')) ?? '';
    assert.match(nota, /data do paciente \(\d{2}\/\d{2}\/\d{4}\) fora do prazo, «Retomar em» não preenchido/);
    assert.doesNotMatch(nota, /sem data combinada/);
    assert.match(m.relatorios[0]?.texto ?? '', /data fora do prazo, sem «Retomar em»/);
  }
});
