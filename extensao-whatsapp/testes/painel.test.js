'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const SRC = path.join(__dirname, '..', 'src');
const ler = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Carrega o painel de verdade (painel.html + scripts) com um `chrome` e um `fetch` de mentira.
 * `leituras`: o que o content script responde, na ordem. `servidor(corpo)`: a resposta do /conversa.
 */
function abrir({ leituras, servidor, semSessao = false, vencida = false }) {
  const html = ler('painel.html').replace(/<script src="[^"]+"><\/script>/g, '').replace('<link rel="stylesheet" href="painel.css" />', '');
  const dom = new JSDOM(html, { runScripts: 'outside-only' });
  const w = dom.window;
  const pedidos = [];
  const acoes = [];
  const guardados = [];
  const removidos = [];
  let fila = [...leituras];
  let ouvinte = null;
  w.chrome = {
    storage: { local: { get: (_k, cb) => cb(semSessao ? {} : { sessao: { token: 'dde_x', expiraEm: vencida ? '2020-01-01T00:00:00Z' : '2999-01-01T00:00:00Z', unidade: 'Clínica', slug: 'clinica', nome: 'Ana' } }), set: (o, cb) => { guardados.push(o); cb && cb(); }, remove: (k, cb) => { removidos.push(k); cb && cb(); } } },
    tabs: {
      query: (_q, cb) => cb([{ id: 5 }]),
      sendMessage: (_id, _m, cb) => cb(fila.length > 1 ? fila.shift() : fila[0]),
      onActivated: { addListener() {} },
    },
    runtime: { onMessage: { addListener: (f) => { ouvinte = f; } }, lastError: undefined },
  };
  w.fetch = async (url, op) => {
    const corpo = op.body ? JSON.parse(op.body) : null;
    if (url.endsWith('/conversa')) {
      pedidos.push(corpo);
      const r = servidor(corpo);
      return { ok: true, status: 200, json: async () => r };
    }
    acoes.push({ url, metodo: op.method, corpo });
    return { ok: true, status: 200, json: async () => ({ ok: true, ia: { pausadaNaConversa: true }, mensagem: 'ok', sinais: { disponivel: true } }) };
  };
  for (const f of ['config.js', 'api.js', 'visao.js', 'painel.js']) w.eval(ler(f));
  return { w, pedidos, acoes, guardados, removidos, doc: w.document, leitura: (l) => ouvinte({ tipo: 'leitura', leitura: l }, { tab: { id: 5 } }) };
}

const MARIA = { estado: 'ok', nome: 'Maria', telefone: null, fonte: 'cabecalho' };
const cartao = (id, tipo) => ({ achado: true, tipo, cartao: { conversa: { id, atendente: null }, contato: { nome: 'Maria' }, etapa: 'Novo', ia: { pausadaNaConversa: false }, etiquetas: [] }, franquia: null, sinais: { disponivel: true } });

describe('painel (a tela)', () => {
  it('dois pacientes com o MESMO nome no cabeçalho: escolher um NÃO faz o segundo abrir o cartão do primeiro (pergunta de novo)', async () => {
    const t = abrir({
      leituras: [MARIA],
      servidor: (c) => (c.conversa ? cartao(c.conversa, 'lead') : { achado: false, candidatos: [{ conversa: 11, nome: 'Maria A', telefoneFinal: '5883' }, { conversa: 12, nome: 'Maria B', telefoneFinal: '1111' }] }),
    });
    await espera(30);
    assert.equal(t.doc.getElementById('candidatos').hidden, false);
    t.doc.querySelector('#lista-candidatos button').click(); // escolhe a Maria A (11)
    await espera(30);
    assert.equal(t.doc.getElementById('cartao').hidden, false);
    // o WhatsApp abre OUTRA Maria: mesmo nome, outra pessoa
    t.leitura({ estado: 'ok', nome: 'Maria', telefone: null, fonte: 'cabecalho' });
    await espera(30);
    assert.equal(t.doc.getElementById('candidatos').hidden, false, 'pergunta de novo');
    assert.equal(t.doc.getElementById('cartao').hidden, true, 'o cartão da primeira Maria saiu');
    assert.deepEqual(t.pedidos, [{ nome: 'Maria' }, { conversa: 11 }, { nome: 'Maria' }], 'a 2ª Maria foi ao servidor só pelo nome, sem o id da escolha anterior');
  });

  it('enquanto o servidor responde, o cartão da conversa anterior não fica na tela e os botões não agem nele', async () => {
    let solta;
    const t = abrir({
      leituras: [MARIA],
      servidor: (c) => (c.nome === 'Maria' ? cartao(11, 'lead') : { achado: false, candidatos: [] }),
    });
    await espera(30);
    assert.equal(t.doc.getElementById('cartao').hidden, false);
    // troca de conversa: a resposta ainda não chegou
    t.w.fetch = () => new Promise((r) => { solta = r; });
    t.leitura({ estado: 'ok', nome: 'Joana', telefone: null, fonte: 'cabecalho' });
    await espera(10);
    assert.equal(t.doc.getElementById('cartao').hidden, true);
    t.doc.getElementById('b-agendou').click();
    await espera(10);
    assert.deepEqual(t.acoes, [], 'nenhum sinal saiu para a conversa antiga');
    assert.ok(solta);
  });

  it('franquia sem resposta (tipo null): o cartão NÃO diz «Lead novo»', async () => {
    const t = abrir({ leituras: [MARIA], servidor: () => ({ ...cartao(11, null), franquia: { conectada: true, situacao: 'indisponivel' } }) });
    await espera(30);
    assert.equal(t.doc.getElementById('c-tipo').textContent, 'Não deu para conferir na franquia');
  });

  it('SEM login: «Digitar o telefone» some e, mesmo se alguém clicar nele e em «Buscar», nada vai ao servidor nem o painel fica preso em «Procurando…»', async () => {
    const t = abrir({ leituras: [MARIA], servidor: () => ({ achado: false, candidatos: [] }), semSessao: true });
    await espera(30);
    assert.equal(t.doc.getElementById('digitar').hidden, true);
    assert.equal(t.doc.getElementById('entrar').hidden, false);
    t.doc.getElementById('digitar').click();
    t.doc.getElementById('f-telefone').value = '94984325883';
    t.doc.getElementById('buscar').click();
    await espera(30);
    assert.deepEqual(t.pedidos, []);
    assert.equal(t.doc.getElementById('manual').hidden, true);
    assert.equal(t.doc.getElementById('aviso').hidden, true, 'nada de «Procurando a conversa…»');
    assert.equal(t.doc.getElementById('entrar').hidden, false);
  });

  it('COM login o botão «Digitar o telefone» aparece', async () => {
    const t = abrir({ leituras: [MARIA], servidor: () => cartao(11, 'lead') });
    await espera(30);
    assert.equal(t.doc.getElementById('digitar').hidden, false);
  });

  it('«Sair» com uma busca em andamento: a resposta que chega depois NÃO põe o cartão por cima da tela de entrada, e o cartão e o telefone digitado somem', async () => {
    const t = abrir({ leituras: [MARIA], servidor: () => cartao(11, 'lead') });
    await espera(30);
    assert.equal(t.doc.getElementById('c-nome').textContent, 'Maria');
    let solta;
    t.w.fetch = (url) => (url.endsWith('/conversa') ? new Promise((r) => { solta = r; }) : Promise.resolve({ ok: true, status: 200, json: async () => ({}) }));
    t.leitura({ estado: 'ok', nome: 'Joana', telefone: null, fonte: 'cabecalho' });
    await espera(10);
    t.doc.getElementById('f-telefone').value = '94999990000';
    t.doc.getElementById('sair').click();
    await espera(10);
    solta({ ok: true, status: 200, json: async () => cartao(12, 'lead') }); // a busca da Joana responde DEPOIS do Sair
    await espera(30);
    assert.equal(t.doc.getElementById('entrar').hidden, false);
    assert.equal(t.doc.getElementById('cartao').hidden, true, 'o cartão não aparece por cima do login');
    assert.equal(t.doc.getElementById('c-nome').textContent, '', 'nem fica guardado nos elementos');
    assert.equal(t.doc.getElementById('f-telefone').value, '');
  });

  it('o botão só é reabilitado se a conversa ainda é a MESMA: resposta atrasada da conversa antiga não destrava o botão da nova', async () => {
    const t = abrir({ leituras: [MARIA], servidor: (c) => cartao(c.conversa || (c.nome === 'Joana' ? 12 : 11), 'lead') });
    await espera(30);
    const soltar = {};
    t.w.fetch = (url, op) => {
      if (url.endsWith('/conversa')) return Promise.resolve({ ok: true, status: 200, json: async () => cartao(JSON.parse(op.body).nome === 'Joana' ? 12 : 11, 'lead') });
      const conversa = JSON.parse(op.body).conversa;
      return new Promise((r) => { soltar[conversa] = () => r({ ok: true, status: 200, json: async () => ({ ok: true, ia: { pausadaNaConversa: true }, mensagem: 'ok', sinais: { disponivel: true } }) }); });
    };
    const pausar = t.doc.getElementById('b-pausar');
    pausar.click(); // conversa 11, resposta presa
    await espera(10);
    assert.equal(pausar.disabled, true);
    t.leitura({ estado: 'ok', nome: 'Joana', telefone: null, fonte: 'cabecalho' });
    await espera(30);
    assert.equal(pausar.disabled, false, 'cartão novo: o botão começa livre');
    pausar.click(); // conversa 12, resposta presa
    await espera(10);
    assert.equal(pausar.disabled, true);
    soltar[11](); // a resposta da conversa ANTIGA chega
    await espera(30);
    assert.equal(pausar.disabled, true, 'o botão da conversa 12 continua preso até a resposta DELA');
    soltar[12]();
    await espera(30);
    assert.equal(t.doc.getElementById('b-religar').hidden, false, 'a resposta da 12 foi aplicada');
  });

  it('login com resposta 200 SEM o que a sessão precisa (proxy/servidor errado): não guarda meia sessão e diz que o servidor não respondeu direito', async () => {
    const t = abrir({ leituras: [MARIA], servidor: () => cartao(11, 'lead'), semSessao: true });
    t.w.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ola: 'mundo' }) });
    await espera(30);
    t.doc.getElementById('f-email').value = 'a@b.com';
    t.doc.getElementById('f-senha').value = 'x';
    t.doc.getElementById('form-entrar').dispatchEvent(new t.w.Event('submit', { cancelable: true }));
    await espera(30);
    assert.deepEqual(t.guardados, [], 'nenhuma sessão gravada');
    assert.equal(t.doc.getElementById('entrar').hidden, false);
    assert.match(t.doc.getElementById('aviso').textContent, /Não consegui falar/);
  });

  it('um 401 ATRASADO de uma ação feita antes do «Sair» não derruba nem avisa nada na tela de entrada (nem apagaria uma sessão nova)', async () => {
    const t = abrir({ leituras: [MARIA], servidor: () => cartao(11, 'lead') });
    await espera(30);
    let solta;
    t.w.fetch = (url) => (url.endsWith('/pausa') ? new Promise((r) => { solta = r; }) : Promise.resolve({ ok: true, status: 200, json: async () => ({}) }));
    t.doc.getElementById('b-pausar').click();
    await espera(10);
    t.doc.getElementById('sair').click();
    await espera(20);
    solta({ ok: false, status: 401, json: async () => ({ error: 'nao_autorizado' }) });
    await espera(30);
    assert.equal(t.doc.getElementById('aviso').hidden, true, 'sem «Sua sessão acabou» por cima de um login que a própria pessoa pediu');
    assert.equal(t.doc.getElementById('entrar').hidden, false);
  });

  it('«Sair» também zera o que o cartão deixou pintado (botões de sinal, resultado, situação da IA)', async () => {
    const t = abrir({ leituras: [MARIA], servidor: () => cartao(11, 'lead') });
    await espera(30);
    t.doc.getElementById('b-agendou').click();
    await espera(30);
    assert.match(t.doc.getElementById('c-resultado').textContent, /ok/);
    t.doc.getElementById('sair').click();
    await espera(20);
    assert.equal(t.doc.getElementById('c-resultado').textContent, '');
    assert.equal(t.doc.getElementById('b-agendou').hidden, true);
    assert.equal(t.doc.getElementById('c-ia').className, 'ia');
  });

  it('login de quem NÃO tem nome cadastrado (usuario.nome null, como SUPER_ADMIN/UNIT_ADMIN): entra, e a sessão guarda nome vazio', async () => {
    const t = abrir({ leituras: [MARIA], servidor: () => cartao(11, 'lead'), semSessao: true });
    t.w.fetch = async (url) => (url.endsWith('/login')
      ? { ok: true, status: 200, json: async () => ({ token: 'dde_novo', expiraEm: '2999-01-01T00:00:00Z', unidade: { nome: 'Clínica', slug: 'clinica' }, usuario: { nome: null } }) }
      : { ok: true, status: 200, json: async () => cartao(11, 'lead') });
    await espera(30);
    t.doc.getElementById('f-email').value = 'a@b.com';
    t.doc.getElementById('f-senha').value = 'x';
    t.doc.getElementById('form-entrar').dispatchEvent(new t.w.Event('submit', { cancelable: true }));
    await espera(50);
    assert.equal(t.guardados.length, 1);
    assert.deepEqual([t.guardados[0].sessao.token, t.guardados[0].sessao.nome], ['dde_novo', '']);
    assert.equal(t.doc.getElementById('entrar').hidden, true);
  });

  it('sessão VENCIDA no disco: ao abrir o painel apaga a sessão E as `escolhas` (sobra de versões antigas)', async () => {
    const t = abrir({ leituras: [MARIA], servidor: () => cartao(11, 'lead'), vencida: true });
    await espera(30);
    assert.deepEqual([...t.removidos[0]], ['sessao', 'escolhas']);
    assert.equal(t.doc.getElementById('entrar').hidden, false);
  });
});
