/**
 * Eco AUTOMÁTICO do celular (boas-vindas/ausência do aplicativo) não pausa a Sofia — chatwoot-eco-automatico.ts.
 * Números de caixa, conversa, mensagem e telefone abaixo são inventados.
 */
import { test, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';

const IA = await import('./chatwoot-ia.js');
const U = await import('./chatwoot-unidades.js');
const P = await import('./chatwoot-pausa.js');
const E = await import('./chatwoot-eco-automatico.js');

const BOAS_VINDAS = 'Olá! 😊 Seja bem-vindo(a) à Clínica Exemplo. Por gentileza, poderia me informar seu nome?';
const T0 = 1_800_000_000; // segundos

afterEach(() => {
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]);
  IA.esquecerEstadosDaIa();
  P._esquecerConectores();
  E._esquecerEcos();
  delete process.env.CHATWOOT_ECO_AUTOMATICO;
});

/** a página de mensagens: o paciente em `T0`, o eco `atraso` segundos depois */
const paginaCom = (atraso: number, idEco = 900) => [
  { id: 800, message_type: 0, private: false, created_at: T0, content: 'oi' },
  { id: idEco, message_type: 1, private: false, created_at: T0 + atraso, content: BOAS_VINDAS },
];

// ── as peças ────────────────────────────────────────────────────────────────────────────────────────────────

test('atraso: conta da última fala do paciente ANTES do eco; sem eco na página ou sem fala do paciente = não sabe (null)', () => {
  assert.equal(E.atrasoDoEcoEmSegundos(paginaCom(4), 900), 4);
  assert.equal(E.atrasoDoEcoEmSegundos([{ id: 700, message_type: 0, created_at: T0 - 60 }, ...paginaCom(4)], 900), 4, 'vale a mais recente');
  assert.equal(E.atrasoDoEcoEmSegundos([...paginaCom(4), { id: 901, message_type: 0, created_at: T0 + 30 }], 900), 4, 'fala do paciente DEPOIS do eco não conta');
  assert.equal(E.atrasoDoEcoEmSegundos(paginaCom(4), 999), null, 'eco fora da página');
  assert.equal(E.atrasoDoEcoEmSegundos([paginaCom(4)[1]], 900), null, 'nenhuma fala do paciente');
  assert.equal(E.atrasoDoEcoEmSegundos([{ id: 800, message_type: 0, created_at: new Date(T0 * 1000).toISOString() }, { id: 900, message_type: 1, created_at: new Date((T0 + 3) * 1000).toISOString() }], 900), 3, 'data em texto');
  assert.equal(E.atrasoDoEcoEmSegundos([], 900), null);
});

/** o eco `conversa` com o texto, na caixa 2; devolve se foi tido como automático */
const eco = (conversa: number, atraso: number, o: { texto?: string; ler?: () => Promise<readonly unknown[]>; agora?: number } = {}) =>
  E.ecoEhAutomatico({ caixa: 2, conversa, mensagem: 900, texto: o.texto ?? BOAS_VINDAS }, o.ler ?? (async () => paginaCom(atraso)), o.agora);

test('eco repetido e rápido NÃO pausa — mas só depois de o texto ter saído em 2 OUTRAS conversas (o 1º e o 2º pausam, como hoje)', async () => {
  assert.equal(await eco(11, 3), false, '1º eco do texto: pausa');
  assert.equal(await eco(12, 3), false, '2º eco do texto: pausa');
  assert.equal(await eco(13, 3), true, '3º: o texto já saiu em 2 outras conversas e chegou em 3 s');
  assert.equal(await eco(14, 9), true, 'até 10 s');
});

test('eco rápido NÃO repetido pausa (gente ou automação com texto variável)', async () => {
  for (const c of [11, 12, 13]) assert.equal(await eco(c, 3, { texto: `Presença confirmada, Paciente ${c}! Esperamos você na clínica amanhã.` }), false);
});

test('eco repetido mas LENTO pausa (resposta pronta da equipe); e conta para o texto aprender', async () => {
  assert.equal(await eco(11, 120), false);
  assert.equal(await eco(12, 300), false);
  assert.equal(await eco(13, 40), false, '40 s: lento');
  assert.equal(await eco(14, 10.5), false, 'passou de 10 s');
  assert.equal(await eco(15, 4), true, 'o rápido, depois de aprendido pelos lentos');
});

test('falha de leitura / mensagens ilegíveis / sem id da mensagem → pausa (o lado seguro é o de hoje)', async () => {
  for (const c of [11, 12]) await eco(c, 3);
  assert.equal(await eco(13, 3, { ler: async () => { throw new Error('Chatwoot fora'); } }), false);
  assert.equal(await eco(14, 3, { ler: async () => [] }), false, 'página sem o eco');
  assert.equal(await E.ecoEhAutomatico({ caixa: 2, conversa: 15, mensagem: null, texto: BOAS_VINDAS }, async () => paginaCom(3)), false, 'sem o id da mensagem');
});

test('texto curto (< 40 caracteres) nunca é automático; a MESMA conversa repetida não conta como «outras»; outra caixa não conta', async () => {
  for (const c of [11, 12, 13, 14]) assert.equal(await eco(c, 2, { texto: 'Ok, já te respondo!' }), false, 'curto');
  assert.equal(await eco(21, 2), false);
  assert.equal(await eco(21, 2), false, 'o mesmo aviso de novo: a conversa 21 é a mesma');
  assert.equal(await eco(21, 2), false);
  assert.equal(await E.ecoEhAutomatico({ caixa: 9, conversa: 31, mensagem: 900, texto: BOAS_VINDAS }, async () => paginaCom(2)), false, 'outra caixa: memória separada');
  // maiúsculas e espaços não separam o texto
  await eco(22, 2, { texto: BOAS_VINDAS.toUpperCase() });
  assert.equal(await eco(23, 2, { texto: `  ${BOAS_VINDAS.replace(/ /g, '  ')} ` }), true, 'normalizado: 21 e 22 + esta = 2 outras');
});

test('a janela é de 14 dias; o mapa é limitado', async () => {
  const dia = 24 * 3600_000;
  const t = Date.now();
  await eco(11, 2, { agora: t - 15 * dia });
  await eco(12, 2, { agora: t - 15 * dia });
  assert.equal(await eco(13, 2, { agora: t }), false, 'os 2 de 15 dias atrás já não contam');
  await eco(14, 2, { agora: t });
  assert.equal(await eco(15, 2, { agora: t }), true, '13 e 14 dentro da janela');
  for (let i = 0; i < 500; i++) E.registrarEco(7, i, `${'x'.repeat(40)} ${i}`);
  assert.equal(E.conversasComOEco(7, 9999, `${'x'.repeat(40)} 0`), 0, 'o texto mais antigo saiu do mapa limitado');
  assert.equal(E.conversasComOEco(7, 9999, `${'x'.repeat(40)} 499`), 1);
});

test('a nota privada sai uma vez só por conversa', () => {
  assert.equal(E.devoEscreverANota(5), true);
  assert.equal(E.devoEscreverANota(5), false);
  assert.equal(E.devoEscreverANota(6), true);
});

test('eventoDePausa: o eco do celular leva caixa, mensagem e texto; mensagem de pessoa não leva `eco`', () => {
  const caixas = { 3: 'doutor-hernia-parauapebas' };
  const base = { event: 'message_created', message_type: 'outgoing', private: false, id: 900, content: BOAS_VINDAS, conversation: { id: 50, inbox_id: 3 }, content_attributes: {} };
  const e = P.eventoDePausa({ ...base, sender: null, content_attributes: { external_echo: true } }, caixas);
  assert.deepEqual(e?.eco, { caixa: 3, mensagem: 900, texto: BOAS_VINDAS });
  assert.equal(P.eventoDePausa({ ...base, sender: { id: 6, type: 'user', name: 'Lorena' } }, caixas)?.eco, undefined);
});

// ── o aviso de verdade, pelo handler do Chatwoot ────────────────────────────────────────────────────────────────

const ENV = { CHATWOOT_API_TOKEN: 'tk-do-ambiente', CHATWOOT_CONTA_ID: '1', CHATWOOT_URL: 'https://crm.exemplo.test' } as NodeJS.ProcessEnv;

/** Um Chatwoot de mentira: as conversas 5, 6 e 7 (caixa 2); a lista de mensagens depende do `atraso`; anota as escritas. */
function chatwootFalso(escritas: string[], atraso: number | 'falha') {
  return (async (url: string, o: { method?: string; body?: string } = {}) => {
    const u = new URL(url);
    const metodo = o.method ?? 'GET';
    const corpo = (j: unknown) => ({ ok: true, status: 200, json: async () => j, text: async () => JSON.stringify(j) }) as Response;
    const falha = { ok: false, status: 500, json: async () => ({}), text: async () => '' } as Response;
    if (/\/api\/v1\/profile$/.test(u.pathname)) return falha;
    if (metodo === 'GET' && /\/conversations\/\d+\/messages$/.test(u.pathname)) return atraso === 'falha' ? falha : corpo({ payload: paginaCom(atraso) });
    const m = u.pathname.match(/\/conversations\/(\d+)$/);
    if (metodo === 'GET' && m) return corpo({ id: Number(m[1]), inbox_id: 2, status: 'open', labels: [], meta: { sender: { name: 'Maria', phone_number: '+5594999990000' } }, custom_attributes: {} });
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

async function dispararAviso(corpo: Record<string, unknown>, atraso: number | 'falha') {
  const salvo = { ...process.env };
  Object.assign(process.env, ENV);
  const escritas: string[] = [];
  const f = mock.method(globalThis, 'fetch', chatwootFalso(escritas, atraso) as never);
  try {
    const res = { json: () => undefined, status: () => ({ json: () => undefined }) } as never;
    IA.eventoChatwootHandler({ query: { k: IA.chaveDoEvento(ENV.CHATWOOT_API_TOKEN!) }, body: { account: { id: 1 }, ...corpo } } as never, res);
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

const ECO = (conversa: number) => ({ event: 'message_created', message_type: 'outgoing', private: false, id: 900, content: BOAS_VINDAS, conversation: { id: conversa, inbox_id: 2 }, sender: null, content_attributes: { external_echo: true } });

test('handler: o 1º e o 2º eco do texto pausam (como hoje); o 3º, rápido, NÃO pausa, não atribui e deixa só a nota privada; um 4º aviso da mesma conversa não repete a nota', async () => {
  for (const c of [5, 6]) {
    const e = await dispararAviso(ECO(c), 3);
    assert.ok(e.includes(`etiquetas ${P.ETIQUETA_PAUSA}`), `eco ${c} pausa: ${e.join(' | ')}`);
  }
  const terceiro = await dispararAviso(ECO(7), 3);
  assert.deepEqual(terceiro, [`nota ${E.NOTA_ECO_AUTOMATICO}`], 'sem etiqueta, sem atributo, sem atribuição: só a nota');
  const repetido = await dispararAviso(ECO(7), 3);
  assert.deepEqual(repetido, [], 'a nota só uma vez por conversa');
});

test('handler: eco repetido mas LENTO pausa; leitura do Chatwoot falhando pausa; pessoa pelo Chatwoot pausa sempre', async () => {
  for (const c of [5, 6]) await dispararAviso(ECO(c), 3);
  const lento = await dispararAviso(ECO(7), 60);
  assert.ok(lento.includes(`etiquetas ${P.ETIQUETA_PAUSA}`), lento.join(' | '));
  IA.esquecerEstadosDaIa();
  const falhou = await dispararAviso(ECO(7), 'falha');
  assert.ok(falhou.includes(`etiquetas ${P.ETIQUETA_PAUSA}`), falhou.join(' | '));
  const pessoa = await dispararAviso({ ...ECO(7), sender: { id: 31, type: 'user', name: 'Atendente Inventada' }, content_attributes: {} }, 3);
  assert.ok(pessoa.includes(`etiquetas ${P.ETIQUETA_PAUSA}`) && pessoa.includes('atribuiu 31'), pessoa.join(' | '));
});

test('handler: chave de emergência CHATWOOT_ECO_AUTOMATICO=0 volta ao comportamento de antes (todo eco pausa)', async () => {
  for (const c of [5, 6]) await dispararAviso(ECO(c), 3);
  process.env.CHATWOOT_ECO_AUTOMATICO = '0';
  const e = await dispararAviso(ECO(7), 3);
  assert.ok(e.includes(`etiquetas ${P.ETIQUETA_PAUSA}`), e.join(' | '));
});

test('a Sofia lê a conversa 60 s depois: o eco marcado como automático NÃO conta como «a equipe já respondeu» (senão ela calava por «equipe-respondeu» mesmo sem a etiqueta)', async () => {
  const pagina = [
    { id: 800, conversation_id: 7, message_type: 0, private: false, created_at: T0, content: 'Oi, quero marcar' },
    { id: 900, conversation_id: 7, message_type: 1, private: false, created_at: T0 + 3, content: BOAS_VINDAS, content_attributes: { external_echo: true } },
  ];
  assert.equal(IA.falasDaConversa(pagina), null, 'antes de marcar: a última fala é da clínica → a Sofia calaria');
  for (const c of [5, 6]) await dispararAviso(ECO(c), 3);
  await dispararAviso(ECO(7), 3); // o 3º, rápido: automático
  assert.deepEqual(IA.falasDaConversa(pagina)?.map((f) => f.role), ['user'], 'depois: só a fala do paciente');
  // a resposta de uma PESSOA (outra mensagem, não marcada) continua contando
  const comEquipe = [...pagina, { id: 901, conversation_id: 7, message_type: 1, private: false, created_at: T0 + 20, content: 'Oi, aqui é a Ana, posso ajudar?' }];
  assert.equal(IA.falasDaConversa(comEquipe), null);
  // mensagem sem conversation_id na lista: não é tida como automática (como antes)
  assert.equal(IA.falasDaConversa(pagina.map(({ conversation_id: _c, ...m }) => m)), null);
  assert.equal(E.ehEcoAutomatico({ id: 900, conversation_id: 8 }), false, 'outra conversa com o mesmo id de mensagem');
});
