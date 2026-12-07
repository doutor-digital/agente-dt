import { readFileSync } from 'node:fs';

import { DIRETORIO_DOURADOS, ID_VALIDO, MOTIVOS, casoDouradoDe, conferirAntesDeSalvar, dentroDoRepositorio, horariosSoNaFerramenta, salvarCaso, type Motivo } from './voltar-no-tempo/dourado.js';
import { saverDeDump, saverPostgresSomenteLeitura, sqlDeExportacao, type DumpDaThread, type SaverSomenteLeitura } from './voltar-no-tempo/fonte.js';
import { anonimizar, nomesDaConversa } from './voltar-no-tempo/anonimizar.js';
import { escolherResposta, listarHistorico, respostasDaThread, threadIdDe, unidadeDaThread } from './voltar-no-tempo/historico.js';
import { montarRelatorio, renderTexto } from './voltar-no-tempo/relatorio.js';

/**
 * `pnpm exec tsx src/eval/voltar-no-tempo.ts` (dentro de backend/, Node 22) — LÊ uma conversa da Sofia que deu reclamação.
 *
 * Lê o histórico de checkpoints da thread (SOMENTE LEITURA), acha o checkpoint logo antes da resposta escolhida e mostra o que a produção
 * entregou, as ferramentas do turno e as conferências de código sobre essa resposta. NÃO chama modelo: repetir o turno com o código de hoje
 * é o PR seguinte (`feat/voltar-no-tempo-repetir`). Ver `voltar-no-tempo/LEIAME.md`.
 *
 *   --thread <id> | --unidade <slug> --lead <id>   qual conversa
 *   --dump <arquivo.json>                          lê a thread de um dump (ssh+psql de leitura); sem isto, lê o Postgres (VNT_DATABASE_URL ou DATABASE_URL), conferindo que é somente leitura
 *   --exportar-sql                                 imprime o SQL de exportação da thread (para o vps-ler-banco.sh) e sai
 *   --listar                                       lista as respostas da thread e sai
 *   --resposta <n>                                 a n-ésima resposta a partir do fim (padrão 1 = a última)
 *   --em <data ISO>                                a resposta mais próxima desta data (em vez de --resposta)
 *   --enviada-arquivo <txt>                        o texto que o paciente recebeu (passo «📤 PATCH Resposta IA»): confere com o do checkpoint
 *   --sobrescrever                                 deixa --salvar-caso regravar um caso que já existe (o padrão recusa: o arquivo pode ter sido revisado à mão)
 *   (o caso vai para ~/.vnt-casos ou VNT_CASOS_DIR, NUNCA para dentro do repositório: ele é PÚBLICO)
 *   --salvar-caso --motivo marcou-sem-marcar|horario-inventado|outro --porque "…" [--nao-contem "trecho"]… [--contem "trecho"]…
 *   --json                                         relatório em JSON
 */

const argv = process.argv.slice(2);
// `--porque --json` não pode virar «porque = --json»: flag sem valor é erro, não regra de caso que nunca falha
const valorDe = (i: number): string => {
  const v = argv[i + 1];
  if (v === undefined || v.startsWith('--')) sair(`${argv[i]} pede um valor`);
  return v;
};
const opt = (nome: string): string | undefined => {
  const i = argv.indexOf(`--${nome}`);
  return i >= 0 ? valorDe(i) : undefined;
};
const todos = (nome: string): string[] => argv.flatMap((a, i) => (a === `--${nome}` ? [valorDe(i)] : []));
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
  if (dentroDoRepositorio(DIRETORIO_DOURADOS)) sair(`VNT_CASOS_DIR (${DIRETORIO_DOURADOS}) fica dentro do repositório, que é PÚBLICO: o caso dourado é fala de paciente e não pode ser gravado ali`);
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
  saver = saverPostgresSomenteLeitura(url);
  await saver.provarSomenteLeitura?.(); // recusa-se se a conexão aceitar escrita
}

const passos = await listarHistorico(saver, threadId);
if (passos.length === 0) sair(`Nenhum checkpoint para a thread ${threadId}.`, 1);
const respostas = respostasDaThread(passos);
const finais = passos[passos.length - 1].mensagens;
// palavras do slug da unidade («araguaina», «hernia»…) não são nome de paciente, mesmo que a Sofia as diga depois de «Perfeito,»
const nomes = nomesDaConversa(finais, info.slug.split('-'));

if (flag('listar')) {
  for (const r of respostas) console.log(`${String(respostas.length - r.numero + 1).padStart(2)} (do fim)  ${r.criadoEm}  ${anonimizar(r.texto, nomes).replace(/\s+/g, ' ').slice(0, 110)}`);
  process.exit(0);
}

const escolhida = escolherResposta(respostas, { fim: opt('resposta') ? Number(opt('resposta')) : undefined, em: opt('em') });
// o caso dourado é montado ANTES do relatório: um turno que não termina na fala do paciente falha aqui, não depois
const caso = flag('salvar-caso')
  ? casoDouradoDe({ threadId, resposta: escolhida, motivo: motivo!, porque: opt('porque')!, nomes, naoContem: todos('nao-contem'), contem: todos('contem') })
  : undefined;
if (caso) {
  // tudo que reprova o salvamento (caso já existe, dado pessoal que sobrou, pasta dentro do repositório) falha AGORA, antes de imprimir o relatório
  try {
    conferirAntesDeSalvar(caso, undefined, { sobrescrever: flag('sobrescrever') });
  } catch (e) {
    sair(e instanceof Error ? e.message : String(e), 1);
  }
  const perdidos = motivo === 'horario-inventado' ? horariosSoNaFerramenta(escolhida.mensagensDoTurno, caso.historico) : [];
  if (perdidos.length) {
    console.error(`AVISO: ${perdidos.length} horário(s) (${perdidos.join(', ')}) só apareciam no resultado de uma ferramenta de turno anterior e NÃO vão no caso: ao repetir o turno, horario_inventado pode acusar um horário que a agenda deu. Revise o caso.`);
  }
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
  conversaAntes: escolhida.mensagensAntes,
  nomes,
  enviada: opt('enviada-arquivo') ? readFileSync(opt('enviada-arquivo')!, 'utf8').trim() : undefined,
  saida,
});

// o caso só protege o que o relatório de hoje também acusa: se o relatório NÃO flagrou a regra do motivo, o replay pode reprovar sempre (ou nunca) — o operador precisa saber
if (caso && motivo !== 'outro') {
  const regra = motivo === 'marcou-sem-marcar' ? 'marcou_sem_marcar' : 'horario_inventado';
  if (!relatorio.antiga.conferencias.some((f) => f.regra === regra)) {
    console.error(`AVISO: o relatório NÃO flagrou ${regra} nesta resposta (marcação de turno anterior, remarcação ou horário que a agenda deu não aparecem como falha). O caso guarda só as falas: ao repetir o turno ele pode reprovar sempre. Confirme que é o caso certo antes de usá-lo.`);
  }
}
console.log(flag('json') ? JSON.stringify(relatorio, null, 2) : renderTexto(relatorio));
// stderr: com --json o stdout continua sendo JSON puro
console.error(`escritas tentadas no checkpoint real: ${saver.tentativasDeEscrita} (esperado: 0)`);

if (caso) {
  const aviso = `caso dourado salvo em ${salvarCaso(caso, undefined, { sobrescrever: flag('sobrescrever') })} (fora do repositório, que é PÚBLICO) — REVISE o arquivo: anonimização é melhor esforço. NUNCA faça commit dele`;
  // com --json o stdout continua sendo JSON puro
  (flag('json') ? console.error : console.log)(aviso);
}

process.exit(saver.tentativasDeEscrita === 0 ? 0 : 1);
