/**
 * O DETECTOR DE MODELO IGNORADO (Modelos inteligentes, entrega A). PURO e só MEDE: depois que a resposta do turno está pronta, compara com o catálogo e diz o que aconteceu.
 * Nunca refaz a resposta (refazer é a entrega B).
 *
 *   usou-modelo                 — a resposta contém quase todo o texto de um modelo disponível (SEMELHANÇA_MINIMA das palavras do modelo);
 *   livre-com-modelo-disponivel — escreveu por conta própria havendo modelo disponível cuja FINALIDADE cobre a situação;
 *   nenhum-serve                — consultou os modelos e não usou nenhum: a escolha foi dela (a frase da situação vem da própria IA; os candidatos por gatilho ficam gravados para quem quiser discordar);
 *   livre-sem-modelo            — escreveu livre e não havia modelo para aquilo.
 *
 * «Cobre a situação», sem modelo de linguagem: o único sinal determinístico que existe é o GATILHO que a clínica cadastrou aparecer na fala do paciente. Ele serve para MEDIR (é a
 * mesma régua da medição de 10/12/2026: ver o PR), nunca para decidir o que sai. Quem escolhe o modelo é a IA, pelo contexto, na ferramenta `consultar_modelos`.
 * A régua de semelhança é a mesma da medição do «antes»: fração das palavras DISTINTAS do modelo (3 letras ou mais, sem acento nem pontuação) presentes na resposta.
 */
import { aSofiaPodeUsar, type ItemDoCatalogo } from './modelos-catalogo.js';

export const SEMELHANCA_MINIMA = 0.85;
/** Modelo com menos palavras que isto não prova nada («Atende sim!»): a semelhança dele é sempre 0. */
export const MIN_PALAVRAS_DO_MODELO = 4;

export type Decisao = 'usou-modelo' | 'livre-com-modelo-disponivel' | 'nenhum-serve' | 'livre-sem-modelo';

export interface Veredito {
  decisao: Decisao;
  modeloId: string | null;
  /** os modelos que cobriam a situação (os mesmos do `livre-com-modelo-disponivel`) */
  candidatos: string[];
  semelhanca: number | null;
}

const normalizar = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const palavras = (s: string): Set<string> => new Set(normalizar(s).split(' ').filter((w) => w.length >= 3));

/** Que parte das palavras do modelo está na resposta (0 a 1). */
export function semelhancaComOModelo(modelo: string, resposta: string): number {
  const m = palavras(modelo);
  if (m.size < MIN_PALAVRAS_DO_MODELO) return 0;
  const r = palavras(resposta);
  let comuns = 0;
  for (const w of m) if (r.has(w)) comuns++;
  return comuns / m.size;
}

/** Alguma palavra-gatilho está na fala (palavra inteira, sem acento nem caixa)? */
export function gatilhoNaFala(fala: string, gatilhos: readonly string[]): boolean {
  const f = ` ${normalizar(fala)} `;
  return gatilhos.some((g) => {
    const n = normalizar(g);
    return n.length > 0 && f.includes(` ${n} `);
  });
}

export function detectar(a: { resposta: string; fala: string; disponiveis: readonly ItemDoCatalogo[]; consultou: boolean }): Veredito {
  let melhor: { id: string; s: number } | null = null;
  for (const i of a.disponiveis) {
    const s = semelhancaComOModelo(i.texto, a.resposta);
    if (s >= SEMELHANCA_MINIMA && (!melhor || s > melhor.s)) melhor = { id: i.id, s };
  }
  if (melhor) return { decisao: 'usou-modelo', modeloId: melhor.id, candidatos: [], semelhanca: melhor.s };
  const candidatos = a.disponiveis.filter((i) => aSofiaPodeUsar(i) && i.gatilhos.length > 0 && gatilhoNaFala(a.fala, i.gatilhos)).map((i) => i.id);
  // Consultou e não usou: foi uma ESCOLHA dela (o modelo pode dizer «não use para isto»), então não é «ignorou» — fica `nenhum-serve`. Os candidatos seguem gravados para quem ler o caso poder discordar.
  if (a.consultou) return { decisao: 'nenhum-serve', modeloId: null, candidatos, semelhanca: null };
  if (candidatos.length > 0) return { decisao: 'livre-com-modelo-disponivel', modeloId: null, candidatos, semelhanca: null };
  return { decisao: 'livre-sem-modelo', modeloId: null, candidatos: [], semelhanca: null };
}
