// Arrumação para a venda (18/12/2026): nomes de etapa nos pedaços do Chatwoot, nomes nos 4 círculos e o guia aberto na 1ª vez de cada pessoa. Funções puras, CSS escopado e a cola num DOM de mentira.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { CSS_VENDA, LOGICA_VENDA_JS, GLUE_VENDA_JS, logicaVendaJs } = await import('./chatwoot-aparencia-venda.js');
const { modoWhatsappJs } = await import('./chatwoot-modo-whatsapp.js');

type LV = { nomeDaEtapaTela(v: unknown): string; nomeDaEtiqueta(s: unknown): string | null; chaveGuiaVisto(id: unknown): string | null };
const L = new Function(`return (function(){${LOGICA_VENDA_JS}})()`)() as LV;

test('VENDA nomes: um nome por etapa, só de exibição; o que não tem nome à parte fica como está', () => {
  assert.equal(L.nomeDaEtapaTela('Esperando humano'), 'Esperando atendimento'); assert.equal(L.nomeDaEtapaTela('Fechou'), 'Fechou o tratamento');
  assert.equal(L.nomeDaEtapaTela('Agendado'), 'Agendou'); assert.equal(L.nomeDaEtapaTela(' Compareceu '), 'Veio'); assert.equal(L.nomeDaEtapaTela('Confirmado'), 'Confirmou');
  for (const v of ['Novo lead', 'Perdido', 'Em tratamento', 'Selecione o valor', '', 'constructor', 'toString']) assert.equal(L.nomeDaEtapaTela(v), v);
  assert.equal(L.nomeDaEtapaTela(null), '');
});

test('VENDA etiquetas do menu ☰: «etapa-…» vira o nome da etapa; etiqueta desconhecida vira o texto sem o prefixo; o que não é «etapa-…» não é tocado', () => {
  assert.equal(L.nomeDaEtiqueta('etapa-agendado'), 'Agendou'); assert.equal(L.nomeDaEtiqueta('etapa-compareceu'), 'Veio'); assert.equal(L.nomeDaEtiqueta('etapa-ganho-concluido'), 'Fechou o tratamento');
  assert.equal(L.nomeDaEtiqueta('etapa-em-espera'), 'Em espera', '«Em espera» é outra etapa (de conta com nome próprio), não «Esperando atendimento»');
  assert.equal(L.nomeDaEtiqueta('etapa-em-negociacao'), 'Pós-consulta'); assert.equal(L.nomeDaEtiqueta('etapa-nao-compareceu'), 'Faltou');
  assert.equal(L.nomeDaEtiqueta('etapa-ficou-de-ver'), 'Ficou de ver');
  for (const s of ['kommo-parauapebas', 'etapa-', 'etapa- x', 'pagou-antecipado', '', null, 'etapa-a/b']) assert.equal(L.nomeDaEtiqueta(s), null, String(s));
});

test('VENDA «já viu o guia»: a chave é por usuário do Chatwoot; sem usuário (ou id estranho) não há chave', () => {
  assert.equal(L.chaveGuiaVisto(20), 'dd-guia-visto:20'); assert.equal(L.chaveGuiaVisto('7'), 'dd-guia-visto:7');
  for (const v of [null, undefined, '', 'abc', '1; drop', -1, 1.5, 0 / 0]) assert.equal(L.chaveGuiaVisto(v), null, String(v));
});

test('VENDA CSS: escopado em html[data-dd-wap][data-dd-wa], sem barra invertida, sem imagem externa; o nome curto do círculo fica SEMPRE escrito embaixo (não depende de mouse nem de tempo)', () => {
  const P = 'html[data-dd-wap][data-dd-wa]';
  assert.ok(!CSS_VENDA.includes('\\')); assert.ok(!/url\(/.test(CSS_VENDA), 'nenhuma imagem');
  for (const l of CSS_VENDA.split('\n').filter((x) => x && !x.startsWith('@') && x !== '}')) for (const s of l.slice(0, l.indexOf('{')).split(',')) assert.ok(s.trim().startsWith(P), `fora do escopo: ${s.slice(0, 90)}`);
  assert.match(CSS_VENDA, /\[data-dd-vd-rot\]::after\{content:attr\(data-dd-vd-curto\);position:absolute;top:calc\(100% \+ 2px\)/, 'o nome curto vai embaixo do círculo');
  assert.doesNotMatch(CSS_VENDA, /:hover::after|:focus-visible::after|data-dd-vd-dica|opacity:0/, 'nada de nome que só aparece ao passar o mouse, ao focar ou por alguns segundos (no celular não existe «passar o mouse»)');
  assert.match(CSS_VENDA, /\[data-dd-vd-sem-busca\]\{display:none!important\}/);
});

test('VENDA JS: só tela. Nada de rede, HTML injetado, eval, escrita no Chatwoot; o guia só ABRE (clique no botão dele), nada grava além da chave «já viu» no localStorage', () => {
  const js = logicaVendaJs();
  assert.ok(!/XMLHttpRequest|sendBeacon|WebSocket|innerHTML|insertAdjacentHTML|eval\(|document\.write|fetch\(|axios|cwApi|dispatch\(|\.value\s*=/.test(js), 'construção proibida');
  assert.ok(!/addEventListener/.test(js), 'nenhum ouvinte novo no documento');
  assert.ok((js.match(/localStorage\.setItem/g) ?? []).length === 1 && /localStorage\.setItem\(chave, /.test(js));
  // o modo chama a atualização a cada passada e a limpeza ao voltar para «Atual»
  const modo = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv, 'https://agente.exemplo');
  assert.ok(modo.includes('try { atualizarVenda(); } catch (e) {}') && modo.includes('limparVenda();') && modo.includes(GLUE_VENDA_JS.slice(0, 80)));
});

// ── a cola num DOM de mentira: só o que a 1ª vez usa (botão do guia, localStorage, usuário da loja) ──
class No {
  attrs = new Map<string, string>(); clicks = 0; filhos: No[] = [];
  constructor(public sel = '') {}
  getAttribute(n: string) { return this.attrs.has(n) ? this.attrs.get(n)! : null; }
  setAttribute(n: string, v: string) { this.attrs.set(n, String(v)); }
  removeAttribute(n: string) { this.attrs.delete(n); }
  hasAttribute(n: string) { return this.attrs.has(n); }
  click() { this.clicks++; this.attrs.set('aria-expanded', this.attrs.get('aria-expanded') === 'true' ? 'false' : 'true'); }
  querySelector() { return null; }
}
function cena(o: { usuario?: number | null; guarda?: Record<string, string>; sem?: boolean; url?: string; linhas?: unknown[]; textos?: unknown[] } = {}) {
  const html = new No(), pill = new No('#dd-gu .pill'); pill.setAttribute('aria-expanded', 'false');
  const circulos: Record<string, No> = { '[data-dd-wa-amplo-btn]': new No('amplo'), '[data-dd-wa-reg-btn]': new No('reg'), '#dd-gu .pill': pill };
  const guarda = { ...(o.guarda ?? {}) }; const gravou: string[] = []; const timers: Array<() => void> = [];
  const ctx = vm.createContext({
    document: { documentElement: html, querySelector: (s: string) => (o.sem ? null : circulos[s] ?? null), querySelectorAll: (s: string) => (s === '.conversation--details [data-draggable]' ? o.linhas ?? [] : []), createTreeWalker: () => { const f = [...(o.textos ?? [])]; return { nextNode: () => f.shift() ?? null }; } },
    location: { pathname: o.url ?? '/app/accounts/1/conversations/936' }, NodeFilter: { SHOW_TEXT: 4 },
    localStorage: { getItem: (k: string) => guarda[k] ?? null, setItem: (k: string, v: string) => { guarda[k] = v; gravou.push(k); } },
    setTimeout: (f: () => void) => { timers.push(f); return timers.length; }, clearTimeout: () => {},
    visualWap: () => true, loja: () => ({ getters: { getCurrentUser: o.usuario === null ? undefined : { id: o.usuario ?? 20 } } }),
  });
  vm.runInContext(logicaVendaJs(), ctx);
  return { html, pill, circulos, guarda, gravou, timers, passa: () => vm.runInContext('atualizarVenda()', ctx), ctx };
}

test('VENDA 1ª vez: o guia abre sozinho UMA vez por pessoa e guarda «já viu» por usuário; os nomes dos círculos não dependem mais disso (ficam sempre escritos)', () => {
  const c = cena(); c.passa();
  assert.equal(c.pill.clicks, 1, 'abriu o guia'); assert.deepEqual(c.gravou, ['dd-guia-visto:20']); assert.equal(c.html.hasAttribute('data-dd-vd-dica'), false, 'sem marca temporária de nomes');
  assert.equal(c.timers.length, 0, 'nenhum timer: o nome não some depois de alguns segundos');
  c.passa(); c.passa(); assert.equal(c.pill.clicks, 1, 'nas passadas seguintes (e nas próximas conversas) não abre de novo'); assert.equal(c.gravou.length, 1);
  assert.equal(c.pill.hasAttribute('data-dd-vd-rot'), false, 'o guia usa o nome do próprio guia («<etapa> · faltam N» ao passar o mouse e «Guia» escrito embaixo, no CSS dele), não um rótulo fixo');
  assert.equal(c.circulos['[data-dd-wa-amplo-btn]']!.getAttribute('data-dd-vd-rot'), 'Ampliar a conversa'); assert.equal(c.circulos['[data-dd-wa-amplo-btn]']!.getAttribute('data-dd-vd-curto'), 'Ampliar');
  assert.equal(c.circulos['[data-dd-wa-reg-btn]']!.getAttribute('data-dd-vd-rot'), 'Registros automáticos'); assert.equal(c.circulos['[data-dd-wa-reg-btn]']!.getAttribute('data-dd-vd-curto'), 'Registros');
});

test('VENDA 1ª vez é POR PESSOA: quem já viu não abre; outro usuário no mesmo navegador abre uma vez; sem usuário carregado, sem localStorage ou fora de uma conversa, nada abre', () => {
  const visto = cena({ guarda: { 'dd-guia-visto:20': '1' } }); visto.passa(); assert.equal(visto.pill.clicks, 0); assert.equal(visto.gravou.length, 0);
  const outro = cena({ usuario: 21, guarda: { 'dd-guia-visto:20': '1' } }); outro.passa(); assert.equal(outro.pill.clicks, 1); assert.deepEqual(outro.gravou, ['dd-guia-visto:21']);
  const semUsuario = cena({ usuario: null }); semUsuario.passa(); assert.equal(semUsuario.pill.clicks, 0); assert.equal(semUsuario.gravou.length, 0, 'não guarda «já viu» de quem ainda não carregou');
  const fora = cena({ url: '/app/accounts/1/dashboard' }); fora.passa(); assert.equal(fora.pill.clicks, 0); assert.equal(fora.gravou.length, 0);
  const semGuia = cena({ sem: true }); semGuia.passa(); assert.equal(semGuia.gravou.length, 0, 'sem o botão do guia (etapa sem guia) não gasta a 1ª vez');
  // guia que já estava aberto: não clica (fecharia), mas conta como visto
  const aberto = cena(); aberto.pill.setAttribute('aria-expanded', 'true'); aberto.passa(); assert.equal(aberto.pill.clicks, 0); assert.equal(aberto.gravou.length, 1);
  // botão do guia em estado que não conheço: nada abre e a 1ª vez NÃO é gasta
  const estranho = cena(); estranho.pill.removeAttribute('aria-expanded'); estranho.passa(); assert.equal(estranho.pill.clicks, 0); assert.equal(estranho.gravou.length, 0);
  // localStorage quebrado (navegação privada): nada abre e nada estoura
  const quebrado = cena(); vm.runInContext('localStorage.getItem = function(){ throw new Error("negado"); }', quebrado.ctx); quebrado.passa(); assert.equal(quebrado.pill.clicks, 0);
});

test('VENDA limpeza: ao voltar para «Atual» os nomes dos círculos saem', () => {
  const c = cena(); c.passa(); const amplo = c.circulos['[data-dd-wa-amplo-btn]']!; assert.ok(amplo.hasAttribute('data-dd-vd-rot'));
  vm.runInContext('visualWap = function(){ return false; }', c.ctx); c.passa();
  assert.equal(amplo.hasAttribute('data-dd-vd-rot'), false); assert.equal(amplo.hasAttribute('data-dd-vd-curto'), false);
});

// uma linha da ficha, como o Chatwoot a desenha: título «Etapa»/outro, caixa do menu suspenso com o campo de busca
const linhaDaFicha = (titulo: string) => {
  const pai = new No('pai-da-busca'), busca = Object.assign(new No('input'), { parentElement: pai });
  const caixa = { querySelector: (s: string) => (s === 'input.search-input' ? busca : null) };
  const rot = { firstChild: { nodeType: 3, nodeValue: titulo + ' ' } };
  return { pai, linha: { querySelector: (s: string) => (s === 'h4 span' ? rot : s === '.relative.w-full' ? caixa : null) } };
};

test('VENDA menu «Etapa» da ficha: a busca do menu suspenso some SÓ na linha «Etapa» (as 11 opções cabem sem busca; ela filtraria pelo valor guardado e «Veio»/«atendimento» davam lista vazia); os outros menus da ficha seguem com a busca', () => {
  const etapa = linhaDaFicha('Etapa'), qualif = linhaDaFicha('Qualificação'), sit = linhaDaFicha('Situação da consulta');
  const c = cena({ linhas: [qualif.linha, etapa.linha, sit.linha] }); c.passa();
  assert.equal(etapa.pai.hasAttribute('data-dd-vd-sem-busca'), true, 'busca do menu Etapa escondida');
  assert.equal(qualif.pai.hasAttribute('data-dd-vd-sem-busca'), false, 'Qualificação mantém a busca'); assert.equal(sit.pai.hasAttribute('data-dd-vd-sem-busca'), false, 'Situação da consulta mantém a busca');
  vm.runInContext('visualWap = function(){ return false; }', c.ctx); c.passa(); assert.equal(etapa.pai.hasAttribute('data-dd-vd-sem-busca'), false, 'voltar a «Atual» devolve a busca');
});

test('VENDA texto trocado com «$&», «$1» ou «$$» no nome: sai literal (o replace usa função, não padrão) e volta ao que era ao sair do modo', () => {
  const no1 = { nodeType: 3, nodeValue: ' Agendado ', parentElement: null };
  const etapa = linhaDaFicha('Etapa'); const c = cena({ linhas: [etapa.linha], textos: [no1] });
  vm.runInContext('LVD.nomeDaEtapaTela = function(){ return "A$&B $1 $$"; }', c.ctx); c.passa();
  assert.equal(no1.nodeValue, ' A$&B $1 $$ ', 'literal, com os espaços de antes');
  vm.runInContext('visualWap = function(){ return false; }', c.ctx); c.passa(); assert.equal(no1.nodeValue, ' Agendado ');
});
