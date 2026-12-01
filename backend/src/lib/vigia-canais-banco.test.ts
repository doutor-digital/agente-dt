import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import axios from 'axios';
import { configEvolution, enviarAoGrupo, enviarAvisoDeCanal, instanciasDaResposta, partesLigadas, vigiaDaMetaLigado, type ConfigEvolution } from './vigia-canais-banco.js';

const ENV_OK = {
  VIGIA_CANAIS_EVOLUTION_URL: 'https://evolution.exemplo.com/',
  VIGIA_CANAIS_EVOLUTION_APIKEY: 'chave-falsa-de-teste',
  VIGIA_CANAIS_GRUPO: '120363338386986419@g.us',
} as NodeJS.ProcessEnv;

test('config da Evolution: nada fixo no código; sem URL https ou sem chave = sem Evolution; grupo só com JID @g.us', () => {
  assert.equal(configEvolution({} as NodeJS.ProcessEnv), null);
  assert.equal(configEvolution({ VIGIA_CANAIS_EVOLUTION_URL: 'http://x', VIGIA_CANAIS_EVOLUTION_APIKEY: 'k' } as NodeJS.ProcessEnv), null);
  assert.equal(configEvolution({ VIGIA_CANAIS_EVOLUTION_URL: 'https://x' } as NodeJS.ProcessEnv), null);
  const c = configEvolution(ENV_OK)!;
  assert.equal(c.url, 'https://evolution.exemplo.com');
  assert.equal(c.instancia, 'Suzanne - Relatorios');
  assert.equal(c.grupo, '120363338386986419@g.us');
  assert.equal(configEvolution({ ...ENV_OK, VIGIA_CANAIS_GRUPO: '5563999999999' } as NodeJS.ProcessEnv)!.grupo, null, 'número de pessoa não é grupo');
  assert.equal(configEvolution({ ...ENV_OK, VIGIA_CANAIS_GRUPO: '' } as NodeJS.ProcessEnv)!.grupo, null);
  assert.deepEqual([...configEvolution({ ...ENV_OK, VIGIA_CANAIS_EVOLUTION_IGNORAR: 'a, b' } as NodeJS.ProcessEnv)!.ignorar], ['a', 'b']);
});

test('o código não tem grupo, número, URL nem chave fixos', () => {
  for (const arq of ['vigia-canais.ts', 'vigia-canais-banco.ts']) {
    const fonte = readFileSync(new URL(`./${arq}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(fonte, /@g\.us['"`]/, `${arq}: sem JID de grupo`);
    assert.doesNotMatch(fonte, /1203633\d+/, `${arq}: sem JID de grupo`);
    assert.doesNotMatch(fonte, /evolution\.doutordigital/i, `${arq}: sem URL da Evolution`);
    assert.doesNotMatch(fonte, /opsAlert|ALERT_RELAY|alertrelay/, `${arq}: sem relay de e-mail`);
    assert.doesNotMatch(fonte, /\bchat\s*:/, `${arq}: sem chat próprio no Telegram`);
  }
});

test('partes: padrão as três; VIGIA_CANAIS_DESLIGADO=1 desliga tudo; VIGIA_CANAIS_PARTES escolhe', () => {
  assert.deepEqual([...partesLigadas({} as NodeJS.ProcessEnv)].sort(), ['evolution', 'meta', 'silencio']);
  assert.equal(partesLigadas({ VIGIA_CANAIS_DESLIGADO: '1' } as NodeJS.ProcessEnv).size, 0);
  assert.deepEqual([...partesLigadas({ VIGIA_CANAIS_PARTES: 'silencio' } as NodeJS.ProcessEnv)], ['silencio']);
  assert.equal(vigiaDaMetaLigado({ VIGIA_CANAIS_PARTES: 'silencio' } as NodeJS.ProcessEnv), false);
  assert.equal(vigiaDaMetaLigado({} as NodeJS.ProcessEnv), true);
});

function dep(grupo: 'ok' | 'recusado' | 'incerto', telegramOk = true) {
  const chamadas = { grupo: 0, telegram: 0 };
  return {
    chamadas,
    deps: {
      cfg: configEvolution(ENV_OK) as ConfigEvolution,
      grupo: (async () => (chamadas.grupo++, grupo)) as typeof enviarAoGrupo,
      telegram: async () => (chamadas.telegram++, telegramOk),
    },
  };
}

test('envio: grupo configurado e aceito = sai SÓ no grupo', async () => {
  const { chamadas, deps } = dep('ok');
  assert.equal(await enviarAvisoDeCanal('x', { daInstanciaDoAviso: false }, deps), 'grupo');
  assert.deepEqual(chamadas, { grupo: 1, telegram: 0 });
});

test('envio: grupo recusou ou ficou incerto = cai no Telegram do João', async () => {
  for (const r of ['recusado', 'incerto'] as const) {
    const { chamadas, deps } = dep(r);
    assert.equal(await enviarAvisoDeCanal('x', { daInstanciaDoAviso: false }, deps), 'telegram');
    assert.deepEqual(chamadas, { grupo: 1, telegram: 1 });
  }
});

test('envio: problema da própria instância que entrega o aviso NUNCA tenta o grupo (vai pelo Telegram)', async () => {
  const { chamadas, deps } = dep('ok');
  assert.equal(await enviarAvisoDeCanal('x', { daInstanciaDoAviso: true }, deps), 'telegram');
  assert.deepEqual(chamadas, { grupo: 0, telegram: 1 });
});

test('envio: sem grupo configurado = só Telegram (comportamento de hoje); nenhum dos dois = null', async () => {
  const a = dep('ok');
  assert.equal(await enviarAvisoDeCanal('x', { daInstanciaDoAviso: false }, { ...a.deps, cfg: null }), 'telegram');
  assert.equal(a.chamadas.grupo, 0);
  const b = dep('ok');
  const semGrupo = configEvolution({ ...ENV_OK, VIGIA_CANAIS_GRUPO: '' } as NodeJS.ProcessEnv);
  assert.equal(await enviarAvisoDeCanal('x', { daInstanciaDoAviso: false }, { ...b.deps, cfg: semGrupo }), 'telegram');
  assert.equal(b.chamadas.grupo, 0);
  const c = dep('recusado', false);
  assert.equal(await enviarAvisoDeCanal('x', { daInstanciaDoAviso: false }, c.deps), null);
});

test('o POST ao grupo vai na instância certa (nome com espaço codificado), com a chave no cabeçalho e o JID do grupo', async () => {
  const visto: Array<{ url: string; corpo: unknown; headers: Record<string, string> }> = [];
  const post = (async (url: string, corpo: unknown, cfg: { headers: Record<string, string> }) => (visto.push({ url, corpo, headers: cfg.headers }), { data: {} })) as unknown as typeof axios.post;
  const cfg = configEvolution(ENV_OK) as ConfigEvolution & { grupo: string };
  assert.equal(await enviarAoGrupo('🔴 teste', cfg, { post }), 'ok');
  assert.equal(visto[0].url, 'https://evolution.exemplo.com/message/sendText/Suzanne%20-%20Relatorios');
  assert.deepEqual(visto[0].corpo, { number: '120363338386986419@g.us', text: '🔴 teste' });
  assert.equal(visto[0].headers.apikey, 'chave-falsa-de-teste');
});

test('instâncias da Evolution: lê estado e horários e NUNCA carrega token/apikey da instância', () => {
  const lidas = instanciasDaResposta([
    { name: 'alertas2', connectionStatus: 'connecting', disconnectionAt: '2026-10-13T18:41:07.720Z', disconnectionReasonCode: 401, updatedAt: '2026-11-12T12:33:33.232Z', token: 'SEGREDO', apikey: 'SEGREDO2' },
    { name: 'analista-dt', connectionStatus: 'open', disconnectionAt: null, disconnectionReasonCode: null, updatedAt: '2026-12-01T11:11:37.875Z' },
    { sem: 'nome' },
  ]);
  assert.equal(lidas.length, 2);
  assert.equal(lidas[0].estado, 'connecting');
  assert.equal(lidas[0].codigo, 401);
  assert.equal(lidas[0].caiuEm?.toISOString(), '2026-10-13T18:41:07.720Z');
  assert.equal(lidas[1].codigo, null);
  assert.doesNotMatch(JSON.stringify(lidas), /SEGREDO/);
  assert.deepEqual(instanciasDaResposta({ erro: 'x' }), []);
});

test('o aviso diário antigo de qualidade só cala quando o vigia dos canais lê o mesmo número', () => {
  const fonte = readFileSync(new URL('./qualidade-numero-worker.ts', import.meta.url), 'utf8');
  assert.match(fonte, /piorou\(null, agora\) && !vigiaDaMetaLigado\(\)/);
});

test('toda leitura do execution_traces pelo vigia dos canais filtra mensagem RECEBIDA e só as origens vigiadas', () => {
  const fonte = readFileSync(new URL('./vigia-canais-banco.ts', import.meta.url), 'utf8');
  const consultas = fonte.match(/FROM execution_traces e/g) ?? [];
  assert.equal(consultas.length, 2);
  assert.equal((fonte.match(/'type' = 'incoming'/g) ?? []).length, consultas.length);
  assert.equal((fonte.match(/'origin' = ANY\(/g) ?? []).length, consultas.length);
});
