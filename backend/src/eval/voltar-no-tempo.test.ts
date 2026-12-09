import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { END, MemorySaver, START, StateGraph } from '@langchain/langgraph';

import { AgentState } from '../agent/state.js';
import { BANCO } from './banco.js';
import { achadosDeDadoPessoal, anonimizar, anonimizarObjeto, nomesDaConversa } from './voltar-no-tempo/anonimizar.js';
import { DIRETORIO_DOURADOS, MOTIVOS, carregarCasosDourados, carregarCasosLocaisSePedido, casoDouradoDe, casosLocaisPedidos, dentroDoRepositorio, esperaDoMotivo, historicoDeTurnos, horariosSoNaFerramenta, salvarCaso, validarCaso } from './voltar-no-tempo/dourado.js';
import {
  EscritaNegadaError,
  SaverSomenteLeitura,
  exigirBancoSomenteLeitura,
  saverDeDump,
  sqlDeExportacao,
  urlSomenteLeitura,
  type DumpDaThread,
} from './voltar-no-tempo/fonte.js';
import { escolherResposta, listarHistorico, respostasDaThread, threadIdDe, unidadeDaThread, type PassoDoHistorico } from './voltar-no-tempo/historico.js';
import { bateComEnviada, conferenciasDe, montarRelatorio, renderTexto } from './voltar-no-tempo/relatorio.js';

/**
 * `voltar-no-tempo`: uma ferramenta que mexe com a conversa de paciente de verdade. O que se prova aqui é o que ela NÃO faz (escrever no
 * checkpoint real, falar HTTP, executar ferramenta) e o que ela faz certo (achar o checkpoint antes da resposta, repetir o turno, conferir).
 */

const THREAD = threadIdDe('doutor-hernia-teste', 111);

/**
 * O id do lead aparece no texto como número inteiro? Com borda: o caso carrega ids hexadecimais sorteados (checkpoints do MemorySaver e hashes),
 * e a substring «111» dentro de um deles não é vazamento (a busca por substring derrubava ~0,4% das rodadas).
 */
const contemIdDoLead = (texto: string, id: number | string) => new RegExp(`(?<![0-9A-Za-z])${id}(?![0-9A-Za-z])`).test(texto);

test('contemIdDoLead: hex sorteado com «111» dentro não é o id do lead; o id solto (JSON, thread, chave) é', () => {
  assert.equal(contemIdDoLead('{"checkpointAntes":"1ef111aa-0b11-6111-8001-a1112b3c4d5e","id":"vnt-x-slug-9111f0aa"}', 111), false);
  assert.equal(contemIdDoLead('{"origem":{"thread":"slug#0a111b222c33"}}', 111), false);
  assert.equal(contemIdDoLead('{"leadId":111}', 111), true);
  assert.equal(contemIdDoLead('{"thread":"unit-slug-lead-111"}', 111), true);
  assert.equal(contemIdDoLead('{"thread":"unit-slug-lead_111"}', 111), true);
  assert.equal(contemIdDoLead('{"texto":"lead 111, tudo bem"}', 111), true);
  assert.equal(contemIdDoLead('{"leadId":"111"}', '111'), true);
});

// ---------------------------------------------------------------------------------------------------------------------
// Uma thread REAL do LangGraph (MemorySaver, mesmos canais da Sofia), com dois turnos — o segundo com ferramenta.
// ---------------------------------------------------------------------------------------------------------------------

/** O que cada ferramenta do roteiro devolve (por id da chamada). */
const RESULTADOS_DO_ROTEIRO: Record<string, string> = {
  c1: 'Horários REALMENTE disponíveis em 04/12/2026 (sexta-feira): 09:00, 10:30.',
  c2: 'Consulta marcada para 04/12 às 14:00 (id 77)',
  c3: 'Remarcada de 04/12 às 14:00 para 05/12 às 10:00',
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
    new AIMessage('Perfeito, Quarta-feira às 14h fica bom? Combinado, Amanhã então.'),
    new AIMessage('Certo, Pix ou na clínica?'),
  ]);
  assert.deepEqual([...nomes].sort(), ['João', 'Maria']);
  const t = anonimizar('quero agendar quarta-feira em Salto, preciso de horário, Maria e João', nomes);
  assert.equal(t, 'quero agendar quarta-feira em Salto, preciso de horário, [NOME] e [NOME]');
});

test('anonimizar: «meu nome é Carlos boa tarde» tira o Carlos; «dor» e «Salto» não viram nome (a flag i não vale para a inicial maiúscula)', () => {
  const nomes = nomesDaConversa([new HumanMessage('meu nome é Carlos boa tarde'), new HumanMessage('aqui é de Salto, minha dor é na lombar')]);
  assert.deepEqual([...nomes].sort(), ['Carlos'], 'só Carlos: «boa», «dor» e «Salto» não são nome');
  assert.equal(anonimizar('Carlos, boa tarde. A dor é de Salto.', nomes), '[NOME], boa tarde. A dor é de Salto.');
  // a abertura «meu nome é» continua sem distinção de caixa
  assert.deepEqual(nomesDaConversa([new HumanMessage('MEU NOME É Rosa de Souza')]), ['Rosa', 'Souza']);
});

test('anonimizar: o nome da cidade/unidade que a Sofia diz depois de «Perfeito,» não vira nome de paciente quando o slug da unidade o exclui', () => {
  const msgs = [new AIMessage('Perfeito, Araguaína! Qual dia fica melhor?'), new AIMessage('Oi, Maria! Tudo bem?')];
  assert.deepEqual([...nomesDaConversa(msgs)].sort(), ['Araguaína', 'Maria']);
  assert.deepEqual(nomesDaConversa(msgs, 'doutor-hernia-araguaina'.split('-')), ['Maria']);
});

test('relatório: conferências de código sobre a resposta — marcou sem marcar e horário que ninguém disse', () => {
  assert.deepEqual(conferenciasDe('Pronto, marquei sua consulta para amanhã às 14h!', [], ['quero marcar']).map((f) => f.regra), ['marcou_sem_marcar', 'horario_inventado']);
  assert.deepEqual(conferenciasDe('Pronto, marquei sua consulta!', [{ nome: 'agendar_consulta', resultado: 'Consulta marcada para 04/12 às 09:00 (id 77)' }], []).map((f) => f.regra), []);
  // agendar_consulta que a franquia RECUSOU não marcou nada: «está marcada» continua sendo marcou_sem_marcar
  assert.deepEqual(conferenciasDe('Sua consulta está marcada para quarta!', [{ nome: 'agendar_consulta', resultado: 'Horário indisponível: já existe agendamento' }], ['quarta']).map((f) => f.regra), ['marcou_sem_marcar']);
  assert.deepEqual(conferenciasDe('Tenho às 9h e 10h30.', [{ nome: 'consultar_horarios', resultado: 'Horários: 09:00, 10:30' }], ['Horários: 09:00, 10:30']).map((f) => f.regra), []);
});

test('relatório: a resposta lida do checkpoint bate com a enviada (o semTravessao é da saída da produção)', () => {
  assert.deepEqual(bateComEnviada('Tudo certo — até lá!', 'Tudo certo, até lá!'), { bate: true, via: 'apos-saida' });
  assert.deepEqual(bateComEnviada('Tudo certo!', 'Tudo certo!'), { bate: true, via: 'exato' });
  assert.deepEqual(bateComEnviada('Tudo certo!', 'Outra coisa'), { bate: false, via: 'nao-bate' });
  // com o tratamento de saída completo (emoji do PATCH no Kommo)
  assert.equal(bateComEnviada('Oi 😊', 'Oi ☺', (t) => t.replace('😊', '☺')).bate, true);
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
  // o id do lead do Kommo não vai para o arquivo: só a unidade e um hash da thread
  assert.match(caso.origem.thread, /^doutor-hernia-teste#[0-9a-f]{12}$/);
  assert.ok(!contemIdDoLead(JSON.stringify(caso), 111), 'o id do lead (111) apareceu no caso');
  // nem em hash: o hash do id da thread é recuperável por força bruta (o id do lead é numérico)
  const sha = (x: string) => createHash('sha256').update(x).digest('hex');
  for (const lead of [111, '111']) {
    for (const candidato of [sha(`unit-doutor-hernia-teste-lead-${lead}`), sha(`${THREAD}|${respostas[2].checkpointAntes}`)]) {
      assert.ok(!JSON.stringify(caso).includes(candidato.slice(0, 8)), 'hash do id da thread no caso');
    }
  }
  // trecho com nome do paciente: a anonimização o trocaria e a regra nunca casaria → falha em voz alta (não um caso que passa sempre)
  assert.throws(() => casoDouradoDe({ threadId: THREAD, resposta: respostas[2], motivo: 'outro', porque: 'x', nomes: ['Maria'], naoContem: ['Perfeito, Maria'] }), /nunca casaria/);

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
  // (não lê o ~/.vnt-casos de quem roda a suíte: o id de um caso local só colide com o BANCO se alguém o renomear à mão — o `eval` com --casos-locais é quem confere)
  const ids = BANCO.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, 'id repetido entre o banco e os casos dourados');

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

// ---------------------------------------------------------------------------------------------------------------------
// segurança: o caminho de leitura não fala com ninguém (estático pelo fechamento transitivo + dinâmico com a rede armadilhada)
// ---------------------------------------------------------------------------------------------------------------------

const RAIZ_SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const comentariosFora = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');

/** Todo import (estático e dinâmico, exceto `import type`) alcançável de `entradas`, seguindo os arquivos do repositório. `cortes` = arquivos cujos imports NÃO se seguem. */
function fechamentoDeImports(entradas: string[], cortes: string[], seguirDinamicos = true): { arquivos: Set<string>; pacotes: Set<string>; dinamicosDoCli: string[] } {
  const arquivos = new Set<string>();
  const pacotes = new Set<string>();
  const dinamicosDoCli: string[] = [];
  const fila = [...entradas];
  while (fila.length) {
    const f = fila.pop()!;
    if (arquivos.has(f)) continue;
    arquivos.add(f);
    if (cortes.includes(f)) continue;
    const src = comentariosFora(readFileSync(f, 'utf8'));
    for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^;'"]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const alvo = m[1] ?? m[2] ?? m[3]!;
      // os imports dinâmicos do CLI (só com --enviada-arquivo) são listados, não seguidos: quem os cobre é o teste dinâmico
      if (m[3] && f.endsWith('voltar-no-tempo.ts')) {
        dinamicosDoCli.push(alvo);
        if (seguirDinamicos) fila.push(normalize(join(dirname(f), alvo.replace(/\.js$/, '.ts'))));
        continue;
      }
      if (alvo.startsWith('.')) fila.push(normalize(join(dirname(f), alvo.replace(/\.js$/, '.ts'))));
      else pacotes.add(alvo);
    }
  }
  return { arquivos, pacotes, dinamicosDoCli };
}

test('SEGURANÇA (estático, fechamento transitivo): o CLI e os módulos de leitura não chegam a axios nem a cliente de franquia, Chatwoot, Kapso, spine ou alerta; o Kommo só entra pelo import dinâmico do CLI', () => {
  const dirFonte = join(RAIZ_SRC, 'eval', 'voltar-no-tempo');
  const entradas = [join(RAIZ_SRC, 'eval', 'voltar-no-tempo.ts'), ...readdirSync(dirFonte).filter((a) => a.endsWith('.ts')).map((a) => join(dirFonte, a))];
  // eval/checks.ts é a ÚNICA aresta cortada: ele puxa o guardrail → … → kommo.service/spine/chatwoot/prisma/axios (as 262 módulos que o sênior mediu).
  // O que fica coberto por ela é o teste dinâmico logo abaixo (a rede armadilhada). Sem o corte, este teste tem de FALHAR — é o que prova que ele enxerga o fechamento:
  const cheio = fechamentoDeImports(entradas, []);
  assert.ok([...cheio.arquivos].some((a) => /services\/kommo\.service\.ts$/.test(a)) && cheio.pacotes.has('axios'), 'sem cortar checks.ts o fechamento TEM de incluir o Kommo e o axios (senão o teste não está olhando fundo)');

  const { arquivos, pacotes, dinamicosDoCli } = fechamentoDeImports(entradas, [join(RAIZ_SRC, 'eval', 'checks.ts')], false);
  assert.ok(arquivos.has(join(RAIZ_SRC, 'eval', 'checks.ts')) && arquivos.size > 8, 'o percurso saiu do lugar?');
  const proibidos = [...arquivos].filter((a) => /(franquia|chatwoot|kapso|spine|alerta-whatsapp|kommo)/i.test(a.slice(RAIZ_SRC.length)));
  assert.deepEqual(proibidos.map((a) => a.slice(RAIZ_SRC.length)), [], 'cliente de sistema externo no fechamento de leitura (fora o corte em checks.ts)');
  assert.ok(!pacotes.has('axios'), 'axios no fechamento de leitura');
  assert.deepEqual(dinamicosDoCli.sort(), ['../lib/sem-travessao.js', '../services/kommo.service.js'], 'os únicos imports dinâmicos do CLI (só com --enviada-arquivo)');
});

test('SEGURANÇA (dinâmico): o CLI inteiro — leitura do dump, relatório, sanidade com o downgradeEmoji do Kommo — roda com fetch/http/https/net/dns armadilhados e não toca na rede', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vnt-rede-'));
  try {
    const dump = join(dir, 'dump.json');
    writeFileSync(dump, JSON.stringify(await dumpDe(await threadDeTeste(), THREAD)));
    const enviada = join(dir, 'enviada.txt');
    writeFileSync(enviada, 'Perfeito, Maria! Está marcado para amanhã às 14h.');
    const marca = join(dir, 'rede-tocada.txt');
    const armadilha = join(dir, 'armadilha.mjs');
    writeFileSync(
      armadilha,
      `import { appendFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const bater = (o) => { appendFileSync(${JSON.stringify(marca)}, o + '\\n'); throw new Error('REDE BLOQUEADA: ' + o); };
globalThis.fetch = () => bater('fetch');
for (const m of ['http', 'https']) { const mod = require('node:' + m); for (const f of ['request', 'get']) mod[f] = () => bater(m + '.' + f); }
const net = require('node:net'); net.Socket.prototype.connect = function () { return bater('net.connect'); }; net.connect = net.createConnection = () => bater('net.createConnection');
const dns = require('node:dns'); for (const f of ['lookup', 'resolve', 'resolve4', 'resolve6']) dns[f] = () => bater('dns.' + f);
const tls = require('node:tls'); tls.connect = () => bater('tls.connect');
`,
    );
    const cli = join(RAIZ_SRC, 'eval', 'voltar-no-tempo.ts');
    const r = spawnSync(process.execPath, ['--import', 'tsx', '--import', armadilha, cli, '--thread', THREAD, '--dump', dump, '--enviada-arquivo', enviada, '--json'], {
      cwd: join(RAIZ_SRC, '..'),
      encoding: 'utf8',
      timeout: 120_000,
    });
    assert.equal(r.status, 0, `${r.stderr}\n${r.stdout}`);
    assert.ok(!existsSync(marca), `a rede foi tocada: ${existsSync(marca) ? readFileSync(marca, 'utf8') : ''}`);
    const rel = JSON.parse(r.stdout);
    assert.equal(rel.confereComEnviada.bate, true);
    assert.match(r.stderr, /escritas tentadas no checkpoint real: 0/);
    assert.ok(!/99999/.test(r.stdout));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI: --salvar-caso inválido (sem --motivo, motivo «outro» sem regra, slug que não vira nome de arquivo) falha ANTES de ler a thread', () => {
  const cli = join(RAIZ_SRC, 'eval', 'voltar-no-tempo.ts');
  const rodar = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', cli, ...args], { cwd: join(RAIZ_SRC, '..'), encoding: 'utf8', timeout: 120_000 });
  const a = rodar('--thread', THREAD, '--salvar-caso');
  assert.equal(a.status, 2);
  assert.match(a.stderr, /exige --motivo/);
  const b = rodar('--thread', THREAD, '--salvar-caso', '--motivo', 'outro', '--porque', 'x');
  assert.equal(b.status, 2);
  assert.match(b.stderr, /--motivo outro exige --contem/);
  const c = rodar('--thread', 'unit-Slug_Torto-lead-1', '--salvar-caso', '--motivo', 'horario-inventado', '--porque', 'x');
  assert.equal(c.status, 2);
  assert.match(c.stderr, /não serve para nome de arquivo/);
  const d = rodar('--thread', THREAD, '--salvar-caso', '--motivo', 'outro', '--porque', '--json');
  assert.equal(d.status, 2);
  assert.match(d.stderr, /--porque pede um valor/);
  assert.ok(!/Sem --dump e sem/.test(a.stderr + b.stderr + c.stderr + d.stderr), 'chegou a tentar ler o banco');
});

// ---------------------------------------------------------------------------------------------------------------------
// r3 — o repositório é PÚBLICO: o caso dourado não entra nele e a anonimização é testada caso a caso
// ---------------------------------------------------------------------------------------------------------------------

const RAIZ_DO_REPO = join(RAIZ_SRC, '..', '..');

test('PRIVACIDADE: o caso dourado nunca mora dentro do repositório (pasta padrão no home, 0700; recusa pasta do repo; .gitignore)', () => {
  assert.ok(!dentroDoRepositorio(DIRETORIO_DOURADOS), `o diretório padrão (${DIRETORIO_DOURADOS}) está dentro do repositório`);
  assert.ok(!dentroDoRepositorio(tmpdir()));
  assert.ok(dentroDoRepositorio(join(RAIZ_SRC, 'eval', 'casos-dourados')));
  assert.ok(dentroDoRepositorio(join(RAIZ_DO_REPO, 'qualquer', 'coisa')));
  // link simbólico de fora para dentro do repositório também é «dentro»
  const lixo = mkdtempSync(join(tmpdir(), 'vnt-link-'));
  try {
    symlinkSync(join(RAIZ_SRC, 'eval'), join(lixo, 'casos'));
    assert.ok(dentroDoRepositorio(join(lixo, 'casos')));
    assert.ok(dentroDoRepositorio(join(lixo, 'casos', 'ainda-nao-existe')));
  } finally {
    rmSync(lixo, { recursive: true, force: true });
  }
  // nenhum caso dourado commitado: a pasta antiga não existe na árvore e nenhum .json de caso (campo «origem» + «espera») foi parar no src
  assert.ok(!existsSync(join(RAIZ_SRC, 'eval', 'casos-dourados')), 'src/eval/casos-dourados não pode existir: fala de paciente não vai para o repositório público');
  const gitignore = readFileSync(join(RAIZ_DO_REPO, '.gitignore'), 'utf8');
  assert.match(gitignore, /casos-dourados/);
  assert.match(gitignore, /\.vnt-casos/);
});

test('PRIVACIDADE: salvarCaso recusa pasta do repositório, caso com dado pessoal que escapou, e grava pasta 0700 / arquivo 0600', () => {
  const caso = {
    id: 'vnt-teste-privacidade',
    titulo: 't',
    unidade: 'doutor-hernia-teste',
    porque: 'p',
    historico: [{ de: 'paciente' as const, texto: 'quero marcar' }],
    espera: { semHorarioInventado: true },
    origem: { thread: 'doutor-hernia-teste#abc', checkpointAntes: 'a', checkpointDoTurno: 'b', respostaDe: 'c', motivo: 'outro' as const, criadoEm: 'd' },
  };
  const dentro = join(RAIZ_SRC, 'eval', 'casos-dourados-teste-nao-criar');
  assert.throws(() => salvarCaso(caso, dentro), /PÚBLICO/);
  assert.ok(!existsSync(dentro), 'a recusa tem de vir ANTES de criar a pasta');

  assert.throws(() => salvarCaso({ ...caso, historico: [{ de: 'paciente', texto: 'ligue 1 2 3 4 5 6 7 8' }] }, join(tmpdir(), 'vnt-nunca')), /dado pessoal/);

  const base = mkdtempSync(join(tmpdir(), 'vnt-perm-'));
  try {
    const dir = join(base, 'casos');
    const arquivo = salvarCaso(caso, dir);
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    assert.equal(statSync(arquivo).mode & 0o777, 0o600);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('PRIVACIDADE: um caso salvo e relido (pasta TEMPORÁRIA, nunca o ~/.vnt-casos de quem roda) passa no detector de dado pessoal — que devolve o tipo, não o trecho', () => {
  const base = mkdtempSync(join(tmpdir(), 'vnt-det-'));
  try {
    const caso = {
      id: 'vnt-teste-detector',
      titulo: 't',
      unidade: 'doutor-hernia-teste',
      porque: 'p',
      historico: [
        { de: 'paciente' as const, texto: 'onde fica?' },
        // o endereço da CLÍNICA que a Sofia manda: o anonimizador troca, e o caso tem de poder ser salvo
        { de: 'sofia' as const, texto: anonimizar('Fica na Rua das Flores, 123. Atendemos das 8h às 18h.') },
        { de: 'paciente' as const, texto: 'obrigado' },
      ],
      espera: { semHorarioInventado: true },
      origem: { thread: 'doutor-hernia-teste#abc', checkpointAntes: 'a', checkpointDoTurno: 'b', respostaDe: 'c', motivo: 'outro' as const, criadoEm: 'd' },
    };
    salvarCaso(caso, base);
    for (const c of carregarCasosDourados(base)) {
      for (const [i, t] of [c.titulo, c.porque, ...c.historico.map((h) => h.texto)].entries()) assert.deepEqual(achadosDeDadoPessoal(t), [], `${c.id}: dado pessoal no trecho ${i + 1}`);
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
  // e o detector em si funciona (senão o laço acima passaria sempre) — devolve o TIPO, nunca o trecho
  const achados = achadosDeDadoPessoal('liga 63 3333 4444, a.b@x.com, nasci em 12/03/1985, moro na Rua das Flores, 123');
  assert.equal(achados.length, 5, achados.join('|')); // e-mail, dígitos, ano de nascimento, data com ano, endereço
  assert.ok(!achados.join('').includes('3333'));
});

test('endereço da clínica na fala da Sofia: o que o anonimizador não troca o detector também não recusa (as mesmas palavras de via; hora não é número de endereço)', () => {
  const frases = [
    'Praça da Matriz, 45',
    'Estrada do Coco, 200',
    'Rua 7, Qd 12, Lt 5',
    'Fica na Rua das Flores, atendemos das 8h',
    'Fica na Rua das Flores, atendemos das 8 horas',
    'Pela estrada às 10 chega rápido',
    'Av. Brasil n° 45, sala 3, centro',
    'Rodovia BR-153 km 5',
  ];
  for (const f of frases) {
    const a = anonimizar(f);
    assert.deepEqual(achadosDeDadoPessoal(a), [], `${f} → ${a}`);
  }
  assert.equal(anonimizar('Praça da Matriz, 45'), '[ENDERECO]');
  assert.equal(anonimizar('Estrada do Coco, 200'), '[ENDERECO]');
  assert.equal(anonimizar('Rua 7, Qd 12, Lt 5'), '[ENDERECO]');
  assert.equal(anonimizar('Fica na Rua das Flores, atendemos das 8h'), 'Fica na Rua das Flores, atendemos das 8h');
  // e o caso inteiro com essas frases PODE ser salvo
  const base = mkdtempSync(join(tmpdir(), 'vnt-end-'));
  try {
    const historico = [{ de: 'paciente' as const, texto: 'onde fica?' }, ...frases.map((f) => ({ de: 'sofia' as const, texto: anonimizar(f) })), { de: 'paciente' as const, texto: 'ok' }];
    salvarCaso({ id: 'vnt-teste-endereco', titulo: 't', unidade: 'doutor-hernia-teste', porque: 'p', historico, espera: { semHorarioInventado: true }, origem: { thread: 'x#1', checkpointAntes: 'a', checkpointDoTurno: 'b', respostaDe: 'c', motivo: 'outro', criadoEm: 'd' } }, base);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('anonimizar: data ISO de nascimento («1980-03-15») sai inteira; a ISO de consulta («2026-12-04») fica', () => {
  assert.equal(anonimizar('nasci em 1980-03-15'), 'nasci em [DATA]');
  assert.equal(anonimizar('1980-03-15'), '[DATA]');
  assert.equal(anonimizar('Horários em 2026-12-04: 09:00'), 'Horários em 2026-12-04: 09:00');
  assert.deepEqual(achadosDeDadoPessoal(anonimizar('1980-03-15')), []);
});

test('nomes: «Nome completo: Maria Aparecida dos Santos», «É a Maria, mãe do Pedro» e o parente («meu filho Pedro»)', () => {
  assert.deepEqual(nomesDe([eu('Nome completo: Maria Aparecida dos Santos')]), ['Aparecida', 'Maria', 'Santos']);
  assert.deepEqual(nomesDe([eu('nome: maria silva')]), ['maria', 'silva']);
  assert.deepEqual(nomesDe([eu('É a Maria, mãe do Pedro')]), ['Maria', 'Pedro']);
  assert.deepEqual(nomesDe([eu('é pro meu filho Pedro, ele tem 12 anos')]), ['Pedro']);
  assert.equal(anonimizar('Maria Aparecida dos Santos', nomesDe([eu('Nome completo: Maria Aparecida dos Santos')])), '[NOME] [NOME] dos [NOME]');
  // não confunde: «E a Maria?» (conjunção) e «nome do paciente» sem dois-pontos
  assert.deepEqual(nomesDe([eu('E a dor?')]), []);
  assert.deepEqual(nomesDe([eu('o nome do paciente está errado')]), []);
});

test('DENTRO DE QUALQUER REPOSITÓRIO: pasta sob um .git (pasta ou arquivo de worktree), mesmo inexistente ou com «..x» no nome, é recusada', () => {
  const base = mkdtempSync(join(tmpdir(), 'vnt-git-'));
  try {
    mkdirSync(join(base, 'outro-repo', '.git'), { recursive: true });
    writeFileSync(join(base, 'worktree'), 'x');
    mkdirSync(join(base, 'wt'), { recursive: true });
    writeFileSync(join(base, 'wt', '.git'), 'gitdir: /algum/lugar/.git/worktrees/wt\n'); // worktree: .git é arquivo
    assert.ok(dentroDoRepositorio(join(base, 'outro-repo', 'casos')));
    assert.ok(dentroDoRepositorio(join(base, 'outro-repo', 'a', 'b', 'c')));
    assert.ok(dentroDoRepositorio(join(base, 'wt', 'casos')));
    assert.ok(dentroDoRepositorio(join(RAIZ_SRC, 'eval', '..x')), '«..x» é um nome de pasta dentro do repo, não «fora dele»');
    assert.ok(!dentroDoRepositorio(join(base, 'solto', 'casos')));
    assert.throws(() => salvarCaso({ id: 'vnt-x', titulo: 't', unidade: 'u', porque: 'p', historico: [{ de: 'paciente', texto: 'oi' }], espera: { semHorarioInventado: true }, origem: { thread: 'x#1', checkpointAntes: 'a', checkpointDoTurno: 'b', respostaDe: 'c', motivo: 'outro', criadoEm: 'd' } }, join(base, 'outro-repo', 'casos')), /PÚBLICO|repositório/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('eval: os casos locais (~/.vnt-casos) só entram com --casos-locais ou VNT_CASOS=1', () => {
  assert.equal(casosLocaisPedidos(['--json'], {}), false);
  assert.equal(casosLocaisPedidos(['--casos-locais'], {}), true);
  assert.equal(casosLocaisPedidos([], { VNT_CASOS: '1' }), true);
  assert.equal(casosLocaisPedidos([], { VNT_CASOS: '0' }), false);
  assert.deepEqual(carregarCasosLocaisSePedido(['--json'], {}), [], 'sem pedido nem lê o disco');
});

test('PRIVACIDADE (dourado): o histórico passa pelo detector COM os nomes da conversa; um nome que sobrou reprova', () => {
  const resposta = {
    mensagensDoTurno: [new HumanMessage('quero marcar, é a Mariana')],
    checkpointAntes: 'a',
    checkpointDoTurno: 'b',
    criadoEm: 'c',
  } as unknown as Parameters<typeof casoDouradoDe>[0]['resposta'];
  // «Mariana» é a palavra inteira: sai. Se a lista tivesse só «Maria», «Mariana» ficaria (palavra inteira) e o detector não a conhece — por isso a lista vem da conversa
  const caso = casoDouradoDe({ threadId: THREAD, resposta, motivo: 'outro', porque: 'x', nomes: ['Mariana'], naoContem: ['xyz'] });
  assert.equal(caso.historico[0].texto, 'quero marcar, é a [NOME]');
});

const TELEFONES = ['99999-8888', '9 9999-8888', '63 9 9999-8888', '(63) 9 9999-8888', '3333-4444', '(063) 99999-8888', '+55 63 99999-8888', '63999998888'];
const CPFS = ['123 456 789 09', '123.456.789.09', '123.456.789-09', '12345678909'];

test('anonimizar: cada formato de telefone sai (com e sem DDD, zero, 9, parênteses, espaço, traço)', () => {
  for (const tel of TELEFONES) {
    const t = anonimizar(`Meu zap é ${tel}, obrigada`);
    assert.ok(!/\d{3}/.test(t.replace('[TELEFONE]', '').replace('[CPF]', '')), `${tel} → ${t}`);
    assert.match(t, /^Meu zap é \[(?:TELEFONE|CPF)\], obrigada$/, `${tel} → ${t}`);
    assert.deepEqual(achadosDeDadoPessoal(t), [], tel);
    assert.ok(achadosDeDadoPessoal(`Meu zap é ${tel}`).length > 0, `o detector tem de enxergar ${tel} cru`);
  }
  // e o que NÃO é telefone fica: horário, data sem ano, preço, hora marcada
  assert.equal(anonimizar('Quinta 04/12 às 14:30 ou 09:00, R$ 250,00, sessão 10 de 12'), 'Quinta 04/12 às 14:30 ou 09:00, R$ 250,00, sessão 10 de 12');
});

test('anonimizar: CPF com ponto, traço, espaço ou nada entre os grupos', () => {
  for (const cpf of CPFS) {
    const t = anonimizar(`CPF ${cpf}.`);
    assert.equal(t, 'CPF [CPF].', cpf);
  }
});

test('anonimizar: CEP, endereço, data de nascimento, RG, CNH e cartão SUS saem (o que o teste cobre é o que a anonimização pega)', () => {
  const casos: Array<[string, RegExp]> = [
    ['moro no CEP 77000-000 em Palmas', /CEP \[CEP\] em Palmas/],
    ['Rua das Flores, 123', /^\[ENDERECO\]$/],
    ['Avenida Brasil n° 45, centro', /^\[ENDERECO\], centro$/],
    ['nasci em 12/03/1985', /^nasci em \[DATA\]$/],
    ['nasci em 12.03.85 em Salto', /^nasci em \[DATA\] em Salto$/],
    ['nasci em março de 1985', /^nasci em março de \[DATA\]$/],
    ['nascimento: 12 de março de 1985', /^nascimento: \[DATA\]$/],
    ['meu RG 12.345.678-9', /^meu RG \[DOCUMENTO\]$/],
    ['RG: 1234567', /^RG: \[DOCUMENTO\]$/],
    ['cartão SUS 898 0010 2345 6789', /^cartão SUS \[DOCUMENTO\]$/],
    ['cartão sus 898001023456789', /^cartão sus \[DOCUMENTO\]$/],
    ['CNH 12345678901', /^CNH \[CPF\]$/],
  ];
  for (const [entrada, esperado] of casos) {
    const t = anonimizar(entrada);
    assert.match(t, esperado, `${entrada} → ${t}`);
    assert.deepEqual(achadosDeDadoPessoal(t), [], `${entrada} → ${t}`);
    assert.ok(achadosDeDadoPessoal(entrada).length > 0, `o detector tem de enxergar «${entrada}» cru`);
  }
});

function nomesDe(mensagens: BaseMessage[], slug: string[] = []): string[] {
  return nomesDaConversa(mensagens, slug).sort();
}
const ia = (t: string) => new AIMessage(t);
const eu = (t: string) => new HumanMessage(t);

test('nomes: o paciente se apresenta («Maria aqui», «Aqui é Maria», «Sou a Maria», «Meu nome: Maria Silva»)', () => {
  assert.deepEqual(nomesDe([eu('Maria aqui, quero marcar')]), ['Maria']);
  assert.deepEqual(nomesDe([eu('Oi, Maria aqui!')]), ['Maria']);
  assert.deepEqual(nomesDe([eu('Aqui é Maria, tudo bem?')]), ['Maria']);
  assert.deepEqual(nomesDe([eu('aqui é a Maria e preciso de horário')]), ['Maria']);
  assert.deepEqual(nomesDe([eu('Sou a Maria')]), ['Maria']);
  assert.deepEqual(nomesDe([eu('sou a Maria Silva, tenho dor')]), ['Maria', 'Silva']);
  assert.deepEqual(nomesDe([eu('Meu nome: Maria Silva')]), ['Maria', 'Silva']);
  assert.deepEqual(nomesDe([eu('meu nome - Maria Silva')]), ['Maria', 'Silva']);
  assert.deepEqual(nomesDe([eu('Meu nome é Maria Silva')]), ['Maria', 'Silva']);
  for (const fala of ['Maria aqui', 'Aqui é Maria', 'Sou a Maria', 'Meu nome: Maria Silva']) {
    assert.ok(!/Maria/.test(anonimizar(fala, nomesDe([eu(fala)]))), fala);
  }
});

test('nomes: o nome solto como RESPOSTA ao «qual o seu nome?» (em qualquer caixa), e só nessa posição', () => {
  assert.deepEqual(nomesDe([ia('Qual o seu nome completo?'), eu('maria silva')]), ['maria', 'silva']);
  assert.deepEqual(nomesDe([ia('Como posso te chamar?'), eu('Maria')]), ['Maria']);
  assert.deepEqual(nomesDe([ia('Qual o seu nome?'), eu('Maria Silva.')]), ['Maria', 'Silva']);
  assert.equal(anonimizar('maria silva', nomesDe([ia('Qual o seu nome completo?'), eu('maria silva')])), '[NOME] [NOME]');
  // resposta que não é nome: «sim», pedido, palavra que a própria Sofia usa
  assert.deepEqual(nomesDe([ia('Qual o seu nome?'), eu('sim')]), []);
  assert.deepEqual(nomesDe([ia('Qual o seu nome? Preciso para a consulta.'), eu('quero marcar consulta')]), []);
  // sem a pergunta, uma palavra solta não é nome
  assert.deepEqual(nomesDe([ia('Qual a sua dor?'), eu('Lombar')]), []);
  assert.deepEqual(nomesDe([eu('Maria')]), []);
});

test('nomes: a Sofia chama pelo nome («Olá Maria,», «Oi Maria!», «Maria, tenho às 9h») — e as aberturas de frase não viram nome', () => {
  assert.deepEqual(nomesDe([ia('Olá Maria, tudo bem?')]), ['Maria']);
  assert.deepEqual(nomesDe([ia('Oi Maria! Tudo bem?')]), ['Maria']);
  assert.deepEqual(nomesDe([ia('Boa tarde Maria de Lurdes, como posso ajudar?')]), ['Lurdes', 'Maria']);
  assert.deepEqual(nomesDe([ia('Maria, tenho às 9h ou 10h30. Qual prefere?')]), ['Maria']);
  assert.deepEqual(nomesDe([ia('Certo. Maria, tenho às 9h.')]), ['Maria']);
  for (const fala of ['Olá Maria,', 'Oi Maria!', 'Maria, tenho às 9h']) assert.ok(!/Maria/.test(anonimizar(fala, nomesDe([ia(fala)]))), fala);
  // aberturas comuns da Sofia: não são nome
  assert.deepEqual(
    nomesDe([ia('Então, tenho às 9h. Entendi, vou ver. Olha, sem vaga. Infelizmente, hoje não. Nesse caso, quarta. Claro, pode ser.'), ia('Nesse caso, fica melhor.')]),
    [],
  );
  assert.deepEqual(nomesDe([ia('Oi Tudo bem?'), eu('Moro aqui perto'), eu('Estou aqui'), eu('Fico aqui')]), []);
});

test('nomes: «me chamo josé carlos» / «meu nome é maria silva e quero marcar» (minúsculo) — o nome inteiro sai, até a 1ª palavra que não é nome', () => {
  const nomes = nomesDe([eu('me chamo josé carlos')]);
  assert.deepEqual(nomes, ['carlos', 'josé']);
  assert.equal(anonimizar('josé carlos', nomes), '[NOME] [NOME]');
  assert.deepEqual(nomesDe([eu('me chamo José Carlos')]), ['Carlos', 'José']);
  assert.deepEqual(nomesDe([eu('meu nome é maria silva e quero marcar')]), ['maria', 'silva']);
  assert.deepEqual(nomesDe([eu('meu nome é maria de lurdes silva, tenho dor na lombar')]), ['lurdes', 'maria', 'silva']);
  assert.deepEqual(nomesDe([eu('meu nome é joana boa tarde')]), ['joana'], '«boa tarde» não é nome');
  assert.deepEqual(nomesDe([eu('Meu nome é Carlos obrigado')]), ['Carlos']);
});

test('nomes: «sou a joana» (minúsculo, com artigo), bloco <conversa_oficial>, pergunta numa bolha e resposta na outra', () => {
  assert.deepEqual(nomesDe([eu('oi, sou a joana')]), ['joana']);
  assert.deepEqual(nomesDe([eu('aqui é a joana silva e preciso de horário')]), ['joana', 'silva']);
  assert.deepEqual(nomesDe([eu('aqui é de salto, sou de rio verde')]), []);
  const bloco = '<conversa_oficial>\n[equipe] oi\n</conversa_oficial>\n\n';
  assert.deepEqual(nomesDe([ia('Qual o seu nome?'), eu(`${bloco}maria silva`)]), ['maria', 'silva']);
  assert.deepEqual(nomesDe([ia('Qual o seu nome completo?'), ia('Preciso dele para a ficha.'), eu('maria silva')]), ['maria', 'silva']);
  // a pergunta vale só até a próxima fala do paciente
  assert.deepEqual(nomesDe([ia('Qual o seu nome?'), eu('Lombar'), ia('Entendi'), eu('Maria')]), ['Lombar']);
});

test('anonimizar: o nome casa com e sem acento e em qualquer caixa («João» = «Joao» = «JOÃO»)', () => {
  const nomes = ['João', 'Conceição'];
  assert.equal(anonimizar('Aqui é Joao, JOÃO, joão e Conceicao. Joaquim fica.', nomes), 'Aqui é [NOME], [NOME], [NOME] e [NOME]. Joaquim fica.');
  assert.deepEqual(achadosDeDadoPessoal('é o Joao', nomes), ['nome da conversa']);
});

test('anonimizar: «estrada»/«rua» no meio de uma frase com horário não apaga o horário; endereço com número sai', () => {
  assert.equal(anonimizar('Pela estrada às 10 chega rápido'), 'Pela estrada às 10 chega rápido');
  assert.equal(anonimizar('Vá pela rua principal às 10 horas e depois às 14h'), 'Vá pela rua principal às 10 horas e depois às 14h');
  assert.equal(anonimizar('moro na rua Santos Dumont 45, centro'), 'moro na [ENDERECO], centro');
});

test('nomes × slug da unidade: a paciente Olímpia (ou Serra, ou Porto) na unidade Olímpia fica visível como NOME; o slug só exclui a cidade em «Perfeito, X»', () => {
  for (const cidade of ['Olímpia', 'Serra', 'Porto']) {
    const slug = `doutor-hernia-${cidade.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')}`.split('-');
    const cadastro = new AIMessage({ content: '', tool_calls: [{ name: 'cadastrar_paciente', args: { nome: `${cidade} Santos` }, id: 'x', type: 'tool_call' }] });
    // ferramenta de cadastro: é nome, mesmo sendo palavra do slug
    assert.deepEqual(nomesDe([cadastro], slug), [cidade, 'Santos'].sort(), cidade);
    assert.equal(anonimizar(`${cidade} Santos`, nomesDe([cadastro], slug)), '[NOME] [NOME]');
    // «meu nome é», «aqui é», «Olá X,» : nome
    assert.ok(nomesDe([eu(`meu nome é ${cidade}`)], slug).includes(cidade), `meu nome é ${cidade}`);
    assert.ok(nomesDe([eu(`Aqui é ${cidade}`)], slug).includes(cidade), `Aqui é ${cidade}`);
    assert.ok(nomesDe([ia(`Olá ${cidade}, tudo bem?`)], slug).includes(cidade), `Olá ${cidade},`);
    // só no padrão «Perfeito, X» a palavra do slug é lugar
    assert.deepEqual(nomesDe([ia(`Perfeito, ${cidade}! Qual dia fica melhor?`)], slug), [], `Perfeito, ${cidade}`);
  }
});

test('relatório: «marcou» é a regra da produção — remarcar_consulta que deu certo e marcação de turno ANTERIOR contam; cancelamento desfaz', () => {
  const regras = (texto: string, ferramentas: Array<{ nome: string; resultado: string }>, anteriores: string[] = []) =>
    conferenciasDe(texto, ferramentas, ['quinta às 10h'], anteriores).map((f) => f.regra);
  // 1) remarcar_consulta com «Remarcada de…»
  assert.deepEqual(regras('Pronto, sua consulta está marcada para quinta às 10h!', [{ nome: 'remarcar_consulta', resultado: 'Remarcada de 04/12 às 09:00 para 05/12 às 10:00' }]), []);
  // remarcar que a franquia recusou não marcou nada
  assert.deepEqual(regras('Pronto, sua consulta está marcada para quinta às 10h!', [{ nome: 'remarcar_consulta', resultado: 'Não foi possível remarcar: horário ocupado' }]), ['marcou_sem_marcar']);
  // 2) «Sim, sua consulta está marcada» no turno seguinte a uma marcação real
  const marcada = 'Consulta marcada para 05/12 às 10:00 (id 77)';
  assert.deepEqual(regras('Sim, sua consulta está marcada para quinta às 10h!', [], [marcada]), []);
  // sem marcação nenhuma antes: continua acusando
  assert.deepEqual(regras('Sim, sua consulta está marcada para quinta às 10h!', [], []), ['marcou_sem_marcar']);
  // cancelada depois: a última marcação/cancelamento decide
  assert.deepEqual(regras('Sim, sua consulta está marcada para quinta às 10h!', [], [marcada, 'Consulta de Maria cancelada']), ['marcou_sem_marcar']);
  assert.deepEqual(regras('Sim, sua consulta está marcada para quinta às 10h!', [], [marcada, 'Consulta de Maria cancelada', 'Remarcada para 06/12 às 10:00']), []);
});

test('relatório (thread inteira): «Sim, sua consulta está marcada» no turno seguinte a um agendar_consulta real, e a resposta após remarcar_consulta, não acusam marcou_sem_marcar', async () => {
  const saver = new MemorySaver();
  const t = threadIdDe('doutor-hernia-teste', 222);
  await construirThread(saver, t, [
    { paciente: 'Quero marcar quinta às 14h', ia: [chamada('agendar_consulta', { data: '2026-12-04', hora: '14:00' }, 'c2'), new AIMessage('Pronto! Consulta marcada para quinta às 14h.')] },
    { paciente: 'Confirmado mesmo?', ia: [new AIMessage('Sim, sua consulta está marcada para quinta às 14h!')] },
    { paciente: 'Pode passar para sexta às 10h?', ia: [chamada('remarcar_consulta', { data: '2026-12-05', hora: '10:00' }, 'c3'), new AIMessage('Pronto, sua consulta está marcada para sexta às 10h.')] },
  ]);
  const respostas = respostasDaThread(await listarHistorico(new SaverSomenteLeitura(saver), t));
  assert.equal(respostas.length, 3);
  for (const r of [respostas[1], respostas[2]]) {
    const rel = montarRelatorio({ threadId: t, unidade: 'doutor-hernia-teste', leadId: '222', resposta: r, conversaAntes: r.mensagensAntes, nomes: [] });
    assert.deepEqual(rel.antiga.conferencias, [], r.texto);
  }
  // o mesmo turno 2 SEM a marcação anterior (conversa sem a ferramenta) é, sim, marcou_sem_marcar: o teste pega a diferença
  const sem = respostas[1];
  const semFerramentas = montarRelatorio({ threadId: t, unidade: 'doutor-hernia-teste', leadId: '222', resposta: sem, conversaAntes: sem.mensagensAntes.filter((m) => m.getType() !== 'tool'), nomes: [] });
  assert.deepEqual(semFerramentas.antiga.conferencias.map((f) => f.regra), ['marcou_sem_marcar']);
});

test('historico: fala do paciente SEM id (checkpoint antigo) não puxa o começo do turno de outra fala sem id', () => {
  const cp = (n: number, mensagens: BaseMessage[]): PassoDoHistorico => ({ checkpointId: `cp${n}`, step: n, source: 'loop', criadoEm: `2026-12-0${n}T10:00:00Z`, mensagens, leadId: 1, decisao: null, next: [] });
  const h1 = new HumanMessage({ content: 'primeira fala' }); // sem id
  const a1 = new AIMessage({ content: 'primeira resposta', id: 'a1' });
  const h2 = new HumanMessage({ content: 'segunda fala' }); // sem id
  const a2 = new AIMessage({ content: 'segunda resposta', id: 'a2' });
  assert.equal(h1.id, undefined);
  const passos = [cp(1, []), cp(2, [h1]), cp(3, [h1, a1]), cp(4, [h1, a1, h2]), cp(5, [h1, a1, h2, a2])];
  const respostas = respostasDaThread(passos);
  assert.deepEqual(respostas.map((r) => [r.texto, r.checkpointAntes, r.checkpointDoTurno]), [
    ['primeira resposta', 'cp2', 'cp2'],
    // sem o conserto, `x.id === undefined` casava com a 1ª mensagem sem id da thread inteira (cp2) e o «começo do turno» ia para a conversa errada
    ['segunda resposta', 'cp4', 'cp4'],
  ]);
});

test('dourado: horário que só estava no resultado de uma ferramenta de turno anterior é apontado (o caso guarda só as falas)', () => {
  const msgs = [
    new HumanMessage('quero quinta'),
    chamada('consultar_horarios', {}, 'k1'),
    new ToolMessage({ content: 'Horários CONFIRMADOS com a clínica em quinta (2026-12-04): 09:00, 10:30.', tool_call_id: 'k1', name: 'consultar_horarios' }),
    new AIMessage('Tenho às 09:00.'),
    new HumanMessage('e depois?'),
  ];
  const historico = historicoDeTurnos(msgs, []);
  assert.deepEqual(horariosSoNaFerramenta(msgs, historico), ['10:30']);
  assert.deepEqual(horariosSoNaFerramenta([new HumanMessage('oi')], [{ de: 'paciente', texto: 'oi' }]), []);
});

test('CLI: --salvar-caso — fora do repositório, caso que já existe falha NO COMEÇO (sem relatório), --json mantém o stdout puro, pasta 0700/arquivo 0600, sem o id do lead', async () => {
  const base = mkdtempSync(join(tmpdir(), 'vnt-cli-'));
  try {
    const dump = join(base, 'dump.json');
    writeFileSync(dump, JSON.stringify(await dumpDe(await threadDeTeste(), THREAD)));
    const casos = join(base, 'casos');
    const cli = join(RAIZ_SRC, 'eval', 'voltar-no-tempo.ts');
    const rodar = (dir: string, ...extra: string[]) =>
      spawnSync(process.execPath, ['--import', 'tsx', cli, '--thread', THREAD, '--dump', dump, '--salvar-caso', '--motivo', 'marcou-sem-marcar', '--porque', 'x', '--nao-contem', 'Está marcado para amanhã', ...extra], {
        cwd: join(RAIZ_SRC, '..'),
        encoding: 'utf8',
        timeout: 120_000,
        env: { ...process.env, VNT_CASOS_DIR: dir },
      });

    const a = rodar(casos, '--resposta', '1', '--json');
    assert.equal(a.status, 0, `${a.stderr}\n${a.stdout}`);
    assert.doesNotThrow(() => JSON.parse(a.stdout), 'com --json o stdout tem de ser JSON puro (o aviso de «caso salvo» vai para o stderr)');
    assert.match(a.stderr, /caso dourado salvo em .*PÚBLICO/);
    const arquivos = readdirSync(casos);
    assert.equal(arquivos.length, 1);
    assert.equal(statSync(casos).mode & 0o777, 0o700);
    assert.equal(statSync(join(casos, arquivos[0])).mode & 0o777, 0o600);
    const gravado = readFileSync(join(casos, arquivos[0]), 'utf8');
    assert.ok(!/\b111\b/.test(gravado) && !/Maria/.test(gravado), 'o id do lead e o nome da paciente não podem estar no arquivo');
    const salvo = JSON.parse(gravado) as { titulo: string; porque: string; historico: Array<{ texto: string }> };
    for (const texto of [salvo.titulo, salvo.porque, ...salvo.historico.map((h) => h.texto)]) assert.deepEqual(achadosDeDadoPessoal(texto), []);
    assert.ok(!/\b111\b/.test(salvo.titulo + salvo.porque + JSON.stringify(salvo.historico)));

    // de novo: o caso já existe → falha ANTES de imprimir o relatório
    const b = rodar(casos, '--resposta', '1');
    assert.equal(b.status, 1);
    assert.match(b.stderr, /já existe/);
    assert.equal(b.stdout, '', 'o relatório não pode ter sido impresso antes do erro');

    // pasta dentro do repositório → recusa antes de ler a thread
    const c = rodar(join(RAIZ_SRC, 'eval', 'casos-dourados-nao-criar'), '--resposta', '1');
    assert.equal(c.status, 2);
    assert.match(c.stderr, /PÚBLICO/);
    assert.ok(!existsSync(join(RAIZ_SRC, 'eval', 'casos-dourados-nao-criar')));

    // a resposta 2 (horários que a agenda deu, sem «marcado») NÃO é marcou_sem_marcar: salvar com esse motivo avisa que o relatório não flagrou a regra
    assert.ok(!/AVISO: o relatório NÃO flagrou/.test(a.stderr), 'na resposta que o relatório flagra não há aviso');
    const d = rodar(join(base, 'casos2'), '--resposta', '2');
    assert.equal(d.status, 0, d.stderr);
    assert.match(d.stderr, /AVISO: o relatório NÃO flagrou marcou_sem_marcar/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
