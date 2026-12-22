/**
 * Cria no Chatwoot as definições de atributo que a Sofia usa para gravar cidade e idade (contato, e a cópia delas na conversa) e a queixa (conversa), 5 por conta: ver `lib/chatwoot-campos-do-cartao-sofia.ts`.
 * IDEMPOTENTE: só cria o que falta, nunca troca nem apaga o que existe. SIMULA por padrão: só com `--aplicar` grava (é escrita no Chatwoot de produção).
 *
 *   node dist/scripts/definir-campos-do-cartao-sofia.js                       # simula (as unidades do CRM da Sofia: Parauapebas e Trauma)
 *   node dist/scripts/definir-campos-do-cartao-sofia.js --aplicar             # cria o que falta
 *   opções: --unidade=slug (repetível; padrão doutor-hernia-parauapebas e instituto-trauma)
 * Precisa do banco do agente (a lista de unidades e contas) e da internet (a API do Chatwoot): rode pelo `ops/campos-do-cartao-sofia-joao.sh`, que usa um contêiner AVULSO.
 */
import { CAMPOS_DO_CARTAO_DA_SOFIA, definicoesQueFaltam } from '../lib/chatwoot-campos-do-cartao-sofia.js';
import { chamar, contextoDaUnidade, contextoDoAmbiente } from '../mcp-remoto/chatwoot.js';
import { recarregarConfigChatwoot } from '../lib/chatwoot-unidades-banco.js';
import { prisma } from '../lib/prisma.js';

const APLICAR = process.argv.includes('--aplicar');
const PADRAO = ['doutor-hernia-parauapebas', 'instituto-trauma'];
const unidades = process.argv.filter((a) => a.startsWith('--unidade=')).map((a) => a.split('=')[1] ?? '').filter(Boolean);

const chaves = (lista: unknown): Set<string> => new Set((Array.isArray(lista) ? lista : []).map((d: any) => String(d?.attribute_key ?? '')).filter(Boolean));

async function main(): Promise<void> {
  const base = contextoDoAmbiente();
  if (!base) throw new Error('o Chatwoot não está configurado neste servidor');
  // as contas das unidades (Trauma…) vêm do BANCO; só a de Parauapebas é semente. Sem esta releitura este processo novo não conheceria a conta do Trauma.
  await recarregarConfigChatwoot();
  console.log(APLICAR ? 'APLICANDO (cria só o que falta)' : 'SIMULANDO (nada é gravado; use --aplicar)');
  let falhou = false;
  for (const slug of unidades.length ? unidades : PADRAO) {
    const ctx = contextoDaUnidade(base, slug);
    if (!ctx?.conta) {
      console.log(`${slug}: sem conta do Chatwoot configurada — pulo`);
      continue;
    }
    try {
      const contato = chaves(await chamar(ctx, 'GET', 'custom_attribute_definitions', { query: { attribute_model: 'contact_attribute' } }));
      const conversa = chaves(await chamar(ctx, 'GET', 'custom_attribute_definitions', { query: { attribute_model: 'conversation_attribute' } }));
      const faltam = definicoesQueFaltam({ contato, conversa });
      const jaTem = CAMPOS_DO_CARTAO_DA_SOFIA.length - faltam.length;
      console.log(`${slug} (conta ${ctx.conta.conta}): ${jaTem} já existem, ${faltam.length} a criar${faltam.length ? ` (${faltam.map((f) => `${f.attribute_model === 'contact_attribute' ? 'contato' : 'conversa'}:${f.attribute_key}`).join(', ')})` : ''}`);
      if (!APLICAR) continue;
      for (const f of faltam) {
        await chamar(ctx, 'POST', 'custom_attribute_definitions', { corpo: f });
        console.log(`  criado ${f.attribute_model === 'contact_attribute' ? 'contato' : 'conversa'}:${f.attribute_key}`);
      }
    } catch (err) {
      falhou = true;
      console.error(`${slug}: FALHOU — ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (falhou) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
