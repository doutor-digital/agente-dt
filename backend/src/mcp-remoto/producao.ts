/**
 * O conector remoto com as peças de produção: login do console, unidades da franquia e contas do
 * Kommo do banco, o cérebro e o relatório cruzado. Só é chamado quando `MCP_URL_PUBLICA` está definida.
 */
import { createHmac } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Express } from 'express';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { User } from '@prisma/client';
import { z } from 'zod';
import { env } from '../lib/env.js';
import { logger } from '../lib/logger.js';
import { esperaDaPrimeiraCarga, manterAtualizado as manterAtualizadoBase } from './manter-atualizado.js';
import { prisma } from '../lib/prisma.js';
import { login } from '../services/auth.service.js';
import { chaveTelefone, normalizarNome, panoramaDaUnidade, parecencaDeNome, type Panorama } from '../services/cerebro.service.js';
import { createKommoClient, createKommoClientSemFreio } from '../services/kommo.service.js';
import { historicoOficial } from '../services/kommo-talks.service.js';
import type { Contexto } from '../franquia-mcp/contexto.js';
import type { Auditar } from '../franquia-mcp/ferramentas.js';
import { Cache } from '../franquia-mcp/ritmo.js';
import { ErroDeEntrada } from '../franquia-mcp/travas.js';
import type { Unidade } from '../franquia-mcp/unidade.js';
import { armazemPrisma } from './armazem-prisma.js';
import { executar } from './ferramenta.js';
import { criarContextoKommo, registrarFerramentasKommo, type UnidadeKommo } from './kommo.js';
import { criarContextoBling, registrarFerramentasBling, type ContaBling } from './bling.js';
import { registrarIntegracoes } from './integracoes.js';
import { registrarMetaEventos, type FonteRastreio } from './meta-eventos.js';
import { Pendentes, registrarEscritaKommo, type FonteEscrita } from './kommo-escrita.js';
import { registrarDisparo } from './disparo.js';
import { registrarRecuperacaoAgenda } from './recuperacao-agenda.js';
import { registrarArquivosSePermitido } from './arquivos.js';
import { dominiosPermitidos } from './baixar-url.js';
import { registrarAnexosSistemas } from './sistemas-anexo.js';
import { CofreDeArquivos, limitesDoAmbiente, type EventoDoCofre } from './cofre-arquivos.js';
import { montarRotasDoCofre } from './cofre-http.js';
import { fonteDeDisparo } from './disparo-producao.js';
import type { KommoClient } from '../services/kommo.service.js';
import { PrismaClient } from '@prisma/client';
import { criarContextoAsaas, registrarFerramentasAsaas, type ContaAsaas } from './asaas.js';
import { asaasGet } from '../lib/integracoes/asaas.js';
import { asaasEscrever } from '../lib/integracoes/asaas-escrita.js';
import { finalDaChave, impressaoDaChave } from '../lib/integracoes/cofre.js';
import { criarEscritaAsaas } from './asaas-escrita.js';
import { registrarEscritaAsaasSePermitido } from './asaas-ferramentas.js';
import { registrarLeituraNotasAsaas } from './asaas-notas.js';
import { porteiroPrisma } from './auditoria.js';
import { enviarTelegram } from '../lib/telegram.js';
import { criarContextoConvenia, registrarFerramentasConvenia, type ContaConvenia } from './convenia.js';
import { conveniaGet } from '../lib/integracoes/convenia.js';
import { criarContextoTiquetaque, registrarFerramentasTiquetaque, type ContaTiquetaque } from './tiquetaque.js';
import { tiquetaqueGet } from '../lib/integracoes/tiquetaque.js';
import { criarContextoZenfisio, registrarFerramentasZenfisio, type ContaZenfisio } from './zenfisio.js';
import { entityIdDaConta, lerConfigZenfisio, zenfisioGet } from '../lib/integracoes/zenfisio.js';
import { lerContasDoAmbiente as lerContasInfinitepay } from '../lib/integracoes/infinitepay.js';
import { contaInfinitepayDaConfig, criarContextoInfinitepay, registrarFerramentasInfinitepay, type ContaInfinitepay } from './infinitepay.js';
import { armazemDeEscritaPrisma } from './infinitepay-armazem.js';
import { aoLinkPago, emitirLinkPago } from '../lib/link-pago.js';
import { configAvisoRhDoAmbiente, ouvinteDoCaixa } from '../lib/caixa-aviso-rh.js';
import { montarRotasDoCaixa, tokenDoServicoDoAmbiente } from './caixa-interno.js';
import { JanelaDeContagem } from './limites.js';
import { registrarInfinitepayDoServidor } from '../lib/infinitepay-servidor.js';
import { criarEscritaInfinitepay, registrarEscritaInfinitepaySePermitido } from './infinitepay-escrita.js';
import { montarRotaDoWebhookInfinitepay, segredoDoAvisoDoAmbiente, urlDoAviso } from './infinitepay-webhook.js';
import { ligarFocus } from './focus-nfe-ligacao.js';
import { clienteCompartilhado, lerItensDoAmbiente, resolverEmpresas, type ItemConfigurado } from '../lib/integracoes/pluggy.js';
import { criarContextoPluggy, empresasDoPluggy, registrarPluggySePermitido } from './pluggy.js';
import { registrarRendimentoSePermitido } from './pluggy-rendimento.js';
import { fontesDoRendimentoReais } from '../lib/rendimento-sofia-fontes.js';
import { armazemDeRelatoriosPrisma } from './infinitepay-relatorio-armazem.js';
import { segredoDaContaDoAmbiente } from './infinitepay-relatorio.js';
import { registrarImportacaoRelatoriosSePermitido, registrarLeituraRelatorios } from './infinitepay-relatorio-ferramentas.js';
import { contaTramitacaoDaChave, criarContextoTramitacao, registrarFerramentasTramitacao, type ContaTramitacao } from './tramitacao.js';
import { contasComChave } from '../lib/integracoes/chaves.js';
import { registrarAdminSistemas } from './sistemas-admin.js';
import { registrarEstruturaSistemas } from './sistemas-estrutura.js';
import { criarContextoSistemas, PendentesSistemas, registrarEscritaSistemas, registrarLeituraSistemas, type ContaSistemas } from './sistemas.js';
import { contasDoRh, montarContasSistemas } from './sistemas-contas.js';
import { contaEvolutionDoAmbiente, criarContextoEvolution, EVENTO_DE_ENVIO, registrarFerramentasEvolution } from './evolution.js';
import { contaChatwootDoAmbiente, criarContextoChatwoot, registrarFerramentasChatwoot } from './chatwoot.js';
import { blingGet } from '../lib/bling/cliente.js';
import type { Usuario } from './provedor.js';
import { registrarRelatorio, type DepsRelatorio } from './relatorio.js';
import { guardarDepsDoRelatorio } from './relatorio-ativo.js';
import { contextoVideoDoAmbiente, montarRotaDoClipe, registrarVideoSePermitido, type AcessoAoClipe } from './video.js';
import { criarTranscritor, limparTemporarios, registrarTranscricaoSePermitido } from './transcricao-audio.js';
import { transcreverComSegmentos } from '../services/transcription.service.js';
import { montarConectorRemoto } from './servidor.js';
import { acharSlug, umaPorChave, umaPorToken } from './unidades.js';

const BASE_URL_FRANQUIA = 'https://app-api-prod.doutorhernia.com.br';
const FUSO = 'America/Sao_Paulo';

function comoUsuario(u: User): Usuario {
  return { id: u.id, email: u.email, nome: u.name, papel: u.role, ativo: u.isActive };
}

/**
 * Unidades ativas com token da franquia, UMA por franquia (ver `umaPorToken`). O token fica neste
 * processo: nunca sai em resposta.
 */
async function unidadesDoBanco(): Promise<Map<string, Unidade>> {
  const linhas = await prisma.unit.findMany({
    where: { isActive: true, spineToken: { not: null } },
    select: { slug: true, name: true, spineToken: true, spineBaseUrl: true, spineTimezone: true },
    orderBy: { slug: 'asc' },
  });
  const todas: Unidade[] = [];
  for (const u of linhas) {
    const token = u.spineToken?.trim();
    if (!token) continue;
    todas.push({ slug: u.slug, nome: u.name, token, fuso: u.spineTimezone || FUSO, baseUrl: (u.spineBaseUrl || BASE_URL_FRANQUIA).replace(/\/+$/, '') });
  }
  const { ficam, descartadas } = umaPorToken(todas);
  logger.info({ franquias: ficam.size, mesmaFranquia: descartadas }, 'mcp-remoto: unidades carregadas (uma por token)');
  return ficam;
}

/** O cliente do Kommo de cada conta, para a escrita (a leitura usa a `fonte` da UnidadeKommo). */
const clientesKommo = new Map<string, KommoClient>();

/** Contas do Kommo, UMA por conta (subdomínio): resgate, financeiro e tratamento são funis da mesma conta. */
async function contasKommoDoBanco(): Promise<Map<string, UnidadeKommo>> {
  const linhas = await prisma.unit.findMany({
    where: { isActive: true, kommoSubdomain: { not: null }, kommoAccessToken: { not: null } },
    orderBy: { slug: 'asc' },
  });
  const comConta = linhas.filter((u) => u.kommoSubdomain?.trim() && u.kommoAccessToken?.trim());
  const { ficam, descartadas } = umaPorChave(comConta, (u) => String(u.kommoSubdomain).trim().toLowerCase());
  const contas = new Map<string, UnidadeKommo>();
  for (const [slug, u] of ficam) {
    const cliente = createKommoClient(u);
    // a caixa de entrada pede token de administrador: um 403 dela é leitura acessória e não pode congelar o Kommo da Sofia (freio global).
    // Custo aceito: um 429 desta leitura também não aciona o freio (são no máximo 4 páginas por consulta, em cache, pela mesma fila de 180 ms)
    const clienteDaEntrada = createKommoClientSemFreio(u);
    clientesKommo.set(slug, cliente);
    contas.set(slug, {
      slug,
      nome: u.name,
      fuso: u.spineTimezone || FUSO,
      slugsDaFranquia: u.slugsDaFranquia,
      fonte: {
        leadsNaJanela: (campo, de, ate, maxPaginas) => cliente.listLeadsNaJanela(campo, de, ate, maxPaginas, true),
        telefonesDosContatos: (ids) => cliente.telefonesDosContatos(ids),
        funis: () => cliente.listPipelines(),
        lead: (id) => cliente.getLead(id),
        leadsPorTelefone: (tel) => cliente.listLeadsPorTelefone(tel, 50),
        usuarios: () => cliente.listUsers(),
        conversa: (leadId, limite, periodo) => historicoOficial(cliente, leadId, limite, periodo),
        notas: (leadId, limite, periodo) => cliente.listarNotasDoLead(leadId, limite, periodo),
        entrada: (de, ate, maxPaginas) => clienteDaEntrada.lerEntrada(de, ate, maxPaginas),
        subdominio: cliente.subdomain,
      },
    });
  }
  await dividirContas(contas);
  logger.info({ contas: contas.size, mesmaConta: descartadas }, 'mcp-remoto: contas do Kommo carregadas (uma por conta)');
  return contas;
}

/**
 * Um Kommo para duas unidades (Petrópolis e Caxias, `unit_crm_compartilhado`): cada membro vira uma unidade do
 * conector com a divisão — vê e altera só os cartões com o seu «⌂ Unidade de atendimento». A irmã não tem
 * credencial de Kommo: usa o cliente da conta. Nenhuma entrada SEM divisão sobra para a conta (nem se alguém copiar
 * as credenciais para a irmã e o `umaPorChave` guardar a conta com o slug dela). Se a tabela não responder, a carga
 * falha inteira e a anterior fica (melhor que voltar a misturar as duas).
 * Mesma regra dos robôs (`lib/crm-compartilhado`): vale a linha `ativo`; unidade desligada continua dona dos seus
 * cartões (a outra não os vê), só não ganha entrada no conector; a dona sem rótulo próprio não vê cartão nenhum.
 */
async function dividirContas(contas: Map<string, UnidadeKommo>): Promise<void> {
  const linhas = await prisma.unitCrmCompartilhado.findMany({
    where: { ativo: true },
    select: { rotulo: true, unit: { select: { slug: true, name: true, spineTimezone: true, isActive: true } }, conta: { select: { slug: true } } },
    orderBy: { rotulo: 'asc' },
  });
  const porConta = new Map<string, typeof linhas>();
  for (const l of linhas) porConta.set(l.conta.slug, [...(porConta.get(l.conta.slug) ?? []), l]);
  for (const [contaSlug, grupo] of porConta) {
    const slugsDoGrupo = new Set([contaSlug, ...grupo.map((g) => g.unit.slug)]);
    // a entrada que ficou com a conta: pela dona ou por qualquer membro que caiu no mesmo subdomínio
    const base = [...contas.values()].find((u) => u.slugsDaFranquia.some((s) => slugsDoGrupo.has(s)));
    const cliente = base && clientesKommo.get(base.slug);
    if (!base || !cliente) {
      logger.warn({ conta: contaSlug }, 'mcp-remoto: conta dividida sem Kommo carregado — as unidades dela ficam sem Kommo');
      continue;
    }
    contas.delete(base.slug);
    const membros = grupo.map((g) => ({ slug: g.unit.slug, rotulo: g.rotulo }));
    if (!membros.some((m) => m.slug === contaSlug)) {
      logger.warn({ conta: contaSlug }, 'mcp-remoto: a dona da conta dividida não tem rótulo — fica sem Kommo no conector');
    }
    for (const g of grupo) {
      if (!g.unit.isActive) continue;
      clientesKommo.set(g.unit.slug, cliente);
      contas.set(g.unit.slug, {
        slug: g.unit.slug,
        nome: g.unit.name,
        fuso: g.unit.spineTimezone || base.fuso,
        // a dona leva os outros slugs da conta (resgate…); a irmã só o dela
        slugsDaFranquia: g.unit.slug === contaSlug ? [contaSlug, ...base.slugsDaFranquia.filter((s) => !slugsDoGrupo.has(s))] : [g.unit.slug],
        fonte: base.fonte,
        conta: contaSlug,
        divisao: { rotulo: g.rotulo, membros },
      });
    }
  }
}

/** Empresas com o Bling autorizado (refresh token salvo). A fila de 3 req/s e a renovação do token são do `blingGet`. */
async function contasBlingDoBanco(): Promise<Map<string, ContaBling>> {
  const linhas = await prisma.blingConexao.findMany({
    where: { refreshToken: { not: null } },
    include: { unit: { select: { slug: true, name: true, isActive: true } } },
  });
  const contas = new Map<string, ContaBling>();
  for (const l of linhas) {
    if (!l.unit.isActive) continue;
    contas.set(l.unit.slug, { slug: l.unit.slug, nome: l.unit.name, fonte: { get: (caminho, query) => blingGet(l.unitId, caminho, query ?? {}) } });
  }
  logger.info({ contas: contas.size }, 'mcp-remoto: contas do Bling carregadas');
  return contas;
}

/** Clínicas com a chave do Asaas no painel de integrações. A chave fica só em memória, decifrada aqui. */
async function contasAsaasDoBanco(): Promise<Map<string, ContaAsaas>> {
  const contas = new Map<string, ContaAsaas>();
  for (const c of await contasComChave('asaas')) {
    contas.set(c.slug, {
      slug: c.slug,
      nome: c.nome,
      fuso: c.fuso ?? undefined,
      fonte: { get: (caminho, query) => asaasGet(c.unitId, c.chave, caminho, query ?? {}) },
      // a porta de escrita só é usada por quem está em MCP_ESCRITA_EMAILS, nas contas de ASAAS_ESCRITA_UNIDADES; as rotas são uma lista fechada
      escrita: { enviar: (metodo, caminho, corpo) => asaasEscrever(c.unitId, c.chave, metodo, caminho, corpo), chaveFinal: finalDaChave(c.chave), chaveGrupo: impressaoDaChave(c.chave).slice(0, 16), contaSalva: c.conta },
    });
  }
  logger.info({ contas: contas.size }, 'mcp-remoto: contas do Asaas carregadas');
  return contas;
}

/** Empresas com o token do Convênia (RH) no painel de integrações. O token fica só em memória, decifrado aqui. */
async function contasConveniaDoBanco(): Promise<Map<string, ContaConvenia>> {
  const contas = new Map<string, ContaConvenia>();
  for (const c of await contasComChave('convenia')) {
    contas.set(c.slug, { slug: c.slug, nome: c.nome, fonte: { get: (caminho, query) => conveniaGet(c.unitId, c.chave, caminho, query ?? {}) } });
  }
  logger.info({ contas: contas.size }, 'mcp-remoto: contas do Convênia carregadas');
  return contas;
}

/**
 * Contas com a chave do ZenFisio (clínica de fisioterapia) no painel de integrações. A chave é um JSON (clientId, clientSecret, e-mail,
 * senha, entityId); fica só em memória, decifrada aqui. Chave que não lê como JSON válido é pulada com aviso no log, sem derrubar as outras.
 */
async function contasZenfisioDoBanco(): Promise<Map<string, ContaZenfisio>> {
  const contas = new Map<string, ContaZenfisio>();
  for (const c of await contasComChave('zenfisio')) {
    let cfg;
    try {
      cfg = lerConfigZenfisio(c.chave);
    } catch (e) {
      logger.warn({ slug: c.slug, erro: e instanceof Error ? e.message : String(e) }, 'mcp-remoto: chave do ZenFisio inválida, conta pulada');
      continue;
    }
    let entity: Promise<number> | undefined;
    contas.set(c.slug, {
      slug: c.slug,
      nome: c.nome,
      fonte: {
        get: (caminho, query) => zenfisioGet(c.unitId, cfg, caminho, query ?? {}),
        entityId: () => (entity ??= entityIdDaConta(c.unitId, cfg).catch((e) => { entity = undefined; throw e; })),
      },
    });
  }
  logger.info({ contas: contas.size }, 'mcp-remoto: contas do ZenFisio carregadas');
  return contas;
}

/**
 * Unidades com a chave da InfinitePay no AMBIENTE do servidor (INFINITEPAY_CHAVE_<UNIDADE>). A chave fica só em memória; variável que não acha unidade
 * (ou acha mais de uma) é pulada com aviso no log, sem o valor.
 */
const infinitepayAvisadas = new Set<string>();
async function contasInfinitepayDoAmbiente(): Promise<Map<string, ContaInfinitepay>> {
  // TODAS as unidades, ativas e inativas: a chave de uma unidade desativada não pode cair em outra que termine com o mesmo nome (ver lerContasDoAmbiente)
  const unidades = await prisma.unit.findMany({ select: { slug: true, name: true, isActive: true } });
  const lido = lerContasInfinitepay(unidades.map((u) => ({ slug: u.slug, nome: u.name, ativa: u.isActive })));
  // o ambiente não muda com o processo no ar: cada variável ignorada é avisada UMA vez, não a cada renovação da lista
  for (const i of lido.ignoradas) {
    if (infinitepayAvisadas.has(i.variavel)) continue;
    infinitepayAvisadas.add(i.variavel);
    logger.warn({ variavel: i.variavel, motivo: i.motivo }, 'mcp-remoto: variável da InfinitePay ignorada');
  }
  const contas = new Map<string, ContaInfinitepay>();
  for (const c of lido.contas.values()) contas.set(c.slug, contaInfinitepayDaConfig(c));
  logger.debug({ contas: contas.size }, 'mcp-remoto: contas da InfinitePay carregadas');
  return contas;
}

/**
 * Itens da Pluggy (leitura bancária) no AMBIENTE do servidor: PLUGGY_ITENS="<empresa>:<itemId>[:<apelido>],...". A empresa tem de ser o slug EXATO de uma
 * unidade ativa; entrada malformada, empresa desconhecida e item repetido são puladas com aviso no log (só o final do id), nunca adivinhadas.
 * Sem a variável não consulta o banco nem registra nada.
 */
const pluggyAvisadas = new Set<string>();
async function itensPluggyDoAmbiente(): Promise<ItemConfigurado[]> {
  const lido = lerItensDoAmbiente(process.env.PLUGGY_ITENS);
  const avisar = (chave: string, o: object) => {
    if (pluggyAvisadas.has(chave)) return;
    pluggyAvisadas.add(chave);
    logger.warn(o, 'mcp-remoto: entrada da Pluggy ignorada');
  };
  for (const i of lido.ignoradas) avisar(`${i.posicao}:${i.motivo}`, i);
  if (!lido.entradas.length) return [];
  if (!clienteCompartilhado()) {
    avisar('sem-credenciais', { motivo: 'PLUGGY_ITENS está preenchida mas faltam PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET: a leitura bancária fica desligada' });
    return [];
  }
  const unidades = await prisma.unit.findMany({ select: { slug: true, name: true, isActive: true } });
  const r = resolverEmpresas(lido.entradas, unidades.map((u) => ({ slug: u.slug, nome: u.name, ativa: u.isActive })));
  for (const i of r.ignoradas) avisar(`${i.item}:${i.motivo}`, i);
  logger.debug({ itens: r.itens.length }, 'mcp-remoto: itens da Pluggy carregados');
  return r.itens;
}

/** Contas com o token do Tiquetaque (ponto) no painel de integrações. O token fica só em memória, decifrado aqui. */
async function contasTiquetaqueDoBanco(): Promise<Map<string, ContaTiquetaque>> {
  const contas = new Map<string, ContaTiquetaque>();
  for (const c of await contasComChave('tiquetaque')) {
    contas.set(c.slug, { slug: c.slug, nome: c.nome, fonte: { get: (caminho, query) => tiquetaqueGet(c.unitId, c.chave, caminho, query ?? {}) } });
  }
  logger.info({ contas: contas.size }, 'mcp-remoto: contas do Tiquetaque carregadas');
  return contas;
}

/** Contas com a chave da Tramitação Inteligente (advocacia) no painel de integrações. A chave fica só em memória. */
async function contasTramitacaoDoBanco(): Promise<Map<string, ContaTramitacao>> {
  const contas = new Map<string, ContaTramitacao>();
  for (const c of await contasComChave('tramitacao')) contas.set(c.slug, contaTramitacaoDaChave(c));
  logger.info({ contas: contas.size }, 'mcp-remoto: contas da Tramitação carregadas');
  return contas;
}

/**
 * Sistema novo de RH/Caixa/Financeiro (servidor próprio) com a URL e a chave de administração no painel de integrações. A chave
 * fica só em memória, decifrada aqui; configuração ilegível vira aviso no log (sem o conteúdo) e a conta fica de fora.
 */
async function contasSistemasDoBanco(): Promise<Map<string, ContaSistemas>> {
  const contas = montarContasSistemas(
    await contasComChave('sistemas'),
    await contasComChave('descontratos'),
    ({ motivo, ...onde }) => logger.warn({ ...onde, motivo }, 'mcp-remoto: configuração do sistema novo ilegível ou repetida; cadastre de novo no painel'),
  );
  logger.info({ contas: contas.size }, 'mcp-remoto: contas do sistema novo (RH/Caixa e Descontratos) carregadas');
  return contas;
}

/**
 * Banco de rastreio do n8n (eventos para a Meta, cliques em anúncio). Usuário só com SELECT nas tabelas de
 * rastreio; sem a variável, as ferramentas meta_* respondem que a leitura não está ligada.
 */
function fonteDoRastreio(): FonteRastreio | null {
  const url = process.env.RASTREIO_DATABASE_URL;
  if (!url) return null;
  const cliente = new PrismaClient({ datasourceUrl: url });
  return { consultar: (sql, ...params) => cliente.$queryRawUnsafe(sql, ...params) };
}

/**
 * Quem pode ALTERAR cartões pelo conector: os e-mails de MCP_ESCRITA_EMAILS (separados por vírgula) que existem
 * como usuário ativo do console. Sem a variável, ninguém altera — o conector segue só leitura.
 */
async function escritoresDoBanco(): Promise<Set<string>> {
  return idsDeUsuariosAtivos('MCP_ESCRITA_EMAILS');
}

/** Os ids dos usuários ATIVOS do console cujos e-mails estão nas variáveis (csv). Variável vazia/ausente = ninguém. */
async function idsDeUsuariosAtivos(...variaveis: string[]): Promise<Set<string>> {
  const emails = variaveis
    .flatMap((v) => (process.env[v] ?? '').split(','))
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (!emails.length) return new Set();
  const us = await prisma.user.findMany({ where: { email: { in: emails }, isActive: true }, select: { id: true } });
  return new Set(us.map((u) => u.id));
}

/**
 * Quem vê o WhatsApp da Suzanne (evo_*): os e-mails de MCP_EVOLUTION_EMAILS que existem como usuário ativo do console.
 * É o WhatsApp pessoal dela, então a lista é à parte da de quem altera cartões. Sem a variável, ninguém vê.
 */
async function leitoresDoWhatsapp(): Promise<Set<string>> {
  return idsDeUsuariosAtivos('MCP_EVOLUTION_EMAILS');
}

/**
 * Quem mexe no Chatwoot (chatwoot_*): quem já altera cartões (MCP_ESCRITA_EMAILS) mais os e-mails de MCP_CHATWOOT_EMAILS
 * (11/11/2026: a Suzanne monta o atendimento novo no Chatwoot). Usuário ativo do console. Sem nenhuma das duas, ninguém.
 */
async function operadoresDoChatwoot(): Promise<Set<string>> {
  return idsDeUsuariosAtivos('MCP_ESCRITA_EMAILS', 'MCP_CHATWOOT_EMAILS');
}

/**
 * Quem pode ESCOLHER a conta do Chatwoot (parâmetro `conta` das chatwoot_*): SÓ os e-mails de MCP_CHATWOOT_CONTAS_EMAILS (usuário ativo do console).
 * É à parte da lista de quem opera o Chatwoot (que inclui toda a escrita do Kommo): quem não está aqui fica na conta padrão (Parauapebas).
 * Sem a variável, ninguém escolhe — o conector se comporta como sempre.
 */
async function escolhedoresDeContaDoChatwoot(): Promise<Set<string>> {
  return idsDeUsuariosAtivos('MCP_CHATWOOT_CONTAS_EMAILS');
}

/**
 * Quem pode pedir envio de arquivo pelo conector (cofre de envio, `arquivos.ts`): quem já escreve (MCP_ESCRITA_EMAILS) mais os
 * e-mails de MCP_ARQUIVOS_EMAILS, para dar o cofre a quem só precisa dele sem dar também a escrita no Kommo/Asaas/banco.
 * Usuário ativo do console. Sem nenhuma das duas variáveis, ninguém usa.
 */
async function arquivistasDoBanco(): Promise<Set<string>> {
  return idsDeUsuariosAtivos('MCP_ESCRITA_EMAILS', 'MCP_ARQUIVOS_EMAILS');
}

/** Auditoria do cofre (eventos das rotas públicas): sem conteúdo e sem nome de arquivo. Vai para o log e para `mcp_auditoria`. */
function auditarCofre(e: EventoDoCofre): void {
  logger.info({ envio: e.envio, evento: e.evento, ...e.detalhe }, 'mcp-remoto: cofre de arquivos');
  armazemPrisma
    .auditar({
      userId: e.userId,
      clientId: 'cofre-de-arquivos',
      ferramenta: `arquivo_cofre_${e.evento}`,
      argumentos: { envio: e.envio, ...e.detalhe, ...(e.ip ? { ip: e.ip } : {}), ...(e.agente ? { agente: e.agente } : {}) },
      ok: e.evento !== 'download_negado' && e.evento !== 'upload_recusado',
      duracaoMs: 0,
    })
    .catch((err) => logger.warn({ err }, 'mcp-remoto: auditoria do cofre não gravou'));
}

const normEtiqueta = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

function fonteDeEscrita(slug: string): FonteEscrita {
  const c = clientesKommo.get(slug);
  if (!c) throw new ErroDeEntrada(`conta do Kommo de ${slug} ainda não carregou; tente em instantes`);
  return {
    leads: (ids) => c.listLeadsPorIds(ids),
    funis: () => c.listPipelines(),
    campos: () => c.listarCamposDoCartao(),
    usuarios: () => c.listUsers(),
    etiquetaExiste: async (nome) => (await c.buscarEtiquetas(nome, 1)).some((t) => normEtiqueta(t.name) === normEtiqueta(nome)),
    atualizar: (lote) => c.atualizarLeadsEmLote(lote),
    nota: (id, texto) => c.addLeadNote(id, texto),
    tarefa: (t) => c.createTask(t),
  };
}

async function idsDasUnidades(slugs: string[]): Promise<string[]> {
  return (await prisma.unit.findMany({ where: { slug: { in: slugs } }, select: { id: true } })).map((u) => u.id);
}

function emLotes<T>(xs: T[], n: number): T[][] {
  const lotes: T[][] = [];
  for (let i = 0; i < xs.length; i += n) lotes.push(xs.slice(i, i + n));
  return lotes;
}

/** Telefone de cada lead, pelas conversas com a IA (a conversa guarda o número do WhatsApp). */
async function telefonesDosLeads(slugs: string[], leadIds: number[]): Promise<Map<number, string>> {
  const unitIds = await idsDasUnidades(slugs);
  const m = new Map<number, string>();
  for (const lote of emLotes(leadIds, 1000)) {
    const conversas = await prisma.conversation.findMany({
      where: { unitId: { in: unitIds }, leadId: { in: lote.map(String) }, phone: { not: null } },
      select: { leadId: true, phone: true },
    });
    for (const c of conversas) if (c.phone) m.set(Number(c.leadId), c.phone);
  }
  return m;
}

/** Paciente da franquia ligado a cada lead pelo sincronizador. */
async function vinculosDosLeads(slugs: string[], leadIds: number[]): Promise<Map<number, number>> {
  const unitIds = await idsDasUnidades(slugs);
  const m = new Map<number, number>();
  for (const lote of emLotes(leadIds, 1000)) {
    const vs = await prisma.spineLeadLink.findMany({
      where: { unitId: { in: unitIds }, kommoLeadId: { in: lote }, spineIdClient: { not: null } },
      select: { kommoLeadId: true, spineIdClient: true },
    });
    for (const v of vs) if (v.spineIdClient) m.set(v.kommoLeadId, v.spineIdClient);
  }
  return m;
}

/**
 * Quem vê o vigia de vídeo (video_*): os e-mails de MCP_VIDEO_EMAILS que existem como usuário ativo do console. É imagem de câmera
 * de funcionário, então a lista é só da gerente e do João e é à parte das outras. Sem a variável, ninguém vê.
 */
async function leitoresDoVideo(): Promise<Set<string>> {
  const emails = (process.env.MCP_VIDEO_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (!emails.length) return new Set();
  const us = await prisma.user.findMany({ where: { email: { in: emails }, isActive: true }, select: { id: true } });
  return new Set(us.map((u) => u.id));
}

/** Cada abertura de clipe (link do video_clipe) fica no log e na auditoria do conector: quem pediu, qual clipe, de onde abriu. */
function auditarClipe(a: AcessoAoClipe): void {
  logger.info({ gravacao: a.gravacao, evento: a.evento, ip: a.ip }, 'mcp-remoto: clipe do vigia aberto');
  armazemPrisma
    .auditar({
      userId: a.quem,
      clientId: 'vigia-clipe',
      ferramenta: 'video_clipe_aberto',
      argumentos: { gravacao: a.gravacao, evento: a.evento, ip: a.ip, ...(a.agente ? { agente: a.agente } : {}) },
      ok: true,
      duracaoMs: 0,
    })
    .catch((err) => logger.warn({ err }, 'mcp-remoto: auditoria do clipe não gravou'));
}

/** Recarrega em segundo plano: na subida e a cada 10 min; se falhar (ou passar de 20 s), tenta de novo em 30 s. Devolve a promessa da 1ª carga. */
const manterAtualizado = <T>(carregar: () => Promise<T>, aplicar: (v: T) => void, nome: string): Promise<void> => manterAtualizadoBase(carregar, aplicar, nome, { log: logger });

/**
 * O cérebro: franquia × Kommo conferidos por unidade (quem está sem cartão, ambíguo, sumindo).
 * É pesado na franquia (agenda de 60 dias + tratamentos + cadastro de quem sobrou): cache de 1 h.
 */
function registrarCerebro(server: McpServer, slugs: () => string[], cache: Cache, auditar: Auditar): void {
  const unidadeDoBanco = async (pedido: string) => {
    const slug = acharSlug(slugs(), pedido);
    if (!slug || pedido.trim().toLowerCase() === 'todas') throw new ErroDeEntrada(`informe UMA unidade. Válidas: ${slugs().join(', ')}`);
    const u = await prisma.unit.findUnique({ where: { slug } });
    if (!u) throw new ErroDeEntrada(`unidade ${slug} não encontrada`);
    return u;
  };
  // a mesma leitura serve o panorama e as fichas: abrir 10 fichas não pode virar 10 panoramas na franquia
  const panorama = async (u: Awaited<ReturnType<typeof unidadeDoBanco>>, dias = 60, meses = 6): Promise<{ pano: Panorama; doCache: boolean }> => {
    const chave = `panorama|${u.slug}|${dias}|${meses}`;
    const guardado = cache.pegar<Panorama>(chave);
    if (guardado) return { pano: guardado, doCache: true };
    const pano = await panoramaDaUnidade(u, { dias, meses });
    cache.guardar(chave, pano, 3_600_000);
    return { pano, doCache: false };
  };
  const ro = { readOnlyHint: true, openWorldHint: true };
  server.registerTool(
    'cerebro_panorama',
    {
      title: 'Cérebro: franquia × Kommo de uma unidade',
      description:
        'O retrato de UMA unidade: agenda e tratamentos da franquia conferidos contra os cartões do Kommo. Devolve as contagens ' +
        '(casados por vínculo, por telefone, sem cartão, ambíguos) e a lista "paraOlhar": quem está sem cartão, quem ficou ambíguo ' +
        '(com candidatos e parecença de nome) e quem está sumindo do tratamento (2+ faltas seguidas). Cache de 1 h.',
      inputSchema: {
        unidade: z.string().min(1).describe('slug ou nome curto ("serra")'),
        dias: z.number().int().min(1).max(180).optional().describe('janela da agenda em dias (padrão 60)'),
        meses: z.number().int().min(1).max(12).optional().describe('janela dos tratamentos em meses (padrão 6)'),
      },
      annotations: ro,
    },
    (args) =>
      executar('cerebro_panorama', args, auditar, async () => {
        const { pano, doCache } = await panorama(await unidadeDoBanco(args.unidade), args.dias, args.meses);
        return doCache ? { ...pano, doCache } : pano;
      }),
  );
  server.registerTool(
    'cerebro_paciente',
    {
      title: 'Cérebro: ficha de um paciente marcado',
      description:
        'A ficha de um paciente que o cerebro_panorama marcou (sem cartão, ambíguo ou sumindo): sessões, tratamentos, cartão no Kommo ' +
        'e como foi casado. Aceita o nome COMPLETO ou o telefone; nome parecido devolve só os nomes candidatos, nunca a ficha de outra ' +
        'pessoa. Quem NÃO está na lista do panorama não aparece aqui — use buscar_pacientes e kommo_buscar_telefone pra esses.',
      inputSchema: { unidade: z.string().min(1), busca: z.string().min(2).describe('nome do paciente ou telefone') },
      annotations: ro,
    },
    (args) =>
      executar('cerebro_paciente', args, auditar, async () => {
        const u = await unidadeDoBanco(args.unidade);
        const { pano } = await panorama(u);
        const alvo = normalizarNome(args.busca);
        const tel = chaveTelefone(args.busca);
        const achado =
          pano.paraOlhar.find((p) => normalizarNome(p.nome) === alvo) ?? (tel ? pano.paraOlhar.find((p) => chaveTelefone(p.telefone) === tel) : undefined);
        if (achado) return achado;
        const parecidos = pano.paraOlhar
          .map((p) => ({ nome: p.nome, parecenca: parecencaDeNome(p.nome, args.busca) }))
          .filter((p) => p.parecenca >= 0.6)
          .sort((a, b) => b.parecenca - a.parecenca)
          .slice(0, 5);
        if (parecidos.length) return { naoAchado: args.busca, talvezSeja: parecidos, comoUsar: 'chame de novo com o nome completo de um destes' };
        throw new ErroDeEntrada(`"${args.busca}" não está entre os pacientes que o panorama de ${u.slug} marcou`);
      }),
  );
}

/** O cofre de arquivos em uso, para o desligamento do servidor apagar tudo antes de sair. */
let cofreAtivo: CofreDeArquivos | undefined;

/** Desligamento (SIGTERM): apaga os arquivos do cofre do disco e espera terminar. Sem cofre ligado, não faz nada. Nunca lança. */
export async function apagarCofreDeArquivos(): Promise<number> {
  try {
    return (await cofreAtivo?.apagarTudo()) ?? 0;
  } catch (err) {
    logger.warn({ err }, 'mcp-remoto: não consegui apagar o cofre de arquivos no desligamento');
    return 0;
  }
}

/** Falha ao subir o conector vira log, nunca derruba o agente: a Sofia atendendo vale mais que o conector. */
export async function ligarConectorRemoto(app: Express): Promise<void> {
  if (!env.MCP_URL_PUBLICA) return;
  try {
    await montar(app, env.MCP_URL_PUBLICA);
  } catch (err) {
    logger.error({ err }, 'mcp-remoto: conector NÃO subiu (o resto do agente segue normal)');
  }
}

async function montar(app: Express, urlPublica: string): Promise<void> {
  const kommo = criarContextoKommo(new Map());
  manterAtualizado(contasKommoDoBanco, (contas) => (kommo.unidades = contas), 'as contas do Kommo');
  const bling = criarContextoBling(new Map());
  manterAtualizado(contasBlingDoBanco, (contas) => (bling.contas = contas), 'as contas do Bling');
  const asaas = criarContextoAsaas(new Map());
  const rastreio = fonteDoRastreio();
  let escritores = new Set<string>();
  manterAtualizado(escritoresDoBanco, (s) => (escritores = s), 'quem pode alterar cartões');
  const pendentes = new Pendentes();
  // Cofre de envio: o claude.ai não passa arquivo anexado a outro conector (ex.: ClickSign só aceita LINK). Pasta própria
  // (ARQUIVOS_DIR; padrão: temporária do container), arquivos cifrados, apagados em minutos.
  const cofre = new CofreDeArquivos({
    dir: process.env.ARQUIVOS_DIR?.trim() || path.join(tmpdir(), 'dd-arquivos'),
    limites: limitesDoAmbiente(process.env),
    auditar: auditarCofre,
    log: logger,
  });
  cofreAtivo = cofre;
  // a chave de qualquer arquivo que já estivesse na pasta morreu com o processo anterior: é lixo cifrado, sai agora
  const sobras = await cofre.apagarPasta();
  if (sobras) logger.info({ sobras }, 'mcp-remoto: cofre de arquivos — sobras do processo anterior apagadas');
  montarRotasDoCofre(app, cofre);
  setInterval(() => void cofre.varrer().catch((err) => logger.warn({ err }, 'mcp-remoto: varredura do cofre falhou')), 60_000).unref();
  let arquivistas = new Set<string>();
  manterAtualizado(arquivistasDoBanco, (s) => (arquivistas = s), 'quem pode enviar arquivos');
  // os tetos do dia e a duplicata são lidos do banco DENTRO de uma trava por chave do Asaas (valem entre instâncias); o aviso de cada transferência/estorno/cancelamento vai pelo Telegram do João
  const escritaAsaas = criarEscritaAsaas({ porteiro: porteiroPrisma(prisma), alertar: (texto) => enviarTelegram(texto) });
  manterAtualizado(contasAsaasDoBanco, (contas) => (asaas.contas = contas), 'as contas do Asaas');
  const convenia = criarContextoConvenia(new Map());
  manterAtualizado(contasConveniaDoBanco, (contas) => (convenia.contas = contas), 'as contas do Convênia');
  const tiquetaque = criarContextoTiquetaque(new Map());
  manterAtualizado(contasTiquetaqueDoBanco, (contas) => (tiquetaque.contas = contas), 'as contas do Tiquetaque');
  const zenfisio = criarContextoZenfisio(new Map());
  manterAtualizado(contasZenfisioDoBanco, (contas) => (zenfisio.contas = contas), 'as contas do ZenFisio');
  // InfinitePay: criar link DIRETO (portão INFINITEPAY_ESCRITA_UNIDADES, vazio = desligado; tetos e aviso no Telegram) e o webhook que confirma o pagamento.
  // O segredo do endereço do webhook vem SÓ de INFINITEPAY_WEBHOOK_SEGREDO (32+ caracteres), sem derivar do segredo do console: o endereço de cada link vale por até 90 dias e girar
  // SESSION_JWT_SECRET faria os avisos dos links vivos darem 404. Sem o segredo: nenhum link é criado e a rota nem é montada (ver ligar-infinitepay-acailandia.sh, que o gera uma vez).
  const segredoDoAviso = segredoDoAvisoDoAmbiente();
  if (!segredoDoAviso) logger.warn('mcp-remoto: INFINITEPAY_WEBHOOK_SEGREDO ausente ou com menos de 32 caracteres — criar link da InfinitePay fica desligado e o webhook responde 503');
  const escritaInfinitepay = criarEscritaInfinitepay({
    armazem: armazemDeEscritaPrisma(prisma as never),
    alertar: (texto) => enviarTelegram(texto),
    urlDoWebhook: (unidade, orderNsu) => {
      if (!segredoDoAviso) throw new ErroDeEntrada('INFINITEPAY_WEBHOOK_SEGREDO não está configurado (32+ caracteres): sem ele o aviso de pagamento não pode ser assinado e o conector não cria o link. Nada foi criado.');
      return urlDoAviso(new URL(urlPublica).origin, segredoDoAviso, unidade, orderNsu);
    },
  });
  const infinitepay = criarContextoInfinitepay(new Map(), escritaInfinitepay.armazem);
  // a rota é montada SEMPRE: sem o segredo ela responde 503 e avisa o João (um 404 faria a InfinitePay desistir de avisar o pagamento de links vivos)
  montarRotaDoWebhookInfinitepay(app, { ctx: infinitepay, armazem: escritaInfinitepay.armazem, segredo: segredoDoAviso, alertar: (texto) => enviarTelegram(texto), aoPagar: emitirLinkPago, log: logger });
  // a Sofia cobra o sinal por este MESMO contexto e estado (mesma trava por unidade, mesmo armazém), mas com a origem `sofia`: livro, tetos e limite por hora PRÓPRIOS (ver infinitepay-escrita.ts e lib/sinal-infinitepay.ts)
  registrarInfinitepayDoServidor({ ctx: infinitepay, esc: escritaInfinitepay });
  // O Caixa (a função do RH em sistemas-dd) pede link por aqui (a nota fiscal, em outro PR). Tudo desligado por padrão: sem CAIXA_SERVICO_TOKEN as rotas não existem; sem CAIXA_LINK_UNIDADES nenhuma unidade cria link (o status e o aviso de links já enviados seguem valendo); sem CAIXA_RH_WEBHOOK_URL + CAIXA_RH_WEBHOOK_SEGREDO o pagamento não é avisado ao RH (ele puxa o status ao abrir o lançamento). Ver mcp-remoto/caixa-interno.ts.
  // UM contador de erros de assinatura por IP para todas as portas do Caixa (link e, em outro PR, nota)
  const falhasDoCaixa = new JanelaDeContagem(30, 10 * 60_000);
  const rotasDoCaixa = montarRotasDoCaixa(app, { token: tokenDoServicoDoAmbiente(), alertar: (texto) => enviarTelegram(texto), log: logger }, { falhasPorIp: falhasDoCaixa });
  const avisoRh = configAvisoRhDoAmbiente();
  if (rotasDoCaixa && avisoRh) {
    aoLinkPago(ouvinteDoCaixa({ config: avisoRh, armazem: escritaInfinitepay.armazem, alertar: (texto) => enviarTelegram(texto), log: logger }));
  }
  // relatórios exportados do app da InfinitePay (o que a API dela não lê): leitura para todos, pedir e importar só para quem escreve
  const relatoriosInfinitepay = armazemDeRelatoriosPrisma(prisma as never);
  // o hash da conta do extrato é um HMAC com este segredo (INFINITEPAY_CONTA_SEGREDO, 32+ caracteres, SÓ do ambiente: sem ele a importação recusa)
  const segredoDaContaInfinitepay = segredoDaContaDoAmbiente();
  if (!segredoDaContaInfinitepay) logger.warn('mcp-remoto: INFINITEPAY_CONTA_SEGREDO ausente ou com menos de 32 caracteres — a importação de relatórios da InfinitePay fica desligada');
  manterAtualizado(contasInfinitepayDoAmbiente, (contas) => (infinitepay.contas = contas), 'as contas da InfinitePay');
  // Focus NFe (NFS-e Nacional para o que não passa pelo Asaas): nasce DESLIGADA; sem FOCUS_NFE_UNIDADES não há ferramenta, rota, leitura do banco nem aviso (ver focus-nfe-ligacao.ts)
  const focus = ligarFocus({ app, prisma: prisma as never, alertar: (texto) => enviarTelegram(texto), log: logger });
  // Pluggy (leitura bancária): o cliente HTTP é um só no processo (a chave de 2 h e o cache ficam nele; o webhook invalida o mesmo cache). Sem variáveis, nada disto existe.
  const pluggy = criarContextoPluggy([], clienteCompartilhado());
  const tramitacao = criarContextoTramitacao(new Map());
  manterAtualizado(contasTramitacaoDoBanco, (contas) => (tramitacao.contas = contas), 'as contas da Tramitação');
  // o teto anti-ban conta o que saiu nas últimas 24 h, inclusive antes desta subida do servidor (lido no 1º envio)
  const whatsapp = criarContextoEvolution(contaEvolutionDoAmbiente(), {
    historico: () =>
      prisma.mcpAuditoria
        .findMany({ where: { ferramenta: EVENTO_DE_ENVIO, ok: true, createdAt: { gte: new Date(Date.now() - 86_400_000) } }, select: { createdAt: true } })
        .then((rs) => rs.map((r) => r.createdAt.getTime())),
  });
  let leitoresWhatsapp = new Set<string>();
  if (whatsapp.conta) manterAtualizado(leitoresDoWhatsapp, (s) => (leitoresWhatsapp = s), 'quem vê o WhatsApp');
  // Chatwoot (atendimento novo): criar/alterar direto; apagar e mandar mensagem a cliente em dois passos; apagar avisa o João no Telegram
  const chatwoot = criarContextoChatwoot(contaChatwootDoAmbiente(), { avisar: (texto) => enviarTelegram(texto, { canal: 'avisos' }) });
  let operadoresChatwoot = new Set<string>();
  const primeirasCargas: Array<Promise<void>> = [];
  if (chatwoot.conta) primeirasCargas.push(manterAtualizado(operadoresDoChatwoot, (s) => (operadoresChatwoot = s), 'quem mexe no Chatwoot'));
  // a lista de itens da Pluggy entra na 1ª carga: quem conecta logo após um reinício já vê as ferramentas (se tiver permissão)
  primeirasCargas.push(manterAtualizado(itensPluggyDoAmbiente, (itens) => (pluggy.itens = itens), 'os itens da Pluggy'));
  let escolhedoresDeConta = new Set<string>();
  if (chatwoot.conta) primeirasCargas.push(manterAtualizado(escolhedoresDeContaDoChatwoot, (s) => (escolhedoresDeConta = s), 'quem escolhe a conta do Chatwoot'));
  const sistemas = criarContextoSistemas();
  manterAtualizado(contasSistemasDoBanco, (contas) => (sistemas.contas = contas), 'as contas do sistema novo');
  const pendentesSistemas = new PendentesSistemas();
  // Vigia de vídeo: precisa de VIGIA_DIR (pasta dos pacotes, somente leitura) E de MCP_VIDEO_EMAILS; sem as duas, as ferramentas e a rota não existem.
  // A chave do link do clipe é derivada, não a do console: um link vazado não vira sessão.
  const video = contextoVideoDoAmbiente(process.env, {
    urlPublica,
    segredo: createHmac('sha256', env.SESSION_JWT_SECRET).update('mcp-remoto:vigia-clipe').digest('hex'),
    log: logger,
  });
  let leitoresVideo = new Set<string>();
  // a mesma lista (MCP_VIDEO_EMAILS) também libera a transcrição de áudio de câmera, que não depende da pasta VIGIA_DIR: carrega sempre
  manterAtualizado(leitoresDoVideo, (s) => (leitoresVideo = s), 'quem vê o vigia de vídeo');
  // transcrever_audio: ffmpeg (FFMPEG_PATH, padrão `ffmpeg` no PATH) + OpenAI whisper-1. Uma só instância: a trava de "uma transcrição por vez" vale para todas as sessões.
  void limparTemporarios().then((n) => n && logger.info({ n }, 'mcp-remoto: pastas temporárias de transcrição antigas apagadas'));
  const transcritor = criarTranscritor({ cofre, transcrever: (audio, o) => transcreverComSegmentos(audio, o), log: logger });
  if (video) {
    montarRotaDoClipe(app, video, auditarClipe);
    logger.info({ dir: video.dir, retencaoDias: video.retencaoDias }, 'mcp-remoto: vigia de vídeo ligado');
  }
  const cacheCerebro = new Cache();
  // o contexto da franquia nasce dentro de montarConectorRemoto; as ferramentas extras só rodam depois
  let franquia: Contexto | undefined;
  const slugs = () => [...new Set([...(franquia?.unidades.keys() ?? []), ...kommo.unidades.keys()])].sort();

  const r = await montarConectorRemoto(app, {
    urlPublica: new URL(urlPublica),
    armazem: armazemPrisma,
    // derivado, não o mesmo: um vazamento do pedido de login não vira sessão do console
    segredo: createHmac('sha256', env.SESSION_JWT_SECRET).update('mcp-remoto:pedido-de-login').digest('hex'),
    retornosPermitidos: env.MCP_RETORNOS_PERMITIDOS,
    hostsCimd: env.MCP_HOSTS_CIMD,
    autenticar: async (email, senha) => comoUsuario(await login(email, senha)),
    buscarUsuario: async (id) => {
      const u = await prisma.user.findUnique({ where: { id } });
      return u ? comoUsuario(u) : null;
    },
    carregarUnidades: unidadesDoBanco,
    franquia: { cliente: { log: (linha) => logger.info({ franquia: linha }, 'mcp-remoto: franquia') } },
    log: logger,
    // quem conecta logo após um reinício espera (no máximo 3 s) a 1ª carga das listas do Chatwoot: sem isto a sessão sairia sem as ferramentas/o parâmetro `conta`
    aguardar: esperaDaPrimeiraCarga(primeirasCargas, 3000),
    extras: (server, auditar, quem) => {
      registrarFerramentasKommo(server, kommo, auditar);
      registrarFerramentasBling(server, bling, kommo, auditar);
      registrarFerramentasAsaas(server, asaas, auditar);
      // nota fiscal (NFS-e): só a leitura (asaas_notas, asaas_nota, asaas_dados_fiscais); emitir e cancelar, em dois passos, vêm junto da escrita do Asaas, mais abaixo
      registrarLeituraNotasAsaas(server, asaas, auditar);
      registrarFerramentasConvenia(server, convenia, auditar);
      registrarFerramentasTiquetaque(server, tiquetaque, auditar);
      registrarFerramentasZenfisio(server, zenfisio, auditar);
      registrarFerramentasInfinitepay(server, infinitepay, auditar);
      // criar link da InfinitePay: só quem está na lista de escrita E só se alguma unidade está em INFINITEPAY_ESCRITA_UNIDADES (vazio = a ferramenta nem existe)
      registrarEscritaInfinitepaySePermitido(server, infinitepay, escritaInfinitepay, quem.userId, escritores, auditar, { email: quem.email, clientId: quem.clientId });
      // a descrição do lançamento pode ter o nome de quem pagou: só quem escreve no conector a vê (os números saem para todos)
      registrarLeituraRelatorios(server, infinitepay, relatoriosInfinitepay, auditar, { descricoes: escritores.has(quem.userId) });
      registrarImportacaoRelatoriosSePermitido(server, infinitepay, { cofre, baseUrl: () => new URL(urlPublica).origin, armazem: relatoriosInfinitepay, segredoDaConta: segredoDaContaInfinitepay }, quem.userId, escritores, auditar, { email: quem.email });
      // nota fiscal pela Focus NFe: só quem altera cartões e só se a unidade está em FOCUS_NFE_UNIDADES (vazio = as ferramentas nem existem)
      focus?.registrar(server, quem.userId, escritores, auditar, { email: quem.email, clientId: quem.clientId });
      registrarFerramentasTramitacao(server, tramitacao, auditar);
      registrarMetaEventos(server, () => rastreio, auditar);
      // Arquivos: o portão testado confere a lista; cada envio é só de quem o pediu.
      registrarArquivosSePermitido(server, cofre, quem.userId, arquivistas, () => new URL(urlPublica).origin, auditar, leitoresVideo);
      // Asaas: cliente, cobrança (boleto/Pix/cartão/parcelado), editar, cancelar, estornar e transferir, DIRETO, só para quem está na lista de
      // escrita E só nas unidades de ASAAS_ESCRITA_UNIDADES, com tetos, lista de destinos e aviso no Telegram. O portão fica numa função testada.
      registrarEscritaAsaasSePermitido(server, asaas, escritaAsaas, quem.userId, escritores, auditar, { email: quem.email, clientId: quem.clientId });
      // Pluggy (leitura bancária, SENSÍVEL): só para quem está na lista de quem altera cartões e só com a Pluggy ligada; leitor comum nem vê as ferramentas
      registrarPluggySePermitido(server, pluggy, quem.userId, escritores, auditar);
      // ... e «quanto a Sofia rendeu» (Pix do banco × pacientes da agenda): a mesma lista, a mesma trava; sem a Pluggy ligada não existe
      registrarRendimentoSePermitido(server, pluggy, fontesDoRendimentoReais(), quem.userId, escritores, auditar);
      const quemSistemas = { usuario: quem.userId, nome: quem.email || `usuario:${quem.userId}` };
      registrarLeituraSistemas(server, sistemas, quemSistemas, auditar);
      if (escritores.has(quem.userId)) {
        registrarEscritaKommo(server, kommo, fonteDeEscrita, pendentes, quem.userId, auditar);
        // Disparo de campanha: preparar e mostrar. Aprovar e retomar NÃO existem aqui (são do João, no painel do console).
        registrarDisparo(server, fonteDeDisparo, `conector:${quem.userId}`, auditar);
        // Retorno da lista de recuperação de avaliações (quantos voltaram a marcar e a comparecer): só leitura, só para quem escreve. Só contagem.
        registrarRecuperacaoAgenda(server, undefined, auditar);
        // Sistema novo (RH/Caixa): alterar dados em dois passos, mudar usuário, criar convite — a mesma lista de quem altera cartões.
        registrarEscritaSistemas(server, sistemas, pendentesSistemas, quemSistemas, auditar);
        // ... e criar/alterar ESTRUTURA do banco (tabela, coluna, índice, view, política), também em dois passos. DROP não existe.
        registrarEstruturaSistemas(server, sistemas, pendentesSistemas, quemSistemas, auditar);
        // ... e conceder ADMIN (promover usuário ou convite de admin), também em dois passos; sistemas_usuario/convite recusam admin.
        registrarAdminSistemas(server, sistemas, pendentesSistemas, quemSistemas, auditar);
        // ... e ANEXAR comprovante/nota/recibo a um lançamento do Caixa ou do Financeiro: link de envio (cofre, 10 min, uso único) ou o servidor baixa de
        // um domínio da lista branca (ANEXO_URL_DOMINIOS acrescenta; o padrão é InfinitePay e Asaas). O arquivo vai para o armazenamento do Caixa.
        registrarAnexosSistemas(
          server,
          sistemas,
          quemSistemas,
          { cofre, baseUrl: () => new URL(urlPublica).origin, dominios: dominiosPermitidos(process.env), enviadoNome: process.env.ANEXO_ENVIADO_NOME?.trim() || undefined },
          auditar,
        );
      }
      if (leitoresWhatsapp.has(quem.userId)) registrarFerramentasEvolution(server, whatsapp, quem.userId, auditar);
      if (operadoresChatwoot.has(quem.userId)) registrarFerramentasChatwoot(server, chatwoot, quem.email || `usuario:${quem.userId}`, auditar, () => escolhedoresDeConta.has(quem.userId));
      registrarVideoSePermitido(server, video, quem.userId, leitoresVideo, auditar);
      registrarTranscricaoSePermitido(server, transcritor, quem.userId, leitoresVideo, auditar);
      registrarIntegracoes(server, () => ({ franquia: franquia?.unidades ?? new Map(), kommo: kommo.unidades, bling: bling.contas, asaas: asaas.contas, convenia: convenia.contas, tiquetaque: tiquetaque.contas, tramitacao: tramitacao.contas, sistemas: contasDoRh(sistemas.contas), zenfisio: zenfisio.contas, infinitepay: infinitepay.contas, ...(focus && escritores.has(quem.userId) ? { focus: focus.contas() } : {}), ...(escritores.has(quem.userId) && pluggy.fonte ? { pluggy: empresasDoPluggy(pluggy) } : {}), gerais: chatwoot.conta && operadoresChatwoot.has(quem.userId) ? ['chatwoot_* (Chatwoot, o atendimento novo em atendimento.doutordigitalconsultoria.com: conversas, contatos, caixas, etiquetas, agentes, equipes, automações; criar e alterar direto, apagar e mandar mensagem a cliente em dois passos)'] : [] }), auditar);
      registrarCerebro(server, slugs, cacheCerebro, auditar);
      if (franquia) {
        const deps: DepsRelatorio = { franquia, kommo, telefonesDosLeads, vinculosDosLeads };
        registrarRelatorio(server, deps, auditar);
      }
    },
  });
  franquia = r.contexto;
  // a aba «Resultados» da tela /agente/:slug lê pelas mesmas contas e pelo mesmo ritmo por token (um leitor só da franquia)
  guardarDepsDoRelatorio({ franquia, kommo, telefonesDosLeads, vinculosDosLeads });
  logger.info({ url: r.urlMcp.href }, 'mcp-remoto: conector no ar (unidades e contas do Kommo carregando em segundo plano)');
}
