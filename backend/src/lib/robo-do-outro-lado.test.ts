/**
 * R-081 (Balsas, Olímpia, Rio Verde, Taubaté): robô conversando com robô. A Sofia para quando o outro lado tem sinal FORTE de ser automático —
 * e o paciente de verdade que repete a mesma frase NÃO é calado.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit } from '@prisma/client';
import { AUTOMACOES, verificarCatalogo } from './automacoes.js';
import { _esquecerOBancoParaTeste, _semearParaTeste } from './automacoes-estado.js';
import {
  CARA_DE_AUTOMATICA_FONTE,
  contarSinais,
  decidirRobo,
  estadoDoRobo,
  notaDoRobo,
  portaRoboDoOutroLado,
  type FalaDoOutroLado,
} from './robo-do-outro-lado.js';

const agora = new Date('2026-12-10T15:00:00Z');
const minAtras = (min: number): Date => new Date(agora.getTime() - min * 60_000);
const fala = (texto: string, min: number): FalaDoOutroLado => ({ texto, em: minAtras(min) });
const unit = { id: 'u-balsas', slug: 'doutor-hernia-balsas' } as unknown as Unit;

const AUTO1 = 'Olá! Obrigado por entrar em contato. Em breve retornaremos.';
const AUTO2 = 'Nosso horário de atendimento é de segunda a sexta, das 8h às 18h.';
const MENU = 'Digite 1 para agendar, 2 para falar com o financeiro.';

// ── os sinais ───────────────────────────────────────────────────────────────────────────────────────────────────────

test('resposta automática de conta comercial, menu e «sou o assistente virtual» têm cara de automática', () => {
  for (const t of [AUTO1, AUTO2, MENU, 'Olá, sou a Júlia, assistente virtual da Clínica Vida', 'Em que posso ajudar?', 'Sou um robô e não consigo ajudar nisso', 'Estamos fora do horário de atendimento']) {
    assert.equal(contarSinais([fala(t, 5)], agora).automaticas, 1, t);
  }
});

test('o que o paciente de verdade escreve NÃO tem cara de automática (inclusive perguntar o horário de atendimento)', () => {
  for (const t of [
    'Bom dia, qual o horário de atendimento de vocês?',
    'quero marcar uma consulta',
    'obrigado!',
    'Vocês atendem sábado?',
    'oi',
    'estou com dor na coluna há 2 meses',
    'não estou disponível de manhã', // dizer a própria agenda ao marcar é normal
    'no momento não posso atender o telefone',
    'como posso ajudar meu pai a chegar aí?', // «como posso ajudar» no meio da frase
    'sou uma iara moradora do centro', // «sou uma ia» dentro de outra palavra
    'sou um botânico, qual o valor da consulta?',
  ]) {
    assert.equal(contarSinais([fala(t, 5)], agora).automaticas, 0, t);
  }
});

test('a mesma mensagem 3 vezes em 30 minutos é repetição; 3 vezes em horas diferentes, ou 2 vezes, não é', () => {
  const m = 'Quero saber o valor da consulta';
  assert.equal(contarSinais([fala(m, 20), fala(m, 12), fala(m, 3)], agora).repetida, true);
  assert.equal(contarSinais([fala(m, 200), fala(m, 120), fala(m, 3)], agora).repetida, false);
  assert.equal(contarSinais([fala(m, 12), fala(m, 3)], agora).repetida, false);
  // fala curta nunca conta como repetição
  assert.equal(contarSinais([fala('oi?', 20), fala('oi?', 12), fala('oi?', 3)], agora).repetida, false);
  // «oi, tudo?» tem 9 caracteres mas 6 letras: continua sendo fala curta
  assert.equal(contarSinais([fala('oi, tudo?', 20), fala('oi, tudo?', 12), fala('oi, tudo?', 3)], agora).repetida, false);
});

test('a entrega dupla do webhook (mesma fala com poucos segundos de diferença) conta UMA vez', () => {
  const dupla = [{ texto: AUTO1, em: new Date(agora.getTime() - 60_000) }, { texto: AUTO1, em: new Date(agora.getTime() - 55_000) }];
  assert.equal(contarSinais(dupla, agora).automaticas, 1);
});

test('só vale o que está nos últimos 3 dias', () => {
  const velha = { texto: AUTO1, em: new Date(agora.getTime() - 4 * 86_400_000) };
  assert.equal(contarSinais([velha, fala(AUTO2, 5)], agora).automaticas, 1);
});

// ── a decisão ───────────────────────────────────────────────────────────────────────────────────────────────────────

test('2 mensagens automáticas calam; a automática da própria conta comercial, UMA vez só, não cala', () => {
  assert.equal(decidirRobo(contarSinais([fala(AUTO1, 30), fala(AUTO2, 5)], agora)).calar, true);
  assert.equal(decidirRobo(contarSinais([fala(MENU, 30), fala(AUTO1, 5)], agora)).calar, true);
  assert.equal(decidirRobo(contarSinais([fala(AUTO1, 5)], agora)).calar, false);
});

test('PACIENTE DE VERDADE que manda a mesma frase duas, três ou quatro vezes NÃO é calado (repetição sozinha nunca cala)', () => {
  const m = 'Quero marcar minha consulta para amanhã de manhã';
  assert.equal(decidirRobo(contarSinais([fala(m, 6), fala(m, 3)], agora)).calar, false, 'duas vezes');
  assert.equal(decidirRobo(contarSinais([fala(m, 20), fala(m, 12), fala(m, 3)], agora)).calar, false, 'três vezes em 30 min');
  assert.equal(decidirRobo(contarSinais([fala(m, 25), fala(m, 18), fala(m, 11), fala(m, 3)], agora)).calar, false, 'quatro vezes em 30 min');
  // e a mesma frase com um «oi» e um «obrigado» no meio também não
  assert.equal(decidirRobo(contarSinais([fala('oi', 40), fala(m, 20), fala('obrigado', 15), fala(m, 12), fala(m, 3)], agora)).calar, false);
});

test('robô que se apresenta com nome acentuado («Sou a Letícia, atendente virtual») conta', () => {
  assert.equal(contarSinais([fala('Sou a Letícia, atendente virtual', 5)], agora).automaticas, 1);
  assert.equal(contarSinais([fala('Olá! Em que posso ajudar?', 5)], agora).automaticas, 1);
});

test('menu com opções, vírgula antes e nome composto contam; «ajudar» no meio da frase não', () => {
  for (const t of [
    'Olá, em que posso ajudar? 1 - Agendar 2 - Valores',
    'Olá! Em que posso ajudar?\n1 - Agendar\n2 - Valores',
    'Como posso ajudar você hoje?',
    'Olá, sou a Maria Clara, assistente virtual',
  ]) {
    assert.equal(contarSinais([fala(t, 5)], agora).automaticas, 1, t);
  }
  assert.equal(contarSinais([fala('como posso ajudar meu pai a chegar aí?', 5)], agora).automaticas, 0);
});

test('a fala que está chegando precisa ter o sinal: quem teve 2 automáticas na segunda e escreve normal na quinta é respondido', () => {
  const segunda = [fala(AUTO1, 3 * 24 * 60 - 60), fala(MENU, 3 * 24 * 60 - 30)];
  const quinta = [...segunda, fala('Bom dia, quero marcar uma consulta', 2)];
  assert.equal(decidirRobo(contarSinais(quinta, agora)).calar, false);
  // e o mesmo histórico com uma automática chegando agora cala
  assert.equal(decidirRobo(contarSinais([...segunda, fala(AUTO2, 2)], agora)).calar, true);
});

test('repetição 3 vezes MAIS uma mensagem com cara de automática cala', () => {
  const m = 'Em breve retornaremos o seu contato assim que possível';
  const msgs = [fala(m, 20), fala(m, 12), fala(m, 3)];
  // a própria repetida já tem cara de automática (3 mensagens) — cala pelas duas razões
  assert.equal(decidirRobo(contarSinais(msgs, agora)).calar, true);
  const x = 'Pode me mandar o endereço completo da clínica por favor';
  const mista = [fala(AUTO1, 25), fala(x, 20), fala(x, 12), fala(x, 3)];
  const s = contarSinais(mista, agora);
  assert.equal(s.repetida, true);
  assert.equal(s.automaticas, 1);
  assert.equal(decidirRobo(s).calar, true);
});

test('a automática tem de estar PERTO da repetição: uma colada há 2 dias não cala quem repete a pergunta com pressa', () => {
  const x = 'Quero saber o valor da consulta';
  const velha = [fala(AUTO1, 2 * 24 * 60), fala(x, 10), fala(x, 6), fala(x, 2)];
  const s = contarSinais(velha, agora);
  assert.equal(s.repetida, true);
  assert.equal(s.automaticas, 1);
  assert.equal(decidirRobo(s).calar, false);
});

test('PACIENTE que pergunta «isso é mensagem automática?» e pede uma pessoa 3 vezes NÃO é calado («mensagem automática» saiu da regra)', () => {
  const pede = 'Quero falar com uma pessoa de verdade';
  const msgs = [fala('Isso é mensagem automática?', 22), fala(pede, 20), fala('é resposta automática isso?', 15), fala(pede, 12), fala(pede, 3)];
  const s = contarSinais(msgs, agora);
  assert.equal(s.automaticas, 0);
  assert.equal(s.repetida, true); // repetiu 3 vezes, mas nada nele tem cara de automática
  assert.equal(decidirRobo(s).calar, false);
});

test('PACIENTE que reclama duas vezes da «assistente virtual de vocês» NÃO é calado («assistente virtual de/da/do» saiu da regra)', () => {
  const msgs = [fala('A assistente virtual de vocês não entende nada', 30), fala('Cansei dessa atendente virtual da clínica, quero uma pessoa', 3)];
  const s = contarSinais(msgs, agora);
  assert.equal(s.automaticas, 0);
  assert.equal(decidirRobo(s).calar, false);
  // quem SE DIZ assistente virtual, na primeira pessoa, continua valendo
  assert.equal(contarSinais([fala('Olá, sou a Ana, assistente virtual da clínica', 5)], agora).automaticas, 1);
});

test('REPETIÇÃO de ontem não cala: 3 vezes ontem, 1 automática hoje, e a mesma frase UMA vez hoje, é respondida', () => {
  const x = 'Quero saber o valor da consulta de coluna';
  const ontem = 20 * 60; // há 20 horas
  // hoje: uma automática da conta comercial e a mesma frase, UMA vez
  const msgs = [fala(x, ontem + 4), fala(x, ontem + 2), fala(x, ontem), fala(AUTO1, 10), fala(x, 2)];
  const s = contarSinais(msgs, agora);
  assert.equal(s.repetida, false, 'a de agora só aparece uma vez nos últimos 30 minutos');
  assert.equal(s.repeticaoComAutomatica, false);
  assert.equal(decidirRobo(s).calar, false);
});

test('REPETIÇÃO só vale nos 30 minutos da mensagem de agora: a automática de 40 minutos atrás não conta', () => {
  const x = 'Pode me mandar o endereço completo da clínica';
  const s = contarSinais([fala(AUTO1, 40), fala(x, 20), fala(x, 12), fala(x, 3)], agora);
  assert.equal(s.repetida, true);
  assert.equal(s.repeticaoComAutomatica, false);
  assert.equal(decidirRobo(s).calar, false);
});

test('LIMITE DECLARADO: conta comercial com mensagem de ausência que repete a frase 3 vezes em 30 minutos É calada nessa mensagem; a seguinte, diferente, é respondida', () => {
  const x = 'Preciso remarcar minha consulta de coluna';
  const ausencia = 'Estamos fora do horário de atendimento, retornaremos assim que possível.';
  const calada = contarSinais([fala(x, 25), fala(ausencia, 24), fala(x, 12), fala(x, 3)], agora);
  assert.equal(decidirRobo(calada).calar, true);
  const seguinte = contarSinais([fala(x, 25), fala(ausencia, 24), fala(x, 12), fala(x, 3), fala('Pode ser quinta à tarde?', 1)], agora);
  assert.equal(decidirRobo(seguinte).calar, false);
});

test('o motivo vai na nota do cartão, com o que a equipe faz', () => {
  const n = notaDoRobo('2 mensagens com cara de resposta automática');
  assert.ok(n.includes('parou de responder'));
  assert.ok(n.includes('responda você mesmo'));
});

test('as frases da regra: a MESMA fonte serve ao JS e ao SQL (sem \\b nem lookahead, que o Postgres lê diferente)', () => {
  assert.ok(!CARA_DE_AUTOMATICA_FONTE.includes('\\b'));
  assert.ok(!CARA_DE_AUTOMATICA_FONTE.includes('(?'));
  new RegExp(CARA_DE_AUTOMATICA_FONTE, 'i');
});

// ── a porta ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('chave DESLIGADA: a porta não lê nada e devolve null (a Sofia responde como sempre)', async () => {
  _esquecerOBancoParaTeste();
  let leu = false;
  const r = await portaRoboDoOutroLado(
    { unit, leadId: 1 },
    {
      estado: estadoDoRobo('doutor-hernia-balsas', ''),
      ler: async () => {
        leu = true;
        return [fala(AUTO1, 10), fala(AUTO2, 5)];
      },
    },
  );
  assert.equal(r, null);
  assert.equal(leu, false);
});

test('SECO: decide «calar», não deixa nota e não cala (quem cala é o estado ligado)', async () => {
  let anotou = 0;
  const r = await portaRoboDoOutroLado(
    { unit, leadId: 1 },
    { estado: 'seco', agora: () => agora, ler: async () => [fala(AUTO1, 10), fala(AUTO2, 5)], anotar: async () => { anotou++; return true; } },
  );
  assert.equal(r?.estado, 'seco');
  assert.equal(r?.decisao.calar, true);
  assert.equal(r?.anotou, false);
  assert.equal(anotou, 0);
});

test('LIGADA: cala e deixa a nota uma vez; o mesmo cartão volta e cala de novo (não volta sozinha)', async () => {
  const notas: string[] = [];
  const deps = { estado: 'ligado' as const, agora: () => agora, ler: async () => [fala(AUTO1, 30), fala(MENU, 10), fala(AUTO2, 1)], anotar: async (_u: Unit, _l: number, t: string) => { notas.push(t); return notas.length === 1; } };
  const a = await portaRoboDoOutroLado({ unit, leadId: 1 }, deps);
  const b = await portaRoboDoOutroLado({ unit, leadId: 1 }, deps);
  assert.equal(a?.decisao.calar, true);
  assert.equal(b?.decisao.calar, true);
  assert.equal(a?.anotou, true);
  assert.equal(b?.anotou, false); // a nota do dia já saiu (o dedupe de verdade é o card_alert)
});

test('LIGADA com paciente de verdade repetindo a frase: a porta devolve «não cala»', async () => {
  const m = 'Quero marcar uma avaliação para esta semana';
  const r = await portaRoboDoOutroLado({ unit, leadId: 1 }, { estado: 'ligado', agora: () => agora, ler: async () => [fala(m, 20), fala(m, 10), fala(m, 2)] });
  assert.equal(r?.decisao.calar, false);
});

test('banco ou nota que falham: nunca lança e a Sofia responde', async () => {
  const quebrado = await portaRoboDoOutroLado({ unit, leadId: 1 }, { estado: 'ligado', ler: async () => { throw new Error('banco fora'); } });
  assert.equal(quebrado, null);
  const semNota = await portaRoboDoOutroLado(
    { unit, leadId: 1 },
    { estado: 'ligado', agora: () => agora, ler: async () => [fala(AUTO1, 10), fala(AUTO2, 5)], anotar: async () => { throw new Error('kommo fora'); } },
  );
  assert.equal(semNota?.decisao.calar, true); // continua calada mesmo sem a nota
  assert.equal(semNota?.anotou, false);
});

// ── a chave ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('chave: nasce DESLIGADA, a lista do .env liga, a tela põe em seco; catálogo sem problema', () => {
  _esquecerOBancoParaTeste();
  assert.equal(estadoDoRobo('doutor-hernia-balsas', ''), 'desligado');
  assert.equal(estadoDoRobo('doutor-hernia-balsas', 'doutor-hernia-balsas'), 'ligado');
  _semearParaTeste([{ slug: 'doutor-hernia-olimpia', automacao: 'calar-robo-do-outro-lado', estado: 'seco' }]);
  assert.equal(estadoDoRobo('doutor-hernia-olimpia', ''), 'seco');
  _esquecerOBancoParaTeste();
  const a = AUTOMACOES.find((x) => x.id === 'calar-robo-do-outro-lado');
  assert.ok(a);
  assert.equal(a.chave, 'CALAR_ROBO_DO_OUTRO_LADO_SLUGS');
  assert.equal(a.temSeco, true);
  assert.equal(a.quandoVazio, 'desligado');
  assert.deepEqual(verificarCatalogo(), []);
});
