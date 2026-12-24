// O molde das 11 etapas do menu «Mudar a etapa»: os valores gravados são EXATAMENTE os do CRM, os grupos e os textos da tela, e o CSS dos ícones.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const { ETAPAS_GRUPOS, ETAPAS_TRATAMENTO_GRUPO, ETAPAS_VALORES, ICONES_ETAPA, CSS_MENU_ETAPAS, ROTULO_DA_ETAPA, ROTULO_DA_ETIQUETA_ETAPA, rotuloDaEtapa } = await import('./chatwoot-etapas-molde.js');
const { ETAPAS_DO_MOLDE, PAPEIS_COMERCIAIS } = await import('./chatwoot-etapas.js');

test('ETAPAS molde: as 11 opções gravam exatamente os valores do CRM, em 4 grupos, na ordem do funil', () => {
  // TRAVA com a fonte (chatwoot-etapas.ts): o molde da tela não é cópia nem terceira lista; é o MESMO conjunto do molde da rede, e cada valor vem de lá
  const daFonte = ETAPAS_DO_MOLDE.comercial.map((e) => e.nome);
  assert.equal(ETAPAS_VALORES.length, 11); assert.equal(new Set(ETAPAS_VALORES).size, 11, 'sem repetição');
  assert.deepEqual([...ETAPAS_VALORES].sort(), [...daFonte].sort(), 'o conjunto é exatamente o do molde da rede');
  assert.deepEqual(daFonte, PAPEIS_COMERCIAIS.slice(0, 11), 'e o molde da rede são as 11 primeiras posições dos papéis');
  assert.deepEqual(ETAPAS_GRUPOS.map((g) => [g.tit, g.itens.length]), [['Antes da consulta', 3], ['Consulta', 3], ['Depois da consulta', 3], ['Saída', 2]]);
});

test('ETAPAS molde: o que a pessoa lê é diferente do que se grava só onde combinado (Esperando atendimento, Agendou, Confirmou, Veio, Fechou o tratamento)', () => {
  const rot = Object.fromEntries(ETAPAS_GRUPOS.flatMap((g) => g.itens).map((x) => [x.grava, x.rot]));
  assert.equal(rot['Esperando humano'], 'Esperando atendimento');
  assert.equal(rot['Agendado'], 'Agendou'); assert.equal(rot['Confirmado'], 'Confirmou'); assert.equal(rot['Compareceu'], 'Veio'); assert.equal(rot['Fechou'], 'Fechou o tratamento');
  for (const v of ['Novo lead', 'Sofia qualifica', 'Pós-consulta', 'Resgate', 'Frio', 'Perdido']) assert.equal(rot[v], v);
});

test('ETAPAS rótulo é SÓ exibição: o valor gravado de «Esperando atendimento» e «Fechou o tratamento» segue «Esperando humano» e «Fechou» (régua, CAPI, Sofia, filtros e relatórios comparam esses textos)', () => {
  const grava = ETAPAS_GRUPOS.flatMap((g) => g.itens).map((x) => x.grava);
  assert.ok(grava.includes('Esperando humano') && grava.includes('Fechou'));
  assert.ok(!grava.includes('Esperando atendimento') && !grava.includes('Fechou o tratamento') && !grava.includes('Esperando a equipe'), 'nenhum rótulo novo virou valor');
  assert.deepEqual([...ETAPAS_VALORES], ['Novo lead', 'Sofia qualifica', 'Esperando humano', 'Agendado', 'Confirmado', 'Compareceu', 'Pós-consulta', 'Fechou', 'Resgate', 'Frio', 'Perdido']);
  // a tabela de exibição só tem chave que existe como valor (sem nome para etapa que não existe) e a função devolve o próprio valor quando não há nome à parte
  for (const k of Object.keys(ROTULO_DA_ETAPA)) assert.ok(PAPEIS_COMERCIAIS.includes(k as never), k);
  assert.equal(rotuloDaEtapa('Esperando humano'), 'Esperando atendimento'); assert.equal(rotuloDaEtapa('Fechou'), 'Fechou o tratamento');
  assert.equal(rotuloDaEtapa('Perdido'), 'Perdido'); assert.equal(rotuloDaEtapa('Etapa Própria da Clínica'), 'Etapa Própria da Clínica');
  // as etiquetas etapa-… do menu ☰ usam os MESMOS nomes (uma fonte só)
  assert.equal(ROTULO_DA_ETIQUETA_ETAPA['etapa-ganho-concluido'], 'Fechou o tratamento'); assert.equal(ROTULO_DA_ETIQUETA_ETAPA['etapa-compareceu'], 'Veio'); assert.equal(ROTULO_DA_ETIQUETA_ETAPA['etapa-agendado'], 'Agendou');
});

test('ETAPAS molde: cada etapa tem ícone Lucide (máscara data:), cor e fundo; o ✓ existe', () => {
  for (const x of ETAPAS_GRUPOS.flatMap((g) => g.itens)) {
    assert.ok(ICONES_ETAPA[x.ico]?.startsWith('url("data:image/svg+xml,'), 'ícone de ' + x.grava);
    assert.match(x.cor, /^#[0-9a-f]{6}$/i); assert.match(x.fundo, /^#[0-9a-f]{6}$/i);
    assert.ok(x.dica.length > 3 && x.ic.length > 0);
  }
  assert.ok(ICONES_ETAPA['check']);
});

test('ETAPAS CSS: escopo do modo, sem barra invertida, imagens só data:, sem movimento para quem pede menos; a atual leva ✓ e fundo claro; 32 px de ícone', () => {
  assert.ok(!CSS_MENU_ETAPAS.includes('\\'));
  assert.ok(!/url\((?!["']?data:)/.test(CSS_MENU_ETAPAS) && !/@import|https?:\/\/(?!www\.w3\.org)/.test(CSS_MENU_ETAPAS));
  const fora: string[] = [];
  for (const l of CSS_MENU_ETAPAS.split('\n')) {
    if (!l.includes('{') || l.startsWith('@')) continue;
    for (const s of l.slice(0, l.indexOf('{')).split(',')) if (!s.trim().startsWith('html[data-dd-wa]')) fora.push(s.trim());
  }
  assert.deepEqual(fora, []);
  // o 1º grupo vem logo depois do título (.tit), os dois são <div>: :first-of-type nunca casava e sobrava um traço no 1º grupo
  assert.ok(!CSS_MENU_ETAPAS.includes('first-of-type'));
  assert.ok(CSS_MENU_ETAPAS.includes('> .tit + .dd-etp-grupo{border-top:0;margin-top:0}'), 'sem traço no 1º grupo (o que vem colado ao título)');
  assert.ok(CSS_MENU_ETAPAS.includes('prefers-reduced-motion'));
  assert.ok(CSS_MENU_ETAPAS.includes('button[role=menuitem][data-on]{background:#f0faf7'));
  assert.ok(CSS_MENU_ETAPAS.includes('.dd-etp-ic{flex:0 0 32px;width:32px;height:32px'));
  assert.ok(CSS_MENU_ETAPAS.includes('button[role=menuitem][data-on] .dd-etp-ok{display:block}'));
  for (const x of ETAPAS_GRUPOS.flatMap((g) => g.itens)) assert.ok(CSS_MENU_ETAPAS.includes(`button[data-ico="${x.ico}"]{--dd-etp-cor:${x.cor}`), 'cor de ' + x.ico);
});

test('TRATAMENTO: o 2º grupo tem as 4 etapas do funil Tratamento (valores de chatwoot-etapas), só Alta e cancelado pedem confirmação, e NADA disso entra nas 11 etapas comerciais', () => {
  assert.deepEqual(ETAPAS_TRATAMENTO_GRUPO.itens.map((x) => x.grava), ['Entrada', 'Em tratamento', 'Alta', 'Tratamento cancelado']);
  assert.deepEqual(ETAPAS_TRATAMENTO_GRUPO.itens.filter((x) => x.confirma).map((x) => x.grava), ['Alta', 'Tratamento cancelado']);
  assert.equal(ETAPAS_VALORES.length, 11);
  for (const x of ETAPAS_TRATAMENTO_GRUPO.itens) {
    assert.ok(ICONES_ETAPA[x.ico]?.startsWith('url("data:image/svg+xml,'), 'ícone de ' + x.grava);
    assert.ok(CSS_MENU_ETAPAS.includes(`button[data-ico="${x.ico}"]{--dd-etp-cor:${x.cor}`), 'cor de ' + x.ico);
  }
});
