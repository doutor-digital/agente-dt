import { test } from 'node:test';
import assert from 'node:assert/strict';
import { numerosDoKapso, diaVale, ehFeriado, julgarEvolution, julgarKapso, julgarBatimento, dentroDaJanela, decidir, conferirTudo, LEMBRETE_MS } from './vigia-extra.mjs';

const H = (hBrasilia) => Date.UTC(2026, 11, 17, hBrasilia + 3, 0, 0); // hora de Brasília → ms

test('Evolution: só «open» é ok', () => {
  assert.equal(julgarEvolution(200, { instance: { state: 'open' } }).estado, 'ok');
  assert.equal(julgarEvolution(200, { instance: { state: 'close' } }).estado, 'falha');
  assert.equal(julgarEvolution(200, { instance: { state: 'connecting' } }).estado, 'falha');
  assert.equal(julgarEvolution(401, null).estado, 'falha');
  assert.equal(julgarEvolution(null, null).estado, 'falha');
});

test('Kapso: CONNECTED e qualidade ≠ RED', () => {
  assert.equal(julgarKapso(200, { status: 'CONNECTED', quality_rating: 'GREEN' }).estado, 'ok');
  assert.equal(julgarKapso(200, { status: 'CONNECTED', quality_rating: 'YELLOW' }).estado, 'ok');
  assert.equal(julgarKapso(200, { status: 'CONNECTED', quality_rating: 'RED' }).estado, 'falha');
  assert.equal(julgarKapso(200, { status: 'FLAGGED' }).estado, 'falha');
  assert.equal(julgarKapso(500, null).estado, 'falha');
  assert.equal(julgarKapso(200, { id: '1' }).estado, 'falha', '200 sem status nem qualidade não prova nada');
  assert.equal(julgarKapso(200, { quality_rating: 'GREEN' }).estado, 'falha', 'só a qualidade, sem status, também não prova que está conectado');
});

test('batimento: janela de Brasília, pausado e atraso', () => {
  assert.equal(dentroDaJanela(H(9)), true);
  assert.equal(dentroDaJanela(H(21)), false);
  assert.equal(dentroDaJanela(H(23), '22-06'), true);
  const agora = H(10);
  assert.equal(julgarBatimento(String(agora / 1000 - 5 * 60), agora, '08-20').estado, 'ok');
  assert.equal(julgarBatimento(String(agora / 1000 - 40 * 60), agora, '08-20').estado, 'falha');
  assert.equal(julgarBatimento(String(H(21) / 1000 - 90 * 60), H(21), '08-20').estado, 'desligado'); // PC desliga 20h
  assert.equal(julgarBatimento('pausado', agora, '08-20').estado, 'desligado');
  assert.equal(julgarBatimento('', agora, '08-20').estado, 'desligado');
});

test('decidir: 1 falha não avisa, 2 avisa, lembrete em 2 h, voltou ao normal, desligado zera', () => {
  const t0 = H(10);
  const falha = { evolution9103: { estado: 'falha', resumo: 'estado «close»' } };
  let r = decidir({}, falha, t0);
  assert.equal(r.avisos.length, 0);
  r = decidir(r.estado, falha, t0 + 600_000);
  assert.equal(r.avisos.length, 1);
  assert.equal(r.avisos[0].tipo, 'alerta');
  assert.match(r.avisos[0].texto, /9103/);
  r = decidir(r.estado, falha, t0 + 1_200_000);
  assert.equal(r.avisos.length, 0); // dentro das 2 h
  r = decidir(r.estado, falha, t0 + 600_000 + LEMBRETE_MS);
  assert.equal(r.avisos[0].tipo, 'lembrete');
  r = decidir(r.estado, { evolution9103: { estado: 'ok' } }, t0 + 3 * LEMBRETE_MS);
  assert.equal(r.avisos[0].tipo, 'voltou');
  // ok sem aviso anterior não manda nada; desligado zera em silêncio
  assert.equal(decidir({}, { kapso: { estado: 'ok' } }, t0).avisos.length, 0);
  assert.deepEqual(decidir({ vigia: { falhas: 5, avisadoEm: t0 } }, { vigia: { estado: 'desligado' } }, t0).estado.vigia, { falhas: 0, avisadoEm: null });
});

test('sem segredo nenhum: tudo desligado e nenhuma chamada de rede', async () => {
  const orig = globalThis.fetch;
  let chamadas = 0;
  globalThis.fetch = async () => { chamadas++; throw new Error('não devia chamar'); };
  try {
    const r = await conferirTudo(() => '', H(10));
    assert.deepEqual(Object.values(r).map((x) => x.estado), ['desligado', 'desligado', 'desligado']);
    assert.equal(chamadas, 0);
  } finally {
    globalThis.fetch = orig;
  }
});

test('numerosDoKapso: principal primeiro, sem repetição, rótulo opcional, lixo ignorado', () => {
  assert.deepEqual(numerosDoKapso('111111', ''), [{ id: '111111', rotulo: '' }]);
  assert.deepEqual(numerosDoKapso('', ''), []);
  assert.deepEqual(numerosDoKapso('111111', '222222=Clínica B, 111111=repetido\n333333 ; abc=lixo,=sem-id'), [
    { id: '111111', rotulo: '' },
    { id: '222222', rotulo: 'Clínica B' },
    { id: '333333', rotulo: '' },
  ]);
});

test('conferirTudo: um status por número, na ordem; falha de UM não derruba os outros; o rótulo vai no título (aviso), a chave é por posição', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const id = String(url).split('?')[0].split('/').pop();
    const corpo = id === '333333' ? { status: 'DISCONNECTED' } : { status: 'CONNECTED', quality_rating: 'GREEN' };
    return new Response(JSON.stringify(corpo), { status: 200 });
  };
  const env = (k) => ({ KAPSO_API_KEY: 'k', KAPSO_PHONE_NUMBER_ID: '111111', KAPSO_NUMEROS_VIGIADOS: '222222=Clínica B,333333=Clínica C' })[k] ?? '';
  try {
    const r = await conferirTudo(env, H(10));
    assert.deepEqual([r.kapso.estado, r.kapso2.estado, r.kapso3.estado], ['ok', 'ok', 'falha']);
    assert.equal(r.kapso3.titulo, 'número oficial do Kapso (Clínica C)');
    const { avisos } = decidir({ [r.kapso3.chaveEstado]: { falhas: 1, avisadoEm: null } }, r, H(10));
    assert.equal(avisos.length, 1);
    assert.match(avisos[0].texto, /Kapso \(Clínica C\) com problema: status DISCONNECTED/);
  } finally {
    globalThis.fetch = orig;
  }
});

test('batimento: sábado e domingo não cobram; segunda cedo (valor de sexta) e os primeiros 30 min da janela não são falha; depois, é', () => {
  const seg = (h, m = 0) => Date.UTC(2026, 11, 21, h + 3, m, 0); // segunda 21/12/2026, hora de Brasília
  const sab = (h, m = 0) => Date.UTC(2026, 11, 19, h + 3, m, 0); // sábado 19/12/2026
  assert.equal(diaVale(seg(10)), true);
  assert.equal(diaVale(sab(10)), false);
  assert.equal(diaVale(sab(10), '0-6'), true);
  const sextaAnoite = String(Date.UTC(2026, 11, 18, 23, 0, 0) / 1000);
  assert.equal(julgarBatimento(sextaAnoite, sab(10), '08-20').estado, 'desligado', 'sábado com o PC desligado: sem alerta');
  assert.equal(julgarBatimento(sextaAnoite, seg(8, 10), '08-20').estado, 'desligado', 'segunda 08:10: o PC acabou de ligar');
  assert.equal(julgarBatimento(sextaAnoite, seg(8, 29), '08-20').estado, 'desligado');
  assert.equal(julgarBatimento(sextaAnoite, seg(8, 31), '08-20').estado, 'falha', 'passou a carência e o batimento é de sexta: aí é falha');
  assert.match(julgarBatimento(sextaAnoite, seg(10), '08-20').resumo, /gh do PC/, 'a mensagem lembra do login do gh');
});

test('decidir: o estado é gravado pela chave do hash e só das conferências de hoje (número que saiu da lista não fica no cache)', () => {
  const r = decidir({ 'kapso:velho': { falhas: 4, avisadoEm: 1 } }, { kapso: { estado: 'falha', resumo: 'x', chaveEstado: 'kapso:abc' } }, H(10));
  assert.deepEqual(Object.keys(r.estado), ['kapso:abc']);
  assert.equal(r.estado['kapso:abc'].falhas, 1);
  // reordenar a lista (o mesmo id em outra posição) mantém o estado do número
  const a = decidir({}, { kapso2: { estado: 'falha', resumo: 'x', chaveEstado: 'kapso:abc' } }, H(10));
  const b = decidir(a.estado, { kapso3: { estado: 'falha', resumo: 'x', chaveEstado: 'kapso:abc' } }, H(10) + 600_000);
  assert.equal(b.avisos.length, 1, 'a 2ª falha do MESMO número avisa, mesmo em outra posição da lista');
});

test('batimento: 25/12 e 01/01 não cobram (feriado fixo, configurável)', () => {
  const natal = Date.UTC(2026, 11, 25, 13, 0, 0); // sexta 25/12, 10h em Brasília
  const antigo = String(Date.UTC(2026, 11, 24, 23, 0, 0) / 1000);
  assert.equal(ehFeriado(natal), true);
  assert.equal(ehFeriado(Date.UTC(2027, 0, 1, 13, 0, 0)), true);
  assert.equal(ehFeriado(Date.UTC(2026, 11, 28, 13, 0, 0)), false);
  assert.equal(julgarBatimento(antigo, natal, '08-20').estado, 'desligado');
  assert.equal(julgarBatimento(antigo, natal, '08-20', 20, '1-5', '12-26').estado, 'falha', 'lista própria troca os feriados');
});

test('batimento: lock ausente (o script do PC grava 0) diz «lock não encontrado», não «29 milhões de min»', () => {
  const agora = Date.UTC(2026, 11, 21, 13, 0, 0); // segunda 10h
  const r = julgarBatimento('0', agora, '08-20');
  assert.equal(r.estado, 'falha');
  assert.match(r.resumo, /lock não encontrado/);
  assert.ok(!/min\b/.test(r.resumo.replace(/\(.*\)/, '')), 'sem número de minutos absurdo');
});
