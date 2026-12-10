import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BrainCircuit,
  Building2,
  FileSearch,
  FlaskConical,
  GanttChartSquare,
  LayoutDashboard,
  MessageSquareText,
  TriangleAlert,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { MARCA_DO_DETALHE, aplicarParametros, modoDaNavegacao, slugCanonico, temDetalhe } from './navegacao';

/** Prefixo da seção no roteador do console (`hooks/useRoute.ts` mapeia `central-ia` → aba). */
export const BASE_DA_CENTRAL = '/central-ia';

export type IdDoModulo =
  | 'visao-geral'
  | 'nucleo'
  | 'inspetor'
  | 'modelos-de-mensagem'
  | 'linha-do-tempo'
  | 'erros'
  | 'clinicas'
  | 'avaliacao';

export interface Modulo {
  id: IdDoModulo;
  /** Trecho da URL: /central-ia/<slug>. */
  slug: string;
  rotulo: string;
  /** Uma frase: o que se resolve nesta tela. */
  proposito: string;
  icone: ComponentType<{ className?: string; size?: number | string }>;
  /** `dados` = lê rota que já existe · `pendente` = depende de uma entrega que ainda não foi feita. */
  situacao: 'dados' | 'pendente';
}

/** A ordem é a da navegação: primeiro o que se olha todo dia, depois o que se abre para investigar, por fim o que ainda vem. */
export const MODULOS: readonly Modulo[] = [
  {
    id: 'visao-geral',
    slug: 'visao-geral',
    rotulo: 'Visão geral',
    proposito: 'Como a IA está agora: execuções, falhas, tempo e custo.',
    icone: LayoutDashboard,
    situacao: 'dados',
  },
  {
    id: 'nucleo',
    slug: 'nucleo',
    rotulo: 'Núcleo',
    proposito: 'A versão do prompt, as ferramentas e as guardas que estão valendo.',
    icone: BrainCircuit,
    situacao: 'pendente',
  },
  {
    id: 'inspetor',
    slug: 'inspetor-de-contexto',
    rotulo: 'Inspetor de contexto',
    proposito: 'O que o modelo recebeu numa execução e como o contexto foi montado: de onde veio cada fonte e em que estado.',
    icone: FileSearch,
    situacao: 'dados',
  },
  {
    id: 'modelos-de-mensagem',
    slug: 'modelos-de-mensagem',
    rotulo: 'Modelos de mensagem',
    proposito: 'Os textos prontos que a clínica envia (Meta, respostas prontas, confirmação, régua) e como a IA os usa.',
    icone: MessageSquareText,
    situacao: 'pendente',
  },
  {
    id: 'linha-do-tempo',
    slug: 'linha-do-tempo',
    rotulo: 'Linha do tempo das decisões',
    proposito: 'Passo a passo de uma execução: o que a IA decidiu, chamou e onde falhou.',
    icone: GanttChartSquare,
    situacao: 'dados',
  },
  {
    id: 'erros',
    slug: 'erros',
    rotulo: 'Erros',
    proposito: 'Erros agrupados por tipo, com tendência e uma execução de exemplo.',
    icone: TriangleAlert,
    situacao: 'pendente',
  },
  {
    id: 'clinicas',
    slug: 'clinicas',
    rotulo: 'Clínicas',
    proposito: 'A saúde da IA clínica por clínica, lado a lado.',
    icone: Building2,
    situacao: 'pendente',
  },
  {
    id: 'avaliacao',
    slug: 'avaliacao',
    rotulo: 'Avaliação',
    proposito: 'Conjuntos de teste e a nota da IA a cada mudança de prompt.',
    icone: FlaskConical,
    situacao: 'pendente',
  },
];

export const MODULO_INICIAL: IdDoModulo = 'visao-geral';

export function moduloPorSlug(slug: string | undefined): Modulo | undefined {
  return MODULOS.find((m) => m.slug === slug);
}
export function moduloPorId(id: IdDoModulo): Modulo {
  return MODULOS.find((m) => m.id === id) ?? MODULOS[0]!;
}

export const ICONE_DA_SECAO = Activity;

/** Evento que o `useRoute` do console dispara depois de cada navegação por aba (pushState não avisa ninguém). */
export const EVENTO_DE_ROTA = 'app:rota';

interface Rota {
  modulo: Modulo;
  params: URLSearchParams;
}

/** Tudo da URL até `central-ia` (`/central-ia`, ou `/__previa/central-ia` no servidor de prévia) e o que vem depois. */
function partesDaUrl(): { prefixo: string; resto: string[] } {
  const partes = window.location.pathname.replace(/^\/+/, '').split('/');
  const i = partes.indexOf(BASE_DA_CENTRAL.slice(1));
  if (i < 0) return { prefixo: BASE_DA_CENTRAL, resto: [] };
  return { prefixo: `/${partes.slice(0, i + 1).join('/')}`, resto: partes.slice(i + 1) };
}

function lerRota(): Rota {
  const modulo = moduloPorSlug(slugCanonico(partesDaUrl().resto[0]));
  return { modulo: modulo ?? moduloPorId(MODULO_INICIAL), params: new URLSearchParams(window.location.search) };
}

/**
 * Roteador da seção, em cima do `pushState` como o resto do console (sem biblioteca de rotas).
 * A URL guarda o módulo e a seleção (`?execucao=<id>`), então dá para mandar o link e o botão Voltar funciona.
 * No servidor de prévia (`/__previa/central-ia/...`) o mesmo código lê o prefixo da prévia.
 */
export function useRotaDaCentral() {
  const [rota, setRota] = useState<Rota>(() => lerRota());

  // Endereço antigo (/central-ia/modelos): troca pelo novo na barra, sem empilhar entrada.
  useEffect(() => {
    const { prefixo, resto } = partesDaUrl();
    const canonico = slugCanonico(resto[0]);
    if (resto[0] && canonico !== resto[0]) window.history.replaceState(window.history.state, '', `${prefixo}/${canonico}${window.location.search}`);
  }, []);

  useEffect(() => {
    const atualizar = () => setRota(lerRota());
    window.addEventListener('popstate', atualizar);
    window.addEventListener(EVENTO_DE_ROTA, atualizar);
    return () => {
      window.removeEventListener('popstate', atualizar);
      window.removeEventListener(EVENTO_DE_ROTA, atualizar);
    };
  }, []);

  const ir = useCallback((id: IdDoModulo, params?: Record<string, string | null | undefined>) => {
    const alvo = moduloPorId(id);
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params ?? {})) if (v) q.set(k, v);
    const url = `${partesDaUrl().prefixo}/${alvo.slug}${q.size ? `?${q}` : ''}`;
    window.history.pushState(null, '', url);
    setRota(lerRota());
  }, []);

  /**
   * Muda os parâmetros do módulo atual. Abrir o detalhe empilha uma entrada marcada; fechar pelo botão volta no histórico;
   * trocar de execução ou de chamada dentro do detalhe só troca a atual (`navegacao.ts`).
   */
  const definirParams = useCallback((params: Record<string, string | null | undefined>, opcoes?: { substituir?: boolean }) => {
    const antes = new URLSearchParams(window.location.search);
    const depois = aplicarParametros(antes, params);
    const url = `${window.location.pathname}${depois.size ? `?${depois}` : ''}`;
    const modo = opcoes?.substituir ? 'replace' : modoDaNavegacao(antes, depois, window.history.state);
    if (modo === 'voltar') {
      // O popstate que isto dispara atualiza a rota (o ouvinte acima).
      window.history.back();
      return;
    }
    if (modo === 'push') window.history.pushState({ [MARCA_DO_DETALHE]: true }, '', url);
    // A marca do detalhe só fica numa entrada que ainda é de detalhe.
    else window.history.replaceState(temDetalhe(depois) ? window.history.state : null, '', url);
    setRota(lerRota());
  }, []);

  return { modulo: rota.modulo, params: rota.params, ir, definirParams };
}
