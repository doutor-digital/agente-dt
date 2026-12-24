// PACOTE 3 do front do CRM Atende (aparência «WhatsApp Web»): o que ESCREVE — o guia da etapa «Compacto» com a trava (campos gravados junto com a etapa num POST só) e o rodapé «Período | Copiar lista» da lista.
// A prévia, o início, a fileira em uma linha («Todos ▾»), os extras e a faixa «Consulta hoje» são do PACOTE 2a e têm o seu arquivo (chatwoot-aparencia-pacote2a.test.ts): nada daquilo é repetido aqui.
// Dois grupos: (1) funções puras, (2) a cola com o DOM num DOM de mentira (chatwoot-aparencia-pacote2.fake.ts), sempre conferindo que reaplicar NÃO duplica nada. Só dado inventado: nenhum telefone, nome, id ou token real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { Doc, El, no, rect } from './chatwoot-aparencia-pacote2.fake.js';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { CSS_GUIA, LOGICA_GUIA_JS, GLUE_GUIA_JS, logicaGuiaJs } = await import('./chatwoot-aparencia-guia.js');
const { CSS_ORGANIZAR, LOGICA_ORGANIZAR_JS, logicaOrganizarJs } = await import('./chatwoot-aparencia-organizar.js');
const { CSS_LINHA } = await import('./chatwoot-aparencia-linha.js');
const { CSS_PACOTE2, logicaPacote2Js } = await import('./chatwoot-aparencia-pacote2.js');
const { modoWhatsappJs } = await import('./chatwoot-modo-whatsapp.js');
const { logicaCrmEnxutoJs } = await import('./chatwoot-crm-enxuto-logica.js');
const HORA_NORMAL = (new Function(`return ${logicaCrmEnxutoJs()}`)() as { horaNormal(h: unknown): string }).horaNormal; // a MESMA função que o menu.js usa (LOGICA.horaNormal)

const pura = <T>(js: string): T => new Function(js)() as T;
const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const esperar = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const AGORA = new Date(2026, 11, 11, 10, 0, 0).getTime(); // sexta, 11/12/2026, 10:00 (hora local): o relógio de mentira de todos os testes de cola

// ══════════ 1) funções puras ══════════
type LGU = {
  GUIA: Record<string, { campos: Array<[string, boolean]>; prox: [string, string] | null }>; REQ: Record<string, string[]>; AUTOV: Record<string, { k: string; v: unknown; txt: string }>; ONDE: Record<string, string>;
  faltaPara(n: string, real: (k: string) => unknown, tem: (k: string) => boolean): string[];
  mudancaDaEtapa(n: string, val: (k: string) => unknown, real: (k: string) => unknown, tem: (k: string) => boolean, ok: (k: string, v: unknown) => boolean): Record<string, unknown>;
  autoDaEtapa(n: string, ok: (k: string, v: unknown) => boolean): string; dadosGuia(e: string, alvo: string | null, val: (k: string) => unknown, tem: (k: string) => boolean): { total: number; feitos: number; falta: number; lista: Array<[string, boolean]> };
  textoFalta(r: string, n: string[]): string; pilula(f: number): string; percentual(t: number, f: number): number; rotuloBarra(t: number, f: number): string; mostraV(v: unknown): string; juntar(a: Record<string, unknown>, m: Record<string, unknown>): { antes: Record<string, unknown>; novo: Record<string, unknown> };
};
test('GUIA lógica: o que a etapa exige, o que falta, o POST único (campos + o que a etapa marca + etapa) e a barra de preenchidos', () => {
  const L = pura<LGU>(LOGICA_GUIA_JS);
  const tem = () => true, nunca = () => false;
  assert.deepEqual(L.faltaPara('Confirmado', (k) => (k === 'data_consulta' ? '2026-12-20' : ''), tem), ['hora_consulta']);
  assert.deepEqual(L.faltaPara('Confirmado', () => '', nunca), [], 'campo que o CRM da conta não tem não é exigido');
  assert.deepEqual(L.faltaPara('Compareceu', () => '', tem), [], 'etapa sem exigência não trava');
  assert.deepEqual(L.faltaPara('Fechou', (k) => (k === 'valor_fechado' ? 0 : ''), tem), ['programa'], 'zero é um valor preenchido; vazio não');
  const rascunho: Record<string, unknown> = { data_consulta: '2026-12-20', hora_consulta: '14:30' };
  const real: Record<string, unknown> = { data_consulta: '2026-12-19' };
  const mud = L.mudancaDaEtapa('Confirmado', (k) => rascunho[k], (k) => real[k], tem, () => true);
  assert.deepEqual(plain(mud), { data_consulta: '2026-12-20', hora_consulta: '14:30', situacao_consulta: 'Confirmado', etapa: 'Confirmado' }, 'um objeto só: campos + situação que a etapa marca + etapa');
  const semOpcao = L.mudancaDaEtapa('Confirmado', (k) => rascunho[k], (k) => real[k], tem, () => false);
  assert.equal('situacao_consulta' in semOpcao, false, 'se o CRM não tem a opção, a etapa não marca nada sozinha');
  assert.equal(L.autoDaEtapa('Confirmado', () => false), '');
  assert.match(L.autoDaEtapa('Confirmado', () => true), /Confirmado/);
  assert.equal(L.autoDaEtapa('Novo lead', () => true), '');
  const d = L.dadosGuia('Agendado', null, (k) => (k === 'data_consulta' ? 'x' : ''), tem);
  assert.equal(d.total, 4, 'pagamento antecipado é opcional e não entra na conta');
  assert.equal(d.feitos, 1); assert.equal(d.falta, 3);
  assert.equal(L.pilula(0), 'pronto'); assert.equal(L.pilula(1), 'falta 1'); assert.equal(L.pilula(3), 'faltam 3');
  assert.equal(L.percentual(4, 1), 25); assert.equal(L.percentual(0, 0), 100);
  assert.equal(L.rotuloBarra(4, 1), '1 de 4 preenchidos'); assert.equal(L.rotuloBarra(4, 4), 'Tudo preenchido');
  assert.match(L.textoFalta('Confirmado', ['Hora da consulta']), /^Para mudar para Confirmado falta: Hora da consulta\.$/);
  assert.match(L.textoFalta('Confirmado', ['A', 'B']), /faltam: A, B\./);
  assert.equal(L.mostraV('2026-12-20'), '20/12/2026'); assert.equal(L.mostraV(true), 'Sim');
  const j = L.juntar({ a: 1, b: 2 }, { b: 3, c: 4 });
  assert.deepEqual(plain(j.novo), { a: 1, b: 3, c: 4 }); assert.equal(j.antes.c, undefined); assert.equal('c' in j.antes, true, 'a chave nova entra no «antes» como indefinida (o Desfazer a apaga)');
  assert.equal(L.ONDE.origem, 'p', 'só a Origem é do contato');
  assert.deepEqual(Object.keys(L.AUTOV).sort(), ['Agendado', 'Compareceu', 'Confirmado'], '«Fechou» NÃO marca «Fechou tratamento» sozinha (viraria Purchase na Meta pela CAPI; compra falsa não tem desfazer)');
  assert.equal(L.mudancaDaEtapa('Fechou', () => 'x', () => '', () => true, () => true).fechou_tratamento, undefined);
  assert.equal(L.autoDaEtapa('Fechou', () => true), '');
});

type LORG = {
  PER: Array<[string, string]>; faixa(p: string, de: string, ate: string, agora: number): Date[] | null; rotPer(p: string, de: string, ate: string, agora: number): string; ramos(a: unknown): Array<Array<{ attribute_key: string }>>; montar(ap: unknown, extras: unknown[], padrao?: unknown[]): Array<{ attribute_key: string; query_operator: string | null }>;
  condPer(f: Date[] | null, agora: number, tz?: string): Array<Record<string, unknown>>; paraApi(l: unknown[]): Array<{ values: unknown; query_operator: string | null; timezone?: string }>;
  filtrarRelatorio(t: unknown[], f: Date[] | null, fora: number[]): Array<{ id: number }>; relatorioTexto(c: unknown[], ctx: unknown): string; iso(d: Date): string; dia(n: number, b: Date | null, agora: number): Date;
};
test('ORGANIZAR lógica: as 7 opções de período, as condições de data e o corpo da API com values SEMPRE em lista', () => {
  const L = pura<LORG>(LOGICA_ORGANIZAR_JS);
  assert.deepEqual(L.PER.map((p) => p[0]), ['qualquer', 'hoje', '7d', '1m', '3m', '1a', 'esc']);
  assert.equal(L.faixa('qualquer', '', '', AGORA), null);
  const hoje = L.faixa('hoje', '', '', AGORA)!; assert.equal(L.iso(hoje[0]!), '2026-12-11'); assert.equal(L.iso(hoje[1]!), '2026-12-11');
  const sem = L.faixa('7d', '', '', AGORA)!; assert.equal(L.iso(sem[0]!), '2026-12-05');
  assert.equal(L.iso(L.faixa('1m', '', '', AGORA)![0]!), '2026-11-11'); assert.equal(L.iso(L.faixa('3m', '', '', AGORA)![0]!), '2026-09-11'); assert.equal(L.iso(L.faixa('1a', '', '', AGORA)![0]!), '2025-12-11');
  assert.equal(L.rotPer('esc', '2026-11-01', '2026-11-15', AGORA), '01/11 a 15/11'); assert.equal(L.rotPer('7d', '', '', AGORA), 'Última semana'); assert.equal(L.rotPer('qualquer', '', '', AGORA), '');
  // até hoje: só «depois de»; até antes de hoje: também «antes de». Toda condição de data leva «timezone»: COM ele o servidor compara a meia-noite local («depois do dia 10» = a partir da meia-noite do dia 11),
  // SEM ele compararia o dia em UTC e sumiria quem chegou das 21h às 23h59 de São Paulo (date_filter_helper.rb do 4.19.1)
  const c1 = L.condPer(hoje, AGORA, 'America/Sao_Paulo'); assert.equal(c1.length, 1); assert.equal(c1[0]!.filter_operator, 'is_greater_than'); assert.equal(c1[0]!.values, '2026-12-10'); assert.equal(c1[0]!.timezone, 'America/Sao_Paulo');
  const esc = L.condPer(L.faixa('esc', '2026-11-01', '2026-11-15', AGORA), AGORA, 'America/Sao_Paulo'); assert.equal(esc.length, 2); assert.equal(esc[1]!.filter_operator, 'is_less_than'); assert.equal(esc[1]!.values, '2026-11-16'); assert.equal(esc[1]!.timezone, 'America/Sao_Paulo');
  assert.deepEqual(L.condPer(null, AGORA), []);
  const ex = [{ attribute_key: 'created_at', filter_operator: 'is_greater_than', values: '2026-12-04' }];
  assert.deepEqual(L.ramos([{ attribute_key: 'etapa' }, { attribute_key: 'created_at' }]).map((r) => r.map((x) => x.attribute_key)), [['etapa']], 'a data de antes sai');
  assert.deepEqual(L.montar([], [], [{ attribute_key: 'status' }]), [], 'sem filtro e sem extra: nada a aplicar');
  assert.deepEqual(L.montar([], ex, [{ attribute_key: 'status' }]).map((x) => `${x.attribute_key}:${x.query_operator}`), ['status:and', 'created_at:null'], 'sem filtro: aberta + a data');
  const um = L.montar([{ attribute_key: 'status', query_operator: 'and' }, { attribute_key: 'etapa', query_operator: 'and' }, { attribute_key: 'created_at', query_operator: null }], ex);
  assert.deepEqual(um.map((x) => `${x.attribute_key}:${x.query_operator}`), ['status:and', 'etapa:and', 'created_at:null'], 'a data antiga é trocada, não somada');
  // o chip «Esperando você» tem dois ramos (etapa OU etiqueta): a data entra nos DOIS, senão o «E» (que pesa mais) deixaria o outro ramo sem data
  const ou = L.montar([{ attribute_key: 'status', query_operator: 'and' }, { attribute_key: 'etapa', query_operator: 'or' }, { attribute_key: 'status', query_operator: 'AND' }, { attribute_key: 'labels', query_operator: null }], ex);
  assert.deepEqual(ou.map((x) => `${x.attribute_key}:${x.query_operator}`), ['status:and', 'etapa:and', 'created_at:or', 'status:and', 'labels:and', 'created_at:null']);
  const api = L.paraApi([
    { attribute_key: 'status', filter_operator: 'equal_to', values: [{ id: 'open', name: 'Aberta' }] },
    { attribute_key: 'etapa', filter_operator: 'equal_to', values: 'Agendado' },
    { attribute_key: 'assignee_id', filter_operator: 'is_not_present', values: undefined },
    { attribute_key: 'x', filter_operator: 'equal_to', values: { id: 7 } },
  ]);
  assert.deepEqual(plain(api.map((x) => x.values)), [['open'], ['Agendado'], [], [7]], 'values sempre lista: objeto vira [id], texto vira [texto], vazio vira []');
  assert.deepEqual(api.map((x) => x.query_operator), ['AND', 'AND', 'AND', null], 'operadores em maiúscula, como o PR 1');
  assert.deepEqual(L.paraApi([{ attribute_key: 'a', values: 1, query_operator: 'or' }, { attribute_key: 'b', values: 2, query_operator: null }]).map((x) => x.query_operator), ['OR', null], 'o «ou» do chip não vira «e»');
});

test('ORGANIZAR lógica: o relatório não leva Treinamento, respeita a faixa, não repete pessoa e vira texto para colar', () => {
  const L = pura<LORG>(LOGICA_ORGANIZAR_JS);
  const t = (d: Date) => Math.floor(d.getTime() / 1000);
  const dentro = t(new Date(2026, 11, 10, 15)), fora = t(new Date(2026, 10, 1, 15));
  const lista = [
    { id: 1, inbox_id: 1, created_at: dentro, meta: { sender: { id: 'a', name: 'Ana Teste' } }, custom_attributes: { etapa: 'Agendado', data_consulta: '2026-12-15', hora_consulta: '09:30' } },
    { id: 2, inbox_id: 1, created_at: dentro, meta: { sender: { id: 'a', name: 'Ana Teste' } }, custom_attributes: { etapa: 'Agendado' } },
    { id: 3, inbox_id: 9, created_at: dentro, meta: { sender: { id: 'b', name: 'Treino' } }, custom_attributes: {} },
    { id: 4, inbox_id: 1, created_at: fora, meta: { sender: { id: 'c', name: 'Caio Teste' } }, custom_attributes: {} },
    { id: 5, inbox_id: 1, created_at: dentro, meta: { sender: { id: 'd', name: 'Duda Teste' } }, custom_attributes: { etapa: 'Esperando humano' } },
  ];
  const f = L.faixa('7d', '', '', AGORA);
  const cs = L.filtrarRelatorio(lista, f, [9]);
  assert.deepEqual(cs.map((c) => c.id), [1, 5], 'sem Treinamento, só a faixa, uma conversa por pessoa');
  const txt = L.relatorioTexto(cs, { nome: 'Conversas', aba: 'Todos 5', faixa: f, per: '7d', rotulo: 'Última semana' });
  assert.match(txt, /^\*Conversas · última semana \(05\/12 a 11\/12\)\*\n2 conversas/);
  assert.match(txt, /\*Por etapa\*\n• Esperando atendimento: 1\n• Agendou: 1/);
  assert.match(txt, /• Ana Teste · Agendou · consulta 15\/12 09:30/);
  assert.equal(L.relatorioTexto([], { nome: 'Conversas', aba: '', faixa: null, per: 'qualquer', rotulo: '' }), '*Conversas*\n0 conversas');
});


// ══════════ 2) o que entra no menu.js ══════════
const JS_P3 = logicaGuiaJs() + '\n' + logicaOrganizarJs();
const JS_P2 = logicaPacote2Js();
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

test('PACOTE 3 CSS: todo seletor escopado em html[data-dd-wap][data-dd-wa], sem barra invertida, imagens só data:, movimento reduzido respeitado; nada repetido do que a fileira em uma linha (2a) já faz', () => {
  for (const [nome, css] of [['guia', CSS_GUIA], ['organizar', CSS_ORGANIZAR]] as const) {
    const sels = seletoresDe(css); assert.ok(sels.length > 5, nome);
    for (const s of sels) assert.ok(s.startsWith(ESC), `${nome}: seletor fora do escopo: ${s.slice(0, 90)}`);
    assert.ok(!css.includes('\\'), `${nome}: sem barra invertida`);
    for (const m of css.matchAll(/url\(([^)]*)\)/g)) assert.ok(/^"data:image\/svg\+xml,/.test(m[1]!), `${nome}: imagem fora de data: ${m[1]!.slice(0, 40)}`);
    assert.ok(!/@import|expression\(|javascript:/.test(css), nome);
    if (/animation|transition/.test(css)) assert.match(css, /prefers-reduced-motion: reduce/, `${nome}: tem movimento e não respeita a preferência`);
  }
  assert.ok(CSS_PACOTE2.includes(CSS_GUIA) && CSS_PACOTE2.includes(CSS_ORGANIZAR) && CSS_PACOTE2.includes(CSS_LINHA));
  // a fileira em uma linha, o «Todos ▾» e a roda do mouse são do módulo da linha: o organizar não pode tocar neles
  assert.ok(!/data-fe-barra|dd-org-at|flex-wrap|scrollbar|h-10/.test(CSS_ORGANIZAR), 'organizar: nada da fileira de filtros');
  assert.equal((CSS_PACOTE2.match(/#app \[data-fe-barra\]\{flex-wrap:nowrap/g) ?? []).length, 1, 'a fileira em uma linha entra UMA vez no CSS do pacote');
});

test('GUIA CSS (22/12): as chaves fecham e o bloco do celular pequeno (≤ 480 px) vem DEPOIS das regras base de mesmo peso — senão só a .cab mudava e o resto perdia pela ordem', () => {
  const sem = CSS_GUIA.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal((sem.match(/\{/g) ?? []).length, (sem.match(/\}/g) ?? []).length, 'chaves abertas e fechadas em igual número');
  let fundo = 0; for (const ch of sem) { if (ch === '{') fundo++; if (ch === '}') fundo--; assert.ok(fundo >= 0, 'nenhuma `}` solta'); }
  const ini = CSS_GUIA.indexOf('@media (max-width:480px){'); assert.ok(ini > 0, 'o bloco existe');
  for (const base of ['.cab{display:flex', '.bar{display:flex', '.faz{margin:12px 16px 4px', '.fds{display:flex', '.fim{margin:8px 16px 14px']) { const b = CSS_GUIA.indexOf(base); assert.ok(b > 0 && b < ini, `regra base «${base}» vem antes do bloco do celular`); }
  const bloco = CSS_GUIA.slice(ini, CSS_GUIA.indexOf('\n}\n', ini));
  for (const mudou of ['.cab{padding:10px 6px 0 12px}', '.bar{padding:8px 12px 0}', '.faz{margin:8px 12px 2px;font-size:12.5px;line-height:17px}', '.fds{padding:2px 12px 2px}', '.fim{margin:6px 12px 10px}']) assert.ok(bloco.includes(mudou), mudou);
});

test('PACOTE 3 CSS: celular (360 px) — cartão do guia cabe na tela, botão redondo de 44 px, alvos de 44 px, rodapé da lista com altura de toque', () => {
  assert.match(CSS_GUIA, /width:min\(312px,calc\(100vw - 32px\)\)/, 'o cartão nunca passa da largura da tela');
  const mob = CSS_GUIA.slice(CSS_GUIA.indexOf('@media (max-width:767px)'));
  assert.match(mob, /\.pill\{width:44px;height:44px\}/); assert.match(mob, /\.min\{flex-basis:44px;height:44px/); assert.match(mob, /\.ch button,[^{]*\.ir2\{height:44px\}/); assert.match(mob, /\.seg button,[^{]*\.ir,[^{]*\.cancel\{height:44px\}/); assert.match(mob, /font-size:16px/, '16 px no campo: o iPhone não dá zoom');
  assert.match(CSS_ORGANIZAR, /\.dd-org-pe\{[^}]*height:46px/); assert.match(CSS_ORGANIZAR, /\.dd-org-pe button\{[^}]*height:32px/);
});

test('PACOTE 3 JS: parseia, sem nada proibido, sem a fileira de filtros (é da linha) e com UM observador e UM laço de 1 s no modo inteiro', () => {
  assert.doesNotThrow(() => new Function(JS_P3.replace(/^/, 'function __t(){') + '}'), 'o bloco do pacote 3 parseia');
  assert.doesNotThrow(() => new Function(MODO), 'o menu.js inteiro parseia com o pacote dentro');
  assert.ok(!MODO.includes('__PACOTE2__'), 'o marcador foi trocado');
  assert.ok(MODO.includes('function guAtualizar()') && MODO.includes('function orgAtualizar()') && MODO.includes('try { guAtualizar(); }') && MODO.includes('try { orgLimpar(); }'), 'guia e organizar estão registrados no modo');
  assert.ok(!JS_P3.includes('`') && !JS_P3.includes('${'), 'sem crase nem ${ dentro do String.raw do modo');
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML|eval\(|new Function|XMLHttpRequest|sendBeacon|WebSocket|document\.write|fetch\(|localStorage|sessionStorage|importScripts/.test(JS_P3));
  assert.ok(!/\.value\s*=(?!=)|\.value\s*===/.test(JS_P3), 'valor inicial de campo vai por atributo; sem atribuir .value');
  assert.ok(!/MutationObserver|setInterval\(/.test(JS_P3), 'o pacote não cria observador nem laço: usa o do modo');
  assert.equal((MODO.match(/new MutationObserver/g) ?? []).length, 1); assert.equal((MODO.match(/setInterval\(/g) ?? []).length, 1);
  for (const proibido of ['#dd-prov', '#dd-org-v', '#dd-x-bt', 'dd-prov', 'dd-x-bt']) { assert.ok(!JS_P3.includes(proibido), proibido); assert.ok(!CSS_PACOTE2.includes(proibido), proibido); }
  assert.ok(!/__[A-Z0-9_]+__/.test(JS_P3), 'nada que o modo troque por engano');
  for (const morto of ['dd-org-at', '\\borgAt\\b', 'orgAbrirAbas', 'orgRolagem', 'orgFlVisto', 'wheel', 'dd-gu-pisca']) { const re = new RegExp(morto); assert.ok(!re.test(JS_P3) && !re.test(CSS_GUIA) && !re.test(CSS_ORGANIZAR), `${morto}: sobra da fileira (é da linha) ou código morto`); }
  assert.ok(JS_P3.includes("'#dd-org-pop'") || JS_P3.includes("'dd-org-pop'"), 'o menu do Período é o #dd-org-pop (o «Todos ▾» da linha é o #dd-ln-pop: nunca o mesmo id)');
});

test('PACOTE 3 JS: as ÚNICAS chamadas de rede são as definições e o contato (Origem) e a consulta de filtro do relatório; a conversa é gravada pelo caminho do modo; só as ações do próprio filtro da lista', () => {
  const chamadas = [...JS_P3.matchAll(/cwApi\('(\w+)',\s*'([^']*)'/g)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual([...new Set(chamadas)].sort(), ["GET contacts/", "GET custom_attribute_definitions?attribute_model=1", "POST contacts/", "POST conversations/filter?page=", "PUT contacts/"].sort());
  assert.ok(!/cwApi\('(DELETE|PATCH)'/.test(JS_P3));
  const post = JS_P3.match(/cwApi\('POST'[^;]*;/g) ?? []; assert.equal(post.length, 2); assert.ok(post.some((x) => x.includes("'conversations/filter?page='")), 'POST na consulta de filtro (não grava nada)');
  const destroy = post.filter((x) => x.includes("'/destroy_custom_attributes'")); assert.equal(destroy.length, 1, 'e a rota do Chatwoot que tira um atributo do contato (só no Desfazer da Origem)'); assert.ok(destroy[0]!.includes("'contacts/' + cid"));
  const put = JS_P3.match(/cwApi\('PUT'[^;]*;/g) ?? []; assert.equal(put.length, 2, 'gravar a Origem e desfazer'); for (const p of put) assert.ok(p.includes("'contacts/' + cid") && p.includes('custom_attributes'), 'PUT só em contacts/<id> com custom_attributes');
  assert.ok(!/toggle_status|assignments|\/labels|\/messages'\s*,\s*\{/.test(JS_P3), 'nunca envia mensagem, resolve, atribui nem mexe em etiqueta');
  const acoes = (JS_P3.match(/\.dispatch\('(\w+(?:\/\w+)?)'/g) ?? []).map((x) => x.slice(11, -1));
  assert.deepEqual([...new Set(acoes)].sort(), ['clearConversationFilters', 'conversationPage/reset', 'emptyAllConversations', 'fetchAllConversations', 'fetchFilteredConversations', 'setConversationFilters', 'updateChatListFilters'], 'só as ações do próprio filtro da lista (e a busca que o «Limpar filtros» nativo faz)');
  assert.ok(!/updateUISettings/.test(JS_P3), 'não mexe nas preferências da pessoa');
  const add = [...JS_P3.matchAll(/document\.addEventListener\('(\w+)'/g)].map((m) => m[1]).sort(), rem = [...JS_P3.matchAll(/document\.removeEventListener\('(\w+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual([...new Set(add)], [...new Set(rem)], 'todo ouvinte do documento tem a saída correspondente');
  // a gravação vai pelo caminho do modo (com a barra «Desfazer» de 8 s do PR 1): o pacote não tem barra nem duração própria
  assert.equal((JS_P3.match(/gravarAtributos\(/g) ?? []).length, 2, 'guia: campo e etapa');
  assert.ok(!/gravarAtributos\([^;]*,\s*\d+\)/.test(JS_P3), 'sem duração própria do Desfazer');
  assert.ok(MODO.includes('function mostrarDesfazer(rotulo, valor, volta)') && MODO.includes('function gravarAtributos(chat, mudancas, rotulo, valor)'));
});

// ══════════ 3) a cola com o DOM ══════════
type Chamada = { m: string; c: string; b: unknown };
type Teto = {
  visual: boolean; chat: Record<string, unknown> | null; defs: Record<string, unknown> | null; celular: boolean; chamadas: Chamada[]; gravou: Array<{ id?: number; mud: Record<string, unknown>; rot: string; val: unknown }>;
  desfez: Array<{ rot: string; val: unknown; volta: () => void }>; avisos: string[]; timers: Array<{ id: number; f: () => void; ms: number }>; copiado: string[]; despachos: Array<{ a: string; p: unknown }>; api: (m: string, c: string, b: unknown) => Promise<unknown>;
  loja: unknown; fechouEtapa: number; hover: boolean; sync: Record<string, unknown>; desfeitos: Array<{ id: number; antes: Record<string, unknown>; temEtapa: boolean; etapa: unknown }>; horaNormal: (h: unknown) => string;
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
  var defsCw = null, salvando = false, desfBarra = null, LOGICA = { horaNormal: __T.horaNormal };
  function desfazerAtributos(id, antes){ __T.desfeitos.push({ id: id, antes: JSON.parse(JSON.stringify(antes)), temEtapa: Object.prototype.hasOwnProperty.call(antes, 'etapa'), etapa: antes.etapa }); return Promise.resolve(); }
  function visualWap(){ return __T.visual; }
  function loja(){ return __T.loja; }
  function conversa(){ return __T.chat; }
  function chatComSobre(c){ return c; }
  function etapaAtual(c){ return String((c && c.custom_attributes && c.custom_attributes.etapa) || ''); }
  function nomeDaEtapa(g){ return g ? String(g) : ''; }
  function emTratamento(c){ var a = (c && c.custom_attributes) || {}; return String(a.funil || '').trim().toLowerCase() === 'tratamento' || !!String(a.etapa_tratamento || '').trim(); }
  function etapaDoTrat(c){ var a = (c && c.custom_attributes) || {}; return String(a.etapa_tratamento || '').trim() || 'Entrada'; }
  function nomeDoTrat(g){ return g ? String(g) : ''; }
  function mudancasDeSaida(){ return { funil: 'Comercial', etapa_tratamento: '' }; }
  function carregarDefs(){ defsCw = __T.defs; return Promise.resolve(defsCw); }
  function copiaAtributos(c){ var o = {}, a = (c && c.custom_attributes) || {}; for (var k in a) if (Object.prototype.hasOwnProperty.call(a, k)) o[k] = a[k]; return o; }
  function cwApi(m, c, b){ __T.chamadas.push({ m: m, c: c, b: b === undefined ? undefined : JSON.parse(JSON.stringify(b)) }); return __T.api(m, c, b === undefined ? undefined : JSON.parse(JSON.stringify(b))); }
  function gravarAtributos(chat, mud, rot, val){ __T.gravou.push({ id: chat.id, mud: JSON.parse(JSON.stringify(mud)), rot: rot, val: val }); if (__T.segurar) return new Promise(function(r){ __T.soltar = function(ok){ if (ok !== false) for (var k in mud) chat.custom_attributes[k] = mud[k]; r(ok !== false); }; }); if (__T.fixarChat) for (var k in mud) chat.custom_attributes[k] = mud[k]; return Promise.resolve(true); }
  function mostrarDesfazer(rot, val, volta){ __T.desfez.push({ rot: rot, val: val, volta: volta }); }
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

/** Monta a âncora do guia (o 🕘 à direita) e o menu «Etapa» com os itens que gravam. */
function paraOGuia(c: ReturnType<typeof cena>, opts: { ancora?: boolean; itens?: string[] } = {}) {
  const { doc } = c; const reg = no(doc, 'button', '', { 'data-dd-wa-reg-btn': '1' }); reg.rectP = rect(1300, 80, 32, 32); if (opts.ancora !== false) doc.body.appendChild(reg);
  const menu = no(doc, 'div', 'menu', {}, (opts.itens ?? ['Agendado', 'Confirmado', 'Compareceu', 'Fechou']).map((e) => no(doc, 'button', '', { 'data-grava': e }, [], e)));
  const abre = no(doc, 'button', 'abre', {}, [], 'Etapa'); const caixa = no(doc, 'div', '', { 'data-dd-wa-etapa': '1' }, [abre, menu]); doc.body.appendChild(caixa);
  return { reg, caixa, abre, item: (e: string) => menu.filhos.find((b) => b.getAttribute('data-grava') === e)! };
}
const pilula = (d: Doc) => d.querySelector('#dd-gu .pill')!;
const campoDoGuia = (d: Doc, k: string) => d.querySelector(`#dd-gu .fd[data-k="${k}"]`);
const entrada = (d: Doc, k: string) => d.querySelector(`#dd-gu-${k}`)!;
// digitar como a pessoa: data e hora gravam ao sair do campo (a digitação tem teclas; o «change» sozinho é o seletor nativo e espera meio segundo)
function digitar(e: El, v: string) { const dh = e.type === 'date' || e.type === 'time' || e.id === 'dd-gu-hora_consulta'; if (dh) e.dispara('keydown', { key: '0' }); e.value = v; e.dispara('change'); if (dh) e.dispara('blur', { relatedTarget: null }); }

test('GUIA: botão redondo com o número (ou ✓), o texto só na dica e no aria-label; o cartão abre por baixo; Esc fecha; uma só instância mesmo reaplicando 5 vezes', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }) }); paraOGuia(c); await c.passar();
  const gu = c.doc.querySelector('#dd-gu')!; assert.ok(gu, 'o guia entrou');
  const p = pilula(c.doc); assert.equal(p.tag, 'button'); assert.equal(p.textContent.replace(/\s+/g, ' ').trim().startsWith('Agendado · faltam 4'), true, 'o texto («Agendado · faltam 4») vive na dica da pílula');
  assert.equal(p.getAttribute('aria-label'), 'Guia da etapa: Agendado · faltam 4'); assert.equal(p.querySelector('.dica')!.textContent, 'Agendado · faltam 4'); assert.equal(p.querySelector('b')!.textContent, '4'); assert.equal(p.getAttribute('aria-expanded'), 'false');
  assert.equal(gu.style.top, '136px', 'embaixo do 🕘 (112 + 24: vão de 10 e o nome «Registros» escrito embaixo dele)'); assert.equal(gu.style.right, '34px', 'alinhado à direita do 🕘 (1366 - 1332)');
  for (let i = 0; i < 5; i++) await c.passar();
  assert.equal(contar(c.doc, '#dd-gu'), 1, 'reaplicar não duplica');
  const extra = c.doc.createElement('div'); extra.id = 'dd-gu'; c.doc.body.appendChild(extra); await c.passar(); assert.equal(contar(c.doc, '#dd-gu'), 1, 'sobra de reaplicação é removida');
  p.click(); await c.passar(); assert.ok(c.doc.querySelector('#dd-gu')!.classes().includes('ab')); assert.equal(pilula(c.doc).getAttribute('aria-expanded'), 'true');
  assert.equal(c.doc.querySelector('#dd-gu .et')!.textContent, 'Agendado'); assert.equal(c.doc.querySelector('#dd-gu .bar span')!.textContent, '0 de 4 preenchidos');
  c.doc.querySelector('#dd-gu')!.dispara('keydown', { key: 'Escape' }); assert.equal(c.doc.querySelector('#dd-gu')!.classes().includes('ab'), false, 'Esc fecha');
  assert.equal(c.T.gravou.length + c.T.chamadas.filter((x) => x.m !== 'GET').length, 0, 'abrir e fechar não grava nada');
});

test('GUIA: etapa sem pendência mostra ✓ verde (sem número); pílula some sem conversa, sem âncora e com o painel do contato aberto no celular', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Sofia qualifica' }) }); paraOGuia(c); await c.passar();
  const b = pilula(c.doc).querySelector('b')!; assert.equal(b.textContent, '✓'); assert.ok(b.classes().includes('ok')); assert.equal(pilula(c.doc).getAttribute('aria-label'), 'Guia da etapa: Sofia qualifica · pronto');
  c.T.chat = null; await c.passar(); assert.equal(contar(c.doc, '#dd-gu'), 0, 'sem conversa: nada');
  const d = cena({ chat: chatBase() }); const gd = paraOGuia(d, { ancora: false }); await d.passar(); assert.equal(contar(d.doc, '#dd-gu'), 0, 'sem o 🕘 na tela: nada flutuando solto');
  gd.reg.rectP = rect(0, 0, 0, 0); d.doc.body.appendChild(gd.reg); await d.passar(); assert.equal(contar(d.doc, '#dd-gu'), 0, '🕘 escondido e sem as variáveis do modo: sem âncora, sem guia');
  d.doc.documentElement.style.setProperty('--dd-wa-ferr-topo', '120px'); d.doc.documentElement.style.setProperty('--dd-wa-ferr-dir', '16px'); await d.passar();
  assert.equal(d.doc.querySelector('#dd-gu')!.style.top, '176px', 'no celular o 🕘 está escondido: usa o lugar medido pelo modo (+56, o 2º círculo)'); assert.equal(d.doc.querySelector('#dd-gu')!.style.right, '16px');
  const e = cena({ chat: chatBase(), largura: 360 }); const g = paraOGuia(e); g.reg.rectP = rect(0, 0, 0, 0); e.doc.documentElement.style.setProperty('--dd-wa-ferr-topo', '100px'); e.doc.documentElement.style.setProperty('--dd-wa-ferr-dir', '12px'); await e.passar();
  assert.equal(contar(e.doc, '#dd-gu'), 1, '360 px: o botão existe'); const sec = no(e.doc, 'section', '', {}, [no(e.doc, 'div', 'max-w-sm fixed')]); e.doc.body.appendChild(sec); await e.passar(); assert.equal(contar(e.doc, '#dd-gu'), 0, 'painel do contato aberto no celular: o guia sai da frente');
});

test('GUIA: campos do guia gravam DE VERDADE só quando a pessoa muda o campo (pelo caminho do modo, com a barra Desfazer do modo); nada grava ao abrir ou desenhar', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }) }); paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar();
  assert.equal(c.T.gravou.length, 0); assert.deepEqual(c.T.chamadas.filter((x) => x.m !== 'GET'), []);
  assert.deepEqual([...c.doc.querySelectorAll('#dd-gu .fd')].map((f) => f.getAttribute('data-k')), ['data_consulta', 'hora_consulta', 'categoria_consulta', 'quem_agendou'], 'campos da etapa que a conta tem (pagamento_antecipado não existe nesta conta: não aparece)');
  const i = entrada(c.doc, 'data_consulta'); assert.equal(i.type, 'date'); digitar(i, '2026-12-20'); await esperar();
  assert.equal(c.T.gravou.length, 1); assert.deepEqual(c.T.gravou[0]!.mud, { data_consulta: '2026-12-20' }); assert.equal(c.T.gravou[0]!.rot, 'Data da consulta:'); assert.equal(c.T.gravou[0]!.val, '20/12/2026');
  const cat = c.doc.querySelectorAll('#dd-gu .fd[data-k="categoria_consulta"] .seg button'); assert.deepEqual([...cat].map((b) => b.textContent), ['Avaliação', 'Retorno', 'Sessão'], '3 opções: botões lado a lado'); cat[1]!.click(); await esperar();
  assert.deepEqual(c.T.gravou[1]!.mud, { categoria_consulta: 'Retorno' });
  const hoje = c.doc.querySelectorAll('#dd-gu .fd[data-k="data_consulta"] .ch button'); assert.deepEqual([...hoje].map((b) => b.textContent), ['Hoje', 'Amanhã']); hoje[1]!.click(); await esperar();
  assert.deepEqual(c.T.gravou[2]!.mud, { data_consulta: '2026-12-12' }, 'Amanhã = o dia seguinte do relógio');
  const eu = c.doc.querySelectorAll('#dd-gu .fd[data-k="quem_agendou"] .ch button'); assert.deepEqual([...eu].map((b) => b.textContent), ['Eu']); eu[0]!.click(); await esperar();
  assert.deepEqual(c.T.gravou[3]!.mud, { quem_agendou: 'Atendente Teste' });
  assert.ok(c.T.chamadas.every((x) => x.m === 'GET'), 'a conversa é gravada pelo caminho do modo: o guia em si só lê');
});

test('GUIA: a Origem é do CONTATO: lê, junta com o que já existe, grava com PUT em contacts, oferece o Desfazer do modo e o desfazer devolve o valor de antes', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Novo lead' }) }); paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar();
  const sel = entrada(c.doc, 'origem'); assert.ok(sel, 'campo Origem (lista longa vira seletor)'); assert.equal(sel.tag, 'select');
  assert.deepEqual([...sel.querySelectorAll('option')].map((o) => o.textContent), ['Escolha…', 'Anúncio', 'Indicação', 'Instagram', 'Google', 'Outro']);
  assert.equal(sel.querySelectorAll('option').find((o) => o.selected)!.textContent, 'Google', 'o valor atual vem marcado');
  assert.deepEqual(c.T.chamadas.filter((x) => x.m === 'PUT'), []);
  digitar(sel, 'Indicação'); await esperar();
  const put = c.T.chamadas.filter((x) => x.m === 'PUT'); assert.equal(put.length, 1); assert.equal(put[0]!.c, 'contacts/5'); assert.deepEqual(put[0]!.b, { custom_attributes: { origem: 'Indicação', outro: 'x' } }, 'junta com o que o contato já tinha: nada se perde');
  assert.equal(c.T.desfez.length, 1); assert.equal(c.T.desfez[0]!.rot, 'Origem:'); assert.equal(c.T.desfez[0]!.val, 'Indicação');
  c.T.desfez[0]!.volta(); await esperar();
  const put2 = c.T.chamadas.filter((x) => x.m === 'PUT'); assert.equal(put2.length, 2); assert.deepEqual(put2[1]!.b, { custom_attributes: { origem: 'Google' } }, 'desfazer devolve o valor de antes (o PUT mescla, então só a chave desfeita)');
  assert.deepEqual(c.T.avisos, ['Desfeito.'], '«Desfeito.» só depois de reler o contato e conferir');
});

test('GUIA: falha ao gravar a Origem não perde dado, avisa e libera de novo', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Novo lead' }), api: async (m, cam) => { if (cam.startsWith('custom_attribute_definitions')) return DEFS_CONTATO; if (m === 'GET') return { payload: { custom_attributes: { origem: 'Google' } } }; throw Object.assign(new Error('x'), { status: 500 }); } });
  paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar(); digitar(entrada(c.doc, 'origem'), 'Outro'); await esperar();
  assert.equal(c.T.desfez.length, 0); assert.deepEqual(c.T.avisos, ['falhou']); assert.equal(c.rodar('salvando'), false, 'o cadeado de gravação solta');
});

async function abrirTrava(c: ReturnType<typeof cena>, destino: string) {
  const m = paraOGuia(c, { itens: ['Agendado', 'Confirmado', 'Compareceu', 'Fechou', 'Resgate', 'Esperando humano', 'Perdido', 'Frio', 'Pós-consulta'] }); await c.passar(); await esperar();
  const ev = m.item(destino).dispara('click'); await c.passar(); return { m, ev };
}

test('TRAVA: etapa que exige campo e o campo está faltando NÃO passa; o cartão abre pedindo o que falta e o botão «Mudar» só liga com tudo preenchido; tudo vai num POST só', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado', attrs: { data_consulta: '2026-12-15' } }) });
  const { ev } = await abrirTrava(c, 'Confirmado');
  assert.equal(ev.prevenido, true, 'o clique do menu foi barrado'); assert.equal(c.T.fechouEtapa, 1, 'o menu da etapa fecha'); assert.equal(c.T.gravou.length, 0);
  const gu = c.doc.querySelector('#dd-gu')!; assert.ok(gu.classes().includes('ab') && gu.getAttribute('data-trava') === '1');
  assert.equal(c.doc.querySelector('#dd-gu .msg')!.textContent, 'Para mudar para Confirmado falta: Hora da consulta.'); assert.equal(c.doc.querySelector('#dd-gu .sup')!.textContent, 'Para mudar a etapa para');
  assert.deepEqual([...c.doc.querySelectorAll('#dd-gu .fd')].map((f) => f.getAttribute('data-k')), ['data_consulta', 'hora_consulta']);
  const ir = c.doc.querySelector('#dd-gu .ir')!; assert.equal(ir.disabled, true); assert.equal(ir.textContent, 'Mudar para Confirmado'); assert.match(c.doc.querySelector('#dd-gu .auto')!.textContent, /Confirmado/, 'avisa o que a etapa marca sozinha');
  const hCampo = entrada(c.doc, 'hora_consulta'); digitar(hCampo, '14:30'); await esperar(); await c.passar();
  assert.equal(c.doc.querySelector('#dd-gu .ir')!.disabled, false, 'com o foco ainda no campo o cartão não é refeito, mas o «Mudar» liga no lugar'); assert.equal(entrada(c.doc, 'hora_consulta'), hCampo, 'o campo em que se digita é o mesmo nó');
  hCampo.blur(); await c.passar();
  assert.equal(c.T.gravou.length, 0, 'na trava os campos são rascunho: nada grava antes de «Mudar»'); assert.deepEqual(c.T.chamadas.filter((x) => x.m !== 'GET'), []);
  assert.equal(c.doc.querySelector('#dd-gu .ir')!.disabled, false, 'tudo preenchido: libera'); assert.equal(c.doc.querySelector('#dd-gu .fd[data-k="hora_consulta"] label em')!.textContent, 'grava ao mudar');
  c.doc.querySelector('#dd-gu .ir')!.click(); await esperar();
  assert.equal(c.T.gravou.length, 1, 'UMA gravação só'); assert.deepEqual(c.T.gravou[0]!.mud, { hora_consulta: '14:30', situacao_consulta: 'Confirmado', etapa: 'Confirmado' }, 'campo + o que a etapa marca + etapa, juntos (a data já estava gravada e não repete)');
  assert.equal(c.T.gravou[0]!.rot, 'Etapa:'); assert.equal(c.T.gravou[0]!.val, 'Confirmado');
  await c.passar(); assert.equal(c.doc.querySelector('#dd-gu')!.classes().includes('ab'), false, 'depois de mudar o cartão recolhe');
});

test('TRAVA: Cancelar (ou ×, ou Esc) descarta o rascunho e não grava nada; a situação da consulta só é marcada se o CRM tem essa opção', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }) }); await abrirTrava(c, 'Confirmado');
  digitar(entrada(c.doc, 'hora_consulta'), '09:00'); await esperar(); await c.passar();
  c.doc.querySelector('#dd-gu .cancel')!.click(); await c.passar();
  assert.equal(c.T.gravou.length, 0); assert.equal(c.doc.querySelector('#dd-gu')!.classes().includes('ab'), false); assert.equal(c.doc.querySelector('#dd-gu')!.getAttribute('data-trava'), null);
  await abrirTrava(cena({ chat: chatBase({ etapa: 'Agendado' }) }), 'Confirmado');
  const d = cena({ chat: chatBase({ etapa: 'Agendado', attrs: { data_consulta: '2026-12-15', hora_consulta: '10:00' } }) }); (d.T.defs as Record<string, { attribute_values?: string[] }>).situacao_consulta!.attribute_values = ['Agendado', 'Atendido'];
  paraOGuia(d); await d.passar(); await esperar();
  const ev = d.doc.querySelector('[data-grava="Confirmado"]')!.dispara('click'); assert.equal(ev.prevenido, false, 'campos já gravados: a trava deixa passar, o menu segue como sempre foi');
  const e = cena({ chat: chatBase({ etapa: 'Agendado' }) }); (e.T.defs as Record<string, { attribute_values?: string[] }>).situacao_consulta!.attribute_values = ['Agendado', 'Atendido'];
  await abrirTrava(e, 'Confirmado'); digitar(entrada(e.doc, 'data_consulta'), '2026-12-15'); digitar(entrada(e.doc, 'hora_consulta'), '10:00'); await esperar(); await e.passar();
  assert.equal(e.doc.querySelector('#dd-gu .auto'), null, 'sem a opção «Confirmado» no CRM não há aviso'); e.doc.querySelector('#dd-gu .ir')!.click(); await esperar();
  assert.deepEqual(e.T.gravou[0]!.mud, { data_consulta: '2026-12-15', hora_consulta: '10:00', etapa: 'Confirmado' }, 'nada de marcar opção que o CRM não tem');
});

test('TRAVA: sem as definições lidas (rede caiu) ou com campo que a conta não tem, a trava NÃO segura; outras etapas e outros botões passam; Esc e troca de conversa soltam o rascunho', async () => {
  const a = cena({ chat: chatBase({ etapa: 'Agendado' }), defs: false });
  const ma = paraOGuia(a); a.rodar('guCarregarContato()'); await a.passar(); (a.rodar('defsCw = null') as unknown);
  assert.equal(ma.item('Confirmado').dispara('click').prevenido, false, 'sem defs: segue como sempre');
  const b = cena({ chat: chatBase({ etapa: 'Agendado' }) }); delete (b.T.defs as Record<string, unknown>).hora_consulta;
  const { ev } = await abrirTrava(b, 'Confirmado'); assert.equal(ev.prevenido, true); assert.deepEqual([...b.doc.querySelectorAll('#dd-gu .fd')].map((f) => f.getAttribute('data-k')), ['data_consulta'], 'campo que a conta não tem não é pedido');
  const c = cena({ chat: chatBase({ etapa: 'Confirmado' }) }); const mc = paraOGuia(c); await c.passar(); await esperar();
  assert.equal(mc.item('Compareceu').dispara('click').prevenido, false, 'etapa sem exigência passa');
  const outro = no(c.doc, 'button', '', {}, [], 'Resolver'); c.doc.body.appendChild(outro); assert.equal(outro.dispara('click').prevenido, false, 'clique fora do menu da etapa nunca é tocado');
  const d = cena({ chat: chatBase({ etapa: 'Agendado' }) }); await abrirTrava(d, 'Confirmado'); d.doc.querySelector('#dd-gu')!.dispara('keydown', { key: 'Escape' }); await d.passar();
  assert.equal(d.doc.querySelector('#dd-gu')!.getAttribute('data-trava'), null, 'Esc cancela a trava');
  const e = cena({ chat: chatBase({ etapa: 'Agendado' }) }); await abrirTrava(e, 'Confirmado'); e.T.chat = { ...chatBase({ etapa: 'Agendado' }), id: 12 }; await e.passar();
  assert.equal(e.doc.querySelector('#dd-gu')!.classes().includes('ab'), false, 'trocar de conversa fecha o cartão: nunca grava no paciente errado'); assert.equal(e.doc.querySelector('#dd-gu')!.getAttribute('data-trava'), null);
});

test('GUIA: sem o botão «Etapa» na tela (sem conversa aberta, barra aberta) o guia não faz NENHUMA leitura de rede', async () => {
  const c = cena({ chat: chatBase() }); await c.passar(); assert.equal(c.T.chamadas.length, 0);
  paraOGuia(c); await c.passar(); assert.ok(c.T.chamadas.some((x) => x.c.startsWith('custom_attribute_definitions?attribute_model=1')), 'com o botão, lê as definições do contato (uma vez)');
  const antes = c.T.chamadas.length; for (let i = 0; i < 4; i++) await c.passar(); assert.equal(c.T.chamadas.length, antes, 'e não repete a cada passada');
});

// ── organizar ──
function paraOrganizar(c: ReturnType<typeof cena>, opts: { abas?: boolean; chips?: boolean } = {}) {
  const { doc } = c; const wl = no(doc, 'div', 'conversations-list-wrap'); wl.rectP = rect(0, 100, 360, 540);
  const abas = opts.abas === false ? null : no(doc, 'div', 'h-10', {}, [no(doc, 'ul', '', {}, [['Minhas', 3, false], ['Não atribuídas', 2, false], ['Todos', 9, true]].map(([t, n, on]) => no(doc, 'li', '', {}, [no(doc, 'a', on ? 'after:opacity-100' : '', {}, [no(doc, 'span', '', {}, [], String(n))], undefined)]))) ]);
  if (abas) { const links = abas.querySelectorAll('a'); ['Minhas', 'Não atribuídas', 'Todos'].forEach((t, i) => { links[i]!.insertBefore(doc.createTextNode(' '), links[i]!.firstChild); links[i]!.insertBefore(doc.createTextNode(t), links[i]!.firstChild); }); }
  const barra = no(doc, 'div', '', { 'data-fe-barra': '1' }, ['tudo', 'esp', 'agend'].map((id) => no(doc, 'button', '', { 'data-id': id, 'aria-pressed': id === 'tudo' ? 'true' : 'false' }, [], id === 'tudo' ? 'Tudo' : id === 'esp' ? 'Esperando você 4' : 'Agendados')));
  if (abas) wl.appendChild(abas); if (opts.chips !== false) wl.appendChild(barra); doc.body.appendChild(wl); return { wl, barra, abas };
}
const botao = (d: Doc, cls: string) => d.querySelector(`.${cls}`)!;

test('ORGANIZAR rodapé no celular: sobe o que a barra fixa de baixo cobre (margem = a sobreposição); no computador a margem é 0', async () => {
  const c = cena({ largura: 360, altura: 640 }); const o = paraOrganizar(c); const nav = no(c.doc, 'nav'); nav.rectP = rect(0, 584, 360, 56); nav.position = 'fixed'; c.doc.body.appendChild(nav); await c.passar();
  assert.equal(botao(c.doc, 'dd-org-pe').style.marginBottom, '56px', 'nada de «Período | Copiar lista» escondido atrás do menu');
  nav.position = 'static'; await c.passar(); assert.equal(botao(c.doc, 'dd-org-pe').style.marginBottom, '', 'sem barra fixa: margem zero');
  nav.position = 'fixed'; nav.rectP = rect(0, 0, 200, 56); await c.passar(); assert.equal(botao(c.doc, 'dd-org-pe').style.marginBottom, '', 'barra fixa de CIMA não conta'); void o;
});

function filtroAtual(c: ReturnType<typeof cena>, l: unknown[]) { (c.T.loja as { getters: Record<string, unknown> }).getters.getAppliedConversationFiltersV2 = l; }

test('ORGANIZAR período: abre o menu com 7 opções, escolher aplica o filtro nativo (values SEMPRE em lista), o botão mostra o período com «×» e «×» tira; ouvintes do documento só enquanto aberto', async () => {
  const c = cena(); paraOrganizar(c); filtroAtual(c, [{ attribute_key: 'status', filter_operator: 'equal_to', values: [{ id: 'open', name: 'Aberta' }], query_operator: 'and' }, { attribute_key: 'etapa', filter_operator: 'equal_to', values: 'Agendado', query_operator: null }]); await c.passar();
  const cal = botao(c.doc, 'dd-org-cal'); assert.equal(cal.getAttribute('aria-label'), 'Filtrar por período (quando chegaram)');
  const regs: string[] = []; const orig = c.doc.addEventListener.bind(c.doc), origR = c.doc.removeEventListener.bind(c.doc);
  c.doc.addEventListener = (t: string, f: never, k?: never) => { regs.push('+' + t); orig(t, f, k); }; c.doc.removeEventListener = (t: string, f: never) => { regs.push('-' + t); origR(t, f); };
  cal.click(); const pop = c.doc.querySelector('#dd-org-pop')!; assert.ok(pop); assert.equal(pop.getAttribute('role'), 'dialog'); assert.deepEqual([...pop.querySelectorAll('button.o')].map((b) => b.firstChild!.textContent), ['Qualquer data', 'Hoje', 'Última semana', 'Último mês', 'Últimos 3 meses', 'Último ano', 'Escolher datas…']);
  assert.deepEqual(regs.sort(), ['+keydown', '+mousedown'], 'ouvintes entram ao abrir'); cal.click(); assert.equal(contar(c.doc, '#dd-org-pop'), 0, 'clicar de novo fecha'); assert.deepEqual(regs.sort(), ['+keydown', '+mousedown', '-keydown', '-mousedown'], 'e saem ao fechar');
  cal.click(); c.doc.querySelectorAll('#dd-org-pop button.o')[2]!.click(); await c.passar();
  assert.equal(contar(c.doc, '#dd-org-pop'), 0);
  const acoes = c.T.despachos.map((d) => d.a); assert.deepEqual(acoes, ['setConversationFilters', 'conversationPage/reset', 'emptyAllConversations', 'fetchFilteredConversations']);
  const tela = c.T.despachos[0]!.p as Array<{ attribute_key: string; query_operator: string | null }>; assert.deepEqual(tela.map((x) => x.attribute_key), ['status', 'etapa', 'created_at'], 'o filtro de antes fica e a data entra');
  const api = (c.T.despachos[3]!.p as { queryData: { payload: Array<{ values: unknown; query_operator: string | null }> }; page: number }); assert.equal(api.page, 1);
  assert.ok(api.queryData.payload.every((x) => Array.isArray(x.values)), 'values SEMPRE em lista'); assert.deepEqual(api.queryData.payload.map((x) => x.query_operator), ['AND', 'AND', null]); assert.deepEqual(api.queryData.payload[0]!.values, ['open']);
  assert.equal((api.queryData.payload[2]!.values as string[])[0], '2026-12-04', 'última semana: do dia 5 (a API compara «depois do dia 4»)');
  assert.equal(botao(c.doc, 'dd-org-cal').firstChild!.textContent, 'Última semana'); assert.equal(botao(c.doc, 'dd-org-cal').getAttribute('aria-label'), 'Período: Última semana');
  filtroAtual(c, [...(tela as unknown[])]); c.T.despachos.length = 0; const x = botao(c.doc, 'dd-org-cal').querySelector('b')!; assert.equal(x.title, 'Tirar o período'); x.dispara('click'); await c.passar();
  assert.equal(c.T.despachos[0]!.a, 'setConversationFilters'); assert.deepEqual((c.T.despachos[0]!.p as Array<{ attribute_key: string }>).map((y) => y.attribute_key), ['status', 'etapa'], 'tirar o período tira só a data'); assert.equal(botao(c.doc, 'dd-org-cal').textContent, 'Período');
});

test('ORGANIZAR período: sem outro filtro «Qualquer data» limpa pelo botão «Tudo» do PR 1; «Escolher datas…» pede De e Até e só aplica com as duas e na ordem certa', async () => {
  const c = cena(); const o = paraOrganizar(c); await c.passar();
  botao(c.doc, 'dd-org-cal').click(); c.doc.querySelectorAll('#dd-org-pop button.o')[6]!.click(); await c.passar();
  const datas = c.doc.querySelectorAll('#dd-org-pop .dt input'); assert.equal(datas.length, 2); assert.equal(datas[0]!.getAttribute('aria-label'), 'De'); assert.equal(datas[1]!.getAttribute('aria-label'), 'Até'); assert.equal(datas[1]!.max, '2026-12-11', 'não escolhe o futuro');
  datas[0]!.value = '2026-12-09'; datas[1]!.value = '2026-12-01'; c.doc.querySelector('#dd-org-pop .ap')!.click(); assert.equal(c.T.despachos.length, 0, 'datas invertidas: não aplica');
  datas[0]!.value = '2026-12-01'; datas[1]!.value = '2026-12-09'; c.doc.querySelector('#dd-org-pop .ap')!.click(); await c.passar();
  const api = c.T.despachos.at(-1)!.p as { queryData: { payload: Array<{ filter_operator: string; values: string[] }> } }; assert.deepEqual(api.queryData.payload.map((x) => x.filter_operator), ['equal_to', 'is_greater_than', 'is_less_than'], 'sem outro filtro: continua só as ABERTAS, dentro do período'); assert.deepEqual(api.queryData.payload.map((x) => x.values), [['open'], ['2026-11-30'], ['2026-12-10']]);
  assert.equal(botao(c.doc, 'dd-org-cal').firstChild!.textContent, '01/12 a 09/12');
  c.T.despachos.length = 0; botao(c.doc, 'dd-org-cal').querySelector('b')!.dispara('click'); await c.passar(); assert.equal(o.barra.querySelector('[data-id="tudo"]')!.clicks, 1, 'sem filtro sobrando: o «Tudo» do PR 1 limpa'); assert.deepEqual(c.T.despachos, []);
});

test('ORGANIZAR período: Esc e clique fora fecham; o clique no próprio botão não conta como «fora»', async () => {
  const c = cena(); paraOrganizar(c); await c.passar(); botao(c.doc, 'dd-org-cal').click(); assert.equal(contar(c.doc, '#dd-org-pop'), 1);
  c.doc.dispara('keydown', { key: 'Escape' }); assert.equal(contar(c.doc, '#dd-org-pop'), 0);
  botao(c.doc, 'dd-org-cal').click(); c.doc.body.dispara('mousedown'); assert.equal(contar(c.doc, '#dd-org-pop'), 0, 'clique fora fecha');
  botao(c.doc, 'dd-org-cal').click(); c.doc.querySelector('#dd-org-pop')!.dispara('mousedown'); assert.equal(contar(c.doc, '#dd-org-pop'), 1, 'clique dentro não fecha');
});

const conv = (id: number, nome: string, inbox: number, etapa: string, extra: Record<string, unknown> = {}, pessoa = 'p' + id) => ({ id, inbox_id: inbox, created_at: Math.floor(AGORA / 1000) - 3600, meta: { sender: { id: pessoa, name: nome } }, custom_attributes: { etapa, ...extra } });

test('ORGANIZAR copiar: lê a lista pela consulta de filtro (só leitura), junta as páginas, copia o relatório e avisa; nada é gravado; clique repetido espera a primeira', async () => {
  const paginas: Record<number, unknown> = {
    1: { payload: [conv(1, 'Ana Teste', 1, 'Agendado', { data_consulta: '2026-12-15', hora_consulta: '09:30' }), conv(2, 'Treino Interno', 9, 'Novo lead')], meta: { all_count: 4 } },
    2: { payload: [conv(3, 'Bia Teste', 1, 'Esperando humano'), conv(4, 'Ana Teste', 1, 'Agendado', {}, 'p1')], meta: { all_count: 4 } },
  };
  const c = cena({ api: async (m, cam) => { const p = /filter\?page=(\d+)/.exec(cam); if (m === 'POST' && p) return paginas[Number(p[1])] ?? { payload: [], meta: { all_count: 4 } }; return {}; } });
  paraOrganizar(c); filtroAtual(c, [{ attribute_key: 'status', filter_operator: 'equal_to', values: [{ id: 'open', name: 'Aberta' }] }]); await c.passar();
  const cp = botao(c.doc, 'dd-org-cp'); cp.click(); cp.click(); await esperar(12);
  const posts = c.T.chamadas.filter((x) => x.m === 'POST'); assert.deepEqual(posts.map((x) => x.c), ['conversations/filter?page=1', 'conversations/filter?page=2'], 'duas páginas, uma vez cada (o 2º clique esperou)');
  assert.ok((posts[0]!.b as { payload: Array<{ values: unknown }> }).payload.every((x) => Array.isArray(x.values)), 'values em lista também no relatório'); assert.deepEqual(c.T.chamadas.filter((x) => x.m !== 'POST'), [], 'nada além da consulta');
  assert.equal(c.T.copiado.length, 1); assert.match(c.T.copiado[0]!, /^\*Conversas\*\n2 conversas/, 'Treinamento fora; Ana Teste só uma vez'); assert.match(c.T.copiado[0]!, /• Esperando atendimento: 1/); assert.match(c.T.copiado[0]!, /• Ana Teste · Agendou · consulta 15\/12 09:30/);
  const toast = c.doc.querySelector('#dd-org-toast')!; assert.equal(toast.textContent, 'Copiado: 2 conversas. É só colar no grupo.'); assert.equal(toast.getAttribute('role'), 'status'); assert.equal(cp.getAttribute('aria-busy'), null);
  await c.timers(); assert.equal(contar(c.doc, '#dd-org-toast'), 0, 'o aviso some sozinho');
  assert.equal(c.T.despachos.length, 0, 'copiar não mexe na lista da tela');
});

test('ORGANIZAR copiar: se a leitura falha, avisa sem copiar nada e libera o botão; o aba «Minhas» filtra pelo usuário', async () => {
  const c = cena({ api: async () => { throw new Error('x'); } }); paraOrganizar(c); await c.passar(); const cp = botao(c.doc, 'dd-org-cp'); cp.click(); await esperar(12);
  assert.equal(c.T.copiado.length, 0); assert.equal(c.doc.querySelector('#dd-org-toast')!.textContent, 'Não deu para copiar agora. Tente de novo.'); assert.equal(cp.getAttribute('aria-busy'), null);
  const d = cena({ api: async () => ({ payload: [], meta: { all_count: 0 } }) }); const o = paraOrganizar(d); (d.T.loja as { getters: Record<string, unknown> }).getters.getCurrentUser = { id: 7, name: 'Atendente Teste' };
  o.abas!.querySelectorAll('a')[2]!.className = ''; o.abas!.querySelectorAll('a')[0]!.className = 'after:opacity-100'; await d.passar(); botao(d.doc, 'dd-org-cp').click(); await esperar(12);
  const corpo = d.T.chamadas.find((x) => x.m === 'POST')!.b as { payload: Array<{ attribute_key: string; values: unknown[] }> }; assert.ok(corpo.payload.some((x) => x.attribute_key === 'assignee_id' && x.values[0] === 7), '«Minhas»: só as do usuário');
  assert.match(d.T.copiado[0]!, /^\*Conversas abertas · minhas\*\n0 conversas/);
});

test('ORGANIZAR: um rodapé só (Período + Copiar lista); reaplicar não duplica; sobra é removida; sem a fileira de filtros o rodapé fica; sair limpa tudo; o «Todos ▾» NÃO é daqui', async () => {
  const c = cena(); const o = paraOrganizar(c); await c.passar();
  assert.equal(contar(c.doc, '.dd-org-pe'), 1); assert.deepEqual([...c.doc.querySelectorAll('.dd-org-pe button')].map((b) => b.textContent), ['Período', 'Copiar lista']); assert.equal(o.wl.lastChild!.classes().includes('dd-org-pe'), true, 'o rodapé é o último filho da lista');
  assert.equal(contar(c.doc, '.dd-org-at'), 0, 'o botão «Todos ▾» é do módulo da linha (2a): aqui não existe');
  for (let i = 0; i < 6; i++) await c.passar();
  assert.equal(contar(c.doc, '.dd-org-pe'), 1); assert.equal(contar(c.doc, '.dd-org-cal'), 1); assert.equal(contar(c.doc, '.dd-org-cp'), 1);
  const sobra = no(c.doc, 'div', 'dd-org-pe'); o.wl.appendChild(sobra); await c.passar();
  assert.equal(contar(c.doc, '.dd-org-pe'), 1, 'rodapé repetido sai');
  c.T.visual = false; await c.passar(); assert.equal(contar(c.doc, '.dd-org-pe') + contar(c.doc, '.dd-org-cal') + contar(c.doc, '.dd-org-cp'), 0, 'voltar a «Atual» tira tudo');
  assert.equal(c.doc.querySelectorAll('[data-fe-barra] button').length, 3, 'os botões do PR 1 ficam intactos (e a linha tirou o seu «Todos ▾»)');
  const d = cena(); paraOrganizar(d, { chips: false }); await d.passar(); assert.equal(contar(d.doc, '.dd-org-pe'), 1, 'sem a fileira de filtros o rodapé fica');
  const e = cena(); const q = paraOrganizar(e, { abas: false }); await e.passar(); assert.equal(contar(e.doc, '.dd-org-pe'), 1); assert.equal(q.barra.querySelectorAll('button').length, 3, 'sem as abas nativas não há «Todos ▾» e nada some');
});

test('PACOTE 3 junto com o 2a: a fileira tem UM «Todos ▾» (da linha), o rodapé um só, o guia um só; «Atual» limpa TUDO sem sobrar nó nem ouvinte; ligar de novo volta; nada gravou sozinho', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado', attrs: { data_consulta: '2026-12-11', hora_consulta: '15:00', situacao_consulta: 'Agendado' } }) });
  paraOGuia(c); const o = paraOrganizar(c);
  for (let i = 0; i < 6; i++) await c.passar();
  for (const sel of ['#dd-gu', '.dd-org-pe', '.dd-ln-at']) assert.equal(contar(c.doc, sel), 1, sel);
  assert.equal(contar(c.doc, '.dd-org-at'), 0); assert.equal(o.barra.firstElementChild, c.doc.querySelector('.dd-ln-at'), '«Todos ▾» é o primeiro da fileira (da linha)');
  const ouv = () => ['mouseover', 'scroll', 'mousedown', 'keydown', 'click'].map((t) => (c.doc.ouvintes[t] ?? []).length);
  c.T.visual = false; await c.passar(); for (const sel of ['#dd-gu', '.dd-org-pe', '.dd-ln-at', '.dd-org-cal', '.dd-org-cp']) assert.equal(contar(c.doc, sel), 0, `sobrou ${sel}`);
  assert.deepEqual(ouv(), [0, 0, 0, 0, 0], 'nenhum ouvinte do documento sobra');
  c.T.visual = true; for (let i = 0; i < 3; i++) await c.passar(); for (const sel of ['#dd-gu', '.dd-org-pe', '.dd-ln-at']) assert.equal(contar(c.doc, sel), 1, `voltou ${sel}`);
  assert.deepEqual(c.T.gravou, [], 'nada foi gravado em nenhum momento'); assert.deepEqual(c.T.chamadas.filter((x) => x.m !== 'GET'), [], 'nenhuma escrita de rede sem clique de pessoa'); assert.deepEqual(c.T.despachos, [], 'e o filtro da lista não foi tocado');
  assert.ok(JS_P2.includes(logicaGuiaJs()) && JS_P2.includes(logicaOrganizarJs()), 'o registro do pacote leva as duas peças');
});

test('PACOTE 3: uma peça que quebra não derruba as outras (cada uma no seu try)', async () => {
  const c = cena({ chat: chatBase() }); paraOrganizar(c); c.rodar('guAtualizar = function(){ throw new Error("boom"); }'); await c.passar(); assert.equal(contar(c.doc, '.dd-org-pe'), 1, 'o rodapé segue funcionando'); assert.equal(contar(c.doc, '.dd-ln-at'), 1, 'e a fileira da linha também'); assert.doesNotThrow(() => c.rodar('atualizarPacote2()'));
  const d = cena({ chat: chatBase() }); paraOGuia(d); d.rodar('orgAtualizar = function(){ throw new Error("boom"); }'); await d.passar(); assert.equal(contar(d.doc, '#dd-gu'), 1, 'o guia segue funcionando');
});

// um aviso para quem mexer: dado pessoal nunca entra neste pacote nem nos testes dele
test('PACOTE 3: nenhum telefone, e-mail, token ou id de cliente no código nem nas fixtures', async () => {
  const { readFileSync } = await import('node:fs');
  for (const f of ['guia', 'organizar', 'pacote2']) {
    const t = readFileSync(new URL(`./chatwoot-aparencia-${f}.ts`, import.meta.url), 'utf8');
    assert.ok(!/\b\d{2}\s?9\d{4}[-\s]?\d{4}\b|\+?55\d{10,11}\b|[\w.]+@[\w-]+\.\w{2,}|sk-[A-Za-z0-9]{10,}|eyJ[A-Za-z0-9_-]{20,}/.test(t), `${f}: dado pessoal`);
  }
  const eu = readFileSync(new URL('./chatwoot-aparencia-pacote3.test.ts', import.meta.url), 'utf8');
  assert.ok(!/\b\d{2}\s?9\d{4}[-\s]?\d{4}\b|\+?55\d{10,11}\b|[\w.]+@[\w-]+\.\w{2,}/.test(eu.replace(/@types|import /g, '')), 'testes: dado pessoal');
});

test('ORGANIZAR com o PR 1: o filtro real do chip «Esperando você» (etapa OU etiqueta) ganha a data nos DOIS ramos e o «ou» sobrevive até a API', async () => {
  type F = { amanhaLocal(): string; FE_CHIPS: Array<{ id: string; q?: unknown[]; ou?: unknown[]; agora?: () => unknown[] }>; filtrosDaTela(q: unknown[], ou?: unknown[]): unknown[] };
  const { LOGICA_FILTROS_JS } = await import('./chatwoot-aparencia-filtros.js');
  const LFp = pura<F>(LOGICA_FILTROS_JS); const esp = LFp.FE_CHIPS.find((c) => c.id === 'esp')!;
  const noStore = LFp.filtrosDaTela(esp.q!, esp.ou);
  const L = pura<LORG>(LOGICA_ORGANIZAR_JS); const hoje = L.faixa('hoje', '', '', AGORA);
  const lista = (L as unknown as { montar(a: unknown, e: unknown[]): Array<{ attribute_key: string; query_operator: string | null }> }).montar(noStore, L.condPer(hoje, AGORA));
  assert.deepEqual(lista.map((x) => `${x.attribute_key}:${x.query_operator}`), ['status:and', 'etapa:and', 'created_at:or', 'status:and', 'labels:and', 'created_at:null'], 'os dois ramos do chip, cada um com a data');
  const api = L.paraApi(lista); assert.deepEqual(api.map((x) => x.query_operator), ['AND', 'AND', 'OR', 'AND', 'AND', null]); assert.ok(api.every((x) => Array.isArray(x.values)));
  const ret = LFp.FE_CHIPS.find((c) => c.id === 'ret')!; const retStore = LFp.filtrosDaTela(ret.agora!());
  const l2 = L.paraApi((L as unknown as { montar(a: unknown, e: unknown[]): unknown[] }).montar(retStore, L.condPer(hoje, AGORA))); assert.deepEqual(l2.map((x) => x.values), [['open'], [LFp.amanhaLocal()], ['2026-12-10']], '«Retomar hoje» (operador opcional do PR 1) segue valendo com a data');
});

// ══════════ 4) os 6 defeitos que o sênior provou em 11/12 (provas dele viradas em teste) ══════════
test('DEFEITO 1 — guia: o cartão NÃO é refeito a cada passada (1 nó em 10 passadas); o que a pessoa digita e a lista aberta sobrevivem', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }) }); (c.T.defs as Record<string, unknown>).categoria_consulta = { attribute_key: 'categoria_consulta', attribute_display_type: 'list', attribute_values: ['A', 'B', 'C', 'D', 'E', 'F'] };
  paraOGuia(c); await c.passar(); await c.passar();
  const nos = new Set<El | null>(); for (let i = 0; i < 10; i++) { await c.passar(); nos.add(c.doc.querySelector('#dd-gu')); } assert.equal(nos.size, 1, 'sem mudança nenhuma, o mesmo #dd-gu em 10 passadas');
  pilula(c.doc).click(); await c.passar(); const gu = c.doc.querySelector('#dd-gu')!;
  const i1 = entrada(c.doc, 'quem_agendou'); i1.focus(); i1.value = 'Mari'; // digitou, ainda sem «change» (só vem no Enter ou ao sair do campo)
  for (let i = 0; i < 5; i++) await c.passar();
  const i2 = entrada(c.doc, 'quem_agendou'); assert.equal(i2, i1, 'o MESMO campo'); assert.equal(i2.isConnected, true); assert.equal(i2.value, 'Mari', 'o texto digitado ficou'); assert.equal(c.doc.activeElement, i2, 'e o foco também'); assert.equal(c.doc.querySelector('#dd-gu'), gu);
  assert.equal(c.T.gravou.length, 0, 'sem «change» nada grava');
  const s1 = entrada(c.doc, 'categoria_consulta'); assert.equal(s1.tag, 'select'); s1.focus(); for (let i = 0; i < 3; i++) await c.passar(); assert.equal(entrada(c.doc, 'categoria_consulta'), s1, 'a lista nativa aberta não fecha: o select não é trocado');
  const sa = c.doc.createElement('textarea'); sa.id = 'dd-gu-x'; c.doc.querySelector('#dd-gu .fds')!.appendChild(sa); sa.focus(); await c.passar(); assert.equal(sa.isConnected, true, 'textarea com foco também é protegido');
});

test('DEFEITO 1 — guia: só redesenha quando as definições MUDAM (campo novo no CRM) ou quando o dado muda; sem isso a assinatura fica intacta', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }) }); paraOGuia(c); await c.passar(); await c.passar(); const antes = c.doc.querySelector('#dd-gu')!;
  c.rodar('guCarregarContato(); carregarDefs()'); await c.passar(); assert.equal(c.doc.querySelector('#dd-gu'), antes, 'recarregar as MESMAS definições não refaz o cartão');
  c.T.defs = { ...c.T.defs, motivo_espera: { attribute_key: 'motivo_espera', attribute_display_type: 'text' } }; await c.passar(); await c.passar(); assert.notEqual(c.doc.querySelector('#dd-gu'), antes, 'definições novas: refaz (uma vez)');
  const depois = c.doc.querySelector('#dd-gu'); for (let i = 0; i < 5; i++) await c.passar(); assert.equal(c.doc.querySelector('#dd-gu'), depois);
  (c.T.chat!.custom_attributes as Record<string, unknown>).data_consulta = '2026-12-20'; await c.passar(); assert.notEqual(c.doc.querySelector('#dd-gu'), depois, 'o dado mudou (colega gravou): o cartão acompanha');
});

function contatoComEstado(inicial: Record<string, unknown>, opts: { destroyFunciona?: boolean } = {}) {
  const st = { attrs: { ...inicial } as Record<string, unknown> };
  const api: Teto['api'] = async (m, cam, b) => {
    if (cam.startsWith('custom_attribute_definitions?attribute_model=1')) return DEFS_CONTATO;
    if (m === 'GET' && cam.startsWith('contacts/')) return { payload: { custom_attributes: { ...st.attrs } } };
    if (m === 'PUT') { st.attrs = { ...st.attrs, ...((b as { custom_attributes: Record<string, unknown> }).custom_attributes) }; return {}; } // o Chatwoot MESCLA no PUT
    if (m === 'POST' && cam.endsWith('/destroy_custom_attributes')) { if (opts.destroyFunciona !== false) for (const k of (b as { custom_attributes: string[] }).custom_attributes) delete st.attrs[k]; return {}; }
    return {};
  };
  return { st, api };
}

test('DEFEITO 2 — Origem sem valor antes: o Desfazer TIRA o atributo pela rota destroy_custom_attributes (o PUT mescla e não tira) e só diz «Desfeito.» depois de conferir', async () => {
  const { st, api } = contatoComEstado({ outro: 'x' }); const c = cena({ chat: chatBase({ etapa: 'Novo lead' }), api }); paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar();
  digitar(entrada(c.doc, 'origem'), 'Outro'); await esperar(); assert.deepEqual(st.attrs, { outro: 'x', origem: 'Outro' }); assert.equal(c.T.desfez.length, 1);
  c.T.desfez[0]!.volta(); await esperar(12);
  const destroy = c.T.chamadas.filter((x) => x.m === 'POST' && x.c === 'contacts/5/destroy_custom_attributes'); assert.equal(destroy.length, 1); assert.deepEqual(destroy[0]!.b, { custom_attributes: ['origem'] });
  assert.deepEqual(st.attrs, { outro: 'x' }, 'a Origem saiu de verdade e o resto ficou'); assert.deepEqual(c.T.avisos, ['Desfeito.']); assert.equal(c.T.chamadas.filter((x) => x.m === 'PUT').length, 1, 'não faz PUT inútil: só o da gravação');
});

test('DEFEITO 2 — se o contato NÃO voltou ao que era (a rota falhou ou foi ignorada), NÃO diz «Desfeito.»: avisa que não conseguiu', async () => {
  const { api } = contatoComEstado({ outro: 'x' }, { destroyFunciona: false }); const c = cena({ chat: chatBase({ etapa: 'Novo lead' }), api }); paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar();
  digitar(entrada(c.doc, 'origem'), 'Outro'); await esperar(); c.T.desfez[0]!.volta(); await esperar(12);
  assert.deepEqual(c.T.avisos, ['Não consegui desfazer agora.']);
  const { api: api2 } = contatoComEstado({ origem: 'Google' }); const d = cena({ chat: chatBase({ etapa: 'Novo lead' }), api: async (m, cam, b) => { if (m === 'PUT' && (b as { custom_attributes: { origem: string } }).custom_attributes.origem === 'Google') throw new Error('x'); return api2(m, cam, b); } });
  paraOGuia(d); await d.passar(); pilula(d.doc).click(); await d.passar(); digitar(entrada(d.doc, 'origem'), 'Outro'); await esperar(); d.T.desfez[0]!.volta(); await esperar(12); assert.deepEqual(d.T.avisos, ['Não consegui desfazer agora.'], 'erro na rede: também não diz que desfez');
});

test('DEFEITO 3 — «Escolher datas…» NÃO aplica nada ao abrir; Esc, clique fora e fechar sem «Aplicar» voltam ao período anterior (inclusive o rótulo)', async () => {
  const c = cena(); paraOrganizar(c); await c.passar(); const cal = botao(c.doc, 'dd-org-cal');
  cal.click(); c.doc.querySelectorAll('#dd-org-pop button.o')[6]!.click(); await c.passar();
  assert.equal(c.T.despachos.length, 0, 'abrir o formulário de datas não filtra a lista'); assert.equal(c.rodar('orgPer'), 'qualquer'); assert.equal(cal.textContent, 'Período'); assert.equal(c.doc.querySelectorAll('#dd-org-pop .dt input').length, 2, 'o formulário aparece');
  assert.equal(c.doc.querySelectorAll('#dd-org-pop button.o')[6]!.getAttribute('aria-checked'), 'true', '«Escolher datas…» marcado enquanto edita');
  c.rodar('orgAplicando = 0'); await c.passar(); await c.timers(); await c.passar(); assert.equal(c.T.despachos.length, 0, 'passadas seguintes também não aplicam (a conferência da data não inventa período)');
  c.doc.dispara('keydown', { key: 'Escape' }); assert.equal(contar(c.doc, '#dd-org-pop'), 0); assert.equal(c.rodar('orgPer'), 'qualquer'); assert.equal(c.rodar('orgRasc'), false); assert.equal(cal.textContent, 'Período', 'o rótulo não mudou'); await c.passar(); assert.equal(c.T.despachos.length, 0);
  cal.click(); assert.equal(c.doc.querySelectorAll('#dd-org-pop button.o')[6]!.getAttribute('aria-checked'), 'false', 'o rascunho foi descartado'); c.doc.querySelectorAll('#dd-org-pop button.o')[6]!.click(); c.doc.body.dispara('mousedown'); assert.equal(contar(c.doc, '#dd-org-pop'), 0); assert.equal(c.T.despachos.length, 0, 'clique fora também descarta');
  // com um período já aplicado, «Escolher datas…» + Esc mantém o período e o rótulo
  cal.click(); c.doc.querySelectorAll('#dd-org-pop button.o')[1]!.click(); await c.passar(); const n = c.T.despachos.length; assert.equal(n, 4); assert.equal(cal.firstChild!.textContent, 'Hoje');
  cal.click(); c.doc.querySelectorAll('#dd-org-pop button.o')[6]!.click(); c.doc.dispara('keydown', { key: 'Escape' }); await c.passar();
  assert.equal(c.T.despachos.length, n, 'nenhuma busca nova'); assert.equal(c.rodar('orgPer'), 'hoje'); assert.equal(botao(c.doc, 'dd-org-cal').firstChild!.textContent, 'Hoje');
});

test('DEFEITO 5 — voltar a «Atual» TIRA a data do filtro da lista (reaplica sem ela, ou limpa o filtro quando só restava a data)', async () => {
  const montar = (filtro: unknown[]) => {
    const c = cena(); const o = paraOrganizar(c); let aplic: unknown[] = filtro; const g = (c.T.loja as { getters: Record<string, unknown>; dispatch: (a: string, p?: unknown) => void }); Object.defineProperty(g.getters, 'getAppliedConversationFiltersV2', { get: () => aplic });
    g.dispatch = (a, p) => { c.T.despachos.push({ a, p: p === undefined ? undefined : JSON.parse(JSON.stringify(p)) }); if (a === 'setConversationFilters') aplic = p as unknown[]; if (a === 'clearConversationFilters') aplic = []; };
    return { c, o, aplic: () => aplic };
  };
  // só a data (a lista não tinha filtro nenhum): voltar a «Atual» limpa o filtro (pelo «Tudo» do PR 1)
  const a = montar([]); await a.c.passar(); botao(a.c.doc, 'dd-org-cal').click(); a.c.doc.querySelectorAll('#dd-org-pop button.o')[2]!.click(); await a.c.passar();
  assert.ok((a.aplic() as Array<{ attribute_key: string }>).some((x) => x.attribute_key === 'created_at'), 'o período está no filtro da lista'); const tudo = a.o.barra.querySelector('[data-id="tudo"]')!; const cliques = tudo.clicks;
  a.c.T.visual = false; await a.c.passar(); assert.equal(tudo.clicks, cliques + 1, 'saiu do modo: o filtro da lista é limpo pelo «Tudo»'); assert.equal(a.c.rodar('orgPer'), 'qualquer');
  // com outro filtro (etapa): sai só a data
  const f = montar([{ attribute_key: 'status', filter_operator: 'equal_to', values: [{ id: 'open', name: 'Aberta' }], query_operator: 'and' }, { attribute_key: 'etapa', filter_operator: 'equal_to', values: 'Agendado', query_operator: null }]);
  await f.c.passar(); botao(f.c.doc, 'dd-org-cal').click(); f.c.doc.querySelectorAll('#dd-org-pop button.o')[3]!.click(); await f.c.passar(); assert.ok((f.aplic() as Array<{ attribute_key: string }>).some((x) => x.attribute_key === 'created_at'));
  f.c.T.despachos.length = 0; f.c.T.visual = false; await f.c.passar();
  const dep = f.c.T.despachos.find((d) => d.a === 'setConversationFilters'); assert.ok(dep, 'reaplicou o filtro'); assert.deepEqual((dep!.p as Array<{ attribute_key: string }>).map((x) => x.attribute_key), ['status', 'etapa'], 'sem a data, com o que a pessoa tinha');
  assert.ok(f.c.T.despachos.some((d) => d.a === 'fetchFilteredConversations'), 'e a lista foi buscada de novo sem a data');
  // sem período aplicado por nós, «Atual» não mexe em filtro nenhum
  const n = montar([{ attribute_key: 'created_at', filter_operator: 'is_greater_than', values: '2026-01-01', query_operator: null }]); await n.c.passar(); n.c.T.visual = false; await n.c.passar(); assert.deepEqual(n.c.T.despachos, [], 'data que a pessoa pôs sozinha no filtro nativo não é nossa: fica');
});

test('DEFEITO 6 — hora em qualquer formato (9h, 9h30, 09:30, 9:30): o guia não perde o valor (campo de texto quando não é HH:MM)', async () => {
  const g = pura<LGU & { tipoDoCampo(k: string, d: unknown, v?: unknown): string }>(LOGICA_GUIA_JS);
  assert.equal(g.tipoDoCampo('hora_consulta', { attribute_display_type: 'text' }, '14:30'), 'hora'); assert.equal(g.tipoDoCampo('hora_consulta', {}, ''), 'hora'); assert.equal(g.tipoDoCampo('hora_consulta', {}, undefined), 'hora');
  assert.equal(g.tipoDoCampo('hora_consulta', {}, '9h'), 'text'); assert.equal(g.tipoDoCampo('hora_consulta', {}, '9h30'), 'text'); assert.equal(g.tipoDoCampo('hora_consulta', {}, '9:30'), 'text'); assert.equal(g.tipoDoCampo('data_consulta', { attribute_display_type: 'date' }, '9h'), 'date');
  const d = cena({ chat: chatBase({ etapa: 'Agendado', attrs: { hora_consulta: '9h30', data_consulta: '2026-12-11' } }) }); paraOGuia(d); await d.passar(); pilula(d.doc).click(); await d.passar();
  const h = entrada(d.doc, 'hora_consulta'); assert.equal(h.type, 'text', 'valor que não é HH:MM: campo de texto, sem forçar type=time'); assert.equal(h.value, '9h30', 'o valor gravado aparece e não se perde'); assert.equal(d.doc.querySelector('#dd-gu .fd[data-k="hora_consulta"]')!.classes().includes('ok'), true, 'e conta como preenchido');
  const e = cena({ chat: chatBase({ etapa: 'Agendado', attrs: { hora_consulta: '09:30' } }) }); paraOGuia(e); await e.passar(); pilula(e.doc).click(); await e.passar(); assert.equal(entrada(e.doc, 'hora_consulta').type, 'time'); assert.equal(entrada(e.doc, 'hora_consulta').value, '09:30');
});

test('RISCOS — Período + chip: a conferência da data espera a lista parar de buscar e descarta o pedido velho (contador); o código morto do guia saiu', async () => {
  const c = cena(); paraOrganizar(c); const g = (c.T.loja as { getters: Record<string, unknown>; dispatch: (a: string, p?: unknown) => void }); let aplic: unknown[] = []; Object.defineProperty(g.getters, 'getAppliedConversationFiltersV2', { get: () => aplic, configurable: true });
  g.dispatch = (a, p) => { c.T.despachos.push({ a, p }); if (a === 'setConversationFilters') aplic = p as unknown[]; };
  await c.passar(); botao(c.doc, 'dd-org-cal').click(); c.doc.querySelectorAll('#dd-org-pop button.o')[2]!.click(); await c.passar();
  aplic = [{ attribute_key: 'status', filter_operator: 'equal_to', values: 'open', query_operator: 'and' }, { attribute_key: 'etapa', filter_operator: 'equal_to', values: 'Agendado', query_operator: null }]; // o chip trocou o filtro e tirou a data
  const base = c.T.despachos.length; c.rodar('orgAplicando = 0'); g.getters.getChatListLoadingStatus = true; await c.passar(); assert.equal(c.T.timers.length, 0, 'a lista ainda está buscando: nada é agendado (nunca duas buscas no ar)');
  g.getters.getChatListLoadingStatus = false; await c.passar(); assert.equal(c.T.timers.length, 1, 'parou de buscar: agenda UMA reaplicação');
  c.rodar('orgSeq++'); await c.timers(); assert.equal(c.T.despachos.length, base, 'saiu outro pedido no meio: o agendado está velho e não sai');
  c.rodar('orgAplicando = 0'); await c.passar(); await c.timers(); assert.equal(c.T.despachos.length, base + 4, 'sem pedido no meio: reaplica a data uma vez (4 ações do filtro)');
  assert.ok(!CSS_GUIA.includes('dd-gu-pisca') && !JS_P2.includes('dd-gu-pisca'), 'classe sem uso removida');
});

// ══════════ revisão 3 do sênior (defeito 1 inteiro, hora/data pela metade, chuva de GET, data em instante, «Não») ══════════
const campoSeg = (c: ReturnType<typeof cena>, k: string, rotulo: string) => [...c.doc.querySelectorAll(`#dd-gu .fd[data-k="${k}"] button`)].find((b) => b.textContent === rotulo)!;
const sairDoCartao = (c: ReturnType<typeof cena>, e: El) => { e.blur(); e.dispara('focusout', { relatedTarget: null }); };

test('DEFEITO 1 (inteiro) — «Hoje» na Data e logo digitando em «Quem agendou»: a gravação que volta e o temporizador de 1,8 s NÃO refazem o cartão embaixo de quem digita (mesmo com a assinatura zerada)', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }) }); c.T.segurar = true; paraOGuia(c); await c.passar(); await c.passar(); pilula(c.doc).click(); await c.passar();
  campoSeg(c, 'data_consulta', 'Hoje').click(); await esperar(); assert.equal(c.T.gravou.length, 1);
  assert.equal(entrada(c.doc, 'data_consulta').value, '2026-12-11', 'o clique é a ação da pessoa: o cartão refaz e já mostra o dia escolhido (otimista)');
  const gu = c.doc.querySelector('#dd-gu')!; const b1 = entrada(c.doc, 'quem_agendou'); b1.focus(); b1.value = 'Mari';
  await c.passar(); assert.equal(entrada(c.doc, 'quem_agendou'), b1, 'gravação no ar, 1 passada: o mesmo campo'); assert.equal(b1.value, 'Mari');
  c.rodar("guAssin = ''"); await c.passar(); assert.equal(entrada(c.doc, 'quem_agendou'), b1, 'a proteção NÃO depende de a assinatura estar preenchida'); assert.equal(c.doc.querySelector('#dd-gu'), gu);
  c.T.soltar!(); await esperar(); const b3 = entrada(c.doc, 'quem_agendou');
  assert.equal(b3, b1, 'a gravação da Data voltou: o mesmo campo'); assert.equal(b3.value, 'Mari'); assert.equal(c.doc.activeElement, b3, 'foco no lugar');
  assert.equal(c.doc.querySelector('#dd-gu .fd[data-k="data_consulta"] label em')!.textContent, 'Salvo', 'o selo «Salvo» muda NO LUGAR, sem refazer o cartão');
  await c.timers(1800); await c.passar(); await c.passar();
  assert.equal(entrada(c.doc, 'quem_agendou'), b1, 'depois do temporizador de 1,8 s + passadas: o mesmo campo'); assert.equal(b1.value, 'Mari'); assert.equal(c.doc.querySelector('#dd-gu .fd[data-k="data_consulta"] label em'), null, 'o selo some no lugar');
  assert.deepEqual(c.T.gravou.map((g) => Object.keys(g.mud)), [['data_consulta']], 'só a Data foi gravada; o que se digita grava ao sair do campo');
  // o foco sai do cartão: o que ficou por refazer é refeito (focusout + 120 ms) e o texto digitado grava pelo «change» do navegador
  c.T.segurar = false; b1.dispara('change'); sairDoCartao(c, b1); await c.timers(); await c.passar();
  assert.notEqual(c.doc.querySelector('#dd-gu'), gu, 'foco fora: o cartão refaz'); assert.deepEqual(c.T.gravou.map((g) => g.mud), [{ data_consulta: '2026-12-11' }, { quem_agendou: 'Mari' }]);
});

test('DEFEITO 1 (inteiro) — passar de um campo para o outro (blur com destino dentro do cartão) não derruba o campo seguinte; trocar de conversa com o foco dentro refaz (o cartão velho gravaria no paciente errado)', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }) }); paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar();
  const h = entrada(c.doc, 'hora_consulta'), q = entrada(c.doc, 'quem_agendou'); h.focus(); h.dispara('keydown', { key: '1' }); h.value = '14:30';
  h.blur(); q.focus(); h.dispara('blur', { relatedTarget: q }); await c.passar(); assert.equal(q.isConnected, true, 'o campo que recebe o foco não foi destruído no meio do blur'); assert.equal(c.T.gravou.length, 1);
  assert.deepEqual(c.T.gravou[0]!.mud, { hora_consulta: '14:30' }); await c.passar(); assert.equal(entrada(c.doc, 'quem_agendou'), q, 'nem nas passadas seguintes');
  c.T.chat = { ...chatBase({ etapa: 'Agendado' }), id: 22 }; await c.passar(); assert.notEqual(entrada(c.doc, 'quem_agendou'), q, 'outra conversa: o cartão refaz mesmo com o foco dentro');
});

test('GRAVE: hora e data NÃO gravam pela metade — 1430 no Chrome dispara «change» com 14:03 e depois 14:30, a data passa por 0002-12-20; só grava ao sair do campo ou no Enter, com valor completo e válido', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }) }); paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar();
  const h = entrada(c.doc, 'hora_consulta'); assert.equal(h.type, 'time'); h.focus();
  for (const [tecla, v] of [['1', ''], ['4', ''], ['3', '14:03'], ['0', '14:30']] as const) { h.dispara('keydown', { key: tecla }); h.value = v; if (v) h.dispara('change'); }
  assert.equal(c.T.gravou.length, 0, 'nem 14:03 nem 14:30 gravam durante a digitação'); assert.equal(entrada(c.doc, 'hora_consulta'), h, 'o campo continua o mesmo');
  h.dispara('keydown', { key: 'Enter' }); await esperar(); assert.equal(c.T.gravou.length, 1, 'Enter grava'); assert.deepEqual(c.T.gravou[0]!.mud, { hora_consulta: '14:30' }, 'o valor COMPLETO, nunca 14:03');
  h.dispara('blur', { relatedTarget: null }); await esperar(); assert.equal(c.T.gravou.length, 1, 'o blur que vem do Enter não grava de novo');
  // data: o ano passa por 0002 antes de chegar a 2026
  const d = entrada(c.doc, 'data_consulta'); d.focus();
  d.dispara('keydown', { key: '2' }); d.value = '0002-12-20'; d.dispara('change'); d.dispara('keydown', { key: '0' }); d.value = '0020-12-20'; d.dispara('change'); d.dispara('keydown', { key: '2' }); d.value = '0202-12-20'; d.dispara('change');
  assert.equal(c.T.gravou.length, 1, 'ano 0002, 0020, 0202: nada grava'); d.value = '2026-12-20'; d.dispara('change'); assert.equal(c.T.gravou.length, 1, 'digitando, nem o valor final grava no change');
  d.dispara('blur', { relatedTarget: null }); await esperar(); assert.equal(c.T.gravou.length, 2); assert.deepEqual(c.T.gravou[1]!.mud, { data_consulta: '2026-12-20' });
});

test('GRAVE — validação ao sair: data fora de 2000–2100 ou impossível, hora fora de 00:00–23:59 e campo vazio/meio digitado NÃO gravam; o campo avisa «Confira o valor»; o seletor nativo (sem teclado) passa pela mesma conferência', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado', attrs: { data_consulta: '2026-12-15', hora_consulta: '10:00' } }) }); paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar();
  const d = entrada(c.doc, 'data_consulta'); d.focus(); d.dispara('keydown', { key: '1' });
  for (const ruim of ['0002-12-20', '1999-12-31', '2101-01-01', '2026-02-30', '2026-13-01', 'abc']) { d.value = ruim; d.dispara('blur', { relatedTarget: null }); assert.equal(c.T.gravou.length, 0, `«${ruim}» não grava`); }
  assert.equal(c.doc.querySelector('#dd-gu .fd[data-k="data_consulta"] label em')!.textContent, 'Confira o valor'); await c.timers(3000); assert.equal(c.doc.querySelector('#dd-gu .fd[data-k="data_consulta"] label em'), null, 'o aviso some sozinho');
  d.value = ''; d.dispara('blur', { relatedTarget: null }); assert.equal(c.T.gravou.length, 0, 'vazio (ou meio digitado) nunca apaga o que já está gravado');
  d.value = '2026-12-15'; d.dispara('blur', { relatedTarget: null }); assert.equal(c.T.gravou.length, 0, 'mesmo valor que já estava: nada a gravar');
  // seletor nativo: «change» sem nenhuma tecla antes
  const p = entrada(c.doc, 'data_consulta'); p.value = '0002-12-20'; p.dispara('change'); await c.timers(500); assert.equal(c.T.gravou.length, 0, 'o seletor também passa pela conferência (ano 0002)');
  p.value = '2026-12-21'; p.dispara('change'); assert.equal(c.T.gravou.length, 0, 'o «change» sozinho não grava na hora (o literal do Chrome com 14:03 também tem «change» sem tecla)'); await c.timers(500); assert.equal(c.T.gravou.length, 1, 'seletor com valor válido grava depois de meio segundo'); assert.deepEqual(c.T.gravou[0]!.mud, { data_consulta: '2026-12-21' });
  const h = entrada(c.doc, 'hora_consulta'); h.value = '25:00'; h.dispara('change'); h.value = '23:59'; h.dispara('change'); await c.timers(500); assert.equal(c.T.gravou.length, 2, 'dois «change» seguidos: vale o último'); assert.deepEqual(c.T.gravou[1]!.mud, { hora_consulta: '23:59' });
  h.value = '23:58'; h.dispara('change'); h.dispara('keydown', { key: '5' }); await c.timers(500); assert.equal(c.T.gravou.length, 2, 'tecla depois do «change»: era digitação, o meio segundo é cancelado');
});

test('GRAVE — hora que não é HH:MM (campo de texto): «9h», «9h30», «14H30» viram HH:MM ao sair do campo; «14:» e texto solto não gravam; as funções puras', async () => {
  const L = pura<{ horaGravavel(t: unknown): string; dataValida(t: unknown): boolean; dataDe(v: unknown): string; semValor(v: unknown): boolean }>(LOGICA_GUIA_JS);
  assert.deepEqual(['14:30', '9h', '9h30', '14H30', ' 7:05 ', '09:00', '24:00', '9:75', '14:', '14:3', 'depois', '', null, 1430].map((x) => L.horaGravavel(x)), ['14:30', '09:00', '09:30', '14:30', '07:05', '09:00', '', '', '', '', '', '', '', '']);
  assert.deepEqual(['2026-12-20', '2000-01-01', '2100-12-31', '1999-12-31', '2101-01-01', '0002-12-20', '2026-02-29', '2028-02-29', '2026-12-5', '', null, 'x'].map((x) => L.dataValida(x)), [true, true, true, false, false, false, false, true, false, false, false, false]);
  assert.deepEqual(['2026-12-05T03:00:00.000Z', '2026-12-05', ' 2026-12-05', '5/12/2026', '', null, undefined].map((x) => L.dataDe(x)), ['2026-12-05', '2026-12-05', '', '', '', '', ''], 'o instante que o Chatwoot grava vira AAAA-MM-DD; o que não é data fica vazio');
  assert.deepEqual([undefined, null, '', false, 0, true, 'x'].map((x) => L.semValor(x)), [true, true, true, false, false, false, false], 'false é um valor');
  const c = cena({ chat: chatBase({ etapa: 'Agendado', attrs: { hora_consulta: '9h' } }) }); paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar();
  const h = entrada(c.doc, 'hora_consulta'); assert.equal(h.type, 'text'); h.focus();
  for (const ruim of ['14:', 'depois do almoço', '25h']) { h.dispara('keydown', { key: 'x' }); h.value = ruim; h.dispara('blur', { relatedTarget: null }); assert.equal(c.T.gravou.length, 0, `«${ruim}» não grava`); }
  h.dispara('keydown', { key: '1' }); h.value = '14H30'; h.dispara('keydown', { key: 'Enter' }); assert.deepEqual(c.T.gravou.map((g) => g.mud), [{ hora_consulta: '14:30' }], 'o que vai para o CRM é sempre HH:MM');
});

test('PROVA 7 — definições falhando (500): 10 passadas = 1 GET; depois de 60 s tenta de novo; falhou de novo, espera 120 s (dobrando até 10 min); deu certo, volta ao cache de 10 min', async () => {
  const fonte = MODO.slice(MODO.indexOf('  function carregarDefs(){'), MODO.indexOf('  function opcoesDe('));
  let falha = true;
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }), api: async (m, cam) => { if (cam.startsWith('custom_attribute_definitions?attribute_model=0')) { if (falha) throw Object.assign(new Error('http 500'), { status: 500 }); return DEFS_CONVERSA; } if (cam.startsWith('custom_attribute_definitions?attribute_model=1')) return DEFS_CONTATO; return {}; } });
  c.rodar('var defsEm = 0, defsPend = null, defsErro = false;' + fonte); paraOGuia(c);
  const gets = () => c.T.chamadas.filter((x) => x.c.includes('attribute_model=0')).length;
  for (let i = 0; i < 10; i++) { c.rodar('atualizarPacote2()'); await esperar(); } assert.equal(gets(), 1, 'a leitura falha em 10 passadas seguidas: 1 GET só');
  c.T.avanco = 59000; for (let i = 0; i < 3; i++) { c.rodar('atualizarPacote2()'); await esperar(); } assert.equal(gets(), 1, 'ainda dentro dos 60 s');
  c.T.avanco = 61000; for (let i = 0; i < 3; i++) { c.rodar('atualizarPacote2()'); await esperar(); } assert.equal(gets(), 2, 'passou de 60 s: tenta de novo (uma vez)');
  c.T.avanco = 61000 + 119000; for (let i = 0; i < 3; i++) { c.rodar('atualizarPacote2()'); await esperar(); } assert.equal(gets(), 2, 'a espera dobrou para 120 s');
  c.T.avanco = 61000 + 121000; falha = false; for (let i = 0; i < 3; i++) { c.rodar('atualizarPacote2()'); await esperar(); } assert.equal(gets(), 3, 'passou de 120 s: tenta e agora lê'); assert.ok(c.doc.querySelector('#dd-gu'), 'com as definições o guia aparece');
  for (let i = 0; i < 10; i++) { c.rodar('atualizarPacote2()'); await esperar(); } assert.equal(gets(), 3, 'leu: vale o cache de 10 min, sem GET por passada');
  // teto de 10 min
  const d = cena({ chat: chatBase({ etapa: 'Agendado' }), api: async () => { throw new Error('x'); } }); d.rodar('var defsEm = 0, defsPend = null, defsErro = false;' + fonte); paraOGuia(d);
  for (let i = 0; i < 8; i++) { d.T.avanco += 700000; d.rodar('atualizarPacote2()'); await esperar(); } assert.equal(d.rodar('guDefsEsp'), 600000, 'dobra 60, 120, 240, 480 e para em 600 s (10 min)');
  const sem = cena({ chat: null }); paraOGuia(sem); for (let i = 0; i < 3; i++) await sem.passar(); assert.equal(sem.T.chamadas.length, 0, 'sem conversa aberta não há leitura nenhuma');
});

test('DATA em formato de instante (o que o Chatwoot grava): o campo mostra o dia (AAAA-MM-DD) e o ✓ só aparece se o valor de fato existe', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado', attrs: { data_consulta: '2026-12-05T03:00:00.000Z' } }) }); paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar();
  assert.equal(entrada(c.doc, 'data_consulta').type, 'date'); assert.equal(entrada(c.doc, 'data_consulta').value, '2026-12-05', 'não aparece vazio'); assert.ok(campoDoGuia(c.doc, 'data_consulta')!.classes().includes('ok'), '✓ com o valor presente');
  assert.equal(c.doc.querySelector('#dd-gu .bar span')!.textContent, '1 de 4 preenchidos');
  const e = cena({ chat: chatBase({ etapa: 'Agendado', attrs: { data_consulta: 'ontem' } }) }); paraOGuia(e); await e.passar(); pilula(e.doc).click(); await e.passar();
  assert.equal(entrada(e.doc, 'data_consulta').value, '', 'texto que não é data: campo vazio'); assert.equal(campoDoGuia(e.doc, 'data_consulta')!.classes().includes('ok'), false, 'e sem ✓: ele não finge que está preenchido');
  const f = cena({ chat: chatBase({ etapa: 'Agendado' }) }); paraOGuia(f); await f.passar(); pilula(f.doc).click(); await f.passar(); assert.equal(campoDoGuia(f.doc, 'data_consulta')!.classes().includes('ok'), false, 'vazio: sem ✓');
});

test('NIT — «Não» num Sim/Não vazio (Pagou o sinal) grava: false é um valor; repetir o mesmo «Não» não grava de novo; «Sim» também grava', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }) }); (c.T.defs as Record<string, unknown>).pagamento_antecipado = { attribute_key: 'pagamento_antecipado', attribute_display_type: 'checkbox' };
  paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar();
  campoSeg(c, 'pagamento_antecipado', 'Não').click(); await esperar(); assert.deepEqual(c.T.gravou.map((g) => g.mud), [{ pagamento_antecipado: false }], '«Não» num campo vazio grava false');
  (c.T.chat!.custom_attributes as Record<string, unknown>).pagamento_antecipado = false; await c.passar(); await c.timers(); await c.passar();
  campoSeg(c, 'pagamento_antecipado', 'Não').click(); await esperar(); assert.equal(c.T.gravou.length, 1, 'já é «Não»: nada a gravar');
  campoSeg(c, 'pagamento_antecipado', 'Sim').click(); await esperar(); assert.deepEqual(c.T.gravou[1]!.mud, { pagamento_antecipado: true });
});


// ══════════ revisão 4 do sênior (Chrome real: campo de texto no meio do clique, fila de gravações, «Atual» que não busca, Período que sobrevive à troca de caixa) ══════════
test('DEFEITO 1 no Chrome — o «change» do campo de texto chega com o foco JÁ FORA do campo (a página é o elemento ativo): ele só grava e marca «sujo»; o botão debaixo do mouse e o campo seguinte NÃO somem', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }) }); c.T.fixarChat = true; paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar();
  const gu = c.doc.querySelector('#dd-gu')!; const q = entrada(c.doc, 'quem_agendou'); q.focus(); q.value = 'Mari';
  const hoje = campoSeg(c, 'data_consulta', 'Hoje'), eu = campoSeg(c, 'quem_agendou', 'Eu');
  q.blur(); q.dispara('change'); // como no Chrome: o foco já saiu quando o «change» dispara
  assert.equal(c.doc.activeElement, null, 'a página é o elemento ativo'); assert.equal(c.doc.querySelector('#dd-gu'), gu, 'o cartão NÃO foi refeito');
  assert.equal(hoje.isConnected, true, 'o botão «Hoje» (debaixo do mouse) continua lá'); assert.equal(eu.isConnected, true, 'e o campo/botão para onde o Tab vai também');
  q.dispara('focusout', { relatedTarget: hoje }); hoje.focus(); await esperar(); await c.timers(); // o mouse apertou «Hoje»: o foco vai para o botão; a gravação do texto volta enquanto isso assert.equal(hoje.isConnected, true, 'o foco foi para outro lugar DENTRO do cartão: nada é refeito');
  await c.passar(); await c.passar(); assert.equal(hoje.isConnected, true, 'nem nas passadas seguintes');
  assert.equal(c.doc.querySelector('#dd-gu .bar span')!.textContent, '1 de 4 preenchidos', 'a barra acompanha no lugar'); assert.ok(campoDoGuia(c.doc, 'quem_agendou')!.classes().includes('ok'), 'o ✓ também'); assert.equal(c.doc.querySelector('#dd-gu .pill b')!.textContent, '3');
  hoje.click(); await esperar(); assert.deepEqual(c.T.gravou.map((g) => g.mud), [{ quem_agendou: 'Mari' }, { data_consulta: '2026-12-11' }], '«Mari» e depois «Hoje»: os dois gravam');
  await c.passar(); assert.notEqual(c.doc.querySelector('#dd-gu'), gu, 'o clique é do usuário: aí o cartão refaz');
  // Tab para o campo seguinte: não o destrói
  const d = cena({ chat: chatBase({ etapa: 'Agendado' }) }); paraOGuia(d); await d.passar(); pilula(d.doc).click(); await d.passar();
  const q2 = entrada(d.doc, 'quem_agendou'), prox = campoSeg(d, 'quem_agendou', 'Eu'); q2.focus(); q2.value = 'Ana'; q2.blur(); q2.dispara('change'); q2.dispara('focusout', { relatedTarget: prox }); prox.focus(); await d.passar(); await d.timers();
  assert.equal(prox.isConnected, true, 'Tab: o próximo campo continua no cartão'); assert.equal(d.doc.activeElement, prox);
  prox.blur(); prox.dispara('focusout', { relatedTarget: null }); await d.timers(); await d.passar(); assert.equal(prox.isConnected, false, 'só quando o foco SAI do cartão ele refaz (e agora mostra «Salvo»/o valor)');
});

test('FILA de gravações — «Hoje», hora (Enter), «Primeira», «Eu», «Não» com rede lenta gravam os 5 campos, em série e na ordem; nenhum é descartado em silêncio', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }) }); (c.T.defs as Record<string, unknown>).pagamento_antecipado = { attribute_key: 'pagamento_antecipado', attribute_display_type: 'checkbox' }; (c.T.defs as Record<string, { attribute_values?: string[] }>).categoria_consulta!.attribute_values = ['Primeira', 'Retorno', 'Sessão'];
  c.T.segurar = true; paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar();
  campoSeg(c, 'data_consulta', 'Hoje').click(); await esperar(); assert.equal(c.T.gravou.length, 1);
  const h = entrada(c.doc, 'hora_consulta'); h.focus(); h.dispara('keydown', { key: '1' }); h.value = '14:30'; h.dispara('keydown', { key: 'Enter' }); await esperar();
  campoSeg(c, 'categoria_consulta', 'Primeira').click(); campoSeg(c, 'quem_agendou', 'Eu').click(); campoSeg(c, 'pagamento_antecipado', 'Não').click(); await esperar();
  assert.equal(c.T.gravou.length, 1, 'enquanto a primeira não volta, as outras esperam na fila (nada é gravado ao mesmo tempo)');
  const selos = () => [...c.doc.querySelectorAll('#dd-gu .fd[data-k] label em')].map((e) => e.textContent);
  for (let i = 2; i <= 5; i++) { c.T.soltar!(); await esperar(); assert.equal(c.T.gravou.length, i, `soltou a ${i - 1}ª: a ${i}ª sai`); }
  c.T.soltar!(); await esperar(); assert.deepEqual(c.T.gravou.map((g) => g.mud), [{ data_consulta: '2026-12-11' }, { hora_consulta: '14:30' }, { categoria_consulta: 'Primeira' }, { quem_agendou: 'Atendente Teste' }, { pagamento_antecipado: false }], 'os 5, na ordem');
  assert.ok(!selos().includes('Salvando…'), 'nada ficou «Salvando…»');
  // o mesmo campo clicado duas vezes na espera: só o último valor sai
  const d = cena({ chat: chatBase({ etapa: 'Agendado' }) }); (d.T.defs as Record<string, { attribute_values?: string[] }>).categoria_consulta!.attribute_values = ['Primeira', 'Retorno', 'Sessão'];
  d.T.segurar = true; paraOGuia(d); await d.passar(); pilula(d.doc).click(); await d.passar(); campoSeg(d, 'data_consulta', 'Hoje').click(); await esperar();
  campoSeg(d, 'categoria_consulta', 'Primeira').click(); await esperar(); campoSeg(d, 'categoria_consulta', 'Retorno').click(); await esperar(); d.T.soltar!(); await esperar(); d.T.soltar!(); await esperar(); d.T.soltar!(); await esperar();
  assert.deepEqual(d.T.gravou.map((g) => g.mud), [{ data_consulta: '2026-12-11' }, { categoria_consulta: 'Retorno' }], 'só o último valor de cada campo');
  // outra gravação (a do menu da etapa) está no ar: a fila espera a vez em vez de descartar
  const e = cena({ chat: chatBase({ etapa: 'Agendado' }) }); paraOGuia(e); await e.passar(); pilula(e.doc).click(); await e.passar(); e.rodar('salvando = true'); campoSeg(e, 'data_consulta', 'Hoje').click(); await esperar();
  assert.equal(e.T.gravou.length, 0, 'o modo está salvando outra coisa: espera'); e.rodar('salvando = false'); await e.timers(150); assert.equal(e.T.gravou.length, 1, 'liberou: grava');
});

test('FILA — se a gravação FALHA o campo mostra «Não salvou» e o Enter de novo tenta outra vez (o «ultimo» só vale depois do sucesso); repetir o mesmo valor em voo não grava duas vezes', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }) }); c.T.segurar = true; paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar();
  const h = entrada(c.doc, 'hora_consulta'); h.focus(); h.dispara('keydown', { key: '1' }); h.value = '14:30'; h.dispara('keydown', { key: 'Enter' }); await esperar(); h.dispara('blur', { relatedTarget: null }); await esperar();
  assert.equal(c.T.gravou.length, 1, 'Enter + blur com o mesmo valor em voo: uma gravação só');
  h.focus(); // a pessoa volta ao campo enquanto a gravação segue no ar
  c.T.soltar!(false); await esperar(); await c.passar(); assert.equal(c.doc.querySelector('#dd-gu .fd[data-k="hora_consulta"] label em')!.textContent, 'Não salvou. Tente de novo');
  const h2 = entrada(c.doc, 'hora_consulta'); assert.ok(h2 === h, 'o foco segue no campo: o cartão não foi refeito, o MESMO campo (e o mesmo «ultimo») tenta de novo'); h2.dispara('keydown', { key: 'Enter' }); await esperar(); assert.equal(c.T.gravou.length, 2, 'tenta de novo com o mesmo valor');
  c.T.soltar!(true); await esperar(); h2.dispara('keydown', { key: 'Enter' }); await esperar(); assert.equal(c.T.gravou.length, 2, 'deu certo: agora o mesmo valor não grava de novo');
});

test('NITS — na trava o «Mudar» liga no «input» do último campo (valor completo e válido), sem sair do campo; meio digitado não liga', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado', attrs: { data_consulta: '2026-12-15' } }) }); (c.T.defs as Record<string, unknown>).situacao_consulta = { attribute_key: 'situacao_consulta', attribute_display_type: 'list', attribute_values: ['Agendado', 'Confirmado', 'Atendido'] }; await abrirTrava(c, 'Confirmado');
  const h = entrada(c.doc, 'hora_consulta'); h.focus(); assert.equal(c.doc.querySelector('#dd-gu .ir')!.disabled, true);
  h.value = ''; h.dispara('input'); assert.equal(c.doc.querySelector('#dd-gu .ir')!.disabled, true, 'meio digitado (o Chrome devolve vazio): continua desligado');
  h.value = '14:30'; h.dispara('input'); assert.equal(c.doc.querySelector('#dd-gu .ir')!.disabled, false, 'valor completo: liga, sem esperar a saída do campo'); assert.equal(entrada(c.doc, 'hora_consulta'), h, 'o campo não foi refeito'); assert.equal(c.T.gravou.length, 0, 'e nada grava antes de «Mudar»');
  c.doc.querySelector('#dd-gu .ir')!.click(); await esperar(); assert.deepEqual(c.T.gravou[0]!.mud, { hora_consulta: '14:30', situacao_consulta: 'Confirmado', etapa: 'Confirmado' }, 'UM POST só');
  const d = cena({ chat: chatBase({ etapa: 'Agendado' }) }); await abrirTrava(d, 'Confirmado'); const dd = entrada(d.doc, 'data_consulta'); dd.focus(); dd.value = '0002-12-20'; dd.dispara('input'); const hh = entrada(d.doc, 'hora_consulta'); hh.value = '14:30'; hh.dispara('input');
  assert.equal(d.doc.querySelector('#dd-gu .ir')!.disabled, true, 'data com ano 0002 não vale'); dd.value = '2026-12-20'; dd.dispara('input'); assert.equal(d.doc.querySelector('#dd-gu .ir')!.disabled, false);
});

test('TRAVA — o rascunho de A NÃO aparece como salvo ao voltar (A → B → A): fora da trava o cartão mostra só o que está salvo', async () => {
  const A = chatBase({ etapa: 'Agendado', attrs: { data_consulta: '2026-12-15' } }); const c = cena({ chat: A }); await abrirTrava(c, 'Confirmado');
  const h = entrada(c.doc, 'hora_consulta'); h.focus(); h.value = '14:30'; h.dispara('input'); assert.equal(c.doc.querySelector('#dd-gu .ir')!.disabled, false, 'o rascunho existe na trava');
  c.T.chat = { ...chatBase({ etapa: 'Agendado' }), id: 12 }; await c.passar(); await c.passar(); await c.passar();
  c.T.chat = A; await c.passar(); await c.passar(); assert.equal(contar(c.doc, '#dd-gu[data-trava="1"]'), 0, 'a trava não voltou sozinha');
  pilula(c.doc).click(); await c.passar();
  const h2 = entrada(c.doc, 'hora_consulta'); assert.equal(h2.value, '', 'a hora que ninguém salvou não aparece preenchida'); assert.ok(!campoDoGuia(c.doc, 'hora_consulta')!.classes().includes('ok'), 'nem marcada como completa');
  assert.equal(c.T.gravou.length, 0, 'e nada foi gravado');
});

test('TRAVA — apagar o campo (Backspace) tira o rascunho: «Mudar» desliga e nenhum POST leva um valor que não está na tela', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado', attrs: { data_consulta: '2026-12-15' } }) }); await abrirTrava(c, 'Confirmado'); const ir = () => c.doc.querySelector('#dd-gu .ir')!;
  const h = entrada(c.doc, 'hora_consulta'); h.focus(); h.value = '14:30'; h.dispara('input'); assert.equal(ir().disabled, false);
  h.value = '14:3'; h.dispara('input'); assert.equal(ir().disabled, true, 'meio apagado: desliga');
  h.value = '14:30'; h.dispara('input'); assert.equal(ir().disabled, false); h.value = ''; h.dispara('input'); assert.equal(ir().disabled, true, 'vazio: desliga');
  assert.equal(entrada(c.doc, 'hora_consulta'), h, 'o campo não foi refeito (o foco fica)'); ir().click(); await esperar(); await c.passar();
  assert.ok(!c.T.gravou.some((g) => JSON.stringify(g.mud).includes('14:30')), 'nenhum POST com a hora que foi apagada'); assert.equal(c.T.gravou.length, 0);
  // data com ano 0002 e depois apagada: o mesmo
  const d = cena({ chat: chatBase({ etapa: 'Agendado', attrs: { hora_consulta: '14:30' } }) }); await abrirTrava(d, 'Confirmado'); const dd = entrada(d.doc, 'data_consulta'); dd.focus(); dd.value = '2026-12-20'; dd.dispara('input'); assert.equal(d.doc.querySelector('#dd-gu .ir')!.disabled, false);
  dd.value = ''; dd.dispara('input'); assert.equal(d.doc.querySelector('#dd-gu .ir')!.disabled, true, 'data apagada: desliga');
});

test('NIT — o selo «Salvo» de um paciente não aparece no paciente seguinte (gravação que volta depois da troca)', async () => {
  const A = chatBase({ etapa: 'Agendado' }); const c = cena({ chat: A }); c.T.segurar = true; paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar();
  const h = entrada(c.doc, 'hora_consulta'); h.focus(); h.dispara('keydown', { key: '1' }); h.value = '14:30'; h.dispara('keydown', { key: 'Enter' }); await esperar(); assert.equal(c.T.gravou.length, 1, 'gravando A');
  c.T.chat = { ...chatBase({ etapa: 'Agendado' }), id: 12 }; await c.passar(); await c.passar(); pilula(c.doc).click(); await c.passar();
  c.T.soltar!(true); await esperar(); await c.passar(); await c.passar();
  const sel = c.doc.querySelector('#dd-gu .fd[data-k="hora_consulta"] label em'); assert.ok(!sel || sel.textContent !== 'Salvo', 'o paciente seguinte não mostra «Salvo»');
});

// a loja como o Chatwoot 4.19.1 a entrega: o filtro CRU em snake_case (getAppliedConversationFilters) e o V2 em camelCase (attributeKey, filterOperator…); soV2 tira o cru
const paraCamel = (o: Record<string, unknown>) => { const r: Record<string, unknown> = {}; for (const k of Object.keys(o)) r[k.replace(/_([a-z0-9])/g, (_m: string, x: string) => x.toUpperCase())] = o[k]; return r; };
function montarOrg(filtroInicial: unknown[], soV2 = false) {
  const c = cena(); const o = paraOrganizar(c); let aplic: unknown[] = filtroInicial; const g = (c.T.loja as { getters: Record<string, unknown>; dispatch: (a: string, p?: unknown) => void });
  const rota: { inboxId: number; teamId: number; labels: string[]; conversationType: string } = { inboxId: 0, teamId: 0, labels: [], conversationType: '' };
  Object.defineProperty(g.getters, 'getAppliedConversationFiltersV2', { get: () => (aplic as Array<Record<string, unknown>>).map(paraCamel), configurable: true });
  if (!soV2) Object.defineProperty(g.getters, 'getAppliedConversationFilters', { get: () => aplic, configurable: true });
  Object.defineProperty(g.getters, 'getChatListFilters', { get: () => rota, configurable: true });
  g.dispatch = (a, p) => { c.T.despachos.push({ a, p: p === undefined ? undefined : JSON.parse(JSON.stringify(p)) }); if (a === 'setConversationFilters') aplic = p as unknown[]; if (a === 'clearConversationFilters') aplic = []; };
  return { c, o, g, rota, aplic: () => aplic, define: (x: unknown[]) => { aplic = x; } };
}
const acoes = (c: ReturnType<typeof cena>) => c.T.despachos.map((d) => d.a);

test('«Atual» na ORDEM REAL do modo (a barra do funil já saiu quando o limpar roda): sem o «Tudo» usa o «Limpar filtros» nativo; sem ele faz o que o nativo faz (zera a página, esvazia, limpa e BUSCA de novo)', async () => {
  const a = montarOrg([]); await a.c.passar(); botao(a.c.doc, 'dd-org-cal').click(); a.c.doc.querySelectorAll('#dd-org-pop button.o')[2]!.click(); await a.c.passar();
  assert.ok((a.aplic() as Array<{ attribute_key: string }>).some((x) => x.attribute_key === 'created_at'));
  a.o.barra.parentNode!.removeChild(a.o.barra); a.c.T.despachos.length = 0; a.c.T.visual = false; await a.c.passar();
  assert.deepEqual(acoes(a.c), ['conversationPage/reset', 'emptyAllConversations', 'clearConversationFilters', 'updateChatListFilters', 'fetchAllConversations'], 'a lista é limpa E buscada (clearConversationFilters sozinha só tira o filtro e não busca)');
  assert.deepEqual(a.c.T.despachos[3]!.p, { page: 1 }, 'a busca começa na página 1 (o filtro básico já está na loja)');
  // com o botão nativo na tela, é ele que faz tudo
  const b = montarOrg([]); await b.c.passar(); botao(b.c.doc, 'dd-org-cal').click(); b.c.doc.querySelectorAll('#dd-org-pop button.o')[2]!.click(); await b.c.passar();
  const nativo = no(b.c.doc, 'button', '', { 'aria-label': 'Limpar filtros' }); b.o.wl.appendChild(nativo); b.o.barra.parentNode!.removeChild(b.o.barra); b.c.T.despachos.length = 0; b.c.T.visual = false; await b.c.passar();
  assert.equal(nativo.clicks, 1, 'o botão nativo foi clicado'); assert.ok(!acoes(b.c).includes('clearConversationFilters'), 'sem refazer na mão');
  // com a barra do funil (clique no «Atual» do menu) segue pelo «Tudo»
  const d = montarOrg([]); await d.c.passar(); botao(d.c.doc, 'dd-org-cal').click(); d.c.doc.querySelectorAll('#dd-org-pop button.o')[2]!.click(); await d.c.passar(); const tudo = d.o.barra.querySelector('[data-id="tudo"]')!; const n0 = tudo.clicks;
  botao(d.c.doc, 'dd-org-cal').click(); d.c.doc.querySelectorAll('#dd-org-pop button.o')[0]!.click(); await d.c.passar(); assert.equal(d.c.rodar('orgPer'), 'qualquer'); assert.equal(tudo.clicks, n0 + 1);
});

const rotulo = (c: ReturnType<typeof cena>) => botao(c.doc, 'dd-org-cal').textContent.replace(/\s+/g, ' ').trim();
const escolher = async (c: ReturnType<typeof cena>, n: number) => { botao(c.doc, 'dd-org-cal').click(); c.doc.querySelectorAll('#dd-org-pop button.o')[n]!.click(); await c.passar(); };
const buscas = (c: ReturnType<typeof cena>) => c.T.despachos.filter((d) => d.a === 'fetchFilteredConversations');
type Cond = { attribute_key?: string; filter_operator?: string; values?: unknown };

test('TROCA DE CAIXA/ETIQUETA/TIME com o Período ligado: o Chatwoot limpa os filtros e busca a tela nova; o Período volta a «Período» e NADA é reaplicado (reaplicar listaria as conversas de todas as caixas)', async () => {
  const a = montarOrg([]); a.rota.inboxId = 7; await a.c.passar(); await escolher(a.c, 2); await a.c.passar(); await a.c.passar(); assert.notEqual(rotulo(a.c), 'Período', 'o Período está ligado');
  a.c.rodar('orgAplicando = 0'); a.rota.inboxId = 9; a.define([]); a.c.T.despachos.length = 0; a.c.T.timers.length = 0; // o Chatwoot trocou de caixa e limpou (resetAndFetchData)
  await a.c.passar(); await a.c.passar(); await a.c.timers();
  assert.equal(a.c.rodar('orgPer'), 'qualquer'); assert.equal(rotulo(a.c), 'Período', 'o rótulo voltou'); assert.deepEqual(a.c.T.despachos, [], 'nenhuma busca nossa');
  // etiqueta e time: o mesmo
  for (const troca of [(r: typeof a.rota) => { r.labels = ['etiqueta-x']; }, (r: typeof a.rota) => { r.teamId = 4; }]) {
    const e = montarOrg([]); await e.c.passar(); await escolher(e.c, 2); await e.c.passar(); e.c.rodar('orgAplicando = 0'); troca(e.rota); e.define([]); e.c.T.despachos.length = 0;
    await e.c.passar(); await e.c.passar(); await e.c.timers(); assert.equal(e.c.rodar('orgPer'), 'qualquer'); assert.deepEqual(e.c.T.despachos, []);
  }
  // o chip trocou o filtro e tirou só a data (ficou OUTRO filtro, na MESMA tela): aí a data volta, como antes
  const b = montarOrg([]); await b.c.passar(); await escolher(b.c, 2);
  b.c.rodar('orgAplicando = 0'); b.define([{ attribute_key: 'status', filter_operator: 'equal_to', values: [{ id: 'open', name: 'Aberta' }], query_operator: 'and' }, { attribute_key: 'etapa', filter_operator: 'equal_to', values: 'Agendado', query_operator: null }]); b.c.T.despachos.length = 0;
  await b.c.passar(); await b.c.timers(); assert.notEqual(b.c.rodar('orgPer'), 'qualquer', 'o Período segue ligado'); assert.ok(acoes(b.c).includes('setConversationFilters'), 'e a data volta ao filtro');
  // a loja que não expõe o filtro aplicado: nunca conclui «limparam»
  const c = cena(); paraOrganizar(c); await c.passar(); await escolher(c, 2); c.rodar('orgAplicando = 0'); await c.passar(); await c.timers(); assert.notEqual(c.rodar('orgPer'), 'qualquer');
});

test('CHATWOOT 4.19.1 — o getter V2 chega em camelCase (attributeKey, filterOperator…): UMA busca por escolha em 10 passadas e nenhuma condição sem attribute_key (com e sem o getter cru)', async () => {
  for (const soV2 of [false, true]) {
    const a = montarOrg([], soV2); await a.c.passar(); await escolher(a.c, 2);
    for (let i = 0; i < 10; i++) { await a.c.passar(); await a.c.timers(); }
    assert.equal(buscas(a.c).length, 1, `soV2=${soV2}: uma busca só, sem laço`);
    const ap = a.aplic() as Cond[]; assert.ok(ap.length > 0 && ap.every((x) => typeof x.attribute_key === 'string' && x.attribute_key), 'toda condição tem attribute_key');
    // a 2ª escolha: de novo UMA busca, sem condição quebrada e sem data repetida
    await escolher(a.c, 3); for (let i = 0; i < 10; i++) { await a.c.passar(); await a.c.timers(); }
    assert.equal(buscas(a.c).length, 2, `soV2=${soV2}: uma busca por escolha`);
    const p2 = (buscas(a.c)[1]!.p as { queryData: { payload: Cond[] } }).queryData.payload; assert.ok(p2.every((x) => x.attribute_key), 'sem condição sem attribute_key'); assert.equal(p2.filter((x) => x.attribute_key === 'created_at').length, 1, 'uma data só (a de antes sai)');
  }
  // com um filtro de chip por baixo (camelCase): ele é mantido, em snake_case, e a data entra uma vez
  const c = montarOrg([{ attribute_key: 'etapa', filter_operator: 'equal_to', values: ['Agendado'], query_operator: null }], true); await c.c.passar(); await escolher(c.c, 2); for (let i = 0; i < 6; i++) { await c.c.passar(); await c.c.timers(); }
  assert.equal(buscas(c.c).length, 1); const pl = (buscas(c.c)[0]!.p as { queryData: { payload: Cond[] } }).queryData.payload; assert.deepEqual(pl.map((x) => x.attribute_key), ['etapa', 'created_at']);
});

test('PERÍODO dentro de uma CAIXA / ETIQUETA / TIME: a data leva a caixa, a etiqueta e o time junto (nunca lista as conversas de todas as caixas); «Qualquer data» limpa; menções e «participando» não têm Período', async () => {
  const a = montarOrg([]); a.rota.inboxId = 7; a.rota.labels = ['etiqueta-x']; a.rota.teamId = 4; await a.c.passar(); await escolher(a.c, 2);
  const f1 = (buscas(a.c)[0]!.p as { queryData: { payload: Cond[] } }).queryData.payload;
  const chaves = f1.map((x) => x.attribute_key); assert.ok(chaves.includes('inbox_id') && chaves.includes('labels') && chaves.includes('team_id') && chaves.includes('created_at'), 'caixa, etiqueta, time e data');
  assert.deepEqual(f1.find((x) => x.attribute_key === 'inbox_id')!.values, [7]); assert.deepEqual(f1.find((x) => x.attribute_key === 'labels')!.values, ['etiqueta-x']); assert.deepEqual(f1.find((x) => x.attribute_key === 'team_id')!.values, [4]);
  // trocar o período NÃO repete a caixa que já está no filtro
  for (let i = 0; i < 4; i++) { await a.c.passar(); await a.c.timers(); } await escolher(a.c, 3);
  const f2 = (buscas(a.c)[1]!.p as { queryData: { payload: Cond[] } }).queryData.payload; assert.equal(f2.filter((x) => x.attribute_key === 'inbox_id').length, 1); assert.equal(f2.filter((x) => x.attribute_key === 'team_id').length, 1); assert.equal(f2.filter((x) => x.attribute_key === 'created_at').length, 1);
  // «Qualquer data»: sobrou só a tela (caixa, etiqueta, time) e a aberta = limpa pelo caminho nativo (Tudo), sem filtro solto
  const tudo = a.o.barra.querySelector('[data-id="tudo"]')!; const n0 = tudo.clicks; await escolher(a.c, 0); assert.equal(a.c.rodar('orgPer'), 'qualquer'); assert.equal(tudo.clicks, n0 + 1, 'limpou pelo «Tudo»');
  // com um chip na tela e «Qualquer data»: o chip fica e a caixa continua no filtro
  const b = montarOrg([]); b.rota.inboxId = 7; await b.c.passar(); await escolher(b.c, 2); b.c.T.despachos.length = 0;
  b.define([{ attribute_key: 'inbox_id', filter_operator: 'equal_to', values: [7], query_operator: 'and' }, { attribute_key: 'etapa', filter_operator: 'equal_to', values: ['Agendado'], query_operator: 'and' }, { attribute_key: 'created_at', filter_operator: 'is_greater_than', values: '2026-12-04', query_operator: null }]);
  await escolher(b.c, 0); const sf = b.c.T.despachos.find((d) => d.a === 'setConversationFilters')!.p as Cond[]; assert.deepEqual(sf.map((x) => x.attribute_key), ['inbox_id', 'etapa'], 'a data saiu; a caixa e o chip ficaram, cada um uma vez');
  // «Minhas», «Menções», «Participando»: o filtro não diz isso: sem Período e sem Copiar
  const m = montarOrg([]); await m.c.passar(); assert.equal(contar(m.c.doc, '.dd-org-cal'), 1); m.rota.conversationType = 'mention'; await m.c.passar(); assert.equal(contar(m.c.doc, '.dd-org-cal'), 0, 'sem Período'); assert.equal(contar(m.c.doc, '.dd-org-cp'), 0, 'sem Copiar'); m.rota.conversationType = ''; await m.c.passar(); assert.equal(contar(m.c.doc, '.dd-org-cal'), 1, 'voltou na tela comum');
});

test('«Tudo» do funil NÃO zera o Período (só a troca de tela ou o «Limpar filtros» nativo zeram): a data volta ao filtro; o nativo limpa tudo e o rótulo volta a «Período»', async () => {
  const a = montarOrg([]); await a.c.passar(); await escolher(a.c, 2); await a.c.passar(); const rot0 = rotulo(a.c); assert.notEqual(rot0, 'Período');
  // clique do usuário no «Tudo»: o funil limpa o filtro (a data some junto)
  a.c.rodar('orgAplicando = 0'); a.o.barra.querySelector('[data-id="tudo"]')!.click(); a.define([]); a.c.T.despachos.length = 0;
  await a.c.passar(); await a.c.passar(); await a.c.timers(); assert.equal(a.c.rodar('orgPer'), '7d', 'o Período continua'); assert.equal(rotulo(a.c), rot0); assert.ok(acoes(a.c).includes('setConversationFilters'), 'e a data volta ao filtro');
  assert.ok((a.aplic() as Cond[]).some((x) => x.attribute_key === 'created_at'));
  // «Limpar filtros» NATIVO do Chatwoot: zera o Período e não reaplica nada
  const nativo = no(a.c.doc, 'button', '', { 'aria-label': 'Limpar filtros' }); a.o.wl.appendChild(nativo); a.c.rodar('orgAplicando = 0'); a.c.T.despachos.length = 0; a.c.T.avanco += 5000; await a.c.passar();
  nativo.dispara('click'); a.define([]); await a.c.passar(); await a.c.passar(); await a.c.timers();
  assert.equal(a.c.rodar('orgPer'), 'qualquer'); assert.equal(rotulo(a.c), 'Período'); assert.deepEqual(a.c.T.despachos, [], 'nada reaplicado');
  // sem Período ligado, clicar no nativo não faz nada nosso
  a.c.T.despachos.length = 0; nativo.dispara('click'); await a.c.passar(); assert.deepEqual(a.c.T.despachos, []);
});

test('FAIXA — «Último mês» e «Últimos 3 meses» no dia 31 não estouram para o mês seguinte (31/12 menos 1 mês é 30/11, não 01/12); 29/02 menos 1 ano é 28/02', () => {
  const L = pura<LORG>(LOGICA_ORGANIZAR_JS); const em = (a: number, m: number, d: number) => new Date(a, m - 1, d, 10).getTime();
  assert.equal(L.iso(L.faixa('1m', '', '', em(2026, 12, 31))![0]!), '2026-11-30'); assert.equal(L.iso(L.faixa('1m', '', '', em(2026, 3, 31))![0]!), '2026-02-28'); assert.equal(L.iso(L.faixa('3m', '', '', em(2026, 5, 31))![0]!), '2026-02-28');
  assert.equal(L.iso(L.faixa('1a', '', '', em(2028, 2, 29))![0]!), '2027-02-28'); assert.equal(L.iso(L.faixa('1m', '', '', em(2026, 12, 11))![0]!), '2026-11-11', 'o dia comum não muda');
});


// ══════════ rodada 6: fila por conversa, estado por conversa, «Atual» com gravação no ar, pasta, «Próximo», dia de São Paulo ══════════
const chip = (c: ReturnType<typeof cena>, k: string, txt: string) => [...c.doc.querySelectorAll(`#dd-gu .fd[data-k="${k}"] .ch button`)].find((b) => b.textContent === txt)!;
const outraConversa = (c: ReturnType<typeof cena>, id: number) => { c.T.chat = { ...chatBase({ etapa: 'Agendado' }), id }; };

test('FILA POR CONVERSA — «Eu» e «Hoje» em A e depois «Hoje» e «Eu» em B, com a 1ª gravação ainda no ar: as 4 saem, cada uma na conversa certa (a chave é conversa + campo)', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }) }); c.T.segurar = true; paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar();
  chip(c, 'quem_agendou', 'Eu').click(); await esperar(); chip(c, 'data_consulta', 'Hoje').click(); await esperar(); assert.equal(c.T.gravou.length, 1, 'A: «Eu» no ar, «Hoje» na fila');
  outraConversa(c, 12); await c.passar(); await c.passar(); pilula(c.doc).click(); await c.passar();
  chip(c, 'data_consulta', 'Hoje').click(); await esperar(); chip(c, 'quem_agendou', 'Eu').click(); await esperar();
  for (let i = 0; i < 6; i++) { c.T.soltar?.(); await esperar(); await c.passar(); }
  assert.deepEqual(c.T.gravou.map((g) => `${g.id} ${Object.keys(g.mud)[0]}`).sort(), ['11 data_consulta', '11 quem_agendou', '12 data_consulta', '12 quem_agendou'], 'quatro gravações, duas por conversa, nenhuma engolida');
  assert.equal(c.T.avisos.length, 0, 'e nenhum aviso de erro');
});

test('ESTADO POR CONVERSA — a data escolhida pelo seletor em A (o temporizador de 500 ms ainda não disparou) nunca aparece em B, e o temporizador grava em A, não na aberta', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }) }); c.T.segurar = true; paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar();
  const d = entrada(c.doc, 'data_consulta'); d.focus(); d.value = '2026-12-21'; d.dispara('input'); d.dispara('change');
  outraConversa(c, 12); await c.passar(); await c.passar(); pilula(c.doc).click(); await c.passar();
  await c.timers(); await esperar(); // o temporizador do seletor de A dispara agora, com B aberta
  assert.equal(c.T.gravou.length, 1); assert.equal(c.T.gravou[0]!.id, 11, 'gravou em A'); assert.equal(entrada(c.doc, 'data_consulta').value, '', 'B não mostra a data de A');
  const selo = c.doc.querySelector('#dd-gu .fd[data-k="data_consulta"] label em'); assert.ok(!selo, 'nem «Salvando» nem «Salvo» em B');
  c.T.soltar?.(); await esperar(); await c.passar(); await c.timers(); assert.equal(entrada(c.doc, 'data_consulta').value, '', 'e depois que A salvou, B segue vazia'); assert.ok(!c.doc.querySelector('#dd-gu .fd[data-k="data_consulta"] label em'));
});

test('«ATUAL» COM GRAVAÇÃO NO AR — a fila e os temporizadores zeram, a gravação que já saiu termina e NADA é redesenhado (o cartão não volta sem estilo)', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }) }); c.T.segurar = true; paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar();
  chip(c, 'data_consulta', 'Hoje').click(); await esperar(); chip(c, 'quem_agendou', 'Eu').click(); await esperar(); assert.equal(c.T.gravou.length, 1, 'uma no ar e outra na fila');
  c.T.visual = false; await c.passar(); assert.equal(contar(c.doc, '#dd-gu'), 0, 'o cartão saiu com o «Atual»');
  c.T.soltar?.(); await esperar(); await c.passar(); await c.timers(); assert.equal(contar(c.doc, '#dd-gu'), 0, 'a gravação voltou e não redesenhou o cartão'); assert.equal(c.T.gravou.length, 1, 'a fila foi zerada: a 2ª nunca sai');
  c.T.visual = true; await c.passar(); await c.passar(); assert.equal(contar(c.doc, '#dd-gu'), 1, 'ligando de novo o guia volta');
});

test('«PRÓXIMO» só existe se a etapa está no CRM da conta: sem ela, o botão some (nunca grava uma etapa que não existe)', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }) }); paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar(); assert.equal(contar(c.doc, '#dd-gu .ir2'), 1, 'com a etapa no CRM, o Próximo aparece');
  const d = cena({ chat: chatBase({ etapa: 'Agendado' }) }); const defs = d.T.defs as Record<string, { attribute_values?: string[] }>; defs.etapa = { ...defs.etapa!, attribute_values: ['Novo lead', 'Agendado'] };
  paraOGuia(d); await d.passar(); pilula(d.doc).click(); await d.passar(); assert.equal(contar(d.doc, '#dd-gu .ir2'), 0, 'a etapa seguinte não existe no CRM: sem botão'); assert.equal(contar(d.doc, '#dd-gu .fim'), 0, 'e sem a mentira «última etapa»');
});

const PASTA = { id: 3, name: 'WhatsApp', query: { payload: [{ attribute_key: 'inbox_id', filter_operator: 'equal_to', values: [5], query_operator: 'and' }, { attribute_key: 'etapa', filter_operator: 'equal_to', values: ['Agendado'], query_operator: null }] } };
test('PERÍODO NUMA PASTA (/custom_view/:id do 4.19.1: a pasta não vai para appliedFilters nem para a caixa): a busca leva a consulta da pasta + a data; «Qualquer data» volta à busca da pasta; trocar de pasta zera', async () => {
  const a = montarOrg([]); (a.g.getters as Record<string, unknown>)['customViews/getActiveConversationFolder'] = PASTA; await a.c.passar(); await escolher(a.c, 2);
  const f1 = (buscas(a.c)[0]!.p as { queryData: { payload: Cond[] } }).queryData.payload; assert.deepEqual(f1.map((x) => x.attribute_key), ['inbox_id', 'etapa', 'created_at'], 'a pasta INTEIRA + a data (a lista não sai da pasta)');
  for (let i = 0; i < 6; i++) { await a.c.passar(); await a.c.timers(); } assert.equal(buscas(a.c).length, 1, 'uma busca só, sem laço');
  await escolher(a.c, 3); const f2 = (buscas(a.c)[1]!.p as { queryData: { payload: Cond[] } }).queryData.payload; assert.deepEqual(f2.map((x) => x.attribute_key), ['inbox_id', 'etapa', 'created_at'], 'trocar o período não repete a pasta');
  // «Qualquer data» com o funil na tela: o «Tudo» (o nativo refaz a busca da pasta)
  const tudo = a.o.barra.querySelector('[data-id="tudo"]')!; const n0 = tudo.clicks; await escolher(a.c, 0); assert.equal(tudo.clicks, n0 + 1);
  // sem funil nem botão nativo: faz o que o nativo faz numa pasta (busca da PRÓPRIA pasta, nunca todas as conversas)
  const b = montarOrg([]); (b.g.getters as Record<string, unknown>)['customViews/getActiveConversationFolder'] = PASTA; await b.c.passar(); await escolher(b.c, 2); b.o.barra.parentNode!.removeChild(b.o.barra); b.c.T.despachos.length = 0; await escolher(b.c, 0);
  assert.ok(!acoes(b.c).includes('fetchAllConversations'), 'nada de buscar todas as conversas'); const pf = b.c.T.despachos.find((d) => d.a === 'fetchFilteredConversations')!.p as { queryData: unknown; page: number }; assert.deepEqual(pf.queryData, PASTA.query); assert.equal(pf.page, 1);
  // pasta com «OU»: a data entra em CADA ramo
  const o = montarOrg([]); (o.g.getters as Record<string, unknown>)['customViews/getActiveConversationFolder'] = { id: 4, name: 'Duas', query: { payload: [{ attribute_key: 'etapa', filter_operator: 'equal_to', values: ['Agendado'], query_operator: 'or' }, { attribute_key: 'etapa', filter_operator: 'equal_to', values: ['Confirmado'], query_operator: null }] } };
  await o.c.passar(); await escolher(o.c, 2); const fo = (buscas(o.c)[0]!.p as { queryData: { payload: Cond[] } }).queryData.payload; assert.equal(fo.filter((x) => x.attribute_key === 'created_at').length, 2, 'uma data por ramo'); assert.equal(fo.length, 4);
  // trocar de pasta zera o Período e nada é buscado
  const t = montarOrg([]); (t.g.getters as Record<string, unknown>)['customViews/getActiveConversationFolder'] = PASTA; await t.c.passar(); await escolher(t.c, 2); t.c.rodar('orgAplicando = 0'); (t.g.getters as Record<string, unknown>)['customViews/getActiveConversationFolder'] = { ...PASTA, id: 9 }; t.define([]); t.c.T.despachos.length = 0;
  await t.c.passar(); await t.c.passar(); assert.equal(t.c.rodar('orgPer'), 'qualquer'); assert.deepEqual(t.c.T.despachos, []);
  // pasta que não dá para ler: sem Período e sem Copiar naquela tela
  const x = montarOrg([]); (x.g.getters as Record<string, unknown>)['customViews/getActiveConversationFolder'] = { id: 5, name: 'Sem consulta' }; await x.c.passar(); assert.equal(contar(x.c.doc, '.dd-org-cal'), 0); assert.equal(contar(x.c.doc, '.dd-org-cp'), 0);
});

test('DIA DE SÃO PAULO — «Hoje» e o Copiar usam o dia de São Paulo (UTC-3), não o do relógio UTC: 22h30 de 11/12 em São Paulo ainda é 11/12', () => {
  const L = pura<LORG>(LOGICA_ORGANIZAR_JS); const noite = Date.UTC(2026, 11, 12, 1, 30); // 22:30 de 11/12 em São Paulo (01:30 UTC de 12/12)
  const h = L.faixa('hoje', '', '', noite)!; assert.equal(L.iso(h[0]!), '2026-12-11'); assert.equal(L.iso(L.faixa('7d', '', '', noite)![0]!), '2026-12-05');
  const dentro = { id: 1, inbox_id: 1, created_at: Date.UTC(2026, 11, 12, 1, 0) / 1000, meta: { sender: { id: 1 } } }, amanha = { id: 2, inbox_id: 1, created_at: Date.UTC(2026, 11, 12, 3, 30) / 1000, meta: { sender: { id: 2 } } }, cedo = { id: 3, inbox_id: 1, created_at: Date.UTC(2026, 11, 11, 2, 30) / 1000, meta: { sender: { id: 3 } } };
  assert.deepEqual(L.filtrarRelatorio([dentro, amanha, cedo], h, []).map((x) => x.id), [1], '22h de 11/12 em São Paulo conta em «Hoje»; 00h30 de 12/12 e 23h30 de 10/12 não');
});


// ══════════ 4) consertos da reprovação do sênior (fuso do Período, status da lista, teto do «Copiar lista», guia) ══════════
type LORG2 = LORG & {
  statusDe(v: unknown): string; padraoDe(st: string): Array<{ values: Array<{ id: string }> }>; soAbertas(l: unknown[], st?: string): boolean; soEscopo(l: unknown[], e: unknown[], st?: string): boolean; fuso(): string;
  condPer(f: Date[] | null, agora: number, tz?: string): Array<Record<string, unknown>>; paraApi(l: unknown[]): Array<Record<string, unknown>>;
  lerPaginas(b: (p: number) => Promise<unknown>, max: number): Promise<{ tudo: unknown[]; total: number; cortado: boolean }>;
};

test('FUSO — toda condição de created_at leva «timezone» (sem ele o servidor compara o dia em UTC e some quem chegou das 21h às 23h59 de São Paulo); paraApi não o perde; o mesmo valor do filtro nativo', () => {
  const L = pura<LORG2>(LOGICA_ORGANIZAR_JS);
  const f = L.faixa('esc', '2026-11-01', '2026-11-15', AGORA);
  const duas = L.condPer(f, AGORA, 'America/Sao_Paulo'); assert.equal(duas.length, 2);
  assert.deepEqual(duas.map((x) => x.timezone), ['America/Sao_Paulo', 'America/Sao_Paulo'], 'as duas pontas levam o fuso');
  assert.deepEqual(duas.map((x) => x.attribute_key), ['created_at', 'created_at']);
  const hoje = L.condPer(L.faixa('hoje', '', '', AGORA), AGORA, 'America/Sao_Paulo'); assert.equal(hoje.length, 1); assert.equal(hoje[0]!.timezone, 'America/Sao_Paulo');
  const api = L.paraApi([...duas, { attribute_key: 'etapa', filter_operator: 'equal_to', values: 'Agendado' }]);
  assert.deepEqual(api.slice(0, 2).map((x) => x.timezone), ['America/Sao_Paulo', 'America/Sao_Paulo'], 'o fuso chega até o corpo da API');
  assert.equal('timezone' in api[2]!, false, 'só a data leva fuso (o nativo também não põe nas outras)');
  // sem o 3º argumento vale SEMPRE São Paulo (o dia do rótulo «Hoje»), qualquer que seja o fuso do navegador, com ou sem Intl
  assert.equal(L.condPer(f, AGORA)[0]!.timezone, 'America/Sao_Paulo'); assert.equal(L.fuso(), 'America/Sao_Paulo');
  assert.equal(new Function('Intl', `return (function(){${LOGICA_ORGANIZAR_JS}})().fuso()`)(undefined), 'America/Sao_Paulo');
  assert.equal(new Function('Intl', `return (function(){${LOGICA_ORGANIZAR_JS}})().fuso()`)({ DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone: 'America/Manaus' }) }) }), 'America/Sao_Paulo', 'navegador em Manaus: continua São Paulo');
});

test('FUSO — a busca da página 1, o filtro guardado na loja (que o Chatwoot usa da página 2 em diante) e o Copiar levam o MESMO fuso', async () => {
  const c = cena({ api: async () => ({ payload: [], meta: { all_count: 0 } }) }); paraOrganizar(c); await c.passar(); await escolher(c, 2);
  const guardado = c.T.despachos.find((d) => d.a === 'setConversationFilters')!.p as Array<{ attribute_key: string; timezone?: string }>;
  const api = (buscas(c)[0]!.p as { queryData: { payload: Array<{ attribute_key: string; timezone?: string }> } }).queryData.payload;
  const fusos = (l: Array<{ attribute_key: string; timezone?: string }>) => l.filter((x) => x.attribute_key === 'created_at').map((x) => x.timezone);
  const NAVEGADOR = 'America/Sao_Paulo'; // sempre São Paulo, o mesmo dia do rótulo «Hoje» (o teste não depende do fuso desta máquina)
  assert.deepEqual(fusos(api), [NAVEGADOR], 'página 1: a busca leva o fuso'); assert.deepEqual(fusos(guardado), fusos(api), 'o filtro guardado leva o mesmo (o Chatwoot o reaproveita na página 2)');
  assert.deepEqual(fusos(api).concat(fusos(guardado)).filter((x, i, a) => a.indexOf(x) === i).length, 1, 'um fuso só');
  botao(c.doc, 'dd-org-cp').click(); await esperar(12);
  const post = c.T.chamadas.find((x) => x.m === 'POST')!.b as { payload: Array<{ attribute_key: string; timezone?: string }> }; assert.deepEqual(fusos(post.payload), [NAVEGADOR], 'o Copiar também');
});

test('STATUS — o Período respeita o status da lista (Resolvidas, Todas…) e o «Copiar lista» também; sem status na loja continua «aberta»', async () => {
  const L = pura<LORG2>(LOGICA_ORGANIZAR_JS);
  assert.deepEqual(['open', 'resolved', 'pending', 'snoozed', 'all', '', undefined, 'xx'].map((v) => L.statusDe(v)), ['open', 'resolved', 'pending', 'snoozed', 'all', 'open', 'open', 'open']);
  assert.equal(L.padraoDe('resolved')[0]!.values[0]!.id, 'resolved'); assert.equal(L.padraoDe('xx')[0]!.values[0]!.id, 'open');
  const st = (v: string) => [{ attribute_key: 'status', values: [{ id: v }] }];
  assert.equal(L.soAbertas(st('resolved'), 'resolved'), true, 'só o status da tela = lista sem filtro'); assert.equal(L.soAbertas(st('open'), 'resolved'), false, 'aberta numa tela de resolvidas NÃO é a lista limpa'); assert.equal(L.soAbertas(st('open')), true, 'sem 2º argumento, «open»');
  assert.equal(L.soEscopo(st('resolved'), [], 'resolved'), true);
  for (const [status, esperado] of [['resolved', 'resolved'], ['all', 'all'], [undefined, 'open'], ['open', 'open']] as const) {
    const a = montarOrg([]); (a.rota as Record<string, unknown>).status = status; await a.c.passar(); await escolher(a.c, 1);
    const api = (buscas(a.c)[0]!.p as { queryData: { payload: Array<{ attribute_key: string; values: unknown[] }> } }).queryData.payload;
    assert.deepEqual(api[0], { attribute_key: 'status', filter_operator: 'equal_to', values: [esperado], query_operator: 'AND', attribute_model: 'standard' }, `lista «${status}»: a busca do Período leva o status ${esperado}`);
    assert.equal(api.filter((x) => x.attribute_key === 'status').length, 1, 'um status só');
    const tela = a.c.T.despachos.find((d) => d.a === 'setConversationFilters')!.p as Array<{ attribute_key: string; values: Array<{ id: string }> }>; assert.equal(tela[0]!.values[0]!.id, esperado, 'e o filtro guardado também');
  }
  // trocar o período mantém o status; «Qualquer data» numa lista de resolvidas limpa (era só o status da tela)
  const r = montarOrg([]); (r.rota as Record<string, unknown>).status = 'resolved'; await r.c.passar(); await escolher(r.c, 1); await escolher(r.c, 2); for (let i = 0; i < 4; i++) { await r.c.passar(); await r.c.timers(); }
  assert.equal(buscas(r.c).length, 2); const p2 = (buscas(r.c)[1]!.p as { queryData: { payload: Array<{ attribute_key: string; values: unknown[] }> } }).queryData.payload; assert.deepEqual(p2.filter((x) => x.attribute_key === 'status').map((x) => x.values), [['resolved']]);
  r.c.T.despachos.length = 0; await escolher(r.c, 0); assert.equal(r.o.barra.querySelector('[data-id="tudo"]')!.clicks, 1, '«Qualquer data» volta à lista sem filtro (o «Tudo» limpa), não deixa um filtro de status solto'); assert.ok(!acoes(r.c).includes('setConversationFilters'));
  // o Copiar: com e sem Período, sem filtro nenhum na lista
  for (const [status, per] of [['resolved', 0], ['resolved', 1], ['all', 0], [undefined, 0]] as const) {
    const a = montarOrg([]); (a.rota as Record<string, unknown>).status = status; await a.c.passar(); if (per) await escolher(a.c, per); a.c.T.chamadas.length = 0; botao(a.c.doc, 'dd-org-cp').click(); await esperar(12);
    const corpo = a.c.T.chamadas.find((x) => x.m === 'POST')!.b as { payload: Array<{ attribute_key: string; values: unknown[] }> }; const esperado = status ?? 'open';
    assert.deepEqual(corpo.payload.filter((x) => x.attribute_key === 'status').map((x) => x.values), [[esperado]], `Copiar em «${status}» com período=${per}: o mesmo status da lista`);
    assert.match(a.c.T.copiado[0]!, per ? /^\*Conversas · hoje/ : status === 'resolved' ? /^\*Conversas resolvidas/ : status === 'all' ? /^\*Conversas\*/ : /^\*Conversas abertas/);
  }
});

test('TETO DO COPIAR — acima de 1.000 conversas o texto diz «N de TOTAL» e a tela avisa; abaixo do teto nada muda', async () => {
  const L = pura<LORG2>(LOGICA_ORGANIZAR_JS);
  const por25 = (p: number, total: number) => Promise.resolve({ payload: Array.from({ length: Math.max(0, Math.min(25, total - (p - 1) * 25)) }, (_, i) => ({ id: (p - 1) * 25 + i + 1 })), meta: { all_count: total } });
  const grande = await L.lerPaginas((p) => por25(p, 1340), 40); assert.equal(grande.tudo.length, 1000); assert.equal(grande.total, 1340); assert.equal(grande.cortado, true);
  const justo = await L.lerPaginas((p) => por25(p, 1000), 40); assert.equal(justo.tudo.length, 1000); assert.equal(justo.cortado, false, '1.000 de 1.000 está completo');
  const pouco = await L.lerPaginas((p) => por25(p, 60), 40); assert.deepEqual([pouco.tudo.length, pouco.cortado], [60, false]);
  const semTotal = await L.lerPaginas((p) => Promise.resolve({ payload: Array.from({ length: p < 3 ? 20 : p === 3 ? 7 : 0 }, (_, i) => ({ id: p * 100 + i })), meta: {} }), 40); assert.deepEqual([semTotal.tudo.length, semTotal.cortado], [47, false], 'sem total na resposta só a página vazia encerra (antes parava na 1ª; página curta não prova o fim)');
  const semFim = await L.lerPaginas((p) => Promise.resolve({ payload: Array.from({ length: 25 }, (_, i) => ({ id: p * 100 + i })), meta: {} }), 40); assert.deepEqual([semFim.tudo.length, semFim.cortado, semFim.total], [1000, true, 0]);
  const cs = [{ id: 1, meta: { sender: { name: 'Ana Teste' } }, custom_attributes: {} }];
  const txt = L.relatorioTexto(cs, { nome: 'Conversas', aba: '', faixa: null, per: 'qualquer', rotulo: '', cortado: true, lidas: 1000, total: 1340 });
  assert.match(txt, /⚠ Lista incompleta: só 1000 de 1340 conversas foram lidas\./); assert.match(txt, /Escolha um período menor/);
  assert.match(L.relatorioTexto(cs, { nome: 'Conversas', aba: '', faixa: null, per: 'qualquer', rotulo: '', cortado: true, lidas: 1000, total: 0 }), /só 1000 conversas foram lidas \(o total não veio\)/);
  assert.doesNotMatch(L.relatorioTexto(cs, { nome: 'Conversas', aba: '', faixa: null, per: 'qualquer', rotulo: '', cortado: false, lidas: 1, total: 1 }), /incompleta/);
  // na cola: 1.340 conversas, 25 por página
  const c = cena({ api: async (m, cam) => { const p = /filter\?page=(\d+)/.exec(cam); if (m === 'POST' && p) { const n = Number(p[1]); return { payload: Array.from({ length: Math.max(0, Math.min(25, 1340 - (n - 1) * 25)) }, (_, i) => conv((n - 1) * 25 + i + 1, 'Pessoa ' + ((n - 1) * 25 + i + 1), 1, 'Novo lead')), meta: { all_count: 1340 } }; } return {}; } });
  paraOrganizar(c); await c.passar(); botao(c.doc, 'dd-org-cp').click(); await esperar(300);
  assert.equal(c.T.chamadas.filter((x) => x.m === 'POST').length, 40, 'parou nas 40 páginas'); assert.equal(c.T.copiado.length, 1);
  assert.match(c.T.copiado[0]!, /^\*Conversas abertas\*\n1000 conversas\n⚠ Lista incompleta: só 1000 de 1340 conversas foram lidas\./);
  const aviso = c.doc.querySelector('#dd-org-toast')!.textContent; assert.match(aviso, /INCOMPLETA: só 1000 de 1340/); assert.doesNotMatch(aviso, /^Copiado: /);
  assert.ok(c.T.timers.some((t) => t.ms === 8000), 'o aviso de lista incompleta fica mais tempo na tela');
  // abaixo do teto: o aviso de sempre
  const d = cena({ api: async () => ({ payload: [conv(1, 'Ana Teste', 1, 'Novo lead')], meta: { all_count: 1 } }) }); paraOrganizar(d); await d.passar(); botao(d.doc, 'dd-org-cp').click(); await esperar(12);
  assert.equal(d.doc.querySelector('#dd-org-toast')!.textContent, 'Copiado: 1 conversa. É só colar no grupo.'); assert.doesNotMatch(d.T.copiado[0]!, /incompleta/);
});

test('GUIA — a Origem NÃO é obrigatória em «Novo lead» (o chatwoot-origem preenche sozinho): vira opcional e a pílula fica «pronto»', async () => {
  const L = pura<LGU>(LOGICA_GUIA_JS);
  assert.deepEqual(plain(L.GUIA['Novo lead']!.campos), [['origem', true]]);
  const d = L.dadosGuia('Novo lead', null, () => '', () => true); assert.equal(d.total, 0, 'nada obrigatório'); assert.equal(d.falta, 0); assert.equal(L.pilula(d.falta), 'pronto');
  const c = cena({ chat: chatBase({ etapa: 'Novo lead' }) }); (c.T.chat as { meta: { sender: { custom_attributes: Record<string, unknown> } } }).meta.sender.custom_attributes = {}; paraOGuia(c); await c.passar(); await esperar(); await c.passar();
  assert.equal(c.doc.querySelector('#dd-gu .pill b')!.textContent, '✓', 'sem número laranja: nada falta'); assert.match(pilula(c.doc).textContent, /Novo lead · pronto/);
  pilula(c.doc).click(); await c.passar(); assert.equal(campoDoGuia(c.doc, 'origem')!.querySelector('label em')!.textContent, 'opcional');
});

test('GUIA — «Veio» (Compareceu) avisa que também libera as mensagens de pós-consulta ao paciente; as outras etapas não ganham esse aviso', async () => {
  const L = pura<LGU>(LOGICA_GUIA_JS);
  assert.match(L.autoDaEtapa('Compareceu', () => true), /^Ao mudar, a situação da consulta vira «Atendido» sozinha\. Atenção: isso também libera as mensagens de pós-consulta ao paciente\.$/);
  assert.doesNotMatch(L.autoDaEtapa('Confirmado', () => true), /pós-consulta/); assert.doesNotMatch(L.autoDaEtapa('Agendado', () => true), /pós-consulta/);
  assert.equal(L.autoDaEtapa('Compareceu', () => false), '', 'sem a opção «Atendido» no CRM não há o que avisar');
  const c = cena({ chat: chatBase({ etapa: 'Confirmado', attrs: { data_consulta: '2026-12-15', hora_consulta: '14:30' } }) }); paraOGuia(c); await c.passar(); await esperar(); await c.passar();
  pilula(c.doc).click(); await c.passar(); c.doc.querySelector('#dd-gu .ir2')!.click(); await c.passar();
  assert.equal(c.doc.querySelector('#dd-gu .et')!.textContent, 'Compareceu'); assert.match(c.doc.querySelector('#dd-gu .auto')!.textContent, /libera as mensagens de pós-consulta ao paciente/, 'o cartão do «Próximo: Veio» diz a consequência ANTES do botão «Mudar»');
});

test('GUIA — texto só com espaço NÃO é preenchido (nem na trava, nem na gravação); 0 e «Não» continuam valendo; o Desfazer fala em 8 s como a barra do modo', async () => {
  const L = pura<LGU & { cheio(v: unknown): boolean; semValor(v: unknown): boolean }>(LOGICA_GUIA_JS);
  assert.deepEqual(['', '   ', '\t \n', null, undefined, false].map((v) => L.cheio(v)), [false, false, false, false, false, false]); assert.deepEqual(['x', ' x ', 0, true, '0'].map((v) => L.cheio(v)), [true, true, true, true, true]);
  assert.deepEqual(['', '  ', null, undefined].map((v) => L.semValor(v)), [true, true, true, true]); assert.deepEqual(['x', 0, false].map((v) => L.semValor(v)), [false, false, false]);
  assert.deepEqual(L.faltaPara('Fechou', (k) => (k === 'programa' ? '   ' : 1), () => true), ['programa'], 'a trava não aceita o espaço');
  const c = cena({ chat: chatBase({ etapa: 'Confirmado', attrs: { data_consulta: '2026-12-15', hora_consulta: '14:30', valor_fechado: 100 } }) }); await abrirTrava(c, 'Fechou');
  assert.equal(c.doc.querySelector('#dd-gu .ir')!.disabled, true); const p = entrada(c.doc, 'programa'); p.focus(); p.value = '   '; p.dispara('input'); assert.equal(c.doc.querySelector('#dd-gu .ir')!.disabled, true, 'só espaço: continua travado');
  p.value = '  Coluna  '; p.dispara('input'); assert.equal(c.doc.querySelector('#dd-gu .ir')!.disabled, false); c.doc.querySelector('#dd-gu .ir')!.click(); await esperar();
  assert.equal(c.T.gravou[0]!.mud.programa, 'Coluna', 'grava sem os espaços das pontas');
  const d = cena({ chat: chatBase({ etapa: 'Agendado' }) }); paraOGuia(d); await d.passar(); await esperar(); await d.passar(); pilula(d.doc).click(); await d.passar();
  const q = entrada(d.doc, 'quem_agendou'); q.value = '    '; q.dispara('change'); await esperar(); assert.equal(d.T.gravou.length, 0, 'só espaço não vira gravação');
  assert.ok(!/por 5 s/.test(logicaGuiaJs()) && /por 8 s/.test(logicaGuiaJs()), 'o comentário do Desfazer diz 8 s');
});

test('GUIA — o botão «Mudar» NÃO fica preso em «Mudando…» se já havia gravação no ar ou se a gravação da etapa quebra', async () => {
  const mk = async () => { const c = cena({ chat: chatBase({ etapa: 'Agendado', attrs: { data_consulta: '2026-12-15' } }) }); await abrirTrava(c, 'Confirmado'); const h = entrada(c.doc, 'hora_consulta'); h.focus(); h.value = '14:30'; h.dispara('input'); return c; };
  const c = await mk(); const ir = c.doc.querySelector('#dd-gu .ir')!; assert.equal(ir.disabled, false);
  c.rodar('salvando = true'); ir.click(); await esperar(); // outra gravação entrou no ar depois de o botão ser desenhado
  assert.equal(c.T.gravou.length, 0, 'nada gravou por cima da que está no ar'); assert.equal(c.doc.querySelector('#dd-gu .ir')!.textContent, 'Mudar para Confirmado', 'o texto não trocou para «Mudando…»'); assert.equal(c.doc.querySelector('#dd-gu .ir')!.disabled, true, 'e o botão espera a gravação');
  c.rodar('salvando = false'); await c.passar(); await c.passar(); assert.equal(c.doc.querySelector('#dd-gu .ir')!.disabled, false, 'acabou a gravação: o botão volta a ligar'); assert.equal(c.doc.querySelector('#dd-gu .ir')!.textContent, 'Mudar para Confirmado');
  // a gravação da etapa que REJEITA (e não só devolve falso): o cartão volta com o aviso e o botão
  const d = await mk(); d.rodar('gravarAtributos = function(){ return Promise.reject(new Error("x")); }'); d.doc.querySelector('#dd-gu .ir')!.click(); await esperar(8);
  assert.match(d.doc.querySelector('#dd-gu .msg')!.textContent, /Não deu para mudar a etapa agora/); assert.equal(d.doc.querySelector('#dd-gu .ir')!.textContent, 'Mudar para Confirmado', 'o botão voltou ao normal');
});

test('STATUS — trocar o status da lista com o Período ligado: o Chatwoot limpa e busca de novo; o Período volta com o status NOVO (nunca fica com o antigo)', async () => {
  const a = montarOrg([]); await a.c.passar(); await escolher(a.c, 1);
  const st = (n: number) => ((buscas(a.c)[n]!.p as { queryData: { payload: Array<{ attribute_key: string; values: unknown[] }> } }).queryData.payload.filter((x) => x.attribute_key === 'status').map((x) => x.values));
  assert.deepEqual(st(0), [['open']]);
  a.c.rodar('orgAplicando = 0'); (a.rota as Record<string, unknown>).status = 'resolved'; a.define([]); a.c.T.despachos.length = 0; // a pessoa escolheu «Resolvidas»: o nativo zerou o filtro
  for (let i = 0; i < 4; i++) { await a.c.passar(); await a.c.timers(); }
  assert.equal(buscas(a.c).length, 1, 'uma busca nova'); assert.deepEqual(st(0), [['resolved']], 'com o status novo');
});


// ══════════ TRAVA EM TODAS AS ETAPAS (14/12/2026): a regra vem de chatwoot-etapa-exige.ts ══════════
const DEFS_EXTRAS = [
  { attribute_key: 'qualificacao', attribute_display_type: 'list', attribute_values: ['Quente', 'Morno', 'Frio'] }, { attribute_key: 'retomar_em', attribute_display_type: 'date' },
  { attribute_key: 'ligacoes', attribute_display_type: 'number' }, { attribute_key: 'motivo_nao_agendamento', attribute_display_type: 'list', attribute_values: ['Não interagiu', 'Sem interesse', 'Não perturbar', 'Currículo', 'Plano de saúde'] },
  { attribute_key: 'motivo_nao_fechamento', attribute_display_type: 'list', attribute_values: ['Plano de saúde', 'Outra patologia'] },
];
const cenaComExtras = (chat: Record<string, unknown>) => { const c = cena({ chat }); Object.assign(c.T.defs as Record<string, unknown>, mapa(DEFS_EXTRAS)); return c; };
const camposDoCartao = (d: Doc) => [...d.querySelectorAll('#dd-gu .fd')].map((f) => f.getAttribute('data-k'));

test('TRAVA TODAS — Esperando humano pede a qualificação; Resgate pede o dia de voltar a falar; o botão só liga com o dado', async () => {
  const a = cenaComExtras(chatBase({ etapa: 'Sofia qualifica' })); const { ev } = await abrirTrava(a, 'Esperando humano');
  assert.equal(ev.prevenido, true); assert.deepEqual(camposDoCartao(a.doc), ['qualificacao']);
  assert.equal(a.doc.querySelector('#dd-gu .msg')!.textContent, 'Para mudar para Esperando humano falta: Qualificação.');
  assert.equal(a.doc.querySelector('#dd-gu .ir')!.disabled, true);
  a.doc.querySelectorAll('#dd-gu .seg button')[0]!.click(); await esperar(); await a.passar();
  assert.equal(a.doc.querySelector('#dd-gu .ir')!.disabled, false, 'com a qualificação escolhida libera');
  a.doc.querySelector('#dd-gu .ir')!.click(); await esperar();
  assert.deepEqual(a.T.gravou.map((g) => g.mud), [{ qualificacao: 'Quente', etapa: 'Esperando humano' }], 'campo e etapa num POST só');
  const b = cenaComExtras(chatBase({ etapa: 'Frio' })); const r = await abrirTrava(b, 'Resgate');
  assert.equal(r.ev.prevenido, true); assert.deepEqual(camposDoCartao(b.doc), ['retomar_em'], 'as ligações NÃO são pedidas para entrar em Resgate');
  const c = cenaComExtras(chatBase({ etapa: 'Frio', attrs: { retomar_em: '2026-12-20' } })); const ok = await abrirTrava(c, 'Resgate');
  assert.equal(ok.ev.prevenido, false, 'com o dia gravado a trava deixa passar');
  const d = cenaComExtras(chatBase({ etapa: 'Agendado' })); const f = await abrirTrava(d, 'Pós-consulta');
  assert.equal(f.ev.prevenido, true); assert.deepEqual(camposDoCartao(d.doc), ['motivo_nao_fechamento', 'retomar_em']);
});

test('TRAVA TODAS — Perdido pede o motivo E 3 ligações; motivo de exceção dispensa as ligações; o cartão passa SEMPRE por aqui (mesmo com tudo gravado)', async () => {
  const a = cenaComExtras(chatBase({ etapa: 'Resgate' })); const { ev } = await abrirTrava(a, 'Perdido');
  assert.equal(ev.prevenido, true); assert.deepEqual(camposDoCartao(a.doc), ['motivo_nao_agendamento', 'ligacoes']);
  assert.match(a.doc.querySelector('#dd-gu .msg')!.textContent, /falta?m: Motivo, Ligações feitas\./);
  assert.equal(a.doc.querySelector('#dd-gu .ir')!.disabled, true);
  // motivo que não é exceção + 2 ligações: ainda falta
  digitar(entrada(a.doc, 'motivo_nao_agendamento') as El, 'Sem interesse'); digitar(entrada(a.doc, 'ligacoes'), '2'); await esperar(); await a.passar();
  assert.equal(a.doc.querySelector('#dd-gu .ir')!.disabled, true, '2 ligações não bastam');
  digitar(entrada(a.doc, 'ligacoes'), '3'); await esperar(); await a.passar();
  assert.equal(a.doc.querySelector('#dd-gu .ir')!.disabled, false, 'motivo + 3 ligações libera');
  a.doc.querySelector('#dd-gu .ir')!.click(); await esperar();
  assert.deepEqual(a.T.gravou.map((g) => g.mud), [{ motivo_nao_agendamento: 'Sem interesse', ligacoes: 3, etapa: 'Perdido' }]);
  // exceção: «Não perturbar» passa só com o motivo, sem ligações
  const b = cenaComExtras(chatBase({ etapa: 'Resgate' })); await abrirTrava(b, 'Perdido');
  digitar(entrada(b.doc, 'motivo_nao_agendamento') as El, 'Não perturbar'); await esperar(); await b.passar();
  assert.equal(b.doc.querySelector('#dd-gu .ir')!.disabled, false, 'a exceção dispensa as ligações');
  b.doc.querySelector('#dd-gu .ir')!.click(); await esperar();
  assert.deepEqual(b.T.gravou.map((g) => g.mud), [{ motivo_nao_agendamento: 'Não perturbar', etapa: 'Perdido' }]);
  // tudo já gravado: o cartão ainda abre (o submenu antigo de motivo não conferia as ligações), com o «Mudar» ligado
  const c = cenaComExtras(chatBase({ etapa: 'Resgate', attrs: { motivo_nao_agendamento: 'Sem interesse', ligacoes: 3 } })); const t = await abrirTrava(c, 'Perdido');
  assert.equal(t.ev.prevenido, true, 'Perdido sempre passa pelo cartão'); assert.equal(c.doc.querySelector('#dd-gu .ir')!.disabled, false);
  assert.equal(c.doc.querySelector('#dd-gu .msg'), null, 'com tudo gravado não há aviso (antes dizia «Para mudar para Perdido falta: .»)');
  assert.ok(!/falta/.test(c.doc.querySelector('#dd-gu')!.textContent), 'nenhum texto de falta no cartão');
  // conta sem o campo «ligacoes»: só o motivo
  const d = cena({ chat: chatBase({ etapa: 'Resgate' }) }); Object.assign(d.T.defs as Record<string, unknown>, mapa(DEFS_EXTRAS.filter((x) => x.attribute_key !== 'ligacoes'))); await abrirTrava(d, 'Perdido');
  assert.deepEqual(camposDoCartao(d.doc), ['motivo_nao_agendamento'], 'campo que a conta não tem não é pedido');
});

test('GUIA — a bolinha da etapa atual conta o que a etapa exige: Perdido com motivo de exceção está «pronto» sem ligações; sem exceção falta 1; Sofia qualifica não pede nada', async () => {
  const a = cenaComExtras(chatBase({ etapa: 'Perdido', attrs: { motivo_nao_agendamento: 'Currículo' } })); paraOGuia(a); await a.passar(); await esperar(); await a.passar();
  assert.equal(a.doc.querySelector('#dd-gu .pill b')!.textContent, '✓');
  const b = cenaComExtras(chatBase({ etapa: 'Perdido', attrs: { motivo_nao_agendamento: 'Sem interesse', ligacoes: 1 } })); paraOGuia(b); await b.passar(); await esperar(); await b.passar();
  assert.equal(b.doc.querySelector('#dd-gu .pill b')!.textContent, '1'); assert.match(pilula(b.doc).textContent, /Perdido · falta 1/);
  const c = cenaComExtras(chatBase({ etapa: 'Sofia qualifica' })); paraOGuia(c); await c.passar(); await esperar(); await c.passar();
  assert.equal(c.doc.querySelector('#dd-gu .pill b')!.textContent, '✓', 'Sofia qualifica não exige nada');
  const d = cenaComExtras(chatBase({ etapa: 'Esperando humano' })); paraOGuia(d); await d.passar(); await esperar(); await d.passar();
  assert.equal(d.doc.querySelector('#dd-gu .pill b')!.textContent, '1', 'Esperando humano sem qualificação: falta 1');
});

const EM_TRATAMENTO = { funil: 'Tratamento', etapa_tratamento: 'Em tratamento' };

test('TRAVA + TRATAMENTO: conversa do Tratamento indo para etapa comercial com campo faltando — o cartão avisa que volta ao Comercial e o «Mudar» grava a saída junto, num POST só', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Fechou', attrs: EM_TRATAMENTO }) });
  const { ev } = await abrirTrava(c, 'Agendado');
  assert.equal(ev.prevenido, true, 'a trava segurou o clique do menu'); assert.equal(c.T.gravou.length, 0);
  assert.match(c.doc.querySelector('#dd-gu')!.textContent, /Esta conversa está no funil Tratamento: ao mudar, ela volta para o Comercial\. Para mudar para Agendado faltam:/);
  digitar(entrada(c.doc, 'data_consulta'), '2026-12-15'); digitar(entrada(c.doc, 'hora_consulta'), '10:00'); digitar(entrada(c.doc, 'quem_agendou'), 'Atendente Teste'); await esperar(); await c.passar();
  await esperar(); await c.passar();
  const cats = c.doc.querySelectorAll('#dd-gu .fd[data-k="categoria_consulta"] .seg button'); if (cats.length) cats[0]!.click(); else digitar(entrada(c.doc, 'categoria_consulta'), 'Avaliação'); await esperar(); await c.passar();
  c.doc.querySelector('#dd-gu .ir')!.click(); await esperar();
  assert.equal(c.T.gravou.length, 1, 'UMA gravação só');
  const mud = c.T.gravou[0]!.mud; assert.equal(mud.etapa, 'Agendado'); assert.equal(mud.funil, 'Comercial', 'a saída do Tratamento vai junto'); assert.ok('etapa_tratamento' in mud, 'e a etapa do tratamento sai (o Desfazer do modo devolve TODAS as chaves de «mud»)');
});

test('TRAVA + TRATAMENTO: Tratamento → Perdido passa pelo cartão e grava a saída junto; conversa que NÃO é do Tratamento não leva a saída; Cancelar solta o aviso', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Fechou', attrs: EM_TRATAMENTO }) });
  const { ev } = await abrirTrava(c, 'Perdido');
  assert.equal(ev.prevenido, true); assert.match(c.doc.querySelector('#dd-gu')!.textContent, /volta para o Comercial/);
  c.doc.querySelector('#dd-gu .ir')!.click(); await esperar();
  assert.equal(c.T.gravou.length, 1); assert.equal(c.T.gravou[0]!.mud.etapa, 'Perdido'); assert.equal(c.T.gravou[0]!.mud.funil, 'Comercial');
  const d = cena({ chat: chatBase({ etapa: 'Agendado' }) }); await abrirTrava(d, 'Perdido');
  d.doc.querySelector('#dd-gu .ir')!.click(); await esperar();
  assert.equal(d.T.gravou.length, 1); assert.equal(d.T.gravou[0]!.mud.etapa, 'Perdido'); assert.equal('funil' in d.T.gravou[0]!.mud, false, 'quem não é do Tratamento não leva a saída');
  const e = cena({ chat: chatBase({ etapa: 'Fechou', attrs: EM_TRATAMENTO }) }); await abrirTrava(e, 'Perdido'); e.doc.querySelector('#dd-gu .cancel')!.click(); await e.passar();
  assert.doesNotMatch(e.doc.querySelector('#dd-gu')!.textContent, /volta para o Comercial/, 'Cancelar solta o aviso');
});

test('TRATAMENTO no guia: conversa do Tratamento mostra a etapa DO TRATAMENTO (a mesma do cabeçalho), sem «Próximo» (que gravaria etapa comercial); conversa comum segue com o «Próximo» e sem aviso nem saída', async () => {
  const attrs = { ...EM_TRATAMENTO, data_consulta: '2026-12-15', hora_consulta: '10:00' };
  const c = cena({ chat: chatBase({ etapa: 'Agendado', attrs }) }); paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar();
  assert.match(c.doc.querySelector('#dd-gu .et')!.textContent, /^Em tratamento$/, 'o guia diz a etapa do tratamento, não a comercial que ficou gravada');
  assert.equal(c.doc.querySelector('#dd-gu .ir2'), null, 'sem «Próximo: …» (ele gravaria a etapa comercial)'); assert.equal(c.T.gravou.length, 0);
  const d = cena({ chat: chatBase({ etapa: 'Agendado', attrs: { data_consulta: '2026-12-15', hora_consulta: '10:00' } }) }); paraOGuia(d); await d.passar(); pilula(d.doc).click(); await d.passar();
  d.doc.querySelector('#dd-gu .ir2')!.click(); await d.passar();
  assert.doesNotMatch(d.doc.querySelector('#dd-gu')!.textContent, /volta para o Comercial/); d.doc.querySelector('#dd-gu .ir')!.click(); await esperar();
  assert.equal('funil' in d.T.gravou[0]!.mud, false);
});

test('GUIA × TRATAMENTO (conversa 2843, 18/12/2026): sem etapa comercial e com funil Tratamento o guia diz a etapa do tratamento («Em tratamento», nada para preencher, sem «Próximo»), não «Novo lead / Sofia qualifica»', async () => {
  const c = cena({ chat: chatBase({ etapa: '', attrs: { funil: 'Tratamento', etapa_tratamento: 'Em tratamento', situacao_consulta: 'Agendado', categoria_consulta: 'Sessão' } }) }); paraOGuia(c); await c.passar();
  assert.match(c.doc.querySelector('#dd-gu .pill .dica')!.textContent, /^Em tratamento · pronto$/);
  pilula(c.doc).click(); await c.passar();
  const gu = c.doc.querySelector('#dd-gu')!; assert.match(gu.querySelector('.et')!.textContent, /^Em tratamento$/);
  assert.doesNotMatch(gu.textContent, /Novo lead|Sofia qualifica/); assert.match(gu.querySelector('.bar span')!.textContent, /Nada para preencher/);
  assert.equal(gu.querySelector('.ir2'), null, 'sem «Próximo»'); assert.equal(c.T.gravou.length, 0, 'abrir o guia não grava nada');
  // etapa_tratamento vazia com funil Tratamento = «Entrada», como o cabeçalho
  const d = cena({ chat: chatBase({ etapa: '', attrs: { funil: 'Tratamento' } }) }); paraOGuia(d); await d.passar(); pilula(d.doc).click(); await d.passar();
  assert.match(d.doc.querySelector('#dd-gu .et')!.textContent, /^Entrada$/);
  // conversa comum (funil Comercial) e conversa sem etapa seguem como antes
  const e = cena({ chat: chatBase({ etapa: '', attrs: {} }) }); paraOGuia(e); await e.passar(); pilula(e.doc).click(); await e.passar();
  assert.match(e.doc.querySelector('#dd-gu .et')!.textContent, /^Novo lead$/);
});

test('GUIA lógica: as 4 etapas do TRATAMENTO têm guia próprio (não caem no «Novo lead»), sem campo e sem «Próximo» (o botão do guia grava a etapa comercial)', () => {
  const g = pura<{ guiaDa(e: string): { faz: string; campos: unknown[]; prox: unknown } }>(LOGICA_GUIA_JS);
  const novo = g.guiaDa('Novo lead').faz;
  for (const e of ['Entrada', 'Em tratamento', 'Alta', 'Tratamento cancelado']) { const x = g.guiaDa(e); assert.notEqual(x.faz, novo, e); assert.deepEqual(x.campos, [], e); assert.equal(x.prox, null, e); }
  assert.equal(g.guiaDa('etapa que não existe').faz, novo, 'o que o guia não conhece continua caindo em «Novo lead»');
});

// ── O GUIA ABERTO NUNCA COBRE MENSAGEM NEM A CAIXA DE RESPOSTA (21/12/2026) ──
test('GUIA encaixe lógica: área larga = cartão ao LADO; área estreita (ficha aberta, tablet, celular) = cartão na DOCA, em cima da caixa de resposta; a folga (lado) ou o encolhimento da lista (doca) e a altura máxima saem da medida', () => {
  const L = pura<{ modoDoGuia(l: number): string; reservaDoGuia(m: string, areaDir: number, cartaoEsq: number, cartaoAlt: number): number; alturaMaxDoGuia(m: string, areaTopo: number, areaAlt: number, baseTopo: number, cartaoTopo: number, areaLarg?: number): number; GUIA: Record<string, { fim?: string; prox: unknown }> }>(LOGICA_GUIA_JS);
  assert.equal(L.modoDoGuia(943), 'lado'); assert.equal(L.modoDoGuia(820), 'lado'); assert.equal(L.modoDoGuia(819), 'doca'); assert.equal(L.modoDoGuia(583), 'doca', 'com a ficha aberta (583 px) o cartão não aperta as mensagens: vai para a doca'); assert.equal(L.modoDoGuia(390), 'doca');
  // lado: a folga vai da borda esquerda do cartão até a direita da área, mais 12 px de vão (as mensagens nunca passam por baixo dele)
  assert.equal(L.reservaDoGuia('lado', 1440, 1121, 600), 331); assert.equal(L.reservaDoGuia('doca', 1440, 1121, 418), 430, 'doca: a folga é a altura do cartão + 12 px'); assert.equal(L.reservaDoGuia('lado', 1000, 1100, 0), 0, 'nunca negativa');
  // lado: o cartão termina 8 px acima da caixa de resposta e rola por dentro; doca: no máximo metade da área e sempre sobram 120 px de mensagens
  assert.equal(L.alturaMaxDoGuia('lado', 64, 836, 809, 296), 505); assert.equal(L.alturaMaxDoGuia('doca', 64, 836, 809, 0), 334); assert.equal(L.alturaMaxDoGuia('doca', 117, 727, 745, 0), 291); assert.equal(L.alturaMaxDoGuia('doca', 64, 836, 300, 0), 160, 'nunca menor que 160 px');
  // celular (área de até 480 px; o Poco C85 tem 360): 32% da área, não 40% (10 de 10, 21/12: em 360 px o cartão tomava um terço da tela); tablet e ficha aberta (área larga) seguem em 40%
  assert.equal(L.alturaMaxDoGuia('doca', 64, 836, 809, 0, 360), 268, '32% de 836'); assert.equal(L.alturaMaxDoGuia('doca', 64, 836, 809, 0, 480), 268); assert.equal(L.alturaMaxDoGuia('doca', 64, 836, 809, 0, 583), 334, 'área de 583 px: 40% como antes'); assert.equal(L.alturaMaxDoGuia('lado', 64, 836, 809, 296, 360), 505, 'o lado não muda com a largura');
  // a última linha do cartão diz o que fazer em cada etapa SEM próximo passo (antes: «Última etapa: não há próximo passo», que contradizia o «Alta» do menu)
  for (const e of ['Fechou', 'Perdido', 'Entrada', 'Em tratamento', 'Alta', 'Tratamento cancelado']) { assert.equal(L.GUIA[e]!.prox, null, e); assert.ok(L.GUIA[e]!.fim && !/Última etapa/i.test(L.GUIA[e]!.fim!), 'frase própria em ' + e); }
  assert.match(L.GUIA['Em tratamento']!.fim!, /Alta/, 'Em tratamento aponta para «Alta», que existe no menu');
  assert.ok(GLUE_GUIA_JS.includes("d.G.fim || 'Não há próximo passo nesta etapa.'"));
  assert.ok(!GLUE_GUIA_JS.includes('Última etapa: não há próximo passo'));
});

function paraOEncaixe(c: ReturnType<typeof cena>, area: { l: number; t: number; w: number; h: number }, resp: { t: number; h: number } | null) {
  const { doc } = c;
  const a = no(doc, 'div', 'h-full min-h-0'); a.rectP = rect(area.l, area.t, area.w, area.h);
  const wrap = no(doc, 'div', 'conversation-details-wrap', {}, [a]); doc.body.appendChild(wrap);
  if (resp) { const r = no(doc, 'div', 'reply-box'); r.rectP = rect(area.l, resp.t, area.w, resp.h); doc.body.appendChild(r); }
  return { a, wrap };
}

test('GUIA encaixe DOM: aberto numa área larga fica AO LADO e as mensagens reservam a folga; a ficha aberta (área estreita) manda para a DOCA acima da caixa de resposta; fechar devolve tudo', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }), largura: 1440, altura: 900 }); paraOGuia(c); c.doc.documentElement.rectP = rect(0, 0, 1440, 900);
  const { a } = paraOEncaixe(c, { l: 497, t: 64, w: 943, h: 836 }, { t: 809, h: 91 });
  await c.passar(); assert.equal(c.doc.documentElement.hasAttribute('data-dd-gu'), false, 'fechado: nenhuma folga reservada');
  pilula(c.doc).click(); await c.passar();
  const card = () => c.doc.querySelector('#dd-gu .card')!; card().rectP = rect(1121, 296, 312, 500); await c.passar();
  assert.equal(c.doc.documentElement.getAttribute('data-dd-gu'), 'lado'); assert.equal(c.doc.querySelector('#dd-gu')!.getAttribute('data-modo'), 'lado');
  assert.equal(c.doc.documentElement.style.getPropertyValue('--dd-gu-reserva'), '331px', 'área vai até 1440; o cartão começa em 1121: as mensagens ganham 319 + 12');
  assert.equal(card().style.maxHeight, '505px', 'o cartão termina 8 px acima da caixa de resposta (809) e rola por dentro');
  // ficha do paciente aberta: a área fica com 583 px
  a.rectP = rect(497, 64, 583, 836); const reply = c.doc.querySelector('.reply-box')!; reply.rectP = rect(497, 809, 583, 91); card().rectP = rect(505, 480, 567, 320); await c.passar();
  assert.equal(c.doc.documentElement.getAttribute('data-dd-gu'), 'doca'); assert.equal(c.doc.querySelector('#dd-gu')!.getAttribute('data-modo'), 'doca');
  assert.equal(card().style.left, '505px'); assert.equal(card().style.right, '368px', 'encostado nas duas bordas da área (janela 1440 − direita da área 1080 + 8)'); assert.equal(card().style.bottom, '99px', 'logo acima da caixa de resposta (900 − 809 + 8)');
  assert.equal(card().style.maxHeight, '334px'); assert.equal(c.doc.documentElement.style.getPropertyValue('--dd-gu-reserva'), '332px', 'a folga de baixo é a altura do cartão (320) + 12');
  // de volta à área larga o cartão solta as bordas da doca
  a.rectP = rect(497, 64, 943, 836); reply.rectP = rect(497, 809, 943, 91); card().rectP = rect(1121, 296, 312, 500); await c.passar();
  assert.equal(c.doc.documentElement.getAttribute('data-dd-gu'), 'lado'); assert.equal(card().style.left, ''); assert.equal(card().style.bottom, '');
  pilula(c.doc).click(); await c.passar();
  assert.equal(c.doc.documentElement.hasAttribute('data-dd-gu'), false, 'recolhido: as mensagens voltam ao tamanho inteiro'); assert.equal(c.doc.documentElement.style.getPropertyValue('--dd-gu-reserva'), '');
});

test('GUIA encaixe DOM: sem a área das mensagens, ou sem conversa, nada é reservado; a caixa de resposta escondida (Ampliar) usa o fim da área; o CSS da folga só vale com a marca', async () => {
  const c = cena({ chat: chatBase({ etapa: 'Agendado' }), largura: 1440, altura: 900 }); paraOGuia(c); await c.passar(); pilula(c.doc).click(); await c.passar();
  assert.equal(c.doc.documentElement.hasAttribute('data-dd-gu'), false, 'sem área medida: não inventa folga');
  const e = cena({ chat: chatBase({ etapa: 'Agendado' }), largura: 1440, altura: 900 }); paraOGuia(e); paraOEncaixe(e, { l: 497, t: 64, w: 943, h: 836 }, null); await e.passar(); pilula(e.doc).click(); await e.passar();
  e.doc.querySelector('#dd-gu .card')!.rectP = rect(1121, 296, 312, 500); await e.passar();
  assert.equal(e.doc.querySelector('#dd-gu .card')!.style.maxHeight, '596px', 'sem caixa de resposta: até 8 px acima do fim da área (900)');
  assert.match(CSS_GUIA, /\[data-dd-gu="lado"\] ul\.conversation-panel\{padding-right:var\(--dd-gu-reserva,16px\)!important\}/);
  assert.match(CSS_GUIA, /\[data-dd-gu="doca"\] ul\.conversation-panel\{margin-bottom:var\(--dd-gu-reserva,0px\)!important\}/, 'na doca a LISTA encolhe (margem embaixo): nada fica por trás do cartão, nem com a lista longe do fim');
  assert.match(CSS_GUIA, /\[data-modo="doca"\] \.card\{position:fixed;width:auto;margin:0\}/);
  assert.match(CSS_GUIA, /\.pill::after\{content:"Guia"/, 'o nome «Guia» fica escrito embaixo do círculo (também no celular)');
});
