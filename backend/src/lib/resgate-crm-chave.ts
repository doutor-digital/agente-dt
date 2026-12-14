/**
 * A chave por unidade do «Resgate de leads» no menu do CRM (`chatwoot-resgate-tela`, tela de automações; `CHATWOOT_RESGATE_TELA_SLUGS` é só o ponto de partida do `.env`).
 * NASCE DESLIGADA em toda unidade. Desligada: o `menu.js` não cria o item (a lista de contas sai vazia), a página responde «desligado» e as rotas recusam — nada muda no CRM.
 * Só há dois estados (`temSeco: false`): ligado ou desligado; «só no papel» não existe aqui porque a tela só LÊ e GRAVA o que a atendente mandou.
 */
import { unidadesConfiguradas, contaDaUnidade } from './chatwoot-unidades.js';
import { estadoDaAutomacao } from './automacoes-estado.js';
import { CHAVE_RESGATE_TELA, ID_RESGATE_TELA } from './resgate-crm.js';

export const resgateLigadoNaUnidade = (slug: string, env: NodeJS.ProcessEnv = process.env): boolean => estadoDaAutomacao(slug, ID_RESGATE_TELA, env[CHAVE_RESGATE_TELA]) === 'ligado';

/** A conta do CRM (id inteiro) de cada unidade configurada que tem a chave LIGADA. `contaDoAmbiente` = a conta das unidades sem conta própria (Parauapebas). Ids únicos, em ordem. */
export function contasDoResgate(contaDoAmbiente: number | null, env: NodeJS.ProcessEnv = process.env): number[] {
  const porConta = new Map<number, number>();
  for (const c of unidadesConfiguradas()) {
    if (!resgateLigadoNaUnidade(c.slug, env)) continue;
    const conta = contaDaUnidade(c.slug);
    const id = conta === null ? contaDoAmbiente : conta;
    if (typeof id === 'number' && Number.isInteger(id) && id > 0) porConta.set(id, (porConta.get(id) ?? 0) + 1);
  }
  // a mesma regra da rota: conta com MAIS DE UMA unidade ligada seria recusada (409) a cada clique, então o item nem aparece
  return [...porConta].filter(([, n]) => n === 1).map(([id]) => id).sort((a, b) => a - b);
}
