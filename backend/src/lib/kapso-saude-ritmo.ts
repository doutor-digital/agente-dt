/**
 * O ritmo das leituras da SAÚDE do número no Kapso (`GET /whatsapp/phone_numbers/<id>/health`).
 *
 * A doc do Kapso: no máximo 5 por segundo e 60 por minuto POR PROJETO, divididos entre todas as chaves e todos os leitores (o alarme de número caído e o vigia de caixa
 * lêem a saúde, no mesmo processo). Acima disso a resposta é 429 antes de a Meta ser consultada. Com ~10 unidades cabe folgado; com 300 clínicas uma varredura que lê
 * todo mundo de uma vez estoura o limite e vira cegueira em massa.
 *
 * Aqui mora o que os dois leitores dividem (um módulo só, porque o limite também é um só):
 *  - ESPAÇO entre leituras (padrão 1,5 s ≈ 40 por minuto no máximo, e nunca perto de 5 por segundo): cada leitor pede a sua vaga;
 *  - 429 = PAUSA (disjuntor, Nygard): quem recebe 429 anota o `Retry-After` (padrão 60 s) e NINGUÉM lê a saúde até passar. Leitura que não saiu é «não leu», nunca «caiu».
 */
export const ESPACO_PADRAO_MS = 1500;
const PAUSA_PADRAO_MS = 60_000;
const PAUSA_MAXIMA_MS = 300_000;

let proximaVagaEm = 0;
let pausadoAte = 0;

/** O espaço entre leituras: `KAPSO_SAUDE_ESPACO_MS` (0 a 60000), padrão 1500. Lido a cada pedido (o teste zera). */
export function espacoEntreLeituras(env: NodeJS.ProcessEnv = process.env): number {
  const bruto = env.KAPSO_SAUDE_ESPACO_MS;
  if (bruto === undefined || bruto.trim() === '') return ESPACO_PADRAO_MS;
  const n = Number(bruto);
  return Number.isFinite(n) && n >= 0 && n <= 60_000 ? n : ESPACO_PADRAO_MS;
}

export function emPausaPor429(agora: number = Date.now()): boolean {
  return agora < pausadoAte;
}

/** O Kapso respondeu 429: ninguém lê a saúde pelo tempo do `Retry-After` (segundos; padrão 60 s, no máximo 5 min). */
export function registrar429(retryAfter: unknown, agora: number = Date.now()): void {
  const s = Number(retryAfter);
  const ms = Number.isFinite(s) && s > 0 ? Math.min(s * 1000, PAUSA_MAXIMA_MS) : PAUSA_PADRAO_MS;
  pausadoAte = Math.max(pausadoAte, agora + ms);
}

/**
 * Pede a vaga de UMA leitura de saúde: espera a sua vez (um espaço depois da anterior) e devolve true; devolve false, sem esperar, se o Kapso mandou 429 e a pausa não passou
 * (ou se ela começou enquanto esperava). Quem recebe false trata como «não leu».
 */
export async function pedirVagaDaSaude(): Promise<boolean> {
  const agora = Date.now();
  if (emPausaPor429(agora)) return false;
  const minha = Math.max(agora, proximaVagaEm);
  proximaVagaEm = minha + espacoEntreLeituras();
  if (minha > agora) await new Promise<void>((r) => setTimeout(r, minha - agora));
  return !emPausaPor429();
}

/** Só para teste. */
export function esquecerORitmo(): void {
  proximaVagaEm = 0;
  pausadoAte = 0;
}
