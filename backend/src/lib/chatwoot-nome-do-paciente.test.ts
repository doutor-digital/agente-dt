/**
 * «Nome no contato»: a decisão (pura) e a rodada da Sofia com portas falsas. Só nomes e telefones FICTÍCIOS.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anotarGravacaoDoNome, decidirNomeDoContato, nomeProvisorio, nomeQueOPacienteDisse, NOTA_DO_NOME, novoControleDoNome, podeGravarONome } from './chatwoot-nome-do-paciente.js';

const u = (content: string) => ({ role: 'user' as const, content });
const a = (content: string) => ({ role: 'assistant' as const, content });
const TEL = '+5511900000001';

test('nome provisório: vazio, «.», pontuação, emoji, o telefone e só número; nome com letra NÃO é', () => {
  for (const n of ['', '   ', '.', '..', '-', '🙂', '👍🏽', '...!!', null, undefined, '+5511900000001', '5511900000001', '11900000001', '(11) 90000-0001']) {
    assert.equal(nomeProvisorio(n as string | null, TEL), true, JSON.stringify(n));
  }
  for (const n of ['Ana', 'Dr. Teste', '🙂 Bia', 'A', 'Ana S.', 'Carlos Souza', 'Maria 94999990000', 'João Silva (94) 99999-0000', 'Ana 99990000']) assert.equal(nomeProvisorio(n, TEL), false, n);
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

// ── a tabela do sênior: um teste por caso ────────────────────────────────────────────────────────────
const Q = a('Como posso te chamar?');

test('outra pessoa: «é para a minha mãe» e depois «qual o nome dela?» → a resposta curta NÃO é o nome do contato', () => {
  assert.equal(nomeQueOPacienteDisse([u('é para a minha mãe'), a('Qual o nome dela?'), u('Maria Souza')]), null);
});
test('outra pessoa: «nome completo da paciente?» não é a pergunta do nome do contato', () => {
  assert.equal(nomeQueOPacienteDisse([u('quero marcar pra minha mãe'), a('Me passa o nome completo da paciente?'), u('Maria Souza')]), null);
});
test('pergunta sobre «quem vai se consultar» não vale como pergunta do nome do contato (mesmo sem o paciente citar ninguém)', () => {
  assert.equal(nomeQueOPacienteDisse([a('Qual o nome completo de quem vai se consultar?'), u('José Pereira')]), null);
});
test('parentes com letra acentuada ou outra forma: irmã, avó, esposo, sobrinha', () => {
  assert.equal(nomeQueOPacienteDisse([Q, u('Ana, minha irmã')]), null);
  assert.equal(nomeQueOPacienteDisse([Q, u('Joana Lima, minha avó')]), null);
  assert.equal(nomeQueOPacienteDisse([Q, u('João Silva, meu esposo')]), null);
  assert.equal(nomeQueOPacienteDisse([Q, u('Carla, minha sobrinha')]), null);
});
test('«Pedro. é pra ele» e «o nome dela é Maria»: não grava', () => {
  assert.equal(nomeQueOPacienteDisse([Q, u('Pedro. é pra ele')]), null);
  assert.equal(nomeQueOPacienteDisse([u('o nome dela é Maria')]), null);
});
test('depois de citar outra pessoa só vale «me chamo» / «meu nome é» dito depois — resposta curta não', () => {
  const falas = [u('é para a minha esposa'), a('Como posso te chamar?'), u('Carlos')];
  assert.equal(nomeQueOPacienteDisse(falas), null);
  assert.equal(nomeQueOPacienteDisse([...falas, u('Meu nome é Carlos Souza')]), 'Carlos Souza');
});
test('negação: «não me chamo Maria», «meu nome não é Carlos», «o que me chamo atenção»', () => {
  assert.equal(nomeQueOPacienteDisse([u('não me chamo Maria')]), null);
  assert.equal(nomeQueOPacienteDisse([u('meu nome não é Carlos')]), null);
  assert.equal(nomeQueOPacienteDisse([u('o que me chamo atenção foi o preço')]), null);
});
test('apelido e palavra que não é nome não passam: «pode me chamar de Gordinho/Nega», «meu nome é complicado», «me chamo filho de Deus»', () => {
  assert.equal(nomeQueOPacienteDisse([u('pode me chamar de Gordinho')]), null);
  assert.equal(nomeQueOPacienteDisse([u('pode me chamar de Nega')]), null);
  assert.equal(nomeQueOPacienteDisse([u('meu nome é complicado de escrever')]), null);
  assert.equal(nomeQueOPacienteDisse([u('me chamo filho de Deus')]), null);
});
test('«aqui é a Ana» não é prova (padrão fraco)', () => assert.equal(nomeQueOPacienteDisse([u('aqui é a Ana')]), null));
test('o caso normal continua gravando: «Me chamo <nome>» com contato «.» e a resposta curta a «como posso te chamar?»', () => {
  assert.equal(nomeQueOPacienteDisse([Q, u('Francisca')]), 'Francisca');
  assert.deepEqual(decidirNomeDoContato({ nomeAtual: '.', telefone: TEL, contatoId: 9, falas: [u('Me chamo Carlos Souza')] }), { grava: true, nome: 'Carlos Souza' });
});
test('nome da equipe com telefone junto («Maria 9499…») NUNCA é sobrescrito', () => {
  assert.deepEqual(decidirNomeDoContato({ nomeAtual: 'Maria 94999990000', telefone: '+5594999990000', contatoId: 9, falas: [u('Me chamo Carlos Souza')] }), { grava: false, motivo: 'nome-bom' });
});
test('controle: no máximo 2 gravações do mesmo nome na mesma conversa; só a primeira deixa nota', () => {
  const c = novoControleDoNome();
  assert.equal(podeGravarONome(c, 5, 'Carlos Souza'), true);
  assert.equal(anotarGravacaoDoNome(c, 5, 'Carlos Souza'), true);
  assert.equal(podeGravarONome(c, 5, 'Carlos Souza'), true);
  assert.equal(anotarGravacaoDoNome(c, 5, 'carlos souza'), false);
  assert.equal(podeGravarONome(c, 5, 'Carlos Souza'), false);
  assert.equal(podeGravarONome(c, 6, 'Carlos Souza'), true, 'outra conversa');
});
