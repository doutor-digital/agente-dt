/**
 * «Nome no contato»: a decisão (pura) e a rodada da Sofia com portas falsas. Só nomes e telefones FICTÍCIOS.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decidirNomeDoContato, nomeProvisorio, nomeQueOPacienteDisse, NOTA_DO_NOME } from './chatwoot-nome-do-paciente.js';

const u = (content: string) => ({ role: 'user' as const, content });
const a = (content: string) => ({ role: 'assistant' as const, content });
const TEL = '+5511900000001';

test('nome provisório: vazio, «.», pontuação, emoji, o telefone e só número; nome com letra NÃO é', () => {
  for (const n of ['', '   ', '.', '..', '-', '🙂', '👍🏽', '...!!', null, undefined, '+5511900000001', '5511900000001', '11900000001', '(11) 90000-0001']) {
    assert.equal(nomeProvisorio(n as string | null, TEL), true, JSON.stringify(n));
  }
  for (const n of ['Ana', 'Dr. Teste', '🙂 Bia', 'A', 'Ana S.', 'Carlos Souza']) assert.equal(nomeProvisorio(n, TEL), false, n);
});

test('decisão: «.» + «me chamo X» grava; o nome vem com maiúscula', () => {
  const d = decidirNomeDoContato({ nomeAtual: '.', telefone: TEL, contatoId: 9, falas: [u('oi'), a('Oi! Como posso te chamar?'), u('Me chamo carlos souza')] });
  assert.deepEqual(d, { grava: true, nome: 'Carlos Souza' });
});

test('decisão: telefone e emoji como nome também gravam; resposta curta a «como posso te chamar?» vale', () => {
  const falas = [u('oi, quero consulta'), a('Claro! Como posso te chamar?'), u('Marcos')];
  assert.deepEqual(decidirNomeDoContato({ nomeAtual: '5511900000001', telefone: TEL, contatoId: 9, falas }), { grava: true, nome: 'Marcos' });
  assert.deepEqual(decidirNomeDoContato({ nomeAtual: '😀', telefone: TEL, contatoId: 9, falas }), { grava: true, nome: 'Marcos' });
});

test('decisão: nome que a equipe digitou (ou de perfil com letra) NUNCA é sobrescrito', () => {
  const falas = [u('Meu nome é Carlos Souza')];
  assert.deepEqual(decidirNomeDoContato({ nomeAtual: 'Carlos S. (equipe)', telefone: TEL, contatoId: 9, falas }), { grava: false, motivo: 'nome-bom' });
  assert.deepEqual(decidirNomeDoContato({ nomeAtual: 'Pedro', telefone: TEL, contatoId: 9, falas }), { grava: false, motivo: 'nome-bom' });
});

test('decisão: sem prova de nome nas falas, ou sem contato, não grava', () => {
  assert.deepEqual(decidirNomeDoContato({ nomeAtual: '.', telefone: TEL, contatoId: 9, falas: [u('oi'), u('quero marcar uma consulta, dor na lombar')] }), { grava: false, motivo: 'sem-prova' });
  assert.deepEqual(decidirNomeDoContato({ nomeAtual: '.', telefone: TEL, contatoId: null, falas: [u('Meu nome é Carlos Souza')] }), { grava: false, motivo: 'sem-contato' });
  // o que a SOFIA disse não é prova: só a fala do paciente
  assert.equal(nomeQueOPacienteDisse([a('Meu nome é Sofia, prazer!'), u('oi')]), null);
});

test('paciente que nega ou fala de outra pessoa: não grava (o erro cai para o lado de não gravar)', () => {
  assert.equal(nomeQueOPacienteDisse([u('Me chamo Carlos'), u('não sou eu, é minha mãe')]), null);
  assert.equal(nomeQueOPacienteDisse([u('é para a minha mãe, Maria Teste')]), null);
  assert.equal(nomeQueOPacienteDisse([u('Meu nome é Carlos, é pra minha esposa')]), null);
  assert.equal(nomeQueOPacienteDisse([u('Me chamo Carlos'), u('errei o nome, desculpa')]), null);
  // depois da negação, um nome novo e claro vale
  assert.equal(nomeQueOPacienteDisse([u('Me chamo Carlos'), u('não sou eu, é minha mãe'), a('Qual o seu nome?'), u('Me chamo Paulo Lima')]), 'Paulo Lima');
});

test('dois primeiros nomes diferentes: ambíguo, não grava; o mesmo nome repetido fica com o mais completo', () => {
  assert.equal(nomeQueOPacienteDisse([u('Me chamo Carlos'), u('Me chamo Paulo')]), null);
  assert.equal(nomeQueOPacienteDisse([u('Me chamo Carlos'), u('Meu nome é Carlos Souza Lima')]), 'Carlos Souza Lima');
});

test('nota privada', () => assert.equal(NOTA_DO_NOME('Carlos Souza'), '👤 Nome salvo: Carlos Souza (o paciente disse)'));
