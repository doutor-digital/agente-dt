/**
 * A «Visão da rede» da aba Automações: para cada automação do catálogo, o estado EFETIVO em cada unidade ativa.
 *
 * Pedido do João (09/12/2026): «oq são cada uma dessas chaves? precisa ter um lugar onde a gente possa ver e explicar oq é cada uma». A aba por
 * unidade respondia «o que a Serra tem ligado»; faltava a pergunta inversa («onde esta chave está ligada?») e a de «o que está parado no papel
 * e desde quando». Esta função só MONTA a resposta: o estado vem de `panoramaDaUnidade` (a mesma regra da tela por unidade e dos workers —
 * nada de reimplementar «ligado, só no papel ou desligado» aqui), e a data/autor vêm da própria linha de `unit_automacoes`.
 *
 * Sem dado de paciente, sem segredo: só o catálogo (texto escrito pela equipe), os nomes das unidades e quem mexeu na chave. Do `.env` sai
 * SÓ a informação «esta unidade está na lista» (origem `ambiente`), nunca o valor da variável.
 *
 * FORMATO COMPACTO (a primeira versão repetia o texto do catálogo em cada célula: ~1 MB com 34 unidades). O catálogo vai UMA vez, e o estado
 * vai numa matriz de códigos de duas letras — ver `codigoDaCelula`. Quem mexeu e quando vai à parte (`mudancas`), só para as células de
 * origem `banco`.
 */
import { AUTOMACOES, type Risco } from './automacoes.js';
import { naListaDoAmbiente, panoramaDaUnidade, type Estado } from './automacoes-estado.js';
import { unidadeDona } from '../agent/rede-doutor-hernia.js';

/** O que o banco guardou sobre a última decisão da tela numa unidade (`unit_automacoes`). */
export interface LinhaGravada {
  slug: string;
  automacao: string;
  atualizadoPor: string | null;
  atualizadoEm: Date;
}

export interface UnidadeAtiva {
  id: string;
  slug: string;
  nome: string;
  /** `units.category`: «saude» ou vazio nas clínicas. Só entra no critério de `tipoDaUnidade`. */
  category?: string | null;
}

/** Clínica da rede, ou conta auxiliar (as de campanha, financeiro, laboratório, teste…) — a tela conta só as clínicas e mostra as outras à parte. */
export type TipoDaUnidade = 'clinica' | 'auxiliar';

const PREFIXO_DA_REDE = 'doutor-hernia-';

/**
 * Clínica = unidade da rede Doutor Hérnia (`doutor-hernia-*`) que NÃO é conta compartilhada de outra (`*-resgate`, `*-financeiro`,
 * `*-tratamento`: `unidadeDona`, a mesma regra do relatório da rede) e cuja `category` é «saude» ou vazia (o critério do composer do prompt,
 * `ehClinica`). O resto — `default`, `laboratorio-kommo`, `doutor-digital`, `hm-tecnologia`, `magalhaes-advocacia`, as `*-resgate` — é auxiliar.
 * Não há lista fixa de slugs: unidade nova da rede entra sozinha como clínica.
 */
export function tipoDaUnidade(u: Pick<UnidadeAtiva, 'slug' | 'category'>): TipoDaUnidade {
  const slug = String(u.slug ?? '').trim().toLowerCase();
  if (unidadeDona(slug) !== slug) return 'auxiliar';
  const categoria = u.category?.trim();
  if (categoria && categoria !== 'saude') return 'auxiliar';
  return slug.startsWith(PREFIXO_DA_REDE) ? 'clinica' : 'auxiliar';
}

/**
 * Origem do estado de uma célula:
 *  - `b` banco: alguém decidiu pela tela (existe autor e data);
 *  - `a` ambiente: ninguém gravou nada, mas a unidade está na lista (ou no `*`) da variável de ambiente do servidor — sem data;
 *  - `p` padrão: ninguém gravou nada e a unidade não está em lista nenhuma: vale o padrão do catálogo — sem data;
 *  - `f` fora: a unidade está fora desta automação por regra do código (estado sempre desligado).
 */
export type OrigemDaCelula = 'banco' | 'ambiente' | 'padrao' | 'fora';

export const LETRA_DO_ESTADO: Readonly<Record<Estado, string>> = { ligado: 'l', seco: 's', desligado: 'd' };
export const LETRA_DA_ORIGEM: Readonly<Record<OrigemDaCelula, string>> = { banco: 'b', ambiente: 'a', padrao: 'p', fora: 'f' };

/** `ls` = ligado pela tela · `sp` = só no papel por padrão · `da` = desligado… (estado + origem). */
export const codigoDaCelula = (estado: Estado, origem: OrigemDaCelula): string => LETRA_DO_ESTADO[estado] + LETRA_DA_ORIGEM[origem];

export interface AutomacaoDoCatalogo {
  id: string;
  nome: string;
  /** UMA frase de gente (até 120 caracteres): o que a clínica percebe com a chave ligada. A tela mostra esta primeiro. */
  resumo: string;
  oQueFaz: string;
  pegadinha: string | null;
  risco: Risco;
  temSeco: boolean;
  exigeSecoAntes: boolean;
  quandoVazio: 'desligado' | 'todas' | 'seco';
}

/** Quem mexeu e quando numa célula de origem `banco`: `a` = posição da automação, `u` = posição da unidade. */
export interface Mudanca {
  a: number;
  u: number;
  por: string | null;
  /** ISO */
  em: string;
}

export interface VisaoDaRede {
  geradoEm: string;
  unidades: Array<{ id: string; slug: string; nome: string; tipo: TipoDaUnidade }>;
  /** O catálogo, uma vez. */
  automacoes: AutomacaoDoCatalogo[];
  /** `estados[i][j]` = código (`codigoDaCelula`) da automação `i` na unidade `j`. */
  estados: string[][];
  mudancas: Mudanca[];
}

const chave = (slug: string, automacao: string) => `${slug}\u0000${automacao}`;

/**
 * `ambiente` existe para o teste fixar as variáveis de ambiente; em produção é o `process.env` do processo (o mesmo que a tela por unidade lê).
 * O mapa de estados gravados vem do cache de `automacoes-estado` — quem chama deve ter chamado `recarregarAutomacoes()` ANTES de ler `linhas`.
 */
export function montarVisaoDaRede(
  unidades: UnidadeAtiva[],
  linhas: LinhaGravada[],
  agora: Date = new Date(),
  ambiente: NodeJS.ProcessEnv = process.env,
): VisaoDaRede {
  const gravadas = new Map(linhas.map((l) => [chave(l.slug, l.automacao), l]));
  // um panorama por unidade (uma linha por automação), e depois transposto: a regra de estado roda uma vez por par unidade × automação
  const panoramas = unidades.map((u) => new Map(panoramaDaUnidade(u.slug, ambiente).map((l) => [l.id, l])));

  const mudancas: Mudanca[] = [];
  const estados = AUTOMACOES.map((a, i) =>
    unidades.map((u, j) => {
      const linha = panoramas[j]!.get(a.id)!;
      let origem: OrigemDaCelula;
      if (linha.fora) origem = 'fora';
      else if (!linha.vemDoAmbiente) origem = 'banco';
      // sem decisão da tela: ou a unidade está na lista da variável de ambiente (só isso sai daqui, nunca o valor), ou vale o padrão do catálogo
      else origem = naListaDoAmbiente(u.slug, linha.ambiente) ? 'ambiente' : 'padrao';
      if (origem === 'banco') {
        const g = gravadas.get(chave(u.slug, a.id));
        if (g) mudancas.push({ a: i, u: j, por: g.atualizadoPor, em: g.atualizadoEm.toISOString() });
      }
      return codigoDaCelula(linha.estado, origem);
    }),
  );

  return {
    geradoEm: agora.toISOString(),
    unidades: unidades.map((u) => ({ id: u.id, slug: u.slug, nome: u.nome, tipo: tipoDaUnidade(u) })),
    automacoes: AUTOMACOES.map((a) => ({
      id: a.id,
      nome: a.nome,
      resumo: a.resumo,
      oQueFaz: a.oQueFaz,
      pegadinha: a.pegadinha ?? null,
      risco: a.risco,
      temSeco: a.temSeco,
      exigeSecoAntes: a.exigeSecoAntes === true,
      quandoVazio: a.quandoVazio,
    })),
    estados,
    mudancas,
  };
}
