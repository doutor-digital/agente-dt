/**
 * Rodízio pelo turno: um teste por regra. Ids e nomes FICTÍCIOS.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { automacaoPorId, verificarCatalogo } from './automacoes.js';
import {
  MAX_ATRIBUICOES_POR_CICLO,
  NOTA_RODIZIO,
  cicloRodizio,
  conversaDoRodizioDeRaw,
  elegivel,
  escolherAgente,
  lerConfigDoRodizio,
  noTurnoPelaEscala,
  noTurnoPeloPonto,
  novoEstadoDoRodizio,
  quemEstaNoTurno,
  type ConfigDoRodizio,
  type ConversaDoRodizio,
  type PortasDoRodizio,
} from './chatwoot-rodizio.js';

const AGORA = Date.UTC(2026, 11, 7, 15, 0, 0);
const conv = (id: number, o: Partial<ConversaDoRodizio> = {}): ConversaDoRodizio => ({ id, status: 'open', donoId: null, etiquetas: [], criadaEm: AGORA - 10 * 60_000, ...o });
const ESCALA = { dias: [1, 2, 3, 4, 5], inicio: '08:00', fim: '18:00' };
const cfg = (o: Partial<ConfigDoRodizio> = {}): ConfigDoRodizio => ({
  slug: 'doutor-hernia-exemplo',
  caixas: [10],
  contaPonto: 'conta-ponto',
  agentes: [{ id: 11, ponto: 'colab-a' }, { id: 12, ponto: 'colab-b' }, { id: 13, escala: ESCALA }],
  esperaMin: 5,
  intervaloMin: 90,
  idadeMaxHoras: 48,
  ...o,
});

interface Mundo {
  conversas: ConversaDoRodizio[];
  carga?: Record<number, number>;
  ponto?: Record<string, string[]> | null;
  emHorario?: boolean;
  /** a releitura devolve outra coisa (alguém assumiu) */
  viva?: Record<number, ConversaDoRodizio | null>;
  recusa?: number[];
}
function portas(m: Mundo) {
  const feitos: string[] = [];
  const registros: string[] = [];
  const p: PortasDoRodizio = {
    semDono: async () => m.conversas,
    carga: async () => new Map(Object.entries(m.carga ?? {}).map(([k, v]) => [Number(k), v])),
    conversa: async (id) => (m.viva && id in m.viva ? m.viva[id]! : m.conversas.find((c) => c.id === id) ?? null),
    atribuir: async (id, ag) => {
      if (m.recusa?.includes(ag)) throw new Error('422 agente fora da caixa');
      feitos.push(`atribuir ${id}->${ag}`);
    },
    nota: async (id, t) => void feitos.push(`nota ${id}: ${t}`),
    pontoHoje: async () => (m.ponto === undefined ? new Map() : m.ponto === null ? null : new Map(Object.entries(m.ponto))),
    relogio: () => ({ diaSemana: 1, agoraMin: 12 * 60 }), // segunda, 12:00
    emHorario: async () => m.emHorario ?? true,
    registrar: async (r) => void registros.push(r),
    agora: () => AGORA,
  };
  return { p, feitos, registros };
}

test('turno pelo ponto: ímpar = no turno; par = intervalo só dentro do prazo; sem batida = fora', () => {
  assert.equal(noTurnoPeloPonto(['08:00'], 12 * 60, 90), true);
  assert.equal(noTurnoPeloPonto(['08:00', '12:00', '13:00'], 14 * 60, 90), true);
  assert.equal(noTurnoPeloPonto(['08:00', '12:00', '13:00', '17:50'], 18 * 60, 90), false); // bateu a saída do dia: não fica 90 min "no turno"
  assert.equal(noTurnoPeloPonto(['08:00', '11:30'], 12 * 60, 90), true); // no almoço
  assert.equal(noTurnoPeloPonto(['08:00', '11:30'], 14 * 60, 90), false); // saiu e não voltou
  assert.equal(noTurnoPeloPonto([], 12 * 60, 90), false);
});

test('turno pela escala: dia e horário', () => {
  assert.equal(noTurnoPelaEscala(ESCALA, 1, 12 * 60), true);
  assert.equal(noTurnoPelaEscala(ESCALA, 6, 12 * 60), false);
  assert.equal(noTurnoPelaEscala(ESCALA, 1, 18 * 60), false);
});

test('fonte: ponto manda onde o agente tem ponto; escala para quem não tem ou quando o ponto não respondeu', () => {
  const r = { diaSemana: 1, agoraMin: 12 * 60 };
  const a = [{ id: 11, ponto: 'a', escala: ESCALA }, { id: 12, ponto: 'b' }, { id: 13, escala: ESCALA }];
  // ponto ok: 11 não bateu (fora, mesmo com escala), 12 bateu, 13 só escala
  assert.deepEqual(quemEstaNoTurno(a, new Map([['b', ['08:00']]]), r), [{ id: 12, fonte: 'ponto' }, { id: 13, fonte: 'escala' }]);
  // ponto fora do ar: 11 cai na escala, 12 (sem escala) fica fora
  assert.deepEqual(quemEstaNoTurno(a, null, r), [{ id: 11, fonte: 'escala' }, { id: 13, fonte: 'escala' }]);
});

test('nunca inclui usuários de sistema (2, 3, 7): na configuração e no cálculo', () => {
  const { configs, avisos } = lerConfigDoRodizio(JSON.stringify({ 'doutor-hernia-exemplo': { caixas: [10], agentes: [{ id: 2, escala: ESCALA }, { id: 3, escala: ESCALA }, { id: 7, escala: ESCALA }, { id: 11, escala: ESCALA }] } }));
  assert.deepEqual(configs.get('doutor-hernia-exemplo')!.agentes.map((a) => a.id), [11]);
  assert.equal(avisos.filter((x) => x.includes('de sistema')).length, 3);
  assert.deepEqual(quemEstaNoTurno([{ id: 2, escala: ESCALA }, { id: 7, escala: ESCALA }], null, { diaSemana: 1, agoraMin: 700 }), []);
});

test('configuração inválida é descartada, não derruba', () => {
  assert.equal(lerConfigDoRodizio('{').configs.size, 0);
  assert.equal(lerConfigDoRodizio(undefined).configs.size, 0);
  const { configs, avisos } = lerConfigDoRodizio(JSON.stringify({ a: { caixas: [], agentes: [{ id: 1, escala: ESCALA }] }, b: { caixas: [10], agentes: [{ id: 5 }] } }));
  assert.equal(configs.size, 0);
  assert.equal(avisos.length, 3);
});

test('menor carga; empate pelo que recebeu há mais tempo; depois o id', () => {
  assert.equal(escolherAgente([11, 12, 13], new Map([[11, 5], [12, 2], [13, 9]]), new Map()), 12);
  assert.equal(escolherAgente([11, 12], new Map(), new Map([[11, 200], [12, 100]])), 12);
  assert.equal(escolherAgente([12, 11], new Map(), new Map()), 11);
  assert.equal(escolherAgente([], new Map(), new Map()), null);
});

test('elegível: aberta, sem dono, sem pausa, sem Sofia atendendo, esperando mais de 5 min', () => {
  assert.equal(elegivel(conv(1), AGORA, 5), true);
  assert.equal(elegivel(conv(1, { criadaEm: AGORA - 4 * 60_000 }), AGORA, 5), false); // recente
  assert.equal(elegivel(conv(1, { donoId: 11 }), AGORA, 5), false); // já tem dona
  assert.equal(elegivel(conv(1, { etiquetas: ['ia-pausada'] }), AGORA, 5), false);
  assert.equal(elegivel(conv(1, { etiquetas: ['sofia-atendendo'] }), AGORA, 5), false);
  assert.equal(elegivel(conv(1, { status: 'pending' }), AGORA, 5), false);
  assert.equal(elegivel(conv(1, { status: 'resolved' }), AGORA, 5), false);
  assert.equal(elegivel(conv(1, { criadaEm: AGORA - 72 * 3_600_000 }), AGORA, 5, 48), false); // estoque antigo não é despejado de uma vez
  assert.equal(elegivel(conv(1, { criadaEm: AGORA - 47 * 3_600_000 }), AGORA, 5, 48), true);
});

test('conversa crua do Chatwoot: dono, etiquetas e criação em segundos', () => {
  const c = conversaDoRodizioDeRaw({ id: 9, status: 'open', labels: ['x'], created_at: Math.floor(AGORA / 1000) - 600, meta: { assignee: { id: 11 } } });
  assert.deepEqual([c?.id, c?.donoId, c?.criadaEm], [9, 11, AGORA - 600_000]);
  assert.equal(conversaDoRodizioDeRaw({ id: 'x' }), null);
});

test('ligado: atribui a quem está no turno, com nota privada, e distribui por carga (a de 27 não recebe)', async () => {
  const { p, feitos } = portas({ conversas: [conv(1), conv(2)], carga: { 11: 27, 12: 0, 13: 0 }, ponto: { 'colab-a': ['08:00'], 'colab-b': ['08:10'] } });
  const r = await cicloRodizio(p, cfg(), 'ligado', novoEstadoDoRodizio());
  assert.equal(r.atribuidas, 2);
  assert.deepEqual(feitos, ['atribuir 1->12', `nota 1: ${NOTA_RODIZIO}`, 'atribuir 2->13', `nota 2: ${NOTA_RODIZIO}`]);
});

test('só quem está no turno: quem não bateu entrada nunca recebe, mesmo com carga zero', async () => {
  const { p, feitos } = portas({ conversas: [conv(1)], carga: { 11: 30 }, ponto: { 'colab-a': ['08:00'] } });
  await cicloRodizio(p, cfg({ agentes: [{ id: 11, ponto: 'colab-a' }, { id: 12, ponto: 'colab-b' }] }), 'ligado', novoEstadoDoRodizio());
  assert.equal(feitos[0], 'atribuir 1->11');
});

test('fora do turno de todas: não atribui', async () => {
  const { p, feitos } = portas({ conversas: [conv(1)], ponto: {} });
  const r = await cicloRodizio(p, cfg({ agentes: [{ id: 11, ponto: 'colab-a' }] }), 'ligado', novoEstadoDoRodizio());
  assert.equal(r.motivo, 'ninguem-no-turno');
  assert.deepEqual(feitos, []);
});

test('fora do horário comercial da unidade: não faz nada nem lê as conversas', async () => {
  const { p, feitos } = portas({ conversas: [conv(1)], emHorario: false, ponto: { 'colab-a': ['08:00'] } });
  const r = await cicloRodizio(p, cfg(), 'ligado', novoEstadoDoRodizio());
  assert.equal(r.motivo, 'fora-do-horario');
  assert.deepEqual(feitos, []);
});

test('não mexe em conversa com dona, pausada, com a Sofia atendendo ou recente', async () => {
  const { p, feitos } = portas({
    conversas: [conv(1, { donoId: 12 }), conv(2, { etiquetas: ['ia-pausada'] }), conv(3, { etiquetas: ['sofia-atendendo'] }), conv(4, { criadaEm: AGORA - 60_000 })],
    ponto: { 'colab-a': ['08:00'] },
  });
  const r = await cicloRodizio(p, cfg(), 'ligado', novoEstadoDoRodizio());
  assert.equal(r.motivo, 'sem-conversa');
  assert.deepEqual(feitos, []);
});

test('idempotente: outro ciclo não atribui de novo; quem assumiu entre a leitura e a escrita não é atropelado', async () => {
  const est = novoEstadoDoRodizio();
  const m = portas({ conversas: [conv(1), conv(2)], ponto: { 'colab-a': ['08:00'] }, viva: { 2: conv(2, { donoId: 12 }) } });
  await cicloRodizio(m.p, cfg(), 'ligado', est);
  assert.deepEqual(m.feitos.filter((f) => f.startsWith('atribuir')), ['atribuir 1->11']); // a 2 já tinha dona na releitura
  const antes = m.feitos.length;
  await cicloRodizio(m.p, cfg(), 'ligado', est); // a lista ainda devolve as duas (atraso de leitura)
  assert.equal(m.feitos.length, antes);
});

test('teto por ciclo', async () => {
  const muitas = Array.from({ length: MAX_ATRIBUICOES_POR_CICLO + 5 }, (_, i) => conv(100 + i));
  const { p, feitos } = portas({ conversas: muitas, ponto: { 'colab-a': ['08:00'] } });
  const r = await cicloRodizio(p, cfg(), 'ligado', novoEstadoDoRodizio());
  assert.equal(r.atribuidas, MAX_ATRIBUICOES_POR_CICLO);
  assert.equal(feitos.filter((f) => f.startsWith('atribuir')).length, MAX_ATRIBUICOES_POR_CICLO);
});

test('seco: só anota a decisão (histórico), não atribui nem escreve nota, e anota uma vez por conversa', async () => {
  const est = novoEstadoDoRodizio();
  const m = portas({ conversas: [conv(1)], ponto: { 'colab-a': ['08:00'] } });
  const r1 = await cicloRodizio(m.p, cfg(), 'seco', est);
  const r2 = await cicloRodizio(m.p, cfg(), 'seco', est);
  assert.equal(r1.anotadasNoSeco, 1);
  assert.equal(r2.motivo, 'sem-conversa');
  assert.deepEqual(m.feitos, []);
  assert.equal(m.registros.length, 1);
  assert.match(m.registros[0]!, /\[SECO\]/);
});

test('agente que o Chatwoot recusa (fora da caixa): tenta o próximo e não repete a tentativa naquele ciclo', async () => {
  const { p, feitos } = portas({ conversas: [conv(1), conv(2)], carga: { 11: 0, 12: 5 }, ponto: { 'colab-a': ['08:00'], 'colab-b': ['08:00'] }, recusa: [11] });
  const r = await cicloRodizio(p, cfg({ agentes: [{ id: 11, ponto: 'colab-a' }, { id: 12, ponto: 'colab-b' }] }), 'ligado', novoEstadoDoRodizio());
  assert.equal(r.falhas, 1);
  assert.deepEqual(feitos.filter((f) => f.startsWith('atribuir')), ['atribuir 1->12', 'atribuir 2->12']);
});

test('ponto fora do ar: o ciclo usa a escala (não para)', async () => {
  const { p, feitos } = portas({ conversas: [conv(1)], ponto: null });
  await cicloRodizio(p, cfg(), 'ligado', novoEstadoDoRodizio());
  assert.equal(feitos[0], 'atribuir 1->13');
});

test('catálogo: chave por unidade, tem seco, nasce desligada e NÃO exige o seco antes (decisão da Suzanne, 07/12)', () => {
  const a = automacaoPorId('chatwoot-rodizio');
  assert.ok(a);
  assert.equal(a!.chave, 'CHATWOOT_RODIZIO_SLUGS');
  assert.equal(a!.temSeco, true);
  assert.equal(a!.quandoVazio, 'desligado');
  assert.ok(!a!.exigeSecoAntes);
  assert.deepEqual(verificarCatalogo(), []);
});

test('falha ao reler a conversa (rede) pula a conversa e NÃO penaliza o agente', async () => {
  const m = portas({ conversas: [conv(1), conv(2)], ponto: { 'colab-a': ['08:00'] } });
  let primeira = true;
  const original = m.p.conversa;
  m.p.conversa = async (id) => {
    if (primeira) {
      primeira = false;
      throw new Error('502');
    }
    return original(id);
  };
  const r = await cicloRodizio(m.p, cfg(), 'ligado', novoEstadoDoRodizio());
  assert.equal(r.falhas, 1);
  assert.deepEqual(m.feitos.filter((f) => f.startsWith('atribuir')), ['atribuir 2->11']); // o mesmo agente de menor carga segue valendo
});

test('configuração: idade máxima e espera têm padrão e limites', () => {
  const { configs } = lerConfigDoRodizio(JSON.stringify({ a: { caixas: [10], idadeMaxHoras: 9999, agentes: [{ id: 5, escala: ESCALA }] } }));
  assert.equal(configs.get('a')!.idadeMaxHoras, 48);
  assert.equal(configs.get('a')!.esperaMin, 5);
});
