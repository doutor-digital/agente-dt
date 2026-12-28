/**
 * Caixa «Sofia só equipe» × pausa da IA (chatwoot-pausa.ts): quando a equipe responde, a pausa SEGUE como em qualquer caixa (etiqueta `ia-pausada`, quem/quando, responsável) porque a régua, o rodízio,
 * o convite ao WhatsApp e a demora leem isso; o que some é só a NOTA privada «IA pausada» / «IA reativada», que diria à equipe que a Sofia parou (ou voltou) numa caixa onde ela nunca responde.
 * Números de caixa, de conversa, de usuário e de telefone abaixo são inventados.
 */
import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';

const IA = await import('./chatwoot-ia.js');
const U = await import('./chatwoot-unidades.js');
const P = await import('./chatwoot-pausa.js');
import type { PortaDaPausa } from './chatwoot-pausa.js';

const ENV = { CHATWOOT_API_TOKEN: 'tk-do-ambiente', CHATWOOT_CONTA_ID: '1', CHATWOOT_URL: 'https://crm.exemplo.test' } as NodeJS.ProcessEnv;
const marcar = (soEquipe: boolean) => U.aplicarConfigs([{ ...U.SEMENTE_PARAUAPEBAS, caixas: U.SEMENTE_PARAUAPEBAS.caixas.map((c) => (c.id === 2 && soEquipe ? { ...c, soEquipe: true } : c)) }]);

afterEach(() => {
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]);
  IA.esquecerEstadosDaIa();
  P._esquecerConectores();
  delete process.env.EQUIPE_ENTROU_FICA_SLUGS;
});

/** O comportamento de ANTES da regra «a equipe entrou» (resolver a conversa devolve à Sofia): nenhuma clínica está na lista da regra «fica». */
const comoEraAntes = () => void (process.env.EQUIPE_ENTROU_FICA_SLUGS = 'nenhuma-clinica');

// ── as peças: pausar / reativar / quem lê o aviso ───────────────────────────────────────────────────────────────

function porta(c: { etiquetas: string[]; atendente: number | null; attrs: Record<string, unknown> }) {
  const feitos: string[] = [];
  const atual = { ...c, etiquetas: [...c.etiquetas], attrs: { ...c.attrs } };
  const p: PortaDaPausa = {
    conversa: async () => ({ ...atual, etiquetas: [...atual.etiquetas], attrs: { ...atual.attrs } }),
    etiquetas: async (_id, l) => ((atual.etiquetas = l), void feitos.push('etiquetas')),
    atribuir: async (_id, u) => ((atual.atendente = u), void feitos.push('atribuir')),
    atributos: async (_id, a) => ((atual.attrs = a), void feitos.push('atributos')),
    nota: async (_id, t) => void feitos.push(`nota ${t.slice(0, 12)}`),
    agora: () => new Date('2026-12-10T18:00:00Z'),
  };
  return { p, feitos, atual };
}

test('pausar sem nota: a etiqueta, quem/quando e o responsável ficam como sempre; só a nota «IA pausada» não é escrita', async () => {
  const { p, feitos, atual } = porta({ etiquetas: ['quente'], atendente: 4, attrs: { etapa: 'Novo lead' } });
  assert.equal(await P.pausar(50, { tipo: 'pessoa', id: 6, nome: 'Atendente Inventada' }, p, { semNota: true }), 'pausou');
  assert.deepEqual(atual.etiquetas, ['quente', P.ETIQUETA_PAUSA]);
  assert.equal(atual.attrs.ia_pausada_por, 'Atendente Inventada');
  assert.equal(atual.atendente, 6, 'o responsável continua sendo quem respondeu (a demora avisa por ele)');
  assert.deepEqual(feitos, ['etiquetas', 'atributos', 'atribuir'], 'nenhuma nota');
  // sem a opção, a nota continua saindo (as outras caixas ficam como estavam)
  const outra = porta({ etiquetas: [], atendente: null, attrs: {} });
  await P.pausar(50, { tipo: 'pessoa', id: 6, nome: 'Atendente Inventada' }, outra.p);
  assert.ok(outra.feitos.some((f) => f.startsWith('nota ⏸ IA pausada')));
});

test('reativar sem nota: tira a etiqueta e quem/quando, mas não escreve «IA reativada» (a Sofia nem tinha parado ali)', async () => {
  const { p, feitos, atual } = porta({ etiquetas: ['quente', P.ETIQUETA_PAUSA], atendente: 6, attrs: { etapa: 'Agendado', ia_pausada_por: 'Atendente Inventada', ia_pausada_em: 'x' } });
  assert.equal(await P.reativar(50, null, p, { semNota: true }), 'reativou');
  assert.deepEqual(atual.etiquetas, ['quente']);
  assert.deepEqual(atual.attrs, { etapa: 'Agendado' });
  assert.deepEqual(feitos, ['etiquetas', 'atributos'], 'nenhuma nota');
  const outra = porta({ etiquetas: [P.ETIQUETA_PAUSA], atendente: 6, attrs: {} });
  await P.reativar(50, null, outra.p);
  assert.ok(outra.feitos.some((f) => f.startsWith('nota ▶ IA reativ')));
});

test('opcoesDaPausaDoAviso: só a caixa marcada pede «sem nota»; lê a caixa dos dois formatos de aviso (mensagem e conversa)', () => {
  marcar(true);
  assert.deepEqual(P.opcoesDaPausaDoAviso({ conversation: { id: 5, inbox_id: 2 } }), { semNota: true }, 'aviso de mensagem');
  assert.deepEqual(P.opcoesDaPausaDoAviso({ id: 5, inbox_id: 2 }), { semNota: true }, 'aviso de conversa');
  assert.deepEqual(P.opcoesDaPausaDoAviso({ conversation: { id: 5, inbox_id: 3 } }), {}, 'a caixa vizinha não herda');
  assert.deepEqual(P.opcoesDaPausaDoAviso({ conversation: { id: 5 } }), {}, 'sem caixa no aviso');
  assert.deepEqual(P.opcoesDaPausaDoAviso(null), {});
  marcar(false);
  assert.deepEqual(P.opcoesDaPausaDoAviso({ conversation: { id: 5, inbox_id: 2 } }), {}, 'sem a marca nada muda');
});

// ── o aviso de verdade, pelo handler do Chatwoot ────────────────────────────────────────────────────────────────

/** Um Chatwoot de mentira: a conversa 5 (caixa 2) com o que cada teste pedir; anota as escritas. */
function chatwootFalso(estado: { labels: string[]; status: string }, escritas: string[], conector?: number) {
  return (async (url: string, o: { method?: string; body?: string } = {}) => {
    const u = new URL(url);
    const metodo = o.method ?? 'GET';
    const corpo = (j: unknown) => ({ ok: true, status: 200, json: async () => j, text: async () => JSON.stringify(j) }) as Response;
    // o usuário dono do token da conta = o conector (`/api/v1/profile`)
    if (/\/api\/v1\/profile$/.test(u.pathname)) return conector ? corpo({ id: conector }) : ({ ok: false, status: 500, json: async () => ({}), text: async () => '' } as Response);
    if (metodo === 'GET' && /\/conversations\/5$/.test(u.pathname)) return corpo({ id: 5, inbox_id: 2, status: estado.status, labels: estado.labels, meta: { sender: { name: 'Maria', phone_number: '+5594999990000' }, assignee: { id: 4 } }, custom_attributes: {} });
    if (metodo === 'GET') return corpo({ payload: [] });
    const b = o.body ? JSON.parse(o.body) : {};
    if (/\/labels$/.test(u.pathname)) escritas.push(`etiquetas ${(b.labels ?? []).join(',')}`);
    else if (/\/assignments$/.test(u.pathname)) escritas.push(`atribuiu ${b.assignee_id}`);
    else if (/\/custom_attributes$/.test(u.pathname)) escritas.push('atributos');
    else if (/\/messages$/.test(u.pathname) && b.private) escritas.push(`nota ${String(b.content).slice(0, 300)}`);
    else escritas.push(`${metodo} ${u.pathname}`);
    return corpo({ id: 1 });
  }) as unknown as typeof fetch;
}

async function dispararAviso(corpo: Record<string, unknown>, estado: { labels: string[]; status: string }, o: { conta?: number; conector?: number } = {}) {
  const salvo = { ...process.env };
  Object.assign(process.env, ENV, o.conta ? { CHATWOOT_CONTA_ID: String(o.conta) } : {});
  const escritas: string[] = [];
  const f = mock.method(globalThis, 'fetch', chatwootFalso(estado, escritas, o.conector) as never);
  try {
    const res = { json: () => undefined, status: () => ({ json: () => undefined }) } as never;
    IA.eventoChatwootHandler({ query: { k: IA.chaveDoEvento(ENV.CHATWOOT_API_TOKEN!) }, body: { account: { id: o.conta ?? 1 }, ...corpo } } as never, res);
    // espera o trabalho em segundo plano acabar (nenhuma escrita nova por alguns ciclos)
    let ultima = -1;
    for (let i = 0; i < 200 && ultima !== escritas.length; i++) {
      ultima = escritas.length;
      await new Promise((r) => setTimeout(r, 15));
    }
  } finally {
    f.mock.restore();
    for (const k of Object.keys(ENV)) if (k in salvo) process.env[k] = salvo[k]; else delete process.env[k];
  }
  return escritas;
}

const RESPOSTA_DA_EQUIPE = { event: 'message_created', message_type: 'outgoing', private: false, content: 'Oi Maria, posso ajudar?', conversation: { id: 5, inbox_id: 2 }, sender: { id: 31, type: 'user', name: 'Atendente Inventada' }, content_attributes: {} };
const RESOLVEU = { event: 'conversation_updated', status: 'resolved', id: 5, inbox_id: 2, labels: [P.ETIQUETA_PAUSA], changed_attributes: [{ status: { previous_value: 'open', current_value: 'resolved' } }] };

test('handler: a equipe responde na caixa MARCADA → pausa e responsável como sempre, SEM a nota «IA pausada»; na caixa sem a marca a nota sai', async () => {
  marcar(true);
  const marcada = await dispararAviso(RESPOSTA_DA_EQUIPE, { labels: [], status: 'open' });
  assert.ok(marcada.includes(`etiquetas ${P.ETIQUETA_PAUSA}`), `a etiqueta de pausa fica (a régua e o rodízio leem): ${marcada.join(' | ')}`);
  assert.ok(marcada.includes('atribuiu 31'), 'o responsável é quem respondeu');
  assert.ok(marcada.includes('atributos'));
  assert.deepEqual(marcada.filter((e) => e.startsWith('nota')), [], 'nenhuma nota «IA pausada» para a equipe ler');

  IA.esquecerEstadosDaIa();
  marcar(false);
  const normal = await dispararAviso(RESPOSTA_DA_EQUIPE, { labels: [], status: 'open' });
  assert.ok(normal.some((e) => e.startsWith('nota ⏸ IA pausada')), `sem a marca a nota continua saindo: ${normal.join(' | ')}`);
});

test('handler: a conversa é resolvida na caixa MARCADA → a pausa cai, SEM a nota «IA reativada» (dizia que a Sofia voltou); na caixa sem a marca a nota sai', async () => {
  comoEraAntes();
  marcar(true);
  const marcada = await dispararAviso(RESOLVEU, { labels: [P.ETIQUETA_PAUSA], status: 'resolved' });
  assert.ok(marcada.includes('etiquetas '), `a etiqueta de pausa saiu: ${marcada.join(' | ')}`);
  assert.deepEqual(marcada.filter((e) => e.startsWith('nota')), [], 'nenhuma nota «IA reativada»');

  IA.esquecerEstadosDaIa();
  marcar(false);
  const normal = await dispararAviso(RESOLVEU, { labels: [P.ETIQUETA_PAUSA], status: 'resolved' });
  assert.ok(normal.some((e) => e.startsWith('nota ▶ IA reativ')), `sem a marca a nota continua saindo: ${normal.join(' | ')}`);
});

test('handler, regra «a equipe entrou: a Sofia fica desligada» (o padrão): a conversa RESOLVIDA e pausada NÃO volta à Sofia (a etiqueta fica, nenhuma nota «IA reativada»); «como era antes» devolve', async () => {
  const fica = await dispararAviso(RESOLVEU, { labels: [P.ETIQUETA_PAUSA], status: 'resolved' });
  const tiraramAPausa = (e: string) => e.startsWith('etiquetas ') && !e.split(' ')[1]!.split(',').includes(P.ETIQUETA_PAUSA);
  assert.equal(fica.some(tiraramAPausa), false, `a pausa fica: ${fica.join(' | ')}`);
  assert.equal(fica.some((e) => e.startsWith('nota ▶ IA reativ')), false, fica.join(' | '));
  IA.esquecerEstadosDaIa();
  comoEraAntes();
  const antes = await dispararAviso(RESOLVEU, { labels: [P.ETIQUETA_PAUSA], status: 'resolved' });
  assert.ok(antes.some(tiraramAPausa), `como era antes a etiqueta de pausa sai: ${antes.join(' | ')}`);
});

test('handler: a nota da pausa pela equipe, no padrão da rede, diz que resolver NÃO devolve; «como era antes» mantém o texto de sempre', async () => {
  const novo = await dispararAviso(RESPOSTA_DA_EQUIPE, { labels: [], status: 'open' });
  const notaNova = novo.find((e) => e.startsWith('nota ⏸ IA pausada'));
  assert.ok(notaNova, novo.join(' | '));
  assert.match(notaNova!, /Devolver para a Sofia.*anúncio novo.*resolver a conversa não devolve/);
  assert.ok(novo.includes(`etiquetas ${P.ETIQUETA_PAUSA}`));

  IA.esquecerEstadosDaIa();
  comoEraAntes();
  const antes = await dispararAviso(RESPOSTA_DA_EQUIPE, { labels: [], status: 'open' });
  const notaAntiga = antes.find((e) => e.startsWith('nota ⏸ IA pausada'));
  assert.ok(notaAntiga, antes.join(' | '));
  assert.match(notaAntiga!, /até alguém reativar ou a conversa ser resolvida/);
  assert.doesNotMatch(notaAntiga!, /anúncio novo/);
});

test('handler, conta própria (6): a mensagem pública que sai pelo usuário CONECTOR da conta (61) NÃO pausa; um humano da conta 6 pausa; o usuário 2 não pausa; o eco do celular continua «celular»', async () => {
  comoEraAntes();
  const pelo = (id: number, extra: Record<string, unknown> = {}) => ({ ...RESPOSTA_DA_EQUIPE, sender: { id, type: 'user', name: 'Conector · Doutor Hérnia Imperatriz' }, ...extra });
  const conta6 = { conta: 6, conector: 61 };
  // o caso do bug (conversa 19 da caixa 12 de Imperatriz, 24/12): a Sofia saiu como usuário 61 e a conversa se pausou sozinha
  assert.deepEqual(await dispararAviso(pelo(61), { labels: [], status: 'open' }, conta6), [], 'conector da conta: nenhuma escrita (nem etiqueta, nem nota, nem atribuição)');
  P._esquecerConectores();
  const humano = await dispararAviso(pelo(77), { labels: [], status: 'open' }, conta6);
  assert.ok(humano.includes(`etiquetas ${P.ETIQUETA_PAUSA}`), `humano da conta 6 pausa: ${humano.join(' | ')}`);
  assert.ok(humano.includes('atribuiu 77'));
  P._esquecerConectores();
  assert.deepEqual(await dispararAviso(pelo(2), { labels: [], status: 'open' }, conta6), [], 'o usuário 2 de sempre segue sem pausar');
  P._esquecerConectores();
  const celular = await dispararAviso({ ...RESPOSTA_DA_EQUIPE, sender: null, content_attributes: { external_echo: true } }, { labels: [], status: 'open' }, conta6);
  assert.ok(celular.includes(`etiquetas ${P.ETIQUETA_PAUSA}`), `eco do celular pausa: ${celular.join(' | ')}`);
  // o /profile fora do ar: segue como antes (pausa), sem travar
  P._esquecerConectores();
  const semProfile = await dispararAviso(pelo(61), { labels: [], status: 'open' }, { conta: 6 });
  assert.ok(semProfile.includes(`etiquetas ${P.ETIQUETA_PAUSA}`), 'sem saber o conector, o comportamento de antes');
});
