/**
 * Catálogo único dos modelos (Modelos inteligentes, entrega A). Fixtures INVENTADAS: nenhum paciente, nenhuma conversa real.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FINALIDADE_DA_REGUA } from './modelos-finalidades.js';
import { METADADOS_DOS_MODELOS } from './chatwoot-modelos.js';
import { TEXTOS_PARAU, MODELOS_AINDA_NAO_APROVADOS } from './chatwoot-regua-textos.js';
import {
  aSofiaPodeUsar,
  disponibilidade,
  disponiveisAgora,
  janelaDe24h,
  montarCatalogo,
  paraConsulta,
  semFinalidade,
  type ContextoDaConversa,
  type ModeloDaUnidade,
} from './modelos-catalogo.js';

const AGORA = Date.parse('2026-12-10T15:00:00Z');
const ctx = (over: Partial<ContextoDaConversa> = {}): ContextoDaConversa => ({ canal: 'nao-oficial', janelaAteMs: janelaDe24h(AGORA), agoraMs: AGORA, ...over });

const PRECO: ModeloDaUnidade = { id: 'm1', name: 'Preço da avaliação', triggerKeywords: ['quanto custa', 'preço'], response: 'A avaliação com o fisioterapeuta custa R$ 200 antecipado ou R$ 350 no dia.' };
const SOLTO: ModeloDaUnidade = { id: 'm2', name: 'Promoção de verão', triggerKeywords: ['promoção'], response: 'Estamos com condição especial neste mês para quem agendar a avaliação.' };
const REGUA = { textos: TEXTOS_PARAU, prefixo: 'parau_', aindaNaoAprovados: MODELOS_AINDA_NAO_APROVADOS };

test('modelo da unidade: o mapa de padrões dá a finalidade pelo nome; o que ninguém conhece fica «sem finalidade»', () => {
  const c = montarCatalogo({ modelosDaUnidade: [PRECO, SOLTO] });
  assert.equal(c.length, 2);
  const preco = c[0]!;
  assert.equal(preco.id, 'unidade:m1');
  assert.equal(preco.origem, 'unidade');
  assert.match(preco.finalidade ?? '', /valor da avaliação/i);
  assert.equal(preco.semFinalidade, false);
  assert.equal(preco.ajuste, 'contexto');
  assert.deepEqual(preco.gatilhos, ['quanto custa', 'preço']);
  assert.equal(c[1]!.finalidade, null);
  assert.deepEqual(semFinalidade(c).map((i) => i.nome), ['Promoção de verão']);
});

test('a coluna cadastrada ganha do mapa de padrões', () => {
  const c = montarCatalogo({ modelosDaUnidade: [{ ...PRECO, finalidade: 'Passar o valor combinado com a Dra.', quandoNaoUsar: 'Se já falou o valor.' }] });
  assert.equal(c[0]!.finalidade, 'Passar o valor combinado com a Dra.');
  assert.equal(c[0]!.quandoNaoUsar, 'Se já falou o valor.');
  assert.match(c[0]!.quandoUsar ?? '', /pergunta quanto custa/);
});

test('régua: cada modelo vira um item da Meta com nome com prefixo, variáveis legíveis, categoria e só-variáveis', () => {
  const c = montarCatalogo({ modelosDaUnidade: [], regua: REGUA });
  assert.equal(c.length, Object.keys(TEXTOS_PARAU).length);
  const v = c.find((i) => i.id === 'regua:parau_consulta_lembrete_vespera')!;
  assert.equal(v.origem, 'regua');
  assert.equal(v.ajuste, 'so-variaveis');
  assert.deepEqual(v.variaveis.slice(0, 2), ['primeiro nome do paciente', 'data e hora da consulta']);
  assert.equal(v.categoria, 'UTILITY');
  assert.equal(v.status, 'DESCONHECIDO', 'sem consulta à Meta não se afirma aprovado');
  assert.equal(c.find((i) => i.id === 'regua:parau_rotina_aniversario')!.status, 'NAO_CRIADO');
});

test('todo modelo da régua com metadados tem finalidade escrita (a lista de pendências da régua é só o que ficou sem)', () => {
  const sem = Object.keys(METADADOS_DOS_MODELOS).filter((n) => !FINALIDADE_DA_REGUA[n]);
  assert.deepEqual(sem, []);
  const c = montarCatalogo({ modelosDaUnidade: [], regua: REGUA });
  assert.deepEqual(semFinalidade(c).map((i) => i.id), []);
});

test('status da Meta: aprovado entra na régua; modelo que a régua não conhece vira item «meta» sem finalidade e sem corpo', () => {
  const statusNaMeta = new Map([
    ['parau_consulta_lembrete_vespera', { status: 'APPROVED', category: 'UTILITY', language: 'pt_BR' }],
    ['parau_consulta_preparo', { status: 'REJECTED', category: 'UTILITY', language: 'pt_BR' }],
    ['campanha_natal', { status: 'APPROVED', category: 'MARKETING', language: 'pt_BR' }],
  ]);
  const c = montarCatalogo({ modelosDaUnidade: [], regua: REGUA, statusNaMeta });
  assert.equal(c.find((i) => i.id === 'regua:parau_consulta_lembrete_vespera')!.status, 'APPROVED');
  assert.equal(c.find((i) => i.id === 'regua:parau_consulta_lembrete_vespera')!.idioma, 'pt_BR');
  const solto = c.find((i) => i.id === 'meta:campanha_natal')!;
  assert.equal(solto.origem, 'meta');
  assert.equal(solto.texto, '');
  assert.equal(solto.semFinalidade, true);
  assert.equal(c.filter((i) => i.nomeNaMeta === 'parau_consulta_lembrete_vespera').length, 1, 'o mesmo modelo não entra duas vezes');
});

test('disponibilidade: modelo da unidade no canal não oficial está sempre disponível; no oficial, só com a janela de 24 h aberta', () => {
  const [preco] = montarCatalogo({ modelosDaUnidade: [PRECO] });
  assert.deepEqual(disponibilidade(preco!, ctx()), { ok: true });
  assert.deepEqual(disponibilidade(preco!, ctx({ canal: 'oficial' })), { ok: true });
  const fechada = disponibilidade(preco!, ctx({ canal: 'oficial', janelaAteMs: AGORA - 1 }));
  assert.equal(fechada.ok, false);
  assert.match((fechada as { motivo: string }).motivo, /janela de 24 h fechada/);
  assert.equal(disponibilidade(preco!, ctx({ canal: 'oficial', janelaAteMs: null })).ok, false, 'sem contato do paciente não há janela');
  assert.equal(disponibilidade(preco!, ctx({ canal: 'nao-oficial', janelaAteMs: null })).ok, true, 'fora do oficial a janela não existe');
});

test('disponibilidade: modelo da Meta só no canal oficial E só aprovado, dentro ou fora da janela', () => {
  const statusNaMeta = new Map([
    ['parau_consulta_lembrete_vespera', { status: 'APPROVED' }],
    ['parau_consulta_preparo', { status: 'PENDING' }],
  ]);
  const c = montarCatalogo({ modelosDaUnidade: [], regua: REGUA, statusNaMeta });
  const aprovado = c.find((i) => i.id === 'regua:parau_consulta_lembrete_vespera')!;
  const pendente = c.find((i) => i.id === 'regua:parau_consulta_preparo')!;
  const semStatus = c.find((i) => i.id === 'regua:parau_alta_conclusao')!;
  const aniversario = c.find((i) => i.id === 'regua:parau_rotina_aniversario')!;
  assert.equal(disponibilidade(aprovado, ctx({ canal: 'oficial' })).ok, true);
  assert.equal(disponibilidade(aprovado, ctx({ canal: 'oficial', janelaAteMs: AGORA - 1 })).ok, true, 'fora da janela o modelo aprovado é justamente o que vale');
  assert.equal(disponibilidade(aprovado, ctx({ canal: 'nao-oficial' })).ok, false, 'Kommo/Evolution não mandam modelo da Meta');
  assert.match((disponibilidade(pendente, ctx({ canal: 'oficial' })) as { motivo: string }).motivo, /não aprovado \(PENDING\)/);
  assert.match((disponibilidade(semStatus, ctx({ canal: 'oficial' })) as { motivo: string }).motivo, /sem status confirmado/);
  assert.match((disponibilidade(aniversario, ctx({ canal: 'oficial' })) as { motivo: string }).motivo, /ainda não existe na Meta/);
  const soAprovados = disponiveisAgora(c, ctx({ canal: 'oficial' }));
  assert.deepEqual(soAprovados.map((i) => i.id), ['regua:parau_consulta_lembrete_vespera']);
});

test('modelo da unidade sem texto não está disponível', () => {
  const [vazio] = montarCatalogo({ modelosDaUnidade: [{ ...PRECO, response: '   ' }] });
  assert.equal(disponibilidade(vazio!, ctx()).ok, false);
});

test('a Sofia só escreve a partir de modelo da unidade nesta entrega', () => {
  const c = montarCatalogo({ modelosDaUnidade: [PRECO], regua: REGUA, statusNaMeta: new Map([['parau_consulta_preparo', { status: 'APPROVED' }]]) });
  assert.deepEqual(c.filter(aSofiaPodeUsar).map((i) => i.origem), ['unidade']);
});

test('paraConsulta: curto, com finalidade, quando usar/não usar e o gatilho só como dica; sem finalidade é dito', () => {
  const c = montarCatalogo({ modelosDaUnidade: [PRECO, SOLTO] });
  const t = paraConsulta(c);
  assert.match(t, /\[unidade:m1\] Preço da avaliação — Informar o valor da avaliação/);
  assert.match(t, /Não use: Pergunta sobre o preço do tratamento/);
  assert.match(t, /NÃO decidem sozinhas/);
  assert.match(t, /\[unidade:m2\] Promoção de verão — SEM FINALIDADE CADASTRADA/);
  assert.match(t, /Escolha pelo CONTEXTO/);
  assert.equal(paraConsulta([]), 'Nenhum modelo está disponível nesta conversa. Escreva a mensagem normalmente.');
});

test('paraConsulta: texto longo é cortado com aviso explícito (nunca no meio sem dizer)', () => {
  const longo = montarCatalogo({ modelosDaUnidade: [{ ...PRECO, response: 'palavra '.repeat(300) }] });
  assert.match(paraConsulta(longo), /\[…texto cortado\]/);
  assert.ok(!/cortado/.test(paraConsulta(montarCatalogo({ modelosDaUnidade: [PRECO] }))));
});
