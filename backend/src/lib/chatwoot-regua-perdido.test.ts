/**
 * Régua do PERDIDO (48/96/120 h) — bateria de follow-up de 21/12/2026 (carga-crm-2112/followup-modelo, achados F1, F3 e F4; ordem do João 21/12 16:14).
 *  - F1: o degrau que vencia no DOMINGO (régua fechada) se perdia: 14% dos degraus. Agora ele sai na próxima abertura (segunda 08:00), e dois degraus empurrados
 *    nunca saem no mesmo dia (o seguinte espera 24 h).
 *  - F3: Perdido com motivo de perda que encerra o contato («Sem interesse», «Outra cidade», «Plano de saúde»…) não recebe 48/96/120 h (o Kommo já respeitava).
 *  - F4: «não quero mais» / «desisti» / «não tenho interesse» como fala CURTA para a escada; «não quero mais esperar» é o contrário e segue.
 * Datas: 2026-11-16 é segunda; Belém é UTC-3.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decidirRegua, janelaAberta, type ConversaRegua, type DadosDaUnidade, type MensagemResumo, type Visto } from './chatwoot-regua.js';
import { pediuParaParar, recusaCurta } from './pediu-para-parar.js';
import { conversaPediuParaSair } from './follow-up-trava-final.js';

const U: DadosDaUnidade = { nome: 'Doutor Hérnia Parauapebas', pixKey: 'pix@parau.com', valorAntecipado: 250 };
const Z = (s: string) => new Date(s);
const HORA = 3600_000;
const DEGRAUS = ['followup-48h', 'followup-96h', 'followup-120h'];

function conv(attrs: Record<string, unknown>, ultima: MensagemResumo | null = null): ConversaRegua {
  return { id: 10, nome: 'maria da silva', etiquetas: [], attrs: { etapa: 'Perdido', ...attrs }, criadaEm: Z('2026-10-01T12:00:00Z'), atendente: 'Ana', ultima };
}
const doPaciente = (texto: string, em: string): MensagemResumo => ({ saida: false, privada: false, autorId: 7, autorTipo: 'contact', criadaEm: Z(em), texto });

/** Varre de `entrada` até 8 dias depois, de `passoMin` em `passoMin`, e devolve QUANDO cada degrau do Perdido saiu. */
function degraus(c: ConversaRegua, entrada: Date, passoMin = 30): Map<string, Date> {
  const feitos = new Set<string>();
  const feitosEm = new Map<string, Date>();
  const vistos = new Map<string, Visto>([
    ['_visto', { valor: '1', desde: Z('2026-11-01T12:00:00Z'), inicial: false }],
    ['etapa', { valor: 'Perdido', desde: entrada, inicial: false }],
  ]);
  const saiu = new Map<string, Date>();
  for (let t = entrada.getTime(); t <= entrada.getTime() + 8 * 24 * HORA; t += passoMin * 60_000) {
    for (const d of decidirRegua(c, { vistos, feitos, feitosEm, mandados: feitos }, new Date(t), U).disparos) {
      feitos.add(`${d.regra}|${d.chave}`);
      feitosEm.set(`${d.regra}|${d.chave}`, new Date(t));
      if (DEGRAUS.includes(d.regra) && !saiu.has(d.regra)) saiu.set(d.regra, new Date(t));
    }
  }
  return saiu;
}

test('F1 (M01): lead vira Perdido em CADA uma das 168 horas da semana → os 3 degraus saem sempre, dentro do horário, com 24 h entre eles', () => {
  const segunda0h = Z('2026-11-16T03:00:00Z'); // segunda 00:00 em Belém
  const perdidos: string[] = [];
  for (let h = 0; h < 168; h++) {
    const entrada = new Date(segunda0h.getTime() + h * HORA);
    const saiu = degraus(conv({}), entrada);
    for (const r of DEGRAUS) if (!saiu.has(r)) perdidos.push(`${entrada.toISOString()} ${r}`);
    const horas = DEGRAUS.map((r) => saiu.get(r)).filter((x): x is Date => !!x);
    for (const t of horas) assert.ok(janelaAberta(t), `saiu fora do horário: ${t.toISOString()}`);
    for (let i = 1; i < horas.length; i++) {
      assert.ok(horas[i]!.getTime() - horas[i - 1]!.getTime() >= 24 * HORA, `dois degraus em menos de 24 h (entrada ${entrada.toISOString()})`);
    }
  }
  assert.deepEqual(perdidos, [], `${perdidos.length} degraus perdidos de 504`);
});

test('F1 (A04): Perdido na SEXTA 14h → o 48 h (domingo 14h) sai na segunda 08:00; o 96 h e o 120 h saem na hora deles', () => {
  const saiu = degraus(conv({}), Z('2026-11-20T17:00:00Z'), 10); // sexta 14:00
  assert.equal(saiu.get('followup-48h')?.toISOString(), '2026-11-23T11:00:00.000Z'); // segunda 08:00
  assert.equal(saiu.get('followup-96h')?.toISOString(), '2026-11-24T17:00:00.000Z'); // terça 14:00
  assert.equal(saiu.get('followup-120h')?.toISOString(), '2026-11-25T17:00:00.000Z'); // quarta 14:00
});

test('F1: degrau que cai num dia ABERTO não muda de hora (segunda 09:00 → quarta, sexta e sábado 09:00)', () => {
  const saiu = degraus(conv({}), Z('2026-11-16T12:00:00Z'), 10);
  assert.deepEqual(DEGRAUS.map((r) => saiu.get(r)?.toISOString()), ['2026-11-18T12:00:00.000Z', '2026-11-20T12:00:00.000Z', '2026-11-21T12:00:00.000Z']);
});

test('F1: dois degraus empurrados para a MESMA segunda não saem juntos (terça 20:30 → 96 h sáb 20:30 e 120 h dom 20:30)', () => {
  const saiu = degraus(conv({}), Z('2026-11-17T23:30:00Z'), 10); // terça 20:30
  assert.equal(saiu.get('followup-96h')?.toISOString(), '2026-11-23T11:00:00.000Z'); // segunda 08:00
  assert.equal(saiu.get('followup-120h')?.toISOString(), '2026-11-24T11:00:00.000Z'); // terça 08:00, não junto
});

test('F3 (A05–A07): Perdido com motivo que ENCERRA o contato não recebe 48/96/120 h; motivo comum ainda recebe', () => {
  const entrada = Z('2026-11-16T12:00:00Z');
  for (const motivo of ['Sem interesse', 'Outra cidade', 'Plano de saúde', 'Clicou por engano', 'Outra patologia']) {
    assert.deepEqual([...degraus(conv({ motivo_nao_agendamento: motivo }), entrada).keys()], [], motivo);
  }
  assert.deepEqual([...degraus(conv({ motivo_nao_agendamento: 'Financeiro' }), entrada).keys()].sort(), [...DEGRAUS].sort(), 'Financeiro');
});

test('F4 (A10): última fala CURTA de recusa («não quero mais», «desisti», «não tenho interesse») segura a escada', () => {
  const entrada = Z('2026-11-16T12:00:00Z');
  for (const texto of ['não quero mais', 'Não quero mais, obrigada', 'desisti', 'Desisti.', 'Não, desisti', 'não não quero mais', 'não tenho interesse', 'Não tenho mais interesse, obrigado!']) {
    assert.deepEqual([...degraus(conv({}, doPaciente(texto, '2026-11-16T11:55:00Z')), entrada).keys()], [], texto);
  }
});

test('F4 (negativo): «não quero mais esperar» e frases longas com «desisti» NÃO são recusa — a escada segue', () => {
  const entrada = Z('2026-11-16T12:00:00Z');
  for (const texto of ['não quero mais esperar, tem horário amanhã?', 'desisti da outra clínica, quero marcar aí', 'não tenho interesse em cirurgia, quero o tratamento', 'não desisti', 'Nao desisti!', 'eu não desisti não']) {
    assert.equal(recusaCurta(texto), false, texto);
    assert.deepEqual([...degraus(conv({}, doPaciente(texto, '2026-11-16T11:55:00Z')), entrada).keys()].sort(), [...DEGRAUS].sort(), texto);
  }
});

test('F4 (C13): o reconhecedor de irritação lê a recusa curta como parada; «não quero mais esperar» não', () => {
  assert.equal(pediuParaParar('não quero mais, obrigada'), 'irritacao');
  assert.equal(pediuParaParar('desisti'), 'irritacao');
  assert.equal(pediuParaParar('não quero mais esperar'), null);
});

test('F4 (C09): Kommo — a fala MAIS NOVA do paciente é recusa curta → para de vez; recusa antiga seguida de conversa nova não para', () => {
  // a lista vem da mais nova para a mais velha (follow-up-worker: orderBy createdAt desc)
  assert.equal(conversaPediuParaSair(['não quero mais']), true);
  assert.equal(conversaPediuParaSair(['desisti', 'quanto custa?']), true);
  assert.equal(conversaPediuParaSair(['quero marcar sim, pode ser sexta?', 'não quero mais']), false);
  assert.equal(conversaPediuParaSair(['não quero mais esperar']), false);
});
