/**
 * API Doutor Digital de Métricas da Meta — `GET /api/v1/...` (só leitura; P1 e P2 do desenho).
 *
 *   GET /api/v1/fontes                  por unidade da conta: quais fontes estão ok / faltam (sem token nem id)
 *   GET /api/v1/whatsapp/custos         custo e volume do WhatsApp por unidade, SEMPRE na moeda da WABA
 *   GET /api/v1/whatsapp/modelos        funil de entrega por modelo (ou o motivo de não haver número)
 *
 * QUEM PODE: só a gestão da conta, com o login do Chatwoot (`X-CW-Token/Client/Uid`) — a mesma regra das telas «Marketing» e «Gestor»
 * (`podeVerGestaoNaConta`). A `conta` da URL é só um PEDIDO: o servidor confere a sessão, confere que a pessoa é membro DELA e deriva daí as
 * unidades. A `X-Funil-Chave` (link avulso) NÃO abre nada aqui. Unidade de outra conta e conta alheia dão recusa, nunca dado.
 * LGPD: só números agregados (sem telefone, nome ou texto de paciente). Nenhum token nem id de WABA/conta/página sai nas respostas.
 */
import type { Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { contaPedida, contextoDaRequisicao, unidadeEDaConta } from '../lib/conta-da-requisicao.js';
import { conferirSessao, podeVerGestaoNaConta } from '../lib/chatwoot-sessao.js';
import { sessaoDosCabecalhos, type SessaoChatwoot } from '../lib/funil-chatwoot.js';
import { unidadesConfiguradas } from '../lib/chatwoot-unidades.js';
import { resolverCredencialDeAnuncio, vinculosDasUnidades } from '../lib/meta-ads-conta.js';
import { contaChatwootDoAmbiente, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { paginaDasMetricas } from '../lib/metricas-pagina.js';
import { moedaDaUnidade } from '../lib/whatsapp-moeda-db.js';
import { sondarInsightsDeModelo } from '../lib/whatsapp-modelos-insights.js';
import {
  ehErro, envelope, fontesDaUnidade, paramTexto, resolverComparar, resolverGranularidade, resolverPeriodoV1, resumirFonte,
  type Fonte, type FonteDeUnidade,
} from '../lib/metricas-v1.js';
import { fonteInstagramDaUnidade } from '../lib/metricas-v1-instagram-fonte.js';
import { agregarModelos, janelaConhecida, montarCustosDaUnidade, somarTotais, totaisPorMoeda, type LinhaDeCusto } from '../lib/metricas-v1-whatsapp.js';

export interface Aberto {
  ctx: ContextoChatwoot;
  conta: number;
  /** quem está logado (para a auditoria de quem escolheu a conta de anúncios); `id` e `papel` montam o `Acesso` das telas Gestor/Marketing (`/v1/funil`) */
  quem: { nome: string; email: string | null; id: number | null; papel: string | null };
  /** o login do Chatwoot da pessoa (as leituras do CRM vão com ele: ela só vê o que o Chatwoot deixa) */
  sessao: SessaoChatwoot;
}

/** A porta de entrada: sessão do Chatwoot válida + membro da conta pedida + gestão. Qualquer falha já respondeu. */
export async function abrir(req: Request, res: Response): Promise<Aberto | null> {
  res.set('Cache-Control', 'no-store');
  const desligado = contextoDaRequisicao({ query: {} });
  if (!('ctx' in desligado)) {
    res.status(desligado.status).json({ error: 'API de métricas desligada (CRM não configurado)' });
    return null;
  }
  if (contaPedida(req) === undefined) {
    res.status(400).json({ error: 'conta inválida' });
    return null;
  }
  const sessao = sessaoDosCabecalhos((n) => req.get(n));
  if (!sessao) {
    res.status(403).json({ error: 'abra as métricas pelo CRM, com o seu login' });
    return null;
  }
  const r = await conferirSessao(req, res, sessao, 403);
  if (!r) return null;
  if (!podeVerGestaoNaConta(r.ctx, r.quem)) {
    res.status(403).json({ error: 'as métricas são só para a gestão da conta. Peça acesso à administradora.', semPermissao: true });
    return null;
  }
  return { ctx: r.ctx, conta: r.ctx.conta!.conta, quem: { nome: r.quem.nome, email: r.quem.email, id: r.quem.id, papel: r.quem.papel }, sessao };
}

export type UnidadeCarregada = {
  id: string;
  slug: string;
  name: string;
  metaWabaId: string | null;
  metaAccessToken: string | null;
  igUserId: string | null;
  igAccessToken: string | null;
};

/**
 * As unidades ATIVAS da conta (derivadas da configuração do servidor, nunca do que a página mandou), ou só a pedida em `?unidade=`.
 * Unidade que não é desta conta, ou que está inativa = 404 (a mesma resposta de «não existe»).
 */
export async function unidadesDaConta(req: Request, res: Response, a: Aberto): Promise<UnidadeCarregada[] | null> {
  const doSlug = paramTexto(req.query.unidade);
  if (doSlug === null) {
    res.status(400).json({ error: 'parametro_invalido', campo: 'unidade', motivo: 'use o slug da unidade' });
    return null;
  }
  const daConta = unidadesConfiguradas().map((c) => c.slug).filter((s) => unidadeEDaConta(s, a.ctx));
  if (doSlug !== undefined && !daConta.includes(doSlug)) {
    res.status(404).json({ error: 'unidade não encontrada nesta conta' });
    return null;
  }
  const lista = await prisma.unit.findMany({
    where: { slug: { in: doSlug ? [doSlug] : daConta }, isActive: true },
    select: { id: true, slug: true, name: true, metaWabaId: true, metaAccessToken: true, igUserId: true, igAccessToken: true },
    orderBy: { slug: 'asc' },
  });
  // unidade da conta, mas inativa (ou ausente no banco): para quem pede é «não existe», a mesma resposta
  if (doSlug !== undefined && lista.length === 0) {
    res.status(404).json({ error: 'unidade não encontrada nesta conta' });
    return null;
  }
  return lista;
}

export const falhou = (res: Response, e: unknown, oQue: string): void => {
  logger.warn({ err: String(e) }, `metricas v1: ${oQue} falhou`);
  res.status(500).json({ error: 'não consegui montar as métricas agora — tente de novo em instantes' });
};
export const parametroInvalido = (res: Response, e: { erro: { campo: string; motivo: string } }): void => {
  res.status(400).json({ error: 'parametro_invalido', ...e.erro });
};

const temWaba = (u: UnidadeCarregada): boolean => !!u.metaWabaId && !!u.metaAccessToken;

/**
 * A moeda da WABA de quem TEM custo sincronizado, pela MESMA função das outras telas (`moedaDaUnidade`: a da linha mais recente). Quem nunca teve
 * custo fica de fora do mapa (= `null` na resposta): `moedaDaUnidade` devolve «USD» sem linha nenhuma, e isso aqui seria palpite.
 */
async function moedasDeQuemTemCusto(idsComCusto: string[]): Promise<Map<string, string>> {
  return new Map(await Promise.all(idsComCusto.map(async (id): Promise<[string, string]> => [id, await moedaDaUnidade(id)])));
}

/** Por unidade com custo sincronizado: o 1º dia com linha e o último sync (as sem custo ficam fora do mapa). */
async function ultimoCustoDas(ids: string[]): Promise<Map<string, { primeiro: Date | null; sync: Date | null }>> {
  const l = await prisma.whatsappCostDaily.groupBy({ by: ['unitId'], where: { unitId: { in: ids } }, _min: { date: true }, _max: { syncedAt: true } });
  return new Map(l.map((c) => [c.unitId, { primeiro: c._min.date, sync: c._max.syncedAt }]));
}

/** O estado de cada fonte por unidade, só pela configuração e pelo que já foi sincronizado (sem falar com a Meta). */
async function fontesPorUnidade(unidades: UnidadeCarregada[], agora: number): Promise<Map<string, FonteDeUnidade[]>> {
  const ids = unidades.map((u) => u.id);
  const [custo, modelos, vinculos] = await Promise.all([
    ultimoCustoDas(ids),
    prisma.whatsappTemplateDaily.groupBy({ by: ['unitId'], where: { unitId: { in: ids } }, _max: { syncedAt: true } }),
    vinculosDasUnidades(ids),
  ]);
  const moedas = await moedasDeQuemTemCusto([...custo.keys()]);
  const ultimoCusto = new Map([...custo].map(([id, c]) => [id, c.sync]));
  const ultimoModelo = new Map(modelos.map((c) => [c.unitId, c._max.syncedAt]));
  // o Instagram vem do CRM (a caixa que a clínica conectou): a fonte dele é montada à parte (`metricas-v1-instagram-fonte.ts`)
  const instagram = new Map(await Promise.all(unidades.map(async (u): Promise<[string, FonteDeUnidade]> => [u.slug, await fonteInstagramDaUnidade(u)])));
  return new Map(
    unidades.map((u) => {
      const anuncio = resolverCredencialDeAnuncio(u.slug, process.env, u.metaAccessToken, vinculos.get(u.id)?.adAccountId ?? null);
      return [
        u.slug,
        fontesDaUnidade({
          agora,
          whatsapp: { credencial: temWaba(u), moeda: moedas.get(u.id) ?? null, ultimaSync: ultimoCusto.get(u.id) ?? null },
          modelos: { credencial: temWaba(u), ultimaSync: ultimoModelo.get(u.id) ?? null },
          anuncios: 'falta' in anuncio ? { falta: anuncio.falta, escolherConta: anuncio.estado === 'escolher' } : { falta: [] },
          instagram: { credencial: false },
        }).map((f) => (f.fonte === 'instagram' ? instagram.get(u.slug) ?? f : f)),
      ] as const;
    }),
  );
}

const resumoDasFontes = (porUnidade: Map<string, FonteDeUnidade[]>, nomes: string[]): Fonte[] => {
  const todas = [...porUnidade.values()].flat();
  return nomes.map((n) => resumirFonte(n, todas));
};

// ── GET /v1/fontes ───────────────────────────────────────────────────────────────────────────────

export async function fontesV1Handler(req: Request, res: Response): Promise<void> {
  const a = await abrir(req, res);
  if (!a) return;
  try {
    const unidades = await unidadesDaConta(req, res, a);
    if (!unidades) return;
    const porUnidade = await fontesPorUnidade(unidades, Date.now());
    res.json(
      envelope({
        conta: a.conta,
        unidades: unidades.map((u) => u.slug),
        dados: { unidades: unidades.map((u) => ({ unidade: u.slug, nome: u.name, fontes: porUnidade.get(u.slug) ?? [] })) },
        fontes: resumoDasFontes(porUnidade, ['whatsapp_custo', 'whatsapp_modelos', 'meta_ads', 'instagram']),
        avisos: ['«ok» aqui quer dizer configurado e com dado recente; não prova que o número bate com a Meta. Só a leitura de WhatsApp (custos e modelos) e do Instagram existe na API por enquanto.'],
      }),
    );
  } catch (e) {
    falhou(res, e, 'fontes');
  }
}

// ── GET /v1/whatsapp/custos ──────────────────────────────────────────────────────────────────────

export async function whatsappCustosV1Handler(req: Request, res: Response): Promise<void> {
  const a = await abrir(req, res);
  if (!a) return;
  const periodo = resolverPeriodoV1(req.query, Date.now());
  if (ehErro(periodo)) return parametroInvalido(res, periodo);
  const granularidade = resolverGranularidade(req.query.granularidade);
  if (ehErro(granularidade)) return parametroInvalido(res, granularidade);
  const comparar = resolverComparar(req.query.comparar);
  if (ehErro(comparar)) return parametroInvalido(res, comparar);
  try {
    const unidades = await unidadesDaConta(req, res, a);
    if (!unidades) return;
    const ids = unidades.map((u) => u.id);
    const desde = comparar ? periodo.anterior.de : periodo.de;
    const [linhas, ultimos, porUnidade] = await Promise.all([
      prisma.whatsappCostDaily.findMany({
        where: { unitId: { in: ids }, date: { gte: new Date(`${desde}T00:00:00Z`), lte: new Date(`${periodo.ate}T00:00:00Z`) } },
        select: { unitId: true, date: true, pricingCategory: true, pricingType: true, volume: true, costUsd: true },
      }),
      ultimoCustoDas(ids),
      fontesPorUnidade(unidades, Date.now()),
    ]);
    const moedas = await moedasDeQuemTemCusto([...ultimos.keys()]);
    const doUnit = new Map<string, LinhaDeCusto[]>();
    for (const l of linhas) {
      const l2: LinhaDeCusto = { dia: l.date.toISOString().slice(0, 10), categoria: l.pricingCategory, tipo: l.pricingType, volume: l.volume, custo: Number(l.costUsd) };
      const dele = doUnit.get(l.unitId) ?? [];
      dele.push(l2);
      doUnit.set(l.unitId, dele);
    }
    const dados = unidades.map((u) => {
      const ult = ultimos.get(u.id);
      return montarCustosDaUnidade({ slug: u.slug, nome: u.name }, moedas.get(u.id) ?? null, doUnit.get(u.id) ?? [], periodo, granularidade, comparar, janelaConhecida(ult?.primeiro ?? null, ult?.sync ?? null));
    });
    // o mais antigo entre as unidades: o que a conta inteira já tem (cada unidade traz o dela em dados)
    const completos = dados.map((d) => d.completoAte).filter((x): x is string => !!x).sort();
    res.json(
      envelope({
        conta: a.conta,
        unidades: unidades.map((u) => u.slug),
        periodo,
        granularidade,
        completoAte: completos[0] ?? null,
        dados: { unidades: dados, totaisPorMoeda: totaisPorMoeda(dados) },
        fontes: resumoDasFontes(porUnidade, ['whatsapp_custo']),
        avisos: [
          'Cada unidade vem na moeda em que a Meta cobra a WABA dela; moedas diferentes nunca são somadas (sem câmbio na v1): veja totaisPorMoeda.',
          'Os dias do custo são os baldes diários da Meta (UTC); períodos como hoje e 7d contam o dia de Belém.',
          'Dia fora de completoDesde..completoAte (por unidade: antes da 1ª linha sincronizada, ou depois do último dia completo) ainda não chegou da Meta: o valor vai null, nunca zero. Na comparação, só o trecho que chegou nos dois lados entra (veja comparacao.cortadoEm).',
          ...dados.filter((d) => d.moeda === null).map((d) => `${d.unidade}: sem custo sincronizado da Meta (veja fontes).`),
        ],
      }),
    );
  } catch (e) {
    falhou(res, e, 'whatsapp/custos');
  }
}

// ── GET /v1/whatsapp/modelos ─────────────────────────────────────────────────────────────────────

type EstadoDosInsights = 'ok' | 'desligados' | 'sem_dados' | 'conectar' | 'indisponivel';
const MOTIVO_DOS_INSIGHTS: Record<Exclude<EstadoDosInsights, 'ok'>, string> = {
  desligados: 'insights de modelo desligados na Meta',
  sem_dados: 'nenhum envio de modelo sincronizado neste período',
  conectar: 'falta a WABA ou o token do WhatsApp',
  indisponivel: 'não consegui consultar a Meta agora',
};

export async function whatsappModelosV1Handler(req: Request, res: Response): Promise<void> {
  const a = await abrir(req, res);
  if (!a) return;
  const periodo = resolverPeriodoV1(req.query, Date.now());
  if (ehErro(periodo)) return parametroInvalido(res, periodo);
  try {
    const unidades = await unidadesDaConta(req, res, a);
    if (!unidades) return;
    const linhas = await prisma.whatsappTemplateDaily.findMany({
      where: { unitId: { in: unidades.map((u) => u.id) }, date: { gte: new Date(`${periodo.de}T00:00:00Z`), lte: new Date(`${periodo.ate}T00:00:00Z`) } },
      select: { unitId: true, templateName: true, language: true, sent: true, delivered: true, read: true, clicked: true },
    });
    const porUnidade = await fontesPorUnidade(unidades, Date.now());
    const dados = await Promise.all(
      unidades.map(async (u) => {
        const dela = linhas.filter((l) => l.unitId === u.id).map((l) => ({ nome: l.templateName, idioma: l.language, enviadas: l.sent, entregues: l.delivered, lidas: l.read, cliques: l.clicked }));
        let estado: EstadoDosInsights;
        if (!temWaba(u)) estado = 'conectar';
        else if (dela.length > 0) estado = 'ok';
        else {
          // tabela vazia = «desligado» OU «ninguém enviou»: a sonda (1 consulta por WABA por hora) separa os dois
          const s = await sondarInsightsDeModelo(u);
          estado = s === 'desligados' ? 'desligados' : s === 'indisponivel' ? 'indisponivel' : 'sem_dados';
        }
        const { modelos, totais } = agregarModelos(dela);
        return {
          unidade: u.slug,
          nome: u.name,
          insights: { estado, motivo: estado === 'ok' ? null : MOTIVO_DOS_INSIGHTS[estado] },
          modelos,
          totais: estado === 'ok' ? totais : null,
        };
      }),
    );
    // a fonte de cada unidade diz a verdade sobre os insights (o resumo da conta sai dela)
    for (const d of dados) {
      const f = porUnidade.get(d.unidade)?.find((x) => x.fonte === 'whatsapp_modelos');
      if (f && (d.insights.estado === 'desligados' || d.insights.estado === 'indisponivel') && f.estado !== 'conectar') Object.assign(f, { estado: d.insights.estado === 'indisponivel' ? 'erro' : 'parcial', motivo: d.insights.motivo, codigo: d.insights.estado === 'indisponivel' ? 'meta_indisponivel' : 'insights_desligados' });
    }
    const somados = somarTotais(dados.flatMap((d) => (d.totais ? [d.totais] : [])));
    res.json(
      envelope({
        conta: a.conta,
        unidades: unidades.map((u) => u.slug),
        periodo,
        dados: { unidades: dados, totais: somados },
        fontes: resumoDasFontes(porUnidade, ['whatsapp_modelos']),
        avisos: [
          'Só contagens por modelo (enviadas, entregues, lidas, cliques); a Meta não mede custo por modelo — veja o custo por categoria em /v1/whatsapp/custos.',
          'Os dias das contagens são os baldes diários da Meta (UTC), não o dia de Belém: o fim da noite de Belém cai no dia seguinte.',
          ...dados.filter((d) => d.insights.estado === 'desligados').map((d) => `${d.unidade}: insights de modelo desligados na Meta (ligue no WhatsApp Manager para ter número).`),
        ],
      }),
    );
  } catch (e) {
    falhou(res, e, 'whatsapp/modelos');
  }
}

// ── GET /funil/metricas (a TELA) ─────────────────────────────────────────────────────────────────

/**
 * A moldura da tela «Métricas» (iframe do menu do CRM). NÃO traz dado nenhum: quem manda é a API acima, que só entrega à gestão da conta (403 para os demais).
 * Aberta fora do CRM (sem sessão do Chatwoot) ela fica no aviso «abra pelo menu». Mesma regra da `/funil/tarefas`.
 */
export function paginaMetricasHandler(_req: Request, res: Response): void {
  const conta = contaChatwootDoAmbiente();
  if (!conta) {
    res.status(404).type('html').send('<!doctype html><meta charset="utf-8"><p style="font-family:sans-serif;padding:24px">CRM não configurado.</p>');
    return;
  }
  res.type('html').set('Cache-Control', 'no-store').send(paginaDasMetricas(new URL(conta.url).origin));
}

/** O que sobra sob `/v1`: a API é só de leitura (POST/PUT/PATCH/DELETE = 405) e o resto não existe (404). Sem isto o `requireAuth` do console responderia 401. */
export function rotaV1NaoExiste(req: Request, res: Response): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') res.set('Allow', 'GET, HEAD').status(405).json({ error: 'método não permitido: a API de métricas é de leitura (GET); a única escrita é POST /api/v1/anuncios/conta' });
  else res.status(404).json({ error: 'endpoint não encontrado' });
}
