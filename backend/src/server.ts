import express from 'express';
import { PAGINA_PRIVACIDADE, PAGINA_TERMOS } from './lib/paginas-legais.js';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from './lib/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { apiRouter } from './routes/api.routes.js';
import { apagarCofreDeArquivos, ligarConectorRemoto } from './mcp-remoto/producao.js';
import { paginaPausaHandler } from './controllers/pausa.controller.js';
import { paginaAprendizadosHandler } from './controllers/aprendizados.controller.js';
import { ligarNovaClinica, somenteCadastroNoHostDeCadastro } from './controllers/nova-clinica.controller.js';
import { ligarWebhookPluggy } from './controllers/pluggy-webhook.controller.js';
import { mascararUrlDoLog } from './lib/mascara-url-log.js';
import { paginaAgenteHandler } from './controllers/agente-chatwoot.controller.js';
import { paginaAgenteKommoHandler } from './controllers/agente-kommo.controller.js';
import { paginaRobosHandler } from './controllers/robos.controller.js';
import { paginaDisparosHandler } from './controllers/disparos.controller.js';
import { menuFunilHandler, paginaFunilHandler } from './controllers/funil.controller.js';
import { corsDoAssistente, paginaAssistenteHandler } from './controllers/assistente.controller.js';
import { fonteDmSansHandler } from './lib/fonte-dm-sans.js';
import { corsDoApp, iconeAppHandler, manifestoAppHandler } from './lib/chatwoot-app-instalavel.js';
import { origensDoChatwoot } from './lib/origens-do-chatwoot.js';
import { paginaAltaHandler } from './controllers/alta.controller.js';
import { paginaIaHandler } from './controllers/ia-unidade.controller.js';
import { getCheckpointer } from './agent/graph.js';
import { ensureDefaultUnit } from './services/units.service.js';
import { startWhatsappCostScheduler, stopWhatsappCostScheduler } from './lib/whatsapp-cost-scheduler.js';
import { startInstagramFotoWorker, stopInstagramFotoWorker } from './lib/instagram-foto-worker.js';
import { startInstagramRenovacaoWorker, stopInstagramRenovacaoWorker } from './lib/instagram-conexao.js';
import { startDashboardMvRefresher, stopDashboardMvRefresher } from './lib/dashboard-mv-refresher.js';
import { startFollowUpWorker, stopFollowUpWorker } from './lib/follow-up-worker.js';
import { startReminderWorker, stopReminderWorker } from './lib/reminder-worker.js';
import { startReactivationWorker, stopReactivationWorker } from './lib/reactivation-worker.js';
import { startPausaEquipeVoltaWorker, stopPausaEquipeVoltaWorker } from './lib/pausa-equipe-volta.js';
import { startLeadPausaWorker, stopLeadPausaWorker } from './lib/lead-pausa-worker.js';
import { startSlaAlertWorker, stopSlaAlertWorker } from './lib/sla-alert-worker.js';
import { startSemRespostaWorker, stopSemRespostaWorker } from './lib/sem-resposta-worker.js';
import { startSemRespostaGrupoWorker, stopSemRespostaGrupoWorker } from './lib/sem-resposta-grupo.js';
import { ROTA_WEBHOOK_KOMMO, parserDoWebhookKommo } from './lib/parser-webhook-kommo.js';
import { guardarCorpoCruSeForRota } from './lib/corpo-cru-webhook.js';
import { startAgendamentoPerdidoWorker, stopAgendamentoPerdidoWorker } from './lib/agendamento-perdido-worker.js';
import { startPrometeuSemMarcarWorker, stopPrometeuSemMarcarWorker } from './lib/prometeu-sem-marcar-worker.js';
import { startEtiquetasAutoWorker, stopEtiquetasAutoWorker } from './lib/etiquetas-auto-worker.js';
import { startRotinaExLeadWorker, stopRotinaExLeadWorker } from './lib/rotina-exlead-worker.js';
import { startTaxaErroWorker, stopTaxaErroWorker } from './lib/taxa-erro-worker.js';
import { startVigiaRedeWorker, stopVigiaRedeWorker } from './lib/vigia-rede-banco.js';
import { startVigiaCanaisWorker, stopVigiaCanaisWorker } from './lib/vigia-canais-banco.js';
import { startRadarErrosWorker, stopRadarErrosWorker } from './lib/radar-erros-banco.js';
import { startCardValidationWorker, stopCardValidationWorker } from './lib/card-validation-worker.js';
import { startStaleReplyMonitor } from './lib/stale-reply-monitor.js';
import { startJudgeWorker, stopJudgeWorker } from './lib/judge-worker.js';
import { startResultadosWorker, stopResultadosWorker } from './lib/resultados-worker.js';
import { iniciarAutomacoes } from './lib/automacoes-estado.js';
import { iniciarConfigChatwoot } from './lib/chatwoot-unidades-banco.js';
import { iniciarCrmCompartilhado } from './lib/crm-compartilhado.js';
import { iniciarSupervisorDosWorkers, encerrarSupervisorDosWorkers, estadoDosWorkers } from './lib/worker-lease.js';
import { agendarRecuperacao, posseDaLideranca } from './lib/recuperar-turnos.js';
import { ganchosDeRecuperacao, iniciarTurnoAdiado } from './controllers/webhook.controller.js';
import { definirIniciadorDoTurno } from './lib/atendimento-adiado.js';
import { esperarTurnosDoDesligamento } from './lib/turnos-em-andamento.js';
import { idsEmVoo } from './lib/agent-coalescer.js';
import { desligarComGraca, fecharServidor, planoDeDesligamento } from './lib/desligamento.js';
import { startVozSessaoWorker, stopVozSessaoWorker } from './lib/voz-sessao-worker.js';
import { iniciarVigiaDeQualidade, pararVigiaDeQualidade } from './lib/qualidade-numero-worker.js';
import { startCacheKeepaliveWorker, stopCacheKeepaliveWorker } from './lib/cache-keepalive-worker.js';
import { startParadosWorker, stopParadosWorker } from './lib/parados-worker.js';
import { startMotivoNoCabecalhoWorker, stopMotivoNoCabecalhoWorker } from './lib/motivo-no-cabecalho-worker.js';
import { startPerdaIaWorker, stopPerdaIaWorker } from './lib/perda-ia-worker.js';
import { startSinalPixWorker, stopSinalPixWorker } from './lib/sinal-pix-worker.js';
import { startEntradaAutomaticaWorker, stopEntradaAutomaticaWorker } from './lib/entrada-automatica-worker.js';
import { startRotinaEtapasWorker, stopRotinaEtapasWorker } from './lib/rotina-etapas-worker.js';
import { startNaoLidasWorker, stopNaoLidasWorker } from './lib/nao-lidas-worker.js';
import { startRotinaAniversarioWorker, stopRotinaAniversarioWorker } from './lib/rotina-aniversario-worker.js';
import { startCutucadaAposEquipeWorker, stopCutucadaAposEquipeWorker } from './lib/cutucada-apos-equipe-worker.js';
import { startFiguraLeadMudoWorker, stopFiguraLeadMudoWorker } from './lib/figura-lead-mudo.js';
import { startCampanhaWorker, stopCampanhaWorker } from './lib/campanha-worker.js';
import { startResumoDiarioIaWorker, stopResumoDiarioIaWorker } from './lib/resumo-diario-ia-worker.js';
import { startSuporteLembreteWorker, stopSuporteLembreteWorker } from './lib/suporte-lembrete-worker.js';
import { startJoaoofWorker, stopJoaoofWorker } from './joaoof/worker.js';
import { startDisparoWorker, stopDisparoWorker } from './lib/disparo-worker.js';
import { startFaxinaDoMesWorker, stopFaxinaDoMesWorker } from './lib/faxina-do-mes-worker.js';
import { startPreencheCamposWorker, stopPreencheCamposWorker } from './lib/preenche-campos-worker.js';
import { startOrganizacaoIaWorker, stopOrganizacaoIaWorker } from './lib/organizacao-ia-worker.js';
import { startBlingRenovacaoWorker, stopBlingRenovacaoWorker } from './lib/bling-renovacao-worker.js';
import { startFranquiaSyncWorker, stopFranquiaSyncWorker } from './lib/franquia-sync-worker.js';
import { startFranquiaCalendarioWorker, stopFranquiaCalendarioWorker } from './lib/franquia-calendario-worker.js';
import { startRecuperacaoAgendaWorker, stopRecuperacaoAgendaWorker } from './lib/recuperacao-agenda-worker.js';
import { startResgateListaWorker, stopResgateListaWorker } from './lib/resgate-lista-worker.js';
import { iniciarFotosDosGrupos, pararFotosDosGrupos } from './lib/crm-grupos-fotos.js';
import { iniciarImportacoesPendentes, pararImportacoesPendentes } from './lib/crm-grupos-importar.js';
import { iniciarPurgaDoHistorico, pararPurgaDoHistorico } from './lib/agenda-historico.js';
import { startUnidadePorCanalWorker, stopUnidadePorCanalWorker } from './lib/unidade-por-canal-worker.js';
import { startUnidadeNoCartaoWorker, stopUnidadeNoCartaoWorker } from './lib/unidade-no-cartao-worker.js';
import { startNaoPacienteManualWorker, stopNaoPacienteManualWorker } from './lib/nao-paciente-manual-worker.js';
import { startConfirmacaoAnaliseWorker, stopConfirmacaoAnaliseWorker } from './lib/confirmacao-analise-worker.js';
import { startRenomearLeadWorker, stopRenomearLeadWorker } from './lib/renomear-lead-worker.js';
import { startCartoesParaJuntarWorker, stopCartoesParaJuntarWorker } from './lib/cartoes-para-juntar-worker.js';
import { startTipoLeadChegadaWorker, stopTipoLeadChegadaWorker } from './lib/tipo-lead-chegada-worker.js';
import { startLigacaoWhatsappWorker, stopLigacaoWhatsappWorker } from './controllers/ligacao-whatsapp.controller.js';
import { startChatwootReguaWorker, stopChatwootReguaWorker } from './lib/chatwoot-regua-worker.js';
import { startRevisaoDiariaWorker, stopRevisaoDiariaWorker } from './lib/revisao-diaria-worker.js';
import { startVigiaDeCaixa, stopVigiaDeCaixa } from './lib/caixa-vigia.js';
import { startAlarmeDeNumero, stopAlarmeDeNumero } from './lib/alarme-numero.js';
import { startAgendadosSemPixWorker, stopAgendadosSemPixWorker } from './lib/agendados-sem-pix-worker.js';
import { contaChatwootDoAmbiente, criarContextoChatwoot } from './mcp-remoto/chatwoot.js';
import { startCrmTarefasWorker, stopCrmTarefasWorker } from './lib/crm-tarefas-worker.js';
import { startCrmDemoraWorker, stopCrmDemoraWorker } from './lib/crm-demora-worker.js';
import { startListaFaltamDadosWorker, stopListaFaltamDadosWorker } from './lib/chatwoot-faltam-dados-worker.js';
import { startChatwootOrganizaCartaoWorker, stopChatwootOrganizaCartaoWorker } from './lib/chatwoot-organiza-cartao.js';
import { startFotosContatosWorker, stopFotosContatosWorker } from './lib/chatwoot-fotos-contatos.js';
import { paginaTarefasHandler } from './controllers/tarefas.controller.js';
import { paginaMetricasHandler } from './controllers/metricas-v1.controller.js';
import { paginaNumerosHandler } from './controllers/numeros.controller.js';
import { paginaResgateHandler } from './controllers/resgate-crm.controller.js';
import { paginaGruposHandler } from './controllers/crm-grupos-pagina.controller.js';
import { paginaRelatoriosHandler } from './controllers/relatorios.controller.js';
import { startChatwootAgendaWorker } from './lib/chatwoot-agenda.js';
import { startChatwootConversaDoLembreteWorker, stopChatwootConversaDoLembreteWorker } from './lib/chatwoot-conversa-do-lembrete.js';
import { startCrmAvisosWorker, stopCrmAvisosWorker } from './lib/crm-avisos-worker.js';
import { retomarVigiasDoRegistro } from './lib/chatwoot-ia.js';
import { startChatwootSofiaRetomadaWorker, stopChatwootSofiaRetomadaWorker } from './lib/chatwoot-sofia-retomada-worker.js';
import { startChatwootSofiaModeloWorker, stopChatwootSofiaModeloWorker } from './lib/chatwoot-sofia-modelo-worker.js';
import { startChatwootEsperaPerdidaWorker, stopChatwootEsperaPerdidaWorker } from './lib/chatwoot-espera-perdida-worker.js';
import { startChatwootDuplicadosWorker, stopChatwootDuplicadosWorker } from './lib/chatwoot-duplicados.js';
import { startChatwootCartaoUnicoWorker, stopChatwootCartaoUnicoWorker } from './lib/chatwoot-cartao-unico.js';
import { startChatwootRodizioWorker, stopChatwootRodizioWorker } from './lib/chatwoot-rodizio.js';
import { startChatwootPresencaWorker, stopChatwootPresencaWorker } from './lib/chatwoot-presenca.js';
import { startChatwootCapiWorker, stopChatwootCapiWorker } from './lib/chatwoot-capi.js';
import { startChatwootCapiDemoWorker, stopChatwootCapiDemoWorker } from './lib/chatwoot-capi-demo.js';
import { origemDaExtensaoPermitida } from './lib/extensao-origem.js';
import { instalarGuardaDeRede } from './simulacao/guarda-de-rede.js';

// Simulador da clínica: dentro de uma simulação nenhuma chamada de rede que ESCREVE sai do processo (fora dela a guarda é transparente).
instalarGuardaDeRede();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DOCS_DIR = path.resolve(__dirname, '../../docs');
/** Páginas soltas dos painéis de operação — ver o handler de hostname mais abaixo. */
const PAINEIS_DIR = path.resolve(__dirname, '../paineis');

interface RawBodyRequest extends express.Request {
  rawBody?: Buffer;
}

async function main(): Promise<void> {
  const app = express();

  // cadastro.doutordigitalconsultoria.com serve SÓ o formulário «nova clínica»: tudo o mais do agente dá 404 nesse host (primeira de todas, antes de CORS e rotas)
  app.use(somenteCadastroNoHostDeCadastro());

  // Widgets privados do Kommo rodam em https://<conta>.kommo.com e chamam SÓ as rotas /api/public/*
  // (agenda da franquia com chave por unidade, pausa com código). Pra elas o CORS libera o Kommo
  // SEM credenciais — o cookie de sessão do painel é SameSite=None e não pode viajar pra lá.
  const ORIGEM_KOMMO = /^https:\/\/[a-z0-9-]+\.(kommo\.com|amocrm\.(com|ru))$/i;
  // O dashboard (Vercel) também consome /api/public/*: a fila de alta mora aqui,
  // mas quem decide é a recepção, e ela já abre o dashboard todo dia. Página solta
  // é mais um endereço pra lembrar — em 2 dias no ar, 170 pacientes na fila e zero
  // decisões. Segue SEM credenciais: a autorização é o código da unidade no corpo
  // da chamada, não o cookie.
  const ORIGEM_DASHBOARD = /^https:\/\/([a-z0-9-]+\.)*doutordigitalconsultoria\.com$/i;
  // A extensão "Ponte" (painel lateral do Chrome no WhatsApp Web) chama só /api/public/widget/*, com a
  // chave da unidade no header. Com `host_permissions` o Chrome já dispensa o CORS para ela; liberar aqui
  // é para não encher o log de "origin bloqueado" a cada troca de conversa. Sem credenciais, como o Kommo.
  // Chrome: id de 32 letras a–p; Firefox (versão em extensao-ponte/firefox/): uuid da instalação.
  const ORIGEM_EXTENSAO = /^(chrome-extension:\/\/[a-p]{32}|moz-extension:\/\/[0-9a-f-]{36})$/;
  app.use(
    cors((req, cb) => {
      const origin = req.header('Origin');
      if (!origin) return cb(null, { origin: true, credentials: true });
      // o manifesto e os ícones do app instalável: só as origens do Chatwoot (nada de «*»)
      const doApp = corsDoApp(req.path, origin, origensDoChatwoot());
      if (doApp) return cb(null, doApp);
      // o botão da assistente (na página do Chatwoot) pergunta se está ligada; antes da regra geral do dashboard, que não libera X-CW-*
      const doAssistente = corsDoAssistente(req.path, origin, origensDoChatwoot());
      if (doAssistente) return cb(null, doAssistente);
      if (req.path.startsWith('/api/public/') && (ORIGEM_KOMMO.test(origin) || ORIGEM_DASHBOARD.test(origin))) {
        return cb(null, { origin: true, credentials: false, allowedHeaders: ['Content-Type', 'X-Widget-Key', 'X-Requested-With'], methods: ['GET', 'POST', 'DELETE', 'OPTIONS'] });
      }
      // Central do João (extensão do Chrome): chama do service worker, sem precisar de CORS; liberar só evita o WARN a cada minuto
      if (req.path.startsWith('/api/public/central/') && ORIGEM_EXTENSAO.test(origin)) {
        return cb(null, { origin: true, credentials: false, allowedHeaders: ['Content-Type', 'X-Central-Chave'], methods: ['POST', 'OPTIONS'] });
      }
      // Extensão «Doutor Digital no WhatsApp Web»: só a origem com o id da lista EXTENSAO_IDS (fecha por padrão). Token no cabeçalho, sem cookie.
      if (req.path.startsWith('/api/extensao/') && origemDaExtensaoPermitida(origin)) {
        return cb(null, { origin: true, credentials: false, allowedHeaders: ['Content-Type', 'Authorization'], methods: ['GET', 'POST', 'DELETE', 'OPTIONS'] });
      }
      if (req.path.startsWith('/api/public/widget/') && ORIGEM_EXTENSAO.test(origin)) {
        // DELETE: a fase 2 retoma a Sofia num paciente (`DELETE …/ponte/pausa`); a fase 3 tira etiqueta (`DELETE …/ponte/etiquetas`)
        return cb(null, { origin: true, credentials: false, allowedHeaders: ['Content-Type', 'X-Widget-Key'], methods: ['GET', 'POST', 'DELETE', 'OPTIONS'] });
      }
      const allowed = env.FRONTEND_ORIGIN.includes(origin);
      // a página do cofre de arquivos é do próprio backend (PUT same-origin leva Origin): não é origem estranha, sem alarme
      if (!allowed && !req.path.startsWith('/arquivos/')) {
        logger.warn(
          { origin, allowedOrigins: env.FRONTEND_ORIGIN },
          'CORS: origin bloqueado — verifique FRONTEND_ORIGIN no .env',
        );
      }
      return cb(null, { origin: allowed, credentials: true });
    }),
  );

  app.use(cookieParser());

  app.use((req, _res, next) => {
    // o token do cofre de arquivos e o código do formulário «nova clínica» viajam no caminho: nunca vão para o log
    logger.debug({ method: req.method, url: mascararUrlDoLog(req.url) }, 'http');
    next();
  });

  // Formulário público «nova clínica» (código de uso único). ANTES dos parsers gerais: a rota lê o corpo com teto de 64 KB e conta o limite de taxa antes de ler.
  ligarNovaClinica(app);

  // Webhook da Pluggy (leitura bancária do conector): assinatura sobre o corpo CRU, então também antes dos parsers gerais. Sem PLUGGY_WEBHOOK_SECRET responde 404.
  ligarWebhookPluggy(app);

  // Webhook do Kommo antes do parser geral: cartões em lote passam de 1000 parâmetros e o geral devolvia 413
  // antes do handler (ver parser-webhook-kommo.ts).
  app.use(ROTA_WEBHOOK_KOMMO, parserDoWebhookKommo());
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  app.use(
    express.json({
      limit: '1mb',
      // corpo cru das rotas que conferem assinatura da Meta (meta, instagram, facebook, ligações): pelo CAMINHO, sem a query string (corpo-cru-webhook.ts)
      verify: (req, _res, buf) => guardarCorpoCruSeForRota(req as RawBodyRequest, buf),
    }),
  );

  // Conector remoto do claude.ai (/mcp + OAuth). Desligado sem MCP_URL_PUBLICA no .env.
  await ligarConectorRemoto(app);

  // Termos de Uso e Política de Privacidade do «Doutor Digital Atende» (o Chatwoot aponta TERMS_URL/PRIVACY_URL para cá), 14/11/2026.
  app.get('/termos', (_req, res) => { res.set('Cache-Control', 'public, max-age=3600').type('html').send(PAGINA_TERMOS); });
  app.get('/privacidade', (_req, res) => { res.set('Cache-Control', 'public, max-age=3600').type('html').send(PAGINA_PRIVACIDADE); });
  // Página da recepção para pausar a Sofia por um tempo (protegida por código da unidade).
  app.get('/pausa/:slug', paginaPausaHandler);

  // Página da unidade para ensinar a Sofia (aprendizados), com código da unidade e chave por unidade.
  app.get('/aprendizados/:slug', paginaAprendizadosHandler);
  // A tela «Agente» do CRM para as unidades do Kommo (24/11): números da Sofia, pausar, ensinar, testar, conferir e pedir ajuste. Mesmo código da unidade.
  app.get('/agente/:slug', paginaAgenteKommoHandler);
  // Funil de etapas encaixado no Chatwoot (Dashboard App). A chave vem em ?k= e é mascarada no log abaixo.
  app.get('/funil', paginaFunilHandler);
  app.get('/funil/menu.js', menuFunilHandler);
  // O aplicativo instalável («Doutor Digital Atende», 08/12): o menu.js troca o manifesto do Chatwoot por este; público, com CORS aberto (ver lib/chatwoot-app-instalavel.ts).
  app.get('/funil/app.webmanifest', manifestoAppHandler);
  app.get('/funil/app-icone/:nome', iconeAppHandler);
  // A fonte DM Sans dos cartões novos do CRM, hospedada aqui (nunca o Google Fonts); cache de 1 ano, nome com versão (ver lib/fonte-dm-sans.ts).
  app.get('/funil/fonte/dm-sans-v1.woff2', fonteDmSansHandler);
  // "Agente" (menu do Chatwoot, 13/11): a equipe cuida da própria Sofia — avaliações, regras, teste, pausadas e pedidos à Doutor
  // Digital. Sob /funil para o menu entregar a sessão. /funil/testar-ia é o endereço antigo (menu.js em cache no navegador).
  app.get('/funil/agente', paginaAgenteHandler);
  app.get('/funil/testar-ia', paginaAgenteHandler);
  // «Robôs» (14/11): os robôs da régua por unidade (ver, ligar/desligar, tempo, modelo, enviados). Mesmo caminho do Agente: o menu entrega a sessão.
  app.get('/funil/robos', paginaRobosHandler);
  // «Disparos» (16/11): o «Broadcast» do CRM (filtro, modelo aprovado, prévia, aprovação, envio em ondas). Mesmo caminho das outras telas.
  app.get('/funil/disparos', paginaDisparosHandler);
  // «Tarefas» (18/11): mensagem agendada, ligação e lembrete para as meninas. Menu do CRM e aba dentro da conversa (Dashboard App); a página é a mesma.
  app.get('/funil/tarefas', paginaTarefasHandler);
  // «Métricas» (02/12): custo do WhatsApp, modelos e situação das fontes da Meta, SÓ para a gestão da conta (a API `/api/v1` é quem recusa os demais). Mesmo caminho das outras telas.
  app.get('/funil/metricas', paginaMetricasHandler);
  // «Relatórios» (08/12): leads novos, de onde vieram, agendaram/compareceram/fecharam. SÓ a administradora; a página é só a moldura (a API confere o papel).
  app.get('/funil/relatorios', paginaRelatoriosHandler);
  // «Números» (11/12): os números de WhatsApp da conta (oficial × não oficial, conectado, última mensagem). SÓ gestão; a página é só a moldura (a API confere o papel).
  app.get('/funil/numeros', paginaNumerosHandler);
  app.get('/funil/resgate', paginaResgateHandler);
  app.get('/funil/grupos', paginaGruposHandler);
  // Assistente da atendente: a página do painel (iframe do botão que entra pelo menu.js).
  app.get('/assistente', paginaAssistenteHandler);

  // Página da recepção para aprovar alta e marcar quem parou no meio.
  app.get('/alta/:slug', paginaAltaHandler);

  // Página da recepção para ver, no celular, se a Sofia e as colunas do Kommo estão certas (só leitura, mesmo código).
  app.get('/ia/:slug', paginaIaHandler);
  app.use('/api', apiRouter);

  app.use('/docs', express.static(DOCS_DIR, { extensions: ['html'] }));

  /**
   * Painéis de operação em endereço próprio (João, 29/09/2026: "eu não quero que esse front esteja
   * no agente dt... eu queria automacao. e franquia. ponto doutordigitalconsultoria.com").
   *
   * Servidos por ESTE backend, escolhidos pelo hostname. Isso mantém a API na mesma origem do
   * painel, o que dispensa CORS e dispensa alargar o cookie de sessão para
   * `*.doutordigitalconsultoria.com` — alargar faria checklist. e treinamento., que são outros
   * apps, enxergarem o cookie do console. O preço é um login por endereço.
   *
   * Fica DEPOIS de `/api` de propósito: a raiz do painel nunca pode sombrear uma rota da API.
   */
  // Map, não objeto literal: com objeto, um Host começando por `constructor.` ou `__proto__.`
  // acharia um valor herdado do protótipo e cairia num `sendFile` com lixo. Map só devolve o que foi
  // posto nele.
  const PAINEL_POR_HOST = new Map([
    ['automacao', 'automacao.html'],
    ['franquia', 'franquia.html'],
  ]);
  app.get('/', (req, res, next) => {
    const arquivo = PAINEL_POR_HOST.get(String(req.hostname).split('.')[0] ?? '');
    if (!arquivo) return next();
    res.sendFile(path.join(PAINEIS_DIR, arquivo));
  });


  await getCheckpointer();

  try {
    const def = await ensureDefaultUnit();
    logger.info({ id: def.id, slug: def.slug }, 'Unit default disponível');
  } catch (err) {
    logger.warn({ err }, 'falha ao semear Unit default — webhooks legados podem falhar');
  }

  // Antes de qualquer worker: sem isto, a primeira pergunta "esta automação está ligada?" cairia na
  // variável de ambiente e ignoraria o que a tela gravou. Em TODO processo, não só no líder — quem
  // atende webhook também pergunta.
  try {
    await iniciarAutomacoes();
  } catch (err) {
    logger.warn({ err }, 'falha ao carregar as automações — vale o .env até a próxima releitura');
  }
  // Configuração do CRM por unidade (caixas, gerente, prefixo dos modelos…): antes dos workers do Chatwoot. Nunca lança; sem banco vale a
  // semente de Parauapebas (o que estava escrito no código).
  await iniciarConfigChatwoot();
  // Kommo dividido entre duas unidades (Petrópolis + Caxias): carrega antes de qualquer escrita na franquia e
  // registra o carregador da trava de escrita. Não lança: se o banco falhar, a trava tenta de novo na 1ª escrita.
  await iniciarCrmCompartilhado();

  // Por processo: vigia respostas pendentes que ESTE processo prometeu entregar.
  startStaleReplyMonitor();

  // Um líder só. Em 04/09/2026 dois containers rodaram lado a lado por 18 h e
  // cada follow-up saiu duas vezes (148 pacientes). Quem detém o lease no banco
  // roda os workers; o outro processo espera — inclusive na janela do deploy.
  /** o timer da retomada da vigia «Sofia parou» (sai em `parar`: quem perdeu a liderança não rearma nada) */
  let retomadaDaVigia: NodeJS.Timeout | null = null;
  await iniciarSupervisorDosWorkers({
    iniciar: () => {
      startWhatsappCostScheduler();
      startInstagramFotoWorker();
      startInstagramRenovacaoWorker();
      startDashboardMvRefresher();
      startJudgeWorker();
      startFollowUpWorker();
      startReminderWorker();
      startReactivationWorker();
      startPausaEquipeVoltaWorker();
      startLeadPausaWorker();
      startSlaAlertWorker();
      startSemRespostaWorker();
      startSemRespostaGrupoWorker();
      startAgendamentoPerdidoWorker();
      startPrometeuSemMarcarWorker();
      startEtiquetasAutoWorker();
      startRotinaExLeadWorker();
      startTaxaErroWorker();
      startVigiaRedeWorker();
      startVigiaCanaisWorker();
      startRadarErrosWorker();
      startCardValidationWorker();
      startResultadosWorker();
      startVozSessaoWorker();
      startCacheKeepaliveWorker();
      startFranquiaSyncWorker();
      startFranquiaCalendarioWorker();
      startRecuperacaoAgendaWorker();
      startResgateListaWorker();
      iniciarPurgaDoHistorico();
      startParadosWorker();
      startMotivoNoCabecalhoWorker();
      startPerdaIaWorker();
      startSinalPixWorker();
      startEntradaAutomaticaWorker();
      startRotinaEtapasWorker();
      startUnidadePorCanalWorker();
      startUnidadeNoCartaoWorker();
      startNaoPacienteManualWorker();
      startConfirmacaoAnaliseWorker();
      startRenomearLeadWorker();
      startCartoesParaJuntarWorker();
      startTipoLeadChegadaWorker();
      startLigacaoWhatsappWorker();
      startNaoLidasWorker();
      startRotinaAniversarioWorker();
      startCutucadaAposEquipeWorker();
      startFiguraLeadMudoWorker();
      startCampanhaWorker();
      startResumoDiarioIaWorker();
      startSuporteLembreteWorker();
      startJoaoofWorker(); // Joaoof (agente do João): nasce desligado; JOAOOF_LIGADO=seco|ligado
      startDisparoWorker();
      startFaxinaDoMesWorker();
      startPreencheCamposWorker();
      startOrganizacaoIaWorker(); // IA organiza o cartão de Salto e Tatuí: nasce DESLIGADA (chave por unidade); seco 1 dia antes de ligar
      startBlingRenovacaoWorker();
      startChatwootReguaWorker();
      startRevisaoDiariaWorker(); // sinais de erro + revisão das 7h: nasce desligada (CHATWOOT_SINAIS_SLUGS), só Parauapebas, só lê
      startVigiaDeCaixa(criarContextoChatwoot(contaChatwootDoAmbiente())); // vigia de caixa parada: nasce em seco (chave por unidade)
      startAlarmeDeNumero(criarContextoChatwoot(contaChatwootDoAmbiente())); // alarme de número caído, 24 h: nasce DESLIGADO (chave por unidade)
      startAgendadosSemPixWorker(); // lista da manhã «agendados sem Pix» (chave por unidade; nasce em seco; sem PLUGGY_ITENS não faz nada)
      startCrmTarefasWorker();
      startCrmDemoraWorker();
      iniciarImportacoesPendentes(); // refaz a importação dos 7 dias de grupo que ficou pendente (a 1ª falhou): a cada 10 min, só com a chave ligada
      iniciarFotosDosGrupos(); // fotos dos Grupos do CRM (grupo e quem escreve): sem nenhuma unidade com a chave `chatwoot-grupos` ligada nada roda; 1 consulta a cada 4 s, teto por hora
      startFotosContatosWorker(); // fotos dos contatos (WhatsApp) pela Evolution da unidade: nasce desligado (CHATWOOT_FOTOS_CONTATOS_CONTAS vazia); com a conta e sem MODO=ligado só conta (seco)
      startListaFaltamDadosWorker(); // lista diária «Faltam dados» no grupo da clínica: nasce desligada (chave por unidade), manda WhatsApp só ligada
      startChatwootOrganizaCartaoWorker(); // preenche campos vazios do cartão do CRM: nasce em «só no papel» nas contas próprias
      startChatwootAgendaWorker();
      startChatwootConversaDoLembreteWorker(); // abre a conversa de quem tem consulta e não tem conversa (unidade fora da Kommo): chave própria, passa pelo seco (conta própria nasce no papel); só abre com a régua e a agenda LIGADAS
      startCrmAvisosWorker(); // o SINO de avisos do CRM: lê as conversas abertas e grava os avisos novos (só leitura no Chatwoot); sem CRM_AVISOS_CONTAS não faz nada
      // o alerta «Sofia parou» guarda os pendentes em memória e um deploy os apaga: 90 s depois de subir, reconstrói do Registro (sofia_evento, 24 h)
      retomadaDaVigia = setTimeout(() => void retomarVigiasDoRegistro(), 90_000);
      retomadaDaVigia.unref();
      startChatwootSofiaRetomadaWorker(); // a Sofia retoma quem ficou sem resposta por um silêncio que já não vale: chave por unidade, nasce DESLIGADA
      startChatwootSofiaModeloWorker(); // a Sofia escolhe o modelo aprovado quando a janela de 24 h fechou: chave por unidade, nasce DESLIGADA
      startChatwootEsperaPerdidaWorker(); // a mensagem cuja espera de 60 s se perdeu num deploy volta para a rodada normal da Sofia (sem chave: vale onde a Sofia está ligada; freio CHATWOOT_ESPERA_PERDIDA=0)
      startChatwootDuplicadosWorker();
      startChatwootCartaoUnicoWorker(); // um cartão por pessoa que fala pelos dois números: chave por unidade, nasce DESLIGADA
      startChatwootPresencaWorker(); // relógio de presença: usa a configuração do rodízio; destino em CRM_PRESENCA_DESTINO
      startChatwootRodizioWorker(); // rodízio pelo turno: só roda com CHATWOOT_RODIZIO_CONFIG; estado por unidade na tela de automações
      startChatwootCapiWorker();
      startChatwootCapiDemoWorker(); // a vitrine da API de Conversões: só nota «📈 Enviado à Meta (demonstração)» em unidade com `demo: true`; NUNCA chama a Meta
      iniciarVigiaDeQualidade();
    },
    parar: () => {
      if (retomadaDaVigia) clearTimeout(retomadaDaVigia);
      retomadaDaVigia = null;
      pararVigiaDeQualidade();
      stopParadosWorker();
      stopMotivoNoCabecalhoWorker();
      stopPerdaIaWorker();
      stopSinalPixWorker();
      stopEntradaAutomaticaWorker();
      stopRotinaEtapasWorker();
      stopUnidadePorCanalWorker();
      stopUnidadeNoCartaoWorker();
      stopNaoPacienteManualWorker();
      stopConfirmacaoAnaliseWorker();
      stopRenomearLeadWorker();
      stopCartoesParaJuntarWorker();
      stopTipoLeadChegadaWorker();
      stopLigacaoWhatsappWorker();
      stopNaoLidasWorker();
      stopRotinaAniversarioWorker();
      stopCutucadaAposEquipeWorker();
      stopFiguraLeadMudoWorker();
      stopCampanhaWorker();
      stopResumoDiarioIaWorker();
      stopSuporteLembreteWorker();
      stopJoaoofWorker();
      stopDisparoWorker();
      stopFaxinaDoMesWorker();
      stopPreencheCamposWorker();
      stopOrganizacaoIaWorker();
      stopBlingRenovacaoWorker();
      stopChatwootReguaWorker();
      stopRevisaoDiariaWorker();
      stopVigiaDeCaixa();
      stopAlarmeDeNumero();
      stopAgendadosSemPixWorker();
      stopCrmTarefasWorker();
      stopCrmDemoraWorker();
      stopListaFaltamDadosWorker();
      stopChatwootOrganizaCartaoWorker();
      stopFotosContatosWorker();
      pararFotosDosGrupos();
      pararImportacoesPendentes();
      stopChatwootDuplicadosWorker();
      stopChatwootConversaDoLembreteWorker();
      stopChatwootCartaoUnicoWorker();
      stopChatwootRodizioWorker();
      stopCrmAvisosWorker();
      stopChatwootPresencaWorker();
      stopChatwootCapiWorker();
      stopChatwootCapiDemoWorker();
      stopChatwootSofiaRetomadaWorker();
      stopChatwootSofiaModeloWorker();
      stopChatwootEsperaPerdidaWorker();
      stopFranquiaSyncWorker();
      stopFranquiaCalendarioWorker();
      stopRecuperacaoAgendaWorker();
      stopResgateListaWorker();
      pararPurgaDoHistorico();
      stopCacheKeepaliveWorker();
      stopWhatsappCostScheduler();
      stopInstagramFotoWorker();
      stopInstagramRenovacaoWorker();
      stopDashboardMvRefresher();
      stopJudgeWorker();
      stopFollowUpWorker();
      stopReminderWorker();
      stopReactivationWorker();
      stopPausaEquipeVoltaWorker();
      stopLeadPausaWorker();
      stopSlaAlertWorker();
      stopSemRespostaWorker();
      stopSemRespostaGrupoWorker();
      stopAgendamentoPerdidoWorker();
      stopPrometeuSemMarcarWorker();
      stopEtiquetasAutoWorker();
      stopRotinaExLeadWorker();
      stopTaxaErroWorker();
      stopVigiaRedeWorker();
      stopVigiaCanaisWorker();
      stopRadarErrosWorker();
      stopCardValidationWorker();
      stopResultadosWorker();
      stopVozSessaoWorker();
    },
  });

  // O worker do unidade-por-canal reinicia o turno de quem esperou a unidade do cartão (lib/atendimento-adiado.ts) sem importar o controller.
  definirIniciadorDoTurno(iniciarTurnoAdiado);

  // Refaz o que o deploy matou no meio (lib/recuperar-turnos.ts). Só varre quem é líder do worker_leases em modo `lease`
  // (= o container antigo já drenou e soltou o lease), por 10 min, e só trace nascido perto da posse da liderança.
  const pararRecuperacao = agendarRecuperacao(ganchosDeRecuperacao, () => posseDaLideranca(estadoDosWorkers()));

  const server = app.listen(env.PORT, () => {
    logger.info(`Backend ouvindo em http://localhost:${env.PORT}`);
    logger.info(`Webhook URL → POST http://localhost:${env.PORT}/api/webhooks/{slug}/{kommo|salesbot|meta}`);
    logger.info(`Documentação → http://localhost:${env.PORT}/docs`);
  });

  let encerrando = false;
  const shutdown = async (signal: string) => {
    // SIGTERM seguido de SIGINT (ou o Swarm repetindo) não pode abrir um segundo desligamento: ele desconectaria o banco
    // no meio da drenagem do primeiro.
    if (encerrando) {
      logger.info({ signal }, 'shutdown já em andamento — sinal ignorado');
      return;
    }
    encerrando = true;
    logger.info({ signal }, 'shutdown iniciado');
    // Este processo está saindo: a varredura de turnos perdidos é do próximo.
    pararRecuperacao();
    // A varredura da «espera perdida» também é deste processo: para AGORA, não depois da drenagem. Nos 20 a 55 s da drenagem ela ainda marcaria uma conversa e começaria uma rodada
    // que o SIGTERM corta (a marca ficaria e aquela mensagem não seria atendida nunca mais). Quem já está rodando termina (conta como turno em andamento); ninguém novo começa.
    stopChatwootEsperaPerdidaWorker();
    // Ordem (lib/desligamento.ts): espera o Traefik tirar este container da lista → fecha a porta → drena a fila do
    // coalescer e espera os turnos da IA (Timbó, lead 5142896, 30/10/2026: a foto da paciente morreu na fila do
    // coalescer). Turno no meio não pode ser cortado: deixa o checkpoint com chamada sem resultado e a conversa passa a
    // tomar 400 do modelo. Tudo dentro dos 60 s do stop_grace_period (docker-compose.yml).
    const r = await desligarComGraca(planoDeDesligamento(), {
      agora: () => Date.now(),
      dormir: (ms) => new Promise((res) => setTimeout(res, ms)),
      fecharPorta: (ms) => fecharServidor(server, ms),
      // O cofre de arquivos (contratos com CPF/salário) sai do disco EM PARALELO à drenagem, assim que a porta fecha: se a drenagem
      // usar os 60 s e o Swarm mandar SIGKILL, os .bin já foram. Não gasta o prazo da IA.
      drenar: async (ms) => {
        // a limpeza respeita o mesmo prazo: disco que trava não segura o process.exit nem a contagem de turnos perdidos
        const limpeza = Promise.race([apagarCofreDeArquivos(), new Promise((res) => setTimeout(res, ms).unref())]);
        const [drenagem] = await Promise.all([esperarTurnosDoDesligamento(ms), limpeza]);
        return drenagem;
      },
    });
    const sobrou = r.restantes > 0 || r.filaRestante > 0;
    // `traceIdsPerdidos`: os traces que ficaram RUNNING com este processo (para achar no banco depois do deploy).
    logger.warn(
      { ...r, ...(sobrou ? { traceIdsPerdidos: idsEmVoo() } : {}) },
      sobrou ? 'shutdown: turnos da IA ainda pendentes, saindo mesmo assim' : 'shutdown: turnos da IA terminaram',
    );
    // Solta o lease antes de desconectar: o container novo assume em ≤30 s.
    await encerrarSupervisorDosWorkers();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  logger.fatal({ err }, 'boot falhou');
  process.exit(1);
});
