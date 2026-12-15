/**
 * Fotos dos contatos pela Evolution da unidade: configuração (nasce desligada), mapa unidade → instância, quem entra, a volta devagar (teto, falhas, seco) e a consulta à Evolution.
 * Nomes, telefones e chaves são de mentira.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  INTERVALO_MINIMO_MS,
  AMOSTRA_DO_SO_NULL,
  CICLO_MINIMO_MS,
  LOTE_POR_VOLTA,
  TETO_MINIMO,
  TETO_PADRAO,
  TETO_TRAVA,
  cicloDasFotosMs,
  instanciaEstaAberta,
  alvosDaConta,
  buscarFotoNaEvolution,
  candidatoDaConversa,
  candidatosDaCaixa,
  configDasFotos,
  telefoneValido,
  urlDaFotoValida,
  voltaDasFotos,
  type Candidato,
  type PortasDasFotos,
  type ResultadoDaBusca,
} from './chatwoot-fotos-contatos.js';
import type { ConfigChatwootUnidade } from './chatwoot-unidades.js';

const unidade = (o: Partial<ConfigChatwootUnidade> & { slug: string }): ConfigChatwootUnidade =>
  ({ contaId: null, subdominio: null, prefixoModelos: 'demo_', usuarioCelularId: null, gerenteId: null, metaAgendamentosDia: null, kapsoPhoneNumberId: null, wabaId: null, envSufixo: 'DEMO', dadosModelos: {}, caixas: [], ...o }) as unknown as ConfigChatwootUnidade;

// ── configuração ────────────────────────────────────────────────────────────────────────────────

test('config: sem a variável das contas, nada roda; padrões seguros', () => {
  const c = configDasFotos({});
  assert.deepEqual(c.contas, []);
  assert.equal(c.modo, 'seco');
  assert.equal(c.tetoPorDia, 30, 'a 1ª semana é de 30 por dia');
  assert.equal(TETO_PADRAO, 30);
  assert.equal(c.intervaloMs, INTERVALO_MINIMO_MS);
  assert.equal(c.dias, 30);
  assert.equal(c.repetirDias, 30);
});

test('config: contas viram ids inteiros sem repetição; lixo é ignorado', () => {
  assert.deepEqual(configDasFotos({ CHATWOOT_FOTOS_CONTATOS_CONTAS: ' 1, 4 ,x,0,-2,1.5,4' }).contas, [1, 4]);
});

test('config: só «ligado» (escrito assim) liga; qualquer outra coisa é seco', () => {
  assert.equal(configDasFotos({ CHATWOOT_FOTOS_CONTATOS_MODO: 'ligado' }).modo, 'ligado');
  assert.equal(configDasFotos({ CHATWOOT_FOTOS_CONTATOS_MODO: ' LIGADO ' }).modo, 'ligado');
  for (const v of ['', 'seco', 'sim', '1', 'true', 'desligado']) assert.equal(configDasFotos({ CHATWOOT_FOTOS_CONTATOS_MODO: v }).modo, 'seco', v);
});

test('config: o intervalo nunca fica abaixo de 3 s, o teto e os dias têm limites', () => {
  assert.equal(configDasFotos({ CHATWOOT_FOTOS_CONTATOS_INTERVALO_MS: '500' }).intervaloMs, INTERVALO_MINIMO_MS);
  assert.equal(configDasFotos({ CHATWOOT_FOTOS_CONTATOS_INTERVALO_MS: '0' }).intervaloMs, INTERVALO_MINIMO_MS);
  assert.equal(configDasFotos({ CHATWOOT_FOTOS_CONTATOS_INTERVALO_MS: '8000' }).intervaloMs, 8000);
  assert.equal(configDasFotos({ CHATWOOT_FOTOS_CONTATOS_TETO_DIA: '50' }).tetoPorDia, 50);
  assert.equal(configDasFotos({ CHATWOOT_FOTOS_CONTATOS_TETO_DIA: '5' }).tetoPorDia, TETO_MINIMO, 'abaixo de 30 vale 30: a amostra do «só null» precisa de 30 consultas');
  assert.equal(configDasFotos({ CHATWOOT_FOTOS_CONTATOS_TETO_DIA: '1e20' }).tetoPorDia, 150);
  assert.equal(configDasFotos({ CHATWOOT_FOTOS_CONTATOS_TETO_DIA: '150' }).tetoPorDia, 150);
  assert.equal(configDasFotos({ CHATWOOT_FOTOS_CONTATOS_TETO_DIA: '151' }).tetoPorDia, TETO_TRAVA, 'a variável nunca passa da TRAVA de 150');
  assert.equal(configDasFotos({ CHATWOOT_FOTOS_CONTATOS_TETO_DIA: '999999' }).tetoPorDia, 150, 'teto absurdo vale a TRAVA');
  assert.equal(TETO_TRAVA, 150);
  assert.equal(configDasFotos({ CHATWOOT_FOTOS_CONTATOS_TETO_DIA: '0' }).tetoPorDia, 30, 'zero e lixo voltam ao padrão');
  assert.equal(configDasFotos({ CHATWOOT_FOTOS_CONTATOS_TETO_DIA: 'x' }).tetoPorDia, 30);
  assert.equal(configDasFotos({ CHATWOOT_FOTOS_CONTATOS_DIAS: '7' }).dias, 7);
  assert.equal(configDasFotos({ CHATWOOT_FOTOS_CONTATOS_REPETIR_DIAS: '60' }).repetirDias, 60);
});

test('config: chaves por unidade e a URL (sem barra no fim)', () => {
  const c = configDasFotos({ CHATWOOT_FOTOS_EVO_CHAVES: 'demo=abc;outra = def ;sem-chave=;=orfa', CHATWOOT_FOTOS_EVO_URL: 'https://evo.exemplo.test/' });
  assert.deepEqual(c.chaves, { demo: 'abc', outra: 'def' });
  assert.equal(c.url, 'https://evo.exemplo.test');
  assert.equal(configDasFotos({ HISTORICO_EVO_URL: 'https://historico.exemplo.test' }).url, 'https://historico.exemplo.test');
});

// ── o mapa unidade → instância ──────────────────────────────────────────────────────────────────

test('mapa: só unidade da conta e COM instância Evolution; caixa de histórico fica de fora; a instância é a da própria unidade', () => {
  const lista = [
    unidade({ slug: 'a', contaId: null, caixas: [{ id: 2, tipo: 'evolution', instanciaEvolution: 'inst-a' }, { id: 3, tipo: 'cloud' }, { id: 4, tipo: 'historico' }] }),
    unidade({ slug: 'b', contaId: 7, caixas: [{ id: 20, tipo: 'evolution', instanciaEvolution: 'inst-b' }, { id: 21, tipo: 'cloud' }] }),
    unidade({ slug: 'c', contaId: 7, caixas: [{ id: 30, tipo: 'cloud' }] }),
    unidade({ slug: 'd', contaId: 9, caixas: [{ id: 40, tipo: 'evolution', instanciaEvolution: '  ' }] }),
  ];
  assert.deepEqual(alvosDaConta(1, 1, lista), [{ slug: 'a', caixas: [2, 3], caixaEvolution: 2, instancia: 'inst-a' }]);
  assert.deepEqual(alvosDaConta(7, 1, lista), [{ slug: 'b', caixas: [20, 21], caixaEvolution: 20, instancia: 'inst-b' }], 'a unidade c (sem instância) não entra e nunca usa a de b');
  assert.deepEqual(alvosDaConta(9, 1, lista), [], 'instância em branco não vale');
  assert.deepEqual(alvosDaConta(5, 1, lista), []);
});

// ── quem entra ──────────────────────────────────────────────────────────────────────────────────

const AGORA = 1_800_000_000;
const conv = (o: { id?: number; fone?: unknown; foto?: string; atividade?: number; labels?: string[] }) => ({
  id: 1,
  last_activity_at: o.atividade ?? AGORA - 60,
  labels: o.labels ?? [],
  meta: { sender: { id: o.id ?? 10, phone_number: o.fone === undefined ? '+5511999990001' : o.fone, thumbnail: o.foto ?? '' } },
});

test('telefone: só 10 a 15 dígitos', () => {
  assert.equal(telefoneValido('+55 (11) 99999-0001'), '5511999990001');
  assert.equal(telefoneValido('+123456'), null, 'o robô do QR não é paciente');
  assert.equal(telefoneValido(null), null);
  assert.equal(telefoneValido('1234567890123456'), null);
});

test('candidato: sem foto e com telefone entra; com foto, sem telefone, sem id ou de histórico não', () => {
  assert.deepEqual(candidatoDaConversa(conv({}), AGORA - 1000), { contatoId: 10, telefone: '5511999990001', atividade: AGORA - 60 });
  assert.equal(candidatoDaConversa(conv({ foto: 'https://x.test/a.jpg' }), AGORA - 1000), null);
  assert.equal(candidatoDaConversa(conv({ fone: null }), AGORA - 1000), null);
  assert.equal(candidatoDaConversa(conv({ id: 0 }), AGORA - 1000), null);
  assert.equal(candidatoDaConversa(conv({ labels: ['historico'] }), AGORA - 1000), null);
});

test('candidato: conversa mais velha que o corte devolve «velha»', () => {
  assert.equal(candidatoDaConversa(conv({ atividade: AGORA - 5000 }), AGORA - 1000), 'velha');
});

test('leitura da caixa: para no corte, não repete contato (nem entre caixas) e avisa se bateu o teto de páginas', async () => {
  const paginas = [[conv({ id: 1 }), conv({ id: 2 }), conv({ id: 1, atividade: AGORA - 90 })], [conv({ id: 3 }), conv({ id: 4, atividade: AGORA - 9999 }), conv({ id: 5 })]];
  const vistos = new Set<number>([2]); // o contato 2 já veio de outra caixa
  const pedidas: number[] = [];
  const r = await candidatosDaCaixa(async (p) => (pedidas.push(p), paginas[p - 1] ?? []), AGORA - 1000, vistos);
  assert.deepEqual(r.candidatos.map((c) => c.contatoId), [1, 3]);
  assert.equal(r.truncado, false);
  assert.deepEqual(pedidas, [1, 2], 'a conversa 4 é velha: nem pede a página 3');
  const so = await candidatosDaCaixa(async () => [conv({ id: 9 })], AGORA - 1000, new Set(), 2);
  assert.equal(so.truncado, true, 'só 1 contato novo e 2 páginas lidas: bateu o teto');
});

// ── a volta ─────────────────────────────────────────────────────────────────────────────────────

const fila = (n: number): Candidato[] => Array.from({ length: n }, (_, i) => ({ contatoId: 100 + i, telefone: `55119999${String(i).padStart(5, '0')}`, atividade: AGORA - i }));

function mundo(o: { respostas?: Array<ResultadoDaBusca | Error>; padrao?: ResultadoDaBusca; tentados?: number[]; ultimas24h?: number; recusaAvatar?: Set<number>; jaTemFoto?: Set<number>; fechada?: boolean } = {}) {
  const ev = { buscas: [] as string[], dormiu: [] as number[], registros: [] as Array<[number, string]>, avatares: [] as number[], };
  const respostas = [...(o.respostas ?? [])];
  const portas: PortasDasFotos = {
    agora: () => AGORA * 1000,
    dormir: async (ms) => void ev.dormiu.push(ms),
    tentativasDesde: async () => o.ultimas24h ?? 0,
    jaTentados: async () => new Set(o.tentados ?? []),
    registrar: async (_c, id, r) => void ev.registros.push([id, r]),
    instanciaAberta: async () => !o.fechada,
    buscarFoto: async (tel) => {
      ev.buscas.push(tel);
      const r = respostas.shift() ?? o.padrao ?? { tipo: 'sem-foto' };
      if (r instanceof Error) throw r;
      return r;
    },
    semFotoAinda: async (id) => !o.jaTemFoto?.has(id),
    gravarAvatar: async (id) => {
      if (o.recusaAvatar?.has(id)) throw new Error('Chatwoot 422');
      ev.avatares.push(id);
    },
  };
  return { portas, ev };
}
const CFG = { modo: 'ligado' as const, tetoPorDia: 150, intervaloMs: 3000, repetirDias: 30 };
const ALVO = { caixaEvolution: 2 };
const FOTO: ResultadoDaBusca = { tipo: 'foto', url: 'https://pps.exemplo.test/f.jpg' };

test('volta SECA: conta os candidatos e não consulta, não grava avatar, não lembra', async () => {
  const { portas, ev } = mundo();
  const { resumo, sobra } = await voltaDasFotos(ALVO, fila(5), { ...CFG, modo: 'seco' }, portas);
  assert.equal(resumo.motivo, 'seco');
  assert.equal(resumo.candidatos, 5);
  assert.equal(resumo.consultados, 0);
  assert.deepEqual([ev.buscas, ev.avatares, ev.registros, ev.dormiu], [[], [], [], []]);
  assert.equal(sobra.length, 5, 'a fila fica inteira');
});

test('volta SECA: quem já foi tentado dentro da janela não conta', async () => {
  const { portas } = mundo({ tentados: [100, 101] });
  const { resumo } = await voltaDasFotos(ALVO, fila(5), { ...CFG, modo: 'seco' }, portas);
  assert.equal(resumo.candidatos, 3);
});

test('volta ligada: achou grava o avatar e lembra; sem foto só lembra; espera o intervalo ENTRE as consultas (não antes da primeira)', async () => {
  const { portas, ev } = mundo({ respostas: [FOTO, { tipo: 'sem-foto' }, FOTO] });
  const { resumo, sobra } = await voltaDasFotos(ALVO, fila(3), CFG, portas);
  assert.deepEqual([resumo.consultados, resumo.achou, resumo.semFoto, resumo.motivo], [3, 2, 1, 'fim']);
  assert.deepEqual(ev.avatares, [100, 102]);
  assert.deepEqual(ev.registros, [[100, 'achou'], [101, 'sem-foto'], [102, 'achou']]);
  assert.deepEqual(ev.dormiu, [3000, 3000], 'duas esperas para três consultas');
  assert.equal(sobra.length, 0);
});

test('volta ligada: o teto das últimas 24 h manda — sem folga para a amostra inteira não consulta ninguém', async () => {
  const cheia = mundo({ ultimas24h: 150 });
  const r1 = await voltaDasFotos(ALVO, fila(5), CFG, cheia.portas);
  assert.equal(r1.resumo.motivo, 'teto');
  assert.equal(cheia.ev.buscas.length, 0);
  assert.equal(r1.sobra.length, 5);
  const quase = mundo({ ultimas24h: 130 }); // sobram 20, menos que a amostra de 30: a volta espera as vagas voltarem (senão o «só null» nunca seria julgado)
  const r2 = await voltaDasFotos(ALVO, fila(5), CFG, quase.portas);
  assert.equal(quase.ev.buscas.length, 0);
  assert.equal(r2.resumo.motivo, 'teto');
  const justo = mundo({ padrao: FOTO });
  const r3 = await voltaDasFotos(ALVO, fila(10), { ...CFG, tetoPorDia: 4, amostra: 4 }, justo.portas);
  assert.equal(justo.ev.buscas.length, 4, 'teto de 4: só 4 consultas');
  assert.equal(r3.resumo.motivo, 'teto');
  assert.equal(r3.sobra.length, 6, 'o resto fica para amanhã');
});

test('volta ligada: um lote por volta', async () => {
  const { portas, ev } = mundo({ padrao: FOTO });
  const r = await voltaDasFotos(ALVO, fila(LOTE_POR_VOLTA + 10), { ...CFG, tetoPorDia: TETO_TRAVA }, portas);
  assert.equal(ev.buscas.length, LOTE_POR_VOLTA);
  assert.equal(r.resumo.motivo, 'lote');
  assert.equal(r.sobra.length, 10);
});

test('volta ligada: instância NÃO conectada pula a volta sem consultar, sem gravar e sem gastar teto', async () => {
  const { portas, ev } = mundo({ fechada: true });
  const r = await voltaDasFotos(ALVO, fila(5), CFG, portas);
  assert.equal(r.resumo.motivo, 'desconectada');
  assert.deepEqual([ev.buscas, ev.registros, ev.avatares], [[], [], []]);
  assert.equal(r.sobra.length, 5);
  const quebrada = mundo();
  quebrada.portas.instanciaAberta = async () => { throw new Error('rede'); };
  assert.equal((await voltaDasFotos(ALVO, fila(2), CFG, quebrada.portas)).resumo.motivo, 'desconectada', 'não saber o estado = não rodar');
});

test('volta ligada: 100% «sem foto» nas 30 primeiras consultas PARA a volta e ninguém vira «sem foto» por 30 dias (instância freada responde 200 com foto nula)', async () => {
  const { portas, ev } = mundo();
  const r = await voltaDasFotos(ALVO, fila(AMOSTRA_DO_SO_NULL + 5), CFG, portas);
  assert.equal(r.resumo.motivo, 'so-null');
  assert.equal(ev.buscas.length, AMOSTRA_DO_SO_NULL);
  assert.equal(ev.registros.filter(([, t]) => t === 'sem-foto').length, 0, 'nenhum «sem foto» de 30 dias');
  assert.equal(ev.registros.filter(([, t]) => t === 'so-null').length, AMOSTRA_DO_SO_NULL, 'as consultas ficam gravadas (gastam o teto, mesmo após reinício) como «em dúvida» de 1 dia');
  assert.equal(r.sobra.length, 5, 'só os 5 que não foram consultados seguem na fila');
});

test('volta ligada: uma falha de rede dentro da amostra NÃO desliga a trava do «só null»', async () => {
  const respostas: ResultadoDaBusca[] = Array.from({ length: AMOSTRA_DO_SO_NULL + 1 }, (_, i) => (i === 16 ? { tipo: 'falha' as const, fatal: false } : { tipo: 'sem-foto' as const }));
  const { portas, ev } = mundo({ respostas });
  const r = await voltaDasFotos(ALVO, fila(AMOSTRA_DO_SO_NULL + 5), CFG, portas);
  assert.equal(r.resumo.motivo, 'so-null');
  assert.equal(ev.registros.filter(([, t]) => t === 'sem-foto').length, 0);
  assert.equal(ev.registros.filter(([, t]) => t === 'falha').length, 1);
});

test('volta ligada: volta que PARA (recusa ou fim) sem ter visto foto deixa os «sem foto» EM DÚVIDA, nunca lembrados por 30 dias', async () => {
  const fatal: ResultadoDaBusca = { tipo: 'falha', fatal: true };
  const a = mundo({ respostas: [{ tipo: 'sem-foto' }, { tipo: 'sem-foto' }, { tipo: 'sem-foto' }, fatal] });
  const r = await voltaDasFotos(ALVO, fila(10), CFG, a.portas);
  assert.equal(r.resumo.motivo, 'fatal');
  assert.deepEqual(a.ev.registros.map(([, t]) => t).sort(), ['falha', 'so-null', 'so-null', 'so-null']);
  const b = mundo(); // fila curta, tudo sem foto: é dúvida, não «sem foto»
  await voltaDasFotos(ALVO, fila(5), CFG, b.portas);
  assert.deepEqual(b.ev.registros.map(([, t]) => t), Array(5).fill('so-null'));
});

test('volta ligada: a instância que cai NO MEIO da volta para a volta (reconferida a cada 5 consultas)', async () => {
  const m = mundo({ padrao: FOTO });
  let chamadas = 0;
  m.portas.instanciaAberta = async () => ++chamadas <= 1; // abre no portão, cai na 1ª reconferência
  const r = await voltaDasFotos(ALVO, fila(20), CFG, m.portas);
  assert.equal(r.resumo.motivo, 'desconectada');
  assert.equal(m.ev.buscas.length, 5);
});

test('volta ligada: uma foto dentro da amostra prova que a instância responde — os «sem foto» seguram-se e depois valem', async () => {
  const respostas: ResultadoDaBusca[] = Array.from({ length: AMOSTRA_DO_SO_NULL }, (_, i) => (i === AMOSTRA_DO_SO_NULL - 1 ? FOTO : { tipo: 'sem-foto' as const }));
  const { portas, ev } = mundo({ respostas });
  const r = await voltaDasFotos(ALVO, fila(AMOSTRA_DO_SO_NULL), CFG, portas);
  assert.equal(r.resumo.motivo, 'fim');
  assert.equal(ev.registros.filter(([, t]) => t === 'sem-foto').length, AMOSTRA_DO_SO_NULL - 1);
  assert.equal(ev.registros.filter(([, t]) => t === 'achou').length, 1);
});

test('volta ligada: volta curta (menos que a amostra) sem foto nenhuma não é «só null»: lembra normalmente', async () => {
  const { portas, ev } = mundo();
  const r = await voltaDasFotos(ALVO, fila(5), CFG, portas);
  assert.equal(r.resumo.motivo, 'fim');
  assert.equal(ev.registros.length, 5);
});

test('volta ligada: 3 falhas SEGUIDAS param a volta, ficam só «em dúvida» e voltam ao fim da fila', async () => {
  const f: ResultadoDaBusca = { tipo: 'falha', fatal: false };
  const { portas, ev } = mundo({ respostas: [f, f, f] });
  const r = await voltaDasFotos(ALVO, fila(6), CFG, portas);
  assert.equal(r.resumo.motivo, 'falhas');
  assert.equal(ev.buscas.length, 3);
  assert.deepEqual(ev.registros.map(([, t]) => t), ['falha', 'falha', 'falha'], 'falha de rede só fica «em dúvida» por 1 dia (gasta o teto), nunca «sem foto»');
  assert.deepEqual(r.sobra.map((c) => c.contatoId), [103, 104, 105, 100, 101, 102]);
});

test('volta ligada: uma falha no meio não para (zera a contagem quando a próxima dá certo)', async () => {
  const f: ResultadoDaBusca = { tipo: 'falha', fatal: false };
  const { portas } = mundo({ respostas: [f, f, { tipo: 'sem-foto' }, f, f, { tipo: 'sem-foto' }], padrao: { tipo: 'sem-foto' } });
  const r = await voltaDasFotos(ALVO, fila(6), CFG, portas);
  assert.equal(r.resumo.motivo, 'fim');
  assert.equal(r.resumo.falhas, 4);
});

test('volta ligada: recusa da Evolution (fatal) para na hora', async () => {
  const { portas, ev } = mundo({ respostas: [{ tipo: 'falha', fatal: true }] });
  const r = await voltaDasFotos(ALVO, fila(6), CFG, portas);
  assert.equal(r.resumo.motivo, 'fatal');
  assert.equal(ev.buscas.length, 1);
});

test('volta ligada: exceção da consulta conta como falha, não derruba a volta', async () => {
  const { portas } = mundo({ respostas: [new Error('socket'), { tipo: 'sem-foto' }] });
  const r = await voltaDasFotos(ALVO, fila(2), CFG, portas);
  assert.equal(r.resumo.falhas, 1);
  assert.equal(r.resumo.semFoto, 1);
});

test('volta ligada: o Chatwoot recusar o avatar NÃO lembra «achou» (tenta de novo depois)', async () => {
  const { portas, ev } = mundo({ respostas: [FOTO], recusaAvatar: new Set([100]) });
  const r = await voltaDasFotos(ALVO, fila(1), CFG, portas);
  assert.deepEqual(ev.registros.map(([, t]) => t), ['falha'], 'nunca «achou»');
  assert.equal(r.resumo.achou, 0);
  assert.equal(r.resumo.falhas, 1);
  assert.deepEqual(r.sobra.map((c) => [c.contatoId, c.falhas]), [[100, 1]]);
});

test('volta ligada: um contato que sempre falha sai da fila na 3ª vez', async () => {
  const f: ResultadoDaBusca = { tipo: 'falha', fatal: false };
  let fila1: Candidato[] = fila(1);
  for (let i = 0; i < 3; i++) {
    const { portas } = mundo({ respostas: [f] });
    fila1 = (await voltaDasFotos(ALVO, fila1, CFG, portas)).sobra;
  }
  assert.deepEqual(fila1, []);
});

test('volta ligada: contato já tentado na janela não é consultado de novo', async () => {
  const { portas, ev } = mundo({ tentados: [100] });
  await voltaDasFotos(ALVO, fila(2), CFG, portas);
  assert.equal(ev.buscas.length, 1);
});

test('volta ligada: contato que ganhou foto enquanto esperava na fila NÃO é sobrescrito (e não gasta lembrança)', async () => {
  const { portas, ev } = mundo({ respostas: [FOTO, FOTO], jaTemFoto: new Set([100]) });
  const r = await voltaDasFotos(ALVO, fila(2), CFG, portas);
  assert.deepEqual(ev.avatares, [101]);
  assert.deepEqual(ev.registros, [[100, 'ja-tinha'], [101, 'achou']], 'a consulta que não virou avatar fica anotada');
  assert.equal(r.resumo.achou, 1);
  assert.equal(r.resumo.jaTinha, 1);
  const apertada = mundo({ respostas: [FOTO, FOTO, FOTO], jaTemFoto: new Set([100, 101, 102]) });
  const r2 = await voltaDasFotos(ALVO, fila(5), { ...CFG, tetoPorDia: 2, amostra: 2 }, apertada.portas);
  assert.equal(apertada.ev.buscas.length, 2, 'as consultas do caminho «já tinha foto» gastam do teto');
  assert.equal(r2.resumo.motivo, 'teto');
});

test('volta ligada: a falha também gasta do teto diário (gravada na hora, para valer entre voltas e reinícios)', async () => {
  const f: ResultadoDaBusca = { tipo: 'falha', fatal: false };
  const { portas, ev } = mundo({ respostas: [f, f, f], ultimas24h: 0 });
  await voltaDasFotos(ALVO, fila(6), { ...CFG, tetoPorDia: 3, amostra: 3 }, portas);
  assert.deepEqual(ev.registros.map(([, t]) => t), ['falha', 'falha', 'falha']);
  const apertado = mundo({ respostas: [f, f, f, f], ultimas24h: 0 });
  const r = await voltaDasFotos(ALVO, fila(6), { ...CFG, tetoPorDia: 2, amostra: 2 }, apertado.portas);
  assert.equal(apertado.ev.buscas.length, 2, 'duas falhas esgotam o teto de 2: não há terceira consulta');
  assert.equal(r.resumo.motivo, 'teto');
});

// ── a Evolution ─────────────────────────────────────────────────────────────────────────────────

const resp = (status: number, corpo?: unknown): Response => new Response(corpo === undefined ? null : JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } });
const O = { url: 'https://evo.exemplo.test', instancia: 'inst-a', chave: 'chave-falsa', telefone: '5511999990001' };

test('Evolution: pede pela instância e pela chave da unidade, com o número em dígitos', async () => {
  let visto: { url: string; init: RequestInit } | null = null;
  const r = await buscarFotoNaEvolution(O, (async (url: string, init: RequestInit) => ((visto = { url, init }), resp(200, { wuid: '5511999990001@s.whatsapp.net', profilePictureUrl: 'https://pps.exemplo.test/f.jpg' }))) as unknown as typeof fetch);
  assert.deepEqual(r, { tipo: 'foto', url: 'https://pps.exemplo.test/f.jpg' });
  assert.equal(visto!.url, 'https://evo.exemplo.test/chat/fetchProfilePictureUrl/inst-a');
  assert.equal(visto!.init.method, 'POST');
  assert.equal((visto!.init.headers as Record<string, string>).apikey, 'chave-falsa');
  assert.deepEqual(JSON.parse(String(visto!.init.body)), { number: '5511999990001' });
});

test('Evolution: sem foto (url nula ou ausente) é «sem-foto»', async () => {
  assert.deepEqual(await buscarFotoNaEvolution(O, (async () => resp(200, { wuid: 'x@s.whatsapp.net', profilePictureUrl: null })) as unknown as typeof fetch), { tipo: 'sem-foto' });
  assert.deepEqual(await buscarFotoNaEvolution(O, (async () => resp(200, {})) as unknown as typeof fetch), { tipo: 'sem-foto' });
});

test('Evolution: sem o wuid (ou com um que não é de telefone) a foto não vale: na dúvida, sem foto', async () => {
  const url = 'https://pps.exemplo.test/f.jpg';
  for (const corpo of [{ profilePictureUrl: url }, { wuid: '', profilePictureUrl: url }, { wuid: '12345@lid', profilePictureUrl: url }]) {
    assert.deepEqual(await buscarFotoNaEvolution(O, (async () => resp(200, corpo)) as unknown as typeof fetch), { tipo: 'sem-foto' }, JSON.stringify(corpo));
  }
});

test('Evolution: a foto de OUTRO telefone nunca vale (o 9 a mais ou a menos é o mesmo telefone)', async () => {
  const outro = await buscarFotoNaEvolution(O, (async () => resp(200, { wuid: '5511888880002@s.whatsapp.net', profilePictureUrl: 'https://pps.exemplo.test/f.jpg' })) as unknown as typeof fetch);
  assert.deepEqual(outro, { tipo: 'sem-foto' });
  const semNove = await buscarFotoNaEvolution(O, (async () => resp(200, { wuid: '551199990001@s.whatsapp.net', profilePictureUrl: 'https://pps.exemplo.test/f.jpg' })) as unknown as typeof fetch);
  assert.equal(semNove.tipo, 'foto');
});

test('Evolution: endereço que não é https não vale', async () => {
  assert.deepEqual(await buscarFotoNaEvolution(O, (async () => resp(200, { wuid: '5511999990001@s.whatsapp.net', profilePictureUrl: 'http://pps.exemplo.test/f.jpg' })) as unknown as typeof fetch), { tipo: 'sem-foto' });
  assert.equal(urlDaFotoValida('javascript:alert(1)'), null);
  assert.equal(urlDaFotoValida('lixo'), null);
});

test('Evolution: 401, 403, 404 (QUALQUER 404) e 429 param a volta; 400, 5xx e erro de rede só dizem respeito àquele contato', async () => {
  for (const s of [401, 403, 404, 429]) assert.deepEqual(await buscarFotoNaEvolution(O, (async () => resp(s)) as unknown as typeof fetch), { tipo: 'falha', fatal: true }, String(s));
  assert.deepEqual(await buscarFotoNaEvolution(O, (async () => resp(404, { response: { message: ['Not found'] } })) as unknown as typeof fetch), { tipo: 'falha', fatal: true }, 'a Evolution não devolve 404 por número: 404 nunca vira «sem foto»');
  for (const s of [400, 500, 502]) assert.deepEqual(await buscarFotoNaEvolution(O, (async () => resp(s)) as unknown as typeof fetch), { tipo: 'falha', fatal: false }, String(s));
  assert.deepEqual(await buscarFotoNaEvolution(O, (async () => { throw new Error('rede'); }) as unknown as typeof fetch), { tipo: 'falha', fatal: false });
});

test('instância: só «open» vale; pergunta pela instância da unidade e com a chave dela', async () => {
  let visto = '';
  let chave = '';
  const com = (estado: unknown, status = 200) => (async (url: string, init: RequestInit) => ((visto = url), (chave = (init.headers as Record<string, string>).apikey!), resp(status, estado))) as unknown as typeof fetch;
  const I = { url: 'https://evo.exemplo.test', instancia: 'inst-a', chave: 'chave-falsa' };
  assert.equal(await instanciaEstaAberta(I, com({ instance: { instanceName: 'inst-a', state: 'open' } })), true);
  assert.equal(visto, 'https://evo.exemplo.test/instance/connectionState/inst-a');
  assert.equal(chave, 'chave-falsa');
  for (const estado of ['connecting', 'close', 'refused', '']) assert.equal(await instanciaEstaAberta(I, com({ instance: { state: estado } })), false, estado);
  assert.equal(await instanciaEstaAberta(I, com({}, 404)), false);
  assert.equal(await instanciaEstaAberta(I, com(null)), false);
  assert.equal(await instanciaEstaAberta(I, (async () => { throw new Error('rede'); }) as unknown as typeof fetch), false);
});

test('ciclo: nunca menos de 20 min (a variável só alonga)', () => {
  assert.equal(cicloDasFotosMs({}), CICLO_MINIMO_MS);
  assert.equal(CICLO_MINIMO_MS, 20 * 60_000);
  for (const v of ['1000', '60000', '1199999', 'x', '-5', '0', '']) assert.equal(cicloDasFotosMs({ CHATWOOT_FOTOS_CONTATOS_CICLO_MS: v }), CICLO_MINIMO_MS, v);
  assert.equal(cicloDasFotosMs({ CHATWOOT_FOTOS_CONTATOS_CICLO_MS: '3600000' }), 3_600_000);
});
