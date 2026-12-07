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
type Item = import('./fila.js').ItemDaFila;
type Estado = import('../automacoes-estado.js').Estado;

const FUSO = 'America/Sao_Paulo';
const CAIXAS = { 7: 'doutor-hernia-parauapebas' } as const;
const GRUPO = '120363000000000000@g.us';
const NOITE = T.localParaUtc('2026-11-18T21:00', FUSO)!;

let agora: Date;
let estado: Estado;
let grupo: string | null;
let sit: { resolvida: boolean; equipeRespondeu: boolean } | null;
let zapRes: Array<'ok' | 'recusado' | 'incerto'>;
let fila: Array<Item & { modo: string; motivo?: string }>;
let linhas: Array<{ caixa: number; conversationId: number; regra: string; chave: string }>;
let zaps: string[];
let mem: ReturnType<typeof A.novaMemoriaDoAviso>;

const item = (conversa: number, min = 0): Item & { modo: string } => ({ caixa: 7, conversationId: conversa, regra: 'aviso-desmarcar-fila', chave: 'consulta-2026-11-19T14:30', texto: `Doutor Digital\naviso ${conversa}`, criadoEm: new Date(NOITE.getTime() + min * 60_000), modo: 'pendente' });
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
    registrar: async (l) => {
      if (linhas.some((x) => igual(x, l))) return false;
      linhas.push(l);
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
  sit = { resolvida: false, equipeRespondeu: false };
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
  assert.deepEqual(zaps, ['Doutor Digital\naviso 1', 'Doutor Digital\naviso 3', 'Doutor Digital\naviso 2']);
  assert.ok(fila.every((f) => f.modo === 'enviado'));
  assert.equal((await rodar()).enviados, 0, 'o ciclo seguinte não repete');
  assert.equal(zaps.length, 3);
});

test('dispensado: conversa resolvida, equipe respondeu depois do evento', async () => {
  sit = { resolvida: true, equipeRespondeu: false };
  await rodar();
  assert.deepEqual(fila.map((f) => [f.modo, f.motivo]), Array(3).fill(['dispensado', 'conversa já resolvida']));
  fila = [item(9)];
  sit = { resolvida: false, equipeRespondeu: true };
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
