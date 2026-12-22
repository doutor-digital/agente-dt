/**
 * Aparência «WhatsApp Web» do CRM (08/12): o CSS escopado, as armadilhas que já custaram caro na prévia, as regras puras (rabinho) e o botão «Assistente» fora.
 * O JS que mexe na tela (chave no menu do perfil, busca, marcas) é testado em `chatwoot-modo-whatsapp.test.ts` num navegador de mentira.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, existsSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CSS_APARENCIA_WA, LOGICA_APARENCIA_JS, LOGO_DD_BASE64, logicaAparenciaJs } from './chatwoot-aparencia-wa.js';
import { CSS_MODO_WHATSAPP, modoWhatsappJs } from './chatwoot-modo-whatsapp.js';
import { CSS_TEMA } from './chatwoot-aparencia-tema.js';
import { tipoDaMensagemJs } from './chatwoot-rotulo-robo.js';
import { CSS_PC } from './chatwoot-aparencia-pc.js';

const P = 'html[data-dd-wap][data-dd-wa]';
// as regras do CSS (uma por linha; comentário e fecha-chave de @media de fora)
const regras = CSS_APARENCIA_WA.split('\n').filter((l) => l && !l.startsWith('/*') && l !== '}');
const corpo = (l: string) => l.slice(l.indexOf('{') + 1, l.lastIndexOf('}'));
const seletores = (l: string) => l.slice(0, l.indexOf('{'));
// «x{» = algum seletor da regra TERMINA em x (o `{` marca o fim); sem «{» = algum seletor contém x. Só regras comuns (não a linha do @media)
const doSeletor = (trecho: string) => regras.filter((l) => !l.startsWith('@media') && (trecho.endsWith('{') ? separar(seletores(l)).some((s) => s.trim().endsWith(trecho.slice(0, -1))) : seletores(l).includes(trecho)));
// separa seletores por vírgula SÓ fora de parênteses/colchetes
const separar = (s: string): string[] => {
  const r: string[] = []; let d = 0, ini = 0;
  for (let i = 0; i < s.length; i++) { const c = s[i]; if (c === '(' || c === '[') d++; else if (c === ')' || c === ']') d--; else if (c === ',' && d === 0) { r.push(s.slice(ini, i)); ini = i + 1; } }
  r.push(s.slice(ini)); return r;
};

const L = vmLogica();
function vmLogica() {
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  return new Function('return ' + logicaAparenciaJs())() as {
    rabos(i: Array<{ dir: string; dia?: boolean }>): boolean[];
    canal(t: unknown): string; agrupar(c: unknown): { zap: number[]; ig: number[]; fb: number[] }; pastaSoAbertas(p: unknown, c: unknown, zap?: number[]): { custom_filter: { name: string; filter_type: string; query: { payload: Array<Record<string, unknown>> } } } | null; pastaSemTreinamento(p: unknown, c: unknown, zap?: number[]): { custom_filter: { name: string; filter_type: string; query: { payload: Array<Record<string, unknown>> } } } | null; pasta(ids: number[]): { custom_filter: { name: string; filter_type: string; query: { payload: Array<Record<string, unknown>> } } };
    fonePt(t: unknown): string; ehIos(ua: unknown, plat: unknown, toques: unknown): boolean;
    visto(m: unknown): string; reacoes(ms: unknown): { alvos: Record<string, string>; soltas: Record<string, number> }; rotuloN(n: number): string;
    fechado(l: unknown): boolean; naoLidas(l: unknown, g: unknown): { zap: number; ig: number; fb: number }; ehIA(r: unknown): boolean; ultimaMsg(c: unknown): unknown; nomeCurto(n: unknown): string; quemMandou(m: unknown, tipo?: unknown): { lado: string; nome: string; st?: string } | null; rotuloN(n: number): string; resumoNota(t: unknown): string; ativo(c: string, caminho: string, pastaId: number | null, ids: number[]): boolean; claroCss(p: Array<[string, unknown]>): string;
    ICONES: Record<string, Array<[string, Record<string, string>]>>; NOMES: Record<string, string>; DICAS: Record<string, string>;
  };
}

test('APARÊNCIA CSS: toda regra é escopada em html[data-dd-wap][data-dd-wa] (sem a escolha «WhatsApp Web» ou sem o modo WhatsApp nada muda); as exceções são o esconder da busca e o item do menu', () => {
  assert.ok(regras.length > 100, 'o visual inteiro está aqui');
  for (const l of regras) {
    if (l.startsWith('@media')) continue;
    for (const s of separar(seletores(l))) {
      const t = s.trim();
      const ok = t.startsWith(P) || /^html\[data-dd-wa\] \[data-wap-(busca|menu|instalar)\]/.test(t);
      assert.ok(ok, `regra fora do escopo: ${t.slice(0, 100)}`);
    }
  }
  // as exceções só falam de elementos NOSSOS (a busca e o item do menu), que só existem pela escolha
  for (const l of regras) if (!l.startsWith('@media')) for (const s of separar(seletores(l))) if (!s.trim().startsWith(P)) assert.ok(/data-wap-(busca|menu|instalar)/.test(s), s);
  assert.ok(!/(^|[^\w-])body\{/.test(CSS_APARENCIA_WA.replace(new RegExp(P.replace(/[[\]]/g, '\\$&') + ' body', 'g'), '')), 'nenhum body/html solto');
});

test('APARÊNCIA CSS: as únicas imagens são EMBUTIDAS (data:), sem endereço, sem fonte externa, sem barra invertida (que quebraria a regra no template literal)', () => {
  const urls = [...CSS_APARENCIA_WA.matchAll(/url\(([^)]*)\)/g)].map((m) => m[1]!);
  assert.ok(urls.length >= 4, 'fundo, boneco e a máscara do «enviar»');
  for (const u of urls) assert.ok(/^"data:image\/svg\+xml[,;]/.test(u), u.slice(0, 40));
  assert.ok(!/https?:\/\/(?!www\.w3\.org)|@import|@font-face/i.test(decodeURIComponent(CSS_APARENCIA_WA.replace(/%(?![0-9A-F]{2})/gi, ''))), 'nada externo');
  assert.ok(!CSS_APARENCIA_WA.includes('\\'), 'sem «\\» no CSS: `\\/` em template literal vira «/» e derruba a regra; usa-se [class*="group/avatar"]');
  assert.ok(CSS_APARENCIA_WA.includes('[class*="group/avatar"]'));
  assert.ok(!CSS_APARENCIA_WA.includes('group\\/avatar'));
});

test('APARÊNCIA CSS: o fundo é um ladrilho de 360 px — desenhos de linha azul + a logo DD COLORIDA 5 vezes (30 %), sobre o azul-clarinho #e3eefb', () => {
  const png = Buffer.from(LOGO_DD_BASE64, 'base64');
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [64, 64]);
  assert.equal(png.readUInt8(25), 6, 'RGBA: colorida e com transparência (não uma silhueta cinza)');
  const fundo = doSeletor('ul.conversation-panel{')[0] ?? doSeletor(':has(> ul.conversation-panel)')[0]!;
  const dados = decodeURIComponent(/data:image\/svg\+xml,([^"]+)/.exec(fundo)![1]!);
  assert.ok(dados.includes("width='360' height='360' viewBox='0 0 360 360'"), 'o ladrilho tem 360 × 360');
  assert.ok(dados.includes("<defs><image id='lg' ") && dados.includes('data:image/png;base64,' + LOGO_DD_BASE64), 'a logo entra UMA vez (defs) e é reaproveitada');
  assert.equal((dados.match(/<use href='#lg'/g) ?? []).length, 5, 'a logo aparece 5 vezes no ladrilho');
  assert.ok(/<g opacity='\.30'><use /.test(dados), 'opacidade .30');
  assert.equal((dados.match(/data:image\/png;base64,/g) ?? []).length, 1, 'o PNG não é repetido (o arquivo ficaria 5 vezes maior)');
  const c = corpo(fundo);
  assert.ok(c.includes('background-color:#e3eefb!important') && c.includes('background-size:360px 360px!important') && c.includes('background-repeat:repeat!important'), 'azul-clarinho #e3eefb, ladrilho de 360 px');
  // é a mesma imagem do arquivo do projeto (reduzida), não outra
  const orig = readFileSync(new URL('../../../frontend/public/logo-dd.png', import.meta.url));
  assert.equal(orig.subarray(1, 4).toString(), 'PNG');
  assert.ok(orig.readUInt32BE(16) >= 64 && orig.readUInt32BE(20) >= 64, 'o original é maior; o embutido é a redução');
});

test('APARÊNCIA CSS (armadilha 1): nada mexe no font-size dos filhos da hora — o modo esconde a data longa com isso', () => {
  for (const l of regras) {
    const sel = seletores(l);
    if (/data-dd-hora|time\b|\.text-xs/.test(sel) && !/\[data-dd-pausar\]/.test(sel)) assert.ok(!/font-size/.test(corpo(l)), `font-size na hora: ${sel.slice(0, 100)}`);
  }
  assert.ok(CSS_MODO_WHATSAPP.includes('[data-dd-hora]'), 'o modo segue dono da hora');
});

test('APARÊNCIA CSS (armadilha 2): a grade do balão fica; só a coluna do avatar some (nada de display:block, e o «!» de falha continua ao lado)', () => {
  for (const l of regras) {
    const sel = seletores(l);
    if (/message-bubble-container|left-bubble|right-bubble/.test(sel) && !/\[data-dd-rotulo\]|\[data-dd-dia\]/.test(sel)) assert.ok(!/display:\s*block/.test(corpo(l)), `display:block em ${sel.slice(0, 100)}`);
  }
  const grade = doSeletor('grid-cols-[1fr_24px]')[0]!;
  assert.ok(corpo(grade).includes('grid-template-columns:1fr 0!important') && corpo(grade).includes('column-gap:0!important'));
  const avatar = doSeletor('grid-area:avatar')[0]!;
  assert.ok(corpo(avatar).includes('visibility:hidden'), 'o avatar some sem sair da grade');
  assert.ok(!/display:\s*none/.test(corpo(avatar)));
});

test('APARÊNCIA CSS (armadilha 3): o separador de dia (44 px) é respeitado, inclusive com o nome do autor; o vão de 24 px do rótulo NÃO existe mais (o nome mora dentro do balão)', () => {
  assert.ok(doSeletor('.message-bubble-container[data-dd-dia]{')[0]!.includes('margin-top:44px!important'));
  assert.ok(!CSS_APARENCIA_WA.includes('margin-top:24px'), 'o vão de 24 px do rótulo saiu');
  // o balão com autor tem o mesmo respiro do início de sequência (10 px) e vence os 22 px sem escopo do chatwoot-rotulo-robo: nada de vão vazio acima do 1º balão do autor
  const rotulo = doSeletor('.message-bubble-container[data-dd-rotulo]:not([data-dd-dia]){');
  assert.equal(rotulo.length, 1); assert.ok(rotulo[0]!.includes('margin-top:10px!important'));
  assert.ok(!/\[data-dd-rotulo\]\{margin-top:24px/.test(CSS_APARENCIA_WA));
  assert.ok(!CSS_APARENCIA_WA.includes('margin-top:64px'), 'dia + autor também volta a 44 px');
  const diaRotulo = doSeletor('[data-dd-dia][data-dd-rotulo]{').join('\n');
  assert.ok(diaRotulo.includes('margin-top:44px!important'), 'dia + autor: 44 px');
  assert.ok(doSeletor('[data-dd-dia][data-dd-rotulo]::after')[0]!.includes('top:-34px!important'), 'a pílula do dia fica no mesmo lugar do dia sem autor');
  // o espaçamento do 1º balão da sequência vale também para o balão com autor, e não vence o dia
  const inicio = doSeletor('[data-wap-inicio]')[0]!;
  assert.ok(seletores(inicio).includes('[data-wap-inicio]:not([data-dd-dia])'));
});

test('APARÊNCIA CSS (armadilha 4): o trilho claro vence aside.bg-n-background.z-40.dark (o tema azul-marinho do menu do Chatwoot)', () => {
  const r = doSeletor('aside.bg-n-background.z-40.dark')[0]!;
  assert.ok(separar(seletores(r)).some((s) => s.trim() === `${P} aside.bg-n-background.z-40.dark`));
  assert.ok(corpo(r).includes('background:var(--wa-cinza)!important'));
  assert.ok(CSS_APARENCIA_WA.includes('aside.bg-n-background.dark nav a'), 'os ícones do trilho também ficam legíveis');
});

test('APARÊNCIA CSS (armadilha 5): o editor começa com 1 linha — a altura vem de .resizable-editor-split (clamp em 7.5rem) e os pais dentro de .reply-box__top a soltam', () => {
  const solta = doSeletor('.reply-box__top .resizable-editor-split')[0]!;
  assert.ok(corpo(solta).includes('height:auto!important') && corpo(solta).includes('min-height:0!important'));
  for (const alvo of ['.editor-mount', '.ProseMirror-menubar-wrapper', '.reply-box__top > div']) assert.ok(seletores(solta).includes(alvo), alvo);
  const vars = regras.find((l) => l.includes('--editor-height:22px'))!;
  assert.ok(corpo(vars).includes('--editor-min-allowed:22px!important') && corpo(vars).includes('--editor-max-allowed:170px!important'));
  assert.ok(CSS_APARENCIA_WA.includes('content:"Digite uma mensagem"'));
});

test('APARÊNCIA CSS (armadilha 6): nenhum seletor restiliza botão dentro de [data-dd-pausar] — a etiqueta «Sofia respondendo» deformava', () => {
  for (const l of regras) for (const s of separar(seletores(l))) if (s.includes('[data-dd-pausar]')) {
    assert.ok(!/button|\ba\b|\[role/.test(s.split('[data-dd-pausar]')[1] ?? ''), `restiliza dentro da faixa: ${s}`);
  }
  // e os seletores genéricos de botão do cabeçalho/rodapé não alcançam a faixa (ela não é cabeçalho nem rodapé)
  assert.ok(!CSS_APARENCIA_WA.includes('[data-dd-pausar] button'));
  assert.ok(doSeletor('[data-dd-pausar]{')[0]!.includes('background:#fff!important'), 'só a faixa em si fica discreta');
});

test('APARÊNCIA CSS: o que o João aprovou — lista (título 20 px + respiro v8), busca, chips, boneco, balões, etiqueta, rodapé e celular', () => {
  // v8 (pedido do João, 08/12): o título da lista não fica mais colado no topo
  const topo = doSeletor('.conversations-list-wrap > div:first-child{')[0]!;
  for (const v of ['height:auto!important', 'min-height:68px!important', 'padding:16px 16px 10px 20px!important', 'align-items:center!important']) assert.ok(corpo(topo).includes(v), v);
  assert.ok(doSeletor('.conversations-list-wrap h1{').some((l) => corpo(l).includes('line-height:28px!important')));
  assert.ok(doSeletor('.conversations-list-wrap h1{').some((l) => corpo(l).includes('font-size:20px!important')), 'título escuro de 20 px');
  assert.ok(doSeletor('.conversations-list-wrap{')[0]!.includes('background:#fff!important'), 'lista branca');
  // busca em pílula: escondida por padrão, só aparece sob o visual WhatsApp
  assert.ok(regras.includes('html[data-dd-wa] [data-wap-busca]{display:none}'));
  assert.ok(doSeletor(`${P} [data-wap-busca]{`)[0]!.includes('display:flex'));
  // chips verdes; linha inteira; boneco cinza quando não há foto; topo cinza
  assert.ok(doSeletor('li a.text-n-blue-11{')[0]!.includes('background:#d9fdd3!important'));
  assert.ok(doSeletor('.conversations-list .relative.flex.items-start{').length > 0);
  assert.ok(doSeletor('span:has(> span.select-none)')[0]!.includes('#dfe5e7') || CSS_APARENCIA_WA.includes('%23dfe5e7'), 'boneco cinza');
  assert.ok(doSeletor('[data-wap-cab]{')[0]!.includes('background:var(--wa-cinza)!important'), 'topo cinza');
  // Etapa e Tarefas sem moldura
  assert.ok(doSeletor('[data-dd-wa-etapa] .abre')[0]!.includes('border:0!important') && doSeletor('[data-dd-wa-etapa] .abre')[0]!.includes('background:transparent!important'));
  // balões #fff e #d9fdd3 com rabinho; sem negrito nas datas; etiqueta pequena branca em cima do balão
  assert.ok(doSeletor('.left-bubble{').some((l) => corpo(l).includes('background:var(--wa-in)!important')) && CSS_APARENCIA_WA.includes('--wa-in:#fff') && CSS_APARENCIA_WA.includes('--wa-out:#d9fdd3'));
  assert.ok(doSeletor('.left-bubble[data-wap-rabo]::after{').some((l) => corpo(l).includes('clip-path:polygon(0 0,100% 0,100% 100%)')) && doSeletor('.right-bubble[data-wap-rabo]::after{').some((l) => corpo(l).includes('clip-path:polygon(0 0,100% 0,0 100%)')), 'o rabinho dos dois lados');
  assert.equal(doSeletor('[data-dd-rotulo]::before').length, 0, 'a pílula branca do selo saiu: o nome de quem escreveu agora fica DENTRO do balão (aperfeiçoar)');
  assert.ok(doSeletor('[data-dd-dia]::after')[0]!.includes('font:400'), 'data sem negrito');
  // rodapé: ícones dentro da pílula branca, «Digite uma mensagem», Enviar redondo verde
  assert.ok(doSeletor('.reply-box .left-wrap{').some((l) => corpo(l).includes('background:#fff!important')));
  assert.ok(doSeletor('.right-wrap button[type=submit]){').some((l) => corpo(l).includes('border-radius:50%!important')));
  assert.ok(CSS_APARENCIA_WA.includes('--wa-verde:#1daa61'));
  // celular: a pílula e o Enviar numa linha, os ícones embaixo
  const i = CSS_APARENCIA_WA.indexOf('@media (max-width:767px){');
  assert.ok(i > 0);
  const m = CSS_APARENCIA_WA.slice(i, CSS_APARENCIA_WA.indexOf('\n}', i));
  assert.ok(m.includes('grid-template-columns:minmax(0,1fr) auto!important') && m.includes('.reply-box .left-wrap{grid-column:1/-1!important;grid-row:3!important'));
  // menu do perfil claro
  assert.ok(doSeletor('aside .n-dropdown-body{')[0]!.includes('background:#fff!important'));
});

test('APARÊNCIA lógica: a escolha() saiu (visual para todos desde 11/12); rabos() dá o rabinho ao 1º de cada sequência (mesmo lado) e ao 1º do dia, nunca ao aviso central', () => {
  assert.equal((L as unknown as Record<string, unknown>).escolha, undefined, 'sem escolha: o visual vale para todos (João, 11/12: «novo para todos, sem volta»)');
  const it = (...d: string[]) => d.map((x) => ({ dir: x[0]!, dia: x.endsWith('*') }));
  assert.deepEqual(L.rabos(it('e', 'e', 'd', 'd', 'e')), [true, false, true, false, true]);
  assert.deepEqual(L.rabos(it('e', 'e*', 'e')), [true, true, false], 'o 1º do dia ganha de novo');
  assert.deepEqual(L.rabos(it('d', 'c', 'd')), [true, false, true], 'depois de um aviso central a sequência recomeça');
  assert.deepEqual(L.rabos(it('c', 'c')), [false, false]);
  assert.deepEqual(L.rabos([]), []);
  assert.deepEqual(L.rabos([{ dir: 'x' }, {} as never]), [false, false], 'lado desconhecido = central');
  assert.equal(LOGICA_APARENCIA_JS, logicaAparenciaJs());
});

test('ASSISTENTE: o botão azul redondo e o painel só somem com o visual «WhatsApp Web» ligado; em «Atual» voltam para todo mundo; a lógica do assistente segue no código e nada do servidor muda', () => {
  const l = CSS_MODO_WHATSAPP.split('\n').find((x) => x.includes('[data-assistente-botao]'))!;
  assert.ok(l, 'a regra existe');
  assert.ok(seletores(l).split(',').every((s) => s.trim().startsWith('html[data-dd-wa][data-dd-wap] ')), 'só vale com o visual «WhatsApp Web» (data-dd-wap); em «Atual» o botão volta');
  assert.ok(!CSS_MODO_WHATSAPP.split('\n').some((x) => x.includes('data-assistente') && /^`?html\[data-dd-wa\] /.test(x)), 'nenhuma regra esconde o botão em «Atual»');
  assert.equal(corpo(l), 'display:none!important');
  assert.ok(l.includes('[data-assistente-painel]'), 'o painel que o botão abriria também não aparece sozinho');
  assert.ok(!CSS_APARENCIA_WA.includes('data-assistente'), 'a regra mora no CSS do modo, não no do visual');
  // só o botão flutuante: o arquivo do assistente não foi apagado nem esvaziado
  const ui = readFileSync(new URL('./chatwoot-assistente-ui.ts', import.meta.url), 'utf8');
  assert.ok(ui.includes("botao.setAttribute('data-assistente-botao', '1')") && ui.includes('function criarBotao()') && ui.includes('/api/public/assistente/estado'));
});

test('APARÊNCIA: a aparência entra no mesmo <style> e no mesmo bloco do modo WhatsApp; sem a chave do modo o menu.js não ganha nada; o arquivo gerado parseia', () => {
  assert.equal(modoWhatsappJs({} as NodeJS.ProcessEnv), '', 'sem CHATWOOT_MODO_WHATSAPP_CONTAS: nada, nem a aparência');
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv);
  assert.ok(js.includes('html[data-dd-wap][data-dd-wa]') && js.includes('function aparenciaLigada()'));
  assert.ok(!js.includes('__APAR__') && !js.includes('__CSS__') && !js.includes('__LOGICA__') && !js.includes('__CONTAS__'), 'nenhum marcador sobrou');
  assert.doesNotThrow(() => new Function(js));
});

// ── a atualização de 08/12: canais no trilho, menu aberto claro, ícone da Sofia, fora das 24 h ─────────────────────────────────────────────────────────────────

test('APARÊNCIA CSS (trilho): redondo só com o menu FECHADO; aberto, cantos de 8 px; o menu aberto fica claro (variáveis do tema claro entram por JS)', () => {
  assert.ok(regras.includes(`${P} aside[data-wap-fechado] a{border-radius:50%!important}`));
  assert.ok(regras.includes(`${P} aside:not([data-wap-fechado]) a{border-radius:8px!important}`));
  assert.ok(!regras.some((l) => l === `${P} aside a{border-radius:50%!important}`), 'o redondo não vale mais o tempo todo');
  assert.ok(doSeletor('aside.bg-n-background.z-40.dark')[0]!.includes('background:var(--wa-cinza)!important'), 'o fundo claro vence o tema azul-marinho também com o menu aberto');
});

test('APARÊNCIA CSS (canais): 3 ícones com o nome embaixo, só no menu fechado; o ativo ganha cor; Conversas e Sofia nativos só somem COM os canais na tela; pasta sem editar/apagar', () => {
  const cx = doSeletor('aside [data-wap-canais]{')[0]!;
  assert.ok(corpo(cx).includes('flex-direction:column') && corpo(cx).includes('align-self:stretch'));
  assert.ok(regras.includes(`${P} aside [data-wap-canais][hidden]{display:none!important}`), 'menu aberto: a caixa dos canais fica escondida');
  assert.ok(doSeletor('a[data-c=zap]{').length && doSeletor('a[data-c=ig]{').length && doSeletor('a[data-c=fb]{').length && doSeletor('a[data-c=ia]{').length);
  // ícones de linha, cinza e iguais entre si; o ativo ganha uma pílula 52×32 na cor da marca (--wapt fundo, --wapc cor; «--t» colidia com o Chatwoot)
  const t = doSeletor('[data-wap-canais] a .t{')[0]!;
  assert.ok(corpo(t).includes('width:52px;height:32px') && corpo(t).includes('color:#54656f!important') && corpo(t).includes('background:transparent'));
  assert.ok(doSeletor('[data-wap-canais] a[data-on] .t{')[0]!.includes('background:var(--wapt);color:var(--wapc)!important'), 'o canal da tela de agora fica numa pílula da cor da marca');
  const marcas = { zap: ['#d9fdd3', '#008069'], ig: ['#fce7f1', '#c13584'], fb: ['#e5efff', '#1665d8'], ia: ['#ede9fe', '#6d28d9'] } as const;
  for (const [c, [fundo, cor]] of Object.entries(marcas)) assert.ok(regras.includes(`${P} aside [data-wap-canais] a[data-c=${c}]{--wapt:${fundo};--wapc:${cor}}`) || regras.some((l) => seletores(l).includes(`a[data-c=${c}]`) && corpo(l).includes(`--wapt:${fundo};--wapc:${cor}`)), c);
  assert.ok(!CSS_APARENCIA_WA.includes('--t:'), 'a variável «--t» colide com o Chatwoot: o nome é --wapt/--wapc');
  assert.ok(doSeletor('[data-wap-canais] a .t svg *{')[0]!.includes('stroke:currentColor!important'), 'o tema escuro não pinta o ícone de branco');
  assert.ok(doSeletor('[data-wap-canais] a .t svg{')[0]!.includes('width:22px!important') && corpo(doSeletor('[data-wap-canais] a .t svg{')[0]!).includes('color:inherit!important'));
  assert.ok(doSeletor('[data-wap-canais] a b{')[0]!.includes('font:400 11px'), 'nome de 11 px embaixo');
  assert.ok(doSeletor('[data-wap-canais] a[data-on] b{')[0]!.includes('color:var(--wapc)!important') && corpo(doSeletor('[data-wap-canais] a[data-on] b{')[0]!).includes('font-weight:600!important'), 'o nome do ativo na cor da marca, em 600');
  assert.ok(regras.some((l) => seletores(l).includes('a[data-c=ia]') && corpo(l).includes('border-top:1px solid var(--wa-borda)!important')), 'linha fina antes da Sofia');
  const bolinha = doSeletor('.t[data-n]::after{')[0]!;
  assert.ok(corpo(bolinha).includes('content:attr(data-n)') && corpo(bolinha).includes('background:#25d366'), 'bolinha verde de não lidas');
  assert.ok(doSeletor('[data-wap-canais] a:focus-visible')[0]!.includes('outline:2px solid'), 'foco visível (teclado)');
  // o ícone nativo de Conversas e o da Sofia só somem quando a caixa dos canais está dentro do menu fechado: sem canais o acesso NUNCA some
  const dash = regras.filter((l) => seletores(l).includes('a[href$="/dashboard"]'));
  const sofia = regras.filter((l) => seletores(l).includes('a[href="#agente"]') && corpo(l).includes('display:none'));
  assert.equal(dash.length, 1); assert.equal(sofia.length, 1);
  for (const l of [...dash, ...sofia]) assert.ok(seletores(l).includes('aside[data-wap-fechado]:has([data-wap-canais])'), seletores(l));
  // a pasta «WhatsApp» é nossa: sem lápis nem lixeira
  const pen = regras.find((l) => seletores(l).includes('i-lucide-pen-line'))!;
  assert.ok(seletores(pen).includes('i-lucide-trash-2') && corpo(pen) === 'display:none!important');
  // o ícone da Sofia no menu aberto: mesmo cinza dos outros
  assert.ok(regras.some((l) => seletores(l).includes('aside a[href="#agente"] *') && corpo(l) === 'color:#54656f!important'));
});

test('APARÊNCIA CSS (fora das 24 h): a pílula vira «Escolher modelo» verde-clara, com o aviso novo no lugar do texto; o Enviar some; a pílula inteira é clicável', () => {
  const tem = ':has(.reply-box__top .cursor-not-allowed)';
  const botao = regras.find((l) => seletores(l).includes(tem) && seletores(l).endsWith(':is([data-dd-modelos],[data-dd-wa-modelo-nativo])') && corpo(l).includes('background:#d9fdd3!important'))!;
  assert.ok(botao, 'o botão claro vale para o NOSSO e para o nativo');
  assert.ok(corpo(botao).includes('color:#008069!important') && corpo(botao).includes('height:36px!important') && corpo(botao).includes('border-radius:18px!important'));
  assert.ok(regras.some((l) => seletores(l).includes('[data-dd-modelos],[data-dd-wa-modelo-nativo])::after') && corpo(l).includes('content:"Escolher modelo"')), 'o texto vem do ::after (serve ao botão nativo, que só tem ícone)');
  assert.ok(regras.some((l) => seletores(l).includes('[data-dd-modelos] .r') && corpo(l) === 'display:none!important'), 'o «Modelos» antigo (.r) some, senão o texto dobra');
  assert.ok(regras.some((l) => seletores(l).includes(':hover') && corpo(l).includes('#c6f5be')));
  assert.ok(regras.some((l) => seletores(l).includes('.right-wrap') && seletores(l).includes(tem) && corpo(l) === 'display:none!important'), 'sem Enviar');
  assert.ok(regras.some((l) => seletores(l).endsWith('.reply-box__top{') || (seletores(l).includes(tem) && seletores(l).trim().endsWith('.reply-box__top') && corpo(l).includes('cursor:pointer!important'))));
  assert.ok(regras.some((l) => seletores(l).includes('.cursor-not-allowed .ProseMirror p.empty-node::before') && corpo(l).includes('content:"O paciente não escreve há mais de 24 h. Para falar com ele, clique aqui e escolha um modelo."!important')));
  assert.ok(regras.some((l) => seletores(l).includes(tem) && seletores(l).trim().endsWith('.left-wrap') && corpo(l).includes('display:flex!important') && corpo(l).includes('align-items:center!important')));
});

test('APARÊNCIA lógica (canais): Instagram e Facebook pelo tipo da caixa, o resto é WhatsApp; canal sem caixa fica vazio; a pasta «WhatsApp» filtra as caixas de WhatsApp', () => {
  assert.equal(L.canal('Channel::Instagram'), 'ig');
  assert.equal(L.canal('Channel::FacebookPage'), 'fb');
  for (const t of ['Channel::Whatsapp', 'Channel::Api', 'Channel::Email', undefined, null, '']) assert.equal(L.canal(t), 'zap', String(t));
  const g = L.agrupar([{ id: 1, channel_type: 'Channel::Whatsapp' }, { id: 2, channel_type: 'Channel::Api' }, { id: 3, channel_type: 'Channel::Instagram' }, { id: 0, channel_type: 'Channel::Whatsapp' }, { channel_type: 'Channel::Api' }, null]);
  assert.deepEqual(g, { zap: [1, 2, 0], ig: [3], fb: [] });
  assert.deepEqual(L.agrupar([{ id: 1, name: 'Clínica', channel_type: 'Channel::Whatsapp' }, { id: 5, name: '🎬 Treinamento', channel_type: 'Channel::Api' }, { id: 6, name: 'treinamento antigo', channel_type: 'Channel::Whatsapp' }]), { zap: [1], ig: [], fb: [] }, 'a caixa de Treinamento fica fora da pasta WhatsApp');
  // quem só tem a caixa de Treinamento (gravações de treino) NÃO fica sem ícone no trilho: sem outra caixa, ela entra no grupo do canal dela
  assert.deepEqual(L.agrupar([{ id: 5, name: '🎬 Treinamento', channel_type: 'Channel::Api' }]), { zap: [5], ig: [], fb: [] }, 'só Treinamento: segue com o ícone');
  assert.deepEqual(L.agrupar([{ id: 5, name: 'Treinamento', channel_type: 'Channel::Api' }, { id: 3, name: 'Insta', channel_type: 'Channel::Instagram' }]), { zap: [], ig: [3], fb: [] }, 'com outra caixa a Treinamento continua fora');
  assert.deepEqual(L.agrupar(undefined), { zap: [], ig: [], fb: [] });
  assert.deepEqual(L.agrupar('x'), { zap: [], ig: [], fb: [] });
  const p = L.pasta([4, 7]).custom_filter;
  assert.equal(p.name, 'WhatsApp'); assert.equal(p.filter_type, 'conversation');
  // só conversa ABERTA: sem o status a pasta devolvia aberta + resolvida e o chip «Tudo» (limpar filtros → volta à pasta) mostrava as arquivadas
  assert.deepEqual(p.query.payload, [
    { attribute_key: 'inbox_id', attribute_model: 'standard', filter_operator: 'equal_to', values: [4, 7], query_operator: 'and', custom_attribute_type: '' },
    { attribute_key: 'status', attribute_model: 'standard', filter_operator: 'equal_to', values: ['open'], query_operator: null, custom_attribute_type: '' },
  ]);
});

test('APARÊNCIA lógica (pasta sem status): a «WhatsApp» antiga ganha «status = aberta»; faz junto o conserto da Treinamento; só mexe no formato que nós criamos; não altera o objeto do Chatwoot', () => {
  const cx = [{ id: 1, name: 'Clínica', channel_type: 'Channel::Whatsapp' }, { id: 5, name: '🎬 Treinamento', channel_type: 'Channel::Api' }];
  const cond = (values: number[], extra: Record<string, unknown> = {}) => ({ attribute_key: 'inbox_id', attribute_model: 'standard', filter_operator: 'equal_to', values, query_operator: null, custom_attribute_type: '', ...extra });
  const aberta = { attribute_key: 'status', attribute_model: 'standard', filter_operator: 'equal_to', values: ['open'], query_operator: null, custom_attribute_type: '' };
  const antiga = (values: number[]) => ({ id: 9, name: '📱 WhatsApp', query: { payload: [cond(values)] } });
  const r = L.pastaSoAbertas(antiga([1]), cx, [1])!;
  assert.equal(r.custom_filter.name, '📱 WhatsApp'); assert.equal(r.custom_filter.filter_type, 'conversation');
  assert.deepEqual(r.custom_filter.query.payload, [cond([1], { query_operator: 'and' }), aberta]);
  // a mesma forma que a pasta NOVA nasce: o conserto converge para o que `pasta()` cria
  assert.deepEqual(r.custom_filter.query.payload, L.pasta([1]).custom_filter.query.payload);
  // pasta com a Treinamento E sem status: um corpo só, com os dois consertos
  assert.deepEqual(L.pastaSoAbertas(antiga([1, 5]), cx, [1])!.custom_filter.query.payload, [cond([1], { query_operator: 'and' }), aberta]);
  // pasta só de Treinamento e sem caixa de clínica: fica COMO ESTÁ (1 condição); se ganhasse o status agora, o conserto da Treinamento (que só olha pasta de 1 condição) nunca mais a alcançaria
  assert.equal(L.pastaSoAbertas(antiga([5]), cx, []), null, 'só Treinamento e nada de clínica: não mexe');
  assert.equal(L.pastaSoAbertas(antiga([5]), cx), null);
  assert.deepEqual(L.pastaSoAbertas(antiga([5]), cx, [1, 7])!.custom_filter.query.payload, [cond([1, 7], { query_operator: 'and' }), aberta], 'ganhou caixa de clínica: troca a Treinamento pelas caixas dela e já entra o status');
  // sem a lista de caixas, ainda põe o status (não depende da Treinamento)
  assert.deepEqual(L.pastaSoAbertas(antiga([1]), [], [1])!.custom_filter.query.payload, [cond([1], { query_operator: 'and' }), aberta]);
  // já tem status (a nossa nova, ou escolha da pessoa): não toca
  assert.equal(L.pastaSoAbertas(L.pasta([1]).custom_filter, cx, [1]), null);
  assert.equal(L.pastaSoAbertas({ id: 9, name: 'x', query: { payload: [cond([1], { query_operator: 'and' }), { ...aberta, values: ['resolved'] }] } }, cx, [1]), null);
  // formato que não é o nosso: não toca
  assert.equal(L.pastaSoAbertas({ id: 9, name: 'x', query: { payload: [cond([1], { filter_operator: 'not_equal_to' })] } }, cx, [1]), null);
  assert.equal(L.pastaSoAbertas({ id: 9, name: 'x', query: { payload: [cond([1], { attribute_key: 'labels' })] } }, cx, [1]), null);
  assert.equal(L.pastaSoAbertas({ id: 9, name: 'x', query: { payload: [cond([1], { query_operator: 'and' })] } }, cx, [1]), null);
  assert.equal(L.pastaSoAbertas({ id: 9 }, cx), null); assert.equal(L.pastaSoAbertas(null, cx), null);
  const orig = antiga([1, 5]); L.pastaSoAbertas(orig, cx, [1]);
  assert.deepEqual(orig.query.payload, [cond([1, 5])], 'não altera o objeto do Chatwoot (o estado dele)');
});

test('APARÊNCIA lógica (pasta antiga): a «WhatsApp» criada antes de a Treinamento sair do filtro perde SÓ o id da Treinamento; só mexe em pasta do formato que nós criamos', () => {
  const cx = [{ id: 1, name: 'Clínica', channel_type: 'Channel::Whatsapp' }, { id: 5, name: '🎬 Treinamento', channel_type: 'Channel::Api' }];
  const cond = (values: number[], extra: Record<string, unknown> = {}) => ({ attribute_key: 'inbox_id', attribute_model: 'standard', filter_operator: 'equal_to', values, query_operator: null, custom_attribute_type: '', ...extra });
  const filtro = (values: number[]) => ({ id: 9, name: '📱 WhatsApp', query: { payload: [cond(values)] } });
  const r = L.pastaSemTreinamento(filtro([1, 5]), cx, [1])!;
  assert.equal(r.custom_filter.name, '📱 WhatsApp'); assert.equal(r.custom_filter.filter_type, 'conversation');
  assert.deepEqual(r.custom_filter.query.payload, [cond([1])]);
  assert.equal(L.pastaSemTreinamento(filtro([1]), cx, [1]), null, 'nada a tirar');
  assert.equal(L.pastaSemTreinamento(filtro([1, 5]), [], [1]), null, 'sem a lista das caixas não adivinha');
  assert.equal(L.pastaSemTreinamento({ id: 1 }, cx), null); assert.equal(L.pastaSemTreinamento(null, cx), null);
  const orig = filtro([1, 5]); L.pastaSemTreinamento(orig, cx, [1]);
  assert.deepEqual(orig.query.payload[0]!.values, [1, 5], 'não altera o objeto do Chatwoot (o estado dele)');
  // só o formato que nós criamos: 1 condição, inbox_id, «igual a», sem outra
  const mais = { id: 9, name: 'WhatsApp', query: { payload: [cond([1, 5]), { attribute_key: 'status', attribute_model: 'standard', filter_operator: 'equal_to', values: ['open'], query_operator: null }] } };
  assert.equal(L.pastaSemTreinamento(mais, cx, [1]), null, 'pasta que a pessoa mexeu (2 condições) não é tocada');
  assert.equal(L.pastaSemTreinamento({ id: 9, name: 'x', query: { payload: [cond([1, 5], { filter_operator: 'not_equal_to' })] } }, cx, [1]), null);
  assert.equal(L.pastaSemTreinamento({ id: 9, name: 'x', query: { payload: [cond([1, 5], { attribute_key: 'status' })] } }, cx, [1]), null);
  assert.equal(L.pastaSemTreinamento({ id: 9, name: 'x', query: { payload: [cond([1, 5], { query_operator: 'and' })] } }, cx, [1]), null);
  // pasta SÓ de Treinamento: quem ganhou caixa de clínica passa a ter a pasta das caixas dela; quem segue só com a Treinamento fica como está
  assert.deepEqual(L.pastaSemTreinamento(filtro([5]), cx, [1, 7])!.custom_filter.query.payload[0]!.values, [1, 7], 'ganhou caixa de clínica: a pasta deixa de ser só de Treinamento');
  assert.equal(L.pastaSemTreinamento(filtro([5]), cx, []), null, 'segue só com a Treinamento');
  assert.equal(L.pastaSemTreinamento(filtro([5]), cx, [5]), null, 'a Treinamento nunca entra como «clínica»');
  assert.equal(L.pastaSemTreinamento(filtro([5]), cx), null);
});

test('APARÊNCIA lógica (trilho): fechado = menos de 100 px; o canal ativo é o da rota (a pasta ou a caixa), sem confundir /inbox/1 com /inbox/12', () => {
  assert.equal(L.fechado(64), true); assert.equal(L.fechado(99), true);
  for (const v of [100, 288, undefined, null, '64', NaN]) assert.equal(L.fechado(v), false, String(v));
  assert.equal(L.ativo('zap', '/app/accounts/1/custom_view/5', 5, []), true);
  assert.equal(L.ativo('zap', '/app/accounts/1/custom_view/55', 5, []), false);
  assert.equal(L.ativo('zap', '/app/accounts/1/custom_view/5/', 5, []), true);
  assert.equal(L.ativo('zap', '/app/accounts/1/custom_view/5', null, []), false, 'sem pasta ainda: nenhum ativo');
  assert.equal(L.ativo('ig', '/app/accounts/1/inbox/3', null, [3]), true);
  assert.equal(L.ativo('ig', '/app/accounts/1/inbox/3/conversations/9', null, [3]), true);
  assert.equal(L.ativo('ig', '/app/accounts/1/inbox/31', null, [3]), false);
  assert.equal(L.ativo('fb', '/app/accounts/1/inbox/3', null, [3]), true);
  assert.equal(L.ativo('ia', '/app/accounts/1/inbox/3', null, [3]), false, 'a Sofia abre um painel, não é uma rota');
  assert.equal(L.ativo('zap', '/app/accounts/1/dashboard', 5, [1]), false);
});

test('APARÊNCIA lógica (menu claro e ícones): as variáveis do tema claro viram UMA regra no escopo do visual; os 7 ícones e nomes estão completos (com «Grupos», «Resgate» e «Contatos» da barra do celular)', () => {
  const r = L.claroCss([['--slate-1', ' 252 252 253 '], ['--vazia', ''], ['--nula', null], ['--slate-12', '32 32 32']]);
  assert.equal(r, 'html[data-dd-wap][data-dd-wa] aside.bg-n-background.z-40.dark{--slate-1:252 252 253;--slate-12:32 32 32}');
  assert.equal(L.claroCss([]), '', 'sem variáveis: nenhuma regra');
  assert.equal(L.claroCss([['--x', '']]), '');
  assert.ok(r.startsWith(P + ' '), 'escopo do visual: «Atual» não é tocado');
  assert.deepEqual(Object.keys(L.ICONES).sort(), ['ct', 'fb', 'gr', 'ia', 'ig', 'rs', 'zap']);
  for (const [c, ds] of Object.entries(L.ICONES)) { assert.ok(ds.length > 0, c); for (const d of ds) assert.ok(['path', 'rect', 'circle'].includes(d[0]) && Object.keys(d[1]).length > 0, c); }
  assert.deepEqual(L.NOMES, { zap: 'WhatsApp', gr: 'Grupos', ig: 'Instagram', fb: 'Facebook', rs: 'Resgate', ct: 'Contatos', ia: 'Sofia' });
  assert.deepEqual(Object.keys(L.DICAS).sort(), ['ct', 'fb', 'gr', 'ia', 'ig', 'rs', 'zap']);
  assert.ok(!LOGICA_APARENCIA_JS.includes('`') && !LOGICA_APARENCIA_JS.includes('${'), 'sem crase nem interpolação: o texto vai dentro de outro String.raw');
});

test('APARÊNCIA CSS (lista arejada): cartão de 90 px, nome 16 px, mensagem 14 px cinza, a caixa pequena (12 px) embaixo; hora no topo; a prévia da nota vem do atributo data-wap-ult', () => {
  const L1 = '.conversations-list .relative.flex.items-start';
  assert.ok(regras.some((l) => seletores(l).trim() === `${P} ${L1}` && corpo(l).includes('min-height:90px!important') && corpo(l).includes('border-bottom:0!important')));
  const texto = doSeletor('> div.py-3{').find((l) => seletores(l).trim().endsWith('> div.py-3') && corpo(l).includes('flex-direction:column'))!;
  assert.ok(corpo(texto).includes('padding:13px 0 16px 2px!important') && corpo(texto).includes('min-height:90px'));
  assert.ok(corpo(doSeletor('> div.py-3 > h4{')[0]!).includes('font-size:16px!important'));
  assert.ok(corpo(doSeletor('> div.py-3 > div.leading-6{')[0]!).includes('font-size:14px!important'));
  assert.ok(regras.some((l) => seletores(l).includes('> div.py-3 > div:first-child *') && corpo(l).includes('font-size:12px!important') && corpo(l).includes('color:#8696a0!important')), 'caixa pequena embaixo');
  assert.ok(corpo(doSeletor('> div.py-3 > div.absolute{')[0]!).includes('top:15px!important'), 'hora e cronômetro no topo à direita');
  // a divisória some no hover/ativo: a regra do «ativo» TAMBÉM está no escopo (antes tinha «.active» fora do html[...])
  for (const l of regras) for (const s of separar(seletores(l))) if (s.includes('.active')) assert.ok(s.trim().startsWith(P), s);
  const ult = regras.filter((l) => seletores(l).includes('[data-wap-ult]') && !seletores(l).includes(':not([data-wap-ult])'));
  assert.equal(ult.length, 2);
  assert.ok(ult.some((l) => corpo(l) === 'display:none!important') && ult.some((l) => corpo(l).includes('content:attr(data-wap-ult)')));
});

test('APARÊNCIA CSS (selo da Sofia): pílula lilás no canto de baixo à direita, sem o robô, com o selo roxo «IA» como ícone; o cartão não ganha fundo roxo; as linhas de resumo da IA levam o mesmo selo', () => {
  const card = doSeletor('.conversation[data-dd-sofia]{')[0]!;
  assert.ok(corpo(card).includes('padding-top:0!important') && corpo(card).includes('background-image:none!important') && corpo(card).includes('box-shadow:none!important'), 'o marcador da Sofia agora é um tracinho curto (aperfeiçoar), não a faixa roxa contínua');
  const pilula = doSeletor('.conversation[data-dd-sofia]::after{')[0]!;
  for (const v of ['top:auto!important', 'left:auto!important', 'right:15px!important', 'bottom:15px!important', 'border-radius:9px!important', 'font:600 11px/18px', 'color:#6d28d9!important', 'padding-left:29px!important', 'content:"Sofia atendendo"!important']) assert.ok(corpo(pilula).includes(v), v);
  assert.ok(!corpo(pilula).includes('🤖'), 'sem o emoji');
  assert.ok(/background:#ede9fe url\("data:image\/svg\+xml,[^"]+"\) no-repeat 5px center\/20px 12px!important/.test(corpo(pilula)), 'selo «IA» de 20 × 12 a 5 px da esquerda');
  assert.ok(decodeURIComponent(/data:image\/svg\+xml,([^"]+)/.exec(corpo(pilula))![1]!).includes('>IA</text>'), 'o selo escreve «IA»');
  const linhaIA = regras.find((l) => seletores(l).includes('div.leading-6[data-wap-ultia]::before'))!;
  assert.ok(corpo(linhaIA).includes('padding-left:25px') && corpo(linhaIA).includes('no-repeat 0 center/20px 12px') && corpo(linhaIA).includes('color:#6d28d9'));
  assert.ok(!CSS_APARENCIA_WA.includes('🤖'), 'nenhum robô no visual');
});

test('APARÊNCIA lógica (não lidas e prévia da nota): a bolinha conta por canal (a caixa decide); a nota interna vira um resumo curto, sem buscar mensagem', () => {
  const g = { zap: [1, 2], ig: [3], fb: [4] };
  assert.deepEqual(L.naoLidas([{ inbox_id: 1, unread_count: 2 }, { inbox_id: 2, unread_count: 1 }, { inbox_id: 3, unread_count: 5 }, { inbox_id: 4, unread_count: 0 }, { inbox_id: 4, unread_count: 1 }, { inbox_id: 9, unread_count: 1 }, null, { inbox_id: 1 }], g), { zap: 3, ig: 1, fb: 1 }, 'conta CONVERSAS não lidas (não mensagens); caixa desconhecida é WhatsApp');
  assert.deepEqual(L.naoLidas(undefined, g), { zap: 0, ig: 0, fb: 0 });
  assert.deepEqual(L.naoLidas([{ inbox_id: 1, unread_count: 1 }], undefined), { zap: 1, ig: 0, fb: 0 });
  assert.equal(L.rotuloN(7), '7'); assert.equal(L.rotuloN(99), '99'); assert.equal(L.rotuloN(100), '99+');
  const r = L.resumoNota;
  assert.equal(r('Agenda da franquia · data=08/12/2026 hora=13:30 situação=Remarcado · tratamento=x'), '📅 Consulta ter 08/12 às 13:30 · Remarcado');
  assert.equal(r('Agenda da franquia\ndata=09/12/2026\nsituação=Atendido'), '📅 Consulta qua 09/12 · Atendido');
  assert.equal(r('Agenda da franquia: situação=Atendido'), '📅 Consulta: Atendido');
  assert.equal(r('Agenda da franquia'), '📅 Consulta atualizada');
  assert.equal(r('IA reativada pelo gestor'), 'Sofia voltou a atender');
  assert.equal(r('Sofia respondeu: oi'), 'Sofia respondeu');
  assert.equal(r('IA pausada nesta conversa'), '⏸ Sofia pausada nesta conversa');
  assert.equal(r('Sofia NÃO responde mais'), '⏸ Sofia pausada nesta conversa');
  assert.equal(r('consulta-vespera: NÃO enviei o lembrete'), '🛑 Lembrete da véspera não enviado');
  assert.equal(r('alerta sem-resposta-3h'), '⏰ Paciente sem resposta há 3 h');
  assert.equal(r('alerta-sem-resposta'), '⏰ Paciente sem resposta');
  assert.equal(r('[@Bia] o paciente está esperando'), '🔔 Bia: paciente esperando resposta');
  assert.equal(r('🤖 Régua: lembrete enviado'), 'Mensagem automática');
  for (const t of ['IA reativada', 'Sofia respondeu', '🤖 Régua x', 'IA pausada', 'qualquer coisa', 'Agenda da franquia']) assert.ok(!/🤖/.test(r(t)), 'sem robô: ' + t);
  // o selo «IA» só vai nas linhas cujo resumo veio da IA
  assert.deepEqual(['Sofia voltou a atender', 'Sofia respondeu', 'Mensagem automática', '⏸ Sofia pausada nesta conversa', '🔒 Nota interna', '📅 Consulta: Atendido', '', undefined].map((x) => L.ehIA(x)), [true, true, true, false, false, false, false, false]);
  assert.equal(r('qualquer coisa'), '🔒 Nota interna');
  assert.equal(r(undefined), '🔒 Nota interna');
  assert.equal(r('consulta-vespera sem a frase'), '🔒 Nota interna', 'a véspera só vale com «NÃO enviei»');
});

test('APARÊNCIA CSS (topo da conversa limpo): a faixa roxa some; a faixa «Pausar a Sofia» só some com a marca do JS; «Sofia atendendo» em cinza + botão redondo de 24 px na linha do nome, e uma bolinha no rosto', () => {
  assert.ok(regras.some((l) => seletores(l).trim() === `${P} .conversation-details-wrap > [data-dd-sofia-barra]` && corpo(l) === 'display:none!important'));
  assert.ok(regras.some((l) => seletores(l).trim() === `${P} .conversation-details-wrap > [data-dd-pausar][data-wap-escondida]` && corpo(l) === 'display:none!important'), 'só com a marca: sem ela a faixa aparece como sempre');
  assert.ok(!regras.some((l) => /^\S+ \.conversation-details-wrap > \[data-dd-pausar\]\{[^}]*display:none/.test(l)), 'nunca esconde a faixa sem a marca');
  assert.ok(regras.some((l) => seletores(l).includes('button.truncate:first-of-type') && corpo(l) === 'display:none!important'), 'o «#2730 •» da linha de baixo');
  // chip 📅 depois do «#id» escondido: encolhe com reticências; o separador dele só some quando não há nada visível antes (a prova de comportamento é o teste de Chrome no fim do arquivo)
  const LINHA = `${P} [data-wap-cab] > div:first-child > div.flex-col > div:nth-child(2)`;
  const PRE = `${LINHA} > button.truncate:first-of-type ~ [data-dd-wa-consulta]`;
  assert.ok(!regras.some((l) => /button\.truncate:first-of-type \+ \[data-dd-wa-consulta\]/.test(l)), 'nunca «+»: com 2 ou mais caixas (ou adiado) o chip não é o irmão logo depois do «#id»');
  assert.ok(regras.some((l) => seletores(l) === `${LINHA} > div:has(> span > [class*="i-woot"]) + span:not([class],[data-wap-sofia],[data-dd-wa-consulta])` && corpo(l) === 'display:none!important'), 'o «•» solto depois do nome da caixa some, sem nunca esconder a Sofia, o chip nem o texto do adiamento (que tem classe)');
  assert.ok(regras.some((l) => seletores(l) === PRE && corpo(l).includes('min-width:0') && corpo(l).includes('text-overflow:ellipsis') && corpo(l).includes('flex:0 1 auto')), 'o chip encolhe com reticências');
  const some = regras.filter((l) => seletores(l).endsWith('[data-dd-wa-consulta]::before') && corpo(l) === 'display:none!important');
  assert.equal(some.length, 1, 'uma regra só esconde o separador do chip');
  assert.ok(seletores(some[0]!).includes(':not(:has(> [data-wap-sofia]))') && seletores(some[0]!).includes(':not(:has(> span + span:not([data-dd-wa-consulta])))'), 'só sem a pílula da Sofia e sem o texto do adiamento antes do chip: com um deles o separador fica');
  // a bolinha «•» some, mas o chip 📅 da consulta (data-dd-wa-consulta), que vem logo depois do «#id», fica
  const bolinha = regras.filter((l) => seletores(l).includes('button.truncate + span'));
  assert.ok(bolinha.length > 0 && bolinha.every((l) => seletores(l).includes('button.truncate + span:not([data-dd-wa-consulta])')), 'a regra do «#id •» não esconde o chip da consulta: ' + bolinha.map(seletores).join(' | '));
  // topo da conversa (versão «Botão claro» escolhida pelo João): robô roxo + «Sofia atendendo» + botão de 24 px escrito «Pausar»; sem pílula, sem ponto que pulsa, sem botão redondo
  const base = doSeletor('[data-wap-sofia]{')[0]!; assert.ok(corpo(base).includes('gap:8px') && !/background|border-radius|height/.test(corpo(base)), 'sem pílula: nada de fundo, raio nem altura');
  const robo = doSeletor('[data-wap-sofia]::before{')[0]!; assert.ok(corpo(robo).includes('width:16px') && corpo(robo).includes('background:url("data:image/svg+xml,') && !/animation/.test(corpo(robo)), 'robô de 16 px, sem pulso');
  assert.ok(!CSS_APARENCIA_WA.includes('ddApVivo'), 'o ponto que pulsa saiu');
  const st = doSeletor('[data-wap-sofia] .st{')[0]!;
  for (const v of ['color:#6d28d9!important', 'font:600 13px/20px', 'background:none!important', 'padding:0!important']) assert.ok(corpo(st).includes(v), v);
  const ic = doSeletor('[data-wap-sofia] .ic{')[0]!;
  for (const v of ['display:inline-flex!important', 'height:24px!important', 'border-radius:8px!important', 'border:1px solid #d9c7fb!important', 'background:#fff!important', 'cursor:pointer!important']) assert.ok(corpo(ic).includes(v), v);
  assert.ok(decodeURIComponent(/data:image\/svg\+xml,([^"]+)/.exec(corpo(doSeletor('[data-wap-sofia] .ic::before{')[0]!))![1]!).includes('#6d28d9'), 'pausa roxa de 10 px dentro do botão');
  assert.ok(corpo(doSeletor('[data-wap-sofia] .ic::after{')[0]!).includes('content:"Pausar"'));
  assert.ok(corpo(doSeletor('[data-wap-sofia] .ic:hover{')[0]!).includes('background:#f3edff!important'));
  assert.equal(corpo(doSeletor('[data-wap-sofia][data-fixo] .ic{')[0]!), 'display:none!important', 'sem botão original (a Sofia não atende este paciente): só o texto, sem o botão');
  // calada/pausada: robô âmbar, texto âmbar, botão verde «Voltar a Sofia» com play
  assert.ok(corpo(doSeletor('[data-wap-sofia]:is([data-m=calada],[data-m=pausada])::before{')[0]!).includes('hue-rotate(150deg)'));
  assert.ok(corpo(doSeletor('[data-wap-sofia]:is([data-m=calada],[data-m=pausada]) .st{')[0]!).includes('color:#b45309!important'));
  const calada = doSeletor('[data-wap-sofia]:is([data-m=calada],[data-m=pausada]) .ic{')[0]!;
  assert.ok(corpo(calada).includes('border-color:#bbe5c8!important') && corpo(calada).includes('color:#15803d'));
  assert.ok(corpo(doSeletor('[data-wap-sofia]:is([data-m=calada],[data-m=pausada]) .ic::after{')[0]!).includes('content:"Voltar a Sofia"'));
  assert.ok(decodeURIComponent(/data:image\/svg\+xml,([^"]+)/.exec(corpo(doSeletor('[data-wap-sofia]:is([data-m=calada],[data-m=pausada]) .ic::before{')[0]!))![1]!).includes('#15803d'), 'play verde');
  assert.ok(doSeletor('[data-wap-sofia] .ic:focus-visible')[0]!.includes('outline:2px solid'), 'foco visível');
  // o selinho no rosto: 16 px, anel branco de 2 px; roxo com o robô branco (atendendo), âmbar com pause branco (pausada)
  const selo = regras.find((l) => seletores(l).includes('[data-wap-cab][data-wap-sm] [class*="group/avatar"]::after'))!;
  for (const v of ['width:16px', 'height:16px', 'background:#7c3aed url("data:image/svg+xml,', 'box-shadow:0 0 0 2px #fff']) assert.ok(corpo(selo).includes(v), v);
  const seloPausa = regras.find((l) => seletores(l).includes('[data-wap-sm=calada],[data-wap-sm=pausada]) [class*="group/avatar"]::after'))!;
  assert.ok(corpo(seloPausa).includes('background:#f59e0b url("data:image/svg+xml,'));
  assert.ok(!CSS_APARENCIA_WA.includes('data-wap-v'), 'a escolha temporária de versões não vai para o produto');
  // armadilha 6 segue: os botões da faixa original não são restilizados
  assert.ok(!regras.some((l) => /\[data-dd-pausar\][^{]*(button|\.dd-bts)/.test(seletores(l))));
});

test('APARÊNCIA CSS (não saiu): «Não enviada» em vermelho no lugar do reloginho, só quando o JS marcou data-dd-nao-saiu', () => {
  const esconde = regras.find((l) => seletores(l).includes('[class*=i-lucide-clock]'))!;
  assert.ok(esconde && corpo(esconde) === 'display:none!important' && seletores(esconde).includes('[data-dd-nao-saiu][data-dd-nao-saiu]'));
  const texto = regras.find((l) => seletores(l).includes('div.text-xs::after'))!;
  assert.ok(texto && corpo(texto).includes('content:"Não enviada"') && corpo(texto).includes('color:#d92d20') && seletores(texto).includes('[data-dd-nao-saiu]'));
  assert.ok(!regras.some((l) => /i-lucide-clock/.test(seletores(l)) && !seletores(l).includes('data-dd-nao-saiu')), 'o reloginho só some quando a mensagem não saiu');
});

test('APARÊNCIA CSS (bolha): a bolha é flex em linha — o texto ocupa o que sobra, a hora e o 👍👎 descem para o canto (sem isso o texto fica com ~90 px e quebra palavra por palavra); vale em qualquer largura', () => {
  const quebra = regras.find((l) => seletores(l) === `${P} :is(.left-bubble,.right-bubble)`)!;
  assert.ok(quebra, 'regra da bolha'); assert.equal(corpo(quebra), 'flex-wrap:wrap!important;align-items:flex-end!important;column-gap:6px!important;row-gap:2px!important');
  assert.equal(corpo(regras.find((l) => seletores(l) === `${P} :is(.left-bubble,.right-bubble) > div.flex-col`)!), 'flex:1 1 auto!important;min-width:0!important;max-width:100%!important');
  assert.equal(corpo(regras.find((l) => seletores(l) === `${P} :is(.left-bubble,.right-bubble) > div.text-xs`)!), 'margin-left:auto!important;flex:none!important');
  assert.equal(corpo(regras.find((l) => seletores(l) === `${P} :is(.left-bubble,.right-bubble) > [data-dd-aval]`)!), 'flex:none!important');
  // continua valendo a armadilha 2: a grade do balão NÃO vira display:block
  assert.ok(!regras.some((l) => /message-bubble-container/.test(seletores(l)) && /display:block/.test(corpo(l))));
  // a foto não passa da largura da tela (330 px é o teto do computador)
  assert.ok(regras.some((l) => seletores(l) === `${P} .left-bubble img,${P} .right-bubble img` && corpo(l) === 'max-width:min(330px,60vw)!important'));
});

test('APARÊNCIA CSS (celular, 10 de 10): lista com foto redonda e respiro até o nome, nome colado na mensagem, sem «Capitalizar» o nome; barra de baixo com 5 a 7 atalhos que cabem em 360 px e têm ≥ 44 px de toque', () => {
  const blocos = CSS_APARENCIA_WA.split('@media (max-width:767px){').slice(1).map((b) => b.slice(0, b.indexOf('\n}\n')));
  const m = blocos.find((b) => b.includes('lista do celular (21/12, 10 de 10)'));
  assert.ok(m, 'o bloco da lista do celular existe, dentro de max-width:767px');
  assert.ok(m!.includes(`${P} .conversations-list .relative.flex.items-start > div.py-3{padding-left:14px!important}`), 'respiro entre a foto e o nome');
  assert.ok(m!.includes(`${P} .conversations-list .relative.flex.items-start > div.py-3 > h4{flex:none!important}`), 'o h4 deixa de crescer (abria 17 px de vão)');
  assert.ok(m!.includes('[class*="group/avatar"] > span{border-radius:50%!important}'), 'foto redonda');
  assert.ok(CSS_APARENCIA_WA.includes('> div.py-3 > h4{order:1;text-transform:none!important;'), '«(teste)» fica como foi escrito (o Chatwoot capitaliza no celular)');
  assert.ok(CSS_APARENCIA_WA.includes(`${P} [data-wap-nav] a{min-width:0;min-height:56px}`), 'cada atalho tem 56 px de altura de toque');
  assert.ok(CSS_APARENCIA_WA.includes(`${P} [data-wap-nav]:has(a:nth-child(6)) b{font-size:11px}`) && CSS_APARENCIA_WA.includes('overflow:hidden;text-overflow:ellipsis;white-space:nowrap'), '6 ou 7 atalhos: o rótulo encolhe e nunca estoura');
  // a barra tem os atalhos da recepção: Resgate e Contatos, antes da Sofia, só se o item existe no menu da pessoa
  const js = modoWhatsappJs({ CHATWOOT_MODO_WHATSAPP_CONTAS: '1' } as NodeJS.ProcessEnv, 'https://agente.exemplo');
  assert.ok(js.includes("extrasNav.push('rs')") && js.includes("extrasNav.push('ct')") && js.includes('a[href="#resgate"]'), 'rs e ct entram só com o item no menu');
  assert.ok(js.indexOf("ordemNav.indexOf('ia')") > 0 && js.includes('marcarNav(ordemNav, g);'), 'entram antes da Sofia e só na barra de baixo (o trilho do computador segue com os canais)');
  assert.ok(js.includes("if (c === 'rs')") && js.includes("if (c === 'ct')"), 'os dois sabem para onde ir');
  assert.ok(!/contacts\?page=1'\)/.test(js), 'o endereço dos contatos vem do item do menu, não de uma rota escrita à mão');
  // «Resgate» só para quem pode abrir (22/12): pergunta ao servidor UMA vez por conta, guarda a resposta, esconde no 403 (barra de baixo e ☰/trilho) e só mostra o atalho com resposta positiva
  assert.ok(js.includes("fetch(AGENTE + '/api/public/funil/resgate/acesso?conta=' + conta"), 'uma pergunta barata ao servidor, só GET');
  assert.ok(js.includes('if (r.ok) rsAcesso = true; else if (r.status === 429 || r.status >= 500) rsTentaEm = Date.now() + 60000; else rsAcesso = false;'), '200 libera; 401/403/404/409 escondem de vez (não mudam sozinhos); só rede, 429 e 5xx tentam de novo em 60 s');
  assert.ok(js.includes("if (rsAcesso !== null || rsVoo || !s || conta === null") && js.includes('if (conta !== rsConta) { rsConta = conta; rsAcesso = null;'), 'a resposta é guardada (não pergunta a cada passada) e é por conta');
  assert.ok(js.includes("rsAcesso === true && as.querySelector('a[href=\"#resgate\"]')) extrasNav.push('rs')"), 'sem resposta positiva o atalho da barra de baixo não aparece');
  assert.ok(js.includes('[data-dd-rs-sem]{display:none!important}') && js.includes("li.setAttribute('data-dd-rs-sem', '')") && js.includes("rss[rz].removeAttribute('data-dd-rs-sem')"), 'o item do ☰/trilho some no 403 e volta ao sair do modo');
});

test('APARÊNCIA CSS (celular, até 767 px): topo numa linha, abas/etapa/registros/flutuantes escondidos (a aba só aparece fora de «Mensagens»), rodapé de app, a aba é «Nota interna» (JS), lista como o app, barra de baixo', () => {
  const ini = CSS_APARENCIA_WA.indexOf('/* topo do app: ← foto nome/status … ✓ ⋮ */'); assert.ok(ini > 0);
  const media = CSS_APARENCIA_WA.slice(CSS_APARENCIA_WA.lastIndexOf('@media (max-width:767px){', ini), CSS_APARENCIA_WA.indexOf('\n}\n', ini) + 3);
  assert.ok(media.startsWith('@media (max-width:767px){'));
  const r = (sel: string) => media.split('\n').find((l) => seletores(l) === sel);
  // topo: uma linha, ✓ só ícone, «Anterior» sai
  assert.ok(r(`${P} [data-wap-cab]`)!.includes('flex-direction:row!important;flex-wrap:nowrap!important'));
  assert.ok(r(`${P} [data-wap-cab] > div:first-child > button:first-child`)!.includes('font-size:0!important'), 'o texto «Anterior» sai');
  assert.ok(r(`${P} [data-wap-cab] .resolve-actions button`)!.includes('font-size:0!important'), 'o ✓ de resolver vira só ícone');
  assert.ok(r(`${P} [data-wap-cab] .resolve-actions button:not(:first-of-type)`)!.includes('display:none!important'));
  // abas escondidas; aparecem só quando a aba ativa não é Mensagens; etapa, registros e botão flutuante escondidos
  assert.equal(corpo(r(`${P} .conversation-details-wrap > div.border-b.h-10`)!), 'display:none!important');
  assert.equal(seletores(media.split('\n').find((l) => l.includes(':not(:has(li:first-child a.text-n-blue-11))'))!), `${P} .conversation-details-wrap > div.border-b.h-10:not(:has(li:first-child a.text-n-blue-11))`);
  assert.ok(r(`${P} [data-dd-wa-etapa],${P} [data-dd-wa-reg-btn],${P} div.absolute.top-36:has(> button[class*="!rounded-full"])`)!.includes('display:none!important'));
  // a lista como o app
  assert.ok(r(`${P} .conversations-list-wrap h1`)!.includes('color:#1daa61!important;font-size:24px!important'));
  assert.ok(r(`${P} .conversation div:has(> div > div.label)`)!.includes('display:none!important'), 'etiquetas em cima do nome escondidas');
  assert.ok(r(`${P} .conversations-list`)!.includes('padding-bottom:84px!important'));
  // o rodapé: Responder | Nota interna (o nome vem do JS dos restos; o CSS não esconde mais o texto do botão nem desenha um «Nota» por cima)
  assert.equal(r(`${P} .reply-box > div:first-child > button > div:nth-child(2)`), undefined, 'sem a regra que zerava a fonte da aba');
  assert.equal(r(`${P} .reply-box > div:first-child > button > div:nth-child(2)::after`), undefined, 'sem o «Nota» desenhado por CSS (o nome é um só nos dois tamanhos de tela)');
  // «Enviar por» não é mais um chip: a escolha simples ○/● mora no aperfeiçoar (a regra antiga do chip e do ⇄ saiu daqui)
  assert.ok(!CSS_APARENCIA_WA.includes('[data-dd-via] button') && !CSS_APARENCIA_WA.includes('⇄'), 'o chip antigo do «Enviar por» não existe mais no visual base');
  // o composer em grade: 😊 | campo | 📎 | modelo | FAB verde de 48 px; placeholders do celular
  assert.ok(media.includes('grid-template-columns:auto minmax(0,1fr) auto auto auto!important'));
  assert.ok(media.includes('width:48px!important;height:48px!important;min-width:48px!important;background:#1daa61!important'));
  assert.ok(media.includes('content:"Passou de 24 h. Toque e escolha um modelo."!important') && media.includes('content:"Mensagem"!important'));
  // a barra de baixo aparece no celular e se esconde dentro da conversa
  assert.equal(corpo(r(`${P} [data-wap-nav]`)!), 'display:flex!important'); assert.equal(corpo(r(`${P} [data-wap-nav][data-dentro]`)!), 'display:none!important');
  // os botões da tela do contato: Ligar, Tarefas (novo) e Editar; mensagem, mesclar e lixeira escondidos
  assert.ok(media.includes('[data-wap-bt=tarefas]::after{content:"Tarefas"}') && media.includes('[data-dd-wa-ligar]::after{content:"Ligar"}') && media.includes('button:has(.i-ph-pencil-simple)::after{content:"Editar"}'));
  assert.ok(media.includes('button:has(.i-ph-chat-circle-dots),') && media.includes('button:has(.i-ph-arrows-merge),') && media.includes('button:has(.i-ph-trash),') && media.includes('button:has(.i-ph-clock-counter-clockwise){display:none!important}'));
  assert.ok(media.includes('[data-wap-ct][data-on] .sw{background:#1daa61}'));
  // a tela do contato é tela cheia, com a seta ← no lugar do X (máscara embutida) e o título «Contatos» fora
  assert.ok(r(`${P} section > div.max-w-sm.fixed`)!.includes('width:100vw!important'));
  assert.ok(r(`${P} section > div.max-w-sm.fixed .h-12.border-b span.font-medium`)!.includes('display:none!important'));
  assert.ok(r(`${P} section > div.max-w-sm.fixed .h-12.border-b button[aria-label=Fechar] span`)!.includes('mask-image:url("data:image/svg+xml,'));
  assert.ok(r(`${P} section > div.max-w-sm.fixed [channel-type] > div > div:first-child span[role=img],${P} section > div.max-w-sm.fixed [channel-type] > div > div:first-child > span`)!.includes('width:120px!important;height:120px!important'), 'foto de 120 px');
  assert.ok(r(`${P} section > div.max-w-sm.fixed [channel-type] h3`)!.includes('font-size:24px!important'), 'nome em 24 px');
  assert.ok(r(`${P} section > div.max-w-sm.fixed .list-group [data-draggable] > div.text-sm`)!.includes('background:#fff!important'), 'seções brancas');
  assert.ok(r(`${P} section > div.max-w-sm.fixed .list-group > div.flex-col`)!.includes('gap:8px!important'), 'separadas por faixas cinza de 8 px');
});

test('APARÊNCIA CSS (microfone e barra de baixo no computador): enviar desabilitado vira o microfone cinza (toque grava áudio); a barra de baixo fica escondida fora do celular e só entra pelo escopo do visual', () => {
  const submit = `:is([data-dd-enviar],.reply-box .right-wrap button[type=submit])`;
  const des = regras.find((l) => seletores(l) === `${P} ${submit}:disabled` && corpo(l).includes("pointer-events"))!;
  assert.ok(corpo(des).includes('pointer-events:none!important') && corpo(des).includes('background:transparent!important'), 'o clique cai no right-wrap (o ouvinte grava áudio)');
  assert.ok(regras.some((l) => seletores(l) === `${P} ${submit}:disabled::before` && corpo(l).includes('background:#54656f!important') && corpo(l).includes('M12 14.94c2 0 3.53-1.53')), 'o desenho do microfone');
  assert.ok(regras.some((l) => seletores(l) === `${P} .reply-box .left-wrap button:has(.i-ph-microphone),${P} .reply-box .left-wrap button:has(.i-ph-signature)` && corpo(l) === 'display:none!important'), 'o microfone e a assinatura de dentro saem');
  const nav = regras.find((l) => seletores(l) === `${P} [data-wap-nav]` && corpo(l).startsWith('display:none;position:fixed'))!;
  assert.ok(nav, 'base: escondida fora do celular'); assert.ok(corpo(nav).includes('height:78px') && corpo(nav).includes('z-index:60'));
  assert.ok(regras.some((l) => seletores(l) === `${P} [data-wap-nav] a[data-on] .t` && corpo(l) === 'background:#d9fdd3;color:#111b21'), 'ativo: pílula verde #d9fdd3');
  assert.ok(regras.some((l) => seletores(l) === `${P} [data-wap-nav] .t[data-n]::after` && corpo(l).includes('background:#25d366')), 'a bolinha de não lidas');
  assert.ok(!CSS_APARENCIA_WA.includes('dd-wap-selo') && !CSS_APARENCIA_WA.includes('data-wap-v'), 'o selo e o seletor de versões da prévia não vão');
});

test('APARÊNCIA lógica (celular): o telefone no jeito do Android e o reconhecimento do iPhone/iPad', () => {
  assert.equal(L.fonePt('+551155550100'), '+55 11 5555-0100');
  assert.equal(L.fonePt(' +5511955550100 '), '+55 11 95555-0100');
  assert.equal(L.fonePt('(11) 5555-0100'), '(11) 5555-0100', 'outra forma fica como veio');
  assert.equal(L.fonePt(null), '');
  assert.equal(L.ehIos('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', 'iPhone', 5), true);
  assert.equal(L.ehIos('Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X)', 'iPad', 5), true);
  assert.equal(L.ehIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5), true, 'o iPad novo se diz Macintosh, mas tem toque');
  assert.equal(L.ehIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0), false, 'o Mac de verdade não');
  assert.equal(L.ehIos('Mozilla/5.0 (Linux; Android 14; Poco C85) Chrome/131', 'Linux armv8l', 5), false);
  assert.equal(L.ehIos(undefined, undefined, undefined), false);
});

test('APARÊNCIA caixa de escrever (celular): o clipe fecha o canto direito da pílula, e o botão de modelo, quando vem depois dele, é quem fecha', () => {
  const css = CSS_APARENCIA_WA, ini = css.indexOf('(1) no celular o último bloco'), fim = css.indexOf('(2) abas');
  assert.ok(ini > 0 && fim > ini);
  const bloco = css.slice(ini, fim);
  assert.ok(bloco.includes('@media (max-width:767px){'), 'só no celular (no computador o campo é quem fecha o canto)');
  const regrasBloco = bloco.split('\n').filter((l) => l.startsWith(P));
  const clipe = regrasBloco.find((l) => l.includes('.file-uploads{'))!, comModelo = regrasBloco.find((l) => l.includes('~ [data-dd-wa-modelo-nativo]'))!;
  assert.ok(clipe.includes('border-radius:0 24px 24px 0!important'), 'canto direito redondo no clipe');
  assert.ok(clipe.includes(':not(:has(.reply-box__top .cursor-not-allowed))'), 'fora da janela de 24 h (lá o clipe nem aparece)');
  assert.ok(comModelo.includes('border-radius:0!important') && comModelo.includes('padding-right:0!important'), 'com o botão de modelo depois dele, o clipe fica reto');
  // mais específica que a regra antiga que deixava o clipe com raio 0 (.left-wrap > * = fundo branco e raio 0)
  assert.ok(css.indexOf(clipe) > css.indexOf('.left-wrap > *{grid-row:2!important;background:#fff!important;border-radius:0!important'), 'vem depois da regra de raio 0');
});

test('APARÊNCIA caixa de escrever: a aba ativa «Responder | Nota» leva o fundo branco no próprio texto (largura sempre a do texto), e o marcador medido pelo Chatwoot some', () => {
  const l = regras.filter((x) => x.includes('> button:has(> div.absolute[style*="--translate-x'));
  assert.equal(l.length, 1);
  const c = corpo(l[0]!); assert.ok(c.includes('background:var(--wa-in)'), 'fundo da aba ativa');
  const sel = seletores(l[0]!); assert.ok(sel.includes('> div:first-child') && sel.includes('> div:nth-child(2)'), 'primeira aba quando o deslocamento é 0; segunda quando não é');
  assert.ok(sel.includes('[style*="--translate-x: 0px"]') && sel.includes(':not([style*="--translate-x: 0px"])'));
  assert.ok(regras.some((x) => seletores(x).includes('> button > div.absolute') && corpo(x).includes('display:none!important')), 'o marcador some');
});

// chip 📅 da consulta na linha de baixo do cabeçalho, num Chrome de verdade: o CSS real (modo + esta aparência + PC) sobre a árvore do Chatwoot 4.19.1 (ConversationHeader.vue / InboxName.vue; HTML do sênior, medir.mts).
// Regra: o separador do chip só some quando NÃO há nada visível antes dele além do «#id»; com a pílula da Sofia ou o texto do adiamento ele fica.
// Sem Chrome na máquina o teste é pulado; o texto das regras segue conferido no teste de CSS acima.
// só vale um Chrome que responde a --version (o /usr/bin/chromium de uma máquina com snap é um atalho que não abre página: então o teste é pulado, não falha)
const CHROME = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((c) => existsSync(c) && spawnSync(c, ['--version'], { timeout: 15000 }).status === 0 && !/snap/i.test(spawnSync(c, ['--version'], { encoding: 'utf8', timeout: 15000 }).stdout ?? ''));
test('APARÊNCIA DOM (chip 📅): 8 arranjos da linha (caixa única, 2+ caixas, adiado, 2+ + adiado, cada um sem e com a Sofia): separador só quando há algo visível antes; reticências sempre', { skip: CHROME ? false : 'sem Chrome nesta máquina' }, () => {
  const btn = '<button type="button" class="truncate shrink-0">#938</button>', bol = '<span>•</span>';
  const caixa = '<div title="WhatsApp 5555" class="flex items-center gap-0.5 min-w-0"><span class="inline-flex size-4"><span class="i-woot-whatsapp size-full"></span></span><span class="truncate">WhatsApp 5555</span></div>';
  const adi = '<span class="min-w-0 truncate font-medium shrink-0">Adiado até amanhã</span>';
  const chip = '<span data-dd-wa-consulta="1" title="Consulta: qua 18/11 às 8h30">📅 qua 18/11 às 8h30 com um texto comprido para faltar espaço</span>';
  const sofia = '<span data-wap-sofia="1" data-m="ativa"><span class="st">Sofia atendendo</span><button type="button" class="ic"></button></span>';
  // caixa única real = «#id» + chip (o «•» só existe com 2+ caixas ou adiado)
  const base: Record<string, string> = { 'A caixa única': btn + chip, 'B 2+ caixas': btn + bol + caixa + chip, 'C adiado': btn + bol + adi + chip, 'D 2+ caixas + adiado': btn + bol + caixa + bol + adi + chip };
  const casos: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) { casos[k] = v; casos[k + ' + Sofia'] = sofia + v; }
  // Sofia FIXA («não atende este paciente», só o texto) + chip numa linha estreita de 200 px: o chip cede espaço 20 vezes mais rápido que o texto da Sofia (regra do #648); na main o texto fica com ~172 px
  const fixa = '<span data-wap-sofia="1" data-m="calada" data-fixo=""><span class="st">Sofia não atende este paciente</span><button type="button" class="ic"></button></span>';
  casos['E Sofia fixa @200px'] = fixa + btn + chip;
  const larg = (k: string) => (k.endsWith('@200px') ? 200 : 300);
  const linhas = Object.entries(casos).map(([k, v]) => `<div data-caso="${k}" data-wap-cab style="width:340px"><div><div class="flex-col"><div>Ana</div><div class="flex items-center gap-1 conversation--header--actions" style="display:flex;gap:4px;width:${larg(k)}px;overflow:hidden">${v}</div></div></div></div>`).join('');
  const pagina = `<!doctype html><html data-dd-wap data-dd-wa><head><meta charset="utf-8"><style>${CSS_MODO_WHATSAPP}\n${CSS_APARENCIA_WA}\n${CSS_PC}</style></head><body>${linhas}<pre id="o"></pre><script>
    var out = {}; document.querySelectorAll('[data-caso]').forEach(function(c){
      var chip = c.querySelector('[data-dd-wa-consulta]'), cs = getComputedStyle(chip), antes = getComputedStyle(chip, '::before'), linha = chip.parentNode, lr = linha.getBoundingClientRect(), cr = chip.getBoundingClientRect();
      var visiveis = [].filter.call(linha.children, function(e){ return e !== chip && getComputedStyle(e).display !== 'none'; }).map(function(e){ return e.textContent.trim(); });
      var st = c.querySelector('.st'); out[c.getAttribute('data-caso')] = { sofiaW: st ? Math.round(st.getBoundingClientRect().width) : 0, sep: antes.display === 'none' ? '' : antes.content.replace(/"/g, ''), reticencias: cs.textOverflow, cabe: cr.right <= lr.right + 0.5, visiveis: visiveis };
    });
    document.getElementById('o').textContent = JSON.stringify(out);
  </script></body></html>`;
  const dir = mkdtempSync(join(tmpdir(), 'chip-'));
  try {
    const arq = join(dir, 'p.html'); writeFileSync(arq, pagina);
    const r = spawnSync(CHROME!, ['--headless=new', '--no-sandbox', '--disable-gpu', `--user-data-dir=${join(dir, 'perfil')}`, '--dump-dom', 'file://' + arq], { encoding: 'utf8', timeout: 60000 });
    const m = /<pre id="o">([^<]*)<\/pre>/.exec(r.stdout ?? '');
    assert.ok(m, 'o Chrome não devolveu a página: ' + String(r.stderr).slice(0, 300));
    const res = JSON.parse(m![1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&')) as Record<string, { sofiaW: number; sep: string; reticencias: string; cabe: boolean; visiveis: string[] }>;
    const quero: Record<string, [string, string[]]> = {
      'A caixa única': ['', []], 'B 2+ caixas': ['', []],
      'C adiado': ['•', ['Adiado até amanhã']], 'D 2+ caixas + adiado': ['•', ['Adiado até amanhã']],
      'A caixa única + Sofia': ['·', ['Sofia atendendo']], 'B 2+ caixas + Sofia': ['·', ['Sofia atendendo']],
      'C adiado + Sofia': ['·', ['Sofia atendendo', 'Adiado até amanhã']], 'D 2+ caixas + adiado + Sofia': ['·', ['Sofia atendendo', 'Adiado até amanhã']],
    };
    // linha estreita com a Sofia fixa: o texto da Sofia não encolhe antes do chip (na main: 172 de 179 px; com o chip mais forte que a regra do #648: ~107 px; com a pílula de 22 px — ponto de 7 px, 6 px de vão e 10 px de folga — sobram ~164 px)
    assert.ok(res['E Sofia fixa @200px']!.sofiaW >= 160, 'Sofia fixa: o texto da Sofia fica com ' + res['E Sofia fixa @200px']!.sofiaW + ' px (mínimo 160)');
    assert.equal(res['E Sofia fixa @200px']!.reticencias, 'ellipsis');
    for (const [k, [sep, vis]] of Object.entries(quero)) {
      assert.equal(res[k]!.sep, sep, k + ': separador na frente do chip');
      assert.deepEqual(res[k]!.visiveis, vis, k + ': o que fica visível antes do chip (o «•» órfão e o nome da caixa não)');
      assert.equal(res[k]!.reticencias, 'ellipsis', k + ': o chip encolhe com reticências');
      assert.equal(res[k]!.cabe, true, k + ': o chip não passa da borda da linha');
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('APARÊNCIA CSS (trilho, 11/12): Contatos/Relatórios do Chatwoot no trilho fechado têm o desenho dos canais (pílula 52×32, ícone 22 px, nome embaixo) sem reexibir item escondido nem mexer nos canais', () => {
  const A = `${P}:not([data-dd-wa-menu]) aside[data-wap-fechado] nav>ul>li:not([data-wap-canais])>a[data-dd-wa-nome]`;
  const deles = regras.filter((l) => separar(seletores(l)).some((s) => s.trim().startsWith(A)));
  assert.ok(deles.length >= 8, 'as regras dos itens nativos existem');
  // só no trilho FECHADO e nunca nos canais (que já têm o nome deles num <b>: o ::after duplicaria)
  for (const l of deles) for (const s of separar(seletores(l))) {
    assert.ok(s.includes('aside[data-wap-fechado]'), `só no trilho fechado: ${s}`);
    assert.ok(s.includes('li:not([data-wap-canais])>a'), `fora dos canais: ${s}`);
  }
  // o nome embaixo vem do data-dd-wa-nome que o modo WhatsApp grava
  assert.ok(deles.some((l) => seletores(l).endsWith('::after') && /content:attr\(data-dd-wa-nome\)/.test(corpo(l))), 'o nome embaixo do ícone');
  // a pílula e o ícone com as medidas dos canais
  const pilula = deles.find((l) => seletores(l).trim() === `${A}>div:first-child`);
  assert.ok(pilula && /width:52px/.test(corpo(pilula)) && /height:32px/.test(corpo(pilula)) && /border-radius:16px/.test(corpo(pilula)));
  assert.ok(deles.some((l) => /width:22px!important;height:22px!important/.test(corpo(l))), 'ícone de 22 px como os canais');
  // armadilha: um display no <a> reexibe o que outras regras escondem (painel, #agente) — o espaço entre os ícones dobrou na prévia
  const doLink = deles.filter((l) => seletores(l).trim() === A);
  assert.equal(doLink.length, 1);
  assert.doesNotMatch(corpo(doLink[0]!), /(^|;)display:/, 'o <a> não ganha display');
  // a regra de escondê-los continua
  assert.ok(CSS_APARENCIA_WA.includes(`${P} aside[data-wap-fechado]:has([data-wap-canais]) a[href$="/dashboard"]{display:none!important}`));

  // TODA regra que desenha o item pelo nome gravado (claro e escuro) vale só no trilho FECHADO e com o ☰ fechado: o data-wap-fechado
  // é recalculado a cada 1 s e, sem o :not([data-dd-wa-menu]), o menu aberto pegaria o desenho do trilho (sênior 11/12)
  const todas = [...regras, ...CSS_TEMA.split('\n').filter((l) => l.includes('{') && !l.startsWith('/*'))].flatMap((l) => separar(seletores(l))).filter((s) => s.includes('a[data-dd-wa-nome]'));
  assert.ok(todas.length >= 15, 'as regras do claro e do escuro');
  for (const s of todas) {
    assert.ok(s.includes('aside[data-wap-fechado]'), `só no trilho fechado: ${s}`);
    assert.ok(s.includes(':not([data-dd-wa-menu]) aside'), `só com o ☰ fechado: ${s}`);
  }
  // «Conversas» com o contador vermelho: o ::after é do nome (sem a bolinha 12×12) e a bolinha vai para o ::before
  const conta = `${P}:not([data-dd-wa-menu]) aside[data-wap-fechado] nav>ul>li:has(a[data-dd-conta])>a[data-dd-wa-nome]`;
  const zera = regras.find((l) => seletores(l).trim() === `${conta}::after`);
  assert.ok(zera && /position:static!important/.test(corpo(zera)) && /background:none!important/.test(corpo(zera)) && /width:auto!important/.test(corpo(zera)), 'o ::after do nome não herda a bolinha');
  const bolinha = regras.find((l) => seletores(l).trim() === `${conta}::before`);
  assert.ok(bolinha && /content:""/.test(corpo(bolinha)) && /background:#DC2626/.test(corpo(bolinha)), 'a bolinha vermelha no ::before');
});

test('PÍLULA DA CONSULTA PERDIDA: a cor vence a regra que pinta todo filho da linha do cabeçalho de cinza com !important (seletor mais específico, e a cor é a aprovada)', () => {
  const geral = regras.find((l) => separar(seletores(l)).some((s) => s.trim() === `${P} [data-wap-cab] .conversation--header--actions *`))!;
  assert.ok(geral && corpo(geral).includes('color:var(--wa-sub)!important'), 'a regra geral existe e usa !important');
  const da = (tom: string) => regras.find((l) => seletores(l).trim() === `${P} [data-wap-cab] .conversation--header--actions [data-dd-wa-sit-pilula][data-tom="${tom}"]`)!;
  assert.equal(corpo(da('vermelho')), 'color:#b42318!important'); assert.equal(corpo(da('ambar')), 'color:#9a5b00!important');
  // especificidade (ids, classes+atributos+pseudo, tipos): o seletor da pílula tem MAIS classes/atributos que o do «*», com o mesmo !important
  const peso = (sel: string) => ({ attrs: (sel.match(/\[[^\]]+\]|\.[\w-]+/g) ?? []).length, tipos: (sel.replace(/\[[^\]]+\]|\.[\w-]+/g, ' ').match(/(^|[\s>+~])[a-z][\w-]*/gi) ?? []).length });
  const g = peso(`${P} [data-wap-cab] .conversation--header--actions *`), v = peso(seletores(da('vermelho')).trim());
  assert.ok(v.attrs > g.attrs, `a pílula (${v.attrs} atributos/classes) pesa mais que a regra geral (${g.attrs})`);
});

test('QUEM MANDOU a última (João, 15/12; revisão do sênior no #802): a MESMA regra do rótulo do balão — Sofia (robô ou conector com a marca), Robô (régua, espera da demora, conector do kit), 1º nome da equipe, Celular; CSAT, nota e autor desconhecido = nada', () => {
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const tipo = new Function('return ' + tipoDaMensagemJs({} as NodeJS.ProcessEnv))() as (m: unknown) => unknown;
  const q = (m: unknown) => L.quemMandou(m, tipo);
  assert.deepEqual(q({ message_type: 0, sender: { type: 'contact', name: 'Fulano' } }), { lado: 'paciente', nome: '' });
  assert.deepEqual(q({ message_type: 1, sender: { type: 'agent_bot', name: 'Sofia' } }), { lado: 'ia', nome: 'Sofia', st: '' });
  assert.deepEqual(q({ message_type: 1, sender: { type: 'user', id: 2, name: '🤖 Robô automático' }, content_attributes: { dd_sofia: true } }), { lado: 'ia', nome: 'Sofia', st: '' }, 'a Sofia publicada pelo conector (com a marca) é a Sofia, não o robô');
  assert.deepEqual(q({ message_type: 1, sender: { type: 'agent_bot', name: 'Sofia' }, content_attributes: { demora_espera: true } }), { lado: 'nos', nome: 'Robô', st: '' }, 'a espera fixa da demora é mensagem automática, mesmo saindo pelo robô');
  assert.deepEqual(q({ message_type: 1, sender: { type: 'user', id: 987, name: 'Conector Unidade Teste' } }), { lado: 'nos', nome: 'Robô', st: '' }, 'o conector do kit de nova clínica, sem marca, é o robô');
  assert.deepEqual(q({ message_type: 1, sender: { type: 'user', id: 2, name: '🤖 Robô automático' }, additional_attributes: { template_params: { name: 'lembrete' } } }), { lado: 'nos', nome: 'Robô', st: '' }, 'modelo da régua');
  assert.deepEqual(q({ message_type: 1, sender: { type: 'user', name: 'Maria Teste da Silva', available_name: 'Maria Teste' } }), { lado: 'nos', nome: 'Maria', st: '' });
  assert.deepEqual(q({ message_type: 1, sender: { type: 'user', name: 'Dra. Fulana Teste' } }), { lado: 'nos', nome: 'Dra. Fulana', st: '' }, 'o título fica com o nome');
  assert.deepEqual(q({ message_type: 1, sender: { type: 'user', name: 'Ana Celular Teste' } }), { lado: 'nos', nome: 'Ana', st: '' }, '«celular» no meio do nome não vira «Celular»');
  assert.deepEqual(q({ message_type: 1, sender: { type: 'user', name: '📱 Celular da unidade' } }), { lado: 'nos', nome: 'Celular', st: '' });
  assert.deepEqual(q({ message_type: 1, content_attributes: { external_echo: true } }), { lado: 'nos', nome: 'Celular', st: '' }, 'eco do WhatsApp do aparelho, sem remetente');
  assert.deepEqual(q({ message_type: 3, sender: { type: 'user', name: 'Bia' } }), { lado: 'nos', nome: 'Bia', st: '' }, 'modelo mandado por uma pessoa é da pessoa');
  assert.equal(q({ message_type: 3, content: 'Avalie o atendimento' }), null, 'CSAT (sem remetente, sem marca): sem prefixo');
  assert.equal(q({ message_type: 1 }), null, 'autor desconhecido não se inventa');
  assert.deepEqual(q({ message_type: 1, status: 'failed', sender: { type: 'agent_bot', name: 'Sofia' } }), { lado: 'ia', nome: 'Sofia', st: 'falhou' }, 'a que falhou não leva ✓✓');
  assert.deepEqual(q({ message_type: 1, status: 'progress', sender: { type: 'user', name: 'Bia' } }), { lado: 'nos', nome: 'Bia', st: 'enviando' });
  assert.equal(q({ message_type: 1, private: true, sender: { type: 'user', name: 'Bia' } }), null, 'nota interna tem o resumo próprio');
  assert.equal(q({ message_type: 2 }), null);
  assert.equal(q(null), null);
  assert.equal(L.quemMandou({ message_type: 1, sender: { type: 'agent_bot', name: 'Sofia' } }), null, 'sem a regra do rótulo, não chuta');
  const u = L.ultimaMsg;
  const pub = { id: 1, message_type: 0, created_at: 100 }, ativ = { id: 2, message_type: 2, created_at: 200 };
  assert.equal(u({ messages: [pub, ativ] }), pub, 'mensagem de sistema não conta');
  assert.deepEqual(u({ messages: [ativ], last_non_activity_message: { id: 9, message_type: 1, created_at: 50 } }), { id: 9, message_type: 1, created_at: 50 }, 'sem nenhuma carregada, vale a da lista');
  const nova = { id: 9, message_type: 1, created_at: 300 };
  assert.equal(u({ messages: [pub, ativ], last_non_activity_message: nova }), nova, 'como o getLastMessage do Chatwoot: a da lista é mais nova que as carregadas, vale ela');
  assert.equal(u({ messages: [pub], last_non_activity_message: { id: 0, message_type: 1, created_at: 90 } }), pub, 'a carregada mais nova ganha');
  assert.equal(u({ messages: [pub], last_non_activity_message: { id: 1, message_type: 0, created_at: 100 } }), pub, 'empate: a carregada');
  assert.equal(u({}), null);
  assert.equal(u(null), null);
});

test('QUEM MANDOU (CSS): a nossa leva «✓✓ nome:» desenhado do atributo; a flecha do Chatwoot sai só aí; a do paciente fica escura; a linha com resumo de nota não muda', () => {
  const R = `${P} .conversations-list .relative.flex.items-start > div.py-3 > div.leading-6`;
  assert.ok(regras.includes(`${R}[data-wap-quem]:not([data-wap-ult]) > svg{display:none!important}`));
  const antes = regras.find((l) => l.startsWith(`${R}[data-wap-quem]:not([data-wap-ult])::before{`));
  assert.ok(antes && antes.includes('content:attr(data-wap-quem) ":"') && antes.includes('data:image/svg+xml'), 'nome + ✓✓');
  assert.ok(regras.includes(`${R}[data-wap-pac]:not([data-wap-ult]){color:var(--wa-txt)!important}`));
  assert.ok(regras.every((l) => !l.includes('data-wap-quem') || l.includes(':not([data-wap-ult])')), 'nunca briga com o resumo da nota');
  const st = regras.find((l) => l.startsWith(`${R}[data-wap-quem][data-wap-quem-st]:not([data-wap-ult])::before{`));
  assert.ok(st && st.includes('background:none') && st.includes('padding-left:0'), 'falhou/enviando: sem o ✓✓');
  const falhou = regras.find((l) => l.startsWith(`${R}[data-wap-quem][data-wap-quem-st="falhou"]:not([data-wap-ult])::before{`));
  assert.ok(falhou && falhou.includes('content:"⚠ " attr(data-wap-quem) ":"'), 'a que falhou ganha o ⚠');
});

test('VISTO (regra pura): só a mensagem que SAIU tem visto (read / delivered / sent); entrada, nota interna, falha e «enviando» não', () => {
  const m = (message_type: number, status: string, extra: object = {}) => ({ message_type, status, ...extra });
  assert.equal(L.visto(m(1, 'read')), 'read');
  assert.equal(L.visto(m(1, 'delivered')), 'delivered');
  assert.equal(L.visto(m(1, 'sent')), 'sent');
  assert.equal(L.visto(m(3, 'read')), 'read', 'o modelo (template) também saiu');
  assert.equal(L.visto(m(0, 'read')), '', 'a do paciente não tem visto');
  assert.equal(L.visto(m(1, 'read', { private: true })), '', 'nota interna não tem visto');
  assert.equal(L.visto(m(1, 'failed')), '');
  assert.equal(L.visto(m(1, 'progress')), '');
  assert.equal(L.visto(m(2, 'read')), '', 'atividade');
  assert.equal(L.visto(null), '');
  assert.equal(L.visto(undefined), '');
});

test('REAÇÕES (regra pura): só o PACIENTE (entrada) e o eco do celular da clínica reagem; 1–2 emojis respondendo a outra mensagem, sem anexo; a última de cada lado troca a anterior; resposta da equipe pelo Atende, texto, símbolo comum, nota e emoji sem alvo não contam', () => {
  const r = (id: number, content: unknown, alvo: unknown, extra: Record<string, unknown> = {}) => ({ id, message_type: 0, content, content_attributes: alvo === undefined ? {} : { in_reply_to: alvo }, ...extra });
  const x = L.reacoes([
    r(11, '👍', 10), r(12, '❤️', 10), r(13, '😂', 10),               // o paciente reagiu 3 vezes ao 10: vale só a última
    r(14, '👍🏽', 20), r(15, '👨‍👩‍👧', 30),                             // tom de pele e família (ZWJ) são 1 emoji cada
    r(16, '🙏', 40, { message_type: 1, content_attributes: { in_reply_to: 40, external_echo: true } }), // eco do celular da clínica: reação da equipe
    r(17, '👍', 40),                                                    // e o paciente também reagiu ao 40: aparecem as duas
    r(18, '👍', 50, { message_type: 1 }),                               // a equipe RESPONDE «👍» citando pelo Atende: é mensagem, não reação
    r(19, 'ok 👍', 60), r(20, '👍', undefined), r(21, '👍', 70, { private: true }), r(22, '👍', 80, { attachments: [{ id: 1 }] }),
    r(23, '👍👍👍', 90), r(24, '©', 100), r(25, '™️', 100), r(26, '', 110), r(27, null, 110),
  ]);
  assert.deepEqual(x.alvos, { 10: '😂', 20: '👍🏽', 30: '👨‍👩‍👧', 40: '👍🙏' });
  assert.deepEqual(x.soltas, { 11: 10, 12: 10, 13: 10, 14: 20, 15: 30, 16: 40, 17: 40 }, 'as reações trocadas também somem do balão (o selo mostra só a última)');
  assert.deepEqual(L.reacoes(undefined), { alvos: {}, soltas: {} });
  assert.deepEqual(L.reacoes([null, 1]), { alvos: {}, soltas: {} }, 'lixo na lista não derruba');
});

test('VISTO + ÁUDIO + REAÇÃO + BOLINHA (CSS do modo WhatsApp): azul #53bdeb só no lido; ✓ cinza no que só saiu; bolinha nativa #25d366; selo da reação no ::before do balão (o ::after é do rabinho) e só sob o prefixo do modo', () => {
  const PV = `${P} .conversations-list .relative.flex.items-start > div.py-3 > div.leading-6`;
  const acha = (sel: string) => regras.find((l) => seletores(l) === sel);
  const azul = acha(`${PV}[data-wap-quem][data-wap-tk="read"]:not([data-wap-ult]):not([data-wap-quem-st])::before`);
  const um = acha(`${PV}[data-wap-quem][data-wap-tk="sent"]:not([data-wap-ult]):not([data-wap-quem-st])::before`);
  assert.ok(azul && decodeURIComponent(corpo(azul)).includes('#53bdeb') && decodeURIComponent(corpo(azul)).includes('M11.07.65') && decodeURIComponent(corpo(azul)).includes('m3.9 0'), 'lido: ✓✓ azul (os dois tracinhos)');
  assert.ok(um && decodeURIComponent(corpo(um)).includes('#8696a0') && !decodeURIComponent(corpo(um)).includes('m3.9 0'), 'só saiu: ✓ cinza, um tracinho');
  // entregue = o ✓✓ cinza de sempre (nenhuma regra nova para «delivered» com nome)
  assert.ok(!regras.some((l) => seletores(l).includes('[data-wap-tk="delivered"]')), 'entregue fica com o ✓✓ cinza que já existia');
  // sem nome: só o visto no lugar da flecha nativa
  assert.ok(acha(`${PV}[data-wap-tk]:not([data-wap-quem]):not([data-wap-ult]) > svg`)!.includes('display:none!important'));
  assert.ok(acha(`${PV}[data-wap-tk="read"]:not([data-wap-quem]):not([data-wap-ult])::before`)!.length > 0);
  assert.ok(acha(`${PV}[data-wap-tk="sent"]:not([data-wap-quem]):not([data-wap-ult])::before`)!.length > 0);
  // a bolinha de não lidas é a nativa (span.bg-n-teal-9), reestilizada; nada de bolinha nova
  const B = `${P} .conversations-list .relative.flex.items-start span.bg-n-teal-9`;
  assert.ok(corpo(acha(B)!).includes('background:#25d366!important') && corpo(acha(B)!).includes('color:#fff!important'));
  assert.ok(corpo(acha(`${B}[data-wap-nl]`)!).includes('font-size:0!important'));
  assert.ok(corpo(acha(`${B}[data-wap-nl]::after`)!).includes('content:attr(data-wap-nl)'));
  // reação: o selo mora no ::before do balão; o ::after é do rabinho e o do contêiner é a pílula do dia
  const sel = acha(`${P} [data-bubble-name][data-wap-rx]::before`)!;
  assert.ok(corpo(sel).includes('content:attr(data-wap-rx)') && corpo(sel).includes('background:#fff') && corpo(sel).includes('box-shadow'));
  assert.ok(corpo(acha(`${P} .left-bubble[data-wap-rx]::before`)!).includes('left:10px') && corpo(acha(`${P} .right-bubble[data-wap-rx]::before`)!).includes('right:10px'), 'canto esquerdo no que chega, direito no que sai');
  assert.ok(corpo(acha(`${P} [data-wap-rx-oculta]`)!).includes('display:none!important'));
  assert.ok(!regras.some((l) => /data-wap-rx\]::after/.test(seletores(l))), 'o ::after do balão é do rabinho: o selo não o usa');
  // o visto do BALÃO (Chatwoot pinta o lido de #7EB6FF): vira o azul do WhatsApp; o resto fica cinza
  assert.ok(corpo(acha(`${P} .right-bubble .i-lucide-check-check[class*="7EB6FF"]`)!).includes('color:#53bdeb!important'));
  assert.ok(corpo(acha(`${P} .right-bubble .i-lucide-check-check:not([class*="7EB6FF"]),${P} .right-bubble .i-lucide-check:not([class*="7EB6FF"])`)!).includes('color:#8696a0!important'));
});

test('SETINHA ⌄ (CSS): só com o mouse no balão; degradê da cor do balão (verde saída, branco entrada; nota privada sem setinha); é um <button> filho (o ::after do balão é do rabinho, o ::before do selo da reação)', () => {
  const acha = (sel: string) => regras.find((l) => seletores(l) === sel);
  const base = acha(`${P} [data-wap-seta]`)!;
  assert.ok(corpo(base).includes('display:none') && corpo(base).includes('position:absolute') && corpo(base).includes('top:2px') && corpo(base).includes('right:3px'), 'no canto de cima à direita, escondida');
  assert.ok(corpo(base).includes('%238696a0') && corpo(base).includes('radial-gradient(at top right,var(--wap-seta-bg,#fff)'), 'chevron cinza sobre o degradê');
  assert.ok(corpo(acha(`${P} [data-bubble-name]:hover > [data-wap-seta]`)!).includes('display:block'));
  assert.ok(corpo(acha(`${P} .right-bubble > [data-wap-seta]`)!).includes('--wap-seta-bg:var(--wa-out,#d9fdd3)'));
  assert.ok(corpo(acha(`${P} .left-bubble > [data-wap-seta]`)!).includes('--wap-seta-bg:var(--wa-in,#fff)'));
  assert.ok(!regras.some((l) => seletores(l).includes('bg-n-solid-amber') && seletores(l).includes('data-wap-seta')), 'a nota privada (amarela) não tem setinha');
  assert.ok(!regras.some((l) => /data-wap-seta\]::(before|after)/.test(seletores(l))), 'nenhum pseudo-elemento: é um botão');
});

test('MENSAGEM APAGADA (CSS): «🚫 Esta mensagem foi apagada» (a que chega) / «🚫 Você apagou esta mensagem» (a nossa), em itálico cinza #667781; o texto do Chatwoot fica escondido; só sob o escopo do modo', () => {
  const acha = (sel: string) => regras.find((l) => seletores(l) === sel)!;
  assert.ok(corpo(acha(`${P} [data-wap-apagada] [data-bubble-name] .prose p`)).includes('font-size:0!important'), 'o texto «Esta mensagem foi excluída» do Chatwoot some');
  const ele = corpo(acha(`${P} [data-wap-apagada] [data-bubble-name] .prose p::before`));
  assert.ok(ele.includes('content:"🚫 Esta mensagem foi apagada"') && ele.includes('font-style:italic') && ele.includes('color:#667781'));
  assert.ok(corpo(acha(`${P} [data-wap-apagada="eu"] [data-bubble-name] .prose p::before`)).includes('content:"🚫 Você apagou esta mensagem"'));
  assert.ok(corpo(acha(`${P} [data-wap-apagada] [data-bubble-name] .prose p:not(:first-child)`)).includes('display:none!important'));
});
