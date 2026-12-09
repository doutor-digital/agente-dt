// Roda DENTRO do container do n8n (o token da Araguaína só existe lá):
//   docker exec -i <worker> node - "<id1,id2,...>" < resolver-anuncios-no-container.js > anuncios.json
// Saída (stdout): JSON {id: {name, campaign:{id,name}, adset:{id,name}} | null}. Nunca imprime o token.
// stderr: o motivo de cada null (status HTTP / código do Graph), para token vencido ou limite de chamadas não parecer «anúncio ilegível».
// Sai com código 2 se TODOS vierem null, se algum voltar com limite de chamadas (códigos 4, 17, 32, 613) ou com 5xx/timeout: o resultado não é confiável.
const ids = (process.argv[2] || '').split(',').filter(Boolean);
const tok = process.env.META_ADS_TOKEN_ARAGUAINA;
const LIMITE = new Set([4, 17, 32, 613]);
(async () => {
  if (!tok) { console.error('META_ADS_TOKEN_ARAGUAINA ausente neste container'); process.exit(1); }
  const out = {};
  let limite = false;
  let instavel = false; // 5xx ou timeout: o null pode ser falha passageira, não anúncio ilegível
  for (const id of ids) {
    if (!/^[0-9]+$/.test(id)) { out[id] = null; continue; }
    try {
      const r = await fetch(`https://graph.facebook.com/v23.0/${id}?fields=id,name,campaign{id,name},adset{id,name}`, { headers: { Authorization: `Bearer ${tok}` }, signal: AbortSignal.timeout(15000) });
      const j = await r.json();
      if (r.ok && j.id) { out[id] = { name: j.name, campaign: j.campaign || null, adset: j.adset || null }; continue; }
      out[id] = null;
      const codigo = j.error && j.error.code;
      if (LIMITE.has(codigo)) limite = true;
      if (r.status >= 500) instavel = true;
      console.error(`${id}: HTTP ${r.status} codigo=${codigo} sub=${j.error && j.error.error_subcode}`);
    } catch (e) { out[id] = null; instavel = true; console.error(`${id}: ${e.name}`); }
  }
  console.log(JSON.stringify(out));
  const resolvidos = Object.values(out).filter(Boolean).length;
  if (limite || instavel || (ids.length && !resolvidos)) { console.error(`NÃO CONFIÁVEL: ${resolvidos}/${ids.length} resolvidos${limite ? ', com limite de chamadas' : ''}${instavel ? ', com erro 5xx ou timeout' : ''}`); process.exit(2); }
})();
