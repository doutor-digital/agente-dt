/**
 * Fotos dos contatos pela Evolution da unidade: configuração (nasce desligada), mapa unidade → instância, quem entra, a volta devagar (teto, falhas, seco) e a consulta à Evolution.
 * Nomes, telefones e chaves são de mentira.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  INTERVALO_MINIMO_MS,
  AMOSTRA_DO_SO_NULL,
  CICLO_MAXIMO_MS,
  CICLO_MINIMO_MS,
  INTERVALO_MAXIMO_MS,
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
  statusGoneDoChatwoot,
  MOTIVOS_QUE_PAUSAM,
  PAUSA_ENTRE_CONFERENCIAS_MS,
  PAUSA_MS,
  aoFimDaVolta,
  REGRA_DA_FOTO,
  REGRA_DA_PAUSA,
  pausarUnidade,
  unidadePausada,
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
  assert.equal(c.tetoPorDia, 60, 'o padrão diário é 60, maior que a amostra de 30');
  assert.equal(TETO_PADRAO, 60);
  assert.ok(TETO_PADRAO > AMOSTRA_DO_SO_NULL);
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

test('config: teto diário de 30 a 150 (padrão 60); fora disso trava na ponta; lixo volta ao padrão', () => {
  const t = (v: string) => configDasFotos({ CHATWOOT_FOTOS_CONTATOS_TETO_DIA: v }).tetoPorDia;
  assert.equal(t('50'), 50);
  assert.equal(t('5'), TETO_MINIMO, 'abaixo de 30 vale 30: a amostra do «só null» precisa de 30 consultas');
  assert.equal(t('0'), TETO_PADRAO, 'zero e negativo são lixo: voltam ao padrão');
  assert.equal(t('-5'), TETO_PADRAO);
  assert.equal(t('1'), TETO_MINIMO);
  assert.equal(t('150'), 150);
  assert.equal(t('151'), TETO_TRAVA, 'a variável nunca passa da TRAVA de 150');
  assert.equal(t('999999'), 150);
  assert.equal(t('1e20'), 150);
  assert.equal(t('x'), 60);
  assert.equal(t(''), 60);
  assert.equal(TETO_TRAVA, 150);
  assert.equal(TETO_MINIMO, 30);
});

test('config: o intervalo vai de 3 s a 10 min; fora disso TRAVA na ponta (acima do teto não volta ao padrão)', () => {
  const i = (v: string) => configDasFotos({ CHATWOOT_FOTOS_CONTATOS_INTERVALO_MS: v }).intervaloMs;
  assert.equal(i('500'), INTERVALO_MINIMO_MS);
  assert.equal(i('0'), INTERVALO_MINIMO_MS);
  assert.equal(i('-9'), INTERVALO_MINIMO_MS);
  assert.equal(i('8000'), 8000);
  assert.equal(i('600000'), INTERVALO_MAXIMO_MS);
  assert.equal(i('600001'), INTERVALO_MAXIMO_MS);
  assert.equal(i('9999999999'), INTERVALO_MAXIMO_MS);
  assert.equal(i('x'), INTERVALO_MINIMO_MS);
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

/** O banco de mentira guarda UMA linha por consulta (`ev.linhas`: contato → resultado); `promover` muda a MESMA linha. */
function mundo(o: { respostas?: Array<ResultadoDaBusca | Error>; padrao?: ResultadoDaBusca; tentados?: number[]; ultimas24h?: number; recusaAvatar?: Set<number>; jaTemFoto?: Set<number>; ganhaNoMeio?: Set<number>; chatwootFora?: Set<number>; chatwootStatus?: number; fechada?: boolean } = {}) {
  const ev = { buscas: [] as string[], dormiu: [] as number[], linhas: [] as Array<[number, string]>, avatares: [] as number[], promocoes: 0, checagens: [] as number[] };
  const respostas = [...(o.respostas ?? [])];
  const portas: PortasDasFotos = {
    agora: () => AGORA * 1000,
    dormir: async (ms) => void ev.dormiu.push(ms),
    tentativasDesde: async () => (o.ultimas24h ?? 0) + ev.linhas.length,
    jaTentados: async () => new Set(o.tentados ?? []),
    registrar: async (_c, id, r) => void ev.linhas.push([id, r]),
    promover: async (_c, id) => {
      const l = ev.linhas.find(([i, t]) => i === id && t === 'so-null');
      if (l) {
        l[1] = 'sem-foto';
        ev.promocoes++;
      }
    },
    instanciaAberta: async () => !o.fechada,
    buscarFoto: async (tel) => {
      ev.buscas.push(tel);
      const r = respostas.shift() ?? o.padrao ?? { tipo: 'sem-foto' };
      if (r instanceof Error) throw r;
      return r;
    },
    semFotoAinda: async (id) => {
      if (o.chatwootFora?.has(id)) throw Object.assign(new Error(`Chatwoot ${o.chatwootStatus ?? 500}`), { status: o.chatwootStatus ?? 500 });
      ev.checagens.push(id);
      if (o.ganhaNoMeio?.has(id)) return ev.checagens.filter((x) => x === id).length === 1; // sem foto na 1ª conferência, com foto na 2ª (depois da Evolution)
      return !o.jaTemFoto?.has(id);
    },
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
const SEM: ResultadoDaBusca = { tipo: 'sem-foto' };
const FALHA: ResultadoDaBusca = { tipo: 'falha', fatal: false };
const textos = (ev: { linhas: Array<[number, string]> }) => ev.linhas.map(([, t]) => t);

test('volta SECA: conta os candidatos e não consulta, não grava avatar, não lembra', async () => {
  const { portas, ev } = mundo();
  const { resumo, sobra } = await voltaDasFotos(ALVO, fila(5), { ...CFG, modo: 'seco' }, portas);
  assert.equal(resumo.motivo, 'seco');
  assert.equal(resumo.candidatos, 5);
  assert.equal(resumo.consultados, 0);
  assert.deepEqual([ev.buscas, ev.avatares, ev.linhas, ev.dormiu], [[], [], [], []]);
  assert.equal(sobra.length, 5, 'a fila fica inteira');
});

test('volta SECA: quem já foi tentado dentro da janela não conta', async () => {
  const { portas } = mundo({ tentados: [100, 101] });
  const { resumo } = await voltaDasFotos(ALVO, fila(5), { ...CFG, modo: 'seco' }, portas);
  assert.equal(resumo.candidatos, 3);
});

test('volta: UMA linha por consulta; achou grava o avatar; sem foto antes da 1ª foto nasce «so-null» e é PROMOVIDO (a mesma linha) quando a volta acha uma foto', async () => {
  const { portas, ev } = mundo({ respostas: [SEM, SEM, FOTO, SEM] });
  const r = await voltaDasFotos(ALVO, fila(4), CFG, portas);
  assert.deepEqual([r.resumo.consultados, r.resumo.achou, r.resumo.semFoto, r.resumo.motivo], [4, 1, 3, 'fim']);
  assert.deepEqual(ev.avatares, [102]);
  assert.deepEqual(ev.linhas, [[100, 'sem-foto'], [101, 'sem-foto'], [102, 'achou'], [103, 'sem-foto']], 'quatro consultas, quatro linhas; nenhuma linha nova na promoção');
  assert.equal(ev.promocoes, 2);
  assert.deepEqual(ev.dormiu, [3000, 3000, 3000], 'espera o intervalo ENTRE as consultas (não antes da primeira)');
  assert.equal(r.sobra.length, 0);
});

test('volta: sem foto NENHUMA na volta, tudo fica «so-null» (1 dia): nada vira «sem foto» de 30 dias', async () => {
  const { portas, ev } = mundo();
  const r = await voltaDasFotos(ALVO, fila(5), CFG, portas);
  assert.equal(r.resumo.motivo, 'fim');
  assert.deepEqual(textos(ev), Array(5).fill('so-null'));
  assert.equal(ev.promocoes, 0);
});

test('volta: 100% «sem foto» nas 30 primeiras PARA a volta; ficam «so-null» (1 dia), sem nada a desfazer, e gastam do teto', async () => {
  const { portas, ev } = mundo();
  const r = await voltaDasFotos(ALVO, fila(AMOSTRA_DO_SO_NULL + 5), CFG, portas);
  assert.equal(r.resumo.motivo, 'so-null');
  assert.equal(ev.buscas.length, AMOSTRA_DO_SO_NULL);
  assert.deepEqual(textos(ev), Array(AMOSTRA_DO_SO_NULL).fill('so-null'));
  assert.equal(r.sobra.length, 5);
});

test('volta: uma falha de rede dentro da amostra NÃO é foto: a trava do «só null» continua valendo', async () => {
  const respostas: ResultadoDaBusca[] = Array.from({ length: AMOSTRA_DO_SO_NULL + 1 }, (_, i) => (i === 16 ? FALHA : SEM));
  const { portas, ev } = mundo({ respostas });
  const r = await voltaDasFotos(ALVO, fila(AMOSTRA_DO_SO_NULL + 5), CFG, portas);
  assert.equal(r.resumo.motivo, 'so-null');
  assert.equal(textos(ev).filter((t) => t === 'sem-foto').length, 0);
  assert.equal(textos(ev).filter((t) => t === 'falha').length, 1);
});

test('volta: o teto das últimas 24 h manda — sem folga para a amostra inteira não consulta ninguém', async () => {
  const cheia = mundo({ ultimas24h: 150 });
  const r1 = await voltaDasFotos(ALVO, fila(5), CFG, cheia.portas);
  assert.equal(r1.resumo.motivo, 'teto');
  assert.equal(cheia.ev.buscas.length, 0);
  assert.equal(r1.sobra.length, 5);
  const quase = mundo({ ultimas24h: 130 }); // sobram 20, menos que a amostra de 30
  const r2 = await voltaDasFotos(ALVO, fila(5), CFG, quase.portas);
  assert.equal(quase.ev.buscas.length, 0);
  assert.equal(r2.resumo.motivo, 'teto');
  const justo = mundo({ padrao: FOTO });
  const r3 = await voltaDasFotos(ALVO, fila(10), { ...CFG, tetoPorDia: 4, amostra: 4 }, justo.portas);
  assert.equal(justo.ev.buscas.length, 4, 'teto de 4: só 4 consultas');
  assert.equal(r3.resumo.motivo, 'teto');
  assert.equal(r3.sobra.length, 6, 'o resto fica para amanhã');
});

test('volta: um lote por volta', async () => {
  const { portas, ev } = mundo({ padrao: FOTO });
  const r = await voltaDasFotos(ALVO, fila(LOTE_POR_VOLTA + 10), { ...CFG, tetoPorDia: TETO_TRAVA }, portas);
  assert.equal(ev.buscas.length, LOTE_POR_VOLTA);
  assert.equal(r.resumo.motivo, 'lote');
  assert.equal(r.sobra.length, 10);
});

test('volta: instância NÃO conectada pula a volta sem consultar nem gravar; não saber o estado também', async () => {
  const { portas, ev } = mundo({ fechada: true });
  const r = await voltaDasFotos(ALVO, fila(5), CFG, portas);
  assert.equal(r.resumo.motivo, 'desconectada');
  assert.deepEqual([ev.buscas, ev.linhas, ev.avatares], [[], [], []]);
  assert.equal(r.sobra.length, 5);
  const quebrada = mundo();
  quebrada.portas.instanciaAberta = async () => { throw new Error('rede'); };
  assert.equal((await voltaDasFotos(ALVO, fila(2), CFG, quebrada.portas)).resumo.motivo, 'desconectada');
});

test('volta: a instância que cai NO MEIO da volta para a volta (reconferida a cada 5 consultas)', async () => {
  const m = mundo({ padrao: FOTO });
  let chamadas = 0;
  m.portas.instanciaAberta = async () => ++chamadas <= 1; // abre no portão, cai na 1ª reconferência
  const r = await voltaDasFotos(ALVO, fila(20), CFG, m.portas);
  assert.equal(r.resumo.motivo, 'desconectada');
  assert.equal(m.ev.buscas.length, 5);
});

test('volta: 401/403/404/429 (fatal) PARA a volta e NÃO grava nada no contato: ele continua na fila', async () => {
  const { portas, ev } = mundo({ respostas: [SEM, { tipo: 'falha', fatal: true }] });
  const r = await voltaDasFotos(ALVO, fila(6), CFG, portas);
  assert.equal(r.resumo.motivo, 'fatal');
  assert.equal(ev.buscas.length, 2);
  assert.deepEqual(ev.linhas, [[100, 'so-null']], 'só a consulta que respondeu; o contato da recusa não ganha linha');
  assert.deepEqual(r.sobra.map((c) => c.contatoId), [101, 102, 103, 104, 105], 'o contato da recusa segue na fila');
});

test('volta: 3 falhas SEGUIDAS param a volta; cada uma é uma linha «falha» (1 dia, gasta do teto)', async () => {
  const { portas, ev } = mundo({ respostas: [FALHA, FALHA, FALHA] });
  const r = await voltaDasFotos(ALVO, fila(6), CFG, portas);
  assert.equal(r.resumo.motivo, 'falhas');
  assert.deepEqual(textos(ev), ['falha', 'falha', 'falha']);
  assert.deepEqual(r.sobra.map((c) => c.contatoId), [103, 104, 105]);
});

test('volta: uma falha no meio não para (a contagem zera quando a próxima responde)', async () => {
  const { portas } = mundo({ respostas: [FALHA, FALHA, SEM, FALHA, FALHA, SEM], padrao: SEM });
  const r = await voltaDasFotos(ALVO, fila(6), CFG, portas);
  assert.equal(r.resumo.motivo, 'fim');
  assert.equal(r.resumo.falhas, 4);
});

test('volta: exceção da consulta conta como falha, não derruba a volta', async () => {
  const { portas, ev } = mundo({ respostas: [new Error('socket'), SEM] });
  const r = await voltaDasFotos(ALVO, fila(2), CFG, portas);
  assert.equal(r.resumo.falhas, 1);
  assert.equal(r.resumo.semFoto, 1);
  assert.deepEqual(textos(ev), ['falha', 'so-null']);
});

test('volta: o Chatwoot recusar o avatar NÃO lembra «achou»: grava «falha» (1 dia)', async () => {
  const { portas, ev } = mundo({ respostas: [FOTO], recusaAvatar: new Set([100]) });
  const r = await voltaDasFotos(ALVO, fila(1), CFG, portas);
  assert.deepEqual(textos(ev), ['falha']);
  assert.equal(r.resumo.achou, 0);
});

test('volta: contato já tentado na janela não é consultado de novo', async () => {
  const { portas, ev } = mundo({ tentados: [100] });
  await voltaDasFotos(ALVO, fila(2), CFG, portas);
  assert.equal(ev.buscas.length, 1);
});

test('volta: o contato que JÁ tem foto é conferido no Chatwoot ANTES da Evolution: pula sem consulta, sem linha, sem gastar teto e sem esperar', async () => {
  const { portas, ev } = mundo({ respostas: [SEM, FOTO], jaTemFoto: new Set([100, 101]) });
  const r = await voltaDasFotos(ALVO, fila(4), CFG, portas);
  assert.equal(ev.buscas.length, 2, 'só 102 e 103 foram à Evolution');
  assert.deepEqual(ev.linhas, [[102, 'sem-foto'], [103, 'achou']]);
  assert.equal(r.resumo.jaTinha, 2);
  assert.equal(r.resumo.consultados, 2);
  assert.deepEqual(ev.dormiu, [PAUSA_ENTRE_CONFERENCIAS_MS, PAUSA_ENTRE_CONFERENCIAS_MS, 3000], 'os que pularam esperam só 0,5 s (sem rajada no Chatwoot); entre as duas consultas, 3 s');
  const teto = mundo({ ultimas24h: 0, jaTemFoto: new Set(fila(40).map((c) => c.contatoId).slice(0, 35)), padrao: FOTO });
  const r2 = await voltaDasFotos(ALVO, fila(40), { ...CFG, tetoPorDia: 30, amostra: 4 }, teto.portas);
  assert.equal(teto.ev.buscas.length, 5, '35 pularam sem gastar o teto; só os 5 restantes consultaram');
  assert.equal(r2.resumo.motivo, 'fim');
});

test('volta: o Chatwoot falhar na conferência não é consulta (nada gravado, não gasta teto); 3 seguidas param a volta e NINGUÉM se perde: voltam ao fim da fila', async () => {
  const { portas, ev } = mundo({ chatwootFora: new Set([100, 101, 102]) });
  const r = await voltaDasFotos(ALVO, fila(6), CFG, portas);
  assert.equal(r.resumo.motivo, 'falhas');
  assert.deepEqual([ev.buscas, ev.linhas], [[], []]);
  assert.deepEqual(r.sobra.map((c) => c.contatoId).sort(), [100, 101, 102, 103, 104, 105], 'os 3 que o Chatwoot não deixou conferir seguem na fila');
});

test('volta: 404/410 na conferência (contato apagado ou mesclado) DESCARTA o contato: não volta à fila, não conta como Chatwoot fora e não grava linha', async () => {
  for (const status of [404, 410]) {
    const { portas, ev } = mundo({ chatwootFora: new Set([100, 101, 102, 103]), chatwootStatus: status, padrao: SEM });
    const r = await voltaDasFotos(ALVO, fila(6), CFG, portas);
    assert.equal(r.resumo.motivo, 'fim', `${status}: 4 descartados seguidos NÃO viram «falhas»`);
    assert.equal(r.resumo.descartados, 4);
    assert.equal(r.resumo.falhas, 0);
    assert.deepEqual(ev.linhas.map(([id]) => id), [104, 105], 'só os dois que existem foram à Evolution');
    assert.deepEqual(r.sobra, [], `${status}: a fila esvazia (nenhum dos 4 volta)`);
  }
});

test('volta: erro passageiro (500) na conferência volta ao fim da fila e conta como Chatwoot fora; 404 no meio não zera nem soma essa contagem', async () => {
  const { portas } = mundo({ chatwootFora: new Set([100, 102]), chatwootStatus: 500, padrao: SEM });
  const r = await voltaDasFotos(ALVO, fila(4), CFG, portas);
  assert.equal(r.resumo.falhas, 2);
  assert.deepEqual(r.sobra.map((c) => c.contatoId), [100, 102]);
  const misto = mundo({ chatwootFora: new Set([100, 101, 102, 103]), padrao: SEM });
  misto.portas.semFotoAinda = async (id) => {
    if (id === 101) throw Object.assign(new Error('Chatwoot 404'), { status: 404 });
    if (id <= 103) throw Object.assign(new Error('Chatwoot 500'), { status: 500 });
    return true;
  };
  const r2 = await voltaDasFotos(ALVO, fila(5), CFG, misto.portas);
  assert.equal(r2.resumo.descartados, 1);
  assert.equal(r2.resumo.falhas, 3, 'os 3 erros 500 contam; o 404 no meio não os separa nem os adia');
  assert.equal(r2.resumo.motivo, 'falhas');
  assert.ok(!r2.sobra.some((c) => c.contatoId === 101), 'o 404 saiu da fila');
});

test('status: só 404 e 410 são «o contato não existe mais»', () => {
  assert.equal(statusGoneDoChatwoot(Object.assign(new Error('x'), { status: 404 })), true);
  assert.equal(statusGoneDoChatwoot(Object.assign(new Error('x'), { status: 410 })), true);
  for (const e of [Object.assign(new Error('Chatwoot 404 no texto'), { status: 500 }), new Error('Chatwoot 404 em GET contacts/1'), null, undefined, 'x', { status: '404' }]) assert.equal(statusGoneDoChatwoot(e), false);
});

test('volta: falhas do Chatwoot que NÃO são seguidas (há conferência boa no meio) não param a volta', async () => {
  const { portas } = mundo({ chatwootFora: new Set([100, 102, 104]), jaTemFoto: new Set([101, 103]), padrao: SEM });
  const r = await voltaDasFotos(ALVO, fila(6), CFG, portas);
  assert.equal(r.resumo.motivo, 'fim');
  assert.equal(r.resumo.falhas, 3);
});

test('volta: quem ganha foto ENTRE a conferência e a resposta da Evolution também não é sobrescrito: gasta do teto, fica anotado e confirma a instância', async () => {
  const { portas, ev } = mundo({ respostas: [SEM, FOTO, FOTO], ganhaNoMeio: new Set([101]) });
  const r = await voltaDasFotos(ALVO, fila(3), CFG, portas);
  assert.deepEqual(ev.avatares, [102]);
  assert.deepEqual(ev.linhas, [[100, 'sem-foto'], [101, 'ja-tinha'], [102, 'achou']], 'a foto do 101 já provou a instância: o «so-null» do 100 foi promovido');
  assert.equal(r.resumo.jaTinha, 1);
});

test('volta: a falha também gasta do teto diário (uma linha, gravada na hora)', async () => {
  const apertado = mundo({ respostas: [FALHA, FALHA, SEM, SEM] });
  const r = await voltaDasFotos(ALVO, fila(6), { ...CFG, tetoPorDia: 2, amostra: 2 }, apertado.portas);
  assert.equal(apertado.ev.buscas.length, 2);
  assert.equal(r.resumo.motivo, 'teto');
  assert.deepEqual(textos(apertado.ev), ['falha', 'falha']);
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

test('ciclo: de 20 min a 24 h; acima disso trava em 24 h (o Node trocaria um ciclo maior que 2^31−1 ms por 1 ms)', () => {
  assert.equal(cicloDasFotosMs({}), CICLO_MINIMO_MS);
  assert.equal(CICLO_MINIMO_MS, 20 * 60_000);
  assert.equal(CICLO_MAXIMO_MS, 24 * 60 * 60_000);
  for (const v of ['1000', '60000', '1199999', 'x', '-5', '0', '']) assert.equal(cicloDasFotosMs({ CHATWOOT_FOTOS_CONTATOS_CICLO_MS: v }), CICLO_MINIMO_MS, v);
  assert.equal(cicloDasFotosMs({ CHATWOOT_FOTOS_CONTATOS_CICLO_MS: '3600000' }), 3_600_000);
  for (const v of ['86400001', '2147483648', '9999999999999', '1e20']) assert.equal(cicloDasFotosMs({ CHATWOOT_FOTOS_CONTATOS_CICLO_MS: v }), CICLO_MAXIMO_MS, v);
});

// ── a pausa da unidade (no banco) ───────────────────────────────────────────────────────────────

test('pausa: recusa e «só null» pausam a unidade por 3 h; os outros motivos não', () => {
  assert.deepEqual([...MOTIVOS_QUE_PAUSAM].sort(), ['fatal', 'so-null']);
  for (const m of ['fim', 'teto', 'lote', 'falhas', 'seco', 'sem-candidato', 'desconectada']) assert.ok(!MOTIVOS_QUE_PAUSAM.includes(m), m);
  assert.equal(PAUSA_MS, 3 * 60 * 60_000);
});

test('pausa: grava UMA linha própria no banco (regra `foto-contato-pausa`, conversa 0) e a leitura olha só as últimas 3 h', async () => {
  const { prisma } = await import('./prisma.js');
  const criadas: any[] = [];
  const buscas: any[] = [];
  const falso = { create: async (a: any) => (criadas.push(a.data), a.data), findFirst: async (a: any) => (buscas.push(a.where), buscas.length === 1 ? { id: 1 } : null) };
  const original = Object.getOwnPropertyDescriptor(prisma, 'chatwootReguaDisparo');
  Object.defineProperty(prisma, 'chatwootReguaDisparo', { value: falso, configurable: true, writable: true });
  try {
    await pausarUnidade(2, 'so-null', 5_000_000);
    assert.deepEqual(criadas, [{ caixa: 2, conversationId: 0, regra: REGRA_DA_PAUSA, chave: '5000000', modo: 'ligado', texto: 'so-null' }]);
    assert.notEqual(REGRA_DA_PAUSA, REGRA_DA_FOTO, 'regra própria: não entra na conta do teto de consultas');
    assert.equal(await unidadePausada(2, 5_000_000 + 60_000), true);
    assert.equal(buscas[0].regra, REGRA_DA_PAUSA);
    assert.equal(buscas[0].caixa, 2);
    assert.equal(buscas[0].criadoEm.gte.getTime(), 5_000_000 + 60_000 - PAUSA_MS);
    assert.equal(await unidadePausada(2, 5_000_000 + 4 * 60 * 60_000), false);
  } finally {
    if (original) Object.defineProperty(prisma, 'chatwootReguaDisparo', original);
  }
});

test('fim da volta: recusa e «só null» gravam a pausa; os outros motivos não; banco fora não derruba (só avisa)', async () => {
  const pausas: Array<[number, string]> = [];
  const gravar = (async (c: number, m: string) => void pausas.push([c, m])) as typeof pausarUnidade;
  assert.equal(await aoFimDaVolta(2, 'fatal', gravar), true);
  assert.equal(await aoFimDaVolta(2, 'so-null', gravar), true);
  for (const m of ['fim', 'teto', 'lote', 'falhas', 'seco', 'sem-candidato', 'desconectada']) assert.equal(await aoFimDaVolta(2, m, gravar), false, m);
  assert.deepEqual(pausas, [[2, 'fatal'], [2, 'so-null']]);
  const quebrado = (async () => { throw new Error('banco fora'); }) as typeof pausarUnidade;
  assert.equal(await aoFimDaVolta(2, 'fatal', quebrado), false, 'não lança');
});
