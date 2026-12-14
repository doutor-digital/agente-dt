/**
 * Tela «Números»: os quatro estados (online, parado, desconectado, sem leitura — nunca se chuta «online»), a leitura da Evolution e do Kapso, os links
 * (sem id fixo no código) e a montagem com portas falsas. Todo número, id e endereço aqui é INVENTADO (o repositório é público).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ??= 'postgresql://falso:falso@127.0.0.1:1/falso';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';

const N = await import('./numeros-conectados.js');
import type { PortasDaTela, CaixaDaTela } from './numeros-conectados.js';

const H = 3_600_000;
const TZ = 'America/Sao_Paulo';
// quinta-feira 10/12/2026, 15:20 em São Paulo
const AGORA = Date.UTC(2026, 11, 10, 18, 20);
const horaCheia = (ms: number) => Math.floor(ms / H) * H;
const serieCom = (...horas: number[]) => new Map<number, number>(horas.map((h) => [horaCheia(h), 3]));
const conectado = { ok: true } as const;

test('ONLINE: conectado com mensagem de paciente nas últimas 24 h; a linha diz há quanto tempo (granularidade de HORA)', () => {
  const d = N.decidirNumero({ conexao: conectado, serie: serieCom(AGORA - 2 * H), agora: AGORA, tz: TZ });
  assert.equal(d.estado, 'online');
  assert.equal(d.detalhe, 'última mensagem há 2 h');
  assert.equal(N.decidirNumero({ conexao: conectado, serie: serieCom(AGORA - 10 * 60_000), agora: AGORA, tz: TZ }).detalhe, 'última mensagem há menos de 1 h');
  assert.equal(N.decidirNumero({ conexao: conectado, serie: serieCom(AGORA - 20 * H), agora: AGORA, tz: TZ }).estado, 'online');
});

test('PARADO: conectado, mas sem paciente há mais de 24 h; «desde DD/MM, HHh» no fuso da unidade; sem mensagem nenhuma na série = «mais de 30 dias»', () => {
  // 07/12/2026 15h em São Paulo = 18h UTC
  const antiga = Date.UTC(2026, 11, 7, 18, 0);
  const d = N.decidirNumero({ conexao: conectado, serie: serieCom(antiga), agora: AGORA, tz: TZ });
  assert.equal(d.estado, 'parado');
  assert.equal(d.detalhe, 'desde 07/12, 15h');
  // o mesmo instante lido no fuso de Manaus (UTC-4) é 14h: o fuso é o da unidade, não o do servidor
  assert.equal(N.decidirNumero({ conexao: conectado, serie: serieCom(antiga), agora: AGORA, tz: 'America/Manaus' }).detalhe, 'desde 07/12, 14h');
  assert.equal(N.decidirNumero({ conexao: conectado, serie: serieCom(AGORA - 30 * H), agora: AGORA, tz: TZ }).estado, 'parado');
  const vazia = N.decidirNumero({ conexao: conectado, serie: new Map([[horaCheia(AGORA - 5 * H), 0]]), agora: AGORA, tz: TZ });
  assert.equal(vazia.estado, 'parado');
  assert.match(vazia.detalhe, /mais de 30 dias/);
});

test('DESCONECTADO: o Kapso diferente de CONNECTED, o recebimento desligado e a Evolution diferente de open; as mensagens nem são lidas', () => {
  const kapso = (status: string | null, recebimentoLigado: boolean | null) => N.conexaoDoKapso({ id: 'x', status, recebimentoLigado });
  assert.deepEqual(kapso('CONNECTED', true), { ok: true });
  assert.deepEqual(kapso('CONNECTED', null), { ok: true });
  assert.deepEqual(kapso('DISCONNECTED', true), { ok: false, porque: 'Kapso: DISCONNECTED' });
  assert.deepEqual(kapso(null, true), { ok: false, porque: 'Kapso: sem status' });
  assert.deepEqual(kapso('CONNECTED', false), { ok: false, porque: 'Kapso: recebimento desligado' });
  assert.deepEqual(N.conexaoDaEvolution({ estado: 'open', id: null, telefone: null }), { ok: true });
  assert.deepEqual(N.conexaoDaEvolution({ estado: 'close', id: null, telefone: null }), { ok: false, porque: 'Evolution: close' });
  assert.deepEqual(N.conexaoDaEvolution({ estado: 'connecting', id: null, telefone: null }), { ok: false, porque: 'Evolution: connecting' });
  // texto estranho vindo da API não vai para a tela
  assert.deepEqual(N.conexaoDaEvolution({ estado: '<b>x</b> \n outro', id: null, telefone: null }), { ok: false, porque: 'Evolution: desconhecido' });
  const d = N.decidirNumero({ conexao: { ok: false, porque: 'Kapso: DISCONNECTED' }, serie: serieCom(AGORA - H), agora: AGORA, tz: TZ });
  assert.deepEqual(d, { estado: 'desconectado', detalhe: 'Kapso: DISCONNECTED' });
});

test('SEM LEITURA: API fora, sem chave, número fora da lista, ou conectado sem conseguir ler as mensagens — NUNCA «online»', () => {
  assert.deepEqual(N.conexaoDoKapso(undefined), { ok: null, porque: 'o Kapso não listou este número' });
  assert.deepEqual(N.conexaoDaEvolution(undefined), { ok: null, porque: 'a Evolution não listou esta instância' });
  const sem = N.decidirNumero({ conexao: { ok: null, porque: 'não consegui falar com o Kapso' }, serie: serieCom(AGORA - H), agora: AGORA, tz: TZ });
  assert.equal(sem.estado, 'sem-leitura');
  // conectado, mas a série do Chatwoot não veio: não dá para dizer «online» (nem «parado»)
  const semSerie = N.decidirNumero({ conexao: conectado, serie: null, agora: AGORA, tz: TZ });
  assert.equal(semSerie.estado, 'sem-leitura');
  assert.match(semSerie.detalhe, /conectado/);
});

test('telefone: «+55 DDD número» vira «94 1111-0000» (inventado); 8 e 9 dígitos; fora do padrão não inventa', () => {
  assert.equal(N.formatarTelefone('+559411110000'), '94 1111-0000');
  assert.equal(N.formatarTelefone('5594911110000'), '94 91111-0000');
  assert.equal(N.formatarTelefone('94 2222 0000'), '94 2222-0000');
  assert.equal(N.formatarTelefone(''), null);
  assert.equal(N.formatarTelefone(null), null);
  assert.equal(N.formatarTelefone('123'), null);
  // número de outro país não é lido como DDD brasileiro
  assert.equal(N.formatarTelefone('+1 415 555 0000'), '+1 415 555 0000');
  assert.equal(N.formatarTelefone('+55 94 1111-0000'), '94 1111-0000');
});

test('links: Kapso = a página «phone_numbers» do projeto da VARIÁVEL (sem ela, a página inicial); Evolution = manager/instance/<id>/dashboard; nada fixo, nada http, nada com lixo', () => {
  assert.equal(N.linkDoKapso('projeto-falso-123'), 'https://app.kapso.ai/projects/projeto-falso-123/phone_numbers');
  assert.equal(N.linkDoKapso(undefined), 'https://app.kapso.ai/');
  assert.equal(N.linkDoKapso('x/../../y'), 'https://app.kapso.ai/', 'formato estranho nunca vira caminho');
  assert.equal(N.linkDaEvolution('https://evolution.exemplo.test', 'id-falso-1234'), 'https://evolution.exemplo.test/manager/instance/id-falso-1234/dashboard');
  assert.equal(N.linkDaEvolution('https://evolution.exemplo.test/', null), 'https://evolution.exemplo.test/manager');
  assert.equal(N.linkDaEvolution('http://evolution_api:8080', 'id-falso-1234'), null, 'base interna (http) nunca vira link para o navegador');
  assert.equal(N.linkDaEvolution(null, 'id-falso-1234'), null);
  assert.equal(N.linkDaEvolution('https://evolution.exemplo.test', '../x'), 'https://evolution.exemplo.test/manager');
});

test('Evolution: a configuração vem do ambiente (o vigia de canais, ou a chave global do aviso); sem ela = null; a base PÚBLICA dos links é https', () => {
  assert.equal(N.configDaEvolution({}), null);
  const vigia = N.configDaEvolution({ VIGIA_CANAIS_EVOLUTION_URL: 'https://evo.exemplo.test/', VIGIA_CANAIS_EVOLUTION_APIKEY: 'chave-falsa' });
  assert.deepEqual(vigia, { base: 'https://evo.exemplo.test', chave: 'chave-falsa', publica: 'https://evo.exemplo.test' });
  const aviso = N.configDaEvolution({ EVOLUTION_ALERT_URL: 'http://interna:8080/message/sendText/inst-falsa', EVOLUTION_ALERT_HEADER: 'apikey', EVOLUTION_ALERT_VALUE: 'chave-falsa', MCP_EVOLUTION_URL: 'https://publica.exemplo.test/' });
  assert.deepEqual(aviso, { base: 'http://interna:8080', chave: 'chave-falsa', publica: 'https://publica.exemplo.test' });
  // o cabeçalho do aviso que NÃO é apikey não é uma chave global de leitura
  assert.equal(N.configDaEvolution({ EVOLUTION_ALERT_URL: 'http://interna:8080/message/sendText/i', EVOLUTION_ALERT_HEADER: 'authorization', EVOLUTION_ALERT_VALUE: 'x' }), null);
  assert.equal(N.configDaEvolution({ EVOLUTION_ALERT_URL: 'http://interna:8080/message/sendText/i', EVOLUTION_ALERT_HEADER: 'apikey', EVOLUTION_ALERT_VALUE: 'x' })!.publica, null, 'sem URL pública https, sem link');
  assert.equal(N.configDaEvolution({ EVOLUTION_ALERT_URL: 'http://interna:8080/message/sendText/i', EVOLUTION_ALERT_HEADER: 'apikey', EVOLUTION_ALERT_VALUE: 'x', MCP_EVOLUTION_URL: 'http://interna:8080' })!.publica, null);
});

test('Evolution: fetchInstances → estado, id e telefone por instância; lê só com GET e a chave no cabeçalho; falha, lista vazia e HTTP ruim = null (sem leitura), nunca «conectado»', async () => {
  const corpo = [
    { name: 'inst-a', id: 'id-falso-aaaa', connectionStatus: 'open', ownerJid: '5511911110000@s.whatsapp.net', token: 'nao-deve-sair' },
    { name: 'inst-b', id: 'id-falso-bbbb', connectionStatus: 'close' },
    { id: 'sem-nome' },
  ];
  const m = N.instanciasDaEvolution(corpo);
  assert.deepEqual([...m.keys()], ['inst-a', 'inst-b']);
  assert.deepEqual(m.get('inst-a'), { estado: 'open', id: 'id-falso-aaaa', telefone: '5511911110000' });
  assert.ok(!JSON.stringify([...m.values()]).includes('nao-deve-sair'), 'o token da instância nunca é guardado');
  assert.equal(N.instanciasDaEvolution({ erro: 1 }).size, 0);

  const pedidos: Array<{ url: string; init?: RequestInit }> = [];
  const f = (corpoDaResposta: unknown, status = 200) => (async (url: string | URL | Request, init?: RequestInit) => { pedidos.push({ url: String(url), init }); return new Response(JSON.stringify(corpoDaResposta), { status }); }) as typeof fetch;
  const ok = await N.lerEvolution({ base: 'https://evo.exemplo.test', chave: 'chave-falsa' }, f(corpo));
  assert.equal(ok!.get('inst-a')!.estado, 'open');
  assert.equal(pedidos[0]!.url, 'https://evo.exemplo.test/instance/fetchInstances');
  assert.equal(pedidos[0]!.init?.method ?? 'GET', 'GET');
  assert.equal((pedidos[0]!.init!.headers as Record<string, string>).apikey, 'chave-falsa');
  assert.equal(await N.lerEvolution({ base: 'https://evo.exemplo.test', chave: 'x' }, f([])), null, 'lista vazia = leitura que falhou');
  assert.equal(await N.lerEvolution({ base: 'https://evo.exemplo.test', chave: 'x' }, f({}, 401)), null);
  assert.equal(await N.lerEvolution({ base: 'https://evo.exemplo.test', chave: 'x' }, (async () => { throw new Error('rede'); }) as typeof fetch), null);
});

test('Chatwoot: a lista de caixas dá nome e telefone por id; lixo é ignorado', () => {
  const m = N.inboxesDaResposta({ payload: [{ id: 7, name: 'WhatsApp teste', phone_number: '+559411110000' }, { id: 'x', name: 'lixo' }, { id: 8, name: 'Sem número' }] });
  assert.deepEqual([...m.keys()], [7, 8]);
  assert.deepEqual(m.get(7), { nome: 'WhatsApp teste', telefone: '+559411110000' });
  assert.equal(m.get(8)!.telefone, null);
  assert.equal(N.inboxesDaResposta(null).size, 0);
});

// ── a montagem inteira, com portas falsas ───────────────────────────────────────────────────────────────────────
const CAIXAS: CaixaDaTela[] = [
  { caixa: 10, slug: 'unidade-falsa', tipo: 'cloud', instancia: null, numeroKapso: 'kapso-1' },
  { caixa: 2, slug: 'unidade-falsa', tipo: 'evolution', instancia: 'inst-a', numeroKapso: null },
  { caixa: 3, slug: 'unidade-falsa', tipo: 'cloud', instancia: null, numeroKapso: 'kapso-2' },
  { caixa: 4, slug: 'unidade-falsa', tipo: 'evolution', instancia: 'inst-b', numeroKapso: null },
];

function portas(o: Partial<PortasDaTela> = {}): PortasDaTela & { lidas: number[] } {
  const lidas: number[] = [];
  return {
    lidas,
    agora: () => AGORA,
    caixas: () => CAIXAS,
    inboxes: async () => new Map([[10, { nome: 'WhatsApp anúncios', telefone: '+559411110000' }], [2, { nome: 'WhatsApp da unidade', telefone: '+559422220000' }], [3, { nome: 'WhatsApp oficial (antigo)', telefone: '+559422220000' }]]),
    kapso: async () => new Map([['kapso-1', { id: 'kapso-1', status: 'CONNECTED', recebimentoLigado: true }], ['kapso-2', { id: 'kapso-2', status: 'CONNECTED', recebimentoLigado: true }]]),
    evolution: async () => new Map([['inst-a', { estado: 'open', id: 'id-falso-aaaa', telefone: null }], ['inst-b', { estado: 'close', id: 'id-falso-bbbb', telefone: null }]]),
    serie: async (caixa) => {
      lidas.push(caixa);
      if (caixa === 10) return serieCom(AGORA - 2 * H);
      if (caixa === 2) return serieCom(AGORA - 5 * 60_000);
      return serieCom(Date.UTC(2026, 11, 7, 18, 0));
    },
    unidade: async () => ({ nome: 'Cidade Falsa', tz: TZ }),
    linkDoKapso: 'https://app.kapso.ai/projects/projeto-falso-123/phone_numbers',
    evolutionPublica: 'https://evo.exemplo.test',
    ...o,
  };
}

test('a tela inteira: online, parado e desconectado, cada um com número, caixa, tipo e link; ordem = o que pede atenção primeiro; só lê as mensagens de quem está conectado', async () => {
  const p = portas();
  const r = await N.montarTela(p);
  assert.equal(r.unidades.length, 1);
  assert.equal(r.unidades[0]!.nome, 'Cidade Falsa');
  const por = Object.fromEntries(r.unidades[0]!.numeros.map((n) => [n.caixa, n]));
  assert.deepEqual(r.unidades[0]!.numeros.map((n) => n.caixa), [4, 10, 2, 3], 'desconectado, depois online (mais nova primeiro), por último o parado');
  assert.equal(por[10]!.estado, 'online');
  assert.equal(por[10]!.oficial, true);
  assert.equal(por[10]!.numero, '94 1111-0000');
  assert.equal(por[10]!.nomeDaCaixa, 'WhatsApp anúncios');
  assert.equal(por[10]!.link, 'https://app.kapso.ai/projects/projeto-falso-123/phone_numbers');
  assert.equal(por[2]!.estado, 'online');
  assert.equal(por[2]!.oficial, false);
  assert.equal(por[2]!.detalhe, 'última mensagem há menos de 1 h');
  assert.equal(por[2]!.link, 'https://evo.exemplo.test/manager/instance/id-falso-aaaa/dashboard');
  assert.equal(por[3]!.estado, 'parado');
  assert.equal(por[3]!.detalhe, 'desde 07/12, 15h');
  assert.equal(por[4]!.estado, 'desconectado');
  assert.equal(por[4]!.detalhe, 'Evolution: close');
  assert.equal(por[4]!.numero, null, 'sem número de ninguém: a tela não inventa');
  assert.equal(por[4]!.nomeDaCaixa, 'Caixa 4');
  assert.deepEqual(p.lidas.sort((a, b) => a - b), [2, 3, 10], 'a caixa desconectada não gasta leitura de mensagens');
  assert.equal(r.lidoEm, new Date(AGORA).toISOString());
});

test('sem leitura: Kapso fora, Evolution sem chave e Chatwoot fora — cada linha diz o porquê e NENHUMA vira «online»; o nome cai em «Caixa N»', async () => {
  const r = await N.montarTela(portas({ kapso: async () => null, evolution: async () => null, inboxes: async () => null }));
  const numeros = r.unidades[0]!.numeros;
  assert.ok(numeros.every((n) => n.estado === 'sem-leitura'), JSON.stringify(numeros.map((n) => n.estado)));
  assert.match(numeros.find((n) => n.caixa === 10)!.detalhe, /Kapso/);
  assert.match(numeros.find((n) => n.caixa === 2)!.detalhe, /Evolution/);
  assert.equal(numeros.find((n) => n.caixa === 10)!.nomeDaCaixa, 'Caixa 10');
  assert.equal(numeros.find((n) => n.caixa === 10)!.numero, null);
  // porta que LANÇA vale o mesmo que porta que devolve null
  const lancou = await N.montarTela(portas({ kapso: async () => { throw new Error('caiu'); }, evolution: async () => { throw new Error('caiu'); }, inboxes: async () => { throw new Error('caiu'); } }));
  assert.ok(lancou.unidades[0]!.numeros.every((n) => n.estado === 'sem-leitura'));
});

test('conectado mas a série do Chatwoot falhou = sem leitura (nunca online); caixa sem número do Kapso ou sem instância = sem leitura com o motivo', async () => {
  const r = await N.montarTela(portas({ serie: async () => { throw new Error('relatório respondeu 500'); } }));
  const por = Object.fromEntries(r.unidades[0]!.numeros.map((n) => [n.caixa, n]));
  assert.equal(por[10]!.estado, 'sem-leitura');
  assert.equal(por[2]!.estado, 'sem-leitura');
  assert.equal(por[4]!.estado, 'desconectado', 'o que já está desconectado continua desconectado');
  const sem = await N.montarTela(portas({ caixas: () => [{ caixa: 10, slug: 'unidade-falsa', tipo: 'cloud', instancia: null, numeroKapso: null }, { caixa: 2, slug: 'unidade-falsa', tipo: 'evolution', instancia: null, numeroKapso: null }] }));
  assert.match(sem.unidades[0]!.numeros.find((n) => n.caixa === 10)!.detalhe, /Kapso cadastrado/);
  assert.match(sem.unidades[0]!.numeros.find((n) => n.caixa === 2)!.detalhe, /instância/);
  // o Kapso responde, mas não lista o número da caixa
  const fora = await N.montarTela(portas({ kapso: async () => new Map([['outro', { id: 'outro', status: 'CONNECTED', recebimentoLigado: true }]]) }));
  assert.equal(fora.unidades[0]!.numeros.find((n) => n.caixa === 10)!.estado, 'sem-leitura');
});

test('só chama o Kapso/Evolution quando há caixa daquele tipo; duas unidades na conta saem em grupos, em ordem alfabética', async () => {
  let kapsoChamado = 0;
  const so = await N.montarTela(portas({ caixas: () => [CAIXAS[1]!], kapso: async () => { kapsoChamado++; return null; } }));
  assert.equal(kapsoChamado, 0);
  assert.equal(so.unidades[0]!.numeros.length, 1);
  const duas = await N.montarTela(portas({ caixas: () => [{ ...CAIXAS[0]!, slug: 'z' }, { ...CAIXAS[1]!, slug: 'a' }], unidade: async (slug) => ({ nome: slug === 'z' ? 'Zeta' : 'Alfa', tz: TZ }) }));
  assert.deepEqual(duas.unidades.map((u) => u.nome), ['Alfa', 'Zeta']);
});

test('uma leitura que não responde no teto vira «sem leitura» (nunca trava a tela nem vira «online»); as unidades são lidas em paralelo', async () => {
  const lenta = new Promise<never>(() => {});
  const r = await N.montarTela(portas({ kapso: () => lenta, evolution: () => lenta, inboxes: () => lenta }), 40);
  assert.ok(r.unidades[0]!.numeros.every((n) => n.estado === 'sem-leitura'));
  // a série que não vem no teto, com o número conectado: também «sem leitura», nunca «online»
  const semSerie = await N.montarTela(portas({ serie: () => lenta }), 40);
  assert.equal(semSerie.unidades[0]!.numeros.find((n) => n.caixa === 10)!.estado, 'sem-leitura');
});
