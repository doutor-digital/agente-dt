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
import { reativar, type PortaDaPausa } from './chatwoot-pausa.js';
import { ATRIBUTO_PAUSA_DO_CONTATO, herdarPausaDoContato, marcarHeranca, pausarPorHeranca, portaDaPausaEmFila, POR_PAUSA_DO_CONTATO, VALIDADE_DA_CONFERENCIA_MS } from './chatwoot-pausa-do-contato.js';

const M = { conversa: 12, caixa: 2, slug: 'imperatriz', audios: [] as string[], mensagem: 9001 };

function chatwoot(o: { contato: string[] | null | 'falha'; conversa?: string[]; modo?: 'seco' | 'ligado'; status?: string; contatoId?: number | null; emTratamento?: boolean }) {
  const c = { etiquetas: [...(o.conversa ?? [])], attrs: {} as Record<string, unknown>, status: o.status ?? 'open' };
  const leituras: number[] = [];
  const gravacoes: string[] = [];
  const publicas: string[] = [];
  const notas: string[] = [];
  const modelo: string[] = [];
  const passadas: string[] = [];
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
    passarParaEquipe: async (_c, _l, motivo) => void passadas.push(motivo),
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
        ...(o.emTratamento ? { fichaEmTratamento: true } : {}),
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
    pausarPeloContato: (conversa) => pausarPorHeranca(pausaPorta, conversa, { [ATRIBUTO_PAUSA_DO_CONTATO]: '2026-12-23T14:00:00.000Z' }),
    marcarPeloContato: (conversa) => marcarHeranca(pausaPorta, conversa, { [ATRIBUTO_PAUSA_DO_CONTATO]: '2026-12-23T14:00:00.000Z' }),
  };
  return { p, c, leituras, gravacoes, publicas, notas, modelo, passadas, pausaPorta };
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

test('conversa que JÁ tem a etiqueta e o contato NÃO: lê o contato, não grava nada', async () => {
  const a = chatwoot({ contato: ['vip'], conversa: ['ia-pausada'] });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  assert.deepEqual(a.leituras, [77]);
  assert.deepEqual(a.gravacoes, []);
});

test('conversa pausada POR OUTRA PESSOA e contato também pausado: só a marca é gravada (a pausa e quem a pôs ficam); depois de «Devolver para a Sofia» a Sofia NÃO é pausada de novo', async () => {
  const a = chatwoot({ contato: ['ia-pausada'], conversa: ['ia-pausada'] });
  a.c.attrs = { ia_pausada_por: 'Ana', ia_pausada_em: '2026-12-23T10:00:00.000Z' };
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  assert.deepEqual(a.c.etiquetas, ['ia-pausada']);
  assert.equal(a.c.attrs.ia_pausada_por, 'Ana', 'quem pausou continua sendo a Ana');
  assert.ok(a.c.attrs[ATRIBUTO_PAUSA_DO_CONTATO], 'a marca foi gravada');
  assert.deepEqual(a.notas, []);

  assert.equal(await reativar(12, 'Ana', a.pausaPorta), 'reativou');
  assert.deepEqual(a.c.etiquetas, []);
  a.gravacoes.length = 0;
  assert.notEqual(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada', 'a atendente devolveu: a Sofia responde');
  assert.deepEqual(a.c.etiquetas, [], 'não foi pausada de novo');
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
  assert.equal(await herdarPausaDoContato({ conversa: 12, lida, modo: 'ligado', conferidas: new Map(), portas, ligada: false }), 'seguir');
  assert.equal(await herdarPausaDoContato({ conversa: 12, lida, modo: 'ligado', conferidas: new Map(), portas: {} }), 'seguir');
  assert.deepEqual(leu, []);
  assert.equal(await herdarPausaDoContato({ conversa: 12, lida, modo: 'ligado', conferidas: new Map(), portas }), 'calar', 'ligada por padrão');
  assert.equal(await herdarPausaDoContato({ conversa: 12, lida: { ...lida, grupo: true }, modo: 'ligado', conferidas: new Map(), portas }), 'seguir', 'grupo fica de fora');
});

test('conversa resolvida (a pausa não grava): a Sofia cala, mas a marca não é posta', async () => {
  const a = chatwoot({ contato: ['ia-pausada'], status: 'resolved' });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  assert.deepEqual(a.gravacoes, []);
  assert.equal(a.c.attrs[ATRIBUTO_PAUSA_DO_CONTATO], undefined);
});

test('paciente EM TRATAMENTO com o contato pausado: o desfecho de sempre (passa para a equipe, «calada/em-tratamento»); a herança não toma o lugar', async () => {
  const a = chatwoot({ contato: ['ia-pausada'], emTratamento: true });
  const eventos: Array<[string, string | null | undefined, string | null | undefined]> = [];
  a.p.registrarEvento = async (e) => void eventos.push([e.tipo, e.nome, e.detalhe]);
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  assert.deepEqual(eventos, [['equipe', undefined, 'ja-e-paciente'], ['decisao', 'calada', 'em-tratamento']]);
  assert.equal(a.passadas.length, 1, 'a conversa vai para a equipe, como antes');
  assert.deepEqual(a.leituras, [], 'nem lê o contato');
  assert.deepEqual(a.gravacoes, []);
});

test('a conferência «o contato não tinha a etiqueta» vale 30 min: depois disso lê de novo e a etiqueta posta no contato no meio da conversa pega', async () => {
  const lida = { id: 12, nome: 'M', telefone: '+55', attrs: {}, etiquetas: [], grupo: false, interno: false, contatoId: 77 } as ConversaLida;
  let doContato = ['vip'];
  let leituras = 0;
  const pausadas: number[] = [];
  const portas = { etiquetasDoContato: async () => (leituras++, doContato), pausarPeloContato: async (c: number) => (pausadas.push(c), 'pausou') };
  const conferidas = new Map<number, number>();
  let agora = 1_000_000;
  const rodar = () => herdarPausaDoContato({ conversa: 12, lida, modo: 'ligado', conferidas, portas, agora: () => agora });
  assert.equal(await rodar(), 'seguir');
  doContato = ['vip', 'ia-pausada'];
  agora += VALIDADE_DA_CONFERENCIA_MS - 1;
  assert.equal(await rodar(), 'seguir', 'ainda dentro da validade: não relê');
  assert.equal(leituras, 1);
  agora += 2;
  assert.equal(await rodar(), 'calar');
  assert.equal(leituras, 2);
  assert.deepEqual(pausadas, [12]);
});

test('a pausa herdada grava pela FILA: soma só a etiqueta que ela pôs e muda só as chaves de atributo que ela mudou (não desfaz o que outro gravou no meio)', async () => {
  // o que a conversa tinha quando a pausa leu: [anuncio] e {origem: 'Facebook'}; no meio, o formulário gravou [formulario] e {campo: 'x'}
  let etiquetas = ['anuncio'];
  let attrs: Record<string, unknown> = { origem: 'Facebook' };
  let lidas = 0;
  const gravouAtributos: Array<Record<string, unknown>> = [];
  const chamadas: Array<{ somar: string[]; tirar: string[] }> = [];
  const base: PortaDaPausa = {
    conversa: async () => {
      lidas++;
      const c = { etiquetas: [...etiquetas], atendente: null, attrs: { ...attrs }, status: 'open' };
      if (lidas === 1) {
        // depois desta 1ª leitura outro escritor grava
        etiquetas = ['anuncio', 'formulario'];
        attrs = { origem: 'Facebook', campo: 'x' };
      }
      return c;
    },
    etiquetas: async () => assert.fail('a gravação de etiquetas tem de passar pela fila'),
    atribuir: async () => {},
    atributos: async (_id, a) => {
      gravouAtributos.push(a);
      attrs = { ...a };
    },
    nota: async () => {},
    agora: () => new Date('2026-12-23T14:00:00Z'),
  };
  const mudar = async (_id: number, somar: string[], tirar: string[]) => {
    chamadas.push({ somar, tirar });
    etiquetas = [...new Set([...etiquetas.filter((e) => !tirar.includes(e)), ...somar])];
  };
  const r = await pausarPorHeranca(portaDaPausaEmFila(base, mudar), 12, { [ATRIBUTO_PAUSA_DO_CONTATO]: 'agora' });
  assert.equal(r, 'pausou');
  assert.deepEqual(chamadas, [{ somar: ['ia-pausada'], tirar: [] }]);
  assert.deepEqual(etiquetas.sort(), ['anuncio', 'formulario', 'ia-pausada'], 'a etiqueta do formulário ficou');
  assert.equal(attrs.campo, 'x', 'o atributo do formulário ficou');
  assert.equal(attrs.origem, 'Facebook');
  assert.equal(attrs.ia_pausada_por, POR_PAUSA_DO_CONTATO);
  assert.equal(attrs[ATRIBUTO_PAUSA_DO_CONTATO], 'agora');
  assert.equal(gravouAtributos.length, 1);
});

test('se a gravação dos atributos falha, o desfazer tira a etiqueta que a pausa acabou de pôr (nada de pausa sem dono)', async () => {
  let etiquetas = ['anuncio'];
  const base: PortaDaPausa = {
    conversa: async () => ({ etiquetas: [...etiquetas], atendente: null, attrs: {}, status: 'open' }),
    etiquetas: async () => assert.fail('tem de passar pela fila'),
    atribuir: async () => {},
    atributos: async () => {
      throw new Error('500 do Chatwoot');
    },
    nota: async () => {},
    agora: () => new Date('2026-12-23T14:00:00Z'),
  };
  const mudar = async (_id: number, somar: string[], tirar: string[]) => {
    etiquetas = [...new Set([...etiquetas.filter((e) => !tirar.includes(e)), ...somar])];
  };
  await assert.rejects(pausarPorHeranca(portaDaPausaEmFila(base, mudar), 12, { [ATRIBUTO_PAUSA_DO_CONTATO]: 'agora' }), /500/);
  assert.deepEqual(etiquetas, ['anuncio'], 'a etiqueta ia-pausada foi desfeita');
});

test('conversa com «esperando-humano» E «ia-pausada» (outra razão de calar vem primeiro) e contato pausado: a marca é gravada; depois do «Devolver» não repausa', async () => {
  const a = chatwoot({ contato: ['ia-pausada'], conversa: ['esperando-humano', 'ia-pausada'] });
  a.c.attrs = { ia_pausada_por: 'Ana', ia_pausada_em: '2026-12-23T10:00:00.000Z' };
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  assert.ok(a.c.attrs[ATRIBUTO_PAUSA_DO_CONTATO], 'a marca foi gravada');
  assert.deepEqual(a.c.etiquetas.sort(), ['esperando-humano', 'ia-pausada'], 'as etiquetas ficam como estavam');
});
