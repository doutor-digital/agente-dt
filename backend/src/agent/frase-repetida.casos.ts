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
  // sondas do sênior (4ª rodada) e achados da lista
  ['sênior: Bom dia, quanto tempo dura a consulta', ['Bom dia, quanto tempo dura a consulta']],
  ['sênior: Boa tarde! / QUAL O ENDEREÇO', ['Boa tarde!', 'QUAL O ENDEREÇO']],
  ['sênior: bom dia / qual endereco', ['bom dia', 'qual endereco']],
  ['sênior: Oi tudo bem / vocês atendem sábado', ['Oi tudo bem', 'vocês atendem sábado']],
  ['sênior: Boa noite, gostaria de saber o valor', ['Boa noite, gostaria de saber o valor']],
  ['sênior: queria saber como funciona', ['queria saber como funciona']],
  ['sênior: Oi / me fala do tratamento', ['Oi', 'me fala do tratamento']],
  ['sênior: ok / mas como funciona', ['ok', 'mas como funciona']],
  ['sênior: Boa tarde. Onde fica', ['Boa tarde. Onde fica']],
  ['sênior: boa tarde / onde fica / a clínica', ['boa tarde', 'onde fica', 'a clínica']],
  ['sênior: Bom dia; qual o horário de vocês', ['Bom dia; qual o horário de vocês']],
  ['sênior: oi / vcs aceitam cartão', ['oi', 'vcs aceitam cartão']],
  ['sênior: tenho uma dúvida / precisa levar exame', ['tenho uma dúvida', 'precisa levar exame']],
  ['sênior: Boa tarde, o tratamento funciona como', ['Boa tarde, o tratamento funciona como']],
  ['sênior: e a duração', ['e a duração']],
  ['sênior: a clínica fica onde', ['a clínica fica onde']],
  ['sênior: Bom dia / Como funciona', ['Bom dia', 'Como funciona']],
  ['sênior: bom dia como funciona', ['bom dia como funciona']],
  ['sênior: Boa tarde qual o valor', ['Boa tarde\nqual o valor']],
  ['sênior: oi, e o preço', ['oi, e o preço']],
  ['sênior: Olá! Quais os horários', ['Olá! Quais os horários']],
  ['sênior: boa tarde / quero saber o valor da consulta', ['boa tarde', 'quero saber o valor da consulta']],
  ['sênior: bom dia / quanto e a consulta', ['bom dia', 'quanto e a consulta']],
  ['sênior: Boa tarde / é cirurgia', ['Boa tarde', 'é cirurgia']],
  ['sênior: oi / dói', ['oi', 'dói']],
  ['sênior: oi / tem estacionamento', ['oi', 'tem estacionamento']],
  ['sênior: como marco a consulta', ['como marco a consulta']],
  ['sênior: como agendo', ['como agendo']],
  ['sênior: como faço pra marcar', ['como faço pra marcar']],
  ['sênior: precisa de pedido médico', ['precisa de pedido médico']],
  ['sênior: oi e o valor', ['oi e o valor']],
  ['sênior: boa tarde e o endereço', ['boa tarde e o endereço']],
  ['sênior: gostaria de saber o valor', ['gostaria de saber o valor']],
  ['sênior: queria saber o preço', ['queria saber o preço']],
  ['sênior: me explica o tratamento', ['me explica o tratamento']],
  ['sênior: me conta como é a consulta', ['me conta como é a consulta']],
  ['sênior: preciso saber o endereço', ['preciso saber o endereço']],
  ['sênior: oi, me diz onde fica', ['oi, me diz onde fica']],
  // sondas do sênior (5ª rodada): pedidos de informação sem «?» e sem verbo de pergunta
  ['5ª rodada: gostaria de mais informações', ['gostaria de mais informações']],
  ['5ª rodada: quero informações sobre o tratamento', ['quero informações sobre o tratamento']],
  ['5ª rodada: sabe me dizer o valor', ['sabe me dizer o valor']],
  ['5ª rodada: vocês fazem RPG', ['vocês fazem RPG']],
  ['5ª rodada: vcs trabalham com pilates', ['vcs trabalham com pilates']],
  ['5ª rodada: faz infiltração', ['faz infiltração']],
  ['5ª rodada: e pra quinta', ['e pra quinta']],
  ['5ª rodada: e quanto fica', ['e quanto fica']],
  ['5ª rodada: tem horário sábado', ['tem horário sábado']],
  ['5ª rodada: consulta demora quanto', ['consulta demora quanto']],
  ['5ª rodada: precisa de encaminhamento', ['precisa de encaminhamento']],
  ['5ª rodada: mais informações por favor', ['mais informações por favor']],
  ['5ª rodada: oi, informações', ['oi, informações']],
  ['5ª rodada: e a localização', ['e a localização']],
  ['5ª rodada: onde é', ['onde é']],
  ['5ª rodada: é longe do centro', ['é longe do centro']],
  ['5ª rodada: aceita unimed', ['aceita unimed']],
  ['5ª rodada: atende criança', ['atende criança']],
  ['5ª rodada: tem que pagar antes', ['tem que pagar antes']],
  ['5ª rodada: qual seria o valor', ['qual seria o valor']],
  ['5ª rodada: quero saber mais', ['quero saber mais']],
  ['5ª rodada: me manda o endereço', ['me manda o endereço']],
  ['5ª rodada: manda o valor', ['manda o valor']],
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
  // sondas do sênior (4ª rodada) e achados da lista
  ['sênior: Bom dia, pode ser às 9', ['Bom dia, pode ser às 9']],
  ['sênior: porque eu trabalho de manhã', ['porque eu trabalho de manhã']],
  ['sênior: Boa tarde / ok obrigado', ['Boa tarde', 'ok obrigado']],
  ['sênior: Quando der eu vejo', ['Quando der eu vejo']],
  ['sênior: qualquer horário serve', ['qualquer horário serve']],
  ['sênior: entendi', ['entendi']],
  ['sênior: Bom dia / tudo certo', ['Bom dia', 'tudo certo']],
  ['sênior: beleza, obrigado', ['beleza, obrigado']],
  ['sênior: Boa tarde, tenho dor faz um ano', ['Boa tarde, tenho dor faz um ano']],
  ['sênior: onde eu moro é longe', ['onde eu moro é longe']],
  ['sênior: posso sim', ['posso sim']],
  ['sênior: qual nada, tô bem', ['qual nada, tô bem']],
  ['sênior: como falei, terça', ['como falei, terça']],
  ['sênior: o valor é alto, mas tudo bem', ['o valor é alto, mas tudo bem']],
  // sondas do sênior (5ª rodada): afirmações que parecem pergunta
  ['5ª rodada: ok', ['ok']],
  ['5ª rodada: tá bom obrigado', ['tá bom obrigado']],
  ['5ª rodada: pode ser terça', ['pode ser terça']],
  ['5ª rodada: quero marcar', ['quero marcar']],
  ['5ª rodada: quero sim', ['quero sim']],
  ['5ª rodada: gostaria de marcar', ['gostaria de marcar']],
  ['5ª rodada: qualquer um', ['qualquer um']],
  ['5ª rodada: onde eu trabalho não libera', ['onde eu trabalho não libera']],
  ['5ª rodada: como eu disse, terça', ['como eu disse, terça']],
  ['5ª rodada: quando der eu aviso', ['quando der eu aviso']],
  ['5ª rodada: qual é melhor pra mim é terça', ['qual é melhor pra mim é terça']],
  ['5ª rodada: posso às 10', ['posso às 10']],
  ['5ª rodada: tenho dor faz tempo', ['tenho dor faz tempo']],
  ['5ª rodada: certo', ['certo']],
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
  { nome: '5ª rodada: «9 horas» × «10 horas» é outra hora → NÃO registra', texto: 'Posso seguir e marcar a consulta pra terça-feira, às 10 horas ou às 16 horas?', falas: [ia('Posso seguir e marcar a consulta pra terça-feira, às 9 horas ou às 16 horas?'), pa('pode ser')], espera: false },
  { nome: '5ª rodada: «10h30min» × «11h30min» é outra hora → NÃO registra', texto: 'Posso seguir e marcar a consulta pra terça-feira, às 11h30min ou às 16h?', falas: [ia('Posso seguir e marcar a consulta pra terça-feira, às 10h30min ou às 16h?'), pa('pode ser')], espera: false },
  { nome: '5ª rodada: «10hs» × «11hs» é outra hora → NÃO registra', texto: 'Posso seguir e marcar a consulta pra terça-feira, às 11hs ou às 16hs?', falas: [ia('Posso seguir e marcar a consulta pra terça-feira, às 10hs ou às 16hs?'), pa('pode ser')], espera: false },
  { nome: '5ª rodada: «10 hrs» × «11 hrs» é outra hora → NÃO registra', texto: 'Posso seguir e marcar a consulta pra terça-feira, às 11 hrs ou às 16 hrs?', falas: [ia('Posso seguir e marcar a consulta pra terça-feira, às 10 hrs ou às 16 hrs?'), pa('pode ser')], espera: false },
  { nome: '5ª rodada: «10h» × «11h» é outra hora → NÃO registra', texto: 'Posso seguir e marcar a consulta pra terça-feira, às 11h ou às 16h?', falas: [ia('Posso seguir e marcar a consulta pra terça-feira, às 10h ou às 16h?'), pa('pode ser')], espera: false },
  { nome: '5ª rodada: «10h30min» dos dois lados é a mesma hora → registra', texto: 'Posso seguir e marcar a consulta pra terça-feira, às 10h30min ou às 16h?', falas: [ia('Posso seguir e marcar a consulta pra terça-feira, às 10h30min ou às 16h?'), pa('pode ser')], espera: true },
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
