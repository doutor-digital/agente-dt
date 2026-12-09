/**
 * O `return_url` do widget só pode apontar para a conta Kommo da própria unidade.
 *
 * O cliente do Kommo manda `Authorization: Bearer <token da unidade>` em TODA requisição, inclusive para uma URL absoluta (axios ignora o `baseURL` nesse caso).
 * Como o `return_url` vinha do corpo da chamada ao widget sem conferência, quem chamasse o widget com um `return_url` próprio recebia o token da unidade.
 *
 * O que o Kommo manda de verdade (developers.kommo.com, «Salesbot» → `widget_request` e «SalesBot widget block execution confirmation»):
 * `https://<subdominio>.kommo.com/api/v4/salesbot/<bot>/continue/<id>` — servidor `https://{subdomain}.kommo.com`, caminho `/api/v4/{bot}/{bot_id}/continue/{continue_id}`.
 * O nosso cliente só fala com `https://<subdominio>.kommo.com` (ver `buildHttp`), então aceitar mais que isso não serve a nenhum tráfego legítimo.
 * Por isso: https, sem usuário/senha, sem porta, host IGUAL a `<subdominio-da-unidade>.kommo.com` e caminho dentro de `/api/v4/`.
 */
export function returnUrlDoKommoConfere(returnUrl: unknown, subdominioDaUnidade: string | null | undefined): boolean {
  if (typeof returnUrl !== 'string' || returnUrl.length === 0 || returnUrl.length > 2048) return false;
  const sub = (subdominioDaUnidade ?? '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(sub)) return false;
  let u: URL;
  try {
    u = new URL(returnUrl);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  if (u.username || u.password || u.port) return false;
  if (u.hostname.toLowerCase() !== `${sub}.kommo.com`) return false;
  return u.pathname.startsWith('/api/v4/') && !u.pathname.includes('..');
}
