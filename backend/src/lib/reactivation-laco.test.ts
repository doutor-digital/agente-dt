/**
 * O laço da reativação RODANDO (24/12/2026, reprovação do #901): `reativarConversas` com dependências falsas, sem ler o código-fonte.
 *
 * O que isto prova (cada ponto foi um furo apontado pelo sênior):
 *  - uma queda curta do Kommo (falha de LEITURA do cartão) em 3 varreduras NÃO encerra a conversa;
 *  - 3 falhas de ENVIO encerram (e só a partir da 3ª);
 *  - sem canal no Kommo (só nota no cartão): encerra uma vez só;
 *  - nota no cartão numa unidade COM canal (o bypass manda em pedaços; parte pode ter chegado): encerra SEM repetir;
 *  - a mensagem foi entregue e o banco falhou: encerra (não reenvia a cada 5 min);
 *  - a unidade é relida antes de cada conversa, e o cliente do Kommo nasce da unidade relida.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { esquecerFalhasDeEnvio, MAX_FALHAS_POR_CONVERSA, reativarConversas, type ConversaDaReativacao, type DepsDaVarredura, type KommoDaReativacao } from './reactivation-worker.js';
import type { KommoLead } from '../services/kommo.service.js';

const CAMPO_PAUSA = 77;
const AGORA = new Date('2026-12-24T14:00:00Z');

const unidade = (o: Record<string, unknown> = {}) =>
  ({
    id: 'u1',
    slug: 'doutor-hernia-teste',
    reactivationEnabled: true,
    pausaDesde: null,
    pausaAte: null,
    kommoPausedFieldId: CAMPO_PAUSA,
    kommoBypassSalesbot: true,
    kommoSalesbotId: null,
    kommoReplyFieldId: 9,
    qualificationEnabled: false,
    qualificationHotTag: null,
    ...o,
  }) as unknown as Unit;

const conversa = (id = 'c1', o: Partial<ConversaDaReativacao> = {}): ConversaDaReativacao => ({
  id,
  leadId: '555',
  handoffAt: new Date(AGORA.getTime() - 40 * 60_000),
  lastMessageAt: new Date(AGORA.getTime() - 60 * 60_000),
  reactivations: 0,
  followUpStep: 0,
  followUpStoppedReason: null,
  ...o,
});

/** o cartão do handoff: «Pausar IA» marcada */
const cartaoPausado = (): KommoLead => ({ id: 555, name: 'Maria', status_id: 1, pipeline_id: 1, custom_fields_values: [{ field_id: CAMPO_PAUSA, values: [{ value: true }] }], _embedded: { tags: [] } }) as unknown as KommoLead;

interface Registro {
  encerradas: string[];
  flags: boolean[];
  envios: number;
  escritas: number;
  gravadas: string[];
  handoffLimpo: string[];
}

function montar(over: { getLead?: () => Promise<KommoLead>; sendChatReply?: () => Promise<{ via: string }>; deps?: Partial<DepsDaVarredura>; unit?: Unit } = {}) {
  const r: Registro = { encerradas: [], flags: [], envios: 0, escritas: 0, gravadas: [], handoffLimpo: [] };
  const kommo = {
    getLead: over.getLead ?? (async () => cartaoPausado()),
    setLeadFieldFlag: async (_lead: number, _campo: number, valor: boolean) => {
      r.flags.push(valor);
    },
    sendChatReply: async () => {
      r.envios++;
      return (over.sendChatReply ? await over.sendChatReply() : { via: 'chat_message' }) as never;
    },
  } as unknown as KommoDaReativacao;
  const unit = over.unit ?? unidade();
  const deps: DepsDaVarredura = {
    relerUnidade: async () => unit,
    noHorario: () => true,
    kommoDe: () => kommo,
    redeSocialCalada: async () => false,
    temConsulta: async () => false,
    jaAgendadoOuPaciente: async () => false,
    pausadoPorJanela: async () => false,
    falaDaEquipeDesde: async () => null,
    textosDoPaciente: async () => ['Quero marcar a consulta'],
    escrever: async () => {
      r.escritas++;
      return 'Oi Maria, aqui é a Sofia 😊 vi que você queria marcar sua consulta. Posso te ajudar com os horários?';
    },
    portao: async () => ({ decisao: { tipo: 'mandar', motivo: 'ok' }, aplicar: { tipo: 'mandar', motivo: 'ok' } }),
    veredito: async () => ({ tipo: 'mandar' }),
    encerrar: async (id) => {
      r.encerradas.push(id);
    },
    pararPorSaida: async () => undefined,
    gravarEnvio: async (_c, texto, incerto) => {
      r.gravadas.push(incerto ? `INCERTO:${texto}` : texto);
      r.handoffLimpo.push(_c.id); // o `gravarEnvio` de verdade também zera o handoff
    },
    agora: () => AGORA,
    ...over.deps,
  };
  return { r, deps, unit };
}

beforeEach(() => esquecerFalhasDeEnvio());

test('queda curta do Kommo: 3 falhas de LEITURA do cartão em 3 varreduras NÃO encerram a conversa, e a IA nem é chamada', async () => {
  const { r, deps, unit } = montar({
    getLead: async () => {
      throw new Error('Kommo 502');
    },
  });
  for (let varredura = 0; varredura < MAX_FALHAS_POR_CONVERSA + 2; varredura++) await reativarConversas(unit, [conversa()], deps);
  assert.deepEqual(r.encerradas, [], 'continua candidata');
  assert.equal(r.escritas, 0, 'nenhuma chamada à IA gasta');
  assert.equal(r.envios, 0);
  assert.deepEqual(r.flags, [], 'a pausa não foi tocada');
});

test('passada a queda, a mesma conversa é reaberta normalmente', async () => {
  let falhas = 2;
  const { r, deps, unit } = montar({
    getLead: async () => {
      if (falhas-- > 0) throw new Error('Kommo 502');
      return cartaoPausado();
    },
  });
  for (let i = 0; i < 3; i++) await reativarConversas(unit, [conversa()], deps);
  assert.equal(r.envios, 1);
  assert.deepEqual(r.gravadas.length, 1);
  assert.deepEqual(r.flags, [false], 'despausou uma vez, no fim');
  assert.deepEqual(r.encerradas, []);
});

test('3 falhas de ENVIO (a IA escreveu, a pausa saiu, o envio lançou) encerram — e só na 3ª; cada uma devolve a pausa', async () => {
  const { r, deps, unit } = montar({
    sendChatReply: async () => {
      throw new Error('Kommo 500');
    },
  });
  await reativarConversas(unit, [conversa()], deps);
  await reativarConversas(unit, [conversa()], deps);
  assert.deepEqual(r.encerradas, [], 'com 2 falhas ainda tenta');
  await reativarConversas(unit, [conversa()], deps);
  assert.deepEqual(r.encerradas, ['c1']);
  assert.equal(r.envios, 3);
  assert.deepEqual(r.flags, [false, true, false, true, false, true], 'despausa e repausa a cada tentativa: o cartão termina como estava');
  assert.deepEqual(r.gravadas, [], 'nada foi registrado como enviado');
});

test('sem canal no Kommo (só nota no cartão): encerra UMA vez só, devolve a pausa, não grava envio', async () => {
  const { r, deps, unit } = montar({ unit: unidade({ kommoBypassSalesbot: false, kommoSalesbotId: null, kommoReplyFieldId: null }), sendChatReply: async () => ({ via: 'lead_note' }) });
  await reativarConversas(unit, [conversa()], deps);
  assert.deepEqual(r.encerradas, ['c1']);
  assert.equal(r.envios, 1);
  assert.deepEqual(r.flags, [false, true]);
  assert.deepEqual(r.gravadas, []);
});

test('nota no cartão numa unidade com BYPASS (texto em pedaços): encerra SEM repetir, devolve a pausa e guarda o texto marcado como incerto', async () => {
  const { r, deps, unit } = montar({ sendChatReply: async () => ({ via: 'lead_note' }) });
  await reativarConversas(unit, [conversa()], deps);
  assert.deepEqual(r.handoffLimpo, ['c1'], 'o handoff acaba (gravarEnvio incerto)');
  assert.equal(r.gravadas.length, 1);
  assert.match(r.gravadas[0], /^INCERTO:/);
  assert.deepEqual(r.encerradas, []);
  assert.equal(r.envios, 1, 'um envio só: nenhum texto novo da IA');
  assert.equal(r.escritas, 1);
  assert.deepEqual(r.flags, [false, true]);
});

test('nota no cartão numa unidade só com SALESBOT (o disparo que falha não entrega nada): é falha de envio comum — tenta de novo e só encerra na 3ª', async () => {
  const { r, deps, unit } = montar({ unit: unidade({ kommoBypassSalesbot: false, kommoSalesbotId: 5 }), sendChatReply: async () => ({ via: 'lead_note' }) });
  await reativarConversas(unit, [conversa()], deps);
  await reativarConversas(unit, [conversa()], deps);
  assert.deepEqual(r.encerradas, []);
  await reativarConversas(unit, [conversa()], deps);
  assert.deepEqual(r.encerradas, ['c1']);
  assert.equal(r.envios, 3);
  assert.deepEqual(r.gravadas, []);
});

test('entregue e o banco falhou ao gravar: encerra a conversa (senão reenviaria a cada 5 min) e a volta segue', async () => {
  const { r, deps, unit } = montar({
    deps: {
      gravarEnvio: async () => {
        throw new Error('banco caiu');
      },
    },
  });
  await reativarConversas(unit, [conversa('c1'), conversa('c2')], deps);
  assert.deepEqual(r.encerradas, ['c1', 'c2'], 'encerra as duas e não trava na primeira');
  assert.equal(r.envios, 2);
});

test('envio normal: despausa só no fim, envia, grava; não encerra por erro', async () => {
  const { r, deps, unit } = montar();
  await reativarConversas(unit, [conversa()], deps);
  assert.equal(r.envios, 1);
  assert.deepEqual(r.flags, [false]);
  assert.equal(r.gravadas.length, 1);
  assert.deepEqual(r.handoffLimpo, ['c1']);
  assert.deepEqual(r.encerradas, []);
});

test('a unidade é relida antes de CADA conversa: desligada no meio da varredura, a seguinte não é atendida', async () => {
  const ligada = unidade();
  const desligada = unidade({ reactivationEnabled: false });
  let leituras = 0;
  const { r, deps } = montar({ deps: { relerUnidade: async () => (leituras++ === 0 ? ligada : desligada) } });
  await reativarConversas(ligada, [conversa('c1'), conversa('c2')], deps);
  assert.equal(r.envios, 1, 'só a primeira');
  assert.equal(leituras, 2);
});

test('o cliente do Kommo nasce da unidade RELIDA (credenciais e campo de pausa de agora)', async () => {
  const velha = unidade({ kommoPausedFieldId: 11 });
  const nova = unidade({ kommoPausedFieldId: CAMPO_PAUSA });
  const vistas: Unit[] = [];
  const { deps } = montar({ deps: { relerUnidade: async () => nova, kommoDe: (u) => (vistas.push(u), { getLead: async () => cartaoPausado(), setLeadFieldFlag: async () => undefined, sendChatReply: async () => ({ via: 'chat_message' }) } as unknown as KommoDaReativacao) } });
  await reativarConversas(velha, [conversa()], deps);
  assert.equal(vistas.length, 1);
  assert.equal(vistas[0], nova);
});

test('não deu para reler a unidade (banco): a conversa fica para a próxima varredura, sem encerrar', async () => {
  const { r, deps, unit } = montar({
    deps: {
      relerUnidade: async () => {
        throw new Error('banco');
      },
    },
  });
  await reativarConversas(unit, [conversa()], deps);
  assert.deepEqual(r.encerradas, []);
  assert.equal(r.envios, 0);
});

test('unidade fora do horário no meio da varredura: para sem encerrar nada', async () => {
  const { r, deps, unit } = montar({ deps: { noHorario: () => false } });
  await reativarConversas(unit, [conversa('c1'), conversa('c2')], deps);
  assert.deepEqual(r.encerradas, []);
  assert.equal(r.envios, 0);
});
