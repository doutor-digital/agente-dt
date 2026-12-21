/**
 * O PREPARO DO LOGIN DE TREINAMENTO NA CONTA 2 (a conta de demonstração do CRM). SIMULA por padrão; só `--aplicar` grava; `--desfazer` volta tudo.
 *
 *   node dist/scripts/preparar-treino-conta2.js                       # simula: o que mudaria (antes/depois, sem dado de paciente)
 *   node dist/scripts/preparar-treino-conta2.js --aplicar             # grava (só depois de «demo-hortolandia persona --aplicar»)
 *   node dist/scripts/preparar-treino-conta2.js --desfazer [--aplicar]  # simula o desfazer; com --aplicar, apaga SÓ o que o preparo criou
 *
 * O que ele faz e por quê está em `lib/treino-conta2.ts`. Rode pelo `ops/preparar-treino-conta2-joao.sh` (contêiner AVULSO, nunca dentro do `ddagent_agent`), que também
 * coloca o usuário 20 na conta 2 e na caixa 6.
 */
import { prisma } from '../lib/prisma.js';
import { chamar, contextoDaUnidade, contextoDoAmbiente } from '../mcp-remoto/chatwoot.js';
import { contaDaUnidade, ehUnidadeDemo } from '../lib/chatwoot-unidades.js';
import { recarregarConfigChatwoot } from '../lib/chatwoot-unidades-banco.js';
import type { PortaDaSemente } from '../lib/demo-hortolandia/semente.js';
import { CONTA_DO_TREINO, PREFIXO_DA_CHAVE, SLUG_DA_DEMO, prepararTreino, type BancoDoTreino } from '../lib/treino-conta2.js';

const argumentos = process.argv.slice(2);
const APLICAR = argumentos.includes('--aplicar');
const DESFAZER = argumentos.includes('--desfazer');
const conhecidos = new Set(['--aplicar', '--desfazer']);
const estranho = argumentos.find((a) => !conhecidos.has(a));

/** O banco do agente: leitura e escrita só nas linhas do preparo (unidade de demonstração, a chave do 📅, os avisos `treino:` da conta 2). */
function bancoDoAgente(): BancoDoTreino {
  return {
    async unidade(slugs) {
      for (const slug of slugs) {
        const u = await prisma.unit.findUnique({ where: { slug }, select: { id: true, slug: true, isActive: true } });
        if (u) return { id: u.id, slug: u.slug, ativa: u.isActive };
      }
      return null;
    },
    async definirAtiva(unitId, ativa) {
      await prisma.unit.update({ where: { id: unitId }, data: { isActive: ativa } });
    },
    async estadoDaAutomacao(unitId, automacao) {
      const l = await prisma.unitAutomacao.findUnique({ where: { unitId_automacao: { unitId, automacao } }, select: { estado: true, atualizadoPor: true } });
      return l ? { estado: l.estado, atualizadoPor: l.atualizadoPor } : null;
    },
    async gravarEstado(unitId, automacao, estado, por) {
      await prisma.unitAutomacao.create({ data: { unitId, automacao, estado, atualizadoPor: por } });
    },
    async apagarEstado(unitId, automacao) {
      await prisma.unitAutomacao.delete({ where: { unitId_automacao: { unitId, automacao } } });
    },
    contarAvisos: (conta) => prisma.crmAviso.count({ where: { contaId: conta, chave: { startsWith: PREFIXO_DA_CHAVE } } }),
    async criarAvisos(conta, avisos) {
      const r = await prisma.crmAviso.createMany({
        data: avisos.map((a) => ({
          contaId: conta, caixaId: a.caixaId, conversaId: a.conversaId, atribuidoId: null, tipo: a.tipo, grupo: a.grupo, alcance: a.alcance, urgente: a.urgente,
          titulo: a.titulo, texto: a.texto, contatoNome: a.contatoNome, chave: a.chave, ocorridoEm: a.ocorridoEm,
        })),
        skipDuplicates: true,
      });
      return r.count;
    },
    async apagarAvisos(conta) {
      return (await prisma.crmAviso.deleteMany({ where: { contaId: conta, chave: { startsWith: PREFIXO_DA_CHAVE } } })).count;
    },
  };
}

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
    console.log('uso: preparar-treino-conta2 [--desfazer] [--aplicar]   (sem --aplicar só simula)');
    process.exitCode = 2;
    return;
  }
  console.log(`== ${DESFAZER ? 'DESFAZER' : 'PREPARAR'} · ${APLICAR ? 'APLICANDO' : 'SIMULANDO (nada é gravado; use --aplicar)'} ==`);
  await recarregarConfigChatwoot();
  const demoCarregada = ehUnidadeDemo(SLUG_DA_DEMO) && contaDaUnidade(SLUG_DA_DEMO) === CONTA_DO_TREINO;
  // a unidade na conta 2: pelo slug novo ou, antes da persona, pelo antigo (só para o token do Chatwoot da conta)
  const slugDoToken = demoCarregada ? SLUG_DA_DEMO : 'clinica-demonstracao';
  const chat = await portaDoChatwoot(slugDoToken);
  const r = await prepararTreino(bancoDoAgente(), chat, { aplicar: APLICAR, desfazer: DESFAZER, demoCarregada, dizer: (l) => console.log(l) });
  if (r.bloqueios.length) process.exitCode = APLICAR ? 3 : 0;
}

main()
  .catch((err) => {
    console.error(`ERRO: ${(err as Error).message}`);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
