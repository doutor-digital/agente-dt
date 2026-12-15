/**
 * CLIQUE NOVO EM ANÚNCIO, o sinal que devolve a conversa à Sofia na regra «a equipe entrou: a Sofia fica desligada» (equipe-entrou.ts, Kommo).
 *
 * Por que NÃO é `veioDeAnuncio` (anuncio-de-origem.ts): ele lê os campos do CARTÃO (⚑ Origem Meta-*, ⌂ Campanha), gravados no 1º clique e que não mudam — responde
 * «esta pessoa já veio de anúncio algum dia?», não «clicou de novo agora?». Aqui o sinal é POR CLIQUE, com hora: cada clique de anúncio que o n8n grava no cartão deixa
 * uma linha em `n8n_rastreio.ctwa_logs` (etapa `kommo`, status `sucesso`, `payload.pago = true`, `kommo_lead_id`, `criado_em`). Clique novo = uma dessas linhas DEPOIS da hora
 * em que a caixinha «Pausar IA» foi marcada (ou depois da fala da equipe, na porta da equipe).
 *
 * LIMITES (todos caem para o lado seguro: a conversa FICA com a equipe):
 *  - o n8n grava a linha até ~20 s DEPOIS da mensagem (medido em 15/12/2026: mediana 2 s, p90 19 s); por isso quem pode esperar (o webhook e a porta, que rodam depois de
 *    responder 200 ao Kommo) tenta de novo uma vez, `ESPERA_DO_CLIQUE_MS` depois; o que ainda assim escapar é pego na MENSAGEM SEGUINTE do paciente;
 *  - clínica sem rastreio no n8n (Tatuí e Boa Vista não têm linhas hoje) nunca vê clique novo; `RASTREIO_DATABASE_URL` ausente ou banco fora = sem clique novo;
 *  - sem a hora em que a caixinha foi marcada (o Kommo não respondeu, ou o evento é mais velho que `JANELA_DAS_MARCAS_DIAS`) = não libera;
 *  - a equipe que fala DEPOIS do clique segura a conversa (lê a conversa oficial; não conseguir ler = não libera);
 *  - LIMITE CONHECIDO: se a caixinha for marcada nos ~20 s entre a mensagem do clique e a linha do n8n (a Sofia passando à equipe logo na 1ª mensagem, ou uma pessoa), esse mesmo clique, gravado
 *    atrasado, aparece como «depois da marcação» e a conversa volta à Sofia na mensagem seguinte. Quando a pausa é da automação da equipe isto não acontece (o corte é a FALA, `corteDoCliqueNovo`).
 *  - a leitura da hora da marcação (Kommo) e do rastreio roda a cada mensagem do paciente de um cartão pausado (a hora fica guardada 1 min); a 2ª leitura espera 10 s dentro do turno do webhook.
 * Só LÊ o rastreio (SELECT). Nunca lança: falha vira «segue com a equipe».
 */
import type { Unit } from '@prisma/client';
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { regraDaEquipe } from './equipe-entrou.js';
import { fonteDoRastreioDoAmbiente, type FonteDoRastreio } from './chatwoot-capi-rastreio.js';
import { encerrarPausaDaLead } from './pausa-equipe-registro.js';
import { createKommoClient } from '../services/kommo.service.js';

/** Quanto esperar pelo n8n antes da 2ª leitura do rastreio. */
export const ESPERA_DO_CLIQUE_MS = 10_000;
/** Cliques mais velhos que isto nem são lidos (o corte real é a hora da marcação; isto só limita a consulta). */
export const JANELA_DOS_CLIQUES_DIAS = 90;
/** Até onde olhar para trás atrás da hora em que a caixinha foi marcada. */
export const JANELA_DAS_MARCAS_DIAS = 120;
/** A hora da marcação de um cartão não muda enquanto ele fica marcado: guarda por este tempo para não perguntar ao Kommo a cada mensagem. */
const VALIDADE_DA_MARCA_MS = 60_000;

/** A chave de `ctwa_logs.unidade` (o n8n): `doutor-hernia-boa-vista` → `boavista`. A mesma conta de `chaveDaUnidade` (mcp-remoto/meta-eventos.ts, que um teste confere). */
export function unidadeDoRastreio(slug: string): string {
  return slug.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^doutor-hernia-/, '').replace(/[^a-z]/g, '');
}

/** Os cliques de anúncio deste cartão depois de `desde`, do mais novo para o mais velho (no máximo 5). Lança se o rastreio não respondeu. */
export async function cliquesDoCartao(fonte: FonteDoRastreio, slug: string, leadId: number, desde: Date): Promise<Date[]> {
  const linhas = await fonte.consultar<{ criado_em: Date | string }>(
    `select criado_em from ctwa_logs
      where unidade = $1 and kommo_lead_id = $2::bigint and etapa = 'kommo' and status = 'sucesso'
        and payload->>'pago' = 'true' and criado_em > $3::timestamptz
      order by criado_em desc limit 5`,
    unidadeDoRastreio(slug),
    leadId,
    desde,
  );
  return linhas.map((l) => new Date(l.criado_em)).filter((d) => Number.isFinite(d.getTime()));
}

export interface DepsDoClique {
  /** A leitura do rastreio; null = sem `RASTREIO_DATABASE_URL`. */
  fonte: () => FonteDoRastreio | null;
  agora: () => Date;
  esperar: (ms: number) => Promise<void>;
  /** O n8n grava cliques desta unidade (algum nos últimos `DIAS_DE_RASTREIO_VIVO` dias)? Sem isso não há clique novo a esperar: nada de ler cartão por cartão nem de esperar 10 s à toa. */
  unidadeTemRastreio: (slug: string, fonte: FonteDoRastreio) => Promise<boolean>;
}

/** Quantos dias sem nenhuma linha de clique da unidade bastam para dizer «esta unidade não tem rastreio no n8n» (Tatuí e Boa Vista, 15/12/2026). */
export const DIAS_DE_RASTREIO_VIVO = 14;
const VALIDADE_DO_RASTREIO_MS = 3600_000;
const rastreioVivo = new Map<string, { ate: number; vivo: boolean }>();

/** `true` se a unidade tem clique de anúncio gravado nos últimos 14 dias. Guardado por 1 h. Lança se o rastreio não respondeu (e então não guarda nada). */
export async function unidadeTemRastreioNoN8n(slug: string, fonte: FonteDoRastreio, agora: Date = new Date()): Promise<boolean> {
  const chave = unidadeDoRastreio(slug);
  const guardado = rastreioVivo.get(chave);
  if (guardado && guardado.ate > agora.getTime()) return guardado.vivo;
  const linhas = await fonte.consultar<{ um: number }>(
    `select 1 as um from ctwa_logs where unidade = $1 and etapa = 'kommo' and status = 'sucesso' and criado_em > $2::timestamptz limit 1`,
    chave,
    new Date(agora.getTime() - DIAS_DE_RASTREIO_VIVO * 86_400_000),
  );
  const vivo = linhas.length > 0;
  rastreioVivo.set(chave, { ate: agora.getTime() + VALIDADE_DO_RASTREIO_MS, vivo });
  return vivo;
}

/** Só para teste. */
export function _esquecerRastreioVivo(): void {
  rastreioVivo.clear();
}

export const DEPS_DO_CLIQUE_PADRAO: DepsDoClique = {
  fonte: () => fonteDoRastreioDoAmbiente(),
  agora: () => new Date(),
  esperar: (ms) => new Promise((ok) => setTimeout(ok, ms).unref()),
  unidadeTemRastreio: (slug, fonte) => unidadeTemRastreioNoN8n(slug, fonte),
};

/**
 * Houve um clique de anúncio NESTE cartão depois de `desde`? Lê o rastreio e, com `esperar`, lê de novo `ESPERA_DO_CLIQUE_MS` depois (o n8n atrasa).
 * Sem rastreio = false. Lança se o rastreio falhou (quem chama decide o lado seguro).
 */
export async function cliqueNovoDoRastreio(
  unit: Pick<Unit, 'slug'>,
  leadId: number,
  desde: Date,
  opcoes: { esperar?: boolean } = {},
  deps: DepsDoClique = DEPS_DO_CLIQUE_PADRAO,
): Promise<boolean> {
  const fonte = deps.fonte();
  if (!fonte || !(await deps.unidadeTemRastreio(unit.slug, fonte))) return false;
  const piso = new Date(deps.agora().getTime() - JANELA_DOS_CLIQUES_DIAS * 86_400_000);
  const corte = desde.getTime() > piso.getTime() ? desde : piso;
  const ler = async () => (await cliquesDoCartao(fonte, unit.slug, leadId, corte)).length > 0;
  if (await ler()) return true;
  if (!opcoes.esperar) return false;
  await deps.esperar(ESPERA_DO_CLIQUE_MS);
  return ler();
}

// ── o portão da caixinha «Pausar IA» ─────────────────────────────────────────────────────────────

type Recorder = { step(args: { kind: 'THINKING' | 'KOMMO_ACTION' | 'COMPLETED' | 'ERROR'; title: string; payload?: unknown }): Promise<void> };

export interface DepsDoPortao extends DepsDoClique {
  /** Quando a caixinha foi marcada (a última mudança do campo, de uma caixinha que está marcada); null = não sei. Lança se o Kommo não respondeu. */
  marcadaEm: (unit: Unit, leadId: number) => Promise<Date | null>;
  /**
   * A pausa que a automação «A equipe falou, a Sofia para» registrou para este cartão e ainda está aberta, ou null. Serve para o corte do clique novo ser a FALA da equipe (e não a hora
   * em que a Sofia conseguiu marcar a caixinha, que pode vir segundos DEPOIS de um clique que o n8n gravou atrasado). Falha = null.
   */
  pausaDaEquipeAberta: (unit: Unit, leadId: number) => Promise<{ pausadoEm: Date; falaEm: Date } | null>;
  /** A EQUIPE (gente) falou com o paciente depois de `desde` — na conversa oficial do Kommo? Lança se não deu para ler. */
  equipeFalouDepois: (unit: Unit, leadId: number, desde: Date) => Promise<boolean>;
  desmarcar: (unit: Unit, leadId: number) => Promise<void>;
  anotar: (unit: Unit, leadId: number, texto: string) => Promise<void>;
  encerrar: (unit: Unit, leadId: number) => Promise<void>;
}

/** O registro da pausa só vale para o corte se foi feito na mesma hora da marcação que o Kommo registrou (senão é de um ciclo antigo, já desmarcado). */
export const FOLGA_DO_REGISTRO_MS = 3 * 60_000;

/** PURA: o corte do clique novo — a fala da equipe, se o registro da pausa é desta marcação; senão, a hora da marcação. */
export function corteDoCliqueNovo(marcou: Date, registro: { pausadoEm: Date; falaEm: Date } | null): Date {
  if (!registro || Math.abs(registro.pausadoEm.getTime() - marcou.getTime()) > FOLGA_DO_REGISTRO_MS) return marcou;
  return registro.falaEm.getTime() < marcou.getTime() ? registro.falaEm : marcou;
}

const marcas = new Map<string, { quando: Date; ate: number }>();

export const DEPS_DO_PORTAO_PADRAO: DepsDoPortao = {
  ...DEPS_DO_CLIQUE_PADRAO,
  marcadaEm: async (unit, leadId) => {
    if (!unit.kommoPausedFieldId) return null;
    const chave = `${unit.id}:${leadId}`;
    const guardada = marcas.get(chave);
    if (guardada && guardada.ate > Date.now()) return guardada.quando;
    const desde = Math.floor(Date.now() / 1000) - JANELA_DAS_MARCAS_DIAS * 86_400;
    const t = await createKommoClient(unit).ultimaMudancaDoCampo(leadId, unit.kommoPausedFieldId, desde);
    const quando = t ? new Date(t * 1000) : null;
    // só guarda a hora que o Kommo CONFIRMOU: «não sei» (null) não pode ficar guardado — o evento pode só não ter sido indexado ainda
    if (quando) {
      if (marcas.size > 5000) marcas.clear();
      marcas.set(chave, { quando, ate: Date.now() + VALIDADE_DA_MARCA_MS });
    }
    return quando;
  },
  pausaDaEquipeAberta: async (unit, leadId) => {
    const l = await prisma.pausaDaEquipe.findUnique({ where: { unitId_kommoLeadId: { unitId: unit.id, kommoLeadId: leadId } }, select: { pausadoEm: true, falaEm: true, encerradaEm: true } });
    return l && !l.encerradaEm ? { pausadoEm: l.pausadoEm, falaEm: l.falaEm } : null;
  },
  equipeFalouDepois: async (unit, leadId, desde) => {
    // import tardio: pausa-equipe.ts importa ESTE arquivo (a porta pergunta pelo clique novo) — um import estático faria um ciclo
    const { DEPS_PAUSA_EQUIPE_PADRAO, falaDaEquipeDepoisDe } = await import('./pausa-equipe.js');
    return falaDaEquipeDepoisDe(await DEPS_PAUSA_EQUIPE_PADRAO.mensagens(unit, leadId), desde) !== null;
  },
  desmarcar: async (unit, leadId) => {
    if (unit.kommoPausedFieldId) await createKommoClient(unit).setLeadFieldFlag(leadId, unit.kommoPausedFieldId, false);
    marcas.delete(`${unit.id}:${leadId}`);
  },
  anotar: async (unit, leadId, texto) => {
    await createKommoClient(unit).addLeadNote(leadId, texto);
  },
  encerrar: (unit, leadId) => encerrarPausaDaLead(unit.id, leadId, 'clique_novo'),
};

/** PURA: a nota que fica no cartão quando o anúncio novo devolve a conversa. */
export function notaDoCliqueNovo(clique: Date, tz = 'America/Sao_Paulo'): string {
  let quando: string;
  try {
    quando = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(clique);
  } catch {
    quando = clique.toISOString().slice(0, 16).replace('T', ' ');
  }
  return `IA voltou: o paciente chegou por um anúncio novo (clique em ${quando}). «Pausar IA» foi desmarcado e a Sofia responde a esta mensagem.`;
}

/**
 * O PORTÃO: o cartão está com «Pausar IA» marcado e chegou mensagem do paciente. Na regra `fica`, se houve um clique de anúncio DEPOIS de a caixinha ser marcada, desmarca,
 * deixa a nota e devolve `true` (a Sofia segue o turno). Qualquer outra coisa (outra regra, sem clique, sem a hora da marcação, rastreio ou Kommo fora, falha ao
 * desmarcar) devolve `false`: o cartão segue pausado, como sempre. Nunca lança. `esperar: false` no caminho do Salesbot, que responde ao Kommo na hora.
 */
export async function liberarPorCliqueNovo(
  args: { unit: Unit; leadId: number; recorder?: Recorder; esperar?: boolean },
  deps: DepsDoPortao = DEPS_DO_PORTAO_PADRAO,
): Promise<boolean> {
  const { unit, leadId } = args;
  try {
    if (regraDaEquipe(unit.slug) !== 'fica' || !unit.kommoPausedFieldId) return false;
    const fonte = deps.fonte();
    if (!fonte || !(await deps.unidadeTemRastreio(unit.slug, fonte))) return false;
    const piso = new Date(deps.agora().getTime() - JANELA_DOS_CLIQUES_DIAS * 86_400_000);
    let corte: Date | null | undefined;
    const clique = async (): Promise<Date | null> => {
      const cliques = await cliquesDoCartao(fonte, unit.slug, leadId, piso);
      if (!cliques.length) return null;
      if (corte === undefined) {
        const marcou = await deps.marcadaEm(unit, leadId);
        corte = marcou ? corteDoCliqueNovo(marcou, await deps.pausaDaEquipeAberta(unit, leadId).catch(() => null)) : null;
      }
      if (!corte) return null;
      return cliques.find((c) => c.getTime() > corte!.getTime()) ?? null;
    };
    let achou = await clique();
    if (!achou && args.esperar !== false) {
      await deps.esperar(ESPERA_DO_CLIQUE_MS);
      achou = await clique();
    }
    if (!achou) return false;
    // A equipe voltou a falar DEPOIS do clique (a caixinha já estava marcada e nada registrou essa fala): quem está com a conversa é ela, a Sofia não entra por cima.
    if (await deps.equipeFalouDepois(unit, leadId, achou)) {
      logger.info({ unit: unit.slug, leadId }, 'equipe-entrou: houve clique novo, mas a equipe falou depois dele — a conversa segue com a equipe');
      return false;
    }

    await deps.desmarcar(unit, leadId);
    // Já desmarcou: o que falhar daqui para a frente não pode devolver o cartão à pausa (nem derrubar o turno).
    await deps.encerrar(unit, leadId).catch((err) => logger.warn({ err: String(err), unit: unit.slug, leadId }, 'equipe-entrou: desmarquei mas não fechei o registro da pausa (segue)'));
    await deps.anotar(unit, leadId, notaDoCliqueNovo(achou, unit.spineTimezone ?? 'America/Sao_Paulo')).catch((err) =>
      logger.warn({ err: String(err), unit: unit.slug, leadId }, 'equipe-entrou: desmarquei mas não deixei a nota (segue)'),
    );
    logger.info({ unit: unit.slug, leadId, clique: achou.toISOString() }, 'IA voltou: o paciente chegou por um anúncio novo (equipe-entrou-fica)');
    await args.recorder
      ?.step({
        kind: 'KOMMO_ACTION',
        title: '▶ O paciente chegou por um anúncio novo — "Pausar IA" desmarcado, a Sofia responde',
        payload: { leadId, clique: achou.toISOString() },
      })
      .catch(() => undefined);
    return true;
  } catch (err) {
    logger.warn({ err: String(err), unit: unit.slug, leadId }, 'equipe-entrou: não consegui conferir o clique novo (o cartão segue com a equipe)');
    return false;
  }
}
