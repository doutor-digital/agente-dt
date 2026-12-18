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

// ── segundo caminho de prova: nome FORA da lista de primeiros nomes, só com o trio (pergunta + fala + a clínica o chamou pelo nome) ──
const FORA = ['Belarmino', 'Zeferina', 'Anastácio', 'Orlinda'];

test('trio: os nomes de teste NÃO estão na lista de primeiros nomes (sem o trio nenhum grava)', () => {
  for (const n of FORA) {
    assert.equal(nomeQueOPacienteDisse([Q, u(`Me chamo ${n}`)]), null, n);
    assert.equal(nomeQueOPacienteDisse([Q, u(n)]), null, n);
  }
});

test('trio completo: pergunta do contato + «me chamo X»/só o nome + «Prazer, X!» → grava, com nome fora da lista', () => {
  assert.equal(nomeQueOPacienteDisse([Q, u('Me chamo Belarmino Quintela'), a('Prazer, Belarmino! Em que posso ajudar?')]), 'Belarmino Quintela');
  assert.equal(nomeQueOPacienteDisse([Q, u('meu nome é Zeferina'), a('Prazer, Zeferina! Como posso ajudar?')]), 'Zeferina');
  assert.equal(nomeQueOPacienteDisse([Q, u('Anastácio'), a('Prazer, Anastácio! Me conta o que está sentindo.')]), 'Anastácio');
  assert.equal(nomeQueOPacienteDisse([a('Qual o seu nome? Como posso te chamar?'), u('Orlinda da Silva'), a('Obrigada, Orlinda! Já te ajudo.')]), 'Orlinda Da Silva');
  assert.deepEqual(decidirNomeDoContato({ nomeAtual: '.', telefone: TEL, contatoId: 9, falas: [Q, u('Anastácio')], respostaAtual: 'Prazer, Anastácio!' }), { grava: true, nome: 'Anastácio' });
});

test('trio: faltando qualquer uma das três, NÃO grava', () => {
  // 1) a clínica não perguntou o nome do contato
  assert.equal(nomeQueOPacienteDisse([a('Oi! Em que posso ajudar?'), u('Anastácio'), a('Prazer, Anastácio!')]), null);
  assert.equal(nomeQueOPacienteDisse([a('Qual o nome dela?'), u('Anastácio'), a('Prazer, Anastácio!')]), null, 'pergunta sobre «dela»');
  assert.equal(nomeQueOPacienteDisse([a('Qual o nome completo de quem vai se consultar?'), u('Anastácio'), a('Prazer, Anastácio!')]), null, '«quem vai»');
  // 2) a fala não é um nome (frase, pergunta, número) ou traz negação / parente / terceira pessoa
  assert.equal(nomeQueOPacienteDisse([Q, u('quero saber o valor da consulta'), a('Prazer, quero! O valor é…')]), null);
  assert.equal(nomeQueOPacienteDisse([Q, u('Anastácio, minha irmã'), a('Prazer, Anastácio!')]), null);
  assert.equal(nomeQueOPacienteDisse([Q, u('não me chamo Anastácio'), a('Prazer, Anastácio!')]), null);
  assert.equal(nomeQueOPacienteDisse([Q, u('Anastácio?'), a('Prazer, Anastácio!')]), null);
  // 3) a clínica NÃO tratou a pessoa por esse nome (ou ainda não respondeu)
  assert.equal(nomeQueOPacienteDisse([Q, u('Anastácio'), a('Claro! Em que posso ajudar?')]), null);
  assert.equal(nomeQueOPacienteDisse([Q, u('Anastácio')]), null);
  assert.deepEqual(decidirNomeDoContato({ nomeAtual: '.', telefone: TEL, contatoId: 9, falas: [Q, u('Anastácio')], respostaAtual: 'Claro! Em que posso ajudar?' }), { grava: false, motivo: 'sem-prova' });
});

test('trio: palavra comum da lista de bloqueio nunca grava, mesmo se a clínica a repetir', () => {
  assert.equal(nomeQueOPacienteDisse([Q, u('Obrigada'), a('Prazer, Obrigada!')]), null);
  assert.equal(nomeQueOPacienteDisse([Q, u('Segunda'), a('Prazer, Segunda!')]), null);
  assert.equal(nomeQueOPacienteDisse([Q, u('Sim'), a('Prazer, Sim!')]), null);
  assert.equal(nomeQueOPacienteDisse([Q, u('dor nas costas'), a('Prazer, dor!')]), null);
});

test('trio + outra pessoa: depois de citar a mãe só vale «me chamo/meu nome é»; a tabela do senior segue null', () => {
  assert.equal(nomeQueOPacienteDisse([u('é para a minha mãe'), a('Qual o nome dela?'), u('Zeferina Quintela'), a('Prazer, Zeferina!')]), null);
  assert.equal(nomeQueOPacienteDisse([u('quero marcar pra minha mãe'), a('Me passa o nome completo da paciente?'), u('Zeferina Quintela'), a('Prazer, Zeferina!')]), null);
  assert.equal(nomeQueOPacienteDisse([u('é para a minha esposa'), Q, u('Belarmino'), a('Prazer, Belarmino!')]), null, 'resposta curta depois de citar outra pessoa');
  assert.equal(nomeQueOPacienteDisse([u('é para a minha esposa'), Q, u('Meu nome é Belarmino'), a('Prazer, Belarmino!')]), 'Belarmino');
  assert.equal(nomeQueOPacienteDisse([u('é para a minha mãe'), a('Qual o nome dela?'), u('Maria Souza')]), null);
});

// ── a porta: GET do contato sem o campo `name` não grava ─────────────────────────────────────────────
import { criarContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { portaDoChatwoot } from './chatwoot-porta.js';

function chatwootDoContato(resposta: unknown) {
  const puts: Array<{ caminho: string; corpo: any }> = [];
  const fetchFalso = (async (url: string, o: { method: string; body?: string }) => {
    const caminho = url.split('/accounts/3/')[1] ?? '';
    if (o.method === 'PUT') puts.push({ caminho, corpo: JSON.parse(o.body ?? '{}') });
    return { ok: true, status: 200, text: async () => JSON.stringify(o.method === 'GET' ? resposta : { ok: true }) };
  }) as unknown as typeof fetch;
  const ctx = criarContextoChatwoot({ url: 'https://crm.exemplo', conta: 3, token: 'segredo-de-teste' }, { fetch: fetchFalso });
  return { porta: portaDoChatwoot(ctx), puts };
}

test('porta: contato com nome provisório grava; GET sem o campo `name` (resposta torta) NÃO grava; nome com letra não grava', async () => {
  const prov = (n: string) => nomeProvisorio(n);
  const a1 = chatwootDoContato({ payload: { id: 41, name: '.' } });
  assert.equal(await a1.porta.salvarNomeDoContato!(41, 'Belarmino Quintela', prov), 'gravado');
  assert.deepEqual(a1.puts, [{ caminho: 'contacts/41', corpo: { name: 'Belarmino Quintela' } }]);
  const a2 = chatwootDoContato({ payload: { id: 41 } });
  assert.equal(await a2.porta.salvarNomeDoContato!(41, 'Belarmino Quintela', prov), 'ja-tem-nome');
  assert.deepEqual(a2.puts, []);
  const a3 = chatwootDoContato({});
  assert.equal(await a3.porta.salvarNomeDoContato!(41, 'Belarmino Quintela', prov), 'ja-tem-nome');
  assert.deepEqual(a3.puts, []);
  const a4 = chatwootDoContato({ payload: { id: 41, name: 'Maria 94999990000' } });
  assert.equal(await a4.porta.salvarNomeDoContato!(41, 'Belarmino Quintela', prov), 'ja-tem-nome');
  assert.deepEqual(a4.puts, []);
});
