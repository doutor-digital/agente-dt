// Automação `chatwoot-organiza-cartao` (30/12): preenche SÓ campo vazio do cartão da conversa do CRM, com a frase do paciente. CRM e IA de mentira; dados fictícios.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { decidirCartao, lerResposta, oQueDesfazer, SERIA_FRIO, SEM_RELATO, type Entrada } from './chatwoot-organiza-cartao-regras.js';
import { organizarUnidade, motivoParaNaoTocar, gravarNaConversa, ATIVIDADE_NOVA, estadoDoOrganiza, _zerarRecuoDoOrganizaParaTeste, ID_ORGANIZA_CARTAO, type Portas } from './chatwoot-organiza-cartao.js';
import { estadoDoAmbiente } from './automacoes-estado.js';
import { eventosAlcancados } from './chatwoot-capi.js';
import { verificarCatalogo } from './automacoes.js';
import { aplicarConfigs, SEMENTE_PARAUAPEBAS } from './chatwoot-unidades.js';
import { UNIDADES_DO_ORGANIZA_CARTAO } from './automacoes.js';
import type { ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import type { Registro } from './organizacao-ia-worker.js';
import type { FalaDaConversa } from './sugestao-motivo.js';

const ANUNCIO = 'Olá! Tenho hérnia de disco e gostaria de agendar uma consulta!';
const P = (texto: string): FalaDaConversa => ({ autor: 'PACIENTE', texto });
const C = (texto: string): FalaDaConversa => ({ autor: 'EQUIPE', texto });

const leitura = (o: Record<string, unknown>) => lerResposta(JSON.stringify(o))!;
const decidir = (falas: FalaDaConversa[], o: Record<string, unknown>, mais: Partial<Entrada> = {}) =>
  decidirCartao({ falas, leitura: leitura(o), attrs: {}, contato: {}, fichaEmTratamento: false, hoje: '2026-12-30', ...mais });
const valores = (d: ReturnType<typeof decidirCartao>) => Object.fromEntries(d.achados.map((a) => [a.campo, a.valor]));

test('o texto pronto do anúncio não prova dor, queixa nem pedido de horário', () => {
  const d = decidir([P(ANUNCIO), C('Olá! Onde dói?')], {
    dor_tratada: 'sim', trecho_dor: 'Tenho hérnia de disco', queixa: 'hérnia de disco', trecho_queixa: 'Tenho hérnia de disco',
    pediu_horario: 'sim', trecho_horario: 'gostaria de agendar uma consulta',
  });
  assert.deepEqual(valores(d), {});
  assert.ok(d.pulos.some((p) => p.oQue === 'queixa'));
});

test('dor contada depois da resposta: queixa, cidade, idade e Morno, cada um com a frase', () => {
  const d = decidir([P(ANUNCIO), C('Onde dói?'), P('Sinto dor na lombar. Moro em Imperatriz e tenho 52 anos')], {
    dor_tratada: 'sim', trecho_dor: 'Sinto dor na lombar', queixa: 'dor na lombar', trecho_queixa: 'Sinto dor na lombar',
    cidade: 'Imperatriz', trecho_cidade: 'Moro em Imperatriz', idade: 52, trecho_idade: 'tenho 52 anos',
  });
  assert.deepEqual(valores(d), { cidade: 'Imperatriz', idade: 52, queixa: 'dor na lombar', qualificacao: 'Morno' });
  assert.ok(d.achados.every((a) => a.trecho.length > 0));
});

test('só preenche vazio e nunca rebaixa: o que já está gravado fica', () => {
  const d = decidir([C('oi'), P('Sinto dor na lombar há 2 anos, moro em Balsas, tenho 40 anos')], {
    queixa: 'dor na lombar', trecho_queixa: 'Sinto dor na lombar', dor_tratada: 'sim', trecho_dor: 'Sinto dor na lombar', cidade: 'Balsas', trecho_cidade: 'moro em Balsas', idade: 40, trecho_idade: 'tenho 40 anos',
  }, { attrs: { cidade: 'Açailândia', idade: 41, queixa: 'ciática', qualificacao: 'Quente' } });
  assert.deepEqual(d.achados, []);
});

test('cidade e idade do contato mandam sobre a conversa', () => {
  const d = decidir([C('oi'), P('moro em Balsas')], { cidade: 'Balsas', trecho_cidade: 'moro em Balsas' }, { contato: { cidade: 'Marabá', idade: 33 } });
  assert.deepEqual(valores(d), { cidade: 'Marabá', idade: 33 });
});

test('número de tempo, de dinheiro ou inventado não vira idade', () => {
  for (const [fala, idade] of [['dói há 45 dias', 45], ['paguei 80 reais', 80], ['tenho dor', 50]] as const) {
    assert.equal(valores(decidir([C('oi'), P(fala)], { idade, trecho_idade: fala })).idade, undefined, fala);
  }
});

test('«há 10 anos», hora, dia e valor não são idade; «tenho 52 anos» é', () => {
  const idade = (fala: string, n: number, trecho = fala) => valores(decidir([C('oi'), P(fala)], { idade: n, trecho_idade: trecho })).idade;
  for (const [fala, n] of [['sinto essa dor há 10 anos', 10], ['pode ser às 15', 15], ['dia 10', 10], ['é R$ 80?', 80], ['tenho 3 anos com essa dor', 3]] as const) assert.equal(idade(fala, n), undefined, fala);
  assert.equal(idade('há 10 anos', 10, '10 anos'), undefined, 'trecho cortado não esconde o «há»');
  for (const fala of ['tenho 52 anos', 'minha mãe tem 52 anos', '52', 'idade 52']) assert.equal(idade(fala, 52), 52, fala);
});

test('frase que fala em «mais informações» junto do relato não é apagada', () => {
  const fala = 'Sinto muita dor na lombar, gostaria de mais informações sobre o tratamento';
  const d = decidir([C('oi'), P(fala)], { queixa: 'dor na lombar', trecho_queixa: 'Sinto muita dor na lombar', dor_tratada: 'sim', trecho_dor: 'Sinto muita dor na lombar' });
  assert.deepEqual(valores(d), { queixa: 'dor na lombar', qualificacao: 'Morno' });
});

test('pergunta não é queixa (senão a trava do preço libera o valor na 1ª pergunta) nem Morno', () => {
  for (const fala of ['vocês tratam hérnia de disco?', 'vocês tratam hérnia de disco', 'Bom dia, atende dor na lombar?']) {
    const d = decidir([C('oi'), P(fala)], { queixa: 'hérnia de disco', trecho_queixa: fala, dor_tratada: 'sim', trecho_dor: fala });
    assert.deepEqual(valores(d), {}, fala);
  }
  const d = decidir([C('oi'), P('vocês tratam hérnia de disco?'), P('tenho hérnia de disco')], { queixa: 'hérnia de disco', trecho_queixa: 'tenho hérnia de disco' });
  assert.equal(valores(d).queixa, 'hérnia de disco');
});

test('idade: duração não é idade, e fora de 12 a 110 não entra', () => {
  const idade = (fala: string, n: number) => valores(decidir([C('oi'), P(fala)], { idade: n, trecho_idade: fala })).idade;
  for (const [fala, n] of [['tenho 10 anos sofrendo', 10], ['tenho 5 anos assim', 5], ['tenho 2 anos e meio com dor', 2], ['tenho 15 anos sofrendo', 15], ['tenho 20 anos assim', 20], ['tenho 13 anos e meio com dor', 13], ['11 anos', 11]] as const) {
    assert.equal(idade(fala, n), undefined, fala);
  }
  for (const fala of ['tenho 45 anos', '45 anos']) assert.equal(idade(fala, 45), 45, fala);
});

test('«Não informada» não é queixa', () => {
  const d = decidir([C('oi'), P('Não informada')], { queixa: 'Não informada', trecho_queixa: 'Não informada' });
  assert.equal(valores(d).queixa, undefined);
});

test('Quente: pediu horário, aceitou, ou preço E dia; só preço não', () => {
  const q = (fala: string, o: Record<string, unknown>) => valores(decidir([C('oi'), P(fala)], o)).qualificacao;
  assert.equal(q('Tem horário amanhã?', { pediu_horario: 'sim', trecho_horario: 'Tem horário amanhã' }), 'Quente');
  assert.equal(q('pode marcar sim', { aceitou_agendar: 'sim', trecho_aceite: 'pode marcar sim' }), 'Quente');
  assert.equal(valores(decidir([C('Sente dor?'), P('sim')], { aceitou_agendar: 'sim', trecho_aceite: 'sim', pediu_horario: 'sim', trecho_horario: 'sim' })).qualificacao, undefined);
  assert.equal(q('quanto é? que dia atende?', { perguntou_preco: 'sim', trecho_preco: 'quanto é', perguntou_dia: 'sim', trecho_dia: 'que dia atende' }), 'Quente');
  assert.equal(q('quanto é?', { perguntou_preco: 'sim', trecho_preco: 'quanto é' }), undefined);
  assert.equal(q('quanto é?', { pediu_horario: 'sim', trecho_horario: 'quero marcar sexta' }), undefined, 'frase que o paciente não escreveu');
});

test('recusa, consulta marcada, etapa fechada e tratamento não recebem qualificação', () => {
  const falas = [C('oi'), P('Sinto dor na lombar, mas não quero marcar')];
  const dor = { dor_tratada: 'sim', trecho_dor: 'Sinto dor na lombar' };
  assert.equal(valores(decidir(falas, { ...dor, quer_avaliar: 'nao', trecho_intencao: 'não quero marcar' })).qualificacao, undefined);
  assert.equal(valores(decidir(falas, dor, { attrs: { etapa: 'Agendado' } })).qualificacao, undefined);
  assert.equal(valores(decidir(falas, dor, { attrs: { etapa: 'Perdido' } })).qualificacao, undefined);
  assert.equal(valores(decidir(falas, dor, { fichaEmTratamento: true })).qualificacao, undefined);
});

test('Frio: só curiosidade sem dor nunca é gravado, fica «seria Frio»', () => {
  const falas = [P(ANUNCIO), C('Onde dói?'), P('como funciona o tratamento?')];
  const o = { so_curiosidade: 'sim', trecho_curiosidade: 'como funciona o tratamento' };
  const d = decidir(falas, o);
  assert.deepEqual(d.achados, []);
  assert.deepEqual(d.pulos.map((p) => p.porque), [SERIA_FRIO]);
  // a dor que só existe no texto do anúncio não muda isso; dor que a clínica não trata não é Frio
  assert.equal(decidir(falas, { ...o, dor_tratada: 'sim', trecho_dor: 'Tenho hérnia de disco' }).pulos[0]?.porque, SERIA_FRIO);
  assert.deepEqual(decidir(falas, { ...o, dor_tratada: 'nao', trecho_dor: 'como funciona' }).pulos, []);
});

test('resposta curta como «lombar» não vira Morno e o pulo diz por quê', () => {
  const d = decidir([C('Onde dói?'), P('lombar')], { dor_tratada: 'sim', trecho_dor: 'lombar' });
  assert.deepEqual(d.achados, []);
  assert.deepEqual(d.pulos.map((p) => p.porque), [SEM_RELATO]);
});

// ─── o worker ────────────────────────────────────────────────────────────────────────────────────────────────

const AGORA = new Date('2026-12-30T15:00:00Z');
const UNIT = { id: 'u1', slug: 'doutor-hernia-maraba', name: 'Unidade Teste' } as Unit;
const conversa = (mais: Record<string, unknown> = {}) => ({
  id: 7, inbox_id: 12, status: 'open', labels: [] as string[], last_activity_at: AGORA.getTime() / 1000 - 3600,
  custom_attributes: { etapa: 'Sofia qualifica', origem: 'Meta Ads' } as Record<string, unknown>,
  meta: { sender: { id: 3, name: 'Paciente', phone_number: '+5599900000001', custom_attributes: {} } },
  ...mais,
});
const RESPOSTA = JSON.stringify({ dor_tratada: 'sim', trecho_dor: 'Sinto dor na lombar', queixa: 'dor na lombar', trecho_queixa: 'Sinto dor na lombar' });

function mundo(estado: 'seco' | 'ligado', o: { lista?: any[]; aoReler?: any; registros?: Registro[]; falhaAoGravar?: boolean; semIa?: boolean; faladaEm?: number; resposta?: string; falas?: string } = {}) {
  const gravado: Array<Record<string, unknown>> = [];
  const simulado: any[] = [];
  const registros: Registro[] = [...(o.registros ?? [])];
  let chamadas = 0;
  const c = conversa();
  const p: Portas = {
    agora: () => AGORA,
    estado: () => estado,
    listar: async () => o.lista ?? [c],
    mensagens: async () => [
      { id: 1, message_type: 0, content: ANUNCIO },
      { id: 2, message_type: 1, content: 'Olá! Onde dói?' },
      { id: 3, message_type: 0, content: o.falas ?? 'Sinto dor na lombar', created_at: o.faladaEm },
    ],
    gravar: async (_id, _caixa, montar) => {
      if (o.falhaAoGravar) throw new Error('Chatwoot fora');
      const novos = montar(o.aoReler ?? c);
      if (novos) gravado.push(novos);
    },
    perguntar: async () => {
      chamadas++;
      if (o.semIa) return null;
      return { texto: o.resposta ?? RESPOSTA, entrada: 2000, saida: 300, custoUsd: 0.00035 };
    },
    diario: {
      dosCartoes: async () => [...registros].reverse(),
      chamadasDeIaDesde: async () => registros.filter((r) => r.modelo).length,
      finalDesde: async () => false,
      gravar: async (r) => void registros.push(r),
    },
    simular: (_u, _a, s) => void simulado.push(s),
  };
  return { p, gravado, simulado, registros, chamadas: () => chamadas };
}

beforeEach(() => _zerarRecuoDoOrganizaParaTeste());

test('só no papel: anota antes → depois com a frase e não grava; conversa sem novidade não volta à IA', async () => {
  const m = mundo('seco');
  const r = await organizarUnidade(UNIT, 'durante', m.p);
  assert.equal(r.gravadas, 0);
  assert.deepEqual(m.gravado, []);
  assert.deepEqual(m.simulado.map((s) => [s.alvo, s.valor, s.noCartao]), [['queixa', 'dor na lombar', null], ['qualificacao', 'Morno', null]]);
  assert.match(m.simulado[0].motivo, /Sinto dor na lombar/);
  await organizarUnidade(UNIT, 'durante', m.p);
  assert.equal(m.chamadas(), 1);
});

test('ligado: grava só os campos vazios, e o gravado não alcança evento da Meta', async () => {
  const m = mundo('ligado');
  await organizarUnidade(UNIT, 'durante', m.p);
  assert.deepEqual(m.gravado, [{ queixa: 'dor na lombar', qualificacao: 'Morno' }]);
  for (const etapa of ['Sofia qualifica', 'Agendado', 'Compareceu']) {
    assert.deepEqual(eventosAlcancados({ etapa, ...m.gravado[0], cidade: 'X', idade: 40, qualificacao: 'Quente' }), eventosAlcancados({ etapa }));
  }
});

test('ligado: relê antes de gravar — o que a Sofia ou a equipe gravou no meio fica', async () => {
  const m = mundo('ligado', { aoReler: conversa({ custom_attributes: { etapa: 'Sofia qualifica', queixa: 'ciática', qualificacao: 'Quente' } }) });
  await organizarUnidade(UNIT, 'durante', m.p);
  assert.deepEqual(m.gravado, []);
  assert.equal(m.registros.at(-1)!.resultado, 'pulou');
});

test('ligado: atividade 5 s mais nova que a leitura não grava; a rodada seguinte relê', async () => {
  const c = conversa();
  const m = mundo('ligado', { aoReler: conversa({ last_activity_at: c.last_activity_at + 5 }) });
  await organizarUnidade(UNIT, 'durante', m.p);
  assert.deepEqual(m.gravado, []);
  assert.equal(m.registros.at(-1)!.resultado, 'pulou');
  assert.equal(m.registros.at(-1)!.motivoPulo, ATIVIDADE_NOVA);
  await organizarUnidade(UNIT, 'durante', m.p);
  assert.equal(m.chamadas(), 2);
});

test('mensagem mais nova que a lista guardada: conversa não está parada, não gasta IA', async () => {
  const m = mundo('ligado', { faladaEm: AGORA.getTime() / 1000 - 300 });
  await organizarUnidade(UNIT, 'durante', m.p);
  assert.equal(m.chamadas(), 0);
});

test('gravação: relê e manda o que a conversa tem AGORA mais só as chaves novas', async () => {
  const pedidos: Array<{ metodo: string; corpo: any }> = [];
  const ctx = {
    conta: { url: 'http://crm.teste', conta: 8, token: 't' },
    fetch: async (_url: string, init: any) => {
      pedidos.push({ metodo: init?.method ?? 'GET', corpo: init?.body ? JSON.parse(init.body) : null });
      return new Response(JSON.stringify({ id: 7, custom_attributes: { etapa: 'Agendado', cidade: 'Balsas' } }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
    pendentes: new Map(),
  } as unknown as ContextoChatwoot;
  await gravarNaConversa(ctx, 7, () => ({ queixa: 'dor' }));
  assert.deepEqual(pedidos.map((p) => p.metodo), ['GET', 'POST']);
  // `etapa_origem` é o carimbo que o `chamar` põe em toda gravação do objeto inteiro (a etapa em si não muda)
  const { etapa_origem: _carimbo, ...enviado } = pedidos[1].corpo.custom_attributes;
  assert.deepEqual(enviado, { etapa: 'Agendado', cidade: 'Balsas', queixa: 'dor' });
});

test('IA que falha vai ao diário, conta nos tetos e para em 3 por dia', async () => {
  const m = mundo('ligado', { semIa: true });
  for (let i = 0; i < 6; i++) await organizarUnidade(UNIT, 'durante', m.p);
  assert.equal(m.chamadas(), 3);
  assert.ok(m.registros.every((r) => r.resultado === 'erro' && r.modelo));
});

test('desfazer: limpa só o que ainda é o que a automação gravou', () => {
  const linha = (mudancas: Array<[string, string]>, resultado = 'aplicou') => ({ resultado, plano: { mudancas: mudancas.map(([campo, depois]) => ({ campo, depois })) }, aplicado: { feito: mudancas.map(([c]) => c) } });
  const registros = [linha([['queixa', 'dor na lombar'], ['idade', '52'], ['qualificacao', 'Morno']]), linha([['cidade', 'Balsas']], 'planejou')];
  assert.deepEqual(oQueDesfazer(registros, { queixa: 'dor na lombar', idade: 52, qualificacao: 'Quente', cidade: 'Balsas' }), { limpar: ['queixa', 'idade'], trocados: ['qualificacao'] });
  assert.deepEqual(oQueDesfazer(registros, {}), { limpar: [], trocados: [] });
});

test('conversa ainda quente (menos de 30 min) ou com tudo preenchido não gasta IA', async () => {
  const cheia = conversa({ custom_attributes: { cidade: 'a', idade: 1, queixa: 'b', qualificacao: 'Frio' } });
  const m = mundo('ligado', { lista: [conversa({ last_activity_at: AGORA.getTime() / 1000 - 600 }), cheia] });
  await organizarUnidade(UNIT, 'durante', m.p);
  assert.equal(m.chamadas(), 0);
});

test('falha ao gravar deixa linha de erro: conta no teto e para em 3 por dia', async () => {
  const m = mundo('ligado', { falhaAoGravar: true });
  for (let i = 0; i < 6; i++) await organizarUnidade(UNIT, 'durante', m.p);
  assert.equal(m.chamadas(), 3);
});

test('não toca onde a gravação faria outro caminho mexer em etiqueta ou pausa', () => {
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  const na3 = (mais: Record<string, unknown>) => motivoParaNaoTocar(conversa({ inbox_id: 3, ...mais }), undefined, AGORA);
  assert.equal(na3({}), null);
  assert.equal(na3({ labels: ['ia-pausada'] }), null, 'pausada e aberta: gravar não tira a pausa');
  assert.ok(na3({ labels: ['nao-lead'] }));
  assert.match(na3({ labels: ['ia-pausada'], status: 'resolved' })!, /pausada/);
  assert.match(na3({ labels: ['perdido-outra-cidade'] })!, /Perdido/);
  assert.match(na3({ status: 'resolved', custom_attributes: {} })!, /falta-etapa/);
});

test('Frio no worker: nada gravado, o diário registra «seria Frio» e o «só no papel» anota', async () => {
  for (const estado of ['ligado', 'seco'] as const) {
    _zerarRecuoDoOrganizaParaTeste();
    const m = mundo(estado, { resposta: JSON.stringify({ so_curiosidade: 'sim', trecho_curiosidade: 'como funciona o tratamento' }), falas: 'como funciona o tratamento?' });
    await organizarUnidade(UNIT, 'final', m.p);
    assert.deepEqual(m.gravado, []);
    assert.equal(m.registros.at(-1)!.motivoPulo, SERIA_FRIO);
    assert.deepEqual(m.simulado.map((x) => [x.acao, x.valor]), estado === 'seco' ? [['pularia', 'Frio']] : []);
  }
});

test('catálogo: só Parauapebas e as 7; Trauma, Salto e unidade qualquer ficam fora, mesmo ligadas no .env', () => {
  assert.deepEqual(verificarCatalogo(), []);
  assert.equal(UNIDADES_DO_ORGANIZA_CARTAO.length, 8);
  assert.equal(estadoDoAmbiente('doutor-hernia-parauapebas', '', ID_ORGANIZA_CARTAO), 'desligado');
  process.env.CHATWOOT_ORGANIZA_CARTAO_SLUGS = '*';
  try {
    for (const slug of ['instituto-trauma', 'doutor-hernia-salto', 'clinica-teste']) assert.equal(estadoDoOrganiza(slug), 'desligado', slug);
    assert.equal(estadoDoOrganiza('doutor-hernia-maraba'), 'ligado');
  } finally {
    delete process.env.CHATWOOT_ORGANIZA_CARTAO_SLUGS;
  }
});
