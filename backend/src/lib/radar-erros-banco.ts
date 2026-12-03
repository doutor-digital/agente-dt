/**
 * Radar de erros da Sofia — a parte que toca no mundo: lê o banco (SÓ LEITURA), guarda o estado em `vigia_alertas` (chaves `radar:…`) e avisa.
 * As decisões estão em `radar-erros.ts`.
 *
 * Destino (decisão do João, 02/12/2026): NASCE mandando só ao Telegram pessoal dele (`enviarAvisoDoVigia`, o mesmo caminho do vigia da rede).
 * O grupo da equipe só entra com `RADAR_ERROS_GRUPO=1` (e então vale o `VIGIA_CANAIS_GRUPO`/`_NOME` do vigia dos canais, com a conferência
 * do nome do grupo). NADA vai para cliente, clínica ou paciente.
 *
 * Chaves por env: `RADAR_ERROS_DESLIGADO=1` desliga tudo; `RADAR_ERROS_SEM_AVISOS=1` deixa só o resumo das 8 h; `RADAR_ERROS_SEM_RESUMO=1`
 * deixa só os avisos; `RADAR_ERROS_IGNORAR=slug,slug` (padrão: hm-tecnologia, magalhaes-advocacia — não são clínica).
 *
 * Quem roda: só o líder (`worker-lease`, ver server.ts), de 30 em 30 min. O resumo das 8 h sai uma vez por dia (a marca `radar-resumo:AAAA-MM-DD`
 * em `vigia_alertas` impede repetir depois de um deploy).
 *
 * Datas: `execution_traces/steps/messages.created_at` são `timestamp` SEM fuso, gravados em UTC, e o banco roda em America/Sao_Paulo — toda
 * janela parte de um instante ISO com `Z` convertido para UTC sem fuso, como em `vigia-rede-banco.ts`.
 *
 * Privacidade: lê texto de paciente SÓ para casar padrão (dentro do Postgres); o que sai do banco são contagens e ids de trace. Nada de
 * conteúdo vai para log nem para aviso.
 */
import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { criarStoreDoBanco, enviarAvisoDoVigia } from './vigia-rede-banco.js';
import { configEvolution, enviarAvisoDeCanal } from './vigia-canais-banco.js';
import {
  AUTOMACOES_DO_GRUPO,
  CATEGORIAS,
  EXEMPLO_DE_CONVERSA,
  CATEGORIAS_DE_PASSO,
  LIMIARES_RADAR,
  MARCADORES_DE_DECISAO,
  PADRAO_CAIXA_ALTA,
  PADRAO_INGLES,
  PADROES_DO_PACIENTE,
  avaliarRadar,
  configDoRadar,
  diaBrasilia,
  decidirResumo,
  horaDeBrasilia,
  indexar,
  inicioDoDiaBrasilia,
  montarTextoDoResumo,
  resumirODia,
  rodarRadar,
  sinaisParaAvisar,
  type Casos,
  type DadosDoRadar,
  type Mudanca,
  type Denominador,
  type RegistroDoRadar,
} from './radar-erros.js';

export const RADAR_TICK_MS = Number(process.env.RADAR_ERROS_TICK_MS) || 30 * 60_000;
const TETO_DA_CONSULTA_MS = 25_000;

const EX_CONV = EXEMPLO_DE_CONVERSA;
const utc = (agora: Date) => agora.toISOString();

/** Tira acento no SQL (o `lower` do Postgres depende do locale do banco; o `~*` já ignora caixa). Mesmos 23 pares maiúsculo/minúsculo. */
const SEM_ACENTO = `translate(m.content, 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC')`;

export interface Leitura {
  casos: Casos[];
  dens: Denominador[];
  /** categorias cuja leitura deu certo */
  cobertas: Set<string>;
  /** partes que falharam nesta rodada */
  falhas: string[];
  /** quando a configuração das automações de cada unidade mudou pela última vez */
  mudancas: Mudanca[];
}

type LinhaCaso = { slug: string; nome: string; cat: string; hora: Date; n: number; exemplo: string | null; ultimo: Date | null };
type LinhaDen = { slug: string; nome: string; hora: Date; n: number };

const comoCaso = (l: LinhaCaso): Casos => ({
  unidade: l.slug,
  nome: nomeCurto(l.nome),
  cat: l.cat,
  hora: l.hora.getTime(),
  n: l.n,
  exemplo: l.exemplo,
  ultimoEm: l.ultimo ? l.ultimo.getTime() : l.hora.getTime(),
});

export const nomeCurto = (nome: string) => nome.replace(/^Doutor H[ée]rnia\s+/i, '').trim() || nome;

/** Roda uma consulta de leitura com teto de tempo no banco (uma consulta presa não pode segurar a conexão do resto do backend). */
async function lerComTeto<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET LOCAL statement_timeout = 25000`;
      return fn(tx);
    },
    // duas consultas por transação, cada uma com o seu teto de 25 s no banco
    { timeout: 2 * TETO_DA_CONSULTA_MS + 20_000, maxWait: 10_000 },
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Leituras — cada uma separada: se uma falhar, só as categorias dela ficam de fora da rodada
// ---------------------------------------------------------------------------------------------------------------

/** Títulos dos passos → categoria (a PRIMEIRA que pegar, na ordem de CATEGORIAS). */
export async function lerPassos(agora: Date, horas: number): Promise<Casos[]> {
  const ids = CATEGORIAS_DE_PASSO.map((c) => c.id);
  const pats = CATEGORIAS_DE_PASSO.map((c) => c.padraoDoPasso as string);
  // um filtro só (a alternação de todos os padrões) antes de decidir QUAL: 99% dos passos não têm nada a ver e saem na 1ª passada
  const combinado = pats.map((p) => `(${p})`).join('|');
  // O plano parte dos PASSOS da janela (índice `execution_steps_created_at_idx`) e só então vai aos traces pela chave primária. Antes o
  // planner partia dos traces e fazia ~19 mil buscas aleatórias em `execution_steps` por pedaço: 2,7 s com as páginas quentes e 28,8 s
  // com elas frias (03/12/2026, estourava o teto de 25 s: 57014), ou varria a tabela inteira (673 MB) quando achava mais barato.
  // O `MATERIALIZED` impede que o planner desmanche o CTE e volte ao plano antigo.
  const rows = await lerComTeto((tx) =>
    tx.$queryRaw<LinhaCaso[]>`
      WITH t AS (SELECT (${utc(agora)}::timestamptz AT TIME ZONE 'UTC') AS agora),
      p AS MATERIALIZED (
        SELECT s.trace_id, s.title, s.created_at
          FROM execution_steps s CROSS JOIN t
         WHERE s.created_at >= t.agora - (${horas}::int * interval '1 hour') AND s.created_at <= t.agora
           AND s.title ~* ${combinado}
      )
      SELECT u.slug, u.name AS nome, c.id AS cat, date_trunc('hour', s.created_at) AS hora,
             count(DISTINCT e.id)::int AS n, (array_agg(e.id ORDER BY s.created_at DESC))[1] AS exemplo, max(s.created_at) AS ultimo
        FROM p s
        JOIN execution_traces e ON e.id = s.trace_id
        JOIN units u ON u.id = e.unit_id
        CROSS JOIN t
        CROSS JOIN LATERAL (
          SELECT q.id FROM unnest(${ids}::text[], ${pats}::text[]) WITH ORDINALITY AS q(id, pat, ord)
           WHERE s.title ~* q.pat ORDER BY q.ord LIMIT 1
        ) c
       WHERE (e.channel = 'kommo_chat' OR (e.channel = 'manual' AND s.title ~ '^ALERTA'))
         AND e.created_at >= t.agora - (${horas}::int * interval '1 hour') - interval '1 day'
       GROUP BY 1, 2, 3, 4`,
  );
  return rows.map(comoCaso);
}

/** Turnos: respondidos, recebidos e os marcadores `__…__` de "ficou calada" (muda_*). */
export async function lerTurnos(agora: Date, horas: number): Promise<{ casos: Casos[]; dens: Denominador[] }> {
  const marcadores: string[] = [];
  const cats: string[] = [];
  for (const [cat, ms] of Object.entries(MARCADORES_DE_DECISAO)) for (const m of ms) (marcadores.push(m), cats.push(cat));
  const [dens, casos] = await lerComTeto(async (tx) => {
    const d = await tx.$queryRaw<Array<{ slug: string; nome: string; hora: Date; resp: number; rec: number; lemb: number }>>`
      WITH t AS (SELECT (${utc(agora)}::timestamptz AT TIME ZONE 'UTC') AS agora)
      SELECT u.slug, u.name AS nome, date_trunc('hour', e.created_at) AS hora,
             (count(*) FILTER (WHERE left(e.ia_decision #>> '{}', 2) <> '__'))::int AS resp,
             (count(*) FILTER (WHERE NOT starts_with(e.ia_decision #>> '{}', '__coalesced_into__')))::int AS rec,
             (count(*) FILTER (WHERE starts_with(e.ia_decision #>> '{}', '__lembrete_') OR starts_with(e.ia_decision #>> '{}', '__confirmacao_d1_')))::int AS lemb
        FROM execution_traces e
        JOIN units u ON u.id = e.unit_id
        CROSS JOIN t
       WHERE e.channel = 'kommo_chat' AND e.ia_decision IS NOT NULL
         AND e.created_at >= t.agora - (${horas}::int * interval '1 hour') AND e.created_at <= t.agora
       GROUP BY 1, 2, 3`;
    const c = await tx.$queryRaw<LinhaCaso[]>`
      WITH t AS (SELECT (${utc(agora)}::timestamptz AT TIME ZONE 'UTC') AS agora)
      SELECT u.slug, u.name AS nome, m.cat, date_trunc('hour', e.created_at) AS hora,
             count(*)::int AS n, (array_agg(e.id ORDER BY e.created_at DESC))[1] AS exemplo, max(e.created_at) AS ultimo
        FROM execution_traces e
        JOIN units u ON u.id = e.unit_id
        JOIN unnest(${marcadores}::text[], ${cats}::text[]) AS m(marcador, cat) ON m.marcador = (e.ia_decision #>> '{}')
        CROSS JOIN t
       WHERE e.channel = 'kommo_chat'
         AND e.created_at >= t.agora - (${horas}::int * interval '1 hour') AND e.created_at <= t.agora
       GROUP BY 1, 2, 3, 4`;
    return [d, c] as const;
  });
  const saida: Denominador[] = [];
  for (const r of dens) {
    saida.push({ unidade: r.slug, nome: nomeCurto(r.nome), base: 'respondidos', hora: r.hora.getTime(), n: r.resp });
    saida.push({ unidade: r.slug, base: 'recebidos', hora: r.hora.getTime(), n: r.rec });
    saida.push({ unidade: r.slug, base: 'lembretes', hora: r.hora.getTime(), n: r.lemb });
  }
  return { casos: casos.map(comoCaso), dens: saida };
}

/** O que o paciente escreve (mensagens `role='user'`): conversas distintas por hora, por sinal. */
export async function lerPaciente(agora: Date, horas: number): Promise<{ casos: Casos[]; dens: Denominador[] }> {
  const P = PADROES_DO_PACIENTE;
  const rows = await lerComTeto((tx) =>
    tx.$queryRaw<
      Array<{ slug: string; nome: string; hora: Date; conversas: number } & Record<string, unknown>>
    >`
      WITH t AS (SELECT (${utc(agora)}::timestamptz AT TIME ZONE 'UTC') AS agora),
      m AS (
        SELECT c.unit_id, date_trunc('hour', m.created_at) AS hora, m.conversation_id, coalesce(m.trace_id, ${EX_CONV} || m.conversation_id) AS ex, m.created_at, m.content,
               ${prismaSql(SEM_ACENTO)} AS n
          FROM messages m
          JOIN conversations c ON c.id = m.conversation_id
          CROSS JOIN t
         WHERE m.role = 'user' AND c.channel = 'kommo_chat'
           AND m.created_at >= t.agora - (${horas}::int * interval '1 hour') AND m.created_at <= t.agora
      )
      SELECT u.slug, u.name AS nome, m.hora,
             count(DISTINCT m.conversation_id)::int AS conversas,
             (count(DISTINCT m.conversation_id) FILTER (WHERE m.n ~* ${P.pediu_humano}))::int AS pediu_humano,
             (array_agg(m.ex ORDER BY m.created_at DESC) FILTER (WHERE m.n ~* ${P.pediu_humano}))[1] AS ex_pediu_humano,
             (count(DISTINCT m.conversation_id) FILTER (WHERE m.n ~* ${P.repetiu_info}))::int AS repetiu_info,
             (array_agg(m.ex ORDER BY m.created_at DESC) FILTER (WHERE m.n ~* ${P.repetiu_info}))[1] AS ex_repetiu_info,
             (count(DISTINCT m.conversation_id) FILTER (WHERE m.n ~* ${P.nao_entendeu}))::int AS nao_entendeu,
             (array_agg(m.ex ORDER BY m.created_at DESC) FILTER (WHERE m.n ~* ${P.nao_entendeu}))[1] AS ex_nao_entendeu,
             (count(DISTINCT m.conversation_id) FILTER (WHERE m.n ~* ${P.e_robo}))::int AS e_robo,
             (array_agg(m.ex ORDER BY m.created_at DESC) FILTER (WHERE m.n ~* ${P.e_robo}))[1] AS ex_e_robo,
             (count(DISTINCT m.conversation_id) FILTER (WHERE m.n ~* ${P.irritacao} OR (m.content ~ ${PADRAO_CAIXA_ALTA} AND position('!' in m.content) > 0)))::int AS irritacao,
             (array_agg(m.ex ORDER BY m.created_at DESC) FILTER (WHERE m.n ~* ${P.irritacao} OR (m.content ~ ${PADRAO_CAIXA_ALTA} AND position('!' in m.content) > 0)))[1] AS ex_irritacao
        FROM m JOIN units u ON u.id = m.unit_id
       GROUP BY 1, 2, 3`,
  );
  const casos: Casos[] = [];
  const dens: Denominador[] = [];
  for (const r of rows) {
    const hora = r.hora.getTime();
    dens.push({ unidade: r.slug, base: 'conversas', hora, n: r.conversas });
    for (const cat of Object.keys(P)) {
      const n = Number(r[cat] ?? 0);
      if (n > 0) casos.push({ unidade: r.slug, nome: nomeCurto(r.nome), cat, hora, n, exemplo: (r[`ex_${cat}`] as string | null) ?? null, ultimoEm: hora });
    }
  }
  return { casos, dens };
}

/** Respostas da Sofia em inglês (erro do modelo: o paciente escreve em português). */
export async function lerIdioma(agora: Date, horas: number): Promise<Casos[]> {
  const rows = await lerComTeto((tx) =>
    tx.$queryRaw<LinhaCaso[]>`
      WITH t AS (SELECT (${utc(agora)}::timestamptz AT TIME ZONE 'UTC') AS agora)
      SELECT u.slug, u.name AS nome, 'idioma_errado' AS cat, date_trunc('hour', m.created_at) AS hora,
             count(DISTINCT m.conversation_id)::int AS n, (array_agg(coalesce(m.trace_id, ${EX_CONV} || m.conversation_id) ORDER BY m.created_at DESC))[1] AS exemplo, max(m.created_at) AS ultimo
        FROM messages m
        JOIN conversations c ON c.id = m.conversation_id
        JOIN units u ON u.id = c.unit_id
        CROSS JOIN t
       WHERE m.role = 'assistant' AND c.channel = 'kommo_chat' AND m.content ~* ${PADRAO_INGLES}
         AND m.created_at >= t.agora - (${horas}::int * interval '1 hour') AND m.created_at <= t.agora
       GROUP BY 1, 2, 3, 4`,
  );
  return rows.map(comoCaso);
}

/**
 * Conversas em que a última fala foi uma pergunta da Sofia e o paciente não respondeu em 48 h (só entram as que já têm 48 h).
 * A janela de `horas` termina 48 h antes de `agora` (pedaços seguidos de `horas` fecham sem buraco).
 */
export async function lerSumiu(agora: Date, horas: number): Promise<{ casos: Casos[]; dens: Denominador[] }> {
  const rows = await lerComTeto((tx) =>
    tx.$queryRaw<Array<{ slug: string; nome: string; hora: Date; n: number; total: number; exemplo: string | null }>>`
      WITH t AS (SELECT (${utc(agora)}::timestamptz AT TIME ZONE 'UTC') AS agora),
      conv AS (
        SELECT c.id, c.unit_id FROM conversations c CROSS JOIN t
         WHERE c.channel = 'kommo_chat' AND c.last_message_at >= t.agora - ((${horas}::int + 48) * interval '1 hour')
           AND c.last_message_at <= t.agora - interval '48 hours'
      ),
      ult AS (
        SELECT DISTINCT ON (m.conversation_id) m.conversation_id, m.role, m.created_at, (position('?' in m.content) > 0) AS pergunta, conv.unit_id
          FROM messages m JOIN conv ON conv.id = m.conversation_id
         ORDER BY m.conversation_id, m.created_at DESC
      )
      SELECT u.slug, u.name AS nome, date_trunc('hour', ult.created_at) AS hora,
             (count(*) FILTER (WHERE ult.role = 'assistant' AND ult.pergunta))::int AS n,
             (count(*) FILTER (WHERE ult.role = 'assistant'))::int AS total,
             (array_agg(${EX_CONV} || ult.conversation_id ORDER BY ult.created_at DESC) FILTER (WHERE ult.role = 'assistant' AND ult.pergunta))[1] AS exemplo
        FROM ult JOIN units u ON u.id = ult.unit_id CROSS JOIN t
       WHERE ult.created_at >= t.agora - ((${horas}::int + 48) * interval '1 hour') AND ult.created_at <= t.agora - interval '48 hours'
       GROUP BY 1, 2, 3`,
  );
  const casos: Casos[] = [];
  const dens: Denominador[] = [];
  for (const r of rows) {
    const hora = r.hora.getTime();
    dens.push({ unidade: r.slug, base: 'encerradas', hora, n: r.total });
    if (r.n > 0) casos.push({ unidade: r.slug, nome: nomeCurto(r.nome), cat: 'sumiu_apos_ia', hora, n: r.n, exemplo: r.exemplo, ultimoEm: hora });
  }
  return { casos, dens };
}

/** Conversas com nota ≤ 4 do juiz. */
export async function lerJuiz(agora: Date, horas: number): Promise<{ casos: Casos[]; dens: Denominador[] }> {
  const rows = await lerComTeto((tx) =>
    tx.$queryRaw<Array<{ slug: string; nome: string; hora: Date; n: number; total: number; exemplo: string | null }>>`
      WITH t AS (SELECT (${utc(agora)}::timestamptz AT TIME ZONE 'UTC') AS agora)
      SELECT u.slug, u.name AS nome, date_trunc('hour', v.created_at) AS hora,
             (count(*) FILTER (WHERE v.overall_score <= 4))::int AS n, count(*)::int AS total,
             (array_agg(${EX_CONV} || v.conversation_id ORDER BY v.created_at DESC) FILTER (WHERE v.overall_score <= 4))[1] AS exemplo
        FROM conversation_evaluations v
        JOIN units u ON u.id = v.unit_id
        CROSS JOIN t
       WHERE v.created_at >= t.agora - (${horas}::int * interval '1 hour') AND v.created_at <= t.agora
       GROUP BY 1, 2, 3`,
  );
  const casos: Casos[] = [];
  const dens: Denominador[] = [];
  for (const r of rows) {
    const hora = r.hora.getTime();
    dens.push({ unidade: r.slug, base: 'avaliadas', hora, n: r.total });
    if (r.n > 0) casos.push({ unidade: r.slug, nome: nomeCurto(r.nome), cat: 'juiz_nota_baixa', hora, n: r.n, exemplo: r.exemplo, ultimoEm: hora });
  }
  return { casos, dens };
}

/**
 * Repasse sem dono: conversas em que o SLA da unidade (`sla-alert-worker`) venceu sem a equipe responder (`sla_alert_at`), contra as passagens
 * carimbadas no cartão ("Handoff carimbado…"). Só unidades com `sla_alert_minutes` ligado têm alerta — nas outras a taxa é 0 e não há sinal.
 */
export async function lerRepasse(agora: Date, horas: number): Promise<{ casos: Casos[]; dens: Denominador[] }> {
  const [alertas, passagens] = await lerComTeto(async (tx) => {
    const a = await tx.$queryRaw<LinhaCaso[]>`
      WITH t AS (SELECT (${utc(agora)}::timestamptz AT TIME ZONE 'UTC') AS agora)
      SELECT u.slug, u.name AS nome, 'repasse_sem_dono' AS cat, date_trunc('hour', c.sla_alert_at) AS hora,
             count(*)::int AS n, (array_agg(${EX_CONV} || c.id ORDER BY c.sla_alert_at DESC))[1] AS exemplo, max(c.sla_alert_at) AS ultimo
        FROM conversations c JOIN units u ON u.id = c.unit_id CROSS JOIN t
       WHERE c.channel = 'kommo_chat' AND c.sla_alert_at >= t.agora - (${horas}::int * interval '1 hour') AND c.sla_alert_at <= t.agora
       GROUP BY 1, 2, 3, 4`;
    const p = await tx.$queryRaw<LinhaDen[]>`
      WITH t AS (SELECT (${utc(agora)}::timestamptz AT TIME ZONE 'UTC') AS agora),
      p AS MATERIALIZED (
        SELECT s.trace_id, s.created_at
          FROM execution_steps s CROSS JOIN t
         WHERE s.created_at >= t.agora - (${horas}::int * interval '1 hour') AND s.created_at <= t.agora
           AND s.title ~* '^Handoff carimbado'
      )
      SELECT u.slug, u.name AS nome, date_trunc('hour', s.created_at) AS hora, count(DISTINCT e.id)::int AS n
        FROM p s JOIN execution_traces e ON e.id = s.trace_id JOIN units u ON u.id = e.unit_id CROSS JOIN t
       WHERE e.channel = 'kommo_chat'
         AND e.created_at >= t.agora - (${horas}::int * interval '1 hour') - interval '1 day'
       GROUP BY 1, 2, 3`;
    return [a, p] as const;
  });
  return { casos: alertas.map(comoCaso), dens: passagens.map((r) => ({ unidade: r.slug, base: 'handoffs' as const, hora: r.hora.getTime(), n: r.n })) };
}

// ---------------------------------------------------------------------------------------------------------------
// Cache por parte: carga cheia em pedaços (no máximo 6 dias por consulta) e, depois, só as últimas horas
// ---------------------------------------------------------------------------------------------------------------
/** Pedaço da carga cheia (horas). Medido em produção (02/12/2026): 7 dias de passos = 4–7 s, de mensagens do paciente = 9 s; o teto é 25 s. */
export const PEDACO_H = 6 * 24;
/** O que a rodada incremental relê (horas): cobre o atraso entre uma rodada e outra, com folga. */
export const INCREMENTO_H = 6;
/** A carga cheia refaz-se a cada tanto (pega o que mudou depois de lido: nota do juiz tardia, passo que chegou atrasado). */
export const REFAZ_CHEIA_MS = 24 * 3_600_000;

type Leitor = (agora: Date, horas: number) => Promise<{ casos: Casos[]; dens?: Denominador[] }>;
export interface Parte {
  nome: string;
  categorias: string[];
  ler: Leitor;
  /** o que a parte lê só existe depois de tantas horas (o "sumiu em 48 h"): quem lê já recua a janela; aqui só ajusta o corte do cache */
  atrasoH?: number;
}

export const PARTES: readonly Parte[] = [
  { nome: 'passos', categorias: CATEGORIAS_DE_PASSO.map((c) => c.id), ler: async (a, h) => ({ casos: await lerPassos(a, h) }) },
  { nome: 'turnos', categorias: ['muda_etapa', 'muda_pausa', 'muda_fora_de_hora', 'lembrete_repetido', 'lembrete_sem_agendamento'], ler: lerTurnos },
  { nome: 'repasse', categorias: ['repasse_sem_dono'], ler: lerRepasse },
  { nome: 'paciente', categorias: Object.keys(PADROES_DO_PACIENTE), ler: lerPaciente },
  { nome: 'idioma', categorias: ['idioma_errado'], ler: async (a, h) => ({ casos: await lerIdioma(a, h) }) },
  { nome: 'sumiu', categorias: ['sumiu_apos_ia'], ler: lerSumiu, atrasoH: 48 },
  { nome: 'juiz', categorias: ['juiz_nota_baixa'], ler: lerJuiz },
];

interface EstadoDaParte {
  casos: Casos[];
  dens: Denominador[];
  cheiaEm: number;
  lidoAte: number;
}
const cache = new Map<string, EstadoDaParte>();

/** Só para teste. */
export function esquecerOCache(): void {
  cache.clear();
}

const noInicioDaHora = (ms: number) => Math.floor(ms / 3_600_000) * 3_600_000;

/**
 * Lê uma parte. Carga CHEIA (36 dias, em pedaços de 6) na primeira vez, a cada 24 h e quando a última leitura ficou velha demais para o
 * incremento cobrir; senão relê só as últimas `INCREMENTO_H` horas e troca as horas correspondentes do cache. Se qualquer consulta falhar, a
 * parte inteira falha (o cache dela não é tocado e a rodada seguinte tenta de novo): janela com buraco daria taxa errada.
 */
export async function lerParte(parte: Parte, agora: Date): Promise<{ casos: Casos[]; dens: Denominador[] }> {
  const t = agora.getTime();
  const antes = cache.get(parte.nome);
  const atraso = parte.atrasoH ?? 0;
  const cheia = !antes || t - antes.cheiaEm >= REFAZ_CHEIA_MS || t - antes.lidoAte > (INCREMENTO_H - 1) * 3_600_000;
  if (cheia) {
    const horasTotais = LIMIARES_RADAR.historicoDias * 24;
    const casos: Casos[] = [];
    const dens: Denominador[] = [];
    // o 1º pedaço termina no fim da hora corrente (a hora parcial entra, como no cálculo das janelas)
    const fimDaHora = noInicioDaHora(t) + 3_600_000 - 1;
    for (let desde = 0; desde < horasTotais; desde += PEDACO_H) {
      const r = await parte.ler(new Date(fimDaHora - desde * 3_600_000), Math.min(PEDACO_H, horasTotais - desde));
      for (const c of r.casos) casos.push(c);
      if (r.dens) for (const d of r.dens) dens.push(d);
    }
    cache.set(parte.nome, { casos, dens, cheiaEm: t, lidoAte: t });
    return { casos, dens };
  }
  const corte = noInicioDaHora(t) - (INCREMENTO_H + atraso) * 3_600_000;
  const r = await parte.ler(new Date(noInicioDaHora(t) + 3_600_000 - 1), INCREMENTO_H + 1);
  const limite = noInicioDaHora(t) - LIMIARES_RADAR.historicoDias * 24 * 3_600_000;
  const casos = [...antes.casos.filter((c) => c.hora < corte && c.hora >= limite), ...r.casos.filter((c) => c.hora >= corte)];
  const dens = [...antes.dens.filter((d) => d.hora < corte && d.hora >= limite), ...(r.dens ?? []).filter((d) => d.hora >= corte)];
  cache.set(parte.nome, { casos, dens, cheiaEm: antes.cheiaEm, lidoAte: t });
  return { casos, dens };
}

/** Última mudança de cada grupo de automações por unidade (`unit_automacoes.atualizado_em`): reinicia a base das categorias que dependem delas. */
export async function lerMudancas(): Promise<Mudanca[]> {
  const ids: string[] = [];
  const grupos: string[] = [];
  for (const [g, lista] of Object.entries(AUTOMACOES_DO_GRUPO)) for (const a of lista) (ids.push(a), grupos.push(g));
  const rows = await lerComTeto((tx) =>
    tx.$queryRaw<Array<{ slug: string; grupo: string; em: Date }>>`
      SELECT u.slug, g.grupo, max(a.atualizado_em) AS em
        FROM unit_automacoes a
        JOIN units u ON u.id = a.unit_id
        JOIN unnest(${ids}::text[], ${grupos}::text[]) AS g(automacao, grupo) ON g.automacao = a.automacao
       GROUP BY 1, 2`,
  );
  return rows.map((r) => ({ unidade: r.slug, grupo: r.grupo as Mudanca['grupo'], em: r.em.getTime() }));
}

/** Lê tudo. Cada parte que falha só tira as categorias dela de `cobertas`. */
export async function lerRadar(agora: Date, ignorar: ReadonlySet<string> = new Set()): Promise<Leitura> {
  const casos: Casos[] = [];
  const dens: Denominador[] = [];
  const cobertas = new Set<string>();
  const falhas: string[] = [];
  for (const parte of PARTES) {
    try {
      const r = await lerParte(parte, agora);
      // laço, não `push(...tudo)`: o cache de 36 dias passa de 100 mil linhas e o espalhamento estoura os argumentos do V8
      for (const c of r.casos) casos.push(c);
      for (const d of r.dens) dens.push(d);
      for (const c of parte.categorias) cobertas.add(c);
    } catch (err) {
      falhas.push(parte.nome);
      logger.warn({ parte: parte.nome, err: String((err as { message?: string })?.message ?? err).slice(0, 200) }, 'radar-erros: leitura falhou — as categorias dela ficam de fora desta rodada');
    }
  }
  let mudancas: Mudanca[] = [];
  try {
    mudancas = await lerMudancas();
  } catch (err) {
    falhas.push('config');
    for (const c of CATEGORIAS) if (c.configuracao) cobertas.delete(c.id);
    logger.warn({ err: String((err as { message?: string })?.message ?? err).slice(0, 200) }, 'radar-erros: leitura da configuração falhou — lembrete e repasse ficam de fora desta rodada');
  }
  // o denominador "respondidos"/"recebidos"/"lembretes" vem da parte `turnos`: sem ela as categorias que dependem dele não têm taxa
  if (falhas.includes('turnos')) for (const c of CATEGORIAS) if (c.base === 'respondidos' || c.base === 'recebidos' || c.base === 'lembretes') cobertas.delete(c.id);
  const fora = (u: string) => ignorar.has(u);
  return { casos: casos.filter((c) => !fora(c.unidade)), dens: dens.filter((d) => !fora(d.unidade)), cobertas, falhas, mudancas: mudancas.filter((m) => !fora(m.unidade)) };
}

/** As partes sem as quais o resumo das 8 h mentiria (dia limpo quando o radar estava cego). */
export const PARTES_DO_RESUMO: readonly string[] = ['passos', 'turnos'];
export const leituraCompleta = (l: Pick<Leitura, 'falhas'>) => !PARTES_DO_RESUMO.some((p) => l.falhas.includes(p));

// ---------------------------------------------------------------------------------------------------------------
// Rodada, resumo e worker
// ---------------------------------------------------------------------------------------------------------------
/** Um trecho de SQL FIXO (constante deste arquivo, nunca entrada de usuário). */
function prismaSql(trecho: string) {
  return Prisma.raw(trecho);
}

/** Canal de saída: Telegram do João; o grupo só com `RADAR_ERROS_GRUPO=1` e a configuração do vigia dos canais. */
export function criarEnviador(grupo: boolean, deps: Parameters<typeof enviarAvisoDeCanal>[2] = {}): (texto: string) => Promise<boolean> {
  return async (texto) => {
    const via = await enviarAvisoDeCanal(texto, { daInstanciaDoAviso: false }, { cfg: grupo ? configEvolution() : null, ...deps });
    return via !== null;
  };
}

export type DesfechoDoResumo = 'enviado' | 'nao-e-hora' | 'ja-enviado' | 'falhou' | 'desligado' | 'leitura-incompleta';

/**
 * O resumo das 8 h, uma vez por dia. A marca `radar-resumo:AAAA-MM-DD` é gravada ANTES do envio (se o envio falhar, a marca é desfeita e a
 * próxima rodada tenta de novo; se a gravação da marca falhar, nada sai): assim um erro de banco depois do envio nunca vira reenvio.
 * Com a leitura incompleta não sai um "dia limpo" falso: espera a próxima rodada e, a partir das 11 h, avisa que não conseguiu ler.
 */
export async function enviarOResumo(
  ix: ReturnType<typeof indexar>,
  leitura: Pick<Leitura, 'falhas'> & Partial<Pick<Leitura, 'cobertas'>>,
  agora: Date,
  store: ReturnType<typeof criarStoreDoBanco>,
  enviar: (t: string) => Promise<boolean>,
): Promise<DesfechoDoResumo> {
  const chave = `radar-resumo:${diaBrasilia(agora.getTime())}`;
  const ja = (await store.listar()).find((e) => e.chave === chave);
  const decisao = decidirResumo(agora, Boolean(ja?.ultimoAvisoEm));
  if (decisao !== 'enviar') return decisao;
  const completa = leituraCompleta(leitura);
  if (!completa && horaDeBrasilia(agora) < LIMIARES_RADAR.resumoAteHora - 1) return 'leitura-incompleta';
  const texto = completa
    ? montarTextoDoResumo(resumirODia(ix, agora.getTime(), inicioDoDiaBrasilia(agora.getTime()) - 24 * 3_600_000, { cobertas: leitura.cobertas, falhas: leitura.falhas }))
    : '📡 Radar da Sofia: hoje não consegui ler o banco (a leitura falhou nas últimas horas), então não há resumo de ontem. Os avisos de pico continuam valendo quando a leitura volta.';
  await store.abrir(chave, agora, agora);
  await store.avisou(chave, agora, false);
  const ok = await enviar(texto).catch(() => false);
  if (!ok) {
    // desfaz a marca: a próxima rodada tenta de novo (se nem isso der, o log diz: o dia fica como enviado)
    await store.abrir(chave, agora, agora).catch((err) => logger.warn({ err: String(err).slice(0, 200) }, 'radar-erros: não consegui desfazer a marca do resumo — hoje fica como enviado'));
    return 'falhou';
  }
  await store.fechar(chave, agora).catch(() => undefined);
  return 'enviado';
}

/**
 * Limpeza das linhas que o próprio radar cria em `vigia_alertas`: a vaga de cada mensagem (`radar-msg:`, só vale 24 h) e a marca do resumo do dia
 * (`radar-resumo:`, só vale no dia). Guarda 7 dias de rastro e apaga o resto; as chaves de pico (`radar:`) e as dos outros vigias não são tocadas.
 */
export async function limparLinhasVelhas(agora: Date): Promise<void> {
  const corte = new Date(agora.getTime() - 7 * 24 * 3_600_000);
  try {
    await prisma.vigiaAlerta.deleteMany({ where: { OR: [{ chave: { startsWith: 'radar-msg:' } }, { chave: { startsWith: 'radar-resumo:' } }], abertoEm: { lt: corte } } });
  } catch (err) {
    logger.warn({ err: String(err).slice(0, 200) }, 'radar-erros: não consegui limpar as linhas velhas');
  }
}

let rodando = false;
/** `stopRadarErrosWorker` marca: uma rodada que já estava lendo (a carga cheia leva ~2 min) não avisa depois de perder a liderança */
let parado = false;
/** desde quando a leitura está falhando (ms); aviso de "radar cego" depois de 3 h de relógio, qualquer que seja o intervalo das rodadas */
let cegoDesde: number | null = null;
export const CEGUEIRA_AVISA_APOS_MS = 3 * 3_600_000;
let avisouCegueira = false;

export async function varrerORadar(agora: Date = new Date()): Promise<{ avisos: RegistroDoRadar[]; resumo: DesfechoDoResumo }> {
  const cfg = configDoRadar();
  const vazio = { avisos: [] as RegistroDoRadar[], resumo: 'desligado' as DesfechoDoResumo };
  if (!cfg.ligado || rodando) return vazio;
  rodando = true;
  try {
    const leitura = await lerRadar(agora, cfg.ignorar);
    if (parado) return vazio;
    const dados: DadosDoRadar = { casos: leitura.casos, dens: leitura.dens, mudancas: leitura.mudancas };
    const ix = indexar(dados);
    const store = criarStoreDoBanco();
    const enviar = criarEnviador(cfg.grupo);

    // O radar cego não pode ser silencioso: leitura falhando por 3 h seguidas vira UM aviso (e um "voltou" quando a leitura volta).
    if (leitura.falhas.length) cegoDesde ??= agora.getTime();
    else {
      if (avisouCegueira) await enviar('📡 Radar da Sofia: a leitura do banco voltou ao normal.').catch(() => false);
      cegoDesde = null;
      avisouCegueira = false;
    }
    if (cegoDesde !== null && agora.getTime() - cegoDesde >= CEGUEIRA_AVISA_APOS_MS && !avisouCegueira) {
      avisouCegueira = await enviar(`📡 Radar da Sofia: a leitura do banco está falhando há ${Math.round((agora.getTime() - cegoDesde) / 3_600_000)} h (partes: ${leitura.falhas.join(', ')}). Sem ela não há aviso de pico dessas categorias.`).catch(() => false);
    }

    await limparLinhasVelhas(agora);
    let avisos: RegistroDoRadar[] = [];
    if (!cfg.semAvisos) {
      const sinais = avaliarRadar(ix, agora.getTime()).filter((s) => leitura.cobertas.has(s.cat));
      avisos = await rodarRadar({ sinais, cobertas: leitura.cobertas, store, enviar, agora });
      for (const a of avisos) (a.erro ? logger.warn : logger.info).call(logger, { chave: a.chave, acao: a.acao, entregue: a.entregue, adiado: a.adiado, erro: a.erro }, 'radar-erros: aviso');
    }
    let resumo: DesfechoDoResumo = 'desligado';
    if (!cfg.semResumo) {
      resumo = await enviarOResumo(ix, leitura, agora, store, enviar);
      if (resumo !== 'nao-e-hora' && resumo !== 'ja-enviado') logger.info({ resumo }, 'radar-erros: resumo das 8 h');
    }
    return { avisos, resumo };
  } catch (err) {
    logger.warn({ err: String(err).slice(0, 300) }, 'radar-erros: varredura falhou');
    return vazio;
  } finally {
    rodando = false;
  }
}

let timer: NodeJS.Timeout | null = null;
let primeira: NodeJS.Timeout | null = null;

export function startRadarErrosWorker(): void {
  const cfg = configDoRadar();
  if (!cfg.ligado) {
    logger.info('radar-erros: DESLIGADO por RADAR_ERROS_DESLIGADO=1');
    return;
  }
  if (timer) return;
  parado = false;
  // Primeira passada em 90 s (depois dos vigias da rede e dos canais): o deploy acabou de subir. Ela faz a carga cheia (~2 min de leituras).
  primeira = setTimeout(() => void varrerORadar(), 90_000);
  primeira.unref?.();
  timer = setInterval(() => void varrerORadar(), RADAR_TICK_MS);
  timer.unref?.();
  logger.info(
    { tickMs: RADAR_TICK_MS, avisos: !cfg.semAvisos, resumo: !cfg.semResumo, grupo: cfg.grupo },
    'radar-erros: ligado (aviso e resumo das 8 h no Telegram do João; grupo só com RADAR_ERROS_GRUPO=1)',
  );
}

export function stopRadarErrosWorker(): void {
  parado = true;
  if (primeira) clearTimeout(primeira);
  if (timer) clearInterval(timer);
  primeira = null;
  timer = null;
}

// reexportado para a simulação (backtest) e os testes
export { enviarAvisoDoVigia, sinaisParaAvisar };
