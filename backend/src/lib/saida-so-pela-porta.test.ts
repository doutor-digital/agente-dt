/**
 * Teste ESTRUTURAL da porta única de saída (`verificarSaida`): no canal Kommo, todo texto que um MODELO escreveu e vai ao paciente passa por ela.
 *
 * Como funciona: lê o código-fonte e acha todo arquivo que ENVIA texto ao paciente (`sendChatReply`, `runSalesbot`, `MetaService.sendText`,
 * ou a resposta do endpoint do salesbot). Cada arquivo tem de estar numa lista EXPLÍCITA abaixo:
 *   - MODELO_NA_PORTA: o próprio arquivo chama `verificarSaida` ANTES de enviar;
 *   - MODELO_NA_ORIGEM: o texto vem de um módulo que chama o modelo e já passa pela porta lá dentro;
 *   - TEXTO_FIXO: texto montado por código (modelo fixo, régua, Pix, lembrete…) — e o teste falha se esse arquivo passar a alcançar um módulo que chama modelo.
 * Arquivo novo que envia e não está em lista nenhuma FALHA: quem o criou decide em qual lista ele entra (e, se for de modelo, chama a porta).
 *
 * Limite assumido: é análise de texto do código-fonte, não de fluxo. Pega o esquecimento («criei um envio novo e não pensei na porta»), não
 * a má-fé. O que decide o envio de verdade continua sendo `verificarSaida` ser chamada de fato (testes de cada barreira).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const SRC = resolve(new URL('..', import.meta.url).pathname);

function arquivos(dir: string): string[] {
  const out: string[] = [];
  for (const nome of readdirSync(dir)) {
    const p = join(dir, nome);
    if (statSync(p).isDirectory()) out.push(...arquivos(p));
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts') && !p.endsWith('.d.ts')) out.push(p);
  }
  return out;
}
const rel = (p: string) => relative(SRC, p).split('\\').join('/');
const TODOS = new Map(arquivos(SRC).map((p) => [rel(p), readFileSync(p, 'utf8')] as const));

/** tira comentários de linha e de bloco para não achar «sendChatReply» numa explicação */
const semComentarios = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

/** onde o código ENVIA texto ao paciente */
const ENVIA = /\b(?:sendChatReply|runSalesbot)\s*\(|\bMetaService\.sendText\s*\(|\bres\.json\(\s*\{\s*ok:\s*true,\s*reply\b/;
/** definem a função de envio (não são «sítios de envio») */
const DEFINEM_O_ENVIO = new Set(['services/kommo.service.ts', 'services/meta.service.ts']);

/** módulos que chamam o modelo de linguagem */
const CHAMA_MODELO = /\b(?:invokeChatModel|createChatModel)\b|new Chat(?:Anthropic|OpenAI|GoogleGenerativeAI)\b/;
const MODULOS_DE_MODELO = new Set([...TODOS].filter(([r, s]) => CHAMA_MODELO.test(semComentarios(s)) && r !== 'services/openai.service.ts').map(([r]) => r));

/** arquivos que ENVIAM texto de modelo e chamam a porta eles mesmos, ANTES de enviar */
const MODELO_NA_PORTA: Record<string, RegExp> = {
  'controllers/webhook.controller.ts': /\bkommo\.sendChatReply\(/,
  'controllers/salesbot.controller.ts': /\bres\.json\(\s*\{\s*ok:\s*true,\s*reply\b/,
};
/** arquivos que enviam texto escrito por outro módulo (de modelo), e esse módulo chama a porta (ou a função que a chama) lá dentro */
const MODELO_NA_ORIGEM: Record<string, { origem: string; garantia: RegExp }> = {
  'lib/follow-up-worker.ts': { origem: 'agent/follow-up.ts', garantia: /verificarSaida\(/ },
  'lib/reactivation-worker.ts': { origem: 'agent/follow-up.ts', garantia: /verificarSaida\(/ },
  'lib/cutucada-apos-equipe-worker.ts': { origem: 'agent/cutucada.ts', garantia: /\btratarTextoDaRegua\(/ },
};
/** texto de código: modelo fixo de confirmação, régua de lembrete, Pix, convite, resposta ao lembrete, áudio/botões de um texto que o webhook já verificou */
const TEXTO_FIXO = [
  'lib/confirmacao-d1.ts',
  'lib/convite-whatsapp.ts',
  'lib/pix-do-sinal-envio.ts',
  'lib/reminder-worker.ts',
  'lib/resposta-ao-lembrete.ts',
  'lib/resposta-com-botoes.ts',
  'lib/resposta-em-voz.ts',
  'lib/sinal-confirmacao-paciente.ts',
];
/** hoje SEM a porta, de propósito, até o commit que a coloca (canal Meta: 0 execuções em 30 dias). Sair desta lista = ganhar a porta. */
const SEM_PORTA_CONHECIDO: string[] = ['controllers/meta.controller.ts'];

const LISTADOS = [...Object.keys(MODELO_NA_PORTA), ...Object.keys(MODELO_NA_ORIGEM), ...TEXTO_FIXO, ...SEM_PORTA_CONHECIDO];

function importes(r: string): string[] {
  const src = TODOS.get(r) ?? '';
  const alvos = [...src.matchAll(/(?:from|import\(?)\s*['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => m[1]);
  return alvos
    .map((a) => rel(resolve(dirname(join(SRC, r)), a.replace(/\.js$/, '.ts'))))
    .filter((a) => TODOS.has(a));
}

test('todo arquivo que envia texto ao paciente está numa lista explícita (sítio novo falha aqui)', () => {
  const achados = [...TODOS]
    .filter(([r, s]) => !DEFINEM_O_ENVIO.has(r) && ENVIA.test(semComentarios(s)))
    .map(([r]) => r)
    .sort();
  const esperados = [...LISTADOS].sort();
  assert.deepEqual(
    achados.filter((a) => !esperados.includes(a)),
    [],
    'arquivo novo que envia texto ao paciente: ponha-o em MODELO_NA_PORTA (e chame verificarSaida antes de enviar), MODELO_NA_ORIGEM ou TEXTO_FIXO',
  );
  assert.deepEqual(
    esperados.filter((a) => !achados.includes(a)),
    [],
    'arquivo da lista que não envia mais (ou foi apagado): tire-o da lista',
  );
});

test('quem envia texto de modelo no próprio arquivo chama verificarSaida ANTES do envio', () => {
  for (const [r, envio] of Object.entries(MODELO_NA_PORTA)) {
    const src = semComentarios(TODOS.get(r) ?? '');
    const porta = src.search(/\bverificarSaida\(/);
    const enviar = src.search(envio);
    assert.ok(porta >= 0, `${r} não chama verificarSaida`);
    assert.ok(enviar >= 0, `${r}: não achei o envio (${envio})`);
    assert.ok(porta < enviar, `${r}: verificarSaida está DEPOIS do envio`);
  }
});

test('quem envia texto escrito por outro módulo de modelo: o módulo existe, é de modelo e chama a porta', () => {
  for (const [r, { origem, garantia }] of Object.entries(MODELO_NA_ORIGEM)) {
    assert.ok(MODULOS_DE_MODELO.has(origem), `${origem} não chama modelo (a lista está velha?)`);
    assert.ok(importes(r).includes(origem), `${r} não importa ${origem}`);
    assert.match(semComentarios(TODOS.get(origem) ?? ''), garantia, `${origem} não passa pela porta`);
  }
  // a régua: a porta fica DENTRO de tratarTextoDaRegua, e as duas origens passam por essa função
  const fu = semComentarios(TODOS.get('agent/follow-up.ts') ?? '');
  const i = fu.indexOf('export async function tratarTextoDaRegua(');
  const j = fu.indexOf('export async function runAgentFollowUp(');
  assert.ok(i >= 0 && j > i, 'tratarTextoDaRegua precisa vir antes de runAgentFollowUp');
  assert.match(fu.slice(i, j), /\bverificarSaida\(/, 'a porta saiu de dentro de tratarTextoDaRegua');
  assert.match(fu.slice(j), /\btratarTextoDaRegua\(/, 'runAgentFollowUp não passa por tratarTextoDaRegua');
});

test('texto fixo: nenhum arquivo da lista importa direto um módulo que chama o modelo', () => {
  for (const r of TEXTO_FIXO) {
    assert.ok(TODOS.has(r), `${r} não existe`);
    const modelo = importes(r).filter((a) => MODULOS_DE_MODELO.has(a));
    assert.deepEqual(modelo, [], `${r} passou a usar módulo de modelo (${modelo.join(', ')}): mova-o para MODELO_NA_ORIGEM/PORTA e passe pela porta`);
    assert.ok(!CHAMA_MODELO.test(semComentarios(TODOS.get(r)!)), `${r} chama o modelo direto`);
  }
});

test('as listas não se repetem', () => {
  assert.equal(new Set(LISTADOS).size, LISTADOS.length);
});

test('o detector de sítios enxerga os envios conhecidos (a busca não ficou cega)', () => {
  for (const r of ['controllers/webhook.controller.ts', 'lib/follow-up-worker.ts', 'lib/reminder-worker.ts', 'controllers/salesbot.controller.ts']) {
    assert.ok(ENVIA.test(semComentarios(TODOS.get(r) ?? '')), r);
  }
  assert.ok(MODULOS_DE_MODELO.has('agent/graph.ts') && MODULOS_DE_MODELO.has('agent/follow-up.ts'));
});
