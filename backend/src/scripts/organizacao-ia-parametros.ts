/**
 * Confere o arquivo de parâmetros da organização do cartão pela IA (ops/organizacao-ia/parametros.json) e gera o SQL que o João roda para
 * carregá-lo em `units.pipeline_intents.organizacao_ia`. NÃO acessa banco, Kommo nem rede: só lê o arquivo e imprime. Escrever em produção é do João.
 *
 *   pnpm exec tsx src/scripts/organizacao-ia-parametros.ts <parametros.json> [--mostrar]
 *
 * Sem `--mostrar`, recusa (saída 2) o que ainda não está `parametros_confirmados: true` ou tem chave faltando/inválida: o SQL só sai para
 * parâmetros que a Dra. Luana respondeu. Com `--mostrar`, só imprime a tabela de valores (para conferir as sugestões).
 */
import { readFileSync } from 'node:fs';
import { CHAVES_DOS_PARAMETROS, UNIDADES_DA_ORGANIZACAO, lerParametros } from '../lib/organizacao-ia-config.js';

const [arquivo, ...flags] = process.argv.slice(2);
if (!arquivo) {
  console.error('uso: tsx src/scripts/organizacao-ia-parametros.ts <parametros.json> [--mostrar]');
  process.exit(1);
}
const mostrar = flags.includes('--mostrar');
const bruto = JSON.parse(readFileSync(arquivo, 'utf8')) as Record<string, Record<string, unknown>>;
let recusou = false;
const sql: string[] = [];

for (const slug of UNIDADES_DA_ORGANIZACAO) {
  const j = bruto[slug];
  console.log(`\n=== ${slug} ===`);
  if (!j || typeof j !== 'object') {
    console.log('  (sem bloco no arquivo)');
    recusou = true;
    continue;
  }
  const { problemas } = lerParametros(j);
  for (const c of CHAVES_DOS_PARAMETROS) console.log(`  ${c.chave.padEnd(30)} ${JSON.stringify(j[c.chave])}`);
  if (problemas.length) {
    console.log(`\n  PROBLEMAS: ${problemas.join('; ')}`);
    recusou = true;
  }
  if (j.parametros_confirmados !== true) {
    console.log('\n  NÃO CONFIRMADO (parametros_confirmados != true): ainda são as sugestões; a automação não roda.');
    recusou = true;
    continue;
  }
  if (!problemas.length) {
    const limpo = Object.fromEntries(CHAVES_DOS_PARAMETROS.map((c) => [c.chave, j[c.chave]]));
    const json = JSON.stringify(limpo);
    sql.push(
      `-- ${slug}\nupdate units set pipeline_intents = coalesce(pipeline_intents, '{}'::jsonb) || jsonb_build_object('organizacao_ia', $json$${json}$json$::jsonb)\nwhere slug = '${slug}';`,
    );
  }
}

if (mostrar) process.exit(0);
if (recusou) {
  console.error('\nRecusado: corrija o arquivo (ou confirme os parâmetros) antes de gerar o SQL. Nada foi gerado.');
  process.exit(2);
}
console.log('\n-- SQL (escrita em produção: só o João roda; vale em até 30 s, sem deploy; a chave seco/ligado é outra coisa: estado-da-chave.sql)');
console.log(`begin;\n${sql.join('\n')}\n-- conferir antes de confirmar: cada update deve dizer UPDATE 1\ncommit;`);
