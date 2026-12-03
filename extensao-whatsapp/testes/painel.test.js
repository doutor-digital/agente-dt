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
function abrir({ leituras, servidor }) {
  const html = ler('painel.html').replace(/<script src="[^"]+"><\/script>/g, '').replace('<link rel="stylesheet" href="painel.css" />', '');
  const dom = new JSDOM(html, { runScripts: 'outside-only' });
  const w = dom.window;
  const pedidos = [];
  const acoes = [];
  let fila = [...leituras];
  let ouvinte = null;
  w.chrome = {
    storage: { local: { get: (_k, cb) => cb({ sessao: { token: 'dde_x', expiraEm: '2999-01-01T00:00:00Z', unidade: 'Clínica', slug: 'clinica', nome: 'Ana' } }), set: (_o, cb) => cb && cb(), remove: (_k, cb) => cb && cb() } },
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
  return { w, pedidos, acoes, doc: w.document, leitura: (l) => ouvinte({ tipo: 'leitura', leitura: l }, { tab: { id: 5 } }) };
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
    assert.ok(t.pedidos.every((p, i) => i === 0 || p.conversa === 11 || !p.conversa), 'nenhum pedido reaproveitou a escolha só pelo nome');
    assert.equal(t.pedidos.filter((p) => p.nome === 'Maria' && !p.conversa).length, 2, 'as duas leituras por nome foram ao servidor sem id lembrado');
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
});
