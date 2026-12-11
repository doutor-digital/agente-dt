/**
 * «A Sofia lê as notas da equipe», na RODADA: o que ela recebe quando a equipe deixou nota privada, a prova de que sem nota de gente o pedido é IDÊNTICO ao de antes (byte a byte),
 * e o que o registro do contexto anota (é com ele que se prova em produção). Dados todos inventados.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import type { ConversaLida } from './chatwoot-porta.js';
import { juntarFalas, novaMemoriaDaIa, notaDaTranscricao, rodarSofia, type Fala, type PortasDaIa } from './chatwoot-ia.js';
import { preambuloDoChatwoot, type ResultadoDaSofia } from './chatwoot-sofia.js';
import { enxergarOPaciente, type ResultadoDoEnxerga } from './chatwoot-enxerga-paciente.js';
import { ColetorDoContexto, type BancoDoRegistro } from './registro-do-contexto.js';
import { CABECALHO_DAS_NOTAS } from './chatwoot-notas-da-equipe.js';

const SLUG = 'doutor-hernia-parauapebas';
const M = { conversa: 12, caixa: 10, slug: SLUG, audios: [] as string[] };
/** sex 11/12/2026 17:30 em Parauapebas */
const AGORA = new Date('2026-12-11T20:30:00Z');
const seg = (iso: string): number => Math.floor(Date.parse(iso) / 1000);
const lida = (): ConversaLida => ({ id: 12, nome: 'Paciente Inventado', telefone: '+5500912345678', attrs: {}, etiquetas: [], grupo: false, interno: false });
const resposta = (): ResultadoDaSofia => ({ resposta: 'Resposta inventada.', acoes: [], pix: null, cartao: null, passouParaEquipe: false });
const SOFIA = { sender: { type: 'agent_bot', id: 9, name: 'Sofia' } };
const CONECTOR = { sender: { type: 'user', id: 2, name: 'Conector' } };
const BIANCA = { sender: { type: 'user', id: 4, name: 'Bianca Inventada' } };

const conversa = (extras: any[] = []) => [
  { id: 1, message_type: 0, private: false, content: 'oi, quero marcar', created_at: seg('2026-12-11T18:00:00Z') },
  { id: 2, message_type: 1, private: false, content: 'Oi! Sou a Sofia.', created_at: seg('2026-12-11T18:01:00Z'), ...SOFIA },
  ...extras,
  { id: 90, message_type: 0, private: false, content: 'pode ser amanhã?', created_at: seg('2026-12-11T20:00:00Z') },
];
const notaDaBianca = (content = 'Lig. 16:10 nao atendeu - Bianca', id = 50) => ({ id, message_type: 1, private: true, content, created_at: seg('2026-12-11T19:10:00Z'), ...BIANCA });
const notaDoConector = (content: string, id = 51) => ({ id, message_type: 1, private: true, content, created_at: seg('2026-12-11T19:11:00Z'), ...CONECTOR });

function bancoFalso() {
  const linhas: Array<Record<string, any>> = [];
  const banco: BancoDoRegistro = { contextoRegistro: { create: async ({ data }) => void linhas.push(data) } };
  return { banco, linhas };
}
const fonteDe = (linha: Record<string, any>, nome: string) => (linha.fontes as any[]).find((f) => f.fonte === nome);
const unidadeDoColetor = { unitId: 'u-notas', slug: SLUG, canal: 'chatwoot' as const, chatwoot: { conta: null, caixa: 10, conversa: 12 } };
const gravou = () => new Promise((ok) => setImmediate(ok));

function portas(o: { mensagens?: any[]; contexto?: string | null; dono?: number | null | 'sem-porta'; coletor?: ColetorDoContexto; enxergar?: PortasDaIa['enxergarPaciente']; integracao?: number[] } = {}) {
  const pedidos: Array<Record<string, any>> = [];
  const falasRecebidas: Fala[][] = [];
  let perguntasDoDono = 0;
  const valorDoDono: number | null = typeof o.dono === 'number' ? o.dono : 2;
  const p: PortasDaIa = {
    estado: () => 'seco',
    unidade: async () => ({ id: 'u-notas', slug: SLUG, businessHoursTimezone: 'America/Belem' }) as unknown as Unit,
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
    hoje: () => '2026-12-11',
    agora: () => AGORA,
    ...(o.dono !== 'sem-porta' ? { donoDoToken: async () => { perguntasDoDono++; return valorDoDono; } } : {}),
    ...(o.contexto !== undefined ? { estadoDoContexto: () => 'ligado' as const, contextoDoPaciente: async () => o.contexto ?? null } : {}),
    ...(o.coletor ? { coletorDoContexto: () => o.coletor! } : {}),
    ...(o.enxergar ? { enxergarPaciente: o.enxergar } : {}),
  };
  return { p, pedidos, falasRecebidas, dono: () => perguntasDoDono };
}

const mem = (ids: number[] = []) => {
  const m = novaMemoriaDaIa();
  for (const i of ids) m.usuariosDaIntegracao.add(i);
  return m;
};

// ── sem nota de gente: nada muda ────────────────────────────────────────────────────────────────

test('SEM nota de gente o pedido à Sofia é IDÊNTICO ao da conversa sem nota nenhuma, byte a byte (só há notas do conector, do robô e do sistema)', async () => {
  const semNada = portas({ mensagens: conversa() });
  await rodarSofia(M, semNada.p, mem());
  const soSistema = portas({
    mensagens: conversa([
      notaDoConector('📅 Agenda da franquia: gravou data e hora'),
      notaDoConector(notaDaTranscricao('quero marcar'), 52),
      { id: 53, message_type: 1, private: true, content: 'registro do robô do CRM', created_at: seg('2026-12-11T19:12:00Z'), ...SOFIA },
      { id: 54, message_type: 1, private: true, content: '🙋 A Sofia passou esta conversa para você: pediu a equipe', created_at: seg('2026-12-11T19:13:00Z'), ...BIANCA },
      { id: 55, message_type: 1, private: true, content: 'nota sem remetente', created_at: seg('2026-12-11T19:14:00Z') },
    ]),
  });
  await rodarSofia(M, soSistema.p, mem());
  assert.equal(JSON.stringify(soSistema.pedidos), JSON.stringify(semNada.pedidos), 'o pedido inteiro, byte a byte');
  assert.equal(JSON.stringify(soSistema.falasRecebidas), JSON.stringify(semNada.falasRecebidas), 'as falas');
  assert.ok(!('contexto' in soSistema.pedidos[0]!), 'nenhum contexto novo no pedido');
});

test('o dono do token só é perguntado quando há nota de um usuário que pode ser gente (a maioria das conversas não tem nenhuma)', async () => {
  const semNada = portas({ mensagens: conversa() });
  await rodarSofia(M, semNada.p, mem());
  assert.equal(semNada.dono(), 0, 'sem nota de usuário nenhuma, nem pergunta');
  const soConector = portas({ mensagens: conversa([notaDoConector('📅 Agenda da franquia: gravou')]) });
  await rodarSofia(M, soConector.p, mem());
  assert.equal(soConector.dono(), 0, 'só o conector escreveu: nem pergunta');
  const passagem = portas({ mensagens: conversa([{ ...notaDaBianca('🙋 A Sofia passou esta conversa para você: pediu a equipe', 54) }]) });
  await rodarSofia(M, passagem.p, mem());
  assert.equal(passagem.dono(), 1, 'a passagem veio com o login de uma pessoa: pergunta uma vez e a barra é pelo texto');
  assert.ok(!('contexto' in passagem.pedidos[0]!));
});

test('o preâmbulo sem notas é o mesmo texto de sempre, byte a byte (o bloco só entra pelo campo «contexto»)', () => {
  const base = { modo: 'ligado' as const, unitNome: 'Clínica Inventada', telefone: '+5500912345678' };
  assert.equal(preambuloDoChatwoot({ ...base, contexto: null }), preambuloDoChatwoot(base));
});

// ── com nota de gente ───────────────────────────────────────────────────────────────────────────

test('a nota da Bianca chega à Sofia no pedido, com dia, hora e autor, e as FALAS (as que as travas leem) ficam como na base', async () => {
  const base = portas({ mensagens: conversa() });
  await rodarSofia(M, base.p, mem());
  const com = portas({ mensagens: conversa([notaDaBianca()]) });
  await rodarSofia(M, com.p, mem());
  const contexto = com.pedidos[0]!.contexto as string;
  assert.ok(contexto.startsWith(CABECALHO_DAS_NOTAS));
  assert.ok(contexto.includes('- sex 11/12 16:10 · Bianca Inventada: Lig. 16:10 nao atendeu - Bianca'));
  assert.ok(contexto.includes('Agora, na clínica: sex 11/12 17:30.'));
  assert.deepEqual(com.falasRecebidas[0], base.falasRecebidas[0], 'a nota não vira fala nenhuma');
  const { contexto: _, ...resto } = com.pedidos[0]!;
  assert.equal(JSON.stringify(resto), JSON.stringify(base.pedidos[0]), 'o resto do pedido não muda');
  // e é o que o modelo lê de verdade: o preâmbulo da rodada leva o bloco
  const preambulo = preambuloDoChatwoot({ modo: 'ligado', unitNome: 'Clínica Inventada', telefone: '+5500912345678', contexto });
  assert.ok(preambulo.endsWith(contexto));
});

test('o bloco vem DEPOIS do contexto do paciente e do «enxerga» (primeiro o que já havia)', async () => {
  const enxerga: ResultadoDoEnxerga = { falasDoModelo: null, bloco: '# FRANQUIA INVENTADA', fontes: [], medida: { lidas: 4, paginasAntigas: 0, juntas: 3, enviadas: 3, caracteres: 10, rotuladas: 0, franquia: 'sem_cadastro', ms: 1 } };
  const { p, pedidos } = portas({ mensagens: conversa([notaDaBianca()]), contexto: '# CONTEXTO INVENTADO', enxergar: async () => enxerga });
  await rodarSofia(M, p, mem());
  const c = pedidos[0]!.contexto as string;
  assert.ok(c.startsWith('# CONTEXTO INVENTADO\n\n# FRANQUIA INVENTADA\n\n' + CABECALHO_DAS_NOTAS), c.slice(0, 120));
});

test('com o «enxerga» ligado a nota que está numa página ANTIGA também entra (as mensagens lidas dele valem)', async () => {
  const antigas = [{ ...notaDaBianca('ele vai pensar até sexta, não insistir', 40), created_at: seg('2026-12-09T15:00:00Z') }];
  const pagina1 = conversa();
  const { p, pedidos } = portas({
    mensagens: pagina1,
    enxergar: (a) => enxergarOPaciente({ juntarFalas, paginaAntes: async () => antigas, franquia: async () => ({ tipo: 'sem_cadastro', idadeS: 0 }) }, { unit: a.unit, conversa: a.conversa, telefone: a.lida.telefone, mensagens: Array.from({ length: 20 }, (_, i) => ({ ...pagina1[i % pagina1.length]!, id: 100 + i })) }),
  });
  await rodarSofia(M, p, mem());
  assert.ok((pedidos[0]!.contexto as string).includes('ele vai pensar até sexta, não insistir'));
  assert.ok((pedidos[0]!.contexto as string).includes('qua 09/12 12:00 · Bianca Inventada'), '15:00 UTC = 12:00 em Parauapebas');
});

test('o dono do token (o conector de uma conta própria, id diferente de 2) fica de fora; a integração que já falou também', async () => {
  const msgs = conversa([notaDaBianca('combinado com o paciente: terça às 9h'), { ...notaDaBianca('nota do conector de outra conta', 61), sender: { type: 'user', id: 7, name: 'Conector B' } }, { ...notaDaBianca('nota de quem a integração já usou', 62), sender: { type: 'user', id: 8, name: 'Integração' } }]);
  const { p, pedidos } = portas({ mensagens: msgs, dono: 7 });
  await rodarSofia(M, p, mem([8]));
  const c = pedidos[0]!.contexto as string;
  assert.ok(c.includes('combinado com o paciente: terça às 9h'));
  assert.ok(!c.includes('nota do conector de outra conta'));
  assert.ok(!c.includes('nota de quem a integração já usou'));
});

test('porta SEM `donoDoToken` (as de teste): vale o caminho de reserva e a nota de gente entra', async () => {
  const { p, pedidos } = portas({ mensagens: conversa([notaDaBianca()]), dono: 'sem-porta' });
  await rodarSofia(M, p, mem());
  assert.ok((pedidos[0]!.contexto as string).includes('Lig. 16:10 nao atendeu - Bianca'));
});

test('o perfil do dono do token que LANÇA não derruba a rodada: a Sofia responde e a nota de gente entra pelo caminho de reserva', async () => {
  const { p, pedidos } = portas({ mensagens: conversa([notaDaBianca()]) });
  p.donoDoToken = async () => { throw new Error('perfil caiu'); };
  const d = await rodarSofia(M, p, mem());
  assert.equal(d, 'nota', 'a Sofia respondeu');
  assert.ok((pedidos[0]!.contexto as string).includes('Lig. 16:10 nao atendeu - Bianca'));
});

// ── o registro ──────────────────────────────────────────────────────────────────────────────────

test('REGISTRO: a fonte «notas_da_equipe» diz quantas notas entraram e quantas havia (é a prova em produção)', async () => {
  const { banco, linhas } = bancoFalso();
  const coletor = new ColetorDoContexto(unidadeDoColetor, { banco });
  const { p } = portas({ mensagens: conversa([notaDaBianca(), notaDoConector('📅 Agenda da franquia: gravou')]), coletor });
  await rodarSofia(M, p, mem());
  await gravou();
  const f = fonteDe(linhas[0]!, 'notas_da_equipe');
  assert.equal(f.situacao, 'usada');
  assert.equal(f.quantidade, 1, 'entrou 1: a do conector não conta');
  assert.equal(f.total_disponivel, 1);
  assert.equal(f.detalhe, null);
  assert.ok(!JSON.stringify(linhas[0]).includes('Lig. 16:10'), 'o registro não guarda o texto da nota');
  assert.ok(!JSON.stringify(linhas[0]).includes('Bianca'), 'nem o nome de quem escreveu');
});

test('REGISTRO: conversa sem nota de gente anota «vazia» com 0; mais notas do que cabem anota «cortada» com o total', async () => {
  const a = bancoFalso();
  const vazia = portas({ mensagens: conversa(), coletor: new ColetorDoContexto(unidadeDoColetor, { banco: a.banco }) });
  await rodarSofia(M, vazia.p, mem());
  await gravou();
  assert.deepEqual({ s: fonteDe(a.linhas[0]!, 'notas_da_equipe').situacao, q: fonteDe(a.linhas[0]!, 'notas_da_equipe').quantidade }, { s: 'vazia', q: 0 });

  const b = bancoFalso();
  const muitas = Array.from({ length: 12 }, (_, i) => ({ ...notaDaBianca(`combinado ${i + 1}`, 200 + i), created_at: seg(`2026-12-10T${String(10 + i).padStart(2, '0')}:00:00Z`) }));
  const cheia = portas({ mensagens: conversa(muitas), coletor: new ColetorDoContexto(unidadeDoColetor, { banco: b.banco }) });
  await rodarSofia(M, cheia.p, mem());
  await gravou();
  const f = fonteDe(b.linhas[0]!, 'notas_da_equipe');
  assert.deepEqual({ s: f.situacao, q: f.quantidade, t: f.total_disponivel, d: f.detalhe }, { s: 'cortada', q: 10, t: 12, d: 'teto_de_notas' });
  const c = cheia.pedidos[0]!.contexto as string;
  assert.ok(!c.includes('combinado 1\n') && !c.includes('combinado 2\n') && c.includes('combinado 12'), 'ficam as 10 mais novas');
});

test('sem o registro ligado (sem coletor) a rodada entrega as notas do mesmo jeito e não anota nada', async () => {
  const { p, pedidos } = portas({ mensagens: conversa([notaDaBianca()]) });
  await rodarSofia(M, p, mem());
  assert.ok((pedidos[0]!.contexto as string).includes('Lig. 16:10'));
  assert.ok(!('coletor' in pedidos[0]!));
});

test('quem abre uma nota com «⏳» não perde as outras notas dela (o id deduzido do prefixo não vale com o dono do token conhecido)', async () => {
  const msgs = conversa([notaDaBianca('⏳ aguardando retorno do paciente até sexta', 70), notaDaBianca('Lig. 16:10 nao atendeu - Bianca', 71)]);
  const { p, pedidos } = portas({ mensagens: msgs });
  await rodarSofia(M, p, mem());
  const c = pedidos[0]!.contexto as string;
  assert.ok(c.includes('aguardando retorno do paciente até sexta'));
  assert.ok(c.includes('Lig. 16:10 nao atendeu - Bianca'));
});
