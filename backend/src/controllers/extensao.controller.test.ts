import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import type { Unit } from '@prisma/client';
import { criarExtensao, type DepsDaExtensao } from './extensao.controller.js';
import { armazemEmMemoria, crmDeMentira } from '../lib/extensao-apoio-teste.js';
import type { ConversaCw } from '../lib/extensao-conversa.js';
import type { PortaDaPausa } from '../lib/chatwoot-pausa.js';
import type { ContextoChatwoot } from '../mcp-remoto/chatwoot.js';

const ID_EXT = 'abcdefghijklmnopabcdefghijklmnop';
process.env.EXTENSAO_IDS = ID_EXT;

const unidade = (slug: string, id: string): Unit => ({ id, slug, name: `Clínica ${slug}`, isActive: true, pausaAte: null, pausaDesde: null }) as unknown as Unit;
const UNITS = [unidade('clinica-a', 'ua'), unidade('clinica-b', 'ub')];
const ctxDe = (conta: number): ContextoChatwoot => ({ conta: { url: 'https://crm.exemplo', conta, token: 'segredo-do-chatwoot' } }) as unknown as ContextoChatwoot;

const conv = (id: number, inbox: number, extra: Partial<ConversaCw> = {}): ConversaCw => ({ id, inbox_id: inbox, status: 'open', labels: [], custom_attributes: { etapa: 'Novo lead' }, last_activity_at: 100, meta: { sender: { name: 'Maria', phone_number: '+5594984325883' } }, ...extra });

interface Montagem {
  deps: DepsDaExtensao;
  pausas: Array<{ id: number; lista: string[] }>;
  sinais: Array<{ caixa: number; conversa: number; tipo: string }>;
  logins: string[];
  chaves: Record<string, 'ligado' | 'seco' | 'desligado'>;
  armazem: ReturnType<typeof armazemEmMemoria>;
}

function montar(): Montagem {
  const armazem = armazemEmMemoria();
  const pausas: Array<{ id: number; lista: string[] }> = [];
  const logins: string[] = [];
  const sinais: Array<{ caixa: number; conversa: number; tipo: string }> = [];
  const chaves: Montagem['chaves'] = { 'clinica-a': 'ligado', 'clinica-b': 'ligado' };
  const conversas = new Map<number, ConversaCw>([
    [11, conv(11, 3)],
    [12, conv(12, 5)], // caixa da clínica B
  ]);
  const crm = crmDeMentira([
    { id: 1, name: 'Maria', phone_number: '+5594984325883', conversas: [conversas.get(11)!] },
    { id: 2, name: 'Paciente da B', phone_number: '+5511988887777', conversas: [conversas.get(12)!] },
  ]);
  const porta: PortaDaPausa = {
    async conversa(id) {
      const c = conversas.get(id)!;
      return { etiquetas: [...(c.labels ?? [])], atendente: null, attrs: { ...(c.custom_attributes ?? {}) } };
    },
    async etiquetas(id, lista) {
      pausas.push({ id, lista });
      conversas.get(id)!.labels = lista;
    },
    async atribuir() {},
    async atributos(id, attrs) {
      conversas.get(id)!.custom_attributes = attrs;
    },
    async nota() {},
    agora: () => new Date('2026-12-03T15:00:00Z'),
  };
  const deps: DepsDaExtensao = {
    armazem,
    agora: () => new Date('2026-12-03T15:00:00Z'),
    unidadePorSlug: async (slug) => UNITS.find((u) => u.slug === slug) ?? null,
    unidadePorId: async (id) => UNITS.find((u) => u.id === id) ?? null,
    contextoDaUnidade: (slug) => (slug === 'clinica-a' ? ctxDe(1) : slug === 'clinica-b' ? ctxDe(2) : null),
    entrarNoChatwoot: async (_ctx, email, senha) => {
      logins.push(email);
      if (email === 'ana@clinica.com' && senha === 'senha-certa') return { id: 7, name: 'Ana', email, accounts: [{ id: 1, role: 'agent' }] };
      if (email === 'visitante@outra.com' && senha === 'senha-certa') return { id: 8, name: 'Visitante', email, accounts: [{ id: 2, role: 'agent' }] };
      return 'invalida';
    },
    entrarNoPainel: async (email, senha) => (email === 'suporte@dd.com' && senha === 'senha-do-painel' ? { email, name: 'Suporte', role: 'SUPER_ADMIN', unitId: null } : null),
    crm: () => crm,
    porta: () => porta,
    franquia: async () => ({ conectada: true, situacao: 'nao_achou' }),
    estadoDaChave: (slug) => chaves[slug] ?? 'desligado',
    estadoDaIa: () => 'ligado',
    // as caixas por unidade: A = 3, B = 5 (histórico fica de fora)
    caixas: (slug) => ({ vale: new Set(slug === 'clinica-a' ? [3] : [5]) }),
    contaDividida: () => false,
    sinal: async ({ caixa, conversa, tipo }) => {
      sinais.push({ caixa, conversa, tipo });
      return { tipo: 'seco', evento: 'LeadSubmitted' };
    },
    sinais: async () => ({ disponivel: true, modo: 'seco', lead_qualificado: null, agendou: null }),
  };
  return { deps, pausas, sinais, logins, chaves, armazem };
}

function pedido(o: { corpo?: unknown; token?: string; origin?: string; ip?: string; query?: Record<string, string> } = {}): Request {
  const cab: Record<string, string | undefined> = { authorization: o.token ? `Bearer ${o.token}` : undefined, origin: o.origin };
  return { body: o.corpo ?? {}, headers: { 'x-forwarded-for': o.ip ?? '10.0.0.1' }, socket: { remoteAddress: '172.18.0.2' }, query: o.query ?? {}, params: {}, header: (n: string) => cab[n.toLowerCase()] } as unknown as Request;
}

function resposta() {
  const r = {
    codigo: 200,
    corpo: undefined as any,
    terminou: false,
    status(c: number) { r.codigo = c; return r; },
    json(b: unknown) { r.corpo = b; r.terminou = true; return r; },
    end() { r.terminou = true; return r; },
  };
  return r;
}
const R = (r: ReturnType<typeof resposta>) => r as unknown as Response;

async function entrar(m: Montagem, email = 'ana@clinica.com', slug = 'clinica-a', senha = 'senha-certa', ip = '10.0.0.1'): Promise<string> {
  const ex = criarExtensao(m.deps);
  const res = resposta();
  await ex.login(pedido({ corpo: { email, senha, unidade: slug }, ip }), R(res));
  assert.equal(res.codigo, 200, JSON.stringify(res.corpo));
  return res.corpo.token as string;
}

describe('login da extensão', () => {
  it('com o login do CRM da clínica: devolve um token e grava só o hash', async () => {
    const m = montar();
    const token = await entrar(m);
    assert.match(token, /^dde_/);
    assert.equal(m.armazem.linhas.length, 1);
    assert.equal(m.armazem.linhas[0]!.unitId, 'ua');
    assert.equal(m.armazem.linhas[0]!.agenteId, 7);
    assert.ok(!JSON.stringify(m.armazem.linhas).includes(token));
  });

  it('senha errada, e-mail desconhecido, pessoa de OUTRA clínica, unidade inexistente e chave desligada: a MESMA resposta', async () => {
    const m = montar();
    m.chaves['clinica-b'] = 'desligado';
    const ex = criarExtensao(m.deps);
    const casos: Array<Record<string, unknown>> = [
      { email: 'ana@clinica.com', senha: 'errada', unidade: 'clinica-a' },
      { email: 'ninguem@clinica.com', senha: 'x', unidade: 'clinica-a' },
      { email: 'visitante@outra.com', senha: 'senha-certa', unidade: 'clinica-a' }, // login certo, mas é da conta da clínica B
      { email: 'ana@clinica.com', senha: 'senha-certa', unidade: 'clinica-inexistente' },
      { email: 'ana@clinica.com', senha: 'senha-certa', unidade: 'clinica-b' }, // chave da B desligada
    ];
    for (const corpo of casos) {
      const res = resposta();
      await ex.login(pedido({ corpo, ip: `10.9.0.${Math.floor(Math.random() * 200)}` }), R(res));
      assert.equal(res.codigo, 401, JSON.stringify(corpo));
      assert.deepEqual(res.corpo, { error: 'login_invalido' });
    }
    assert.equal(m.armazem.linhas.length, 0, 'nenhum token emitido');
  });

  it('o usuário do painel (administração) entra na unidade pedida', async () => {
    const m = montar();
    const token = await entrar(m, 'suporte@dd.com', 'clinica-a', 'senha-do-painel');
    assert.equal(m.armazem.linhas[0]!.origem, 'painel');
    assert.ok(token);
  });

  it('depois de várias senhas erradas, o IP+e-mail é barrado (429) — até com a senha certa', async () => {
    const m = montar();
    const ex = criarExtensao(m.deps);
    let ultimo = 0;
    for (let i = 0; i < 9; i++) {
      const res = resposta();
      await ex.login(pedido({ corpo: { email: 'ana@clinica.com', senha: `errada${i}`, unidade: 'clinica-a' }, ip: '10.1.1.1' }), R(res));
      ultimo = res.codigo;
    }
    assert.equal(ultimo, 429);
    const certa = resposta();
    await ex.login(pedido({ corpo: { email: 'ana@clinica.com', senha: 'senha-certa', unidade: 'clinica-a' }, ip: '10.1.1.1' }), R(certa));
    assert.equal(certa.codigo, 429);
  });

  it('conta do Chatwoot dividida com outra unidade: o login do CRM NÃO vale (ser da conta não prova ser desta clínica); o do painel vale', async () => {
    const m = montar();
    m.deps.contaDividida = () => true;
    const ex = criarExtensao(m.deps);
    const res = resposta();
    await ex.login(pedido({ corpo: { email: 'ana@clinica.com', senha: 'senha-certa', unidade: 'clinica-a' } }), R(res));
    assert.equal(res.codigo, 401);
    assert.deepEqual(m.logins, [], 'nem chegou a perguntar ao Chatwoot');
    assert.match(await entrar(m, 'suporte@dd.com', 'clinica-a', 'senha-do-painel', '10.2.2.2'), /^dde_/);
  });

  it('unidade com a chave ligada mas sem CRM novo: a MESMA recusa (não diz quais unidades usam a extensão)', async () => {
    const m = montar();
    m.deps.contextoDaUnidade = () => null;
    const res = resposta();
    await criarExtensao(m.deps).login(pedido({ corpo: { email: 'ana@clinica.com', senha: 'senha-certa', unidade: 'clinica-a' } }), R(res));
    assert.equal(res.codigo, 401);
    assert.deepEqual(res.corpo, { error: 'login_invalido' });
  });

  it('login que deu certo não gasta o teto por IP (uma recepção inteira atrás do mesmo IP)', async () => {
    const m = montar();
    for (let i = 0; i < 45; i++) await entrar(m, 'ana@clinica.com', 'clinica-a', 'senha-certa', '10.3.3.3');
  });

  it('o CRM fora do ar é 502 (não finge senha errada)', async () => {
    const m = montar();
    m.deps.entrarNoChatwoot = async () => 'indisponivel';
    const res = resposta();
    await criarExtensao(m.deps).login(pedido({ corpo: { email: 'ana@clinica.com', senha: 'x', unidade: 'clinica-a' } }), R(res));
    assert.equal(res.codigo, 502);
  });

  it('Origin de site comum é recusada (só a extensão com o id da lista)', () => {
    const ex = criarExtensao(montar().deps);
    for (const [origin, esperado] of [['https://web.whatsapp.com', 403], ['https://site-malicioso.com', 403], [`chrome-extension://${'p'.repeat(32)}`, 403], [`chrome-extension://${ID_EXT}`, 200], [undefined, 200]] as const) {
      const res = resposta();
      let passou = false;
      ex.soDaExtensao(pedido({ origin }), R(res), () => { passou = true; });
      assert.equal(passou ? 200 : res.codigo, esperado, String(origin));
    }
  });
});

describe('cartão e pausa (token preso à unidade)', () => {
  it('sem token, com token inventado ou revogado: 401', async () => {
    const m = montar();
    const ex = criarExtensao(m.deps);
    const token = await entrar(m);
    for (const t of [undefined, 'dde_' + 'a'.repeat(43)]) {
      const res = resposta();
      await ex.conversa(pedido({ token: t, corpo: { telefone: '5594984325883' } }), R(res));
      assert.equal(res.codigo, 401);
    }
    const out = resposta();
    await ex.logout(pedido({ token }), R(out));
    assert.equal(out.codigo, 204);
    const depois = resposta();
    await ex.conversa(pedido({ token, corpo: { telefone: '5594984325883' } }), R(depois));
    assert.equal(depois.codigo, 401, 'depois do logout o token não vale mais');
  });

  it('o cartão da conversa aberta pelo telefone: etapa, IA e franquia', async () => {
    const m = montar();
    const token = await entrar(m);
    const res = resposta();
    await criarExtensao(m.deps).conversa(pedido({ token, corpo: { telefone: '+55 94 98432-5883' } }), R(res));
    assert.equal(res.codigo, 200);
    assert.equal(res.corpo.achado, true);
    assert.equal(res.corpo.tipo, 'lead');
    assert.equal(res.corpo.cartao.etapa, 'Novo lead');
    assert.equal(res.corpo.cartao.ia.ativa, true);
    assert.equal(res.corpo.franquia.situacao, 'nao_achou');
    assert.ok(!JSON.stringify(res.corpo).includes('5594984325883'), 'telefone inteiro não volta');
  });

  it('LGPD: o token da clínica A NÃO acha paciente da clínica B (nem pelo telefone, nem pelo id)', async () => {
    const m = montar();
    const token = await entrar(m);
    const ex = criarExtensao(m.deps);
    const porTelefone = resposta();
    await ex.conversa(pedido({ token, corpo: { telefone: '5511988887777' } }), R(porTelefone));
    assert.equal(porTelefone.corpo.achado, false);
    const porId = resposta();
    await ex.conversa(pedido({ token, corpo: { conversa: 12 } }), R(porId));
    assert.equal(porId.corpo.achado, false);
  });

  it('sem telefone nem nome: 400', async () => {
    const m = montar();
    const token = await entrar(m);
    const res = resposta();
    await criarExtensao(m.deps).conversa(pedido({ token, corpo: {} }), R(res));
    assert.equal(res.codigo, 400);
  });

  it('pausar põe a etiqueta `ia-pausada`; religar tira; o estado volta no corpo', async () => {
    const m = montar();
    const token = await entrar(m);
    const ex = criarExtensao(m.deps);
    const p = resposta();
    await ex.pausar(pedido({ token, corpo: { conversa: 11 } }), R(p));
    assert.equal(p.codigo, 200);
    assert.equal(p.corpo.ia.pausadaNaConversa, true);
    assert.equal(p.corpo.ia.ativa, false);
    assert.deepEqual(m.pausas[0], { id: 11, lista: ['ia-pausada'] });
    const r = resposta();
    await ex.religar(pedido({ token, corpo: { conversa: 11 } }), R(r));
    assert.equal(r.codigo, 200);
    assert.equal(r.corpo.ia.pausadaNaConversa, false);
    assert.equal(r.corpo.ia.ativa, true);
  });

  it('religar também aceita o id na query (DELETE sem corpo); id que não é número = 404, nunca vira conversa 1/0', async () => {
    const m = montar();
    const token = await entrar(m);
    const ex = criarExtensao(m.deps);
    await ex.pausar(pedido({ token, corpo: { conversa: 11 } }), R(resposta()));
    const r = resposta();
    await ex.religar(pedido({ token, corpo: {}, query: { conversa: '11' } }), R(r));
    assert.equal(r.codigo, 200);
    assert.equal(r.corpo.ia.pausadaNaConversa, false);
    for (const conversa of [true, '', [11], '11abc', -1, 0]) {
      const x = resposta();
      await ex.pausar(pedido({ token, corpo: { conversa } }), R(x));
      assert.equal(x.codigo, 404, JSON.stringify(conversa));
    }
  });

  it('a etiqueta entrou e só a atribuição falhou: responde ok (com aviso) e o estado certo, não «erro»', async () => {
    const m = montar();
    const token = await entrar(m);
    const base = m.deps.porta({} as ContextoChatwoot);
    m.deps.porta = () => ({ ...base, atribuir: async () => { throw new Error('agente não é membro da caixa'); } });
    const res = resposta();
    await criarExtensao(m.deps).pausar(pedido({ token, corpo: { conversa: 11 } }), R(res));
    assert.equal(res.codigo, 200);
    assert.equal(res.corpo.resultado, 'feito_com_aviso');
    assert.equal(res.corpo.ia.pausadaNaConversa, true);
  });

  it('LGPD: pausar/religar conversa de OUTRA clínica = 404 e NADA é escrito', async () => {
    const m = montar();
    const token = await entrar(m);
    const ex = criarExtensao(m.deps);
    for (const f of [ex.pausar, ex.religar]) {
      const res = resposta();
      await f(pedido({ token, corpo: { conversa: 12 } }), R(res));
      assert.equal(res.codigo, 404);
    }
    const inexistente = resposta();
    await ex.pausar(pedido({ token, corpo: { conversa: 99999 } }), R(inexistente));
    assert.equal(inexistente.codigo, 404);
    assert.deepEqual(m.pausas, [], 'nenhuma escrita no CRM');
  });

  it('desligar a chave da unidade derruba a sessão na hora E revoga: ligar de novo NÃO ressuscita o token', async () => {
    const m = montar();
    const token = await entrar(m);
    const ex = criarExtensao(m.deps);
    m.chaves['clinica-a'] = 'desligado';
    const res = resposta();
    await ex.eu(pedido({ token }), R(res));
    assert.equal(res.codigo, 401);
    assert.equal(res.corpo.motivo, 'extensao_desligada_na_unidade');
    m.chaves['clinica-a'] = 'ligado';
    const volta = resposta();
    await ex.eu(pedido({ token }), R(volta));
    assert.equal(volta.codigo, 401, 'a sessão foi revogada quando a chave estava desligada');
    assert.equal(m.armazem.linhas.filter((l) => l.unitId === 'ua' && !l.revogadoEm).length, 0);
    // a outra clínica não é tocada
    const outro = await entrar(m, 'ana@clinica.com', 'clinica-a');
    assert.match(outro, /^dde_/);
  });

  it('cartão: franquia sem resposta NÃO vira «lead» (tipo null); só «lead» quando a franquia respondeu que não o conhece', async () => {
    const m = montar();
    const token = await entrar(m);
    const ex = criarExtensao(m.deps);
    m.deps.franquia = async () => ({ conectada: true, situacao: 'indisponivel', motivo: 'A franquia não respondeu agora.' });
    const a = resposta();
    await ex.conversa(pedido({ token, corpo: { telefone: '5594984325883' } }), R(a));
    assert.equal(a.corpo.achado, true);
    assert.equal(a.corpo.tipo, null);
    m.deps.franquia = async () => ({ conectada: true, situacao: 'nao_achou' });
    const b = resposta();
    await ex.conversa(pedido({ token, corpo: { telefone: '5594984325883' } }), R(b));
    assert.equal(b.corpo.tipo, 'lead');
    m.deps.franquia = async () => ({ conectada: true, situacao: 'paciente' });
    const c = resposta();
    await ex.conversa(pedido({ token, corpo: { telefone: '5594984325883' } }), R(c));
    assert.equal(c.corpo.tipo, 'paciente');
  });

  it('limite por token: leitura passa de 90/min? não passa', async () => {
    const m = montar();
    const token = await entrar(m);
    const ex = criarExtensao(m.deps);
    let ultimo = 200;
    for (let i = 0; i < 95; i++) {
      const res = resposta();
      await ex.eu(pedido({ token }), R(res));
      ultimo = res.codigo;
    }
    assert.equal(ultimo, 429);
  });

  it('a extensão não expõe rota que envie mensagem: o controller só tem estas funções', () => {
    const nomes = Object.keys(criarExtensao(montar().deps)).sort();
    assert.deepEqual(nomes, ['conversa', 'eu', 'listarTokens', 'login', 'logout', 'pausar', 'religar', 'revogarDoEmail', 'revogarToken', 'saude', 'sinal', 'soDaExtensao']);
  });
});

describe('botões «Lead qualificado» e «Agendou»', () => {
  it('passa a CAIXA da conversa do CRM (nunca a do pedido) e devolve a mensagem para a recepção', async () => {
    const m = montar();
    const token = await entrar(m);
    const res = resposta();
    await criarExtensao(m.deps).sinal(pedido({ token, corpo: { conversa: 11, tipo: 'lead_qualificado', caixa: 5 } }), R(res));
    assert.equal(res.codigo, 200);
    assert.equal(res.corpo.resultado, 'seco');
    assert.match(res.corpo.mensagem, /modo teste/);
    assert.deepEqual(m.sinais, [{ caixa: 3, conversa: 11, tipo: 'lead_qualificado' }]);
  });
  it('LGPD: conversa de OUTRA clínica = 404 e nenhum evento; tipo desconhecido = 400', async () => {
    const m = montar();
    const token = await entrar(m);
    const ex = criarExtensao(m.deps);
    const outra = resposta();
    await ex.sinal(pedido({ token, corpo: { conversa: 12, tipo: 'agendou' } }), R(outra));
    assert.equal(outra.codigo, 404);
    const ruim = resposta();
    await ex.sinal(pedido({ token, corpo: { conversa: 11, tipo: 'comprou' } }), R(ruim));
    assert.equal(ruim.codigo, 400);
    const semToken = resposta();
    await ex.sinal(pedido({ corpo: { conversa: 11, tipo: 'agendou' } }), R(semToken));
    assert.equal(semToken.codigo, 401);
    assert.deepEqual(m.sinais, []);
  });
  it('o id da conversa que não é número inteiro (true, vazio, lista) NUNCA vira a conversa 1: 404 e nenhum evento', async () => {
    const m = montar();
    const token = await entrar(m);
    const ex = criarExtensao(m.deps);
    for (const conversa of [true, '', [11], '11abc', 0, -11]) {
      const res = resposta();
      await ex.sinal(pedido({ token, corpo: { conversa, tipo: 'agendou' } }), R(res));
      assert.equal(res.codigo, 404, JSON.stringify(conversa));
    }
    assert.deepEqual(m.sinais, []);
  });
  it('o cartão traz o estado dos botões', async () => {
    const m = montar();
    const token = await entrar(m);
    const res = resposta();
    await criarExtensao(m.deps).conversa(pedido({ token, corpo: { telefone: '5594984325883' } }), R(res));
    assert.deepEqual(res.corpo.sinais, { disponivel: true, modo: 'seco', lead_qualificado: null, agendou: null });
  });
});

describe('aviso de saúde (o WhatsApp Web mudou?)', () => {
  it('com token vale 204 e não devolve nada; sem token, 401', async () => {
    const m = montar();
    const token = await entrar(m);
    const ex = criarExtensao(m.deps);
    const ok = resposta();
    await ex.saude(pedido({ token, corpo: { motivo: 'sem_cabecalho' } }), R(ok));
    assert.equal(ok.codigo, 204);
    const sem = resposta();
    await ex.saude(pedido({ corpo: { motivo: 'sem_cabecalho' } }), R(sem));
    assert.equal(sem.codigo, 401);
  });
});

describe('administração dos tokens', () => {
  it('revogar por e-mail derruba o acesso da pessoa', async () => {
    const m = montar();
    const token = await entrar(m);
    const ex = criarExtensao(m.deps);
    const adm = resposta();
    await ex.revogarDoEmail({ ...pedido({ corpo: { email: 'ANA@clinica.com' } }), user: { email: 'joao@dd.com' } } as unknown as Request, R(adm));
    assert.equal(adm.corpo.revogados, 1);
    const res = resposta();
    await ex.eu(pedido({ token }), R(res));
    assert.equal(res.codigo, 401);
  });

  it('revogar por e-mail com a unidade digitada errada: 404 e NINGUÉM é revogado (não vira «todas as unidades»)', async () => {
    const m = montar();
    const token = await entrar(m);
    const ex = criarExtensao(m.deps);
    const adm = resposta();
    await ex.revogarDoEmail({ ...pedido({ corpo: { email: 'ana@clinica.com', unidade: 'clinica-aa' } }), user: { email: 'joao@dd.com' } } as unknown as Request, R(adm));
    assert.equal(adm.codigo, 404);
    const res = resposta();
    await ex.eu(pedido({ token }), R(res));
    assert.equal(res.codigo, 200);
  });

  it('revogar SEM e-mail e COM a unidade derruba as sessões da clínica toda (e só dela)', async () => {
    const m = montar();
    const a1 = await entrar(m, 'ana@clinica.com', 'clinica-a');
    const a2 = await entrar(m, 'suporte@dd.com', 'clinica-a', 'senha-do-painel', '10.4.4.4');
    const b = await entrar(m, 'suporte@dd.com', 'clinica-b', 'senha-do-painel', '10.5.5.5');
    const ex = criarExtensao(m.deps);
    const adm = resposta();
    await ex.revogarDoEmail({ ...pedido({ corpo: { unidade: 'clinica-a' } }), user: { email: 'joao@dd.com' } } as unknown as Request, R(adm));
    assert.equal(adm.corpo.revogados, 2);
    for (const t of [a1, a2]) {
      const r = resposta();
      await ex.eu(pedido({ token: t }), R(r));
      assert.equal(r.codigo, 401);
    }
    const rb = resposta();
    await ex.eu(pedido({ token: b }), R(rb));
    assert.equal(rb.codigo, 200);
    const semNada = resposta();
    await ex.revogarDoEmail({ ...pedido({ corpo: {} }), user: { email: 'joao@dd.com' } } as unknown as Request, R(semNada));
    assert.equal(semNada.codigo, 400);
  });

  it('a lista de tokens ativos não traz o hash', async () => {
    const m = montar();
    await entrar(m);
    const res = resposta();
    await criarExtensao(m.deps).listarTokens(pedido({ query: { unidade: 'clinica-a' } }), R(res));
    assert.equal(res.corpo.tokens.length, 1);
    assert.ok(!('tokenHash' in res.corpo.tokens[0]));
  });
});
