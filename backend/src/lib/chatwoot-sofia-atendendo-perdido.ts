/**
 * Correção única do «Sofia atendendo» em conversa que a régua «sem-resposta-24h» já deu como «Perdido»: até o conserto da régua
 * (executarInterna, chatwoot-regua-worker.ts) a etapa ia para «Perdido» e a etiqueta `sofia-atendendo` ficava, e a tela dizia «Sofia atendendo».
 *
 * Só TIRA a etiqueta `sofia-atendendo` de conversa ABERTA ou PENDENTE que traz a ASSINATURA da régua: etapa «Perdido» + motivo «Não interagiu» + etiqueta
 * `sem-resposta` (as três que `executarInterna` grava). Perdido por outro motivo («sem interesse», recusa…) NÃO entra: ali a Sofia pode estar atendendo de verdade
 * sem mudar a etapa. Quem volta de «Não interagiu» é resgate e sai de «Perdido», então a etapa separa «encerrada» de «sendo atendida». Não mexe em outra etiqueta, na etapa, no status nem na pausa
 * da Sofia, e não manda mensagem. Seco por padrão (`--aplicar` grava). A saída tem só números de conversa, sem nome nem telefone.
 */
import { ETIQUETA_SOFIA_ATENDENDO, encerrarAtendimento, type ConversaDoAtendimento, type PortaDoAtendimento } from './chatwoot-sofia-atendendo.js';

export const ETAPA_PERDIDO = 'Perdido';
export const MOTIVO_DA_REGUA = 'Não interagiu';
export const ETIQUETA_DA_REGUA = 'sem-resposta';

export interface ArgumentosDoPerdido {
  aplicar: boolean;
  /** só esta caixa; null = a conta inteira */
  caixa: number | null;
}

export function lerArgumentosDoPerdido(argv: string[]): ArgumentosDoPerdido {
  const r: ArgumentosDoPerdido = { aplicar: false, caixa: null };
  for (const a of argv) {
    let m: RegExpMatchArray | null;
    if (a === '--aplicar') r.aplicar = true;
    else if ((m = a.match(/^--caixa=(\d{1,6})$/))) r.caixa = Number(m[1]);
    else throw new Error(`opção inválida: ${a} (use --aplicar, --caixa=N)`);
  }
  if (r.caixa !== null && r.caixa <= 0) throw new Error('--caixa precisa ser maior que zero');
  return r;
}

/** O que a listagem do Chatwoot já mostra de cada conversa (sem ler uma a uma). */
export interface ItemDaLista {
  id: number;
  etapa: string;
  /** `motivo_nao_agendamento` */
  motivo: string;
  etiquetas: string[];
}

export interface PortasDoPerdido {
  /** conversas abertas e pendentes da conta (ou da caixa); `truncado` = parou no limite de páginas */
  listar(): Promise<{ itens: ItemDaLista[]; truncado: boolean }>;
  atendimento: PortaDoAtendimento;
}

export interface ResumoDoPerdido {
  lidas: number;
  /** abertas/pendentes com etapa «Perdido» E `sofia-atendendo` na listagem */
  comOsDois: number;
  /** as que a leitura fresca confirmou: é o que se tira (seco) ou o que se tentou tirar (`--aplicar`) */
  confirmadas: number;
  /** as que de fato perderam a etiqueta: sempre 0 no seco */
  tiradas: number;
  /** a leitura fresca mostrou que já não era o caso (outra etapa, resolvida, etiqueta já fora): a equipe/Sofia mexeu depois da listagem */
  jaNaoEra: number;
  falhou: number;
  truncado: boolean;
}

const marcaDaRegua = (etapa: unknown, motivo: unknown, etiquetas: readonly string[]): boolean =>
  etapa === ETAPA_PERDIDO && typeof motivo === 'string' && motivo.trim() === MOTIVO_DA_REGUA && etiquetas.includes(ETIQUETA_DA_REGUA) && etiquetas.includes(ETIQUETA_SOFIA_ATENDENDO);

const aindaEhOCaso = (c: ConversaDoAtendimento | null): boolean =>
  !!c && (c.status === 'open' || c.status === 'pending') && marcaDaRegua(c.lida.attrs.etapa, c.lida.attrs.motivo_nao_agendamento, c.lida.etiquetas);

export async function corrigirPerdidosComSofia(a: ArgumentosDoPerdido, p: PortasDoPerdido, log: (l: string) => void = () => undefined): Promise<ResumoDoPerdido> {
  const { itens, truncado } = await p.listar();
  const alvo = itens.filter((i) => marcaDaRegua(i.etapa, i.motivo, i.etiquetas));
  const r: ResumoDoPerdido = { lidas: itens.length, comOsDois: alvo.length, confirmadas: 0, tiradas: 0, jaNaoEra: 0, falhou: 0, truncado };
  for (const i of alvo) {
    try {
      // leitura fresca: a listagem pode estar velha (alguém pode ter movido a etapa, resolvido a conversa ou a etiqueta já ter saído). A Sofia que volta a atender
      // uma conversa Perdido (resgate) tira a conversa de «Perdido», então a etapa é o que separa «encerrada» de «sendo atendida».
      const fresca = await p.atendimento.conversa(i.id);
      if (!aindaEhOCaso(fresca)) {
        r.jaNaoEra++;
        log(`conversa ${i.id}: já não tem a marca da régua (Perdido + «Não interagiu» + etiquetas) — ignorada`);
        continue;
      }
      log(`conversa ${i.id}: ${a.aplicar ? 'tirar' : 'tiraria'} a etiqueta ${ETIQUETA_SOFIA_ATENDENDO}`);
      // só a nossa etiqueta, relendo a lista na fila de gravações da conversa
      if (a.aplicar && !(await encerrarAtendimento(i.id, p.atendimento))) {
        r.jaNaoEra++; // a etiqueta saiu por outro caminho entre a leitura e a gravação
        continue;
      }
      r.confirmadas++;
      if (a.aplicar) r.tiradas++;
    } catch (err) {
      r.falhou++;
      log(`conversa ${i.id}: FALHOU — ${err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200)}`);
    }
  }
  return r;
}
