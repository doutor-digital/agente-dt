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
import { aplicarConfigs, SEMENTE_PARAUAPEBAS } from './chatwoot-unidades.js';
import { decisaoQueVale, decisoesQueImportam, diaDoTetoDaSofia, motivoDaDecisao, porQueASofiaFicaCalada, type DecisaoGravada } from './chatwoot-sofia-responde.js';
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

test('caixa «só equipe»: a faixa diz so-equipe antes de qualquer outro motivo (a Sofia não responde paciente nesse número); sem caixa ou sem a marca, nada muda', () => {
  try {
    aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas: SEMENTE_PARAUAPEBAS.caixas.map((x) => (x.id === 2 ? { ...x, soEquipe: true } : x)) }]);
    assert.deepEqual(porQueASofiaFicaCalada(unidade(), lida(), QUARTA_10H, 2), { motivo: 'so-equipe', ate: null });
    assert.equal(porQueASofiaFicaCalada(null, lida(), QUARTA_10H, 2)?.motivo, 'so-equipe', 'ganha até de «sem unidade»');
    assert.equal(porQueASofiaFicaCalada(unidade({ pausaAte: pausadaAte }), lida({ attrs: { funil: 'Tratamento' } }), QUARTA_10H, 2)?.motivo, 'so-equipe', 'ganha da pausa da clínica e do tratamento');
    assert.equal(porQueASofiaFicaCalada(unidade(), lida(), QUARTA_10H, 3), null, 'a caixa vizinha não herda');
    assert.equal(porQueASofiaFicaCalada(unidade(), lida(), QUARTA_10H), null, 'sem caixa informada: como era');
    assert.equal(porQueASofiaFicaCalada(unidade(), lida(), QUARTA_10H, null), null);
  } finally {
    aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  }
});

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

// ── as decisões gravadas: o que só o Kommo e a franquia sabem ──────────────────────────────────────────────────────────────────────────
const DECIDIU = new Date('2026-11-19T13:42:37.915Z');
const AGORA = new Date('2026-11-19T18:00:00.000Z'); // mesmo dia (UTC−3) da decisão
const minutosDepois = (min: number) => new Date(DECIDIU.getTime() + min * 60_000);
const dec = (nome: string | null, detalhe: string | null = null, criadoEm: Date = DECIDIU): DecisaoGravada => ({ nome, detalhe, criadoEm });
const KOMMO = dec('cartao-no-kommo', 'lead 1 no Kommo');

test('decisão gravada: cada desfecho que cala por algo que só o Kommo/franquia sabem', () => {
  for (const [nome, detalhe, motivo] of [
    ['cartao-no-kommo', 'lead 10950822 no Kommo', 'kommo'],
    ['kommo-indisponivel', null, 'kommo-indisponivel'],
    ['teto', null, 'teto'],
    ['calada', 'paciente da franquia (idClient 373216) com tratamento ativo', 'franquia'],
  ] as const) {
    const r = decisaoQueVale([dec(nome, detalhe)], null, AGORA);
    assert.equal(r?.motivo, motivo, nome);
    assert.equal(r?.desde, DECIDIU.toISOString());
    assert.equal(r?.ate, null);
  }
});

test('decisão gravada: passageira ou já calculada ao vivo não cala', () => {
  for (const [nome, detalhe] of [['equipe-respondeu', null], ['mudou', null], ['falhou', null], ['sem-texto', null], ['nota', null], ['enviada', null], ['calada', 'em-tratamento'], ['calada', 'ia-pausada'], ['calada', 'grupo'], ['calada', 'interno'], ['calada', 'esperando-humano'], ['calada', null], [null, null]] as const) {
    assert.equal(motivoDaDecisao({ nome, detalhe }), null, `${nome}/${detalhe}`);
    assert.equal(decisaoQueVale([dec(nome, detalhe)], null, AGORA), null);
  }
  assert.equal(decisaoQueVale([], null, AGORA), null);
});

test('decisão do Kommo: o paciente escrever de novo NÃO a desfaz (a função nem recebe a hora da fala dele): vale por horas e por dias, até a Sofia responder', () => {
  assert.equal(decisaoQueVale([KOMMO], null, minutosDepois(1))?.motivo, 'kommo');
  assert.equal(decisaoQueVale([KOMMO], null, minutosDepois(600))?.motivo, 'kommo');
  assert.equal(decisaoQueVale([dec('kommo-indisponivel')], null, minutosDepois(3 * 24 * 60))?.motivo, 'kommo-indisponivel');
});

test('decisão do Kommo: cai quando a Sofia RESPONDEU depois dela (pela sofia_mensagem); resposta anterior não derruba', () => {
  assert.equal(decisaoQueVale([KOMMO], minutosDepois(2), AGORA), null);
  assert.equal(decisaoQueVale([KOMMO], DECIDIU, AGORA), null, 'na mesma hora: a resposta cai por cima');
  assert.equal(decisaoQueVale([KOMMO], minutosDepois(-60), AGORA)?.motivo, 'kommo', 'ela respondeu ANTES da decisão: a decisão é a mais nova');
});

test('decisão do Kommo: cai quando uma rodada mais nova PASSOU pela consulta ao Kommo (mudou, sem-texto, preço segurado, horário divergente, seco)', () => {
  for (const nome of ['mudou', 'sem-texto', 'preco-segurado', 'horario-divergente', 'nota']) {
    assert.equal(decisaoQueVale([dec(nome, null, minutosDepois(5)), KOMMO], null, AGORA), null, nome);
  }
  // …e uma rodada que passou ANTES da decisão do Kommo não a derruba
  assert.equal(decisaoQueVale([KOMMO, dec('mudou', null, minutosDepois(-5))], null, AGORA)?.motivo, 'kommo');
});

test('decisão do Kommo: decisões que não olham o Kommo não a escondem (calada por regra viva, equipe-respondeu, unidade-pausada, fora-do-horario, falhou, pausa da conversa)', () => {
  const porCima = [
    dec('calada', 'ia-pausada', minutosDepois(1)),
    dec('equipe-respondeu', null, minutosDepois(2)),
    dec('unidade-pausada', null, minutosDepois(3)),
    dec('fora-do-horario', 'fora do horário da IA', minutosDepois(4)),
    dec('falhou', null, minutosDepois(5)),
    dec('calada', 'em-tratamento', minutosDepois(6)),
    dec('calada', 'esperando-humano', minutosDepois(7)),
    dec('sem-telefone', null, minutosDepois(8)),
    dec('pausada-pela-unidade', 'pausa da clínica', minutosDepois(9)),
  ];
  const r = decisaoQueVale([...porCima, KOMMO], null, AGORA);
  assert.equal(r?.motivo, 'kommo');
  assert.equal(r?.desde, DECIDIU.toISOString());
  // a ordem em que chegam não importa: a função ordena
  assert.equal(decisaoQueVale([KOMMO, ...porCima], null, AGORA)?.motivo, 'kommo');
});

test('decisão do Kommo: a mais nova entre as que calam é a que vale (kommo-indisponivel depois de cartao-no-kommo)', () => {
  assert.equal(decisaoQueVale([KOMMO, dec('kommo-indisponivel', null, minutosDepois(10))], null, AGORA)?.motivo, 'kommo-indisponivel');
});

test('teto: só vale no MESMO dia (UTC−3); teto de ontem é ignorado e a decisão do Kommo anterior volta a valer', () => {
  const tetoDeHoje = dec('teto', null, minutosDepois(10));
  assert.equal(decisaoQueVale([tetoDeHoje], null, AGORA)?.motivo, 'teto');
  const ontem = new Date(AGORA.getTime() + 24 * 3600_000);
  assert.equal(decisaoQueVale([tetoDeHoje], null, ontem), null, 'no dia seguinte o contador zerou');
  assert.equal(decisaoQueVale([tetoDeHoje, KOMMO], null, ontem)?.motivo, 'kommo', 'o teto velho não esconde a decisão do Kommo');
  // a virada do dia é a de UTC−3, a mesma da chave do contador na rodada (PortasDaIa.hoje)
  assert.equal(diaDoTetoDaSofia(new Date('2026-11-20T02:59:59.000Z')), '2026-11-19');
  assert.equal(diaDoTetoDaSofia(new Date('2026-11-20T03:00:00.000Z')), '2026-11-20');
  assert.equal(decisaoQueVale([dec('teto', null, new Date('2026-11-20T02:59:00.000Z'))], null, new Date('2026-11-20T03:01:00.000Z')), null, 'teto de 23:59 não vale à 00:01');
});

test('o recorte do banco (decisoesQueImportam) traz só o que decide: Kommo/franquia/teto de HOJE e as rodadas que passaram pelo Kommo — e deixa de fora o resto, que enche a página', () => {
  // um avaliador mínimo do `where` do Prisma (igualdade, in, notIn, gte; `notIn` com valor nulo não casa, como no SQL)
  const casa = (linha: DecisaoGravada, onde: ReturnType<typeof decisoesQueImportam>): boolean =>
    onde.OR.some((c) => {
      const campos = c as { nome?: string | { in: string[] }; detalhe?: { notIn: string[] }; criadoEm?: { gte: Date } };
      if (typeof campos.nome === 'string' ? linha.nome !== campos.nome : !campos.nome!.in.includes(linha.nome ?? '')) return false;
      if (campos.detalhe && (linha.detalhe === null || campos.detalhe.notIn.includes(linha.detalhe))) return false;
      if (campos.criadoEm && linha.criadoEm.getTime() < campos.criadoEm.gte.getTime()) return false;
      return true;
    });
  const agora = new Date('2026-11-19T18:00:00.000Z'); // 15:00 em UTC−3
  const onde = decisoesQueImportam(agora);
  const dentro: DecisaoGravada[] = [
    dec('cartao-no-kommo', 'lead 1 no Kommo'), dec('kommo-indisponivel'), dec('mudou'), dec('sem-texto'), dec('nota'), dec('horario-divergente'), dec('preco-segurado'),
    dec('calada', 'paciente da franquia (idClient 1) com tratamento ativo'),
    dec('teto', null, new Date('2026-11-19T03:00:00.000Z')), // 00:00 de hoje em UTC−3: ainda é hoje
    dec('teto', null, agora),
  ];
  const fora: DecisaoGravada[] = [
    dec('teto', null, new Date('2026-11-19T02:59:59.000Z')), // 23:59 de ontem: o contador já zerou
    dec('calada', 'ia-pausada'), dec('calada', 'em-tratamento'), dec('calada', 'grupo'), dec('calada', 'interno'), dec('calada', 'esperando-humano'), dec('calada', null),
    dec('equipe-respondeu'), dec('unidade-pausada'), dec('fora-do-horario'), dec('falhou'), dec('sem-telefone'), dec('pausada-pela-unidade'),
  ];
  for (const d of dentro) assert.equal(casa(d, onde), true, `${d.nome}/${d.detalhe}`);
  for (const d of fora) assert.equal(casa(d, onde), false, `${d.nome}/${d.detalhe}`);
  // o que o recorte deixa de fora não muda o resultado da função de decisão
  for (const d of fora) assert.equal(decisaoQueVale([d], null, agora), null, `${d.nome}/${d.detalhe}`);
});
