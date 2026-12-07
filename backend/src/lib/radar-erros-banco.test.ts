import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { prisma } from './prisma.js';
import { CATEGORIAS, CATEGORIAS_DE_PASSO, indexar } from './radar-erros.js';
import type { EstadoAlerta, EstadoStore } from './vigia-rede.js';
import { AUTOMACOES_DO_GRUPO } from './radar-erros.js';
import { PARTES, PEDACO_H, INCREMENTO_H, criarEnviador, enviarOResumo, esquecerOCache, lerParte, lerRadar, lerPassos, limparLinhasVelhas, CEGUEIRA_AVISA_APOS_MS, lerTurnos, leituraCompleta, nomeCurto } from './radar-erros-banco.js';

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
  beforeEach(() => esquecerOCache());
  afterEach(() => fake?.restaurar());

  it('só lê: nenhuma consulta escreve, e todas partem de um instante com Z (UTC)', async () => {
    fake = falsoBanco(() => []);
    await lerRadar(new Date('2026-12-02T12:00:00Z'));
    // carga cheia: 36 dias em pedaços de 6 (6 pedaços × as consultas de cada parte)
    assert.ok(fake.chamadas.length >= PARTES.length * 6);
    for (const c of fake.chamadas) {
      assert.ok(!/\b(insert|update|delete|drop|alter|truncate|create)\b/i.test(c.sql), c.sql.slice(0, 80));
      if (/unit_automacoes/.test(c.sql)) continue; // a configuração das automações é lida inteira, sem janela
      assert.ok(c.valores.some((v) => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:59:59\.999Z$/.test(v)), 'sem o instante UTC');
    }
  });

  it('a consulta dos passos recebe os padrões das categorias, na ordem de prioridade (parâmetros, não texto colado)', async () => {
    fake = falsoBanco(() => []);
    await lerPassos(new Date('2026-12-02T12:00:00Z'), 144);
    const [c] = fake.chamadas;
    const arrays = c.valores.filter(Array.isArray) as string[][];
    assert.deepEqual(arrays[0], CATEGORIAS_DE_PASSO.map((x) => x.id));
    assert.deepEqual(arrays[1], CATEGORIAS_DE_PASSO.map((x) => x.padraoDoPasso));
    assert.ok(c.valores.some((v) => typeof v === 'string' && v.includes('Sem pergunta final') && v.startsWith('(')), 'filtro combinado');
  });

  it('o denominador "respondidos" ignora marcadores `__…__` e o "recebidos" ignora os agrupados', async () => {
    fake = falsoBanco(() => []);
    await lerTurnos(new Date('2026-12-02T12:00:00Z'), 144);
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
    assert.ok(r.casos.length > 0);
    assert.ok(r.casos.every((c) => c.unidade === 'doutor-hernia-salto' && c.nome === 'Salto'));
  });

  it('carga cheia em pedaços de no máximo 6 dias, cada um dentro do teto', async () => {
    fake = falsoBanco(() => []);
    await lerParte(PARTES[0], new Date('2026-12-02T12:30:00Z'));
    assert.equal(fake.chamadas.length, 6);
    for (const c of fake.chamadas) assert.ok(c.valores.includes(PEDACO_H), 'pedaço de 144 h');
  });

  it('depois da carga cheia só relê as últimas horas e troca as horas do cache', async () => {
    const hora = (h: number) => new Date(`2026-12-02T${String(h).padStart(2, '0')}:00:00Z`);
    let rodada = 0;
    fake = falsoBanco(() => (rodada === 0 ? [{ slug: 'u', nome: 'Doutor Hérnia U', cat: 'sessao_web', hora: hora(11), n: 3, exemplo: 'a', ultimo: null }] : [{ slug: 'u', nome: 'Doutor Hérnia U', cat: 'sessao_web', hora: hora(11), n: 9, exemplo: 'b', ultimo: null }]));
    const antes = await lerParte(PARTES[0], new Date('2026-12-02T12:10:00Z'));
    assert.equal(antes.casos.length, 6); // a mesma linha em cada um dos 6 pedaços do fake
    rodada = 1;
    fake.chamadas.length = 0;
    const depois = await lerParte(PARTES[0], new Date('2026-12-02T12:40:00Z'));
    assert.equal(fake.chamadas.length, 1, 'uma consulta só');
    assert.ok(fake.chamadas[0].valores.includes(INCREMENTO_H + 1));
    // as 6 linhas velhas da hora 11 saíram e entrou a nova
    assert.deepEqual(depois.casos.map((c) => c.n), [9]);
  });

  it('"sumiu em 48 h": a janela de cada pedaço termina 48 h antes e os pedaços fecham sem buraco', async () => {
    fake = falsoBanco(() => []);
    const sumiu = PARTES.find((p) => p.nome === 'sumiu') as (typeof PARTES)[number];
    await lerParte(sumiu, new Date('2026-12-02T12:10:00Z'));
    assert.equal(fake.chamadas.length, 6);
    for (const c of fake.chamadas) {
      assert.match(c.sql, /\(\?::int \+ 48\) \* interval '1 hour'/, 'o limite de baixo recua mais 48 h junto com o de cima');
      assert.match(c.sql, /interval '48 hours'/);
    }
    // o incremento relê só as últimas 7 h (a deslocada de 48 h já está dentro da consulta)
    fake.chamadas.length = 0;
    await lerParte(sumiu, new Date('2026-12-02T12:40:00Z'));
    assert.ok(fake.chamadas[0].valores.includes(INCREMENTO_H + 1));
  });

  it('os passos só contam traces do chat (kommo_chat); o trace sintético (manual) só vale para os passos ALERTA', async () => {
    fake = falsoBanco(() => []);
    await lerPassos(new Date('2026-12-02T12:00:00Z'), 144);
    assert.match(fake.chamadas[0].sql, /e\.channel = 'kommo_chat' OR \(e\.channel = 'manual' AND s\.title ~ '\^ALERTA'\)/);
  });

  it('cache velho (24 h) ou lacuna maior que o incremento volta à carga cheia', async () => {
    fake = falsoBanco(() => []);
    await lerParte(PARTES[0], new Date('2026-12-02T12:10:00Z'));
    fake.chamadas.length = 0;
    await lerParte(PARTES[0], new Date('2026-12-02T20:10:00Z')); // 8 h depois: o incremento de 6 h não cobre
    assert.equal(fake.chamadas.length, 6);
    fake.chamadas.length = 0;
    await lerParte(PARTES[0], new Date('2026-12-03T20:30:00Z')); // 24 h depois da última carga cheia
    assert.equal(fake.chamadas.length, 6);
  });

  it('a falha de uma parte no incremento não mexe no cache dela e a rodada seguinte tenta de novo', async () => {
    fake = falsoBanco(() => []);
    await lerParte(PARTES[0], new Date('2026-12-02T12:10:00Z'));
    fake.restaurar();
    fake = falsoBanco(() => new Error('statement timeout'));
    await assert.rejects(lerParte(PARTES[0], new Date('2026-12-02T12:40:00Z')), /statement timeout/);
    fake.restaurar();
    fake = falsoBanco(() => []);
    await lerParte(PARTES[0], new Date('2026-12-02T13:10:00Z'));
    assert.equal(fake.chamadas.length, 1);
  });

  it('lê a data de mudança das automações de lembrete e de SLA (e só dessas)', async () => {
    const em = new Date('2026-11-27T12:00:00Z');
    fake = falsoBanco((c) => (/unit_automacoes/.test(c.sql) ? [{ slug: 'u', grupo: 'lembrete', em }] : []));
    const r = await lerRadar(new Date('2026-12-02T12:00:00Z'));
    assert.deepEqual(r.mudancas, [{ unidade: 'u', grupo: 'lembrete', em: em.getTime() }]);
    const q = fake.chamadas.find((c) => /unit_automacoes/.test(c.sql)) as Chamada;
    const arrays = q.valores.filter(Array.isArray) as string[][];
    assert.deepEqual(arrays[0], [...AUTOMACOES_DO_GRUPO.lembrete, ...AUTOMACOES_DO_GRUPO.sla]);
  });

  it('se a leitura da configuração falhar, lembrete e repasse ficam de fora (e o resto segue)', async () => {
    fake = falsoBanco((c) => (/unit_automacoes/.test(c.sql) ? new Error('boom') : []));
    const r = await lerRadar(new Date('2026-12-02T12:00:00Z'));
    assert.equal(r.cobertas.has('lembrete_repetido'), false);
    assert.equal(r.cobertas.has('repasse_sem_dono'), false);
    assert.equal(r.cobertas.has('sessao_web'), true);
    assert.ok(r.falhas.includes('config'));
  });

  it('idioma, repasse, paciente e sumiu só contam conversas do chat (kommo_chat), como os denominadores', async () => {
    fake = falsoBanco(() => []);
    await lerRadar(new Date('2026-12-02T12:00:00Z'));
    for (const re of [/m\.role = 'assistant' AND c\.channel = 'kommo_chat'/, /sla_alert_at/, /m\.role = 'user' AND c\.channel = 'kommo_chat'/, /c\.channel = 'kommo_chat' AND c\.last_message_at/]) {
      assert.ok(fake.chamadas.some((c) => re.test(c.sql) && /c\.channel = 'kommo_chat'/.test(c.sql)), String(re));
    }
  });

  it('o exemplo que nasce da conversa leva o prefixo `conversa:` (o texto não chama de trace)', async () => {
    fake = falsoBanco(() => []);
    await lerRadar(new Date('2026-12-02T12:00:00Z'));
    const ate = fake.chamadas.filter((c) => /AS exemplo/.test(c.sql) && /conversation_id|sla_alert_at/.test(c.sql));
    assert.ok(ate.length >= 4);
    for (const c of ate) assert.ok(c.valores.includes('conversa:'), c.sql.slice(0, 60));
  });

  it('nomeCurto tira o prefixo da rede', () => {
    assert.equal(nomeCurto('Doutor Hérnia Salto'), 'Salto');
    assert.equal(nomeCurto('Doutor Digital'), 'Doutor Digital');
  });
});

describe('radar-erros-banco: limpeza e cegueira', () => {
  it('apaga só as linhas velhas do próprio radar (radar-msg e radar-resumo, com mais de 7 dias)', async () => {
    const chamadas: unknown[] = [];
    const original = prisma.vigiaAlerta.deleteMany;
    (prisma.vigiaAlerta as unknown as { deleteMany: unknown }).deleteMany = async (a: unknown) => (chamadas.push(a), { count: 0 });
    try {
      await limparLinhasVelhas(new Date('2026-12-10T12:00:00Z'));
    } finally {
      (prisma.vigiaAlerta as unknown as { deleteMany: unknown }).deleteMany = original;
    }
    const w = (chamadas[0] as { where: { OR: Array<{ chave: { startsWith: string } }>; abertoEm: { lt: Date } } }).where;
    assert.deepEqual(w.OR.map((x) => x.chave.startsWith), ['radar-msg:', 'radar-resumo:']);
    assert.equal(w.abertoEm.lt.toISOString(), '2026-12-03T12:00:00.000Z');
  });

  it('o aviso de leitura cega espera 3 h de relógio', () => {
    assert.equal(CEGUEIRA_AVISA_APOS_MS, 3 * 3_600_000);
  });
});

describe('radar-erros-banco: resumo das 8 h', () => {
  function mem() {
    const m = new Map<string, EstadoAlerta>();
    const store: EstadoStore = {
      async listar() { return [...m.values()]; },
      async abrir(chave, a, v) { m.set(chave, { chave, abertoEm: a, ultimoVistoEm: v, ultimoAvisoEm: null, lembretes: 0, resolvidoEm: null }); },
      async visto() {},
      async avisou(chave, q) { const e = m.get(chave); if (e) e.ultimoAvisoEm = q; },
      async fechar(chave, q) { const e = m.get(chave); if (e) e.resolvidoEm = q; },
    };
    return { m, store };
  }
  const ix = indexar({ casos: [], dens: [] });
  const em = (h: number, min = 0) => new Date(Date.UTC(2026, 11, 2, h + 3, min)); // Brasília

  it('sai uma vez por dia e não repete', async () => {
    const { store } = mem();
    const enviados: string[] = [];
    const enviar = async (t: string) => (enviados.push(t), true);
    assert.equal(await enviarOResumo(ix, { falhas: [] }, em(8, 5), store, enviar), 'enviado');
    assert.equal(await enviarOResumo(ix, { falhas: [] }, em(8, 35), store, enviar), 'ja-enviado');
    assert.equal(enviados.length, 1);
    assert.match(enviados[0], /^📡 Radar da Sofia · 01\/12/);
  });

  it('fora da hora não sai', async () => {
    const { store } = mem();
    assert.equal(await enviarOResumo(ix, { falhas: [] }, em(7, 30), store, async () => true), 'nao-e-hora');
    assert.equal(await enviarOResumo(ix, { falhas: [] }, em(13, 0), store, async () => true), 'nao-e-hora');
  });

  it('se o canal recusar, desfaz a marca e a próxima rodada tenta de novo', async () => {
    const { store, m } = mem();
    let aceita = false;
    const enviar = async () => aceita;
    assert.equal(await enviarOResumo(ix, { falhas: [] }, em(8, 5), store, enviar), 'falhou');
    assert.equal(m.get('radar-resumo:2026-12-02')?.ultimoAvisoEm, null);
    aceita = true;
    assert.equal(await enviarOResumo(ix, { falhas: [] }, em(8, 35), store, enviar), 'enviado');
  });

  it('a marca é gravada ANTES do envio: erro de banco depois do envio não vira reenvio', async () => {
    const { store } = mem();
    const enviados: string[] = [];
    const quebra: EstadoStore = { ...store, async fechar() { throw new Error('banco caiu'); } };
    const enviar = async (t: string) => (enviados.push(t), true);
    assert.equal(await enviarOResumo(ix, { falhas: [] }, em(8, 5), quebra, enviar), 'enviado');
    assert.equal(await enviarOResumo(ix, { falhas: [] }, em(8, 35), quebra, enviar), 'ja-enviado');
    assert.equal(enviados.length, 1);
  });

  it('leitura incompleta não vira "dia limpo": espera, e perto do fim da janela avisa que não leu', async () => {
    const { store } = mem();
    const enviados: string[] = [];
    const enviar = async (t: string) => (enviados.push(t), true);
    assert.equal(leituraCompleta({ falhas: ['turnos'] }), false);
    assert.equal(leituraCompleta({ falhas: ['juiz'] }), true);
    assert.equal(await enviarOResumo(ix, { falhas: ['turnos'] }, em(8, 5), store, enviar), 'leitura-incompleta');
    assert.equal(enviados.length, 0);
    assert.equal(await enviarOResumo(ix, { falhas: ['turnos'] }, em(11, 5), store, enviar), 'enviado');
    assert.match(enviados[0], /hoje não consegui ler o banco/);
    assert.ok(!/Nenhum erro marcado/.test(enviados[0]));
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

describe('radar-erros-banco: leitura dos passos parte dos passos da janela (57014 em 03/12/2026)', () => {
  let fake: ReturnType<typeof falsoBanco>;
  beforeEach(() => esquecerOCache());
  afterEach(() => fake?.restaurar());

  /** O trecho do SQL de um passo: sem espaços repetidos, para a asserção não depender de recuo. */
  const compacto = (sql: string) => sql.replace(/\s+/g, ' ');

  it('os passos: CTE MATERIALIZED filtrado pela janela de created_at e pelo padrão, e só então o join com os traces', async () => {
    fake = falsoBanco(() => []);
    await lerPassos(new Date('2026-12-02T12:00:00Z'), 144);
    const sql = compacto(fake.chamadas[0].sql);
    // a janela e o padrão estão DENTRO do CTE, antes de qualquer join (o plano parte do índice de created_at dos passos)
    assert.match(sql, /p AS MATERIALIZED \( SELECT s\.trace_id, s\.title, s\.created_at FROM execution_steps s CROSS JOIN t WHERE s\.created_at >= t\.agora - \(\?::int \* interval '1 hour'\) AND s\.created_at <= t\.agora AND s\.title ~\* \? \)/);
    assert.ok(sql.indexOf('execution_traces e') > sql.indexOf('AND s.title ~* ?'), 'o join com os traces vem depois do filtro');
    // semântica mantida: só kommo_chat; manual só nos ALERTA; a 1ª categoria que pega, na ordem
    assert.match(sql, /e\.channel = 'kommo_chat' OR \(e\.channel = 'manual' AND s\.title ~ '\^ALERTA'\)/);
    assert.match(sql, /e\.created_at >= t\.agora - \(\?::int \* interval '1 hour'\) - interval '1 day'/);
    assert.match(sql, /WITH ORDINALITY AS q\(id, pat, ord\) WHERE s\.title ~\* q\.pat ORDER BY q\.ord LIMIT 1/);
  });

  it('o denominador de repasses ("Handoff carimbado") também parte dos passos da janela', async () => {
    fake = falsoBanco(() => []);
    await lerRadar(new Date('2026-12-02T12:00:00Z'));
    const sql = fake.chamadas.map((c) => compacto(c.sql)).find((s) => /Handoff carimbado/.test(s)) ?? '';
    assert.match(sql, /p AS MATERIALIZED \( SELECT s\.trace_id, s\.created_at FROM execution_steps s CROSS JOIN t WHERE s\.created_at >= .* AND s\.title ~\* '\^Handoff carimbado' \)/);
  });

  it('o índice de created_at dos passos está no schema e na migration (idempotente, uma instrução só, CONCURRENTLY)', () => {
    const schema = readFileSync(new URL('../../prisma/schema.prisma', import.meta.url), 'utf8');
    const modelo = /model ExecutionStep \{[\s\S]*?\n\}/.exec(schema)?.[0] ?? '';
    assert.match(modelo, /@@index\(\[createdAt\]\)/);
    const dir = new URL('../../prisma/migrations/', import.meta.url);
    const pasta = readdirSync(dir).find((n) => n.endsWith('_execution_steps_created_at_idx'));
    assert.ok(pasta, 'migration do índice');
    const sql = readFileSync(new URL(`${pasta}/migration.sql`, dir), 'utf8')
      .split('\n')
      .filter((l) => !l.trim().startsWith('--'))
      .join('\n')
      .trim();
    // CONCURRENTLY não roda dentro de transação: tem de ser a única instrução do arquivo
    assert.equal(sql.split(';').filter((x) => x.trim()).length, 1);
    assert.match(sql, /^CREATE INDEX CONCURRENTLY IF NOT EXISTS "execution_steps_created_at_idx" ON "execution_steps"\("created_at"\);$/);
  });
});
