/**
 * A lógica da «Visão da rede»: decodificar a resposta compacta, as três origens (banco / .env / padrão), papel vencido × sem data, as janelas
 * «hoje» e «7 dias», os filtros e o que a tela conta quando as contas auxiliares estão escondidas ou à mostra.
 * Roda com `node --experimental-strip-types --test src/lib/*.test.ts` (CI: job «frontend»). Não entra no `tsc -b` (ver tsconfig.app.json).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SEM_FILTROS,
  avisoDeAuxiliares,
  celulasVisiveis,
  decodificar,
  haQuanto,
  modoParaUnidade,
  mudouNaJanela,
  ordenarLista,
  papelSemData,
  papelVencido,
  passa,
  placarDaRede,
  primeiraFrase,
  resumoDe,
  rotuloDaCelula,
  rotuloDaOrigem,
  type AutomacaoRede,
  type CelulaRede,
} from './automacoes-rede-logica.ts';

// «agora» = 09/12/2026 15:00 em Brasília (18:00Z)
const AGORA = Date.parse('2026-12-09T18:00:00Z');
const h = (n: number) => new Date(AGORA - n * 3_600_000).toISOString();

const unidades = [
  { id: '1', slug: 'doutor-hernia-serra', nome: 'Doutor Hérnia Serra', tipo: 'clinica' as const },
  { id: '2', slug: 'doutor-hernia-caxias', nome: 'Doutor Hérnia Caxias', tipo: 'clinica' as const },
  { id: '3', slug: 'serra-resgate', nome: 'Serra resgate', tipo: 'auxiliar' as const },
];
const catalogo = (id: string, risco = 'escreve-campo') => ({ id, nome: `Chave ${id}`, resumo: `Resumo da chave ${id}.`, oQueFaz: `Faz ${id}. Depois mais coisa.`, pegadinha: null, risco, temSeco: true, exigeSecoAntes: false, quandoVazio: 'desligado' as const });

/** Três automações × três unidades, uma de cada caso. */
function visaoDeExemplo() {
  return decodificar({
    geradoEm: new Date(AGORA).toISOString(),
    unidades,
    automacoes: [catalogo('a'), catalogo('b', 'manda-mensagem'), catalogo('c')],
    estados: [
      ['sb', 'sp', 'sp'], // a: Serra no papel com data (banco); Caxias e a conta auxiliar no papel por padrão
      ['la', 'lb', 'dp'], // b: Serra ligada pelo .env; Caxias ligada pela tela; auxiliar desligada
      ['db', 'df', 'sb'], // c: Serra desligada pela tela; Caxias fora por regra do código; auxiliar no papel (com data)
    ],
    mudancas: [
      { a: 0, u: 0, por: 'joao@exemplo.test', em: h(30) }, // a × Serra: há 30 h → vencido
      { a: 1, u: 1, por: 'ana@exemplo.test', em: h(2) }, // b × Caxias: há 2 h → hoje
      { a: 2, u: 0, por: 'joao@exemplo.test', em: h(1) }, // c × Serra: há 1 h
      { a: 2, u: 2, por: 'ana@exemplo.test', em: h(100) }, // c × auxiliar: papel há 4 dias
    ],
  });
}
const por = (l: AutomacaoRede[], id: string) => l.find((a) => a.id === id)!;
const cel = (a: AutomacaoRede, slug: string) => a.porUnidade.find((c) => c.slug === slug)!;

test('decodificar: estado e ORIGEM de cada célula, e autor/data só onde a origem é «banco»', () => {
  const v = visaoDeExemplo();
  assert.equal(v.length, 3);
  const a = por(v, 'a');
  assert.deepEqual(
    a.porUnidade.map((c) => [c.estado, c.origem, c.atualizadoEm !== null]),
    [['seco', 'banco', true], ['seco', 'padrao', false], ['seco', 'padrao', false]],
  );
  assert.equal(cel(a, 'doutor-hernia-serra').atualizadoPor, 'joao@exemplo.test');
  const b = por(v, 'b');
  assert.equal(cel(b, 'doutor-hernia-serra').origem, 'ambiente');
  assert.equal(cel(b, 'doutor-hernia-serra').atualizadoEm, null);
  assert.equal(cel(por(v, 'c'), 'doutor-hernia-caxias').origem, 'fora');
  assert.equal(cel(por(v, 'a'), 'serra-resgate').tipo, 'auxiliar');
});

test('decodificar: código desconhecido ou ausente vira «desligado / padrão» (lado seguro), nunca quebra', () => {
  const v = decodificar({ geradoEm: '', unidades, automacoes: [catalogo('x')], estados: [['zz', '']], mudancas: [] });
  assert.deepEqual(v[0]!.porUnidade.map((c) => [c.estado, c.origem]), [['desligado', 'padrao'], ['desligado', 'padrao'], ['desligado', 'padrao']]);
});

test('rótulo da origem: «pelo .env do servidor» ≠ «padrão do catálogo» (a chave ligada pelo .env não pode parecer padrão do catálogo)', () => {
  assert.equal(rotuloDaOrigem('ambiente'), 'pelo .env do servidor');
  assert.equal(rotuloDaOrigem('padrao'), 'padrão do catálogo');
  assert.equal(rotuloDaOrigem('fora'), 'fora (regra do código)');
  assert.equal(rotuloDaOrigem('banco'), null);
});

test('papel VENCIDO (com data, > 1 dia) e papel SEM DATA são coisas diferentes e nunca se misturam', () => {
  const a = por(visaoDeExemplo(), 'a');
  const serra = cel(a, 'doutor-hernia-serra');
  const caxias = cel(a, 'doutor-hernia-caxias');
  assert.equal(papelVencido(serra, AGORA), true); // há 30 h
  assert.equal(papelSemData(serra), false);
  assert.equal(papelVencido(caxias, AGORA), false); // sem data não é «vencido»
  assert.equal(papelSemData(caxias), true);
  // limite: 23 h não vence, 25 h vence; ligada nunca é papel vencido
  const mk = (estado: CelulaRede['estado'], em: string | null): CelulaRede => ({ slug: 'x', tipo: 'clinica', estado, origem: em ? 'banco' : 'padrao', atualizadoPor: null, atualizadoEm: em });
  assert.equal(papelVencido(mk('seco', h(23)), AGORA), false);
  assert.equal(papelVencido(mk('seco', h(25)), AGORA), true);
  assert.equal(papelVencido(mk('ligado', h(500)), AGORA), false);
  assert.equal(papelSemData(mk('ligado', null)), false);
});

test('janelas: «hoje» é o dia de Brasília (23h50 de ontem não é hoje, mesmo a 15 min de distância) e «7 dias» corta em 7×24 h', () => {
  const mk = (em: string): CelulaRede => ({ slug: 'x', tipo: 'clinica', estado: 'ligado', origem: 'banco', atualizadoPor: null, atualizadoEm: em });
  const mudouHoje = (c: CelulaRede, agora: number) => mudouNaJanela(c, 'hoje', agora);
  const meiaNoiteBrasilia = Date.parse('2026-12-10T03:05:00Z'); // 00:05 de 10/12 em Brasília
  assert.equal(mudouHoje(mk('2026-12-10T02:50:00Z'), meiaNoiteBrasilia), false); // 23:50 de 09/12 em Brasília
  assert.equal(mudouHoje(mk('2026-12-10T03:01:00Z'), meiaNoiteBrasilia), true);
  assert.equal(mudouNaJanela(mk(h(0.5)), '7d', AGORA), true);
  assert.equal(mudouNaJanela(mk(h(24 * 7 - 1)), '7d', AGORA), true);
  assert.equal(mudouNaJanela(mk(h(24 * 7 + 1)), '7d', AGORA), false);
  assert.equal(mudouNaJanela({ ...mk(h(1)), atualizadoEm: null }, 'hoje', AGORA), false); // sem data não «mudou»
});

test('contas auxiliares escondidas: só as clínicas entram no resumo, no placar e nos avisos; à mostra, entram (e voltam sempre separáveis por `tipo`)', () => {
  const v = visaoDeExemplo();
  const c = por(v, 'c');
  // Caxias está «fora» em «c»: não é «desligada», é «não se aplica» (contá-la como desligada escondia que a chave nunca liga ali)
  assert.deepEqual(resumoDe(celulasVisiveis(c, false)), { ligado: 0, seco: 0, desligado: 1, naoSeAplica: 1 });
  assert.deepEqual(resumoDe(celulasVisiveis(c, true)), { ligado: 0, seco: 1, desligado: 1, naoSeAplica: 1 });
  const so = placarDaRede(v, AGORA, false);
  const com = placarDaRede(v, AGORA, true);
  // clínicas: papel em «a» (Serra vencida + Caxias sem data); «c» só tem papel na conta auxiliar
  assert.deepEqual([so.papel, so.vencidas, so.vencidasCelulas, so.semData, so.semDataCelulas], [1, 1, 1, 1, 1]);
  assert.deepEqual([com.papel, com.vencidas, com.vencidasCelulas, com.semData, com.semDataCelulas], [2, 2, 2, 1, 2]);
  assert.equal(so.ligadas, 1);
  assert.equal(so.hoje, 2); // b × Caxias (2 h) e c × Serra (1 h)
  assert.equal(so.mensagem, 1);
});

test('filtros: No papel, Só vencido, Só sem data, Ligadas, Mudou hoje, Mudou em 7 dias, Manda mensagem e a busca — sobre o que está visível', () => {
  const v = visaoDeExemplo();
  const ids = (f: Partial<typeof SEM_FILTROS>, aux = false) => v.filter((a) => passa(a, { ...SEM_FILTROS, ...f }, AGORA, aux)).map((a) => a.id);
  assert.deepEqual(ids({}), ['a', 'b', 'c']);
  assert.deepEqual(ids({ estado: 'ligadas' }), ['b']);
  assert.deepEqual(ids({ estado: 'papel' }), ['a']); // «c» só está no papel na conta auxiliar, escondida
  assert.deepEqual(ids({ estado: 'papel' }, true), ['a', 'c']);
  assert.deepEqual(ids({ estado: 'papel', papel: 'vencido' }), ['a']);
  assert.deepEqual(ids({ estado: 'papel', papel: 'vencido' }, true), ['a', 'c']);
  assert.deepEqual(ids({ estado: 'papel', papel: 'semData' }), ['a']);
  assert.deepEqual(ids({ estado: 'papel', papel: 'semData' }, true), ['a']);
  assert.deepEqual(ids({ janela: 'hoje' }), ['b', 'c']);
  assert.deepEqual(ids({ janela: '7d' }), ['a', 'b', 'c']);
  assert.deepEqual(ids({ soMensagem: true }), ['b']);
  assert.deepEqual(ids({ busca: 'CHAVE B' }), ['b']);
  assert.deepEqual(ids({ busca: 'nada disso' }), []);
  // os filtros se combinam (E)
  assert.deepEqual(ids({ estado: 'ligadas', janela: 'hoje' }), ['b']);
});

test('busca ignora acento e caixa', () => {
  const v = decodificar({ geradoEm: '', unidades, automacoes: [{ ...catalogo('z'), nome: 'Confirmação de presença' }], estados: [['dp', 'dp', 'dp']], mudancas: [] });
  assert.equal(passa(v[0]!, { ...SEM_FILTROS, busca: 'CONFIRMACAO' }, AGORA, false), true);
});

test('primeira frase: corta no primeiro ponto, mas não em «Dr.»/«Dra.»; sem ponto devolve tudo', () => {
  assert.deepEqual(primeiraFrase('Avisa o paciente. Depois confere a agenda.'), { frase: 'Avisa o paciente.', temMais: true });
  assert.deepEqual(primeiraFrase('Manda a mensagem da Dra. Luana ao paciente. O resto vai no clique.'), { frase: 'Manda a mensagem da Dra. Luana ao paciente.', temMais: true });
  assert.deepEqual(primeiraFrase('Aviso do Dr. Asaph'), { frase: 'Aviso do Dr. Asaph', temMais: false });
  assert.deepEqual(primeiraFrase('Uma frase só.'), { frase: 'Uma frase só.', temMais: false });
  assert.deepEqual(primeiraFrase('Sem ponto final'), { frase: 'Sem ponto final', temMais: false });
});

test('haQuanto: minutos, horas, dias (singular e plural)', () => {
  assert.equal(haQuanto(30_000), 'agora há pouco');
  assert.equal(haQuanto(5 * 60_000), 'há 5 min');
  assert.equal(haQuanto(3 * 3_600_000), 'há 3 h');
  assert.equal(haQuanto(26 * 3_600_000), 'há 1 dia');
  assert.equal(haQuanto(80 * 3_600_000), 'há 3 dias');
});

// ── versão 2: resumo, auxiliares ligadas, rótulo sem data, ordem, modo ────────────────────────────────────────────────

/** Quatro chaves: «m» só ligada na Magalhães (auxiliar), «n» ligada em Serra e numa auxiliar, «p» e «q» no papel sem data (2 e 1 clínicas). */
function visaoDaV2() {
  return decodificar({
    geradoEm: new Date(AGORA).toISOString(),
    unidades,
    automacoes: [catalogo('m'), catalogo('n'), catalogo('p'), catalogo('q')],
    estados: [
      ['dp', 'dp', 'lb'], // m: só a conta auxiliar liga
      ['lb', 'dp', 'lb'], // n: Serra e a auxiliar ligam
      ['sp', 'sp', 'dp'], // p: papel sem data em 2 clínicas
      ['dp', 'sp', 'dp'], // q: papel sem data em 1 clínica
    ],
    mudancas: [
      { a: 0, u: 2, por: 'joao@exemplo.test', em: h(5) },
      { a: 1, u: 0, por: 'joao@exemplo.test', em: h(5) },
      { a: 1, u: 2, por: 'joao@exemplo.test', em: h(5) },
    ],
  });
}

test('auxiliar ligada: a linha avisa «+ ligada em N contas auxiliares» só com as auxiliares escondidas e só quando N > 0', () => {
  const v = visaoDaV2();
  assert.equal(avisoDeAuxiliares(por(v, 'm'), false), '+ ligada em 1 conta auxiliar');
  assert.equal(avisoDeAuxiliares(por(v, 'm'), true), null); // à mostra, a conta já a inclui
  assert.equal(avisoDeAuxiliares(por(v, 'p'), false), null); // nenhuma auxiliar ligada
  const duas = decodificar({ geradoEm: '', unidades: [...unidades, { id: '4', slug: 'outra-aux', nome: 'Outra', tipo: 'auxiliar' as const }], automacoes: [catalogo('z')], estados: [['dp', 'dp', 'lb', 'lb']], mudancas: [] });
  assert.equal(avisoDeAuxiliares(duas[0]!, false), '+ ligada em 2 contas auxiliares');
});

test('«Ligadas» mantém a chave que só está ligada numa conta auxiliar escondida — e o número do botão bate com a lista', () => {
  const v = visaoDaV2();
  const ligadas = { ...SEM_FILTROS, estado: 'ligadas' as const };
  assert.deepEqual(v.filter((a) => passa(a, ligadas, AGORA, false)).map((a) => a.id), ['m', 'n']);
  assert.equal(placarDaRede(v, AGORA, false).ligadas, 2);
  // «m» não está ligada em NENHUMA clínica: a linha mostra «ligada em 0» e o aviso; o filtro só a mantém por causa do aviso
  assert.equal(resumoDe(celulasVisiveis(por(v, 'm'), false)).ligado, 0);
  assert.deepEqual(v.filter((a) => passa(a, ligadas, AGORA, true)).map((a) => a.id), ['m', 'n']);
});

test('rótulo da célula sem data: quem é «banco» e chega sem data (mudou entre as duas leituras) ganha um rótulo, nunca vazio', () => {
  const mudouNoMeio = decodificar({ geradoEm: '', unidades, automacoes: [catalogo('x')], estados: [['sb', 'sp', 'la']], mudancas: [] })[0]!;
  const c = cel(mudouNoMeio, 'doutor-hernia-serra');
  assert.equal(c.origem, 'banco');
  assert.equal(c.atualizadoEm, null);
  assert.equal(rotuloDaCelula(c), 'sem data: mudou durante a leitura');
  assert.equal(rotuloDaCelula(cel(mudouNoMeio, 'doutor-hernia-caxias')), 'padrão do catálogo');
  assert.equal(rotuloDaCelula(cel(mudouNoMeio, 'serra-resgate')), 'pelo .env do servidor');
  // «banco» COM data não precisa de rótulo: a tela mostra a data e o autor
  assert.equal(rotuloDaCelula(cel(por(visaoDeExemplo(), 'a'), 'doutor-hernia-serra')), null);
  // nenhuma origem devolve texto vazio
  for (const o of ['banco', 'ambiente', 'padrao', 'fora'] as const) assert.notEqual(rotuloDaCelula({ slug: 'x', tipo: 'clinica', estado: 'seco', origem: o, atualizadoPor: null, atualizadoEm: null }), '');
});

test('ordem do filtro «sem data»: quem está sem data em mais clínicas vem primeiro (e nunca NaN: tudo sem data empatava)', () => {
  const v = visaoDaV2();
  const f = { ...SEM_FILTROS, estado: 'papel' as const, papel: 'semData' as const };
  const lista = v.filter((a) => passa(a, f, AGORA, false));
  assert.deepEqual(lista.map((a) => a.id), ['p', 'q']);
  assert.deepEqual(ordenarLista([...lista].reverse(), f, AGORA, false).map((a) => a.id), ['p', 'q']);
  // «No papel» (sem escolher o tipo): o mais antigo primeiro; quem não tem data nenhuma vem depois, o de mais unidades antes
  const misto = decodificar({
    geradoEm: '',
    unidades,
    automacoes: [catalogo('sem1'), catalogo('velho'), catalogo('novo'), catalogo('sem2')],
    estados: [['dp', 'sp', 'dp'], ['sb', 'dp', 'dp'], ['sb', 'dp', 'dp'], ['sp', 'sp', 'dp']],
    mudancas: [{ a: 1, u: 0, por: null, em: h(100) }, { a: 2, u: 0, por: null, em: h(10) }],
  });
  const ordem = ordenarLista(misto, { ...SEM_FILTROS, estado: 'papel' }, AGORA, false).map((a) => a.id);
  assert.deepEqual(ordem, ['velho', 'novo', 'sem2', 'sem1']);
  // sem filtro de papel nem de janela, a ordem do catálogo fica como está
  assert.deepEqual(ordenarLista(misto, SEM_FILTROS, AGORA, false).map((a) => a.id), ['sem1', 'velho', 'novo', 'sem2']);
});

test('modo da aba: sem unidade escolhida abre (e volta) na rede; com unidade, na unidade', () => {
  assert.equal(modoParaUnidade(null), 'rede');
  assert.equal(modoParaUnidade(undefined), 'rede');
  assert.equal(modoParaUnidade(''), 'rede');
  assert.equal(modoParaUnidade('u-serra'), 'unidade');
});

test('busca acha pelo resumo também (é o texto que a recepção lê)', () => {
  const v = decodificar({ geradoEm: '', unidades, automacoes: [{ ...catalogo('r'), resumo: 'Paciente pagou o sinal: recebe «Recebemos seu sinal».' }], estados: [['dp', 'dp', 'dp']], mudancas: [] });
  assert.equal(passa(v[0]!, { ...SEM_FILTROS, busca: 'recebemos seu sinal' }, AGORA, false), true);
});
