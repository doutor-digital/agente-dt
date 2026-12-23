/**
 * «O Atende enxerga o paciente», na RODADA: o que a Sofia recebe com a chave ligada, e a prova de que desligada nada muda (nem o que vai ao modelo, nem o que ela responde; o registro só anota as 3 fontes novas como desligada),
 * e de que a marca da equipe não sai na resposta ao paciente. Dados todos inventados.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import type { ConversaLida } from './chatwoot-porta.js';
import { novaMemoriaDaIa, rodarSofia, type Fala, type PortasDaIa } from './chatwoot-ia.js';
import { rodarSofiaDoChatwoot, type PortaDoChatwoot, type ResultadoDaSofia } from './chatwoot-sofia.js';
import { avisoDaFranquiaNaoConferida, enxergarOPaciente, enxergarOPacienteNoChatwoot, FONTES_DO_ENXERGA, type ResultadoDoEnxerga } from './chatwoot-enxerga-paciente.js';
import type { ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { juntarFalas } from './chatwoot-ia.js';
import { ColetorDoContexto, type BancoDoRegistro } from './registro-do-contexto.js';
import { ROTULO_EQUIPE } from './chatwoot-rotulos-da-equipe.js';
import { candidatasDoRegistro } from './chatwoot-sofia-retomada.js';
import { aplicarConfigs, SEMENTE_PARAUAPEBAS } from './chatwoot-unidades.js';

const SLUG = 'doutor-hernia-parauapebas';
const M = { conversa: 12, caixa: 2, slug: SLUG, audios: [] as string[] };
const lida = (): ConversaLida => ({ id: 12, nome: 'Paciente Inventado', telefone: '+5500912345678', attrs: {}, etiquetas: [], grupo: false, interno: false });
const resposta = (): ResultadoDaSofia => ({ resposta: 'Resposta inventada.', acoes: [], pix: null, cartao: null, passouParaEquipe: false });
const EQUIPE = { sender: { type: 'user', id: 5 } };
const SOFIA = { sender: { type: 'agent_bot', id: 9 } };

const conversaComEquipe = () => [
  { id: 1, message_type: 0, private: false, content: 'oi, quero marcar' },
  { id: 2, message_type: 1, private: false, content: 'Oi! Sou a Sofia.', ...SOFIA },
  { id: 3, message_type: 1, private: false, content: 'Aqui é da recepção, já vou te ajudar com a dúvida.', ...EQUIPE },
  { id: 4, message_type: 0, private: false, content: 'ok, obrigado' },
];

function bancoFalso() {
  const linhas: Array<Record<string, any>> = [];
  const banco: BancoDoRegistro = { contextoRegistro: { create: async ({ data }) => void linhas.push(data) } };
  return { banco, linhas };
}
const fonteDe = (linha: Record<string, any>, nome: string) => (linha.fontes as any[]).find((f) => f.fonte === nome);

function portas(o: { mensagens?: any[]; contexto?: string | null; contextoFn?: () => Promise<string | null>; enxergar?: PortasDaIa['enxergarPaciente'] | 'sem-porta'; coletor?: ColetorDoContexto; modo?: 'seco' | 'ligado'; resultado?: ResultadoDaSofia; eventos?: Array<Record<string, any>> } = {}) {
  const pedidos: Array<Record<string, any>> = [];
  const notas: string[] = [];
  const publicadas: string[] = [];
  const falasRecebidas: Fala[][] = [];
  const p: PortasDaIa = {
    estado: () => o.modo ?? 'seco',
    unidade: async () => ({ id: 'u-rodada', slug: SLUG }) as Unit,
    mensagens: async () => o.mensagens ?? conversaComEquipe(),
    nota: async (_c, t) => void notas.push(t),
    publica: async (_c, t) => { publicadas.push(t); return { usuario: 3 }; },
    agendaReal: async () => [],
    passarParaEquipe: async () => undefined,
    transcrever: async () => 'x',
    conversa: async () => lida(),
    cartaoNoKommo: async () => null,
    sofia: async (_u, falas, pedido) => {
      falasRecebidas.push(falas);
      pedidos.push(pedido as Record<string, any>);
      return o.resultado ?? resposta();
    },
    agendar: (fn, ms) => ({ fn, ms }),
    cancelar: () => undefined,
    hoje: () => '2026-12-10',
    ...(o.contexto !== undefined || o.contextoFn ? { estadoDoContexto: () => 'ligado' as const, contextoDoPaciente: o.contextoFn ?? (async () => o.contexto ?? null) } : {}),
    ...(o.coletor ? { coletorDoContexto: () => o.coletor! } : {}),
    ...(o.eventos ? { registrarEvento: async (e: any) => void o.eventos!.push(e) } : {}),
    ...(o.enxergar && o.enxergar !== 'sem-porta' ? { enxergarPaciente: o.enxergar } : {}),
  };
  return { p, pedidos, falasRecebidas, notas, publicadas };
}

const resultadoDeMentira = (o: Partial<ResultadoDoEnxerga> = {}): ResultadoDoEnxerga => ({
  falasDoModelo: [{ role: 'user', content: 'fala longa do modelo' }],
  bloco: '# BLOCO DE MENTIRA',
  fontes: [{ nome: 'franquia_pelo_telefone', dados: { situacao: 'usada', quantidade: 1 } }],
  medida: { lidas: 4, paginasAntigas: 0, juntas: 3, enviadas: 3, caracteres: 10, rotuladas: 1, franquia: 'achou', ms: 1 },
  ...o,
});

// ── desligada: nada muda ─────────────────────────────────────────────────────────────────────────

test('CHAVE DESLIGADA: o que a Sofia recebe (falas e pedido) é idêntico ao da base, byte a byte, com a porta ausente ou com a porta devolvendo null', async () => {
  const semPorta = portas({ enxergar: 'sem-porta' });
  await rodarSofia(M, semPorta.p, novaMemoriaDaIa());
  const comPortaNula = portas({ enxergar: async () => null });
  await rodarSofia(M, comPortaNula.p, novaMemoriaDaIa());
  assert.equal(JSON.stringify(comPortaNula.falasRecebidas), JSON.stringify(semPorta.falasRecebidas), 'as falas');
  assert.equal(JSON.stringify(comPortaNula.pedidos), JSON.stringify(semPorta.pedidos), 'o pedido inteiro');
  assert.ok(!('falasDoModelo' in comPortaNula.pedidos[0]!), 'nenhum campo novo no pedido');
  assert.ok(comPortaNula.falasRecebidas[0]!.every((f) => !f.content.includes('[')), 'nenhuma marca nas falas das travas');
});

test('a porta desligada nem é chamada além do ponto único: a rodada pergunta UMA vez e segue', async () => {
  let chamadas = 0;
  const { p } = portas({ enxergar: async () => { chamadas++; return null; } });
  await rodarSofia(M, p, novaMemoriaDaIa());
  assert.equal(chamadas, 1);
});

// ── ligada: o que entra ─────────────────────────────────────────────────────────────────────────

test('LIGADA: o bloco soma-se ao do contexto do paciente (o dele primeiro), as falas do modelo vão no pedido e as falas das travas ficam como na base', async () => {
  const base = portas({ contexto: 'BLOCO DO CONTEXTO', enxergar: 'sem-porta' });
  await rodarSofia(M, base.p, novaMemoriaDaIa());
  const r = resultadoDeMentira();
  const ligada = portas({ contexto: 'BLOCO DO CONTEXTO', enxergar: async () => r });
  await rodarSofia(M, ligada.p, novaMemoriaDaIa());
  assert.equal(ligada.pedidos[0]!.contexto, 'BLOCO DO CONTEXTO\n\n# BLOCO DE MENTIRA');
  assert.deepEqual(ligada.pedidos[0]!.falasDoModelo, r.falasDoModelo);
  assert.deepEqual(ligada.falasRecebidas[0], base.falasRecebidas[0], 'as falas que as travas leem não mudam');
  // sem contexto do paciente: o bloco do «enxerga» vai sozinho
  const sozinho = portas({ enxergar: async () => r });
  await rodarSofia(M, sozinho.p, novaMemoriaDaIa());
  assert.equal(sozinho.pedidos[0]!.contexto, '# BLOCO DE MENTIRA');
  // bloco nulo e sem falas novas: o pedido fica como o da base
  const nada = portas({ contexto: 'BLOCO DO CONTEXTO', enxergar: async () => resultadoDeMentira({ bloco: null, falasDoModelo: null }) });
  await rodarSofia(M, nada.p, novaMemoriaDaIa());
  assert.equal(JSON.stringify(nada.pedidos), JSON.stringify(base.pedidos));
});

test('porta que LANÇA: a rodada segue como na base (a Sofia responde), sem o bloco', async () => {
  const base = portas({ enxergar: 'sem-porta' });
  await rodarSofia(M, base.p, novaMemoriaDaIa());
  const lanca = portas({ enxergar: async () => { throw new Error('Chatwoot caiu'); } });
  const d = await rodarSofia(M, lanca.p, novaMemoriaDaIa());
  assert.equal(d, 'nota');
  assert.equal(JSON.stringify(lanca.pedidos), JSON.stringify(base.pedidos));
});

// ── o registro ──────────────────────────────────────────────────────────────────────────────────

const unidadeDoColetor = { unitId: 'u-rodada', slug: SLUG, canal: 'chatwoot' as const, chatwoot: { conta: null, caixa: 2, conversa: 12 } };
const gravou = () => new Promise((ok) => setImmediate(ok));

test('registro, chave LIGADA: as três fontes novas entram e as duas da base mostram o que o modelo recebeu (a primeira anotação vale)', async () => {
  const { banco, linhas } = bancoFalso();
  const coletor = new ColetorDoContexto(unidadeDoColetor, { banco });
  const mensagens = Array.from({ length: 61 }, (_, i) => ({ id: i + 1, message_type: i % 2 === 0 ? 0 : 1, private: false, content: `fala ${i}`, ...(i % 2 === 0 ? {} : SOFIA) }));
  const juntar = (await import('./chatwoot-ia.js')).juntarFalas;
  const { p } = portas({
    mensagens: mensagens.slice(-20),
    coletor,
    enxergar: (a) => enxergarOPaciente({ juntarFalas: juntar, paginaAntes: async (antes) => mensagens.filter((m) => m.id < antes).slice(-20), franquia: async () => ({ tipo: 'sem_cadastro', idadeS: 0 }) }, { unit: a.unit, conversa: a.conversa, telefone: a.lida.telefone, mensagens: a.mensagens }),
  });
  await rodarSofia(M, p, novaMemoriaDaIa());
  await gravou();
  const linha = linhas[0]!;
  for (const n of FONTES_DO_ENXERGA) assert.ok(fonteDe(linha, n), `fonte ${n} presente`);
  assert.equal(fonteDe(linha, 'chatwoot_historico_paginas').situacao, 'usada');
  assert.equal(fonteDe(linha, 'franquia_pelo_telefone').situacao, 'vazia');
  assert.equal(fonteDe(linha, 'franquia_pelo_telefone').detalhe, 'sem_cadastro');
  const lidas = fonteDe(linha, 'chatwoot_mensagens_lidas');
  assert.equal(lidas.quantidade, 61, 'mensagens lidas = as 3 páginas, e não só a primeira (a base diria 20)');
  const falas = fonteDe(linha, 'chatwoot_falas');
  assert.equal(falas.total_disponivel, 61);
  assert.ok(falas.quantidade > 24, `o modelo recebeu ${falas.quantidade} falas (a base diria no máximo 24)`);
  assert.equal(falas.situacao, 'cortada', '61 falas passam do orçamento de 60');
  assert.equal(falas.detalhe, 'orcamento_do_historico');
});

test('registro, chave DESLIGADA com o coletor ligado: as três fontes entram como «desligada» e as da base ficam como sempre', async () => {
  const { banco, linhas } = bancoFalso();
  const coletor = new ColetorDoContexto(unidadeDoColetor, { banco });
  const { p } = portas({ coletor, enxergar: async () => null });
  await rodarSofia(M, p, novaMemoriaDaIa());
  await gravou();
  for (const n of FONTES_DO_ENXERGA) assert.equal(fonteDe(linhas[0]!, n).situacao, 'desligada', n);
  assert.equal(fonteDe(linhas[0]!, 'chatwoot_falas').situacao, 'usada');
  assert.equal(fonteDe(linhas[0]!, 'chatwoot_falas').detalhe, null);
});

test('registro sem a porta (a base): nenhuma fonte nova aparece na linha', async () => {
  const { banco, linhas } = bancoFalso();
  const coletor = new ColetorDoContexto(unidadeDoColetor, { banco });
  const { p } = portas({ coletor, enxergar: 'sem-porta' });
  await rodarSofia(M, p, novaMemoriaDaIa());
  await gravou();
  for (const n of FONTES_DO_ENXERGA) assert.equal(fonteDe(linhas[0]!, n), undefined, n);
});

test('registro: a porta que LANÇA com a chave ligada anota «falhou» nas três fontes (não «desligada»), e a rodada segue', async () => {
  const { banco, linhas } = bancoFalso();
  const coletor = new ColetorDoContexto(unidadeDoColetor, { banco });
  const { p } = portas({ coletor, enxergar: async () => { throw new Error('boom'); } });
  assert.equal(await rodarSofia(M, p, novaMemoriaDaIa()), 'nota');
  await gravou();
  for (const n of FONTES_DO_ENXERGA) assert.equal(fonteDe(linhas[0]!, n).situacao, 'falhou', n);
});

test('defeito inesperado DENTRO da chave ligada: a falha não vira silêncio — a Sofia recebe o aviso de agenda não conferida (e nenhuma lista nova)', async () => {
  const antes = process.env.CHATWOOT_ENXERGA_PACIENTE_SLUGS;
  process.env.CHATWOOT_ENXERGA_PACIENTE_SLUGS = '*';
  // a chave só vale na caixa que a CITA na lista (decisão do dono, 11/12/2026): uma caixa inventada com lista, como o 0153
  aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas: [...SEMENTE_PARAUAPEBAS.caixas, { id: 10, tipo: 'cloud', kapsoPhoneNumberId: '5550001112223334', wabaId: '7770001112223334', automacoes: ['chatwoot-ia', 'chatwoot-enxerga-paciente'] }] }]);
  try {
    const ctx = { conta: { url: 'https://exemplo.invalid', conta: 1, token: 't' }, fetch: async () => { throw new Error('sem rede'); } } as unknown as ContextoChatwoot;
    // o defeito: ler o telefone lança (nada disso acontece de verdade; é a prova de que o que sobrar dentro da chave ligada cai no aviso, e não no silêncio)
    const entrada = { unit: { id: 'u-def', slug: SLUG } as unknown as Unit, slug: SLUG, caixa: 10, conversa: 12, mensagens: [] as any[], get telefone(): string | null { throw new Error('defeito inesperado'); } };
    const r = await enxergarOPacienteNoChatwoot(ctx, entrada, juntarFalas);
    assert.ok(r, 'a porta respondeu mesmo com o defeito');
    assert.equal(r!.bloco, avisoDaFranquiaNaoConferida(SLUG)); // SLUG é de uma unidade da regra do «não prometer retorno»: o aviso é o da regra
    assert.equal(r!.falasDoModelo, null);
    assert.equal(r!.fontes[0]!.dados.situacao, 'falhou');
  } finally {
    aplicarConfigs([SEMENTE_PARAUAPEBAS]);
    if (antes === undefined) delete process.env.CHATWOOT_ENXERGA_PACIENTE_SLUGS;
    else process.env.CHATWOOT_ENXERGA_PACIENTE_SLUGS = antes;
  }
});

// ── a marca da equipe não sai na resposta ao paciente ───────────────────────────────────────────

const chat: PortaDoChatwoot = {
  conversa: async () => null,
  gravarAtributos: async () => undefined,
  adicionarEtiquetas: async () => undefined,
  nota: async () => undefined,
  publica: async () => ({ usuario: null }),
  valoresDoAtributo: async () => [],
  etiquetasDaConta: async () => [],
};
const unidade = { id: 'u-parau', slug: SLUG, name: 'Doutor Hérnia Exemplo', category: 'saude', spineEnabled: true, spineToken: 'tok', systemPrompt: '' } as unknown as Unit;

function modeloQueEscreve(texto: string) {
  const recebidos: Array<Array<{ role: string; content: string }>> = [];
  const rodarTeste = async (_u: Unit, falas: Array<{ role: string; content: string }>) => {
    recebidos.push(falas);
    return { ok: true as const, reply: texto, actions: [], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } };
  };
  return { rodarTeste: rodarTeste as never, recebidos };
}

test('a resposta ao paciente NUNCA leva a marca da equipe: o modelo que a copia tem ela tirada (com as falas do «enxerga»), em qualquer ponto do texto', async () => {
  const falas: Fala[] = [{ role: 'user', content: 'ok, obrigado' }];
  const falasDoModelo: Fala[] = [{ role: 'user', content: 'oi' }, { role: 'assistant', content: `${ROTULO_EQUIPE} Já vou te ajudar com a dúvida.` }, { role: 'user', content: 'ok, obrigado' }];
  for (const texto of [`${ROTULO_EQUIPE} Combinado, fico à disposição!`, `Combinado!\n[Equipe da clínica]: fico à disposição.`, 'Combinado, [Mensagem automática] fico à disposição!']) {
    const m = modeloQueEscreve(texto);
    const r = await rodarSofiaDoChatwoot({ caixa: 2, unit: unidade, falas, falasDoModelo, conversa: 12, modo: 'seco', lida: lida(), chat }, { rodarTeste: m.rodarTeste });
    assert.ok(r, 'a Sofia respondeu');
    assert.doesNotMatch(r!.resposta, /\[(Equipe da cl[ií]nica|Mensagem autom[aá]tica)\]/i, `saiu marca: ${r!.resposta}`);
    assert.match(r!.resposta, /Combinado/);
    assert.equal(m.recebidos[0], falasDoModelo, 'o modelo leu as falas COM marca');
  }
});

test('chave DESLIGADA (sem falasDoModelo): o modelo recebe a MESMA lista de falas (a mesma referência) e o texto dele passa pelo caminho de sempre, sem nada tirado', async () => {
  const falas: Fala[] = [{ role: 'user', content: 'ok, obrigado' }];
  const m = modeloQueEscreve('Combinado [Equipe da clínica] fico à disposição.');
  const r = await rodarSofiaDoChatwoot({ caixa: 2, unit: unidade, falas, conversa: 12, modo: 'seco', lida: lida(), chat }, { rodarTeste: m.rodarTeste });
  assert.equal(m.recebidos[0], falas, 'a mesma lista, não uma cópia');
  // sem a chave nenhuma marca existe no que o modelo leu, então nada é tirado: um texto com colchetes segue para o guardrail de sempre (que o troca pela frase de reserva,
  // a mesma de qualquer outra lacuna «[…]»), idêntico ao que a base faz
  const igual = modeloQueEscreve('Combinado [chave do pix] fico à disposição.');
  const base = await rodarSofiaDoChatwoot({ caixa: 2, unit: unidade, falas, conversa: 12, modo: 'seco', lida: lida(), chat }, { rodarTeste: igual.rodarTeste });
  assert.equal(r!.resposta, base!.resposta);
  assert.doesNotMatch(r!.resposta, /Combinado/);
});

test('com a chave ligada, a marca que o modelo copiou sai ANTES do guardrail: a resposta fica inteira, e não trocada pela frase de reserva das lacunas «[…]»', async () => {
  const falas: Fala[] = [{ role: 'user', content: 'ok, obrigado' }];
  const falasDoModelo: Fala[] = [{ role: 'user', content: 'ok, obrigado' }];
  const m = modeloQueEscreve('Combinado [Equipe da clínica] fico à disposição.');
  const r = await rodarSofiaDoChatwoot({ caixa: 2, unit: unidade, falas, falasDoModelo, conversa: 12, modo: 'seco', lida: lida(), chat }, { rodarTeste: m.rodarTeste });
  assert.equal(r!.resposta, 'Combinado fico à disposição.');
});

// ── resposta que sobra SÓ com a marca: falha com nota, nunca silêncio ─────────────────────────────

test('a resposta do modelo que era SÓ a marca (ou a marca com enfeite) vira vazia e «soMarca»; resposta normal não', async () => {
  const falas: Fala[] = [{ role: 'user', content: 'ok, obrigado' }];
  const falasDoModelo: Fala[] = [{ role: 'user', content: 'ok, obrigado' }];
  for (const texto of [`${ROTULO_EQUIPE}`, `**${ROTULO_EQUIPE}**`, `${ROTULO_EQUIPE}: `]) {
    const m = modeloQueEscreve(texto);
    const r = await rodarSofiaDoChatwoot({ caixa: 2, unit: unidade, falas, falasDoModelo, conversa: 12, modo: 'seco', lida: lida(), chat }, { rodarTeste: m.rodarTeste });
    assert.equal(r!.resposta, '', `«${texto}» não deixa nem «****» nem a frase de reserva`);
    assert.equal(r!.soMarca, true);
  }
  const normal = modeloQueEscreve(`${ROTULO_EQUIPE} Combinado!`);
  const r = await rodarSofiaDoChatwoot({ caixa: 2, unit: unidade, falas, falasDoModelo, conversa: 12, modo: 'seco', lida: lida(), chat }, { rodarTeste: normal.rodarTeste });
  assert.equal(r!.resposta, 'Combinado!');
  assert.equal(r!.soMarca, undefined);
  // sem a chave (sem falasDoModelo) o modelo não vê marca: nada é tirado e nada vira «soMarca»
  const base = modeloQueEscreve('Combinado!');
  const b = await rodarSofiaDoChatwoot({ caixa: 2, unit: unidade, falas, conversa: 12, modo: 'seco', lida: lida(), chat }, { rodarTeste: base.rodarTeste });
  assert.equal(b!.soMarca, undefined);
});

test('rodada LIGADA com a resposta só-marca: nada sai ao paciente, a equipe recebe a nota na hora e o desfecho é «falhou» (nunca silêncio)', async () => {
  const { p, notas, publicadas } = portas({ modo: 'ligado', resultado: { ...resposta(), resposta: '', soMarca: true } });
  const d = await rodarSofia(M, p, novaMemoriaDaIa());
  assert.equal(d, 'falhou');
  assert.equal(publicadas.length, 0, 'nenhuma mensagem ao paciente');
  assert.equal(notas.length, 1, 'uma nota à equipe');
  assert.match(notas[0]!, /sem resposta|responda por aqui/i);
  assert.doesNotMatch(notas[0]!, /\[Equipe da cl/i);
});

// ── as duas leituras andam JUNTAS ───────────────────────────────────────────────────────────────

test('o «enxerga» e o contexto do paciente rodam JUNTOS: cada um começa antes de o outro terminar (a espera é a maior, não a soma)', async () => {
  let enxergaComecou!: () => void;
  let contextoComecou!: () => void;
  const eC = new Promise<void>((r) => (enxergaComecou = r));
  const cC = new Promise<void>((r) => (contextoComecou = r));
  const tempo = <T,>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms));
  let enxergaViuOContexto = false;
  let contextoViuOEnxerga = false;
  const { p, pedidos } = portas({
    contextoFn: async () => {
      contextoComecou();
      contextoViuOEnxerga = await Promise.race([eC.then(() => true), tempo(1500, false)]);
      return 'BLOCO DO CONTEXTO';
    },
    enxergar: async () => {
      enxergaComecou();
      enxergaViuOContexto = await Promise.race([cC.then(() => true), tempo(1500, false)]);
      return resultadoDeMentira();
    },
  });
  await rodarSofia(M, p, novaMemoriaDaIa());
  assert.equal(enxergaViuOContexto, true, 'o «enxerga» viu o contexto começar enquanto ele ainda lia');
  assert.equal(contextoViuOEnxerga, true, 'o contexto viu o «enxerga» começar enquanto ele ainda lia');
  assert.equal(pedidos[0]!.contexto, 'BLOCO DO CONTEXTO\n\n# BLOCO DE MENTIRA', 'a ordem do preâmbulo segue a mesma: o contexto primeiro');
});

test('registro: a leitura da 1ª página (msDaLeitura) entra no «ms» das mensagens lidas, e o registro anota o «enxerga» ANTES da base mesmo com as leituras juntas', async () => {
  const { banco, linhas } = bancoFalso();
  const coletor = new ColetorDoContexto(unidadeDoColetor, { banco });
  const { p } = portas({ coletor, contexto: 'BLOCO DO CONTEXTO', enxergar: async () => resultadoDeMentira({ fontes: [{ nome: 'chatwoot_falas', dados: { situacao: 'usada', quantidade: 3, total: 3 } }, { nome: 'franquia_pelo_telefone', dados: { situacao: 'usada', quantidade: 1 } }] }) });
  await rodarSofia(M, p, novaMemoriaDaIa());
  await gravou();
  assert.equal(fonteDe(linhas[0]!, 'chatwoot_falas').quantidade, 3, 'a primeira anotação (a do «enxerga») vale');
  assert.equal(fonteDe(linhas[0]!, 'contexto_do_paciente').situacao, 'usada');
});

test('resposta só-marca DEPOIS de a Sofia gravar algo: o registro leva «gravou» e a retomada NÃO a repete (0 candidatas); sem gravar, a retomada pode tentar de novo', async () => {
  const agora = Date.now();
  const candidatas = (eventos: Array<Record<string, any>>) => {
    const ev = eventos.find((e) => e.tipo === 'decisao')!;
    assert.ok(ev, 'a decisão foi registrada');
    return { ev, n: candidatasDoRegistro([{ unitSlug: ev.slug, conversa: ev.conversa, tipo: ev.tipo, nome: ev.nome, detalhe: ev.detalhe, criadoEm: new Date(agora - 15 * 60_000) }], agora).length };
  };
  // gravou (cancelou uma consulta) e respondeu só a marca
  const gravou1: Array<Record<string, any>> = [];
  const a = portas({ modo: 'ligado', eventos: gravou1, resultado: { ...resposta(), resposta: '', soMarca: true, acoes: [{ tool: 'cancelar_consulta', args: {} }] } });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'falhou');
  const ra = candidatas(gravou1);
  assert.equal(ra.ev.detalhe, 'gravou');
  assert.equal(ra.n, 0, 'a retomada não repete a rodada que já gravou (cancelamento, cadastro ou Pix em dobro)');
  assert.equal(a.publicadas.length, 0);
  assert.equal(a.notas.length, 1, 'e a equipe é avisada');
  assert.match(a.notas[0]!, /Confira com ele o que foi feito/);
  // a mesma rodada com a resposta vazia (a base): o mesmo
  const base: Array<Record<string, any>> = [];
  const b = portas({ modo: 'ligado', eventos: base, resultado: { ...resposta(), resposta: '', acoes: [{ tool: 'cancelar_consulta', args: {} }] } });
  await rodarSofia(M, b.p, novaMemoriaDaIa());
  assert.equal(candidatas(base).n, 0);
  // só-marca SEM ter gravado nada: o detalhe é o da marca, e a retomada pode tentar de novo (nada foi gravado)
  const sem: Array<Record<string, any>> = [];
  const c = portas({ modo: 'ligado', eventos: sem, resultado: { ...resposta(), resposta: '', soMarca: true } });
  await rodarSofia(M, c.p, novaMemoriaDaIa());
  const rc = candidatas(sem);
  assert.equal(rc.ev.detalhe, 'resposta só com marca interna');
  assert.equal(rc.n, 1);
});
