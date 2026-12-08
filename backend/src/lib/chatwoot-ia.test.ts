/**
 * IA no Chatwoot: só mensagem do paciente em caixa do mapa; áudio vira nota de transcrição; a Sofia roda 60 s depois da ÚLTIMA fala,
 * só se a equipe não respondeu, com teto por dia. SECO deixa nota (resposta + ações) e não escreve nada; LIGADO manda a mensagem
 * pública. Não responde paciente com cartão ativo no Kommo, conversa já passada à equipe nem sem telefone. Desligado não faz nada.
 */
import { textoDaEspera } from './crm-demora/marca.js';
import { test } from 'node:test';
import { _definirEquipeParaTeste, _esquecerEquipeParaTeste, montarListaDaEquipe } from './equipe-rh.js';
import { motivoDaDecisao } from './chatwoot-sofia-responde.js';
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
  const publicas: Array<{ conversa: number; texto: string }> = [];
  const agendados: Array<{ fn: () => void; ms: number; cancelado: boolean }> = [];
  const sofias: Array<{ falas: Fala[]; modo: string }> = [];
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
  return { p, notas, publicas, agendados, sofias, kommo, equipe, encerradas, comecadas };
}

const M = { conversa: 12, caixa: 2, slug: 'doutor-hernia-parauapebas', audios: [] as string[] };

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

// ── «não é paciente»: a resposta sai PRIMEIRO, a marca (etiqueta/etapa) DEPOIS ──────────────────────────────────────────────────────────────
const FRASE_DO_FORNECEDOR = 'Obrigada pelo contato! Vou passar para a gestão da clínica.';
function comMarcaFalsa(a: ReturnType<typeof portas>, o: { falha?: boolean; parcial?: boolean } = {}) {
  const ordem: string[] = [];
  const marcas: Array<{ conversa: number; tipo: string }> = [];
  const publicaOriginal = a.p.publica;
  a.p.publica = async (c: number, t: string) => {
    ordem.push('publica');
    return publicaOriginal(c, t);
  };
  a.p.marcarNaoPaciente = async (conversa, tipo) => {
    ordem.push('marca');
    marcas.push({ conversa, tipo });
    if (o.falha) throw new Error('chatwoot fora');
    return { desfecho: o.parcial ? 'parcial' : 'feito', etiquetas: true, etapa: !o.parcial, motivo: null, falhas: o.parcial ? ['etapa: 500'] : [] };
  };
  return { ordem, marcas };
}

test('NÃO-PACIENTE (fornecedor), LIGADO: manda a frase fixa e SÓ DEPOIS marca a conversa; o desfecho encerra a Sofia na conversa', async () => {
  const a = portas({ estado: 'ligado', sofia: { resposta: FRASE_DO_FORNECEDOR, naoPaciente: 'fornecedor' } });
  const f = comMarcaFalsa(a);
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'nao-paciente');
  assert.deepEqual(a.publicas.map((x) => x.texto), [FRASE_DO_FORNECEDOR]);
  assert.deepEqual(f.ordem, ['publica', 'marca'], 'marcar antes calaria a Sofia no meio e a frase seria descartada');
  assert.deepEqual(f.marcas, [{ conversa: 12, tipo: 'fornecedor' }]);
  assert.equal(a.notas.length, 0, 'marca completa: sem nota de aviso (a nota da marca é da própria marcação)');
  assert.deepEqual(a.encerradas, [12], 'a etiqueta «Sofia atendendo» sai');
});

test('NÃO-PACIENTE (equipe), LIGADO: NADA é enviado, só a marca', async () => {
  const a = portas({ estado: 'ligado', sofia: { resposta: '', semResposta: true, naoPaciente: 'equipe' } });
  const f = comMarcaFalsa(a);
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'nao-paciente');
  assert.deepEqual(a.publicas, []);
  assert.deepEqual(f.ordem, ['marca']);
  assert.equal(f.marcas[0]!.tipo, 'equipe');
});

test('NÃO-PACIENTE (candidato): a frase do modelo sai e a conversa é marcada', async () => {
  const a = portas({ estado: 'ligado', sofia: { resposta: 'Obrigada! O recrutamento é com a equipe da clínica.', naoPaciente: 'curriculo' } });
  const f = comMarcaFalsa(a);
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'nao-paciente');
  assert.deepEqual(a.publicas.map((x) => x.texto), ['Obrigada! O recrutamento é com a equipe da clínica.']);
  assert.deepEqual(f.marcas, [{ conversa: 12, tipo: 'curriculo' }]);
});

test('NÃO-PACIENTE: marcação que falha ou fica PARCIAL deixa nota para a equipe pôr à mão (a resposta já saiu)', async () => {
  for (const o of [{ falha: true }, { parcial: true }]) {
    const a = portas({ estado: 'ligado', sofia: { resposta: FRASE_DO_FORNECEDOR, naoPaciente: 'fornecedor' } });
    comMarcaFalsa(a, o);
    assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'nao-paciente');
    assert.equal(a.publicas.length, 1);
    assert.equal(a.notas.length, 1, JSON.stringify(o));
    assert.match(a.notas[0]!.texto, /marcação ficou incompleta/);
    assert.match(a.notas[0]!.texto, /nao-paciente/);
  }
});

test('NÃO-PACIENTE: se a frase não sair (Chatwoot recusou), a conversa é marcada do mesmo jeito', async () => {
  const a = portas({ estado: 'ligado', sofia: { resposta: FRASE_DO_FORNECEDOR, naoPaciente: 'fornecedor' } });
  const f = comMarcaFalsa(a);
  a.p.publica = async () => {
    throw new Error('Chatwoot 500');
  };
  const respondeuVisto: Array<boolean | undefined> = [];
  const marcar = a.p.marcarNaoPaciente!;
  a.p.marcarNaoPaciente = (c, t, l, u, respondeu) => (respondeuVisto.push(respondeu), marcar(c, t, l, u, respondeu));
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'nao-paciente');
  assert.equal(f.marcas.length, 1);
  assert.deepEqual(respondeuVisto, [false], 'a marcação sabe que a frase NÃO saiu (a nota não pode dizer que respondeu)');
});

function comMarcaRecusada(a: ReturnType<typeof portas>) {
  a.p.marcarNaoPaciente = async () => ({ desfecho: 'recusado', etiquetas: false, etapa: false, motivo: null, falhas: [], recusa: 'a conversa tem consulta marcada' });
}

test('NÃO-PACIENTE recusado (virou paciente) e NADA saiu: a rodada é «sem-texto», NUNCA «enviada»; o texto do modelo para não-paciente não vai a quem é paciente', async () => {
  // equipe: o modelo não escreve nada; a recusa na hora de gravar não pode virar «enviada»
  const a = portas({ estado: 'ligado', sofia: { resposta: '', semResposta: true, naoPaciente: 'equipe' } });
  comMarcaRecusada(a);
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'sem-texto');
  assert.deepEqual(a.publicas, []);
  assert.match(a.notas[0]!.texto, /marcação foi RECUSADA/);
  assert.deepEqual(a.encerradas, [12], 'ninguém respondeu: a etiqueta «Sofia atendendo» sai e a equipe vê');
  // fornecedor ou candidato que virou paciente ANTES de a frase sair: a frase não vai, a marcação nem é tentada, e o desfecho diz a verdade
  for (const tipo of ['fornecedor', 'curriculo'] as const) {
    const b = portas({ estado: 'ligado', sofia: { resposta: tipo === 'fornecedor' ? FRASE_DO_FORNECEDOR : 'Obrigada pelo interesse! O recrutamento é com a equipe.', naoPaciente: tipo } });
    const fb = comMarcaFalsa(b);
    b.p.recusaDeNaoPaciente = async () => 'a conversa tem consulta marcada';
    assert.equal(await rodarSofia(M, b.p, novaMemoriaDaIa()), 'sem-texto', tipo);
    assert.deepEqual(b.publicas, [], `${tipo}: nada vai ao paciente`);
    assert.deepEqual(fb.marcas, [], `${tipo}: nada é marcado`);
    assert.match(b.notas[0]!.texto, /marcação foi RECUSADA/);
  }
  // corrida: a conferência de antes passou, a da gravação recusou — a frase já tinha saído, e a nota diz isso
  const d = portas({ estado: 'ligado', sofia: { resposta: FRASE_DO_FORNECEDOR, naoPaciente: 'fornecedor' } });
  comMarcaRecusada(d);
  assert.equal(await rodarSofia(M, d.p, novaMemoriaDaIa()), 'enviada');
  assert.equal(d.publicas.length, 1);
  assert.match(d.notas[0]!.texto, /A resposta já tinha saído/);
});

test('telefone de colaborador do RH: a Sofia fica calada com motivo PRÓPRIO («equipe-rh») e deixa UMA nota (não «paciente da franquia»)', async () => {
  const antes = process.env.NAO_PACIENTE_TIPOS_SLUGS;
  process.env.NAO_PACIENTE_TIPOS_SLUGS = 'doutor-hernia-parauapebas';
  _definirEquipeParaTeste(montarListaDaEquipe([{ telefone: '(94) 99999-0000', status: 'ativo', slug: 'doutor-hernia-parauapebas', unidade: 'Parauapebas' }]));
  try {
    const a = portas({ estado: 'ligado' });
    const mem = novaMemoriaDaIa();
    const ev: Array<{ nome?: string | null; detalhe?: string | null }> = [];
    a.p.registrarEvento = async (e) => {
      ev.push(e);
    };
    assert.equal(await rodarSofia(M, a.p, mem), 'calada');
    assert.deepEqual(ev.map((e) => [e.nome, e.detalhe]), [['calada', 'equipe-rh']]);
    assert.equal(await rodarSofia(M, a.p, mem), 'calada');
    assert.equal(a.sofias.length, 0);
    assert.equal(a.notas.length, 1, 'uma nota só, não uma por mensagem');
    assert.match(a.notas[0]!.texto, /colaborador da casa/);
    assert.equal(motivoDaDecisao({ nome: 'calada', detalhe: 'equipe-rh' }), 'equipe-rh');
  } finally {
    _esquecerEquipeParaTeste();
    if (antes === undefined) delete process.env.NAO_PACIENTE_TIPOS_SLUGS;
    else process.env.NAO_PACIENTE_TIPOS_SLUGS = antes;
  }
});

test('NÃO-PACIENTE no SECO: não envia, não marca, nada escrito além da nota privada', async () => {
  const a = portas({ estado: 'seco', sofia: { resposta: FRASE_DO_FORNECEDOR, naoPaciente: 'fornecedor' } });
  const f = comMarcaFalsa(a);
  await rodarSofia(M, a.p, novaMemoriaDaIa());
  assert.deepEqual(a.publicas, []);
  assert.deepEqual(f.marcas, [], 'o seco nunca marca');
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
  await assert.rejects(() => rodarSofia(M, c.p, novaMemoriaDaIa()), /Chatwoot 500/);
  assert.match(c.notas[0]!.texto, /o Chatwoot recusou a mensagem/);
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
  const a = portas({ estado: 'ligado', sofia: { passouParaEquipe: true }, lidaDepois: { etiquetas: ['esperando-humano'] } });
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
  assert.deepEqual({ ...avisos[0]!, unidade: undefined }, { slug: 'doutor-hernia-parauapebas', unidade: undefined, conversa: 12, paciente: avisos[0]!.paciente, data: '2026-11-17', hora: '09:00' });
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
  const r = await registrarAvisoEmSeco({ slug: 'doutor-hernia-parauapebas', conversa: 12, data: '2026-11-17', hora: '09:00' }, 'Maria marcou para terça às 9h', async (d) => void linhas.push(d));
  assert.equal(linhas.length, 1);
  assert.equal(r?.modo, 'seco');
  assert.equal(r?.regra, 'aviso-agendamento');
  assert.equal(r?.chave, '2026-11-17T09:00');
  assert.ok(String(r?.texto).startsWith('🧪 [SECO]'));
  assert.equal(await registrarAvisoEmSeco({ slug: 'unidade-sem-caixa', conversa: 1, data: '2026-11-17', hora: '09:00' }, 'x', async (d) => void linhas.push(d)), null);
  assert.equal(linhas.length, 1);
  // já registrado (P2002): não explode e a linha existe
  assert.ok(await registrarAvisoEmSeco({ slug: 'doutor-hernia-parauapebas', conversa: 12, data: '2026-11-17', hora: '09:00' }, 'x', async () => { throw Object.assign(new Error('dup'), { code: 'P2002' }); }));
  // a gravação FALHOU de verdade: não devolve a linha como se tivesse gravado
  assert.equal(await registrarAvisoEmSeco({ slug: 'doutor-hernia-parauapebas', conversa: 12, data: '2026-11-18', hora: '09:00' }, 'x', async () => { throw new Error('banco fora'); }), null);
});
