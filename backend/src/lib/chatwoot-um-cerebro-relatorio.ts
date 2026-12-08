/**
 * Relatório do portão `chatwoot-um-cerebro` (função pura; o script `src/scripts/um-cerebro-relatorio.ts` lê o banco e imprime): por conversa, o que SAIU
 * (a linha da régua) × o que o cérebro FARIA (a linha `cerebro:<regra>`). Sem nome e sem telefone: só o número da conversa. O texto que a Sofia adaptaria
 * só aparece com `comTextos` e só com os dígitos longos mascarados — ELE PODE TRAZER O PRIMEIRO NOME DO PACIENTE: é para ler no terminal, nunca para colar em chat, PR ou arquivo.
 */
import { PREFIXO_DO_REGISTRO } from './chatwoot-um-cerebro.js';

export interface LinhaDoBanco {
  caixa: number;
  conversationId: number;
  regra: string;
  chave: string;
  modo: string;
  texto: string;
  criadoEm: Date;
}

export interface LinhaDoRelatorio {
  conversa: number;
  regra: string;
  em: Date;
  /** o que aconteceu de verdade com o envio */
  saiu: 'saiu' | 'nao-saiu' | 'calado-pelo-cerebro' | 'sem-linha-da-regua';
  /** o que o cérebro faria (seco) ou fez (ligado) */
  cerebro: 'mandaria-igual' | 'adaptaria' | 'calaria' | 'mandou-igual' | 'adaptou' | 'calou' | 'nao-aplicou';
  motivo: string;
  detalhe: string;
  novo: string | null;
  divergenciaDeEtapa: string | null;
  /** `texto-recusado:<motivo>`: a Sofia escreveu e o texto não passou na conferência */
  recusa: string | null;
  /** `agenda-sem-confirmar`: a franquia não respondeu e a mensagem seguiu com o dado do campo */
  ressalvas: string[];
  /** seco = só registro; ligado = aplicado */
  modo: string;
}

export const mascarar = (t: string): string => t.replace(/\d{6,}/g, (m) => `…${m.slice(-2)}`);

const lerJson = (texto: string): Record<string, any> | null => {
  try {
    const o = JSON.parse(texto);
    return o && typeof o === 'object' ? o : null;
  } catch {
    return null;
  }
};

export function relatorio(linhas: readonly LinhaDoBanco[], comTextos = false): LinhaDoRelatorio[] {
  const regua = new Map<string, LinhaDoBanco>();
  for (const l of linhas) if (!l.regra.startsWith(PREFIXO_DO_REGISTRO)) regua.set(`${l.conversationId}|${l.regra}|${l.chave}`, l);
  const saida: LinhaDoRelatorio[] = [];
  for (const l of linhas) {
    if (!l.regra.startsWith(PREFIXO_DO_REGISTRO)) continue;
    const regra = l.regra.slice(PREFIXO_DO_REGISTRO.length);
    const j = lerJson(l.texto);
    if (!j) continue;
    const orig = regua.get(`${l.conversationId}|${regra}|${l.chave}`);
    const ligado = l.modo === 'ligado';
    const v = String(j.v);
    const saiu: LinhaDoRelatorio['saiu'] = !orig ? 'sem-linha-da-regua' : orig.modo === 'calado' ? 'calado-pelo-cerebro' : orig.modo === 'ligado' ? 'saiu' : 'nao-saiu';
    const cerebro: LinhaDoRelatorio['cerebro'] =
      v === 'calar' ? (ligado ? 'calou' : 'calaria') : v === 'adaptar' ? (!ligado ? 'adaptaria' : saiu === 'saiu' ? 'adaptou' : 'nao-aplicou') : ligado ? 'mandou-igual' : 'mandaria-igual';
    const dv = j.etapa && typeof j.etapa === 'object' ? `${String(j.etapa.etapaDoCartao)} → ${String(j.etapa.etapaSugerida)} (${String(j.etapa.porque)})` : null;
    saida.push({
      conversa: l.conversationId,
      regra,
      em: l.criadoEm,
      saiu,
      cerebro,
      motivo: String(j.motivo ?? ''),
      detalhe: String(j.detalhe ?? ''),
      novo: comTextos && typeof j.novo === 'string' ? mascarar(j.novo) : null,
      divergenciaDeEtapa: dv,
      recusa: typeof j.recusa === 'string' ? j.recusa : null,
      ressalvas: Array.isArray(j.ressalvas) ? j.ressalvas.map(String) : [],
      modo: l.modo,
    });
  }
  return saida.sort((a, b) => a.conversa - b.conversa || a.em.getTime() - b.em.getTime());
}

export function totais(r: readonly LinhaDoRelatorio[]): Record<string, number> {
  const t: Record<string, number> = {};
  for (const l of r) {
    const k = l.cerebro === 'calaria' || l.cerebro === 'calou' ? `${l.cerebro} (${l.motivo})` : l.cerebro;
    t[k] = (t[k] ?? 0) + 1;
    // o que a conferência nova pegou, em chave própria (a mesma linha também conta na de cima)
    if (l.recusa) t[l.recusa] = (t[l.recusa] ?? 0) + 1;
    for (const ressalva of l.ressalvas) t[ressalva] = (t[ressalva] ?? 0) + 1;
  }
  return t;
}
