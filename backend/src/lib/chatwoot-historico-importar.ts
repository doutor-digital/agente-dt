/**
 * A IMPORTAÇÃO do histórico antigo (ver `chatwoot-historico-antigo.ts`): lê as três fontes e grava SÓ na tabela `chatwoot_historico_antigo` do próprio agente. Nada é
 * escrito no Chatwoot, no Kapso ou no Kommo, e nenhuma mensagem é enviada a ninguém. Idempotente: (conta, fonte, id da mensagem) é único; rodar de novo só acrescenta o que é novo.
 *
 * Em SECO (o padrão do script) lê e conta, sem gravar. O relatório leva só números (nunca telefone, nome nem texto): é o que o script imprime.
 */
import {
  linhaDaSofia,
  linhaDoKapso,
  linhaDoKommo,
  type FonteDoHistorico,
  type LinhaDoHistorico,
  type Leitura,
  type MensagemDaKommoParaHistorico,
  type MensagemDaSofia,
} from './chatwoot-historico-antigo.js';

export const KAPSO_BASE = 'https://api.kapso.ai/platform/v1';
const POR_PAGINA = 100;
const MAX_PAGINAS = 5000;

export interface PaginaDoKapso {
  data: unknown[];
  /** o cursor da próxima página; `null` = acabou */
  proximo: string | null;
}

export interface PortaKapso {
  /** UMA página de mensagens do número (`phone_number_id`), das mais novas para as mais antigas. */
  mensagensDoNumero(phoneNumberId: string, depois: string | null): Promise<PaginaDoKapso>;
}

/** O Kapso de verdade (`GET /platform/v1/whatsapp/messages?phone_number_id=…&limit=100&after=…`), só leitura, com a chave em `X-API-Key`. */
export function portaKapsoHttp(chave: string, fetchFn: typeof fetch = fetch, pausa: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): PortaKapso {
  return {
    async mensagensDoNumero(phoneNumberId, depois) {
      const url = `${KAPSO_BASE}/whatsapp/messages?phone_number_id=${encodeURIComponent(phoneNumberId)}&limit=${POR_PAGINA}${depois ? `&after=${encodeURIComponent(depois)}` : ''}`;
      let ultimoErro: unknown;
      for (let tentativa = 1; tentativa <= 4; tentativa++) {
        try {
          const r = await fetchFn(url, { headers: { 'X-API-Key': chave }, signal: AbortSignal.timeout(60_000) });
          if (r.status === 429 || r.status >= 500) throw Object.assign(new Error(`kapso ${r.status}`), { repetir: true });
          if (!r.ok) throw new Error(`kapso ${r.status}`); // 401/403/404: não adianta repetir (e a chave nunca vai na mensagem)
          const j = (await r.json()) as { data?: unknown; paging?: { next?: unknown; cursors?: { after?: unknown } } };
          const proximo = j.paging?.next && typeof j.paging.cursors?.after === 'string' ? j.paging.cursors.after : null;
          return { data: Array.isArray(j.data) ? j.data : [], proximo };
        } catch (e) {
          ultimoErro = e;
          if (!(e as { repetir?: boolean })?.repetir && !(e instanceof TypeError) && (e as { name?: string })?.name !== 'TimeoutError') break;
          await pausa(2000 * tentativa);
        }
      }
      throw ultimoErro instanceof Error ? ultimoErro : new Error('kapso: falha');
    },
  };
}

export interface RelatorioDaFonte {
  fonte: FonteDoHistorico;
  lidas: number;
  importaveis: number;
  /** motivo → quantas (só números) */
  descartadas: Record<string, number>;
  /** a origem fina → quantas importáveis (Kapso: history_sync, business_app, cloud_api) */
  porOrigem: Record<string, number>;
  telefones: number;
  novas: number;
  maisAntiga: Date | null;
  maisNova: Date | null;
}

const relatorioVazio = (fonte: FonteDoHistorico): RelatorioDaFonte => ({ fonte, lidas: 0, importaveis: 0, descartadas: {}, porOrigem: {}, telefones: 0, novas: 0, maisAntiga: null, maisNova: null });

export interface Gravador {
  /** Grava as linhas que ainda não existem (idempotente). Devolve quantas eram novas. */
  gravar(contaId: number, unidade: string, linhas: readonly LinhaDoHistorico[]): Promise<number>;
}

const LOTE_DE_GRAVACAO = 1000;

/** Acumula o relatório e, se houver gravador, grava em lotes. */
class Coletor {
  readonly r: RelatorioDaFonte;
  private readonly fones = new Set<string>();
  private lote: LinhaDoHistorico[] = [];
  constructor(
    fonte: FonteDoHistorico,
    private readonly contaId: number,
    private readonly unidade: string,
    private readonly gravador: Gravador | null,
  ) {
    this.r = relatorioVazio(fonte);
  }
  /** `ate` = o corte DESTA fonte (ou deste número): o que foi enviado nele ou depois já é mensagem nativa e não entra. */
  async ver(l: Leitura, ate: Date | null = null): Promise<void> {
    this.r.lidas++;
    if (!l.ok) {
      this.r.descartadas[l.motivo] = (this.r.descartadas[l.motivo] ?? 0) + 1;
      return;
    }
    const x = l.linha;
    if (ate && x.enviadaEm >= ate) {
      // depois da entrada da unidade no Atende: já é mensagem nativa de alguma conversa (e a tabela é só o que veio ANTES)
      this.r.descartadas.depois_do_corte = (this.r.descartadas.depois_do_corte ?? 0) + 1;
      return;
    }
    this.r.importaveis++;
    const origem = x.detalhe ?? '-';
    this.r.porOrigem[origem] = (this.r.porOrigem[origem] ?? 0) + 1;
    this.fones.add(x.foneChave);
    if (!this.r.maisAntiga || x.enviadaEm < this.r.maisAntiga) this.r.maisAntiga = x.enviadaEm;
    if (!this.r.maisNova || x.enviadaEm > this.r.maisNova) this.r.maisNova = x.enviadaEm;
    if (this.gravador) {
      this.lote.push(x);
      if (this.lote.length >= LOTE_DE_GRAVACAO) await this.descarregar();
    }
  }
  async descarregar(): Promise<void> {
    if (!this.gravador || !this.lote.length) return;
    this.r.novas += await this.gravador.gravar(this.contaId, this.unidade, this.lote);
    this.lote = [];
  }
  async fim(): Promise<RelatorioDaFonte> {
    await this.descarregar();
    this.r.telefones = this.fones.size;
    return this.r;
  }
}

export interface OpcoesBase {
  contaId: number;
  unidade: string;
  /** `null` = seco (lê e conta; não grava) */
  gravador: Gravador | null;

  log?: (t: string) => void;
}

/** A fonte Kapso: todas as mensagens de cada número da unidade (o que a clínica conversou pelo WhatsApp dela, nos dois lados). */
export async function importarKapso(o: OpcoesBase & { porta: PortaKapso; numeros: readonly string[]; atePorNumero?: Readonly<Record<string, Date>> }): Promise<RelatorioDaFonte> {
  const c = new Coletor('kapso', o.contaId, o.unidade, o.gravador);
  for (const numero of o.numeros) {
    let depois: string | null = null;
    let vistos = new Set<string>();
    for (let pagina = 1; ; pagina++) {
      if (pagina > MAX_PAGINAS) throw new Error(`kapso: passou de ${MAX_PAGINAS} páginas num número — leitura incompleta, não sigo`);
      const p = await o.porta.mensagensDoNumero(numero, depois);
      for (const m of p.data) await c.ver(linhaDoKapso(m), o.atePorNumero?.[numero] ?? null);
      if (!p.proximo || p.proximo === depois || vistos.has(p.proximo)) break; // sem próxima, ou o Kapso repetiu o cursor
      vistos.add(p.proximo);
      depois = p.proximo;
      if (pagina % 25 === 0) o.log?.(`kapso ${numero.slice(-4)}: ${pagina} páginas…`);
    }
    vistos = new Set();
  }
  return c.fim();
}

export interface PortaSofia {
  /** Uma página de mensagens da Sofia das unidades (papéis `user` e `assistant`), em ordem de id, depois do cursor. */
  mensagens(slugs: readonly string[], depois: string | null, quantas: number): Promise<MensagemDaSofia[]>;
}

/** A fonte Sofia: o banco do agente (paciente e Sofia; a equipe não está aqui). */
export async function importarSofia(o: OpcoesBase & { porta: PortaSofia; slugs: readonly string[]; fonePorLead?: ReadonlyMap<string, string>; ate?: Date | null }): Promise<RelatorioDaFonte> {
  const c = new Coletor('sofia', o.contaId, o.unidade, o.gravador);
  let depois: string | null = null;
  for (;;) {
    const lote = await o.porta.mensagens(o.slugs, depois, 2000);
    if (!lote.length) break;
    for (const m of lote) await c.ver(linhaDaSofia(m, o.fonePorLead), o.ate ?? null);
    depois = lote[lote.length - 1]!.id;
    if (lote.length < 2000) break;
  }
  return c.fim();
}

export interface LeadDoKommo {
  leadId: number;
  telefone: string;
}

export interface PortaKommoDoHistorico {
  /** As mensagens da conversa oficial do cartão; `null` = a Kommo não entregou (sem conversa ou sem permissão de chats). Lança em falha de verdade (429/5xx/rede). */
  conversa(leadId: number): Promise<MensagemDaKommoParaHistorico[] | null>;
}

/**
 * A fonte Kommo (DESLIGADA até o token com permissão de chats): lê a conversa de cada cartão da lista e grava as mensagens no telefone do cartão.
 * `semPermissao` conta quantos cartões a Kommo não entregou (com o token de hoje, todos: 403) — se for TODO mundo, o script avisa que o token não serve.
 */
export async function importarKommo(o: OpcoesBase & { porta: PortaKommoDoHistorico; leads: readonly LeadDoKommo[]; pausa?: (ms: number) => Promise<void>; ate?: Date | null }): Promise<RelatorioDaFonte & { cartoes: number; semConversa: number }> {
  const c = new Coletor('kommo', o.contaId, o.unidade, o.gravador);
  let semConversa = 0;
  let feitos = 0;
  for (const lead of o.leads) {
    const msgs = await o.porta.conversa(lead.leadId);
    if (msgs === null) semConversa++;
    else for (const m of msgs) await c.ver(linhaDoKommo(m, lead.telefone), o.ate ?? null);
    if (++feitos % 200 === 0) o.log?.(`kommo: ${feitos}/${o.leads.length} cartões…`);
    await o.pausa?.(250);
  }
  const r = await c.fim();
  return { ...r, cartoes: o.leads.length, semConversa };
}
