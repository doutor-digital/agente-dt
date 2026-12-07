/**
 * Aplicação em lote no n8n, compartilhada pelos patchers (`capi-conversoes/aplicar.mjs`,
 * `rastreio-campanhas/ops/reserva-ads.mjs`).
 *
 * Duas regras que o PUT solto não tem:
 *  1. gera e VALIDA todos os fluxos antes do primeiro PUT — um fluxo que não casa a âncora aborta o lote
 *     inteiro, em vez de deixar metade das unidades corrigida;
 *  2. recusa o PUT se o fluxo foi editado no n8n depois da exportação (`updatedAt` diferente): o PUT
 *     sobrescreve o fluxo inteiro e apagaria a edição.
 */
const SETTINGS_ACEITAS = ['saveExecutionProgress', 'saveManualExecutions', 'saveDataErrorExecution', 'saveDataSuccessExecution', 'executionTimeout', 'errorWorkflow', 'timezone', 'executionOrder'];

export async function aplicarNoN8n(fluxos, { fetchImpl = fetch, base = process.env.N8N_API_URL, chave = process.env.N8N_API_KEY } = {}) {
  if (!base || !chave) throw new Error('--put exige N8N_API_URL e N8N_API_KEY');
  const cab = { 'X-N8N-API-KEY': chave, 'Content-Type': 'application/json' };
  // 1) nada foi editado no n8n desde a exportação?
  for (const { original } of fluxos) {
    const r = await fetchImpl(`${base}/workflows/${original.id}`, { headers: cab });
    if (!r.ok) throw new Error(`GET ${original.id}: HTTP ${r.status}`);
    const vivo = await r.json();
    if (original.updatedAt && vivo.updatedAt !== original.updatedAt) {
      throw new Error(`${original.name}: editado no n8n depois da exportação (${original.updatedAt} → ${vivo.updatedAt}); exporte de novo`);
    }
  }
  // 2) só então os PUT
  const feitos = [];
  for (const { novo } of fluxos) {
    const settings = Object.fromEntries(Object.entries(novo.settings || {}).filter(([k]) => SETTINGS_ACEITAS.includes(k)));
    const r = await fetchImpl(`${base}/workflows/${novo.id}`, {
      method: 'PUT', headers: cab,
      body: JSON.stringify({ name: novo.name, nodes: novo.nodes, connections: novo.connections, settings }),
    });
    if (!r.ok) throw new Error(`PUT ${novo.id}: HTTP ${r.status} — já aplicados: ${feitos.join(', ') || 'nenhum'}`);
    feitos.push(novo.id);
  }
  return feitos;
}
