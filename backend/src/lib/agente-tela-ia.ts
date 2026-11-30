/**
 * A unidade tem a Sofia? Decide se a tela `/agente/:slug` mostra as abas da IA (Painel, Ensinar, Testar, Pausar, Conferir, Pedir) ou só «Resultados».
 *
 * O SINAL (medido em produção em 30/11/2026): a unidade tem IA quando está LIGADA a um canal de resposta dela no Kommo — o Salesbot
 * (`kommo_salesbot_id`), o campo «Resposta IA» (`kommo_reply_field_id`) ou o modo widget. Boituva, Cerquilho e Capivari não têm nenhum dos
 * três (e 0 rastros de execução e 0 conversas em 30 dias); toda unidade Kommo que de fato respondeu em 30 dias tem (Salto, Tatuí, Araguaína, Caxias… 1.690 a
 * 5.264 rastros em 30 dias, as de resgate também).
 *
 * O que NÃO serve (visto em 18/11 e de novo agora): `is_active` (unidade sem Sofia também está ativa) e `spine_enabled` (é a franquia, não a IA:
 * as unidades de resgate respondem com ele desligado). O `systemPrompt` também não: Boituva tem um prompt de 19 mil letras copiado do molde e nunca respondeu.
 *
 * Válvula de escape sem tocar no banco: `AGENTE_TELA_SEM_IA_SLUGS` (slugs separados por vírgula) força «sem IA» — para uma unidade que tem o
 * canal configurado mas não usa a Sofia. O contrário (forçar «com IA») não existe: a tela da IA sem o canal não tem o que mostrar.
 */
import type { Unit } from '@prisma/client';

export type SinalDeIa = Pick<Unit, 'slug' | 'kommoSalesbotId' | 'kommoReplyFieldId' | 'kommoWidgetReplyEnabled'>;

export function unidadeTemIa(u: SinalDeIa, env: NodeJS.ProcessEnv = process.env): boolean {
  const forcadas = (env.AGENTE_TELA_SEM_IA_SLUGS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (forcadas.includes(u.slug.toLowerCase())) return false;
  return u.kommoSalesbotId != null || u.kommoReplyFieldId != null || u.kommoWidgetReplyEnabled === true;
}
