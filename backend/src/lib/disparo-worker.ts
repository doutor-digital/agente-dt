/**
 * Worker do disparo de campanha: a cada minuto pega as ondas APROVADAS e roda uma rodada por unidade.
 *
 * Roda no líder (worker-lease), como os outros. Mesmo assim cada pessoa é "reivindicada" no banco antes do envio
 * (pendente → enviando, atômico): se dois processos rodarem juntos (o lease abre sem banco, ver `worker-lease.ts`),
 * quem perde a disputa não manda. O estado da unidade vem do catálogo de automações (`disparo-campanha`) e NASCE em
 * "só no papel" para a rede toda — ver `lote.ts` para a trava.
 */
import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { fusoDaUnidade } from './fuso.js';
import { avisosDoAmbiente, entradasIlegiveisPorUnidade, freiosDaUnidade, freiosDoAmbiente, slugsComFreioProprio } from './disparo/freios.js';
import { rodarUnidade, rodadasSemAndar, type OndaNoLote } from './disparo/lote.js';
import { filtroDeMontagemMorta } from './disparo/montagem.js';
import { avisosDaListaDeTeste, portoReal } from './disparo/porto.js';
import { avisosDaRegraDeCliente, usaRegraDeCliente } from './disparo/conferencia.js';
import { alertaConfigIlegivel, alertaSemAndar } from './disparo/alerta.js';
import { enviarTelegram } from './telegram.js';
import { definicaoDaOnda } from './disparo/onda.js';
import { leadsQuePediramSair } from './disparo/publico.js';
import { rodadaDoDisparoNoCrm } from './disparo/chatwoot/rodada.js';
import { avisoDoTetoDeGasto, avisosDoPrecoDeReserva } from './disparo/chatwoot/custo.js';

const PASSO_MS = Number(process.env.DISPARO_PASSO_MS) > 0 ? Number(process.env.DISPARO_PASSO_MS) : 60_000;
/** Por quanto tempo depois do envio ainda procuramos um SAIR. */
const HORAS_OLHANDO_SAIR = 72;

let timer: NodeJS.Timeout | null = null;
let rodando = false;

/** Rodadas seguidas, por unidade, em que só houve gente adiada e ninguém andou. */
const SEM_ANDAR_PARA_ALERTAR = 5;
const semAndar = new Map<string, number>();

let ultimaVarreduraDeSair = 0;
/** A busca por SAIR lê texto de mensagem: de 10 em 10 minutos basta (a reconferência na hora do envio é a que protege). */
const VARRER_SAIR_A_CADA_MS = Number(process.env.DISPARO_SAIR_A_CADA_MS) > 0 ? Number(process.env.DISPARO_SAIR_A_CADA_MS) : 600_000;

/** Quem recebeu e DEPOIS escreveu SAIR vira `saiu` — é isso que alimenta o freio por SAIR. */
export async function varrerSaidas(unidades: ReadonlyMap<string, Unit>, agora = Date.now()): Promise<number> {
  if (agora - ultimaVarreduraDeSair < VARRER_SAIR_A_CADA_MS) return 0;
  const enviados = await prisma.disparoDestinatario.findMany({
    // 'falhou' COM enviadoEm é o envio incerto (timeout, processo que caiu): se a pessoa respondeu SAIR depois, a mensagem chegou.
    where: { estado: { in: ['enviado', 'falhou'] }, kommoLeadId: { not: null }, enviadoEm: { gte: new Date(agora - HORAS_OLHANDO_SAIR * 3_600_000) } },
    select: { id: true, unitId: true, kommoLeadId: true, enviadoEm: true },
  });
  let marcados = 0;
  const porUnidade = new Map<string, typeof enviados>();
  for (const e of enviados) porUnidade.set(e.unitId, [...(porUnidade.get(e.unitId) ?? []), e]);
  for (const [unitId, lista] of porUnidade) {
    const unit = unidades.get(unitId) ?? (await prisma.unit.findUnique({ where: { id: unitId } }));
    if (!unit) continue;
    const desde = new Date(Math.min(...lista.map((e) => e.enviadoEm!.getTime())));
    const sairam = await leadsQuePediramSair(unit, lista.map((e) => e.kommoLeadId as number), desde);
    // Só vale o pedido feito DEPOIS do envio dessa pessoa: quem já tinha pedido antes foi barrado na reconferência.
    const ids = lista.filter((e) => (sairam.get(e.kommoLeadId as number)?.getTime() ?? 0) >= e.enviadoEm!.getTime()).map((e) => e.id);
    if (ids.length === 0) continue;
    const r = await prisma.disparoDestinatario.updateMany({ where: { id: { in: ids }, estado: { in: ['enviado', 'falhou'] } }, data: { estado: 'saiu', motivo: 'respondeu SAIR depois do envio' } });
    marcados += r.count;
  }
  // O relógio só anda quando a varredura TERMINOU: uma falha (banco, Kommo) tenta de novo na rodada seguinte, em vez de calar os SAIR por 10 minutos.
  ultimaVarreduraDeSair = agora;
  return marcados;
}

export function _zerarVarreduraDeSair(): void {
  ultimaVarreduraDeSair = 0;
}

/** Um `enviando` que passou disto morreu com o processo. Não dá para saber se saiu: fica registrado como INCERTO (conta no teto, nunca é reenviado). */
const ENVIO_PRESO_MS = 15 * 60_000;

export async function fecharEnviosPresos(agora = Date.now()): Promise<number> {
  const r = await prisma.disparoDestinatario.updateMany({
    where: { estado: 'enviando', enviadoEm: { lt: new Date(agora - ENVIO_PRESO_MS) } },
    data: { estado: 'falhou', decididoEm: new Date(agora), motivo: 'INCERTO: o processo caiu durante o envio. Confira no WhatsApp antes de mandar de novo (nunca reenviado sozinho)' },
  });
  return r.count;
}

export async function cancelarMontagensPresas(agora = Date.now()): Promise<number> {
  const r = await prisma.disparoOnda.updateMany({
    where: filtroDeMontagemMorta(agora),
    data: { estado: 'cancelada', pausaMotivo: 'a montagem foi interrompida (reinício do servidor?) ou travou: monte a onda de novo' },
  });
  return r.count;
}

/**
 * O que acontece depois de uma rodada de uma unidade: conta as rodadas SEM ANDAR e, quando passa de 5, avisa o João UMA vez por
 * episódio (no log continua a cada 5). O episódio acaba quando alguém anda; aí o próximo pode avisar de novo.
 */
export async function depoisDaRodada(
  unit: { id: string; slug: string; confereNoKommo?: boolean },
  r: Parameters<typeof rodadasSemAndar>[1],
  ctx: { avisar: (texto: string) => Promise<unknown>; contagem: Map<string, number> },
): Promise<void> {
  const parada = rodadasSemAndar(ctx.contagem.get(unit.id) ?? 0, r);
  ctx.contagem.set(unit.id, parada);
  if (parada >= SEM_ANDAR_PARA_ALERTAR && parada % SEM_ANDAR_PARA_ALERTAR === 0) {
    logger.error({ unit: unit.slug, rodadas: parada, adiados: r.adiados }, 'disparo: a onda está SEM ANDAR — rodadas seguidas só com pessoas adiadas (franquia fora do ar? banco instável?)');
  }
  if (parada === SEM_ANDAR_PARA_ALERTAR) {
    await ctx.avisar(alertaSemAndar({ unidade: unit.slug, rodadas: parada, adiados: r.adiados, confereNoKommo: unit.confereNoKommo })).catch((err) => logger.warn({ err: String(err) }, 'disparo: não consegui avisar o João no Telegram'));
  }
}

const avisarJoao = (texto: string) => enviarTelegram(texto);

export async function rodadaDoDisparo(): Promise<void> {
  const presos = await fecharEnviosPresos();
  if (presos > 0) logger.warn({ presos }, 'disparo: envios que ficaram no meio (processo caiu) foram marcados como INCERTOS');
  const presas = await cancelarMontagensPresas();
  if (presas > 0) logger.warn({ presas }, 'disparo: montagens interrompidas foram canceladas');
  // Os SAIR são varridos SEMPRE, com ou sem onda aprovada: onda parada por SAIR espera o João retomar, e ele decide vendo os SAIR de
  // agora; depois que a onda conclui, quem pede SAIR não pode seguir com a oferta no prompt da Sofia. Sem unidades da rodada,
  // `varrerSaidas` busca a unidade de cada envio no banco.
  // Só as ondas do Kommo: as do CRM (origem 'chatwoot') têm o Porto delas e a TRAVA delas (`disparo/chatwoot/rodada.ts`, chamada por `talvezRodarCrm`): o Chatwoot lento não atrasa o Kommo.
  const ondas = await prisma.disparoOnda.findMany({ where: { estado: 'aprovada', origem: 'kommo' }, orderBy: { criadoEm: 'asc' }, include: { unit: true } });
  const unidades = new Map<string, Unit>(ondas.map((o) => [o.unitId, o.unit]));
  const marcados = await varrerSaidas(unidades).catch((err) => {
    logger.warn({ err: String(err) }, 'disparo: varredura de SAIR falhou');
    return 0;
  });
  if (marcados > 0) logger.warn({ marcados }, 'disparo: pessoas responderam SAIR depois do envio');
  if (ondas.length === 0) return;
  const porto = portoReal(unidades);

  for (const unitId of new Set(ondas.map((o) => o.unitId))) {
    const deste = ondas.filter((o) => o.unitId === unitId);
    const unit = deste[0]!.unit;
    // As ondas pausadas na varredura acima já saíram da lista na próxima leitura; aqui reconfere o estado.
    const vivas = await prisma.disparoOnda.findMany({ where: { id: { in: deste.map((o) => o.id) }, estado: 'aprovada' }, orderBy: { criadoEm: 'asc' }, include: { campanha: { select: { nome: true } } } });
    if (vivas.length === 0) continue;
    try {
      const noLote: OndaNoLote[] = vivas.map((o) => ({ id: o.id, campanhaId: o.campanhaId, campanhaNome: o.campanha.nome, aprovadaEm: o.aprovadaEm, aprovadaModo: o.aprovadaModo, sairAceitos: o.sairAceitos, ...definicaoDaOnda(o) }));
      const r = await rodarUnidade(porto, freiosDaUnidade(unit.slug), { id: unit.id, slug: unit.slug, nome: unit.name, fuso: fusoDaUnidade(unit) }, noLote);
      await depoisDaRodada({ id: unit.id, slug: unit.slug, confereNoKommo: usaRegraDeCliente(unit) }, r, { avisar: avisarJoao, contagem: semAndar });
      if (r.processados > 0 || (r.parou && r.parou !== 'automação desligada nesta unidade')) logger.info({ unit: unit.slug, ...r }, 'disparo: rodada');
    } catch (err) {
      logger.error({ err: String(err), unit: unit.slug }, 'disparo: a rodada da unidade falhou');
    }
  }
}

async function talvezRodar(): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    await rodadaDoDisparo();
  } catch (err) {
    logger.error({ err: String(err) }, 'disparo: rodada falhou');
  } finally {
    rodando = false;
  }
}

/** A rodada do CRM tem a trava dela: o Chatwoot lento ou fora do ar não pode atrasar o disparo do Kommo (Canaã). */
let rodandoCrm = false;
async function talvezRodarCrm(): Promise<void> {
  if (rodandoCrm) return;
  rodandoCrm = true;
  try {
    await rodadaDoDisparoNoCrm();
  } catch (err) {
    logger.error({ err: String(err) }, 'disparo-crm: rodada falhou');
  } finally {
    rodandoCrm = false;
  }
}

/** Slug de `DISPARO_*_POR_UNIDADE` que não é de nenhuma unidade: erro de digitação cai em silêncio no global (outra janela, outro teto). Avisa no boot. */
export async function avisarSlugsDesconhecidos(env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  const slugs = slugsComFreioProprio(env);
  if (slugs.length === 0) return [];
  const existentes = new Set((await prisma.unit.findMany({ select: { slug: true } })).map((u) => u.slug.toLowerCase()));
  const desconhecidos = slugs.filter((s) => !existentes.has(s));
  for (const s of desconhecidos) logger.warn(`disparo: "${s}" está em DISPARO_TETO_DIA/TETO_HORA/JANELA_POR_UNIDADE mas não é slug de nenhuma unidade (erro de digitação?): ninguém usa essa entrada`);
  return desconhecidos;
}

export function startDisparoWorker(): void {
  if (timer) return;
  timer = setInterval(() => {
    void talvezRodar();
    void talvezRodarCrm();
  }, PASSO_MS);
  logger.info({ passoMs: PASSO_MS, freios: freiosDoAmbiente(), tetoDiaPorUnidade: process.env.DISPARO_TETO_DIA_POR_UNIDADE ?? null, tetoHoraPorUnidade: process.env.DISPARO_TETO_HORA_POR_UNIDADE ?? null, janelaPorUnidade: process.env.DISPARO_JANELA_POR_UNIDADE ?? null, diasPorUnidade: process.env.DISPARO_DIAS_POR_UNIDADE ?? null, efetivoPorUnidade: Object.fromEntries(slugsComFreioProprio().map((s) => { const f = freiosDaUnidade(s); return [s, { janela: `${f.janelaInicio}-${f.janelaFim}`, dias: f.diasDaSemana ?? 'padrão', tetoPorHora: f.tetoPorHora, tetoPorDia: f.tetoPorDia }]; })) }, 'disparo de campanha: worker ligado (cada unidade nasce em modo seco)');
  for (const aviso of [...avisosDoAmbiente(), ...avisosDaListaDeTeste(), ...avisosDaListaDeTeste(process.env, 'CHATWOOT_DISPARO_LISTA_DE_TESTE'), ...[avisoDoTetoDeGasto()].filter((x): x is string => !!x), ...avisosDoPrecoDeReserva(), ...avisosDaRegraDeCliente()]) logger.warn(aviso);
  // valor por unidade ilegível = a unidade manda com o valor da rede: erro no log E aviso no Telegram (um aviso no log não é visto por ninguém)
  const ilegiveis = entradasIlegiveisPorUnidade();
  if (ilegiveis.length > 0) {
    logger.error({ avisos: ilegiveis }, 'disparo: configuração por unidade ilegível — a unidade usa o valor da rede');
    void avisarJoao(alertaConfigIlegivel(ilegiveis)).catch((err) => logger.warn({ err: String(err) }, 'disparo: não consegui avisar o João no Telegram'));
  }
  void avisarSlugsDesconhecidos().catch((err) => logger.warn({ err: String(err) }, 'disparo: não consegui conferir os slugs das variáveis por unidade'));
}

export function stopDisparoWorker(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
