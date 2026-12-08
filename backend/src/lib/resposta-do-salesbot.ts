/**
 * O QUE SAI para o paciente no caminho do Salesbot (`salesbot.controller.ts`), decidido num lugar só e testável sem subir o servidor.
 *
 * Antes, resposta VAZIA do grafo era tratada como «o modelo falhou» e o paciente recebia «Recebi sua mensagem, tô só verificando com a equipe um instante 🙏». Isso é certo
 * quando o modelo não disse nada. Mas quando o turno marcou o contato como NÃO-PACIENTE da EQUIPE, o grafo devolve vazio DE PROPÓSITO (a Sofia não responde ao funcionário):
 * o texto de reserva chegaria ao colaborador (Boa Vista e Taubaté falam por este caminho). E a trava de antes de enviar não segura esse texto, porque a pausa que a marcação
 * faz conta como pausa da própria Sofia (pausa-propria.ts).
 *
 * Regras (só onde a chave `nao-paciente-tipos` está ligada; sem ela o comportamento é o de sempre):
 *  - turno marcou EQUIPE: não manda nada (nem a reserva);
 *  - turno marcou FORNECEDOR: manda a frase fixa, exatamente ela e só ela (se o grafo não a trouxe, o código põe);
 *  - turno marcou CANDIDATO (currículo): vale o texto do modelo; se veio vazio, não manda a reserva («verificando com a equipe» a quem pediu vaga confunde) — nada;
 *  - resposta bloqueada por vazamento de bastidor: nada, como sempre.
 */
import type { BaseMessage } from '@langchain/core/messages';
import { naoPacienteMarcadoNoTurno } from '../agent/repeticao.js';
import { textoDoNaoPaciente } from './nao-paciente-tipos.js';

export const RESPOSTA_DE_RESERVA_DO_SALESBOT = 'Recebi sua mensagem, tô só verificando com a equipe um instante 🙏';

export function respostaDoSalesbot(a: {
  /** `result.decision` já sem travessão e aparada */
  decisao: string;
  /** a barreira de vazamento de bastidor barrou o texto */
  vazou: boolean;
  /** as mensagens do estado do grafo ao fim do turno (o tipo marcado vem do resultado da ferramenta `marcar_nao_paciente`) */
  mensagensDoTurno: BaseMessage[];
  /** a chave `nao-paciente-tipos` está ligada nesta unidade */
  tiposLigado: boolean;
}): string {
  if (a.vazou) return '';
  const tipo = a.tiposLigado ? naoPacienteMarcadoNoTurno(a.mensagensDoTurno) : null;
  // O texto por tipo vem do MESMO lugar que o grafo usa (`PERFIL_DO_TIPO`): fornecedor = a frase fixa (mesmo se o grafo não a trouxe), equipe = nada, candidato = o do modelo.
  if (tipo === 'fornecedor' || tipo === 'equipe') return textoDoNaoPaciente(tipo, a.decisao);
  // Candidato (currículo): vale o texto do modelo; vazio NÃO vira a reserva. Sem a chave isso fica como era antes (a reserva), para não mexer em unidade fora do piloto.
  if (tipo === 'curriculo') return textoDoNaoPaciente(tipo, a.decisao);
  return a.decisao || RESPOSTA_DE_RESERVA_DO_SALESBOT;
}
