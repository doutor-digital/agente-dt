/**
 * O cartão da conversa aberta no WhatsApp Web, para o painel da extensão (03/12/2026) — unidades do CRM novo (Chatwoot).
 *
 * A extensão só diz QUAL conversa está aberta (telefone, ou o nome do cabeçalho quando o WhatsApp não mostra o número). Aqui o servidor acha a
 * conversa no Chatwoot DA UNIDADE do token e monta o cartão. Regras:
 *  - só caixas da unidade (e nunca a de histórico): conversa de outra clínica não existe para este token (LGPD);
 *  - telefone casa por DDI+DDD+8 últimos dígitos (o mesmo critério do resto da casa); NOME nunca escolhe sozinho: devolve candidatos para a
 *    pessoa escolher, e a escolha vai por id da conversa (palpite não vira dado);
 *  - não escreve nada. A pausa e os sinais ficam em outras rotas, sempre por id de conversa que passou por `conversaDaUnidade`.
 *
 * Puro em relação ao mundo: o Chatwoot entra por uma porta (`PortaDoCrm`), como em `chatwoot-lida.ts`.
 */
import { ehHistoricoArquivadoDaKapso } from './chatwoot-regua.js';
import { chamar, type ContextoChatwoot } from '../mcp-remoto/chatwoot.js';
import { mesmoTelefone } from './chatwoot-lida.js';
import { ETIQUETA_PAUSA, estadoDaPausa } from './chatwoot-pausa.js';

/** Conversa como o Chatwoot a devolve (só o que o cartão lê). */
export interface ConversaCw {
  id: number;
  inbox_id?: number;
  status?: string;
  labels?: string[];
  custom_attributes?: Record<string, unknown>;
  last_activity_at?: number;
  meta?: { assignee?: { id?: number; name?: string } | null; sender?: { id?: number; name?: string; phone_number?: string } };
}

export interface ContatoCw {
  id: number;
  name?: string;
  phone_number?: string;
}

export interface PortaDoCrm {
  buscarContatos(termo: string): Promise<ContatoCw[]>;
  conversasDoContato(contatoId: number): Promise<ConversaCw[]>;
  conversa(id: number): Promise<ConversaCw | null>;
}

export function portaDoChatwootDaExtensao(ctx: ContextoChatwoot): PortaDoCrm {
  const lista = (r: unknown): any[] => (Array.isArray((r as { payload?: unknown })?.payload) ? (r as { payload: any[] }).payload : []);
  return {
    async buscarContatos(termo) {
      return lista(await chamar(ctx, 'GET', 'contacts/search', { query: { q: termo, page: '1' }, origem: 'extensao' })) as ContatoCw[];
    },
    async conversasDoContato(id) {
      return lista(await chamar(ctx, 'GET', `contacts/${id}/conversations`, { origem: 'extensao' })) as ConversaCw[];
    },
    async conversa(id) {
      try {
        const r = (await chamar(ctx, 'GET', `conversations/${id}`, { origem: 'extensao' })) as ConversaCw | null;
        return r && Number(r.id) === id ? r : null;
      } catch (err) {
        if ((err as { status?: number })?.status === 404) return null;
        throw err;
      }
    },
  };
}

/** Só dígitos; até 15 (E.164). Sem DDI vira Brasil (55): 10 dígitos (fixo) ou 11 com o 9 de celular na 3ª posição (um 11 dígitos de outro país, como o dos EUA, não vira 55…). Curto demais = null. */
export function telefoneDaExtensao(bruto: unknown): string | null {
  if (typeof bruto !== 'string' && typeof bruto !== 'number') return null;
  let d = String(bruto).replace(/\D/g, '');
  if (/^[1-9][1-9]\d{8}$/.test(d) || /^[1-9][1-9]9\d{8}$/.test(d)) d = `55${d}`;
  return d.length >= 12 && d.length <= 15 ? d : null;
}

export function nomeDaExtensao(bruto: unknown): string | null {
  if (typeof bruto !== 'string') return null;
  const n = bruto.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return n.length >= 2 ? n : null;
}

const ultimos4 = (t: string | undefined): string | null => {
  const d = String(t ?? '').replace(/\D/g, '');
  return d.length >= 4 ? d.slice(-4) : null;
};

/** As caixas onde a unidade ATENDE paciente (histórico fica de fora: é arquivo). */
export interface Caixas {
  vale: ReadonlySet<number>;
}

/** Mais recente primeiro; a mais ativa do contato é a conversa de hoje. */
const maisRecente = (a: ConversaCw, b: ConversaCw) => (Number(b.last_activity_at) || 0) - (Number(a.last_activity_at) || 0);

export type Achado =
  | { tipo: 'achada'; conversa: ConversaCw; contato: ContatoCw; outras: number }
  | { tipo: 'candidatos'; candidatos: Array<{ conversa: number; nome: string; telefoneFinal: string | null }> }
  | { tipo: 'nada' };

/** Telefone → a conversa mais ativa de contato que CONFERE, numa caixa da unidade. */
export async function acharPorTelefone(porta: PortaDoCrm, caixas: Caixas, telefone: string): Promise<Achado> {
  const contatos = (await porta.buscarContatos(telefone.slice(-8))).filter((c) => typeof c?.phone_number === 'string' && mesmoTelefone(c.phone_number, telefone)).slice(0, 5);
  const achadas: Array<{ conversa: ConversaCw; contato: ContatoCw }> = [];
  for (const contato of contatos) {
    for (const conversa of await porta.conversasDoContato(Number(contato.id))) {
      if (caixas.vale.has(Number(conversa.inbox_id)) && !ehHistoricoArquivadoDaKapso(conversa)) achadas.push({ conversa, contato });
    }
  }
  if (!achadas.length) return { tipo: 'nada' };
  achadas.sort((a, b) => maisRecente(a.conversa, b.conversa));
  return { tipo: 'achada', conversa: achadas[0]!.conversa, contato: achadas[0]!.contato, outras: achadas.length - 1 };
}

/** Nome do cabeçalho → candidatos (nunca escolhe). Poucos contatos e poucas conversas: é uma busca por texto. */
export async function acharPorNome(porta: PortaDoCrm, caixas: Caixas, nome: string): Promise<Achado> {
  const contatos = (await porta.buscarContatos(nome)).slice(0, 6);
  const candidatos: Array<{ conversa: number; nome: string; telefoneFinal: string | null; atividade: number }> = [];
  for (const c of contatos) {
    const nomeDoContato = String(c.name ?? '').trim();
    if (!nomeDoContato) continue;
    const conversas = (await porta.conversasDoContato(Number(c.id))).filter((x) => caixas.vale.has(Number(x.inbox_id)) && !ehHistoricoArquivadoDaKapso(x)).sort(maisRecente);
    if (conversas[0]) candidatos.push({ conversa: Number(conversas[0].id), nome: nomeDoContato.slice(0, 80), telefoneFinal: ultimos4(c.phone_number), atividade: Number(conversas[0].last_activity_at) || 0 });
  }
  if (!candidatos.length) return { tipo: 'nada' };
  candidatos.sort((a, b) => b.atividade - a.atividade);
  return { tipo: 'candidatos', candidatos: candidatos.slice(0, 6).map(({ atividade: _a, ...resto }) => resto) };
}

/**
 * A conversa PEDIDA por id, só se for de uma caixa da unidade do token. É a porta de TODA escrita (pausa, sinal): id de outra clínica, de
 * caixa de histórico, conversa copiada da Kapso na virada ou inexistente dá `null` — a rota responde 404 igual nos três casos.
 */
export async function conversaDaUnidade(porta: PortaDoCrm, caixas: Caixas, id: number): Promise<ConversaCw | null> {
  if (!Number.isInteger(id) || id <= 0) return null;
  const c = await porta.conversa(id);
  return c && caixas.vale.has(Number(c.inbox_id)) && !ehHistoricoArquivadoDaKapso(c) ? c : null;
}

const texto = (v: unknown, max = 80): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

export interface EstadoDaIa {
  /** a automação da unidade: ligado | seco | desligado */
  naUnidade: 'ligado' | 'seco' | 'desligado';
  /** a clínica pausou a IA inteira (página /pausa) */
  unidadePausada: boolean;
  /** a etiqueta `ia-pausada` está nesta conversa */
  pausadaNaConversa: boolean;
  pausadaPor: string | null;
  pausadaEm: string | null;
  /** resumo para o painel: a IA responde esta conversa agora? */
  ativa: boolean;
}

export function estadoDaIaNaConversa(c: Pick<ConversaCw, 'labels' | 'custom_attributes'>, naUnidade: EstadoDaIa['naUnidade'], unidadePausada: boolean): EstadoDaIa {
  const p = estadoDaPausa({ etiquetas: (c.labels ?? []).map(String), atendente: null, attrs: c.custom_attributes ?? {} });
  return { naUnidade, unidadePausada, pausadaNaConversa: p.pausada, pausadaPor: p.por, pausadaEm: p.em, ativa: naUnidade === 'ligado' && !unidadePausada && !p.pausada };
}

export interface CartaoDaConversa {
  conversa: { id: number; caixa: number | null; status: string | null; atendente: string | null };
  contato: { nome: string | null; telefoneFinal: string | null };
  etapa: string | null;
  etapaTratamento: string | null;
  situacaoConsulta: string | null;
  /** o painel mostra só estas etiquetas (as de robô e de pausa explicam por que a IA está calada) */
  etiquetas: string[];
  ia: EstadoDaIa;
  /** outras conversas do mesmo contato nas caixas da unidade (0 = só esta) */
  outrasConversas: number;
}

export function montarCartao(c: ConversaCw, contato: ContatoCw | null, ia: EstadoDaIa, outras: number): CartaoDaConversa {
  const attrs = c.custom_attributes ?? {};
  return {
    conversa: { id: Number(c.id), caixa: Number.isInteger(Number(c.inbox_id)) ? Number(c.inbox_id) : null, status: texto(c.status, 20), atendente: texto(c.meta?.assignee?.name) },
    contato: { nome: texto(contato?.name ?? c.meta?.sender?.name), telefoneFinal: ultimos4(contato?.phone_number ?? c.meta?.sender?.phone_number) },
    etapa: texto(attrs.etapa),
    etapaTratamento: texto(attrs.etapa_tratamento),
    situacaoConsulta: texto(attrs.situacao_consulta),
    etiquetas: (c.labels ?? []).map(String).filter((e) => e !== ETIQUETA_PAUSA).slice(0, 12),
    ia,
    outrasConversas: outras,
  };
}
