/**
 * Chave `chatwoot-nota-ia`, na RODADA da Sofia do CRM: ligada, só a nota «IA:» chega ao modelo (no bloco do recado) e a leitura de todas as notas sai de cena; desligada, o pedido é
 * IDÊNTICO ao de antes, byte a byte; a nota nunca vira fala; a transcrição do áudio segue como hoje; o registro do contexto anota a fonte nova. Dados todos inventados.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import type { ConversaLida } from './chatwoot-porta.js';
import { MARCA_TRANSCRICAO, novaMemoriaDaIa, notaDaTranscricao, rodarSofia, type Fala, type PortasDaIa } from './chatwoot-ia.js';
import { preambuloDoChatwoot, type ResultadoDaSofia } from './chatwoot-sofia.js';
import { ColetorDoContexto, type BancoDoRegistro } from './registro-do-contexto.js';
import { CABECALHO_DAS_NOTAS } from './chatwoot-notas-da-equipe.js';
import { CABECALHO_DO_RECADO } from './chatwoot-nota-ia.js';

const SLUG = 'doutor-hernia-parauapebas';
const M = { conversa: 12, caixa: 10, slug: SLUG, audios: [] as string[] };
/** ter 15/12/2026 17:30 em Parauapebas */
const AGORA = new Date('2026-12-15T20:30:00Z');
const seg = (iso: string): number => Math.floor(Date.parse(iso) / 1000);
const lida = (): ConversaLida => ({ id: 12, nome: 'Paciente Inventado', telefone: '+5500912345678', attrs: {}, etiquetas: [], grupo: false, interno: false });
const resposta = (): ResultadoDaSofia => ({ resposta: 'Resposta inventada.', acoes: [], pix: null, cartao: null, passouParaEquipe: false });
const SOFIA = { sender: { type: 'agent_bot', id: 9, name: 'Sofia' } };
const CONECTOR = { sender: { type: 'user', id: 2, name: 'Conector' } };
const BIANCA = { sender: { type: 'user', id: 4, name: 'Bianca Inventada' } };

const conversa = (extras: any[] = []) => [
  { id: 1, message_type: 0, private: false, content: 'oi, quero marcar', created_at: seg('2026-12-15T18:00:00Z') },
  { id: 2, message_type: 1, private: false, content: 'Oi! Sou a Sofia.', created_at: seg('2026-12-15T18:01:00Z'), ...SOFIA },
  ...extras,
  { id: 90, message_type: 0, private: false, content: 'pode ser amanhã?', created_at: seg('2026-12-15T20:00:00Z') },
];
const nota = (content: string, id = 50, quando = '2026-12-15T19:10:00Z') => ({ id, message_type: 1, private: true, content, created_at: seg(quando), ...BIANCA });
const SEM_MARCA = 'Lig. 16:10 nao atendeu - Bianca';
const COM_MARCA = 'IA: ele prefere falar à tarde, não insistir de manhã';

function bancoFalso() {
  const linhas: Array<Record<string, any>> = [];
  const banco: BancoDoRegistro = { contextoRegistro: { create: async ({ data }) => void linhas.push(data) } };
  return { banco, linhas };
}
const fonteDe = (linha: Record<string, any>, nome: string) => (linha.fontes as any[]).find((f) => f.fonte === nome);
const unidadeDoColetor = { unitId: 'u-nota-ia', slug: SLUG, canal: 'chatwoot' as const, chatwoot: { conta: null, caixa: 10, conversa: 12 } };
const gravou = () => new Promise((ok) => setImmediate(ok));

/** `chave`: o que a porta responde para `notaIaLigada` (undefined = a porta nem existe, como nos testes antigos) */
function portas(o: { mensagens?: any[]; chave?: boolean; coletor?: ColetorDoContexto } = {}) {
  const pedidos: Array<Record<string, any>> = [];
  const falasRecebidas: Fala[][] = [];
  const perguntasDaChave: string[] = [];
  const p: PortasDaIa = {
    estado: () => 'seco',
    unidade: async () => ({ id: 'u-nota-ia', slug: SLUG, businessHoursTimezone: 'America/Belem' }) as unknown as Unit,
    mensagens: async () => o.mensagens ?? conversa(),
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
    hoje: () => '2026-12-15',
    agora: () => AGORA,
    donoDoToken: async () => 2,
    ...(o.chave !== undefined ? { notaIaLigada: (slug: string) => { perguntasDaChave.push(slug); return o.chave === true; } } : {}),
    ...(o.coletor ? { coletorDoContexto: () => o.coletor! } : {}),
  };
  return { p, pedidos, falasRecebidas, perguntasDaChave };
}
const mem = () => novaMemoriaDaIa();

// ── DESLIGADA: nada muda ─────────────────────────────────────────────────────────────────────────

test('chave DESLIGADA (a porta diz false) ou AUSENTE: o pedido é IDÊNTICO ao de antes, byte a byte, com a nota sem marca entrando como sempre (todas as notas de gente)', async () => {
  const msgs = conversa([nota(SEM_MARCA), nota(COM_MARCA, 51, '2026-12-15T19:20:00Z')]);
  const ausente = portas({ mensagens: msgs });
  await rodarSofia(M, ausente.p, mem());
  const desligada = portas({ mensagens: msgs, chave: false });
  await rodarSofia(M, desligada.p, mem());
  assert.equal(JSON.stringify(desligada.pedidos), JSON.stringify(ausente.pedidos), 'o pedido inteiro, byte a byte');
  const c = desligada.pedidos[0]!.contexto as string;
  assert.ok(c.startsWith(CABECALHO_DAS_NOTAS), 'a leitura de sempre');
  assert.ok(c.includes(SEM_MARCA), 'a nota sem marca segue entrando');
  assert.ok(c.includes('ele prefere falar à tarde'), 'a marcada também (é nota de gente)');
  assert.ok(!c.includes(CABECALHO_DO_RECADO), 'sem o bloco novo');
  assert.deepEqual(desligada.perguntasDaChave, [SLUG], 'a porta foi perguntada pela UNIDADE da conversa');
});

// ── LIGADA: só a nota «IA:» ──────────────────────────────────────────────────────────────────────

test('chave LIGADA: a nota SEM «IA:» NÃO entra; a «IA:» entra no bloco do recado, sem a marca, e o bloco antigo de notas some', async () => {
  const { p, pedidos } = portas({ mensagens: conversa([nota(SEM_MARCA), nota(COM_MARCA, 51, '2026-12-15T19:20:00Z')]), chave: true });
  await rodarSofia(M, p, mem());
  const c = pedidos[0]!.contexto as string;
  assert.ok(c.startsWith(CABECALHO_DO_RECADO));
  assert.ok(c.includes('- ter 15/12 16:20 · Bianca Inventada: ele prefere falar à tarde, não insistir de manhã'));
  assert.ok(!c.includes('IA: ele prefere'), 'a marca não vai ao modelo');
  assert.ok(!c.includes(SEM_MARCA), 'a nota sem marca fica invisível');
  assert.ok(!c.includes(CABECALHO_DAS_NOTAS), 'a leitura de todas as notas saiu de cena');
});

test('chave LIGADA, só nota sem marca: o pedido é IDÊNTICO ao da conversa sem nota nenhuma (nada de contexto)', async () => {
  const semNada = portas({ mensagens: conversa(), chave: true });
  await rodarSofia(M, semNada.p, mem());
  const soSemMarca = portas({ mensagens: conversa([nota(SEM_MARCA), nota('combinado: terça às 9h', 52)]), chave: true });
  await rodarSofia(M, soSemMarca.p, mem());
  assert.equal(JSON.stringify(soSemMarca.pedidos), JSON.stringify(semNada.pedidos), 'byte a byte');
  assert.ok(!('contexto' in soSemMarca.pedidos[0]!));
});

test('chave LIGADA, «ia:» minúsculo entra; o conector e o robô com «IA:» não entram', async () => {
  const { p, pedidos } = portas({
    mensagens: conversa([
      nota('ia: minúsculo vale', 51),
      { ...nota('IA: do conector não vale', 52), ...CONECTOR },
      { ...nota('IA: do robô não vale', 53), ...SOFIA },
    ]),
    chave: true,
  });
  await rodarSofia(M, p, mem());
  const c = pedidos[0]!.contexto as string;
  assert.ok(c.includes('minúsculo vale'));
  assert.ok(!c.includes('do conector') && !c.includes('do robô'));
});

test('a nota NUNCA vira fala: as falas que a Sofia e as travas leem são as mesmas com e sem a nota «IA:»', async () => {
  const sem = portas({ mensagens: conversa(), chave: true });
  await rodarSofia(M, sem.p, mem());
  const com = portas({ mensagens: conversa([nota(COM_MARCA)]), chave: true });
  await rodarSofia(M, com.p, mem());
  assert.deepEqual(com.falasRecebidas[0], sem.falasRecebidas[0], 'nem do paciente nem da clínica');
  assert.ok(!JSON.stringify(com.falasRecebidas).includes('ele prefere falar'), 'o texto da nota não está em fala nenhuma');
  const { contexto: _, ...resto } = com.pedidos[0]!;
  assert.equal(JSON.stringify(resto), JSON.stringify(sem.pedidos[0]), 'o resto do pedido não muda');
  // e é o que o modelo lê de verdade: o preâmbulo leva o bloco, no fim do contexto
  const contexto = com.pedidos[0]!.contexto as string;
  assert.ok(preambuloDoChatwoot({ modo: 'ligado', unitNome: 'Clínica Inventada', telefone: '+5500912345678', contexto }).includes(contexto));
});

test('TETO na rodada: 7 notas «IA:» → só as 5 mais novas chegam ao modelo', async () => {
  const sete = Array.from({ length: 7 }, (_, i) => nota(`IA: recado número ${i + 1}`, 100 + i, `2026-12-15T1${i}:00:00Z`));
  const { p, pedidos } = portas({ mensagens: conversa(sete), chave: true });
  await rodarSofia(M, p, mem());
  const c = pedidos[0]!.contexto as string;
  assert.equal((c.match(/recado número/g) ?? []).length, 5);
  assert.ok(!c.includes('recado número 1\n') && !c.includes('recado número 2\n'), 'as duas mais antigas ficaram de fora');
  assert.ok(c.includes('recado número 7'));
});

test('a TRANSCRIÇÃO do áudio segue como hoje com a chave ligada: a fala do paciente leva a transcrição, e a nota de transcrição não vira recado', async () => {
  const audio = { id: 7, message_type: 0, private: false, content: '', attachments: [{ file_type: 'audio' }], created_at: seg('2026-12-15T19:00:00Z') };
  const transcricao = { id: 8, message_type: 1, private: true, content: notaDaTranscricao('quero consulta na quinta'), content_attributes: { [MARCA_TRANSCRICAO]: 7 }, created_at: seg('2026-12-15T19:00:30Z'), ...BIANCA };
  const msgs = [{ id: 1, message_type: 0, private: false, content: 'oi', created_at: seg('2026-12-15T18:00:00Z') }, audio, transcricao, nota(COM_MARCA, 51), { id: 90, message_type: 0, private: false, content: 'pode ser?', created_at: seg('2026-12-15T20:00:00Z') }];
  const ligada = portas({ mensagens: msgs, chave: true });
  await rodarSofia(M, ligada.p, mem());
  const desligada = portas({ mensagens: msgs, chave: false });
  await rodarSofia(M, desligada.p, mem());
  assert.deepEqual(ligada.falasRecebidas[0], desligada.falasRecebidas[0], 'as falas, com a transcrição, são as mesmas ligada ou desligada');
  assert.ok(JSON.stringify(ligada.falasRecebidas[0]).includes('quero consulta na quinta'), 'a transcrição segue na fala do paciente');
  const c = ligada.pedidos[0]!.contexto as string;
  assert.ok(!c.includes('quero consulta na quinta'), 'a transcrição não entra no recado');
  assert.ok(c.includes('ele prefere falar à tarde'));
});

// ── o registro ───────────────────────────────────────────────────────────────────────────────────

test('REGISTRO ligada: nota_marcada_ia «usada» (quantas entraram e quantas havia) e notas_da_equipe «desligada»; nunca o texto', async () => {
  const { banco, linhas } = bancoFalso();
  const coletor = new ColetorDoContexto(unidadeDoColetor, { banco });
  const { p } = portas({ mensagens: conversa([nota(SEM_MARCA), nota(COM_MARCA, 51)]), chave: true, coletor });
  await rodarSofia(M, p, mem());
  await gravou();
  const f = fonteDe(linhas[0]!, 'nota_marcada_ia');
  assert.equal(f.situacao, 'usada');
  assert.equal(f.quantidade, 1);
  assert.equal(f.total_disponivel, 1);
  assert.equal(fonteDe(linhas[0]!, 'notas_da_equipe').situacao, 'desligada');
  assert.ok(!JSON.stringify(linhas[0]).includes('ele prefere'), 'o registro não guarda o texto da nota');
  assert.ok(!JSON.stringify(linhas[0]).includes('Bianca'), 'nem o nome de quem escreveu');
});

test('REGISTRO ligada sem nota marcada: nota_marcada_ia «vazia» (a prova de que a leitura rodou e não achou)', async () => {
  const { banco, linhas } = bancoFalso();
  const coletor = new ColetorDoContexto(unidadeDoColetor, { banco });
  const { p } = portas({ mensagens: conversa([nota(SEM_MARCA)]), chave: true, coletor });
  await rodarSofia(M, p, mem());
  await gravou();
  const f = fonteDe(linhas[0]!, 'nota_marcada_ia');
  assert.equal(f.situacao, 'vazia');
  assert.equal(f.quantidade, 0);
});

test('REGISTRO desligada: nota_marcada_ia «desligada» e notas_da_equipe como sempre; porta ausente: a fonte nova nem aparece', async () => {
  const a = bancoFalso();
  const { p } = portas({ mensagens: conversa([nota(SEM_MARCA)]), chave: false, coletor: new ColetorDoContexto(unidadeDoColetor, { banco: a.banco }) });
  await rodarSofia(M, p, mem());
  await gravou();
  assert.equal(fonteDe(a.linhas[0]!, 'nota_marcada_ia').situacao, 'desligada');
  assert.equal(fonteDe(a.linhas[0]!, 'notas_da_equipe').situacao, 'usada');
  const b = bancoFalso();
  const sem = portas({ mensagens: conversa([nota(SEM_MARCA)]), coletor: new ColetorDoContexto(unidadeDoColetor, { banco: b.banco }) });
  await rodarSofia(M, sem.p, mem());
  await gravou();
  assert.equal(fonteDe(b.linhas[0]!, 'nota_marcada_ia'), undefined);
});
