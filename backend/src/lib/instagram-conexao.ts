/**
 * A conexão do Instagram COM a permissão de alcance, guardada por unidade (`instagram_conexao`) e mantida viva por uma rotina de renovação.
 *
 * O token de 60 dias fica CIFRADO no banco (AES-256-GCM, o mesmo cofre das integrações: `lib/integracoes/cofre.ts`) e só existe em claro na memória, na hora de
 * chamar a Meta. Nada daqui devolve o token em resposta nem o escreve em log: o log só leva a unidade e um código fixo.
 *
 * Quando existe e vale, é este token que a API de métricas usa (ele tem `instagram_business_manage_insights`); sem ele (ou vencido, ou recusado) a API cai no token da
 * caixa do CRM, que lê perfil e posts mas não o alcance. Quem precisa ligar de novo vê o botão na tela; a renovação só falha para o que a Meta recusa de fato.
 */
import { prisma } from './prisma.js';
import { env } from './env.js';
import { logger } from './logger.js';
import { cifrar, decifrar } from './integracoes/cofre.js';
import { renovarToken, type Resultado } from './instagram-oauth.js';

const segredo = (): string => process.env.INTEGRACOES_CHAVE_MESTRA || env.SESSION_JWT_SECRET;
const DIA_MS = 86_400_000;

export type ConexaoPropria =
  | { ok: true; token: string; instagramId: string; expiraEm: Date; verificada: boolean }
  /** `indisponivel` = não deu para ler (banco fora, tabela ainda sem migrar): não é «reconectar» */
  | { ok: false; codigo: 'sem_conexao' | 'reconectar' | 'indisponivel' };

/**
 * A conexão própria da unidade, pronta para usar (nunca lança). Sem linha = `sem_conexao`; vencida, recusada pela Meta ou com o cofre que não abre mais (chave-mestra trocada,
 * linha corrompida) = `reconectar`; banco fora ou tabela ainda sem migrar = `indisponivel` (não é «reconectar»: ninguém desligou nada). Em todos os casos a API cai no token do CRM.
 */
export async function lerConexaoPropria(unitId: string, agora: () => number = Date.now): Promise<ConexaoPropria> {
  let c;
  try {
    c = await prisma.instagramConexao.findUnique({ where: { unitId } });
  } catch {
    return { ok: false, codigo: 'indisponivel' };
  }
  if (!c) return { ok: false, codigo: 'sem_conexao' };
  if (c.estado !== 'ok' || c.expiraEm.getTime() <= agora()) return { ok: false, codigo: 'reconectar' };
  try {
    return { ok: true, token: decifrar(c.tokenCifrado, segredo()), instagramId: c.instagramId, expiraEm: c.expiraEm, verificada: c.verificada };
  } catch {
    return { ok: false, codigo: 'reconectar' };
  }
}

/**
 * A Meta recusou (190) o token da conexão própria no uso (perfil, posts, foto diária): marca «reconectar» para a API voltar ao token do CRM e a tela pedir a religação.
 * Só marca se a linha ainda tem ESSE token (religar no meio não é desfeito). Devolve se marcou.
 */
export async function invalidarConexaoPropria(unitId: string, tokenUsado: string): Promise<boolean> {
  try {
    const c = await prisma.instagramConexao.findUnique({ where: { unitId }, select: { tokenCifrado: true, estado: true } });
    if (!c || c.estado !== 'ok' || decifrar(c.tokenCifrado, segredo()) !== tokenUsado) return false;
    const r = await prisma.instagramConexao.updateMany({ where: { unitId, tokenCifrado: c.tokenCifrado }, data: { estado: 'reconectar' } });
    if (r.count > 0) logger.warn({ unidade: unitId }, 'instagram-conexao: a Meta recusou o token no uso; precisa ligar de novo');
    return r.count > 0;
  } catch {
    return false;
  }
}

export async function gravarConexao(o: { unitId: string; instagramId: string; token: string; expiraEm: Date; conectadoPor: number | null; verificada: boolean }): Promise<void> {
  const tokenCifrado = cifrar(o.token, segredo());
  await prisma.instagramConexao.upsert({
    where: { unitId: o.unitId },
    create: { unitId: o.unitId, instagramId: o.instagramId, tokenCifrado, expiraEm: o.expiraEm, conectadoPor: o.conectadoPor, verificada: o.verificada, estado: 'ok' },
    update: { instagramId: o.instagramId, tokenCifrado, expiraEm: o.expiraEm, conectadoPor: o.conectadoPor, verificada: o.verificada, estado: 'ok', conectadoEm: new Date(), renovadoEm: null },
  });
}

/** Marca o `state` como usado: `true` = é a primeira vez (pode seguir), `false` = já tinha sido usado (recusar). Qualquer outro erro do banco sobe. */
export async function usarEstadoUmaVez(nonce: string): Promise<boolean> {
  try {
    await prisma.instagramOauthUsado.create({ data: { nonce } });
    return true;
  } catch (e) {
    if ((e as { code?: string })?.code === 'P2002') return false;
    throw e;
  }
}

/** Para a tela: a situação da conexão própria da unidade, sem o token. Sai da MESMA leitura que a API usa (`lerConexaoPropria`): o que a tela diz é o que está valendo. */
export async function situacaoDaConexao(unitId: string, agora: () => number = Date.now): Promise<{ estado: 'sem_conexao' | 'ok' | 'reconectar'; expiraEm: string | null; verificada: boolean | null }> {
  const c = await lerConexaoPropria(unitId, agora);
  if (c.ok) return { estado: 'ok', expiraEm: c.expiraEm.toISOString(), verificada: c.verificada };
  return { estado: c.codigo === 'reconectar' ? 'reconectar' : 'sem_conexao', expiraEm: null, verificada: null };
}

// ── renovação ────────────────────────────────────────────────────────────────────────────────────

/** Renova quando faltam menos de 30 dos 60 dias (a Meta só aceita com 24 h ou mais de vida): uma renovação por mês, com folga para falhas passageiras. */
export const RENOVAR_QUANDO_FALTAM_MS = 30 * DIA_MS;
export const RENOVAR_DEPOIS_DE_MS = DIA_MS;

export interface ConexaoParaRenovar {
  unitId: string;
  tokenCifrado: string;
  expiraEm: Date;
  conectadoEm: Date;
  renovadoEm: Date | null;
}
export interface PortasDaRenovacao {
  listar(): Promise<ConexaoParaRenovar[]>;
  renovar(token: string): Promise<Resultado<{ token: string; expiraEmSegundos: number }>>;
  /** Só grava se a linha ainda tem o token que foi lido (`tokenLido`): se a administradora religou no meio da renovação, o token novo dela NÃO é sobrescrito pelo renovado do antigo. */
  salvar(unitId: string, tokenLido: string, novo: { tokenCifrado: string; expiraEm: Date; renovadoEm: Date }): Promise<void>;
  reconectar(unitId: string, tokenLido: string): Promise<void>;
  agora(): number;
}

export const portasReaisDaRenovacao: PortasDaRenovacao = {
  listar: () => prisma.instagramConexao.findMany({ where: { estado: 'ok' }, select: { unitId: true, tokenCifrado: true, expiraEm: true, conectadoEm: true, renovadoEm: true } }),
  renovar: renovarToken,
  async salvar(unitId, tokenLido, novo) {
    await prisma.instagramConexao.updateMany({ where: { unitId, tokenCifrado: tokenLido }, data: novo });
  },
  async reconectar(unitId, tokenLido) {
    await prisma.instagramConexao.updateMany({ where: { unitId, tokenCifrado: tokenLido }, data: { estado: 'reconectar' } });
  },
  agora: () => Date.now(),
};

export interface ResultadoDaRenovacao {
  renovadas: number;
  adiadas: number;
  reconectar: number;
  falhas: number;
}

/** Uma passada: renova o que está na hora, marca «reconectar» o que a Meta recusou ou venceu, deixa para a próxima o que foi só uma falha de rede. */
export async function renovarConexoes(portas: PortasDaRenovacao = portasReaisDaRenovacao): Promise<ResultadoDaRenovacao> {
  const r: ResultadoDaRenovacao = { renovadas: 0, adiadas: 0, reconectar: 0, falhas: 0 };
  const agora = portas.agora();
  for (const c of await portas.listar()) {
    try {
      if (c.expiraEm.getTime() <= agora) {
        await portas.reconectar(c.unitId, c.tokenCifrado);
        r.reconectar += 1;
        logger.warn({ unidade: c.unitId }, 'instagram-conexao: venceu sem renovar; precisa ligar de novo');
        continue;
      }
      const desdeAUltima = agora - Math.max(c.conectadoEm.getTime(), c.renovadoEm?.getTime() ?? 0);
      if (c.expiraEm.getTime() - agora > RENOVAR_QUANDO_FALTAM_MS || desdeAUltima < RENOVAR_DEPOIS_DE_MS) {
        r.adiadas += 1;
        continue;
      }
      let token: string;
      try {
        token = decifrar(c.tokenCifrado, segredo());
      } catch {
        await portas.reconectar(c.unitId, c.tokenCifrado);
        r.reconectar += 1;
        logger.warn({ unidade: c.unitId }, 'instagram-conexao: não consegui abrir o token guardado; precisa ligar de novo');
        continue;
      }
      const n = await portas.renovar(token);
      if (n.ok) {
        await portas.salvar(c.unitId, c.tokenCifrado, { tokenCifrado: cifrar(n.dados.token, segredo()), expiraEm: new Date(agora + n.dados.expiraEmSegundos * 1000), renovadoEm: new Date(agora) });
        r.renovadas += 1;
      } else if (n.codigo !== 'recusado') {
        r.falhas += 1; // rede, Meta fora ou resposta que não deu para ler: NÃO é recusa de token, tenta de novo na próxima passada
      } else {
        await portas.reconectar(c.unitId, c.tokenCifrado);
        r.reconectar += 1;
        logger.warn({ unidade: c.unitId, codigo: n.codigo }, 'instagram-conexao: a Meta recusou a renovação; precisa ligar de novo');
      }
    } catch (err) {
      r.falhas += 1;
      logger.warn({ unidade: c.unitId, err: String(err) }, 'instagram-conexao: a renovação de uma unidade falhou');
    }
  }
  return r;
}

const TICK_MS = 6 * 3_600_000;
let timer: NodeJS.Timeout | null = null;
let primeiro: NodeJS.Timeout | null = null;
let rodando = false;

async function tick(): Promise<void> {
  if (!timer || rodando) return;
  rodando = true;
  try {
    const r = await renovarConexoes();
    if (r.renovadas || r.reconectar || r.falhas) logger.info(r, 'instagram-conexao: passada de renovação');
  } catch (err) {
    logger.error({ err: String(err) }, 'instagram-conexao: a renovação falhou');
  } finally {
    rodando = false;
  }
}

export function startInstagramRenovacaoWorker(): void {
  if (timer) return;
  logger.info('instagram-conexao: renovação iniciada');
  timer = setInterval(() => void tick(), TICK_MS);
  primeiro = setTimeout(() => void tick(), 3 * 60_000);
  primeiro.unref();
}

export function stopInstagramRenovacaoWorker(): void {
  if (primeiro) {
    clearTimeout(primeiro);
    primeiro = null;
  }
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
