/** A fila dos avisos que caíram fora do horário: sai às 8h, uma vez só, e é dispensada quando perdeu o sentido. */
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../prisma.js';

Object.defineProperty(prisma, 'systemLog', { value: { create: async () => ({}) }, configurable: true });

const F = await import('./fila.js');
const A = await import('./aviso.js');
const T = await import('../crm-tarefas/regras.js');
const R = await import('./regras.js');
type Item = import('./fila.js').ItemDaFila;
type Estado = import('../automacoes-estado.js').Estado;

const FUSO = 'America/Sao_Paulo';
const CAIXAS = { 7: 'doutor-hernia-parauapebas' } as const;
const GRUPO = '120363000000000000@g.us';
const NOITE = T.localParaUtc('2026-11-18T21:00', FUSO)!;

let agora: Date;
let estado: Estado;
let grupo: string | null;
let sit: { resolvida: boolean; equipeRespondeu: boolean; etapa: string | null; consulta: string | null; consultaConferida: boolean } | null;
let zapRes: Array<'ok' | 'recusado' | 'incerto'>;
let fila: Array<Item & { modo: string; motivo?: string }>;
let linhas: Array<{ caixa: number; conversationId: number; regra: string; chave: string; modo?: string; criadoEm?: Date }>;
let zaps: string[];
let mem: ReturnType<typeof A.novaMemoriaDoAviso>;

const CHAVE = 'consulta-2026-11-19T14:30';
const U = 'Doutor Hérnia Parauapebas';
const L = (c: number) => `https://crm.test/app/accounts/1/conversations/${c}`;
/** o que o evento da noite guardou: os DADOS (a consulta crua, sem a fala), nunca o texto pronto */
const item = (conversa: number, min = 0): Item & { modo: string } => ({ caixa: 7, conversationId: conversa, regra: 'aviso-desmarcar-fila', chave: CHAVE, texto: JSON.stringify({ unidade: U, link: L(conversa), d: { aviso: 'desmarcar', nome: 'Ana', trecho: '', consulta: { dia: '2026-11-19', hora: '14:30' } } }), criadoEm: new Date(NOITE.getTime() + min * 60_000), modo: 'pendente' });
const itemPerdido = (conversa: number, chave: string, min = 0): Item & { modo: string } => ({ caixa: 7, conversationId: conversa, regra: 'aviso-perdido-voltou-fila', chave, texto: JSON.stringify({ unidade: U, link: L(conversa), d: { aviso: 'perdido-voltou', nome: 'José', trecho: '' } }), criadoEm: new Date(NOITE.getTime() + min * 60_000), modo: 'pendente' });
const textoDe = (conversa: number) => R.textoDoGrupo(U, { aviso: 'desmarcar', nome: 'Ana', trecho: '', consulta: { dia: '2026-11-19', hora: '14:30' } }, L(conversa), '2026-11-19');
const igual = (a: any, b: any) => a.caixa === b.caixa && a.conversationId === b.conversationId && a.regra === b.regra && a.chave === b.chave;

function portas(): import('./fila.js').PortasDaFila {
  return {
    pendentes: async () => fila.filter((f) => f.modo === 'pendente').sort((a, b) => a.criadoEm.getTime() - b.criadoEm.getTime()),
    marcar: async (i, modo, motivo) => {
      const f = fila.find((x) => igual(x, i))!;
      f.modo = modo;
      f.motivo = motivo;
    },
    estado: () => estado,
    unidade: async () => ({ slug: 'doutor-hernia-parauapebas', nome: 'Doutor Hérnia Parauapebas', fuso: FUSO, unit: {} as never }),
    grupo: () => grupo,
    situacao: async () => sit,
    enviadoRecente: async (l, desde) => linhas.some((x: any) => x.caixa === l.caixa && x.conversationId === l.conversationId && x.regra === l.regra && x.modo === 'ligado' && x.criadoEm.getTime() >= desde.getTime()),
    registrar: async (l) => {
      if (linhas.some((x) => igual(x, l))) return false;
      linhas.push({ ...l, criadoEm: agora });
      return true;
    },
    desfazer: async (l) => void (linhas = linhas.filter((x) => !igual(x, l))),
    zap: async (_g, t) => {
      zaps.push(t);
      return zapRes.shift() ?? 'ok';
    },
    agora: () => agora,
  };
}
const rodar = () => F.despacharFila(portas(), mem, CAIXAS);

beforeEach(() => {
  agora = T.localParaUtc('2026-11-19T08:05', FUSO)!;
  estado = 'ligado';
  grupo = GRUPO;
  sit = { resolvida: false, equipeRespondeu: false, etapa: 'Perdido', consulta: CHAVE, consultaConferida: true };
  zapRes = [];
  fila = [item(1, 0), item(2, 30), item(3, 10)];
  linhas = [];
  zaps = [];
  mem = A.novaMemoriaDoAviso();
});

test('sai às 8h, em ordem de chegada, uma vez só', async () => {
  agora = T.localParaUtc('2026-11-18T20:30', FUSO)!; // ainda fora do horário
  assert.equal((await rodar()).enviados, 0);
  assert.equal(zaps.length, 0);
  agora = T.localParaUtc('2026-11-19T08:05', FUSO)!;
  const r = await rodar();
  assert.equal(r.enviados, 3);
  assert.deepEqual(zaps, [textoDe(1), textoDe(3), textoDe(2)]);
  assert.ok(fila.every((f) => f.modo === 'enviado'));
  assert.equal((await rodar()).enviados, 0, 'o ciclo seguinte não repete');
  assert.equal(zaps.length, 3);
});

test('dispensado: conversa resolvida, equipe respondeu depois do evento', async () => {
  sit = { resolvida: true, equipeRespondeu: false, etapa: 'Perdido', consulta: CHAVE, consultaConferida: true };
  await rodar();
  assert.deepEqual(fila.map((f) => [f.modo, f.motivo]), Array(3).fill(['dispensado', 'conversa já resolvida']));
  fila = [item(9)];
  sit = { resolvida: false, equipeRespondeu: true, etapa: 'Perdido', consulta: CHAVE, consultaConferida: true };
  await rodar();
  assert.deepEqual([fila[0]!.modo, fila[0]!.motivo], ['dispensado', 'a equipe já respondeu']);
  assert.equal(zaps.length, 0);
});

test('uma vez só: se o aviso já saiu por outro caminho (paciente escreveu de novo dentro do horário), a fila dispensa', async () => {
  fila = [item(5)];
  linhas.push({ caixa: 7, conversationId: 5, regra: 'aviso-desmarcar', chave: 'consulta-2026-11-19T14:30' });
  await rodar();
  assert.deepEqual([fila[0]!.modo, fila[0]!.motivo], ['dispensado', 'já enviado']);
  assert.equal(zaps.length, 0);
});

test('espera sem dispensar: sem grupo, seco, conversa que não deu para reler; desligado dispensa; vencido (36 h) dispensa', async () => {
  grupo = null;
  await rodar();
  assert.ok(fila.every((f) => f.modo === 'pendente'));
  grupo = GRUPO;
  estado = 'seco';
  await rodar();
  assert.ok(fila.every((f) => f.modo === 'pendente'));
  estado = 'ligado';
  sit = null;
  await rodar();
  assert.ok(fila.every((f) => f.modo === 'pendente'));
  estado = 'desligado';
  await rodar();
  assert.ok(fila.every((f) => f.modo === 'dispensado' && f.motivo === 'chave desligada'));
  fila = [item(8)];
  estado = 'ligado';
  agora = new Date(NOITE.getTime() + 37 * 3600_000);
  agora = T.localParaUtc('2026-11-20T10:00', FUSO)!;
  await rodar();
  assert.equal(fila[0]!.motivo, 'vencido (mais de 36 h)');
  assert.equal(zaps.length, 0);
});

test('WhatsApp recusado: tenta de novo no ciclo seguinte; 2ª recusa fecha; sem resposta nunca repete', async () => {
  fila = [item(1), item(2)];
  zapRes = ['recusado', 'incerto', 'recusado', 'recusado'];
  await rodar(); // item 1 recusado (fica pendente), item 2 incerto
  assert.deepEqual(fila.map((f) => f.modo), ['pendente', 'incerto']);
  await rodar(); // item 1: 2ª tentativa recusada → falhou
  assert.deepEqual(fila.map((f) => f.modo), ['falhou', 'incerto']);
  assert.equal(zaps.length, 3);
});

test('teto por hora vale também para a fila: o resto espera', async () => {
  fila = Array.from({ length: A.TETO_DE_WHATSAPP_POR_HORA + 2 }, (_, k) => item(100 + k, k));
  const r = await rodar();
  assert.equal(r.enviados, A.TETO_DE_WHATSAPP_POR_HORA);
  assert.equal(fila.filter((f) => f.modo === 'pendente').length, 2);
});

// ── os bloqueios do sênior (#633) ────────────────────────────────────────────────────────────────

test('bloqueio 1 e 3: o texto é REMONTADO no envio — «hoje» (não «amanhã» da noite anterior) e sem a fala do paciente', async () => {
  fila = [item(1)];
  await rodar(); // 19/11 às 8h05; o evento foi na noite de 18/11 (quando a consulta era «amanhã»)
  assert.equal(zaps.length, 1);
  assert.equal(zaps[0], `Doutor Digital · ${U}\n📅❌ Ana quer DESMARCAR — consulta hoje 14h30\nLigue e ofereça outro horário\n${L(1)}`);
  assert.ok(!zaps[0]!.includes('amanhã'));
  assert.equal(linhas.find((l) => l.regra === 'aviso-desmarcar')!.modo, 'ligado');
});

test('bloqueio 3: sem o dia no texto guardado a data certa vem do fuso da unidade (dd/mm quando não é hoje nem amanhã)', async () => {
  fila = [item(1)];
  agora = T.localParaUtc('2026-11-19T08:05', FUSO)!;
  const j = JSON.parse(fila[0]!.texto);
  j.d.consulta = { dia: '2026-11-25', hora: '15:00' };
  fila[0]!.texto = JSON.stringify(j);
  fila[0]!.chave = 'consulta-2026-11-25T15:00';
  sit = { resolvida: false, equipeRespondeu: false, etapa: null, consulta: 'consulta-2026-11-25T15:00', consultaConferida: true };
  await rodar();
  assert.match(zaps[0]!, /consulta 25\/11 15h/);
});

test('bloqueio 2: dois avisos de «dia» da mesma conversa na fila (madrugada e antes das 8h) saem UM só; outra conversa não é afetada', async () => {
  fila = [itemPerdido(5, 'dia-2026-11-18', 0), itemPerdido(5, 'dia-2026-11-19', 200), itemPerdido(6, 'dia-2026-11-19', 210)];
  await rodar();
  assert.deepEqual(fila.map((f) => [f.conversationId, f.modo, f.motivo]), [[5, 'enviado', 'enviado às 8h'], [5, 'dispensado', 'já enviado nas últimas 18 h'], [6, 'enviado', 'enviado às 8h']]);
  assert.equal(zaps.length, 2);
  assert.ok(!zaps.some((z) => z.includes('Ligue')), 'e nenhum deles leva a fala do paciente');
});

test('bloqueio 2: se o aviso já saiu há menos de 18 h por outro caminho (a fala das 7h59 de ontem às 19h), a fila dispensa mesmo com chave de dia diferente', async () => {
  fila = [itemPerdido(5, 'dia-2026-11-19')];
  linhas.push({ caixa: 7, conversationId: 5, regra: 'aviso-perdido-voltou', chave: 'dia-2026-11-18', modo: 'ligado', criadoEm: T.localParaUtc('2026-11-18T19:50', FUSO)! });
  await rodar();
  assert.deepEqual([fila[0]!.modo, fila[0]!.motivo], ['dispensado', 'já enviado nas últimas 18 h']);
  assert.equal(zaps.length, 0);
});

test('bloqueio 4: perdido-voltou — se a conversa já saiu de PERDIDO até as 8h, o aviso é dispensado; ainda em PERDIDO, sai', async () => {
  fila = [itemPerdido(5, 'dia-2026-11-18')];
  sit = { resolvida: false, equipeRespondeu: false, etapa: 'Agendado', consulta: null, consultaConferida: true };
  await rodar();
  assert.deepEqual([fila[0]!.modo, fila[0]!.motivo], ['dispensado', 'a conversa já saiu de PERDIDO']);
  fila = [itemPerdido(6, 'dia-2026-11-18')];
  sit = { resolvida: false, equipeRespondeu: false, etapa: 'Perdido', consulta: null, consultaConferida: true };
  await rodar();
  assert.equal(fila[0]!.modo, 'enviado');
  assert.equal(zaps.length, 1);
});

test('bloqueio 4: desmarcar — consulta que sumiu da agenda (ou mudou de dia) até as 8h dispensa; a mesma consulta, sai', async () => {
  fila = [item(1)];
  sit = { resolvida: false, equipeRespondeu: false, etapa: null, consulta: null, consultaConferida: true };
  await rodar();
  assert.deepEqual([fila[0]!.modo, fila[0]!.motivo], ['dispensado', 'a consulta não está mais de pé (ou mudou)']);
  fila = [item(2)];
  sit = { resolvida: false, equipeRespondeu: false, etapa: null, consulta: 'consulta-2026-11-26T10:00', consultaConferida: true };
  await rodar();
  assert.equal(fila[0]!.modo, 'dispensado');
  fila = [item(3)];
  sit = { resolvida: false, equipeRespondeu: false, etapa: null, consulta: CHAVE, consultaConferida: true };
  await rodar();
  assert.equal(fila[0]!.modo, 'enviado');
  assert.equal(zaps.length, 1);
});

test('nit: a validade de 36 h vale também com a chave em seco (não fica esperando para sempre); conteúdo ilegível dispensa', async () => {
  fila = [item(8)];
  estado = 'seco';
  agora = T.localParaUtc('2026-11-20T10:00', FUSO)!;
  await rodar();
  assert.equal(fila[0]!.motivo, 'vencido (mais de 36 h)');
  fila = [{ ...item(9), texto: 'Doutor Digital\ntexto antigo, não é JSON' }];
  estado = 'ligado';
  agora = T.localParaUtc('2026-11-19T08:05', FUSO)!;
  await rodar();
  assert.deepEqual([fila[0]!.modo, fila[0]!.motivo], ['dispensado', 'conteúdo da fila ilegível']);
  assert.equal(zaps.length, 0);
});

// ── os bloqueios do sênior (#639) ────────────────────────────────────────────────────────────────

test('bloqueio C: «a franquia disse nenhuma» dispensa; «não deu para conferir» (erro/timeout) ESPERA o próximo ciclo e depois sai se a consulta confere', async () => {
  fila = [item(1)];
  sit = { resolvida: false, equipeRespondeu: false, etapa: null, consulta: null, consultaConferida: false };
  const r1 = await rodar();
  assert.equal(fila[0]!.modo, 'pendente', 'não conferiu: nunca dispensa');
  assert.equal(r1.esperando, 1);
  assert.equal(zaps.length, 0);
  sit = { resolvida: false, equipeRespondeu: false, etapa: null, consulta: null, consultaConferida: true };
  await rodar();
  assert.deepEqual([fila[0]!.modo, fila[0]!.motivo], ['dispensado', 'a consulta não está mais de pé (ou mudou)']);
  fila = [item(2)];
  sit = { resolvida: false, equipeRespondeu: false, etapa: null, consulta: CHAVE, consultaConferida: true };
  await rodar();
  assert.equal(fila[0]!.modo, 'enviado');
});
