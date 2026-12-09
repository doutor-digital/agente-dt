import type { Request } from 'express';

export async function ruim1(req: Request) {
  const url = String(req.body?.url ?? '');
  // ruleid: agente-url-de-fora-sem-lista-de-permitidos
  return fetch(url, { headers: { Authorization: 'Bearer x' } });
}

export async function ruim2(req: Request) {
  // ruleid: agente-url-de-fora-sem-lista-de-permitidos
  return axios.get(req.query.destino as string);
}

export async function bom1(req: Request) {
  const url = String(req.body?.url ?? '');
  if (!urlPermitida(url)) throw new Error('não');
  // ok: agente-url-de-fora-sem-lista-de-permitidos
  return fetch(url, { method: 'GET' });
}

export async function bom2(req: Request) {
  const id = String(req.params.id);
  // ok: agente-url-de-fora-sem-lista-de-permitidos
  return fetch('https://api.exemplo.invalid/leads/' + 'fixo', { method: 'GET' });
}

export async function bom3(req: Request) {
  const unitId = String(req.query.unitId);
  const url = `${env.DASHBOARD_API_URL.replace(/\/$/, '')}/internal/kpis?unitId=${unitId}`;
  // ok: agente-url-de-fora-sem-lista-de-permitidos
  return fetch(url, { headers: { 'X-Admin-Key': env.KEY } });
}
