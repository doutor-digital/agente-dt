/**
 * «Ligar alcance e visualizações» do Instagram — as duas pontas do login do Instagram (Instagram Business Login):
 *
 *   GET /api/v1/instagram/conectar?unidade=<slug>        a tela pede o endereço de autorização. SÓ a ADMINISTRADORA da conta do CRM (não basta ser gestora). Devolve `{ url }`;
 *                                                         nada é gravado: o `state` é assinado e vale 10 minutos.
 *   GET /api/v1/instagram/conectar/retorno?code&state     o endereço FIXO que a Meta chama de volta (cadastrado no app da Meta). Sem login do CRM (é o navegador da pessoa voltando do
 *                                                         Instagram): quem vale é o `state` assinado, de uso único. Troca o código pelo token, confere de quem é o Instagram, guarda cifrado e
 *                                                         responde uma página simples.
 *
 * Ordem do retorno (nada é pedido à Meta antes de o `state` passar): assinatura e vencimento → uso único → a unidade ainda é desta conta → código → token curto → permissão de alcance concedida
 * → token de 60 dias → dono do token → confere com a caixa de Instagram do CRM (se houver) → grava. NENHUMA resposta nem log leva token, código, segredo do app ou id do Instagram.
 * Sem `INSTAGRAM_APP_ID` + `INSTAGRAM_APP_SECRET` tudo isto fica desligado (o botão nem aparece).
 */
import type { Request, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { env } from '../lib/env.js';
import { logger } from '../lib/logger.js';
import { abrir, falhou } from './metricas-v1.controller.js';
import { paramTexto } from '../lib/metricas-v1.js';
import { configDaUnidade, unidadesConfiguradas } from '../lib/chatwoot-unidades.js';
import { contaDoCrmDaUnidade, contaTemVariasUnidadesAtivas } from '../lib/metricas-v1-instagram-fonte.js';
import { credencialDoInstagram } from '../lib/instagram-credencial.js';
import { gravarConexao, usarEstadoUmaVez } from '../lib/instagram-conexao.js';
import {
  appDoInstagram, assinarEstado, quemEDono, temPermissaoDeAlcance, trocarCodePeloTokenCurto, trocarPeloTokenLongo, urlDeAutorizacao, verificarEstado,
} from '../lib/instagram-oauth.js';
import { unidadeEDaConta } from '../lib/conta-da-requisicao.js';

const segredoDoEstado = (): string => process.env.INTEGRACOES_CHAVE_MESTRA || env.SESSION_JWT_SECRET;

// ── GET /v1/instagram/conectar ───────────────────────────────────────────────────────────────────

export async function instagramConectarHandler(req: Request, res: Response): Promise<void> {
  const a = await abrir(req, res);
  if (!a) return;
  try {
    const app = appDoInstagram();
    if (!app) {
      res.status(404).json({ error: 'ligar o alcance do Instagram ainda não está disponível neste servidor' });
      return;
    }
    if (a.quem.papel !== 'administrator' || a.quem.id === null) {
      res.status(403).json({ error: 'só a administradora da conta do CRM pode ligar o alcance do Instagram', semPermissao: true });
      return;
    }
    const slug = paramTexto(req.query.unidade);
    if (!slug) {
      res.status(400).json({ error: 'parametro_invalido', campo: 'unidade', motivo: 'use o slug da unidade' });
      return;
    }
    const daConta = unidadesConfiguradas().map((c) => c.slug).filter((s) => unidadeEDaConta(s, a.ctx));
    const u = daConta.includes(slug) ? await prisma.unit.findUnique({ where: { slug }, select: { slug: true, isActive: true } }) : null;
    if (!u || !u.isActive) {
      res.status(404).json({ error: 'unidade não encontrada nesta conta' });
      return;
    }
    const { state } = assinarEstado({ conta: a.conta, unidade: u.slug, usuario: a.quem.id }, segredoDoEstado());
    res.json({ url: urlDeAutorizacao(app, state), validoPorMinutos: 10 });
  } catch (e) {
    falhou(res, e, 'instagram/conectar');
  }
}

// ── GET /v1/instagram/conectar/retorno ───────────────────────────────────────────────────────────

const PAGINA = (titulo: string, texto: string): string =>
  `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${titulo}</title>` +
  `<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#f8f9fb;color:#1f2d3d}main{max-width:460px;margin:24px;padding:28px;background:#fff;border:1px solid #e4e7ec;border-radius:16px}h1{font-size:20px;margin:0 0 8px}p{margin:0;color:#475569}</style>` +
  `</head><body><main><h1>${titulo}</h1><p>${texto}</p></main></body></html>`;

function responder(res: Response, status: number, titulo: string, texto: string): void {
  res.status(status).set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' }).type('html').send(PAGINA(titulo, texto));
}
const TENTE_DE_NOVO = 'Volte ao CRM, abra Métricas › Instagram e toque em «Ligar alcance e visualizações» de novo.';

export async function instagramRetornoHandler(req: Request, res: Response): Promise<void> {
  try {
    const app = appDoInstagram();
    if (!app) return responder(res, 404, 'Indisponível', 'Ligar o alcance do Instagram ainda não está disponível.');
    if (typeof req.query.error === 'string') return responder(res, 200, 'Conexão cancelada', `O Instagram não foi conectado. ${TENTE_DE_NOVO}`);

    // 1. o state: assinado, não vencido, com a forma certa. Nada é dito a quem tentou forjar além de «inválido».
    const estado = verificarEstado(req.query.state, segredoDoEstado());
    const code = typeof req.query.code === 'string' ? req.query.code.replace(/#_$/, '') : '';
    if (!estado || !/^[\w\-.~/+=]{10,600}$/.test(code)) return responder(res, 400, 'Link inválido ou vencido', TENTE_DE_NOVO);

    // 2. uso único, ANTES de qualquer chamada à Meta: o mesmo retorno nunca vale duas vezes
    if (!(await usarEstadoUmaVez(estado.n))) return responder(res, 400, 'Este link já foi usado', TENTE_DE_NOVO);

    // 3. a unidade continua ativa e continua sendo da conta para a qual o state foi emitido
    const slug = estado.s;
    const c = configDaUnidade(slug);
    const u = c ? await prisma.unit.findUnique({ where: { slug }, select: { id: true, isActive: true } }) : null;
    if (!c || !u || !u.isActive || contaDoCrmDaUnidade(slug) !== estado.c) return responder(res, 400, 'Link inválido ou vencido', TENTE_DE_NOVO);

    // 4. o código → token curto → (conferir a permissão de alcance) → token de 60 dias → de quem é
    const curto = await trocarCodePeloTokenCurto(app, code);
    if (!curto.ok) return recusar(res, slug, curto.codigo, 'troca do código');
    if (!temPermissaoDeAlcance(curto.dados.permissoes)) return responder(res, 400, 'Faltou a permissão de alcance', `O Instagram foi conectado sem a permissão de alcance e visualizações, então nada foi salvo. ${TENTE_DE_NOVO} Na tela do Instagram, deixe marcadas todas as permissões.`);
    const longo = await trocarPeloTokenLongo(app, curto.dados.token);
    if (!longo.ok) return recusar(res, slug, longo.codigo, 'troca pelo token de 60 dias');
    const dono = await quemEDono(longo.dados.token);
    if (!dono.ok) return recusar(res, slug, dono.codigo, 'conferência do dono');

    // 5. é o Instagram DESTA clínica? Se a caixa do CRM da conta tem um, o `user_id` tem que ser o mesmo (o Chatwoot o guarda em `instagram_id`)
    // (conta que atende mais de uma unidade: a caixa do CRM é da conta, não de uma clínica; não há com o que conferir e a conexão fica «não verificada», sem recusar a clínica certa nem aceitar a errada como verificada)
    const caixa = (await contaTemVariasUnidadesAtivas(estado.c)) ? ({ ok: false, codigo: 'conta_com_varias_unidades' } as const) : await credencialDoInstagram(estado.c);
    let verificada = false;
    if (caixa.ok) {
      if (caixa.instagramId !== dono.dados.userId) {
        logger.warn({ unidade: slug }, 'instagram-conexao: o Instagram escolhido não é o da caixa do CRM; nada foi salvo');
        return responder(res, 400, 'Este não é o Instagram da clínica', `O Instagram escolhido não é o que está conectado ao CRM desta clínica, então nada foi salvo. ${TENTE_DE_NOVO} Entre com o Instagram da clínica.`);
      }
      verificada = true;
    } else if (caixa.codigo === 'crm_indisponivel') {
      return responder(res, 503, 'Tente de novo em instantes', `Não consegui conferir de quem é o Instagram agora, então nada foi salvo. ${TENTE_DE_NOVO}`);
    } // sem caixa de Instagram no CRM (ou sem leitura do CRM): não há com o que conferir; fica gravado como «não verificada»

    await gravarConexao({ unitId: u.id, instagramId: dono.dados.userId, token: longo.dados.token, expiraEm: new Date(Date.now() + longo.dados.expiraEmSegundos * 1000), conectadoPor: estado.u, verificada });
    logger.info({ unidade: slug, verificada }, 'instagram-conexao: alcance ligado');
    responder(res, 200, 'Instagram conectado', 'Alcance e visualizações já podem aparecer na tela Métricas. Volte ao CRM e toque em «Atualizar». Pode fechar esta janela.');
  } catch (e) {
    logger.warn({ err: String(e) }, 'instagram-conexao: o retorno falhou');
    responder(res, 500, 'Não deu certo', `Aconteceu um erro do nosso lado e nada foi salvo. ${TENTE_DE_NOVO}`);
  }
}

function recusar(res: Response, slug: string, codigo: string, etapa: string): void {
  logger.warn({ unidade: slug, etapa, codigo }, 'instagram-conexao: a Meta não aceitou');
  if (codigo === 'meta_indisponivel') return responder(res, 503, 'Tente de novo em instantes', `O Instagram não respondeu agora. ${TENTE_DE_NOVO}`);
  responder(res, 400, 'O Instagram não aceitou', `O Instagram recusou a conexão, então nada foi salvo. ${TENTE_DE_NOVO}`);
}
