/**
 * O SINO de avisos do CRM (PR B, 17/12/2026) — as regras, SEM banco, SEM rede e SEM relógio próprio (tudo entra por parâmetro, para o teste).
 *
 * O que vira aviso (só o que o CRM já sabe; nada é enviado a paciente nem ao WhatsApp):
 *   1. mensagem NÃO ENVIADA: a última mensagem da conversa é nossa e falhou (status «failed»), ou (caixa oficial) está há mais de 5 min sem confirmação de entrega.
 *      O texto é o motivo traduzido (`falha-envio-motivo.ts`, a mesma tabela da caixinha do «!»).
 *   2. paciente ESPERANDO: conversa aberta, desde 5 min até 24 h sem ninguém responder (`waiting_since` do Chatwoot). Grupo não conta; fora do expediente não avisa.
 *   3. SOFIA PASSOU: conversa aberta com a etiqueta `esperando-humano` (ou a etapa «Esperando humano») e movimento nos últimos 30 min; uma vez por conversa por dia.
 *   4. LEAD NOVO de anúncio: etiqueta `anuncio`, conversa criada há até 30 min.
 *   5. RETOMAR HOJE: o atributo `retomar_em` é a data de hoje (no fuso da unidade), a partir das 07h.
 *
 * As janelas (24 h, 30 min) existem porque a varredura não tem memória: sem elas, na 1ª rodada depois de um deploy todo o passado viraria aviso (medido em 17/12: 18 conversas
 * esperando há mais de 5 min na conta 1, só 1 delas há menos de 24 h; 107 de 146 abertas com `ia-pausada`).
 *
 * EXPEDIENTE: 07h–20h no fuso da unidade. Os campos `businessHours*` da unidade NÃO servem aqui: eles dizem quando a IA cobre (e na Caxias e Petrópolis o sentido é o inverso).
 */
import { motivoDaFalha } from './falha-envio-motivo.js';
import { semFalaDoPaciente } from './chatwoot-lembrete-marca.js';

export const TIPOS_DE_AVISO = ['nao_enviada', 'esperando', 'sofia_passou', 'lead_anuncio', 'retomar_hoje'] as const;
export type TipoDeAviso = (typeof TIPOS_DE_AVISO)[number] | (string & {});
export type GrupoDeAviso = 'pacientes' | 'agenda' | 'sistema';
export type AlcanceDoAviso = 'equipe' | 'gerencia' | 'dd';

/** O que a varredura quer gravar. `chave` é única por conta: o mesmo fato nunca vira dois avisos. */
export interface NovoAviso {
  tipo: TipoDeAviso;
  grupo: GrupoDeAviso;
  alcance: AlcanceDoAviso;
  urgente: boolean;
  titulo: string;
  texto: string;
  contatoNome: string | null;
  caixaId: number | null;
  conversaId: number | null;
  atribuidoId: number | null;
  chave: string;
  ocorridoEm: Date;
}

export const ESPERANDO_MIN_MS = 5 * 60_000;
export const ESPERANDO_MAX_MS = 24 * 3_600_000;
export const SOFIA_JANELA_MS = 30 * 60_000;
export const LEAD_JANELA_MS = 30 * 60_000;
export const NAO_SAIU_SEM_CONFIRMACAO_MS = 5 * 60_000;
export const NAO_SAIU_MAX_MS = 24 * 3_600_000;
export const EXPEDIENTE_INICIO = 7;
export const EXPEDIENTE_FIM = 20;

export interface MensagemVarrida {
  id: number;
  /** 0 = do paciente · 1 = nossa · 2 = atividade · 3 = modelo */
  tipo: number;
  privada: boolean;
  falhou: boolean;
  semConfirmacao: boolean;
  criadaEmSeg: number;
  erro: string | null;
}

export interface ConversaVarrida {
  id: number;
  caixaId: number | null;
  status: string;
  canal: string | null;
  criadaEmSeg: number;
  atividadeEmSeg: number;
  esperandoDesdeSeg: number | null;
  etiquetas: string[];
  etapa: string;
  retomarEm: string;
  atribuidoId: number | null;
  contatoNome: string | null;
  ehGrupo: boolean;
  ultima: MensagemVarrida | null;
}

const num = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const txt = (v: unknown, max = 200): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Uma conversa do `GET conversations` do Chatwoot 4.19 na forma que as regras usam. `null` = payload que não é conversa. */
export function lerConversa(raw: unknown): ConversaVarrida | null {
  const c = raw as Record<string, any> | null;
  const id = Number(c?.id);
  if (!c || !Number.isInteger(id) || id <= 0) return null;
  const m = (c.last_non_activity_message ?? (Array.isArray(c.messages) ? c.messages[c.messages.length - 1] : null)) as Record<string, any> | null;
  let ca = m?.content_attributes;
  if (typeof ca === 'string') {
    try {
      ca = JSON.parse(ca);
    } catch {
      ca = null;
    }
  }
  const status = m?.status;
  const falhou = status === 'failed' || status === 3;
  const idMsg = Number(m?.id);
  const ultima: MensagemVarrida | null =
    m && Number.isInteger(idMsg) && idMsg > 0
      ? {
          id: idMsg,
          tipo: Number(m.message_type),
          privada: m.private === true || m.private === 'true',
          falhou,
          semConfirmacao: !falhou && (m.source_id === null || m.source_id === undefined || String(m.source_id) === ''),
          criadaEmSeg: Number(m.created_at) || 0,
          erro: typeof ca?.external_error === 'string' ? ca.external_error : null,
        }
      : null;
  const attrs = (c.custom_attributes && typeof c.custom_attributes === 'object' ? c.custom_attributes : {}) as Record<string, unknown>;
  const sender = (c.meta?.sender ?? {}) as Record<string, any>;
  const ident = txt(sender.identifier, 120);
  return {
    id,
    caixaId: num(c.inbox_id),
    status: txt(c.status, 20),
    canal: txt(c.meta?.channel, 60) || null,
    criadaEmSeg: Number(c.created_at) || 0,
    atividadeEmSeg: Number(c.last_activity_at ?? c.timestamp) || 0,
    // conversa aberta pelo lembrete de consulta (etiqueta `lembrete-consulta`) em que o paciente ainda não falou: o `waiting_since` da criação não é paciente esperando
    esperandoDesdeSeg: semFalaDoPaciente(c.labels) ? null : num(c.waiting_since),
    etiquetas: Array.isArray(c.labels) ? c.labels.map((l: unknown) => String(l)) : [],
    etapa: txt(attrs.etapa, 60),
    retomarEm: txt(attrs.retomar_em, 10),
    atribuidoId: num(c.meta?.assignee?.id),
    contatoNome: txt(sender.name, 80) || null,
    ehGrupo: ident.endsWith('@g.us') || sender.additional_attributes?.type === 'group',
    ultima,
  };
}

/** A hora e o dia (AAAA-MM-DD) no fuso. Fuso inválido cai no de Brasília. */
export function relogioNoFuso(agoraMs: number, fuso: string): { hora: number; dia: string } {
  const tz = (() => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: fuso });
      return fuso;
    } catch {
      return 'America/Sao_Paulo';
    }
  })();
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false }).formatToParts(new Date(agoraMs));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return { hora: Number(g('hour')) % 24, dia: `${g('year')}-${g('month')}-${g('day')}` };
}

export const dentroDoExpediente = (agoraMs: number, fuso: string): boolean => {
  const h = relogioNoFuso(agoraMs, fuso).hora;
  return h >= EXPEDIENTE_INICIO && h < EXPEDIENTE_FIM;
};

/** Só a primeira frase do motivo (o aviso é curto; o detalhe completo está na caixinha da própria mensagem). */
export function primeiraFrase(t: string): string {
  const m = /^[\s\S]*?[.!?](?=\s|$)/.exec(t.trim());
  return (m ? m[0] : t).slice(0, 240);
}

/** Os avisos que ESTA conversa gera agora. Pura: `agoraMs`, `fuso` e `oficial` vêm de fora. */
export function detectar(c: ConversaVarrida, contaId: number, agoraMs: number, fuso: string): NovoAviso[] {
  if (c.status !== 'open' || c.ehGrupo) return [];
  const base = { contatoNome: c.contatoNome, caixaId: c.caixaId, conversaId: c.id, atribuidoId: c.atribuidoId, alcance: 'equipe' as const };
  const k = (tipo: string, ...partes: Array<string | number>) => [tipo, c.id, ...partes].join(':');
  const saida: NovoAviso[] = [];
  const agoraSeg = agoraMs / 1000;

  // 1) mensagem que não saiu: só a ÚLTIMA mensagem nossa da conversa (a mais velha que falhou e já foi seguida de outra não vale um alarme)
  const u = c.ultima;
  if (u && u.tipo === 1 && !u.privada && u.criadaEmSeg > 0 && agoraSeg - u.criadaEmSeg <= NAO_SAIU_MAX_MS / 1000) {
    const oficial = c.canal === 'Channel::Whatsapp';
    const sem = !u.falhou && oficial && u.semConfirmacao && agoraSeg - u.criadaEmSeg > NAO_SAIU_SEM_CONFIRMACAO_MS / 1000;
    if (u.falhou || sem) {
      saida.push({ ...base, tipo: 'nao_enviada', grupo: 'pacientes', urgente: u.falhou, titulo: u.falhou ? 'Mensagem não enviada' : 'Mensagem sem confirmação de entrega', texto: primeiraFrase(motivoDaFalha(u.erro ?? '', u.falhou).porque), chave: k('nao_enviada', u.id, u.falhou ? 'falhou' : 'sem_confirmacao'), ocorridoEm: new Date(u.criadaEmSeg * 1000) });
    }
  }

  // 2) paciente esperando (5 min a 24 h), só no expediente
  if (c.esperandoDesdeSeg) {
    const ms = agoraMs - c.esperandoDesdeSeg * 1000;
    if (ms >= ESPERANDO_MIN_MS && ms <= ESPERANDO_MAX_MS && dentroDoExpediente(agoraMs, fuso)) {
      saida.push({ ...base, tipo: 'esperando', grupo: 'pacientes', urgente: true, titulo: 'Paciente esperando resposta', texto: 'Escreveu e ninguém respondeu ainda.', chave: k('esperando', c.esperandoDesdeSeg), ocorridoEm: new Date(c.esperandoDesdeSeg * 1000) });
    }
  }

  // 3) Sofia passou (uma por conversa por dia)
  const passou = c.etiquetas.includes('esperando-humano') || c.etapa === 'Esperando humano';
  if (passou && c.atividadeEmSeg > 0 && agoraMs - c.atividadeEmSeg * 1000 <= SOFIA_JANELA_MS) {
    saida.push({
      ...base, tipo: 'sofia_passou', grupo: 'pacientes', urgente: true,
      // título neutro: o mesmo aviso é visto pela atendente, pela gerente e pela Doutor Digital
      titulo: 'Sofia passou para a equipe',
      texto: 'A conversa está esperando uma pessoa da equipe.',
      chave: k('sofia_passou', relogioNoFuso(agoraMs, fuso).dia), ocorridoEm: new Date(c.atividadeEmSeg * 1000),
    });
  }

  // 4) lead novo de anúncio
  if (c.etiquetas.includes('anuncio') && c.criadaEmSeg > 0 && agoraMs - c.criadaEmSeg * 1000 <= LEAD_JANELA_MS) {
    saida.push({ ...base, tipo: 'lead_anuncio', grupo: 'pacientes', urgente: false, titulo: 'Lead novo de anúncio', texto: 'Chegou por um anúncio.', chave: k('lead_anuncio'), ocorridoEm: new Date(c.criadaEmSeg * 1000) });
  }

  // 5) retomar hoje (a partir das 07h)
  const rel = relogioNoFuso(agoraMs, fuso);
  if (c.retomarEm && c.retomarEm === rel.dia && rel.hora >= EXPEDIENTE_INICIO) {
    saida.push({ ...base, tipo: 'retomar_hoje', grupo: 'agenda', urgente: false, titulo: 'Retomar hoje', texto: 'Esta conversa está marcada para ser retomada hoje.', chave: k('retomar_hoje', rel.dia), ocorridoEm: new Date(agoraMs) });
  }
  return saida;
}

// ── quem vê o quê ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type Papel = 'atendente' | 'gerente' | 'dd';
export interface QuemVe {
  papel: Papel;
  /** id da pessoa no Chatwoot */
  usuarioId: number;
  /** as caixas que ELA vê (só importa para a atendente) */
  caixas: readonly number[];
}

/** O papel de quem está logado: Doutor Digital (e-mail na lista do servidor), gerente (administrador da conta) ou atendente. */
export function papelDe(p: { papel?: string | null; email?: string | null }, ddEmails: readonly string[]): Papel {
  const email = (p.email ?? '').trim().toLowerCase();
  if (email && ddEmails.includes(email)) return 'dd';
  return p.papel === 'administrator' ? 'gerente' : 'atendente';
}

/** `CRM_AVISOS_DD_EMAILS`: e-mails (em minúsculas) da Doutor Digital, separados por vírgula. Vazio/ausente = ninguém. */
export function ddEmails(env: NodeJS.ProcessEnv = process.env): string[] {
  return [...new Set(String(env.CRM_AVISOS_DD_EMAILS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter((s) => /^[^\s@]+@[^\s@]+$/.test(s)))];
}

/** `CRM_AVISOS_CONTAS`: as contas do Chatwoot com o sino ligado. Vazio/ausente (padrão) = desligado em todas (nenhuma varredura, nenhuma rota, nenhum byte no menu.js). */
export function contasDoSino(env: NodeJS.ProcessEnv = process.env): number[] {
  return [...new Set(String(env.CRM_AVISOS_CONTAS ?? '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
}

export const DIAS_NA_LISTA = 7;

/** O `where` do Prisma: o que esta pessoa vê, nesta conta, nos últimos 7 dias. */
export function filtroDeVisibilidade(contaId: number, q: QuemVe, agoraMs: number): Record<string, unknown> {
  const desde = { gte: new Date(agoraMs - DIAS_NA_LISTA * 86_400_000) };
  if (q.papel === 'dd') {
    // a conta aberta inteira + os avisos de Sistema de TODAS as contas
    return { criadoEm: desde, OR: [{ contaId }, { grupo: 'sistema', alcance: { in: ['gerencia', 'dd'] } }] };
  }
  if (q.papel === 'gerente') return { contaId, criadoEm: desde, alcance: { in: ['equipe', 'gerencia'] } };
  // atendente: o que é DELA (atribuído a ela) + o que não tem dono nas caixas dela. Sem caixa nenhuma, só o que é dela.
  return {
    contaId, criadoEm: desde, alcance: 'equipe',
    OR: [{ atribuidoId: q.usuarioId }, ...(q.caixas.length ? [{ atribuidoId: null, caixaId: { in: [...q.caixas] } }] : [])],
  };
}

export interface AvisoDaLista {
  id: string;
  tipo: string;
  grupo: string;
  urgente: boolean;
  titulo: string;
  texto: string;
  contato: string | null;
  conversa: number | null;
  conta: number;
  ocorridoEm: string;
  criadoEm: string;
  lido: boolean;
}

/** Não lido = nasceu depois do «marcar tudo» da pessoa E ela não leu este. */
export const estaLido = (criadoEm: Date, lidoAte: Date | null, leuEste: boolean): boolean => leuEste || (lidoAte !== null && criadoEm.getTime() <= lidoAte.getTime());

/** Texto de erro para o log: sem endereço (uma URL de banco ou de serviço pode levar usuário e senha) e curto. */
export const semEndereco = (t: string): string => t.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<endereço>').slice(0, 200);
