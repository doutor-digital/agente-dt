/**
 * Leitura do registro da montagem de contexto (`contexto_registros`), para a API só de SUPER_ADMIN (`controllers/contexto-registros.controller.ts`) e, depois, a tela
 * «Context Inspector». Tudo o que se devolve aqui já é só contagem, situação, id e tamanho (a tabela não tem texto de paciente); as chamadas ao modelo voltam SEM
 * `request_body`/`response_body` (o texto, mascarado, mora lá e é uma ida deliberada).
 *
 * ISOLAMENTO: toda consulta leva `unitId` no filtro. Sem unidade, não há consulta (quem chama devolve 400).
 */
export interface FiltroDosRegistros {
  unitId: string;
  de?: Date;
  ate?: Date;
  /** só os mais velhos que este ponto (paginação: o `createdAt` E o `id` do último da página anterior; sem `id` vale só a data) */
  antes?: { em: Date; id?: string };
  canal?: 'kommo' | 'chatwoot';
  /** Kommo: o thread_id exato */
  threadId?: string;
  /** Atende; `null` = a conta do ambiente (a linha guarda `conta_chatwoot` nulo) */
  conta?: number | null;
  conversa?: number;
  limite: number;
}

export interface BancoDeLeitura {
  contextoRegistro: {
    findMany(args: Record<string, unknown>): Promise<Array<Record<string, any>>>;
    findUnique(args: Record<string, unknown>): Promise<Record<string, any> | null>;
  };
  llmCall: { findMany(args: Record<string, unknown>): Promise<Array<Record<string, any>>> };
}

export const LIMITE_PADRAO = 50;
export const LIMITE_MAXIMO = 200;

/**
 * O `limite` da página: ausente = `LIMITE_PADRAO`; presente tem de ser inteiro de 1 a `LIMITE_MAXIMO` (texto de dígitos). `0`, `0.5`, `-3`, `abc` e `201` são `'invalido'`
 * (a consulta devolve 400, como os outros parâmetros inválidos: antes `0.5` virava 0 linhas e `abc` virava 50, sem avisar).
 */
export function limiteDaConsulta(bruto: unknown): number | 'invalido' {
  if (bruto === undefined || bruto === null || (typeof bruto === 'string' && !bruto.trim())) return LIMITE_PADRAO;
  const t = typeof bruto === 'string' ? bruto.trim() : '';
  const n = Number(t);
  return /^\d+$/.test(t) && Number.isSafeInteger(n) && n >= 1 && n <= LIMITE_MAXIMO ? n : 'invalido';
}

/** O filtro do Prisma. `unitId` SEMPRE presente. */
export function filtroDoPrisma(f: FiltroDosRegistros): Record<string, unknown> {
  const quando: Record<string, Date> = {};
  if (f.de) quando.gte = f.de;
  if (f.ate) quando.lte = f.ate;
  // cursor composto: a data sozinha perdia as linhas gravadas no MESMO milissegundo da fronteira (rajada de turnos na mesma unidade)
  const cursor = f.antes
    ? f.antes.id
      ? { OR: [{ createdAt: { lt: f.antes.em } }, { createdAt: f.antes.em, id: { lt: f.antes.id } }] }
      : { createdAt: { lt: f.antes.em } }
    : null;
  // `conta_chatwoot` nulo não quer dizer «Atende da conta do ambiente»: toda linha do Kommo também o tem nulo. Filtrar por conta (número ou `null`) é falar do Atende, então
  // exige o canal `chatwoot` ALÉM do `canal` pedido (`conta=…&canal=kommo` não acha nada, em vez de trazer o Kommo).
  const e: Record<string, unknown>[] = [];
  if (cursor) e.push(cursor);
  if (f.conta !== undefined) e.push({ canal: 'chatwoot' });
  return {
    unitId: f.unitId,
    ...(Object.keys(quando).length ? { createdAt: quando } : {}),
    ...(e.length ? { AND: e } : {}),
    ...(f.canal ? { canal: f.canal } : {}),
    ...(f.threadId ? { threadId: f.threadId } : {}),
    ...(f.conta !== undefined ? { contaChatwoot: f.conta } : {}),
    ...(f.conversa !== undefined ? { conversaChatwoot: f.conversa } : {}),
  };
}

export async function listarRegistros(banco: BancoDeLeitura, f: FiltroDosRegistros) {
  const registros = await banco.contextoRegistro.findMany({
    where: filtroDoPrisma(f),
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: f.limite,
  });
  const ultimo = registros[registros.length - 1];
  return {
    registros,
    // a próxima página começa antes do último daqui («data|id»; o `antes` da consulta seguinte aceita este valor); nulo quando a página veio incompleta (acabou)
    proximo: registros.length === f.limite && ultimo ? `${(ultimo.createdAt as Date).toISOString()}|${String(ultimo.id)}` : null,
  };
}

/** As `llm_calls` do turno ficam gravadas ATÉ pouco antes da linha (que é escrita no fim do turno): a janela evita varrer a tabela, que não tem índice na coluna nova. */
const ANTES_DA_LINHA_MS = 30 * 60_000;
const DEPOIS_DA_LINHA_MS = 5 * 60_000;

/** Como as chamadas ao modelo foram achadas: pelo trace (Kommo), pela coluna nova (Atende), ou `indisponivel_sem_trace_id` (linha do Kommo sem trace: `chamadas` vazio NÃO quer dizer que não houve chamada). */
export type LigacaoDasChamadas = 'trace_id' | 'contexto_registro_id' | 'indisponivel_sem_trace_id';

export async function detalheDoRegistro(banco: BancoDeLeitura, id: string) {
  const registro = await banco.contextoRegistro.findUnique({ where: { id } });
  if (!registro) return null;
  const criado = (registro.createdAt as Date).getTime();
  const janela = { gte: new Date(criado - ANTES_DA_LINHA_MS), lte: new Date(criado + DEPOIS_DA_LINHA_MS) };
  const campos = { id: true, model: true, endpoint: true, promptTokens: true, completionTokens: true, totalTokens: true, costUsd: true, latencyMs: true, status: true, createdAt: true };
  // Kommo: pelo trace (índice); Atende: pela coluna nova, dentro da janela de tempo (índice de created_at). O mesmo registro nunca tem os dois.
  // `ligacao` separa «não há chamadas» de «não deu para ligar»: linha do Kommo sem trace_id não tem por onde achar as chamadas (o `[]` não quer dizer que não houve)
  const ligacao: LigacaoDasChamadas = registro.traceId ? 'trace_id' : registro.canal === 'chatwoot' ? 'contexto_registro_id' : 'indisponivel_sem_trace_id';
  const chamadas =
    ligacao === 'trace_id'
      ? await banco.llmCall.findMany({ where: { traceId: registro.traceId, unitId: registro.unitId }, orderBy: { createdAt: 'asc' }, select: campos })
      : ligacao === 'contexto_registro_id'
        ? await banco.llmCall.findMany({ where: { contextoRegistroId: registro.id, unitId: registro.unitId, createdAt: janela }, orderBy: { createdAt: 'asc' }, select: campos })
        : [];
  return { registro, ligacao, chamadas: chamadas.map((c): Record<string, any> => ({ ...c, costUsd: Number(c.costUsd) })) };
}
