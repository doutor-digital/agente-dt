// Guarda da etapa no servidor (chave chatwoot-trava-etapa, 14/12/2026): o aviso do Chatwoot, a decisão, o seco, a volta com nota, o eco que não faz laço, a concorrência e o registro de quem gravou.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const G = await import('./chatwoot-etapa-guarda.js');
const M = await import('./chatwoot-etapa-marca.js');
const { chamar, criarContextoChatwoot } = await import('../mcp-remoto/chatwoot.js');
const { ETAPAS_DO_MOLDE, mapaDaColuna } = await import('./chatwoot-etapas.js');
const { _semearParaTeste } = await import('./automacoes-estado.js');

const CAIXAS = { 7: 'clinica-exemplo' } as const;
const TODAS = new Set(['etapa', 'data_consulta', 'hora_consulta', 'categoria_consulta', 'quem_agendou', 'qualificacao', 'retomar_em', 'ligacoes', 'motivo_nao_agendamento', 'motivo_nao_fechamento', 'valor_fechado', 'programa']);

beforeEach(() => { M.esquecerAsMarcas(); G.esquecerAsDefinicoes(); _semearParaTeste([]); });

/** O aviso `conversation_updated` como o Chatwoot manda (changed_attributes = lista de {chave: {previous_value, current_value}}). */
function aviso(o: { id?: number; inbox?: number; de?: Record<string, unknown> | null; para?: Record<string, unknown>; event?: string; labels?: string[]; changed?: unknown } = {}) {
  const para = o.para ?? { etapa: 'Agendado' };
  return {
    event: o.event ?? 'conversation_updated', id: o.id ?? 500, inbox_id: o.inbox ?? 7, labels: o.labels ?? [], custom_attributes: para,
    changed_attributes: o.changed !== undefined ? o.changed : [{ custom_attributes: { previous_value: o.de === undefined ? { etapa: 'Sofia qualifica' } : o.de, current_value: para } }],
  };
}

test('AVISO: etapa que mudou vira uma mudança (de, para, atributos de agora); qualquer outro aviso é null', () => {
  const m = G.mudancaDeEtapaDoAviso(aviso({ de: { etapa: 'Sofia qualifica', origem: 'x' }, para: { etapa: 'Agendado', data_consulta: '2026-12-20' } }), CAIXAS)!;
  assert.deepEqual({ ...m, atributos: { ...m.atributos } }, { conversa: 500, caixa: 7, slug: 'clinica-exemplo', de: 'Sofia qualifica', para: 'Agendado', atributos: { etapa: 'Agendado', data_consulta: '2026-12-20' } });
  // o formato em objeto (não lista) também vale
  assert.equal(G.mudancaDeEtapaDoAviso(aviso({ changed: { custom_attributes: { previous_value: { etapa: 'Frio' }, current_value: { etapa: 'Resgate' } } }, para: { etapa: 'Resgate' } }), CAIXAS)!.de, 'Frio');
  // sem etapa antes (nunca teve)
  assert.equal(G.mudancaDeEtapaDoAviso(aviso({ de: {} }), CAIXAS)!.de, '');
  assert.equal(G.mudancaDeEtapaDoAviso(aviso({ de: null }), CAIXAS)!.de, '');
  // não é mudança de etapa
  assert.equal(G.mudancaDeEtapaDoAviso(aviso({ de: { etapa: 'Agendado', a: 1 }, para: { etapa: 'Agendado', a: 2 } }), CAIXAS), null, 'outro campo mudou, a etapa não');
  assert.equal(G.mudancaDeEtapaDoAviso(aviso({ de: { etapa: 'agendado' }, para: { etapa: 'AGENDADO' } }), CAIXAS), null, 'só a caixa das letras');
  assert.equal(G.mudancaDeEtapaDoAviso(aviso({ changed: null }), CAIXAS), null, 'aviso sem changed_attributes');
  assert.equal(G.mudancaDeEtapaDoAviso(aviso({ changed: [{ status: { previous_value: 'open', current_value: 'resolved' } }] }), CAIXAS), null, 'só o status mudou');
  assert.equal(G.mudancaDeEtapaDoAviso(aviso({ para: { origem: 'x' }, de: { origem: 'y' } }), CAIXAS), null, 'a etapa nem existe');
  assert.equal(G.mudancaDeEtapaDoAviso(aviso({ para: { etapa: '  ' }, de: { etapa: 'Frio' } }), CAIXAS), null, 'etapa de agora vazia: não vira «desfazer»');
  assert.equal(G.mudancaDeEtapaDoAviso(aviso({ event: 'message_created' }), CAIXAS), null);
  assert.equal(G.mudancaDeEtapaDoAviso(aviso({ inbox: 99 }), CAIXAS), null, 'caixa fora da chave');
  assert.equal(G.mudancaDeEtapaDoAviso(aviso({ id: 0 }), CAIXAS), null);
  assert.equal(G.mudancaDeEtapaDoAviso(aviso({ labels: ['historico'] }), CAIXAS), null, 'conversa do histórico fica de fora');
  assert.equal(G.mudancaDeEtapaDoAviso(null, CAIXAS), null);
});

test('DECISÃO: do sistema e etapa sem exigência passam; em regra passa; sem definições não segura; sem etapa anterior não desfaz; senão desfaz com a nota', () => {
  const mapa = ETAPAS_DO_MOLDE;
  const base = { mapa, tem: (c: string) => TODAS.has(c), doSistema: false, atributos: { etapa: 'Agendado' } as Record<string, unknown> };
  assert.deepEqual(G.decidir({ de: 'Frio', para: 'Agendado' }, { ...base, doSistema: true }), { acao: 'ignorar', motivo: 'do-sistema' });
  for (const p of ['Novo lead', 'Sofia qualifica', 'Compareceu']) assert.deepEqual(G.decidir({ de: 'Frio', para: p }, base), { acao: 'ignorar', motivo: 'sem-exigencia' }, p);
  assert.deepEqual(G.decidir({ de: 'Frio', para: 'Agendado' }, { ...base, tem: null }), { acao: 'ignorar', motivo: 'sem-definicoes' });
  const completo = { etapa: 'Agendado', data_consulta: '2026-12-20', hora_consulta: '14:30', categoria_consulta: 'Avaliação', quem_agendou: 'Ana' };
  assert.deepEqual(G.decidir({ de: 'Frio', para: 'Agendado' }, { ...base, atributos: completo }), { acao: 'ignorar', motivo: 'em-regra' });
  const d = G.decidir({ de: 'Sofia qualifica', para: 'Agendado' }, { ...base, atributos: { etapa: 'Agendado', data_consulta: '2026-12-20' } });
  assert.deepEqual(d, { acao: 'desfazer', voltarPara: 'Sofia qualifica', falta: ['hora_consulta', 'categoria_consulta', 'quem_agendou'], nota: 'Etapa mantida em Sofia qualifica. Para mudar para Agendado, preencha: Hora da consulta, Categoria, Quem agendou.' });
  assert.deepEqual(G.decidir({ de: '', para: 'Agendado' }, base), { acao: 'sem-anterior', falta: ['data_consulta', 'hora_consulta', 'categoria_consulta', 'quem_agendou'] }, 'sem etapa antes: não volta para vazio');
  // Perdido: o motivo de exceção passa sem ligações; o outro volta pedindo as ligações
  assert.equal(G.decidir({ de: 'Resgate', para: 'Perdido' }, { ...base, atributos: { etapa: 'Perdido', motivo_nao_agendamento: 'Não perturbar' } }).acao, 'ignorar');
  const p = G.decidir({ de: 'Resgate', para: 'Perdido' }, { ...base, atributos: { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse', ligacoes: 1 } });
  assert.deepEqual(p.acao === 'desfazer' && p.falta, ['ligacoes']);
});

test('DECISÃO: a conta pode dar outro NOME à etapa; vale o papel (e a nota fala o nome que a conta usa); campo que a conta não tem não é exigido', () => {
  const mapa = mapaDaColuna({
    comercial: [{ papel: 'Novo lead', nome: 'Entrada' }, { papel: 'Sofia qualifica', nome: 'Qualificando' }, { papel: 'Agendado', nome: 'Marcou' }, { papel: 'Fechou', nome: 'Fechado' }, { papel: 'Perdido', nome: 'Descartado' }, { papel: 'Faltou', nome: 'Faltou' }],
    tratamento: [{ papel: 'Em tratamento', nome: 'Em tratamento' }, { papel: 'Alta', nome: 'Alta' }],
  })!;
  assert.ok(mapa, 'o mapa de exemplo é válido');
  const base = { mapa, tem: (c: string) => TODAS.has(c) && c !== 'quem_agendou', doSistema: false, atributos: { etapa: 'Marcou', data_consulta: '2026-12-20' } as Record<string, unknown> };
  const d = G.decidir({ de: 'Qualificando', para: 'Marcou' }, base);
  assert.deepEqual(d.acao === 'desfazer' && d.falta, ['hora_consulta', 'categoria_consulta'], 'Marcou = papel Agendado; «quem_agendou» a conta não tem');
  assert.equal(d.acao === 'desfazer' && d.nota, 'Etapa mantida em Qualificando. Para mudar para Marcou, preencha: Hora da consulta, Categoria.');
  assert.deepEqual(G.decidir({ de: 'Marcou', para: 'Faltou' }, base), { acao: 'ignorar', motivo: 'sem-exigencia' }, 'papel sem exigência');
  assert.equal(G.decidir({ de: 'Marcou', para: 'Descartado' }, { ...base, atributos: { etapa: 'Descartado' } }).acao, 'desfazer', 'Descartado = Perdido');
});

// ── a guarda aplicada, com portas de mentira ──────────────────────────────────────────────────────
type Chamada = string;
function portas(o: { atributos?: Record<string, unknown>; defs?: ReadonlySet<string> | null; falhaGravar?: boolean; falhaNota?: boolean; segurar?: Promise<void>; agora?: () => number } = {}) {
  const chamadas: Chamada[] = []; const gravou: Array<Record<string, unknown>> = []; const notas: string[] = [];
  let atuais: Record<string, unknown> | null = o.atributos === undefined ? { etapa: 'Agendado' } : o.atributos as Record<string, unknown> | null;
  const p: import('./chatwoot-etapa-guarda.js').PortasDaGuarda = {
    conta: 1, mapa: ETAPAS_DO_MOLDE, agora: o.agora,
    async definicoes() { chamadas.push('definicoes'); return o.defs === undefined ? TODAS : o.defs; },
    async conversa() { chamadas.push('conversa'); if (o.segurar) await o.segurar; return { custom_attributes: atuais === null ? null : { ...atuais } }; },
    async gravarAtributos(_id, a) { chamadas.push('gravar'); if (o.falhaGravar) throw new Error('rede'); gravou.push({ ...a }); atuais = { ...a }; },
    async nota(_id, t) { chamadas.push('nota'); if (o.falhaNota) throw new Error('rede'); notas.push(t); },
  };
  return { p, chamadas, gravou, notas, troca: (a: Record<string, unknown>) => { atuais = a; } };
}
const mud = (o: Partial<import('./chatwoot-etapa-guarda.js').MudancaDeEtapa> = {}): import('./chatwoot-etapa-guarda.js').MudancaDeEtapa => ({ conversa: 500, caixa: 7, slug: 'clinica-exemplo', de: 'Sofia qualifica', para: 'Agendado', atributos: { etapa: 'Agendado' }, ...o });

test('SECO: decide e só registra; não grava a etapa nem a nota (mas lê a conversa e as definições)', async () => {
  const c = portas({ atributos: { etapa: 'Agendado', data_consulta: '2026-12-20' } });
  assert.equal(await G.aplicarGuarda(mud(), 'seco', c.p, G.novaMemoriaDaGuarda()), 'seco');
  assert.deepEqual(c.chamadas, ['definicoes', 'conversa']); assert.deepEqual(c.gravou, []); assert.deepEqual(c.notas, []);
});

test('LIGADO: volta a etapa de antes com os atributos que estão AGORA e deixa a nota; a nota só depois da volta', async () => {
  const c = portas({ atributos: { etapa: 'Agendado', data_consulta: '2026-12-20', origem: 'Google' } });
  assert.equal(await G.aplicarGuarda(mud(), 'ligado', c.p, G.novaMemoriaDaGuarda()), 'desfeito');
  assert.deepEqual(c.gravou, [{ etapa: 'Sofia qualifica', data_consulta: '2026-12-20', origem: 'Google' }], 'o objeto inteiro, só com a etapa trocada');
  assert.deepEqual(c.notas, ['Etapa mantida em Sofia qualifica. Para mudar para Agendado, preencha: Hora da consulta, Categoria, Quem agendou.']);
  assert.deepEqual(c.chamadas, ['definicoes', 'conversa', 'gravar', 'nota']);
});

test('LIGADO: a nota que falha não desfaz a volta; a volta que falha não deixa nota', async () => {
  const a = portas({ falhaNota: true });
  assert.equal(await G.aplicarGuarda(mud(), 'ligado', a.p, G.novaMemoriaDaGuarda()), 'desfeito'); assert.equal(a.gravou.length, 1);
  const b = portas({ falhaGravar: true });
  assert.equal(await G.aplicarGuarda(mud(), 'ligado', b.p, G.novaMemoriaDaGuarda()), 'falhou'); assert.deepEqual(b.notas, []);
});

test('NÃO MEXE: dado completo, etapa que não exige, gravada pelo sistema, sem definições, sem etapa anterior, conversa que mudou de novo, ou o dado preenchido no meio do caminho', async () => {
  const completo = { etapa: 'Agendado', data_consulta: '2026-12-20', hora_consulta: '14:30', categoria_consulta: 'Avaliação', quem_agendou: 'Ana' };
  const em = portas({ atributos: completo });
  assert.equal(await G.aplicarGuarda(mud({ atributos: completo }), 'ligado', em.p, G.novaMemoriaDaGuarda()), 'em-regra'); assert.deepEqual(em.gravou, []);
  const sem = portas({ atributos: { etapa: 'Compareceu' } });
  assert.equal(await G.aplicarGuarda(mud({ para: 'Compareceu' }), 'ligado', sem.p, G.novaMemoriaDaGuarda()), 'ignorado'); assert.deepEqual(sem.chamadas, [], 'etapa sem exigência: nenhuma leitura de rede');
  M.marcarEtapaDoSistema(1, 500, 'Agendado');
  const sis = portas();
  assert.equal(await G.aplicarGuarda(mud(), 'ligado', sis.p, G.novaMemoriaDaGuarda()), 'ignorado'); assert.deepEqual(sis.chamadas, [], 'gravada pelo nosso código: nenhuma leitura de rede');
  M.esquecerAsMarcas();
  const nd = portas({ defs: null });
  assert.equal(await G.aplicarGuarda(mud(), 'ligado', nd.p, G.novaMemoriaDaGuarda()), 'ignorado'); assert.deepEqual(nd.gravou, []);
  const sa = portas();
  assert.equal(await G.aplicarGuarda(mud({ de: '' }), 'ligado', sa.p, G.novaMemoriaDaGuarda()), 'sem-anterior'); assert.deepEqual(sa.gravou, [], 'não volta para vazio'); assert.deepEqual(sa.notas, []);
  const mu = portas({ atributos: { etapa: 'Confirmado' } });
  assert.equal(await G.aplicarGuarda(mud(), 'ligado', mu.p, G.novaMemoriaDaGuarda()), 'mudou-de-novo'); assert.deepEqual(mu.gravou, [], 'o aviso é velho: a conversa já está em outra etapa');
  const pr = portas({ atributos: completo });
  assert.equal(await G.aplicarGuarda(mud({ atributos: { etapa: 'Agendado' } }), 'ligado', pr.p, G.novaMemoriaDaGuarda()), 'em-regra', 'o aviso dizia que faltava, mas a leitura de agora tem tudo'); assert.deepEqual(pr.gravou, []);
  const sc = portas({ atributos: null as unknown as Record<string, unknown> });
  assert.equal(await G.aplicarGuarda(mud(), 'ligado', sc.p, G.novaMemoriaDaGuarda()), 'falhou', 'conversa que não veio: não decide'); assert.deepEqual(sc.gravou, []);
});

test('CONCORRÊNCIA: uma conversa por vez; o aviso que chega com a conversa ocupada fica guardado (só o último) e é conferido depois; outra conversa não espera', async () => {
  let soltar!: () => void; const porta = new Promise<void>((ok) => { soltar = ok; });
  const c = portas({ segurar: porta, atributos: { etapa: 'Agendado' } });
  const mem = G.novaMemoriaDaGuarda();
  const primeira = G.aplicarGuarda(mud(), 'ligado', c.p, mem);
  await new Promise((r) => setImmediate(r));
  assert.equal(await G.aplicarGuarda(mud({ para: 'Confirmado', de: 'Agendado' }), 'ligado', c.p, mem), 'ocupado');
  assert.equal(await G.aplicarGuarda(mud({ para: 'Fechou', de: 'Confirmado' }), 'ligado', c.p, mem), 'ocupado', 'só o último fica guardado');
  assert.equal(mem.pendentes.size, 1);
  // outra conversa na mesma memória segue sem esperar
  const outra = portas({ atributos: { etapa: 'Agendado' } });
  assert.equal(await G.aplicarGuarda(mud({ conversa: 501 }), 'seco', outra.p, mem), 'seco');
  c.troca({ etapa: 'Fechou' }); soltar();
  const r = await primeira;
  // a 1ª conferência lê a conversa já em Fechou (o aviso dela era velho: não faz nada); a guardada, do último aviso, vê Fechou sem valor nem programa e volta para a etapa de antes DELA
  assert.equal(r, 'desfeito', 'o resultado final é o da última conferência');
  assert.deepEqual(c.gravou.map((g) => g.etapa), ['Confirmado']);
  assert.equal(mem.pendentes.size, 0); assert.equal(mem.ocupadas.size, 0, 'a trava solta');
});

test('CONCORRÊNCIA: erro dentro da conferência solta a trava (a conversa não fica presa)', async () => {
  const mem = G.novaMemoriaDaGuarda();
  const ruim: import('./chatwoot-etapa-guarda.js').PortasDaGuarda = { ...portas().p, async definicoes() { throw new Error('rede'); } };
  assert.equal(await G.aplicarGuarda(mud(), 'ligado', ruim, mem), 'falhou'); assert.equal(mem.ocupadas.size, 0);
  assert.equal(await G.aplicarGuarda(mud(), 'seco', portas().p, mem), 'seco', 'depois do erro a conversa volta a ser conferida');
});

// ── quem gravou: o registro e o gancho em `chamar` ───────────────────────────────────────────────
test('MARCA: a etapa gravada pelo nosso código vale 3 min (sem ligar para acento e caixa); uma lista por conversa; outra conversa e outra conta não herdam', () => {
  const t0 = 1_000_000;
  M.marcarEtapaDoSistema(1, 500, 'Pós-consulta', t0);
  assert.equal(M.etapaFoiDoSistema(1, 500, 'POS-CONSULTA', t0 + 1000), true);
  assert.equal(M.etapaFoiDoSistema(1, 500, 'Agendado', t0 + 1000), false, 'outra etapa');
  assert.equal(M.etapaFoiDoSistema(1, 501, 'Pós-consulta', t0 + 1000), false, 'outra conversa');
  assert.equal(M.etapaFoiDoSistema(2, 500, 'Pós-consulta', t0 + 1000), false, 'outra conta (o id da conversa é por conta)');
  assert.equal(M.etapaFoiDoSistema(1, 500, 'Pós-consulta', t0 + M.VALIDADE_MS + 1), false, 'depois de 3 min vale a pessoa');
  M.marcarEtapaDoSistema(1, 500, 'Agendado', t0 + 10); M.marcarEtapaDoSistema(1, 500, 'Fechou', t0 + 20);
  assert.ok(M.etapaFoiDoSistema(1, 500, 'Agendado', t0 + 100) && M.etapaFoiDoSistema(1, 500, 'Fechou', t0 + 100) && M.etapaFoiDoSistema(1, 500, 'Pós-consulta', t0 + 100), 'duas gravações seguidas: o eco da primeira, que chega depois, também é do sistema');
  M.marcarEtapaDoSistema(1, 600, '   ', t0); assert.equal(M.etapaFoiDoSistema(1, 600, '', t0), false, 'etapa vazia não marca');
});

test('MARCA: o registro não cresce sem fim', () => {
  M.esquecerAsMarcas();
  for (let i = 1; i <= 6000; i++) M.marcarEtapaDoSistema(1, i, 'Agendado', 5);
  assert.ok(M.quantasMarcas() <= 5000, `ficou com ${M.quantasMarcas()}`);
  M.marcarEtapaDoSistema(1, 7000, 'Agendado', 5); assert.ok(M.etapaFoiDoSistema(1, 7000, 'Agendado', 6), 'a gravação nova sempre fica');
});

function contexto(chamadas: Array<{ metodo: string; url: string; corpo: unknown }>) {
  return criarContextoChatwoot({ url: 'https://crm.exemplo.test', conta: 1, token: 'token-falso' }, {
    fetch: (async (url: string, init?: RequestInit) => { chamadas.push({ metodo: String(init?.method), url: String(url), corpo: init?.body ? JSON.parse(String(init.body)) : undefined }); return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } }); }) as unknown as typeof fetch,
  });
}

test('GANCHO em chamar: toda gravação de etapa do nosso código é anotada ANTES de sair; a de uma PESSOA (sessão) ou do quadro do funil não; leitura e outros campos não', async () => {
  const feitas: Array<{ metodo: string; url: string; corpo: unknown }> = []; const ctx = contexto(feitas);
  const grava = (corpo: unknown, o: Record<string, unknown> = {}, caminho = 'conversations/500/custom_attributes', metodo: 'POST' | 'GET' = 'POST') => chamar(ctx, metodo, caminho, { corpo, ...o });
  await grava({ custom_attributes: { etapa: 'Agendado' } });
  assert.equal(M.etapaFoiDoSistema(1, 500, 'Agendado'), true, 'o código gravou: é do sistema');
  M.esquecerAsMarcas();
  await grava({ custom_attributes: { etapa: 'Fechou' } }, { sessao: { token: 't', client: 'c', uid: 'u' } });
  await grava({ custom_attributes: { etapa: 'Fechou' } }, { origem: 'funil' });
  await grava({ custom_attributes: { programa: 'x' } });
  await grava({ custom_attributes: { etapa: 'Fechou' } }, {}, 'conversations/500/custom_attributes', 'GET');
  await grava({ custom_attributes: { etapa: 'Fechou' } }, {}, 'conversations/500/labels');
  await grava({ custom_attributes: { etapa: 'Fechou' } }, {}, 'contacts/500/custom_attributes');
  assert.equal(M.quantasMarcas(), 0, 'nada disso é anotado');
  // a conta vem do contexto, não do corpo
  const ctx2 = criarContextoChatwoot({ url: 'https://crm.exemplo.test', conta: 4, token: 'token-falso' }, { fetch: (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch });
  await chamar(ctx2, 'POST', 'conversations/500/custom_attributes', { corpo: { custom_attributes: { etapa: 'Agendado' } } });
  assert.ok(M.etapaFoiDoSistema(4, 500, 'Agendado') && !M.etapaFoiDoSistema(1, 500, 'Agendado'));
});

test('SEM LAÇO: a volta da guarda é uma gravação nossa; o aviso que ela mesma provoca é ignorado e não gera outra volta nem outra nota', async () => {
  _semearParaTeste([{ slug: 'clinica-exemplo', automacao: G.ID_TRAVA_ETAPA, estado: 'ligado' }]);
  const feitas: Array<{ metodo: string; url: string; corpo: unknown }> = [];
  let atuais: Record<string, unknown> = { etapa: 'Agendado', data_consulta: '2026-12-20' };
  const ctx = criarContextoChatwoot({ url: 'https://crm.exemplo.test', conta: 1, token: 'token-falso' }, {
    fetch: (async (url: string, init?: RequestInit) => {
      const corpo = init?.body ? JSON.parse(String(init.body)) : undefined; feitas.push({ metodo: String(init?.method), url: String(url), corpo });
      const u = String(url);
      if (u.includes('custom_attribute_definitions')) return new Response(JSON.stringify([...TODAS].map((attribute_key) => ({ attribute_key }))), { status: 200 });
      if (init?.method === 'POST' && u.endsWith('/custom_attributes')) atuais = corpo.custom_attributes;
      return new Response(JSON.stringify(u.includes('/conversations/500') && init?.method === 'GET' ? { custom_attributes: atuais } : {}), { status: 200 });
    }) as unknown as typeof fetch,
  });
  const d = { caixas: CAIXAS, contexto: () => ctx, mem: G.novaMemoriaDaGuarda() };
  const equipe = aviso({ de: { etapa: 'Sofia qualifica' }, para: { etapa: 'Agendado', data_consulta: '2026-12-20' } });
  assert.equal(await G.naGuardaDeEtapa(equipe, 1, d), 'desfeito');
  assert.equal(atuais.etapa, 'Sofia qualifica', 'a etapa voltou');
  const escritas = () => feitas.filter((f) => f.metodo === 'POST').length;
  assert.equal(escritas(), 2, 'uma volta e uma nota');
  // o eco da volta: Agendado → Sofia qualifica (nada exige) — e, ainda que exigisse, é nosso
  assert.equal(await G.naGuardaDeEtapa(aviso({ de: { etapa: 'Agendado' }, para: { etapa: 'Sofia qualifica' } }), 1, d), 'ignorado');
  // e o eco da volta para uma etapa que EXIGE (Resgate → Perdido na hora): a própria volta é nossa, não da equipe
  M.esquecerAsMarcas(); atuais = { etapa: 'Resgate' };
  const volta = aviso({ de: { etapa: 'Perdido' }, para: { etapa: 'Resgate' } });
  await chamar(ctx, 'POST', 'conversations/500/custom_attributes', { corpo: { custom_attributes: { etapa: 'Resgate' } } }); // o que a guarda grava ao voltar para Resgate
  const antes = escritas();
  assert.equal(await G.naGuardaDeEtapa(volta, 1, d), 'ignorado', 'o eco da volta para uma etapa que exige é ignorado');
  assert.equal(escritas(), antes, 'nenhuma escrita nova');
});

test('CHAVE: desligada não faz nada (nem rede); seco decide sem gravar; ligado desfaz; caixa fora da lista da chave não vale; sem contexto da conta não faz nada', async () => {
  const feitas: Array<{ metodo: string; url: string; corpo: unknown }> = [];
  let atuais: Record<string, unknown> = { etapa: 'Agendado' };
  const ctx = criarContextoChatwoot({ url: 'https://crm.exemplo.test', conta: 1, token: 'token-falso' }, {
    fetch: (async (url: string, init?: RequestInit) => {
      feitas.push({ metodo: String(init?.method), url: String(url), corpo: init?.body ? JSON.parse(String(init.body)) : undefined });
      const u = String(url);
      return new Response(JSON.stringify(u.includes('custom_attribute_definitions') ? [...TODAS].map((attribute_key) => ({ attribute_key })) : init?.method === 'GET' ? { custom_attributes: atuais } : {}), { status: 200 });
    }) as unknown as typeof fetch,
  });
  const d = () => ({ caixas: CAIXAS, contexto: () => ctx, mem: G.novaMemoriaDaGuarda() });
  const av = aviso();
  assert.equal(await G.naGuardaDeEtapa(av, 1, d()), null, 'sem linha na tela: desligada'); assert.equal(feitas.length, 0, 'nenhuma chamada de rede');
  _semearParaTeste([{ slug: 'clinica-exemplo', automacao: G.ID_TRAVA_ETAPA, estado: 'seco' }]); G.esquecerAsDefinicoes();
  assert.equal(await G.naGuardaDeEtapa(av, 1, d()), 'seco'); assert.equal(feitas.filter((f) => f.metodo === 'POST').length, 0, 'seco não escreve');
  _semearParaTeste([{ slug: 'clinica-exemplo', automacao: G.ID_TRAVA_ETAPA, estado: 'ligado' }]);
  assert.equal(await G.naGuardaDeEtapa(av, 1, d()), 'desfeito'); assert.equal(feitas.filter((f) => f.metodo === 'POST').length, 2);
  assert.equal(await G.naGuardaDeEtapa(aviso({ inbox: 99 }), 1, d()), null, 'caixa que a chave não cobre');
  assert.equal(await G.naGuardaDeEtapa(av, 1, { caixas: CAIXAS, contexto: () => null }), null, 'sem contexto da conta');
  assert.equal(await G.naGuardaDeEtapa({ lixo: true }, 1, d()), null);
  assert.equal(G.estadoDaTravaDeEtapa('clinica-exemplo', 99, CAIXAS), 'desligado');
});

test('FREIO: depois de 3 voltas na mesma conversa em 10 min a guarda para de voltar (e avisa); passada a janela volta a valer; outra conversa não é afetada', async () => {
  const mem = G.novaMemoriaDaGuarda(); let agora = 5_000_000;
  const c = portas({ agora: () => agora });
  const volta = (o: Partial<import('./chatwoot-etapa-guarda.js').MudancaDeEtapa> = {}) => { c.troca({ etapa: 'Agendado' }); return G.aplicarGuarda(mud(o), 'ligado', c.p, mem); };
  for (let i = 0; i < G.MAXIMO_DE_VOLTAS; i++) { assert.equal(await volta(), 'desfeito', `volta ${i + 1}`); agora += 1000; }
  assert.equal(await volta(), 'freado', 'a 4ª em poucos minutos não volta');
  assert.equal(c.gravou.length, G.MAXIMO_DE_VOLTAS, 'nada novo foi gravado');
  assert.equal(await volta({ conversa: 501 }), 'desfeito', 'outra conversa segue');
  agora += G.JANELA_DAS_VOLTAS_MS + 1;
  assert.equal(await volta(), 'desfeito', 'passada a janela, volta a valer');
  // o seco não gasta o freio (não volta nada)
  const s = G.novaMemoriaDaGuarda(); const cs = portas({ agora: () => agora });
  for (let i = 0; i < 6; i++) assert.equal(await G.aplicarGuarda(mud(), 'seco', cs.p, s), 'seco');
});

test('FREIO DA CONTA: 20 voltas em 10 min na conta (importação em massa) e a guarda para, mesmo em conversas diferentes; outra conta e o seco não contam', async () => {
  const mem = G.novaMemoriaDaGuarda(); let agora = 9_000_000;
  const c = portas({ agora: () => agora });
  for (let i = 0; i < G.MAXIMO_DE_VOLTAS_POR_CONTA; i++) { c.troca({ etapa: 'Agendado' }); assert.equal(await G.aplicarGuarda(mud({ conversa: 1000 + i }), 'ligado', c.p, mem), 'desfeito', `volta ${i + 1}`); agora += 100; }
  c.troca({ etapa: 'Agendado' });
  assert.equal(await G.aplicarGuarda(mud({ conversa: 2000 }), 'ligado', c.p, mem), 'freado', 'a 21ª, em outra conversa, não volta');
  assert.equal(c.gravou.length, G.MAXIMO_DE_VOLTAS_POR_CONTA);
  const outra = { ...portas({ agora: () => agora }).p, conta: 2 };
  assert.equal(await G.aplicarGuarda(mud({ conversa: 2000 }), 'ligado', outra, mem), 'desfeito', 'outra conta segue');
  agora += G.JANELA_DAS_VOLTAS_MS + 1;
  assert.equal(await G.aplicarGuarda(mud({ conversa: 2001 }), 'ligado', c.p, mem), 'desfeito', 'passada a janela volta a valer');
});
