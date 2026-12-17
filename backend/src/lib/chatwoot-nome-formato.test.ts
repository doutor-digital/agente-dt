/**
 * O nome do paciente no contato: o que é provisório, como o nome é escrito ao gravar e o lastro contra o que o paciente escreveu.
 * Os nomes abaixo são FICTÍCIOS; os formatos («Lead 01 16/12/26», «RIBAMAR 16/12/26») são os medidos na auditoria de 17/12/2026 (Parauapebas, 30 dias).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ehNomeProvisorio, mesmoNome, nomeParaGravar, nomeTemLastroNasFalas, normalizarNome, numeroTemLastroNasFalas, semSufixoDeData, } from './chatwoot-nome-formato.js';
import { decidirNomeDoContato, nomeProvisorio } from './chatwoot-nome-do-paciente.js';

test('provisório: vazio, sem letra, «Lead NN», «Paciente WhatsApp (final …)», placeholder — com ou sem a data de entrada no fim', () => {
  for (const n of ['', '   ', '.', '🙂', '5594999990000', '+55 94 99999-0000', 'Lead 01', 'lead 01', 'LEAD 7', 'Lead 01 16/12/26', 'lead 09/11/26', 'Lead sem nome', 'Lead nº 3', 'Paciente WhatsApp (final 1234)', 'Sem nome', 'Sem nome 16/12/26', 'Desconhecido', 'Paciente', 'Contato', '16/12/26']) {
    assert.equal(ehNomeProvisorio(n), true, `«${n}» devia ser provisório`);
  }
  assert.equal(ehNomeProvisorio(null), true);
  assert.equal(ehNomeProvisorio(undefined), true);
});

test('NÃO é provisório: nome de gente, mesmo com a DATA de entrada no fim (251 de 264 eram assim em 17/12), CAIXA ALTA, minúsculo, espaço duplo ou telefone junto', () => {
  for (const n of ['Maria', 'JOSÉ SOUZA', 'ana  souza', 'Dr. José', '🙂 Ana', 'Maria 94991234567', 'João da Silva', 'Leandro', 'Leadro Costa', 'Leila Dias',
    'Raimundo Nonato Silva 16/12/26', 'Maria 16/12/26', 'RIBAMAR 16/12/26', 'Ana Souza 8/12/2026', 'Tainara (Vinícius da Silva Moreira) 16/12/26', 'Maria 16/12']) {
    assert.equal(ehNomeProvisorio(n), false, `«${n}» é nome bom e não pode ser sobrescrito`);
  }
});

test('o sufixo de data de entrada do lead: só no FIM, só dia/mês(/ano)', () => {
  assert.equal(semSufixoDeData('Maria  Souza 16/12/26'), 'Maria Souza');
  assert.equal(semSufixoDeData('Maria Souza'), 'Maria Souza');
  assert.equal(semSufixoDeData('Maria 16/12 Souza'), 'Maria 16/12 Souza', 'data no meio não é sufixo');
  assert.equal(semSufixoDeData('Maria 1612'), 'Maria 1612');
});

test('normalizar: Title Case pt-BR, de/da/do/dos/das em minúsculo, um espaço só, sem o que não é letra', () => {
  assert.equal(normalizarNome('JOÃO  DA SILVA'), 'João da Silva');
  assert.equal(normalizarNome('maria DAS dores'), 'Maria das Dores');
  assert.equal(normalizarNome('DE OLIVEIRA'), 'De Oliveira', 'a primeira palavra sempre com inicial maiúscula');
  assert.equal(normalizarNome('ana-clara d\'ávila'), "Ana-Clara D'Ávila");
  assert.equal(normalizarNome('  carlos   eduardo dos santos 😀 '), 'Carlos Eduardo dos Santos');
  assert.equal(normalizarNome('Maria 16/12/26'), 'Maria', 'números e barras saem');
  assert.equal(normalizarNome('1234'), '');
  assert.equal(normalizarNome(''), '');
});

test('nomeParaGravar: o nome dito, normalizado; mesmoNome ignora acento, caixa e espaço', () => {
  assert.equal(nomeParaGravar('Lead 01 16/12/26', 'joão souza'), 'João Souza');
  assert.equal(nomeParaGravar('.', 'MARIA'), 'Maria');
  assert.equal(nomeParaGravar('', 'ana'), 'Ana');
  assert.equal(mesmoNome('João  da Silva', 'joao da silva'), true);
  assert.equal(mesmoNome('João da Silva', 'João Silva'), false);
});

const fala = (content: string, role: 'user' | 'assistant' = 'user', digitado?: string) => ({ role, content, ...(digitado !== undefined ? { digitado } : {}) });

test('lastro do nome: toda palavra do nome foi escrita pelo PACIENTE (sem acento nem maiúscula); invenção e completar sobrenome não passam', () => {
  const falas = [fala('Oi, boa tarde'), fala('Qual o seu nome?', 'assistant'), fala('é para minha filha, Ana Souza Lima')];
  assert.equal(nomeTemLastroNasFalas('Ana Souza', falas), true);
  assert.equal(nomeTemLastroNasFalas('ANA SOUZA LIMA', falas), true);
  assert.equal(nomeTemLastroNasFalas('Ana Maria Souza', falas), false, '«Maria» ninguém escreveu');
  assert.equal(nomeTemLastroNasFalas('Carla', falas), false);
  assert.equal(nomeTemLastroNasFalas('Souza', [fala('Souza', 'assistant')]), false, 'fala da clínica não dá lastro');
  assert.equal(nomeTemLastroNasFalas('João', [fala('joao')]), true);
  assert.equal(nomeTemLastroNasFalas('', falas), false);
  // a leitura de foto/PDF não conta: vale o digitado
  assert.equal(nomeTemLastroNasFalas('Ana Souza', [fala('[imagem do cliente]: Paciente Ana Souza', 'user', '[anexo]')]), false);
});

test('lastro do número (idade): inteiro escrito pelo paciente', () => {
  assert.equal(numeroTemLastroNasFalas(45, [fala('tenho 45 anos')]), true);
  assert.equal(numeroTemLastroNasFalas(45, [fala('moro na rua 450')]), false);
  assert.equal(numeroTemLastroNasFalas(45, [fala('45', 'assistant')]), false);
  assert.equal(numeroTemLastroNasFalas(7, [fala('minha filha tem 7')]), true);
});

test('a rede de segurança do nome: «Lead NN» é trocado pelo nome dito (normalizado); «Raimundo Nonato Silva 16/12/26» + «me chamo Joana» NÃO vira «Joana» (o caso medido); nome bom nunca', () => {
  assert.equal(nomeProvisorio('Lead 01 16/12/26'), true);
  assert.equal(nomeProvisorio('Maria Souza'), false);
  const falas = [fala('Olá'), fala('Como posso te chamar?', 'assistant'), fala('Me chamo ana souza')];
  assert.deepEqual(decidirNomeDoContato({ nomeAtual: 'Lead 01 16/12/26', contatoId: 9, falas }), { grava: true, nome: 'Ana Souza' });
  assert.deepEqual(decidirNomeDoContato({ nomeAtual: 'ANA S.', contatoId: 9, falas }), { grava: false, motivo: 'nome-bom' });
  const joana = [fala('Como posso te chamar?', 'assistant'), fala('Me chamo Joana')];
  assert.deepEqual(decidirNomeDoContato({ nomeAtual: 'Raimundo Nonato Silva 16/12/26', contatoId: 9, falas: joana }), { grava: false, motivo: 'nome-bom' });
  assert.deepEqual(decidirNomeDoContato({ nomeAtual: 'Maria 16/12/26', contatoId: 9, falas: joana }), { grava: false, motivo: 'nome-bom' });
});
