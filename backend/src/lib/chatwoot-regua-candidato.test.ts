/**
 * Chave `chatwoot-regua-sem-candidato`: a conversa de candidato a vaga (etiqueta `curriculo`) não recebe retomada de lead da régua.
 * Prova, nesta ordem: (1) DESLIGADA = a régua de sempre (mesmas saídas com e sem o campo novo); (2) «só no papel» = nada muda, só o registro do que calaria;
 * (3) LIGADA = só as retomadas de lead calam; (4) quem voltou como paciente (consulta marcada) é atendido; (5) o worker (ciclo inteiro, portas falsas);
 * (6) Caxias e Petrópolis nunca entram; (7) o catálogo.
 * Datas: 2026-11-16 é segunda; Belém é UTC-3. Nenhum dado de pessoa real: os casos são sintéticos.
 */
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { AUTOMACOES, automacaoPorId, verificarCatalogo } from './automacoes.js';
import { conversaDeCandidato, decidirRegua, ETIQUETAS_DE_CANDIDATO, RETOMADAS_DE_LEAD, type AjustesDaRegua, type ConversaRegua, type DadosDaUnidade, type Disparo, type MensagemResumo, type Visto } from './chatwoot-regua.js';
import { ajustesComCandidato, estadoDaReguaSemCandidato, ID_REGUA_SEM_CANDIDATO, UNIDADES_DA_REGUA_SEM_CANDIDATO } from './chatwoot-regua-candidato.js';
import { motivoDeNaoResponder } from './chatwoot-sofia.js';
import { previaDaConversa } from './chatwoot-regua-previa.js';
import { _esquecerCandidatosNotados, cicloDaCaixa, type Armazem, type Chat, type DepsDoCiclo, type LinhaVista } from './chatwoot-regua-worker.js';
import type { Mudanca } from './chatwoot-regua.js';

// a memória do que a chave já anotou é do PROCESSO (nível do módulo): cada teste começa como um servidor recém-iniciado
beforeEach(() => _esquecerCandidatosNotados());

const U: DadosDaUnidade = { nome: 'Doutor Hérnia Parauapebas', pixKey: 'pix@parau.com', valorAntecipado: 250 };
const Z = (s: string) => new Date(s);
const T0 = '2026-11-16T12:00:00Z'; // segunda 09:00 em Belém
const PERDIDO = { etapa: 'Perdido' };
const QUALIFICA = { etapa: 'Sofia qualifica' };
const CONSULTA = { etapa: 'Agendado', situacao_consulta: 'Agendado', data_consulta: '2026-11-17', hora_consulta: '14:30' };

function conv(o: { attrs?: Record<string, unknown>; etiquetas?: string[]; ultima?: MensagemResumo | null } = {}): ConversaRegua {
  return { id: 10, nome: 'maria da silva', etiquetas: o.etiquetas ?? [], attrs: o.attrs ?? {}, criadaEm: Z('2026-10-01T12:00:00Z'), atendente: 'Ana', ultima: o.ultima ?? null };
}
const visto = (valor: string, desde: string): Visto => ({ valor, desde: Z(desde), inicial: false });
const vistos = (o: Record<string, Visto>) => new Map(Object.entries(o));
const regras = (d: { disparos: Disparo[] }) => d.disparos.map((x) => x.regra).sort();
function rodar(c: ConversaRegua, agora: string, v: Record<string, Visto> = {}, feitos: string[] = [], ajustes?: AjustesDaRegua) {
  return decidirRegua(c, { vistos: vistos(v), feitos: new Set(feitos) }, Z(agora), U, ajustes);
}
const FEITOS_48 = ['followup-48h|perdido@2026-11-16T12:00:00.000Z'];
const emPerdido = { etapa: visto('Perdido', T0) };

// ── (1) DESLIGADA = main ───────────────────────────────────────────────────────────────────

test('desligada: a conversa de candidato recebe os três follow-ups de sempre, e a decisão é idêntica com e sem o campo novo no ajuste', () => {
  const candidato = conv({ attrs: PERDIDO, etiquetas: ['curriculo'] });
  for (const [agora, feitos] of [['2026-11-18T12:00:00Z', []], ['2026-11-20T12:00:00Z', FEITOS_48], ['2026-11-21T12:00:00Z', []]] as const) {
    const semAjuste = rodar(candidato, agora, emPerdido, [...feitos]);
    assert.equal(semAjuste.disparos.length, 1, agora);
    assert.equal(semAjuste.candidato, undefined);
    // o worker só põe o campo com a chave ligada/no papel; sem ele (ou com ajustes só da tela «Robôs») a decisão é a mesma
    assert.deepEqual(rodar(candidato, agora, emPerdido, [...feitos], {}), semAjuste);
    assert.deepEqual(rodar(candidato, agora, emPerdido, [...feitos], { tempoMin: new Map() }), semAjuste);
  }
  assert.deepEqual(regras(rodar(candidato, '2026-11-18T12:00:00Z', emPerdido)), ['followup-48h']);
});

test('desligada: as retomadas da SDR por etiqueta também saem como sempre (decisão idêntica)', () => {
  const c = conv({ attrs: QUALIFICA, etiquetas: ['retomada', 'curriculo'] });
  const v = { 'etiqueta:retomada': visto('sim', T0) };
  assert.deepEqual(regras(rodar(c, T0, v)), ['sdr-retomada']);
  assert.deepEqual(rodar(c, T0, v, [], {}), rodar(c, T0, v));
});

// ── (2) «só no papel»: nada muda, só se registra o que calaria ─────────────────────────────

test('só no papel: as MESMAS saídas de sempre, e o que a chave calaria vem em `candidato.calaria`', () => {
  const candidato = conv({ attrs: PERDIDO, etiquetas: ['curriculo'] });
  const base = rodar(candidato, '2026-11-18T12:00:00Z', emPerdido);
  const seco = rodar(candidato, '2026-11-18T12:00:00Z', emPerdido, [], { calarCandidato: 'seco' });
  assert.deepEqual(seco.disparos, base.disparos, 'o texto, o modelo e a hora são os de sempre');
  assert.deepEqual(seco.perdidas, base.perdidas);
  assert.deepEqual(seco.candidato, { calou: [], calaria: [{ regra: 'followup-48h', chave: 'perdido@2026-11-16T12:00:00.000Z' }] });
  // quem NÃO é candidato nunca aparece no registro
  assert.equal(rodar(conv({ attrs: PERDIDO }), '2026-11-18T12:00:00Z', emPerdido, [], { calarCandidato: 'seco' }).candidato, undefined);
});

// ── (3) LIGADA: só as retomadas de lead calam ──────────────────────────────────────────────

test('ligada: follow-up de 48, 96 e 120 h NÃO saem para a conversa com a etiqueta curriculo (e o que calou fica anotado)', () => {
  const candidato = conv({ attrs: PERDIDO, etiquetas: ['curriculo'] });
  const ligada: AjustesDaRegua = { calarCandidato: 'ligado' };
  const r48 = rodar(candidato, '2026-11-18T12:00:00Z', emPerdido, [], ligada);
  assert.deepEqual(r48.disparos, []);
  assert.deepEqual(r48.candidato, { calou: [{ regra: 'followup-48h', chave: 'perdido@2026-11-16T12:00:00.000Z' }], calaria: [] });
  assert.deepEqual(rodar(candidato, '2026-11-20T12:00:00Z', emPerdido, FEITOS_48, ligada).disparos, []);
  assert.deepEqual(rodar(candidato, '2026-11-21T12:00:00Z', emPerdido, [], ligada).disparos, []);
  // a mesma conversa SEM a etiqueta segue recebendo (a equipe tirou a etiqueta: a retomada volta, dentro do prazo)
  assert.deepEqual(regras(rodar(conv({ attrs: PERDIDO }), '2026-11-18T12:00:00Z', emPerdido, [], ligada)), ['followup-48h']);
});

test('ligada: a etiqueta vale com acento e em qualquer caixa; outras etiquetas não calam nada', () => {
  assert.deepEqual([...ETIQUETAS_DE_CANDIDATO], ['curriculo', 'currículo']);
  for (const e of ['curriculo', 'currículo', 'Currículo', 'CURRICULO']) assert.equal(conversaDeCandidato([e]), true, e);
  for (const e of ['sem-resposta', 'esperando-humano', 'historico', 'anuncio']) assert.equal(conversaDeCandidato([e]), false, e);
  const ligada: AjustesDaRegua = { calarCandidato: 'ligado' };
  assert.deepEqual(rodar(conv({ attrs: PERDIDO, etiquetas: ['Currículo'] }), '2026-11-18T12:00:00Z', emPerdido, [], ligada).disparos, []);
  assert.deepEqual(regras(rodar(conv({ attrs: PERDIDO, etiquetas: ['sem-resposta', 'esperando-humano'] }), '2026-11-18T12:00:00Z', emPerdido, [], ligada)), ['followup-48h']);
});

test('ligada: a retomada da SDR por etiqueta também cala para candidato; sem a etiqueta de candidato sai', () => {
  const v = { 'etiqueta:retomada': visto('sim', T0) };
  const ligada: AjustesDaRegua = { calarCandidato: 'ligado' };
  const cala = rodar(conv({ attrs: QUALIFICA, etiquetas: ['retomada', 'curriculo'] }), T0, v, [], ligada);
  assert.deepEqual(cala.disparos, []);
  assert.deepEqual(cala.candidato, { calou: [{ regra: 'sdr-retomada', chave: cala.candidato!.calou[0]!.chave }], calaria: [] });
  assert.deepEqual(regras(rodar(conv({ attrs: QUALIFICA, etiquetas: ['retomada'] }), T0, v, [], ligada)), ['sdr-retomada']);
});

test('as regras que a chave cala são EXATAMENTE as retomadas de lead que a régua já segura para quem tem consulta (uma lista só)', () => {
  assert.deepEqual([...RETOMADAS_DE_LEAD].sort(), ['followup-120h', 'followup-48h', 'followup-96h', 'sdr-reativacao', 'sdr-retomada']);
});

// ── (4) ex-candidato que volta como paciente é atendido ────────────────────────────────────

test('ex-candidato que voltou como paciente e marcou consulta: lembretes de consulta saem normalmente com a chave LIGADA, mesmo com a etiqueta ainda lá', () => {
  const ligada: AjustesDaRegua = { calarCandidato: 'ligado' };
  const marcou = conv({ attrs: CONSULTA, etiquetas: ['curriculo'] });
  const vespera = rodar(marcou, '2026-11-16T17:30:00Z', {}, [], ligada);
  assert.deepEqual(regras(vespera), ['consulta-vespera']);
  assert.equal(vespera.candidato, undefined);
  assert.deepEqual(vespera.disparos, rodar(marcou, '2026-11-16T17:30:00Z').disparos, 'idêntico ao da régua sem a chave');
  assert.deepEqual(regras(rodar(marcou, '2026-11-17T14:30:00Z', {}, ['consulta-vespera|2026-11-17T14:30'], ligada)), ['consulta-dia']);
});

test('ex-candidato com consulta de pé: o follow-up de lead já era segurado pela consulta (não pela chave), então nada novo é calado nem registrado', () => {
  const ligada: AjustesDaRegua = { calarCandidato: 'ligado' };
  const c = conv({ attrs: { ...PERDIDO, situacao_consulta: 'Agendado', data_consulta: '2026-11-20', hora_consulta: '14:30' }, etiquetas: ['curriculo'] });
  const r = rodar(c, '2026-11-18T12:00:00Z', emPerdido, [], ligada);
  assert.deepEqual(r.disparos, []);
  assert.deepEqual(r.seguradas, ['followup-48h']);
  assert.equal(r.candidato, undefined, 'quem a consulta já segura não é contado como «calado pela chave»');
});

test('ex-candidato que a equipe já reabriu como paciente (sem a etiqueta) recebe a régua inteira como qualquer lead', () => {
  const ligada: AjustesDaRegua = { calarCandidato: 'ligado' };
  assert.deepEqual(regras(rodar(conv({ attrs: PERDIDO }), '2026-11-18T12:00:00Z', emPerdido, [], ligada)), ['followup-48h']);
});

// ── o que a chave NÃO toca (varredura) ─────────────────────────────────────────────────────

test('ligada: o aviso interno «sem-resposta-24h» (nota para a equipe, não fala com a pessoa) segue saindo para a conversa de candidato', () => {
  const nossa: MensagemResumo = { saida: true, privada: false, autorId: 2, autorTipo: 'user', criadaEm: Z(T0) };
  const c = conv({ attrs: QUALIFICA, etiquetas: ['curriculo'], ultima: nossa });
  const r = rodar(c, '2026-11-17T12:00:00Z', {}, [], { calarCandidato: 'ligado' });
  assert.deepEqual(regras(r), ['sem-resposta-24h']);
  assert.equal(r.disparos[0]!.interna, 'sem-resposta');
  assert.deepEqual(r.disparos, rodar(c, '2026-11-17T12:00:00Z').disparos);
});

test('a Sofia NÃO é calada pela etiqueta curriculo (a resposta da Sofia ao candidato é a do prompt global, esta chave não mexe)', () => {
  const lida = { grupo: false, interno: false, attrs: {}, etiquetas: ['curriculo'] } as unknown as Parameters<typeof motivoDeNaoResponder>[0];
  assert.equal(motivoDeNaoResponder(lida), null);
});

// ── (6) a trava de unidade e o catálogo ────────────────────────────────────────────────────

test('estado da chave: só a Parauapebas lê o estado; qualquer outra unidade (Caxias, Petrópolis inclusive) é SEMPRE desligado, mesmo com a chave «ligada» para ela', () => {
  assert.deepEqual([...UNIDADES_DA_REGUA_SEM_CANDIDATO], ['doutor-hernia-parauapebas']);
  const sempreLigado = () => 'ligado' as const;
  assert.equal(estadoDaReguaSemCandidato('doutor-hernia-parauapebas', sempreLigado), 'ligado');
  assert.equal(estadoDaReguaSemCandidato('doutor-hernia-parauapebas', () => 'seco'), 'seco');
  for (const slug of ['doutor-hernia-caxias', 'doutor-hernia-petropolis', 'doutor-hernia-araguaina', 'qualquer-outra']) assert.equal(estadoDaReguaSemCandidato(slug, sempreLigado), 'desligado', slug);
  assert.equal(estadoDaReguaSemCandidato('doutor-hernia-parauapebas'), 'desligado', 'sem a leitura do estado, desligado');
});

test('catálogo: a chave existe, nasce desligada, só vale na Parauapebas e o catálogo segue sem problemas', () => {
  assert.deepEqual(verificarCatalogo(), []);
  const a = automacaoPorId(ID_REGUA_SEM_CANDIDATO);
  assert.ok(a);
  assert.equal(a.quandoVazio, 'desligado');
  assert.equal(a.temSeco, true);
  assert.deepEqual(a.soNasUnidades, ['doutor-hernia-parauapebas']);
  assert.deepEqual([...UNIDADES_DA_REGUA_SEM_CANDIDATO], [...a.soNasUnidades!], 'a trava do código e a do catálogo são a mesma lista');
  assert.ok(AUTOMACOES.filter((x) => x.id === ID_REGUA_SEM_CANDIDATO).length === 1);
});

test('ajustesComCandidato: desligada devolve o MESMO objeto (a régua de sempre); «só no papel» e ligada põem o campo; os ajustes da tela «Robôs» seguem junto', () => {
  const tela: AjustesDaRegua = { tempoMin: new Map([['followup-48h', 60]]) };
  assert.equal(ajustesComCandidato(tela, 'desligado'), tela);
  assert.equal(ajustesComCandidato(undefined, 'desligado'), undefined);
  assert.deepEqual(ajustesComCandidato(tela, 'seco'), { tempoMin: tela.tempoMin, calarCandidato: 'seco' });
  assert.deepEqual(ajustesComCandidato(undefined, 'ligado'), { calarCandidato: 'ligado' });
});

test('prévia do dia: com os ajustes do worker (chave ligada) NÃO lista o follow-up do candidato; desligada ou no papel lista como sempre', () => {
  const candidato = conv({ attrs: PERDIDO, etiquetas: ['curriculo'] });
  const memoria = { vistos: vistos(emPerdido), feitos: new Set<string>() };
  const agora = Z('2026-11-18T11:00:00Z');
  const regrasDaPrevia = (a?: AjustesDaRegua) => previaDaConversa(candidato, memoria, agora, 24, U, a).map((l) => l.regra);
  assert.deepEqual(regrasDaPrevia(undefined), ['followup-48h']);
  assert.deepEqual(regrasDaPrevia(ajustesComCandidato(undefined, 'seco')), ['followup-48h']);
  assert.deepEqual(regrasDaPrevia(ajustesComCandidato(undefined, 'ligado')), []);
});

// ── (5) o worker: ciclo inteiro com portas falsas ──────────────────────────────────────────

const unix = (s: string) => Math.floor(new Date(s).getTime() / 1000);
const SLUG = 'doutor-hernia-parauapebas';

function bruta(id: number, o: { attrs?: Record<string, unknown>; labels?: string[] } = {}) {
  return {
    id,
    created_at: unix('2026-10-01T12:00:00Z'),
    labels: o.labels ?? [],
    custom_attributes: o.attrs ?? {},
    meta: { sender: { name: 'Maria da Silva', phone_number: `+55949${String(90000000 + id).slice(-8)}` }, assignee: { name: 'Ana' } },
    last_non_activity_message: null,
  };
}

function mundo(lista: () => unknown[]) {
  const vistosSalvos: LinhaVista[] = [];
  const disparos: Array<{ caixa: number; conversationId: number; regra: string; chave: string; modo: string; texto: string }> = [];
  const armazem: Armazem = {
    async vistos() {
      return vistosSalvos.map((v) => ({ ...v }));
    },
    async salvar(_caixa, mudancas: Array<Mudanca & { conversationId: number }>) {
      for (const m of mudancas) {
        const i = vistosSalvos.findIndex((v) => v.conversationId === m.conversationId && v.campo === m.campo);
        if (m.tipo === 'remover') {
          if (i >= 0) vistosSalvos.splice(i, 1);
        } else if (m.tipo === 'atualizar') {
          if (i >= 0) vistosSalvos[i] = { ...vistosSalvos[i]!, valor: m.valor, desde: m.desde, inicial: false };
        } else if (i < 0) {
          vistosSalvos.push({ conversationId: m.conversationId, campo: m.campo, valor: m.valor, desde: m.desde, inicial: m.inicial });
        }
      }
    },
    async feitos() {
      return disparos.map((d) => ({ conversationId: d.conversationId, regra: d.regra, chave: d.chave, modo: d.modo }));
    },
    async registrar(l) {
      if (disparos.some((d) => d.conversationId === l.conversationId && d.regra === l.regra && d.chave === l.chave)) return false;
      disparos.push(l);
      return true;
    },
    async enviadasDesde(_caixas, regras) {
      return disparos.filter((d) => d.modo === 'ligado' && regras.includes(d.regra) && !d.texto.startsWith('🛑')).length;
    },
    async desfazer(conversationId, regra, chave) {
      const i = disparos.findIndex((d) => d.conversationId === conversationId && d.regra === regra && d.chave === chave);
      if (i >= 0) disparos.splice(i, 1);
    },
  };
  const mensagens: Array<{ id: number; texto: string; privada: boolean }> = [];
  const chat: Chat = {
    async atribuir() {},
    async atributos() {},
    async prioridade() {},
    async ultimaPublica() {
      return null;
    },
    async pagina(_caixa, pagina) {
      return lista().slice((pagina - 1) * 25, pagina * 25);
    },
    async mensagem(id, texto, privada) {
      mensagens.push({ id, texto, privada });
    },
    async ultimaDoPaciente() {
      return null;
    },
    async templatesAprovados() {
      return new Map<string, number | null>();
    },
    async etiquetas() {},
  };
  return { armazem, chat, mensagens, disparos };
}

const comEstado = (armazem: Armazem, chat: Chat, estado?: 'seco' | 'ligado' | 'desligado'): DepsDoCiclo => ({
  armazem,
  chat,
  pausa: async () => undefined,
  ...(estado ? { estadoDaRotina: (_slug: string, id: string) => (id === ID_REGUA_SEM_CANDIDATO ? estado : ('desligado' as const)) } : {}),
});

/** 1º ciclo: a conversa ainda não está em Perdido (a régua só a «vê»); 2º: ela entrou em Perdido; 3º: 48 h depois. */
async function ate48h(slug: string, labels: string[], estado?: 'seco' | 'ligado' | 'desligado', modoDaCaixa: 'seco' | 'ligado' = 'ligado') {
  let etapa = '';
  const m = mundo(() => [bruta(1, { attrs: etapa ? { etapa } : {}, labels })]);
  const deps = comEstado(m.armazem, m.chat, estado);
  await cicloDaCaixa(deps, 2, slug, modoDaCaixa, U, new Date('2026-11-16T11:00:00Z'));
  etapa = 'Perdido';
  await cicloDaCaixa(deps, 2, slug, modoDaCaixa, U, new Date('2026-11-16T12:00:00Z'));
  const resumo = await cicloDaCaixa(deps, 2, slug, modoDaCaixa, U, new Date('2026-11-18T12:10:00Z'));
  return { ...m, resumo, deps };
}

test('worker, chave DESLIGADA (ou sem a leitura do estado): o candidato recebe o follow-up de 48 h como sempre, e nada é contado', async () => {
  for (const estado of [undefined, 'desligado' as const]) {
    const { mensagens, resumo } = await ate48h(SLUG, ['curriculo'], estado);
    assert.equal(mensagens.length, 1, String(estado));
    assert.equal(mensagens[0]!.privada, false);
    assert.equal(resumo.candidatoCalado, 0);
    assert.equal(resumo.candidatoCalaria, 0);
  }
});

test('worker, «só no papel»: a MESMA mensagem de sempre sai, e o ciclo conta quantas a chave calaria', async () => {
  const base = await ate48h(SLUG, ['curriculo'], 'desligado');
  const seco = await ate48h(SLUG, ['curriculo'], 'seco');
  assert.deepEqual(seco.mensagens, base.mensagens);
  assert.deepEqual(seco.disparos, base.disparos);
  assert.equal(seco.resumo.candidatoCalaria, 1);
  assert.equal(seco.resumo.candidatoCalado, 0);
});

test('worker, LIGADA: nada sai para o candidato, nada é registrado (a regra segue valendo se a equipe tirar a etiqueta) e o ciclo conta', async () => {
  const { mensagens, disparos, resumo } = await ate48h(SLUG, ['curriculo'], 'ligado');
  assert.deepEqual(mensagens, []);
  assert.deepEqual(disparos, []);
  assert.ok(resumo.candidatoCalado >= 1);
  assert.equal(resumo.candidatoCalaria, 0);
});

/** como `varrer()` faz: portas NOVAS a cada ciclo (`{ ...deps }`), nunca o mesmo objeto */
const cicloComPortasNovas = (deps: DepsDoCiclo, slug: string, quando: string) => cicloDaCaixa({ ...deps }, 2, slug, 'ligado', U, new Date(quando));

test('worker, LIGADA: 65 ciclos seguidos (portas novas a cada um, como em produção) anotam o mesmo candidato UMA vez; um 2º «Perdido» da mesma conversa é outro evento', async () => {
  let etapa = '';
  const m = mundo(() => [bruta(1, { attrs: etapa ? { etapa } : {}, labels: ['curriculo'] })]);
  const deps = comEstado(m.armazem, m.chat, 'ligado');
  await cicloComPortasNovas(deps, SLUG, '2026-11-16T11:00:00Z');
  etapa = 'Perdido';
  await cicloComPortasNovas(deps, SLUG, '2026-11-16T12:00:00Z');
  let calados = 0;
  let ciclosComDecisao = 0;
  for (let i = 0; i < 65; i++) {
    const r = await cicloComPortasNovas(deps, SLUG, new Date(new Date('2026-11-18T12:10:00Z').getTime() + i * 10 * 60_000).toISOString());
    calados += r.candidatoCalado;
    ciclosComDecisao += r.candidatoCalado > 0 ? 1 : 0;
  }
  assert.equal(calados, 1, 'um evento = uma anotação, mesmo com portas novas a cada ciclo');
  assert.equal(ciclosComDecisao, 1);
  assert.deepEqual(m.mensagens, []);
  // a equipe reabre e a conversa volta a «Perdido» depois: outra chave de evento, outra anotação
  etapa = 'Sofia qualifica';
  await cicloComPortasNovas(deps, SLUG, '2026-11-18T20:00:00Z');
  etapa = 'Perdido';
  await cicloComPortasNovas(deps, SLUG, '2026-11-19T12:00:00Z');
  const segundo = await cicloComPortasNovas(deps, SLUG, '2026-11-21T12:10:00Z');
  assert.equal(segundo.candidatoCalado, 1, 'o 2º evento não some do log');
  // um reinício do servidor esquece e anota de novo (a memória é do processo)
  _esquecerCandidatosNotados();
  const depoisDoReinicio = await cicloComPortasNovas(deps, SLUG, '2026-11-21T12:20:00Z');
  assert.equal(depoisDoReinicio.candidatoCalado, 1);
});

test('worker, «só no papel»: a mesma decisão repetida a cada ciclo (portas novas) conta UMA vez, e a mensagem de sempre sai uma vez só', async () => {
  const seco = await ate48h(SLUG, ['curriculo'], 'seco');
  assert.equal(seco.resumo.candidatoCalaria, 1);
  const outro = await cicloDaCaixa({ ...seco.deps }, 2, SLUG, 'ligado', U, new Date('2026-11-18T12:20:00Z'));
  assert.equal(outro.candidatoCalaria, 0);
  assert.equal(seco.mensagens.length, 1);
});

test('worker, LIGADA: a mesma conversa SEM a etiqueta recebe o follow-up (a chave não cala paciente)', async () => {
  const { mensagens, resumo } = await ate48h(SLUG, ['sem-resposta'], 'ligado');
  assert.equal(mensagens.length, 1);
  assert.equal(resumo.candidatoCalado, 0);
});

test('worker, LIGADA e depois a equipe tira a etiqueta: o follow-up ainda dentro do prazo sai', async () => {
  let etiquetas = ['curriculo'];
  let etapa = '';
  const m = mundo(() => [bruta(1, { attrs: etapa ? { etapa } : {}, labels: etiquetas })]);
  const deps = comEstado(m.armazem, m.chat, 'ligado');
  await cicloDaCaixa(deps, 2, SLUG, 'ligado', U, new Date('2026-11-16T11:00:00Z'));
  etapa = 'Perdido';
  await cicloDaCaixa(deps, 2, SLUG, 'ligado', U, new Date('2026-11-16T12:00:00Z'));
  await cicloDaCaixa(deps, 2, SLUG, 'ligado', U, new Date('2026-11-18T12:10:00Z'));
  assert.equal(m.mensagens.length, 0);
  etiquetas = [];
  await cicloDaCaixa(deps, 2, SLUG, 'ligado', U, new Date('2026-11-18T12:20:00Z'));
  assert.equal(m.mensagens.length, 1);
});

test('worker: Caxias e Petrópolis NUNCA entram, mesmo com a chave «ligada» para elas', async () => {
  for (const slug of ['doutor-hernia-caxias', 'doutor-hernia-petropolis']) {
    const { mensagens, resumo } = await ate48h(slug, ['curriculo'], 'ligado');
    assert.equal(mensagens.length, 1, slug);
    assert.equal(resumo.candidatoCalado, 0, slug);
    assert.equal(resumo.candidatoCalaria, 0, slug);
  }
});

test('worker, LIGADA: lembrete de consulta de quem voltou como paciente sai normalmente, com a etiqueta ainda na conversa', async () => {
  const m = mundo(() => [bruta(1, { attrs: CONSULTA, labels: ['curriculo'] })]);
  const deps = comEstado(m.armazem, m.chat, 'ligado');
  await cicloDaCaixa(deps, 2, SLUG, 'ligado', U, new Date('2026-11-16T17:20:00Z'));
  const resumo = await cicloDaCaixa(deps, 2, SLUG, 'ligado', U, new Date('2026-11-16T17:40:00Z'));
  assert.equal(m.mensagens.length, 1);
  assert.match(m.mensagens[0]!.texto, /A sua consulta é amanhã\./);
  assert.equal(resumo.candidatoCalado, 0);
});
