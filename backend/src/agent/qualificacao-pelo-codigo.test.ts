import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { LeadFieldRule, Unit } from '@prisma/client';
import { AIMessage, HumanMessage } from '@langchain/core/messages';

process.env.DATABASE_URL ||= 'postgresql://falso:falso@127.0.0.1:1/falso';
process.env.KOMMO_SUBDOMAIN ||= 'teste';
process.env.KOMMO_ACCESS_TOKEN ||= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ||= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ||= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';

const { decidirPeloCodigo, qualificarPeloCodigo, PASSO_PELO_CODIGO } = await import('./qualificacao-pelo-codigo.js');
const { prisma } = await import('../lib/prisma.js');
type Sinais = Parameters<typeof decidirPeloCodigo>[0];

const SEM_PROVA = { quente: false, porque: 'não marcou nem aceitou horário' } as const;
const PROVA = { quente: true, porque: 'escolheu entre os horários oferecidos' } as const;
const DOR = ['Boa tarde, quanto custa?', 'É uma dor no pescoço que desce pro braço'];
const sinais = (m: Partial<Sinais> = {}): Sinais => ({
  atual: '',
  mornoDoCodigo: false,
  regua: SEM_PROVA,
  falas: DOR,
  chamadas: [],
  doTurno: [],
  regraDeQualificacao: 'registra_qualificacao',
  regrasDeQueixa: new Set(['registra_queixa']),
  etiquetas: [],
  optOutNoCartao: false,
  statusId: 1,
  ...m,
});
const valor = (m: Partial<Sinais> = {}) => decidirPeloCodigo(sinais(m))?.valor ?? null;
const campo = (c: string) => ({ name: 'registrar_campo', args: { campo: c, valor: 'x' } });

test('sem prova, o código nunca grava Quente: queixa, pedido para marcar e consulta de horários ficam Morno', () => {
  assert.equal(valor(), 'Morno');
  assert.equal(valor({ falas: ['oi', 'Tenho hérnia de disco', 'Quero marcar, pode ser quinta à tarde?'], chamadas: [{ name: 'consultar_horarios' }] }), 'Morno');
});

test('com a prova da régua (marcou ou aceitou horário) é Quente', () => {
  assert.equal(valor({ regua: PROVA }), 'Quente');
  assert.equal(valor({ regua: PROVA, falas: ['pode ser às 15h'] }), 'Quente');
});

test('quem só perguntou e desistiu, ou mandou uma fala só, fica sem valor', () => {
  assert.equal(valor({ falas: ['queria saber se atendem Unimed', 'então não quero, obrigado'] }), null);
  assert.equal(valor({ falas: ['Olá, tenho dor na lombar'] }), null);
  assert.equal(valor({ falas: ['Olá! Tenho interesse no tratamento de hérnia de disco', 'não, obrigado'] }), null, 'texto do anúncio não é queixa');
});

test('a queixa registrada ou a agenda consultada valem quando o texto não a mostra', () => {
  const falas = ['oi', 'é por causa do meu exame'];
  assert.equal(valor({ falas }), null);
  assert.equal(valor({ falas, chamadas: [campo('registra_queixa')] }), 'Morno');
  assert.equal(valor({ falas, chamadas: [{ name: 'registra_queixa', args: {} }] }), 'Morno');
  assert.equal(valor({ falas, chamadas: [{ name: 'consultar_horarios' }] }), 'Morno');
});

test('vetos: não perturbar (cartão ou turno), não paciente, outra região, cartão fechado', () => {
  for (const regua of [SEM_PROVA, PROVA]) {
    assert.equal(valor({ regua, etiquetas: ['NAO_PERTURBAR'] }), null);
    assert.equal(valor({ regua, chamadas: [{ name: 'aplicar_tag', args: { tags: ['NAO_PERTURBAR'] } }] }), null);
    assert.equal(valor({ regua, chamadas: [{ name: 'marcar_nao_paciente' }] }), null);
    assert.equal(valor({ regua, statusId: 143 }), null);
    assert.equal(valor({ regua, optOutNoCartao: true }), null);
  }
  assert.equal(valor({ regua: { quente: false, porque: 'fora da região: motivo registrado: outra cidade' } }), null);
});

test('não grava por cima: campo preenchido ou modelo que tratou dele neste turno', () => {
  for (const atual of ['Quente', 'Frio', 'Morno']) assert.equal(valor({ atual, regua: PROVA }), null, atual);
  assert.equal(valor({ doTurno: [campo('registra_qualificacao')] }), null);
  assert.equal(valor({ doTurno: [{ name: 'registra_qualificacao' }] }), null);
});

test('só o Morno do próprio código sobe a Quente, e só com prova; nada desce', () => {
  assert.equal(valor({ atual: 'Morno', mornoDoCodigo: true, regua: PROVA }), 'Quente');
  assert.equal(valor({ atual: 'Morno', mornoDoCodigo: true }), null);
  assert.equal(valor({ atual: 'Quente', mornoDoCodigo: true }), null);
});

// ——— a ligação com o cartão ———
const rule = {
  toolName: 'registra_qualificacao',
  kommoFieldId: 7,
  kommoFieldName: '★ Qualificação (Quente/Morno/Frio)',
  kommoFieldType: 'select',
  kommoFieldEnums: [{ id: 1, value: 'Quente' }, { id: 2, value: 'Morno' }, { id: 3, value: 'Frio' }],
  updatesLeadTitle: false,
} as unknown as LeadFieldRule;
const unit = { id: 'u1', slug: 'doutor-hernia-araguaina' } as Unit;
(prisma.executionTrace as unknown as { findMany: unknown }).findMany = async () => [];
let marcas: string[] = [];
(prisma.executionStep as unknown as { findFirst: unknown }).findFirst = async (q: { where: { title: { startsWith: string } } }) =>
  marcas.some((m) => m.startsWith(q.where.title.startsWith)) ? { id: 'p' } : null;
let cartao = '';
let gravado: unknown[] = [];
let passos: string[] = [];
const kommo = {
  getLead: async () => ({ status_id: 1, custom_fields_values: cartao ? [{ field_id: 7, values: [{ value: cartao }] }] : [] }),
  setLeadCustomFieldValue: async (...a: unknown[]) => void gravado.push(a[3]),
} as never;
const recorder = { traceId: 't1', step: async (s: { title: string }) => void passos.push(s.title) } as never;
const rodar = () =>
  qualificarPeloCodigo({
    unit, leadId: 1, kommo, recorder, tz: 'America/Araguaina', regras: [rule],
    mensagens: [new HumanMessage('Boa tarde, quanto custa?'), new AIMessage('R$ 350'), new HumanMessage(DOR[1]!), new AIMessage('Entendo')],
  });
beforeEach(() => {
  cartao = '';
  gravado = [];
  passos = [];
  marcas = [];
});

test('cartão vazio: grava Morno uma vez e deixa a marca no histórico', async () => {
  await rodar();
  assert.deepEqual(gravado, ['Morno']);
  assert.ok(passos.some((p) => p.startsWith(`${PASSO_PELO_CODIGO}: Morno`)));
});

test('cartão preenchido por outro: nada é gravado', async () => {
  for (const v of ['Quente', 'Morno', 'Frio']) {
    cartao = v;
    await rodar();
  }
  assert.deepEqual(gravado, []);
});

test('Kommo fora do ar: não lança e não grava', async () => {
  await qualificarPeloCodigo({ unit, leadId: 1, kommo: { getLead: async () => Promise.reject(new Error('fora')) } as never, recorder, tz: 'America/Araguaina', regras: [rule], mensagens: [] });
  assert.deepEqual(gravado, []);
});

test('o Morno do código sobe uma vez só: depois disso, o Morno que a equipe puser fica', async () => {
  const { mornoDoCodigoPodeSubir } = await import('../lib/marca-da-qualificacao.js');
  assert.equal(await mornoDoCodigoPodeSubir('u1', 1), false);
  marcas = [`${PASSO_PELO_CODIGO}: Morno (x)`];
  assert.equal(await mornoDoCodigoPodeSubir('u1', 1), true);
  marcas.push(`${PASSO_PELO_CODIGO}: Quente (y)`);
  assert.equal(await mornoDoCodigoPodeSubir('u1', 1), false);
});
