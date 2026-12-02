/**
 * API Doutor Digital de Métricas da Meta — O FUNIL DO DINHEIRO (`GET /api/v1/funil`, P5): investimento (Meta) → contato → agendamento → comparecimento → venda.
 *
 *   GET /api/v1/funil?por=total|campanha&modo=coorte|evento&periodo=…&unidade=…
 *
 * NÃO tem conta própria: lê o CRM, a Meta e a franquia pelas MESMAS funções da tela «Gestor» (`conversasDasUnidades`, `referralsDe`, `gastosDasUnidades`, `faturadoDasUnidades`
 * do `funil.controller` e `montarGestor` de `chatwoot-gestor`), para o número da API ser o da tela. A porta é a de `/v1`: login do Chatwoot + membro da conta + gestão.
 * Só agregados (nenhum nome, telefone ou texto de paciente sai). Onde o dado não existe o campo vai `null` e o motivo está em `fontes`.
 */
import type { Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { filtroDeCaixas } from '../lib/conta-da-requisicao.js';
import { CAMPO_PARTIDA } from '../lib/chatwoot-regua.js';
import { montarGestor, criadaNaJanela, type Investido } from '../lib/chatwoot-gestor.js';
import { credencialDeAnuncioDaUnidade } from '../lib/meta-ads-conta.js';
import { dinheiro, ehErro, envelope, paramTexto, resolverPeriodoV1, type Fonte } from '../lib/metricas-v1.js';
import {
  AVISO_FUNIL_META_NAO_E_CRM, DEFINICOES_DO_FUNIL, ETAPAS_DE_COMPARECIMENTO_LISTA, MOEDA_DO_FATURADO, agregarMeta, compareceramDoPeriodo, indicadoresDoFunil, linhasDoFunil, montarEtapas, periodoParaOGestor, resolverAgrupamento, resolverModo,
} from '../lib/metricas-v1-funil.js';
import { abrir, falhou, parametroInvalido, unidadesDaConta } from './metricas-v1.controller.js';
import {
  avisosDeLeitura, conversasDasUnidades, doPeriodoDe, faturadoDasUnidades, gastosDasUnidades, memo, referralsDe, slugDaCaixa, type Acesso,
} from './funil.controller.js';

const FUSO = 'America/Belem';
const VALE_FUNIL_MS = 45_000;

/**
 * As conversas que ENTRARAM em alguma das etapas `valores` dentro da janela (ou, sem janela, em QUALQUER época desde que a memória começou), pela memória da régua. A união dos valores
 * não repete a conversa. Em fatias: a lista de ids pode passar do limite de parâmetros do banco.
 */
async function entraramNaEtapa(a: Acesso, ids: number[], valores: readonly string[], j?: { inicioMs: number; fimMs: number }): Promise<Set<number>> {
  const achadas = new Set<number>();
  for (let i = 0; i < ids.length; i += 5000) {
    const linhas = await prisma.chatwootReguaVisto.findMany({
      where: { ...filtroDeCaixas(a.c), conversationId: { in: ids.slice(i, i + 5000) }, campo: 'etapa', valor: { in: [...valores] }, inicial: false, ...(j ? { desde: { gte: new Date(j.inicioMs), lte: new Date(j.fimMs) } } : {}) },
      select: { conversationId: true },
    });
    for (const l of linhas) achadas.add(l.conversationId);
  }
  return achadas;
}

/** Por que a fonte de anúncios não veio: falta o token (a Doutor Digital conecta) ou falta só escolher a conta (a gestão escolhe pela tela Métricas). */
async function fonteDeAnuncios(slugs: string[], investido: Investido): Promise<Fonte> {
  if (investido.estado === 'ok') return { fonte: 'meta_ads', estado: investido.motivo ? 'parcial' : 'ok', modo: 'ao_vivo', atualizadoEm: null, motivo: investido.motivo, codigo: investido.motivo ? 'leitura_parcial' : null };
  if (investido.estado === 'erro') return { fonte: 'meta_ads', estado: 'erro', modo: 'ao_vivo', atualizadoEm: null, motivo: investido.motivo, codigo: /moedas diferentes/.test(investido.motivo ?? '') ? 'moedas_diferentes' : 'meta_indisponivel' };
  if (!slugs.length) return { fonte: 'meta_ads', estado: 'conectar', modo: 'ao_vivo', atualizadoEm: null, motivo: 'nenhuma caixa de unidade com conversa nesta conta', codigo: 'sem_caixa_de_unidade' };
  const faltas = await Promise.all(slugs.map((s) => credencialDeAnuncioDaUnidade(s)));
  const semToken = faltas.some((f) => 'falta' in f && f.falta.some((n) => n.startsWith('META_ADS_TOKEN_')));
  return { fonte: 'meta_ads', estado: 'conectar', modo: 'ao_vivo', atualizadoEm: null, motivo: semToken ? 'falta o token da Meta desta clínica' : 'falta escolher a conta de anúncios da clínica (a gestão escolhe pela tela Métricas)', codigo: semToken ? 'falta_credencial' : 'escolher_conta' };
}

export async function funilV1Handler(req: Request, res: Response): Promise<void> {
  const a = await abrir(req, res);
  if (!a) return;
  const periodoV1 = resolverPeriodoV1(req.query, Date.now());
  if (ehErro(periodoV1)) return parametroInvalido(res, periodoV1);
  const por = resolverAgrupamento(req.query.por);
  if (typeof por === 'object') return parametroInvalido(res, por);
  const modo = resolverModo(req.query.modo);
  if (typeof modo === 'object') return parametroInvalido(res, modo);
  if (modo === 'evento' && por === 'campanha') {
    return parametroInvalido(res, { erro: { campo: 'por', motivo: 'por=campanha só existe no modo coorte: no modo evento a conversa entra na etapa de hoje, não no dia em que chegou, e não dá para atribuí-la à campanha do dia' } });
  }
  try {
    const unidades = await unidadesDaConta(req, res, a);
    if (!unidades) return;
    const slugsPedidos = unidades.map((u) => u.slug);
    const agora = Date.now();
    const periodo = periodoParaOGestor(periodoV1, agora);
    const acesso: Acesso = { c: a.ctx, logado: a.quem.nome, logadoId: a.quem.id, sessao: a.sessao, papel: a.quem.papel, email: a.quem.email };
    // `?unidade=` já foi conferida (e aparada) por `unidadesDaConta`: usa o texto limpo, não o cru
    const pedida = paramTexto(req.query.unidade);
    const soDeUma = typeof pedida === 'string' ? pedida : null;
    const chave = `fv1|${a.conta}|${a.quem.id ?? a.quem.nome}|${periodoV1.de}|${periodoV1.ate}|${modo}|${por}|${soDeUma ?? ''}|${slugsPedidos.join(',')}`;
    const v = await memo(chave, VALE_FUNIL_MS, async () => {
      const lidas = await conversasDasUnidades(acesso, 0);
      // a MESMA lista que a tela «Gestor» usa, só das unidades pedidas (todas as ATIVAS da conta, ou a de `?unidade=`): contatos e gasto olham as MESMAS unidades
      const daConta = new Set(soDeUma ? [soDeUma] : slugsPedidos);
      const conversas = lidas.conversas.filter((c) => daConta.has(slugDaCaixa(c) ?? ''));
      // o gasto e o faturado olham TODAS as unidades pedidas (anúncio que gastou e não trouxe conversa é justamente o que o gestor precisa ver)
      const slugs = [...daConta];
      const [referrals, gastos, faturado] = await Promise.all([
        referralsDe(acesso, doPeriodoDe(conversas, periodo).map((c) => ({ id: Number(c.id), caixa: Number(c.inbox_id) }))),
        gastosDasUnidades(slugs, periodo.de, periodo.ate),
        faturadoDasUnidades(slugs, periodo.de, periodo.ate),
      ]);
      const painel = montarGestor({
        anterior: null,
        conversas,
        referrals: referrals.mapa,
        gastos: gastos.investido.estado === 'ok' ? gastos.linhas : null,
        investido: gastos.investido,
        faturadoFranquia: faturado,
        periodo,
      });

      const moeda = gastos.investido.estado === 'ok' && gastos.investido.moeda ? gastos.investido.moeda.trim().toUpperCase() : null;
      const investido = gastos.investido.estado === 'ok' ? gastos.investido.valor : null;
      const meta = gastos.investido.estado === 'ok' ? agregarMeta(gastos.linhas) : null;
      const avisos: string[] = [AVISO_FUNIL_META_NAO_E_CRM, ...avisosDeLeitura({ cortou: lidas.cortou, semLer: referrals.semLer, falhas: referrals.falhas })];

      // quem do período compareceu, por linha — a MESMA atribuição de campanha da tela (e o mesmo `gastos` que foi para o `montarGestor`)
      const daJanela = conversas.filter((c) => criadaNaJanela(c, periodo));
      // quem a memória da régua viu chegar ao comparecimento alguma vez (compareceu e depois foi movido para «Perdido» continua contando)
      let memoriaFalhou = false;
      const jaChegaramLa = await entraramNaEtapa(acesso, daJanela.map((c) => Number(c.id)), ETAPAS_DE_COMPARECIMENTO_LISTA).catch((e) => {
        memoriaFalhou = true;
        logger.warn({ err: String(e) }, 'metricas v1: funil sem a memória da régua (comparecimento só pela etapa de hoje)');
        return new Set<number>();
      });
      if (memoriaFalhou) avisos.push('Não consegui ler a memória da régua agora: o comparecimento vem só da etapa de hoje (quem compareceu e depois foi para «Perdido» fica de fora).');
      const { total: compareceram, porLinha: compareceramPorLinha } = compareceramDoPeriodo(daJanela, referrals.mapa, gastos.investido.estado === 'ok' ? gastos.linhas : null, jaChegaramLa);

      let etapas = montarEtapas({ investido, moeda, contatos: painel.leads, agendamentos: painel.agendaram, comparecimentos: compareceram, vendas: painel.fecharam });
      let registroDesde: string | null = null;
      if (modo === 'evento') {
        const ids = conversas.map((c) => Number(c.id));
        const [agendadas, compareceu, fecharam, partida] = await Promise.all([
          // a régua pode pular etapas: quem entrou direto em Compareceu, Pós-consulta ou Fechou também foi agendado (união, sem repetir a conversa)
          entraramNaEtapa(acesso, ids, ['Agendado', ...ETAPAS_DE_COMPARECIMENTO_LISTA], periodo),
          // a régua pode pular etapas (de Agendado direto a Fechou): quem entrou em Pós-consulta ou Fechou também compareceu, sem contar a conversa duas vezes
          entraramNaEtapa(acesso, ids, ETAPAS_DE_COMPARECIMENTO_LISTA, periodo),
          entraramNaEtapa(acesso, ids, ['Fechou'], periodo),
          prisma.chatwootReguaVisto.findFirst({ where: { ...filtroDeCaixas(acesso.c), conversationId: 0, campo: CAMPO_PARTIDA }, orderBy: { desde: 'asc' }, select: { desde: true } }).catch(() => null),
        ]);
        registroDesde = partida?.desde ? partida.desde.toISOString().slice(0, 10) : null;
        etapas = montarEtapas({ investido, moeda, contatos: painel.leads, agendamentos: agendadas.size, comparecimentos: compareceu.size, vendas: fecharam.size });
        avisos.push('Modo evento: agendamentos, comparecimentos e vendas são as conversas que ENTRARAM na etapa dentro do período (memória da régua), de qualquer data de chegada; os contatos são os que chegaram no período.');
        if (registroDesde && periodo.de < registroDesde) avisos.push(`A memória da régua começa em ${registroDesde}: o que aconteceu antes dessa data não foi registrado e o modo evento fica abaixo do real.`);
      }
      if (etapas[4]!.quantidade! > (etapas[3]!.quantidade ?? 0)) avisos.push('Há mais vendas que comparecimentos: alguns pacientes aparecem como «fechou» sem a consulta registrada na etapa. O comparecimento vem da etapa do CRM.');
      if (meta && meta.conversas > 0 && painel.leads > 0 && painel.leads < meta.conversas * 0.6) avisos.push('Os contatos do CRM são bem menos que as conversas iniciadas da Meta: parte dos anúncios pode levar a um número que não está numa caixa do CRM.');

      // o faturado é da franquia/conversas: SEMPRE em real, qualquer que seja a moeda da conta de anúncios
      const faturadoDin = painel.faturado.valor !== null ? dinheiro(painel.faturado.valor, MOEDA_DO_FATURADO) : null;
      if (moeda && moeda !== MOEDA_DO_FATURADO) avisos.push(`A conta de anúncios cobra em ${moeda} e o faturado é em real: o retorno (faturado ÷ investido) não é calculado, para não dividir real por outra moeda. O custo por etapa e o CAC seguem na moeda dos anúncios.`);
      const fontes: Fonte[] = [
        await fonteDeAnuncios(slugs, gastos.investido),
        { fonte: 'chatwoot', estado: lidas.cortou || referrals.semLer > 0 || referrals.falhas > 0 ? 'parcial' : 'ok', modo: 'ao_vivo', atualizadoEm: null, motivo: lidas.cortou ? 'a caixa tem mais conversas do que a leitura aguenta de uma vez: os números podem estar abaixo do real' : null, codigo: lidas.cortou ? 'leitura_cortada' : null },
        painel.faturado.fonte === 'franquia'
          ? { fonte: 'franquia', estado: faturado.motivo ? 'parcial' : 'ok', modo: 'ao_vivo', atualizadoEm: null, motivo: faturado.motivo, codigo: faturado.motivo ? 'leitura_parcial' : null }
          : { fonte: 'franquia', estado: 'parcial', modo: 'ao_vivo', atualizadoEm: null, motivo: `faturado pelo valor fechado nas conversas${faturado.motivo ? ` (${faturado.motivo})` : ''}`, codigo: 'faturado_das_conversas' },
      ];

      const dados = {
        modo,
        por,
        moeda,
        registroDesde,
        funil: {
          etapas,
          meta: meta ? { conversasIniciadas: meta.conversas, leadsMeta: meta.leads, cliques: meta.cliques, impressoes: meta.impressoes } : null,
          faturado: faturadoDin,
          faturadoFonte: painel.faturado.fonte,
          indicadores: indicadoresDoFunil(painel.indicadores, moeda),
        },
        campanhas: por === 'campanha' ? linhasDoFunil(painel.campanhas, painel.semCampanha, { compareceramPorLinha, meta, moeda }) : null,
        campanhasOmitidas: por === 'campanha' ? painel.campanhasOmitidas : null,
        definicoes: DEFINICOES_DO_FUNIL,
      };
      return { dados, fontes, avisos };
    });
    res.set('Cache-Control', 'no-store');
    res.json(envelope({ conta: a.conta, unidades: slugsPedidos, periodo: periodoV1, fuso: FUSO, dados: v.dados, fontes: v.fontes, avisos: v.avisos }));
  } catch (e) {
    falhou(res, e, 'funil');
  }
}
