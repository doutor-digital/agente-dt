/**
 * «Cadastrar e agendar» — as rotas, com o Chatwoot falso (fetch), a franquia falsa (porta) e a unidade falsa: chave desligada = nada aparece e nada grava; login obrigatório; a caixa de outra
 * unidade é recusada; agendar grava a franquia ANTES do cartão; franquia recusa = o cartão (conversa, contato, etiqueta, nota) não é tocado; a confirmação volta para a caixa de texto e
 * NUNCA é enviada daqui (nenhuma mensagem pública sai). Telefones, nomes e endereços são inventados.
 */
import { afterEach, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import type { Unit } from '@prisma/client';

process.env.CHATWOOT_API_TOKEN = 'token-da-conta';
process.env.CHATWOOT_CONTA_ID = '1';
process.env.CHATWOOT_URL = 'https://chatwoot.exemplo.test';
delete process.env.CHATWOOT_CADASTRAR_AGENDAR_SLUGS;

interface Chamada {
  metodo: string;
  caminho: string;
  corpo: any;
}
let chamadas: Chamada[] = [];
let conversaDoChatwoot: any = null;
let falharNoCartao = false;

globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = new URL(String(url));
  const headers = (init?.headers ?? {}) as Record<string, string>;
  const metodo = init?.method ?? 'GET';
  const corpo = init?.body ? JSON.parse(String(init.body)) : undefined;
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  if (u.pathname.endsWith('/api/v1/profile')) {
    return headers['access-token'] === 'bom' ? json({ id: 7, name: 'Ana Souza', email: 'ana@dd.test', accounts: [{ id: 1, role: 'agent' }] }) : json({}, 401);
  }
  const caminho = u.pathname.replace('/api/v1/accounts/1/', '');
  chamadas.push({ metodo, caminho, corpo });
  if (metodo === 'GET' && /^conversations\/\d+$/.test(caminho)) return conversaDoChatwoot ? json(conversaDoChatwoot) : json({}, 404);
  if (metodo === 'GET' && caminho.endsWith('/messages')) return json({ payload: [] });
  if (metodo === 'POST' && caminho.endsWith('/custom_attributes') && falharNoCartao) return json({ error: 'fora' }, 500);
  return json({ ok: true });
}) as typeof fetch;

const { agendarDadosHandler, agendarEstadoHandler, agendarGravarHandler, agendarHorariosHandler, portas, unidadeLigadaNaCaixa, algumaUnidadeLigada, _emAndamento } = await import('./cadastrar-agendar.controller.js');
const { SPINE_STATUS } = await import('../services/spine.service.js');

const SLUG = 'doutor-hernia-parauapebas';
const CAIXA_DA_UNIDADE = 3; // a semente de Parauapebas: 2 (Evolution), 3 (Cloud), 4 (histórico)
const CAIXA_HISTORICO = 4;
const CAIXA_DE_OUTRA_CLINICA = 99;
const TEL = '+5500900000001';

const unit = { id: 'u1', slug: SLUG, name: 'Unidade de Teste', isActive: true, spineEnabled: true, spineToken: 'tok', spineAgendaDays: [0, 1, 2, 3, 4, 5, 6], spineTimezone: 'America/Sao_Paulo' } as unknown as Unit;
const bom: Record<string, string> = { 'x-cw-token': 'bom', 'x-cw-client': 'c', 'x-cw-uid': 'ana@dd.test' };

const conversa = (o: Record<string, unknown> = {}) => ({
  id: 9001,
  inbox_id: CAIXA_DA_UNIDADE,
  labels: [],
  custom_attributes: { etapa: 'Novo lead' },
  meta: { channel: 'Channel::Whatsapp', sender: { id: 50, name: 'Maria Teste Souza', phone_number: TEL, custom_attributes: { origem: 'Meta Ads' } } },
  ...o,
});

function resp() {
  const r = { codigo: 200, corpo: undefined as any, cab: {} as Record<string, string>, status(n: number) { r.codigo = n; return r; }, json(c: unknown) { r.corpo = c; return r; }, setHeader(k: string, v: string) { r.cab[k] = v; return r; }, set(k: any, v?: any) { if (typeof k === 'string') r.cab[k] = v; return r; }, type() { return r; } };
  return r;
}
const pedido = (o: { query?: Record<string, string>; body?: unknown; headers?: Record<string, string> } = {}) => ({ query: { conta: '1', conversa: '9001', ...(o.query ?? {}) }, body: o.body, ip: '9.9.9.9', get: (n: string) => (o.headers ?? bom)[n.toLowerCase()] }) as unknown as Request;
const asRes = (r: ReturnType<typeof resp>) => r as unknown as Response;

/** A franquia falsa: horários livres de 08:00 a 10:00, ninguém cadastrado, tudo que escreve fica registrado. */
function franquiaFalsa(o: { recusa?: string; consultas?: any[]; pacientes?: any[] } = {}) {
  const feito: string[] = [];
  const porta = {
    origens: async () => [{ idSource: 1, name: 'FACEBOOK' }, { idSource: 2, name: 'INSTAGRAM' }, { idSource: 3, name: 'WHATSAPP' }],
    categorias: async () => [{ idCategory: 10, name: 'Avaliação' }, { idCategory: 13, name: 'Sessão' }],
    horariosLivres: async () => ({ ok: true as const, horarios: ['08:00', '09:00', '10:00'] }),
    pacientesPorNome: async () => o.pacientes ?? [],
    criarPaciente: async () => (feito.push('criarPaciente'), { ok: true as const, idClient: 77 }),
    consultasDe: async () => o.consultas ?? [],
    marcar: async () => {
      feito.push('marcar');
      return o.recusa ? { ok: false as const, erro: o.recusa, certa: true } : { ok: true as const, idSchedule: 901 };
    },
    desmarcar: async () => (feito.push('desmarcar'), { ok: true as const }),
    quemAtende: async () => null,
    agoraLocal: () => '2026-12-14T09:00:00',
    unidade: () => ({ endereco: 'Rua das Flores, 10 (teste)', mapa: 'https://maps.example/teste', atende: 'fisioterapeuta da clínica' }),
  };
  return { porta, feito };
}
const listasFalsas = async () => ({ origens: [{ idSource: 1, name: 'FACEBOOK' }, { idSource: 2, name: 'INSTAGRAM' }, { idSource: 3, name: 'WHATSAPP' }], categorias: [{ idCategory: 10, name: 'Avaliação' }, { idCategory: 13, name: 'Sessão' }], pilulas: ['FACEBOOK', 'INSTAGRAM', 'WHATSAPP'] });

const originais = { ...portas };
before(() => {
  portas.unidade = async () => unit;
});
afterEach(() => {
  chamadas = [];
  conversaDoChatwoot = conversa();
  falharNoCartao = false;
  _emAndamento.clear();
  delete process.env.CHATWOOT_CADASTRAR_AGENDAR_SLUGS;
  Object.assign(portas, originais, { unidade: async () => unit });
});
const ligar = () => {
  process.env.CHATWOOT_CADASTRAR_AGENDAR_SLUGS = SLUG;
  conversaDoChatwoot = conversa();
};
const escritas = () => chamadas.filter((c) => c.metodo !== 'GET');

const corpoDoPedido = (o: Record<string, unknown> = {}) => ({ conversa: 9001, nome: 'Maria Teste Souza', origem: 'FACEBOOK', tipo: 'Avaliação', dia: '2026-12-15', hora: '09:00', valor: '250,00', quemAgendou: 'Ana', pagamento: 'aguardando', observacao: null, remarcarDe: null, ...o });

// ── a chave ──────────────────────────────────────────────────────────────────────────────────────

test('chave DESLIGADA (padrão): o estado diz ligado=false, as outras rotas dizem «desligado», e NADA é chamado nem escrito', async () => {
  conversaDoChatwoot = conversa();
  assert.equal(algumaUnidadeLigada(), false);
  const e = resp();
  await agendarEstadoHandler(pedido(), asRes(e));
  assert.deepEqual(e.corpo, { ligado: false });
  for (const h of [agendarDadosHandler, agendarHorariosHandler]) {
    const r = resp();
    await h(pedido({ query: { dia: '2026-12-15' } }), asRes(r));
    assert.equal(r.codigo, 404);
    assert.equal(r.corpo.ligado, false);
  }
  const g = resp();
  await agendarGravarHandler(pedido({ body: corpoDoPedido() }), asRes(g));
  assert.equal(g.codigo, 404);
  assert.deepEqual(chamadas, [], 'nem o Chatwoot foi lido');
});

test('a chave é por unidade: só a caixa da unidade na lista liga; a caixa de histórico e a caixa desconhecida, nunca', () => {
  const env = { CHATWOOT_CADASTRAR_AGENDAR_SLUGS: SLUG } as NodeJS.ProcessEnv;
  assert.equal(unidadeLigadaNaCaixa(CAIXA_DA_UNIDADE, env), SLUG);
  assert.equal(unidadeLigadaNaCaixa(CAIXA_HISTORICO, env), null);
  assert.equal(unidadeLigadaNaCaixa(CAIXA_DE_OUTRA_CLINICA, env), null);
  assert.equal(unidadeLigadaNaCaixa(null, env), null);
  assert.equal(unidadeLigadaNaCaixa(CAIXA_DA_UNIDADE, {} as NodeJS.ProcessEnv), null, 'sem a unidade na lista: desligado');
  assert.equal(unidadeLigadaNaCaixa(CAIXA_DA_UNIDADE, { CHATWOOT_CADASTRAR_AGENDAR_SLUGS: 'outra-unidade' } as NodeJS.ProcessEnv), null);
});

test('LIGADA numa unidade, a conversa de OUTRA caixa não vê o 📅 e não agenda', async () => {
  ligar();
  conversaDoChatwoot = conversa({ inbox_id: CAIXA_DE_OUTRA_CLINICA });
  const e = resp();
  await agendarEstadoHandler(pedido(), asRes(e));
  assert.deepEqual(e.corpo, { ligado: false });
  const g = resp();
  await agendarGravarHandler(pedido({ body: corpoDoPedido() }), asRes(g));
  assert.equal(g.codigo, 404);
  assert.deepEqual(escritas(), []);
});

test('sem login (ou login inválido): 401 e nada é lido da conversa', async () => {
  ligar();
  const g = resp();
  await agendarGravarHandler(pedido({ body: corpoDoPedido(), headers: {} }), asRes(g));
  assert.equal(g.codigo, 401);
  const ruim = resp();
  await agendarDadosHandler(pedido({ headers: { 'x-cw-token': 'errado', 'x-cw-client': 'c', 'x-cw-uid': 'x@x' } }), asRes(ruim));
  assert.ok(ruim.codigo === 401 || ruim.codigo === 403, `recusou (${ruim.codigo})`);
  assert.deepEqual(chamadas.filter((c) => c.caminho.startsWith('conversations')), []);
});

test('conversa sem telefone (canal que não é WhatsApp): o estado é falso e agendar recusa (o telefone nunca vem do pedido)', async () => {
  ligar();
  conversaDoChatwoot = conversa({ meta: { channel: 'Channel::WebWidget', sender: { id: 50, name: 'Maria Teste Souza' } } });
  const e = resp();
  await agendarEstadoHandler(pedido(), asRes(e));
  assert.deepEqual(e.corpo, { ligado: false });
  const g = resp();
  await agendarGravarHandler(pedido({ body: { ...corpoDoPedido(), telefone: '5500911112222' } }), asRes(g));
  assert.equal(g.codigo, 409);
  assert.deepEqual(escritas(), []);
});

test('unidade sem franquia conectada: o 📅 responde «não conectada» e nada grava', async () => {
  ligar();
  portas.unidade = async () => ({ ...unit, spineToken: null }) as unknown as Unit;
  const g = resp();
  await agendarGravarHandler(pedido({ body: corpoDoPedido() }), asRes(g));
  assert.equal(g.codigo, 404);
  assert.deepEqual(escritas(), []);
});

// ── o que o cartão mostra ────────────────────────────────────────────────────────────────────────

test('estado: logada, na caixa certa, com telefone → ligado=true', async () => {
  ligar();
  const e = resp();
  await agendarEstadoHandler(pedido(), asRes(e));
  assert.deepEqual(e.corpo, { ligado: true });
});

test('estado: unidade ligada na chave mas sem a agenda da clínica conectada → o 📅 não aparece', async () => {
  ligar();
  portas.unidade = async () => ({ ...unit, spineToken: null }) as unknown as Unit;
  const e = resp();
  await agendarEstadoHandler(pedido(), asRes(e));
  assert.deepEqual(e.corpo, { ligado: false });
});

test('dados: nome, telefone, origens da franquia com a do anúncio marcada, tipos, dias abertos; nada é escrito', async () => {
  ligar();
  portas.franquia = () => franquiaFalsa().porta;
  portas.listas = listasFalsas as any;
  const r = resp();
  await agendarDadosHandler(pedido(), asRes(r));
  assert.equal(r.codigo, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.nome, 'Maria Teste Souza');
  assert.deepEqual(r.corpo.origens.pilulas, ['FACEBOOK', 'INSTAGRAM', 'WHATSAPP']);
  assert.equal(r.corpo.origens.sugerida, 'FACEBOOK', 'contato Meta Ads → FACEBOOK');
  assert.equal(r.corpo.origens.porQue, 'contato');
  assert.deepEqual(r.corpo.tipos, ['Avaliação', 'Sessão']);
  assert.equal(r.corpo.tipoPadrao, 'Avaliação');
  assert.equal(r.corpo.hoje, '2026-12-14');
  assert.equal(r.corpo.dias.length, 6);
  assert.equal(r.corpo.consulta, null);
  assert.deepEqual(escritas(), []);
  assert.equal(r.cab['Cache-Control'], 'private, no-store');
});

test('dados: a origem gravada por este cartão da última vez já vem marcada, antes do palpite do rastreio', async () => {
  ligar();
  conversaDoChatwoot = conversa({ meta: { channel: 'Channel::Whatsapp', sender: { id: 50, name: 'Maria Teste Souza', phone_number: TEL, custom_attributes: { origem: 'Meta Ads', origem_franquia: 'INSTAGRAM' } } } });
  portas.franquia = () => franquiaFalsa().porta;
  portas.listas = listasFalsas as any;
  const r = resp();
  await agendarDadosHandler(pedido(), asRes(r));
  assert.equal(r.corpo.origens.sugerida, 'INSTAGRAM');
  assert.equal(r.corpo.origens.porQue, 'anterior');
});

test('dados: paciente que já tem consulta de pé → a tela recebe a consulta para oferecer «Remarcar»', async () => {
  ligar();
  const fr = franquiaFalsa({
    pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL }],
    consultas: [{ idSchedule: 800, idStatus: SPINE_STATUS.AGENDADO, dayLocal: '2026-12-16', timeLocal: '15:00:00', categoryName: 'Avaliação' }],
  });
  portas.franquia = () => fr.porta;
  portas.listas = listasFalsas as any;
  const r = resp();
  await agendarDadosHandler(pedido(), asRes(r));
  assert.equal(r.corpo.consulta?.quando, '2026-12-16T15:00');
});

test('horários: só os LIVRES da franquia no dia, sem os que já passaram; dia malformado = 400', async () => {
  ligar();
  portas.franquia = () => ({ ...franquiaFalsa().porta, agoraLocal: () => '2026-12-15T09:30:00' });
  const r = resp();
  await agendarHorariosHandler(pedido({ query: { dia: '2026-12-15' } }), asRes(r));
  assert.deepEqual(r.corpo.horarios, ['10:00'], '08:00 e 09:00 já passaram');
  const ruim = resp();
  await agendarHorariosHandler(pedido({ query: { dia: '15/12' } }), asRes(ruim));
  assert.equal(ruim.codigo, 400);
});

test('horários: a agenda da clínica fora do ar vira erro em português, nunca «sem horário»', async () => {
  ligar();
  portas.franquia = () => ({ ...franquiaFalsa().porta, horariosLivres: async () => ({ ok: false as const, erro: 'timeout' }) });
  const r = resp();
  await agendarHorariosHandler(pedido({ query: { dia: '2026-12-15' } }), asRes(r));
  assert.equal(r.codigo, 502);
  assert.match(r.corpo.error, /agenda da clínica/);
});

// ── agendar ──────────────────────────────────────────────────────────────────────────────────────

test('agendar com a franquia de acordo: marca ANTES de gravar o cartão; grava os campos, o contato, a etiqueta (pagou) e a nota; devolve a confirmação e NÃO envia mensagem ao paciente', async () => {
  ligar();
  const fr = franquiaFalsa();
  portas.franquia = () => fr.porta;
  const r = resp();
  await agendarGravarHandler(pedido({ body: corpoDoPedido({ pagamento: 'pagou', observacao: 'ligar à tarde' }) }), asRes(r));
  assert.equal(r.codigo, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.ok, true);
  assert.deepEqual(fr.feito, ['criarPaciente', 'marcar']);
  const w = escritas();
  const cartao = w.find((c) => c.caminho === 'conversations/9001/custom_attributes')!;
  assert.ok(cartao, 'gravou o cartão');
  assert.equal(cartao.corpo.custom_attributes.etapa, 'Agendado');
  assert.equal(cartao.corpo.custom_attributes.data_consulta, '2026-12-15');
  assert.equal(cartao.corpo.custom_attributes.hora_consulta, '09:00');
  assert.equal(cartao.corpo.custom_attributes.valor_consulta, 250);
  assert.equal(cartao.corpo.custom_attributes.quem_agendou, 'Ana');
  assert.equal(cartao.corpo.custom_attributes.pagamento_antecipado, true);
  assert.equal(cartao.corpo.custom_attributes.observacao_gac, 'ligar à tarde');
  const contato = w.find((c) => c.metodo === 'PUT' && c.caminho === 'contacts/50')!;
  assert.ok(!('name' in contato.corpo), 'o nome do contato só é regravado quando a atendente o mudou');
  assert.equal(contato.corpo.custom_attributes.origem_franquia, 'FACEBOOK');
  assert.ok(!('origem' in contato.corpo.custom_attributes), 'a origem do rastreio (outro vocabulário) não é tocada');
  assert.ok(w.some((c) => c.caminho === 'conversations/9001/labels' && c.corpo.labels.includes('pagou-antecipado')));
  const mensagens = w.filter((c) => c.caminho === 'conversations/9001/messages');
  assert.ok(mensagens.length >= 1 && mensagens.every((m) => m.corpo.private === true), 'só nota PRIVADA: nenhuma mensagem sai ao paciente');
  assert.match(r.corpo.confirmacao, /^✅ Agendamento confirmado, Maria!/);
  assert.match(r.corpo.confirmacao, /Rua das Flores, 10 \(teste\)/);
});

test('o nome digitado é diferente do do contato: o contato ganha o nome completo', async () => {
  ligar();
  portas.franquia = () => franquiaFalsa().porta;
  conversaDoChatwoot = conversa({ meta: { channel: 'Channel::Whatsapp', sender: { id: 50, name: 'Maria', phone_number: TEL, custom_attributes: {} } } });
  const r = resp();
  await agendarGravarHandler(pedido({ body: corpoDoPedido({ nome: 'Maria Teste Souza' }) }), asRes(r));
  assert.equal(r.codigo, 200, JSON.stringify(r.corpo));
  const contato = escritas().find((c) => c.metodo === 'PUT' && c.caminho === 'contacts/50')!;
  assert.equal(contato.corpo.name, 'Maria Teste Souza');
});

test('a franquia RECUSA o horário: 409 com o motivo em português e NADA é escrito no Chatwoot (cartão, contato, etiqueta, nota)', async () => {
  ligar();
  const fr = franquiaFalsa({ recusa: 'HTTP 409 horário ocupado' });
  portas.franquia = () => fr.porta;
  const r = resp();
  await agendarGravarHandler(pedido({ body: corpoDoPedido() }), asRes(r));
  assert.equal(r.codigo, 409);
  assert.equal(r.corpo.ok, false);
  assert.equal(r.corpo.codigo, 'franquia-recusou');
  assert.match(r.corpo.error, /ocupado/);
  assert.doesNotMatch(r.corpo.error, /409|HTTP/);
  assert.deepEqual(fr.feito, ['criarPaciente', 'marcar']);
  assert.deepEqual(escritas(), [], 'nada escrito no CRM');
});

test('remarcar: a nova é marcada, a antiga desmarcada, e o cartão segue a nova', async () => {
  ligar();
  const fr = franquiaFalsa({
    pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL }],
    consultas: [{ idSchedule: 800, idStatus: SPINE_STATUS.AGENDADO, dayLocal: '2026-12-16', timeLocal: '15:00:00', categoryName: 'Avaliação' }],
  });
  portas.franquia = () => fr.porta;
  conversaDoChatwoot = conversa({ custom_attributes: { etapa: 'Agendado', data_consulta: '2026-12-16' } });
  const r = resp();
  await agendarGravarHandler(pedido({ body: corpoDoPedido({ remarcarDe: '2026-12-16T15:00' }) }), asRes(r));
  assert.equal(r.codigo, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.remarcou, true);
  assert.deepEqual(fr.feito, ['marcar', 'desmarcar']);
  const cartao = escritas().find((c) => c.caminho === 'conversations/9001/custom_attributes')!;
  assert.equal(cartao.corpo.custom_attributes.data_consulta, '2026-12-15');
});

test('o cartão do Chatwoot falha depois de a franquia marcar: 502 «clique de novo» (franquiaFez), sem avisar «não marcou»', async () => {
  ligar();
  falharNoCartao = true;
  portas.franquia = () => franquiaFalsa().porta;
  const r = resp();
  await agendarGravarHandler(pedido({ body: corpoDoPedido() }), asRes(r));
  assert.equal(r.codigo, 502);
  assert.equal(r.corpo.codigo, 'cartao-falhou');
  assert.equal(r.corpo.franquiaFez, true);
  assert.match(r.corpo.error, /marcada na clínica/);
});

test('clique duplo ao mesmo tempo: o segundo pedido leva 409 «em andamento» e a franquia marca UMA vez', async () => {
  ligar();
  let marcou = 0;
  const base = franquiaFalsa().porta;
  portas.franquia = () => ({
    ...base,
    marcar: async () => {
      marcou++;
      await new Promise((ok) => setTimeout(ok, 60));
      return { ok: true as const, idSchedule: 901 };
    },
  });
  const a = resp();
  const b = resp();
  await Promise.all([agendarGravarHandler(pedido({ body: corpoDoPedido() }), asRes(a)), agendarGravarHandler(pedido({ body: corpoDoPedido() }), asRes(b))]);
  const codigos = [a.codigo, b.codigo].sort();
  assert.deepEqual(codigos, [200, 409]);
  assert.equal(marcou, 1);
  assert.equal(_emAndamento.size, 0, 'a trava solta no fim');
});

test('corpo malformado ou valor que não é número: 400 sem tocar na franquia nem no cartão; o telefone do pedido é ignorado', async () => {
  ligar();
  const fr = franquiaFalsa();
  portas.franquia = () => fr.porta;
  const a = resp();
  await agendarGravarHandler(pedido({ body: corpoDoPedido({ hora: '9h' }) }), asRes(a));
  assert.equal(a.codigo, 400);
  const b = resp();
  await agendarGravarHandler(pedido({ body: corpoDoPedido({ valor: 'duzentos' }) }), asRes(b));
  assert.equal(b.codigo, 400);
  assert.deepEqual(fr.feito, []);
  assert.deepEqual(escritas(), []);
});

// ── identidade: nome parecido é possível duplicado ───────────────────────────────────────────────

test('dados: telefone com cadastro de nome PARECIDO (mãe e filha) → a tela recebe o aviso com o nome da franquia e NÃO recebe a consulta da outra', async () => {
  ligar();
  conversaDoChatwoot = conversa({ meta: { channel: 'Channel::Whatsapp', sender: { id: 50, name: 'Maria Clara Silva', phone_number: TEL, custom_attributes: { origem: 'Meta Ads' } } } });
  portas.franquia = () => franquiaFalsa({ pacientes: [{ idClient: 55, nome: 'Maria Silva', whatsapp: TEL }], consultas: [{ idSchedule: 800, idStatus: SPINE_STATUS.AGENDADO, dayLocal: '2026-12-16', timeLocal: '15:00:00', categoryName: 'Avaliação' }] }).porta;
  portas.listas = listasFalsas as any;
  const r = resp();
  await agendarDadosHandler(pedido(), asRes(r));
  assert.equal(r.corpo.consulta, null);
  assert.equal(r.corpo.parecido.nomeNaFranquia, 'Maria Silva');
  assert.match(r.corpo.parecido.aviso, /«Maria Silva»/);
  assert.match(r.corpo.parecido.aviso, /«Maria Clara Silva»/);
});

test('agendar/remarcar com nome PARECIDO (a atendente digitou o nome da filha; a franquia devolve a mãe): 409, nada na franquia e nada no CRM', async () => {
  ligar();
  const fr = franquiaFalsa({ pacientes: [{ idClient: 55, nome: 'Maria Silva', whatsapp: TEL }], consultas: [{ idSchedule: 800, idStatus: SPINE_STATUS.AGENDADO, dayLocal: '2026-12-16', timeLocal: '15:00:00', categoryName: 'Avaliação' }] });
  portas.franquia = () => fr.porta;
  const r = resp();
  await agendarGravarHandler(pedido({ body: corpoDoPedido({ nome: 'Maria Clara Silva', remarcarDe: '2026-12-16T15:00' }) }), asRes(r));
  assert.equal(r.codigo, 409);
  assert.equal(r.corpo.codigo, 'cadastro-parecido');
  assert.match(r.corpo.error, /«Maria Silva»/);
  assert.deepEqual(fr.feito, []);
  assert.deepEqual(escritas(), []);
});

test('POST montado à mão com remarcarDe de uma consulta que não é avaliação: 409 e a franquia não desmarca', async () => {
  ligar();
  const fr = franquiaFalsa({ pacientes: [{ idClient: 55, nome: 'Maria Teste Souza', whatsapp: TEL }], consultas: [{ idSchedule: 800, idStatus: SPINE_STATUS.AGENDADO, dayLocal: '2026-12-16', timeLocal: '15:00:00', categoryName: 'Retorno após tratamento' }] });
  portas.franquia = () => fr.porta;
  const r = resp();
  await agendarGravarHandler(pedido({ body: corpoDoPedido({ remarcarDe: '2026-12-16T15:00' }) }), asRes(r));
  assert.equal(r.codigo, 409);
  assert.equal(r.corpo.codigo, 'nao-remarcavel');
  assert.deepEqual(fr.feito, []);
  assert.deepEqual(escritas(), []);
});

test('telefone curto na conversa: dados e agendar recusam (409) sem tocar na franquia nem no CRM', async () => {
  ligar();
  conversaDoChatwoot = conversa({ meta: { channel: 'Channel::Whatsapp', sender: { id: 50, name: 'Maria Teste Souza', phone_number: '+55 63 9999' } } });
  const fr = franquiaFalsa();
  portas.franquia = () => fr.porta;
  const d = resp();
  await agendarDadosHandler(pedido(), asRes(d));
  assert.equal(d.codigo, 409);
  const g = resp();
  await agendarGravarHandler(pedido({ body: corpoDoPedido() }), asRes(g));
  assert.equal(g.codigo, 409);
  assert.deepEqual(fr.feito, []);
  assert.deepEqual(escritas(), []);
});

test('a conversa copiada da Kapso na virada não mostra o 📅 nem cadastra/agenda por ela', async () => {
  ligar();
  conversaDoChatwoot = conversa({ status: 'resolved', labels: ['historico'], additional_attributes: { meta_conversation_id: 'kapso:550090000000' } });
  const estado = resp();
  await agendarEstadoHandler(pedido(), asRes(estado));
  assert.equal(estado.corpo.ligado, false);
  const dados = resp();
  await agendarDadosHandler(pedido(), asRes(dados));
  assert.equal(dados.codigo, 422, JSON.stringify(dados.corpo));
  assert.equal(dados.corpo.codigo, 'historico');
  assert.deepEqual(escritas(), []);
});
