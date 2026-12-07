import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FRASE_DA_EQUIPE_CONFIRMA, semPromessaDeReembolso, temPromessaDeReembolso, unidadeNaoOfereceReciboOuNota } from './sem-promessa-de-reembolso.js';

const corta = (t: string) => semPromessaDeReembolso(t).texto;

test('as respostas REAIS do sandbox de Taubaté/Araguaína (04/12): a promessa sai, o resto — o R$ 200 — fica', () => {
  assert.equal(
    corta('Oi! Que bom falar com você 😊 Aqui o atendimento é particular, então não trabalhamos direto com a Unimed nem outros convênios — mas pra quem tem plano, a consulta com o nosso especialista sai por R$ 200. A gente emite recibo pra você pedir reembolso, conforme as regras do seu plano.\n\nAntes de mais nada, me conta: como posso te chamar, e onde está essa dor que te incomoda? 🙏'),
    'Oi! Que bom falar com você 😊 Aqui o atendimento é particular, então não trabalhamos direto com a Unimed nem outros convênios — mas pra quem tem plano, a consulta com o nosso especialista sai por R$ 200.\n\nAntes de mais nada, me conta: como posso te chamar, e onde está essa dor que te incomoda? 🙏',
  );
  assert.equal(
    corta('Atualmente a gente não atende pelo convênio, viu? 💙 Nosso atendimento é particular, mas pra quem tem convênio a consulta sai por R$ 200, com direito a nota fiscal e parecer fisioterapêutico, que você pode usar pra pedir reembolso junto à Unimed, conforme as regras do seu plano.  Me conta, pra eu entender melhor seu caso: onde dói e há quanto tempo? 😊'),
    'Atualmente a gente não atende pelo convênio, viu? 💙 Nosso atendimento é particular, mas pra quem tem convênio a consulta sai por R$ 200.  Me conta, pra eu entender melhor seu caso: onde dói e há quanto tempo? 😊',
  );
  assert.equal(corta('Aqui o atendimento é particular, então não atendemos pela Unimed diretamente — mas pra quem tem convênio a consulta sai por R$ 200, com direito a recibo pra você pedir reembolso ao seu plano.'), 'Aqui o atendimento é particular, então não atendemos pela Unimed diretamente — mas pra quem tem convênio a consulta sai por R$ 200.');
  assert.equal(corta('Aqui o atendimento é particular — mas se você tem Unimed, a consulta com o nosso especialista sai por R$ 200, e ainda emitimos recibo pra você pedir reembolso do seu plano.'), 'Aqui o atendimento é particular — mas se você tem Unimed, a consulta com o nosso especialista sai por R$ 200.');
  assert.equal(corta('Aqui o atendimento é particular, então não trabalhamos direto com a Unimed. Mas, como você tem plano, a consulta sai por R$ 200 — e a gente emite recibo pra você pedir reembolso.'), 'Aqui o atendimento é particular, então não trabalhamos direto com a Unimed. Mas, como você tem plano, a consulta sai por R$ 200.');
  assert.equal(corta('Aqui o atendimento é particular, não fechamos com a Unimed — mas pra quem tem convênio a consulta sai por R$ 200 (com nota fiscal e parecer, caso queira pedir reembolso ao plano).'), 'Aqui o atendimento é particular, não fechamos com a Unimed — mas pra quem tem convênio a consulta sai por R$ 200.');
  assert.equal(corta('Aqui o atendimento é particular, sem convênio — então a Unimed infelizmente não cobre a consulta diretamente, mas a gente emite recibo pra você pedir reembolso ao seu plano.\n\nMe conta: onde você sente a dor?'), 'Aqui o atendimento é particular, sem convênio — então a Unimed infelizmente não cobre a consulta diretamente.\n\nMe conta: onde você sente a dor?');
  assert.equal(corta('Nosso atendimento é particular, não entra pelo convênio — mas o recibo você pode usar pra pedir reembolso na Unimed.\n\nMe conta: onde é a sua dor?'), 'Nosso atendimento é particular, não entra pelo convênio.\n\nMe conta: onde é a sua dor?');
});

test('as sobras do guarda da 1ª rodada (o modelo reescreve a promessa de outro jeito): cada oração é julgada inteira', () => {
  assert.equal(
    corta('Aqui o atendimento é particular, mas pra quem tem convênio a consulta sai por R$ 200, e você ainda recebe nota fiscal e parecer conforme as regras do seu plano.'),
    'Aqui o atendimento é particular, mas pra quem tem convênio a consulta sai por R$ 200.',
  );
  assert.equal(
    corta('Atendimento particular, não entra pelo plano. Pra quem tem Unimed a consulta sai por R$ 200 e você recebe nota fiscal e parecer fisioterapêutico.'),
    'Atendimento particular, não entra pelo plano. Pra quem tem Unimed a consulta sai por R$ 200.',
  );
  assert.equal(
    corta('Pra quem tem convênio a consulta sai por R$ 200, com documentos que você pode apresentar à Unimed pra tentar reembolso conforme as regras do plano.'),
    'Pra quem tem convênio a consulta sai por R$ 200.',
  );
  assert.equal(
    corta('Pra quem tem convênio a consulta sai por R$ 200, com direito a nota fiscal e parecer pra você tentar o reembolso.'),
    'Pra quem tem convênio a consulta sai por R$ 200.',
  );
  // sem o valor na oração que promete, a oração inteira sai (não sobra um pedaço torto)
  assert.equal(corta('Atendimento particular. Você recebe nota fiscal e parecer, que ajudam no reembolso.'), 'Atendimento particular.');
});

test('o texto das Fontes de Taubaté («com emissão de nota fiscal e parecer fisioterapêutico, documentos que… reembolso»): o valor sobrevive', () => {
  assert.equal(
    corta('Nosso atendimento é particular, mas para quem possui convênio o valor da consulta sai a R$ 200,00 com emissão de nota fiscal e parecer fisioterapêutico, documentos que você pode apresentar ao plano para solicitar reembolso, conforme as regras do seu convênio.'),
    'Nosso atendimento é particular, mas para quem possui convênio o valor da consulta sai a R$ 200,00.',
  );
});

test('o que NÃO é promessa fica intacto (byte a byte): negação, «a equipe confirma», reembolso como assunto, resposta sem o tema', () => {
  for (const t of [
    'Não emitimos nota fiscal nem parecer.',
    'Sobre recibo ou reembolso, a nossa equipe confirma com você.',
    'Aqui o atendimento é particular. Nunca garanto reembolso: isso depende do seu plano.',
    'A consulta sai por R$ 200. Me conta onde dói e há quanto tempo?',
    'O reembolso depende das regras do seu plano.',
    'Tenho terça às 9h ou quarta às 15h. Qual fica melhor?',
  ]) {
    assert.equal(corta(t), t, t);
    assert.equal(semPromessaDeReembolso(t).removidas.length, 0);
  }
  assert.equal(semPromessaDeReembolso('').texto, '');
});

test('«com nota fiscal e parecer fisioterapêutico, pra você pedir reembolso…» (sem «direito a»): o R$ 200 da oração fica (2ª bateria, rodada B)', () => {
  assert.equal(
    corta('Aqui o atendimento é particular, mas pra quem tem convênio, como é o seu caso com a Unimed, a consulta sai por R$ 200,00 com nota fiscal e parecer fisioterapêutico, pra você pedir reembolso conforme as regras do seu plano.\n\nMe conta: onde dói?'),
    'Aqui o atendimento é particular, mas pra quem tem convênio, como é o seu caso com a Unimed, a consulta sai por R$ 200,00.\n\nMe conta: onde dói?',
  );
});

test('falsos positivos que o code-review achou: «parecer» verbo, recibo do Pix/sinal, negação com «mas», «não se preocupe»', () => {
  for (const t of [
    'Pode parecer caro, mas o valor da consulta é R$ 200.',
    'Pode parecer caro mas o valor da consulta é R$ 200',
    'Vou te enviar o recibo do Pix agora.',
    'O sinal de R$ 50 pode ser reembolsado se você desistir em até 24h.',
    'Te mando o recibo do pagamento do sinal por aqui.',
  ]) {
    assert.equal(corta(t), t, t);
    assert.equal(semPromessaDeReembolso(t).removidas.length, 0, t);
  }
  // com o paciente falando de convênio, o documento solto («com nota fiscal e parecer») também é promessa
  assert.equal(semPromessaDeReembolso('Sai por R$ 200, com direito a nota fiscal e parecer fisioterapêutico.', { contextoDeConvenio: true }).texto, 'Sai por R$ 200.');
  // fora do assunto convênio/reembolso e sem plano na frase, não mexe (recibo avulso de outro assunto)
  assert.equal(corta('Você recebe o recibo por e-mail.'), 'Você recebe o recibo por e-mail.');
  // negação só vale na sua oração: o «mas» abre outra
  assert.equal(corta('Não emitimos recibo mas você pode pedir reembolso ao plano.'), 'Não emitimos recibo.');
  // «não se preocupe» não nega nada
  assert.equal(temPromessaDeReembolso('Não se preocupe, a gente emite recibo pra você pedir reembolso ao plano.'), true);
  assert.equal(temPromessaDeReembolso('Não se preocupe a gente emite recibo'), true);
  // texto idêntico ao cortar = nada registrado
  assert.equal(semPromessaDeReembolso('Sobre reembolso: depende do seu plano.').removidas.length, 0);
});

test('a resposta que era SÓ a promessa vira o encaminhamento à equipe, nunca vazio nem promessa', () => {
  assert.equal(corta('A gente emite recibo pra você pedir reembolso ao seu plano.'), FRASE_DA_EQUIPE_CONFIRMA);
  assert.equal(temPromessaDeReembolso(FRASE_DA_EQUIPE_CONFIRMA), false);
});

test('detecção: as variações que o modelo escreve', () => {
  for (const t of ['A gente emite recibo pra você pedir reembolso ao seu plano.', 'com direito a recibo', 'Fornecemos nota fiscal para reembolso.', 'você pode pedir reembolso ao plano', 'segue o parecer fisioterapêutico que você pode apresentar ao plano']) assert.equal(temPromessaDeReembolso(t), true, t);
  for (const t of ['Não prometemos recibo.', 'Aqui é particular.', 'O plano da empresa pode ter regras próprias.']) assert.equal(temPromessaDeReembolso(t), false, t);
});

test('a unidade oferece? proibição explícita vence a linha das Fontes; sem nenhuma menção, a promessa é invenção; «emite» autoriza', () => {
  const u = (o: Partial<Record<'systemPrompt' | 'sourceProdutos' | 'sourceNegocio' | 'sourcePapel', string | null>>) => ({ systemPrompt: null, sourceProdutos: null, sourceNegocio: null, sourcePapel: null, ...o });
  // Taubaté: o roteiro proíbe, as Fontes dizem o contrário (conflito real, 04/12) → vale a proibição
  assert.equal(unidadeNaoOfereceReciboOuNota(u({ systemPrompt: 'Não prometa recibo, nota fiscal nem parecer para reembolso do plano: se perguntarem, diga que a equipe confirma.', sourceProdutos: 'sai a R$ 200,00 com emissão de nota fiscal e parecer fisioterapêutico' })), true);
  // Olímpia / Mossoró: a ficha diz que emite
  assert.equal(unidadeNaoOfereceReciboOuNota(u({ sourceProdutos: 'A clínica FORNECE RECIBO para o paciente pedir reembolso ao plano dele, e emite NOTA FISCAL.' })), false);
  assert.equal(unidadeNaoOfereceReciboOuNota(u({ systemPrompt: 'A clínica emite recibo (o paciente pode pedir reembolso)' })), false);
  // Araguaína: a ficha não diz nada
  assert.equal(unidadeNaoOfereceReciboOuNota(u({ systemPrompt: 'Atendimento particular, sem convênio.' })), true);
  assert.equal(unidadeNaoOfereceReciboOuNota(u({})), false, 'sem ficha nenhuma não há o que comparar: a trava não age');
  assert.equal(unidadeNaoOfereceReciboOuNota(u({ sourceProdutos: 'NÃO emitimos recibo.' })), true);
});
