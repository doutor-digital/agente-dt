/**
 * A chave por unidade dos «Grupos» do WhatsApp não oficial no CRM (`chatwoot-grupos`, tela de automações; `CHATWOOT_GRUPOS_SLUGS` é só o ponto de partida do `.env`).
 * NASCE DESLIGADA em toda unidade. Desligada: o `menu.js` não cria o item «Grupos», as rotas respondem 404 «desligado» e o webhook da Evolution ignora toda mensagem de grupo (nem lê o corpo).
 * Ligada, ainda assim NENHUM grupo entra sozinho: só os que a gestão da clínica marcar na tela.
 *
 * A instância Evolution de uma unidade é a da caixa `evolution` dela (`unit_chatwoot_caixa`); a chave (token) da instância vem de `CHATWOOT_GRUPOS_EVO_CHAVES` ou, se faltar,
 * da mesma lista que já serve às fotos dos contatos (`CHATWOOT_FOTOS_EVO_CHAVES`: `slug=chave;slug2=chave2`). Nome de instância, número e chave nunca moram no código.
 */
import { configDaUnidade, contaDaUnidade, unidadesConfiguradas } from './chatwoot-unidades.js';
import { estadoDaAutomacao } from './automacoes-estado.js';
import { URL_PADRAO } from './historico-whatsapp.js';

export const ID_GRUPOS = 'chatwoot-grupos';
export const CHAVE_GRUPOS = 'CHATWOOT_GRUPOS_SLUGS';

export const gruposLigadoNaUnidade = (slug: string, env: NodeJS.ProcessEnv = process.env): boolean => estadoDaAutomacao(slug, ID_GRUPOS, env[CHAVE_GRUPOS]) === 'ligado';

/** A conta do CRM (id inteiro) de cada unidade configurada com a chave LIGADA. `contaDoAmbiente` = a conta das unidades sem conta própria (Parauapebas). Ids únicos, em ordem. */
export function contasDosGrupos(contaDoAmbiente: number | null, env: NodeJS.ProcessEnv = process.env): number[] {
  const porConta = new Map<number, number>();
  for (const c of unidadesConfiguradas()) {
    if (!gruposLigadoNaUnidade(c.slug, env)) continue;
    const conta = contaDaUnidade(c.slug);
    const id = conta === null ? contaDoAmbiente : conta;
    if (typeof id === 'number' && Number.isInteger(id) && id > 0) porConta.set(id, (porConta.get(id) ?? 0) + 1);
  }
  // conta com MAIS DE UMA unidade ligada seria recusada (409) a cada clique (a unidade seria palpite): o item nem aparece
  return [...porConta].filter(([, n]) => n === 1).map(([id]) => id).sort((a, b) => a - b);
}

/** Alguma unidade tem a chave ligada? (o webhook sai na hora quando não: nem lê o corpo) */
export function algumaUnidadeComGrupos(env: NodeJS.ProcessEnv = process.env): boolean {
  return unidadesConfiguradas().some((c) => gruposLigadoNaUnidade(c.slug, env));
}

export interface EvolutionDosGrupos {
  slug: string;
  url: string;
  instancia: string;
  chave: string;
  /** a caixa `evolution` da unidade */
  caixa: number;
}

/** `slug=chave;slug2=chave2` → mapa. */
export function chavesDaEvolution(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const bruto = String(env.CHATWOOT_GRUPOS_EVO_CHAVES ?? '').trim() || String(env.CHATWOOT_FOTOS_EVO_CHAVES ?? '');
  const r: Record<string, string> = {};
  for (const parte of bruto.split(';')) {
    const i = parte.indexOf('=');
    if (i <= 0) continue;
    const slug = parte.slice(0, i).trim();
    const chave = parte.slice(i + 1).trim();
    if (slug && chave) r[slug] = chave;
  }
  return r;
}

/** A instância Evolution da unidade e a chave dela, ou null (sem caixa `evolution` ou sem chave: a unidade não tem como falar com o número). */
export function evolutionDaUnidade(slug: string, env: NodeJS.ProcessEnv = process.env): EvolutionDosGrupos | null {
  const evo = configDaUnidade(slug)?.caixas.find((c) => c.tipo === 'evolution' && typeof c.instanciaEvolution === 'string' && c.instanciaEvolution.trim());
  const chave = chavesDaEvolution(env)[slug];
  if (!evo || !chave) return null;
  const url = (env.CHATWOOT_GRUPOS_EVO_URL?.trim() || env.CHATWOOT_FOTOS_EVO_URL?.trim() || env.HISTORICO_EVO_URL?.trim() || URL_PADRAO).replace(/\/+$/, '');
  return { slug, url, instancia: evo.instanciaEvolution!.trim(), chave, caixa: evo.id };
}

/** Webhook: a unidade (e a conta) dona da instância que mandou o aviso, ou null. `contaDoAmbiente` = a conta das unidades sem conta própria. */
export function unidadeDaInstancia(instancia: string, contaDoAmbiente: number | null): { slug: string; conta: number } | null {
  const nome = String(instancia ?? '').trim();
  if (!nome) return null;
  for (const u of unidadesConfiguradas()) {
    if (!u.caixas.some((c) => c.tipo === 'evolution' && String(c.instanciaEvolution ?? '').trim() === nome)) continue;
    const c = contaDaUnidade(u.slug);
    const conta = c === null ? contaDoAmbiente : c;
    if (typeof conta === 'number' && Number.isInteger(conta) && conta > 0) return { slug: u.slug, conta };
  }
  return null;
}
