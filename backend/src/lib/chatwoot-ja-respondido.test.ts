/**
 * Chave `chatwoot-ja-respondido`: a Sofia do Atende não pergunta de novo o que o paciente já respondeu. Falas reais do 0153 de Parauapebas, sem nome nem telefone.
 * Prova nos dois sentidos: ligada o preâmbulo tem o bloco; desligada, em «só no papel» ou em caixa que não lista a chave, é IDÊNTICO ao de antes (byte a byte).
 */
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import type { ConversaLida } from './chatwoot-porta.js';
import { novaMemoriaDaIa, rodarSofia, type Fala, type PortasDaIa } from './chatwoot-ia.js';
import { preambuloDoChatwoot, type ResultadoDaSofia } from './chatwoot-sofia.js';
import { ColetorDoContexto, type BancoDoRegistro } from './registro-do-contexto.js';
import { aplicarConfigs, AUTOMACOES_POR_CAIXA, SEMENTE_PARAUAPEBAS, type ConfigChatwootUnidade } from './chatwoot-unidades.js';
import { _esquecerOBancoParaTeste, _semearParaTeste } from './automacoes-estado.js';
import { estadoDoJaRespondido, ID_JA_RESPONDIDO, jaRespondidoDaConversa, TOTAL_DE_TEMAS } from './chatwoot-ja-respondido.js';

const SLUG = 'doutor-hernia-parauapebas';
const M = { conversa: 12, caixa: 10, slug: SLUG, audios: [] as string[] };
const seg = (iso: string): number => Math.floor(Date.parse(iso) / 1000);
const lida = (): ConversaLida => ({ id: 12, nome: 'Paciente Inventado', telefone: '+5500912345678', attrs: {}, etiquetas: [], grupo: false, interno: false });
const resposta = (): ResultadoDaSofia => ({ resposta: 'Resposta inventada.', acoes: [], pix: null, cartao: null, passouParaEquipe: false });
const SOFIA = { sender: { type: 'agent_bot', id: 9, name: 'Sofia' } };

// as duas falas reais que a regra tem de reconhecer, e o caso real em que NÃO há resposta de tempo
const TEMPO_1 = 'Coluna tenho 3 hérnia de disco na lombar, sinto a mais de um ano';
const TEMPO_2 = 'Dor lombar que também desce para a perna. Já tem uns três anos que tenho dores';
const SEM_TEMPO = 'Eu sinto dor na coluna quando fico baixado';

/** o paciente escreve, a Sofia (que ainda vai responder) cumprimentou antes; a última fala é a do paciente */
const conversaCom = (texto: string) => [
  { id: 1, message_type: 1, private: false, content: 'Oi! Sou a Sofia, da clínica. Como posso ajudar?', created_at: seg('2026-12-11T18:00:00Z'), ...SOFIA },
  { id: 2, message_type: 0, private: false, content: texto, created_at: seg('2026-12-11T18:05:00Z') },
];

function bancoFalso() {
  const linhas: Array<Record<string, any>> = [];
  const banco: BancoDoRegistro = { contextoRegistro: { create: async ({ data }) => void linhas.push(data) } };
  return { banco, linhas };
}
const fonteDe = (linha: Record<string, any>, nome: string) => (linha.fontes as any[]).find((f) => f.fonte === nome);
const unidadeDoColetor = { unitId: 'u-ja', slug: SLUG, canal: 'chatwoot' as const, chatwoot: { conta: null, caixa: 10, conversa: 12 } };
const gravou = () => new Promise((ok) => setImmediate(ok));

/** As portas de uma rodada: o estado da chave vem da porta REAL (`estadoDoJaRespondido`: unidade + lista da caixa), semeado pelo teste. */
function portas(texto: string, o: { coletor?: ColetorDoContexto; semPorta?: boolean } = {}) {
  const pedidos: Array<Record<string, any>> = [];
  const falasRecebidas: Fala[][] = [];
  const p: PortasDaIa = {
    estado: () => 'seco',
    unidade: async () => ({ id: 'u-ja', slug: SLUG, businessHoursTimezone: 'America/Belem' }) as unknown as Unit,
    mensagens: async () => conversaCom(texto),
    nota: async () => undefined,
    publica: async () => ({ usuario: 3 }),
    agendaReal: async () => [],
    passarParaEquipe: async () => undefined,
    transcrever: async () => 'x',
    conversa: async () => lida(),
    cartaoNoKommo: async () => null,
    sofia: async (_u, falas, pedido) => {
      falasRecebidas.push(falas);
      pedidos.push(pedido as Record<string, any>);
      return resposta();
    },
    agendar: (fn, ms) => ({ fn, ms }),
    cancelar: () => undefined,
    hoje: () => '2026-12-11',
    agora: () => new Date('2026-12-11T20:30:00Z'),
    ...(o.semPorta ? {} : { estadoDoJaRespondido: (a: { slug: string; caixa: number }) => estadoDoJaRespondido(a.slug, a.caixa) }),
    ...(o.coletor ? { coletorDoContexto: () => o.coletor! } : {}),
  };
  return { p, pedidos, falasRecebidas };
}

const comLista = (automacoes: string[]): ConfigChatwootUnidade => ({
  ...SEMENTE_PARAUAPEBAS,
  caixas: [...SEMENTE_PARAUAPEBAS.caixas, { id: 10, tipo: 'cloud', kapsoPhoneNumberId: '5550001112223334', wabaId: '7770001112223334', automacoes }],
});
const COM_A_CHAVE = ['chatwoot-ia', ID_JA_RESPONDIDO];

beforeEach(() => {
  aplicarConfigs([comLista(COM_A_CHAVE)]);
  _semearParaTeste([{ slug: SLUG, automacao: ID_JA_RESPONDIDO, estado: 'ligado' }]);
});
afterEach(() => {
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  _esquecerOBancoParaTeste();
});

const mem = () => novaMemoriaDaIa();
const preambuloDo = (pedido: Record<string, any>) => preambuloDoChatwoot({ modo: 'ligado', unitNome: 'Clínica Inventada', telefone: '+5500912345678', contexto: pedido.contexto, jaRespondido: pedido.jaRespondido });

// ── (a) e (b): as falas reais com tempo de dor ─────────────────────────────────────────────

for (const [nome, fala] of [['(a)', TEMPO_1], ['(b)', TEMPO_2]] as const) {
  test(`${nome} LIGADA: «${fala.slice(0, 30)}…» põe o bloco <ja_respondido> com o tempo de dor no preâmbulo da Sofia`, async () => {
    const { p, pedidos } = portas(fala);
    await rodarSofia(M, p, mem());
    const pre = preambuloDo(pedidos[0]!);
    assert.match(pre, /<ja_respondido>/, 'o bloco entrou');
    assert.match(pre, /TEMPO DE DOR: ele JÁ respondeu \(na conversa\)/);
    assert.match(pre, /NÃO pergunte "há quanto tempo"/);
  });
}

// ── (c) o caso real SEM tempo: sem bloco mesmo ligada ─────────────────────────────────────

test('(c) LIGADA, mas «Eu sinto dor na coluna quando fico baixado» não diz há quanto tempo: sem bloco', async () => {
  const { p, pedidos } = portas(SEM_TEMPO);
  await rodarSofia(M, p, mem());
  assert.ok(!('jaRespondido' in pedidos[0]!), 'nada a dizer');
  assert.ok(!preambuloDo(pedidos[0]!).includes('<ja_respondido>'));
  assert.equal(jaRespondidoDaConversa([{ role: 'user', content: SEM_TEMPO }]).bloco, null);
});

// ── (d) desligada = idêntico ao de hoje ────────────────────────────────────────────────────

test('(d) DESLIGADA (sem linha na unidade): o pedido e o preâmbulo são IDÊNTICOS ao de uma porta sem a chave, byte a byte, mesmo com tempo de dor na fala', async () => {
  _esquecerOBancoParaTeste();
  const semPorta = portas(TEMPO_1, { semPorta: true });
  await rodarSofia(M, semPorta.p, mem());
  const desligada = portas(TEMPO_1);
  await rodarSofia(M, desligada.p, mem());
  assert.equal(estadoDoJaRespondido(SLUG, 10), 'desligado');
  assert.equal(JSON.stringify(desligada.pedidos), JSON.stringify(semPorta.pedidos), 'o pedido inteiro');
  assert.equal(preambuloDo(desligada.pedidos[0]!), preambuloDo(semPorta.pedidos[0]!), 'o preâmbulo');
  assert.ok(!preambuloDo(desligada.pedidos[0]!).includes('<ja_respondido>'));
});

test('o preâmbulo sem o campo é o mesmo de sempre, byte a byte', () => {
  const base = { modo: 'ligado' as const, unitNome: 'Clínica Inventada', telefone: '+5500912345678' };
  assert.equal(preambuloDoChatwoot({ ...base, jaRespondido: null }), preambuloDoChatwoot(base));
  assert.equal(preambuloDoChatwoot({ ...base, jaRespondido: undefined }), preambuloDoChatwoot(base));
});

// ── (e) só no papel ────────────────────────────────────────────────────────────────────────

test('(e) SÓ NO PAPEL: o preâmbulo é IDÊNTICO ao desligado e o registro anota «so_no_papel» com a quantidade de temas (nunca o texto)', async () => {
  const antes = portas(TEMPO_1, { semPorta: true });
  await rodarSofia(M, antes.p, mem());
  _semearParaTeste([{ slug: SLUG, automacao: ID_JA_RESPONDIDO, estado: 'seco' }]);
  const { banco, linhas } = bancoFalso();
  const seco = portas(TEMPO_1, { coletor: new ColetorDoContexto(unidadeDoColetor, { banco }) });
  await rodarSofia(M, seco.p, mem());
  await gravou();
  assert.equal(preambuloDo(seco.pedidos[0]!), preambuloDo(antes.pedidos[0]!), 'o preâmbulo não muda');
  const semColetor = ({ coletor: _c, ...resto }: Record<string, any>) => resto; // o coletor só existe porque o teste quer o registro
  assert.equal(JSON.stringify(seco.pedidos.map(semColetor)), JSON.stringify(antes.pedidos.map(semColetor)), 'o pedido não muda');
  const f = fonteDe(linhas[0]!, 'ja_respondido');
  assert.deepEqual({ s: f.situacao, d: f.detalhe, q: f.quantidade }, { s: 'desligada', d: 'so_no_papel', q: 1 });
  assert.ok(!JSON.stringify(linhas[0]).includes('três anos') && !JSON.stringify(linhas[0]).includes('um ano'), 'o registro não guarda a fala do paciente');
});

test('REGISTRO ligado: anota «usada» com a quantidade de temas; sem nada a dizer anota «vazia» com 0', async () => {
  const a = bancoFalso();
  await rodarSofia(M, portas(TEMPO_2, { coletor: new ColetorDoContexto(unidadeDoColetor, { banco: a.banco }) }).p, mem());
  await gravou();
  const f = fonteDe(a.linhas[0]!, 'ja_respondido');
  assert.deepEqual({ s: f.situacao, q: f.quantidade, t: f.total_disponivel }, { s: 'usada', q: 1, t: 3 });
  assert.ok(!JSON.stringify(a.linhas[0]).includes('três anos'), 'nunca o texto do paciente');

  const b = bancoFalso();
  await rodarSofia(M, portas(SEM_TEMPO, { coletor: new ColetorDoContexto(unidadeDoColetor, { banco: b.banco }) }).p, mem());
  await gravou();
  const v = fonteDe(b.linhas[0]!, 'ja_respondido');
  assert.deepEqual({ s: v.situacao, q: v.quantidade }, { s: 'vazia', q: 0 });
});

// ── (f) a lista da caixa ───────────────────────────────────────────────────────────────────

test('(f) caixa cuja lista NÃO cita a chave, ou caixa sem lista: nada, mesmo com a unidade ligada', async () => {
  aplicarConfigs([comLista(['chatwoot-ia'])]);
  assert.equal(estadoDoJaRespondido(SLUG, 10), 'desligado', 'lista sem a chave');
  assert.equal(estadoDoJaRespondido(SLUG, 3), 'desligado', 'caixa sem lista');
  const { p, pedidos } = portas(TEMPO_1);
  await rodarSofia(M, p, mem());
  assert.ok(!('jaRespondido' in pedidos[0]!));
  aplicarConfigs([comLista(COM_A_CHAVE)]);
  assert.equal(estadoDoJaRespondido(SLUG, 10), 'ligado', 'com a chave na lista e a unidade ligada, liga');
});

test('a chave pode ser listada numa caixa e não vem ligada de fábrica em unidade nenhuma', () => {
  assert.ok((AUTOMACOES_POR_CAIXA as readonly string[]).includes(ID_JA_RESPONDIDO));
  _esquecerOBancoParaTeste();
  assert.equal(estadoDoJaRespondido(SLUG, 10), 'desligado');
  assert.equal(estadoDoJaRespondido('doutor-hernia-qualquer', 10), 'desligado');
});

test('só a conversa conta: a fala da Sofia não vira «já respondido» e o bloco nunca leva o cartão', () => {
  const r = jaRespondidoDaConversa([{ role: 'assistant', content: 'Há quanto tempo você sente essa dor?' }, { role: 'user', content: 'oi, quero marcar' }]);
  assert.deepEqual(r, { bloco: null, temas: 0 });
});

test('o texto lido de foto/PDF não vale como resposta: só o que o paciente DIGITOU conta (laudo com «há 2 anos» não é o tempo de dor dele)', () => {
  const laudo = 'Laudo lido da foto: hérnia de disco L4-L5, diagnóstico há 2 anos';
  assert.deepEqual(jaRespondidoDaConversa([{ role: 'user', content: laudo, digitado: '[anexo]' }]), { bloco: null, temas: 0 });
  assert.equal(jaRespondidoDaConversa([{ role: 'user', content: laudo }]).temas, 1, 'sem a marca de leitura, o texto é dele (a fala digitada)');
  assert.equal(jaRespondidoDaConversa([{ role: 'user', content: `${TEMPO_1}\n${laudo}`, digitado: TEMPO_1 }]).temas, 1, 'digitou e mandou foto: vale o que digitou');
});

test('o «total» do registro é o número de temas que a regra conhece (uma conversa com os três responde TOTAL_DE_TEMAS)', () => {
  const r = jaRespondidoDaConversa([
    { role: 'assistant', content: 'Como posso ajudar?' },
    { role: 'user', content: 'Tenho dor lombar há três anos. Moro em Parauapebas. A dor atrapalha meu trabalho e não consigo dormir.' },
  ]);
  assert.equal(r.temas, TOTAL_DE_TEMAS);
});
