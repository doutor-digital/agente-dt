/**
 * O grafo de PRODUÇÃO de ponta a ponta dentro do simulador: banco descartável de verdade + um «OpenAI» local que responde com roteiro.
 * Prova o que o teste com grafo de mentira não prova: o `buildAgentGraph` real (compositor, nós situar/agent/tools/validar, guardrails) roda sob
 * `rodarSimulacaoDaClinica`, a ferramenta de agenda lê a grade, e NADA que escreve (Kommo, franquia, Telegram, Asaas) sai.
 *
 * Só roda com `SIMULACAO_E2E=1` e DATABASE_URL de um Postgres LOCAL descartável (a suíte comum o ignora: não depende de banco nem de rede).
 *   docker run -d --name sim-pg -e POSTGRES_PASSWORD=teste -p 127.0.0.1:55433:5432 postgres:16-alpine
 *   DATABASE_URL=postgresql://postgres:teste@127.0.0.1:55433/postgres pnpm exec prisma db push --skip-generate
 *   SIMULACAO_E2E=1 DATABASE_URL=… pnpm exec tsx --test src/simulacao/simulacao.e2e.test.ts
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const LIGADO = process.env.SIMULACAO_E2E === '1';

type Pedido = { model: string; stream?: boolean; tools?: Array<{ function: { name: string } }>; messages: Array<{ role: string; content: unknown; tool_calls?: unknown }> };

const modelo = { pedidos: [] as Pedido[], roteiro: [] as Array<(p: Pedido) => { content?: string; tool?: { name: string; args: Record<string, unknown> } }> };

function resposta(p: Pedido, passo: { content?: string; tool?: { name: string; args: Record<string, unknown> } }) {
  const message = passo.tool
    ? { role: 'assistant', content: null, tool_calls: [{ id: `call_${modelo.pedidos.length}`, type: 'function', function: { name: passo.tool.name, arguments: JSON.stringify(passo.tool.args) } }] }
    : { role: 'assistant', content: passo.content ?? '' };
  return { id: `chatcmpl-${modelo.pedidos.length}`, object: 'chat.completion', created: 1, model: p.model, choices: [{ index: 0, message, finish_reason: passo.tool ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 1000, completion_tokens: 50, total_tokens: 1050 } };
}

function sse(corpo: ReturnType<typeof resposta>): string {
  const c = corpo.choices[0]!;
  const delta = c.message.tool_calls ? { role: 'assistant', tool_calls: c.message.tool_calls.map((t, i) => ({ index: i, ...t })) } : { role: 'assistant', content: c.message.content };
  const pedaco = (d: unknown, fim: string | null) => `data: ${JSON.stringify({ id: corpo.id, object: 'chat.completion.chunk', created: 1, model: corpo.model, choices: [{ index: 0, delta: d, finish_reason: fim }] })}\n\n`;
  return pedaco(delta, null) + pedaco({}, c.finish_reason) + `data: ${JSON.stringify({ id: corpo.id, object: 'chat.completion.chunk', created: 1, model: corpo.model, choices: [], usage: corpo.usage })}\n\ndata: [DONE]\n\n`;
}

if (!LIGADO) {
  test('simulador e2e (pulado: SIMULACAO_E2E!=1)', { skip: true }, () => {});
} else {
  let servidor: Server;
  const saidas: string[] = []; // o que tentou sair por fetch/http para qualquer lugar que não o modelo local

  before(async () => {
    servidor = createServer((req, res) => {
      let corpo = '';
      req.on('data', (d) => (corpo += d));
      req.on('end', () => {
        const p = JSON.parse(corpo || '{}') as Pedido;
        modelo.pedidos.push(p);
        const passo = (modelo.roteiro.shift() ?? (() => ({ content: 'ok' })))(p);
        const r = resposta(p, passo);
        if (p.stream) {
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.end(sse(r));
        } else {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(r));
        }
      });
    });
    await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
    const porta = (servidor.address() as AddressInfo).port;
    process.env.OPENAI_BASE_URL = `http://127.0.0.1:${porta}/v1`;
    process.env.SIMULACAO_HOSTS_LIBERADOS = '127.0.0.1';
  });
  after(async () => {
    await new Promise((ok) => servidor.close(ok));
    const { prisma } = await import('../lib/prisma.js');
    await prisma.$disconnect();
  });

  test('o grafo REAL roda no simulador: consulta a agenda de verdade, responde, e nada que escreve sai', async () => {
    const { prisma } = await import('../lib/prisma.js');
    const { bancoEhDescartavel, semearUnidadeDeTeste, SLUG_DA_UNIDADE_DE_TESTE } = await import('../eval/simulacao/unidade-de-teste.js');
    assert.ok(bancoEhDescartavel(process.env.DATABASE_URL), 'só roda em banco local descartável');
    await semearUnidadeDeTeste(prisma);
    // credenciais de mentira: sem elas a produção desliga as ferramentas do Kommo; o simulador as troca pelo cartão de mentira de qualquer jeito
    await prisma.unit.update({ where: { slug: SLUG_DA_UNIDADE_DE_TESTE }, data: { kommoSubdomain: 'conta-que-nao-existe-e2e', kommoAccessToken: 'token-falso' } });
    const unit = await prisma.unit.findUniqueOrThrow({ where: { slug: SLUG_DA_UNIDADE_DE_TESTE } });
    // Conta só os logs DESTE teste: o banco é o mesmo dos outros arquivos de simulação, e um deles (ia-barata-na-frente, o aquecedor
    // fora da simulação) pode deixar uma linha de erro tardia — a gravação do LlmCall sai sem await e cai na FK depois que o after()
    // apagou a unidade. Contar o total fazia este teste falhar ou passar conforme a ordem e o tempo dos arquivos.
    const logsAntes = await prisma.systemLog.count();

    const { SpineService } = await import('../services/spine.service.js');
    const { rodarSimulacaoDaClinica } = await import('./turno.js');
    const { instalarGuardaDeRede } = await import('./guarda-de-rede.js');
    const { feriadoNacional } = await import('../lib/feriados.js');
    const { agoraLocalISO } = await import('../agent/consulta-que-passou.js');
    instalarGuardaDeRede();

    const tz = unit.spineTimezone ?? 'America/Sao_Paulo';
    let t = Date.now() + 5 * 86_400_000;
    const util = () => {
      const d = agoraLocalISO(tz, new Date(t));
      return { d: d.slice(0, 10), dow: new Date(`${d.slice(0, 10)}T00:00:00Z`).getUTCDay() };
    };
    while (feriadoNacional(util().d) || !unit.spineAgendaDays.includes(util().dow)) t += 86_400_000;
    const DIA = util().d;

    const franquia = { leituras: [] as string[], escritas: [] as string[] };
    const spine = SpineService as unknown as Record<string, unknown>;
    spine.searchSchedules = async (_u: unknown, f: { initialDate: string }) => {
      franquia.leituras.push(`grade ${f.initialDate}`);
      return { ok: true, data: { schedules: [], total: 0, pages: 1 } };
    };
    for (const n of ['createSchedule', 'cancelSchedule', 'createClient', 'createLead', 'convertLead', 'confirmSchedule']) {
      spine[n] = async () => {
        franquia.escritas.push(n);
        throw new Error(`ESCREVEU NA FRANQUIA: ${n}`);
      };
    }
    // espião POR CIMA da guarda: vê toda tentativa de fetch para fora do modelo local (a guarda recusa as que escrevem)
    const fetchAntes = globalThis.fetch;
    globalThis.fetch = (async (input: unknown, init?: unknown) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : String((input as { url?: string }).url);
      if (!url.startsWith('http://127.0.0.1:')) saidas.push(url);
      return (fetchAntes as (...a: unknown[]) => Promise<Response>)(input, init);
    }) as typeof fetch;

    modelo.roteiro.push(
      () => ({ tool: { name: 'consultar_horarios', args: { data: DIA } } }),
      (p) => {
        const ult = [...p.messages].reverse().find((m) => m.role === 'tool');
        const hs = /: ([\d:, ]+)\./.exec(String(ult?.content ?? ''))?.[1]?.split(', ') ?? [];
        return { content: `Tenho ${hs.slice(0, 2).join(' e ')} no dia ${DIA}. Qual fica melhor para você?` };
      },
    );

    const r = await rodarSimulacaoDaClinica(unit, [{ role: 'user', content: 'Oi, queria marcar uma avaliação' }]);
    globalThis.fetch = fetchAntes;
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) return;
    assert.match(r.reply, /Tenho \d{2}:\d{2}/);
    assert.deepEqual(r.simulacao.ferramentas.map((f) => [f.ferramenta, f.modo]), [['consultar_horarios', 'le-a-agenda-real']]);
    assert.deepEqual(franquia.leituras, [`grade ${DIA}`], 'leu a grade de verdade, uma vez');
    assert.deepEqual(franquia.escritas, [], 'nenhuma escrita na franquia');
    assert.deepEqual(saidas, [], 'nada saiu para fora do modelo local');
    assert.ok(r.simulacao.chamadasAoModelo >= 2, `chamadas ao modelo: ${r.simulacao.chamadasAoModelo}`);
    assert.ok(r.simulacao.custoUsd > 0, 'o custo do teste foi contado');
    console.log(JSON.stringify({ chamadasAoModelo: r.simulacao.chamadasAoModelo, custoUsd: r.simulacao.custoUsd, etapa: r.simulacao.etapa, reescritas: r.simulacao.reescritas.length, efeitos: r.simulacao.efeitosBarrados, pedidos: modelo.pedidos.length }));

    // o que o modelo recebeu é o prompt de produção da unidade (a Sofia da clínica), e as ferramentas são as da produção
    const primeiro = modelo.pedidos[0]!;
    assert.match(JSON.stringify(primeiro.messages[0]!.content), /Clínica Exemplo/);
    assert.ok(primeiro.tools?.some((x) => x.function.name === 'consultar_horarios'));
    assert.ok(primeiro.tools?.some((x) => x.function.name === 'agendar_consulta'));

    // segundo turno da mesma conversa: continua pela sessão (mesma thread em memória)
    modelo.roteiro.push(() => ({ content: 'Anotado! Me diz seu nome completo, por favor.' }));
    const r2 = await rodarSimulacaoDaClinica(unit, [
      { role: 'user', content: 'Oi, queria marcar uma avaliação' },
      { role: 'assistant', content: r.reply },
      { role: 'user', content: 'Pode ser o primeiro horário' },
    ]);
    assert.equal(r2.ok, true, JSON.stringify(r2));
    if (r2.ok) assert.equal(r2.simulacao.continuouDaSessao, true);

    // nenhuma linha do atendimento de verdade foi criada pelo cartão de teste
    assert.equal(await prisma.conversation.count(), 0);
    assert.equal(await prisma.executionTrace.count(), 0, 'o rastro do teste não vai para o banco');
    assert.equal(await prisma.systemLog.count(), logsAntes, 'nenhum WARN de dentro da simulação vira system_logs');
  });

  test('teto do mês estourado: o teste devolve o texto do teto SEM chamar o modelo e SEM pausar a conta', async () => {
    const { prisma } = await import('../lib/prisma.js');
    const { SLUG_DA_UNIDADE_DE_TESTE } = await import('../eval/simulacao/unidade-de-teste.js');
    const { rodarSimulacaoDaClinica } = await import('./turno.js');
    const { _resetarTetoMensal } = await import('../agent/teto-mensal.js');
    const unit = await prisma.unit.findUniqueOrThrow({ where: { slug: SLUG_DA_UNIDADE_DE_TESTE } });
    await prisma.llmCall.create({ data: { unitId: unit.id, provider: 'openai', model: 'gpt-4o-mini', costUsd: 5000 } });
    const antes = process.env.TETO_MENSAL_ACAO;
    process.env.TETO_MENSAL_ACAO = 'pausar';
    _resetarTetoMensal();
    const pedidosAntes = modelo.pedidos.length;
    try {
      const r = await rodarSimulacaoDaClinica(unit, [{ role: 'user', content: 'Oi, tudo bem?' }]);
      assert.equal(r.ok, true, JSON.stringify(r));
      if (!r.ok) return;
      assert.match(r.reply, /pessoa da equipe/, 'o texto do teto, como no atendimento');
      assert.equal(modelo.pedidos.length, pedidosAntes, 'o modelo não foi chamado');
      const depois = await prisma.unit.findUniqueOrThrow({ where: { slug: SLUG_DA_UNIDADE_DE_TESTE } });
      assert.equal(depois.pausaAte, null, 'a conta não foi pausada pelo teste');
    } finally {
      if (antes === undefined) delete process.env.TETO_MENSAL_ACAO;
      else process.env.TETO_MENSAL_ACAO = antes;
      _resetarTetoMensal();
      await prisma.llmCall.deleteMany({ where: { unitId: unit.id, costUsd: 5000 } });
    }
  });
}
