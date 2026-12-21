/**
 * O PREPARO DO LOGIN DE TREINAMENTO NA CONTA 2 (a conta de demonstração do CRM). SIMULA por padrão; só `--aplicar` grava; `--desfazer` volta tudo.
 *
 *   node dist/scripts/preparar-treino-conta2.js                       # simula: o que mudaria (antes/depois, sem dado de paciente)
 *   node dist/scripts/preparar-treino-conta2.js --aplicar             # grava (só depois de «demo-hortolandia persona --aplicar»)
 *   node dist/scripts/preparar-treino-conta2.js --desfazer [--aplicar]  # simula o desfazer; com --aplicar, apaga SÓ o que o preparo criou
 *   node dist/scripts/preparar-treino-conta2.js --reavisar [--aplicar]  # só volta os 4 avisos do sino a «não lidos», para a próxima demonstração (sem duplicar)
 *
 * O que ele faz e por quê está em `lib/treino-conta2.ts`. Rode pelo `ops/preparar-treino-conta2-joao.sh` (contêiner AVULSO, nunca dentro do `ddagent_agent`), que também
 * coloca o usuário 20 na conta 2 e na caixa 6.
 */
import { prisma } from '../lib/prisma.js';
import { chamar, contextoDaUnidade, contextoDoAmbiente } from '../mcp-remoto/chatwoot.js';
import { contaDaUnidade, ehUnidadeDemo } from '../lib/chatwoot-unidades.js';
import { recarregarConfigChatwoot } from '../lib/chatwoot-unidades-banco.js';
import type { PortaDaSemente } from '../lib/demo-hortolandia/semente.js';
import { CONTA_DO_TREINO, SLUG_DA_DEMO, prepararTreino } from '../lib/treino-conta2.js';
import { bancoDoTreino, type DbDoTreino } from '../lib/treino-conta2-banco.js';

const argumentos = process.argv.slice(2);
const APLICAR = argumentos.includes('--aplicar');
const DESFAZER = argumentos.includes('--desfazer');
const REAVISAR = argumentos.includes('--reavisar');
const conhecidos = new Set(['--aplicar', '--desfazer', '--reavisar']);
const estranho = argumentos.find((a) => !conhecidos.has(a));

/** A porta do Chatwoot: a conta da unidade de demonstração, pela API; confere a conta antes de qualquer coisa. */
async function portaDoChatwoot(slug: string): Promise<PortaDaSemente> {
  const base = contextoDoAmbiente();
  if (!base) throw new Error('o Chatwoot não está configurado neste servidor');
  const ctx = contextoDaUnidade(base, slug);
  if (!ctx?.conta) throw new Error('a unidade de demonstração não tem token do Chatwoot (CHATWOOT_API_TOKEN_DEMO)');
  if (ctx.conta.conta !== CONTA_DO_TREINO) throw new Error(`recuso: o contexto é da conta ${ctx.conta.conta}, e o preparo só roda na ${CONTA_DO_TREINO}`);
  const o = 'treino-conta2';
  return {
    conta: ctx.conta.conta,
    get: (caminho, query) => chamar(ctx, 'GET', caminho, { query, origem: o }),
    post: (caminho, corpo) => chamar(ctx, 'POST', caminho, { corpo, origem: o }),
    put: (caminho, corpo) => chamar(ctx, 'PUT', caminho, { corpo, origem: o }),
    patch: (caminho, corpo) => chamar(ctx, 'PATCH', caminho, { corpo, origem: o }),
    del: (caminho) => chamar(ctx, 'DELETE', caminho, { origem: o }),
  };
}

async function main(): Promise<void> {
  if (estranho) {
    console.log('uso: preparar-treino-conta2 [--desfazer | --reavisar] [--aplicar]   (sem --aplicar só simula)');
    process.exitCode = 2;
    return;
  }
  console.log(`== ${DESFAZER ? 'DESFAZER' : 'PREPARAR'} · ${APLICAR ? 'APLICANDO' : 'SIMULANDO (nada é gravado; use --aplicar)'} ==`);
  await recarregarConfigChatwoot();
  const demoCarregada = ehUnidadeDemo(SLUG_DA_DEMO) && contaDaUnidade(SLUG_DA_DEMO) === CONTA_DO_TREINO;
  // a unidade na conta 2: pelo slug novo ou, antes da persona, pelo antigo (só para o token do Chatwoot da conta)
  const slugDoToken = demoCarregada ? SLUG_DA_DEMO : 'clinica-demonstracao';
  const chat = await portaDoChatwoot(slugDoToken);
  const r = await prepararTreino(bancoDoTreino(prisma as unknown as DbDoTreino), chat, { aplicar: APLICAR, desfazer: DESFAZER, reavisar: REAVISAR, demoCarregada, dizer: (l) => console.log(l) });
  if (r.bloqueios.length) process.exitCode = APLICAR ? 3 : 0;
}

main()
  .catch((err) => {
    console.error(`ERRO: ${(err as Error).message}`);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
