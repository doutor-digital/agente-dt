/**
 * O nome do paciente no contato: o que é provisório, como o nome é escrito ao gravar e o lastro contra o que o paciente escreveu.
 * Os nomes abaixo são FICTÍCIOS; os formatos («Lead 01 16/12/26», «RIBAMAR 16/12/26») são os medidos na auditoria de 17/12/2026 (Parauapebas, 30 dias).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ehNomeProvisorio, mesmoNome, nomeParaGravar, nomeTemLastroNasFalas, normalizarNome, numeroTemLastroNasFalas, semSufixoDeData, temSufixoDeData } from './chatwoot-nome-formato.js';
import { decidirNomeDoContato, nomeProvisorio } from './chatwoot-nome-do-paciente.js';

test('provisório: vazio, sem letra, «Lead NN», sufixo de data, «Paciente WhatsApp (final …)» e placeholder', () => {
  for (const n of ['', '   ', '.', '🙂', '5594999990000', '+55 94 99999-0000', 'Lead 01', 'lead 01', 'LEAD 7', 'Lead 01 16/12/26', 'lead 09/11/26', 'Lead sem nome', 'Lead nº 3', 'Paciente WhatsApp (final 1234)', 'Sem nome', 'Desconhecido', 'Paciente', 'Contato', 'Maria 16/12/26', 'RIBAMAR 16/12/26', 'Ana Souza 8/12/2026', 'Tainara (Vinícius Moreira) 16/12/26', 'Maria 16/12']) {
    assert.equal(ehNomeProvisorio(n), true, `«${n}» devia ser provisório`);
  }
  assert.equal(ehNomeProvisorio(null), true);
  assert.equal(ehNomeProvisorio(undefined), true);
});

test('NÃO é provisório: nome com letra, mesmo CAIXA ALTA, minúsculo, espaço duplo ou com telefone junto (pode ser a equipe que digitou)', () => {
  for (const n of ['Maria', 'JOSÉ SOUZA', 'ana  souza', 'Dr. José', '🙂 Ana', 'Maria 94991234567', 'João da Silva', 'Leandro', 'Leadro Costa', 'Leila Dias']) {
    assert.equal(ehNomeProvisorio(n), false, `«${n}» é nome bom e não pode ser sobrescrito`);
  }
});

test('o sufixo de data de entrada do lead: só no FIM, só dia/mês(/ano)', () => {
  assert.equal(semSufixoDeData('Maria  Souza 16/12/26'), 'Maria Souza');
  assert.equal(semSufixoDeData('Maria Souza'), 'Maria Souza');
  assert.equal(temSufixoDeData('Maria 16/12/2026'), true);
  assert.equal(temSufixoDeData('Maria 16/12 Souza'), false, 'data no meio não é sufixo');
  assert.equal(temSufixoDeData('Maria 1612'), false);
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

test('nomeParaGravar: grava o dito normalizado; nome provisório mais completo NÃO encolhe e perde a data', () => {
  assert.equal(nomeParaGravar('Lead 01 16/12/26', 'joão souza'), 'João Souza');
  assert.equal(nomeParaGravar('.', 'MARIA'), 'Maria');
  assert.equal(nomeParaGravar('', 'ana'), 'Ana');
  // o contato já era «Ana Souza 16/12/26» e o paciente disse só «Ana»: fica «Ana Souza» (sem a data), nunca «Ana»
  assert.equal(nomeParaGravar('Ana Souza 16/12/26', 'Ana'), 'Ana Souza');
  assert.equal(nomeParaGravar('ANA SOUZA 16/12/26', 'ana'), 'Ana Souza');
  // outro primeiro nome (a mãe escreve, o paciente é outro): vale o dito
  assert.equal(nomeParaGravar('Ana Souza 16/12/26', 'Pedro'), 'Pedro');
  // o dito é mais completo: vale o dito
  assert.equal(nomeParaGravar('Ana 16/12/26', 'Ana Maria Souza'), 'Ana Maria Souza');
  // o mesmo primeiro nome mas sobrenome diferente: não é «mais completo», vale o dito
  assert.equal(nomeParaGravar('Ana Souza 16/12/26', 'Ana Lima'), 'Ana Lima');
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

test('o nomeProvisorio da Sofia (rede de segurança) agora vê o nome com data e «Lead NN»; e a decisão grava normalizado e sem encolher', () => {
  assert.equal(nomeProvisorio('Lead 01 16/12/26'), true);
  assert.equal(nomeProvisorio('Maria Souza'), false);
  const falas = [fala('Olá'), fala('Como posso te chamar?', 'assistant'), fala('Me chamo ana souza')];
  const d = decidirNomeDoContato({ nomeAtual: 'Lead 01 16/12/26', contatoId: 9, falas });
  assert.deepEqual(d, { grava: true, nome: 'Ana Souza' });
  // nome bom da equipe: nunca
  assert.deepEqual(decidirNomeDoContato({ nomeAtual: 'ANA S.', contatoId: 9, falas }), { grava: false, motivo: 'nome-bom' });
  // «Ana Souza 16/12/26» + o paciente disse «Ana»: sai «Ana Souza»
  const so = [fala('Como posso te chamar?', 'assistant'), fala('Me chamo Ana')];
  assert.deepEqual(decidirNomeDoContato({ nomeAtual: 'ana souza 16/12/26', contatoId: 9, falas: so }), { grava: true, nome: 'Ana Souza' });
});
