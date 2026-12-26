import { cartoesParaJuntarHandler } from '../controllers/cartoes-para-juntar.controller.js';
import { prisma } from '../lib/prisma.js';
import { Router } from 'express';
import { handleKommoWebhook } from '../controllers/webhook.controller.js';
import { sessionStatsHandler } from '../controllers/session-stats.controller.js';
import { resultadosHandler, recalcularResultadosHandler } from '../controllers/resultados.controller.js';
import { checklistHandler, marcarItemHandler, definirEntregaHandler } from '../controllers/checklist-clinica.controller.js';
import { funcionamentoHandler } from '../controllers/funcionamento.controller.js';
import { slaReportHandler } from '../controllers/sla-report.controller.js';
import { handleSalesbotWebhook } from '../controllers/salesbot.controller.js';
import { handleWidgetRequest } from '../controllers/widget.controller.js';
import { handleMetaVerify, handleMetaWebhook } from '../controllers/meta.controller.js';
import { listTraces, getTrace, getStats } from '../controllers/traces.controller.js';
import { detalheDoContextoRegistroHandler, listarContextoRegistrosHandler } from '../controllers/contexto-registros.controller.js';
import { listSystemLogs, listSystemLogModules } from '../controllers/logs.controller.js';
import { getConfig, putConfig, getFlattenedPrompt } from '../controllers/config.controller.js';
import {
  listUnitsHandler,
  getUnitHandler,
  createUnitHandler,
  updateUnitHandler,
  deleteUnitHandler,
  cloneUnitHandler,
  unitStatsHandler,
  kommoPipelinesHandler,
  kommoValidateHandler,
  kommoFieldsHandler,
  kommoSalesbotsHandler,
  kommoTagsHandler,
  kommoUsersHandler,
  kommoLossReasonsHandler,
  widgetStatusHandler,
  previewPromptHandler,
  dashboardHandler,
  painelUnidadeHandler,
  dashboardAggregateHandler,
  leadsBucketHandler,
  metaValidateHandler,
} from '../controllers/units.controller.js';
import {
  listLlmCallsHandler,
  getLlmCallHandler,
} from '../controllers/llm-calls.controller.js';
import {
  listConversationsHandler,
  getConversationHandler,
  flagMessageHandler,
  listFlaggedMessagesHandler,
} from '../controllers/conversations.controller.js';
import {
  listTemplatesHandler,
  createTemplateHandler,
  updateTemplateHandler,
  deleteTemplateHandler,
} from '../controllers/templates.controller.js';
import {
  listKnowledgeHandler,
  createKnowledgeHandler,
  updateKnowledgeHandler,
  deleteKnowledgeHandler,
} from '../controllers/knowledge.controller.js';
import {
  listActionsHandler,
  createActionHandler,
  updateActionHandler,
  deleteActionHandler,
} from '../controllers/actions.controller.js';
import {
  listGlobalActionsHandler,
  createGlobalActionHandler,
  updateGlobalActionHandler,
  deleteGlobalActionHandler,
} from '../controllers/global-actions.controller.js';
import {
  reportConversationsHandler,
  reportLlmCostHandler,
  reportActionsHandler,
  reportErrorsHandler,
  reportWhatsappCostHandler,
} from '../controllers/reports.controller.js';
import {
  listLeadFieldRulesHandler,
  createLeadFieldRuleHandler,
  updateLeadFieldRuleHandler,
  deleteLeadFieldRuleHandler,
  listKommoLeadCustomFieldsHandler,
  captureCoverageHandler,
} from '../controllers/lead-field-rules.controller.js';
import {
  handleInstagramVerify,
  handleInstagramWebhook,
  listInstagramCommentsHandler,
  approveInstagramCommentHandler,
  rejectInstagramCommentHandler,
} from '../controllers/instagram.controller.js';
import {
  listFollowUpRulesHandler,
  upsertFollowUpRuleHandler,
  toggleFollowUpHandler,
} from '../controllers/follow-up.controller.js';
import {
  emergencyPauseHandler,
  resumeHandler,
  spineStatusHandler,
  updateReminderHandler,
  spineSchedulesHandler,
  spinePingHandler,
  confirmScheduleHandler,
  biLeadsSourcesHandler,
  createAgendaBlockHandler,
  deleteAgendaBlockHandler,
  createAgendaBlockBulkHandler,
  deleteAgendaBlockBulkHandler,
  listAgendaBlocksHandler,
  syncLeadHandler,
  listLeadLinksHandler,
  previewLeadHandler,
  prontidaoHandler,
  pendentesHandler,
  previewPatientHandler,
  syncPatientHandler,
  cancelScheduleHandler,
} from '../controllers/spine.controller.js';
import {
  getAlerts,
  getIntegrations,
  getDeliveryMonitor,
} from '../controllers/integrations.controller.js';
import {
  getWhatsappCostsHandler,
  getWhatsappTemplatesHandler,
  syncWhatsappCostsHandler,
} from '../controllers/whatsapp-costs.controller.js';
import { instagramPostsV1Handler, instagramResumoV1Handler, instagramSerieV1Handler } from '../controllers/metricas-v1-instagram.controller.js';
import { instagramConectarHandler, instagramRetornoHandler } from '../controllers/metricas-v1-instagram-conectar.controller.js';
import { fontesV1Handler, rotaV1NaoExiste, whatsappCustosV1Handler, whatsappModelosV1Handler } from '../controllers/metricas-v1.controller.js';
import { funilV1Handler } from '../controllers/metricas-v1-funil.controller.js';
import {
  anunciosAnunciosV1Handler, anunciosCampanhasV1Handler, anunciosContasV1Handler, anunciosEscolherContaV1Handler, anunciosResumoV1Handler, anunciosSerieV1Handler,
} from '../controllers/metricas-v1-anuncios.controller.js';
import {
  getPromptPerformanceHandler,
  getConversationEvaluationHandler,
  reEvaluateConversationHandler,
  openaiDebugHandler,
} from '../controllers/prompts.controller.js';
import { loginHandler, logoutHandler, meHandler } from '../controllers/auth.controller.js';
import { playgroundRunHandler } from '../controllers/playground.controller.js';
import {
  publicAprendizadosConversaHandler,
  publicAprendizadosHandler,
  publicAprendizadosLigarHandler,
  publicAprendizadosPreviaHandler,
  publicAprendizadosSalvarHandler, testarIaPausadasHandler, testarIaUnidadesHandler } from '../controllers/aprendizados.controller.js';
import {
  funilCaixasHandler,
  funilHojeHandler,
  funilEsperandoHandler,
  funilOportunidadesHandler,
  funilMarketingHandler,
  funilGestorHandler,
  funilGestaoHandler,
  funilCamposHandler,
  funilConversaHandler,
  funilMensagemHandler,
  funilMoverHandler,
  funilNotaHandler,
  funilNovoHandler,
  funilQuadroHandler,
  funilResponsavelHandler,
  funilTarefaFeitaHandler,
  funilTarefaHandler,
} from '../controllers/funil.controller.js';
import { relatoriosLeadsHandler } from '../controllers/relatorios.controller.js';
import { numerosHandler } from '../controllers/numeros.controller.js';
import { seletorContaHandler } from '../controllers/seletor-conta.controller.js';
import { gruposArquivoHandler, gruposDisponiveisHandler, gruposEnviarHandler, gruposEscolherHandler, gruposLidaHandler, gruposListaHandler, gruposMensagensHandler, gruposNaoLidasHandler } from '../controllers/crm-grupos.controller.js';
import { resgateAcaoHandler, resgateAcessoHandler, resgateLeadHandler, resgateLerHandler } from '../controllers/resgate-crm.controller.js';
import { agendarDadosHandler, agendarEstadoHandler, agendarGravarHandler, agendarHorariosHandler } from '../controllers/cadastrar-agendar.controller.js';
import { assistenteModeloPreenchidoHandler, assistenteAvaliarHandler, assistenteRespostasHandler, assistenteEstadoHandler, assistentePausaAcaoHandler, assistentePausaEstadoHandler, assistentePerguntarHandler, assistenteSugerirHandler } from '../controllers/assistente.controller.js';
import { historicoConversaHandler } from '../controllers/historico-antigo.controller.js';
import { secaoDaConversaHandler } from '../controllers/secao-paciente.controller.js';
import { avisosLidoHandler, avisosListarHandler } from '../controllers/crm-avisos.controller.js';
import { waInscreverHandler, waPresencaHandler } from '../controllers/wa-presenca.controller.js';
import { robosAutomacaoMudarHandler, robosAutomacoesHandler, robosEnviadosHandler, robosHandler, robosMudarHandler } from '../controllers/robos.controller.js';
import { ligarInfoHandler, ligarRegistrarHandler } from '../controllers/ligar.controller.js';
import { tarefasBuscarHandler, tarefasCancelarHandler, tarefasConfirmarHandler, tarefasContextoHandler, tarefasCriarHandler, tarefasEditarHandler, tarefasFeitaHandler, tarefasHandler, tarefasModelosHandler, tarefasRecentesHandler, tarefasResultadoHandler, tarefasZapHandler } from '../controllers/tarefas.controller.js';
import { disparosAjusteHandler, disparosAprovarHandler, disparosCancelarHandler, disparosContarHandler, disparosHandler, disparosMontarHandler, disparosOndaHandler, disparosOpcoesHandler, disparosRelatorioHandler } from '../controllers/disparos.controller.js';
import { agentePausarHandler, agentePausaVerHandler, agenteReligarHandler } from '../controllers/agente-pausa.controller.js';
import { agenteDetalheHandler, agenteNovoPedidoHandler, agentePainelHandler, agentePedidosHandler, agenteRegistroHandler, agenteRevisarHandler } from '../controllers/agente-chatwoot.controller.js';
import { agenteKommoEstadoHandler, agenteKommoNovoPedidoHandler, agenteKommoPainelHandler, agenteKommoPausadasHandler, agenteKommoPedidosHandler, agenteKommoResultadosHandler } from '../controllers/agente-kommo.controller.js';
import { centralChamadoFeitoHandler, centralChamadosHandler, centralEstadoHandler, centralGeralHandler, centralPessoaHandler } from '../controllers/central.controller.js';
import { lidaEvolutionHandler } from '../lib/chatwoot-lida.js';
import { eventoChatwootHandler } from '../lib/chatwoot-ia.js';
import { kapsoProxyHandler } from '../controllers/kapso-proxy.controller.js';
import { saudeIaHandler } from '../controllers/saude-ia.controller.js';
import { saudeIaExternaHandler } from '../controllers/saude-externa.controller.js';
import { listChangeLogHandler } from '../controllers/change-log.controller.js';
import {
  listLessonsHandler,
  createLessonHandler,
  updateLessonHandler,
  deleteLessonHandler,
  reflectLessonsHandler,
} from '../controllers/lessons.controller.js';
import {
  runStrategyLabHandler,
  chooseStrategyHandler,
} from '../controllers/strategy-lab.controller.js';
import {
  listKnowledgeLinksHandler,
  createKnowledgeLinkHandler,
  reprocessKnowledgeLinkHandler,
  deleteKnowledgeLinkHandler,
} from '../controllers/knowledge-links.controller.js';
import {
  listUsersHandler,
  createUserHandler,
  updateUserHandler,
  deleteUserHandler,
} from '../controllers/users.controller.js';
import { KommoService } from '../services/kommo.service.js';
import { requireAuth, requireSuperAdmin, requireUnitAccess } from '../middleware/auth.js';
import { extensao } from '../controllers/extensao.controller.js';
import {
  publicPausarHandler,
  publicRetomarHandler,
  publicStatusHandler,
  publicLeadPausarHandler,
  publicLeadRetomarHandler,
  publicLeadStatusHandler,
  unitPausaGetHandler,
  unitPausarHandler,
  unitRetomarHandler,
} from '../controllers/pausa.controller.js';
import { blingAppHandler, blingAutorizarHandler, blingCallbackHandler, blingStatusHandler, blingTesteHandler } from '../controllers/bling.controller.js';
import {
  disparoCampanhaPutHandler,
  disparoOndaAprovarHandler,
  disparoOndaCancelarHandler,
  disparoOndaCriarHandler,
  disparoOndaJsonHandler,
  disparoOndaPainelHandler,
  disparoOndaResultadoHandler,
  disparoOndaRetomarHandler,
  disparoOndasListarHandler,
} from '../controllers/disparo.controller.js';
import { campanhaColetarHandler, campanhaPainelHandler, campanhaPlacarHandler, campanhaTelaHandler } from '../controllers/campanha.controller.js';
import { listarChavesHandler, painelIntegracoesHandler, salvarChaveHandler } from '../controllers/integracoes.controller.js';
import { widgetPassoEntendiHandler, widgetPassosHandler, widgetHorariosHandler, widgetMarcarHandler,
  widgetCadastrarHandler,
  widgetSugestaoMotivoHandler,
  widgetUsarMotivoHandler, widgetNumerosHandler, widgetPacienteHandler, widgetPingHandler, widgetSyncHandler } from '../controllers/widget-franquia.controller.js';
import { widgetConflitoHandler, widgetEscolherPacienteHandler } from '../controllers/widget-conflito.controller.js';
import { ponteCartaoHandler, pontePausarHandler, ponteResumoIaHandler, ponteRetomarHandler, pontePassarSofiaHandler, ponteTodosEstadoHandler, ponteTodosHandler } from '../controllers/ponte.controller.js';
import { copilotoPerguntarHandler, copilotoVozSessaoHandler } from '../controllers/copiloto.controller.js';
import { ponteContadorHandler, ponteFilaHandler } from '../controllers/ponte-fila.controller.js';
import { ponteCamposHandler, ponteGuiaHandler, ponteMoverHandler } from '../controllers/ponte-guia.controller.js';
import {
  ponteEtiquetasDaContaHandler,
  ponteLigacaoHandler,
  pontePorEtiquetaHandler,
  ponteRespostasHandler,
  ponteTirarEtiquetaHandler,
} from '../controllers/ponte-acoes.controller.js';
import { faxinaConversasHandler, avisoNaoLidasHandler, preencheCamposHandler } from '../controllers/faxina.controller.js';
import { relatorioRedeDiariaHandler } from '../controllers/relatorio-rede.controller.js';
import { lerRevisaoHandler, mudarStatusDaRevisaoHandler, mudarStatusDoSinalHandler, casosDeTesteHandler } from '../controllers/revisao-diaria.controller.js';
import { relatorioMensalRedeHandler } from '../controllers/relatorio-mensal-rede.controller.js';
import {
  cerebroPanoramaHandler,
  cerebroPacienteHandler,
  cerebroUnidadesHandler,
  chaveDeServicoOuSessao,
} from '../controllers/cerebro.controller.js';
import { listarAltaHandler, decidirAltaHandler } from '../controllers/alta.controller.js';
import { iaApiHandler } from '../controllers/ia-unidade.controller.js';
import { previaCargaHandler, aplicarCargaHandler } from '../controllers/franquia-carga.controller.js';
import {
  listarAutomacoesHandler,
  definirAutomacaoHandler,
  limparAutomacaoHandler,
  redeAutomacoesHandler,
  visaoDaRedeHandler,
  rodarFaxinaHandler,
  simulacoesHandler,
} from '../controllers/automacoes.controller.js';
import { digitandoHandler } from '../controllers/whatsapp-meta.controller.js';
import { suporteMenuWebhookHandler } from '../controllers/suporte-menu.controller.js';
import { telegramChamadosWebhookHandler } from '../controllers/suporte-bot-chamados.controller.js';
import { joaoofTelegramWebhookHandler } from '../controllers/joaoof-telegram.controller.js';
import {
  apagarConhecimentoHandler,
  criarConhecimentoHandler,
  editarConhecimentoHandler,
  listarConhecimentoHandler,
  lerPausaHandler,
  listarDemandasHandler,
  mudarPausaHandler,
  reabrirHandler,
  resolverHandler,
} from '../controllers/suporte-painel.controller.js';
import { mandarParaClaudeHandler, proximaHandler, resultadoHandler } from '../controllers/suporte-claude.controller.js';
import {
  ligacaoCombinarHandler,
  ligacaoDesligarHandler,
  ligacaoEstadoHandler,
  ligacaoFilaHandler,
  ligacaoLigarHandler,
  ligacaoPainelHandler,
  ligacaoPermissaoHandler,
  webhookLigacoesHandler,
  webhookLigacoesVerifyHandler,
} from '../controllers/ligacao-whatsapp.controller.js';
import { rodarDiagnostico } from '../services/diagnostics.service.js';
import { apiReference } from '@scalar/express-api-reference';
import { gerarOpenApi } from '../docs/openapi.js';

export const apiRouter = Router();

apiRouter.post('/webhooks/:unitSlug/kommo', handleKommoWebhook);
apiRouter.post('/webhooks/:unitSlug/salesbot', handleSalesbotWebhook);
apiRouter.post('/webhooks/:unitSlug/widget', handleWidgetRequest);
apiRouter.get('/webhooks/:unitSlug/meta', handleMetaVerify);
apiRouter.post('/webhooks/:unitSlug/meta', handleMetaWebhook);
apiRouter.get('/webhooks/:unitSlug/instagram', handleInstagramVerify);
apiRouter.post('/webhooks/:unitSlug/instagram', handleInstagramWebhook);
apiRouter.get('/webhooks/:unitSlug/facebook', handleInstagramVerify);
apiRouter.post('/webhooks/:unitSlug/facebook', handleInstagramWebhook);
apiRouter.post('/webhooks/kommo', handleKommoWebhook);
apiRouter.post('/webhooks/salesbot', handleSalesbotWebhook);
// Ligação pelo WhatsApp: webhook `calls` da Meta (repassado pelo n8n com X-DD-Token, ou direto com a assinatura).
apiRouter.get('/webhooks/whatsapp/ligacoes', webhookLigacoesVerifyHandler);
apiRouter.post('/webhooks/whatsapp/ligacoes', webhookLigacoesHandler);
// Menu de suporte no WhatsApp (instância analista-dt do Evolution). Também aceita o caminho com o nome do evento, caso o webhook por evento esteja ligado.
apiRouter.post('/webhooks/suporte-menu', suporteMenuWebhookHandler);
apiRouter.post('/webhooks/suporte-menu/:evento', suporteMenuWebhookHandler);
// Comandos /pausar /voltar /status do @ddchamados_bot (Telegram). O segredo vem no cabeçalho X-Telegram-Bot-Api-Secret-Token, nunca na URL.
apiRouter.post('/webhooks/telegram-chamados', telegramChamadosWebhookHandler);
// Joaoof (27/11/2026): a volta do João pelo Telegram. Segredo no cabeçalho; sem JOAOOF_TELEGRAM_SEGREDO recusa tudo.
apiRouter.post('/webhooks/telegram-joaoof', joaoofTelegramWebhookHandler);
// Painel do suporte (suporte.doutordigitalconsultoria.com): só administrador geral.
apiRouter.get('/suporte/demandas', requireAuth, requireSuperAdmin, listarDemandasHandler);
apiRouter.post('/suporte/demandas/:protocolo/resolver', requireAuth, requireSuperAdmin, resolverHandler);
apiRouter.post('/suporte/demandas/:protocolo/reabrir', requireAuth, requireSuperAdmin, reabrirHandler);
apiRouter.get('/suporte/conhecimento', requireAuth, requireSuperAdmin, listarConhecimentoHandler);
apiRouter.post('/suporte/conhecimento', requireAuth, requireSuperAdmin, criarConhecimentoHandler);
apiRouter.put('/suporte/conhecimento/:id', requireAuth, requireSuperAdmin, editarConhecimentoHandler);
apiRouter.delete('/suporte/conhecimento/:id', requireAuth, requireSuperAdmin, apagarConhecimentoHandler);
apiRouter.post('/suporte/demandas/:protocolo/claude', requireAuth, requireSuperAdmin, mandarParaClaudeHandler);
// Botão Pausar/Retomar do painel (a mesma chave do /pausar do Telegram).
apiRouter.get('/suporte/pausa', requireAuth, requireSuperAdmin, lerPausaHandler);
apiRouter.post('/suporte/pausa', requireAuth, requireSuperAdmin, mudarPausaHandler);
// Trabalhador do agente de suporte (Claude Code na VPS, usuário isolado): só com a chave de serviço SUPORTE_CLAUDE_CHAVE.
apiRouter.post('/suporte/claude/proxima', proximaHandler);
apiRouter.post('/suporte/claude/:protocolo/resultado', resultadoHandler);

apiRouter.get('/integrations/:unitSlug/session-stats/:leadId', sessionStatsHandler);
apiRouter.get('/integrations/sla-report', slaReportHandler);

apiRouter.get('/debug/diagnostico', requireAuth, requireSuperAdmin, async (_req, res) => {
  try {
    res.json(await rodarDiagnostico());
  } catch (err) {
    res.status(500).json({ error: 'diagnostico_falhou', message: err instanceof Error ? err.message : String(err) });
  }
});

apiRouter.get('/openapi.json', (req, res) => {
  const base = `${req.protocol}://${req.get('host')}/api`;
  res.json(gerarOpenApi(apiRouter, base));
});

apiRouter.get(
  '/docs',
  apiReference({
    url: '/api/openapi.json',
    theme: 'purple',
    pageTitle: 'API do Agente DT',
  }),
);

apiRouter.get('/health', (_req, res) => {
  res.json({ ok: true, ts: new Date().toISOString() });
});

/**
 * Prontidão de verdade, para quem orquestra decidir se manda tráfego.
 *
 * O /health acima responde "ok" mesmo com o Postgres fora — ele diz só que o
 * processo está de pé. Isso já basta pra liveness (reiniciar travado), mas
 * mentia como readiness: o contêiner recebia tráfego sem conseguir atender.
 *
 * Aqui o banco é tocado de verdade. Fica sem autenticação de propósito — probe
 * de orquestrador não faz login — e por isso não devolve detalhe nenhum além do
 * necessário: 200 ou 503, sem versão, sem topologia, sem mensagem de erro do
 * driver, que seria entregar mapa da infraestrutura pra quem só chamou uma URL.
 */
apiRouter.get('/health/ready', async (_req, res) => {
  const t0 = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true, banco: 'ok', ms: Date.now() - t0 });
  } catch {
    res.status(503).json({ ok: false, banco: 'fora', ms: Date.now() - t0 });
  }
});

/** Saúde da IA para o vigia externo (GitHub Actions): ok/degradado/fora. Fechada sem HEALTH_IA_TOKEN; ver o controller. */
apiRouter.get('/health/ia', saudeIaExternaHandler);

apiRouter.post('/auth/login', loginHandler);

// Extensão «Doutor Digital no WhatsApp Web» (painel lateral do Chrome; 03/12/2026): token próprio por unidade, só a origem da extensão.
// A extensão NUNCA envia mensagem nem lê o texto das conversas — aqui também não existe rota que envie.
apiRouter.post('/extensao/login', (req, res, next) => extensao().soDaExtensao(req, res, next), (req, res) => extensao().login(req, res));
apiRouter.post('/extensao/logout', (req, res, next) => extensao().soDaExtensao(req, res, next), (req, res) => extensao().logout(req, res));
apiRouter.get('/extensao/eu', (req, res, next) => extensao().soDaExtensao(req, res, next), (req, res) => extensao().eu(req, res));
apiRouter.post('/extensao/conversa', (req, res, next) => extensao().soDaExtensao(req, res, next), (req, res) => extensao().conversa(req, res));
apiRouter.post('/extensao/saude', (req, res, next) => extensao().soDaExtensao(req, res, next), (req, res) => extensao().saude(req, res));
apiRouter.post('/extensao/sinal', (req, res, next) => extensao().soDaExtensao(req, res, next), (req, res) => extensao().sinal(req, res));
apiRouter.post('/extensao/pausa', (req, res, next) => extensao().soDaExtensao(req, res, next), (req, res) => extensao().pausar(req, res));
apiRouter.delete('/extensao/pausa', (req, res, next) => extensao().soDaExtensao(req, res, next), (req, res) => extensao().religar(req, res));
// administração dos tokens (sessão do painel, super-administrador)
apiRouter.get('/extensao/tokens', requireAuth, requireSuperAdmin, (req, res) => extensao().listarTokens(req, res));
apiRouter.delete('/extensao/tokens/:id', requireAuth, requireSuperAdmin, (req, res) => extensao().revogarToken(req, res));
apiRouter.post('/extensao/revogar', requireAuth, requireSuperAdmin, (req, res) => extensao().revogarDoEmail(req, res));

// Recepção pausa a Sofia pela página /pausa/:slug com o código da unidade (sem sessão).
apiRouter.get('/public/pausa/:slug', publicStatusHandler);
apiRouter.post('/public/pausa/:slug', publicPausarHandler);
apiRouter.delete('/public/pausa/:slug', publicRetomarHandler);
// Pausa de UM lead, com data de volta (mesmo código da unidade).
apiRouter.get('/public/pausa/:slug/lead/:leadId', publicLeadStatusHandler);
apiRouter.post('/public/pausa/:slug/lead/:leadId', publicLeadPausarHandler);
apiRouter.delete('/public/pausa/:slug/lead/:leadId', publicLeadRetomarHandler);

// A unidade ensina a Sofia pela página /aprendizados/:slug com o código da unidade (sem sessão; chave aprendizados-pela-unidade).
apiRouter.get('/public/aprendizados/:slug', publicAprendizadosHandler);
apiRouter.post('/public/aprendizados/:slug', publicAprendizadosSalvarHandler);
apiRouter.post('/public/aprendizados/:slug/previa', publicAprendizadosPreviaHandler);
apiRouter.post('/public/aprendizados/:slug/conversa', publicAprendizadosConversaHandler);
apiRouter.post('/public/aprendizados/:slug/regra/:id', publicAprendizadosLigarHandler);
// "Testar a IA" no menu do Chatwoot: unidades da atendente e conversas com a IA pausada (login do Chatwoot).
apiRouter.get('/public/testar-ia/unidades', testarIaUnidadesHandler);
apiRouter.get('/public/testar-ia/pausadas', testarIaPausadasHandler);
// tela Agente do Chatwoot (13/11): resumo dos 👍/👎, revisar 👎 e pedidos à Doutor Digital — login do Chatwoot da atendente
apiRouter.get('/public/agente/painel', agentePainelHandler);
apiRouter.get('/public/agente/detalhe', agenteDetalheHandler);
apiRouter.get('/public/agente/pausa', agentePausaVerHandler);
apiRouter.post('/public/agente/pausa', agentePausarHandler);
apiRouter.post('/public/agente/pausa/retomar', agenteReligarHandler);
apiRouter.post('/public/agente/avaliacoes/:id/revisar', agenteRevisarHandler);
apiRouter.get('/public/agente/pedidos', agentePedidosHandler);
apiRouter.post('/public/agente/pedidos', agenteNovoPedidoHandler);
apiRouter.get('/public/agente/registro', agenteRegistroHandler);
// tela Agente das unidades do Kommo (24/11): página /agente/:slug com o código da unidade (sem sessão). Ensinar/Testar/Pausar/Conferir usam as rotas acima de /pausa, /aprendizados e /ia.
apiRouter.get('/public/agente-kommo/:slug/estado', agenteKommoEstadoHandler);
apiRouter.get('/public/agente-kommo/:slug/painel', agenteKommoPainelHandler);
apiRouter.get('/public/agente-kommo/:slug/pausadas', agenteKommoPausadasHandler);
apiRouter.get('/public/agente-kommo/:slug/resultados', agenteKommoResultadosHandler);
apiRouter.get('/public/agente-kommo/:slug/pedidos', agenteKommoPedidosHandler);
apiRouter.post('/public/agente-kommo/:slug/pedidos', agenteKommoNovoPedidoHandler);
// tela Robôs do Chatwoot (14/11): lista, enviados e configuração por robô — login do Chatwoot; só administrador altera
apiRouter.get('/public/robos', robosHandler);
apiRouter.get('/public/robos/enviados', robosEnviadosHandler);
apiRouter.get('/public/robos/automacoes', robosAutomacoesHandler);
apiRouter.post('/public/robos/automacoes/:id', robosAutomacaoMudarHandler);
apiRouter.post('/public/robos/:regra', robosMudarHandler);
// tela Disparos do Chatwoot (16/11): filtrar, escolher o modelo aprovado, prévia, aprovar e acompanhar — login do Chatwoot; aprovar só quem a unidade ou a administração autoriza
apiRouter.get('/public/disparos', disparosHandler);
apiRouter.get('/public/disparos/opcoes', disparosOpcoesHandler);
apiRouter.get('/public/disparos/relatorio', disparosRelatorioHandler);
apiRouter.post('/public/disparos/contar', disparosContarHandler);
apiRouter.post('/public/disparos/ondas', disparosMontarHandler);
apiRouter.get('/public/disparos/ondas/:id', disparosOndaHandler);
apiRouter.post('/public/disparos/ondas/:id/aprovar', disparosAprovarHandler);
apiRouter.post('/public/disparos/ondas/:id/cancelar', disparosCancelarHandler);
apiRouter.post('/public/disparos/ajuste', disparosAjusteHandler);
// tela Tarefas do Chatwoot (18/11): mensagem agendada, ligação e lembrete. Login do Chatwoot; o WhatsApp das meninas só a administração da Doutor Digital cadastra
apiRouter.get('/public/tarefas', tarefasHandler);
apiRouter.get('/public/tarefas/buscar', tarefasBuscarHandler);
apiRouter.get('/public/tarefas/contexto', tarefasContextoHandler);
apiRouter.get('/public/tarefas/recentes', tarefasRecentesHandler);
apiRouter.get('/public/tarefas/modelos', tarefasModelosHandler);
apiRouter.post('/public/tarefas', tarefasCriarHandler);
apiRouter.post('/public/tarefas/zap', tarefasZapHandler);
apiRouter.get('/public/tarefas/ligar', ligarInfoHandler);
apiRouter.post('/public/tarefas/ligacao', ligarRegistrarHandler);
apiRouter.post('/public/tarefas/:id/editar', tarefasEditarHandler);
apiRouter.post('/public/tarefas/:id/cancelar', tarefasCancelarHandler);
apiRouter.post('/public/tarefas/:id/confirmar', tarefasConfirmarHandler);
apiRouter.post('/public/tarefas/:id/feita', tarefasFeitaHandler);
apiRouter.post('/public/tarefas/:id/resultado', tarefasResultadoHandler);
// Funil de etapas do Chatwoot (Dashboard App): chave X-Funil-Chave derivada do token do Chatwoot (sem sessão).
apiRouter.post('/public/central/estado', centralEstadoHandler);
apiRouter.post('/public/central/geral', centralGeralHandler);
apiRouter.post('/public/central/pessoa', centralPessoaHandler);
// Evolution → Chatwoot: "lida" (✓✓) do que sai pelo celular da unidade. Chave em ?k= (mascarada no log).
apiRouter.post('/public/evolution/lida', lidaEvolutionHandler);
// Chatwoot → agente-dt: mensagem nova do paciente (transcrição do áudio + Sofia em seco). Chave em ?k= (mascarada no log).
apiRouter.post('/public/chatwoot/evento', eventoChatwootHandler);
// Chatwoot (canal nativo WhatsApp Cloud) → Kapso: troca Bearer por X-API-Key e repassa (kapso-proxy.controller.ts).
apiRouter.all(/^\/public\/kapso-meta\/(.+)$/, (req, res) => void kapsoProxyHandler(req, res));
apiRouter.post('/public/central/chamados', centralChamadosHandler);
apiRouter.post('/public/central/chamados/feito', centralChamadoFeitoHandler);
apiRouter.get('/public/funil/quadro', funilQuadroHandler);
apiRouter.get('/public/funil/caixas', funilCaixasHandler);
apiRouter.get('/public/funil/hoje', funilHojeHandler);
apiRouter.get('/public/funil/esperando', funilEsperandoHandler);
apiRouter.get('/public/funil/oportunidades', funilOportunidadesHandler);
apiRouter.get('/public/funil/marketing', funilMarketingHandler);
apiRouter.get('/public/funil/gestor', funilGestorHandler);
apiRouter.get('/public/funil/gestao', funilGestaoHandler);
apiRouter.post('/public/funil/mover', funilMoverHandler);
apiRouter.get('/public/funil/conversa/:id', funilConversaHandler);
apiRouter.post('/public/funil/campos', funilCamposHandler);
apiRouter.post('/public/funil/responsavel', funilResponsavelHandler);
apiRouter.post('/public/funil/nota', funilNotaHandler);
apiRouter.post('/public/funil/mensagem', funilMensagemHandler);
apiRouter.post('/public/funil/tarefa', funilTarefaHandler);
apiRouter.post('/public/funil/tarefa/:id/feita', funilTarefaFeitaHandler);
apiRouter.post('/public/funil/novo', funilNovoHandler);
// Assistente da atendente no Chatwoot (v1: só lê e sugere). Login do Chatwoot da própria pessoa; desligada sem CHATWOOT_ASSISTENTE_SLUGS.
apiRouter.get('/public/assistente/estado', assistenteEstadoHandler);
apiRouter.post('/public/assistente/sugerir', assistenteSugerirHandler);
apiRouter.post('/public/assistente/perguntar', assistentePerguntarHandler);
apiRouter.get('/public/assistente/pausa', assistentePausaEstadoHandler);
apiRouter.post('/public/assistente/pausa', assistentePausaAcaoHandler);
apiRouter.post('/public/assistente/avaliar', assistenteAvaliarHandler);
apiRouter.get('/public/assistente/respostas', assistenteRespostasHandler);
apiRouter.post('/public/assistente/modelo-preenchido', assistenteModeloPreenchidoHandler);
// «Cadastrar e agendar» (📅 da caixa de texto do CRM): só com a chave da unidade ligada (CHATWOOT_CADASTRAR_AGENDAR_SLUGS); login de quem atende em cabeçalhos próprios
apiRouter.get('/public/agendar/estado', agendarEstadoHandler);
apiRouter.get('/public/agendar/dados', agendarDadosHandler);
apiRouter.get('/public/agendar/horarios', agendarHorariosHandler);
apiRouter.post('/public/agendar', agendarGravarHandler);
// Tela «Relatórios» do CRM: SÓ a administradora da conta (papel conferido no servidor), só nas contas de CHATWOOT_RELATORIOS_CONTAS. Só leitura.
apiRouter.get('/public/relatorios/leads', relatoriosLeadsHandler);
// «Números» (11/12): só leitura, só gestão (403 para os demais)
apiRouter.get('/public/funil/numeros', numerosHandler);
// «Em qual clínica entrar?» (16/12): as contas da pessoa + o estado dos 3 selos; só leitura; nasce DESLIGADO (só e-mail de CHATWOOT_SELETOR_CONTA_EMAILS; senão 404 «desligado»)
apiRouter.get('/public/funil/contas-status', seletorContaHandler);
// «Resgate» (14/12): a lista de resgate da unidade da conta, com o login do Chatwoot; lê e acrescenta linhas no RH. Chave por unidade (nasce desligada): 404 «desligado» enquanto não for ligada
apiRouter.get('/public/funil/resgate', resgateLerHandler);
// «posso abrir o Resgate?» (atalho da barra de baixo do celular): a mesma conferência da lista, sem ler o RH e sem devolver paciente
apiRouter.get('/public/funil/resgate/acesso', resgateAcessoHandler);
apiRouter.post('/public/funil/resgate/acao', resgateAcaoHandler);
apiRouter.post('/public/funil/resgate/lead', resgateLeadHandler);
// «Grupos» (15/12): os grupos do WhatsApp não oficial que a gestão escolheu, lidos e respondidos pela equipe, com o login do Chatwoot. Chave por unidade (nasce desligada): 404 «desligado» enquanto não for ligada.
// `/arquivo` vale por endereço assinado (foto e arquivo vão em <img>/<audio>, que não levam o login).
apiRouter.get('/public/grupos', gruposListaHandler);
apiRouter.get('/public/grupos/mensagens', gruposMensagensHandler);
apiRouter.get('/public/grupos/nao-lidas', gruposNaoLidasHandler);
apiRouter.post('/public/grupos/lida', gruposLidaHandler);
apiRouter.post('/public/grupos/enviar', gruposEnviarHandler);
apiRouter.get('/public/grupos/disponiveis', gruposDisponiveisHandler);
apiRouter.post('/public/grupos/escolher', gruposEscolherHandler);
apiRouter.get('/public/grupos-arquivo', gruposArquivoHandler);
// O histórico antigo do paciente (mensagens de antes do CRM novo) acima da conversa: só leitura, login do Chatwoot de quem abriu a conversa.
apiRouter.get('/public/historico/conversa', historicoConversaHandler);
apiRouter.get('/public/paciente/conversa', secaoDaConversaHandler);
// O SINO de avisos do CRM: a lista de quem está na tela e o «lido» (a única escrita). Login do Chatwoot; nasce desligado (CRM_AVISOS_CONTAS vazia): 404 «desligado»
apiRouter.get('/public/avisos', avisosListarHandler);
apiRouter.post('/public/avisos/lido', avisosLidoHandler);
// «digitando…» e «online» do número não oficial: só leitura, login do Chatwoot de quem está na tela. Nasce desligada (CHATWOOT_WA_PRESENCA_CONTAS): 404 «desligado»
apiRouter.get('/public/wa/presenca', waPresencaHandler);
// fase B: ao abrir a conversa, manda ao paciente (caixa não oficial) um «parou de digitar» invisível que inscreve o número na presença dele. Chave `wa-presenca-inscrever` (catálogo), desligada por padrão: 404 «desligado»
apiRouter.post('/public/wa/presenca/inscrever', waInscreverHandler);

// Widgets privados do Kommo (coluna do cartão) leem a agenda da franquia com chave por unidade (sem sessão).
apiRouter.get('/public/widget/:slug/ping', widgetPingHandler);
apiRouter.get('/public/widget/:slug/sync', widgetSyncHandler);
apiRouter.get('/public/widget/:slug/paciente', widgetPacienteHandler);
// Dois pacientes da franquia no mesmo telefone (regra de 16/10): a SDR escolhe UMA vez qual é o do cartão.
apiRouter.get('/public/widget/:slug/conflito', widgetConflitoHandler);
apiRouter.post('/public/widget/:slug/conflito/escolher', widgetEscolherPacienteHandler);
apiRouter.get('/public/widget/:slug/numeros', widgetNumerosHandler);
// Extensão "Ponte" do WhatsApp Web: o cartão do Kommo da conversa aberta. Mesma chave por unidade, SÓ LEITURA.
// Fica ACIMA do requireAuth global, como toda /public: abaixo dele a chave nunca seria lida.
// POST para nome e telefone irem no corpo, fora da URL (log de acesso); não escreve nada.
apiRouter.post('/public/widget/:slug/ponte/cartao', ponteCartaoHandler);
// Fase 2 da Ponte: a fila do dia (só leitura, cache por conta), pausar/retomar a Sofia num paciente (a mesma
// pausa do widget "Pausar a Sofia", única escrita da Ponte — no Kommo, nunca no WhatsApp) e o "Resumir com IA".
apiRouter.get('/public/widget/:slug/ponte/fila', ponteFilaHandler);
apiRouter.post('/public/widget/:slug/ponte/pausa', pontePausarHandler);
apiRouter.delete('/public/widget/:slug/ponte/pausa', ponteRetomarHandler);
apiRouter.post('/public/widget/:slug/ponte/resumo-ia', ponteResumoIaHandler);
// "🤖 Passar para a Sofia": o histórico da conversa no WhatsApp Web vira contexto e a Sofia assume este paciente (responde pelo Kommo).
apiRouter.post('/public/widget/:slug/ponte/passar-sofia', pontePassarSofiaHandler);
// "Sofia atende todos": fura a janela de horário da IA da unidade até uma hora (máx. 24 h).
apiRouter.get('/public/widget/:slug/ponte/todos', ponteTodosEstadoHandler);
apiRouter.post('/public/widget/:slug/ponte/todos', ponteTodosHandler);
// Copiloto da recepção (v1: só lê, explica e sugere campos — nunca grava). Chave por unidade; só nas unidades de COPILOTO_UNIDADES.
apiRouter.post('/public/widget/:slug/copiloto/perguntar', copilotoPerguntarHandler);
// Voz em tempo real: só emite o acesso temporário; o áudio vai do navegador direto para a OpenAI.
apiRouter.post('/public/widget/:slug/copiloto/voz/sessao', copilotoVozSessaoHandler);
// Fase 3 da Ponte: etiquetas (ver as da conta, pôr e tirar — ▶ só com confirmação), o resultado da ligação da
// fila "Começar a ligar" (campos ☎ + nota) e as respostas prontas para COPIAR. Tudo no Kommo, nunca no WhatsApp.
apiRouter.get('/public/widget/:slug/ponte/etiquetas', ponteEtiquetasDaContaHandler);
apiRouter.post('/public/widget/:slug/ponte/etiquetas', pontePorEtiquetaHandler);
apiRouter.delete('/public/widget/:slug/ponte/etiquetas', ponteTirarEtiquetaHandler);
apiRouter.post('/public/widget/:slug/ponte/ligacao', ponteLigacaoHandler);
apiRouter.get('/public/widget/:slug/ponte/respostas', ponteRespostasHandler);
// Fase 4 da Ponte (0.4.0): "O que eu faço agora?" — o guia da etapa (só leitura), gravar os campos que faltam e
// mudar a etapa (só as do COMERCIAL que são da SDR; nunca GANHO nem TRATAMENTO; confirmação explícita, porque mover
// dispara os robôs da etapa). E o contador do ícone: pacientes esperando resposta (só leitura, cache por conta).
apiRouter.get('/public/widget/:slug/ponte/guia', ponteGuiaHandler);
apiRouter.post('/public/widget/:slug/ponte/campos', ponteCamposHandler);
apiRouter.post('/public/widget/:slug/ponte/mover', ponteMoverHandler);
apiRouter.get('/public/widget/:slug/ponte/contador', ponteContadorHandler);
// Marcar consulta de dentro do cartão (unidade sem Sofia): mesma chave por unidade, limite próprio de escrita.
apiRouter.get('/public/widget/:slug/horarios', widgetHorariosHandler);
apiRouter.post('/public/widget/:slug/marcar', widgetMarcarHandler);
// Só cadastrar o paciente na franquia, sem consulta (botão do widget; liga por unidade na tela de Automações).
apiRouter.post('/public/widget/:slug/cadastrar', widgetCadastrarHandler);
apiRouter.get('/public/widget/:slug/sugestao-motivo', widgetSugestaoMotivoHandler);
apiRouter.post('/public/widget/:slug/sugestao-motivo/usar', widgetUsarMotivoHandler);
// O que o widget ensina no cartão: o que esta pessoa já entendeu, e o "entendi".
apiRouter.get('/public/widget/:slug/passos', widgetPassosHandler);
apiRouter.post('/public/widget/:slug/passos', widgetPassoEntendiHandler);
// Ligação pelo WhatsApp de dentro do cartão (Calling API da Meta) — ver controllers/ligacao-whatsapp.controller.ts.
apiRouter.get('/public/widget/:slug/ligacao/painel', ligacaoPainelHandler);
apiRouter.get('/public/widget/:slug/ligacao/fila', ligacaoFilaHandler);
apiRouter.post('/public/widget/:slug/ligacao/permissao', ligacaoPermissaoHandler);
apiRouter.post('/public/widget/:slug/ligacao/combinar', ligacaoCombinarHandler);
apiRouter.post('/public/widget/:slug/ligacao/ligar', ligacaoLigarHandler);
apiRouter.get('/public/widget/:slug/ligacao/chamada/:id', ligacaoEstadoHandler);
apiRouter.post('/public/widget/:slug/ligacao/chamada/:id/desligar', ligacaoDesligarHandler);

// Recepção decide alta e recuperação pela página /alta/:slug (mesmo código da unidade).
// ALTA nunca é automática: o gatilho dela dispara um bot sem nenhuma condição.
apiRouter.get('/public/alta/:slug', listarAltaHandler);
apiRouter.post('/public/alta/:slug', decidirAltaHandler);
// A recepção vê a Sofia e as colunas pela página /ia/:slug (mesmo código da unidade, só leitura).
apiRouter.get('/public/ia/:slug', iaApiHandler);

// "Digitando…" + tique azul. Quem chama é o n8n do rastreio, que é quem tem o
// `wamid` do webhook cru da Meta; a decisão de acender fica aqui.
apiRouter.post('/public/whatsapp/:slug/digitando', digitandoHandler);

// O cérebro (produto de organização de CRM, sem IA atendendo): lê a franquia e o Kommo
// lado a lado e devolve o que não bate. Só leitura — quem escreve campo é outra rota,
// que ainda não existe, e mover etapa nunca vai ser daqui.
//
// Fica ACIMA do `requireAuth` de propósito: a rotina das 17h entra por chave de serviço,
// e o `requireAuth` global responderia 401 antes de alguém olhar a chave. Quem entra sem
// chave passa pela mesma cadeia de sempre — `requireAuth` e depois o acesso à unidade —,
// então pelo navegador nada muda.
apiRouter.get('/cerebro/unidades', chaveDeServicoOuSessao(requireAuth), cerebroUnidadesHandler);
apiRouter.get(
  '/units/:id/cerebro/panorama',
  chaveDeServicoOuSessao(requireAuth, requireUnitAccess),
  cerebroPanoramaHandler,
);
apiRouter.get(
  '/units/:id/cerebro/paciente',
  chaveDeServicoOuSessao(requireAuth, requireUnitAccess),
  cerebroPacienteHandler,
);

// A faxina do inbox: o n8n chama às 20h com a chave de serviço. Acima do requireAuth
// pelo mesmo motivo das rotas do cérebro — o 401 global viria antes de alguém ler a
// chave. Simula por padrão; só fecha de verdade com `simular: false` no corpo.
apiRouter.post('/faxina/conversas', chaveDeServicoOuSessao(requireAuth, requireSuperAdmin), faxinaConversasHandler);
apiRouter.post('/alertas/nao-lidas', chaveDeServicoOuSessao(requireAuth, requireSuperAdmin), avisoNaoLidasHandler);

// O relatório das 18h da rede (chefe). SÓ LEITURA: devolve texto e números, não envia nada — o n8n
// é quem manda, depois de o texto ser aprovado. Acima do requireAuth pelo mesmo motivo das rotas
// de cima: com chave de serviço, o 401 global viria antes de alguém olhar a chave.
apiRouter.get('/relatorios/rede-diaria', chaveDeServicoOuSessao(requireAuth, requireSuperAdmin), relatorioRedeDiariaHandler);
// Revisão diária das mensagens automáticas + sinais de erro do paciente (Parauapebas, só leitura; o status é a única escrita): só administrador geral.
apiRouter.get('/revisao-diaria', requireAuth, requireSuperAdmin, lerRevisaoHandler);
apiRouter.post('/revisao-diaria/:id/status', requireAuth, requireSuperAdmin, mudarStatusDaRevisaoHandler);
apiRouter.get('/sinais-de-erro/casos-de-teste', requireAuth, requireSuperAdmin, casosDeTesteHandler);
apiRouter.post('/sinais-de-erro/:id/status', requireAuth, requireSuperAdmin, mudarStatusDoSinalHandler);
// Franquia + custo de WhatsApp do mês (alimenta o relatório mensal de CRM). SÓ LEITURA, mesma chave de serviço.
apiRouter.get('/relatorios/mensal-rede', chaveDeServicoOuSessao(requireAuth, requireSuperAdmin), relatorioMensalRedeHandler);
apiRouter.post('/campos/preencher', chaveDeServicoOuSessao(requireAuth, requireSuperAdmin), preencheCamposHandler);
// Bling (ERP) da HM Tecnologia. O retorno da autorização é PÚBLICO (quem chega é o navegador do
// administrador do Bling, com `code` e `state`). Gravar o aplicativo e gerar o link ESCREVEM: só sessão
// de SUPER_ADMIN. Situação e teste são leitura: aceitam também a chave de serviço (por isso acima do
// requireAuth global).
apiRouter.get('/bling/callback', blingCallbackHandler);
apiRouter.put('/bling/:slug/app', requireAuth, requireSuperAdmin, blingAppHandler);
apiRouter.post('/bling/:slug/autorizar', requireAuth, requireSuperAdmin, blingAutorizarHandler);
apiRouter.get('/bling/:slug/status', chaveDeServicoOuSessao(requireAuth, requireSuperAdmin), blingStatusHandler);
apiRouter.get('/bling/:slug/teste', chaveDeServicoOuSessao(requireAuth, requireSuperAdmin), blingTesteHandler);

// Placar das campanhas de disparo (Outubro Rosa…). Mostra primeiro nome de paciente: só chave de serviço ou
// super-admin. Acima do requireAuth global, senão a chave nunca é lida.
apiRouter.get('/campanhas/:id', chaveDeServicoOuSessao(requireAuth, requireSuperAdmin), campanhaPlacarHandler);
apiRouter.get('/campanhas/:id/painel', chaveDeServicoOuSessao(requireAuth, requireSuperAdmin), campanhaPainelHandler);
apiRouter.post('/campanhas/:id/coletar', chaveDeServicoOuSessao(requireAuth, requireSuperAdmin), campanhaColetarHandler);
apiRouter.put('/campanhas/:id/tela', chaveDeServicoOuSessao(requireAuth, requireSuperAdmin), campanhaTelaHandler);

// Disparo de campanha pela API oficial (campanha → onda → destinatário). Preparar, ler e PARAR aceitam a chave de
// serviço; APROVAR só com sessão de super-admin (e o e-mail em DISPARO_APROVADORES): o robô não aprova o próprio envio.
apiRouter.put('/disparo/campanhas/:slug', chaveDeServicoOuSessao(requireAuth, requireSuperAdmin), disparoCampanhaPutHandler);
apiRouter.get('/disparo/ondas', chaveDeServicoOuSessao(requireAuth, requireSuperAdmin), disparoOndasListarHandler);
apiRouter.post('/disparo/ondas', chaveDeServicoOuSessao(requireAuth, requireSuperAdmin), disparoOndaCriarHandler);
apiRouter.get('/disparo/ondas/:id', chaveDeServicoOuSessao(requireAuth, requireSuperAdmin), disparoOndaJsonHandler);
apiRouter.get('/disparo/ondas/:id/painel', chaveDeServicoOuSessao(requireAuth, requireSuperAdmin), disparoOndaPainelHandler);
apiRouter.get('/disparo/ondas/:id/resultado', chaveDeServicoOuSessao(requireAuth, requireSuperAdmin), disparoOndaResultadoHandler);
apiRouter.post('/disparo/ondas/:id/aprovar', requireAuth, requireSuperAdmin, disparoOndaAprovarHandler);
// RETOMAR (onda parada por SAIR) é do João, como aprovar: só sessão de super-admin, nunca a chave de serviço.
apiRouter.post('/disparo/ondas/:id/retomar', requireAuth, requireSuperAdmin, disparoOndaRetomarHandler);
apiRouter.post('/disparo/ondas/:id/cancelar', chaveDeServicoOuSessao(requireAuth, requireSuperAdmin), disparoOndaCancelarHandler);

// Chaves de API de terceiros (Asaas, Convênia, Tiquetaque). Escrever é só com SESSÃO de super-admin (a chave do Asaas
// mexe com dinheiro): a chave de serviço não serve aqui de propósito. Ler o status aceita a chave de serviço.
apiRouter.get('/integracoes', chaveDeServicoOuSessao(requireAuth, requireSuperAdmin), listarChavesHandler);
apiRouter.get('/integracoes/painel', requireAuth, requireSuperAdmin, painelIntegracoesHandler);
apiRouter.put('/integracoes/:slug/:provedor', requireAuth, requireSuperAdmin, salvarChaveHandler);

// API de métricas da Meta (`/api/v1`, SÓ leitura): a autenticação é a sessão do Chatwoot + gestão da conta, conferida DENTRO de cada handler
// (não é o requireAuth do console). Acima dele de propósito: sem isto o requireAuth responderia 401 de «console» a uma sessão do Chatwoot.
apiRouter.get('/v1/fontes', fontesV1Handler);
apiRouter.get('/v1/whatsapp/custos', whatsappCustosV1Handler);
apiRouter.get('/v1/whatsapp/modelos', whatsappModelosV1Handler);
apiRouter.get('/v1/anuncios/resumo', anunciosResumoV1Handler);
apiRouter.get('/v1/anuncios/campanhas', anunciosCampanhasV1Handler);
apiRouter.get('/v1/anuncios/anuncios', anunciosAnunciosV1Handler);
apiRouter.get('/v1/anuncios/serie', anunciosSerieV1Handler);
apiRouter.get('/v1/anuncios/contas', anunciosContasV1Handler);
apiRouter.get('/v1/funil', funilV1Handler);
// a ÚNICA escrita de `/v1`: a gestão escolhe a conta de anúncios da clínica (só vale id que o token da clínica enxerga)
apiRouter.post('/v1/anuncios/conta', anunciosEscolherContaV1Handler);
apiRouter.get('/v1/instagram/resumo', instagramResumoV1Handler);
apiRouter.get('/v1/instagram/posts', instagramPostsV1Handler);
apiRouter.get('/v1/instagram/serie', instagramSerieV1Handler);
// ligar o alcance: o endereço de autorização (sessão do CRM, só a administradora) e o RETORNO fixo que a Meta chama (sem sessão: vale o `state` assinado e de uso único)
apiRouter.get('/v1/instagram/conectar', instagramConectarHandler);
apiRouter.get('/v1/instagram/conectar/retorno', instagramRetornoHandler);
apiRouter.use('/v1', rotaV1NaoExiste);

apiRouter.use(requireAuth);

apiRouter.get('/auth/me', meHandler);
apiRouter.post('/auth/logout', logoutHandler);

apiRouter.get('/units', listUnitsHandler);
apiRouter.post('/units', requireSuperAdmin, createUnitHandler);
apiRouter.post('/units/:id/clone', requireSuperAdmin, cloneUnitHandler);
apiRouter.delete('/units/:id', requireSuperAdmin, deleteUnitHandler);

apiRouter.get('/units/:id', requireUnitAccess, getUnitHandler);
apiRouter.patch('/units/:id', requireUnitAccess, updateUnitHandler);
apiRouter.get('/units/:id/stats', requireUnitAccess, unitStatsHandler);
// Livro de resultados: o que a IA fez por conversa e o que aconteceu depois (Kommo + franquia).
apiRouter.get('/units/:id/resultados', requireUnitAccess, resultadosHandler);
apiRouter.post('/units/:id/resultados/recalcular', requireUnitAccess, recalcularResultadosHandler);
// Checklist da clínica nova (CRM Atende + IA): uso interno da Doutor Digital, só administrador geral.
apiRouter.get('/units/:id/checklist', requireSuperAdmin, checklistHandler);
apiRouter.put('/units/:id/checklist/itens/:itemId', requireSuperAdmin, marcarItemHandler);
apiRouter.put('/units/:id/checklist/entrega', requireSuperAdmin, definirEntregaHandler);
apiRouter.get('/units/:id/funcionamento', requireUnitAccess, funcionamentoHandler);
apiRouter.get('/units/:id/pausa', requireUnitAccess, unitPausaGetHandler);
apiRouter.post('/units/:id/pausa', requireUnitAccess, unitPausarHandler);
apiRouter.delete('/units/:id/pausa', requireUnitAccess, unitRetomarHandler);
apiRouter.get('/units/:id/dashboard', requireUnitAccess, dashboardHandler);
apiRouter.get('/units/:id/painel-unidade', requireUnitAccess, painelUnidadeHandler);
apiRouter.get('/units/:id/leads-bucket', requireUnitAccess, leadsBucketHandler);
apiRouter.get('/units/:id/integrations', requireUnitAccess, getIntegrations);
apiRouter.get('/units/:id/whatsapp-costs', requireUnitAccess, getWhatsappCostsHandler);
apiRouter.get('/units/:id/whatsapp-templates', requireUnitAccess, getWhatsappTemplatesHandler);
apiRouter.post('/units/:id/whatsapp-costs/sync', requireUnitAccess, syncWhatsappCostsHandler);
apiRouter.get('/units/:id/openai-debug', requireUnitAccess, openaiDebugHandler);
apiRouter.get('/units/:id/prompt-performance', requireUnitAccess, getPromptPerformanceHandler);
apiRouter.get('/units/:id/flagged-messages', requireUnitAccess, listFlaggedMessagesHandler);
apiRouter.post('/units/:id/preview-prompt', requireUnitAccess, previewPromptHandler);
apiRouter.post('/units/:id/playground/run', requireUnitAccess, playgroundRunHandler);

apiRouter.get('/units/:id/kommo-pipelines', requireUnitAccess, kommoPipelinesHandler);
apiRouter.get('/units/:id/kommo-fields', requireUnitAccess, kommoFieldsHandler);
apiRouter.get('/units/:id/kommo-salesbots', requireUnitAccess, kommoSalesbotsHandler);
apiRouter.get('/units/:id/kommo-tags', requireUnitAccess, kommoTagsHandler);
apiRouter.get('/units/:id/kommo-users', requireUnitAccess, kommoUsersHandler);
apiRouter.get('/units/:id/kommo-loss-reasons', requireUnitAccess, kommoLossReasonsHandler);
apiRouter.post('/units/:id/kommo-validate', requireUnitAccess, kommoValidateHandler);
apiRouter.post('/units/:id/meta-validate', requireUnitAccess, metaValidateHandler);
apiRouter.get('/units/:id/widget-status', requireUnitAccess, widgetStatusHandler);

apiRouter.get('/units/:id/templates', requireUnitAccess, listTemplatesHandler);
apiRouter.post('/units/:id/templates', requireUnitAccess, createTemplateHandler);
apiRouter.patch('/units/:id/templates/:templateId', requireUnitAccess, updateTemplateHandler);
apiRouter.delete('/units/:id/templates/:templateId', requireUnitAccess, deleteTemplateHandler);

apiRouter.get('/units/:id/changelog', requireUnitAccess, listChangeLogHandler);
apiRouter.get('/units/:id/lessons', requireUnitAccess, listLessonsHandler);
apiRouter.post('/units/:id/lessons', requireUnitAccess, createLessonHandler);
apiRouter.post('/units/:id/lessons/reflect', requireUnitAccess, reflectLessonsHandler);
apiRouter.post('/units/:id/strategy-lab', requireUnitAccess, runStrategyLabHandler);
apiRouter.post('/units/:id/strategy-lab/:runId/escolher', requireUnitAccess, chooseStrategyHandler);
apiRouter.get('/units/:id/knowledge-links', requireUnitAccess, listKnowledgeLinksHandler);
apiRouter.post('/units/:id/knowledge-links', requireUnitAccess, createKnowledgeLinkHandler);
apiRouter.post('/units/:id/knowledge-links/:linkId/processar', requireUnitAccess, reprocessKnowledgeLinkHandler);
apiRouter.delete('/units/:id/knowledge-links/:linkId', requireUnitAccess, deleteKnowledgeLinkHandler);
apiRouter.patch('/units/:id/lessons/:lessonId', requireUnitAccess, updateLessonHandler);
apiRouter.delete('/units/:id/lessons/:lessonId', requireUnitAccess, deleteLessonHandler);
apiRouter.get('/units/:id/knowledge', requireUnitAccess, listKnowledgeHandler);
apiRouter.post('/units/:id/knowledge', requireUnitAccess, createKnowledgeHandler);
apiRouter.patch('/units/:id/knowledge/:entryId', requireUnitAccess, updateKnowledgeHandler);
apiRouter.delete('/units/:id/knowledge/:entryId', requireUnitAccess, deleteKnowledgeHandler);

apiRouter.get('/units/:id/actions', requireUnitAccess, listActionsHandler);
apiRouter.post('/units/:id/actions', requireUnitAccess, createActionHandler);
apiRouter.patch('/units/:id/actions/:actionId', requireUnitAccess, updateActionHandler);
apiRouter.delete('/units/:id/actions/:actionId', requireUnitAccess, deleteActionHandler);

apiRouter.get('/global-actions', requireSuperAdmin, listGlobalActionsHandler);
apiRouter.post('/global-actions', requireSuperAdmin, createGlobalActionHandler);
apiRouter.patch('/global-actions/:actionId', requireSuperAdmin, updateGlobalActionHandler);
apiRouter.delete('/global-actions/:actionId', requireSuperAdmin, deleteGlobalActionHandler);

apiRouter.get('/reports/conversations', reportConversationsHandler);
apiRouter.get('/reports/llm-cost', reportLlmCostHandler);
apiRouter.get('/reports/actions', reportActionsHandler);
apiRouter.get('/reports/errors', reportErrorsHandler);
apiRouter.get('/reports/whatsapp-cost', reportWhatsappCostHandler);

apiRouter.get('/units/:id/lead-field-rules', requireUnitAccess, listLeadFieldRulesHandler);
apiRouter.get('/units/:id/cartoes-para-juntar', requireUnitAccess, cartoesParaJuntarHandler);
apiRouter.get(
  '/units/:id/lead-field-rules/coverage',
  requireUnitAccess,
  captureCoverageHandler,
);
apiRouter.post('/units/:id/lead-field-rules', requireUnitAccess, createLeadFieldRuleHandler);
apiRouter.patch('/units/:id/lead-field-rules/:ruleId', requireUnitAccess, updateLeadFieldRuleHandler);
apiRouter.delete('/units/:id/lead-field-rules/:ruleId', requireUnitAccess, deleteLeadFieldRuleHandler);

apiRouter.get('/units/:id/instagram/comments', requireUnitAccess, listInstagramCommentsHandler);
apiRouter.post(
  '/units/:id/instagram/comments/:commentRowId/approve',
  requireUnitAccess,
  approveInstagramCommentHandler,
);
apiRouter.post(
  '/units/:id/instagram/comments/:commentRowId/reject',
  requireUnitAccess,
  rejectInstagramCommentHandler,
);

apiRouter.post('/system/emergency-pause', requireAuth, emergencyPauseHandler);
apiRouter.post('/system/resume', requireAuth, resumeHandler);
apiRouter.get('/units/:id/follow-up/rules', requireUnitAccess, listFollowUpRulesHandler);
apiRouter.post('/units/:id/follow-up/rules', requireUnitAccess, upsertFollowUpRuleHandler);
apiRouter.post('/units/:id/follow-up/toggle', requireUnitAccess, toggleFollowUpHandler);

apiRouter.get('/units/:id/saude-ia', requireUnitAccess, saudeIaHandler);
apiRouter.get('/units/:id/spine/status', requireUnitAccess, spineStatusHandler);
apiRouter.patch('/units/:id/spine/reminder', requireUnitAccess, updateReminderHandler);
apiRouter.get('/units/:id/spine/schedules', requireUnitAccess, spineSchedulesHandler);
apiRouter.post('/units/:id/spine/ping', requireUnitAccess, spinePingHandler);
apiRouter.post('/units/:id/spine/sync-lead', requireUnitAccess, syncLeadHandler);

apiRouter.get('/units/:id/spine/lead-links', requireUnitAccess, listLeadLinksHandler);
apiRouter.post('/units/:id/spine/lead-preview', requireUnitAccess, previewLeadHandler);
apiRouter.get('/units/:id/spine/prontidao', requireUnitAccess, prontidaoHandler);
apiRouter.get('/units/:id/spine/pendentes', requireUnitAccess, pendentesHandler);
apiRouter.post('/units/:id/spine/patient-preview', requireUnitAccess, previewPatientHandler);
apiRouter.post('/units/:id/spine/sync-patient', requireUnitAccess, syncPatientHandler);

// Carga de implantação (equipe DD): traz pro Kommo os pacientes que só existem na franquia.
// Fica ABAIXO do requireAuth de propósito, e com requireSuperAdmin: é operação de implantação,
// não do dia a dia da unidade. O POST só escreve com `aplicar: true` no corpo.
apiRouter.get('/units/:id/implantacao/carga', requireSuperAdmin, previaCargaHandler);
apiRouter.post('/units/:id/implantacao/carga', requireSuperAdmin, aplicarCargaHandler);

// Automações por unidade. Super admin porque metade delas move cartão.
apiRouter.get('/automacoes/rede', requireSuperAdmin, redeAutomacoesHandler);
apiRouter.get('/automacoes/visao-da-rede', requireSuperAdmin, visaoDaRedeHandler);
apiRouter.get('/units/:id/automacoes', requireSuperAdmin, listarAutomacoesHandler);
apiRouter.get('/units/:id/automacoes/:automacao/simulacoes', requireSuperAdmin, simulacoesHandler);
apiRouter.post('/units/:id/automacoes/faxina-do-mes/rodar', requireSuperAdmin, rodarFaxinaHandler);
apiRouter.put('/units/:id/automacoes/:automacao', requireSuperAdmin, definirAutomacaoHandler);
apiRouter.delete('/units/:id/automacoes/:automacao', requireSuperAdmin, limparAutomacaoHandler);
apiRouter.post('/units/:id/spine/cancel-schedule', requireUnitAccess, cancelScheduleHandler);
apiRouter.post('/units/:id/spine/confirm-schedule', requireUnitAccess, confirmScheduleHandler);
apiRouter.get('/units/:id/spine/bi/leads-sources', requireUnitAccess, biLeadsSourcesHandler);
apiRouter.post('/units/:id/agenda/blocks', requireUnitAccess, createAgendaBlockHandler);
apiRouter.get('/units/:id/agenda/blocks', requireUnitAccess, listAgendaBlocksHandler);
apiRouter.post('/units/:id/agenda/blocks/bulk', requireUnitAccess, createAgendaBlockBulkHandler);
apiRouter.delete('/units/:id/agenda/blocks/bulk', requireUnitAccess, deleteAgendaBlockBulkHandler);
apiRouter.delete('/units/:id/agenda/blocks/:blockId', requireUnitAccess, deleteAgendaBlockHandler);
apiRouter.get('/units/:id/kommo-lead-custom-fields', requireUnitAccess, listKommoLeadCustomFieldsHandler);

apiRouter.get('/traces', listTraces);
apiRouter.get('/traces/:id', getTrace);
// Registro da montagem de contexto da Sofia (Context Engine): só contagens, situações e ids. SÓ SUPER_ADMIN.
apiRouter.get('/contexto-registros', requireSuperAdmin, listarContextoRegistrosHandler);
apiRouter.get('/contexto-registros/:id', requireSuperAdmin, detalheDoContextoRegistroHandler);
apiRouter.get('/stats', getStats);
apiRouter.get('/dashboard', dashboardAggregateHandler);
apiRouter.get('/system-logs', listSystemLogs);
apiRouter.get('/system-logs/modules', listSystemLogModules);
apiRouter.get('/llm-calls', listLlmCallsHandler);
apiRouter.get('/llm-calls/:id', getLlmCallHandler);
apiRouter.get('/conversations', listConversationsHandler);
apiRouter.get('/conversations/:id', getConversationHandler);
apiRouter.patch('/messages/:messageId/flag', flagMessageHandler);
apiRouter.get('/conversations/:id/evaluation', getConversationEvaluationHandler);
apiRouter.post('/conversations/:id/evaluate', reEvaluateConversationHandler);

apiRouter.get('/config', getConfig);
apiRouter.get('/config/flatten', getFlattenedPrompt);
apiRouter.put('/config', putConfig);

apiRouter.get('/alerts', requireSuperAdmin, getAlerts);

apiRouter.get('/delivery-monitor', requireSuperAdmin, getDeliveryMonitor);

apiRouter.get('/users', requireSuperAdmin, listUsersHandler);
apiRouter.post('/users', requireSuperAdmin, createUserHandler);
apiRouter.patch('/users/:id', requireSuperAdmin, updateUserHandler);
apiRouter.delete('/users/:id', requireSuperAdmin, deleteUserHandler);

apiRouter.get('/admin/kommo-fields', requireSuperAdmin, async (_req, res) => {
  try {
    const raw = (await KommoService.listLeadCustomFields()) as {
      _embedded?: { custom_fields?: Array<{ id: number; name: string; type: string }> };
    };
    const fields = (raw?._embedded?.custom_fields ?? []).map((f) => ({
      id: f.id,
      name: f.name,
      type: f.type,
    }));
    res.json({ ok: true, fields });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ ok: false, error: msg });
  }
});

apiRouter.get('/admin/kommo-salesbots', requireSuperAdmin, async (_req, res) => {
  try {
    const raw = (await KommoService.listSalesbots()) as {
      _embedded?: { salesbot?: Array<{ id: number; name: string }> };
    };
    const bots = (raw?._embedded?.salesbot ?? []).map((b) => ({ id: b.id, name: b.name }));
    res.json({ ok: true, bots });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ ok: false, error: msg });
  }
});

// Sincronizador franquia → Kommo (campos + etapas): último resumo por unidade e varredura fora de hora.
// João, 23/09/2026: "pode rodar agora pra consertar esses cartões, depois segue de 15 em 15". `?slug=` limita a uma unidade.
apiRouter.get('/admin/franquia-sync', requireSuperAdmin, async (_req, res) => {
  const { resumoDoSync, varredurasEmVoo, panoramaDoSync } = await import('../lib/franquia-sync-worker.js');
  // `emVoo` e `panorama` são o que explicam por que a fila não andou — sem eles a tela só mostra o
  // passado, e a pergunta "por que forçar não pegou?" continua sem resposta.
  res.json({
    ok: true,
    varreduras: resumoDoSync(),
    emVoo: varredurasEmVoo(),
    panorama: await panoramaDoSync(),
  });
});
apiRouter.post('/admin/franquia-sync/varrer', requireSuperAdmin, async (req, res) => {
  const { varrerAgora } = await import('../lib/franquia-sync-worker.js');
  const slug = typeof req.query.slug === 'string' && req.query.slug.trim() ? req.query.slug.trim() : undefined;
  res.status(202).json({ ok: true, slug: slug ?? '*', ...varrerAgora(slug) });
});

apiRouter.post('/admin/clear-cache', requireAuth, async (_req, res) => {
  const { clearAllConfigCache } = await import('../agent/config.js');
  const { clearAllUnitCache } = await import('../services/units.service.js');
  const { clearDedupCache } = await import('../lib/dedup-cache.js');
  const configCleared = clearAllConfigCache();
  const unitCleared = clearAllUnitCache();
  const dedupCleared = clearDedupCache();
  res.json({
    ok: true,
    cleared: {
      configCache: configCleared,
      unitBySlugCache: unitCleared.slug,
      unitByIdCache: unitCleared.id,
      dedupCache: dedupCleared,
    },
  });
});
