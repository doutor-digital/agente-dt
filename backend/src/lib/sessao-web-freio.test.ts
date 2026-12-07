import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  contaComSessaoMorta,
  contasMortas,
  decidirFreio,
  devolverVezDoTeste,
  ehRecusaDeSessao,
  liberarCriacaoDeToken,
  registrarSessaoMorta,
  registrarSessaoViva,
  SESSAO_WEB_REPROVA_MS,
  type DepsDoFreio,
  type LinhaDoFreio,
} from './sessao-web-freio.js';
import { problemaDeSessaoWeb, montarTextoDeCanal, rodarVigiaDeCanais, type ViaDoAviso } from './vigia-canais.js';
import { storeEmMemoria } from './vigia-rede-memoria.js';

const H = 3_600_000;
const t = (iso: string) => new Date(iso);

/** Banco de mentira: uma tabela de contas + a hora da última sessão provada. */
function bancoFalso(inicial: LinhaDoFreio[] = [], ultimoOkDaSessao: Date | null = null) {
  const linhas = new Map(inicial.map((l) => [l.unitId, { ...l }]));
  const estado = { ultimoOkDaSessao, leituras: 0 };
  const deps: DepsDoFreio = {
    async ler(id) {
      estado.leituras += 1;
      const l = linhas.get(id);
      return l ? { ...l } : null;
    },
    async sessaoRenovadaEm() {
      return estado.ultimoOkDaSessao;
    },
    async reservarTeste(id, anterior, agora) {
      const l = linhas.get(id);
      if (!l || !l.mortaDesde) return false;
      if ((l.ultimoTesteEm?.getTime() ?? null) !== (anterior?.getTime() ?? null)) return false;
      l.ultimoTesteEm = agora;
      return true;
    },
    async gravarMorta(u, erro, agora) {
      const l = linhas.get(u.id);
      if (!l) linhas.set(u.id, { unitId: u.id, slug: u.slug, mortaDesde: agora, ultimoTesteEm: agora, voltouEm: null, ultimoErro: erro });
      else {
        l.mortaDesde ??= agora;
        l.ultimoTesteEm = agora;
        l.ultimoErro = erro;
      }
    },
    async devolverVez(id) {
      const l = linhas.get(id);
      if (l?.mortaDesde) l.ultimoTesteEm = null;
    },
    async gravarViva(id, agora) {
      const l = linhas.get(id);
      if (l?.mortaDesde) Object.assign(l, { mortaDesde: null, voltouEm: agora, ultimoErro: null });
    },
    async listarMortas() {
      return [...linhas.values()].filter((l) => l.mortaDesde);
    },
  };
  return { deps, linhas, estado };
}
const morta = (id: string, desde: string, teste: string | null): LinhaDoFreio => ({
  unitId: id, slug: id, mortaDesde: t(desde), ultimoTesteEm: teste ? t(teste) : null, voltouEm: null, ultimoErro: 'HTTP 401',
});

test('só 401/403 abrem o disjuntor; timeout, 5xx e rede (status indefinido) não', () => {
  assert.equal(ehRecusaDeSessao(401), true);
  assert.equal(ehRecusaDeSessao(403), true);
  for (const s of [undefined, 400, 404, 429, 500, 502, 503, 504]) assert.equal(ehRecusaDeSessao(s), false, String(s));
});

test('decisão: viva libera; morta testada há pouco bloqueia; passou a espera ou sessão renovada depois do teste reprova', () => {
  const agora = t('2026-12-02T18:00:00Z');
  assert.equal(decidirFreio(null, agora, null), 'liberar');
  assert.equal(decidirFreio({ mortaDesde: null, ultimoTesteEm: t('2026-12-02T17:59:00Z') }, agora, null), 'liberar');
  const recente = { mortaDesde: t('2026-09-16T00:00:00Z'), ultimoTesteEm: t('2026-12-02T17:00:00Z') };
  assert.equal(decidirFreio(recente, agora, null), 'bloquear', 'testada há 1 h');
  assert.equal(decidirFreio(recente, agora, t('2026-09-15T18:01:00Z')), 'bloquear', 'a sessão provada é ANTERIOR ao teste');
  assert.equal(decidirFreio(recente, agora, t('2026-12-02T17:30:00Z')), 'reprovar', 'sessão renovada depois do último teste: reabre na hora');
  assert.equal(decidirFreio({ ...recente, ultimoTesteEm: t('2026-12-02T14:59:00Z') }, agora, null), 'reprovar', 'passou das 3 h');
  assert.equal(decidirFreio({ ...recente, ultimoTesteEm: null }, agora, null), 'reprovar', 'nunca testada');
  assert.equal(SESSAO_WEB_REPROVA_MS, 3 * H);
});

test('contaComSessaoMorta: só leitura, não reserva nada — e erro de banco vira «tenta»', async () => {
  const agora = t('2026-12-02T18:00:00Z');
  const b = bancoFalso([morta('a', '2026-09-16T00:00:00Z', '2026-12-02T17:30:00Z')]);
  assert.equal(await contaComSessaoMorta({ id: 'a' }, agora, b.deps), true);
  assert.equal(await contaComSessaoMorta({ id: 'a' }, agora, b.deps), true, 'perguntar de novo não gasta o re-teste');
  assert.equal(b.linhas.get('a')!.ultimoTesteEm!.toISOString(), '2026-12-02T17:30:00.000Z');
  assert.equal(await contaComSessaoMorta({ id: 'sem-linha' }, agora, b.deps), false);
  const quebrado: DepsDoFreio = { ...b.deps, ler: async () => { throw new Error('banco fora'); } };
  assert.equal(await contaComSessaoMorta({ id: 'a' }, agora, quebrado), false);
});

test('re-teste: com a conta morta, UM turno ganha a vez; os outros seguem bloqueados até a próxima espera', async () => {
  const b = bancoFalso([morta('a', '2026-09-16T00:00:00Z', '2026-12-02T14:00:00Z')]);
  const agora = t('2026-12-02T18:00:00Z');
  const r = await Promise.all([1, 2, 3, 4, 5].map(() => liberarCriacaoDeToken({ id: 'a' }, agora, b.deps)));
  assert.equal(r.filter(Boolean).length, 1, 'só um dos cinco turnos simultâneos testa o Kommo');
  assert.equal(await liberarCriacaoDeToken({ id: 'a' }, t('2026-12-02T18:30:00Z'), b.deps), false, 'meia hora depois: bloqueada');
  assert.equal(await liberarCriacaoDeToken({ id: 'a' }, t('2026-12-02T21:01:00Z'), b.deps), true, '3 h depois: outro re-teste');
});

test('a sessão renovada (script grava ultimo_ok) reabre a conta morta na hora, sem esperar as 3 h', async () => {
  const b = bancoFalso([morta('a', '2026-09-16T00:00:00Z', '2026-12-02T17:50:00Z')], t('2026-09-15T18:01:00Z'));
  const agora = t('2026-12-02T18:00:00Z');
  assert.equal(await liberarCriacaoDeToken({ id: 'a' }, agora, b.deps), false);
  b.estado.ultimoOkDaSessao = t('2026-12-02T17:55:00Z'); // o João rodou kommo-renovar-sessao-web.sh gravar
  assert.equal(await liberarCriacaoDeToken({ id: 'a' }, agora, b.deps), true);
});

test('ciclo: 401 abre (guarda o «desde»), segundo 401 não zera o «desde», token criado fecha e marca a volta', async () => {
  const b = bancoFalso();
  const u = { id: 'u1', slug: 'doutor-hernia-salto' };
  await registrarSessaoMorta(u, 401, t('2026-12-02T10:00:00Z'), b.deps);
  await registrarSessaoMorta(u, 403, t('2026-12-02T13:00:00Z'), b.deps);
  const l = b.linhas.get('u1')!;
  assert.equal(l.mortaDesde!.toISOString(), '2026-12-02T10:00:00.000Z');
  assert.equal(l.ultimoErro, 'HTTP 403');
  assert.equal(l.ultimoTesteEm!.toISOString(), '2026-12-02T13:00:00.000Z');
  await registrarSessaoViva(u, t('2026-12-02T20:00:00Z'), b.deps);
  assert.equal(l.mortaDesde, null);
  assert.equal(l.voltouEm!.toISOString(), '2026-12-02T20:00:00.000Z');
  assert.equal(await contaComSessaoMorta(u, t('2026-12-02T20:01:00Z'), b.deps), false);
});

test('o disjuntor nunca derruba a resposta: erro de banco ao registrar é engolido', async () => {
  const quebrado: DepsDoFreio = {
    ...bancoFalso().deps,
    gravarMorta: async () => { throw new Error('x'); },
    gravarViva: async () => { throw new Error('x'); },
    ler: async () => { throw new Error('x'); },
    reservarTeste: async () => { throw new Error('x'); },
    devolverVez: async () => { throw new Error('x'); },
    listarMortas: async () => { throw new Error('x'); },
  };
  await devolverVezDoTeste({ id: 'a' }, quebrado);
  assert.deepEqual(await contasMortas(quebrado), [], 'banco fora = nenhuma conta para re-testar');
  await registrarSessaoMorta({ id: 'a', slug: 'a' }, 401, new Date(), quebrado);
  await registrarSessaoViva({ id: 'a' }, new Date(), quebrado);
  assert.equal(await liberarCriacaoDeToken({ id: 'a' }, new Date(), quebrado), true, 'sem banco: comportamento de antes (tenta)');
});

// ── vigia: um aviso, lembrete, voltou ───────────────────────────────────────────────────

test('vigia: 23 contas caindo juntas = UM aviso (com a contagem e os nomes), lembrete a cada 2 h, UM «voltou» com prova', async () => {
  const store = Object.assign(storeEmMemoria(), { avisouVia: async () => {} });
  const mandados: Array<{ texto: string; soTelegram: boolean }> = [];
  const enviar = async (texto: string, o: { daInstanciaDoAviso: boolean }): Promise<ViaDoAviso | null> => (mandados.push({ texto, soTelegram: o.daInstanciaDoAviso }), 'telegram');
  const slugs = Array.from({ length: 23 }, (_, i) => `conta-${String(i + 1).padStart(2, '0')}`);
  const desde = t('2026-12-02T12:00:00Z'); // 09:00 Brasília
  const rodar = (iso: string, mortas: string[], volta: Date | null) =>
    rodarVigiaDeCanais({
      problemas: [problemaDeSessaoWeb(mortas.map((slug) => ({ slug, mortaDesde: desde })), volta, t(iso))],
      prefixos: ['sessaoweb:'], store, enviar, agora: t(iso),
    });

  const r1 = await rodar('2026-12-02T12:10:00Z', slugs, null);
  assert.equal(r1.length, 1, '23 contas, um aviso só');
  assert.equal(r1[0].acao, 'novo');
  assert.match(r1[0].texto!, /^🔌 SESSÃO WEB DO KOMMO MORTA — 23 conta\(s\): conta-01, conta-02, conta-03, conta-04, conta-05, conta-06 e mais 17\./);
  assert.match(r1[0].texto!, /kommo-renovar-sessao-web-joao\.sh/);
  assert.equal(mandados[0].soTelegram, true, 'cookie do Kommo é assunto do João: não vai para o grupo da equipe');

  assert.equal((await rodar('2026-12-02T13:10:00Z', slugs, null)).length, 0, '1 h depois: quieto');
  const r3 = await rodar('2026-12-02T14:30:00Z', slugs, null);
  assert.equal(r3[0].acao, 'lembrete');
  assert.match(r3[0].texto!, /^🔌 Sessão web do Kommo ainda morta há 2h30: 23 conta\(s\)/);

  // 20 contas voltam, 3 não: o problema continua aberto (nada de «voltou» pela metade)
  assert.equal((await rodar('2026-12-02T15:00:00Z', slugs.slice(0, 3), t('2026-12-02T14:50:00Z'))).length, 0);
  // todas voltam: 1 «voltou»
  const r5 = await rodar('2026-12-02T15:30:00Z', [], t('2026-12-02T15:20:00Z'));
  assert.equal(r5.length, 1);
  assert.equal(r5[0].acao, 'voltou');
  assert.match(r5[0].texto!, /^✅ Sessão web do Kommo voltou: áudio, botões e cartão de chegada funcionam de novo \(ficou 3h30 fora\)\.$/);
  assert.equal((await rodar('2026-12-02T16:30:00Z', [], t('2026-12-02T15:20:00Z'))).length, 0, 'depois de resolvido: quieto');
});

test('vigia: sem NENHUMA conta morta e sem aviso aberto não diz nada; «ninguém morta» sem prova de volta não fecha o aviso', async () => {
  const store = Object.assign(storeEmMemoria(), { avisouVia: async () => {} });
  const enviar = async (): Promise<ViaDoAviso | null> => 'telegram';
  const agora = t('2026-12-02T12:00:00Z');
  assert.equal((await rodarVigiaDeCanais({ problemas: [problemaDeSessaoWeb([], null, agora)], prefixos: ['sessaoweb:'], store, enviar, agora })).length, 0);
  await rodarVigiaDeCanais({ problemas: [problemaDeSessaoWeb([{ slug: 'a', mortaDesde: agora }], null, agora)], prefixos: ['sessaoweb:'], store, enviar, agora });
  const depois = t('2026-12-02T13:00:00Z');
  const r = await rodarVigiaDeCanais({ problemas: [problemaDeSessaoWeb([], null, depois)], prefixos: ['sessaoweb:'], store, enviar, agora: depois });
  assert.equal(r.length, 0, 'sem token criado depois do aviso, silêncio não prova que voltou');
});

test('o aviso diz o que o Kommo respondeu de verdade (401, 403…) e que token de chat válido segue valendo', () => {
  const agora = t('2026-12-02T12:05:00Z');
  const p = problemaDeSessaoWeb([{ slug: 'a', mortaDesde: t('2026-12-02T12:00:00Z'), erro: 'HTTP 403' }, { slug: 'b', mortaDesde: t('2026-12-02T12:01:00Z'), erro: 'HTTP 401' }], null, agora);
  const texto = montarTextoDeCanal(p, 'novo', { agora, desde: t('2026-12-02T12:00:00Z') });
  assert.match(texto, /recusou \(HTTP 403, HTTP 401\)/);
  assert.match(texto, /token de chat válido segue até ele vencer/);
});

test('o texto do aviso não leva cookie nem dado de paciente', () => {
  const p = problemaDeSessaoWeb([{ slug: 'doutor-hernia-salto', mortaDesde: t('2026-12-02T12:00:00Z') }], null, t('2026-12-02T12:05:00Z'));
  const texto = montarTextoDeCanal(p, 'novo', { agora: t('2026-12-02T12:05:00Z'), desde: t('2026-12-02T12:00:00Z') });
  assert.doesNotMatch(texto, /session_id=|refresh_token=|\d{8,}|@/);
});

test('re-teste sem resposta do Kommo (timeout/5xx) devolve a vez: a conta não fica 3 h sem tentar à toa', async () => {
  const b = bancoFalso([morta('a', '2026-09-16T00:00:00Z', '2026-12-02T14:00:00Z')]);
  assert.equal(await liberarCriacaoDeToken({ id: 'a' }, t('2026-12-02T18:00:00Z'), b.deps), true);
  assert.equal(await liberarCriacaoDeToken({ id: 'a' }, t('2026-12-02T18:01:00Z'), b.deps), false, 'enquanto o teste corre, os outros esperam');
  await devolverVezDoTeste({ id: 'a' }, b.deps);
  assert.equal(await liberarCriacaoDeToken({ id: 'a' }, t('2026-12-02T18:02:00Z'), b.deps), true, 'com a vez devolvida, o próximo turno testa');
  assert.deepEqual(await contasMortas(b.deps), ['a']);
});

test('vigia: o lembrete do João (soTelegram) não leva junto o da equipe — cada rota tem o seu', async () => {
  const store = Object.assign(storeEmMemoria(), { avisouVia: async () => {} });
  const mandados: Array<{ texto: string; soTelegram: boolean }> = [];
  const enviar = async (texto: string, o: { daInstanciaDoAviso: boolean }): Promise<ViaDoAviso | null> => (mandados.push({ texto, soTelegram: o.daInstanciaDoAviso }), 'telegram');
  const desde = t('2026-12-02T12:00:00Z');
  const sessao = (agora: Date) => problemaDeSessaoWeb([{ slug: 'a', mortaDesde: desde }], null, agora);
  const silencio = (agora: Date) => ({
    chave: 'canal:u:waba', tipo: 'silencio' as const, ativo: true, inicioEm: desde, vistoEm: agora,
    dados: { unidade: 'Caxias', canal: 'API oficial', origin: 'waba', esperado: 30, fuso: 'America/Sao_Paulo', ultima: desde.toISOString() },
    podeFechar: () => false,
  });
  const rodar = (iso: string) => rodarVigiaDeCanais({ problemas: [sessao(t(iso)), silencio(t(iso))], prefixos: ['sessaoweb:', 'canal:'], store, enviar, agora: t(iso) });
  await rodar('2026-12-02T12:10:00Z');
  assert.equal(mandados.length, 2, 'dois avisos novos, um por problema');
  mandados.length = 0;
  await rodar('2026-12-02T14:30:00Z'); // 2 h depois: lembrete devido (fora do silêncio noturno)
  assert.equal(mandados.length, 2, 'dois lembretes, um por rota');
  const doJoao = mandados.find((m) => /Sessão web do Kommo/.test(m.texto))!;
  const daEquipe = mandados.find((m) => /Caxias/.test(m.texto))!;
  assert.equal(doJoao.soTelegram, true);
  assert.equal(daEquipe.soTelegram, false, 'o lembrete do canal continua podendo ir ao grupo');
  assert.doesNotMatch(doJoao.texto, /Caxias/);
  assert.doesNotMatch(daEquipe.texto, /Sessão web/);
});

// ── fuso: o script que o João roda grava `ultimo_ok`, o Prisma lê ─────────────────────────────────────────────

/** Executa o `gravar` de verdade (bash) com curl e ssh de mentira e devolve o SQL que ele mandaria ao banco. Só cookies falsos. */
const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '../../../ops/kommo-renovar-sessao-web-joao.sh');
const pastas: string[] = [];
after(() => { for (const d of pastas) rmSync(d, { recursive: true, force: true }); });
function sqlQueOScriptManda(): string {
  const d = mkdtempSync(join(tmpdir(), 'renovar-sh-'));
  pastas.push(d);
  mkdirSync(join(d, 'bin'));
  mkdirSync(join(d, 'home/Kommo-Integracao/_replicacao'), { recursive: true });
  writeFileSync(join(d, 'home/Kommo-Integracao/_replicacao/kommo_web_cookies.txt'), 'session_id=sid-falso\nrefresh_token=rt-falso\n');
  writeFileSync(join(d, 'bin/curl'), '#!/usr/bin/env bash\nprintf \'{"access_token":"x"}\\n200\'\n');
  writeFileSync(join(d, 'bin/ssh'), `#!/usr/bin/env bash\ncat >> "${d}/sql"\n`);
  chmodSync(join(d, 'bin/curl'), 0o755);
  chmodSync(join(d, 'bin/ssh'), 0o755);
  const r = spawnSync('bash', [SCRIPT, 'gravar'], { env: { ...process.env, HOME: join(d, 'home'), PATH: `${join(d, 'bin')}:${process.env.PATH}` }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return readFileSync(join(d, 'sql'), 'utf8');
}

/**
 * O que o Prisma enxerga depois de o banco (America/Sao_Paulo, colunas `timestamp` SEM fuso) guardar a expressão: `now()` guarda a HORA LOCAL
 * (UTC−3), que o Prisma lê como se fosse UTC; `now() AT TIME ZONE 'UTC'` guarda a hora UTC.
 */
function comoOPrismaLe(expressao: string, agoraReal: Date): Date {
  return /AT TIME ZONE 'UTC'/i.test(expressao) ? agoraReal : new Date(agoraReal.getTime() - 3 * H);
}

test('o `gravar` do script grava ultimo_ok e updated_at em UTC (o banco roda em America/Sao_Paulo e o Prisma lê como UTC)', () => {
  const sql = sqlQueOScriptManda();
  assert.match(sql, /ultimo_ok = \(now\(\) AT TIME ZONE 'UTC'\)/);
  assert.match(sql, /updated_at = \(now\(\) AT TIME ZONE 'UTC'\)/);
  assert.doesNotMatch(sql, /(ultimo_ok|updated_at) = now\(\)/, 'nada de now() puro');
  assert.doesNotMatch(sql, /sid-falso.*sid-falso/s, 'o cookie aparece uma vez só (no UPDATE), nunca em eco');
});

test('reabre NA HORA depois do `gravar` mesmo com o fuso: renovação gravada pelo script × leitura do Prisma', () => {
  const agora = t('2026-12-02T18:00:00Z');
  const testeEm = t('2026-12-02T17:50:00Z'); // último teste da conta, 10 min antes
  const gravouAs = t('2026-12-02T17:55:00Z'); // o João rodou o `gravar` aqui
  const linha = { mortaDesde: t('2026-09-16T00:00:00Z'), ultimoTesteEm: testeEm };
  const sql = sqlQueOScriptManda();
  const expr = /ultimo_ok = (\([^)]*\)[^,]*|now\(\))/.exec(sql)![0];
  assert.equal(decidirFreio(linha, agora, comoOPrismaLe(expr, gravouAs)), 'reprovar', 'com o script corrigido a renovação aparece');
  // o erro de antes: `now()` puro vira 14:55 «UTC», anterior ao teste das 17:50 → o freio continuava bloqueando por 3 h
  assert.equal(decidirFreio(linha, agora, comoOPrismaLe('now()', gravouAs)), 'bloquear', 'a versão antiga NÃO reabria');
});

test('aviso fecha mesmo quando a única conta morta saiu do escopo (desativada, sem token histórico)', () => {
  const abertoEm = t('2026-12-02T12:00:00Z');
  const estado = { chave: 'sessaoweb:rede', abertoEm, ultimoVistoEm: abertoEm, ultimoAvisoEm: abertoEm, lembretes: 0, resolvidoEm: null };
  const agora = t('2026-12-03T12:00:00Z');
  assert.equal(problemaDeSessaoWeb([], null, agora, false).podeFechar(estado), false, 'sem prova e sem mudança de escopo: não fecha');
  assert.equal(problemaDeSessaoWeb([], null, agora, true).podeFechar(estado), true, 'escopo esvaziado: fecha');
  assert.equal(problemaDeSessaoWeb([{ slug: 'a', mortaDesde: abertoEm }], null, agora, true).podeFechar(estado), false, 'ainda há conta morta: não fecha');
});
