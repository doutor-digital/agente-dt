/**
 * A pausa que vem do CONTATO (chatwoot-pausa-do-contato.ts): o contato importado com `ia-pausada` e a conversa nova, sem a etiqueta.
 * Um Chatwoot de mentira (uma conversa com etiquetas e atributos) alimenta a Sofia de verdade (`rodarSofia`), a pausa de verdade (`pausarSemMensagem`) e a volta de
 * verdade (`reativar`, o que o botão «Devolver para a Sofia» chama). Ids e telefones inventados.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { novaMemoriaDaIa, rodarSofia, type PortasDaIa } from './chatwoot-ia.js';
import type { ConversaLida } from './chatwoot-porta.js';
import { pausarSemMensagem, reativar, type PortaDaPausa } from './chatwoot-pausa.js';
import { ATRIBUTO_PAUSA_DO_CONTATO, herdarPausaDoContato, POR_PAUSA_DO_CONTATO } from './chatwoot-pausa-do-contato.js';

const M = { conversa: 12, caixa: 2, slug: 'imperatriz', audios: [] as string[], mensagem: 9001 };

function chatwoot(o: { contato: string[] | null | 'falha'; conversa?: string[]; modo?: 'seco' | 'ligado'; status?: string; contatoId?: number | null }) {
  const c = { etiquetas: [...(o.conversa ?? [])], attrs: {} as Record<string, unknown>, status: o.status ?? 'open' };
  const leituras: number[] = [];
  const gravacoes: string[] = [];
  const publicas: string[] = [];
  const notas: string[] = [];
  const modelo: string[] = [];
  const pausaPorta: PortaDaPausa = {
    conversa: async () => ({ etiquetas: [...c.etiquetas], atendente: null, attrs: { ...c.attrs }, status: c.status }),
    etiquetas: async (_id, lista) => {
      gravacoes.push(`etiquetas:${lista.join(',')}`);
      c.etiquetas = [...lista];
    },
    atribuir: async () => {},
    atributos: async (_id, attrs) => {
      gravacoes.push(`atributos:${Object.keys(attrs).sort().join(',')}`);
      c.attrs = { ...attrs };
    },
    nota: async (_id, t) => void notas.push(t),
    agora: () => new Date('2026-12-23T14:00:00Z'),
  };
  const p: PortasDaIa = {
    estado: () => o.modo === 'seco' ? 'seco' : 'ligado',
    unidade: async () => ({ slug: 'imperatriz' }) as Unit,
    mensagens: async () => [{ id: 1, message_type: 0, private: false, content: 'oi, quanto custa?' }],
    nota: async (_c, t) => void notas.push(t),
    publica: async (_c, t) => {
      publicas.push(t);
      return { usuario: 3 };
    },
    agendaReal: async () => [],
    passarParaEquipe: async () => {},
    transcrever: async () => '',
    conversa: async () =>
      ({
        id: 12,
        nome: 'Maria',
        telefone: '+5599999990000',
        attrs: { ...c.attrs },
        etiquetas: [...c.etiquetas],
        grupo: false,
        interno: false,
        ...(o.contatoId === null ? {} : { contatoId: o.contatoId ?? 77 }),
      }) as ConversaLida,
    cartaoNoKommo: async () => null,
    sofia: async () => {
      modelo.push('chamou o modelo');
      return { resposta: 'Olá! Posso ajudar.', acoes: [], pix: null, cartao: null, passouParaEquipe: false };
    },
    agendar: (fn, ms) => setTimeout(fn, ms),
    cancelar: (t) => clearTimeout(t as NodeJS.Timeout),
    hoje: () => '2026-12-23',
    etiquetasDoContato: async (id) => {
      leituras.push(id);
      if (o.contato === 'falha') throw new Error('Chatwoot fora do ar');
      return o.contato;
    },
    pausarPeloContato: (conversa) =>
      pausarSemMensagem(conversa, POR_PAUSA_DO_CONTATO, pausaPorta, { atributosExtras: { [ATRIBUTO_PAUSA_DO_CONTATO]: '2026-12-23T14:00:00.000Z' } }),
  };
  return { p, c, leituras, gravacoes, publicas, notas, modelo, pausaPorta };
}

test('contato com ia-pausada e conversa SEM a etiqueta: a Sofia cala, a conversa é pausada (etiqueta + quem + marca), sem nota nem mensagem', async () => {
  const a = chatwoot({ contato: ['ia-pausada', 'sem-follow-up'] });
  const mem = novaMemoriaDaIa();
  const r = await rodarSofia(M, a.p, mem);
  assert.equal(r, 'calada');
  assert.deepEqual(a.modelo, [], 'o modelo não roda');
  assert.deepEqual(a.publicas, [], 'nada sai para o paciente');
  assert.deepEqual(a.notas, [], 'pausa sem nota');
  assert.deepEqual(a.c.etiquetas, ['ia-pausada']);
  assert.equal(a.c.attrs.ia_pausada_por, POR_PAUSA_DO_CONTATO);
  assert.ok(a.c.attrs[ATRIBUTO_PAUSA_DO_CONTATO], 'a marca da herança fica na conversa');
  assert.ok(a.c.attrs.ia_pausada_em);
});

test('a atendente clica «Devolver para a Sofia» e o contato SEGUE com a etiqueta: a mensagem seguinte NÃO pausa de novo e a Sofia responde', async () => {
  const a = chatwoot({ contato: ['ia-pausada'] });
  const mem = novaMemoriaDaIa();
  assert.equal(await rodarSofia(M, a.p, mem), 'calada');

  // o botão «Devolver para a Sofia» = reativar(conversa, nome, porta)
  assert.equal(await reativar(12, 'Ana', a.pausaPorta), 'reativou');
  assert.deepEqual(a.c.etiquetas, [], 'a etiqueta saiu da conversa');
  assert.ok(a.c.attrs[ATRIBUTO_PAUSA_DO_CONTATO], 'a marca fica: a herança vale uma vez');
  a.gravacoes.length = 0;
  a.leituras.length = 0;

  // outra vida do processo (memória nova, como depois de um deploy): a marca na conversa é o que impede
  for (const memoria of [mem, novaMemoriaDaIa()]) {
    const r = await rodarSofia(M, a.p, memoria);
    assert.notEqual(r, 'calada', 'a Sofia responde: a atendente devolveu');
  }
  assert.deepEqual(a.c.etiquetas, [], 'não foi pausada de novo');
  assert.deepEqual(a.gravacoes, [], 'nenhuma gravação');
  assert.deepEqual(a.leituras, [], 'nem leu o contato outra vez: a marca basta');
  assert.ok(a.modelo.length >= 1);
});

test('resolver a conversa também devolve (reativar sem nome) e a pausa herdada não volta', async () => {
  const a = chatwoot({ contato: ['ia-pausada'] });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  assert.equal(await reativar(12, null, a.pausaPorta), 'reativou');
  assert.notEqual(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  assert.deepEqual(a.c.etiquetas, []);
});

test('contato SEM a etiqueta: nada muda — a Sofia responde, nada é gravado, e o contato é lido UMA vez por conversa', async () => {
  const a = chatwoot({ contato: ['sem-follow-up', 'vip'] });
  const mem = novaMemoriaDaIa();
  assert.notEqual(await rodarSofia(M, a.p, mem), 'calada');
  assert.notEqual(await rodarSofia(M, a.p, mem), 'calada');
  assert.deepEqual(a.gravacoes, []);
  assert.deepEqual(a.c.etiquetas, []);
  assert.deepEqual(a.c.attrs, {});
  assert.deepEqual(a.leituras, [77], 'lida uma vez; a segunda mensagem usa a memória');
  assert.ok(a.modelo.length >= 1);
});

test('conversa que JÁ tem a etiqueta: não lê o contato nem grava (quem cala é a regra de sempre)', async () => {
  const a = chatwoot({ contato: ['ia-pausada'], conversa: ['ia-pausada'] });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  assert.deepEqual(a.leituras, []);
  assert.deepEqual(a.gravacoes, []);
});

test('modo SECO: cala, mas não grava nada (nem etiqueta, nem atributo, nem nota)', async () => {
  const a = chatwoot({ contato: ['ia-pausada'], modo: 'seco' });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  assert.deepEqual(a.gravacoes, []);
  assert.deepEqual(a.notas, []);
  assert.deepEqual(a.c.etiquetas, []);
  assert.deepEqual(a.modelo, []);
});

test('não deu para ler o contato: a Sofia segue como antes, sem gravar, e tenta de novo na mensagem seguinte', async () => {
  const falha = chatwoot({ contato: 'falha' });
  const mem = novaMemoriaDaIa();
  assert.notEqual(await rodarSofia(M, falha.p, mem), 'calada');
  assert.notEqual(await rodarSofia(M, falha.p, mem), 'calada');
  assert.deepEqual(falha.leituras, [77, 77], 'a falha não vira «conferido»');
  assert.deepEqual(falha.gravacoes, []);
  const nulo = chatwoot({ contato: null });
  assert.notEqual(await rodarSofia(M, nulo.p, novaMemoriaDaIa()), 'calada');
});

test('a gravação da pausa falha: a Sofia cala mesmo assim (o contato está pausado) e a marca não fica, para a mensagem seguinte tentar de novo', async () => {
  const a = chatwoot({ contato: ['ia-pausada'] });
  a.p.pausarPeloContato = async () => {
    throw new Error('Chatwoot recusou');
  };
  const mem = novaMemoriaDaIa();
  assert.equal(await rodarSofia(M, a.p, mem), 'calada');
  assert.deepEqual(a.modelo, []);
  assert.equal(mem.contatoConferido.size, 0, 'não foi dado como conferido');
  assert.equal(await rodarSofia(M, a.p, mem), 'calada');
  assert.equal(a.leituras.length, 2, 'releu o contato');
});

test('sem o id do contato, a chave desligada (CHATWOOT_PAUSA_DO_CONTATO=0) ou porta ausente: a regra não roda', async () => {
  const semId = chatwoot({ contato: ['ia-pausada'], contatoId: null });
  assert.notEqual(await rodarSofia(M, semId.p, novaMemoriaDaIa()), 'calada');
  assert.deepEqual(semId.leituras, []);

  const lida = { id: 12, nome: 'M', telefone: '+55', attrs: {}, etiquetas: [], grupo: false, interno: false, contatoId: 77 } as ConversaLida;
  const leu: number[] = [];
  const portas = { etiquetasDoContato: async (id: number) => (leu.push(id), ['ia-pausada']), pausarPeloContato: async () => 'pausou' as const };
  assert.equal(await herdarPausaDoContato({ conversa: 12, lida, modo: 'ligado', conferidas: new Set(), portas, ligada: false }), 'seguir');
  assert.equal(await herdarPausaDoContato({ conversa: 12, lida, modo: 'ligado', conferidas: new Set(), portas: {} }), 'seguir');
  assert.deepEqual(leu, []);
  assert.equal(await herdarPausaDoContato({ conversa: 12, lida, modo: 'ligado', conferidas: new Set(), portas }), 'calar', 'ligada por padrão');
  assert.equal(await herdarPausaDoContato({ conversa: 12, lida: { ...lida, grupo: true }, modo: 'ligado', conferidas: new Set(), portas }), 'seguir', 'grupo fica de fora');
});

test('conversa resolvida (a pausa não grava): a Sofia cala, mas a marca não é posta', async () => {
  const a = chatwoot({ contato: ['ia-pausada'], status: 'resolved' });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  assert.deepEqual(a.gravacoes, []);
  assert.equal(a.c.attrs[ATRIBUTO_PAUSA_DO_CONTATO], undefined);
});
