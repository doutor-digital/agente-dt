import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FREIOS_PADRAO, avisosDoAmbiente, dentroDaJanela, falhasSeguidasDemais, freiosDaUnidade, freiosDoAmbiente, avisosPorUnidade, entradasIlegiveisPorUnidade, passouDoLimiteDeSair, slugsComFreioProprio, tetoPorDiaDaUnidade, textoDosDias, vagas } from './disparo/freios.js';

const SP = 'America/Sao_Paulo';
// 2026-10-21 é uma quarta-feira; 12:00Z = 09:00 em São Paulo.
const quarta = (horaUtc: number, min = 0) => new Date(Date.UTC(2026, 9, 21, horaUtc, min));

test('janela: de madrugada não sai nada, às 9h e às 17h59 sim, às 18h não', () => {
  assert.equal(dentroDaJanela(quarta(6), SP, FREIOS_PADRAO).ok, false, '03h em SP');
  assert.equal(dentroDaJanela(quarta(11, 59), SP, FREIOS_PADRAO).ok, false, '08h59');
  assert.equal(dentroDaJanela(quarta(12), SP, FREIOS_PADRAO).ok, true, '09h00');
  assert.equal(dentroDaJanela(quarta(20, 59), SP, FREIOS_PADRAO).ok, true, '17h59');
  assert.equal(dentroDaJanela(quarta(21), SP, FREIOS_PADRAO).ok, false, '18h00');
});

test('janela: sábado, domingo e feriado nacional ficam de fora', () => {
  const sab = new Date(Date.UTC(2026, 9, 24, 15)); // sáb 24/10, 12h em SP
  const dom = new Date(Date.UTC(2026, 9, 25, 15));
  const feriado = new Date(Date.UTC(2026, 9, 12, 15)); // seg 12/10 — Nossa Senhora Aparecida
  assert.deepEqual(dentroDaJanela(sab, SP, FREIOS_PADRAO), { ok: false, motivo: 'sábado' });
  assert.deepEqual(dentroDaJanela(dom, SP, FREIOS_PADRAO), { ok: false, motivo: 'domingo' });
  assert.deepEqual(dentroDaJanela(feriado, SP, FREIOS_PADRAO), { ok: false, motivo: 'feriado' });
});

test('janela: usa o relógio da UNIDADE (Boa Vista é UTC−4)', () => {
  const t = quarta(12, 30); // 09h30 em SP, 08h30 em Boa Vista
  assert.equal(dentroDaJanela(t, 'America/Boa_Vista', FREIOS_PADRAO).ok, false);
  assert.equal(dentroDaJanela(t, SP, FREIOS_PADRAO).ok, true);
});

test('tetos: por hora e por dia, o menor vence; nunca negativo; lote limita a rodada', () => {
  assert.equal(vagas(FREIOS_PADRAO, 0, 0), 10, 'lote de 10 manda na rodada');
  assert.equal(vagas(FREIOS_PADRAO, 25, 0), 5, 'faltam 5 para 30/h');
  assert.equal(vagas(FREIOS_PADRAO, 0, 97), 3, 'faltam 3 para 100/dia');
  assert.equal(vagas(FREIOS_PADRAO, 30, 30), 0);
  assert.equal(vagas(FREIOS_PADRAO, 99, 500), 0);
});

test('SAIR: com limite 3, a 3ª pessoa ainda não para e a 4ª para', () => {
  assert.equal(passouDoLimiteDeSair(3, FREIOS_PADRAO), false);
  assert.equal(passouDoLimiteDeSair(4, FREIOS_PADRAO), true);
});

test('falhas seguidas: só as ÚLTIMAS N e todas falhas pausam; um envio bom no meio desfaz', () => {
  assert.equal(falhasSeguidasDemais(['falhou', 'falhou', 'falhou', 'falhou', 'falhou'], FREIOS_PADRAO), true);
  assert.equal(falhasSeguidasDemais(['falhou', 'falhou', 'enviado', 'falhou', 'falhou'], FREIOS_PADRAO), false);
  assert.equal(falhasSeguidasDemais(['falhou', 'falhou'], FREIOS_PADRAO), false, 'poucos dados não pausam');
});

test('ambiente: valor ilegível volta ao padrão e nunca vira "sem teto"', () => {
  const f = freiosDoAmbiente({ DISPARO_TETO_HORA: 'abc', DISPARO_TETO_DIA: '-4', DISPARO_JANELA_INICIO: '20', DISPARO_JANELA_FIM: '8', DISPARO_MAX_SAIR: '' } as NodeJS.ProcessEnv);
  assert.equal(f.tetoPorHora, FREIOS_PADRAO.tetoPorHora);
  assert.equal(f.tetoPorDia, FREIOS_PADRAO.tetoPorDia);
  assert.equal(f.janelaInicio, FREIOS_PADRAO.janelaInicio, 'janela invertida volta ao padrão');
  assert.equal(f.janelaFim, FREIOS_PADRAO.janelaFim);
  assert.equal(f.maxSair, FREIOS_PADRAO.maxSair);
  assert.equal(freiosDoAmbiente({ DISPARO_TETO_HORA: '12', DISPARO_SO_DIAS_UTEIS: '0' } as NodeJS.ProcessEnv).tetoPorHora, 12);
  assert.equal(freiosDoAmbiente({ DISPARO_SO_DIAS_UTEIS: '0' } as NodeJS.ProcessEnv).soDiasUteis, false);
});

test('ambiente: o que NÃO valeu é dito (o código volta ao padrão, e o worker avisa no log)', async () => {
  const { avisosDoAmbiente } = await import('./disparo/freios.js');
  assert.deepEqual(avisosDoAmbiente({} as NodeJS.ProcessEnv), []);
  const a = avisosDoAmbiente({ DISPARO_JANELA_INICIO: '19', DISPARO_TETO_HORA: 'abc' } as NodeJS.ProcessEnv);
  assert.equal(a.length, 2);
  assert.match(a[0]!, /JANELA_INICIO\/FIM não valem juntos/);
  assert.match(a[1]!, /DISPARO_TETO_HORA="abc" não vale/);
  assert.deepEqual(avisosDoAmbiente({ DISPARO_JANELA_INICIO: '8', DISPARO_JANELA_FIM: '20', DISPARO_TETO_HORA: '12' } as NodeJS.ProcessEnv), []);
});

test('rodadas seguidas com limite de taxa: padrão 10, muda por DISPARO_LIMITE_DE_TAXA_SEGUIDOS, valor ruim volta ao padrão e é avisado', () => {
  assert.equal(FREIOS_PADRAO.limiteDeTaxaSeguidos, 10);
  assert.equal(freiosDoAmbiente({ DISPARO_LIMITE_DE_TAXA_SEGUIDOS: '4' } as NodeJS.ProcessEnv).limiteDeTaxaSeguidos, 4);
  for (const ruim of ['0', 'abc', '-1', '1000']) assert.equal(freiosDoAmbiente({ DISPARO_LIMITE_DE_TAXA_SEGUIDOS: ruim } as NodeJS.ProcessEnv).limiteDeTaxaSeguidos, 10, ruim);
});

// ── teto de 24 h POR UNIDADE (DISPARO_TETO_DIA_POR_UNIDADE) ─────────────────────────────────────────────────────

const amb = (v: Record<string, string>) => v as NodeJS.ProcessEnv;
const MAG = 'magalhaes-advocacia';

test('teto por unidade: a unidade listada pega o SEU teto; as outras ficam no global; o teto por hora e o resto não mudam', () => {
  const env = amb({ DISPARO_TETO_DIA_POR_UNIDADE: `${MAG}=200` });
  assert.equal(freiosDaUnidade(MAG, env).tetoPorDia, 200);
  assert.equal(freiosDaUnidade('doutor-hernia-canaa', env).tetoPorDia, 100, 'Canaã continua no padrão');
  assert.equal(freiosDaUnidade('doutor-hernia-parauapebas', env).tetoPorDia, 100, 'Parauapebas continua no padrão');
  assert.deepEqual({ ...freiosDaUnidade(MAG, env), tetoPorDia: 0 }, { ...freiosDoAmbiente(env), tetoPorDia: 0 }, 'só o teto de 24 h muda');
  assert.equal(freiosDaUnidade(MAG, env).tetoPorHora, 30);
  assert.equal(freiosDoAmbiente(env).tetoPorDia, 100, 'freiosDoAmbiente (o global) não é tocado');
});

test('teto por unidade: sem a variável, é o global de sempre — inclusive o DISPARO_TETO_DIA do ambiente', () => {
  assert.equal(freiosDaUnidade(MAG, amb({})).tetoPorDia, 100);
  assert.equal(freiosDaUnidade(MAG, amb({ DISPARO_TETO_DIA: '60' })).tetoPorDia, 60);
  assert.equal(freiosDaUnidade(MAG, amb({ DISPARO_TETO_DIA: '60', DISPARO_TETO_DIA_POR_UNIDADE: `${MAG}=200` })).tetoPorDia, 200, 'o da unidade vence o global');
  assert.equal(freiosDaUnidade('outra', amb({ DISPARO_TETO_DIA: '60', DISPARO_TETO_DIA_POR_UNIDADE: `${MAG}=200` })).tetoPorDia, 60);
});

test('teto por unidade: "/" separa as unidades (o ";" quebraria o .env), e ";" e quebra de linha também valem; espaços e separador sobrando não atrapalham', () => {
  for (const lista of ['a=150/b=250', 'a=150;b=250', 'a=150\nb=250', ' a = 150 / b = 250 /', 'a=150//b=250', 'A=150/B=250']) {
    const env = amb({ DISPARO_TETO_DIA_POR_UNIDADE: lista });
    assert.equal(tetoPorDiaDaUnidade('a', env), 150, lista);
    assert.equal(tetoPorDiaDaUnidade('b', env), 250, lista);
    assert.equal(tetoPorDiaDaUnidade('c', env), 100, lista);
    assert.deepEqual(avisosDoAmbiente(env), [], `${lista}: lista boa não gera aviso`);
  }
});

test('teto por unidade: valor ilegível ou fora de 1..10000 é IGNORADO (cai no global, nunca vira "sem teto") e é avisado', () => {
  for (const ruim of ['0', '-5', '10001', 'abc', '', '1e3', '12.5', '200abc', '0x10', ' ']) {
    const env = amb({ DISPARO_TETO_DIA_POR_UNIDADE: `${MAG}=${ruim}` });
    assert.equal(freiosDaUnidade(MAG, env).tetoPorDia, 100, `"${ruim}" cai no global`);
    const a = avisosDoAmbiente(env);
    assert.equal(a.length, 1, `"${ruim}" é avisado`);
    assert.match(a[0]!, /DISPARO_TETO_DIA_POR_UNIDADE.*não vale/);
  }
  // sem "=", slug vazio ou estranho
  for (const ruim of [MAG, '=200', 'mag adv=200', '200']) {
    const env = amb({ DISPARO_TETO_DIA_POR_UNIDADE: ruim });
    assert.equal(freiosDaUnidade(MAG, env).tetoPorDia, 100, ruim);
    assert.equal(avisosDoAmbiente(env).length, 1, ruim);
  }
  // slug com ponto ou sublinhado também vale
  assert.equal(tetoPorDiaDaUnidade('clinica_x.y', amb({ DISPARO_TETO_DIA_POR_UNIDADE: 'clinica_x.y=150' })), 150);
  // as bordas valem
  assert.equal(tetoPorDiaDaUnidade('a', amb({ DISPARO_TETO_DIA_POR_UNIDADE: 'a=1' })), 1);
  assert.equal(tetoPorDiaDaUnidade('a', amb({ DISPARO_TETO_DIA_POR_UNIDADE: 'a=10000' })), 10_000);
});

test('teto por unidade: uma entrada ruim não derruba as boas; slug repetido vale o primeiro e avisa', () => {
  const env = amb({ DISPARO_TETO_DIA_POR_UNIDADE: `${MAG}=200/b=xx/c=300/c=400` });
  assert.equal(tetoPorDiaDaUnidade(MAG, env), 200);
  assert.equal(tetoPorDiaDaUnidade('b', env), 100);
  assert.equal(tetoPorDiaDaUnidade('c', env), 300);
  const a = avisosDoAmbiente(env);
  assert.equal(a.length, 2);
  assert.match(a[0]!, /"b=xx" não vale/);
  assert.match(a[1]!, /"c" aparece mais de uma vez/);
});

test('teto por unidade: o teto da unidade entra em vagas() — 195 nas 24 h deixam 5 para a Magalhães e 0 para quem está no global', () => {
  const env = amb({ DISPARO_TETO_DIA_POR_UNIDADE: `${MAG}=200` });
  assert.equal(vagas(freiosDaUnidade(MAG, env), 0, 195), 5);
  assert.equal(vagas(freiosDaUnidade('doutor-hernia-canaa', env), 0, 195), 0);
});

// ── janela e teto por hora POR UNIDADE (DISPARO_JANELA_POR_UNIDADE, DISPARO_TETO_HORA_POR_UNIDADE) ─────────────────

const RV = 'doutor-hernia-rioverde';
const rioVerde = amb({ DISPARO_JANELA_POR_UNIDADE: `${RV}=8-9`, DISPARO_TETO_HORA_POR_UNIDADE: `${RV}=80`, DISPARO_TETO_DIA_POR_UNIDADE: `${MAG}=250/${RV}=80` });

test('janela/teto por hora por unidade: Rio Verde 8h–9h e 80/h; a Magalhães e as outras ficam exatamente como estavam', () => {
  const rv = freiosDaUnidade(RV, rioVerde);
  assert.equal(rv.janelaInicio, 8);
  assert.equal(rv.janelaFim, 9);
  assert.equal(rv.tetoPorHora, 80);
  assert.equal(rv.tetoPorDia, 80);
  const mag = freiosDaUnidade(MAG, rioVerde);
  assert.equal(mag.janelaInicio, 9);
  assert.equal(mag.janelaFim, 18);
  assert.equal(mag.tetoPorHora, 30);
  assert.equal(mag.tetoPorDia, 250);
  // antes e depois de ligar as duas variáveis novas, a Magalhães é idêntica
  const semNovas = amb({ DISPARO_TETO_DIA_POR_UNIDADE: `${MAG}=250/${RV}=80` });
  assert.deepEqual(freiosDaUnidade(MAG, rioVerde), freiosDaUnidade(MAG, semNovas));
  assert.deepEqual(freiosDaUnidade('doutor-hernia-canaa', rioVerde), freiosDaUnidade('doutor-hernia-canaa', amb({})));
  assert.deepEqual(freiosDoAmbiente(rioVerde), freiosDoAmbiente(amb({})), 'o global não é tocado');
  assert.deepEqual(avisosDoAmbiente(rioVerde), []);
});

test('janela por unidade: Rio Verde aceita de 8h00 a 8h59 (horário local), recusa 7h59 e 9h00; a Magalhães segue 9h–18h', () => {
  const rv = freiosDaUnidade(RV, rioVerde);
  const mag = freiosDaUnidade(MAG, rioVerde);
  assert.equal(dentroDaJanela(quarta(10, 59), SP, rv).ok, false, '07h59');
  assert.equal(dentroDaJanela(quarta(11), SP, rv).ok, true, '08h00');
  assert.equal(dentroDaJanela(quarta(11, 59), SP, rv).ok, true, '08h59');
  assert.equal(dentroDaJanela(quarta(12), SP, rv).ok, false, '09h00');
  assert.equal(dentroDaJanela(quarta(11), SP, mag).ok, false, 'Magalhães às 08h continua fora');
  assert.equal(dentroDaJanela(quarta(12), SP, mag).ok, true, 'Magalhães às 09h continua dentro');
  // a janela vale no relógio da UNIDADE: em Manaus (UTC−4) 8h locais são 12h UTC
  assert.equal(dentroDaJanela(quarta(11), 'America/Manaus', rv).ok, false, '07h em Manaus');
  assert.equal(dentroDaJanela(quarta(12), 'America/Manaus', rv).ok, true, '08h em Manaus');
  // dia útil continua valendo: sábado 8h30 em SP
  assert.equal(dentroDaJanela(new Date(Date.UTC(2026, 9, 24, 11, 30)), SP, rv).ok, false);
});

test('teto por hora por unidade: 80 vagas para Rio Verde, 30 para as outras; o lote ainda limita a rodada', () => {
  const rv = freiosDaUnidade(RV, amb({ DISPARO_TETO_HORA_POR_UNIDADE: `${RV}=80`, DISPARO_TETO_DIA_POR_UNIDADE: `${RV}=80`, DISPARO_LOTE: '100' }));
  assert.equal(vagas(rv, 0, 0), 80);
  assert.equal(vagas(rv, 79, 79), 1);
  assert.equal(vagas(rv, 80, 80), 0);
  assert.equal(vagas(freiosDaUnidade(MAG, rioVerde), 0, 0), 10, 'lote padrão 10');
});

test('janela por unidade: formatos válidos (separadores, espaços, caixa, bordas 0-24) e várias unidades', () => {
  for (const lista of ['a=8-9/b=10-12', 'a=8-9;b=10-12', 'a=8-9\nb=10-12', ' A = 8 - 9 / B = 10-12 /', 'a=08-09//b=10-12']) {
    const env = amb({ DISPARO_JANELA_POR_UNIDADE: lista });
    assert.deepEqual([freiosDaUnidade('a', env).janelaInicio, freiosDaUnidade('a', env).janelaFim], [8, 9], lista);
    assert.deepEqual([freiosDaUnidade('b', env).janelaInicio, freiosDaUnidade('b', env).janelaFim], [10, 12], lista);
    assert.deepEqual([freiosDaUnidade('c', env).janelaInicio, freiosDaUnidade('c', env).janelaFim], [9, 18], lista);
    assert.deepEqual(avisosDoAmbiente(env), [], lista);
  }
  const dia = freiosDaUnidade('a', amb({ DISPARO_JANELA_POR_UNIDADE: 'a=0-24' }));
  assert.deepEqual([dia.janelaInicio, dia.janelaFim], [0, 24]);
});

test('janela por unidade: o global muda e a unidade sem entrada acompanha; a da lista vence o global', () => {
  const env = amb({ DISPARO_JANELA_INICIO: '10', DISPARO_JANELA_FIM: '16', DISPARO_JANELA_POR_UNIDADE: `${RV}=8-9` });
  assert.deepEqual([freiosDaUnidade(MAG, env).janelaInicio, freiosDaUnidade(MAG, env).janelaFim], [10, 16]);
  assert.deepEqual([freiosDaUnidade(RV, env).janelaInicio, freiosDaUnidade(RV, env).janelaFim], [8, 9]);
});

test('janela por unidade: entrada ilegível é IGNORADA (a unidade cai no global) e avisada; as boas seguem', () => {
  for (const ruim of ['9-8', '9-9', '8', '8-', '-9', 'a-b', '8-25', '-1-9', '8–9', '8-9-10', '100-200', '', '8h-9h', '8:00-9:00']) {
    const env = amb({ DISPARO_JANELA_POR_UNIDADE: `${RV}=${ruim}` });
    const f = freiosDaUnidade(RV, env);
    assert.deepEqual([f.janelaInicio, f.janelaFim], [9, 18], `"${ruim}" cai no global`);
    const a = avisosDoAmbiente(env);
    assert.equal(a.length, 1, `"${ruim}" é avisado`);
    assert.match(a[0]!, /DISPARO_JANELA_POR_UNIDADE.*não vale/);
  }
  for (const ruim of [RV, '=8-9', 'rio verde=8-9', '8-9']) {
    const env = amb({ DISPARO_JANELA_POR_UNIDADE: ruim });
    assert.equal(freiosDaUnidade(RV, env).janelaInicio, 9, ruim);
    assert.equal(avisosDoAmbiente(env).length, 1, ruim);
  }
  const env = amb({ DISPARO_JANELA_POR_UNIDADE: `${RV}=8-9/b=9-8/c=10-12/c=13-14` });
  assert.equal(freiosDaUnidade(RV, env).janelaFim, 9);
  assert.equal(freiosDaUnidade('b', env).janelaFim, 18);
  assert.equal(freiosDaUnidade('c', env).janelaInicio, 10, 'repetido: vale o primeiro');
  const a = avisosDoAmbiente(env);
  assert.equal(a.length, 2);
  assert.match(a[0]!, /"b=9-8" não vale/);
  assert.match(a[1]!, /"c" aparece mais de uma vez: vale o primeiro \(10-12\)/, 'o aviso diz qual valor ficou');
});

test('slugsComFreioProprio: junta os slugs legíveis das três variáveis, sem repetir (o worker confere no boot se existem)', () => {
  assert.deepEqual(slugsComFreioProprio(amb({})), []);
  const env = amb({ DISPARO_TETO_DIA_POR_UNIDADE: `${MAG}=250/${RV}=80/ruim=0`, DISPARO_TETO_HORA_POR_UNIDADE: `${RV}=80`, DISPARO_JANELA_POR_UNIDADE: `${RV}=8-9/outra=9-9` });
  assert.deepEqual(slugsComFreioProprio(env).sort(), [MAG, RV].sort());
});

test('teto por hora por unidade: ilegível ou fora de 1..1000 é IGNORADO (cai no global, nunca vira "sem teto") e avisado; bordas valem', () => {
  for (const ruim of ['0', '-5', '1001', 'abc', '', '1e2', '12.5', '80abc', ' ']) {
    const env = amb({ DISPARO_TETO_HORA_POR_UNIDADE: `${RV}=${ruim}` });
    assert.equal(freiosDaUnidade(RV, env).tetoPorHora, 30, `"${ruim}" cai no global`);
    const a = avisosDoAmbiente(env);
    assert.equal(a.length, 1, `"${ruim}" é avisado`);
    assert.match(a[0]!, /DISPARO_TETO_HORA_POR_UNIDADE.*não vale/);
  }
  assert.equal(freiosDaUnidade('a', amb({ DISPARO_TETO_HORA_POR_UNIDADE: 'a=1' })).tetoPorHora, 1);
  assert.equal(freiosDaUnidade('a', amb({ DISPARO_TETO_HORA_POR_UNIDADE: 'a=1000' })).tetoPorHora, 1000);
  assert.equal(freiosDaUnidade('a', amb({ DISPARO_TETO_HORA: '12', DISPARO_TETO_HORA_POR_UNIDADE: 'a=80' })).tetoPorHora, 80, 'a da unidade vence o global');
  assert.equal(freiosDaUnidade('b', amb({ DISPARO_TETO_HORA: '12', DISPARO_TETO_HORA_POR_UNIDADE: 'a=80' })).tetoPorHora, 12);
});

// ── dias da semana POR UNIDADE (DISPARO_DIAS_POR_UNIDADE): a Magalhães manda de segunda a quinta ───────────────────

test('dias por unidade: seg-qui manda segunda a quinta e recusa sexta, sábado e domingo; as outras unidades seguem segunda a sexta', () => {
  const env = amb({ DISPARO_DIAS_POR_UNIDADE: `${MAG}=seg-qui` });
  const mag = freiosDaUnidade(MAG, env);
  assert.deepEqual(mag.diasDaSemana, ['seg', 'ter', 'qua', 'qui']);
  const dia = (d: number) => new Date(Date.UTC(2026, 11, d, 13)); // 10h em SP; 07/12/2026 é segunda
  assert.equal(dentroDaJanela(dia(7), SP, mag).ok, true, 'segunda');
  assert.equal(dentroDaJanela(dia(10), SP, mag).ok, true, 'quinta');
  assert.deepEqual(dentroDaJanela(dia(11), SP, mag), { ok: false, motivo: 'sex não é dia de envio desta unidade' }, 'sexta');
  assert.deepEqual(dentroDaJanela(dia(12), SP, mag), { ok: false, motivo: 'sábado' });
  assert.deepEqual(dentroDaJanela(dia(13), SP, mag), { ok: false, motivo: 'domingo' });
  // a outra unidade não muda: sexta continua valendo
  const outra = freiosDaUnidade('doutor-hernia-canaa', env);
  assert.equal(outra.diasDaSemana, null);
  assert.equal(dentroDaJanela(dia(11), SP, outra).ok, true);
  assert.deepEqual(freiosDaUnidade('doutor-hernia-canaa', env), freiosDaUnidade('doutor-hernia-canaa', amb({})));
  assert.deepEqual(avisosDoAmbiente(env), []);
  assert.deepEqual(slugsComFreioProprio(env), [MAG]);
});

test('dias por unidade: feriado nacional continua de fora mesmo num dia permitido', () => {
  const mag = freiosDaUnidade(MAG, amb({ DISPARO_DIAS_POR_UNIDADE: `${MAG}=seg-qui` }));
  const feriado = new Date(Date.UTC(2026, 9, 12, 15)); // seg 12/10 — Nossa Senhora Aparecida
  assert.deepEqual(dentroDaJanela(feriado, SP, mag), { ok: false, motivo: 'feriado' });
  // mesmo com «dias úteis» desligado no global, quem tem dias próprios não manda em feriado
  const semGlobal = freiosDaUnidade(MAG, amb({ DISPARO_DIAS_POR_UNIDADE: `${MAG}=seg-qui`, DISPARO_SO_DIAS_UTEIS: '0' }));
  assert.deepEqual(dentroDaJanela(feriado, SP, semGlobal), { ok: false, motivo: 'feriado' });
});

test('dias por unidade: um dia só, sábado sem acento e lixo (que volta ao padrão, com aviso)', () => {
  assert.deepEqual(freiosDaUnidade('a', amb({ DISPARO_DIAS_POR_UNIDADE: 'a=qua' })).diasDaSemana, ['qua']);
  assert.deepEqual(freiosDaUnidade('a', amb({ DISPARO_DIAS_POR_UNIDADE: 'a=sex-sab' })).diasDaSemana, ['sex', 'sáb']);
  for (const ruim of ['a=qui-seg', 'a=segunda', 'a=seg-xyz', 'a=', 'a=1-4']) {
    const env = amb({ DISPARO_DIAS_POR_UNIDADE: ruim });
    assert.equal(freiosDaUnidade('a', env).diasDaSemana, null, ruim);
    assert.match(avisosDoAmbiente(env)[0]!, /DISPARO_DIAS_POR_UNIDADE.*não vale/, ruim);
  }
});

test('textoDosDias: o padrão não muda e os dias da unidade aparecem escritos', () => {
  assert.equal(textoDosDias(FREIOS_PADRAO), ', segunda a sexta, sem feriado nacional');
  assert.equal(textoDosDias({ soDiasUteis: false, diasDaSemana: null }), '');
  assert.equal(textoDosDias(freiosDaUnidade(MAG, amb({ DISPARO_DIAS_POR_UNIDADE: `${MAG}=seg-qui` }))), ', segunda a quinta, sem feriado nacional');
  assert.equal(textoDosDias({ soDiasUteis: true, diasDaSemana: ['qua'] }), ', quarta, sem feriado nacional');
  assert.equal(textoDosDias({ soDiasUteis: false, diasDaSemana: ['qua'] }), ', quarta, sem feriado nacional');
});

test('avisosPorUnidade: «seg a qui» (ilegível) volta a segunda a sexta e FICA nos avisos que o worker manda ao Telegram', () => {
  const env = amb({ DISPARO_DIAS_POR_UNIDADE: `${MAG}=seg a qui`, DISPARO_TETO_DIA_POR_UNIDADE: `${MAG}=oitenta` });
  assert.equal(freiosDaUnidade(MAG, env).diasDaSemana, null, 'cai no padrão da rede');
  const av = avisosPorUnidade(env);
  assert.equal(av.length, 2);
  assert.match(av.join('\n'), /DISPARO_DIAS_POR_UNIDADE.*seg a qui.*não vale/);
  assert.deepEqual(avisosPorUnidade(amb({ DISPARO_DIAS_POR_UNIDADE: `${MAG}=seg-qui` })), []);
});

test('entradasIlegiveisPorUnidade: só as que caem no valor da rede; a repetida (vale a primeira) NÃO dispara alerta de «ilegível»', () => {
  const rep = amb({ DISPARO_DIAS_POR_UNIDADE: `${MAG}=seg-qui/${MAG}=seg-ter` });
  assert.equal(avisosPorUnidade(rep).length, 1, 'a repetição continua avisada no log');
  assert.deepEqual(entradasIlegiveisPorUnidade(rep), [], 'mas não é ilegível: a unidade fica em seg-qui');
  assert.equal(freiosDaUnidade(MAG, rep).diasDaSemana?.join(','), 'seg,ter,qua,qui');
  const ruim = amb({ DISPARO_DIAS_POR_UNIDADE: `${MAG}=seg a qui`, DISPARO_TETO_DIA_POR_UNIDADE: `${MAG}=80/${MAG}=50` });
  assert.equal(entradasIlegiveisPorUnidade(ruim).length, 1);
});
