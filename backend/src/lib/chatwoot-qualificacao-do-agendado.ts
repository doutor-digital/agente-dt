/**
 * QUALIFICAÇÃO «QUENTE» QUANDO A EQUIPE MARCA — auditoria de 17/12/2026: com consulta de pé, 41 de 45 cartões da Parauapebas estavam SEM qualificação (a conversa 3071 tem consulta em
 * 07/01 marcada pela atendente e Qualificação vazia). A Sofia já grava «Quente» quando ela mesma agenda; o botão «Cadastrar e agendar» e a agenda da franquia também (chatwoot-cadastrar-agendar.ts,
 * chatwoot-agenda.ts). Falta o caminho da PESSOA mudando a etapa para «Agendado» pelo menu ou pelo quadro: o Chatwoot manda `conversation_updated` com a etapa mudada, e este arquivo, quando a
 * Qualificação está VAZIA e a conversa traz a data da consulta, grava «Quente».
 *
 * Só preenche VAZIO ou sobe o «Morno» (o Morno de antes de marcar não impede o Quente; «Frio» e «Quente» ficam), só a mudança que NÃO foi do nosso código (`doSistema`: os escritores nossos já gravam a qualificação junto), só em caixa da Sofia
 * com a chave `chatwoot-ia` LIGADA, e só com a consulta de PÉ (`consultaDePe`: data de hoje em diante na unidade, não desmarcada nem atendida) e com TODOS os dados que a etapa exige no aviso (`EXIGE_POR_ETAPA.Agendado`: sem eles a trava de etapa devolve a etapa em segundos, e não se qualifica o que vai ser desfeito) e a etapa ainda «Agendado» na releitura. Chave de desligar:
 * `CHATWOOT_SOFIA_CAMPOS_DO_CARTAO=0`. Nunca lança.
 */
import { logger } from './logger.js';
import { estadoDaAutomacao } from './automacoes-estado.js';
import { caixasDaAutomacao } from './chatwoot-unidades.js';
import { estadoDaTravaDeEtapa, mudancaDeEtapaDoAviso } from './chatwoot-etapa-guarda.js';
import { etapasDoContexto, papelDaEtapa } from './chatwoot-etapas.js';
import { EXIGE_POR_ETAPA } from './chatwoot-etapa-exige.js';
import { portaDoChatwoot, texto, type PortaDoChatwoot } from './chatwoot-porta.js';
import { camposDoCartaoLigado, consultaDePe, ehDoFunilComercial, podeVirarQuenteComConsulta } from './chatwoot-sofia-cartao.js';
import { hojeDaUnidade } from './chatwoot-resumo-passagem.js';
import { findUnitBySlug } from '../services/units.service.js';
import type { ContextoChatwoot } from '../mcp-remoto/chatwoot.js';

export type Resultado = 'ignorado' | 'ja-tem' | 'gravado' | 'sem-valor-na-conta' | 'falhou';

export async function naQualificacaoDoAgendado(
  corpo: unknown,
  conta: number,
  d: { contexto?: (conta: number) => ContextoChatwoot | null; caixas?: Readonly<Record<number, string>>; porta?: (ctx: ContextoChatwoot) => PortaDoChatwoot; ligada?: (slug: string) => boolean; /** a trava de etapa desta caixa está ligada ou no papel? (só o teste fixa) */ travaAtiva?: (slug: string, caixa: number) => boolean; /** a unidade (para o fuso do «hoje»; só o teste fixa) */ unidade?: (slug: string) => Promise<Parameters<typeof hojeDaUnidade>[0] | null>; /** o relógio (só o teste fixa) */ agora?: () => Date } = {},
): Promise<Resultado> {
  try {
    if (!camposDoCartaoLigado()) return 'ignorado';
    const caixas = d.caixas ?? caixasDaAutomacao('chatwoot-ia');
    const m = mudancaDeEtapaDoAviso(corpo, caixas);
    if (!m || m.doSistema) return 'ignorado';
    if (!(d.ligada ?? ((slug) => estadoDaAutomacao(slug, 'chatwoot-ia', process.env.CHATWOOT_IA_SLUGS) === 'ligado'))(m.slug)) return 'ignorado';
    const ctx = d.contexto?.(conta) ?? null;
    if (!ctx) return 'ignorado';
    if (papelDaEtapa(etapasDoContexto(ctx), m.para) !== 'Agendado') return 'ignorado';
    // paciente em tratamento (Sessão) não é lead a qualificar
    if (!ehDoFunilComercial(m.atributos)) return 'ignorado';
    // a trava de etapa (`chatwoot-trava-etapa`) roda NO MESMO aviso e desfaz «Agendado» sem os dados que a etapa exige: onde ela está ativa só qualifica quando TODOS estão no aviso
    // (não se qualifica o que vai ser desfeito); onde está desligada, basta a data da consulta (sem ela não há consulta marcada)
    const travaAtiva = (d.travaAtiva ?? ((slug, caixa) => estadoDaTravaDeEtapa(slug, caixa, caixas) !== 'desligado'))(m.slug, m.caixa);
    const exigidos = travaAtiva ? (EXIGE_POR_ETAPA.Agendado ?? []) : ['data_consulta'];
    if (exigidos.some((k) => !texto(m.atributos[k]))) return 'ignorado';
    // a consulta tem de estar DE PÉ (de hoje em diante, no fuso da unidade, e não desmarcada/atendida): a equipe também põe «Agendado» num cartão com consulta velha, e isso não é lead quente.
    // Mesma regra dos outros escritores da qualificação (a Sofia e a agenda da franquia: `consultaDePe`). Vale com a trava de etapa ligada ou não.
    const hoje = hojeDaUnidade((await (d.unidade ?? findUnitBySlug)(m.slug)) ?? null, d.agora?.());
    if (!consultaDePe(m.atributos, hoje)) return 'ignorado';
    if (!podeVirarQuenteComConsulta(m.atributos.qualificacao)) return 'ja-tem';
    const porta = (d.porta ?? portaDoChatwoot)(ctx);
    if (!(await porta.valoresDoAtributo('qualificacao')).includes('Quente')) return 'sem-valor-na-conta';
    // relê: a pessoa pode ter classificado no meio-tempo
    const viva = await porta.conversa(m.conversa);
    if (!viva || !podeVirarQuenteComConsulta(viva.attrs.qualificacao)) return 'ja-tem';
    // e a etapa de agora ainda é «Agendado» (a trava pode ter devolvido, a pessoa pode ter mudado de novo)
    if (texto(viva.attrs.etapa) !== 'Agendado') return 'ignorado';
    // e a consulta relida continua de pé (a equipe pode ter trocado a data, ou desmarcado, no meio-tempo)
    if (!consultaDePe(viva.attrs, hoje)) return 'ignorado';
    await porta.gravarAtributos(m.conversa, { qualificacao: 'Quente' });
    logger.info({ unit: m.slug, conversa: m.conversa }, 'chatwoot-sofia-cartao: a equipe marcou «Agendado» e a qualificação estava vazia — gravei «Quente»');
    return 'gravado';
  } catch (err) {
    logger.warn({ err: String(err), conta }, 'chatwoot-sofia-cartao: falha ao qualificar o agendado (ignorada)');
    return 'falhou';
  }
}
