/**
 * A conversa de quem tem consulta e não tem conversa (Imperatriz, 23/12/2026). Antes: 101 agendamentos nos próximos 14 dias e 0 casados com conversa — a régua não via ninguém.
 * Quarta-feira 23/12/2026; Belém é UTC-3.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  caixaUnicaDaUnidade,
  candidatosDaAgenda,
  ehPacienteDeTratamentoOuAlta,
  fonesDoCadastroSemPalpite,
  cicloDoLembrete,
  decidirCandidato,
  estadoEfetivo,
  podeAbrirAgora,
  portasDoChatwoot,
  varrerConversasDoLembrete,
  _esquecerAbertas,
  ultimoDiaDaJanela,
  MAX_ABERTURAS_POR_CICLO,
  type DepsDoCiclo,
  type PortasDoLembrete,
} from './chatwoot-conversa-do-lembrete.js';
import { automacaoPorId, verificarCatalogo } from './automacoes.js';
import type { SpineSchedule } from '../services/spine.service.js';
import { aplicarConfigs, SEMENTE_PARAUAPEBAS, type ConfigChatwootUnidade } from './chatwoot-unidades.js';
import { criarContextoChatwoot } from '../mcp-remoto/chatwoot.js';

const HOJE = '2026-12-23';
let id = 100;
function ag(nome: string, dia: string, o: Partial<SpineSchedule> = {}): SpineSchedule {
  return {
    idSchedule: id++, idTreatment: null, idStatus: 37, statusName: 'Agendado', clientName: nome, categoryName: 'AVALIAÇÃO', physicalTherapist: null,
    dateAttendanceUtc: null, dateAttendanceLocal: null, dayLocal: dia, timeLocal: '14:30', isBusy: true, requiresManualValidation: false, ...o,
  };
}

beforeEach(() => {
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  _esquecerAbertas();
  id = 100;
});

test('candidatos: consulta comercial de pé em hoje..+2 dias; um por pessoa; fora disso não', () => {
  const agenda = [
    ag('Maria Silva', '2026-12-24'),
    ag('Maria Silva', '2026-12-29'), // a próxima de pé é a de 24: vale uma só por pessoa
    ag('José Souza', '2026-12-23', { categoryName: 'Retorno' }),
    ag('Ana Lima', '2026-12-25', { categoryName: 'RETORNO COM EXAMES' }),
    ag('Fora Da Janela', '2026-12-26'), // +3 dias: não entra
    ag('Sessão Tratamento', '2026-12-24', { categoryName: 'SESSÃO' }),
    ag('Retorno Pós', '2026-12-24', { categoryName: 'Retorno após tratamento' }),
    ag('Desmarcou', '2026-12-24', { idStatus: 57, statusName: 'Desmarcado' }),
    ag('Faltou Ontem', '2026-12-22', { idStatus: 40, statusName: 'Não compareceu' }),
    ag('Sem Categoria', '2026-12-24', { categoryName: null }),
  ];
  const nomes = candidatosDaAgenda(agenda, HOJE).map((c) => c.nome);
  assert.deepEqual(nomes, ['José Souza', 'Maria Silva', 'Ana Lima']); // por dia e hora
});

test('véspera de segunda: a janela vai até o PRÓXIMO dia útil + 1 (sexta enxerga a segunda; quinta de Natal também)', () => {
  assert.equal(ultimoDiaDaJanela('2026-12-23'), '2026-12-25'); // quarta → quinta + 1
  assert.equal(ultimoDiaDaJanela('2026-12-18'), '2026-12-22'); // sexta → segunda + 1
  assert.equal(ultimoDiaDaJanela('2026-12-24'), '2026-12-29'); // quinta: 25 é Natal, 26–27 fim de semana → segunda 28 + 1
  assert.equal(ultimoDiaDaJanela('2026-12-27'), '2026-12-29'); // domingo → segunda + 1
  // a consulta de segunda às 08h de quem não tem conversa: na sexta ela já entra (antes só abria na segunda 08h, depois da véspera)
  const sexta = candidatosDaAgenda([ag('Cliente Segunda', '2026-12-21', { timeLocal: '08:00' }), ag('Cliente Terca', '2026-12-22'), ag('Cliente Quarta', '2026-12-23')], '2026-12-18');
  assert.deepEqual(sexta.map((c) => c.nome), ['Cliente Segunda', 'Cliente Terca']);
});

test('consulta de HOJE que já passou não ganha conversa; a que ainda vai acontecer, sim', () => {
  const agenda = [ag('Ja Passou', HOJE, { timeLocal: '10:00' }), ag('Vai Vir', HOJE, { timeLocal: '16:30' }), ag('Amanha Cedo', '2026-12-24', { timeLocal: '07:00' })];
  assert.deepEqual(candidatosDaAgenda(agenda, HOJE, '14:00').map((c) => c.nome), ['Vai Vir', 'Amanha Cedo']);
  assert.deepEqual(candidatosDaAgenda(agenda, HOJE).map((c) => c.nome).sort(), ['Amanha Cedo', 'Ja Passou', 'Vai Vir']); // sem relógio, como antes
});

test('candidatos: agendamento sem id, sem nome ou sem dia não entra', () => {
  assert.deepEqual(candidatosDaAgenda([ag('A B', '2026-12-24', { idSchedule: null }), ag('', '2026-12-24'), ag('C D', '2026-12-24', { dayLocal: null })], HOJE), []);
});

test('estado efetivo: só LIGA com a chave própria, a régua e a agenda ligadas; qualquer uma fora do ligado = papel; chave própria desligada = desligado', () => {
  assert.equal(estadoEfetivo('ligado', 'ligado', 'ligado'), 'ligado');
  assert.equal(estadoEfetivo('ligado', 'seco', 'ligado'), 'seco');
  assert.equal(estadoEfetivo('ligado', 'ligado', 'seco'), 'seco');
  assert.equal(estadoEfetivo('ligado', 'desligado', 'ligado'), 'seco'); // régua desligada: dá para MEDIR no papel, nunca abrir
  assert.equal(estadoEfetivo('ligado', 'ligado', 'desligado'), 'seco');
  assert.equal(estadoEfetivo('seco', 'ligado', 'ligado'), 'seco');
  assert.equal(estadoEfetivo('desligado', 'ligado', 'ligado'), 'desligado');
  assert.equal(estadoEfetivo('desligado', 'desligado', 'desligado'), 'desligado');
});

test('janela: segunda a SEXTA, 08–20 h de Belém, fora de feriado nacional (a rede fecha no sábado)', () => {
  const belem = (x: string) => new Date(`${x}-03:00`);
  assert.equal(podeAbrirAgora(belem('2026-12-23T10:00:00')), true); // quarta
  assert.equal(podeAbrirAgora(belem('2026-12-23T07:59:00')), false);
  assert.equal(podeAbrirAgora(belem('2026-12-23T20:00:00')), false);
  assert.equal(podeAbrirAgora(belem('2026-12-26T10:00:00')), false); // SÁBADO
  assert.equal(podeAbrirAgora(belem('2026-12-27T10:00:00')), false); // domingo
  assert.equal(podeAbrirAgora(belem('2026-12-25T10:00:00')), false); // Natal (sexta)
  assert.equal(podeAbrirAgora(belem('2026-12-28T10:00:00')), true); // segunda
  assert.equal(podeAbrirAgora(belem('2026-12-24T19:59:00')), true);
});

test('janela: com expediente cadastrado na unidade vale ele (além da janela da régua)', () => {
  const belem = (x: string) => new Date(`${x}-03:00`);
  const exp = { mon: { inicio: 9 * 60, fim: 12 * 60 }, sat: { inicio: 8 * 60, fim: 12 * 60 } };
  assert.equal(podeAbrirAgora(belem('2026-12-28T10:00:00'), 'America/Belem', exp), true);
  assert.equal(podeAbrirAgora(belem('2026-12-28T13:00:00'), 'America/Belem', exp), false); // fora do expediente, dentro da régua
  assert.equal(podeAbrirAgora(belem('2026-12-29T10:00:00'), 'America/Belem', exp), false); // terça sem expediente
  assert.equal(podeAbrirAgora(belem('2026-12-26T10:00:00'), 'America/Belem', exp), true); // se a unidade cadastrou o sábado, vale
  assert.equal(podeAbrirAgora(belem('2026-12-28T08:30:00'), 'America/Belem', exp), false);
});

test('caixa única: só unidade com UMA caixa Cloud na régua', () => {
  const regua = { 12: 'a', 3: 'b', 10: 'b', 4: 'b', 20: 'c' };
  const cloud = new Set([12, 3, 10]);
  assert.equal(caixaUnicaDaUnidade('a', regua, cloud), 12);
  assert.equal(caixaUnicaDaUnidade('b', regua, cloud), null); // duas Cloud
  assert.equal(caixaUnicaDaUnidade('c', regua, cloud), null); // nenhuma Cloud
  assert.equal(caixaUnicaDaUnidade('x', regua, cloud), null);
});

// ── a decisão de cada candidato ─────────────────────────────────────────────────────────────────
const portas = (o: Partial<PortasDoLembrete> = {}): PortasDoLembrete => ({
  contatosPorTelefone: async () => [],
  caixasDoContato: async () => [],
  criarContato: async () => 900,
  abrirConversa: async () => 5000,
  marcarConversa: async () => undefined,
  ...o,
});

test('decidir: sem WhatsApp único no cadastro (nenhum, dois diferentes, busca falhou) → pula, sem ler o CRM', async () => {
  let leituras = 0;
  const p = { contatosPorTelefone: async () => { leituras++; return []; }, caixasDoContato: async () => [] };
  assert.deepEqual(await decidirCandidato([], [], 12, p), { tipo: 'pular', motivo: 'sem-whatsapp-unico' });
  assert.deepEqual(await decidirCandidato(['5599981110001', '5599981110002'], [], 12, p), { tipo: 'pular', motivo: 'sem-whatsapp-unico' });
  assert.deepEqual(await decidirCandidato(null, [], 12, p), { tipo: 'pular', motivo: 'cadastro-nao-lido' });
  assert.equal(leituras, 0);
});

test('decidir: já tem conversa na listagem (com ou sem o 9) → pula; contato com conversa NESTA caixa (ao vivo) → pula; em outra caixa → abre', async () => {
  const fone = '5599981110001';
  assert.equal((await decidirCandidato([fone], [{ telefone: '+559981110001' }], 12, portas())).tipo, 'pular'); // sem o 9
  const comConversa = { contatosPorTelefone: async () => [{ id: 7, telefone: '+559981110001' }], caixasDoContato: async () => [3, 12] };
  assert.deepEqual(await decidirCandidato([fone], [], 12, comConversa), { tipo: 'pular', motivo: 'ja-tem-conversa' });
  const outraCaixa = { contatosPorTelefone: async () => [{ id: 7, telefone: '+559981110001' }], caixasDoContato: async () => [3] };
  const v = await decidirCandidato([fone], [], 12, outraCaixa);
  assert.equal(v.tipo, 'abrir');
  assert.equal((v as { contato: number | null }).contato, 7);
});

test('decidir: dois contatos com o mesmo telefone = não adivinha; leitura do CRM falhou = não abre; nenhum contato = abre com contato novo', async () => {
  const fone = '5599981110001';
  const dois = { contatosPorTelefone: async () => [{ id: 1, telefone: '+559981110001' }, { id: 2, telefone: '+5599981110001' }], caixasDoContato: async () => [] };
  assert.deepEqual(await decidirCandidato([fone], [], 12, dois), { tipo: 'pular', motivo: 'contatos-parecidos' });
  const quebra = { contatosPorTelefone: async () => { throw new Error('502'); }, caixasDoContato: async () => [] };
  assert.deepEqual(await decidirCandidato([fone], [], 12, quebra), { tipo: 'pular', motivo: 'sem-leitura-do-crm' });
  const quebra2 = { contatosPorTelefone: async () => [{ id: 1, telefone: '+559981110001' }], caixasDoContato: async () => { throw new Error('502'); } };
  assert.deepEqual(await decidirCandidato([fone], [], 12, quebra2), { tipo: 'pular', motivo: 'sem-leitura-do-crm' });
  const novo = await decidirCandidato([fone], [], 12, portas());
  assert.deepEqual(novo, { tipo: 'abrir', contato: null, telefone: '+5599981110001' });
});

test('telefone do cadastro que não é celular do Brasil → «telefone-invalido» (sem tentar criar contato a cada 15 min)', async () => {
  let leituras = 0;
  const p = { contatosPorTelefone: async () => { leituras++; return []; }, caixasDoContato: async () => [] };
  for (const f of ['1234567890123', '5599', '5599981110', '551181110001999']) assert.deepEqual(await decidirCandidato([f], [], 12, p), { tipo: 'pular', motivo: 'telefone-invalido' }, f);
  assert.equal(leituras, 0);
  assert.equal((await decidirCandidato(['5599981110001'], [], 12, p)).tipo, 'abrir');
  assert.equal((await decidirCandidato(['559981110001'], [], 12, p)).tipo, 'abrir'); // sem o 9: celular antigo, vale
});

test('tratamento e alta: contato com funil Tratamento, etapa_tratamento preenchida ou etapa Fechou NÃO ganha conversa', async () => {
  assert.equal(ehPacienteDeTratamentoOuAlta({ funil: 'Tratamento' }), true);
  assert.equal(ehPacienteDeTratamentoOuAlta({ etapa_tratamento: 'Em tratamento' }), true);
  assert.equal(ehPacienteDeTratamentoOuAlta({ etapa: 'Fechou' }), true);
  assert.equal(ehPacienteDeTratamentoOuAlta({ funil: 'Comercial', etapa: 'Agendado', etapa_tratamento: '  ' }), false);
  assert.equal(ehPacienteDeTratamentoOuAlta({}), false);
  assert.equal(ehPacienteDeTratamentoOuAlta(undefined), false);
  for (const attrs of [{ funil: 'Tratamento' }, { etapa_tratamento: 'Alta' }, { etapa: 'Fechou' }]) {
    const p = { contatosPorTelefone: async () => [{ id: 7, telefone: '+559981110001', attrs }], caixasDoContato: async () => [] };
    assert.deepEqual(await decidirCandidato(['5599981110001'], [], 12, p), { tipo: 'pular', motivo: 'em-tratamento-ou-alta' }, JSON.stringify(attrs));
  }
  const lead = { contatosPorTelefone: async () => [{ id: 7, telefone: '+559981110001', attrs: { etapa: 'Novo lead', funil: 'Comercial' } }], caixasDoContato: async () => [] };
  assert.equal((await decidirCandidato(['5599981110001'], [], 12, lead)).tipo, 'abrir');
});

test('homônimo com lista cheia: a busca da franquia devolve no máximo 20; lista cheia = pode haver outro cadastro igual que não veio → sem palpite', () => {
  const c = (name: string, whatsapp: string | null) => ({ name, whatsapp });
  const cheia = [c('Maria Silva', '99981110001'), ...Array.from({ length: 19 }, (_, i) => c(`Maria Silvana ${i}`, '99981110002'))];
  assert.equal(cheia.length, 20);
  assert.deepEqual(fonesDoCadastroSemPalpite(cheia, 'Maria Silva'), []);
  assert.deepEqual(fonesDoCadastroSemPalpite(cheia.slice(0, 19), 'Maria Silva'), ['5599981110001']); // 19: a lista não estourou o limite
});

test('palpite de identidade: duas «Maria Silva» (uma sem WhatsApp, ou com telefones diferentes) → não casa; o mesmo telefone nos dois cadastros ou um cadastro só → casa', () => {
  const c = (name: string, whatsapp: string | null) => ({ name, whatsapp });
  assert.deepEqual(fonesDoCadastroSemPalpite([c('Maria Silva', '99981110001'), c('Maria Silva', null)], 'Maria Silva'), []); // o caso do sênior
  assert.deepEqual(fonesDoCadastroSemPalpite([c('Maria Silva', '99981110001'), c('Maria Silva', '99981110002')], 'maria silva'), []);
  assert.deepEqual(fonesDoCadastroSemPalpite([c('Maria Silva', '(99) 98111-0001'), c('MARIA SILVA', '5599981110001')], 'Maria Silva'), ['5599981110001']); // cadastro duplicado da mesma pessoa
  assert.deepEqual(fonesDoCadastroSemPalpite([c('Maria Silva', '99981110001'), c('Maria Souza', '99981110002')], 'Maria Silva'), ['5599981110001']);
  assert.deepEqual(fonesDoCadastroSemPalpite([c('Maria Silva', null)], 'Maria Silva'), []);
  assert.deepEqual(fonesDoCadastroSemPalpite([c('Maria Souza', '99981110002')], 'Maria Silva'), []);
  assert.deepEqual(fonesDoCadastroSemPalpite([c('Maria Silva', '123')], 'Maria Silva'), []);
});

// ── o ciclo ──────────────────────────────────────────────────────────────────────────────────
function deps(agenda: SpineSchedule[] | null, p: PortasDoLembrete, o: Partial<DepsDoCiclo> = {}, fones: Record<string, string[] | null> = {}) {
  const anotadas: Array<{ idSchedule: number; acao: string; motivo: string }> = [];
  const d: DepsDoCiclo = {
    portas: p,
    agenda: async () => agenda,
    fonesDoNome: async (nome) => (nome in fones ? fones[nome]! : ['5599981110001']),
    conversasDaCaixa: async () => [],
    anotar: (c, acao, motivo) => anotadas.push({ idSchedule: c.idSchedule, acao, motivo }),
    ...o,
  };
  return { d, anotadas };
}
function portasEspia(o: Partial<PortasDoLembrete> = {}) {
  const log: string[] = [];
  const p: PortasDoLembrete = {
    contatosPorTelefone: async (t) => { log.push(`busca ${t}`); return []; },
    caixasDoContato: async () => [],
    criarContato: async (n, t) => { log.push(`cria ${n} ${t}`); return 900; },
    abrirConversa: async (c, cx) => { log.push(`abre ${c} ${cx}`); return 5000; },
    marcarConversa: async (v) => { log.push(`marca ${v}`); },
    ...o,
  };
  return { p, log };
}

test('LIGADO: abre UMA conversa para quem tem consulta e não tem conversa (cria o contato quando não existe) e nunca manda mensagem', async () => {
  const { p, log } = portasEspia();
  const { d } = deps([ag('Maria Silva', '2026-12-24')], p);
  const r = await cicloDoLembrete(d, 12, 'doutor-hernia-imperatriz', 'ligado', HOJE);
  assert.deepEqual(log, ['busca 5599981110001', 'cria Maria Silva +5599981110001', 'abre 900 12', 'marca 5000']);
  assert.equal(r.abertas, 1);
  assert.deepEqual(Object.keys(p).sort(), ['abrirConversa', 'caixasDoContato', 'contatosPorTelefone', 'criarContato', 'marcarConversa']); // a porta nem tem «mandar mensagem» nem «gravar atributo»
});

test('a conversa aberta é MARCADA; se a marca falha duas vezes, o erro grave fica no resumo (e a conversa não é perdida: não abre outra)', async () => {
  let tentativas = 0;
  const { p } = portasEspia({ marcarConversa: async () => { tentativas++; throw new Error('Chatwoot 500'); } });
  const { d } = deps([ag('Maria Silva', '2026-12-24')], p);
  const r = await cicloDoLembrete(d, 12, 's', 'ligado', HOJE);
  assert.equal(tentativas, 2);
  assert.equal(r.abertas, 1);
  assert.equal(r.semMarca, 1);
  await cicloDoLembrete(d, 12, 's', 'ligado', HOJE);
  assert.equal(tentativas, 2, 'o agendamento já foi aberto: nada de segunda conversa');
});

test('LIGADO: contato que já existe (importado, sem conversa) → abre a conversa dele, sem criar contato', async () => {
  const { p, log } = portasEspia({ contatosPorTelefone: async () => [{ id: 77, telefone: '+559981110001' }] });
  await cicloDoLembrete(deps([ag('Maria Silva', '2026-12-24')], p).d, 12, 's', 'ligado', HOJE);
  assert.deepEqual(log, ['abre 77 12', 'marca 5000']);
});

test('1 abertura por consulta: o ciclo seguinte (listagem ainda velha, mesmo agendamento) não abre outra', async () => {
  const { p, log } = portasEspia();
  const { d } = deps([ag('Maria Silva', '2026-12-24')], p);
  await cicloDoLembrete(d, 12, 's', 'ligado', HOJE);
  await cicloDoLembrete(d, 12, 's', 'ligado', HOJE);
  assert.equal(log.filter((l) => l.startsWith('abre')).length, 1);
});

test('SECO: decide, anota «mandaria» e não escreve NADA no CRM (nem contato, nem conversa)', async () => {
  const { p, log } = portasEspia();
  const { d, anotadas } = deps([ag('Maria Silva', '2026-12-24')], p);
  const r = await cicloDoLembrete(d, 12, 's', 'seco', HOJE);
  assert.deepEqual(log, ['busca 5599981110001']); // só leitura
  assert.equal(r.abriria, 1);
  assert.equal(r.abertas, 0);
  assert.equal(anotadas.length, 1);
  assert.equal(anotadas[0]!.acao, 'mandaria');
});

test('quem já tem conversa na caixa (listagem) não ganha outra; quem está sem WhatsApp único no cadastro também não', async () => {
  const { p, log } = portasEspia();
  const agenda = [ag('Com Conversa', '2026-12-24'), ag('Sem Fone', '2026-12-24'), ag('Dois Fones', '2026-12-24'), ag('Cadastro Fora', '2026-12-24')];
  const { d, anotadas } = deps(agenda, p, { conversasDaCaixa: async () => [{ telefone: '+559981110001' }] }, { 'Com Conversa': ['5599981110001'], 'Sem Fone': [], 'Dois Fones': ['5599981110002', '5599981110003'], 'Cadastro Fora': null });
  const r = await cicloDoLembrete(d, 12, 's', 'ligado', HOJE);
  assert.deepEqual(log, []);
  assert.deepEqual(r.puladas, { 'ja-tem-conversa': 1, 'sem-whatsapp-unico': 2, 'cadastro-nao-lido': 1 });
  assert.equal(anotadas.length, 4);
});

test('agenda ou listagem da caixa que não leu: nada a fazer (nunca abre na dúvida)', async () => {
  const { p, log } = portasEspia();
  const r1 = await cicloDoLembrete(deps(null, p).d, 12, 's', 'ligado', HOJE);
  assert.equal(r1.candidatos, 0);
  const r2 = await cicloDoLembrete(deps([ag('Maria Silva', '2026-12-24')], p, { conversasDaCaixa: async () => { throw new Error('502'); } }).d, 12, 's', 'ligado', HOJE);
  assert.equal(r2.abertas, 0);
  assert.deepEqual(log, []);
});

test('erro ao abrir: não derruba o ciclo, conta como pulada e tenta de novo no próximo', async () => {
  let falha = true;
  const { p, log } = portasEspia({ abrirConversa: async (c, cx) => { if (falha) throw new Error('Chatwoot 500'); log.push(`abre ${c} ${cx}`); return 1; }, criarContato: async () => 900 });
  const { d, anotadas } = deps([ag('Maria Silva', '2026-12-24'), ag('Outra Pessoa', '2026-12-24')], p);
  const r1 = await cicloDoLembrete(d, 12, 's', 'ligado', HOJE);
  assert.equal(r1.abertas, 0);
  assert.deepEqual(anotadas, [], 'ligado não escreve na tela do «só no papel»');
  assert.equal(r1.puladas['erro-ao-abrir'], 2);
  falha = false; // (sem esquecer nada: quem falhou ao abrir NÃO fica marcado como aberto)
  const r2 = await cicloDoLembrete(d, 12, 's', 'ligado', HOJE);
  assert.equal(r2.abertas, 2);
});

test('teto por ciclo: no máximo MAX_ABERTURAS_POR_CICLO conversas, o resto fica para o próximo', async () => {
  const { p } = portasEspia();
  const nomes = Array.from({ length: MAX_ABERTURAS_POR_CICLO + 5 }, (_, i) => `Paciente Numero${String.fromCharCode(97 + (i % 26))}${i}`);
  const fones: Record<string, string[]> = Object.fromEntries(nomes.map((n, i) => [n, [`55999811${String(10000 + i)}`]]));
  const { d } = deps(nomes.map((n) => ag(n, '2026-12-24')), p, {}, fones);
  const r1 = await cicloDoLembrete(d, 12, 's', 'ligado', HOJE);
  assert.equal(r1.abertas, MAX_ABERTURAS_POR_CICLO);
  const r2 = await cicloDoLembrete(d, 12, 's', 'ligado', HOJE);
  assert.equal(r2.abertas, 5);
});

// ── o worker: só unidade fora da Kommo, só com régua e agenda ──────────────────────────────────────
const IMP: ConfigChatwootUnidade = {
  ...SEMENTE_PARAUAPEBAS,
  slug: 'doutor-hernia-imperatriz',
  contaId: 6,
  subdominio: null,
  prefixoModelos: 'imperatriz_',
  kapsoPhoneNumberId: null,
  wabaId: null,
  envSufixo: 'IMPERATRIZ',
  caixas: [{ id: 12, tipo: 'cloud' }],
};
const SLUG_IMP = 'doutor-hernia-imperatriz';
const AMBIENTE = { CHATWOOT_API_TOKEN: 'tk', CHATWOOT_CONTA_ID: '1', CHATWOOT_URL: 'https://crm.exemplo.test' };
async function worker(env: Record<string, string | undefined>, cfg: ConfigChatwootUnidade = IMP) {
  aplicarConfigs([SEMENTE_PARAUAPEBAS, cfg]);
  const vistas: Array<{ slug: string; caixa: number; modo: string }> = [];
  const ctx = criarContextoChatwoot({ url: 'https://crm.exemplo.test', token: 'tk', conta: 1 } as never);
  // unidade de conta própria sem a chave na lista nasce em «só no papel» (regra da casa); a lista do ambiente liga
  const todas = { CHATWOOT_KOMMO_CORTADO_SLUGS: SLUG_IMP, CHATWOOT_CONVERSA_DO_LEMBRETE_SLUGS: SLUG_IMP, CHATWOOT_REGUA_SLUGS: SLUG_IMP, CHATWOOT_AGENDA_SLUGS: SLUG_IMP, ...AMBIENTE, ...env } as NodeJS.ProcessEnv;
  await varrerConversasDoLembrete(ctx, todas, new Date('2026-12-23T13:00:00Z'), async (_c, slug, caixa, modo) => void vistas.push({ slug, caixa, modo }));
  return vistas;
}

test('worker: cortada da Kommo com a chave, a régua e a agenda ligadas → um ciclo LIGADO na caixa dela; com a régua ou a agenda no papel, ciclo no papel', async () => {
  assert.deepEqual(await worker({}), [{ slug: SLUG_IMP, caixa: 12, modo: 'ligado' }]);
  assert.deepEqual(await worker({ CHATWOOT_REGUA_SLUGS: '' }), [{ slug: SLUG_IMP, caixa: 12, modo: 'seco' }]);
  assert.deepEqual(await worker({ CHATWOOT_AGENDA_SLUGS: '' }), [{ slug: SLUG_IMP, caixa: 12, modo: 'seco' }]);
  assert.deepEqual(await worker({ CHATWOOT_CONVERSA_DO_LEMBRETE_SLUGS: '' }), [{ slug: SLUG_IMP, caixa: 12, modo: 'seco' }]); // conta própria nasce no papel
});

test('worker: NÃO roda em unidade que não saiu da Kommo, nem onde a chave própria está desligada', async () => {
  assert.deepEqual(await worker({ CHATWOOT_KOMMO_CORTADO_SLUGS: '' }), []); // no Kommo o lembrete é do robô de lá
  assert.deepEqual(await worker({ CHATWOOT_KOMMO_CORTADO_SLUGS: 'doutor-hernia-timbo' }), []);
  // unidade sem conta própria (como Parauapebas) sem a chave na lista: desligada
  assert.deepEqual(await worker({ CHATWOOT_CONVERSA_DO_LEMBRETE_SLUGS: '' }, { ...IMP, contaId: null }), []);
});

test('worker: unidade com duas caixas Cloud na régua não abre conversa (não há como saber por qual a clínica fala com o paciente)', async () => {
  assert.deepEqual(await worker({}, { ...IMP, caixas: [{ id: 12, tipo: 'cloud' }, { id: 13, tipo: 'cloud' }] }), []);
});

test('portas do Chatwoot: o que cada chamada pede (busca pelos 8 últimos dígitos, só contato do mesmo telefone, origem pela contactable_inboxes)', async () => {
  const chamadas: string[] = [];
  const resposta = (corpo: unknown) => ({ ok: true, status: 200, json: async () => corpo, text: async () => JSON.stringify(corpo), headers: new Headers() });
  const fetchFalso = (async (url: string, init?: { method?: string; body?: string }) => {
    const u = new URL(url);
    chamadas.push(`${init?.method ?? 'GET'} ${u.pathname.replace('/api/v1/accounts/6/', '')}${u.search}${init?.body ? ` ${init.body}` : ''}`);
    if (u.pathname.endsWith('/contacts/search')) return resposta({ payload: [{ id: 1, phone_number: '+559981110001' }, { id: 2, phone_number: '+559881110001' }] });
    if (u.pathname.endsWith('/contacts/1/conversations')) return resposta({ payload: [{ inbox_id: 3 }, { inbox_id: 12 }, { inbox_id: 3, labels: ['historico'], status: 'open' }, { inbox_id: 9, labels: ['historico'] }] });
    if (u.pathname.endsWith('/conversations/4321') && (init?.method ?? 'GET') === 'GET') return resposta({ id: 4321, labels: [] });
    if (u.pathname.endsWith('/conversations/4321/labels')) return resposta({ payload: ['lembrete-consulta'] });
    if (u.pathname.endsWith('/contactable_inboxes')) return resposta({ payload: [{ inbox: { id: 3 }, source_id: 'x' }, { inbox: { id: 12 }, source_id: '559981110001' }] });
    if (u.pathname.endsWith('/conversations') && init?.method === 'POST') return resposta({ id: 4321 });
    if (u.pathname.endsWith('/contacts') && init?.method === 'POST') return resposta({ payload: { contact: { id: 88 } } });
    return resposta({});
  }) as never;
  const ctx = { conta: { url: 'https://crm.exemplo.test', token: 't', conta: 6 }, fetch: fetchFalso, agora: () => Date.now() } as never;
  const porta = portasDoChatwoot(ctx);
  assert.deepEqual((await porta.contatosPorTelefone('5599981110001')).map((c) => [c.id, c.telefone]), [[1, '+559981110001']]); // o de outro DDD não entra
  assert.deepEqual(await porta.caixasDoContato(1), [3, 12]); // as duas de ARQUIVO (etiqueta historico) não contam
  assert.equal(await porta.criarContato('Maria', '+5599981110001'), 88);
  assert.equal(await porta.abrirConversa(1, 12), 4321);
  await porta.marcarConversa(4321);
  assert.ok(chamadas.includes('GET contacts/search?q=81110001'));
  assert.ok(chamadas.some((c) => c.startsWith('POST conversations ') && c.includes('"source_id":"559981110001"') && c.includes('"inbox_id":12') && c.includes('"contact_id":1')));
  assert.ok(chamadas.some((c) => c.startsWith('POST conversations/4321/labels') && c.includes('lembrete-consulta')), 'a etiqueta foi posta');
  assert.ok(!chamadas.some((c) => /messages|custom_attributes/.test(c)), 'nenhuma mensagem nem atributo');
});

test('catálogo: a automação existe, nasce desligada, exige seco antes e o catálogo segue sem problemas', () => {
  const a = automacaoPorId('chatwoot-conversa-do-lembrete');
  assert.ok(a);
  assert.equal(a!.quandoVazio, 'desligado');
  assert.equal(a!.exigeSecoAntes, true);
  assert.equal(a!.chave, 'CHATWOOT_CONVERSA_DO_LEMBRETE_SLUGS');
  assert.deepEqual(verificarCatalogo(), []);
});
