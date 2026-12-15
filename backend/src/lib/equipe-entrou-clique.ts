/**
 * CLIQUE NOVO EM ANÚNCIO, o sinal que devolve a conversa à Sofia na regra «a equipe entrou: a Sofia fica desligada» (equipe-entrou.ts, Kommo).
 *
 * Por que NÃO é `veioDeAnuncio` (anuncio-de-origem.ts): ele lê os campos do CARTÃO (⚑ Origem Meta-*, ⌂ Campanha), gravados no 1º clique e que não mudam — responde
 * «esta pessoa já veio de anúncio algum dia?», não «clicou de novo agora?». Aqui o sinal é POR CLIQUE, com hora: cada clique de anúncio que o n8n grava no cartão deixa
 * uma linha em `n8n_rastreio.ctwa_logs` (etapa `kommo`, status `sucesso`, `payload.pago = true`, `kommo_lead_id`, `criado_em`). Clique novo = uma dessas linhas DEPOIS da hora
 * em que a caixinha «Pausar IA» foi marcada (ou depois da fala da equipe, na porta da equipe).
 *
 * QUEM PODE SER SOLTO: SÓ a pausa de «equipe entrou» — a que a automação da equipe registrou (`pausas_da_equipe`, corte = a FALA) ou a que uma PESSOA marcou na mão (`created_by` do evento
 * do Kommo > 0, corte = a marcação). Pausa de alerta, de exame, de tratamento e a passagem da Sofia à equipe (todas `created_by` 0, sem registro da equipe) NUNCA são soltas por anúncio.
 * Antes de desmarcar o cartão é lido (`getLead`): 🔴 PRIORIDADE, etapa em que a Sofia não atende, pausa com data e paciente no cartão seguram; sem soltar, sem nota.
 *
 * LIMITES (todos caem para o lado seguro: a conversa FICA com a equipe):
 *  - o n8n grava a linha até ~20 s DEPOIS da mensagem (medido em 15/12/2026: mediana 2 s, p90 19 s). Por isso um clique só é NOVO se a linha for mais de `FOLGA_DO_ATRASO_DO_N8N_MS` (30 s)
 *    mais nova que o corte (a Sofia passando à equipe na 1ª mensagem do anúncio, ou a secretária respondendo em 20 s, não fazem o clique da própria mensagem virar «novo»); e quem pode
 *    esperar (o webhook e a porta, que rodam depois de responder 200 ao Kommo) tenta de novo uma vez, `ESPERA_DO_CLIQUE_MS` depois; o que escapar é pego na MENSAGEM SEGUINTE. O preço: um
 *    clique de verdade nos primeiros 30 s depois da pausa não conta;
 *  - clínica sem rastreio no n8n (Tatuí, Boa Vista e Olímpia não têm linhas hoje) nunca vê clique novo; `RASTREIO_DATABASE_URL` ausente ou banco fora = sem clique novo;
 *  - sem a hora em que a caixinha foi marcada (o Kommo não respondeu, ou o evento é mais velho que `JANELA_DAS_MARCAS_DIAS`) = não solta;
 *  - a equipe que fala DEPOIS do clique segura a conversa (lê a conversa oficial; não conseguir ler = não solta);
 *  - a leitura da marcação (Kommo) e do rastreio roda a cada mensagem do paciente de um cartão pausado (a marcação fica guardada 1 min); a 2ª leitura espera 10 s dentro do turno do webhook
 *    (o Salesbot não espera).
 * Só LÊ o rastreio (SELECT). Nunca lança: falha vira «segue com a equipe».
 */
import type { Unit } from '@prisma/client';
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { regraDaEquipe } from './equipe-entrou.js';
import { fonteDoRastreioDoAmbiente, type FonteDoRastreio } from './chatwoot-capi-rastreio.js';
import { encerrarPausaDaLead } from './pausa-equipe-registro.js';
import { leadPausadoPorJanela } from './pausa-lead.js';
import { pacienteNoCartao } from './ja-e-paciente.js';
import { temEtiquetaDePrioridade } from '../agent/sinal-de-alerta.js';
import { createKommoClient } from '../services/kommo.service.js';

/** Quanto esperar pelo n8n antes da 2ª leitura do rastreio. */
export const ESPERA_DO_CLIQUE_MS = 10_000;
/** Cliques mais velhos que isto nem são lidos (o corte real é a hora da marcação; isto só limita a consulta). */
export const JANELA_DOS_CLIQUES_DIAS = 90;
/** Até onde olhar para trás atrás da hora em que a caixinha foi marcada. */
export const JANELA_DAS_MARCAS_DIAS = 120;
/** A hora da marcação de um cartão não muda enquanto ele fica marcado: guarda por este tempo para não perguntar ao Kommo a cada mensagem. */
const VALIDADE_DA_MARCA_MS = 60_000;

/**
 * O n8n grava `criado_em` quando a LINHA é gravada, até ~20 s depois da mensagem (mediana 2 s, p90 19 s). Um clique só conta como NOVO se a linha é mais de 30 s mais nova que o corte
 * (a marcação da caixinha ou a fala da equipe): senão é o clique da mensagem que JÁ estava no ar quando a pausa nasceu — a Sofia passando à equipe na 1ª mensagem do anúncio, ou a
 * secretária respondendo em 20 s.
 */
export const FOLGA_DO_ATRASO_DO_N8N_MS = 30_000;

/**
 * A chave de `ctwa_logs.unidade` (o n8n): `doutor-hernia-boa-vista` → `boavista`; as gêmeas da mesma conta (`acailandia-resgate`, `imperatriz-financeiro`) gravam com a chave da clínica
 * (`acailandia`, `imperatriz`). A mesma conta de `chaveDaUnidade` (mcp-remoto/meta-eventos.ts, que um teste confere) depois de tirar o sufixo, como `clinicaDoSlug` (relatorio-gastos-mes.ts).
 */
export function unidadeDoRastreio(slug: string): string {
  return slug
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^doutor-hernia-/, '')
    .replace(/-(resgate|financeiro|tratamento)$/, '')
    .replace(/[^a-z]/g, '');
}

/** Os cliques de anúncio deste cartão depois de `desde`, do mais ANTIGO para o mais novo (no máximo 5: o primeiro é o primeiro clique depois do corte). Lança se o rastreio não respondeu. */
export async function cliquesDoCartao(fonte: FonteDoRastreio, slug: string, leadId: number, desde: Date): Promise<Date[]> {
  const linhas = await fonte.consultar<{ criado_em: Date | string }>(
    `select criado_em from ctwa_logs
      where unidade = $1 and kommo_lead_id = $2::bigint and etapa = 'kommo' and status = 'sucesso'
        and payload->>'pago' = 'true' and criado_em > $3::timestamptz
      order by criado_em asc limit 5`,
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
  const depois = desde.getTime() + FOLGA_DO_ATRASO_DO_N8N_MS;
  const corte = depois > piso.getTime() ? new Date(depois) : piso;
  const ler = async () => (await cliquesDoCartao(fonte, unit.slug, leadId, corte)).length > 0;
  if (await ler()) return true;
  if (!opcoes.esperar) return false;
  await deps.esperar(ESPERA_DO_CLIQUE_MS);
  return ler();
}

// ── o portão da caixinha «Pausar IA» ─────────────────────────────────────────────────────────────

type Recorder = { step(args: { kind: 'THINKING' | 'KOMMO_ACTION' | 'COMPLETED' | 'ERROR'; title: string; payload?: unknown }): Promise<void> };

export interface DepsDoPortao extends DepsDoClique {
  /** Quando a caixinha foi marcada (a última mudança do campo, de uma caixinha que está marcada) e se foi uma PESSOA (`porUsuario` > 0); null = não sei. Lança se o Kommo não respondeu. */
  marcadaEm: (unit: Unit, leadId: number) => Promise<Marcacao | null>;
  /**
   * O cartão tem algum motivo para a Sofia NÃO voltar, lido AGORA do Kommo (`getLead`)? Devolve o motivo ou null: 🔴 PRIORIDADE (sinal de alerta é da equipe, Araguaína 30463676), pausa com data,
   * etapa em que a Sofia não atende, ou o cartão já mostra paciente. Lança se não leu (então não solta).
   */
  motivoParaNaoSoltar: (unit: Unit, leadId: number) => Promise<string | null>;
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

export interface Marcacao {
  em: Date;
  /** 0 = o sistema (API do agente, Salesbot); > 0 = uma pessoa. */
  porUsuario: number;
}

/**
 * PURA: de quem é a pausa e a partir de quando um clique é «novo». SÓ a pausa de «equipe entrou» pode ser solta por anúncio:
 *  - a que a automação da equipe registrou (linha aberta em `pausas_da_equipe` na hora desta marcação): o corte é a FALA da equipe;
 *  - a que uma PESSOA marcou na mão (`created_by` do evento > 0): o corte é a hora da marcação.
 * Pausa de alerta, de exame, de tratamento ou de passagem da Sofia à equipe (marcadas pelo sistema, sem registro da equipe) → `null`: nunca solta.
 */
export function corteDoCliqueNovo(marcou: Marcacao, registro: { pausadoEm: Date; falaEm: Date } | null): { corte: Date; dona: 'automacao-da-equipe' | 'pessoa' } | null {
  if (registro && Math.abs(registro.pausadoEm.getTime() - marcou.em.getTime()) <= FOLGA_DO_REGISTRO_MS) {
    return { corte: registro.falaEm.getTime() < marcou.em.getTime() ? registro.falaEm : marcou.em, dona: 'automacao-da-equipe' };
  }
  if (marcou.porUsuario > 0) return { corte: marcou.em, dona: 'pessoa' };
  return null;
}

const marcas = new Map<string, { marcacao: Marcacao; ate: number }>();

export const DEPS_DO_PORTAO_PADRAO: DepsDoPortao = {
  ...DEPS_DO_CLIQUE_PADRAO,
  marcadaEm: async (unit, leadId) => {
    if (!unit.kommoPausedFieldId) return null;
    const chave = `${unit.id}:${leadId}`;
    const guardada = marcas.get(chave);
    if (guardada && guardada.ate > Date.now()) return guardada.marcacao;
    const desde = Math.floor(Date.now() / 1000) - JANELA_DAS_MARCAS_DIAS * 86_400;
    const t = await createKommoClient(unit).ultimaMudancaDoCampo(leadId, unit.kommoPausedFieldId, desde);
    const marcacao = t ? { em: new Date(t.em * 1000), porUsuario: t.porUsuario } : null;
    // só guarda o que o Kommo CONFIRMOU: «não sei» (null) não pode ficar guardado — o evento pode só não ter sido indexado ainda
    if (marcacao) {
      if (marcas.size > 5000) marcas.clear();
      marcas.set(chave, { marcacao, ate: Date.now() + VALIDADE_DA_MARCA_MS });
    }
    return marcacao;
  },
  motivoParaNaoSoltar: async (unit, leadId) => {
    const kommo = createKommoClient(unit);
    const lead = await kommo.getLead(leadId);
    if (temEtiquetaDePrioridade((lead?._embedded?.tags ?? []).map((t) => t.name))) return 'cartão com 🔴 PRIORIDADE (sinal de alerta é da equipe)';
    if (await leadPausadoPorJanela(unit.id, leadId)) return 'pausa com data em curso';
    if (lead && pacienteNoCartao(lead, Math.floor(Date.now() / 1000))) return 'o cartão já mostra paciente';
    // import tardio: pausa-equipe-volta.ts importa pausa-equipe.ts, que importa ESTE arquivo
    const { depsPadraoDaVolta } = await import('./pausa-equipe-volta.js');
    const etapa = await depsPadraoDaVolta({ contas: new Map(), pausadas: null }).etapa(unit, leadId);
    if (!etapa.atende) return `a Sofia não atende nesta etapa (${etapa.descricao})`;
    return null;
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
 * O PORTÃO: o cartão está com «Pausar IA» marcado e chegou mensagem do paciente. Na regra `fica`, se a pausa é de «equipe entrou» (`corteDoCliqueNovo`) e houve um clique de anúncio mais de
 * 30 s DEPOIS do corte, e o cartão (lido agora) não tem motivo para ficar pausado, desmarca, deixa a nota e devolve `true` (a Sofia segue o turno). Qualquer outra coisa (outra regra, sem clique, sem a hora da marcação, rastreio ou Kommo fora, falha ao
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
    // PRIMEIRO de quem é a pausa (1 leitura do Kommo, guardada 1 min): pausa que não é de «equipe entrou» (alerta, exame, tratamento, passagem da Sofia) nunca é solta — sai aqui, sem
    // ler o rastreio e sem a espera de 10 s (que não mudaria nada).
    const marcou = await deps.marcadaEm(unit, leadId);
    const dona = marcou ? corteDoCliqueNovo(marcou, await deps.pausaDaEquipeAberta(unit, leadId).catch(() => null)) : null;
    if (!dona) return false;
    const limite = dona.corte.getTime() + FOLGA_DO_ATRASO_DO_N8N_MS;
    /** O clique novo MAIS ANTIGO (o primeiro depois do corte): é dele que se conta «a equipe falou depois». */
    const clique = async (): Promise<Date | null> => {
      const novos = (await cliquesDoCartao(fonte, unit.slug, leadId, new Date(Math.max(piso.getTime(), limite)))).filter((c) => c.getTime() > limite);
      return novos.length ? novos.reduce((a, b) => (b.getTime() < a.getTime() ? b : a)) : null;
    };
    let achou = await clique();
    if (!achou && args.esperar !== false) {
      await deps.esperar(ESPERA_DO_CLIQUE_MS);
      achou = await clique();
    }
    if (!achou) return false;
    // A equipe voltou a falar DEPOIS do clique (a caixinha já estava marcada e nada registrou essa fala): quem está com a conversa é ela, a Sofia não entra por cima.
    // `criado_em` é a hora em que a LINHA foi gravada (até ~20 s depois da mensagem): a fala conta desde 30 s ANTES dele, senão uma resposta dada entre a mensagem e a linha passaria.
    if (await deps.equipeFalouDepois(unit, leadId, new Date(achou.getTime() - FOLGA_DO_ATRASO_DO_N8N_MS))) {
      logger.info({ unit: unit.slug, leadId }, 'equipe-entrou: houve clique novo, mas a equipe falou depois dele — a conversa segue com a equipe');
      return false;
    }

    // O cartão, lido AGORA: nada de soltar com 🔴 PRIORIDADE, etapa fechada, pausa com data ou paciente (e sem nota dizendo que a Sofia responde).
    const naoSolta = await deps.motivoParaNaoSoltar(unit, leadId);
    if (naoSolta) {
      logger.info({ unit: unit.slug, leadId, motivo: naoSolta }, 'equipe-entrou: houve clique novo, mas o cartão não pode ser solto — a conversa segue pausada');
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
