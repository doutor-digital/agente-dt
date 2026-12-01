/**
 * API Doutor Digital de Métricas da Meta — `GET /api/v1/...` (só leitura; P1 do desenho).
 *
 *   GET /api/v1/fontes                  por unidade da conta: quais fontes estão ok / faltam (sem token nem id)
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
import { sessaoDosCabecalhos } from '../lib/funil-chatwoot.js';
import { unidadesConfiguradas } from '../lib/chatwoot-unidades.js';
import { credenciaisDeAnuncio } from '../lib/chatwoot-gestor.js';
import type { ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { moedaDaUnidade } from '../lib/whatsapp-moeda-db.js';
import { envelope, fontesDaUnidade, paramTexto, resumirFonte, type Fonte, type FonteDeUnidade } from '../lib/metricas-v1.js';

interface Aberto {
  ctx: ContextoChatwoot;
  conta: number;
}

/** A porta de entrada: sessão do Chatwoot válida + membro da conta pedida + gestão. Qualquer falha já respondeu. */
async function abrir(req: Request, res: Response): Promise<Aberto | null> {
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
  return { ctx: r.ctx, conta: r.ctx.conta!.conta };
}

type UnidadeCarregada = {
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
async function unidadesDaConta(req: Request, res: Response, a: Aberto): Promise<UnidadeCarregada[] | null> {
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

const falhou = (res: Response, e: unknown, oQue: string): void => {
  logger.warn({ err: String(e) }, `metricas v1: ${oQue} falhou`);
  res.status(500).json({ error: 'não consegui montar as métricas agora — tente de novo em instantes' });
};

const temWaba = (u: UnidadeCarregada): boolean => !!u.metaWabaId && !!u.metaAccessToken;

/**
 * A moeda da WABA de quem TEM custo sincronizado, pela MESMA função das outras telas (`moedaDaUnidade`: a da linha mais recente). Quem nunca teve
 * custo fica de fora do mapa (= `null` na resposta): `moedaDaUnidade` devolve «USD» sem linha nenhuma, e isso aqui seria palpite.
 */
async function moedasDeQuemTemCusto(idsComCusto: string[]): Promise<Map<string, string>> {
  return new Map(await Promise.all(idsComCusto.map(async (id): Promise<[string, string]> => [id, await moedaDaUnidade(id)])));
}

/** O estado de cada fonte por unidade, só pela configuração e pelo que já foi sincronizado (sem falar com a Meta). */
async function fontesPorUnidade(unidades: UnidadeCarregada[], agora: number): Promise<Map<string, FonteDeUnidade[]>> {
  const ids = unidades.map((u) => u.id);
  const [custo, modelos] = await Promise.all([
    prisma.whatsappCostDaily.groupBy({ by: ['unitId'], where: { unitId: { in: ids } }, _max: { syncedAt: true } }),
    prisma.whatsappTemplateDaily.groupBy({ by: ['unitId'], where: { unitId: { in: ids } }, _max: { syncedAt: true } }),
  ]);
  const moedas = await moedasDeQuemTemCusto(custo.map((c) => c.unitId));
  const ultimoCusto = new Map(custo.map((c) => [c.unitId, c._max.syncedAt]));
  const ultimoModelo = new Map(modelos.map((c) => [c.unitId, c._max.syncedAt]));
  return new Map(
    unidades.map((u) => {
      const anuncio = credenciaisDeAnuncio(u.slug, process.env, u.metaAccessToken);
      return [
        u.slug,
        fontesDaUnidade({
          agora,
          whatsapp: { credencial: temWaba(u), moeda: moedas.get(u.id) ?? null, ultimaSync: ultimoCusto.get(u.id) ?? null },
          modelos: { credencial: temWaba(u), ultimaSync: ultimoModelo.get(u.id) ?? null },
          anuncios: { falta: 'falta' in anuncio ? anuncio.falta : [] },
          instagram: { credencial: !!u.igUserId && !!u.igAccessToken },
        }),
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
        avisos: ['«ok» aqui quer dizer configurado e com dado recente; não prova que o número bate com a Meta. Só a leitura de WhatsApp (custos e modelos) existe na API por enquanto.'],
      }),
    );
  } catch (e) {
    falhou(res, e, 'fontes');
  }
}

/** O que sobra sob `/v1`: a API é só de leitura (POST/PUT/PATCH/DELETE = 405) e o resto não existe (404). Sem isto o `requireAuth` do console responderia 401. */
export function rotaV1NaoExiste(req: Request, res: Response): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') res.set('Allow', 'GET, HEAD').status(405).json({ error: 'a API de métricas é só de leitura (GET)' });
  else res.status(404).json({ error: 'endpoint não encontrado' });
}
