import { test } from 'node:test';
import assert from 'node:assert/strict';

import { AUTOMACOES, automacaoPorChave, automacaoPorId, verificarCatalogo } from './automacoes.js';
import {
  _semearParaTeste,
  ehEstado,
  estadoDaAutomacao,
  estadoDoAmbienteComAplicar,
  estadoGravado,
  naListaDoAmbiente,
  panoramaDaUnidade,
} from './automacoes-estado.js';

const SERRA = 'doutor-hernia-serra';
const TAUBATE = 'doutor-hernia-taubate';

test('catálogo: ids e chaves são únicos e bem formados', () => {
  assert.deepEqual(verificarCatalogo(), []);
  assert.ok(AUTOMACOES.length >= 20, 'o catálogo deve cobrir todas as chaves por unidade do código');
  assert.equal(automacaoPorId('parados')?.chave, 'PARADOS_SLUGS');
  assert.equal(automacaoPorChave('VOLTA_ESPERA_SLUGS')?.id, 'volta-espera');
});

test('catálogo: toda automação se explica — sem isto a tela vira outra lista que ninguém entende', () => {
  for (const a of AUTOMACOES) {
    assert.ok(a.nome.trim().length > 3, `${a.id} sem nome de gente`);
    assert.ok(a.oQueFaz.trim().length > 40, `${a.id} com descrição curta demais pra explicar algo`);
    assert.ok(a.arquivo.startsWith('src/'), `${a.id} sem apontar onde a regra mora`);
  }
});

/** Palavras que a recepção não lê: jargão de código e as siglas da casa. Palavra inteira, sem acento nem caixa fazendo diferença. */
const PALAVRAS_PROIBIDAS_NO_RESUMO = [
  'lead', 'leads', 'slug', 'slugs', 'seco', 'webhook', 'webhooks', 'guardrail', 'guardrails', 'trace', 'traces', 'payload', 'payloads',
  'prompt', 'prompts', 'cron', 'worker', 'workers', 'handoff', 'sdr', 'api', 'json', 'sql', 'http', 'https', 'url', 'token', 'variavel', 'variaveis', 'env',
];

const semAcentoCaixa = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

test('catálogo: toda automação tem um «resumo» de gente (uma frase, até 120 caracteres, sem jargão) — é o que a tela da rede mostra primeiro', () => {
  const proibidas = new RegExp(`(?<![a-z0-9])(${PALAVRAS_PROIBIDAS_NO_RESUMO.join('|')})(?![a-z0-9])`);
  for (const a of AUTOMACOES) {
    const r = a.resumo;
    assert.equal(typeof r, 'string', `${a.id} sem resumo`);
    assert.equal(r, r.trim(), `${a.id}: resumo com espaço sobrando`);
    assert.ok(r.length >= 20, `${a.id}: resumo curto demais (${r.length})`);
    assert.ok(r.length <= 120, `${a.id}: resumo com ${r.length} caracteres (máximo 120)`);
    assert.ok(r.endsWith('.'), `${a.id}: o resumo termina com ponto`);
    assert.ok(!/[.!?]\s+\S/.test(r.replace(/\b(Dr|Dra)\./g, '')), `${a.id}: o resumo é UMA frase só`);
    const achada = proibidas.exec(semAcentoCaixa(r));
    assert.equal(achada, null, `${a.id}: «${achada?.[1]}» não pode aparecer no resumo`);
    assert.ok(!/[A-Z][A-Z0-9]*_[A-Z0-9_]+/.test(r), `${a.id}: nome de variável no resumo`);
    assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(r), `${a.id}: emoji no resumo`);
    assert.notEqual(semAcentoCaixa(r.replace(/\.$/, '')), semAcentoCaixa(a.nome.trim().replace(/\.$/, '')), `${a.id}: o resumo é igual ao nome`);
    assert.notEqual(r, a.oQueFaz, `${a.id}: o resumo é igual ao oQueFaz`);
  }
});

test('sem linha no banco, vale o .env — é isto que faz a migração não ligar nada sozinha', () => {
  _semearParaTeste([]);

  // csv de sempre, com aspas sobrando e espaço, como chega do .env da VPS
  assert.equal(estadoDaAutomacao(SERRA, 'parados', '"laboratorio-kommo, doutor-hernia-serra"'), 'ligado');
  assert.equal(estadoDaAutomacao(TAUBATE, 'parados', 'laboratorio-kommo,doutor-hernia-serra'), 'desligado');
  assert.equal(estadoDaAutomacao(TAUBATE, 'parados', '*'), 'ligado');

  // vazio = ninguém, na esmagadora maioria
  assert.equal(estadoDaAutomacao(SERRA, 'parados', ''), 'desligado');
  assert.equal(estadoDaAutomacao(SERRA, 'parados', undefined), 'desligado');

  // ...menos nas duas que nasceram ligadas pra rede toda, que é justamente o que ninguém lembra
  assert.equal(estadoDaAutomacao(SERRA, 'teto-mensal', undefined), 'ligado', 'teto vazio significa TODAS');
  assert.equal(estadoDaAutomacao(SERRA, 'chat-botoes', undefined), 'ligado', 'botões vazio significa TODAS');

  // e ninguém opinou: a tela precisa saber a diferença entre "desligado" e "não falei nada"
  assert.equal(estadoGravado(SERRA, 'parados'), null);
});

test('com linha no banco, a tela vence o .env', () => {
  _semearParaTeste([
    { slug: TAUBATE, automacao: 'volta-espera', estado: 'ligado' },
    { slug: SERRA, automacao: 'parados', estado: 'desligado' },
  ]);

  // ligada na tela mesmo sem estar em variável nenhuma
  assert.equal(estadoDaAutomacao(TAUBATE, 'volta-espera', undefined), 'ligado');
  // desligada na tela mesmo estando na variável — o botão tem que poder DESLIGAR, não só ligar
  assert.equal(estadoDaAutomacao(SERRA, 'parados', 'doutor-hernia-serra'), 'desligado');
  // quem a tela não tocou continua no .env
  assert.equal(estadoDaAutomacao(SERRA, 'franquia-move', 'doutor-hernia-serra'), 'ligado');
});

test('"seco" só existe onde o catálogo diz que existe — renomear id não pode ligar nada', () => {
  _semearParaTeste([
    { slug: SERRA, automacao: 'parados', estado: 'seco' },
    { slug: SERRA, automacao: 'sofia-calada', estado: 'seco' },
    { slug: SERRA, automacao: 'franquia-move', estado: 'seco' },
  ]);

  assert.equal(automacaoPorId('parados')?.temSeco, true);
  assert.equal(estadoDaAutomacao(SERRA, 'parados', undefined), 'seco');

  // o move da franquia tem seco (era só liga/desliga): a tela pode gravá-lo e ele vale
  assert.equal(automacaoPorId('franquia-move')?.temSeco, true);
  assert.equal(estadoDaAutomacao(SERRA, 'franquia-move', 'doutor-hernia-serra'), 'seco');

  // sofia-calada não tem modo seco: o estado inválido cai pro lado seguro, não pro ligado
  assert.equal(automacaoPorId('sofia-calada')?.temSeco, false);
  assert.equal(estadoDaAutomacao(SERRA, 'sofia-calada', 'doutor-hernia-serra'), 'desligado');
});

test('o panorama mostra de onde veio cada estado, pra dar pra conferir sem abrir o Docker', () => {
  _semearParaTeste([{ slug: TAUBATE, automacao: 'volta-espera', estado: 'ligado' }]);
  const linhas = panoramaDaUnidade(TAUBATE, {
    PARADOS_SLUGS: 'doutor-hernia-serra',
    VOLTA_ESPERA_SLUGS: '',
  } as NodeJS.ProcessEnv);

  const volta = linhas.find((l) => l.id === 'volta-espera');
  assert.equal(volta?.estado, 'ligado');
  assert.equal(volta?.vemDoAmbiente, false, 'foi a tela que ligou');

  const parados = linhas.find((l) => l.id === 'parados');
  assert.equal(parados?.estado, 'desligado');
  assert.equal(parados?.vemDoAmbiente, true);
  assert.equal(parados?.ambiente, 'doutor-hernia-serra', 'mostra o csv cru pra conferir contra a VPS');

  assert.equal(linhas.length, AUTOMACOES.length, 'o panorama lista TODAS, inclusive as desligadas');
});

test('ehEstado recusa qualquer coisa que não seja um dos três', () => {
  assert.equal(ehEstado('ligado'), true);
  assert.equal(ehEstado('seco'), true);
  assert.equal(ehEstado('desligado'), true);
  assert.equal(ehEstado('LIGADO'), false);
  assert.equal(ehEstado(true), false);
  assert.equal(ehEstado(undefined), false);
});

test('naListaDoAmbiente reproduz o csv que as portas liam antes', () => {
  assert.equal(naListaDoAmbiente('a', 'a,b'), true);
  assert.equal(naListaDoAmbiente('c', 'a,b'), false);
  assert.equal(naListaDoAmbiente('c', ' * '), true);
  assert.equal(naListaDoAmbiente('a', '"a, b"'), true);
  assert.equal(naListaDoAmbiente('a', ''), false);
  assert.equal(naListaDoAmbiente('a', undefined), false);
});

test('"prometeu e não marcou" nasce em só no papel na rede toda; a lista do .env diz quem está LIGADO', () => {
  _semearParaTeste([]);
  const a = automacaoPorId('prometeu-sem-marcar');
  assert.equal(a?.chave, 'PROMETEU_SEM_MARCAR_SLUGS');
  assert.equal(a?.temSeco, true);
  assert.equal(a?.quandoVazio, 'seco');

  assert.equal(estadoDaAutomacao(SERRA, 'prometeu-sem-marcar', undefined), 'seco', 'variável vazia = no papel, não desligado');
  assert.equal(estadoDaAutomacao(SERRA, 'prometeu-sem-marcar', ''), 'seco');
  assert.equal(estadoDaAutomacao(SERRA, 'prometeu-sem-marcar', 'doutor-hernia-serra'), 'ligado');
  assert.equal(estadoDaAutomacao(TAUBATE, 'prometeu-sem-marcar', 'doutor-hernia-serra'), 'seco', 'fora da lista segue no papel');

  // a tela manda: desliga mesmo estando na lista
  _semearParaTeste([{ slug: SERRA, automacao: 'prometeu-sem-marcar', estado: 'desligado' }]);
  assert.equal(estadoDaAutomacao(SERRA, 'prometeu-sem-marcar', 'doutor-hernia-serra'), 'desligado');

  // e o panorama mostra o mesmo que o worker vai ler
  _semearParaTeste([]);
  const linha = panoramaDaUnidade(TAUBATE, {} as NodeJS.ProcessEnv).find((l) => l.id === 'prometeu-sem-marcar');
  assert.equal(linha?.estado, 'seco');
  assert.equal(linha?.vemDoAmbiente, true);
});

test('nascer em seco sem ter modo seco é erro de catálogo', () => {
  const base = AUTOMACOES[0];
  const problemas = verificarCatalogo([{ ...base, id: 'x-teste', chave: 'X_TESTE_SLUGS', temSeco: false, quandoVazio: 'seco' }]);
  assert.deepEqual(problemas, ['x-teste nasce em seco mas não tem modo seco']);
});

test('calendário: na lista do .env e fora de _APLICAR a tela mostra "só no papel", não "ligado"', () => {
  _semearParaTeste([]);
  const env = { FRANQUIA_CALENDARIO_SLUGS: 'doutor-hernia-timbo,doutor-hernia-serra', FRANQUIA_CALENDARIO_APLICAR: 'doutor-hernia-timbo' } as unknown as NodeJS.ProcessEnv;
  const estado = (slug: string) => panoramaDaUnidade(slug, env).find((l) => l.id === 'franquia-calendario')?.estado;
  assert.equal(estado('doutor-hernia-timbo'), 'ligado');
  assert.equal(estado('doutor-hernia-serra'), 'seco');
  assert.equal(estado('doutor-hernia-taubate'), 'desligado');
  assert.equal(automacaoPorId('franquia-calendario')?.risco, 'cria-tarefa');
  assert.equal(automacaoPorId('franquia-calendario')?.exigeSecoAntes, true);
});

test('as duas listas do calendário têm UMA definição (a tela e o worker usam a mesma)', () => {
  assert.equal(estadoDoAmbienteComAplicar('a', '', ''), 'desligado');
  assert.equal(estadoDoAmbienteComAplicar('a', 'a', ''), 'seco');
  assert.equal(estadoDoAmbienteComAplicar('a', 'a', 'a'), 'ligado');
  assert.equal(estadoDoAmbienteComAplicar('a', '*', 'b'), 'seco');
  assert.equal(estadoDoAmbienteComAplicar('a', 'b', 'a'), 'desligado', 'APLICAR sozinho não liga nada');
});

test('chaves da Sofia que mexem na fala ou mandam mensagem só ligam depois do «só no papel»', () => {
  for (const id of ['convenio-nota-parecer', 'frase-repetida', 'explicar-consulta-ao-marcar', 'chatwoot-sofia-retomada', 'chatwoot-sofia-modelo']) {
    const a = automacaoPorId(id);
    assert.ok(a, id);
    assert.equal(a.temSeco, true, id);
    assert.equal(a.exigeSecoAntes, true, id);
    assert.equal(a.quandoVazio, 'desligado', id);
  }
});

test('toda automação que exige «só no papel» antes tem modo seco (senão ninguém conseguiria ligar)', () => {
  const semSeco = AUTOMACOES.filter((a) => a.exigeSecoAntes && !a.temSeco).map((a) => a.id);
  assert.deepEqual(semSeco, []);
});
