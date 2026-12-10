/**
 * Traduz o erro técnico (axios) em frase que diz o que houve e o que fazer. Puro (sem React nem alias): testado em
 * `erros.test.ts`. A API do registro de contexto devolve `{ error: '<codigo>' }` nos 400 e no 404; cada código vira um texto
 * que aponta o parâmetro.
 */
export type TipoDoErro = 'sem_sessao' | 'sem_permissao' | 'parametro_invalido' | 'nao_encontrado' | 'sem_conexao' | 'demorou' | 'servidor' | 'outro';

export interface ErroExplicado {
  tipo: TipoDoErro;
  titulo: string;
  detalhe: string;
  /** Só no 400: qual parâmetro a API recusou (nome como vai na URL). */
  parametro?: string;
  codigo?: string;
}

const PARAMETROS_RECUSADOS: Record<string, { parametro: string; detalhe: string }> = {
  parametro_repetido: { parametro: 'parâmetro repetido', detalhe: 'A consulta mandou o mesmo parâmetro mais de uma vez. Isto é um defeito da tela: avise a equipe.' },
  unitId_obrigatorio: { parametro: 'unitId', detalhe: 'A consulta precisa de uma clínica. Escolha uma clínica no seletor.' },
  data_invalida: { parametro: 'de, ate ou antes', detalhe: 'Uma das datas do período ou o cursor da página não é uma data válida.' },
  canal_invalido: { parametro: 'canal', detalhe: 'O canal pedido não é «kommo» nem «chatwoot».' },
  conta_invalida: { parametro: 'conta', detalhe: 'A conta do CRM Atende tem de ser um número ou «ambiente».' },
  conversa_invalida: { parametro: 'conversa', detalhe: 'A conversa do CRM Atende tem de ser um número.' },
  limite_invalido: { parametro: 'limite', detalhe: 'O tamanho da página tem de ser um número inteiro de 1 a 200.' },
};

export function explicarErro(e: unknown): ErroExplicado & { titulo: string; detalhe: string } {
  const anyE = e as { response?: { status?: number; data?: { error?: unknown } }; code?: string; message?: string } | null;
  const status = anyE?.response?.status;
  const codigo = typeof anyE?.response?.data?.error === 'string' ? anyE.response.data.error : undefined;
  if (status === 401) return { tipo: 'sem_sessao', titulo: 'Sessão vencida', detalhe: 'Entre de novo no console para continuar.' };
  if (status === 403) return { tipo: 'sem_permissao', titulo: 'Sem permissão', detalhe: 'Esta seção é só da equipe (administrador geral).' };
  if (status === 400) {
    const p = codigo ? PARAMETROS_RECUSADOS[codigo] : undefined;
    return {
      tipo: 'parametro_invalido',
      titulo: 'O servidor recusou o pedido',
      detalhe: p ? `Parâmetro «${p.parametro}»: ${p.detalhe}` : `O servidor recusou um parâmetro${codigo ? ` (${codigo})` : ''}.`,
      parametro: p?.parametro,
      codigo,
    };
  }
  if (status === 404) {
    return codigo === 'registro_nao_encontrado'
      ? { tipo: 'nao_encontrado', titulo: 'Registro não encontrado', detalhe: 'Este registro de montagem não existe (ou foi apagado). Volte à lista e escolha outro.', codigo }
      : { tipo: 'nao_encontrado', titulo: 'Não encontrado', detalhe: 'O que você abriu não existe neste servidor (ou foi apagado). Volte e escolha outro.', codigo };
  }
  if (status && status >= 500) return { tipo: 'servidor', titulo: 'O servidor falhou', detalhe: `Resposta ${status}. Tente de novo em instantes; se repetir, olhe os logs do backend.` };
  if (anyE?.code === 'ECONNABORTED') return { tipo: 'demorou', titulo: 'A consulta demorou demais', detalhe: 'O servidor não respondeu a tempo. Tente de novo.' };
  if (anyE?.code === 'ERR_NETWORK') return { tipo: 'sem_conexao', titulo: 'Sem conexão com o servidor', detalhe: 'Confira a internet e se o backend está no ar.' };
  return { tipo: 'outro', titulo: 'Não deu para carregar', detalhe: anyE?.message ?? 'Erro desconhecido.' };
}
