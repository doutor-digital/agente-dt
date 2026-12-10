import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RegistroDeContexto } from '../contratos';
import { aplicarCabeca, aplicarMais, carregarMaisDaChave, listaVazia, listaVisivel, semCarregarMais, type EstadoDaListaPaginada, type EstadoDoCarregarMais } from '../paginacao-registros';
import { chaveDaLista, pedidoDeRegistros, type FiltrosDeMontagem } from '../registros';
import { obterFonte } from './fonte';
import { useConsulta } from './useConsulta';

export const ATUALIZAR_REGISTROS_A_CADA_MS = 30_000;

/**
 * A lista de montagens de contexto de UMA clínica, paginada por cursor. Sem clínica NÃO chama a API (`unitId` é obrigatório lá).
 * A primeira página é atualizada a cada 30 s e só ACRESCENTA ao que já foi carregado (`paginacao-registros.ts`); «carregar
 * mais» busca a página seguinte pelo `proximo`. Trocar clínica, canal ou período recomeça do zero.
 */
export function useRegistrosDeContexto(clinicaId: string | null, filtros: FiltrosDeMontagem) {
  const chave = chaveDaLista(clinicaId, filtros);
  const cabeca = useConsulta(
    (f) => f.listarRegistrosDeContexto(pedidoDeRegistros(clinicaId, filtros)!),
    [chave],
    { intervaloMs: ATUALIZAR_REGISTROS_A_CADA_MS, ativo: clinicaId !== null },
  );

  const [lista, setLista] = useState<EstadoDaListaPaginada<RegistroDeContexto>>(() => listaVazia(chave));
  const [maisBruto, setMais] = useState<EstadoDoCarregarMais>(() => semCarregarMais(chave));
  const chaveAtual = useRef(chave);
  chaveAtual.current = chave;

  // Guarda a primeira página que chegou (a atualização de 30 s só acrescenta; «carregar mais» acrescenta as de baixo).
  useEffect(() => {
    if (cabeca.dados) setLista((e) => aplicarCabeca(e, chave, cabeca.dados!));
  }, [cabeca.dados, chave]);

  // O que se mostra é só da chave de agora e JÁ com a primeira página: nunca a lista da clínica anterior sob o rótulo da nova,
  // e nunca «ok» com lista vazia por um quadro (o estado vazio só aparece depois de uma resposta vazia).
  const atual = useMemo(() => listaVisivel(lista, chave, cabeca.dados), [lista, chave, cabeca.dados]);
  const mais = carregarMaisDaChave(maisBruto, chave);

  const carregarMais = useCallback(async () => {
    const cursor = atual.cursor;
    if (!cursor || mais.carregando) return;
    const minhaChave = chave;
    setMais({ chave: minhaChave, carregando: true, erro: null });
    let erro: unknown = null;
    try {
      const fonte = await obterFonte();
      const pedido = pedidoDeRegistros(clinicaId, filtros, { antes: cursor });
      if (!pedido) return;
      const pagina = await fonte.listarRegistrosDeContexto(pedido);
      if (chaveAtual.current === minhaChave) setLista((e) => aplicarMais(e, minhaChave, pagina));
    } catch (e) {
      erro = e;
    } finally {
      // Só mexe no estado da chave que pediu: se a clínica trocou no meio, o estado da nova não é tocado.
      setMais((m) => (m.chave === minhaChave ? { chave: minhaChave, carregando: false, erro } : m));
    }
  }, [atual.cursor, mais.carregando, chave]);

  return {
    estado: cabeca.estado,
    erro: cabeca.erro,
    recarregar: cabeca.recarregar,
    atualizando: cabeca.atualizando,
    registros: atual.itens,
    haMais: atual.haMais,
    lacuna: atual.lacuna,
    carregandoMais: mais.carregando,
    erroDeMais: mais.erro,
    carregarMais,
  };
}
