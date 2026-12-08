/**
 * Os tipos de «não é paciente» e a chave que liga os dois novos (fornecedor, equipe): só 3 pilotas + Parauapebas, nunca Caxias/Petrópolis,
 * e sem a chave tudo fica como era (só «curriculo»). Telefones e nomes aqui são todos inventados.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUTOMACOES } from './automacoes.js';
import { automacaoPorId } from './automacoes.js';
import {
  FRASE_FORNECEDOR,
  ID_NAO_PACIENTE_TIPOS,
  PERFIL_DO_TIPO,
  temEtiquetaDeTipoNaoPaciente,
  PREFIXO_PARADA_NAO_PACIENTE,
  TIPOS_NAO_PACIENTE,
  UNIDADES_DOS_TIPOS_NAO_PACIENTE,
  ehTipoNaoPaciente,
  tiposDaUnidade,
  tiposNaoPacienteLigado,
  MARCADOR_DE_HISTORICO_SEM_RESPOSTA,
  textoDoHistoricoDoNaoPaciente,
} from './nao-paciente-tipos.js';

const PILOTAS = ['doutor-hernia-araguaina', 'doutor-hernia-boa-vista', 'doutor-hernia-taubate', 'doutor-hernia-parauapebas'];

test('os tipos são três e só os conhecidos passam', () => {
  assert.deepEqual([...TIPOS_NAO_PACIENTE], ['curriculo', 'fornecedor', 'equipe']);
  assert.equal(ehTipoNaoPaciente('fornecedor'), true);
  assert.equal(ehTipoNaoPaciente('paciente'), false);
  assert.equal(ehTipoNaoPaciente(undefined), false);
});

test('a frase do fornecedor é EXATAMENTE a que o João aprovou, e só o fornecedor responde com ela', () => {
  assert.equal(FRASE_FORNECEDOR, 'Obrigada pelo contato! Vou passar para a gestão da clínica.');
  assert.equal(PERFIL_DO_TIPO.fornecedor.resposta, FRASE_FORNECEDOR);
  assert.equal(PERFIL_DO_TIPO.equipe.resposta, null, 'equipe não recebe nada');
  assert.equal(PERFIL_DO_TIPO.curriculo.resposta, 'modelo', 'o candidato segue com a frase do modelo, como sempre');
});

test('toda marca de parada começa com «não é paciente» (a memória do telefone confere pelo prefixo) e a etiqueta de cada tipo é diferente', () => {
  for (const t of TIPOS_NAO_PACIENTE) assert.ok(PERFIL_DO_TIPO[t].paradaDoFollowUp.startsWith(PREFIXO_PARADA_NAO_PACIENTE), t);
  assert.equal(PERFIL_DO_TIPO.curriculo.paradaDoFollowUp, 'não é paciente (currículo)', 'a marca antiga não muda: regressão do currículo');
  assert.equal(new Set(TIPOS_NAO_PACIENTE.map((t) => PERFIL_DO_TIPO[t].etiquetaChatwoot)).size, 3);
  assert.equal(new Set(TIPOS_NAO_PACIENTE.map((t) => PERFIL_DO_TIPO[t].etiquetaKommo)).size, 3);
});

test('a chave vale só nas 3 pilotas e em Parauapebas', () => {
  assert.deepEqual([...UNIDADES_DOS_TIPOS_NAO_PACIENTE], PILOTAS);
  for (const s of PILOTAS) assert.equal(tiposNaoPacienteLigado(s, s), true, s);
  assert.equal(tiposNaoPacienteLigado('doutor-hernia-salto', 'doutor-hernia-salto'), false, 'unidade fora da lista fechada');
});

test('Caxias e Petrópolis NUNCA, nem com «*» nem com a unidade escrita', () => {
  for (const s of ['doutor-hernia-caxias', 'doutor-hernia-petropolis']) {
    assert.equal(tiposNaoPacienteLigado(s, '*'), false, `${s} com *`);
    assert.equal(tiposNaoPacienteLigado(s, s), false, `${s} escrita`);
    assert.deepEqual([...tiposDaUnidade(s)], ['curriculo']);
  }
});

test('sem a chave (env vazio) ninguém tem os tipos novos: só «curriculo», como sempre foi', () => {
  for (const s of PILOTAS) {
    assert.equal(tiposNaoPacienteLigado(s, ''), false);
    assert.equal(tiposNaoPacienteLigado(s, undefined), false);
  }
  assert.equal(tiposNaoPacienteLigado(null, '*'), false);
  assert.equal(tiposNaoPacienteLigado(undefined, '*'), false);
});

test('«*» liga nas 4 da lista, e só nelas', () => {
  for (const s of PILOTAS) assert.equal(tiposNaoPacienteLigado(s, '*'), true, s);
  assert.equal(tiposNaoPacienteLigado('doutor-hernia-salto', '*'), false);
});

test('o catálogo conhece a chave: variável, só as 4 unidades, Caxias/Petrópolis fora, sem «só no papel»', () => {
  const a = automacaoPorId(ID_NAO_PACIENTE_TIPOS);
  assert.ok(a, 'a chave está no catálogo (senão a tela não a mostra e o banco não a liga)');
  assert.equal(a!.chave, 'NAO_PACIENTE_TIPOS_SLUGS');
  assert.deepEqual([...(a!.soNasUnidades ?? [])], PILOTAS);
  assert.deepEqual([...(a!.foraDasUnidades ?? [])].sort(), ['doutor-hernia-caxias', 'doutor-hernia-petropolis']);
  assert.equal(a!.temSeco, false, 'não há modo seco: nada de «seco que grava»');
  assert.equal(a!.quandoVazio, 'desligado', 'nasce DESLIGADA');
  assert.equal(AUTOMACOES.filter((x) => x.id === ID_NAO_PACIENTE_TIPOS).length, 1);
});

test('o texto depois de marcar é decidido pelo CÓDIGO: fornecedor = frase fixa (o modelo não reescreve), equipe = nada, candidato = a frase do modelo', async () => {
  const { textoDoNaoPaciente } = await import('./nao-paciente-tipos.js');
  assert.equal(textoDoNaoPaciente('fornecedor', 'Claro! Qual o melhor horário para sua consulta?'), FRASE_FORNECEDOR);
  assert.equal(textoDoNaoPaciente('equipe', 'Oi! Posso ajudar com a sua folga!'), '', 'vazio: o webhook só envia se houver texto');
  assert.equal(textoDoNaoPaciente('curriculo', 'Obrigada pelo contato!'), 'Obrigada pelo contato!');
});

test('histórico do modelo: fornecedor = a frase fixa; equipe = marcador (nunca o texto não enviado, nunca vazio); candidato = a fala do modelo', () => {
  assert.equal(textoDoHistoricoDoNaoPaciente('fornecedor', 'qualquer coisa'), FRASE_FORNECEDOR);
  assert.equal(textoDoHistoricoDoNaoPaciente('equipe', 'Ok, pode vir amanhã!'), MARCADOR_DE_HISTORICO_SEM_RESPOSTA);
  assert.equal(textoDoHistoricoDoNaoPaciente('equipe', ''), MARCADOR_DE_HISTORICO_SEM_RESPOSTA);
  assert.ok(MARCADOR_DE_HISTORICO_SEM_RESPOSTA.length > 0);
  assert.equal(textoDoHistoricoDoNaoPaciente('curriculo', 'Obrigada pelo interesse!'), 'Obrigada pelo interesse!');
});

test('temEtiquetaDeTipoNaoPaciente: currículo, fornecedor e equipe (qualquer caixa e acento); «não contatar» e etiqueta comum não', () => {
  for (const n of ['CURRÍCULO', 'curriculo', 'Fornecedor', ' EQUIPE ']) assert.equal(temEtiquetaDeTipoNaoPaciente([n]), true, n);
  assert.equal(temEtiquetaDeTipoNaoPaciente(['NO_FOLLOW_UP', 'Quente', undefined, null]), false);
  assert.equal(temEtiquetaDeTipoNaoPaciente([]), false);
});
