/**
 * «Data sem fuso» no painel «Informação da conversa» (09/12/2026): o Chatwoot 4.19.1 lê `data_consulta = "2026-12-05"` como meia-noite UTC e mostra «04/12» no Brasil;
 * o bloco do `menu.js` troca SÓ o texto mostrado (e o valor da caixinha ao editar) pelo dia certo, só quando o valor é «AAAA-MM-DD» e o texto é exatamente o erro conhecido.
 * O fuso do processo é fixado em America/Sao_Paulo (o do erro); o teste de «navegador em UTC» troca o fuso e volta.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.TZ = 'America/Sao_Paulo';
process.env.DATABASE_URL ??= 'postgresql://t:t@localhost:5432/t';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';

const { dataSemFusoJs, dataSemFusoLigada } = await import('./chatwoot-data-sem-fuso.js');
const { montarMenuJs } = await import('../controllers/funil.controller.js');

class No {
  nodeType = 3;
  constructor(public nodeValue: string) {}
}
class P {
  nodeType = 1;
  attrs: Record<string, string> = {};
  filho: No | null;
  constructor(texto: string) { this.filho = new No(texto); }
  get firstChild() { return this.filho; }
  get textContent() { return this.filho?.nodeValue ?? ''; }
  set textContent(v: string) { this.filho = new No(v); }
  hasAttribute(k: string) { return k in this.attrs; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
}
class Caixa {
  attrs: Record<string, string> = {};
  eventos: string[] = [];
  constructor(public value: string) {}
  hasAttribute(k: string) { return k in this.attrs; }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  dispatchEvent(e: { type: string }) { this.eventos.push(e.type); return true; }
}
class Linha {
  constructor(public ps: P[], public caixa: Caixa | null = null, public titulosDentro = 1) {}
  querySelectorAll(sel: string) { return sel === 'p' ? this.ps : sel === 'h4' ? Array.from({ length: this.titulosDentro }, () => ({})) : []; }
  querySelector(sel: string) { return sel === 'input[type="date"]' ? this.caixa : null; }
}
// o título: `<span>Data da consulta <div>balão de ajuda…</div></span>` — o texto PRÓPRIO é o 1º filho; o balão é outro nó
class Titulo {
  childNodes: Array<No | { nodeType: number; nodeValue: string }>;
  constructor(rotulo: string, public linha: Linha | null) { this.childNodes = [new No(rotulo + ' '), { nodeType: 1, nodeValue: 'Régua: véspera, dia, preparo, falta, pós' }]; }
  closest(sel: string) { return sel === 'div.px-4' ? this.linha : null; }
}

interface Def { attribute_key: string; attribute_display_name: string; attribute_display_type: string }
const DEFS: Def[] = [
  { attribute_key: 'data_consulta', attribute_display_name: 'Data da consulta', attribute_display_type: 'date' },
  { attribute_key: 'retomar_em', attribute_display_name: 'Retomar em', attribute_display_type: 'date' },
  { attribute_key: 'hora_consulta', attribute_display_name: 'Hora da consulta', attribute_display_type: 'text' },
];

function montar(o: { attrs: Record<string, unknown>; titulos: Titulo[]; caminho?: string; defs?: Def[] | null; defsContato?: Def[]; semGetter?: boolean; escondido?: boolean; env?: NodeJS.ProcessEnv }) {
  const varreduras = { n: 0 };
  const timers: Array<() => void> = [];
  const win: Record<string, unknown> = {};
  win.top = win;
  const getters: Record<string, unknown> = { getSelectedChat: { id: 2855, custom_attributes: o.attrs } };
  if (!o.semGetter) getters['attributes/getAttributesByModel'] = (m: string) => (m === 'conversation_attribute' ? (o.defs === undefined ? DEFS : o.defs) : m === 'contact_attribute' ? (o.defsContato ?? []) : []);
  const doc = {
    documentElement: {},
    hidden: !!o.escondido,
    getElementById: (id: string) => (id === 'app' ? { __vue_app__: { config: { globalProperties: { $store: { getters } } } } } : null),
    querySelectorAll: (sel: string) => { if (sel === 'h4 span') varreduras.n++; return sel === 'h4 span' ? o.titulos : []; },
    // p[data-dd-dia-p]: algum texto já trocado por nós na tela
    querySelector: (sel: string) => (sel === 'p[data-dd-dia-p]' ? (o.titulos.flatMap((t) => t.linha?.ps ?? []).find((p) => p.hasAttribute('data-dd-dia-p')) ?? null) : null),
    addEventListener: () => {},
  };
  const loc = { pathname: o.caminho ?? '/app/accounts/1/conversations/2855' };
  const obs: Obs[] = [];
  class Obs { constructor(public f: () => void) { obs.push(this); } observe() {} }
  const js = dataSemFusoJs(o.env ?? ({} as NodeJS.ProcessEnv));
  assert.ok(js);
  new Function('window', 'document', 'location', 'setTimeout', 'MutationObserver', js)(win, doc, loc, (f: () => void) => { timers.push(f); return 1; }, Obs);
  const rodar = () => { const t = timers.splice(0); t.forEach((f) => f()); };
  // o Vue mexeu na tela: o MutationObserver dispara e agenda uma passada
  const mutar = () => { obs.forEach((x) => x.f()); rodar(); };
  return { rodar, mutar, getters, varreduras };
}

const ERRADO = () => new Date('2026-12-05').toLocaleDateString(); // o que o Chatwoot mostra hoje (new Date(valor).toLocaleDateString())
const CERTO = () => new Date(2026, 11, 5).toLocaleDateString();

test('pré-condição: neste fuso o Chatwoot mostra o dia ANTERIOR (o defeito de 09/12, conversa 2855)', () => {
  assert.notEqual(ERRADO(), CERTO());
  assert.match(ERRADO(), /4/);
  assert.equal(new Date('2026-12-05').toISOString().slice(0, 10), '2026-12-05'); // o valor gravado é o certo; só a leitura do Chatwoot é que desloca
});

test('data só-data: o texto mostrado vira o dia certo; o valor gravado não muda (nada é escrito)', () => {
  const p = new P(ERRADO());
  const attrs = { data_consulta: '2026-12-05', hora_consulta: '10:00' };
  const t = montar({ attrs, titulos: [new Titulo('Data da consulta', new Linha([p]))] });
  t.rodar();
  assert.equal(p.textContent, CERTO());
  assert.deepEqual(attrs, { data_consulta: '2026-12-05', hora_consulta: '10:00' }, 'só exibição: o estado do Chatwoot fica intacto');
  t.mutar();
  assert.equal(p.textContent, CERTO(), 'idempotente');
});

test('o Vue reescreve o texto errado de novo (mudou de conversa/valor): a próxima passada corrige outra vez', () => {
  const p = new P(ERRADO());
  const t = montar({ attrs: { data_consulta: '2026-12-05' }, titulos: [new Titulo('Data da consulta', new Linha([p]))] });
  t.rodar();
  p.textContent = ERRADO(); // o Vue pôs o texto errado (setElementText)
  t.mutar();
  assert.equal(p.textContent, CERTO());
});

test('o Vue NÃO reescreve (o texto que ele calcula é igual ao anterior): ao trocar para uma conversa cujo valor o Chatwoot já mostra certo, o texto nosso é desfeito', () => {
  const p = new P(ERRADO()); // conversa A: '2026-12-05' → Vue desenhou o texto errado
  const attrs: Record<string, unknown> = { data_consulta: '2026-12-05' };
  const t = montar({ attrs, titulos: [new Titulo('Data da consulta', new Linha([p]))] });
  t.rodar();
  assert.equal(p.textContent, CERTO());
  // conversa B: instante de 04/12 (gravado pelo próprio Chatwoot); o Vue vê o MESMO texto de antes e não toca no DOM, que continua com o nosso «05/12»
  const instante = '2026-12-04T03:00:00.000Z';
  const natural = new Date(instante).toLocaleDateString();
  assert.equal(natural, ERRADO(), 'pré-condição: o Chatwoot mostraria o mesmo texto que mostrou para A');
  (t.getters.getSelectedChat as { custom_attributes: Record<string, unknown> }).custom_attributes = { data_consulta: instante };
  t.mutar();
  assert.equal(p.textContent, natural, 'volta ao que o Chatwoot mostraria para 04/12');
  // e voltando a uma conversa só-data, corrige de novo
  (t.getters.getSelectedChat as { custom_attributes: Record<string, unknown> }).custom_attributes = { data_consulta: '2026-12-05' };
  t.mutar();
  assert.equal(p.textContent, CERTO());
});

test('edição: o Vue reaproveita a MESMA caixinha ao trocar de conversa com a edição aberta: o novo dia errado também é corrigido', () => {
  const caixa = new Caixa('2026-12-04');
  const t = montar({ attrs: { data_consulta: '2026-12-05' }, titulos: [new Titulo('Data da consulta', new Linha([new P(CERTO())], caixa))] });
  t.rodar();
  assert.equal(caixa.value, '2026-12-05');
  (t.getters.getSelectedChat as { custom_attributes: Record<string, unknown> }).custom_attributes = { data_consulta: '2026-12-10' };
  caixa.value = '2026-12-09'; // o Vue pôs o valor torto da conversa nova
  t.mutar();
  assert.equal(caixa.value, '2026-12-10');
  assert.deepEqual(caixa.eventos, ['input', 'input']);
});

test('dois atributos de data da conversa com o MESMO rótulo: ambíguo, não se mexe em nenhum', () => {
  const p = new P(ERRADO());
  const defs: Def[] = [
    { attribute_key: 'a', attribute_display_name: 'Data', attribute_display_type: 'date' },
    { attribute_key: 'b', attribute_display_name: 'Data', attribute_display_type: 'date' },
  ];
  const t = montar({ attrs: { a: '2026-12-05', b: '2026-12-20' }, defs, titulos: [new Titulo('Data', new Linha([p]))] });
  t.rodar();
  assert.equal(p.textContent, ERRADO());
});

test('rótulo que também é atributo de DATA do contato é ambíguo: não se mexe', () => {
  const p = new P(ERRADO());
  const t = montar({
    attrs: { data_consulta: '2026-12-05' },
    defsContato: [{ attribute_key: 'x', attribute_display_name: 'Data da consulta', attribute_display_type: 'date' }],
    titulos: [new Titulo('Data da consulta', new Linha([p]))],
  });
  t.rodar();
  assert.equal(p.textContent, ERRADO());
});

test('rótulo igual ao de atributo do contato de TEXTO/LISTA: a linha do contato (texto «19/12/2026») não vira 20/12', () => {
  // conversa: retomar_em = 2026-12-20 (o Chatwoot mostraria «19/12/2026»); contato: atributo de texto «Retomar em» = «19/12/2026», o mesmo texto na tela
  const textoDoContato = new Date('2026-12-20').toLocaleDateString();
  assert.notEqual(textoDoContato, new Date(2026, 11, 20).toLocaleDateString());
  for (const tipo of ['text', 'list', 'date']) {
    const p = new P(textoDoContato);
    const t = montar({
      attrs: { retomar_em: '2026-12-20' },
      defsContato: [{ attribute_key: 'retomar_contato', attribute_display_name: 'Retomar em', attribute_display_type: tipo }],
      titulos: [new Titulo('Retomar em', new Linha([p]))],
    });
    t.rodar();
    assert.equal(p.textContent, textoDoContato, `atributo de contato do tipo ${tipo}`);
  }
});

test('o contêiner da «linha» tem mais de um título (o HTML do Chatwoot mudou): não se mexe em nada', () => {
  const p = new P(ERRADO());
  const caixa = new Caixa('2026-12-04');
  const t = montar({ attrs: { data_consulta: '2026-12-05' }, titulos: [new Titulo('Data da consulta', new Linha([p], caixa, 2))] });
  t.rodar();
  assert.equal(p.textContent, ERRADO());
  assert.equal(caixa.value, '2026-12-04');
  assert.deepEqual(caixa.eventos, []);
});

test('conversa sem nenhum valor de data e nada nosso na tela: nem varre o documento; com valor, varre', () => {
  const sem = montar({ attrs: { etapa: 'Agendado', data_consulta: '' }, titulos: [] });
  sem.mutar();
  assert.equal(sem.varreduras.n, 0);
  const com = montar({ attrs: { data_consulta: '2026-12-05' }, titulos: [] });
  com.mutar();
  assert.equal(com.varreduras.n, 1);
});

test('outros atributos de data (retomar_em) também; atributo que NÃO é data com o mesmo formato fica intacto', () => {
  const p1 = new P(new Date('2026-12-20').toLocaleDateString());
  const p2 = new P('2026-12-05');
  const t = montar({
    attrs: { retomar_em: '2026-12-20', hora_consulta: '2026-12-05' },
    titulos: [new Titulo('Retomar em', new Linha([p1])), new Titulo('Hora da consulta', new Linha([p2]))],
  });
  t.rodar();
  assert.equal(p1.textContent, new Date(2026, 11, 20).toLocaleDateString());
  assert.equal(p2.textContent, '2026-12-05');
});

test('NÃO toca: instante com hora (gravado pelo próprio Chatwoot, já aparece certo), texto que não é o erro conhecido, valor vazio, data impossível', () => {
  const casos: Array<[unknown, string]> = [
    ['2026-12-05T03:00:00.000Z', new Date('2026-12-05T03:00:00.000Z').toLocaleDateString()],
    ['2026-12-05', '---'],
    ['2026-12-05', 'sábado'],
    ['', '---'],
    [undefined, '---'],
    ['2026-02-31', new Date('2026-02-31').toLocaleDateString()],
    [20261205, ERRADO()],
  ];
  for (const [valor, texto] of casos) {
    const p = new P(texto);
    const t = montar({ attrs: { data_consulta: valor }, titulos: [new Titulo('Data da consulta', new Linha([p]))] });
    t.rodar();
    assert.equal(p.textContent, texto, `valor ${String(valor)} / texto ${texto}`);
  }
});

test('navegador num fuso em que o Chatwoot já acerta (UTC): nada é trocado', () => {
  process.env.TZ = 'UTC';
  try {
    assert.equal(ERRADO(), CERTO());
    const p = new P(ERRADO());
    const caixa = new Caixa('2026-12-05');
    const t = montar({ attrs: { data_consulta: '2026-12-05' }, titulos: [new Titulo('Data da consulta', new Linha([p], caixa))] });
    t.rodar();
    assert.equal(p.textContent, CERTO());
    assert.deepEqual(caixa.eventos, []);
    assert.equal(caixa.value, '2026-12-05');
  } finally { process.env.TZ = 'America/Sao_Paulo'; }
  assert.notEqual(ERRADO(), CERTO());
});

test('edição: a caixinha que abre com o dia anterior recebe o dia certo (e avisa o Vue com «input»); só uma vez', () => {
  const caixa = new Caixa('2026-12-04'); // format(new Date('2026-12-05'), 'yyyy-MM-dd') no Brasil
  const t = montar({ attrs: { data_consulta: '2026-12-05' }, titulos: [new Titulo('Data da consulta', new Linha([new P(CERTO())], caixa))] });
  t.rodar();
  assert.equal(caixa.value, '2026-12-05');
  assert.deepEqual(caixa.eventos, ['input']);
  caixa.value = '2026-12-10'; // a pessoa escolheu outro dia
  t.mutar();
  assert.equal(caixa.value, '2026-12-10', 'não pisa na escolha da pessoa');
  assert.deepEqual(caixa.eventos, ['input']);
});

test('edição: caixinha que já tem outro valor (a pessoa escolheu antes da passada) ou vazia não é mexida', () => {
  for (const v of ['2026-12-09', '']) {
    const caixa = new Caixa(v);
    const t = montar({ attrs: { data_consulta: '2026-12-05' }, titulos: [new Titulo('Data da consulta', new Linha([new P(CERTO())], caixa))] });
    t.rodar();
    assert.equal(caixa.value, v);
    assert.deepEqual(caixa.eventos, []);
  }
});

test('falha «aberta»: fora do CRM, aba escondida, sem definições, sem getter, sem atributo de data → nada acontece e nada estoura', () => {
  const mk = () => new P(ERRADO());
  const cenarios: Array<Parameters<typeof montar>[0]> = [
    { attrs: { data_consulta: '2026-12-05' }, titulos: [], caminho: '/outra/tela' },
    { attrs: { data_consulta: '2026-12-05' }, titulos: [], escondido: true },
    { attrs: { data_consulta: '2026-12-05' }, titulos: [], defs: null },
    { attrs: { data_consulta: '2026-12-05' }, titulos: [], semGetter: true },
    { attrs: { data_consulta: '2026-12-05' }, titulos: [], defs: [DEFS[2]!] },
  ];
  for (const c of cenarios) {
    const p = mk();
    const t = montar({ ...c, titulos: [new Titulo('Data da consulta', new Linha([p]))] });
    assert.doesNotThrow(() => t.rodar());
    assert.equal(p.textContent, ERRADO());
  }
  // título sem linha (o Chatwoot mudou o HTML): não estoura
  const t = montar({ attrs: { data_consulta: '2026-12-05' }, titulos: [new Titulo('Data da consulta', null)] });
  assert.doesNotThrow(() => t.rodar());
});

test('só lê: o bloco não faz requisição nenhuma nem grava atributo', () => {
  const js = dataSemFusoJs({} as NodeJS.ProcessEnv);
  for (const proibido of ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'cwApi', 'custom_attributes =', 'localStorage']) assert.ok(!js.includes(proibido), proibido);
});

test('chave: CHATWOOT_DATA_SEM_FUSO=0 tira o bloco; qualquer outra coisa (ou vazio) deixa ligado', () => {
  assert.equal(dataSemFusoJs({ CHATWOOT_DATA_SEM_FUSO: '0' } as NodeJS.ProcessEnv), '');
  assert.equal(dataSemFusoLigada({} as NodeJS.ProcessEnv), true);
  assert.equal(dataSemFusoLigada({ CHATWOOT_DATA_SEM_FUSO: '1' } as NodeJS.ProcessEnv), true);
  assert.equal(dataSemFusoLigada({ CHATWOOT_DATA_SEM_FUSO: ' 0 ' } as NodeJS.ProcessEnv), false);
});

test('menu.js: o bloco entra por padrão no próprio try/catch, o arquivo PARSEIA, e a chave tira só ele', () => {
  const antes = process.env.CHATWOOT_DATA_SEM_FUSO;
  try {
    delete process.env.CHATWOOT_DATA_SEM_FUSO;
    const com = montarMenuJs('https://agente.exemplo');
    assert.ok(com.includes('__dataSemFusoDD'));
    assert.doesNotThrow(() => new Function(com), 'o menu.js inteiro tem de parsear');
    process.env.CHATWOOT_DATA_SEM_FUSO = '0';
    const sem = montarMenuJs('https://agente.exemplo');
    assert.ok(!sem.includes('__dataSemFusoDD'));
    assert.doesNotThrow(() => new Function(sem));
  } finally {
    if (antes === undefined) delete process.env.CHATWOOT_DATA_SEM_FUSO; else process.env.CHATWOOT_DATA_SEM_FUSO = antes;
  }
});
