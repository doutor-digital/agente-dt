/**
 * Conversões do Chatwoot para a Meta com portas falsas (sem banco, sem rede, sem Meta de verdade): cada evento por mudança de etapa,
 * lead sem clique de anúncio = nada, nunca repete, seco não chama a Meta, sem token/dataset não chama e avisa uma vez.
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { logger } from './logger.js';
import { automacaoPorId, verificarCatalogo } from './automacoes.js';
import { CAIXAS_REGUA } from './chatwoot-regua.js';
import { aplicarConfigs, SEMENTE_PARAUAPEBAS } from './chatwoot-unidades.js';
import { contaChatwootDoAmbiente, criarContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import {
  _limparAvisosParaTeste,
  _esquecerCopiasDecididas,
  CAIXAS_CAPI,
  chatDoCapi,
  cicloDoCapi,
  cliqueDasMensagens,
  configDaUnidade,
  eventosAlcancados,
  JANELA_DA_META_MS,
  MAX_ENVIOS_POR_CICLO,
  MAX_TENTATIVAS,
  metaDaGraph,
  montarEvento,
  eventoDeCopia,
  camposDoEvento,
  sufixoDaUnidade,
  varrerCapi,
  type ArmazemCapi,
  type CliqueDoAnuncio,
  type ConfigDaUnidade,
  type DepsDoCapi,
  type LinhaCapi,
  type PortaDaMeta,
  type ResultadoDaMeta,
} from './chatwoot-capi.js';
import type { RastreioDoCapi } from './chatwoot-capi-rastreio.js';

const CAIXA = 3;
const SLUG = 'doutor-hernia-parauapebas';
const WABA = '2146287749563217';
const T0 = new Date('2026-11-16T15:00:00Z');
const min = (n: number) => new Date(T0.getTime() + n * 60_000);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

const unix = (s: string) => Math.floor(new Date(s).getTime() / 1000);
function bruta(id: number, attrs: Record<string, unknown>, o: { nome?: string; fone?: string; contato?: number } = {}) {
  return {
    id,
    created_at: unix('2026-11-01T12:00:00Z'),
    labels: [],
    custom_attributes: attrs,
    meta: { sender: { ...(o.contato ? { id: o.contato } : {}), name: o.nome ?? 'Maria da Silva', phone_number: o.fone ?? '+5594999990000' } },
    last_non_activity_message: null,
  };
}

/** em que caixa mora cada conversa dos testes de «mesma pessoa» (10 na 3, 20 na 10, 30 na 11, 40 numa caixa que não é da unidade) */
const CAIXA_DA_CONVERSA: Record<number, number> = { 10: 3, 20: 10, 30: 11, 40: 99 };

function armazemFalso() {
  const linhas: Array<LinhaCapi & { caixa: number }> = [];
  const armazem: ArmazemCapi = {
    async linhas() {
      return linhas.map((l) => ({ ...l }));
    },
    async situacaoDoEvento(conversa, evento, o) {
      const mine = linhas.filter((x) => o.caixas.includes(x.caixa) && x.conversationId === conversa && x.chave === 'v1');
      return { evento: mine.find((x) => x.regra === `capi:${evento}`)?.modo ?? null, visto: mine.find((x) => x.regra === `capi-visto:${evento}`)?.modo ?? null };
    },
    async enviadoPorCopiaDe(conversas, evento, origem, o) {
      return linhas.some((x) => o.caixas.includes(x.caixa) && conversas.includes(x.conversationId) && x.regra === `capi:${evento}` && (x.modo === 'enviado' || x.modo === 'incerto') && x.texto.includes(`"porCopiaDe":${origem}}`));
    },
    async contabilizadoEm(conversas, evento, o) {
      return linhas.some((x) => o.caixas.includes(x.caixa) && conversas.includes(x.conversationId) && x.chave === 'v1' && x.regra === `capi:${evento}` && x.modo === 'botao');
    },
    async registrar(l) {
      if (linhas.some((x) => x.conversationId === l.conversationId && x.regra === l.regra && x.chave === l.chave)) return false;
      linhas.push({ ...l });
      return true;
    },
    async desfazer(conversationId, regra, chave) {
      const i = linhas.findIndex((x) => x.conversationId === conversationId && x.regra === regra && x.chave === chave);
      if (i >= 0) linhas.splice(i, 1);
    },
    async marcar(conversationId, regra, chave, modo) {
      const l = linhas.find((x) => x.conversationId === conversationId && x.regra === regra && x.chave === chave);
      if (l) l.modo = modo;
    },
  };
  return { armazem, linhas };
}

interface Cenario {
  /** as conversas da caixa agora */
  conversas: unknown[];
  /** clique por conversa; ausente = lead orgânico */
  cliques?: Record<number, CliqueDoAnuncio>;
  resultados?: ResultadoDaMeta[]; // respostas em ordem; depois disso, ok
  config?: Partial<ConfigDaUnidade>;
  dataset?: string | null | Error;
  /** o rastreio do n8n; ausente = sem clique extra e o Kommo nunca mandou nada; null = sem leitura do rastreio */
  rastreio?: Partial<RastreioDoCapi> | null;
  /** contato → ids das conversas dele (as duas caixas); ausente = a porta não existe */
  pessoas?: Record<number, number[] | Error>;
}

function montar(c: Cenario) {
  const { armazem, linhas } = armazemFalso();
  const estado = { conversas: c.conversas, cliques: c.cliques ?? {}, resultados: [...(c.resultados ?? [])], config: c.config };
  const buscasDeClique: number[] = [];
  const enviados: Array<{ dataset: string; token: string; evento: Record<string, any> }> = [];
  const datasets: string[] = [];
  const meta: PortaDaMeta = {
    async dataset(waba) {
      datasets.push(waba);
      if (c.dataset instanceof Error) throw c.dataset;
      return c.dataset === undefined ? 'DS-1' : c.dataset;
    },
    async enviar(dataset, token, evento) {
      enviados.push({ dataset, token, evento: evento as Record<string, any> });
      return estado.resultados.shift() ?? { tipo: 'ok' };
    },
  };
  const deps: DepsDoCapi = {
    armazem,
    meta,
    chat: {
      async pagina(_caixa, pagina) {
        return estado.conversas.slice((pagina - 1) * 25, pagina * 25);
      },
      ...(c.pessoas
        ? {
            async conversasDaPessoa(contato: number) {
              const r = c.pessoas![contato];
              if (r instanceof Error) throw r;
              return (r ?? []).map((id) => ({ id, caixa: CAIXA_DA_CONVERSA[id] ?? CAIXA }));
            },
          }
        : {}),
      async clique(id) {
        buscasDeClique.push(id);
        return estado.cliques[id] ?? null;
      },
    },
    config: () => ({ token: 'TOKEN-SECRETO', datasetId: null, valorDoFechamento: 3500, ...estado.config }),
    pausa: async () => undefined,
    rastreio: c.rastreio === null ? null : { jaMandadoPeloKommo: async () => null, cliqueDoTelefone: async () => null, ...c.rastreio },
  };
  const ciclo = (modo: 'seco' | 'ligado', quando: Date) => cicloDoCapi(deps, CAIXA, SLUG, WABA, modo, quando);
  return { deps, estado, linhas, enviados, datasets, buscasDeClique, ciclo };
}

const CLIQUE: CliqueDoAnuncio = { ctwaClid: 'ARAk-clid-1', anuncio: '120210000000001' };

// ── a decisão ───────────────────────────────────────────────────────────────────────────────────────

test('catálogo: a automação existe, tem seco, exige seco antes e a caixa é a mesma unidade da régua', () => {
  const a = automacaoPorId('chatwoot-capi');
  assert.ok(a);
  assert.equal(a!.temSeco, true);
  assert.equal(a!.exigeSecoAntes, true);
  assert.equal(a!.quandoVazio, 'desligado');
  assert.equal(a!.risco, 'manda-dado-externo');
  assert.deepEqual(verificarCatalogo(), []);
  assert.equal(CAIXAS_CAPI[CAIXA]!.slug, CAIXAS_REGUA[CAIXA]);
});

test('eventos: Agendado/Confirmado = AddToCart; Compareceu/Atendido = InitiateCheckout; só «Fechou tratamento» = Purchase', () => {
  assert.deepEqual(eventosAlcancados({ etapa: 'Agendado' }), ['AddToCart']);
  assert.deepEqual(eventosAlcancados({ etapa: 'Confirmado' }), ['AddToCart']);
  assert.deepEqual(eventosAlcancados({ etapa: 'confirmado ' }), ['AddToCart']);
  assert.deepEqual(eventosAlcancados({ etapa: 'Compareceu' }), ['InitiateCheckout']);
  assert.deepEqual(eventosAlcancados({ etapa: 'Esperando humano', situacao_consulta: 'Atendido' }), ['InitiateCheckout']);
  // compra só com «Fechou tratamento» marcado (decisão do João, 13/11)
  assert.deepEqual(eventosAlcancados({ etapa: 'Fechou' }), []);
  assert.deepEqual(eventosAlcancados({ etapa: 'Pós-consulta', fechou_tratamento: 'sim' }), ['Purchase']);
  assert.deepEqual(eventosAlcancados({ etapa: 'Pós-consulta', fechou_tratamento: true }), ['Purchase']);
  assert.deepEqual(eventosAlcancados({ etapa: 'Compareceu', fechou_tratamento: 'Sim' }), ['InitiateCheckout', 'Purchase']);
  for (const etapa of ['Novo lead', 'Sofia qualifica', 'Esperando humano', 'Pós-consulta', 'Resgate', 'Perdido', 'Frio', '']) assert.deepEqual(eventosAlcancados({ etapa }), []);
  assert.deepEqual(eventosAlcancados({ etapa: 'Agendado', situacao_consulta: 'Não compareceu', fechou_tratamento: 'não' }), ['AddToCart']);
});

test('formato do evento: nomes e campos da Conversions API for Business Messaging; contato só com sha256', () => {
  const e = montarEvento({
    evento: 'Purchase', conversationId: 77, eventTime: 1_700_000_000, waba: WABA, ctwaClid: 'ARAk-x', telefone: '+55 (94) 99999-0000', nome: 'Maria  da Silva', valorDoFechamento: 3500,
  }) as Record<string, any>;
  assert.equal(e.event_name, 'Purchase');
  assert.equal(e.event_time, 1_700_000_000);
  assert.equal(e.event_id, 'chatwoot-77-Purchase');
  assert.equal(e.action_source, 'business_messaging');
  assert.equal(e.messaging_channel, 'whatsapp');
  assert.equal(e.user_data.whatsapp_business_account_id, WABA);
  assert.equal(e.user_data.ctwa_clid, 'ARAk-x');
  assert.deepEqual(e.user_data.ph, [sha('5594999990000')]);
  assert.deepEqual(e.user_data.external_id, [sha('5594999990000')]);
  assert.deepEqual(e.user_data.country, [sha('br')]);
  assert.deepEqual(e.user_data.fn, [sha('maria')]);
  assert.deepEqual(e.user_data.ln, [sha('silva')]);
  assert.deepEqual(e.custom_data, { currency: 'BRL', value: 3500 });
  assert.equal(JSON.stringify(e).includes('9999-0000'), false);
  // só o fechamento leva valor; telefone fora do padrão não vira hash
  const a = montarEvento({ evento: 'AddToCart', conversationId: 1, eventTime: 1, waba: WABA, ctwaClid: 'c', telefone: '123', valorDoFechamento: 3500 }) as Record<string, any>;
  assert.equal(a.custom_data, undefined);
  assert.equal(a.user_data.ph, undefined);
  assert.equal(a.user_data.fn, undefined);
});

test('clique: a 1ª mensagem RECEBIDA com referral; mensagem enviada ou sem ctwa_clid não conta', () => {
  const msgs = [
    { id: 30, message_type: 0, created_at: 300, content_attributes: { referral: { ctwa_clid: 'SEGUNDO', source_id: '2' } } },
    { id: 10, message_type: 1, created_at: 100, content_attributes: { referral: { ctwa_clid: 'ENVIADA', source_id: '9' } } },
    { id: 20, message_type: 0, created_at: 200, content_attributes: { referral: { ctwa_clid: 'PRIMEIRO', source_id: 120210000000001 } } },
    { id: 5, message_type: 0, created_at: 50, content_attributes: { referral: { source_id: '3' } } },
    { id: 6, message_type: 0, created_at: 60, content_attributes: {} },
  ];
  assert.deepEqual(cliqueDasMensagens(msgs), { ctwaClid: 'PRIMEIRO', anuncio: '120210000000001' });
  assert.equal(cliqueDasMensagens([{ id: 1, message_type: 0, created_at: 1, content_attributes: {} }]), null);
  assert.equal(cliqueDasMensagens([]), null);
});

// ── o ciclo ─────────────────────────────────────────────────────────────────────────────────────────

test('caixa de WABA PRÓPRIA (o 0153): não usa o dataset que a unidade guarda no ambiente — pede o da WABA dela e manda o evento para ele', async () => {
  const WABA_ANUNCIOS = '7770001112223334';
  aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas: [...SEMENTE_PARAUAPEBAS.caixas, { id: 10, tipo: 'cloud', wabaId: WABA_ANUNCIOS }] }]);
  try {
    const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' })], cliques: { 10: CLIQUE }, config: { datasetId: 'DS-DA-UNIDADE' }, dataset: 'DS-DO-ANUNCIO' });
    await cicloDoCapi(t.deps, 10, SLUG, WABA_ANUNCIOS, 'ligado', T0);
    t.estado.conversas = [bruta(10, { etapa: 'Agendado' })];
    await cicloDoCapi(t.deps, 10, SLUG, WABA_ANUNCIOS, 'ligado', min(10));
    assert.deepEqual(t.datasets, [WABA_ANUNCIOS], 'perguntou à Meta o dataset da WABA da caixa');
    assert.equal(t.enviados.length, 1);
    assert.equal(t.enviados[0]!.dataset, 'DS-DO-ANUNCIO', 'nunca o dataset da WABA do 5883');
    assert.equal(t.enviados[0]!.evento.user_data.whatsapp_business_account_id, WABA_ANUNCIOS);
    // controle: a caixa da UNIDADE (WABA da unidade) segue usando o dataset do ambiente, como sempre
    const c = montar({ conversas: [bruta(11, { etapa: 'Novo lead' })], cliques: { 11: CLIQUE }, config: { datasetId: 'DS-DA-UNIDADE' } });
    await c.ciclo('ligado', T0);
    c.estado.conversas = [bruta(11, { etapa: 'Agendado' })];
    await c.ciclo('ligado', min(10));
    assert.deepEqual(c.datasets, []);
    assert.equal(c.enviados[0]!.dataset, 'DS-DA-UNIDADE');
  } finally {
    aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  }
});

test('cada evento sai quando a conversa ENTRA na etapa: Agendado → AddToCart, Compareceu → InitiateCheckout, Fechou → Purchase', async () => {
  const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' })], cliques: { 10: CLIQUE } });
  const r1 = await t.ciclo('ligado', T0);
  assert.equal(r1.primeiraVez, true);
  assert.equal(t.enviados.length, 0);

  t.estado.conversas = [bruta(10, { etapa: 'Agendado' })];
  const r2 = await t.ciclo('ligado', min(10));
  assert.equal(r2.enviados, 1);
  assert.equal(t.enviados.length, 1);
  assert.equal(t.enviados[0]!.dataset, 'DS-1');
  assert.equal(t.enviados[0]!.token, 'TOKEN-SECRETO');
  const e1 = t.enviados[0]!.evento;
  assert.equal(e1.event_name, 'AddToCart');
  assert.equal(e1.event_time, Math.floor(min(10).getTime() / 1000));
  assert.equal(e1.user_data.ctwa_clid, CLIQUE.ctwaClid);
  assert.equal(e1.user_data.whatsapp_business_account_id, WABA);

  t.estado.conversas = [bruta(10, { etapa: 'Compareceu' })];
  await t.ciclo('ligado', min(20));
  assert.equal(t.enviados[1]!.evento.event_name, 'InitiateCheckout');

  t.estado.conversas = [bruta(10, { etapa: 'Fechou', fechou_tratamento: 'sim' })];
  await t.ciclo('ligado', min(30));
  assert.equal(t.enviados[2]!.evento.event_name, 'Purchase');
  assert.deepEqual(t.enviados[2]!.evento.custom_data, { currency: 'BRL', value: 3500 });
  assert.equal(t.enviados.length, 3);
  // o clique foi lido UMA vez para a conversa toda
  assert.deepEqual(t.buscasDeClique, [10]);
});

test('as outras formas de chegar no evento: Confirmado, consulta Atendida e «Fechou tratamento»', async () => {
  const t = montar({
    conversas: [bruta(1, {}), bruta(2, {}), bruta(3, { etapa: 'Pós-consulta' })],
    cliques: { 1: CLIQUE, 2: { ctwaClid: 'c2', anuncio: null }, 3: { ctwaClid: 'c3', anuncio: '3' } },
  });
  await t.ciclo('ligado', T0);
  t.estado.conversas = [bruta(1, { etapa: 'Confirmado' }), bruta(2, { etapa: 'Esperando humano', situacao_consulta: 'Atendido' }), bruta(3, { etapa: 'Pós-consulta', fechou_tratamento: 'sim' })];
  await t.ciclo('ligado', min(10));
  const pares = t.enviados.map((e) => `${e.evento.event_id}`).sort();
  assert.deepEqual(pares, ['chatwoot-1-AddToCart', 'chatwoot-2-InitiateCheckout', 'chatwoot-3-Purchase']);
});

test('sem ctwa_clid (lead orgânico): não manda nada, e não relê as mensagens a cada ciclo', async () => {
  const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' })], cliques: {} });
  await t.ciclo('ligado', T0);
  t.estado.conversas = [bruta(10, { etapa: 'Agendado' })];
  const r = await t.ciclo('ligado', min(10));
  assert.equal(r.semClique, 1);
  assert.equal(t.enviados.length, 0);
  assert.equal(t.datasets.length, 0);
  t.estado.conversas = [bruta(10, { etapa: 'Fechou' })];
  await t.ciclo('ligado', min(20));
  await t.ciclo('ligado', min(30));
  assert.equal(t.enviados.length, 0);
  assert.deepEqual(t.buscasDeClique, [10]);
});

test('nunca repete: a mesma conversa e o mesmo evento só saem uma vez, em quantos ciclos forem', async () => {
  const t = montar({ conversas: [bruta(10, {})], cliques: { 10: CLIQUE } });
  await t.ciclo('ligado', T0);
  t.estado.conversas = [bruta(10, { etapa: 'Agendado' })];
  for (let i = 1; i <= 5; i++) await t.ciclo('ligado', min(10 * i));
  assert.equal(t.enviados.length, 1);
  // etapa vai e volta: não é «entrada» nova, não repete
  t.estado.conversas = [bruta(10, { etapa: 'Esperando humano' })];
  await t.ciclo('ligado', min(70));
  t.estado.conversas = [bruta(10, { etapa: 'Agendado' })];
  await t.ciclo('ligado', min(80));
  assert.equal(t.enviados.length, 1);
});

test('duas cópias do servidor: quem perde a corrida pela linha não manda', async () => {
  const t = montar({ conversas: [bruta(10, {})], cliques: { 10: CLIQUE } });
  await t.ciclo('ligado', T0);
  t.estado.conversas = [bruta(10, { etapa: 'Agendado' })];
  const registrarOriginal = t.deps.armazem.registrar;
  // a outra cópia grava a trava `capi:AddToCart` um instante antes
  t.deps.armazem.registrar = async (l) => {
    if (l.regra === 'capi:AddToCart') {
      await registrarOriginal({ ...l });
      return false;
    }
    return registrarOriginal(l);
  };
  await t.ciclo('ligado', min(10));
  assert.equal(t.enviados.length, 0);
});

test('o que já estava no estado na 1ª varredura é «inicial» e NUNCA vai (nem depois, nem ligando)', async () => {
  const t = montar({ conversas: [bruta(1, { etapa: 'Fechou' }), bruta(2, { etapa: 'Agendado' })], cliques: { 1: CLIQUE, 2: CLIQUE } });
  const r = await t.ciclo('seco', T0);
  assert.equal(r.primeiraVez, true);
  await t.ciclo('ligado', min(10));
  await t.ciclo('ligado', min(20));
  assert.equal(t.enviados.length, 0);
  assert.equal(t.buscasDeClique.length, 0);
  // uma conversa NOVA que chega depois entra normalmente
  t.estado.conversas = [...t.estado.conversas, bruta(3, { etapa: 'Agendado' })];
  t.estado.cliques[3] = CLIQUE;
  await t.ciclo('ligado', min(30));
  assert.deepEqual(t.enviados.map((e) => e.evento.event_id), ['chatwoot-3-AddToCart']);
});

test('seco: registra e loga «enviaria…», uma vez, e não chama a Meta (nem o dataset); ligado depois manda o que o papel viu', async () => {
  const info = mock.method(logger, 'info', () => undefined);
  try {
    const t = montar({ conversas: [bruta(10, {})], cliques: { 10: CLIQUE } });
    await t.ciclo('seco', T0);
    t.estado.conversas = [bruta(10, { etapa: 'Agendado' })];
    const r = await t.ciclo('seco', min(10));
    await t.ciclo('seco', min(20));
    await t.ciclo('seco', min(30));
    assert.equal(r.seco, 1);
    assert.equal(t.enviados.length, 0);
    assert.equal(t.datasets.length, 0);
    const msgs = info.mock.calls.map((c) => String(c.arguments[1] ?? '')).filter((m) => m.includes('[SECO]'));
    assert.equal(msgs.length, 1);
    assert.match(msgs[0]!, /enviaria evento AddToCart .* para a conversa 10 \(anúncio 120210000000001\)/);
    assert.ok(t.linhas.some((l) => l.regra === 'capi-seco:AddToCart' && l.conversationId === 10));
    assert.equal(t.linhas.some((l) => l.regra === 'capi:AddToCart'), false);
    // ligou: o evento visto no papel (a menos de 7 dias) sai agora, com o horário em que foi visto
    await t.ciclo('ligado', min(60));
    assert.equal(t.enviados.length, 1);
    assert.equal(t.enviados[0]!.evento.event_time, Math.floor(min(10).getTime() / 1000));
  } finally {
    info.mock.restore();
  }
});

test('sem token: não chama a Meta e avisa UMA vez; com o token, o evento sai', async () => {
  _limparAvisosParaTeste();
  const warn = mock.method(logger, 'warn', () => undefined);
  try {
    const t = montar({ conversas: [bruta(10, {})], cliques: { 10: CLIQUE }, config: { token: null } });
    await t.ciclo('ligado', T0);
    t.estado.conversas = [bruta(10, { etapa: 'Agendado' })];
    const r = await t.ciclo('ligado', min(10));
    await t.ciclo('ligado', min(20));
    await t.ciclo('ligado', min(30));
    assert.equal(r.interrompido, 'sem token');
    assert.equal(t.enviados.length, 0);
    assert.equal(t.datasets.length, 0);
    const avisos = warn.mock.calls.filter((c) => String(c.arguments[1]).includes('sem token'));
    assert.equal(avisos.length, 1);
    // nada ficou marcado como enviado: quando o token entra, vai
    t.estado.config = { token: 'T' };
    await t.ciclo('ligado', min(40));
    assert.equal(t.enviados.length, 1);
  } finally {
    warn.mock.restore();
  }
});

test('sem dataset (a WABA não tem, ou a Meta não deixou ler): não chama o envio e avisa UMA vez', async () => {
  _limparAvisosParaTeste();
  const warn = mock.method(logger, 'warn', () => undefined);
  try {
    for (const dataset of [null, new Error('Meta 403')] as const) {
      _limparAvisosParaTeste();
      warn.mock.resetCalls();
      const t = montar({ conversas: [bruta(10, {})], cliques: { 10: CLIQUE }, dataset });
      await t.ciclo('ligado', T0);
      t.estado.conversas = [bruta(10, { etapa: 'Agendado' })];
      await t.ciclo('ligado', min(10));
      await t.ciclo('ligado', min(20));
      assert.equal(t.enviados.length, 0);
      assert.equal(warn.mock.calls.filter((c) => String(c.arguments[1]).includes('dataset')).length, 1);
    }
  } finally {
    warn.mock.restore();
  }
});

test('dataset fixo por env: não pergunta à Meta qual é', async () => {
  const t = montar({ conversas: [bruta(10, {})], cliques: { 10: CLIQUE }, config: { datasetId: '999' } });
  await t.ciclo('ligado', T0);
  t.estado.conversas = [bruta(10, { etapa: 'Agendado' })];
  await t.ciclo('ligado', min(10));
  assert.equal(t.datasets.length, 0);
  assert.equal(t.enviados[0]!.dataset, '999');
});

test('evento com mais de 7 dias não vai (a Meta recusaria o pedido) e não é tentado de novo', async () => {
  const t = montar({ conversas: [bruta(10, {})], cliques: { 10: CLIQUE } });
  await t.ciclo('seco', T0);
  t.estado.conversas = [bruta(10, { etapa: 'Agendado' })];
  await t.ciclo('seco', min(10)); // visto aqui
  const depois = new Date(min(10).getTime() + JANELA_DA_META_MS + 60_000);
  const r = await t.ciclo('ligado', depois);
  assert.equal(r.expirados, 1);
  assert.equal(t.enviados.length, 0);
  await t.ciclo('ligado', new Date(depois.getTime() + 600_000));
  assert.equal(t.enviados.length, 0);
});

test('a Meta recusa o evento: desfaz a trava e tenta no próximo ciclo; depois do teto, desiste', async () => {
  const t = montar({ conversas: [bruta(10, {})], cliques: { 10: CLIQUE }, resultados: Array.from({ length: 50 }, () => ({ tipo: 'recusou' as const, detalhe: 'HTTP 400' })) });
  await t.ciclo('ligado', T0);
  t.estado.conversas = [bruta(10, { etapa: 'Agendado' })];
  for (let i = 1; i <= MAX_TENTATIVAS + 3; i++) await t.ciclo('ligado', min(10 * i));
  assert.equal(t.enviados.length, MAX_TENTATIVAS);
  assert.equal(t.linhas.find((l) => l.regra === 'capi:AddToCart')?.modo, 'desistiu');
});

test('a Meta recusa uma vez e aceita na seguinte: sai uma vez só', async () => {
  const t = montar({ conversas: [bruta(10, {})], cliques: { 10: CLIQUE }, resultados: [{ tipo: 'recusou', detalhe: 'HTTP 400' }] });
  await t.ciclo('ligado', T0);
  t.estado.conversas = [bruta(10, { etapa: 'Agendado' })];
  const r1 = await t.ciclo('ligado', min(10));
  assert.equal(r1.falhas, 1);
  assert.equal(r1.enviados, 0);
  const r2 = await t.ciclo('ligado', min(20));
  assert.equal(r2.enviados, 1);
  await t.ciclo('ligado', min(30));
  assert.equal(t.enviados.length, 2); // 1 recusado + 1 aceito
  assert.equal(t.linhas.find((l) => l.regra === 'capi:AddToCart')?.modo, 'enviado');
});

test('token recusado ou Meta fora do ar: para o ciclo, não gasta tentativa do evento e tenta no próximo', async () => {
  for (const tipo of ['config', 'transitorio'] as const) {
    const t = montar({ conversas: [bruta(10, {}), bruta(11, {})], cliques: { 10: CLIQUE, 11: CLIQUE }, resultados: [{ tipo, detalhe: 'HTTP 401' }] });
    await t.ciclo('ligado', T0);
    t.estado.conversas = [bruta(10, { etapa: 'Agendado' }), bruta(11, { etapa: 'Agendado' })];
    const r1 = await t.ciclo('ligado', min(10));
    assert.equal(r1.interrompido, tipo);
    assert.equal(t.enviados.length, 1, 'só a 1ª chamada foi feita');
    assert.equal(t.linhas.some((l) => l.regra.startsWith('capi-falha')), false, 'não gastou tentativa');
    await t.ciclo('ligado', min(20));
    assert.deepEqual(t.enviados.map((e) => e.evento.event_id).sort(), ['chatwoot-10-AddToCart', 'chatwoot-10-AddToCart', 'chatwoot-11-AddToCart']);
  }
});

test('sem resposta da Meta (pode ter ido): fica «incerto» e NÃO repete', async () => {
  const error = mock.method(logger, 'error', () => undefined);
  try {
    const t = montar({ conversas: [bruta(10, {})], cliques: { 10: CLIQUE }, resultados: [{ tipo: 'incerto', detalhe: 'tempo esgotado' }] });
    await t.ciclo('ligado', T0);
    t.estado.conversas = [bruta(10, { etapa: 'Agendado' })];
    const r = await t.ciclo('ligado', min(10));
    await t.ciclo('ligado', min(20));
    assert.equal(r.incertos, 1);
    assert.equal(t.enviados.length, 1);
    assert.equal(t.linhas.find((l) => l.regra === 'capi:AddToCart')?.modo, 'incerto');
    assert.equal(error.mock.calls.length, 1);
  } finally {
    error.mock.restore();
  }
});

test('teto de envios por ciclo: o resto fica para o ciclo seguinte, sem perder nem repetir', async () => {
  const n = MAX_ENVIOS_POR_CICLO + 5;
  const ids = Array.from({ length: n }, (_, i) => 100 + i);
  const cliques = Object.fromEntries(ids.map((id) => [id, { ctwaClid: `c${id}`, anuncio: null }]));
  const t = montar({ conversas: ids.map((id) => bruta(id, {})), cliques });
  await t.ciclo('ligado', T0);
  t.estado.conversas = ids.map((id) => bruta(id, { etapa: 'Agendado' }));
  const r1 = await t.ciclo('ligado', min(10));
  assert.equal(r1.enviados, MAX_ENVIOS_POR_CICLO);
  assert.equal(r1.interrompido, 'teto de envios do ciclo');
  await t.ciclo('ligado', min(20));
  assert.equal(t.enviados.length, n);
  assert.equal(new Set(t.enviados.map((e) => e.evento.event_id)).size, n);
});

test('falha ao listar as conversas: o ciclo aborta e não grava nada', async () => {
  const t = montar({ conversas: [] });
  t.deps.chat.pagina = async () => {
    throw new Error('Chatwoot fora do ar');
  };
  await assert.rejects(() => t.ciclo('ligado', T0), /fora do ar/);
  assert.equal(t.linhas.length, 0);
});

test('falha ao ler as mensagens de UMA conversa: as outras seguem e nada fica marcado', async () => {
  const warn = mock.method(logger, 'warn', () => undefined);
  try {
    const t = montar({ conversas: [bruta(10, {}), bruta(11, {})], cliques: { 10: CLIQUE, 11: CLIQUE } });
    await t.ciclo('ligado', T0);
    const lerOriginal = t.deps.chat.clique;
    let quebra = true;
    t.deps.chat.clique = async (id, caixa) => {
      if (id === 10 && quebra) throw new Error('timeout');
      return lerOriginal(id, caixa);
    };
    t.estado.conversas = [bruta(10, { etapa: 'Agendado' }), bruta(11, { etapa: 'Agendado' })];
    const r = await t.ciclo('ligado', min(10));
    assert.equal(r.falhas, 1);
    assert.deepEqual(t.enviados.map((e) => e.evento.event_id), ['chatwoot-11-AddToCart']);
    quebra = false;
    await t.ciclo('ligado', min(20));
    assert.deepEqual(t.enviados.map((e) => e.evento.event_id).sort(), ['chatwoot-10-AddToCart', 'chatwoot-11-AddToCart']);
  } finally {
    warn.mock.restore();
  }
});

// ── a Graph e as env ─────────────────────────────────────────────────────────────────────────────────

const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } });
const EVENTO = { event_name: 'Purchase' };

test('Graph: aceita com events_received 1; manda o Bearer e o corpo no formato {data:[evento]}', async () => {
  const chamadas: Array<{ url: string; init: RequestInit }> = [];
  const meta = metaDaGraph((async (url: string, init: RequestInit) => {
    chamadas.push({ url, init });
    return resposta(200, { events_received: 1, messages: [], fbtrace_id: 'x' });
  }) as unknown as typeof fetch);
  const r = await meta.enviar('DS-1', 'TOK', EVENTO);
  assert.equal(r.tipo, 'ok');
  assert.match(chamadas[0]!.url, /\/DS-1\/events$/);
  assert.equal((chamadas[0]!.init.headers as Record<string, string>).Authorization, 'Bearer TOK');
  assert.equal(String(chamadas[0]!.url).includes('TOK'), false);
  assert.deepEqual(JSON.parse(String(chamadas[0]!.init.body)), { data: [EVENTO] });
});

test('Graph: classifica a resposta — token/permissão, instabilidade, recusa, sem confirmação, tempo esgotado — e nunca põe o token no texto', async () => {
  const quando = (f: () => Promise<Response>) => metaDaGraph((async () => f()) as unknown as typeof fetch).enviar('DS', 'TOK-SECRETO', EVENTO);
  assert.equal((await quando(async () => resposta(401, { error: { code: 190, message: 'token TOK-SECRETO inválido' } }))).tipo, 'config');
  assert.equal((await quando(async () => resposta(400, { error: { code: 190, message: 'x' } }))).tipo, 'config');
  assert.equal((await quando(async () => resposta(403, { error: { code: 200, message: 'sem permissão' } }))).tipo, 'config');
  assert.equal((await quando(async () => resposta(500, { error: { message: 'boom' } }))).tipo, 'transitorio');
  assert.equal((await quando(async () => resposta(400, { error: { code: 4, message: 'limite' } }))).tipo, 'transitorio');
  assert.equal((await quando(async () => resposta(400, { error: { code: 100, message: 'ctwa_clid inválido' } }))).tipo, 'recusou');
  assert.equal((await quando(async () => resposta(200, { events_received: 0 }))).tipo, 'incerto');
  assert.equal((await quando(async () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); })).tipo, 'incerto');
  assert.equal((await quando(async () => { throw new TypeError('fetch failed'); })).tipo, 'transitorio');
  const erro = await quando(async () => resposta(401, { error: { code: 190, message: 'token TOK-SECRETO inválido' } }));
  assert.equal(String(erro.detalhe).includes('TOK-SECRETO'), false);
});

test('Graph: o dataset da WABA vem de {data:[{id}]} ou {id}; recusa vira erro sem o token', async () => {
  const com = (r: () => Response) => metaDaGraph((async () => r()) as unknown as typeof fetch);
  assert.equal(await com(() => resposta(200, { data: [{ id: '123' }] })).dataset(WABA, 'T'), '123');
  assert.equal(await com(() => resposta(200, { id: '456' })).dataset(WABA, 'T'), '456');
  assert.equal(await com(() => resposta(200, { data: [] })).dataset(WABA, 'T'), null);
  await assert.rejects(() => com(() => resposta(403, { error: { message: 'sem acesso T' } })).dataset(WABA, 'T'), (e: Error) => /403/.test(e.message) && !e.message.includes(' T'));
});

test('env: token e dataset por unidade (o mesmo META_ADS_TOKEN_<UNIDADE> do rastreio no n8n)', () => {
  assert.equal(sufixoDaUnidade('doutor-hernia-parauapebas'), 'PARAUAPEBAS');
  assert.equal(sufixoDaUnidade('doutor-hernia-boa-vista'), 'BOA_VISTA');
  const c = configDaUnidade(SLUG, { META_ADS_TOKEN_PARAUAPEBAS: ' abc ', META_DATASET_ID_PARAUAPEBAS: '123', CHATWOOT_CAPI_VALOR_FECHAMENTO: '4200' } as unknown as NodeJS.ProcessEnv);
  assert.deepEqual(c, { token: 'abc', datasetId: '123', valorDoFechamento: 4200 });
  assert.equal(configDaUnidade(SLUG, { META_CAPI_TOKEN_PARAUAPEBAS: 'novo', META_ADS_TOKEN_PARAUAPEBAS: 'velho' } as unknown as NodeJS.ProcessEnv).token, 'novo');
  assert.deepEqual(configDaUnidade(SLUG, {} as NodeJS.ProcessEnv), { token: null, datasetId: null, valorDoFechamento: 3500 });
  assert.equal(configDaUnidade(SLUG, { META_DATASET_ID_PARAUAPEBAS: 'abc' } as unknown as NodeJS.ProcessEnv).datasetId, null);
});

test('Chatwoot: lê as mensagens para trás (before) até a primeira e acha o clique', async () => {
  const todas = Array.from({ length: 45 }, (_, i) => ({
    id: i + 1,
    message_type: i === 2 ? 0 : 1,
    created_at: 1000 + i,
    content_attributes: i === 2 ? { referral: { ctwa_clid: 'LA-NO-INICIO', source_id: '777' } } : {},
  }));
  const pedidos: string[] = [];
  const ctx = criarContextoChatwoot(
    { url: 'https://chat.exemplo', conta: 1, token: 't' },
    {
      fetch: (async (url: string) => {
        pedidos.push(String(url));
        const antes = Number(new URL(String(url)).searchParams.get('before')) || Infinity;
        const pagina = todas.filter((m) => m.id < antes).slice(-20);
        return resposta(200, { payload: pagina });
      }) as unknown as typeof fetch,
    },
  );
  const clique = await chatDoCapi(ctx).clique(9, 3);
  assert.deepEqual(clique, { ctwaClid: 'LA-NO-INICIO', anuncio: '777' });
  assert.equal(pedidos.length, 3);
});

test('1ª varredura que falhou numa conversa não vale como partida: o estoque antigo continua «inicial» e nunca vai', async () => {
  const warn = mock.method(logger, 'warn', () => undefined);
  try {
    const t = montar({ conversas: [bruta(1, { etapa: 'Fechou' }), bruta(2, { etapa: 'Agendado' })], cliques: { 1: CLIQUE, 2: CLIQUE } });
    const registrarOriginal = t.deps.armazem.registrar;
    let quebra = true;
    t.deps.armazem.registrar = async (l) => {
      if (quebra && l.conversationId === 2) throw new Error('banco piscou');
      return registrarOriginal(l);
    };
    const r1 = await t.ciclo('ligado', T0);
    assert.equal(r1.falhas, 1);
    assert.equal(t.linhas.some((l) => l.regra === 'capi-partida'), false);
    quebra = false;
    const r2 = await t.ciclo('ligado', min(10));
    assert.equal(r2.primeiraVez, true);
    await t.ciclo('ligado', min(20));
    assert.equal(t.enviados.length, 0);
    assert.equal(t.linhas.filter((l) => l.regra === 'capi-partida').length, 1);
  } finally {
    warn.mock.restore();
  }
});

test('token recusado todo ciclo: avisa UMA vez, e o aviso volta quando a Meta voltar a aceitar e falhar de novo', async () => {
  _limparAvisosParaTeste();
  const warn = mock.method(logger, 'warn', () => undefined);
  try {
    const t = montar({ conversas: [bruta(10, {})], cliques: { 10: CLIQUE }, resultados: Array.from({ length: 3 }, () => ({ tipo: 'config' as const, detalhe: 'HTTP 401' })) });
    await t.ciclo('ligado', T0);
    t.estado.conversas = [bruta(10, { etapa: 'Agendado' })];
    await t.ciclo('ligado', min(10));
    await t.ciclo('ligado', min(20));
    await t.ciclo('ligado', min(30));
    assert.equal(warn.mock.calls.filter((c) => String(c.arguments[1]).includes('recusou o token')).length, 1);
    await t.ciclo('ligado', min(40)); // 4ª tentativa: a Meta aceita
    assert.equal(t.enviados.length, 4);
    assert.equal(t.linhas.find((l) => l.regra === 'capi:AddToCart')?.modo, 'enviado');
  } finally {
    warn.mock.restore();
  }
});

test('duas caixas: cada uma tem a sua partida (a UNIQUE da tabela não tem a caixa)', async () => {
  const t = montar({ conversas: [bruta(1, { etapa: 'Fechou' })], cliques: { 1: CLIQUE, 2: CLIQUE } });
  await cicloDoCapi(t.deps, 3, SLUG, WABA, 'ligado', T0);
  const r = await cicloDoCapi(t.deps, 5, 'doutor-hernia-outra', '555', 'ligado', min(10));
  assert.equal(r.primeiraVez, true);
  assert.deepEqual(t.linhas.filter((l) => l.regra === 'capi-partida').map((l) => l.conversationId).sort((a, b) => a - b), [-5, -3]);
  const r2 = await cicloDoCapi(t.deps, 5, 'doutor-hernia-outra', '555', 'ligado', min(20));
  assert.equal(r2.primeiraVez, false);
});

test('linha de clique estragada no banco: conta como sem clique, não derruba a conversa', async () => {
  const t = montar({ conversas: [bruta(10, {})], cliques: { 10: CLIQUE } });
  await t.ciclo('ligado', T0);
  await t.deps.armazem.registrar({ caixa: CAIXA, conversationId: 10, regra: 'capi-clique', chave: 'v1', modo: 'com-clique', texto: '{estragado', criadoEm: T0 });
  t.estado.conversas = [bruta(10, { etapa: 'Agendado' })];
  const r = await t.ciclo('ligado', min(10));
  assert.equal(r.falhas, 0);
  assert.equal(r.semClique, 1);
  assert.equal(t.enviados.length, 0);
});

test('Graph: o dataset de uma WABA é lido uma vez só', async () => {
  let n = 0;
  const meta = metaDaGraph((async () => {
    n++;
    return resposta(200, { data: [{ id: '123' }] });
  }) as unknown as typeof fetch);
  assert.equal(await meta.dataset(WABA, 'T'), '123');
  assert.equal(await meta.dataset(WABA, 'T'), '123');
  assert.equal(n, 1);
});

test('sem token: segue anotando a ENTRADA de cada conversa, para o evento sair com o horário certo quando o token chegar', async () => {
  _limparAvisosParaTeste();
  const warn = mock.method(logger, 'warn', () => undefined);
  try {
    const t = montar({ conversas: [bruta(10, {}), bruta(11, {})], cliques: { 10: CLIQUE, 11: CLIQUE }, config: { token: null } });
    await t.ciclo('ligado', T0);
    t.estado.conversas = [bruta(10, { etapa: 'Agendado' }), bruta(11, { etapa: 'Agendado' })];
    await t.ciclo('ligado', min(10));
    assert.equal(t.linhas.filter((l) => l.regra === 'capi-visto:AddToCart').length, 2);
    t.estado.config = { token: 'T' };
    await t.ciclo('ligado', min(50));
    assert.equal(t.enviados.length, 2);
    assert.ok(t.enviados.every((e) => e.evento.event_time === Math.floor(min(10).getTime() / 1000)));
  } finally {
    warn.mock.restore();
  }
});

test('token: env primeiro; sem env, o token de anúncios da unidade no banco', () => {
  assert.equal(configDaUnidade('doutor-hernia-parauapebas', {}, 'TOKEN_DO_BANCO').token, 'TOKEN_DO_BANCO');
  assert.equal(configDaUnidade('doutor-hernia-parauapebas', { META_ADS_TOKEN_PARAUAPEBAS: 'TOKEN_ENV' }, 'TOKEN_DO_BANCO').token, 'TOKEN_ENV');
  assert.equal(configDaUnidade('doutor-hernia-parauapebas', {}, null).token, null);
});

/**
 * Conversa importada da Kommo como o importador a grava: etiqueta historico + kommo_lead_id + kommo_importado_em + `kommo_capi_inicial` (os eventos que o ESTADO IMPORTADO
 * já alcança, calculados pelo exportador com `eventosAlcancados`). `importado` = os atributos NO MOMENTO da importação; `attrs` = os de agora.
 */
const IMP_KOMMO = unix('2026-11-10T12:00:00Z');
const daKommo = (id: number, aberto: boolean, importado: Record<string, unknown>, extra: Record<string, unknown>, attrs: Record<string, unknown> = importado) => ({
  ...bruta(id, attrs),
  labels: ['historico'],
  additional_attributes: { kommo_lead_id: id, kommo_importado_em: IMP_KOMMO, kommo_aberto: aberto, kommo_capi_inicial: eventosAlcancados(importado) },
  ...extra,
});
const ARQUIVADA = { status: 'resolved', last_activity_at: IMP_KOMMO - 86_400 };
const ACORDADA = { status: 'open', last_activity_at: unix('2026-11-16T15:05:00Z') };
const idsEnviados = (t: { enviados: Array<{ evento: Record<string, any> }> }) => t.enviados.map((e) => e.evento.event_id);

test('histórico da Kommo ARQUIVADO que ACORDA (o paciente volta por anúncio) NÃO manda o estado antigo à Meta — só o que a equipe marcar DEPOIS', async () => {
  const casos = {
    30: { aberto: false, attrs: { funil: 'Comercial', etapa: 'Fechou', fechou_tratamento: true } }, // Purchase de meses atrás
    31: { aberto: true, attrs: { funil: 'Comercial', etapa: 'Compareceu', situacao_consulta: 'Atendido', data_consulta: '2026-10-20' } }, // InitiateCheckout
    32: { aberto: true, attrs: { funil: 'Comercial', etapa: 'Agendado', situacao_consulta: 'Agendado', data_consulta: '2026-10-27' } }, // AddToCart de consulta passada
  } as const;
  const como = (extra: Record<string, unknown>, mudou: Record<number, Record<string, unknown>> = {}) => [bruta(1, {}), ...Object.entries(casos).map(([id, c]) => daKommo(Number(id), c.aberto, c.attrs, extra, { ...c.attrs, ...(mudou[Number(id)] ?? {}) }))];
  const t = montar({ conversas: como(ARQUIVADA), cliques: { 30: CLIQUE, 31: CLIQUE, 32: CLIQUE } });
  await t.ciclo('seco', T0);
  await t.ciclo('ligado', min(10));
  assert.equal(t.enviados.length, 0, 'arquivo: o CAPI nem olha');
  t.estado.conversas = como(ACORDADA); // o paciente volta clicando num anúncio; a equipe NÃO mexeu em nada
  await t.ciclo('ligado', min(20));
  await t.ciclo('ligado', min(30));
  await t.ciclo('ligado', min(40));
  assert.deepEqual(idsEnviados(t), [], 'Purchase, InitiateCheckout e AddToCart que vieram do cartão da Kommo são «inicial» e NUNCA vão');
  t.estado.conversas = como(ACORDADA, { 31: { etapa: 'Agendado', situacao_consulta: 'Agendado', data_consulta: '2026-12-02' } }); // a equipe marca Agendado DEPOIS
  await t.ciclo('ligado', min(50));
  assert.deepEqual(idsEnviados(t), ['chatwoot-31-AddToCart']);
});

test('histórico da Kommo: a equipe mexe ANTES do 1º ciclo do CAPI — a conversão real vai; o estado importado não', async () => {
  const importado = { funil: 'Comercial', etapa: 'Fechou', fechou_tratamento: true }; // GANHO de meses atrás: Purchase é «inicial»
  const agora = { funil: 'Comercial', etapa: 'Agendado', situacao_consulta: 'Agendado', data_consulta: '2026-12-02', fechou_tratamento: true }; // e a equipe já marcou Agendado
  const t = montar({ conversas: [bruta(1, {})], cliques: { 50: CLIQUE } });
  await t.ciclo('seco', T0);
  t.estado.conversas = [bruta(1, {}), daKommo(50, false, importado, ACORDADA, agora)];
  await t.ciclo('ligado', min(10));
  assert.deepEqual(idsEnviados(t), ['chatwoot-50-AddToCart'], 'só o AddToCart novo; o Purchase do cartão importado fica de fora');
});

test('histórico da Kommo: corrida entre duas cópias do servidor e falha no meio do ciclo NÃO deixam passar o estado importado (decisão sem marca, sem ciclo, sem cópia)', async () => {
  const importado = { funil: 'Comercial', etapa: 'Compareceu', situacao_consulta: 'Atendido', fechou_tratamento: true }; // InitiateCheckout + Purchase
  // corrida: dois ciclos ao mesmo tempo (a cópia que perde a gravação do «visto» segue para o próximo ciclo)
  const t = montar({ conversas: [bruta(1, {})], cliques: { 41: CLIQUE } });
  await t.ciclo('seco', T0);
  t.estado.conversas = [bruta(1, {}), daKommo(41, true, importado, ACORDADA)];
  await Promise.all([t.ciclo('ligado', min(10)), t.ciclo('ligado', min(10))]);
  await t.ciclo('ligado', min(20));
  assert.deepEqual(idsEnviados(t), [], 'corrida: 0 enviados');
  // falha no meio: o banco cai na gravação do 1º «visto»; o ciclo seguinte decide igual
  const t2 = montar({ conversas: [bruta(1, {})], cliques: { 41: CLIQUE } });
  await t2.ciclo('seco', T0);
  t2.estado.conversas = [bruta(1, {}), daKommo(41, true, importado, ACORDADA)];
  const orig = t2.deps.armazem.registrar.bind(t2.deps.armazem);
  let falhou = false;
  t2.deps.armazem.registrar = async (l: any) => { if (String(l.regra).startsWith('capi-visto:') && !falhou) { falhou = true; throw new Error('banco caiu'); } return orig(l); };
  const r1 = await t2.ciclo('ligado', min(10));
  await t2.ciclo('ligado', min(20));
  assert.ok(r1.falhas >= 1);
  assert.deepEqual(idsEnviados(t2), [], 'falha no meio: 0 enviados');
});

test('histórico da Kommo que NASCE VIVO (AGENDADO com consulta futura): o AddToCart do cartão importado não vai; o que a equipe fizer depois, sim', async () => {
  const importado = { funil: 'Comercial', etapa: 'Agendado', situacao_consulta: 'Agendado', data_consulta: '2099-01-10' };
  const t = montar({ conversas: [bruta(1, {})], cliques: { 40: CLIQUE } });
  await t.ciclo('seco', T0);
  t.estado.conversas = [bruta(1, {}), daKommo(40, true, importado, ARQUIVADA)]; // nasce resolvida, intacta e VIVA por consulta de pé
  await t.ciclo('ligado', min(10));
  await t.ciclo('ligado', min(20));
  assert.equal(t.enviados.length, 0, 'AddToCart só porque foi importada assim: não');
  t.estado.conversas = [bruta(1, {}), daKommo(40, true, importado, ACORDADA, { funil: 'Comercial', etapa: 'Compareceu', situacao_consulta: 'Atendido', data_consulta: '2099-01-10' })];
  await t.ciclo('ligado', min(30));
  assert.deepEqual(idsEnviados(t), ['chatwoot-40-InitiateCheckout'], 'o que a conversa alcança DEPOIS conta');
});

test('conversa NÃO importada da Kommo segue igual: a etiqueta historico (Parauapebas) deixa o que já estava como «inicial»; paciente novo manda normalmente', async () => {
  const t = montar({ conversas: [bruta(1, {})], cliques: { 60: CLIQUE, 61: CLIQUE } });
  await t.ciclo('seco', T0);
  t.estado.conversas = [bruta(1, {}), { ...bruta(60, { etapa: 'Agendado' }), labels: ['historico'] }, bruta(61, {})];
  await t.ciclo('ligado', min(10));
  t.estado.conversas = [bruta(1, {}), { ...bruta(60, { etapa: 'Agendado' }), labels: ['historico'] }, bruta(61, { etapa: 'Agendado' })];
  await t.ciclo('ligado', min(20));
  assert.deepEqual(idsEnviados(t), ['chatwoot-61-AddToCart']);
});

test('DOIS ESCRITORES: a linha capi:Purchase que o botão da extensão reivindicou (modo «botao») fecha o evento — o ciclo NÃO manda o 2º Purchase', async () => {
  const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' }), bruta(11, { etapa: 'Novo lead' })], cliques: { 10: CLIQUE, 11: { ctwaClid: 'c11', anuncio: '11' } } });
  await t.ciclo('ligado', T0);
  // o botão «Agendou» (Purchase) mandou a conversa 10 e deixou a linha do CRM
  t.linhas.push({ caixa: CAIXA, conversationId: 10, regra: 'capi:Purchase', chave: 'v1', modo: 'botao', texto: '{}', criadoEm: min(5) });
  t.estado.conversas = [bruta(10, { etapa: 'Fechou', fechou_tratamento: 'sim' }), bruta(11, { etapa: 'Fechou', fechou_tratamento: 'sim' })];
  await t.ciclo('ligado', min(10));
  assert.deepEqual(t.enviados.map((e) => e.evento.event_id), ['chatwoot-11-Purchase'], 'só a conversa 11 sai');
  await t.ciclo('ligado', min(20));
  assert.equal(t.enviados.length, 1);
});

// ── o 0153 de Parauapebas (caixa 10) sem o Kommo: clique do rastreio, dataset por caixa e trava contra evento em dobro ────────────────────

const NUMERO_0153 = '7770001110001';
const WABA_0153 = '7770001112223334';
const CRIADA_EM = new Date(unix('2026-11-01T12:00:00Z') * 1000);
const com0153 = async (corpo: () => Promise<void>) => {
  aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas: [...SEMENTE_PARAUAPEBAS.caixas, { id: 10, tipo: 'cloud', kapsoPhoneNumberId: NUMERO_0153, wabaId: WABA_0153, automacoes: ['chatwoot-capi'] }] }]);
  try {
    await corpo();
  } finally {
    aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  }
};
/** entra na caixa 10 e depois agenda: o ciclo 1 anota, o 2 manda */
async function agendar(t: ReturnType<typeof montar>, modo: 'seco' | 'ligado' = 'ligado', etapa = 'Agendado') {
  await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, modo, T0);
  t.estado.conversas = [bruta(10, { etapa })];
  return cicloDoCapi(t.deps, 10, SLUG, WABA_0153, modo, min(10));
}

test('0153: o dataset da caixa vem de META_DATASET_ID_<UNIDADE>_CAIXA_<id> (o token do CRM não lê a WABA dela) e vence a descoberta pela WABA e o dataset da unidade', async () => {
  const env = { META_ADS_TOKEN_PARAUAPEBAS: 't', META_DATASET_ID_PARAUAPEBAS: '111', META_DATASET_ID_PARAUAPEBAS_CAIXA_10: ' 222 ', META_DATASET_ID_PARAUAPEBAS_CAIXA_X: '9', META_DATASET_ID_PARAUAPEBAS_CAIXA_11: 'abc' } as unknown as NodeJS.ProcessEnv;
  assert.deepEqual(configDaUnidade(SLUG, env).datasetsPorCaixa, { 10: '222' });
  await com0153(async () => {
    const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' })], cliques: { 10: CLIQUE }, config: { datasetId: '111', datasetsPorCaixa: { 10: '222' } }, dataset: new Error('a Meta não deixou ler a WABA') });
    await agendar(t);
    assert.deepEqual(t.datasets, [], 'nem pergunta à Meta qual é o dataset da WABA');
    assert.equal(t.enviados.length, 1);
    assert.equal(t.enviados[0]!.dataset, '222');
    assert.equal(t.enviados[0]!.evento.user_data.whatsapp_business_account_id, WABA_0153);
  });
});

test('0153: sem clique no Chatwoot nem no Kapso, o clique vem do rastreio do n8n — para o número da caixa e a conversa certos — e o evento sai com ele', async () => {
  await com0153(async () => {
    const pedidos: Array<Record<string, unknown>> = [];
    const t = montar({
      conversas: [bruta(10, { etapa: 'Novo lead' })],
      rastreio: { cliqueDoTelefone: async (a) => (pedidos.push({ ...a }), { ctwaClid: 'clid-do-rastreio', anuncio: '555' }) },
    });
    const r = await agendar(t);
    assert.equal(r.enviados, 1);
    assert.equal(t.enviados[0]!.evento.user_data.ctwa_clid, 'clid-do-rastreio');
    assert.deepEqual(pedidos, [{ telefone: '+5594999990000', numero: NUMERO_0153, conversaCriadaEm: CRIADA_EM, ate: min(10) }]);
    const guardado = t.linhas.find((l) => l.regra === 'capi-clique')!;
    assert.equal(guardado.modo, 'com-clique');
    assert.deepEqual(JSON.parse(guardado.texto), { ctwaClid: 'clid-do-rastreio', anuncio: '555', fonte: 'rastreio' });
  });
});

test('0153: o clique do Chatwoot/Kapso vale primeiro — o rastreio nem é perguntado', async () => {
  await com0153(async () => {
    let perguntou = 0;
    const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' })], cliques: { 10: CLIQUE }, rastreio: { cliqueDoTelefone: async () => (perguntou++, { ctwaClid: 'outro', anuncio: null }) } });
    await agendar(t);
    assert.equal(perguntou, 0);
    assert.equal(t.enviados[0]!.evento.user_data.ctwa_clid, CLIQUE.ctwaClid);
  });
});

test('0153: nenhum clique em lugar nenhum (orgânico) = «sem clique», não manda — a regra de sempre', async () => {
  await com0153(async () => {
    const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' })] });
    const r = await agendar(t);
    assert.equal(r.semClique, 1);
    assert.equal(t.enviados.length, 0);
    assert.equal(t.linhas.find((l) => l.regra === 'capi:AddToCart')!.modo, 'sem-clique');
  });
});

test('0153: «sem clique» gravado na conversa é conferido de novo no rastreio no evento seguinte — o clique que chegou lá depois vale para ele, e o evento que já foi «sem clique» não volta', async () => {
  await com0153(async () => {
    let tem = false;
    const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' })], rastreio: { cliqueDoTelefone: async () => (tem ? { ctwaClid: 'tardio', anuncio: null } : null) } });
    await agendar(t); // Agendado sem clique em lugar nenhum: AddToCart «sem clique», e o clique da conversa fica «sem clique»
    assert.equal(t.linhas.find((l) => l.regra === 'capi-clique')!.modo, 'sem-clique');
    tem = true;
    t.estado.conversas = [bruta(10, { etapa: 'Compareceu' })];
    const r = await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, 'ligado', min(20));
    assert.equal(r.enviados, 1);
    assert.deepEqual(t.enviados.map((e) => [e.evento.event_name, e.evento.user_data.ctwa_clid]), [['InitiateCheckout', 'tardio']]);
    assert.equal(t.linhas.find((l) => l.regra === 'capi:AddToCart')!.modo, 'sem-clique');
  });
});

test('TRAVA: o Kommo já mandou o MESMO evento para a mesma pessoa — o CRM não manda, grava «ja-no-kommo» e não pergunta de novo nos ciclos seguintes', async () => {
  await com0153(async () => {
    const perguntas: Array<Record<string, any>> = [];
    const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' })], cliques: { 10: CLIQUE }, rastreio: { jaMandadoPeloKommo: async (a) => (perguntas.push({ ...a }), a.evento === 'AddToCart' ? 'enviado' : null) } });
    const r = await agendar(t);
    assert.equal(r.duplicadosDoKommo, 1);
    assert.equal(r.enviados, 0);
    assert.equal(t.enviados.length, 0);
    assert.equal(t.linhas.find((l) => l.regra === 'capi:AddToCart')!.modo, 'ja-no-kommo');
    // a janela é de 30 dias para trás a partir de agora, e a pergunta leva o telefone, o clique e o evento
    assert.equal(perguntas.length, 1);
    assert.equal(perguntas[0]!.evento, 'AddToCart');
    assert.equal(perguntas[0]!.telefone, '+5594999990000');
    assert.equal(perguntas[0]!.ctwaClid, CLIQUE.ctwaClid);
    assert.equal(perguntas[0]!.desde.getTime(), min(10).getTime() - 30 * 86_400_000);
    assert.equal(perguntas[0]!.unidade, 'parauapebas', 'a chave da unidade no n8n, não o slug');
    assert.equal(perguntas[0]!.agora.getTime(), min(10).getTime());
    await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, 'ligado', min(20));
    await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, 'ligado', min(30));
    assert.equal(perguntas.length, 1, 'resolvido para sempre: não pergunta de novo');
    // o evento SEGUINTE da mesma pessoa (Compareceu) que o Kommo não mandou, sai normalmente
    t.estado.conversas = [bruta(10, { etapa: 'Compareceu' })];
    await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, 'ligado', min(40));
    assert.deepEqual(t.enviados.map((e) => e.evento.event_name), ['InitiateCheckout']);
  });
});

test('TRAVA: o prazo da trava é configurável (CHATWOOT_CAPI_TRAVA_KOMMO_DIAS) e o ciclo usa o que recebe', async () => {
  const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' })], cliques: { 10: CLIQUE } });
  const desdes: Date[] = [];
  t.deps.rastreio = { jaMandadoPeloKommo: async (a) => (desdes.push(a.desde), null), cliqueDoTelefone: async () => null };
  t.deps.diasDaTravaDoKommo = 7;
  await t.ciclo('ligado', T0);
  t.estado.conversas = [bruta(10, { etapa: 'Agendado' })];
  await t.ciclo('ligado', min(10));
  assert.equal(desdes[0]!.getTime(), min(10).getTime() - 7 * 86_400_000);
});

test('TRAVA: não consegui ler o rastreio — NADA vai à Meta e nenhuma trava é gravada; quando a leitura volta, o evento sai UMA vez', async () => {
  await com0153(async () => {
    let fora = true;
    const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' })], cliques: { 10: CLIQUE }, rastreio: { jaMandadoPeloKommo: async () => { if (fora) throw new Error('banco do rastreio fora'); return null; } } });
    const aviso = mock.method(logger, 'warn', () => undefined);
    try {
      const r = await agendar(t);
      assert.equal(r.falhas, 1);
      assert.equal(t.enviados.length, 0);
      assert.equal(t.linhas.some((l) => l.regra === 'capi:AddToCart'), false, 'sem trava gravada: tenta de novo');
      fora = false;
      await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, 'ligado', min(20));
      await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, 'ligado', min(30));
      assert.deepEqual(t.enviados.map((e) => e.evento.event_id), ['chatwoot-10-AddToCart']);
    } finally {
      aviso.mock.restore();
    }
  });
});

test('TRAVA: sem RASTREIO_DATABASE_URL o ciclo LIGADO não manda (não dá para saber se é duplicado) e avisa UMA vez; o seco segue; com a leitura o evento sai', async () => {
  _limparAvisosParaTeste();
  await com0153(async () => {
    const aviso = mock.method(logger, 'warn', () => undefined);
    try {
      const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' })], cliques: { 10: CLIQUE }, rastreio: null });
      const r = await agendar(t);
      await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, 'ligado', min(20));
      assert.equal(r.interrompido, 'sem rastreio');
      assert.equal(t.enviados.length, 0);
      assert.equal(t.linhas.some((l) => l.regra === 'capi:AddToCart'), false);
      assert.equal(aviso.mock.calls.filter((c) => String(c.arguments[1]).includes('RASTREIO_DATABASE_URL')).length, 1);
      // o seco não chama a Meta e segue registrando
      const r2 = await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, 'seco', min(30));
      assert.equal(r2.seco, 1);
      // a leitura voltou
      t.deps.rastreio = { jaMandadoPeloKommo: async () => null, cliqueDoTelefone: async () => null };
      await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, 'ligado', min(40));
      assert.equal(t.enviados.length, 1);
    } finally {
      aviso.mock.restore();
    }
  });
});

test('seco: o que já foi registrado como «enviaria» não repete a pergunta ao rastreio a cada ciclo', async () => {
  await com0153(async () => {
    let perguntas = 0;
    const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' })], cliques: { 10: CLIQUE }, rastreio: { jaMandadoPeloKommo: async () => (perguntas++, null) } });
    await agendar(t, 'seco');
    await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, 'seco', min(20));
    await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, 'seco', min(30));
    assert.equal(perguntas, 1);
  });
});

test('ciclo parado (sem token): não gasta pergunta ao rastreio por evento, e o evento sai depois, já conferido', async () => {
  await com0153(async () => {
    let perguntas = 0;
    const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' }), bruta(11, { etapa: 'Novo lead' })], cliques: { 10: CLIQUE, 11: { ctwaClid: 'c11', anuncio: null } }, config: { token: null }, rastreio: { jaMandadoPeloKommo: async () => (perguntas++, null) } });
    const aviso = mock.method(logger, 'warn', () => undefined);
    try {
      await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, 'ligado', T0);
      t.estado.conversas = [bruta(10, { etapa: 'Agendado' }), bruta(11, { etapa: 'Agendado' })];
      await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, 'ligado', min(10));
      assert.equal(perguntas, 1, 'a 1ª conversa parou o ciclo; a 2ª nem perguntou');
      t.deps.config = () => ({ token: 'TOKEN', datasetId: '9', valorDoFechamento: 3500 });
      await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, 'ligado', min(20));
      assert.equal(t.enviados.length, 2);
    } finally {
      aviso.mock.restore();
    }
  });
});

test('seco também confere o Kommo: o que já foi não aparece como «enviaria»', async () => {
  await com0153(async () => {
    const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' })], cliques: { 10: CLIQUE }, rastreio: { jaMandadoPeloKommo: async () => 'enviado' } });
    const r = await agendar(t, 'seco');
    assert.equal(r.seco, 0);
    assert.equal(r.duplicadosDoKommo, 1);
    assert.equal(t.linhas.some((l) => l.regra === 'capi-seco:AddToCart'), false);
  });
});

test('Purchase do 0153 segue a regra do João: só com «Fechou tratamento» marcado — a etapa Fechou sozinha não vira compra, e nada marca sozinho', async () => {
  await com0153(async () => {
    const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' })], cliques: { 10: CLIQUE } });
    await agendar(t, 'ligado', 'Fechou');
    assert.equal(t.enviados.some((e) => e.evento.event_name === 'Purchase'), false);
    t.estado.conversas = [bruta(10, { etapa: 'Fechou', fechou_tratamento: 'sim' })];
    await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, 'ligado', min(20));
    assert.deepEqual(t.enviados.filter((e) => e.evento.event_name === 'Purchase').map((e) => e.evento.event_id), ['chatwoot-10-Purchase']);
  });
});

test('varrerCapi: sem RASTREIO_DATABASE_URL no ambiente passa rastreio null ao ciclo; com a porta injetada, passa a porta e o prazo da trava', async () => {
  const antes = process.env.CHATWOOT_CAPI_SLUGS;
  process.env.CHATWOOT_CAPI_SLUGS = SLUG;
  try {
    const vistos: Array<{ rastreio: unknown; dias: unknown }> = [];
    const env = { CHATWOOT_API_TOKEN: 'tk', CHATWOOT_CONTA_ID: '1', CHATWOOT_URL: 'https://crm.exemplo.test', CHATWOOT_CAPI_TRAVA_KOMMO_DIAS: '14' } as unknown as NodeJS.ProcessEnv;
    const ctx = criarContextoChatwoot(contaChatwootDoAmbiente(env)!);
    const ciclo = (async (deps: DepsDoCapi) => void vistos.push({ rastreio: deps.rastreio, dias: deps.diasDaTravaDoKommo })) as never;
    const porta = { jaMandadoPeloKommo: async () => null, cliqueDoTelefone: async () => null };
    await varrerCapi(ctx, { armazem: {} as never, meta: {} as never, tokens: new Map(), e: env, ciclo });
    await varrerCapi(ctx, { armazem: {} as never, meta: {} as never, tokens: new Map(), e: env, ciclo, rastreio: porta });
    assert.deepEqual(vistos.map((v) => v.rastreio), [null, porta]);
    assert.deepEqual(vistos.map((v) => v.dias), [14, 14]);
  } finally {
    if (antes === undefined) delete process.env.CHATWOOT_CAPI_SLUGS;
    else process.env.CHATWOOT_CAPI_SLUGS = antes;
  }
});

test('TRAVA: o n8n ainda vai mandar/refazer (falhou há pouco, ou reservado) — o CRM ESPERA sem gravar nada; se ele desistir, o CRM manda; se mandar, vira «ja-no-kommo»', async () => {
  await com0153(async () => {
    let situacao: 'enviado' | 'pendente' | null = 'pendente';
    const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' })], cliques: { 10: CLIQUE }, rastreio: { jaMandadoPeloKommo: async () => situacao } });
    const r = await agendar(t);
    assert.equal(r.adiadosPeloKommo, 1);
    assert.equal(t.enviados.length, 0);
    assert.equal(t.linhas.some((l) => l.regra === 'capi:AddToCart'), false, 'nenhuma decisão gravada');
    await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, 'ligado', min(20));
    assert.equal(t.enviados.length, 0);
    situacao = null; // o n8n desistiu (passou das 24 h) ou a execução morreu
    await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, 'ligado', min(30));
    assert.deepEqual(t.enviados.map((e) => e.evento.event_id), ['chatwoot-10-AddToCart']);
    // e o caso em que o n8n manda de fato: fica resolvido para sempre
    const u = montar({ conversas: [bruta(10, { etapa: 'Novo lead' })], cliques: { 10: CLIQUE }, rastreio: { jaMandadoPeloKommo: async () => situacao } });
    situacao = 'pendente';
    await agendar(u);
    situacao = 'enviado';
    const r2 = await cicloDoCapi(u.deps, 10, SLUG, WABA_0153, 'ligado', min(20));
    assert.equal(r2.duplicadosDoKommo, 1);
    assert.equal(u.linhas.find((l) => l.regra === 'capi:AddToCart')!.modo, 'ja-no-kommo');
    assert.equal(u.enviados.length, 0);
  });
});

test('0153: o clique achado depois, no «sem clique» guardado, SUBSTITUI o «sem clique»: a conversa passa a ter um clique só para todos os eventos', async () => {
  await com0153(async () => {
    let clid = 'primeiro';
    const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' })], rastreio: { cliqueDoTelefone: async () => (clid ? { ctwaClid: clid, anuncio: null } : null) } });
    clid = '';
    await agendar(t); // AddToCart sem clique
    clid = 'primeiro';
    t.estado.conversas = [bruta(10, { etapa: 'Compareceu' })];
    await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, 'ligado', min(20));
    clid = 'segundo'; // outro clique aparece depois no rastreio
    t.estado.conversas = [bruta(10, { etapa: 'Fechou', fechou_tratamento: 'sim' })];
    await cicloDoCapi(t.deps, 10, SLUG, WABA_0153, 'ligado', min(30));
    assert.deepEqual(t.enviados.map((e) => [e.evento.event_name, e.evento.user_data.ctwa_clid]), [['InitiateCheckout', 'primeiro'], ['Purchase', 'primeiro']]);
    assert.equal(t.linhas.filter((l) => l.regra === 'capi-clique').length, 1);
    assert.equal(t.linhas.find((l) => l.regra === 'capi-clique')!.modo, 'com-clique');
  });
});

test('o aviso de «sem dataset» da caixa de WABA própria diz qual variável por caixa usar', async () => {
  await com0153(async () => {
    _limparAvisosParaTeste();
    const aviso = mock.method(logger, 'warn', () => undefined);
    try {
      const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' })], cliques: { 10: CLIQUE }, dataset: null });
      await agendar(t);
      assert.match(aviso.mock.calls.map((c) => String(c.arguments[1])).join('\n'), /META_DATASET_ID_PARAUAPEBAS_CAIXA_10/);
    } finally {
      aviso.mock.restore();
    }
  });
});

// ── a MESMA PESSOA em duas caixas (cartão único): o evento sai UMA vez, pela IDENTIDADE do fechamento (a marca da cópia), não por janela de tempo ──────────

import { ATRIBUTO_COPIOU, ATRIBUTO_DE, ATRIBUTO_EM } from './chatwoot-cartao-unico-copia.js';
const OUTRA_CAIXA = 10;
/** a caixa 10 (o 0153) entra na configuração da unidade durante o teste, como em produção */
function comDuasCaixas(corpo: () => Promise<void>): () => Promise<void> {
  return async () => {
    _esquecerCopiasDecididas(); // a memória de decisões definitivas é do processo: cada teste começa limpo
    aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas: [...SEMENTE_PARAUAPEBAS.caixas, { id: OUTRA_CAIXA, tipo: 'cloud', wabaId: '7770001112223334' }, { id: 11, tipo: 'cloud', wabaId: '7770001112223335' }] }]);
    try {
      await corpo();
    } finally {
      aplicarConfigs([SEMENTE_PARAUAPEBAS]);
    }
  };
}
const dia = (n: number) => new Date(T0.getTime() + n * 86_400_000);
/** a conversa recebeu estes campos por cópia do cartão único (a marca `cartao_unico_copiou`) */
const copiou = (campos: Record<string, string>) => ({ [ATRIBUTO_COPIOU]: JSON.stringify(campos) });
/** … e de QUAL conversa cada campo veio (cartao_unico_de) */
const copiouDe = (campos: Record<string, string>, de: number, em?: Date) => ({
  ...copiou(campos),
  [ATRIBUTO_DE]: JSON.stringify(Object.fromEntries(Object.keys(campos).map((k) => [k, de]))),
  ...(em ? { [ATRIBUTO_EM]: JSON.stringify(Object.fromEntries(Object.keys(campos).map((k) => [k, em.toISOString()]))) } : {}),
});
const FECHOU = { etapa: 'Pós-consulta', fechou_tratamento: 'sim' };
const compras = (t: { enviados: Array<{ evento: Record<string, any> }> }) => t.enviados.filter((e) => e.evento.event_name === 'Purchase').map((e) => e.evento.event_id);

async function doisNumeros(c: { pessoas?: Record<number, number[] | Error>; modo?: 'ligado' | 'seco' } = {}) {
  const t = montar({ conversas: [], cliques: { 10: CLIQUE, 20: { ctwaClid: 'ARAk-clid-2', anuncio: '120210000000002' } }, pessoas: c.pessoas ?? { 500: [10, 20] } });
  const modo = c.modo ?? 'ligado';
  const ciclo = (caixa: number, quando: Date) => cicloDoCapi(t.deps, caixa, SLUG, WABA, modo, quando);
  // 1ª varredura das duas caixas: as conversas nascem sem evento (nada é «inicial»)
  t.estado.conversas = [bruta(10, { etapa: 'Novo lead' }, { contato: 500 })];
  await ciclo(CAIXA, T0);
  t.estado.conversas = [bruta(20, { etapa: 'Novo lead' }, { contato: 500 })];
  await ciclo(OUTRA_CAIXA, T0);
  return { t, ciclo };
}

test('o event_id continua por CONVERSA (o fechamento novo da outra conversa não colide com o antigo); um evento só sai uma vez por conversa', comDuasCaixas(async () => {
  const { t, ciclo } = await doisNumeros();
  t.estado.conversas = [bruta(10, FECHOU, { contato: 500 })];
  await ciclo(CAIXA, dia(1));
  assert.deepEqual(compras(t), ['chatwoot-10-Purchase']);
  await ciclo(CAIXA, dia(2));
  assert.equal(compras(t).length, 1);
}));

test('SENIOR A — 2º tratamento marcado por uma PESSOA na outra conversa, dentro de 30 dias: a Purchase NOVA sai (identidade do fechamento, não janela)', comDuasCaixas(async () => {
  const { t, ciclo } = await doisNumeros();
  t.estado.conversas = [bruta(10, FECHOU, { contato: 500 })];
  await ciclo(CAIXA, dia(1));
  t.estado.conversas = [bruta(20, FECHOU, { contato: 500 })]; // sem marca de cópia: foi a menina que marcou
  await ciclo(OUTRA_CAIXA, dia(20));
  assert.deepEqual(compras(t), ['chatwoot-10-Purchase', 'chatwoot-20-Purchase']);
}));

test('SENIOR B — o MESMO tratamento copiado para a outra conversa NUNCA é reenviado, com 40 ou 400 dias', comDuasCaixas(async () => {
  const { t, ciclo } = await doisNumeros();
  t.estado.conversas = [bruta(10, FECHOU, { contato: 500 })];
  await ciclo(CAIXA, dia(1));
  t.estado.conversas = [bruta(20, { ...FECHOU, ...copiou({ etapa: 'Pós-consulta', fechou_tratamento: 'sim' }) }, { contato: 500 })];
  const r = await ciclo(OUTRA_CAIXA, dia(40));
  await ciclo(OUTRA_CAIXA, dia(400));
  assert.deepEqual(compras(t), ['chatwoot-10-Purchase'], 'uma Purchase só');
  assert.equal(r.deCopia, 1);
  assert.equal(r.enviados, 0);
  assert.ok(!t.linhas.some((l) => l.conversationId === 20 && l.regra === 'capi:Purchase'), 'não grava linha: se alguém mudar o campo depois, vale como de origem');
}));

test('SENIOR C — o botão do CRM já mandou a Purchase na 1ª conversa: a 2ª não manda de novo (com ou sem a marca de cópia)', comDuasCaixas(async () => {
  for (const marca of [{}, copiou({ fechou_tratamento: 'sim' })]) {
    const { t, ciclo } = await doisNumeros();
    t.linhas.push({ caixa: CAIXA, conversationId: 10, regra: 'capi:Purchase', chave: 'v1', modo: 'botao', texto: '', criadoEm: dia(1) });
    t.estado.conversas = [bruta(20, { ...FECHOU, ...marca }, { contato: 500 })];
    await ciclo(OUTRA_CAIXA, dia(40));
    assert.deepEqual(compras(t), [], JSON.stringify(marca));
  }
}));

test('SENIOR D — a irmã era INICIAL: SEM marca o comportamento é o de hoje (a conversa agenda de verdade e o AddToCart sai); a cópia (com marca, sem data) nunca sai', comDuasCaixas(async () => {
  {
    const { t, ciclo } = await doisNumeros();
    t.linhas.push({ caixa: CAIXA, conversationId: 10, regra: 'capi-visto:AddToCart', chave: 'v1', modo: 'inicial', texto: '', criadoEm: T0 });
    t.estado.conversas = [bruta(20, { etapa: 'Agendado' }, { contato: 500 })];
    await ciclo(OUTRA_CAIXA, dia(20));
    assert.deepEqual(t.enviados.map((e) => e.evento.event_id), ['chatwoot-20-AddToCart'], 'a irmã inicial não apaga o AddToCart real (igual a hoje)');
  }
  {
    const { t, ciclo } = await doisNumeros();
    t.linhas.push({ caixa: CAIXA, conversationId: 10, regra: 'capi-visto:Purchase', chave: 'v1', modo: 'inicial', texto: '', criadoEm: T0 });
    t.estado.conversas = [bruta(20, { ...FECHOU, ...copiouDe({ fechou_tratamento: 'sim' }, 10) }, { contato: 500 })];
    await ciclo(OUTRA_CAIXA, dia(5));
    assert.deepEqual(compras(t), [], 'cópia da 1ª junção (sem data) nunca sai');
  }
}));

test('SENIOR E — deploy: o evento já enviado com o event_id ANTIGO («chatwoot-10-AddToCart») não é reenviado, e a cópia dele também não', comDuasCaixas(async () => {
  const { t, ciclo } = await doisNumeros();
  t.linhas.push({ caixa: CAIXA, conversationId: 10, regra: 'capi:AddToCart', chave: 'v1', modo: 'enviado', texto: JSON.stringify({ event_id: 'chatwoot-10-AddToCart' }), criadoEm: T0 });
  t.estado.conversas = [bruta(10, { etapa: 'Agendado' }, { contato: 500 })];
  await ciclo(CAIXA, dia(1));
  t.estado.conversas = [bruta(20, { etapa: 'Agendado', ...copiou({ etapa: 'Agendado' }) }, { contato: 500 })];
  await ciclo(OUTRA_CAIXA, dia(1));
  await ciclo(CAIXA, dia(30));
  assert.equal(t.enviados.length, 0);
}));

test('por CAMPO: etapa copiada + «fechou tratamento» marcado pela menina na mesma conversa = só a Purchase sai (o AddToCart já nasceu na outra)', comDuasCaixas(async () => {
  const { t, ciclo } = await doisNumeros();
  t.estado.conversas = [bruta(20, { etapa: 'Agendado', fechou_tratamento: 'sim', ...copiou({ etapa: 'Agendado' }) }, { contato: 500 })];
  const r = await ciclo(OUTRA_CAIXA, dia(2));
  assert.deepEqual(t.enviados.map((e) => e.evento.event_name), ['Purchase']);
  assert.equal(r.deCopia, 1);
}));

test('o campo copiado que a menina MUDOU depois deixa de ser cópia: o evento vale como de origem', comDuasCaixas(async () => {
  const { t, ciclo } = await doisNumeros();
  t.estado.conversas = [bruta(20, { etapa: 'Agendado', ...copiou({ etapa: 'Agendado' }) }, { contato: 500 })];
  await ciclo(OUTRA_CAIXA, dia(1));
  assert.equal(t.enviados.length, 0);
  t.estado.conversas = [bruta(20, { etapa: 'Compareceu', ...copiou({ etapa: 'Agendado' }) }, { contato: 500 })]; // a menina mudou a etapa
  await ciclo(OUTRA_CAIXA, dia(2));
  assert.deepEqual(t.enviados.map((e) => e.evento.event_name), ['InitiateCheckout']);
}));

test('campos do evento: de onde cada evento nasce; é «de cópia» se ALGUM campo que o gera veio por cópia (compara o EVENTO, não o valor)', () => {
  assert.deepEqual(camposDoEvento('AddToCart', { etapa: 'Confirmado' }), ['etapa']);
  assert.deepEqual(camposDoEvento('InitiateCheckout', { etapa: 'Compareceu', situacao_consulta: 'Atendido' }), ['etapa', 'situacao_consulta']);
  assert.deepEqual(camposDoEvento('Purchase', { fechou_tratamento: 'sim' }), ['fechou_tratamento']);
  assert.deepEqual(camposDoEvento('Purchase', { fechou_tratamento: 'não' }), []);
  const attrs = { etapa: 'Compareceu', situacao_consulta: 'Atendido' };
  assert.equal(eventoDeCopia('InitiateCheckout', { attrs, camposDeCopiaDoCartaoUnico: ['etapa'] }), true, 'a etapa copiada já gerou o InitiateCheckout; a situação Atendido é o mesmo atendimento');
  assert.equal(eventoDeCopia('InitiateCheckout', { attrs, camposDeCopiaDoCartaoUnico: [] }), false);
  assert.equal(eventoDeCopia('Purchase', { attrs: {}, camposDeCopiaDoCartaoUnico: ['etapa'] }), false);
});

test('não conseguir ler as conversas da pessoa = NÃO manda e não grava nada (tenta no próximo ciclo)', comDuasCaixas(async () => {
  const { t, ciclo } = await doisNumeros({ pessoas: { 500: new Error('Chatwoot fora') } });
  t.estado.conversas = [bruta(10, { etapa: 'Agendado' }, { contato: 500 })];
  const r = await ciclo(CAIXA, dia(1));
  assert.equal(r.enviados, 0);
  assert.equal(r.falhas, 1);
  assert.equal(t.enviados.length, 0);
  assert.ok(!t.linhas.some((l) => l.regra === 'capi:AddToCart'), 'nada gravado: o próximo ciclo decide de novo');
}));

test('seco: evento já contabilizado pelo botão na conversa irmã vira «ja-pela-pessoa», sem «enviaria», e não repete a conferência', comDuasCaixas(async () => {
  const { t, ciclo } = await doisNumeros({ modo: 'seco' });
  t.linhas.push({ caixa: CAIXA, conversationId: 10, regra: 'capi:AddToCart', chave: 'v1', modo: 'botao', texto: '', criadoEm: T0 });
  t.estado.conversas = [bruta(20, { etapa: 'Agendado' }, { contato: 500 })];
  const r = await ciclo(OUTRA_CAIXA, dia(1));
  assert.equal(r.seco, 0);
  assert.equal(r.duplicadosDaPessoa, 1);
  const r2 = await ciclo(OUTRA_CAIXA, dia(2));
  assert.equal(r2.duplicadosDaPessoa, 0);
  assert.equal(t.enviados.length, 0);
}));

test('linha de OUTRA caixa/conta (mesmo id de conversa em caixa que não é desta unidade) não bloqueia', comDuasCaixas(async () => {
  const { t, ciclo } = await doisNumeros();
  t.linhas.push({ caixa: 999, conversationId: 20, regra: 'capi:AddToCart', chave: 'v1', modo: 'botao', texto: '', criadoEm: T0 });
  t.estado.conversas = [bruta(10, { etapa: 'Agendado' }, { contato: 500 })];
  assert.equal((await ciclo(CAIXA, dia(1))).enviados, 1);
}));

test('conversa sem contato e sem as portas da pessoa: tudo como era', async () => {
  const t = montar({ conversas: [bruta(10, { etapa: 'Novo lead' })], cliques: { 10: CLIQUE } });
  await t.ciclo('ligado', T0);
  t.estado.conversas = [bruta(10, { etapa: 'Agendado' })];
  await t.ciclo('ligado', min(10));
  assert.equal(t.enviados[0]!.evento.event_id, 'chatwoot-10-AddToCart');
});

// ── EXCEÇÃO (decisão do João, 14/12): a origem do campo copiado não tem clique e nunca poderá mandar → o evento sai pela conversa COM clique, uma vez só por fechamento ──────────────────

/** a cópia chegou no dia 1 (a data em que o cartão único VIU a mudança na origem) */
const FECHOU_POR_COPIA = (de: number, em: Date | null = dia(1)) => ({ ...FECHOU, ...copiouDe({ etapa: 'Pós-consulta', fechou_tratamento: 'sim' }, de, em ?? undefined) });
/** conversa 10 (caixa 3) é a ORIGEM e não tem clique (o 5883); 20 (caixa 10) e 30 (caixa 11) têm clique de anúncio */
async function trio() {
  const t = montar({ conversas: [], cliques: { 20: { ctwaClid: 'ARAk-clid-2', anuncio: '120210000000002' }, 30: { ctwaClid: 'ARAk-clid-3', anuncio: '120210000000003' } }, pessoas: { 500: [10, 20, 30] } });
  const ciclo = (caixa: number, quando: Date) => cicloDoCapi(t.deps, caixa, SLUG, WABA, 'ligado', quando);
  for (const [conv, caixa] of [[10, CAIXA], [20, OUTRA_CAIXA], [30, 11]] as const) {
    t.estado.conversas = [bruta(conv, { etapa: 'Novo lead' }, { contato: 500 })];
    await ciclo(caixa, T0);
  }
  return { t, ciclo };
}

test('EXCEÇÃO — a origem (sem clique) já foi processada: a Purchase copiada SAI pela conversa com clique, e uma vez só em ciclos seguintes', comDuasCaixas(async () => {
  const { t, ciclo } = await trio();
  t.estado.conversas = [bruta(10, FECHOU, { contato: 500 })];
  const ro = await ciclo(CAIXA, dia(1)); // a origem: sem clique
  assert.equal(ro.semClique, 1);
  t.estado.conversas = [bruta(20, FECHOU_POR_COPIA(10), { contato: 500 })];
  const r = await ciclo(OUTRA_CAIXA, dia(1));
  assert.equal(r.enviados, 1);
  assert.equal(r.porCopia, 1);
  assert.deepEqual(compras(t), ['chatwoot-20-Purchase']);
  assert.ok(t.linhas.some((l) => l.conversationId === 20 && l.regra === 'capi:Purchase' && l.texto.includes('"porCopiaDe":10}')));
  await ciclo(OUTRA_CAIXA, dia(2));
  await ciclo(CAIXA, dia(3));
  assert.equal(compras(t).length, 1);
}));

test('EXCEÇÃO — a origem AINDA não foi processada: espera (nada sai, nada é gravado) e sai depois que ela vira «sem clique»', comDuasCaixas(async () => {
  const { t, ciclo } = await trio();
  t.estado.conversas = [bruta(20, FECHOU_POR_COPIA(10), { contato: 500 })];
  const r = await ciclo(OUTRA_CAIXA, dia(1));
  assert.equal(r.aguardandoOrigem, 1);
  assert.equal(t.enviados.length, 0);
  assert.ok(!t.linhas.some((l) => l.conversationId === 20 && l.regra === 'capi:Purchase'));
  t.estado.conversas = [bruta(10, FECHOU, { contato: 500 })];
  await ciclo(CAIXA, dia(1));
  t.estado.conversas = [bruta(20, FECHOU_POR_COPIA(10), { contato: 500 })];
  assert.equal((await ciclo(OUTRA_CAIXA, dia(2))).enviados, 1);
}));

test('EXCEÇÃO — a origem TEM clique e mandou: a cópia não sai (o evento foi vivido lá)', comDuasCaixas(async () => {
  const { t, ciclo } = await trio();
  t.estado.cliques[10] = { ctwaClid: 'ARAk-clid-1', anuncio: '120210000000001' };
  t.estado.conversas = [bruta(10, FECHOU, { contato: 500 })];
  assert.equal((await ciclo(CAIXA, dia(1))).enviados, 1);
  t.estado.conversas = [bruta(20, FECHOU_POR_COPIA(10), { contato: 500 })];
  const r = await ciclo(OUTRA_CAIXA, dia(5));
  assert.equal(r.enviados, 0);
  assert.deepEqual(compras(t), ['chatwoot-10-Purchase']);
}));

test('EXCEÇÃO — a origem ganha clique DEPOIS de já ter virado «sem clique»: ela não manda (a linha dela resolve para sempre), então não há duas', comDuasCaixas(async () => {
  const { t, ciclo } = await trio();
  t.estado.conversas = [bruta(10, FECHOU, { contato: 500 })];
  await ciclo(CAIXA, dia(1));
  t.estado.conversas = [bruta(20, FECHOU_POR_COPIA(10), { contato: 500 })];
  await ciclo(OUTRA_CAIXA, dia(1));
  t.estado.cliques[10] = { ctwaClid: 'ARAk-clid-1', anuncio: '120210000000001' }; // o clique chega tarde
  t.estado.conversas = [bruta(10, FECHOU, { contato: 500 })];
  await ciclo(CAIXA, dia(2));
  await ciclo(CAIXA, dia(30));
  assert.deepEqual(compras(t), ['chatwoot-20-Purchase']);
}));

test('EXCEÇÃO — 3 conversas: a origem sem clique e DUAS cópias com clique mandam UMA Purchase só', comDuasCaixas(async () => {
  const { t, ciclo } = await trio();
  t.estado.conversas = [bruta(10, FECHOU, { contato: 500 })];
  await ciclo(CAIXA, dia(1));
  t.estado.conversas = [bruta(20, FECHOU_POR_COPIA(10), { contato: 500 })];
  await ciclo(OUTRA_CAIXA, dia(1));
  t.estado.conversas = [bruta(30, FECHOU_POR_COPIA(10), { contato: 500 })];
  const r = await ciclo(11, dia(1));
  assert.equal(r.enviados, 0);
  assert.equal(r.deCopia, 1);
  assert.deepEqual(compras(t), ['chatwoot-20-Purchase']);
}));

test('EXCEÇÃO — inicial NUNCA sai: a origem era estado antigo (capi-visto inicial); a cópia não vai, nem pela exceção', comDuasCaixas(async () => {
  const { t, ciclo } = await trio();
  t.linhas.push({ caixa: CAIXA, conversationId: 10, regra: 'capi-visto:Purchase', chave: 'v1', modo: 'inicial', texto: '', criadoEm: T0 });
  t.linhas.push({ caixa: CAIXA, conversationId: 10, regra: 'capi:Purchase', chave: 'v1', modo: 'sem-clique', texto: '', criadoEm: T0 });
  t.estado.conversas = [bruta(20, FECHOU_POR_COPIA(10), { contato: 500 })];
  await ciclo(OUTRA_CAIXA, dia(5));
  assert.deepEqual(compras(t), []);
}));

test('EXCEÇÃO — a origem fica numa caixa FORA do CAPI da unidade (nunca terá ciclo): a cópia sai sem esperar; campos de origens diferentes ou sem origem conhecida: não sai', comDuasCaixas(async () => {
  const { t, ciclo } = await trio();
  t.estado.conversas = [bruta(20, FECHOU_POR_COPIA(40), { contato: 500 })];
  t.deps.chat.conversasDaPessoa = async () => [{ id: 40, caixa: 99 }, { id: 20, caixa: OUTRA_CAIXA }];
  assert.equal((await ciclo(OUTRA_CAIXA, dia(1))).enviados, 1);
  // InitiateCheckout com a etapa de uma origem e a situação de outra: sem prova de uma origem só, não sai
  t.estado.conversas = [bruta(20, { etapa: 'Compareceu', situacao_consulta: 'Atendido', ...copiou({ etapa: 'Compareceu', situacao_consulta: 'Atendido' }), [ATRIBUTO_DE]: JSON.stringify({ etapa: 40, situacao_consulta: 10 }) }, { contato: 500 })];
  const r = await ciclo(OUTRA_CAIXA, dia(2));
  assert.equal(r.enviados, 0);
  assert.equal(r.deCopia, 1);
  // marca antiga, sem o campo de origem: nunca sai
  t.estado.conversas = [bruta(20, { etapa: 'Agendado', ...copiou({ etapa: 'Agendado' }) }, { contato: 500 })];
  assert.equal((await ciclo(OUTRA_CAIXA, dia(3))).enviados, 0);
}));

// ── REPROVAÇÃO 14/12 (senior): data da cópia, mesma consulta ≡ mesmo evento, sem capi-visto para cópia, sem consulta eterna ───────────────────────────────────

const AGENDADO = { etapa: 'Agendado' };
const mkCopia = (attrs: Record<string, unknown>, de: number, campos: string[], em?: Date) => ({ ...attrs, ...copiouDe(Object.fromEntries(campos.map((k) => [k, String(attrs[k])])), de, em) });

test('SEM DATA não manda: o estado antigo copiado na 1ª junção (o fechamento antigo da caixa 2) nunca vira Purchase de agora, nem pela exceção', comDuasCaixas(async () => {
  const { t, ciclo } = await trio();
  t.estado.conversas = [bruta(10, FECHOU, { contato: 500 })];
  await ciclo(CAIXA, dia(1)); // a origem ficou «sem clique»
  t.estado.conversas = [bruta(20, FECHOU_POR_COPIA(10, null), { contato: 500 })]; // marca sem data
  const r = await ciclo(OUTRA_CAIXA, dia(2));
  assert.deepEqual(compras(t), []);
  assert.equal(r.deCopia, 1);
}));

test('data da cópia velha demais (fora da janela de 7 dias da Meta): não manda', comDuasCaixas(async () => {
  const { t, ciclo } = await trio();
  t.estado.conversas = [bruta(10, FECHOU, { contato: 500 })];
  await ciclo(CAIXA, dia(1));
  t.estado.conversas = [bruta(20, FECHOU_POR_COPIA(10, dia(1)), { contato: 500 })];
  await ciclo(OUTRA_CAIXA, dia(12));
  assert.deepEqual(compras(t), []);
}));

test('a exceção manda com a DATA da mudança na origem (event_time), não a de quando o worker viu', comDuasCaixas(async () => {
  const { t, ciclo } = await trio();
  t.estado.conversas = [bruta(10, FECHOU, { contato: 500 })];
  await ciclo(CAIXA, dia(2));
  t.estado.conversas = [bruta(20, FECHOU_POR_COPIA(10, dia(2)), { contato: 500 })];
  await ciclo(OUTRA_CAIXA, dia(3));
  assert.equal(t.enviados.length, 1);
  assert.equal(t.enviados[0]!.evento.event_time, Math.floor(dia(2).getTime() / 1000));
}));

test('SENIOR F — copiou Agendado e a menina pôs Confirmado: é a MESMA consulta, não é outro AddToCart (A mandou: sai 1)', comDuasCaixas(async () => {
  const { t, ciclo } = await doisNumeros();
  t.estado.conversas = [bruta(10, AGENDADO, { contato: 500 })];
  await ciclo(CAIXA, dia(1));
  const copiado = mkCopia(AGENDADO, 10, ['etapa'], dia(1));
  t.estado.conversas = [bruta(20, copiado, { contato: 500 })];
  await ciclo(OUTRA_CAIXA, dia(1));
  t.estado.conversas = [bruta(20, { ...copiado, etapa: 'Confirmado' }, { contato: 500 })];
  await ciclo(OUTRA_CAIXA, dia(2));
  assert.equal(t.enviados.filter((e) => e.evento.event_name === 'AddToCart').length, 1);
}));

test('SENIOR G — copiou a etapa Compareceu e a agenda escreveu Atendido na própria conversa: é o MESMO atendimento (A mandou: sai 1)', comDuasCaixas(async () => {
  const { t, ciclo } = await doisNumeros();
  t.estado.conversas = [bruta(10, { etapa: 'Compareceu' }, { contato: 500 })];
  await ciclo(CAIXA, dia(1));
  t.estado.conversas = [bruta(20, { ...mkCopia({ etapa: 'Compareceu' }, 10, ['etapa'], dia(1)), situacao_consulta: 'Atendido' }, { contato: 500 })];
  await ciclo(OUTRA_CAIXA, dia(1));
  assert.equal(t.enviados.filter((e) => e.evento.event_name === 'InitiateCheckout').length, 1);
}));

test('SENIOR H — recebeu a cópia (Agendado) no dia 1 e teve uma consulta NOVA de origem no dia 20: o AddToCart da consulta nova SAI (a cópia não queimou o evento: sem capi-visto para cópia)', comDuasCaixas(async () => {
  const { t, ciclo } = await doisNumeros();
  t.estado.conversas = [bruta(10, AGENDADO, { contato: 500 })];
  await ciclo(CAIXA, dia(1));
  t.estado.conversas = [bruta(20, mkCopia(AGENDADO, 10, ['etapa'], dia(1)), { contato: 500 })];
  await ciclo(OUTRA_CAIXA, dia(1));
  assert.ok(!t.linhas.some((l) => l.conversationId === 20 && l.regra === 'capi-visto:AddToCart'), 'evento de cópia não grava capi-visto');
  t.estado.conversas = [bruta(20, { etapa: 'Perdido' }, { contato: 500 })];
  await ciclo(OUTRA_CAIXA, dia(5));
  t.estado.conversas = [bruta(20, AGENDADO, { contato: 500 })]; // consulta NOVA, sem marca: de origem
  await ciclo(OUTRA_CAIXA, dia(20));
  assert.deepEqual(t.enviados.filter((e) => e.evento.event_name === 'AddToCart').map((e) => e.evento.event_id), ['chatwoot-10-AddToCart', 'chatwoot-20-AddToCart']);
}));

test('campo copiado que a menina MUDOU: mesma consulta (Agendado → Confirmado) segue cópia e não manda; consulta NOVA (outro evento) volta a valer e manda', comDuasCaixas(async () => {
  const { t, ciclo } = await doisNumeros();
  t.estado.conversas = [bruta(10, AGENDADO, { contato: 500 })];
  await ciclo(CAIXA, dia(1));
  const copiado = mkCopia(AGENDADO, 10, ['etapa'], dia(1));
  t.estado.conversas = [bruta(20, { ...copiado, etapa: 'Confirmado' }, { contato: 500 })];
  await ciclo(OUTRA_CAIXA, dia(2));
  assert.equal(t.enviados.filter((e) => e.evento.event_name === 'AddToCart').length, 1, 'mesma consulta: só o AddToCart da origem');
  t.estado.conversas = [bruta(20, { ...copiado, etapa: 'Compareceu' }, { contato: 500 })];
  await ciclo(OUTRA_CAIXA, dia(3));
  assert.deepEqual(t.enviados.map((e) => e.evento.event_name), ['AddToCart', 'InitiateCheckout'], 'foi outra etapa: o evento novo vale como de origem');
}));

test('HOJE sem marcas: a irmã inicial NÃO apaga o evento real; sem a marca do cartão único o CAPI é o de hoje', comDuasCaixas(async () => {
  const { t, ciclo } = await doisNumeros();
  t.linhas.push({ caixa: CAIXA, conversationId: 10, regra: 'capi-visto:AddToCart', chave: 'v1', modo: 'inicial', texto: '', criadoEm: T0 });
  t.estado.conversas = [bruta(20, AGENDADO, { contato: 500 })];
  assert.equal((await ciclo(OUTRA_CAIXA, dia(20))).enviados, 1);
}));

test('evento de cópia bloqueado para sempre NÃO consulta o Chatwoot de novo a cada ciclo', comDuasCaixas(async () => {
  const { t, ciclo } = await trio();
  t.estado.cliques[10] = { ctwaClid: 'ARAk-clid-1', anuncio: '120210000000001' }; // a origem TEM clique: ela manda, e a cópia é definitivamente bloqueada
  t.estado.conversas = [bruta(10, FECHOU, { contato: 500 })];
  await ciclo(CAIXA, dia(1));
  let leituras = 0;
  const original = t.deps.chat.conversasDaPessoa!;
  t.deps.chat.conversasDaPessoa = async (c) => {
    leituras++;
    return original(c);
  };
  t.estado.conversas = [bruta(20, FECHOU_POR_COPIA(10), { contato: 500 })];
  for (let i = 0; i < 6; i++) await ciclo(OUTRA_CAIXA, dia(2 + i * 0.01));
  assert.equal(leituras, 1, 'uma consulta só; as outras decisões vêm da memória');
  assert.deepEqual(compras(t), ['chatwoot-10-Purchase']);
}));

test('NÃO É LEAD (etiqueta nao-lead/curriculo/interno): chega em Agendado e nada vai para a Meta (nem lê o clique)', async () => {
  const comEtiqueta = (id: number, etapa: string, labels: string[]) => ({ ...bruta(id, { etapa }), labels });
  const t = montar({ conversas: [comEtiqueta(10, 'Novo lead', ['nao-lead']), comEtiqueta(11, 'Novo lead', ['curriculo']), comEtiqueta(12, 'Novo lead', ['interno'])], cliques: { 10: CLIQUE, 11: CLIQUE, 12: CLIQUE } });
  await t.ciclo('ligado', T0);
  t.estado.conversas = [comEtiqueta(10, 'Agendado', ['nao-lead']), comEtiqueta(11, 'Agendado', ['curriculo']), comEtiqueta(12, 'Agendado', ['interno'])];
  const r = await t.ciclo('ligado', min(10));
  assert.equal(r.enviados, 0);
  assert.equal(t.enviados.length, 0);
  assert.deepEqual(t.buscasDeClique, [], 'nem lê o clique do anúncio');
});
