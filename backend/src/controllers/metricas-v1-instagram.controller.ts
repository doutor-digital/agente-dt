/**
 * API Doutor Digital de Métricas da Meta — Instagram (`GET /api/v1/instagram/...`, só leitura; P6 do desenho).
 *
 *   GET /api/v1/instagram/resumo   seguidores, seguindo, posts, variação de seguidores no período e (quando a Meta libera) alcance e visualizações
 *   GET /api/v1/instagram/posts    os posts do período (os que mais funcionaram primeiro), com tipo, data, link permanente e miniatura (com `expiraEm`)
 *   GET /api/v1/instagram/serie    seguidores por dia a partir da foto diária que o servidor tira (a Meta só guarda 30 dias)
 *
 * Mesma porta das outras (`abrir`): sessão do Chatwoot + membro da conta + gestão; unidade sempre derivada da conta no servidor. O token é o da caixa de
 * Instagram que a clínica conectou no CRM (`instagram-credencial.ts`): nunca sai nas respostas nem no log. LGPD: só números e posts públicos da clínica.
 * Fonte sem conexão = estado `conectar` (200, nunca erro); alcance sem permissão = `parcial` com o código `instagram_sem_permissao_insights`.
 */
import type { Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { diaEmBelem } from '../lib/chatwoot-hoje.js';
import { abrir, falhou, parametroInvalido, unidadesDaConta, type Aberto, type UnidadeCarregada } from './metricas-v1.controller.js';
import { appDoInstagram } from '../lib/instagram-oauth.js';
import { situacaoDaConexao } from '../lib/instagram-conexao.js';
import { ehErro, envelope, paramTexto, resolverComparar, resolverGranularidade, resolverPeriodoV1, resumirFonte, variacaoPct, type Fonte, type Janela } from '../lib/metricas-v1.js';
import { insightsCacheados, midiasCacheadas, perfilCacheado, type InsightsIg, type PerfilIg } from '../lib/instagram-graph.js';
import { reagirAoTokenRecusado, situacaoDoInstagram, type SituacaoDoInstagram } from '../lib/metricas-v1-instagram-fonte.js';
import {
  codigoDoErroIg, fonteDoInstagram, janelaDosInsights, montarPosts, montarSerie, ORDENS_DOS_POSTS, variacaoDeSeguidores,
  type CodigoDoInstagram, type FotoDoDia, type OrdemDosPosts,
} from '../lib/metricas-v1-instagram.js';

const dia = (d: Date): string => d.toISOString().slice(0, 10);
const daFoto = (f: { date: Date; followers: number | null; follows: number | null; mediaCount: number | null }): FotoDoDia => ({ data: dia(f.date), seguidores: f.followers, seguindo: f.follows, posts: f.mediaCount });
const noPeriodo = (j: Janela) => ({ gte: new Date(`${j.de}T00:00:00Z`), lte: new Date(`${j.ate}T00:00:00Z`) });

const FONTES_AVISO =
  'Seguidores, posts e curtidas vêm do Instagram da clínica conectado ao CRM. Alcance e visualizações só aparecem quando a Meta liberar esse acesso para o app do CRM (veja fontes).';

/** O que a fonte diz de UMA unidade, junto do estado do que foi consultado nesta resposta (o 1º problema manda; alcance sem permissão só se o resto deu certo). */
function fonteDaResposta(codigo: CodigoDoInstagram | null): Fonte {
  return fonteDoInstagram(codigo, null);
}

/** O token PRÓPRIO foi recusado pela Meta (190): a conexão foi marcada «reconectar» e a unidade é lida DE NOVO, agora com o token do CRM. */
const REFAZER = Symbol('refazer');

async function paraCadaUnidade<T>(unidades: UnidadeCarregada[], f: (u: UnidadeCarregada, s: SituacaoDoInstagram) => Promise<T | typeof REFAZER>): Promise<T[]> {
  return Promise.all(
    unidades.map(async (u) => {
      const r = await f(u, await situacaoDoInstagram(u.slug, process.env, u.id));
      if (r !== REFAZER) return r;
      // (a 2ª leitura já é com o token do CRM, que nunca devolve REFAZER)
      return (await f(u, await situacaoDoInstagram(u.slug, process.env, u.id))) as T;
    }),
  );
}

// ── GET /v1/instagram/resumo ─────────────────────────────────────────────────────────────────────

type EstadoDoAlcance = 'ok' | 'sem_permissao' | 'indisponivel' | 'periodo_vazio' | 'nao_consultado';
const MOTIVO_ALCANCE: Record<Exclude<EstadoDoAlcance, 'ok'>, string> = {
  sem_permissao: 'a Meta ainda não liberou alcance e visualizações para o app do CRM',
  indisponivel: 'não consegui consultar alcance e visualizações agora',
  periodo_vazio: 'ainda não há alcance para este período (ele acabou de começar)',
  nao_consultado: 'o Instagram não está conectado',
};
const METRICAS: ReadonlyArray<keyof InsightsIg> = ['alcance', 'visualizacoes', 'contasEngajadas', 'interacoes', 'cliquesNoPerfil'];
/**
 * O que a tela precisa para o botão «Ligar alcance e visualizações»: se a conexão está disponível neste servidor (as duas variáveis do app da Meta), se QUEM pede é a
 * administradora da conta (só ela vê o botão), de onde vem o token em uso e a situação da conexão própria. Nunca o token nem o id do Instagram.
 */
async function conexaoDoAlcance(u: UnidadeCarregada, s: SituacaoDoInstagram, a: Aberto) {
  const c = await situacaoDaConexao(u.id);
  return { disponivel: appDoInstagram() !== null, podeConectar: a.quem.papel === 'administrator' && a.quem.id !== null, origemDoToken: s.credencial.ok ? s.credencial.origem : null, estado: c.estado, expiraEm: c.expiraEm, verificada: c.verificada };
}
const SEM_ALCANCE = (estado: EstadoDoAlcance) => ({ estado, motivo: estado === 'ok' ? null : MOTIVO_ALCANCE[estado], periodo: null, metricas: null, anterior: null, variacaoPct: null });

export async function instagramResumoV1Handler(req: Request, res: Response): Promise<void> {
  const a = await abrir(req, res);
  if (!a) return;
  const periodo = resolverPeriodoV1(req.query, Date.now());
  if (ehErro(periodo)) return parametroInvalido(res, periodo);
  const comparar = resolverComparar(req.query.comparar);
  if (ehErro(comparar)) return parametroInvalido(res, comparar);
  try {
    const unidades = await unidadesDaConta(req, res, a);
    if (!unidades) return;
    const hoje = diaEmBelem(Date.now());
    const janela = janelaDosInsights(periodo, Date.now());
    const janelaAnterior = comparar ? janelaDosInsights(periodo.anterior, Date.now()) : null;
    const linhas = await paraCadaUnidade(unidades, async (u, s) => {
      const base = { unidade: u.slug, nome: u.name, conexaoDoAlcance: await conexaoDoAlcance(u, s, a) };
      const naoConectado = (codigo: CodigoDoInstagram) => ({ codigo, dado: { ...base, estado: fonteDaResposta(codigo).estado, codigo, perfil: null, seguidores: null, insights: SEM_ALCANCE('nao_consultado') } });
      if (!s.credencial.ok) return naoConectado(s.credencial.codigo);
      const token = s.credencial.token;
      const colunas = { date: true, followers: true, follows: true, mediaCount: true } as const;
      const [perfil, fotos, antes] = await Promise.all([
        perfilCacheado(s.chaveDoCache, token),
        prisma.instagramFotoDiaria.findMany({ where: { unitId: u.id, date: noPeriodo(periodo) }, orderBy: { date: 'asc' }, select: colunas }),
        // a base da variação: a última foto ANTES do período que tenha o número de seguidores
        prisma.instagramFotoDiaria.findFirst({ where: { unitId: u.id, followers: { not: null }, date: { lt: new Date(`${periodo.de}T00:00:00Z`) } }, orderBy: { date: 'desc' }, select: colunas }),
      ]);
      const fotoDesde = fotos[0] ? dia(fotos[0].date) : antes ? dia(antes.date) : null;
      if (!perfil.ok) {
        if (await reagirAoTokenRecusado(s, perfil.codigo)) return REFAZER;
        // a Meta falhou agora (limite, rede, token): o que já está guardado (a foto diária) continua valendo, e o motivo é o da falha, não «não conectado»
        const codigo = codigoDoErroIg(perfil.codigo);
        const variacao = variacaoDeSeguidores({ fotos: fotos.map(daFoto), antes: antes ? daFoto(antes) : null, agora: null, periodoDe: periodo.de });
        return { codigo, dado: { ...base, estado: fonteDaResposta(codigo).estado, codigo, perfil: null, seguidores: { atual: null, variacao, fotoDesde }, insights: SEM_ALCANCE(perfil.codigo === 'token_invalido' ? 'nao_consultado' : 'indisponivel') } };
      }
      const [insights, anterior] = await Promise.all([
        janela.vazia ? Promise.resolve(null) : insightsCacheados(s.chaveDoCache, token, janela.desdeSeg, janela.ateSeg),
        janelaAnterior && !janelaAnterior.vazia ? insightsCacheados(s.chaveDoCache, token, janelaAnterior.desdeSeg, janelaAnterior.ateSeg) : Promise.resolve(null),
      ]);
      if (insights && !insights.ok && (await reagirAoTokenRecusado(s, insights.codigo))) return REFAZER;
      const p: PerfilIg = perfil.dados;
      const agora = periodo.ate >= hoje && p.seguidores !== null ? { data: hoje, seguidores: p.seguidores } : null;
      const variacao = variacaoDeSeguidores({ fotos: fotos.map(daFoto), antes: antes ? daFoto(antes) : null, agora, periodoDe: periodo.de });
      let estado: EstadoDoAlcance = 'ok';
      let codigo: CodigoDoInstagram | null = null;
      if (!insights) estado = 'periodo_vazio';
      else if (!insights.ok) {
        estado = insights.codigo === 'sem_permissao' ? 'sem_permissao' : 'indisponivel';
        // só a falta de permissão muda a fonte (parcial); uma falha passageira só aparece no bloco do alcance
        if (insights.codigo === 'sem_permissao') codigo = 'instagram_sem_permissao_insights';
      }
      const atual = insights && insights.ok ? insights.dados : null;
      const ant = anterior && anterior.ok ? anterior.dados : null;
      return {
        codigo,
        dado: {
          ...base,
          estado: fonteDaResposta(codigo).estado,
          codigo,
          perfil: { seguidores: p.seguidores, seguindo: p.seguindo, posts: p.posts, tipoDaConta: p.tipoDaConta },
          seguidores: { atual: p.seguidores, variacao, fotoDesde },
          insights: {
            estado,
            motivo: estado === 'ok' ? null : MOTIVO_ALCANCE[estado],
            periodo: { de: janela.de, ate: janela.ate, recortado: janela.recortado },
            metricas: atual,
            anterior: ant,
            variacaoPct: atual && ant ? Object.fromEntries(METRICAS.map((m) => [m, atual[m] !== null && ant[m] !== null ? variacaoPct(atual[m]!, ant[m]!) : null])) : null,
          },
        },
      };
    });
    const fontes = linhas.map((l) => fonteDaResposta(l.codigo));
    res.json(
      envelope({
        conta: a.conta,
        unidades: unidades.map((u) => u.slug),
        periodo,
        dados: { unidades: linhas.map((l) => l.dado) },
        fontes: [resumirFonte('instagram', fontes)],
        avisos: [
          FONTES_AVISO,
          ...(janela.recortado && !janela.vazia ? [`Alcance e visualizações: a Meta entrega no máximo 30 dias por consulta; vale de ${janela.de} a ${janela.ate}.`] : []),
          'A variação de seguidores vem da foto diária que o servidor tira (uma por dia, dia de Belém): só existe depois de 2 dias de fotos.',
        ],
      }),
    );
  } catch (e) {
    falhou(res, e, 'instagram/resumo');
  }
}

// ── GET /v1/instagram/posts ──────────────────────────────────────────────────────────────────────

const POSTS_PEDIDOS = 50;

export async function instagramPostsV1Handler(req: Request, res: Response): Promise<void> {
  const a = await abrir(req, res);
  if (!a) return;
  const periodo = resolverPeriodoV1(req.query, Date.now());
  if (ehErro(periodo)) return parametroInvalido(res, periodo);
  const ordenar = paramTexto(req.query.ordenar);
  if (ordenar === null || (ordenar !== undefined && !(ORDENS_DOS_POSTS as readonly string[]).includes(ordenar))) return parametroInvalido(res, { erro: { campo: 'ordenar', motivo: `use ${ORDENS_DOS_POSTS.join(', ')}` } });
  const limiteTxt = paramTexto(req.query.limite);
  const limite = limiteTxt === undefined ? 10 : /^\d{1,3}$/.test(limiteTxt ?? '') ? Number(limiteTxt) : NaN;
  if (!Number.isInteger(limite) || limite < 1 || limite > 50) return parametroInvalido(res, { erro: { campo: 'limite', motivo: 'use um número de 1 a 50' } });
  try {
    const unidades = await unidadesDaConta(req, res, a);
    if (!unidades) return;
    const linhas = await paraCadaUnidade(unidades, async (u, s) => {
      const base = { unidade: u.slug, nome: u.name };
      // não conectado ou a Meta falhou: NÃO se sabe quantos posts há (null, nunca 0 nem «lista completa»); o motivo vai junto
      const vazio = (codigo: CodigoDoInstagram) => ({ codigo, dado: { ...base, estado: fonteDaResposta(codigo).estado, codigo, motivo: fonteDaResposta(codigo).motivo, posts: null, totalNoPeriodo: null, completo: null } });
      if (!s.credencial.ok) return vazio(s.credencial.codigo);
      const m = await midiasCacheadas(s.chaveDoCache, s.credencial.token);
      if (!m.ok) {
        if (await reagirAoTokenRecusado(s, m.codigo)) return REFAZER;
        return vazio(codigoDoErroIg(m.codigo));
      }
      const r = montarPosts(m.dados, periodo, (ordenar ?? 'engajamento') as OrdemDosPosts, limite, POSTS_PEDIDOS);
      return { codigo: null, dado: { ...base, estado: 'ok' as const, codigo: null, ...r } };
    });
    res.json(
      envelope({
        conta: a.conta,
        unidades: unidades.map((u) => u.slug),
        periodo,
        dados: { unidades: linhas.map((l) => l.dado), ordenadoPor: ordenar ?? 'engajamento' },
        fontes: [resumirFonte('instagram', linhas.map((l) => fonteDaResposta(l.codigo)))],
        avisos: [
          'Engajamento = curtidas + comentários. Quando a clínica esconde as curtidas de um post, só os comentários contam (curtidasOcultas).',
          'O endereço da miniatura é assinado pela Meta e vence (veja miniatura.expiraEm): não guarde, peça de novo.',
          ...linhas.filter((l) => l.dado.completo === false).map((l) => `${l.dado.unidade}: a lista cobre só os ${POSTS_PEDIDOS} posts mais recentes; pode haver posts mais antigos dentro do período.`),
        ],
      }),
    );
  } catch (e) {
    falhou(res, e, 'instagram/posts');
  }
}

// ── GET /v1/instagram/serie ──────────────────────────────────────────────────────────────────────

export async function instagramSerieV1Handler(req: Request, res: Response): Promise<void> {
  const a = await abrir(req, res);
  if (!a) return;
  const periodo = resolverPeriodoV1(req.query, Date.now());
  if (ehErro(periodo)) return parametroInvalido(res, periodo);
  const granularidade = resolverGranularidade(req.query.granularidade);
  if (ehErro(granularidade)) return parametroInvalido(res, granularidade);
  try {
    const unidades = await unidadesDaConta(req, res, a);
    if (!unidades) return;
    const linhas = await paraCadaUnidade(unidades, async (u, s) => {
      const [fotos, primeira] = await Promise.all([
        prisma.instagramFotoDiaria.findMany({ where: { unitId: u.id, date: noPeriodo(periodo) }, orderBy: { date: 'asc' }, select: { date: true, followers: true, follows: true, mediaCount: true } }),
        prisma.instagramFotoDiaria.findFirst({ where: { unitId: u.id }, orderBy: { date: 'asc' }, select: { date: true } }),
      ]);
      const primeiraFoto = primeira ? dia(primeira.date) : null;
      // a série é só leitura do banco: o «sem alcance» dos insights não tem a ver com ela, só a conexão conta
      const codigo = s.credencial.ok ? null : s.credencial.codigo;
      return { codigo, dado: { unidade: u.slug, nome: u.name, estado: fonteDaResposta(codigo).estado, codigo, primeiraFoto, serie: montarSerie(fotos.map(daFoto), periodo, granularidade, primeiraFoto) } };
    });
    res.json(
      envelope({
        conta: a.conta,
        unidades: unidades.map((u) => u.slug),
        periodo,
        granularidade,
        dados: { unidades: linhas.map((l) => l.dado) },
        fontes: [resumirFonte('instagram', linhas.map((l) => fonteDaResposta(l.codigo)))],
        avisos: [
          'A Meta só guarda 30 dias de seguidores: esta série é a foto que o servidor tira uma vez por dia (dia de Belém) e só começa no dia da 1ª foto de cada clínica.',
          'Dia sem foto vem `null` com estado «pendente» (nunca zero): `antes` = a clínica ainda não era fotografada · `sem_foto` = a foto daquele dia não foi tirada.',
        ],
      }),
    );
  } catch (e) {
    falhou(res, e, 'instagram/serie');
  }
}
