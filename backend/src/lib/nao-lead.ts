/**
 * CONTATO QUE NÃO É LEAD no CRM Atende (Chatwoot) — pedido do João, 24/12/2026: «tem pessoas que não são leads (número de clínica,
 * gente mandando currículo…), a gente precisa dar essa contagem corretamente».
 *
 * Uma leitura só, por ETIQUETA da conversa (a equipe põe à mão no Atende; nada aqui reconhece fala):
 *  - `nao-lead`  — etiqueta nova, genérica: número de clínica/franquia/outra unidade, fornecedor, agência, propaganda, spam;
 *  - `curriculo` — candidato a vaga (a regra «📄 Currículo ou vaga de emprego» do CRM já põe; a Sofia também pode pôr com `aplicar_tag`);
 *  - `interno`   — número da rede / equipe (a etiqueta, ou o atributo `interno` do contato: a MESMA leitura da Sofia em `chatwoot-porta.ts`).
 *
 * Quem tem uma delas SAI da contagem de lead: quadro do funil do console (`funil-chatwoot.ts`), alerta «esperando atendimento»,
 * eventos à Meta (`chatwoot-capi.ts`: não vira ViewContent/LeadSubmitted) e retomadas de lead da régua (só `nao-lead`; o
 * `curriculo` na régua segue a chave `chatwoot-regua-sem-candidato`, que já existe). Tirar a etiqueta devolve tudo como era.
 * O ATRIBUTO `interno` do contato vale no quadro e na espera (que já o liam); a Meta e a régua leem só a ETIQUETA da conversa.
 */

/** A etiqueta nova (criada em toda conta pelo kit: `kit-unidade/catalogo.ts`). */
export const ETIQUETA_NAO_LEAD = 'nao-lead';
/** Grafias aceitas da etiqueta nova (o Chatwoot guarda em minúsculas, mas a equipe pode criar com acento). */
export const ETIQUETAS_NAO_LEAD_GENERICA: readonly string[] = [ETIQUETA_NAO_LEAD, 'não-lead'];
/** Todas as etiquetas que tiram a conversa da contagem de lead. */
export const ETIQUETAS_QUE_NAO_SAO_LEAD: readonly string[] = [...ETIQUETAS_NAO_LEAD_GENERICA, 'curriculo', 'currículo', 'interno'];

const ehSim = (v: unknown): boolean => v === true || v === 1 || (typeof v === 'string' && ['true', 'sim', '1', 'yes'].includes(v.trim().toLowerCase()));

function normalizadas(etiquetas: unknown): string[] {
  return Array.isArray(etiquetas) ? etiquetas.map((e) => String(e).trim().toLowerCase()) : [];
}

/** A conversa tem a etiqueta nova `nao-lead` (qualquer grafia)? */
export function temEtiquetaNaoLead(etiquetas: unknown): boolean {
  return normalizadas(etiquetas).some((e) => ETIQUETAS_NAO_LEAD_GENERICA.includes(e));
}

/**
 * A conversa NÃO é de lead? Etiqueta `nao-lead`/`curriculo`/`interno`, ou o contato marcado `interno` (atributo).
 * `atributosDoContato` é o `meta.sender.custom_attributes` da conversa (quando a listagem traz).
 */
export function ehNaoLead(etiquetas: unknown, atributosDoContato?: Record<string, unknown> | null): boolean {
  if (normalizadas(etiquetas).some((e) => ETIQUETAS_QUE_NAO_SAO_LEAD.includes(e))) return true;
  return ehSim(atributosDoContato?.interno);
}

/** O mesmo, direto da conversa crua da API do Chatwoot (`labels` + `meta.sender.custom_attributes`). */
export function conversaNaoEhLead(c: unknown): boolean {
  const raw = c as { labels?: unknown; meta?: { sender?: { custom_attributes?: Record<string, unknown> } } } | null;
  return ehNaoLead(raw?.labels, raw?.meta?.sender?.custom_attributes ?? null);
}
