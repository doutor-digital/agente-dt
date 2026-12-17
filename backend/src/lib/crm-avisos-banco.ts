/**
 * O banco do sino de avisos: gravar o que a varredura achou, listar para quem pode ver e guardar o «lido» por pessoa.
 * A ÚNICA escrita que a TELA provoca é o «lido» (`crm_avisos_lidos` e `crm_avisos_marca`); os avisos em si só nascem na varredura (`crm-avisos-worker.ts`).
 * Nada aqui é apagado: a lista só mostra os últimos 7 dias.
 */
import { prisma } from './prisma.js';
import { estaLido, filtroDeVisibilidade, type AvisoDaLista, type NovoAviso, type QuemVe } from './crm-avisos.js';

/** Teto de avisos devolvidos por pedido (a tela mostra os mais novos; o resto está a um «Marcar tudo como lido» de distância). */
export const MAX_NA_LISTA = 100;
/** Teto de avisos gravados por conta por rodada: se um defeito soltar tudo de uma vez, vaza só um pouco. */
export const MAX_POR_RODADA = 200;

/** Grava os avisos novos. O mesmo fato (conta + chave) nunca duplica. Devolve quantos entraram. */
export async function gravarAvisos(contaId: number, avisos: readonly NovoAviso[]): Promise<number> {
  const lote = avisos.slice(0, MAX_POR_RODADA);
  if (!lote.length) return 0;
  const r = await prisma.crmAviso.createMany({
    data: lote.map((a) => ({
      contaId, caixaId: a.caixaId, conversaId: a.conversaId, atribuidoId: a.atribuidoId, tipo: a.tipo, grupo: a.grupo, alcance: a.alcance, urgente: a.urgente,
      titulo: a.titulo, texto: a.texto, contatoNome: a.contatoNome, chave: a.chave, ocorridoEm: a.ocorridoEm,
    })),
    skipDuplicates: true,
  });
  return r.count;
}

/** A lista desta pessoa (do mais novo para o mais velho) e quantos ela ainda não leu. */
export async function listarAvisos(contaId: number, q: QuemVe, agoraMs: number = Date.now()): Promise<{ avisos: AvisoDaLista[]; naoLidos: number }> {
  const linhas = await prisma.crmAviso.findMany({
    where: filtroDeVisibilidade(contaId, q, agoraMs) as never,
    orderBy: { criadoEm: 'desc' },
    take: MAX_NA_LISTA,
    include: { lidos: { where: { usuarioId: q.usuarioId }, select: { avisoId: true } } },
  });
  const contas = [...new Set(linhas.map((l) => l.contaId))];
  const marcas = contas.length ? await prisma.crmAvisoMarca.findMany({ where: { usuarioId: q.usuarioId, contaId: { in: contas } } }) : [];
  const ate = new Map(marcas.map((m) => [m.contaId, m.lidoAte]));
  const avisos = linhas.map((l): AvisoDaLista => ({
    id: l.id, tipo: l.tipo, grupo: l.grupo, urgente: l.urgente, titulo: l.titulo, texto: l.texto, contato: l.contatoNome, conversa: l.conversaId, conta: l.contaId,
    ocorridoEm: l.ocorridoEm.toISOString(), criadoEm: l.criadoEm.toISOString(), lido: estaLido(l.criadoEm, ate.get(l.contaId) ?? null, l.lidos.length > 0),
  }));
  return { avisos, naoLidos: avisos.filter((a) => !a.lido).length };
}

/** A pessoa leu estes avisos (só os ids que existem e que ELA pode ver). Devolve quantos marcou. */
export async function marcarLidos(contaId: number, q: QuemVe, ids: readonly string[], agoraMs: number = Date.now()): Promise<number> {
  const limpos = [...new Set(ids.filter((i) => typeof i === 'string' && i.length > 0 && i.length <= 40))].slice(0, MAX_NA_LISTA);
  if (!limpos.length) return 0;
  const visiveis = await prisma.crmAviso.findMany({ where: { AND: [filtroDeVisibilidade(contaId, q, agoraMs) as never, { id: { in: limpos } }] }, select: { id: true } });
  if (!visiveis.length) return 0;
  const r = await prisma.crmAvisoLido.createMany({ data: visiveis.map((v) => ({ avisoId: v.id, usuarioId: q.usuarioId })), skipDuplicates: true });
  return r.count;
}

/** «Marcar tudo como lido»: tudo o que nasceu até agora, nesta conta, passa a contar como lido para a pessoa. */
export async function marcarTudoComoLido(contaId: number, usuarioId: number, agora: Date = new Date()): Promise<void> {
  await prisma.crmAvisoMarca.upsert({ where: { contaId_usuarioId: { contaId, usuarioId } }, create: { contaId, usuarioId, lidoAte: agora }, update: { lidoAte: agora } });
}
