/**
 * O ENCAIXE do `lembrete-seguro` no reminder-worker, no caminho REAL (varredura inteira) com prisma, Kommo e franquia falsos.
 * Base: o harness do revisor do PR #562. Cada cenário é um paciente de amanhã; os testes dizem o que sai (e o que NÃO sai) em cada estado da chave.
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

// RELÓGIO FIXO (meio-dia em Brasília de HOJE): os cenários falam em «horas atrás» e em «hoje/amanhã». Com o relógio real, entre 00:00 e ~04:00 de Brasília «60 min atrás» /
// «4 h atrás» caem no DIA ANTERIOR e o teste quebrava (o main ficou vermelho e o deploy foi pulado na madrugada de 08/12/2026). Só o `Date` é congelado; timers seguem reais.
// `TESTE_HOJE_EM_BRASILIA=AAAA-MM-DD` (só para teste) troca «hoje» sem mexer no relógio da máquina: é como se prova que nenhuma data aqui depende do dia em que a suíte roda.
const HOJE_EM_BRASILIA = process.env.TESTE_HOJE_EM_BRASILIA ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
mock.timers.enable({ apis: ['Date'], now: new Date(`${HOJE_EM_BRASILIA}T15:00:00.000Z`) });

// ── estado do cenário ───────────────────────────────────────────────────────────────────────────────
type Msg = { h: number; tipo: 'in' | 'out'; texto: string; autor?: string };
interface Cenario {
  titulo: string | null;
  statusId?: number;
  etapa?: string;
  idStatus?: number;
  paciente?: string | null;
  msgs: Msg[];
  nossas?: string[];
  marcas?: Record<string, number>; // ruleKey -> horas atrás
  resp?: string | null;
  intents?: Record<string, unknown>;
  marcadaHa?: number;
  falharBanco?: boolean;
  diasAte?: number; // 1 = amanhã (d1), 2 = depois (d2)
  hora?: string;
  reminderEnabled?: boolean;
  reminderSalesbotId?: number | null;
  nLinks?: number;
}
let C: Cenario;
let UNIT: Record<string, unknown>;
let QUANDO = '';
let SEMENTE: Array<{ slug: string; automacao: string; estado: string }> = [];
const kcalls: Array<{ m: string; a: unknown[] }> = [];
const pcalls: Array<{ op: string; a: unknown }> = [];
const marcas = new Map<string, Date>();
const H = 3600_000;

function prismaHandler(model: string, op: string, args: any): unknown {
  pcalls.push({ op: `${model}.${op}`, a: args });
  const k = `${model}.${op}`;
  if (k === 'unit.findMany') return [UNIT];
  if (k === 'unitAutomacao.findMany') return SEMENTE.map((s) => ({ automacao: s.automacao, estado: s.estado, unit: { slug: s.slug } }));
  if (k === 'spineLeadLink.findMany') {
    const n = C.nLinks ?? 1;
    return Array.from({ length: n }, (_, i) => ({ id: `l${i}`, unitId: UNIT.id, kommoLeadId: 5000 + i, spineIdSchedule: 900 + i, agendadoPara: QUANDO, updatedAt: new Date(Date.now() - (C.marcadaHa ?? 72) * H) }));
  }
  if (k === 'conversation.findFirst') return { id: 'conv1', contactName: 'Perfil Zap', confirmacaoD1Resposta: C.resp ?? null };
  if (k === 'message.findMany') {
    if (args?.where?.role === 'assistant') {
      if (C.falharBanco) throw new Error('banco caiu (simulado)');
      return (C.nossas ?? []).map((content) => ({ content }));
    }
    return [];
  }
  if (k === 'cardAlert.findUnique') {
    const rk = args.where.unitId_leadId_ruleKey.ruleKey as string;
    const d = marcas.get(rk);
    return d ? { createdAt: d } : null;
  }
  if (k === 'cardAlert.findMany') {
    const chaves = (args?.where?.ruleKey?.in ?? []) as string[];
    return chaves.filter((c) => marcas.has(c)).map((c) => ({ createdAt: marcas.get(c) }));
  }
  if (k === 'cardAlert.upsert') {
    marcas.set(args.where.unitId_leadId_ruleKey.ruleKey, new Date());
    return {};
  }
  if (op === 'findMany') return [];
  if (op === 'count') return 0;
  if (op === 'findFirst' || op === 'findUnique') return null;
  return {};
}
const fakePrisma: any = new Proxy({}, {
  get(_t, model) {
    if (typeof model !== 'string' || model === 'then') return undefined;
    if (model.startsWith('$')) return async () => [];
    return new Proxy({}, {
      get(_t2, op) {
        if (typeof op !== 'string' || op === 'then') return undefined;
        return async (args: unknown) => prismaHandler(model, op, args);
      },
    });
  },
});
(globalThis as any).__prisma__ = fakePrisma;

const { KommoClient } = await import('../services/kommo.service.js');
const { AgendaReconcileService } = await import('../services/agenda-reconcile.service.js');
const { logger } = await import('./logger.js');
const { recarregarAutomacoes, invalidarAutomacoes } = await import('./automacoes-estado.js');
const { chaveDaConfirmacao } = await import('./confirmacao-d1.js');

function kommoHandler(m: string, a: unknown[]): unknown {
  kcalls.push({ m, a });
  switch (m) {
    case 'getLead':
      return { id: a[0], name: C.titulo, status_id: C.statusId ?? 100, pipeline_id: 1 };
    case 'listPipelines':
      return [{ id: 1, statuses: [{ id: 100, name: C.etapa ?? 'AGENDADO' }, { id: 143, name: 'Venda perdida' }] }];
    case 'listTalks':
      return [{ talk_id: 1, updated_at: Math.floor(Date.now() / 1000) }];
    case 'listTalkMessages':
      return C.msgs.map((x, i) => ({
        id: `m${i}`,
        created_at: Math.floor((Date.now() - x.h * H) / 1000),
        type: x.tipo === 'in' ? 'incoming' : 'outgoing',
        text: x.texto,
        author: x.tipo === 'in' ? { type: 'external', name: 'Paciente' } : { type: x.autor === 'equipe' ? 'user' : 'bot', name: x.autor === 'equipe' ? 'Recepção' : 'Salesbot' },
      }));
    case 'sendChatReply':
      return { via: 'chat' };
    case 'triggerSalesbot':
      return { ok: true };
    case 'createTask':
      return { id: 1 };
    default:
      throw new Error(`Kommo não esperado: ${m}`);
  }
}
for (const nome of Object.getOwnPropertyNames(KommoClient.prototype)) {
  if (nome === 'constructor') continue;
  const d = Object.getOwnPropertyDescriptor(KommoClient.prototype, nome);
  if (!d || typeof d.value !== 'function') continue;
  mock.method(KommoClient.prototype as any, nome, async (...a: unknown[]) => kommoHandler(nome, a));
}
mock.method(AgendaReconcileService, 'consultaDoLead', async () => ({
  estado: 'confirmada', quando: QUANDO, idSchedule: 900, idStatus: C.idStatus ?? 37, mudou: false, especialista: null, paciente: C.paciente ?? null,
}));
const logs: Array<{ nivel: string; o: any; msg: string }> = [];
let aoTerminar: ((ok: boolean) => void) | null = null;
let esperaAnotacoes = false;
for (const nivel of ['info', 'warn', 'error'] as const) {
  mock.method(logger as any, nivel, (o: any, msg: string) => {
    logs.push({ nivel, o, msg });
    if (o?.unit === UNIT?.slug && msg === (esperaAnotacoes ? 'confirmação: anotações do robô concluídas' : 'confirmação de presença: varredura concluída')) aoTerminar?.(true);
    if (o?.unit === UNIT?.slug && msg === 'confirmação: erro na unidade (ignorado)') aoTerminar?.(false);
  });
}

const PR = await import('./reminder-worker.js');

function diaLocal(n: number): string {
  const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  return new Date(Date.parse(`${hoje}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** «Quarta, 10/12»: o dia da semana e a data de `diaLocal(n)`, calculados do MESMO relógio do teste (nunca escritos à mão: a data fixa virava «amanhã» e o caso mudava de resultado). */
function quandoPorExtenso(n: number): { semana: string; ddmm: string } {
  const [ano, mes, dia] = diaLocal(n).split('-').map(Number);
  const semana = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'][new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay()];
  return { semana, ddmm: `${String(dia).padStart(2, '0')}/${String(mes).padStart(2, '0')}` };
}
// os cenários de «outra data» usam +3 dias: nunca coincide com amanhã (+1, d1) nem com depois de amanhã (+2, d2)
const OUTRA = quandoPorExtenso(3);

let seq = 0;
async function rodar(mod: typeof PR, c: Cenario, o: { slug?: string; env?: Record<string, string | undefined>; semente?: typeof SEMENTE; anotacoes?: boolean } = {}) {
  esperaAnotacoes = !!o.anotacoes;
  C = c;
  kcalls.length = 0; pcalls.length = 0; marcas.clear(); logs.length = 0;
  QUANDO = `${diaLocal(c.diasAte ?? 1)}T${c.hora ?? '14:30'}`;
  for (const [rk, h] of Object.entries(c.marcas ?? {})) marcas.set(rk.replace('D1', chaveDaConfirmacao('d1', QUANDO)).replace('D2', chaveDaConfirmacao('d2', QUANDO)), new Date(Date.now() - h * H));
  const env = { LEMBRETE_SEGURO_SLUGS: undefined, CONFIRMACAO_D1_SLUGS: undefined, CONFIRMACAO_D2_SLUGS: undefined, CONFIRMACAO_DIA_UTIL_SLUGS: undefined, ...(o.env ?? {}) };
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  SEMENTE = o.semente ?? [];
  invalidarAutomacoes();
  await recarregarAutomacoes();
  UNIT = {
    id: `u${++seq}`, slug: o.slug ?? 'doutor-hernia-teste', spineEnabled: true, spineToken: 'tok', spineTimezone: 'America/Sao_Paulo', reminderHourLocal: 0,
    reminderEnabled: c.reminderEnabled ?? false, reminderSalesbotId: c.reminderSalesbotId ?? null, pipelineIntents: c.intents ?? {}, clinicAddress: 'Rua X, 375',
    kommoSubdomain: 'teste', kommoAccessToken: 'tok', kommoSalesbotId: null, kommoReplyFieldId: null, kommoBypassSalesbot: false, kommoSalesbotExecuteEnabled: false,
    pausaAte: null, pausaDesde: null, pausaPor: null,
  };
  const fim = new Promise<boolean>((res) => { aoTerminar = res; });
  mod.startReminderWorker();
  const ok = await fim;
  mod.stopReminderWorker();
  await new Promise((r) => setImmediate(r));
  aoTerminar = null;
  assert.ok(ok, 'a unidade terminou sem erro');
  const norm = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'number' && x > 1.5e9 ? 'T' : typeof x === 'string' && /^u\d+$/.test(x) ? 'U' : x)).replace(/"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z"/g, '"D"'));
  const envios = kcalls.filter((k) => ['sendChatReply', 'triggerSalesbot', 'createTask'].includes(k.m));
  return {
    kommo: norm(kcalls),
    banco: norm(pcalls.filter((p) => !p.op.startsWith('unitAutomacao') && !p.op.startsWith('automacaoSimulacao'))),
    envios,
    texto: envios.map((e) => (e.a[0] as any)?.text ?? null).filter(Boolean).join(' || '),
    marcou: [...marcas.keys()],
    simulacoes: pcalls.filter((p) => p.op === 'automacaoSimulacao.upsert').map((p) => (p.a as any).create),
    conta: logs.find((l) => l.msg === 'confirmação de presença: varredura concluída')?.o,
    logs: [...logs],
  };
}


const aberta: Msg = { h: 2, tipo: 'in', texto: 'ok, obrigada' };
const ROBO = (hora = '14:30', quando = 'amanhã') => `Olá! A sua consulta é ${quando}. Data e horário: ${hora}. Endereço: Rua X, 375. Está tudo certo para o seu comparecimento?`;
const SECO = [{ slug: 'doutor-hernia-teste', automacao: 'lembrete-seguro', estado: 'seco' }];
const LIGADA = { LEMBRETE_SEGURO_SLUGS: '*' };
const saiu = (r: { envios: Array<{ m: string }> }) => r.envios.map((e) => e.m).join(',') || '—';
const pulou = (r: { logs: Array<{ msg: string; o: any }> }) => r.logs.find((l) => l.msg === 'lembrete-seguro: não sai')?.o?.motivo as string | undefined;

const CENARIOS: Record<string, Cenario> = {
  limpa_janela_aberta: { titulo: 'ANA SOUZA', paciente: 'ANA CLARA SOUZA', msgs: [aberta] },
  janela_fechada_template: { titulo: 'ANA SOUZA', msgs: [], intents: { confirmacao_salesbot_id: 77 } },
  etapa_perdida: { titulo: 'ANA', statusId: 143, msgs: [aberta] },
  desistiu: { titulo: 'ANA', msgs: [{ h: 3, tipo: 'in', texto: 'não vou poder ir amanhã, desmarca por favor' }] },
  ja_marcado: { titulo: 'ANA', msgs: [aberta], marcas: { D1: 5 } },
  franquia_confirmado: { titulo: 'ANA', idStatus: 38, msgs: [aberta] },
  robo_lembrou_4h: { titulo: 'ANA', msgs: [{ h: 4, tipo: 'out', texto: ROBO() }, aberta] },
  familia: { titulo: 'MARIA SOUZA 03/12/2026', paciente: 'PEDRO SOUZA', msgs: [aberta] },
  acento: { titulo: 'Antônia Lima', paciente: 'ANTONIA LIMA', msgs: [aberta] },
  cartao_sem_nome: { titulo: 'Lead #12345', paciente: 'ANA BEATRIZ SOUZA', msgs: [aberta] },
  d2_reforco: { titulo: 'ANA', msgs: [aberta], diasAte: 2 },
  nosso_d2_modelo: { titulo: 'ANA', msgs: [{ h: 24, tipo: 'out', texto: ROBO('14:30', 'depois de amanhã') }, aberta], marcas: { D2: 24 } },
  confirmou_no_d2_imperatriz: { titulo: 'ANA', msgs: [aberta], resp: 'confirmou', marcas: { D2: 24 }, reminderEnabled: true, reminderSalesbotId: 55 },
  // o robô de 3 h lembrou a consulta ANTIGA («hoje às 14:30») há 22 h; remarcada (vínculo regravado há 10 h) para amanhã no MESMO horário
  remarcada_mesma_hora: { titulo: 'ANA', msgs: [{ h: 22, tipo: 'out', texto: 'Oi! Passando para lembrar da sua consulta hoje às 14:30. Confirma presença?' }, aberta], marcadaHa: 10 },
  confirmado_outra_data: { titulo: 'ANA', msgs: [{ h: 3, tipo: 'out', texto: `✅ Agendamento confirmado, Ana! ${OUTRA.semana}, ${OUTRA.ddmm} às 09:00` }, aberta] },
  aviso_de_agendamento_equipe_10h: { titulo: 'ANA', msgs: [{ h: 10, tipo: 'out', autor: 'equipe', texto: 'Sua avaliação foi agendada para amanhã às 14:30. Endereço: Rua X, 375' }, aberta] },
  aviso_de_etapa_20h: { titulo: 'ANA', msgs: [{ h: 20, tipo: 'out', texto: 'Olá! Sua consulta foi marcada para 03/12 às 14:30. Qualquer dúvida estamos à disposição.' }, aberta] },
  falha_banco: { titulo: 'ANA', paciente: 'PEDRO', msgs: [{ h: 4, tipo: 'out', texto: ROBO() }, aberta], falharBanco: true },
};

test('chave DESLIGADA: manda tudo o que o main mandava (nada é pulado) e não anota simulação', async () => {
  for (const [nome, c] of Object.entries(CENARIOS)) {
    const env = c.diasAte === 2 ? { CONFIRMACAO_D2_SLUGS: '*' } : {};
    const p = await rodar(PR, c, { env });
    assert.equal(p.simulacoes.length, 0, `${nome}: sem simulação`);
    assert.equal(pulou(p), undefined, `${nome}: nada pulado pela chave`);
    assert.equal(p.logs.some((l) => String(l.msg).startsWith('lembrete-seguro')), false, `${nome}: sem log da chave`);
    if (['etapa_perdida', 'desistiu', 'ja_marcado'].includes(nome)) continue; // estes o worker já calava antes da chave
    assert.match(saiu(p), /sendChatReply|triggerSalesbot|createTask/, `${nome}: o lembrete sai como no main`);
  }
});

test('Caxias e Petrópolis com `*` e com linha gravada «ligado»: a chave não age (sai como sempre, sem simulação)', async () => {
  for (const slug of ['doutor-hernia-caxias', 'doutor-hernia-petropolis']) {
    for (const c of [CENARIOS.franquia_confirmado, CENARIOS.robo_lembrou_4h]) {
      const p = await rodar(PR, c, { slug, env: LIGADA, semente: [{ slug, automacao: 'lembrete-seguro', estado: 'ligado' }] });
      assert.equal(p.simulacoes.length, 0, slug);
      assert.equal(pulou(p), undefined, slug);
    }
  }
});

test('SÓ NO PAPEL (unidade do servidor): envia exatamente o que a chave desligada enviaria + uma linha de simulação', async () => {
  for (const [nome, c] of Object.entries(CENARIOS)) {
    const env = c.diasAte === 2 ? { CONFIRMACAO_D2_SLUGS: '*' } : {};
    const deslig = await rodar(PR, c, { env });
    const seco = await rodar(PR, c, { env, semente: SECO });
    assert.deepEqual(seco.kommo, deslig.kommo, `${nome}: Kommo igual ao da chave desligada`);
    assert.deepEqual(seco.marcou.sort(), deslig.marcou.sort(), `${nome}: marcas iguais`);
    if (!['etapa_perdida', 'desistiu', 'ja_marcado', 'falha_banco'].includes(nome)) assert.equal(seco.simulacoes.length, 1, `${nome}: uma linha na tela`);
  }
  const s = await rodar(PR, CENARIOS.franquia_confirmado, { semente: SECO });
  assert.match(String(s.simulacoes[0].acao), /pularia/);
  const f = await rodar(PR, CENARIOS.familia, { semente: SECO });
  assert.match(String(f.simulacoes[0].motivo), /nome do cartão ≠ paciente na franquia/);
});

test('LIGADA (unidade do servidor): quem sai, quem não sai, e o nome nunca vira o da franquia', async () => {
  const r: Record<string, Awaited<ReturnType<typeof rodar>>> = {};
  for (const [nome, c] of Object.entries(CENARIOS)) r[nome] = await rodar(PR, c, { env: { ...LIGADA, ...(c.diasAte === 2 ? { CONFIRMACAO_D2_SLUGS: '*' } : {}) } });
  // o que a chave calou, e por quê
  assert.equal(saiu(r.franquia_confirmado), '—'); assert.equal(pulou(r.franquia_confirmado), 'ja_confirmou');
  assert.equal(saiu(r.robo_lembrou_4h), '—'); assert.equal(pulou(r.robo_lembrou_4h), 'lembrete_de_outro');
  assert.equal(r.franquia_confirmado.marcou.length, 0, 'o pulo não grava marca');
  // o que NÃO pode ser calado (o paciente ficaria sem lembrete)
  for (const nome of ['nosso_d2_modelo', 'remarcada_mesma_hora', 'confirmado_outra_data', 'aviso_de_agendamento_equipe_10h', 'aviso_de_etapa_20h', 'limpa_janela_aberta', 'cartao_sem_nome', 'familia', 'acento']) {
    assert.match(saiu(r[nome]), /sendChatReply/, `${nome}: o lembrete tem de sair (${pulou(r[nome])} ${JSON.stringify(r[nome].logs.filter((l) => /lembrete-seguro|falha/.test(l.msg)).map((l) => l.msg + ' ' + (l.o?.err ?? '')))})`);
    assert.equal(pulou(r[nome]), undefined, nome);
  }
  assert.match(saiu(r.confirmou_no_d2_imperatriz), /triggerSalesbot/, 'Imperatriz mantém o «já está garantida»');
  assert.match(saiu(r.falha_banco), /sendChatReply/, 'falha nas checagens: sai como no main');
  assert.ok(r.falha_banco.logs.some((l) => String(l.msg).startsWith('lembrete-seguro: falha')));
  // nomes: o do CARTÃO, como no main
  assert.match(r.limpa_janela_aberta.texto, /Oi, Ana!/);
  assert.match(r.familia.texto, /Maria/); assert.doesNotMatch(r.familia.texto, /Pedro/);
  assert.match(r.acento.texto, /Antônia/);
  assert.doesNotMatch(r.cartao_sem_nome.texto, /Ana|Lead/); assert.match(r.cartao_sem_nome.texto, /Oi!/);
});

test('SÓ NO PAPEL em unidade de ROBÔ: nunca envia; anota até 80 por varredura, DEPOIS do laço; ligada não faz nada', async () => {
  const semente = [...SECO, { slug: 'doutor-hernia-teste', automacao: 'confirmacao-d1', estado: 'ligado' }];
  const c: Cenario = { titulo: 'ANA', msgs: [{ h: 4, tipo: 'out', texto: ROBO() }, aberta], nLinks: 85 };
  const p = await rodar(PR, c, { semente, anotacoes: true });
  assert.equal(p.envios.length, 0);
  assert.equal(p.kommo.filter((k: any) => k.m === 'getLead').length, 80);
  assert.equal(p.simulacoes.length, 80);
  const l = await rodar(PR, c, { env: LIGADA, semente: [semente[1]] });
  assert.equal(l.kommo.length, 0);
});
