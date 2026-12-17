/**
 * O WEBHOOK DA CAIXA 6 (a ponte do Chatwoot para a Evolution). Quando a instância da Evolution é criada com `nameInbox` igual ao de uma caixa que JÁ existe, a Evolution reaproveita a caixa e
 * pode NÃO gravar o `webhook_url` dela — sem ele o que a Sofia e a equipe respondem no CRM nunca chega ao WhatsApp. Este passo confere e, se estiver vazio, grava; `limpar` apaga o campo (o desfazer).
 *
 * Só a caixa 6 da conta 2 (a de demonstração). Nunca troca um webhook que JÁ está preenchido com outro endereço (devolve «diferente», quem aplica decide).
 */
import { CAIXA_DA_DEMO, CONTA_DA_DEMO } from './persona.js';

export const BASE_DO_WEBHOOK_DA_EVOLUTION = 'https://evolution.doutordigitalconsultoria.com/chatwoot/webhook';

export const urlDoWebhookDaCaixa = (instancia: string): string => `${BASE_DO_WEBHOOK_DA_EVOLUTION}/${instancia}`;

export interface PortaDoWebhook {
  conta: number;
  get(caminho: string): Promise<any>;
  patch(caminho: string, corpo: unknown): Promise<any>;
}

export type ResultadoDoWebhook = { acao: 'ja-certo' | 'gravado' | 'a-gravar' | 'diferente' | 'limpo' | 'a-limpar' | 'ja-vazio'; atual: string | null; esperado: string };

export async function conferirWebhookDaCaixa(porta: PortaDoWebhook, o: { instancia: string; aplicar: boolean; limpar?: boolean }): Promise<ResultadoDoWebhook> {
  if (porta.conta !== CONTA_DA_DEMO) throw new Error(`recuso: o webhook só se mexe na conta ${CONTA_DA_DEMO} (a da demonstração), e esta porta é da conta ${porta.conta}`);
  const caixa = await porta.get(`inboxes/${CAIXA_DA_DEMO}`);
  if (!caixa || Number(caixa.id) !== CAIXA_DA_DEMO) throw new Error(`a caixa ${CAIXA_DA_DEMO} não existe na conta ${CONTA_DA_DEMO}`);
  if (String(caixa.channel_type) !== 'Channel::Api') throw new Error(`a caixa ${CAIXA_DA_DEMO} não é um canal API (${String(caixa.channel_type)}): recuso`);
  const atual = typeof caixa.webhook_url === 'string' && caixa.webhook_url.trim() ? caixa.webhook_url.trim() : null;
  const esperado = urlDoWebhookDaCaixa(o.instancia);
  if (o.limpar) {
    if (!atual) return { acao: 'ja-vazio', atual, esperado };
    if (o.aplicar) await porta.patch(`inboxes/${CAIXA_DA_DEMO}`, { channel: { webhook_url: '' } });
    return { acao: o.aplicar ? 'limpo' : 'a-limpar', atual, esperado };
  }
  if (atual === esperado) return { acao: 'ja-certo', atual, esperado };
  if (atual) return { acao: 'diferente', atual, esperado };
  if (o.aplicar) await porta.patch(`inboxes/${CAIXA_DA_DEMO}`, { channel: { webhook_url: esperado } });
  return { acao: o.aplicar ? 'gravado' : 'a-gravar', atual, esperado };
}
