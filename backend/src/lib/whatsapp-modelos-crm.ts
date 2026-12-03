/**
 * Os modelos de mensagem contados pelos NOSSOS registros: o que o CRM (Chatwoot) mandou e o que o WhatsApp devolveu, por modelo. Vale para QUALQUER clínica, inclusive as de conta
 * do aplicativo WhatsApp Business, para as quais a Meta nunca fornece `template_analytics`.
 *
 * De onde vem (medido em 02/12): toda mensagem de modelo que o agente manda (régua, tarefas, disparo) sai por `POST conversations/:id/messages` com `template_params`, e o Chatwoot a
 * grava em `messages` com `additional_attributes.template_params.name`, o `status` (0 enviada, 1 entregue, 2 lida, 3 falhou) e o `source_id` (o id da mensagem no WhatsApp). Nada de novo é
 * gravado nem duplicado. A leitura é pela função `metricas_modelos_dia(conta, desde, ate)` (só agregados), com o mesmo usuário só-leitura do Instagram.
 *
 * O que o status NÃO conta, e a função separa: a mensagem que o Chatwoot grava com `status 0` e SEM `source_id` NÃO SAIU. Medido em Parauapebas: 59 modelos desde 24/11 nessa situação,
 * porque a Kapso recusou o envio (402 `insufficient_credits`, saldo da Kapso esgotado) e o Chatwoot quebra ao ler esse erro, então nunca marca falha. Para quem olha só o status, parecem
 * «enviadas». Aqui viram `naoSairam` («recusadas antes de chegar ao WhatsApp»), e a tela as mostra como PROBLEMA: é o que a gestão precisa ver.
 *
 * As contas, sem mistura:
 *  - `registradas` = tudo o que o CRM registrou; `naoSairam` = sem id do WhatsApp (e sem falha marcada); `enviadas` = registradas − naoSairam (inclui as que falharam depois de sair);
 *  - `entregues` = entregues + lidas; `lidas` = lidas; `falhas` = o Chatwoot marcou falha; cliques o CRM não tem (`null`);
 *  - o status é o ESTADO ATUAL da mensagem, não um evento: o número de um dia pode crescer (uma mensagem enviada ontem é lida hoje).
 */
import { leitorDoCrmDoAmbiente, type LeitorDoCrm, type LinhaDeModeloDoCrm } from './instagram-credencial.js';
import { taxa } from './metricas-v1.js';

export interface ContagemDoCrm {
  registradas: number;
  enviadas: number;
  naoSairam: number;
  entregues: number;
  lidas: number;
  falhas: number;
  cliques: null;
  taxaEntrega: number | null;
  taxaLeitura: number | null;
  taxaClique: null;
}
export interface ModeloDoCrm extends ContagemDoCrm {
  nome: string;
  idioma: string;
}
export type TotaisDoCrm = ContagemDoCrm;

/** Soma por (modelo, idioma). */
export function agregarModelosDoCrm(linhas: readonly LinhaDeModeloDoCrm[]): { modelos: ModeloDoCrm[]; totais: TotaisDoCrm } {
  type Acc = { nome: string; idioma: string; registradas: number; enviadas: number; naoSairam: number; entregues: number; lidas: number; falhas: number };
  const m = new Map<string, Acc>();
  const t = { registradas: 0, enviadas: 0, naoSairam: 0, entregues: 0, lidas: 0, falhas: 0 };
  for (const l of linhas) {
    const k = `${l.modelo}|${l.idioma}`;
    const a = m.get(k) ?? { nome: l.modelo, idioma: l.idioma, registradas: 0, enviadas: 0, naoSairam: 0, entregues: 0, lidas: 0, falhas: 0 };
    const naoSaiu = !l.saiu && l.status !== 3;
    for (const x of [a, t]) {
      x.registradas += l.n;
      if (naoSaiu) x.naoSairam += l.n;
      else x.enviadas += l.n;
      if (l.status === 1 || l.status === 2) x.entregues += l.n;
      if (l.status === 2) x.lidas += l.n;
      if (l.status === 3) x.falhas += l.n;
    }
    m.set(k, a);
  }
  const fim = <T extends { enviadas: number; entregues: number; lidas: number }>(c: T) => ({ ...c, taxaEntrega: taxa(c.entregues, c.enviadas), taxaLeitura: taxa(c.lidas, c.entregues), cliques: null, taxaClique: null }) as const;
  const modelos = [...m.values()].map((a) => fim(a)).sort((a, b) => b.registradas - a.registradas || a.nome.localeCompare(b.nome));
  return { modelos, totais: fim(t) };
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
export async function modelosDoCrm(conta: number, de: string, ate: string, leitorPedido?: LeitorDoCrm | null, agora: () => number = Date.now, fuso: 'belem' | 'utc' = 'belem'): Promise<ResultadoDoCrm> {
  let leitor: LeitorDoCrm | null;
  try {
    leitor = leitorPedido === undefined ? leitorDoCrmDoAmbiente() : leitorPedido; // montar o leitor também pode falhar (variável malformada)
  } catch {
    return { ok: false, codigo: 'crm_indisponivel' };
  }
  if (!leitor || !leitor.modelosDaConta) return { ok: false, codigo: 'leitura_do_crm_desligada' };
  const chave = `${conta}|${de}|${ate}|${fuso}`;
  const g = guardado.get(chave);
  if (g && g.ate > agora()) return g.v;
  let v: ResultadoDoCrm;
  try {
    // os períodos são dias de BELÉM: a meia-noite de Belém é 03:00 UTC (a mesma conta dos posts e do alcance); o SQL agrupa por dia de Belém
    // `utc`: quando o CRM é comparado com a Meta (que fecha o dia em UTC), a janela do CRM é a MESMA da Meta: sem isso a diferença mostraria 3 h de deslocamento como divergência
    const hora = fuso === 'utc' ? '00' : '03';
    const desde = new Date(`${de}T${hora}:00:00Z`);
    const fim = new Date(Date.parse(`${ate}T${hora}:00:00Z`) + 86_400_000);
    v = { ok: true, linhas: await leitor.modelosDaConta(conta, desde, fim) };
  } catch {
    v = { ok: false, codigo: 'crm_indisponivel' };
  }
  if (guardado.size > 200) {
    // chaves por conta e período: sem poda o mapa só cresceria (poda as vencidas; teto duro de 500)
    for (const [k, x] of guardado) if (x.ate <= agora()) guardado.delete(k);
    for (const k of guardado.keys()) {
      if (guardado.size <= 500) break;
      guardado.delete(k);
    }
  }
  guardado.set(chave, { ate: agora() + (v.ok ? VALE_MS : VALE_FALHA_MS), v });
  return v;
}
