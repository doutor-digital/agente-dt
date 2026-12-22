import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Unit } from '@prisma/client';
import {
  avisosDaPassagem,
  clinicaFechada,
  fraseAoPaciente,
  textoDoAvisoDoGrupo,
  ID_AVISO_PASSAGEM_GRUPO,
  ID_AVISO_PASSAGEM_PACIENTE,
  type DadosDaPassagem,
  type DepsDoAvisoDaPassagem,
} from './chatwoot-aviso-passagem.js';
import { passarParaEquipeNoChatwoot, type PortaDoChatwoot } from './chatwoot-sofia.js';
import { estadoDoAmbiente, type Estado } from './automacoes-estado.js';
import { automacaoPorId } from './automacoes.js';

const EXPEDIENTE = { mon: { start: '06:30', end: '18:00' }, tue: { start: '06:30', end: '18:00' }, wed: { start: '06:30', end: '18:00' }, thu: { start: '06:30', end: '18:00' }, fri: { start: '06:30', end: '18:00' } };
const unidade = (o: Record<string, unknown> = {}): Unit =>
  ({ id: 'u1', slug: 'caxias', businessHoursEnabled: true, businessHoursExpediente: EXPEDIENTE, businessHoursTimezone: 'America/Sao_Paulo', spineTimezone: 'America/Sao_Paulo', ...o }) as unknown as Unit;

// horários de Brasília (UTC-3)
const DOMINGO_1140 = new Date('2026-12-13T14:40:00Z');
const TERCA_1000 = new Date('2026-12-15T13:00:00Z');
const TERCA_2000 = new Date('2026-12-15T23:00:00Z');
const TERCA_0500 = new Date('2026-12-15T08:00:00Z');
const NATAL_1200 = new Date('2026-12-25T15:00:00Z');
const SEXTA_2000 = new Date('2026-12-18T23:00:00Z');

test('clínica fechada: domingo, feriado, noite e antes de abrir dizem por que e quando a equipe volta (calculado do expediente cadastrado)', () => {
  assert.deepEqual(clinicaFechada(unidade(), DOMINGO_1140), { porque: 'Hoje é domingo e a clínica está fechada.', volta: 'amanhã (segunda-feira, 14/12), a partir das 6h30' });
  assert.deepEqual(clinicaFechada(unidade(), NATAL_1200), { porque: 'Hoje é feriado (Natal) e a clínica está fechada.', volta: 'na segunda-feira (28/12), a partir das 6h30' });
  assert.deepEqual(clinicaFechada(unidade(), TERCA_2000), { porque: 'A clínica já fechou por hoje.', volta: 'amanhã (quarta-feira, 16/12), a partir das 6h30' });
  assert.deepEqual(clinicaFechada(unidade(), TERCA_0500), { porque: 'A clínica ainda não abriu hoje.', volta: 'hoje, a partir das 6h30' });
  assert.deepEqual(clinicaFechada(unidade(), SEXTA_2000), { porque: 'A clínica já fechou por hoje.', volta: 'na segunda-feira (21/12), a partir das 6h30' });
});

test('clínica aberta, sem expediente, com o horário desligado ou expediente torto: NÃO há o que dizer (nunca inventa horário)', () => {
  assert.equal(clinicaFechada(unidade(), TERCA_1000), null);
  assert.equal(clinicaFechada(unidade({ businessHoursExpediente: null }), DOMINGO_1140), null);
  assert.equal(clinicaFechada(unidade({ businessHoursEnabled: false }), DOMINGO_1140), null);
  assert.equal(clinicaFechada(unidade({ businessHoursExpediente: { mon: { start: '25:00', end: '18:00' } } }), DOMINGO_1140), null);
});

test('o fuso é o da unidade: em Manaus (UTC-4) as 04:00 ainda são antes de abrir, e às 06:30 locais a clínica abriu', () => {
  const manaus = unidade({ businessHoursTimezone: 'America/Manaus', spineTimezone: 'America/Manaus' });
  assert.deepEqual(clinicaFechada(manaus, new Date('2026-12-15T08:00:00Z')), { porque: 'A clínica ainda não abriu hoje.', volta: 'hoje, a partir das 6h30' });
  // 10:30 UTC = 06:30 em Manaus: abriu
  assert.equal(clinicaFechada(manaus, new Date('2026-12-15T10:30:00Z')), null);
});

test('os textos que o João aprova', () => {
  assert.equal(fraseAoPaciente(clinicaFechada(unidade(), DOMINGO_1140)!), 'Já passei a sua conversa para a nossa equipe. Hoje é domingo e a clínica está fechada. A equipe volta a responder amanhã (segunda-feira, 14/12), a partir das 6h30. Obrigada pela paciência! 🙏');
  assert.equal(fraseAoPaciente(clinicaFechada(unidade(), NATAL_1200)!), 'Já passei a sua conversa para a nossa equipe. Hoje é feriado (Natal) e a clínica está fechada. A equipe volta a responder na segunda-feira (28/12), a partir das 6h30. Obrigada pela paciência! 🙏');
  assert.equal(
    textoDoAvisoDoGrupo({ nome: 'Raimundo Souza', motivo: 'quer falar com um atendente sobre a data da consulta', link: 'https://atende.exemplo/app/accounts/3/conversations/2901', fechada: null }),
    '🙋 *Sofia passou uma conversa para a equipe*\nPaciente: Raimundo Souza\nPedido: quer falar com um atendente sobre a data da consulta\nConversa: https://atende.exemplo/app/accounts/3/conversations/2901',
  );
  assert.equal(
    textoDoAvisoDoGrupo({ nome: null, motivo: 'pediu atendente', link: 'https://atende.exemplo/app/accounts/3/conversations/2901', fechada: clinicaFechada(unidade(), DOMINGO_1140) }),
    '🙋 *Sofia passou uma conversa para a equipe*\nPaciente: paciente (sem nome)\nPedido: pediu atendente\nConversa: https://atende.exemplo/app/accounts/3/conversations/2901\n🕒 A clínica está fechada agora: fica para quando abrirem (amanhã (segunda-feira, 14/12), a partir das 6h30).',
  );
  // o pedido é uma linha só, cortada
  const longo = textoDoAvisoDoGrupo({ nome: null, motivo: `a\n${'x'.repeat(400)}`, link: null, fechada: null });
  assert.equal(longo.split('\n').length, 3);
  assert.ok(longo.split('\n')[2]!.length <= 'Pedido: '.length + 160);
});

// ── o gancho ──
function montar(o: { agora?: Date; estados?: Partial<Record<string, Estado>>; destino?: string | null; cfg?: boolean; publicaFalha?: boolean; enviaFalha?: boolean; unit?: Unit | null } = {}) {
  const publicadas: Array<{ texto: string; marca: Record<string, unknown> }> = [];
  const enviadas: Array<{ numero: string; texto: string }> = [];
  const simuladas: Array<{ automacao: string; s: any }> = [];
  const deps: DepsDoAvisoDaPassagem = {
    agora: () => o.agora ?? DOMINGO_1140,
    env: {},
    estado: (_slug, id) => o.estados?.[id] ?? 'desligado',
    enviar: async (a) => {
      if (o.enviaFalha) throw new Error('evolution fora');
      enviadas.push({ numero: a.numero, texto: a.texto });
      return 'ok';
    },
    simular: (_u, automacao, s) => void simuladas.push({ automacao, s }),
    envioDoGrupo: async () => ({ destino: o.destino === undefined ? '120363000000000000@g.us' : o.destino, cfg: o.cfg === false ? null : { url: 'http://evo', header: 'apikey', valor: 'x' } }),
  };
  const dados = (d: Partial<DadosDaPassagem> = {}): DadosDaPassagem => ({
    conversa: 2901,
    lida: { id: 2901, nome: 'Raimundo Souza', telefone: '+5563999990000', attrs: {}, etiquetas: [], grupo: false, interno: false },
    jaPassada: false,
    motivo: 'quer falar com um atendente',
    link: 'https://atende.exemplo/app/accounts/3/conversations/2901',
    publica: async (texto, marca) => {
      if (o.publicaFalha) throw new Error('chatwoot fora');
      publicadas.push({ texto, marca });
    },
    ...d,
  });
  const gancho = avisosDaPassagem(o.unit === undefined ? unidade() : o.unit, deps)!;
  return { gancho, dados, publicadas, enviadas, simuladas };
}
const LIGADAS = { [ID_AVISO_PASSAGEM_PACIENTE]: 'ligado', [ID_AVISO_PASSAGEM_GRUPO]: 'ligado' } as const;

test('as duas chaves desligadas: a passagem não manda NADA (nem ao paciente nem ao grupo)', async () => {
  const m = montar();
  await m.gancho(m.dados());
  assert.deepEqual([m.publicadas, m.enviadas, m.simuladas], [[], [], []]);
});

test('ligadas, clínica fechada: UMA frase ao paciente (com a marca da mensagem automática) e o aviso no grupo', async () => {
  const m = montar({ estados: LIGADAS });
  await m.gancho(m.dados());
  assert.equal(m.publicadas.length, 1);
  assert.equal(m.publicadas[0]!.texto, fraseAoPaciente(clinicaFechada(unidade(), DOMINGO_1140)!));
  assert.deepEqual(m.publicadas[0]!.marca, { demora_espera: true });
  assert.equal(m.enviadas.length, 1);
  assert.equal(m.enviadas[0]!.numero, '120363000000000000@g.us');
  assert.match(m.enviadas[0]!.texto, /Paciente: Raimundo Souza\nPedido: quer falar com um atendente\nConversa: https:\/\/atende\.exemplo\/app\/accounts\/3\/conversations\/2901\n🕒 A clínica está fechada agora/);
  assert.doesNotMatch(m.enviadas[0]!.texto, /5563999990000/); // sem telefone
});

test('clínica ABERTA: o paciente não recebe nada; o grupo recebe o aviso sem a linha de «fechada»', async () => {
  const m = montar({ estados: LIGADAS, agora: TERCA_1000 });
  await m.gancho(m.dados());
  assert.equal(m.publicadas.length, 0);
  assert.equal(m.enviadas.length, 1);
  assert.doesNotMatch(m.enviadas[0]!.texto, /fechada/);
});

test('sem expediente cadastrado: não diz horário ao paciente; o grupo ainda é avisado, sem a linha de «fechada»', async () => {
  const m = montar({ estados: LIGADAS, unit: unidade({ businessHoursExpediente: null }) });
  await m.gancho(m.dados());
  assert.equal(m.publicadas.length, 0);
  assert.equal(m.enviadas.length, 1);
  assert.doesNotMatch(m.enviadas[0]!.texto, /fechada/);
});

test('conversa que JÁ estava passada não avisa de novo (uma vez por passagem)', async () => {
  const m = montar({ estados: LIGADAS });
  await m.gancho(m.dados({ jaPassada: true }));
  assert.deepEqual([m.publicadas, m.enviadas], [[], []]);
});

test('só a chave do grupo ligada: o paciente não recebe a frase, e vice-versa', async () => {
  const g = montar({ estados: { [ID_AVISO_PASSAGEM_GRUPO]: 'ligado' } });
  await g.gancho(g.dados());
  assert.deepEqual([g.publicadas.length, g.enviadas.length], [0, 1]);
  const p = montar({ estados: { [ID_AVISO_PASSAGEM_PACIENTE]: 'ligado' } });
  await p.gancho(p.dados());
  assert.deepEqual([p.publicadas.length, p.enviadas.length], [1, 0]);
});

test('sem grupo cadastrado (ou sem a instância): nada sai para o grupo, e o paciente segue recebendo a frase', async () => {
  for (const o of [{ destino: null }, { cfg: false }]) {
    const m = montar({ estados: LIGADAS, ...o });
    await m.gancho(m.dados());
    assert.equal(m.enviadas.length, 0);
    assert.equal(m.publicadas.length, 1);
  }
});

test('«só no papel»: decide e anota «mandaria»/«alertaria» com o texto pronto, sem mandar nada', async () => {
  const m = montar({ estados: { [ID_AVISO_PASSAGEM_PACIENTE]: 'seco', [ID_AVISO_PASSAGEM_GRUPO]: 'seco' } });
  await m.gancho(m.dados());
  assert.deepEqual([m.publicadas, m.enviadas], [[], []]);
  assert.deepEqual(m.simuladas.map((s) => [s.automacao, s.s.acao]), [[ID_AVISO_PASSAGEM_PACIENTE, 'mandaria'], [ID_AVISO_PASSAGEM_GRUPO, 'alertaria']]);
  assert.match(m.simuladas[0]!.s.valor, /Hoje é domingo/);
  assert.match(m.simuladas[1]!.s.motivo, /120363000000000000@g\.us/);
});

test('falha de um aviso NÃO derruba o outro nem lança', async () => {
  const a = montar({ estados: LIGADAS, publicaFalha: true });
  await a.gancho(a.dados());
  assert.equal(a.enviadas.length, 1);
  const b = montar({ estados: LIGADAS, enviaFalha: true });
  await b.gancho(b.dados());
  assert.equal(b.publicadas.length, 1);
});

test('sem a unidade não há gancho', () => {
  assert.equal(avisosDaPassagem(null), undefined);
});

// ── o gancho na passagem ──
function chat(etiquetas: string[]) {
  const c: PortaDoChatwoot = {
    conversa: async () => ({ id: 1, nome: 'Ana', telefone: '+55', attrs: {}, etiquetas, grupo: false, interno: false }),
    gravarAtributos: async () => {},
    adicionarEtiquetas: async () => {},
    nota: async () => {},
    publica: async () => ({ usuario: null }),
    valoresDoAtributo: async () => [],
    etiquetasDaConta: async () => [],
    linkDaConversa: (id) => `https://atende/c/${id}`,
  };
  return c;
}

test('passarParaEquipeNoChatwoot entrega o gancho depois da nota: link da porta, motivo cortado, jaPassada pela etiqueta', async () => {
  const vistos: DadosDaPassagem[] = [];
  await passarParaEquipeNoChatwoot(chat([]), { conversa: 1, etapa: '', motivo: 'pediu atendente', aoPassar: async (d) => void vistos.push(d) });
  await passarParaEquipeNoChatwoot(chat(['esperando-humano']), { conversa: 1, etapa: '', motivo: 'pediu atendente', aoPassar: async (d) => void vistos.push(d) });
  assert.deepEqual(vistos.map((d) => [d.jaPassada, d.link, d.motivo, d.lida?.nome]), [[false, 'https://atende/c/1', 'pediu atendente', 'Ana'], [true, 'https://atende/c/1', 'pediu atendente', 'Ana']]);
});

test('o gancho que lança NUNCA derruba a passagem', async () => {
  const etapa = await passarParaEquipeNoChatwoot(chat([]), { conversa: 1, etapa: 'Sofia qualifica', motivo: 'x', aoPassar: async () => { throw new Error('bug'); } });
  assert.equal(typeof etapa, 'string');
});

test('TODAS as passagens passam pelo gancho: a ferramenta pausar_ia e a porta `passarParaEquipe` do chatwoot-ia o entregam', () => {
  for (const arquivo of ['./chatwoot-sofia.ts', './chatwoot-ia.ts']) {
    const fonte = readFileSync(new URL(arquivo, import.meta.url), 'utf8');
    const chamadas = fonte.match(/await passarParaEquipeNoChatwoot\(chat, \{[^\n]*\}\);/g) ?? [];
    assert.ok(chamadas.length >= 1, `${arquivo}: sem chamada a passarParaEquipeNoChatwoot`);
    for (const c of chamadas) assert.match(c, /aoPassar: avisosDaPassagem\(unit\)/, `${arquivo}: passagem sem o gancho`);
  }
});

test('as duas chaves nascem DESLIGADAS em toda unidade e estão no catálogo, com «Só no papel» antes de ligar', () => {
  for (const id of [ID_AVISO_PASSAGEM_PACIENTE, ID_AVISO_PASSAGEM_GRUPO]) {
    assert.equal(estadoDoAmbiente('qualquer-unidade', undefined, id), 'desligado');
    assert.equal(estadoDoAmbiente('qualquer-unidade', 'outra', id), 'desligado');
    assert.equal(estadoDoAmbiente('qualquer-unidade', '*', id), 'ligado');
    const a = automacaoPorId(id)!;
    assert.equal(a.quandoVazio, 'desligado');
    assert.equal(a.temSeco, true);
    assert.equal(a.exigeSecoAntes, true);
    assert.equal(a.risco, 'manda-mensagem');
  }
});
