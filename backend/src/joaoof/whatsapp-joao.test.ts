import { test } from 'node:test';
import assert from 'node:assert/strict';
import { destinoZapDoJoao, dividirParaZap, enviarPelosCanais, LIMITE_ZAP, whatsappDoJoaoofLigado, type DestinoZap } from './whatsapp-joao.js';

const env = (o: Record<string, string>) => o as NodeJS.ProcessEnv;
const BASE = { JOAOOF_LIGADO: 'ligado', JOAOOF_WHATSAPP: 'ligado', EVOLUTION_ALERT_URL: 'http://evolution.teste/message/sendText/x', EVOLUTION_ALERT_HEADER: 'apikey', EVOLUTION_ALERT_VALUE: 'segredo-de-teste', ALERTA_WHATSAPP_NUMERO: '5500000000001' };

function espioes(telegramOk = true, zapOk = true) {
  const tg: string[] = [];
  const zap: (DestinoZap & { texto: string })[] = [];
  return {
    tg,
    zap,
    deps: (e: Record<string, string>) => ({
      env: env(e),
      telegram: async (t: string) => {
        tg.push(t);
        if (!telegramOk) throw new Error('telegram fora');
        return true;
      },
      enviarZap: async (a: DestinoZap & { texto: string }) => {
        zap.push(a);
        return zapOk ? ('ok' as const) : ('recusado' as const);
      },
    }),
  };
}

test('com JOAOOF_WHATSAPP=ligado o resumo sai nos 2 canais, para o número do alerta', async () => {
  const s = espioes();
  assert.equal(await enviarPelosCanais('Resumo das 8h', s.deps(BASE)), true);
  assert.deepEqual(s.tg, ['Resumo das 8h']);
  assert.equal(s.zap.length, 1);
  assert.equal(s.zap[0].texto, 'Resumo das 8h');
  assert.equal(s.zap[0].numero, '5500000000001');
});

test('JOAOOF_WHATSAPP_NUMERO tem prioridade sobre o ALERTA_WHATSAPP_NUMERO', async () => {
  const s = espioes();
  await enviarPelosCanais('oi', s.deps({ ...BASE, JOAOOF_WHATSAPP_NUMERO: '5500000000002' }));
  assert.equal(s.zap[0].numero, '5500000000002');
});

test('nunca grupo: JID, id de grupo só com dígitos (18) e id antigo com hífen não viram destino; o zap não é chamado e há warn', async () => {
  for (const n of ['120363000000000000@g.us', '5500000000001@s.whatsapp.net', '120363000000000000', '5511999999999-1600000000', '1203630000000000']) {
    assert.equal(destinoZapDoJoao(env({ ...BASE, JOAOOF_WHATSAPP_NUMERO: n })), null, n);
    const s = espioes();
    assert.equal(await enviarPelosCanais('aviso', s.deps({ ...BASE, JOAOOF_WHATSAPP_NUMERO: n })), true, 'o Telegram segue');
    assert.equal(s.zap.length, 0, `zap chamado com ${n}`);
  }
});

test('telefone com DDI de 12 e 13 dígitos (e 10, 15) passa', () => {
  for (const n of ['550000000001', '5500000000001', '5500000001', '550000000000001']) {
    assert.equal(destinoZapDoJoao(env({ ...BASE, JOAOOF_WHATSAPP_NUMERO: n }))?.numero, n, n);
  }
  assert.equal(destinoZapDoJoao(env({ ...BASE, JOAOOF_WHATSAPP_NUMERO: '5500000000000001' })), null, '16 dígitos');
});

test('zap `incerto` (conectou e ficou sem resposta) conta como entregue e não reenvia', async () => {
  const chamadas: string[] = [];
  const ok = await enviarPelosCanais('aviso', {
    env: env(BASE),
    telegram: async () => false,
    enviarZap: async (a) => (chamadas.push(a.texto), 'incerto' as const),
  });
  assert.equal(ok, true);
  assert.deepEqual(chamadas, ['aviso']);
});

test('texto que pede resposta ganha «(responda no Telegram)» SÓ na cópia do zap', async () => {
  const s = espioes();
  const t = 'Pendências\nResponda do seu jeito: "feito", "passa pra Lia"…';
  await enviarPelosCanais(t, s.deps(BASE));
  assert.equal(s.tg[0], t);
  assert.equal(s.zap.at(-1)?.texto.endsWith('(responda no Telegram)'), true);
  const s2 = espioes();
  await enviarPelosCanais('Sem pergunta', s2.deps(BASE));
  assert.equal(s2.zap[0].texto, 'Sem pergunta');
});

test('texto > 1500 vira partes <= 1500 (UTF-16, como a Evolution conta), em ordem, sem partir emoji', async () => {
  const linha = 'resumo do dia 😀👩‍⚕️ com acento ação\n';
  const texto = linha.repeat(200);
  const partes = dividirParaZap(texto);
  assert.ok(partes.length > 1);
  for (const p of partes) {
    assert.ok(p.length <= LIMITE_ZAP, `parte com ${p.length} unidades`);
    assert.doesNotMatch(p, /[\uD800-\uDBFF]$/, 'terminou no meio de um par substituto');
    assert.doesNotMatch(p, /^[\uDC00-\uDFFF]/, 'começou no meio de um par substituto');
    assert.doesNotMatch(p, /\u200D$/, 'terminou no meio de um emoji composto');
    assert.doesNotMatch(p, /^\u200D/, 'começou no meio de um emoji composto');
  }
  // em ordem e sem perder nada: tirando o espaço em branco, as partes coladas são o texto
  assert.equal(partes.join('').replace(/\s+/g, ''), texto.replace(/\s+/g, ''));
  // o corte cai em fim de linha, não no meio da frase
  for (const p of partes) assert.ok(p.endsWith('ação'), p.slice(-20));
  const s = espioes();
  await enviarPelosCanais(texto, s.deps(BASE));
  assert.deepEqual(s.zap.map((z) => z.texto), partes);
  assert.equal(s.tg[0], texto, 'o Telegram recebe o texto inteiro');
});

test('sem separador nenhum corta no limite UTF-16 sem partir o emoji (cada 😀 vale 2 unidades; 👩‍⚕️ é um grafema só)', () => {
  const emoji = dividirParaZap('😀'.repeat(LIMITE_ZAP));
  assert.equal(emoji.length, 2);
  assert.equal(emoji[0].length, LIMITE_ZAP);
  assert.equal(emoji.join(''), '😀'.repeat(LIMITE_ZAP));
  const composto = dividirParaZap('👩‍⚕️'.repeat(400));
  assert.ok(composto.length > 1);
  for (const p of composto) {
    assert.ok(p.length <= LIMITE_ZAP);
    assert.equal(p.replace(/👩‍⚕️/gu, ''), '', 'o emoji composto foi partido');
  }
});

test('texto curto, vazio e só espaço', () => {
  assert.deepEqual(dividirParaZap('oi'), ['oi']);
  assert.deepEqual(dividirParaZap('   \n '), []);
});

test('o número do João é normalizado (+, espaço e parênteses saem) e lixo não vira destino', () => {
  assert.equal(destinoZapDoJoao(env({ ...BASE, JOAOOF_WHATSAPP_NUMERO: '+55 (00) 900000001' }))?.numero, '5500900000001');
  assert.equal(destinoZapDoJoao(env({ ...BASE, JOAOOF_WHATSAPP_NUMERO: '123' })), null);
});

test('zap entrega só parte do texto longo e o Telegram falha: conta como entregue (não reenvia o que já saiu)', async () => {
  let n = 0;
  const ok = await enviarPelosCanais('linha longa\n'.repeat(300), {
    env: env(BASE),
    telegram: async () => false,
    enviarZap: async () => (++n === 1 ? 'ok' : 'recusado'),
  });
  assert.ok(n > 1);
  assert.equal(ok, true);
});

test('Telegram falha e zap ok -> true, sem lançar', async () => {
  const s = espioes(false, true);
  assert.equal(await enviarPelosCanais('aviso', s.deps(BASE)), true);
  assert.equal(s.zap.length, 1);
});

test('zap falha e Telegram ok -> true; os dois falham -> false', async () => {
  assert.equal(await enviarPelosCanais('aviso', espioes(true, false).deps(BASE)), true);
  assert.equal(await enviarPelosCanais('aviso', espioes(false, false).deps(BASE)), false);
});

test('zap que lança não derruba o Telegram nem o retorno', async () => {
  const tg: string[] = [];
  const ok = await enviarPelosCanais('aviso', {
    env: env(BASE),
    telegram: async (t) => (tg.push(t), true),
    enviarZap: async () => {
      throw new Error('evolution caiu');
    },
  });
  assert.equal(ok, true);
  assert.equal(tg.length, 1);
});

test('desligado (padrão, vazio ou lixo) -> o zap não é chamado', async () => {
  for (const v of [undefined, '', 'desligado', 'talvez']) {
    const s = espioes();
    const e: Record<string, string> = { ...BASE };
    if (v === undefined) delete e.JOAOOF_WHATSAPP;
    else e.JOAOOF_WHATSAPP = v;
    assert.equal(await enviarPelosCanais('aviso', s.deps(e)), true);
    assert.equal(s.zap.length, 0, `JOAOOF_WHATSAPP=${String(v)}`);
    assert.equal(s.tg.length, 1);
  }
  assert.equal(whatsappDoJoaoofLigado(env({})), false);
});

test('sem a configuração da Evolution o zap fica de fora e o Telegram segue', async () => {
  const s = espioes();
  const { EVOLUTION_ALERT_URL: _u, ...semUrl } = BASE;
  assert.equal(await enviarPelosCanais('aviso', s.deps(semUrl)), true);
  assert.equal(s.zap.length, 0);
});

test('seco e desligado do Joaoof: nada no zap, mesmo com JOAOOF_WHATSAPP=ligado', async () => {
  for (const modo of ['seco', 'desligado']) {
    const s = espioes(false, true);
    assert.equal(await enviarPelosCanais('aviso', s.deps({ ...BASE, JOAOOF_LIGADO: modo })), false);
    assert.equal(s.zap.length, 0, modo);
  }
});
