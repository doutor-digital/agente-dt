/**
 * Chave `falha-nao-e-silencio`: a nova tentativa e os avisos, sem banco nem rede. Dados inventados.
 *
 * O que prende:
 *  - falha uma vez e a 2ª leitura funciona: valor normal, sem fonte com aviso, detalhe `nova_tentativa_deu_certo`;
 *  - falha duas vezes: relança o erro, a fonte fica marcada e o registro recebe `falhou` + `falhou_apos_nova_tentativa`;
 *  - 2ª tentativa que passa do teto: `nova_tentativa_estourou_o_tempo`;
 *  - 1ª falha lenta: NÃO tenta de novo (`falhou_sem_nova_tentativa`);
 *  - nunca mais que duas leituras;
 *  - chave desligada: os pontos de ligação devolvem a mesma promessa / função / objeto;
 *  - os textos dos avisos (e que o registro conhece todos os detalhes novos).
 */
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';

import { AUTOMACOES, automacaoPorId, verificarCatalogo } from './automacoes.js';
import { SO_NO_KOMMO } from './robos-automacoes.js';
import { AVISO_POR_FONTE, FONTES_COM_AVISO, FONTES_QUE_FALAM_DE_CONSULTA, textoDoAvisoDeLeitura } from './avisos-de-leitura.js';
import { _semearParaTeste } from './automacoes-estado.js';
import {
  DESFECHOS,
  FalhaDeLeitura,
  FalhaRecente,
  JANELA_DA_FALHA_MS,
  LIMITE_DO_FREIO,
  LIMITE_DA_PRIMEIRA_FALHA_MS,
  LeituraComNovaTentativa,
  PAUSA_MS,
  TETO_DA_NOVA_TENTATIVA_MS,
  TempoEsgotado,
  _esquecerFalhasRecentesParaTeste,
  _tamanhoDoFreioParaTeste,
  avaliarComNovaTentativa,
  comDetalheDaNovaTentativa,
  criarLeituraComNovaTentativa,
  eFalhaDeLeitura,
  falhaNaoESilencioLigada,
  soltarFreioDaFonte,
  lerComNovaTentativa,
} from './leitura-com-nova-tentativa.js';
import { logger } from './logger.js';
import { ColetorDoContexto, DETALHES, avaliarPresenca } from './registro-do-contexto.js';

const RAPIDO = { pausaMs: 5, tetoMs: 80, limiteDaPrimeiraFalhaMs: 60 };
const CARTAO = { slug: 'clinica-de-teste', leadId: 4242 };
const coletorFalso = () => new ColetorDoContexto({ unitId: 'u1', slug: 'clinica-de-teste', canal: 'kommo' }, { banco: { contextoRegistro: { create: async () => undefined } } });
const fonteDe = (c: ColetorDoContexto, nome: string) => (c.paraGravar().fontes as Array<Record<string, unknown>>).find((f) => f.fonte === nome);

test('falha uma vez e a 2ª leitura funciona: devolve o valor, sem aviso, e o registro diz que a nova tentativa deu certo', async () => {
  const coletor = coletorFalso();
  const nt = new LeituraComNovaTentativa({ ...RAPIDO, coletor });
  let chamadas = 0;
  const valor = await nt.ler('memoria_do_lead', async () => {
    chamadas++;
    if (chamadas === 1) throw new Error('conexao caiu');
    return { resumo: 'ok' };
  });
  assert.deepEqual(valor, { resumo: 'ok' });
  assert.equal(chamadas, 2);
  assert.equal(nt.falhou('memoria_do_lead'), false);
  assert.deepEqual(nt.fontesComAviso(), []);
  assert.equal(nt.detalhe('memoria_do_lead'), 'nova_tentativa_deu_certo');
  // o detalhe chega ao registro pela avaliação (sucesso) e não deixa rastro de falha
  const d = avaliarComNovaTentativa(nt, 'memoria_do_lead', avaliarPresenca)(valor);
  assert.equal(d.detalhe, 'nova_tentativa_deu_certo');
  assert.equal(d.situacao, 'usada');
  assert.equal(fonteDe(coletor, 'memoria_do_lead'), undefined, 'nada foi anotado como falha');
});

test('falha duas vezes: relança o erro da 2ª, marca a fonte para o aviso e anota `falhou` + `falhou_apos_nova_tentativa` no registro', async () => {
  const coletor = coletorFalso();
  const nt = new LeituraComNovaTentativa({ ...RAPIDO, coletor });
  let chamadas = 0;
  await assert.rejects(
    nt.ler('consulta_do_lead', async () => {
      chamadas++;
      throw new Error(`falha ${chamadas}`);
    }),
    /falha 2/,
  );
  assert.equal(chamadas, 2, 'exatamente duas leituras: nunca um laço');
  assert.equal(nt.falhou('consulta_do_lead'), true);
  assert.deepEqual(nt.fontesComAviso(), ['agenda']);
  const f = fonteDe(coletor, 'consulta_do_lead');
  assert.equal(f?.situacao, 'falhou');
  assert.equal(f?.detalhe, 'falhou_apos_nova_tentativa');
});

test('a 2ª tentativa passou do teto: `nova_tentativa_estourou_o_tempo`, com erro TempoEsgotado', async () => {
  const coletor = coletorFalso();
  const nt = new LeituraComNovaTentativa({ ...RAPIDO, tetoMs: 30, coletor });
  let chamadas = 0;
  const t0 = Date.now();
  await assert.rejects(
    nt.ler('etapa_do_cartao', () => {
      chamadas++;
      if (chamadas === 1) return Promise.reject(new FalhaDeLeitura('etapa_do_cartao'));
      return new Promise(() => undefined); // a 2ª nunca responde
    }),
    (err: unknown) => err instanceof TempoEsgotado,
  );
  assert.ok(Date.now() - t0 < 1000, 'não esperou a leitura pendurada');
  assert.equal(nt.detalhe('etapa_do_cartao'), 'nova_tentativa_estourou_o_tempo');
  assert.equal(fonteDe(coletor, 'etapa_do_cartao')?.detalhe, 'nova_tentativa_estourou_o_tempo');
  assert.deepEqual(nt.fontesComAviso(), ['etapa']);
});

test('1ª falha LENTA (fonte pendurada): não tenta de novo, e diz isso', async () => {
  const coletor = coletorFalso();
  const nt = new LeituraComNovaTentativa({ ...RAPIDO, limiteDaPrimeiraFalhaMs: 20, coletor });
  let chamadas = 0;
  await assert.rejects(
    nt.ler('memoria_do_lead', async () => {
      chamadas++;
      await new Promise((r) => setTimeout(r, 40));
      throw new Error('demorou e caiu');
    }),
    /demorou e caiu/,
  );
  assert.equal(chamadas, 1, 'falha lenta não dobra a espera');
  assert.equal(nt.detalhe('memoria_do_lead'), 'falhou_sem_nova_tentativa');
  assert.equal(fonteDe(coletor, 'memoria_do_lead')?.detalhe, 'falhou_sem_nova_tentativa');
  assert.deepEqual(nt.fontesComAviso(), ['memoria']);
});

test('`podeTentarDeNovo` falso (ex.: o Kommo está freando a conta): não insiste, e diz que não tentou de novo; função que lança também vale «não»', async () => {
  for (const pode of [() => false, () => { throw new Error('x'); }]) {
    const coletor = coletorFalso();
    const nt = new LeituraComNovaTentativa({ ...RAPIDO, coletor });
    let chamadas = 0;
    await assert.rejects(nt.ler('etapa_do_cartao', async () => { chamadas++; throw new Error('429'); }, { podeTentarDeNovo: pode }));
    assert.equal(chamadas, 1);
    assert.equal(nt.detalhe('etapa_do_cartao'), 'falhou_sem_nova_tentativa');
    assert.deepEqual(nt.fontesComAviso(), ['etapa']);
  }
});

test('fonte que acabou de falhar neste cartão não é lida de novo por 10 s (volta de ferramenta, mensagem seguinte); passada a janela, lê e tenta de novo; acerto limpa o freio', async () => {
  _esquecerFalhasRecentesParaTeste();
  assert.equal(JANELA_DA_FALHA_MS, 10_000);
  const falha = async () => { throw new Error('x'); };
  const nt1 = new LeituraComNovaTentativa({ ...RAPIDO, ...CARTAO });
  await assert.rejects(nt1.ler('memoria_do_lead', falha));
  // outra montagem do MESMO turno (outro objeto): não chama a leitura
  let chamadas = 0;
  const nt2 = new LeituraComNovaTentativa({ ...RAPIDO, ...CARTAO });
  await assert.rejects(nt2.ler('memoria_do_lead', async () => { chamadas++; return 1; }), (e: unknown) => e instanceof FalhaDeLeitura);
  assert.equal(chamadas, 0, 'nem leu');
  assert.equal(nt2.detalhe('memoria_do_lead'), 'falha_recente_nao_leu_de_novo');
  assert.deepEqual(nt2.fontesComAviso(), ['memoria'], 'o aviso segue');
  // outro cartão, e outra fonte do mesmo cartão: não são afetados
  assert.equal(await new LeituraComNovaTentativa({ ...RAPIDO, slug: 'clinica-de-teste', leadId: 9 }).ler('memoria_do_lead', async () => 5), 5);
  assert.equal(await new LeituraComNovaTentativa({ ...RAPIDO, ...CARTAO }).ler('etapa_do_cartao', async () => 6), 6);
  // passada a janela lê de novo, e o acerto limpa o freio
  mock.timers.enable({ apis: ['Date'], now: Date.now() + JANELA_DA_FALHA_MS + 1000 });
  try {
    const nt3 = new LeituraComNovaTentativa({ ...RAPIDO, ...CARTAO });
    assert.equal(await nt3.ler('memoria_do_lead', async () => 7), 7);
    assert.equal(nt3.detalhe('memoria_do_lead'), null);
    assert.equal(await new LeituraComNovaTentativa({ ...RAPIDO, ...CARTAO }).ler('memoria_do_lead', async () => 8), 8, 'depois do acerto, lê sempre');
  } finally {
    mock.timers.reset();
  }
  _esquecerFalhasRecentesParaTeste();
});

test('leu de primeira: uma leitura só, nada anotado, nenhum aviso', async () => {
  const nt = new LeituraComNovaTentativa(RAPIDO);
  let chamadas = 0;
  assert.equal(await nt.ler('memoria_do_lead', async () => (chamadas++, 7)), 7);
  assert.equal(chamadas, 1);
  assert.equal(nt.detalhe('memoria_do_lead'), null);
  assert.equal(nt.falhou('memoria_do_lead'), false);
});

test('a espera da nova tentativa existe (a 2ª leitura só começa depois da pausa)', async () => {
  const nt = new LeituraComNovaTentativa({ ...RAPIDO, pausaMs: 40 });
  const instantes: number[] = [];
  await nt.ler('memoria_do_lead', async () => {
    instantes.push(Date.now());
    if (instantes.length === 1) throw new Error('x');
    return 1;
  });
  assert.ok(instantes[1]! - instantes[0]! >= 35, `pausa de ${instantes[1]! - instantes[0]!} ms`);
});

test('a fonte do paciente na franquia NÃO é anotada pelo leitor (o compositor junta nome e telefone e anota depois): a 1ª anotação valeria e a tomaria', async () => {
  const coletor = coletorFalso();
  const nt = new LeituraComNovaTentativa({ ...RAPIDO, coletor });
  await assert.rejects(nt.ler('paciente_na_franquia', async () => { throw new FalhaDeLeitura('paciente_na_franquia'); }));
  assert.equal(fonteDe(coletor, 'paciente_na_franquia'), undefined);
  assert.equal(nt.detalhe('paciente_na_franquia'), 'falhou_apos_nova_tentativa');
  assert.deepEqual(nt.fontesComAviso(), ['paciente_na_franquia']);
  // o detalhe sai por `comDetalheDaNovaTentativa`, que o compositor usa ao anotar
  assert.equal(comDetalheDaNovaTentativa(nt, 'paciente_na_franquia', { situacao: 'falhou' }).detalhe, 'falhou_apos_nova_tentativa');
});

test('as fontes com aviso saem sem repetir e na ordem do catálogo, não na da falha', async () => {
  const nt = new LeituraComNovaTentativa(RAPIDO);
  for (const f of ['paciente_na_franquia', 'etapa_do_cartao', 'memoria_do_lead', 'consulta_do_lead'] as const) {
    await assert.rejects(nt.ler(f, async () => { throw new Error('x'); }));
  }
  assert.deepEqual(nt.fontesComAviso(), ['agenda', 'memoria', 'etapa', 'paciente_na_franquia']);
});

test('CHAVE DESLIGADA: sem leitor, os pontos de ligação devolvem a MESMA promessa, a MESMA função e o MESMO objeto', () => {
  _semearParaTeste([]);
  assert.equal(falhaNaoESilencioLigada('clinica-de-teste', {}), false);
  assert.equal(criarLeituraComNovaTentativa('clinica-de-teste', 123, null), null, 'chave desligada = nenhum leitor');
  const p = Promise.resolve(1);
  assert.equal(lerComNovaTentativa(null, 'memoria_do_lead', () => p), p, 'a mesma promessa, nada interposto');
  const avaliar = avaliarPresenca;
  assert.equal(avaliarComNovaTentativa(null, 'memoria_do_lead', avaliar), avaliar, 'a mesma função');
  const dados = { situacao: 'usada' as const };
  assert.equal(comDetalheDaNovaTentativa(null, 'memoria_do_lead', dados), dados, 'o mesmo objeto');
});

test('a chave liga por unidade (tela ou lista do ambiente) e sem cartão não há leitor', () => {
  _semearParaTeste([{ slug: 'clinica-de-teste', automacao: 'falha-nao-e-silencio', estado: 'ligado' }]);
  assert.equal(falhaNaoESilencioLigada('clinica-de-teste', {}), true);
  assert.equal(falhaNaoESilencioLigada('outra-clinica', {}), false, 'só a unidade ligada');
  assert.ok(criarLeituraComNovaTentativa('clinica-de-teste', 123, null) instanceof LeituraComNovaTentativa);
  assert.equal(criarLeituraComNovaTentativa('clinica-de-teste', undefined, null), null, 'sem cartão não há o que ler');
  // «seco» gravado na tela vale desligado: a chave não tem modo seco
  _semearParaTeste([{ slug: 'clinica-de-teste', automacao: 'falha-nao-e-silencio', estado: 'seco' }]);
  assert.equal(falhaNaoESilencioLigada('clinica-de-teste', {}), false);
  _semearParaTeste([]);
  assert.equal(falhaNaoESilencioLigada('clinica-de-teste', { FALHA_NAO_E_SILENCIO_SLUGS: 'clinica-de-teste' }), true, 'e pela variável de ambiente');
});

test('os números, medidos: 1ª falha rápida + 2ª pendurada = pausa + teto (cerca de 2,15 s), e 1ª falha LENTA (3,1 s) não soma nada ao que a leitura já gastou', async () => {
  assert.equal(PAUSA_MS, 150);
  assert.equal(TETO_DA_NOVA_TENTATIVA_MS, 2000);
  assert.equal(LIMITE_DA_PRIMEIRA_FALHA_MS, 3000);
  // com as constantes de verdade (sem o `RAPIDO` dos outros testes)
  const t0 = Date.now();
  const nt = new LeituraComNovaTentativa({});
  let n = 0;
  await assert.rejects(nt.ler('etapa_do_cartao', () => { n++; return n === 1 ? Promise.reject(new Error('caiu')) : new Promise<never>(() => undefined); }), (e: unknown) => e instanceof TempoEsgotado);
  const gastou = Date.now() - t0;
  assert.equal(n, 2);
  assert.ok(gastou >= 2100 && gastou < 2700, `pausa + teto, não mais (${gastou} ms)`);
  // lenta: a leitura gasta os seus 3,1 s e o leitor não acrescenta pausa nem 2ª leitura
  const t1 = Date.now();
  let m = 0;
  await assert.rejects(new LeituraComNovaTentativa({}).ler('etapa_do_cartao', async () => { m++; await new Promise((r) => setTimeout(r, LIMITE_DA_PRIMEIRA_FALHA_MS + 100)); throw new Error('caiu devagar'); }), /caiu devagar/);
  const gastouLenta = Date.now() - t1;
  assert.equal(m, 1);
  assert.ok(gastouLenta < LIMITE_DA_PRIMEIRA_FALHA_MS + 400, `nada somado (${gastouLenta} ms)`);
});

// ── o freio e a resposta que já está à mão ───────────────────────────────────────────────────

const falhaRapida = async (): Promise<never> => { throw new Error('x'); };

test('`jaTemResposta`: com resposta à mão o freio de 10 s não vale e o acerto o LIMPA (acerto de primeira E acerto da nova tentativa); sem o acerto, o freio segue de pé', async () => {
  for (const caminho of ['de primeira', 'na nova tentativa'] as const) {
    _esquecerFalhasRecentesParaTeste();
    await assert.rejects(new LeituraComNovaTentativa({ ...RAPIDO, ...CARTAO }).ler('etapa_do_cartao', falhaRapida));
    // freio de pé: lê zero vezes
    let leituras = 0;
    await assert.rejects(new LeituraComNovaTentativa({ ...RAPIDO, ...CARTAO }).ler('etapa_do_cartao', async () => { leituras++; return 1; }), (e: unknown) => e instanceof FalhaDeLeitura);
    assert.equal(leituras, 0, `${caminho}: o freio vale sem resposta à mão`);
    // `jaTemResposta` que lança = «não tem»: o freio vale
    await assert.rejects(new LeituraComNovaTentativa({ ...RAPIDO, ...CARTAO }).ler('etapa_do_cartao', async () => { leituras++; return 1; }, { jaTemResposta: () => { throw new Error('x'); } }));
    assert.equal(leituras, 0, `${caminho}: dúvida = freio`);
    // com resposta à mão: passa por cima do freio e lê
    let primeira = true;
    const nt = new LeituraComNovaTentativa({ ...RAPIDO, ...CARTAO });
    const valor = await nt.ler('etapa_do_cartao', async () => {
      leituras++;
      if (caminho === 'na nova tentativa' && primeira) { primeira = false; throw new Error('caiu uma vez'); }
      return 42;
    }, { jaTemResposta: () => true });
    assert.equal(valor, 42);
    assert.equal(leituras, caminho === 'de primeira' ? 1 : 2);
    assert.equal(nt.detalhe('etapa_do_cartao'), caminho === 'de primeira' ? null : 'nova_tentativa_deu_certo');
    // o acerto limpou o freio: a próxima leitura (sem `jaTemResposta`) CHAMA a função em vez de dar FalhaRecente
    const antes = leituras;
    assert.equal(await new LeituraComNovaTentativa({ ...RAPIDO, ...CARTAO }).ler('etapa_do_cartao', async () => { leituras++; return 43; }), 43);
    assert.equal(leituras, antes + 1, `${caminho}: o acerto limpou o freio`);
  }
  _esquecerFalhasRecentesParaTeste();
});

test('`FalhaRecente` lançada pela própria leitura (a falha já guardada em outro lugar): sem nova tentativa, detalhe `falha_recente_nao_leu_de_novo`, aviso, e nenhum freio novo', async () => {
  _esquecerFalhasRecentesParaTeste();
  const coletor = coletorFalso();
  const nt = new LeituraComNovaTentativa({ ...RAPIDO, ...CARTAO, coletor });
  let leituras = 0;
  await assert.rejects(nt.ler('etapa_do_cartao', async () => { leituras++; throw new FalhaRecente('etapa_do_cartao'); }), (e: unknown) => e instanceof FalhaRecente);
  assert.equal(leituras, 1, 'nada de 2ª leitura');
  assert.equal(nt.detalhe('etapa_do_cartao'), 'falha_recente_nao_leu_de_novo');
  assert.deepEqual(nt.fontesComAviso(), ['etapa']);
  assert.equal(fonteDe(coletor, 'etapa_do_cartao')?.detalhe, 'falha_recente_nao_leu_de_novo');
  assert.equal(fonteDe(coletor, 'etapa_do_cartao')?.situacao, 'falhou');
  assert.equal(_tamanhoDoFreioParaTeste(), 0, 'o freio só nasce de uma leitura que de fato falhou aqui');
});

test('o freio tem teto de tamanho (não cresce sem fim com cartões novos) e continua lembrando das falhas mais novas', async () => {
  _esquecerFalhasRecentesParaTeste();
  for (let i = 1; i <= LIMITE_DO_FREIO + 50; i++) {
    await assert.rejects(new LeituraComNovaTentativa({ ...RAPIDO, slug: 'clinica-de-teste', leadId: i }).ler('memoria_do_lead', falhaRapida, { podeTentarDeNovo: () => false }));
    assert.ok(_tamanhoDoFreioParaTeste() <= LIMITE_DO_FREIO, `passou do limite no cartão ${i}`);
  }
  assert.ok(_tamanhoDoFreioParaTeste() >= 1);
  let leituras = 0;
  await assert.rejects(new LeituraComNovaTentativa({ ...RAPIDO, slug: 'clinica-de-teste', leadId: LIMITE_DO_FREIO + 50 }).ler('memoria_do_lead', async () => { leituras++; return 1; }), (e: unknown) => e instanceof FalhaRecente);
  assert.equal(leituras, 0, 'a falha mais nova segue no freio');
  _esquecerFalhasRecentesParaTeste();
});

test('o freio é por UNIDADE: o mesmo cartão e a mesma fonte em outra unidade não são freados (a chave leva o id da unidade), e na falta dele vale o slug', async () => {
  _esquecerFalhasRecentesParaTeste();
  const deA = { ...RAPIDO, slug: 'clinica-a', unitId: 'unidade-a', leadId: 77 };
  const deB = { ...RAPIDO, slug: 'clinica-b', unitId: 'unidade-b', leadId: 77 };
  await assert.rejects(new LeituraComNovaTentativa(deA).ler('memoria_do_lead', falhaRapida, { podeTentarDeNovo: () => false }));
  let leituras = 0;
  assert.equal(await new LeituraComNovaTentativa(deB).ler('memoria_do_lead', async () => { leituras++; return 1; }), 1, 'a outra unidade lê');
  assert.equal(leituras, 1);
  await assert.rejects(new LeituraComNovaTentativa(deA).ler('memoria_do_lead', async () => { leituras++; return 2; }), (e: unknown) => e instanceof FalhaRecente);
  assert.equal(leituras, 1, 'a unidade que falhou segue freada');
  _esquecerFalhasRecentesParaTeste();
});

test('`soltarFreioDaFonte`: solta só aquela fonte, daquele cartão, naquela unidade (a ferramenta mudou o dado no meio do turno)', async () => {
  _esquecerFalhasRecentesParaTeste();
  const base = { ...RAPIDO, slug: 'clinica-a', unitId: 'unidade-a' };
  for (const [leadId, fonte] of [[5, 'consulta_do_lead'], [5, 'etapa_do_cartao'], [6, 'consulta_do_lead']] as const) {
    await assert.rejects(new LeituraComNovaTentativa({ ...base, leadId }).ler(fonte, falhaRapida, { podeTentarDeNovo: () => false }));
  }
  soltarFreioDaFonte('unidade-a', 5, 'consulta_do_lead');
  soltarFreioDaFonte('outra-unidade', 6, 'consulta_do_lead'); // unidade errada: não solta nada
  let leituras = 0;
  const ler = (leadId: number, fonte: 'consulta_do_lead' | 'etapa_do_cartao') => new LeituraComNovaTentativa({ ...base, leadId }).ler(fonte, async () => { leituras++; return 1; });
  assert.equal(await ler(5, 'consulta_do_lead'), 1, 'solto');
  await assert.rejects(ler(5, 'etapa_do_cartao'), (e: unknown) => e instanceof FalhaRecente); // outra fonte do mesmo cartão: freada
  await assert.rejects(ler(6, 'consulta_do_lead'), (e: unknown) => e instanceof FalhaRecente); // outro cartão: freado
  assert.equal(leituras, 1);
  _esquecerFalhasRecentesParaTeste();
});

// ── o que entra no `detalhe` do registro ───────────────────────────────────────────────────────

test('`comDetalheDaNovaTentativa` / `avaliarComNovaTentativa`: o desfecho TOMA o lugar do detalhe de uma fonte que FALHOU, mas nunca o de uma fonte usada que diz de onde veio o dado', async () => {
  _esquecerFalhasRecentesParaTeste();
  const nt = new LeituraComNovaTentativa({ ...RAPIDO });
  await assert.rejects(nt.ler('paciente_na_franquia', falhaRapida));
  assert.equal(nt.detalhe('paciente_na_franquia'), 'falhou_apos_nova_tentativa');
  // falhou com um detalhe antigo (`tempo_esgotado`): vale o desfecho novo
  assert.equal(comDetalheDaNovaTentativa(nt, 'paciente_na_franquia', { situacao: 'falhou', ms: 5, detalhe: 'tempo_esgotado' }).detalhe, 'falhou_apos_nova_tentativa');
  // falhou sem detalhe: vale o desfecho
  assert.equal(comDetalheDaNovaTentativa(nt, 'paciente_na_franquia', { situacao: 'falhou', ms: 5 }).detalhe, 'falhou_apos_nova_tentativa');
  // usada com detalhe de origem: o detalhe de origem fica
  assert.equal(comDetalheDaNovaTentativa(nt, 'paciente_na_franquia', { situacao: 'usada', quantidade: 1, ms: 5, detalhe: 'pelo_telefone' }).detalhe, 'pelo_telefone');
  // usada sem detalhe: ganha o desfecho
  assert.equal(comDetalheDaNovaTentativa(nt, 'paciente_na_franquia', { situacao: 'usada', quantidade: 1, ms: 5 }).detalhe, 'falhou_apos_nova_tentativa');
  // fonte sem desfecho e leitor ausente: os dados voltam como vieram (o MESMO objeto)
  const d = { situacao: 'usada', quantidade: 1, ms: 5, detalhe: 'pelo_telefone' } as const;
  assert.equal(comDetalheDaNovaTentativa(nt, 'memoria_do_lead', d), d);
  assert.equal(comDetalheDaNovaTentativa(null, 'paciente_na_franquia', d), d);
  // a mesma regra pela avaliação do resultado
  const nt2 = new LeituraComNovaTentativa({ ...RAPIDO });
  let n = 0;
  await nt2.ler('consulta_do_lead', async () => { n++; if (n === 1) throw new Error('x'); return 1; });
  assert.equal(avaliarComNovaTentativa(nt2, 'consulta_do_lead', () => ({ situacao: 'usada', quantidade: 1, detalhe: 'nao_confirmada' }))(1).detalhe, 'nao_confirmada');
  assert.equal(avaliarComNovaTentativa(nt2, 'consulta_do_lead', () => ({ situacao: 'usada', quantidade: 1 }))(1).detalhe, 'nova_tentativa_deu_certo');
  _esquecerFalhasRecentesParaTeste();
});

test('`registrarFalha` (a busca pelo telefone): marca a fonte para o aviso, põe o desfecho no registro e NÃO cria freio', () => {
  _esquecerFalhasRecentesParaTeste();
  const coletor = coletorFalso();
  const nt = new LeituraComNovaTentativa({ ...CARTAO, coletor });
  nt.registrarFalha('paciente_na_franquia', 'busca_pelo_telefone_falhou');
  assert.equal(nt.falhou('paciente_na_franquia'), true);
  assert.deepEqual(nt.fontesComAviso(), ['paciente_na_franquia']);
  assert.equal(nt.detalhe('paciente_na_franquia'), 'busca_pelo_telefone_falhou');
  assert.equal(_tamanhoDoFreioParaTeste(), 0);
  // a busca pelo telefone repete a cada volta de ferramenta por 3 min: o log é info (o WARN é o do serviço, quando a busca de fato rodou)
  const niveis: string[] = [];
  mock.method(logger, 'warn', () => { niveis.push('warn'); });
  mock.method(logger, 'info', () => { niveis.push('info'); });
  try {
    for (const d of ['busca_pelo_telefone_falhou', 'busca_pelo_telefone_estourou_o_tempo', 'falha_recente_nao_leu_de_novo'] as const) nt.registrarFalha('paciente_na_franquia', d);
    new LeituraComNovaTentativa({ ...RAPIDO }).registrarFalha('memoria_do_lead', 'falhou_apos_nova_tentativa');
  } finally {
    mock.restoreAll();
  }
  assert.deepEqual(niveis, ['info', 'info', 'info', 'warn']);
  // a fonte da franquia é anotada pelo compositor, não pelo leitor (a 1ª anotação valeria e tomaria a do compositor)
  assert.equal(fonteDe(coletor, 'paciente_na_franquia'), undefined);
});

test('`eFalhaDeLeitura`: reconhece a falha que o leitor lança (inclusive a recente), o erro que ele já registrou em WARN ao desistir, e nada mais', async () => {
  assert.equal(eFalhaDeLeitura(new FalhaDeLeitura('memoria_do_lead')), true);
  assert.equal(eFalhaDeLeitura(new FalhaRecente('etapa_do_cartao')), true);
  assert.equal(eFalhaDeLeitura(new Error('x')), false);
  assert.equal(eFalhaDeLeitura(new TempoEsgotado(10)), false);
  assert.equal(eFalhaDeLeitura(null), false);
  assert.equal(eFalhaDeLeitura('x'), false);
  // o erro da própria leitura, depois que o leitor deu o WARN dele (é a mesma instância que sobe): o `.catch` de quem chamou não repete a linha
  const erro = new Error('banco caiu');
  assert.equal(eFalhaDeLeitura(erro), false, 'antes do leitor tocar nele, é um erro qualquer');
  await assert.rejects(new LeituraComNovaTentativa({ ...RAPIDO }).ler('memoria_do_lead', async () => { throw erro; }), (e: unknown) => e === erro);
  assert.equal(eFalhaDeLeitura(erro), true);
  // um erro que o leitor nunca viu segue sendo de quem o chamou
  assert.equal(eFalhaDeLeitura(new Error('banco caiu')), false);
});

test('catálogo: a chave nasce DESLIGADA, sem «seco», com resumo de uma frase, e é só do caminho do Kommo (o Atende não a usa)', () => {
  const a = automacaoPorId('falha-nao-e-silencio')!;
  assert.ok(a, 'está no catálogo');
  assert.equal(a.chave, 'FALHA_NAO_E_SILENCIO_SLUGS');
  assert.equal(a.quandoVazio, 'desligado');
  assert.equal(a.temSeco, false);
  assert.ok(a.resumo.length <= 120 && !/[.!?]\s+\S/.test(a.resumo), `resumo de uma frase (${a.resumo.length} caracteres)`);
  assert.deepEqual(verificarCatalogo(AUTOMACOES), []);
  assert.ok(SO_NO_KOMMO.includes('falha-nao-e-silencio'), 'o caminho do Chatwoot não a lê: ela fica fora das telas dele');
  assert.match(a.oQueFaz, /falha_recente_nao_leu_de_novo/, 'o catálogo explica o detalhe que mais aparece depois de uma falha');
});

test('todo desfecho é detalhe que o registro do contexto aceita (senão ele o zeraria em silêncio)', () => {
  for (const d of DESFECHOS) assert.ok((DETALHES as readonly string[]).includes(d), d);
});

// ── os textos ────────────────────────────────────────────────────────────────────────────────

test('textos: cada fonte tem frase, curta, sem prazo prometido e sem dado de paciente; agenda/etapa mandam não afirmar nem negar e dizer que vai confirmar', () => {
  for (const f of FONTES_COM_AVISO) {
    const t = AVISO_POR_FONTE[f];
    assert.ok(t.startsWith('Não foi possível'), f);
    assert.ok(t.length < 400, `${f}: ${t.length} caracteres`);
    assert.ok(!/instantes|já te retorno|em \d+ (min|hora)/i.test(t), `${f}: promete prazo`);
    assert.ok(!/\d{4,}/.test(t), `${f}: número parecido com telefone ou id`);
  }
  assert.match(AVISO_POR_FONTE.agenda, /não afirme nem negue/);
  assert.match(AVISO_POR_FONTE.agenda, /diga que vai confirmar/);
  assert.match(AVISO_POR_FONTE.etapa, /não afirme nem negue/);
  assert.match(AVISO_POR_FONTE.paciente_na_franquia, /não afirme nem negue/);
  assert.match(AVISO_POR_FONTE.memoria, /releia a conversa/);
});

test('textos x regra geral: a lista das fontes que «falam de consulta» é a das frases que de fato falam (fonte nova com frase de consulta e fora da lista contradiria um bloco confirmado)', () => {
  const fala = (t: string) => /consulta|agend|tratamento/i.test(t);
  for (const f of FONTES_COM_AVISO) {
    assert.equal(FONTES_QUE_FALAM_DE_CONSULTA.has(f), fala(AVISO_POR_FONTE[f]), `${f}: ${AVISO_POR_FONTE[f]}`);
  }
  assert.ok(!FONTES_QUE_FALAM_DE_CONSULTA.has('memoria'), 'a memória não fala de consulta e continua avisada');
});

test('textoDoAvisoDeLeitura: vazio sem falha; ordem do catálogo; ignora repetida e desconhecida; mesmo conjunto = mesmo texto', () => {
  assert.equal(textoDoAvisoDeLeitura([]), '');
  assert.equal(textoDoAvisoDeLeitura(null), '');
  assert.equal(textoDoAvisoDeLeitura(['coisa-que-nao-existe']), '');
  const a = textoDoAvisoDeLeitura(['etapa', 'agenda', 'agenda', 'x']);
  const b = textoDoAvisoDeLeitura(['agenda', 'etapa']);
  assert.equal(a, b);
  assert.ok(a.indexOf(AVISO_POR_FONTE.agenda) < a.indexOf(AVISO_POR_FONTE.etapa));
  assert.ok(!a.includes(AVISO_POR_FONTE.memoria));
  assert.match(a, /NÃO é «não existe»/);
});
