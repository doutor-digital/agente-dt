/**
 * Endereços ASSINADOS das fotos e dos arquivos dos grupos. A tela põe `<img src>` e `<audio src>`, que não levam o login do Chatwoot: o servidor devolve, junto da lista que a pessoa logada pediu,
 * um endereço que vale por um tempo (HMAC com o segredo do servidor sobre conta + tipo + id + validade). Sem a assinatura (ou vencida) = 404. O endereço só existe para grupo ESCOLHIDO
 * (a lista só inclui esses) e é «estável» dentro de uma janela de 6 h (o navegador guarda a imagem), com validade de 6 a 12 h.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const JANELA_MS = 6 * 3_600_000;

function segredo(env: NodeJS.ProcessEnv): string | null {
  const s = String(env.SESSION_JWT_SECRET ?? '').trim();
  return s.length >= 16 ? s : null;
}
const assinar = (conta: number, tipo: string, id: string, exp: number, seg: string): string => createHmac('sha256', seg).update(`crm-grupos|${conta}|${tipo}|${id}|${exp}`).digest('base64url').slice(0, 32);

export type TipoDeArquivo = 'foto' | 'midia';

/** `id`: a chave da foto («g:<jid>», «p:<telefone>») ou, na mídia, «<jid>|<id da mensagem>». Devolve `{ e, s }` (validade e assinatura) ou null sem segredo no servidor. */
export function assinarArquivo(conta: number, tipo: TipoDeArquivo, id: string, agora: number, env: NodeJS.ProcessEnv = process.env): { e: number; s: string } | null {
  const seg = segredo(env);
  if (!seg) return null;
  const exp = (Math.floor(agora / JANELA_MS) + 2) * JANELA_MS;
  return { e: exp, s: assinar(conta, tipo, id, exp, seg) };
}

export function conferirArquivo(conta: number, tipo: TipoDeArquivo, id: string, e: unknown, s: unknown, agora: number, env: NodeJS.ProcessEnv = process.env): boolean {
  const seg = segredo(env);
  const exp = Number(e);
  if (!seg || !Number.isFinite(exp) || exp <= agora || typeof s !== 'string' || s.length !== 32) return false;
  const esperado = Buffer.from(assinar(conta, tipo, id, exp, seg));
  const recebido = Buffer.from(s);
  return esperado.length === recebido.length && timingSafeEqual(esperado, recebido);
}

/** O caminho (com consulta) do arquivo assinado, para pôr na resposta da lista. null = sem segredo no servidor (a tela cai nas iniciais). */
export function caminhoDoArquivo(conta: number, tipo: TipoDeArquivo, id: string, agora: number, env: NodeJS.ProcessEnv = process.env): string | null {
  const a = assinarArquivo(conta, tipo, id, agora, env);
  return a ? `/api/public/grupos-arquivo?conta=${conta}&t=${tipo}&id=${encodeURIComponent(id)}&e=${a.e}&s=${a.s}` : null;
}
