/**
 * «A Sofia responderia este paciente agora?» (faixa da conversa no CRM). A faixa verde só vale quando a Sofia responderia DE VERDADE: para cada motivo
 * de ficar calada (paciente em tratamento, passada à equipe, grupo, interno, clínica pausada, fora do horário, sem telefone, clínica sem cadastro) a
 * função diz o motivo. E, para não copiar regra, cada caso é conferido contra a rodada de verdade (`rodarSofia`): onde a função diz «calada», a Sofia de
 * produção não responde; onde diz «responde», ela responde.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import type { ConversaLida } from './chatwoot-porta.js';
import type { ResultadoDaSofia } from './chatwoot-sofia.js';
import { motivoDaDecisao, motivoDaDecisaoGravada, porQueASofiaFicaCalada } from './chatwoot-sofia-responde.js';
import { novaMemoriaDaIa, rodarSofia, type PortasDaIa } from './chatwoot-ia.js';

const EXPEDIENTE = { mon: { start: '06:30', end: '18:00' }, tue: { start: '06:30', end: '18:00' }, wed: { start: '06:30', end: '18:00' }, thu: { start: '06:30', end: '18:00' }, fri: { start: '06:30', end: '18:00' } };
const emSP = (dia: string, hhmm: string) => new Date(`${dia}T${hhmm}:00-03:00`);
const QUARTA_10H = emSP('2026-11-25', '10:00'); // 2026-11-25 é quarta, dentro do expediente
const unidade = (o: Partial<Unit> = {}): Unit =>
  ({
    slug: 'doutor-hernia-parauapebas',
    businessHoursEnabled: false,
    businessHoursTimezone: 'America/Sao_Paulo',
    businessHoursDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
    businessHoursStart: 9,
    businessHoursEnd: 18,
    businessHoursByDay: null,
    businessHoursExpediente: null,
    iaTodosAte: null,
    pausaDesde: null,
    pausaAte: null,
    ...o,
  }) as unknown as Unit;
const unidadeComExpediente = () => unidade({ businessHoursEnabled: true, businessHoursStart: 18, businessHoursEnd: 6, businessHoursDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], businessHoursExpediente: EXPEDIENTE });
// a pausa da clínica é conferida pela produção com o relógio de verdade (`emPausa(unit)` sem hora): a data fica longe no futuro para o teste não envelhecer
const pausadaAte = new Date('2099-01-01T21:00:00.000Z');

const lida = (o: Partial<ConversaLida> = {}): ConversaLida => ({ id: 12, nome: 'Maria da Silva', telefone: '+5594999990000', attrs: {}, etiquetas: [], grupo: false, interno: false, ...o });
const resposta: ResultadoDaSofia = { resposta: 'Oi! Posso ajudar?', acoes: [], pix: null, cartao: null, passouParaEquipe: false };
const M = { conversa: 12, caixa: 2, slug: 'doutor-hernia-parauapebas', audios: [] as string[] };

/** a rodada de produção, com a conversa e a clínica dadas: devolve o desfecho */
async function desfechoDaProducao(u: Unit | null, c: ConversaLida, agora: Date): Promise<string> {
  const p: PortasDaIa = {
    estado: () => 'ligado',
    unidade: async () => u,
    mensagens: async () => [{ message_type: 0, content: 'oi', private: false }],
    nota: async () => {},
    publica: async () => ({ usuario: 3 }),
    registrarEvento: async () => {},
    agendaReal: async () => [],
    passarParaEquipe: async () => {},
    transcrever: async () => '',
    conversa: async () => c,
    cartaoNoKommo: async () => null,
    sofia: async () => resposta,
    agendar: (fn) => fn,
    cancelar: () => {},
    hoje: () => '2026-11-25',
    agora: () => agora,
    abrirParaEquipe: async () => {},
    encerrarAtendimento: async () => {},
  };
  return rodarSofia(M, p, novaMemoriaDaIa());
}

const CASOS: Array<{ nome: string; unit: () => Unit | null; conversa: ConversaLida; agora?: Date; motivo: string | null; producao: string; ate?: string }> = [
  { nome: 'conversa comum: ela responde', unit: () => unidade(), conversa: lida(), motivo: null, producao: 'enviada' },
  { nome: 'paciente em tratamento (funil Tratamento)', unit: () => unidade(), conversa: lida({ attrs: { funil: 'Tratamento' } }), motivo: 'em-tratamento', producao: 'calada' },
  { nome: 'paciente em tratamento (etapa de tratamento preenchida)', unit: () => unidade(), conversa: lida({ attrs: { etapa_tratamento: 'Em tratamento' } }), motivo: 'em-tratamento', producao: 'calada' },
  { nome: 'conversa passada para a equipe (etapa «Esperando humano»)', unit: () => unidade(), conversa: lida({ attrs: { etapa: 'Esperando humano' } }), motivo: 'esperando-humano', producao: 'calada' },
  { nome: 'conversa passada para a equipe (etiqueta)', unit: () => unidade(), conversa: lida({ etiquetas: ['esperando-humano'] }), motivo: 'esperando-humano', producao: 'calada' },
  { nome: 'grupo', unit: () => unidade(), conversa: lida({ grupo: true }), motivo: 'grupo', producao: 'calada' },
  { nome: 'contato interno', unit: () => unidade(), conversa: lida({ interno: true }), motivo: 'interno', producao: 'calada' },
  { nome: 'clínica pausada: vale a pausa da clínica toda e a hora em que volta', unit: () => unidade({ pausaAte: pausadaAte }), conversa: lida(), motivo: 'pausa-da-clinica', producao: 'pausada-pela-unidade', ate: pausadaAte.toISOString() },
  { nome: 'pausa da clínica que já acabou: ela responde', unit: () => unidade({ pausaAte: new Date('2026-11-25T12:00:00.000Z') }), conversa: lida(), motivo: null, producao: 'enviada' },
  { nome: 'fora do horário dela (dentro do expediente da clínica)', unit: unidadeComExpediente, conversa: lida(), motivo: 'fora-do-horario', producao: 'fora-do-horario' },
  { nome: 'dentro do horário dela (à noite): responde', unit: unidadeComExpediente, conversa: lida(), agora: emSP('2026-11-25', '19:00'), motivo: null, producao: 'enviada' },
  { nome: 'sem telefone', unit: () => unidade(), conversa: lida({ telefone: null }), motivo: 'sem-telefone', producao: 'sem-telefone' },
  { nome: 'clínica sem cadastro', unit: () => null, conversa: lida(), motivo: 'sem-unidade', producao: 'sem-unidade' },
  // a ordem é a da produção: clínica pausada → horário → conversa → telefone
  { nome: 'ordem: clínica pausada ganha de paciente em tratamento', unit: () => unidade({ pausaAte: pausadaAte }), conversa: lida({ attrs: { funil: 'Tratamento' } }), motivo: 'pausa-da-clinica', producao: 'pausada-pela-unidade', ate: pausadaAte.toISOString() },
  { nome: 'ordem: fora do horário ganha de paciente em tratamento', unit: unidadeComExpediente, conversa: lida({ attrs: { funil: 'Tratamento' } }), motivo: 'fora-do-horario', producao: 'fora-do-horario' },
  { nome: 'ordem: grupo ganha de sem telefone', unit: () => unidade(), conversa: lida({ grupo: true, telefone: null }), motivo: 'grupo', producao: 'calada' },
];

for (const c of CASOS) {
  test(`a Sofia responde aqui? ${c.nome}`, async () => {
    const agora = c.agora ?? QUARTA_10H;
    const r = porQueASofiaFicaCalada(c.unit(), c.conversa, agora);
    assert.equal(r?.motivo ?? null, c.motivo);
    if (c.ate) assert.equal(r?.ate, c.ate);
    else if (r) assert.equal(r.ate, null);
    // a produção diz o mesmo: onde a faixa diz «calada» a Sofia não responde; onde diz «responde», ela responde
    assert.equal(await desfechoDaProducao(c.unit(), c.conversa, agora), c.producao, 'a rodada de verdade');
  });
}

test('a pausa DESTA conversa (etiqueta ia-pausada) não entra: ela tem a faixa laranja própria; o que sobra é o que calaria a Sofia depois de devolvida', async () => {
  // só pausada à mão: a função diz «responderia» (a faixa laranja cuida disso) e a produção está calada pela pausa
  assert.equal(porQueASofiaFicaCalada(unidade(), lida({ etiquetas: ['ia-pausada'] }), QUARTA_10H), null);
  assert.equal(await desfechoDaProducao(unidade(), lida({ etiquetas: ['ia-pausada'] }), QUARTA_10H), 'calada');
  // pausada à mão E em tratamento: o motivo que sobra é o tratamento
  assert.equal(porQueASofiaFicaCalada(unidade(), lida({ etiquetas: ['ia-pausada'], attrs: { funil: 'Tratamento' } }), QUARTA_10H)?.motivo, 'em-tratamento');
});

test('o que a função recebe não é alterado (a conversa lida segue com a etiqueta de pausa)', () => {
  const c = lida({ etiquetas: ['ia-pausada', 'quente'] });
  porQueASofiaFicaCalada(unidade(), c, QUARTA_10H);
  assert.deepEqual(c.etiquetas, ['ia-pausada', 'quente']);
});

// ── a última decisão gravada: o que só o Kommo e a franquia sabem ──────────────────────────────────────────────────────────────────────
const DECIDIU = new Date('2026-11-19T13:42:37.915Z');
test('decisão gravada: cada desfecho que cala por algo que só o Kommo/franquia sabe', () => {
  for (const [nome, detalhe, motivo] of [
    ['cartao-no-kommo', 'lead 10950822 no Kommo', 'kommo'],
    ['kommo-indisponivel', null, 'kommo-indisponivel'],
    ['teto', null, 'teto'],
    ['calada', 'paciente da franquia (idClient 373216) com tratamento ativo', 'franquia'],
  ] as const) {
    const r = motivoDaDecisaoGravada({ nome, detalhe, criadoEm: DECIDIU }, null);
    assert.equal(r?.motivo, motivo, nome);
    assert.equal(r?.desde, DECIDIU.toISOString());
    assert.equal(r?.ate, null);
  }
});

test('decisão gravada: passageira ou já calculada ao vivo não cala', () => {
  for (const [nome, detalhe] of [['equipe-respondeu', null], ['mudou', null], ['falhou', null], ['sem-texto', null], ['nota', null], ['enviada', null], ['calada', 'em-tratamento'], ['calada', 'ia-pausada'], ['calada', 'grupo'], ['calada', 'interno'], ['calada', 'esperando-humano'], ['calada', null], [null, null]] as const) {
    assert.equal(motivoDaDecisao({ nome, detalhe }), null, `${nome}/${detalhe}`);
    assert.equal(motivoDaDecisaoGravada({ nome, detalhe, criadoEm: DECIDIU }, null), null);
  }
  assert.equal(motivoDaDecisaoGravada(null, null), null);
});

test('decisão gravada: se o paciente escreveu DEPOIS dela, a decisão velha não conta; se escreveu antes (ou na mesma hora), conta', () => {
  const d = { nome: 'cartao-no-kommo', detalhe: 'lead 1 no Kommo', criadoEm: DECIDIU };
  assert.equal(motivoDaDecisaoGravada(d, new Date(DECIDIU.getTime() + 1000)), null);
  assert.equal(motivoDaDecisaoGravada(d, new Date(DECIDIU.getTime() - 60_000))?.motivo, 'kommo');
  assert.equal(motivoDaDecisaoGravada(d, new Date(DECIDIU.getTime()))?.motivo, 'kommo');
});
