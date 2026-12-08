/**
 * `chatwoot-um-cerebro`: a agenda RELIDA na franquia (erro 1) e a conferência do TEXTO que a Sofia escreve (erro 2). Sem banco e sem rede: franquia e Sofia falsas.
 * Os casos de texto vêm de situações reais, anonimizadas (nenhum nome, telefone ou endereço de paciente). 2026-12-07 é segunda; 2026-12-08 é terça; Belém é UTC-3.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SpineSchedule } from '../services/spine.service.js';
import { alvoDaMensagem, falaDeConsulta, passarPeloPortao, type Conferencia, type EstadoReal, type LinhaDaConversa, type PortaDoCerebro } from './chatwoot-um-cerebro.js';
import { compararComAFranquia, criarConferidor, MAX_CHAMADAS_POR_CICLO, type PortasDaFranquia } from './chatwoot-um-cerebro-agenda.js';
import { consultaParaTexto, podeFalarDeVaga, recusarTexto, valoresCitados, type FatosDoTexto } from './chatwoot-um-cerebro-texto.js';

const H = 3600_000;
const AGORA = new Date('2026-12-07T17:30:00Z'); // 14:30 de segunda em Belém; a consulta é amanhã (terça 08/12) às 14:30
const UNIDADE: FatosDoTexto['unidade'] = {
  endereco: 'Rua C, 455-A, Sala 101 e 103 — Cidade Nova, Parauapebas/PA, 68515-000',
  mapa: 'https://share.google/LzWt0AQhG4HWTpWOq',
  outrasCidades: ['Marabá', 'Araguaína', 'Boa Vista'],
  valores: [150],
};
const fatos = (o: Partial<FatosDoTexto> = {}): FatosDoTexto => ({ agora: AGORA, consulta: { data: '2026-12-08', hora: '14:30' }, unidade: UNIDADE, podeFalarDeVaga: false, ...o });

// ── ERRO 2 — o texto que a Sofia escreve ──────────────────────────────────────────────────────────

test('o texto bom passa: data, hora, dia da semana, rua e mapa da unidade', () => {
  const t = 'Combinado! E lembrando: sua consulta é amanhã, terça, 08/12, às 14:30, na Rua C, 455-A, Cidade Nova. Mapa: https://share.google/LzWt0AQhG4HWTpWOq';
  assert.equal(recusarTexto(t, fatos()), null);
});

test('caso Boa Vista: a régua «inventou vaga» numa retomada — recusa por promessa de vaga (e a hora que ela inventou)', () => {
  const t = 'Oi! Surgiu uma vaga amanhã às 15h para você, posso reservar?';
  const r = recusarTexto(t, fatos({ consulta: null }));
  assert.equal(r?.motivo, 'promessa-de-vaga');
  assert.ok(r?.todos.includes('hora-errada'), 'a hora que ninguém consultou também é recusada');
  // reservar/garantir/encaixar sem data também é promessa
  assert.equal(recusarTexto('Consigo te encaixar ainda esta semana, quer?', fatos({ consulta: null }))?.motivo, 'promessa-de-vaga');
  assert.equal(recusarTexto('Garanti o seu horário!', fatos({ consulta: null }))?.motivo, 'promessa-de-vaga');
});

test('no lembrete, «seu horário está reservado» e «tenho aqui o seu horário» são o texto normal — não é promessa de vaga; sem consulta marcada é', () => {
  assert.equal(recusarTexto('Seu horário está reservado para amanhã, 08/12, às 14:30, na Rua C. Estamos te esperando!', fatos()), null);
  assert.equal(recusarTexto('Tenho aqui o seu horário de amanhã, 08/12, às 14:30, na Rua C.', fatos()), null);
  assert.equal(recusarTexto('Seu horário está reservado, pode vir!', fatos({ consulta: null }))?.motivo, 'promessa-de-vaga');
  assert.equal(recusarTexto('Tenho uma vaga mais cedo amanhã, 08/12, às 14:30, na Rua C.', fatos())?.motivo, 'promessa-de-vaga', 'vaga continua promessa mesmo no lembrete');
});

test('perguntar o melhor horário ao paciente NÃO é promessa de vaga', () => {
  assert.equal(recusarTexto('Oi! Você tem algum horário que seja melhor para vir? Posso ajudar a encontrar um.', fatos({ consulta: null })), null);
});

test('na regra de remarcar (falta) a conversa pode falar de vaga, mas hora concreta que ninguém consultou continua recusada', () => {
  assert.equal(podeFalarDeVaga('falta-48h'), true);
  assert.equal(podeFalarDeVaga('consulta-vespera'), false);
  assert.equal(recusarTexto('Sentimos sua falta! Quer ver uma vaga para remarcar?', fatos({ consulta: { data: '2026-12-03', hora: '09:00' }, podeFalarDeVaga: true })), null);
  assert.equal(recusarTexto('Tenho vaga amanhã às 16h para remarcar.', fatos({ consulta: { data: '2026-12-03', hora: '09:00' }, podeFalarDeVaga: true }))?.motivo, 'hora-errada');
});

test('hora errada: o lembrete diz 15:30 e a consulta é às 14:30', () => {
  const r = recusarTexto('Lembrando: sua consulta é amanhã, 08/12, às 15:30, na Rua C.', fatos());
  assert.equal(r?.motivo, 'hora-errada');
  assert.equal(recusarTexto('Sua consulta é amanhã, 08/12, às 14h, na Rua C.', fatos())?.motivo, 'hora-errada', '14h não é 14:30');
  assert.equal(recusarTexto('Sua consulta é amanhã, 08/12, às 14h30, na Rua C.', fatos()), null);
});

test('dia da semana errado: 08/12 é terça e o texto diz quinta (colado à data, ou sozinho perto da hora)', () => {
  assert.equal(recusarTexto('Sua consulta é quinta, 08/12, às 14:30, na Rua C.', fatos())?.motivo, 'dia-da-semana');
  assert.equal(recusarTexto('Te espero na quinta às 14:30, na Rua C.', fatos())?.motivo, 'dia-da-semana');
  assert.equal(recusarTexto('Te espero na terça às 14:30, na Rua C.', fatos()), null);
  // horário de funcionamento («de segunda a sexta») não é dia da consulta
  assert.equal(recusarTexto('Atendemos de segunda a sexta. Sua consulta é amanhã, 08/12, às 14:30.', fatos()), null);
});

test('data errada: outro dia, ou «amanhã» quando a consulta não é amanhã', () => {
  assert.equal(recusarTexto('Sua consulta é dia 15/12 às 14:30, na Rua C.', fatos())?.motivo, 'data-errada');
  assert.equal(recusarTexto('Sua consulta é 15 de dezembro às 14:30.', fatos())?.motivo, 'data-errada');
  assert.equal(recusarTexto('Sua consulta é amanhã às 14:30.', fatos({ consulta: { data: '2026-12-09', hora: '14:30' } }))?.motivo, 'data-errada');
  assert.equal(recusarTexto('Sua consulta é hoje às 14:30.', fatos())?.motivo, 'data-errada', 'a consulta é amanhã, não hoje');
});

test('endereço de outra unidade: outra rua, outro CEP, outra cidade da rede', () => {
  assert.equal(recusarTexto('Sua consulta é amanhã, 08/12, às 14:30, na Avenida Brasil, 1200.', fatos())?.motivo, 'endereco-outro');
  assert.equal(recusarTexto('Sua consulta é amanhã, 08/12, às 14:30, na Rua das Flores, 20.', fatos())?.motivo, 'endereco-outro');
  assert.equal(recusarTexto('Sua consulta é amanhã, 08/12, às 14:30. CEP 68500-111.', fatos())?.motivo, 'endereco-outro');
  assert.equal(recusarTexto('Sua consulta é amanhã, 08/12, às 14:30, na nossa unidade de Marabá.', fatos())?.motivo, 'endereco-outro');
  // a cidade e o CEP da própria unidade passam
  assert.equal(recusarTexto('Sua consulta é amanhã, 08/12, às 14:30, na Rua C, em Parauapebas (CEP 68515-000).', fatos()), null);
  // unidade sem endereço cadastrado: qualquer rua é invenção
  assert.equal(recusarTexto('Fica na Rua C.', fatos({ unidade: { ...UNIDADE, endereco: null } }))?.motivo, 'endereco-outro');
});

test('valor: só o que está nos dados da unidade (ou já no texto pronto)', () => {
  assert.equal(recusarTexto('A consulta custa R$ 250.', fatos({ consulta: null }))?.motivo, 'valor-fora-dos-dados');
  assert.equal(recusarTexto('O valor é 99 reais.', fatos({ consulta: null }))?.motivo, 'valor-fora-dos-dados');
  assert.equal(recusarTexto('O valor da consulta é R$ 150,00.', fatos({ consulta: null })), null);
  assert.equal(recusarTexto('Pix de R$ 80.', fatos({ consulta: null, textoPronto: 'Para garantir, Pix de R$ 80.' })), null);
  assert.deepEqual(valoresCitados('R$ 1.234,50 e 20 reais e R$ 150'), [1234.5, 150, 20]);
});

test('link: só o mapa da unidade', () => {
  assert.equal(recusarTexto('Veja como chegar: https://maps.google.com/?q=outro-lugar', fatos({ consulta: null }))?.motivo, 'link-de-fora');
  assert.equal(recusarTexto('Chame no wa.me/5511999999999', fatos({ consulta: null }))?.motivo, 'link-de-fora');
  assert.equal(recusarTexto('Como chegar: https://share.google/LzWt0AQhG4HWTpWOq.', fatos({ consulta: null })), null, 'ponto final colado não vira link de fora');
});

test('sem falso positivo nas conversas comuns: «hoje», «24/7», «24 h», saudações', () => {
  for (const t of ['Oi! Como você está hoje? Ainda sente dor na lombar?', 'Estamos aqui 24/7 para o que precisar.', 'Respondemos em até 24 h.', 'Bom dia! Posso te ajudar com mais alguma dúvida?']) {
    assert.equal(recusarTexto(t, fatos({ consulta: null })), null, t);
  }
});

test('conservadora de propósito: horário de funcionamento («das 8h às 18h») numa retomada é recusado', () => {
  assert.equal(recusarTexto('Atendemos das 8h às 18h.', fatos({ consulta: null }))?.motivo, 'hora-errada');
});

test('consultaParaTexto lê data/hora do campo (14h30, 9:30)', () => {
  assert.deepEqual(consultaParaTexto('2026-12-08', '14h30'), { data: '2026-12-08', hora: '14:30' });
  assert.deepEqual(consultaParaTexto('2026-12-08', '9:30'), { data: '2026-12-08', hora: '09:30' });
  assert.equal(consultaParaTexto('', '9:30'), null);
});

// ── ERRO 1 — a agenda relida ─────────────────────────────────────────────────────────────────────

const agendamento = (o: Partial<SpineSchedule> & { dia: string; hora: string; status?: string; idStatus?: number | null; nome?: string }): SpineSchedule => ({
  idSchedule: 1,
  idTreatment: 1,
  idStatus: o.idStatus ?? null,
  statusName: o.status ?? 'AGENDADO',
  clientName: o.nome ?? 'Maria Teste',
  categoryName: 'Avaliação',
  physicalTherapist: null,
  dateAttendanceUtc: null,
  dateAttendanceLocal: `${o.dia} ${o.hora}`,
  dayLocal: o.dia,
  timeLocal: o.hora,
  isBusy: true,
  requiresManualValidation: false,
  ...o,
});
const ALVO = { data: '2026-12-08', hora: '14:30' };
const comparar = (lista: SpineSchedule[], regra = 'consulta-vespera') => compararComAFranquia({ regra, alvo: ALVO, lista, hoje: '2026-12-07' });

test('a franquia diz o mesmo que o campo: confere', () => {
  const c = comparar([agendamento({ dia: '2026-12-08', hora: '14:30' })]);
  assert.equal(c.tipo, 'confere');
});

test('remarcou há 10 min: a consulta do campo não existe mais e ele tem outra — agenda-mudou (com a nova)', () => {
  const c = comparar([agendamento({ dia: '2026-12-08', hora: '14:30', status: 'DESMARCADO' }), agendamento({ dia: '2026-12-10', hora: '09:00', idSchedule: 2 })]);
  assert.equal(c.tipo, 'mudou');
  assert.match(c.tipo === 'mudou' ? c.detalhe : '', /Desmarcado|2026-12-10/);
  const soNova = comparar([agendamento({ dia: '2026-12-10', hora: '09:00' })]);
  assert.equal(soNova.tipo === 'mudou' && soNova.consulta?.data, '2026-12-10');
});

test('cancelou (desmarcado), faltou ou já foi atendido no mesmo horário: agenda-mudou', () => {
  for (const status of ['DESMARCADO', 'ATENDIDO', 'NAO COMPARECEU']) assert.equal(comparar([agendamento({ dia: '2026-12-08', hora: '14:30', status })]).tipo, 'mudou', status);
});

test('«Remarcado» no mesmo dia e hora é ambíguo (a franquia pode mudar a data no próprio registro, ou ser o horário velho): sem-confirmar — nem confirma, nem cala', () => {
  assert.equal(comparar([agendamento({ dia: '2026-12-08', hora: '14:30', status: 'REMARCADO' })]).tipo, 'sem-confirmar');
  assert.equal(comparar([agendamento({ dia: '2026-12-08', hora: '14:30', status: 'REMARCADO' }), agendamento({ dia: '2026-12-10', hora: '09:00', idSchedule: 2 })]).tipo, 'sem-confirmar');
});

test('lista da franquia INCOMPLETA (mais páginas que o teto): a ausência do registro não cala o lembrete; só a prova direta cala', () => {
  const outraConsulta = agendamento({ dia: '2026-12-07', hora: '09:00', idSchedule: 2 });
  assert.equal(compararComAFranquia({ regra: 'consulta-vespera', alvo: ALVO, lista: [outraConsulta], hoje: '2026-12-07' }).tipo, 'mudou', 'lista completa: ele só tem outra consulta, a do campo sumiu');
  assert.equal(compararComAFranquia({ regra: 'consulta-vespera', alvo: ALVO, lista: [outraConsulta], hoje: '2026-12-07', incompleta: true }).tipo, 'sem-confirmar');
  assert.equal(compararComAFranquia({ regra: 'consulta-vespera', alvo: ALVO, lista: [agendamento({ dia: '2026-12-08', hora: '14:30', status: 'DESMARCADO' })], hoje: '2026-12-07', incompleta: true }).tipo, 'mudou', 'prova direta vale mesmo incompleta');
});

test('sem prova não há agenda-mudou: lista vazia, ou só registro passado sem nada nesse dia, é sem-confirmar', () => {
  assert.equal(comparar([]).tipo, 'sem-confirmar');
  assert.equal(comparar([agendamento({ dia: '2026-12-05', hora: '10:00', status: 'ATENDIDO' })]).tipo, 'sem-confirmar');
});

test('«faltou»: vale enquanto segue como falta; se ele já foi atendido ou já marcou outra, agenda-mudou', () => {
  const alvo = { data: '2026-12-05', hora: '10:00' };
  const f = (lista: SpineSchedule[]) => compararComAFranquia({ regra: 'falta-48h', alvo, lista, hoje: '2026-12-07' });
  assert.equal(f([agendamento({ dia: '2026-12-05', hora: '10:00', status: 'NAO COMPARECEU' })]).tipo, 'confere');
  assert.equal(f([agendamento({ dia: '2026-12-05', hora: '10:00', status: 'ATENDIDO' })]).tipo, 'mudou');
  assert.equal(f([agendamento({ dia: '2026-12-05', hora: '10:00', status: 'NAO COMPARECEU' }), agendamento({ dia: '2026-12-09', hora: '10:00', idSchedule: 2 })]).tipo, 'mudou');
});

test('alvoDaMensagem: a chave do disparo manda (sessão do «Em tratamento»); sem data na chave vale o campo; regras que falam de consulta', () => {
  assert.deepEqual(alvoDaMensagem('2026-12-10T09:00', { data_consulta: '2026-12-08', hora_consulta: '14:30' }), { data: '2026-12-10', hora: '09:00' });
  assert.deepEqual(alvoDaMensagem('faltou@2026-12-08T14:30', {}), { data: '2026-12-08', hora: '14:30' });
  assert.deepEqual(alvoDaMensagem('faltou-sessao@2026-12-08', { hora_consulta: '14:30' }), { data: '2026-12-08', hora: null }, 'a falta da sessão leva só o dia');
  assert.deepEqual(alvoDaMensagem('agendado@2026-12-04T17:54:00.000Z', { data_consulta: '2026-12-08', hora_consulta: '14h30' }), { data: '2026-12-08', hora: '14:30' });
  assert.equal(alvoDaMensagem('k', {}), null);
  for (const r of ['consulta-vespera', 'consulta-dia', 'consulta-preparo', 'sessao-dia', 'sessao-falta', 'falta-mesmo-dia', 'falta-48h', 'prepagamento', 'prepagamento-pendente']) assert.equal(falaDeConsulta(r), true, r);
  for (const r of ['followup-48h', 'followup-120h', 'demora-espera', 'sessao-aderencia-meio', 'pos-atendimento', 'alta-nps']) assert.equal(falaDeConsulta(r), false, r);
});

// o conferidor com a franquia falsa: cada nome da agenda → cadastro (WhatsApp); o dono é o nome cujo telefone é o da conversa
const FONE = '5594991112222';
type Cadastro = { idClient: number; name: string; whatsapp: string };
function franquiaFalsa(o: { agenda?: SpineSchedule[] | 'fora'; clientes?: Cadastro[] | 'fora'; emCache?: Record<string, string[]> } = {}) {
  const chamadas = { agenda: 0, clientes: 0 };
  const guardados: Record<string, string[]> = {};
  const portas: PortasDaFranquia = {
    async agenda() {
      chamadas.agenda++;
      if (o.agenda === 'fora') return { ok: false, error: 'timeout' };
      return { ok: true, data: { schedules: o.agenda ?? [agendamento({ dia: '2026-12-08', hora: '14:30' })] } };
    },
    async clientes() {
      chamadas.clientes++;
      if (o.clientes === 'fora') return { ok: false, error: 'timeout' };
      return { ok: true, data: { clients: o.clientes ?? [{ idClient: 1, name: 'Maria Teste', whatsapp: FONE }] } };
    },
    hoje: () => '2026-12-07',
    fonesEmCache: (n) => o.emCache?.[n],
    guardarFones: (n, f) => {
      guardados[n] = f;
    },
  };
  return { portas, chamadas, guardados };
}
const semPausa = { pausa: async () => undefined };
const pedido = (o: { fone?: string | null } = {}) => ({ regra: 'consulta-vespera', alvo: ALVO, attrs: {}, contato: { nome: 'Nome do perfil do WhatsApp', telefone: o.fone === undefined ? FONE : o.fone }, agora: AGORA });

test('conferidor: confere, mudou, e franquia fora vira sem-confirmar (nunca lança)', async () => {
  assert.equal((await criarConferidor(franquiaFalsa().portas, semPausa).conferir(pedido())).tipo, 'confere');
  assert.equal((await criarConferidor(franquiaFalsa({ agenda: [agendamento({ dia: '2026-12-08', hora: '14:30', status: 'DESMARCADO' })] }).portas, semPausa).conferir(pedido())).tipo, 'mudou');
  assert.equal((await criarConferidor(franquiaFalsa({ agenda: 'fora' }).portas, semPausa).conferir(pedido())).tipo, 'sem-confirmar');
  assert.equal((await criarConferidor(franquiaFalsa({ clientes: 'fora' }).portas, semPausa).conferir(pedido())).tipo, 'sem-confirmar');
  const quebrada: PortasDaFranquia = { agenda: async () => { throw new Error('x'); }, clientes: async () => { throw new Error('x'); }, hoje: () => '2026-12-07' };
  assert.equal((await criarConferidor(quebrada, semPausa).conferir(pedido())).tipo, 'sem-confirmar');
});

test('conferidor: acha a pessoa pelo TELEFONE — o nome do contato no CRM (perfil do WhatsApp) não precisa ser o do cadastro', async () => {
  const f = franquiaFalsa();
  const c = await criarConferidor(f.portas, semPausa).conferir(pedido());
  assert.equal(c.tipo, 'confere');
  assert.deepEqual(f.guardados, { 'maria teste': [FONE] }, 'e deixa no cache de 6 h da chatwoot-agenda o que aprendeu');
});

test('conferidor: nunca estampa palpite — telefone que não é do cadastro, nome repetido com telefones diferentes e contato sem telefone dão sem-confirmar', async () => {
  const outroFone = franquiaFalsa({ clientes: [{ idClient: 9, name: 'Maria Teste', whatsapp: '5594988887777' }] });
  assert.equal((await criarConferidor(outroFone.portas, semPausa).conferir(pedido())).tipo, 'sem-confirmar');
  const repetido = franquiaFalsa({ clientes: [{ idClient: 1, name: 'Maria Teste', whatsapp: FONE }, { idClient: 2, name: 'Maria Teste', whatsapp: '5594988887777' }] });
  assert.equal((await criarConferidor(repetido.portas, semPausa).conferir(pedido())).tipo, 'sem-confirmar');
  assert.equal((await criarConferidor(franquiaFalsa().portas, semPausa).conferir(pedido({ fone: null }))).tipo, 'sem-confirmar');
  assert.equal((await criarConferidor(franquiaFalsa().portas, semPausa).conferir({ ...pedido(), alvo: null })).tipo, 'nao-se-aplica');
});

test('conferidor: telefone dividido por duas pessoas (mãe e filha) — a consulta de pé de uma delas confirma; só o cancelado de uma NÃO cala se a outra está de pé', async () => {
  const agenda = [agendamento({ dia: '2026-12-08', hora: '14:30', status: 'DESMARCADO', nome: 'Filha Teste' }), agendamento({ dia: '2026-12-08', hora: '14:30', nome: 'Mae Teste', idSchedule: 2 })];
  const clientes: Cadastro[] = [{ idClient: 1, name: 'Filha Teste', whatsapp: FONE }, { idClient: 2, name: 'Mae Teste', whatsapp: FONE }];
  assert.equal((await criarConferidor(franquiaFalsa({ agenda, clientes }).portas, semPausa).conferir(pedido())).tipo, 'confere');
});

test('conferidor: usa o cache de 6 h da chatwoot-agenda (zero buscas de cadastro) e lê a lista da agenda UMA vez para vários pacientes', async () => {
  const f = franquiaFalsa({ emCache: { 'maria teste': [FONE] } });
  const c = criarConferidor(f.portas, semPausa);
  await c.conferir(pedido());
  await c.conferir(pedido());
  await c.conferir(pedido({ fone: '5594977776666' }));
  assert.deepEqual(f.chamadas, { agenda: 1, clientes: 0 });
});

test('conferidor: a lista da agenda é relida depois da validade curta', async () => {
  const f = franquiaFalsa();
  let agora = 1_000_000;
  const c = criarConferidor(f.portas, { relogio: () => agora, validadeMs: 180_000, ...semPausa });
  await c.conferir(pedido());
  agora += 181_000;
  await c.conferir(pedido());
  assert.deepEqual(f.chamadas, { agenda: 2, clientes: 1 });
});

test('conferidor: o teto de chamadas por ciclo não trava o lembrete — sem consultar o resto, vira sem-confirmar', async () => {
  const nomes = ['Ana', 'Bia', 'Caio', 'Dani', 'Edu', 'Fabi'].map((n, i) => agendamento({ dia: '2026-12-08', hora: '14:30', nome: `${n} Teste`, idSchedule: i + 1 }));
  const f = franquiaFalsa({ agenda: nomes, clientes: [{ idClient: 1, name: 'Ninguém Teste', whatsapp: '5594900000000' }] });
  const c = criarConferidor(f.portas, { teto: 3, ...semPausa });
  const r = await c.conferir(pedido());
  assert.equal(f.chamadas.agenda + f.chamadas.clientes, 3, 'não passa do teto: 1 da agenda + 2 buscas');
  assert.equal(r.tipo, 'sem-confirmar');
  assert.match(r.tipo === 'sem-confirmar' ? r.detalhe : '', /teto/);
  assert.equal(MAX_CHAMADAS_POR_CICLO, 25);
});

// ── o portão ───────────────────────────────────────────────────────────────────────────────────────

const L = (papel: LinhaDaConversa['papel'], quando: Date, texto = ''): LinhaDaConversa => ({ papel, em: quando, texto });
const estadoDoLembrete = (): EstadoReal => ({
  agora: AGORA,
  // falamos há 1 h e ele não respondeu, janela de 24 h aberta: o portão manda a Sofia continuar
  linhas: [L('paciente', new Date(AGORA.getTime() - 8 * H), 'quero marcar'), L('sofia', new Date(AGORA.getTime() - H), 'Posso ajudar em mais algo?')],
  etiquetas: [],
  attrs: { data_consulta: '2026-12-08', hora_consulta: '14:30', situacao_consulta: 'Agendado' },
  reengajamentoMandado: false,
  contato: { nome: 'Maria Teste', telefone: FONE },
});

function portaFalsa(e: EstadoReal, o: { sofia?: string | null; agenda?: Conferencia | 'lanca'; semUnidade?: boolean }) {
  const gravadas: Array<{ regra: string; texto: string }> = [];
  const pedidos: string[] = [];
  let leituras = 0;
  const porta: PortaDoCerebro = {
    estado: 'ligado',
    sofiaPodeContinuar: o.sofia !== undefined,
    ler: async () => e,
    async continuar(_c, pedido) {
      pedidos.push(pedido);
      return o.sofia ?? null;
    },
    gravar: async (l) => {
      gravadas.push({ regra: l.regra, texto: l.texto });
    },
    ...(o.agenda === undefined
      ? {}
      : {
          conferirAgenda: async () => {
            leituras++;
            if (o.agenda === 'lanca') throw new Error('franquia fora');
            return o.agenda as Conferencia;
          },
        }),
    ...(o.semUnidade ? {} : { fatosDaUnidade: UNIDADE }),
  };
  return { porta, gravadas, pedidos, leituras: () => leituras };
}
const VESPERA = { caixa: 3, conversa: 1, regra: 'consulta-vespera', chave: '2026-12-08T14:30', texto: 'Lembrete: sua consulta é amanhã, 08/12, às 14:30, na Rua C, 455-A.', foraDaJanela: false, obrigatorios: ['Rua C'] };
const BOA = 'Combinado! E lembrando: sua consulta é amanhã, terça, 08/12, às 14:30, na Rua C, 455-A.';
const corpo = (g: { texto: string }) => JSON.parse(g.texto) as Record<string, any>;

test('portão: o paciente remarcou há 10 min — o lembrete velho NÃO sai (agenda-mudou) e a Sofia nem é chamada', async () => {
  const f = portaFalsa(estadoDoLembrete(), { sofia: BOA, agenda: { tipo: 'mudou', detalhe: 'a consulta do campo agora está Desmarcado na franquia', consulta: { data: '2026-12-10', hora: '09:00', situacao: 'Agendado' } } });
  const r = (await passarPeloPortao(f.porta, VESPERA))!;
  assert.equal(r.veredito.tipo, 'calar');
  assert.equal(r.veredito.tipo === 'calar' && r.veredito.motivo, 'agenda-mudou');
  assert.equal(f.pedidos.length, 0, 'não gasta a Sofia numa mensagem que não vai sair');
  assert.equal(r.textoNovo, null);
  const g = corpo(f.gravadas[0]!);
  assert.equal(g.motivo, 'agenda-mudou');
  assert.equal(g.agenda.data, '2026-12-10');
});

test('portão: a franquia não respondeu — o lembrete SEGUE com o dado do campo e o registro leva agenda-sem-confirmar', async () => {
  for (const agenda of [{ tipo: 'sem-confirmar', detalhe: 'a franquia não respondeu (agenda)' } as Conferencia, 'lanca' as const]) {
    const f = portaFalsa(estadoDoLembrete(), { sofia: BOA, agenda });
    const r = (await passarPeloPortao(f.porta, VESPERA))!;
    assert.notEqual(r.veredito.tipo, 'calar', 'lembrete de consulta nunca deixa de sair');
    assert.deepEqual(r.ressalvas, ['agenda-sem-confirmar']);
    assert.equal(r.textoNovo, BOA, 'e a Sofia ainda continua a conversa com o dado do campo');
    assert.deepEqual(corpo(f.gravadas[0]!).ressalvas, ['agenda-sem-confirmar']);
  }
});

test('portão: a agenda confere — a releitura é registrada e a mensagem segue', async () => {
  const f = portaFalsa(estadoDoLembrete(), { sofia: BOA, agenda: { tipo: 'confere', consulta: { data: '2026-12-08', hora: '14:30', situacao: 'Agendado' } } });
  const r = (await passarPeloPortao(f.porta, VESPERA))!;
  assert.equal(r.veredito.tipo, 'adaptar');
  assert.equal(r.textoNovo, BOA);
  assert.equal(f.leituras(), 1);
  assert.deepEqual(r.ressalvas, []);
});

test('portão: mensagem que NÃO fala de consulta (retomada) não relê a franquia', async () => {
  const agora = new Date('2026-12-07T15:00:00Z');
  const e: EstadoReal = { ...estadoDoLembrete(), agora, linhas: [L('paciente', new Date(agora.getTime() - 20 * H)), L('humano', new Date(agora.getTime() - 19 * H))], attrs: { etapa: 'Perdido' } };
  const f = portaFalsa(e, { sofia: 'Oi! Ainda posso te ajudar a encontrar um horário?', agenda: { tipo: 'mudou', detalhe: 'x', consulta: null } });
  const r = (await passarPeloPortao(f.porta, { caixa: 3, conversa: 1, regra: 'followup-48h', chave: 'perdido@x', texto: 'pronto', foraDaJanela: false }))!;
  assert.equal(f.leituras(), 0);
  assert.equal(r.veredito.tipo, 'adaptar');
  assert.equal(r.textoNovo, 'Oi! Ainda posso te ajudar a encontrar um horário?');
});

test('portão: lembrete com a hora ERRADA na continuação da Sofia — recusa e vai o pronto (texto-recusado:hora-errada)', async () => {
  const f = portaFalsa(estadoDoLembrete(), { sofia: 'Combinado! Sua consulta é amanhã, 08/12, às 15:30, na Rua C, 455-A.', agenda: { tipo: 'confere', consulta: { data: '2026-12-08', hora: '14:30', situacao: 'Agendado' } } });
  const r = (await passarPeloPortao(f.porta, VESPERA))!;
  assert.equal(r.textoNovo, null, 'sem o texto da Sofia, o lembrete segue com o pronto');
  assert.equal(r.recusa, 'texto-recusado:hora-errada');
  assert.equal(corpo(f.gravadas[0]!).recusa, 'texto-recusado:hora-errada');
});

test('portão: lembrete com o dia da semana errado, o endereço de outra unidade, valor inventado e link de fora — todos recusados', async () => {
  const casos: Array<[string, string]> = [
    ['Sua consulta é quinta, 08/12, às 14:30, na Rua C, 455-A.', 'texto-recusado:dia-da-semana'],
    ['Sua consulta é amanhã, 08/12, às 14:30, na Avenida Brasil, 1200.', 'texto-recusado:endereco-outro'],
    ['Sua consulta é amanhã, 08/12, às 14:30, na Rua C, 455-A. Valor R$ 300.', 'texto-recusado:valor-fora-dos-dados'],
    ['Sua consulta é amanhã, 08/12, às 14:30, na Rua C, 455-A. Mapa: https://maps.exemplo.com/x', 'texto-recusado:link-de-fora'],
    ['Sua consulta é amanhã, 08/12, às 14:30, na Rua C, 455-A. Tenho uma vaga mais cedo, quer?', 'texto-recusado:promessa-de-vaga'],
  ];
  for (const [texto, motivo] of casos) {
    const f = portaFalsa(estadoDoLembrete(), { sofia: texto, agenda: { tipo: 'confere', consulta: { data: '2026-12-08', hora: '14:30', situacao: 'Agendado' } } });
    const r = (await passarPeloPortao(f.porta, VESPERA))!;
    assert.equal(r.recusa, motivo, texto);
    assert.equal(r.textoNovo, null, texto);
  }
});

test('portão: Boa Vista — a retomada em que a Sofia inventa vaga é recusada e a mensagem espera (não vai o texto inventado)', async () => {
  const agora = new Date('2026-12-07T15:00:00Z');
  const e: EstadoReal = { ...estadoDoLembrete(), agora, linhas: [L('paciente', new Date(agora.getTime() - 20 * H)), L('humano', new Date(agora.getTime() - 19 * H))], attrs: { etapa: 'Perdido' } };
  const f = portaFalsa(e, { sofia: 'Oi! Surgiu uma vaga amanhã às 15h para você, posso reservar?' });
  const r = (await passarPeloPortao(f.porta, { caixa: 3, conversa: 1, regra: 'followup-48h', chave: 'perdido@x', texto: 'pronto', foraDaJanela: false }))!;
  assert.equal(r.textoNovo, null, 'sem texto: o worker espera e pede outra (a mesma espera do «Sofia sem texto»)');
  assert.ok(r.veredito.tipo === 'adaptar' && r.veredito.via === 'sofia' && r.veredito.semTexto === 'esperar');
  assert.equal(r.recusa, 'texto-recusado:promessa-de-vaga');
  assert.equal(corpo(f.gravadas[0]!).recusa, 'texto-recusado:promessa-de-vaga');
});

test('portão: sem os dados da unidade a conferência nova não age (os testes e as unidades antigas seguem como estavam)', async () => {
  const f = portaFalsa(estadoDoLembrete(), { sofia: 'Combinado! Sua consulta é amanhã, 08/12, às 14:30, na Rua C, 455-A. Tenho uma vaga mais cedo.', semUnidade: true });
  const r = (await passarPeloPortao(f.porta, VESPERA))!;
  assert.match(r.textoNovo ?? '', /14:30/);
  assert.equal(r.recusa ?? null, null);
});
