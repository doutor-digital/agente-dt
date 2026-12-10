import { useCallback, useEffect, useRef, useState } from 'react';
import type { RegistroDeContexto } from '../contratos';
import { aplicarCabeca, aplicarMais, listaVazia, type EstadoDaListaPaginada } from '../paginacao-registros';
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
  const [carregandoMais, setCarregandoMais] = useState(false);
  const [erroDeMais, setErroDeMais] = useState<unknown>(null);
  const chaveAtual = useRef(chave);
  chaveAtual.current = chave;

  useEffect(() => {
    if (cabeca.dados) setLista((e) => aplicarCabeca(e, chave, cabeca.dados!));
  }, [cabeca.dados, chave]);

  // O que se mostra é só da chave de agora: nunca a lista da clínica anterior sob o rótulo da nova.
  const atual = lista.chave === chave ? lista : listaVazia<RegistroDeContexto>(chave);

  const carregarMais = useCallback(async () => {
    const cursor = atual.cursor;
    if (!cursor || carregandoMais) return;
    const minhaChave = chave;
    setCarregandoMais(true);
    setErroDeMais(null);
    try {
      const fonte = await obterFonte();
      const pedido = pedidoDeRegistros(clinicaId, filtros, { antes: cursor });
      if (!pedido) return;
      const pagina = await fonte.listarRegistrosDeContexto(pedido);
      if (chaveAtual.current === minhaChave) setLista((e) => aplicarMais(e, minhaChave, pagina));
    } catch (e) {
      if (chaveAtual.current === minhaChave) setErroDeMais(e);
    } finally {
      setCarregandoMais(false);
    }
  }, [atual.cursor, carregandoMais, chave]);

  return {
    estado: cabeca.estado,
    erro: cabeca.erro,
    recarregar: cabeca.recarregar,
    atualizando: cabeca.atualizando,
    registros: atual.itens,
    haMais: atual.haMais,
    lacuna: atual.lacuna,
    carregandoMais,
    erroDeMais,
    carregarMais,
  };
}
