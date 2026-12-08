// Roda DENTRO do container do n8n (o token da Araguaína só existe lá):
//   docker exec -i <worker> node - "<id1,id2,...>" < resolver-anuncios-no-container.js > anuncios.json
// Saída: JSON {id: {name, campaign:{id,name}, adset:{id,name}} | null}. Nunca imprime o token.
const ids = (process.argv[2] || '').split(',').filter(Boolean);
const tok = process.env.META_ADS_TOKEN_ARAGUAINA;
(async () => {
  if (!tok) { console.error('META_ADS_TOKEN_ARAGUAINA ausente neste container'); process.exit(1); }
  const out = {};
  for (const id of ids) {
    if (!/^[0-9]+$/.test(id)) { out[id] = null; continue; }
    try {
      const r = await fetch(`https://graph.facebook.com/v23.0/${id}?fields=id,name,campaign{id,name},adset{id,name}`, { headers: { Authorization: `Bearer ${tok}` } });
      const j = await r.json();
      out[id] = j.id ? { name: j.name, campaign: j.campaign || null, adset: j.adset || null } : null;
    } catch (e) { out[id] = null; }
  }
  console.log(JSON.stringify(out));
})();
