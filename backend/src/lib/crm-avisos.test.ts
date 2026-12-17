/**
 * As regras do SINO de avisos (`crm-avisos.ts`): o que vira aviso, as janelas, o expediente, a chave que não repete, quem vê o quê.
 * Dado INVENTADO; o formato do payload é o do `GET conversations` do Chatwoot 4.19.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ??= 'postgresql://falso:falso@127.0.0.1:1/falso';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';

const A = await import('./crm-avisos.js');

// 17/12/2026 12:00 em Brasília = 15:00 UTC (dentro do expediente)
const AGORA = Date.parse('2026-12-17T15:00:00Z');
const seg = (msAtras: number) => Math.round((AGORA - msAtras) / 1000);
const MIN = 60_000;
const SP = 'America/Sao_Paulo';

function conversa(extra: Record<string, unknown> = {}, msg: Record<string, unknown> | null = null) {
  return {
    id: 3106, inbox_id: 10, status: 'open', created_at: seg(48 * 3_600_000), last_activity_at: seg(10 * MIN), waiting_since: 0, labels: [], custom_attributes: {},
    meta: { channel: 'Channel::Whatsapp', sender: { name: 'Cleia R.', identifier: null }, assignee: null },
    last_non_activity_message: msg ?? { id: 900, message_type: 0, private: false, status: 'sent', source_id: 'wamid.X', created_at: seg(10 * MIN), content_attributes: {} },
    ...extra,
  };
}
const ler = (raw: unknown) => A.lerConversa(raw)!;
const detectar = (raw: unknown, agora = AGORA, fuso = SP) => A.detectar(ler(raw), 1, agora, fuso);
const tipos = (l: Array<{ tipo: string }>) => l.map((a) => a.tipo);

test('lerConversa: lê o payload do Chatwoot (esperando, etiquetas, etapa, dono, nome) e recusa o que não é conversa', () => {
  const c = ler(conversa({ waiting_since: 123, labels: ['anuncio'], custom_attributes: { etapa: 'Agendado', retomar_em: '2026-12-17' }, meta: { channel: 'Channel::Api', sender: { name: 'Ana', identifier: '1203@g.us' }, assignee: { id: 7 } } }));
  assert.deepEqual([c.id, c.caixaId, c.status, c.canal, c.esperandoDesdeSeg, c.etiquetas, c.etapa, c.retomarEm, c.atribuidoId, c.contatoNome, c.ehGrupo], [3106, 10, 'open', 'Channel::Api', 123, ['anuncio'], 'Agendado', '2026-12-17', 7, 'Ana', true]);
  assert.equal(ler(conversa({ waiting_since: 0 })).esperandoDesdeSeg, null);
  for (const lixo of [null, undefined, {}, { id: 'x' }, { id: -1 }, 'texto', 5]) assert.equal(A.lerConversa(lixo), null);
  assert.equal(ler({ id: 5 }).ultima, null, 'sem mensagem: sem ultima');
  const m = ler(conversa({}, { id: 5, message_type: 1, status: 3, content_attributes: JSON.stringify({ external_error: '130472: x' }), created_at: 10 })).ultima!;
  assert.deepEqual([m.falhou, m.erro], [true, '130472: x'], 'content_attributes guardado como texto também é lido');
});

test('NÃO ENVIADA: o caso real (130472, conversa 3106) vira aviso urgente com o motivo traduzido e a chave da mensagem; entrada, nota privada e mensagem recente sem falha não', () => {
  const real = conversa({}, { id: 63115, message_type: 1, private: false, status: 'failed', source_id: null, created_at: seg(20 * MIN), content_attributes: { external_error: "130472: User's number is part of an experiment" } });
  const [a] = detectar(real);
  assert.equal(a!.tipo, 'nao_enviada'); assert.equal(a!.urgente, true); assert.equal(a!.titulo, 'Mensagem não enviada');
  assert.match(a!.texto, /grupo de teste/); assert.ok(a!.texto.endsWith('24 horas.'), 'só a 1ª frase do motivo: ' + a!.texto);
  assert.equal(a!.chave, 'nao_enviada:3106:63115:falhou'); assert.equal(a!.contatoNome, 'Cleia R.'); assert.equal(a!.conversaId, 3106); assert.equal(a!.caixaId, 10);
  assert.ok(!/\d{8,}/.test(JSON.stringify(a)), 'nenhum telefone');
  const falha = (extra: Record<string, unknown>) => conversa({}, { id: 1, message_type: 1, private: false, status: 'failed', created_at: seg(20 * MIN), ...extra });
  assert.deepEqual(tipos(detectar(falha({ message_type: 0 }))), [], 'mensagem DO paciente que «falhou» não é nossa');
  assert.deepEqual(tipos(detectar(falha({ private: true }))), [], 'nota privada');
  assert.deepEqual(tipos(detectar(falha({ created_at: seg(30 * 3_600_000) }))), [], 'falha de mais de 24 h é passado');
  assert.deepEqual(tipos(detectar(falha({ status: 'sent', source_id: 'wamid.Y' }))), []);
});

test('NÃO ENVIADA sem confirmação: só em caixa OFICIAL, depois de 5 min, e não é urgente (sem som) nem manda reenviar', () => {
  const sem = (canal: string, minutos: number) => conversa({ meta: { channel: canal, sender: { name: 'Ana' } } }, { id: 2, message_type: 1, private: false, status: 'sent', source_id: null, created_at: seg(minutos * MIN) });
  const [a] = detectar(sem('Channel::Whatsapp', 6));
  assert.deepEqual([a!.tipo, a!.urgente, a!.titulo], ['nao_enviada', false, 'Mensagem sem confirmação de entrega']);
  assert.match(a!.texto, /ainda não confirmou a entrega/);
  assert.equal(a!.chave, 'nao_enviada:3106:2:sem_confirmacao', 'a chave leva a variante: quando a Meta devolver o erro, o aviso urgente é OUTRO e não é engolido pelo antigo');
  assert.deepEqual(tipos(detectar(sem('Channel::Whatsapp', 3))), [], 'ainda dentro da carência');
  assert.deepEqual(tipos(detectar(sem('Channel::Api', 30))), [], 'Evolution («Não oficial») nunca devolve source_id: não marca');
});

test('ESPERANDO: 5 min a 24 h, aberta, no expediente (07h–20h do fuso da unidade); grupo, resolvida e fora da janela não; a chave é o início da espera', () => {
  const esp = (minutos: number, extra: Record<string, unknown> = {}) => conversa({ waiting_since: seg(minutos * MIN), ...extra });
  const [a] = detectar(esp(18));
  assert.deepEqual([a!.tipo, a!.urgente, a!.titulo, a!.grupo], ['esperando', true, 'Paciente esperando resposta', 'pacientes']);
  assert.equal(a!.chave, `esperando:3106:${seg(18 * MIN)}`); assert.equal(a!.ocorridoEm.getTime(), seg(18 * MIN) * 1000);
  assert.deepEqual(tipos(detectar(esp(4))), [], 'menos de 5 min');
  assert.deepEqual(tipos(detectar(esp(25 * 60))), [], 'mais de 24 h é passado: na 1ª rodada depois de um deploy não vira alarme');
  assert.deepEqual(tipos(detectar(esp(18, { status: 'resolved' }))), []);
  assert.deepEqual(tipos(detectar(esp(18, { meta: { channel: 'Channel::Api', sender: { name: 'Grupo', identifier: '1203@g.us' } } }))), [], 'grupo não conta');
  // fora do expediente (23h em Brasília = 02h UTC) não avisa; às 07h avisa
  assert.deepEqual(tipos(detectar(esp(18), Date.parse('2026-12-18T02:00:00Z'))), [], '23h');
  assert.deepEqual(tipos(detectar(conversa({ waiting_since: Math.round(Date.parse('2026-12-17T20:00:00Z') / 1000) }), Date.parse('2026-12-18T10:00:00Z'))), ['esperando'], '07h do dia seguinte, espera de 14 h');
  // outro fuso: 19h30 em Brasília é 18h30 em Manaus (dentro) e 20h30 em... (usamos Manaus, UTC−4, e Brasília)
  const tarde = Date.parse('2026-12-17T22:30:00Z'); // 19h30 BRT / 18h30 AMT
  assert.deepEqual(tipos(detectar(conversa({ waiting_since: Math.round((tarde - 30 * MIN) / 1000) }), tarde, 'America/Manaus')), ['esperando']);
  assert.deepEqual(tipos(detectar(conversa({ waiting_since: Math.round((tarde - 30 * MIN) / 1000) }), tarde + 40 * MIN, SP)), [], '20h10 BRT: fechou');
  assert.equal(A.dentroDoExpediente(AGORA, 'fuso/que-nao-existe'), true, 'fuso inválido cai no de Brasília (12h)');
});

test('SOFIA PASSOU: etiqueta esperando-humano (ou etapa) com movimento nos últimos 30 min; uma por dia; «para você» quando já tem dono; 107 de 146 abertas têm ia-pausada e NÃO é isso', () => {
  const [a] = detectar(conversa({ labels: ['esperando-humano'], last_activity_at: seg(10 * MIN) }));
  assert.deepEqual([a!.tipo, a!.titulo, a!.urgente, a!.atribuidoId], ['sofia_passou', 'Sofia passou para a equipe', true, null]);
  assert.equal(a!.chave, 'sofia_passou:3106:2026-12-17');
  const [d] = detectar(conversa({ labels: ['esperando-humano'], meta: { channel: 'Channel::Whatsapp', sender: { name: 'Ana' }, assignee: { id: 9 } } }));
  assert.deepEqual([d!.titulo, d!.atribuidoId], ['Sofia passou para a equipe', 9], 'título neutro (a gerente e a Doutor Digital veem o mesmo aviso); o dono vai no atribuidoId');
  assert.deepEqual(tipos(detectar(conversa({ custom_attributes: { etapa: 'Esperando humano' } }))), ['sofia_passou']);
  assert.deepEqual(tipos(detectar(conversa({ labels: ['ia-pausada'] }))), [], 'a pausa sozinha é a equipe que assumiu pelo celular: não é Sofia passando');
  assert.deepEqual(tipos(detectar(conversa({ labels: ['esperando-humano'], last_activity_at: seg(3 * 3_600_000) }))), [], 'parada há horas: é passado');
});

test('LEAD DE ANÚNCIO: etiqueta anuncio e conversa criada há até 30 min; mais velha não', () => {
  const [a] = detectar(conversa({ labels: ['anuncio'], created_at: seg(5 * MIN) }));
  assert.deepEqual([a!.tipo, a!.urgente, a!.titulo, a!.grupo, a!.chave], ['lead_anuncio', false, 'Lead novo de anúncio', 'pacientes', 'lead_anuncio:3106']);
  assert.deepEqual(tipos(detectar(conversa({ labels: ['anuncio'], created_at: seg(2 * 3_600_000) }))), []);
  assert.deepEqual(tipos(detectar(conversa({ labels: ['outra'], created_at: seg(5 * MIN) }))), []);
});

test('RETOMAR HOJE: retomar_em = hoje no fuso da unidade, a partir das 07h; amanhã e ontem não; vai para o grupo Agenda, sem urgência', () => {
  const [a] = detectar(conversa({ custom_attributes: { retomar_em: '2026-12-17' } }));
  assert.deepEqual([a!.tipo, a!.grupo, a!.urgente, a!.chave], ['retomar_hoje', 'agenda', false, 'retomar_hoje:3106:2026-12-17']);
  assert.deepEqual(tipos(detectar(conversa({ custom_attributes: { retomar_em: '2026-12-18' } }))), []);
  assert.deepEqual(tipos(detectar(conversa({ custom_attributes: { retomar_em: '2026-12-16' } }))), []);
  assert.deepEqual(tipos(detectar(conversa({ custom_attributes: { retomar_em: '2026-12-17' } }), Date.parse('2026-12-17T08:00:00Z'))), [], '05h: ainda não');
  assert.deepEqual(tipos(detectar(conversa({ custom_attributes: { retomar_em: '2026-12-17' } }), Date.parse('2026-12-17T01:00:00Z'))), [], '22h do dia 16 em Brasília: hoje ainda é 16');
});

test('conversa resolvida ou de grupo nunca gera aviso; o mesmo fato na rodada seguinte tem a MESMA chave (não repete)', () => {
  assert.deepEqual(detectar(conversa({ status: 'resolved', labels: ['esperando-humano', 'anuncio'], waiting_since: seg(30 * MIN) })), []);
  const c = conversa({ waiting_since: seg(30 * MIN), labels: ['esperando-humano'], last_activity_at: seg(MIN) });
  const chaves = (t: number) => detectar(c, t).map((a) => a.chave).sort();
  assert.equal(chaves(AGORA).length, 2);
  assert.deepEqual(chaves(AGORA + 2 * MIN), chaves(AGORA), 'as chaves não dependem de «agora»: a varredura seguinte não grava de novo');
});

test('QUEM É QUEM: Doutor Digital pelo e-mail da lista do servidor, gerente = administrador da conta, o resto atendente; listas lidas do ambiente com lixo ignorado', () => {
  const dd = A.ddEmails({ CRM_AVISOS_DD_EMAILS: ' Joao@DD.com , x, ,a@b.co,joao@dd.com' } as NodeJS.ProcessEnv);
  assert.deepEqual(dd, ['joao@dd.com', 'a@b.co']);
  assert.equal(A.papelDe({ papel: 'agent', email: 'JOAO@dd.com' }, dd), 'dd', 'o e-mail da lista manda mesmo que ela seja só atendente na conta');
  assert.equal(A.papelDe({ papel: 'administrator', email: 'g@x.com' }, dd), 'gerente');
  assert.equal(A.papelDe({ papel: 'agent', email: 'a@x.com' }, dd), 'atendente');
  assert.equal(A.papelDe({ papel: null, email: null }, dd), 'atendente');
  assert.deepEqual(A.ddEmails({} as NodeJS.ProcessEnv), []);
  assert.deepEqual(A.contasDoSino({ CRM_AVISOS_CONTAS: '2, 1,x,2,-3,0' } as NodeJS.ProcessEnv), [1, 2]);
  assert.deepEqual(A.contasDoSino({} as NodeJS.ProcessEnv), []);
});

test('VISIBILIDADE: atendente = o dela + o sem dono nas caixas dela; gerente = tudo da conta (sem o «só DD»); DD = a conta + o Sistema de todas; tudo só dos últimos 7 dias', () => {
  const desde = new Date(AGORA - 7 * 86_400_000);
  const at = A.filtroDeVisibilidade(1, { papel: 'atendente', usuarioId: 7, caixas: [10, 11] }, AGORA) as Record<string, any>;
  assert.equal(at.contaId, 1); assert.equal(at.alcance, 'equipe'); assert.deepEqual(at.criadoEm, { gte: desde });
  assert.deepEqual(at.OR, [{ atribuidoId: 7 }, { atribuidoId: null, caixaId: null }, { atribuidoId: null, caixaId: { in: [10, 11] } }], 'o dela, o da CONTA (sem dono e sem caixa) e o sem dono nas caixas dela');
  const sem = A.filtroDeVisibilidade(1, { papel: 'atendente', usuarioId: 7, caixas: [] }, AGORA) as Record<string, any>;
  assert.deepEqual(sem.OR, [{ atribuidoId: 7 }, { atribuidoId: null, caixaId: null }], 'sem caixa nenhuma: só o que é dela e o aviso da conta, nunca «tudo»');
  const ge = A.filtroDeVisibilidade(1, { papel: 'gerente', usuarioId: 8, caixas: [] }, AGORA) as Record<string, any>;
  assert.deepEqual([ge.contaId, ge.alcance, ge.OR], [1, { in: ['equipe', 'gerencia'] }, undefined]);
  const dd = A.filtroDeVisibilidade(1, { papel: 'dd', usuarioId: 9, caixas: [] }, AGORA) as Record<string, any>;
  assert.deepEqual(dd.OR, [{ contaId: 1 }, { grupo: 'sistema', alcance: { in: ['gerencia', 'dd'] } }]); assert.equal(dd.contaId, undefined);
});

test('LIDO: lido se ela leu este OU se nasceu até o «marcar tudo» dela', () => {
  const t = new Date(AGORA);
  assert.equal(A.estaLido(t, null, false), false);
  assert.equal(A.estaLido(t, null, true), true);
  assert.equal(A.estaLido(t, new Date(AGORA + 1), false), true);
  assert.equal(A.estaLido(t, new Date(AGORA - 1), false), false, 'nasceu depois do «marcar tudo»');
});

test('primeiraFrase corta no 1º ponto final e nunca passa de 240 caracteres', () => {
  assert.equal(A.primeiraFrase('Primeira. Segunda.'), 'Primeira.');
  assert.equal(A.primeiraFrase('Sem ponto'), 'Sem ponto');
  assert.ok(A.primeiraFrase('x'.repeat(500)).length <= 240);
});

// ── PR C: pagamento, agenda e sistema ──────────────────────────────────────────────────────────────────────────────────────────────────────

test('PAGAMENTO: «conferir-pagamento» é urgente, «pagou-antecipado» não; só com movimento nos últimos 30 min; os dois avisam UMA vez por conversa (a etiqueta fica lá até alguém tirar: conversa do dia 3 não repete o alarme)', () => {
  const [c] = detectar(conversa({ labels: ['conferir-pagamento'], last_activity_at: seg(5 * MIN) }));
  assert.deepEqual([c!.tipo, c!.urgente, c!.titulo, c!.grupo, c!.chave], ['pagamento', true, 'Comprovante do sinal', 'pacientes', 'pagamento:3106:conferir']);
  assert.match(c!.texto, /Confira se o dinheiro entrou/);
  const [p] = detectar(conversa({ labels: ['pagou-antecipado'], last_activity_at: seg(5 * MIN) }));
  assert.deepEqual([p!.tipo, p!.urgente, p!.titulo, p!.chave], ['pagamento', false, 'Sinal pago', 'pagamento:3106:pago']);
  assert.deepEqual(tipos(detectar(conversa({ labels: ['conferir-pagamento', 'pagou-antecipado'] }))), ['pagamento', 'pagamento']);
  assert.deepEqual(tipos(detectar(conversa({ labels: ['conferir-pagamento'], last_activity_at: seg(3 * 3_600_000) }))), [], 'parada há horas: é passado (a etiqueta fica na conversa)');
});

test('AGENDA por pessoa: desmarcou (hoje ou amanhã) e faltou (hoje); outros dias, outras situações e conversa resolvida não; a chave leva o DIA da consulta', () => {
  const a = (extra: Record<string, unknown>) => A.detectarAgenda(ler(conversa({ custom_attributes: { data_consulta: '2026-12-17', hora_consulta: '18:00', situacao_consulta: 'Desmarcado', ...extra } })), '2026-12-17', '2026-12-18');
  const [d] = a({}); assert.deepEqual([d!.tipo, d!.grupo, d!.urgente, d!.titulo, d!.alcance], ['agenda_desmarcou', 'agenda', false, 'Desmarcou a consulta', 'equipe']);
  assert.equal(d!.texto, 'A consulta de hoje às 18:00 foi desmarcada. Ofereça outro horário.'); assert.equal(d!.chave, 'agenda_desmarcou:3106:2026-12-17'); assert.equal(d!.conversaId, 3106);
  assert.match(a({ data_consulta: '2026-12-18' })[0]!.texto, /consulta de amanhã às 18:00/);
  assert.deepEqual(a({ data_consulta: '2026-12-19' }), [], 'depois de amanhã: cedo demais');
  assert.deepEqual(a({ data_consulta: '2026-12-16' }), [], 'ontem: passado');
  const [f] = a({ situacao_consulta: 'Não compareceu' }); assert.deepEqual([f!.tipo, f!.titulo, f!.chave], ['agenda_faltou', 'Não compareceu', 'agenda_faltou:3106:2026-12-17']);
  assert.deepEqual(a({ situacao_consulta: 'Não compareceu', data_consulta: '2026-12-18' }), [], 'falta só vale hoje');
  for (const ok of ['Agendado', 'Confirmado', 'Atendido', 'Remarcado']) assert.deepEqual(a({ situacao_consulta: ok }), [], ok);
  assert.deepEqual(A.detectarAgenda(ler(conversa({ status: 'resolved', custom_attributes: { data_consulta: '2026-12-17', situacao_consulta: 'Desmarcado' } })), '2026-12-17', '2026-12-18'), []);
  assert.deepEqual(A.detectarAgenda(ler(conversa()), '2026-12-17', '2026-12-18'), [], 'sem data_consulta: nada');
});

test('AGENDA «sem confirmação»: UM aviso por conta e por dia, a partir das 16h, só com consultas de amanhã ainda «Agendado»; é da CONTA (sem conversa, dono nem caixa)', () => {
  const c = (id: number, situ: string, data = '2026-12-18', extra: Record<string, unknown> = {}) => ler(conversa({ id, custom_attributes: { data_consulta: data, situacao_consulta: situ }, ...extra }));
  const lista = [c(1, 'Agendado'), c(2, 'Agendado'), c(3, 'Confirmado'), c(4, 'Agendado', '2026-12-19'), c(5, 'Agendado', '2026-12-18', { status: 'resolved' })];
  const t16 = Date.parse('2026-12-17T19:00:00Z'); // 16h BRT
  const a = A.avisoSemConfirmacao(lista, '2026-12-18', t16, SP)!;
  assert.deepEqual([a.tipo, a.titulo, a.grupo, a.alcance, a.urgente, a.conversaId, a.atribuidoId, a.caixaId, a.chave], ['agenda_sem_confirmacao', '2 consultas de amanhã sem confirmação', 'agenda', 'equipe', false, null, null, null, 'agenda_sem_confirmacao:2026-12-18']);
  assert.equal(A.avisoSemConfirmacao([c(1, 'Agendado')], '2026-12-18', t16, SP)!.titulo, '1 consulta de amanhã sem confirmação');
  assert.equal(A.avisoSemConfirmacao(lista, '2026-12-18', Date.parse('2026-12-17T18:59:00Z'), SP), null, '15h59: ainda não');
  assert.equal(A.avisoSemConfirmacao([c(3, 'Confirmado')], '2026-12-18', t16, SP), null, 'todas confirmadas: nada');
  assert.equal(A.diaSeguinte('2026-12-31'), '2027-01-01'); assert.equal(A.diaSeguinte('2028-02-28'), '2028-02-29');
});

test('SISTEMA na conta: falha de pagamento da Meta (131042) vira aviso SÓ da Doutor Digital (um por conta por dia); falhas em massa só de 5 para cima e um por hora', () => {
  const pg = conversa({}, { id: 70, message_type: 1, private: false, status: 'failed', created_at: seg(5 * MIN), content_attributes: { external_error: '(#131042) Business eligibility payment issue' } });
  const l = detectar(pg);
  assert.deepEqual(tipos(l).sort(), ['nao_enviada', 'sistema_pagamento_meta']);
  const s = l.find((a) => a.tipo === 'sistema_pagamento_meta')!;
  assert.deepEqual([s.grupo, s.alcance, s.urgente, s.conversaId, s.atribuidoId, s.chave], ['sistema', 'dd', true, null, null, 'sistema_pagamento_meta:2026-12-17']);
  assert.match(s.texto, /131042/); assert.ok(!/\d{8,}/.test(JSON.stringify(s))); assert.equal(s.contatoNome, null, 'aviso da CONTA: o nome de um paciente qualquer não vai junto');
  assert.deepEqual(tipos(detectar(conversa({}, { id: 71, message_type: 1, status: 'failed', created_at: seg(5 * MIN), content_attributes: { external_error: '130472: x' } }))), ['nao_enviada'], 'outro código não é pagamento');
  assert.equal(A.avisoFalhasEmMassa(4, AGORA, SP), null);
  const m = A.avisoFalhasEmMassa(7, AGORA, SP)!;
  assert.deepEqual([m.tipo, m.alcance, m.urgente, m.titulo, m.chave], ['sistema_falhas_em_massa', 'dd', true, '7 mensagens não saíram agora', 'sistema_falhas_em_massa:2026-12-17T12']);
});

test('falhaDaConta (para «falhas em massa»): só falha recente que aponta para a conta ou o número; janela de 24 h, número sem WhatsApp, bloqueio do paciente e Instagram «Human Agent» são do PACIENTE', () => {
  const f = (erro: string | null, extra: Record<string, unknown> = {}) => ler(conversa({}, { id: 1, message_type: 1, private: false, status: 'failed', created_at: seg(5 * MIN), content_attributes: erro === null ? {} : { external_error: erro }, ...extra }));
  for (const conta of ['131031: x', '(#131042) x', 'Net::ReadTimeout with #<TCPSocket:(closed)>', null, '(#131000) Something went wrong', '(#131048) spam']) assert.equal(A.falhaDaConta(f(conta), AGORA), true, String(conta));
  for (const paciente of ["130472: User's number is part of an experiment", '(#131047) Re-engagement', '131026: x', '(#131049) x', '(#131050) x', '(#131056) x', "10 - To use 'Human Agent', your use"]) assert.equal(A.falhaDaConta(f(paciente), AGORA), false, paciente);
  assert.equal(A.falhaDaConta(f('131031: x', { created_at: seg(2 * 3_600_000) }), AGORA), false, 'falha de mais de 1 h já é passado');
  assert.equal(A.falhaDaConta(ler(conversa({ status: 'resolved' }, { id: 1, message_type: 1, status: 'failed', created_at: seg(5 * MIN) })), AGORA), false);
});
