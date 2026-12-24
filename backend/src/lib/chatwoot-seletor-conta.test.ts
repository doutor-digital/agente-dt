// Seletor de clínica («Em qual clínica você quer entrar?»): os DADOS dos cartões (3 selos por estado, contas só do perfil), a API com o portão por e-mail, a lógica pura da tela, o CSS escopado
// e o bloco inteiro rodando num DOM mínimo (o backend não tem jsdom): monta os cartões certos, só LÊ, texto de fora nunca vira HTML, desmonta tudo ao fechar. Tudo aqui é INVENTADO (o repositório é público).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';

process.env.CHATWOOT_API_TOKEN = 'token-da-conta';
process.env.CHATWOOT_CONTA_ID = '1';
process.env.CHATWOOT_URL = 'https://chatwoot.exemplo.test';
process.env.DATABASE_URL ??= 'postgresql://falso:falso@127.0.0.1:1/falso';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';

const PERFIS: Record<string, unknown> = {
  admin: {
    id: 13, name: 'Ana Admin', email: 'Ana@Exemplo.test',
    accounts: [{ id: 1, name: 'Doutor Hérnia Cidade Um', role: 'administrator' }, { id: 2, name: 'Clínica Demonstração', role: 'administrator' }, { id: 3, name: 'Doutor Hérnia Cidade Sem Unidade', role: 'administrator' }, { id: 4, name: 'Instituto Exemplo', role: 'administrator' }],
  },
  fora: { id: 5, name: 'Caio', email: 'caio@exemplo.test', accounts: [{ id: 1, name: 'Doutor Hérnia Cidade Um', role: 'agent' }] },
};
let chamadasAoChatwoot = 0;
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  chamadasAoChatwoot++;
  const u = String(url);
  const headers = (init?.headers ?? {}) as Record<string, string>;
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
  if (u.endsWith('/api/v1/profile')) return PERFIS[headers['access-token'] ?? ''] ? json(PERFIS[headers['access-token']!]) : json({}, 401);
  return json({});
}) as typeof fetch;

const { _esquecerSessoesConferidas } = await import('./chatwoot-sessao.js');
const dados = await import('./chatwoot-seletor-conta-dados.js');
const ui = await import('./chatwoot-seletor-conta.js');
const { seletorContaHandler, _usarNoSeletor } = await import('../controllers/seletor-conta.controller.js');
const { montarMenuJs } = await import('../controllers/funil.controller.js');
const { corsDoAssistente } = await import('../controllers/assistente.controller.js');
import type { PortasDoSeletor, EstadoDaAutomacao } from './chatwoot-seletor-conta-dados.js';
import { manterOLacoVivoNoArquivo } from './laco-vivo-de-teste.js';
manterOLacoVivoNoArquivo();

// ───────────── 1. os dados ─────────────
type Cfg = { cidade: string; endereco: string; numeros: number; nome?: string; estados?: Partial<Record<string, EstadoDaAutomacao>> };
const UNIDADES: Record<string, Cfg> = {
  'doutor-hernia-cidade-um': { nome: 'Doutor Hérnia Cidade Um', cidade: 'Cidade Um', endereco: 'Rua A, 1 — Centro, Cidade Um/PA, 68000-000', numeros: 2, estados: { 'chatwoot-ia': 'ligado', 'chatwoot-capi': 'ligado', 'chatwoot-origem': 'ligado' } },
  'demo-hortolandia': { nome: 'Clínica Demonstração', cidade: '', endereco: '', numeros: 1, estados: { 'chatwoot-ia': 'seco', 'chatwoot-capi': 'seco', 'chatwoot-origem': 'seco' } },
  'instituto-exemplo': { nome: 'Instituto Exemplo', cidade: '', endereco: '', numeros: 1, estados: { 'chatwoot-ia': 'ligado', 'chatwoot-capi': 'desligado', 'chatwoot-origem': 'seco' } },
};
const CONTAS: Record<number, string[]> = { 1: ['doutor-hernia-cidade-um'], 2: ['demo-hortolandia'], 3: [], 4: ['instituto-exemplo'] };
const portas: PortasDoSeletor = {
  unidadesDaConta: (c) => CONTAS[c] ?? [],
  unidade: (s) => { const u = UNIDADES[s]; return u ? { nomeDaClinica: u.nome ?? '', cidade: u.cidade, endereco: u.endereco, numeros: u.numeros } : undefined; },
  estado: (s, a) => UNIDADES[s]?.estados?.[a] ?? 'desligado',
};

test('DADOS: um cartão por conta do PERFIL, com os 3 selos no estado de cada automação (ligado, seco, desligado) e a conta sem unidade sem inventar estado', () => {
  const r = dados.contasDoSeletor(PERFIS.admin, portas);
  assert.deepEqual(r.map((c) => c.conta), [1, 3, 4, 2], 'a demonstração por último, o resto pela ordem da conta');
  const um = r.find((c) => c.conta === 1)!;
  assert.deepEqual([um.ia, um.capi, um.origem], ['ligado', 'ligado', 'ligado']);
  const inst = r.find((c) => c.conta === 4)!;
  assert.deepEqual([inst.ia, inst.capi, inst.origem], ['ligado', 'desligado', 'seco'], 'cada selo lê a SUA automação');
  const demo = r.find((c) => c.conta === 2)!;
  assert.deepEqual([demo.ia, demo.capi, demo.origem, demo.demo], ['seco', 'seco', 'seco', true]);
  const sem = r.find((c) => c.conta === 3)!;
  assert.deepEqual([sem.ia, sem.capi, sem.origem, sem.slug, sem.numeros, sem.cidade], [null, null, null, null, null, null], 'sem unidade cadastrada: sem dado (nunca «a ligar» inventado)');
});

test('DADOS: nome vem do perfil, cidade ganha a UF do endereço, números = caixas de WhatsApp, marca Doutor Hérnia só nas da franquia', () => {
  const r = dados.contasDoSeletor(PERFIS.admin, portas);
  const um = r.find((c) => c.conta === 1)!;
  assert.equal(um.nome, 'Doutor Hérnia Cidade Um');
  assert.equal(um.cidade, 'Cidade Um · PA');
  assert.equal(um.numeros, 2);
  assert.equal(um.marca, 'hernia');
  assert.equal(r.find((c) => c.conta === 4)!.marca, 'outra');
  assert.equal(r.find((c) => c.conta === 3)!.marca, 'outra', 'sem unidade não se afirma a marca');
  assert.equal(dados.ufDoEndereco('Av. X, 10 - Centro, Cidade - SC, 89000'), 'SC');
  assert.equal(dados.ufDoEndereco('sem estado aqui'), null);
  assert.equal(dados.ufDoEndereco('Av. Brasil, 100 - BR 163, Cidade/PA, 68515-000'), 'PA', 'a rodovia «BR» não é estado');
  assert.equal(dados.ufDoEndereco('Rua B, 5 - XX, Cidade - SC'), 'SC');
  assert.equal(dados.ufDoEndereco('Av. 5 - MG 20, Cidade/PA'), 'PA', 'vale a ÚLTIMA sigla de estado, não a primeira');
  assert.equal(dados.ufDoEndereco('Rua A, 1, Cidade/PA - SL 3'), 'PA', 'sigla que não é estado (SL) é ignorada');
});

test('DADOS: conta com várias unidades — iguais = esse estado; diferentes = misto; contas repetidas ou inválidas no perfil são ignoradas; perfil estranho = lista vazia', () => {
  const duas: PortasDoSeletor = { ...portas, unidadesDaConta: () => ['doutor-hernia-cidade-um', 'instituto-exemplo'] };
  const m = dados.contasDoSeletor({ accounts: [{ id: 9, name: 'Mista', role: 'administrator' }] }, duas)[0]!;
  assert.deepEqual([m.ia, m.capi, m.origem, m.slug, m.cidade, m.numeros, m.marca], ['ligado', 'misto', 'misto', null, null, null, 'outra']);
  const ruim = dados.contasDoSeletor({ accounts: [{ id: 1, name: 'A' }, { id: 1, name: 'B' }, { id: 'x' }, { id: -3 }, null, { id: 2.5 }] }, portas);
  assert.deepEqual(ruim.map((c) => c.conta), [1], 'repetida, texto, negativa, nula e fracionária saem');
  for (const p of [null, undefined, {}, { accounts: 'oi' }, 'texto']) assert.deepEqual(dados.contasDoSeletor(p, portas), []);
  assert.equal(dados.contasDoSeletor({ accounts: [{ id: 5 }] }, portas)[0]!.nome, 'Conta 5');
  assert.equal(dados.contasDoSeletor({ accounts: [{ id: 5 }] }, portas)[0]!.papel, 'agent', 'sem papel no perfil = o menor');
});

test('DADOS: os selos só leem unidades RESOLVIDAS — um slug do mapa sem unidade cadastrada não vira «desligado» nem «misto»; nenhum resolvido = sem dado', () => {
  const comFantasma: PortasDoSeletor = { ...portas, unidadesDaConta: (c) => (c === 1 ? ['doutor-hernia-cidade-um', 'slug-sem-cadastro'] : c === 3 ? ['slug-sem-cadastro'] : portas.unidadesDaConta(c)) };
  const r = dados.contasDoSeletor(PERFIS.admin, comFantasma);
  const um = r.find((c) => c.conta === 1)!;
  assert.deepEqual([um.ia, um.capi, um.origem], ['ligado', 'ligado', 'ligado'], 'o slug fantasma não rebaixa a unidade boa para «misto»');
  const so = r.find((c) => c.conta === 3)!;
  assert.deepEqual([so.ia, so.capi, so.origem], [null, null, null], 'só slug sem cadastro: «Sem dados de status», não «a ligar»');
  const hernia = dados.contasDoSeletor({ accounts: [{ id: 7, name: 'Nova', role: 'agent' }] }, { ...portas, unidadesDaConta: () => ['doutor-hernia-nova'] })[0]!;
  assert.deepEqual([hernia.slug, hernia.marca, hernia.cidade, hernia.numeros, hernia.demo], [null, 'outra', null, null, false], 'slug sem cadastro não afirma logo da franquia nem «conta própria»');
});

test('DADOS: a conta de treino é reconhecida pelo slug REAL (demo-hortolandia) e pelo antigo (clinica-demonstracao): por último, demo=true, sem selos de status', () => {
  for (const slug of ['demo-hortolandia', 'clinica-demonstracao']) {
    const p: PortasDoSeletor = { ...portas, unidadesDaConta: (c) => (c === 2 ? [slug] : portas.unidadesDaConta(c)), unidade: (s) => (s === slug ? { nomeDaClinica: 'Clínica Demonstração', cidade: '', endereco: '', numeros: 1 } : portas.unidade(s)), estado: () => 'ligado' };
    const r = dados.contasDoSeletor(PERFIS.admin, p);
    assert.equal(r[r.length - 1]!.conta, 2, `${slug}: a demonstração sai por último`);
    assert.equal(r[r.length - 1]!.demo, true, slug);
    assert.equal(r.find((c) => c.conta === 1)!.demo, false);
  }
  const demo = dados.contasDoSeletor(PERFIS.admin, portas).find((c) => c.conta === 2)!;
  assert.equal(demo.slug, 'demo-hortolandia');
  assert.equal(demo.demo, true, 'a conta 2 de verdade (slug do treino) é a demonstração');
  assert.equal(ui.LOGICA_SELETOR_CONTA.includes('Modo treino'), true);
  assert.deepEqual(LOGICA.selosDaConta!(demo), [{ classe: 'neutro', texto: 'Modo treino' }], 'e a tela mostra «Modo treino», não «IA ativa»');
});

test('PORTÃO: sem lista de e-mails o seletor está desligado; e-mail confere em minúsculas e sem espaço; lixo é ignorado', () => {
  assert.deepEqual(dados.emailsDoSeletor({}), []);
  assert.deepEqual(dados.emailsDoSeletor({ CHATWOOT_SELETOR_CONTA_EMAILS: ' Ana@Exemplo.test ; "bia@exemplo.test", lixo ' }), ['ana@exemplo.test', 'bia@exemplo.test']);
  assert.equal(dados.seletorLiberadoParaEmail('ANA@exemplo.TEST', { CHATWOOT_SELETOR_CONTA_EMAILS: 'ana@exemplo.test' }), true);
  assert.equal(dados.seletorLiberadoParaEmail('outra@exemplo.test', { CHATWOOT_SELETOR_CONTA_EMAILS: 'ana@exemplo.test' }), false);
  assert.equal(dados.seletorLiberadoParaEmail(null, { CHATWOOT_SELETOR_CONTA_EMAILS: 'ana@exemplo.test' }), false);
  assert.equal(dados.seletorLiberadoParaEmail('ana@exemplo.test', {}), false);
});

// ───────────── 2. a API ─────────────
function resp() {
  const r = { codigo: 200, corpo: undefined as any, cab: {} as Record<string, string>, status(n: number) { r.codigo = n; return r; }, json(c: unknown) { r.corpo = c; return r; }, set(k: string, v: string) { r.cab[k] = v; return r; } };
  return r;
}
const asRes = (r: ReturnType<typeof resp>) => r as unknown as Response;
const pedido = (login: string | null) => {
  const h: Record<string, string> = {};
  if (login) Object.assign(h, { 'x-cw-token': login, 'x-cw-client': 'c', 'x-cw-uid': 'u@exemplo.test' });
  return { query: {}, ip: '1.1.1.1', get: (n: string) => h[n.toLowerCase()] } as unknown as Request;
};
beforeEach(() => {
  _esquecerSessoesConferidas();
  _usarNoSeletor(portas);
  chamadasAoChatwoot = 0;
  delete process.env.CHATWOOT_SELETOR_CONTA_EMAILS;
});

test('API: DESLIGADA por padrão — 404 «desligado» sem nem conferir a sessão (nenhuma consulta ao Chatwoot)', async () => {
  const r = resp();
  await seletorContaHandler(pedido('admin'), asRes(r));
  assert.equal(r.codigo, 404);
  assert.deepEqual(r.corpo, { desligado: true });
  assert.equal(chamadasAoChatwoot, 0);
  assert.equal(r.cab['Cache-Control'], 'no-store');
});

test('API: sem login, login inválido e e-mail FORA da lista dão a MESMA resposta que o desligado (404 «desligado»): ligado não se denuncia, e ninguém descobre quem está na lista', async () => {
  const desligado = resp(); await seletorContaHandler(pedido('admin'), asRes(desligado)); // chave vazia
  process.env.CHATWOOT_SELETOR_CONTA_EMAILS = 'ana@exemplo.test';
  const sem = resp(); await seletorContaHandler(pedido(null), asRes(sem));
  const ruim = resp(); await seletorContaHandler(pedido('naoexiste'), asRes(ruim));
  const fora = resp(); await seletorContaHandler(pedido('fora'), asRes(fora));
  for (const [nome, r] of [['sem login', sem], ['login inválido', ruim], ['fora da lista', fora]] as const) {
    assert.equal(r.codigo, desligado.codigo, nome);
    assert.deepEqual(r.corpo, desligado.corpo, nome);
    assert.equal(r.cab['Cache-Control'], 'no-store', nome);
  }
  assert.equal(desligado.codigo, 404);
  assert.deepEqual(desligado.corpo, { desligado: true });
  assert.ok(!JSON.stringify(fora.corpo).includes('Cidade'));
});

test('API: e-mail da lista recebe SÓ as contas do próprio perfil (a lista nunca vem do pedido), com quem e os selos; sem cache', async () => {
  process.env.CHATWOOT_SELETOR_CONTA_EMAILS = 'ana@exemplo.test';
  const pedidoComConta = pedido('admin');
  (pedidoComConta as unknown as { query: Record<string, string> }).query = { conta: '99', contas: '1,2,3,99' };
  const r = resp();
  await seletorContaHandler(pedidoComConta, asRes(r));
  assert.equal(r.codigo, 200);
  assert.deepEqual(r.corpo.quem, { nome: 'Ana Admin', email: 'ana@exemplo.test' });
  assert.deepEqual(r.corpo.contas.map((c: { conta: number }) => c.conta), [1, 3, 4, 2]);
  assert.ok(!r.corpo.contas.some((c: { conta: number }) => c.conta === 99), 'conta pedida que não é do perfil nunca aparece');
  assert.equal(r.cab['Cache-Control'], 'no-store');
  assert.ok(!JSON.stringify(r.corpo).includes('token'), 'nenhum segredo na resposta');
});

test('CORS: o endereço da API está liberado só para as origens do Chatwoot, só GET, só com os cabeçalhos de login', () => {
  const ok = corsDoAssistente('/api/public/funil/contas-status', 'https://chatwoot.exemplo.test', 'https://chatwoot.exemplo.test');
  assert.deepEqual(ok?.methods, ['GET', 'OPTIONS']);
  assert.deepEqual(ok?.allowedHeaders, ['X-CW-Token', 'X-CW-Client', 'X-CW-Uid']);
  assert.equal(ok?.credentials, false);
  assert.equal(corsDoAssistente('/api/public/funil/contas-status', 'https://estranho.exemplo.test', 'https://chatwoot.exemplo.test'), null);
});

// ───────────── 3. o CSS ─────────────
test('CSS: toda regra começa em html[data-dd-seletor], sem barra invertida, imagens só data:, nada de @import nem url externa', () => {
  const css = ui.CSS_SELETOR_CONTA;
  assert.ok(!css.includes('\\'), 'sem barra invertida');
  assert.ok(!/@import|url\(\s*["']?https?:|url\(\s*["']?\/\//i.test(css));
  const linhas = css.split('\n').map((l) => l.trim()).filter(Boolean);
  let regras = 0;
  for (const l of linhas) {
    if (l.startsWith('@media') || l === '}') continue;
    regras++;
    const seletor = l.slice(0, l.indexOf('{'));
    for (const parte of seletor.split(',')) assert.ok(parte.trim().startsWith('html[data-dd-seletor]'), 'fora do escopo: ' + parte);
  }
  assert.ok(regras > 40, 'o CSS não está vazio');
  assert.ok(!/(^|[^-\w])(body|html|#app|aside|main)\s*\{/.test(css.replace(/html\[data-dd-seletor\]\s+body\{overflow:hidden!important\}/, '')), 'nenhum seletor solto');
  assert.ok(ui.LOGICA_SELETOR_CONTA.length > 100);
});

// ───────────── 4. a lógica pura ─────────────
const LOGICA = new Function('return ' + ui.LOGICA_SELETOR_CONTA)() as Record<string, (...a: any[]) => any>;

test('LÓGICA: os selos por estado — ligado verde, seco «em treino», desligado âmbar «a ligar» (a IA desligada é cinza), misto âmbar, sem dado = nada', () => {
  const tabela: Array<[string, string, string, string]> = [
    ['ia', 'ligado', 'ok', 'IA ativa'], ['ia', 'seco', 'treino', 'IA em treino'], ['ia', 'desligado', 'neutro', 'IA desligada'], ['ia', 'misto', 'aviso', 'IA em parte'],
    ['capi', 'ligado', 'ok', 'Traqueamento'], ['capi', 'seco', 'treino', 'Traq. em treino'], ['capi', 'desligado', 'aviso', 'Traq. a ligar'], ['capi', 'misto', 'aviso', 'Traq. em parte'],
    ['origem', 'ligado', 'ok', 'Rastreio'], ['origem', 'seco', 'treino', 'Rastreio em treino'], ['origem', 'desligado', 'aviso', 'Rastreio a ligar'], ['origem', 'misto', 'aviso', 'Rastreio em parte'],
  ];
  for (const [k, e, classe, texto] of tabela) assert.deepEqual(LOGICA.selo!(k, e), { classe, texto }, `${k}/${e}`);
  assert.equal(LOGICA.selo!('ia', null), null);
  assert.equal(LOGICA.selo!('ia', 'lixo'), null);
  assert.equal(LOGICA.selo!('outra', 'ligado'), null);
  const base = { ia: 'ligado', capi: 'desligado', origem: 'seco', demo: false };
  assert.deepEqual(LOGICA.selosDaConta!(base).map((s: { texto: string }) => s.texto), ['IA ativa', 'Traq. a ligar', 'Rastreio em treino']);
  assert.deepEqual(LOGICA.selosDaConta!({ ...base, demo: true }), [{ classe: 'neutro', texto: 'Modo treino' }]);
  assert.deepEqual(LOGICA.selosDaConta!({ ia: null, capi: null, origem: null, demo: false }), [{ classe: 'neutro', texto: 'Sem dados de status' }]);
  assert.equal(LOGICA.pontoDaConta!({ ia: 'ligado', demo: false }), 'on');
  assert.equal(LOGICA.pontoDaConta!({ ia: 'seco', demo: false }), 'off');
  assert.equal(LOGICA.pontoDaConta!({ ia: 'seco', demo: true }), null);
  assert.equal(LOGICA.pontoDaConta!({ ia: 'desligado', demo: false }), 'off');
  assert.equal(LOGICA.pontoDaConta!({ ia: null, demo: false }), null, 'sem dado de status não se afirma «desligada»');
  assert.equal(LOGICA.pontoDaConta!({ ia: 'misto', demo: false }), null, 'só em parte: nem «ativa» nem «desligada»');
});

test('LÓGICA: subtítulo, contagem (lendo «…», falhou «—», nunca um zero inventado), busca sem acento, iniciais, chegada só no painel, endereço da conta', () => {
  assert.equal(LOGICA.subtitulo!({ cidade: 'Cidade Um · PA', numeros: 2, demo: false, slug: 'a' }), 'Cidade Um · PA · 2 números');
  assert.equal(LOGICA.subtitulo!({ cidade: null, numeros: 1, demo: false, slug: 'a' }), 'conta própria · 1 número');
  assert.equal(LOGICA.subtitulo!({ cidade: null, numeros: null, demo: false, slug: null }), '');
  assert.equal(LOGICA.subtitulo!({ cidade: null, numeros: 1, demo: true, slug: 'a' }), 'para treinar a equipe · 1 número');
  assert.deepEqual(LOGICA.contagem!({ demo: false }, undefined), { valor: '…', rotulo: '' });
  assert.deepEqual(LOGICA.contagem!({ demo: false }, null), { valor: '—', rotulo: 'sem leitura' });
  assert.deepEqual(LOGICA.contagem!({ demo: false }, 0), { valor: '0', rotulo: 'abertas' });
  assert.deepEqual(LOGICA.contagem!({ demo: true }, 0), { valor: '', rotulo: 'sem conversas' });
  assert.deepEqual(LOGICA.contagem!({ demo: false }, 1), { valor: '1', rotulo: 'aberta' });
  assert.deepEqual(LOGICA.contagem!({ demo: false }, 119), { valor: '119', rotulo: 'abertas' });
  const lista = [{ nome: 'Doutor Hérnia Timbó', cidade: 'Timbó · SC' }, { nome: 'Instituto Trauma', cidade: null }, { nome: 'Clínica Demonstração', cidade: null }];
  assert.deepEqual(LOGICA.filtrar!(lista, 'timbo').map((c: { nome: string }) => c.nome), ['Doutor Hérnia Timbó']);
  assert.deepEqual(LOGICA.filtrar!(lista, 'HERNIA tim').length, 1);
  assert.deepEqual(LOGICA.filtrar!(lista, 'clinica demo').length, 1);
  assert.deepEqual(LOGICA.filtrar!(lista, '  ').length, 3);
  assert.deepEqual(LOGICA.filtrar!(lista, 'zzz'), []);
  assert.equal(LOGICA.iniciais!('Doutor Hérnia Timbó'), 'TI');
  assert.equal(LOGICA.iniciais!('Instituto Trauma'), 'IT');
  assert.equal(LOGICA.iniciais!(''), '?');
  assert.deepEqual(LOGICA.cor!('Instituto Trauma'), LOGICA.cor!('Instituto Trauma'), 'a cor da clínica é sempre a mesma');
  assert.deepEqual(LOGICA.cor!('Clínica Demonstração', true), ['#8b97b5', '#59647f'], 'a demonstração é cinza');
  assert.equal(LOGICA.iniciaisDaPessoa!('Ana Maria Admin', 'x@y.z'), 'AA');
  assert.equal(LOGICA.iniciaisDaPessoa!('', 'doutordigital@x.z'), 'DO');
  for (const [p, visto, esperado] of [
    ['/app/accounts/1/dashboard', false, true], ['/app/accounts/12/dashboard/', false, true], ['/app/accounts/1', false, true],
    ['/app/accounts/1/conversations/55', false, false], ['/app/accounts/1/contacts/9', false, false], ['/app/accounts/1/settings/inbox/list', false, false],
    ['/app/login', false, false], ['/app', false, false], ['/app/accounts/1/dashboard', true, false],
  ] as Array<[string, boolean, boolean]>) assert.equal(LOGICA.ehChegada!(p, visto), esperado, `${p} visto=${visto}`);
  assert.equal(LOGICA.contaDaUrl!('/app/accounts/7/conversations/1'), 7);
  assert.equal(LOGICA.contaDaUrl!('/app/login'), null);
  assert.equal(LOGICA.endereco!(7), '/app/accounts/7/dashboard');
  assert.equal(LOGICA.endereco!('7; alert(1)'), '/app/accounts/NaN/dashboard', 'conta que não é número nunca vira endereço útil');
  assert.equal(LOGICA.subDaTela!([{ papel: 'administrator' }, { papel: 'administrator' }]), 'Você é administrador de todas. Escolha uma para abrir o atendimento.');
  assert.equal(LOGICA.subDaTela!([{ papel: 'administrator' }, { papel: 'agent' }]), 'Escolha uma para abrir o atendimento.');
});

// ───────────── 5. o bloco inteiro num DOM mínimo ─────────────
class Texto { nodeType = 3; parentNode: No | null = null; constructor(public nodeValue: string) {} get textContent(): string { return this.nodeValue; } }
class No {
  nodeType = 1; tagName: string; children: Array<No | Texto> = []; parentNode: No | null = null; attrs: Record<string, string> = {}; style: Record<string, string> = {};
  value = ''; hidden = false; href = ''; src = ''; alt = ''; id = ''; type = ''; title = ''; placeholder = ''; autocomplete = '';
  ouvintes = new Map<string, Array<(ev: any) => void>>();
  constructor(tag: string, public doc?: Doc) { this.tagName = tag.toUpperCase(); }
  get childNodes(): Array<No | Texto> { return this.children; }
  get classList() { const o = this; return { add: (k: string) => { if (!o.classes.includes(k)) o.className = [...o.classes, k].join(' '); }, remove: (k: string) => { o.className = o.classes.filter((c) => c !== k).join(' '); } }; }
  get nextSibling(): No | Texto | null { const i = this.parentNode ? this.parentNode.children.indexOf(this) : -1; return i >= 0 ? this.parentNode!.children[i + 1] ?? null : null; }
  get isConnected(): boolean { for (let n: No | null = this; n; n = n.parentNode) if (n.tagName === 'HTML') return true; return false; }
  insertBefore<T extends No | Texto>(n: T, ref: No | Texto | null): T { this.solta(n); const i = ref ? this.children.indexOf(ref) : -1; if (i < 0) this.children.push(n); else this.children.splice(i, 0, n); return n; }
  replaceChild(novo: No, velho: No) { this.solta(novo); const i = this.children.indexOf(velho); this.children[i] = novo; velho.parentNode = null; return velho; }
  cloneNode(fundo: boolean): No { const c = new No(this.tagName, this.doc); c.attrs = { ...this.attrs }; c.href = this.href; if (fundo) for (const f of this.children) c.appendChild(f instanceof No ? f.cloneNode(true) : new Texto(f.nodeValue)); return c; }
  get className(): string { return this.attrs.class ?? ''; }
  set className(v: string) { this.attrs.class = v; }
  get classes(): string[] { return this.className.split(/\s+/).filter(Boolean); }
  setAttribute(k: string, v: string) { this.attrs[k] = String(v); }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  removeAttribute(k: string) { delete this.attrs[k]; }
  hasAttribute(k: string) { return k in this.attrs; }
  private solta(n: No | Texto) { if (n.parentNode) n.parentNode.children = n.parentNode.children.filter((c) => c !== n); n.parentNode = this; }
  appendChild<T extends No | Texto>(n: T): T { this.solta(n); this.children.push(n); return n; }
  removeChild(n: No | Texto) { this.children = this.children.filter((c) => c !== n); n.parentNode = null; return n; }
  get textContent(): string { return this.children.map((c) => c.textContent).join(''); }
  set textContent(t: string) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; if (t) this.appendChild(new Texto(t)); }
  set innerHTML(h: string) { this.children = []; for (const m of h.matchAll(/<([a-zA-Z]+)/g)) this.appendChild(new No(m[1]!, this.doc)); }
  *descendentes(): Generator<No> { for (const c of this.children) if (c instanceof No) { yield c; yield* c.descendentes(); } }
  querySelectorAll(sel: string): No[] { return [...this.descendentes()].filter((n) => n.matches(sel)); }
  querySelector(sel: string): No | null { return this.querySelectorAll(sel)[0] ?? null; }
  matches(sel: string): boolean {
    return sel.split(',').some((g) => {
      const cs = g.trim().split(/\s+(?=(?:[^"]*"[^"]*")*[^"]*$)/); let n: No | null = this;
      const um = (x: No, c: string) => {
        const m = /^([a-zA-Z0-9]*)((?:\.[\w-]+|\[[^\]]+\])*)$/.exec(c); if (!m) throw new Error('seletor que o DOM de teste não entende: ' + c);
        if (m[1] && x.tagName !== m[1].toUpperCase()) return false;
        return (m[2]!.match(/\.[\w-]+|\[[^\]]+\]/g) ?? []).every((p) => {
          if (p[0] === '.') return x.classes.includes(p.slice(1));
          const a = /^\[([\w-]+)(?:([*^]?)="([^"]*)")?\]$/.exec(p); if (!a) throw new Error('atributo que o DOM de teste não entende: ' + p);
          const v = x.attrs[a[1]!]; if (a[3] === undefined) return v !== undefined; return a[2] === '*' ? (v ?? '').includes(a[3]) : a[2] === '^' ? (v ?? '').startsWith(a[3]) : v === a[3];
        });
      };
      if (!um(this, cs[cs.length - 1]!)) return false;
      for (let i = cs.length - 2; i >= 0; i--) { n = n.parentNode; while (n && !um(n, cs[i]!)) n = n.parentNode; if (!n) return false; }
      return true;
    });
  }
  closest(sel: string): No | null { for (let n: No | null = this; n; n = n.parentNode) if (n.matches(sel)) return n; return null; }
  contains(o: No | null): boolean { for (let n: No | null = o; n; n = n.parentNode) if (n === this) return true; return false; }
  addEventListener(t: string, f: (ev: any) => void) { this.ouvintes.set(t, [...(this.ouvintes.get(t) ?? []), f]); }
  focus() { if (this.doc) this.doc.activeElement = this; }
  get total(): number { let n = 0; for (const l of this.ouvintes.values()) n += l.length; return n; }
}
type Ouvinte = (ev: Record<string, unknown>) => void;
class Doc {
  documentElement = new No('html', this); head = new No('head', this); body = new No('body', this); activeElement: No | null = null; cookie = '';
  ouvintes = new Map<string, Set<Ouvinte>>();
  constructor() { this.documentElement.appendChild(this.head); this.documentElement.appendChild(this.body); }
  querySelector(sel: string) { return this.documentElement.querySelector(sel); }
  querySelectorAll(sel: string) { return this.documentElement.querySelectorAll(sel); }
  createElement(t: string) { return new No(t, this); }
  createElementNS(_n: string, t: string) { return new No(t, this); }
  createTextNode(t: string) { return new Texto(t); }
  addEventListener(t: string, f: Ouvinte) { if (!this.ouvintes.has(t)) this.ouvintes.set(t, new Set()); this.ouvintes.get(t)!.add(f); }
  removeEventListener(t: string, f: Ouvinte) { this.ouvintes.get(t)?.delete(f); }
  disparar(t: string, ev: Record<string, unknown>) { for (const f of [...(this.ouvintes.get(t) ?? [])]) f(ev); }
  get total() { let n = 0; for (const s of this.ouvintes.values()) n += s.size; return n; }
}

const SESSAO = 'cw_d_session_info=' + encodeURIComponent(JSON.stringify({ 'access-token': 'tk', client: 'cl', uid: 'ana@exemplo.test' }));
type Mundo = ReturnType<typeof mundo>;
type Opcoes = {
  caminho?: string; hash?: string; semSessao?: boolean; menu?: boolean; visto?: boolean; storageQuebrado?: boolean; setItemFalha?: boolean;
  servidor?: { status?: number; corpo?: unknown; cai?: boolean; pendura?: boolean }; abertas?: Record<number, number | 'erro'>;
};
const RESPOSTA_PADRAO = () => ({
  quem: { nome: 'Ana Admin', email: 'ana@exemplo.test' },
  contas: dados.contasDoSeletor(PERFIS.admin, portas),
});
function mundo(op: Opcoes = {}) {
  const doc = new Doc();
  if (!op.semSessao) doc.cookie = SESSAO;
  const location = { pathname: op.caminho ?? '/app/accounts/1/dashboard', search: '', hash: op.hash ?? '', assign(u: string) { assinados.push(u); } };
  const assinados: string[] = [];
  const armazem = new Map<string, string>(op.visto ? [['dd-seletor-visto', '1']] : []);
  const gravacoesSessao: Array<[string, string]> = [];
  const sessionStorage = op.storageQuebrado
    ? { getItem() { throw new Error('bloqueado'); }, setItem() { throw new Error('bloqueado'); } }
    : op.setItemFalha
    ? { getItem: (k: string) => armazem.get(k) ?? null, setItem() { throw new Error('QuotaExceededError'); } }
    : { getItem: (k: string) => armazem.get(k) ?? null, setItem: (k: string, v: string) => { gravacoesSessao.push([k, v]); armazem.set(k, v); } };
  const localStorage = { getItem() { throw new Error('o seletor não lê o localStorage'); }, setItem() { throw new Error('o seletor não grava no localStorage'); }, removeItem() { throw new Error('o seletor não mexe no localStorage'); } };
  const pedidos: Array<{ url: string; metodo: string; cab: Record<string, string> }> = [];
  const voo = { agora: 0, maximo: 0 };
  const fetchF = (url: string, init?: { method?: string; headers?: Record<string, string> }) => {
    pedidos.push({ url, metodo: init?.method ?? 'GET', cab: init?.headers ?? {} });
    const resp = (status: number, corpo: unknown) => Promise.resolve({ status, ok: status >= 200 && status < 300, json: () => Promise.resolve(corpo) });
    if (url.includes('/api/public/funil/contas-status')) {
      if (op.servidor?.cai) return Promise.reject(new Error('sem rede'));
      if (op.servidor?.pendura) return new Promise(() => {});
      return resp(op.servidor?.status ?? 200, op.servidor?.corpo ?? RESPOSTA_PADRAO());
    }
    const m = /\/api\/v1\/accounts\/(\d+)\/conversations\/meta\?status=open/.exec(url);
    if (m) {
      const v = op.abertas?.[Number(m[1])];
      voo.agora++; voo.maximo = Math.max(voo.maximo, voo.agora);
      return new Promise((ok, falha) => setImmediate(() => { voo.agora--; if (v === 'erro') falha(new Error('falhou')); else ok({ status: 200, ok: true, json: () => Promise.resolve({ meta: { mine_count: 0, unassigned_count: 0, all_count: v ?? 0 } }) }); }));
    }
    return resp(404, {});
  };
  const ouvintesJanela: Array<[string, () => void]> = [];
  const navegacao: Array<[string, () => void]> = [];
  const janela: Record<string, unknown> = {};
  Object.assign(janela, { top: janela, addEventListener: (t: string, f: () => void) => ouvintesJanela.push([t, f]), navigation: { addEventListener: (t: string, f: () => void) => navegacao.push([t, f]) } });
  const history = { state: null, replaceState(_s: unknown, _t: string, u: string) { location.hash = u.includes('#') ? u.slice(u.indexOf('#')) : ''; } };
  const intervalos: Array<() => void> = [];
  // o menu da esquerda do Chatwoot (aside > nav > ul): «Contatos» e, se pedido, o item «Grupos» que a gente já põe (o seletor entra depois dos nossos)
  const menuDoCrm = () => {
    const aside = doc.createElement('aside'), nav = doc.createElement('nav'), ul = doc.createElement('ul'); aside.appendChild(nav); nav.appendChild(ul);
    const li = doc.createElement('li'), a = doc.createElement('a'), ic = doc.createElement('span'), tx = doc.createElement('span');
    a.setAttribute('href', '/app/accounts/1/contacts'); a.className = 'router-link-active text-n-slate-12 bg-n-alpha-2 font-medium'; ic.className = 'i-lucide-contact size-4'; tx.textContent = 'Contatos';
    a.appendChild(ic); a.appendChild(tx); li.appendChild(a); ul.appendChild(li);
    const gr = doc.createElement('li'); gr.setAttribute('data-grupos-menu', '1'); gr.textContent = 'Grupos'; ul.appendChild(gr);
    const fim = doc.createElement('li'); fim.textContent = 'Configurações'; ul.appendChild(fim);
    doc.body.appendChild(aside);
    return { aside, ul, li, gr, fim };
  };
  const menu = op.menu ? menuDoCrm() : null;
  const observadores: Array<{ cb: () => void; ativo: boolean }> = [];
  class FalsoObservador { o = { cb: () => {}, ativo: false }; constructor(cb: () => void) { this.o.cb = cb; observadores.push(this.o); } observe() { this.o.ativo = true; } disconnect() { this.o.ativo = false; } }
  const rodar = (js: string) => new Function('window', 'document', 'location', 'sessionStorage', 'localStorage', 'fetch', 'history', 'setInterval', 'clearInterval', 'MutationObserver', js)(
    janela, doc, location, sessionStorage, localStorage, fetchF, history, (f: () => void) => { intervalos.push(f); return intervalos.length; }, () => {}, FalsoObservador,
  );
  return {
    doc, location, assinados, gravacoesSessao, pedidos, voo, janela, ouvintesJanela, navegacao, intervalos, armazem, rodar, menu, observadores, criarMenu: menuDoCrm, op,
    mutar() { for (const o of observadores) if (o.ativo) o.cb(); },
    avisarRota(caminho?: string) { if (caminho) location.pathname = caminho; for (const [, f] of navegacao) f(); },
    avisarHash(h: string) { location.hash = h; for (const [t, f] of ouvintesJanela) if (t === 'hashchange') f(); },
    raiz: () => doc.body.children.find((c): c is No => c instanceof No && c.id === 'dd-seletor') ?? null,
  };
}
const JS = ui.seletorContaJs('"https://agente.exemplo.test"', { CHATWOOT_SELETOR_CONTA_EMAILS: 'ana@exemplo.test' });
const tick = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
async function abertoPorHash(op: Opcoes = {}): Promise<Mundo> { const m = mundo({ hash: '#clinicas', ...op }); m.rodar(JS); await tick(); return m; }
const cartoes = (m: Mundo) => m.raiz()!.querySelectorAll('.dd-sc-card');
const nomeDe = (c: No) => c.querySelector('.dd-sc-nome')!.textContent;
const selosDe = (c: No) => c.querySelectorAll('.dd-sc-chip').map((x) => x.textContent);
const classesDosSelos = (c: No) => c.querySelectorAll('.dd-sc-chip').map((x) => x.classes.filter((k) => k !== 'dd-sc-chip').join(','));
let ultimoStop = false;
function tecla(m: Mundo, key: string, extra: Record<string, unknown> = {}) { let impediu = false; ultimoStop = false; m.doc.disparar('keydown', { type: 'keydown', key, preventDefault() { impediu = true; }, stopPropagation() { ultimoStop = true; }, ...extra }); return impediu; }
function clicar(alvo: No, extra: Record<string, unknown> = {}) {
  let impediu = false; const ev = { type: 'click', target: alvo, button: 0, preventDefault() { impediu = true; }, stopPropagation() {}, ...extra };
  for (let n: No | null = alvo; n; n = n.parentNode) for (const f of n.ouvintes.get('click') ?? []) f(ev);
  return impediu;
}

test('TELA: o servidor desligado (lista vazia) = o bloco NEM entra no menu.js, nem um byte, e o menu.js que entra com a chave parseia', () => {
  assert.equal(ui.seletorContaJs('"x"', {}), '');
  assert.equal(ui.seletorContaLigado({}), false);
  assert.equal(ui.seletorContaLigado({ CHATWOOT_SELETOR_CONTA_EMAILS: ' , ; ' }), false);
  const sem = montarMenuJs('https://agente.exemplo.test');
  assert.ok(!sem.includes('__ddSeletorConta'));
  for (const marca of ['data-dd-clinicas-menu', 'Trocar de clínica', 'ddAbrirSeletorDeClinica', '#clinicas', 'dd-seletor', 'contas-status']) assert.ok(!sem.includes(marca), `sem a lista nem «${marca}» entra no menu.js`);
  assert.equal(montarMenuJs('https://agente.exemplo.test', [], {}, [], []), sem, 'só os dados do ambiente mudam o menu: a chave do seletor desligada não deixa rastro');
  new Function(sem); // parseia
  process.env.CHATWOOT_SELETOR_CONTA_EMAILS = 'ana@exemplo.test';
  try {
    const com = montarMenuJs('https://agente.exemplo.test');
    assert.ok(com.includes('__ddSeletorConta') && com.includes('"https://agente.exemplo.test"'));
    new Function(com); // erro de sintaxe derrubaria o menu, a assistente e o guia
    assert.ok(com.includes(';try{\n(function(){\n  if (window.top !== window || window.__ddSeletorConta)'), 'bloco independente: um try só dele');
    assert.ok(!com.includes('ana@exemplo.test'), 'e-mail de ninguém vai no arquivo público');
    // PROVA DO «0 BYTE»: ligado = o desligado + o bloco do seletor NO FIM, e mais nada (nem uma linha no menu em si)
    assert.equal(com, sem + ';try{\n' + ui.seletorContaJs('"https://agente.exemplo.test"', process.env) + '\n}catch(e){}\n');
  } finally { delete process.env.CHATWOOT_SELETOR_CONTA_EMAILS; }
  new Function(JS);
});

test('TELA: #clinicas abre; um cartão por clínica na ordem, com o nome, o subtítulo, os 3 selos certos por estado e o painel do usuário', async () => {
  const m = await abertoPorHash();
  assert.equal(m.doc.documentElement.hasAttribute('data-dd-seletor'), true);
  const raiz = m.raiz()!;
  assert.equal(raiz.getAttribute('role'), 'dialog');
  assert.equal(raiz.querySelector('h1')!.textContent, 'Em qual clínica você quer entrar?');
  assert.equal(raiz.querySelector('.dd-sc-sub')!.textContent, 'Você é administrador de todas. Escolha uma para abrir o atendimento.');
  assert.equal(raiz.querySelector('.dd-sc-mail')!.textContent, 'ana@exemplo.test');
  assert.equal(raiz.querySelector('.dd-sc-av')!.textContent, 'AA');
  const c = cartoes(m);
  assert.deepEqual(c.map(nomeDe), ['Doutor Hérnia Cidade Um', 'Doutor Hérnia Cidade Sem Unidade', 'Instituto Exemplo', 'Clínica Demonstração']);
  assert.deepEqual(selosDe(c[0]!), ['IA ativa', 'Traqueamento', 'Rastreio']);
  assert.deepEqual(classesDosSelos(c[0]!), ['dd-sc-ok', 'dd-sc-ok', 'dd-sc-ok']);
  assert.equal(c[0]!.querySelector('.dd-sc-cid')!.textContent, 'Cidade Um · PA · 2 números');
  assert.deepEqual(selosDe(c[1]!), ['Sem dados de status'], 'conta sem unidade: sem selo inventado');
  assert.deepEqual(selosDe(c[2]!), ['IA ativa', 'Traq. a ligar', 'Rastreio em treino']);
  assert.deepEqual(classesDosSelos(c[2]!), ['dd-sc-ok', 'dd-sc-aviso', 'dd-sc-treino']);
  assert.deepEqual(selosDe(c[3]!), ['Modo treino']);
  assert.ok(c[3]!.querySelector('.dd-sc-tag')!.textContent === 'Demonstração');
  assert.ok(c[0]!.querySelector('img'), 'Doutor Hérnia: a logo da franquia');
  assert.match(c[0]!.querySelector('img')!.src, /^data:image\//, 'logo só em data:');
  assert.ok(!c[2]!.querySelector('img'), 'as outras: a inicial colorida');
  assert.equal(c[2]!.querySelector('.dd-sc-ava')!.textContent, 'IE');
  assert.deepEqual(c.map((x) => x.href), ['/app/accounts/1/dashboard', '/app/accounts/3/dashboard', '/app/accounts/4/dashboard', '/app/accounts/2/dashboard']);
  assert.ok(c[0]!.querySelector('.dd-sc-dot') && !c[0]!.querySelector('.dd-sc-dot')!.classes.includes('dd-sc-off'), 'IA ativa = ponto verde');
  assert.ok(c[2]!.querySelector('.dd-sc-dot'));
  assert.equal(c[1]!.querySelector('.dd-sc-dot'), null, 'conta sem dado de status: sem ponto');
  assert.equal(c[3]!.querySelector('.dd-sc-dot'), null, 'demonstração: sem ponto');
  assert.equal(raiz.querySelector('.dd-sc-rodape')!.textContent, 'Mais clínicas aparecem aqui assim que saem do Kommo e entram no CRM.');
});

test('TELA: as conversas abertas vêm do PRÓPRIO Chatwoot (conta a conta, com o login), 4 por vez; falha = «—», nunca um zero inventado; a demonstração sem conversa diz «sem conversas»', async () => {
  const m = await abertoPorHash({ abertas: { 1: 119, 3: 'erro', 4: 79, 2: 0 } });
  const c = cartoes(m);
  const num = (x: No) => [x.querySelector('.dd-sc-val b')!.textContent, x.querySelector('.dd-sc-val small')!.textContent];
  assert.deepEqual(num(c[0]!), ['119', 'abertas']);
  assert.deepEqual(num(c[1]!), ['—', 'sem leitura']);
  assert.deepEqual(num(c[2]!), ['79', 'abertas']);
  assert.deepEqual(num(c[3]!), ['', 'sem conversas']);
  const metas = m.pedidos.filter((p) => p.url.includes('/conversations/meta'));
  assert.deepEqual(metas.map((p) => p.url).sort(), [1, 2, 3, 4].map((n) => `/api/v1/accounts/${n}/conversations/meta?status=open`));
  for (const p of metas) assert.deepEqual([p.cab['access-token'], p.cab.client, p.cab.uid], ['tk', 'cl', 'ana@exemplo.test']);
});

test('TELA: com muitas clínicas as conversas abertas são lidas 4 por vez (14 contas não viram 14 pedidos de uma vez ao Chatwoot) e todas chegam ao cartão', async () => {
  const contas = Array.from({ length: 14 }, (_, i) => ({ conta: i + 1, nome: 'Clínica ' + (i + 1), papel: 'administrator', slug: 's' + i, demo: false, marca: 'outra', cidade: null, numeros: 1, ia: 'ligado', capi: 'ligado', origem: 'ligado' }));
  const abertas = Object.fromEntries(contas.map((c) => [c.conta, c.conta * 10]));
  const m = await abertoPorHash({ servidor: { corpo: { quem: {}, contas } }, abertas });
  assert.equal(m.voo.maximo, 4);
  assert.deepEqual(cartoes(m).map((c) => c.querySelector('.dd-sc-val b')!.textContent), contas.map((c) => String(c.conta * 10)));
});

test('TELA: SÓ LÊ — todo pedido é GET, o localStorage nunca é tocado, o servidor recebe só o login em cabeçalho (nada na URL) e a única escrita é a marca «já mostrei» no sessionStorage', async () => {
  const m = await abertoPorHash();
  assert.ok(m.pedidos.length >= 5);
  assert.ok(m.pedidos.every((p) => p.metodo === 'GET'));
  const api = m.pedidos.find((p) => p.url.includes('contas-status'))!;
  assert.equal(api.url, 'https://agente.exemplo.test/api/public/funil/contas-status');
  assert.deepEqual(api.cab, { 'X-CW-Token': 'tk', 'X-CW-Client': 'cl', 'X-CW-Uid': 'ana@exemplo.test' });
  assert.deepEqual(m.gravacoesSessao, [['dd-seletor-visto', '1']], 'a única escrita: a marca «já mostrei» da aba');
});

test('TELA: texto vindo de fora NUNCA vira HTML — nome de clínica e e-mail com <img onerror> aparecem como texto puro e nenhum nó extra nasce', async () => {
  const mau = '<img src=x onerror=alert(1)>';
  const m = await abertoPorHash({ servidor: { corpo: { quem: { nome: mau, email: mau + '@x.test' }, contas: [{ conta: 1, nome: mau, papel: 'administrator', slug: 'a', demo: false, marca: 'outra', cidade: mau, numeros: 1, ia: 'ligado', capi: 'ligado', origem: 'ligado' }, { conta: 2, nome: 'Outra', papel: 'agent', slug: null, demo: false, marca: 'outra', cidade: null, numeros: null, ia: null, capi: null, origem: null }] } } });
  const raiz = m.raiz()!;
  assert.equal(cartoes(m)[0]!.querySelector('.dd-sc-nome')!.textContent, mau);
  assert.equal(raiz.querySelectorAll('img').length, 1, 'só a logo da marca no topo; o «img» do nome não virou nó');
  assert.ok(raiz.querySelector('.dd-sc-mail')!.textContent.startsWith('<img'));
  assert.ok(!raiz.querySelectorAll('.dd-sc-card').some((c) => c.querySelectorAll('img').length));
});

test('TELA: a busca esconde as clínicas sem acento nem maiúscula; sem resultado mostra o aviso; Enter abre a primeira que sobrou', async () => {
  const m = await abertoPorHash();
  const raiz = m.raiz()!, campo = raiz.querySelector('input')!;
  const digitar = (v: string) => { campo.value = v; for (const f of campo.ouvintes.get('input') ?? []) f({ target: campo }); };
  digitar('INSTITUTO');
  assert.deepEqual(cartoes(m).filter((c) => !c.hidden).map(nomeDe), ['Instituto Exemplo']);
  assert.equal(raiz.querySelector('.dd-sc-vazio')!.hidden, true);
  digitar('clinica demonstracao');
  assert.deepEqual(cartoes(m).filter((c) => !c.hidden).map(nomeDe), ['Clínica Demonstração']);
  digitar('zzz');
  assert.equal(cartoes(m).filter((c) => !c.hidden).length, 0);
  assert.equal(raiz.querySelector('.dd-sc-vazio')!.hidden, false);
  digitar('');
  assert.equal(cartoes(m).filter((c) => !c.hidden).length, 4);
  digitar('instituto');
  let impediu = false;
  for (const f of campo.ouvintes.get('keydown') ?? []) f({ key: 'Enter', preventDefault() { impediu = true; } });
  assert.equal(impediu, true);
  assert.deepEqual(m.assinados, ['/app/accounts/4/dashboard']);
});

test('TELA: clicar em OUTRA clínica abre a conta dela; na clínica em que já está só fecha; Ctrl/Cmd+clique e botão do meio ficam com o navegador', async () => {
  const m = await abertoPorHash({ caminho: '/app/accounts/1/conversations/55' });
  const [um, , inst] = cartoes(m) as [No, No, No];
  assert.ok(um.classes.includes('dd-sc-atual'));
  assert.ok(um.querySelectorAll('.dd-sc-tag').some((t) => t.textContent === 'Você está aqui'));
  assert.equal(clicar(inst.querySelector('.dd-sc-nome')!, { ctrlKey: true }), false, 'Ctrl+clique: não impede');
  assert.equal(clicar(inst, { metaKey: true }), false);
  assert.equal(clicar(inst, { button: 1 }), false);
  assert.deepEqual(m.assinados, []);
  assert.equal(clicar(inst.querySelector('.dd-sc-nome')!), true);
  assert.deepEqual(m.assinados, ['/app/accounts/4/dashboard']);
  clicar(um.querySelector('.dd-sc-ava')!);
  assert.equal(m.raiz(), null, 'na clínica atual só fecha');
  assert.deepEqual(m.assinados, ['/app/accounts/4/dashboard'], 'e não recarrega');
});

test('TELA: Esc e o ✕ desmontam TUDO — atributo, style, nós, ouvintes do documento — e o #clinicas sai do endereço; reabrir monta de novo sem sobra', async () => {
  for (const jeito of ['esc', 'x'] as const) {
    const m = await abertoPorHash();
    assert.ok(m.raiz());
    assert.equal(m.doc.head.querySelectorAll('style').length, 1);
    assert.equal(m.doc.total, 1);
    if (jeito === 'esc') assert.equal(tecla(m, 'Escape'), true);
    else clicar(m.raiz()!.querySelector('.dd-sc-x')!);
    assert.equal(m.raiz(), null, jeito);
    assert.equal(m.doc.documentElement.hasAttribute('data-dd-seletor'), false);
    assert.equal(m.doc.head.querySelectorAll('style').length, 0);
    assert.equal(m.doc.total, 0, 'nenhum ouvinte do documento sobra');
    assert.equal(m.location.hash, '');
    m.avisarHash('#clinicas'); await tick();
    assert.ok(m.raiz(), 'abre de novo');
    assert.equal(m.doc.head.querySelectorAll('style').length, 1);
    assert.equal(m.doc.body.children.filter((c) => c instanceof No && c.id === 'dd-seletor').length, 1);
  }
});

test('TELA: a tecla Tab fica presa dentro da tela (o foco não escapa para a página de trás)', async () => {
  const m = await abertoPorHash();
  const raiz = m.raiz()!;
  const foc = raiz.querySelectorAll('button').concat(raiz.querySelectorAll('a'), raiz.querySelectorAll('input'));
  assert.ok(foc.length >= 6);
  const fora = new No('button', m.doc); m.doc.activeElement = fora;
  assert.equal(tecla(m, 'Tab'), true, 'foco fora da tela volta para dentro');
  assert.ok(raiz.contains(m.doc.activeElement));
  const todos = [...raiz.descendentes()].filter((n) => ['BUTTON', 'A', 'INPUT'].includes(n.tagName));
  m.doc.activeElement = todos[todos.length - 1]!;
  assert.equal(tecla(m, 'Tab'), true);
  assert.equal(m.doc.activeElement, todos[0]);
  m.doc.activeElement = todos[0]!;
  assert.equal(tecla(m, 'Tab', { shiftKey: true }), true);
  assert.equal(m.doc.activeElement, todos[todos.length - 1]);
  m.doc.activeElement = todos[1]!;
  assert.equal(tecla(m, 'Tab'), false, 'no meio da tela o Tab segue o caminho normal');
});

test('CHEGADA: depois do login (rota do painel, SEM recarregar) abre UMA vez por aba; marca «já mostrei»; trocar de rota e voltar não abre de novo', async () => {
  const m = mundo({ caminho: '/app/login' });
  m.rodar(JS); await tick();
  assert.equal(m.raiz(), null, 'na tela de login não abre');
  assert.equal(m.pedidos.length, 0, 'e nem pergunta nada ao servidor');
  m.avisarRota('/app/accounts/1/dashboard'); await tick();
  assert.ok(m.raiz(), 'o Chatwoot entrou no painel: abre');
  assert.deepEqual(m.gravacoesSessao, [['dd-seletor-visto', '1']]);
  clicar(m.raiz()!.querySelector('.dd-sc-x')!);
  m.avisarRota('/app/accounts/1/conversations/9'); await tick();
  m.avisarRota('/app/accounts/1/dashboard'); await tick();
  assert.equal(m.raiz(), null, 'uma vez só por aba');
  assert.equal(m.pedidos.filter((p) => p.url.includes('contas-status')).length, 1);
});

test('CHEGADA: link direto (conversa, contato) nunca é interrompido; aba que já viu não abre; sem sessão ou com 1 conta só não abre; sem sessionStorage não repete a cada rota', async () => {
  for (const caminho of ['/app/accounts/1/conversations/55', '/app/accounts/1/contacts/3', '/app/accounts/1/settings/general']) {
    const m = mundo({ caminho }); m.rodar(JS); await tick();
    assert.equal(m.raiz(), null, caminho); assert.equal(m.pedidos.length, 0, caminho);
  }
  const visto = mundo({ visto: true }); visto.rodar(JS); await tick();
  assert.equal(visto.raiz(), null); assert.equal(visto.pedidos.length, 0);
  const sem = mundo({ semSessao: true }); sem.rodar(JS); await tick();
  assert.equal(sem.raiz(), null); assert.equal(sem.pedidos.length, 0);
  const uma = mundo({ servidor: { corpo: { quem: {}, contas: RESPOSTA_PADRAO().contas.slice(0, 1) } } }); uma.rodar(JS); await tick();
  assert.equal(uma.raiz(), null, 'com uma conta só não há o que escolher');
  uma.avisarRota('/app/accounts/1/conversations/9'); uma.avisarRota('/app/accounts/1/dashboard'); await tick();
  assert.equal(uma.pedidos.filter((p) => p.url.includes('contas-status')).length, 1, 'quem não tem o que escolher não é consultado a cada volta ao painel');
  const quebrado = mundo({ storageQuebrado: true }); quebrado.rodar(JS); await tick();
  assert.ok(quebrado.raiz(), 'abre');
  clicar(quebrado.raiz()!.querySelector('.dd-sc-x')!);
  quebrado.avisarRota('/app/accounts/1/dashboard'); quebrado.avisarRota('/app/accounts/2/dashboard'); await tick();
  assert.equal(quebrado.raiz(), null, 'sem sessionStorage a memória do bloco impede repetir');
  assert.equal(quebrado.pedidos.filter((p) => p.url.includes('contas-status')).length, 1);
});

test('SERVIDOR DIZ «DESLIGADO» (404): a tela não aparece nunca, nem pelo #clinicas, nada mais é perguntado e o relógio de reserva para', async () => {
  const m = mundo({ hash: '#clinicas', servidor: { status: 404, corpo: { desligado: true } } });
  m.navegacao.length = 0;
  m.rodar(JS); await tick();
  assert.equal(m.raiz(), null);
  m.avisarHash(''); m.avisarHash('#clinicas'); await tick();
  assert.equal(m.raiz(), null);
  assert.equal(m.pedidos.filter((p) => p.url.includes('contas-status')).length, 1, 'perguntou uma vez e parou');
  assert.equal(m.doc.documentElement.hasAttribute('data-dd-seletor'), false);
  assert.equal(m.doc.head.querySelectorAll('style').length, 0);
});

test('ERRO: pedido da pessoa (#clinicas) com o servidor fora mostra o aviso com «Tentar de novo» e «Fechar»; na chegada, falha em SILÊNCIO', async () => {
  const pedido = await abertoPorHash({ servidor: { cai: true } });
  const raiz = pedido.raiz()!;
  assert.match(raiz.querySelector('.dd-sc-erro')!.textContent, /Não consegui carregar as clínicas agora/);
  assert.equal(cartoes(pedido).length, 0);
  assert.ok(raiz.querySelector('.dd-sc-tente') && raiz.querySelector('.dd-sc-x'));
  const chegada = mundo({ servidor: { status: 500, corpo: {} } }); chegada.rodar(JS); await tick();
  assert.equal(chegada.raiz(), null, 'quem só entrou no CRM não ganha um erro na cara');
  chegada.avisarRota('/app/accounts/1/conversations/9'); chegada.avisarRota('/app/accounts/1/dashboard'); await tick();
  assert.equal(chegada.pedidos.filter((p) => p.url.includes('contas-status')).length, 1, 'servidor com erro não é martelado a cada volta ao painel');
  assert.deepEqual(chegada.gravacoesSessao, [], 'falha passageira NÃO gasta a chance da aba: a próxima página tenta de novo');
  assert.equal(chegada.doc.documentElement.hasAttribute('data-dd-seletor'), false);
});

test('CHEGADA: a marca «já mostrei» da aba só é gravada com resposta definitiva — página recarregada no meio (o endereço da clínica redireciona na chegada) não gasta a chance; a tela abre na página seguinte', async () => {
  const antes = mundo({ servidor: { pendura: true } }); antes.rodar(JS); await tick();
  assert.equal(antes.pedidos.filter((p) => p.url.includes('contas-status')).length, 1);
  assert.deepEqual(antes.gravacoesSessao, [], 'resposta ainda não veio: nada gravado');
  const depois = mundo(); depois.rodar(JS); await tick();
  assert.ok(depois.raiz(), 'a página recarregada abre a tela');
  assert.deepEqual(depois.gravacoesSessao, [['dd-seletor-visto', '1']]);
  const desligada = mundo({ servidor: { status: 404, corpo: { desligado: true } } }); desligada.rodar(JS); await tick();
  assert.deepEqual(desligada.gravacoesSessao, [], '404 vale só para este login e só na memória: nada vai para o sessionStorage (a mesma 404 serve para sessão vencida, e o relogin na mesma aba tem de funcionar)');
  const uma = mundo({ servidor: { corpo: { quem: {}, contas: RESPOSTA_PADRAO().contas.slice(0, 1) } } }); uma.rodar(JS); await tick();
  assert.deepEqual(uma.gravacoesSessao, [['dd-seletor-visto', '1']]);
});

test('REDE: sem a Navigation API o bloco confere o endereço a cada 1,2 s só comparando texto; com ela não usa relógio nenhum', async () => {
  const com = mundo({ caminho: '/app/login' }); com.rodar(JS); await tick();
  assert.equal(com.intervalos.length, 0);
  assert.equal(com.navegacao.length, 1);
  const sem = mundo({ caminho: '/app/login' }); delete (sem.janela as { navigation?: unknown }).navigation; sem.rodar(JS); await tick();
  assert.equal(sem.intervalos.length, 1);
  sem.location.pathname = '/app/accounts/1/dashboard'; sem.intervalos[0]!(); await tick();
  assert.ok(sem.raiz(), 'o relógio de reserva também percebe a chegada');
});

test('EXPOSTO: window.ddAbrirSeletorDeClinica() abre a tela em qualquer rota (para um item de menu futuro); o bloco monta uma vez só mesmo carregado duas vezes', async () => {
  const m = mundo({ caminho: '/app/accounts/1/conversations/5' }); m.rodar(JS); m.rodar(JS); await tick();
  assert.equal(m.raiz(), null);
  assert.equal(m.navegacao.length, 1, 'carregar o bloco duas vezes não duplica os vigias');
  (m.janela.ddAbrirSeletorDeClinica as () => void)(); await tick();
  assert.ok(m.raiz());
  (m.janela.ddAbrirSeletorDeClinica as () => void)(); await tick();
  assert.equal(m.doc.body.children.filter((c) => c instanceof No && c.id === 'dd-seletor').length, 1);
});

// ───────────── 6. o item «Trocar de clínica» no menu (como a aba Grupos) e a chegada sem sessão ─────────────
const itemDoMenu = (m: Mundo) => m.doc.querySelector('[data-dd-clinicas-menu]');

test('MENU: com a lista e 2 contas ou mais nasce o item «Trocar de clínica» logo depois dos itens nossos (Grupos), copiado do «Contatos» (texto, ícone e destaque trocados); o clique abre a tela', async () => {
  const m = mundo({ caminho: '/app/accounts/1/conversations/55', menu: true }); m.rodar(JS); await tick();
  const item = itemDoMenu(m)!;
  assert.ok(item, 'o item entrou, mesmo numa rota que NÃO é a chegada (link direto não abre a tela, mas o menu ganha o item)');
  assert.equal(m.raiz(), null, 'e a tela não abriu sozinha');
  const lis = m.menu!.ul.children as No[];
  assert.deepEqual(lis.map((l) => l.textContent), ['Contatos', 'Grupos', 'Trocar de clínica', 'Configurações'], 'depois do Grupos e antes do resto');
  const link = item.querySelector('a')!;
  assert.equal(link.getAttribute('href'), '#clinicas');
  assert.ok(!link.classes.includes('router-link-active') && !link.classes.includes('bg-n-alpha-2') && link.classes.includes('text-n-slate-11'), 'sem o destaque do «Contatos»');
  assert.equal(item.querySelectorAll('svg').length, 1, 'o ícone de Contatos foi trocado pelo nosso');
  assert.ok(!item.querySelector('.i-lucide-contact'));
  assert.equal(m.menu!.li.textContent, 'Contatos', 'o item original não foi tocado');
  assert.equal(m.pedidos.filter((p) => p.url.includes('contas-status')).length, 1, 'uma pergunta ao servidor para o menu');
  assert.equal(clicar(item.querySelector('span')!), true, 'o clique é nosso (não segue o href)');
  await tick();
  assert.ok(m.raiz(), 'o clique abre «Em qual clínica você quer entrar?»');
  assert.equal(m.pedidos.filter((p) => p.url.includes('contas-status')).length, 2, 'a tela pede dados frescos (os selos mudam)');
  clicar(m.raiz()!.querySelector('.dd-sc-x')!);
  assert.equal(m.raiz(), null);
  assert.ok(itemDoMenu(m), 'fechar a tela não tira o item');
  assert.equal(clicar(item.querySelector('span')!, { ctrlKey: true }), false, 'Ctrl+clique: o navegador abre o #clinicas numa aba nova');
});

test('MENU: sem o item quando não é para a pessoa — servidor diz «desligado» (404), só 1 conta, sem sessão, ou o menu do Chatwoot ainda não nasceu (nada é perguntado)', async () => {
  const desligado = mundo({ menu: true, servidor: { status: 404, corpo: { desligado: true } } }); desligado.rodar(JS); await tick();
  assert.equal(itemDoMenu(desligado), null);
  desligado.mutar(); await tick();
  assert.equal(desligado.pedidos.filter((p) => p.url.includes('contas-status')).length, 1, 'perguntou uma vez e parou');
  const uma = mundo({ menu: true, servidor: { corpo: { quem: {}, contas: RESPOSTA_PADRAO().contas.slice(0, 1) } } }); uma.rodar(JS); await tick();
  assert.equal(itemDoMenu(uma), null, 'uma conta só: nada para trocar');
  assert.equal(uma.observadores.every((o) => !o.ativo), true);
  const sem = mundo({ menu: true, semSessao: true }); sem.rodar(JS); await tick();
  assert.equal(itemDoMenu(sem), null); assert.equal(sem.pedidos.length, 0);
  const semMenu = mundo({ caminho: '/app/accounts/1/conversations/5' }); semMenu.rodar(JS); await tick();
  assert.equal(semMenu.pedidos.length, 0, 'sem menu na tela não há o que perguntar');
  const login = mundo({ caminho: '/app/login', menu: true }); login.rodar(JS); await tick();
  assert.equal(login.pedidos.length, 0); assert.equal(itemDoMenu(login), null);
});

test('MENU: o menu do Chatwoot é redesenhado (o item some) → o item volta uma vez só, sem duplicar; o menu nasce DEPOIS do bloco → o item entra quando ele nasce', async () => {
  const m = mundo({ menu: true }); m.rodar(JS); await tick();
  assert.equal(m.doc.querySelectorAll('[data-dd-clinicas-menu]').length, 1);
  m.mutar(); m.mutar(); await tick();
  assert.equal(m.doc.querySelectorAll('[data-dd-clinicas-menu]').length, 1, 'mexida na tela não duplica');
  const item = itemDoMenu(m)!; item.parentNode!.removeChild(item);
  m.mutar(); await tick();
  assert.equal(m.doc.querySelectorAll('[data-dd-clinicas-menu]').length, 1, 'o Chatwoot jogou o item fora: ele volta');
  assert.equal(m.pedidos.filter((p) => p.url.includes('contas-status')).length, 1, 'sem perguntar de novo ao servidor');
  // o bloco carregou antes do menu existir
  const tarde = mundo({ caminho: '/app/accounts/1/conversations/5' }); tarde.rodar(JS); await tick();
  assert.equal(tarde.pedidos.length, 0, 'sem menu na tela, nada é perguntado');
  tarde.criarMenu(); tarde.mutar(); await tick();
  assert.ok(itemDoMenu(tarde), 'o menu nasceu: o item entra');
  assert.equal(tarde.pedidos.filter((p) => p.url.includes('contas-status')).length, 1);
});

test('CHEGADA: sem sessão ainda (a página de entrada) NÃO gasta a chance — o login chega, o painel abre e a tela aparece uma vez (a marca «tentou» só vale depois da sessão)', async () => {
  const m = mundo({ semSessao: true }); m.rodar(JS); await tick();
  assert.equal(m.raiz(), null); assert.equal(m.pedidos.length, 0);
  m.avisarRota('/app/accounts/1/dashboard'); await tick();
  assert.equal(m.raiz(), null, 'ainda sem sessão: nada');
  m.doc.cookie = SESSAO; // o login terminou
  m.avisarRota('/app/accounts/1/dashboard'); await tick();
  assert.ok(m.raiz(), 'agora abre: a tentativa sem sessão não contou');
  assert.equal(m.pedidos.filter((p) => p.url.includes('contas-status')).length, 1);
});

test('404 NÃO é «desligado para sempre»: sessão vencida (a mesma 404) e login de novo na MESMA aba — o login novo pergunta de novo, abre a tela e mostra o item; o mesmo login velho não é martelado', async () => {
  const m = mundo({ caminho: '/app/login', menu: true, servidor: { status: 404, corpo: { desligado: true } } }); m.rodar(JS); await tick();
  m.avisarRota('/app/accounts/1/dashboard'); await tick();
  assert.equal(m.raiz(), null);
  assert.equal(itemDoMenu(m), null);
  const perguntas = () => m.pedidos.filter((p) => p.url.includes('contas-status')).length;
  assert.equal(perguntas(), 1, 'login vencido: perguntou uma vez e parou');
  m.avisarRota('/app/accounts/1/conversations/9'); m.mutar(); await tick();
  assert.equal(perguntas(), 1, 'o mesmo login não é martelado');
  assert.deepEqual(m.gravacoesSessao, [], 'e a aba não fica marcada como «já vista»');
  // a pessoa entra de novo (outro login = outro client) e o servidor agora responde direito
  m.doc.cookie = 'cw_d_session_info=' + encodeURIComponent(JSON.stringify({ 'access-token': 'tk2', client: 'cl2', uid: 'ana@exemplo.test' }));
  m.op.servidor = undefined; // o servidor agora conhece a pessoa (resposta padrão: lista liberada, 4 contas)
  m.avisarRota('/app/accounts/1/dashboard'); m.mutar(); await tick();
  assert.equal(perguntas(), 2, 'o login novo perguntou de novo');
  assert.ok(m.raiz(), 'a tela da chegada abre');
  assert.ok(itemDoMenu(m), 'e o item «Trocar de clínica» entra no menu');
});

test('sessionStorage BLOQUEADO: a janela lembra que a tela já foi vista (window.name) — clicar numa clínica recarrega o painel e a tela NÃO reabre em loop', async () => {
  const a = mundo({ storageQuebrado: true }); a.rodar(JS); await tick();
  assert.ok(a.raiz(), 'abre na chegada');
  assert.match(String(a.janela.name), /dd-seletor-visto/, 'sem sessionStorage a marca vai para window.name');
  const depois = mundo({ storageQuebrado: true }); depois.janela.name = String(a.janela.name); // a página recarregada (location.assign) na mesma janela
  depois.rodar(JS); await tick();
  assert.equal(depois.raiz(), null, 'não reabre');
  assert.equal(depois.pedidos.length, 0);
  const normal = mundo(); normal.rodar(JS); await tick();
  assert.ok(normal.raiz()); assert.equal(normal.janela.name, undefined, 'com sessionStorage funcionando, window.name nem é tocado');
});

test('Esc fecha só o seletor: não vaza para os atalhos e painéis do Chatwoot por trás', async () => {
  const m = await abertoPorHash();
  assert.equal(tecla(m, 'Escape'), true);
  assert.equal(ultimoStop, true);
});

test('armazenamento CHEIO (setItem falha, getItem funciona e devolve null): a marca vai para window.name e a tela NÃO reabre a cada troca de clínica', async () => {
  const a = mundo({ setItemFalha: true }); a.rodar(JS); await tick();
  assert.ok(a.raiz(), 'abre na chegada');
  assert.match(String(a.janela.name), /dd-seletor-visto/);
  const depois = mundo({ setItemFalha: true }); depois.janela.name = String(a.janela.name); // a página recarregada na mesma janela
  depois.rodar(JS); await tick();
  assert.equal(depois.raiz(), null, 'getItem devolve null, mas o window.name lembra: não reabre');
  assert.equal(depois.pedidos.length, 0);
});

test('negar (404 num login que já tinha o item) tira o item do menu', async () => {
  const m = mundo({ menu: true, caminho: '/app/accounts/1/conversations/9' }); m.rodar(JS); await tick();
  assert.ok(itemDoMenu(m));
  m.op.servidor = { status: 404, corpo: { desligado: true } };
  m.doc.cookie = 'cw_d_session_info=' + encodeURIComponent(JSON.stringify({ 'access-token': 'tk2', client: 'cl2', uid: 'ana@exemplo.test' }));
  (m.janela.ddAbrirSeletorDeClinica as () => void)(); await tick();
  assert.ok(!itemDoMenu(m), 'o servidor deixou de liberar esta pessoa: o item sai');
});

test('CAMADAS: o seletor fica ACIMA do painel do Funil (Gestor etc.) e do «Cadastrar e agendar», e ABAIXO do modal de notas e do menu extra (z-index lidos dos blocos de verdade)', async () => {
  const { readFileSync } = await import('node:fs');
  const ler = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const zDe = (fonte: string, ancora: string): number => {
    const i = fonte.indexOf(ancora); assert.ok(i >= 0, `âncora não achada: ${ancora}`);
    const m = /z-index:\s*(\d{9,10})/.exec(fonte.slice(i, i + 400)); assert.ok(m, `sem z-index perto de: ${ancora}`);
    return Number(m[1]);
  };
  const funil = zDe(ler('../controllers/funil.controller.ts'), "cam.style.cssText = 'position:fixed;top:0;right:0;bottom:0;z-index:");
  const cadastrar = zDe(ler('./chatwoot-cadastrar-agendar-ui.ts'), 'z-index:2147483000');
  const notas = zDe(ler('./chatwoot-aparencia-notas.ts'), 'z-index:2147483100');
  const extras = zDe(ler('./chatwoot-aparencia-extras.ts'), 'z-index:2147483200');
  const seletor = Number(/#dd-seletor\{[^}]*z-index:(\d+)/.exec(ui.CSS_SELETOR_CONTA.replace(/\$\{R\}/g, '#dd-seletor'))?.[1] ?? /z-index:(\d+)/.exec(ui.CSS_SELETOR_CONTA)![1]);
  assert.ok(seletor > funil && seletor > cadastrar, `o seletor (${seletor}) tem de cobrir o painel do Funil (${funil}) e o «Cadastrar e agendar» (${cadastrar}): senão o Gestor cobre a tela e o foco fica preso numa tela invisível`);
  assert.ok(seletor < notas && seletor < extras, `o seletor (${seletor}) fica abaixo do modal de notas (${notas}) e do menu extra (${extras})`);
  assert.equal(seletor, 2147483050);
});
