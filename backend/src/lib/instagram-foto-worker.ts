/**
 * A foto diária do Instagram de cada clínica (seguidores, seguindo, nº de posts), para a série `/api/v1/instagram/serie`: a Meta só guarda 30 dias de
 * `follower_count`, então a história de seguidores é esta, uma linha por unidade por dia.
 *
 * Leve: a cada hora olha quais unidades do CRM ainda não têm a foto de HOJE (dia de Belém) e tira só essas — 1 chamada à Meta (`me`) por unidade por dia,
 * nunca mais. Quem acorda depois de um deploy ou de uma queda se completa sozinho na hora seguinte. Um escritor só desta tabela (não existe outro caminho
 * que grave foto): a resposta da API nunca grava. Sem a leitura do CRM ligada (`CHATWOOT_DB_LEITURA_URL`) ou com a clínica sem Instagram conectado, a
 * unidade é pulada e contada no log (sem token). `INSTAGRAM_FOTO_DESLIGADA=1` desliga a rotina inteira.
 */
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { diaEmBelem } from './chatwoot-hoje.js';
import { unidadesConfiguradas } from './chatwoot-unidades.js';
import { lerPerfil, type PerfilIg, type ResultadoIg } from './instagram-graph.js';
import { reagirAoTokenRecusado, situacaoDoInstagram, type SituacaoDoInstagram } from './metricas-v1-instagram-fonte.js';

const TICK_MS = 60 * 60_000;

export interface UnidadeDaFoto {
  id: string;
  slug: string;
}
export interface PortasDaFoto {
  unidades(): Promise<UnidadeDaFoto[]>;
  jaTemFoto(unitId: string, dia: string): Promise<boolean>;
  situacao(u: UnidadeDaFoto): Promise<SituacaoDoInstagram>;
  perfil(token: string): Promise<ResultadoIg<PerfilIg>>;
  gravar(unitId: string, dia: string, p: PerfilIg): Promise<void>;
  agora(): number;
}

export const portasReaisDaFoto: PortasDaFoto = {
  async unidades() {
    const slugs = unidadesConfiguradas().map((c) => c.slug);
    if (!slugs.length) return [];
    return prisma.unit.findMany({ where: { slug: { in: slugs }, isActive: true }, select: { id: true, slug: true }, orderBy: { slug: 'asc' } });
  },
  async jaTemFoto(unitId, dia) {
    return !!(await prisma.instagramFotoDiaria.findUnique({ where: { unitId_date: { unitId, date: new Date(`${dia}T00:00:00Z`) } }, select: { id: true } }));
  },
  situacao: (u) => situacaoDoInstagram(u.slug, process.env, u.id),
  perfil: (token) => lerPerfil(token),
  async gravar(unitId, dia, p) {
    const date = new Date(`${dia}T00:00:00Z`);
    await prisma.instagramFotoDiaria.upsert({
      where: { unitId_date: { unitId, date } },
      create: { unitId, date, followers: p.seguidores, follows: p.seguindo, mediaCount: p.posts },
      update: { followers: p.seguidores, follows: p.seguindo, mediaCount: p.posts, coletadoEm: new Date() },
    });
  },
  agora: () => Date.now(),
};

export interface ResultadoDaFoto {
  dia: string;
  tiradas: number;
  jaTinham: number;
  /** quem foi pulado, por motivo (o código fixo da fonte; nunca o token) */
  puladas: Record<string, number>;
}

/** Uma passada: tira a foto de hoje das unidades que ainda não têm. Nunca lança por causa de UMA unidade. */
export async function tirarFotosDeHoje(portas: PortasDaFoto = portasReaisDaFoto): Promise<ResultadoDaFoto> {
  const dia = diaEmBelem(portas.agora());
  const r: ResultadoDaFoto = { dia, tiradas: 0, jaTinham: 0, puladas: {} };
  const pular = (motivo: string) => {
    r.puladas[motivo] = (r.puladas[motivo] ?? 0) + 1;
  };
  for (const u of await portas.unidades()) {
    try {
      if (await portas.jaTemFoto(u.id, dia)) {
        r.jaTinham += 1;
        continue;
      }
      const s = await portas.situacao(u);
      if (!s.credencial.ok) {
        pular(s.credencial.codigo);
        continue;
      }
      const p = await portas.perfil(s.credencial.token);
      if (!p.ok) {
        // 190 no token da conexão própria: marca «reconectar» (a próxima passada já usa o token do CRM)
        await reagirAoTokenRecusado(s, p.codigo);
        pular(`meta_${p.codigo}`);
        continue;
      }
      // perfil sem nenhum número = nada a guardar (não grava linha vazia que pareceria um dia «zerado»)
      if (p.dados.seguidores === null && p.dados.seguindo === null && p.dados.posts === null) {
        pular('perfil_vazio');
        continue;
      }
      await portas.gravar(u.id, dia, p.dados);
      r.tiradas += 1;
    } catch (err) {
      pular('erro');
      logger.warn({ err: String(err), unidade: u.slug }, 'instagram-foto: falhou para uma unidade');
    }
  }
  return r;
}

let timer: NodeJS.Timeout | null = null;
let primeiro: NodeJS.Timeout | null = null;
let rodando = false;

async function tick(): Promise<void> {
  // quem perdeu a liderança (`stop`) não tira foto: um escritor só
  if (!timer || rodando || process.env.INSTAGRAM_FOTO_DESLIGADA === '1') return;
  rodando = true;
  try {
    const r = await tirarFotosDeHoje();
    // silêncio quando não há nada a fazer (sem CRM ligado ou todas já tiradas): só fala quando tirou ou quando uma conexão falhou
    const falhas = Object.entries(r.puladas).filter(([k]) => k !== 'leitura_do_crm_desligada' && k !== 'falta_credencial');
    if (r.tiradas > 0 || falhas.length > 0) logger.info(r, 'instagram-foto: passada concluída');
  } catch (err) {
    logger.error({ err: String(err) }, 'instagram-foto: passada falhou');
  } finally {
    rodando = false;
  }
}

export function startInstagramFotoWorker(): void {
  if (timer) return;
  logger.info('instagram-foto: iniciado');
  timer = setInterval(() => void tick(), TICK_MS);
  primeiro = setTimeout(() => void tick(), 2 * 60_000);
  primeiro.unref();
}

export function stopInstagramFotoWorker(): void {
  if (primeiro) {
    clearTimeout(primeiro);
    primeiro = null;
  }
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
