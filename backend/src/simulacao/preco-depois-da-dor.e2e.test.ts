/**
 * O VALOR DA CONSULTA DEPOIS DA DOR no grafo REAL do Kommo (`buildAgentGraph` + `agentNode` de verdade), dentro do simulador: banco descartável + um «OpenAI»
 * local que responde com roteiro. Prova o que o teste da decisão pura não prova — a LIGAÇÃO em `graph.ts` (regra da Suzanne, 18/12/2026):
 *  - dor-depois-preco: contou a hérnia, perguntou «Quanto é a consulta?» e o modelo segurou → o modelo é chamado de novo com a instrução e o valor da unidade sai;
 *  - a refeita pode consultar a agenda e a resposta sai com o valor E os 2 horários reais;
 *  - de cara (1ª pergunta, sem dor): nada muda; chave desligada: nada muda; «só no papel»: nada muda e fica o passo;
 *  - a refeita também sem o valor: sai a original; valor do TRATAMENTO nunca dispara.
 *
 * Só roda com `SIMULACAO_E2E=1` e DATABASE_URL de um Postgres LOCAL descartável (ver `simulacao.e2e.test.ts`). Dados inventados.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const LIGADO = process.env.SIMULACAO_E2E === '1';

type Pedido = { model: string; stream?: boolean; tools?: Array<{ function: { name: string } }>; messages: Array<{ role: string; content: unknown; tool_calls?: unknown }> };
type Passo = { content?: string; tool?: { name: string; args: Record<string, unknown> } };
const modelo = { pedidos: [] as Pedido[], roteiro: [] as Array<(p: Pedido) => Passo> };

const SEM_VALOR = 'Só me conta antes: há quanto tempo você sente essa dor?';
const FRASE = 'A consulta com o nosso especialista é R$ 350 no dia, ou R$ 250 pagando antes no Pix.';
const DOR_E_PRECO = [
  { role: 'user' as const, content: 'Oi, bom dia' },
  { role: 'assistant' as const, content: 'Bom dia! Como posso te ajudar?' },
  { role: 'user' as const, content: 'Olá, tenho hérnia de disco na lombar, dói muito para andar' },
  { role: 'assistant' as const, content: 'Sinto muito! Há quanto tempo você sente isso?' },
  { role: 'user' as const, content: 'Quanto é a consulta?' },
];

function resposta(p: Pedido, passo: Passo) {
  const message = passo.tool
    ? { role: 'assistant', content: null, tool_calls: [{ id: `call_${modelo.pedidos.length}`, type: 'function', function: { name: passo.tool.name, arguments: JSON.stringify(passo.tool.args) } }] }
    : { role: 'assistant', content: passo.content ?? '' };
  return { id: `chatcmpl-${modelo.pedidos.length}`, object: 'chat.completion', created: 1, model: p.model, choices: [{ index: 0, message, finish_reason: passo.tool ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
}

function sse(corpo: ReturnType<typeof resposta>): string {
  const c = corpo.choices[0]!;
  const delta = c.message.tool_calls ? { role: 'assistant', tool_calls: c.message.tool_calls.map((t, i) => ({ index: i, ...t })) } : { role: 'assistant', content: c.message.content };
  const pedaco = (d: unknown, fim: string | null) => `data: ${JSON.stringify({ id: corpo.id, object: 'chat.completion.chunk', created: 1, model: corpo.model, choices: [{ index: 0, delta: d, finish_reason: fim }] })}\n\n`;
  return pedaco(delta, null) + pedaco({}, c.finish_reason) + `data: ${JSON.stringify({ id: corpo.id, object: 'chat.completion.chunk', created: 1, model: corpo.model, choices: [], usage: corpo.usage })}\n\ndata: [DONE]\n\n`;
}

if (!LIGADO) {
  test('valor depois da dor no grafo real (pulado: SIMULACAO_E2E!=1)', { skip: true }, () => {});
} else {
  let servidor: Server;
  before(async () => {
    servidor = createServer((req, res) => {
      let corpo = '';
      req.on('data', (d) => (corpo += d));
      req.on('end', () => {
        const p = JSON.parse(corpo || '{}') as Pedido;
        modelo.pedidos.push(p);
        const passo = (modelo.roteiro.shift() ?? (() => ({ content: 'fim do roteiro' })))(p);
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
    process.env.OPENAI_BASE_URL = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/v1`;
    process.env.SIMULACAO_HOSTS_LIBERADOS = '127.0.0.1';
    const { instalarGuardaDeRede } = await import('./guarda-de-rede.js');
    instalarGuardaDeRede();
  });
  after(async () => {
    await new Promise((ok) => servidor.close(ok));
    const { prisma } = await import('../lib/prisma.js');
    await prisma.$disconnect();
  });

  async function preparar() {
    const { prisma } = await import('../lib/prisma.js');
    const { bancoEhDescartavel, semearUnidadeDeTeste, SLUG_DA_UNIDADE_DE_TESTE } = await import('../eval/simulacao/unidade-de-teste.js');
    assert.ok(bancoEhDescartavel(process.env.DATABASE_URL), 'só roda em banco local descartável');
    await semearUnidadeDeTeste(prisma);
    await prisma.unit.update({ where: { slug: SLUG_DA_UNIDADE_DE_TESTE }, data: { kommoSubdomain: 'conta-que-nao-existe-e2e', kommoAccessToken: 'token-falso' } });
    const unit = await prisma.unit.findUniqueOrThrow({ where: { slug: SLUG_DA_UNIDADE_DE_TESTE } });
    // a lista de unidades da regra é a trava do CÓDIGO: a unidade de teste entra nela só aqui (em memória)
    const { UNIDADES_DA_REGRA_DE_PRECO } = await import('../agent/preco-depois-da-dor.js');
    if (!UNIDADES_DA_REGRA_DE_PRECO.includes(unit.slug)) (UNIDADES_DA_REGRA_DE_PRECO as string[]).push(unit.slug);
    const { SpineService } = await import('../services/spine.service.js');
    const { feriadoNacional } = await import('../lib/feriados.js');
    const { agoraLocalISO } = await import('../agent/consulta-que-passou.js');
    const tz = unit.spineTimezone ?? 'America/Sao_Paulo';
    let t = Date.now() + 5 * 86_400_000;
    const util = () => {
      const d = agoraLocalISO(tz, new Date(t));
      return { d: d.slice(0, 10), dow: new Date(`${d.slice(0, 10)}T00:00:00Z`).getUTCDay() };
    };
    while (feriadoNacional(util().d) || !unit.spineAgendaDays.includes(util().dow)) t += 86_400_000;
    const spine = SpineService as unknown as Record<string, unknown>;
    spine.searchSchedules = async () => ({ ok: true, data: { schedules: [], total: 0, pages: 1 } });
    for (const n of ['createSchedule', 'cancelSchedule', 'createClient', 'createLead', 'convertLead', 'confirmSchedule']) {
      spine[n] = async () => {
        throw new Error(`ESCREVEU NA FRANQUIA: ${n}`);
      };
    }
    return { unit, DIA: util().d };
  }

  async function estado(slug: string, e: 'ligado' | 'seco' | 'desligado' | null) {
    const { _semearParaTeste } = await import('../lib/automacoes-estado.js');
    _semearParaTeste(e ? [{ slug, automacao: 'preco-depois-da-dor', estado: e }] : []);
  }

  async function turno(unit: Awaited<ReturnType<typeof preparar>>['unit'], falas: Array<{ role: 'user' | 'assistant'; content: string }>, roteiro: Array<(p: Pedido) => Passo>) {
    const { rodarSimulacaoDaClinica } = await import('./turno.js');
    modelo.pedidos.length = 0;
    modelo.roteiro.length = 0;
    modelo.roteiro.push(...roteiro);
    // thread novo a cada turno: o histórico vem das falas
    const r = await rodarSimulacaoDaClinica(unit, falas);
    assert.equal(r.ok, true, JSON.stringify(r));
    if (!r.ok) throw new Error('simulação falhou');
    const passos = r.simulacao.reescritas.map((x) => x.titulo).filter((t) => t.startsWith('💲'));
    return { r, passos, chamadas: modelo.pedidos.length };
  }

  test('dor-depois-preco: o modelo segura, a trava refaz UMA vez com a instrução e o valor da unidade sai (e o passo fica no rastro)', async () => {
    const { unit } = await preparar();
    await estado(unit.slug, 'ligado');
    const COM_VALOR = 'Entendo, hérnia na lombar incomoda mesmo. A consulta com o nosso especialista é R$ 350 no dia, ou R$ 250 pagando antes no Pix. Quer que eu veja os horários?';
    const { r, passos, chamadas } = await turno(unit, DOR_E_PRECO, [() => ({ content: SEM_VALOR }), () => ({ content: COM_VALOR })]);
    assert.equal(chamadas, 2, 'o modelo foi chamado de novo');
    assert.match(r.reply, /R\$ 350/);
    assert.match(r.reply, /R\$ 250/);
    assert.equal(passos.length, 1);
    assert.match(passos[0]!, /refeita com o valor/);
    const ultimo = modelo.pedidos[1]!.messages[modelo.pedidos[1]!.messages.length - 1]!;
    assert.equal(ultimo.role, 'user');
    assert.match(String(ultimo.content), /instrução interna/);
    assert.match(String(ultimo.content), /R\$ 350 no dia, ou R\$ 250 pagando antes no Pix/);
  });

  test('2 horários reais: a refeita consulta a agenda, o grafo roda a ferramenta e volta; sai o valor E os horários da agenda', async () => {
    const { unit, DIA } = await preparar();
    await estado(unit.slug, 'ligado');
    const { r, passos, chamadas } = await turno(unit, DOR_E_PRECO, [
      () => ({ content: SEM_VALOR }),
      () => ({ tool: { name: 'consultar_horarios', args: { data: DIA } } }),
      (p) => {
        const ult = [...p.messages].reverse().find((m) => m.role === 'tool');
        const hs = /: ([\d:, ]+)\./.exec(String(ult?.content ?? ''))?.[1]?.split(', ') ?? [];
        // O modelo de mentira SÓ põe o valor se a instrução do código chegou até esta volta (a mensagem de instrução da refeita não vai ao estado: tem de seguir no fim do sistema).
        const temAInstrucao = JSON.stringify(p.messages).includes('instrução interna');
        const valor = temAInstrucao ? 'A consulta com o nosso especialista é R$ 350 no dia, ou R$ 250 pagando antes no Pix. ' : '';
        return { content: `${valor}Tenho ${hs.slice(0, 2).join(' e ')} no dia ${DIA}. Qual fica melhor para você?` };
      },
    ]);
    assert.equal(chamadas, 3);
    assert.match(r.reply, /R\$ 350/);
    assert.match(r.reply, /Tenho \d{2}:\d{2} e \d{2}:\d{2}/, 'com 2 horários da agenda de verdade');
    assert.deepEqual(r.simulacao.ferramentas.map((f) => f.ferramenta), ['consultar_horarios']);
    assert.equal(passos.length, 2);
    assert.match(passos[0]!, /nova versão/);
    assert.match(passos[1]!, /refeita com o valor/);
  });

  test('a refeita consultou a agenda e a resposta da volta AINDA veio sem o valor: o código põe a frase do valor antes dela (horários da agenda ficam)', async () => {
    const { unit, DIA } = await preparar();
    await estado(unit.slug, 'ligado');
    const { r, passos, chamadas } = await turno(unit, DOR_E_PRECO, [
      () => ({ content: SEM_VALOR }),
      () => ({ tool: { name: 'consultar_horarios', args: { data: DIA } } }),
      (p) => {
        const ult = [...p.messages].reverse().find((m) => m.role === 'tool');
        const hs = /: ([\d:, ]+)\./.exec(String(ult?.content ?? ''))?.[1]?.split(', ') ?? [];
        return { content: `Tenho ${hs.slice(0, 2).join(' e ')} no dia ${DIA}. Qual fica melhor para você?` };
      },
    ]);
    assert.equal(chamadas, 3);
    assert.ok(r.reply.startsWith(`${FRASE}\n\nTenho `), 'a frase do valor vai antes da resposta da volta');
    assert.match(r.reply, /Tenho \d{2}:\d{2} e \d{2}:\d{2} no dia/, 'com os 2 horários da agenda');
    assert.equal(passos.length, 2);
    assert.match(passos[1]!, /o código pôs a frase do valor/);
  });

  test('a refeita usou uma ferramenta que GRAVA (passou à equipe): a resposta dela reflete isso e NÃO volta a original, mesmo sem o valor', async () => {
    const { unit } = await preparar();
    await estado(unit.slug, 'ligado');
    const AVISO = 'Vou passar você para a equipe agora, tudo bem?';
    const { r, passos, chamadas } = await turno(unit, DOR_E_PRECO, [
      () => ({ content: SEM_VALOR }),
      () => ({ tool: { name: 'pausar_ia', args: { motivo: 'o paciente pediu para falar com a equipe' } } }),
      () => ({ content: AVISO }),
    ]);
    assert.equal(chamadas, 3);
    assert.notEqual(r.reply, SEM_VALOR, 'não volta à original: a conversa já foi passada à equipe');
    assert.match(r.reply, /equipe/);
    assert.ok(passos.some((t) => /ficou a resposta dela/.test(t)), JSON.stringify(passos));
  });

  test('GARANTIA no fim: a trava pôs o valor e uma troca de texto DEPOIS (a «pergunta final») o apagou — o código põe a frase de novo antes de enviar', async () => {
    const { unit } = await preparar();
    await estado(unit.slug, 'ligado');
    // a refeita traz o valor mas SEM pergunta: a regra da pergunta final reescreve; a reescrita (do modelo de mentira) volta SEM o valor
    const { r, passos, chamadas } = await turno(unit, DOR_E_PRECO, [
      () => ({ content: SEM_VALOR }),
      () => ({ content: 'A consulta com o nosso especialista é R$ 350 no dia, ou R$ 250 pagando antes no Pix. A avaliação dura cerca de uma hora.' }),
      () => ({ content: 'Fico à disposição. Me conta mais um pouco do que você sente?' }),
    ]);
    assert.ok(chamadas >= 3, `chamadas ${chamadas}`);
    assert.match(r.reply, /R\$ 350/, 'o valor sobrevive à troca de texto de depois da trava');
    assert.ok(passos.some((t) => /o código pôs a frase do valor/.test(t)), JSON.stringify(passos));
  });

  test('o guardrail troca a resposta pela FALLBACK_PRECO (valor fora do catálogo): a garantia NÃO antepõe o valor a «deixa eu confirmar direito o valor»', async () => {
    const { unit } = await preparar();
    await estado(unit.slug, 'ligado');
    const { FALLBACK_PRECO } = await import('../agent/guardrail.js');
    const { r, passos } = await turno(unit, DOR_E_PRECO, [
      () => ({ content: SEM_VALOR }),
      () => ({ content: 'A consulta com o nosso especialista é R$ 350 no dia, ou R$ 250 pagando antes no Pix. O tratamento custa R$ 999. Qual horário fica melhor?' }),
    ]);
    assert.equal(r.reply.trim(), FALLBACK_PRECO.trim(), 'sai a frase do guardrail, sem o valor na frente');
    assert.ok(!passos.some((t) => /fim do turno|depois-do-guardrail/.test(t)));
  });

  test('a correção do `validar` (instrução pendente) NÃO é sobrescrita pela instrução da refeita que foi à agenda', async () => {
    const { readFileSync } = await import('node:fs');
    const graph = readFileSync(new URL('../agent/graph.ts', import.meta.url), 'utf8');
    assert.match(graph, /paraValidar\.instrucaoPendente, valorInstrucaoPendente\]/);
  });

  test('a refeita que inventa horário SEM consultar a agenda não passa: sai a original com a frase do valor (a trava da agenda roda antes e não a veria)', async () => {
    const { unit } = await preparar();
    await estado(unit.slug, 'ligado');
    const { r, passos, chamadas } = await turno(unit, DOR_E_PRECO, [
      () => ({ content: SEM_VALOR }),
      () => ({ content: 'A consulta com o nosso especialista é R$ 350 no dia, ou R$ 250 pagando antes no Pix. Tenho amanhã às 9h ou às 10h30, qual fica melhor?' }),
    ]);
    assert.equal(chamadas, 2);
    assert.equal(r.reply, `${FRASE}\n\n${SEM_VALOR}`, 'o horário inventado não chega ao paciente: sai a original com a frase do valor');
    assert.doesNotMatch(r.reply, /9h/);
    assert.equal(passos.length, 1);
    assert.match(passos[0]!, /o código pôs a frase do valor/);
  });

  test('texto pronto do anúncio → Sofia cumprimenta → «quanto custa?»: de cara, a trava NÃO age (a hérnia do anúncio não é «contar a dor»)', async () => {
    const { unit } = await preparar();
    await estado(unit.slug, 'ligado');
    const falas = [
      { role: 'user' as const, content: 'Olá! Tenho hérnia de disco e gostaria de agendar uma consulta!' },
      { role: 'assistant' as const, content: 'Olá! Aqui é a Sofia. Como posso te chamar?' },
      { role: 'user' as const, content: 'Quanto custa a consulta?' },
    ];
    const { r, passos, chamadas } = await turno(unit, falas, [() => ({ content: 'Já te explico! Onde dói e há quanto tempo?' }), () => ({ content: 'não deveria ser chamado: R$ 350' })]);
    assert.equal(chamadas, 1);
    assert.doesNotMatch(r.reply, /R\$/);
    assert.deepEqual(passos, []);
  });

  test('de cara (1ª pergunta, sem dor): nada muda, mesmo com a chave ligada', async () => {
    const { unit } = await preparar();
    await estado(unit.slug, 'ligado');
    const { r, passos, chamadas } = await turno(unit, [{ role: 'user', content: 'Oi, qual o valor da consulta?' }], [() => ({ content: 'Oi! Me conta um pouquinho o que você sente: onde dói?' })]);
    assert.equal(chamadas, 1);
    assert.doesNotMatch(r.reply, /R\$/);
    assert.deepEqual(passos, []);
  });

  test('chave DESLIGADA (o padrão): o modelo segura e nada muda — 1 chamada, sem passo', async () => {
    const { unit } = await preparar();
    await estado(unit.slug, null);
    const { r, passos, chamadas } = await turno(unit, DOR_E_PRECO, [() => ({ content: SEM_VALOR }), () => ({ content: 'não deveria ser chamado: R$ 350' })]);
    assert.equal(chamadas, 1);
    assert.equal(r.reply, SEM_VALOR);
    assert.deepEqual(passos, []);
  });

  test('«só no papel»: a resposta sai igual (sem 2ª chamada) e a clínica NÃO vê reescrita (o passo SECO fica só no rastro)', async () => {
    const { unit } = await preparar();
    await estado(unit.slug, 'seco');
    const { r, passos, chamadas } = await turno(unit, DOR_E_PRECO, [() => ({ content: SEM_VALOR }), () => ({ content: 'não deveria ser chamado: R$ 350' })]);
    assert.equal(chamadas, 1);
    assert.equal(r.reply, SEM_VALOR);
    assert.deepEqual(passos, [], 'o passo SECO não é reescrita (a resposta não muda) — o teste do passo está no CRM e no unitário');
  });

  test('a refeita TAMBÉM sem o valor: o código põe a frase do valor das fontes antes da original (o caminho seguro)', async () => {
    const { unit } = await preparar();
    await estado(unit.slug, 'ligado');
    const { r, passos, chamadas } = await turno(unit, DOR_E_PRECO, [() => ({ content: SEM_VALOR }), () => ({ content: 'Entendi! Pode me contar mais sobre a sua dor?' })]);
    assert.equal(chamadas, 2, 'uma refeita só');
    assert.equal(r.reply, `${FRASE}\n\n${SEM_VALOR}`, 'o CAMINHO SEGURO: a original com a frase do valor das fontes posta pelo código');
    assert.equal(passos.length, 1);
    assert.match(passos[0]!, /o código pôs a frase do valor/);
  });

  test('valor do TRATAMENTO nunca dispara', async () => {
    const { unit } = await preparar();
    await estado(unit.slug, 'ligado');
    const falas = [...DOR_E_PRECO.slice(0, 4), { role: 'user' as const, content: 'Quanto custa o tratamento?' }];
    const { passos, chamadas } = await turno(unit, falas, [() => ({ content: 'O valor do tratamento é definido na consulta, depois que o especialista examina. Quer ver horários?' })]);
    assert.equal(chamadas, 1);
    assert.deepEqual(passos, []);
  });

  test('unidade FORA da lista (Salto): a chave ligada na tela não vale — o código recusa', async () => {
    const { unit } = await preparar();
    const { UNIDADES_DA_REGRA_DE_PRECO } = await import('../agent/preco-depois-da-dor.js');
    const i = (UNIDADES_DA_REGRA_DE_PRECO as string[]).indexOf(unit.slug);
    (UNIDADES_DA_REGRA_DE_PRECO as string[]).splice(i, 1);
    try {
      await estado(unit.slug, 'ligado');
      const { r, passos, chamadas } = await turno(unit, DOR_E_PRECO, [() => ({ content: SEM_VALOR }), () => ({ content: 'não deveria ser chamado: R$ 350' })]);
      assert.equal(chamadas, 1);
      assert.equal(r.reply, SEM_VALOR);
      assert.deepEqual(passos, []);
    } finally {
      (UNIDADES_DA_REGRA_DE_PRECO as string[]).push(unit.slug);
    }
  });
}
