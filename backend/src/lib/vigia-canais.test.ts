import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CANAL_LITE,
  LIMIARES_CANAIS,
  avaliarSilencio,
  duracaoCurta,
  ehFeriadoNacional,
  esperadoNoIntervalo,
  familiaDoWebhook,
  horasDeReferencia,
  lembrarWebhooksLigados,
  lembreteDe,
  montarTextoDeCanal,
  nomeDoCanal,
  problemaDeEvolution,
  problemaDeSilencio,
  problemaDeLeituraDeWebhooks,
  problemasDaMeta,
  problemasDeWebhooks,
  rodarVigiaDeCanais,
  valorDoTeto,
  type LeituraDaMeta,
  type ProblemaDeCanal,
  type SerieDoCanal,
  type LeituraDeWebhooks,
  type TetosVistos,
  type ViaDoAviso,
  type WebhookDoKommo,
  type WebhooksVistos,
} from './vigia-canais.js';
import { storeEmMemoria } from './vigia-rede-memoria.js';
import { unidadesDosWebhooks } from './vigia-canais-banco.js';

const H = 3_600_000;
const D = 24 * H;
const sp = (iso: string) => new Date(iso); // as datas dos testes vêm em UTC (Z); Brasília = UTC−3

/** 5 semanas de movimento: `taxa(dataUtcDaHora)` pacientes distintos em cada hora, até `ate`. */
function serie(taxa: (hora: Date) => number, ate: Date, extra: Partial<SerieDoCanal> = {}): SerieDoCanal {
  const porHora = new Map<number, number>();
  const ini = Math.floor((ate.getTime() - 36 * D) / H) * H;
  let ultima = new Date(ini);
  for (let h = ini; h < ate.getTime(); h += H) {
    const n = taxa(new Date(h));
    if (n > 0) {
      porHora.set(h, n);
      ultima = new Date(h + 30 * 60_000);
    }
  }
  return { unidade: 'doutor-hernia-caxias', nome: 'Caxias', origin: CANAL_LITE, fuso: 'America/Sao_Paulo', porHora, primeira: new Date(ini), ultima, ...extra };
}
const plano = (n: number) => () => n;

test('esperado do intervalo: soma hora a hora, proporcional nas pontas', () => {
  const agora = sp('2026-11-18T15:00:00Z');
  const s = serie(plano(10), agora);
  assert.equal(esperadoNoIntervalo(s, sp('2026-11-18T12:00:00Z'), sp('2026-11-18T14:30:00Z')), 25);
});

test('degrau 1: 20 pacientes esperados e nenhum chegou = avisa; 15 = ainda não', () => {
  const agora = sp('2026-11-18T15:00:00Z');
  const s = serie(plano(30), agora);
  assert.equal(avaliarSilencio({ ...s, ultima: new Date(agora.getTime() - 40 * 60_000) }, agora).ativo, true, '30/h × 40 min = 20');
  assert.equal(avaliarSilencio({ ...s, ultima: new Date(agora.getTime() - 30 * 60_000) }, agora).ativo, false, '30/h × 30 min = 15');
});

test('degrau 2: 24 h inteiras sem ninguém numa unidade de 1 paciente/hora (fim de semana) avisa; 12 h, não', () => {
  const agora = sp('2026-11-15T20:00:00Z');
  const s = serie(plano(1), agora);
  assert.equal(avaliarSilencio({ ...s, ultima: new Date(agora.getTime() - 12 * H) }, agora).ativo, false);
  assert.equal(avaliarSilencio({ ...s, ultima: new Date(agora.getTime() - 25 * H) }, agora).ativo, true);
});

test('noite: pouco movimento esperado = a noite normal não vira aviso', () => {
  const noite = (h: Date) => ((h.getUTCHours() + 21) % 24 >= 7 && (h.getUTCHours() + 21) % 24 < 22 ? 20 : 0); // 7h–22h em Brasília
  const agora = sp('2026-11-18T10:00:00Z'); // 07:00 em Brasília
  const s = serie(noite, agora, { ultima: sp('2026-11-18T01:00:00Z') }); // última 22:00; silêncio de 9 h de noite
  const a = avaliarSilencio(s, agora);
  assert.equal(a.ativo, false);
  assert.ok((a.esperado ?? 0) < 1, 'madrugada sem tráfego esperado');
});

test('feriado nacional: a segunda-feira de Finados (02/11) se compara com os domingos, não com as outras segundas', () => {
  assert.equal(ehFeriadoNacional(new Date(Date.UTC(2026, 10, 2))), true);
  assert.equal(ehFeriadoNacional(new Date(Date.UTC(2026, 10, 3))), false);
  assert.equal(ehFeriadoNacional(new Date(Date.UTC(2026, 1, 17))), true, 'terça de Carnaval 2026');
  assert.equal(ehFeriadoNacional(new Date(Date.UTC(2026, 3, 3))), true, 'Sexta-feira Santa 2026');
  assert.equal(ehFeriadoNacional(new Date(Date.UTC(2026, 5, 4))), true, 'Corpus Christi 2026');
  const dow = (h: Date) => new Date(h.getTime() - 3 * H).getUTCDay();
  const taxa = (h: Date) => (dow(h) === 0 ? 2 : 30); // domingo parado, resto movimentado
  const feriado = sp('2026-11-02T15:00:00Z'); // segunda 12:00
  const s = serie(taxa, feriado);
  const ultima = new Date(feriado.getTime() - 3 * H);
  assert.equal(avaliarSilencio({ ...s, ultima }, feriado).ativo, false, 'no feriado 3 h sem mensagem é normal (movimento de domingo)');
  const segundaComum = sp('2026-11-09T15:00:00Z');
  const s2 = serie(taxa, segundaComum);
  assert.equal(avaliarSilencio({ ...s2, ultima: new Date(segundaComum.getTime() - 3 * H) }, segundaComum).ativo, true, 'numa segunda comum, 3 h sem ninguém é alarme');
  // a referência de uma terça pula a segunda-feira que caiu em feriado
  const refs = horasDeReferencia(sp('2026-11-09T15:00:00Z').getTime(), 'America/Sao_Paulo', 4);
  assert.ok(!refs.includes(sp('2026-11-02T15:00:00Z').getTime()), 'a segunda de Finados não entra no normal das outras segundas');
});

test('canal novo (menos de 2 semanas): usa a mesma hora dos dias anteriores, com desconto; sem 1 dia de história, não avalia', () => {
  const agora = sp('2026-11-14T14:00:00Z');
  const comecou = sp('2026-11-12T12:00:00Z'); // 2 dias de vida
  const porHora = new Map<number, number>();
  for (let h = comecou.getTime(); h < agora.getTime(); h += H) porHora.set(h, 40);
  const s: SerieDoCanal = { unidade: 'x', nome: 'Caxias', origin: CANAL_LITE, fuso: 'America/Sao_Paulo', porHora, primeira: comecou, ultima: new Date(agora.getTime() - 2 * H) };
  const a = avaliarSilencio(s, agora);
  assert.ok(a.esperado !== null && a.esperado > 0 && a.esperado < 2 * 40, 'o desconto de canal novo (×0,5 com 1 dia) vale');
  const recem = { ...s, primeira: new Date(agora.getTime() - 5 * H) };
  assert.equal(avaliarSilencio({ ...recem, ultima: new Date(agora.getTime() - 2 * H) }, agora).esperado, null);
  assert.equal(problemaDeSilencio({ ...recem, ultima: new Date(agora.getTime() - 2 * H) }, agora), null, 'sem baseline nem entra na lista');
});

test('canal morto há mais de 7 dias (trocado de propósito): não avisa de novo', () => {
  const agora = sp('2026-11-20T15:00:00Z');
  const s = serie(plano(30), agora);
  const a = avaliarSilencio({ ...s, ultima: new Date(agora.getTime() - 8 * D) }, agora);
  assert.equal(a.morto, true);
  assert.equal(a.ativo, false);
});

test('nome do canal e fuso no texto: "WhatsApp Lite (celular)" / "API oficial"', () => {
  assert.equal(nomeDoCanal(CANAL_LITE), 'WhatsApp Lite (celular)');
  assert.equal(nomeDoCanal('waba'), 'API oficial do WhatsApp');
  assert.equal(duracaoCurta(2 * H + 10 * 60_000), '2h10');
  assert.equal(duracaoCurta(40 * 60_000), '40 min');
  assert.equal(duracaoCurta(3 * D + 4 * H), '3 dias e 4h');
});

// -----------------------------------------------------------------------------------------------------------------
// O caso real: Caxias, 27/11 (celular perdeu os aparelhos às 09:30 de Brasília)
// -----------------------------------------------------------------------------------------------------------------
function caxias(agora: Date, ultima: Date) {
  const s = serie(plano(14), agora, { ultima });
  return problemaDeSilencio(s, agora) as ProblemaDeCanal;
}

function envio(via: ViaDoAviso | null = 'grupo') {
  const mandados: Array<{ texto: string; daInstanciaDoAviso: boolean }> = [];
  return { mandados, enviar: async (texto: string, o: { daInstanciaDoAviso: boolean }) => (mandados.push({ texto, ...o }), via) };
}

test('Caxias: 1 aviso quando começa, lembrete a cada 2 h, 1 "voltou" com a duração — e o texto não traz dado de paciente', async () => {
  const store = storeEmMemoria();
  const vias: Array<[string, ViaDoAviso]> = [];
  const loja = Object.assign(store, { avisouVia: async (c: string, v: ViaDoAviso) => void vias.push([c, v]) });
  const ultima = sp('2026-11-27T12:34:00Z'); // 09:34 Brasília
  const e = envio('grupo');
  const rodar = (iso: string, ult = ultima) => {
    const agora = sp(iso);
    return rodarVigiaDeCanais({ problemas: [caxias(agora, ult)], prefixos: ['canal:'], store: loja, enviar: e.enviar, agora });
  };

  const r1 = await rodar('2026-11-27T16:30:00Z'); // 13:30 Brasília: 3h56 de silêncio, esperado ~55
  assert.equal(r1.length, 1);
  assert.equal(r1[0].acao, 'novo');
  assert.equal(r1[0].via, 'grupo');
  assert.match(r1[0].texto!, /^🔴 Caxias · WhatsApp Lite \(celular\): nenhuma mensagem há 3h56 \(o normal nesse horário seria ~55\)\. Provável: o celular desconectou o Kommo\. Reconectar pelo QR\.$/);
  assert.deepEqual(vias, [['canal:doutor-hernia-caxias:com.amocrm.amocrmwa', 'grupo']]);

  assert.equal((await rodar('2026-11-27T17:30:00Z')).length, 0, 'uma hora depois: nada (lembrete só a cada 2 h)');
  const r3 = await rodar('2026-11-27T18:40:00Z'); // 15:40: 2h10 depois do aviso
  assert.equal(r3[0].acao, 'lembrete');
  assert.match(r3[0].texto!, /^🔴 Ainda sem mensagem: Caxias · WhatsApp Lite \(celular\), há 6h06 /);

  // chega mensagem às 10:42 de Brasília do dia seguinte
  const volta = sp('2026-11-28T13:42:00Z');
  const r4 = await rodar('2026-11-28T13:50:00Z', volta);
  assert.equal(r4[0].acao, 'voltou');
  assert.match(r4[0].texto!, /^✅ Caxias voltou · WhatsApp Lite \(celular\): mensagem às 10:42 \(ficou 1 dia e 1h sem chegar nada\)\.$/);
  assert.equal(store.linhas.get('canal:doutor-hernia-caxias:com.amocrm.amocrmwa')?.resolvidoEm instanceof Date, true);
  assert.equal(e.mandados.every((m) => !/\d{8,}|@|paciente/i.test(m.texto)), true, 'nada de telefone, nome ou dado de paciente');
});

test('lembrete não toca de madrugada (22h–7h em Brasília), mas o aviso novo e o "voltou" sim', async () => {
  const store = storeEmMemoria();
  const loja = Object.assign(store, { avisouVia: async () => {} });
  const e = envio('telegram');
  const ultima = sp('2026-11-27T12:34:00Z');
  const rodar = (iso: string, ult = ultima) => rodarVigiaDeCanais({ problemas: [caxias(sp(iso), ult)], prefixos: ['canal:'], store: loja, enviar: e.enviar, agora: sp(iso) });
  await rodar('2026-11-27T16:30:00Z'); // aviso às 13:30
  const saiu: string[] = [];
  for (let t = sp('2026-11-27T17:00:00Z').getTime(); t <= sp('2026-11-28T09:59:00Z').getTime(); t += 10 * 60_000) {
    for (const r of await rodar(new Date(t).toISOString())) saiu.push(`${new Date(t - 3 * H).toISOString().slice(11, 16)} ${r.acao}`);
  }
  // o worker passa de 10 em 10 min: lembretes das 15:30 e das 17:30 (Brasília); nenhum entre 22h e 7h
  assert.deepEqual(saiu.map((x) => x.slice(0, 5)).filter((h) => h >= '22:00' || h < '07:00'), []);
  assert.ok(saiu.some((x) => x.endsWith('lembrete') && x.slice(0, 5) < '22:00'));
  const manha = await rodar('2026-11-28T10:10:00Z'); // 07:10
  assert.equal(manha[0].acao, 'lembrete');
});

test('envio que falha (nem grupo nem Telegram) não marca nada: a próxima rodada tenta de novo', async () => {
  const store = storeEmMemoria();
  const e = envio(null);
  const agora = sp('2026-11-27T16:30:00Z');
  const p = caxias(agora, sp('2026-11-27T12:34:00Z'));
  const r = await rodarVigiaDeCanais({ problemas: [p], prefixos: ['canal:'], store, enviar: e.enviar, agora });
  assert.equal(r[0].via, null);
  assert.equal(store.linhas.get(p.chave)?.ultimoAvisoEm, null);
  const e2 = envio('telegram');
  const r2 = await rodarVigiaDeCanais({ problemas: [p], prefixos: ['canal:'], store, enviar: e2.enviar, agora: new Date(agora.getTime() + 10 * 60_000) });
  assert.equal(r2[0].acao, 'novo');
  assert.equal(r2[0].via, 'telegram');
});

test('só toca nas chaves dos prefixos que rodaram (leitura que falhou não fecha nem abre nada)', async () => {
  const store = storeEmMemoria();
  await store.abrir('evolution:alertas2', sp('2026-11-20T00:00:00Z'), sp('2026-11-20T00:00:00Z'));
  await store.avisou('evolution:alertas2', sp('2026-11-20T00:00:00Z'), false);
  const agora = sp('2026-11-27T16:30:00Z');
  const e = envio('grupo');
  await rodarVigiaDeCanais({ problemas: [], prefixos: ['canal:'], store, enviar: e.enviar, agora });
  assert.equal(store.linhas.get('evolution:alertas2')?.resolvidoEm, null);
  assert.equal(e.mandados.length, 0);
});

test('o lembrete espaça: 2 h no 1º dia, 12 h até o 3º, 1 por dia depois', () => {
  const abertoEm = sp('2026-11-27T12:00:00Z');
  const est = { chave: 'x', abertoEm, ultimoVistoEm: abertoEm, ultimoAvisoEm: abertoEm, lembretes: 0, resolvidoEm: null };
  assert.equal(lembreteDe(est, new Date(abertoEm.getTime() + 5 * H)), LIMIARES_CANAIS.lembreteMs);
  assert.equal(lembreteDe(est, new Date(abertoEm.getTime() + 30 * H)), LIMIARES_CANAIS.lembreteLongoMs);
  assert.equal(lembreteDe(est, new Date(abertoEm.getTime() + 80 * H)), LIMIARES_CANAIS.lembreteDiarioMs);
});

// -----------------------------------------------------------------------------------------------------------------
// Evolution
// -----------------------------------------------------------------------------------------------------------------
test('Evolution: fora do "open" há menos de 10 min = ainda não; há mais = avisa; abriu = voltou', async () => {
  const agora = sp('2026-12-01T12:00:00Z');
  const min = (n: number) => new Date(agora.getTime() - n * 60_000);
  const base = { nome: 'Suzanne - Relatorios', codigo: 401 };
  const recente = problemaDeEvolution({ ...base, estado: 'close', caiuEm: min(5), atualizadoEm: min(5) }, agora, 'Suzanne - Relatorios', min(5));
  assert.equal(recente.ativo, false);
  const velho = problemaDeEvolution({ ...base, estado: 'close', caiuEm: min(30), atualizadoEm: min(30) }, agora, 'Suzanne - Relatorios', min(10));
  assert.equal(velho.ativo, true, '2ª leitura seguida fora (10 min depois da 1ª, com a folga de 1 min)');
  assert.equal(velho.daInstanciaDoAviso, true, 'a instância que entrega o aviso não avisa que caiu: vai pelo Telegram');
  const semVerAinda = problemaDeEvolution({ ...base, estado: 'close', caiuEm: min(30), atualizadoEm: min(30) }, agora, null, null);
  assert.equal(semVerAinda.ativo, false, '1ª vez que o vigia vê fora: espera a próxima leitura (reinício da Evolution deixa tudo em "connecting" por minutos)');
  const atualizando = problemaDeEvolution({ ...base, estado: 'connecting', caiuEm: min(60), atualizadoEm: min(1) }, agora, null, min(40));
  assert.equal(atualizando.ativo, true, 'laço de reconexão que atualiza updatedAt não zera a contagem');
  const outra = problemaDeEvolution({ nome: 'alertas2', estado: 'connecting', caiuEm: sp('2026-10-13T18:41:00Z'), codigo: 401, atualizadoEm: sp('2026-11-12T12:33:00Z') }, agora, 'Suzanne - Relatorios', min(20), null);
  assert.equal(outra.ativo, true);
  assert.equal(outra.daInstanciaDoAviso, false);
  assert.equal(outra.inicioEm.getTime(), min(20).getTime(), 'sem ter visto a instância "open", o "fora desde" é a 1ª leitura do vigia (não o disconnectionAt de outubro)');

  // instância vista "open" há 2 dias que cai de REDE hoje: o disconnectionAt velho (13/10) não vira "fora há 49 dias"
  const redeHoje = problemaDeEvolution({ nome: 'x', estado: 'connecting', caiuEm: sp('2026-10-13T18:41:00Z'), codigo: 401, atualizadoEm: min(1) }, agora, null, min(20), new Date(agora.getTime() - 2 * D));
  assert.equal(redeHoje.inicioEm.getTime(), min(20).getTime());
  assert.equal(redeHoje.dados.codigo, '', 'o 401 também é da queda antiga');
  // queda 401 de verdade: o disconnectionAt é posterior à última vez que estava "open" e anterior à 1ª leitura fora
  const quedaReal = problemaDeEvolution({ nome: 'x', estado: 'close', caiuEm: min(25), codigo: 401, atualizadoEm: min(25) }, agora, null, min(20), min(30));
  assert.equal(quedaReal.inicioEm.getTime(), min(25).getTime());
  assert.equal(quedaReal.dados.codigo, 401);

  const store = storeEmMemoria();
  const e = envio('grupo');
  const r1 = await rodarVigiaDeCanais({ problemas: [outra], prefixos: ['evolution:'], store, enviar: e.enviar, agora });
  assert.match(r1[0].texto!, /^🔴 WhatsApp "alertas2" \(Evolution\) fora do ar há 20 min \(estado: connecting\)\.$/);
  assert.equal(lembreteDe(store.linhas.get('evolution:alertas2'), new Date(agora.getTime() + 3 * H)), LIMIARES_CANAIS.lembreteMs, 'o lembrete não nasce diário');
  const aberta = problemaDeEvolution({ nome: 'alertas2', estado: 'open', caiuEm: null, codigo: null, atualizadoEm: agora }, new Date(agora.getTime() + 600_000), 'Suzanne - Relatorios', null, null);
  const r2 = await rodarVigiaDeCanais({ problemas: [aberta], prefixos: ['evolution:'], store, enviar: e.enviar, agora: new Date(agora.getTime() + 600_000) });
  assert.equal(r2[0].acao, 'voltou');
  assert.match(r2[0].texto!, /^✅ WhatsApp "alertas2" \(Evolution\) voltou: está conectado de novo \(ficou 30 min fora\)\.$/);
});

test('Evolution: instância apagada some da leitura e o alerta aberto é fechado em silêncio (sem "voltou" de algo que não existe mais)', async () => {
  const agora = sp('2026-12-01T12:00:00Z');
  const store = storeEmMemoria();
  const e = envio('grupo');
  const p = problemaDeEvolution({ nome: 'teste', estado: 'close', caiuEm: null, codigo: null, atualizadoEm: null }, agora, null, new Date(agora.getTime() - 20 * 60_000));
  await rodarVigiaDeCanais({ problemas: [p], prefixos: ['evolution:'], fecharAusentes: ['evolution:'], store, enviar: e.enviar, agora });
  assert.equal(e.mandados.length, 1);
  const depois = new Date(agora.getTime() + 600_000);
  const r = await rodarVigiaDeCanais({ problemas: [], prefixos: ['evolution:'], fecharAusentes: ['evolution:'], store, enviar: e.enviar, agora: depois });
  assert.equal(e.mandados.length, 1, 'nada novo foi mandado');
  assert.equal(r[0].acao, 'absorver');
  assert.ok(store.linhas.get('evolution:teste')?.resolvidoEm);
  // sem o prefixo em fecharAusentes (silêncio, Meta) o estado de assunto ausente NÃO é tocado
  await store.abrir('meta:x:status', agora, agora);
  await rodarVigiaDeCanais({ problemas: [], prefixos: ['meta:'], fecharAusentes: [], store, enviar: e.enviar, agora: depois });
  assert.equal(store.linhas.get('meta:x:status')?.resolvidoEm, null);
});

test('teto da Meta que caiu é evento único: 1 aviso, sem lembrete', async () => {
  const store = storeEmMemoria();
  const e = envio('grupo');
  const tetos: TetosVistos = new Map();
  const t0 = sp('2026-12-01T10:00:00Z');
  await rodarVigiaDeCanais({ problemas: problemasDaMeta(leitura({ teto: 'TIER_10K' }), t0, tetos), prefixos: ['meta:'], store, enviar: e.enviar, agora: t0 });
  let n = e.mandados.length;
  for (let m = 10; m <= 24 * 60; m += 10) {
    const t = new Date(t0.getTime() + m * 60_000);
    await rodarVigiaDeCanais({ problemas: problemasDaMeta(leitura({ teto: 'TIER_1K' }), t, tetos), prefixos: ['meta:'], store, enviar: e.enviar, agora: t });
  }
  assert.equal(e.mandados.length - n, 1, 'um dia inteiro com o teto baixo = 1 aviso só');
  assert.match(e.mandados[e.mandados.length - 1].texto, /caiu de TIER_10K para TIER_1K/);
});

test('canal morto (>7 dias): continua na lista, inativo, e o "voltou" sai no dia em que ele voltar', async () => {
  const agora = sp('2026-11-20T15:00:00Z');
  const s = serie(plano(30), agora);
  const morto = { ...s, ultima: new Date(agora.getTime() - 8 * D) };
  const p = problemaDeSilencio(morto, agora)!;
  assert.ok(p, 'não some da lista');
  assert.equal(p.ativo, false);
  const store = storeEmMemoria();
  await store.abrir(p.chave, morto.ultima, morto.ultima);
  await store.avisou(p.chave, morto.ultima, false);
  const e = envio('grupo');
  assert.equal((await rodarVigiaDeCanais({ problemas: [p], prefixos: ['canal:'], store, enviar: e.enviar, agora })).length, 0, 'sem lembrete');
  const volta = new Date(agora.getTime() + 3600_000);
  const r = await rodarVigiaDeCanais({ problemas: [problemaDeSilencio({ ...s, ultima: volta }, new Date(volta.getTime() + 600_000))!], prefixos: ['canal:'], store, enviar: e.enviar, agora: new Date(volta.getTime() + 600_000) });
  assert.equal(r[0].acao, 'voltou');
});

test('Evolution: quando o aviso é da própria instância que entrega, o envio recebe daInstanciaDoAviso=true', async () => {
  const agora = sp('2026-12-01T12:00:00Z');
  const p = problemaDeEvolution({ nome: 'Suzanne - Relatorios', estado: 'close', caiuEm: new Date(agora.getTime() - 3_600_000), codigo: null, atualizadoEm: new Date(agora.getTime() - 3_600_000) }, agora, 'Suzanne - Relatorios', new Date(agora.getTime() - 3_600_000));
  const e = envio('telegram');
  await rodarVigiaDeCanais({ problemas: [p], prefixos: ['evolution:'], store: storeEmMemoria(), enviar: e.enviar, agora });
  assert.equal(e.mandados[0].daInstanciaDoAviso, true);
});

// -----------------------------------------------------------------------------------------------------------------
// Graph API
// -----------------------------------------------------------------------------------------------------------------
const leitura = (o: Partial<LeituraDaMeta> = {}): LeituraDaMeta => ({
  unidade: 'magalhaes-advocacia', nome: 'Magalhães Advocacia', ok: true, http: 200, codigoDoErro: null, status: 'CONNECTED', qualidade: 'GREEN', teto: 'TIER_1K', ...o,
});
const ativos = (ps: ProblemaDeCanal[]) => ps.filter((p) => p.ativo).map((p) => p.tipo);

test('Meta: tudo normal = nada ativo', () => {
  assert.deepEqual(ativos(problemasDaMeta(leitura(), new Date(), new Map())), []);
});

test('Meta: token recusado (401 ou código 190) avisa e a leitura sem rede NÃO conta como token ruim nem como "voltou"', () => {
  const agora = new Date();
  assert.deepEqual(ativos(problemasDaMeta(leitura({ ok: false, http: 401, codigoDoErro: 190, status: null, qualidade: null, teto: null }), agora, new Map())), ['meta-token']);
  assert.deepEqual(ativos(problemasDaMeta(leitura({ ok: false, http: 400, codigoDoErro: 190, status: null, qualidade: null, teto: null }), agora, new Map())), ['meta-token']);
  const rede = problemasDaMeta(leitura({ ok: false, http: 0, status: null, qualidade: null, teto: null }), agora, new Map());
  assert.deepEqual(ativos(rede), []);
  assert.deepEqual(rede.map((p) => p.tipo), ['meta-token', 'meta-permissao'], 'sem leitura boa só token e permissão entram, e sem prova de volta');
  assert.equal(rede[0].podeFechar({ chave: 'x', abertoEm: agora, ultimoVistoEm: agora, ultimoAvisoEm: agora, lembretes: 0, resolvidoEm: null }), false);
  const e5xx = problemasDaMeta(leitura({ ok: false, http: 503, status: null, qualidade: null, teto: null }), agora, new Map());
  assert.deepEqual(ativos(e5xx), [], 'erro 5xx da Meta não é token ruim');
});

test('Meta: status fora de CONNECTED e qualidade amarela/vermelha avisam; verde volta', async () => {
  const agora = sp('2026-12-01T12:00:00Z');
  assert.deepEqual(ativos(problemasDaMeta(leitura({ status: 'DISCONNECTED' }), agora, new Map())), ['meta-status']);
  assert.deepEqual(ativos(problemasDaMeta(leitura({ qualidade: 'YELLOW' }), agora, new Map())), ['meta-qualidade']);
  assert.deepEqual(ativos(problemasDaMeta(leitura({ qualidade: 'RED', status: 'FLAGGED' }), agora, new Map())).sort(), ['meta-qualidade', 'meta-status']);
  const store = storeEmMemoria();
  const e = envio('grupo');
  const r1 = await rodarVigiaDeCanais({ problemas: problemasDaMeta(leitura({ qualidade: 'YELLOW' }), agora, new Map()), prefixos: ['meta:'], store, enviar: e.enviar, agora });
  assert.match(r1.find((r) => r.acao === 'novo')!.texto!, /^🟠 Magalhães Advocacia \(API oficial\): a qualidade do número caiu para YELLOW/);
  const depois = new Date(agora.getTime() + 40 * 60_000);
  const r2 = await rodarVigiaDeCanais({ problemas: problemasDaMeta(leitura(), depois, new Map()), prefixos: ['meta:'], store, enviar: e.enviar, agora: depois });
  assert.match(r2.find((r) => r.acao === 'voltou')!.texto!, /^✅ Magalhães Advocacia \(API oficial\): a qualidade do número voltou a GREEN/);
});

test('Meta: teto de envio menor que o já visto avisa; depois de reiniciar o vigia não afirma que voltou', () => {
  assert.ok(valorDoTeto('TIER_1K')! < valorDoTeto('TIER_10K')!);
  assert.ok(valorDoTeto('TIER_250')! < valorDoTeto('TIER_1K')!);
  assert.equal(valorDoTeto('TIER_UNLIMITED'), Number.POSITIVE_INFINITY);
  assert.equal(valorDoTeto('TIER_NOT_SET'), null);
  const tetos: TetosVistos = new Map();
  const t0 = sp('2026-12-01T10:00:00Z');
  assert.deepEqual(ativos(problemasDaMeta(leitura({ teto: 'TIER_10K' }), t0, tetos)), [], '1ª leitura: só aprende');
  const t1 = sp('2026-12-01T10:30:00Z');
  const queda = problemasDaMeta(leitura({ teto: 'TIER_1K' }), t1, tetos);
  assert.deepEqual(ativos(queda), ['meta-teto']);
  assert.match(montarTextoDeCanal(queda.find((p) => p.tipo === 'meta-teto')!, 'novo', { agora: t1, desde: t1 }), /caiu de TIER_10K para TIER_1K/);
  const aberto = { chave: 'x', abertoEm: t1, ultimoVistoEm: t1, ultimoAvisoEm: t1, lembretes: 0, resolvidoEm: null };
  const t2 = sp('2026-12-01T11:00:00Z');
  const volta = problemasDaMeta(leitura({ teto: 'TIER_10K' }), t2, tetos).find((p) => p.tipo === 'meta-teto')!;
  assert.equal(volta.ativo, false);
  assert.equal(volta.podeFechar(aberto), true, 'o teto bom já era conhecido antes do alerta: voltou de verdade');
  // reinício: a memória é nova e a 1ª leitura já vem no teto baixo, depois sobe — sem prova
  const novos: TetosVistos = new Map();
  problemasDaMeta(leitura({ teto: 'TIER_1K' }), t2, novos);
  const sobe = problemasDaMeta(leitura({ teto: 'TIER_10K' }), new Date(t2.getTime() + 60_000), novos).find((p) => p.tipo === 'meta-teto')!;
  assert.equal(sobe.podeFechar(aberto), false);
});

test('textos de erro da Meta nunca carregam token', () => {
  const p = problemasDaMeta(leitura({ ok: false, http: 401, codigoDoErro: 190 }), new Date(), new Map()).find((x) => x.tipo === 'meta-token')!;
  const t = montarTextoDeCanal(p, 'novo', { agora: new Date(), desde: new Date() });
  assert.doesNotMatch(t, /EAA|Bearer|token=|access_token/i);
  assert.match(t, /HTTP 401, código 190/);
});

test('Meta: erro de PERMISSÃO (403, código 10 ou 200–299) avisa com texto próprio, separado do token', async () => {
  const agora = sp('2026-12-01T12:00:00Z');
  for (const [http, codigo] of [[403, null], [400, 10], [403, 200], [400, 299]] as const) {
    assert.deepEqual(ativos(problemasDaMeta(leitura({ ok: false, http, codigoDoErro: codigo, status: null, qualidade: null, teto: null }), agora, new Map())), ['meta-permissao'], `${http}/${codigo}`);
  }
  assert.deepEqual(ativos(problemasDaMeta(leitura({ ok: false, http: 400, codigoDoErro: 190, status: null, qualidade: null, teto: null }), agora, new Map())), ['meta-token'], '190 continua sendo token');
  assert.deepEqual(ativos(problemasDaMeta(leitura({ ok: false, http: 400, codigoDoErro: 100, status: null, qualidade: null, teto: null }), agora, new Map())), [], 'outro erro 400 não é permissão');
  const store = storeEmMemoria();
  const e = envio('grupo');
  const r = await rodarVigiaDeCanais({ problemas: problemasDaMeta(leitura({ ok: false, http: 403, codigoDoErro: 10, status: null, qualidade: null, teto: null }), agora, new Map()), prefixos: ['meta:'], store, enviar: e.enviar, agora });
  assert.match(r[0].texto!, /^🔴 Magalhães Advocacia \(API oficial\): a Meta recusou a permissão \(HTTP 403, código 10\)\./);
  const depois = new Date(agora.getTime() + 40 * 60_000);
  const v = await rodarVigiaDeCanais({ problemas: problemasDaMeta(leitura(), depois, new Map()), prefixos: ['meta:'], store, enviar: e.enviar, agora: depois });
  assert.match(v.find((x) => x.acao === 'voltou')!.texto!, /a Meta voltou a dar a permissão/);
});

// -----------------------------------------------------------------------------------------------------------------
// Webhooks do Kommo (04/12/2026: 10 unidades com o webhook do rastreio desligado e nenhum aviso)
// -----------------------------------------------------------------------------------------------------------------
const CAPI = 'https://n8n.doutordigitalconsultoria.com/webhook/capi-conversoes-taubate';
const AGENTE = 'https://agente-vps.doutordigitalconsultoria.com/api/webhooks/doutor-hernia-taubate/kommo';
const DASH = 'https://api-vps.doutordigitalconsultoria.com/webhooks/kommo/doutor-hernia-taubate';
const wh = (id: number, destino: string, desligado = false, atualizadoEm: Date | null = null): WebhookDoKommo => ({
  id,
  destino,
  desligado,
  eventos: ['status_lead', 'update_lead'],
  atualizadoEm,
});
const CONTA = 'doutorherniataubatedt';
const leituraWh = (webhooks: WebhookDoKommo[], conta = CONTA): LeituraDeWebhooks => ({ conta, slugs: ['doutor-hernia-taubate'], nome: 'Taubaté', webhooks });
const emQueda = (ps: ProblemaDeCanal[]) => ps.filter((p) => p.ativo);

test('webhook: só conta o que aponta para servidor NOSSO e de família conhecida (Railway/Easypanel antigos e alerta-sdr ficam de fora)', () => {
  assert.deepEqual(familiaDoWebhook(CAPI), { familia: 'capi', alvo: 'n8n.doutordigitalconsultoria.com/webhook/capi-conversoes-taubate' });
  assert.equal(familiaDoWebhook('https://n8n.doutordigitalconsultoria.com/webhook/capi-conversoes/')?.alvo, 'n8n.doutordigitalconsultoria.com/webhook/capi-conversoes');
  assert.equal(familiaDoWebhook(AGENTE)?.familia, 'agente');
  assert.equal(familiaDoWebhook(DASH)?.familia, 'dashboard');
  assert.equal(familiaDoWebhook('https://n8n-n8n.mgvdq4.easypanel.host/webhook/conversas-receber?unidade=taubate'), null);
  assert.equal(familiaDoWebhook('https://agente-dt-backend-production.up.railway.app/api/webhooks/default/kommo'), null);
  assert.equal(familiaDoWebhook('https://webhook-n8n.doutordigitalconsultoria.com/webhook/alerta-sdr'), null);
  assert.equal(familiaDoWebhook('https://doutordigitalconsultoria.com.malicioso.com/webhook/capi-conversoes-x'), null, 'o host precisa TERMINAR no domínio');
  assert.equal(familiaDoWebhook('não é url'), null);
});

test('webhook: desligado = queda; gêmeo ligado cobre o desligado; ignorar por conta, slug ou conta:família', () => {
  const agora = sp('2026-12-04T14:00:00Z');
  const desligou = sp('2026-12-04T09:20:00Z');
  const l = leituraWh([wh(1, CAPI, true, desligou), wh(2, AGENTE)]);
  const ps = problemasDeWebhooks(l, agora, new Map());
  const caiu = emQueda(ps);
  assert.equal(caiu.length, 1);
  assert.equal(caiu[0].chave, `webhookkommo:${CONTA}:n8n.doutordigitalconsultoria.com/webhook/capi-conversoes-taubate`);
  assert.equal(caiu[0].inicioEm.getTime(), agora.getTime(), 'o início do alerta é a hora do VIGIA (dele sai a conta dos 7 dias), não a do Kommo');
  assert.equal(caiu[0].dados.desligadoEm, desligou.toISOString(), 'a hora do Kommo fica só para o texto');
  assert.equal(ps.length, 2, 'o ligado também vem (inativo): é ele que fecha um alerta aberto');

  assert.equal(emQueda(problemasDeWebhooks(leituraWh([wh(1, CAPI, true), wh(3, CAPI, false)]), agora, new Map())).length, 0, 'migração: um gêmeo ligado basta');
  assert.equal(problemasDeWebhooks(l, agora, new Map(), new Map(), new Set([CONTA])).length, 0);
  assert.equal(emQueda(problemasDeWebhooks(l, agora, new Map(), new Map(), new Set(['doutor-hernia-taubate:capi']))).length, 0);
  assert.equal(emQueda(problemasDeWebhooks(l, agora, new Map(), new Map(), new Set([`${CONTA}:agente`]))).length, 1, 'ignorar outra família não cala esta');
  assert.equal(emQueda(problemasDeWebhooks({ ...l, slugs: ['taubate-resgate', 'doutor-hernia-taubate'] }, agora, new Map(), new Map(), new Set(['taubate-resgate']))).length, 0, 'vale o slug de qualquer unidade da conta');
});

test('webhook: «sumiu» só na 2ª leitura seguida sem o alvo; com alerta aberto no banco vale de imediato (reinício não esquece nem manda «voltou» falso)', () => {
  const agora = sp('2026-12-04T14:00:00Z');
  const vistos: WebhooksVistos = new Map();
  const suspeitos = new Map<string, Set<string>>();
  const normal = leituraWh([wh(1, CAPI), wh(2, AGENTE)]);
  assert.equal(emQueda(problemasDeWebhooks(normal, agora, vistos, new Map(), new Set(), suspeitos)).length, 0);
  lembrarWebhooksLigados(normal, vistos);

  const semCapi = leituraWh([wh(2, AGENTE)]);
  assert.equal(emQueda(problemasDeWebhooks(semCapi, agora, vistos, new Map(), new Set(), suspeitos)).length, 0, '1ª leitura sem ele: suspeita (resposta vazia/estranha do Kommo não acusa ninguém)');
  const q1 = emQueda(problemasDeWebhooks(semCapi, agora, vistos, new Map(), new Set(), suspeitos));
  assert.deepEqual(q1.map((p) => p.dados.motivo), ['sumiu'], '2ª leitura seguida: confirmado');
  assert.equal(q1[0].podeFechar({ abertoEm: agora } as never), false, 'sumido não fecha sozinho');

  // voltou na leitura entre as duas: a suspeita é esquecida
  const s2 = new Map<string, Set<string>>();
  problemasDeWebhooks(semCapi, agora, vistos, new Map(), new Set(), s2);
  problemasDeWebhooks(normal, agora, vistos, new Map(), new Set(), s2);
  assert.equal(emQueda(problemasDeWebhooks(semCapi, agora, vistos, new Map(), new Set(), s2)).length, 0, 'oscilou: recomeça a contagem');

  // processo reiniciado: memória vazia, mas o banco tem o alerta aberto
  const alvo = 'n8n.doutordigitalconsultoria.com/webhook/capi-conversoes-taubate';
  const aberto = new Map([[alvo, sp('2026-12-04T10:00:00Z')]]);
  const depoisDoDeploy = emQueda(problemasDeWebhooks(semCapi, agora, new Map(), aberto));
  assert.equal(depoisDoDeploy.length, 1, 'reiniciar não faz o vigia esquecer — e não manda «voltou» falso');
  assert.equal(depoisDoDeploy[0].podeFechar({ abertoEm: agora } as never), false);

  // recriado (outro id, mesmo destino): o ramo «ligado» fecha o alerta
  const recriado = problemasDeWebhooks(leituraWh([wh(9, CAPI), wh(2, AGENTE)]), agora, vistos, aberto);
  assert.equal(emQueda(recriado).length, 0);
  assert.equal(recriado.find((p) => p.chave.endsWith(alvo))!.podeFechar({ abertoEm: agora } as never), true);

  assert.equal(emQueda(problemasDeWebhooks(semCapi, agora, new Map())).length, 0, 'processo recém-subido e sem alerta: o que nunca foi visto não é cobrado');
  assert.equal(problemasDeWebhooks(semCapi, agora, vistos, aberto, new Set([CONTA])).length, 0, 'ignorado: sem problema → o banco fecha em silêncio');

  // removido de propósito há mais de 7 dias: para de cobrar e esquece
  const velho = new Map([[alvo, sp('2026-11-20T10:00:00Z')]]);
  const v = new Map<string, Map<string, 'capi'>>([[CONTA, new Map([[alvo, 'capi' as const]])]]);
  const sv = new Map<string, Set<string>>();
  assert.equal(emQueda(problemasDeWebhooks(semCapi, agora, v, velho, new Set(), sv)).length, 1, '1ª leitura sem ele: mesmo velho, o alerta aberto fica (a regra das 2 leituras vale para quem já tem alerta)');
  assert.equal(v.get(CONTA)!.size, 1, 'e ainda não esquece o alvo');
  assert.equal(emQueda(problemasDeWebhooks(semCapi, agora, v, velho, new Set(), sv)).length, 0, '2ª leitura seguida: removido de propósito, para de cobrar');
  assert.equal(v.get(CONTA)!.size, 0, 'o alvo velho sai da memória (senão abriria outro alerta a cada 7 dias)');
});

test('webhook: 1 aviso na 1ª queda, nada na leitura seguinte, lembrete só depois de 2 h, "voltou" quando religa — tudo pelo Telegram, sem token', async () => {
  const store = storeEmMemoria();
  const e = envio('telegram');
  const desligou = sp('2026-12-04T09:20:00Z');
  const rodar = async (iso: string, webhooks: WebhookDoKommo[]) => {
    const agora = sp(iso);
    const abertos = new Map((await store.listar()).filter((x) => x.resolvidoEm === null).map((x) => [x.chave.slice(`webhookkommo:${CONTA}:`.length), x.abertoEm] as const));
    return rodarVigiaDeCanais({ problemas: problemasDeWebhooks(leituraWh(webhooks), agora, new Map(), abertos), prefixos: ['webhookkommo:'], store, enviar: e.enviar, agora });
  };

  assert.equal((await rodar('2026-12-04T09:00:00Z', [wh(1, CAPI), wh(2, AGENTE)])).length, 0, 'tudo ligado: silêncio');
  const r1 = await rodar('2026-12-04T09:30:00Z', [wh(1, CAPI, true, desligou), wh(2, AGENTE)]);
  assert.equal(r1.length, 1);
  assert.equal(r1[0].acao, 'novo');
  assert.equal(e.mandados[0].daInstanciaDoAviso, true, 'soTelegram: nunca vai a grupo de clínica');
  assert.match(r1[0].texto!, /^🔌 WEBHOOK DO KOMMO DESLIGADO — Taubaté: rastreio \(conversões para a Meta\) \(\/webhook\/capi-conversoes-taubate\)\./);
  assert.match(r1[0].texto!, /Desligado desde cerca de /);
  assert.match(r1[0].texto!, /desliga o webhook sozinho/);
  assert.doesNotMatch(r1[0].texto!, /Bearer|token=|access_token/i);

  assert.equal((await rodar('2026-12-04T09:40:00Z', [wh(1, CAPI, true, desligou), wh(2, AGENTE)])).length, 0, '10 min depois: não repete');
  const r3 = await rodar('2026-12-04T11:40:00Z', [wh(1, CAPI, true, desligou), wh(2, AGENTE)]);
  assert.equal(r3[0].acao, 'lembrete');
  const r4 = await rodar('2026-12-04T11:50:00Z', [wh(1, CAPI, false, sp('2026-12-04T11:45:00Z')), wh(2, AGENTE)]);
  assert.equal(r4[0].acao, 'voltou');
  assert.match(r4[0].texto!, /^✅ Taubaté: webhook do Kommo ligado de novo — rastreio \(conversões para a Meta\) \(\/webhook\/capi-conversoes-taubate\) \(ficou cerca de 2h20 caído\)\.$/);
});

test('webhook: uma 2ª queda na MESMA conta também é «1ª queda» e avisa (um alerta por webhook, não por conta)', async () => {
  const store = storeEmMemoria();
  const e = envio('telegram');
  const rodar = async (iso: string, webhooks: WebhookDoKommo[]) => {
    const agora = sp(iso);
    const abertos = new Map((await store.listar()).filter((x) => x.resolvidoEm === null).map((x) => [x.chave.slice(`webhookkommo:${CONTA}:`.length), x.abertoEm] as const));
    return rodarVigiaDeCanais({ problemas: problemasDeWebhooks(leituraWh(webhooks), agora, new Map(), abertos), prefixos: ['webhookkommo:'], store, enviar: e.enviar, agora });
  };
  const r1 = await rodar('2026-12-04T10:00:00Z', [wh(1, CAPI), wh(2, AGENTE), wh(3, DASH, true, sp('2026-12-04T09:50:00Z'))]);
  assert.deepEqual(r1.map((r) => r.acao), ['novo']);
  assert.match(r1[0].texto!, /dashboard/);
  const r2 = await rodar('2026-12-04T10:40:00Z', [wh(1, CAPI, true, sp('2026-12-04T10:35:00Z')), wh(2, AGENTE), wh(3, DASH, true, sp('2026-12-04T09:50:00Z'))]);
  assert.deepEqual(r2.map((r) => r.acao), ['novo'], 'só o CAPI é novo; o dashboard já foi avisado');
  assert.match(r2[0].texto!, /rastreio/);
});

test('webhook: conta que não dá para ler por 3 rodadas seguidas vira aviso (o vigia está cego nela); ler de novo fecha', async () => {
  const store = storeEmMemoria();
  const e = envio('telegram');
  const rodar = (iso: string, falhas: number) => {
    const agora = sp(iso);
    return rodarVigiaDeCanais({ problemas: [problemaDeLeituraDeWebhooks(CONTA, 'Taubaté', falhas, agora)], prefixos: ['webhookkommo:'], store, enviar: e.enviar, agora });
  };
  assert.equal((await rodar('2026-12-04T10:00:00Z', 1)).length, 0);
  assert.equal((await rodar('2026-12-04T10:10:00Z', 2)).length, 0);
  const r = await rodar('2026-12-04T10:20:00Z', 3);
  assert.equal(r[0].acao, 'novo');
  assert.match(r[0].texto!, /não consegue ler os webhooks do Kommo/);
  assert.equal(problemaDeLeituraDeWebhooks(CONTA, 'Taubaté', 3, sp('2026-12-04T10:20:00Z')).semLembrete, true, 'token morto de conta suspensa não lembra a cada 2 h para sempre');
  assert.equal((await rodar('2026-12-04T10:30:00Z', 0))[0].acao, 'voltou');
});

test('webhook: desligado com updated_at de 30 dias NÃO fecha em silêncio numa leitura sem o alvo nem reenvia como novo na seguinte (os 7 dias contam pela hora do vigia)', async () => {
  const store = storeEmMemoria();
  const e = envio('telegram');
  const vistos: WebhooksVistos = new Map();
  const suspeitos = new Map<string, Set<string>>();
  const antigo = sp('2026-11-04T10:00:00Z'); // o updated_at do Kommo: 30 dias antes
  const alvo = 'n8n.doutordigitalconsultoria.com/webhook/capi-conversoes-taubate';
  const rodar = async (iso: string, webhooks: WebhookDoKommo[]) => {
    const agora = sp(iso);
    const abertos = new Map((await store.listar()).filter((x) => x.resolvidoEm === null).map((x) => [x.chave.slice(`webhookkommo:${CONTA}:`.length), x.abertoEm] as const));
    const l = leituraWh(webhooks);
    const r = await rodarVigiaDeCanais({ problemas: problemasDeWebhooks(l, agora, vistos, abertos, new Set(), suspeitos), prefixos: ['webhookkommo:'], fecharAusentes: [`webhookkommo:${CONTA}:`], store, enviar: e.enviar, agora });
    lembrarWebhooksLigados(l, vistos);
    return r;
  };
  const aberto = async () => (await store.listar()).find((x) => x.chave.endsWith(alvo));

  const r1 = await rodar('2026-12-04T10:00:00Z', [wh(1, CAPI, true, antigo), wh(2, AGENTE)]);
  assert.deepEqual(r1.map((r) => r.acao), ['novo']);
  assert.match(r1[0].texto!, /Desligado desde cerca de /, 'o texto ainda diz desde quando o Kommo desligou');
  assert.equal((await aberto())!.abertoEm.getTime(), sp('2026-12-04T10:00:00Z').getTime(), 'abertoEm é a hora do vigia');

  // uma leitura estranha do Kommo (o webhook some da lista): o alerta fica aberto, nada é enviado
  const r2 = await rodar('2026-12-04T10:10:00Z', [wh(2, AGENTE)]);
  assert.equal(r2.length, 0);
  assert.equal((await aberto())!.resolvidoEm, null, 'não fechou em silêncio');
  // ele volta desligado, igual: continua o MESMO alerta (nada de «novo»)
  const r3 = await rodar('2026-12-04T10:20:00Z', [wh(1, CAPI, true, antigo), wh(2, AGENTE)]);
  assert.equal(r3.length, 0, 'sem reenvio');
  assert.equal(e.mandados.length, 1, 'um único aviso em todo o episódio');
});

test('webhook: o texto do aviso de leitura diz o que é verdade (3 leituras seguidas, ~20 min), não «mais de 30 min»', () => {
  const agora = sp('2026-12-04T10:20:00Z');
  const t = montarTextoDeCanal(problemaDeLeituraDeWebhooks(CONTA, 'Taubaté', 3, agora), 'novo', { agora, desde: agora });
  assert.doesNotMatch(t, /mais de 30 min/);
  assert.match(t, /cerca de 20 min \(3 leituras seguidas falharam/);
});

test('webhook: unidade fora da Kommo (Timbó) e token vazio não entram na leitura dos webhooks', () => {
  const u = (slug: string, kommoAccessToken: string | null) => ({ slug, kommoAccessToken });
  const r = unidadesDosWebhooks([u('doutor-hernia-timbo', 'tk'), u('doutor-hernia-taubate', 'tk'), u('a', ''), u('b', '   '), u('c', null)], 'doutor-hernia-timbo');
  assert.deepEqual(r.map((x) => x.slug), ['doutor-hernia-taubate']);
});
