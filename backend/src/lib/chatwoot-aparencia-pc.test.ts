// Varredura do computador na aparência «WhatsApp Web» (08/12/2026): funções puras, CSS escopado com o escuro de cada fundo claro novo, o JS gerado sem as
// construções proibidas no modo e a cola com o DOM (atributos `data-pc-*`, nenhum texto do Chatwoot reescrito).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { CSS_PC, LOGICA_PC_JS, GLUE_PC_JS } = await import('./chatwoot-aparencia-pc.js');
const { modoWhatsappJs } = await import('./chatwoot-modo-whatsapp.js');

const LP = new Function(`return (function(){${LOGICA_PC_JS}})()`)() as { rotuloDe(t: unknown): string; dataDe(t: unknown): string; campoDeData(t: unknown): boolean; categoriaDe(t: unknown): string };
const P = 'html[data-dd-wap][data-dd-wa]', D = `${P}[data-wap-escuro]`;

test('PC rótulo do atributo do Kommo: sem «Kommo:», sem sublinhado, com maiúscula; o que não é do Kommo fica como está', () => {
  assert.equal(LP.rotuloDe('Kommo: criado_em'), 'Criado em');
  assert.equal(LP.rotuloDe('Kommo: atualizado_em'), 'Atualizado em');
  assert.equal(LP.rotuloDe('Kommo: leads_qtd'), 'Leads (qtd)');
  assert.equal(LP.rotuloDe('Kommo: lead_id'), 'Lead id');
  assert.equal(LP.rotuloDe('Kommo: no de mensagens trocadas'), 'Nº de mensagens trocadas');
  assert.equal(LP.rotuloDe('Kommo: id do anuncio'), 'ID do anuncio');
  assert.equal(LP.rotuloDe('  Kommo:   data da perda  '), 'Data da perda');
  for (const v of ['Origem', 'Código da campanha', '', null, undefined, 'kommo sem dois pontos', 'Kommo:']) assert.equal(LP.rotuloDe(v), '', String(v));
});

test('PC data do atributo: número de 10 dígitos (segundos) ou 13 (milissegundos) vira dd/mm/aaaa no horário do Brasil; o resto não é mexido', () => {
  assert.equal(LP.dataDe('1782323114'), '24/06/2026');
  assert.equal(LP.dataDe('1782323114000'), '24/06/2026');
  assert.equal(LP.dataDe(' 1782323114 '), '24/06/2026', 'espaços em volta');
  assert.equal(LP.dataDe('1782345599'), '24/06/2026', '23:59:59 no Brasil ainda é dia 24 (00:00 UTC do dia 25 é 21:00 do dia 24)');
  assert.equal(LP.dataDe('1767225599'), '31/12/2025', 'virada de ano no horário do Brasil');
  for (const v of ['28/05/2026', '2026-05-28', '12345', '17823231140', '178232311', 'abc1782323114', '', null, undefined, '10940728']) assert.equal(LP.dataDe(v), '', String(v));
});

test('PC campo de data: só rótulo de data autoriza formatar; telefone de 10 ou 13 dígitos (fictício) fica intacto', () => {
  for (const r of ['Criado em', 'Atualizado em', 'Data da perda', 'Data', 'Dt cadastro', 'Criada em']) assert.equal(LP.campoDeData(r), true, r);
  for (const r of ['Telefone', 'Lead id', 'Nº de mensagens trocadas', 'Leads (qtd)', 'Origem', '', null, undefined, 'Metadata', 'Updated']) assert.equal(LP.campoDeData(r), false, String(r));
});

test('PC categorias do emoji em português; categoria desconhecida não é mexida', () => {
  assert.equal(LP.categoriaDe('Smileys & Emotion'), 'Carinhas e emoções');
  assert.equal(LP.categoriaDe('  Animals & Nature '), 'Animais e natureza');
  assert.equal(LP.categoriaDe('Flags'), 'Bandeiras');
  for (const v of ['Outra coisa', '', null, undefined, 'constructor', '__proto__']) assert.equal(LP.categoriaDe(v), '', String(v));
});

test('PC CSS: tudo escopado em html[data-dd-wap][data-dd-wa], sem barra invertida, sem imagem externa, e cada fundo claro novo tem o escuro', () => {
  assert.ok(!CSS_PC.includes('\\'), 'sem barra invertida');
  assert.ok(!/url\(/.test(CSS_PC), 'sem imagens');
  const linhas = CSS_PC.split('\n').filter((l) => l && !l.startsWith('/*') && l !== '}' && !/^@media[^{]*\{$/.test(l));
  assert.ok(linhas.length > 30);
  for (const l of linhas) for (const s of l.slice(0, l.indexOf('{')).split(/,(?![^()]*\))/)) assert.ok(s.trim().startsWith(P), `fora do escopo: ${s.slice(0, 90)}`);
  // fundo claro → escuro correspondente (nota privada, citação, botões do filtro)
  const semComentarios = CSS_PC.replace(/\/\*[^]*?\*\//g, '');
  const regras = [...semComentarios.matchAll(/(^|\n)([^\n{}@][^\n{]*)\{([^}]*)\}/g)].map((m) => ({ sel: m[2]!.trim(), corpo: m[3]! }));
  const claros = regras.filter((r) => /background:(#fff3c4|#f0f2f5|#fff|#ffffff|#f5f6f6|#e9edef)\b/.test(r.corpo) && !r.sel.startsWith(D));
  assert.ok(claros.length >= 3, 'há fundos claros declarados');
  for (const r of claros) {
    const alvo = r.sel.slice(P.length);
    assert.ok(regras.some((e) => e.sel.startsWith(D) && alvo.split(',').some((a) => e.sel.includes(a.trim().replace(new RegExp('^' + P.replace(/[[\]]/g, '\\$&')), '')))), `sem escuro para: ${r.sel.slice(0, 100)}`);
  }
});

test('PC CSS: cada conserto está no CSS (1 a 13 da varredura)', () => {
  const tem = (t: string, msg: string) => assert.ok(CSS_PC.includes(t), msg);
  // 1. a caixa de resposta não cresce sem foco
  tem(`${P} .resizable-editor-wrapper:not(:focus-within):has(.ProseMirror>p.empty-node:only-child) :is(.resizable-editor-body,.resizable-editor-split){height:auto!important}`, 'sem os 48 px sem foco');
  tem(`${P} .reply-box__top .editor-mount,${P} .reply-box__top .ProseMirror-menubar-wrapper{justify-content:center}`, 'texto no centro da pílula');
  // 2. painel do contato empurra a conversa a partir de 1100 px
  const m2 = CSS_PC.slice(CSS_PC.indexOf('@media (min-width:1100px){'));
  assert.ok(m2.includes('position:static!important') && m2.includes('width:360px!important') && m2.includes('.conversation-details-wrap~div.fixed'), 'painel estático e de 360 px');
  assert.ok(!m2.slice(0, m2.indexOf('\n}')).includes('position:fixed'));
  // 3. lista de app e cabeçalho numa linha
  tem('width:clamp(384px,30vw,440px)!important', 'lista de 384 a 440 px');
  tem('@media (min-width:768px){\n@media not all and (min-width:1280px){', 'cabeçalho do Chatwoot não empilha (complemento exato de 1280 px: pega 1279,3 px de zoom)');
  assert.ok(!CSS_PC.includes('max-width:1279px'), 'sem faixa que deixa 1279,x px sem regra');
  assert.ok(/flex-direction:row!important[^}]*height:64px!important/.test(CSS_PC));
  tem(`${P}[data-dd-wa-cab-compacto] .resolve-actions[data-wap-arq] > div > button:first-of-type > span.truncate{display:none!important}`, 'Arquivar vira ícone');
  tem(`${P}[data-dd-wa-cab-compacto]:not([data-dd-wa-cab-linha]) [data-dd-wa-etapa]>button.abre .v{display:inline-block;max-width:84px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:bottom}`, 'com a ficha aberta o topo diz QUAL é a etapa (em reticências se longa), não só «Etapa ▾»');
  assert.ok(!CSS_PC.includes(`${P}[data-dd-wa-cab-compacto] .resolve-actions[data-wap-arq]`) || CSS_PC.includes(`${P}[data-dd-wa-cab-compacto] .resolve-actions[data-wap-arq] > div > button:first-of-type{padding-inline:10px!important}`), 'o «Arquivar» compacta também em LINHA (sem :not linha)');
  tem(`${P}[data-dd-wa-cab-estreito] [data-wap-cab] [class*="group/avatar"]{display:none!important}`, 'conversa de menos de 360 px: o avatar sai do cabeçalho para o nome caber');
  // com a lupa da pesquisa (#655/#693) o recuo da barra Etapa/Tarefas é MEDIDO (--dd-wa-lupa-dir): um `right` fixo com !important no modo compacto a cobriria (medido: «Tarefas» 900–944 sobre a lupa 908–948)
  const fixo = CSS_PC.split('\n').filter((l) => /div\.border-b\.h-10\{right:/.test(l));
  assert.ok(fixo.length > 0 && fixo.every((l) => l.includes(':not(:has([data-wap-lupa]))')), 'o recuo fixo só vale sem a lupa: ' + fixo.join(' | '));
  // 4. menu ⋮ por cima dos botões flutuantes
  assert.ok(/z-index:70!important;width:max-content!important/.test(CSS_PC));
  // 6. nota interna
  tem('content:"Nota interna — só a equipe vê"!important', 'texto da nota interna');
  tem(`${P} .reply-box.is-private .reply-box__top`, 'fundo âmbar da nota');
  // 6b (11/12, João «ficou esquisito»): no COMPUTADOR a nota é UMA pílula âmbar. A metade esquerda (.left-wrap, branca no visual WA) fica âmbar inteira
  // e os botões dela ficam transparentes; pintar cada botão sozinho deixava bloquinhos âmbar com branco em volta. No CELULAR a .left-wrap é display:contents
  // (não desenha fundo): lá os botões continuam âmbar, senão viram buracos transparentes (sênior, 11/12).
  const ESQ = '.reply-box.is-private:not(:has(.reply-box__top .cursor-not-allowed)) .left-wrap';
  const ini = CSS_PC.indexOf(`@media (min-width:768px){\n${P} ${ESQ}{background:#fff3c4!important}`);
  assert.ok(ini >= 0, 'a pílula âmbar inteira mora num @media de computador');
  const bloco = CSS_PC.slice(ini, CSS_PC.indexOf('\n}', ini));
  for (const [pre, cor] of [[P, '#fff3c4'], [D, '#3b3419']] as const) {
    assert.ok(bloco.includes(`${pre} ${ESQ}{background:${cor}!important}`), `metade esquerda inteira (${cor}) no computador`);
    assert.ok(bloco.includes(`${pre} ${ESQ} > :not(.fixed){background:transparent!important}`), `botões transparentes no computador (${cor})`);
    // fora do @media (vale no celular): os filhos continuam âmbar
    assert.ok(CSS_PC.slice(0, ini).includes(`${pre} ${ESQ} > *{background:${cor}!important}`), `celular: os botões continuam pintados (${cor})`);
  }
  assert.equal(CSS_PC.split(`${ESQ} > :not(.fixed){background:transparent`).length - 1, 2, 'a regra transparente só existe dentro do @media do computador');
  // 7 retirado (sênior): o aviso das 24 h nunca casava no Chatwoot 4.19.1 (pedia editor travado E botão desativado, que não acontecem juntos) e a pílula já avisa «Passou de 24 h…»
  assert.ok(!CSS_PC.includes('Mais de 24 h') && !/button\[disabled\] \+ div/.test(CSS_PC), 'a regra do aviso das 24 h saiu inteira');
  // 11 (sugestão do sênior): a regra da bolinha não esconde o chip 📅 da consulta (data-dd-wa-consulta)
  tem(`${P} .conversation--header--actions > button:first-child + span:not([data-dd-wa-consulta]){display:none!important}`, 'a bolinha some, o chip da consulta não');
  // 8. emoji
  tem(`${P} .reply-box .emoji-dialog{width:22rem!important;max-width:100%;`, 'seletor de emoji com largura própria (filho de .reply-box__top, não de .left-wrap)');
  tem('left:0!important;right:auto!important;top:auto!important;bottom:calc(100% + 8px)!important', 'seletor de emoji acima da pílula e dentro da coluna');
  assert.ok(!CSS_PC.includes('.left-wrap > .emoji-dialog'), 'o seletor antigo nunca casou');
  // emoji espremido (151 px a 768 px, 123 px a 1100 px com painel, medido em produção): quem ancora a janela é a pílula (.reply-box), não .reply-box__top (que começa ~102 px dentro dela). A largura é a MENOR entre 22 rem e a pílula, SEM piso (medido: 319 px a 768 px, 291 px a 1100 px com painel): o min-width:min(17rem,100%) nunca age, porque a largura já é no mínimo isso. Só compara texto de CSS: a prova é a medida na tela
  const emo = CSS_PC.slice(CSS_PC.indexOf('@media (min-width:768px){\n' + P + ' .reply-box__top:has(> .emoji-dialog)'));
  assert.ok(emo.startsWith('@media (min-width:768px){\n' + P + ' .reply-box__top:has(> .emoji-dialog){position:static!important}\n' + P + ' .reply-box .emoji-dialog{width:22rem!important;max-width:100%;min-width:min(17rem,100%);'), 'a pílula ancora o seletor; a largura é min(22rem, pílula)');
  assert.ok(!/nunca menos de ~?17 ?rem/.test(CSS_PC) && !/piso de 17/.test(CSS_PC), 'o texto não promete um piso de 17 rem que o CSS não tem (o min-width nunca age)');
  assert.ok(/left:0!important;right:auto!important/.test(emo.slice(0, emo.indexOf('\n}'))), 'na borda esquerda da pílula');
  assert.ok(!/const FONTE\b/.test(readFileSync(new URL('./chatwoot-aparencia-pc.ts', import.meta.url), 'utf8')), 'constante FONTE sem uso removida');
  assert.ok(/@media \(min-width:768px\)\{\n[^\n]*\.reply-box__top:has/.test(CSS_PC), 'só no computador: no celular o seletor do Chatwoot já cabe e a regra o empurrava para fora da tela (medido em 360 px)');
  tem(`${P} .emoji-dialog h5[data-pc-cat]::after{content:attr(data-pc-cat)`, 'categorias em português');
  // 9. atributos
  tem(`${P} [data-pc-rotulo]::after{content:attr(data-pc-rotulo)`, 'rótulo do atributo');
  tem(`${P} [data-pc-valor]::after{content:attr(data-pc-valor)`, 'data do atributo');
  // 10. «Respondendo a»
  tem(`${P} .reply-box__top > .reply-editor{flex:0 0 100%!important`, 'citação em cima, na largura toda');
  tem('@media not all and (max-width:767px){', 'o complemento exato do celular: nada fica sem regra entre 767 e 768 px');
  for (const bloco of CSS_PC.split('@media ').slice(1)) if (bloco.startsWith('(min-width:768px){')) assert.ok(!bloco.slice(0, bloco.indexOf('\n}\n')).includes('reply-editor'), 'a citação não usa min-width:768px (deixava 767,5 px sem regra)');
  // 11. filtro
  tem(`${P} .conversations-list-wrap div.z-40.overflow-visible button.bg-n-brand{background:#008069!important`, 'Aplicar filtros com cara de botão');
  // 13. bolinha solta
});

test('PC CSS: a citação do celular e o do computador ficam cada um no seu lado do corte de 767 px', () => {
  const cel = CSS_PC.slice(CSS_PC.indexOf('/* celular com citação'));
  const celBloco = cel.slice(cel.indexOf('@media (max-width:767px){'), cel.indexOf('\n}\n', cel.indexOf('@media (max-width:767px){')));
  assert.ok(celBloco.includes('.left-wrap > :first-child{align-items:flex-end!important;padding-bottom:17px!important}'), 'o emoji fica no centro da linha do texto, não da pílula inteira');
  assert.ok(celBloco.includes('.right-wrap{align-items:flex-end!important}'));
  const comp = CSS_PC.slice(CSS_PC.indexOf('@media not all and (max-width:767px){'));
  const compBloco = comp.slice(0, comp.indexOf('\n}\n'));
  assert.ok(compBloco.includes('.input{min-height:32px!important'), 'no computador a linha do texto tem 32 px (24 px do centro dos ícones − 8 px do preenchimento)');
  assert.ok(!compBloco.includes('.fixed') && !/left-wrap\s*>\s*\*/.test(compBloco), 'nenhuma regra de altura em .left-wrap > * (achatava a área de soltar arquivo)');
});

test('PC JS gerado: entra no modo, só roda com html[data-dd-wap], e não usa o que o modo proíbe', () => {
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv);
  assert.ok(!js.includes('__PC__'));
  assert.ok(js.includes('function atualizarPc()') && js.includes('function limparPc()') && js.includes('atualizarPc();'));
  assert.ok(GLUE_PC_JS.includes('if (!visualWap())'), 'só com a aparência ligada');
  for (const [nome, t] of [['LOGICA', LOGICA_PC_JS], ['GLUE', GLUE_PC_JS]] as const) {
    assert.ok(!/MutationObserver|setTimeout|setInterval|innerHTML|insertAdjacentHTML|localStorage|fetch\(|XMLHttpRequest/.test(t), `${nome}: nada proibido`);
    assert.ok(!t.includes('`') && !t.includes('${'), `${nome}: sem crase nem \${}`);
  }
  assert.ok(!/document\.addEventListener|window\.addEventListener/.test(GLUE_PC_JS), 'nenhum ouvinte novo no documento');
  assert.ok(!/\.textContent\s*=|\.innerText\s*=|\.nodeValue\s*=/.test(GLUE_PC_JS), 'nenhum texto do Chatwoot é reescrito');
});

// ── a cola com o DOM, num DOM de mentira ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
class No {
  attrs = new Map<string, string>(); filhos = new Map<string, No[]>();
  constructor(public textContent: string) {}
  getAttribute(a: string) { return this.attrs.has(a) ? this.attrs.get(a)! : null; }
  setAttribute(a: string, v: string) { this.attrs.set(a, String(v)); }
  removeAttribute(a: string) { this.attrs.delete(a); }
  hasAttribute(a: string) { return this.attrs.has(a); }
  querySelector(s: string) { return (this.filhos.get(s) ?? [])[0] ?? null; }
  closest(s: string): No | null { return s === '.px-4.py-3' ? (this.cartao ?? null) : s === '.resolve-actions' ? (this.acoes ?? null) : null; }
  cartao?: No; acoes?: No;
}
function cena(rotulo: string, valor: string, categoria = 'Smileys & Emotion') {
  const r = new No(rotulo), v = new No(valor), linha = new No('');
  linha.filhos.set('span.font-medium', [r]); linha.filhos.set('span.min-w-0.text-sm', [v]);
  const h5 = new No(categoria);
  const doc = { _ligada: true, documentElement: { hasAttribute: (_a: string) => false }, querySelectorAll: (s: string): No[] => s === 'div.group\\/attribute' ? [linha] : s === '.emoji-dialog h5' ? [h5] : s.startsWith('[data-pc-') ? [r, v, h5].filter((n) => n.hasAttribute(s.slice(1, -1))) : [] };
  const ctx = new Function('LPC', 'document', 'visualWap', `${GLUE_PC_JS}\nreturn { atualizarPc, limparPc, estado: () => pcAtivo };`)(LP, doc, () => doc._ligada) as { atualizarPc(): void; limparPc(): void; estado(): boolean };
  return { r, v, h5, doc, ...ctx };
}

test('PC DOM: rótulo, data e categoria viram atributos (o texto do Chatwoot não é tocado) e a aparência desligada desfaz', () => {
  const c = cena('Kommo: criado_em', '1782323114');
  c.atualizarPc();
  assert.equal(c.r.getAttribute('data-pc-rotulo'), 'Criado em');
  assert.equal(c.r.getAttribute('title'), 'Kommo: criado_em', 'o nome original fica na dica');
  assert.equal(c.v.getAttribute('data-pc-valor'), '24/06/2026');
  assert.equal(c.h5.getAttribute('data-pc-cat'), 'Carinhas e emoções');
  assert.equal(c.r.textContent, 'Kommo: criado_em'); assert.equal(c.v.textContent, '1782323114'); assert.equal(c.h5.textContent, 'Smileys & Emotion');
  c.doc._ligada = false; c.atualizarPc();
  assert.equal(c.r.hasAttribute('data-pc-rotulo'), false); assert.equal(c.v.hasAttribute('data-pc-valor'), false); assert.equal(c.h5.hasAttribute('data-pc-cat'), false);
  assert.equal(c.estado(), false);
});

test('PC DOM: valor que já é data, número de outro tipo e rótulo comum ficam como estão (sem atributo)', () => {
  const c = cena('Origem', '28/05/2026');
  c.atualizarPc();
  assert.equal(c.r.hasAttribute('data-pc-rotulo'), false); assert.equal(c.v.hasAttribute('data-pc-valor'), false);
  const d = cena('Kommo: lead_id', '10940728');
  d.atualizarPc();
  assert.equal(d.r.getAttribute('data-pc-rotulo'), 'Lead id'); assert.equal(d.v.hasAttribute('data-pc-valor'), false, 'o número do lead não é data');
  // o Vue reaproveita a linha para outro contato: o atributo velho sai quando o valor deixa de ser data
  const e = cena('Kommo: atualizado_em', '1782323114');
  e.atualizarPc(); assert.equal(e.v.getAttribute('data-pc-valor'), '24/06/2026');
  e.v.textContent = '18/08/2026'; e.atualizarPc(); assert.equal(e.v.hasAttribute('data-pc-valor'), false);
});

test('PC no modo inteiro: o nome das funções puras não colide com o da pesquisa (as duas moram no mesmo escopo do menu.js)', () => {
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv);
  assert.equal((js.match(/\bvar LP = /g) ?? []).length, 1, 'um só «var LP» (o da pesquisa): outro sobrescreveria o primeiro');
  assert.equal((js.match(/\bvar LPC = /g) ?? []).length, 1, 'o da varredura do computador tem nome próprio');
  assert.ok(!/\bLP\.(rotuloDe|dataDe|categoriaDe)\b/.test(js), 'a cola do PC não chama LP.*');
  assert.ok(/LPC\.rotuloDe/.test(js) && /LPC\.dataDe/.test(js) && /LPC\.categoriaDe/.test(js));
});

// o painel da CONVERSA (components/CustomAttribute.vue do Chatwoot 4.19.1): h4 span.font-medium = rótulo; div.flex.group > p = valor. O DOM de mentira repete essa árvore
function cenaConversa(rotulo: string, valor: string) {
  const r = new No(rotulo), p = new No(valor), cartao = new No('');
  r.cartao = cartao; cartao.filhos.set(':scope > div > .flex.group > p', [p]);
  const doc = { _ligada: true, documentElement: { hasAttribute: (_a: string) => false }, querySelectorAll: (s: string): No[] => s === '.px-4.py-3 > .flex.items-center > h4 span.font-medium' ? [r] : s.startsWith('[data-pc-') ? [r, p].filter((n) => n.hasAttribute(s.slice(1, -1))) : [] };
  const ctx = new Function('LPC', 'document', 'visualWap', `${GLUE_PC_JS}\nreturn { atualizarPc, limparPc };`)(LP, doc, () => doc._ligada) as { atualizarPc(): void; limparPc(): void };
  return { r, p, doc, ...ctx };
}

test('PC DOM (painel da conversa): «Kommo: criado_em» vira «Criado em» e o carimbo vira dd/mm/aaaa; desligar a aparência tira marca e dica', () => {
  const c = cenaConversa('Kommo: criado_em', '1782323114');
  c.atualizarPc();
  assert.equal(c.r.getAttribute('data-pc-rotulo'), 'Criado em');
  assert.equal(c.p.getAttribute('data-pc-valor'), '24/06/2026');
  assert.equal(c.r.getAttribute('title'), 'Kommo: criado_em');
  c.doc._ligada = false; c.atualizarPc();
  for (const [n, a] of [[c.r, 'data-pc-rotulo'], [c.p, 'data-pc-valor'], [c.r, 'title'], [c.r, 'data-pc-titulo']] as const) assert.equal(n.hasAttribute(a), false, a);
});

test('PC DOM: telefone fictício (13 e 10 dígitos) NUNCA vira data, nem com rótulo «Kommo: …», no painel da conversa e na página Contatos', () => {
  for (const numero of ['5511987654321', '1133224455']) {
    for (const rotulo of ['Telefone', 'Kommo: telefone', 'Kommo: whatsapp']) {
      const a = cenaConversa(rotulo, numero); a.atualizarPc();
      assert.equal(a.p.hasAttribute('data-pc-valor'), false, `conversa: ${rotulo} ${numero}`);
      const b = cena(rotulo, numero); b.atualizarPc();
      assert.equal(b.v.hasAttribute('data-pc-valor'), false, `contatos: ${rotulo} ${numero}`);
    }
  }
  const d = cena('Kommo: data da perda', '1782323114'); d.atualizarPc();
  assert.equal(d.v.getAttribute('data-pc-valor'), '24/06/2026', 'campo de data segue formatado');
});

test('PC DOM: a dica «Kommo: …» não é regravada a cada volta e some quando o rótulo deixa de ser do Kommo ou a aparência desliga', () => {
  const c = cenaConversa('Kommo: criado_em', '1782323114');
  let gravacoes = 0; const sa = c.r.setAttribute.bind(c.r); c.r.setAttribute = (a: string, v: string) => { if (a === 'title') gravacoes++; sa(a, v); };
  c.atualizarPc(); c.atualizarPc(); c.atualizarPc();
  assert.equal(gravacoes, 1, 'uma gravação só, não uma por volta do laço');
  c.r.textContent = 'Origem'; c.atualizarPc();
  assert.equal(c.r.hasAttribute('title'), false, 'o Vue reaproveitou a linha para um rótulo comum: a dica velha sai');
});

test('PC DOM (painel da conversa): a descrição do atributo (balão ao lado do rótulo) não gruda no nome nem na dica', () => {
  const c = cenaConversa('Kommo: criado_em Quando o cartão foi criado', '1782323114');
  // a árvore do CustomAttribute.vue: o span leva o texto do rótulo e, depois dele, o balão da descrição
  (c.r as unknown as { firstChild: unknown }).firstChild = { nodeType: 3, nodeValue: ' Kommo: criado_em ', nextSibling: { nodeType: 1, nodeValue: null, nextSibling: null } };
  c.atualizarPc();
  assert.equal(c.r.getAttribute('data-pc-rotulo'), 'Criado em', 'só o 1º texto vira rótulo');
  assert.equal(c.r.getAttribute('title'), 'Kommo: criado_em', 'a dica também é só o nome original');
  assert.equal(c.p.getAttribute('data-pc-valor'), '24/06/2026');
});

// o botão «Arquivar» ganha nome acessível sempre; no compacto (vira só o ícone, texto display:none) ganha também a dica, que perde ao sair do compacto; tudo sai ao desligar a aparência
function cenaArquivar(rotulo: 'arq' | 'des') {
  const b = new No(''), ra = new No(''), marcas = new Set<string>(['data-dd-wa-cab-compacto']);
  ra.attrs.set('data-wap-arq', rotulo); ra.filhos.set(':scope > div > button:first-of-type', [b]); b.acoes = ra;
  const doc = {
    _ligada: true, documentElement: { hasAttribute: (a: string) => marcas.has(a) },
    querySelectorAll: (s: string): No[] => s === '.resolve-actions[data-wap-arq]' ? [ra] : s === '[data-pc-arq]' ? (b.hasAttribute('data-pc-arq') ? [b] : []) : [],
  };
  const ctx = new Function('LPC', 'document', 'visualWap', `${GLUE_PC_JS}\nreturn { atualizarPc, limparPc };`)(LP, doc, () => doc._ligada) as { atualizarPc(): void; limparPc(): void };
  return { b, marcas, doc, ...ctx };
}

test('PC DOM: «Arquivar» / «Desarquivar» têm nome acessível em QUALQUER largura (o texto de dentro é «Resolver»/«Reabrir» do Chatwoot); a dica só no compacto; some ao desligar', () => {
  const c = cenaArquivar('arq'); c.marcas.delete('data-dd-wa-cab-compacto'); c.atualizarPc();
  assert.equal(c.b.getAttribute('aria-label'), 'Arquivar a conversa', 'fora do compacto também'); assert.equal(c.b.hasAttribute('title'), false, 'sem dica fora do compacto (o texto está à vista)');
  c.marcas.add('data-dd-wa-cab-compacto'); c.atualizarPc();
  assert.equal(c.b.getAttribute('aria-label'), 'Arquivar a conversa'); assert.equal(c.b.getAttribute('title'), 'Arquivar');
  c.marcas.delete('data-dd-wa-cab-compacto'); c.atualizarPc();
  assert.equal(c.b.hasAttribute('title'), false, 'saiu do compacto: a dica sai, o nome fica'); assert.equal(c.b.getAttribute('aria-label'), 'Arquivar a conversa');
  const d = cenaArquivar('des'); d.atualizarPc();
  assert.equal(d.b.getAttribute('aria-label'), 'Desarquivar a conversa');
  assert.ok(/^Desarquivar/.test(d.b.getAttribute('aria-label')!), 'o nome começa pelo que está escrito na tela (WCAG 2.5.3)');
  d.doc._ligada = false; d.atualizarPc();
  for (const a of ['aria-label', 'title', 'data-pc-arq']) assert.equal(d.b.hasAttribute(a), false, 'aparência desligada: ' + a);
});

test('PC DOM: o nome do botão «Arquivar» não é regravado a cada volta do laço', () => {
  const c = cenaArquivar('arq'); let gravacoes = 0; const sa = c.b.setAttribute.bind(c.b); c.b.setAttribute = (a: string, v: string) => { gravacoes++; sa(a, v); };
  c.atualizarPc(); c.atualizarPc(); c.atualizarPc();
  assert.equal(gravacoes, 3, 'três atributos, uma vez só');
});

test('PC DOM: o Vue reaproveita o botão para outro rótulo (o lote 3 tira data-wap-arq): o nome «Arquivar» velho sai do botão', () => {
  const c = cenaArquivar('arq'); c.atualizarPc();
  assert.equal(c.b.getAttribute('aria-label'), 'Arquivar a conversa');
  c.b.acoes!.removeAttribute('data-wap-arq');
  // a .resolve-actions deixa de casar com '.resolve-actions[data-wap-arq]': só a varredura do botão marcado o alcança
  c.doc.querySelectorAll = (s: string): No[] => s === '[data-pc-arq]' ? (c.b.hasAttribute('data-pc-arq') ? [c.b] : []) : [];
  c.atualizarPc();
  for (const a of ['aria-label', 'title', 'data-pc-arq']) assert.equal(c.b.hasAttribute(a), false, 'rótulo trocado: ' + a);
});
