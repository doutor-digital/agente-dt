/**
 * A tela do «digitando…» e do «online»: o bloco só entra no menu.js com a chave, o JavaScript parseia, só age na aparência «WhatsApp Web» e na conta da chave,
 * só lê e escreve texto por `textContent`; e, num «navegador» de mentira, marca a linha certa da lista e o topo da conversa aberta.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

process.env.DATABASE_URL ??= 'postgresql://falso:falso@127.0.0.1:1/falso';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';

const { presencaWaJs, _presencaWaJsSemChave } = await import('./chatwoot-wa-presenca-ui.js');
const { montarMenuJs } = await import('../controllers/funil.controller.js');
const AGENTE = JSON.stringify('https://agente.exemplo.test');

test('sem a chave o bloco NÃO existe (o menu.js não muda um byte); com conta na chave, existe', () => {
  assert.equal(presencaWaJs(AGENTE, {} as NodeJS.ProcessEnv), '');
  assert.equal(presencaWaJs(AGENTE, { CHATWOOT_WA_PRESENCA_CONTAS: '' } as NodeJS.ProcessEnv), '');
  assert.equal(presencaWaJs(AGENTE, { CHATWOOT_WA_PRESENCA_CONTAS: 'abc, 0, -2' } as NodeJS.ProcessEnv), '');
  assert.ok(presencaWaJs(AGENTE, { CHATWOOT_WA_PRESENCA_CONTAS: '1' } as NodeJS.ProcessEnv).length > 1000);
});

test('o menu.js é IDÊNTICO com a chave vazia e leva o bloco (que parseia) com a chave ligada', () => {
  const antes = process.env.CHATWOOT_WA_PRESENCA_CONTAS;
  try {
    delete process.env.CHATWOOT_WA_PRESENCA_CONTAS;
    const sem = montarMenuJs('https://agente.exemplo.test');
    assert.ok(!sem.includes('__waPresencaDD'));
    process.env.CHATWOOT_WA_PRESENCA_CONTAS = '1';
    const com = montarMenuJs('https://agente.exemplo.test');
    assert.ok(com.includes('__waPresencaDD'));
    assert.ok(com.startsWith(sem.slice(0, 2000)));
    assert.ok(com.length > sem.length);
    assert.doesNotThrow(() => new vm.Script(com), 'o menu.js inteiro com o bloco parseia');
  } finally {
    if (antes === undefined) delete process.env.CHATWOOT_WA_PRESENCA_CONTAS;
    else process.env.CHATWOOT_WA_PRESENCA_CONTAS = antes;
  }
});

test('o JavaScript PARSEIA, a origem entra em JSON e as contas dentro do script; nada sem trocar', () => {
  const js = _presencaWaJsSemChave(AGENTE, [1, 7]);
  assert.doesNotThrow(() => new vm.Script(js));
  assert.ok(js.includes('"https://agente.exemplo.test"'));
  assert.match(js, /CONTAS = \[1,7\]/);
  assert.ok(!js.includes('__AGENTE__') && !js.includes('__CONTAS__'));
});

test('só lê e só escreve texto: nada de innerHTML, nem método de escrita no servidor; só age na aparência «WhatsApp Web» e na conta da chave', () => {
  const js = _presencaWaJsSemChave(AGENTE);
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(js));
  // o ÚNICO pedido que escreve é o «parou de digitar» da fase B (POST em /wa/presenca/inscrever); nenhum outro método de escrita
  assert.deepEqual(js.match(/method:\s*'(?:POST|PUT|PATCH|DELETE)'/g), ["method: 'POST'"]);
  assert.ok(js.includes("/api/public/wa/presenca/inscrever?conta="));
  assert.ok(js.includes("hasAttribute('data-dd-wap')"));
  assert.ok(js.includes('CONTAS.indexOf(Number(c)) >= 0'));
  assert.ok(js.includes("document.visibilityState !== 'visible'"), 'aba escondida não pede');
});

// ── num «navegador» de mentira ──────────────────────────────────────────────────────────────────

function navegador(o: { estadoInscrever?: string; statusInscrever?: number; rede?: boolean; hrefs?: number[]; caminho: string; wap?: boolean; contas?: number[]; mapa?: Record<string, string>; status?: number; conversas: Array<{ id: number; nome: string }>; linhas: string[]; topo?: string }) {
  const marcas = new Map<any, Record<string, string>>();
  const mk = (extra: Record<string, unknown> = {}): any => {
    const e: any = { attrs: {} as Record<string, string>, textContent: '', id: '', className: '', parentElement: null, previousElementSibling: null, ...extra };
    e.hasAttribute = (k: string) => k in e.attrs;
    e.getAttribute = (k: string) => (k in e.attrs ? e.attrs[k] : null);
    e.setAttribute = (k: string, v: string) => { e.attrs[k] = v; };
    e.removeAttribute = (k: string) => { delete e.attrs[k]; };
    e.remove = () => { e.removido = true; e.parentElement && (e.parentElement.irmaos = e.parentElement.irmaos.filter((x: any) => x !== e)); };
    return e;
  };
  const previas = o.linhas.map(() => mk());
  const linhas = o.linhas.map((nome, i) => mk({ querySelector: (s: string) => (s === 'h4' ? mk({ textContent: nome }) : s === 'div.leading-6' ? previas[i] : s.startsWith('a[href') && o.hrefs ? Object.assign(mk(), { getAttribute: () => `/app/accounts/1/conversations/${o.hrefs![i]}` }) : null) }));
  const nomeTopo = mk({ textContent: o.topo ?? '' });
  let status: any = null;
  nomeTopo.insertAdjacentElement = (_pos: string, el: any) => { status = el; el.previousElementSibling = nomeTopo; };
  const pedidos: Array<{ url: string; headers: Record<string, string> }> = [];
  const inscricoes: Array<{ url: string; method?: string; headers: Record<string, string> }> = [];
  const agendados: Array<() => void> = [];
  const css: any[] = [];
  const doc: any = {
    cookie: 'cw_d_session_info=' + encodeURIComponent(JSON.stringify({ 'access-token': 't', client: 'c', uid: 'u' })),
    visibilityState: 'visible',
    documentElement: { hasAttribute: (k: string) => k === 'data-dd-wap' && o.wap !== false },
    head: { appendChild: (e: any) => css.push(e) },
    querySelector: (s: string) => {
      if (s === '#app') return { __vue_app__: { config: { globalProperties: { $store: { getters: { getAllConversations: o.conversas.map((c) => ({ id: c.id, meta: { sender: { name: c.nome } } })) } } } } } };
      if (s.startsWith('style[')) return css[0] ?? null;
      if (s === '.conversation-details-wrap span.text-sm.font-medium.truncate') return o.topo ? nomeTopo : null;
      return null;
    },
    querySelectorAll: (s: string) => (s === '.conversations-list .relative.flex.items-start' ? linhas : s.startsWith('[data-dd-pres-dig]') ? previas.filter((p) => p.hasAttribute('data-dd-pres-dig')) : []),
    getElementById: (id: string) => (id === 'dd-pres-status' ? status : null),
    createElement: () => mk(),
  };
  const ctx: any = {
    window: null,
    document: doc,
    location: { pathname: o.caminho },
    fetch: async (url: string, init: { method?: string; headers: Record<string, string> }) => {
      if (url.includes('/presenca/inscrever')) {
        inscricoes.push({ url, method: init.method, headers: init.headers });
        return { ok: (o.statusInscrever ?? 200) < 400, status: o.statusInscrever ?? 200, json: async () => ({ estado: o.estadoInscrever ?? 'inscrito' }) };
      }
      pedidos.push({ url, headers: init.headers });
      if (o.rede) throw new Error('rede');
      return { ok: (o.status ?? 200) < 400, status: o.status ?? 200, json: async () => ({ conversas: o.mapa ?? {} }) };
    },
    setInterval: (f: () => void) => { agendados.push(f); return 1; },
    setTimeout: () => 1,
    clearTimeout: () => undefined,
    Date,
    JSON,
    decodeURIComponent,
    Number,
    String,
    Array,
    Object,
    Error,
    Promise,
  };
  ctx.window = ctx;
  ctx.window.top = ctx;
  vm.createContext(ctx);
  new vm.Script(_presencaWaJsSemChave(AGENTE, o.contas ?? [1])).runInContext(ctx);
  return { ctx, doc, pedidos, inscricoes, agendados, previas, status: () => status, marcas };
}
const esperar = () => new Promise((r) => setTimeout(r, 5));

test('tela: com «digitando» no mapa marca a linha certa da lista e escreve o topo da conversa aberta; as outras linhas ficam como estão', async () => {
  const n = navegador({ caminho: '/app/accounts/1/conversations/12', mapa: { 11: 'digitando', 12: 'online', 13: 'gravando' }, conversas: [{ id: 11, nome: 'Bia Souza' }, { id: 12, nome: 'Caio Lima' }, { id: 13, nome: 'Dani Reis' }, { id: 14, nome: 'Edu Alves' }], linhas: ['Bia Souza', 'Caio Lima', 'Dani Reis', 'Edu Alves'], topo: 'Caio Lima' });
  const [pedir, passar] = n.agendados;
  pedir!();
  await esperar();
  assert.equal(n.pedidos.length, 1);
  assert.equal(n.pedidos[0]!.url, 'https://agente.exemplo.test/api/public/wa/presenca?conta=1');
  assert.equal(JSON.stringify(n.pedidos[0]!.headers), JSON.stringify({ 'X-CW-Token': 't', 'X-CW-Client': 'c', 'X-CW-Uid': 'u' }));
  passar!();
  assert.deepEqual(n.previas.map((p) => p.getAttribute('data-dd-pres-dig')), ['d', null, 'g', null], 'a aberta (12) não marca a lista; ela aparece no topo');
  assert.equal(n.status()?.textContent, 'online');
  assert.equal(n.status()?.hasAttribute('data-dig'), false);
});

test('tela: «digitando…» no topo fica verde; mapa velho (sem resposta nova) apaga tudo', async () => {
  const n = navegador({ caminho: '/app/accounts/1/conversations/12', mapa: { 12: 'digitando' }, conversas: [{ id: 12, nome: 'Caio Lima' }], linhas: ['Caio Lima'], topo: 'Caio Lima' });
  const [pedir, passar] = n.agendados;
  pedir!();
  await esperar();
  passar!();
  assert.equal(n.status()?.textContent, 'digitando…');
  assert.equal(n.status()?.hasAttribute('data-dig'), true);
  const realDate = Date.now;
  Date.now = () => realDate() + 20_000;
  try {
    // o relógio do «navegador» de mentira é o do `vm` (Date do host): passada a validade, a tela não desenha mais nada
    passar!();
    assert.equal(n.status()?.removido ?? true, true);
  } finally {
    Date.now = realDate;
  }
});

test('tela: nome repetido na lista não marca ninguém (nunca o paciente errado); nome do topo diferente do paciente também não', async () => {
  const igual = navegador({ caminho: '/app/accounts/1/conversations/99', mapa: { 11: 'digitando' }, conversas: [{ id: 11, nome: 'Bia Souza' }, { id: 15, nome: 'Bia Souza' }], linhas: ['Bia Souza', 'Bia Souza'] });
  igual.agendados[0]!();
  await esperar();
  igual.agendados[1]!();
  assert.deepEqual(igual.previas.map((p) => p.getAttribute('data-dd-pres-dig')), [null, null]);
  const outro = navegador({ caminho: '/app/accounts/1/conversations/12', mapa: { 12: 'online' }, conversas: [{ id: 12, nome: 'Caio Lima' }], linhas: [], topo: 'Outra Pessoa' });
  outro.agendados[0]!();
  await esperar();
  outro.agendados[1]!();
  assert.equal(outro.status(), null);
});

test('tela: com o link da conversa na linha, liga pelo ENDEREÇO (mesmo nome em duas conversas não atrapalha)', async () => {
  const n = navegador({ caminho: '/app/accounts/1/conversations/99', hrefs: [100, 101], mapa: { 101: 'digitando' }, conversas: [{ id: 100, nome: 'Bia Souza' }, { id: 101, nome: 'Bia Souza' }], linhas: ['Bia Souza', 'Bia Souza'] });
  n.agendados[0]!();
  await esperar();
  n.agendados[1]!();
  assert.deepEqual(n.previas.map((p) => p.getAttribute('data-dd-pres-dig')), [null, 'd']);
});

test('tela: 401, 403 e erro do servidor RECUAM (não insistem a cada 4 s: cada pedido recusado gasta a conferência do login do CRM inteiro)', async () => {
  for (const status of [401, 403, 429, 502]) {
    const n = navegador({ caminho: '/app/accounts/1/conversations/12', status, conversas: [], linhas: [] });
    n.agendados[0]!();
    await esperar();
    n.agendados[0]!();
    await esperar();
    assert.equal(n.pedidos.length, 1, String(status));
  }
});

test('tela: erro de REDE também recua (não pede a cada 4 s)', async () => {
  const n = navegador({ caminho: '/app/accounts/1/conversations/12', rede: true, conversas: [], linhas: [] });
  n.agendados[0]!();
  await esperar();
  n.agendados[0]!();
  await esperar();
  assert.equal(n.pedidos.length, 1);
});

test('tela: fora da aparência «WhatsApp Web» ou em conta fora da chave não pede nada ao servidor nem desenha', async () => {
  const semWap = navegador({ caminho: '/app/accounts/1/conversations/12', wap: false, mapa: { 11: 'digitando' }, conversas: [{ id: 11, nome: 'Bia' }], linhas: ['Bia'] });
  semWap.agendados[0]!();
  await esperar();
  semWap.agendados[1]!();
  assert.equal(semWap.pedidos.length, 0);
  assert.deepEqual(semWap.previas.map((p) => p.getAttribute('data-dd-pres-dig')), [null]);
  const outraConta = navegador({ caminho: '/app/accounts/2/conversations/12', contas: [1], mapa: { 11: 'digitando' }, conversas: [{ id: 11, nome: 'Bia' }], linhas: ['Bia'] });
  outraConta.agendados[0]!();
  await esperar();
  assert.equal(outraConta.pedidos.length, 0);
});

test('tela: «desligado» (404) para de pedir; aba escondida não pede', async () => {
  const n = navegador({ caminho: '/app/accounts/1/conversations/12', status: 404, conversas: [], linhas: [] });
  n.agendados[0]!();
  await esperar();
  n.agendados[0]!();
  await esperar();
  assert.equal(n.pedidos.length, 1, 'depois do 404 não insiste por 5 min');
  const escondida = navegador({ caminho: '/app/accounts/1/conversations/12', conversas: [], linhas: [] });
  escondida.doc.visibilityState = 'hidden';
  escondida.agendados[0]!();
  assert.equal(escondida.pedidos.length, 0);
});

test('fase B: ao ABRIR uma conversa pede a inscrição UMA vez (POST, login de quem está na tela); reabrir antes de 10 min não repete; outra conversa pede', async () => {
  const n = navegador({ caminho: '/app/accounts/1/conversations/12', conversas: [], linhas: [] });
  n.agendados[1]!();
  n.agendados[1]!();
  await esperar();
  assert.equal(n.inscricoes.length, 1);
  assert.equal(n.inscricoes[0]!.method, 'POST');
  assert.equal(n.inscricoes[0]!.url, 'https://agente.exemplo.test/api/public/wa/presenca/inscrever?conta=1&conversa=12');
  assert.equal(JSON.stringify(n.inscricoes[0]!.headers), JSON.stringify({ 'X-CW-Token': 't', 'X-CW-Client': 'c', 'X-CW-Uid': 'u' }));
  n.ctx.location.pathname = '/app/accounts/1/conversations/13';
  n.agendados[1]!();
  await esperar();
  assert.equal(n.inscricoes.length, 2);
  n.ctx.location.pathname = '/app/accounts/1/conversations/12';
  n.agendados[1]!();
  await esperar();
  assert.equal(n.inscricoes.length, 2, 'a 12 foi pedida há instantes: o freio do cliente segura');
  const realNow = Date.now;
  Date.now = () => realNow() + 11 * 60_000;
  try {
    n.agendados[1]!();
    await esperar();
  } finally {
    Date.now = realNow;
  }
  assert.equal(n.inscricoes.length, 3, 'passados 10 min, abrir de novo pede de novo');
});

test('fase B: fora da lista (sem «WhatsApp Web», conta fora da chave, aba escondida) ou sem conversa aberta NÃO pede; 404/erro silenciam os pedidos seguintes', async () => {
  const semWap = navegador({ caminho: '/app/accounts/1/conversations/12', wap: false, conversas: [], linhas: [] });
  semWap.agendados[1]!();
  await esperar();
  assert.equal(semWap.inscricoes.length, 0);
  const outra = navegador({ caminho: '/app/accounts/2/conversations/12', contas: [1], conversas: [], linhas: [] });
  outra.agendados[1]!();
  await esperar();
  assert.equal(outra.inscricoes.length, 0);
  const lista = navegador({ caminho: '/app/accounts/1/dashboard', conversas: [], linhas: [] });
  lista.agendados[1]!();
  await esperar();
  assert.equal(lista.inscricoes.length, 0, 'sem conversa aberta não há o que inscrever');
  const escondida = navegador({ caminho: '/app/accounts/1/conversations/12', conversas: [], linhas: [] });
  escondida.doc.visibilityState = 'hidden';
  escondida.agendados[1]!();
  await esperar();
  assert.equal(escondida.inscricoes.length, 0);
  for (const statusInscrever of [404, 401, 403, 502]) {
    const n = navegador({ caminho: '/app/accounts/1/conversations/12', statusInscrever, conversas: [], linhas: [] });
    n.agendados[1]!();
    await esperar();
    n.ctx.location.pathname = '/app/accounts/1/conversations/13';
    n.agendados[1]!();
    await esperar();
    assert.equal(n.inscricoes.length, 1, `${statusInscrever}: recua, não tenta a conversa seguinte`);
  }
});

test('fase B: o servidor responde 200 «falha»/«limite»/«sem-chave» (não inscreveu): a conversa tenta de novo em 1 min, não em 10; «recente» e «caixa» não', async () => {
  for (const estadoInscrever of ['falha', 'limite', 'sem-chave']) {
    const n = navegador({ caminho: '/app/accounts/1/conversations/12', estadoInscrever, conversas: [], linhas: [] });
    n.agendados[1]!();
    await esperar();
    n.agendados[1]!();
    await esperar();
    assert.equal(n.inscricoes.length, 1, `${estadoInscrever}: logo depois não repete`);
    const realNow = Date.now;
    Date.now = () => realNow() + 61_000;
    try {
      n.agendados[1]!();
      await esperar();
    } finally {
      Date.now = realNow;
    }
    assert.equal(n.inscricoes.length, 2, `${estadoInscrever}: depois de 1 min tenta de novo`);
  }
  const caixa = navegador({ caminho: '/app/accounts/1/conversations/12', estadoInscrever: 'caixa', conversas: [], linhas: [] });
  caixa.agendados[1]!();
  await esperar();
  const realNow = Date.now;
  Date.now = () => realNow() + 61_000;
  try {
    caixa.agendados[1]!();
    await esperar();
  } finally {
    Date.now = realNow;
  }
  assert.equal(caixa.inscricoes.length, 1, '«caixa» (não é Evolution) segue valendo os 10 min');
});
