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

import { AVISO_POR_FONTE, FONTES_COM_AVISO, textoDoAvisoDeLeitura } from './avisos-de-leitura.js';
import { _semearParaTeste } from './automacoes-estado.js';
import {
  DESFECHOS,
  FalhaDeLeitura,
  JANELA_DA_FALHA_MS,
  LIMITE_DA_PRIMEIRA_FALHA_MS,
  LeituraComNovaTentativa,
  PAUSA_MS,
  TETO_DA_NOVA_TENTATIVA_MS,
  TempoEsgotado,
  _esquecerFalhasRecentesParaTeste,
  avaliarComNovaTentativa,
  comDetalheDaNovaTentativa,
  criarLeituraComNovaTentativa,
  falhaNaoESilencioLigada,
  lerComNovaTentativa,
} from './leitura-com-nova-tentativa.js';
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

test('os números: a espera extra de uma fonte que já falha é no máximo pausa + teto (2,15 s), e só com a 1ª falha rápida', () => {
  assert.equal(PAUSA_MS + TETO_DA_NOVA_TENTATIVA_MS, 2150);
  assert.ok(LIMITE_DA_PRIMEIRA_FALHA_MS <= 3000);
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
