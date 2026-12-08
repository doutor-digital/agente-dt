/**
 * Casos do banco que só fazem sentido com uma CHAVE POR UNIDADE ligada (ex.: `nao-paciente-tipos`, que nasce desligada e só vale nas pilotas). Quem roda a rodada não precisa
 * lembrar de exportar a variável: o runner liga a chave só na unidade do caso, durante o caso, e desliga ao fim. Contador de casos em andamento por variável, porque o
 * Promptfoo roda casos em paralelo: a variável só volta ao valor de antes quando o último caso que a usava terminou.
 * Vale só no processo da rodada de eval (nunca no servidor).
 * A unidade do caso é ACRESCENTADA ao que a variável já tinha (quem exportou à mão não perde as unidades dele).
 * Com casos em paralelo, as unidades dos casos em andamento ficam ligadas ao mesmo tempo: o caso que testa «o comportamento de sempre» de uma unidade sem a chave
 * deve rodar em série (como `rodarBanco` já faz) ou numa rodada sem `chaves` em paralelo.
 * Um estado GRAVADO na tela (tabela `unit_automacoes`) vence a variável de ambiente (`estadoDaAutomacao`): se a unidade do caso tem linha que não seja «ligado», o caso
 * FALHA com mensagem clara em vez de rodar com o recurso desligado e passar/falhar por motivo confuso.
 */
import { automacaoPorId } from '../lib/automacoes.js';
import { estadoGravado } from '../lib/automacoes-estado.js';

interface Ativa {
  antes: string | undefined;
  usos: number;
  unidades: Set<string>;
}
const ativas = new Map<string, Ativa>();

export async function comChavesDoCaso<T>(caso: { unidade: string; chaves?: readonly string[] }, fn: () => Promise<T>): Promise<T> {
  const variaveis = (caso.chaves ?? []).map((id) => {
    const a = automacaoPorId(id);
    if (!a?.chave) throw new Error(`caso de eval pede a chave «${id}», que não existe no catálogo de automações`);
    const gravado = estadoGravado(caso.unidade, id);
    if (gravado && gravado !== 'ligado') {
      throw new Error(`caso de eval pede a chave «${id}» ligada em «${caso.unidade}», mas a tabela de automações tem «${gravado}» gravado para ela (vence a variável de ambiente) — o caso rodaria com o recurso desligado`);
    }
    return a.chave;
  });
  for (const v of variaveis) {
    const ativa = ativas.get(v) ?? { antes: process.env[v], usos: 0, unidades: new Set<string>() };
    ativa.usos++;
    ativa.unidades.add(caso.unidade);
    ativas.set(v, ativa);
    process.env[v] = [...new Set([...(ativa.antes ? ativa.antes.split(',') : []), ...ativa.unidades])].join(',');
  }
  try {
    return await fn();
  } finally {
    for (const v of variaveis) {
      const ativa = ativas.get(v);
      if (!ativa) continue;
      ativa.usos--;
      if (ativa.usos <= 0) {
        if (ativa.antes === undefined) delete process.env[v];
        else process.env[v] = ativa.antes;
        ativas.delete(v);
      }
    }
  }
}
