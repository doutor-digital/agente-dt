import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITENS } from './itens.js';
import { conferirChecklist, moedaEmReais, prazoDoItem, resumoDaGrade, somarDias, type ItemConferido, type LeituraDaUnidade, type Marcacao } from './conferir.js';

const VAZIA: LeituraDaUnidade = {
  unidade: { id: 'u1', slug: 'nova', nome: 'Nova' },
  enderecoPreenchido: false,
  mapaPreenchido: false,
  fuso: null,
  agenda: { ligada: false, tokenPresente: false },
  grade: { configurada: false, resumo: 'seg/ter/qua/qui/sex 08:00–18:00' },
  preco: { valor: null, comSinal: null },
  exigeSinal: false,
  chatwoot: null,
  bloqueios: { total: 0, ultimoCriadoEm: null, diasInteirosAFrente: 0, proximoDiaInteiro: null },
  baseIa: { entradas: 0 },
  chaves: { ia: 'desligado', agenda: 'desligado', travaPreco: 'desligado' },
  iaMensagens7d: 0,
};

const PRONTA: LeituraDaUnidade = {
  ...VAZIA,
  enderecoPreenchido: true,
  mapaPreenchido: true,
  fuso: 'America/Sao_Paulo',
  agenda: { ligada: true, tokenPresente: true },
  grade: { configurada: true, resumo: 'seg/ter/qua/qui/sex 07:00–21:00' },
  preco: { valor: 350, comSinal: 250 },
  chatwoot: { contaId: 6, celularDaUnidade: true, caixasOficiais: 1, caixasNaoOficiais: 1, numeroKapsoVinculado: true, wabaVinculada: true },
  bloqueios: { total: 412, ultimoCriadoEm: new Date('2026-12-23T21:02:00Z'), diasInteirosAFrente: 3, proximoDiaInteiro: '2026-12-25' },
  baseIa: { entradas: 40 },
  chaves: { ia: 'ligado', agenda: 'ligado', travaPreco: 'ligado' },
  iaMensagens7d: 120,
};

const marca = (itemId: string, status: Marcacao['status'], por = 'Ana'): Marcacao => ({ itemId, status, obs: null, marcadoPor: por, marcadoEm: new Date('2026-12-24T15:30:00Z') });
const achar = (r: ReturnType<typeof conferirChecklist>, id: string): ItemConferido => r.blocos.flatMap((b) => b.itens).find((i) => i.id === id)!;

test('catálogo: todos os 14 blocos, ids únicos e os 🤖 sem verificador dizem onde conferir à mão', () => {
  assert.equal(new Set(ITENS.map((i) => i.id)).size, ITENS.length);
  assert.equal(new Set(ITENS.map((i) => i.bloco)).size, 14);
  assert.equal(ITENS.length, 63); // os 63 itens do CHECKLIST.md v4
  for (const i of ITENS.filter((x) => x.robo && !x.auto)) assert.ok(i.conferirNa, `item ${i.id} é 🤖 sem verificador e sem «conferirNa»`);
});

test('prazo: D-15 vence D-15, semana 1 vence D-8, semana 2 vence D-1, entrega e treinamento vencem D, 13.3 vence D+30', () => {
  const D = '2026-01-20';
  assert.equal(prazoDoItem({ quando: 'D-15' }, D), '2026-01-05');
  assert.equal(prazoDoItem({ quando: 'semana 1' }, D), '2026-01-12');
  assert.equal(prazoDoItem({ quando: 'semana 2' }, D), '2026-01-19');
  assert.equal(prazoDoItem({ quando: 'entrega' }, D), '2026-01-20');
  assert.equal(prazoDoItem({ quando: 'treinamento' }, D), '2026-01-20');
  const i133 = ITENS.find((i) => i.id === '13.3')!;
  assert.equal(prazoDoItem(i133, D), '2026-02-19');
  assert.equal(prazoDoItem({ quando: 'D-15' }, null), null);
  assert.equal(somarDias('2026-12-31', 1), '2027-01-01');
});

test('faltam: conta falta + sem dado; feito e não se aplica não contam', () => {
  const r = conferirChecklist(PRONTA, { dataEntrega: null, marcacoes: [], hoje: '2026-12-24' });
  const todos = r.blocos.flatMap((b) => b.itens);
  assert.equal(r.faltam, todos.filter((i) => i.status === 'falta' || i.status === 'sem_dado').length);
  assert.equal(achar(r, '7.2').status, 'feito');
  assert.match(achar(r, '7.2').prova, /412 bloqueios, último 23\/12 18:02/);
  assert.equal(achar(r, '8.5').status, 'nao_se_aplica');
  assert.equal(achar(r, '8.7').status, 'feito');
  // unidade vazia falta mais
  assert.ok(conferirChecklist(VAZIA, { dataEntrega: null, marcacoes: [], hoje: '2026-12-24' }).faltam > r.faltam);
});

test('verificadores: sinais de que falta algo dizem o quê, e nunca citam token/telefone', () => {
  const r = conferirChecklist({ ...PRONTA, enderecoPreenchido: false, chaves: { ...PRONTA.chaves, agenda: 'seco' }, baseIa: { entradas: 3 } }, { dataEntrega: null, marcacoes: [], hoje: '2026-12-24' });
  assert.equal(achar(r, '1.6').status, 'falta');
  assert.match(achar(r, '1.6').prova, /endereço/);
  assert.match(achar(r, '7.4').prova, /só no papel/);
  assert.match(achar(r, '8.1').prova, /só 3 itens/);
  assert.match(achar(r, '7.1').prova, /token presente/);
  for (const i of r.blocos.flatMap((b) => b.itens)) assert.doesNotMatch(i.prova, /\d{10,}|https?:|eyJ/);
});

test('preço fora da tabela única vira «sem dado» (pode ser o plano da cidade), não «falta»', () => {
  const r = conferirChecklist({ ...PRONTA, preco: { valor: 200, comSinal: null } }, { dataEntrega: null, marcacoes: [], hoje: '2026-12-24' });
  assert.equal(achar(r, '1.8').status, 'sem_dado');
});

test('IA ligada mas 0 mensagens em 7 dias = falta; em seco = falta', () => {
  assert.equal(achar(conferirChecklist({ ...PRONTA, iaMensagens7d: 0 }, { dataEntrega: null, marcacoes: [], hoje: '2026-12-24' }), '8.7').status, 'falta');
  assert.match(achar(conferirChecklist({ ...PRONTA, chaves: { ...PRONTA.chaves, ia: 'seco' } }, { dataEntrega: null, marcacoes: [], hoje: '2026-12-24' }), '8.7').prova, /seco/);
});

test('item manual: começa em falta; marcação à mão vira feito com «marcado por»', () => {
  const sem = conferirChecklist(PRONTA, { dataEntrega: null, marcacoes: [], hoje: '2026-12-24' });
  assert.equal(achar(sem, '0.3').status, 'falta');
  assert.equal(achar(sem, '0.3').manual, true);
  const com = conferirChecklist(PRONTA, { dataEntrega: null, marcacoes: [marca('0.3', 'feito')], hoje: '2026-12-24' });
  assert.equal(achar(com, '0.3').status, 'feito');
  assert.match(achar(com, '0.3').prova, /^marcado por Ana em 24\/12 12:30$/);
  assert.equal(com.faltam, sem.faltam - 1);
  // desfazer
  assert.equal(achar(conferirChecklist(PRONTA, { dataEntrega: null, marcacoes: [marca('0.3', 'falta')], hoje: '2026-12-24' }), '0.3').status, 'falta');
});

test('marcação manual só vence o automático quando o automático NÃO tem dado', () => {
  // automático tem dado (falta): a marcação «feito» NÃO esconde, e a divergência aparece
  const a = conferirChecklist(VAZIA, { dataEntrega: null, marcacoes: [marca('8.1', 'feito')], hoje: '2026-12-24' });
  assert.equal(achar(a, '8.1').status, 'falta');
  assert.match(achar(a, '8.1').prova, /Ana marcou «feito» à mão, mas a conferência automática manda/);
  assert.equal(achar(a, '8.1').manual, false);
  // 🤖 sem fonte no banco (2.1): manual vence
  assert.equal(achar(conferirChecklist(VAZIA, { dataEntrega: null, marcacoes: [], hoje: '2026-12-24' }), '2.1').status, 'sem_dado');
  assert.match(achar(conferirChecklist(VAZIA, { dataEntrega: null, marcacoes: [], hoje: '2026-12-24' }), '2.1').prova, /^conferir à mão: Kapso/);
  assert.equal(achar(conferirChecklist(VAZIA, { dataEntrega: null, marcacoes: [marca('2.1', 'feito')], hoje: '2026-12-24' }), '2.1').status, 'feito');
  // automático «sem dado» (preço diferente): manual vence
  const p = conferirChecklist({ ...PRONTA, preco: { valor: 200, comSinal: 150 } }, { dataEntrega: null, marcacoes: [marca('1.8', 'feito', 'João')], hoje: '2026-12-24' });
  assert.equal(achar(p, '1.8').status, 'feito');
  assert.equal(achar(p, '1.8').marcadoPor, 'João');
});

test('condicional 8.5: sem sinal na unidade = não se aplica; com sinal = pendente com aviso da decisão (Pluggy); manual «não se aplica» vale', () => {
  const sem = conferirChecklist(PRONTA, { dataEntrega: null, marcacoes: [], hoje: '2026-12-24' });
  assert.equal(achar(sem, '8.5').status, 'nao_se_aplica');
  assert.ok(achar(sem, '8.5').condicional);
  assert.match(achar(sem, '8.5').aviso ?? '', /PLUGGY/);
  const com = conferirChecklist({ ...PRONTA, exigeSinal: true }, { dataEntrega: null, marcacoes: [], hoje: '2026-12-24' });
  assert.equal(achar(com, '8.5').status, 'sem_dado');
  assert.equal(achar(conferirChecklist({ ...PRONTA, exigeSinal: true }, { dataEntrega: null, marcacoes: [marca('8.5', 'nao_se_aplica')], hoje: '2026-12-24' }), '8.5').status, 'nao_se_aplica');
});

test('vencido e próximo: o mais atrasado vem primeiro; feito nunca vence; sem vencido vem o próximo a vencer; sem data vem o primeiro da ordem', () => {
  // entrega 06/01/2026+1 ano: hoje 24/12 → D-15 vencido se D <= 08/01/2027
  const r = conferirChecklist(VAZIA, { dataEntrega: '2027-01-05', marcacoes: [marca('0.1', 'feito')], hoje: '2026-12-24' });
  // D-15 = 2026-12-21 (vencido); 0.1 feito não conta
  assert.equal(achar(r, '0.1').vencido, false);
  assert.equal(achar(r, '0.2').vencido, true);
  assert.equal(achar(r, '1.1').prazo, '2026-12-28'); // semana 1 = D-8, ainda não venceu
  assert.equal(achar(r, '1.1').vencido, false);
  assert.equal(r.proximoVencido?.id, '0.2');
  // tudo do D-15 feito: o mais atrasado passa a ser nenhum vencido → próximo a vencer (semana 1, D-8 = 28/12)
  const d15 = ITENS.filter((i) => i.quando === 'D-15').map((i) => marca(i.id, 'feito'));
  const r2 = conferirChecklist(VAZIA, { dataEntrega: '2027-01-05', marcacoes: d15, hoje: '2026-12-24' });
  assert.equal(r2.blocos.flatMap((b) => b.itens).some((i) => i.vencido), false);
  assert.equal(r2.proximoVencido?.prazo, '2026-12-28');
  assert.equal(r2.proximoVencido?.id, '1.1');
  // mais atrasado primeiro: entrega 2026-12-30 → D-15 = 15/12 (9 dias) e semana 1 = 22/12
  const r3 = conferirChecklist(VAZIA, { dataEntrega: '2026-12-30', marcacoes: [], hoje: '2026-12-24' });
  assert.equal(r3.proximoVencido?.quando, 'D-15');
  // sem data: sem prazo, sem vencido, primeiro pendente na ordem
  const r4 = conferirChecklist(VAZIA, { dataEntrega: null, marcacoes: [], hoje: '2026-12-24' });
  assert.equal(r4.proximoVencido?.id, '0.1');
  assert.equal(achar(r4, '0.1').prazo, null);
  assert.equal(achar(r4, '0.1').vencido, false);
  // tudo feito = sem próximo
  const todas = ITENS.map((i) => marca(i.id, 'feito'));
  const fim = conferirChecklist(PRONTA, { dataEntrega: null, marcacoes: todas, hoje: '2026-12-24' });
  assert.equal(fim.faltam, 0);
  assert.equal(fim.proximoVencido, null);
});

test('saída: blocos 0–13 em ordem, cada item com os campos que a tela usa', () => {
  const r = conferirChecklist(PRONTA, { dataEntrega: '2027-01-05', marcacoes: [], hoje: '2026-12-24' });
  assert.deepEqual(r.blocos.map((b) => b.bloco), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  const i = achar(r, '7.2');
  for (const k of ['id', 'titulo', 'quem', 'quando', 'status', 'prova', 'prazo', 'vencido', 'marcadoPor', 'marcadoEm'] as const) assert.ok(k in i, k);
  assert.deepEqual(r.unidade, { slug: 'nova', nome: 'Nova' });
});

test('moedaEmReais e resumoDaGrade', () => {
  assert.equal(moedaEmReais('R$ 350,00'), 350);
  assert.equal(moedaEmReais('R$ 1.250,50'), 1250.5);
  assert.equal(moedaEmReais(250), 250);
  assert.equal(moedaEmReais('a combinar'), null);
  assert.equal(moedaEmReais(undefined), null);
  const fab = { spineAgendaStart: '08:00', spineAgendaEnd: '18:00', spineLunchStart: '12:00', spineLunchEnd: '13:00', spineAgendaDays: [1, 2, 3, 4, 5], spineDayHours: null };
  assert.equal(resumoDaGrade(fab).configurada, false);
  assert.equal(resumoDaGrade({ ...fab, spineAgendaStart: '07:00' }).configurada, true);
  assert.equal(resumoDaGrade({ ...fab, spineDayHours: { '6': { start: '07:00', end: '13:00' } } }).configurada, true);
  assert.match(resumoDaGrade({ ...fab, spineDayHours: { '6': {} } }).resumo, /sáb/);
});
