/**
 * De onde vêm a WABA e o token do WhatsApp de uma clínica, para o custo (`pricing_analytics`) e os modelos: UMA regra só, usada pelo sync diário, pelo sync
 * manual e pela API de métricas (`/api/v1/whatsapp/*`). Antes só valia o que o João digitava em `units.meta_waba_id` + `units.meta_access_token`; agora uma
 * clínica que conectou o WhatsApp no CRM já tem a WABA dela (`unit_chatwoot.waba_id`, gravada pelo kit na criação da caixa).
 *
 * WABA:   `units.meta_waba_id` (o que já funciona hoje) › `unit_chatwoot.waba_id` (a do CRM).
 * Token:  `META_WA_TOKEN_<SUF>` › `units.meta_access_token` › `META_ADS_TOKEN_<SUF>` › `META_WA_TOKEN` (um token de usuário de sistema da BM que enxergue todas as WABAs; sem ele
 *         no ambiente este degrau não existe). `<SUF>` é o sufixo da unidade (`PARAUAPEBAS`), o mesmo das variáveis de anúncios. O token que JÁ funciona para a WABA (o do banco) vem
 *         antes do de ANÚNCIOS do ambiente: este pode ter só `ads_read` e quebraria o `pricing_analytics` de quem hoje sincroniza.
 *
 * O que NÃO serve de token (medido em 02/12): a chave da caixa de WhatsApp Cloud do Chatwoot (`provider_config.api_key`). As caixas criadas pelo kit usam o
 * Kapso (`provider: whatsapp_cloud` + `KAPSO_API_KEY`): é uma chave de 64 caracteres do Kapso, não um token da Meta (token da Meta começa com «EAA»), e a Graph a
 * recusa. Por isso o CRM entra só com a WABA, nunca com o token. Também NÃO se assume que a WABA do CRM seja a mesma da unidade: em Parauapebas são
 * duas WABAs diferentes e o token da unidade não alcança a do CRM (a Meta responde «objeto inacessível», código 100); por isso `units.meta_waba_id` vem primeiro.
 *
 * WABA dividida entre clínicas (Petrópolis e Caxias usam o mesmo número): o custo existe UMA vez. A «titular» é ESCOLHIDA, não sorteada pela ordem do alfabeto:
 *   1. a unidade listada em `WHATSAPP_WABA_TITULAR` (slugs separados por vírgula; vale a primeira listada que resolve a WABA);
 *   2. senão, a ÚNICA unidade que tem essa WABA em `units.meta_waba_id` (a dona dela no banco; as outras só a herdaram do CRM);
 *   3. senão (ninguém decidiu e a escolha seria arbitrária): a 1ª por slug, e o servidor AVISA no log que a titular é implícita (decida em `WHATSAPP_WABA_TITULAR`).
 * Só a titular é sincronizada e somada; as outras aparecem como `waba_compartilhada` (nunca somadas duas vezes).
 *
 * Nunca devolve token em log nem em resposta: quem chama repassa o token só para a Graph.
 */
import { configDaUnidade } from './chatwoot-unidades.js';
import { logger } from './logger.js';
import { sufixoDaUnidade } from './chatwoot-gestor.js';

export type OrigemDaWaba = 'unidade' | 'crm';
export type OrigemDoToken = 'env_whatsapp' | 'env_anuncios' | 'unidade' | 'env_global';

export interface EntradaDaCredencial {
  slug: string;
  metaWabaId: string | null;
  metaAccessToken: string | null;
}
export type CredencialDoWhatsapp =
  | { ok: true; wabaId: string; token: string; origemWaba: OrigemDaWaba; origemToken: OrigemDoToken }
  | { ok: false; falta: Array<'waba' | 'token'> };

const limpo = (v: string | null | undefined): string => (v ?? '').trim();

export function credencialDoWhatsapp(u: EntradaDaCredencial, env: Record<string, string | undefined> = process.env, crmWabaId: string | null = configDaUnidade(u.slug)?.wabaId ?? null): CredencialDoWhatsapp {
  const falta: Array<'waba' | 'token'> = [];
  const daUnidade = limpo(u.metaWabaId);
  const doCrm = limpo(crmWabaId);
  const wabaId = daUnidade || doCrm;
  if (!wabaId) falta.push('waba');
  const suf = sufixoDaUnidade(u.slug);
  const candidatos: Array<[OrigemDoToken, string]> = [
    ['env_whatsapp', limpo(env[`META_WA_TOKEN_${suf}`])],
    ['unidade', limpo(u.metaAccessToken)],
    ['env_anuncios', limpo(env[`META_ADS_TOKEN_${suf}`])],
    ['env_global', limpo(env.META_WA_TOKEN)],
  ];
  const achado = candidatos.find(([, t]) => t);
  if (!achado) falta.push('token');
  if (falta.length || !achado) return { ok: false, falta };
  return { ok: true, wabaId, token: achado[1], origemWaba: daUnidade ? 'unidade' : 'crm', origemToken: achado[0] };
}

/**
 * A unidade com a credencial JÁ resolvida nos mesmos campos que o resto do código lê (`metaWabaId`, `metaAccessToken`): quem recebe não precisa saber
 * de onde ela veio. Sem credencial completa os dois campos ficam `null` (como uma unidade que nunca teve nada).
 */
export function comCredencialResolvida<T extends EntradaDaCredencial>(u: T, env: Record<string, string | undefined> = process.env): T & { credencialDoWhatsapp: CredencialDoWhatsapp } {
  const c = credencialDoWhatsapp(u, env);
  return { ...u, metaWabaId: c.ok ? c.wabaId : null, metaAccessToken: c.ok ? c.token : null, credencialDoWhatsapp: c };
}

/**
 * O mapa WABA → slug da unidade titular, entre as unidades ATIVAS com credencial completa (a titular é a primeira por slug). `unidades` = TODAS as ativas
 * (não só as da conta que está pedindo): a divisão vale para a instalação inteira.
 */
export function titularesDeWaba(unidades: readonly EntradaDaCredencial[], env: Record<string, string | undefined> = process.env): Map<string, string> {
  const ordenadas = [...unidades].sort((a, b) => a.slug.localeCompare(b.slug));
  const porWaba = new Map<string, Array<{ slug: string; daUnidade: boolean }>>();
  for (const u of ordenadas) {
    const c = credencialDoWhatsapp(u, env);
    if (!c.ok) continue;
    porWaba.set(c.wabaId, [...(porWaba.get(c.wabaId) ?? []), { slug: u.slug, daUnidade: c.origemWaba === 'unidade' }]);
  }
  const escolhidas = (env.WHATSAPP_WABA_TITULAR ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const m = new Map<string, string>();
  for (const [waba, donas] of porWaba) {
    const explicita = escolhidas.find((s) => donas.some((d) => d.slug === s));
    const donaNoBanco = donas.filter((d) => d.daUnidade);
    if (explicita) m.set(waba, explicita);
    else if (donaNoBanco.length === 1) m.set(waba, donaNoBanco[0]!.slug);
    else {
      m.set(waba, donas[0]!.slug);
      if (donas.length > 1 && !avisadas.has(waba)) {
        avisadas.add(waba);
        logger.warn({ titular: donas[0]!.slug, unidades: donas.map((d) => d.slug) }, 'whatsapp-credencial: WABA dividida sem titular escolhida; usando a 1ª por slug (defina WHATSAPP_WABA_TITULAR)');
      }
    }
  }
  return m;
}
const avisadas = new Set<string>();

/** A unidade é `compartilhada` quando a WABA dela tem outra titular. */
export function ehCompartilhada(u: EntradaDaCredencial, titulares: Map<string, string>, env: Record<string, string | undefined> = process.env): boolean {
  const c = credencialDoWhatsapp(u, env);
  return c.ok && titulares.get(c.wabaId) !== u.slug;
}
