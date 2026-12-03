'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const codigo = ['seletores.js', 'leitor.js', 'conteudo.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8'));
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

/** Carrega os 3 scripts como o Chrome os carrega na página, com um `chrome` de mentira que anota o que sai. */
function carregar(html) {
  const dom = new JSDOM(html, { runScripts: 'outside-only' });
  const enviadas = [];
  let ouvinte = null;
  dom.window.chrome = {
    runtime: {
      sendMessage: (m) => enviadas.push(m),
      onMessage: { addListener: (f) => { ouvinte = f; } },
    },
  };
  for (const c of codigo) dom.window.eval(c);
  return { dom, enviadas, perguntar: () => new Promise((r) => ouvinte({ tipo: 'ler-agora' }, null, r)) };
}

const BOM = '<div id="main"><header><span dir="auto" title="Maria Souza">Maria Souza</span></header></div>';
const SEM_CABECALHO = '<div id="main"><div>nada de header</div></div>';

describe('content script (conteudo.js)', () => {
  it('na carga manda UMA leitura; mudar a conversa manda outra; o mesmo cabeçalho não repete', async () => {
    const t = carregar(BOM);
    assert.equal(t.enviadas.length, 1);
    assert.equal(t.enviadas[0].leitura.nome, 'Maria Souza');
    t.dom.window.document.body.appendChild(t.dom.window.document.createElement('p')); // mexe no DOM sem mudar o cabeçalho
    await espera(550);
    assert.equal(t.enviadas.length, 1, 'cabeçalho igual: nada novo');
    t.dom.window.document.querySelector('header span').setAttribute('title', 'João Pedro');
    t.dom.window.document.querySelector('header span').textContent = 'João Pedro';
    await espera(550);
    assert.equal(t.enviadas.length, 2);
    assert.equal(t.enviadas[1].leitura.nome, 'João Pedro');
  });

  it('o painel pergunta («ler-agora»): a resposta é a leitura e NADA é enviado em duplicata', async () => {
    const t = carregar(BOM);
    const r = await t.perguntar();
    assert.equal(r.nome, 'Maria Souza');
    assert.equal(t.enviadas.length, 1, 'só a da carga; a pergunta não gera segundo envio');
  });

  it('DOM mudado: só vira aviso na 3ª leitura ruim seguida — nem a carga nem a pergunta do painel pulam a regra', async () => {
    const t = carregar(SEM_CABECALHO);
    assert.equal(t.enviadas.length, 0, 'a 1ª leitura ruim (tela ainda montando) não avisa');
    assert.equal((await t.perguntar()).estado, 'lendo', 'a 2ª, vinda do painel, também não vira «WhatsApp mudou» (e não devolve a conversa anterior)');
    const terceira = await t.perguntar();
    assert.equal(terceira.estado, 'sem_cabecalho', 'a 3ª seguida vale');
  });

  it('o painel pergunta durante a troca de conversa e a leitura de agora falha: NÃO devolve a conversa anterior', async () => {
    const t = carregar(BOM);
    assert.equal((await t.perguntar()).nome, 'Maria Souza');
    t.dom.window.document.getElementById('main').innerHTML = '<div>montando…</div>';
    const r = await t.perguntar();
    assert.equal(r.estado, 'lendo');
    assert.equal(r.nome, undefined);
  });

  it('duas conversas com o MESMO nome: o cabeçalho remontado (outro elemento) manda a leitura de novo; o mesmo elemento atualizado não', async () => {
    const t = carregar(BOM);
    const d = t.dom.window.document;
    assert.equal(t.enviadas.length, 1);
    d.querySelector('header span').setAttribute('data-x', '1'); // mexe no mesmo elemento
    await espera(550);
    assert.equal(t.enviadas.length, 1);
    const antigo = d.querySelector('header');
    const novo = antigo.cloneNode(true); // o WhatsApp remonta o cabeçalho ao abrir outra conversa (mesmo nome «Maria Souza»)
    antigo.replaceWith(novo);
    await espera(550);
    assert.equal(t.enviadas.length, 2, 'o painel é avisado: pode ser outra pessoa com o mesmo nome');
  });

  it('«lendo» não prende o painel: quando a tela termina de montar, a leitura boa chega SOZINHA por mensagem', async () => {
    const t = carregar(SEM_CABECALHO);
    assert.equal((await t.perguntar()).estado, 'lendo');
    t.dom.window.document.getElementById('main').innerHTML = '<header><span dir="auto" title="Maria Souza">Maria Souza</span></header>';
    await espera(900);
    const boa = t.enviadas.filter((m) => m.leitura.estado === 'ok');
    assert.equal(boa.length >= 1, true);
    assert.equal(boa[boa.length - 1].leitura.nome, 'Maria Souza');
  });
});
