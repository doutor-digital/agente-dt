/**
 * QUEM MUDOU A ETAPA: o registro curto das gravações de etapa feitas pelo NOSSO código (Sofia, agenda, régua, «Perdido: motivo», parados, o conector…).
 *
 * A guarda de etapa (chatwoot-etapa-guarda.ts) só vale para a EQUIPE (pessoas). O aviso `conversation_updated` do Chatwoot não diz quem mudou a etapa; então o que
 * o código grava é anotado AQUI, antes da chamada sair (o aviso pode chegar antes da resposta), e a guarda ignora o eco. Nenhuma mudança «do sistema» é revertida.
 *
 * Por conta + conversa há uma LISTA de etapas (duas gravações seguidas, avisos fora de ordem): cada etapa vale `VALIDADE_MS` (3 min). Só memória (um reinício esquece:
 * no pior caso a guarda confere uma mudança do sistema logo depois do reinício, e só em seco/ligado da chave). Módulo puro: sem rede, sem banco.
 */

export const VALIDADE_MS = 3 * 60_000;
const TETO = 5000;

const semAcento = (t: string): string => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const chave = (conta: number, conversa: number): string => `${conta}:${conversa}`;

const marcas = new Map<string, Array<{ etapa: string; ate: number }>>();

function podar(agora: number): void {
  for (const [k, l] of marcas) {
    const vivas = l.filter((m) => m.ate > agora);
    if (vivas.length) marcas.set(k, vivas);
    else marcas.delete(k);
  }
}

/** O nosso código vai gravar (ou gravou) `etapa` nesta conversa. Chamado por `chamar` antes do POST. */
export function marcarEtapaDoSistema(conta: number, conversa: number, etapa: string, agora: number = Date.now()): void {
  if (!Number.isInteger(conta) || !Number.isInteger(conversa) || !etapa.trim()) return;
  if (marcas.size >= TETO) podar(agora);
  if (marcas.size >= TETO) marcas.clear(); // nunca cresce sem fim; esquecer é o lado seguro (a guarda confere de novo, e só age com a chave ligada)
  const k = chave(conta, conversa);
  const l = (marcas.get(k) ?? []).filter((m) => m.ate > agora);
  l.push({ etapa: semAcento(etapa), ate: agora + VALIDADE_MS });
  marcas.set(k, l);
}

/** Esta etapa foi gravada pelo nosso código há menos de 3 min? */
export function etapaFoiDoSistema(conta: number, conversa: number, etapa: string, agora: number = Date.now()): boolean {
  const e = semAcento(etapa);
  return (marcas.get(chave(conta, conversa)) ?? []).some((m) => m.ate > agora && m.etapa === e);
}

/** Só para os testes. */
export const esquecerAsMarcas = (): void => marcas.clear();
export const quantasMarcas = (): number => marcas.size;
