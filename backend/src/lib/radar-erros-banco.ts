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
  CATEGORIAS,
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
  indexar,
  inicioDoDiaBrasilia,
  montarTextoDoResumo,
  resumirODia,
  rodarRadar,
  sinaisParaAvisar,
  type Casos,
  type DadosDoRadar,
  type Denominador,
  type RegistroDoRadar,
} from './radar-erros.js';

export const RADAR_TICK_MS = Number(process.env.RADAR_ERROS_TICK_MS) || 30 * 60_000;
const TETO_DA_CONSULTA_MS = 25_000;

const utc = (agora: Date) => agora.toISOString();

/** Tira acento no SQL (o `lower` do Postgres depende do locale do banco; o `~*` já ignora caixa). Mesmos 23 pares maiúsculo/minúsculo. */
const SEM_ACENTO = `translate(m.content, 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC')`;

export interface Leitura {
  casos: Casos[];
  dens: Denominador[];
  /** categorias cuja leitura deu certo */
  cobertas: Set<string>;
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
    { timeout: TETO_DA_CONSULTA_MS + 15_000, maxWait: 10_000 },
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Leituras — cada uma separada: se uma falhar, só as categorias dela ficam de fora da rodada
// ---------------------------------------------------------------------------------------------------------------

/** Títulos dos passos → categoria (a PRIMEIRA que pegar, na ordem de CATEGORIAS). */
export async function lerPassos(agora: Date, dias: number = LIMIARES_RADAR.historicoDias): Promise<Casos[]> {
  const ids = CATEGORIAS_DE_PASSO.map((c) => c.id);
  const pats = CATEGORIAS_DE_PASSO.map((c) => c.padraoDoPasso as string);
  // um filtro só (a alternação de todos os padrões) antes de decidir QUAL: 99% dos passos não têm nada a ver e saem na 1ª passada
  const combinado = pats.map((p) => `(${p})`).join('|');
  const rows = await lerComTeto((tx) =>
    tx.$queryRaw<LinhaCaso[]>`
      WITH t AS (SELECT (${utc(agora)}::timestamptz AT TIME ZONE 'UTC') AS agora)
      SELECT u.slug, u.name AS nome, c.id AS cat, date_trunc('hour', s.created_at) AS hora,
             count(DISTINCT e.id)::int AS n, (array_agg(e.id ORDER BY s.created_at DESC))[1] AS exemplo, max(s.created_at) AS ultimo
        FROM execution_steps s
        JOIN execution_traces e ON e.id = s.trace_id
        JOIN units u ON u.id = e.unit_id
        CROSS JOIN t
        CROSS JOIN LATERAL (
          SELECT p.id FROM unnest(${ids}::text[], ${pats}::text[]) WITH ORDINALITY AS p(id, pat, ord)
           WHERE s.title ~* p.pat ORDER BY p.ord LIMIT 1
        ) c
       WHERE e.created_at >= t.agora - (${dias}::int * interval '1 day') - interval '1 day'
         AND s.created_at >= t.agora - (${dias}::int * interval '1 day') AND s.created_at <= t.agora
         AND s.title ~* ${combinado}
       GROUP BY 1, 2, 3, 4`,
  );
  return rows.map(comoCaso);
}

/** Turnos: respondidos, recebidos e os marcadores `__…__` de "ficou calada" (muda_*). */
export async function lerTurnos(agora: Date, dias: number = LIMIARES_RADAR.historicoDias): Promise<{ casos: Casos[]; dens: Denominador[] }> {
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
         AND e.created_at >= t.agora - (${dias}::int * interval '1 day') AND e.created_at <= t.agora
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
         AND e.created_at >= t.agora - (${dias}::int * interval '1 day') AND e.created_at <= t.agora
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
export async function lerPaciente(agora: Date, dias: number = LIMIARES_RADAR.historicoDias): Promise<{ casos: Casos[]; dens: Denominador[] }> {
  const P = PADROES_DO_PACIENTE;
  const rows = await lerComTeto((tx) =>
    tx.$queryRaw<
      Array<{ slug: string; nome: string; hora: Date; conversas: number } & Record<string, unknown>>
    >`
      WITH t AS (SELECT (${utc(agora)}::timestamptz AT TIME ZONE 'UTC') AS agora),
      m AS (
        SELECT c.unit_id, date_trunc('hour', m.created_at) AS hora, m.conversation_id, coalesce(m.trace_id, m.conversation_id) AS ex, m.created_at, m.content,
               ${prismaSql(SEM_ACENTO)} AS n
          FROM messages m
          JOIN conversations c ON c.id = m.conversation_id
          CROSS JOIN t
         WHERE m.role = 'user'
           AND m.created_at >= t.agora - (${dias}::int * interval '1 day') AND m.created_at <= t.agora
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
export async function lerIdioma(agora: Date, dias: number = LIMIARES_RADAR.historicoDias): Promise<Casos[]> {
  const rows = await lerComTeto((tx) =>
    tx.$queryRaw<LinhaCaso[]>`
      WITH t AS (SELECT (${utc(agora)}::timestamptz AT TIME ZONE 'UTC') AS agora)
      SELECT u.slug, u.name AS nome, 'idioma_errado' AS cat, date_trunc('hour', m.created_at) AS hora,
             count(DISTINCT m.conversation_id)::int AS n, (array_agg(coalesce(m.trace_id, m.conversation_id) ORDER BY m.created_at DESC))[1] AS exemplo, max(m.created_at) AS ultimo
        FROM messages m
        JOIN conversations c ON c.id = m.conversation_id
        JOIN units u ON u.id = c.unit_id
        CROSS JOIN t
       WHERE m.role = 'assistant' AND m.content ~* ${PADRAO_INGLES}
         AND m.created_at >= t.agora - (${dias}::int * interval '1 day') AND m.created_at <= t.agora
       GROUP BY 1, 2, 3, 4`,
  );
  return rows.map(comoCaso);
}

/** Conversas em que a última fala foi uma pergunta da Sofia e o paciente não respondeu em 48 h (só entram as que já têm 48 h). */
export async function lerSumiu(agora: Date, dias: number = LIMIARES_RADAR.historicoDias): Promise<{ casos: Casos[]; dens: Denominador[] }> {
  const rows = await lerComTeto((tx) =>
    tx.$queryRaw<Array<{ slug: string; nome: string; hora: Date; n: number; total: number; exemplo: string | null }>>`
      WITH t AS (SELECT (${utc(agora)}::timestamptz AT TIME ZONE 'UTC') AS agora),
      conv AS (
        SELECT c.id, c.unit_id FROM conversations c CROSS JOIN t
         WHERE c.last_message_at >= t.agora - (${dias}::int * interval '1 day')
           AND c.last_message_at <= t.agora - interval '48 hours'
      ),
      ult AS (
        SELECT DISTINCT ON (m.conversation_id) m.conversation_id, m.role, m.created_at, (position('?' in m.content) > 0) AS pergunta, conv.unit_id
          FROM messages m JOIN conv ON conv.id = m.conversation_id
         ORDER BY m.conversation_id, m.created_at DESC
      )
      SELECT u.slug, u.name AS nome, date_trunc('hour', ult.created_at) AS hora,
             (count(*) FILTER (WHERE ult.role = 'assistant' AND ult.pergunta))::int AS n,
             count(*)::int AS total,
             (array_agg(ult.conversation_id ORDER BY ult.created_at DESC) FILTER (WHERE ult.role = 'assistant' AND ult.pergunta))[1] AS exemplo
        FROM ult JOIN units u ON u.id = ult.unit_id CROSS JOIN t
       WHERE ult.created_at >= t.agora - (${dias}::int * interval '1 day') AND ult.created_at <= t.agora - interval '48 hours'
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
export async function lerJuiz(agora: Date, dias: number = LIMIARES_RADAR.historicoDias): Promise<{ casos: Casos[]; dens: Denominador[] }> {
  const rows = await lerComTeto((tx) =>
    tx.$queryRaw<Array<{ slug: string; nome: string; hora: Date; n: number; total: number; exemplo: string | null }>>`
      WITH t AS (SELECT (${utc(agora)}::timestamptz AT TIME ZONE 'UTC') AS agora)
      SELECT u.slug, u.name AS nome, date_trunc('hour', v.created_at) AS hora,
             (count(*) FILTER (WHERE v.overall_score <= 4))::int AS n, count(*)::int AS total,
             (array_agg(v.conversation_id ORDER BY v.created_at DESC) FILTER (WHERE v.overall_score <= 4))[1] AS exemplo
        FROM conversation_evaluations v
        JOIN units u ON u.id = v.unit_id
        CROSS JOIN t
       WHERE v.created_at >= t.agora - (${dias}::int * interval '1 day') AND v.created_at <= t.agora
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
export async function lerRepasse(agora: Date, dias: number = LIMIARES_RADAR.historicoDias): Promise<{ casos: Casos[]; dens: Denominador[] }> {
  const [alertas, passagens] = await lerComTeto(async (tx) => {
    const a = await tx.$queryRaw<LinhaCaso[]>`
      WITH t AS (SELECT (${utc(agora)}::timestamptz AT TIME ZONE 'UTC') AS agora)
      SELECT u.slug, u.name AS nome, 'repasse_sem_dono' AS cat, date_trunc('hour', c.sla_alert_at) AS hora,
             count(*)::int AS n, (array_agg(c.id ORDER BY c.sla_alert_at DESC))[1] AS exemplo, max(c.sla_alert_at) AS ultimo
        FROM conversations c JOIN units u ON u.id = c.unit_id CROSS JOIN t
       WHERE c.sla_alert_at >= t.agora - (${dias}::int * interval '1 day') AND c.sla_alert_at <= t.agora
       GROUP BY 1, 2, 3, 4`;
    const p = await tx.$queryRaw<LinhaDen[]>`
      WITH t AS (SELECT (${utc(agora)}::timestamptz AT TIME ZONE 'UTC') AS agora)
      SELECT u.slug, u.name AS nome, date_trunc('hour', s.created_at) AS hora, count(DISTINCT e.id)::int AS n
        FROM execution_steps s JOIN execution_traces e ON e.id = s.trace_id JOIN units u ON u.id = e.unit_id CROSS JOIN t
       WHERE e.created_at >= t.agora - (${dias}::int * interval '1 day') - interval '1 day'
         AND s.created_at >= t.agora - (${dias}::int * interval '1 day') AND s.created_at <= t.agora
         AND s.title ~* '^Handoff carimbado'
       GROUP BY 1, 2, 3`;
    return [a, p] as const;
  });
  return { casos: alertas.map(comoCaso), dens: passagens.map((r) => ({ unidade: r.slug, base: 'handoffs' as const, hora: r.hora.getTime(), n: r.n })) };
}

/** Lê tudo. Cada parte que falha só tira as categorias dela de `cobertas`. */
export async function lerRadar(agora: Date, ignorar: ReadonlySet<string> = new Set()): Promise<Leitura> {
  const casos: Casos[] = [];
  const dens: Denominador[] = [];
  const cobertas = new Set<string>();
  const partes: Array<[string, string[], () => Promise<{ casos: Casos[]; dens?: Denominador[] }>]> = [
    ['passos', CATEGORIAS_DE_PASSO.map((c) => c.id), async () => ({ casos: await lerPassos(agora) })],
    ['turnos', ['muda_etapa', 'muda_pausa', 'muda_fora_de_hora', 'lembrete_repetido', 'lembrete_sem_agendamento'], () => lerTurnos(agora)],
    ['repasse', ['repasse_sem_dono'], () => lerRepasse(agora)],
    ['paciente', Object.keys(PADROES_DO_PACIENTE), () => lerPaciente(agora)],
    ['idioma', ['idioma_errado'], async () => ({ casos: await lerIdioma(agora) })],
    ['sumiu', ['sumiu_apos_ia'], () => lerSumiu(agora)],
    ['juiz', ['juiz_nota_baixa'], () => lerJuiz(agora)],
  ];
  for (const [nome, cats, ler] of partes) {
    try {
      const r = await ler();
      casos.push(...r.casos);
      if (r.dens) dens.push(...r.dens);
      for (const c of cats) cobertas.add(c);
    } catch (err) {
      logger.warn({ parte: nome, err: String((err as { message?: string })?.message ?? err).slice(0, 200) }, 'radar-erros: leitura falhou — as categorias dela ficam de fora desta rodada');
    }
  }
  // o denominador "respondidos" vem da parte `turnos`: sem ela as categorias que dependem dele não têm taxa
  if (!cobertas.has('muda_etapa')) for (const c of CATEGORIAS) if (c.base === 'respondidos' || c.base === 'recebidos' || c.base === 'lembretes') cobertas.delete(c.id);
  const fora = (u: string) => ignorar.has(u);
  return { casos: casos.filter((c) => !fora(c.unidade)), dens: dens.filter((d) => !fora(d.unidade)), cobertas };
}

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

let rodando = false;

export async function varrerORadar(agora: Date = new Date()): Promise<{ avisos: RegistroDoRadar[]; resumo: 'enviado' | 'nao-e-hora' | 'ja-enviado' | 'falhou' | 'desligado' }> {
  const cfg = configDoRadar();
  const vazio = { avisos: [] as RegistroDoRadar[], resumo: 'desligado' as const };
  if (!cfg.ligado || rodando) return vazio;
  rodando = true;
  try {
    const leitura = await lerRadar(agora, cfg.ignorar);
    const dados: DadosDoRadar = { casos: leitura.casos, dens: leitura.dens };
    const ix = indexar(dados);
    const store = criarStoreDoBanco();
    const enviar = criarEnviador(cfg.grupo);
    let avisos: RegistroDoRadar[] = [];
    if (!cfg.semAvisos) {
      const sinais = avaliarRadar(ix, agora.getTime()).filter((s) => leitura.cobertas.has(s.cat));
      avisos = await rodarRadar({ sinais, cobertas: leitura.cobertas, store, enviar, agora });
      for (const a of avisos) (a.erro ? logger.warn : logger.info).call(logger, { chave: a.chave, acao: a.acao, entregue: a.entregue, erro: a.erro }, 'radar-erros: aviso');
    }
    let resumo: 'enviado' | 'nao-e-hora' | 'ja-enviado' | 'falhou' | 'desligado' = 'desligado';
    if (!cfg.semResumo) {
      const chave = `radar-resumo:${diaBrasilia(agora.getTime())}`;
      const ja = (await store.listar()).find((e) => e.chave === chave);
      const decisao = decidirResumo(agora, Boolean(ja?.ultimoAvisoEm));
      if (decisao !== 'enviar') resumo = decisao;
      else {
        const texto = montarTextoDoResumo(resumirODia(ix, agora.getTime(), inicioDoDiaBrasilia(agora.getTime()) - 24 * 3_600_000));
        const ok = await enviar(texto);
        if (ok) {
          await store.abrir(chave, agora, agora);
          await store.avisou(chave, agora, false);
          await store.fechar(chave, agora);
        }
        resumo = ok ? 'enviado' : 'falhou';
        logger.info({ resumo }, 'radar-erros: resumo das 8 h');
      }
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
  // Primeira passada em 90 s (depois dos vigias da rede e dos canais): o deploy acabou de subir.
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
  if (primeira) clearTimeout(primeira);
  if (timer) clearInterval(timer);
  primeira = null;
  timer = null;
}

// reexportado para a simulação (backtest) e os testes
export { enviarAvisoDoVigia, sinaisParaAvisar };
