/**
 * O worker da demora zera a memória do processo a cada start/stop: o supervisor do lease para os workers quando outra cópia vira líder e liga de
 * novo quando esta volta. Sem zerar, esta cópia reusaria o marcador «ligado desde» VELHO (e o «já apaguei o marcador») e, se a automação tivesse
 * passado por seco no meio, a fila do intervalo sairia de uma vez.
 */
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.DATABASE_URL ??= 'postgresql://x:y@127.0.0.1:1/z';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-tamanho-suficiente-123456';

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const W = await import('./crm-demora-worker.js');

test('start e stop zeram a memória do processo (marcador «ligado desde», «já apaguei», esperas)', () => {
  delete process.env.CHATWOOT_API_TOKEN; // sem conta no ambiente: o start não sobe timer nenhum, mas zera a memória antes
  const velha = W.memoriaDoWorker();
  velha.ligadoDesde.set(3, new Date('2026-11-01T12:00:00Z'));
  velha.semMarcador.add(3);
  W.stopCrmDemoraWorker();
  const depoisDoStop = W.memoriaDoWorker();
  assert.notEqual(depoisDoStop, velha);
  assert.equal(depoisDoStop.ligadoDesde.size, 0);
  depoisDoStop.ligadoDesde.set(3, new Date('2026-11-02T12:00:00Z'));
  depoisDoStop.semMarcador.add(3);
  W.startCrmDemoraWorker();
  const depoisDoStart = W.memoriaDoWorker();
  assert.equal(depoisDoStart.ligadoDesde.size, 0);
  assert.equal(depoisDoStart.semMarcador.size, 0);
  W.stopCrmDemoraWorker();
});


// ── caixa com lista própria de automações (o 0153): quem entra no ciclo e em que modo ─────────────────

const { aplicarConfigs, SEMENTE_PARAUAPEBAS } = await import('./chatwoot-unidades.js');
const { _semearParaTeste, _esquecerOBancoParaTeste } = await import('./automacoes-estado.js');
const { prisma } = await import('./prisma.js');
const SLUG = SEMENTE_PARAUAPEBAS.slug;
const comCaixa10 = (automacoes: readonly string[] | null) => ({ ...SEMENTE_PARAUAPEBAS, caixas: [...SEMENTE_PARAUAPEBAS.caixas, { id: 10, tipo: 'cloud' as const, ...(automacoes ? { automacoes } : {}) }] });
const SO_SOFIA = ['chatwoot-ia', 'chatwoot-contexto-paciente'];
const ID_EQUIPE = 'chatwoot-demora-equipe';

afterEach(() => {
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  _esquecerOBancoParaTeste();
});

async function comUnidadeFalsa<T>(f: () => Promise<T>): Promise<T> {
  const antes = Object.getOwnPropertyDescriptor(prisma, 'unit');
  Object.defineProperty(prisma, 'unit', { value: { findUnique: async () => ({ name: 'Doutor Hérnia Parauapebas', slug: SLUG, timezone: 'America/Belem' }) }, configurable: true });
  try {
    return await f();
  } finally {
    if (antes) Object.defineProperty(prisma, 'unit', antes);
    else delete (prisma as unknown as Record<string, unknown>).unit;
  }
}

test('a caixa 10 (lista da Sofia) SEM chatwoot-demora-equipe na lista fica DESLIGADA no ciclo, mesmo com a chave ligada no banco — como hoje (só o marcador «ligado desde» é limpo)', async () => {
  aplicarConfigs([comCaixa10(SO_SOFIA)]);
  _semearParaTeste([{ slug: SLUG, automacao: 'chatwoot-demora', estado: 'ligado' }, { slug: SLUG, automacao: ID_EQUIPE, estado: 'ligado' }]);
  await comUnidadeFalsa(async () => {
    const m = W.mundoReal();
    const normais = await m.unidades();
    assert.deepEqual(normais.map((u) => u.caixas.map((c) => c.id)), [[2, 3]], 'as caixas de sempre, e só elas');
    assert.equal(normais[0]!.modo, 'ligado');
    assert.equal(normais[0]!.soEquipe, undefined);
    const eq = await m.unidadesSoEquipe!();
    assert.deepEqual(eq.map((u) => [u.modo, u.soEquipe, u.caixas.map((c) => c.id)]), [['desligado', true, [10]]], 'mesmo com a chave da caixa LIGADA no banco: sem o item na lista, desligada (o ciclo não lê nem anota nada)');
  });
});

test('com chatwoot-demora-equipe na lista: a caixa 10 vem SÓ por `unidadesSoEquipe()` (a «menção esquecida», que lê `unidades()`, não a vê), no modo da chave PRÓPRIA', async () => {
  aplicarConfigs([comCaixa10([...SO_SOFIA, ID_EQUIPE])]);
  await comUnidadeFalsa(async () => {
    const m = W.mundoReal();
    // chave própria sem linha = desligada (nasce desligada); a da unidade (ligada) NÃO a liga
    _semearParaTeste([{ slug: SLUG, automacao: 'chatwoot-demora', estado: 'ligado' }]);
    let eq = await m.unidadesSoEquipe!();
    assert.equal(eq.length, 1);
    assert.deepEqual(eq[0]!.caixas.map((c) => c.id), [10]);
    assert.equal(eq[0]!.soEquipe, true);
    assert.equal(eq[0]!.modo, 'desligado');
    assert.equal(eq[0]!.caixas[0]!.gerente, SEMENTE_PARAUAPEBAS.gerenteId, 'a gerente da unidade, como na caixa 3');
    // seco na chave da caixa; a unidade segue ligada na de sempre
    _semearParaTeste([{ slug: SLUG, automacao: 'chatwoot-demora', estado: 'ligado' }, { slug: SLUG, automacao: ID_EQUIPE, estado: 'seco' }]);
    eq = await m.unidadesSoEquipe!();
    assert.equal(eq[0]!.modo, 'seco');
    const normais = await m.unidades();
    assert.deepEqual(normais.map((u) => [u.modo, u.caixas.map((c) => c.id)]), [['ligado', [2, 3]]], 'a caixa 3 segue ligada, intacta');
    assert.ok(!normais.some((u) => u.caixas.some((c) => c.id === 10)), '`unidades()` nunca traz a caixa 10');
    _semearParaTeste([{ slug: SLUG, automacao: ID_EQUIPE, estado: 'ligado' }]);
    assert.equal((await m.unidadesSoEquipe!())[0]!.modo, 'ligado');
    // `iaLigada` da caixa só-equipe vale se a Sofia está na lista DA CAIXA. Isso NÃO muda a fala do robô (AgentBot), que conta como resposta sempre;
    // só muda se a fala em texto livre do conector (sem o robô do CRM na conta) é lida como fala da Sofia. Prova de COMPORTAMENTO nos dois casos:
    _semearParaTeste([{ slug: SLUG, automacao: ID_EQUIPE, estado: 'ligado' }, { slug: SLUG, automacao: 'chatwoot-ia', estado: 'ligado' }]);
    const comSofia = (await m.unidadesSoEquipe!())[0]!;
    aplicarConfigs([comCaixa10([ID_EQUIPE])]);
    const semSofia = (await m.unidadesSoEquipe!())[0]!;
    assert.deepEqual([comSofia.iaLigada, semSofia.iaLigada], [true, false], 'campos: Sofia na lista da caixa / fora dela');
    const { classificarMensagem, esperaDaEquipe, mensagensDaConversa } = await import('./crm-demora/regras.js');
    const t = (min: number) => 1_800_000_000 + min * 60;
    const paciente = { id: 1, message_type: 0, private: false, content: 'tenho uma dúvida sobre a consulta', created_at: t(0), sender: { type: 'contact', id: 55 } };
    const robo = { id: 2, message_type: 1, private: false, content: 'Posso ajudar?', created_at: t(1), sender: { type: 'agent_bot', id: 1 } };
    const conector = { id: 3, message_type: 1, private: false, content: 'Posso ajudar?', created_at: t(1), sender: { type: 'user', id: 2 } };
    const espera = (entrada: typeof comSofia, resposta: object) => esperaDaEquipe(mensagensDaConversa([paciente, resposta], new Set(), entrada.conectorEhSofia), { esperandoHumano: false });
    assert.equal(classificarMensagem(robo)?.papel, 'sofia');
    // o robô da Sofia (AgentBot) conta como resposta COM ou SEM a Sofia na lista da caixa: ninguém é avisado
    assert.equal(espera(comSofia, robo), null);
    assert.equal(espera(semSofia, robo), null);
    // a fala em texto livre do conector: só é «da Sofia» (resposta) quando a Sofia está na caixa e a conta não tem o robô do CRM; fora da lista é régua/tarefa e o paciente segue esperando
    assert.equal(comSofia.conectorEhSofia, true, 'neste teste a conta não tem o robô do CRM');
    assert.equal(espera(comSofia, conector), null, 'Sofia na lista: o conector conta como a Sofia');
    assert.notEqual(espera(semSofia, conector), null, 'Sofia fora da lista: o conector não é resposta, o paciente espera e o aviso sai');
  });
});

test('a caixa SEM lista (as de sempre) não aparece em `unidadesSoEquipe()` mesmo que a chave da caixa esteja ligada', async () => {
  aplicarConfigs([comCaixa10(null)]); // sem lista na 10: roda tudo, como a 3
  _semearParaTeste([{ slug: SLUG, automacao: ID_EQUIPE, estado: 'ligado' }]);
  await comUnidadeFalsa(async () => {
    const m = W.mundoReal();
    assert.deepEqual(await m.unidadesSoEquipe!(), []);
    assert.deepEqual((await m.unidades()).map((u) => u.caixas.map((c) => c.id)), [[2, 3, 10]]);
  });
});
