/**
 * A EQUIPE FALOU, A SOFIA PARA (prioridade 3 da lista de 21/10/2026).
 *
 * O problema: com a equipe já conversando com o paciente, a Sofia seguia respondendo por cima —
 * contradizia horário e valor e cobrava Pix de quem já tinha pago. Medido em 01–20/10: em 399 de 414
 * conversas em que a equipe falou, a IA voltou a responder em até 6 h. Caso real: Bebedouro, lead
 * 6374469 — a secretária se apresentou pelo celular às 10:25 e a Sofia respondeu às 12:28, 12:36, 12:55…
 *
 * POR QUE A AUTO-PAUSA ANTIGA NUNCA DISPAROU. Ela mora no webhook (`author.type === 'user'` numa
 * mensagem OUTGOING), mas as contas assinam só `add_message` — a mensagem que ENTRA. No log de
 * produção de 20/10 (09:27–14:56, 343 respostas da Sofia) há zero linhas "sonda-sla: mensagem de saida
 * recebida", e o monitor de entrega avisa "NENHUMA confirmação recebida". A doc do Kommo descreve um
 * evento à parte ("Outgoing message sent", chave `outgoing_message`, autor `internal`) que cobre só o que
 * sai DE DENTRO do Kommo (usuário ou Salesbot) — a mensagem do celular da clínica (WhatsApp Business em
 * coexistência) não sai do Kommo.
 *
 * QUEM VÊ TUDO: a conversa oficial (`/talks/{id}/messages`), a mesma que a Sofia já lê antes de
 * responder. Lá aparece a fala da equipe pelo Kommo web, pelo app do Kommo (usuário com nome) e pelo
 * celular (autor "WhatsApp Business", que o Kommo marca como robô — ver kommo-talks-normalizar.ts).
 *
 * O QUE CONTA COMO "A EQUIPE TEM A PALAVRA" (`equipeComAPalavra`):
 *  - uma fala HUMANA da equipe (não robô: Salesbot, régua, transmissão já saem como 'sofia'; e não a
 *    resposta automática do próprio WhatsApp Business — saudação e ausência, ver `ehRespostaAutomatica`: texto longo até 20 s depois do paciente,
 *    ou texto longo DE MODELO até 2 min; e, no Lite, a saudação de modelo de Olímpia («bem-vindo(a)» E «somos especializados no tratamento» juntos) e a ausência, por texto);
 *  - DEPOIS da última mensagem que o agente mandou (se a Sofia falou depois, a conversa voltou para ela) — exceto a Sofia que saiu
 *    até `CORRIDA_DA_IA_MS` (3 min) depois da fala: é corrida (o eco do celular ainda não estava na conversa oficial quando ela
 *    conferiu), não devolução — a fala da equipe continua valendo (Salto, lead 3185496, 17/11);
 *  - nas últimas 24 h — exceto quando a última fala é do app "WhatsApp Lite": aí só nos últimos `PAUSA_EQUIPE_VOLTA_MIN` (60 min),
 *    a mesma janela da volta (ver `equipeComAPalavra`). Business, usuário do Kommo e app do Kommo seguem com as 24 h;
 *  - e sem ninguém ter DESMARCADO "Pausar IA" depois dela (desmarcar = devolver à Sofia; a fala antiga
 *    não pausa de novo, uma fala nova pausa). Vale quem desmarca: a SDR, a reativação, o fim da pausa com data.
 *
 * O QUE ACONTECE: na porta (antes de gerar) e na trava de antes de ENVIAR, a Sofia não responde, marca
 * "Pausar IA", carimba "assumido por humano" e cancela a reativação de 30 min daquele handoff — gente já
 * assumiu. A reativação também passou a conferir a conversa oficial (`falaDaEquipeDesde`).
 *
 * Atrás da chave `pausa-equipe` (PAUSA_EQUIPE_SLUGS), nascendo em "só no papel" na rede toda. Fora da
 * chave, sempre ligado: a trava de antes de enviar para pausa explícita (caixinha, pausa com data, pausa
 * da unidade) e a reativação que respeita a fala da equipe.
 */
import type { Unit } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { automacaoLigada, estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { registrarSimulacao, type Simulacao } from './so-no-papel.js';
import { emPausa } from './pausa-unidade.js';
import { leadPausadoPorJanela } from './pausa-lead.js';
import { handoffDaSofiaDesde, pausaPorFalhaDaIaDesde, pausouSozinhaDesde } from './pausa-propria.js';
import { citaProntoSocorro } from '../agent/sinal-de-alerta.js';
import { registrarPausaDaEquipe } from './pausa-equipe-registro.js';
import { JANELA_DA_EQUIPE_QUE_FICA_MS, VOLTA_24H_MIN, regraDaEquipe } from './equipe-entrou.js';
import { cliqueNovoDoRastreio } from './equipe-entrou-clique.js';
import { createKommoClient, isLeadPaused } from '../services/kommo.service.js';
import { enviosDaSofia, mensagensOficiaisDaUnidade, ultimaCutucadaDoLead, type MensagemOficial } from '../services/kommo-talks.service.js';
import { carimbarHumanoAssumiu } from '../services/lead-metrics.service.js';
import { JANELA_DO_ENVIO_MS } from '../services/kommo-talks-normalizar.js';
import { avisarGrupoDaFalha } from './erro-passa-a-equipe-aviso.js';
import { AVISO_DO_SISTEMA_BASE, appDoCelular, ehFalaAutomaticaDoLite, ehSaudacaoDeModeloDoLite, ehTextoDeModeloDoApp } from './fala-automatica.js';

export const AUTOMACAO_PAUSA_EQUIPE = 'pausa-equipe';
/** Fala da equipe mais velha que isto não pausa (e não faz a ligação da chave varrer conversas antigas). Só o Lite tem janela menor (abaixo). */
export const JANELA_DA_EQUIPE_MS = 24 * 3600_000;
/** Padrão de `PAUSA_EQUIPE_VOLTA_MIN`: minutos sem fala da equipe para a Sofia voltar (ver pausa-equipe-volta.ts). */
export const VOLTA_PADRAO_MIN = 60;
/** `PAUSA_EQUIPE_VOLTA_MIN`: minutos sem fala da equipe para a Sofia voltar. Inválido ou ≤ 0 = 60. A porta usa o mesmo número para fala do Lite. */
export function minutosDaVolta(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.PAUSA_EQUIPE_VOLTA_MIN);
  return Number.isFinite(n) && n > 0 ? n : VOLTA_PADRAO_MIN;
}
/**
 * Minutos sem fala da equipe para a Sofia voltar SOZINHA nesta clínica (`regraDaEquipe`, equipe-entrou.ts): `null` = não volta por tempo (regra `fica`: só
 * quando alguém desmarca ou o paciente clica num anúncio novo); 24 h na regra de 24 h; `PAUSA_EQUIPE_VOLTA_MIN` (padrão 60) como sempre foi nas demais.
 */
export function minutosDaVoltaDaClinica(slug: string, env: NodeJS.ProcessEnv = process.env): number | null {
  const regra = regraDaEquipe(slug, env);
  return regra === 'fica' ? null : regra === 'volta-24h' ? VOLTA_24H_MIN : minutosDaVolta(env);
}
/**
 * Saudação e ausência do WhatsApp Business saem sozinhas, no mesmo instante da mensagem do paciente. Folga
 * para o eco chegar ao Kommo; para trás, tolerância de relógio entre a entrada e o eco.
 */
export const RESPOSTA_AUTOMATICA_MS = 20_000;
export const RESPOSTA_AUTOMATICA_ANTES_MS = 5_000;
/** Resposta automática é texto pronto e longo; "Tenho sim." em 6 s é gente. */
export const RESPOSTA_AUTOMATICA_MIN_CARACTERES = 40;
/**
 * Só no WhatsApp BUSINESS: o texto de MODELO do app (saudação/ausência, `ehTextoDeModeloDoApp`) vale como automático até 2 min depois da
 * mensagem do paciente, não só 20 s. Balsas, 09/12/2026: a saudação do app chegou 22–35 s depois (5 cartões); Rio Verde, a ausência, em
 * 1 cartão. Texto qualquer (sem ser de modelo) segue só com os 20 s; e o modelo que chega minutos depois é fala (a pessoa colou à mão).
 */
export const RESPOSTA_DE_MODELO_MS = 120_000;
/**
 * ...e só se o texto é LONGO como o modelo (a saudação de Balsas tem ~190 caracteres, a ausência de Rio Verde ~150): a secretária que responde
 * «Sim! Somos especializados no tratamento de hérnia de disco, pode vir amanhã?» (~75) escreve a mesma frase, mas é gente e pausa.
 * Limite conhecido: quem cola o modelo INTEIRO à mão em até 2 min da mensagem do paciente não pausa.
 */
export const RESPOSTA_DE_MODELO_MIN_CARACTERES = 120;
/**
 * A fala da equipe pelo celular (WhatsApp Business/Lite) só aparece na conversa oficial do Kommo alguns segundos depois de sair, e o turno
 * da Sofia dura ~20 s: a porta e a trava de antes de enviar podem não ver a fala, e a Sofia responde logo DEPOIS dela. Sem esta folga,
 * essa resposta contava como "a Sofia falou depois, a conversa voltou para ela" e liberava as seguintes (Salto, lead 3185496, 17/11:
 * áudio da secretária 16:17, Sofia 16:17:50, 16:18:31 e 16:19:39, nenhuma linha em pausas_da_equipe). Mesma folga do envio da Sofia
 * que aparece no Kommo (`JANELA_DO_ENVIO_MS`). Devolver de verdade (caixinha desmarcada) continua sendo `devolvida`, em `conferirEquipe`.
 */
export const CORRIDA_DA_IA_MS = JANELA_DO_ENVIO_MS;
const MENSAGENS_LIDAS = 40;

type Recorder = { step(args: { kind: 'THINKING' | 'KOMMO_ACTION' | 'COMPLETED' | 'ERROR'; title: string; payload?: unknown }): Promise<void> };

export function estadoDaPausaPelaEquipe(slug: string, env: NodeJS.ProcessEnv = process.env): Estado {
  return estadoDaAutomacao(slug, AUTOMACAO_PAUSA_EQUIPE, env.PAUSA_EQUIPE_SLUGS);
}

// ── parte pura ──────────────────────────────────────────────────────────────────────────────────

/**
 * PURA: a mensagem é a resposta automática do app do celular (saudação, ausência) ou aviso do sistema?
 * Visto em produção: Rio Verde, "⏰Nosso horário de atendimento é de segundas à sexta…" às 23:59, no mesmo
 * minuto da mensagem do paciente; Balsas, "Olá, tudo bem? 😄 Clínica Doutor Hérnia é especializada…".
 * Áudio e texto curto pelo celular são gente.
 *
 * WhatsApp BUSINESS: a regra de sempre — aviso do sistema, ou texto longo até 20 s depois de uma entrada; e, se o texto é de MODELO do app
 * (saudação «…é especializada no tratamento…», ausência «horário de atendimento é…»), até 2 min depois (Balsas e Rio Verde, 09/12/2026).
 * Saudação de modelo do Lite de Olímpia («Seja Bem vindo (a)… Somos especializados no tratamento…», ~1 s depois do paciente): por texto, sem hora;
 * as DUAS marcas são exigidas (só «bem-vindo(a)» é a secretária que assume).
 * WhatsApp LITE (Caxias 3526512 e Petrópolis, 18/11/2026): só pelo TEXTO, sem hora — aviso do sistema (inclui «messageContextInfo») e
 * ausência/saudação ("Agradecemos o seu contato! Nosso atendimento é de segunda a sexta…", 35 em 72 h em Petrópolis). A regra de tempo
 * NÃO vale no Lite: escondia fala humana rápida ("Há quanto tempo ela vem sentindo essas dores ?", "Obrigada pela confirmação…" — 27 em 72 h
 * nas duas contas) e a Sofia seguia falando por cima da secretária.
 */
export function ehRespostaAutomatica(m: MensagemOficial, msgs: readonly MensagemOficial[]): boolean {
  if (m.direcao !== 'saida') return false;
  const texto = m.texto.trim();
  if (AVISO_DO_SISTEMA_BASE.test(texto)) return true;
  if (ehFalaAutomaticaDoLite(m) || ehSaudacaoDeModeloDoLite(m)) return true;
  if (appDoCelular(m.autorNome) !== 'business' || m.anexo || texto.length < RESPOSTA_AUTOMATICA_MIN_CARACTERES) return false;
  const t = m.em.getTime();
  const depoisDaEntradaAte = (limiteMs: number) =>
    msgs.some((p) => {
      if (p.direcao !== 'entrada') return false;
      const d = t - p.em.getTime();
      return d >= -RESPOSTA_AUTOMATICA_ANTES_MS && d <= limiteMs;
    });
  return depoisDaEntradaAte(RESPOSTA_AUTOMATICA_MS) || (texto.length >= RESPOSTA_DE_MODELO_MIN_CARACTERES && ehTextoDeModeloDoApp(texto) && depoisDaEntradaAte(RESPOSTA_DE_MODELO_MS));
}

/** PURA: o que a equipe escreveu de verdade (sem robô e sem resposta automática do app), em ordem. */
export function falasHumanasDaEquipe(msgs: readonly MensagemOficial[]): MensagemOficial[] {
  return msgs
    .filter((m) => m.direcao === 'saida' && m.autor === 'equipe' && !ehRespostaAutomatica(m, msgs))
    .sort((a, b) => a.em.getTime() - b.em.getTime());
}

/** PURA: a primeira fala humana da equipe depois de `desde` (ex.: depois do handoff), ou null. */
export function falaDaEquipeDepoisDe(msgs: readonly MensagemOficial[], desde: Date): MensagemOficial | null {
  return falasHumanasDaEquipe(msgs).find((m) => m.em.getTime() > desde.getTime()) ?? null;
}

export type SemPausa = 'sem_equipe' | 'antiga' | 'ia_falou_depois';
export type DecisaoDaEquipe = { fala: MensagemOficial; motivo: null } | { fala: null; motivo: SemPausa };

/**
 * PURA: a equipe tem a palavra? A última fala humana dela, se veio depois da última mensagem do agente e nas últimas 24 h.
 * (A checagem "desmarcaram a caixinha depois" pede o Kommo e fica em `conferirEquipe`.)
 *
 * WhatsApp LITE (Caxias 3526512 e Petrópolis, 18/11/2026): se a última fala é do app "WhatsApp Lite", ela só pausa por `janelaDoLiteMs`
 * (quem chama passa a janela da volta, `PAUSA_EQUIPE_VOLTA_MIN`, 60 min). A volta solta a conversa 1 h depois da última fala da equipe e NÃO
 * responde a mensagem que ficou; pausar por fala de 2–14 h atrás deixaria o paciente sem ninguém (Petrópolis, 72 h: 8 respostas reais da
 * Sofia à noite). Business, usuário do Kommo e app do Kommo mantêm as 24 h de sempre — por isso o padrão de `janelaDoLiteMs` é a janela
 * de 24 h (função pura, não lê o ambiente).
 * Cutucada: se ela falou DEPOIS da equipe, o paciente que responde a ela continua na conversa da equipe e a janela de 24 h conta a
 * partir da cutucada, para qualquer app (igual a antes).
 */
export function equipeComAPalavra(
  msgs: readonly MensagemOficial[],
  ultimaFalaDaIa: Date | null,
  agora: Date,
  /** A cutucada depois da equipe (não é fala da IA): se veio DEPOIS da fala da equipe, a janela de 24 h conta a partir dela. */
  ultimaCutucada: Date | null = null,
  /** Quanto tempo a fala do app "WhatsApp Lite" ainda pausa (sem cutucada). Padrão: as mesmas 24 h dos demais. */
  janelaDoLiteMs: number = JANELA_DA_EQUIPE_MS,
  /** Quanto tempo a fala da equipe ainda pausa nos demais apps. Padrão: 24 h; a regra «a equipe entrou: a Sofia fica» (equipe-entrou.ts) alonga. */
  janelaMs: number = JANELA_DA_EQUIPE_MS,
): DecisaoDaEquipe {
  const falas = falasHumanasDaEquipe(msgs);
  const fala = falas[falas.length - 1];
  if (!fala) return { fala: null, motivo: 'sem_equipe' };
  const cutucadaDepois = !!ultimaCutucada && ultimaCutucada.getTime() >= fala.em.getTime();
  const retomadaEm = cutucadaDepois ? ultimaCutucada!.getTime() : fala.em.getTime();
  const janela = !cutucadaDepois && appDoCelular(fala.autorNome) === 'lite' ? janelaDoLiteMs : janelaMs;
  if (agora.getTime() - retomadaEm > janela) return { fala: null, motivo: 'antiga' };
  // A Sofia falou DEPOIS da equipe: a conversa voltou para ela — salvo a corrida (resposta que saiu até 3 min depois da fala).
  if (ultimaFalaDaIa && ultimaFalaDaIa.getTime() - fala.em.getTime() > CORRIDA_DA_IA_MS) return { fala: null, motivo: 'ia_falou_depois' };
  return { fala, motivo: null };
}

/** PURA: como a nota chama quem falou ("Melissa", "o celular da clínica (WhatsApp Business)", "a equipe"). */
export function nomeDoAutor(autorNome: string): string {
  const nome = autorNome.trim();
  const app = appDoCelular(nome);
  return !nome ? 'a equipe' : app === 'business' ? 'o celular da clínica (WhatsApp Business)' : app === 'lite' ? 'o celular da clínica (WhatsApp Lite)' : nome;
}

/** PURA: "Melissa em 20/10 10:25" / "o celular da clínica (WhatsApp Business) em 20/10 10:25". */
export function descreverFala(m: Pick<MensagemOficial, 'autorNome' | 'em'>, tz = 'America/Sao_Paulo'): string {
  const quem = nomeDoAutor(m.autorNome);
  let hora: string;
  try {
    hora = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(m.em);
  } catch {
    hora = m.em.toISOString().slice(5, 16);
  }
  return `${quem} em ${hora}`;
}

// ── leitura e ação ──────────────────────────────────────────────────────────────────────────────

export type ResultadoDaPausa = 'marcou' | 'ja_estava' | 'sem_campo';

export interface DepsPausaEquipe {
  agora: () => Date;
  /** Conversa oficial do lead (todas as talks), com a sessão "Doutor Digital" já separada. Lança se não leu. */
  mensagens: (unit: Unit, leadId: number) => Promise<MensagemOficial[]>;
  /** Última mensagem que o agente mandou para o lead (qualquer unidade da mesma conta), ou null. */
  ultimaFalaDaIa: (unit: Unit, leadId: number, desde: Date, opcoes?: { soRespostaDeTurno?: boolean }) => Promise<Date | null>;
  /** Última cutucada depois da equipe (a Sofia retomando o assunto da SDR). NÃO é fala da IA para esta decisão; opcional. */
  ultimaCutucada?: (unit: Unit, leadId: number, desde: Date) => Promise<Date | null>;
  /** Alguém mexeu na caixinha "Pausar IA" desde `desde`? Lança se não deu para perguntar. */
  pausaMexidaDesde: (unit: Unit, leadId: number, desde: Date) => Promise<boolean>;
  /** A caixinha "Pausar IA" está marcada AGORA? Lança se não deu para ler. */
  pausaMarcadaAgora: (unit: Unit, leadId: number) => Promise<boolean>;
  /**
   * O paciente chegou por um CLIQUE NOVO em anúncio depois de `desde` (a fala da equipe)? Só se pergunta na regra `fica` (equipe-entrou.ts). Qualquer falha = false
   * (a conversa fica com a equipe). Opcional: sem ela não há clique novo.
   */
  cliqueNovoDepois?: (unit: Unit, leadId: number, desde: Date, opcoes?: { esperar?: boolean }) => Promise<boolean>;
  /**
   * Marca "Pausar IA", carimba "assumido por humano" e cancela a reativação pendente. Com `fala`, e só quando
   * foi esta chamada que marcou, registra a pausa como da automação — é o que permite a volta em 1 h
   * (pausa-equipe-volta.ts). Pausa que já estava marcada (SDR, widget, `pausar_ia`) nunca é registrada.
   */
  marcarPausa: (unit: Unit, leadId: number, fala?: Pick<MensagemOficial, 'em' | 'autorNome'>) => Promise<ResultadoDaPausa>;
  simular: (unit: Pick<Unit, 'id' | 'slug'>, automacao: string, s: Simulacao) => void;
}

/** Unidades que dividem o cartão (comercial e resgate na mesma conta do Kommo). */
async function unidadesDaConta(unit: Pick<Unit, 'id' | 'kommoSubdomain'>): Promise<string[]> {
  if (!unit.kommoSubdomain) return [unit.id];
  const ids = (await prisma.unit.findMany({ where: { kommoSubdomain: unit.kommoSubdomain }, select: { id: true } })).map((u) => u.id);
  return ids.length ? ids : [unit.id];
}

/** Gente assumiu: o handoff que a Sofia fez não deve mais ser reaberto pela reativação de 30 min. */
export async function cancelarReativacao(unit: Unit, leadId: number): Promise<void> {
  try {
    await prisma.conversation.updateMany({
      where: { unitId: { in: await unidadesDaConta(unit) }, leadId: String(leadId), handoffAt: { not: null } },
      data: { handoffAt: null },
    });
  } catch (err) {
    logger.warn({ err: String(err), unit: unit.slug, leadId }, 'pausa-equipe: não consegui cancelar a reativação (segue)');
  }
}

async function marcarPausaPadrao(unit: Unit, leadId: number, fala?: Pick<MensagemOficial, 'em' | 'autorNome'>): Promise<ResultadoDaPausa> {
  await cancelarReativacao(unit, leadId);
  if (!unit.kommoPausedFieldId) return 'sem_campo';
  const kommo = createKommoClient(unit);
  if (await kommo.isLeadFieldChecked(leadId, unit.kommoPausedFieldId)) return 'ja_estava';
  await kommo.setLeadFieldFlag(leadId, unit.kommoPausedFieldId, true);
  if (fala) await registrarPausaDaEquipe(unit, leadId, fala);
  // Bloco DIGITAL: assumido por humano = Sim, status = Respondendo (o mesmo da auto-pausa antiga do webhook).
  void carimbarHumanoAssumiu(unit, kommo, leadId);
  return 'marcou';
}

export const DEPS_PAUSA_EQUIPE_PADRAO: DepsPausaEquipe = {
  agora: () => new Date(),
  mensagens: (unit, leadId) => mensagensOficiaisDaUnidade(unit, createKommoClient(unit), leadId, MENSAGENS_LIDAS),
  ultimaFalaDaIa: async (unit, leadId, desde, opcoes) => (await enviosDaSofia(unit, leadId, desde, opcoes))[0] ?? null,
  ultimaCutucada: ultimaCutucadaDoLead,
  pausaMexidaDesde: async (unit, leadId, desde) =>
    unit.kommoPausedFieldId
      ? createKommoClient(unit).campoMudouDesde(leadId, unit.kommoPausedFieldId, Math.floor(desde.getTime() / 1000))
      : false,
  pausaMarcadaAgora: async (unit, leadId) =>
    unit.kommoPausedFieldId ? createKommoClient(unit).isLeadFieldChecked(leadId, unit.kommoPausedFieldId) : false,
  marcarPausa: marcarPausaPadrao,
  cliqueNovoDepois: (unit, leadId, desde, opcoes) => cliqueNovoDoRastreio(unit, leadId, desde, opcoes),
  simular: registrarSimulacao,
};

export interface LeituraDaEquipe {
  msgs: MensagemOficial[];
  fala: MensagemOficial | null;
  motivo: SemPausa | 'devolvida' | 'clique_novo' | 'nao_conferi' | null;
}

/**
 * Lê a conversa oficial (ou usa a já lida) e decide se a equipe tem a palavra. Lança só se não conseguiu
 * ler a conversa nem o banco — quem chama segue como antes (a Sofia responde).
 */
export async function conferirEquipe(
  unit: Unit,
  leadId: number,
  deps: DepsPausaEquipe = DEPS_PAUSA_EQUIPE_PADRAO,
  msgsJaLidas?: MensagemOficial[],
  opcoes: {
    /**
     * Vale a regra DA CLÍNICA (`regraDaEquipe`, equipe-entrou.ts): a porta e a trava de antes de enviar passam `true`. Quem só pergunta «a equipe está na conversa?» para OUTRA
     * decisão (reabrir «Perdido», recuperar turnos perdidos) segue com a janela de sempre (24 h) — a regra é sobre quando a SOFIA volta a falar numa conversa pausada, e essas decisões
     * rodam também onde `pausa-equipe` está em «só no papel» ou desligada, onde alongar a janela mudaria o que elas fazem sem a pausa existir.
     */
    regraDaClinica?: boolean;
    /** A PORTA espera o rastreio (o clique chega até ~20 s depois da mensagem); a trava de antes de enviar e os demais não esperam. */
    esperarClique?: boolean;
  } = {},
): Promise<LeituraDaEquipe> {
  const msgs = msgsJaLidas ?? (await deps.mensagens(unit, leadId));
  const agora = deps.agora();
  // A regra DA CLÍNICA (equipe-entrou.ts): `fica` = a fala da equipe vale por muito mais que 24 h (até alguém desmarcar); `volta-24h` = o Lite também vale 24 h.
  const regra = opcoes.regraDaClinica ? regraDaEquipe(unit.slug) : 'hoje';
  const janelaMs = regra === 'fica' ? JANELA_DA_EQUIPE_QUE_FICA_MS : JANELA_DA_EQUIPE_MS;
  const janelaDoLiteMs = (regra === 'fica' ? janelaMs / 60_000 : regra === 'volta-24h' ? VOLTA_24H_MIN : minutosDaVolta()) * 60_000;
  // Na regra `fica` a janela é de meses: só a Sofia CONVERSANDO (resposta de turno) devolve a conversa a ela. Follow-up, lembrete, confirmação de véspera, boas-vindas e reativação são
  // robôs que falam sozinhos e NÃO provam que a equipe largou o paciente (antes, a janela de 24 h escondia isso).
  const ultimaIa = await deps.ultimaFalaDaIa(unit, leadId, new Date(agora.getTime() - janelaMs - 3600_000), regra === 'fica' ? { soRespostaDeTurno: true } : undefined);
  const ultimaCutucada = deps.ultimaCutucada ? await deps.ultimaCutucada(unit, leadId, new Date(agora.getTime() - janelaMs - 3600_000)).catch(() => null) : null;
  const d = equipeComAPalavra(msgs, ultimaIa, agora, ultimaCutucada, janelaDoLiteMs, janelaMs);
  if (!d.fala) return { msgs, fala: null, motivo: d.motivo };
  // DEVOLVIDA À SOFIA: "Pausar IA" mudou depois da fala E está desmarcada agora — então houve um desmarcar
  // depois dela (a SDR, a reativação, o fim da pausa com data). Mudou mas está marcada (a própria pausa da
  // Sofia, a nossa auto-pausa) não devolve nada. Sem resposta do Kommo, o lado de antes: a Sofia responde.
  const devolvida = await (async () => {
    if (!(await deps.pausaMexidaDesde(unit, leadId, d.fala.em))) return false;
    return !(await deps.pausaMarcadaAgora(unit, leadId));
  })().catch((err) => {
    logger.warn({ err: String(err), unit: unit.slug, leadId }, 'pausa-equipe: não consegui ler a caixinha "Pausar IA" (segue sem pausar)');
    return null;
  });
  if (devolvida === null) return { msgs, fala: null, motivo: 'nao_conferi' };
  if (devolvida) return { msgs, fala: null, motivo: 'devolvida' };
  // Regra `fica`: o paciente voltou por um anúncio NOVO depois da fala da equipe — a Sofia atende (e a caixinha, se marcada, é desmarcada pelo portão do webhook).
  // Falha/sem rastreio = a conversa fica com a equipe.
  if (regra === 'fica' && deps.cliqueNovoDepois && (await deps.cliqueNovoDepois(unit, leadId, d.fala.em, { esperar: opcoes.esperarClique }).catch(() => false))) {
    return { msgs, fala: null, motivo: 'clique_novo' };
  }
  return { msgs, fala: d.fala, motivo: null };
}

/**
 * A PORTA, antes de gerar a resposta. `pausou` = a Sofia não responde este turno. `msgs` volta para o
 * bloco <conversa_oficial> reaproveitar a leitura (null = não leu, o bloco lê sozinho).
 */
export async function portaDaEquipe(
  /** `esperarClique: false` = o chamador responde ao Kommo na hora (Salesbot) e não pode dormir 10 s esperando o n8n. Padrão: espera. */
  args: { unit: Unit; leadId: number; recorder?: Recorder; esperarClique?: boolean },
  deps: DepsPausaEquipe = DEPS_PAUSA_EQUIPE_PADRAO,
): Promise<{ pausou: boolean; msgs: MensagemOficial[] | null }> {
  const { unit, leadId, recorder } = args;
  const estado = estadoDaPausaPelaEquipe(unit.slug);
  if (estado === 'desligado') return { pausou: false, msgs: null };
  let leitura: LeituraDaEquipe;
  try {
    leitura = await conferirEquipe(unit, leadId, deps, undefined, { regraDaClinica: true, esperarClique: args.esperarClique !== false });
  } catch (err) {
    logger.warn({ err: String(err), unit: unit.slug, leadId }, 'pausa-equipe: não li a conversa oficial (segue sem pausar)');
    return { pausou: false, msgs: null };
  }
  if (!leitura.fala) return { pausou: false, msgs: leitura.msgs };
  const quem = descreverFala(leitura.fala, unit.spineTimezone ?? 'America/Sao_Paulo');

  if (estado === 'seco') {
    deps.simular(unit, AUTOMACAO_PAUSA_EQUIPE, {
      leadId,
      acao: 'gravaria',
      alvo: 'Pausar IA',
      valor: 'Sim',
      motivo: `a equipe falou com o paciente (${quem}) e a Sofia ia responder por cima`,
    });
    await recorder?.step({
      kind: 'THINKING',
      title: `📝 Só no papel: a equipe falou (${quem}) — com a chave ligada, a Sofia pausaria e não responderia`,
      payload: { leadId, fala: { em: leitura.fala.em, autor: leitura.fala.autorNome, texto: leitura.fala.texto.slice(0, 120) } },
    });
    return { pausou: false, msgs: leitura.msgs };
  }

  const resultado = await deps.marcarPausa(unit, leadId, leitura.fala).catch((err) => {
    logger.warn({ err: String(err), unit: unit.slug, leadId }, 'pausa-equipe: falha ao marcar "Pausar IA" (este turno fica calado mesmo assim)');
    return 'falhou' as const;
  });
  logger.info({ unit: unit.slug, leadId, resultado, autor: leitura.fala.autorNome }, 'IA auto-pausada: a equipe falou com o paciente (rota oficial)');
  await recorder?.step({
    kind: 'KOMMO_ACTION',
    title:
      resultado === 'marcou'
        ? `⏸ A equipe falou com o paciente (${quem}) — "Pausar IA" marcado, a Sofia não responde por cima`
        : `⏸ A equipe falou com o paciente (${quem}) — a Sofia não responde por cima (${resultado === 'sem_campo' ? 'unidade sem a caixinha "Pausar IA"' : resultado === 'ja_estava' ? '"Pausar IA" já estava marcado' : 'não consegui marcar "Pausar IA"'})`,
    payload: { leadId, resultado, fala: { em: leitura.fala.em, autor: leitura.fala.autorNome, texto: leitura.fala.texto.slice(0, 120) } },
  });
  return { pausou: true, msgs: leitura.msgs };
}

export interface DepsAntesDeEnviar extends DepsPausaEquipe {
  /** Pausa da unidade lida AGORA do banco (o objeto `unit` do turno é de antes do modelo pensar). */
  unidadeEmPausa: (unit: Unit) => Promise<boolean>;
  pausaComData: (unit: Unit, leadId: number) => Promise<boolean>;
  caixinhaMarcada: (unit: Unit, leadId: number) => Promise<boolean>;
  pausouSozinha: (unit: Unit, leadId: number, desde: number) => boolean;
  anotar: (unit: Unit, leadId: number, texto: string) => Promise<void>;
  /**
   * A unidade pede que o handoff seja CALADO: quando a própria Sofia passa o atendimento para a equipe, o
   * paciente não recebe aviso nenhum (Salto, 17/11: "o paciente deve achar que fala direto com a secretária").
   */
  handoffCalado: (unit: Unit) => boolean;
  /** A pausa da própria Sofia neste turno foi um handoff COMUM (não sinal de alerta, não teto, não candidato)? */
  handoffDaSofia: (unit: Unit, leadId: number, desde: number) => boolean;
  /**
   * Essa pausa de handoff foi porque a IA NÃO conseguiu responder (chave `erro-passa-a-equipe`)? Então a nota do handoff calado diz o que
   * houve (a IA não respondeu e o paciente está sem resposta), em vez de «a Sofia tinha uma resposta pronta». Opcional.
   */
  pausaPorFalhaDaIa?: (unit: Unit, leadId: number, desde: number) => boolean;
  /**
   * Chamado na passagem calada por falha da IA, DEPOIS de gravar a nota: toca o grupo da recepção (chave `erro-passa-a-equipe-avisa-grupo`, que decide
   * sozinha se manda, só simula ou não faz nada). Nunca é esperado e qualquer erro dele é só log. Opcional.
   */
  avisarGrupoDaFalha?: (a: { unit: Unit; leadId: number }) => Promise<unknown>;
}

/** A chave `handoff-calado` da unidade (desligada quando vazia). */
export function handoffCaladoNaUnidade(unit: Pick<Unit, 'slug'>): boolean {
  return automacaoLigada(unit.slug, 'handoff-calado', process.env.HANDOFF_CALADO_SLUGS);
}

/** Resposta que fala de urgência (pronto-socorro, UPA, hospital, SAMU, 192, emergência): o handoff calado nunca a cala. */
const RESPOSTA_DE_URGENCIA = /pronto[\s-]?socorro|\bupa\b|\bhospital\b|\bsamu\b|\b192\b|\bemerg[eê]ncia\b/i;

/** O motivo do descarte pelo handoff calado — o webhook o reconhece para mover a etapa do handoff mesmo assim. */
export const MOTIVO_HANDOFF_CALADO = 'a Sofia passou o atendimento para a equipe e esta unidade pede que o paciente não seja avisado';

/** O que a equipe lê no cartão quando a passagem calada foi por a IA não ter respondido: o paciente ficou sem resposta e ninguém o avisou. */
export const NOTA_DA_FALHA_CALADA =
  '⏸ A IA não conseguiu responder agora (falha técnica) e a conversa foi passada à equipe. Esta unidade pede que o paciente NÃO seja avisado da passagem: ' +
  'ele está SEM resposta à última mensagem e não recebeu nenhum aviso. Responda por aqui.';

export const DEPS_ANTES_DE_ENVIAR_PADRAO: DepsAntesDeEnviar = {
  ...DEPS_PAUSA_EQUIPE_PADRAO,
  unidadeEmPausa: async (unit) => {
    try {
      const u = await prisma.unit.findUnique({ where: { id: unit.id }, select: { pausaDesde: true, pausaAte: true } });
      return !!u && emPausa(u);
    } catch {
      return false;
    }
  },
  pausaComData: (unit, leadId) => leadPausadoPorJanela(unit.id, leadId),
  caixinhaMarcada: (unit, leadId) => isLeadPaused(unit, leadId),
  pausouSozinha: pausouSozinhaDesde,
  anotar: async (unit, leadId, texto) => {
    await createKommoClient(unit).addLeadNote(leadId, texto);
  },
  handoffCalado: handoffCaladoNaUnidade,
  handoffDaSofia: handoffDaSofiaDesde,
  pausaPorFalhaDaIa: pausaPorFalhaDaIaDesde,
  avisarGrupoDaFalha: (a) => avisarGrupoDaFalha(a),
};

/**
 * A TRAVA de antes de ENVIAR. O modelo leva em média ~20 s; nesse meio-tempo a equipe pode ter marcado
 * "Pausar IA", pausado pelo widget, a recepção pode ter pausado a unidade, ou a SDR pode ter escrito pelo
 * celular. Devolve o motivo para NÃO enviar (e já deixa nota no cartão com o texto que não saiu), ou null.
 *
 * Pausa que a própria Sofia fez neste turno (`pausar_ia`, teto de gasto) não trava: o aviso ao paciente
 * tem de sair. Falha em qualquer leitura = não trava (o comportamento de antes).
 */
export async function travaAntesDeEnviar(
  args: {
    unit: Unit;
    leadId: number;
    inicioDoTurno: number;
    resposta: string;
    marcouConsulta?: boolean;
    /** O turno remarcou ou cancelou a consulta (só para o handoff calado não calar a confirmação). */
    mexeuNaAgenda?: boolean;
    recorder?: Recorder;
  },
  deps: DepsAntesDeEnviar = DEPS_ANTES_DE_ENVIAR_PADRAO,
): Promise<string | null> {
  const { unit, leadId, inicioDoTurno, resposta, recorder } = args;
  const propria = deps.pausouSozinha(unit, leadId, inicioDoTurno);
  let motivo: string | null = null;

  if (!propria && (await deps.unidadeEmPausa(unit))) {
    motivo = 'a IA da unidade foi pausada enquanto a Sofia respondia';
  } else if (await deps.pausaComData(unit, leadId).catch(() => false)) {
    motivo = 'a Sofia foi pausada neste cartão (pausa com data) enquanto respondia';
  } else if (!propria && (await deps.caixinhaMarcada(unit, leadId).catch(() => false))) {
    motivo = '"Pausar IA" foi marcado no cartão enquanto a Sofia respondia';
  } else {
    const estado = estadoDaPausaPelaEquipe(unit.slug);
    if (estado !== 'desligado') {
      const leitura = await conferirEquipe(unit, leadId, deps, undefined, { regraDaClinica: true }).catch((err) => {
        logger.warn({ err: String(err), unit: unit.slug, leadId }, 'pausa-equipe: não reli a conversa antes de enviar (segue)');
        return null;
      });
      const fala = leitura?.fala ?? null;
      if (fala) {
        const quem = descreverFala(fala, unit.spineTimezone ?? 'America/Sao_Paulo');
        if (estado === 'ligado') {
          const r = await deps.marcarPausa(unit, leadId, fala).catch(() => 'falhou');
          logger.info({ unit: unit.slug, leadId, resultado: r }, 'IA auto-pausada antes de enviar: a equipe falou com o paciente (rota oficial)');
          motivo = `a equipe falou com o paciente (${quem}) enquanto a Sofia respondia`;
        } else if (fala.em.getTime() >= inicioDoTurno) {
          // seco: a fala de antes do turno já foi registrada na porta; aqui só a que chegou durante o turno
          deps.simular(unit, AUTOMACAO_PAUSA_EQUIPE, {
            leadId,
            acao: 'gravaria',
            alvo: 'Pausar IA',
            valor: 'Sim',
            motivo: `a equipe falou (${quem}) enquanto a Sofia pensava — a resposta seria descartada`,
          });
          await recorder?.step({
            kind: 'THINKING',
            title: `📝 Só no papel: a equipe falou (${quem}) enquanto a Sofia pensava — com a chave ligada, esta resposta seria descartada`,
            payload: { leadId, resposta },
          });
        }
      }
    }
  }

  // Por último, para não esconder a pausa da equipe/recepção: a Sofia passou para a equipe neste turno (handoff
  // COMUM) e a unidade quer o handoff SEM aviso ao paciente. Nunca cala: sinal de alerta (regra de 26/10 vale mais
  // que a unidade), teto de gasto, candidato a vaga e turno em que ela MARCOU consulta.
  // Também nunca cala: turno que remarcou/cancelou (mexeuNaAgenda) e resposta que fala de pronto-socorro/UPA/hospital/
  // SAMU/emergência (alerta que o modelo esqueceu de marcar — "pode ir, a equipe já foi avisada" tem de sair).
  const porFalhaDaIa = deps.pausaPorFalhaDaIa?.(unit, leadId, inicioDoTurno) ?? false;
  if (
    !motivo &&
    !args.marcouConsulta &&
    !args.mexeuNaAgenda &&
    !citaProntoSocorro(resposta) &&
    !RESPOSTA_DE_URGENCIA.test(resposta) &&
    deps.handoffDaSofia(unit, leadId, inicioDoTurno) &&
    deps.handoffCalado(unit)
  ) {
    motivo = MOTIVO_HANDOFF_CALADO;
  }

  if (!motivo) return null;
  logger.info({ unit: unit.slug, leadId, motivo }, 'resposta descartada: o cartão foi pausado enquanto a Sofia pensava');
  await recorder?.step({
    kind: 'THINKING',
    title: `⏸ Resposta descartada antes de enviar — ${motivo}`,
    payload: { leadId, motivo, resposta },
  });
  const passagemCaladaPorFalha = motivo === MOTIVO_HANDOFF_CALADO && porFalhaDaIa;
  const nota = passagemCaladaPorFalha
    ? NOTA_DA_FALHA_CALADA
    : `⏸ A Sofia tinha uma resposta pronta e NÃO enviou: ${motivo}.` +
      (args.marcouConsulta ? ' ATENÇÃO: neste turno ela MARCOU consulta — confira a agenda antes de marcar de novo.' : '') +
      ` O que ela ia dizer: "${resposta.trim().slice(0, 300)}"`;
  let anotou = true;
  await deps.anotar(unit, leadId, nota).catch((err) => {
    anotou = false;
    logger.warn({ err: String(err), unit: unit.slug, leadId }, 'pausa-equipe: não consegui anotar a resposta descartada (segue)');
  });
  // Passagem calada por falha da IA: a nota fica no cartão, mas nota não toca o celular de ninguém — o grupo da recepção é chamado (se a chave estiver
  // ligada). Depois da nota, sem esperar, e erro aqui nunca chega ao turno. Mesmo se a nota não pôde ser gravada: o alerta é então o único toque.
  if (passagemCaladaPorFalha) chamarOGrupo(deps, unit, leadId);
  // Passagem calada por falha da IA: a nota é o ÚNICO aviso (o paciente fica sem a frase). Sem ela, a frase sai — melhor o paciente saber que a
  // conversa foi para a equipe do que ficar sem nada e sem ninguém sabendo. (Handoff calado comum: segue como sempre, calado mesmo sem nota.)
  if (passagemCaladaPorFalha && !anotou) {
    await recorder?.step({
      kind: 'THINKING',
      title: '⚠ A nota à equipe não foi gravada: a frase de passagem sai mesmo com o handoff calado (senão ninguém ficaria sabendo)',
      payload: { leadId },
    });
    return null;
  }
  return motivo;
}

/** Dispara o alerta ao grupo sem esperá-lo: o turno não atrasa e uma falha dele (síncrona ou não) vira só log. */
function chamarOGrupo(deps: DepsAntesDeEnviar, unit: Unit, leadId: number): void {
  const falhou = (err: unknown) => logger.warn({ err: String(err), unit: unit.slug, leadId }, 'pausa-equipe: o alerta ao grupo da recepção falhou (o turno e a nota seguem)');
  try {
    void Promise.resolve(deps.avisarGrupoDaFalha?.({ unit, leadId })).catch(falhou);
  } catch (err) {
    falhou(err);
  }
}

/**
 * Para a REATIVAÇÃO de 30 min: a equipe falou com o paciente depois do handoff? (rota oficial, pega o
 * celular.) Não liga para a chave — reabrir a conversa no meio do atendimento humano é o que a reativação
 * nunca quis fazer. Falha na leitura = null (segue como antes; Parauapebas e Imperatriz recebem 403).
 */
export async function falaDaEquipeDesde(
  unit: Unit,
  leadId: number,
  desde: Date,
  deps: Pick<DepsPausaEquipe, 'mensagens'> = DEPS_PAUSA_EQUIPE_PADRAO,
): Promise<MensagemOficial | null> {
  try {
    return falaDaEquipeDepoisDe(await deps.mensagens(unit, leadId), desde);
  } catch (err) {
    logger.warn({ err: String(err), unit: unit.slug, leadId }, 'reativação: não li a conversa oficial (segue como antes)');
    return null;
  }
}
