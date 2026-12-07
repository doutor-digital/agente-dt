/**
 * Aplicação em lote no n8n, compartilhada pelos patchers de fluxo
 * (`rastreio-campanhas/ops/reserva-ads.mjs`; o patcher do CAPI, em PR separado, usa a mesma lib).
 *
 * Regras que o PUT solto não tem:
 *  1. gera e VALIDA todos os fluxos antes do primeiro PUT: um fluxo que não casa a âncora aborta o lote
 *     inteiro, em vez de deixar metade das unidades corrigida;
 *  2. RECUSA se não dá para provar que o fluxo não foi editado no n8n depois da exportação: o PUT
 *     sobrescreve o fluxo inteiro e apagaria a edição. Exportação sem `updatedAt` (como as de
 *     `rastreio-campanhas/producao/`) não prova nada, então também é recusada;
 *  3. guarda o `active` de cada fluxo ANTES. O PUT reativa o fluxo sozinho (README do rastreio, §10) e, nos
 *     fluxos com o nó nativo de WhatsApp, ativar/desativar REGISTRA/APAGA a inscrição de webhook do app na Meta
 *     (§10.3/10.4), o que pode derrubar outro fluxo que usa o mesmo app. Por isso fluxo PARADO é recusado por
 *     padrão (aplique à mão); com `incluirParados` o PUT é feito e o fluxo é parado de novo (POST /deactivate,
 *     conferido). O que estava ativo e ficou parado vira erro alto, nunca silêncio.
 */
const SETTINGS_ACEITAS = ['saveExecutionProgress', 'saveManualExecutions', 'saveDataErrorExecution', 'saveDataSuccessExecution', 'executionTimeout', 'errorWorkflow', 'timezone', 'executionOrder'];

export async function aplicarNoN8n(fluxos, { fetchImpl = fetch, base = process.env.N8N_API_URL, chave = process.env.N8N_API_KEY, incluirParados = false, aviso = console.warn } = {}) {
  if (!base || !chave) throw new Error('--put exige N8N_API_URL e N8N_API_KEY');
  const cab = { 'X-N8N-API-KEY': chave, 'Content-Type': 'application/json' };
  // todo pedido tem prazo: conexão pendurada vira erro (e cai nos catch que dizem o que já foi aplicado), não trava o lote
  const pedir = (url, opcoes = {}) => fetchImpl(url, { ...opcoes, signal: AbortSignal.timeout(30000) });
  const rotulo = (w) => `${w.name || w.id} (${w.id})`;

  // 0) a exportação precisa carregar o updatedAt: sem ele a conferência de edição concorrente não existe
  for (const { original } of fluxos) {
    if (!original.updatedAt) {
      throw new Error(`${rotulo(original)}: a exportação não tem updatedAt, então não dá para provar que o fluxo não foi editado no n8n depois dela. Exporte de novo com GET /workflows/<id> (não use o arquivo de producao/ do repositório). Nada foi aplicado.`);
    }
  }

  // lê o estado de um fluxo sem nunca lançar: rede caída, HTTP ruim ou corpo que não é JSON viram null (estado DESCONHECIDO)
  const lerEstado = async (id) => {
    try {
      const g = await pedir(`${base}/workflows/${id}`, { headers: cab });
      return g.ok ? await g.json() : null;
    } catch { return null; }
  };
  const motivo = (e) => String((e && e.message) || e).slice(0, 120);

  // 1) nada foi editado no n8n desde a exportação? e quem estava ativo?
  const antes = new Map();
  for (const { original } of fluxos) {
    let r;
    try { r = await pedir(`${base}/workflows/${original.id}`, { headers: cab }); } catch (e) {
      throw new Error(`GET ${rotulo(original)}: falha de rede (${motivo(e)}). Nada foi aplicado.`);
    }
    if (!r.ok) throw new Error(`GET ${original.id}: HTTP ${r.status}. Nada foi aplicado.`);
    const vivo = await r.json().catch(() => { throw new Error(`GET ${rotulo(original)}: a resposta não é JSON. Nada foi aplicado.`); });
    if (!vivo.updatedAt || vivo.updatedAt !== original.updatedAt) {
      throw new Error(`${rotulo(original)}: editado no n8n depois da exportação (${original.updatedAt} → ${vivo.updatedAt}); exporte de novo. Nada foi aplicado.`);
    }
    if (typeof vivo.active !== 'boolean') throw new Error(`${rotulo(original)}: o GET não trouxe \`active\`; sem ele não dá para devolver o fluxo ao estado de antes. Nada foi aplicado.`);
    antes.set(original.id, vivo.active);
  }
  const parados = fluxos.filter(({ original }) => antes.get(original.id) === false).map(({ original }) => rotulo(original));
  if (parados.length && !incluirParados) {
    throw new Error(`fluxo(s) PARADO(s): ${parados.join(', ')}. O PUT reativa o fluxo e, com o nó nativo de WhatsApp, mexe na inscrição de webhook do app na Meta (README do rastreio §10.3/10.4). Aplique estes à mão, ou rode de novo com --incluir-parados depois de conferir GET /<app>/subscriptions. Nada foi aplicado.`);
  }

  // 2) só então os PUT, um fluxo por vez, cada um devolvido ao estado de antes
  const feitos = [];
  const ja = () => `já aplicados: ${feitos.join(', ') || 'nenhum'}`;
  const situacao = (novo, agora) => (agora
    ? `antes: active=${antes.get(novo.id)}; agora: active=${agora.active}, updatedAt=${agora.updatedAt}`
    : `antes: active=${antes.get(novo.id)}; estado ATUAL DESCONHECIDO (não consegui ler o n8n)`);
  for (const { novo } of fluxos) {
    const settings = Object.fromEntries(Object.entries(novo.settings || {}).filter(([k]) => SETTINGS_ACEITAS.includes(k)));
    const perdidas = Object.keys(novo.settings || {}).filter((k) => !SETTINGS_ACEITAS.includes(k));
    if (perdidas.length) aviso(`${rotulo(novo)}: a API pública não aceita estas settings e elas voltam ao padrão: ${perdidas.join(', ')}. Confira no n8n depois.`);
    let r;
    try {
      r = await pedir(`${base}/workflows/${novo.id}`, {
        method: 'PUT', headers: cab,
        body: JSON.stringify({ name: novo.name, nodes: novo.nodes, connections: novo.connections, settings }),
      });
    } catch (e) {
      // a rede caiu no meio: o PUT pode ter chegado ao n8n e o fluxo pode ter sido salvo, ativado ou parado
      const agora = await lerEstado(novo.id);
      throw new Error(`${rotulo(novo)}: falha de rede no PUT (${motivo(e)}). O PUT PODE ter chegado ao n8n (${situacao(novo, agora)}). Confira este fluxo no n8n antes de repetir. ${ja()}`);
    }
    if (!r.ok) {
      // o PUT pode ter salvo o fluxo e falhado na reativação do webhook: diga em que pé ficou
      const agora = await lerEstado(novo.id);
      throw new Error(`${rotulo(novo)}: PUT HTTP ${r.status}. O fluxo PODE ter sido salvo e estar parado (${situacao(novo, agora)}). Confira no n8n. ${ja()}`);
    }
    feitos.push(novo.id); // o PUT já gravou: daqui em diante qualquer erro precisa listar este fluxo em "já aplicados"
    const resposta = await r.json().catch(() => ({}));
    let ativoAgora = resposta.active;
    if (typeof ativoAgora !== 'boolean') ativoAgora = ((await lerEstado(novo.id)) || {}).active;
    const estavaAtivo = antes.get(novo.id);
    if (!estavaAtivo && ativoAgora !== false) {
      let resp = {};
      let status = 'rede';
      try {
        const d = await pedir(`${base}/workflows/${novo.id}/deactivate`, { method: 'POST', headers: cab });
        status = d.status;
        resp = d.ok ? await d.json().catch(() => ({})) : {};
      } catch (e) { status = `falha de rede: ${motivo(e)}`; }
      if (resp.active !== false) {
        const agora = await lerEstado(novo.id);
        throw new Error(`${rotulo(novo)}: estava PARADO, o PUT o reativou e não consegui parar de novo (${status}; ${situacao(novo, agora)}). Pare à mão no n8n agora. ${ja()}`);
      }
    } else if (estavaAtivo && ativoAgora !== true) {
      throw new Error(`${rotulo(novo)}: estava ATIVO e ${ativoAgora === false ? 'ficou parado' : 'não consegui confirmar o estado'} depois do PUT. Confira e ative à mão no n8n agora. ${ja()}`);
    }
  }
  return feitos;
}
