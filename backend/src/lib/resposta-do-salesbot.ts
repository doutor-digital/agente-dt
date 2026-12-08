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
import { textoDoNaoPaciente, type TipoNaoPaciente } from './nao-paciente-tipos.js';
import type { ResultadoDaPorta } from './paciente-em-tratamento-porta.js';

/** O que o `catch` do Salesbot manda quando o grafo lança erro (o texto de sempre; o nome da pessoa da equipe é o da clínica que configurou este canal). */
export const RESPOSTA_DE_FALHA_DO_SALESBOT = 'Recebi sua mensagem 💚 Vou pedir pra Maria Eduarda te atender de manhã, tá?';

/**
 * O que o `catch` do Salesbot manda. Com a chave `nao-paciente-tipos` ligada e o turno já marcado como EQUIPE ou FORNECEDOR: NADA (equipe nunca recebe resposta; o fornecedor já
 * recebeu a frase fixa ou não vai receber outra). Candidato (currículo) e turno sem marca: a frase de sempre. `tipoMarcado` vem de `naoPacienteDoTurno(traceId)`.
 */
export function respostaDeFalhaDoSalesbot(a: { tiposLigado: boolean; tipoMarcado: TipoNaoPaciente | null }): string {
  if (a.tiposLigado && (a.tipoMarcado === 'equipe' || a.tipoMarcado === 'fornecedor')) return '';
  return RESPOSTA_DE_FALHA_DO_SALESBOT;
}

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

/**
 * A PORTA da Sofia (`paciente-em-tratamento-porta.ts`: telefone de colaborador do RH, telefone que a equipe já marcou como não-paciente) existia só no webhook; o Salesbot (Boa Vista,
 * Taubaté e outras) não a consultava e a Sofia respondia ao funcionário na 1ª mensagem. Aqui, onde a chave `nao-paciente-tipos` está ligada, essas DUAS decisões calam o turno também no
 * Salesbot. Devolve o motivo (para o registro) ou null. Número interno e «paciente em tratamento» ficam como estavam no Salesbot (não consultava): só o que esta chave trouxe.
 */
export function motivoDeCalarNoSalesbot(porta: Pick<ResultadoDaPorta, 'estado' | 'decisao'> | null, tiposLigado: boolean): 'equipe_rh' | 'nao_paciente' | null {
  if (!tiposLigado || !porta || porta.estado !== 'ligado' || !porta.decisao.calar) return null;
  return porta.decisao.motivo === 'equipe_rh' || porta.decisao.motivo === 'nao_paciente' ? porta.decisao.motivo : null;
}
