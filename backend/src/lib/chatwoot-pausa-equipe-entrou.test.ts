/**
 * 15/12/2026, regra «a equipe entrou: a Sofia fica desligada» no CRM novo (Chatwoot): a conversa RESOLVIDA deixa de devolver à Sofia; o paciente que chega por um anúncio
 * NOVO (referral `ad`) devolve — e paciente em tratamento nunca volta por isso (a trava do #773 vale também aqui).
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ETIQUETA_PAUSA, comVoltaPorAnuncio, pausar, reativarPorAnuncioNovo, resolverFicaComAEquipe, type ConversaDaPausa, type PortaDaPausa } from './chatwoot-pausa.js';
import { AUTOMACAO_EQUIPE_FICA, AUTOMACAO_EQUIPE_VOLTA_24H } from './equipe-entrou.js';
import { _semearParaTeste } from './automacoes-estado.js';

const CAIXAS = { 3: 'doutor-hernia-parauapebas', 5: 'doutor-hernia-caxias' };
const SLUG = 'doutor-hernia-parauapebas';
const aviso = (inbox = 3) => ({ event: 'conversation_updated', status: 'resolved', id: 50, inbox_id: inbox, labels: [ETIQUETA_PAUSA] });

beforeEach(() => _semearParaTeste([]));

function porta(c: Partial<ConversaDaPausa> = {}) {
  const feitos: string[] = [];
  const atual: ConversaDaPausa = { etiquetas: [ETIQUETA_PAUSA, 'quente'], atendente: 6, attrs: { ia_pausada_por: 'Lorena', ia_pausada_em: '2026-12-10T10:00:00Z' }, status: 'open', ...c };
  const p: PortaDaPausa = {
    conversa: async () => ({ ...atual, etiquetas: [...atual.etiquetas], attrs: { ...atual.attrs } }),
    etiquetas: async (_id, l) => { atual.etiquetas = l; feitos.push(`etiquetas ${l.join(',')}`); },
    atribuir: async () => undefined,
    atributos: async (_id, a) => { atual.attrs = a; feitos.push('attrs'); },
    nota: async (_id, t) => { feitos.push(`nota ${t}`); },
    agora: () => new Date('2026-12-15T12:00:00Z'),
  };
  return { p, feitos, atual };
}

test('conversa resolvida: no padrão («a Sofia fica») a pausa FICA; «como era antes» e a regra de 24 h seguem devolvendo ao resolver; Caxias não muda', () => {
  assert.equal(resolverFicaComAEquipe(aviso(), CAIXAS), true);
  _semearParaTeste([{ slug: SLUG, automacao: AUTOMACAO_EQUIPE_FICA, estado: 'desligado' }]);
  assert.equal(resolverFicaComAEquipe(aviso(), CAIXAS), false, 'como era antes');
  _semearParaTeste([{ slug: SLUG, automacao: AUTOMACAO_EQUIPE_VOLTA_24H, estado: 'ligado' }]);
  assert.equal(resolverFicaComAEquipe(aviso(), CAIXAS), false, 'no CRM a regra de 24 h não existe: vale como era antes');
  _semearParaTeste([]);
  assert.equal(resolverFicaComAEquipe(aviso(5), CAIXAS), false, 'Caxias (veto)');
  assert.equal(resolverFicaComAEquipe(aviso(9), CAIXAS), false, 'caixa fora do mapa não segura nada');
  assert.equal(resolverFicaComAEquipe({ event: 'conversation_updated' }, CAIXAS), false);
});

test('anúncio novo, padrão da rede: conversa pausada volta à Sofia, com nota que diz o porquê (e não «resolvida»)', async () => {
  const { p, feitos, atual } = porta();
  const r = await reativarPorAnuncioNovo({ conversa: 50, slug: SLUG, tipoDoReferral: 'ad' }, p);
  assert.equal(r, 'reativou');
  assert.deepEqual(atual.etiquetas, ['quente']);
  assert.equal(atual.attrs.ia_pausada_por, undefined);
  const nota = feitos.find((f) => f.startsWith('nota'))!;
  assert.match(nota, /IA reativada nesta conversa: o paciente chegou por um anúncio novo/);
  assert.doesNotMatch(nota, /resolvida/);
});

test('anúncio novo: paciente EM TRATAMENTO não volta (trava do #773) e a nota explica o anúncio, não a conversa resolvida', async () => {
  const { p, feitos, atual } = porta({ emTratamento: true });
  const r = await reativarPorAnuncioNovo({ conversa: 50, slug: SLUG, tipoDoReferral: 'ad' }, p);
  assert.equal(r, 'segue-pausada');
  assert.ok(atual.etiquetas.includes(ETIQUETA_PAUSA));
  const nota = feitos.find((f) => f.startsWith('nota'))!;
  assert.match(nota, /anúncio novo/);
  assert.match(nota, /já é paciente/);
});

test('anúncio novo: só referral de ANÚNCIO conta (post orgânico não), e só no padrão da rede', async () => {
  const post = porta();
  assert.equal(await reativarPorAnuncioNovo({ conversa: 50, slug: SLUG, tipoDoReferral: 'post' }, post.p), 'fora-da-regra');
  assert.equal(await reativarPorAnuncioNovo({ conversa: 50, slug: SLUG, tipoDoReferral: null }, post.p), 'fora-da-regra');
  assert.deepEqual(post.feitos, []);

  _semearParaTeste([{ slug: SLUG, automacao: AUTOMACAO_EQUIPE_FICA, estado: 'desligado' }]);
  const antes = porta();
  assert.equal(await reativarPorAnuncioNovo({ conversa: 50, slug: SLUG, tipoDoReferral: 'ad' }, antes.p), 'fora-da-regra');
  assert.deepEqual(antes.feitos, []);

  _semearParaTeste([]);
  const caxias = porta();
  assert.equal(await reativarPorAnuncioNovo({ conversa: 50, slug: 'doutor-hernia-caxias', tipoDoReferral: 'ad' }, caxias.p), 'fora-da-regra');
  assert.equal(await reativarPorAnuncioNovo({ conversa: 50, slug: undefined, tipoDoReferral: 'ad' }, caxias.p), 'fora-da-regra');
  assert.deepEqual(caxias.feitos, []);
});

test('anúncio novo numa conversa que não está pausada: não faz nada (a Sofia já atende)', async () => {
  const { p, feitos } = porta({ etiquetas: ['quente'], attrs: {} });
  assert.equal(await reativarPorAnuncioNovo({ conversa: 50, slug: SLUG, tipoDoReferral: 'ad' }, p), 'nao-estava-pausada');
  assert.deepEqual(feitos, []);
});

test('a volta por anúncio roda só na 1ª vez da mensagem e MESMO se a nota/etiqueta do anúncio falhar (o erro dela segue para quem chamou)', async () => {
  const feitos: string[] = [];
  const bom = comVoltaPorAnuncio(async (m: string) => (feitos.push(`aoAchar ${m}`), 'detalhe'), async (m: string) => void feitos.push(`devolver ${m}`));
  assert.equal(await bom('c1', null, true), 'detalhe');
  assert.deepEqual(feitos, ['aoAchar c1', 'devolver c1']);
  feitos.length = 0;
  await bom('c1', null, false);
  assert.deepEqual(feitos, ['aoAchar c1'], 'mensagem repetida (não é nova): não devolve de novo');

  feitos.length = 0;
  const quebrado = comVoltaPorAnuncio(async (m: string) => { feitos.push('aoAchar'); throw new Error(`nota recusada ${m}`); }, async () => void feitos.push('devolver'));
  await assert.rejects(quebrado('c2', null, true), /nota recusada c2/);
  assert.deepEqual(feitos, ['aoAchar', 'devolver'], 'a volta rodou apesar da falha');

  const devolverQuebra = comVoltaPorAnuncio(async () => 'ok', async () => { throw new Error('chatwoot fora'); });
  assert.equal(await devolverQuebra('c3', null, true), 'ok', 'falha da volta não derruba o resto');
});

test('a nota da pausa diz como devolver: na regra «fica» o botão ou o anúncio novo (resolver NÃO devolve); nas demais, como sempre', async () => {
  const dela = porta({ etiquetas: [], attrs: {} });
  await pausar(50, { tipo: 'celular' }, dela.p, { ficaAteDevolver: true });
  const nota = dela.feitos.find((f) => f.startsWith('nota'))!;
  assert.match(nota, /nota ⏸ IA pausada/);
  const outra = porta({ etiquetas: [], attrs: {} });
  const textos: string[] = [];
  outra.p.nota = async (_id, t) => void textos.push(t);
  await pausar(50, { tipo: 'celular' }, outra.p, { ficaAteDevolver: true });
  assert.match(textos[0]!, /Devolver para a Sofia.*anúncio novo.*resolver a conversa não devolve/);
  const antes = porta({ etiquetas: [], attrs: {} });
  const textos2: string[] = [];
  antes.p.nota = async (_id, t) => void textos2.push(t);
  await pausar(50, { tipo: 'celular' }, antes.p, {});
  assert.match(textos2[0]!, /até alguém reativar ou a conversa ser resolvida/);
});

test('resolverFicaComAEquipe lê a caixa dos três formatos de aviso (a mesma conta de `opcoesDaPausaDoAviso`)', () => {
  assert.equal(resolverFicaComAEquipe({ id: 50, inbox_id: 3 }, CAIXAS), true);
  assert.equal(resolverFicaComAEquipe({ id: 50, conversation: { inbox_id: 3 } }, CAIXAS), true);
  assert.equal(resolverFicaComAEquipe({ id: 50, inbox: { id: 3 } }, CAIXAS), true);
  assert.equal(resolverFicaComAEquipe({ id: 50, conversation: { inbox_id: 5 } }, CAIXAS), false, 'Caxias (veto)');
});
