/**
 * Token da extensão «Doutor Digital no WhatsApp Web» (03/12/2026).
 *
 * O token é um texto aleatório de 32 bytes que a extensão guarda no navegador da recepção e manda em `Authorization: Bearer`. No banco fica só o
 * SHA-256 dele (`extensao_tokens`): quem lê a tabela não consegue usar o token. Vale para UMA unidade, vence em 7 dias e a administração revoga
 * a qualquer hora (`revogadoEm`). Revogado, vencido ou desconhecido dão a MESMA resposta — quem testa tokens não aprende nada.
 *
 * Este arquivo não conhece Express nem Chatwoot: o armazém é uma porta (o teste usa memória, a produção usa o banco).
 */
import { createHash, randomBytes } from 'node:crypto';
import { prisma } from './prisma.js';

export const PREFIXO_DO_TOKEN = 'dde_';
export const VALIDADE_DO_TOKEN_DIAS = 7;
/** O «último uso» só é regravado se passou isto: o painel consulta a cada troca de conversa e não pode virar uma escrita por consulta. */
export const TOQUE_MINIMO_MS = 5 * 60_000;

export interface LinhaDoToken {
  id: string;
  tokenHash: string;
  unitId: string;
  origem: 'chatwoot' | 'painel';
  agenteId: number | null;
  email: string;
  nome: string | null;
  criadoEm: Date;
  expiraEm: Date;
  ultimoUsoEm: Date | null;
  revogadoEm: Date | null;
}

export interface QuemEntrou {
  tokenId: string;
  unitId: string;
  origem: 'chatwoot' | 'painel';
  agenteId: number | null;
  email: string;
  nome: string | null;
}

export interface ArmazemDeTokens {
  criar(l: Omit<LinhaDoToken, 'id' | 'criadoEm' | 'ultimoUsoEm' | 'revogadoEm'> & { criadoEm: Date }): Promise<LinhaDoToken>;
  porHash(hash: string): Promise<LinhaDoToken | null>;
  tocar(id: string, quando: Date): Promise<void>;
  /** revoga UM token; devolve se existia e estava ativo */
  revogar(id: string, quando: Date): Promise<boolean>;
  /** revoga todos os ativos do e-mail (na unidade, ou em todas se `unitId` for null); devolve quantos */
  revogarDoEmail(email: string, unitId: string | null, quando: Date): Promise<number>;
  /** todos os tokens ativos de uma unidade (a chave da extensão foi desligada nela) */
  revogarDaUnidade(unitId: string, quando: Date): Promise<number>;
  /** os tokens ativos (sem o hash); a administração vê quem tem acesso */
  ativos(unitId: string | null): Promise<Array<Omit<LinhaDoToken, 'tokenHash'>>>;
}

export const hashDoToken = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');

export function novoToken(): { token: string; hash: string } {
  const token = PREFIXO_DO_TOKEN + randomBytes(32).toString('base64url');
  return { token, hash: hashDoToken(token) };
}

/** `Authorization: Bearer dde_…` → o token, ou null (formato errado nem chega ao banco). */
export function tokenDoCabecalho(authorization: string | undefined | null): string | null {
  const m = /^Bearer\s+(dde_[A-Za-z0-9_-]{43})$/.exec((authorization ?? '').trim());
  return m ? m[1]! : null;
}

export async function emitirToken(
  arm: ArmazemDeTokens,
  dados: { unitId: string; origem: 'chatwoot' | 'painel'; agenteId: number | null; email: string; nome: string | null },
  agora: Date,
  validadeDias = VALIDADE_DO_TOKEN_DIAS,
): Promise<{ token: string; expiraEm: Date }> {
  const { token, hash } = novoToken();
  const expiraEm = new Date(agora.getTime() + validadeDias * 86_400_000);
  await arm.criar({ ...dados, email: dados.email.trim().toLowerCase(), tokenHash: hash, criadoEm: agora, expiraEm });
  return { token, expiraEm };
}

/** O token vale agora? Devolve quem é (e a unidade a que ele pertence) ou null. Nunca diz POR QUE não vale. */
export async function validarToken(arm: ArmazemDeTokens, bruto: string | null, agora: Date): Promise<QuemEntrou | null> {
  if (!bruto) return null;
  const linha = await arm.porHash(hashDoToken(bruto));
  if (!linha || linha.revogadoEm || linha.expiraEm.getTime() <= agora.getTime()) return null;
  if (!linha.ultimoUsoEm || agora.getTime() - linha.ultimoUsoEm.getTime() >= TOQUE_MINIMO_MS) {
    void arm.tocar(linha.id, agora).catch(() => undefined); // o «último uso» é informativo: falhar aqui não derruba a consulta
  }
  return { tokenId: linha.id, unitId: linha.unitId, origem: linha.origem, agenteId: linha.agenteId, email: linha.email, nome: linha.nome };
}

export function armazemDoBanco(): ArmazemDeTokens {
  const paraLinha = (l: Awaited<ReturnType<typeof prisma.extensaoToken.findUniqueOrThrow>>): LinhaDoToken => ({ ...l, origem: l.origem === 'painel' ? 'painel' : 'chatwoot' });
  return {
    async criar(l) {
      return paraLinha(await prisma.extensaoToken.create({ data: l }));
    },
    async porHash(hash) {
      const l = await prisma.extensaoToken.findUnique({ where: { tokenHash: hash } });
      return l ? paraLinha(l) : null;
    },
    async tocar(id, quando) {
      await prisma.extensaoToken.update({ where: { id }, data: { ultimoUsoEm: quando } });
    },
    async revogar(id, quando) {
      const r = await prisma.extensaoToken.updateMany({ where: { id, revogadoEm: null }, data: { revogadoEm: quando } });
      return r.count > 0;
    },
    async revogarDoEmail(email, unitId, quando) {
      const r = await prisma.extensaoToken.updateMany({
        where: { email: email.trim().toLowerCase(), revogadoEm: null, ...(unitId ? { unitId } : {}) },
        data: { revogadoEm: quando },
      });
      return r.count;
    },
    async revogarDaUnidade(unitId, quando) {
      const r = await prisma.extensaoToken.updateMany({ where: { unitId, revogadoEm: null }, data: { revogadoEm: quando } });
      return r.count;
    },
    async ativos(unitId) {
      const linhas = await prisma.extensaoToken.findMany({
        where: { revogadoEm: null, expiraEm: { gt: new Date() }, ...(unitId ? { unitId } : {}) },
        orderBy: { criadoEm: 'desc' },
        take: 500,
      });
      return linhas.map((l) => {
        const { tokenHash: _h, ...resto } = paraLinha(l);
        return resto;
      });
    },
  };
}
