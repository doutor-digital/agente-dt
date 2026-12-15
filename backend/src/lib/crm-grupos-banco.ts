/**
 * A porta do banco dos Grupos do CRM: uma interface pequena (o que as regras precisam) e a implementação em Prisma. O teste usa uma memória falsa com a mesma interface.
 * Toda consulta leva a CONTA e a UNIDADE: nenhum caminho lê grupo de outra clínica.
 */
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import type { MensagemDeGrupo } from './crm-grupos-mensagem.js';

export interface GrupoGravado {
  contaId: number;
  unidade: string;
  jid: string;
  nome: string;
  participantes: number | null;
  ligado: boolean;
  ligadoPor: string | null;
  ligadoEm: Date | null;
  importadoEm: Date | null;
}

export interface MensagemGravada extends MensagemDeGrupo {
  porUsuarioId: number | null;
  porNome: string | null;
  origem: 'whatsapp' | 'crm';
}

export interface FotoGravada {
  estado: 'ok' | 'sem' | 'falha';
  bytes: Buffer | null;
  mime: string | null;
  consultadaEm: Date;
}

export interface MidiaGravada {
  mime: string;
  nome: string | null;
  bytes: Buffer;
}

export interface BancoDosGrupos {
  grupos(conta: number, unidade: string): Promise<GrupoGravado[]>;
  /** todos os grupos LIGADOS de todas as contas (o que o webhook confere) */
  todosLigados(): Promise<Array<{ contaId: number; unidade: string; jid: string }>>;
  salvarGrupo(g: { contaId: number; unidade: string; jid: string; nome: string; participantes: number | null }, mudanca: { ligado: boolean; por: string; agora: Date } | null): Promise<GrupoGravado>;
  marcarImportado(conta: number, unidade: string, jid: string, agora: Date): Promise<void>;
  /** grava as mensagens que ainda não existem (a chave é conta+unidade+grupo+id do WhatsApp); devolve quantas eram novas */
  gravarMensagens(conta: number, unidade: string, linhas: readonly MensagemDeGrupo[]): Promise<number>;
  /** a mensagem que a equipe mandou pelo CRM: grava, ou, se o eco da Evolution chegou antes, acrescenta quem mandou */
  gravarEnviada(conta: number, unidade: string, linha: MensagemDeGrupo, quem: { id: number; nome: string }): Promise<void>;
  mensagens(conta: number, unidade: string, jid: string, o: { antes?: Date; depois?: Date; limite: number }): Promise<MensagemGravada[]>;
  ultimaPorGrupo(conta: number, unidade: string, jids: readonly string[]): Promise<Map<string, MensagemGravada>>;
  ultimaEnviadaEm(conta: number, unidade: string, jid: string): Promise<Date | null>;
  /** não lidas por grupo para ESTA pessoa: mensagens dos outros depois do que ela leu (sem leitura gravada vale o instante em que o grupo foi ligado) */
  naoLidas(conta: number, unidade: string, usuarioId: number): Promise<Map<string, number>>;
  marcarLida(conta: number, unidade: string, usuarioId: number, jid: string, ate: Date): Promise<void>;
  foto(conta: number, chave: string): Promise<FotoGravada | null>;
  /** das chaves pedidas, as que TÊM foto guardada (estado «ok»): só a lista, sem trazer os bytes */
  fotosComBytes(conta: number, chaves: readonly string[]): Promise<Set<string>>;
  gravarFoto(conta: number, chave: string, f: FotoGravada): Promise<void>;
  /** os autores (chave de foto «p:…») dos grupos LIGADOS que não têm foto consultada, ou com consulta vencida; `venceSem`/`venceFalha` em ms */
  autoresSemFoto(conta: number, unidade: string, agora: Date, venceSemMs: number, venceFalhaMs: number, limite: number): Promise<string[]>;
  midia(conta: number, unidade: string, jid: string, waId: string): Promise<MidiaGravada | null>;
  gravarMidia(conta: number, unidade: string, jid: string, waId: string, m: MidiaGravada): Promise<void>;
  mensagem(conta: number, unidade: string, jid: string, waId: string): Promise<MensagemGravada | null>;
}

type LinhaMsg = Prisma.CrmGrupoMensagemGetPayload<object>;
const daLinha = (r: LinhaMsg): MensagemGravada => ({
  waId: r.waId, grupoJid: r.grupoJid, deMim: r.deMim, autorChave: r.autorChave, autorNome: r.autorNome, tipo: r.tipo as MensagemGravada['tipo'], texto: r.texto, arquivoNome: r.arquivoNome, mime: r.mime,
  tamanho: r.tamanho, citada: (r.citada as MensagemGravada['citada']) ?? null, enviadaEm: r.enviadaEm, porUsuarioId: r.porUsuarioId, porNome: r.porNome, origem: r.origem === 'crm' ? 'crm' : 'whatsapp',
});
const dados = (conta: number, unidade: string, m: MensagemDeGrupo) => ({
  contaId: conta, unidade, grupoJid: m.grupoJid, waId: m.waId, deMim: m.deMim, autorChave: m.autorChave, autorNome: m.autorNome, tipo: m.tipo, texto: m.texto, arquivoNome: m.arquivoNome, mime: m.mime,
  tamanho: m.tamanho, citada: m.citada === null ? Prisma.JsonNull : (m.citada as Prisma.InputJsonValue), enviadaEm: m.enviadaEm,
});
const gg = (g: Prisma.CrmGrupoGetPayload<object>): GrupoGravado => ({ contaId: g.contaId, unidade: g.unidade, jid: g.jid, nome: g.nome, participantes: g.participantes, ligado: g.ligado, ligadoPor: g.ligadoPor, ligadoEm: g.ligadoEm, importadoEm: g.importadoEm });

export const bancoDosGrupos: BancoDosGrupos = {
  async grupos(conta, unidade) {
    return (await prisma.crmGrupo.findMany({ where: { contaId: conta, unidade } })).map(gg);
  },
  async todosLigados() {
    return prisma.crmGrupo.findMany({ where: { ligado: true }, select: { contaId: true, unidade: true, jid: true } });
  },
  async salvarGrupo(g, mudanca) {
    const chave = { contaId_unidade_jid: { contaId: g.contaId, unidade: g.unidade, jid: g.jid } };
    const base = { nome: g.nome, participantes: g.participantes };
    const r = await prisma.crmGrupo.upsert({
      where: chave,
      create: { contaId: g.contaId, unidade: g.unidade, jid: g.jid, ...base, ligado: mudanca?.ligado ?? false, ligadoPor: mudanca?.ligado ? mudanca.por : null, ligadoEm: mudanca?.ligado ? mudanca.agora : null },
      update: !mudanca ? base : mudanca.ligado ? { ...base, ligado: true, ligadoPor: mudanca.por, ligadoEm: mudanca.agora, desligadoEm: null } : { ...base, ligado: false, desligadoEm: mudanca.agora },
    });
    return gg(r);
  },
  async marcarImportado(conta, unidade, jid, agora) {
    await prisma.crmGrupo.updateMany({ where: { contaId: conta, unidade, jid }, data: { importadoEm: agora } });
  },
  async gravarMensagens(conta, unidade, linhas) {
    if (!linhas.length) return 0;
    const r = await prisma.crmGrupoMensagem.createMany({ data: linhas.map((m) => dados(conta, unidade, m)), skipDuplicates: true });
    return r.count;
  },
  async gravarEnviada(conta, unidade, linha, quem) {
    const chave = { contaId_unidade_grupoJid_waId: { contaId: conta, unidade, grupoJid: linha.grupoJid, waId: linha.waId } };
    await prisma.crmGrupoMensagem.upsert({
      where: chave,
      create: { ...dados(conta, unidade, linha), porUsuarioId: quem.id, porNome: quem.nome, origem: 'crm' },
      update: { porUsuarioId: quem.id, porNome: quem.nome, origem: 'crm' },
    });
  },
  async mensagens(conta, unidade, jid, o) {
    const rs = await prisma.crmGrupoMensagem.findMany({
      where: { contaId: conta, unidade, grupoJid: jid, ...(o.antes || o.depois ? { enviadaEm: { ...(o.antes ? { lte: o.antes } : {}), ...(o.depois ? { gt: o.depois } : {}) } } : {}) },
      orderBy: [{ enviadaEm: o.depois && !o.antes ? 'asc' : 'desc' }, { id: 'desc' }],
      take: o.limite,
    });
    return rs.map(daLinha).sort((a, b) => a.enviadaEm.getTime() - b.enviadaEm.getTime());
  },
  async ultimaPorGrupo(conta, unidade, jids) {
    const m = new Map<string, MensagemGravada>();
    if (!jids.length) return m;
    const rs = await prisma.$queryRaw<LinhaMsg[]>(Prisma.sql`
      SELECT DISTINCT ON (grupo_jid) id, conta_id AS "contaId", unidade, grupo_jid AS "grupoJid", wa_id AS "waId", de_mim AS "deMim", autor_chave AS "autorChave", autor_nome AS "autorNome", tipo, texto,
             arquivo_nome AS "arquivoNome", mime, tamanho, citada, enviada_em AS "enviadaEm", por_usuario_id AS "porUsuarioId", por_nome AS "porNome", origem, gravada_em AS "gravadaEm"
        FROM crm_grupo_mensagens
       WHERE conta_id = ${conta} AND unidade = ${unidade} AND grupo_jid IN (${Prisma.join([...jids])})
       ORDER BY grupo_jid, enviada_em DESC, id DESC`);
    for (const r of rs) m.set(r.grupoJid, daLinha(r));
    return m;
  },
  async ultimaEnviadaEm(conta, unidade, jid) {
    const r = await prisma.crmGrupoMensagem.findFirst({ where: { contaId: conta, unidade, grupoJid: jid }, orderBy: { enviadaEm: 'desc' }, select: { enviadaEm: true } });
    return r?.enviadaEm ?? null;
  },
  async naoLidas(conta, unidade, usuarioId) {
    const rs = await prisma.$queryRaw<Array<{ grupo: string; n: bigint }>>(Prisma.sql`
      SELECT m.grupo_jid AS grupo, COUNT(*)::bigint AS n
        FROM crm_grupo_mensagens m
        JOIN crm_grupos g ON g.conta_id = m.conta_id AND g.unidade = m.unidade AND g.jid = m.grupo_jid AND g.ligado
        LEFT JOIN crm_grupo_leituras l ON l.conta_id = m.conta_id AND l.unidade = m.unidade AND l.grupo_jid = m.grupo_jid AND l.usuario_id = ${usuarioId}
       WHERE m.conta_id = ${conta} AND m.unidade = ${unidade} AND NOT m.de_mim AND m.enviada_em > COALESCE(l.lida_ate, g.ligado_em, g.criado_em)
       GROUP BY m.grupo_jid`);
    return new Map(rs.map((r) => [r.grupo, Number(r.n)]));
  },
  async marcarLida(conta, unidade, usuarioId, jid, ate) {
    // nunca volta atrás: GREATEST
    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO crm_grupo_leituras (id, conta_id, unidade, usuario_id, grupo_jid, lida_ate)
      VALUES (${`l${conta}-${usuarioId}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`}, ${conta}, ${unidade}, ${usuarioId}, ${jid}, ${ate})
      ON CONFLICT (conta_id, unidade, usuario_id, grupo_jid) DO UPDATE SET lida_ate = GREATEST(crm_grupo_leituras.lida_ate, EXCLUDED.lida_ate)`);
  },
  async foto(conta, chave) {
    const r = await prisma.crmGrupoFoto.findUnique({ where: { contaId_chave: { contaId: conta, chave } } });
    return r ? { estado: r.estado as FotoGravada['estado'], bytes: r.bytes ? Buffer.from(r.bytes) : null, mime: r.mime, consultadaEm: r.consultadaEm } : null;
  },
  async fotosComBytes(conta, chaves) {
    if (!chaves.length) return new Set();
    const rs = await prisma.crmGrupoFoto.findMany({ where: { contaId: conta, chave: { in: [...chaves] }, estado: 'ok' }, select: { chave: true } });
    return new Set(rs.map((r) => r.chave));
  },
  async gravarFoto(conta, chave, f) {
    const dadosF = { estado: f.estado, bytes: f.bytes ? new Uint8Array(f.bytes) : null, mime: f.mime, consultadaEm: f.consultadaEm };
    await prisma.crmGrupoFoto.upsert({ where: { contaId_chave: { contaId: conta, chave } }, create: { contaId: conta, chave, ...dadosF }, update: dadosF });
  },
  async autoresSemFoto(conta, unidade, agora, venceSemMs, venceFalhaMs, limite) {
    const rs = await prisma.$queryRaw<Array<{ chave: string }>>(Prisma.sql`
      SELECT 'p:' || a.autor_chave AS chave
        FROM (SELECT m.autor_chave, MAX(m.enviada_em) AS ultima
                FROM crm_grupo_mensagens m
                JOIN crm_grupos g ON g.conta_id = m.conta_id AND g.unidade = m.unidade AND g.jid = m.grupo_jid AND g.ligado
               WHERE m.conta_id = ${conta} AND m.unidade = ${unidade} AND NOT m.de_mim AND m.autor_chave IS NOT NULL AND m.autor_chave NOT LIKE 'lid:%'
               GROUP BY m.autor_chave) a
        LEFT JOIN crm_grupo_fotos f ON f.conta_id = ${conta} AND f.chave = 'p:' || a.autor_chave
       WHERE f.id IS NULL
          OR (f.estado = 'sem' AND f.consultada_em < ${new Date(agora.getTime() - venceSemMs)})
          OR (f.estado = 'falha' AND f.consultada_em < ${new Date(agora.getTime() - venceFalhaMs)})
       ORDER BY a.ultima DESC
       LIMIT ${limite}`);
    return rs.map((r) => r.chave);
  },
  async midia(conta, unidade, jid, waId) {
    const r = await prisma.crmGrupoMidia.findUnique({ where: { contaId_unidade_grupoJid_waId: { contaId: conta, unidade, grupoJid: jid, waId } } });
    return r ? { mime: r.mime, nome: r.nome, bytes: Buffer.from(r.bytes) } : null;
  },
  async gravarMidia(conta, unidade, jid, waId, m) {
    const d = { mime: m.mime, nome: m.nome, bytes: new Uint8Array(m.bytes) };
    await prisma.crmGrupoMidia.upsert({ where: { contaId_unidade_grupoJid_waId: { contaId: conta, unidade, grupoJid: jid, waId } }, create: { contaId: conta, unidade, grupoJid: jid, waId, ...d }, update: d });
  },
  async mensagem(conta, unidade, jid, waId) {
    const r = await prisma.crmGrupoMensagem.findUnique({ where: { contaId_unidade_grupoJid_waId: { contaId: conta, unidade, grupoJid: jid, waId } } });
    return r ? daLinha(r) : null;
  },
};
