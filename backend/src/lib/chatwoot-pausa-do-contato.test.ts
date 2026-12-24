/**
 * A pausa que vem do CONTATO (chatwoot-pausa-do-contato.ts): o contato importado com `ia-pausada` e a conversa nova, sem a etiqueta.
 * Um Chatwoot de mentira (uma conversa e um contato, com etiquetas e atributos) alimenta a Sofia de verdade (`rodarSofia`), a pausa de verdade (`pausarSemMensagem`) e a
 * volta de verdade (`reativar`: o que o botão «Devolver para a Sofia» chama com o nome de quem clicou, e o que «Resolver» e o anúncio novo chamam com `null`).
 * Ids e telefones inventados.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { novaMemoriaDaIa, rodarSofia, type PortasDaIa } from './chatwoot-ia.js';
import type { ConversaLida } from './chatwoot-porta.js';
import { reativar, type PortaDaPausa } from './chatwoot-pausa.js';
import { herdarPausaDoContato, pausarPorHeranca, portaDaPausaEmFila, POR_PAUSA_DO_CONTATO, VALIDADE_DA_CONFERENCIA_MS } from './chatwoot-pausa-do-contato.js';

const M = { conversa: 12, caixa: 2, slug: 'imperatriz', audios: [] as string[], mensagem: 9001 };

function chatwoot(o: { contato: string[] | null | 'falha'; conversa?: string[]; modo?: 'seco' | 'ligado'; status?: string; contatoId?: number | null; emTratamento?: boolean }) {
  const c = { etiquetas: [...(o.conversa ?? [])], attrs: {} as Record<string, unknown>, status: o.status ?? 'open' };
  const contato = { etiquetas: Array.isArray(o.contato) ? [...o.contato] : [] };
  const leituras: number[] = [];
  const gravacoes: string[] = [];
  const publicas: string[] = [];
  const notas: string[] = [];
  const modelo: string[] = [];
  const passadas: string[] = [];
  const falhas = { gravarContato: false };
  const pausaPorta: PortaDaPausa = {
    conversa: async () => ({ etiquetas: [...c.etiquetas], atendente: null, attrs: { ...c.attrs }, status: c.status, ...(o.contatoId === null ? {} : { contatoId: o.contatoId ?? 77 }) }),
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
    etiquetasDoContato: async () => [...contato.etiquetas],
    gravarEtiquetasDoContato: async (_id, lista) => {
      if (falhas.gravarContato) throw new Error('Chatwoot recusou');
      gravacoes.push(`contato:${lista.join(',')}`);
      contato.etiquetas = [...lista];
    },
    agora: () => new Date('2026-12-23T14:00:00Z'),
  };
  const p: PortasDaIa = {
    estado: () => (o.modo === 'seco' ? 'seco' : 'ligado'),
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
      return o.contato === null ? null : [...contato.etiquetas];
    },
    pausarPeloContato: (conversa) => pausarPorHeranca(pausaPorta, conversa),
  };
  return { p, c, contato, leituras, gravacoes, publicas, notas, modelo, passadas, pausaPorta, falhas };
}

test('contato com ia-pausada e conversa SEM a etiqueta: a Sofia cala e a conversa é pausada (etiqueta + quem), sem nota nem mensagem', async () => {
  const a = chatwoot({ contato: ['ia-pausada', 'sem-follow-up'] });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  assert.deepEqual(a.modelo, [], 'o modelo não roda');
  assert.deepEqual(a.publicas, [], 'nada sai para o paciente');
  assert.deepEqual(a.notas, [], 'pausa sem nota');
  assert.deepEqual(a.c.etiquetas, ['ia-pausada']);
  assert.equal(a.c.attrs.ia_pausada_por, POR_PAUSA_DO_CONTATO);
  assert.ok(a.c.attrs.ia_pausada_em);
  assert.deepEqual(a.contato.etiquetas, ['ia-pausada', 'sem-follow-up'], 'o contato não é tocado');
});

test('«Devolver para a Sofia» (uma pessoa): tira a etiqueta da conversa E a do contato; a mensagem seguinte é respondida e nada repausa, nem com memória nova', async () => {
  const a = chatwoot({ contato: ['ia-pausada', 'sem-follow-up'] });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');

  assert.equal(await reativar(12, 'Ana', a.pausaPorta), 'reativou');
  assert.deepEqual(a.c.etiquetas, []);
  assert.deepEqual(a.contato.etiquetas, ['sem-follow-up'], 'só a ia-pausada saiu do contato; as outras ficam');
  a.gravacoes.length = 0;

  for (const memoria of [novaMemoriaDaIa(), novaMemoriaDaIa()]) {
    assert.notEqual(await rodarSofia(M, a.p, memoria), 'calada', 'a atendente devolveu: a Sofia responde');
  }
  assert.deepEqual(a.c.etiquetas, [], 'não foi pausada de novo');
  assert.deepEqual(a.gravacoes, []);
  assert.ok(a.modelo.length >= 1);
});

test('RESOLVER a conversa e o ANÚNCIO NOVO (quem = null) NÃO devolvem à Sofia enquanto o contato está pausado; a Sofia segue calada', async () => {
  const a = chatwoot({ contato: ['ia-pausada'] });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  assert.equal(await reativar(12, null, a.pausaPorta), 'segue-pausada', 'resolver');
  assert.equal(await reativar(12, null, a.pausaPorta, { motivo: 'o paciente chegou por um anúncio novo' }), 'segue-pausada', 'anúncio novo');
  assert.deepEqual(a.c.etiquetas, ['ia-pausada']);
  assert.deepEqual(a.contato.etiquetas, ['ia-pausada']);
  assert.deepEqual(a.notas, [], 'nenhuma nota «IA reativada» mentindo');
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  assert.deepEqual(a.modelo, []);
  // e só a pessoa encerra
  assert.equal(await reativar(12, 'Ana', a.pausaPorta), 'reativou');
  assert.notEqual(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
});

test('conversa pausada POR OUTRA PESSOA e contato também pausado: resolver não devolve; o «Devolver» dela limpa os dois e a Sofia responde', async () => {
  const a = chatwoot({ contato: ['ia-pausada'], conversa: ['ia-pausada'] });
  a.c.attrs = { ia_pausada_por: 'Ana', ia_pausada_em: '2026-12-23T10:00:00.000Z' };
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  assert.deepEqual(a.leituras, [], 'já pausada: nem lê o contato');
  assert.equal(await reativar(12, null, a.pausaPorta), 'segue-pausada');
  assert.equal(await reativar(12, 'Ana', a.pausaPorta), 'reativou');
  assert.deepEqual(a.contato.etiquetas, []);
  assert.notEqual(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  assert.deepEqual(a.c.etiquetas, []);
});

test('se a etiqueta da conversa sair por outro caminho (menu de etiquetas) e o contato seguir pausado, a mensagem seguinte repausa', async () => {
  const a = chatwoot({ contato: ['ia-pausada'] });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  a.c.etiquetas = [];
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  assert.deepEqual(a.c.etiquetas, ['ia-pausada']);
  assert.deepEqual(a.modelo, []);
});

test('o «Devolver» não consegue tirar a etiqueta do contato: o erro sobe e a conversa SEGUE pausada (a pessoa tenta de novo)', async () => {
  const a = chatwoot({ contato: ['ia-pausada'] });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  a.falhas.gravarContato = true;
  await assert.rejects(reativar(12, 'Ana', a.pausaPorta), /recusou/);
  assert.deepEqual(a.c.etiquetas, ['ia-pausada']);
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  a.falhas.gravarContato = false;
  assert.equal(await reativar(12, 'Ana', a.pausaPorta), 'reativou');
});

test('contato SEM a etiqueta: nada muda — o «Devolver» e o «Resolver» são os de sempre, a Sofia responde, nada é gravado e o contato é lido UMA vez', async () => {
  const a = chatwoot({ contato: ['sem-follow-up', 'vip'] });
  const mem = novaMemoriaDaIa();
  assert.notEqual(await rodarSofia(M, a.p, mem), 'calada');
  assert.notEqual(await rodarSofia(M, a.p, mem), 'calada');
  assert.deepEqual(a.gravacoes, []);
  assert.deepEqual(a.leituras, [77]);
  // conversa pausada pela equipe, contato sem a etiqueta: reativar como sempre
  a.c.etiquetas = ['ia-pausada'];
  a.c.attrs = { ia_pausada_por: 'Ana' };
  assert.equal(await reativar(12, null, a.pausaPorta), 'reativou');
  assert.deepEqual(a.contato.etiquetas, ['sem-follow-up', 'vip']);
  assert.ok(a.modelo.length >= 1);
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
  assert.notEqual(await rodarSofia(M, chatwoot({ contato: null }).p, novaMemoriaDaIa()), 'calada');
});

test('a gravação da pausa falha ANTES de gravar: a Sofia cala mesmo assim e a mensagem seguinte tenta de novo', async () => {
  const a = chatwoot({ contato: ['ia-pausada'] });
  a.p.pausarPeloContato = async () => {
    throw new Error('Chatwoot recusou');
  };
  const mem = novaMemoriaDaIa();
  assert.equal(await rodarSofia(M, a.p, mem), 'calada');
  assert.equal(await rodarSofia(M, a.p, mem), 'calada');
  assert.deepEqual(a.modelo, []);
  assert.equal(mem.contatoConferido.size, 0);
  assert.equal(a.leituras.length, 2, 'releu o contato');
});

test('os atributos são APLICADOS pelo Chatwoot e a resposta dá erro/tempo esgotado (caso do review do sênior): a Sofia NUNCA responde o contato pausado; a mensagem seguinte conserta', async () => {
  const a = chatwoot({ contato: ['ia-pausada'] });
  let falharOsAtributos = true;
  const original = a.pausaPorta.atributos;
  a.pausaPorta.atributos = async (id, attrs) => {
    await original(id, attrs); // o Chatwoot aplicou…
    if (falharOsAtributos) throw new Error('TimeoutError: tempo esgotado (60 s)'); // …mas a resposta não voltou
  };
  const mem = novaMemoriaDaIa();
  assert.equal(await rodarSofia(M, a.p, mem), 'calada', '1ª mensagem: cala');
  assert.deepEqual(a.c.etiquetas, [], 'o desfazer tirou a etiqueta');
  assert.ok(a.c.attrs.ia_pausada_por, 'os atributos ficaram (como no relato do sênior)');
  falharOsAtributos = false;
  assert.equal(await rodarSofia(M, a.p, mem), 'calada', '2ª mensagem: não há marca que a faça seguir — o contato segue pausado e a conversa é pausada de novo');
  assert.deepEqual(a.c.etiquetas, ['ia-pausada']);
  assert.deepEqual(a.modelo, [], 'o modelo nunca rodou');
  assert.deepEqual(a.publicas, []);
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

test('conversa resolvida (a pausa não grava): a Sofia cala e nada é gravado', async () => {
  const a = chatwoot({ contato: ['ia-pausada'], status: 'resolved' });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  assert.deepEqual(a.gravacoes, []);
});

test('sem o id do contato, chave desligada ou porta ausente: a regra não roda; grupo fica de fora', async () => {
  const semId = chatwoot({ contato: ['ia-pausada'], contatoId: null });
  assert.notEqual(await rodarSofia(M, semId.p, novaMemoriaDaIa()), 'calada');
  assert.deepEqual(semId.leituras, []);

  const lida = { id: 12, nome: 'M', telefone: '+55', attrs: {}, etiquetas: [], grupo: false, interno: false, contatoId: 77 } as ConversaLida;
  const leu: number[] = [];
  const portas = { etiquetasDoContato: async (id: number) => (leu.push(id), ['ia-pausada']), pausarPeloContato: async () => 'pausou' };
  assert.equal(await herdarPausaDoContato({ conversa: 12, lida, modo: 'ligado', conferidas: new Map(), portas, ligada: false }), 'seguir');
  assert.equal(await herdarPausaDoContato({ conversa: 12, lida, modo: 'ligado', conferidas: new Map(), portas: {} }), 'seguir');
  assert.deepEqual(leu, []);
  assert.equal(await herdarPausaDoContato({ conversa: 12, lida, modo: 'ligado', conferidas: new Map(), portas }), 'calar', 'ligada por padrão');
  assert.equal(await herdarPausaDoContato({ conversa: 12, lida: { ...lida, grupo: true }, modo: 'ligado', conferidas: new Map(), portas }), 'seguir');
});

test('chave CHATWOOT_PAUSA_DO_CONTATO=0: o «Devolver» e o «Resolver» são os de sempre e não tocam no contato', async () => {
  const antes = process.env.CHATWOOT_PAUSA_DO_CONTATO;
  process.env.CHATWOOT_PAUSA_DO_CONTATO = '0';
  try {
    const a = chatwoot({ contato: ['ia-pausada'], conversa: ['ia-pausada'] });
    a.c.attrs = { ia_pausada_por: 'Ana' };
    assert.equal(await reativar(12, null, a.pausaPorta), 'reativou', 'resolver devolve como sempre');
    assert.deepEqual(a.contato.etiquetas, ['ia-pausada']);
  } finally {
    if (antes === undefined) delete process.env.CHATWOOT_PAUSA_DO_CONTATO;
    else process.env.CHATWOOT_PAUSA_DO_CONTATO = antes;
  }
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
  let etiquetas = ['anuncio'];
  let attrs: Record<string, unknown> = { origem: 'Facebook' };
  let lidas = 0;
  const chamadas: Array<{ somar: string[]; tirar: string[] }> = [];
  const base: PortaDaPausa = {
    conversa: async () => {
      lidas++;
      const c = { etiquetas: [...etiquetas], atendente: null, attrs: { ...attrs }, status: 'open' };
      if (lidas === 1) {
        // depois desta 1ª leitura outro escritor (o formulário) grava
        etiquetas = ['anuncio', 'formulario'];
        attrs = { origem: 'Facebook', campo: 'x' };
      }
      return c;
    },
    etiquetas: async () => assert.fail('a gravação de etiquetas tem de passar pela fila'),
    atribuir: async () => {},
    atributos: async (_id, a) => {
      attrs = { ...a };
    },
    nota: async () => {},
    agora: () => new Date('2026-12-23T14:00:00Z'),
  };
  const mudar = async (_id: number, somar: string[], tirar: string[]) => {
    chamadas.push({ somar, tirar });
    etiquetas = [...new Set([...etiquetas.filter((e) => !tirar.includes(e)), ...somar])];
  };
  assert.equal(await pausarPorHeranca(portaDaPausaEmFila(base, mudar), 12), 'pausou');
  assert.deepEqual(chamadas, [{ somar: ['ia-pausada'], tirar: [] }]);
  assert.deepEqual(etiquetas.sort(), ['anuncio', 'formulario', 'ia-pausada']);
  assert.equal(attrs.campo, 'x', 'o atributo do formulário ficou');
  assert.equal(attrs.ia_pausada_por, POR_PAUSA_DO_CONTATO);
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
  await assert.rejects(pausarPorHeranca(portaDaPausaEmFila(base, mudar), 12), /500/);
  assert.deepEqual(etiquetas, ['anuncio'], 'a etiqueta ia-pausada foi desfeita');
});

test('«Devolver» com nome vazio ainda é uma PESSOA (não vira «automático»); resolver sem conseguir ler o contato devolve como antes e a mensagem seguinte repausa', async () => {
  const a = chatwoot({ contato: ['ia-pausada'] });
  assert.equal(await rodarSofia(M, a.p, novaMemoriaDaIa()), 'calada');
  assert.equal(await reativar(12, '', a.pausaPorta), 'reativou', 'nome vazio = pessoa: limpa o contato e devolve');
  assert.deepEqual(a.contato.etiquetas, []);

  const b = chatwoot({ contato: [' IA-pausada'] });
  b.c.etiquetas = ['ia-pausada'];
  b.c.attrs = { ia_pausada_por: 'etiqueta do contato' };
  assert.equal(await reativar(12, 'Ana', b.pausaPorta), 'reativou', 'a variante com espaço/maiúscula também sai do contato');
  assert.deepEqual(b.contato.etiquetas, []);

  const c = chatwoot({ contato: ['ia-pausada'] });
  assert.equal(await rodarSofia(M, c.p, novaMemoriaDaIa()), 'calada');
  const lerOriginal = c.pausaPorta.etiquetasDoContato!;
  c.pausaPorta.etiquetasDoContato = async () => {
    throw new Error('500');
  };
  await assert.rejects(reativar(12, 'Ana', c.pausaPorta), /500/, 'Devolver: falha fechada, a conversa segue pausada');
  assert.deepEqual(c.c.etiquetas, ['ia-pausada']);
  assert.equal(await reativar(12, null, c.pausaPorta), 'reativou', 'resolver: segue como antes');
  c.pausaPorta.etiquetasDoContato = lerOriginal;
  assert.equal(await rodarSofia(M, c.p, novaMemoriaDaIa()), 'calada', 'e a próxima mensagem repausa, porque o contato segue pausado');
  assert.deepEqual(c.c.etiquetas, ['ia-pausada']);
});
