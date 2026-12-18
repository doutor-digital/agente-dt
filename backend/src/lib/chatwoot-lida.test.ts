/**
 * "Lida" do Evolution → Chatwoot: lê o webhook, acha a conversa pelo telefone (com e sem o 9) e marca como vista; rajada do mesmo
 * telefone vira uma marcação só; alvo velho (conversa trocou) é refeito uma vez.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  avisoDaEntrega,
  descartesDaEntrega,
  avisosDaEntrega,
  contarStatus,
  avisoDaLeitura,
  mensagensParaEntregar,
  mensagemDaOrigem,
  JANELA_DA_ORIGEM_S,
  JANELA_DO_FALHOU_S,
  novaMemoriaDaEntrega,
  processarEntrega,
  chaveDaLida,
  chaveDaLidaConfere,
  INTERVALO_MESMO_TELEFONE_MS,
  mesmoTelefone,
  novaMemoriaDaLida,
  processarLeitura,
  portaDoChatwoot,
  type Alvo,
  type MensagemDaConversa,
  type OrigemDaMensagem,
  type PortaDaEntrega,
  type PortaDaLida,
} from './chatwoot-lida.js';

const lido = (o: Record<string, unknown> = {}) => ({
  event: 'messages.update',
  instance: 'parauapebas-unidade',
  data: { keyId: 'A55D', remoteJid: '559499745062@s.whatsapp.net', fromMe: true, status: 'READ', ...o },
});

test('chave: 32 caracteres, confere só a certa', () => {
  const k = chaveDaLida('tok');
  assert.equal(k.length, 32);
  assert.equal(chaveDaLidaConfere('tok', k), true);
  assert.equal(chaveDaLidaConfere('tok', k.replace(/.$/, k.endsWith('0') ? '1' : '0')), false);
  assert.equal(chaveDaLidaConfere(undefined, k), false);
  assert.equal(chaveDaLidaConfere('tok', undefined), false);
});

test('aviso: só leitura (READ/PLAYED) de mensagem NOSSA, com telefone', () => {
  assert.deepEqual(avisoDaLeitura(lido()), { instancia: 'parauapebas-unidade', telefone: '559499745062' });
  assert.deepEqual(avisoDaLeitura({ ...lido(), event: 'MESSAGES_UPDATE' })?.telefone, '559499745062');
  assert.ok(avisoDaLeitura(lido({ status: 'PLAYED' })));
  assert.equal(avisoDaLeitura(lido({ status: 'DELIVERY_ACK' })), null);
  assert.equal(avisoDaLeitura(lido({ fromMe: false })), null);
  assert.equal(avisoDaLeitura(lido({ remoteJid: '1203630@g.us' })), null);
  // @lid sem número: fora; @lid com o número alternativo: usa o alternativo
  assert.equal(avisoDaLeitura(lido({ remoteJid: '1234567890@lid' })), null);
  assert.equal(avisoDaLeitura(lido({ remoteJid: '1234567890@lid', remoteJidAlt: '5594988887777@s.whatsapp.net' }))?.telefone, '5594988887777');
  assert.equal(avisoDaLeitura({ ...lido(), event: 'messages.upsert' }), null);
  // lista: pega o primeiro que vale
  assert.equal(avisoDaLeitura({ ...lido(), data: [{ status: 'DELIVERY_ACK', fromMe: true }, lido().data] })?.telefone, '559499745062');
  assert.equal(avisoDaLeitura(null), null);
});

test('mesmo telefone: com e sem o 9, mesmo DDD', () => {
  assert.equal(mesmoTelefone('+559499745062', '5594999745062'), true);
  assert.equal(mesmoTelefone('+5594999745062', '559499745062'), true);
  assert.equal(mesmoTelefone('+5563999745062', '559499745062'), false);
  assert.equal(mesmoTelefone('+559499745063', '559499745062'), false);
  assert.equal(mesmoTelefone('123', '559499745062'), false);
});

function portaFalsa(o: { alvos?: Array<Alvo | null>; falhaNoPrimeiroMarcar?: boolean } = {}) {
  const alvos = [...(o.alvos ?? [{ conversa: 14, sourceId: 'src' }])];
  const chamadas = { identificador: 0, alvo: 0, marcar: [] as Array<{ id: string; alvo: Alvo }> };
  let falhou = false;
  const porta: PortaDaLida = {
    async inboxIdentifier() {
      chamadas.identificador++;
      return 'IDENT';
    },
    async alvo() {
      chamadas.alvo++;
      return alvos.length > 1 ? alvos.shift()! : (alvos[0] ?? null);
    },
    async marcar(id, alvo) {
      if (o.falhaNoPrimeiroMarcar && !falhou) {
        falhou = true;
        throw new Error('Chatwoot 404');
      }
      chamadas.marcar.push({ id, alvo });
    },
  };
  return { porta, chamadas };
}

const AVISO = { instancia: 'parauapebas-unidade', telefone: '559499745062' };

test('processar: marca; rajada do mesmo telefone vira uma só; depois do intervalo marca de novo usando o alvo guardado', async () => {
  const { porta, chamadas } = portaFalsa();
  const mem = novaMemoriaDaLida();
  assert.equal(await processarLeitura(AVISO, porta, mem, 1_000), 'marcada');
  assert.equal(await processarLeitura(AVISO, porta, mem, 2_000), 'repetida');
  assert.equal(await processarLeitura(AVISO, porta, mem, 1_000 + INTERVALO_MESMO_TELEFONE_MS), 'marcada');
  assert.equal(chamadas.marcar.length, 2);
  assert.deepEqual(chamadas.marcar[0], { id: 'IDENT', alvo: { conversa: 14, sourceId: 'src' } });
  assert.equal(chamadas.identificador, 1);
  assert.equal(chamadas.alvo, 1);
});

test('processar: instância fora do mapa é ignorada; contato sem conversa na caixa não marca', async () => {
  const { porta, chamadas } = portaFalsa({ alvos: [null] });
  const mem = novaMemoriaDaLida();
  assert.equal(await processarLeitura({ ...AVISO, instancia: 'analista-dt' }, porta, mem, 0), 'ignorada');
  assert.equal(await processarLeitura(AVISO, porta, mem, 0), 'sem-conversa');
  assert.equal(chamadas.marcar.length, 0);
});

test('processar: alvo guardado falhou (conversa trocou) → acha de novo e marca na nova', async () => {
  const { porta, chamadas } = portaFalsa({ alvos: [{ conversa: 14, sourceId: 'src' }, { conversa: 20, sourceId: 'src' }], falhaNoPrimeiroMarcar: true });
  const mem = novaMemoriaDaLida();
  assert.equal(await processarLeitura(AVISO, porta, mem, 0), 'marcada');
  assert.deepEqual(chamadas.marcar.map((m) => m.alvo.conversa), [20]);
  assert.equal(mem.alvos.get('2:559499745062')!.alvo.conversa, 20);
});

// ── entregue (✓✓ cinza) ────────────────────────────────────────────────────────────────────────────

const entregaCorpo = (o: Record<string, unknown> = {}) => lido({ status: 'DELIVERY_ACK', keyId: '3EB0AAAA1111', ...o });

test('entrega: só DELIVERY_ACK de mensagem NOSSA, com telefone; leva o keyId', () => {
  assert.deepEqual(avisoDaEntrega(entregaCorpo()), { instancia: 'parauapebas-unidade', telefone: '559499745062', keyId: '3EB0AAAA1111' });
  assert.equal(avisoDaEntrega(lido()), null, 'READ não é entrega');
  assert.equal(avisoDaEntrega(entregaCorpo({ fromMe: false })), null);
  assert.equal(avisoDaEntrega(entregaCorpo({ remoteJid: '1203630@g.us' })), null);
  assert.equal(avisoDaEntrega({ ...entregaCorpo(), event: 'messages.upsert' }), null);
  assert.equal(avisoDaEntrega(null), null);
  assert.equal(avisoDaEntrega(entregaCorpo({ keyId: undefined }))?.keyId, null);
  assert.equal(avisoDaEntrega(entregaCorpo({ keyId: 'a b;c' }))?.keyId, null, 'id esquisito não vira chave');
  assert.equal(avisoDaEntrega({ event: 'MESSAGES_UPDATE', instance: 'x', data: [{ key: { id: 'ABCDEF123', remoteJid: '5594988887777@s.whatsapp.net', fromMe: true }, status: 'DELIVERY_ACK' }] })?.keyId, 'ABCDEF123');
});

const msg = (id: number, o: Partial<MensagemDaConversa> = {}): MensagemDaConversa => ({ id, tipo: 1, privada: false, status: 'sent', sourceId: null, ...o });

test('quais marcar: a confirmada e as sem id ANTES dela; nunca a criada depois, nem lida/entregue/falha, nem de outro id, nem privada', () => {
  const msgs = [
    msg(1, { status: 'read' }),
    msg(2, { status: 'delivered', sourceId: 'WAID:3EB0CCCC3333' }),
    msg(3, { status: 'failed' }),
    msg(4, { sourceId: 'WAID:3EB0AAAA1111' }),
    msg(5, { sourceId: 'WAID:OUTRO0000' }),
    msg(6),
    msg(7, { tipo: 0 }),
    msg(8, { privada: true }),
  ];
  // a 6 (sem id) nasceu DEPOIS da confirmada (4): não é marcada
  assert.deepEqual(mensagensParaEntregar(msgs, '3EB0AAAA1111'), [4]);
  // sem id antes da confirmada: marcada junto
  assert.deepEqual(mensagensParaEntregar([msg(1), msg(2, { status: 'read' }), msg(3, { sourceId: 'WAID:3EB0BBBB2222' }), msg(4)], '3EB0BBBB2222'), [1, 3]);
  // caso do senior: 4 confirmada, 5 posterior sem id
  assert.deepEqual(mensagensParaEntregar([msg(4, { sourceId: 'WAID:3EB0AAAA1111' }), msg(5)], '3EB0AAAA1111'), [4]);
  // keyId que não está na conversa, ou nulo: sem âncora, nada é marcado (nem as sem id)
  assert.deepEqual(mensagensParaEntregar([msg(5), msg(6, { sourceId: 'WAID:3EB0AAAA1111' })], 'ZZZZZZZZ'), []);
  assert.deepEqual(mensagensParaEntregar([msg(5), msg(6, { sourceId: 'WAID:3EB0AAAA1111' })], null), []);
  // a confirmada já entregue/lida serve de âncora para as sem id de antes (o WhatsApp entrega na ordem), mas ela mesma não é mexida
  assert.deepEqual(mensagensParaEntregar([msg(1), msg(2, { status: 'read', sourceId: 'WAID:3EB0AAAA1111' })], '3EB0AAAA1111'), [1]);
});

function portaDeEntrega(msgs: MensagemDaConversa[]) {
  const entregues: number[] = [];
  const base = portaFalsa();
  const porta: PortaDaEntrega = {
    ...base.porta,
    async mensagens() {
      return msgs;
    },
    async recentes() {
      return [14];
    },
    async entregar(_c, m) {
      entregues.push(m);
    },
  };
  return { porta, entregues, chamadas: base.chamadas };
}

test('processar entrega: marca as "sent" casadas; lida nunca é rebaixada; o mesmo keyId repetido não refaz', async () => {
  const { porta, entregues, chamadas } = portaDeEntrega([msg(10, { status: 'read' }), msg(9), msg(11, { sourceId: 'WAID:3EB0AAAA1111' }), msg(12)]);
  const mem = novaMemoriaDaLida();
  const vistos = novaMemoriaDaEntrega();
  const aviso = { instancia: 'parauapebas-unidade', telefone: '559499745062', keyId: '3EB0AAAA1111' };
  assert.equal(await processarEntrega(aviso, porta, mem, vistos, 1_000), 'entregue');
  assert.deepEqual(entregues, [9, 11], 'a 12 nasceu depois: fica');
  assert.equal(await processarEntrega(aviso, porta, mem, vistos, 2_000), 'repetida');
  assert.equal(entregues.length, 2);
  assert.equal(chamadas.marcar.length, 0, 'entrega NÃO marca a conversa como vista');
});

test('processar entrega: sem nada em "sent" não chama o Chatwoot; instância fora do mapa e contato sem conversa são ignorados', async () => {
  const a = portaDeEntrega([msg(1, { status: 'read' }), msg(2, { status: 'delivered' })]);
  const aviso = { instancia: 'parauapebas-unidade', telefone: '559499745062', keyId: null };
  assert.equal(await processarEntrega(aviso, a.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'nada-a-marcar');
  assert.deepEqual(a.entregues, []);
  assert.equal(await processarEntrega({ ...aviso, instancia: 'analista-dt' }, a.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'ignorada');
  const b = portaDeEntrega([msg(1)]);
  b.porta.alvo = async () => null;
  assert.equal(await processarEntrega(aviso, b.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'sem-conversa');
  assert.deepEqual(b.entregues, []);
});

test('entrega: o keyId só é lembrado DEPOIS de o Chatwoot responder bem (falhou = o aviso repetido tenta de novo)', async () => {
  const aviso = { instancia: 'parauapebas-unidade', telefone: '559499745062', keyId: '3EB0AAAA1111' };
  const t = portaDeEntrega([msg(1, { sourceId: 'WAID:3EB0AAAA1111' })]);
  let falha = true;
  const porta: PortaDaEntrega = { ...t.porta, async entregar(c, m) { if (falha) throw new Error('Chatwoot 500'); await t.porta.entregar(c, m); } };
  const mem = novaMemoriaDaLida();
  const vistos = novaMemoriaDaEntrega();
  await assert.rejects(() => processarEntrega(aviso, porta, mem, vistos, 1_000));
  assert.equal(vistos.size, 0);
  falha = false;
  assert.equal(await processarEntrega(aviso, porta, mem, vistos, 2_000), 'entregue');
  assert.deepEqual(t.entregues, [1]);
  assert.equal(await processarEntrega(aviso, porta, mem, vistos, 3_000), 'repetida');
});

test('aviso em lista com READ e DELIVERY_ACK juntos: os dois são lidos; a contagem do log separa um do outro', () => {
  const it = (status: string, id: string) => ({ status, keyId: id, fromMe: true, remoteJid: '5594988887777@s.whatsapp.net' });
  const corpo = { event: 'messages.update', instance: 'parauapebas-unidade', data: [it('READ', 'AAAAAA1'), it('DELIVERY_ACK', 'AAAAAA2'), it('DELIVERY_ACK', 'AAAAAA3')] };
  assert.equal(avisoDaLeitura(corpo)?.telefone, '5594988887777');
  assert.deepEqual(avisosDaEntrega(corpo).map((a) => a.keyId), ['AAAAAA2', 'AAAAAA3']);
  assert.deepEqual(contarStatus(corpo), { entregas: 2, leituras: 1 });
  assert.deepEqual(contarStatus({ event: 'messages.upsert', data: {} }), { entregas: 0, leituras: 0 });
});

// ── os formatos do DELIVERY_ACK (o do telefone, o do @lid, o de mensagem do paciente) ────────────────
const ack = (o: Record<string, unknown>) => ({ event: 'messages.update', instance: 'parauapebas-unidade', data: { status: 'DELIVERY_ACK', ...o } });

test('formatos: @s.whatsapp.net nosso vale; @lid COM keyId vale sem telefone; @lid com número alternativo usa o número', () => {
  assert.deepEqual(avisosDaEntrega(ack({ keyId: '3EB0AAAA1111', fromMe: true, remoteJid: '5594988887777@s.whatsapp.net' })), [{ instancia: 'parauapebas-unidade', telefone: '5594988887777', keyId: '3EB0AAAA1111' }]);
  assert.deepEqual(avisosDaEntrega(ack({ keyId: '3EB0AAAA1111', fromMe: true, remoteJid: '1234567890@lid' })), [{ instancia: 'parauapebas-unidade', telefone: null, keyId: '3EB0AAAA1111' }]);
  assert.equal(avisosDaEntrega(ack({ keyId: '3EB0AAAA1111', fromMe: true, remoteJid: '1234567890@lid', remoteJidAlt: '5594988887777@s.whatsapp.net' }))[0]!.telefone, '5594988887777');
  assert.equal(avisosDaEntrega(ack({ key: { id: '3EB0AAAA1111', fromMe: true, remoteJid: '1234567890@lid' } }))[0]!.keyId, '3EB0AAAA1111');
});

test('formatos: entrega de mensagem do PACIENTE (fromMe=false) é ignorada de propósito; @lid sem keyId e telefone curto sem keyId também', () => {
  assert.deepEqual(avisosDaEntrega(ack({ keyId: '3EB0AAAA1111', fromMe: false, remoteJid: '5594988887777@s.whatsapp.net' })), []);
  assert.deepEqual(avisosDaEntrega(ack({ fromMe: true, remoteJid: '1234567890@lid' })), []);
  assert.deepEqual(avisosDaEntrega(ack({ fromMe: true, remoteJid: '12345@s.whatsapp.net' })), []);
  assert.deepEqual(avisosDaEntrega(ack({ fromMe: true })), []);
  assert.deepEqual(avisosDaEntrega(ack({ keyId: '3EB0AAAA1111', fromMe: true, remoteJid: '1203630@g.us' })), [], 'grupo fica de fora, mesmo com keyId');
});

test('descartes: só contagem por motivo (sem jid, telefone nem id)', () => {
  const corpo = {
    event: 'messages.update',
    instance: 'parauapebas-unidade',
    data: [
      { status: 'DELIVERY_ACK', fromMe: false, keyId: '3EB0AAAA1111', remoteJid: '5594988887777@s.whatsapp.net' },
      { status: 'DELIVERY_ACK', fromMe: true, remoteJid: '1234567890@lid' },
      { status: 'DELIVERY_ACK', fromMe: true, remoteJid: '12345@s.whatsapp.net' },
      { status: 'DELIVERY_ACK', fromMe: true },
      { status: 'DELIVERY_ACK', fromMe: true, keyId: '3EB0BBBB2222', remoteJid: '1234567890@lid' },
      { status: 'DELIVERY_ACK', fromMe: true, keyId: '3EB0CCCC3333', remoteJid: '5594988887777@s.whatsapp.net' },
      { status: 'READ', fromMe: true, remoteJid: '5594988887777@s.whatsapp.net' },
    ],
  };
  assert.deepEqual(descartesDaEntrega(corpo), { naoNossa: 1, grupo: 0, soLid: 1, semJid: 1, telefoneCurto: 1, validos: 2, soPeloKeyId: 1 });
});

test('@lid: acha a conversa pelo WAID entre as recentes da caixa e marca só até a confirmada; sem achar, não marca', async () => {
  const aviso = { instancia: 'parauapebas-unidade', telefone: null, keyId: '3EB0AAAA1111' };
  const t = portaDeEntrega([msg(1), msg(2, { sourceId: 'WAID:3EB0AAAA1111' }), msg(3)]);
  assert.equal(await processarEntrega(aviso, t.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 1_000), 'entregue');
  assert.deepEqual(t.entregues, [1, 2], 'a 3 nasceu depois da confirmada');
  assert.equal(t.chamadas.alvo, 0, 'sem telefone não procura contato');
  const n = portaDeEntrega([msg(1), msg(2, { sourceId: 'WAID:OUTRO0000' })]);
  assert.equal(await processarEntrega(aviso, n.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 1_000), 'sem-conversa');
  assert.deepEqual(n.entregues, []);
  assert.equal(await processarEntrega({ ...aviso, keyId: null }, n.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 1_000), 'sem-conversa');
});

test('porta do Chatwoot: com `origem`/`baixa` as leituras de achar a conversa passam pelo freio de fundo com a origem de quem pede; sem eles, como sempre', async () => {
  const { mock } = await import('node:test');
  const { limitadorDoChatwoot } = await import('./chatwoot-limite.js');
  const { criarContextoChatwoot } = await import('../mcp-remoto/chatwoot.js');
  const vistas: Array<[string, boolean]> = [];
  const original = limitadorDoChatwoot.executar.bind(limitadorDoChatwoot);
  const espiao = mock.method(limitadorDoChatwoot, 'executar', (async (chave: string, origem: string, baixa: boolean, fn: () => Promise<unknown>) => (vistas.push([origem, baixa]), original(chave, origem, baixa, fn))) as never);
  try {
    const fetchFalso = (async () => new Response(JSON.stringify({ payload: [] }), { status: 200 })) as unknown as typeof fetch;
    const ctx = criarContextoChatwoot({ url: 'https://crm.exemplo.test', conta: 1, token: 'tk' }, { fetch: fetchFalso });
    await portaDoChatwoot(ctx, { origem: 'wa-presenca' }).alvo(2, '5511999990001');
    assert.deepEqual(vistas, [['wa-presenca', false]]);
    vistas.length = 0;
    await portaDoChatwoot(ctx, { origem: 'x', baixa: true }).alvo(2, '5511999990001');
    assert.deepEqual(vistas, [['x', true]]);
    vistas.length = 0;
    await portaDoChatwoot(ctx).alvo(2, '5511999990001');
    assert.deepEqual(vistas, [['conector', false]], 'sem origem nada muda para o «lida»');
  } finally {
    espiao.mock.restore();
  }
});

// ── mensagem que nasceu NO CHATWOOT (sem `source_id`): a Evolution diz quem é o `keyId` ─────────────────

const ENVIADA = 1_797_510_625; // 17/12/2026, hora do envio pela Evolution
const origem = (o: Partial<OrigemDaMensagem> = {}): OrigemDaMensagem => ({ telefone: '559499745062', texto: 'Oi, tudo bem?', enviadaEm: ENVIADA, ...o });
const nossa = (id: number, o: Partial<MensagemDaConversa> = {}) => msg(id, { criadaEm: ENVIADA - 3, conteudo: 'Oi, tudo bem?', ...o });

test('origem: a ÚNICA em «sent», sem source_id, criada na janela e de texto igual é a marcada; a formatação do caminho (*, _, \\, quebra) não atrapalha', () => {
  assert.deepEqual(mensagemDaOrigem([nossa(7)], origem()), { id: 7 });
  // o editor do CRM põe `\` antes da quebra e o negrito vira `*`: mesmo texto
  assert.deepEqual(mensagemDaOrigem([nossa(7, { conteudo: '**Oi**,\\\ntudo   bem?' })], origem({ texto: '*Oi*, tudo bem?' })), { id: 7 });
  // a vizinha de OUTRO texto na mesma janela não atrapalha
  assert.deepEqual(mensagemDaOrigem([nossa(6, { conteudo: 'outra coisa' }), nossa(7)], origem()), { id: 7 });
  // mídia sem legenda: os dois vazios
  assert.deepEqual(mensagemDaOrigem([nossa(8, { conteudo: '' })], origem({ texto: null })), { id: 8 });
});

test('origem: nunca marca por palpite — texto diferente, fora da janela, já entregue/lida/falha, privada, do paciente, com outro source_id, sem horário: nenhuma', () => {
  const ruins: MensagemDaConversa[] = [
    nossa(1, { conteudo: 'outro texto' }),
    nossa(2, { criadaEm: ENVIADA - JANELA_DA_ORIGEM_S - 1 }),
    nossa(3, { criadaEm: ENVIADA + 6 }), // criada DEPOIS do envio (relógio não explica 6 s)
    nossa(4, { status: 'delivered' }),
    nossa(5, { status: 'read' }),
    nossa(6, { status: 'failed' }),
    nossa(7, { privada: true }),
    nossa(8, { tipo: 0 }),
    nossa(9, { sourceId: 'WAID:3EB0OUTRO000' }),
    nossa(10, { criadaEm: null }),
    msg(11, { conteudo: 'Oi, tudo bem?' }), // sem horário nenhum
  ];
  assert.equal(mensagemDaOrigem(ruins, origem()), 'nenhuma');
  assert.equal(mensagemDaOrigem([nossa(1)], origem({ enviadaEm: null })), 'nenhuma');
  assert.equal(mensagemDaOrigem([nossa(1)], origem({ texto: 'não é esse' })), 'nenhuma');
});

test('origem: duas iguais na mesma janela (o mesmo «ok» duas vezes) = ambígua, não marca nenhuma', () => {
  assert.equal(mensagemDaOrigem([nossa(1), nossa(2, { criadaEm: ENVIADA - 1 })], origem()), 'ambigua');
});

function portaComOrigem(msgs: MensagemDaConversa[], o: { origem?: OrigemDaMensagem | null; erro?: Error; semOrigem?: boolean; alvo?: Alvo | null } = {}) {
  const base = portaDeEntrega(msgs);
  const chamadas = { origem: [] as string[], mensagens: 0 };
  const porta: PortaDaEntrega = {
    ...base.porta,
    ...(o.alvo !== undefined ? { async alvo() { return o.alvo ?? null; } } : {}),
    async mensagens() {
      chamadas.mensagens++;
      return msgs;
    },
    ...(o.semOrigem
      ? {}
      : {
          async origem(keyId: string) {
            chamadas.origem.push(keyId);
            if (o.erro) throw o.erro;
            return o.origem === undefined ? origem() : o.origem;
          },
        }),
  };
  return { porta, entregues: base.entregues, chamadas, base };
}

const AVISO_LID = { instancia: 'parauapebas-unidade', telefone: null, keyId: '3EB0678CCF7AFCD7C35A0C' };

test('REPRODUÇÃO 17/12 — aviso só com @lid de mensagem criada no Chatwoot: antes ficava «sem-conversa» (1 risquinho); agora a Evolution dá o telefone e a ÚNICA candidata é entregue', async () => {
  const t = portaComOrigem([nossa(62626), nossa(62500, { status: 'read' })]);
  const mem = novaMemoriaDaLida();
  const vistos = novaMemoriaDaEntrega();
  assert.equal(await processarEntrega(AVISO_LID, t.porta, mem, vistos, 1_000), 'entregue');
  assert.deepEqual(t.entregues, [62626]);
  assert.deepEqual(t.chamadas.origem, [AVISO_LID.keyId], 'a Evolution é consultada UMA vez');
  assert.equal(t.base.chamadas.alvo, 1, 'achou a conversa pelo telefone que a Evolution guardou');
  assert.equal(await processarEntrega(AVISO_LID, t.porta, mem, vistos, 2_000), 'repetida');
  assert.equal(t.chamadas.origem.length, 1);
});

test('origem: sem a função de consulta (chave da Evolution ausente) o comportamento é o de sempre — sem telefone e sem WAID, «sem-conversa»', async () => {
  const t = portaComOrigem([nossa(1)], { semOrigem: true });
  assert.equal(await processarEntrega(AVISO_LID, t.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'sem-conversa');
  assert.deepEqual(t.entregues, []);
});

test('origem: a Evolution não conhece a mensagem (ou só tem o @lid) → cai no caminho do WAID, como antes; sem nada, «sem-conversa»', async () => {
  const a = portaComOrigem([nossa(1), nossa(2, { sourceId: `WAID:${AVISO_LID.keyId}`, criadaEm: null })], { origem: null });
  assert.equal(await processarEntrega(AVISO_LID, a.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'entregue');
  assert.deepEqual(a.entregues, [1, 2], 'regra do WAID intacta: a sem id de antes e a confirmada');
  const b = portaComOrigem([nossa(1)], { origem: origem({ telefone: null }) });
  assert.equal(await processarEntrega(AVISO_LID, b.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'sem-conversa');
  assert.deepEqual(b.entregues, []);
});

test('origem: aviso COM telefone mas sem WAID na conversa (Sofia/régua) também resolve pela Evolution; com WAID achado a Evolution nem é consultada', async () => {
  const aviso = { instancia: 'parauapebas-unidade', telefone: '559499745062', keyId: AVISO_LID.keyId };
  const a = portaComOrigem([nossa(5)]);
  assert.equal(await processarEntrega(aviso, a.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'entregue');
  assert.deepEqual(a.entregues, [5]);
  const b = portaComOrigem([msg(3, { sourceId: `WAID:${AVISO_LID.keyId}` }), nossa(5)]);
  assert.equal(await processarEntrega(aviso, b.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'entregue');
  assert.deepEqual(b.entregues, [3]);
  assert.deepEqual(b.chamadas.origem, [], 'o WAID já resolveu: sem consulta à Evolution');
});

test('origem: ambígua não marca nada e diz «ambigua»; a mensagem fora da janela não é marcada', async () => {
  const a = portaComOrigem([nossa(1), nossa(2)]);
  assert.equal(await processarEntrega(AVISO_LID, a.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'ambigua');
  assert.deepEqual(a.entregues, []);
  const b = portaComOrigem([nossa(1, { criadaEm: ENVIADA - 3600 })]);
  assert.equal(await processarEntrega(AVISO_LID, b.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'nada-a-marcar');
  assert.deepEqual(b.entregues, []);
});

test('origem: a Evolution fora do ar NÃO é silêncio — se nada marcou, o erro sobe (o log mostra); se o WAID resolveu, ele marca normalmente', async () => {
  const falha = new Error('sem resposta da Evolution (TimeoutError)');
  const a = portaComOrigem([nossa(1)], { erro: falha });
  await assert.rejects(() => processarEntrega(AVISO_LID, a.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), /sem resposta da Evolution/);
  assert.deepEqual(a.entregues, []);
  const aviso = { instancia: 'parauapebas-unidade', telefone: '559499745062', keyId: AVISO_LID.keyId };
  const b = portaComOrigem([msg(3, { sourceId: `WAID:${AVISO_LID.keyId}` })], { erro: falha });
  assert.equal(await processarEntrega(aviso, b.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'entregue');
  const c = portaComOrigem([nossa(1)], { erro: falha });
  await assert.rejects(() => processarEntrega(aviso, c.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), /sem resposta da Evolution/);
});

test('origem: o WAID está na conversa e a mensagem já foi lida → NENHUMA outra de mesmo texto é marcada, e a Evolution nem é consultada (review)', async () => {
  const aviso = { instancia: 'parauapebas-unidade', telefone: '559499745062', keyId: AVISO_LID.keyId };
  const t = portaComOrigem([msg(3, { status: 'read', sourceId: `WAID:${AVISO_LID.keyId}` }), nossa(5)]);
  assert.equal(await processarEntrega(aviso, t.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'nada-a-marcar');
  assert.deepEqual(t.entregues, []);
  assert.deepEqual(t.chamadas.origem, []);
});

test('origem: telefone que SÓ a Evolution deu e o Chatwoot não acha → segue para o WAID nas conversas recentes, como antes (review)', async () => {
  const t = portaComOrigem([nossa(1), msg(2, { sourceId: `WAID:${AVISO_LID.keyId}` })], { alvo: null });
  assert.equal(await processarEntrega(AVISO_LID, t.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'entregue');
  assert.deepEqual(t.entregues, [1, 2]);
  // já o telefone que VEIO no aviso e não achou conversa continua «sem-conversa»
  const u = portaComOrigem([nossa(1)], { alvo: null });
  assert.equal(await processarEntrega({ ...AVISO_LID, telefone: '559499745062' }, u.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'sem-conversa');
});

// ── 3 bloqueadores do sênior no #823 (reproduzidos por ele) ───────────────────────────────────────────

/** a porta com VÁRIAS conversas: `mensagens(c)` devolve a de cada uma e `recentes` as lista; `alvo` aponta para a conversa pedida (ou nenhuma) */
function portaComConversas(conv: Record<number, MensagemDaConversa[]>, o: { origem?: OrigemDaMensagem | null; erro?: Error; alvo?: number | null } = {}) {
  const entregues: Array<[number, number]> = [];
  const porta: PortaDaEntrega = {
    async inboxIdentifier() {
      return 'x';
    },
    async alvo() {
      return o.alvo == null ? null : { conversa: o.alvo, sourceId: 's' };
    },
    async marcar() {},
    async mensagens(c) {
      return conv[c] ?? [];
    },
    async recentes() {
      return Object.keys(conv).map(Number);
    },
    async entregar(c, id) {
      entregues.push([c, id]);
    },
    async origem() {
      if (o.erro) throw o.erro;
      return o.origem === undefined ? origem() : o.origem;
    },
  };
  return { porta, entregues };
}
const WAID = `WAID:${AVISO_LID.keyId}`;

test('REGRESSÃO #823 (1): mensagem do celular da unidade (tem o WAID) em OUTRA conversa que a do telefone da Evolution → cai na busca antiga e marca, como no main', async () => {
  const conv = { 10: [nossa(1, { conteudo: 'outra', status: 'read' })], 20: [msg(5), msg(6, { sourceId: WAID, criadaEm: null })] };
  const t = portaComConversas(conv, { alvo: 10 });
  assert.equal(await processarEntrega(AVISO_LID, t.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'entregue');
  assert.deepEqual(t.entregues, [[20, 5], [20, 6]], 'a confirmada e a sem id de antes dela, na conversa certa');
});

test('REGRESSÃO #823 (1): o mesmo com o alvo em memória (30 min) já velho, apontando para a conversa errada', async () => {
  const conv = { 10: [nossa(1, { conteudo: 'outra', status: 'read' })], 20: [msg(5), msg(6, { sourceId: WAID, criadaEm: null })] };
  const t = portaComConversas(conv, { alvo: 10 });
  const mem = novaMemoriaDaLida();
  mem.alvos.set('2:559499745062', { alvo: { conversa: 10, sourceId: 's' }, ate: 1_000_000 });
  assert.equal(await processarEntrega(AVISO_LID, t.porta, mem, novaMemoriaDaEntrega(), 0), 'entregue');
  assert.deepEqual(t.entregues, [[20, 5], [20, 6]]);
});

test('#823 (1): a Evolution casa a ÚNICA mensagem na conversa do telefone → marca ali e NÃO sai varrendo as recentes; aviso COM telefone nunca cai na busca antiga', async () => {
  const conv = { 10: [nossa(1)], 20: [msg(6, { sourceId: WAID })] };
  const a = portaComConversas(conv, { alvo: 10 });
  assert.equal(await processarEntrega(AVISO_LID, a.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'entregue');
  assert.deepEqual(a.entregues, [[10, 1]]);
  // telefone que VEIO no aviso: só aquela conversa (comportamento do main), sem varrer as recentes
  const b = portaComConversas({ 10: [msg(2, { status: 'read' })], 20: [msg(6, { sourceId: WAID })] }, { alvo: 10 });
  assert.equal(await processarEntrega({ ...AVISO_LID, telefone: '559499745062' }, b.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'nada-a-marcar');
  assert.deepEqual(b.entregues, []);
});

test('ALARME FALSO #823 (2): só @lid + Evolution fora + a mensagem certa (WAID) já lida = «nada-a-marcar», sem lançar; sem o WAID em lugar nenhum o erro continua subindo', async () => {
  const falha = new Error('sem resposta da Evolution (TimeoutError)');
  const a = portaComConversas({ 20: [msg(6, { sourceId: WAID, status: 'read' })] }, { erro: falha });
  assert.equal(await processarEntrega(AVISO_LID, a.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'nada-a-marcar');
  assert.deepEqual(a.entregues, []);
  const b = portaComConversas({ 20: [nossa(6)] }, { erro: falha });
  await assert.rejects(() => processarEntrega(AVISO_LID, b.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), /sem resposta da Evolution/);
  // aviso com telefone, conversa com o WAID já lido, Evolution fora: também sem alarme (e sem consultar para marcar)
  const c = portaComConversas({ 10: [msg(3, { sourceId: WAID, status: 'read' })] }, { erro: falha, alvo: 10 });
  assert.equal(await processarEntrega({ ...AVISO_LID, telefone: '559499745062' }, c.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'nada-a-marcar');
});

test('MARCAÇÃO ERRADA #823 (3): A ficou «falhou» (Net::ReadTimeout) mas saiu depois; a equipe reenviou B com o mesmo texto → o aviso de A NÃO marca B (ambígua)', async () => {
  const texto = 'Bom dia';
  const conv = { 10: [nossa(1, { status: 'failed', criadaEm: ENVIADA - 70, conteudo: texto }), nossa(2, { criadaEm: ENVIADA - 5, conteudo: texto })] };
  const t = portaComConversas(conv, { alvo: 10, origem: origem({ texto }) });
  assert.equal(await processarEntrega(AVISO_LID, t.porta, novaMemoriaDaLida(), novaMemoriaDaEntrega(), 0), 'ambigua');
  assert.deepEqual(t.entregues, []);
});

test('#823 (3): «falhou» de OUTRO texto, ou velha demais, ou sozinha, não atrapalha nem é marcada', () => {
  const nova = nossa(2, { criadaEm: ENVIADA - 5 });
  assert.deepEqual(mensagemDaOrigem([nossa(1, { status: 'failed', conteudo: 'outro texto' }), nova], origem()), { id: 2 });
  assert.deepEqual(mensagemDaOrigem([nossa(1, { status: 'failed', criadaEm: ENVIADA - JANELA_DO_FALHOU_S - 1 }), nova], origem()), { id: 2 });
  assert.equal(mensagemDaOrigem([nossa(1, { status: 'failed', criadaEm: ENVIADA - JANELA_DO_FALHOU_S })], origem()), 'nenhuma', 'só «falhou»: nada a marcar');
  assert.equal(mensagemDaOrigem([nossa(1, { status: 'failed' }), nova], origem()), 'ambigua');
});
