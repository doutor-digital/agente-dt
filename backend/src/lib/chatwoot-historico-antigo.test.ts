/**
 * Histórico antigo do paciente (pedido do João, 08/12/2026): a regra de juntar Kommo, Kapso e Sofia SEM repetir, o corte na 1ª mensagem do Atende e a chave pelo telefone.
 * Só dado INVENTADO (o repositório é público).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chaveDoFoneHistorico,
  linhaDaSofia,
  linhaDoKapso,
  linhaDoKommo,
  montarHistorico,
  periodosCobertos,
  textoLimpo,
  SALTO_DA_COBERTURA_MS,
  type LinhaDoHistorico,
} from './chatwoot-historico-antigo.js';

const T0 = Date.UTC(2026, 9, 1, 12, 0, 0); // 01/10/2026 12:00 UTC
const h = (horas: number): Date => new Date(T0 + horas * 3600_000);
const FONE = '+5511999990001';

const kap = (extra: Record<string, unknown>, tipo = 'text', direcao = 'inbound', horas = 0, id = 'wamid.A'): unknown => ({
  id,
  type: tipo,
  timestamp: String(Math.floor((T0 + horas * 3600_000) / 1000)),
  ...(direcao === 'inbound' ? { from: '5511999990001' } : { to: '5511999990001' }),
  kapso: { direction: direcao, origin: 'history_sync', phone_number: '5511999990001', ...(extra.kapso as object | undefined) },
  ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'kapso')),
});

test('a chave do paciente: o celular com e sem o 9 é a mesma pessoa; o que não é telefone não casa', () => {
  assert.equal(chaveDoFoneHistorico('+55 (11) 99999-0001'), '5511999990001');
  assert.equal(chaveDoFoneHistorico('551199990001'), '5511999990001', 'sem o 9 vira com o 9');
  assert.equal(chaveDoFoneHistorico('11999990001'), '5511999990001', 'sem o 55');
  assert.equal(chaveDoFoneHistorico('553433331234'), '553433331234', 'fixo não ganha 9');
  for (const ruim of [null, undefined, '', 'abc', '123', 'BR.1234567890123', {}]) assert.equal(chaveDoFoneHistorico(ruim), null, String(ruim));
});

test('textoLimpo: tira NUL, apara, teto, vazio vira null', () => {
  assert.equal(textoLimpo('  oi\u0000 '), 'oi');
  assert.equal(textoLimpo('   '), null);
  assert.equal(textoLimpo(5), null);
  assert.equal(textoLimpo('a'.repeat(30_000))!.length, 20_000);
});

test('Kapso: entrada = paciente, saída = equipe; o telefone é o do OUTRO lado; a origem fina fica guardada', () => {
  const a = linhaDoKapso(kap({ text: { body: 'Bom dia' } }));
  assert.ok(a.ok);
  assert.equal(a.linha.autor, 'paciente');
  assert.equal(a.linha.foneChave, '5511999990001');
  assert.equal(a.linha.texto, 'Bom dia');
  assert.equal(a.linha.detalhe, 'history_sync');
  assert.equal(a.linha.idExterno, 'wamid.A');
  const b = linhaDoKapso(kap({ text: { body: 'Pode vir amanhã' } }, 'text', 'outbound'));
  assert.ok(b.ok);
  assert.equal(b.linha.autor, 'equipe');
  assert.equal(b.linha.foneChave, '5511999990001');
});

test('Kapso: áudio e mídia sem arquivo viram «audio»/«arquivo»; a legenda da foto é texto; botão e resposta de lista têm texto', () => {
  const ph = (status: string) => ({ kapso: { content: '[Media - pending]' }, history_context: { status } });
  const p1 = linhaDoKapso(kap(ph('read'), 'media_placeholder', 'outbound'));
  assert.ok(p1.ok && p1.linha.tipo === 'arquivo' && p1.linha.texto === null, 'placeholder sem pista é arquivo');
  const p2 = linhaDoKapso(kap(ph('played'), 'media_placeholder', 'outbound'));
  assert.ok(p2.ok && p2.linha.tipo === 'audio', 'tocada = voz');
  const au = linhaDoKapso(kap({ audio: { id: 'x' } }, 'audio'));
  assert.ok(au.ok && au.linha.tipo === 'audio');
  const im = linhaDoKapso(kap({ image: { caption: 'meu exame' } }, 'image'));
  assert.ok(im.ok && im.linha.tipo === 'arquivo' && im.linha.texto === 'meu exame');
  const bt = linhaDoKapso(kap({ button: { text: 'Ainda não' } }, 'button'));
  assert.ok(bt.ok && bt.linha.texto === 'Ainda não');
  const it = linhaDoKapso(kap({ interactive: { type: 'list_reply', list_reply: { title: 'Segunda' } } }, 'interactive'));
  assert.ok(it.ok && it.linha.texto === 'Segunda');
});

test('Kapso: erro de entrega, edição, reação, apagada, sistema e sem telefone/hora/texto ficam de fora, cada um com o seu motivo', () => {
  for (const t of ['errors', 'edit', 'reaction', 'revoke', 'system', 'unsupported']) {
    const r = linhaDoKapso(kap({}, t));
    assert.ok(!r.ok && r.motivo === `tipo-${t}`, t);
  }
  const semFone = linhaDoKapso({ id: 'x', type: 'text', timestamp: '1', from: 'BR.123', text: { body: 'oi' }, kapso: { direction: 'inbound' } });
  assert.ok(!semFone.ok && semFone.motivo === 'sem-telefone', 'contato só com BSUID não dá para casar');
  const semHora = linhaDoKapso({ ...(kap({ text: { body: 'oi' } }) as object), timestamp: 'zzz' });
  assert.ok(!semHora.ok && semHora.motivo === 'sem-hora');
  const semTexto = linhaDoKapso(kap({ text: { body: '  ' }, kapso: { content: '' } }));
  assert.ok(!semTexto.ok && semTexto.motivo === 'sem-texto');
  assert.ok(!linhaDoKapso(null).ok);
  assert.ok(!linhaDoKapso({ type: 'text' }).ok);
});

test('Sofia: paciente e Sofia; o resto não é conversa; telefone da conversa ou, na falta, o do cartão; nunca por nome', () => {
  const base = { id: 'm1', content: 'Olá', createdAt: h(0), phone: '11999990001' };
  const u = linhaDaSofia({ ...base, role: 'user' });
  assert.ok(u.ok && u.linha.autor === 'paciente' && u.linha.fonte === 'sofia');
  const a = linhaDaSofia({ ...base, role: 'assistant' });
  assert.ok(a.ok && a.linha.autor === 'sofia');
  assert.ok(!linhaDaSofia({ ...base, role: 'system' }).ok);
  assert.ok(!linhaDaSofia({ ...base, role: 'user', content: '  ' }).ok);
  const semFone = { ...base, role: 'user', phone: null, leadId: '77' };
  assert.ok(!linhaDaSofia(semFone).ok, 'sem telefone e sem lista: fora');
  const viaLead = linhaDaSofia(semFone, new Map([['77', '+5511999990001']]));
  assert.ok(viaLead.ok && viaLead.linha.foneChave === '5511999990001');
  assert.ok(!linhaDaSofia(semFone, new Map([['78', '+5511999990001']])).ok, 'outro cartão não vale');
});

test('Kommo: entrada ou autor externo = paciente; anexo de voz = áudio; sem texto e sem anexo fica de fora', () => {
  const k = (m: object) => linhaDoKommo({ id: 'k1', created_at: Math.floor(T0 / 1000), ...m }, FONE);
  const a = k({ type: 'incoming', text: 'oi' });
  assert.ok(a.ok && a.linha.autor === 'paciente' && a.linha.fonte === 'kommo');
  const b = k({ type: 'outgoing', text: 'olá', author: { type: 'bot' } });
  assert.ok(b.ok && b.linha.autor === 'equipe');
  const c = k({ type: 'outgoing', author: { type: 'external' }, text: 'x' });
  assert.ok(c.ok && c.linha.autor === 'paciente');
  const d = k({ type: 'incoming', attachment: { type: 'voice' } });
  assert.ok(d.ok && d.linha.tipo === 'audio');
  const e = k({ type: 'incoming', attachment: { type: 'picture' }, text: 'veja' });
  assert.ok(e.ok && e.linha.tipo === 'arquivo' && e.linha.texto === 'veja');
  assert.ok(!k({ type: 'incoming', text: '' }).ok);
  assert.ok(!linhaDoKommo({ id: 'k', created_at: 1, text: 'oi' }, 'sem telefone').ok);
});

const L = (fonte: LinhaDoHistorico['fonte'], id: string, horas: number, autor: LinhaDoHistorico['autor'] = 'paciente', texto = id): LinhaDoHistorico => ({ fonte, idExterno: id, foneChave: '5511999990001', enviadaEm: h(horas), autor, tipo: 'texto', texto, detalhe: null });

test('montar: ordem de hora, repetida some, e só o que veio ANTES do corte entra (o corte não entra)', () => {
  const m = montarHistorico([L('kapso', 'c', 3), L('kapso', 'a', 1), L('kapso', 'b', 2), L('kapso', 'a', 1), L('kapso', 'd', 4)], h(4));
  assert.deepEqual(m.itens.map((i) => i.texto), ['a', 'b', 'c']);
  assert.equal(m.truncado, false);
  assert.equal(montarHistorico([L('kapso', 'a', 1)], null).itens.length, 1, 'sem corte, entra tudo');
  assert.equal(montarHistorico([L('kapso', 'a', 1)], h(1)).itens.length, 0, 'a mensagem na mesma hora do corte já é do Atende');
  assert.equal(montarHistorico([], h(1)).itens.length, 0);
});

test('montar: a Sofia só entra FORA do período que o Kapso cobre (não duplica); no buraco entre períodos, entra', () => {
  const dia = 24;
  const linhas = [
    L('sofia', 's-antes', -5 * dia, 'sofia'), // 5 dias antes de tudo: o Kapso não cobre
    L('kapso', 'k1', 0), // o Kapso cobre de 0 a 2 h
    L('kapso', 'k2', 2, 'equipe'),
    L('sofia', 's-dentro', 1, 'sofia'), // mesma conversa vista pela Sofia: repetida
    L('sofia', 's-na-folga', 2.5, 'sofia'), // ainda dentro da folga de 1 h
    L('sofia', 's-buraco', 10 * dia, 'sofia'), // 10 dias depois: ninguém cobre
    L('kapso', 'k3', 20 * dia), // outra conversa do Kapso, longe
  ];
  const m = montarHistorico(linhas, null);
  assert.deepEqual(m.itens.map((i) => i.texto), ['s-antes', 'k1', 'k2', 's-buraco', 'k3']);
  assert.equal(m.repetidasDeFonteBaixa, 2);
});

test('montar: Kommo vale mais que Kapso, e Kapso mais que Sofia', () => {
  const linhas = [L('kommo', 'm1', 0), L('kommo', 'm2', 1), L('kapso', 'k-dentro', 0.5), L('sofia', 's-dentro', 0.7, 'sofia'), L('kapso', 'k-fora', 5 * 24)];
  const m = montarHistorico(linhas, null);
  assert.deepEqual(m.itens.map((i) => i.texto), ['m1', 'm2', 'k-fora']);
  assert.equal(m.repetidasDeFonteBaixa, 2);
});

test('montar: o teto fica com as mais recentes e avisa; o item entregue não leva telefone nem id', () => {
  const linhas = Array.from({ length: 10 }, (_, i) => L('kapso', `x${i}`, i));
  const m = montarHistorico(linhas, null, 4);
  assert.equal(m.truncado, true);
  assert.deepEqual(m.itens.map((i) => i.texto), ['x6', 'x7', 'x8', 'x9']);
  assert.deepEqual(Object.keys(m.itens[0]!).sort(), ['autor', 'em', 'texto', 'tipo']);
});

test('periodosCobertos: horas a menos de 3 dias formam um período; mais que isso, dois', () => {
  const p = periodosCobertos([T0, T0 + 3600_000, T0 + SALTO_DA_COBERTURA_MS * 2]);
  assert.equal(p.length, 2);
  assert.equal(periodosCobertos([T0, T0 + SALTO_DA_COBERTURA_MS]).length, 1);
});
