/**
 * O rastro do turno da Sofia no CRM (`chatwoot-rastro-do-turno.ts`): o banco é falso (nada de rede). Dados inventados.
 * O que prova: o turno grava o trace e os passos do jeito que o Kommo grava (a conta da IA barata lê «IA da frente» em `execution_steps.title`),
 * sem texto de paciente, e QUALQUER falha de gravação deixa o turno como estava.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CANAL_DO_CRM,
  PRAZO_DE_ABRIR_MS,
  categoriaDoErro,
  RASTRO_NULO,
  criarAbridorDoBanco,
  decisaoDoTurno,
  quemRespondeuNoTurno,
  rastroDoTurnoLigado,
  type BancoDoRastro,
} from './chatwoot-rastro-do-turno.js';
import type { PassoDaFrente } from '../agent/ia-barata-na-frente.js';

type Passo = Parameters<BancoDoRastro['gravarPassos']>[0][number];
function bancoFalso(falha: Partial<Record<'criar' | 'passos' | 'fechar', boolean>> = {}) {
  const criados: Array<Parameters<BancoDoRastro['criarTrace']>[0]> = [];
  const passos: Passo[] = [];
  const fechados: Array<{ id: string; d: Parameters<BancoDoRastro['fecharTrace']>[1] }> = [];
  const banco: BancoDoRastro = {
    async criarTrace(d) {
      if (falha.criar) throw new Error('banco fora');
      criados.push(d);
    },
    async gravarPassos(p) {
      if (falha.passos) throw new Error('banco fora');
      passos.push(...p);
    },
    async fecharTrace(id, d) {
      if (falha.fechar) throw new Error('banco fora');
      fechados.push({ id, d });
    },
  };
  return { banco, criados, passos, fechados };
}

const PEDIDO = { traceId: 'cw-123-1700000000000', unit: { id: 'u-1', slug: 'doutor-hernia-teste' }, conversa: 123, caixa: 2, modo: 'ligado', continuacao: false };
const respondeu: PassoDaFrente = { kind: 'THINKING', title: '🪶 IA da frente (claude-haiku-5-5) respondeu', payload: { piloto: 'ia-barata-na-frente', modelo: 'claude-haiku-5-5', respondeu: true, ferramentas: [] }, latencyMs: 900 };
const subiu: PassoDaFrente = { kind: 'THINKING', title: '⬆️ IA da frente passou o turno ao modelo da unidade (claude-sonnet-5) — pediu agenda', payload: { piloto: 'ia-barata-na-frente', modelo: 'claude-haiku-5-5', respondeu: false, subiuPara: 'claude-sonnet-5', ferramenta: 'consultar_horarios', motivo: 'pediu agenda' }, latencyMs: 700 };
const RESULTADO = { resposta: 'Oi, tudo bem?', acoes: [{ tool: 'registrar_campo' }, { tool: 'registrar_campo' }, { tool: 'mover_etapa' }], passouParaEquipe: false };

test('abre o trace do canal «chatwoot», com a conversa e a conta, e a entrada SEM texto', async () => {
  const b = bancoFalso();
  const rastro = await criarAbridorDoBanco(b.banco)(PEDIDO);
  assert.equal(rastro.traceId, PEDIDO.traceId);
  assert.equal(b.criados.length, 1);
  const t = b.criados[0];
  assert.equal(t.id, PEDIDO.traceId);
  assert.equal(t.unitId, 'u-1');
  assert.equal(t.channel, CANAL_DO_CRM);
  assert.match(t.threadId, /^cw-[^-]+-123$/, 'conta + conversa');
  assert.ok(Number(t.leadId) >= 2_000_000_000, 'a chave sintética da conversa, fora da faixa do Kommo');
  assert.deepEqual(Object.keys(t.input as object).sort(), ['caixa', 'conta', 'continuacao', 'conversa', 'modo', 'origem', 'unidade']);
});

test('frente respondeu: grava o passo «🪶 IA da frente» como o Kommo e fecha com SUCCESS e a decisão em código', async () => {
  const b = bancoFalso();
  const rastro = await criarAbridorDoBanco(b.banco)(PEDIDO);
  rastro.passo(respondeu);
  rastro.meta({ model: 'claude-sonnet-5', iterations: 2, costUsd: 0.0123, totalLatencyMs: 2500 });
  await rastro.fechar({ resultado: RESULTADO });
  assert.equal(b.passos[0].title, respondeu.title, 'a conta da IA barata lê «IA da frente» no título');
  assert.equal((b.passos[0].payload as Record<string, unknown>).modelo, 'claude-haiku-5-5');
  assert.equal(b.passos[0].sequence, 1);
  const fim = b.passos[b.passos.length - 1];
  assert.equal(fim.kind, 'COMPLETED');
  const p = fim.payload as Record<string, unknown>;
  assert.equal(p.quem, 'frente');
  assert.equal(p.modeloDaFrente, 'claude-haiku-5-5');
  assert.equal(p.modeloDaUnidade, 'claude-sonnet-5');
  assert.deepEqual(p.ferramentas, ['registrar_campo', 'mover_etapa'], 'só os NOMES, sem repetir');
  assert.equal(b.fechados[0].d.status, 'SUCCESS');
  assert.equal(b.fechados[0].d.iaDecision, '__crm_respondeu__', 'a decisão é um código, nunca o texto da resposta');
  assert.ok(!JSON.stringify([b.passos, b.fechados]).includes('Oi, tudo bem'), 'o texto da resposta não vai ao banco');
});

test('frente subiu para o Sonnet: o passo «⬆️» com o motivo fica, e o resumo diz «subiu»', async () => {
  const b = bancoFalso();
  const rastro = await criarAbridorDoBanco(b.banco)(PEDIDO);
  rastro.passo(subiu);
  await rastro.fechar({ resultado: RESULTADO });
  assert.equal(b.passos[0].title, subiu.title);
  assert.equal((b.passos[0].payload as Record<string, unknown>).motivo, 'pediu agenda');
  assert.equal((b.passos[b.passos.length - 1].payload as Record<string, unknown>).quem, 'subiu');
});

test('sem frente (só o modelo da unidade): o resumo diz «unidade» e nenhum passo «IA da frente» é gravado', async () => {
  const b = bancoFalso();
  const rastro = await criarAbridorDoBanco(b.banco)(PEDIDO);
  await rastro.fechar({ resultado: RESULTADO });
  assert.equal(b.passos.length, 1);
  assert.ok(!b.passos.some((p) => p.title.includes('IA da frente')));
  assert.equal((b.passos[0].payload as Record<string, unknown>).quem, 'unidade');
});

test('erro e rodada sem resposta: FAILED, com a categoria (a mensagem do provedor não vai ao trace)', async () => {
  const b = bancoFalso();
  const r1 = await criarAbridorDoBanco(b.banco)(PEDIDO);
  await r1.fechar({ erro: new TypeError('nome Maria Silva telefone 5594999990000') });
  assert.equal(b.fechados[0].d.status, 'FAILED');
  assert.equal(b.fechados[0].d.errorMessage, 'TypeError');
  assert.equal(categoriaDoErro(new TypeError('x')), 'TypeError');
  assert.ok(!JSON.stringify(b.fechados).includes('Maria'));
  const r2 = await criarAbridorDoBanco(b.banco)({ ...PEDIDO, traceId: 'cw-123-2' });
  await r2.fechar({ resultado: null });
  assert.equal(b.fechados[1].d.status, 'FAILED');
  assert.equal(b.fechados[1].d.iaDecision, '__crm_rodada_falhou__');
  assert.equal(b.passos[b.passos.length - 1].kind, 'ERROR');
});

test('as decisões em código', () => {
  assert.equal(decisaoDoTurno(RESULTADO), '__crm_respondeu__');
  assert.equal(decisaoDoTurno({ ...RESULTADO, passouParaEquipe: true }), '__crm_passou_para_equipe__');
  assert.equal(decisaoDoTurno({ ...RESULTADO, precoSegurado: { valores: [1], texto: 'x' } }), '__crm_segurada__');
  assert.equal(decisaoDoTurno({ ...RESULTADO, semResposta: true }), '__crm_sem_resposta__');
  assert.equal(decisaoDoTurno(null), '__crm_rodada_falhou__');
  assert.equal(quemRespondeuNoTurno([respondeu, subiu]), 'subiu', 'uma volta que subiu e o turno é do modelo da unidade');
});

test('o banco falhando NUNCA derruba o turno: abrir devolve o rastro nulo; passos e fechar não lançam', async () => {
  const aberto = await criarAbridorDoBanco(bancoFalso({ criar: true }).banco)(PEDIDO);
  assert.equal(aberto, RASTRO_NULO);
  assert.equal(aberto.traceId, null, 'sem trace: llm_calls fica como sempre, sem trace_id');
  const b = bancoFalso({ passos: true, fechar: true });
  const rastro = await criarAbridorDoBanco(b.banco)(PEDIDO);
  rastro.passo(respondeu);
  await assert.doesNotReject(rastro.fechar({ resultado: RESULTADO }));
  await assert.doesNotReject(rastro.fechar({ erro: new Error('x') }), 'fechar duas vezes também não lança');
});

test('banco que PENDURA: abrir desiste no prazo e o turno segue sem rastro', async () => {
  const pendurado: BancoDoRastro = { criarTrace: () => new Promise(() => undefined), gravarPassos: async () => undefined, fecharTrace: async () => undefined };
  const t0 = Date.now();
  const rastro = await criarAbridorDoBanco(pendurado)(PEDIDO);
  assert.equal(rastro.traceId, null);
  assert.ok(Date.now() - t0 < 5000);
});

test('a chave de emergência: ligado por padrão; «desligado» apaga', () => {
  assert.equal(rastroDoTurnoLigado(undefined), true);
  assert.equal(rastroDoTurnoLigado(''), true);
  assert.equal(rastroDoTurnoLigado('desligado'), false);
  assert.equal(rastroDoTurnoLigado(' OFF '), false);
});

test('banco LENTO que entra depois do prazo: o turno segue sem ligar o custo, e o trace fecha com o desfecho REAL (não «sucesso» inventado)', async () => {
  const fechados: Array<{ id: string; iaDecision: string; status: string }> = [];
  const passos: Passo[] = [];
  let entrar: () => void = () => undefined;
  const lento: BancoDoRastro = {
    criarTrace: () => new Promise<void>((r) => (entrar = r)),
    gravarPassos: async (p) => void passos.push(...p),
    fecharTrace: async (id, d) => void fechados.push({ id, iaDecision: d.iaDecision, status: d.status }),
  };
  const rastro = await criarAbridorDoBanco(lento)(PEDIDO);
  assert.notEqual(rastro, RASTRO_NULO);
  assert.equal(rastro.traceId, null, 'sem trace_id nas chamadas ao modelo (o INSERT ainda não entrou)');
  rastro.passo(respondeu);
  const fim = rastro.fechar({ resultado: null }); // o turno FALHOU
  await new Promise((r) => setImmediate(r));
  assert.equal(fechados.length, 0, 'enquanto o INSERT não entra, nada é gravado');
  entrar();
  await fim;
  assert.deepEqual(fechados, [{ id: PEDIDO.traceId, iaDecision: '__crm_rodada_falhou__', status: 'FAILED' }]);
  assert.equal(passos[0].title, respondeu.title);
});

test('categoria do erro: prazo, status HTTP, código de rede ou classe; nunca a mensagem', () => {
  assert.equal(categoriaDoErro(Object.assign(new Error('x'), { name: 'TimeoutError' })), 'prazo_estourado');
  assert.equal(categoriaDoErro(Object.assign(new Error('paciente Fulano'), { status: 429 })), 'http_429');
  assert.equal(categoriaDoErro(Object.assign(new Error('y'), { code: 'ECONNRESET' })), 'ECONNRESET');
  assert.equal(categoriaDoErro(new TypeError('z')), 'TypeError');
  assert.equal(categoriaDoErro('texto solto com Fulano'), 'erro');
});

test('o modo (seco/ligado) vai no passo final; o texto cru de erro do provedor nunca vai no passo da frente', async () => {
  const b = bancoFalso();
  const rastro = await criarAbridorDoBanco(b.banco)({ ...PEDIDO, modo: 'seco' });
  rastro.passo({ kind: 'ERROR', title: '⬆️ IA da frente falhou — o modelo da unidade (claude-sonnet-5) assume o turno', payload: { modelo: 'claude-haiku-5-5', respondeu: false, erro: 'o paciente Fulano de Tal disse ...' }, latencyMs: 1 });
  await rastro.fechar({ resultado: RESULTADO });
  assert.equal((b.passos[b.passos.length - 1].payload as Record<string, unknown>).modo, 'seco');
  assert.ok(!JSON.stringify(b.passos).includes('Fulano'));
});

test('cerca: só a Sofia do Chatwoot passa o trace do rastro ao núcleo; a conversa de teste, o playground e a prévia dos aprendizados nunca', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const raiz = fileURLToPath(new URL('..', import.meta.url));
  // arquivo → quantas vezes fala em `traceIdDoRastro`. Contar (e não só listar os arquivos) fecha o furo de alguém pôr a opção DENTRO do arquivo permitido, no handler do playground.
  const achados: Record<string, number> = {};
  const andar = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const caminho = `${dir}/${e.name}`;
      if (e.isDirectory()) andar(caminho);
      else if (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')) {
        // só USO em código: comentário (de bloco e de linha) que cite o nome não conta (documentar a opção não é passá-la). Um `//` dentro de texto só faz contar MENOS, e então a cerca falha alto.
        const codigo = readFileSync(caminho, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
        const n = codigo.match(/traceIdDoRastro/g)?.length ?? 0;
        if (n) achados[caminho.replace(raiz, '').replace(/^\//, '')] = n;
      }
    }
  };
  andar(raiz);
  // playground.controller.ts: a declaração da opção (1) e o uso dentro de `rodarTesteDaSofia` (2: o teste e o valor). chatwoot-sofia.ts: o ÚNICO chamador que passa (1).
  assert.deepEqual(achados, { 'controllers/playground.controller.ts': 3, 'lib/chatwoot-sofia.ts': 1 }, 'quem mais fala em traceIdDoRastro, ou quantas vezes?');
  assert.ok(/traceId: null/.test(readFileSync(new URL('../controllers/playground.controller.ts', import.meta.url), 'utf8')), 'o `traceId: null` literal do sandbox continua lá');
});

test('INSERT que entra MUITO depois do prazo de abrir (6,5 s): o trace termina FECHADO com o desfecho real, não «RUNNING» para sempre', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const eventos: string[] = [];
  const banco: BancoDoRastro = {
    criarTrace: () => new Promise<void>((r) => setTimeout(() => { eventos.push('insert'); r(); }, 6500)),
    gravarPassos: async () => void eventos.push('passos'),
    fecharTrace: async (_id, d) => void eventos.push(`fechou ${d.status} ${d.iaDecision}`),
  };
  const vaiAbrir = criarAbridorDoBanco(banco)(PEDIDO);
  t.mock.timers.tick(PRAZO_DE_ABRIR_MS); // o prazo de abrir estoura: o turno segue sem ligar o custo ao trace
  const rastro = await vaiAbrir;
  assert.equal(rastro.traceId, null);
  const fim = rastro.fechar({ resultado: null }); // o turno terminou antes de o INSERT entrar
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(eventos, [], 'o INSERT ainda não entrou: nada gravado');
  t.mock.timers.tick(6500 - PRAZO_DE_ABRIR_MS); // o INSERT entra
  await fim;
  assert.deepEqual(eventos, ['insert', 'passos', 'fechou FAILED __crm_rodada_falhou__']);
});

test('a latência gravada é a do TURNO: o tempo de espera do banco não entra', async () => {
  const lat: number[] = [];
  const banco: BancoDoRastro = {
    criarTrace: async () => undefined,
    gravarPassos: async () => new Promise((r) => setTimeout(r, 300)), // banco lento para gravar os passos
    fecharTrace: async (_id, d) => void lat.push(d.latencyMs),
  };
  const rastro = await criarAbridorDoBanco(banco)(PEDIDO);
  await rastro.fechar({ resultado: RESULTADO });
  assert.ok(lat[0] < 250, `latência ${lat[0]} ms inclui a espera do banco`);
});
