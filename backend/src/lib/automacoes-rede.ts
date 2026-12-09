/**
 * A «Visão da rede» da aba Automações: para cada automação do catálogo, o estado EFETIVO em cada unidade ativa.
 *
 * Pedido do João (09/12/2026): «oq são cada uma dessas chaves? precisa ter um lugar onde a gente possa ver e explicar oq é cada uma». A aba por
 * unidade respondia «o que a Serra tem ligado»; faltava a pergunta inversa («onde esta chave está ligada?») e a de «o que está parado no papel
 * e desde quando». Esta função só MONTA a resposta: o estado vem de `panoramaDaUnidade` (a mesma regra da tela por unidade e dos workers —
 * nada de reimplementar «ligado, só no papel ou desligado» aqui), e a data/autor vêm da própria linha de `unit_automacoes`.
 *
 * Sem dado de paciente, sem segredo: só o catálogo (texto escrito pela equipe), os nomes das unidades e quem mexeu na chave.
 */
import { AUTOMACOES, type Risco } from './automacoes.js';
import { panoramaDaUnidade, type Estado } from './automacoes-estado.js';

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
}

/**
 * O estado de UMA automação em UMA unidade.
 * `origem`: `banco` = alguém decidiu pela tela (há autor e data); `padrao` = ninguém gravou nada, vale o padrão do catálogo ou o `.env` do
 * servidor — e aí NÃO existe data («há quantos dias está no papel» não tem resposta, e a tela diz «padrão do catálogo»).
 */
export interface CelulaDaRede {
  slug: string;
  estado: Estado;
  origem: 'banco' | 'padrao';
  /** A unidade está fora desta automação por regra do código (estado sempre «desligado», sem como ligar). */
  fora: boolean;
  atualizadoPor: string | null;
  /** ISO. Só quando `origem === 'banco'`. */
  atualizadoEm: string | null;
}

export interface AutomacaoDaRede {
  id: string;
  nome: string;
  oQueFaz: string;
  pegadinha: string | null;
  risco: Risco;
  temSeco: boolean;
  exigeSecoAntes: boolean;
  quandoVazio: 'desligado' | 'todas' | 'seco';
  /** Contagem sobre as unidades ativas (já considerando `fora` como desligada). */
  resumo: Record<Estado, number>;
  porUnidade: CelulaDaRede[];
}

export interface VisaoDaRede {
  geradoEm: string;
  unidades: UnidadeAtiva[];
  automacoes: AutomacaoDaRede[];
}

const chave = (slug: string, automacao: string) => `${slug}\u0000${automacao}`;

/**
 * `ambiente` existe para o teste fixar as variáveis de ambiente; em produção é o `process.env` do processo (o mesmo que a tela por unidade lê).
 * O mapa de estados gravados vem do cache de `automacoes-estado` — quem chama deve ter chamado `recarregarAutomacoes()` antes.
 */
export function montarVisaoDaRede(
  unidades: UnidadeAtiva[],
  linhas: LinhaGravada[],
  agora: Date = new Date(),
  ambiente: NodeJS.ProcessEnv = process.env,
): VisaoDaRede {
  const gravadas = new Map(linhas.map((l) => [chave(l.slug, l.automacao), l]));
  // um panorama por unidade (158 linhas cada), e depois transposto: a regra de estado roda uma vez por par unidade × automação
  const panoramas = unidades.map((u) => new Map(panoramaDaUnidade(u.slug, ambiente).map((l) => [l.id, l])));

  const automacoes = AUTOMACOES.map((a): AutomacaoDaRede => {
    const resumo: Record<Estado, number> = { ligado: 0, seco: 0, desligado: 0 };
    const porUnidade = unidades.map((u, i): CelulaDaRede => {
      const linha = panoramas[i]!.get(a.id)!;
      resumo[linha.estado]++;
      // sem decisão da tela (ou unidade fora por regra do código) não há data nem autor: o que vale é o catálogo/.env
      const g = linha.vemDoAmbiente || linha.fora ? undefined : gravadas.get(chave(u.slug, a.id));
      return {
        slug: u.slug,
        estado: linha.estado,
        origem: linha.vemDoAmbiente || linha.fora ? 'padrao' : 'banco',
        fora: linha.fora,
        atualizadoPor: g?.atualizadoPor ?? null,
        atualizadoEm: g ? g.atualizadoEm.toISOString() : null,
      };
    });
    return {
      id: a.id,
      nome: a.nome,
      oQueFaz: a.oQueFaz,
      pegadinha: a.pegadinha ?? null,
      risco: a.risco,
      temSeco: a.temSeco,
      exigeSecoAntes: a.exigeSecoAntes === true,
      quandoVazio: a.quandoVazio,
      resumo,
      porUnidade,
    };
  });

  return { geradoEm: agora.toISOString(), unidades, automacoes };
}
