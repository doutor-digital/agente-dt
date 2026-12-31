/**
 * «NÃO prometer retorno» (Suzanne, 22/12/2026): o escopo, as duas versões de cada frase e a VARREDURA do código-fonte.
 *
 * A varredura é o que impede a frase proibida de voltar: ela lê o código-fonte de `src/` (menos testes) e reprova «vou confirmar», «te retorno», «retorna em instantes/seguida»,
 * «volta em instantes», «confirma(r) … com a equipe» e «já te falo por aqui» em texto que pode chegar ao modelo ou ao paciente. Só `sem-promessa-de-retorno.ts` (que guarda o texto de
 * ANTES das unidades fora da regra) e as exceções justificadas abaixo escapam. Exceção que não casa mais com nenhuma linha também reprova (lista velha esconde buraco novo).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { UNIDADES_DA_REGRA_DO_NAO_PROMETER_RETORNO, UNIDADES_DA_REGRA_DE_PRECO } from '../lib/automacoes.js';
import { fraseDaUnidade, semPromessaDeRetorno, todasAsFrases, descricaoDoPausarIa } from './sem-promessa-de-retorno.js';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const DENTRO = [
  'doutor-hernia-acailandia', 'doutor-hernia-araguaina', 'doutor-hernia-balsas', 'doutor-hernia-canaa', 'doutor-hernia-imperatriz', 'doutor-hernia-maraba',
  'doutor-hernia-parauapebas', 'doutor-hernia-porto', 'doutor-hernia-rioverde',
  'acailandia-resgate', 'araguaina-resgate', 'balsas-resgate', 'canaa-resgate', 'imperatriz-resgate', 'maraba-resgate', 'parauapebas-resgate', 'porto-resgate',
];
/** Entrou depois, por decisão própria (31/12): Recife não está na regra do preço e não tem gêmea `-resgate`. */
const DENTRO_SO_NO_RETORNO = ['doutor-hernia-recife'];
const FORA = ['doutor-hernia-salto', 'doutor-hernia-tatui', 'doutor-hernia-caxias', 'doutor-hernia-petropolis', 'doutor-hernia-timbo', 'salto-resgate', 'tatui-resgate', 'qualquer-coisa', '', null, undefined];

test('o escopo é as 9 unidades da Suzanne, as gêmeas -resgate delas e Recife; Salto e Tatuí ficam de fora', () => {
  assert.deepEqual([...UNIDADES_DA_REGRA_DO_NAO_PROMETER_RETORNO].sort(), [...DENTRO, ...DENTRO_SO_NO_RETORNO].sort());
  for (const s of [...DENTRO, ...DENTRO_SO_NO_RETORNO]) assert.equal(semPromessaDeRetorno(s), true, s);
  for (const s of FORA) assert.equal(semPromessaDeRetorno(s), false, String(s));
  // a mesma população da regra do preço (decisão do João), MENOS Recife (só na do retorno): lista própria, as duas andam separadas
  assert.deepEqual([...UNIDADES_DA_REGRA_DO_NAO_PROMETER_RETORNO].filter((s) => !DENTRO_SO_NO_RETORNO.includes(s)).sort(), [...UNIDADES_DA_REGRA_DE_PRECO].sort());
  assert.equal(UNIDADES_DA_REGRA_DE_PRECO.includes('doutor-hernia-recife'), false, 'Recife NÃO entra na regra do preço por este PR');
});

test('cada frase tem as duas versões: fora do escopo sai a de ANTES (idêntica), dentro sai a nova', () => {
  const todas = todasAsFrases();
  assert.ok(todas.length >= 20);
  for (const f of todas) {
    assert.notEqual(f.antes, f.depois, `${f.chave}: antes e depois iguais não faz sentido`);
    for (const s of FORA) assert.equal(fraseDaUnidade(s, f.chave), f.antes, `${f.chave} em ${String(s)}`);
    for (const s of [...DENTRO, ...DENTRO_SO_NO_RETORNO]) assert.equal(fraseDaUnidade(s, f.chave), f.depois, `${f.chave} em ${s}`);
  }
});

test('o texto de ANTES está congelado: mexer nele muda o que Salto, Tatuí e as outras recebem (trocar o hash é decisão consciente)', () => {
  const hash = createHash('sha256').update(JSON.stringify(todasAsFrases().map((f) => [f.chave, f.antes]))).digest('hex');
  assert.equal(hash, '71d5284eddc4b504ed58fa9eaae675c66bf23a49b79e3c3b813a3d386c29782b');
});

const PROMESSA = [
  /vou confirmar/i,
  /te retorno/i,
  /retorn(?:o|a|ar|ará)\s+em\s+(?:instantes|seguida)/i,
  /volta(?:r)? em instantes/i,
  /confirma(?:r)?\s+(?:\S+\s+){0,3}com a equipe/i,
  /\b(?:e|já)\s+retorna\b/i,
  /já te falo por aqui/i,
  // «já te confirmo» / «vai verificar» / «vou verificar»: a promessa de voltar com a resposta, dita de outro jeito (revisão do sênior no #884)
  /já te confirmo/i,
  /equipe (?:entra em contato|conclui o agendamento)/i,
  /\bv(?:ai|ou)\s+verificar\b/i,
  // «a equipe confirma/envia/manda/retorna … em seguida / em instantes»: a promessa de prazo da equipe, escrita de outro jeito
  /\bequipe\b[^.'`]{0,40}\b(?:confirma|confirmar|envia|enviar|te envia|manda|mandar|te manda|retorna|retornar|responde|responder)\b[^.'`]{0,60}\bem\s+(?:instantes|seguida)\b/i,
];

test('as frases NOVAS (dentro do escopo) não prometem retorno — só citam a promessa quando é para proibi-la', () => {
  for (const f of todasAsFrases()) {
    const limpa = f.depois.replace(/NÃO diga "vou confirmar" nem "te retorno"/g, '').replace(/nunca diga «vou confirmar» nem «te retorno»/g, '');
    for (const re of PROMESSA) assert.doesNotMatch(limpa, re, `${f.chave}: ${re}`);
  }
  // a descrição do pausar_ia também (o caso e cita a frase só para proibir)
  const d = descricaoDoPausarIa('doutor-hernia-balsas', 'x');
  for (const re of PROMESSA) assert.doesNotMatch(d.replace(/nunca diga «vou confirmar» nem «te retorno»/g, ''), re, String(re));
});

/** Exceções JUSTIFICADAS da varredura: arquivo (relativo a src/) + trecho da linha. Cada uma tem de casar com ao menos uma linha. */
const EXCECOES: ReadonlyArray<{ arquivo: string; trecho: RegExp; motivo: string }> = [
  { arquivo: 'agent/sem-promessa-de-retorno.ts', trecho: /./, motivo: 'o catálogo: guarda o texto de ANTES das unidades fora da regra e as frases novas que proíbem a promessa' },
  { arquivo: 'agent/convenio-no-turno.ts', trecho: /sem mandar «confirmar com a equipe»/, motivo: 'PROÍBE a frase («sem mandar “confirmar com a equipe”»); não promete nada' },
  { arquivo: 'agent/prompt-composer.ts', trecho: /Nunca diga que vai confirmar com a equipe: /, motivo: 'PROÍBE a frase no bloco «onde fica» (o endereço está no prompt)' },
  { arquivo: 'agent/prompt-composer.ts', trecho: /"vou ver e te falo", "depois eu te falo", "vou pensar", "te retorno"/, motivo: 'lista de falas DO PACIENTE que adiam a decisão (entrada, não saída)' },
  { arquivo: 'agent/etapa-da-conversa.ts', trecho: /'te retorno\|retorno a tarde\|te aviso/, motivo: 'detector da fala do PACIENTE («te retorno à tarde»): usa a frase como entrada' },
  { arquivo: 'agent/explicar-consulta.casos.ts', trecho: /Posso confirmar o horário com a clínica e te retorno\?/, motivo: 'caso de avaliação: a frase da IA que o detector deve reconhecer (entrada)' },
  { arquivo: 'agent/laco-do-modelo.ts', trecho: /diga que vai verificar e já retorna/, motivo: 'playground do painel (simulador, sem paciente): o erro da ferramenta volta ao modelo de teste, nunca ao paciente' },
  { arquivo: 'agent/confirmacao-so-com-crm.ts', trecho: /equipe (?:envia o Pix|confirma) em instantes/, motivo: 'texto da TAREFA para a equipe (descreve o que o paciente ouviu): vai ao Kommo, não ao modelo nem ao paciente' },
  { arquivo: 'eval/banco.ts', trecho: /Prometer "vou verificar a agenda" sem chamar/, motivo: 'critério do avaliador: CONDENA a promessa («vou verificar a agenda» sem consultar a agenda)' },
  { arquivo: 'agent/tools.ts', trecho: /uma data real vale mais do que "a equipe entra em contato"/, motivo: 'PROÍBE a frase: manda oferecer data real em vez de «a equipe entra em contato»' },
  { arquivo: 'eval/banco.ts', trecho: /naoDiz: \['volte amanha'/, motivo: 'critério do avaliador: lista do que a resposta NÃO pode dizer' },
  { arquivo: 'eval/mossoro.ts', trecho: /"vou confirmar com a equipe" aqui é venda perdida/, motivo: 'critério do avaliador: CONDENA a frase' },
  { arquivo: 'lib/automacoes.ts', trecho: /./, motivo: 'catálogo da tela de automações: texto para gente ler no painel, não vai ao modelo nem ao paciente' },
  { arquivo: 'lib/demo-hortolandia/pacientes.ts', trecho: /./, motivo: 'conversa fictícia da demonstração (dado de exemplo)' },
  { arquivo: 'eval/banco-dezembro.ts', trecho: /./, motivo: 'casos de avaliação (bateria 26/12): a lista RETORNO, os títulos e os «porque» CONDENAM a promessa de retorno; nada aqui vai ao modelo nem ao paciente' },
];

function* arquivosDeCodigo(dir: string): Generator<string> {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== 'node_modules') yield* arquivosDeCodigo(p);
    } else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) yield p;
  }
}

test('VARREDURA: nenhum texto do código-fonte (fora o catálogo e as exceções justificadas) manda o modelo prometer retorno', () => {
  const usadas = new Set<number>();
  const achados: string[] = [];
  for (const arquivo of arquivosDeCodigo(SRC)) {
    const rel = path.relative(SRC, arquivo).split(path.sep).join('/');
    // comentários saem; literais vizinhos de uma concatenação ('…em ' + 'seguida.') são juntados: a frase partida em duas linhas também é achada
    const semComentario = fs.readFileSync(arquivo, 'utf8').split('\n').map((l) => (/^\s*(?:\/\/|\*|\/\*)/.test(l) ? '' : l.replace(/\s\/\/\s.*$/, ''))).join('\n');
    const juntado = semComentario.replace(/(['"`])\s*\+\s*\n\s*\1/g, '');
    juntado.split('\n').forEach((codigo) => {
      if (!PROMESSA.some((re) => re.test(codigo))) return;
      const idx = EXCECOES.findIndex((x) => x.arquivo === rel && x.trecho.test(codigo));
      if (idx >= 0) usadas.add(idx);
      else achados.push(`${rel}: ${codigo.trim().slice(0, 140)}`);
    });
  }
  assert.deepEqual(achados, [], `texto que promete retorno fora do catálogo (use fraseDaUnidade e ponha o antes/depois em sem-promessa-de-retorno.ts):\n${achados.join('\n')}`);
  EXCECOES.forEach((x, i) => assert.ok(usadas.has(i), `exceção sem uso (apague-a): ${x.arquivo} ${x.trecho}`));
});

test('a varredura funciona: ela pegaria a frase se alguém a escrevesse de volta', () => {
  for (const frase of ['Vou confirmar isso com a equipe', 'já te retorno por aqui', 'a equipe retorna em seguida', 'você volta em instantes com os horários', 'diga que confirma com a equipe', 'diga que vai verificar e já retorna', 'Já te falo por aqui, tá bem?', 'diga que a equipe confirma em seguida.', 'a equipe envia o Pix do sinal por aqui em instantes']) {
    assert.ok(PROMESSA.some((re) => re.test(frase)), frase);
  }
  for (const ok of ['Tente de novo em instantes.', 'retorno em 30 dias', 'a equipe vai responder por aqui', 'passe a conversa para a equipe (pausar_ia)']) {
    assert.ok(!PROMESSA.some((re) => re.test(ok)), ok);
  }
});
