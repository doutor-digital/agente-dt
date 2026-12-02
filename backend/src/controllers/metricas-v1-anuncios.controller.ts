/**
 * API Doutor Digital de Métricas da Meta — ANÚNCIOS (`/api/v1/anuncios/*`, P4). Leitura AO VIVO da Meta (cache 10 min para hoje/ontem, 6 h para período fechado, recuo
 * quando o uso da Meta passa de 75%), na moeda da conta de anúncios, só agregados.
 *
 *   GET  /api/v1/anuncios/resumo      investido, impressões, alcance, cliques, CTR, CPC, conversas iniciadas, leads e custo por contato (+ período anterior)
 *   GET  /api/v1/anuncios/campanhas   o mesmo, por campanha (ordenar=gasto|conversas|leads|cliques|impressoes|cpl, limite, cursor)
 *   GET  /api/v1/anuncios/anuncios    o mesmo, por anúncio, com nome e miniatura (com `expiraEm`)
 *   GET  /api/v1/anuncios/serie       por dia (ou semana/mês), do gráfico
 *   GET  /api/v1/anuncios/contas      as contas de anúncios que o token da clínica enxerga (para a gestão escolher) — nunca o token
 *   POST /api/v1/anuncios/conta       a gestão escolhe (ou troca) a conta de anúncios da clínica: {unidade, conta}
 *
 * QUEM PODE: a mesma porta do resto de `/v1` (`abrir`): login do Chatwoot + membro da conta + gestão. A ÚNICA escrita da API é o POST da conta de anúncios, e ela só aceita
 * um id que está na lista que o token da própria clínica enxerga (`validarEscolha`): id arbitrário é recusado.
 */
import type { Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { diaEmBelem } from '../lib/chatwoot-hoje.js';
import {
  MOTIVO_ACESSO_AMPLO, acessoAmplo, contaJaLigadaAOutra, contasDoToken, nomeDeQuemEscolheu, resolverCredencialDeAnuncio, statusDaConta, tokenDeAnuncioDaUnidadeEnv, validarEscolha, vinculosDasUnidades,
  type CredencialDeAnuncio,
} from '../lib/meta-ads-conta.js';
import { infoDaConta, lerInsights, miniaturasDosAnuncios, type CodigoDeFalha, type LeituraDeInsights, type Nivel } from '../lib/meta-insights.js';
import { ehErro, envelope, paramTexto, resolverComparar, resolverGranularidade, resolverPeriodoV1, resumirFonte, type Fonte, type Janela } from '../lib/metricas-v1.js';
import {
  AVISO_META_NAO_E_CRM, CODIGO_DA_FONTE, DEFINICOES_DOS_ANUNCIOS, compararMetricas, contadoresDaLinha, contadoresVazios, itensDe, metricasDe, moedaDasLinhas, montarSerie,
  ordenarItens, paginar, resolverCursor, resolverLimite, resolverOrdem, somarContadores, totaisPorMoedaDeAnuncios, type Contadores,
} from '../lib/metricas-v1-anuncios.js';
import { abrir, falhou, parametroInvalido, unidadesDaConta, type Aberto, type UnidadeCarregada } from './metricas-v1.controller.js';

// ── a conta de anúncios de cada unidade ──────────────────────────────────────────────────────────

interface Preparada {
  u: UnidadeCarregada;
  cred: CredencialDeAnuncio;
  vinculo: { adAccountId: string; nome: string | null; moeda: string | null; escolhidoPor: string; escolhidoEm: Date } | null;
}

async function preparar(unidades: UnidadeCarregada[]): Promise<Preparada[]> {
  const vinculos = await vinculosDasUnidades(unidades.map((u) => u.id));
  return unidades.map((u) => {
    const vinculo = vinculos.get(u.id) ?? null;
    return { u, vinculo, cred: resolverCredencialDeAnuncio(u.slug, process.env, u.metaAccessToken, vinculo?.adAccountId ?? null) };
  });
}

type EstadoDaConta = 'ok' | 'escolher' | 'sem_token' | 'erro';
interface ContaDeAnuncioDaUnidade {
  estado: EstadoDaConta;
  /** de onde vem a conta: a escolha pela tela (`tabela`) ou o ambiente do servidor; `null` = ainda não há */
  origem: 'tabela' | 'ambiente' | null;
  nome: string | null;
  moeda: string | null;
  situacao: string | null;
  /** só quando a conta foi escolhida pela tela */
  escolhidoPor: string | null;
  escolhidoEm: string | null;
}

const contaSemLeitura = (p: Preparada, estado: EstadoDaConta): ContaDeAnuncioDaUnidade => ({
  estado, origem: 'conta' in p.cred ? p.cred.origem : null, nome: p.vinculo?.nome ?? null, moeda: p.vinculo?.moeda ?? null, situacao: null,
  escolhidoPor: p.vinculo && 'conta' in p.cred && p.cred.origem === 'tabela' ? nomeDeQuemEscolheu(p.vinculo.escolhidoPor) : null,
  escolhidoEm: p.vinculo && 'conta' in p.cred && p.cred.origem === 'tabela' ? p.vinculo.escolhidoEm.toISOString() : null,
});

const motivoSemCredencial = (p: Preparada): { estado: EstadoDaConta; fonte: Fonte } | null => {
  if ('conta' in p.cred) return null;
  const escolher = p.cred.estado === 'escolher';
  return {
    estado: escolher ? 'escolher' : 'sem_token',
    fonte: escolher
      ? { fonte: 'meta_ads', estado: 'conectar', modo: 'ao_vivo', atualizadoEm: null, motivo: 'falta escolher a conta de anúncios da clínica', codigo: 'escolher_conta' }
      : { fonte: 'meta_ads', estado: 'conectar', modo: 'ao_vivo', atualizadoEm: null, motivo: 'falta o token da Meta desta clínica', codigo: 'falta_credencial' },
  };
};

const MOTIVO_DA_FALHA: Record<CodigoDeFalha, string> = {
  token: 'a Meta recusou o acesso desta clínica (token vencido ou sem permissão)',
  limite: 'a Meta pediu para esperar um pouco (limite de uso)',
  pedido: 'a Meta não aceitou o pedido: confira a conta de anúncios',
  meta: 'a Meta não respondeu direito agora',
  rede: 'não consegui falar com a Meta agora',
};

/**
 * O estado da fonte de UMA unidade: `atual` é a leitura do período pedido; `extras` são as leituras de apoio (o período anterior, da comparação).
 * Só a falha da leitura ATUAL derruba a fonte para `erro`; se só a de apoio falhou, os números principais valem e a fonte fica `parcial`.
 */
function fonteDasLeituras(atual: LeituraDeInsights, extras: LeituraDeInsights[] = []): Fonte {
  if (!atual.ok) return { fonte: 'meta_ads', estado: 'erro', modo: 'ao_vivo', atualizadoEm: null, motivo: atual.motivo, codigo: CODIGO_DA_FONTE[atual.codigo] };
  const lidoEm = new Date(Math.min(atual.lidoEm, ...extras.filter((l): l is Extract<LeituraDeInsights, { ok: true }> => l.ok).map((l) => l.lidoEm))).toISOString();
  const apoio = extras.find((l) => !l.ok);
  if (apoio && !apoio.ok) return { fonte: 'meta_ads', estado: 'parcial', modo: 'ao_vivo', atualizadoEm: lidoEm, motivo: `o período pedido veio, mas o período anterior não: ${apoio.motivo}`, codigo: 'comparacao_indisponivel' };
  const oks = [atual, ...extras.filter((l): l is Extract<LeituraDeInsights, { ok: true }> => l.ok)];
  if (oks.some((l) => l.desatualizada)) return { fonte: 'meta_ads', estado: 'parcial', modo: 'ao_vivo', atualizadoEm: lidoEm, motivo: 'a Meta pediu para a gente recuar: estes números são da última leitura, podem estar desatualizados', codigo: 'desatualizada' };
  if (oks.some((l) => l.parcial)) return { fonte: 'meta_ads', estado: 'parcial', modo: 'ao_vivo', atualizadoEm: lidoEm, motivo: 'a clínica tem mais anúncios do que a leitura aguenta de uma vez: os números podem estar abaixo do real', codigo: 'leitura_parcial' };
  return { fonte: 'meta_ads', estado: 'ok', modo: 'ao_vivo', atualizadoEm: lidoEm, motivo: null, codigo: null };
}

/**
 * O resumo da fonte entre as unidades (`resumirFonte`) COM o código fixo: quando todas as que não estão ok têm o MESMO motivo, o código dele vai junto
 * (quem consome decide pelo código, não pelo texto); mistura de motivos = sem código (o de cada unidade está em `dados.unidades[].fonte`).
 */
function resumoDaFonte(porUnidade: readonly Fonte[]): Fonte {
  const r = resumirFonte('meta_ads', porUnidade);
  const codigos = [...new Set(porUnidade.filter((f) => f.estado !== 'ok').map((f) => f.codigo ?? null))];
  return { ...r, codigo: r.estado === 'ok' ? null : codigos.length === 1 ? codigos[0]! : null };
}

const lerDaConta = (p: Preparada & { cred: { token: string; conta: string } }, nivel: Nivel, j: Janela, porDia = false) =>
  lerInsights({ conta: p.cred.conta, token: p.cred.token, nivel, de: j.de, ate: j.ate, porDia });

/** A conta de anúncios da unidade, com o que a Meta disse (nome, moeda, situação). Falha de leitura da conta não derruba nada: cai para o que foi guardado. */
async function descreverConta(p: Preparada & { cred: { token: string; conta: string; origem: 'tabela' | 'ambiente' } }, moedaDasLeituras: string | null): Promise<ContaDeAnuncioDaUnidade> {
  const info = await infoDaConta(p.cred.conta, p.cred.token);
  const base = contaSemLeitura(p, 'ok');
  return { ...base, nome: info.nome ?? base.nome, moeda: info.moeda ?? moedaDasLeituras ?? base.moeda, situacao: info.situacao !== null ? statusDaConta(info.situacao).rotulo : null };
}

const comCredencial = (p: Preparada): p is Preparada & { cred: { token: string; conta: string; origem: 'tabela' | 'ambiente' } } => 'conta' in p.cred;

const FUSO_DOS_ANUNCIOS = 'conta_de_anuncios';
const AVISO_DIAS = 'Os dias dos anúncios são os do fuso da conta de anúncios na Meta (não o dia de Belém); o período «hoje» ainda está andando e muda a cada leitura (cache de 10 min).';

// ── GET /v1/anuncios/resumo ──────────────────────────────────────────────────────────────────────

/** O alcance da linha única do nível conta (sem `time_increment`): é o alcance do PERÍODO inteiro, da própria Meta. Sem linha = não houve veiculação. */
function contadoresDoPeriodo(l: LeituraDeInsights & { ok: true }): Contadores {
  const c = l.linhas.map(contadoresDaLinha).filter((x): x is Contadores => !!x);
  if (c.length === 1) return c[0]!;
  // mais de uma linha não deveria acontecer neste nível; se vier, soma (e o alcance, que não soma, sai null)
  return c.length === 0 ? { ...contadoresVazios(), alcance: 0 } : somarContadores(c);
}

export async function anunciosResumoV1Handler(req: Request, res: Response): Promise<void> {
  const a = await abrir(req, res);
  if (!a) return;
  const periodo = resolverPeriodoV1(req.query, Date.now());
  if (ehErro(periodo)) return parametroInvalido(res, periodo);
  const comparar = resolverComparar(req.query.comparar);
  if (ehErro(comparar)) return parametroInvalido(res, comparar);
  try {
    const unidades = await unidadesDaConta(req, res, a);
    if (!unidades) return;
    const preparadas = await preparar(unidades);
    const avisos: string[] = [AVISO_META_NAO_E_CRM, AVISO_DIAS];
    const dados = await Promise.all(
      preparadas.map(async (p) => {
        const sem = motivoSemCredencial(p);
        if (sem || !comCredencial(p)) {
          return { unidade: p.u.slug, nome: p.u.name, fonte: sem!.fonte, contaDeAnuncio: contaSemLeitura(p, sem!.estado), moeda: null as string | null, metricas: null, comparacao: null, motivo: sem!.fonte.motivo, contadores: null as Contadores | null, contaId: undefined as string | undefined };
        }
        const [atual, anterior] = await Promise.all([lerDaConta(p, 'account', periodo), comparar ? lerDaConta(p, 'account', periodo.anterior) : Promise.resolve(null)]);
        const fonte = fonteDasLeituras(atual, anterior ? [anterior] : []);
        if (!atual.ok) {
          const conta = { ...(await descreverConta(p, null)), estado: 'erro' as const };
          return { unidade: p.u.slug, nome: p.u.name, fonte, contaDeAnuncio: conta, moeda: conta.moeda, metricas: null, comparacao: null, motivo: atual.motivo, contadores: null, contaId: undefined };
        }
        const moeda = moedaDasLinhas(atual.linhas, null, p.vinculo?.moeda ?? null);
        const conta = await descreverConta(p, moeda);
        const m = conta.moeda ?? moeda;
        const c = contadoresDoPeriodo(atual);
        const metricas = metricasDe(c, m);
        const comparacao = anterior && anterior.ok ? compararMetricas(metricas, metricasDe(contadoresDoPeriodo(anterior), m), periodo.anterior) : null;
        if (anterior && !anterior.ok) avisos.push(`${p.u.slug}: não consegui ler o período anterior (${anterior.motivo}).`);
        if (!m) avisos.push(`${p.u.slug}: a Meta não disse a moeda da conta; os valores em dinheiro vão null.`);
        return { unidade: p.u.slug, nome: p.u.name, fonte, contaDeAnuncio: conta, moeda: m, metricas, comparacao, motivo: null, contadores: c, contaId: p.cred.conta };
      }),
    );
    const repetidas = new Map<string, string[]>();
    for (const d of dados) if (d.contaId) repetidas.set(d.contaId, [...(repetidas.get(d.contaId) ?? []), d.unidade]);
    for (const quais of repetidas.values()) if (quais.length > 1) avisos.push(`As unidades ${quais.join(', ')} usam a MESMA conta de anúncios: no total por moeda ela conta uma vez só.`);
    res.json(
      envelope({
        conta: a.conta,
        unidades: unidades.map((u) => u.slug),
        periodo,
        fuso: FUSO_DOS_ANUNCIOS,
        dados: {
          unidades: dados.map(({ contadores: _c, contaId: _i, ...resto }) => resto),
          totaisPorMoeda: totaisPorMoedaDeAnuncios(dados.map((d) => ({ moeda: d.moeda, contadores: d.contadores, conta: d.contaId }))),
          definicoes: DEFINICOES_DOS_ANUNCIOS,
        },
        fontes: [resumoDaFonte(dados.map((d) => d.fonte))],
        avisos,
      }),
    );
  } catch (e) {
    falhou(res, e, 'anuncios/resumo');
  }
}

// ── GET /v1/anuncios/campanhas e /anuncios ───────────────────────────────────────────────────────

async function listaDeItens(req: Request, res: Response, nivel: 'campaign' | 'ad'): Promise<void> {
  const a = await abrir(req, res);
  if (!a) return;
  const periodo = resolverPeriodoV1(req.query, Date.now());
  if (ehErro(periodo)) return parametroInvalido(res, periodo);
  const ordem = resolverOrdem(req.query.ordenar);
  if (typeof ordem === 'object') return parametroInvalido(res, ordem);
  const limite = resolverLimite(req.query.limite);
  if (typeof limite === 'object') return parametroInvalido(res, limite);
  const cursor = resolverCursor(req.query.cursor);
  if (typeof cursor === 'object') return parametroInvalido(res, cursor);
  const oQue = nivel === 'ad' ? 'anuncios/anuncios' : 'anuncios/campanhas';
  try {
    const unidades = await unidadesDaConta(req, res, a);
    if (!unidades) return;
    // o cursor é um deslocamento que vale PARA UMA clínica: com várias, quem pagina informa `unidade`
    if (cursor > 0 && unidades.length > 1) return parametroInvalido(res, { erro: { campo: 'unidade', motivo: 'com cursor informe a unidade: o cursor vale por clínica' } });
    const preparadas = await preparar(unidades);
    const avisos: string[] = [AVISO_META_NAO_E_CRM, AVISO_DIAS, 'O alcance de cada linha é o da própria linha no período inteiro, e não se soma: a soma das linhas é maior que o alcance da conta.'];
    let proximo: string | null = null;
    let haMaisEmAlguma = false;
    if (req.query.comparar !== undefined) avisos.push('comparar vale só em /v1/anuncios/resumo e /v1/anuncios/serie; aqui foi ignorado.');
    const dados = await Promise.all(
      preparadas.map(async (p) => {
        const sem = motivoSemCredencial(p);
        if (sem || !comCredencial(p)) {
          return { unidade: p.u.slug, nome: p.u.name, fonte: sem!.fonte, contaDeAnuncio: contaSemLeitura(p, sem!.estado), moeda: null as string | null, total: null as number | null, itens: [], motivo: sem!.fonte.motivo };
        }
        const l = await lerDaConta(p, nivel, periodo);
        const fonte = fonteDasLeituras(l);
        if (!l.ok) return { unidade: p.u.slug, nome: p.u.name, fonte, contaDeAnuncio: { ...(await descreverConta(p, null)), estado: 'erro' as const }, moeda: null, total: null as number | null, itens: [], motivo: l.motivo };
        const moeda = moedaDasLinhas(l.linhas, null, p.vinculo?.moeda ?? null);
        const conta = await descreverConta(p, moeda);
        const m = conta.moeda ?? moeda;
        const todos = ordenarItens(itensDe(l.linhas, nivel, m), ordem);
        const pg = paginar(todos, cursor, limite);
        if (pg.proximo) {
          proximo = pg.proximo;
          haMaisEmAlguma = true;
        }
        let itens = pg.itens;
        if (nivel === 'ad') {
          const mini = await miniaturasDosAnuncios(itens.map((x) => x.id), p.cred.token, undefined, undefined, p.cred.conta);
          itens = itens.map((x) => ({ ...x, miniatura: mini.get(x.id) ?? null }));
        }
        return { unidade: p.u.slug, nome: p.u.name, fonte, contaDeAnuncio: conta, moeda: m, total: todos.length, itens, motivo: null };
      }),
    );
    // com várias clínicas só vem a 1ª página de cada uma; para paginar, `?unidade=`
    if (unidades.length > 1 && haMaisEmAlguma) {
      proximo = null;
      avisos.push('Há mais itens em alguma clínica do que o limite desta página: para ver o resto, peça uma clínica de cada vez (?unidade=) e use o cursor.');
    }
    res.json(
      envelope({
        conta: a.conta,
        unidades: unidades.map((u) => u.slug),
        periodo,
        fuso: FUSO_DOS_ANUNCIOS,
        dados: { unidades: dados.map((d) => ({ ...d, [nivel === 'ad' ? 'anuncios' : 'campanhas']: d.itens, itens: undefined })), ordenadoPor: ordem },
        fontes: [resumoDaFonte(dados.map((d) => d.fonte))],
        avisos,
        pagina: { proximo, limite },
      }),
    );
  } catch (e) {
    falhou(res, e, oQue);
  }
}

export const anunciosCampanhasV1Handler = (req: Request, res: Response): Promise<void> => listaDeItens(req, res, 'campaign');
export const anunciosAnunciosV1Handler = (req: Request, res: Response): Promise<void> => listaDeItens(req, res, 'ad');

// ── GET /v1/anuncios/serie ───────────────────────────────────────────────────────────────────────

export async function anunciosSerieV1Handler(req: Request, res: Response): Promise<void> {
  const a = await abrir(req, res);
  if (!a) return;
  const periodo = resolverPeriodoV1(req.query, Date.now());
  if (ehErro(periodo)) return parametroInvalido(res, periodo);
  const granularidade = resolverGranularidade(req.query.granularidade === undefined ? 'dia' : req.query.granularidade);
  if (ehErro(granularidade)) return parametroInvalido(res, granularidade);
  const comparar = resolverComparar(req.query.comparar);
  if (ehErro(comparar)) return parametroInvalido(res, comparar);
  try {
    const unidades = await unidadesDaConta(req, res, a);
    if (!unidades) return;
    const preparadas = await preparar(unidades);
    const hoje = diaEmBelem(Date.now());
    const avisos: string[] = [AVISO_META_NAO_E_CRM, AVISO_DIAS, 'O alcance só aparece no ponto diário e NÃO se soma entre dias: semana, mês e total vão null (veja o alcance do período em /v1/anuncios/resumo).'];
    const dados = await Promise.all(
      preparadas.map(async (p) => {
        const sem = motivoSemCredencial(p);
        if (sem || !comCredencial(p)) {
          return { unidade: p.u.slug, nome: p.u.name, fonte: sem!.fonte, contaDeAnuncio: contaSemLeitura(p, sem!.estado), moeda: null as string | null, serie: [], anterior: null, motivo: sem!.fonte.motivo };
        }
        const [atual, antes] = await Promise.all([lerDaConta(p, 'account', periodo, true), comparar ? lerDaConta(p, 'account', periodo.anterior, true) : Promise.resolve(null)]);
        const fonte = fonteDasLeituras(atual, antes ? [antes] : []);
        if (!atual.ok) return { unidade: p.u.slug, nome: p.u.name, fonte, contaDeAnuncio: { ...(await descreverConta(p, null)), estado: 'erro' as const }, moeda: null, serie: [], anterior: null, motivo: atual.motivo };
        const moeda = moedaDasLinhas(atual.linhas, null, p.vinculo?.moeda ?? null);
        const conta = await descreverConta(p, moeda);
        const m = conta.moeda ?? moeda;
        const anterior = antes && antes.ok ? montarSerie(antes.linhas, periodo.anterior, granularidade, m, hoje) : null;
        if (antes && !antes.ok) avisos.push(`${p.u.slug}: não consegui ler o período anterior (${antes.motivo}).`);
        return { unidade: p.u.slug, nome: p.u.name, fonte, contaDeAnuncio: conta, moeda: m, serie: montarSerie(atual.linhas, periodo, granularidade, m, hoje), anterior, motivo: null };
      }),
    );
    res.json(envelope({ conta: a.conta, unidades: unidades.map((u) => u.slug), periodo, granularidade, fuso: FUSO_DOS_ANUNCIOS, dados: { unidades: dados }, fontes: [resumoDaFonte(dados.map((d) => d.fonte))], avisos }));
  } catch (e) {
    falhou(res, e, 'anuncios/serie');
  }
}

// ── GET /v1/anuncios/contas e POST /v1/anuncios/conta (a escolha da gestão) ──────────────────────

/** A unidade de UM pedido de escolha: a do corpo (POST) ou da query (GET), que tem de ser desta conta. */
async function unidadeUnica(req: Request, res: Response, a: Aberto, slug: unknown): Promise<UnidadeCarregada | null> {
  const s = paramTexto(slug);
  if (typeof s !== 'string') {
    res.status(400).json({ error: 'parametro_invalido', campo: 'unidade', motivo: 'informe o slug da unidade' });
    return null;
  }
  const lista = await unidadesDaConta({ query: { unidade: s } } as unknown as Request, res, a);
  return lista?.[0] ?? null;
}

export async function anunciosContasV1Handler(req: Request, res: Response): Promise<void> {
  const a = await abrir(req, res);
  if (!a) return;
  try {
    const u = await unidadeUnica(req, res, a, req.query.unidade);
    if (!u) return;
    const [p] = await preparar([u]);
    const token = tokenDeAnuncioDaUnidadeEnv(u.slug, process.env, u.metaAccessToken);
    const atual = contaSemLeitura(p!, 'conta' in p!.cred ? 'ok' : p!.cred.estado === 'sem_token' ? 'sem_token' : 'escolher');
    if (!token) {
      res.json(envelope({ conta: a.conta, unidades: [u.slug], dados: { unidade: u.slug, nome: u.name, atual, opcoes: null, motivo: 'falta o token da Meta desta clínica: a Doutor Digital precisa conectar' }, fontes: [{ fonte: 'meta_ads', estado: 'conectar', modo: 'ao_vivo', atualizadoEm: null, motivo: 'falta o token da Meta desta clínica', codigo: 'falta_credencial' }] }));
      return;
    }
    const l = await contasDoToken(token);
    if (l.ok && acessoAmplo(l)) {
      res.json(envelope({ conta: a.conta, unidades: [u.slug], dados: { unidade: u.slug, nome: u.name, atual, opcoes: null, motivo: MOTIVO_ACESSO_AMPLO }, fontes: [{ fonte: 'meta_ads', estado: 'conectar', modo: 'ao_vivo', atualizadoEm: null, motivo: MOTIVO_ACESSO_AMPLO, codigo: 'acesso_amplo' }] }));
      return;
    }
    if (!l.ok) {
      res.json(envelope({ conta: a.conta, unidades: [u.slug], dados: { unidade: u.slug, nome: u.name, atual, opcoes: null, motivo: l.motivo }, fontes: [{ fonte: 'meta_ads', estado: 'erro', modo: 'ao_vivo', atualizadoEm: null, motivo: l.motivo, codigo: l.codigo === 'token' ? 'token_recusado' : 'meta_indisponivel' }] }));
      return;
    }
    const escolhida = 'conta' in p!.cred ? p!.cred.conta : null;
    res.json(
      envelope({
        conta: a.conta,
        unidades: [u.slug],
        dados: {
          unidade: u.slug,
          nome: u.name,
          atual,
          // o id é o que o POST devolve; só a gestão chega aqui. O token nunca sai.
          opcoes: l.contas.map((c) => ({ id: c.id, nome: c.nome, moeda: c.moeda, situacao: c.situacao, ativa: c.ativa, escolhida: c.id === escolhida })),
          motivo: l.contas.length ? null : 'o acesso desta clínica não enxerga nenhuma conta de anúncios: a Doutor Digital precisa liberar a conta de anúncios para esse acesso',
        },
        fontes: [{ fonte: 'meta_ads', estado: 'ok', modo: 'ao_vivo', atualizadoEm: new Date().toISOString(), motivo: null, codigo: null }],
        avisos: l.parcial ? ['A clínica tem mais contas de anúncios do que a lista mostra.'] : [],
      }),
    );
  } catch (e) {
    falhou(res, e, 'anuncios/contas');
  }
}

export async function anunciosEscolherContaV1Handler(req: Request, res: Response): Promise<void> {
  const a = await abrir(req, res);
  if (!a) return;
  try {
    const corpo = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {};
    const u = await unidadeUnica(req, res, a, corpo.unidade);
    if (!u) return;
    const token = tokenDeAnuncioDaUnidadeEnv(u.slug, process.env, u.metaAccessToken);
    if (!token) {
      res.status(409).json({ error: 'falta o token da Meta desta clínica: a Doutor Digital precisa conectar antes de escolher a conta de anúncios' });
      return;
    }
    // só vale uma conta que o token DESTA clínica enxerga: não se grava id arbitrário
    const v = await validarEscolha(corpo.conta, token);
    if (!v.ok) {
      res.status(v.status).json({ error: v.motivo });
      return;
    }
    const JA_LIGADA = 'esta conta de anúncios já está ligada a outra clínica: cada conta é de uma clínica só';
    if (await contaJaLigadaAOutra(u.id, u.slug, v.conta.id)) {
      res.status(409).json({ error: JA_LIGADA });
      return;
    }
    const [anterior] = await preparar([u]);
    const por = a.quem.email ? `${a.quem.nome} <${a.quem.email}>` : a.quem.nome;
    let gravado;
    try {
      gravado = await prisma.unitMetaAdsConta.upsert({
        where: { unitId: u.id },
        create: { unitId: u.id, adAccountId: v.conta.id, nome: v.conta.nome, moeda: v.conta.moeda, escolhidoPor: por },
        update: { adAccountId: v.conta.id, nome: v.conta.nome, moeda: v.conta.moeda, escolhidoPor: por, escolhidoEm: new Date() },
      });
    } catch (e) {
      // duas escolhas ao mesmo tempo: o índice único da conta segura a segunda (conta já ligada); a chave da unidade, uma escolha simultânea da MESMA clínica
      if ((e as { code?: string })?.code === 'P2002') {
        const alvo = JSON.stringify((e as { meta?: { target?: unknown } })?.meta?.target ?? '');
        res.status(409).json({ error: /ad_account_id/.test(alvo) ? JA_LIGADA : 'a escolha desta clínica mudou ao mesmo tempo: tente de novo' });
        return;
      }
      throw e;
    }
    logger.info({ unidade: u.slug, quem: a.quem.nome, trocou: !!anterior && 'conta' in anterior.cred, origemAnterior: anterior && 'conta' in anterior.cred ? anterior.cred.origem : null }, 'metricas v1: conta de anúncios escolhida pela gestão');
    res.json(
      envelope({
        conta: a.conta,
        unidades: [u.slug],
        dados: {
          unidade: u.slug,
          nome: u.name,
          atual: { estado: 'ok', origem: 'tabela', nome: v.conta.nome, moeda: v.conta.moeda, situacao: v.conta.situacao, escolhidoPor: a.quem.nome, escolhidoEm: gravado.escolhidoEm.toISOString() } satisfies ContaDeAnuncioDaUnidade,
          trocouDe: anterior && 'conta' in anterior.cred ? anterior.cred.origem : null,
        },
        fontes: [],
      }),
    );
  } catch (e) {
    falhou(res, e, 'anuncios/conta');
  }
}
