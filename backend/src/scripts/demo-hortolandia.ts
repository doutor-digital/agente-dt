/**
 * A CLÍNICA DE DEMONSTRAÇÃO «Doutor Hérnia Hortolândia» (17/12/2026): persona, base de conhecimento, pacientes inventados no funil. SIMULA por padrão; só `--aplicar` grava.
 *
 *   node dist/scripts/demo-hortolandia.js persona   [--aplicar] [--instancia=NOME] [--questionario=CAMINHO] [--molde=CAMINHO]
 *       Renomeia a unidade `clinica-demonstracao` → `demo-hortolandia` (nome para a equipe «… (demonstração)»), grava a persona e as fontes da Sofia, o roteiro de venda (tabela única
 *       R$ 350 / R$ 250 com sinal de R$ 50), a franquia DE MENTIRA, a chave `demo: true`, troca a caixa 6 de «cloud» para «evolution» (com o nome da instância), liga a Sofia/régua/agenda e
 *       grava a base de conhecimento (RAG). Repetir é seguro. Antes de gravar confere que a configuração final VALE (senão o servidor descartaria a unidade).
 *   node dist/scripts/demo-hortolandia.js semente   [--aplicar] [--hoje=AAAA-MM-DD] [--limite=N]
 *       Povoa a conta 2 com ~25 pacientes inventados (sem telefone) espalhados pelo funil. RODE ANTES de ligar a Evolution na caixa 6 (ver `lib/demo-hortolandia/semente.ts`).
 *       Rodar de novo (ex.: domingo à noite) reancora as datas da agenda sem duplicar nada.
 *   node dist/scripts/demo-hortolandia.js webhook   [--aplicar] [--instancia=NOME] [--limpar]
 *       Depois de criar a instância na Evolution: confere o `webhook_url` da caixa 6 (a Evolution reaproveita a caixa de mesmo nome e pode não gravá-lo) e, se vazio, grava
 *       https://evolution.doutordigitalconsultoria.com/chatwoot/webhook/<instância>. Nunca troca um já preenchido com outro endereço. `--limpar --aplicar` apaga o campo (o desfazer).
 *   node dist/scripts/demo-hortolandia.js desfazer  [--aplicar]
 *       Apaga SÓ os contatos `demo-semente-NN` com o atributo `demo_semente` (e as conversas deles).
 *
 * Precisa do banco do agente e, para semente/desfazer, do Chatwoot (CHATWOOT_URL, CHATWOOT_API_TOKEN_DEMO): rode pelo `ops/demo-hortolandia-joao.sh`, que usa um contêiner AVULSO
 * (nunca dentro do `ddagent_agent`). A semente só aceita a conta 2 e só mexe no que tem a marca `demo_semente`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { createKnowledge } from '../services/knowledge.service.js';
import { chamar, contextoDaUnidade, contextoDoAmbiente } from '../mcp-remoto/chatwoot.js';
import { contaDaUnidade, ehUnidadeDemo, problemasDaConfig, type LinhaDoBanco } from '../lib/chatwoot-unidades.js';
import { recarregarConfigChatwoot } from '../lib/chatwoot-unidades-banco.js';
import { atualizacaoDoCrm, CAIXA_DA_DEMO, CONTA_DA_DEMO, configDepoisDaAtualizacao, INSTANCIA_PADRAO, lerQuestionarioDaDemo, planoDaPersona, SLUG_ANTIGO_DA_DEMO, SLUG_DA_DEMO } from '../lib/demo-hortolandia/persona.js';
import { desfazer, semear, type PortaDaSemente } from '../lib/demo-hortolandia/semente.js';
import { conferirWebhookDaCaixa } from '../lib/demo-hortolandia/webhook.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ_DO_REPO = resolve(AQUI, '../../..');
const [comando, ...resto] = process.argv.slice(2);
const APLICAR = resto.includes('--aplicar');
const opcao = (nome: string): string | undefined => resto.find((a) => a.startsWith(`--${nome}=`))?.slice(nome.length + 3);

const dizer = (l: string): void => console.log(l);

async function persona(): Promise<void> {
  const instancia = opcao('instancia') ?? INSTANCIA_PADRAO;
  if (!/^[a-z0-9][a-z0-9-]{2,60}$/.test(instancia)) throw new Error(`nome de instância inválido (${instancia}): minúsculas, dígitos e hífen`);
  // a imagem do serviço só leva `backend/`: o questionário e o molde vêm de fora (`--questionario=` e `--molde=`, que o `ops/demo-hortolandia-joao.sh` monta); no repositório valem os caminhos de sempre
  const caminho = opcao('questionario') ?? join(RAIZ_DO_REPO, 'ops/kit-unidade/unidades/demo-hortolandia.yaml');
  const moldeCaminho = opcao('molde') ?? join(RAIZ_DO_REPO, 'ops/kit-unidade/molde-sofia/bloco-conversa.md');
  if (!existsSync(caminho)) throw new Error(`não achei o questionário em ${caminho} (passe --questionario=)`);
  if (!existsSync(moldeCaminho)) throw new Error(`não achei o molde da Sofia em ${moldeCaminho} (passe --molde=): sem ele o roteiro de venda não seria gravado`);
  const q = lerQuestionarioDaDemo(caminho);
  const plano = planoDaPersona(q, readFileSync(moldeCaminho, 'utf8'), instancia);
  for (const a of plano.avisos) dizer(`aviso: ${a}`);

  // a unidade: pelo slug novo ou, na primeira vez, pelo antigo (e só se ela mora na conta 2: nunca renomeia outra)
  const unit = (await prisma.unit.findUnique({ where: { slug: SLUG_DA_DEMO } })) ?? (await prisma.unit.findUnique({ where: { slug: SLUG_ANTIGO_DA_DEMO } }));
  if (!unit) throw new Error(`não achei a unidade «${SLUG_ANTIGO_DA_DEMO}» nem «${SLUG_DA_DEMO}»`);
  const cw = await prisma.unitChatwoot.findUnique({ where: { unitId: unit.id }, include: { caixas: true, unit: { select: { slug: true } } } });
  if (!cw) throw new Error('a unidade não tem linha em unit_chatwoot');
  if (cw.contaId !== CONTA_DA_DEMO) throw new Error(`recuso: a unidade está na conta ${String(cw.contaId)} e a demonstração é a conta ${CONTA_DA_DEMO}`);
  if (!cw.caixas.some((c) => c.caixaId === CAIXA_DA_DEMO)) throw new Error(`a unidade não tem a caixa ${CAIXA_DA_DEMO}`);
  const outraComEsteSlug = unit.slug !== SLUG_DA_DEMO ? await prisma.unit.findUnique({ where: { slug: SLUG_DA_DEMO }, select: { id: true } }) : null;
  if (outraComEsteSlug) throw new Error(`já existe outra unidade com o slug ${SLUG_DA_DEMO}`);

  // a configuração que o servidor vai carregar DEPOIS da atualização (a linha REAL do banco com `atualizacaoDoCrm` por cima): tem de VALER, senão a unidade seria descartada em silêncio
  const final = configDepoisDaAtualizacao(cw as unknown as LinhaDoBanco, plano);
  const problemas = problemasDaConfig(final);
  if (problemas.length) throw new Error(`a configuração final não valeria: ${problemas.join('; ')}`);
  const atualizacao = atualizacaoDoCrm(plano);

  dizer(APLICAR ? '== APLICANDO ==' : '== SIMULANDO (nada é gravado; use --aplicar) ==');
  const campos = Object.entries(plano.unidade).filter(([k]) => k !== 'spineToken');
  dizer(`unidade ${unit.slug} → ${SLUG_DA_DEMO}; campos de units que mudariam:`);
  // A SAÍDA DESTA SIMULAÇÃO É O ÚNICO REGISTRO DOS VALORES ANTIGOS (a gravação é irreversível): o valor ANTIGO sai INTEIRO, sem cortar (o roteiro da Sofia tem milhares de caracteres);
  // o valor novo é o do plano e pode ser resumido. Nenhum segredo passa por aqui: `spineToken` fica de fora e `units` não guarda mais token no que o plano troca.
  for (const [k, v] of campos) {
    const atual = (unit as unknown as Record<string, unknown>)[k];
    if (JSON.stringify(atual) === JSON.stringify(v)) continue;
    const texto = typeof v === 'string' && v.length > 90 ? `${v.slice(0, 90)}… (${v.length} caracteres)` : JSON.stringify(v);
    dizer(`  - ${k}  [ANTES, inteiro]: ${JSON.stringify(atual)}`);
    dizer(`      ${k}  [DEPOIS]: ${texto}`);
  }
  dizer('  - spineToken: (texto qualquer de mentira; a franquia de verdade nunca é chamada)');
  dizer(`unit_chatwoot.dados_modelos [ANTES, inteiro]: ${JSON.stringify(cw.dadosModelos)}`);
  dizer(`unit_chatwoot.dados_modelos [DEPOIS]: ${JSON.stringify(plano.dadosModelos)}`);
  dizer(`unit_chatwoot.slug/conta/subdomínio/prefixo [ANTES]: ${JSON.stringify({ slug: unit.slug, contaId: cw.contaId, subdominio: cw.subdominio, prefixoModelos: cw.prefixoModelos, envSufixo: cw.envSufixo })}`);
  const caixaAtual = cw.caixas.find((c) => c.caixaId === CAIXA_DA_DEMO)!;
  dizer(`caixa ${CAIXA_DA_DEMO} [ANTES, inteira]: ${JSON.stringify(caixaAtual)}`);
  dizer(`caixa ${CAIXA_DA_DEMO} [DEPOIS]: ${JSON.stringify({ tipo: plano.caixa.tipo, instanciaEvolution: plano.caixa.instanciaEvolution })} (e sem Kapso/WABA/prefixo/automações/sofia_so_equipe)`);
  // o que é de clínica de verdade na linha e o plano ZERA (aparece aqui para ficar no registro desta simulação)
  const zera = [
    ['unit_chatwoot.kapso_phone_number_id', cw.kapsoPhoneNumberId],
    ['unit_chatwoot.waba_id', cw.wabaId],
    [`caixa ${CAIXA_DA_DEMO}.kapso_phone_number_id`, caixaAtual.kapsoPhoneNumberId],
    [`caixa ${CAIXA_DA_DEMO}.waba_id`, caixaAtual.wabaId],
    [`caixa ${CAIXA_DA_DEMO}.prefixo_modelos`, caixaAtual.prefixoModelos],
    [`caixa ${CAIXA_DA_DEMO}.automacoes`, caixaAtual.automacoes],
    [`caixa ${CAIXA_DA_DEMO}.sofia_so_equipe`, caixaAtual.sofiaSoEquipe ? true : null],
  ] as const;
  for (const [campo, valor] of zera) if (valor !== null && valor !== undefined) dizer(`  - ZERA ${campo}: ${JSON.stringify(valor)} → null`);
  const estadosAntigos = await prisma.unitAutomacao.findMany({ where: { unitId: unit.id }, select: { automacao: true, estado: true } });
  dizer(`automações [ANTES]: ${estadosAntigos.map((a) => `${a.automacao}=${a.estado}`).join(', ') || '(nenhuma)'}`);
  dizer(`automações [DEPOIS]: ${Object.entries(plano.automacoes).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  const jaTem = await prisma.knowledgeBaseEntry.findMany({ where: { unitId: unit.id }, select: { question: true } });
  const tem = new Set(jaTem.map((e) => e.question));
  const novas = plano.base.filter((b) => !tem.has(b.pergunta));
  dizer(`base de conhecimento: ${plano.base.length} perguntas (${novas.length} novas, ${plano.base.length - novas.length} já gravadas)`);
  if (!APLICAR) return;

  // a base primeiro (precisa de rede para os vetores): se a OpenAI falhar, nada do resto foi gravado
  for (const b of novas) await createKnowledge({ id: unit.id, openaiApiKey: unit.openaiApiKey }, { question: b.pergunta, answer: b.resposta });
  await prisma.$transaction(async (tx) => {
    await tx.unit.update({ where: { id: unit.id }, data: plano.unidade as never });
    await tx.unitChatwoot.update({ where: { unitId: unit.id }, data: { ...atualizacao.unitChatwoot, dadosModelos: atualizacao.unitChatwoot.dadosModelos as never, atualizadoPor: 'demo-hortolandia' } });
    await tx.unitChatwootCaixa.update({ where: { caixaId: CAIXA_DA_DEMO }, data: { ...atualizacao.caixa, automacoes: Prisma.DbNull } });
    for (const [automacao, estado] of Object.entries(plano.automacoes)) {
      await tx.unitAutomacao.upsert({ where: { unitId_automacao: { unitId: unit.id, automacao } }, update: { estado, atualizadoPor: 'demo-hortolandia' }, create: { unitId: unit.id, automacao, estado, atualizadoPor: 'demo-hortolandia' } });
    }
  });
  dizer(`feito. O servidor relê a configuração em até ~60 s. Instância do Evolution esperada: «${plano.caixa.instanciaEvolution}».`);
  dizer(`PRÓXIMO: conferir/gravar o webhook da caixa ${CAIXA_DA_DEMO} (https://evolution.doutordigitalconsultoria.com/chatwoot/webhook/${plano.caixa.instanciaEvolution}) depois de criar a instância: a Evolution reaproveita a caixa de mesmo nome e pode não gravá-lo.`);
}

/** A porta da semente: Chatwoot da conta da unidade de demonstração, pela API; confere a conta antes de qualquer coisa. */
async function portaDaSemente(): Promise<PortaDaSemente> {
  await recarregarConfigChatwoot();
  if (!ehUnidadeDemo(SLUG_DA_DEMO)) throw new Error(`recuso: a unidade ${SLUG_DA_DEMO} não está carregada com a chave demo: true (rode antes «persona --aplicar» e espere ~1 min)`);
  if (contaDaUnidade(SLUG_DA_DEMO) !== CONTA_DA_DEMO) throw new Error(`recuso: a unidade ${SLUG_DA_DEMO} não está na conta ${CONTA_DA_DEMO}`);
  const base = contextoDoAmbiente();
  if (!base) throw new Error('o Chatwoot não está configurado neste servidor');
  const ctx = contextoDaUnidade(base, SLUG_DA_DEMO);
  if (!ctx?.conta) throw new Error('a unidade de demonstração não tem token do Chatwoot (CHATWOOT_API_TOKEN_DEMO)');
  if (ctx.conta.conta !== CONTA_DA_DEMO) throw new Error(`recuso: o contexto é da conta ${ctx.conta.conta}, e a semente só roda na ${CONTA_DA_DEMO}`);
  return {
    conta: ctx.conta.conta,
    get: (caminho, query) => chamar(ctx, 'GET', caminho, { query, origem: 'demo-semente' }),
    post: (caminho, corpo) => chamar(ctx, 'POST', caminho, { corpo, origem: 'demo-semente' }),
    put: (caminho, corpo) => chamar(ctx, 'PUT', caminho, { corpo, origem: 'demo-semente' }),
    del: (caminho) => chamar(ctx, 'DELETE', caminho, { origem: 'demo-semente' }),
    patch: (caminho, corpo) => chamar(ctx, 'PATCH', caminho, { corpo, origem: 'demo-semente' }),
  };
}

async function main(): Promise<void> {
  if (comando === 'persona') return persona();
  if (comando === 'semente') {
    dizer(APLICAR ? '== APLICANDO ==' : '== SIMULANDO (nada é gravado; use --aplicar) ==');
    const limite = opcao('limite') ? Number(opcao('limite')) : undefined;
    await semear(await portaDaSemente(), { aplicar: APLICAR, hoje: opcao('hoje'), limite, dizer });
    return;
  }
  if (comando === 'desfazer') {
    dizer(APLICAR ? '== APLICANDO ==' : '== SIMULANDO (nada é apagado; use --aplicar) ==');
    await desfazer(await portaDaSemente(), { aplicar: APLICAR, dizer });
    return;
  }
  if (comando === 'webhook') {
    dizer(APLICAR ? '== APLICANDO ==' : '== SIMULANDO (nada é gravado; use --aplicar) ==');
    const r = await conferirWebhookDaCaixa(await portaDaSemente(), { instancia: opcao('instancia') ?? INSTANCIA_PADRAO, aplicar: APLICAR, limpar: resto.includes('--limpar') });
    dizer(`webhook da caixa ${CAIXA_DA_DEMO}: ${r.acao} (atual: ${r.atual ?? '(vazio)'}; esperado: ${r.esperado})`);
    if (r.acao === 'diferente') {
      dizer('RECUSO trocar um webhook que já está preenchido com outro endereço: confira a instância (--instancia=) ou limpe com --limpar --aplicar.');
      process.exitCode = 3;
    }
    return;
  }
  console.log('uso: demo-hortolandia <persona|semente|desfazer|webhook> [--aplicar] [--instancia=NOME] [--hoje=AAAA-MM-DD] [--limite=N]');
  process.exitCode = 2;
}

main()
  .catch((err) => {
    console.error(`ERRO: ${(err as Error).message}`);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
