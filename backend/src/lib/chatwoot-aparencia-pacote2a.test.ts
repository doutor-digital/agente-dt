// PACOTE 2a do front do CRM Atende (aprovado na prévia de 11/12/2026): prévia «Só a última», início em linha, fileira de filtros em uma linha, extras e a faixa «Consulta hoje».
// Sem o guia da etapa e sem o Período/Copiar (ficam para o PR 3). Três grupos: (1) funções puras, (2) regras do que entra no menu.js, (3) a cola com o DOM num DOM de mentira, sempre conferindo que reaplicar NÃO duplica nada.
// Só dado inventado: nenhum telefone, nome, id ou token real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { Doc, El, no, rect } from './chatwoot-aparencia-pacote2.fake.js';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { CSS_PREVIA, LOGICA_PREVIA_JS, GLUE_PREVIA_JS } = await import('./chatwoot-aparencia-previa.js');
const { CSS_INICIO, LOGICA_INICIO_JS, GLUE_INICIO_JS } = await import('./chatwoot-aparencia-inicio.js');
const { CSS_LINHA, GLUE_LINHA_JS } = await import('./chatwoot-aparencia-linha.js');
const { CSS_EXTRAS, LOGICA_EXTRAS_JS, GLUE_EXTRAS_JS } = await import('./chatwoot-aparencia-extras.js');
const { CSS_CONSULTA, LOGICA_CONSULTA_JS, GLUE_CONSULTA_JS } = await import('./chatwoot-aparencia-consulta.js');
const { CSS_PACOTE2, logicaPacote2Js } = await import('./chatwoot-aparencia-pacote2.js');
const { modoWhatsappJs } = await import('./chatwoot-modo-whatsapp.js');
const { logicaCrmEnxutoJs } = await import('./chatwoot-crm-enxuto-logica.js');
const HORA_NORMAL = (new Function(`return ${logicaCrmEnxutoJs()}`)() as { horaNormal(h: unknown): string }).horaNormal; // a MESMA função que o menu.js usa (LOGICA.horaNormal)

const pura = <T>(js: string): T => new Function(js)() as T;
const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const esperar = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const AGORA = new Date(2026, 11, 11, 10, 0, 0).getTime(); // sexta, 11/12/2026, 10:00 (hora local): o relógio de mentira de todos os testes de cola

// ══════════ 1) funções puras ══════════
type LPV = { hhmm(s: number): string; primeiro(s: string): string; ehSofia(m: unknown): boolean; textoDa(m: unknown): { t: string; mudo: boolean }; quemDa(m: unknown, n: string): string; ultimaDa(l: unknown[]): { id: number } | null; nomeDe(c: unknown): string; porNome(l: unknown[]): Record<string, unknown> };
test('PRÉVIA lógica: a última mensagem de verdade (ignora atividade), quem falou e o texto do anexo', () => {
  const L = pura<LPV>(LOGICA_PREVIA_JS);
  assert.equal(L.ultimaDa([{ id: 1, message_type: 0 }, { id: 2, message_type: 1 }, { id: 3, message_type: 2 }])!.id, 2, 'atividade (tipo 2) não conta');
  assert.equal(L.ultimaDa([]), null);
  assert.equal(L.quemDa({ message_type: 0 }, 'Ana Souza'), 'Ana');
  assert.equal(L.quemDa({ message_type: 1, sender: { type: 'agent_bot' } }, 'Ana'), 'Sofia');
  assert.equal(L.quemDa({ message_type: 1, sender: { name: 'Bia Lima' } }, 'Ana'), 'Bia');
  assert.equal(L.quemDa({ message_type: 1, private: true, sender: { name: 'Bia Lima' } }, 'Ana'), 'Nota · Bia');
  assert.deepEqual(plain(L.textoDa({ content: '  oi  ' })), { t: 'oi', mudo: false });
  assert.deepEqual(plain(L.textoDa({ content: '', attachments: [{ file_type: 'audio' }] })), { t: 'Áudio', mudo: true });
  assert.equal(L.textoDa({ content: '', attachments: [{ file_type: 'image' }] }).t, 'Foto');
  assert.equal(L.textoDa({ content: '' }).t, 'Mensagem');
  const ix = L.porNome([{ id: 1, meta: { sender: { name: 'Ana Souza' } } }, { id: 2, meta: { sender: { name: 'ana souza' } } }, { id: 3, meta: { sender: { name: 'Caio' } } }]);
  assert.equal(ix['ana souza'], 'dup', 'nome repetido não escolhe ninguém');
  assert.equal((ix['caio'] as { id: number }).id, 3);
});

type LIN = { dataLonga(s: number, agora: number): string; origemDe(c: unknown, cartao: string): string; linhaDe(s: number, agora: number, o: string): string; assinatura(c: unknown, o: string): string };
test('INÍCIO lógica: data longa (ano só quando muda), origem pela nota, pelo cartão, pela campanha ou pela origem do contato', () => {
  const L = pura<LIN>(LOGICA_INICIO_JS);
  const seg = new Date(2026, 2, 12, 14, 3).getTime() / 1000;
  assert.equal(L.dataLonga(seg, AGORA), '12 de março, 14:03');
  assert.equal(L.dataLonga(new Date(2025, 2, 12, 9, 5).getTime() / 1000, AGORA), '12 de março de 2025, 09:05');
  assert.equal(L.origemDe({ messages: [{ content: 'Veio do anúncio «Dor nas costas»' }] }, ''), 'Anúncio «Dor nas costas»');
  assert.equal(L.origemDe({}, 'Anúncio\nHérnia de disco'), 'Anúncio «Hérnia de disco»', 'a linha «Anúncio» sozinha não é o título');
  assert.equal(L.origemDe({ meta: { sender: { custom_attributes: { campanha_nome: 'Outubro' } } } }, ''), 'Campanha «Outubro»');
  assert.equal(L.origemDe({ meta: { sender: { custom_attributes: { origem: 'Indicação' } } } }, ''), 'Indicação');
  assert.equal(L.origemDe({}, ''), '');
  assert.equal(L.linhaDe(seg, AGORA, ''), 'Início da conversa · 12 de março, 14:03');
  assert.equal(L.linhaDe(seg, AGORA, 'Indicação'), 'Início da conversa · 12 de março, 14:03 · Indicação');
  assert.notEqual(L.assinatura({ id: 1, created_at: 5 }, 'a'), L.assinatura({ id: 1, created_at: 5 }, 'b'));
});

type LEX = { hash(s: string): number; corDe(n: string): number; NCORES: number; janelaDe(c: unknown, agora: number): { estado: string; texto: string } | null; passoDaEtapa(e: string): { idx: number; fora: string; rot: string }; semAcento(t: string): string; filtrarAcoes(n: string[], q: string): number[]; PASSOS: unknown[] };
test('EXTRAS lógica: cor estável por nome, janela de 24 h, passo da trilha e busca sem acento', () => {
  const L = pura<LEX>(LOGICA_EXTRAS_JS);
  assert.equal(L.corDe('Ana Souza'), L.corDe('  ana souza '), 'mesmo nome, mesma cor'); assert.ok(L.corDe('Ana') >= 0 && L.corDe('Ana') < L.NCORES);
  const seg = AGORA / 1000;
  assert.deepEqual(plain(L.janelaDe({ messages: [{ message_type: 0, created_at: seg - 3600 }] }, AGORA)), { estado: 'ok', texto: 'Janela aberta · fecha em 23 h' });
  assert.equal(L.janelaDe({ messages: [{ message_type: 0, created_at: seg - 22 * 3600 }] }, AGORA)!.estado, 'pouco');
  assert.equal(L.janelaDe({ messages: [{ message_type: 0, created_at: seg - 30 * 3600 }] }, AGORA)!.estado, 'fechada');
  assert.equal(L.janelaDe({ messages: [], can_reply: true }, AGORA), null, 'sem mensagem do paciente carregada e o Chatwoot deixa responder: sem selo (não pisca «fechada»)');
  assert.equal(L.janelaDe({ messages: [{ message_type: 1, created_at: seg - 60 }], can_reply: true }, AGORA), null, 'só a Sofia ou a equipe falou por último: sem selo enquanto o Chatwoot deixa responder');
  assert.equal(L.janelaDe({ messages: [{ message_type: 1, created_at: seg - 60 }] }, AGORA), null, 'sem can_reply e sem mensagem do paciente: sem selo');
  assert.equal(L.janelaDe({ messages: [], can_reply: false }, AGORA)!.estado, 'fechada', 'o Chatwoot diz que não dá: fechada');
  assert.equal(L.janelaDe(null, AGORA), null);
  assert.equal(L.PASSOS.length, 5, 'cinco tracinhos');
  assert.deepEqual(plain(L.passoDaEtapa('Agendado')), { idx: 2, fora: '', rot: 'Agendou' });
  assert.deepEqual(plain(L.passoDaEtapa('Confirmado')), { idx: 2, fora: '', rot: 'Confirmou' });
  assert.deepEqual(plain(L.passoDaEtapa('Perdido')), { idx: -1, fora: 'Perdido', rot: 'Perdido' });
  assert.equal(L.passoDaEtapa('').idx, 0);
  assert.equal(L.semAcento('Próxima Ação'), 'proxima acao');
  assert.deepEqual(L.filtrarAcoes(['Próxima conversa', 'Buscar conversa', 'Ver atalhos'], 'proxima'), [0]);
  assert.deepEqual(L.filtrarAcoes(['A', 'B'], ''), [0, 1]);
});

type LCS = { dados(a: unknown, agora: number, norm: (h: unknown) => string): { qd: string; hr: string; min: number | null; cat: string; sit: string } | null; relativo(m: number): string; curto(m: number): string; classe(d: unknown): string; assinatura(id: number, d: unknown): string };
test('CONSULTA lógica: só hoje ou amanhã, some quando já resolvida, tempo em linguagem simples e a cor (verde hoje, âmbar passou)', () => {
  const L = pura<LCS>(LOGICA_CONSULTA_JS);
  const at = (o: Record<string, unknown>) => ({ data_consulta: '2026-12-11', hora_consulta: '14:30', categoria_consulta: 'Avaliação', situacao_consulta: 'Confirmado', ...o });
  const d = L.dados(at({}), AGORA, HORA_NORMAL)!;
  assert.deepEqual(plain({ qd: d.qd, hr: d.hr, min: d.min, cat: d.cat }), { qd: 'hoje', hr: '14:30', min: 270, cat: 'Avaliação' });
  assert.equal(L.classe(d), 'hoje');
  assert.equal(L.dados(at({ data_consulta: '2026-12-12' }), AGORA, HORA_NORMAL)!.qd, 'amanhã'); assert.equal(L.classe(L.dados(at({ data_consulta: '2026-12-12' }), AGORA, HORA_NORMAL)!), 'amanha');
  assert.equal(L.dados(at({ data_consulta: '2026-12-13' }), AGORA, HORA_NORMAL), null, 'depois de amanhã não tem faixa');
  assert.equal(L.dados(at({ data_consulta: '2026-12-10' }), AGORA, HORA_NORMAL), null, 'ontem não tem faixa');
  for (const s of ['Atendido', 'Não compareceu', 'Desmarcado', 'Remarcado']) assert.equal(L.dados(at({ situacao_consulta: s }), AGORA, HORA_NORMAL), null, s);
  assert.equal(L.dados({}, AGORA, HORA_NORMAL), null); assert.equal(L.dados(at({ data_consulta: '' }), AGORA, HORA_NORMAL), null);
  const passou = L.dados(at({ hora_consulta: '08:15' }), AGORA, HORA_NORMAL)!; assert.equal(passou.min, -105); assert.equal(L.classe(passou), 'passou');
  assert.equal(L.relativo(130), 'em 2 h 10 min'); assert.equal(L.relativo(60), 'em 1 h'); assert.equal(L.relativo(15), 'em 15 min'); assert.equal(L.relativo(-15), 'passou há 15 min');
  assert.equal(L.curto(270), '4h30'); assert.equal(L.curto(-15), 'há 15 min'); assert.equal(L.curto(9), '9 min');
  assert.equal(L.dados(at({ hora_consulta: '' }), AGORA, HORA_NORMAL)!.min, null, 'sem hora: sem contagem');
  assert.notEqual(L.assinatura(1, d), L.assinatura(1, L.dados(at({ hora_consulta: '09:00' }), AGORA, HORA_NORMAL)));
});

// ══════════ 2) o que entra no menu.js ══════════
const { logicaGuiaJs } = await import('./chatwoot-aparencia-guia.js');
const { logicaOrganizarJs } = await import('./chatwoot-aparencia-organizar.js');
// o pacote do 2a é o registro SEM as duas peças que escrevem (guia da etapa e rodapé Período/Copiar): essas têm o seu arquivo de teste (chatwoot-aparencia-pacote3.test.ts)
const JS_P2 = logicaPacote2Js().replace(logicaGuiaJs(), '').replace(logicaOrganizarJs(), '');
const CHAVE = 'CHATWOOT_MODO_WHATSAPP_CONTAS';
const MODO = modoWhatsappJs({ [CHAVE]: '4,9' });
const ESC = 'html[data-dd-wap][data-dd-wa]';

function seletoresDe(css: string): string[] {
  const out: string[] = []; let emKey = 0;
  for (const bruta of css.split('\n')) {
    const l = bruta.trim(); if (!l) continue;
    if (l.startsWith('@keyframes')) { if ((l.match(/\{/g) ?? []).length !== (l.match(/\}/g) ?? []).length) emKey = 1; continue; }
    if (emKey) { if (l === '}') emKey = 0; continue; }
    if (l.startsWith('@') || l === '}') continue;
    const ini = l.indexOf('{'); if (ini < 0) continue;
    let d = 0, atual = '';
    for (const ch of l.slice(0, ini)) { if (ch === '(' || ch === '[') d++; if (ch === ')' || ch === ']') d--; if (ch === ',' && d === 0) { out.push(atual.trim()); atual = ''; } else atual += ch; }
    out.push(atual.trim());
  }
  return out;
}

test('PACOTE 2 CSS: todo seletor escopado em html[data-dd-wap][data-dd-wa], sem barra invertida, imagens só data:, movimento reduzido respeitado', () => {
  for (const [nome, css] of [['prévia', CSS_PREVIA], ['início', CSS_INICIO], ['linha', CSS_LINHA], ['extras', CSS_EXTRAS], ['consulta', CSS_CONSULTA]] as const) {
    const sels = seletoresDe(css); assert.ok(sels.length > 5, nome);
    for (const s of sels) assert.ok(s.startsWith(ESC), `${nome}: seletor fora do escopo: ${s.slice(0, 90)}`);
    assert.ok(!css.includes('\\'), `${nome}: sem barra invertida`);
    for (const m of css.matchAll(/url\(([^)]*)\)/g)) assert.ok(/^"data:image\/svg\+xml,/.test(m[1]!), `${nome}: imagem fora de data: ${m[1]!.slice(0, 40)}`);
    assert.ok(!/@import|expression\(|javascript:/.test(css), nome);
  }
  for (const [nome, css] of [['prévia', CSS_PREVIA], ['linha', CSS_LINHA], ['extras', CSS_EXTRAS]] as const) if (/animation|transition/.test(css)) assert.match(css, /prefers-reduced-motion: reduce/, `${nome}: tem movimento e não respeita a preferência`);
  assert.ok(CSS_PACOTE2.includes(CSS_LINHA) && CSS_PACOTE2.includes(CSS_CONSULTA));
});

test('PACOTE 2 CSS: celular (360 px) — a fileira de filtros rola de lado em vez de quebrar, a faixa da consulta e o início se ajustam, nada de rolagem na página', () => {
  assert.match(CSS_LINHA, /overflow-x:auto/, 'a fileira de filtros rola de lado em vez de quebrar'); assert.match(CSS_LINHA, /min-height:40px/, 'item do menu com alvo de toque de 40 px');
  assert.match(CSS_CONSULTA, /data-dd-painel="estreito"\] #dd-cs \.cat\{display:none\}/, 'painel estreito: some a categoria');
  assert.match(CSS_CONSULTA, /data-curto/, 'painel estreito: a hora vira a forma curta');
  assert.match(CSS_CONSULTA, /:has\(#dd-cs\) \.conversation--header--actions \[data-dd-wa-consulta\]\{display:none/, 'a data do cabeçalho não aparece duas vezes');
  assert.match(CSS_INICIO, /margin:14px 0 4px/); assert.match(CSS_INICIO, /justify-center:not\(\[data-dd-dia\]\)\{margin-top:14px!important;margin-bottom:14px!important\}/, 'avisos do sistema: 14 px acima e abaixo, sem brigar com o rótulo de dia do PR 1 (44 px)');
});

test('PACOTE 2 JS: parseia, sem nada proibido, sem os seletores das versões da prévia e com UM observador e UM laço de 1 s no modo inteiro', () => {
  assert.doesNotThrow(() => new Function(JS_P2.replace(/^/, 'function __t(){') + '}'), 'o bloco do pacote parseia');
  assert.doesNotThrow(() => new Function(MODO), 'o menu.js inteiro parseia com o pacote dentro');
  assert.ok(!MODO.includes('__PACOTE2__'), 'o marcador foi trocado');
  assert.ok(!JS_P2.includes('`') && !JS_P2.includes('${'), 'sem crase nem ${ dentro do String.raw do modo');
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML|eval\(|new Function|XMLHttpRequest|sendBeacon|WebSocket|document\.write|fetch\(|localStorage|sessionStorage|importScripts/.test(JS_P2));
  assert.ok(!/\.value\s*=(?!=)|\.value\s*===/.test(JS_P2), 'valor inicial de campo vai por atributo; sem atribuir .value');
  assert.ok(!/MutationObserver|setInterval\(/.test(JS_P2), 'o pacote não cria observador nem laço: usa o do modo');
  assert.equal((MODO.match(/new MutationObserver/g) ?? []).length, 1); assert.equal((MODO.match(/setInterval\(/g) ?? []).length, 1);
  for (const proibido of ['#dd-prov', '#dd-org-v', '#dd-x-bt', 'dd-prov', 'dd-x-bt']) { assert.ok(!JS_P2.includes(proibido), proibido); assert.ok(!CSS_PACOTE2.includes(proibido), proibido); }
  assert.ok(!/__[A-Z0-9_]+__/.test(JS_P2), 'nada que o modo troque por engano');
});

test('PACOTE 2a JS: só LÊ — a única chamada de rede é a leitura das mensagens (prévia); nenhuma ação da loja do filtro; nenhuma escrita (o Desfazer é a barra do modo)', () => {
  const chamadas = [...JS_P2.matchAll(/cwApi\('(\w+)',\s*'([^']*)'/g)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual([...new Set(chamadas)], ['GET conversations/'], 'só leitura de mensagens');
  assert.ok(!/cwApi\('(POST|PUT|PATCH|DELETE)'/.test(JS_P2), 'nenhuma escrita de rede');
  assert.ok(!/\.dispatch\(/.test(JS_P2), 'nenhuma ação da loja: não lê nem escreve o filtro da lista');
  for (const proibido of ['setConversationFilters', 'fetchFilteredConversations', 'clearConversationFilters', 'fetchAllConversations', 'conversationPage/reset', 'emptyAllConversations', 'getAppliedConversationFilters', 'gravarAtributos(']) assert.ok(!JS_P2.includes(proibido), `fora do 2a: ${proibido}`);
  assert.ok(!/toggle_status|assignments|\/labels|\/messages'\s*,\s*\{/.test(JS_P2), 'nunca envia mensagem, resolve, atribui nem mexe em etiqueta');
  assert.ok(!/updateUISettings/.test(JS_P2), 'não mexe nas preferências da pessoa');
  assert.ok(!/desfazerAtributos|gravarAtributos|mostrarDesfazer/.test(JS_P2), 'o pacote não grava nada: nenhum caminho de escrita do modo');
  // cada ouvinte do documento que entra, sai
  const add = [...JS_P2.matchAll(/document\.addEventListener\('(\w+)'/g)].map((m) => m[1]).sort(), rem = [...JS_P2.matchAll(/document\.removeEventListener\('(\w+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual([...new Set(add)], [...new Set(rem)], 'todo ouvinte do documento tem a saída correspondente');
});

// ══════════ 3) a cola com o DOM ══════════
type Chamada = { m: string; c: string; b: unknown };
type Teto = {
  visual: boolean; chat: Record<string, unknown> | null; defs: Record<string, unknown> | null; celular: boolean; chamadas: Chamada[]; gravou: Array<{ mud: Record<string, unknown>; rot: string; val: unknown; seg: unknown }>;
  desfez: Array<{ rot: string; val: unknown; volta: () => void; seg: unknown }>; avisos: string[]; timers: Array<{ id: number; f: () => void; ms: number }>; copiado: string[]; despachos: Array<{ a: string; p: unknown }>; api: (m: string, c: string, b: unknown) => Promise<unknown>;
  loja: unknown; fechouEtapa: number; etapaAberta?: boolean; algoAberto?: boolean; hover: boolean; sync: Record<string, unknown>; desfeitos: Array<{ id: number; antes: Record<string, unknown>; temEtapa: boolean; etapa: unknown }>; horaNormal: (h: unknown) => string;
  segurar?: boolean; fixarChat?: boolean; soltar?: (ok?: boolean) => void; avanco: number;
};
const DEFS_CONVERSA = [
  { attribute_key: 'etapa', attribute_display_type: 'list', attribute_values: ['Novo lead', 'Sofia qualifica', 'Agendado', 'Confirmado', 'Compareceu', 'Fechou'] },
  { attribute_key: 'data_consulta', attribute_display_type: 'date' }, { attribute_key: 'hora_consulta', attribute_display_type: 'text' },
  { attribute_key: 'categoria_consulta', attribute_display_type: 'list', attribute_values: ['Avaliação', 'Retorno', 'Sessão'] }, { attribute_key: 'quem_agendou', attribute_display_type: 'text' },
  { attribute_key: 'situacao_consulta', attribute_display_type: 'list', attribute_values: ['Agendado', 'Confirmado', 'Atendido', 'Não compareceu', 'Desmarcado', 'Remarcado'] },
  { attribute_key: 'fechou_tratamento', attribute_display_type: 'checkbox' }, { attribute_key: 'valor_fechado', attribute_display_type: 'currency' }, { attribute_key: 'programa', attribute_display_type: 'text' },
];
const DEFS_CONTATO = [{ attribute_key: 'origem', attribute_display_type: 'list', attribute_values: ['Anúncio', 'Indicação', 'Instagram', 'Google', 'Outro'] }];
const mapa = (l: Array<{ attribute_key: string }>) => Object.fromEntries(l.map((d) => [d.attribute_key, d]));

const PRELUDIO = `
  var defsCw = null, salvando = false, LOGICA = { horaNormal: __T.horaNormal };
  function visualWap(){ return __T.visual; }
  function loja(){ return __T.loja; }
  function conversa(){ return __T.chat; }
  function chatComSobre(c){ return c; }
  function etapaAtual(c){ return String((c && c.custom_attributes && c.custom_attributes.etapa) || ''); }
  function nomeDaEtapa(g){ return g ? String(g) : ''; }
  function carregarDefs(){ defsCw = __T.defs; return Promise.resolve(defsCw); }
  function copiaAtributos(c){ var o = {}, a = (c && c.custom_attributes) || {}; for (var k in a) if (Object.prototype.hasOwnProperty.call(a, k)) o[k] = a[k]; return o; }
  function cwApi(m, c, b){ __T.chamadas.push({ m: m, c: c, b: b === undefined ? undefined : JSON.parse(JSON.stringify(b)) }); return __T.api(m, c, b === undefined ? undefined : JSON.parse(JSON.stringify(b))); }
  function mostrarAviso(t){ __T.avisos.push(t); }
  function porQueFalhou(){ return 'falhou'; }
  function fecharEtapa(){ __T.fechouEtapa++; }
  function etapaAberta(){ return !!__T.etapaAberta; }
  function algoAberto(){ return !!__T.algoAberto; }
  function telaDeCelular(){ return __T.celular; }
  function atualizarEtapa(){}
`;

function cena(o: { chat?: Record<string, unknown> | null; defs?: boolean; largura?: number; altura?: number; hover?: boolean; api?: Teto['api'] } = {}) {
  const doc = new Doc(); doc.documentElement.rectP = rect(0, 0, o.largura ?? 1366, 768);
  const T: Teto = {
    visual: true, chat: o.chat === undefined ? chatBase() : o.chat, defs: o.defs === false ? null : mapa(DEFS_CONVERSA), celular: (o.largura ?? 1366) < 768, chamadas: [], gravou: [], desfez: [], avisos: [], timers: [], copiado: [], despachos: [],
    api: o.api ?? (async (m, c) => { if (c.startsWith('custom_attribute_definitions?attribute_model=1')) return DEFS_CONTATO; if (m === 'GET' && c.startsWith('contacts/')) return { payload: { custom_attributes: { origem: 'Google', outro: 'x' } } }; return {}; }),
    loja: { getters: { getCurrentUser: { name: 'Atendente Teste' }, getAllConversations: [], 'inboxes/getInboxes': [{ id: 9, name: 'Treinamento' }, { id: 1, name: 'Clínica' }] }, dispatch: (a: string, p?: unknown) => { T.despachos.push({ a, p: p === undefined ? undefined : JSON.parse(JSON.stringify(p)) }); } },
    fechouEtapa: 0, hover: o.hover !== false, sync: {}, desfeitos: [], horaNormal: HORA_NORMAL, avanco: 0,
  };
  let nid = 0;
  class DataFalsa extends Date { constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(AGORA + T.avanco); } static override now() { return AGORA + T.avanco; } }
  const janela = { innerWidth: o.largura ?? 1366, innerHeight: o.altura ?? 768, matchMedia: () => ({ matches: T.hover }), getComputedStyle: (e: El) => ({ position: e.position, zIndex: 'auto' }) };
  const ctx = vm.createContext({
    document: doc, window: janela, navigator: { clipboard: { writeText: (t: string) => { T.copiado.push(t); return Promise.resolve(); } } }, getComputedStyle: janela.getComputedStyle, Date: DataFalsa, JSON, Math, Number, String, Array, Object, Promise, parseFloat, isNaN,
    setTimeout: (f: () => void, ms: number) => { const id = ++nid; T.timers.push({ id, f, ms }); return id; }, clearTimeout: (id: number) => { const i = T.timers.findIndex((t) => t.id === id); if (i >= 0) T.timers.splice(i, 1); }, __T: T,
  });
  vm.runInContext(PRELUDIO + logicaPacote2Js(), ctx);
  const rodar = (js: string) => vm.runInContext(js, ctx) as unknown;
  const passar = async () => { rodar('atualizarPacote2()'); await esperar(); rodar('atualizarPacote2()'); };
  const timers = async (ate = Infinity) => { for (const t of [...T.timers].filter((x) => x.ms <= ate)) { const i = T.timers.indexOf(t); if (i >= 0) { T.timers.splice(i, 1); t.f(); } } await esperar(); };
  return { doc, T, ctx, rodar, passar, timers };
}
function chatBase(o: { etapa?: string; attrs?: Record<string, unknown>; carregado?: boolean } = {}) {
  return { id: 11, inbox_id: 1, created_at: Math.floor(new Date(2026, 2, 12, 14, 3).getTime() / 1000), allMessagesLoaded: o.carregado !== false, messages: [], meta: { sender: { id: 5, name: 'Paciente Teste', custom_attributes: { origem: 'Google' } } }, custom_attributes: { etapa: o.etapa ?? 'Sofia qualifica', ...(o.attrs ?? {}) } };
}
const contar = (d: Doc, sel: string) => d.querySelectorAll(sel).length;

/** Monta a fileira de filtros do PR 1 (`[data-fe-barra]`) e as abas nativas da lista, para a fileira em uma linha. */
function paraALinha(c: ReturnType<typeof cena>, opts: { abas?: boolean; chips?: boolean } = {}) {
  const { doc } = c; const wl = no(doc, 'div', 'conversations-list-wrap'); wl.rectP = rect(0, 100, 360, 540);
  const abas = opts.abas === false ? null : no(doc, 'div', 'h-10', {}, [no(doc, 'ul', '', {}, [['Minhas', 3, false], ['Não atribuídas', 2, false], ['Todos', 9, true]].map(([, n, on]) => no(doc, 'li', '', {}, [no(doc, 'a', on ? 'after:opacity-100' : '', {}, [no(doc, 'span', '', {}, [], String(n))], undefined)]))) ]);
  if (abas) { const links = abas.querySelectorAll('a'); ['Minhas', 'Não atribuídas', 'Todos'].forEach((t, i) => { links[i]!.insertBefore(doc.createTextNode(' '), links[i]!.firstChild); links[i]!.insertBefore(doc.createTextNode(t), links[i]!.firstChild); }); }
  const barra = no(doc, 'div', '', { 'data-fe-barra': '1' }, ['tudo', 'esp', 'agend'].map((id) => no(doc, 'button', '', { 'data-id': id, 'aria-pressed': id === 'tudo' ? 'true' : 'false' }, [], id === 'tudo' ? 'Tudo' : id === 'esp' ? 'Esperando você 4' : 'Agendados')));
  if (abas) wl.appendChild(abas); if (opts.chips !== false) wl.appendChild(barra); doc.body.appendChild(wl); return { wl, barra, abas };
}
const botao = (d: Doc, cls: string) => d.querySelector(`.${cls}`)!;

test('LINHA: um «Todos N ▾» só, como 1º item da fileira; reaplicar não duplica; sobra é removida; sair limpa tudo e deixa os botões do PR 1 intactos', async () => {
  const c = cena(); const o = paraALinha(c); await c.passar();
  assert.equal(contar(c.doc, '.dd-ln-at'), 1); assert.equal(o.barra.firstElementChild, botao(c.doc, 'dd-ln-at'), '«Todos» é o primeiro da fileira'); assert.equal(botao(c.doc, 'dd-ln-at').textContent, 'Todos 9'); assert.equal(botao(c.doc, 'dd-ln-at').getAttribute('aria-haspopup'), 'dialog');
  for (let i = 0; i < 6; i++) await c.passar();
  assert.equal(contar(c.doc, '.dd-ln-at'), 1);
  const sobra2 = no(c.doc, 'button', 'dd-ln-at'); o.barra.appendChild(sobra2); await c.passar(); assert.equal(contar(c.doc, '.dd-ln-at'), 1, '«Todos» repetido sai');
  c.T.visual = false; await c.passar(); assert.equal(contar(c.doc, '.dd-ln-at'), 0, 'voltar a «Atual» tira tudo');
  assert.equal(c.doc.querySelectorAll('[data-fe-barra] button').length, 3, 'os botões do PR 1 ficam intactos');
  assert.equal(c.T.despachos.length, 0, 'nenhuma ação da loja'); assert.deepEqual(c.T.chamadas, [], 'nenhuma chamada de rede');
});

test('LINHA: sem as abas nativas não há «Todos»; sem a fileira de filtros também não; o texto de «Todos» acompanha a aba ativa', async () => {
  const c = cena(); paraALinha(c, { abas: false }); await c.passar(); assert.equal(contar(c.doc, '.dd-ln-at'), 0);
  const d = cena(); paraALinha(d, { chips: false }); await d.passar(); assert.equal(contar(d.doc, '.dd-ln-at'), 0, '«Todos» mora dentro da fileira');
  const e = cena(); const q = paraALinha(e); await e.passar(); const links = q.abas!.querySelectorAll('a'); links[2]!.className = ''; links[0]!.className = 'after:opacity-100'; await e.passar(); assert.equal(botao(e.doc, 'dd-ln-at').textContent, 'Minhas 3');
});

test('LINHA «Todos N ▾»: lista as abas nativas; escolher clica a aba nativa (o Chatwoot troca a lista) e fecha; Esc e clique fora fecham', async () => {
  const c = cena(); const o = paraALinha(c); await c.passar(); const ouv0 = [(c.doc.ouvintes.mousedown ?? []).length, (c.doc.ouvintes.keydown ?? []).length]; botao(c.doc, 'dd-ln-at').click();
  assert.deepEqual([(c.doc.ouvintes.mousedown ?? []).length, (c.doc.ouvintes.keydown ?? []).length], [ouv0[0]! + 1, ouv0[1]! + 1], 'os ouvintes só existem com o menu aberto');
  const itens = [...c.doc.querySelectorAll('#dd-ln-pop button.o')]; assert.deepEqual(itens.map((b) => b.firstChild!.textContent), ['Minhas', 'Não atribuídas', 'Todos']); assert.deepEqual(itens.map((b) => b.getAttribute('aria-checked')), ['false', 'false', 'true']);
  itens[0]!.click(); assert.equal(o.abas!.querySelectorAll('a')[0]!.clicks, 1); assert.equal(contar(c.doc, '#dd-ln-pop'), 0); assert.equal(c.T.despachos.length, 0, 'quem troca a lista é a aba nativa, não nós');
  botao(c.doc, 'dd-ln-at').click(); assert.equal(contar(c.doc, '#dd-ln-pop'), 1); c.doc.dispara('keydown', { key: 'Escape' }); assert.equal(contar(c.doc, '#dd-ln-pop'), 0, 'Esc fecha');
  botao(c.doc, 'dd-ln-at').click(); c.doc.dispara('mousedown', { target: c.doc.body }); assert.equal(contar(c.doc, '#dd-ln-pop'), 0, 'clique fora fecha');
  botao(c.doc, 'dd-ln-at').click(); botao(c.doc, 'dd-ln-at').click(); assert.equal(contar(c.doc, '#dd-ln-pop'), 0, 'o clique no próprio botão fecha');
  assert.deepEqual([(c.doc.ouvintes.mousedown ?? []).length, (c.doc.ouvintes.keydown ?? []).length], ouv0, 'nenhum ouvinte do documento sobra com o menu fechado');
});

test('LINHA: rolagem do mouse na fileira vira rolagem de lado (um só ouvinte, sai ao limpar)', async () => {
  const c = cena(); const o = paraALinha(c); await c.passar(); await c.passar(); assert.equal((o.barra.ouvintes.wheel ?? []).length, 1, 'um ouvinte só, mesmo reaplicando');
  const ev = o.barra.dispara('wheel', { deltaY: 40, deltaX: 0 }); assert.equal(ev.prevenido, true); assert.equal(o.barra.scrollLeft, 40);
  c.T.visual = false; await c.passar(); assert.equal((o.barra.ouvintes.wheel ?? []).length, 0);
});

// ── início, prévia, consulta, extras ──
function paraAConversa(c: ReturnType<typeof cena>) {
  const { doc } = c; const ul = no(doc, 'ul', 'conversation-panel', {}, [no(doc, 'li', 'x', {}, [], 'primeira mensagem')]); const cab = no(doc, 'div', 'cab', {}, [], 'cabeçalho'); const wrap = no(doc, 'div', 'conversation-details-wrap', {}, [cab, no(doc, 'div', 'resto')]);
  doc.body.appendChild(ul); doc.body.appendChild(wrap); return { ul, cab, wrap };
}

test('INÍCIO: uma linha só no topo da lista, só com o começo do histórico carregado; refaz só quando muda; texto só por textContent; sai com «Atual»', async () => {
  const c = cena({ chat: chatBase({ carregado: false }) }); const { ul } = paraAConversa(c); await c.passar(); assert.equal(contar(c.doc, '#dd-in'), 0, 'histórico incompleto: sem a linha (seria mentira)');
  c.T.chat = chatBase(); await c.passar(); const li = c.doc.querySelector('#dd-in')!; assert.equal(ul.firstElementChild, li, '1º item da lista'); assert.equal(li.tag, 'li');
  assert.equal(li.querySelector('.tx3 span')!.textContent, 'Início da conversa · 12 de março, 14:03 · Google'); assert.equal(li.querySelector('.pv')!.textContent, 'Só a equipe vê');
  for (let i = 0; i < 5; i++) await c.passar(); assert.equal(contar(c.doc, '#dd-in'), 1); assert.equal(c.doc.querySelector('#dd-in'), li, 'a mesma linha: não é refeita sem mudança');
  const dup = c.doc.createElement('li'); dup.id = 'dd-in'; ul.appendChild(dup); await c.passar(); assert.equal(contar(c.doc, '#dd-in'), 1, 'sobra sai');
  ul.insertBefore(no(c.doc, 'li', '', {}, [], 'nova'), ul.firstChild); await c.passar(); assert.equal(ul.firstElementChild!.id, 'dd-in', 'o Vue tirou do lugar: volta ao topo');
  const mal = chatBase(); (mal.meta.sender.custom_attributes as Record<string, unknown>).origem = '<b>x</b><img src=x>'; c.T.chat = mal; await c.passar(); const ln = c.doc.querySelector('#dd-in .tx3 span')!; assert.ok(ln.textContent.includes('<b>x</b>'), 'o texto fica literal'); assert.equal(c.doc.querySelector('#dd-in b'), null, 'e nunca vira elemento');
  c.T.visual = false; await c.passar(); assert.equal(contar(c.doc, '#dd-in'), 0);
});

test('CONSULTA: a faixa entra logo abaixo do cabeçalho, uma só; verde hoje, âmbar se passou, «amanhã» sem contagem; some quando a consulta já foi resolvida', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Confirmado', attrs: { data_consulta: '2026-12-11', hora_consulta: '14:30', categoria_consulta: 'Avaliação', situacao_consulta: 'Confirmado' } }) }); const { cab } = paraAConversa(c); await c.passar();
  const f = c.doc.querySelector('#dd-cs')!; assert.ok(f); assert.equal(cab.nextElementSibling, f, 'logo abaixo do cabeçalho'); assert.equal(f.getAttribute('data-q'), 'hoje'); assert.equal(f.getAttribute('role'), 'status');
  assert.equal(f.querySelector('b')!.textContent, 'Consulta hoje às 14:30'); assert.equal(f.querySelector('.cat')!.textContent, ' · Avaliação'); assert.equal(f.querySelector('.sit')!.textContent, 'Confirmou'); assert.equal(f.querySelector('.rel')!.textContent, 'em 4 h 30 min'); assert.equal(f.querySelector('.rel')!.getAttribute('data-curto'), '4h30');
  for (let i = 0; i < 5; i++) await c.passar(); assert.equal(contar(c.doc, '#dd-cs'), 1, 'não duplica'); assert.equal(c.doc.querySelector('#dd-cs'), f, 'não é refeita sem mudança');
  const dup = c.doc.createElement('div'); dup.id = 'dd-cs'; cab.parentNode!.appendChild(dup); await c.passar(); assert.equal(contar(c.doc, '#dd-cs'), 1);
  const at = c.T.chat!.custom_attributes as Record<string, unknown>; at.hora_consulta = '08:00'; await c.passar(); assert.equal(c.doc.querySelector('#dd-cs')!.getAttribute('data-q'), 'passou'); assert.equal(c.doc.querySelector('#dd-cs .rel')!.textContent, 'passou há 2 h');
  at.data_consulta = '2026-12-12'; at.situacao_consulta = 'Agendado'; await c.passar(); const am = c.doc.querySelector('#dd-cs')!; assert.equal(am.getAttribute('data-q'), 'amanha'); assert.equal(am.querySelector('b')!.textContent, 'Consulta amanhã às 08:00'); assert.equal(am.querySelector('.rel'), null); assert.equal(am.querySelector('.sit')!.textContent, 'Não confirmou');
  at.situacao_consulta = 'Atendido'; await c.passar(); assert.equal(contar(c.doc, '#dd-cs'), 0, 'consulta resolvida: sem faixa');
  at.situacao_consulta = 'Agendado'; await c.passar(); assert.equal(contar(c.doc, '#dd-cs'), 1); c.T.visual = false; await c.passar(); assert.equal(contar(c.doc, '#dd-cs'), 0);
  assert.deepEqual(c.T.chamadas.concat(c.T.gravou as never[]), [], 'a faixa só lê: nenhuma rede, nenhuma gravação');
});

test('CONSULTA + PASSO «confirmar»: o botão «Confirmar» mora DENTRO da faixa «Consulta amanhã» e clica o botão do passo (mesma ação); sem a faixa de passos, ou com outro passo, não há botão; nunca duplica', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado', attrs: { data_consulta: '2026-12-12', hora_consulta: '09:30', categoria_consulta: 'Sessão', situacao_consulta: 'Agendado' } }) }); const { wrap } = paraAConversa(c);
  const conf = () => c.doc.querySelectorAll('#dd-cs .dd-cs-conf');
  await c.passar(); assert.equal(contar(c.doc, '#dd-cs'), 1); assert.equal(conf().length, 0, 'sem a faixa de passos: a faixa da consulta segue como era, sem botão');
  const bPasso = no(c.doc, 'button', 'acao', {}, [], 'Confirmar'); const passo = no(c.doc, 'div', '', { 'data-dd-passo': 'responder' }, [no(c.doc, 'div', 'lado', {}, [bPasso])]); wrap.appendChild(passo);
  await c.passar(); assert.equal(conf().length, 0, 'passo «responder» (ou «veio?») não traz botão para a faixa');
  passo.setAttribute('data-dd-passo', 'confirmar'); await c.passar();
  assert.equal(conf().length, 1, 'passo «confirmar»: o botão entra na faixa'); const b = conf()[0]!; assert.equal(b.textContent, 'Confirmar'); assert.equal((b as unknown as { type: string }).type, 'button'); assert.equal(b.parentNode, c.doc.querySelector('#dd-cs'));
  for (let i = 0; i < 4; i++) await c.passar(); assert.equal(conf().length, 1, 'não duplica'); assert.equal(contar(c.doc, '#dd-cs'), 1);
  b.click(); assert.equal(bPasso.clicks, 1, 'clicar na faixa = clicar o «Confirmar» do passo (a mesma ação: texto na caixa, nunca envia)');
  bPasso.disabled = true; conf()[0]!.click(); assert.equal(bPasso.clicks, 1, 'botão do passo travado (gravando): a faixa também não age');
  passo.setAttribute('data-dd-passo', 'nada'); await c.passar(); assert.equal(conf().length, 0, 'o passo mudou: o botão sai');
  passo.setAttribute('data-dd-passo', 'confirmar'); await c.passar(); assert.equal(conf().length, 1); wrap.removeChild(passo); await c.passar(); assert.equal(conf().length, 0, 'sem a faixa de passos (outra unidade, Sofia desligada): sem botão');
  assert.deepEqual(c.T.chamadas.concat(c.T.gravou as never[]), [], 'a faixa só lê: nenhuma rede, nenhuma gravação');
});

test('CONSULTA + PASSO «confirmar» (CSS): a linha repetida do passo some SÓ quando o botão existe na faixa (:has no botão, não só na faixa); o botão é pílula clara de borda verde; a faixa quebra linha no celular', () => {
  const sel = seletoresDe(CSS_PACOTE2); const regras = CSS_PACOTE2.split('\n');
  assert.ok(sel.includes(`${ESC}:has(#dd-cs .dd-cs-conf) [data-dd-passo="confirmar"] .lado`), 'esconde só a linha do passo «confirmar», e só com o botão na faixa');
  assert.ok(regras.some((l) => l.startsWith(`${ESC}:has(#dd-cs .dd-cs-conf) [data-dd-passo="confirmar"] .lado{display:none}`)));
  const b = regras.find((l) => l.startsWith(`${ESC} #dd-cs .dd-cs-conf{`))!; assert.ok(b, 'estilo do botão');
  assert.ok(b.includes('background:transparent') && b.includes('border:1px solid var(--dd-wa-verde-texto') && b.includes('border-radius:9999px') && b.includes('margin-inline-start:auto') && b.includes('height:26px'), 'pílula clara, contorno verde, à direita');
  assert.ok(!/background:var\(--dd-wa-verde-texto/.test(b), 'não é verde cheio');
  assert.ok(regras.some((l) => l.startsWith(`${ESC}:has(#dd-cs .dd-cs-conf) [data-dd-passo="confirmar"]{flex:1 1 auto;`)), 'a parte da Sofia segue à direita (a faixa de passos cresce e não fica uma linha vazia de 300 px)');
  assert.ok(regras.some((l) => l.startsWith(`${ESC} #dd-cs .dd-cs-conf:focus-visible{outline:`)), 'foco visível');
  assert.ok(regras.find((l) => l.startsWith(`${ESC} #dd-cs{`))!.includes('flex-wrap:wrap'), 'no celular o botão desce em vez de empurrar a página');
});

function paraAPrevia(c: ReturnType<typeof cena>, nomes: string[]) {
  const { doc } = c; const lista = no(doc, 'div', 'conversations-list', {}, nomes.map((n) => no(doc, 'div', 'conversation', {}, [no(doc, 'h4', '', {}, [], n)]))); const wl = no(doc, 'div', 'conversations-list-wrap', {}, [lista]); doc.body.appendChild(wl); return { linhas: lista.children };
}

test('PRÉVIA: passar o mouse 450 ms numa conversa mostra só a última mensagem, uma caixa só, com cache de 60 s; sem «passar o mouse» (celular) não escuta nada; sai com «Atual»', async () => {
  const msgs = { payload: [{ id: 1, message_type: 0, content: 'Primeira', created_at: 1 }, { id: 2, message_type: 0, content: '<b>Quero marcar</b>', created_at: Math.floor(AGORA / 1000) }, { id: 3, message_type: 2, content: 'Etapa mudou', created_at: 3 }] };
  const c = cena({ api: async (m, cam) => { if (m === 'GET' && /conversations\/\d+\/messages/.test(cam)) return msgs; return {}; } }); const { linhas } = paraAPrevia(c, ['Ana Teste', 'Bia Teste']);
  (c.T.loja as { getters: Record<string, unknown> }).getters.getAllConversations = [{ id: 31, meta: { sender: { name: 'Ana Teste' } } }, { id: 32, meta: { sender: { name: 'Bia Teste' } } }];
  await c.passar(); assert.equal((c.doc.ouvintes.mouseover ?? []).length, 1, 'um ouvinte só, mesmo reaplicando'); assert.equal((c.doc.ouvintes.scroll ?? []).length, 1);
  linhas[0]!.querySelector('h4')!.dispara('mouseover'); assert.equal(contar(c.doc, '#dd-pv'), 0, 'antes dos 450 ms nada aparece'); assert.equal(c.T.timers.at(-1)!.ms, 450);
  await c.timers(); const pv = c.doc.querySelector('#dd-pv')!; assert.ok(pv); assert.equal(pv.getAttribute('role'), 'tooltip'); assert.equal(pv.querySelector('.h b')!.textContent, 'Ana'); assert.equal(pv.querySelector('.tx')!.textContent, '<b>Quero marcar</b>'); assert.equal(pv.querySelector('.tx b'), null, 'texto de paciente nunca vira HTML');
  assert.equal(c.T.chamadas.filter((x) => x.c.includes('/messages')).length, 1);
  linhas[1]!.querySelector('h4')!.dispara('mouseover'); await c.timers(); assert.equal(contar(c.doc, '#dd-pv'), 1, 'uma caixa só'); linhas[0]!.querySelector('h4')!.dispara('mouseover'); await c.timers(); assert.equal(c.T.chamadas.filter((x) => x.c === 'conversations/31/messages').length, 1, 'cache de 60 s: não lê de novo');
  c.doc.dispara('mousedown'); assert.equal(contar(c.doc, '#dd-pv'), 0, 'clicar esconde');
  c.T.visual = false; await c.passar(); assert.equal((c.doc.ouvintes.mouseover ?? []).length, 0, 'sair do modo tira os ouvintes');
  const t = cena({ hover: false }); paraAPrevia(t, ['Ana Teste']); await t.passar(); assert.equal((t.doc.ouvintes.mouseover ?? []).length, 0, 'tela de toque: nada a escutar');
  assert.ok(c.T.chamadas.every((x) => x.m === 'GET'), 'só leitura');
});

test('PRÉVIA: o mesmo pedido em andamento é um só — passar o mouse de novo na mesma conversa enquanto o GET está no ar não dispara outro', async () => {
  let solta: (v: unknown) => void = () => {}; const msgs = { payload: [{ id: 2, message_type: 0, content: 'Quero marcar', created_at: Math.floor(AGORA / 1000) }] };
  const c = cena({ api: (m, cam) => { if (m === 'GET' && /conversations\/\d+\/messages/.test(cam)) return new Promise((r) => { solta = () => r(msgs); }); return Promise.resolve({}); } }); const { linhas } = paraAPrevia(c, ['Ana Teste', 'Bia Teste']);
  (c.T.loja as { getters: Record<string, unknown> }).getters.getAllConversations = [{ id: 31, meta: { sender: { name: 'Ana Teste' } } }, { id: 32, meta: { sender: { name: 'Bia Teste' } } }];
  await c.passar(); const pedidos = (id: number) => c.T.chamadas.filter((x) => x.c === `conversations/${id}/messages`).length;
  linhas[0]!.querySelector('h4')!.dispara('mouseover'); await c.timers(); assert.equal(pedidos(31), 1, 'o GET saiu');
  linhas[1]!.querySelector('h4')!.dispara('mouseover'); await c.timers(); linhas[0]!.querySelector('h4')!.dispara('mouseover'); await c.timers(); linhas[0]!.querySelector('h4')!.dispara('mouseover'); await c.timers();
  assert.equal(pedidos(31), 1, 'a mesma conversa com o GET no ar: continua um pedido só'); assert.equal(pedidos(32), 1, 'outra conversa tem o seu');
  solta(msgs); await esperar(); assert.ok(c.doc.querySelector('#dd-pv') || true);
  linhas[0]!.querySelector('h4')!.dispara('mouseover'); await c.timers(); assert.equal(pedidos(31), 1, 'e depois, o cache de 60 s');
});

test('NITS — a faixa «Consulta hoje» some em Atendido, Não compareceu, Desmarcado e Remarcado sem olhar acento nem maiúscula; o CSS que esconde o chip antigo pega só o do cabeçalho', () => {
  const L = pura<LCS>(LOGICA_CONSULTA_JS); const at = (sit: string) => ({ data_consulta: '2026-12-11', hora_consulta: '14:30', situacao_consulta: sit });
  for (const sit of ['Atendido', 'atendido', 'ATENDIDO', 'Não compareceu', 'nao compareceu', 'NÃO COMPARECEU', 'Desmarcado', 'desmarcado', 'REMARCADO', 'remarcado', ' Remarcado ']) assert.equal(L.dados(at(sit), AGORA, HORA_NORMAL), null, sit);
  for (const sit of ['Confirmado', 'Agendado', '', 'Compareceu']) assert.ok(L.dados(at(sit), AGORA, HORA_NORMAL), `«${sit}» segue com a faixa`);
  const regra = CSS_PACOTE2.split('\n').find((l) => l.includes('#dd-cs') && l.includes('[data-dd-wa-consulta]') && l.includes('display:none'))!; assert.ok(regra, 'a regra existe');
  assert.ok(regra.includes('.conversation--header--actions [data-dd-wa-consulta]'), 'só o chip do cabeçalho (as linhas da lista ficam como estão)');
});

test('LINHA «Todos ▾» e o menu «Etapa» nunca ficam abertos juntos: abrir um fecha o outro', async () => {
  const c = cena(); paraALinha(c); await c.passar(); const n0 = c.T.fechouEtapa;
  c.T.etapaAberta = true; botao(c.doc, 'dd-ln-at').click(); assert.equal(c.T.fechouEtapa, n0 + 1, 'abrir o «Todos» fecha o menu Etapa'); assert.equal(contar(c.doc, '#dd-ln-pop'), 1);
  c.T.etapaAberta = false; await c.passar(); assert.equal(contar(c.doc, '#dd-ln-pop'), 1, 'sem Etapa aberto, o «Todos» segue');
  c.T.etapaAberta = true; await c.passar(); assert.equal(contar(c.doc, '#dd-ln-pop'), 0, 'abriram o menu Etapa com o «Todos» aberto: o «Todos» fecha');
  c.T.etapaAberta = false; const n1 = c.T.fechouEtapa; botao(c.doc, 'dd-ln-at').click(); assert.equal(c.T.fechouEtapa, n1, 'com o menu Etapa fechado não há nada a fechar');
});

test('PRÉVIA: nome repetido na lista não adivinha de quem é; erro de rede mostra aviso curto', async () => {
  const c = cena({ api: async () => { throw new Error('x'); } }); const { linhas } = paraAPrevia(c, ['Ana Teste', 'Cris Teste']);
  (c.T.loja as { getters: Record<string, unknown> }).getters.getAllConversations = [{ id: 1, meta: { sender: { name: 'Ana Teste' } } }, { id: 2, meta: { sender: { name: 'Ana Teste' } } }, { id: 3, meta: { sender: { name: 'Cris Teste' } } }];
  await c.passar(); linhas[0]!.querySelector('h4')!.dispara('mouseover'); await c.timers(); assert.equal(contar(c.doc, '#dd-pv'), 0, 'nome repetido: nada a mostrar');
  linhas[1]!.querySelector('h4')!.dispara('mouseover'); await c.timers(); assert.equal(c.doc.querySelector('#dd-pv .vz')!.textContent, 'Não deu para carregar agora');
});

function paraOsExtras(c: ReturnType<typeof cena>) {
  const { doc } = c; const abre = no(doc, 'button', 'abre', {}, [], 'Etapa'); const et = no(doc, 'div', '', { 'data-dd-wa-etapa': '1' }, [abre]); et.rectP = rect(700, 60, 120, 32); doc.body.appendChild(et);
  const rb = no(doc, 'div', 'reply-box'); doc.body.appendChild(rb); return { et, abre, rb };
}

test('EXTRAS trilha: 5 tracinhos embaixo do botão «Etapa» (esq+10, base−3, largura−20), uma só, que acompanha a etapa e some se o botão some', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }) }); const { et, abre } = paraOsExtras(c); await c.passar();
  const t = c.doc.querySelector('.dd-ex-trilha')!; assert.ok(t); assert.equal(t.querySelectorAll('.p i').length, 5);
  assert.deepEqual([t.style.left, t.style.top, t.style.width], ['710px', '89px', '100px'], 'logo abaixo do botão, 10 px para dentro de cada lado');
  assert.deepEqual([...t.querySelectorAll('.p i')].map((i) => i.className), ['f', 'f', 'a', '', ''], 'Agendou acende o 3º'); assert.equal(t.title, 'Etapa: Agendado · clique para mudar');
  for (let i = 0; i < 5; i++) await c.passar(); assert.equal(contar(c.doc, '.dd-ex-trilha'), 1);
  t.click(); assert.equal(abre.clicks, 1, 'clicar na trilha abre o menu de etapas');
  (c.T.chat!.custom_attributes as Record<string, unknown>).etapa = 'Perdido'; await c.passar(); assert.equal(t.getAttribute('data-fora'), 'Perdido'); assert.ok([...t.querySelectorAll('.p i')].every((i) => i.className === ''));
  et.rectP = rect(700, 70, 140, 32); await c.passar(); assert.deepEqual([t.style.top, t.style.width], ['99px', '120px'], 'acompanha o botão se ele mexe');
  et.visivel = false; await c.passar(); assert.equal(contar(c.doc, '.dd-ex-trilha'), 0, 'botão escondido (celular): sem trilha solta');
  et.visivel = true; await c.passar(); assert.equal(contar(c.doc, '.dd-ex-trilha'), 1); c.T.visual = false; await c.passar(); assert.equal(contar(c.doc, '.dd-ex-trilha'), 0);
});

test('EXTRAS janela de 24 h: um aviso só dentro da caixa de resposta, só em canal WhatsApp oficial; muda de cor conforme o tempo; sai com «Atual»', async () => {
  const seg = AGORA / 1000; const c = cena({ chat: { ...chatBase(), messages: [{ message_type: 0, created_at: seg - 3600 }] } }); const { rb } = paraOsExtras(c);
  (c.T.loja as { getters: Record<string, unknown> }).getters['inboxes/getInbox'] = () => ({ channel_type: 'Channel::Whatsapp' }); await c.passar();
  const j = c.doc.querySelector('.dd-ex-janela')!; assert.equal(j.parentNode, rb); assert.equal(j.getAttribute('data-e'), 'ok'); assert.equal(j.textContent, 'Janela aberta · fecha em 23 h'); for (let i = 0; i < 4; i++) await c.passar(); assert.equal(contar(c.doc, '.dd-ex-janela'), 1);
  (c.T.chat!.messages as Array<{ created_at: number }>)[0]!.created_at = seg - 23 * 3600; await c.passar(); assert.equal(c.doc.querySelector('.dd-ex-janela')!.getAttribute('data-e'), 'pouco');
  (c.T.chat!.messages as Array<{ created_at: number }>)[0]!.created_at = seg - 40 * 3600; await c.passar(); assert.equal(c.doc.querySelector('.dd-ex-janela')!.getAttribute('data-e'), 'fechada');
  (c.T.loja as { getters: Record<string, unknown> }).getters['inboxes/getInbox'] = () => ({ channel_type: 'Channel::Api' }); await c.passar(); assert.equal(contar(c.doc, '.dd-ex-janela'), 0, 'outros canais não têm janela de 24 h');
  (c.T.loja as { getters: Record<string, unknown> }).getters['inboxes/getInbox'] = () => ({ channel_type: 'Channel::Whatsapp' }); await c.passar(); c.T.visual = false; await c.passar(); assert.equal(contar(c.doc, '.dd-ex-janela'), 0);
});

test('EXTRAS: não há Desfazer próprio — a etapa que muda (por clique, pela Sofia ou pela agenda) não mostra barra nenhuma daqui; o Desfazer é só a barra de 8 s do modo (PR 1), e o modo segue como estava', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Sofia qualifica' }) }); await c.passar(); const at = c.T.chat!.custom_attributes as Record<string, unknown>;
  at.etapa = 'Agendado'; await c.passar(); await c.passar(); at.etapa = 'Confirmado'; await c.passar(); assert.equal(c.T.desfez.length, 0, 'mudar a etapa não oferece nada pelos extras'); assert.equal(c.T.gravou.length, 0); assert.equal(c.T.desfeitos.length, 0);
  assert.ok(!JS_P2.includes('mostrarDesfazer') && !JS_P2.includes('desfazerAtributos') && !JS_P2.includes('escritaNossa') && !JS_P2.includes('exDesfazer'), 'nenhum caminho de Desfazer no pacote');
  assert.ok(!MODO.includes('escritaNossa') && !MODO.includes('desfeito'), 'o modo não ganhou marca nem variável nova para isso');
  assert.ok(MODO.includes('function mostrarDesfazer(rotulo, valor, volta){') && MODO.includes("'width 8s linear'") && MODO.includes('desfTempo = setTimeout(esconderDesfazer, 8000)'), 'a barra do modo é a de 8 s do PR 1, sem parâmetro novo');
});

test('EXTRAS atalhos: Ctrl+K abre UM menu rápido (busca sem acento, Esc fecha); ↓/↑/«/»/? só fora de campo de texto; saem com «Atual»', async () => {
  const c = cena(); const { rb } = paraOsExtras(c); await c.passar(); assert.equal((c.doc.ouvintes.keydown ?? []).length, 1);
  const ev = c.doc.dispara('keydown', { key: 'k', ctrlKey: true }); assert.equal(ev.prevenido, true); const menu = c.doc.querySelector('#dd-ex-menu')!; assert.ok(menu); assert.equal(menu.getAttribute('role'), 'dialog'); assert.equal(menu.getAttribute('aria-modal'), 'true');
  c.doc.dispara('keydown', { key: 'k', ctrlKey: true }); assert.equal(contar(c.doc, '#dd-ex-menu'), 0, 'Ctrl+K de novo fecha'); c.doc.dispara('keydown', { key: 'k', ctrlKey: true }); assert.equal(contar(c.doc, '#dd-ex-menu'), 1);
  const inp = c.doc.querySelector('#dd-ex-menu input')!; inp.value = 'proxima'; inp.dispara('input'); assert.deepEqual([...c.doc.querySelectorAll('#dd-ex-menu li')].map((l) => l.querySelector('span')!.textContent), ['Próxima conversa']);
  inp.dispara('keydown', { key: 'Escape' }); assert.equal(contar(c.doc, '#dd-ex-menu'), 0);
  c.doc.activeElement = null; // como no navegador: o campo saiu da tela com o menu, o foco volta ao corpo
  const campo = no(c.doc, 'textarea'); rb.appendChild(campo); const ev2 = campo.dispara('keydown', { key: '?' }); assert.equal(ev2.prevenido, false, 'digitando: o atalho não rouba a tecla'); assert.equal(contar(c.doc, '#dd-ex-ajuda'), 0);
  const ev3 = c.doc.body.dispara('keydown', { key: '?' }); assert.equal(ev3.prevenido, true); assert.equal(contar(c.doc, '#dd-ex-ajuda'), 1); c.doc.body.dispara('keydown', { key: 'Escape' }); assert.equal(contar(c.doc, '#dd-ex-ajuda'), 0);
  c.T.visual = false; await c.passar(); assert.equal((c.doc.ouvintes.keydown ?? []).length, 0); assert.equal(contar(c.doc, '#dd-ex-menu'), 0);
});

test('EXTRAS setas com janela, menu ou balão aberto (algoAberto do modo, ex.: .modal-mask do Chatwoot): não trocam de conversa; o «?» ainda fecha a ajuda; com a ajuda aberta as setas funcionam', async () => {
  const c = cena(); paraOsExtras(c); await c.passar();
  assert.equal(c.doc.body.dispara('keydown', { key: 'ArrowDown' }).prevenido, true, 'nada aberto: a seta é nossa');
  c.T.algoAberto = true;
  for (const k of ['ArrowDown', 'ArrowUp', '/']) assert.equal(c.doc.body.dispara('keydown', { key: k }).prevenido, false, k + ' com algo aberto: a tecla fica com quem está aberto');
  c.T.algoAberto = false; c.doc.body.dispara('keydown', { key: '?' }); assert.equal(contar(c.doc, '#dd-ex-ajuda'), 1);
  assert.equal(c.doc.querySelector('#dd-ex-ajuda')!.getAttribute('role'), 'region', 'a ajuda não é dialog: o algoAberto real não a conta');
  for (const k of ['ArrowDown', 'ArrowUp', '/']) assert.equal(c.doc.body.dispara('keydown', { key: k }).prevenido, true, k + ' com a ajuda aberta: a tecla que ela ensina funciona');
  c.T.algoAberto = true;
  assert.equal(c.doc.body.dispara('keydown', { key: '?' }).prevenido, true); assert.equal(contar(c.doc, '#dd-ex-ajuda'), 0, 'o «?» fecha a ajuda mesmo com outra coisa aberta');
});

test('EXTRAS setas e «/» só com o foco no corpo, na lista ou nas mensagens: foco num botão de painel SEM role (o «Editar contato» do 4.19.1) ou do painel do contato fica com a tecla', async () => {
  const c = cena(); paraOsExtras(c); await c.passar();
  const bt = no(c.doc, 'button', '', {}, [], 'Atualizar contato'); c.doc.body.appendChild(no(c.doc, 'div', 'fixed z-50', {}, [bt]));
  bt.focus();
  for (const k of ['ArrowDown', 'ArrowUp', '/', '?']) assert.equal(bt.dispara('keydown', { key: k }).prevenido, false, k + ' com o foco no botão do painel: a tecla é dele');
  assert.equal(contar(c.doc, '#dd-ex-ajuda'), 0);
  // foco dentro da lista de conversas ou das mensagens: as setas são nossas
  const li = no(c.doc, 'button', 'conversation'); c.doc.body.appendChild(no(c.doc, 'div', 'conversations-list', {}, [li]));
  li.focus(); assert.equal(li.dispara('keydown', { key: 'ArrowDown' }).prevenido, true, 'foco na lista: a seta anda');
  const m = no(c.doc, 'div', 'message-bubble-container'); c.doc.body.appendChild(no(c.doc, 'ul', 'conversation-panel', {}, [m]));
  m.focus(); assert.equal(m.dispara('keydown', { key: 'ArrowUp' }).prevenido, true, 'foco nas mensagens: a seta anda');
  bt.blur(); c.doc.activeElement = c.doc.body; assert.equal(c.doc.body.dispara('keydown', { key: 'ArrowDown' }).prevenido, true, 'foco no corpo: a seta anda');
});

test('EXTRAS iniciais coloridas: só um atributo com o índice da cor, igual para o mesmo nome, e sai com «Atual»', async () => {
  const c = cena(); const { doc } = c; const av = no(doc, 'div', 'group/avatar x'), av2 = no(doc, 'div', 'group/avatar y'); const l1 = no(doc, 'div', 'conversation', {}, [av, no(doc, 'h4', '', {}, [], 'Ana Teste')]), l2 = no(doc, 'div', 'conversation', {}, [av2, no(doc, 'h4', '', {}, [], ' ana teste ')]);
  doc.body.appendChild(no(doc, 'div', 'conversations-list', {}, [l1, l2])); await c.passar(); assert.ok(av.getAttribute('data-dd-ini') !== null); assert.equal(av.getAttribute('data-dd-ini'), av2.getAttribute('data-dd-ini'));
  c.T.visual = false; await c.passar(); assert.equal(av.getAttribute('data-dd-ini'), null);
});

test('PACOTE 2 junto: todas as peças no mesmo bloco, cada elemento uma vez só depois de várias passadas, e «Atual» (visual desligado) limpa TUDO sem sobrar nó nem ouvinte; ligar de novo volta', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado', attrs: { data_consulta: '2026-12-11', hora_consulta: '15:00', situacao_consulta: 'Agendado' } }) });
  paraALinha(c); const { ul } = paraAConversa(c); paraOsExtras(c); paraAPrevia(c, ['Ana Teste']);
  for (let i = 0; i < 6; i++) await c.passar();
  for (const sel of ['#dd-in', '#dd-cs', '.dd-ln-at', '.dd-ex-trilha']) assert.equal(contar(c.doc, sel), 1, sel); void ul;
  assert.ok(!c.doc.querySelector('#dd-prov') && !c.doc.querySelector('#dd-org-v') && !c.doc.querySelector('#dd-x-bt'), 'nenhum seletor de versão');
  const ouv = () => ['mouseover', 'scroll', 'mousedown', 'keydown', 'click'].map((t) => (c.doc.ouvintes[t] ?? []).length);
  c.T.visual = false; await c.passar(); for (const sel of ['#dd-in', '#dd-cs', '.dd-ln-at', '.dd-ex-trilha']) assert.equal(contar(c.doc, sel), 0, `sobrou ${sel}`);
  assert.deepEqual(ouv(), [0, 0, 0, 0, 0], 'nenhum ouvinte do documento sobra');
  c.T.visual = true; for (let i = 0; i < 3; i++) await c.passar(); for (const sel of ['#dd-in', '#dd-cs', '.dd-ln-at', '.dd-ex-trilha']) assert.equal(contar(c.doc, sel), 1, `voltou ${sel}`);
  assert.deepEqual(c.T.gravou, [], 'nada foi gravado em nenhum momento'); assert.deepEqual(c.T.chamadas.filter((x) => x.m !== 'GET'), [], 'nenhuma escrita de rede sem clique de pessoa');
});

test('PACOTE 2: uma peça que quebra não derruba as outras (cada uma no seu try)', async () => {
  const c = cena({ chat: chatBase() }); paraAConversa(c); c.rodar('lnAtualizar = function(){ throw new Error("boom"); }'); await c.passar(); assert.equal(contar(c.doc, '#dd-in'), 1, 'o início segue funcionando'); assert.doesNotThrow(() => c.rodar('atualizarPacote2()'));
});

// um aviso para quem mexer: dado pessoal nunca entra neste pacote nem nos testes dele
test('PACOTE 2: nenhum telefone, e-mail, token ou id de cliente no código nem nas fixtures', async () => {
  const { readFileSync } = await import('node:fs');
  for (const f of ['previa', 'inicio', 'linha', 'extras', 'consulta', 'pacote2']) {
    const t = readFileSync(new URL(`./chatwoot-aparencia-${f}.ts`, import.meta.url), 'utf8');
    assert.ok(!/\b\d{2}\s?9\d{4}[-\s]?\d{4}\b|\+?55\d{10,11}\b|[\w.]+@[\w-]+\.\w{2,}|sk-[A-Za-z0-9]{10,}|eyJ[A-Za-z0-9_-]{20,}/.test(t), `${f}: dado pessoal`);
  }
  const eu = readFileSync(new URL('./chatwoot-aparencia-pacote2a.test.ts', import.meta.url), 'utf8');
  assert.ok(!/\b\d{2}\s?9\d{4}[-\s]?\d{4}\b|\+?55\d{10,11}\b|[\w.]+@[\w-]+\.\w{2,}/.test(eu.replace(/@types|import /g, '')), 'testes: dado pessoal');
});

// ══════════ 4) o Desfazer dos extras e a hora da faixa (provas do sênior viradas em teste) ══════════


test('HORA em qualquer formato (9h, 9h30, 14H30, 09:30, 9:30): a faixa «Consulta hoje» mostra HH:MM normalizado; incompleto («14:3») não vira 14:00', async () => {
  assert.deepEqual(['9h', '9h30', '09:30', '9:30', ' 14:05 ', '19h', '9H', '14H30', '14:3', '14:', '14h30 da tarde', '24:00', '9:75', 'depois do almoço', '', null, 930].map((h) => HORA_NORMAL(h)), ['09:00', '09:30', '09:30', '09:30', '14:05', '19:00', '09:00', '14:30', '', '', '', '', '', '', '', '', ''], 'a função do CRM enxuto (a mesma da etiqueta «seg 07/12 às 9h»)');
  const L = pura<LCS>(LOGICA_CONSULTA_JS); const at = (h: string) => ({ data_consulta: '2026-12-11', hora_consulta: h, situacao_consulta: 'Confirmado' });
  assert.equal(L.dados(at('9h'), AGORA, HORA_NORMAL)!.hr, '09:00'); assert.equal(L.dados(at('9h30'), AGORA, HORA_NORMAL)!.hr, '09:30'); assert.equal(L.dados(at('9:30'), AGORA, HORA_NORMAL)!.min, -30); assert.equal(L.dados(at('sei lá'), AGORA, HORA_NORMAL)!.hr, '', 'texto que não é hora: faixa sem hora (e sem contagem)');
  const c = cena({ chat: chatBase({ etapa: 'Confirmado', attrs: { data_consulta: '2026-12-11', hora_consulta: '9h', situacao_consulta: 'Confirmado' } }) }); paraAConversa(c); await c.passar();
  assert.equal(c.doc.querySelector('#dd-cs b')!.textContent, 'Consulta hoje às 09:00'); assert.equal(c.doc.querySelector('#dd-cs .rel')!.textContent, 'passou há 1 h');
});
