'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { lerConversa, mesmaLeitura, ehTelefone } = require('../src/leitor.js');

const abrir = (nome) => new JSDOM(fs.readFileSync(path.join(__dirname, 'fixtures', nome), 'utf8')).window.document;

describe('leitor da conversa aberta (camada de seletores)', () => {
  it('contato fora da agenda: o número do cabeçalho vira o telefone (e não há nome)', () => {
    assert.deepEqual(lerConversa(abrir('contato-nao-salvo.html')), { estado: 'ok', nome: null, telefone: '5594984325883', fonte: 'cabecalho' });
  });

  it('contato salvo: só o nome (o painel de contato está fechado)', () => {
    assert.deepEqual(lerConversa(abrir('contato-salvo.html')), { estado: 'ok', nome: 'Maria Souza', telefone: null, fonte: 'cabecalho' });
  });

  it('contato salvo com o painel «Dados do contato» aberto: nome do cabeçalho e telefone do painel', () => {
    assert.deepEqual(lerConversa(abrir('contato-salvo-painel-aberto.html')), { estado: 'ok', nome: 'Maria Souza', telefone: '5594984325883', fonte: 'painel_contato' });
  });

  it('nenhuma conversa aberta é «nenhuma» (normal), mesmo com telefone na lista ao lado', () => {
    assert.deepEqual(lerConversa(abrir('sem-conversa.html')), { estado: 'nenhuma' });
  });

  it('conversa aberta mas sem <header>: «sem_cabecalho» (o WhatsApp mudou)', () => {
    assert.deepEqual(lerConversa(abrir('dom-mudou-sem-cabecalho.html')), { estado: 'sem_cabecalho' });
  });

  it('cabeçalho sem texto: «sem_nome» (o WhatsApp mudou)', () => {
    assert.deepEqual(lerConversa(abrir('dom-mudou-sem-nome.html')), { estado: 'sem_nome' });
  });

  const doc = (html) => new JSDOM(html).window.document;

  it('número com marcas de direção e hífen especial do WhatsApp (U+202A, U+2011, U+202C) ainda é telefone', () => {
    const r = lerConversa(doc('<div id="main"><header><span dir="auto" title="\u202a+55 94 98432\u20115883\u202c">x</span></header></div>'));
    assert.deepEqual(r, { estado: 'ok', nome: null, telefone: '5594984325883', fonte: 'cabecalho' });
  });

  it('painel lateral QUALQUER (section/complementary: busca de mensagens, favoritas) NÃO é o painel de contato: número ali nunca vira o telefone', () => {
    const r = lerConversa(doc('<div id="main"><header><span dir="auto" title="Maria">Maria</span></header></div><section aria-label="Pesquisar mensagens"><span dir="auto">+55 11 97777-6666</span></section><div role="complementary"><span dir="auto">+55 11 96666-5555</span></div>'));
    assert.deepEqual(r, { estado: 'ok', nome: 'Maria', telefone: null, fonte: 'cabecalho' });
  });

  it('painel «Dados do grupo» aberto: o número do primeiro participante NÃO vira o telefone da conversa', () => {
    const r = lerConversa(doc('<div id="main"><header><span dir="auto" title="Equipe da clínica">Equipe da clínica</span></header></div><div data-testid="contact-info-drawer"><span dir="auto">Dados do grupo</span><span dir="auto">12 participantes</span><span dir="auto">+55 94 98432-5883</span></div>'));
    assert.deepEqual(r, { estado: 'ok', nome: 'Equipe da clínica', telefone: null, fonte: 'cabecalho' });
  });

  it('o nome do painel é comparado EXATO (sem acento, caixa e espaços repetidos): «MARIA  souza» = «Maria Souza»', () => {
    const r = lerConversa(doc('<div id="main"><header><span dir="auto" title="María Souza">María Souza</span></header></div><div data-testid="contact-info-drawer"><span dir="auto">MARIA   souza</span><span dir="auto">+55 94 98432-5883</span></div>'));
    assert.equal(r.telefone, '5594984325883');
  });

  it('«Maria» no cabeçalho e o painel ainda aberto de «Maria Souza» (e o inverso): o telefone do painel NÃO vale, cai na pergunta', () => {
    const painel = (nome) => `<div data-testid="contact-info-drawer"><span dir="auto">${nome}</span><span dir="auto">+55 94 98432-5883</span></div>`;
    const cab = (nome) => `<div id="main"><header><span dir="auto" title="${nome}">${nome}</span></header></div>`;
    assert.deepEqual(lerConversa(doc(cab('Maria') + painel('Maria Souza'))), { estado: 'ok', nome: 'Maria', telefone: null, fonte: 'cabecalho' });
    assert.deepEqual(lerConversa(doc(cab('Maria Souza') + painel('Maria'))), { estado: 'ok', nome: 'Maria Souza', telefone: null, fonte: 'cabecalho' });
    assert.deepEqual(lerConversa(doc(cab('Maria Souza') + painel('Maria Souza 🌸'))), { estado: 'ok', nome: 'Maria Souza', telefone: null, fonte: 'cabecalho' });
  });

  it('troca de conversa com o painel «Dados do contato» ainda aberto da ANTERIOR: o telefone dela NÃO gruda no nome novo', () => {
    const r = lerConversa(doc('<div id="main"><header><span dir="auto" title="Maria Souza">Maria Souza</span></header></div><div data-testid="contact-info-drawer"><span dir="auto">Dados do contato</span><span dir="auto">Joana Lima</span><span dir="auto">+55 11 97777-6666</span></div>'));
    assert.deepEqual(r, { estado: 'ok', nome: 'Maria Souza', telefone: null, fonte: 'cabecalho' });
  });

  it('NÃO lê mensagem nem lista de conversas: números nelas jamais viram o telefone da conversa', () => {
    const r = lerConversa(abrir('com-mensagens-e-lista.html'));
    assert.deepEqual(r, { estado: 'ok', nome: 'Maria Souza', telefone: null, fonte: 'cabecalho' });
    assert.ok(!JSON.stringify(r).match(/9000|97777|98888|96666|5584|5511|5521|5599|5585/), 'nada da lista nem das mensagens');
  });

  it('o telefone só vale com formato de telefone: nome com dígitos não vira número', () => {
    assert.equal(ehTelefone('+55 94 98432-5883'), true);
    assert.equal(ehTelefone('Maria 2'), false);
    assert.equal(ehTelefone('Sala 1234567890'), false);
    assert.equal(ehTelefone('+55'), false);
    assert.equal(ehTelefone('+1234567890123456789'), false);
  });

  it('mesmaLeitura: o painel só reage quando a conversa muda', () => {
    const a = { estado: 'ok', nome: 'Maria', telefone: null, fonte: 'cabecalho' };
    assert.equal(mesmaLeitura(a, { ...a }), true);
    assert.equal(mesmaLeitura(a, { ...a, nome: 'João' }), false);
    assert.equal(mesmaLeitura(a, { ...a, telefone: '5594984325883' }), false);
    assert.equal(mesmaLeitura(a, { estado: 'nenhuma' }), false);
    assert.equal(mesmaLeitura(null, a), false);
  });

  it('o leitor não escreve na página: o HTML é o mesmo antes e depois', () => {
    for (const f of fs.readdirSync(path.join(__dirname, 'fixtures'))) {
      const doc = abrir(f);
      const antes = doc.documentElement.outerHTML;
      lerConversa(doc);
      assert.equal(doc.documentElement.outerHTML, antes, f);
    }
  });

  it('«online» / «digitando…» / «visto por último» NUNCA viram o nome (seletor de reserva span[dir=auto])', () => {
    for (const status of ['online', 'digitando…', 'digitando...', 'gravando áudio…', 'visto por último hoje às 09:12', 'typing…', 'last seen today at 09:12']) {
      const r = lerConversa(doc(`<div id="main"><header><span dir="auto">${status}</span></header></div>`));
      assert.deepEqual(r, { estado: 'sem_nome' }, status);
    }
    // o nome vale mesmo com o status ao lado, em qualquer ordem
    const r = lerConversa(doc('<div id="main"><header><span dir="auto">online</span><span dir="auto">Maria Souza</span></header></div>'));
    assert.deepEqual(r, { estado: 'ok', nome: 'Maria Souza', telefone: null, fonte: 'cabecalho' });
    // contato que se CHAMA «Online Store» não é status
    assert.equal(lerConversa(doc('<div id="main"><header><span dir="auto">Online Store</span></header></div>')).nome, 'Online Store');
  });

  it('contato SALVO como «Online» ou «Typing» (título do cabeçalho) é o nome, não status: nada de falso «o WhatsApp mudou»', () => {
    for (const nome of ['Online', 'Typing']) {
      assert.deepEqual(lerConversa(doc(`<div id="main"><header><span dir="auto" title="${nome}">${nome}</span></header></div>`)), { estado: 'ok', nome, telefone: null, fonte: 'cabecalho' });
      assert.equal(lerConversa(doc(`<div id="main"><header><div data-testid="conversation-info-header-chat-title">${nome}</div></header></div>`)).nome, nome);
    }
  });

  it('em GRUPO, «Ana está digitando…» / «Ana, Bia estão digitando…» no subtítulo não vira nome', () => {
    for (const status of ['Ana está digitando…', 'Ana, Bia estão digitando...', 'Ana está gravando áudio…', 'Ana is typing…']) {
      assert.deepEqual(lerConversa(doc(`<div id="main"><header><span dir="auto">${status}</span></header></div>`)), { estado: 'sem_nome' }, status);
    }
    const r = lerConversa(doc('<div id="main"><header><span dir="auto">Grupo da Clínica</span><span dir="auto">Ana está digitando…</span></header></div>'));
    assert.equal(r.nome, 'Grupo da Clínica');
  });
});
