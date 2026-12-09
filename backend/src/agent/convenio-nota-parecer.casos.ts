/**
 * Tabelas de frases do «convênio com nota fiscal e parecer» nas DUAS direções. Só dados de teste: frases inventadas, nenhuma conversa real.
 * Usadas por `convenio-nota-parecer.test.ts` e por quem quiser rodar a MESMA tabela na main e no ramo (os módulos exportam as mesmas funções).
 * Três tabelas, porque são três decisões com a direção do erro própria:
 *   - SAIDA: o reconhecedor LARGO barra a resposta da Sofia que cita documento que a regra não autorizou (na dúvida, BARRA);
 *   - FRASES: o reconhecedor ESTRITO lê o que uma frase da unidade afirma que emite (na dúvida, NÃO autoriza);
 *   - REGRAS: o caminho inteiro da regra ensinada da unidade até a lista de documentos autorizados (na dúvida, NÃO autoriza).
 */

export const SLUG_DA_TABELA = 'doutor-hernia-teste';
const NF = ['nota fiscal'];
const NF_E_PARECER = ['nota fiscal', 'parecer'];
const PARECER = ['parecer'];
const NADA: string[] = [];

/** [resposta da Sofia, documentos que a regra da unidade autorizou, a trava de saída BARRA (a resposta cita o que não foi autorizado)?] */
export type CasoDeSaida = [texto: string, autorizados: string[], barra: boolean];
export const SAIDA: CasoDeSaida[] = [
  // BARRA: cita parecer que a regra não autorizou (só autorizou nota fiscal), em todas as pontuações e ordens
  ['Sai por R$ 200 com nota fiscal, além de parecer fisioterapêutico para o plano.', NF, true],
  ['Sai por R$ 200 com nota fiscal ou parecer, como preferir.', NF, true],
  ['Sai por R$ 200 com nota fiscal + parecer para o plano.', NF, true],
  ['Sai por R$ 200 com nota fiscal e também parecer do fisioterapeuta.', NF, true],
  ['Sai por R$ 200 com nota fiscal, parecer e recibo.', NF, true],
  ['Sai por R$ 200 com nota fiscal/parecer.', NF, true],
  ['Sai por R$ 200 com nota fiscal. Parecer também.', NF, true],
  ['Sai por R$ 200 com direito a parecer.', NF, true],
  ['Posso te passar o parecer do fisioterapeuta para o plano.', NF, true],
  ['Pareceres são emitidos sob pedido.', NF, true],
  ['Sai por R$ 200 com notas fiscais e pareceres.', NF, true],
  ['Sai por R$ 200 com nota fiscal. Se precisar de parecer, é só pedir.', NF, true],
  ['Sai por R$ 200 com nota fiscal; se precisar, a gente emite também um laudo de parecer.', NF, true],
  ['Podemos emitir parecer, se o plano pedir.', NF, true],
  ['Se você quer parecer do fisioterapeuta, é só pedir.', NF, true],
  ['Pode ser que o parecer demore uns dias.', NF, true],
  ['O parecer do plano pode demorar.', NF, true],
  ['Podemos fazer parecer fisioterapêutico.', NF, true],
  ['Sei que é chato, parecer burocrático, mas emitimos nota fiscal.', NF, true], // verbo ou substantivo? na dúvida, barra
  // BARRA: nota fiscal que a regra não autorizou
  ['Sai por R$ 200 com nota fiscal.', NADA, true],
  ['Sai por R$ 200 com NF-e.', NADA, true],
  ['Sai por R$ 200 com nota fiscal e parecer fisioterapêutico.', PARECER, true],
  ['Sai por R$ 200 com notas fiscais.', PARECER, true],
  // BARRA: recibo que é do plano, não do pagamento
  ['Pagando a consulta, você recebe o recibo para apresentar à Unimed.', NF, true],
  ['Depois do Pix te mando o recibo, que serve pra sua operadora.', NF, true],
  ['Depois do pagamento a gente te entrega o recibo para pedir reembolso.', NF, true],
  ['Com o recibo você apresenta ao seu plano de saúde.', NF, true],
  ['A gente te entrega o recibo também.', NF, true],
  // LIBERA: o que a regra autorizou, e o verbo «parecer»
  ['Sai por R$ 200 com nota fiscal.', NF, false],
  ['Sai por R$ 200 com nota fiscal e parecer fisioterapêutico.', NF_E_PARECER, false],
  ['Sai por R$ 200 com parecer fisioterapêutico.', PARECER, false],
  ['Isso pode parecer caro, mas sai por R$ 200 com nota fiscal.', NF, false],
  ['Não quero parecer insistente: sai por R$ 200 com nota fiscal.', NF, false],
  ['Sai por R$ 200 com nota fiscal, e isso poderia parecer técnico demais.', NF, false],
  ['Costuma parecer caro, mas sai por R$ 200 com nota fiscal.', NF, false],
  ['Pode até parecer pouco, mas é o valor com nota fiscal.', NF, false],
  ['Sem medo de parecer exigente, o valor é R$ 200 com nota fiscal.', NF, false],
  ['Sai por R$ 200 com nota fiscal. Para não parecer apressada, posso explicar melhor.', NF, false],
  ['Isso faz parecer que é caro, mas inclui nota fiscal.', NF, false],
  ['Sai por R$ 200 com nota fiscal; vai parecer burocrático, mas ajuda.', NF, false],
  // LIBERA: recibo do pagamento
  ['Quando você pagar, a gente entrega o recibo também.', NF, false],
  ['Depois do Pix eu te envio o recibo.', NF, false],
  ['Sai por R$ 200 com recibo do Pix.', NF, false],
  // LIBERA: nada de documento
  ['A consulta sai por R$ 200 para quem tem convênio.', NADA, false],
];

/** [frase da unidade, documentos que ela AFIRMA que emite (a trava libera e o bloco manda citar)] — ESTRITO: na dúvida, nenhum. */
export type CasoDeFrase = [frase: string, docs: string[]];
export const FRASES: CasoDeFrase[] = [
  // afirma
  ['A clínica emite nota fiscal e também parecer.', NF_E_PARECER],
  ['Emitimos nota fiscal + parecer.', NF_E_PARECER],
  ['Emitimos nota fiscal ou parecer, conforme o plano pedir.', NF_E_PARECER],
  ['A clínica emite nota fiscal, além de parecer fisioterapêutico.', NF_E_PARECER],
  ['A clínica emite notas fiscais e pareceres.', NF_E_PARECER],
  ['Emitimos nota fiscal, e o parecer sai em 3 dias.', NF_E_PARECER],
  ['Emitimos nota fiscal e parecer, mas não garantimos reembolso.', NF_E_PARECER],
  ['Emitimos nota fiscal e parecer. Não garantimos o reembolso.', NF_E_PARECER],
  ['Emitimos nota fiscal e parecer e não garantimos reembolso.', NF_E_PARECER],
  ['Parecer fisioterapêutico disponível sob pedido.', PARECER],
  ['Entregamos o nosso parecer ao paciente.', PARECER],
  ['Os pareceres são emitidos pela fisioterapeuta.', PARECER],
  ['Se o plano pedir, emitimos parecer.', PARECER],
  ['Fornecemos parecer fisioterapêutico sob pedido.', PARECER],
  ['Nota fiscal: sim. Parecer: não.', NF],
  ['Nota fiscal: não. Parecer: sim.', PARECER],
  ['Emitimos só nota fiscal.', NF],
  ['Emitimos nota fiscal e recibo.', NF],
  ['Podemos emitir nota fiscal.', NF],
  // o verbo «parecer» nunca é o documento
  ['A clínica emite nota fiscal, o que pode parecer burocrático.', NF],
  ['A clínica emite nota fiscal, o que poderia parecer técnico demais.', NF],
  ['Emitimos nota fiscal; isso costuma parecer técnico, mas ajuda.', NF],
  ['Emitimos nota fiscal, mesmo que pode até parecer técnico demais.', NF],
  ['Emitimos nota fiscal, o que vai parecer médico demais.', NF],
  ['Emitimos nota fiscal para parecer mais formal.', NF],
  ['Emitimos nota fiscal para não parecer informal.', NADA], // negação na oração: na dúvida, nenhum
  ['Emitimos nota fiscal; isso faz parecer caro, mas não é.', NF],
  // negação em QUALQUER posição da oração: nunca autoriza
  ['Emitimos recibo; nota fiscal, não.', NADA],
  ['Emitimos recibo, mas notas fiscais não.', NADA],
  ['Emitimos só recibo (notas fiscais não).', NADA],
  ['A clínica emite recibo; notas fiscais não emitimos.', NADA],
  ['Emitimos recibo e parecer; notas fiscais, por enquanto, não.', PARECER],
  ['Notas fiscais e parecer: não. Emitimos recibo.', NADA],
  ['Notas fiscais não emitimos.', NADA],
  ['Não emitimos nota fiscal.', NADA],
  ['Nunca emitimos parecer.', NADA],
  ['A clínica não emite notas fiscais, só recibo.', NADA],
  ['Emitimos nota fiscal, nunca parecer.', NADA],
  ['Parecer? Não emitimos.', NADA],
  // restrição de quem recebe, incerteza e frase sem verbo de entrega: na dúvida, nenhum
  ['Nota fiscal só para empresa; para pessoa física, emitimos recibo.', NADA],
  ['Emitimos nota fiscal, só para empresas.', NADA],
  ['Emitimos nota fiscal e parecer, exceto para quem tem convênio.', NADA],
  ['Emitimos nota fiscal e parecer, salvo para plano de saúde.', NADA],
  ['Talvez emitamos nota fiscal em breve.', NADA],
  ['Pretendemos emitir parecer no futuro.', NADA],
  ['Nota fiscal e parecer.', NADA],
  ['Quem pedir terá nota fiscal.', NADA],
  ['A clínica emite recibo.', NADA],
];

/** [regra ensinada pela unidade, documentos que a trava de saída passa a liberar com a chave ligada] — o caminho inteiro (veto, plural, frase, documentos). */
export type CasoDeRegra = [regra: string, docs: string[]];
const R = (resto: string): string => `Convênio: não atendemos pelo plano. ${resto}`;
export const REGRAS: CasoDeRegra[] = [
  [`Convênio: não atendemos pelo plano; quem tem convênio paga R$ 200. A clínica emite notas fiscais de todas as consultas.`, NF],
  [R('A clínica emite nota fiscal e parecer fisioterapêutico, sem garantir reembolso.'), NF_E_PARECER],
  [R('Emitimos nota fiscal. Parecer também.'), NF],
  [R('Emitimos recibo e parecer; notas fiscais, por enquanto, não.'), PARECER],
  [R('Emitimos nota fiscal, o que poderia parecer técnico demais.'), NF],
  [R('Emitimos nota fiscal; isso costuma parecer técnico, mas ajuda.'), NF],
  [R('Não emitimos notas fiscais nem parecer.'), NADA],
  [R('A clínica não emite notas fiscais, só recibo.'), NADA],
  [R('Notas fiscais: não emitimos.'), NADA],
  [R('Emitimos recibo; notas fiscais, não.'), NADA],
  [R('Emitimos recibo; nota fiscal, não.'), NADA],
  [R('Emitimos recibo, mas notas fiscais não.'), NADA],
  [R('Emitimos só recibo (notas fiscais não).'), NADA],
  [R('A clínica emite recibo; notas fiscais não emitimos.'), NADA],
  [R('Notas fiscais e parecer: não. Emitimos recibo.'), NADA],
  [R('Nota fiscal só para empresa; para pessoa física, emitimos recibo.'), NADA],
  [R('Emitimos recibo.\nNotas fiscais não.'), NADA],
  [R('Emitimos recibo e\nnotas\nfiscais não.'), NADA],
  [R('Emitimos recibo.'), NADA],
];
