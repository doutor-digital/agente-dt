/**
 * Modo demonstração: a configuração só liga com a chave explícita e só em conta própria sem número oficial; a semente (pacientes inventados) NUNCA recebe nada
 * (evento ignorado, listagem de fundo sem ela); a Meta NUNCA recebe evento da unidade de demonstração (CAPI, botão do CRM, Pix de mentira) e a vitrine deixa a nota «📈 Enviado à Meta».
 * E o isolamento: nada disto muda uma linha de comportamento das outras contas.
 */
import { test, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

const U = await import('./chatwoot-unidades.js');
const M = await import('./modo-demonstracao.js');
const C = await import('../mcp-remoto/chatwoot.js');
const IA = await import('./chatwoot-ia.js');
const Capi = await import('./chatwoot-capi.js');
const CapiDemo = await import('./chatwoot-capi-demo.js');
const CapiWpp = await import('./capi-whatsapp.js');
const Pix = await import('./pix-demo.js');

const DEMO: import('./chatwoot-unidades.js').ConfigChatwootUnidade = {
  slug: 'demo-hortolandia',
  contaId: 2,
  subdominio: 'demo',
  prefixoModelos: 'demo_',
  usuarioCelularId: 12,
  gerenteId: 9,
  metaAgendamentosDia: 5,
  kapsoPhoneNumberId: null,
  wabaId: null,
  envSufixo: 'DEMO',
  dadosModelos: { nome: 'Doutor Hérnia Hortolândia (demonstração)', cidade: 'Hortolândia', endereco: 'Centro, Hortolândia/SP', mapa: 'https://maps.example/demo', demo: true },
  caixas: [{ id: 6, tipo: 'evolution', instanciaEvolution: 'demo-hortolandia' }],
};

beforeEach(() => U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS, DEMO]));
afterEach(() => U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]));

// ── a configuração ─────────────────────────────────────────────────────────────────────────────

test('demo: configuração válida só em conta própria, sem caixa oficial, sem número do Kapso nem WABA', () => {
  assert.deepEqual(U.problemasDaConfig(DEMO), []);
  assert.match(U.problemasDaConfig({ ...DEMO, contaId: null }).join(), /conta própria/);
  assert.match(U.problemasDaConfig({ ...DEMO, caixas: [{ id: 6, tipo: 'cloud' }] }).join(), /caixa cloud/);
  assert.match(U.problemasDaConfig({ ...DEMO, kapsoPhoneNumberId: '123456789', wabaId: '987654321' }).join(), /Kapso/);
  // as regras só existem para quem declarou `demo`: unidade de verdade segue livre
  assert.deepEqual(U.problemasDaConfig(U.SEMENTE_PARAUAPEBAS), []);
});

test('demo: o slug precisa ter cara de demonstração (uma clínica de verdade com Evolution e conta própria não vira demo por engano de gravação)', () => {
  assert.match(U.problemasDaConfig({ ...DEMO, slug: 'doutor-hernia-serra' }).join(), /slug começando com «demo-»/);
  assert.deepEqual(U.problemasDaConfig({ ...DEMO, slug: 'clinica-demo' }), []);
  assert.deepEqual(U.problemasDaConfig({ ...DEMO, slug: 'demo-hortolandia' }), []);
});

test('demo: unidade de demonstração inválida é DESCARTADA na mesclagem (nunca vale pela metade)', () => {
  const avisos: string[] = [];
  const lista = U.mesclarComSemente([{ ...DEMO, caixas: [{ id: 6, tipo: 'cloud' }] }], (m) => avisos.push(m));
  assert.equal(lista.some((c) => c.slug === 'demo-hortolandia'), false);
  assert.match(avisos.join(), /caixa cloud/);
});

test('demo: a linha do banco só liga com o booleano true; o resto da configuração segue idêntico', () => {
  const linha = (demo: unknown) => ({
    unitId: 'u1',
    contaId: 2,
    prefixoModelos: 'demo_',
    usuarioCelularId: null,
    gerenteId: null,
    metaAgendamentosDia: null,
    kapsoPhoneNumberId: null,
    wabaId: null,
    envSufixo: 'DEMO',
    dadosModelos: { nome: 'X', cidade: 'Y', endereco: 'Z', mapa: 'https://maps.example/x', demo },
    unit: { slug: 'demo-hortolandia' },
    caixas: [{ caixaId: 6, tipo: 'evolution', instanciaEvolution: 'demo-hortolandia' }],
  });
  assert.equal(U.configDaLinha(linha(true)).dadosModelos.demo, true);
  for (const nao of ['true', 1, 'sim', null, undefined, false]) assert.equal('demo' in U.configDaLinha(linha(nao)).dadosModelos, false, `valor ${String(nao)} não liga`);
});

test('demo: a instância do Evolution aponta para a caixa 6 (é só plugar o nome da instância)', () => {
  assert.equal(U.INSTANCIA_CAIXA['demo-hortolandia'], 6);
  assert.equal(U.unidadeDaCaixa(6), 'demo-hortolandia');
  assert.equal(U.contaDaUnidade('demo-hortolandia'), 2);
  assert.deepEqual(U.unidadesDemo(), ['demo-hortolandia']);
});

test('ISOLAMENTO: as outras unidades não são demonstração e os mapas delas não mudam com a demonstração carregada', () => {
  assert.equal(U.ehUnidadeDemo('doutor-hernia-parauapebas'), false);
  assert.deepEqual({ ...U.CAIXAS_CAPI }, { 3: { slug: 'doutor-hernia-parauapebas', waba: '2146287749563217' } }, 'o CAPI de Parauapebas é o de sempre e a demonstração não entra');
  assert.equal(U.contaDaUnidade('doutor-hernia-parauapebas'), null);
  assert.equal(U.unidadeDaCaixa(2), 'doutor-hernia-parauapebas');
  assert.equal(U.unidadeDaCaixa(6), 'demo-hortolandia');
});

// ── a marca da semente ─────────────────────────────────────────────────────────────────────────

const SEMENTE_LISTA = { id: 31, labels: ['demo-semente'], custom_attributes: { etapa: 'Agendado', demo_semente: true }, meta: { sender: { id: 90, name: 'Paciente Inventado', identifier: 'demo-semente-03', phone_number: null } } };
const REAL_LISTA = { id: 32, labels: [], custom_attributes: { etapa: 'Novo lead' }, meta: { sender: { id: 91, name: 'Suze', phone_number: '+5519999990000' } } };

test('semente: reconhecida pela etiqueta, pelo atributo ou pelo identificador, em qualquer formato (listagem e evento)', () => {
  assert.equal(M.ehDeSemente(SEMENTE_LISTA), true);
  assert.equal(M.ehDeSemente({ ...SEMENTE_LISTA, labels: [], custom_attributes: {} }), true, 'só o identificador do contato basta');
  assert.equal(M.ehDeSemente({ event: 'message_created', message_type: 'incoming', conversation: { id: 31, inbox_id: 6, labels: [], custom_attributes: { demo_semente: true } }, sender: { identifier: 'x' } }), true);
  assert.equal(M.ehDeSemente({ event: 'message_created', conversation: { id: 31, inbox_id: 6 }, sender: { identifier: 'demo-semente-07' } }), true);
  assert.equal(M.ehDeSemente({ event: 'conversation_updated', id: 31, labels: ['demo-semente'] }), true);
  assert.equal(M.ehDeSemente(REAL_LISTA), false);
  assert.equal(M.ehDeSemente({ event: 'message_created', conversation: { id: 5, inbox_id: 6 }, sender: { identifier: '5519999990000@s.whatsapp.net' } }), false);
  assert.equal(M.ehDeSemente(null), false);
  assert.equal(M.ehDeSemente('texto'), false);
});

test('semente: a listagem de fundo perde só a semente; sem semente devolve o MESMO objeto (outras contas não mudam)', () => {
  const comAmbas = { data: { payload: [SEMENTE_LISTA, REAL_LISTA], meta: { count: 2 } } };
  const limpa = M.semSementes(comAmbas);
  assert.deepEqual(limpa.data.payload.map((c) => c.id), [32]);
  assert.deepEqual(limpa.data.meta, { count: 2 });
  assert.deepEqual(M.semSementes({ payload: [SEMENTE_LISTA, REAL_LISTA] }).payload.map((c: { id: number }) => c.id), [32]);
  const so = { data: { payload: [REAL_LISTA] } };
  assert.equal(M.semSementes(so), so, 'identidade');
  assert.equal(M.semSementes(null), null);
  assert.deepEqual(M.semSementes({ ok: true }), { ok: true });
});

function ctxCom(respostas: Record<string, unknown>) {
  const chamadas: string[] = [];
  const fetch = (async (u: string) => {
    const caminho = String(u).split('/accounts/2/')[1]?.split('?')[0] ?? '';
    chamadas.push(caminho);
    return new Response(JSON.stringify(respostas[caminho] ?? {}), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  return { ctx: C.criarContextoChatwoot({ url: 'https://crm.exemplo.test', conta: 2, token: 'tk' }, { fetch }), chamadas };
}

test('chamar: leitura de FUNDO das conversas não traz semente; leitura da TELA (sem baixa) traz tudo; nas outras contas nada muda', async () => {
  const resp = { conversations: { data: { payload: [SEMENTE_LISTA, REAL_LISTA] } } };
  const { ctx } = ctxCom(resp);
  const fundo = (await C.chamar(ctx, 'GET', 'conversations', { baixa: true, origem: 'regua' })) as { data: { payload: Array<{ id: number }> } };
  assert.deepEqual(fundo.data.payload.map((c) => c.id), [32]);
  const tela = (await C.chamar(ctx, 'GET', 'conversations', { origem: 'funil' })) as { data: { payload: Array<{ id: number }> } };
  assert.deepEqual(tela.data.payload.map((c) => c.id), [31, 32]);
  // a busca por filtro (`conversations/filter`, usada pela lista «Faltam dados») também perde a semente no trabalho de fundo
  const filtro = C.criarContextoChatwoot({ url: 'https://crm.exemplo.test', conta: 2, token: 'tk' }, { fetch: (async () => new Response(JSON.stringify({ payload: [SEMENTE_LISTA, REAL_LISTA], meta: { count: 2 } }), { status: 200 })) as unknown as typeof globalThis.fetch });
  const filtrado = (await C.chamar(filtro, 'POST', 'conversations/filter', { corpo: { payload: [] }, baixa: true, origem: 'faltam-dados' })) as { payload: Array<{ id: number }> };
  assert.deepEqual(filtrado.payload.map((c) => c.id), [32]);
  const filtradoTela = (await C.chamar(filtro, 'POST', 'conversations/filter', { corpo: { payload: [] }, origem: 'funil' })) as { payload: Array<{ id: number }> };
  assert.deepEqual(filtradoTela.payload.map((c) => c.id), [31, 32]);
  // a conta 1, sem nenhuma semente: o MESMO payload de volta
  const so = { data: { payload: [REAL_LISTA] } };
  const { ctx: ctx1 } = ctxCom({ conversations: so });
  const lido = await C.chamar(ctx1, 'GET', 'conversations', { baixa: true, origem: 'regua' });
  assert.deepEqual(lido, so);
});

test('evento do Chatwoot de conversa de SEMENTE: ignorado (a Sofia e todo o resto nem acordam); o mesmo evento de paciente real segue o caminho de sempre', async () => {
  const ambiente = { ...process.env };
  process.env.CHATWOOT_API_TOKEN = 'tk-do-ambiente';
  process.env.CHATWOOT_CONTA_ID = '1';
  process.env.CHATWOOT_URL = 'https://crm.exemplo.test';
  process.env.CHATWOOT_API_TOKEN_DEMO = 'tk-so-da-demo';
  const fetchOriginal = globalThis.fetch;
  const chamadas: string[] = [];
  globalThis.fetch = (async (u: string) => {
    chamadas.push(String(u));
    return new Response(JSON.stringify({ payload: [] }), { status: 200 });
  }) as typeof fetch;
  C.esquecerContextoDoAmbiente();
  IA.esquecerEstadosDaIa();
  try {
    // uma ATENDENTE responde na conversa: o caminho de sempre pausa a Sofia na hora (chama o Chatwoot); na semente nada disso pode acontecer
    const corpo = (identifier: string, extra: object = {}) => ({ event: 'message_created', message_type: 'outgoing', private: false, content: 'oi', id: 900, account: { id: 2 }, conversation: { id: 31, inbox_id: 6, ...extra }, sender: { type: 'user', id: 55, name: 'Atendente', identifier } });
    const roda = async (b: unknown) => {
      const res = { status: () => ({ json: () => undefined }), json: () => undefined };
      IA.eventoChatwootHandler({ query: { k: IA.chaveDoEvento('tk-so-da-demo') }, body: b } as never, res as never);
      await new Promise((r) => setTimeout(r, 400));
    };
    await roda(corpo('demo-semente-03', { custom_attributes: { demo_semente: true }, labels: ['demo-semente'] }));
    assert.equal(chamadas.length, 0, 'nenhuma chamada saiu por causa do evento da semente');
    await roda(corpo('5519999990000@s.whatsapp.net'));
    assert.ok(chamadas.length > 0, 'o MESMO evento numa conversa real acorda o resto (prova de que o teste não é vazio)');
  } finally {
    globalThis.fetch = fetchOriginal;
    for (const k of Object.keys(process.env)) if (!(k in ambiente)) delete process.env[k];
    Object.assign(process.env, ambiente);
    C.esquecerContextoDoAmbiente();
  }
});

// ── a Meta nunca recebe ────────────────────────────────────────────────────────────────────────

test('CAPI: mesmo que alguém force uma caixa oficial numa unidade demo, o worker pula (segunda trava) e NENHUM ciclo roda', async () => {
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS, { ...DEMO, caixas: [{ id: 6, tipo: 'cloud' }], wabaId: '123456789' }]); // aplicarConfigs não valida: é o pior caso
  assert.ok(U.CAIXAS_CAPI[6], 'o mapa do CAPI tem a caixa (por isso a trava precisa existir)');
  const ciclos: Array<[number, string]> = [];
  const antes = process.env.CHATWOOT_CAPI_SLUGS;
  process.env.CHATWOOT_CAPI_SLUGS = '*'; // `estadoDoCapi` lê o ambiente do processo
  const ctx = C.criarContextoChatwoot({ url: 'https://crm.exemplo.test', conta: 1, token: 'tk' });
  await Capi.varrerCapi(ctx, {
    armazem: {} as never,
    meta: {} as never,
    tokens: new Map(),
    e: { CHATWOOT_API_TOKEN: 'tk', CHATWOOT_CONTA_ID: '1', CHATWOOT_API_TOKEN_DEMO: 'tk-demo' },
    rastreio: null,
    ciclo: (async (_d: unknown, caixa: number, slug: string) => {
      ciclos.push([caixa, slug]);
      return {} as never;
    }) as never,
  });
  if (antes === undefined) delete process.env.CHATWOOT_CAPI_SLUGS;
  else process.env.CHATWOOT_CAPI_SLUGS = antes;
  assert.equal(ciclos.some(([, slug]) => slug === 'demo-hortolandia'), false);
  assert.equal(ciclos.some(([, slug]) => slug === 'doutor-hernia-parauapebas'), true, 'a unidade de verdade segue no ciclo');
});

test('botão do CRM («Agendou» para o anúncio): na unidade demo responde «anotado» e NÃO consulta configuração, banco nem Meta', async () => {
  const proibida = () => {
    throw new Error('não podia chamar');
  };
  const deps = { estado: proibida, config: proibida, armazem: new Proxy({}, { get: proibida }), meta: new Proxy({}, { get: proibida }), estadoDoChatwootCapi: proibida } as never;
  const r = await CapiWpp.registrarSinal(deps, { slug: 'demo-hortolandia', caixa: 6, conversa: 5, tipo: 'agendou', waba: null });
  assert.equal(r.tipo, 'seco');
});

test('Pix do sinal da demonstração: de mentira, determinístico, no formato copia-e-cola e NUNCA um Pix válido', () => {
  Pix._esquecerPixsDeMentira();
  const a = Pix.pixDeMentira(50, 1234, new Date('2026-12-21T12:00:00Z'));
  const b = Pix.pixDeMentira(50, 1234, new Date('2026-12-21T12:00:00Z'));
  assert.equal(a.tipo === 'link' && a.novo, true, 'a 1ª vez é nova');
  assert.equal(b.tipo === 'link' && b.novo, false, 'chamar de novo devolve o MESMO código e diz que não é novo');
  assert.equal(a.tipo === 'link' && b.tipo === 'link' && a.url, a.tipo === 'link' && b.tipo === 'link' && b.url);
  assert.equal(a.tipo, 'link');
  if (a.tipo !== 'link') return;
  assert.equal(a.copiaECola, true);
  assert.match(a.url, /DEMONSTRACAO/);
  assert.equal(a.valor, 50);
});

// ── a vitrine da API de Conversões ─────────────────────────────────────────────────────────────

function convRaw(id: number, attrs: Record<string, unknown>) {
  return { id, labels: [], custom_attributes: attrs, created_at: 1_790_000_000, meta: { sender: { id: id + 100, name: `Paciente ${id}`, phone_number: '+5519999990000' } }, last_non_activity_message: { content: 'oi', message_type: 0, created_at: 1_790_000_000 } };
}

function portas(paginas: unknown[][]) {
  const reservadas = new Set<string>();
  const notas: Array<{ conversa: number; texto: string }> = [];
  let falharNota = false;
  return {
    reservadas,
    notas,
    falharNotaAgora: () => {
      falharNota = true;
    },
    p: {
      async paginas() {
        return paginas;
      },
      async reservar(caixa: number, conversa: number, evento: string) {
        const k = `${caixa}|${conversa}|${evento}`;
        if (reservadas.has(k)) return false;
        reservadas.add(k);
        return true;
      },
      async desfazer(caixa: number, conversa: number, evento: string) {
        reservadas.delete(`${caixa}|${conversa}|${evento}`);
      },
      async nota(conversa: number, texto: string) {
        if (falharNota) throw new Error('Chatwoot fora');
        notas.push({ conversa, texto });
      },
    },
  };
}

test('vitrine do CAPI: nota «📈 Enviado à Meta (demonstração)» para Agendou, Compareceu e Fechou tratamento — uma vez só por evento', async () => {
  const x = portas([[convRaw(1, { etapa: 'Novo lead' }), convRaw(2, { etapa: 'Agendado' }), convRaw(3, { etapa: 'Compareceu' }), convRaw(4, { etapa: 'Fechou', fechou_tratamento: true }), convRaw(5, { etapa: 'Fechou' })]]);
  const r = await CapiDemo.cicloDoCapiDemo(x.p as never, 6);
  assert.deepEqual(
    x.notas.map((n) => `${n.conversa}:${n.texto}`).sort(),
    ['2:📈 Enviado à Meta (demonstração): Agendou', '3:📈 Enviado à Meta (demonstração): Compareceu', '4:📈 Enviado à Meta (demonstração): Fechou tratamento'],
  );
  assert.equal(r.notas, 3);
  // «Fechou» sem «Fechou tratamento» marcado NÃO conta como compra (mesma regra do CAPI de verdade)
  assert.equal(x.notas.some((n) => n.conversa === 5), false);
  // segundo ciclo: nada repete
  const r2 = await CapiDemo.cicloDoCapiDemo(x.p as never, 6);
  assert.equal(r2.notas, 0);
  assert.equal(x.notas.length, 3);
});

test('vitrine do CAPI: a conversa que AVANÇA ganha a nota do novo evento; falha ao escrever a nota desfaz a reserva e tenta de novo', async () => {
  const pagina = [convRaw(2, { etapa: 'Agendado' })];
  const x = portas([pagina]);
  await CapiDemo.cicloDoCapiDemo(x.p as never, 6);
  pagina[0] = convRaw(2, { etapa: 'Compareceu', situacao_consulta: 'Atendido' });
  await CapiDemo.cicloDoCapiDemo(x.p as never, 6);
  assert.deepEqual(x.notas.map((n) => n.texto), ['📈 Enviado à Meta (demonstração): Agendou', '📈 Enviado à Meta (demonstração): Compareceu']);
  const y = portas([[convRaw(7, { etapa: 'Agendado' })]]);
  y.falharNotaAgora();
  const r = await CapiDemo.cicloDoCapiDemo(y.p as never, 6);
  assert.equal(r.falhas, 1);
  assert.equal(y.reservadas.size, 0, 'a reserva foi desfeita');
});

test('vitrine do CAPI: só unidade `demo: true`; com o freio CHATWOOT_CAPI_DEMO=0 ou sem unidade demo não lê NADA', async () => {
  let leituras = 0;
  const ctx = C.criarContextoChatwoot({ url: 'https://crm.exemplo.test', conta: 1, token: 'tk' });
  const portasLeitura = () => ({ ...portas([]).p, async paginas() { leituras++; return []; } }) as never;
  await CapiDemo.varrerCapiDemo(ctx, { portas: portasLeitura, e: { CHATWOOT_CAPI_DEMO: '0', CHATWOOT_API_TOKEN: 'tk', CHATWOOT_CONTA_ID: '1', CHATWOOT_API_TOKEN_DEMO: 'tk2' } });
  assert.equal(leituras, 0, 'freio');
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS]);
  await CapiDemo.varrerCapiDemo(ctx, { portas: portasLeitura, e: { CHATWOOT_API_TOKEN: 'tk', CHATWOOT_CONTA_ID: '1', CHATWOOT_API_TOKEN_DEMO: 'tk2' } });
  assert.equal(leituras, 0, 'sem unidade demo carregada: nenhuma leitura (Parauapebas nunca entra)');
  U.aplicarConfigs([U.SEMENTE_PARAUAPEBAS, DEMO]);
  await CapiDemo.varrerCapiDemo(ctx, { portas: portasLeitura, e: { CHATWOOT_API_TOKEN: 'tk', CHATWOOT_CONTA_ID: '1', CHATWOOT_API_TOKEN_DEMO: 'tk2' } });
  assert.equal(leituras, 1, 'a caixa 6 da demonstração é lida');
});

// ── a régua e as outras varreduras ─────────────────────────────────────────────────────────────

test('RÉGUA / CAPI / agenda: a conversa de semente (mesmo com consulta amanhã, que dispararia a véspera) NUNCA entra na leitura das varreduras; a de paciente real entra', async () => {
  const Regua = await import('./chatwoot-regua-worker.js');
  const consultaAmanha = { etapa: 'Agendado', data_consulta: '2099-01-01', hora_consulta: '09:00', situacao_consulta: 'Agendado' };
  const semente = { ...SEMENTE_LISTA, custom_attributes: { ...consultaAmanha, demo_semente: true } };
  const real = { ...REAL_LISTA, custom_attributes: consultaAmanha };
  const fetch = (async (u: string) => {
    const pagina = new URL(String(u)).searchParams.get('page');
    return new Response(JSON.stringify({ data: { payload: pagina === '1' ? [semente, real] : [] } }), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  const ctx = C.criarContextoChatwoot({ url: 'https://crm.exemplo.test', conta: 2, token: 'tk' }, { fetch });
  const lidas = await Regua.lerConversas(Regua.chatDoChatwoot(ctx), 6, new Date('2026-12-21T12:00:00Z'));
  assert.deepEqual(lidas.conversas.map((c) => c.id), [32], 'só a real');
  // o CAPI e a agenda leem pelo MESMO caminho de fundo (`paginasDaCaixa` → `chamar` com `baixa`)
  const { paginasDaCaixa } = await import('./chatwoot-caixa-lista.js');
  const p = await paginasDaCaixa(ctx, 6, { maxPaginas: 3, validadeMs: 0, origem: 'capi' });
  assert.deepEqual(p.paginas.flat().map((c: any) => c.id), [32]);
});

test('PÁGINA SÓ DE SEMENTES não esconde as conversas reais das páginas seguintes (o filtro vem DEPOIS de juntar as páginas)', async () => {
  const { paginasDaCaixa } = await import('./chatwoot-caixa-lista.js');
  const sementes = Array.from({ length: 25 }, (_, i) => ({ ...SEMENTE_LISTA, id: 100 + i }));
  const reais = [{ ...REAL_LISTA, id: 301 }, { ...REAL_LISTA, id: 302 }];
  const fetch = (async (u: string) => {
    const pagina = new URL(String(u)).searchParams.get('page');
    return new Response(JSON.stringify({ data: { payload: pagina === '1' ? sementes : pagina === '2' ? reais : [] } }), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  const ctx = C.criarContextoChatwoot({ url: 'https://crm.exemplo.test', conta: 2, token: 'tk' }, { fetch });
  const lida = await paginasDaCaixa(ctx, 6, { maxPaginas: 5, validadeMs: 0, origem: 'regua' });
  assert.deepEqual(lida.paginas.flat().map((c: any) => c.id), [301, 302], 'as reais da página 2 aparecem');
  assert.ok(lida.paginas.every((p) => p.length > 0), 'nenhuma página vazia na lista');
  // sem semente nenhuma: o mesmo resultado de sempre (as páginas guardadas, sem cópia)
  const so = { ...REAL_LISTA, id: 400 };
  const fetch2 = (async (u: string) => new Response(JSON.stringify({ data: { payload: new URL(String(u)).searchParams.get('page') === '1' ? [so] : [] } }), { status: 200 })) as unknown as typeof globalThis.fetch;
  const ctx2 = C.criarContextoChatwoot({ url: 'https://crm.exemplo.test', conta: 1, token: 'tk' }, { fetch: fetch2 });
  const l2 = await paginasDaCaixa(ctx2, 3, { maxPaginas: 5, validadeMs: 0, origem: 'regua' });
  assert.deepEqual(l2.paginas[0]![0], so);
});

test('pix de mentira: o recebedor e a cidade do código vêm da configuração da unidade (nada de nome fixo no código genérico)', () => {
  Pix._esquecerPixsDeMentira();
  const r = Pix.pixDeMentira(50, 4321, new Date('2026-12-21T12:00:00Z'), { nome: 'Doutor Hérnia Hortolândia', cidade: 'Hortolândia' });
  assert.equal(r.tipo, 'link');
  if (r.tipo !== 'link') return;
  assert.match(r.url, /5925DOUTOR HERNIA HORTOLANDIA/);
  assert.match(r.url, /6011HORTOLANDIA/);
  const padrao = Pix.pixDeMentira(50, 9999, new Date('2026-12-21T12:00:00Z'));
  assert.match(padrao.tipo === 'link' ? padrao.url : '', /5912CLINICA DEMO6004DEMO/);
});
