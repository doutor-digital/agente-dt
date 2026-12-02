import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from './prisma.js';
import { CATEGORIAS, CATEGORIAS_DE_PASSO } from './radar-erros.js';
import { criarEnviador, lerRadar, lerPassos, lerTurnos, nomeCurto } from './radar-erros-banco.js';

type Chamada = { sql: string; valores: unknown[] };

/** Troca a transação do Prisma por uma que só guarda as consultas e devolve o que o teste mandar. */
function falsoBanco(responde: (c: Chamada) => unknown[] | Error) {
  const chamadas: Chamada[] = [];
  const original = prisma.$transaction;
  const tx = {
    $executeRaw: async () => 0,
    $queryRaw: async (strings: TemplateStringsArray, ...valores: unknown[]) => {
      const c = { sql: strings.join('?'), valores };
      chamadas.push(c);
      const r = responde(c);
      if (r instanceof Error) throw r;
      return r;
    },
  };
  (prisma as unknown as { $transaction: unknown }).$transaction = async (fn: (t: unknown) => unknown) => fn(tx);
  return { chamadas, restaurar: () => ((prisma as unknown as { $transaction: unknown }).$transaction = original) };
}

describe('radar-erros-banco: leituras', () => {
  let fake: ReturnType<typeof falsoBanco>;
  afterEach(() => fake?.restaurar());

  it('só lê: nenhuma consulta escreve, e todas partem de um instante com Z (UTC)', async () => {
    fake = falsoBanco(() => []);
    await lerRadar(new Date('2026-12-02T12:00:00Z'));
    assert.ok(fake.chamadas.length >= 9);
    for (const c of fake.chamadas) {
      assert.ok(!/\b(insert|update|delete|drop|alter|truncate|create)\b/i.test(c.sql), c.sql.slice(0, 80));
      assert.ok(c.valores.some((v) => v === '2026-12-02T12:00:00.000Z'), 'sem o instante UTC');
    }
  });

  it('a consulta dos passos recebe os padrões das categorias, na ordem de prioridade (parâmetros, não texto colado)', async () => {
    fake = falsoBanco(() => []);
    await lerPassos(new Date('2026-12-02T12:00:00Z'));
    const [c] = fake.chamadas;
    const arrays = c.valores.filter(Array.isArray) as string[][];
    assert.deepEqual(arrays[0], CATEGORIAS_DE_PASSO.map((x) => x.id));
    assert.deepEqual(arrays[1], CATEGORIAS_DE_PASSO.map((x) => x.padraoDoPasso));
    assert.ok(c.valores.some((v) => typeof v === 'string' && v.includes('Sem pergunta final') && v.startsWith('(')), 'filtro combinado');
  });

  it('o denominador "respondidos" ignora marcadores `__…__` e o "recebidos" ignora os agrupados', async () => {
    fake = falsoBanco(() => []);
    await lerTurnos(new Date('2026-12-02T12:00:00Z'));
    const sql = fake.chamadas.map((c) => c.sql).join('\n');
    assert.match(sql, /left\(e\.ia_decision #>> '\{\}', 2\) <> '__'/);
    assert.match(sql, /starts_with\(e\.ia_decision #>> '\{\}', '__coalesced_into__'\)/);
    assert.match(sql, /channel = 'kommo_chat'/);
  });

  it('uma leitura que falha só tira as categorias dela; o resto continua', async () => {
    fake = falsoBanco((c) => (/conversation_evaluations/.test(c.sql) ? new Error('statement timeout') : []));
    const r = await lerRadar(new Date('2026-12-02T12:00:00Z'));
    assert.equal(r.cobertas.has('juiz_nota_baixa'), false);
    assert.equal(r.cobertas.has('sessao_web'), true);
    assert.equal(r.cobertas.has('pediu_humano'), true);
  });

  it('sem a leitura dos turnos, as categorias que dependem do denominador ficam de fora', async () => {
    fake = falsoBanco((c) => (/execution_traces e\s+JOIN units u ON u.id = e.unit_id\s+CROSS JOIN t\s+WHERE e.channel/.test(c.sql) ? new Error('boom') : []));
    const r = await lerRadar(new Date('2026-12-02T12:00:00Z'));
    assert.equal(r.cobertas.has('muda_etapa'), false);
    assert.equal(r.cobertas.has('sessao_web'), false);
    assert.equal(r.cobertas.has('lembrete_repetido'), false);
    assert.equal(r.cobertas.has('pediu_humano'), true);
  });

  it('as unidades que não são clínica não entram', async () => {
    fake = falsoBanco((c) =>
      /FROM execution_steps/.test(c.sql) && !/Handoff/.test(c.sql)
        ? [
            { slug: 'hm-tecnologia', nome: 'HM', cat: 'sessao_web', hora: new Date('2026-12-02T10:00:00Z'), n: 5, exemplo: 't', ultimo: null },
            { slug: 'doutor-hernia-salto', nome: 'Doutor Hérnia Salto', cat: 'sessao_web', hora: new Date('2026-12-02T10:00:00Z'), n: 5, exemplo: 't2', ultimo: null },
          ]
        : [],
    );
    const r = await lerRadar(new Date('2026-12-02T12:00:00Z'), new Set(['hm-tecnologia']));
    assert.deepEqual(r.casos.map((c) => [c.unidade, c.nome]), [['doutor-hernia-salto', 'Salto']]);
  });

  it('nomeCurto tira o prefixo da rede', () => {
    assert.equal(nomeCurto('Doutor Hérnia Salto'), 'Salto');
    assert.equal(nomeCurto('Doutor Digital'), 'Doutor Digital');
  });
});

describe('radar-erros-banco: saída', () => {
  it('sem RADAR_ERROS_GRUPO o aviso vai SÓ ao Telegram, mesmo com o grupo configurado no ambiente', async () => {
    const env = { ...process.env };
    process.env.VIGIA_CANAIS_EVOLUTION_URL = 'https://evolution.exemplo.test';
    process.env.VIGIA_CANAIS_EVOLUTION_APIKEY = 'chave-falsa';
    process.env.VIGIA_CANAIS_GRUPO = '1203630000000000@g.us';
    process.env.VIGIA_CANAIS_GRUPO_NOME = 'Doutor Digital equipe';
    try {
      const dest: string[] = [];
      const enviar = criarEnviador(false, {
        grupo: async () => (dest.push('grupo'), 'ok' as const),
        telegram: async () => (dest.push('telegram'), true),
        nomeConfere: async () => true,
      });
      assert.equal(await enviar('teste'), true);
      assert.deepEqual(dest, ['telegram']);
      // com a chave ligada, o grupo passa a receber (e o Telegram não)
      const dest2: string[] = [];
      const enviar2 = criarEnviador(true, {
        grupo: async () => (dest2.push('grupo'), 'ok' as const),
        telegram: async () => (dest2.push('telegram'), true),
        nomeConfere: async () => true,
      });
      assert.equal(await enviar2('teste'), true);
      assert.deepEqual(dest2, ['grupo']);
    } finally {
      for (const k of ['VIGIA_CANAIS_EVOLUTION_URL', 'VIGIA_CANAIS_EVOLUTION_APIKEY', 'VIGIA_CANAIS_GRUPO', 'VIGIA_CANAIS_GRUPO_NOME']) {
        if (env[k] === undefined) delete process.env[k];
        else process.env[k] = env[k];
      }
    }
  });

  it('o catálogo e o que a leitura cobre batem: toda categoria é lida por alguma parte', async () => {
    const f = falsoBanco(() => []);
    try {
      const r = await lerRadar(new Date('2026-12-02T12:00:00Z'));
      for (const c of CATEGORIAS) assert.ok(r.cobertas.has(c.id), `categoria sem leitura: ${c.id}`);
    } finally {
      f.restaurar();
    }
  });
});
