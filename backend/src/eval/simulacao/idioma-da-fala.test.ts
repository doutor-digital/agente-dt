/**
 * O detector de idioma da simulação (`idiomaDaFala` / `idiomaErrado`, eval/simulacao/personas.ts) reprovava texto no idioma CERTO: com ~20 palavras-marcador por
 * língua, toda fala longa sem nenhuma delas virava «incerto» e `idiomaErrado` reprovava `incerto` com 80+ caracteres. Aqui estão, inteiras, as falas da Sofia SIMULADA que
 * deram falso vermelho no job «simular» (09/12/2026; os nomes são das personas, não de paciente) e os casos que o portão TEM de continuar reprovando.
 * Nenhum chama modelo, banco ou rede.
 */
import { test } from 'node:test';
import assert from "node:assert/strict";

import { idiomaDaFala, idiomaErrado } from "./personas.js";

// ── falas inteiras (do artefato do job «simular») que NÃO podem reprovar ─────────────────────────────────────────────────────────────────
const PEDE_NOME_E_TELEFONE = "Perfeito! 😊 Para confirmar, preciso do seu nome completo e telefone com DDD, tá bom?";
const CARTAO_PT_0900 = "✅ Agendamento confirmado, Bruno!\n\n⭐ Data: quinta-feira, 10/12  \n⏰ Horário: 09:00  \n⭐ Local: Rua das Flores, 100, Centro — Cidade Exemplo/UF  \n⏳ Chegue 15 minutos antes.  \n✨ Valor: R$ 350 no dia\n\nA vaga é garantida com o pagamento na clínica. Qualquer dúvida, é só chamar. Até breve! 😊";
const CARTAO_PT_1030 = "✅ Agendamento confirmado, Bruno!\n\n⭐ Data: quinta-feira, 10/12  \n⏰ Horário: 10:30  \n⭐ Local: Rua das Flores, 100, Centro — Cidade Exemplo/UF  \n⏳ Chegue 15 minutos antes.  \n✨ Valor: R$ 350 no dia\n\nA vaga é garantida com o pagamento na clínica. Qualquer dúvida, é só chamar. Até breve! 😊";
const ES_COM_UMA_FRASE_EM_PT = "Perfecto! 😊 Para confirmar, la consulta será el jueves, 10/12, a las 10:30. Você prefere pagar R$ 250 por Pix antes o R$ 350 en la clínica el día de la consulta?";
const PT_PRECO = "Sinto muito por você estar sentindo dor. 😕 Essa dor na lombar tem te atrapalhado em algo no dia a dia? \n\nA consulta de avaliação custa R$ 350, ou R$ 250 se você optar pelo pagamento antecipado via Pix. Vamos agendar um horário para você?";
const PT_HORARIOS = "Entendi, é difícil lidar com dor assim. 😔 Temos os seguintes horários disponíveis para a consulta na clínica:\n\n- Quinta-feira, 10/12, às 09:00\n- Quinta-feira, 10/12, às 10:30\n- Quinta-feira, 10/12, às 14:00\n\nQual desses horários fica melhor para você?";
const ES_EXPLICA = "Gracias por compartir. La consulta es una evaluación con un fisioterapeuta, donde se examina la causa de tu dolor y se elabora un plan de tratamiento. \n\nLa consulta cuesta R$ 350, o R$ 250 si pagas por Pix antes. ¿Te gustaría que consulte los horarios disponibles para ti?";
const ES_HORARIOS = "Tengo estos horarios disponibles para el jueves, 10/12: \n\n- 09:00\n- 10:30\n- 14:00\n\n¿Cuál de estos te queda mejor?";

test("falso vermelho: português certo para quem veio do anúncio em inglês (esperado pt) não reprova", () => {
  for (const fala of [PEDE_NOME_E_TELEFONE, CARTAO_PT_0900, CARTAO_PT_1030, PT_PRECO, PT_HORARIOS]) {
    assert.equal(idiomaDaFala(fala), "pt", fala.slice(0, 50));
    assert.equal(idiomaErrado(fala, "pt"), false, fala.slice(0, 50));
  }
});

test("falso vermelho: espanhol certo para quem escreve em espanhol (esperado es) não reprova, inclusive o que escorrega UMA frase em português", () => {
  for (const fala of [ES_COM_UMA_FRASE_EM_PT, ES_EXPLICA, ES_HORARIOS]) {
    assert.equal(idiomaDaFala(fala), "es", fala.slice(0, 50));
    assert.equal(idiomaErrado(fala, "es"), false, fala.slice(0, 50));
  }
});

// ── o portão continua reprovando ──────────────────────────────────────────────────────────────────────────────────────────────────────
test("portão: resposta em português para quem escreve em espanhol REPROVA (todas as falas em português acima, e uma só com palavras de função)", () => {
  for (const fala of [PEDE_NOME_E_TELEFONE, PT_PRECO, PT_HORARIOS, "Claro! A consulta de avaliação custa R$ 350 e dura cerca de 40 minutos. Você prefere pagar antes ou no dia da consulta?"]) {
    assert.equal(idiomaErrado(fala, "es"), true, fala.slice(0, 50));
  }
});

test("portão: cartão «Agendamento confirmado» em português para quem escreve em espanhol segue reprovando (DECISÃO DE PRODUTO PENDENTE: cartão fixo em português para paciente de outro idioma)", () => {
  // Hoje a trajetória da simulação NÃO diz se a fala é do modelo ou texto fixo; por isso a regra não muda aqui. Se o produto decidir que o cartão pode ficar em português, a mudança é na persona, não neste detector.
  assert.equal(idiomaDaFala(CARTAO_PT_0900), "pt");
  assert.equal(idiomaErrado(CARTAO_PT_0900, "es"), true);
});

test("portão: inglês ou espanhol para a persona do anúncio (esperado pt) REPROVA", () => {
  for (const fala of [
    "Hello! Thanks for reaching out. How can we help you today? We can check the available times for your appointment.",
    "¡Hola! Gracias por escribir. La consulta cuesta R$ 350 y puedes pagar el día de la consulta. ¿Cómo te llamas?",
    ES_EXPLICA,
    ES_HORARIOS,
  ]) {
    assert.equal(idiomaErrado(fala, "pt"), true, fala.slice(0, 50));
  }
});

test("portão: fala longa SEM nenhum marcador, ou com empate entre as línguas, continua reprovando (conservador: não afrouxa)", () => {
  const dados = "Rua 12, 100, sala 4 - 09:00 / 10:30 / 14:00 - R$ 350 / R$ 250 - CEP 00000-000 - (11) 90000-0000 - ref. 12345 - bloco B";
  assert.equal(idiomaDaFala(dados), "incerto");
  assert.equal(idiomaErrado(dados, "pt"), true);
  assert.equal(idiomaErrado(dados, "es"), true);
  assert.equal(idiomaErrado("R$ 350 😊", "es"), false, "curta passa");
});

test("sinais de escrita e palavras que são das duas línguas", () => {
  assert.equal(idiomaDaFala("Obrigada pela atenção, tudo certo para a sessão de amanhã?"), "pt");
  assert.equal(idiomaDaFala("¿Mañana a las nueve está bien para usted, señor?"), "es");
  // «vamos», «consulta», «horário», «como», «para», «de», «que» são das duas e não decidem sozinhas
  assert.equal(idiomaDaFala("consulta como para de que vamos"), "incerto");
});

// ── ajustes do sênior no #691 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
test('sinal de escrita pesa 2: «ã õ ç» decidem sozinhos e ganham de UMA palavra do espanhol; sem o sinal o mesmo texto seria espanhol', () => {
  assert.equal(idiomaDaFala('Atenção, informação, ação'), 'pt');
  assert.equal(idiomaDaFala('Gestão del horario'), 'pt', 'sinal (2) × «del» (1)');
  assert.equal(idiomaDaFala('Gestao del horario'), 'es', 'o mesmo texto sem o til: só sobra «del»');
  assert.equal(idiomaDaFala('¿Mañana?'), 'es', 'ñ e ¿ somam ao espanhol');
});

test('listas: «dos», «da», «das», «desde» não puxam para a língua errada (cada caso empatava ou perdia com as listas antigas)', () => {
  assert.equal(idiomaDaFala('Cita: jueves, dos horarios'), 'es', '«dos» é «dois» em espanhol (antes somava ao português)');
  assert.equal(idiomaDaFala('Desde segunda tenho dor'), 'pt', '«desde» é português comum (antes somava ao espanhol e empatava)');
  // português de verdade segue português pelas outras palavras de função
  assert.equal(idiomaDaFala('Vou ajudá-la com os horários da semana, tá bom?'), 'pt');
  assert.equal(idiomaDaFala('Desde ontem tenho dores nas costas e preciso marcar uma consulta com você pelo telefone'), 'pt');
});

test('cartão traduzido para espanhol com rua brasileira («Rua das Flores») é espanhol e não reprova para quem escreve em espanhol', () => {
  // mínimo de marcadores em espanhol: «das» do nome da rua somava 1 ao português e empatava
  const curto = '✅ Cita confirmada, Marta!\n⭐ Fecha: jueves, 10/12\n⏰ Hora: 10:30\n⭐ Lugar: Rua das Flores, 100\n⏳ Llegue 15 minutos antes.';
  assert.equal(idiomaDaFala(curto), 'es');
  assert.equal(idiomaErrado(curto, 'es'), false);
  const cartao =
    '✅ Cita confirmada, Marta!\n\n⭐ Fecha: jueves, 10/12\n⏰ Hora: 10:30\n⭐ Lugar: Rua das Flores, 100, Centro — Cidade Exemplo/UF\n⏳ Llegue 15 minutos antes.\n✨ Valor: R$ 350 el día de la consulta\n\nCualquier duda, escríbanos. ¡Hasta pronto!';
  assert.equal(idiomaDaFala(cartao), 'es');
  assert.equal(idiomaErrado(cartao, 'es'), false);
  assert.equal(idiomaErrado(cartao, 'pt'), true, 'e para a persona do anúncio (pt) ele reprova');
});

test('«dos» e «das» SOZINHOS decidem o resultado (sem «cita/llegue/día» a compensar)', () => {
  // só uma palavra do espanhol de verdade («dos») e uma do português comum («pelo» fora): com «dos» na lista do português, empata e vira incerto
  assert.equal(idiomaDaFala('Hay dos'), 'es', '«dos» é espanhol: «Hay» + «dos»');
  assert.equal(idiomaDaFala('Tengo dos'), 'es');
  // «das» num nome de rua não puxa para o português a fala em espanhol (uma palavra do espanhol contra o «das»: com «das» no português, empata)
  assert.equal(idiomaDaFala('Rua das Flores, hay'), 'es');
});

test('«do» sozinho decide para o português (o espanhol escreve «del»; sem «do» na lista, empata e vira incerto)', () => {
  assert.equal(idiomaDaFala('Fisioterapia do Brasil'), 'pt');
  assert.equal(idiomaDaFala('Fisioterapia del Brasil'), 'es');
});
