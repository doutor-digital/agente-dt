import { readFileSync } from 'node:fs';

import { ID_VALIDO, MOTIVOS, casoDouradoDe, salvarCaso, type Motivo } from './voltar-no-tempo/dourado.js';
import { saverDeDump, saverPostgresSomenteLeitura, sqlDeExportacao, exigirBancoSomenteLeitura, type DumpDaThread, type SaverSomenteLeitura } from './voltar-no-tempo/fonte.js';
import { HOSTS_DE_IA, instalarGuardaDeRede } from './voltar-no-tempo/guarda-de-rede.js';
import { anonimizar, nomesDaConversa } from './voltar-no-tempo/anonimizar.js';
import { escolherResposta, listarHistorico, respostasDaThread, threadIdDe, unidadeDaThread } from './voltar-no-tempo/historico.js';
import { montarRelatorio, renderTexto } from './voltar-no-tempo/relatorio.js';
import { gravadasDe, repetirTurno, type ResultadoDaRepeticao } from './voltar-no-tempo/repetir.js';

/**
 * `pnpm exec tsx src/eval/voltar-no-tempo.ts` (dentro de backend/, Node 22) — volta no tempo numa conversa da Sofia que deu reclamação.
 *
 * Lê o histórico de checkpoints da thread (SOMENTE LEITURA), acha o checkpoint logo antes da resposta escolhida e a repete com o código de hoje
 * num grafo à parte (MemorySaver). Nenhuma ferramenta executa; nada é enviado; o checkpoint real não é tocado. Ver `voltar-no-tempo/LEIAME.md`.
 *
 *   --thread <id> | --unidade <slug> --lead <id>   qual conversa
 *   --dump <arquivo.json>                          lê a thread de um dump (ssh+psql de leitura); sem isto, lê o Postgres (VNT_DATABASE_URL ou DATABASE_URL)
 *   --exportar-sql                                 imprime o SQL de exportação da thread (para o vps-ler-banco.sh) e sai
 *   --listar                                       lista as respostas da thread e sai
 *   --resposta <n>                                 a n-ésima resposta a partir do fim (padrão 1 = a última)
 *   --em <data ISO>                                a resposta mais próxima desta data (em vez de --resposta)
 *   --desde turno|resposta                         repete desde o começo do turno (o modelo decide as ferramentas de novo; padrão) ou desde logo antes da resposta
 *   --sem-modelo                                   só lê o histórico e roda as conferências de código de hoje sobre a resposta antiga (sem chave, sem banco)
 *   --modelo <nome> --provedor openai|anthropic    o modelo da re-execução (padrão: SIM_MODELO_SOFIA ou gpt-4o-mini, openai)
 *   --enviada-arquivo <txt>                        o texto que o paciente recebeu (passo «📤 PATCH Resposta IA»): confere com o do checkpoint
 *   --sobrescrever                                 deixa --salvar-caso regravar um caso que já existe (o padrão recusa: o arquivo pode ter sido revisado à mão)
 *   --salvar-caso --motivo marcou-sem-marcar|horario-inventado|outro --porque "…" [--nao-contem "trecho"]… [--contem "trecho"]…
 *   --json                                         relatório em JSON
 */

const argv = process.argv.slice(2);
const opt = (nome: string): string | undefined => {
  const i = argv.indexOf(`--${nome}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const todos = (nome: string): string[] => argv.flatMap((a, i) => (a === `--${nome}` && argv[i + 1] ? [argv[i + 1]] : []));
const flag = (nome: string) => argv.includes(`--${nome}`);

function sair(msg: string, codigo = 2): never {
  console.error(msg);
  process.exit(codigo);
}

const threadId = opt('thread') ?? (opt('unidade') && opt('lead') ? threadIdDe(opt('unidade')!, opt('lead')!) : undefined);
if (!threadId) sair('Diga a conversa: --thread <id> ou --unidade <slug> --lead <id>.');
const info = unidadeDaThread(threadId);
if (!info) sair(`thread fora do formato unit-<slug>-lead-<id>: ${threadId}`);

// --salvar-caso: confere TUDO antes de ler a thread e de gastar uma chamada de modelo
const motivo = opt('motivo') as Motivo | undefined;
if (flag('salvar-caso')) {
  if (!motivo || !MOTIVOS.includes(motivo)) sair(`--salvar-caso exige --motivo ${MOTIVOS.join('|')}`);
  if (!opt('porque')) sair('--salvar-caso exige --porque "o que a clínica reclamou, em uma frase"');
  if (!ID_VALIDO.test(`vnt-${info.slug}`)) sair(`slug «${info.slug}» não serve para nome de arquivo (só minúsculas, dígitos e hífen)`);
  if (motivo === 'outro' && todos('contem').length + todos('nao-contem').length === 0) sair('--motivo outro exige --contem e/ou --nao-contem (um caso sem regra nunca reprova)');
}

if (flag('exportar-sql')) {
  console.log(sqlDeExportacao(threadId));
  process.exit(0);
}

let saver: SaverSomenteLeitura;
if (opt('dump')) {
  const dump = JSON.parse(readFileSync(opt('dump')!, 'utf8')) as DumpDaThread;
  if (dump.thread_id !== threadId) sair(`o dump é da thread ${dump.thread_id}, não de ${threadId}`);
  saver = saverDeDump(dump);
} else {
  const url = process.env.VNT_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) sair('Sem --dump e sem VNT_DATABASE_URL/DATABASE_URL: não tenho de onde ler os checkpoints.');
  // o modelo lê a unidade pelo Prisma (DATABASE_URL) e a trava de somente leitura confere ESSE banco: com checkpoints noutro banco a prova não valeria para eles
  if (!flag('sem-modelo') && url !== process.env.DATABASE_URL) sair('Com o modelo, os checkpoints têm de vir do mesmo banco da DATABASE_URL (que o CLI confere somente leitura) — ou use --dump.');
  saver = saverPostgresSomenteLeitura(url);
}

const passos = await listarHistorico(saver, threadId);
if (passos.length === 0) sair(`Nenhum checkpoint para a thread ${threadId}.`, 1);
const respostas = respostasDaThread(passos);
const finais = passos[passos.length - 1].mensagens;
const nomes = nomesDaConversa(finais);

if (flag('listar')) {
  for (const r of respostas) console.log(`${String(respostas.length - r.numero + 1).padStart(2)} (do fim)  ${r.criadoEm}  ${anonimizar(r.texto, nomes).replace(/\s+/g, ' ').slice(0, 110)}`);
  process.exit(0);
}

const escolhida = escolherResposta(respostas, { fim: opt('resposta') ? Number(opt('resposta')) : undefined, em: opt('em') });
const desde = (opt('desde') ?? 'turno') as 'turno' | 'resposta';
if (desde !== 'turno' && desde !== 'resposta') sair('--desde é turno ou resposta');

if (!flag('sem-modelo') && Date.now() - Date.parse(escolhida.criadoEm) > 24 * 3600 * 1000) {
  console.error(`aviso: a resposta é de ${escolhida.criadoEm}; o prompt e a agenda da repetição usam a data de HOJE — «amanhã» e «quarta» podem cair noutro dia que para o paciente.`);
}

let nova: ResultadoDaRepeticao | undefined;
const modelo = opt('modelo') ?? process.env.SIM_MODELO_SOFIA ?? 'gpt-4o-mini';
if (!flag('sem-modelo')) {
  // só os provedores de IA recebem HTTP; qualquer outro host estoura (o Kommo/franquia/Chatwoot/Kapso nunca são alcançados)
  const guarda = instalarGuardaDeRede(HOSTS_DE_IA);
  const { prisma } = await import('../lib/prisma.js');
  await exigirBancoSomenteLeitura(async () => {
    const [a] = await prisma.$queryRaw<Array<{ default_transaction_read_only: string }>>`show default_transaction_read_only`;
    const [b] = await prisma.$queryRaw<Array<{ pg_is_in_recovery: boolean }>>`select pg_is_in_recovery()`;
    return { somenteLeitura: a?.default_transaction_read_only ?? '', emRecuperacao: Boolean(b?.pg_is_in_recovery) };
  });
  const unit = await prisma.unit.findUnique({ where: { slug: info.slug } });
  if (!unit) sair(`Unidade «${info.slug}» não existe neste banco.`, 1);
  const { dependenciasReais } = await import('./voltar-no-tempo/reais.js');
  const deps = await dependenciasReais(unit, { modelo, provedor: (opt('provedor') as 'openai' | 'anthropic' | undefined) ?? 'openai' });
  nova = await repetirTurno({
    mensagens: desde === 'turno' ? escolhida.mensagensDoTurno : escolhida.mensagensAntes,
    leadId: passos[passos.length - 1].leadId || Number(info.leadId),
    // só o que existia até a resposta escolhida (a agenda de DEPOIS não pode voltar no replay)
    gravadas: gravadasDe(escolhida.mensagensAteAResposta),
    deps,
  });
  if (guarda.bloqueadas.length > 0) console.error(`aviso: saída HTTP barrada para: ${[...new Set(guarda.bloqueadas)].join(', ')}`);
  guarda.desinstalar();
  await prisma.$disconnect();
}

// o que a produção faz com o texto entre o grafo e o paciente (webhook/salesbot: semTravessao; PATCH no Kommo: downgradeEmoji) — só para a sanidade
let saida: ((t: string) => string) | undefined;
if (opt('enviada-arquivo')) {
  const { semTravessao } = await import('../lib/sem-travessao.js');
  const { downgradeEmoji } = await import('../services/kommo.service.js');
  saida = (t) => downgradeEmoji(semTravessao(t), info.slug);
}

const relatorio = montarRelatorio({
  threadId,
  unidade: info.slug,
  leadId: info.leadId,
  resposta: escolhida,
  desde,
  conversaAntes: escolhida.mensagensAntes,
  nomes,
  nova,
  modelo: nova ? modelo : undefined,
  enviada: opt('enviada-arquivo') ? readFileSync(opt('enviada-arquivo')!, 'utf8').trim() : undefined,
  saida,
});

console.log(flag('json') ? JSON.stringify(relatorio, null, 2) : renderTexto(relatorio));
// stderr: com --json o stdout continua sendo JSON puro
console.error(`escritas tentadas no checkpoint real: ${saver.tentativasDeEscrita} (esperado: 0)`);

if (flag('salvar-caso')) {
  const caso = casoDouradoDe({ threadId, resposta: escolhida, motivo: motivo!, porque: opt('porque')!, nomes, naoContem: todos('nao-contem'), contem: todos('contem') });
  console.log(`caso dourado salvo em ${salvarCaso(caso, undefined, { sobrescrever: flag('sobrescrever') })} — REVISE o arquivo (anonimização é melhor esforço) antes do commit`);
}

process.exit(saver.tentativasDeEscrita === 0 ? 0 : 1);
