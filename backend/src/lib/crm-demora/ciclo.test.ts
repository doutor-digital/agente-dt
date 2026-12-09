/**
 * O ciclo da «demora a responder», com banco, Chatwoot e WhatsApp DE MENTIRA (em memória). O que se prova aqui:
 *  - SECO nunca escreve: nem no paciente, nem no CRM, nem no WhatsApp — só anota «mandaria…» (regra com ~seco), uma vez, e o ligado nasce limpo;
 *  - LIGADO: 5 min = mensagem de espera ao paciente; 10 min = WhatsApp a quem está com a conversa + nota com menção; 30 min = WhatsApp à gerente;
 *    cada um UMA vez por espera (o ciclo seguinte, outra cópia do servidor e a própria mensagem de espera no histórico não repetem);
 *  - o CUIDADO CENTRAL: depois da mensagem de espera a conta da equipe continua (os avisos de 10 e 30 min saem); resposta humana a zera;
 *  - a equipe que responde entre a listagem e o envio (a conversa é relida) segura tudo;
 *  - SAIR, Sofia atendendo, fora do horário, sem número (a gerente recebe) e o teto de saídas.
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
const { logger } = await import('../logger.js');
const M = await import('./marca.js');
const T = await import('../crm-tarefas/regras.js');
type Estado = import('../automacoes-estado.js').Estado;
type UnidadeDaDemora = import('./ciclo.js').UnidadeDaDemora;

const FUSO = 'America/Sao_Paulo';
/** terça 18/11/2026, 15:00 em São Paulo */
const BASE = T.localParaUtc('2026-11-18T15:00', FUSO)!;
const CTX = { conta: { url: 'https://crm.exemplo.test', conta: 1, token: 'tk-secreto-nao-sai' } } as never;

let agora = BASE;
const em = (minutosDepoisDaBase: number) => Math.floor((BASE.getTime() + minutosDepoisDaBase * 60_000) / 1000);
let mid = 0;

interface Conv {
  id: number;
  status: string;
  labels: string[];
  assignee: { id: number; name: string } | null;
  nome: string;
  mensagens: any[];
  etapa?: string;
}
let convs: Conv[] = [];

const P = (min: number, content = 'quero marcar uma consulta') => ({ id: ++mid, message_type: 0, private: false, content, created_at: em(min), sender: { type: 'contact', id: 55 } });
const HUMANO = (min: number) => ({ id: ++mid, message_type: 1, private: false, content: 'Oi!', created_at: em(min), sender: { id: 4, type: 'user', name: 'Cleia' } });
const ECO = (min: number) => ({ id: ++mid, message_type: 1, private: false, content: 'pelo celular', created_at: em(min), sender: null, content_attributes: { external_echo: true } });
const SOFIA = (min: number) => ({ id: ++mid, message_type: 1, private: false, content: 'Posso ajudar?', created_at: em(min), sender: { id: 1, type: 'agent_bot' } });

function conv(o: Partial<Conv> & { mensagens: any[] }): Conv {
  const c: Conv = { id: 40, status: 'open', labels: [], assignee: { id: 5, name: 'Maria Heloisa Sabino' }, nome: 'Maria Silva', ...o };
  convs.push(c);
  return c;
}
const raw = (c: Conv) => {
  const ultima = c.mensagens.filter((m) => m.message_type !== 2).at(-1);
  return {
    id: c.id,
    status: c.status,
    labels: c.labels,
    inbox_id: 3,
    custom_attributes: c.etapa ? { etapa: c.etapa } : {},
    meta: { sender: { id: 55, name: c.nome, phone_number: '+5594999990000' }, assignee: c.assignee },
    last_activity_at: Math.max(...c.mensagens.map((m) => Number(m.created_at))),
    last_non_activity_message: ultima ?? null,
  };
};

interface Saidas {
  espera: Array<{ conversa: number; texto: string }>;
  notas: Array<{ conversa: number; texto: string }>;
  zaps: Array<{ numero: string; texto: string }>;
}
let saidas: Saidas;
let sair: Date | null | 'erro' = null;
let zapFunciona = true;
/** como a Evolution responde quando `zapFunciona` é false: respondeu com erro (`recusado`) ou nem respondeu (`incerto`, estouro dos 15 s) */
let zapFalha: 'recusado' | 'incerto' = 'recusado';
/** desde quando a automação está ligada nesta caixa (o marcador do banco); por padrão, há muito: a fila de antes de ligar é outro teste */
let ligadoDesdeDoBanco: Date | null = null;
/** o marcador foi apagado (voltou para seco/desligou): o próximo «ligado» grava um NOVO, com a hora do ciclo — como o banco de verdade */
let marcadorApagado = false;
let esquecidos = 0;
let esquecerFalha = false;
let relidas = 0;

/** o usuário do Chatwoot por onde sai a mensagem de espera: o conector da conta 1 é o 2; o de outra conta pode ser qualquer id */
let conector = 2;
/** o que a conta diz ser o conector (null = não deu para saber) */
let conectorDaConta: number | null = null;
function mundo(modo: Estado, o: { iaLigada?: boolean; semRoboDoCrm?: boolean; gerente?: number | null; grupo?: string | null; aoRelerDepoisDaListagem?: () => void } = {}) {
  const u: UnidadeDaDemora = {
    slug: 'doutor-hernia-parauapebas',
    nome: 'Doutor Hérnia Parauapebas',
    fuso: FUSO,
    modo,
    iaLigada: o.iaLigada ?? false,
    conectorEhSofia: (o.iaLigada ?? false) && (o.semRoboDoCrm ?? false),
    ctx: CTX,
    caixas: [{ id: 3, oficial: true, gerente: o.gerente === undefined ? 4 : o.gerente }],
    grupo: o.grupo ?? null,
  };
  return {
    async unidades() {
      return [u];
    },
    // respeita o corte, como o Chatwoot: só conversa com atividade a partir de `desdeSeg` entra (o mock que ignorava o corte escondia o buraco da noite)
    async listar(_ctx: unknown, _caixa: number, desdeSeg: number) {
      return convs
        .filter((c) => c.status === 'open' || c.status === 'pending')
        .map(raw)
        .filter((r) => r.last_activity_at >= desdeSeg);
    },
    async conversa(_: unknown, id: number) {
      relidas++;
      o.aoRelerDepoisDaListagem?.();
      return raw(convs.find((c) => c.id === id)!);
    },
    async mensagens(_: unknown, id: number) {
      return convs.find((c) => c.id === id)!.mensagens.map((m) => ({ ...m }));
    },
    async conector() {
      return conectorDaConta;
    },
    async pediuSair() {
      if (sair === 'erro') throw new Error('Chatwoot fora do ar');
      return sair;
    },
    async mandarEspera(_u: unknown, _ctx: unknown, id: number, texto: string) {
      saidas.espera.push({ conversa: id, texto });
      // o Chatwoot grava a mensagem na conversa: o ciclo seguinte a enxerga (e tem de ignorá-la)
      convs.find((c) => c.id === id)!.mensagens.push({ id: ++mid, message_type: 1, private: false, content: texto, created_at: Math.floor(agora.getTime() / 1000), sender: { id: conector, type: 'user' } });
      return { id: mid };
    },
    async nota(_: unknown, id: number, texto: string) {
      saidas.notas.push({ conversa: id, texto });
    },
    async zap(numero: string, texto: string) {
      saidas.zaps.push({ numero, texto });
      return zapFunciona ? ('ok' as const) : zapFalha;
    },
    agora: () => agora,
    pausa: async () => undefined,
    env: {},
  };
}

interface Linha {
  caixa: number;
  conversationId: number;
  regra: string;
  chave: string;
  modo: string;
  texto: string;
}
let banco: Linha[] = [];
let zaps: Record<number, { telefone: string; nome: string }> = {};
function armazem() {
  return {
    async registrar(l: Linha) {
      if (banco.some((x) => x.caixa === l.caixa && x.conversationId === l.conversationId && x.regra === l.regra && x.chave === l.chave)) return false;
      banco.push(l);
      return true;
    },
    async desfazer(l: { caixa: number; conversationId: number; regra: string; chave: string }) {
      banco = banco.filter((x) => !(x.caixa === l.caixa && x.conversationId === l.conversationId && x.regra === l.regra && x.chave === l.chave));
    },
    async numeroDoAgente(_conta: number, agenteId: number) {
      return zaps[agenteId] ?? null;
    },
    async ligadoDesde(_caixa: number, agoraDoCiclo: Date) {
      if (marcadorApagado) {
        marcadorApagado = false;
        ligadoDesdeDoBanco = new Date(agoraDoCiclo.getTime());
      }
      return (ligadoDesdeDoBanco ??= new Date(agoraDoCiclo.getTime() - 24 * 3600_000));
    },
    async esquecerLigado(_caixa: number) {
      if (esquecerFalha) throw new Error('banco fora');
      esquecidos++;
      ligadoDesdeDoBanco = null;
      marcadorApagado = true;
    },
  };
}

let memoria = C.novaMemoriaDaDemora();
const ciclo = (modo: Estado, o: Parameters<typeof mundo>[1] = {}, mem = memoria) => C.rodarCicloDaDemora({ armazem: armazem(), mundo: mundo(modo, o), memoria: mem });
const regras = () => banco.map((l) => l.regra).sort();
const nada = () => assert.deepEqual(saidas, { espera: [], notas: [], zaps: [] }, 'nada podia ter saído');

beforeEach(() => {
  agora = BASE;
  convs = [];
  banco = [];
  zaps = { 4: { telefone: '5594999990001', nome: 'Cleia Rodrigues' }, 5: { telefone: '5594999990002', nome: 'Maria Heloisa Sabino' } };
  saidas = { espera: [], notas: [], zaps: [] };
  sair = null;
  zapFunciona = true;
  zapFalha = 'recusado';
  ligadoDesdeDoBanco = null;
  marcadorApagado = false;
  esquecidos = 0;
  esquecerFalha = false;
  relidas = 0;
  memoria = C.novaMemoriaDaDemora();
  conector = 2;
  conectorDaConta = null;
});

const avanca = (minutos: number) => void (agora = new Date(agora.getTime() + minutos * 60_000));

// ── SECO ─────────────────────────────────────────────────────────────────────────────────────────

test('SECO: decide tudo e só anota «mandaria…» (regra ~seco), uma vez — nada vai ao paciente, ao CRM nem ao WhatsApp', async () => {
  conv({ mensagens: [P(-6)] });
  let r = await ciclo('seco');
  assert.equal(r.simulados.espera, 1);
  assert.deepEqual(regras(), ['demora-espera~seco']);
  assert.match(banco[0]!.texto, /mandaria ao paciente.*Oi, Maria! Recebemos sua mensagem/);
  avanca(5); // 11 min
  r = await ciclo('seco');
  assert.equal(r.simulados['aviso-10'], 1);
  avanca(20); // 31 min
  r = await ciclo('seco');
  assert.equal(r.simulados['aviso-30'], 1);
  assert.deepEqual(regras(), ['demora-aviso-10~seco', 'demora-aviso-30~seco', 'demora-espera~seco']);
  // repetir o ciclo (e reiniciar o servidor: memória nova) não repete nada
  await ciclo('seco');
  await ciclo('seco', {}, C.novaMemoriaDaDemora());
  assert.equal(banco.length, 3);
  nada();
});

test('seco → ligado: age SÓ nas esperas abertas DEPOIS de ligar — a fila antiga que o seco já anotou não vira rajada de WhatsApp', async () => {
  const velha = conv({ id: 41, mensagens: [P(-45)] }); // esperando há 45 min quando se liga (o seco já anotou 5, 10 e 30 min)
  await ciclo('seco');
  assert.equal(banco.every((l) => l.regra.endsWith('~seco')), true);
  ligadoDesdeDoBanco = new Date(agora.getTime()); // liga agora
  const r = await ciclo('ligado');
  nada();
  assert.equal(r.barrados['espera aberta antes de ligar (fila antiga)'], 1);
  // uma espera NOVA (aberta depois de ligar) recebe tudo, no tempo dela; a velha continua quieta
  avanca(1);
  velha.mensagens.push(HUMANO(avancado(-0.5)), P(avancado(-0.25)));
  const nova = conv({ id: 42, mensagens: [P(avancado(0))] });
  avanca(11);
  await ciclo('ligado');
  assert.deepEqual(saidas.espera.map((e) => e.conversa).sort(), [41, 42], 'a conversa 41 voltou a escrever DEPOIS de ligar: é espera nova');
  assert.equal(saidas.zaps.length, 2);
  assert.ok(nova.id === 42 && regras().includes('demora-aviso-10'));
});

test('ligado → seco → religado: o marcador VELHO é apagado ao sair do ligado — a espera aberta no intervalo do seco não vira rajada ao religar', async () => {
  ligadoDesdeDoBanco = new Date(agora.getTime() - 60 * 60_000); // ligado há 1 h
  await ciclo('ligado');
  nada();
  avanca(1);
  await ciclo('seco'); // voltou para seco
  assert.equal(esquecidos, 1, 'sair do ligado apaga o marcador');
  conv({ id: 51, mensagens: [P(avancado(0))] }); // paciente escreve DURANTE o seco
  avanca(45);
  await ciclo('seco');
  await ciclo('seco');
  assert.equal(esquecidos, 1, 'no seco apaga uma vez só por processo, não a cada minuto');
  assert.ok(regras().includes('demora-aviso-30~seco'));
  const r = await ciclo('ligado'); // religa: o marcador novo é AGORA
  nada();
  assert.equal(r.barrados['espera aberta antes de ligar (fila antiga)'], 1);
  assert.equal(ligadoDesdeDoBanco?.getTime(), agora.getTime());
});

test('desligar também apaga o marcador (sem ler nada); falha ao apagar só avisa e tenta no ciclo seguinte', async () => {
  conv({ mensagens: [P(-12)] });
  esquecerFalha = true;
  let r = await ciclo('desligado');
  assert.equal(r.falhas, 1);
  assert.equal(r.unidades, 0);
  esquecerFalha = false;
  r = await ciclo('desligado');
  assert.equal(esquecidos, 1);
  assert.equal(r.falhas, 0);
  assert.equal(banco.length, 0);
  nada();
});

test('ligado sem poder ler desde quando está ligado: não age (melhor um ciclo a menos que a fila antiga inteira)', async () => {
  conv({ mensagens: [P(-45)] });
  const m = armazem();
  m.ligadoDesde = async () => Promise.reject(new Error('banco fora'));
  const r = await C.rodarCicloDaDemora({ armazem: m, mundo: mundo('ligado'), memoria });
  nada();
  assert.equal(r.falhas, 1);
});

test('SECO e o portão do «ligado»: unidade desligada não lê nem anota nada', async () => {
  conv({ mensagens: [P(-12)] });
  const r = await ciclo('desligado');
  assert.equal(r.unidades, 0);
  assert.equal(banco.length, 0);
  nada();
});

// ── LIGADO: os três passos ───────────────────────────────────────────────────────────────────────

test('LIGADO: aos 5 min vai a mensagem de espera ao paciente, uma vez; antes disso, nada', async () => {
  conv({ mensagens: [P(-4)] });
  await ciclo('ligado');
  nada();
  avanca(1.5); // 5,5 min
  await ciclo('ligado');
  assert.deepEqual(saidas.espera, [{ conversa: 40, texto: 'Oi, Maria! Recebemos sua mensagem 😊 Já já alguém da equipe te responde.' }]);
  assert.equal(saidas.zaps.length, 0, 'ainda não são 10 min');
  await ciclo('ligado');
  await ciclo('ligado', {}, C.novaMemoriaDaDemora());
  assert.equal(saidas.espera.length, 1, 'uma vez só');
});

test('CUIDADO CENTRAL: a mensagem de espera zera o aguardando do Chatwoot, mas a conta da equipe segue — 10 e 30 min saem depois dela', async () => {
  conv({ mensagens: [P(-6)] });
  await ciclo('ligado');
  assert.equal(saidas.espera.length, 1);
  avanca(5); // 11 min — a mensagem de espera já está no histórico da conversa
  await ciclo('ligado');
  assert.equal(saidas.zaps.length, 1, 'o aviso de 10 min saiu mesmo com a nossa mensagem de espera no histórico');
  assert.deepEqual(saidas.zaps[0]!.numero, '5594999990002', 'quem está com a conversa (Maria Heloisa)');
  assert.match(saidas.zaps[0]!.texto, /⏰ Maria Silva está esperando resposta há 11 min/);
  assert.match(saidas.zaps[0]!.texto, /https:\/\/crm\.exemplo\.test\/app\/accounts\/1\/conversations\/40/);
  assert.equal(saidas.notas.length, 1);
  assert.match(saidas.notas[0]!.texto, /^🔔 \[@Maria\]\(mention:\/\/user\/5\/Maria\) ⏰ Maria Silva está esperando resposta há 11 min/);
  avanca(20); // 31 min
  await ciclo('ligado');
  assert.equal(saidas.zaps.length, 2);
  assert.equal(saidas.zaps[1]!.numero, '5594999990001', 'o de 30 min vai para a gerente (Cleia)');
  assert.match(saidas.zaps[1]!.texto, /há 31 min — com Maria/);
  assert.equal(saidas.espera.length, 1, 'e a mensagem ao paciente continua uma só');
  // nada se repete
  for (let i = 0; i < 3; i++) await ciclo('ligado');
  assert.deepEqual([saidas.espera.length, saidas.zaps.length, saidas.notas.length], [1, 2, 1]);
});

test('CUIDADO CENTRAL (conta de clínica): se o conector não é o usuário 2, só a MARCA da mensagem de espera impede de tomá-la por resposta da equipe', async () => {
  conector = 31;
  conv({ mensagens: [P(-6)] });
  await ciclo('ligado');
  assert.equal(saidas.espera.length, 1);
  avanca(5);
  await ciclo('ligado');
  assert.equal(saidas.zaps.length, 1, 'o aviso de 10 min sai: a mensagem de espera do usuário 31 não zerou a espera da equipe');
  avanca(20);
  await ciclo('ligado');
  assert.equal(saidas.zaps.length, 2);
});

test('a equipe responde (usuário do CRM ou celular): a espera acaba; se o paciente voltar, é outra espera com avisos novos', async () => {
  const c = conv({ mensagens: [P(-12)] });
  c.mensagens.push(ECO(-11)); // respondeu pelo celular
  await ciclo('ligado');
  nada();
  c.mensagens.push(P(-2));
  avanca(10); // o paciente escreveu há 12 min
  await ciclo('ligado');
  assert.equal(saidas.zaps.length, 1, 'aviso de 10 min da NOVA espera');
  assert.equal(saidas.espera.length, 1, 'mensagem de espera ao paciente');
  c.mensagens.push(HUMANO(avancado(-0.5)));
  c.mensagens.push(P(avancado(-0.25)));
  avanca(13);
  await ciclo('ligado');
  assert.equal(saidas.zaps.length, 2, 'terceira espera: outro aviso de 10 min');
  assert.equal(saidas.espera.length, 1, 'mas a mensagem de espera é 1× por conversa por dia');
  assert.equal(regras().filter((r) => r === 'demora-aviso-10').length, 2);
});
/** minutos desde a base até agora + `d` (para escrever mensagens «a partir de agora» no teste) */
const avancado = (d: number) => (agora.getTime() - BASE.getTime()) / 60_000 + d;

test('a equipe responde ENTRE a listagem e o envio: a conversa é relida e nada sai', async () => {
  const c = conv({ mensagens: [P(-12)] });
  await ciclo('ligado', { aoRelerDepoisDaListagem: () => c.mensagens.push(HUMANO(avancado(-0.5))) });
  assert.ok(relidas >= 1, 'releu antes de agir');
  nada();
  assert.equal(banco.length, 0, 'e não registrou nada');
});

test('duas cópias do servidor ao mesmo tempo: sai uma vez só', async () => {
  conv({ mensagens: [P(-12)] });
  await Promise.all([ciclo('ligado', {}, C.novaMemoriaDaDemora()), ciclo('ligado', {}, C.novaMemoriaDaDemora())]);
  assert.equal(saidas.espera.length, 1);
  assert.equal(saidas.zaps.length, 1);
  assert.equal(saidas.notas.length, 1);
});

// ── destinos ─────────────────────────────────────────────────────────────────────────────────────

test('sem responsável, ou responsável sem WhatsApp: o aviso de 10 min vai para a gerente (e a nota menciona a gerente)', async () => {
  conv({ id: 41, assignee: null, mensagens: [P(-12)] });
  conv({ id: 42, assignee: { id: 6, name: 'Lorena Pereira' }, mensagens: [P(-12)] }); // Lorena não tem número
  conv({ id: 43, assignee: { id: 2, name: 'Sofia' }, mensagens: [P(-12)] }); // o conector não é «quem atende»
  await ciclo('ligado');
  assert.deepEqual(saidas.zaps.map((z) => z.numero), ['5594999990001', '5594999990001', '5594999990001']);
  const menc = saidas.notas.map((n) => n.texto.match(/mention:\/\/user\/(\d+)/)?.[1]);
  assert.deepEqual(menc, ['4', '6', '4'], 'a menção vai para quem está com a conversa (Lorena), senão a gerente');
});

test('nem o responsável nem a gerente têm WhatsApp: só a nota com menção; o aviso de 30 min espera o número (não registra)', async () => {
  zaps = {};
  conv({ mensagens: [P(-32)] });
  await ciclo('ligado');
  assert.equal(saidas.zaps.length, 0);
  assert.equal(saidas.notas.length, 1);
  assert.ok(!regras().includes('demora-aviso-30'), 'sem número não registra: quando o cadastro sair, ainda dentro do prazo, o aviso sai');
  zaps = { 4: { telefone: '5594999990001', nome: 'Cleia' } };
  avanca(6);
  await ciclo('ligado');
  assert.deepEqual(saidas.zaps.map((z) => z.numero), ['5594999990001'], 'agora a gerente tem número');
});

test('10 e 30 min vencidos juntos para o MESMO número: um WhatsApp só (o de 30 min)', async () => {
  conv({ assignee: { id: 4, name: 'Cleia Rodrigues' }, mensagens: [P(-32)] });
  await ciclo('ligado');
  assert.equal(saidas.zaps.length, 1);
  assert.match(saidas.zaps[0]!.texto, /há 32 min — com Cleia/);
  assert.equal(saidas.notas.length, 1, 'a nota com menção sai do mesmo jeito');
  assert.deepEqual(regras().filter((r) => r.startsWith('demora-aviso')), ['demora-aviso-10', 'demora-aviso-10-nota', 'demora-aviso-30']);
});

test('o WhatsApp que falha não vira «feito»: o ciclo seguinte tenta de novo; nota que saiu não se repete', async () => {
  conv({ mensagens: [P(-30)] });
  zapFunciona = false;
  zaps = { 5: { telefone: '5594999990002', nome: 'Maria' } };
  let r = await ciclo('ligado');
  assert.equal(r.falhas >= 1, true);
  zapFunciona = true;
  await ciclo('ligado');
  assert.equal(saidas.zaps.length, 1, 'não insiste no mesmo minuto');
  avanca(6);
  r = await ciclo('ligado');
  assert.equal(saidas.zaps.filter((z) => z.numero === '5594999990002').length, 2, 'tentou de novo daqui a pouco e agora foi');
  assert.equal(r.feitos['aviso-10'], 1);
});

// ── as travas ────────────────────────────────────────────────────────────────────────────────────

test('o paciente que pediu SAIR não recebe a mensagem de espera (a equipe ainda é avisada); não deu para conferir SAIR = não manda', async () => {
  conv({ mensagens: [P(-12)] });
  sair = new Date();
  await ciclo('ligado');
  assert.equal(saidas.espera.length, 0);
  assert.equal(saidas.zaps.length, 1);
  sair = 'erro';
  conv({ id: 41, mensagens: [P(-12)] });
  const r = await ciclo('ligado');
  assert.equal(saidas.espera.length, 0);
  assert.ok(Object.keys(r.barrados).some((k) => k.includes('SAIR')));
  assert.equal(banco.filter((l) => l.regra === 'demora-espera').length, 0, 'e não registrou: tenta no próximo ciclo');
});

test('com a Sofia atendendo: nada sai até ela travar; depois só o aviso à equipe', async () => {
  conv({ labels: ['sofia-atendendo'], mensagens: [P(-12)] });
  await ciclo('ligado');
  nada();
  avanca(5); // 17 min: a Sofia travou
  await ciclo('ligado');
  assert.equal(saidas.espera.length, 0, 'nunca a mensagem ao paciente por cima da Sofia');
  assert.equal(saidas.zaps.length, 1);
});

test('a Sofia passou a conversa há 9 min depois de 30 min de papo: a espera é de 9 min (só a mensagem de espera), não de 39', async () => {
  const passou = { id: ++mid, message_type: 1, private: true, content: '🙋 A Sofia passou esta conversa para você: pediu humano', created_at: em(-9), sender: { id: 2, type: 'user' } };
  conv({ labels: ['esperando-humano'], mensagens: [P(-40), SOFIA(-39), P(-12), SOFIA(-11), passou] });
  await ciclo('ligado');
  assert.equal(saidas.espera.length, 1);
  assert.equal(saidas.zaps.length, 0, 'ainda não são 10 min desde a passagem');
  assert.equal(saidas.notas.length, 0);
});

test('conversa que não é de paciente: contato interno, grupo, resolvida, caixa fora do horário — nada sai', async () => {
  conv({ id: 41, labels: ['interno'], mensagens: [P(-35)] });
  conv({ id: 42, labels: ['historico'], mensagens: [P(-35)] });
  conv({ id: 43, status: 'resolved', mensagens: [P(-35)] });
  await ciclo('ligado');
  nada();
  // 21h: fora do horário
  convs = [];
  conv({ id: 44, mensagens: [P(-12)] });
  agora = T.localParaUtc('2026-11-18T21:00', FUSO)!;
  convs[0]!.mensagens = [{ ...P(0), created_at: Math.floor(agora.getTime() / 1000) - 12 * 60 }];
  await ciclo('ligado');
  nada();
});

test('passo atrasado demais (servidor parado) não sai', async () => {
  conv({ mensagens: [P(-300)] });
  await ciclo('ligado');
  nada();
});

test('o teto de saídas por ciclo: o excesso espera o ciclo seguinte (nada se perde, nada vaza)', async () => {
  for (let i = 0; i < 20; i++) conv({ id: 100 + i, mensagens: [P(-12)] });
  const r = await ciclo('ligado');
  assert.ok(r.saidas <= C.MAX_SAIDAS_POR_CICLO, `saídas ${r.saidas}`);
  assert.ok(r.noTeto > 0);
  const antes = saidas.espera.length;
  await ciclo('ligado');
  assert.ok(saidas.espera.length > antes, 'o ciclo seguinte continua de onde parou');
  for (let i = 0; i < 6; i++) await ciclo('ligado');
  assert.equal(saidas.espera.length, 20);
  assert.equal(new Set(saidas.espera.map((e) => e.conversa)).size, 20, 'cada conversa recebeu uma vez');
});

test('a mensagem de espera já no histórico de hoje (o banco perdeu a linha) não é mandada de novo', async () => {
  const c = conv({ mensagens: [P(-12)] });
  c.mensagens.push({ id: ++mid, message_type: 1, private: false, content: M.textoDaEspera('Maria'), created_at: em(-6), sender: { id: 2, type: 'user' } });
  const r = await ciclo('ligado');
  assert.equal(saidas.espera.length, 0);
  assert.equal(r.barrados['espera: já mandou hoje'], 1);
});

test('uma falha de leitura numa conversa não derruba as outras', async () => {
  conv({ id: 41, mensagens: [P(-12)] });
  conv({ id: 42, mensagens: [P(-12)] });
  const m = mundo('ligado');
  const original = m.mensagens;
  m.mensagens = async (ctx: unknown, id: number) => {
    if (id === 41) throw new Error('Chatwoot 500');
    return original(ctx, id);
  };
  const r = await C.rodarCicloDaDemora({ armazem: armazem(), mundo: m, memoria });
  assert.equal(r.falhas, 1);
  assert.equal(saidas.espera.filter((e) => e.conversa === 42).length, 1);
});

test('falha PERSISTENTE do WhatsApp (instância caída) não gasta o teto do ciclo a cada minuto: as outras conversas seguem', async () => {
  zapFunciona = false;
  for (let i = 0; i < 15; i++) conv({ id: 200 + i, mensagens: [P(-12)] });
  for (let i = 0; i < 8; i++) await ciclo('ligado');
  assert.equal(saidas.espera.length, 15, 'todas as conversas receberam a mensagem de espera');
  assert.equal(saidas.zaps.length, 15, 'e cada WhatsApp foi tentado UMA vez nesses minutos (não 1 por ciclo)');
  avanca(6);
  await ciclo('ligado');
  assert.ok(saidas.zaps.length > 15, 'passada a espera entre tentativas, tenta de novo');
});

test('a conversa mais parada da NOITE é avisada quando o horário de atender abre (os prazos contam só as horas de atender)', async () => {
  agora = T.localParaUtc('2026-11-19T08:07', FUSO)!;
  const c = conv({ mensagens: [] });
  c.mensagens.push({ id: ++mid, message_type: 0, private: false, content: 'preciso de ajuda com minha coluna', created_at: Math.floor(T.localParaUtc('2026-11-18T20:10', FUSO)!.getTime() / 1000), sender: { type: 'contact', id: 55 } });
  await ciclo('ligado');
  assert.equal(saidas.espera.length, 1, 'às 8h07, 7 min úteis de espera');
  assert.equal(saidas.zaps.length, 0);
  avanca(5); // 8h12
  await ciclo('ligado');
  assert.equal(saidas.zaps.length, 1);
  assert.match(saidas.zaps[0]!.texto, /esperando resposta há 12 h 2 min/, 'o texto diz o tempo corrido de verdade');
});

test('conta de clínica: a régua falando pelo conector (usuário 31) NÃO é a equipe respondendo — mas só se a conta disser quem é o conector', async () => {
  const doConector = (min: number) => ({ id: ++mid, message_type: 1, private: false, content: 'Lembrete: sua consulta é amanhã', created_at: em(min), sender: { id: 31, type: 'user' } });
  conv({ id: 300, mensagens: [P(-12), doConector(-8)] });
  await ciclo('ligado'); // a conta não diz quem é o conector: o 31 conta como gente
  nada();
  memoria = C.novaMemoriaDaDemora();
  conectorDaConta = 31;
  await ciclo('ligado');
  assert.equal(saidas.espera.length, 1);
  assert.equal(saidas.zaps.length, 1);
});

// ── a revisão do sênior ──
/** os WhatsApp do aviso de 10 min (para quem está com a conversa, a Maria); os de 30 min vão para a gerente */
const doAviso10 = () => saidas.zaps.filter((z) => z.numero === '5594999990002');

test('a leitura da caixa vai até 200 min ÚTEIS atrás, não corridos: às 8h05 a conversa das 20h10 de ontem está na lista (e a de ontem à tarde, não)', async () => {
  agora = T.localParaUtc('2026-11-19T08:05', FUSO)!;
  let corte = 0;
  const m = mundo('ligado');
  const listarOriginal = m.listar;
  m.listar = async (c: unknown, cx: number, desdeSeg: number) => ((corte = desdeSeg), listarOriginal(c, cx, desdeSeg));
  const msg = (local: string) => ({ id: ++mid, message_type: 0, private: false, content: 'preciso de ajuda', created_at: Math.floor(T.localParaUtc(local, FUSO)!.getTime() / 1000), sender: { type: 'contact', id: 55 } });
  conv({ id: 50, mensagens: [msg('2026-11-18T20:10')] });
  conv({ id: 51, mensagens: [msg('2026-11-18T14:00')] }); // tarde de ontem: passou de 3 h úteis
  await C.rodarCicloDaDemora({ armazem: armazem(), mundo: m, memoria });
  assert.equal(new Date(corte * 1000).toISOString(), T.localParaUtc('2026-11-18T16:45', FUSO)!.toISOString(), '200 min úteis antes das 8h05 = 16h45 de ontem');
  assert.deepEqual(saidas.espera.map((e) => e.conversa), [50]);
});

test('Sofia LIGADA sem o robô do CRM fala pelo conector: a fala dela conta como resposta e a mensagem de espera NÃO sai por cima da conversa', async () => {
  const falaDela = (min: number) => ({ id: ++mid, message_type: 1, private: false, content: 'Posso te ajudar com o valor?', created_at: em(min), sender: { id: 2, type: 'user' } });
  // (a) conversando agora: ela respondeu há 2 min — o paciente respondeu a ela há 1 min (espera de 1 min)
  conv({ id: 60, mensagens: [P(-30), falaDela(-29), P(-6), falaDela(-5)] });
  await ciclo('ligado', { iaLigada: true, semRoboDoCrm: true });
  nada();
  // (b) sem a Sofia no meio o mesmo desenho de mensagens esperaria: só que aqui a fala do conector é DELA
  convs = [];
  conv({ id: 61, mensagens: [P(-12)] });
  const r = await ciclo('ligado', { iaLigada: true, semRoboDoCrm: true });
  assert.equal(saidas.espera.length, 0, 'sem saber se ela está conversando, a mensagem «alguém te responde» não sai');
  assert.ok(r.barrados['espera: a Sofia fala pelo mesmo usuário (sem o robô do CRM): não dá para saber se está conversando'] >= 1);
  assert.equal(saidas.zaps.length, 1, 'mas a equipe é avisada aos 10 min');
  // com o robô do CRM (agent_bot) a mensagem de espera sai normalmente
  convs = [];
  saidas = { espera: [], notas: [], zaps: [] };
  banco = [];
  memoria = C.novaMemoriaDaDemora();
  conv({ id: 62, mensagens: [P(-12)] });
  await ciclo('ligado', { iaLigada: true, semRoboDoCrm: false });
  assert.equal(saidas.espera.length, 1);
});

test('IA desligada: a fala do conector é régua/tarefa (robô), não conta como resposta', async () => {
  conv({ id: 63, mensagens: [P(-12), { id: ++mid, message_type: 1, private: false, content: 'Lembrete: sua consulta é amanhã', created_at: em(-10), sender: { id: 2, type: 'user' } }] });
  await ciclo('ligado', { iaLigada: false });
  assert.equal(saidas.espera.length, 1);
});

test('dono sem WhatsApp e gerente sem número: nada a mandar → não relê a conversa a cada minuto (adia), e o aviso sai quando o número aparece', async () => {
  zaps = {};
  conv({ mensagens: [P(-12)] });
  await ciclo('ligado');
  assert.equal(saidas.notas.length, 1, 'a nota com menção sai');
  const antes = relidas;
  for (let i = 0; i < 4; i++) await ciclo('ligado');
  assert.equal(relidas, antes, 'nenhuma releitura nos minutos seguintes');
  zaps = { 5: { telefone: '5594999990002', nome: 'Maria' } };
  avanca(6);
  await ciclo('ligado');
  assert.deepEqual(saidas.zaps.map((z) => z.numero), ['5594999990002']);
  assert.equal(saidas.notas.length, 1, 'a nota não repete');
});

test('WhatsApp SEM RESPOSTA (estouro dos 15 s) pode ter saído: a linha fica e NUNCA repete', async () => {
  conv({ mensagens: [P(-12)] });
  zapFunciona = false;
  zapFalha = 'incerto';
  const r = await ciclo('ligado');
  assert.equal(r.incertos, 1);
  assert.equal(doAviso10().length, 1);
  zapFunciona = true;
  for (let i = 0; i < 3; i++) {
    avanca(6);
    await ciclo('ligado');
  }
  assert.equal(doAviso10().length, 1, 'nem passados 18 min: repetir seria mandar em dobro para a equipe');
  assert.ok(regras().includes('demora-aviso-10'), 'a linha continua no banco');
});

test('WhatsApp RECUSADO (a Evolution respondeu com erro): desfaz e tenta UMA vez mais; a segunda recusa fecha a conta', async () => {
  conv({ mensagens: [P(-12)] });
  zapFunciona = false;
  zapFalha = 'recusado';
  await ciclo('ligado');
  assert.equal(doAviso10().length, 1);
  assert.ok(!regras().includes('demora-aviso-10'), 'desfeita: pode tentar de novo');
  memoria = C.novaMemoriaDaDemora(); // o servidor reiniciou: o limite de tentativas mora no BANCO, não na memória
  avanca(6);
  await ciclo('ligado');
  assert.equal(doAviso10().length, 2, 'a 2ª tentativa');
  for (let i = 0; i < 3; i++) {
    memoria = C.novaMemoriaDaDemora();
    avanca(6);
    await ciclo('ligado');
  }
  assert.equal(doAviso10().length, 2, 'e para: no máximo 1 nova tentativa');
});

test('a gerente é consultada UMA vez por conversa por ciclo (10 e 30 min vencidos juntos, dono sem número)', async () => {
  zaps = { 4: { telefone: '5594999990001', nome: 'Cleia' } };
  conv({ mensagens: [P(-32)] });
  let consultas = 0;
  const a = armazem();
  const original = a.numeroDoAgente;
  a.numeroDoAgente = async (conta: number, id: number) => (id === 4 ? (consultas++, original(conta, id)) : original(conta, id));
  await C.rodarCicloDaDemora({ armazem: a, mundo: mundo('ligado'), memoria });
  assert.equal(consultas, 1);
});

// ── AVISO NO GRUPO (CRM_DEMORA_GRUPOS) ───────────────────────────────────────────────────────────

const GRUPO = 'grupo-de-teste@g.us';

test('GRUPO: os avisos de 10 e 30 min vão para o grupo (não para a atendente nem para a gerente), só com o primeiro nome do paciente; a nota com menção continua', async () => {
  conv({ mensagens: [P(-12)], nome: 'Maria Silva Santos' });
  await ciclo('ligado', { grupo: GRUPO });
  assert.deepEqual(saidas.zaps, [{ numero: GRUPO, texto: 'Doutor Digital · Doutor Hérnia Parauapebas\n⏰ Maria está esperando resposta há 12 min\nhttps://crm.exemplo.test/app/accounts/1/conversations/40' }]);
  assert.equal(saidas.notas.length, 1);
  assert.match(saidas.notas[0]!.texto, /mention:\/\/user\/5\/Maria/, 'a menção a quem está com a conversa segue no CRM');
  avanca(20); // 32 min
  await ciclo('ligado', { grupo: GRUPO });
  assert.equal(saidas.zaps.length, 2);
  assert.equal(saidas.zaps[1]!.numero, GRUPO, 'o de 30 min vai para o MESMO grupo');
  assert.match(saidas.zaps[1]!.texto, /⏰ Maria está esperando resposta há 32 min — com Maria\n/);
  for (const z of saidas.zaps) assert.doesNotMatch(z.texto, /Silva|Santos|\d{8,}/, 'nada de sobrenome nem telefone no grupo');
  // nada se repete
  for (let i = 0; i < 3; i++) await ciclo('ligado', { grupo: GRUPO });
  assert.deepEqual([saidas.zaps.length, saidas.notas.length], [2, 1]);
});

test('GRUPO: não depende do cadastro de WhatsApp de ninguém (crm_tarefa_zap vazio) e dono sem número também avisa o grupo', async () => {
  zaps = {};
  conv({ mensagens: [P(-12)] });
  await ciclo('ligado', { grupo: GRUPO });
  assert.deepEqual(saidas.zaps.map((z) => z.numero), [GRUPO]);
});

test('GRUPO: contato sem nome (só o telefone) vira «Um paciente» — o telefone nunca vai ao grupo; sem grupo o aviso é o de sempre', async () => {
  conv({ id: 41, nome: '+5594999990000', mensagens: [P(-12)] });
  conv({ id: 42, nome: '', mensagens: [P(-12)] });
  await ciclo('ligado', { grupo: GRUPO });
  assert.equal(saidas.zaps.length, 2);
  for (const z of saidas.zaps) {
    assert.match(z.texto, /⏰ Um paciente está esperando resposta há 12 min/);
    assert.doesNotMatch(z.texto, /\d{8,}/);
  }
  saidas = { espera: [], notas: [], zaps: [] };
  banco = [];
  memoria = C.novaMemoriaDaDemora();
  await ciclo('ligado'); // sem grupo: caminho de sempre (WhatsApp da atendente, nome como o CRM tem)
  assert.deepEqual(saidas.zaps.map((z) => z.numero), ['5594999990002', '5594999990002']);
});

test('GRUPO: 10 e 30 min vencidos juntos mandam UM aviso só ao grupo (o de 30 min)', async () => {
  conv({ mensagens: [P(-32)] });
  await ciclo('ligado', { grupo: GRUPO });
  assert.equal(saidas.zaps.length, 1);
  assert.match(saidas.zaps[0]!.texto, /há 32 min — com Maria/);
  assert.deepEqual(regras().filter((r) => r.startsWith('demora-aviso')), ['demora-aviso-10', 'demora-aviso-10-nota', 'demora-aviso-30']);
});

test('GRUPO em SECO: só anota «mandaria ao grupo» — nada sai, nem para o grupo', async () => {
  conv({ mensagens: [P(-12)] });
  await ciclo('seco', { grupo: GRUPO });
  avanca(20);
  await ciclo('seco', { grupo: GRUPO });
  nada();
  assert.deepEqual(regras(), ['demora-aviso-10~seco', 'demora-aviso-30~seco', 'demora-espera~seco']);
  assert.match(banco.find((l) => l.regra === 'demora-aviso-10~seco')!.texto, /WhatsApp para o grupo/);
  assert.match(banco.find((l) => l.regra === 'demora-aviso-30~seco')!.texto, /mandaria ao grupo/);
});

test('GRUPO: recusa da Evolution tenta mais uma vez e o grupo não recebe em dobro quando o envio saiu', async () => {
  conv({ mensagens: [P(-12)] });
  zapFunciona = false;
  await ciclo('ligado', { grupo: GRUPO });
  zapFunciona = true;
  avanca(6);
  await ciclo('ligado', { grupo: GRUPO });
  assert.equal(saidas.zaps.filter((z) => z.numero === GRUPO).length, 2, 'a 1ª recusada, a 2ª saiu');
  avanca(1);
  await ciclo('ligado', { grupo: GRUPO });
  assert.equal(saidas.zaps.length, 2, 'depois que saiu, não repete');
});

// ── CAIXA COM LISTA PRÓPRIA (o 0153): só os avisos à EQUIPE, em modo próprio ──────────────────────

/** A mesma unidade, mas a conversa mora numa caixa COM lista (a 10) que lista `chatwoot-demora-equipe`: vem por `unidadesSoEquipe`, nunca por `unidades`. */
function mundoSoEquipe(modo: Estado, o: Parameters<typeof mundo>[1] = {}, naOutra: { modo: Estado } | null = null) {
  const base = mundo(modo, o);
  const outra = naOutra ? mundo(naOutra.modo, o) : null;
  return {
    ...base,
    async unidades() {
      return outra ? outra.unidades() : [];
    },
    async unidadesSoEquipe() {
      const [u] = await base.unidades();
      return [{ ...u!, caixas: [{ ...u!.caixas[0]!, id: 10 }], soEquipe: true }];
    },
  };
}
const cicloEquipe = (modo: Estado, o: Parameters<typeof mundo>[1] = {}, naOutra: { modo: Estado } | null = null) => C.rodarCicloDaDemora({ armazem: armazem(), mundo: mundoSoEquipe(modo, o, naOutra), memoria });

test('CAIXA COM LISTA, SECO: decide e só anota os avisos de 10 e 30 min na caixa dela; NUNCA a espera ao paciente; nada sai', async () => {
  conv({ mensagens: [P(-12)] });
  const r = await cicloEquipe('seco');
  assert.equal(r.simulados['aviso-10'], 1);
  assert.equal(r.simulados.espera, 0);
  avanca(20); // 32 min
  await cicloEquipe('seco');
  assert.deepEqual(regras(), ['demora-aviso-10~seco', 'demora-aviso-30~seco']);
  assert.deepEqual([...new Set(banco.map((l) => l.caixa))], [10], 'registrado na caixa DELA');
  assert.ok(banco.every((l) => l.modo === 'seco'));
  assert.match(banco.find((l) => l.regra === 'demora-aviso-10~seco')!.texto, /mandaria \(há \d+ min\): nota com @Maria · WhatsApp para o responsável/);
  assert.doesNotMatch(banco.map((l) => l.texto).join('\n'), /Silva|5594999/, 'nem nome de paciente nem telefone ficam gravados');
  nada();
});

test('CAIXA COM LISTA, LIGADO: aviso de 10 min (WhatsApp + nota com menção) e de 30 min (gerente), cada um uma vez; a mensagem de espera ao paciente NÃO sai', async () => {
  conv({ mensagens: [P(-12)] });
  await cicloEquipe('ligado');
  assert.deepEqual(saidas.espera, [], 'nada ao paciente');
  assert.equal(saidas.notas.length, 1);
  assert.match(saidas.notas[0]!.texto, /mention:\/\/user\/5\/Maria/);
  assert.deepEqual(saidas.zaps.map((z) => z.numero), ['5594999990002']);
  avanca(20);
  await cicloEquipe('ligado');
  assert.deepEqual(saidas.zaps.map((z) => z.numero), ['5594999990002', '5594999990001'], 'aos 30 min, a gerente');
  for (let i = 0; i < 3; i++) await cicloEquipe('ligado');
  assert.deepEqual([saidas.zaps.length, saidas.notas.length, saidas.espera.length], [2, 1, 0], 'nada se repete');
  assert.ok(!regras().some((r) => r.startsWith('demora-espera')));
  assert.deepEqual([...new Set(banco.filter((l) => l.conversationId !== 0).map((l) => l.caixa))], [10]);
});

test('CAIXA COM LISTA: a Sofia (AgentBot) respondeu = ninguém é avisado; Sofia calada, pausada ou passando a conversa = avisado', async () => {
  conv({ id: 71, mensagens: [P(-12), SOFIA(-11.5)] }); // respondeu em 30 s
  conv({ id: 72, mensagens: [P(-12)] }); // calada
  conv({ id: 73, mensagens: [P(-300), HUMANO(-290), P(-12)] }); // a equipe falou, a Sofia pausou, o paciente voltou
  await cicloEquipe('ligado', { iaLigada: true });
  assert.deepEqual(saidas.notas.map((n) => n.conversa).sort(), [72, 73]);
  const avisadas = [...new Set(banco.filter((l) => l.regra === 'demora-aviso-10').map((l) => l.conversationId))].sort();
  assert.deepEqual(avisadas, [72, 73]);
  assert.ok(!banco.some((l) => l.conversationId === 71 && l.regra.startsWith('demora-aviso')));
  assert.deepEqual(saidas.espera, []);
});

test('CAIXA COM LISTA e caixa de sempre no MESMO ciclo: cada uma no seu modo (a de sempre ligada manda; a com lista em seco só anota)', async () => {
  conv({ mensagens: [P(-12)] });
  await cicloEquipe('seco', {}, { modo: 'ligado' });
  // caixa 3 (ligado): espera ao paciente + WhatsApp + nota; caixa 10 (seco): só a linha ~seco do aviso de 10 min
  assert.equal(saidas.espera.length, 1);
  assert.equal(saidas.zaps.length, 1);
  assert.equal(saidas.notas.length, 1);
  assert.deepEqual(banco.filter((l) => l.caixa === 10).map((l) => l.regra), ['demora-aviso-10~seco']);
  assert.ok(banco.filter((l) => l.caixa === 3 && l.conversationId !== 0).every((l) => !l.regra.endsWith('~seco')));
});

test('CAIXA COM LISTA desligada: não lê, não anota (só apaga o marcador); a de sempre segue ligada', async () => {
  conv({ mensagens: [P(-12)] });
  await cicloEquipe('desligado', {}, { modo: 'ligado' });
  assert.equal(banco.filter((l) => l.caixa === 10).length, 0);
  assert.equal(esquecidos, 1, 'o marcador da caixa 10 é apagado (uma vez)');
  assert.equal(saidas.zaps.length, 1, 'a caixa de sempre mandou o dela');
});

test('PADRÃO: sem caixa com lista (unidadesSoEquipe ausente ou vazia), o ciclo faz EXATAMENTE o que fazia: mesmas saídas e mesmas linhas, nos três modos e nos três prazos', async () => {
  const roda = async (extra: boolean, modo: Estado) => {
    convs = [];
    banco = [];
    saidas = { espera: [], notas: [], zaps: [] };
    memoria = C.novaMemoriaDaDemora();
    agora = BASE;
    ligadoDesdeDoBanco = null;
    marcadorApagado = false;
    esquecidos = 0;
    conv({ id: 81, mensagens: [P(-6)] });
    conv({ id: 82, mensagens: [P(-12), SOFIA(-11)] });
    conv({ id: 83, mensagens: [P(-35), HUMANO(-30), P(-12)] });
    const m = mundo(modo);
    const mm = extra ? { ...m, unidadesSoEquipe: async () => [] } : m;
    const resumos = [];
    for (let i = 0; i < 4; i++) {
      resumos.push(await C.rodarCicloDaDemora({ armazem: armazem(), mundo: mm, memoria }));
      avanca(11);
    }
    return JSON.stringify({ banco, saidas, resumos });
  };
  for (const modo of ['seco', 'ligado', 'desligado'] as Estado[]) {
    assert.equal(await roda(true, modo), await roda(false, modo), `modo ${modo}`);
  }
});

test('SEM PARA QUEM AVISAR vai para o LOG (uma vez por conversa), sem decidir nem gravar nada a mais: dono e gerente sem número', async () => {
  zaps = {};
  const avisos: string[] = [];
  const original = logger.warn.bind(logger);
  (logger as { warn: unknown }).warn = (...a: unknown[]) => void avisos.push(String(a[a.length - 1]));
  try {
    conv({ mensagens: [P(-12)] });
    for (let i = 0; i < 3; i++) await cicloEquipe('ligado');
    assert.equal(saidas.notas.length, 1, 'a nota com menção sai');
    assert.equal(saidas.zaps.length, 0);
    assert.equal(avisos.filter((a) => /aviso-10 sem para quem avisar/.test(a)).length, 1, 'uma linha de log, não uma por tentativa');
    avanca(20);
    await cicloEquipe('ligado');
    assert.equal(avisos.filter((a) => /aviso-30 sem para quem avisar/.test(a)).length, 1);
    assert.ok(!regras().includes('demora-aviso-30'), 'nada registrado no banco: quando o número for cadastrado, ainda dentro do prazo, o aviso sai');
  } finally {
    (logger as { warn: unknown }).warn = original;
  }
});

test('se ler as caixas só-equipe FALHAR, a caixa de sempre decide e envia igual (o ciclo não cai) e a falha vai para o log', async () => {
  conv({ mensagens: [P(-12)] });
  const m = mundo('ligado');
  const quebrado = { ...m, unidadesSoEquipe: async () => Promise.reject(new Error('banco fora')) };
  const r = await C.rodarCicloDaDemora({ armazem: armazem(), mundo: quebrado, memoria });
  assert.equal(r.falhas, 1);
  const referencia = saidas;
  assert.equal(referencia.espera.length, 1);
  assert.equal(referencia.zaps.length, 1);
  assert.equal(referencia.notas.length, 1);
  assert.deepEqual([...new Set(banco.filter((l) => l.conversationId !== 0).map((l) => l.caixa))], [3]);
  // e é o MESMO que o ciclo sem a falha faz
  const antes = JSON.stringify({ banco: banco.filter((l) => l.conversationId !== 0), saidas });
  convs = []; banco = []; saidas = { espera: [], notas: [], zaps: [] }; memoria = C.novaMemoriaDaDemora(); ligadoDesdeDoBanco = null;
  conv({ mensagens: [P(-12)] });
  await C.rodarCicloDaDemora({ armazem: armazem(), mundo: m, memoria });
  assert.equal(JSON.stringify({ banco: banco.filter((l) => l.conversationId !== 0), saidas }), antes);
});

test('aviso de 30 min sem destino: o log distingue «a caixa não tem gerente» de «a gerente não tem WhatsApp»', async () => {
  zaps = {};
  const avisos: string[] = [];
  const original = logger.warn.bind(logger);
  (logger as { warn: unknown }).warn = (...a: unknown[]) => void avisos.push(String(a[a.length - 1]));
  try {
    conv({ id: 91, mensagens: [P(-32)] });
    await C.rodarCicloDaDemora({ armazem: armazem(), mundo: mundo('ligado', { gerente: null }), memoria });
    assert.ok(avisos.some((a) => /aviso-30 sem para quem avisar — a caixa não tem gerente/.test(a)));
    memoria = C.novaMemoriaDaDemora();
    avisos.length = 0;
    await C.rodarCicloDaDemora({ armazem: armazem(), mundo: mundo('ligado', { gerente: 4 }), memoria });
    assert.ok(avisos.some((a) => /aviso-30 sem para quem avisar — a gerente não tem WhatsApp cadastrado/.test(a)));
  } finally {
    (logger as { warn: unknown }).warn = original;
  }
});
