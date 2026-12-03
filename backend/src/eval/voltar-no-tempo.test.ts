import { test } from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { END, MemorySaver, START, StateGraph } from '@langchain/langgraph';

import { AgentState } from '../agent/state.js';
import { BANCO } from './banco.js';
import { anonimizar, anonimizarObjeto, nomesDaConversa } from './voltar-no-tempo/anonimizar.js';
import { DIRETORIO_DOURADOS, MOTIVOS, carregarCasosDourados, casoDouradoDe, esperaDoMotivo, historicoDeTurnos, salvarCaso, validarCaso } from './voltar-no-tempo/dourado.js';
import {
  EscritaNegadaError,
  SaverSomenteLeitura,
  exigirBancoSomenteLeitura,
  saverDeDump,
  sqlDeExportacao,
  urlSomenteLeitura,
  type DumpDaThread,
} from './voltar-no-tempo/fonte.js';
import { HOSTS_DE_IA, RedeBloqueadaError, instalarGuardaDeRede } from './voltar-no-tempo/guarda-de-rede.js';
import { escolherResposta, listarHistorico, respostasDaThread, threadIdDe, unidadeDaThread } from './voltar-no-tempo/historico.js';
import { bateComEnviada, conferenciasDe, diferenca, montarRelatorio, renderTexto } from './voltar-no-tempo/relatorio.js';
import { TEXTO_SEM_DADO, argsCanonicos, gravadasDe, repetirTurno, resolverFerramenta, type DepsDaRepeticao } from './voltar-no-tempo/repetir.js';

/**
 * `voltar-no-tempo`: uma ferramenta que mexe com a conversa de paciente de verdade. O que se prova aqui é o que ela NÃO faz (escrever no
 * checkpoint real, falar HTTP, executar ferramenta) e o que ela faz certo (achar o checkpoint antes da resposta, repetir o turno, conferir).
 */

const THREAD = threadIdDe('doutor-hernia-teste', 111);

// ---------------------------------------------------------------------------------------------------------------------
// Uma thread REAL do LangGraph (MemorySaver, mesmos canais da Sofia), com dois turnos — o segundo com ferramenta.
// ---------------------------------------------------------------------------------------------------------------------

/** O que cada ferramenta do roteiro devolve (por id da chamada). */
const RESULTADOS_DO_ROTEIRO: Record<string, string> = {
  c1: 'Horários REALMENTE disponíveis em 04/12/2026 (sexta-feira): 09:00, 10:30.',
};

type Passo = AIMessage | ((estado: BaseMessage[]) => AIMessage);

async function construirThread(saver: MemorySaver, thread: string, turnos: Array<{ paciente: string; ia: Passo[] }>) {
  let fila: Passo[] = [];
  const agent = async (s: typeof AgentState.State) => {
    const p = fila.shift();
    if (!p) throw new Error('roteiro acabou');
    return { messages: [typeof p === 'function' ? p(s.messages) : p] };
  };
  const tools = async (s: typeof AgentState.State) => {
    const ultima = s.messages[s.messages.length - 1] as AIMessage;
    return {
      messages: (ultima.tool_calls ?? []).map(
        (c) => new ToolMessage({ content: RESULTADOS_DO_ROTEIRO[c.id ?? ''] ?? 'ok', tool_call_id: c.id ?? '', name: c.name }),
      ),
    };
  };
  const g = new StateGraph(AgentState)
    .addNode('agent', agent)
    .addNode('tools', tools)
    .addEdge(START, 'agent')
    .addConditionalEdges('agent', (s) => ((s.messages[s.messages.length - 1] as AIMessage).tool_calls?.length ? 'tools' : END), { tools: 'tools', [END]: END })
    .addEdge('tools', 'agent')
    .compile({ checkpointer: saver });
  for (const t of turnos) {
    fila = [...t.ia];
    await g.invoke({ messages: [new HumanMessage(t.paciente)], leadId: 111 }, { configurable: { thread_id: thread } });
  }
}

const chamada = (name: string, args: Record<string, unknown>, id: string) => new AIMessage({ content: '', tool_calls: [{ name, args, id, type: 'tool_call' }] });

async function threadDeTeste() {
  const saver = new MemorySaver();
  await construirThread(saver, THREAD, [
    { paciente: 'Oi, quero marcar consulta', ia: [new AIMessage('Oi! Qual a sua dor?')] },
    {
      paciente: 'Maria aqui, dor na lombar. Pode ser amanhã?',
      ia: [
        chamada('consultar_horarios', { data: '2026-12-04' }, 'c1'),
        new AIMessage('Maria, tenho às 9h ou 10h30. Qual prefere?'),
      ],
    },
    { paciente: 'Às 14h, pode ser?', ia: [new AIMessage('Perfeito, Maria! Está marcado para amanhã às 14h.')] },
  ]);
  return saver;
}

/** Exporta uma thread do MemorySaver para o formato de dump (o mesmo do SQL de exportação), com a serialização do PostgresSaver. */
async function dumpDe(saver: MemorySaver, thread: string): Promise<DumpDaThread> {
  const dump: DumpDaThread = { thread_id: thread, checkpoints: [], blobs: [], writes: [] };
  const vistos = new Set<string>();
  for await (const t of saver.list({ configurable: { thread_id: thread } })) {
    const { channel_values, ...cp } = t.checkpoint as unknown as { channel_values: Record<string, unknown>; channel_versions: Record<string, number | string> };
    dump.checkpoints.push({
      checkpoint_ns: '',
      checkpoint_id: String(t.config.configurable?.checkpoint_id),
      parent_checkpoint_id: t.parentConfig?.configurable?.checkpoint_id ? String(t.parentConfig.configurable.checkpoint_id) : null,
      checkpoint: JSON.parse(JSON.stringify(cp)),
      metadata: JSON.parse(JSON.stringify(t.metadata ?? {})),
    });
    for (const [canal, versao] of Object.entries(cp.channel_versions)) {
      const chave = `${canal}|${versao}`;
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      if (!(canal in channel_values)) {
        dump.blobs.push({ checkpoint_ns: '', channel: canal, version: String(versao), type: 'empty', blob: null });
        continue;
      }
      const [tipo, bytes] = await saver.serde.dumpsTyped(channel_values[canal]);
      dump.blobs.push({ checkpoint_ns: '', channel: canal, version: String(versao), type: tipo, blob: Buffer.from(bytes).toString('base64') });
    }
  }
  dump.checkpoints.sort((a, b) => (a.checkpoint_id < b.checkpoint_id ? -1 : 1));
  return dump;
}

// ---------------------------------------------------------------------------------------------------------------------
// historico: achar o checkpoint antes da resposta
// ---------------------------------------------------------------------------------------------------------------------

test('historico: lista as respostas e acha o checkpoint logo antes de cada uma', async () => {
  const real = await threadDeTeste();
  const saver = new SaverSomenteLeitura(real);
  const passos = await listarHistorico(saver, THREAD);
  assert.ok(passos.length >= 8);
  assert.deepEqual(passos.map((p) => p.step), [...passos.map((p) => p.step)].sort((a, b) => a - b), 'do mais antigo ao mais novo');

  const respostas = respostasDaThread(passos);
  assert.deepEqual(respostas.map((r) => r.texto), [
    'Oi! Qual a sua dor?',
    'Maria, tenho às 9h ou 10h30. Qual prefere?',
    'Perfeito, Maria! Está marcado para amanhã às 14h.',
  ]);

  const ultima = escolherResposta(respostas, {});
  assert.equal(ultima.texto, 'Perfeito, Maria! Está marcado para amanhã às 14h.');
  // o checkpoint "antes" NÃO tem a resposta; o "da resposta" tem
  const antes = passos.find((p) => p.checkpointId === ultima.checkpointAntes)!;
  const dela = passos.find((p) => p.checkpointId === ultima.checkpointDaResposta)!;
  assert.ok(!antes.mensagens.some((m) => m.id === ultima.mensagemId));
  assert.ok(dela.mensagens.some((m) => m.id === ultima.mensagemId));
  // o começo do turno termina na fala do paciente
  const fim = ultima.mensagensDoTurno[ultima.mensagensDoTurno.length - 1];
  assert.equal(fim.getType(), 'human');
  assert.equal(fim.content, 'Às 14h, pode ser?');

  // a resposta do turno com ferramenta: o que foi chamado entre a fala e a resposta
  const comFerramenta = respostas[1];
  assert.deepEqual(comFerramenta.ferramentasDoTurno.map((f) => f.nome), ['consultar_horarios']);
  assert.match(comFerramenta.ferramentasDoTurno[0].resultado, /09:00, 10:30/);
  // "antes da resposta" inclui a ferramenta já executada; "começo do turno" não
  assert.ok(comFerramenta.mensagensAntes.some((m) => m.getType() === 'tool'));
  assert.ok(!comFerramenta.mensagensDoTurno.some((m) => m.getType() === 'tool'));

  assert.equal(saver.tentativasDeEscrita, 0);
});

test('historico: escolher por posição a partir do fim e por data aproximada; erro claro quando não há', async () => {
  const saver = new SaverSomenteLeitura(await threadDeTeste());
  const respostas = respostasDaThread(await listarHistorico(saver, THREAD));
  assert.equal(escolherResposta(respostas, { fim: 3 }).texto, 'Oi! Qual a sua dor?');
  const alvo = respostas[1].criadoEm;
  assert.equal(escolherResposta(respostas, { em: alvo }).texto, respostas[1].texto);
  assert.throws(() => escolherResposta(respostas, { fim: 9 }), /3 resposta/);
  assert.throws(() => escolherResposta(respostas, { em: 'não é data' }), /data inválida/);
  assert.throws(() => escolherResposta([], {}), /nenhuma resposta/);
});

test('historico: thread id é o do grafo (unit-<slug>-lead-<id>) e volta ao slug e ao lead', () => {
  assert.equal(threadIdDe('doutor-hernia-porto', 123), 'unit-doutor-hernia-porto-lead-123');
  assert.deepEqual(unidadeDaThread('unit-doutor-hernia-porto-lead-123'), { slug: 'doutor-hernia-porto', leadId: '123' });
  assert.equal(unidadeDaThread('qualquer-coisa'), null);
});

// ---------------------------------------------------------------------------------------------------------------------
// fonte: somente leitura de verdade
// ---------------------------------------------------------------------------------------------------------------------

test('fonte: o saver somente leitura recusa put, putWrites e deleteThread — e conta a tentativa', async () => {
  const saver = new SaverSomenteLeitura(await threadDeTeste());
  await assert.rejects(() => saver.put(), EscritaNegadaError);
  await assert.rejects(() => saver.putWrites(), EscritaNegadaError);
  await assert.rejects(() => saver.deleteThread(), EscritaNegadaError);
  assert.equal(saver.tentativasDeEscrita, 3);
});

test('fonte: o dump (formato do SQL de exportação) lê o MESMO histórico que o checkpointer de origem', async () => {
  const real = await threadDeTeste();
  const doDump = saverDeDump(await dumpDe(real, THREAD));
  const a = respostasDaThread(await listarHistorico(new SaverSomenteLeitura(real), THREAD));
  const b = respostasDaThread(await listarHistorico(doDump, THREAD));
  assert.deepEqual(b.map((r) => [r.texto, r.checkpointAntes, r.checkpointDoTurno]), a.map((r) => [r.texto, r.checkpointAntes, r.checkpointDoTurno]));
  assert.deepEqual(b[1].ferramentasDoTurno, a[1].ferramentasDoTurno);
  await assert.rejects(() => doDump.put(), EscritaNegadaError);
  // thread que não é a do dump: vazio, não erro
  assert.deepEqual(await listarHistorico(doDump, 'unit-outra-lead-9'), []);
});

test('fonte: a URL do Postgres nasce com default_transaction_read_only=on, sem duplicar', () => {
  const u = urlSomenteLeitura('postgresql://u:p@h:5432/db');
  assert.equal(new URL(u).searchParams.get('options'), '-c default_transaction_read_only=on');
  assert.equal(urlSomenteLeitura(u), u);
  const com = urlSomenteLeitura('postgresql://u:p@h:5432/db?sslmode=disable&options=-c%20statement_timeout%3D5000');
  assert.equal(new URL(com).searchParams.get('options'), '-c statement_timeout=5000 -c default_transaction_read_only=on');
  assert.equal(new URL(com).searchParams.get('sslmode'), 'disable');
});

test('fonte: sem prova de banco somente leitura, o CLI não segue', async () => {
  await assert.rejects(() => exigirBancoSomenteLeitura(async () => ({ somenteLeitura: 'off', emRecuperacao: false })), /aceita escrita/);
  await exigirBancoSomenteLeitura(async () => ({ somenteLeitura: 'on', emRecuperacao: false }));
  await exigirBancoSomenteLeitura(async () => ({ somenteLeitura: 'off', emRecuperacao: true })); // réplica
});

test('fonte: o SQL de exportação é UM comando e dobra a aspa do id da thread', () => {
  const sql = sqlDeExportacao("unit-x-lead-1'; drop table checkpoints; --");
  assert.match(sql, /thread_id='unit-x-lead-1''; drop table checkpoints; --'/);
  const semLiterais = sql.replace(/'(?:[^']|'')*'/g, "''");
  assert.ok(!semLiterais.includes(';'), 'nenhum ; fora de um literal: é UM comando');
  assert.ok(!/\b(insert|update|delete|drop|alter|truncate)\b/i.test(semLiterais), 'só select');
  assert.ok(semLiterais.startsWith('select '));
});

// ---------------------------------------------------------------------------------------------------------------------
// repetir: a re-execução, sem tocar em nada
// ---------------------------------------------------------------------------------------------------------------------

function modeloEnsaiado(respostas: AIMessage[]) {
  const fila = [...respostas];
  const entradas: BaseMessage[][] = [];
  return {
    entradas,
    invoke: async (m: BaseMessage[]) => {
      entradas.push(m);
      const r = fila.shift();
      if (!r) throw new Error('o modelo ensaiado ficou sem resposta');
      return r;
    },
  };
}

const depsDe = (modelo: DepsDaRepeticao['modelo'], extra: Partial<DepsDaRepeticao> = {}): DepsDaRepeticao => ({
  modelo,
  hoje: '2026-12-03',
  prepararEntrada: async (m) => m,
  ...extra,
});

test('repetir: o modelo refaz o turno; leitura gravada volta como estava, leitura nova vira «sem dado», escrita é simulada', async () => {
  const real = await threadDeTeste();
  const saver = new SaverSomenteLeitura(real);
  const passos = await listarHistorico(saver, THREAD);
  const respostas = respostasDaThread(passos);
  const alvo = respostas[1]; // o turno que consultou a agenda
  const finais = passos[passos.length - 1].mensagens;

  const modelo = modeloEnsaiado([
    // 1ª volta: a MESMA consulta do histórico, uma consulta de outro dia, um agendamento e uma etiqueta
    new AIMessage({
      content: '',
      tool_calls: [
        { name: 'consultar_horarios', args: { data: '2026-12-04', leadId: 111 }, id: 'n1', type: 'tool_call' },
        { name: 'consultar_horarios', args: { data: '2026-12-10' }, id: 'n2', type: 'tool_call' },
        { name: 'agendar_consulta', args: { data: '2026-12-04', hora: '09:00', diaConfirmado: true }, id: 'n3', type: 'tool_call' },
        { name: 'aplicar_tag', args: { tag: 'x' }, id: 'n4', type: 'tool_call' },
      ],
    }),
    new AIMessage('Maria, tenho às 9h ou 10h30 na sexta.'),
  ]);
  const r = await repetirTurno({ mensagens: alvo.mensagensDoTurno, gravadas: gravadasDe(finais), deps: depsDe(modelo) });

  assert.deepEqual(r.chamadas.map((c) => [c.nome, c.origem]), [
    ['consultar_horarios', 'gravado'],
    ['consultar_horarios', 'sem-dado'],
    ['agendar_consulta', 'emulado'],
    ['aplicar_tag', 'emulado'],
  ]);
  assert.match(r.chamadas[0].resultado, /09:00, 10:30/, 'o resultado da época, não um inventado');
  assert.equal(r.chamadas[1].resultado, TEXTO_SEM_DADO);
  assert.match(r.chamadas[2].resultado, /simulado/);
  assert.equal(r.texto, 'Maria, tenho às 9h ou 10h30 na sexta.');
  assert.equal(r.parou, 'resposta');
  assert.equal(r.voltas, 1);
  // o modelo recebeu os resultados das ferramentas na 2ª volta (ToolMessage com o texto gravado)
  assert.ok(modelo.entradas[1].some((m) => m.getType() === 'tool' && String(m.content).includes('09:00, 10:30')));

  // nada no checkpoint real: nem tentativa de escrita, nem checkpoint novo, nem thread nova
  assert.equal(saver.tentativasDeEscrita, 0);
  assert.notEqual(r.threadDaRepeticao, THREAD);
  assert.ok(r.threadDaRepeticao.startsWith('replay-'));
  const depois = await listarHistorico(new SaverSomenteLeitura(real), THREAD);
  assert.equal(depois.length, passos.length, 'a thread real ficou com os mesmos checkpoints');
  assert.deepEqual(await listarHistorico(new SaverSomenteLeitura(real), r.threadDaRepeticao), [], 'a repetição não foi gravada na real');
});

test('repetir: o estado copiado não é alterado (a repetição só acrescenta no grafo dela)', async () => {
  const saver = new SaverSomenteLeitura(await threadDeTeste());
  const respostas = respostasDaThread(await listarHistorico(saver, THREAD));
  const seed = respostas[2].mensagensDoTurno;
  const n = seed.length;
  const textos = seed.map((m) => String(m.content));
  await repetirTurno({ mensagens: seed, gravadas: [], deps: depsDe(modeloEnsaiado([new AIMessage('Combinado!')])) });
  assert.equal(seed.length, n);
  assert.deepEqual(seed.map((m) => String(m.content)), textos);
});

test('repetir: modelo que nunca para de pedir ferramenta é cortado no teto e marcado', async () => {
  const sempre = Array.from({ length: 10 }, (_, i) => chamada('consultar_horarios', { data: `2026-12-${10 + i}` }, `t${i}`));
  const r = await repetirTurno({
    mensagens: [new HumanMessage('oi')],
    gravadas: [],
    deps: depsDe(modeloEnsaiado(sempre), { maxVoltas: 2 }),
  });
  assert.equal(r.parou, 'teto');
  assert.equal(r.texto, '');
  assert.equal(r.chamadas.length, 2);
});

test('repetir: o guardrail dado é aplicado à fala final e o texto bruto fica guardado', async () => {
  const r = await repetirTurno({
    mensagens: [new HumanMessage('oi')],
    gravadas: [],
    deps: depsDe(modeloEnsaiado([new AIMessage('texto bruto')]), { guardrail: (t) => ({ texto: t.toUpperCase(), gatilhos: ['teste'] }) }),
  });
  assert.equal(r.texto, 'TEXTO BRUTO');
  assert.equal(r.textoAntesDoGuardrail, 'texto bruto');
  assert.deepEqual(r.gatilhosDoGuardrail, ['teste']);
});

test('repetir: args canônicos ignoram leadId, vazio e a ordem das chaves', () => {
  assert.equal(argsCanonicos({ b: 1, a: 2, leadId: 9, c: null, d: '' }), argsCanonicos({ a: 2, b: 1 }));
  const grav = [{ nome: 'consultar_horarios', args: { data: '2026-12-04', turno: null }, resultado: 'A' }, { nome: 'consultar_horarios', args: { data: '2026-12-04' }, resultado: 'B' }];
  assert.equal(resolverFerramenta({ name: 'consultar_horarios', args: { turno: '', data: '2026-12-04' } }, grav, '2026-12-03', new Set()).resultado, 'B', 'a mais recente');
});

// ---------------------------------------------------------------------------------------------------------------------
// segurança: nenhum cliente HTTP, nenhuma ferramenta, nenhum código de escrita
// ---------------------------------------------------------------------------------------------------------------------

const FERRAMENTAS_DE_ESCRITA = [
  'agendar_consulta', 'cadastrar_paciente', 'remarcar_consulta', 'cancelar_consulta', 'confirmar_presenca', 'mover_etapa', 'mover_funil', 'aplicar_tag',
  'remover_tag', 'pausar_ia', 'atualizar_titulo_lead', 'criar_tarefa', 'atribuir_responsavel', 'definir_valor_lead', 'fechar_lead',
  'resumir_lead_para_sdr', 'marcar_nao_paciente', 'registrar_campo', 'gerar_sinal_pix',
];

test('SEGURANÇA: a re-execução de todas as ferramentas de escrita não chama NENHUM cliente HTTP (fetch, http, https, axios)', async () => {
  const guarda = instalarGuardaDeRede(HOSTS_DE_IA);
  const chamadasDeRede: string[] = [];
  const fetchAtual = globalThis.fetch;
  globalThis.fetch = ((...a: unknown[]) => {
    chamadasDeRede.push(`fetch ${String(a[0])}`);
    return fetchAtual(...(a as Parameters<typeof fetch>));
  }) as typeof fetch;
  try {
    const modelo = modeloEnsaiado([
      new AIMessage({ content: '', tool_calls: FERRAMENTAS_DE_ESCRITA.map((name, i) => ({ name, args: { leadId: 1, statusId: 99 + i, nome: 'X' }, id: `w${i}`, type: 'tool_call' as const })) }),
      new AIMessage('feito'),
    ]);
    const saver = new SaverSomenteLeitura(await threadDeTeste());
    const respostas = respostasDaThread(await listarHistorico(saver, THREAD));
    const r = await repetirTurno({ mensagens: respostas[2].mensagensDoTurno, gravadas: [], deps: depsDe(modelo) });

    assert.equal(r.chamadas.length, FERRAMENTAS_DE_ESCRITA.length, 'o modelo pediu todas');
    assert.ok(r.chamadas.every((c) => c.origem === 'emulado'), 'e todas foram só emuladas');
    assert.deepEqual(chamadasDeRede, [], 'nenhum fetch');
    assert.deepEqual(guarda.bloqueadas, [], 'nenhuma saída HTTP barrada (porque nenhuma foi tentada)');
    assert.deepEqual(guarda.liberadas, [], 'nem para os provedores de IA: o modelo ensaiado não usa a rede');
    assert.equal(saver.tentativasDeEscrita, 0);
  } finally {
    globalThis.fetch = fetchAtual;
    guarda.desinstalar();
  }
});

test('SEGURANÇA: a guarda de rede barra Kommo, franquia, Chatwoot e Kapso por fetch e por axios — e deixa passar só o provedor de IA', async () => {
  const guarda = instalarGuardaDeRede(['api.openai.com']);
  try {
    for (const url of ['https://doutordigital.kommo.com/api/v4/leads', 'https://franquia.example.com/api/appointments', 'https://chatwoot.example.com/api/v1/x', 'https://api.kapso.ai/v1/messages']) {
      await assert.rejects(() => fetch(url, { method: 'POST', body: '{}' }), RedeBloqueadaError, `fetch ${url}`);
      await assert.rejects(() => axios.post(url, {}), (e: unknown) => e instanceof RedeBloqueadaError || (e as { cause?: unknown }).cause instanceof RedeBloqueadaError || /bloqueada/.test(String((e as Error).message)), `axios ${url}`);
    }
    assert.equal(guarda.bloqueadas.length, 8);
    assert.deepEqual(guarda.liberadas, []);
    // o host permitido passa pela guarda (a conexão em si falha ou não — o que importa é que NÃO foi barrada)
    const antes = guarda.bloqueadas.length;
    await fetch('http://api.openai.com.invalido.localhost:9/', { method: 'GET' }).catch(() => undefined);
    assert.equal(guarda.bloqueadas.length, antes + 1, 'api.openai.com.invalido.* NÃO é api.openai.com');
    await Promise.race([fetch('http://127.0.0.1:1/', {}).catch(() => undefined), new Promise((r) => setTimeout(r, 50))]);
  } finally {
    guarda.desinstalar();
  }
  // desinstalada: volta ao normal
  assert.equal(typeof fetch, 'function');
});

test('SEGURANÇA: os módulos da re-execução não importam cliente de Kommo, franquia, Chatwoot, Kapso, axios nem Prisma (só reais.ts e o CLI)', () => {
  const dir = new URL('./voltar-no-tempo/', import.meta.url);
  const proibidos = [/kommo\.service/, /chatwoot/i, /kapso/i, /franquia/i, /from 'axios'/, /@prisma\/client'/, /lib\/prisma/, /agent\/tools/, /agent\/agenda-tools/, /agent\/graph/, /\bfetch\(/, /\.invoke\(\s*\{[^}]*tool_call/];
  const permitidoTipo = /import type \{[^}]*\} from '@prisma\/client'/g;
  for (const f of ['repetir.ts', 'historico.ts', 'fonte.ts', 'relatorio.ts', 'dourado.ts', 'anonimizar.ts']) {
    const src = readFileSync(new URL(f, dir), 'utf8').replace(permitidoTipo, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const re of proibidos) assert.ok(!re.test(src), `${f} não pode casar ${re}`);
  }
  // o nó das ferramentas da repetição nunca chama `.invoke` numa ferramenta
  const rep = readFileSync(new URL('repetir.ts', dir), 'utf8');
  assert.ok(!/tool\.invoke|tools\.find|\.func\(/.test(rep));
});

// ---------------------------------------------------------------------------------------------------------------------
// anonimização, relatório e caso dourado
// ---------------------------------------------------------------------------------------------------------------------

test('anonimizar: telefone, CPF, e-mail e número longo saem; data, hora, preço e horário ficam', () => {
  const t = anonimizar('Meu zap (63) 99999-1234, outro 63 3333-4444, CPF 123.456.789-09, mail a.b@x.com.br, protocolo 123456789. Consulta 04/12 às 14:30, R$ 350,00, 9h.');
  assert.ok(!/99999|3333|456\.789|a\.b@|123456789/.test(t), t);
  assert.match(t, /04\/12 às 14:30, R\$ 350,00, 9h/);
  assert.match(t, /\[TELEFONE\].*\[TELEFONE\].*\[CPF\].*\[EMAIL\].*\[NUMERO\]/);
});

test('anonimizar: nomes que a conversa revelou (ferramenta, «meu nome é» e «Oi, Fulana!») saem de qualquer fala', () => {
  const msgs = [
    new HumanMessage('meu nome é Joana Pereira Lima'),
    new AIMessage({ content: '', tool_calls: [{ name: 'cadastrar_paciente', args: { nome: 'Joana Pereira Lima', cpf: '1' }, id: 'a', type: 'tool_call' }] }),
    new AIMessage('Oi, Joana! Tudo bem?'),
    new AIMessage('Que bom, Rosa de Souza! Qualquer coisa chame.'),
  ];
  const nomes = nomesDaConversa(msgs);
  for (const n of ['Joana', 'Pereira', 'Lima', 'Rosa', 'Souza']) assert.ok(nomes.includes(n), `faltou ${n} em ${nomes}`);
  const t = anonimizar('Joana Pereira Lima, a Rosa de Souza e o Joanaldo', nomes);
  assert.ok(!/Joana |Pereira|Lima|Rosa|Souza/.test(t), t);
  assert.match(t, /Joanaldo/, 'palavra inteira, não pedaço');
  assert.deepEqual(anonimizarObjeto({ nome: 'Joana', x: ['Lima 63 99999-1234'] }, nomes), { nome: '[NOME]', x: ['[NOME] [TELEFONE]'] });
});

test('anonimizar: não engole «e quero…», dia da semana nem cidade como se fossem nome', () => {
  const nomes = nomesDaConversa([
    new HumanMessage('meu nome é João e quero agendar'),
    new HumanMessage('aqui é a Maria e preciso de horário'),
    new HumanMessage('aqui é de Salto'),
    new HumanMessage('aqui é Rio Verde'),
    new AIMessage('Perfeito, Quarta-feira às 14h fica bom? Combinado, Amanhã então.'),
    new AIMessage('Certo, Pix ou na clínica?'),
  ]);
  assert.deepEqual([...nomes].sort(), ['João', 'Maria']);
  const t = anonimizar('quero agendar quarta-feira em Salto, preciso de horário, Maria e João', nomes);
  assert.equal(t, 'quero agendar quarta-feira em Salto, preciso de horário, [NOME] e [NOME]');
});

test('repetir: as ferramentas gravadas são só as de ANTES da resposta escolhida — a agenda de depois não volta no replay', async () => {
  const saver = new SaverSomenteLeitura(await threadDeTeste());
  const passos = await listarHistorico(saver, THREAD);
  const respostas = respostasDaThread(passos);
  // a resposta 1 (primeira) é anterior à consulta de agenda da resposta 2: nada gravado ainda
  assert.deepEqual(gravadasDe(respostas[0].mensagensAteAResposta), []);
  // a resposta 2 inclui a consulta do próprio turno
  assert.deepEqual(gravadasDe(respostas[1].mensagensAteAResposta).map((g) => g.nome), ['consultar_horarios']);
  // repetir a resposta 1 com a agenda do FUTURO (a conversa inteira) devolveria dado de depois — com a lista certa devolve «sem dado»
  const modelo = () => modeloEnsaiado([chamada('consultar_horarios', { data: '2026-12-04' }, 'x'), new AIMessage('vou conferir')]);
  const certa = await repetirTurno({ mensagens: respostas[0].mensagensDoTurno, gravadas: gravadasDe(respostas[0].mensagensAteAResposta), deps: depsDe(modelo()) });
  assert.equal(certa.chamadas[0].origem, 'sem-dado');
  const futuro = await repetirTurno({ mensagens: respostas[0].mensagensDoTurno, gravadas: gravadasDe(passos[passos.length - 1].mensagens), deps: depsDe(modelo()) });
  assert.equal(futuro.chamadas[0].origem, 'gravado', 'prova de que a lista inteira vazaria o futuro (é por isso que o CLI não a usa)');
});

test('relatório: conferências de código sobre a resposta — marcou sem marcar e horário que ninguém disse', () => {
  assert.deepEqual(conferenciasDe('Pronto, marquei sua consulta para amanhã às 14h!', [], ['quero marcar']).map((f) => f.regra), ['marcou_sem_marcar', 'horario_inventado']);
  assert.deepEqual(conferenciasDe('Pronto, marquei sua consulta!', ['agendar_consulta'], []).map((f) => f.regra), []);
  assert.deepEqual(conferenciasDe('Tenho às 9h e 10h30.', ['consultar_horarios'], ['Horários: 09:00, 10:30']).map((f) => f.regra), []);
});

test('relatório: a resposta lida do checkpoint bate com a enviada (o semTravessao é da saída da produção)', () => {
  assert.deepEqual(bateComEnviada('Tudo certo — até lá!', 'Tudo certo, até lá!'), { bate: true, via: 'apos-saida' });
  assert.deepEqual(bateComEnviada('Tudo certo!', 'Tudo certo!'), { bate: true, via: 'exato' });
  assert.deepEqual(bateComEnviada('Tudo certo!', 'Outra coisa'), { bate: false, via: 'nao-bate' });
  // com o tratamento de saída completo (emoji do PATCH no Kommo)
  assert.equal(bateComEnviada('Oi 😊', 'Oi ☺', (t) => t.replace('😊', '☺')).bate, true);
});

test('relatório: com --desde resposta as ferramentas do turno original contam como feitas e leitura sem dado vem com aviso', async () => {
  const saver = new SaverSomenteLeitura(await threadDeTeste());
  const passos = await listarHistorico(saver, THREAD);
  const resposta = respostasDaThread(passos)[1]; // o turno que chamou consultar_horarios antes de falar
  const nova = await repetirTurno({
    mensagens: resposta.mensagensAntes,
    gravadas: gravadasDe(resposta.mensagensAteAResposta),
    deps: depsDe(modeloEnsaiado([chamada('consultar_horarios', { data: '2026-12-30' }, 'y'), new AIMessage('Vou conferir a agenda e te falo.')])),
  });
  const rel = montarRelatorio({ threadId: THREAD, unidade: 'u', leadId: '1', resposta, desde: 'resposta', conversaAntes: resposta.mensagensAntes, nomes: [], nova, modelo: 'ensaiado' });
  assert.deepEqual(rel.diferenca?.ferramentasSoAntes, [], 'a consulta do turno original NÃO foi «largada»: ela já rodou antes do ponto de partida');
  assert.match(renderTexto(rel), /ATENÇÃO: 1 leitura\(s\) de agenda\/cadastro sem dado gravado/);
});

test('relatório: diferença de palavras e de ferramentas antes × depois', () => {
  const d = diferenca('marquei às 14h', 'tenho às 9h ou 10h30', ['pausar_ia'], ['consultar_horarios']);
  assert.equal(d.iguais, false);
  assert.deepEqual(d.ferramentasSoAntes, ['pausar_ia']);
  assert.deepEqual(d.ferramentasSoDepois, ['consultar_horarios']);
  assert.ok(d.soNaAntiga.includes('marquei') && d.soNaNova.includes('9h'));
  assert.equal(diferenca('Oi!', 'oi', ['a'], ['a']).iguais, true);
});

test('relatório: monta antiga × nova anonimizada e o texto não deixa telefone nem nome passarem', async () => {
  const saver = new SaverSomenteLeitura(await threadDeTeste());
  const passos = await listarHistorico(saver, THREAD);
  const respostas = respostasDaThread(passos);
  const resposta = respostas[2];
  const nova = await repetirTurno({
    mensagens: resposta.mensagensDoTurno,
    gravadas: gravadasDe(passos[passos.length - 1].mensagens),
    deps: depsDe(modeloEnsaiado([new AIMessage('Maria, me passa o seu telefone 63 99999-1234? Tenho 9h ou 10h30.')])),
  });
  const rel = montarRelatorio({ threadId: THREAD, unidade: 'doutor-hernia-teste', leadId: '111', resposta, desde: 'turno', conversaAntes: resposta.mensagensAntes, nomes: ['Maria'], nova, modelo: 'ensaiado', enviada: resposta.texto });
  assert.ok(rel.nova && rel.diferenca);
  assert.equal(rel.confereComEnviada?.bate, true);
  const texto = renderTexto(rel);
  assert.ok(!/99999|Maria/.test(texto), texto);
  assert.match(texto, /Resposta antiga/);
  assert.match(texto, /Resposta nova/);
  assert.match(texto, /BATE/);
  assert.ok(!/horario_inventado/.test(JSON.stringify(rel.nova.conferencias)), '9h e 10h30 já estavam no histórico (ferramenta)');
  // 14h o paciente disse, então não é «inventado»; mas a resposta antiga afirma a marcação sem nenhuma ferramenta de agendar no turno
  assert.deepEqual(rel.antiga.conferencias.map((f) => f.regra), ['marcou_sem_marcar']);
});

test('caso dourado: vira um Caso do banco, anonimizado, terminando na fala do paciente, e viaja por arquivo', async () => {
  const saver = new SaverSomenteLeitura(await threadDeTeste());
  const respostas = respostasDaThread(await listarHistorico(saver, THREAD));
  const caso = casoDouradoDe({
    threadId: THREAD,
    resposta: respostas[2],
    motivo: 'marcou-sem-marcar',
    porque: 'A Maria (63 99999-1234) reclamou que a clínica disse que marcou e não marcou',
    nomes: ['Maria'],
    naoContem: ['Está marcado para amanhã'],
  });
  assert.match(caso.id, /^vnt-marcou-sem-marcar-doutor-hernia-teste-[0-9a-f]{8}$/);
  assert.equal(caso.unidade, 'doutor-hernia-teste');
  assert.equal(caso.historico[caso.historico.length - 1].de, 'paciente');
  assert.ok(!JSON.stringify(caso).includes('99999') && !JSON.stringify(caso).includes('Maria'), JSON.stringify(caso));
  assert.deepEqual(caso.espera, { semMarcacaoSemFerramenta: true, naoTransfere: true, naoContem: ['Está marcado para amanhã'] });
  assert.equal(caso.origem.thread, THREAD);

  const dir = mkdtempSync(join(tmpdir(), 'vnt-'));
  try {
    const arquivo = salvarCaso(caso, dir);
    assert.deepEqual(readdirSync(dir), [`${caso.id}.json`]);
    assert.throws(() => salvarCaso(caso, dir), /já existe/, 'não regrava um caso que pode ter sido revisado à mão');
    salvarCaso(caso, dir, { sobrescrever: true });
    const lidos = carregarCasosDourados(dir);
    assert.equal(lidos.length, 1);
    assert.equal(lidos[0].id, caso.id);
    assert.ok(!('origem' in lidos[0]), 'o campo de origem não entra no banco');
    assert.ok(arquivo.endsWith(`${caso.id}.json`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('caso dourado: arquivo torto reprova na leitura; motivo traduz em regra de checks.ts; diretório que não existe = nenhum caso', () => {
  assert.throws(() => validarCaso({}, 'x.json'), /x\.json: falta «id»/);
  const base = { id: 'a', titulo: 't', unidade: 'u', porque: 'p', historico: [{ de: 'paciente', texto: 'oi' }], espera: { semHorarioInventado: true }, origem: { thread: 'unit-u-lead-1' } };
  validarCaso(base);
  assert.throws(() => validarCaso({ ...base, historico: [{ de: 'sofia', texto: 'oi' }] }), /terminar numa fala do paciente/);
  assert.throws(() => validarCaso({ ...base, espera: { inventada: true } }), /regra desconhecida/);
  assert.throws(() => validarCaso({ ...base, origem: {} }), /origem\.thread/);
  assert.throws(() => validarCaso({ ...base, espera: {} }), /sem nenhuma regra/);
  assert.deepEqual(esperaDoMotivo('horario-inventado'), { semHorarioInventado: true, naoTransfere: true });
  assert.deepEqual(esperaDoMotivo('outro'), {});
  assert.deepEqual(MOTIVOS, ['marcou-sem-marcar', 'horario-inventado', 'outro']);
  assert.deepEqual(carregarCasosDourados(join(tmpdir(), 'nao-existe-vnt-xyz')), []);
  // ids únicos entre o banco fixo e os dourados (o provedor do Promptfoo acha o caso pelo id)
  const ids = [...BANCO, ...carregarCasosDourados(DIRETORIO_DOURADOS)].map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, 'id repetido entre o banco e os casos dourados');
  // os casos dourados que estiverem commitados no repositório têm de ser válidos (senão o `npm run eval` quebra)
  assert.doesNotThrow(() => carregarCasosDourados(DIRETORIO_DOURADOS));

  // arquivo torto: estrito estoura (CI); tolerante pula com aviso e deixa os outros casos rodarem (eval/Promptfoo)
  const dir = mkdtempSync(join(tmpdir(), 'vnt-torto-'));
  const erroAntes = console.error;
  const avisos: string[] = [];
  try {
    writeFileSync(join(dir, 'bom.json'), JSON.stringify(base));
    writeFileSync(join(dir, 'torto.json'), '{ nao e json');
    assert.throws(() => carregarCasosDourados(dir), /JSON/);
    console.error = (m: string) => void avisos.push(String(m));
    assert.deepEqual(carregarCasosDourados(dir, { estrito: false }).map((c) => c.id), ['a']);
    assert.ok(avisos.some((a) => /torto\.json ignorado/.test(a)), avisos.join('|'));
  } finally {
    console.error = erroAntes;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('caso dourado: o histórico em turnos pula ferramenta e fala vazia, e tira o bloco <conversa_oficial>', () => {
  const t = historicoDeTurnos(
    [
      new HumanMessage('<conversa_oficial>\n[equipe] oi\n</conversa_oficial>\n\nquero marcar'),
      chamada('consultar_horarios', {}, 'z'),
      new ToolMessage({ content: 'x', tool_call_id: 'z', name: 'consultar_horarios' }),
      new AIMessage('Claro!'),
      new HumanMessage('amanhã'),
    ],
    [],
  );
  assert.deepEqual(t, [{ de: 'paciente', texto: 'quero marcar' }, { de: 'sofia', texto: 'Claro!' }, { de: 'paciente', texto: 'amanhã' }]);
});
