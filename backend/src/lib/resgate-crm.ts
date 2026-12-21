/**
 * «Resgate de leads» no menu do CRM (Chatwoot) — o MODELO, sem rede e sem banco. A tela do Painel CEO (rh_site, parte 35) e esta leem e gravam as MESMAS linhas de
 * `pac_contato` do banco RH, no MESMO formato (nada é apagado; o que se registra aqui aparece lá e o contrário):
 *   - `tipo='resgate_lista'`: JSON em `observacao` ({titulo?, meta_dia?, g?, a?, qp?, leads:[{k,g,n,t,dt,ag,df,d,u,a,q,o}]}); várias linhas somam, a mais nova de cada `k` vale;
 *   - `tipo='resgate_lead'`: lead cadastrado à mão (JSON em `observacao`); a identidade é `n:<id da linha>`;
 *   - `tipo='resgate_acao'`: uma ação (`ref='rl:<k>'`, `resultado`, `observacao`, `retorno_em` = dia e hora da consulta, `proximo_contato` = dia do retorno, `autor`).
 * Aqui mora a LEITURA (montar a lista com o que foi feito em cada lead), a validação do que a tela manda e o desenho das linhas que serão gravadas.
 * Texto de paciente (nome, queixa, observação) nunca é interpretado: o navegador o põe com textContent.
 */

export const ID_RESGATE_TELA = 'chatwoot-resgate-tela';
export const CHAVE_RESGATE_TELA = 'CHATWOOT_RESGATE_TELA_SLUGS';

export const TIPO_LISTA = 'resgate_lista';
export const TIPO_LEAD = 'resgate_lead';
export const TIPO_ACAO = 'resgate_acao';
export const TIPOS_DO_RESGATE = [TIPO_LISTA, TIPO_LEAD, TIPO_ACAO] as const;

export const FUSO = 'America/Sao_Paulo';
export const META_DIA_PADRAO = 4;

/** O que a atendente marca (a mesma lista da p35): [código, texto, classe]. */
export const RESULTADOS = [
  ['nao_atendeu', 'Liguei - não atendeu', 'lig'],
  ['caixa', 'Liguei - caixa postal', 'lig'],
  ['atendeu', 'Liguei - atendeu, vai pensar', 'lig'],
  ['msg', 'Mandei mensagem escrita', 'msg'],
  ['agendou', 'Agendou consulta', 'ok'],
  ['confirmou', 'Confirmou presença', 'ok'],
  ['retornar', 'Retornar em outra data', 'ret'],
  ['sem_interesse', 'Sem interesse', 'fim'],
  ['errado', 'Número errado / não é paciente', 'fim'],
] as const;
export type CodigoResultado = (typeof RESULTADOS)[number][0];
const CLASSE: Record<string, string> = Object.fromEntries(RESULTADOS.map((r) => [r[0], r[2]]));
export const ehResultado = (s: unknown): s is CodigoResultado => typeof s === 'string' && Object.prototype.hasOwnProperty.call(CLASSE, s);

const ORDEM: Record<string, number> = { FALTOU: 0, CONF: 1, A: 2, NF: 2.5, B: 3, C: 4 };

/** Linha crua de `pac_contato` (as colunas que a tela usa). */
export interface LinhaPac {
  id: string;
  criado_em: string;
  unidade: string;
  paciente: string;
  ref: string | null;
  tipo: string;
  resultado: string | null;
  observacao: string | null;
  retorno_em: string | null;
  proximo_contato: string | null;
  telefone: string | null;
  autor: string | null;
}

export interface AcaoDaTela {
  resultado: string;
  observacao: string | null;
  /** dia e hora da consulta marcada (ISO) */
  retorno_em: string | null;
  /** dia do retorno (AAAA-MM-DD) */
  proximo_contato: string | null;
  autor: string;
  criado_em: string;
}

export interface Resumo {
  lig: number;
  at: boolean;
  msg: boolean;
  /** a ação «agendou» mais recente que ainda vale */
  ag: AcaoDaTela | null;
  conf: boolean;
  ret: string | null;
  fim: boolean;
  /** pend | tent | ret | agendou | conf | fim */
  st: 'pend' | 'tent' | 'ret' | 'agendou' | 'conf' | 'fim';
}

export interface LeadDaTela {
  k: string;
  g: string;
  n: string;
  t: string;
  dt: string;
  /** consulta (CONF) ou falta (FALTOU) */
  ag: string;
  df: string;
  q: string;
  d: string;
  u: string;
  a: string;
  /** a ordem da lista original */
  o: number;
  novo: boolean;
  ac: AcaoDaTela[];
  s: Resumo;
}

export interface ResgateDaTela {
  meta: { titulo: string; meta_dia: number };
  leads: LeadDaTela[];
}

const texto = (v: unknown, max: number): string => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, max) : '');
const dia = (v: unknown): string => {
  const s = texto(v, 40);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s : s ? s.slice(0, 40) : '';
};

function jsonDe(s: string | null): Record<string, unknown> | null {
  if (!s) return null;
  try {
    const o: unknown = JSON.parse(s);
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** O resumo do que já foi feito num lead (a mesma regra da p35: uma ação por vez, na ordem em que foram gravadas). */
export function resumirAcoes(acoes: ReadonlyArray<AcaoDaTela>): Resumo {
  let lig = 0;
  let at = false;
  let msg = false;
  let ag: AcaoDaTela | null = null;
  let conf = false;
  let ret: string | null = null;
  let fim = false;
  for (const a of acoes) {
    const c = CLASSE[a.resultado];
    if (!c) continue;
    if (c === 'lig') lig++;
    if (a.resultado === 'atendeu') {
      at = true;
      if (a.proximo_contato) ret = a.proximo_contato;
    }
    if (a.resultado === 'msg') msg = true;
    if (a.resultado === 'agendou') {
      ag = a;
      at = true;
      fim = false;
      ret = null;
    }
    if (a.resultado === 'confirmou') {
      conf = true;
      at = true;
    }
    if (a.resultado === 'retornar') {
      ret = a.proximo_contato;
      at = true;
    }
    if (c === 'fim' && !ag) fim = true;
  }
  let st: Resumo['st'] = 'pend';
  if (conf) st = 'conf';
  else if (ag) st = 'agendou';
  else if (fim) st = 'fim';
  else if (ret) st = 'ret';
  else if (lig || msg) st = 'tent';
  return { lig, at, msg, ag, conf, ret, fim, st };
}

/**
 * As linhas de `pac_contato` (já na ordem criado_em, id) → a lista da tela. Idêntico à leitura da p35: lista mais nova de cada `k` vale; lead cadastrado à mão
 * entra com `k='n:<id>'`; ações agrupadas por `rl:<k>`. Linha com JSON ilegível é ignorada (não derruba a tela).
 */
export function montarResgate(linhas: ReadonlyArray<LinhaPac>): ResgateDaTela {
  const por = new Map<string, LeadDaTela>();
  const acoes = new Map<string, AcaoDaTela[]>();
  let titulo = '';
  let metaDia = 0;
  let novos = 0;
  const nova = (k: string, o: Record<string, unknown>, ordem: number, novo: boolean, dtPadrao: string): LeadDaTela => {
    const q = texto(o.q, 600);
    return {
      k,
      g: texto(o.g, 8) || 'C',
      n: texto(o.n, 160),
      t: texto(o.t, 40),
      dt: dia(o.dt) || dtPadrao,
      ag: texto(o.ag, 40),
      df: texto(o.df, 40),
      q,
      d: texto(o.d, 4000),
      u: texto(o.u, 2000),
      a: texto(o.a, 600),
      o: ordem,
      novo,
      ac: [],
      s: resumirAcoes([]),
    };
  };
  for (const x of linhas) {
    if (x.tipo === TIPO_LISTA) {
      const o = jsonDe(x.observacao);
      if (!o) continue;
      if (typeof o.titulo === 'string' && o.titulo) titulo = o.titulo.slice(0, 120);
      if (typeof o.meta_dia === 'number' && o.meta_dia > 0) metaDia = Math.min(Math.round(o.meta_dia), 500);
      const leads = Array.isArray(o.leads) ? o.leads : [];
      leads.forEach((bruto) => {
        if (!bruto || typeof bruto !== 'object') return;
        const l = bruto as Record<string, unknown>;
        const k = texto(l.k, 80);
        if (!k) return;
        const g = texto(l.g, 8) || texto(o.g, 8);
        const a = texto(l.a, 600) || texto(o.a, 600);
        let q = texto(l.q, 600);
        if (typeof o.qp === 'string' && q) q = `${o.qp}${q}`.slice(0, 700);
        const ordem = typeof l.o === 'number' && Number.isFinite(l.o) ? l.o : 0;
        por.set(k, { ...nova(k, { ...l, g, a, q }, ordem, false, ''), q });
      });
    } else if (x.tipo === TIPO_LEAD) {
      const o = jsonDe(x.observacao);
      if (!o) continue;
      const k = `n:${x.id}`;
      por.set(k, nova(k, o, 5000 + novos++, true, String(x.criado_em).slice(0, 10)));
    } else if (x.tipo === TIPO_ACAO) {
      const k = String(x.ref ?? '').replace(/^rl:/, '');
      if (!k) continue;
      const l = acoes.get(k) ?? [];
      l.push({
        resultado: texto(x.resultado, 40),
        observacao: x.observacao == null ? null : texto(x.observacao, 4000),
        retorno_em: x.retorno_em ?? null,
        proximo_contato: x.proximo_contato ?? null,
        autor: texto(x.autor, 160),
        criado_em: x.criado_em,
      });
      acoes.set(k, l);
    }
  }
  const leads = [...por.values()].map((l) => {
    const ac = acoes.get(l.k) ?? [];
    return { ...l, ac, s: resumirAcoes(ac) };
  });
  leads.sort((a, b) => (ORDEM[a.g] ?? 9) - (ORDEM[b.g] ?? 9) || (a.g === 'NF' ? b.dt.localeCompare(a.dt) : 0) || a.o - b.o);
  return { meta: { titulo, meta_dia: metaDia || META_DIA_PADRAO }, leads };
}

// ── o que a tela manda ────────────────────────────────────────────────────────────────────────

/** AAAA-MM-DD de «agora» no fuso da clínica (o dia que a atendente vê). */
export function hojeNoFuso(agora: Date = new Date(), fuso: string = FUSO): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora);
  return /^\d{4}-\d{2}-\d{2}$/.test(p) ? p : agora.toISOString().slice(0, 10);
}

/** «14/12 09:30» no fuso da clínica (o texto do `q` do lead novo, como a p35 faz). */
export function dataHoraCurta(agora: Date = new Date(), fuso: string = FUSO): string {
  const p = new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(agora);
  const g = (t: string): string => p.find((x) => x.type === t)?.value ?? '';
  return `${g('day')}/${g('month')} ${g('hour')}:${g('minute')}`;
}

/** O nome de quem fez: o usuário do Chatwoot, sem caractere de controle e com tamanho limitado. */
export function autorDoCrm(nome: string | null | undefined): string {
  // eslint-disable-next-line no-control-regex
  const n = String(nome ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return n || 'CRM';
}

export class ErroDeEntrada extends Error {}

const DIA = /^\d{4}-\d{2}-\d{2}$/;
function diaReal(s: string): boolean {
  if (!DIA.test(s)) return false;
  const d = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
const limpaTexto = (v: unknown, max: number, campo: string): string => {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw new ErroDeEntrada(`${campo}: texto inválido`);
  // eslint-disable-next-line no-control-regex
  const t = v.replace(/\u0000/g, '').trim();
  if (t.length > max) throw new ErroDeEntrada(`${campo}: passou de ${max} letras`);
  return t;
};

export interface PedidoDeAcao {
  k: string;
  resultado: CodigoResultado;
  observacao: string;
  /** ISO da consulta (só em «agendou») */
  agendaEm: string | null;
  /** AAAA-MM-DD (em «retornar»; opcional em «atendeu») */
  retornoEm: string | null;
}

/** A ação que a tela manda (corpo do POST). Tudo que não bate o formato é recusado com texto de gente. */
export function lerPedidoDeAcao(corpo: unknown): PedidoDeAcao {
  const o = (corpo && typeof corpo === 'object' ? corpo : {}) as Record<string, unknown>;
  const k = typeof o.k === 'string' ? o.k.trim() : '';
  if (!k || k.length > 80) throw new ErroDeEntrada('paciente inválido: recarregue a página');
  if (!ehResultado(o.resultado)) throw new ErroDeEntrada('escolha o que aconteceu');
  const resultado = o.resultado;
  const observacao = limpaTexto(o.observacao, 2000, 'observações');
  let agendaEm: string | null = null;
  if (resultado === 'agendou') {
    const bruto = typeof o.agendaEm === 'string' ? o.agendaEm.trim() : '';
    const d = new Date(bruto);
    if (!bruto || Number.isNaN(d.getTime())) throw new ErroDeEntrada('coloque o dia e a hora da consulta');
    const ano = d.getUTCFullYear();
    if (ano < 2020 || ano > 2100) throw new ErroDeEntrada('dia da consulta fora do esperado');
    agendaEm = d.toISOString();
  }
  let retornoEm: string | null = null;
  const brutoRet = typeof o.retornoEm === 'string' ? o.retornoEm.trim() : '';
  if (resultado === 'retornar' && !brutoRet) throw new ErroDeEntrada('coloque o dia do retorno');
  if (brutoRet && resultado !== 'agendou') {
    if (!diaReal(brutoRet)) throw new ErroDeEntrada('dia do retorno inválido');
    retornoEm = brutoRet;
  }
  return { k, resultado, observacao, agendaEm, retornoEm };
}

export interface PedidoDeLead {
  nome: string;
  telefone: string;
  g: 'A' | 'B' | 'C';
  descricao: string;
}

export function lerPedidoDeLead(corpo: unknown): PedidoDeLead {
  const o = (corpo && typeof corpo === 'object' ? corpo : {}) as Record<string, unknown>;
  const nome = limpaTexto(o.nome, 120, 'nome');
  if (!nome) throw new ErroDeEntrada('escreva o nome');
  const telefone = limpaTexto(o.telefone, 30, 'telefone');
  if (telefone && (!/^[0-9+()\s.-]{8,30}$/.test(telefone) || telefone.replace(/\D/g, '').length < 10)) throw new ErroDeEntrada('telefone inválido: use só números e DDD');
  const g = o.g === 'A' || o.g === 'B' || o.g === 'C' ? o.g : 'C';
  const descricao = limpaTexto(o.descricao, 2000, 'o que o paciente falou');
  return { nome, telefone, g, descricao };
}

/** Os campos da linha de `pac_contato` de uma ação — os mesmos que a p35 grava. */
export interface LinhaParaGravar {
  unidade: string;
  paciente: string;
  ref?: string;
  tipo: typeof TIPO_ACAO | typeof TIPO_LEAD;
  resultado?: string;
  observacao: string | null;
  retorno_em?: string | null;
  proximo_contato?: string | null;
  telefone: string | null;
  autor: string;
}

export function linhaDaAcao(unidade: string, lead: Pick<LeadDaTela, 'k' | 'n' | 't'>, p: PedidoDeAcao, autor: string): LinhaParaGravar {
  return {
    unidade,
    paciente: lead.n,
    ref: `rl:${lead.k}`,
    tipo: TIPO_ACAO,
    resultado: p.resultado,
    observacao: p.observacao || null,
    retorno_em: p.agendaEm,
    proximo_contato: (p.resultado === 'agendou' ? null : p.retornoEm) || null,
    telefone: lead.t || null,
    autor,
  };
}

export function linhaDoLead(unidade: string, p: PedidoDeLead, autor: string, agora: Date = new Date()): LinhaParaGravar {
  return {
    unidade,
    paciente: p.nome,
    tipo: TIPO_LEAD,
    telefone: p.telefone || null,
    autor,
    observacao: JSON.stringify({
      g: p.g,
      n: p.nome,
      t: p.telefone.replace(/\D/g, ''),
      dt: hojeNoFuso(agora),
      q: `Lead novo, cadastrado em ${dataHoraCurta(agora)} por ${autor}`,
      d: p.descricao || '(sem descrição)',
      u: '',
      a: 'Ligar na hora e oferecer 2 horários.',
    }),
  };
}
