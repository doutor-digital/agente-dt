// Guarda da etapa no servidor (chave chatwoot-trava-etapa, 14/12/2026): o aviso do Chatwoot, a decisão, o seco, a volta com nota, o eco que não faz laço, a concorrência e o registro de quem gravou.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://u:p@localhost:5432/x';
process.env.SESSION_JWT_SECRET ??= 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

const G = await import('./chatwoot-etapa-guarda.js');
const { chamar, criarContextoChatwoot } = await import('../mcp-remoto/chatwoot.js');
const { ETAPAS_DO_MOLDE, mapaDaColuna } = await import('./chatwoot-etapas.js');
const { _semearParaTeste } = await import('./automacoes-estado.js');

const CAIXAS = { 7: 'clinica-exemplo' } as const;
const TODAS = new Set(['etapa', 'data_consulta', 'hora_consulta', 'categoria_consulta', 'quem_agendou', 'qualificacao', 'retomar_em', 'ligacoes', 'motivo_nao_agendamento', 'motivo_nao_fechamento', 'valor_fechado', 'programa']);

beforeEach(() => { G.esquecerAsDefinicoes(); _semearParaTeste([]); });

/** O aviso `conversation_updated` como o Chatwoot manda (changed_attributes = lista de {chave: {previous_value, current_value}}). */
function aviso(o: { id?: number; inbox?: number; de?: Record<string, unknown> | null; para?: Record<string, unknown>; event?: string; labels?: string[]; changed?: unknown; updatedAt?: number } = {}) {
  const para = o.para ?? { etapa: 'Agendado' };
  return {
    ...(o.updatedAt !== undefined ? { updated_at: o.updatedAt } : {}),
    event: o.event ?? 'conversation_updated', id: o.id ?? 500, inbox_id: o.inbox ?? 7, labels: o.labels ?? [], custom_attributes: para,
    changed_attributes: o.changed !== undefined ? o.changed : [{ custom_attributes: { previous_value: o.de === undefined ? { etapa: 'Sofia qualifica' } : o.de, current_value: para } }],
  };
}

test('AVISO: etapa que mudou vira uma mudança (de, para, atributos de agora); qualquer outro aviso é null', () => {
  const m = G.mudancaDeEtapaDoAviso(aviso({ de: { etapa: 'Sofia qualifica', origem: 'x' }, para: { etapa: 'Agendado', data_consulta: '2026-12-20' } }), CAIXAS)!;
  assert.deepEqual({ ...m, atributos: { ...m.atributos }, atributosAntes: { ...m.atributosAntes } }, { conversa: 500, caixa: 7, slug: 'clinica-exemplo', de: 'Sofia qualifica', para: 'Agendado', atributos: { etapa: 'Agendado', data_consulta: '2026-12-20' }, atributosAntes: { etapa: 'Sofia qualifica', origem: 'x' }, doSistema: false });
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
const mud = (o: Partial<import('./chatwoot-etapa-guarda.js').MudancaDeEtapa> = {}): import('./chatwoot-etapa-guarda.js').MudancaDeEtapa => ({ conversa: 500, caixa: 7, slug: 'clinica-exemplo', de: 'Sofia qualifica', para: 'Agendado', atributos: { etapa: 'Agendado' }, atributosAntes: { etapa: o.de ?? 'Sofia qualifica' }, doSistema: false, ...o });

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
  const sis = portas();
  assert.equal(await G.aplicarGuarda(mud({ doSistema: true }), 'ligado', sis.p, G.novaMemoriaDaGuarda()), 'ignorado'); assert.deepEqual(sis.chamadas, [], 'gravada pelo nosso código: nenhuma leitura de rede');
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

test('CONCORRÊNCIA: uma conversa por vez; os avisos que chegam com a conversa ocupada ficam guardados EM ORDEM e são conferidos depois; outra conversa não espera', async () => {
  let soltar!: () => void; const porta = new Promise<void>((ok) => { soltar = ok; });
  const c = portas({ segurar: porta, atributos: { etapa: 'Agendado' } });
  const mem = G.novaMemoriaDaGuarda();
  const primeira = G.aplicarGuarda(mud(), 'ligado', c.p, mem);
  await new Promise((r) => setImmediate(r));
  assert.equal(await G.aplicarGuarda(mud({ para: 'Confirmado', de: 'Agendado' }), 'ligado', c.p, mem), 'ocupado');
  assert.equal(await G.aplicarGuarda(mud({ para: 'Fechou', de: 'Confirmado' }), 'ligado', c.p, mem), 'ocupado');
  assert.equal(mem.pendentes.get('1:500')!.length, 2, 'os dois ficam na fila, em ordem');
  // outra conversa na mesma memória segue sem esperar
  const outra = portas({ atributos: { etapa: 'Agendado' } });
  assert.equal(await G.aplicarGuarda(mud({ conversa: 501 }), 'seco', outra.p, mem), 'seco');
  c.troca({ etapa: 'Fechou' }); soltar();
  const r = await primeira;
  // as duas primeiras leem a conversa já em Fechou (avisos velhos, os dois sem os dados: a cadeia guarda o «de» da PRIMEIRA); a última vê Fechou sem valor nem programa e volta para a etapa de antes da primeira
  assert.equal(r, 'desfeito', 'o resultado final é o da última conferência');
  assert.deepEqual(c.gravou.map((g) => g.etapa), ['Sofia qualifica'], 'volta para antes da PRIMEIRA mudança, nunca para a do meio');
  assert.equal(mem.pendentes.size, 0); assert.equal(mem.ocupadas.size, 0, 'a trava solta');
});

test('CONCORRÊNCIA: erro dentro da conferência solta a trava (a conversa não fica presa)', async () => {
  const mem = G.novaMemoriaDaGuarda();
  const ruim: import('./chatwoot-etapa-guarda.js').PortasDaGuarda = { ...portas().p, async definicoes() { throw new Error('rede'); } };
  assert.equal(await G.aplicarGuarda(mud(), 'ligado', ruim, mem), 'falhou'); assert.equal(mem.ocupadas.size, 0);
  assert.equal(await G.aplicarGuarda(mud(), 'seco', portas().p, mem), 'seco', 'depois do erro a conversa volta a ser conferida');
});

// ── quem gravou: a marca DURÁVEL no mesmo POST (`etapa_origem`) e o gancho em `chamar` ────────────────
const AGORA = 1_800_000_000_000; const EPOCH = Math.floor(AGORA / 1000);
const origem = (segundos: number, quem = 'sofia', sufixo = 'a1b2c3') => `sistema:${quem}:${segundos * 1000}-${sufixo}`;

test('ORIGEM: sistema = a `etapa_origem` mudou junto com a etapa NO MESMO aviso, para um valor recente; mudou só a etapa = equipe; valor velho, igual ao de antes ou em outro formato = equipe', () => {
  const av = (de: Record<string, unknown>, para: Record<string, unknown>) => G.mudancaDeEtapaDoAviso(aviso({ de, para }), CAIXAS, AGORA)!;
  assert.equal(av({ etapa: 'Frio' }, { etapa: 'Agendado', etapa_origem: origem(EPOCH - 3) }).doSistema, true, 'gravação do código');
  assert.equal(av({ etapa: 'Frio', etapa_origem: origem(EPOCH - 3600) }, { etapa: 'Agendado', etapa_origem: origem(EPOCH - 2) }).doSistema, true, 'a marca nova troca a velha');
  assert.equal(av({ etapa: 'Frio' }, { etapa: 'Agendado' }).doSistema, false, 'só a etapa mudou: equipe');
  assert.equal(av({ etapa: 'Frio', etapa_origem: origem(EPOCH - 3600) }, { etapa: 'Agendado', etapa_origem: origem(EPOCH - 3600) }).doSistema, false, 'a tela da pessoa devolve a marca velha, igual: equipe');
  assert.equal(av({ etapa: 'Frio', etapa_origem: origem(EPOCH - 10) }, { etapa: 'Agendado', etapa_origem: origem(EPOCH - 3600) }).doSistema, false, 'tela desatualizada que troca a marca por uma VELHA: equipe');
  assert.equal(av({ etapa: 'Frio' }, { etapa: 'Agendado', etapa_origem: origem(EPOCH - 700) }).doSistema, false, 'sem a hora da escrita no aviso a janela é de 10 min: 700 s atrás não vale');
  assert.equal(av({ etapa: 'Frio', etapa_origem: origem(EPOCH - 5) }, { etapa: 'Agendado', etapa_origem: origem(EPOCH - 40) }).doSistema, false, 'tela desatualizada devolve uma marca de 40 s atrás, MAIS VELHA que a de antes: equipe (mesmo dentro dos 2 min)');
  assert.equal(av({ etapa: 'Frio', etapa_origem: origem(EPOCH - 40) }, { etapa: 'Agendado', etapa_origem: origem(EPOCH - 5) }).doSistema, true, 'a marca nova é mais nova que a de antes: sistema');
  assert.equal(av({ etapa: 'Frio' }, { etapa: 'Agendado', etapa_origem: origem(EPOCH + 600) }).doSistema, false, 'marca do futuro: não vale');
  assert.equal(av({ etapa: 'Frio' }, { etapa: 'Agendado', etapa_origem: 'sistema:sofia' }).doSistema, false);
  assert.equal(av({ etapa: 'Frio' }, { etapa: 'Agendado', etapa_origem: 'pessoa:ana:' + EPOCH }).doSistema, false, 'só «sistema:» conta');
  assert.equal(G.origemEhDoSistema(origem(EPOCH, 'regua'), { agora: AGORA }), true); assert.equal(G.origemEhDoSistema(42, { agora: AGORA }), false); assert.equal(G.origemEhDoSistema(undefined, { agora: AGORA }), false);
  assert.equal(G.origemEhDoSistema(`sistema:sofia:${EPOCH}`, { agora: AGORA }), false, 'o formato antigo (segundos, sem sufixo) não vale');
});

test('ORIGEM: a marca vem do próprio aviso, não de memória do processo: dois contêineres, ou um que acabou de subir, decidem igual', async () => {
  // o contêiner A gravou; o aviso cai no B (memória nova, nada anotado): B enxerga a marca no aviso e ignora
  const B = G.novaMemoriaDaGuarda(); const c = portas({ atributos: { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse', ligacoes: 1, retomar_em: '2026-12-22' } });
  const doSofia = G.mudancaDeEtapaDoAviso(aviso({ de: { etapa: 'Resgate' }, para: { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse', ligacoes: 1, etapa_origem: origem(EPOCH - 1) } }), CAIXAS, AGORA)!;
  assert.equal(await G.aplicarGuarda(doSofia, 'ligado', c.p, B), 'ignorado'); assert.deepEqual(c.gravou, [], 'o movimento da Sofia não é desfeito');
  const daEquipe = G.mudancaDeEtapaDoAviso(aviso({ de: { etapa: 'Resgate' }, para: { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse', ligacoes: 1 } }), CAIXAS, AGORA)!;
  assert.equal(await G.aplicarGuarda(daEquipe, 'ligado', c.p, B), 'desfeito', 'o mesmo movimento SEM a marca é da equipe e volta');
});

function contexto(chamadas: Array<{ metodo: string; url: string; corpo: unknown }>) {
  return criarContextoChatwoot({ url: 'https://crm.exemplo.test', conta: 1, token: 'token-falso' }, {
    fetch: (async (url: string, init?: RequestInit) => { chamadas.push({ metodo: String(init?.method), url: String(url), corpo: init?.body ? JSON.parse(String(init.body)) : undefined }); return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } }); }) as unknown as typeof fetch,
  });
}

test('GANCHO em chamar: toda gravação de etapa do nosso código leva `etapa_origem` NO MESMO POST (sistema:<quem>:<ms>-<sufixo>); a de uma PESSOA (sessão) ou do quadro do funil não; leitura, outros campos e outros caminhos não', async () => {
  const feitas: Array<{ metodo: string; url: string; corpo: any }> = []; const ctx = contexto(feitas);
  const grava = (corpo: unknown, o: Record<string, unknown> = {}, caminho = 'conversations/500/custom_attributes', metodo: 'POST' | 'GET' = 'POST') => chamar(ctx, metodo, caminho, { corpo, ...o });
  const pedido = { custom_attributes: { etapa: 'Agendado', data_consulta: '2026-12-20' } };
  await grava(pedido, { origem: 'Regua Worker!' });
  assert.match(feitas[0]!.corpo.custom_attributes.etapa_origem, /^sistema:regua-worker-:\d{13}-[0-9a-f]{6}$/, 'quem = a origem da chamada, só com letras, números e hífen');
  assert.deepEqual({ ...feitas[0]!.corpo.custom_attributes, etapa_origem: undefined }, { etapa: 'Agendado', data_consulta: '2026-12-20', etapa_origem: undefined }, 'o resto do corpo é o mesmo');
  assert.equal('etapa_origem' in pedido.custom_attributes, false, 'o objeto de quem chamou não é alterado');
  await grava(pedido); assert.match(feitas[1]!.corpo.custom_attributes.etapa_origem, /^sistema:codigo:\d{13}-[0-9a-f]{6}$/);
  const n = feitas.length;
  await grava({ custom_attributes: { etapa: 'Fechou' } }, { sessao: { token: 't', client: 'c', uid: 'u' } });
  await grava({ custom_attributes: { etapa: 'Fechou' } }, { origem: 'funil' });
  await grava({ custom_attributes: { programa: 'x' } });
  await grava({ custom_attributes: { etapa: 'Fechou' } }, {}, 'conversations/500/custom_attributes', 'GET');
  await grava({ custom_attributes: { etapa: 'Fechou' } }, {}, 'conversations/500/labels');
  await grava({ custom_attributes: { etapa: 'Fechou' } }, {}, 'contacts/500/custom_attributes');
  await grava({ custom_attributes: { etapa: 1 } });
  assert.ok(feitas.slice(n).every((f) => !JSON.stringify(f.corpo ?? {}).includes('etapa_origem')), 'nada disso leva a marca');
});

test('SEM LAÇO: a volta da guarda leva a marca de sistema; o aviso que ela mesma provoca (montado do POST de verdade) é ignorado e não gera outra volta nem outra nota', async () => {
  _semearParaTeste([{ slug: 'clinica-exemplo', automacao: G.ID_TRAVA_ETAPA, estado: 'ligado' }]);
  const feitas: Array<{ metodo: string; url: string; corpo: any }> = [];
  let atuais: Record<string, unknown> = { etapa: 'Agendado', data_consulta: '2026-12-20' };
  const ctx = criarContextoChatwoot({ url: 'https://crm.exemplo.test', conta: 1, token: 'token-falso' }, {
    agora: () => AGORA,
    fetch: (async (url: string, init?: RequestInit) => {
      const corpo = init?.body ? JSON.parse(String(init.body)) : undefined; feitas.push({ metodo: String(init?.method), url: String(url), corpo });
      const u = String(url);
      if (u.includes('custom_attribute_definitions')) return new Response(JSON.stringify([...TODAS].map((attribute_key) => ({ attribute_key }))), { status: 200 });
      if (init?.method === 'POST' && u.endsWith('/custom_attributes')) atuais = corpo.custom_attributes;
      return new Response(JSON.stringify(u.includes('/conversations/500') && init?.method === 'GET' ? { custom_attributes: atuais } : {}), { status: 200 });
    }) as unknown as typeof fetch,
  });
  const d = { caixas: CAIXAS, contexto: () => ctx, mem: G.novaMemoriaDaGuarda(), agora: AGORA, subiuEm: 0 };
  const equipe = aviso({ de: { etapa: 'Sofia qualifica' }, para: { etapa: 'Agendado', data_consulta: '2026-12-20' } });
  assert.equal(await G.naGuardaDeEtapa(equipe, 1, d), 'desfeito');
  assert.equal(atuais.etapa, 'Sofia qualifica', 'a etapa voltou');
  const posts = feitas.filter((f) => f.metodo === 'POST');
  assert.equal(posts.length, 2, 'uma volta e uma nota');
  assert.match(String((posts[0]!.corpo.custom_attributes as Record<string, unknown>).etapa_origem), /^sistema:trava-etapa:\d{13}-[0-9a-f]{6}$/, 'a volta leva a marca de sistema');
  // o eco: o aviso que o Chatwoot manda por causa da volta (previous = antes, current = o que a guarda gravou), para uma etapa que EXIGE dado que não está lá
  const eco = aviso({ de: { etapa: 'Agendado', data_consulta: '2026-12-20' }, para: { ...posts[0]!.corpo.custom_attributes, etapa: 'Resgate' } });
  const antes = feitas.length;
  assert.equal(await G.naGuardaDeEtapa(eco, 1, d), 'ignorado', 'o eco da volta é nosso');
  assert.equal(feitas.length, antes, 'nenhuma chamada nova (nem leitura)');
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
  const d = () => ({ caixas: CAIXAS, contexto: () => ctx, mem: G.novaMemoriaDaGuarda(), subiuEm: 0 });
  const av = aviso();
  assert.equal(await G.naGuardaDeEtapa(av, 1, d()), null, 'sem linha na tela: desligada'); assert.equal(feitas.length, 0, 'nenhuma chamada de rede');
  _semearParaTeste([{ slug: 'clinica-exemplo', automacao: G.ID_TRAVA_ETAPA, estado: 'seco' }]); G.esquecerAsDefinicoes();
  assert.equal(await G.naGuardaDeEtapa(av, 1, d()), 'seco'); assert.equal(feitas.filter((f) => f.metodo === 'POST').length, 0, 'seco não escreve');
  _semearParaTeste([{ slug: 'clinica-exemplo', automacao: G.ID_TRAVA_ETAPA, estado: 'ligado' }]);
  assert.equal(await G.naGuardaDeEtapa(av, 1, d()), 'desfeito'); assert.equal(feitas.filter((f) => f.metodo === 'POST').length, 2);
  assert.equal(await G.naGuardaDeEtapa(aviso({ inbox: 99 }), 1, d()), null, 'caixa que a chave não cobre');
  assert.equal(await G.naGuardaDeEtapa(av, 1, { caixas: CAIXAS, contexto: () => null, subiuEm: 0 }), null, 'sem contexto da conta');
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

test('SEQUÊNCIA (a reprovação do sênior): Frio → Agendado → Fechou, os dois sem dados, termina em FRIO e não em «Agendado» vazio (avisos em fila)', async () => {
  const mem = G.novaMemoriaDaGuarda(); let soltar!: () => void; const porta = new Promise<void>((ok) => { soltar = ok; });
  const c = portas({ segurar: porta, atributos: { etapa: 'Fechou' } });
  const a1 = mud({ de: 'Frio', para: 'Agendado', atributos: { etapa: 'Agendado' } }); const a2 = mud({ de: 'Agendado', para: 'Fechou', atributos: { etapa: 'Fechou' } });
  const primeira = G.aplicarGuarda(a1, 'ligado', c.p, mem); await new Promise((r) => setImmediate(r));
  assert.equal(await G.aplicarGuarda(a2, 'ligado', c.p, mem), 'ocupado');
  soltar(); assert.equal(await primeira, 'desfeito');
  assert.deepEqual(c.gravou.map((g) => g.etapa), ['Frio'], 'volta para a etapa de ANTES da primeira mudança');
  assert.equal(c.notas.length, 1); assert.match(c.notas[0]!, /^Etapa mantida em Frio\. Para mudar para Fechou, preencha: Valor fechado, Programa\.$/);
});

test('SEQUÊNCIA: o mesmo, com o 2º aviso chegando DEPOIS de a 1ª conferência acabar (sem fila); a cadeia dura 2 min; um aviso do sistema ou uma mudança que estava em regra quebra a cadeia', async () => {
  const cheio = { etapa: 'Agendado', data_consulta: '2026-12-20', hora_consulta: '14:30', categoria_consulta: 'Avaliação', quem_agendou: 'Ana' };
  const mem = G.novaMemoriaDaGuarda(); let agora = 7_000_000; const c = portas({ atributos: { etapa: 'Fechou' }, agora: () => agora });
  assert.equal(await G.aplicarGuarda(mud({ de: 'Frio', para: 'Agendado', atributos: { etapa: 'Agendado' } }), 'ligado', c.p, mem), 'mudou-de-novo');
  assert.equal(await G.aplicarGuarda(mud({ de: 'Agendado', para: 'Fechou', atributos: { etapa: 'Fechou' } }), 'ligado', c.p, mem), 'desfeito');
  assert.deepEqual(c.gravou.map((g) => g.etapa), ['Frio']);
  // passou de 2 min entre os dois avisos: já não são a mesma sequência (volta para o «de» do 2º)
  const m2 = G.novaMemoriaDaGuarda(); const d = portas({ atributos: { etapa: 'Fechou' }, agora: () => agora });
  await G.aplicarGuarda(mud({ de: 'Frio', para: 'Agendado', atributos: { etapa: 'Agendado' } }), 'ligado', d.p, m2); agora += 3 * 60_000;
  await G.aplicarGuarda(mud({ de: 'Agendado', para: 'Fechou', atributos: { etapa: 'Fechou' } }), 'ligado', d.p, m2);
  assert.deepEqual(d.gravou.map((g) => g.etapa), ['Agendado'], 'cadeia vencida: vale o «de» do próprio aviso');
  // a 1ª mudança ESTAVA em regra (dados completos no aviso dela): não é «não tratada», a volta é para ela (Agendado)
  const m3 = G.novaMemoriaDaGuarda(); const e = portas({ atributos: { etapa: 'Fechou' }, agora: () => agora });
  await G.aplicarGuarda(mud({ de: 'Frio', para: 'Agendado', atributos: cheio }), 'ligado', e.p, m3);
  await G.aplicarGuarda(mud({ de: 'Agendado', para: 'Fechou', atributos: { etapa: 'Fechou' } }), 'ligado', e.p, m3);
  assert.deepEqual(e.gravou.map((g) => g.etapa), ['Agendado'], 'a etapa do meio estava legítima: é para ela que se volta');
  // a mudança do meio foi do sistema (Sofia): quebra a cadeia
  const m4 = G.novaMemoriaDaGuarda(); const f = portas({ atributos: { etapa: 'Fechou' }, agora: () => agora });
  await G.aplicarGuarda(mud({ de: 'Frio', para: 'Agendado', atributos: { etapa: 'Agendado' } }), 'ligado', f.p, m4);
  await G.aplicarGuarda(mud({ de: 'Agendado', para: 'Perdido', atributos: { etapa: 'Perdido' }, doSistema: true }), 'ligado', f.p, m4);
  await G.aplicarGuarda(mud({ de: 'Perdido', para: 'Fechou', atributos: { etapa: 'Fechou' } }), 'ligado', f.p, m4);
  assert.deepEqual(f.gravou.map((g) => g.etapa), ['Perdido'], 'depois do movimento do sistema a cadeia recomeça');
});

test('ESTADO ATUAL: o aviso guardado para depois usa o estado da chave de AGORA (desligada no meio do caminho: não age; seco: só registra)', async () => {
  let estado: 'ligado' | 'seco' | 'desligado' = 'ligado'; let soltar!: () => void; const porta = new Promise<void>((ok) => { soltar = ok; });
  const mem = G.novaMemoriaDaGuarda(); const c = portas({ segurar: porta, atributos: { etapa: 'Fechou' } });
  const primeira = G.aplicarGuarda(mud({ de: 'Frio', para: 'Agendado', atributos: { etapa: 'Agendado' } }), () => estado, c.p, mem); await new Promise((r) => setImmediate(r));
  await G.aplicarGuarda(mud({ de: 'Agendado', para: 'Fechou', atributos: { etapa: 'Fechou' } }), () => estado, c.p, mem);
  estado = 'seco'; soltar();
  assert.equal(await primeira, 'seco', 'o guardado já viu a chave em seco: não grava'); assert.deepEqual(c.gravou, []);
  const m2 = G.novaMemoriaDaGuarda(); let soltar2!: () => void; const p2 = new Promise<void>((ok) => { soltar2 = ok; }); const d = portas({ segurar: p2, atributos: { etapa: 'Fechou' } }); estado = 'ligado';
  const prim2 = G.aplicarGuarda(mud({ de: 'Frio', para: 'Agendado', atributos: { etapa: 'Agendado' } }), () => estado, d.p, m2); await new Promise((r) => setImmediate(r));
  await G.aplicarGuarda(mud({ de: 'Agendado', para: 'Fechou', atributos: { etapa: 'Fechou' } }), () => estado, d.p, m2);
  estado = 'desligado'; soltar2();
  assert.equal(await prim2, 'ignorado', 'chave desligada: nada é feito'); assert.deepEqual(d.gravou, []);
});

test('CARÊNCIA DE BOOT: nos primeiros 60 s depois de subir a guarda não age (nem lê a rede); passado isso, age', async () => {
  _semearParaTeste([{ slug: 'clinica-exemplo', automacao: G.ID_TRAVA_ETAPA, estado: 'ligado' }]);
  const c = portas({ atributos: { etapa: 'Agendado' } });
  const d = (agora: number) => ({ caixas: CAIXAS, portas: c.p, mem: G.novaMemoriaDaGuarda(), subiuEm: 1_000_000, agora });
  assert.equal(await G.naGuardaDeEtapa(aviso(), 1, d(1_000_000 + 59_000)), null); assert.deepEqual(c.chamadas, [], 'nenhuma leitura de rede');
  assert.equal(await G.naGuardaDeEtapa(aviso(), 1, d(1_000_000 + 61_000)), 'desfeito');
  assert.equal(G.CARENCIA_DO_BOOT_MS, 60_000);
});

test('OBJETO INTEIRO: a gravação do código que leva o objeto todo com a etapa que JÁ estava lá muda só a `etapa_origem` (o aviso não é mudança de etapa) e NÃO faz a próxima mudança da equipe virar «sistema»', () => {
  // régua/ligar gravam o objeto inteiro com a etapa de sempre: o aviso traz só a etapa_origem mudando
  assert.equal(G.mudancaDeEtapaDoAviso(aviso({ de: { etapa: 'Agendado', ligacoes: 1, etapa_origem: origem(EPOCH - 3600) }, para: { etapa: 'Agendado', ligacoes: 2, etapa_origem: origem(EPOCH - 1, 'ligar') } }), CAIXAS, AGORA), null, 'etapa igual: a guarda nem olha');
  // 5 s depois a PESSOA muda a etapa pela lista lateral: a tela devolve o objeto inteiro com a marca que está lá (a do código), SEM mudá-la
  const marca = origem(EPOCH - 5, 'ligar');
  const equipe = G.mudancaDeEtapaDoAviso(aviso({ de: { etapa: 'Agendado', etapa_origem: marca }, para: { etapa: 'Perdido', etapa_origem: marca } }), CAIXAS, AGORA)!;
  assert.equal(equipe.doSistema, false, 'a marca recente continua lá, mas NÃO mudou neste aviso: é a equipe');
});

test('ORIGEM 3: o valor é ÚNICO por gravação (ms + sufixo): duas gravações do sistema no MESMO segundo (ou no mesmo ms) são as duas sistema e nenhuma é desfeita', async () => {
  const av = (de: Record<string, unknown>, para: Record<string, unknown>) => G.mudancaDeEtapaDoAviso(aviso({ de, para }), CAIXAS, AGORA)!;
  // mesmo segundo, ms diferentes: a 2ª marca é mais nova que a 1ª no milissegundo
  const m1 = `sistema:sofia:${AGORA - 5000}-a1b2c3`, m2 = `sistema:regua:${AGORA - 4300}-0f0f0f`, m3 = `sistema:regua:${AGORA - 4300}-d4d4d4`;
  assert.equal(av({ etapa: 'Frio', etapa_origem: m1 }, { etapa: 'Agendado', etapa_origem: m2 }).doSistema, true, 'duas gravações no mesmo segundo, a 2ª 700 ms depois');
  assert.equal(av({ etapa: 'Frio', etapa_origem: m2 }, { etapa: 'Agendado', etapa_origem: m3 }).doSistema, true, 'no MESMO milissegundo: o sufixo faz o valor mudar e conta como sistema');
  assert.equal(av({ etapa: 'Frio', etapa_origem: m3 }, { etapa: 'Agendado', etapa_origem: m3 }).doSistema, false, 'o mesmo valor: ninguém o mexeu (a pessoa devolveu o que estava lá)');
  // o valor que o `chamar` gera NUNCA repete, nem com o relógio parado (mesmo milissegundo): 200 gravações, 200 valores
  const feitas: Array<{ metodo: string; url: string; corpo: any }> = [];
  const ctx = criarContextoChatwoot({ url: 'https://crm.exemplo.test', conta: 1, token: 'token-falso' }, { agora: () => AGORA, fetch: (async (url: string, init?: RequestInit) => { feitas.push({ metodo: String(init?.method), url: String(url), corpo: JSON.parse(String(init?.body)) }); return new Response('{}', { status: 200 }); }) as unknown as typeof fetch });
  for (let i = 0; i < 200; i++) await chamar(ctx, 'POST', 'conversations/500/custom_attributes', { corpo: { custom_attributes: { etapa: 'Agendado' } } });
  const marcas = feitas.map((f) => f.corpo.custom_attributes.etapa_origem as string);
  assert.equal(new Set(marcas).size, 200, 'valores únicos mesmo com o relógio parado');
  assert.ok(marcas.every((x) => x.startsWith(`sistema:codigo:${AGORA}-`)));
});

test('ORIGEM 3: o tempo conta do instante da ESCRITA (updated_at do aviso), não da chegada: aviso atrasado pela fila continua sistema; marca de 3 min atrás = pessoa; sem updated_at a janela é de 10 min', () => {
  const m = (segAtras: number) => origem(EPOCH - segAtras);
  const av = (segAtras: number, updatedAtSeg: number | undefined, chegouSegDepois = 0) => G.mudancaDeEtapaDoAviso(aviso({ de: { etapa: 'Frio' }, para: { etapa: 'Agendado', etapa_origem: m(segAtras) }, updatedAt: updatedAtSeg }), CAIXAS, AGORA + chegouSegDepois * 1000)!;
  // o sistema escreveu em EPOCH-100; o Chatwoot gravou em EPOCH-99,5 (updated_at); o aviso só chegou 5 min depois (fila): é sistema
  assert.equal(av(100, EPOCH - 99.5, 300).doSistema, true, 'aviso atrasado 5 min: o que vale é a hora da escrita');
  // sem updated_at, o mesmo atraso de 5 min conta da chegada: 100 s + 300 s = 400 s < 10 min: ainda sistema (janela larga)
  assert.equal(av(100, undefined, 300).doSistema, true);
  // a marca é de 3 min ANTES da gravação do Chatwoot (a pessoa mudou a etapa 3 min depois de uma gravação do sistema, e a tela devolveu... uma marca nova só pode ser do sistema; aqui ela é velha demais)
  assert.equal(av(180, EPOCH, 0).doSistema, false, 'escrita há 180 s do updated_at: passou dos 2 min');
  assert.equal(av(100, EPOCH, 0).doSistema, true, 'escrita há 100 s do updated_at: dentro dos 2 min');
  assert.equal(av(700, undefined, 0).doSistema, false, 'sem updated_at: 700 s passa dos 10 min');
  assert.equal(av(500, undefined, 0).doSistema, true, 'sem updated_at: 500 s está dentro dos 10 min');
  // updated_at que não é um instante confiável vira «sem hora»
  for (const ruim of [0, -5, Number.NaN, 5, 1e15]) assert.equal(av(500, ruim as number, 0).doSistema, true, `updated_at ${ruim}: cai na janela de 10 min`);
  assert.equal(G.VALIDADE_DA_ORIGEM_MS, 120_000); assert.equal(G.VALIDADE_DA_ORIGEM_SEM_HORA_MS, 600_000);
});

test('PESSOA × SISTEMA (3 min depois): a pessoa muda a etapa 3 min depois de uma gravação do sistema, a tela devolve o objeto com a marca que estava lá (igual): é EQUIPE e a guarda age; marca mais velha que a de antes: equipe', async () => {
  const marcaDoSistema = origem(EPOCH - 180, 'ligar');
  const daPessoa = G.mudancaDeEtapaDoAviso(aviso({ de: { etapa: 'Agendado', etapa_origem: marcaDoSistema }, para: { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse', ligacoes: 1, etapa_origem: marcaDoSistema }, updatedAt: EPOCH }), CAIXAS, AGORA)!;
  assert.equal(daPessoa.doSistema, false);
  const c = portas({ atributos: { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse', ligacoes: 1, etapa_origem: marcaDoSistema, data_consulta: '2026-12-20', hora_consulta: '14:30', categoria_consulta: 'Avaliação', quem_agendou: 'Ana' } });
  assert.equal(await G.aplicarGuarda(daPessoa, 'ligado', c.p, G.novaMemoriaDaGuarda()), 'desfeito', 'a pessoa que mexeu depois do sistema é desfeita');
  // a marca nova é MAIS VELHA que a de antes (tela desatualizada): pessoa
  const velha = G.mudancaDeEtapaDoAviso(aviso({ de: { etapa: 'Agendado', etapa_origem: origem(EPOCH - 10) }, para: { etapa: 'Perdido', etapa_origem: origem(EPOCH - 60) }, updatedAt: EPOCH }), CAIXAS, AGORA)!;
  assert.equal(velha.doSistema, false);
  // duas gravações do sistema no mesmo segundo NÃO são desfeitas
  const dupla = G.mudancaDeEtapaDoAviso(aviso({ de: { etapa: 'Resgate', etapa_origem: `sistema:sofia:${AGORA - 900}-a1b2c3` }, para: { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse', etapa_origem: `sistema:regua:${AGORA - 400}-0f0f0f` }, updatedAt: EPOCH }), CAIXAS, AGORA)!;
  const d = portas({ atributos: { etapa: 'Perdido', motivo_nao_agendamento: 'Sem interesse' } });
  assert.equal(await G.aplicarGuarda(dupla, 'ligado', d.p, G.novaMemoriaDaGuarda()), 'ignorado'); assert.deepEqual(d.gravou, []);
});

const CHEIO_AGENDADO = { data_consulta: '2026-12-20', hora_consulta: '14:30', categoria_consulta: 'Avaliação', quem_agendou: 'Ana' };

test('SALTOS SEM DADO (medidos na conta 1 pelo sênior): Esperando humano → Agendado vazio, Agendado → Fechou vazio e Perdido → Agendado vazio VOLTAM: a etapa de antes já estava incompleta ANTES da mudança, voltar é devolver o que lá estava', async () => {
  const casos: Array<[string, string, Record<string, unknown>]> = [['Esperando humano', 'Agendado', {}], ['Agendado', 'Fechou', {}], ['Perdido', 'Agendado', { motivo_nao_agendamento: 'Sem interesse', ligacoes: 1 }]];
  for (const [de, para, antesAtr] of casos) {
    for (const estado of ['ligado', 'seco'] as const) {
      const c = portas({ atributos: { etapa: para, ...antesAtr } });
      const r = await G.aplicarGuarda(mud({ de, para, atributos: { etapa: para, ...antesAtr }, atributosAntes: { etapa: de, ...antesAtr } }), estado, c.p, G.novaMemoriaDaGuarda());
      assert.equal(r, estado === 'ligado' ? 'desfeito' : 'seco', `${de} → ${para} (${estado})`);
      if (estado === 'ligado') assert.deepEqual(c.gravou.map((g) => g.etapa), [de]);
    }
  }
});

test('«DESFAZER» do menu: a pessoa APAGOU dado que a etapa de antes tinha → NÃO volta (nem em seco nem ligada), sem nota; um campo só apagado já basta', async () => {
  // Frio sem motivo → o menu põe Agendado com os 4 campos → «Desfazer» devolve Frio e limpa os campos (grava do navegador, SEM marca)
  const depois = { etapa: 'Frio' };
  const aviso1 = (extra: Partial<import('./chatwoot-etapa-guarda.js').MudancaDeEtapa> = {}) => mud({ de: 'Agendado', para: 'Frio', atributos: depois, atributosAntes: { etapa: 'Agendado', ...CHEIO_AGENDADO }, ...extra });
  for (const estado of ['ligado', 'seco'] as const) {
    const c = portas({ atributos: depois });
    assert.equal(await G.aplicarGuarda(aviso1(), estado, c.p, G.novaMemoriaDaGuarda()), 'nao-volta', estado);
    assert.deepEqual(c.gravou, [], 'nenhum Agendado vazio'); assert.deepEqual(c.notas, [], 'nenhuma nota «Etapa mantida em Agendado»');
  }
  const um = portas({ atributos: { etapa: 'Frio', ...CHEIO_AGENDADO, hora_consulta: '' } });
  assert.equal(await G.aplicarGuarda(aviso1({ atributos: { etapa: 'Frio', ...CHEIO_AGENDADO, hora_consulta: '' } }), 'ligado', um.p, G.novaMemoriaDaGuarda()), 'nao-volta', 'só a hora apagada já é limpeza');
  // o oposto: a etapa de antes COMPLETA agora (os dados continuam lá) e o salto foi para etapa incompleta → a regra original: volta
  const completo = { etapa: 'Perdido', ...CHEIO_AGENDADO };
  const c = portas({ atributos: completo });
  assert.equal(await G.aplicarGuarda(mud({ de: 'Agendado', para: 'Perdido', atributos: completo, atributosAntes: { etapa: 'Agendado', ...CHEIO_AGENDADO } }), 'ligado', c.p, G.novaMemoriaDaGuarda()), 'desfeito');
  assert.deepEqual(c.gravou.map((g) => g.etapa), ['Agendado']); assert.equal(c.notas.length, 1);
  // Perdido de antes completo por motivo de exceção também volta
  const e = portas({ atributos: { etapa: 'Agendado', motivo_nao_agendamento: 'Não perturbar' } });
  assert.equal(await G.aplicarGuarda(mud({ de: 'Perdido', para: 'Agendado', atributos: { etapa: 'Agendado' }, atributosAntes: { etapa: 'Perdido', motivo_nao_agendamento: 'Não perturbar' } }), 'ligado', e.p, G.novaMemoriaDaGuarda()), 'desfeito');
});

test('SEM previous_value no aviso: onde a etapa de antes está incompleta com os atributos de agora não volta (e diz o motivo); onde está completa volta; o aviso real sem previous_value vira atributosAntes null', async () => {
  const sem = G.mudancaDeEtapaDoAviso(aviso({ changed: [{ custom_attributes: { current_value: { etapa: 'Fechou' } } }], para: { etapa: 'Fechou' } }), CAIXAS, AGORA)!;
  assert.equal(sem.atributosAntes, null); assert.equal(sem.de, '', 'sem previous_value também não há etapa anterior');
  const m = mud({ de: 'Agendado', para: 'Fechou', atributos: { etapa: 'Fechou' }, atributosAntes: null });
  const c = portas({ atributos: { etapa: 'Fechou' } });
  assert.equal(await G.aplicarGuarda(m, 'ligado', c.p, G.novaMemoriaDaGuarda()), 'nao-volta'); assert.deepEqual(c.gravou, []);
  const d = portas({ atributos: { etapa: 'Fechou', ...CHEIO_AGENDADO } });
  assert.equal(await G.aplicarGuarda(m, 'ligado', d.p, G.novaMemoriaDaGuarda()), 'desfeito', 'etapa de antes completa agora: volta sem precisar do previous_value');
  // o aviso com previous_value é lido como atributosAntes
  const com = G.mudancaDeEtapaDoAviso(aviso({ de: { etapa: 'Frio', motivo_nao_agendamento: 'Sem interesse' }, para: { etapa: 'Agendado' } }), CAIXAS, AGORA)!;
  assert.deepEqual({ ...com.atributosAntes }, { etapa: 'Frio', motivo_nao_agendamento: 'Sem interesse' });
});

test('CADEIA + «Desfazer»: numa cadeia de 2 mudanças vale o previous_value do PRIMEIRO aviso (Frio com motivo → Agendado → Fechou, com dado apagado no caminho = não volta; sem apagar = volta a Frio)', async () => {
  const run = async (atuais: Record<string, unknown>) => {
    const mem = G.novaMemoriaDaGuarda(); let soltar!: () => void; const porta = new Promise<void>((ok) => { soltar = ok; });
    const c = portas({ segurar: porta, atributos: atuais });
    const a1 = mud({ de: 'Frio', para: 'Agendado', atributos: { etapa: 'Agendado' }, atributosAntes: { etapa: 'Frio', motivo_nao_agendamento: 'Sem interesse' } });
    const a2 = mud({ de: 'Agendado', para: 'Fechou', atributos: { etapa: 'Fechou' }, atributosAntes: { etapa: 'Agendado' } }); // o «antes» do 2º aviso NÃO tinha o motivo (a cadeia usa o do 1º)
    const primeira = G.aplicarGuarda(a1, 'ligado', c.p, mem); await new Promise((r) => setImmediate(r));
    await G.aplicarGuarda(a2, 'ligado', c.p, mem); soltar(); const r = await primeira;
    return { r, gravou: c.gravou.map((g) => g.etapa) };
  };
  assert.deepEqual(await run({ etapa: 'Fechou' }), { r: 'nao-volta', gravou: [] }, 'o motivo que Frio tinha (no 1º aviso) sumiu: a pessoa apagou');
  assert.deepEqual(await run({ etapa: 'Fechou', motivo_nao_agendamento: 'Sem interesse' }), { r: 'desfeito', gravou: ['Frio'] }, 'o motivo continua lá: volta a Frio');
  // se a cadeia usasse o previous_value do 2º aviso (sem motivo), nada seria «apagado» e voltaria a Frio vazio: o primeiro aviso é quem vale
});

test('ETAPA DE ANTES × DEFINIÇÕES DA CONTA: campo que a conta NÃO define não conta como apagado (só os campos que ela tem)', async () => {
  // a conta não tem «quem_agendou»: o «Desfazer» que só apagou esse campo não é limpeza; apagou a data, é
  const semQuem = new Set([...TODAS].filter((k) => k !== 'quem_agendou'));
  const so = portas({ defs: semQuem, atributos: { etapa: 'Frio', data_consulta: CHEIO_AGENDADO.data_consulta, hora_consulta: CHEIO_AGENDADO.hora_consulta, categoria_consulta: CHEIO_AGENDADO.categoria_consulta } });
  const aviso1 = mud({ de: 'Agendado', para: 'Frio', atributos: { etapa: 'Frio' }, atributosAntes: { etapa: 'Agendado', ...CHEIO_AGENDADO } });
  assert.equal(await G.aplicarGuarda(aviso1, 'ligado', so.p, G.novaMemoriaDaGuarda()), 'desfeito', 'só «quem_agendou» sumiu e a conta não o tem: volta');
  const data = portas({ defs: semQuem, atributos: { etapa: 'Frio', hora_consulta: CHEIO_AGENDADO.hora_consulta, categoria_consulta: CHEIO_AGENDADO.categoria_consulta } });
  assert.equal(await G.aplicarGuarda(aviso1, 'ligado', data.p, G.novaMemoriaDaGuarda()), 'nao-volta', 'a data (que a conta tem) foi apagada');
  // com a conta definindo tudo, o mesmo «só quem_agendou sumiu» é limpeza
  const tudo = portas({ atributos: { etapa: 'Frio', data_consulta: CHEIO_AGENDADO.data_consulta, hora_consulta: CHEIO_AGENDADO.hora_consulta, categoria_consulta: CHEIO_AGENDADO.categoria_consulta } });
  assert.equal(await G.aplicarGuarda(aviso1, 'ligado', tudo.p, G.novaMemoriaDaGuarda()), 'nao-volta');
});

test('FREIO: passou do teto, saem só os mais antigos (10%), nunca o mapa inteiro — pelo CAMINHO DA GUARDA (TETO + 1 entradas)', async () => {
  const m = new Map<number, number[]>();
  for (let i = 1; i <= G.TETO_DO_FREIO + 1; i++) m.set(i, [i]);
  G.aparaOsMaisAntigos(m, G.TETO_DO_FREIO);
  assert.equal(m.size, G.TETO_DO_FREIO + 1 - G.TETO_DO_FREIO / 10, 'saiu 10% do teto');
  assert.equal(m.has(1), false); assert.equal(m.has(G.TETO_DO_FREIO / 10), false); assert.equal(m.has(G.TETO_DO_FREIO / 10 + 1), true, 'os mais novos ficam');
  const pequeno = new Map([[1, 1], [2, 2]]); G.aparaOsMaisAntigos(pequeno, 5000); assert.equal(pequeno.size, 2, 'abaixo do teto nada sai');
  // pela guarda: com TETO + 1 conversas lembradas, uma volta nova cruza o teto, tira só as mais antigas e o freio das recentes continua
  const mem = G.novaMemoriaDaGuarda();
  for (let i = 1; i <= G.TETO_DO_FREIO + 1; i++) mem.voltas.set(`1:${i}`, [Date.now()]);
  const c = portas({ atributos: { etapa: 'Agendado' } });
  assert.equal(await G.aplicarGuarda(mud({ conversa: 999999 }), 'ligado', c.p, mem), 'desfeito');
  assert.ok(mem.voltas.size > G.TETO_DO_FREIO - G.TETO_DO_FREIO / 10, 'o mapa não foi zerado'); assert.ok(mem.voltas.size <= G.TETO_DO_FREIO, 'voltou ao teto');
  assert.equal(mem.voltas.has('1:1'), false, 'a mais antiga saiu'); assert.ok(mem.voltas.has(`1:${G.TETO_DO_FREIO + 1}`), 'o freio das recentes continua'); assert.ok(mem.voltas.has('1:999999'), 'e a volta nova ficou registrada');
});
