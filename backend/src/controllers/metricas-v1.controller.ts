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
import { credencialDoWhatsapp, ehCompartilhada, titularesDeWaba } from '../lib/whatsapp-credencial.js';
import { ehTitularDoNumeroKapso, unidadeUsaKapso } from '../lib/whatsapp-custo-kapso.js';
import { tipoDaContaSemDemora, tipoDaContaWhatsapp, type TipoDaContaWhatsapp } from '../lib/whatsapp-conta-app.js';
import { agregarModelosDoCrm, diferencaCrmMeta, modelosDoCrm } from '../lib/whatsapp-modelos-crm.js';
import { contaDoCrmDaUnidade, contaTemVariasUnidadesAtivas } from '../lib/metricas-v1-instagram-fonte.js';
import {
  ehErro, envelope, fontesDaUnidade, paramTexto, resolverComparar, resolverGranularidade, resolverPeriodoV1, resumirFonte, taxa,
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
  /** a WABA e o token do WhatsApp JÁ resolvidos (units › WABA do CRM › ambiente: `whatsapp-credencial.ts`); `metaAccessToken` acima continua sendo o cru do banco (o de anúncios cai nele) */
  whatsapp: { waba: string | null; token: string | null; origemDaWaba: 'unidade' | 'crm' | null; compartilhada: boolean };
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
  // TODAS as ativas numa leitura só (são poucas): a divisão de uma WABA entre clínicas (Petrópolis + Caxias) vale para a instalação inteira, não só para esta conta
  const ativas = await prisma.unit.findMany({
    where: { isActive: true },
    select: { id: true, slug: true, name: true, metaWabaId: true, metaAccessToken: true, igUserId: true, igAccessToken: true },
    orderBy: { slug: 'asc' },
  });
  const titulares = titularesDeWaba(ativas);
  const pedidas = new Set(doSlug ? [doSlug] : daConta);
  const lista: UnidadeCarregada[] = ativas
    .filter((u) => pedidas.has(u.slug))
    .map((u) => {
      const c = credencialDoWhatsapp(u);
      return { ...u, whatsapp: { waba: c.ok ? c.wabaId : null, token: c.ok ? c.token : null, origemDaWaba: c.ok ? c.origemWaba : null, compartilhada: ehCompartilhada(u, titulares) || (unidadeUsaKapso(u.slug) && !ehTitularDoNumeroKapso(u.slug)) } };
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

const temWaba = (u: UnidadeCarregada): boolean => !!u.whatsapp.waba && !!u.whatsapp.token;
/** a WABA e o token resolvidos no formato que o sync e a sonda leem */
const credDoWhatsapp = (u: UnidadeCarregada) => ({ metaWabaId: u.whatsapp.waba, metaAccessToken: u.whatsapp.token });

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

/** A fonte do custo de quem tem o número na Kapso: estimativa (mensagens cobráveis × tarifa pública), sincronizada 1×/dia. */
function fonteDoCustoKapso(ultimaSync: Date | null, agora: number): FonteDeUnidade {
  const base = { fonte: 'whatsapp_custo', modo: 'sincronizado' as const, naApi: true, moeda: 'USD' };
  if (!process.env.KAPSO_API_KEY?.trim()) return { ...base, moeda: null, atualizadoEm: null, estado: 'conectar', motivo: 'a chave da Kapso não está configurada neste servidor', codigo: 'falta_chave_da_kapso' };
  if (!ultimaSync) return { ...base, atualizadoEm: null, estado: 'parcial', motivo: 'ainda não sincronizou o custo estimado pela Kapso', codigo: 'nunca_sincronizou' };
  const parada = agora - ultimaSync.getTime() > 48 * 3_600_000;
  return { ...base, atualizadoEm: ultimaSync.toISOString(), estado: parada ? 'parcial' : 'ok', motivo: parada ? 'sem dado novo da Kapso há mais de 48 h' : 'estimativa pelas mensagens cobráveis da Kapso × tarifa pública da Meta', codigo: parada ? 'parada' : 'custo_estimado_kapso' };
}

export const MOTIVO_WABA_COMPARTILHADA = 'esta clínica divide o número de WhatsApp com outra: o custo e os modelos aparecem uma vez só, na clínica titular, para não serem somados duas vezes';
export const MOTIVO_CONTA_APP_BUSINESS = 'a Meta não fornece números de modelo para contas do aplicativo WhatsApp Business; os números mostrados são os envios registrados pelo CRM';

/**
 * O estado de cada fonte por unidade, pela configuração e pelo que já foi sincronizado. Só o tipo da conta do WhatsApp (aplicativo × API) pode ir à Meta, UMA
 * consulta por WABA a cada 6 h (`whatsapp-conta-app.ts`), e só para quem ainda não tem número de modelo.
 */
async function fontesPorUnidade(unidades: UnidadeCarregada[], agora: number, comTipoDaConta = false): Promise<Map<string, FonteDeUnidade[]>> {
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
  // só `/v1/fontes` pergunta o tipo da conta (e espera no máximo 2,5 s, a consulta segue e aprende no cache); custos e modelos nunca esperam a Meta por causa disto
  const kapsoIds = unidades.filter((u) => unidadeUsaKapso(u.slug) && !u.whatsapp.compartilhada).map((u) => u.id);
  const syncKapso = new Map((kapsoIds.length ? await prisma.whatsappCostKapsoSync.findMany({ where: { unitId: { in: kapsoIds } }, select: { unitId: true, sincronizadoEm: true } }) : []).map((c) => [c.unitId, c.sincronizadoEm]));
  const semModelos = comTipoDaConta ? unidades.filter((u) => temWaba(u) && !u.whatsapp.compartilhada && !ultimoModelo.get(u.id)) : [];
  const tipos = new Map(await Promise.all(semModelos.map(async (u): Promise<[string, TipoDaContaWhatsapp]> => [u.slug, await tipoDaContaSemDemora(credDoWhatsapp(u))])));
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
        }).map((f): FonteDeUnidade => {
          if (f.fonte === 'instagram') return instagram.get(u.slug) ?? f;
          if (f.fonte === 'whatsapp_custo' && unidadeUsaKapso(u.slug) && !u.whatsapp.compartilhada) return fonteDoCustoKapso(syncKapso.get(u.id) ?? null, agora);
          if (u.whatsapp.compartilhada && (f.fonte === 'whatsapp_custo' || f.fonte === 'whatsapp_modelos')) return { ...f, estado: 'parcial', moeda: null, atualizadoEm: null, motivo: MOTIVO_WABA_COMPARTILHADA, codigo: 'waba_compartilhada' };
          if (f.fonte === 'whatsapp_modelos' && f.estado !== 'ok' && f.estado !== 'conectar' && tipos.get(u.slug) === 'app_business') return { ...f, estado: 'parcial', modo: 'registrado_pelo_crm', motivo: MOTIVO_CONTA_APP_BUSINESS, codigo: 'modelos_conta_app_business' };
          return f;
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
    const porUnidade = await fontesPorUnidade(unidades, Date.now(), true);
    res.json(
      envelope({
        conta: a.conta,
        unidades: unidades.map((u) => u.slug),
        dados: { unidades: unidades.map((u) => ({ unidade: u.slug, nome: u.name, fontes: porUnidade.get(u.slug) ?? [] })) },
        fontes: resumoDasFontes(porUnidade, ['whatsapp_custo', 'whatsapp_modelos', 'meta_ads', 'instagram']),
        avisos: ['«ok» aqui quer dizer configurado e com dado recente; não prova que o número bate com a Meta. Só a leitura de WhatsApp (custos e modelos) e do Instagram existe na API por enquanto. O tipo da conta do WhatsApp (aplicativo × API) é conferido na Meta no máximo 1 vez a cada 6 h por WABA.'],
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
    // clínica que divide a WABA com outra NÃO soma o custo (ele é da titular): mesmo que o sync antigo tenha gravado linhas para as duas, só a titular conta
    // clínica com o número na KAPSO mostra SÓ o custo estimado da Kapso (tabela à parte); o `units.meta_waba_id` antigo dela nunca entra
    const idsKapso = unidades.filter((u) => unidadeUsaKapso(u.slug) && !u.whatsapp.compartilhada).map((u) => u.id);
    const ids = unidades.filter((u) => !u.whatsapp.compartilhada && !unidadeUsaKapso(u.slug)).map((u) => u.id);
    const comCustoDaKapso = (u: UnidadeCarregada) => unidadeUsaKapso(u.slug) && !u.whatsapp.compartilhada;
    const desde = comparar ? periodo.anterior.de : periodo.de;
    const janelaDeDatas = { gte: new Date(`${desde}T00:00:00Z`), lte: new Date(`${periodo.ate}T00:00:00Z`) };
    const [linhas, ultimos, porUnidade, linhasKapso, resumoKapso] = await Promise.all([
      prisma.whatsappCostDaily.findMany({
        where: { unitId: { in: ids }, date: janelaDeDatas },
        select: { unitId: true, date: true, pricingCategory: true, pricingType: true, volume: true, costUsd: true },
      }),
      ultimoCustoDas(ids),
      fontesPorUnidade(unidades, Date.now()),
      idsKapso.length ? prisma.whatsappCostKapsoDaily.findMany({ where: { unitId: { in: idsKapso }, date: janelaDeDatas }, select: { unitId: true, date: true, category: true, volume: true, costUsd: true } }) : Promise.resolve([]),
      // a marca de sync (não as linhas de custo: dia sem mensagem cobrável não tem linha, e a fonte está viva mesmo assim)
      idsKapso.length ? prisma.whatsappCostKapsoSync.findMany({ where: { unitId: { in: idsKapso } }, select: { unitId: true, desde: true, ate: true } }) : Promise.resolve([]),
    ]);
    // a janela CONHECIDA é a da MARCA ({desde, ate}): dia fora dela é «ainda não sincronizado» (ou sem dado), nunca US$ 0. `sync` = o dia seguinte ao último completo (`janelaConhecida` tira 1 dia)
    for (const k of resumoKapso) ultimos.set(k.unitId, { primeiro: k.desde, sync: new Date(k.ate.getTime() + 86_400_000) });
    const moedas = await moedasDeQuemTemCusto([...ultimos.keys()].filter((id) => !idsKapso.includes(id)));
    for (const id of idsKapso) if (ultimos.has(id)) moedas.set(id, 'USD'); // a Kapso cobra em USD (tarifa pública em dólar)
    const custoKapso = new Map<string, LinhaDeCusto[]>();
    const semTarifa = new Map<string, number>();
    for (const l of linhasKapso) {
      // custo null = categoria sem tarifa na data: o dia fica FORA do custo (nunca um zero inventado) — o aviso diz
      if (l.costUsd === null) {
        semTarifa.set(l.unitId, (semTarifa.get(l.unitId) ?? 0) + l.volume);
        continue;
      }
      const dele = custoKapso.get(l.unitId) ?? [];
      dele.push({ dia: l.date.toISOString().slice(0, 10), categoria: l.category.toUpperCase(), tipo: 'REGULAR', volume: l.volume, custo: Number(l.costUsd) });
      custoKapso.set(l.unitId, dele);
    }
    const doUnit = new Map<string, LinhaDeCusto[]>();
    for (const l of linhas) {
      const l2: LinhaDeCusto = { dia: l.date.toISOString().slice(0, 10), categoria: l.pricingCategory, tipo: l.pricingType, volume: l.volume, custo: Number(l.costUsd) };
      const dele = doUnit.get(l.unitId) ?? [];
      dele.push(l2);
      doUnit.set(l.unitId, dele);
    }
    const dados = unidades.map((u) => {
      const ult = ultimos.get(u.id);
      return montarCustosDaUnidade({ slug: u.slug, nome: u.name }, moedas.get(u.id) ?? null, (comCustoDaKapso(u) ? custoKapso.get(u.id) : doUnit.get(u.id)) ?? [], periodo, granularidade, comparar, janelaConhecida(ult?.primeiro ?? null, ult?.sync ?? null));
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
          ...dados.filter((d) => d.moeda === null).map((d) => `${d.unidade}: sem custo sincronizado (veja fontes).`),
          ...unidades.filter((u) => (semTarifa.get(u.id) ?? 0) > 0).map((u) => `${u.slug}: ${semTarifa.get(u.id)} mensagem(ns) cobrável(is) de categoria SEM tarifa na tabela pública ficaram FORA do custo (o total está subestimado; atualize lib/whatsapp-tarifas.ts).`),
          ...unidades.filter((u) => comCustoDaKapso(u)).map((u) => `${u.slug}: custo ESTIMADO pela Kapso — mensagens cobráveis (as que a Meta marca como billable) × a tarifa pública da Meta para o Brasil na data, em dólar; não é a fatura. O número é o do WhatsApp conectado na Kapso (o do CRM).`),
        ],
      }),
    );
  } catch (e) {
    falhou(res, e, 'whatsapp/custos');
  }
}

// ── GET /v1/whatsapp/modelos ─────────────────────────────────────────────────────────────────────

type EstadoDosInsights = 'ok' | 'desligados' | 'sem_dados' | 'conectar' | 'indisponivel' | 'conta_app_business' | 'waba_compartilhada';
const MOTIVO_DOS_INSIGHTS: Record<Exclude<EstadoDosInsights, 'ok'>, string> = {
  desligados: 'insights de modelo desligados na Meta',
  sem_dados: 'nenhum envio de modelo sincronizado neste período',
  conectar: 'falta a WABA ou o token do WhatsApp',
  indisponivel: 'não consegui consultar a Meta agora',
  conta_app_business: MOTIVO_CONTA_APP_BUSINESS,
  waba_compartilhada: MOTIVO_WABA_COMPARTILHADA,
};

type RegistrosDoCrm = { estado: 'ok'; modelos: ReturnType<typeof agregarModelosDoCrm>['modelos']; totais: ReturnType<typeof agregarModelosDoCrm>['totais'] } | { estado: 'desligada' | 'indisponivel' | 'varias_unidades' | 'sem_conta' };
const MOTIVO_DOS_REGISTROS: Record<Exclude<RegistrosDoCrm['estado'], 'ok'>, string> = {
  desligada: 'a leitura dos envios registrados pelo CRM ainda não está ligada neste servidor',
  indisponivel: 'não consegui ler os envios registrados pelo CRM agora',
  varias_unidades: 'esta conta do CRM atende mais de uma clínica: não dá para dizer de qual é cada envio',
  sem_conta: 'esta clínica não tem conta no CRM',
};

/**
 * Os modelos que o CRM da unidade enviou no período. NUNCA devolve «nada» no lugar de «não consegui ler»: leitura desligada, falha, conta de várias clínicas e clínica sem conta são
 * estados com nome (e motivo), e quem os consome (API e tela) diz isso em vez de afirmar «nenhum envio».
 */
async function modelosRegistradosPeloCrm(u: UnidadeCarregada, periodo: { de: string; ate: string }, fuso: 'belem' | 'utc'): Promise<RegistrosDoCrm> {
  try {
    const conta = contaDoCrmDaUnidade(u.slug);
    if (conta === null) return { estado: 'sem_conta' };
    // o CRM é uma conta por clínica: conta que atende mais de uma unidade ativa não diz de qual é cada envio (o mesmo número iria para as duas)
    if (await contaTemVariasUnidadesAtivas(conta)) return { estado: 'varias_unidades' };
    const r = await modelosDoCrm(conta, periodo.de, periodo.ate, undefined, Date.now, fuso);
    if (!r.ok) return { estado: r.codigo === 'leitura_do_crm_desligada' ? 'desligada' : 'indisponivel' };
    return { estado: 'ok', ...agregarModelosDoCrm(r.linhas) };
  } catch {
    return { estado: 'indisponivel' };
  }
}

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
        else if (u.whatsapp.compartilhada) estado = 'waba_compartilhada';
        else if (dela.length > 0) estado = 'ok';
        else if ((await tipoDaContaSemDemora(credDoWhatsapp(u))) === 'app_business') estado = 'conta_app_business'; // a Meta NUNCA fornece: nem se pergunta o resto
        else {
          // tabela vazia = «desligado» OU «ninguém enviou»: a sonda (1 consulta por WABA por hora) separa os dois
          const s = await sondarInsightsDeModelo(credDoWhatsapp(u));
          estado = s === 'desligados' ? 'desligados' : s === 'indisponivel' ? 'indisponivel' : 'sem_dados';
        }
        // o dia do CRM: de Belém; mas, quando a Meta é a fonte e os dois vão lado a lado, o MESMO balde UTC dela (senão a «diferença» seria só o fuso)
        const registros = await modelosRegistradosPeloCrm(u, periodo, estado === 'ok' ? 'utc' : 'belem');
        const crm = registros.estado === 'ok' ? registros : null;
        const crmTemNumero = !!crm && crm.totais.registradas > 0;
        const meta = agregarModelos(dela);
        // de onde saem os números: a Meta quando ela entrega; senão o que o CRM registrou (a clínica sem número da Meta continua com o dela)
        // (a clínica que divide a WABA e a sem WABA também ficam com o que o CRM delas registrou: o CRM é uma conta por clínica, nada se soma duas vezes)
        const fonteDosNumeros: 'meta' | 'crm' | null = estado === 'ok' ? 'meta' : crmTemNumero ? 'crm' : null;
        const escolhido = fonteDosNumeros === 'meta' ? meta : fonteDosNumeros === 'crm' ? crm : null;
        return {
          unidade: u.slug,
          nome: u.name,
          insights: { estado, motivo: estado === 'ok' ? null : MOTIVO_DOS_INSIGHTS[estado] },
          fonteDosNumeros,
          // o que dá para afirmar sobre os envios registrados pelo CRM: `ok` (e então zero é zero de verdade) ou o PORQUÊ de não saber
          registrosDoCrm: { estado: registros.estado, motivo: registros.estado === 'ok' ? null : MOTIVO_DOS_REGISTROS[registros.estado] },
          // problema que a gestão precisa ver: mensagens que o CRM mandou e NÃO saíram (recusadas antes do WhatsApp, ex.: saldo da Kapso esgotado)
          naoSairam: crm ? crm.totais.naoSairam : null,
          modelos: escolhido ? escolhido.modelos : [],
          totais: escolhido ? escolhido.totais : null,
          // as duas fontes lado a lado quando as duas têm número (a Meta é a que vale; o CRM só enxerga o que ele mesmo mandou)
          crm: fonteDosNumeros === 'meta' && crmTemNumero && crm ? { totais: crm.totais, diferenca: diferencaCrmMeta(meta.totais, crm.totais) } : null,
        };
      }),
    );
    // a fonte de cada unidade diz a verdade sobre os modelos (o resumo da conta sai dela)
    for (const d of dados) {
      const f = porUnidade.get(d.unidade)?.find((x) => x.fonte === 'whatsapp_modelos');
      if (!f || f.estado === 'conectar') continue;
      const e = d.insights.estado;
      if (e === 'desligados' || e === 'indisponivel') Object.assign(f, { estado: e === 'indisponivel' ? 'erro' : 'parcial', motivo: d.insights.motivo, codigo: e === 'indisponivel' ? 'meta_indisponivel' : 'insights_desligados' });
      else if (e === 'conta_app_business') Object.assign(f, { estado: 'parcial', modo: 'registrado_pelo_crm', motivo: d.registrosDoCrm.estado === 'ok' ? d.insights.motivo : `${d.insights.motivo}; ${d.registrosDoCrm.motivo}`, codigo: 'modelos_conta_app_business' });
      if (d.fonteDosNumeros === 'crm') Object.assign(f, { modo: 'registrado_pelo_crm' });
    }
    // O total da conta NÃO mistura as fontes: `totais` é só o que a Meta contou (como sempre foi); o que o CRM registrou (outro critério: separa as que não saíram, sem cliques) vai em `totaisCrm`.
    const somados = somarTotais(dados.flatMap((d) => (d.fonteDosNumeros === 'meta' && d.totais ? [{ enviadas: d.totais.enviadas, entregues: d.totais.entregues, lidas: d.totais.lidas, cliques: d.totais.cliques ?? 0 }] : [])));
    const doCrm = dados.flatMap((d) => (d.fonteDosNumeros === 'crm' && d.totais && 'naoSairam' in d.totais ? [d.totais] : []));
    const somadosCrm = doCrm.length
      ? (() => {
          const t = { registradas: 0, enviadas: 0, naoSairam: 0, entregues: 0, lidas: 0, falhas: 0 };
          for (const x of doCrm) {
            t.registradas += x.registradas;
            t.enviadas += x.enviadas;
            t.naoSairam += x.naoSairam;
            t.entregues += x.entregues;
            t.lidas += x.lidas;
            t.falhas += x.falhas;
          }
          return { ...t, cliques: null, taxaEntrega: taxa(t.entregues, t.enviadas), taxaLeitura: taxa(t.lidas, t.entregues), taxaClique: null };
        })()
      : null;
    res.json(
      envelope({
        conta: a.conta,
        unidades: unidades.map((u) => u.slug),
        periodo,
        dados: { unidades: dados, totais: somados, totaisCrm: somadosCrm },
        fontes: resumoDasFontes(porUnidade, ['whatsapp_modelos']),
        avisos: [
          'Só contagens por modelo (enviadas, entregues, lidas, cliques); a Meta não mede custo por modelo — veja o custo por categoria em /v1/whatsapp/custos.',
          'Os dias das contagens são os baldes diários da Meta (UTC), não o dia de Belém: o fim da noite de Belém cai no dia seguinte.',
          'Cada clínica traz os números da fonte dela (fonteDosNumeros): «meta» = o que a Meta conta; «crm» = os envios de modelo que o CRM registrou. No CRM, `naoSairam` são as mensagens sem id do WhatsApp (recusadas antes de chegar lá, ex.: saldo da Kapso esgotado): NÃO entram em `enviadas`. O status é o estado atual da mensagem (o número de um dia pode crescer); cliques o CRM não tem. `dados.totais` soma só as clínicas com número da Meta; as pelo CRM somam em `dados.totaisCrm` (outro critério), nunca misturadas.',
          // `registrosDoCrm.estado` != ok = NÃO se sabe quantos envios houve: diz isso, nunca «nenhum envio»
          ...dados.filter((d) => d.registrosDoCrm.estado !== 'ok' && d.insights.estado !== 'ok').map((d) => `${d.unidade}: sem os envios registrados pelo CRM — ${d.registrosDoCrm.motivo}. Isto não quer dizer que nenhum modelo foi enviado.`),
          ...dados.filter((d) => (d.naoSairam ?? 0) > 0).map((d) => `${d.unidade}: ${d.naoSairam} mensagem(ns) de modelo NÃO saíram (o CRM mandou e o WhatsApp nunca as recebeu, ex.: saldo da Kapso esgotado). Veja a Kapso.`),
          ...dados.filter((d) => d.insights.estado === 'desligados').map((d) => `${d.unidade}: insights de modelo desligados na Meta (ligue no WhatsApp Manager para ter número).`),
          ...dados.filter((d) => d.insights.estado === 'conta_app_business').map((d) => `${d.unidade}: conta do aplicativo WhatsApp Business — a Meta não fornece números de modelo; ${d.fonteDosNumeros === 'crm' ? 'os números são os envios registrados pelo CRM' : d.registrosDoCrm.estado === 'ok' ? 'não há envio de modelo registrado pelo CRM neste período' : `e não consegui os envios registrados pelo CRM (${d.registrosDoCrm.motivo})`}.`),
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
