/** A moldura da tela «Grupos» (`GET /funil/grupos`, o iframe do item do menu.js). Não traz dado nenhum: quem manda no dado são as rotas de `crm-grupos.controller.ts`, com o login do Chatwoot. */
import type { Request, Response } from 'express';
import { contaChatwootDoAmbiente } from '../mcp-remoto/chatwoot.js';
import { paginaDosGrupos } from '../lib/crm-grupos-pagina.js';

export function paginaGruposHandler(_req: Request, res: Response): void {
  const conta = contaChatwootDoAmbiente();
  if (!conta) {
    res.status(404).type('html').send('<!doctype html><meta charset="utf-8"><p style="font-family:sans-serif;padding:24px">CRM não configurado.</p>');
    return;
  }
  res.type('html').set('Cache-Control', 'no-store').send(paginaDosGrupos(new URL(conta.url).origin));
}
