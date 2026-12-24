/**
 * IA no Chatwoot: só mensagem do paciente em caixa do mapa; áudio vira nota de transcrição; a Sofia roda 60 s depois da ÚLTIMA fala,
 * só se a equipe não respondeu, com teto por dia. SECO deixa nota (resposta + ações) e não escreve nada; LIGADO manda a mensagem
 * pública. Não responde paciente com cartão ativo no Kommo, conversa já passada à equipe nem sem telefone. Desligado não faz nada.
 */
import { textoDaEspera } from './crm-demora/marca.js';
import { tratamentoNaFranquia } from './kommo-cortado.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import type { Estado } from './automacoes-estado.js';
import type { ConversaLida } from './chatwoot-porta.js';
import type { ResultadoDaSofia } from './chatwoot-sofia.js';
import type { ConsultaReal } from './chatwoot-horario-combinado.js';
import {
  aoChegar,
  assinaturaDaConversa,
  chaveDoEvento,
  chaveDoEventoConfere,
  ESPERA_SOFIA_MS,
  falasDaConversa,
  transcricoesPorAudio,
  mensagemDoPaciente,
  notaDaSofia,
  notaDaTranscricao,
  notaDoLigado,
  novaMemoriaDaIa,
  REPETE_SE_OCUPADA_MS,
  rodarSofia,
  registrarAvisoEmSeco,
  TETO_SOFIA_POR_DIA,
  MARCA_TRANSCRICAO,
  type Fala,
  type PortasDaIa,
} from './chatwoot-ia.js';

const evento = (o: Record<string, unknown> = {}) => ({
  event: 'message_created',
  message_type: 'incoming',
  private: false,
  content: 'oi',
  conversation: { id: 12, inbox_id: 2 },
  sender: { identifier: '559481854046@s.whatsapp.net' },
  attachments: [],
  ...o,
});

test('chave do evento: 32 caracteres, só a certa', () => {
  const k = chaveDoEvento('tok');
  assert.equal(k.length, 32);
  assert.equal(chaveDoEventoConfere('tok', k), true);
  assert.equal(chaveDoEventoConfere('outro', k), false);
  assert.equal(chaveDoEventoConfere(undefined, k), false);
});

test('mensagem do paciente: só incoming, pública, de caixa do mapa, fora de grupo; pega os áudios', () => {
  assert.deepEqual(mensagemDoPaciente(evento()), { conversa: 12, caixa: 2, slug: 'doutor-hernia-parauapebas', audios: [] });
  assert.equal(mensagemDoPaciente(evento({ message_type: 'outgoing' })), null);
  assert.equal(mensagemDoPaciente(evento({ private: true })), null);
  assert.equal(mensagemDoPaciente(evento({ conversation: { id: 12, inbox_id: 1 } })), null);
  assert.equal(mensagemDoPaciente(evento({ event: 'conversation_updated' })), null);
  assert.equal(mensagemDoPaciente(evento({ sender: { identifier: '1203630@g.us' } })), null);
  const a = mensagemDoPaciente(evento({ attachments: [{ file_type: 'audio', data_url: 'https://x/a.ogg' }, { file_type: 'image', data_url: 'https://x/i.jpg' }] }));
  assert.deepEqual(a!.audios, ['https://x/a.ogg']);
});

const msg = (tipo: number, content: string, o: Record<string, unknown> = {}) => ({ message_type: tipo, content, private: false, ...o });

test('falas: só públicas, junta o mesmo lado, áudio usa a transcrição da nota, termina no paciente', () => {
  const m = [
    msg(1, 'Olá! Aqui é da Doutor Hérnia.'),
    msg(0, 'oi'),
    msg(0, 'tenho dor na lombar'),
    msg(1, 'nota interna', { private: true }),
    msg(0, '', { attachments: [{ file_type: 'audio' }] }),
    msg(1, notaDaTranscricao('faz seis meses que dói'), { private: true }),
    msg(2, 'Atribuído a Fulana'),
  ];
  assert.deepEqual(falasDaConversa(m), [{ role: 'user', content: 'oi\ntenho dor na lombar\nfaz seis meses que dói' }]);
  // a equipe respondeu por último: não roda
  assert.equal(falasDaConversa([...m, msg(1, 'Entendi, me conta mais')]), null);
  // áudio sem transcrição
  assert.deepEqual(falasDaConversa([msg(0, '', { attachments: [{ file_type: 'audio' }] })]), [{ role: 'user', content: '[áudio]' }]);
  assert.equal(falasDaConversa([]), null);
});

test('falas: corta no máximo e começa sempre pelo paciente', () => {
  const m: any[] = [];
  for (let i = 0; i < 10; i++) m.push(msg(0, `p${i}`), msg(1, `n${i}`));
  m.push(msg(0, 'última'));
  const f = falasDaConversa(m, 4)!;
  assert.equal(f[0]!.role, 'user');
  assert.equal(f.at(-1)!.content, 'última');
  assert.ok(f.length <= 4);
});

test('nota da Sofia: resposta e ações em português curto', () => {
  const n = notaDaSofia('Oi! Onde dói?', [{ tool: 'atualizar_campos', args: { queixa: 'lombar', vazio: '' } }]);
  assert.ok(n.startsWith('🧪 [SECO] Sofia responderia:\n\nOi! Onde dói?'));
  assert.match(n, /Ações que ela tomaria:\n• atualizar_campos — queixa: lombar$/);
  assert.equal(notaDaSofia('ok', []), '🧪 [SECO] Sofia responderia:\n\nok');
});

const lidaPadrao = (o: Partial<ConversaLida> = {}): ConversaLida => ({ id: 12, nome: 'Maria da Silva', telefone: '+5594999990000', attrs: {}, etiquetas: [], grupo: false, interno: false, ...o });
const respostaPadrao = (o: Partial<ResultadoDaSofia> = {}): ResultadoDaSofia => ({ resposta: 'A consulta é R$ 350.', acoes: [], pix: null, cartao: null, passouParaEquipe: false, ...o });

function portas(
  o: {
    estado?: Estado;
    mensagens?: any[];
    /** as leituras seguintes (a conversa mudando enquanto a Sofia pensa) */
    depois?: any[];
    falhaTranscricao?: boolean;
    /** a nota com `marca` falha com este erro (`status` = o que o Chatwoot respondeu; sem `status` = tempo esgotado/rede); sem marca passa */
    falhaNotaComMarca?: { status?: number };
    lida?: Partial<ConversaLida> | null;
    /** a conversa como está DEPOIS de a Sofia pensar (a equipe pode ter assumido sem escrever nada) */
    lidaDepois?: Partial<ConversaLida>;
    cartao?: { leadId: number } | 'lanca' | null;
    sofia?: Partial<ResultadoDaSofia>;
    /** as consultas de pé na franquia (null = não deu para conferir) */
    reais?: ConsultaReal[] | null;
    /** campos da unidade (a pausa da recepção/painel: `pausaAte`, `pausaDesde`, `pausaPor`…) */
    unidade?: Partial<Unit>;
  } = {},
) {
  const notas: Array<{ conversa: number; texto: string; marca?: Record<string, unknown> }> = [];
  /** cada chamada de `nota` (com marca = true), inclusive as que falharam */
  const tentativasDeNota: boolean[] = [];
  const publicas: Array<{ conversa: number; texto: string }> = [];
  const agendados: Array<{ fn: () => void; ms: number; cancelado: boolean }> = [];
  const sofias: Array<{ falas: Fala[]; modo: string }> = [];
  /** o pedido inteiro de cada chamada à Sofia */
  const pedidos: Array<Record<string, unknown>> = [];
  const kommo: string[] = [];
  const equipe: Array<{ conversa: number; motivo: string }> = [];
  /** conversas de que a etiqueta «Sofia atendendo» foi tirada / em que foi posta */
  const encerradas: number[] = [];
  const comecadas: number[] = [];
  let leituras = 0;
  let lidas = 0;
  const p: PortasDaIa = {
    estado: () => o.estado ?? 'seco',
    unidade: async () => ({ slug: 'doutor-hernia-parauapebas', ...o.unidade }) as Unit,
    mensagens: async () => (leituras++ > 0 && o.depois ? o.depois : (o.mensagens ?? [msg(0, 'oi, quanto custa?')])),
    nota: async (conversa, texto, marca) => {
      tentativasDeNota.push(Boolean(marca));
      if (marca && o.falhaNotaComMarca) throw Object.assign(new Error('falhou'), o.falhaNotaComMarca.status === undefined ? {} : { status: o.falhaNotaComMarca.status });
      notas.push({ conversa, texto, ...(marca ? { marca } : {}) });
    },
    publica: async (conversa, texto) => {
      publicas.push({ conversa, texto });
      return { usuario: 3 };
    },
    agendaReal: async () => (o.reais === undefined ? [] : o.reais),
    passarParaEquipe: async (conversa, _lida, motivo) => {
      equipe.push({ conversa, motivo });
    },
    transcrever: async () => {
      if (o.falhaTranscricao) throw new Error('sem chave');
      return 'dor no joelho';
    },
    conversa: async () => (o.lida === null ? null : lidaPadrao(lidas++ > 0 && o.lidaDepois ? o.lidaDepois : o.lida)),
    cartaoNoKommo: async (_u, telefone) => {
      kommo.push(telefone);
      if (o.cartao === 'lanca') throw new Error('Kommo 403');
      return o.cartao ?? null;
    },
    sofia: async (_u, falas, pedido) => {
      sofias.push({ falas, modo: pedido.modo });
      pedidos.push(pedido);
      return respostaPadrao(o.sofia);
    },
    agendar: (fn, ms) => {
      const a = { fn, ms, cancelado: false };
      agendados.push(a);
      return a;
    },
    cancelar: (t) => {
      (t as { cancelado: boolean }).cancelado = true;
    },
    hoje: () => '2026-11-12',
    comecarAtendimento: async (conversa, criterio) => {
      if (!criterio || (await criterio(lidaPadrao(o.lida ?? {})))) comecadas.push(conversa);
    },
    encerrarAtendimento: async (conversa) => void encerradas.push(conversa),
  };
  return { p, notas, tentativasDeNota, publicas, agendados, sofias, pedidos, kommo, equipe, encerradas, comecadas };
}

const M = { conversa: 12, caixa: 2, slug: 'doutor-hernia-parauapebas', audios: [] as string[] };

test('a rodada entrega à Sofia a ÚLTIMA saída da clínica (de quem era e quando), para a trava do horário; sem saída datada, nada', async () => {
  const sofia = { sender: { type: 'agent_bot', id: 9 }, created_at: 1_800_000_000 };
  const a = portas({ mensagens: [msg(1, 'Tenho quinta, 10/12, às 8h ou às 15h.', sofia), msg(0, 'pode ser 8h')] });
  await rodarSofia(M, a.p, novaMemoriaDaIa());
  assert.deepEqual(a.pedidos[0]!.ultimaSaida, { deSofia: true, texto: 'Tenho quinta, 10/12, às 8h ou às 15h.', emMs: 1_800_000_000_000 });
  // a equipe falou depois da Sofia: a última saída é da equipe
  const b = portas({ mensagens: [msg(1, 'Tenho quinta, 10/12, às 8h.', sofia), msg(1, 'Oi, aqui é a Ana', { sender: { type: 'user', id: 5 }, created_at: 1_800_000_100 }), msg(0, 'pode ser 8h')] });
  await rodarSofia(M, b.p, novaMemoriaDaIa());
  assert.equal((b.pedidos[0]!.ultimaSaida as { deSofia: boolean }).deSofia, false);
  // sem `created_at` (não dá para datar) ou sem saída nenhuma: o pedido nem traz o campo
  const c = portas({ mensagens: [msg(0, 'oi, quanto custa?')] });
  await rodarSofia(M, c.p, novaMemoriaDaIa());
  assert.equal('ultimaSaida' in c.pedidos[0]!, false);
});

test('desligado: nada (nem transcrição, nem Sofia)', async () => {
  const { p, notas, agendados } = portas({ estado: 'desligado' });
  await aoChegar({ ...M, audios: ['https://x/a.ogg'] }, p, novaMemoriaDaIa());
  assert.equal(notas.length, 0);
  assert.equal(agendados.length, 0);
});

test('áudio vira nota de transcrição na hora; falha de transcrição não derruba a Sofia', async () => {
  const a = portas();
  await aoChegar({ ...M, audios: ['https://x/a.ogg'] }, a.p, novaMemoriaDaIa());
  assert.equal(a.notas[0]!.texto, notaDaTranscricao('dor no joelho'));
  assert.equal(a.agendados.length, 1);
  const b = portas({ falhaTranscricao: true });
  await aoChegar({ ...M, audios: ['https://x/a.ogg'] }, b.p, novaMemoriaDaIa());
  assert.equal(b.notas.length, 0);
  assert.equal(b.agendados.length, 1);
});

test('transcrição: a nota leva o id do áudio (content_attributes) só quando a mensagem tem UM áudio e o id é conhecido', async () => {
  const m = mensagemDoPaciente(evento({ id: 5521, attachments: [{ file_type: 'audio', data_url: 'https://x/a.ogg' }] }))!;
  assert.equal(m.mensagem, 5521);
  assert.equal(mensagemDoPaciente(evento({ id: 'x' }))!.mensagem, undefined);
  const a = portas();
  await aoChegar({ ...M, audios: ['https://x/a.ogg'], mensagem: 5521 }, a.p, novaMemoriaDaIa());
  assert.deepEqual(a.notas[0]!.marca, { [MARCA_TRANSCRICAO]: 5521 });
  assert.equal(MARCA_TRANSCRICAO, 'dd_transcricao_de');
  const dois = portas();
  await aoChegar({ ...M, audios: ['https://x/a.ogg', 'https://x/b.ogg'], mensagem: 5521 }, dois.p, novaMemoriaDaIa());
  assert.equal(dois.notas[0]!.marca, undefined, 'dois áudios na mesma mensagem: não dá para dizer qual é qual');
  const sem = portas();
  await aoChegar({ ...M, audios: ['https://x/a.ogg'] }, sem.p, novaMemoriaDaIa());
  assert.equal(sem.notas[0]!.marca, undefined);
});

test('transcrição: se o Chatwoot RESPONDEU e recusou a nota com a marca (4xx), repete a mesma chamada SEM a marca (a nota não se perde)', async () => {
  for (const status of [400, 422, 499]) {
    const a = portas({ falhaNotaComMarca: { status } });
    await aoChegar({ ...M, audios: ['https://x/a.ogg'], mensagem: 5521 }, a.p, novaMemoriaDaIa());
    assert.deepEqual(a.tentativasDeNota, [true, false], `status ${status}: 1ª com marca, 2ª sem`);
    assert.equal(a.notas.length, 1);
    assert.equal(a.notas[0]!.texto, notaDaTranscricao('dor no joelho'));
    assert.equal(a.notas[0]!.marca, undefined);
    assert.equal(a.agendados.length, 1, 'a Sofia segue');
  }
});

test('transcrição: sem resposta do Chatwoot (tempo esgotado, rede) ou com erro dele (5xx) NÃO repete: a nota provavelmente já existe e repetir a duplicaria', async () => {
  for (const falha of [{}, { status: 500 }, { status: 503 }, { status: 302 }]) {
    const a = portas({ falhaNotaComMarca: falha });
    await aoChegar({ ...M, audios: ['https://x/a.ogg'], mensagem: 5521 }, a.p, novaMemoriaDaIa());
    assert.deepEqual(a.tentativasDeNota, [true], `${JSON.stringify(falha)}: exatamente 1 POST`);
    assert.equal(a.notas.length, 0);
    assert.equal(a.agendados.length, 1, 'a Sofia segue mesmo assim');
  }
  // sem marca (nota antiga, sem id da mensagem) uma falha também não repete
  const b = portas({ falhaNotaComMarca: { status: 400 } });
  await aoChegar({ ...M, audios: ['https://x/a.ogg'] }, b.p, novaMemoriaDaIa());
  assert.deepEqual(b.tentativasDeNota, [false]); assert.equal(b.notas.length, 1);
});

const AUDIO = { attachments: [{ file_type: 'audio' }] };
const nota = (texto: string, de?: number) => msg(1, notaDaTranscricao(texto), { private: true, ...(de ? { content_attributes: { [MARCA_TRANSCRICAO]: de } } : {}) });

/** A regra que a main usa hoje (copiada do commit 5a6bb719): a nota vale para o áudio do paciente anterior mais perto; a 1ª nota vence */
function transcricoesDeHoje(mensagens: any[]): Map<number, string> {
  const transcricoes = new Map<number, string>();
  for (let i = 0; i < mensagens.length; i++) {
    const m = mensagens[i];
    const t = typeof m?.content === 'string' ? m.content : '';
    if (m?.private === true && t.startsWith('🎙️ Transcrição do áudio')) {
      for (let j = i - 1; j >= 0; j--) {
        if (Number(mensagens[j]?.message_type) === 0 && Array.isArray(mensagens[j]?.attachments) && mensagens[j].attachments.some((a: any) => String(a?.file_type) === 'audio')) {
          if (!transcricoes.has(j)) transcricoes.set(j, t.replace(/^🎙️ Transcrição do áudio[^\n]*\n+/, '').replace(/^«|»$/g, '').trim());
          break;
        }
      }
    }
  }
  return transcricoes;
}

test('transcrição: conversa só com notas ANTIGAS (sem chave) lê exatamente como hoje — casos escritos à mão', () => {
  const a = (id: number) => msg(0, '', { id, ...AUDIO });
  const casos: Record<string, any[]> = {
    'um áudio e a nota': [a(1), nota('um')],
    'áudio anterior sem nota (o caso que perdia texto)': [a(1), msg(0, 'oi'), a(2), nota('do segundo')],
    'nota antiga duplicada (o caso que perdia texto)': [a(1), nota('primeira'), nota('repetida')],
    'áudio, texto do paciente, nota': [a(1), msg(0, 'e tem mais'), nota('texto do áudio')],
    'resposta da clínica no meio': [a(1), msg(1, 'um momento'), nota('x')],
    'áudio da clínica no meio': [a(1), msg(1, '', { id: 9, ...AUDIO }), nota('x')],
    'atividade no meio': [a(1), msg(2, 'Atribuído a Fulana'), nota('x')],
    'dois áudios e as notas (sem chave)': [a(1), a(2), nota('A'), nota('B')],
    'nota sem áudio antes': [nota('órfã'), a(1), nota('minha')],
    'nota privada comum no meio': [a(1), msg(1, 'combinar com a gerente', { private: true }), nota('x')],
  };
  for (const [nome, m] of Object.entries(casos)) {
    assert.deepEqual([...transcricoesPorAudio(m).entries()], [...transcricoesDeHoje(m).entries()], nome);
  }
  // os 2 casos em que a regra «conservadora» antiga perdia texto: continuam lendo como hoje
  assert.deepEqual(falasDaConversa([a(1), msg(0, 'oi'), a(2), nota('do segundo')]), [{ role: 'user', content: '[áudio]\noi\ndo segundo' }]);
  assert.deepEqual(falasDaConversa([a(1), nota('primeira'), nota('repetida')]), [{ role: 'user', content: 'primeira' }]);
});

test('transcrição: conversa só com notas ANTIGAS lê exatamente como hoje — 3000 conversas sorteadas (mesma semente sempre)', () => {
  let x = 12345;
  const sorteia = (n: number) => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x % n; };
  for (let k = 0; k < 3000; k++) {
    const m: any[] = [];
    for (let i = 0, n = 1 + sorteia(9); i < n; i++) {
      const t = sorteia(8);
      if (t === 0 || t === 1) m.push(msg(0, '', { id: 100 + i, ...AUDIO }));
      else if (t === 2) m.push(msg(0, 'texto do paciente'));
      else if (t === 3) m.push(msg(1, 'resposta da clínica'));
      else if (t === 4) m.push(msg(1, '', { id: 100 + i, ...AUDIO }));
      else if (t === 5) m.push(msg(2, 'Atribuído a Fulana'));
      else if (t === 6) m.push(nota(`nota ${i}`));
      else m.push(msg(1, 'nota interna', { private: true }));
    }
    assert.deepEqual([...transcricoesPorAudio(m).entries()], [...transcricoesDeHoje(m).entries()], JSON.stringify(m.map((q) => [q.message_type, q.private ? 'p' : '', q.attachments ? 'a' : '', String(q.content).slice(0, 4)])));
  }
});

test('falas: com a chave cada áudio fica com o SEU texto, mesmo com as notas fora de ordem (o defeito dos dois áudios seguidos)', () => {
  const m = [msg(0, '', { id: 1, ...AUDIO }), msg(0, '', { id: 2, ...AUDIO }), nota('texto do B', 2), nota('texto do A', 1)];
  assert.deepEqual(falasDaConversa(m), [{ role: 'user', content: 'texto do A\ntexto do B' }]);
  // histórico cortado: o áudio A ficou fora da lista; a nota do A (com chave) NÃO vira o texto do B
  const cortado = [msg(0, '', { id: 2, ...AUDIO }), nota('texto do A', 1), nota('texto do B', 2)];
  assert.deepEqual(falasDaConversa(cortado), [{ role: 'user', content: 'texto do B' }]);
  assert.deepEqual(falasDaConversa([msg(0, '', { id: 2, ...AUDIO }), nota('texto do A', 1)]), [{ role: 'user', content: '[áudio]' }], 'nota de um áudio que não está na lista não vale para outro');
});

test('falas: misturando chave e notas antigas — o áudio já casado por id fica de fora da regra de hoje; áudio da clínica nunca entra', () => {
  const misto = [msg(0, '', { id: 1, ...AUDIO }), msg(0, '', { id: 2, ...AUDIO }), nota('do A', 1), nota('antiga do B')];
  assert.deepEqual([...transcricoesPorAudio(misto).entries()].sort(), [[0, 'do A'], [1, 'antiga do B']]);
  const m = [msg(1, '', { id: 9, ...AUDIO }), msg(0, '', { id: 1, ...AUDIO }), nota('faz seis meses')];
  assert.deepEqual([...transcricoesPorAudio(m).entries()], [[1, 'faz seis meses']]);
});

test('Sofia: 60 s depois da ÚLTIMA fala (cada fala nova reagenda); deixa a nota', async () => {
  const { p, notas, agendados, sofias } = portas();
  const mem = novaMemoriaDaIa();
  await aoChegar(M, p, mem);
  await aoChegar(M, p, mem);
  assert.equal(agendados.length, 2);
  assert.equal(agendados[0]!.cancelado, true);
  assert.equal(agendados[1]!.ms, ESPERA_SOFIA_MS);
  agendados[1]!.fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(sofias.length, 1);
  assert.equal(notas.at(-1)!.texto, '🧪 [SECO] Sofia responderia:\n\nA consulta é R$ 350.');
});

test('SECO: roda a Sofia em modo seco e NÃO escreve nada além da nota privada (nenhuma mensagem pública)', async () => {
  const a = portas({ sofia: { acoes: [{ tool: 'agendar_consulta', args: { data: '2026-11-17', hora: '09:00' } }] } });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'nota');
  assert.equal(a.publicas.length, 0);
  assert.equal(a.sofias[0]!.modo, 'seco');
  assert.equal(a.notas.length, 1);
  assert.match(a.notas[0]!.texto, /^🧪 \[SECO\] Sofia responderia:/);
  assert.match(a.notas[0]!.texto, /• agendar_consulta — data: 2026-11-17 · hora: 09:00$/);
});

test('LIGADO: manda a resposta como mensagem PÚBLICA, o Pix e o endereço em mensagens à parte, e deixa nota do que fez', async () => {
  const a = portas({
    estado: 'ligado',
    sofia: { resposta: 'Marquei para terça às 9h.', pix: '00020126PIXCOPIAECOLA', cartao: '📍 Rua A, 10', acoes: [{ tool: 'agendar_consulta', args: { data: '2026-11-17', hora: '09:00' } }] },
  });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'enviada');
  assert.deepEqual(
    a.publicas.map((x) => x.texto),
    ['Marquei para terça às 9h.', '00020126PIXCOPIAECOLA', '📍 Rua A, 10'],
  );
  assert.equal(a.sofias[0]!.modo, 'ligado');
  // a única nota é a das ações, sem o «[SECO]»
  assert.equal(a.notas.length, 1);
  assert.ok(a.notas[0]!.texto.startsWith('🤖 Sofia respondeu por aqui e agiu:'));
  assert.ok(!a.notas[0]!.texto.includes('SECO'));
  // sem ação, sem nota
  assert.equal(notaDoLigado([]), null);
});

test('LIGADO: se o paciente escreveu de novo enquanto a Sofia pensava, a resposta é descartada (a próxima rodada responde)', async () => {
  const a = portas({ estado: 'ligado', depois: [msg(0, 'oi, quanto custa?'), msg(0, 'e tem desconto?')] });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'mudou');
  assert.equal(a.publicas.length, 0);
  // e se a equipe respondeu nesse meio-tempo
  const b = portas({ estado: 'ligado', depois: [msg(0, 'oi, quanto custa?'), msg(1, 'Oi! Já te respondo')] });
  assert.equal(await rodarSofia(M, b.p, novaMemoriaDaIa()), 'mudou');
  assert.equal(b.publicas.length, 0);
});

test('unidade que SAIU da Kommo: paciente EM TRATAMENTO na franquia cala a Sofia (uma nota só); fora de tratamento ela segue; unidade não cortada também pergunta (só sinal forte cala)', async () => {
  const antes = process.env.CHATWOOT_KOMMO_CORTADO_SLUGS;
  process.env.CHATWOOT_KOMMO_CORTADO_SLUGS = 'doutor-hernia-timbo';
  try {
    for (const estado of ['seco', 'ligado'] as const) {
      const perguntas: string[] = [];
      const a = portas({ estado, unidade: { slug: 'doutor-hernia-timbo' } });
      const p: PortasDaIa = { ...a.p, tratamentoNaFranquia: async (_u, tel) => (perguntas.push(tel), 'paciente da franquia (idClient 42) com tratamento ativo') };
      const mem = novaMemoriaDaIa();
      assert.equal(await rodarSofia(M, p, mem), 'calada');
      assert.equal(await rodarSofia(M, p, mem), 'calada');
      assert.equal(a.sofias.length, 0);
      assert.equal(a.publicas.length, 0);
      assert.equal(a.notas.length, 1);
      assert.match(a.notas[0]!.texto, /Sofia NÃO responde aqui: paciente da franquia \(idClient 42\) com tratamento ativo/);
      assert.equal(perguntas.length, 2);
      // paciente confirmado pela franquia: no modo ligado a conversa passa à equipe uma vez; no seco nada é gravado
      assert.equal(a.equipe.length, estado === 'ligado' ? 1 : 0);
    }
    // franquia diz que não está em tratamento (ou não respondeu): a Sofia roda
    const b = portas({ estado: 'seco', unidade: { slug: 'doutor-hernia-timbo' } });
    assert.equal(await rodarSofia(M, { ...b.p, tratamentoNaFranquia: async () => null }, novaMemoriaDaIa()), 'nota');
    assert.equal(b.sofias.length, 1);
    // unidade NÃO cortada (ainda tem Kommo): sem cartão ativo lá, a franquia também é perguntada — paciente com cartão fechado em «Perdido» não é lead (conversa 104, 30/11)
    let perguntou = 0;
    const c = portas({ estado: 'seco' });
    assert.equal(await rodarSofia(M, { ...c.p, tratamentoNaFranquia: async () => (perguntou++, 'paciente da franquia (idClient 1) com sessão futura') }, novaMemoriaDaIa()), 'calada');
    assert.equal(perguntou, 1);
    assert.equal(c.sofias.length, 0);
    assert.equal(c.publicas.length, 0);
    // e o cartão ATIVO no Kommo segue na frente: nem pergunta à franquia
    let perguntouComCartao = 0;
    const d = portas({ estado: 'seco', cartao: { leadId: 7 } });
    assert.equal(await rodarSofia(M, { ...d.p, tratamentoNaFranquia: async () => (perguntouComCartao++, 'x') }, novaMemoriaDaIa()), 'cartao-no-kommo');
    assert.equal(perguntouComCartao, 0);
  } finally {
    if (antes === undefined) delete process.env.CHATWOOT_KOMMO_CORTADO_SLUGS;
    else process.env.CHATWOOT_KOMMO_CORTADO_SLUGS = antes;
  }
});

test('cartão ATIVO no Kommo: a Sofia não responde (nem roda), só deixa UMA nota por cartão; nunca mensagem pública', async () => {
  for (const estado of ['seco', 'ligado'] as const) {
    const a = portas({ estado, cartao: { leadId: 28123456 } });
    const mem = novaMemoriaDaIa();
    assert.equal(await rodarSofia(M, a.p, mem), 'cartao-no-kommo');
    assert.equal(await rodarSofia(M, a.p, mem), 'cartao-no-kommo');
    assert.equal(a.sofias.length, 0);
    assert.equal(a.publicas.length, 0);
    assert.equal(a.notas.length, 1);
    assert.match(a.notas[0]!.texto, /cartão ATIVO no Kommo \(lead 28123456\)/);
    assert.deepEqual(a.kommo, ['+5594999990000', '+5594999990000']);
  }
});

// ── caixa que o Kommo não atende (CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS): número de anúncios que só sai pela Kapso ─────────────────
const SLUG_P = 'doutor-hernia-parauapebas';
const CAIXA_SEM_KOMMO = { ...M, caixa: 10 };
async function comChaveDaCaixa<T>(valor: string | undefined, fn: () => Promise<T>): Promise<T> {
  const antes = process.env.CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS;
  const antesCortado = process.env.CHATWOOT_KOMMO_CORTADO_SLUGS;
  if (valor === undefined) delete process.env.CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS;
  else process.env.CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS = valor;
  delete process.env.CHATWOOT_KOMMO_CORTADO_SLUGS;
  try {
    return await fn();
  } finally {
    if (antes === undefined) delete process.env.CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS;
    else process.env.CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS = antes;
    if (antesCortado === undefined) delete process.env.CHATWOOT_KOMMO_CORTADO_SLUGS;
    else process.env.CHATWOOT_KOMMO_CORTADO_SLUGS = antesCortado;
  }
}
/** a franquia de verdade (`tratamentoNaFranquia`) diante de um sinal, registrando o `estrito` que a rodada pediu */
const franquiaDiz = (sinal: Parameters<typeof tratamentoNaFranquia>[0], pedidos: Array<boolean | undefined> = []): NonNullable<PortasDaIa['tratamentoNaFranquia']> =>
  async (_u, _t, estrito) => (pedidos.push(estrito), tratamentoNaFranquia(sinal, estrito ?? false));
const paciente = (o: Partial<{ tratamentoAtivo: boolean; sessaoFutura: boolean; avaliacaoRecente: boolean }> = {}) =>
  ({ tipo: 'paciente', idClient: 42, tratamentoAtivo: false, sessaoFutura: false, avaliacaoRecente: false, ...o }) as const;
const quieto = () => new Promise((r) => setTimeout(r, 5));

test('caixa SEM chave (padrão): cartão ativo no Kommo continua calando a Sofia, com a nota de sempre — comportamento idêntico ao de hoje', async () => {
  await comChaveDaCaixa(undefined, async () => {
    for (const caixa of [2, 10]) {
      const a = portas({ estado: 'ligado', cartao: { leadId: 7 } });
      assert.equal(await rodarSofia({ ...M, caixa }, { ...a.p, tratamentoNaFranquia: franquiaDiz({ tipo: 'nao_achou' }) }, novaMemoriaDaIa()), 'cartao-no-kommo');
      assert.equal(a.sofias.length, 0);
      assert.match(a.notas[0]!.texto, /cartão ATIVO no Kommo \(lead 7\)\. Quem atende é o Kommo/);
    }
  });
});

test('caixa LISTADA + cartão ativo no Kommo + franquia diz lead / não achou: a Sofia RESPONDE (não consulta o cartão), e pede a franquia ESTRITA', async () => {
  await comChaveDaCaixa(`${SLUG_P}:10`, async () => {
    for (const sinal of [{ tipo: 'lead' }, { tipo: 'nao_achou' }, { tipo: 'indisponivel', motivo: 'índice de telefones vencido (40 h)' }] as const) {
      for (const estado of ['seco', 'ligado'] as const) {
        const pedidos: Array<boolean | undefined> = [];
        const a = portas({ estado, cartao: { leadId: 7 } });
        const r = await rodarSofia(CAIXA_SEM_KOMMO, { ...a.p, tratamentoNaFranquia: franquiaDiz(sinal, pedidos) }, novaMemoriaDaIa());
        assert.equal(r, estado === 'ligado' ? 'enviada' : 'nota', `${sinal.tipo}/${estado}`);
        assert.equal(a.sofias.length, 1);
        assert.deepEqual(a.kommo, [], 'caixa listada não consulta o cartão do Kommo');
        assert.deepEqual(pedidos, [true]);
        assert.ok(!a.notas.some((n) => /cartão ATIVO no Kommo/.test(n.texto)));
        if (estado === 'ligado') assert.equal(a.publicas.length, 1);
      }
    }
  });
});

test('caixa LISTADA: tratamento ativo, sessão futura ou avaliação recente calam com a nota «Quem atende é a equipe» (uma só)', async () => {
  await comChaveDaCaixa(`${SLUG_P}:10`, async () => {
    for (const [sinal, texto] of [
      [paciente({ tratamentoAtivo: true }), /idClient 42\) com tratamento ativo/],
      [paciente({ sessaoFutura: true }), /com sessão futura/],
      [paciente({ avaliacaoRecente: true }), /avaliação\/retorno nos últimos 60 dias/],
    ] as const) {
      const a = portas({ estado: 'ligado', cartao: { leadId: 7 } });
      const p = { ...a.p, tratamentoNaFranquia: franquiaDiz(sinal) };
      const mem = novaMemoriaDaIa();
      assert.equal(await rodarSofia(CAIXA_SEM_KOMMO, p, mem), 'calada');
      assert.equal(await rodarSofia(CAIXA_SEM_KOMMO, p, mem), 'calada');
      assert.equal(a.sofias.length, 0);
      assert.equal(a.publicas.length, 0);
      assert.equal(a.notas.length, 1);
      assert.match(a.notas[0]!.texto, texto);
      assert.match(a.notas[0]!.texto, /Quem atende é a equipe; nada foi enviado\.$/);
      assert.ok(!/Kommo/.test(a.notas[0]!.texto));
      assert.deepEqual(a.kommo, []);
    }
  });
});

test('caixa LISTADA + franquia NÃO conferiu (ficha que não veio, erro): a Sofia fica calada (modo estrito), com a nota da equipe', async () => {
  await comChaveDaCaixa(`${SLUG_P}:10`, async () => {
    const a = portas({ estado: 'ligado', cartao: { leadId: 7 } });
    const p = { ...a.p, tratamentoNaFranquia: franquiaDiz({ tipo: 'indisponivel', motivo: 'ficha do paciente não veio' }) };
    assert.equal(await rodarSofia(CAIXA_SEM_KOMMO, p, novaMemoriaDaIa()), 'calada');
    assert.equal(a.sofias.length, 0);
    assert.equal(a.publicas.length, 0);
    assert.match(a.notas[0]!.texto, /^⏸ Sofia NÃO responde aqui: não consegui conferir na franquia .*Quem atende é a equipe; nada foi enviado\.$/);
    // falha passageira da franquia NÃO passa a conversa à equipe de vez: só cala esta mensagem
    assert.equal(a.equipe.length, 0);
  });
});

test('caixa LISTADA sem a porta da franquia: sem cartão e sem franquia não há barreira, então a Sofia fica calada (e sem selo)', async () => {
  await comChaveDaCaixa(`${SLUG_P}:10`, async () => {
    const a = portas({ estado: 'ligado', cartao: { leadId: 7 } });
    assert.equal(await rodarSofia(CAIXA_SEM_KOMMO, a.p, novaMemoriaDaIa()), 'calada');
    assert.equal(a.sofias.length, 0);
    assert.equal(a.publicas.length, 0);
    const b = portas({ estado: 'ligado' });
    await aoChegar(CAIXA_SEM_KOMMO, b.p, novaMemoriaDaIa());
    await quieto();
    assert.deepEqual(b.comecadas, []);
  });
});

test('OUTRA caixa da mesma unidade (2, 3) com a caixa 10 listada: o cartão ativo continua calando, sem pedir franquia estrita', async () => {
  await comChaveDaCaixa(`${SLUG_P}:10`, async () => {
    for (const caixa of [2, 3]) {
      const pedidos: Array<boolean | undefined> = [];
      const a = portas({ estado: 'ligado', cartao: { leadId: 7 } });
      assert.equal(await rodarSofia({ ...M, caixa }, { ...a.p, tratamentoNaFranquia: franquiaDiz({ tipo: 'nao_achou' }, pedidos) }, novaMemoriaDaIa()), 'cartao-no-kommo');
      assert.equal(a.sofias.length, 0);
      assert.equal(a.kommo.length, 1);
      assert.deepEqual(pedidos, [], 'com cartão ativo nem pergunta à franquia');
    }
    // e sem cartão, a franquia dessas caixas segue FROUXA (só tratamento ativo/sessão futura), como sempre
    const pedidos: Array<boolean | undefined> = [];
    const b = portas({ estado: 'seco' });
    assert.equal(await rodarSofia({ ...M, caixa: 2 }, { ...b.p, tratamentoNaFranquia: franquiaDiz(paciente({ avaliacaoRecente: true }), pedidos) }, novaMemoriaDaIa()), 'nota');
    assert.deepEqual(pedidos, [undefined]);
  });
});

test('o selo «Sofia atendendo» (vaiAtender) usa o MESMO critério da rodada: caixa listada com cartão ativo e franquia livre ganha o selo; com tratamento, não; caixa comum com cartão, não', async () => {
  await comChaveDaCaixa(`${SLUG_P}:10`, async () => {
    const rodar = async (m: typeof M, o: Parameters<typeof portas>[0], sinal: Parameters<typeof tratamentoNaFranquia>[0]) => {
      const a = portas({ estado: 'ligado', ...o });
      await aoChegar(m, { ...a.p, tratamentoNaFranquia: franquiaDiz(sinal) }, novaMemoriaDaIa());
      await quieto();
      return a;
    };
    const livre = await rodar(CAIXA_SEM_KOMMO, { cartao: { leadId: 7 } }, { tipo: 'lead' });
    assert.deepEqual(livre.comecadas, [12]);
    assert.deepEqual(livre.kommo, []);
    assert.deepEqual((await rodar(CAIXA_SEM_KOMMO, { cartao: { leadId: 7 } }, paciente({ avaliacaoRecente: true }))).comecadas, []);
    assert.deepEqual((await rodar(CAIXA_SEM_KOMMO, { cartao: { leadId: 7 } }, { tipo: 'indisponivel', motivo: 'ficha do paciente não veio' })).comecadas, []);
    assert.deepEqual((await rodar({ ...M, caixa: 2 }, { cartao: { leadId: 7 } }, { tipo: 'lead' })).comecadas, []);
  });
});

test('Kommo que não responde: melhor calar que falar em dobro (não roda, não escreve)', async () => {
  const a = portas({ estado: 'ligado', cartao: 'lanca' });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'kommo-indisponivel');
  assert.equal(a.sofias.length, 0);
  assert.equal(a.publicas.length + a.notas.length, 0);
});

test('conversa já passada à equipe, paciente em tratamento, grupo e sem telefone: a Sofia fica calada', async () => {
  const casos: Array<[Partial<ConversaLida>, string]> = [
    [{ attrs: { etapa: 'Esperando humano' } }, 'calada'],
    [{ etiquetas: ['esperando-humano'] }, 'calada'],
    [{ attrs: { funil: 'Tratamento' } }, 'calada'],
    [{ attrs: { etapa_tratamento: 'Em tratamento' } }, 'calada'],
    [{ grupo: true }, 'calada'],
    [{ telefone: null }, 'sem-telefone'],
  ];
  for (const [lida, esperado] of casos) {
    const a = portas({ estado: 'ligado', lida });
    assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), esperado, JSON.stringify(lida));
    assert.equal(a.sofias.length, 0);
    assert.equal(a.publicas.length, 0);
  }
  assert.equal(await rodarSofia(M, portas({ lida: null }).p, novaMemoriaDaIa()), 'falhou');
});

test('quem JÁ É paciente (ficha em tratamento, «Fechou», «Compareceu») e escreve: a Sofia não responde e a conversa vai DIRETO para a equipe — conversa 2842', async () => {
  const casos: Array<Partial<ConversaLida>> = [{ fichaEmTratamento: true }, { attrs: { etapa: 'Fechou' } }, { attrs: { etapa: 'Compareceu' } }];
  for (const lida of casos) {
    const a = portas({ estado: 'ligado', lida });
    assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada', JSON.stringify(lida));
    assert.equal(a.sofias.length + a.publicas.length, 0, 'nada ao paciente');
    assert.equal(a.equipe.length, 1, 'passou para a equipe');
    assert.match(a.equipe[0]!.motivo, /já é paciente/);
  }
  // conversa no funil de tratamento (a regra de sempre): calada, sem passagem — não enche «Esperando humano» com quem a equipe já atende
  const funil = portas({ estado: 'ligado', lida: { attrs: { funil: 'Tratamento' }, fichaEmTratamento: true } });
  assert.equal(await rodarSofia(M, funil.p, novaMemoriaDaIa()), 'calada');
  assert.equal(funil.equipe.length + funil.publicas.length, 0);
  // já com a equipe (pausa ou passagem anterior): cala sem passar de novo
  const ja = portas({ estado: 'ligado', lida: { fichaEmTratamento: true, etiquetas: ['esperando-humano'] } });
  assert.equal(await rodarSofia(M, ja.p, novaMemoriaDaIa()), 'calada');
  assert.equal(ja.equipe.length, 0);
  // seco: só uma nota, nada passa
  const seco = portas({ estado: 'seco', lida: { fichaEmTratamento: true } });
  assert.equal(await rodarSofia(M, seco.p, novaMemoriaDaIa()), 'calada');
  assert.equal(seco.equipe.length + seco.publicas.length, 0);
  assert.ok(seco.notas.some((n) => /SECO.*passaria esta conversa para a equipe.*já é paciente/.test(n.texto)));
});

test('contato INTERNO (a equipe falando com o número da unidade — «libera», «acabando»): a Sofia não responde, nem nota', async () => {
  for (const estado of ['seco', 'ligado'] as const) {
    const a = portas({ estado, lida: { interno: true }, mensagens: [msg(0, 'Acabando'), msg(0, 'libera')] });
    assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
    assert.equal(a.sofias.length + a.publicas.length + a.notas.length, 0);
    assert.equal(a.kommo.length, 0, 'nem consulta o Kommo');
  }
});

const EQUIPE = { sender: { id: 9, type: 'user', name: 'Ana' } };
const conversa19 = [msg(1, 'Oi! Sua consulta está marcada para amanhã às 08:00 😊', EQUIPE), msg(0, '👍')];

test('a equipe combinou 08:00 na conversa e a franquia diz 14/11 09:30: a Sofia NÃO responde, não confirma horário — SECO só nota, LIGADO passa para a equipe', async () => {
  const reais = [{ dia: '2026-11-14', hora: '09:30' }];
  const seco = portas({ estado: 'seco', mensagens: conversa19, reais });
  const mem = novaMemoriaDaIa();
  assert.equal(await rodarSofia(M, seco.p, mem), 'horario-divergente');
  assert.equal(await rodarSofia(M, seco.p, mem), 'horario-divergente');
  assert.equal(seco.sofias.length, 0);
  assert.equal(seco.publicas.length, 0);
  assert.equal(seco.equipe.length, 0, 'o seco não escreve na conversa');
  assert.equal(seco.notas.length, 1, 'uma nota só por combinado');
  assert.match(seco.notas[0]!.texto, /^🧪 \[SECO\] Sofia passaria esta conversa para a equipe e não responderia: a equipe combinou «08:00» na conversa, mas a agenda da franquia diz 14\/11 09:30/);

  const ligado = portas({ estado: 'ligado', mensagens: conversa19, reais });
  assert.equal(await rodarSofia(M, ligado.p, novaMemoriaDaIa()), 'horario-divergente');
  assert.equal(ligado.sofias.length, 0);
  assert.equal(ligado.publicas.length, 0);
  assert.equal(ligado.equipe.length, 1);
  assert.match(ligado.equipe[0]!.motivo, /09:30.*não confirma horário por conta própria/);
});

test('horário combinado: se bate com a agenda a Sofia segue; se não deu para conferir a franquia (ou ela não tem consulta), NÃO afirma', async () => {
  const bate = portas({ estado: 'ligado', mensagens: conversa19, reais: [{ dia: '2026-11-13', hora: '08:00' }] });
  assert.equal(await rodarSofia(M, bate.p, novaMemoriaDaIa()), 'enviada');
  const semConferir = portas({ estado: 'ligado', mensagens: conversa19, reais: null });
  assert.equal(await rodarSofia(M, semConferir.p, novaMemoriaDaIa()), 'horario-divergente');
  assert.match(semConferir.equipe[0]!.motivo, /não consegui conferir a agenda/);
  const semConsulta = portas({ estado: 'ligado', mensagens: conversa19, reais: [] });
  assert.equal(await rodarSofia(M, semConsulta.p, novaMemoriaDaIa()), 'horario-divergente');
  assert.match(semConsulta.equipe[0]!.motivo, /não há consulta de pé/);
  // a equipe não falou de horário: nem consulta a franquia
  const semHorario = portas({ estado: 'ligado', mensagens: [msg(1, 'Oi, tudo bem?', EQUIPE), msg(0, 'tudo')], reais: null });
  assert.equal(await rodarSofia(M, semHorario.p, novaMemoriaDaIa()), 'enviada');
});

test('horário combinado: os horários que a PRÓPRIA Sofia ofereceu não são combinado da equipe (nem os da régua)', async () => {
  // a nota privada com o prefixo da integração mostra quem é o usuário da integração (id 3); a fala dele com horário não conta
  const mensagens = [
    msg(1, 'Tenho horário às 09:00 ou às 10:00, qual prefere?', { sender: { id: 3, type: 'user' } }),
    msg(1, '🤖 Sofia respondeu por aqui e agiu:\n• consultar_horarios', { private: true, sender: { id: 3, type: 'user' } }),
    msg(0, 'o das 10'),
  ];
  const a = portas({ estado: 'ligado', mensagens, reais: [] });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'enviada');
  // e o usuário que acabamos de ver mandando mensagem entra na memória
  const mem = novaMemoriaDaIa();
  const b = portas({ estado: 'ligado', mensagens: [msg(1, 'Tenho horário às 09:00 ou às 10:00', { sender: { id: 3, type: 'user' } }), msg(0, 'o das 10')], reais: [] });
  assert.equal(await rodarSofia(M, b.p, mem), 'horario-divergente', 'sem saber quem é a integração, a fala conta como da equipe (lado seguro)');
  mem.usuariosDaIntegracao.add(3);
  assert.equal(await rodarSofia(M, b.p, mem), 'enviada');
});

test('equipe respondeu depois do paciente: não roda, não escreve (seco e ligado)', async () => {
  for (const estado of ['seco', 'ligado'] as const) {
    const a = portas({ estado, mensagens: [msg(0, 'oi'), msg(1, 'Olá! Sou a Ana')] });
    assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'equipe-respondeu');
    assert.equal(a.sofias.length + a.publicas.length + a.notas.length, 0);
  }
});

test('LIGADO: a Sofia já gravou (consulta, Pix) e a resposta não pode sair → a equipe é avisada, nunca silêncio', async () => {
  const acoes = [{ tool: 'agendar_consulta', args: { data: '2026-11-17', hora: '09:00' } }, { tool: 'gerar_sinal_pix', args: {} }];
  // 1) a conversa mudou enquanto ela pensava
  const a = portas({ estado: 'ligado', depois: [msg(0, 'oi, quanto custa?'), msg(0, 'ok')], sofia: { acoes, pix: 'PIX' } });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'mudou');
  assert.equal(a.publicas.length, 0);
  assert.match(a.notas[0]!.texto, /^⚠ A Sofia agiu mas a resposta ao paciente NÃO saiu \(a conversa mudou enquanto ela pensava\)/);
  assert.match(a.notas[0]!.texto, /• agendar_consulta/);
  // 2) o modelo não escreveu a resposta (texto vazio): o Pix gerado não vai sozinho, sem contexto
  const b = portas({ estado: 'ligado', sofia: { resposta: '', acoes, pix: 'PIX' } });
  assert.equal(await rodarSofia(M, b.p, novaMemoriaDaIa()), 'sem-texto');
  assert.equal(b.publicas.length, 0);
  assert.match(b.notas[0]!.texto, /o modelo não escreveu a resposta/);
  // 3) o Chatwoot recusa a mensagem: nota para a equipe e o erro sobe (vira log)
  const c = portas({ estado: 'ligado', sofia: { acoes } });
  c.p.publica = async () => {
    throw new Error('Chatwoot 500');
  };
  const decisoes: Array<{ nome?: string | null; detalhe?: string | null }> = [];
  c.p.registrarEvento = async (e) => void (e.tipo === 'decisao' && decisoes.push({ nome: e.nome, detalhe: e.detalhe }));
  await assert.rejects(() => rodarSofia(M, c.p, novaMemoriaDaIa()), /Chatwoot 500/);
  assert.match(c.notas[0]!.texto, /o Chatwoot recusou a mensagem/);
  // o Registro guarda que ela JÁ GRAVOU (a retomada não repete uma rodada que gravou); só o registro, o comportamento é o mesmo
  assert.deepEqual(decisoes, [{ nome: 'falhou', detalhe: 'gravou' }]);
  // sem ferramenta que gravou, a conversa que mudou não gera alerta (a próxima rodada responde)
  const d = portas({ estado: 'ligado', depois: [msg(0, 'oi, quanto custa?'), msg(0, 'ok')] });
  assert.equal(await rodarSofia(M, d.p, novaMemoriaDaIa()), 'mudou');
  assert.equal(d.notas.length, 0);
});

test('LIGADO: a equipe assumiu a conversa (etiqueta, marca de interno) enquanto a Sofia pensava, sem escrever nada → resposta descartada, e alerta se ela já gravou', async () => {
  const sofia = { acoes: [{ tool: 'agendar_consulta', args: { data: '2026-11-17', hora: '09:00' } }] };
  for (const depois of [{ etiquetas: ['esperando-humano'] }, { interno: true }, { attrs: { etapa: 'Esperando humano' } }]) {
    const a = portas({ estado: 'ligado', lidaDepois: depois, sofia });
    assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'mudou', JSON.stringify(depois));
    assert.equal(a.publicas.length, 0);
    assert.match(a.notas[0]!.texto, /^⚠ A Sofia agiu mas a resposta ao paciente NÃO saiu \(a conversa passou para a equipe/);
  }
  const b = portas({ estado: 'ligado', lidaDepois: { interno: true } });
  assert.equal(await rodarSofia(M, b.p, novaMemoriaDaIa()), 'mudou');
  assert.equal(b.notas.length, 0, 'sem ferramenta que gravou, não há o que conferir');
});

test('RECADO DA PASSAGEM: a própria Sofia passou a conversa nesta rodada → a marca «esperando humano» é dela e o recado ao paciente SAI', async () => {
  // o que `pausar_ia` deixa na conversa: a etiqueta, a etapa, ou as duas
  for (const depois of [{ etiquetas: ['esperando-humano'] }, { attrs: { etapa: 'Esperando humano' } }, { etiquetas: ['esperando-humano'], attrs: { etapa: 'Esperando humano' } }]) {
    const a = portas({ estado: 'ligado', lidaDepois: depois, sofia: { passouParaEquipe: true, motivoDaPassagem: 'convenio', resposta: 'Vou chamar uma colega da equipe para te ajudar.' } });
    const eventos: string[] = [];
    a.p.registrarEvento = async (e) => void eventos.push(e.tipo);
    assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'enviada', JSON.stringify(depois));
    assert.deepEqual(a.publicas.map((x) => x.texto), ['Vou chamar uma colega da equipe para te ajudar.'], 'o paciente recebe o recado da passagem');
    assert.deepEqual(eventos.filter((t) => t === 'equipe'), ['equipe'], 'a passagem conta uma vez só');
    assert.deepEqual(a.encerradas, [12], 'a etiqueta sofia-atendendo sai como antes');
    assert.equal(a.notas.filter((n) => /NÃO saiu/.test(n.texto)).length, 0, 'sem alerta de resposta perdida');
  }
});

test('RECADO DA PASSAGEM: outro motivo de calar continua valendo mesmo quando a Sofia passou (interno, pausa posta por gente, tratamento, alguém escreveu)', async () => {
  const sofia = { passouParaEquipe: true, resposta: 'Vou chamar uma colega da equipe para te ajudar.' };
  const casos: Array<Partial<ConversaLida>> = [
    { etiquetas: ['esperando-humano'], interno: true },
    { etiquetas: ['esperando-humano', 'ia-pausada'] },
    { etiquetas: ['esperando-humano'], attrs: { funil: 'Tratamento' } },
  ];
  for (const depois of casos) {
    const a = portas({ estado: 'ligado', lidaDepois: depois, sofia });
    assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'mudou', JSON.stringify(depois));
    assert.equal(a.publicas.length, 0, JSON.stringify(depois));
  }
  // o paciente (ou a equipe) escreveu enquanto ela pensava: a rodada é descartada antes, como sempre
  const b = portas({ estado: 'ligado', depois: [msg(0, 'oi, quanto custa?'), msg(0, 'ok')], lidaDepois: { etiquetas: ['esperando-humano'] }, sofia });
  assert.equal(await rodarSofia(M, b.p, novaMemoriaDaIa()), 'mudou');
  assert.equal(b.publicas.length, 0);
});

test('RECADO DA PASSAGEM: quem NÃO passou nesta rodada segue calada com a marca «esperando humano» (foi a equipe que assumiu)', async () => {
  for (const depois of [{ etiquetas: ['esperando-humano'] }, { attrs: { etapa: 'Esperando humano' } }]) {
    const a = portas({ estado: 'ligado', lidaDepois: depois, sofia: { passouParaEquipe: false, resposta: 'A consulta é R$ 350.' } });
    assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'mudou', JSON.stringify(depois));
    assert.equal(a.publicas.length, 0);
  }
});

test('LIGADO: o modelo/ferramentas falharam e nada foi dito ao paciente → a equipe é avisada (o seco só registra no log)', async () => {
  const a = portas({ estado: 'ligado' });
  a.p.sofia = async () => null;
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'falhou');
  assert.match(a.notas[0]!.texto, /^⚠ A Sofia não conseguiu responder agora/);
  assert.equal(a.publicas.length, 0);
  const b = portas({ estado: 'seco' });
  b.p.sofia = async () => null;
  assert.equal(await rodarSofia(M, b.p, novaMemoriaDaIa()), 'falhou');
  assert.equal(b.notas.length, 0);
});

test('assinatura da conversa: conta as públicas e olha o id da última (nota privada e atividade não contam)', () => {
  const base = [msg(0, 'oi', { id: 1 }), msg(1, 'Olá', { id: 2 })];
  assert.equal(assinaturaDaConversa(base), '2|2');
  assert.equal(assinaturaDaConversa([...base, msg(1, 'nota', { id: 3, private: true }), msg(2, 'atribuído', { id: 4 })]), '2|2');
  assert.notEqual(assinaturaDaConversa([...base, msg(0, 'ok', { id: 5 })]), assinaturaDaConversa(base));
  // mesmo tamanho e mesmo texto, outro id: mudou
  assert.notEqual(assinaturaDaConversa([msg(0, 'oi', { id: 1 }), msg(1, 'Olá', { id: 9 })]), assinaturaDaConversa(base));
});

test('uma rodada por conversa por vez: se a anterior ainda roda, a nova espera e tenta de novo', async () => {
  const a = portas({ estado: 'ligado' });
  const mem = novaMemoriaDaIa();
  mem.emAndamento.add(12);
  assert.equal(await rodarSofia(M, a.p, mem), 'ocupada');
  assert.equal(a.sofias.length, 0);
  // pelo temporizador: ocupada → agenda de novo
  await aoChegar(M, a.p, mem);
  a.agendados.at(-1)!.fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(a.agendados.at(-1)!.ms, REPETE_SE_OCUPADA_MS);
  // acabou a anterior: roda
  mem.emAndamento.delete(12);
  assert.equal(await rodarSofia(M, a.p, mem), 'enviada');
  assert.equal(mem.emAndamento.size, 0, 'libera a conversa no fim');
});

test('Sofia que falha (modelo fora do ar) não deixa nada e não manda nada', async () => {
  const a = portas({ estado: 'ligado' });
  a.p.sofia = async () => null;
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'falhou');
  assert.equal(a.publicas.length, 0);
});

test('Sofia: não roda se a equipe respondeu por último; teto por dia', async () => {
  const a = portas({ mensagens: [msg(0, 'oi'), msg(1, 'Olá!')] });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'equipe-respondeu');
  assert.equal(a.sofias.length, 0);
  const b = portas();
  const mem = novaMemoriaDaIa();
  mem.rodadas.set('doutor-hernia-parauapebas|2026-11-12', TETO_SOFIA_POR_DIA);
  assert.equal(await rodarSofia(M, b.p, mem), 'teto');
  assert.equal(b.sofias.length, 0);
  mem.rodadas.set('doutor-hernia-parauapebas|2026-11-12', TETO_SOFIA_POR_DIA - 1);
  assert.equal(await rodarSofia(M, b.p, mem), 'nota');
});

// ── painel do Agente (13/11): o que a Sofia FEZ é gravado na hora, só no ligado e só quando dá certo ──
test('LIGADO: grava marcou (nome e dia) e Pix que saiu; a resposta com id vira registro para o 👍/👎', async () => {
  const eventos: Array<{ tipo: string; detalhe?: string | null }> = [];
  const respostas: Array<{ mensagem: number }> = [];
  const a = portas({ estado: 'ligado', sofia: { resposta: 'Marquei para terça às 9h.', pix: 'PIX-COPIA-E-COLA', agendou: { data: '2026-11-17', hora: '09:00' } } });
  a.p.registrarEvento = async (e) => {
    eventos.push(e);
  };
  a.p.registrarResposta = async (r) => {
    respostas.push(r);
  };
  a.p.publica = async (_c, texto) => ({ usuario: 3, mensagem: texto === 'PIX-COPIA-E-COLA' ? 501 : 500 });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'enviada');
  assert.deepEqual(eventos.map((e) => e.tipo), ['marcou', 'pix']);
  assert.equal(eventos[0]!.detalhe, '2026-11-17T09:00');
  assert.deepEqual(respostas.map((r) => r.mensagem), [500], 'só a resposta da Sofia, não o Pix');
});

test('PAUSA DA UNIDADE: com pausa ativa a Sofia do CRM NÃO responde (nem chama o modelo), registra o desfecho e tira o selo; sem pausa responde igual', async () => {
  const em2h = new Date(Date.now() + 2 * 3_600_000);
  const pausada = portas({ estado: 'ligado', unidade: { pausaAte: em2h, pausaDesde: null, pausaPor: 'Cleia Gerente', pausaMotivo: 'reunião sobre a Ana' } });
  const registros: Array<{ tipo: string; nome?: string | null; detalhe?: string | null }> = [];
  pausada.p.registrarEvento = async (e) => void registros.push({ tipo: e.tipo, nome: e.nome, detalhe: e.detalhe });
  assert.equal(await rodarSofia(M, pausada.p, novaMemoriaDaIa()), 'pausada-pela-unidade');
  assert.equal(pausada.sofias.length, 0, 'o modelo nem é chamado');
  assert.equal(pausada.publicas.length, 0, 'nada vai ao paciente');
  assert.equal(pausada.equipe.length, 0, 'e a conversa não é passada à equipe por isso');
  assert.deepEqual(pausada.encerradas, [12], 'o selo «Sofia atendendo» sai');
  assert.deepEqual(registros.filter((r) => r.tipo === 'decisao').map((r) => r.nome), ['pausada-pela-unidade'], 'o Registro mostra por que não respondeu');
  assert.ok(!JSON.stringify(registros).includes('Cleia') && !JSON.stringify(registros).includes('Ana'), 'o motivo digitado e quem pausou não vão para o Registro');
  // o selo também não nasce na 1ª mensagem
  const nova = portas({ estado: 'ligado', unidade: { pausaAte: em2h, pausaDesde: null } });
  await aoChegar(M, nova.p, novaMemoriaDaIa());
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(nova.comecadas, [], 'unidade pausada não ganha «Sofia atendendo»');

  // pausa que JÁ acabou, pausa marcada para depois e sem pausa: a Sofia responde exatamente como sempre
  for (const unidade of [{}, { pausaAte: new Date(Date.now() - 60_000), pausaDesde: null }, { pausaAte: new Date(Date.now() + 5 * 3_600_000), pausaDesde: new Date(Date.now() + 3_600_000) }]) {
    const livre = portas({ estado: 'ligado', unidade });
    assert.equal(await rodarSofia(M, livre.p, novaMemoriaDaIa()), 'enviada', JSON.stringify(unidade));
    assert.equal(livre.sofias.length, 1);
    assert.equal(livre.publicas.length, 1);
    const comecar = portas({ estado: 'ligado', unidade });
    await aoChegar(M, comecar.p, novaMemoriaDaIa());
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(comecar.comecadas, [12], 'sem pausa o selo nasce como antes');
  }
});

test('LIGADO: o evento do painel que EXPLODE (síncrono ou recusado) não atrapalha a resposta ao paciente', async () => {
  for (const modo of ['sincrono', 'recusado'] as const) {
    const a = portas({ estado: 'ligado', sofia: { passouParaEquipe: true, motivoDaPassagem: 'convenio' } });
    a.p.registrarEvento = modo === 'sincrono' ? () => { throw new Error('prisma fora'); } : async () => { throw new Error('prisma fora'); };
    await assert.doesNotReject(() => rodarSofia(M, a.p, novaMemoriaDaIa()), modo);
  }
});

test('LIGADO: a categoria do motivo da passagem vai no evento «equipe» (detalhe)', async () => {
  const a = portas({ estado: 'ligado', sofia: { passouParaEquipe: true, motivoDaPassagem: 'convenio' } });
  const vistos: Array<{ tipo: string; detalhe?: string | null }> = [];
  a.p.registrarEvento = async (e) => {
    vistos.push({ tipo: e.tipo, detalhe: e.detalhe });
  };
  await rodarSofia(M, a.p, novaMemoriaDaIa());
  assert.deepEqual(vistos.filter((v) => v.tipo === 'equipe'), [{ tipo: 'equipe', detalhe: 'convenio' }]);
});

test('LIGADO: passou para a equipe conta mesmo com a resposta descartada; Pix recusado pelo Chatwoot não conta', async () => {
  const eventos: string[] = [];
  // a marca da passagem é dela (não cala mais); o que descarta aqui é a PAUSA posta por gente enquanto ela pensava
  const a = portas({ estado: 'ligado', sofia: { passouParaEquipe: true }, lidaDepois: { etiquetas: ['esperando-humano', 'ia-pausada'] } });
  const motivos: Array<string | null | undefined> = [];
  a.p.registrarEvento = async (e) => {
    eventos.push(e.tipo);
    if (e.tipo === 'equipe') motivos.push(e.detalhe);
  };
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'mudou');
  // o painel só conta marcou/equipe/pix; «decisao» é linha da aba Registro (a resposta foi descartada)
  assert.deepEqual(eventos.filter((t) => t !== 'decisao'), ['equipe']);
  assert.deepEqual(motivos, [null], 'sem categoria no resultado: o evento vai sem motivo (a tela mostra «sem motivo registrado»)');
  assert.deepEqual(eventos.filter((t) => t === 'decisao'), ['decisao']);

  const b = portas({ estado: 'ligado', sofia: { pix: 'PIX' } });
  const deB: string[] = [];
  b.p.registrarEvento = async (e) => {
    deB.push(e.tipo);
  };
  b.p.publica = async (_c, texto) => {
    if (texto === 'PIX') throw new Error('Chatwoot 422');
    return { usuario: 3, mensagem: 600 };
  };
  assert.equal(await rodarSofia(M, b.p, novaMemoriaDaIa()), 'enviada');
  assert.deepEqual(deB, [], 'Pix que não saiu não conta');
});

test('SECO: nenhum evento (nada aconteceu de verdade)', async () => {
  const eventos: string[] = [];
  const a = portas({ sofia: { agendou: { data: '2026-11-17', hora: '09:00' }, passouParaEquipe: true, pix: 'PIX' } });
  a.p.registrarEvento = async (e) => {
    eventos.push(e.tipo);
  };
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'nota');
  // nada aconteceu de verdade: nenhum evento do painel; só a linha «só no papel» do Registro
  assert.deepEqual(eventos.filter((t) => t !== 'decisao'), []);
  assert.deepEqual(eventos, ['decisao']);
});

// ── aba Registro (14/11): a rodada em que ela NÃO respondeu fica gravada com o motivo; a que respondeu, não (já está em sofia_mensagem) ──
test('REGISTRO: calada grava «decisao» com o motivo; enviada não grava decisão; ocupada não grava', async () => {
  const ev: Array<{ tipo: string; nome?: string | null; detalhe?: string | null }> = [];
  const a = portas({ estado: 'ligado', lida: { etiquetas: ['ia-pausada'] } });
  a.p.registrarEvento = async (e) => {
    ev.push(e);
  };
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  assert.deepEqual(ev.map((e) => [e.tipo, e.nome, e.detalhe]), [['decisao', 'calada', 'ia-pausada']]);

  const b = portas({ estado: 'ligado', sofia: { resposta: 'Oi!' } });
  const evB: string[] = [];
  b.p.registrarEvento = async (e) => {
    evB.push(e.tipo);
  };
  b.p.publica = async () => ({ usuario: 3, mensagem: 700 });
  assert.equal(await rodarSofia(M, b.p, novaMemoriaDaIa()), 'enviada');
  assert.deepEqual(evB, []);

  const mem = novaMemoriaDaIa();
  mem.emAndamento.add(M.conversa);
  const evC: string[] = [];
  const c = portas({ estado: 'ligado' });
  c.p.registrarEvento = async (e) => {
    evC.push(e.tipo);
  };
  assert.equal(await rodarSofia(M, c.p, mem), 'ocupada');
  assert.deepEqual(evC, []);
});

test('REGISTRO: unidade desligada anota «unidade-pausada» uma vez por hora por conversa e não roda a Sofia', async () => {
  const ev: Array<{ tipo: string; nome?: string | null }> = [];
  const a = portas({ estado: 'desligado' });
  a.p.registrarEvento = async (e) => {
    ev.push(e);
  };
  const mem = novaMemoriaDaIa();
  await aoChegar(M, a.p, mem);
  await aoChegar(M, a.p, mem);
  assert.deepEqual(ev.map((e) => [e.tipo, e.nome]), [['decisao', 'unidade-pausada']]);
  assert.equal(mem.esperas.size, 0, 'não agenda rodada');
});

test('ROBÔ ligado: rodada em que a Sofia NÃO respondeu tira a conversa de «Pendentes»; quando respondeu, não mexe', async () => {
  const abertas: number[] = [];
  const comRobo = (o: Parameters<typeof portas>[0]) => {
    const a = portas(o);
    a.p.abrirParaEquipe = async (c) => { abertas.push(c); };
    return a;
  };
  // calada (passada à equipe), cartão no Kommo, falha de leitura: abre
  assert.equal(await rodarSofia(M, comRobo({ estado: 'ligado', lida: { etiquetas: ['esperando-humano'] } }).p, novaMemoriaDaIa()), 'calada');
  assert.equal(await rodarSofia(M, comRobo({ estado: 'ligado', cartao: { leadId: 1 } }).p, novaMemoriaDaIa()), 'cartao-no-kommo');
  assert.equal(await rodarSofia(M, comRobo({ estado: 'ligado', lida: null }).p, novaMemoriaDaIa()), 'falhou');
  assert.deepEqual(abertas, [12, 12, 12]);
  // respondeu: a conversa segue com o robô
  abertas.length = 0;
  assert.equal(await rodarSofia(M, comRobo({ estado: 'ligado', sofia: { resposta: 'Oi!' } }).p, novaMemoriaDaIa()), 'enviada');
  assert.deepEqual(abertas, []);
  // sem o robô (porta ausente): nada muda
  assert.equal(await rodarSofia(M, portas({ estado: 'ligado', lida: { etiquetas: ['esperando-humano'] } }).p, novaMemoriaDaIa()), 'calada');
});

test('ROBÔ ligado + RECADO DA PASSAGEM: a Sofia respondeu passando a conversa («enviada») → a conversa sai de «Pendentes» mesmo assim', async () => {
  const abertas: number[] = [];
  const a = portas({ estado: 'ligado', lidaDepois: { etiquetas: ['esperando-humano'], attrs: { etapa: 'Esperando humano' } }, sofia: { passouParaEquipe: true, resposta: 'Vou chamar uma colega da equipe para te ajudar.' } });
  a.p.abrirParaEquipe = async (c) => { abertas.push(c); };
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'enviada');
  assert.deepEqual(a.publicas.map((x) => x.texto), ['Vou chamar uma colega da equipe para te ajudar.']);
  assert.deepEqual(abertas, [12], 'quem atende dali em diante é a equipe: a conversa passada não fica escondida em «Pendentes»');
  // a passagem cujo recado NÃO saiu (o modelo não escreveu) também abre, como antes
  abertas.length = 0;
  const b = portas({ estado: 'ligado', lidaDepois: { etiquetas: ['esperando-humano'] }, sofia: { passouParaEquipe: true, resposta: '' } });
  b.p.abrirParaEquipe = async (c) => { abertas.push(c); };
  assert.equal(await rodarSofia(M, b.p, novaMemoriaDaIa()), 'sem-texto');
  assert.deepEqual(abertas, [12]);
});

test('ROBÔ ligado: unidade com a Sofia desligada também abre a conversa', async () => {
  const abertas: number[] = [];
  const a = portas({ estado: 'desligado' });
  a.p.abrirParaEquipe = async (c) => { abertas.push(c); };
  await aoChegar(M, a.p, novaMemoriaDaIa());
  assert.deepEqual(abertas, [12]);
});

// ── rotinas e alertas trazidos da Kommo: o aviso do agendamento e a oferta de horários (alimenta o alerta de agendamento perdido) ──
test('LIGADO: quando a Sofia marca, o aviso do agendamento sai (paciente, dia e hora); falha do aviso não derruba a resposta; no SECO nada', async () => {
  const avisos: Array<{ conversa: number; paciente: string | null; data: string; hora: string; slug: string }> = [];
  const a = portas({ estado: 'ligado', sofia: { resposta: 'Marquei para terça às 9h.', agendou: { data: '2026-11-17', hora: '09:00' } } });
  a.p.avisarAgendamento = async (x) => {
    avisos.push(x);
  };
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'enviada');
  assert.equal(avisos.length, 1);
  assert.deepEqual({ ...avisos[0]!, unidade: undefined }, { slug: 'doutor-hernia-parauapebas', unidade: undefined, caixa: 2, conversa: 12, paciente: avisos[0]!.paciente, data: '2026-11-17', hora: '09:00' });
  // o aviso lança: a resposta ao paciente sai do mesmo jeito
  const b = portas({ estado: 'ligado', sofia: { resposta: 'Marquei para terça às 9h.', agendou: { data: '2026-11-17', hora: '09:00' } } });
  b.p.avisarAgendamento = async () => {
    throw new Error('WhatsApp fora');
  };
  assert.equal(await rodarSofia(M, b.p, novaMemoriaDaIa()), 'enviada');
  assert.equal(b.publicas.length, 1);
  // seco: não marcou de verdade, não avisa
  const c = portas({ estado: 'seco', sofia: { agendou: { data: '2026-11-17', hora: '09:00' } } });
  let chamou = false;
  c.p.avisarAgendamento = async () => {
    chamou = true;
  };
  await rodarSofia(M, c.p, novaMemoriaDaIa());
  assert.equal(chamou, false);
});

test('LIGADO: ofereceu horários e não marcou grava o evento «ofereceu» (o alerta de agendamento perdido); marcar, passar para a equipe ou não consultar horários não grava', async () => {
  const tipos = async (sofia: Partial<ResultadoDaSofia>) => {
    const eventos: string[] = [];
    const a = portas({ estado: 'ligado', sofia: { resposta: 'Tenho terça às 9h ou 10h.', ...sofia } });
    a.p.registrarEvento = async (e) => {
      eventos.push(e.tipo);
    };
    await rodarSofia(M, a.p, novaMemoriaDaIa());
    return eventos;
  };
  const consultou = [{ tool: 'consultar_horarios', args: { data: '2026-11-17' } }];
  assert.deepEqual(await tipos({ acoes: consultou }), ['ofereceu']);
  assert.deepEqual(await tipos({ acoes: consultou, agendou: { data: '2026-11-17', hora: '09:00' } }), ['marcou']);
  assert.deepEqual(await tipos({ acoes: consultou, passouParaEquipe: true }), ['equipe']);
  assert.deepEqual(await tipos({ acoes: [] }), []);
});

// ── «Sofia atendendo» (chatwoot-sofia-atendendo.ts): quando a etiqueta sai e quando entra ──────────────────────

test('etiqueta sofia-atendendo: LIGADO põe na 1ª mensagem (antes dos 60 s); SECO e DESLIGADO não põem', async () => {
  for (const [estado, esperado] of [['ligado', [12]], ['seco', []], ['desligado', []]] as const) {
    const a = portas({ estado });
    await aoChegar(M, a.p, novaMemoriaDaIa());
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(a.comecadas, esperado, estado);
  }
});

test('etiqueta sofia-atendendo: sai quando a Sofia NÃO responde e não vai tentar de novo (Kommo, calada, falhou, sem telefone, teto, horário divergente)', async () => {
  const casos: Array<[string, Parameters<typeof portas>[0], string]> = [
    ['cartão no Kommo', { estado: 'ligado', cartao: { leadId: 1 } }, 'cartao-no-kommo'],
    ['Kommo fora do ar', { estado: 'ligado', cartao: 'lanca' }, 'kommo-indisponivel'],
    ['pausada pela equipe', { estado: 'ligado', lida: { etiquetas: ['ia-pausada'] } }, 'calada'],
    ['sem telefone', { estado: 'ligado', lida: { telefone: null } }, 'sem-telefone'],
    ['modelo sem texto', { estado: 'ligado', sofia: { resposta: '' } }, 'sem-texto'],
    ['a equipe já respondeu (a pausa pode ter falhado)', { estado: 'ligado', mensagens: [msg(0, 'oi'), msg(1, 'Oi! Já te respondo')] }, 'equipe-respondeu'],
  ];
  for (const [rotulo, o, desfecho] of casos) {
    const a = portas(o);
    assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), desfecho, rotulo);
    assert.deepEqual(a.encerradas, [12], rotulo);
  }
});

test('etiqueta sofia-atendendo: FICA quando a Sofia respondeu, quando o paciente escreveu de novo (nova rodada) e quando a rodada está ocupada', async () => {
  const enviada = portas({ estado: 'ligado' });
  assert.equal(await rodarSofia(M, enviada.p, novaMemoriaDaIa()), 'enviada');
  assert.deepEqual(enviada.encerradas, []);
  const mudou = portas({ estado: 'ligado', depois: [msg(0, 'oi, quanto custa?'), msg(0, 'e tem desconto?')] });
  assert.equal(await rodarSofia(M, mudou.p, novaMemoriaDaIa()), 'mudou');
  assert.deepEqual(mudou.encerradas, [], 'a próxima rodada responde: a Sofia continua atendendo');
  const mem = novaMemoriaDaIa();
  mem.emAndamento.add(12);
  const ocupada = portas({ estado: 'ligado' });
  assert.equal(await rodarSofia(M, ocupada.p, mem), 'ocupada');
  assert.deepEqual(ocupada.encerradas, []);
});

test('etiqueta sofia-atendendo: a Sofia que passa a conversa para a equipe tira a etiqueta na hora', async () => {
  const a = portas({ estado: 'ligado', sofia: { passouParaEquipe: true, resposta: 'Vou chamar uma colega.' } });
  await rodarSofia(M, a.p, novaMemoriaDaIa());
  assert.deepEqual(a.encerradas, [12]);
});

test('etiqueta sofia-atendendo: o critério da ENTRADA é o da rodada (cartão no Kommo, Kommo fora, sem telefone, teto) — não pisca', async () => {
  const casos: Array<[string, Parameters<typeof portas>[0], boolean]> = [
    ['livre', { estado: 'ligado' }, true],
    ['cartão ativo no Kommo', { estado: 'ligado', cartao: { leadId: 1 } }, false],
    ['Kommo fora do ar', { estado: 'ligado', cartao: 'lanca' }, false],
    ['sem telefone', { estado: 'ligado', lida: { telefone: null } }, false],
  ];
  for (const [rotulo, o, entra] of casos) {
    const a = portas(o);
    await aoChegar(M, a.p, novaMemoriaDaIa());
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(a.comecadas, entra ? [12] : [], rotulo);
  }
  // teto do dia
  const a = portas({ estado: 'ligado' });
  const mem = novaMemoriaDaIa();
  mem.rodadas.set(`${M.slug}|2026-11-12`, TETO_SOFIA_POR_DIA);
  await aoChegar(M, a.p, mem);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(a.comecadas, [], 'teto do dia: a rodada desiste, a etiqueta nem entra');
});

test('etiqueta sofia-atendendo: unidade DESLIGADA e rodada em SECO tiram a etiqueta que ficou', async () => {
  const d = portas({ estado: 'desligado' });
  await aoChegar(M, d.p, novaMemoriaDaIa());
  assert.deepEqual(d.encerradas, [12]);
  const r = portas({ estado: 'desligado' });
  assert.equal(await rodarSofia(M, r.p, novaMemoriaDaIa()), 'desligado');
  assert.deepEqual(r.encerradas, [12]);
  const seco = portas({ estado: 'seco' });
  assert.equal(await rodarSofia(M, seco.p, novaMemoriaDaIa()), 'nota');
  assert.deepEqual(seco.encerradas, [12]);
});

test('falas e assinatura: a mensagem de espera da demora é invisível para a Sofia (não é «a equipe respondeu»)', () => {
  const espera = msg(1, textoDaEspera('Maria'), { sender: { id: 2, type: 'user' } });
  const m = [msg(0, 'quanto custa a consulta?'), espera];
  // sem isto a última fala pública seria «nossa» e a rodada da Sofia terminaria em 'equipe-respondeu', calada
  assert.deepEqual(falasDaConversa(m), [{ role: 'user', content: 'quanto custa a consulta?' }]);
  assert.equal(assinaturaDaConversa(m), assinaturaDaConversa([m[0]!]), 'a assinatura não muda com a mensagem de espera (a rodada não é descartada por «mudou»)');
  // resposta de gente continua valendo
  assert.equal(falasDaConversa([...m, msg(1, 'Oi Maria, posso ajudar?')]), null);
});

test('aviso de agendamento em SECO: só o banco (uma linha em chatwoot_regua_disparo), nenhuma nota na conversa; unidade sem caixa não grava', async () => {
  const linhas: Array<Record<string, unknown>> = [];
  const r = await registrarAvisoEmSeco({ slug: 'doutor-hernia-parauapebas', conversa: 12, data: '2026-11-17', hora: '09:00', caixa: null }, 'Maria marcou para terça às 9h', async (d) => void linhas.push(d));
  assert.equal(linhas.length, 1);
  assert.equal(r?.modo, 'seco');
  assert.equal(r?.regra, 'aviso-agendamento');
  assert.equal(r?.chave, '2026-11-17T09:00');
  assert.ok(String(r?.texto).startsWith('🧪 [SECO]'));
  assert.equal(await registrarAvisoEmSeco({ slug: 'unidade-sem-caixa', conversa: 1, data: '2026-11-17', hora: '09:00', caixa: null }, 'x', async (d) => void linhas.push(d)), null);
  assert.equal(linhas.length, 1);
  // já registrado (P2002): não explode e a linha existe
  assert.ok(await registrarAvisoEmSeco({ slug: 'doutor-hernia-parauapebas', conversa: 12, data: '2026-11-17', hora: '09:00', caixa: null }, 'x', async () => { throw Object.assign(new Error('dup'), { code: 'P2002' }); }));
  // a gravação FALHOU de verdade: não devolve a linha como se tivesse gravado
  assert.equal(await registrarAvisoEmSeco({ slug: 'doutor-hernia-parauapebas', conversa: 12, data: '2026-11-18', hora: '09:00', caixa: null }, 'x', async () => { throw new Error('banco fora'); }), null);
});

// João, 11/12/2026: «a IA parece que não sabe finalizar uma conversa… sempre tem algo a falar» (caixa 10: «Sim, obrigada» → «Fico no aguardo então!» → «Tá bem» → «Combinado! Qualquer coisa…»)
/** a conversa com hora (um minuto entre as mensagens): a regra lê a janela de 15 min pela hora das mensagens */
const comHora = (...ms: Array<Record<string, unknown>>) => ms.map((x, k) => ({ ...x, created_at: 1_797_000_000 + k * 60 }));
const BOT = { sender: { type: 'agent_bot', id: 9 } };
const FICO_NO_AGUARDO = 'Fico no aguardo então! Se precisar de algo antes de decidir, é só me chamar aqui 😊';

test('CONVERSA ACABOU: «Combinado?» → «Sim, obrigada» → despedida → «Tá bem»: não chama o modelo, não manda nada, não abre para a equipe, a etiqueta fica e o Registro anota', async () => {
  const a = portas({
    estado: 'ligado',
    mensagens: comHora(
      msg(0, 'vou ver qual dia posso'),
      msg(1, 'Sem problema! Me avisa que eu vejo os horários. Combinado?', BOT),
      msg(0, 'Sim\nObrigada'),
      msg(1, FICO_NO_AGUARDO, BOT),
      msg(0, 'Tá bem'),
    ),
  });
  const abertas: number[] = [];
  const eventos: Array<Record<string, unknown>> = [];
  a.p.abrirParaEquipe = async (c) => void abertas.push(c);
  a.p.registrarEvento = async (e) => void eventos.push(e as unknown as Record<string, unknown>);
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'encerrada');
  assert.equal(a.sofias.length, 0, 'o modelo não é chamado');
  assert.equal(a.publicas.length, 0);
  assert.equal(a.notas.length, 0);
  assert.equal(a.kommo.length, 0, 'nem o Kommo é consultado');
  assert.deepEqual(a.encerradas, [], 'a etiqueta sofia-atendendo fica');
  assert.deepEqual(abertas, [], 'a conversa não abre para a equipe');
  assert.ok(eventos.some((e) => e.tipo === 'decisao' && e.nome === 'encerrada'), 'uma linha no Registro (é ela que segura a «espera perdida»)');
});

test('CONVERSA ACABOU — a Sofia fala pelo usuário conector de outra conta (id ≠ 2, não é robô): conta como nossa, não como equipe, e a regra vale igual ao alerta (6ª revisão)', async () => {
  const CONECTOR = { sender: { type: 'user', id: 37 } };
  const mensagens = comHora(
    msg(0, 'vou ver qual dia posso'),
    msg(1, 'Sem problema! Me avisa que eu vejo os horários. Combinado?', CONECTOR),
    msg(0, 'Sim\nObrigada'),
    msg(1, FICO_NO_AGUARDO, CONECTOR),
    msg(0, 'Tá bem'),
  );
  // achado pela nota privada da integração
  const pelaNota = portas({ estado: 'ligado', mensagens: [{ message_type: 1, private: true, content: '🤖 Sofia respondeu', sender: { type: 'user', id: 37 }, created_at: 1_796_999_000 }, ...mensagens] });
  assert.equal(await rodarSofia(M, pelaNota.p, novaMemoriaDaIa()), 'encerrada', 'id achado pela nota nossa');
  assert.equal(pelaNota.sofias.length, 0);
  // achado pela memória (envio anterior da integração)
  const mem = novaMemoriaDaIa();
  mem.usuariosDaIntegracao.add(37);
  const pelaMemoria = portas({ estado: 'ligado', mensagens });
  assert.equal(await rodarSofia(M, pelaMemoria.p, mem), 'encerrada', 'id achado pela memória');
  // sem saber que 37 é a integração: é gente da equipe, a regra não vale e a Sofia lê (o recado da equipe pede resposta)
  const desconhecido = portas({ estado: 'ligado', mensagens });
  assert.notEqual(await rodarSofia(M, desconhecido.p, novaMemoriaDaIa()), 'encerrada', 'usuário desconhecido = equipe');
});

test('CONVERSA ACABOU — anexo no turno (foto, vídeo, documento ou figurinha com a legenda «Obrigada»): a regra não vale, a Sofia lê', async () => {
  for (const file_type of ['image', 'video', 'file', 'sticker']) {
    const anexo = msg(0, 'Obrigada', { attachments: [{ id: 1, file_type, data_url: 'https://exemplo.invalid/anexo' }] });
    const a = portas({ estado: 'ligado', mensagens: comHora(msg(0, 'Ok obrigada'), msg(1, FICO_NO_AGUARDO, BOT), anexo) });
    assert.notEqual(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'encerrada', file_type);
    assert.equal(a.sofias.length, 1, `a Sofia é chamada (${file_type})`);
  }
});

test('CONVERSA ACABOU — contra-casos: o turno de antes tinha conteúdo, a nossa fala tinha pergunta ou horário, o paciente trouxe conteúdo/cumprimento/«não»/«sim» → a Sofia responde como sempre', async () => {
  const casos: Array<[string, string, string]> = [
    // a regra do Kommo: a nossa fala respondia a um pedido, não a uma despedida
    ['Tá bom, vou ver com calma qual dia consigo', FICO_NO_AGUARDO, 'Tá bem'],
    ['quero marcar', 'Posso deixar reservado quinta às 10h pra você. Fico no aguardo 😊', 'Ok'],
    ['Obrigada', 'Fico no aguardo! Quer que eu já reserve sexta às 10h?', 'Tá bem'],
    ['Obrigada', 'Por nada! Tenho sexta às 10h livre também. Fico no aguardo', 'Ótimo'],
    ['Ok obrigada', FICO_NO_AGUARDO, 'Tá bem, e quanto fica no cartão?'],
    ['Ok obrigada', FICO_NO_AGUARDO, 'Bom dia'],
    ['Ok obrigada', FICO_NO_AGUARDO, 'Não'],
    ['Ok obrigada', FICO_NO_AGUARDO, 'Sim'],
  ];
  for (const [antes, nossa, dele] of casos) {
    const a = portas({ estado: 'ligado', mensagens: comHora(msg(0, antes), msg(1, nossa, BOT), msg(0, dele)) });
    assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'enviada', `${antes} → ${nossa} → ${dele}`);
    assert.equal(a.sofias.length, 1, `${antes} → ${nossa} → ${dele}`);
  }
});

test('CONVERSA ACABOU — a despedida foi há mais de 15 min: o «tá bem» é conversa nova e a Sofia responde', async () => {
  const ms = comHora(msg(0, 'Ok obrigada'), msg(1, FICO_NO_AGUARDO, BOT), msg(0, 'Tá bem'));
  ms[2]!.created_at = (ms[1]!.created_at as number) + 16 * 60;
  const a = portas({ estado: 'ligado', mensagens: ms });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'enviada');
});


// ── a conduta (chatwoot-sofia-conduta.ts): comprovante de pagamento vai para a equipe (conversa 3086, 16/12/2026) ──

test('COMPROVANTE (3086): a rodada trouxe a passagem obrigatória → o servidor a passa (o mesmo passarParaEquipe do alerta), conta uma vez, tira o «Sofia atendendo» e o recado SAI', async () => {
  const motivo = 'o paciente mandou comprovante de pagamento — a equipe (financeiro) confere no extrato; a Sofia nunca confirma pagamento';
  // depois de passada a conversa fica com a marca «esperando humano»: é dela, não da equipe assumindo — o recado sai
  const a = portas({ estado: 'ligado', lidaDepois: { etiquetas: ['esperando-humano'] }, sofia: { resposta: 'Recebi o comprovante, a equipe confere 🙏', passagemObrigatoria: { codigo: 'valor-pagamento', motivo } } });
  const eventos: Array<{ tipo: string; detalhe?: string | null }> = [];
  a.p.registrarEvento = async (e) => void eventos.push({ tipo: e.tipo, detalhe: e.detalhe });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'enviada');
  assert.deepEqual(a.equipe, [{ conversa: 12, motivo }]);
  assert.deepEqual(a.publicas.map((x) => x.texto), ['Recebi o comprovante, a equipe confere 🙏']);
  assert.deepEqual(eventos.filter((e) => e.tipo === 'equipe'), [{ tipo: 'equipe', detalhe: 'valor-pagamento' }]);
  assert.deepEqual(a.encerradas, [12]);
});

test('COMPROVANTE (3086): a passagem falhou → nota para a equipe pegar a conversa, e o recado ao paciente sai mesmo assim; o modelo que já passou não é passado duas vezes; no seco nada é passado', async () => {
  const falha = portas({ estado: 'ligado', sofia: { resposta: 'Recebi, a equipe confere 🙏', passagemObrigatoria: { codigo: 'valor-pagamento', motivo: 'comprovante' } } });
  falha.p.passarParaEquipe = async () => {
    throw new Error('chatwoot fora');
  };
  assert.equal(await rodarSofia(M, falha.p, novaMemoriaDaIa()), 'enviada');
  assert.ok(falha.notas.some((n) => /comprovante de pagamento e eu não consegui passar/.test(n.texto)));
  assert.equal(falha.publicas.length, 1);
  assert.deepEqual(falha.encerradas, [], 'sem passagem, a conversa segue com a Sofia atendendo');
  // o modelo chamou pausar_ia nesta rodada: o resultado já vem com passouParaEquipe e sem a passagem obrigatória
  const jaPassou = portas({ estado: 'ligado', lidaDepois: { etiquetas: ['esperando-humano'] }, sofia: { passouParaEquipe: true, motivoDaPassagem: 'valor-pagamento', resposta: 'Já chamei a equipe 🙏' } });
  assert.equal(await rodarSofia(M, jaPassou.p, novaMemoriaDaIa()), 'enviada');
  assert.deepEqual(jaPassou.equipe, [], 'quem passou foi a ferramenta do modelo (a passagem dela já está feita)');
  // seco: a rodada não traz a passagem (só anota a ação) e o servidor só deixa a nota do seco
  const seco = portas({ estado: 'seco', sofia: { resposta: 'Recebi 🙏', acoes: [{ tool: 'pausar_ia', args: { motivo: 'comprovante', automatico: true } }], passouParaEquipe: true } });
  assert.equal(await rodarSofia(M, seco.p, novaMemoriaDaIa()), 'nota');
  assert.deepEqual(seco.equipe, []);
});

test('COMPROVANTE + preço segurado na mesma rodada: a conversa é passada UMA vez só (uma nota de passagem, não duas)', async () => {
  const a = portas({ estado: 'ligado', sofia: { resposta: 'A consulta é R$ 100.', precoSegurado: { valores: [100], texto: 'A consulta é R$ 100.' }, passagemObrigatoria: { codigo: 'valor-pagamento', motivo: 'comprovante de pagamento' } } });
  await rodarSofia(M, a.p, novaMemoriaDaIa());
  assert.equal(a.equipe.length, 1, 'uma passagem');
  assert.equal(a.equipe[0]!.motivo, 'comprovante de pagamento');
});
