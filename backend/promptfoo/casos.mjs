// Testes do Promptfoo = os casos de src/eval/banco.ts + os casos dourados de ~/.vnt-casos (só com VNT_CASOS=1; fora do repositório, que é público) (não existe segundo banco). Filtro igual ao
// `npm run eval`: PF_CASO=<id> e/ou PF_UNIDADE=<slug>.
import { tsImport } from 'tsx/esm/api';

export default async function testes() {
  const { testesDoBanco } = await tsImport('../src/eval/promptfoo-casos.ts', import.meta.url);
  const { BANCO } = await tsImport('../src/eval/banco.ts', import.meta.url);
  const { carregarCasosLocaisSePedido } = await tsImport('../src/eval/voltar-no-tempo/dourado.ts', import.meta.url);
  // o banco fixo + os casos guardados por `voltar-no-tempo` (~/.vnt-casos, fora do repositório) SÓ com VNT_CASOS=1
  return testesDoBanco({ caso: process.env.PF_CASO || undefined, unidade: process.env.PF_UNIDADE || undefined }, [...BANCO, ...carregarCasosLocaisSePedido()]);
}
