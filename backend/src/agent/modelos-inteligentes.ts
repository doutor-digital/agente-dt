/**
 * MODELOS INTELIGENTES — entrega A (10/12/2026): a Sofia CONSULTA os modelos de mensagem, e o sistema REGISTRA o que ela fez com eles. Atrás da chave `modelos-inteligentes` (por unidade, nasce DESLIGADA).
 *
 *   desligado — nada muda: 0 leitura, 0 chamada, o prompt e as ferramentas são os de sempre (a lista de «respostas prontas» continua no prompt).
 *   seco      — «só no papel»: monta o catálogo e o detector REGISTRA o turno (tabela `modelo_decisoes`); a ferramenta NÃO é oferecida e o prompt NÃO muda.
 *   ligado    — o mesmo registro, mais a ferramenta `consultar_modelos`; a lista antiga do prompt vira uma linha curta (ver `LINHA_DO_PROMPT`).
 *
 * Esta entrega NÃO muda o que sai para o paciente além do que a IA decide ao ler a consulta, e NÃO refaz resposta (B). Falha aqui nunca vira falha da resposta.
 * O catálogo é puro (`lib/modelos-catalogo.ts`); o detector também (`lib/modelos-detector.ts`); aqui ficam só a leitura do banco, a ferramenta e o registro.
 */
import { DynamicStructuredTool } from '@langchain/core/tools';
import type { Unit } from '@prisma/client';
import { z } from 'zod';
import { estadoDaAutomacao, type Estado } from '../lib/automacoes-estado.js';
import { configDaUnidade } from '../lib/chatwoot-unidades.js';
import { textosDoSlug } from '../lib/chatwoot-modelos.js';
import { MODELOS_AINDA_NAO_APROVADOS } from '../lib/chatwoot-regua-textos.js';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { MetaAnalytics } from '../services/meta-analytics.service.js';
import {
  aSofiaPodeUsar,
  disponiveisAgora,
  janelaDe24h,
  montarCatalogo,
  paraConsulta,
  type CanalDaConversa,
  type ContextoDaConversa,
  type EntradaDoCatalogo,
  type ItemDoCatalogo,
  type ModeloDaUnidade,
  type StatusNaMeta,
} from '../lib/modelos-catalogo.js';
import { detectar, type Veredito } from '../lib/modelos-detector.js';

export const ID_MODELOS_INTELIGENTES = 'modelos-inteligentes';
export const NOME_DA_FERRAMENTA_MODELOS = 'consultar_modelos';

export function modelosInteligentesEstado(slug: string | null | undefined, env: NodeJS.ProcessEnv = process.env): Estado {
  if (!slug) return 'desligado';
  return estadoDaAutomacao(slug, ID_MODELOS_INTELIGENTES, env.MODELOS_INTELIGENTES_SLUGS);
}
/** A unidade deve montar o catálogo e registrar o turno («só no papel» ou ligado)? */
export const modelosInteligentesRegistra = (slug: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean => modelosInteligentesEstado(slug, env) !== 'desligado';
/** A unidade deve oferecer a ferramenta à Sofia e trocar a lista do prompt pela linha curta? Só ligado. */
export const modelosInteligentesOferece = (slug: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean => modelosInteligentesEstado(slug, env) === 'ligado';

/** O que substitui a lista de «respostas prontas» no prompt quando a chave está ligada e a unidade tem modelo. */
export const LINHA_DO_PROMPT =
  `<respostas_prontas>\n- Esta unidade tem modelos de mensagem cadastrados. ANTES de escrever uma mensagem padrão (valor, endereço, horário, dúvida frequente), chame ${NOME_DA_FERRAMENTA_MODELOS} ` +
  'e escolha pelo contexto da conversa, não por palavra. Se um servir, use-o ajustando só tom e dados do contexto; se nenhum servir, escreva a sua. NÃO mencione que está usando um modelo.\n</respostas_prontas>';

// ── as portas (o que toca o mundo; os testes trocam) ─────────────────────────────────────────────────────────────────

export interface DecisaoGravada {
  unitId: string;
  traceId: string | null;
  leadId: string | null;
  canal: CanalDaConversa;
  decisao: Veredito['decisao'];
  modeloId: string | null;
  disponiveis: string[];
  candidatos: string[];
  consultou: boolean;
  situacao: string | null;
  semelhanca: number | null;
  estado: 'seco' | 'ligado';
}

export interface Portas {
  modelosDaUnidade(unitId: string): Promise<ModeloDaUnidade[]>;
  /** o `channel` da conversa (`meta` = WhatsApp oficial); null se não achou */
  canalDaConversa(unitId: string, leadId: string): Promise<string | null>;
  statusNaMeta(unit: Pick<Unit, 'metaWabaId' | 'metaAccessToken'>): Promise<ReadonlyMap<string, StatusNaMeta> | undefined>;
  regua(slug: string): EntradaDoCatalogo['regua'];
  gravar(d: DecisaoGravada): Promise<void>;
  agora(): number;
}

export const portasReais: Portas = {
  modelosDaUnidade: (unitId) =>
    prisma.messageTemplate.findMany({
      where: { unitId },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, triggerKeywords: true, response: true, finalidade: true, quandoUsar: true, quandoNaoUsar: true },
    }),
  canalDaConversa: async (unitId, leadId) => (await prisma.conversation.findFirst({ where: { unitId, leadId }, select: { channel: true } }))?.channel ?? null,
  statusNaMeta: async (unit) => {
    if (!unit.metaWabaId || !unit.metaAccessToken) return undefined;
    const r = await MetaAnalytics.fetchMessageTemplates(unit);
    if (!r.ok || !r.data) return undefined;
    return new Map(r.data.map((t) => [t.name, { status: t.status ?? 'DESCONHECIDO', category: t.category, language: t.language }]));
  },
  regua: (slug) => {
    const c = configDaUnidade(slug);
    const textos = textosDoSlug(slug);
    return c && textos ? { textos, prefixo: c.prefixoModelos, aindaNaoAprovados: MODELOS_AINDA_NAO_APROVADOS } : undefined;
  },
  gravar: async (d) => {
    if (!d.traceId) {
      await prisma.modeloDecisao.create({ data: d });
      return;
    }
    // o `validar` pode refazer o turno e voltar aqui: a ÚLTIMA volta é a que vale
    const { unitId, traceId, ...resto } = d;
    await prisma.modeloDecisao.upsert({ where: { traceId }, create: d, update: { ...resto, unitId } });
  },
  agora: () => Date.now(),
};

type UnidadeParaOCatalogo = Pick<Unit, 'id' | 'slug' | 'metaWabaId' | 'metaAccessToken'>;

/**
 * `comMeta` = consultar a Meta pelo status dos modelos aprovados. Nesta entrega NADA em produção pede (a Sofia só escreve a partir de modelo da unidade, então uma ida à Meta por turno seria
 * custo sem uso); a entrega B liga. A listagem da Meta traz até 200 modelos sem paginar e o resultado fica 60 s em cache, falha inclusive: quem ligar precisa tratar isso.
 */
export async function carregarCatalogo(unit: UnidadeParaOCatalogo, portas: Portas = portasReais, opcoes: { comMeta?: boolean } = {}): Promise<ItemDoCatalogo[]> {
  const [modelosDaUnidade, statusNaMeta] = await Promise.all([portas.modelosDaUnidade(unit.id), opcoes.comMeta ? portas.statusNaMeta(unit).catch(() => undefined) : undefined]);
  return montarCatalogo({ modelosDaUnidade, regua: portas.regua(unit.slug), statusNaMeta });
}

/**
 * Canal e janela DESTE turno. A Sofia só responde a uma mensagem que o paciente acabou de mandar, então a janela de 24 h está aberta agora. O canal vem da conversa:
 * só `meta` (WhatsApp Cloud direto, `meta.controller`) é tratado como oficial. LIMITE CONHECIDO: conversa que chega pelo chat nativo do Kommo (`kommo_chat`) pode estar num número oficial e
 * hoje cai em «nao-oficial» (o lado que NÃO oferece modelo da Meta e não aplica janela; na entrega A isso não muda nada do que a Sofia vê, porque ela só usa modelo da unidade). A entrega B
 * precisa de um sinal melhor (a caixa/o número da unidade) antes de mandar modelo da Meta. `channel` é regravado a cada turno, então o canal gravado vale POR TURNO.
 */
export async function contextoDoTurno(unit: Pick<Unit, 'id'>, leadId: string | number | null | undefined, portas: Portas = portasReais): Promise<ContextoDaConversa> {
  const canal = leadId == null ? null : await portas.canalDaConversa(unit.id, String(leadId)).catch(() => null);
  const agoraMs = portas.agora();
  return { canal: canal === 'meta' ? 'oficial' : 'nao-oficial', janelaAteMs: janelaDe24h(agoraMs), agoraMs };
}

// ── a ferramenta ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** O que a ferramenta e o detector combinam DENTRO de um turno (o grafo nasce a cada turno, então vive e morre com ele). */
export interface TurnoDosModelos {
  consultou: boolean;
  /** a frase que a IA escreveu sobre o que precisava; já limpa de número e e-mail */
  situacao: string | null;
  itens: ItemDoCatalogo[] | null;
  contexto: ContextoDaConversa | null;
}
export const turnoDosModelosVazio = (): TurnoDosModelos => ({ consultou: false, situacao: null, itens: null, contexto: null });

/** A situação é escrita pela IA: mesmo mandada «sem dado de paciente», número longo, e-mail e link são apagados antes de guardar. */
export function limparSituacao(s: string): string {
  return s
    .replace(/https?:\/\/\S+/gi, '[link]')
    .replace(/\S+@\S+\.\S+/g, '[e-mail]')
    .replace(/\d[\d\s().-]{4,}\d/g, '[número]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

const consultaSchema = z.object({
  situacao: z.string().min(3).max(300).describe('Em UMA frase, sem nome nem dado do paciente: que mensagem padrão você precisa mandar agora (ex.: "informar o valor da avaliação").'),
});

export function criarFerramentaConsultarModelos(a: { unit: UnidadeParaOCatalogo; leadId: string | number | null | undefined; turno: TurnoDosModelos; portas?: Portas }): DynamicStructuredTool {
  const portas = a.portas ?? portasReais;
  return new DynamicStructuredTool({
    name: NOME_DA_FERRAMENTA_MODELOS,
    description:
      'Consulta os modelos de mensagem (respostas prontas) disponíveis NESTA conversa: finalidade, quando usar e quando não usar de cada um. Chame ANTES de escrever uma mensagem padrão ' +
      '(valor, endereço, horário, dúvida frequente). Você escolhe pelo contexto; se nenhum servir, escreva a sua. Não altera nada.',
    schema: consultaSchema,
    func: async ({ situacao }) => {
      try {
        const [catalogo, contexto] = await Promise.all([carregarCatalogo(a.unit, portas), contextoDoTurno(a.unit, a.leadId, portas)]);
        const disponiveis = disponiveisAgora(catalogo, contexto);
        a.turno.consultou = true;
        a.turno.situacao = limparSituacao(situacao);
        a.turno.itens = catalogo;
        a.turno.contexto = contexto;
        return paraConsulta(disponiveis.filter(aSofiaPodeUsar));
      } catch (err) {
        logger.warn({ err, unit: a.unit.slug }, 'consultar_modelos falhou — a Sofia escreve a mensagem normalmente');
        return 'Não consegui consultar os modelos agora. Escreva a mensagem normalmente.';
      }
    },
  });
}

/** A ferramenta, só com a chave LIGADA e a unidade com modelo cadastrado (a mesma condição da linha do prompt). Desligada/seco: lista vazia e nenhuma leitura. */
export async function ferramentasDosModelos(unit: UnidadeParaOCatalogo, leadId: string | number | null | undefined, turno: TurnoDosModelos, portas: Portas = portasReais): Promise<DynamicStructuredTool[]> {
  if (!modelosInteligentesOferece(unit.slug)) return [];
  try {
    if ((await portas.modelosDaUnidade(unit.id)).length === 0) return [];
  } catch (err) {
    logger.warn({ err, unit: unit.slug }, 'modelos inteligentes: não deu para contar os modelos — a ferramenta não é oferecida');
    return [];
  }
  return [criarFerramentaConsultarModelos({ unit, leadId, turno, portas })];
}

// ── o registro do turno ──────────────────────────────────────────────────────────────────────────────────────────────

/**
 * O turno só vira linha quando o texto que saiu foi DECISÃO da Sofia. Ficam de fora: o texto que o código pôs no lugar do dela (guardrail que reescreve, guardrail em laço que escala,
 * confirmação padronizada), resposta ou mídia fixa, passagem à equipe, turno que marcou consulta, frase repetida e simulação. Gravados, esses turnos contariam como «a Sofia escreveu livre
 * havendo modelo» um texto que ela não escreveu (medido na revisão: 52 de 6.027 turnos em 14 dias nas unidades com modelo).
 */
export function turnoRegistravel(a: {
  simulacao: boolean;
  trava: boolean;
  passouPorSinal: boolean;
  candidatoNoTurno: boolean;
  respostaFixa: boolean;
  midiaFixa: boolean;
  textoDoCodigo: boolean;
  guardrailEmLaco: boolean;
  frasesRepetidas: number;
}): boolean {
  if (a.simulacao || a.trava || a.passouPorSinal || a.candidatoNoTurno) return false;
  if (a.respostaFixa || a.midiaFixa || a.textoDoCodigo || a.guardrailEmLaco) return false;
  return a.frasesRepetidas === 0;
}

/**
 * Depois que a resposta está pronta: compara com o catálogo e grava UMA linha por turno. Não grava (devolve null) quando não havia modelo disponível e a IA nem consultou: seria uma linha
 * por turno de clínica sem modelo, sem nada a dizer. Nunca lança.
 */
export async function registrarTurno(a: {
  unit: UnidadeParaOCatalogo;
  leadId: string | number | null | undefined;
  traceId: string | null | undefined;
  fala: string;
  resposta: string;
  turno: TurnoDosModelos;
  estado: 'seco' | 'ligado';
  portas?: Portas;
}): Promise<Veredito | null> {
  const portas = a.portas ?? portasReais;
  try {
    const [catalogo, contexto] = await Promise.all([a.turno.itens ?? carregarCatalogo(a.unit, portas), a.turno.contexto ?? contextoDoTurno(a.unit, a.leadId, portas)]);
    // só o que a Sofia pode de fato usar nesta entrega (modelo da Meta fica no catálogo, mas ela não o vê nem o envia): sem isso uma clínica só com régua gravaria uma linha por turno sem nada a dizer
    const disponiveis = disponiveisAgora(catalogo, contexto).filter(aSofiaPodeUsar);
    if (disponiveis.length === 0 && !a.turno.consultou) return null;
    const v = detectar({ resposta: a.resposta, fala: a.fala, disponiveis, consultou: a.turno.consultou });
    await portas.gravar({
      unitId: a.unit.id,
      traceId: a.traceId ?? null,
      leadId: a.leadId == null ? null : String(a.leadId),
      canal: contexto.canal,
      decisao: v.decisao,
      modeloId: v.modeloId,
      disponiveis: disponiveis.map((i) => i.id),
      candidatos: v.candidatos,
      consultou: a.turno.consultou,
      situacao: a.turno.situacao,
      semelhanca: v.semelhanca,
      estado: a.estado,
    });
    return v;
  } catch (err) {
    logger.warn({ err, unit: a.unit.slug }, 'modelos inteligentes: o registro do turno falhou — a resposta segue como estava');
    return null;
  }
}
