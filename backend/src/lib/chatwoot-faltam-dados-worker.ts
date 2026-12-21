/**
 * O worker da lista diária «Faltam dados» (`chatwoot-faltam-dados-lista.ts`, automação `chatwoot-lista-faltam-dados`): a cada 10 minutos olha as unidades em que a chave não está desligada e deixa
 * `cicloDaLista` decidir (quase sempre «fora da janela» ou «já feita»: essas voltas não tocam o CRM). Aqui só ficam as ligações com o mundo de verdade: o Chatwoot DA CONTA da unidade,
 * a marca do dia em `chatwoot_regua_disparo` e a Evolution dos avisos (`EVOLUTION_ALERT_*`), no grupo de `CRM_DEMORA_GRUPOS`.
 * Nada aqui escreve no paciente nem no CRM: só LÊ conversas e definições; a única escrita é a marca do dia e a mensagem ao grupo (e só com a chave LIGADA).
 */
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { estadoDaAutomacao } from './automacoes-estado.js';
import { fusoDaUnidade, partesNoFuso } from './fuso.js';
import { enviarPelaEvolutionComResultado } from './alerta-whatsapp.js';
import { chamar, contaChatwootDoAmbiente, contextoDaCaixa, contextoDoAmbiente } from '../mcp-remoto/chatwoot.js';
import { caixasDaAutomacao } from './chatwoot-unidades.js';
import { etapasDaConta } from './chatwoot-etapas.js';
import { grupoDaDemora } from './crm-demora/gerente.js';
import { cicloDaLista, consultaDasEtapas, etapasParaPedir, ID_LISTA_FALTAM_DADOS, lerPaginasDaUnidade, REGRA_DA_LISTA, TETO_DE_CONVERSAS, type PortasDaLista } from './chatwoot-faltam-dados-lista.js';
import { ehDeSemente } from './modo-demonstracao.js';

const CICLO_MS = Number(process.env.CHATWOOT_LISTA_FALTAM_DADOS_CICLO_MS) || 10 * 60_000;
const PRIMEIRO_CICLO_MS = 150_000;

export function portasReaisDaLista(slug: string): PortasDaLista | null {
  const caixas = Object.entries(caixasDaAutomacao(ID_LISTA_FALTAM_DADOS)).filter(([, s]) => s === slug).map(([c]) => Number(c));
  const base = contextoDoAmbiente();
  const ctx = base && caixas.length ? contextoDaCaixa(base, caixas[0]!) : null;
  const conta = ctx?.conta?.conta;
  if (!ctx || !conta) return null;
  const regra = (modo: 'seco' | 'ligado') => (modo === 'seco' ? `${REGRA_DA_LISTA}~seco` : REGRA_DA_LISTA);
  return {
    async ler() {
      const mapa = etapasDaConta(conta);
      const corpo = consultaDasEtapas(etapasParaPedir(mapa));
      // conta sem nenhuma etapa que exija algo: não há o que consultar (nem as definições): «nada a listar»
      if (!corpo) return { conversas: [], mapa, tem: () => false, linkDe: () => null };
      const defs = (await chamar(ctx, 'GET', 'custom_attribute_definitions', { query: { attribute_model: 'conversation_attribute' }, baixa: true, origem: 'lista-faltam-dados' })) as unknown;
      const chaves = new Set((Array.isArray(defs) ? defs : []).map((d: any) => (typeof d?.attribute_key === 'string' ? d.attribute_key : '')).filter(Boolean));
      if (!chaves.size) return null; // sem as definições a lista não sabe o que a conta exige
      const { conversas, noTeto } = await lerPaginasDaUnidade(
        async (pagina) => {
          const r = (await chamar(ctx, 'POST', 'conversations/filter', { query: { page: String(pagina) }, corpo, baixa: true, origem: 'lista-faltam-dados' })) as { payload?: unknown[] } | null;
          return Array.isArray(r?.payload) ? r!.payload! : [];
        },
        (c) => {
          const id = Number(c?.id);
          if (ehDeSemente(c)) return null; // paciente inventado da demonstração não entra na lista do grupo
          if (!Number.isInteger(id) || id <= 0 || !caixas.includes(Number(c?.inbox_id))) return null; // de outra caixa: não conta para o teto
          if (Array.isArray(c?.labels) && c.labels.some((l: unknown) => String(l) === 'historico')) return null;
          return { id, nome: String(c?.meta?.sender?.name ?? ''), etapa: String(c?.custom_attributes?.etapa ?? ''), atributos: c?.custom_attributes && typeof c.custom_attributes === 'object' ? c.custom_attributes : {} };
        },
      );
      if (noTeto) logger.warn({ unit: slug }, `lista-faltam-dados: ${TETO_DE_CONVERSAS} conversas da unidade; a lista usa as primeiras`);
      return { conversas, mapa, tem: (k) => chaves.has(k), linkDe: (id) => `${ctx.conta!.url}/app/accounts/${conta}/conversations/${id}` };
    },
    async jaFeita(chave, modo) {
      return !!(await prisma.chatwootReguaDisparo.findFirst({ where: { caixa: caixas[0]!, conversationId: 0, regra: regra(modo), chave }, select: { id: true } }));
    },
    canalPronto: () => !!(process.env.EVOLUTION_ALERT_URL && process.env.EVOLUTION_ALERT_HEADER && process.env.EVOLUTION_ALERT_VALUE),
    grupo: () => grupoDaDemora(slug),
    async reivindicar(chave, modo, resumo) {
      try {
        await prisma.chatwootReguaDisparo.create({ data: { caixa: caixas[0]!, conversationId: 0, regra: regra(modo), chave, modo, texto: resumo } });
        return true;
      } catch (err) {
        if ((err as { code?: string })?.code === 'P2002') return false;
        throw err;
      }
    },
    async desfazer(chave, modo) {
      await prisma.chatwootReguaDisparo.deleteMany({ where: { caixa: caixas[0]!, conversationId: 0, regra: regra(modo), chave } });
    },
    async enviar(grupo, texto) {
      const { EVOLUTION_ALERT_URL: url, EVOLUTION_ALERT_HEADER: header, EVOLUTION_ALERT_VALUE: valor } = process.env;
      if (!url || !header || !valor) return 'recusado'; // canal dos alertas não configurado: não saiu e não vai sair sozinho
      return enviarPelaEvolutionComResultado({ url, header, valor, numero: grupo, texto });
    },
  };
}

let timer: NodeJS.Timeout | null = null;
let primeira: NodeJS.Timeout | null = null;
let rodando = false;

/** Uma volta: cada unidade em que a chave não está desligada. Nunca lança. */
export async function varrerAsListas(agora: Date = new Date()): Promise<void> {
  if (rodando) return;
  rodando = true;
  try {
    const slugs = [...new Set(Object.values(caixasDaAutomacao(ID_LISTA_FALTAM_DADOS)))];
    for (const slug of slugs) {
      const estado = estadoDaAutomacao(slug, ID_LISTA_FALTAM_DADOS, process.env.CHATWOOT_LISTA_FALTAM_DADOS_SLUGS);
      if (estado === 'desligado') continue;
      try {
        const portas = portasReaisDaLista(slug);
        if (!portas) continue;
        const unit = await prisma.unit.findUnique({ where: { slug }, select: { businessHoursTimezone: true, spineTimezone: true } });
        const desfecho = await cicloDaLista(slug, estado, partesNoFuso(agora, fusoDaUnidade(unit)), portas, (msg, dados) => logger.info(dados, msg));
        if (desfecho !== 'fora-da-janela' && desfecho !== 'ja-feita') logger.info({ unit: slug, desfecho }, 'lista-faltam-dados: ciclo');
      } catch (err) {
        logger.warn({ err: String(err), unit: slug }, 'lista-faltam-dados: falhou (ignorado)');
      }
    }
  } finally {
    rodando = false;
  }
}

export function startListaFaltamDadosWorker(): void {
  if (timer) return;
  if (!contaChatwootDoAmbiente()) {
    logger.info('lista-faltam-dados: sem CHATWOOT_API_TOKEN/CHATWOOT_CONTA_ID — worker não sobe');
    return;
  }
  primeira = setTimeout(() => void varrerAsListas(), PRIMEIRO_CICLO_MS);
  timer = setInterval(() => void varrerAsListas(), CICLO_MS);
  logger.info('lista-faltam-dados: worker iniciado');
}

export function stopListaFaltamDadosWorker(): void {
  if (primeira) clearTimeout(primeira);
  if (timer) clearInterval(timer);
  primeira = null;
  timer = null;
}
