/**
 * «Sofia só equipe» POR CAIXA (`unit_chatwoot_caixa.sofia_so_equipe`): a Sofia não responde paciente na caixa marcada — não abre o atendimento, não põe `sofia-atendendo`,
 * não agenda a rodada e `rodarSofia` cala sem chamar o modelo —, mas a caixa NÃO sai de nenhum mapa (régua, demora, vigia…) e a transcrição do áudio e a leitura de foto/PDF seguem.
 * A caixa sem a marca fica IGUAL. Números de caixa e ids de conversa abaixo são inventados.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Unit } from '@prisma/client';
import {
  aplicarConfigs,
  automacaoNaCaixa,
  caixasDaAutomacao,
  caixasSoEquipeCarregadas,
  CAIXAS_CAPI,
  CAIXAS_CLOUD,
  CAIXAS_REGUA,
  configDaLinha,
  GERENTE_DA_CAIXA,
  INSTANCIA_CAIXA,
  META_AGENDAMENTOS_POR_CAIXA,
  problemasDaConfig,
  sofiaSoEquipeNaCaixa,
  SEMENTE_PARAUAPEBAS,
  type ConfigChatwootUnidade,
  type LinhaDoBanco,
} from './chatwoot-unidades.js';
import { aoChegar, ESPERA_SOFIA_MS, mensagemDoPaciente, novaMemoriaDaIa, rodarSofia, type PortasDaIa } from './chatwoot-ia.js';
import type { ConversaLida } from './chatwoot-porta.js';
import { unidadesDaRetomada } from './chatwoot-sofia-retomada-worker.js';
import { unidadesDaEspera } from './chatwoot-espera-perdida-worker.js';
import { DESFECHOS } from './sofia-registro.js';

const SLUG = SEMENTE_PARAUAPEBAS.slug;

/** a semente de Parauapebas com a caixa 2 marcada (ou não) e, se pedido, uma caixa com lista de automações ao lado */
const comMarca = (soEquipe: boolean, extra: ConfigChatwootUnidade['caixas'] = []): ConfigChatwootUnidade => ({
  ...SEMENTE_PARAUAPEBAS,
  caixas: [...SEMENTE_PARAUAPEBAS.caixas.map((c) => (c.id === 2 && soEquipe ? { ...c, soEquipe: true } : c)), ...extra],
});

afterEach(() => aplicarConfigs([SEMENTE_PARAUAPEBAS]));

const mapas = () =>
  JSON.stringify({
    regua: CAIXAS_REGUA,
    cloud: [...CAIXAS_CLOUD].sort(),
    capi: CAIXAS_CAPI,
    gerente: GERENTE_DA_CAIXA,
    meta: META_AGENDAMENTOS_POR_CAIXA,
    instancia: INSTANCIA_CAIXA,
    sofia: caixasDaAutomacao('chatwoot-ia'),
    demora: caixasDaAutomacao('chatwoot-demora'),
  });

// ── a configuração ───────────────────────────────────────────────────────────────────────────────

test('config: a marca vale só na caixa marcada; sem a marca (ou false) nada muda para ninguém', () => {
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  assert.equal(sofiaSoEquipeNaCaixa(2), false);
  assert.deepEqual(caixasSoEquipeCarregadas(), []);
  const semMarca = mapas();

  aplicarConfigs([comMarca(true)]);
  assert.equal(sofiaSoEquipeNaCaixa(2), true);
  assert.equal(sofiaSoEquipeNaCaixa(3), false, 'a caixa vizinha não herda');
  assert.equal(sofiaSoEquipeNaCaixa(4), false);
  assert.equal(sofiaSoEquipeNaCaixa(999), false, 'caixa de ninguém');
  assert.deepEqual(caixasSoEquipeCarregadas(), [2]);

  aplicarConfigs([comMarca(false)]);
  assert.equal(sofiaSoEquipeNaCaixa(2), false);
  assert.equal(mapas(), semMarca, 'marca false = os mesmos mapas, byte a byte');
});

test('config: a caixa só equipe NÃO sai de nenhum mapa (régua, demora, CAPI, agenda, instância, Sofia) — é o que a distingue da lista de automações', () => {
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  const antes = mapas();
  aplicarConfigs([comMarca(true)]);
  assert.equal(mapas(), antes, 'os mapas são IDÊNTICOS: a marca não mexe em nenhum deles');
  assert.equal(CAIXAS_REGUA[2], SLUG, 'régua, rotinas, vigia, demora, tarefas, avisos e agenda leem este mapa');
  assert.equal(META_AGENDAMENTOS_POR_CAIXA[2], SEMENTE_PARAUAPEBAS.metaAgendamentosDia);
  assert.equal(INSTANCIA_CAIXA['parauapebas-unidade'], 2);
  assert.equal(caixasDaAutomacao('chatwoot-ia')[2], SLUG, 'a chegada (transcrição, leitura de anexo) segue entrando por este mapa');
  assert.equal(automacaoNaCaixa(2, 'chatwoot-demora'), true);
  assert.equal(automacaoNaCaixa(2, 'chatwoot-regua'), true);
  // e a webhook segue reconhecendo a mensagem do paciente na caixa
  const corpo = { event: 'message_created', message_type: 'incoming', private: false, id: 7, conversation: { id: 12, inbox_id: 2 }, sender: { identifier: '5594999990000@s.whatsapp.net' }, attachments: [] };
  assert.equal(mensagemDoPaciente(corpo)?.caixa, 2);
});

test('config: marca em caixa de histórico não vale (essa caixa não fala com paciente); só `true` de verdade marca', () => {
  aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas: SEMENTE_PARAUAPEBAS.caixas.map((c) => (c.id === 4 ? { ...c, soEquipe: true } : c)) }]);
  assert.equal(sofiaSoEquipeNaCaixa(4), false);
  assert.deepEqual(problemasDaConfig(comMarca(true)), [], 'a marca não é «problema» da configuração');
  aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas: SEMENTE_PARAUAPEBAS.caixas.map((c) => (c.id === 2 ? { ...c, soEquipe: 'sim' as unknown as boolean } : c)) }]);
  assert.equal(sofiaSoEquipeNaCaixa(2), false, 'valor que não é o boolean true não marca');
});

test('do banco: a coluna sofia_so_equipe=true vira a caixa só equipe; false, NULL ou ausente deixam a caixa IDÊNTICA à de antes', () => {
  const base = { ...SEMENTE_PARAUAPEBAS, unitId: 'u1', unit: { slug: SLUG } } as unknown as LinhaDoBanco;
  const doBanco = (c2: Record<string, unknown>) => configDaLinha({ ...base, caixas: [{ caixaId: 2, tipo: 'evolution', instanciaEvolution: 'parauapebas-unidade', ...c2 }, { caixaId: 3, tipo: 'cloud', instanciaEvolution: null }] });

  const marcada = doBanco({ sofiaSoEquipe: true });
  assert.equal(marcada.caixas[0]!.soEquipe, true);
  assert.equal('soEquipe' in marcada.caixas[1]!, false, 'a outra caixa não ganha a chave');

  const sem = doBanco({});
  for (const valor of [false, null, undefined, 'true', 1]) {
    const c = doBanco({ sofiaSoEquipe: valor });
    assert.deepEqual(c, sem, `sofia_so_equipe=${String(valor)}: a configuração é a mesma de antes da coluna`);
    assert.equal('soEquipe' in c.caixas[0]!, false);
  }
  aplicarConfigs([marcada]);
  assert.deepEqual(caixasSoEquipeCarregadas(), [2]);
  assert.equal(CAIXAS_REGUA[2], SLUG);
});

test('a migration é aditiva e repetível: 1 coluna boolean NOT NULL com padrão false, sem mexer em linha existente', () => {
  const aqui = dirname(fileURLToPath(import.meta.url));
  const sql = readFileSync(join(aqui, '../../prisma/migrations/20261210150000_caixa_sofia_so_equipe/migration.sql'), 'utf8');
  const comandos = sql.split('\n').filter((l) => !l.trim().startsWith('--') && l.trim());
  assert.deepEqual(comandos, ['ALTER TABLE "unit_chatwoot_caixa" ADD COLUMN IF NOT EXISTS "sofia_so_equipe" BOOLEAN NOT NULL DEFAULT false;']);
  assert.ok(!/\b(UPDATE|DELETE|DROP|INSERT)\b/i.test(comandos.join(' ')));
  const schema = readFileSync(join(aqui, '../../prisma/schema.prisma'), 'utf8');
  assert.match(schema, /sofiaSoEquipe\s+Boolean\s+@default\(false\)\s+@map\("sofia_so_equipe"\)/);
});

// ── a chegada e a rodada ─────────────────────────────────────────────────────────────────────────

function ambiente(o: { estado?: 'desligado' | 'seco' | 'ligado'; lerAnexo?: boolean } = {}) {
  const notas: Array<{ texto: string; marca?: Record<string, unknown> }> = [];
  const publicas: string[] = [];
  const agendados: Array<{ fn: () => void; ms: number; cancelado: boolean }> = [];
  const modelo: string[] = [];
  const comecadas: number[] = [];
  const encerradas: number[] = [];
  const abertas: number[] = [];
  const eventos: Array<{ tipo: string; nome?: string | null }> = [];
  const lidas: string[] = [];
  const p: PortasDaIa = {
    estado: () => o.estado ?? 'ligado',
    unidade: async () => ({ slug: SLUG }) as Unit,
    mensagens: async () => [{ id: 1, message_type: 0, private: false, content: 'oi, quanto custa?' }],
    nota: async (_c, texto, marca) => void notas.push({ texto, ...(marca ? { marca } : {}) }),
    publica: async (_c, t) => {
      publicas.push(t);
      return { usuario: 3 };
    },
    agendaReal: async () => [],
    passarParaEquipe: async () => {},
    transcrever: async () => 'dor no joelho',
    ...(o.lerAnexo === false
      ? {}
      : {
          lerAnexo: async (_u: Unit, url: string) => {
            lidas.push(url);
            return { texto: 'Ressonância da coluna lombar.', tipo: 'imagem' as const };
          },
        }),
    conversa: async () => ({ id: 12, nome: 'Maria', telefone: '+5594999990000', attrs: {}, etiquetas: [], grupo: false, interno: false }) as ConversaLida,
    cartaoNoKommo: async () => null,
    sofia: async () => {
      modelo.push('chamou o modelo');
      return { resposta: 'ok', acoes: [], pix: null, cartao: null, passouParaEquipe: false };
    },
    agendar: (fn, ms) => {
      const a = { fn, ms, cancelado: false };
      agendados.push(a);
      return a;
    },
    cancelar: (t) => {
      (t as { cancelado: boolean }).cancelado = true;
    },
    hoje: () => '2026-12-10',
    comecarAtendimento: async (conversa) => void comecadas.push(conversa),
    encerrarAtendimento: async (conversa) => void encerradas.push(conversa),
    abrirParaEquipe: async (conversa) => void abertas.push(conversa),
    registrarEvento: async (e) => void eventos.push(e),
  };
  return { p, notas, publicas, agendados, modelo, comecadas, encerradas, abertas, eventos, lidas };
}
const M = { conversa: 12, caixa: 2, slug: SLUG, audios: [] as string[] };

test('chegada numa caixa só equipe: transcreve o áudio e lê o anexo, mas NÃO abre o atendimento, NÃO agenda a Sofia e tira a etiqueta', async () => {
  aplicarConfigs([comMarca(true)]);
  const a = ambiente();
  const mem = novaMemoriaDaIa();
  await aoChegar({ ...M, audios: ['https://x/a.ogg'], anexos: ['https://x/f.jpg'], mensagem: 9001 }, a.p, mem);
  await new Promise((r) => setImmediate(r)); // a etiqueta sai logo depois do anúncio, sem segurar a transcrição
  // continua igual
  assert.equal(a.notas.length, 2, 'a transcrição e a leitura da foto');
  assert.ok(a.notas[0]!.texto.includes('dor no joelho'), 'transcrição do áudio');
  assert.ok(a.notas[1]!.texto.includes('Ressonância da coluna lombar.'), 'leitura da imagem');
  assert.deepEqual(a.lidas, ['https://x/f.jpg']);
  // muda
  assert.deepEqual(a.comecadas, [], 'comecarAtendimento não roda: nada de «Abertas» nem etiqueta sofia-atendendo');
  assert.equal(a.agendados.length, 0, 'a Sofia não é agendada');
  assert.equal(mem.esperas.size, 0);
  assert.deepEqual(a.encerradas, [12], 'a etiqueta que sobrou de antes sai');
  assert.deepEqual(a.abertas, [12], 'a conversa vai para a equipe, como no ramo desligado');
  assert.deepEqual(a.publicas, []);
  assert.deepEqual(a.modelo, []);
});

test('chegada numa caixa SEM a marca: o de sempre — abre o atendimento e agenda a Sofia (60 s), sem anotar nada no Registro', async () => {
  aplicarConfigs([comMarca(false)]);
  const a = ambiente();
  const mem = novaMemoriaDaIa();
  await aoChegar({ ...M, audios: ['https://x/a.ogg'] }, a.p, mem);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(a.comecadas, [12]);
  assert.equal(a.agendados.length, 1);
  assert.equal(a.agendados[0]!.ms, ESPERA_SOFIA_MS);
  assert.deepEqual(a.encerradas, []);
  assert.deepEqual(a.abertas, []);
  assert.deepEqual(a.eventos, []);
});

test('Registro: «caixa-so-equipe» no máximo UMA vez por conversa por hora; outra conversa tem a sua; o nome tem texto para a equipe', async () => {
  aplicarConfigs([comMarca(true)]);
  const a = ambiente();
  const mem = novaMemoriaDaIa();
  await aoChegar(M, a.p, mem);
  await aoChegar(M, a.p, mem);
  await aoChegar(M, a.p, mem);
  assert.deepEqual(a.eventos.map((e) => [e.tipo, e.nome]), [['decisao', 'caixa-so-equipe']]);
  await aoChegar({ ...M, conversa: 13 }, a.p, mem);
  assert.equal(a.eventos.length, 2, 'outra conversa, outra linha');
  // passou uma hora: anota de novo
  const t = Date.now();
  const real = Date.now;
  try {
    Date.now = () => t + 3_600_001;
    await aoChegar(M, a.p, mem);
  } finally {
    Date.now = real;
  }
  assert.equal(a.eventos.length, 3);
  assert.ok(DESFECHOS['caixa-so-equipe'], 'a aba Registro tem o texto «por que não respondeu»');
  // falha ao gravar o Registro não atrapalha a chegada (a transcrição segue)
  const b = ambiente();
  b.p.registrarEvento = async () => {
    throw new Error('prisma fora');
  };
  await aoChegar({ ...M, audios: ['https://x/a.ogg'] }, b.p, novaMemoriaDaIa());
  assert.equal(b.notas.length, 1);
});

test('a marca chegou com um timer da Sofia já armado: o timer é cancelado e a rodada não dispara', async () => {
  aplicarConfigs([comMarca(false)]);
  const a = ambiente();
  const mem = novaMemoriaDaIa();
  await aoChegar(M, a.p, mem);
  assert.equal(a.agendados.length, 1);
  aplicarConfigs([comMarca(true)]); // o servidor releu o banco no meio
  await aoChegar(M, a.p, mem);
  assert.equal(a.agendados[0]!.cancelado, true);
  assert.equal(mem.esperas.size, 0);
  assert.equal(a.agendados.length, 1, 'nenhum timer novo');
});

test('unidade DESLIGADA numa caixa só equipe: vale o ramo de sempre (nenhuma transcrição, registro «unidade-pausada»)', async () => {
  aplicarConfigs([comMarca(true)]);
  const a = ambiente({ estado: 'desligado' });
  await aoChegar({ ...M, audios: ['https://x/a.ogg'] }, a.p, novaMemoriaDaIa());
  assert.equal(a.notas.length, 0);
  assert.deepEqual(a.eventos.map((e) => e.nome), ['unidade-pausada']);
});

test('rodarSofia numa caixa só equipe: cala SEM chamar o modelo, sem enviar, sem ler a conversa; tira a etiqueta (a defesa vale para o timer, a retomada e a espera perdida)', async () => {
  aplicarConfigs([comMarca(true)]);
  for (const estado of ['ligado', 'seco'] as const) {
    const a = ambiente({ estado });
    let leituras = 0;
    a.p.mensagens = async () => {
      leituras++;
      return [{ id: 1, message_type: 0, private: false, content: 'oi' }];
    };
    a.p.conversa = async () => {
      leituras++;
      return null;
    };
    const mem = novaMemoriaDaIa();
    assert.equal(await rodarSofia(M, a.p, mem), 'so-equipe', estado);
    assert.deepEqual(a.modelo, [], `${estado}: o modelo não é chamado`);
    assert.deepEqual(a.publicas, []);
    assert.deepEqual(a.notas, [], `${estado}: nem nota do seco`);
    assert.equal(leituras, 0, 'nem lê a conversa');
    assert.deepEqual(a.encerradas, [12]);
    assert.equal(mem.emAndamento.size, 0);
    assert.deepEqual(a.eventos, [], 'quem registra é a chegada (1 por hora), não cada rodada');
  }
});

test('rodarSofia SEM a marca: a rodada normal continua (o portão só calou a caixa marcada)', async () => {
  aplicarConfigs([comMarca(false)]);
  const a = ambiente({ estado: 'ligado' });
  const d = await rodarSofia(M, a.p, novaMemoriaDaIa());
  assert.notEqual(d, 'so-equipe');
  assert.deepEqual(a.modelo, ['chamou o modelo']);
  assert.equal(a.publicas.length, 1, 'a Sofia respondeu o paciente');
  // a caixa 3 (sem marca) ao lado da 2 (marcada) segue falando
  aplicarConfigs([comMarca(true)]);
  const b = ambiente({ estado: 'ligado' });
  assert.notEqual(await rodarSofia({ ...M, caixa: 3 }, b.p, novaMemoriaDaIa()), 'so-equipe');
  assert.equal(b.publicas.length, 1);
});

// ── quem chama a rodada por fora do timer ────────────────────────────────────────────────────────

test('retomada e espera perdida: a caixa só equipe não é candidata (e a vizinha sem marca continua)', () => {
  // a retomada só entra onde a caixa lista `chatwoot-sofia-retomada`: a caixa 2 não tem lista (roda tudo), então entra quando NÃO marcada
  aplicarConfigs([comMarca(false)]);
  assert.deepEqual(unidadesDaRetomada().map((u) => [u.slug, [...u.caixas].sort()]), [[SLUG, ['2', '3'].map(Number)]]);
  assert.deepEqual(unidadesDaEspera().map((u) => [u.slug, [...u.caixas].sort()]), [[SLUG, [2, 3]]]);
  aplicarConfigs([comMarca(true)]);
  assert.deepEqual(unidadesDaRetomada().map((u) => [u.slug, [...u.caixas]]), [[SLUG, [3]]]);
  assert.deepEqual(unidadesDaEspera().map((u) => [u.slug, [...u.caixas]]), [[SLUG, [3]]]);
  // unidade com só a caixa marcada: nem aparece na varredura
  aplicarConfigs([{ ...comMarca(true), caixas: [{ id: 2, tipo: 'evolution', instanciaEvolution: 'parauapebas-unidade', soEquipe: true }] }]);
  assert.deepEqual(unidadesDaRetomada(), []);
  assert.deepEqual(unidadesDaEspera(), []);
});

test('contraste: a MESMA entrada fala sem a marca e cala com ela (o portão é a única diferença)', async () => {
  // o portão lê `sofiaSoEquipeNaCaixa`: com a marca desfeita a MESMA entrada faz a Sofia falar e agendar
  aplicarConfigs([comMarca(false)]);
  const sem = ambiente();
  await aoChegar(M, sem.p, novaMemoriaDaIa());
  const d = await rodarSofia(M, sem.p, novaMemoriaDaIa());
  assert.equal(sem.agendados.length, 1);
  assert.notEqual(d, 'so-equipe');
  assert.equal(sem.publicas.length, 1);
  aplicarConfigs([comMarca(true)]);
  const com = ambiente();
  await aoChegar(M, com.p, novaMemoriaDaIa());
  assert.equal(await rodarSofia(M, com.p, novaMemoriaDaIa()), 'so-equipe');
  assert.equal(com.agendados.length + com.publicas.length + com.modelo.length + com.comecadas.length, 0);
});

test('a etiqueta só sai DEPOIS do anúncio (`depoisDe`): duas gravações de etiqueta ao mesmo tempo perdem uma', async () => {
  aplicarConfigs([comMarca(true)]);
  const a = ambiente();
  let soltar!: () => void;
  const anuncio = new Promise<void>((r) => (soltar = r));
  await aoChegar(M, a.p, novaMemoriaDaIa(), anuncio);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(a.encerradas, [], 'o anúncio ainda grava as etiquetas dele');
  soltar();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(a.encerradas, [12]);
  // o anúncio que falha não deixa a etiqueta da Sofia para sempre
  const b = ambiente();
  await aoChegar(M, b.p, novaMemoriaDaIa(), Promise.reject(new Error('anúncio falhou')));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(b.encerradas, [12]);
});

test('régua: a caixa só equipe segue na régua, mas a Sofia NÃO escreve a continuação ao paciente (vai o texto pronto); sem a marca, escreve', async () => {
  const antes = { ia: process.env.CHATWOOT_IA_SLUGS };
  process.env.CHATWOOT_IA_SLUGS = SLUG;
  try {
    const { portaDoCerebro } = await import('./chatwoot-um-cerebro-real.js');
    const porta = () => portaDoCerebro({ slug: SLUG, caixa: 2, ctx: {} as never, robos: async () => new Set<number>() });
    aplicarConfigs([comMarca(false)]);
    assert.equal(porta().sofiaPodeContinuar, true, 'sem a marca: a Sofia continua a conversa na janela de 24 h, como sempre');
    aplicarConfigs([comMarca(true)]);
    const p = porta();
    assert.equal(p.sofiaPodeContinuar, false);
    assert.equal(await p.continuar(12, 'pedido'), null, 'nem chega a pedir o texto ao modelo');
    assert.equal(CAIXAS_REGUA[2], SLUG, 'e a caixa segue no mapa da régua');
  } finally {
    if (antes.ia === undefined) delete process.env.CHATWOOT_IA_SLUGS;
    else process.env.CHATWOOT_IA_SLUGS = antes.ia;
  }
});
