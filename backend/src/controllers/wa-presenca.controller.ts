/**
 * `GET /api/public/wa/presenca?conta=<id>` — o «digitando…» e o «online» do CRM Atende (`lib/chatwoot-wa-presenca-ui.ts`). SÓ LEITURA do que o servidor guarda em memória
 * (`lib/chatwoot-wa-presenca.ts`): nada é gravado, nada vai ao Chatwoot nem ao paciente.
 *
 * Acesso igual ao do botão «Pausar a Sofia» e da seção «Paciente»: o login do Chatwoot da própria pessoa (X-CW-Token/Client/Uid), conferido no `/profile` (guardado 5 min),
 * e a pessoa tem de ser MEMBRO da conta pedida. Desligada por padrão: só responde nas contas de `CHATWOOT_WA_PRESENCA_CONTAS`; fora delas, 404 «desligado».
 * A resposta é só `{ conversas: { "<id da conversa>": "digitando" | "gravando" | "online" } }` — sem telefone, nome nem texto.
 */
import type { Request, Response } from 'express';
import { contasDaPresencaWa, presencas } from '../lib/chatwoot-wa-presenca.js';
import { sessaoDaAtendente } from './funil.controller.js';

export async function waPresencaHandler(req: Request, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'private, no-store');
  // sem nenhuma conta na chave: 404 antes de gastar a conferência do login (a tela nem existe no menu.js nesse caso)
  if (contasDaPresencaWa().length === 0) {
    res.status(404).json({ error: 'desligado' });
    return;
  }
  const a = await sessaoDaAtendente(req, res);
  if (!a) return;
  const conta = a.c.conta?.conta;
  if (!conta || !contasDaPresencaWa().includes(conta)) {
    res.status(404).json({ error: 'desligado' });
    return;
  }
  res.json({ conversas: presencas.vivas(conta, Date.now()) });
}
