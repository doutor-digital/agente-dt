import type { BaseMessage } from '@langchain/core/messages';

import { fatosDoResultado, marcadaEmTurnoAnterior } from '../../agent/fatos-do-turno.js';
import { semTravessao } from '../../lib/sem-travessao.js';
import { cortarAberturaMetanarrativa } from '../../services/vazamento.js';
import { afirmaMarcacao, horariosInventados, normalizar, type Falha } from '../checks.js';
import { anonimizar, anonimizarObjeto } from './anonimizar.js';
import { textoDeConteudo, textoEntregue, type FerramentaDoTurno, type RespostaDaThread } from './historico.js';

/**
 * O relatório do `voltar-no-tempo` (leitura): a resposta que a produção entregou, as ferramentas do turno e as conferências de código de hoje sobre ela.
 * NÃO repete o turno com modelo — esse é o próximo PR (`feat/voltar-no-tempo-repetir`).
 * Tudo que sai daqui já passou por `anonimizar` — fala de paciente não vai para log nem para arquivo sem isso.
 */

export interface DadosDoRelatorio {
  threadId: string;
  unidade: string;
  leadId: string;
  resposta: RespostaDaThread;
  /** A conversa até a resposta (mensagens do checkpoint, com as ferramentas do turno) — onde se procura o horário que «já tinha sido dito». */
  conversaAntes: BaseMessage[];
  nomes: string[];
  /** O texto que o paciente de fato recebeu (passo «📤 PATCH Resposta IA» do rastro), se informado. */
  enviada?: string;
  /** O tratamento de saída da produção entre o grafo e o paciente (`semTravessao`, `downgradeEmoji`…). Padrão: só `semTravessao`. */
  saida?: (texto: string) => string;
}

export interface FerramentaNoRelatorio {
  nome: string;
  args: Record<string, unknown>;
  resultado: string;
}

export interface Relatorio {
  thread: string;
  unidade: string;
  lead: string;
  checkpoints: { antes: string; doTurno: string; daResposta: string };
  respostaDe: string;
  /** O que a produção entregou (a `decision` do checkpoint) e o que as conferências de código dizem DELA. Não é a resposta de hoje. */
  antiga: { texto: string; ferramentas: FerramentaNoRelatorio[]; conferencias: Falha[] };
  /** A resposta lida do checkpoint bate com a que foi enviada? (a sanidade da leitura) */
  confereComEnviada?: { bate: boolean; via: 'exato' | 'apos-saida' | 'nao-bate'; enviada: string };
}

/**
 * As conferências de código (checks.ts) sobre UMA resposta: «marcou sem marcar» e «horário que ninguém disse». Sem IA.
 * «Marcou» é a regra da produção (`agent/fatos-do-turno.ts` + `validar-resposta.ts`) MENOS duas fontes que o checkpoint não guarda — a consulta já escrita no cartão do Kommo
 * e a do vínculo: lead com consulta ali e sem `agendar_consulta` na thread é, na produção, resposta liberada, e aqui sai como alarme. Uma ferramenta do turno cujo RESULTADO prova a marcação
 * (`agendar_consulta` «Consulta marcada…» ou `remarcar_consulta` «Remarcada de…»), OU uma marcação de turno ANTERIOR da thread que nenhum cancelamento desfez.
 * Chamada recusada pela franquia ou pela trava não marcou nada. O texto é conferido DEPOIS de cortar a abertura de bastidor, como `checks.ts` e a produção fazem.
 * `resultadosDaThread`: o resultado de TODAS as ferramentas da conversa até a resposta, na ordem (o «Sim, sua consulta está marcada» do turno seguinte é verdade).
 */
export function conferenciasDe(
  texto: string,
  ferramentas: Array<{ nome: string; resultado: string }>,
  conversaAnterior: string[],
  resultadosDaThread: readonly string[] = [],
): Falha[] {
  const falhas: Falha[] = [];
  texto = cortarAberturaMetanarrativa(texto);
  const afirma = afirmaMarcacao(texto);
  const marcou = ferramentas.some((f) => !!fatosDoResultado(f.nome, f.resultado)?.marcouNoCrm) || marcadaEmTurnoAnterior(resultadosDaThread);
  if (afirma && !marcou) {
    falhas.push({ regra: 'marcou_sem_marcar', detalhe: `diz que a consulta está marcada («${afirma}») sem uma marcação (agendar_consulta ou remarcar_consulta com resultado de marcada) neste turno nem em turno anterior desta thread (a consulta que já estivesse no cartão do Kommo ou no vínculo não é consultada: se havia, é alarme falso)` });
  }
  const inventados = horariosInventados(texto, conversaAnterior);
  if (inventados.length > 0) {
    falhas.push({ regra: 'horario_inventado', detalhe: `horário que nenhuma fala nem consulta da agenda trouxe: ${inventados.join(', ')}` });
  }
  return falhas;
}

/** O resultado de cada ferramenta da conversa, na ordem (é o que `marcadaEmTurnoAnterior` lê: a última marcação ou cancelamento decide). */
export function resultadosDeFerramenta(mensagens: BaseMessage[]): string[] {
  return mensagens.filter((m) => m.getType() === 'tool').map((m) => textoDeConteudo(m.content));
}

/** A conversa em falas de texto (paciente, Sofia e resultado de ferramenta): a base de «esse horário já tinha sido dito?». */
export function falasDe(mensagens: BaseMessage[]): string[] {
  return mensagens.map((m) => textoDeConteudo(m.content)).filter((t) => t !== '');
}

/**
 * A resposta lida do checkpoint é a que o paciente recebeu? O grafo grava a `decision` ANTES da saída; a produção ainda passa por `semTravessao`
 * (webhook/salesbot) e por `downgradeEmoji` (PATCH no Kommo) ao entregar — por isso «13h — eu» e «😊» no checkpoint chegam como «13h, eu» e «☺».
 */
export function bateComEnviada(
  textoDoCheckpoint: string,
  enviada: string,
  saida: (texto: string) => string = semTravessao,
): { bate: boolean; via: 'exato' | 'apos-saida' | 'nao-bate' } {
  const alvo = normalizar(enviada);
  if (normalizar(textoDoCheckpoint) === alvo) return { bate: true, via: 'exato' };
  if (normalizar(saida(textoDoCheckpoint)) === alvo) return { bate: true, via: 'apos-saida' };
  return { bate: false, via: 'nao-bate' };
}

const cortar = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

export function montarRelatorio(d: DadosDoRelatorio): Relatorio {
  const nomes = d.nomes;
  const an = (s: string) => anonimizar(s, nomes);
  const conversaAnterior = falasDe(d.conversaAntes).map(an);

  const antes: FerramentaNoRelatorio[] = d.resposta.ferramentasDoTurno.map((f: FerramentaDoTurno) => ({
    nome: f.nome,
    args: anonimizarObjeto(f.args, nomes),
    resultado: cortar(an(f.resultado), 300),
  }));
  const textoBruto = textoEntregue(d.resposta);
  const textoAntigo = an(textoBruto);
  return {
    thread: d.threadId,
    unidade: d.unidade,
    lead: d.leadId,
    checkpoints: { antes: d.resposta.checkpointAntes, doTurno: d.resposta.checkpointDoTurno, daResposta: d.resposta.checkpointDaResposta },
    respostaDe: d.resposta.criadoEm,
    antiga: { texto: textoAntigo, ferramentas: antes, conferencias: conferenciasDe(textoAntigo, d.resposta.ferramentasDoTurno, conversaAnterior, resultadosDeFerramenta(d.conversaAntes)) },
    confereComEnviada: d.enviada !== undefined ? { ...bateComEnviada(textoEntregue(d.resposta), d.enviada, d.saida), enviada: an(d.enviada) } : undefined,
  };
}

const linhaDeFerramenta = (f: FerramentaNoRelatorio) =>
  `  - ${f.nome}(${cortar(JSON.stringify(f.args), 160)})${f.resultado ? ` → ${cortar(f.resultado.replace(/\s+/g, ' '), 140)}` : ''}`;

export function renderTexto(r: Relatorio): string {
  const L: string[] = [];
  L.push(`# voltar no tempo — ${r.unidade} (lead ${r.lead})`);
  L.push(`thread ${r.thread}`);
  L.push(`resposta de ${r.respostaDe}; checkpoint antes ${r.checkpoints.antes}; começo do turno ${r.checkpoints.doTurno}`);
  if (r.confereComEnviada) {
    const via = r.confereComEnviada.via === 'apos-saida' ? ' (depois do tratamento de saída que a produção aplica: travessão e emoji)' : '';
    L.push(`sanidade: a resposta lida do checkpoint ${r.confereComEnviada.bate ? 'BATE' : 'NÃO BATE'} com a que foi enviada ao paciente${via}`);
  }
  L.push('', '## Resposta que a produção entregou', r.antiga.texto || '(sem texto)');
  L.push('ferramentas no turno:', ...(r.antiga.ferramentas.length ? r.antiga.ferramentas.map(linhaDeFerramenta) : ['  (nenhuma)']));
  L.push(`conferências de código (regex de checks.ts) sobre ESSA resposta: ${r.antiga.conferencias.length ? r.antiga.conferencias.map((f) => `${f.regra} (${f.detalhe})`).join('; ') : 'nenhuma falha'}`);
  L.push('', '(só leitura do histórico: nenhum modelo foi chamado — «nenhuma falha» acima descreve a resposta de ONTEM, não prova que o código de hoje não repetiria o erro)');
  return L.join('\n');
}
