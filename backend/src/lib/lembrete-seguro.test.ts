/**
 * Lembrete seguro: as checagens que faltavam antes de o servidor lembrar uma consulta (lembrete-seguro.ts).
 * Cada teste protege uma queixa medida: «confirma quem já confirmou», «repete o lembrete», «nome trocado». E as duas regras do João:
 * nasce desligada, e Caxias/Petrópolis ficam fora.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ??= 'postgresql://t:t@localhost:5432/t';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';
process.env.SESSION_JWT_SECRET ??= 'segredo-de-teste-com-mais-de-32-caracteres-ok';

const m = await import('./lembrete-seguro.js');
const { AUTOMACOES, verificarCatalogo } = await import('./automacoes.js');
const { _semearParaTeste, _esquecerOBancoParaTeste } = await import('./automacoes-estado.js');

const AGORA = new Date('2026-12-02T12:00:00Z');
const QUANDO = '2026-12-03T14:30';
const horasAtras = (h: number) => new Date(AGORA.getTime() - h * 3600_000);
const saida = (texto: string, h: number) => ({ direcao: 'saida' as const, em: horasAtras(h), texto });

const base = (over: Partial<import('./lembrete-seguro.js').FatosDoLembrete> = {}): import('./lembrete-seguro.js').FatosDoLembrete => ({
  estado: 'ligado',
  consulta: { estado: 'confirmada', quando: QUANDO, idStatus: 37 },
  jaAvisado: false,
  etapaSemVespera: false,
  desistiu: false,
  confirmadaNaFranquia: null,
  confirmouNoWhatsapp: false,
  lembreteDeOutro: null,
  ...over,
});

test('chave: nasce DESLIGADA, e Caxias e Petrópolis valem desligado mesmo com `*` ou linha gravada', () => {
  _esquecerOBancoParaTeste();
  assert.equal(m.estadoDoLembreteSeguro('doutor-hernia-salto', {} as NodeJS.ProcessEnv), 'desligado');
  assert.equal(m.estadoDoLembreteSeguro('doutor-hernia-salto', { LEMBRETE_SEGURO_SLUGS: '*' } as NodeJS.ProcessEnv), 'ligado');
  for (const slug of ['doutor-hernia-caxias', 'doutor-hernia-petropolis']) {
    assert.equal(m.estadoDoLembreteSeguro(slug, { LEMBRETE_SEGURO_SLUGS: '*' } as NodeJS.ProcessEnv), 'desligado', slug);
    _semearParaTeste([{ slug, automacao: 'lembrete-seguro', estado: 'ligado' }]);
    assert.equal(m.estadoDoLembreteSeguro(slug, {} as NodeJS.ProcessEnv), 'desligado', `${slug} com linha gravada`);
  }
  _semearParaTeste([{ slug: 'doutor-hernia-salto', automacao: 'lembrete-seguro', estado: 'seco' }]);
  assert.equal(m.estadoDoLembreteSeguro('doutor-hernia-salto', {} as NodeJS.ProcessEnv), 'seco', 'a tela fala «só no papel»');
  _esquecerOBancoParaTeste();
});

test('catálogo: a chave existe, tem seco, exige seco antes, recusa Caxias/Petrópolis e o catálogo continua sem problema', () => {
  const a = AUTOMACOES.find((x) => x.id === 'lembrete-seguro');
  assert.ok(a, 'entrada no catálogo');
  assert.equal(a.chave, 'LEMBRETE_SEGURO_SLUGS');
  assert.equal(a.temSeco, true);
  assert.equal(a.exigeSecoAntes, true);
  assert.equal(a.quandoVazio, 'desligado');
  assert.deepEqual([...(a.foraDasUnidades ?? [])].sort(), ['doutor-hernia-caxias', 'doutor-hernia-petropolis']);
  assert.deepEqual(verificarCatalogo(), []);
});

test('decisão: chave desligada nunca manda — e a ordem dos «nãos» tem nome', () => {
  assert.deepEqual(m.decidirLembrete(base({ estado: 'desligado' })), { acao: 'pular', motivo: 'desligada' });
  assert.deepEqual(m.decidirLembrete(base()), { acao: 'mandar' });
  assert.deepEqual(m.decidirLembrete(base({ consulta: null })), { acao: 'pular', motivo: 'consulta_nao_confirmada' });
  assert.deepEqual(m.decidirLembrete(base({ consulta: { estado: 'cancelada', quando: QUANDO } })), { acao: 'pular', motivo: 'consulta_nao_confirmada' });
  assert.deepEqual(m.decidirLembrete(base({ consulta: { estado: 'nao_confirmada', quando: QUANDO } })), { acao: 'pular', motivo: 'consulta_nao_confirmada' }, 'horário que a franquia não confirmou agora');
  assert.deepEqual(m.decidirLembrete(base({ jaAvisado: true })), { acao: 'pular', motivo: 'ja_avisado' });
  assert.deepEqual(m.decidirLembrete(base({ etapaSemVespera: true })), { acao: 'pular', motivo: 'etapa' });
  assert.deepEqual(m.decidirLembrete(base({ desistiu: true })), { acao: 'pular', motivo: 'desistiu' });
  assert.deepEqual(m.decidirLembrete(base({ confirmadaNaFranquia: 'consulta já CONFIRMADA na franquia' })), { acao: 'pular', motivo: 'ja_confirmou' });
  assert.deepEqual(m.decidirLembrete(base({ confirmouNoWhatsapp: true })), { acao: 'pular', motivo: 'confirmou_no_whatsapp' });
  assert.deepEqual(m.decidirLembrete(base({ lembreteDeOutro: { haHoras: 5 } })), { acao: 'pular', motivo: 'lembrete_de_outro' });
  // quem desistiu não é tratado como «já confirmou»: a tarefa da desistência vem antes
  assert.deepEqual(m.decidirLembrete(base({ desistiu: true, confirmadaNaFranquia: 'x' })), { acao: 'pular', motivo: 'desistiu' });
});

test('«confirma quem já confirmou»: franquia em CONFIRMADO (38) ou «Agendamento confirmado» há menos de 12 h não é perguntado', () => {
  const f = (over: Partial<Parameters<typeof m.montarFatos>[0]> = {}) =>
    m.montarFatos({
      estado: 'ligado', consulta: { estado: 'confirmada', quando: QUANDO, idStatus: 37 }, toque: 'd1', statusId: 100, etapa: 'AGENDADO', oficiais: [],
      marcadaEm: horasAtras(48), jaAvisado: false, respostaGuardadaConfirmou: false, reforcoDestaConsultaEnviado: false, nossasFalas: [], agora: AGORA, ...over,
    });
  assert.deepEqual(m.decidirLembrete(f()), { acao: 'mandar' }, 'agendado e calado: pergunta');
  assert.deepEqual(m.decidirLembrete(f({ consulta: { estado: 'confirmada', quando: QUANDO, idStatus: 38 } })), { acao: 'pular', motivo: 'ja_confirmou' });
  assert.deepEqual(
    m.decidirLembrete(f({ oficiais: [saida('✅ Agendamento confirmado, Maria! Quinta às 14:30', 3)] as never })),
    { acao: 'pular', motivo: 'ja_confirmou' },
    'acabou de agendar (3 h)',
  );
  assert.deepEqual(
    m.decidirLembrete(f({ oficiais: [saida('✅ Agendamento confirmado, Maria! Quinta às 14:30', 20)] as never })),
    { acao: 'mandar' },
    'agendou há 20 h: a véspera pergunta',
  );
});

test('o «confirmo» do reforço D-2 só vale para ESTA consulta (precisa da marca do D-2 do mesmo horário)', () => {
  const f = (over: Partial<Parameters<typeof m.montarFatos>[0]> = {}) =>
    m.montarFatos({
      estado: 'ligado', consulta: { estado: 'confirmada', quando: QUANDO, idStatus: 37 }, toque: 'd1', statusId: 100, etapa: 'AGENDADO', oficiais: [],
      marcadaEm: horasAtras(48), jaAvisado: false, respostaGuardadaConfirmou: true, reforcoDestaConsultaEnviado: false, nossasFalas: [], agora: AGORA, ...over,
    });
  assert.deepEqual(m.decidirLembrete(f()), { acao: 'mandar' }, 'resposta guardada é de horário antigo: pergunta');
  assert.deepEqual(m.decidirLembrete(f({ reforcoDestaConsultaEnviado: true })), { acao: 'pular', motivo: 'confirmou_no_whatsapp' });
  assert.deepEqual(m.decidirLembrete(f({ reforcoDestaConsultaEnviado: true, toque: 'd2' })), { acao: 'mandar' }, 'o próprio reforço não se cala por isso');
});

test('«repete o lembrete»: o que o ROBÔ DO KOMMO (ou a equipe) já mandou para a mesma consulta não é repetido', () => {
  const robo = 'Olá, Maria. A sua consulta é amanhã.\nData e horário: 03/12/2026 14:30\nEndereço: Rua X, 375\nEstá tudo certo para o seu comparecimento?';
  const f = (oficiais: unknown[], nossasFalas: string[] = []) => m.lembreteDeOutroNaConversa({ oficiais: oficiais as never, quando: QUANDO, nossasFalas, agora: AGORA });
  assert.deepEqual(f([saida(robo, 4)]), { haHoras: 4 });
  assert.equal(f([saida(robo, 31)]), null, 'passou de 30 h: é outro lembrete');
  assert.equal(f([saida(robo.replace('14:30', '16:00'), 4)]), null, 'horário diferente = consulta remarcada: lembrete novo');
  assert.equal(f([saida(robo.replace('consulta', 'sessão'), 4)]), null, 'lembrete de SESSÃO não é desta consulta');
  assert.equal(f([saida('Bom dia! Tudo bem? Posso ajudar?', 4)]), null, 'conversa comum não é lembrete');
  assert.equal(f([saida('✅ Agendamento confirmado! Sua consulta é amanhã às 14:30', 4)]), null, 'a confirmação do agendamento não é lembrete');
  assert.equal(f([{ ...saida(robo, 4), direcao: 'entrada' }]), null, 'o que o paciente escreveu não conta');
  assert.equal(f([]), null);
  assert.equal(m.lembreteDeOutroNaConversa({ oficiais: null, quando: QUANDO, nossasFalas: [], agora: AGORA }), null, 'conversa ilegível: não há prova, manda como hoje');
});

test('o lembrete que o PRÓPRIO servidor mandou (reforço D-2, gravado no nosso banco) não bloqueia a véspera', () => {
  const nosso = 'Oi, Maria! 😊 Confirma sua consulta de 03/12, às 14:30, na Doutor Hérnia? Responda 1 para confirmar ou 2 se precisar remarcar.';
  const r = m.lembreteDeOutroNaConversa({ oficiais: [saida(nosso, 24)] as never, quando: QUANDO, nossasFalas: [nosso], agora: AGORA });
  assert.equal(r, null);
  // sem o histórico nosso, o mesmo texto pareceria de outro: é por isso que o worker passa as falas do banco
  assert.deepEqual(m.lembreteDeOutroNaConversa({ oficiais: [saida(nosso, 24)] as never, quando: QUANDO, nossasFalas: [], agora: AGORA }), { haHoras: 24 });
});

test('«nome trocado»: o cumprimento NÃO muda (segue o do cartão, como no main); a franquia só mede a divergência', () => {
  assert.deepEqual(m.nomeDoLembrete({ tituloDoCartao: 'Antônia Lima', pacienteNaFranquia: 'ANTONIA LIMA PEREIRA' }), { titulo: 'Antônia Lima', divergente: false }, 'bate: grafia do cartão');
  assert.deepEqual(m.nomeDoLembrete({ tituloDoCartao: 'Lead #12345', pacienteNaFranquia: 'ANA' }), { titulo: 'Lead #12345', divergente: false }, 'cartão sem nome: «Oi!» como no main, nada de nome da franquia');
  assert.deepEqual(m.nomeDoLembrete({ tituloDoCartao: null, pacienteNaFranquia: 'PEDRO LIMA' }), { titulo: null, divergente: false });
  // telefone da família: a mãe conversa, a consulta é da filha. A mãe NÃO recebe o nome da filha; a divergência só vai para o seco.
  assert.deepEqual(m.nomeDoLembrete({ tituloDoCartao: 'MARIA SOUZA 03/12/2026', pacienteNaFranquia: 'PEDRO SOUZA' }), { titulo: 'MARIA SOUZA 03/12/2026', divergente: true });
});

test('consulta REMARCADA: o lembrete da data ANTIGA (mesma hora) não vale para a nova', () => {
  const antigo = 'Passando para lembrar da sua consulta hoje às 14:30. Confirma presença?';
  // o robô lembrou «hoje às 14:30» há 22 h (ontem), o paciente faltou e o vínculo foi regravado há 10 h para amanhã 14:30
  const f = (desde?: Date) => m.lembreteDeOutroNaConversa({ oficiais: [saida(antigo, 22)] as never, quando: QUANDO, nossasFalas: [], desde, agora: AGORA });
  assert.equal(f(horasAtras(10)), null, 'saída anterior à gravação do horário atual é da consulta velha');
  // e mesmo sem o «desde», «hoje» contado do dia em que a mensagem saiu (01/12) não é o dia da consulta (03/12)
  assert.equal(f(), null, 'dia da mensagem ≠ dia da consulta');
  // controle: o mesmo texto, mas saído hoje e falando de amanhã, vale
  assert.deepEqual(m.lembreteDeOutroNaConversa({ oficiais: [saida(antigo.replace('hoje', 'amanhã'), 4)] as never, quando: QUANDO, nossasFalas: [], desde: horasAtras(10), agora: AGORA }), { haHoras: 4 });
});

test('dia da mensagem: data escrita decide; «hoje/amanhã/depois de amanhã» contam do dia em que a mensagem saiu', () => {
  const fuso = 'America/Sao_Paulo';
  const saiu = new Date('2026-12-02T15:00:00Z'); // 02/12 12:00 local
  assert.equal(m.mensagemFalaDoDia('consulta 03/12/2026 14:30', saiu, '2026-12-03', fuso), true);
  assert.equal(m.mensagemFalaDoDia('consulta 10/12 14:30', saiu, '2026-12-03', fuso), false, 'outra data escrita');
  assert.equal(m.mensagemFalaDoDia('sua consulta é amanhã', saiu, '2026-12-03', fuso), true);
  assert.equal(m.mensagemFalaDoDia('sua consulta é amanhã', saiu, '2026-12-04', fuso), false);
  assert.equal(m.mensagemFalaDoDia('depois de amanhã', saiu, '2026-12-04', fuso), true);
  assert.equal(m.mensagemFalaDoDia('sua consulta é hoje', saiu, '2026-12-02', fuso), true);
  assert.equal(m.mensagemFalaDoDia('sua consulta', saiu, '2026-12-03', fuso), false, 'sem data nenhuma: não se sabe');
  // 23h30 local de 02/12 = 03/12 02:30Z: «amanhã» é 03/12, não 04/12
  assert.equal(m.mensagemFalaDoDia('amanhã', new Date('2026-12-03T02:30:00Z'), '2026-12-03', fuso), true);
});

test('AVISO DE AGENDAMENTO não é lembrete: «agendada para amanhã às 14:30» (equipe) e «marcada para 03/12» (robô de etapa) não calam a véspera', () => {
  const f = (t: string, h: number) => m.lembreteDeOutroNaConversa({ oficiais: [saida(t, h)] as never, quando: QUANDO, nossasFalas: [], agora: AGORA });
  assert.equal(f('Sua avaliação foi agendada para amanhã às 14:30. Endereço: Rua X, 375', 10), null);
  assert.equal(f('Olá! Sua consulta foi marcada para 03/12 às 14:30. Qualquer dúvida estamos à disposição.', 20), null);
  assert.deepEqual(f('Olá! Lembrando da sua consulta amanhã às 14:30.', 4), { haHoras: 4 }, 'com palavra de lembrete conta');
  assert.deepEqual(f('Lembrete: a sua consulta é dia 03/12, 14:30. Está tudo certo para o seu comparecimento?', 20), { haHoras: 20 });
  // sênior #562, 2ª rodada: aviso com «compareça» / «está confirmada» não é lembrete
  assert.equal(f('Pronto! Sua avaliação ficou agendada para 03/12 às 14:30. Por favor, compareça 15 minutos antes.', 10), null);
  assert.equal(f('Sua consulta está confirmada para 03/12 às 14:30.', 10), null);
  // pedido/pergunta de confirmação continua contando
  assert.deepEqual(f('Sua consulta é amanhã, 03/12 às 14:30. Confirma sua presença?', 4), { haHoras: 4 });
  assert.deepEqual(f('Consulta amanhã 03/12 14:30 — por favor, confirme.', 4), { haHoras: 4 });
});

test('o que sai até 2 h depois de gravar o horário é aviso de agendamento, qualquer que seja o texto', () => {
  const f = (t: string, h: number, desdeH: number) =>
    m.lembreteDeOutroNaConversa({ oficiais: [saida(t, h)] as never, quando: QUANDO, nossasFalas: [], agora: AGORA, desde: horasAtras(desdeH) });
  const lembrete = 'Lembrete: a sua consulta é dia 03/12, 14:30. Está tudo certo para o seu comparecimento?';
  assert.equal(f(lembrete, 20, 21), null, '1 h depois de gravar: é o aviso');
  assert.deepEqual(f(lembrete, 4, 21), { haHoras: 4 }, '17 h depois de gravar: é lembrete');
});

test('«Agendamento confirmado» de OUTRA consulta (outra data, ou anterior à gravação do horário) não vira «já confirmou»', () => {
  const f = (oficiais: unknown[]) =>
    m.montarFatos({
      estado: 'ligado', consulta: { estado: 'confirmada', quando: QUANDO, idStatus: 37 }, toque: 'd1', statusId: 100, etapa: 'AGENDADO', oficiais: oficiais as never,
      marcadaEm: horasAtras(48), jaAvisado: false, respostaGuardadaConfirmou: false, reforcoDestaConsultaEnviado: false, nossasFalas: [], agora: AGORA,
    }).confirmadaNaFranquia;
  assert.equal(f([saida('✅ Agendamento confirmado, Ana! Quarta, 10/12 às 09:00', 3)]), null, 'outra data');
  assert.ok(f([saida('✅ Agendamento confirmado, Ana! Quinta, 03/12 às 14:30', 3)]), 'desta consulta');
  assert.ok(f([saida('✅ Agendamento confirmado, Ana! Quinta às 14:30', 3)]), 'sem data escrita: vale');
  const velha = m.montarFatos({
    estado: 'ligado', consulta: { estado: 'confirmada', quando: QUANDO, idStatus: 37 }, toque: 'd1', statusId: 100, etapa: 'AGENDADO', oficiais: [saida('✅ Agendamento confirmado, Ana!', 3)] as never,
    marcadaEm: horasAtras(1), jaAvisado: false, respostaGuardadaConfirmou: false, reforcoDestaConsultaEnviado: false, nossasFalas: [], agora: AGORA,
  });
  assert.equal(velha.confirmadaNaFranquia, null, 'a confirmação saiu ANTES de o horário atual ter sido gravado: era de outro');
});

test('o que saiu junto de um envio do PRÓPRIO servidor (modelo/Salesbot não gravam o texto) não vale como lembrete de outro', () => {
  const texto = 'Olá, Maria. A sua consulta é depois de amanhã.\nData e horário: 03/12/2026 14:30\nEstá tudo certo para o seu comparecimento?';
  const d2 = horasAtras(24);
  const sem = m.lembreteDeOutroNaConversa({ oficiais: [saida(texto, 24)] as never, quando: QUANDO, nossasFalas: [], agora: AGORA });
  assert.deepEqual(sem, { haHoras: 24 }, 'sem a marca do servidor pareceria de outro');
  const com = m.lembreteDeOutroNaConversa({ oficiais: [saida(texto, 24)] as never, quando: QUANDO, nossasFalas: [], nossosEnviosEm: [new Date(d2.getTime() + 2 * 60_000)], agora: AGORA });
  assert.equal(com, null, 'a marca do D-2 foi gravada 2 min depois da saída: é nossa');
  const atrasada = m.lembreteDeOutroNaConversa({ oficiais: [saida(texto, 23.4)] as never, quando: QUANDO, nossasFalas: [], nossosEnviosEm: [d2], agora: AGORA });
  assert.equal(atrasada, null, 'o Kommo registrou a saída do modelo 36 min depois da marca: ainda é nossa');
  const longe = m.lembreteDeOutroNaConversa({ oficiais: [saida(texto, 20)] as never, quando: QUANDO, nossasFalas: [], nossosEnviosEm: [d2], agora: AGORA });
  assert.deepEqual(longe, { haHoras: 20 }, 'quatro horas depois da marca: a saída é de outro');
});

test('o motivo da tela não carrega nome de paciente e diz de onde veio', () => {
  assert.match(m.motivoPorExtenso('lembrete_de_outro', { confirmadaNaFranquia: null, lembreteDeOutro: { haHoras: 5 } }), /há 5 h.*robô do Kommo/);
  assert.match(m.motivoPorExtenso('ja_confirmou', { confirmadaNaFranquia: 'consulta já CONFIRMADA na franquia', lembreteDeOutro: null }), /CONFIRMADA/);
  for (const k of ['desligada', 'consulta_nao_confirmada', 'ja_avisado', 'etapa', 'desistiu', 'ja_confirmou', 'confirmou_no_whatsapp', 'lembrete_de_outro'] as const) {
    assert.ok(m.motivoPorExtenso(k, { confirmadaNaFranquia: null, lembreteDeOutro: null }).length > 5, k);
  }
});
