/**
 * Os modelos de mensagem contados pelos NOSSOS registros: o que o CRM (Chatwoot) enviou e o status de entrega que o WhatsApp devolveu, por modelo e por dia.
 * Vale para QUALQUER clínica, inclusive as de conta do aplicativo WhatsApp Business, para as quais a Meta nunca fornece `template_analytics`.
 *
 * De onde vem (medido em 02/12): toda mensagem de modelo que o agente manda (régua, tarefas, disparo) sai por `POST conversations/:id/messages` com
 * `template_params`, e o Chatwoot a grava em `messages` com `additional_attributes.template_params.name` e `status` (0 enviada, 1 entregue, 2 lida,
 * 3 falhou), atualizado pelos webhooks de status do Kapso. Ou seja: o status por mensagem JÁ está gravado; nada de novo é gravado nem duplicado. A leitura é
 * pela função `metricas_modelos_dia(conta, desde, ate)` (só agregados; o SQL está no PR) com o mesmo usuário só-leitura do Instagram.
 *
 * Dois cuidados que as contas respeitam:
 *  - o status é o ESTADO ATUAL da mensagem, não um evento: o número de um dia pode crescer (uma mensagem enviada ontem é lida hoje);
 *  - «enviadas» = tudo o que o CRM registrou (inclui as que falharam), «entregues» = entregues + lidas, «lidas» = lidas, «falhas» = falharam; cliques o CRM não tem (`null`).
 */
import { leitorDoCrmDoAmbiente, type LeitorDoCrm, type LinhaDeModeloDoCrm } from './instagram-credencial.js';
import { taxa } from './metricas-v1.js';

export interface ModeloDoCrm {
  nome: string;
  idioma: string;
  enviadas: number;
  entregues: number;
  lidas: number;
  falhas: number;
  cliques: null;
  taxaEntrega: number | null;
  taxaLeitura: number | null;
  taxaClique: null;
}
export interface TotaisDoCrm {
  enviadas: number;
  entregues: number;
  lidas: number;
  falhas: number;
  cliques: null;
  taxaEntrega: number | null;
  taxaLeitura: number | null;
  taxaClique: null;
}

/** Soma por (modelo, idioma). */
export function agregarModelosDoCrm(linhas: readonly LinhaDeModeloDoCrm[]): { modelos: ModeloDoCrm[]; totais: TotaisDoCrm } {
  type Acc = { nome: string; idioma: string; enviadas: number; entregues: number; lidas: number; falhas: number };
  const m = new Map<string, Acc>();
  const t = { enviadas: 0, entregues: 0, lidas: 0, falhas: 0 };
  for (const l of linhas) {
    const k = `${l.modelo}|${l.idioma}`;
    const a = m.get(k) ?? { nome: l.modelo, idioma: l.idioma, enviadas: 0, entregues: 0, lidas: 0, falhas: 0 };
    const entregue = l.status === 1 || l.status === 2;
    for (const x of [a, t]) {
      x.enviadas += l.n;
      if (entregue) x.entregues += l.n;
      if (l.status === 2) x.lidas += l.n;
      if (l.status === 3) x.falhas += l.n;
    }
    m.set(k, a);
  }
  const taxas = (c: { enviadas: number; entregues: number; lidas: number }) => ({ taxaEntrega: taxa(c.entregues, c.enviadas), taxaLeitura: taxa(c.lidas, c.entregues), cliques: null, taxaClique: null }) as const;
  const modelos = [...m.values()].map((a) => ({ ...a, ...taxas(a) })).sort((a, b) => b.enviadas - a.enviadas || a.nome.localeCompare(b.nome));
  return { modelos, totais: { ...t, ...taxas(t) } };
}

/** Quanto o CRM e a Meta divergem nos mesmos dias (só quando as duas fontes têm número): `meta − crm`, e a porcentagem do CRM sobre a Meta. */
export function diferencaCrmMeta(meta: { enviadas: number; entregues: number; lidas: number }, crm: { enviadas: number; entregues: number; lidas: number }) {
  return {
    enviadas: meta.enviadas - crm.enviadas,
    entregues: meta.entregues - crm.entregues,
    lidas: meta.lidas - crm.lidas,
    crmSobreMetaPct: taxa(crm.enviadas, meta.enviadas),
  };
}

// ── leitura com cache ────────────────────────────────────────────────────────────────────────────

export type ResultadoDoCrm = { ok: true; linhas: LinhaDeModeloDoCrm[] } | { ok: false; codigo: 'leitura_do_crm_desligada' | 'crm_indisponivel' };
const VALE_MS = 5 * 60_000;
const VALE_FALHA_MS = 60_000;
const guardado = new Map<string, { ate: number; v: ResultadoDoCrm }>();

/** Só para teste. */
export function _esquecerModelosDoCrm(): void {
  guardado.clear();
}

/** Os modelos que o CRM da conta enviou de `de` a `ate` (dias de Belém, inclusive). Leitura desligada ou função ausente no banco do CRM = `ok: false` (a API segue só com a Meta). */
export async function modelosDoCrm(conta: number, de: string, ate: string, leitorPedido?: LeitorDoCrm | null, agora: () => number = Date.now): Promise<ResultadoDoCrm> {
  let leitor: LeitorDoCrm | null;
  try {
    leitor = leitorPedido === undefined ? leitorDoCrmDoAmbiente() : leitorPedido; // montar o leitor também pode falhar (variável malformada)
  } catch {
    return { ok: false, codigo: 'crm_indisponivel' };
  }
  if (!leitor || !leitor.modelosDaConta) return { ok: false, codigo: 'leitura_do_crm_desligada' };
  const chave = `${conta}|${de}|${ate}`;
  const g = guardado.get(chave);
  if (g && g.ate > agora()) return g.v;
  let v: ResultadoDoCrm;
  try {
    // os períodos são dias de BELÉM: a meia-noite de Belém é 03:00 UTC (a mesma conta dos posts e do alcance); o SQL agrupa por dia de Belém
    const desde = new Date(`${de}T03:00:00Z`);
    const fim = new Date(Date.parse(`${ate}T03:00:00Z`) + 86_400_000);
    v = { ok: true, linhas: await leitor.modelosDaConta(conta, desde, fim) };
  } catch {
    v = { ok: false, codigo: 'crm_indisponivel' };
  }
  guardado.set(chave, { ate: agora() + (v.ok ? VALE_MS : VALE_FALHA_MS), v });
  return v;
}
