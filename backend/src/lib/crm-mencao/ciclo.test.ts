/**
 * O ciclo da «menção esquecida», com banco, Chatwoot e WhatsApp DE MENTIRA (em memória). O que se prova aqui:
 *  - DISPARA: menção numa nota privada, 1 h útil depois, sem resposta da pessoa, conversa aberta → WhatsApp à pessoa + nota com @menção;
 *  - NÃO DISPARA: antes de 1 h; a pessoa respondeu (mensagem ou nota); conversa resolvida; menção a equipe, ao robô e a si mesma; fora de 8h–20h;
 *  - SECO: só anota «mandaria…» (regra ~seco), uma vez, e não escreve em lugar nenhum;
 *  - UMA VEZ por menção (ciclo seguinte, reinício, outra cópia); a nota do próprio aviso NÃO vira menção nova (sem laço);
 *  - o relógio de 1 h conta só horas úteis (menção às 19h30 vale às 8h30);
 *  - sem número → grupo; sem número e sem grupo → só a nota; recusa do WhatsApp tenta uma vez a mais; paciente só pelo primeiro nome.
 */
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../prisma.js';

Object.defineProperty(prisma, 'systemLog', { value: { create: async () => ({}) }, configurable: true });

const C = await import('./ciclo.js');
const T = await import('../crm-tarefas/regras.js');
type Estado = import('../automacoes-estado.js').Estado;
type UnidadeDaMencao = import('./ciclo.js').UnidadeDaMencao;

const FUSO = 'America/Sao_Paulo';
/** terça 18/11/2026, 15:00 em São Paulo */
const BASE = T.localParaUtc('2026-11-18T15:00', FUSO)!;
const CTX = { conta: { url: 'https://crm.exemplo.test', conta: 1, token: 'tk-secreto-nao-sai' } } as never;
const CLEIA = 7;

let agora = BASE;
const em = (min: number) => Math.floor((BASE.getTime() + min * 60_000) / 1000);
let mid = 0;

const NOTA_COM = (min: number, usuario = CLEIA, nome = 'Cleia', autor = 5) => ({
  id: ++mid,
  message_type: 1,
  private: true,
  content: `🔔 [@${nome}](mention://user/${usuario}/${encodeURIComponent(nome)}) ⏰ Maria está esperando resposta há 10 min. Responda agora.`,
  created_at: em(min),
  sender: { id: autor, type: 'user', name: 'Doutor Digital' },
});
const PACIENTE = (min: number) => ({ id: ++mid, message_type: 0, private: false, content: 'oi', created_at: em(min), sender: { type: 'contact', id: 55 } });
const DELA = (min: number, privada = false, id = CLEIA) => ({ id: ++mid, message_type: 1, private: privada, content: privada ? 'nota minha' : 'Oi!', created_at: em(min), sender: { id, type: 'user', name: 'Cleia' } });

interface Conv {
  id: number;
  status: string;
  nome: string;
  mensagens: any[];
}
let convs: Conv[] = [];
function conv(o: Partial<Conv> & { mensagens: any[] }): Conv {
  const c: Conv = { id: 40, status: 'open', nome: 'Paula Souza Lima', ...o };
  convs.push(c);
  return c;
}
const raw = (c: Conv) => ({
  id: c.id,
  status: c.status,
  labels: [],
  inbox_id: 3,
  custom_attributes: {},
  meta: { sender: { id: 55, name: c.nome, phone_number: '+5594999990000' }, assignee: null },
  last_activity_at: Math.max(...c.mensagens.map((m) => Number(m.created_at))),
  last_non_activity_message: c.mensagens.filter((m) => m.message_type !== 2).at(-1) ?? null,
});

let notas: Array<{ conversa: number; texto: string }>;
let zaps: Array<{ numero: string; texto: string }>;
let linhas: Map<string, { regra: string; texto: string; modo: string }>;
let numeros: Map<number, { telefone: string; nome: string }>;
let zapResultado: 'ok' | 'recusado' | 'incerto' = 'ok';
let notaFalha = false;
let lidasDeMensagens = 0;

function mundo(modo: Estado, o: { grupo?: string | null; fuso?: string } = {}) {
  const u: UnidadeDaMencao = {
    slug: 'doutor-hernia-parauapebas',
    nome: 'Doutor Hérnia Parauapebas',
    fuso: o.fuso ?? FUSO,
    modo,
    iaLigada: false,
    conectorEhSofia: false,
    ctx: CTX,
    caixas: [{ id: 3, oficial: true, gerente: 4 }],
    grupo: o.grupo ?? null,
  };
  return {
    async unidades() {
      return [u];
    },
    async listar(_c: unknown, _caixa: number, desdeSeg: number) {
      return convs
        .filter((c) => c.status === 'open' || c.status === 'pending')
        .map(raw)
        .filter((r) => r.last_activity_at >= desdeSeg);
    },
    async conversa(_: unknown, id: number) {
      return raw(convs.find((c) => c.id === id)!);
    },
    async mensagens(_: unknown, id: number) {
      lidasDeMensagens++;
      return convs.find((c) => c.id === id)!.mensagens;
    },
    async pediuSair() {
      return null;
    },
    async mandarEspera() {
      return { id: null };
    },
    async nota(_: unknown, conversa: number, texto: string) {
      if (notaFalha) throw Object.assign(new Error('recusou'), { status: 422 });
      notas.push({ conversa, texto });
      // o CRM guarda a nota que o robô deixou: ela passa a fazer parte da conversa (e deve ser ignorada pela própria automação)
      const c = convs.find((x) => x.id === conversa)!;
      c.mensagens.push({ id: ++mid, message_type: 1, private: true, content: texto, created_at: Math.floor(agora.getTime() / 1000), sender: { id: 2, type: 'user' } });
    },
    async zap(numero: string, texto: string) {
      if (zapResultado === 'ok') zaps.push({ numero, texto });
      return zapResultado;
    },
    agora: () => agora,
    pausa: async () => undefined,
  };
}

function armazem() {
  const k = (l: { caixa: number; conversationId: number; regra: string; chave: string }) => `${l.caixa}|${l.conversationId}|${l.regra}|${l.chave}`;
  return {
    async registrar(l: { caixa: number; conversationId: number; regra: string; chave: string; modo: string; texto: string }) {
      if (linhas.has(k(l))) return false;
      linhas.set(k(l), { regra: l.regra, texto: l.texto, modo: l.modo });
      return true;
    },
    async desfazer(l: { caixa: number; conversationId: number; regra: string; chave: string }) {
      linhas.delete(k(l));
    },
    async ligadoDesde() {
      return new Date(0);
    },
    async esquecerLigado() {},
    async numeroDoAgente(_conta: number, agenteId: number) {
      return numeros.get(agenteId) ?? null;
    },
  };
}

let memoria = C.novaMemoriaDaMencao();
async function rodar(modo: Estado, o: { grupo?: string | null; fuso?: string } = {}) {
  return C.rodarCicloDaMencao({ armazem: armazem() as never, mundo: mundo(modo, o) as never, memoria });
}
const regras = () => [...linhas.values()].map((l) => l.regra).sort();

beforeEach(() => {
  agora = BASE;
  convs = [];
  notas = [];
  zaps = [];
  linhas = new Map();
  numeros = new Map([[CLEIA, { telefone: '5594999990001', nome: 'Cleia Souza' }]]);
  zapResultado = 'ok';
  notaFalha = false;
  lidasDeMensagens = 0;
  memoria = C.novaMemoriaDaMencao();
});

// ── puro ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('mencoesDasNotas: só menção a USUÁRIO em nota privada; equipe, robô, a si mesma e a nota deste aviso não contam', () => {
  const m = [
    NOTA_COM(0),
    { id: 900, message_type: 1, private: true, content: '[@Equipe](mention://team/3/Equipe) olhem', created_at: em(1), sender: { id: 5, type: 'user' } },
    { id: 901, message_type: 1, private: true, content: `[@Robô](mention://user/2/Rob%C3%B4) oi`, created_at: em(2), sender: { id: 5, type: 'user' } },
    { id: 902, message_type: 1, private: true, content: '[@Eu](mention://user/5/Eu) lembrete meu', created_at: em(3), sender: { id: 5, type: 'user' } },
    { id: 903, message_type: 1, private: true, content: `🔔 [@Cleia](mention://user/${CLEIA}/Cleia) você foi marcada há 1 h e ${C.TRECHO_DA_NOTA}.`, created_at: em(4), sender: { id: 2, type: 'user' } },
    { id: 904, message_type: 1, private: false, content: '[@Cleia](mention://user/7/Cleia) pública não conta', created_at: em(5), sender: { id: 5, type: 'user' } },
  ];
  const r = C.mencoesDasNotas(m);
  assert.equal(r.length, 1);
  assert.deepEqual({ usuario: r[0]!.usuario, nome: r[0]!.nome }, { usuario: CLEIA, nome: 'Cleia' });
});

test('haQuanto: «1 h» perto da hora; depois o tempo de verdade', () => {
  assert.equal(C.haQuanto(60), '1 h');
  assert.equal(C.haQuanto(74), '1 h');
  assert.equal(C.haQuanto(90), '1 h 30 min');
  assert.equal(C.haQuanto(120), '2 h');
});

// ── dispara ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('DISPARA: 1 h depois, sem resposta, conversa aberta → WhatsApp à pessoa (texto aprovado) + nota com @menção; paciente só pelo primeiro nome', async () => {
  conv({ mensagens: [PACIENTE(-5), NOTA_COM(0)] });
  agora = new Date(BASE.getTime() + 61 * 60_000);
  const r = await rodar('ligado');
  assert.equal(r.zaps, 1);
  assert.equal(r.notas, 1);
  assert.equal(zaps.length, 1);
  assert.equal(zaps[0]!.numero, '5594999990001');
  assert.equal(zaps[0]!.texto, 'Doutor Digital · Doutor Hérnia Parauapebas\n🔔 Cleia, você foi marcada há 1 h e não respondeu\nConversa de Paula\nhttps://crm.exemplo.test/app/accounts/1/conversations/40');
  assert.ok(!zaps[0]!.texto.includes('Souza') && !zaps[0]!.texto.includes('Lima') && !zaps[0]!.texto.includes('99999'), 'sem sobrenome do paciente nem telefone');
  assert.equal(notas.length, 1);
  assert.match(notas[0]!.texto, /mention:\/\/user\/7\/Cleia/);
  assert.deepEqual(regras(), ['mencao-esquecida', 'mencao-esquecida-nota']);
});

test('NÃO dispara antes de 1 h', async () => {
  conv({ mensagens: [NOTA_COM(0)] });
  agora = new Date(BASE.getTime() + 59 * 60_000);
  const r = await rodar('ligado');
  assert.equal(r.zaps + r.notas + r.simuladas, 0);
  assert.equal(zaps.length + notas.length, 0);
  assert.equal(linhas.size, 0);
});

test('NÃO dispara quando a pessoa respondeu (mensagem ou nota) depois da menção; resposta de OUTRA pessoa não conta', async () => {
  conv({ id: 41, mensagens: [NOTA_COM(0), DELA(20)] });
  conv({ id: 42, mensagens: [NOTA_COM(0), DELA(20, true)] });
  conv({ id: 43, mensagens: [NOTA_COM(0), DELA(20, false, 99)] });
  agora = new Date(BASE.getTime() + 75 * 60_000);
  await rodar('ligado');
  assert.equal(zaps.length, 1, 'só a 43 (quem respondeu foi outra pessoa)');
  assert.deepEqual([...linhas.keys()].map((k) => k.split('|')[1]).sort(), ['43', '43']);
});

test('NÃO dispara com a conversa resolvida; nem com a conversa relida já respondida (a pessoa respondeu entre a listagem e o envio)', async () => {
  conv({ id: 44, status: 'resolved', mensagens: [NOTA_COM(0)] });
  agora = new Date(BASE.getTime() + 70 * 60_000);
  assert.equal((await rodar('ligado')).zaps, 0);
  const c = conv({ id: 45, mensagens: [NOTA_COM(0)] });
  const m = mundo('ligado');
  const ler = m.mensagens;
  let primeira = true;
  m.mensagens = async (...x: Parameters<typeof ler>) => {
    const r = [...(await ler(...x))];
    if (primeira) {
      primeira = false;
      c.mensagens.push(DELA(64)); // responde logo depois da 1ª leitura (a do cache); a releitura antes de agir pega a resposta
    }
    return r;
  };
  const res = await C.rodarCicloDaMencao({ armazem: armazem() as never, mundo: m as never, memoria });
  assert.equal(res.zaps, 0);
  assert.equal(zaps.length, 0);
  assert.equal(res.barrados['a pessoa já respondeu'], 1, 'barrada pela RELEITURA, não pela primeira leitura');
});

// ── seco ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('SECO: só anota «mandaria…» (regra ~seco), UMA vez, e não escreve em lugar nenhum; o ligado nasce limpo', async () => {
  conv({ mensagens: [NOTA_COM(0)] });
  agora = new Date(BASE.getTime() + 61 * 60_000);
  const r = await rodar('seco');
  assert.equal(r.simuladas, 1);
  assert.equal(zaps.length + notas.length, 0, 'nenhum WhatsApp, nenhuma nota');
  assert.deepEqual(regras(), ['mencao-esquecida~seco']);
  assert.match([...linhas.values()][0]!.texto, /^mandaria: WhatsApp para a pessoa/);
  await rodar('seco');
  assert.equal(linhas.size, 1, 'o ciclo seguinte não repete');
  // ligando: o seco não impede (as linhas do ligado são outras)
  const l = await rodar('ligado');
  assert.equal(l.zaps, 1);
  assert.equal(zaps.length, 1);
});

test('desligado não lê nada', async () => {
  conv({ mensagens: [NOTA_COM(0)] });
  agora = new Date(BASE.getTime() + 61 * 60_000);
  const r = await rodar('desligado');
  assert.equal(r.unidades, 0);
  assert.equal(lidasDeMensagens, 0);
});

// ── uma vez só ──────────────────────────────────────────────────────────────────────────────────────────────────────

test('UMA VEZ por menção: ciclo seguinte, reinício (memória nova) e a nota do próprio aviso (que também tem @menção) não repetem — sem laço', async () => {
  conv({ mensagens: [NOTA_COM(0)] });
  agora = new Date(BASE.getTime() + 61 * 60_000);
  await rodar('ligado');
  assert.equal(zaps.length, 1);
  agora = new Date(BASE.getTime() + 66 * 60_000);
  await rodar('ligado');
  memoria = C.novaMemoriaDaMencao(); // reinício do servidor: a linha do banco segura
  agora = new Date(BASE.getTime() + 120 * 60_000);
  await rodar('ligado');
  agora = new Date(BASE.getTime() + 200 * 60_000);
  await rodar('ligado');
  assert.equal(zaps.length, 1, 'um WhatsApp só');
  assert.equal(notas.length, 1, 'uma nota só — e a nota que o robô deixou NÃO abre outra menção 1 h depois');
});

test('duas menções distintas (duas notas) = dois avisos, um por menção', async () => {
  conv({ mensagens: [NOTA_COM(0), NOTA_COM(10)] });
  agora = new Date(BASE.getTime() + 80 * 60_000);
  const r = await rodar('ligado');
  assert.equal(r.zaps, 2);
});

// ── horário ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('HORÁRIO: menção às 19h30 NÃO avisa às 20h30 nem às 21h; avisa às 8h30 do dia seguinte (a hora conta só no expediente)', async () => {
  const noite = T.localParaUtc('2026-11-18T19:30', FUSO)!;
  const c = conv({ mensagens: [{ ...NOTA_COM(0), created_at: Math.floor(noite.getTime() / 1000) }] });
  for (const h of ['2026-11-18T20:30', '2026-11-18T21:30', '2026-11-19T08:20']) {
    agora = T.localParaUtc(h, FUSO)!;
    const r = await rodar('ligado');
    assert.equal(r.zaps, 0, h);
  }
  assert.equal(zaps.length, 0);
  agora = T.localParaUtc('2026-11-19T08:35', FUSO)!;
  void c;
  const r = await rodar('ligado');
  assert.equal(r.zaps, 1, '8h35: já passou 1 h útil (30 min de ontem + 35 min de hoje)');
});

test('HORÁRIO: fora de 8h–20h nada sai, mesmo com a menção vencida (ex.: 20h05 de uma menção das 18h)', async () => {
  const antes = T.localParaUtc('2026-11-18T18:00', FUSO)!;
  conv({ mensagens: [{ ...NOTA_COM(0), created_at: Math.floor(antes.getTime() / 1000) }] });
  agora = T.localParaUtc('2026-11-18T20:05', FUSO)!;
  const r = await rodar('ligado');
  assert.equal(r.zaps + r.notas, 0);
  assert.equal(zaps.length, 0);
});

test('menção velha demais (mais de 3 h úteis) não avisa', async () => {
  conv({ mensagens: [NOTA_COM(0)] });
  agora = new Date(BASE.getTime() + 4 * 60 * 60_000);
  const r = await rodar('ligado');
  assert.equal(r.zaps, 0);
});

// ── destino ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('SEM NÚMERO → o grupo da unidade (o nome da pessoa vem da menção); sem número e sem grupo → só a nota', async () => {
  numeros.clear();
  conv({ id: 50, mensagens: [NOTA_COM(0)] });
  agora = new Date(BASE.getTime() + 62 * 60_000);
  const r = await rodar('ligado', { grupo: '120363000000000000@g.us' });
  assert.equal(r.zaps, 1);
  assert.equal(zaps[0]!.numero, '120363000000000000@g.us');
  assert.match(zaps[0]!.texto, /Cleia, você foi marcada/);
  assert.equal(notas.length, 1);
  // sem grupo
  zaps = [];
  notas = [];
  linhas = new Map();
  convs = [];
  memoria = C.novaMemoriaDaMencao();
  conv({ id: 51, mensagens: [NOTA_COM(0)] });
  const s = await rodar('ligado');
  assert.equal(s.zaps, 0);
  assert.equal(zaps.length, 0);
  assert.equal(notas.length, 1, 'a nota sai mesmo sem WhatsApp');
});

test('WhatsApp RECUSADO: desfaz e tenta UMA vez no ciclo seguinte; a nota não repete; na 2ª recusa desiste', async () => {
  conv({ mensagens: [NOTA_COM(0)] });
  agora = new Date(BASE.getTime() + 61 * 60_000);
  zapResultado = 'recusado';
  await rodar('ligado');
  assert.equal(notas.length, 1);
  zapResultado = 'ok';
  agora = new Date(BASE.getTime() + 66 * 60_000);
  memoria.tratados.clear();
  await rodar('ligado');
  assert.equal(zaps.length, 1, 'a nova tentativa saiu');
  assert.equal(notas.length, 1, 'a nota não repetiu');
});

test('WhatsApp INCERTO (sem resposta): nunca repete', async () => {
  conv({ mensagens: [NOTA_COM(0)] });
  agora = new Date(BASE.getTime() + 61 * 60_000);
  zapResultado = 'incerto';
  await rodar('ligado');
  zapResultado = 'ok';
  agora = new Date(BASE.getTime() + 70 * 60_000);
  memoria = C.novaMemoriaDaMencao();
  await rodar('ligado');
  assert.equal(zaps.length, 0);
});

test('o teto de saídas por ciclo segura uma rajada', async () => {
  for (let i = 0; i < 12; i++) conv({ id: 100 + i, mensagens: [NOTA_COM(0)] });
  agora = new Date(BASE.getTime() + 61 * 60_000);
  const r = await rodar('ligado');
  assert.ok(r.saidas <= C.MAX_SAIDAS_POR_CICLO);
  assert.ok(r.noTeto > 0);
});

// ── correções da revisão ────────────────────────────────────────────────────────────────────────────────────────────

test('ehNotaDeAviso: só o formato INTEIRO da nota do aviso; uma nota humana com a mesma frase e uma menção real continua valendo', () => {
  const nossa = `🔔 [@Cleia](mention://user/${CLEIA}/Cleia) você foi marcada há 1 h e ${C.TRECHO_DA_NOTA}.`;
  assert.equal(C.ehNotaDeAviso(nossa), true);
  assert.equal(C.ehNotaDeAviso(`🔔 [@Ana](mention://user/9/Ana) você foi marcada há 1 h 30 min e ${C.TRECHO_DA_NOTA}.`), true);
  const humana = `o paciente ${C.TRECHO_DA_NOTA}, [@Cleia](mention://user/${CLEIA}/Cleia) confirma?`;
  assert.equal(C.ehNotaDeAviso(humana), false);
  const r = C.mencoesDasNotas([{ id: 5, message_type: 1, private: true, content: humana, created_at: em(0), sender: { id: 5, type: 'user' } }]);
  assert.equal(r.length, 1, 'a menção humana conta');
});

test('sem número e sem grupo: depois da nota a menção está resolvida e a conversa NÃO é relida a cada varredura', async () => {
  numeros.clear();
  conv({ mensagens: [NOTA_COM(0)] });
  agora = new Date(BASE.getTime() + 62 * 60_000);
  await rodar('ligado');
  assert.equal(notas.length, 1);
  let relidas = 0;
  const m = mundo('ligado');
  const conversa = m.conversa;
  m.conversa = async (...a: Parameters<typeof conversa>) => {
    relidas++;
    return conversa(...a);
  };
  agora = new Date(BASE.getTime() + 70 * 60_000);
  await C.rodarCicloDaMencao({ armazem: armazem() as never, mundo: m as never, memoria });
  assert.equal(relidas, 0);
});
