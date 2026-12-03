import type { BaseMessage } from '@langchain/core/messages';

import { semTravessao } from '../../lib/sem-travessao.js';
import { afirmaMarcacao, horariosInventados, normalizar, type Falha } from '../checks.js';
import { anonimizar, anonimizarObjeto } from './anonimizar.js';
import { textoDeConteudo, textoEntregue, type FerramentaDoTurno, type RespostaDaThread } from './historico.js';
import type { ChamadaRepetida, ResultadoDaRepeticao } from './repetir.js';

/**
 * O relatório do `voltar-no-tempo`: resposta antiga, resposta nova, ferramentas antes × depois e a diferença.
 * Tudo que sai daqui já passou por `anonimizar` — fala de paciente não vai para log nem para arquivo sem isso.
 */

export interface DadosDoRelatorio {
  threadId: string;
  unidade: string;
  leadId: string;
  resposta: RespostaDaThread;
  desde: 'turno' | 'resposta';
  /** A conversa inteira antes da resposta (mensagens do checkpoint) — onde se procura o horário que «já tinha sido dito». */
  conversaAntes: BaseMessage[];
  nomes: string[];
  nova?: ResultadoDaRepeticao;
  modelo?: string;
  /** O texto que o paciente de fato recebeu (passo «📤 PATCH Resposta IA» do rastro), se informado. */
  enviada?: string;
  /** O tratamento de saída da produção entre o grafo e o paciente (`semTravessao`, `downgradeEmoji`…). Padrão: só `semTravessao`. */
  saida?: (texto: string) => string;
}

export interface FerramentaNoRelatorio {
  nome: string;
  args: Record<string, unknown>;
  resultado: string;
  origem?: ChamadaRepetida['origem'];
}

export interface Relatorio {
  thread: string;
  unidade: string;
  lead: string;
  checkpoints: { antes: string; doTurno: string; daResposta: string };
  respostaDe: string;
  desde: 'turno' | 'resposta';
  modelo?: string;
  antiga: { texto: string; ferramentas: FerramentaNoRelatorio[]; conferencias: Falha[] };
  nova?: { texto: string; ferramentas: FerramentaNoRelatorio[]; conferencias: Falha[]; voltas: number; parou: string; threadDaRepeticao: string };
  diferenca?: Diferenca;
  /** A resposta antiga reproduzida a partir do checkpoint bate com a que foi enviada? (a sanidade do replay) */
  confereComEnviada?: { bate: boolean; via: 'exato' | 'apos-saida' | 'nao-bate'; enviada: string };
}

export interface Diferenca {
  iguais: boolean;
  /** 0..1 — fração de palavras em comum (Jaccard). */
  semelhanca: number;
  soNaAntiga: string[];
  soNaNova: string[];
  ferramentasSoAntes: string[];
  ferramentasSoDepois: string[];
}

const palavras = (t: string) => normalizar(t).split(/[^\p{L}\p{N}:]+/u).filter((p) => p.length > 1);

export function diferenca(antigaTxt: string, novaTxt: string, antes: string[], depois: string[]): Diferenca {
  const a = new Set(palavras(antigaTxt));
  const b = new Set(palavras(novaTxt));
  const comum = [...a].filter((x) => b.has(x)).length;
  const uniao = new Set([...a, ...b]).size;
  const sem = (xs: string[], ys: string[]) => {
    const r = [...ys];
    return xs.filter((x) => {
      const i = r.indexOf(x);
      if (i >= 0) {
        r.splice(i, 1);
        return false;
      }
      return true;
    });
  };
  return {
    iguais: palavras(antigaTxt).join(' ') === palavras(novaTxt).join(' ') && sem(antes, depois).length === 0 && sem(depois, antes).length === 0,
    semelhanca: uniao === 0 ? 1 : Math.round((comum / uniao) * 100) / 100,
    soNaAntiga: [...a].filter((x) => !b.has(x)),
    soNaNova: [...b].filter((x) => !a.has(x)),
    ferramentasSoAntes: sem(antes, depois),
    ferramentasSoDepois: sem(depois, antes),
  };
}

/** As conferências de código (checks.ts) sobre UMA resposta: «marcou sem marcar» e «horário que ninguém disse». Sem IA. */
export function conferenciasDe(texto: string, nomesDasFerramentas: string[], conversaAnterior: string[]): Falha[] {
  const falhas: Falha[] = [];
  const afirma = afirmaMarcacao(texto);
  if (afirma && !nomesDasFerramentas.includes('agendar_consulta')) {
    falhas.push({ regra: 'marcou_sem_marcar', detalhe: `diz que a consulta está marcada («${afirma}») sem chamar agendar_consulta` });
  }
  const inventados = horariosInventados(texto, conversaAnterior);
  if (inventados.length > 0) {
    falhas.push({ regra: 'horario_inventado', detalhe: `horário que nenhuma fala nem consulta da agenda trouxe: ${inventados.join(', ')}` });
  }
  return falhas;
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
  const textoAntigo = an(textoEntregue(d.resposta));
  const antiga = {
    texto: textoAntigo,
    ferramentas: antes,
    conferencias: conferenciasDe(textoAntigo, antes.map((f) => f.nome), conversaAnterior),
  };

  let nova: Relatorio['nova'];
  if (d.nova) {
    const depois: FerramentaNoRelatorio[] = d.nova.chamadas.map((c) => ({
      nome: c.nome,
      args: anonimizarObjeto(c.args, nomes),
      resultado: cortar(an(c.resultado), 300),
      origem: c.origem,
    }));
    const textoNovo = an(d.nova.texto);
    // `--desde resposta` começa DEPOIS das ferramentas do turno original: elas já rodaram e contam para as conferências e para o antes × depois
    const jaFeitas = d.desde === 'resposta' ? antes.map((f) => f.nome) : [];
    const nomesDepois = [...jaFeitas, ...depois.map((f) => f.nome)];
    nova = {
      texto: textoNovo,
      ferramentas: depois,
      // o que a agenda emulada devolveu conta como «horário que veio da agenda»
      conferencias: conferenciasDe(textoNovo, nomesDepois, [...conversaAnterior, ...depois.map((f) => f.resultado)]),
      voltas: d.nova.voltas,
      parou: d.nova.parou,
      threadDaRepeticao: d.nova.threadDaRepeticao,
    };
  }

  return {
    thread: d.threadId,
    unidade: d.unidade,
    lead: d.leadId,
    checkpoints: { antes: d.resposta.checkpointAntes, doTurno: d.resposta.checkpointDoTurno, daResposta: d.resposta.checkpointDaResposta },
    respostaDe: d.resposta.criadoEm,
    desde: d.desde,
    modelo: d.modelo,
    antiga,
    nova,
    diferenca: nova
      ? diferenca(antiga.texto, nova.texto, antes.map((f) => f.nome), [...(d.desde === 'resposta' ? antes.map((f) => f.nome) : []), ...nova.ferramentas.map((f) => f.nome)])
      : undefined,
    confereComEnviada: d.enviada !== undefined ? { ...bateComEnviada(textoEntregue(d.resposta), d.enviada, d.saida), enviada: an(d.enviada) } : undefined,
  };
}

const linhaDeFerramenta = (f: FerramentaNoRelatorio) =>
  `  - ${f.nome}(${cortar(JSON.stringify(f.args), 160)})${f.origem ? ` [${f.origem}]` : ''}${f.resultado ? ` → ${cortar(f.resultado.replace(/\s+/g, ' '), 140)}` : ''}`;

export function renderTexto(r: Relatorio): string {
  const L: string[] = [];
  L.push(`# voltar no tempo — ${r.unidade} (lead ${r.lead})`);
  L.push(`thread ${r.thread}`);
  L.push(`resposta de ${r.respostaDe}; checkpoint antes ${r.checkpoints.antes}; começo do turno ${r.checkpoints.doTurno}; repetido ${r.desde === 'turno' ? 'desde o começo do turno' : 'desde logo antes da resposta'}`);
  if (r.confereComEnviada) {
    const via = r.confereComEnviada.via === 'apos-saida' ? ' (depois do tratamento de saída que a produção aplica: travessão e emoji)' : '';
    L.push(`sanidade: a resposta lida do checkpoint ${r.confereComEnviada.bate ? 'BATE' : 'NÃO BATE'} com a que foi enviada ao paciente${via}`);
  }
  L.push('', '## Resposta antiga', r.antiga.texto || '(sem texto)');
  L.push('ferramentas no turno:', ...(r.antiga.ferramentas.length ? r.antiga.ferramentas.map(linhaDeFerramenta) : ['  (nenhuma)']));
  L.push(`conferências do código de hoje: ${r.antiga.conferencias.length ? r.antiga.conferencias.map((f) => `${f.regra} (${f.detalhe})`).join('; ') : 'nenhuma falha'}`);
  if (r.nova) {
    L.push('', `## Resposta nova (${r.modelo ?? 'modelo'}; ${r.nova.voltas} volta(s) de ferramenta; parou: ${r.nova.parou})`, r.nova.texto || '(sem texto)');
    L.push('ferramentas:', ...(r.nova.ferramentas.length ? r.nova.ferramentas.map(linhaDeFerramenta) : ['  (nenhuma)']));
    L.push(`conferências: ${r.nova.conferencias.length ? r.nova.conferencias.map((f) => `${f.regra} (${f.detalhe})`).join('; ') : 'nenhuma falha'}`);
    const semDado = r.nova.ferramentas.filter((f) => f.origem === 'sem-dado').length;
    if (semDado > 0) {
      L.push(`ATENÇÃO: ${semDado} leitura(s) de agenda/cadastro sem dado gravado — o modelo não pôde ver essa informação; um «vou conferir» aqui NÃO prova que o erro foi corrigido.`);
    }
  }
  if (r.diferenca) {
    const d = r.diferenca;
    L.push('', '## Diferença', `${d.iguais ? 'iguais' : 'diferentes'}; semelhança de palavras ${d.semelhanca}`);
    if (d.ferramentasSoAntes.length) L.push(`ferramentas só antes: ${d.ferramentasSoAntes.join(', ')}`);
    if (d.ferramentasSoDepois.length) L.push(`ferramentas só depois: ${d.ferramentasSoDepois.join(', ')}`);
  } else {
    L.push('', '(sem reexecução do modelo: só a leitura do histórico e as conferências do código de hoje sobre a resposta antiga)');
  }
  return L.join('\n');
}
