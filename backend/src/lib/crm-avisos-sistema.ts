/**
 * Os avisos de SISTEMA do sino (PR C): número do WhatsApp desconectado e unidade sem mensagem há mais de 24 h. A fonte é a MESMA da tela «Números» (`numeros-conectados.ts`,
 * `montarTela`): conexão da Evolution e do Kapso + a série horária de mensagens de paciente de cada caixa. Aqui só se traduz o resultado em avisos; nada é lido de novo por conta própria.
 *
 *  - `desconectado` → «WhatsApp <número> desconectado» para a GERÊNCIA (gerente da conta e Doutor Digital): as mensagens por esse número não saem. Um por caixa por dia enquanto durar.
 *  - `parado` (nenhuma mensagem de paciente há mais de 24 h) → só a DOUTOR DIGITAL: pode ser fim de semana ou o número caído sem a conexão acusar. Um por caixa por dia.
 *  - `sem-leitura` e `online` não geram nada (não saber não é aviso; funcionando não é aviso).
 * Sem telefone no aviso: o número aparece só como a tela «Números» já mostra («63 9999-9999», formatado, sem DDI) quando a caixa tem número cadastrado; senão o nome da caixa.
 */
import type { RespostaDaTela } from './numeros-conectados.js';
import { relogioNoFuso, type NovoAviso } from './crm-avisos.js';

export function avisosDeSistema(tela: RespostaDaTela, agoraMs: number, fuso: string): NovoAviso[] {
  const dia = relogioNoFuso(agoraMs, fuso).dia;
  const saida: NovoAviso[] = [];
  for (const u of tela.unidades) {
    for (const n of u.numeros) {
      const nome = n.numero ? `WhatsApp ${n.numero}` : `WhatsApp «${n.nomeDaCaixa}»`;
      const comum = { grupo: 'sistema' as const, contatoNome: u.nome, caixaId: n.caixa, conversaId: null, atribuidoId: null, ocorridoEm: new Date(agoraMs) };
      if (n.estado === 'desconectado') {
        saida.push({ ...comum, tipo: 'sistema_numero_caiu', alcance: 'gerencia', urgente: true, titulo: `${nome} desconectado`, texto: `As mensagens por esse número não saem. ${n.detalhe}.`, chave: ['sistema_numero_caiu', n.caixa, dia].join(':') });
      } else if (n.estado === 'parado') {
        saida.push({ ...comum, tipo: 'sistema_sem_conversa', alcance: 'dd', urgente: false, titulo: `${u.nome}: sem mensagem de paciente há mais de 24 h`, texto: `${nome}: ${n.detalhe}. Pode ser o WhatsApp desconectado sem avisar.`, chave: ['sistema_sem_conversa', n.caixa, dia].join(':') });
      }
    }
  }
  return saida;
}
