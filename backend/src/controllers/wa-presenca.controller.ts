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
import { conversaJaTratada, depsPadraoDaInscricao, inscreverNaPresenca, type DepsDaInscricao } from '../lib/chatwoot-wa-inscrever.js';
import { chamar } from '../mcp-remoto/chatwoot.js';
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

/** Troca para o teste. */
export const portaDaInscricao: { deps: () => DepsDaInscricao } = { deps: depsPadraoDaInscricao };

/**
 * `POST /api/public/wa/presenca/inscrever?conta=<id>&conversa=<n>` — quando a equipe ABRE a conversa de um paciente da caixa não oficial, o servidor manda ao WhatsApp dele um «parou de digitar»
 * (invisível para o paciente) que INSCREVE o número na presença dele (`lib/chatwoot-wa-inscrever.ts`: o que a Evolution faz, o freio e a chave `wa-presenca-inscrever`, desligada por padrão).
 * Acesso igual ao da leitura (`GET /wa/presenca`): login do Chatwoot de quem está na tela, membro da conta da chave. A conversa é lida COM O LOGIN DELA (se o Chatwoot não a mostra, 404);
 * o telefone vem da conversa, nunca do pedido. Falha nunca derruba a tela: a resposta é só `{ estado }`. O ÚNICO 404 é «recurso desligado para a conta» (como a rota irmã); o resto é 200 com o estado.
 */
export async function waInscreverHandler(req: Request, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'private, no-store');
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
  const conversa = Number(req.query.conversa);
  if (!Number.isInteger(conversa) || conversa <= 0) {
    res.status(400).json({ error: 'conversa inválida' });
    return;
  }
  const deps = portaDaInscricao.deps();
  // conversa tratada há pouco: responde na hora, sem tocar no Chatwoot
  if (conversaJaTratada(deps.mem, conta, conversa, deps.agora())) {
    res.json({ estado: 'recente' });
    return;
  }
  let bruta: { inbox_id?: unknown; meta?: { sender?: { phone_number?: unknown; identifier?: unknown } } } | null;
  try {
    bruta = (await chamar(a.c, 'GET', `conversations/${conversa}`, { sessao: a.sessao, origem: 'wa-inscrever' })) as typeof bruta;
  } catch (e) {
    const status = (e as { status?: number })?.status;
    // conversa que o Chatwoot não mostra para ela (apagada, movida, de outra pessoa): 200 «conversa» — NUNCA 404, que a tela leria como «recurso desligado» e calaria todas as conversas
    if (status === 401 || status === 403 || status === 404) {
      res.json({ estado: 'conversa' });
      return;
    }
    res.status(502).json({ error: 'não consegui abrir esta conversa' });
    return;
  }
  const caixa = Number(bruta?.inbox_id);
  const estado = await inscreverNaPresenca({ conta, conversa, caixa: Number.isInteger(caixa) ? caixa : 0, sender: bruta?.meta?.sender }, deps);
  // chave `wa-presenca-inscrever` desligada NESTA unidade: 200 «desligado» (a chave é por unidade e a tela é da conta inteira: um 404 calaria também as unidades ligadas)
  res.json({ estado });
}
