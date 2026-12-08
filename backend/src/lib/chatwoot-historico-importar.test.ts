/** A importação do histórico antigo: lê as fontes (falsas aqui), conta, e só grava com gravador; idempotência pela chave única. Dado INVENTADO. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importarKapso, importarKommo, importarSofia, portaKapsoHttp, type PortaKapso, type PortaSofia } from './chatwoot-historico-importar.js';
import type { LinhaDoHistorico } from './chatwoot-historico-antigo.js';

const msg = (id: string, tipo = 'text', extra: object = {}) => ({ id, type: tipo, timestamp: '1790000000', from: '5511999990001', text: { body: `t-${id}` }, kapso: { direction: 'inbound', origin: 'history_sync', phone_number: '5511999990001' }, ...extra });

function portaKapsoDePaginas(paginas: Record<string, unknown[][]>): PortaKapso & { chamadas: string[] } {
  const chamadas: string[] = [];
  return {
    chamadas,
    async mensagensDoNumero(numero, depois) {
      chamadas.push(`${numero}|${depois ?? ''}`);
      const i = depois ? Number(depois) : 0;
      const lista = paginas[numero] ?? [];
      return { data: lista[i] ?? [], proximo: i + 1 < lista.length ? String(i + 1) : null };
    },
  };
}

test('Kapso: percorre todas as páginas de cada número, conta importáveis e motivos, e SECO não grava', async () => {
  const porta = portaKapsoDePaginas({ '111': [[msg('a'), msg('b', 'errors')], [msg('c', 'audio')]], '222': [[msg('d', 'text', { from: 'BR.1', kapso: { direction: 'inbound' } })]] });
  const r = await importarKapso({ contaId: 1, unidade: 'u', gravador: null, porta, numeros: ['111', '222'] });
  assert.equal(r.lidas, 4);
  assert.equal(r.importaveis, 2);
  assert.deepEqual(r.descartadas, { 'tipo-errors': 1, 'sem-telefone': 1 });
  assert.deepEqual(r.porOrigem, { history_sync: 2 });
  assert.equal(r.telefones, 1);
  assert.equal(r.novas, 0);
  assert.deepEqual(porta.chamadas, ['111|', '111|1', '222|']);
});

test('Kapso: COM gravador grava em lotes só as importáveis; rodar de novo só conta as novas (idempotência)', async () => {
  const guardado = new Set<string>();
  const gravador = {
    async gravar(_c: number, _u: string, linhas: readonly LinhaDoHistorico[]) {
      let novas = 0;
      for (const l of linhas) if (!guardado.has(`${l.fonte}|${l.idExterno}`)) { guardado.add(`${l.fonte}|${l.idExterno}`); novas++; }
      return novas;
    },
  };
  const porta = portaKapsoDePaginas({ '111': [[msg('a'), msg('b', 'errors'), msg('c')]] });
  const um = await importarKapso({ contaId: 1, unidade: 'u', gravador, porta, numeros: ['111'] });
  assert.equal(um.novas, 2);
  const dois = await importarKapso({ contaId: 1, unidade: 'u', gravador, porta, numeros: ['111'] });
  assert.equal(dois.novas, 0);
  assert.equal(guardado.size, 2);
});

test('Kapso: cursor repetido não vira laço', async () => {
  const porta: PortaKapso = { mensagensDoNumero: async (_n, d) => ({ data: [msg(`x${d ?? 0}`)], proximo: 'mesmo' }) };
  const r = await importarKapso({ contaId: 1, unidade: 'u', gravador: null, porta, numeros: ['1'] });
  assert.ok(r.lidas <= 3);
});

test('portaKapsoHttp: manda a chave só no cabeçalho X-API-Key, repete em 429/5xx e não repete em 401', async () => {
  const visto: Array<{ url: string; chave: string | undefined }> = [];
  let n = 0;
  const f = (async (url: string, init: RequestInit) => {
    visto.push({ url, chave: (init.headers as Record<string, string>)['X-API-Key'] });
    n++;
    if (n === 1) return new Response('{}', { status: 429 });
    return new Response(JSON.stringify({ data: [{ id: 1 }], paging: { next: 'p2', cursors: { after: 'CUR' } } }), { status: 200 });
  }) as unknown as typeof fetch;
  const porta = portaKapsoHttp('segredo', f, async () => undefined);
  const p = await porta.mensagensDoNumero('123', null);
  assert.equal(p.proximo, 'CUR');
  assert.equal(visto.length, 2);
  assert.ok(visto.every((v) => v.chave === 'segredo' && !v.url.includes('segredo')));
  assert.ok(visto[0]!.url.includes('phone_number_id=123'));
  const nao = portaKapsoHttp('x', (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch, async () => undefined);
  await assert.rejects(() => nao.mensagensDoNumero('1', null), /kapso 401/);
});

test('Sofia: pagina por cursor, usa o telefone do cartão quando a conversa não o guardou e conta o que não tem telefone', async () => {
  const todas = Array.from({ length: 5 }, (_, i) => ({ id: `m${i}`, role: i === 4 ? 'tool' : 'user', content: `c${i}`, createdAt: new Date(1790000000000 + i), phone: i < 2 ? '11999990001' : null, leadId: i === 2 ? '9' : null }));
  const porta: PortaSofia = { mensagens: async (_s, depois, quantas) => { const ini = depois ? todas.findIndex((m) => m.id === depois) + 1 : 0; return todas.slice(ini, ini + quantas); } };
  const r = await importarSofia({ contaId: 1, unidade: 'u', gravador: null, porta, slugs: ['u'], fonePorLead: new Map([['9', '+5511999990001']]) });
  assert.equal(r.lidas, 5);
  assert.equal(r.importaveis, 3);
  assert.deepEqual(r.descartadas, { 'sem-telefone': 1, 'papel-tool': 1 });
});

test('Kommo: sem permissão de chats (null em todos) não importa nada e diz quantos cartões ficaram sem conversa', async () => {
  const r = await importarKommo({ contaId: 1, unidade: 'u', gravador: null, leads: [{ leadId: 1, telefone: '+5511999990001' }, { leadId: 2, telefone: '+5511999990002' }], porta: { conversa: async () => null } });
  assert.equal(r.cartoes, 2);
  assert.equal(r.semConversa, 2);
  assert.equal(r.importaveis, 0);
});

test('Kommo: com conversa, grava no telefone do cartão', async () => {
  const r = await importarKommo({
    contaId: 1,
    unidade: 'u',
    gravador: null,
    leads: [{ leadId: 1, telefone: '+5511999990001' }],
    porta: { conversa: async () => [{ id: 'k1', type: 'incoming', text: 'oi', created_at: 1790000000 }, { id: 'k2', type: 'outgoing', text: 'olá', created_at: 1790000100 }] },
  });
  assert.equal(r.importaveis, 2);
  assert.equal(r.telefones, 1);
  assert.equal(r.semConversa, 0);
});

test('corte POR FONTE: cada número do Kapso e a Sofia têm o seu; o que foi enviado nele ou depois já é nativo e não entra', async () => {
  const porta = portaKapsoDePaginas({ '111': [[msg('a'), msg('b')]], '222': [[msg('c'), msg('d')]] });
  const T = 1790000000;
  // 111 corta antes das mensagens (nada entra); 222 corta depois (tudo entra): o mesmo instante NÃO vale para os dois
  const r = await importarKapso({ contaId: 1, unidade: 'u', gravador: null, porta, numeros: ['111', '222'], atePorNumero: { '111': new Date(T * 1000), '222': new Date((T + 1) * 1000) } });
  assert.equal(r.importaveis, 2);
  assert.deepEqual(r.descartadas, { depois_do_corte: 2 });
  const sem = await importarKapso({ contaId: 1, unidade: 'u', gravador: null, porta, numeros: ['111', '222'] });
  assert.equal(sem.importaveis, 4, 'sem corte (só em seco) entra tudo');
});

test('corte da Sofia é só dela: mensagens depois do corte não entram e as de antes entram', async () => {
  const porta: PortaSofia = {
    async mensagens() {
      return [
        { id: '1', role: 'user', content: 'a', createdAt: new Date('2026-11-20T10:00:00Z'), phone: '5511999990001', leadId: '1' },
        { id: '2', role: 'assistant', content: 'b', createdAt: new Date('2026-12-07T16:00:00Z'), phone: '5511999990001', leadId: '1' },
      ];
    },
  };
  const r = await importarSofia({ contaId: 1, unidade: 'u', gravador: null, porta, slugs: ['u'], ate: new Date('2026-12-07T15:52:56Z') });
  assert.equal(r.importaveis, 1);
  assert.deepEqual(r.descartadas, { depois_do_corte: 1 });
});
