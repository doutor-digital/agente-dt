/**
 * A frente «IA barata» NO CRM com o `rodarTesteDaSofia` REAL (o laço que a Sofia do Chatwoot usa): banco descartável + uma «Anthropic» local com roteiro por
 * modelo (claude-haiku-5-5 = a frente; claude-sonnet-5 = o modelo da unidade). Prova a ligação em `playground.controller.ts` nos dois sentidos — sem a chave (ou
 * sem o pedido da Sofia, ou em outra unidade) só o modelo da unidade é chamado; com a chave a frente responde e a ferramenta que ela pediu e não vale NÃO roda —
 * e que cada chamada fica em `llm_calls` com o modelo que respondeu.
 *
 * Só roda com `SIMULACAO_E2E=1` e DATABASE_URL de um Postgres LOCAL descartável (ver `simulacao.e2e.test.ts`). Dados inventados.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const LIGADO = process.env.SIMULACAO_E2E === '1';
const PARAUAPEBAS = 'doutor-hernia-parauapebas';
const ARAGUAINA = 'doutor-hernia-araguaina';
const FRENTE = 'claude-haiku-5-5';
const UNIDADE = 'claude-sonnet-5';

type Pedido = { model: string; system?: unknown; messages: Array<{ role: string; content: unknown }>; tools?: Array<{ name: string }>; thinking?: unknown };
const pedidos: Pedido[] = [];
let frenteFalha = false;
let roteiroDaFrente: () => unknown[] = () => [{ type: 'text', text: 'RESPOSTA DA FRENTE: onde é a sua dor?' }];

if (!LIGADO) {
  test('IA barata na frente no CRM (pulado: SIMULACAO_E2E!=1)', { skip: true }, () => {});
} else {
  let servidor: Server;
  before(async () => {
    servidor = createServer((req, res) => {
      let corpo = '';
      req.on('data', (d) => (corpo += d));
      req.on('end', () => {
        const p = JSON.parse(corpo || '{}') as Pedido;
        if (p.model === FRENTE && frenteFalha) {
          pedidos.push(p);
          res.writeHead(500, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'erro de mentira' } }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        if (req.url?.includes('/chat/completions')) {
          res.end(JSON.stringify({ id: 'c', object: 'chat.completion', created: 1, model: p.model, choices: [{ index: 0, message: { role: 'assistant', content: '{}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
          return;
        }
        pedidos.push(p);
        const content = p.model === FRENTE ? roteiroDaFrente() : [{ type: 'text', text: 'RESPOSTA DA PRINCIPAL: posso te ajudar com a consulta.' }];
        const temFerramenta = content.some((b) => (b as { type?: string }).type === 'tool_use');
        res.end(JSON.stringify({ id: `msg_${pedidos.length}`, type: 'message', role: 'assistant', model: p.model, content, stop_reason: temFerramenta ? 'tool_use' : 'end_turn', stop_sequence: null, usage: { input_tokens: 100, output_tokens: 10 } }));
      });
    });
    await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
    const base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
    process.env.ANTHROPIC_BASE_URL = base;
    process.env.OPENAI_BASE_URL = `${base}/v1`;
  });
  after(async () => {
    await new Promise((ok) => servidor.close(ok));
    const { prisma } = await import('../lib/prisma.js');
    await prisma.unit.deleteMany({ where: { slug: { in: [PARAUAPEBAS, ARAGUAINA] } } });
    await prisma.$disconnect();
  });

  async function preparar(slug: string) {
    const { prisma } = await import('../lib/prisma.js');
    const { bancoEhDescartavel, dadosDaUnidadeDeTeste } = await import('../eval/simulacao/unidade-de-teste.js');
    assert.ok(bancoEhDescartavel(process.env.DATABASE_URL), 'só roda em banco local descartável');
    const dados = { ...dadosDaUnidadeDeTeste(), slug, name: `${slug} (simulação)`, llmProvider: 'anthropic', anthropicApiKey: 'sk-ant-e2e-falsa-123', anthropicModel: UNIDADE };
    await prisma.unit.upsert({ where: { slug }, create: dados, update: dados });
    const unit = await prisma.unit.findUniqueOrThrow({ where: { slug } });
    const { rodarTesteDaSofia } = await import('../controllers/playground.controller.js');
    return { unit, prisma, rodarTesteDaSofia };
  }

  /** As ferramentas «reais» da conversa: aqui contadores (nenhuma grava). */
  async function ferramentas() {
    const { z } = await import('zod');
    const { DynamicStructuredTool } = await import('@langchain/core/tools');
    const rodou: string[] = [];
    const mk = (name: string) => new DynamicStructuredTool({ name, description: name, schema: z.object({ data: z.string().optional(), hora: z.string().optional() }), func: async () => (rodou.push(name), `ok ${name}`) });
    return { rodou, fazer: () => [mk('agendar_consulta'), mk('consultar_horarios'), mk('aplicar_tag')] };
  }

  const fala = (texto: string) => [{ role: 'user' as const, content: texto }];
  const passos: Array<{ title: string; respondeu: unknown }> = [];
  const registrarDaFrente = async (p: { title: string; payload: Record<string, unknown> }) => void passos.push({ title: p.title, respondeu: p.payload.respondeu });

  test('chave DESLIGADA (mesmo com o pedido da Sofia): só o modelo da unidade, sem a ferramenta da frente e sem a nota', async () => {
    const { unit, rodarTesteDaSofia } = await preparar(PARAUAPEBAS);
    process.env.IA_BARATA_NA_FRENTE_SLUGS = '';
    const { fazer } = await ferramentas();
    const antes = pedidos.length;
    const r = await rodarTesteDaSofia(unit, fala('oi, quanto custa a consulta?'), { ferramentas: fazer, registrarDaFrente });
    assert.equal(r.ok, true, JSON.stringify(r));
    const meus = pedidos.slice(antes);
    assert.deepEqual(meus.map((p) => p.model), [UNIDADE]);
    assert.ok(!(meus[0]!.tools ?? []).some((t) => t.name === 'chamar_especialista'));
    assert.ok(!JSON.stringify(meus[0]!.system).includes('Encaminhamento interno'));
  });

  test('chave LIGADA, conversa simples: a frente responde e o modelo da unidade NÃO é chamado; o custo e a linha do tempo contam pelo Haiku', async () => {
    const { unit, rodarTesteDaSofia } = await preparar(PARAUAPEBAS);
    process.env.IA_BARATA_NA_FRENTE_SLUGS = PARAUAPEBAS;
    roteiroDaFrente = () => [{ type: 'text', text: 'RESPOSTA DA FRENTE: onde é a sua dor?' }];
    const { fazer } = await ferramentas();
    passos.length = 0;
    const antes = pedidos.length;
    const r = await rodarTesteDaSofia(unit, fala('oi, tenho dor na lombar'), { ferramentas: fazer, registrarDaFrente });
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) return;
    const meus = pedidos.slice(antes);
    assert.deepEqual(meus.map((p) => p.model), [FRENTE]);
    assert.ok(meus[0]!.tools!.some((t) => t.name === 'chamar_especialista'));
    assert.ok(JSON.stringify(meus[0]!.system).includes('Encaminhamento interno'));
    assert.match(r.reply, /RESPOSTA DA FRENTE/);
    assert.deepEqual(r.timeline.filter((e) => e.kind === 'thinking').map((e) => (e as { model: string }).model), [FRENTE]);
    assert.equal(passos.length, 1);
    assert.match(passos[0]!.title, /🪶 IA da frente \(claude-haiku-5-5\) respondeu/);
  });

  test('chave LIGADA, a frente pede agendar_consulta: a ferramenta NÃO roda, o modelo da unidade responde e o raciocínio não vai a ele', async () => {
    const { unit, rodarTesteDaSofia } = await preparar(PARAUAPEBAS);
    process.env.IA_BARATA_NA_FRENTE_SLUGS = PARAUAPEBAS;
    roteiroDaFrente = () => [{ type: 'thinking', thinking: 'quer marcar', signature: 'ASSINATURA-DO-HAIKU' }, { type: 'tool_use', id: 'toolu_frente_1', name: 'agendar_consulta', input: { data: '2026-12-14', hora: '09:00' } }];
    const { rodou, fazer } = await ferramentas();
    passos.length = 0;
    const antes = pedidos.length;
    const r = await rodarTesteDaSofia(unit, fala('pode marcar segunda às 9h'), { ferramentas: fazer, registrarDaFrente });
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) return;
    const meus = pedidos.slice(antes);
    assert.deepEqual(meus.map((p) => p.model), [FRENTE, UNIDADE]);
    assert.deepEqual(rodou, [], 'agendar_consulta da frente NÃO rodou');
    assert.deepEqual(r.actions, []);
    assert.ok(!JSON.stringify(meus[1]).includes('toolu_frente_1') && !JSON.stringify(meus[1]).includes('ASSINATURA'), 'nada da frente chega ao modelo da unidade');
    assert.match(r.reply, /RESPOSTA DA PRINCIPAL/);
    assert.match(passos[0]!.title, /⬆️ IA da frente passou o turno .* pediu agendar_consulta/);
    assert.deepEqual(r.timeline.filter((e) => e.kind === 'thinking').map((e) => (e as { model: string }).model), [UNIDADE]);
  });

  test('chave LIGADA mas SEM o pedido da Sofia (playground, prévia, assistente da atendente): só o modelo da unidade', async () => {
    const { unit, rodarTesteDaSofia } = await preparar(PARAUAPEBAS);
    process.env.IA_BARATA_NA_FRENTE_SLUGS = PARAUAPEBAS;
    const { fazer } = await ferramentas();
    const antes = pedidos.length;
    const r = await rodarTesteDaSofia(unit, fala('oi'), { ferramentas: fazer });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(pedidos.slice(antes).map((p) => p.model), [UNIDADE]);
  });

  test('chave LIGADA com «*» em OUTRA unidade (Araguaína): no CRM só o modelo da unidade — Araguaína segue só no Kommo', async () => {
    const { unit, rodarTesteDaSofia } = await preparar(ARAGUAINA);
    process.env.IA_BARATA_NA_FRENTE_SLUGS = '*';
    const { fazer } = await ferramentas();
    const antes = pedidos.length;
    const r = await rodarTesteDaSofia(unit, fala('oi'), { ferramentas: fazer, registrarDaFrente });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(pedidos.slice(antes).map((p) => p.model), [UNIDADE]);
  });


  test('a frente falha: o modelo da unidade que assume recebe o prazo de HOJE (cada tentativa × (1 + novas tentativas)) menos o que a frente gastou, mais que uma tentativa inteira', async (t) => {
    const { unit, rodarTesteDaSofia } = await preparar(PARAUAPEBAS);
    const { LLM_TIMEOUT_MS, PRAZO_TOTAL_DO_MODELO_MS } = await import('../services/openai.service.js');
    process.env.IA_BARATA_NA_FRENTE_SLUGS = PARAUAPEBAS;
    frenteFalha = true;
    const prazos: number[] = [];
    const original = AbortSignal.timeout.bind(AbortSignal);
    t.mock.method(AbortSignal, 'timeout', (ms: number) => (prazos.push(ms), original(ms)));
    const { fazer } = await ferramentas();
    const antes = pedidos.length;
    try {
      const r = await rodarTesteDaSofia(unit, fala('oi'), { ferramentas: fazer, registrarDaFrente });
      assert.equal(r.ok, true, JSON.stringify(r));
    } finally {
      frenteFalha = false;
    }
    assert.deepEqual(pedidos.slice(antes).map((p) => p.model), [FRENTE, UNIDADE]);
    const doModeloDaUnidade = prazos.at(-1)!;
    assert.ok(doModeloDaUnidade > LLM_TIMEOUT_MS && doModeloDaUnidade <= PRAZO_TOTAL_DO_MODELO_MS, `prazo do modelo da unidade ${doModeloDaUnidade}`);
  });

  test('llm_calls: cada chamada do CRM fica registrada com o modelo que respondeu (a medição por modelo)', async () => {
    const { unit, prisma } = await preparar(PARAUAPEBAS);
    await new Promise((ok) => setTimeout(ok, 500)); // o registro do gasto é assíncrono
    const linhas = await prisma.llmCall.groupBy({ by: ['model'], where: { unitId: unit.id }, _count: true });
    const por = Object.fromEntries(linhas.map((l) => [l.model, l._count]));
    assert.ok((por[FRENTE] ?? 0) >= 2, JSON.stringify(por));
    assert.ok((por[UNIDADE] ?? 0) >= 3, JSON.stringify(por));
  });
}
