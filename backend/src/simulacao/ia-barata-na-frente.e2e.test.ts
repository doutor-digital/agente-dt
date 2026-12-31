/**
 * PILOTO «IA barata na frente» no grafo REAL (`buildAgentGraph` + `agentNode` de verdade), dentro do simulador: banco descartável + uma «Anthropic»
 * local que responde com roteiro por modelo (claude-haiku-5-5 = a frente; claude-sonnet-5 = o modelo da unidade). Prova a ligação em `graph.ts`
 * nos 2 sentidos — chave desligada = só o modelo da unidade, como hoje; ligada = a frente responde, e o turno que pede agenda sobe sem a
 * ferramenta da frente rodar — e que, depois de desligar, o raciocínio da frente que ficou no histórico não chega ao modelo da unidade.
 *
 * Só roda com `SIMULACAO_E2E=1` e DATABASE_URL de um Postgres LOCAL descartável (ver `simulacao.e2e.test.ts`). Dados inventados.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const LIGADO = process.env.SIMULACAO_E2E === '1';
const ARAGUAINA = 'doutor-hernia-araguaina';
const FRENTE = 'claude-haiku-5-5';
const UNIDADE = 'claude-sonnet-5';

type Pedido = { model: string; stream?: boolean; system?: unknown; messages: Array<{ role: string; content: unknown }>; tools?: Array<{ name: string }>; thinking?: unknown; output_config?: unknown; max_tokens?: number; cache_control?: unknown };
const pedidos: Pedido[] = [];
/** O que a «Anthropic» local devolve para a frente neste teste (blocos de conteúdo). */
let roteiroDaFrente: () => unknown[] = () => [{ type: 'text', text: 'RESPOSTA DA FRENTE: onde é a sua dor?' }];

if (!LIGADO) {
  test('IA barata na frente no grafo real (pulado: SIMULACAO_E2E!=1)', { skip: true }, () => {});
} else {
  let servidor: Server;
  before(async () => {
    servidor = createServer((req, res) => {
      let corpo = '';
      req.on('data', (d) => (corpo += d));
      req.on('end', () => {
        const p = JSON.parse(corpo || '{}') as Pedido;
        res.writeHead(200, { 'content-type': 'application/json' });
        if (req.url?.includes('/chat/completions')) {
          // memória do lead e afins (OpenAI): resposta neutra, fora da conta deste teste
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
    process.env.SIMULACAO_HOSTS_LIBERADOS = '127.0.0.1';
  });
  after(async () => {
    await new Promise((ok) => servidor.close(ok));
    const { prisma } = await import('../lib/prisma.js');
    await prisma.unit.deleteMany({ where: { slug: ARAGUAINA } });
    await prisma.$disconnect();
  });

  async function preparar() {
    const { prisma } = await import('../lib/prisma.js');
    const { bancoEhDescartavel, dadosDaUnidadeDeTeste } = await import('../eval/simulacao/unidade-de-teste.js');
    assert.ok(bancoEhDescartavel(process.env.DATABASE_URL), 'só roda em banco local descartável');
    // uma cópia da unidade de teste com o slug do piloto e o modelo da unidade na Anthropic (a chave da API é falsa: o servidor é local)
    const dados = { ...dadosDaUnidadeDeTeste(), slug: ARAGUAINA, name: 'Araguaína (simulação)', llmProvider: 'anthropic', anthropicApiKey: 'sk-ant-e2e-falsa-123', anthropicModel: UNIDADE };
    await prisma.unit.upsert({ where: { slug: ARAGUAINA }, create: dados, update: dados });
    const unit = await prisma.unit.findUniqueOrThrow({ where: { slug: ARAGUAINA } });
    const { buildAgentGraph } = await import('../agent/graph.js');
    const { rodarSimulacaoDaClinica } = await import('./turno.js');
    const { instalarGuardaDeRede } = await import('./guarda-de-rede.js');
    instalarGuardaDeRede();
    return { unit, buildAgentGraph, rodarSimulacaoDaClinica };
  }

  const fala = (texto: string) => [{ role: 'user' as const, content: texto }];

  test('chave DESLIGADA: só o modelo da unidade é chamado, sem a ferramenta da frente e sem a nota — como hoje', async () => {
    const { unit, buildAgentGraph, rodarSimulacaoDaClinica } = await preparar();
    process.env.IA_BARATA_NA_FRENTE_SLUGS = '';
    const antes = pedidos.length;
    const r = await rodarSimulacaoDaClinica(unit, fala('oi, quanto custa a consulta?'), {}, { construirGrafo: buildAgentGraph, agora: () => Date.now() });
    assert.equal(r.ok, true, JSON.stringify(r));
    const meus = pedidos.slice(antes);
    assert.ok(meus.length > 0);
    assert.equal(meus.filter((p) => p.model === FRENTE).length, 0, 'a frente não é chamada');
    assert.ok(meus.every((p) => !(p.tools ?? []).some((t) => t.name === 'chamar_especialista')));
    assert.ok(!JSON.stringify(meus.map((p) => p.system)).includes('Encaminhamento interno'));
    assert.match(r.ok ? r.reply : '', /RESPOSTA DA PRINCIPAL/);
  });

  test('chave LIGADA, conversa simples: a frente responde e o modelo da unidade NÃO é chamado pelo agente', async () => {
    const { unit, buildAgentGraph, rodarSimulacaoDaClinica } = await preparar();
    process.env.IA_BARATA_NA_FRENTE_SLUGS = ARAGUAINA;
    roteiroDaFrente = () => [{ type: 'text', text: 'RESPOSTA DA FRENTE: onde é a sua dor?' }];
    const antes = pedidos.length;
    const r = await rodarSimulacaoDaClinica(unit, fala('oi, tenho dor na lombar'), {}, { construirGrafo: buildAgentGraph, agora: () => Date.now() });
    assert.equal(r.ok, true, JSON.stringify(r));
    // na unidade de teste o modelo da unidade vai sem ferramentas (não há integração): por isso se conta TODA chamada à «Anthropic»
    const agente = pedidos.slice(antes);
    assert.equal(agente[0]?.model, FRENTE, 'a 1ª chamada do agente é a frente');
    assert.ok(agente[0]!.tools!.some((t) => t.name === 'chamar_especialista'), 'a frente tem a ferramenta de passar o turno');
    assert.ok(JSON.stringify(agente[0]!.system).includes('Encaminhamento interno'), 'a nota vai no prompt da frente');
    assert.equal(agente.filter((p) => p.model === UNIDADE).length, 0, 'o modelo da unidade não foi chamado');
    assert.match(r.ok ? r.reply : '', /RESPOSTA DA FRENTE/);
  });

  test('chave LIGADA, a frente pede agendar_consulta: a ferramenta NÃO roda e o modelo da unidade responde o turno', async () => {
    const { unit, buildAgentGraph, rodarSimulacaoDaClinica } = await preparar();
    process.env.IA_BARATA_NA_FRENTE_SLUGS = ARAGUAINA;
    roteiroDaFrente = () => [{ type: 'tool_use', id: 'toolu_frente_1', name: 'agendar_consulta', input: { data: '2026-12-14', hora: '09:00' } }];
    const antes = pedidos.length;
    const r = await rodarSimulacaoDaClinica(unit, fala('pode marcar segunda às 9h'), {}, { construirGrafo: buildAgentGraph, agora: () => Date.now() });
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) return;
    const agente = pedidos.slice(antes);
    assert.deepEqual(agente.slice(0, 2).map((p) => p.model), [FRENTE, UNIDADE], 'frente, depois o modelo da unidade');
    assert.equal(agente.filter((p) => p.model === FRENTE).length, 1, 'a frente não é chamada de novo no mesmo turno depois de subir');
    assert.ok(agente.slice(1).every((p) => !JSON.stringify(p.messages).includes('toolu_frente_1')), 'a chamada da frente não entra no que o modelo da unidade recebe');
    assert.equal(r.simulacao.ferramentas.filter((f) => f.ferramenta === 'agendar_consulta').length, 0, 'agendar_consulta da frente não rodou');
    assert.match(r.reply, /RESPOSTA DA PRINCIPAL/);
  });

  test('ligou, desligou, próximo turno: o raciocínio da frente que ficou no histórico NÃO vai ao modelo da unidade', async () => {
    const { unit, buildAgentGraph, rodarSimulacaoDaClinica } = await preparar();
    const { AIMessage, HumanMessage } = await import('@langchain/core/messages');
    process.env.IA_BARATA_NA_FRENTE_SLUGS = '';
    // o turno anterior foi da frente (com a chave ligada): a resposta dela, com o bloco de raciocínio assinado, está no histórico
    const daFrente = new AIMessage({
      content: [
        { type: 'thinking', thinking: 'RACIOCINIO-DA-FRENTE', signature: 'ASSINATURA-DO-HAIKU' },
        { type: 'text', text: 'Oi! Onde é a sua dor?' },
      ] as never,
      response_metadata: { model: FRENTE },
    });
    const comHistoricoDaFrente = (rr: unknown, u: unknown, l: unknown, o: unknown) => {
      const real = (buildAgentGraph as any)(rr, u, l, o);
      return {
        invoke: async (entrada: any, cfg: unknown) => {
          const msgs = entrada.messages as unknown[];
          return (await real).invoke({ ...entrada, messages: [...msgs.slice(0, -1), new HumanMessage('oi'), daFrente, msgs[msgs.length - 1]] }, cfg);
        },
      };
    };
    const antes = pedidos.length;
    const r = await rodarSimulacaoDaClinica(unit, fala('é na lombar, desce pra perna'), {}, { construirGrafo: comHistoricoDaFrente as never, agora: () => Date.now() });
    assert.equal(r.ok, true, JSON.stringify(r));
    const agente = pedidos.slice(antes);
    assert.ok(agente.length > 0 && agente.every((p) => p.model === UNIDADE), 'chave desligada: só o modelo da unidade');
    const enviado = JSON.stringify(agente.map((p) => p.messages));
    assert.ok(enviado.includes('Onde é a sua dor?'), 'a fala da frente continua no histórico');
    assert.ok(!enviado.includes('ASSINATURA-DO-HAIKU') && !enviado.includes('RACIOCINIO-DA-FRENTE'), 'o raciocínio da frente não chega ao modelo da unidade');
  });

  /**
   * O AQUECEDOR do cache (lib/cache-keepalive-worker.ts) com a chave ligada aquece a frente com o MESMO prefixo da resposta: modelo, ferramentas,
   * bloco fixo do prompt (o que leva o cache de 1 h), raciocínio e esforço iguais ao pedido real da frente — senão grava um cache que ninguém lê.
   * Sem a chave: só o modelo da unidade, como antes.
   */
  async function aquecerAgora(unit: import('@prisma/client').Unit) {
    const { aquecerUnidade } = await import('../lib/cache-keepalive-worker.js');
    const { montarPrefixoAnthropic } = await import('../agent/graph.js');
    const { invokeChatModel } = await import('../services/openai.service.js');
    const meioDia = Date.UTC(2026, 11, 11, 15, 0, 0); // 12h em São Paulo: dentro da janela do dia, a qualquer hora que o CI rode
    const recorderMudo = { step: async () => undefined } as never;
    return aquecerUnidade(unit, {
      ultimaChamada: async () => new Date(meioDia - 50 * 60_000), // 50 min de ócio nos dois modelos (no simulador o custo é gravado como «simulador:»)
      cortarSeEstourou: async () => false,
      montarPrefixo: (u) => montarPrefixoAnthropic(u, recorderMudo),
      invocar: invokeChatModel,
      agora: () => meioDia,
    });
  }

  test('aquecedor com a chave LIGADA: aquece a frente com o prefixo byte a byte igual ao da resposta real da frente', async () => {
    const { unit, buildAgentGraph, rodarSimulacaoDaClinica } = await preparar();
    process.env.IA_BARATA_NA_FRENTE_SLUGS = ARAGUAINA;
    roteiroDaFrente = () => [{ type: 'text', text: 'RESPOSTA DA FRENTE: onde é a sua dor?' }];
    const antes = pedidos.length;
    const r = await rodarSimulacaoDaClinica(unit, fala('oi, tenho dor no pescoço'), {}, { construirGrafo: buildAgentGraph, agora: () => Date.now() });
    assert.equal(r.ok, true, JSON.stringify(r));
    const real = pedidos.slice(antes).find((p) => p.model === FRENTE);
    assert.ok(real, 'a frente respondeu o turno');

    const antesDoAquecimento = pedidos.length;
    const aquecidos = await aquecerAgora(unit);
    assert.deepEqual(aquecidos, [UNIDADE, FRENTE]);
    const doAquecedor = pedidos.slice(antesDoAquecimento);
    assert.deepEqual(doAquecedor.map((p) => p.model), [UNIDADE, FRENTE]);
    const aquecimento = doAquecedor[1]!;
    assert.equal(aquecimento.max_tokens, 0, 'pré-aquecimento: lê o prefixo e não escreve nada');
    assert.notEqual(real.max_tokens, 0);
    // o prefixo em cache: ferramentas (a ordem conta) + o bloco fixo do prompt com o cache de 1 h; raciocínio e esforço também entram nele
    assert.deepEqual(aquecimento.tools, real.tools, 'as ferramentas da frente, na mesma ordem, com a de passar o turno no fim');
    assert.ok(aquecimento.tools!.some((t) => t.name === 'chamar_especialista'));
    const fixo = (p: Pedido) => (p.system as Array<{ text: string; cache_control?: unknown }>)[0];
    assert.deepEqual(fixo(aquecimento), fixo(real), 'o bloco fixo do prompt (com o cache de 1 h) é o mesmo');
    assert.deepEqual(fixo(aquecimento).cache_control, { type: 'ephemeral', ttl: '1h' });
    assert.deepEqual(aquecimento.thinking, real.thinking);
    assert.deepEqual(aquecimento.output_config, real.output_config);
    assert.deepEqual(aquecimento.cache_control, real.cache_control);
    assert.ok(JSON.stringify(aquecimento.system).includes('Encaminhamento interno'), 'a nota da frente vai depois do bloco fixo, como na resposta');
  });

  test('aquecedor com a chave DESLIGADA: só o modelo da unidade, sem a frente — como antes', async () => {
    const { unit } = await preparar();
    process.env.IA_BARATA_NA_FRENTE_SLUGS = '';
    const antes = pedidos.length;
    const aquecidos = await aquecerAgora(unit);
    assert.deepEqual(aquecidos, [UNIDADE]);
    const doAquecedor = pedidos.slice(antes);
    assert.deepEqual(doAquecedor.map((p) => p.model), [UNIDADE]);
    assert.equal(doAquecedor[0]!.max_tokens, 1, 'o modelo da unidade segue com o teto de sempre');
    assert.ok(!(doAquecedor[0]!.tools ?? []).some((t) => t.name === 'chamar_especialista'));
  });

  /** Troca de janeiro: no fim do turno o CÓDIGO grava a qualificação (vira evento na Meta) quando nenhum modelo gravou. Fica por último: liga o Kommo (falso) na unidade. */
  test('qualificação pelo código no grafo real: a frente responde sem gravar, com a chave de janeiro grava Morno; desligada, nada', async () => {
    const { unit, buildAgentGraph, rodarSimulacaoDaClinica } = await preparar();
    const { prisma } = await import('../lib/prisma.js');
    const comKommo = await prisma.unit.update({ where: { id: unit.id }, data: { kommoSubdomain: 'conta-que-nao-existe-e2e', kommoAccessToken: 'token-falso-de-teste' } });
    await prisma.leadFieldRule.deleteMany({ where: { unitId: unit.id } });
    await prisma.leadFieldRule.create({
      data: {
        unitId: unit.id,
        kommoFieldId: 7,
        kommoFieldName: '★ Qualificação (Quente/Morno/Frio)',
        kommoFieldType: 'select',
        kommoFieldEnums: [{ id: 1, value: 'Quente' }, { id: 2, value: 'Morno' }, { id: 3, value: 'Frio' }],
        toolName: 'registra_qualificacao',
        instruction: 'Classifique o interesse.',
      },
    });
    process.env.IA_BARATA_NA_FRENTE_SLUGS = ARAGUAINA;
    roteiroDaFrente = () => [{ type: 'text', text: 'RESPOSTA DA FRENTE: entendi.' }];
    const conversa = [
      { role: 'user' as const, content: 'Boa tarde, quanto custa a consulta?' },
      { role: 'assistant' as const, content: 'Me conta o que você sente?' },
      { role: 'user' as const, content: 'É uma dor no pescoço que desce pro braço, faz 6 meses' },
    ];
    const rodar = async (chave: string) => {
      process.env.IA_BARATA_FRENTE_SONNET55_SLUGS = chave;
      const r = await rodarSimulacaoDaClinica(comKommo, conversa, {}, { construirGrafo: buildAgentGraph, agora: () => Date.now() });
      assert.equal(r.ok, true, JSON.stringify(r));
      return r.ok ? r.simulacao.reescritas.map((x) => x.titulo).filter((t) => t.includes('Qualificação pelo código')) : [];
    };
    try {
      assert.deepEqual(await rodar(''), []);
      const gravou = await rodar(ARAGUAINA);
      assert.equal(gravou.length, 1, JSON.stringify(gravou));
      assert.match(gravou[0]!, /: Morno /);
    } finally {
      process.env.IA_BARATA_FRENTE_SONNET55_SLUGS = '';
    }
  });
}
