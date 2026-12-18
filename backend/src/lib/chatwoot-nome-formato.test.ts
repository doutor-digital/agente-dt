/**
 * O nome do paciente no contato: o que é provisório, como o nome é escrito ao gravar e o lastro contra o que o paciente escreveu.
 * Os nomes abaixo são FICTÍCIOS; os formatos («Lead 01 16/12/26», «RIBAMAR 16/12/26») são os medidos na auditoria de 17/12/2026 (Parauapebas, 30 dias).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ehNomeProvisorio, mesmoNome, nomeParaGravar, nomeTemLastroNasFalas, normalizarNome, numeroTemLastroNasFalas, queixaTemLastroNasFalas, semSufixoDeData, } from './chatwoot-nome-formato.js';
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

// Os 3 pares REAIS gravados em produção desde 17/12 (conversas 3118, 3109 e 3108 da conta 1): queixa gravada × o que o paciente digitou. Todos fiéis, todos têm de passar (Codex pós-mescla 18/12).
const doPac = (...t: string[]) => t.map((content) => ({ role: 'user' as const, content }));
const PARES_REAIS: Array<[number, string, string[]]> = [
  [3118, 'dor lombar com ciática há 30 dias', ['Dor na lombar e no nervo ciático', 'Sim , a uns 30 dias', 'Tirando o sono , atrapalhando no trabalho']],
  [3109, 'dor nas costas irradiando para as pernas', ['Doris na costa nas pernas', 'Já um bom tempo já fis ressonância e o médico disse que e ernia de disco e bico de papagaio']],
  [3108, 'dor na coluna subindo até o pescoço, muito tempo, remédio não faz efeito', ['Coluna subindo para o pescoço', 'Nem remédio faz efeito mais', 'Muita dores']],
];

test('lastro da queixa: os 3 resumos reais de produção (3118, 3109, 3108) passam', () => {
  for (const [conversa, queixa, falas] of PARES_REAIS) assert.equal(queixaTemLastroNasFalas(queixa, doPac(...falas)), true, `conversa ${conversa}`);
});

test('lastro da queixa: queixa inventada, só palavra vazia, fala do assistente ou anexo NÃO dão lastro', () => {
  const lombar = doPac(...PARES_REAIS[0]![2]);
  assert.equal(queixaTemLastroNasFalas('dor no joelho esquerdo há 2 meses', lombar), false, 'joelho não foi dito');
  assert.equal(queixaTemLastroNasFalas('dor forte há muito tempo', lombar), false, 'só palavras vazias');
  assert.equal(queixaTemLastroNasFalas('dor', lombar), false);
  assert.equal(queixaTemLastroNasFalas('dor lombar', []), false, 'sem falas');
  // a Sofia dizendo «lombar» não é o paciente dizendo
  assert.equal(queixaTemLastroNasFalas('dor lombar', [{ role: 'assistant', content: 'Sente dor lombar?' }, { role: 'user', content: 'sim' }]), false);
  // parte do corpo curta («pé», «mão») vale pela palavra inteira; «direito/esquerdo» sozinho não prova nada
  assert.equal(queixaTemLastroNasFalas('dor no pé', doPac('Sinto dor no pé há 2 semanas')), true);
  assert.equal(queixaTemLastroNasFalas('dor na mão direita', doPac('minha mão formiga')), true);
  assert.equal(queixaTemLastroNasFalas('dor no pé', doPac('Dor na lombar')), false);
  assert.equal(queixaTemLastroNasFalas('dor no pé', doPac('dor na perna')), false, '«pé» não casa por prefixo com «perna»');
  assert.equal(queixaTemLastroNasFalas('dor no joelho direito', doPac('dor no ombro direito')), false);
  // sem acento, maiúscula e radical (ciática ~ ciático, costas ~ costa)
  assert.equal(queixaTemLastroNasFalas('CIÁTICA', doPac('tenho ciatico')), true);
  assert.equal(queixaTemLastroNasFalas('dedos dormentes', doPac('formigamento no dedo')), true);
  // palavra curta de outra coisa não casa por prefixo («perna» ≠ «pernoite»? radical de 5: «perno» ≠ «perna»)
  assert.equal(queixaTemLastroNasFalas('dor na perna', doPac('dormi no pernoite')), false);
});
