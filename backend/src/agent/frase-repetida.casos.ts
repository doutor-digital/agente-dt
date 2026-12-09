/**
 * Tabela de frases da «frase repetida» nas DUAS direções (deve registrar × não deve registrar). Só dados de teste: frases inventadas, nenhuma conversa real.
 * Usada por `frase-repetida.test.ts` e por quem quiser rodar a MESMA tabela na main e no ramo (cada módulo exporta `frasesRepetidas` com a mesma assinatura).
 * `espera: true` = a resposta de agora repete e o seco DEVE registrar; `false` = NÃO deve registrar.
 */
import type { Fala } from './repeticao.js';

const ia = (texto: string): Fala => ({ papel: 'ia', texto });
const pa = (texto: string): Fala => ({ papel: 'paciente', texto });

/** Uma explicação (afirmação) que a Sofia já deu e que o modelo escreve de novo. */
export const EXPLICACAO = 'O tratamento é conservador e trabalha a causa da dor, sem cirurgia e sem remédio.';
/** O fecho (pergunta) repetido. */
export const FECHO = 'Quer que eu reserve o atendimento para sexta-feira, às 8h ou às 15h?';
export const OFERTA_TERCA = 'Posso seguir e marcar a consulta pra terça-feira, 10h ou 16h?';

export interface CasoDaTabela {
  nome: string;
  texto: string;
  falas: Fala[];
  espera: boolean;
}

/** A conversa em que a explicação já foi dada duas trocas atrás e o paciente diz `turno` (uma ou mais mensagens seguidas) neste turno. */
const comTurno = (...turno: string[]): Fala[] => [ia(`${EXPLICACAO} Prefere de manhã ou à tarde?`), pa('ok'), ia('Certo, me conta um pouco mais sobre a dor nas costas.'), ...turno.map(pa)];

/** O paciente PERGUNTOU neste turno (com ou sem «?», em 1 ou 2 mensagens, depois de cumprimento ou vírgula): explicar de novo é resposta, NÃO se registra. */
const PERGUNTOU: Array<[string, string[]]> = [
  ['com «?»', ['Quanto tempo dura?']],
  ['sem «?», 1 msg', ['como funciona o tratamento']],
  ['2 msgs: cumprimento + pergunta', ['Boa tarde', 'como funciona o tratamento']],
  ['2 msgs: cumprimento + endereço', ['Boa tarde', 'qual o endereço da clínica']],
  ['depois de vírgula', ['Bom dia, onde fica a clínica']],
  ['cumprimento sem pontuação', ['Boa tarde qual o endereço da clínica']],
  ['«e o valor»', ['oi', 'e o valor']],
  ['«e o valor» sozinho', ['e o valor']],
  ['«queria saber…»', ['queria saber quanto custa']],
  ['«me diz…»', ['me diz qual o valor da consulta']],
  ['«ok, mas…»', ['ok, mas quanto tempo dura a sessão']],
  ['precisa levar exame', ['precisa levar exame']],
  ['tem como', ['tem como pagar no cartão']],
  ['aceita', ['aceita convênio']],
  ['2 msgs, 2ª com «?»', ['Boa tarde!', 'Onde fica?']],
  ['pergunta no meio de 3 msgs', ['oi', 'tudo bem', 'quais os dias de atendimento']],
  ['«como é a consulta»', ['como é a consulta']],
  ['por que (separado)', ['por que o sinal é cobrado']],
];

/** O paciente NÃO perguntou (aceitou, agradeceu, contou algo): a afirmação repetida é vício e o seco REGISTRA. */
const NAO_PERGUNTOU: Array<[string, string[]]> = [
  ['ok', ['ok']],
  ['tá bom', ['tá bom']],
  ['«pode ser às 9»', ['pode ser às 9']],
  ['«como falei, terça»', ['Como falei, terça']],
  ['resposta «tem sim»', ['Tem sim, terça fica bom']],
  ['«porque» é conjunção', ['Porque eu trabalho de manhã']],
  ['2 msgs: cumprimento + ok', ['Boa tarde', 'ok']],
  ['cumprimento, vírgula, aceite', ['Bom dia, pode ser terça']],
  ['«sim, pode marcar»', ['sim, pode marcar']],
  ['agradecimento', ['obrigado, qualquer coisa eu volto']],
  ['«quando eu puder eu falo» (não é pergunta)', ['quando eu puder eu falo com você']],
  ['3 msgs sem pergunta', ['oi', 'tudo bem', 'entendi']],
  ['vazio de pergunta, com vírgulas', ['Sim, entendi, pode deixar']],
];

/** Oferta (pergunta da Sofia) repetida ou com dia/hora diferente. */
const OFERTAS: CasoDaTabela[] = [
  { nome: 'mesma oferta, mesmas horas e dia → registra', texto: `Perfeito! ${OFERTA_TERCA}`, falas: [ia(`Que bom! ${OFERTA_TERCA}`), pa('pode ser')], espera: true },
  { nome: 'mesma oferta, caixa/pontuação diferente → registra', texto: 'Posso seguir e marcar a consulta pra TERÇA-FEIRA, às 10h ou às 16h?', falas: [ia(`Que bom! ${OFERTA_TERCA}`), pa('pode ser')], espera: true },
  { nome: 'outro dia, mesmas horas → NÃO registra', texto: 'Posso seguir e marcar a consulta pra quinta-feira, 10h ou 16h?', falas: [ia(`Que bom! ${OFERTA_TERCA}`), pa('terça não dá')], espera: false },
  { nome: 'mesmo dia, uma hora diferente → NÃO registra', texto: 'Posso seguir e marcar a consulta pra terça-feira, 10h ou 17h?', falas: [ia(`Que bom! ${OFERTA_TERCA}`), pa('16h não dá')], espera: false },
  { nome: 'mesma oferta com a data numérica a mais «terça (09/12)» → registra', texto: 'Posso seguir e marcar a consulta pra terça-feira (09/12), 10h ou 16h?', falas: [ia(`Que bom! ${OFERTA_TERCA}`), pa('pode ser')], espera: true },
  { nome: 'mesma oferta com a data numérica a menos → registra', texto: OFERTA_TERCA, falas: [ia('Que bom! Posso seguir e marcar a consulta pra terça-feira (09/12), 10h ou 16h?'), pa('pode ser')], espera: true },
  { nome: 'datas numéricas diferentes dos dois lados → NÃO registra', texto: 'Posso seguir e marcar a consulta pra terça-feira (16/12), 10h ou 16h?', falas: [ia('Que bom! Posso seguir e marcar a consulta pra terça-feira (09/12), 10h ou 16h?'), pa('pode ser')], espera: false },
  { nome: 'pergunta repetida mesmo com ele tendo perguntado outra coisa → registra a pergunta', texto: `${FECHO}`, falas: [ia(`Imagino o quanto isso pesa. ${FECHO}`), pa('Quanto custa o tratamento?')], espera: true },
];

/** Pedidos de dado e frases que voltam por boa razão: NUNCA registram. */
const ISENTAS: CasoDaTabela[] = [
  ...[
    'Pode fazer o Pix para o número 11 99999 0000 em nome da clínica.',
    'Me passa a sua data de nascimento para eu fazer o cadastro, por favor?',
    'Qual é o seu CPF para eu concluir o cadastro, por favor?',
    'Pode me mandar o seu e-mail para eu enviar a confirmação, por favor?',
    'Pra eu deixar reservado, me diz o nome de quem vai fazer a consulta?',
    'A consulta com o especialista custa R$ 350 no dia ou R$ 250 pagando antes.',
    'Nossa clínica fica na Rua das Flores, 100, Centro, em frente ao hospital regional.',
    'Aqui está o mapa da clínica para você chegar direitinho: https://maps.example.com/abc123',
    'Sua consulta está marcada para quarta-feira às 9h e a gente te espera por aqui.',
    'Se tiver fraqueza na perna ou perder o controle do xixi, procure o pronto-socorro agora mesmo.',
  ].map((f): CasoDaTabela => ({ nome: `isenta: ${f.slice(0, 40)}`, texto: f, falas: [ia(f), pa('ok'), ia('Entendi, qualquer dúvida me chama por aqui.'), pa('tá bom')], espera: false })),
];

/** O paciente pede para repetir: nada se registra. */
const PEDE_REPETIR: Array<[string, string[]]> = [
  ['pode repetir', ['não entendi, pode repetir?']],
  ['quais eram (sem ?)', ['quais eram os horários mesmo']],
  ['2 msgs: cumprimento + repetir', ['Oi', 'pode repetir']],
];

export const TABELA: CasoDaTabela[] = [
  ...PERGUNTOU.map(([nome, turno]): CasoDaTabela => ({ nome: `perguntou — ${nome}`, texto: EXPLICACAO, falas: comTurno(...turno), espera: false })),
  ...NAO_PERGUNTOU.map(([nome, turno]): CasoDaTabela => ({ nome: `não perguntou — ${nome}`, texto: EXPLICACAO, falas: comTurno(...turno), espera: true })),
  ...OFERTAS,
  ...ISENTAS,
  ...PEDE_REPETIR.map(([nome, turno]): CasoDaTabela => ({ nome: `pede repetir — ${nome}`, texto: `Claro! ${OFERTA_TERCA}`, falas: [ia(`Que bom! ${OFERTA_TERCA}`), ...turno.map(pa)], espera: false })),
];

/** As mensagens soltas do paciente (só para o ramo: `pacientePerguntou` não existe na main). */
export const PACIENTE_PERGUNTOU: Array<[string[], boolean]> = [
  ...PERGUNTOU.map(([, t]): [string[], boolean] => [t, true]),
  ...NAO_PERGUNTOU.map(([, t]): [string[], boolean] => [t, false]),
];
