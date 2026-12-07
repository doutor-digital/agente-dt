/**
 * «Número errado» na montagem da próxima onda: o cartão com a etiqueta (em qualquer caixa ou acento) marca o telefone, e o telefone sai da lista.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chavesDeNumeroErrado, chavesDeNumeroErradoDaConta, numerosErradosOuDoLote, temNumeroErrado, ETIQUETA_RESPONDEU_DISPARO, type DepsDosNumerosErrados } from './disparo/publico.js';
import { REGRAS_DE_RESPOSTA } from './etiqueta-resposta-disparo.js';
import type { Candidato } from './disparo/regras.js';
import { chaveDaPessoa } from './disparo/regras.js';

test('temNumeroErrado: a conta da Magalhães guarda «número errado» em minúscula; qualquer caixa e acento valem', () => {
  for (const nome of ['número errado', 'Número errado', 'NUMERO ERRADO', ' numero errado ']) assert.equal(temNumeroErrado([{ name: nome }]), true, nome);
  for (const nome of ['contato errado', 'Respondeu disparo', 'número errado de novo', '']) assert.equal(temNumeroErrado([{ name: nome }]), false, nome);
  assert.equal(temNumeroErrado(undefined), false);
  assert.equal(temNumeroErrado([{ name: 123 }, {}]), false);
});

test('chavesDeNumeroErrado: só os candidatos marcados e com telefone de celular válido', () => {
  const chaves = chavesDeNumeroErrado([
    { leadId: 1, nome: 'A', telefoneBruto: '(63) 99102-1043', numeroErrado: true },
    { leadId: 2, nome: 'B', telefoneBruto: '(63) 98888-0002' },
    { leadId: 3, nome: 'C', telefoneBruto: '12345', numeroErrado: true },
  ]);
  assert.deepEqual([...chaves], [chaveDaPessoa('5563991021043')]);
});

// ---- a exclusão vale pela CONTA inteira, não só pelos cartões da lista desta onda ----
const MARIA = '(63) 99102-1043';
const JOAO = '(63) 98888-0002';
const cand = (leadId: number, telefoneBruto: string): Candidato => ({ leadId, nome: 'x', telefoneBruto });
function contaCom(etiquetas: Record<string, Candidato[]>): DepsDosNumerosErrados {
  return {
    nomesDaEtiqueta: async (chave) => Object.keys(etiquetas).filter((n) => n.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase() === chave),
    cartoesComEtiqueta: async (nome) => etiquetas[nome] ?? [],
  };
}

test('número errado marcado em OUTRA lista da conta também fica de fora desta onda', async () => {
  const destaOnda = [cand(1, MARIA), cand(2, JOAO)]; // nenhum cartão desta lista tem a etiqueta
  const chaves = await chavesDeNumeroErradoDaConta(destaOnda, contaCom({ 'número errado': [cand(900, MARIA)] }));
  assert.deepEqual([...chaves], [chaveDaPessoa('5563991021043')]);
});

test('clique no botão = é gente: «Respondeu disparo» em qualquer cartão do mesmo telefone vence o «número errado» (até o posto à mão)', async () => {
  const chaves = await chavesDeNumeroErradoDaConta([{ ...cand(1, MARIA), numeroErrado: true }, cand(2, JOAO)], contaCom({ 'número errado': [cand(900, JOAO)], 'Respondeu disparo': [cand(901, MARIA), cand(902, JOAO)] }));
  assert.deepEqual([...chaves], [], 'os dois responderam pelo botão: ninguém fica excluído');
});

test('conta sem a etiqueta: só vale o que a lista traz (nada a mais é excluído)', async () => {
  assert.deepEqual([...(await chavesDeNumeroErradoDaConta([cand(1, MARIA)], contaCom({})))], []);
});

test('o nome de «Respondeu disparo» que a automação grava é o que a montagem lê', () => {
  const regra = REGRAS_DE_RESPOSTA['magalhaes-advocacia']!;
  assert.equal(regra.respondeu.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(), ETIQUETA_RESPONDEU_DISPARO);
});

test('a busca do «número errado» na conta falha no Kommo: a montagem NÃO cancela, exclui só pelo lote e avisa', async () => {
  const quebrada: DepsDosNumerosErrados = {
    nomesDaEtiqueta: async () => {
      throw new Error('Kommo 429');
    },
    cartoesComEtiqueta: async () => [],
  };
  const avisos: string[] = [];
  const chaves = await numerosErradosOuDoLote([{ ...cand(1, MARIA), numeroErrado: true }, cand(2, JOAO)], quebrada, (err) => avisos.push(String(err)));
  assert.deepEqual([...chaves], [chaveDaPessoa('5563991021043')], 'só o cartão do lote com a etiqueta fica de fora');
  assert.equal(avisos.length, 1);
  assert.match(avisos[0]!, /429/);
});

test('a busca na conta funciona: o resultado é o de sempre, sem aviso', async () => {
  const avisos: unknown[] = [];
  const chaves = await numerosErradosOuDoLote([cand(1, MARIA), cand(2, JOAO)], contaCom({ 'número errado': [cand(900, MARIA)] }), (e) => avisos.push(e));
  assert.deepEqual([...chaves], [chaveDaPessoa('5563991021043')]);
  assert.deepEqual(avisos, []);
});

test('falha só na 2ª busca (a de «Respondeu disparo»): também não cancela; cai para o lote e avisa', async () => {
  const conta = contaCom({ 'número errado': [cand(900, JOAO)], 'Respondeu disparo': [cand(901, MARIA)] });
  const quebraNaSegunda: DepsDosNumerosErrados = {
    nomesDaEtiqueta: async (chave) => {
      if (chave === ETIQUETA_RESPONDEU_DISPARO) throw new Error('Kommo 503');
      return conta.nomesDaEtiqueta(chave);
    },
    cartoesComEtiqueta: conta.cartoesComEtiqueta,
  };
  const avisos: unknown[] = [];
  const chaves = await numerosErradosOuDoLote([{ ...cand(1, MARIA), numeroErrado: true }, cand(2, JOAO)], quebraNaSegunda, (e) => avisos.push(e));
  assert.deepEqual([...chaves], [chaveDaPessoa('5563991021043')], 'só o lote: o «número errado» de outra lista (JOAO) não é considerado');
  assert.equal(avisos.length, 1);
});

test('saudação e depois clique em cartões diferentes (o «número errado» FICA, a automação não tira): a montagem inclui o telefone', async () => {
  // o cartão da lista ficou com as duas etiquetas, o cartão novo da conversa também
  const conta = contaCom({ 'número errado': [cand(900, MARIA), cand(901, MARIA)], 'Respondeu disparo': [cand(900, MARIA), cand(901, MARIA)] });
  const chaves = await chavesDeNumeroErradoDaConta([{ ...cand(900, MARIA), numeroErrado: true }], conta);
  assert.deepEqual([...chaves], []);
});
