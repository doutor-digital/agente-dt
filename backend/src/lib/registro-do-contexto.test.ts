/**
 * Registro da montagem de contexto (Context Engine, 1ª entrega). Tudo com dados INVENTADOS: nenhum telefone, nome ou id real.
 *
 * O que se prova aqui:
 *  - a chave `registro-do-contexto` nasce desligada e, desligada, o turno é o MESMO (nada gravado, mesma saída, mesmos pedidos à Sofia);
 *  - Kommo com 70 mensagens no histórico: total 70, enviadas N, cortada;
 *  - leitura que lança: a fonte vira `falhou`, o mesmo erro sobe e o turno segue;
 *  - Atende: teto de falas atingido vira `cortada`; contexto do paciente desligado vira `desligada`; memória, consulta e etapa são `inexistente_no_canal`;
 *  - banco que falha na gravação NÃO derruba o turno;
 *  - o registro não carrega texto de mensagem, nome nem telefone (teste estrutural, no código e no schema do banco).
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage, HumanMessage } from '@langchain/core/messages';
import type { Unit } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { podarHistorico } from '../agent/history-window.js';
import { _semearParaTeste } from './automacoes-estado.js';
import { AUTOMACOES, automacaoPorId, verificarCatalogo } from './automacoes.js';
import { aplicarConfigs, AUTOMACOES_POR_CAIXA, SEMENTE_PARAUAPEBAS, type ConfigChatwootUnidade } from './chatwoot-unidades.js';
import type { ConversaLida } from './chatwoot-porta.js';
import type { ResultadoDaSofia } from './chatwoot-sofia.js';
import { novaMemoriaDaIa, rodarSofia, type Fala, type PortasDaIa } from './chatwoot-ia.js';
import {
  ColetorDoContexto,
  criarColetorDoKommo,
  DETALHES,
  FONTES,
  ID_REGISTRO_DO_CONTEXTO,
  medirFonte,
  registroDoContextoLigado,
  SITUACOES,
  type BancoDoRegistro,
  type EntradaDoColetor,
} from './registro-do-contexto.js';

const SLUG = SEMENTE_PARAUAPEBAS.slug;
const UNIDADE: EntradaDoColetor = { unitId: 'unidade-a', slug: SLUG, canal: 'kommo', threadId: `unit-${SLUG}-lead-111`, traceId: 'trace-1' };

afterEach(() => {
  _semearParaTeste([]);
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
});

const ligar = (slug = SLUG) => _semearParaTeste([{ slug, automacao: ID_REGISTRO_DO_CONTEXTO, estado: 'ligado' }]);

/** Um banco falso que guarda o que recebeu (ou falha). */
function bancoFalso(falha?: Error): BancoDoRegistro & { linhas: Array<Record<string, any>> } {
  const linhas: Array<Record<string, any>> = [];
  return {
    linhas,
    contextoRegistro: {
      async create({ data }) {
        if (falha) throw falha;
        linhas.push(data);
        return data;
      },
    },
  };
}

// ── o catálogo e a chave ─────────────────────────────────────────────────────────────────────────

test('a chave existe no catálogo, nasce DESLIGADA, não tem «só no papel» e pode ser listada numa caixa', () => {
  const a = automacaoPorId(ID_REGISTRO_DO_CONTEXTO)!;
  assert.ok(a, 'está no catálogo');
  assert.equal(a.chave, 'REGISTRO_DO_CONTEXTO_SLUGS');
  assert.equal(a.quandoVazio, 'desligado');
  assert.equal(a.temSeco, false);
  assert.deepEqual(verificarCatalogo(AUTOMACOES), []);
  assert.ok((AUTOMACOES_POR_CAIXA as readonly string[]).includes(ID_REGISTRO_DO_CONTEXTO), 'a lista por caixa a conhece');
  // sem ninguém ter ligado: desligada em toda unidade
  _semearParaTeste([]);
  assert.equal(registroDoContextoLigado(SLUG, null), false);
  assert.equal(registroDoContextoLigado('qualquer-outra', null), false);
});

test('ligada por unidade: só a unidade ligada; «seco» gravado na tela vale desligada (a chave não tem seco)', () => {
  ligar();
  assert.equal(registroDoContextoLigado(SLUG, null), true);
  assert.equal(registroDoContextoLigado('outra-unidade', null), false);
  _semearParaTeste([{ slug: SLUG, automacao: ID_REGISTRO_DO_CONTEXTO, estado: 'seco' }]);
  assert.equal(registroDoContextoLigado(SLUG, null), false);
});

test('no Atende a caixa também precisa rodar a automação: caixa sem lista roda; caixa com lista só se listar a chave', () => {
  const comLista = (l: readonly string[] | null): ConfigChatwootUnidade => ({
    ...SEMENTE_PARAUAPEBAS,
    caixas: [...SEMENTE_PARAUAPEBAS.caixas, { id: 10, tipo: 'cloud', kapsoPhoneNumberId: 'num-inventado', wabaId: 'waba-inventada', ...(l ? { automacoes: l } : {}) }],
  });
  ligar();
  aplicarConfigs([comLista(['chatwoot-ia', 'chatwoot-contexto-paciente'])]);
  assert.equal(registroDoContextoLigado(SLUG, 2), true, 'caixa de sempre (sem lista) roda tudo');
  assert.equal(registroDoContextoLigado(SLUG, 10), false, 'caixa com lista que não lista a chave: não grava');
  aplicarConfigs([comLista(['chatwoot-ia', ID_REGISTRO_DO_CONTEXTO])]);
  assert.equal(registroDoContextoLigado(SLUG, 10), true);
  assert.equal(registroDoContextoLigado('outra-unidade', 2), false, 'a caixa 2 é de outra unidade: a chave dela manda');
});

test('chave desligada: o coletor do Kommo não existe e a leitura devolve a MESMA promessa (nada interposto no turno)', async () => {
  _semearParaTeste([]);
  assert.equal(criarColetorDoKommo({ id: 'u', slug: SLUG }, 'thread', 'trace'), null);
  const p = Promise.resolve([1, 2]);
  assert.equal(medirFonte(null, 'licoes', p, () => ({ situacao: 'usada' })), p, 'sem coletor, a mesma promessa');
  assert.equal(medirFonte(undefined, 'licoes', p, () => ({ situacao: 'usada' })), p);
  ligar();
  assert.ok(criarColetorDoKommo({ id: 'u', slug: SLUG }, 'thread', 'trace') instanceof ColetorDoContexto);
});

// ── Kommo: o histórico do checkpoint ─────────────────────────────────────────────────────────────

test('Kommo com 70 mensagens no histórico: registra total 70, enviadas N (a janela da poda), situação cortada', async () => {
  const mensagens = Array.from({ length: 70 }, (_, i) => (i % 2 === 0 ? new HumanMessage(`fala ${i}`) : new AIMessage(`resposta ${i}`)));
  const janela = podarHistorico(mensagens);
  assert.ok(janela.length < 70 && janela.length >= 40, `a poda manteve ${janela.length}`);
  const banco = bancoFalso();
  const c = new ColetorDoContexto(UNIDADE, { banco });
  // exatamente o que o `graph.ts` faz depois de podar
  c.historico(mensagens.length, janela.length, { primeiroTurno: false });
  await c.gravar();
  const linha = banco.linhas[0]!;
  const h = (linha.fontes as any[]).find((f) => f.fonte === 'historico_do_checkpoint');
  assert.equal(h.total_disponivel, 70);
  assert.equal(h.quantidade, janela.length);
  assert.equal(h.situacao, 'cortada');
  assert.equal(h.detalhe, 'poda_do_historico');
  assert.deepEqual(linha.faltas, ['historico_do_checkpoint'], 'cortada entra na lista de faltas');
  assert.equal(linha.primeiroTurno, false);
});

test('Kommo: histórico curto (sem poda) é «usada»; a 1ª passada vale e as voltas de ferramenta só contam passadas', async () => {
  const banco = bancoFalso();
  const c = new ColetorDoContexto(UNIDADE, { banco });
  c.historico(6, 6, { primeiroTurno: true });
  c.historico(9, 9); // volta de ferramenta: mais mensagens no estado, mas o que o modelo recebeu para decidir foi a 1ª
  c.historico(12, 12);
  await c.gravar();
  const linha = banco.linhas[0]!;
  assert.equal(linha.passadas, 3);
  assert.deepEqual((linha.fontes as any[]).find((f) => f.fonte === 'historico_do_checkpoint'), { fonte: 'historico_do_checkpoint', situacao: 'usada', quantidade: 6, total_disponivel: 6, idade_do_dado_s: null, ms: null, detalhe: null });
  assert.deepEqual(linha.faltas, []);
});

// ── a leitura que falha ──────────────────────────────────────────────────────────────────────────

test('leitura que lança (memória do lead): a fonte vira «falhou», o MESMO erro sobe para quem já o tratava e só o NOME do erro é guardado', async () => {
  const banco = bancoFalso();
  const c = new ColetorDoContexto(UNIDADE, { banco });
  const erro = Object.assign(new Error('falha lendo o lead da Maria Silva, telefone 5594999990000'), { name: 'PrismaClientKnownRequestError', code: 'P2024' });
  const promessa = c.medir('memoria_do_lead', Promise.reject(erro), () => ({ situacao: 'usada' }));
  // o chamador de produção faz `.catch(() => null)`: o turno segue sem o bloco
  const valor = await promessa.catch((e) => (e === erro ? 'o mesmo erro, tratado pelo chamador' : 'OUTRO erro'));
  assert.equal(valor, 'o mesmo erro, tratado pelo chamador');
  // as que deram certo ao lado
  await c.medir('licoes', Promise.resolve([{}, {}]), (l) => ({ situacao: l.length ? 'usada' : 'vazia', quantidade: l.length }));
  await c.medir('conversa_com_outra_sofia', Promise.resolve([]), (l) => ({ situacao: l.length ? 'usada' : 'vazia', quantidade: l.length }));
  await c.gravar();
  const linha = banco.linhas[0]!;
  const f = (n: string) => (linha.fontes as any[]).find((x) => x.fonte === n);
  assert.equal(f('memoria_do_lead').situacao, 'falhou');
  assert.equal(f('licoes').situacao, 'usada');
  assert.equal(f('conversa_com_outra_sofia').situacao, 'vazia', 'vazia (nada a dizer) NÃO se confunde com falhou');
  assert.deepEqual(linha.errosDeLeitura, [{ fonte: 'memoria_do_lead', tipo: 'P2024' }]);
  assert.deepEqual(linha.faltas, ['memoria_do_lead']);
  assert.ok(!JSON.stringify(linha).includes('Maria') && !JSON.stringify(linha).includes('5594999990000'), 'a mensagem do erro (com dado de paciente) nunca entra');
});

test('avaliação com defeito não derruba a leitura nem muda o valor devolvido', async () => {
  const c = new ColetorDoContexto(UNIDADE, { banco: bancoFalso() });
  const v = await c.medir('licoes', Promise.resolve([1]), () => {
    throw new Error('avaliador quebrado');
  });
  assert.deepEqual(v, [1]);
});

// ── a gravação nunca derruba nem atrasa ──────────────────────────────────────────────────────────

test('banco que falha na gravação: gravar() não lança (WARN) e grava UMA vez só', async () => {
  const banco = bancoFalso(new Error('conexão recusada'));
  const c = new ColetorDoContexto(UNIDADE, { banco });
  c.historico(3, 3);
  await assert.doesNotReject(c.gravar());
  await c.gravar(); // idempotente: nem tenta de novo
  assert.equal(banco.linhas.length, 0);
});

test('a gravação não é esperada: gravar() devolve antes de o banco responder e o turno não paga a espera', async () => {
  let liberar!: () => void;
  const lento: BancoDoRegistro = { contextoRegistro: { create: () => new Promise((ok) => (liberar = () => ok(undefined))) } };
  const c = new ColetorDoContexto(UNIDADE, { banco: lento });
  const t0 = Date.now();
  void c.gravar(); // como o webhook e a rodada chamam
  assert.ok(Date.now() - t0 < 50, 'quem chama segue sem esperar');
  liberar();
});

// ── Atende ───────────────────────────────────────────────────────────────────────────────────────

const msg = (tipo: number, content: string) => ({ message_type: tipo, content, private: false });
const lidaPadrao = (): ConversaLida => ({ id: 12, nome: 'Paciente Inventado', telefone: '+5500000000000', attrs: {}, etiquetas: [], grupo: false, interno: false });
const respostaPadrao = (): ResultadoDaSofia => ({ resposta: 'Resposta inventada.', acoes: [], pix: null, cartao: null, passouParaEquipe: false });
const M = { conversa: 12, caixa: 2, slug: SLUG, audios: [] as string[] };

/** Uma conversa com `n` falas alternadas (paciente, clínica, …) terminando no paciente: `n` ímpar. */
function conversaDe(n: number): any[] {
  return Array.from({ length: n }, (_, i) => msg(i % 2 === 0 ? 0 : 1, `fala ${i}`));
}

function portas(o: {
  mensagens?: any[];
  coletor?: ColetorDoContexto | null | 'sem-porta';
  contexto?: { estado?: 'desligado' | 'seco' | 'ligado'; lanca?: boolean; bloco?: string | null } | 'sem-porta';
} = {}) {
  const notas: string[] = [];
  const pedidos: Array<Record<string, unknown>> = [];
  const entradasDoColetor: EntradaDoColetor[] = [];
  const pedidosDoContexto: Array<Record<string, unknown>> = [];
  // 'sem-porta' = a porta nem existe (a main, antes desta entrega)
  const semColetor = o.coletor === 'sem-porta';
  const coletorDaPorta = o.coletor === 'sem-porta' ? null : (o.coletor ?? null);
  const semContexto = o.contexto === 'sem-porta';
  const contextoDaPorta = o.contexto === 'sem-porta' ? undefined : o.contexto;
  const p: PortasDaIa = {
    estado: () => 'seco',
    unidade: async () => ({ id: 'unidade-a', slug: SLUG }) as Unit,
    mensagens: async () => o.mensagens ?? conversaDe(1),
    nota: async (_c, texto) => void notas.push(texto),
    publica: async () => ({ usuario: 3 }),
    agendaReal: async () => [],
    passarParaEquipe: async () => undefined,
    transcrever: async () => 'x',
    conversa: async () => lidaPadrao(),
    cartaoNoKommo: async () => null,
    sofia: async (_u, _falas: Fala[], pedido) => {
      pedidos.push(pedido as Record<string, unknown>);
      return respostaPadrao();
    },
    agendar: (fn, ms) => ({ fn, ms }),
    cancelar: () => undefined,
    hoje: () => '2026-12-10',
    ...(semContexto
      ? {}
      : {
          estadoDoContexto: () => contextoDaPorta?.estado ?? 'desligado',
          contextoDoPaciente: async (a: Record<string, unknown>) => {
            pedidosDoContexto.push(a);
            if (contextoDaPorta?.lanca) throw new Error('Chatwoot fora do ar, paciente Maria');
            return contextoDaPorta?.bloco ?? null;
          },
        }),
    ...(semColetor
      ? {}
      : {
          coletorDoContexto: (e: EntradaDoColetor) => {
            entradasDoColetor.push(e);
            return coletorDaPorta;
          },
        }),
  };
  return { p, notas, pedidos, entradasDoColetor, pedidosDoContexto };
}

const fonteDe = (linha: Record<string, any>, nome: string) => (linha.fontes as any[]).find((f) => f.fonte === nome);

test('Atende com teto de falas atingido: «cortada», com o total antes do corte e o detalhe; a página cheia do Chatwoot também', async () => {
  const banco = bancoFalso();
  const c = new ColetorDoContexto({ ...UNIDADE, canal: 'chatwoot', threadId: null, traceId: null, chatwoot: { conta: 7, caixa: 2, conversa: 12 } }, { banco });
  const { p, pedidos } = portas({ mensagens: conversaDe(61), coletor: c }); // 61 falas alternadas, a última do paciente
  await rodarSofia(M, p, novaMemoriaDaIa());
  assert.equal(pedidos[0]!.coletor, c, 'a Sofia recebe o coletor para ligar as chamadas ao modelo');
  const linha = banco.linhas[0]!;
  const falas = fonteDe(linha, 'chatwoot_falas');
  assert.equal(falas.situacao, 'cortada');
  assert.equal(falas.detalhe, 'teto_de_falas');
  assert.equal(falas.total_disponivel, 61);
  assert.ok(falas.quantidade <= 24 && falas.quantidade > 0, `enviadas ${falas.quantidade}`);
  const lidas = fonteDe(linha, 'chatwoot_mensagens_lidas');
  assert.equal(lidas.quantidade, 61);
  assert.equal(lidas.situacao, 'cortada');
  assert.equal(lidas.detalhe, 'pagina_cheia');
  assert.deepEqual(linha.faltas.sort(), ['chatwoot_falas', 'chatwoot_mensagens_lidas']);
  assert.equal(linha.canal, 'chatwoot');
  assert.equal(linha.conversaChatwoot, 12);
  assert.equal(linha.contaChatwoot, 7);
});

test('Atende com conversa curta: «usada», sem teto; memória, consulta e etapa são «inexistente_no_canal» (o prompt é montado sem cartão)', async () => {
  const banco = bancoFalso();
  const c = new ColetorDoContexto({ ...UNIDADE, canal: 'chatwoot', chatwoot: { conta: null, caixa: 2, conversa: 12 } }, { banco });
  const { p } = portas({ mensagens: conversaDe(5), coletor: c });
  await rodarSofia(M, p, novaMemoriaDaIa());
  const linha = banco.linhas[0]!;
  assert.equal(fonteDe(linha, 'chatwoot_falas').situacao, 'usada');
  assert.equal(fonteDe(linha, 'chatwoot_falas').total_disponivel, 5);
  assert.equal(fonteDe(linha, 'chatwoot_mensagens_lidas').situacao, 'usada');
  for (const n of ['memoria_do_lead', 'consulta_do_lead', 'etapa_do_cartao']) assert.equal(fonteDe(linha, n).situacao, 'inexistente_no_canal', n);
  assert.equal(linha.contaChatwoot, null, 'conta do ambiente = null');
  assert.deepEqual(linha.faltas, []);
});

test('Atende com o contexto do paciente: desligado → «desligada»; só no papel → «desligada» (so_no_papel); ligado → usada/vazia/falhou', async () => {
  const rodar = async (contexto: NonNullable<Parameters<typeof portas>[0]>['contexto']) => {
    const banco = bancoFalso();
    const c = new ColetorDoContexto({ ...UNIDADE, canal: 'chatwoot', chatwoot: { conta: null, caixa: 2, conversa: 12 } }, { banco });
    const { p, notas, pedidos } = portas({ coletor: c, contexto });
    const desfecho = await rodarSofia(M, p, novaMemoriaDaIa());
    return { linha: banco.linhas[0]!, desfecho, notas, pedidos };
  };
  const desligado = await rodar({ estado: 'desligado' });
  assert.equal(fonteDe(desligado.linha, 'contexto_do_paciente').situacao, 'desligada');
  assert.equal(fonteDe(desligado.linha, 'contexto_do_paciente').detalhe, null);
  const seco = await rodar({ estado: 'seco' });
  assert.equal(fonteDe(seco.linha, 'contexto_do_paciente').situacao, 'desligada');
  assert.equal(fonteDe(seco.linha, 'contexto_do_paciente').detalhe, 'so_no_papel');
  const usada = await rodar({ estado: 'ligado', bloco: 'bloco inventado' });
  assert.equal(fonteDe(usada.linha, 'contexto_do_paciente').situacao, 'usada');
  assert.equal(usada.pedidos[0]!.contexto, 'bloco inventado', 'o bloco segue para a Sofia como sempre');
  const vazia = await rodar({ estado: 'ligado', bloco: null });
  assert.equal(fonteDe(vazia.linha, 'contexto_do_paciente').situacao, 'vazia');
  // a porta LANÇA: «falhou», a rodada segue (a Sofia responde, a nota do seco sai) e o contexto vai null como sempre
  const lanca = await rodar({ estado: 'ligado', lanca: true });
  assert.equal(fonteDe(lanca.linha, 'contexto_do_paciente').situacao, 'falhou');
  assert.deepEqual(lanca.linha.errosDeLeitura, [{ fonte: 'contexto_do_paciente', tipo: 'Error' }]);
  assert.equal(lanca.desfecho, 'nota', 'a Sofia respondeu mesmo assim');
  assert.equal(lanca.pedidos[0]!.contexto, undefined);
  assert.ok(lanca.linha.faltas.includes('contexto_do_paciente'));
  assert.ok(!JSON.stringify(lanca.linha).includes('Maria'), 'a mensagem do erro não entra');
});

test('Atende: banco que falha na gravação NÃO derruba o turno (mesmo desfecho, mesma nota, mesmo pedido)', async () => {
  const c = new ColetorDoContexto({ ...UNIDADE, canal: 'chatwoot', chatwoot: { conta: null, caixa: 2, conversa: 12 } }, { banco: bancoFalso(new Error('banco fora do ar')) });
  const comFalha = portas({ coletor: c });
  const d1 = await rodarSofia(M, comFalha.p, novaMemoriaDaIa());
  const sem = portas({ coletor: 'sem-porta' });
  const d2 = await rodarSofia(M, sem.p, novaMemoriaDaIa());
  assert.equal(d1, d2);
  assert.deepEqual(comFalha.notas, sem.notas);
});

test('chave desligada no Atende: o MESMO turno (desfecho, notas, pedido à Sofia sem a chave `coletor`) e nada gravado', async () => {
  const banco = bancoFalso();
  const antes = portas({ coletor: 'sem-porta', contexto: { estado: 'ligado', bloco: 'bloco inventado' } }); // a main: nenhuma porta do coletor
  const dAntes = await rodarSofia(M, antes.p, novaMemoriaDaIa());
  const depois = portas({ coletor: null, contexto: { estado: 'ligado', bloco: 'bloco inventado' } }); // a porta nova responde null (chave desligada)
  const dDepois = await rodarSofia(M, depois.p, novaMemoriaDaIa());
  assert.equal(dDepois, dAntes);
  assert.deepEqual(depois.notas, antes.notas);
  assert.deepEqual(depois.pedidos, antes.pedidos, 'o pedido à Sofia é idêntico: nem a chave `coletor` aparece');
  assert.equal('coletor' in depois.pedidos[0]!, false);
  assert.equal(depois.entradasDoColetor.length, 1, 'a porta foi perguntada');
  assert.equal(banco.linhas.length, 0);
  // e o pedido do contexto do paciente também é idêntico (nem a chave `coletor` aparece nele)
  assert.deepEqual(depois.pedidosDoContexto, antes.pedidosDoContexto);
  assert.equal('coletor' in depois.pedidosDoContexto[0]!, false);
});

test('o coletor só nasce quando a rodada vai de fato rodar, com a conta, a caixa e a conversa (e nunca texto)', async () => {
  const { p, entradasDoColetor } = portas({ coletor: null });
  await rodarSofia(M, p, novaMemoriaDaIa());
  assert.equal(entradasDoColetor.length, 1);
  const e = entradasDoColetor[0]!;
  assert.equal(e.canal, 'chatwoot');
  assert.equal(e.slug, SLUG);
  assert.deepEqual(e.chatwoot, { conta: null, caixa: 2, conversa: 12 });
  // equipe já respondeu: a rodada nem começa, e nenhum coletor é criado
  const b = portas({ mensagens: [msg(0, 'oi'), msg(1, 'olá')], coletor: null });
  assert.equal(await rodarSofia(M, b.p, novaMemoriaDaIa()), 'equipe-respondeu');
  assert.equal(b.entradasDoColetor.length, 0);
});

// ── estrutural: nada de texto de paciente, nome ou telefone ─────────────────────────────────────

test('estrutural (código): o que se alimenta no coletor, ainda que hostil, não vira texto no registro', async () => {
  const banco = bancoFalso();
  const c = new ColetorDoContexto({ ...UNIDADE, canal: 'chatwoot', threadId: null, chatwoot: { conta: null, caixa: 2, conversa: 12 } }, { banco });
  const NOME = 'Maria da Silva';
  const FONE = '5594999990000';
  const TEXTO = 'estou com dor na coluna há duas semanas';
  // o tipo já recusa texto livre; aqui se força por cima do tipo, como um erro de quem chamasse
  c.fonte('licoes', { situacao: 'usada', quantidade: `${NOME} ${FONE}` as unknown as number, detalhe: TEXTO as unknown as 'poda_do_historico', total: TEXTO as unknown as number, idadeS: NOME as unknown as number, ms: FONE as unknown as number });
  c.fonte('memoria_do_lead', { situacao: NOME as unknown as 'usada' });
  c.erroDeLeitura('modelos_de_mensagem', Object.assign(new Error(`${NOME} ${FONE} ${TEXTO}`), { name: `Erro ${NOME}` }));
  c.historico(3, 3);
  c.tamanhos(10, 20);
  c.montagem(5);
  await c.gravar();
  const json = JSON.stringify(banco.linhas[0]);
  for (const segredo of [NOME, FONE, TEXTO, 'Maria', 'dor na coluna']) assert.ok(!json.includes(segredo), `«${segredo}» vazou para o registro`);
  // as situações e os detalhes são sempre das listas fechadas
  for (const f of banco.linhas[0]!.fontes as any[]) {
    assert.ok((FONTES as readonly string[]).includes(f.fonte));
    assert.ok((SITUACOES as readonly string[]).includes(f.situacao), f.situacao);
    assert.ok(f.detalhe === null || (DETALHES as readonly string[]).includes(f.detalhe), String(f.detalhe));
    for (const k of ['quantidade', 'total_disponivel', 'idade_do_dado_s', 'ms']) assert.ok(f[k] === null || Number.isInteger(f[k]), `${k}=${f[k]}`);
  }
});

test('estrutural (schema do banco): a tabela só tem ids, enumerações, contagens, tamanhos, tempo e as listas de fontes/faltas/erros — nenhuma coluna de texto livre', () => {
  const modelo = Prisma.dmmf.datamodel.models.find((m) => m.name === 'ContextoRegistro')!;
  const campos = Object.fromEntries(modelo.fields.filter((f) => f.kind !== 'object').map((f) => [f.name, `${f.type}${f.isList ? '[]' : ''}`]));
  assert.deepEqual(campos, {
    id: 'String',
    unitId: 'String',
    canal: 'String',
    threadId: 'String',
    contaChatwoot: 'Int',
    caixaChatwoot: 'Int',
    conversaChatwoot: 'Int',
    traceId: 'String',
    montagemMs: 'Int',
    passadas: 'Int',
    primeiroTurno: 'Boolean',
    caracteresPrefixo: 'Int',
    caracteresDinamico: 'Int',
    caracteresTotal: 'Int',
    fontes: 'Json',
    faltas: 'String[]',
    errosDeLeitura: 'Json',
    createdAt: 'DateTime',
  });
  // o que o coletor grava é exatamente isto (nem a mais, nem a menos)
  const linha = new ColetorDoContexto(UNIDADE, { banco: bancoFalso() }).paraGravar();
  assert.deepEqual(Object.keys(linha).sort(), Object.keys(campos).filter((k) => k !== 'createdAt').sort());
  // as strings que sobram são id, slug-like ou nome de fonte
  assert.match(String(linha.threadId), /^unit-[a-z0-9-]+-lead-\d+$/);
});

test('o registro mantém o prompt: nenhuma chamada extra ao modelo (o coletor não importa o modelo nem o provedor)', async () => {
  const { readFileSync } = await import('node:fs');
  const fonte = readFileSync(new URL('./registro-do-contexto.ts', import.meta.url), 'utf8');
  assert.ok(!/openai\.service|invokeChatModel|createChatModel|langchain/i.test(fonte), 'o coletor não fala com o modelo');
});

test('a busca pelo telefone que falha fica visível para o registro (e quem não falhou não aparece como falha)', async () => {
  const { pacienteNaFranquiaPeloTelefone, falhouNaFranquiaPeloTelefone } = await import('../services/paciente-na-franquia.js');
  const unidade = { id: 'u-tel-registro', slug: 'unidade-inventada', spineEnabled: true, spineToken: 'x', spineTimezone: 'America/Sao_Paulo' } as unknown as Unit;
  assert.equal(falhouNaFranquiaPeloTelefone(unidade.id, 4001), false, 'ainda não houve busca');
  const r = await pacienteNaFranquiaPeloTelefone(unidade, 4001, '5511900000001', {
    indice: async () => {
      throw new Error('franquia fora do ar');
    },
  });
  assert.equal(r, null);
  assert.equal(falhouNaFranquiaPeloTelefone(unidade.id, 4001), true);
  assert.equal(falhouNaFranquiaPeloTelefone(unidade.id, 4002), false, 'outro cartão não herda a falha');
  assert.equal(falhouNaFranquiaPeloTelefone('outra-unidade', 4001), false, 'outra unidade não herda a falha');
});
