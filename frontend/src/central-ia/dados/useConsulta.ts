import { useCallback, useEffect, useRef, useState } from 'react';
import { obterFonte, type FonteDeDados } from './fonte';

export type EstadoDaConsulta = 'carregando' | 'ok' | 'erro';

export interface Consulta<T> {
  estado: EstadoDaConsulta;
  dados: T | null;
  erro: unknown;
  /** Hora (ms) da última resposta boa — para «atualizado há…». */
  atualizadoEm: number | null;
  /** `true` quando já há dado na tela e está buscando de novo (atualização em segundo plano). */
  atualizando: boolean;
  recarregar: () => void;
}

interface Opcoes {
  /** Atualiza sozinho a cada tanto (pausa com a aba escondida). Sem isto, só busca quando as dependências mudam. */
  intervaloMs?: number;
  /** `false` = não busca (ex.: ainda não escolheu a execução). */
  ativo?: boolean;
}

/**
 * Consulta com estados explícitos (carregando · ok · erro) e sem resposta velha: se o filtro muda no meio da busca,
 * a resposta antiga é descartada e o dado da clínica anterior some da tela (não fica sob o rótulo da nova).
 * O `usePolling` do console não serve aqui porque não limpa o dado quando as dependências mudam.
 */
export function useConsulta<T>(
  buscar: (fonte: FonteDeDados) => Promise<T>,
  deps: ReadonlyArray<unknown>,
  { intervaloMs, ativo = true }: Opcoes = {},
): Consulta<T> {
  const [estado, setEstado] = useState<EstadoDaConsulta>('carregando');
  const [dados, setDados] = useState<T | null>(null);
  const [erro, setErro] = useState<unknown>(null);
  const [atualizadoEm, setAtualizadoEm] = useState<number | null>(null);
  const [atualizando, setAtualizando] = useState(false);
  const [rodada, setRodada] = useState(0);
  const buscarRef = useRef(buscar);
  buscarRef.current = buscar;
  const chave = useRef(0);

  // Mudou o filtro: limpa na hora (a próxima pintura já mostra «carregando», não o dado da clínica anterior).
  const depsKey = JSON.stringify(deps);
  const depsAnterior = useRef(depsKey);
  if (depsAnterior.current !== depsKey) {
    depsAnterior.current = depsKey;
    setDados(null);
    setErro(null);
    setEstado('carregando');
    setAtualizadoEm(null);
  }

  useEffect(() => {
    if (!ativo) return;
    let vivo = true;
    const minha = ++chave.current;

    const rodar = async (silencioso: boolean) => {
      if (silencioso) setAtualizando(true);
      try {
        const fonte = await obterFonte();
        const r = await buscarRef.current(fonte);
        if (!vivo || minha !== chave.current) return;
        setDados(r);
        setErro(null);
        setEstado('ok');
        setAtualizadoEm(Date.now());
      } catch (e) {
        if (!vivo || minha !== chave.current) return;
        setErro(e);
        // Erro numa atualização de fundo não derruba o que já está na tela: só avisa quando não há nada para mostrar.
        if (!silencioso) setEstado('erro');
      } finally {
        if (vivo) setAtualizando(false);
      }
    };

    void rodar(false);

    let timer: ReturnType<typeof setInterval> | null = null;
    const ligar = () => {
      if (!intervaloMs || timer) return;
      timer = setInterval(() => void rodar(true), intervaloMs);
    };
    const desligar = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    // Voltou para a aba: busca JÁ (o dado pode ter ficado velho minutos) e só então religa o relógio. Só quando há intervalo:
    // sem ele, esta consulta é de uma vez só e voltar à aba não pede nada.
    const aoMudarVisibilidade = () => {
      if (document.hidden) return desligar();
      if (!intervaloMs) return;
      desligar();
      void rodar(true);
      ligar();
    };
    ligar();
    document.addEventListener('visibilitychange', aoMudarVisibilidade);
    return () => {
      vivo = false;
      desligar();
      document.removeEventListener('visibilitychange', aoMudarVisibilidade);
    };
  }, [depsKey, ativo, intervaloMs, rodada]);

  const recarregar = useCallback(() => {
    setEstado((e) => (e === 'erro' ? 'carregando' : e));
    setRodada((n) => n + 1);
  }, []);

  return { estado, dados, erro, atualizadoEm, atualizando, recarregar };
}

/** Traduz o erro técnico (axios) em frase que diz o que houve e o que fazer. */
export function explicarErro(e: unknown): { titulo: string; detalhe: string } {
  const anyE = e as { response?: { status?: number; data?: { error?: unknown } }; code?: string; message?: string } | null;
  const status = anyE?.response?.status;
  if (status === 401) return { titulo: 'Sessão vencida', detalhe: 'Entre de novo no console para continuar.' };
  if (status === 403) return { titulo: 'Sem permissão', detalhe: 'Esta seção é só da equipe (administrador geral).' };
  if (status === 404) return { titulo: 'Não encontrado', detalhe: 'Este registro não existe mais ou foi apagado.' };
  if (status && status >= 500) return { titulo: 'O servidor falhou', detalhe: `Resposta ${status}. Tente de novo em instantes; se repetir, olhe os logs do backend.` };
  if (anyE?.code === 'ECONNABORTED') return { titulo: 'A consulta demorou demais', detalhe: 'O servidor não respondeu a tempo. Tente de novo.' };
  if (anyE?.code === 'ERR_NETWORK') return { titulo: 'Sem conexão com o servidor', detalhe: 'Confira a internet e se o backend está no ar.' };
  return { titulo: 'Não deu para carregar', detalhe: anyE?.message ?? 'Erro desconhecido.' };
}
