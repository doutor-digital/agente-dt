/**
 * Aplicação em lote no n8n, compartilhada pelos patchers de fluxo
 * (`rastreio-campanhas/ops/reserva-ads.mjs`, `capi-conversoes/aplicar.mjs`).
 *
 * Regras que o PUT solto não tem:
 *  1. gera e VALIDA todos os fluxos antes do primeiro PUT: um fluxo que não casa a âncora aborta o lote
 *     inteiro, em vez de deixar metade das unidades corrigida;
 *  2. RECUSA se não dá para provar que o fluxo não foi editado no n8n depois da exportação: o PUT
 *     sobrescreve o fluxo inteiro e apagaria a edição. Exportação sem `updatedAt` (como as de
 *     `rastreio-campanhas/producao/`) não prova nada, então também é recusada;
 *  3. guarda o `active` de cada fluxo ANTES. O PUT reativa o fluxo sozinho (README do rastreio, §10):
 *     o que estava parado volta a ficar parado (POST /deactivate, conferido), e o que estava ativo e
 *     ficou parado vira erro alto, nunca silêncio.
 */
const SETTINGS_ACEITAS = ['saveExecutionProgress', 'saveManualExecutions', 'saveDataErrorExecution', 'saveDataSuccessExecution', 'executionTimeout', 'errorWorkflow', 'timezone', 'executionOrder'];

export async function aplicarNoN8n(fluxos, { fetchImpl = fetch, base = process.env.N8N_API_URL, chave = process.env.N8N_API_KEY } = {}) {
  if (!base || !chave) throw new Error('--put exige N8N_API_URL e N8N_API_KEY');
  const cab = { 'X-N8N-API-KEY': chave, 'Content-Type': 'application/json' };
  const rotulo = (w) => `${w.name || w.id} (${w.id})`;

  // 0) a exportação precisa carregar o updatedAt: sem ele a conferência de edição concorrente não existe
  for (const { original } of fluxos) {
    if (!original.updatedAt) {
      throw new Error(`${rotulo(original)}: a exportação não tem updatedAt, então não dá para provar que o fluxo não foi editado no n8n depois dela. Exporte de novo com GET /workflows/<id> (não use o arquivo de producao/ do repositório). Nada foi aplicado.`);
    }
  }

  // 1) nada foi editado no n8n desde a exportação? e quem estava ativo?
  const antes = new Map();
  for (const { original } of fluxos) {
    const r = await fetchImpl(`${base}/workflows/${original.id}`, { headers: cab });
    if (!r.ok) throw new Error(`GET ${original.id}: HTTP ${r.status}. Nada foi aplicado.`);
    const vivo = await r.json();
    if (!vivo.updatedAt || vivo.updatedAt !== original.updatedAt) {
      throw new Error(`${rotulo(original)}: editado no n8n depois da exportação (${original.updatedAt} → ${vivo.updatedAt}); exporte de novo. Nada foi aplicado.`);
    }
    if (typeof vivo.active !== 'boolean') throw new Error(`${rotulo(original)}: o GET não trouxe \`active\`; sem ele não dá para devolver o fluxo ao estado de antes. Nada foi aplicado.`);
    antes.set(original.id, vivo.active);
  }

  // 2) só então os PUT, um fluxo por vez, cada um devolvido ao estado de antes
  const feitos = [];
  const ja = () => `já aplicados: ${feitos.join(', ') || 'nenhum'}`;
  for (const { novo } of fluxos) {
    const settings = Object.fromEntries(Object.entries(novo.settings || {}).filter(([k]) => SETTINGS_ACEITAS.includes(k)));
    const r = await fetchImpl(`${base}/workflows/${novo.id}`, {
      method: 'PUT', headers: cab,
      body: JSON.stringify({ name: novo.name, nodes: novo.nodes, connections: novo.connections, settings }),
    });
    if (!r.ok) throw new Error(`PUT ${novo.id}: HTTP ${r.status}, ${ja()}`);
    const resposta = await r.json().catch(() => ({}));
    let ativoAgora = resposta.active;
    if (typeof ativoAgora !== 'boolean') {
      const g = await fetchImpl(`${base}/workflows/${novo.id}`, { headers: cab });
      ativoAgora = g.ok ? (await g.json()).active : undefined;
    }
    feitos.push(novo.id);
    const estavaAtivo = antes.get(novo.id);
    if (!estavaAtivo && ativoAgora !== false) {
      const d = await fetchImpl(`${base}/workflows/${novo.id}/deactivate`, { method: 'POST', headers: cab });
      const resp = d.ok ? await d.json().catch(() => ({})) : {};
      if (!d.ok || resp.active !== false) throw new Error(`${rotulo(novo)}: estava PARADO, o PUT o reativou e não consegui parar de novo (HTTP ${d.status}). Pare à mão no n8n agora. ${ja()}`);
    } else if (estavaAtivo && ativoAgora !== true) {
      throw new Error(`${rotulo(novo)}: estava ATIVO e ficou parado depois do PUT. Ative à mão no n8n agora. ${ja()}`);
    }
  }
  return feitos;
}
