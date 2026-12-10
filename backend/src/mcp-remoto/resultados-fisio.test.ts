/**
 * A conta por fisioterapeuta. Os valores de prova são os de Boituva em 01–29/11/2026, medidos no conector em 30/11/2026:
 *   Wilian: 17 avaliações na agenda = 10 atendidas + 3 não compareceu + 4 desmarcado; 3 protocolos → 30%
 *   Rithielli: 16 = 15 atendidas + 1 não compareceu; 4 protocolos → 26,7%
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chaveDoNome, consultasDaFicha, contarPorFisio, ehAvaliacao, fisioDaAvaliacao, limitesDoMes, mesesDisponiveis, nomeParaMostrar, situacaoDaConsulta, type AgendaDoMes, type ConsultaDaFicha, type TratamentoDoMes } from './resultados-fisio.js';

const WILIAN = 'DR. WILIAN DIAS LEÃO';
const RITHIELLI = 'DRA. RITHIELLI VITORIA SILVA LEITE';

function consultas(fisio: string | null, categoria: string, status: string, idStatus: number, n: number, dia = '2026-11-10'): AgendaDoMes[] {
  return Array.from({ length: n }, () => ({ fisio, categoria, dia, status, idStatus }));
}
const protocolos = (fisio: string | null, n: number, criado = '2026-11-12'): TratamentoDoMes[] => Array.from({ length: n }, () => ({ fisio, criado }));

const ATENDIDO = ['ATENDIDO', 42] as const;
const FALTOU = ['NÃO COMPARECEU', 40] as const;
const DESMARCADO = ['DESMARCADO', 57] as const;

const boituva = () => ({
  agenda: [
    ...consultas(WILIAN, 'AVALIAÇÃO', ...ATENDIDO, 10),
    ...consultas(WILIAN, 'AVALIAÇÃO', ...FALTOU, 3),
    ...consultas(WILIAN, 'AVALIAÇÃO', ...DESMARCADO, 4),
    ...consultas(RITHIELLI, 'AVALIAÇÃO', ...ATENDIDO, 15),
    ...consultas(RITHIELLI, 'AVALIAÇÃO', ...FALTOU, 1),
    // o que NÃO é avaliação não entra: sessão, reavaliação (outra categoria, outro nome), retorno
    ...consultas(WILIAN, 'SESSÃO', ...ATENDIDO, 80),
    ...consultas(WILIAN, 'REAVALIAÇÃO', ...FALTOU, 4),
    ...consultas(RITHIELLI, 'RETORNO', ...ATENDIDO, 2),
  ],
  tratamentos: [...protocolos('WILIAN LEÃO', 3), ...protocolos('RITHIELLI LEITE', 4)],
  inicio: '2026-11-01',
  fim: '2026-11-30',
});

test('Boituva/nov: Wilian 17 avaliações (10 / 3 / 4) e 3 protocolos = 30%; Rithielli 16 (15 / 1) e 4 = 26,7%', () => {
  const r = contarPorFisio(boituva());
  const w = r.linhas.find((l) => l.nome === 'Wilian Dias Leão');
  const ri = r.linhas.find((l) => l.nome === 'Rithielli Vitoria Silva Leite');
  assert.ok(w && ri, 'duas linhas, com o nome completo da agenda e sem DR./DRA.');
  assert.deepEqual(w.avaliacoes, { total: 17, atendidas: 10, naoCompareceu: 3, desmarcado: 4, outras: 0 });
  assert.equal(w.protocolos, 3);
  assert.equal(w.fechamentoPct, 30);
  assert.deepEqual(ri.avaliacoes, { total: 16, atendidas: 15, naoCompareceu: 1, desmarcado: 0, outras: 0 });
  assert.equal(ri.protocolos, 4);
  assert.equal(ri.fechamentoPct, 26.7);
  assert.equal(r.linhas.length, 2, 'o nome do tratamento casou com o da agenda: não nasce linha repetida');
  // o total soma as linhas e a % é do total, não a média das %
  assert.equal(r.total.avaliacoes.total, 33);
  assert.equal(r.total.avaliacoes.atendidas, 25);
  assert.equal(r.total.protocolos, 7);
  assert.equal(r.total.fechamentoPct, 28);
});

test('só «AVALIAÇÃO» conta: REAVALIAÇÃO fica de fora e é dita; o id da categoria não importa (casa pelo nome)', () => {
  const r = contarPorFisio(boituva());
  assert.deepEqual(r.categoriasContadas, ['AVALIAÇÃO']);
  assert.deepEqual(r.categoriasDeFora, { 'REAVALIAÇÃO': 4 });
  assert.equal(ehAvaliacao('AVALIAÇÃO'), true);
  assert.equal(ehAvaliacao('Avaliacao '), true);
  assert.equal(ehAvaliacao('REAVALIAÇÃO'), false);
  assert.equal(ehAvaliacao('SESSÃO'), false);
  assert.equal(ehAvaliacao(null), false);
});

test('o nome vem diferente nas duas fontes: DR./DRA., acento, caixa, espaço e nome do meio não separam a mesma pessoa', () => {
  assert.equal(chaveDoNome('DR. WILIAN DIAS LEÃO'), chaveDoNome('WILIAN LEÃO'));
  assert.equal(chaveDoNome('DRA. RITHIELLI VITORIA SILVA LEITE'), chaveDoNome('RITHIELLI LEITE'));
  assert.equal(chaveDoNome('DRA. ISABELE APARECIDA MORAIS SANCHES  '), chaveDoNome('ISABELE SANCHES'));
  assert.equal(chaveDoNome('DRA. KATHLEEN CRISTINA DOS REIS'), chaveDoNome('KATHLEEN REIS'));
  assert.equal(chaveDoNome('Dra. Júlia Borgonovi Caravita'), chaveDoNome('JULIA CARAVITA'));
  assert.equal(chaveDoNome('Dr Wilian Leao'), 'wilian leao');
  assert.equal(chaveDoNome('ANA DA SILVA'), 'ana silva', 'partícula não é último nome');
  assert.equal(chaveDoNome(''), '');
  assert.equal(chaveDoNome(null), '');
  // pessoas diferentes não se misturam
  assert.notEqual(chaveDoNome('LAURA VIEIRA'), chaveDoNome('KATHLEEN REIS'));
  assert.notEqual(chaveDoNome('WILIAN LEÃO'), chaveDoNome('RITHIELLI LEITE'));
});

test('como o nome aparece: sem DR./DRA., sem espaço sobrando, inicial maiúscula e partícula minúscula', () => {
  assert.equal(nomeParaMostrar('DR. WILIAN DIAS LEÃO'), 'Wilian Dias Leão');
  assert.equal(nomeParaMostrar('DRA. KATHLEEN CRISTINA DOS REIS'), 'Kathleen Cristina dos Reis');
  assert.equal(nomeParaMostrar('DRA. ISABELE APARECIDA MORAIS SANCHES  '), 'Isabele Aparecida Morais Sanches');
  assert.equal(nomeParaMostrar('WILIAN LEÃO'), 'Wilian Leão');
});

test('nome que não casa aparece em linha própria — nunca some da conta', () => {
  const r = contarPorFisio({
    agenda: consultas(WILIAN, 'AVALIAÇÃO', ...ATENDIDO, 5),
    tratamentos: [...protocolos('WILIAN LEÃO', 2), ...protocolos('CARLOS EDUARDO MOTA', 1), ...protocolos(null, 1), ...protocolos('', 1)],
    inicio: '2026-11-01',
    fim: '2026-11-30',
  });
  const carlos = r.linhas.find((l) => l.nome === 'Carlos Eduardo Mota');
  assert.ok(carlos);
  assert.equal(carlos.protocolos, 1);
  assert.equal(carlos.soProtocolo, true);
  assert.equal(carlos.fechamentoPct, null, 'sem avaliação atendida não há % (e não divide por zero)');
  const sem = r.linhas.find((l) => l.semNome);
  assert.ok(sem);
  assert.equal(sem.nome, 'Sem nome na franquia');
  assert.equal(sem.protocolos, 2, 'null e vazio caem na mesma linha');
  assert.equal(r.linhas.at(-1)?.semNome, true, '«sem nome» fica por último');
  // nenhum protocolo se perdeu: 2 + 1 + 2 = 5
  assert.equal(r.total.protocolos, 5);
  assert.equal(r.total.avaliacoes.total, 5);
});

test('avaliação sem fisioterapeuta na agenda também não some', () => {
  const r = contarPorFisio({ agenda: [...consultas(null, 'AVALIAÇÃO', ...ATENDIDO, 2), ...consultas(WILIAN, 'AVALIAÇÃO', ...ATENDIDO, 1)], tratamentos: [], inicio: '2026-11-01', fim: '2026-11-30' });
  assert.equal(r.total.avaliacoes.total, 3);
  assert.equal(r.linhas.find((l) => l.semNome)?.avaliacoes.atendidas, 2);
});

test('nome de uma palavra só no tratamento casa com a única fisio da agenda que começa assim; com duas, fica à parte', () => {
  const umaSo = contarPorFisio({ agenda: consultas(WILIAN, 'AVALIAÇÃO', ...ATENDIDO, 4), tratamentos: protocolos('WILIAN', 1), inicio: '2026-11-01', fim: '2026-11-30' });
  assert.equal(umaSo.linhas.length, 1);
  assert.equal(umaSo.linhas[0]?.protocolos, 1);
  const duas = contarPorFisio({
    agenda: [...consultas('DR. WILIAN DIAS LEÃO', 'AVALIAÇÃO', ...ATENDIDO, 4), ...consultas('DR. WILIAN SOUZA', 'AVALIAÇÃO', ...ATENDIDO, 4)],
    tratamentos: protocolos('WILIAN', 1),
    inicio: '2026-11-01',
    fim: '2026-11-30',
  });
  assert.equal(duas.linhas.length, 3, 'não adivinha de qual Wilian é o protocolo');
  assert.equal(duas.linhas.find((l) => l.nome === 'Wilian')?.protocolos, 1);
});

test('só conta o que é do mês: consulta e protocolo de outro mês ficam de fora', () => {
  const r = contarPorFisio({
    agenda: [...consultas(WILIAN, 'AVALIAÇÃO', ...ATENDIDO, 2, '2026-10-31'), ...consultas(WILIAN, 'AVALIAÇÃO', ...ATENDIDO, 3, '2026-11-01'), ...consultas(WILIAN, 'AVALIAÇÃO', ...ATENDIDO, 1, '2026-12-01')],
    tratamentos: [...protocolos('WILIAN LEÃO', 1, '2026-10-31'), ...protocolos('WILIAN LEÃO', 2, '2026-11-30'), ...protocolos('WILIAN LEÃO', 1, '2026-12-01')],
    inicio: '2026-11-01',
    fim: '2026-11-30',
  });
  assert.equal(r.total.avaliacoes.total, 3);
  assert.equal(r.total.protocolos, 2);
});

test('situação da consulta: «Não compareceu» nunca vira atendida; remarcada e a vir ficam em «outras»', () => {
  assert.equal(situacaoDaConsulta({ status: 'ATENDIDO', idStatus: 42 }), 'atendida');
  assert.equal(situacaoDaConsulta({ status: 'Atendido' }), 'atendida');
  assert.equal(situacaoDaConsulta({ status: 'NÃO COMPARECEU', idStatus: 40 }), 'naoCompareceu');
  assert.equal(situacaoDaConsulta({ status: 'Nao compareceu' }), 'naoCompareceu');
  assert.equal(situacaoDaConsulta({ status: 'DESMARCADO', idStatus: 57 }), 'desmarcado');
  assert.equal(situacaoDaConsulta({ status: 'REMARCADO', idStatus: 41 }), 'outra');
  assert.equal(situacaoDaConsulta({ status: 'AGENDADO', idStatus: 37 }), 'outra');
  assert.equal(situacaoDaConsulta({ status: 'CONFIRMADO', idStatus: 38 }), 'outra');
  const r = contarPorFisio({
    agenda: [...consultas(WILIAN, 'AVALIAÇÃO', 'AGENDADO', 37, 2), ...consultas(WILIAN, 'AVALIAÇÃO', 'REMARCADO', 41, 1), ...consultas(WILIAN, 'AVALIAÇÃO', ...ATENDIDO, 1)],
    tratamentos: [],
    inicio: '2026-11-01',
    fim: '2026-11-30',
  });
  assert.deepEqual(r.total.avaliacoes, { total: 4, atendidas: 1, naoCompareceu: 0, desmarcado: 0, outras: 3 });
});

test('duas fisioterapeutas com o mesmo primeiro e último nome viram uma linha, mas a tela é avisada (e a forma curta do mesmo nome não dispara aviso)', () => {
  const colide = contarPorFisio({
    agenda: [...consultas('DRA. ANA PAULA SILVA', 'AVALIAÇÃO', ...ATENDIDO, 3), ...consultas('DRA. ANA CLARA SILVA', 'AVALIAÇÃO', ...ATENDIDO, 2)],
    tratamentos: protocolos('ANA SILVA', 1),
    inicio: '2026-11-01',
    fim: '2026-11-30',
  });
  assert.equal(colide.linhas.length, 1, 'a chave é a mesma: somou');
  assert.equal(colide.linhas[0]?.avaliacoes.total, 5);
  assert.equal(colide.linhasComNomeAmbiguo.length, 1);
  assert.deepEqual(contarPorFisio(boituva()).linhasComNomeAmbiguo, [], 'WILIAN LEÃO é a forma curta de DR. WILIAN DIAS LEÃO: sem alarme falso');
});

test('o título sai do nome mostrado, qualquer que seja (DR., DRA., DOUTORA, FISIO., FISIOTERAPEUTA, PROF.)', () => {
  assert.equal(nomeParaMostrar('FISIOTERAPEUTA MARIA SILVA'), 'Maria Silva');
  assert.equal(nomeParaMostrar('DOUTORA MARIA SILVA'), 'Maria Silva');
  assert.equal(nomeParaMostrar('Fisio. Maria Silva'), 'Maria Silva');
  assert.equal(nomeParaMostrar('Dr. Prof. João Souza'), 'João Souza');
  assert.equal(nomeParaMostrar('DRAGO SOUZA'), 'Drago Souza', 'não confunde um nome que começa com as mesmas letras');
});

test('«DRÁUZIO» não é título: a letra acentuada não pode fazer o «DR» do começo parecer uma palavra (virava «Áuzio»)', () => {
  assert.equal(nomeParaMostrar('DRÁUZIO VARELLA'), 'Dráuzio Varella');
  assert.equal(nomeParaMostrar('DR. DRÁUZIO VARELLA'), 'Dráuzio Varella');
  assert.equal(nomeParaMostrar('DRA.MARIA SILVA'), 'Maria Silva', 'título colado no nome');
  assert.equal(nomeParaMostrar('Dr Wilian'), 'Wilian');
  assert.equal(nomeParaMostrar('DR.'), 'Dr.', 'só o título: não apaga o nome inteiro');
  assert.equal(chaveDoNome('DRÁUZIO VARELLA'), 'drauzio varella');
  assert.equal(chaveDoNome('DR. DRÁUZIO VARELLA'), chaveDoNome('DRÁUZIO VARELLA'));
  const r = contarPorFisio({ agenda: consultas('DR. DRÁUZIO VARELLA', 'AVALIAÇÃO', ...ATENDIDO, 2), tratamentos: protocolos('DRÁUZIO VARELLA', 1), inicio: '2026-11-01', fim: '2026-11-30' });
  assert.equal(r.linhas.length, 1);
  assert.equal(r.linhas[0]?.nome, 'Dráuzio Varella');
});

test('mês vazio: sem linhas, sem divisão por zero', () => {
  const r = contarPorFisio({ agenda: [], tratamentos: [], inicio: '2026-11-01', fim: '2026-11-30' });
  assert.deepEqual(r.linhas, []);
  assert.equal(r.total.fechamentoPct, null);
});

test('os meses oferecidos: o corrente e os 4 anteriores, virando o ano; e os limites do mês', () => {
  assert.deepEqual(mesesDisponiveis('2026-11-30'), ['2026-11', '2026-10', '2026-09', '2026-08', '2026-07']);
  assert.deepEqual(mesesDisponiveis('2027-02-03'), ['2027-02', '2027-01', '2026-12', '2026-11', '2026-10']);
  assert.deepEqual(limitesDoMes('2026-11'), { inicio: '2026-11-01', fim: '2026-11-30' });
  assert.deepEqual(limitesDoMes('2028-02'), { inicio: '2028-02-01', fim: '2028-02-29' });
  assert.deepEqual(limitesDoMes('2026-12'), { inicio: '2026-12-01', fim: '2026-12-31' });
});

// ───────────── protocolo na conta de quem AVALIOU (10/12/2026, Capivari) ─────────────

const ficha = (categoria: string, dia: string, fisio: string | null, status = 'ATENDIDO', idStatus = 42): ConsultaDaFicha => ({ categoria, quando: `${dia}T10:00:00`, fisio, status, idStatus });
const ISABELE = 'ISABELE SANCHES';
const JULIA = 'JULIA CARAVITA';

test('fisioDaAvaliacao: a ÚLTIMA avaliação atendida até o dia da criação (mesmo dia conta); sessão, não atendida e avaliação depois da criação são ignoradas', () => {
  // Marlene: avaliação atendida 09/10 com a Isabele, tratamento criado 07/12
  assert.equal(fisioDaAvaliacao([ficha('AVALIAÇÃO', '2026-10-09', ISABELE)], '2026-12-07'), ISABELE);
  // Carlos: avaliação 29/10 com a Julia; a 1ª sessão (8/12, com a Isabele) não é avaliação
  assert.equal(fisioDaAvaliacao([ficha('AVALIAÇÃO', '2026-10-29', JULIA), ficha('SESSÃO', '2026-12-08', ISABELE)], '2026-12-03'), JULIA);
  // sem avaliação atendida: ninguém diz (vale o cadastro)
  assert.equal(fisioDaAvaliacao([ficha('SESSÃO', '2026-12-01', ISABELE), ficha('REAVALIAÇÃO', '2026-11-20', ISABELE)], '2026-12-07'), null);
  assert.equal(fisioDaAvaliacao([], '2026-12-07'), null);
  // avaliação desmarcada, que faltou ou só agendada não vale
  assert.equal(fisioDaAvaliacao([ficha('AVALIAÇÃO', '2026-12-01', ISABELE, 'DESMARCADO', 57), ficha('AVALIAÇÃO', '2026-11-25', ISABELE, 'NÃO COMPARECEU', 40), ficha('AVALIAÇÃO', '2026-11-20', ISABELE, 'AGENDADO', 37)], '2026-12-07'), null);
  // depois da criação do tratamento: ignorada; no mesmo dia: vale
  assert.equal(fisioDaAvaliacao([ficha('AVALIAÇÃO', '2026-12-08', ISABELE)], '2026-12-07'), null);
  assert.equal(fisioDaAvaliacao([ficha('AVALIAÇÃO', '2026-12-07', ISABELE)], '2026-12-07'), ISABELE);
  // duas atendidas com fisios diferentes: a mais recente até a criação, na ordem que vier
  const duas = [ficha('AVALIAÇÃO', '2026-09-01', JULIA), ficha('AVALIAÇÃO', '2026-11-01', ISABELE), ficha('AVALIAÇÃO', '2026-12-20', JULIA)];
  assert.equal(fisioDaAvaliacao(duas, '2026-12-07'), ISABELE);
  assert.equal(fisioDaAvaliacao([...duas].reverse(), '2026-12-07'), ISABELE);
  // a última avaliação veio sem o nome da fisio: não adivinha com a anterior, cai no cadastro
  assert.equal(fisioDaAvaliacao([ficha('AVALIAÇÃO', '2026-09-01', JULIA), ficha('AVALIAÇÃO', '2026-11-01', null)], '2026-12-07'), null);
});

test('consultasDaFicha: lê a ficha como a franquia manda (`category`, data em UTC) e ignora o que não se entende', () => {
  const r = consultasDaFicha(
    {
      schedules: [
        { category: 'AVALIAÇÃO', dateAttendance: '2026-10-09T13:00:00Z', physicalTherapist: ISABELE, idStatus: 42, statusName: 'ATENDIDO' },
        { categoryName: 'SESSÃO', dateAttendance: '2026-12-09T02:30:00Z', physicalTherapist: JULIA, idStatus: 42, statusName: 'ATENDIDO' }, // 23:30 do dia 8 em São Paulo
        { category: 'AVALIAÇÃO', physicalTherapist: JULIA }, // sem data
        null,
      ],
    },
    'America/Sao_Paulo',
  );
  assert.deepEqual(r.map((c) => [c.categoria, c.quando, c.fisio, c.idStatus]), [['AVALIAÇÃO', '2026-10-09T10:00:00', ISABELE, 42], ['SESSÃO', '2026-12-08T23:30:00', JULIA, 42]]);
  assert.deepEqual(consultasDaFicha(null, 'America/Sao_Paulo'), []);
  assert.deepEqual(consultasDaFicha({ schedules: 'x' }, 'America/Sao_Paulo'), []);
});

test('contarPorFisio: o protocolo cai na fisio que `resultados.ts` resolveu, e `protocolosPorOrigem` mostra de onde veio', () => {
  const r = contarPorFisio({
    agenda: [...consultas(ISABELE, 'AVALIAÇÃO', ...ATENDIDO, 2, '2026-12-02'), ...consultas(JULIA, 'AVALIAÇÃO', ...ATENDIDO, 1, '2026-12-03')],
    tratamentos: [
      { fisio: ISABELE, fisioDoCadastro: JULIA, origem: 'avaliacao', criado: '2026-12-07' },
      { fisio: ISABELE, fisioDoCadastro: ISABELE, origem: 'cadastro', criado: '2026-12-02' },
      { fisio: JULIA, criado: '2026-12-03' }, // nunca resolvido: vale o cadastro
    ],
    inicio: '2026-12-01',
    fim: '2026-12-31',
  });
  assert.equal(r.linhas.find((l) => l.nome === 'Isabele Sanches')?.protocolos, 2);
  assert.equal(r.linhas.find((l) => l.nome === 'Julia Caravita')?.protocolos, 1);
  assert.deepEqual(r.protocolosPorOrigem, { avaliacao: 1, cadastro: 2 });
});
