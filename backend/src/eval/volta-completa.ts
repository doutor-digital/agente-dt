import { ToolMessage, type AIMessage, type BaseMessage } from '@langchain/core/messages';

import { deuCerto, emular, novoEstado, type EstadoDoEmulador } from './simulacao/emulador.js';
import { ehDeBastidor, producaoAceitaria, type ChamadaDeFerramenta, type ContextoDaVolta } from './volta-bastidor.js';

/**
 * O laço da produção INTEIRO (`agent/graph.ts`: agent → tools → agent, sem condição na volta, até a resposta não ter mais ferramenta).
 *
 * Por que isto existe (Promptfoo diário de 03/12/2026, 30 de 34): o runner olhava a 1ª resposta do modelo e só seguia a volta quando ela vinha SEM
 * texto e SÓ com bastidor. Resultado: o caso `sinal-neurologico` reprovou porque a Sofia chamou `resumir_lead_para_sdr` na 1ª volta e o
 * `pausar_ia` só vem na 2ª (a regra da unidade manda NESSA ordem: «chame resumir_lead_para_sdr e SÓ DEPOIS pausar_ia»), e o
 * `horario-nao-sai-do-nada` reprovou porque a 1ª volta trouxe o título e a fala («vou confirmar os horários») e o `consultar_horarios` vem depois.
 * Reprovar o que a produção faz certo é régua errada, não Sofia errada.
 *
 * Aqui toda ferramenta ganha o resultado do emulador da simulação (`emular`: nada é executado, nada vai ao Kommo nem à franquia) e o modelo é
 * chamado de novo, até `MAX_VOLTAS_COMPLETAS`. Só uma exceção, herdada do desenho antigo: o bastidor que a produção RECUSARIA (título que não é
 * nome, etapa 142/143) para o laço — o texto de recusa da produção manda a Sofia falar outra coisa e inventar um «OK» ali seria testar outra conversa.
 */
export const MAX_VOLTAS_COMPLETAS = 3;

export interface ResultadoDoLaco {
  /** a última resposta do modelo: a fala que o paciente recebe (e, se o teto estourou, as chamadas que ele ainda queria) */
  resposta: AIMessage;
  /** TODAS as chamadas, na ordem, de todas as voltas — mais as que sobraram na última resposta, não executadas */
  chamadas: ChamadaDeFerramenta[];
  /** o que o emulador devolveu a cada chamada executada (as horas que ele deu contam como «horário que veio da agenda») */
  resultados: string[];
  voltas: number;
  /** o laço parou por bastidor recusado ou pelo teto, com ferramenta ainda pendente */
  pendente: boolean;
  /**
   * POR QUE parou: `sem_ferramenta` (a resposta final não pede mais nada), `bastidor_recusado` (a produção recusaria a chamada e mandaria falar outra coisa:
   * a chamada planejada é o que se julga) ou `teto` (o modelo continuou pedindo ferramenta depois de `maxVoltas` voltas: a Sofia que nunca fala NÃO pode passar).
   */
  parou: 'sem_ferramenta' | 'bastidor_recusado' | 'teto';
}

export async function invocarComoAProducao(
  invocar: (m: BaseMessage[]) => Promise<AIMessage>,
  mensagens: BaseMessage[],
  ctx: ContextoDaVolta,
  opcoes: { hoje: string; estado?: EstadoDoEmulador; maxVoltas?: number } = { hoje: new Date().toISOString().slice(0, 10) },
): Promise<ResultadoDoLaco> {
  const maxVoltas = opcoes.maxVoltas ?? MAX_VOLTAS_COMPLETAS;
  const estado = opcoes.estado ?? novoEstado();
  const chamadas: ChamadaDeFerramenta[] = [];
  const resultados: string[] = [];
  let contador = 0;
  let resposta = await invocar(mensagens);
  let voltas = 0;
  let parou: ResultadoDoLaco['parou'] = 'teto';

  while (voltas < maxVoltas) {
    const pedidas = ((resposta.tool_calls ?? []) as ChamadaDeFerramenta[]).map((c) => ({ ...c, id: c.id && c.id.length > 0 ? c.id : `eval_${++contador}` }));
    if (pedidas.length === 0) {
      parou = 'sem_ferramenta';
      break;
    }
    // bastidor que a produção recusaria: o laço PARA e a chamada planejada é o que se julga (desenho antigo, ver o cabeçalho)
    if (pedidas.some((c) => ehDeBastidor(c.name, ctx.nomesDeCampo) && !producaoAceitaria(c, ctx))) {
      parou = 'bastidor_recusado';
      break;
    }
    const respostasDasFerramentas = pedidas.map((c) => {
      const r = emular(c.name, (c.args ?? {}) as Record<string, unknown>, estado, opcoes.hoje);
      chamadas.push(c);
      resultados.push(r);
      return new ToolMessage({ content: r, tool_call_id: c.id, name: c.name });
    });
    // o id que demos à chamada sem id TAMBÉM vai na mensagem do modelo: a ToolMessage aponta para ele (provedor que exige o par casado)
    resposta.tool_calls = pedidas as NonNullable<AIMessage['tool_calls']>;
    mensagens.push(resposta, ...respostasDasFerramentas);
    resposta = await invocar(mensagens);
    voltas++;
  }

  const pendentes = (resposta.tool_calls ?? []) as ChamadaDeFerramenta[];
  chamadas.push(...pendentes);
  // saiu do `while` pela condição `voltas < maxVoltas` sem `break`: ou a última resposta já não pede ferramenta, ou é o teto
  if (parou === 'teto' && pendentes.length === 0) parou = 'sem_ferramenta';
  return { resposta, chamadas, resultados, voltas, pendente: pendentes.length > 0, parou };
}

/**
 * A Sofia terminou MUDA? Depois de uma ou mais voltas, sem texto e sem passar para a equipe (`pausar_ia`). O silêncio só é perdoado quando o laço parou porque a
 * produção recusaria a chamada de bastidor (ela mandaria falar outra coisa): quem pede ferramenta até o teto e nunca fala não passa. Pura.
 */
export function terminouMuda(laco: Pick<ResultadoDoLaco, 'voltas' | 'parou' | 'chamadas'>, texto: string): boolean {
  if (laco.voltas === 0 || texto.trim() !== '' || laco.parou === 'bastidor_recusado') return false;
  return !laco.chamadas.some((c) => c.name === 'pausar_ia');
}

/** A chamada `i` foi EXECUTADA pelo emulador e ele a recusou («RECUSADO…»)? As chamadas pendentes (não executadas, no fim) não têm resultado. Pura. */
export function recusadaPeloEmulador(laco: Pick<ResultadoDoLaco, 'resultados'>, i: number): boolean {
  const r = laco.resultados[i];
  return r !== undefined && !deuCerto(r);
}
