/**
 * Casos do banco que só fazem sentido com uma CHAVE POR UNIDADE ligada (ex.: `nao-paciente-tipos`, que nasce desligada e só vale nas pilotas). Quem roda a rodada não precisa
 * lembrar de exportar a variável: o runner liga a chave só na unidade do caso, durante o caso, e desliga ao fim. Contador de casos em andamento por variável, porque o
 * Promptfoo roda casos em paralelo: a variável só volta ao valor de antes quando o último caso que a usava terminou.
 * Vale só no processo da rodada de eval (nunca no servidor). Quem já definiu a variável à mão não é sobrescrito: o valor dele ganha.
 */
import { automacaoPorId } from '../lib/automacoes.js';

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
