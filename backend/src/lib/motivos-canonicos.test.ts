/**
 * Tabela canônica de motivos de perda (fase 0 do follow-up, 24/12/2026): classe por nome normalizado, o encaixe por unidade de «Sem condições»
 * e a prova de que as listas antigas (que agora saem dela) não mudaram de conteúdo onde o contrato é de terceiros (Sofia, rotina do Kommo, trava de etapa).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOTIVOS_CANONICOS, PADRAO_SEM_CONDICOES_COM_DATA, aniversarioCala, ehNaoPerturbar, roboDeEsperaCala, classeDoMotivo, escadaDePerdidoCala, motivoCanonico, motivosDaClasse, motivosSemLigacoes, normalizarMotivo, roboComercialCala, type ClasseDoMotivo } from './motivos-canonicos.js';

// os módulos abaixo carregam o ambiente (logger/env): só depois de pôr os valores de teste
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';
const { MOTIVOS_MORTOS, ehMotivoMorto } = await import('./motivos-mortos.js');
const { MOTIVOS_SEM_LIGACOES } = await import('./chatwoot-etapa-exige.js');
const { normalizarNome } = await import('./kommo-schema.js');

const DECIDIDOS: Record<ClasseDoMotivo, string[]> = {
  encerra: ['Sem interesse', 'Outra cidade', 'Mora em outra cidade', 'Outra patologia', 'Clicou por engano', 'Informação para terceiro', 'Caso enviado para a franquia', 'Assinou contrato', 'Financeiramente vulnerável', 'Não perturbar', 'Plano de saúde'],
  'precisa-de-gente': ['Bandeira vermelha'],
  'nao-e-paciente': ['Currículo', 'Currículo / Não é paciente', 'Não é paciente', 'Fornecedor/propaganda'],
  tratamento: ['Cancelamento de tratamento'],
  'sem-condicoes': ['Sem condições', 'Sem condições financeiras'],
  frio: ['Lead morto'],
  trabalha: ['Não interagiu', 'Não deu continuidade', 'Achou caro', 'Vai se organizar', 'Decidir com a família', 'Solicitado exames', 'Viajando', 'Horário não encaixa', 'Desmarcou ou faltou e não remarcou', 'Não fechou após a avaliação'],
};

test('cada motivo decidido pelo João (24/12) cai na classe decidida', () => {
  for (const [classe, nomes] of Object.entries(DECIDIDOS)) for (const n of nomes) assert.equal(classeDoMotivo(n), classe, n);
});

test('casa por nome normalizado: sem acento, sem caixa, sem pontuação; variantes de grafia', () => {
  assert.equal(classeDoMotivo('NAOINTERAGIU'), 'trabalha');
  assert.equal(motivoCanonico('NAOINTERAGIU')?.id, 'nao-interagiu');
  assert.equal(motivoCanonico('  não   PERTURBAR ')?.id, 'nao-perturbar');
  assert.equal(motivoCanonico('NAO PERTURBAR')?.id, 'nao-perturbar');
  assert.equal(motivoCanonico('Mora em outra cidade')?.id, 'outra-cidade');
  assert.equal(motivoCanonico('Caso enviado à franquia')?.id, 'caso-enviado-franquia');
  assert.equal(motivoCanonico('Plano de Saúde')?.id, 'plano-de-saude');
  assert.equal(motivoCanonico('Decidir com a familia')?.id, 'decidir-com-a-familia');
  assert.equal(motivoCanonico('Vai viajar')?.id, 'viajando');
  assert.equal(motivoCanonico('Vai se organizar financeiramente')?.id, 'vai-se-organizar');
  assert.equal(motivoCanonico('Sem condições financeira')?.id, 'sem-condicoes'); // grafia da lista de Timbó
  assert.equal(motivoCanonico('Não é paciente (currículo)')?.id, 'curriculo');
});

test('motivo DESCONHECIDO ou vazio mantém o comportamento de antes: trabalha (e motivoCanonico diz null)', () => {
  for (const m of ['Motivo que a clínica inventou', '', '   ', null, undefined]) {
    assert.equal(classeDoMotivo(m), 'trabalha');
    assert.equal(motivoCanonico(m), null);
    assert.equal(roboComercialCala(m), false);
    assert.equal(escadaDePerdidoCala(m), false);
  }
});

test('nenhum nome nem alias se repete (dois motivos com a mesma chave normalizada se sobrescreveriam)', () => {
  const chaves = MOTIVOS_CANONICOS.flatMap((m) => [m.nome, ...(m.aliases ?? [])].map(normalizarNome));
  assert.equal(new Set(chaves).size, chaves.length);
});

test('o robô comercial cala nas classes que encerram, em «sem condições» (padrão) e NÃO em «trabalha»; «frio» só sai da escada 48/96/120 h', () => {
  for (const n of [...DECIDIDOS.encerra, ...DECIDIDOS['precisa-de-gente'], ...DECIDIDOS['nao-e-paciente'], ...DECIDIDOS.tratamento, ...DECIDIDOS['sem-condicoes']]) {
    assert.equal(roboComercialCala(n), true, n);
    assert.equal(escadaDePerdidoCala(n), true, n);
  }
  for (const n of DECIDIDOS.trabalha) {
    assert.equal(roboComercialCala(n), false, n);
    assert.equal(escadaDePerdidoCala(n), false, n);
  }
  assert.equal(roboComercialCala('Lead morto'), false, 'a reativação continua (o toque único em 90 dias é PR futuro)');
  assert.equal(escadaDePerdidoCala('Lead morto'), true);
});

test('encaixe por unidade: «Sem condições» trabalha quando a unidade disser; nada mais muda com a política', () => {
  const t = { semCondicoes: 'trabalha' } as const;
  assert.equal(roboComercialCala('Sem condições', t), false);
  assert.equal(escadaDePerdidoCala('Sem condições financeiras', t), false);
  assert.equal(aniversarioCala('Sem condições', t), false);
  assert.equal(roboComercialCala('Não perturbar', t), true);
  assert.equal(roboComercialCala('Plano de saúde', t), true, 'convênio: a exceção «clínica com texto» NÃO está implementada, só o encaixe');
});

test('aniversário: cala como o comercial, exceto «Cancelamento de tratamento» (sair do tratamento não tira o parabéns: comportamento de antes)', () => {
  assert.equal(aniversarioCala('Não perturbar'), true);
  assert.equal(aniversarioCala('Sem interesse'), true);
  assert.equal(aniversarioCala('Cancelamento de tratamento'), false);
  assert.equal(aniversarioCala('Lead morto'), false);
  assert.equal(aniversarioCala('Achou caro'), false);
});

test('CONTRATOS que não mudam: MOTIVOS_MORTOS (Sofia/rotina/recuperação) = os 11 de sempre + a grafia «à franquia»; «Sem condições» e «Não perturbar» NÃO entram', () => {
  const de_sempre = ['Outra cidade', 'Mora em outra cidade', 'Clicou por engano', 'Outra patologia', 'Plano de Saúde', 'Sem interesse', 'Bandeira vermelha', 'Financeiramente vulnerável', 'Assinou contrato', 'Caso enviado para a franquia', 'Informação para terceiro'].map(normalizarNome);
  assert.deepEqual([...MOTIVOS_MORTOS].sort(), [...de_sempre, normalizarNome('Caso enviado à franquia')].sort());
  assert.equal(ehMotivoMorto('Sem condições financeiras'), false, 'a Sofia segue tratando «Sem condições» como trabalhável (02/10)');
  assert.equal(ehMotivoMorto('Não perturbar'), false);
});

test('CONTRATO da trava de etapa: MOTIVOS_SEM_LIGACOES continua sendo os mesmos 7 (marca `semLigacoes`, não a classe)', () => {
  const sete = ['Não perturbar', 'Currículo', 'Fornecedor/propaganda', 'Clicou por engano', 'Informação para terceiro', 'Caso enviado para a franquia', 'Cancelamento de tratamento'];
  // MESMA ORDEM: a lista entra no JS do navegador (`menu.js`), que os testes de barra-papel e de resolver comparam byte a byte com o de antes
  assert.deepEqual([...MOTIVOS_SEM_LIGACOES], sete);
  assert.deepEqual(motivosSemLigacoes(), sete);
  // «Sem interesse» e «Plano de saúde» calam o robô e AINDA pedem as 3 ligações: classe ≠ dispensa de ligação
  for (const n of ['Sem interesse', 'Plano de saúde', 'Outra cidade']) assert.equal(MOTIVOS_SEM_LIGACOES.includes(n), false, n);
});

test('motivosDaClasse devolve os nomes (para o lado Kommo, depois)', () => {
  assert.deepEqual(motivosDaClasse('precisa-de-gente'), ['Bandeira vermelha']);
  assert.ok(motivosDaClasse('encerra', 'frio').includes('Lead morto'));
});

test('a normalização local é a MESMA do kommo-schema (cópia deliberada para a régua pura não puxar o ambiente)', () => {
  for (const t of ['Não interagiu', 'NAOINTERAGIU', ' Plano de Saúde ', 'Currículo / Não é paciente', 'Fornecedor/propaganda', 'ÇÃO-éíü 12', '']) assert.equal(normalizarMotivo(t), normalizarNome(t), t);
});

test('espera com «Retomar em»: «Sem condições» manda na data ATUAL (padrão do João, 24/12), data velha cala; os que encerram calam mesmo com data; a troca é uma linha', () => {
  assert.equal(PADRAO_SEM_CONDICOES_COM_DATA, 'manda');
  assert.equal(roboDeEsperaCala('Sem condições'), false);
  assert.equal(roboDeEsperaCala('Sem condições financeiras', undefined, true), false);
  assert.equal(roboDeEsperaCala('Sem condições', undefined, false), true, 'data velha: calado');
  for (const n of [...DECIDIDOS.encerra, ...DECIDIDOS['precisa-de-gente'], ...DECIDIDOS['nao-e-paciente'], ...DECIDIDOS.tratamento]) assert.equal(roboDeEsperaCala(n), true, n);
  for (const n of [...DECIDIDOS.trabalha, 'Lead morto']) assert.equal(roboDeEsperaCala(n), false, n);
  assert.equal(roboDeEsperaCala('Sem condições', { semCondicoes: 'cala', semCondicoesComData: 'cala' }), true, 'a troca de uma linha');
  assert.equal(roboDeEsperaCala('Sem condições', { semCondicoes: 'trabalha', semCondicoesComData: 'cala' }), false, '«trabalha» da unidade vence');
  assert.equal(roboComercialCala('Sem condições'), true, 'a reativação e o resto seguem calados: a data NUNCA os libera');
});

test('ehNaoPerturbar reconhece as grafias; o aniversário de «Cancelamento de tratamento» segue saindo', () => {
  assert.equal(ehNaoPerturbar(' não  perturbar '), true);
  assert.equal(ehNaoPerturbar('NAO PERTURBAR'), true);
  assert.equal(ehNaoPerturbar('Sem interesse'), false);
  assert.equal(ehNaoPerturbar(null), false);
  assert.equal(aniversarioCala('Cancelamento de tratamento'), false);
  assert.equal(aniversarioCala('Plano de saúde'), true);
});
