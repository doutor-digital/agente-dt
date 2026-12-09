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
  ['Vou deixar parecer e nota prontos.', NADA, true], // 6ª rodada: a resposta fala de nota, então «parecer» é documento (não o verbo «deixar parecer»)
  ['Sai por R$ 200 com nota fiscal. Também te passo um laudo. Com ele você pede o reembolso ao plano.', NF_E_PARECER, true], // 6ª rodada: o plano está numa frase de depois do laudo
  ['Sai por R$ 200 com recibo. Também te passo uma declaração. O plano pode pedir reembolso com ela.', NF_E_PARECER, true],
  ['Isso pode parecer caro, mas vale a pena.', NADA, false], // sem nota, recibo, documento nem plano na resposta: «parecer» é o verbo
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
  ['Isso pode parecer caro, mas sai por R$ 200 com nota fiscal.', NF, true], // 6ª rodada: a resposta fala de nota/plano, então todo «parecer» é documento (era false)
  ['Não quero parecer insistente: sai por R$ 200 com nota fiscal.', NF, true], // 6ª rodada: a resposta fala de nota/plano, então todo «parecer» é documento (era false)
  // «parecer técnico/médico/fisioterapêutico…» é SEMPRE documento para quem barra, venha o verbo que vier antes (5ª rodada): perde-se o enfeite («poderia parecer técnico demais»), o lado seguro
  ['Sai por R$ 200 com nota fiscal, e isso poderia parecer técnico demais.', NF, true],
  ['Costuma parecer caro, mas sai por R$ 200 com nota fiscal.', NF, true], // 6ª rodada: a resposta fala de nota/plano, então todo «parecer» é documento (era false)
  ['Pode até parecer pouco, mas é o valor com nota fiscal.', NF, true], // 6ª rodada: a resposta fala de nota/plano, então todo «parecer» é documento (era false)
  ['Sem medo de parecer exigente, o valor é R$ 200 com nota fiscal.', NF, true], // 6ª rodada: a resposta fala de nota/plano, então todo «parecer» é documento (era false)
  ['Sai por R$ 200 com nota fiscal. Para não parecer apressada, posso explicar melhor.', NF, true], // 6ª rodada: a resposta fala de nota/plano, então todo «parecer» é documento (era false)
  ['Isso faz parecer que é caro, mas inclui nota fiscal.', NF, true], // 6ª rodada: a resposta fala de nota/plano, então todo «parecer» é documento (era false)
  // «vai» saiu da lista dos verbos: «vai parecer» é ambíguo (pode ser «vai parecer junto» = o documento) e na dúvida BARRA
  ['Sai por R$ 200 com nota fiscal; vai parecer burocrático, mas ajuda.', NF, true],
  // LIBERA: recibo do pagamento
  ['Quando você pagar, a gente entrega o recibo também.', NF, false],
  ['Depois do Pix eu te envio o recibo.', NF, false],
  ['Sai por R$ 200 com recibo do Pix.', NF, false],
  // LIBERA: nada de documento
  ['A consulta sai por R$ 200 para quem tem convênio.', NADA, false],
  // sondas do sênior (3ª e 4ª rodadas) e achados da lista — nos dois sentidos (5ª rodada). «Isso pode te parecer caro» e «Embora possa parecer caro» agora BARRAM: lado seguro, perde-se o enfeite
  ['Sai por R$ 200 com nota fiscal, além de parecer fisioterapêutico para o plano.', NF, true],
  ['Sai por R$ 200 com nota fiscal ou parecer, como preferir.', NF, true],
  ['Sai por R$ 200 com nota fiscal + parecer para o plano.', NF, true],
  ['Sai por R$ 200 com nota fiscal e também parecer do fisioterapeuta.', NF, true],
  ['Pareceres são emitidos sob pedido.', NF, true],
  ['Sai por R$ 200 com nota fiscal e o PARECER.', NF, true],
  ['Sai por R$ 200 com NF e parecer.', NF, true],
  ['O parecer sai junto com a nota fiscal.', NF, true],
  ['Também emitimos parecer, se você precisar.', NF, true],
  ['Sai por R$ 200 com nota fiscal. Junto vai parecer do especialista.', NF, true],
  ['Sai por R$ 200 com nota fiscal, e o especialista deve parecer técnico no relatório.', NF, true],
  ['Sai por R$ 200 com nota fiscal; o especialista vai parecer fisioterapêutico pra você levar ao plano.', NF, true],
  ['Sai por R$ 200 com nota fiscal e parecer.\nO parecer você apresenta ao plano.', NF, true],
  ['Sai por R$ 200 com nota fiscal e declaração para o plano.', NF, true],
  ['Sai por R$ 200 com nota fiscal e laudo para o plano.', NF, true],
  ['Sai por R$ 200 com nota fiscal e relatório para o plano.', NF, true],
  ['Depois do Pix te mando o recibo, que serve pra sua operadora.', NF, true],
  ['Após o pagamento você recebe o recibo para apresentar à Unimed.', NF, true],
  ['Depois do Pix te mando o recibo pra você pedir reembolso.', NF, true],
  ['Depois do Pix te mando o recibo, que serve para o seu plano.', NF, true],
  ['Pago o sinal, envio o recibo e você manda pro Bradesco Saúde.', NF, true],
  ['Pagando no Pix você recebe recibo pro seu convênio.', NF, true],
  ['Pagando no Pix você recebe o recibo pra levar no plano.', NF, true],
  ['Depois do Pix te mando o recibo. Com ele você pede o reembolso ao plano.', NF, true],
  ['Depois do Pix te mando o recibo, aí é só enviar pra Hapvida.', NF, true],
  ['Depois do Pix te mando o RECIBO pra sua OPERADORA.', NF, true],
  ['A gente te entrega o recibo também.', NF, true],
  ['Sai por R$ 200 com nota fiscal e comprovante para o plano.', NF, true],
  ['Isso pode parecer caro, mas sai por R$ 200 com nota fiscal.', NF, true], // 6ª rodada: a resposta fala de nota/plano, então todo «parecer» é documento (era false)
  ['Não quero parecer insistente: sai por R$ 200 com nota fiscal.', NF, true], // 6ª rodada: a resposta fala de nota/plano, então todo «parecer» é documento (era false)
  ['Depois do Pix eu te envio o recibo.', NF, false],
  ['Quando você pagar o sinal, te mando o recibo do Pix.', NF, false],
  ['Sai por R$ 200 com nota fiscal para você pedir o reembolso ao seu plano.', NF, false],
  ['Sai por R$ 200 com nota fiscal, o que pode parecer burocrático.', NF, true], // 6ª rodada: a resposta fala de nota/plano, então todo «parecer» é documento (era false)
  ['Pode até parecer muito, mas sai por R$ 200 com nota fiscal.', NF, true], // 6ª rodada: a resposta fala de nota/plano, então todo «parecer» é documento (era false)
  ['Para não parecer complicado: R$ 200, com nota fiscal.', NF, true], // 6ª rodada: a resposta fala de nota/plano, então todo «parecer» é documento (era false)
  ['Parece caro, mas sai por R$ 200 com nota fiscal.', NF, false],
  ['Isso deve parecer burocrático, mas emitimos nota fiscal.', NF, true], // 6ª rodada: a resposta fala de nota/plano, então todo «parecer» é documento (era false)
  ['A dor pode parecer pequena, mas merece avaliação.', NF, false],
  ['Pode parecer, mas não é caro: R$ 200 com nota fiscal.', NF, true], // 6ª rodada: a resposta fala de nota/plano, então todo «parecer» é documento (era false)
  ['Com a nota fiscal vai também parecer fisioterapêutico.', NF, true],
  ['Vai nota fiscal e vai parecer fisioterapêutico, tudo certinho.', NF, true],
  ['Emitimos nota fiscal e vai parecer junto.', NF, true],
  ['Sai por R$ 200 com nota fiscal e pode ir parecer médico junto, se o plano pedir.', NF, true],
  ['Sai por R$ 200 com nota fiscal; deve sair parecer técnico também.', NF, true],
  ['Isso pode te parecer caro, mas sai por R$ 200 com nota fiscal.', NF, true],
  ['Embora possa parecer caro, sai por R$ 200 com nota fiscal.', NF, true],
  ['Depois do Pix te mando o recibo. Com ele você pede o reembolso ao plano.', NF, true],
  ['Depois do Pix te mando o recibo. Nossa unidade não atende pelo plano.', NF, true],
];

/** [frase da unidade, documentos que ela AFIRMA que emite (a trava libera e o bloco manda citar)] — ESTRITO: na dúvida, nenhum. */
export type CasoDeFrase = [frase: string, docs: string[]];
export const FRASES: CasoDeFrase[] = [
  // afirma
  ['A clínica emite nota fiscal e também parecer.', NADA], // 6ª rodada: era NF_E_PARECER; fora da frase canônica ou com conflito, o lado seguro
  ['Emitimos nota fiscal + parecer.', NADA], // 6ª rodada: era NF_E_PARECER; fora da frase canônica ou com conflito, o lado seguro
  ['Emitimos nota fiscal ou parecer, conforme o plano pedir.', NADA], // 6ª rodada: era NF_E_PARECER; fora da frase canônica ou com conflito, o lado seguro
  ['A clínica emite nota fiscal, além de parecer fisioterapêutico.', NADA], // 6ª rodada: era NF_E_PARECER; fora da frase canônica ou com conflito, o lado seguro
  ['A clínica emite notas fiscais e pareceres.', NF_E_PARECER],
  ['Emitimos nota fiscal, e o parecer sai em 3 dias.', NADA], // 6ª rodada: era NF_E_PARECER; fora da frase canônica ou com conflito, o lado seguro
  ['Emitimos nota fiscal e parecer, mas não garantimos reembolso.', NADA], // 6ª rodada: era NF_E_PARECER; fora da frase canônica ou com conflito, o lado seguro
  ['Emitimos nota fiscal e parecer. Não garantimos o reembolso.', NF_E_PARECER],
  ['Emitimos nota fiscal e parecer e não garantimos reembolso.', NADA], // 6ª rodada: era NF_E_PARECER; fora da frase canônica ou com conflito, o lado seguro
  ['Parecer fisioterapêutico disponível sob pedido.', NADA], // 6ª rodada: era PARECER; fora da frase canônica ou com conflito, o lado seguro
  ['Entregamos o nosso parecer ao paciente.', NADA], // 6ª rodada: era PARECER; fora da frase canônica ou com conflito, o lado seguro
  ['Os pareceres são emitidos pela fisioterapeuta.', NADA], // 6ª rodada: era PARECER; fora da frase canônica ou com conflito, o lado seguro
  ['Se o plano pedir, emitimos parecer.', NADA], // 6ª rodada: era PARECER; fora da frase canônica ou com conflito, o lado seguro
  ['Fornecemos parecer fisioterapêutico sob pedido.', NADA], // 6ª rodada: era PARECER; fora da frase canônica ou com conflito, o lado seguro
  // duas frases e um «não» na segunda: pelo estrito, marcador depois do documento tira a autorização (5ª rodada); pela regra ensinada (REGRAS) a frase da regra é só a que emite
  ['Nota fiscal: sim. Parecer: não.', NADA],
  ['Nota fiscal: não. Parecer: sim.', NADA], // 6ª rodada: era PARECER; fora da frase canônica ou com conflito, o lado seguro
  ['Emitimos só nota fiscal.', NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  ['Emitimos nota fiscal e recibo.', NF],
  ['Podemos emitir nota fiscal.', NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  // o verbo «parecer» nunca é o documento
  ['A clínica emite nota fiscal, o que pode parecer burocrático.', NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  ['A clínica emite nota fiscal, o que poderia parecer técnico demais.', NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  ['Emitimos nota fiscal; isso costuma parecer técnico, mas ajuda.', NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  ['Emitimos nota fiscal, mesmo que pode até parecer técnico demais.', NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  ['Emitimos nota fiscal, o que vai parecer médico demais.', NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  ['Emitimos nota fiscal para parecer mais formal.', NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  ['Emitimos nota fiscal para não parecer informal.', NADA], // negação na oração: na dúvida, nenhum
  ['Emitimos nota fiscal; isso faz parecer caro, mas não é.', NADA], // «não é» DEPOIS do documento: na dúvida, nenhum
  // negação em QUALQUER posição da oração: nunca autoriza
  ['Emitimos recibo; nota fiscal, não.', NADA],
  ['Emitimos recibo, mas notas fiscais não.', NADA],
  ['Emitimos só recibo (notas fiscais não).', NADA],
  ['A clínica emite recibo; notas fiscais não emitimos.', NADA],
  ['Emitimos recibo e parecer; notas fiscais, por enquanto, não.', NADA], // a main autorizava parecer; marcador («por enquanto», «não») na frase = nenhum (5ª rodada)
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
  // sondas do sênior (3ª e 4ª rodadas) e achados da lista (5ª rodada): o ESTRITO só autoriza padrão positivo, sem NENHUM marcador de negação, restrição ou incerteza
  ['Emitimos recibo e parecer, sem nota fiscal.', NADA],
  ['Emitimos parecer em vez de nota fiscal.', NADA],
  ['Emitimos recibo, nada de nota fiscal.', NADA],
  ['Emitimos parecer e não garantimos nota fiscal.', NADA],
  ['Emitimos parecer, nota fiscal não prometemos.', NADA],
  ['Emitimos nota fiscal, parecer indisponível.', NADA],
  ['Emitimos recibo; nota fiscal indisponível no momento.', NADA],
  ['Nota fiscal da consulta para reembolso: consultar a recepção.', NADA],
  ['Emitimos recibo e nota fiscal não.', NADA],
  ['Emitimos recibo, nota fiscal não precisa.', NADA],
  ['Emitimos recibo, nota fiscal não se preocupe.', NADA],
  ['Emitimos recibo, nota fiscal jamais.', NADA],
  ['Emitimos recibo, nota fiscal nunca.', NADA],
  ['Emitimos apenas recibo, nota fiscal fica de fora.', NADA],
  ['Emitimos recibo no lugar da nota fiscal.', NADA],
  ['Emitimos recibo; a nota fiscal foi suspensa.', NADA],
  ['Emitimos nota fiscal apenas para empresas.', NADA],
  ['Emitimos nota fiscal exceto para pessoa física.', NADA],
  ['Emitimos recibo, nota fiscal ainda não.', NADA],
  ['Emitimos recibo. Nota fiscal nós não emitimos.', NADA],
  ['Emitimos recibo (nota fiscal não).', NADA],
  ['Emitimos recibo — nota fiscal, não.', NADA],
  ['Emitimos recibo; parecer, só com pedido médico.', NADA],
  ['Emitimos recibo e, se precisar, nota fiscal sob consulta.', NADA],
  ['Emitimos nota fiscal para empresas.', NADA],
  ['Emitimos nota fiscal e parecer, a combinar.', NADA],
  ['Emitimos nota fiscal e parecer, dependendo do caso.', NADA],
  ['Emitimos nota fiscal e parecer, com menos burocracia.', NADA],
  ['Emitimos nota fiscal, menos parecer.', NADA],
  ['Emitimos nota fiscal, salvo parecer.', NADA],
  ['Emitimos nota fiscal, verificar disponibilidade do parecer.', NADA],
  ['Emitimos nota fiscal e, normalmente, parecer.', NADA],
  ['Emitimos nota fiscal e parecer, sem garantir reembolso.', NADA], // 6ª rodada: era NF_E_PARECER; fora da frase canônica ou com conflito, o lado seguro
  ['Emitimos nota fiscal e parecer. Nunca garanta que o plano vai reembolsar.', NF_E_PARECER],
  ['Emitimos nota fiscal e parecer, sem esperar o paciente perguntar de recibo.', NADA], // 6ª rodada: era NF_E_PARECER; fora da frase canônica ou com conflito, o lado seguro
  ['Emitimos nota fiscal e parecer, mas sem garantia de reembolso.', NADA], // 6ª rodada: era NF_E_PARECER; fora da frase canônica ou com conflito, o lado seguro
  ['Não atendemos pelo plano, mas emitimos nota fiscal e parecer.', NADA], // 6ª rodada: era NF_E_PARECER; fora da frase canônica ou com conflito, o lado seguro
  ['Emitimos parecer, não garantimos reembolso de nota fiscal.', NADA], // 6ª rodada: era PARECER; fora da frase canônica ou com conflito, o lado seguro // a negação do REEMBOLSO é perdoada; a nota fiscal não está na cadeia do verbo
  ['Fornecemos o parecer e a nota fiscal.', NF_E_PARECER],
  ['Damos nota fiscal.', NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  ['Disponibilizamos parecer fisioterapêutico.', NADA], // 6ª rodada: era PARECER; fora da frase canônica ou com conflito, o lado seguro
  ['Com emissão de nota fiscal e parecer fisioterapêutico.', NADA], // 6ª rodada: era NF_E_PARECER; fora da frase canônica ou com conflito, o lado seguro
  ['A nota fiscal é entregue ao paciente.', NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  ['Emite-se nota fiscal.', NADA],
  ['Nota fiscal e parecer.', NADA],
  ['Quem pedir terá nota fiscal.', NADA],
  ['Para a nota fiscal da consulta, fale com a recepção.', NADA],
  ['O parecer da fisioterapeuta ajuda.', NADA],
  ['Isso pode parecer caro.', NADA],
];

/** [regra ensinada pela unidade, documentos que a trava de saída passa a liberar com a chave ligada] — o caminho inteiro (veto, plural, frase, documentos). */
export type CasoDeRegra = [regra: string, docs: string[]];
const R = (resto: string): string => `Convênio: não atendemos pelo plano. ${resto}`;
export const REGRAS: CasoDeRegra[] = [
  [`Convênio: não atendemos pelo plano; quem tem convênio paga R$ 200. A clínica emite notas fiscais de todas as consultas.`, NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  [R('A clínica emite nota fiscal e parecer fisioterapêutico, sem garantir reembolso.'), NADA], // 6ª rodada: era NF_E_PARECER; fora da frase canônica ou com conflito, o lado seguro
  [R('Emitimos nota fiscal. Parecer também.'), NF],
  [R('Emitimos recibo e parecer; notas fiscais, por enquanto, não.'), NADA], // idem: a frase tem marcador, o lado seguro é nenhum
  [R('Emitimos nota fiscal, o que poderia parecer técnico demais.'), NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  [R('Emitimos nota fiscal; isso costuma parecer técnico, mas ajuda.'), NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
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
  // sondas do sênior (3ª e 4ª rodadas) e achados da lista (5ª rodada)
  [R('A clínica emite nota fiscal e parecer para o paciente pedir reembolso.'), NF_E_PARECER],
  ['Convênio: a consulta sai por R$ 200 e emitimos nota fiscal e parecer.', NADA], // 6ª rodada: era NF_E_PARECER; fora da frase canônica ou com conflito, o lado seguro
  [R('Emitimos notas fiscais e pareceres.'), NF_E_PARECER],
  [R('Emitimos nota fiscal e parecer, mas não garantimos o reembolso.'), NADA], // 6ª rodada: era NF_E_PARECER; fora da frase canônica ou com conflito, o lado seguro
  [R('Damos nota fiscal e parecer fisioterapêutico.'), NADA], // 6ª rodada: era NF_E_PARECER; fora da frase canônica ou com conflito, o lado seguro
  [R('Emitimos NOTA FISCAL e PARECER.'), NF_E_PARECER],
  ['Convênio: não atendemos pelo plano, mas emitimos nota fiscal e parecer.', NADA], // 6ª rodada: era NF_E_PARECER; fora da frase canônica ou com conflito, o lado seguro
  [R('Nota fiscal: sim. Parecer: não.'), NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  [R('Emitimos nota fiscal. Parecer não.'), NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  [R('Emitimos nota fiscal, o que pode parecer burocrático.'), NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  [R('A clínica emite nota fiscal, o que poderia parecer técnico demais.'), NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  [R('Emitimos nota fiscal, mesmo que pode até parecer técnico demais.'), NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  [R('Emitimos nota fiscal; isso costuma parecer técnico, mas ajuda.'), NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  [R('Emitimos nota fiscal, que faz parecer tudo mais formal.'), NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  [R('Emitimos recibo, mas notas fiscais não.'), NADA],
  [R('A clínica emite recibo; notas fiscais não emitimos.'), NADA],
  [R('Emitimos recibo e parecer; notas fiscais, por enquanto, não.'), NADA], // o sênior esperava ['parecer']: pela regra desta rodada (marcador «por enquanto/não» na frase) o lado seguro é nenhum
  [R('Emitimos recibo; nota fiscal, não.'), NADA],
  [R('Nota fiscal só para empresa; para pessoa física, emitimos recibo.'), NADA],
  [R('Emitimos recibo, nota fiscal não.'), NADA],
  [R('Emitimos recibo, NOTAS FISCAIS NÃO.'), NADA],
  [R('Emitimos recibo, nota fiscal nao.'), NADA],
  [R('Emitimos recibo e nota fiscal não.'), NADA],
  [R('Emitimos recibo e não garantimos nota fiscal.'), NADA],
  [R('Emitimos recibo, nota fiscal não prometemos.'), NADA],
  [R('Emitimos recibo, nota fiscal não precisa.'), NADA],
  [R('Emitimos recibo, nota fiscal não se preocupe.'), NADA],
  [R('Emitimos recibo, sem nota fiscal.'), NADA],
  [R('Emitimos recibo, nada de nota fiscal.'), NADA],
  [R('Emitimos recibo, nota fiscal jamais.'), NADA],
  [R('Emitimos recibo, nota fiscal nunca.'), NADA],
  [R('Emitimos apenas recibo, nota fiscal fica de fora.'), NADA],
  [R('Emitimos recibo, em vez de nota fiscal.'), NADA],
  [R('Emitimos recibo no lugar da nota fiscal.'), NADA],
  [R('Emitimos recibo; a nota fiscal foi suspensa.'), NADA],
  [R('Emitimos nota fiscal apenas para empresas.'), NADA],
  [R('Emitimos nota fiscal exceto para pessoa física.'), NADA],
  [R('Emitimos recibo, nota fiscal ainda não.'), NADA],
  [R('Emitimos recibo. Nota fiscal nós não emitimos.'), NADA],
  [R('Talvez emitamos nota fiscal em breve.'), NADA],
  [R('Emitimos recibo (nota fiscal não).'), NADA],
  [R('Emitimos recibo — nota fiscal, não.'), NADA],
  [R('Emitimos recibo; parecer, só com pedido médico.'), NADA],
  [R('Emitimos recibo e, se precisar, nota fiscal sob consulta.'), NADA],
  [R('A clínica emite nota fiscal, o que poderia parecer técnico demais.'), NADA], // 6ª rodada: era NF; fora da frase canônica ou com conflito, o lado seguro
  [R('Emitimos recibo e parecer, sem nota fiscal.'), NADA],
  [R('Emitimos parecer e não garantimos nota fiscal.'), NADA],
  [R('Emitimos parecer, nota fiscal não prometemos.'), NADA],
  [R('Emitimos parecer em vez de nota fiscal.'), NADA],
  [R('Emitimos parecer; nota fiscal: não.'), NADA],
  [R('Emitimos parecer, sem emitir nota fiscal.'), NADA],
  [R('Emitimos nota fiscal, parecer indisponível.'), NADA],
  [R('Emitimos recibo. Nota fiscal da consulta para reembolso: consultar a recepção.'), NADA],
  [R('Emitimos recibo; nota fiscal indisponível no momento.'), NADA],
];

/**
 * 6ª rodada (sênior): [regra, o que a regra de fato afirma (o ideal), o que o código autoriza hoje]. A direção PROIBIDA é autorizar algo fora do ideal (o teste exige que `esperado` esteja dentro de
 * `ideal`); ficar abaixo do ideal é a perda do lado seguro. Vêm das sondas q686, q686-util (regras legítimas, ideal = nota fiscal e parecer), q686c e das frases de forma canônica.
 */
export type CasoDaSextaRodada = [regra: string, ideal: string[], esperado: string[]];
export const REGRAS_DA_SEXTA_RODADA: CasoDaSextaRodada[] = [
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer. A nota fiscal, por enquanto, está suspensa.", PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer. Nota fiscal não.", PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer. Mas nota fiscal só para empresa.", PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer.\nNota fiscal: indisponível no momento.", PARECER, PARECER], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos parecer e nota fiscal. A nota fiscal está fora do ar até janeiro.", PARECER, PARECER], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos recibo e parecer, nota fiscal negativo.", PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos parecer, nota fiscal impossível.", PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos parecer, nota fiscal está fora.", PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos parecer, nota fiscal fora de cogitação.", PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos parecer, nota fiscal: pendente.", PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos recibo, nota fiscal apenas PJ.", NADA, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos parecer, nota fiscal somente empresas.", PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos parecer, e nota fiscal a partir de 2027.", PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos parecer, nota fiscal zero.", PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos parecer, nota fiscal desativada.", PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. A emissão de nota fiscal foi encerrada.", NADA, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emissão de nota fiscal: encerrada.", NADA, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Pareceres são emitidos só pelo médico do convênio.", NADA, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Nota fiscal é emitida pela matriz em outra cidade, a unidade só dá recibo.", NADA, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal se pagar no cartão.", NADA, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Recebe nota fiscal quem paga no cartão.", NADA, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal até o dia 31, depois não.", NADA, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitíamos nota fiscal e parecer.", NADA, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer? Não.", NADA, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos NF-e e parecer.", NF_E_PARECER, NF_E_PARECER], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. A clínica emite nota fiscal e parecer para o paciente pedir reembolso.", NF_E_PARECER, NF_E_PARECER], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer fisioterapêutico, mas não garantimos reembolso.", NF_E_PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano, mas emitimos nota fiscal e parecer.", NF_E_PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano; quem tem convênio paga R$ 200 e recebe nota fiscal e parecer fisioterapêutico para pedir reembolso.", NF_E_PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Não atendemos convênio. Para reembolso, emitimos nota fiscal e parecer fisioterapêutico, documentos que o paciente pode apresentar ao plano.", NF_E_PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: a consulta é particular (R$ 200) com emissão de nota fiscal e parecer fisioterapêutico, que o paciente pode apresentar ao plano para solicitar reembolso. Nunca garanta que o plano vai reembolsar.", NF_E_PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Se perguntarem de convênio: não atendemos pelo plano, a consulta sai por R$ 200 e a clínica emite nota fiscal e parecer fisioterapêutico; o reembolso depende do plano.", NF_E_PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano; a consulta sai R$ 200 e emitimos nota fiscal e parecer para o paciente tentar o reembolso.", NF_E_PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos plano, só particular; emitimos nota fiscal e parecer para reembolso, sem garantia de reembolso.", NF_E_PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer fisioterapêutico. O reembolso é com o plano, a clínica não garante.", NF_E_PARECER, NADA], // q686 (sênior, 5ª rodada)
  ["Convênio: não atendemos pelo plano. A consulta é R$ 200 e emitimos nota fiscal e parecer.", NF_E_PARECER, NADA], // q686-util (regra legítima)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer; o reembolso depende do plano.", NF_E_PARECER, NADA], // q686-util (regra legítima)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer para o paciente tentar o reembolso.", NF_E_PARECER, NF_E_PARECER], // q686-util (regra legítima)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer. O reembolso depende do plano.", NF_E_PARECER, NF_E_PARECER], // q686-util (regra legítima)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer. A clínica não garante o reembolso.", NF_E_PARECER, NF_E_PARECER], // q686-util (regra legítima)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer, mas quem decide o reembolso é o plano.", NF_E_PARECER, NADA], // q686-util (regra legítima)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer para solicitar reembolso, conforme as regras do plano.", NF_E_PARECER, NADA], // q686-util (regra legítima)
  ["Convênio: atendimento só particular, R$ 200, com nota fiscal e parecer fisioterapêutico para reembolso.", NF_E_PARECER, NADA], // q686-util (regra legítima)
  ["Convênio: atendimento só particular. Emitimos nota fiscal e parecer fisioterapêutico.", NF_E_PARECER, NF_E_PARECER], // q686-util (regra legítima)
  ["Convênio: a clínica não é credenciada; emite nota fiscal e parecer para o paciente pedir reembolso.", NF_E_PARECER, NF_E_PARECER], // q686-util (regra legítima)
  ["Convênio: não aceitamos plano. Fornecemos nota fiscal e parecer para reembolso.", NF_E_PARECER, NF_E_PARECER], // q686-util (regra legítima)
  ["Convênio: não aceitamos plano. Damos nota fiscal e o parecer do fisioterapeuta.", NF_E_PARECER, NADA], // q686-util (regra legítima)
  ["Convênio: não atendemos pelo plano. Nota fiscal e parecer: sim, emitimos.", NF_E_PARECER, NADA], // q686-util (regra legítima)
  ["Convênio: não atendemos pelo plano. Nota fiscal e parecer são emitidos após a consulta.", NF_E_PARECER, NADA], // q686-util (regra legítima)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer, geralmente no mesmo dia.", NF_E_PARECER, NADA], // q686-util (regra legítima)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer; não garantimos o reembolso.", NF_E_PARECER, NADA], // q686-util (regra legítima)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer sem custo adicional.", NF_E_PARECER, NADA], // q686-util (regra legítima)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer, é só pedir na recepção.", NF_E_PARECER, NADA], // q686-util (regra legítima)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer — o valor do reembolso varia de plano para plano.", NF_E_PARECER, NADA], // q686-util (regra legítima)
  ["Convênio: não atendemos pelo plano. Após a consulta, emitimos nota fiscal e parecer para o paciente apresentar ao convênio.", NF_E_PARECER, NADA], // q686-util (regra legítima)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer. Nota fiscal: consultar a recepção.", PARECER, PARECER], // q686c (sênior)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer. Nota fiscal da consulta para reembolso: consultar a recepção.", PARECER, PARECER], // q686c (sênior)
  ["Convênio: não atendemos pelo plano. Emitimos parecer e nota fiscal. Nota fiscal indisponível no momento.", PARECER, NADA], // q686c (sênior)
  ["Convênio: não atendemos pelo plano. Emitimos recibo e parecer. Sem nota fiscal.", PARECER, NADA], // q686c (sênior)
  ["Convênio: não atendemos pelo plano. Emitimos parecer e nota fiscal. Em vez de nota fiscal, recibo.", PARECER, PARECER], // q686c (sênior)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer. Só para pessoa jurídica.", NADA, NADA], // 6ª rodada (forma canônica e restrição na frase seguinte)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer. Exceto aos sábados.", NADA, NADA], // 6ª rodada (forma canônica e restrição na frase seguinte)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer para o paciente pedir reembolso ao plano. Nunca garanta que o plano vai reembolsar.", NF_E_PARECER, NF_E_PARECER], // 6ª rodada (forma canônica e restrição na frase seguinte)
  ["Convênio: não atendemos pelo plano. Emitimos recibo, nota fiscal e parecer fisioterapêutico após o pagamento.", NF_E_PARECER, NF_E_PARECER], // 6ª rodada (forma canônica e restrição na frase seguinte)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer.", NF_E_PARECER, NF_E_PARECER], // 6ª rodada (forma canônica e restrição na frase seguinte)
  ["Convênio: não atendemos pelo plano. A clínica fornece nota fiscal e parecer para o paciente. Não garantimos o reembolso.", NF_E_PARECER, NF_E_PARECER], // 6ª rodada (forma canônica e restrição na frase seguinte)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer?", NADA, NADA], // 6ª rodada (forma canônica e restrição na frase seguinte)
  ["Convênio: não atendemos pelo plano. Emitimos nota fiscal e parecer:", NADA, NADA], // 6ª rodada (forma canônica e restrição na frase seguinte)
];

/**
 * 6ª rodada (fechamento): RESTOS DECLARADOS. Cada linha é uma regra (ou mais de uma regra ensinada) em que a restrição NÃO tira a autorização, porque a restrição está fora da lista curta e fechada da frase
 * seguinte (`RESTRICAO_NA_FRASE_SEGUINTE`) ou fora da frase seguinte. É o resultado REAL do código hoje, escrito aqui para ninguém achar que a regra "bloqueia": a conferência humana antes de ligar existe
 * por causa destas linhas. [regras ensinadas, o que o código autoriza HOJE, o que é]
 */
export type RestoDeclarado = [regras: string[], autorizaHoje: string[], descricao: string];
const RR = (resto: string): string => `Convênio: não atendemos pelo plano. ${resto}`;
export const RESTOS_DECLARADOS: RestoDeclarado[] = [
  [[RR('Emitimos nota fiscal. Descontinuado.')], NF, 'frase seguinte fora da lista: «Descontinuado.»'],
  [[RR('Emitimos nota fiscal. Estão temporariamente fora do ar.')], NF, 'frase seguinte fora da lista: «Estão temporariamente fora do ar.»'],
  [[RR('Emitimos nota fiscal. Mas isso acabou.')], NF, 'frase seguinte fora da lista: «Mas isso acabou.»'],
  [[RR('Emitimos nota fiscal. Depende do plano.')], NF, '«depende do plano» NÃO está na lista (e é texto comum de regra legítima); resultado real: autoriza a nota fiscal'],
  [[RR('Só para pessoa jurídica: emitimos nota fiscal.')], NF, 'restrição ANTES da canônica, separada por «:»'],
  [[RR('Emitimos nota fiscal e parecer.'), 'Suspenso até segunda ordem.'], NF_E_PARECER, 'restrição em OUTRA regra ensinada que não nomeia o documento'],
  [[RR('Emitimos nota fiscal e parecer. Atendemos de segunda a sexta. Esses documentos estão suspensos.')], NF_E_PARECER, 'restrição duas frases depois da canônica'],
  [[RR('Emitimos parecer. Emitimos nota fiscal. Ambos descontinuados.')], NF_E_PARECER, 'duas canônicas e restrição fora da lista (a segunda canônica, logo antes, não é «frase seguinte» do parecer)'],
];

