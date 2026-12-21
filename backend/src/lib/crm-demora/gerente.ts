/**
 * O WhatsApp da GERENTE da caixa para quem precisa avisá-la: o «lead quente parado» da régua (que nunca saiu: faltava `CHATWOOT_GERENTE_WHATSAPP`)
 * e os avisos de demora. O número mora em `crm_tarefa_zap` (tela Tarefas), o mesmo das atendentes. Arquivo à parte, com poucos imports, para a régua
 * poder usá-lo sem puxar o worker da demora (que importa a Sofia, que importa a régua).
 */
import { logger } from '../logger.js';
import { prisma } from '../prisma.js';
import { estadoDaAutomacao, type Estado } from '../automacoes-estado.js';
import { GERENTE_DA_CAIXA, ehUnidadeDemo, slugDeDemonstracao } from '../chatwoot-unidades.js';
import { AUTOMACAO_DEMORA, AUTOMACAO_DEMORA_EQUIPE } from './marca.js';

/**
 * A clínica de DEMONSTRAÇÃO (conta 2 do CRM, caixa de canal API): nunca liga automação nenhuma — a demora fica DESLIGADA nela, não em seco. Vale pelo nome antigo (`clinica-demonstracao`) E por
 * qualquer unidade com `demo: true` na configuração OU slug `demo-…`/`…-demo` (não depende só da configuração em memória): a persona RENOMEIA a unidade para `demo-hortolandia`, e uma lista só de slug a deixaria em «seco» (que anota) em vez de «desligado».
 */
export const UNIDADES_SEM_DEMORA: { has(slug: string): boolean } = { has: (slug) => ehUnidadeDemo(slug) || slugDeDemonstracao(slug) };

export const modoDaDemora = (slug: string, env: NodeJS.ProcessEnv = process.env): Estado => (UNIDADES_SEM_DEMORA.has(slug) ? 'desligado' : estadoDaAutomacao(slug, AUTOMACAO_DEMORA, env.CHATWOOT_DEMORA_SLUGS));

/**
 * O modo dos avisos à EQUIPE nas caixas COM lista de automações (o 0153), que a chave `chatwoot-demora` não alcança (o estado dela é da unidade, e a unidade já está
 * ligada na caixa de sempre). Chave própria, que nasce DESLIGADA em toda unidade: o seco e o ligado desta caixa são decididos aqui, sem mexer na caixa 3.
 */
export const modoDaDemoraEquipe = (slug: string, env: NodeJS.ProcessEnv = process.env): Estado => (UNIDADES_SEM_DEMORA.has(slug) ? 'desligado' : estadoDaAutomacao(slug, AUTOMACAO_DEMORA_EQUIPE, env.CHATWOOT_DEMORA_EQUIPE_SLUGS));

/**
 * O GRUPO de WhatsApp que recebe os avisos de 10 e 30 min de uma unidade (em vez do WhatsApp de cada atendente e da gerente). Vem do ambiente, nunca do
 * código, no mesmo formato das outras automações por unidade: `CRM_DEMORA_GRUPOS={"<slug>":"<id>@g.us"}`. Sem entrada para a unidade, o caminho de sempre
 * (números de `crm_tarefa_zap`). Entrada que existe mas não vale (JSON quebrado, id que não termina em `@g.us`) também cai no caminho de sempre, MAS avisa no
 * log (uma vez por valor): quem configurou o grupo acredita que ele está valendo.
 */
const jaAvisei = new Set<string>();
const avisarUmaVez = (chave: string, msg: string): void => {
  if (jaAvisei.has(chave)) return;
  jaAvisei.add(chave);
  logger.warn(msg);
};
export function grupoDaDemora(slug: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const bruto = env.CRM_DEMORA_GRUPOS?.trim();
  if (!bruto) return null;
  let mapa: Record<string, unknown> | null = null;
  try {
    mapa = JSON.parse(bruto.replace(/^'|'$/g, '')) as Record<string, unknown>;
  } catch {
    mapa = null;
  }
  if (!mapa || typeof mapa !== 'object' || Array.isArray(mapa)) {
    avisarUmaVez(`json|${bruto}`, 'crm-demora: CRM_DEMORA_GRUPOS não é um JSON {"<slug>":"<id>@g.us"} — os avisos seguem para os WhatsApp individuais');
    return null;
  }
  if (!Object.hasOwn(mapa, slug)) return null;
  const id = typeof mapa[slug] === 'string' ? (mapa[slug] as string).trim() : '';
  if (/^[0-9A-Za-z-]+@g\.us$/.test(id)) return id;
  avisarUmaVez(`id|${slug}|${id}`, `crm-demora: o grupo de ${slug} em CRM_DEMORA_GRUPOS não termina em @g.us — ignorado, os avisos seguem para os WhatsApp individuais`);
  return null;
}

/** O WhatsApp da gerente da caixa em `crm_tarefa_zap`; null = sem gerente na caixa ou sem número cadastrado. */
export async function numeroDaGerenteNoBanco(conta: number, caixa: number): Promise<string | null> {
  const gerente = GERENTE_DA_CAIXA[caixa];
  if (!gerente) return null;
  const z = await prisma.crmTarefaZap.findUnique({ where: { conta_agenteId: { conta, agenteId: gerente } } });
  return z?.telefone ?? null;
}

/** O modo da automação «menção esquecida» (`chatwoot-aviso-mencao`): a clínica de demonstração fica DESLIGADA nela, como na demora. */
export const modoDaMencao = (slug: string, env: NodeJS.ProcessEnv = process.env): Estado => (UNIDADES_SEM_DEMORA.has(slug) ? 'desligado' : estadoDaAutomacao(slug, 'chatwoot-aviso-mencao', env.CHATWOOT_AVISO_MENCAO_SLUGS));
