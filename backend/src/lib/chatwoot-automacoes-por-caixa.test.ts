/**
 * Automações POR CAIXA. A caixa nova (o 0153) nasce SÓ com a Sofia e o contexto por paciente: régua, rotinas, alertas, CAPI, vigia, demora, tarefas, avisos,
 * disparos e agenda não rodam nela — nem em «só no papel». As caixas de sempre (sem lista) ficam IGUAIS. Números e ids abaixo são inventados.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  aplicarConfigs,
  AUTOMACOES_POR_CAIXA,
  automacaoNaCaixa,
  automacoesDaCaixa,
  caixasCloudDaAutomacao,
  caixasDaAutomacao,
  CAIXAS_CAPI,
  CAIXAS_CLOUD,
  CAIXAS_REGUA,
  configDaLinha,
  GERENTE_DA_CAIXA,
  listasDasCaixas,
  META_AGENDAMENTOS_POR_CAIXA,
  numerosDoKapsoConfigurados,
  SEMENTE_PARAUAPEBAS,
  type ConfigChatwootUnidade,
  type LinhaDoBanco,
} from './chatwoot-unidades.js';
import { AUTOMACOES } from './automacoes.js';
import { mensagemDoPaciente } from './chatwoot-ia.js';
import { ETIQUETA_PAUSA, eventoDePausa, eventoDeReativacao } from './chatwoot-pausa.js';
import { ETIQUETA_SOFIA_ATENDENDO, eventoDeAtendimento } from './chatwoot-sofia-atendendo.js';
import { mensagemParaConsultar } from './kapso-referral.js';

const SLUG = SEMENTE_PARAUAPEBAS.slug;
const NUMERO_ANUNCIOS = '5550001112223334';
const WABA_ANUNCIOS = '7770001112223334';

const comLista = (automacoes: readonly string[] | null): ConfigChatwootUnidade => ({
  ...SEMENTE_PARAUAPEBAS,
  caixas: [...SEMENTE_PARAUAPEBAS.caixas, { id: 10, tipo: 'cloud', kapsoPhoneNumberId: NUMERO_ANUNCIOS, wabaId: WABA_ANUNCIOS, ...(automacoes ? { automacoes } : {}) }],
});
const SO_SOFIA = ['chatwoot-ia', 'chatwoot-contexto-paciente'] as const;

afterEach(() => aplicarConfigs([SEMENTE_PARAUAPEBAS]));

const copia = () => ({ regua: { ...CAIXAS_REGUA } as Record<number, string>, cloud: [...CAIXAS_CLOUD].sort((a, b) => a - b), capi: JSON.parse(JSON.stringify(CAIXAS_CAPI)) as Record<number, unknown> });

test('sem lista: as caixas 2, 3 e 4 ficam IGUAIS, byte a byte (com ou sem a caixa 10 ao lado)', () => {
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  const antes = copia();
  assert.equal(JSON.stringify(antes.regua), JSON.stringify({ 2: SLUG, 3: SLUG }));
  assert.deepEqual(antes.cloud, [3]);
  // o mapa por automação das caixas sem lista é EXATAMENTE o mapa de sempre, para qualquer automação
  for (const id of ['chatwoot-regua', 'chatwoot-ia', 'chatwoot-capi', 'qualquer-coisa']) assert.deepEqual(caixasDaAutomacao(id), antes.regua, id);
  assert.deepEqual([...caixasCloudDaAutomacao('chatwoot-origem')], [3]);
  assert.equal(automacaoNaCaixa(3, 'chatwoot-regua'), true, 'caixa 3 (NULL) roda tudo');
  assert.equal(automacaoNaCaixa(2, 'chatwoot-demora'), true);
  assert.equal(automacaoNaCaixa(4, 'chatwoot-regua'), false, 'histórico não fala com paciente');
  assert.equal(automacaoNaCaixa(999, 'chatwoot-ia'), false, 'caixa de ninguém');
  assert.equal(automacoesDaCaixa(3), null);

  aplicarConfigs([comLista(SO_SOFIA)]);
  const depois = copia();
  for (const caixa of [2, 3]) {
    assert.equal(depois.regua[caixa], antes.regua[caixa], `régua ${caixa}`);
    assert.deepEqual(depois.capi[caixa], antes.capi[caixa], `capi ${caixa}`);
  }
  assert.ok(depois.cloud.includes(3));
});

test('caixa 10 com a lista {Sofia, contexto}: fora de régua, rotinas, alertas, CAPI, vigia, demora, tarefas, avisos, disparos e agenda', () => {
  aplicarConfigs([comLista(SO_SOFIA)]);
  // os mapas que TODOS os workers e telas leem não têm a caixa 10
  assert.equal(CAIXAS_REGUA[10], undefined, 'régua, rotinas, alertas, vigia, demora, tarefas, agenda, disparos, avisos');
  assert.equal(CAIXAS_CLOUD.has(10), false);
  assert.equal(CAIXAS_CAPI[10], undefined, 'CAPI');
  // a Sofia e o contexto, sim
  assert.equal(caixasDaAutomacao('chatwoot-ia')[10], SLUG);
  assert.equal(automacaoNaCaixa(10, 'chatwoot-contexto-paciente'), true);
  // NENHUMA outra automação do catálogo roda na caixa 10
  const rodam = AUTOMACOES.map((a) => a.id).filter((id) => automacaoNaCaixa(10, id));
  assert.deepEqual(rodam.sort(), [...SO_SOFIA].sort());
  assert.deepEqual(automacoesDaCaixa(10), [...SO_SOFIA]);
  // o número do 0153 segue na lista da mídia e do referral (a Sofia precisa ler o áudio do paciente): ser «restrita» não tira o número
  assert.ok(numerosDoKapsoConfigurados().includes(NUMERO_ANUNCIOS));
});

test('a lista só liga o que está nela: --com chatwoot-capi põe a caixa no CAPI (WABA própria) e em mais nada', () => {
  aplicarConfigs([comLista([...SO_SOFIA, 'chatwoot-capi'])]);
  assert.deepEqual(CAIXAS_CAPI[10], { slug: SLUG, waba: WABA_ANUNCIOS, propria: true });
  assert.equal(CAIXAS_REGUA[10], undefined);
  assert.equal(CAIXAS_CLOUD.has(10), false);
  assert.deepEqual(caixasDaAutomacao('chatwoot-regua')[10], undefined);
  // id fora de AUTOMACOES_POR_CAIXA na lista não liga nada (o ponto de entrada não olha a lista)
  aplicarConfigs([comLista([...SO_SOFIA, 'chatwoot-regua'])]);
  assert.equal(CAIXAS_REGUA[10], undefined, 'régua não está entre as que a lista consegue ligar');
  assert.ok(!(AUTOMACOES_POR_CAIXA as readonly string[]).includes('chatwoot-regua'));
});

test('chatwoot-demora-equipe na lista: a caixa 10 ganha SÓ os avisos de demora à equipe; a chave `chatwoot-demora` (da unidade) e todo o resto seguem fora dela', () => {
  aplicarConfigs([comLista([...SO_SOFIA, 'chatwoot-demora-equipe'])]);
  assert.equal(automacaoNaCaixa(10, 'chatwoot-demora-equipe'), true);
  assert.equal(automacaoNaCaixa(10, 'chatwoot-demora'), false, 'a chave da unidade não vale na caixa com lista');
  assert.equal(CAIXAS_REGUA[10], undefined, 'continua fora do mapa que a régua, o vigia, as tarefas e a menção leem');
  assert.equal(CAIXAS_CLOUD.has(10), false);
  const rodam = AUTOMACOES.map((a) => a.id).filter((id) => automacaoNaCaixa(10, id));
  assert.deepEqual(rodam.sort(), [...SO_SOFIA, 'chatwoot-demora-equipe'].sort());
  const a = AUTOMACOES.find((x) => x.id === 'chatwoot-demora-equipe')!;
  assert.deepEqual([a.temSeco, a.exigeSecoAntes, a.quandoVazio, a.risco], [true, true, 'desligado', 'manda-mensagem'], 'nasce desligada, tem seco, só passa a ligado vindo do seco');
  // a lista de ANTES (sem o item) deixa tudo como estava
  aplicarConfigs([comLista(SO_SOFIA)]);
  assert.equal(automacaoNaCaixa(10, 'chatwoot-demora-equipe'), false);
});

test('as automações que a lista consegue ligar existem no catálogo', () => {
  const ids = new Set(AUTOMACOES.map((a) => a.id));
  for (const id of AUTOMACOES_POR_CAIXA) assert.ok(ids.has(id), `${id} não está no catálogo`);
});

test('lista vazia = nada roda na caixa (nem a Sofia); coluna NULL = tudo roda', () => {
  aplicarConfigs([comLista([])]);
  assert.deepEqual(rodamNa(10), []);
  aplicarConfigs([comLista(null)]);
  assert.equal(CAIXAS_REGUA[10], SLUG, 'sem lista, a caixa 10 seria como a 3: TUDO roda (é por isso que o script grava a lista)');
  assert.ok(rodamNa(10).length === AUTOMACOES.length);
});
const rodamNa = (caixa: number) => AUTOMACOES.map((a) => a.id).filter((id) => automacaoNaCaixa(caixa, id));

test('do banco: coluna NULL não muda nada; lista vira lista; lixo na lista é descartado (nunca derruba a unidade)', () => {
  const base = { ...SEMENTE_PARAUAPEBAS, unitId: 'u1', unit: { slug: SLUG } } as unknown as LinhaDoBanco;
  const l: LinhaDoBanco = {
    ...base,
    caixas: [
      { caixaId: 3, tipo: 'cloud', instanciaEvolution: null, automacoes: null },
      { caixaId: 10, tipo: 'cloud', instanciaEvolution: null, automacoes: ['chatwoot-ia', ' chatwoot-contexto-paciente ', 'chatwoot-ia', 'X Y', '', '../../etc'] as string[] },
      { caixaId: 11, tipo: 'cloud', instanciaEvolution: null },
    ],
  };
  const c = configDaLinha(l);
  assert.deepEqual(c.caixas[0], { id: 3, tipo: 'cloud', instanciaEvolution: null }, 'NULL: idêntica à de antes (sem a chave)');
  assert.deepEqual(c.caixas[1]!.automacoes, ['chatwoot-ia', 'chatwoot-contexto-paciente']);
  assert.ok(!('automacoes' in c.caixas[2]!));
});

// ── os pontos de entrada da Sofia respeitam a lista ───────────────────────────────────────────────

const msg = (caixa: number) => ({ event: 'message_created', message_type: 'incoming', private: false, id: 77, conversation: { id: 500, inbox_id: caixa }, sender: { id: 9 } });

test('a Sofia atende na caixa 10 SÓ se a lista tem chatwoot-ia; na 3 atende sempre', () => {
  aplicarConfigs([comLista(SO_SOFIA)]);
  assert.equal(mensagemDoPaciente(msg(10))?.slug, SLUG);
  assert.equal(mensagemDoPaciente(msg(3))?.slug, SLUG);
  aplicarConfigs([comLista(['chatwoot-contexto-paciente'])]);
  assert.equal(mensagemDoPaciente(msg(10)), null, 'sem chatwoot-ia na lista a Sofia não atende');
  assert.equal(mensagemDoPaciente(msg(3))?.slug, SLUG);
});

test('pausar quando a equipe responde, reativar ao resolver e «Sofia atendendo» acompanham a Sofia na caixa 10', () => {
  const resposta = (caixa: number) => ({ event: 'message_created', message_type: 'outgoing', private: false, conversation: { id: 500, inbox_id: caixa }, sender: { id: 11, type: 'user', name: 'Ana' } });
  const resolvida = (caixa: number) => ({ event: 'conversation_updated', status: 'resolved', id: 500, inbox_id: caixa, labels: [ETIQUETA_PAUSA], changed_attributes: [{ status: { previous_value: 'open', current_value: 'resolved' } }] });
  const atendendo = (caixa: number) => ({ event: 'conversation_updated', status: 'open', id: 500, inbox_id: caixa, labels: [ETIQUETA_SOFIA_ATENDENDO] });
  aplicarConfigs([comLista(SO_SOFIA)]);
  assert.equal(eventoDePausa(resposta(10))?.conversa, 500);
  assert.equal(eventoDeReativacao(resolvida(10))?.conversa, 500);
  assert.equal(eventoDeAtendimento(atendendo(10), undefined, { recolherSempre: true })?.conversa, 500);
  // sem a Sofia na lista, nada disso acontece na caixa 10 (e a 3 não muda)
  aplicarConfigs([comLista(['chatwoot-capi'])]);
  assert.equal(eventoDePausa(resposta(10)), null);
  assert.equal(eventoDeReativacao(resolvida(10)), null);
  assert.equal(eventoDeAtendimento(atendendo(10), undefined, { recolherSempre: true }), null);
  assert.equal(eventoDePausa(resposta(3))?.conversa, 500);
});

test('anúncio/origem (referral do Kapso) na caixa 10 só com chatwoot-origem na lista', () => {
  const corpo = { event: 'message_created', message_type: 'incoming', private: false, source_id: 'wamid.ABCDEFGHIJKLMNOP', conversation: { id: 500, inbox_id: 10 }, sender: { id: 9 } };
  aplicarConfigs([comLista(SO_SOFIA)]);
  assert.equal(mensagemParaConsultar(corpo, caixasCloudDaAutomacao('chatwoot-origem')), null);
  aplicarConfigs([comLista([...SO_SOFIA, 'chatwoot-origem'])]);
  assert.equal(mensagemParaConsultar(corpo, caixasCloudDaAutomacao('chatwoot-origem'))?.caixa, 10);
});

// ── os workers que varrem caixas ───────────────────────────────────────────────────────────────

test('o CAPI e a agenda varrem as caixas do mapa: a 10 (só Sofia) não é varrida; a 3 continua; a 10 entra na agenda quando a lista dela cita `chatwoot-agenda`', async () => {
  const { criarContextoChatwoot, contaChatwootDoAmbiente } = await import('../mcp-remoto/chatwoot.js');
  const { _semearParaTeste, _esquecerOBancoParaTeste } = await import('./automacoes-estado.js');
  const { varrerCapi } = await import('./chatwoot-capi.js');
  const { varrerAgenda } = await import('./chatwoot-agenda.js');
  const ENV = { CHATWOOT_API_TOKEN: 'tk-do-ambiente', CHATWOOT_CONTA_ID: '1', CHATWOOT_URL: 'https://crm.exemplo.test' } as NodeJS.ProcessEnv;
  const ctx = criarContextoChatwoot(contaChatwootDoAmbiente(ENV));
  try {
    _semearParaTeste([
      { slug: SLUG, automacao: 'chatwoot-capi', estado: 'ligado' },
      { slug: SLUG, automacao: 'chatwoot-agenda', estado: 'ligado' },
    ]);
    aplicarConfigs([comLista(SO_SOFIA)]);
    const caixasCapi: number[] = [];
    await varrerCapi(ctx, { armazem: {} as never, meta: {} as never, tokens: new Map(), e: ENV, ciclo: (async (_d: unknown, caixa: number) => void caixasCapi.push(caixa)) as never });
    assert.deepEqual(caixasCapi, [3]);
    const caixasAgenda: number[] = [];
    await varrerAgenda(ctx, (async (_c: unknown, caixa: number) => void caixasAgenda.push(caixa)) as never, { ...ENV, CHATWOOT_AGENDA_SLUGS: SLUG });
    assert.deepEqual(caixasAgenda.sort((a, b) => a - b), [2, 3]);
    // com o CAPI listado, a 10 entra no CAPI (e continua fora da agenda)
    aplicarConfigs([comLista([...SO_SOFIA, 'chatwoot-capi'])]);
    caixasCapi.length = 0;
    caixasAgenda.length = 0;
    await varrerCapi(ctx, { armazem: {} as never, meta: {} as never, tokens: new Map(), e: ENV, ciclo: (async (_d: unknown, caixa: number) => void caixasCapi.push(caixa)) as never });
    await varrerAgenda(ctx, (async (_c: unknown, caixa: number) => void caixasAgenda.push(caixa)) as never, { ...ENV, CHATWOOT_AGENDA_SLUGS: SLUG });
    assert.deepEqual(caixasCapi.sort((a, b) => a - b), [3, 10]);
    assert.deepEqual(caixasAgenda.sort((a, b) => a - b), [2, 3]);
    // com a agenda listada (11/12/2026, o 0153: o cartão ficava sem data e hora da consulta marcada na franquia), a 10 entra na agenda — e o CAPI volta a não vê-la
    aplicarConfigs([comLista([...SO_SOFIA, 'chatwoot-agenda'])]);
    caixasCapi.length = 0;
    caixasAgenda.length = 0;
    await varrerCapi(ctx, { armazem: {} as never, meta: {} as never, tokens: new Map(), e: ENV, ciclo: (async (_d: unknown, caixa: number) => void caixasCapi.push(caixa)) as never });
    await varrerAgenda(ctx, (async (_c: unknown, caixa: number) => void caixasAgenda.push(caixa)) as never, { ...ENV, CHATWOOT_AGENDA_SLUGS: SLUG });
    assert.deepEqual(caixasCapi, [3]);
    assert.deepEqual(caixasAgenda.sort((a, b) => a - b), [2, 3, 10]);
    // a agenda desligada na unidade: nenhuma caixa, nem a que lista
    caixasAgenda.length = 0;
    _semearParaTeste([{ slug: SLUG, automacao: 'chatwoot-agenda', estado: 'desligado' }]);
    await varrerAgenda(ctx, (async (_c: unknown, caixa: number) => void caixasAgenda.push(caixa)) as never, ENV);
    assert.deepEqual(caixasAgenda, []);
  } finally {
    _esquecerOBancoParaTeste();
  }
});

// ── a trava de auditoria: ninguém passa a varrer caixas sem decidir como a lista vale ──────────────────

/**
 * Todo arquivo que lê `CAIXAS_REGUA`, `CAIXAS_CLOUD` ou `CAIXAS_CAPI` está aqui, CONFERIDO: a caixa com lista de automações fica FORA desses mapas (default: não roda);
 * só entra nos pontos que pedem `caixasDaAutomacao(<id>)`/`automacaoNaCaixa`. Se este teste falhar porque apareceu um arquivo novo, ele varre caixas: decida se a caixa
 * restrita deve (ou não) entrar nele e ponha o arquivo aqui. Se falhar porque um arquivo SUMIU da lista, atualize-a.
 */
const CONFERIDOS = [
  // fora da caixa com lista (os mapas não a trazem): workers e robôs
  'lib/caixa-vigia-envio.ts', // aviso de envio parado
  'lib/caixa-vigia.ts', // vigia
  'lib/chatwoot-capi.ts', // CAPI: CAIXAS_CAPI só traz a caixa com lista se `chatwoot-capi` está nela
  'lib/chatwoot-cartao-unico.ts', // cartão único: só as TRAVAS leem CAIXAS_CAPI/CAIXAS_REGUA (a unidade com CAPI ou régua ligados numa caixa do grupo roda só no papel); as caixas do grupo vêm de `automacaoNaCaixa`
  'lib/chatwoot-conversa-do-lembrete.ts', // abre a conversa de quem tem consulta e não tem: só a caixa Cloud que a régua varre (caixa com lista sem a régua fica de fora, como a régua)
  'lib/chatwoot-convite-whatsapp.ts', // convite ao WhatsApp / origem do texto pronto
  'lib/chatwoot-etiquetas.ts', // botão «Perdido»
  'lib/chatwoot-regua-worker.ts', // régua, rotinas, alertas internos
  'lib/chatwoot-resolver.ts', // resolver sem etapa
  'lib/crm-avisos-conteudo/aviso.ts', // avisos pelo conteúdo
  'lib/crm-avisos-conteudo/fila.ts',
  'lib/crm-demora-worker.ts', // demora, menção
  'lib/crm-tarefas/ciclo.ts', // tarefas
  'lib/disparo/chatwoot/onda.ts', // disparos
  'lib/disparo/chatwoot/porto.ts',
  'lib/robos-estado.ts', // tela «Robôs»
  'lib/revisao-diaria-worker.ts', // revisão diária das mensagens automáticas (#665, piloto, desligada): lê só as caixas dos mapas; a caixa com lista fica sem revisão
  // telas e extensão (a pessoa abre a conversa; não é robô): a caixa com lista não aparece nelas até listar
  'controllers/aprendizados.controller.ts',
  'controllers/assistente.controller.ts',
  'controllers/disparos.controller.ts',
  'controllers/extensao.controller.ts',
  'controllers/funil.controller.ts',
  'controllers/robos.controller.ts',
  'controllers/tarefas.controller.ts',
  // pontos de entrada que PEDEM a lista (a Sofia e o que a acompanha)
  'lib/chatwoot-ia.ts', // caixasDaAutomacao / automacaoNaCaixa; o formulário segue nos mapas (não é a Sofia)
  // (a agenda, lib/chatwoot-agenda.ts, saiu da lista em 11/12/2026: varre `caixasDaAutomacao('chatwoot-agenda')` e não lê mais os mapas)
  'lib/kapso-referral.ts', // o webhook passa caixasCloudDaAutomacao('chatwoot-origem')
  // scripts de manutenção rodados à mão
  'scripts/preencher-campos-crm.ts',
  'scripts/previa-regua.ts',
  'scripts/referral-do-crm-retroativo.ts',
  'scripts/sofia-aberta-retroativo.ts',
  // definição e reexportação
  'lib/chatwoot-regua.ts',
  'lib/chatwoot-unidades.ts',
];

function arquivos(dir: string, saida: string[] = []): string[] {
  for (const nome of readdirSync(dir)) {
    const p = join(dir, nome);
    if (statSync(p).isDirectory()) arquivos(p, saida);
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) saida.push(p);
  }
  return saida;
}

test('auditoria: a lista de arquivos que varrem as caixas é a conferida (arquivo novo = decidir como a lista vale nele)', () => {
  const raiz = join(process.cwd(), 'src');
  const achados = arquivos(raiz)
    .filter((p) => /\b(CAIXAS_REGUA|CAIXAS_CLOUD|CAIXAS_CAPI)\b/.test(readFileSync(p, 'utf8')))
    .map((p) => p.slice(raiz.length + 1).split('\\').join('/'))
    .sort();
  assert.deepEqual(achados, [...CONFERIDOS].sort());
});

test('o script do João aceita exatamente as automações que a lista da caixa consegue ligar, e grava a lista junto da caixa', () => {
  const script = readFileSync(join(process.cwd(), '..', 'ops', 'sofia-0153-joao.sh'), 'utf8');
  const permitidas = /^PERMITIDAS=\(([^)]*)\)/m.exec(script)?.[1]?.trim().split(/\s+/).sort();
  assert.deepEqual(permitidas, [...AUTOMACOES_POR_CAIXA].sort());
  assert.match(script, /^LISTA=\(chatwoot-ia chatwoot-contexto-paciente\)/m, 'o padrão da caixa 10: só a Sofia e o contexto');
  assert.match(script, /insert into unit_chatwoot_caixa \([^)]*automacoes\)\s*values \([^)]*'\$LISTA_JSON'::jsonb\)/, 'a lista é gravada no MESMO insert da caixa');
  assert.ok(!script.includes('--aceito-automacoes'), 'o aplicar padrão não exige mais aceite de automações');
});

test('coluna com valor que NÃO é lista (texto, objeto): a caixa fica SEM automação nenhuma, nunca solta para «roda tudo»; só NULL roda tudo', () => {
  const base = { ...SEMENTE_PARAUAPEBAS, unitId: 'u1', unit: { slug: SLUG } } as unknown as LinhaDoBanco;
  for (const lixo of ['chatwoot-ia', { 0: 'chatwoot-ia' }, 7, true]) {
    const c = configDaLinha({ ...base, caixas: [{ caixaId: 10, tipo: 'cloud', instanciaEvolution: null, automacoes: lixo as never }] });
    assert.deepEqual(c.caixas[0]!.automacoes, [], `valor ${JSON.stringify(lixo)} vira lista vazia`);
    aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas: [...SEMENTE_PARAUAPEBAS.caixas, c.caixas[0]!] }]);
    assert.equal(CAIXAS_REGUA[10], undefined);
    assert.equal(CAIXAS_CLOUD.has(10), false);
    assert.deepEqual(rodamNa(10), [], 'nem a Sofia');
  }
  const nulo = configDaLinha({ ...base, caixas: [{ caixaId: 10, tipo: 'cloud', instanciaEvolution: null, automacoes: null }] });
  assert.ok(!('automacoes' in nulo.caixas[0]!));
});

test('o aviso de agendamento em SECO é registrado na caixa ONDE a conversa aconteceu (a 10), não na primeira da unidade', async () => {
  const { registrarAvisoEmSeco } = await import('./chatwoot-ia.js');
  aplicarConfigs([comLista(SO_SOFIA)]);
  const base = { slug: SLUG, conversa: 5, data: '2026-12-10', hora: '09:00' };
  const linhas: Array<{ caixa: number }> = [];
  await registrarAvisoEmSeco({ ...base, caixa: 10 }, 'x', async (d) => void linhas.push(d));
  await registrarAvisoEmSeco({ ...base, caixa: null }, 'x', async (d) => void linhas.push(d));
  assert.deepEqual(linhas.map((l) => l.caixa), [10, 2], 'com caixa: a dela; sem: a primeira da unidade, como sempre foi');
});

test('KAPSO_PHONE_NUMBER_IDS DEFINIDA (manda sobre a configuração): a caixa 10 segue lendo mídia e referral pelo número do 0153; sem ele na variável, não consulta e avisa', async () => {
  const { numerosDoKapso, consultarKapso } = await import('./kapso-referral.js');
  aplicarConfigs([comLista([...SO_SOFIA, 'chatwoot-origem'])]);
  const chamadas: string[] = [];
  const buscar = (async (url: string) => (chamadas.push(url), { ok: true, status: 404, json: async () => ({}) })) as never;
  const unidade = SEMENTE_PARAUAPEBAS.kapsoPhoneNumberId!;
  const com = { KAPSO_API_KEY: 'chave-falsa', KAPSO_PHONE_NUMBER_IDS: `${unidade},${NUMERO_ANUNCIOS}` } as NodeJS.ProcessEnv;
  assert.deepEqual(numerosDoKapso(com), [unidade, NUMERO_ANUNCIOS]);
  assert.deepEqual(await consultarKapso('wamid.ABCDEFGHIJKLMNOP', 10, com, buscar), { achou: false, ref: null });
  assert.ok(chamadas[0]!.includes(`/${NUMERO_ANUNCIOS}/messages/`), 'perguntou pelo número do 0153');
  // a variável sem o número do 0153: a caixa 10 não consulta (e o aviso de «número fora da lista» já existe)
  chamadas.length = 0;
  const sem = { KAPSO_API_KEY: 'chave-falsa', KAPSO_PHONE_NUMBER_IDS: unidade } as NodeJS.ProcessEnv;
  assert.equal(await consultarKapso('wamid.ABCDEFGHIJKLMNOP', 10, sem, buscar), null);
  assert.equal(chamadas.length, 0);
  // variável vazia: valem os números das caixas, inclusive o da caixa 10 restrita
  assert.ok(numerosDoKapso({} as NodeJS.ProcessEnv).includes(NUMERO_ANUNCIOS));
});

test('o script só aplica com o servidor já lendo a lista (todos os contêineres) e prova isso no medir', () => {
  const script = readFileSync(join(process.cwd(), '..', 'ops', 'sofia-0153-joao.sh'), 'utf8');
  assert.match(script, /servidor_le_a_lista \|\| \{ echo "RECUSO/);
  assert.match(script, /grep -q automacaoNaCaixa dist\/lib\/chatwoot-unidades\.js/);
});

test('a caixa 10 com lista herda a GERENTE da unidade (a passagem para a equipe tem destino) mas NÃO a meta (o painel «Hoje» não soma duas vezes); as outras caixas seguem como sempre', () => {
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  const antes = { gerente: { ...GERENTE_DA_CAIXA }, meta: { ...META_AGENDAMENTOS_POR_CAIXA } };
  assert.ok(antes.gerente[3] && antes.meta[3], 'a semente dá gerente e meta às caixas de sempre');
  aplicarConfigs([comLista(SO_SOFIA)]);
  assert.equal(GERENTE_DA_CAIXA[10], antes.gerente[3], 'a gerente da unidade vale também na caixa 10');
  assert.equal(META_AGENDAMENTOS_POR_CAIXA[10], undefined);
  assert.deepEqual({ ...GERENTE_DA_CAIXA, 10: undefined }, { ...antes.gerente, 10: undefined }, 'as caixas sem lista: iguais');
  assert.deepEqual({ ...META_AGENDAMENTOS_POR_CAIXA }, antes.meta);
  // sem lista (NULL), a caixa 10 seria como a 3: herda
  aplicarConfigs([comLista(null)]);
  assert.ok(GERENTE_DA_CAIXA[10] && META_AGENDAMENTOS_POR_CAIXA[10]);
});

test('listasDasCaixas: só as caixas com lista, ids em ordem (é o que o log «caixas com lista» e o `aplicar` do script conferem)', () => {
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  assert.deepEqual(listasDasCaixas(), {});
  aplicarConfigs([comLista(['chatwoot-ia', 'chatwoot-contexto-paciente'])]);
  assert.deepEqual(listasDasCaixas(), { 10: ['chatwoot-contexto-paciente', 'chatwoot-ia'] });
});

test('portasReais.estadoDoContexto: caixa com lista sem o contexto = desligado; com ele, o estado da chave da unidade', async () => {
  const { portasReais } = await import('./chatwoot-ia.js');
  const { criarContextoChatwoot, contaChatwootDoAmbiente } = await import('../mcp-remoto/chatwoot.js');
  const { _semearParaTeste, _esquecerOBancoParaTeste } = await import('./automacoes-estado.js');
  const ENV = { CHATWOOT_API_TOKEN: 'tk-do-ambiente', CHATWOOT_CONTA_ID: '1', CHATWOOT_URL: 'https://crm.exemplo.test' } as NodeJS.ProcessEnv;
  const porta = portasReais(criarContextoChatwoot(contaChatwootDoAmbiente(ENV)), { tokenRobo: null });
  try {
    _semearParaTeste([{ slug: SLUG, automacao: 'chatwoot-contexto-paciente', estado: 'seco' }]);
    aplicarConfigs([comLista(['chatwoot-ia'])]);
    assert.equal(porta.estadoDoContexto!({ slug: SLUG, caixa: 10 }), 'desligado', 'a lista da caixa não tem o contexto');
    assert.equal(porta.estadoDoContexto!({ slug: SLUG, caixa: 3 }), 'seco');
    aplicarConfigs([comLista(SO_SOFIA)]);
    assert.equal(porta.estadoDoContexto!({ slug: SLUG, caixa: 10 }), 'seco');
    _semearParaTeste([{ slug: SLUG, automacao: 'chatwoot-contexto-paciente', estado: 'ligado' }]);
    assert.equal(porta.estadoDoContexto!({ slug: SLUG, caixa: 10 }), 'ligado');
  } finally {
    _esquecerOBancoParaTeste();
  }
});

test('o script: pausa ANTES do cadastro, espera o servidor, pausa de novo e só então o robô; o desfazer é o contrário (descadastra, espera o servidor largar, só então solta as pausas)', () => {
  const script = readFileSync(join(process.cwd(), '..', 'ops', 'sofia-0153-joao.sh'), 'utf8');
  const corpo = (nome: string) => {
    const ini = script.indexOf(`\n${nome}() {`);
    assert.ok(ini > 0, `${nome} existe`);
    return script.slice(ini, script.indexOf('\n}\n', ini));
  };
  const emOrdem = (trecho: string, passos: string[], rotulo: string) => {
    const pos = passos.map((t) => trecho.indexOf(t));
    assert.ok(pos.every((i) => i > 0), `${rotulo}: todos os passos existem (${pos.join(',')}) ${passos.join(' | ')}`);
    assert.deepEqual([...pos].sort((a, b) => a - b), pos, `${rotulo}: ordem errada`);
  };
  // a Sofia responde quando a LINHA da caixa entra no banco e o servidor a relê, não quando o robô liga
  emOrdem(corpo('aplicar'), ['pausar_quem_tem_gente "antes do cadastro"', 'sql_agente "$sql"', '\n  robo'], 'aplicar: pausar → cadastrar → robo()');
  emOrdem(corpo('robo'), ['esperar_ate servidor_carregou_a_caixa', 'pausar_quem_tem_gente "depois da releitura"', 'bot_chatwoot ligar'], 'robo: esperar o servidor → pausar de novo → robô');
  emOrdem(corpo('desfazer'), ['begin; $conferir commit;" ro', 'bot_chatwoot tirar', 'delete from unit_chatwoot_caixa', 'esperar_ate servidor_sem_a_caixa', 'soltar_pausas_do_script'], 'desfazer: banco → robô → descadastrar → servidor largar → pausas');
  assert.ok(corpo('soltar_pausas_do_script').includes('pausa_em_lote despausar'));
  // as pré-condições do banco vêm ANTES da primeira pausa; a lista que o `robo` espera é a do BANCO; o servidor precisa ter o código novo (snoozed)
  emOrdem(corpo('aplicar'), ['sql_agente "begin; $pre commit;" ro >/dev/null 2>"$ERRO_TMP"', 'pausar_quem_tem_gente "antes do cadastro"'], 'aplicar: pré-condições do banco → pausar');
  const roboCorpo = corpo('robo');
  assert.ok(roboCorpo.includes('jsonb_array_elements_text') && roboCorpo.indexOf('jsonb_array_elements_text') < roboCorpo.indexOf('esperar_ate servidor_carregou_a_caixa'), 'o robo lê a lista do banco');
  assert.ok(script.includes('grep -q snoozed dist/lib/chatwoot-pausa.js'));
  // aplicar que parou antes do cadastro: a saída existe e recusa se a caixa existir
  assert.ok(corpo('soltar_pausas_sem_caixa').includes('RECUSO: a caixa $CAIXA está cadastrada'));
  // o estado das pausas é gravado ANTES de olhar as falhas
  const pausar = corpo('pausar_quem_tem_gente');
  emOrdem(pausar, ['estado guardado em', 'não puderam ser pausadas'], 'estado antes das falhas');
  // o desfazer não solta pausa com o servidor ainda de posse da caixa, e a retomada é possível
  assert.ok(script.includes('PAUSAS FORAM MANTIDAS') && script.includes('ja-descadastrada'));
  // --sem-robo deixaria a Sofia ligada (pela linha da caixa) sem pausar ninguém: a opção não existe mais, e não há espera cega
  assert.match(script, /--sem-robo\) echo "RECUSO/);
  assert.ok(!/sleep "\$ESPERA_RELEITURA"/.test(script));
  // o eco do celular: em produção content_attributes é `json` gravado como TEXTO json; sem desembrulhar, external_echo dá NULL sempre (49 conversas, não 23)
  assert.match(script, /json_typeof\(m\.content_attributes\) = 'string' then \(m\.content_attributes #>> '\{\}'\)::jsonb else m\.content_attributes::jsonb end\) ->> 'external_echo' = 'true'/);
  assert.match(script, /c\.status in \(0, 2, 3\)/, 'abertas, pendentes e adiadas');
  // o modo que só lê
  assert.match(script, /ACAO === "simular"|ACAO === \\?"simular\\?"/);
  // a conferência do servidor testa TODOS os arquivos (um `&&` escapado dentro de aspas simples viraria argumento e só o primeiro grep valeria)
  assert.ok(!script.includes('\\&'), 'sem «&» escapado');
  assert.match(script, /grep -q automacaoNaCaixa dist\/lib\/chatwoot-unidades\.js && grep -q listasDasCaixas dist\/lib\/chatwoot-unidades\.js && grep -q pausarSemMensagem dist\/lib\/chatwoot-pausa\.js/);
  // a ordem dos ids do log (JS) e a do script têm de ser a mesma: ordem de bytes
  assert.match(script, /LC_ALL=C sort/);
  // nenhuma mensagem: o script nunca cria mensagem no Chatwoot
  assert.ok(!/conversations\/\$?\{?[a-z0-9_]*\}?\/messages/.test(script) && !/rails\s+runner/.test(script), 'nem pela API de mensagens nem pelo rails');
  assert.match(script, /\$MARCA_PAUSA|MARCA_PAUSA=/, 'a pausa do script leva marca própria');
});

// ── alerta «Sofia parou»: a retomada do boot rearma a vigia com caixa 0 (desconhecida) ───────────────────────────────────────────────────────────
test('estadoDoAlertaNaCaixa: caixa 0 (desconhecida) segue o estado da unidade; caixa 3 também; caixa 10 com lista SEM o alerta = desligado', async () => {
  const { estadoDoAlertaNaCaixa } = await import('./chatwoot-ia.js');
  aplicarConfigs([comLista(SO_SOFIA)]);
  const ligado = () => 'ligado' as const;
  assert.equal(estadoDoAlertaNaCaixa(0, SLUG, ligado), 'ligado', 'caixa 0: sem filtro (senão o alerta ficava mudo em TODAS as unidades depois de cada deploy)');
  assert.equal(estadoDoAlertaNaCaixa(0, SLUG, () => 'seco'), 'seco');
  assert.equal(estadoDoAlertaNaCaixa(3, SLUG, ligado), 'ligado');
  assert.equal(estadoDoAlertaNaCaixa(10, SLUG, ligado), 'desligado', 'caixa 10 com lista sem chatwoot-sofia-parou: o alerta não vale');
  aplicarConfigs([comLista([...SO_SOFIA, 'chatwoot-sofia-parou'])]);
  assert.equal(estadoDoAlertaNaCaixa(10, SLUG, ligado), 'ligado', 'com o alerta na lista, vale o estado da unidade');
});
