import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';

import {
  ESPERA_GRUPO_MS,
  MODELO_DO_ALERTA,
  MODELO_DO_AVISO_DO_TETO,
  TETO_POR_HORA,
  _esquecerSemRespostaGrupo,
  alertasDaHoraNoBanco,
  passagemCaladaJaAvisouNoBanco,
  stopSemRespostaGrupoWorker,
  textoDoAlerta,
  textoDoAvisoDoTeto,
  verificarUnidadeSemRespostaNoGrupo,
  type DepsSemRespostaGrupo,
  cartaoEmTratamento,
  emTratamentoNoKommo,
} from './sem-resposta-grupo.js';
import { ESPERA_MS, deveAlertar } from './sem-resposta-worker.js';
import type { MensagemOficial } from '../services/kommo-talks.service.js';
import type { Simulacao } from './so-no-papel.js';
import type { ResultadoDoEnvio } from './alerta-whatsapp.js';
import { _semearParaTeste } from './automacoes-estado.js';
import { avisarGrupoDaFalha, esquecerAlertasDaFalha, prefixoDaMarcaDoAviso } from './erro-passa-a-equipe-aviso.js';
import type { Marcador } from './aviso-clinica-agendamento.js';

/**
 * Alerta de «paciente 15 minutos sem resposta» no grupo da recepção. Tudo com dublê: NENHUM envio real, nenhuma gravação no banco, nenhuma leitura
 * do Kommo. Unidade, grupo, instância e pacientes inventados.
 */

const GRUPO = '120363000000000000@g.us';
const ENV: Partial<NodeJS.ProcessEnv> = {
  AVISO_CLINICA_AGENDAMENTO_DESTINOS: JSON.stringify({ 'clinica-modelo': GRUPO }),
  AVISO_CLINICA_AGENDAMENTO_EVOLUTION_URL: 'https://evolucao.exemplo/message/sendText/instancia',
  AVISO_CLINICA_AGENDAMENTO_EVOLUTION_HEADER: 'apikey',
  AVISO_CLINICA_AGENDAMENTO_EVOLUTION_VALUE: 'segredo',
};
const unit = { id: 'u1', slug: 'clinica-modelo', name: 'Clínica Modelo', kommoSubdomain: 'clinicamodelo', kommoAccessToken: 'x' } as unknown as Unit;
const T0 = new Date('2026-12-09T15:00:00Z'); // 12:00 em São Paulo
const MIN = 60_000;
const antes = (min: number, de = T0) => new Date(de.getTime() - min * MIN);
const FALA_DE_FALHA = /\b(ia\s+caiu|caiu|erro|falha|falhou|instabilidade|bug|t[eé]cnic[ao]|fora\s+do\s+ar|n[ãa]o\s+conseguiu|panes?)\b/i;

const msg = (direcao: 'entrada' | 'saida', em: Date, texto = 'oi, quero agendar'): MensagemOficial => ({
  id: `${direcao}-${em.getTime()}`,
  em,
  direcao,
  autor: direcao === 'entrada' ? 'paciente' : 'equipe',
  autorNome: '',
  texto,
  anexo: null,
  status: null,
});

interface Cartao {
  leadId: number;
  nome?: string | null;
  /** quando o paciente escreveu (min atrás de `agora`) */
  esperaMin: number;
  /** a conversa oficial inteira (padrão: só a fala do paciente) */
  msgs?: MensagemOficial[];
  texto?: string;
}

function cenario(o: {
  cartoes: Cartao[];
  estado?: 'ligado' | 'seco';
  env?: Partial<NodeJS.ProcessEnv>;
  horario?: boolean;
  envio?: ResultadoDoEnvio | 'lanca';
  passagem?: number[];
  agora?: Date;
  /** a marca NÃO é gravada no banco (o `marcarAviso` real engole o erro de gravação) */
  semGravar?: boolean;
  /** a leitura das marcas da última hora falha (o banco não responde) */
  leituraDoTetoFalha?: boolean;
  /** cartões em tratamento AGORA (funil TRATAMENTO ou ganho) */
  tratamento?: number[];
}) {
  const tratamento = new Set(o.tratamento ?? []);
  const enviados: Array<{ numero: string; texto: string; url: string }> = [];
  const simulacoes: Array<{ automacao: string; s: Simulacao }> = [];
  const marcas = new Map<number, Date>();
  const leituras: number[] = [];
  let agora = o.agora ?? T0;
  let envio = o.envio ?? 'ok';
  // o instante da fala do paciente fica FIXO quando o cartão entra (avançar o relógio não a empurra para frente)
  const comEm = (c: Cartao) => ({ ...c, em: antes(c.esperaMin, agora) });
  const cartoes = o.cartoes.map(comEm);
  const msgsDe = (c: Cartao & { em: Date }) => c.msgs ?? [msg('entrada', c.em, c.texto)];
  let leituraDoTetoFalha = o.leituraDoTetoFalha ?? false;
  let leiturasDoTeto = 0;
  const deps: DepsSemRespostaGrupo = {
    agora: () => agora,
    dentroDoHorario: () => o.horario ?? true,
    // como o banco de verdade: da mensagem mais NOVA para a mais antiga (o módulo é que ordena)
    candidatas: async (_u, de, ate) =>
      [...cartoes]
        .sort((a, b) => b.em.getTime() - a.em.getTime())
        .filter((c) => c.em >= de && c.em <= ate)
        .map((c) => ({ leadId: c.leadId, contactName: c.nome === undefined ? 'MARIA APARECIDA' : c.nome, ultimaDoPacienteEm: c.em })),
    oficiais: async (_u, leadId) => {
      leituras.push(leadId);
      const c = cartoes.find((x) => x.leadId === leadId)!;
      if (c.texto === 'LANCA') throw new Error('kommo fora');
      return msgsDe(c);
    },
    alertadoEm: async (_u, leadId) => marcas.get(leadId) ?? null,
    marcarAlertado: async (_u, leadId, quando) => void (o.semGravar || marcas.set(leadId, quando)),
    alertasDaHora: async () => {
      leiturasDoTeto++;
      return leituraDoTetoFalha ? null : [...marcas.values()].filter((d) => agora.getTime() - d.getTime() < 60 * MIN);
    },
    passagemCaladaJaAvisou: async (_u, leadId) => (o.passagem ?? []).includes(leadId),
    emTratamento: async (_u, leadId) => tratamento.has(leadId),
    enviar: async (a) => {
      enviados.push({ numero: a.numero, texto: a.texto, url: a.url });
      if (envio === 'lanca') throw new Error('rede');
      return envio;
    },
    simular: ((_u: unknown, automacao: string, s: Simulacao) => void simulacoes.push({ automacao, s })) as never,
    env: o.env ?? ENV,
  };
  return {
    deps,
    enviados,
    simulacoes,
    marcas,
    leituras,
    leiturasDoTeto: () => leiturasDoTeto,
    leituraDoTetoVolta: () => void (leituraDoTetoFalha = false),
    sairDoTratamento: (leadId: number) => void tratamento.delete(leadId),
    varrer: (estado: 'ligado' | 'seco' = o.estado ?? 'ligado') => verificarUnidadeSemRespostaNoGrupo(unit, estado, deps),
    avancar: (min: number) => void (agora = new Date(agora.getTime() + min * MIN)),
    adicionar: (c: Cartao) => void cartoes.push(comEm(c)),
    /** o paciente escreve de novo no cartão (há `esperaMin` minutos, contados de agora): nova «última fala», mesma espera */
    escrever: (leadId: number, esperaMin: number) => {
      const c = cartoes.find((x) => x.leadId === leadId)!;
      const em = antes(esperaMin, agora);
      c.msgs = [...msgsDe(c), msg('entrada', em)];
      c.em = em;
    },
    trocarEnvio: (e: ResultadoDoEnvio | 'lanca') => void (envio = e),
  };
}

beforeEach(() => {
  _esquecerSemRespostaGrupo();
  _semearParaTeste([]);
});

// ── o texto ─────────────────────────────────────────────────────────────────────────────────────────

test('o texto provisório: primeiro nome, minutos e link do cartão — como o João pediu', () => {
  assert.equal(
    textoDoAlerta({ nome: 'MARIA APARECIDA DA SILVA', esperaMs: 16 * MIN + 20_000, link: 'https://clinicamodelo.kommo.com/leads/detail/10' }),
    '🔔 *Paciente aguardando resposta*\nMaria\nSem resposta há 16 min.\nCartão: https://clinicamodelo.kommo.com/leads/detail/10',
  );
});

test('os textos NÃO admitem falha técnica nem levam fala do paciente ou telefone', () => {
  assert.doesNotMatch(MODELO_DO_ALERTA, FALA_DE_FALHA);
  assert.doesNotMatch(MODELO_DO_AVISO_DO_TETO, FALA_DE_FALHA);
  assert.doesNotMatch(textoDoAvisoDoTeto(), FALA_DE_FALHA);
  assert.doesNotMatch(MODELO_DO_ALERTA, /última|mensagem|fala|telefone|whatsapp/i);
  assert.match('A IA caiu e o paciente ficou sem resposta', FALA_DE_FALHA, 'a prova de que o teste enxerga o problema');
  for (const nome of ['5511999998888', '+55 (11) 99999-8888', 'Lead #1', null, '']) {
    const t = textoDoAlerta({ nome, esperaMs: 15 * MIN, link: 'https://x.kommo.com/leads/detail/1' });
    assert.match(t, /\npaciente \(sem nome\)\n/, String(nome));
    assert.doesNotMatch(t, /9999|8888/);
  }
  assert.doesNotMatch(textoDoAlerta({ nome: 'Maria', esperaMs: 15 * MIN, link: null }), /Cartão:/, 'sem cartão no Kommo a linha some');
});

test('o aviso do teto não leva nome nem número de pacientes', () => {
  assert.equal(textoDoAvisoDoTeto(), MODELO_DO_AVISO_DO_TETO.replace('{teto}', String(TETO_POR_HORA)));
  assert.doesNotMatch(textoDoAvisoDoTeto(), /\{|\}/);
});

// ── manda quando deve ───────────────────────────────────────────────────────────────────────────────

test('15 minutos sem NENHUMA resposta, em horário de atendimento: UM alerta ao grupo da unidade, com o texto e a marca da espera', async () => {
  const c = cenario({ cartoes: [{ leadId: 10, esperaMin: 16, texto: 'preciso marcar consulta, meu cpf é 123.456.789-00' }] });
  const r = await c.varrer();
  assert.equal(r.enviados, 1);
  assert.equal(c.enviados.length, 1);
  assert.equal(c.enviados[0].numero, GRUPO);
  assert.equal(c.enviados[0].url, ENV.AVISO_CLINICA_AGENDAMENTO_EVOLUTION_URL);
  assert.equal(c.enviados[0].texto, '🔔 *Paciente aguardando resposta*\nMaria\nSem resposta há 16 min.\nCartão: https://clinicamodelo.kommo.com/leads/detail/10');
  assert.doesNotMatch(c.enviados[0].texto, /cpf|123\.456|consulta/i, 'a fala do paciente NÃO vai ao grupo');
  assert.ok(c.marcas.has(10), 'grava a marca da espera');
  assert.deepEqual(c.simulacoes, []);
});

test('o mesmo critério do alerta de 5 minutos, com 15: 14 minutos NÃO alerta o grupo; e o padrão do alerta antigo continua 5', async () => {
  const c = cenario({ cartoes: [{ leadId: 10, esperaMin: 14 }, { leadId: 11, esperaMin: 6 }] });
  const r = await c.varrer();
  assert.equal(r.candidatas, 0, '14 e 6 min nem são candidatas');
  assert.equal(c.enviados.length, 0);
  // `deveAlertar` parametrizada: sem o 3º argumento é o de sempre (5 min); com 15 min muda só para quem pede
  const espera = { desde: antes(6), ultimaEm: antes(6) };
  assert.equal(deveAlertar(espera, T0), true);
  assert.equal(deveAlertar(espera, T0, ESPERA_GRUPO_MS), false);
  assert.equal(ESPERA_MS, 5 * MIN);
});

// ── não manda ───────────────────────────────────────────────────────────────────────────────────────

test('quem respondeu (equipe, Sofia ou robô: qualquer saída) encerra a espera: não alerta', async () => {
  const c = cenario({
    cartoes: [
      { leadId: 10, esperaMin: 20, msgs: [msg('entrada', antes(20)), msg('saida', antes(19), 'Já te respondo!')] },
      { leadId: 11, esperaMin: 20, msgs: [msg('entrada', antes(30)), msg('saida', antes(25), 'oi'), msg('entrada', antes(20))] },
    ],
  });
  const r = await c.varrer();
  assert.equal(r.enviados, 1, 'só o 11 voltou a esperar depois da última saída');
  assert.deepEqual(c.enviados.map((e) => e.texto.includes('/11')), [true]);
});

test('só agradecimento («ok», «obrigada») não alerta; áudio sem texto alerta', async () => {
  const c = cenario({ cartoes: [{ leadId: 10, esperaMin: 20, texto: 'ok obrigada 🙏' }, { leadId: 11, esperaMin: 20, texto: '' }] });
  const r = await c.varrer();
  assert.equal(c.enviados.length, 1);
  assert.match(c.enviados[0].texto, /detail\/11/);
  assert.equal(r.respondidas, 1);
});

test('fora do horário de atendimento da unidade: não lê nem alerta', async () => {
  const c = cenario({ cartoes: [{ leadId: 10, esperaMin: 20 }], horario: false });
  await c.varrer();
  assert.equal(c.enviados.length, 0);
  assert.equal(c.leituras.length, 0);
});

test('chave DESLIGADA: nada (nem lê o Kommo, nem simula)', async () => {
  const c = cenario({ cartoes: [{ leadId: 10, esperaMin: 20 }] });
  const r = await verificarUnidadeSemRespostaNoGrupo(unit, 'desligado', c.deps);
  assert.equal(r.candidatas, 0);
  assert.equal(c.enviados.length + c.simulacoes.length + c.leituras.length, 0);
});

test('«SÓ NO PAPEL»: registra «mandaria» por espera, NÃO envia e NÃO grava marca; a mesma espera não vira dois «mandaria»', async () => {
  const c = cenario({ cartoes: [{ leadId: 10, esperaMin: 20 }, { leadId: 11, esperaMin: 22 }], estado: 'seco' });
  const r = await c.varrer();
  assert.equal(r.simulados, 2);
  assert.equal(c.enviados.length, 0, 'nada sai em seco');
  assert.equal(c.marcas.size, 0);
  assert.equal(c.simulacoes.length, 2);
  for (const s of c.simulacoes) {
    assert.equal(s.automacao, 'alerta-sem-resposta-grupo');
    assert.equal(s.s.acao, 'mandaria');
    assert.match(String(s.s.valor), /Paciente aguardando resposta/);
  }
  c.avancar(1);
  await c.varrer();
  assert.equal(c.simulacoes.length, 2, 'varredura seguinte, mesma espera: nenhum «mandaria» novo');
});

test('SEM destino da unidade, ou sem a instância que envia: não manda e nem LÊ o Kommo', async () => {
  for (const env of [{ ...ENV, AVISO_CLINICA_AGENDAMENTO_DESTINOS: '' }, { ...ENV, AVISO_CLINICA_AGENDAMENTO_DESTINOS: JSON.stringify({ 'outra-clinica': GRUPO }) }, { AVISO_CLINICA_AGENDAMENTO_DESTINOS: ENV.AVISO_CLINICA_AGENDAMENTO_DESTINOS }]) {
    _esquecerSemRespostaGrupo();
    const c = cenario({ cartoes: [{ leadId: 10, esperaMin: 20 }], env });
    await c.varrer();
    assert.equal(c.enviados.length, 0);
    assert.equal(c.leituras.length, 0, 'sem para onde mandar não gasta chamada ao Kommo');
    assert.equal(c.marcas.size, 0);
  }
});

test('sem conseguir ler a conversa oficial NÃO se afirma «ninguém respondeu»; um cartão que falha não derruba os outros', async () => {
  const c = cenario({ cartoes: [{ leadId: 10, esperaMin: 20, texto: 'LANCA' }, { leadId: 11, esperaMin: 20 }] });
  const r = await c.varrer();
  assert.equal(r.enviados, 1);
  assert.match(c.enviados[0].texto, /detail\/11/);
  const nulo = cenario({ cartoes: [{ leadId: 12, esperaMin: 20 }] });
  nulo.deps.oficiais = async () => null;
  await nulo.varrer();
  assert.equal(nulo.enviados.length, 0);
});

// ── um por espera ───────────────────────────────────────────────────────────────────────────────────

test('UM alerta por espera: a varredura seguinte (e a depois do reinício, pela marca) não repete', async () => {
  const c = cenario({ cartoes: [{ leadId: 10, esperaMin: 16 }] });
  await c.varrer();
  c.avancar(1);
  await c.varrer();
  _esquecerSemRespostaGrupo(); // reinício: a memória some, a marca do banco fica
  await c.varrer();
  assert.equal(c.enviados.length, 1);
});

test('depois que alguém responde e o paciente volta a esperar, a espera nova alerta de novo (a marca da espera velha não cala)', async () => {
  const T1 = new Date(T0.getTime() + 60 * MIN);
  // o alerta da espera velha saiu em T0; a equipe respondeu em T0+5; o paciente voltou a escrever em T1-20
  const c = cenario({
    agora: T1,
    cartoes: [{ leadId: 10, esperaMin: 20, msgs: [msg('entrada', antes(76, T1)), msg('saida', new Date(T0.getTime() + 5 * MIN), 'Pois não'), msg('entrada', antes(20, T1))] }],
  });
  c.marcas.set(10, T0);
  await c.varrer();
  assert.equal(c.enviados.length, 1);
  // e a mesma espera, ainda sem resposta, com a marca de T0 e NENHUMA saída depois dela, não repete
  const d = cenario({ agora: T1, cartoes: [{ leadId: 10, esperaMin: 20, msgs: [msg('entrada', antes(76, T1)), msg('entrada', antes(20, T1))] }] });
  d.marcas.set(10, antes(10, T1));
  await d.varrer();
  assert.equal(d.enviados.length, 0);
});

test('NÃO duplica o alerta de passagem calada (#708): se esse já tocou o grupo por este cartão nesta espera, este não sai', async () => {
  const c = cenario({ cartoes: [{ leadId: 10, esperaMin: 20 }, { leadId: 11, esperaMin: 20 }], passagem: [10] });
  const r = await c.varrer();
  assert.equal(r.cobertosPelaPassagem, 1);
  assert.equal(c.enviados.length, 1);
  assert.match(c.enviados[0].texto, /detail\/11/);
  assert.equal(c.marcas.has(10), false, 'não grava marca do que não mandou');
  // em «só no papel» também: nenhum «mandaria» para o que o outro alerta já cobriu
  const s = cenario({ cartoes: [{ leadId: 10, esperaMin: 20 }], passagem: [10], estado: 'seco' });
  await s.varrer();
  assert.equal(s.simulacoes.length, 0);
});

test('Evolution RECUSOU: sem marca e sem gastar vaga do teto — o minuto seguinte tenta de novo', async () => {
  const c = cenario({ cartoes: [{ leadId: 10, esperaMin: 16 }], envio: 'recusado' });
  await c.varrer();
  assert.equal(c.marcas.size, 0);
  c.trocarEnvio('ok');
  c.avancar(6); // a unidade espera 5 min depois de uma recusa
  await c.varrer();
  assert.equal(c.enviados.length, 2);
  assert.ok(c.marcas.has(10));
});

test('Evolution fora do ar: a PRIMEIRA recusa para a varredura da unidade e a unidade espera 5 min — não são N envios recusados por minuto', async () => {
  const c = cenario({ cartoes: Array.from({ length: 5 }, (_, i) => ({ leadId: 100 + i, esperaMin: 16 })), envio: 'recusado' });
  await c.varrer();
  assert.equal(c.enviados.length, 1, 'parou na primeira recusa');
  c.avancar(1);
  await c.varrer();
  assert.equal(c.enviados.length, 1, 'dentro dos 5 min nem tenta');
  c.avancar(5);
  await c.varrer();
  assert.equal(c.enviados.length, 2, 'passado o recuo, tenta de novo');
  c.trocarEnvio('ok');
  c.avancar(6);
  const r = await c.varrer();
  assert.equal(r.enviados, 5, 'quando a Evolution volta, todos saem (dentro do teto)' + '');
});

test('conversa que o Kommo não deixa ler (403 de unidade inteira): não é relida a cada minuto', async () => {
  const c = cenario({ cartoes: [{ leadId: 10, esperaMin: 20 }] });
  c.deps.oficiais = async (_u, leadId) => (c.leituras.push(leadId), null);
  await c.varrer();
  c.avancar(1);
  await c.varrer();
  assert.equal(c.leituras.length, 1);
  c.avancar(5);
  await c.varrer();
  assert.equal(c.leituras.length, 2);
  assert.equal(c.enviados.length, 0);
});

test('depois de um REINÍCIO o teto continua valendo: as vagas são refeitas pelas marcas gravadas na última hora', async () => {
  const c = cenario({ cartoes: [{ leadId: 10, esperaMin: 16 }] });
  for (let i = 0; i < TETO_POR_HORA; i++) c.marcas.set(900 + i, antes(10)); // 6 alertas da última hora, de outros cartões
  const r = await c.varrer();
  assert.equal(r.enviados, 0);
  assert.equal(r.noTeto, 1);
  assert.equal(c.marcas.has(10), false);
});

test('envio SEM RESPOSTA (pode ter saído): grava a marca e não repete', async () => {
  const c = cenario({ cartoes: [{ leadId: 10, esperaMin: 16 }], envio: 'incerto' });
  await c.varrer();
  c.avancar(1);
  await c.varrer();
  assert.equal(c.enviados.length, 1);
  assert.ok(c.marcas.has(10));
});

// ── o teto ──────────────────────────────────────────────────────────────────────────────────────────

test(`TETO de ${TETO_POR_HORA} por hora e unidade: o excedente não vira enxurrada; quem segue esperando sem vaga há 30 min dispara UM aviso único`, async () => {
  const cartoes = Array.from({ length: TETO_POR_HORA + 4 }, (_, i) => ({ leadId: 100 + i, esperaMin: 16 }));
  const c = cenario({ cartoes });
  const r = await c.varrer();
  assert.equal(r.enviados, TETO_POR_HORA);
  assert.equal(r.noTeto, 4);
  assert.equal(r.avisosDoTeto, 0, 'ainda é cedo: uma vaga pode abrir e o alerta normal sai');
  assert.equal(c.marcas.size, TETO_POR_HORA, 'quem ficou de fora NÃO ganha marca (vai ser reavaliado)');
  c.avancar(15); // os 4 esperam há 31 min e as vagas de T0 seguem gastas
  const r2 = await c.varrer();
  assert.equal(r2.enviados, 0);
  assert.equal(r2.avisosDoTeto, 1);
  const individuais = c.enviados.filter((e) => /Paciente aguardando resposta/.test(e.texto));
  const avisos = c.enviados.filter((e) => /Vários pacientes/.test(e.texto));
  assert.equal(individuais.length, TETO_POR_HORA);
  assert.equal(avisos.length, 1);
  assert.doesNotMatch(avisos[0].texto, /Maria|detail|\d{3,}/, 'o aviso do teto não leva nome, link nem número de paciente');
  // varreduras seguintes na mesma hora: nem novos alertas, nem outro aviso do teto
  c.avancar(6);
  const r3 = await c.varrer();
  assert.equal(r3.enviados, 0);
  assert.equal(r3.avisosDoTeto, 0);
  assert.equal(c.enviados.length, TETO_POR_HORA + 1);
});

test('o que passou do teto SAI quando abre vaga, se o paciente segue esperando (e a mensagem ainda é recente)', async () => {
  const cartoes: Cartao[] = Array.from({ length: TETO_POR_HORA }, (_, i) => ({ leadId: 100 + i, esperaMin: 16 }));
  const c = cenario({ cartoes });
  await c.varrer(); // gasta as 6 vagas em T0
  c.avancar(20); // agora = T0+20
  c.adicionar({ leadId: 200, esperaMin: 25 }); // escreveu em T0-5: espera há 25 min, mas as 6 vagas de T0 seguem gastas
  const r1 = await c.varrer();
  assert.equal(r1.noTeto >= 1, true);
  assert.equal(c.enviados.some((e) => /detail\/200/.test(e.texto)), false);
  c.avancar(41); // T0+61: as vagas de T0 venceram e o recuo de 5 min também; o 200 tem 66 min (< 75): sai
  const r2 = await c.varrer();
  assert.ok(r2.enviados >= 1);
  assert.equal(c.enviados.some((e) => /detail\/200/.test(e.texto)), true);
});

test('o teto é POR UNIDADE: outra unidade não gasta as vagas desta', async () => {
  const c = cenario({ cartoes: Array.from({ length: TETO_POR_HORA }, (_, i) => ({ leadId: 100 + i, esperaMin: 16 })) });
  await c.varrer();
  const outra = { ...unit, id: 'u2', slug: 'outra-clinica' } as unknown as Unit;
  const deps2 = { ...c.deps, alertadoEm: async () => null, alertasDaHora: async () => [], env: { ...ENV, AVISO_CLINICA_AGENDAMENTO_DESTINOS: JSON.stringify({ 'outra-clinica': GRUPO }) } };
  const r = await verificarUnidadeSemRespostaNoGrupo(outra, 'ligado', deps2);
  assert.equal(r.noTeto, 0);
  assert.equal(r.enviados, TETO_POR_HORA);
});

test('«só no papel» também aplica o teto: o excedente vira «mandaria» do aviso do teto, nada é enviado e o ligado não gasta as vagas do papel', async () => {
  const c = cenario({ cartoes: Array.from({ length: TETO_POR_HORA + 3 }, (_, i) => ({ leadId: 100 + i, esperaMin: 16 })), estado: 'seco' });
  const r = await c.varrer();
  assert.equal(r.simulados, TETO_POR_HORA);
  assert.equal(r.noTeto, 3);
  c.avancar(15);
  await c.varrer();
  assert.equal(c.enviados.length, 0);
  assert.equal(c.simulacoes.filter((s) => s.s.alvo === 'aviso do teto por hora').length, 1);
  // virou «ligado»: as vagas e as conferências são novas
  const l = await c.varrer('ligado');
  assert.equal(l.enviados, TETO_POR_HORA);
});

// ── rodada de correção do sênior (PR #710) ─────────────────────────────────────────────────────────

/** Teto cheio (6 marcas na última hora) e N pacientes esperando há 40 min: quem passou do teto e já pede o aviso único. */
function tetoCheioComFila(n: number, extra: Partial<Parameters<typeof cenario>[0]> = {}) {
  const c = cenario({ cartoes: Array.from({ length: n }, (_, i) => ({ leadId: 100 + i, esperaMin: 40 })), ...extra });
  for (let i = 0; i < TETO_POR_HORA; i++) c.marcas.set(900 + i, antes(5)); // 6 alertas de outros cartões, na última hora
  return c;
}
const avisosDoTeto = (c: { enviados: Array<{ texto: string }> }) => c.enviados.filter((e) => /Vários pacientes/.test(e.texto));

test('ACHADO 1 — aviso do teto RECUSADO: a varredura da unidade PARA (1 tentativa, não 10), o recuo vale e a tentativa seguinte volta', async () => {
  const c = tetoCheioComFila(10, { envio: 'recusado' });
  const r = await c.varrer();
  assert.equal(c.enviados.length, 1, 'Evolution fora do ar + teto cheio + 10 esperando: UMA tentativa do aviso, não dez');
  assert.equal(avisosDoTeto(c).length, 1);
  assert.equal(r.enviados, 0);
  c.avancar(1);
  await c.varrer();
  assert.equal(c.enviados.length, 1, 'dentro dos 5 min a unidade nem tenta');
  c.trocarEnvio('ok');
  c.avancar(5);
  const r3 = await c.varrer();
  assert.equal(avisosDoTeto(c).length, 2, 'passado o recuo, o aviso (que não saiu) é tentado de novo, uma vez');
  assert.equal(r3.avisosDoTeto, 1);
  c.avancar(6);
  await c.varrer();
  assert.equal(avisosDoTeto(c).length, 2, 'saiu: um por hora');
});

test('ACHADO 1 — aviso do teto «INCERTO» (pode ter saído): conta como enviado, 1 tentativa, e não repete na hora', async () => {
  const c = tetoCheioComFila(10, { envio: 'incerto' });
  const r = await c.varrer();
  assert.equal(c.enviados.length, 1);
  assert.equal(r.avisosDoTeto, 1);
  c.avancar(6);
  await c.varrer();
  assert.equal(c.enviados.length, 1, 'pode ter saído — não repete dentro da hora');
});

test('arremate 2 — aviso do teto cujo envio LANÇA vale como RECUSADO (o catálogo diz «para e tenta em 5 min»): 1 tentativa, a unidade espera 5 min, e a tentativa seguinte volta', async () => {
  const c = tetoCheioComFila(10, { envio: 'lanca' });
  const r = await c.varrer();
  assert.equal(c.enviados.length, 1, 'uma tentativa, não dez');
  assert.equal(r.avisosDoTeto, 0, 'não saiu');
  c.avancar(1);
  await c.varrer();
  assert.equal(c.enviados.length, 1, 'dentro dos 5 min a unidade nem tenta');
  c.trocarEnvio('ok');
  c.avancar(5);
  const r3 = await c.varrer();
  assert.equal(c.enviados.length, 2, 'passado o recuo, o aviso que não saiu é tentado de novo');
  assert.equal(r3.avisosDoTeto, 1);
  c.avancar(6);
  await c.varrer();
  assert.equal(c.enviados.length, 2, 'saiu: um por hora');
});

test('arremate 3 — `avisosDoTeto` conta só o aviso que SAIU: recusado = 0, ok = 1, incerto = 1; e «só no papel» conta o que teria saído', async () => {
  const contar = async (envio: ResultadoDoEnvio, estado: 'ligado' | 'seco' = 'ligado') => {
    _esquecerSemRespostaGrupo();
    const c = tetoCheioComFila(3, { envio, estado });
    return (await c.varrer()).avisosDoTeto;
  };
  assert.equal(await contar('recusado'), 0);
  assert.equal(await contar('ok'), 1);
  assert.equal(await contar('incerto'), 1);
  // «só no papel»: nada é enviado, o aviso do teto fica registrado e conta como antes
  _esquecerSemRespostaGrupo();
  const papel = cenario({ cartoes: Array.from({ length: TETO_POR_HORA + 3 }, (_, i) => ({ leadId: 100 + i, esperaMin: 40 })), estado: 'seco' });
  const r = await papel.varrer();
  assert.equal(r.avisosDoTeto, 1);
  assert.equal(papel.enviados.length, 0);
});

test('arremate 4 — parar o worker limpa a memória do limite (aviso único, recuo da Evolution, vagas): a partida seguinte não herda nada', async () => {
  // aviso único já saído: sem o stop não repete dentro da hora
  const a = tetoCheioComFila(3);
  await a.varrer();
  assert.equal(avisosDoTeto(a).length, 1);
  a.avancar(6);
  await a.varrer();
  assert.equal(avisosDoTeto(a).length, 1, 'sem parar, o aviso único segue valendo');
  stopSemRespostaGrupoWorker();
  await a.varrer();
  assert.equal(avisosDoTeto(a).length, 2, 'depois do stop a memória do aviso único foi esquecida (as vagas voltam das marcas do banco: o teto segue cheio)');
  assert.equal(a.enviados.filter((e) => !/Vários pacientes/.test(e.texto)).length, 0, 'e nenhum alerta normal passou do teto');
  // recuo da Evolution: depois de uma recusa a unidade espera 5 min; o stop zera o recuo
  _esquecerSemRespostaGrupo();
  const b = tetoCheioComFila(3, { envio: 'recusado' });
  await b.varrer();
  await b.varrer();
  assert.equal(b.enviados.length, 1, 'no recuo a unidade não tenta');
  stopSemRespostaGrupoWorker();
  await b.varrer();
  assert.equal(b.enviados.length, 2, 'depois do stop não há recuo guardado');
});

test('ACHADO 2 — quando abre vaga ela vai para quem espera há MAIS tempo, mesmo com o banco entregando a mais nova primeiro', async () => {
  // 1 vaga livre e 3 esperando; o banco as entrega da mais nova para a mais antiga (como o real)
  const c = cenario({ cartoes: [{ leadId: 301, esperaMin: 40 }, { leadId: 302, esperaMin: 25 }, { leadId: 303, esperaMin: 16 }] });
  for (let i = 0; i < TETO_POR_HORA - 1; i++) c.marcas.set(900 + i, antes(5));
  const r = await c.varrer();
  assert.equal(r.enviados, 1);
  assert.match(c.enviados[0].texto, /detail\/301/, 'a vaga foi para a que espera há 40 min');
  assert.equal(c.marcas.has(302) || c.marcas.has(303), false);
});

test('ACHADO 2 — quem já estava na fila do teto leva a vaga que abre, não o paciente que acabou de chegar aos 15 min (mesmo no recuo de 5 min)', async () => {
  // 5 alertas recentes + 1 de 58 min atrás (vence daqui a 2 min): teto cheio agora, uma vaga livre em T0+2
  const c = cenario({ cartoes: [{ leadId: 200, esperaMin: 15 }] });
  for (let i = 0; i < TETO_POR_HORA - 1; i++) c.marcas.set(900 + i, antes(5));
  c.marcas.set(950, antes(58));
  const r1 = await c.varrer();
  assert.equal(r1.noTeto, 1, 'o 200 entra na fila do teto (recuo de 5 min)');
  assert.equal(c.enviados.length, 0);
  c.avancar(3); // a vaga de 58 min venceu; o 200 segue no recuo; chega o 300, que acaba de completar 15 min
  c.adicionar({ leadId: 300, esperaMin: 15 });
  const r2 = await c.varrer();
  assert.equal(r2.enviados, 1);
  assert.match(c.enviados[0].texto, /detail\/200/, 'a vaga é de quem esperava na fila');
  assert.equal(c.marcas.has(300), false, 'o que acabou de chegar fica para a próxima vaga');
});

test('ACHADO 2 — a fila continua protegida do recuo só quando HÁ vaga: sem vaga livre ninguém relê o Kommo a cada minuto', async () => {
  const c = tetoCheioComFila(3);
  await c.varrer();
  const lidas = c.leituras.length;
  c.avancar(1);
  await c.varrer();
  assert.equal(c.leituras.length, lidas, 'sem vaga e dentro dos 5 min: não relê');
});

test('ACHADO 3 — o que o #708 GRAVA é o que este alerta RECONHECE (os dois lados usam o mesmo prefixo)', async () => {
  esquecerAlertasDaFalha();
  const ids: string[] = [];
  const marcador: Marcador = {
    async reivindicar(id) {
      ids.push(id);
      return 'novo';
    },
    async pegar() {
      return false;
    },
    // o que o banco de verdade faz: `starts_with(id, prefixo)`, da unidade e do cartão da consulta
    async houveRecente(unitId, leadId, prefixoDoId) {
      return ids.some((id) => id.startsWith(prefixoDoId) && id.includes(`:${unitId}:${leadId}:`));
    },
    async concluir() {},
    async pendentes() {
      return [];
    },
  };
  const u = { id: 'u-teste', slug: 'clinica-modelo', kommoSubdomain: 'clinicamodelo', businessHoursTimezone: 'America/Sao_Paulo', spineTimezone: 'America/Sao_Paulo' } as unknown as Unit;
  const agora = new Date('2026-12-09T17:05:00Z');
  const antesDoAlerta = await passagemCaladaJaAvisouNoBanco(u, 4242, antes(20, agora), agora, marcador);
  assert.equal(antesDoAlerta, false);
  const desfecho = await avisarGrupoDaFalha(
    { unit: u, leadId: 4242 },
    { estado: 'ligado', env: ENV, enviar: async () => 'ok', marcador, agora: () => agora, nomeDoCartao: async () => 'Maria', nomeDoContato: async () => null },
  );
  assert.equal(desfecho, 'enviado');
  assert.equal(ids.length, 1);
  assert.ok(ids[0].startsWith(prefixoDaMarcaDoAviso('u-teste', 4242)), 'o id gravado pelo #708 começa pelo prefixo exportado');
  assert.equal(await passagemCaladaJaAvisouNoBanco(u, 4242, antes(20, agora), agora, marcador), true, 'a consulta daqui reconhece a marca gravada lá');
  assert.equal(await passagemCaladaJaAvisouNoBanco(u, 4243, antes(20, agora), agora, marcador), false, 'outro cartão não');
  assert.equal(await passagemCaladaJaAvisouNoBanco({ id: 'u-outra' }, 4242, antes(20, agora), agora, marcador), false, 'outra unidade não');
});

test('passagemCaladaJaAvisouNoBanco: passa ao banco a janela desde o começo da espera (+1 min) e o banco que falha vale «não»', async () => {
  const vistas: Array<{ unitId: string; leadId: string; prefixo: string; janelaMs: number }> = [];
  const marcador = {
    async houveRecente(unitId: string, leadId: string, prefixo: string, janelaMs: number) {
      vistas.push({ unitId, leadId, prefixo, janelaMs });
      return true;
    },
  };
  assert.equal(await passagemCaladaJaAvisouNoBanco({ id: 'u1' }, 10, antes(20), T0, marcador), true);
  assert.deepEqual(vistas, [{ unitId: 'u1', leadId: '10', prefixo: 'aviso-falha-grupo:u1:10:', janelaMs: 21 * MIN }]);
  const quebrado = { async houveRecente(): Promise<boolean> { throw new Error('banco fora'); } };
  assert.equal(await passagemCaladaJaAvisouNoBanco({ id: 'u1' }, 10, antes(20), T0, quebrado), false);
});

test('ACHADO 4 — «só no papel» SEM destino (ou sem instância): a simulação diz «SEM destino configurado»; com destino não diz', async () => {
  const sem = cenario({ cartoes: [{ leadId: 10, esperaMin: 20 }], estado: 'seco', env: { ...ENV, AVISO_CLINICA_AGENDAMENTO_DESTINOS: JSON.stringify({ 'outra-clinica': GRUPO }) } });
  await sem.varrer();
  assert.equal(sem.simulacoes.length, 1);
  assert.match(String(sem.simulacoes[0].s.motivo), /SEM destino configurado/);
  assert.equal(sem.enviados.length, 0);
  _esquecerSemRespostaGrupo();
  const semInstancia = cenario({ cartoes: [{ leadId: 10, esperaMin: 20 }], estado: 'seco', env: { AVISO_CLINICA_AGENDAMENTO_DESTINOS: ENV.AVISO_CLINICA_AGENDAMENTO_DESTINOS } });
  await semInstancia.varrer();
  assert.match(String(semInstancia.simulacoes[0].s.motivo), /SEM instância configurada/);
  _esquecerSemRespostaGrupo();
  const com = cenario({ cartoes: [{ leadId: 10, esperaMin: 20 }], estado: 'seco' });
  await com.varrer();
  assert.doesNotMatch(String(com.simulacoes[0].s.motivo), /SEM /);
});

test('ACHADO 5 — o aviso do teto sai aos 30 min de espera TOTAL: com 29 min não sai, com 30 sai (o texto do PR diz exatamente isso)', async () => {
  const c = cenario({ cartoes: [{ leadId: 100, esperaMin: 29 }] });
  for (let i = 0; i < TETO_POR_HORA; i++) c.marcas.set(900 + i, antes(5));
  assert.equal((await c.varrer()).avisosDoTeto, 0);
  c.avancar(1); // 30 min de espera; a fila do teto só relê em 5 min — a vaga livre não existe, então espera
  c.avancar(4);
  assert.equal((await c.varrer()).avisosDoTeto, 1);
});

test('ACHADO 8 — o texto usa horas como o alerta antigo («1h05», «12h45»), e abaixo de 60 min segue «N min»', () => {
  const t = (min: number) => textoDoAlerta({ nome: 'Maria', esperaMs: min * MIN, link: null });
  assert.equal(t(765), '🔔 *Paciente aguardando resposta*\nMaria\nSem resposta há 12h45.');
  assert.match(t(65), /Sem resposta há 1h05\./);
  assert.match(t(60), /Sem resposta há 1h\./);
  assert.match(t(16), /Sem resposta há 16 min\./);
  assert.doesNotMatch(t(765), /765/);
});

test('ACHADO 8 — de ponta a ponta: espera de 70 min vira «1h10» no que sai ao grupo', async () => {
  const c = cenario({ cartoes: [{ leadId: 10, esperaMin: 70 }] });
  await c.varrer();
  assert.match(c.enviados[0].texto, /Sem resposta há 1h10\./);
});

test('ACHADO 9 — se a gravação da marca falha (o `marcarAviso` real engole o erro), a próxima fala do paciente na MESMA espera não gera segundo alerta', async () => {
  const c = cenario({ cartoes: [{ leadId: 10, esperaMin: 20 }], semGravar: true });
  await c.varrer();
  assert.equal(c.enviados.length, 1);
  assert.equal(c.marcas.size, 0, 'o banco não guardou a marca');
  c.avancar(3);
  c.escrever(10, 15); // o paciente insiste; a espera é a mesma (ninguém respondeu)
  await c.varrer();
  assert.equal(c.enviados.length, 1, 'a marca em memória segura o segundo alerta');
  // espera NOVA (alguém respondeu e o paciente voltou): alerta de novo, a memória não cala
  _esquecerSemRespostaGrupo();
  const d = cenario({
    cartoes: [{ leadId: 10, esperaMin: 20, msgs: [msg('entrada', antes(60)), msg('saida', antes(40), 'Pois não'), msg('entrada', antes(20))] }],
    semGravar: true,
  });
  d.deps.alertadoEm = async () => null;
  await d.varrer();
  assert.equal(d.enviados.length, 1);
});

test('achado 6 — leitura das marcas da hora que FALHA não vira «teto vazio»: não manda nada e tenta de novo na varredura seguinte', async () => {
  const c = cenario({ cartoes: Array.from({ length: TETO_POR_HORA + 3 }, (_, i) => ({ leadId: 100 + i, esperaMin: 16 })), leituraDoTetoFalha: true });
  for (let i = 0; i < TETO_POR_HORA; i++) c.marcas.set(900 + i, antes(5)); // o teto está cheio de verdade
  const r = await c.varrer();
  assert.equal(r.tetoDesconhecido, true);
  assert.equal(c.enviados.length, 0, 'sem saber o teto, não manda (senão a rajada passaria)');
  assert.equal(c.leituras.length, 0, 'nem lê o Kommo à toa');
  c.avancar(1);
  await c.varrer();
  assert.equal(c.leiturasDoTeto(), 2, 'tenta de novo a cada varredura (não guardou «lista vazia» para sempre)');
  assert.equal(c.enviados.length, 0);
  c.leituraDoTetoVolta();
  c.avancar(1);
  const r3 = await c.varrer();
  assert.equal(r3.tetoDesconhecido, false);
  assert.equal(r3.enviados, 0, 'o banco voltou e o teto estava mesmo cheio: ninguém passa');
  assert.equal(r3.noTeto, TETO_POR_HORA + 3);
});

test('alertasDaHoraNoBanco (a consulta de verdade): filtra unidade, regra e a última hora; erro do banco = null, NUNCA lista vazia', async () => {
  const pedidos: Array<Record<string, unknown>> = [];
  const banco = {
    cardAlert: {
      async findMany(a: { where: Record<string, unknown>; select: unknown; take: number }) {
        pedidos.push(a.where);
        return [{ createdAt: antes(10) }, { createdAt: antes(30) }];
      },
    },
  };
  const l = await alertasDaHoraNoBanco({ id: 'u1' }, T0, banco as never);
  assert.deepEqual(l, [antes(10), antes(30)]);
  assert.equal(pedidos[0].unitId, 'u1');
  assert.equal(pedidos[0].ruleKey, 'sem_resposta_grupo');
  assert.deepEqual(pedidos[0].createdAt, { gte: antes(60) });
  const quebrado = { cardAlert: { async findMany(): Promise<never> { throw new Error('banco fora'); } } };
  assert.equal(await alertasDaHoraNoBanco({ id: 'u1' }, T0, quebrado as never), null);
});

test('envio que LANÇA no alerta normal: não derruba, não grava marca, não gasta vaga, a unidade para (1 tentativa) e volta depois do recuo', async () => {
  const c = cenario({ cartoes: Array.from({ length: 4 }, (_, i) => ({ leadId: 100 + i, esperaMin: 16 })), envio: 'lanca' });
  const r = await c.varrer();
  assert.equal(c.enviados.length, 1, 'uma tentativa, não quatro');
  assert.equal(r.enviados, 0);
  assert.equal(c.marcas.size, 0);
  c.avancar(1);
  await c.varrer();
  assert.equal(c.enviados.length, 1, 'dentro do recuo nem tenta');
  c.trocarEnvio('ok');
  c.avancar(5);
  const r3 = await c.varrer();
  assert.equal(r3.enviados, 4, 'a vaga não foi gasta: os quatro saem');
});

test('releitura quando `deveAlertar` dá falso: o cartão NÃO fica «conferido» — é lido de novo e alerta quando a espera completa 15 min', async () => {
  // o banco diz que o paciente escreveu há 20 min, mas a conversa oficial do Kommo mostra a espera começando há 10
  const c = cenario({ cartoes: [{ leadId: 10, esperaMin: 20, msgs: [msg('entrada', antes(10))] }] });
  const r1 = await c.varrer();
  assert.equal(r1.enviados, 0);
  assert.equal(c.leituras.length, 1);
  c.avancar(6); // a espera oficial chega a 16 min
  const r2 = await c.varrer();
  assert.equal(c.leituras.length, 2, 'releu');
  assert.equal(r2.enviados, 1);
  assert.match(c.enviados[0].texto, /Sem resposta há 16 min\./);
});

// ── o catálogo ──────────────────────────────────────────────────────────────────────────────────────

test('catálogo: chave nova por unidade, nasce desligada, tem «só no papel», exige o seco antes, e NÃO mexe na chave antiga', async () => {
  const { automacaoPorId } = await import('./automacoes.js');
  const nova = automacaoPorId('alerta-sem-resposta-grupo');
  assert.ok(nova);
  assert.equal(nova.chave, 'ALERTA_SEM_RESPOSTA_GRUPO_SLUGS');
  assert.equal(nova.quandoVazio, 'desligado');
  assert.equal(nova.temSeco, true);
  assert.equal(nova.exigeSecoAntes, true);
  assert.equal(nova.risco, 'manda-mensagem');
  assert.match(nova.pegadinha ?? '', /INDEPENDENTE/);
  const antiga = automacaoPorId('alerta-sem-resposta');
  assert.ok(antiga);
  assert.equal(antiga.chave, 'ALERTA_SEM_RESPOSTA_SLUGS');
  assert.equal(antiga.quandoVazio, 'desligado');
  assert.equal(antiga.exigeSecoAntes, undefined, 'a antiga segue como era');
});

// ── paciente em tratamento (Dra. Luana, 14/12/2026) ────────────────────────────────────────────────

const FUNIS = [
  { id: 14650675, name: 'COMERCIAL' },
  { id: 14675783, name: 'TRATAMENTO' },
  { id: 900, name: 'Funil de Tratamento Fisioterápico' },
];

test('cartaoEmTratamento: funil TRATAMENTO (qualquer etapa menos 143) e ganho 142 de qualquer funil = em tratamento', () => {
  assert.equal(cartaoEmTratamento({ pipeline_id: 14675783, status_id: 113393407 }, FUNIS), true, 'EM TRATAMENTO');
  assert.equal(cartaoEmTratamento({ pipeline_id: 14675783, status_id: 113393403 }, FUNIS), true, 'Incoming leads do funil TRATAMENTO');
  assert.equal(cartaoEmTratamento({ pipeline_id: 14675783, status_id: 142 }, FUNIS), true, 'ALTA');
  assert.equal(cartaoEmTratamento({ pipeline_id: 14650675, status_id: 142 }, FUNIS), true, 'COMERCIAL / GANHO (cartão 2837026)');
  assert.equal(cartaoEmTratamento({ pipeline_id: 900, status_id: 5 }, FUNIS), true, 'nome com «Tratamento» em caixa baixa e acento por perto');
  assert.equal(cartaoEmTratamento({ pipeline_id: 14675783, status_id: 143 }, FUNIS), false, 'TRATAMENTO CANCELADO volta a ser lead');
  assert.equal(cartaoEmTratamento({ pipeline_id: 14650675, status_id: 143 }, FUNIS), false, 'PERDIDO');
  assert.equal(cartaoEmTratamento({ pipeline_id: 14650675, status_id: 7777 }, FUNIS), false, 'em qualificação');
  assert.equal(cartaoEmTratamento({ pipeline_id: 123, status_id: 7777 }, FUNIS), false, 'funil desconhecido');
  assert.equal(cartaoEmTratamento({ pipeline_id: null, status_id: null }, FUNIS), false);
});

test('emTratamentoNoKommo: falha ao ler o cartão ou os funis = false (manda como antes); funis em cache por unidade', async () => {
  _esquecerSemRespostaGrupo();
  const u = { id: 'u-trat', slug: 'doutor-hernia-salto' };
  let leiturasDeFunil = 0;
  const kommo = (lead: { pipeline_id: number; status_id: number } | 'lanca', funis: 'lanca' | typeof FUNIS = FUNIS) => ({
    getLead: async () => {
      if (lead === 'lanca') throw new Error('kommo fora');
      return lead;
    },
    listPipelines: async () => {
      leiturasDeFunil++;
      if (funis === 'lanca') throw new Error('403');
      return funis;
    },
  });
  assert.equal(await emTratamentoNoKommo(u, 1, kommo('lanca')), false, 'cartão ilegível: manda');
  assert.equal(await emTratamentoNoKommo(u, 1, kommo({ pipeline_id: 14675783, status_id: 113393407 }, 'lanca')), false, 'funis ilegíveis: manda');
  leiturasDeFunil = 0;
  assert.equal(await emTratamentoNoKommo(u, 1, kommo({ pipeline_id: 14675783, status_id: 113393407 })), true);
  assert.equal(await emTratamentoNoKommo(u, 2, kommo({ pipeline_id: 14650675, status_id: 7777 })), false);
  assert.equal(leiturasDeFunil, 1, 'os funis são lidos uma vez e ficam em cache');
  assert.equal(await emTratamentoNoKommo(u, 3, kommo({ pipeline_id: 14650675, status_id: 142 }, 'lanca')), true, 'ganho nem precisa dos funis');
});

test('varredura: em tratamento NÃO manda nem marca; os outros mandam; saiu do tratamento volta a valer (depois de 5 min)', async () => {
  const c = cenario({ cartoes: [{ leadId: 10, esperaMin: 20 }, { leadId: 11, esperaMin: 21 }], tratamento: [10] });
  const r = await c.varrer();
  assert.equal(r.emTratamento, 1);
  assert.equal(r.enviados, 1);
  assert.equal(c.enviados.length, 1, 'só o cartão fora do tratamento');
  assert.ok(!c.marcas.has(10), 'em tratamento não grava marca');
  assert.ok(c.marcas.has(11));
  c.sairDoTratamento(10);
  c.avancar(1);
  await c.varrer();
  assert.equal(c.enviados.length, 1, 'antes de 5 min não relê');
  c.avancar(5);
  await c.varrer();
  assert.equal(c.enviados.length, 2, 'saiu do tratamento: o aviso sai');
  assert.ok(c.marcas.has(10));
});

test('varredura «só no papel»: em tratamento também não vira «mandaria»', async () => {
  const c = cenario({ cartoes: [{ leadId: 10, esperaMin: 20 }], tratamento: [10], estado: 'seco' });
  const r = await c.varrer();
  assert.equal(r.emTratamento, 1);
  assert.equal(c.simulacoes.length, 0);
  assert.equal(c.enviados.length, 0);
});
