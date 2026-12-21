/**
 * «Cadastrar e agendar» — a parte que vai para o navegador e as rotas públicas em volta dela: o bloco só entra no `menu.js` com a chave ligada, o `menu.js` inteiro continua parseando, o texto da tela
 * nunca vira HTML, a fonte é a DM Sans do NOSSO servidor (nunca o Google), nada na tela envia mensagem ao paciente, o CORS libera só o Chatwoot e o catálogo de automações aceita a chave nova.
 * (O comportamento da tela no navegador de verdade, com o campo de texto do Chatwoot, é conferido à parte com fotos: este arquivo guarda o que dá para travar sem navegador.)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-de-teste-123';
process.env.OPENAI_API_KEY ??= 'sk-teste-1234567890';

const { cadastrarAgendarJs } = await import('./chatwoot-cadastrar-agendar-ui.js');
const { montarMenuJs } = await import('../controllers/funil.controller.js');
const { corsDoAssistente } = await import('../controllers/assistente.controller.js');
const { corsDoApp } = await import('./chatwoot-app-instalavel.js');
const { CAMINHO_DA_FONTE, fonteDmSansHandler, _bytesDaFonte } = await import('./fonte-dm-sans.js');
const { AUTOMACOES, automacaoPorId, verificarCatalogo } = await import('./automacoes.js');
const { CHAVE_CADASTRAR_AGENDAR, ID_CADASTRAR_AGENDAR } = await import('./chatwoot-cadastrar-agendar.js');

const AGENTE = 'https://agente.exemplo.test';
const ORIGEM = JSON.stringify(AGENTE);
const MARCA = '__cadastrarAgendarDD';

test('sem a chave ligada o bloco não existe; ligada, é um bloco independente dentro do próprio try', () => {
  assert.equal(cadastrarAgendarJs(ORIGEM, false), '');
  const antes = process.env[CHAVE_CADASTRAR_AGENDAR];
  try {
    delete process.env[CHAVE_CADASTRAR_AGENDAR];
    const sem = montarMenuJs(AGENTE);
    assert.ok(!sem.includes(MARCA), 'chave vazia: o menu.js é o de antes');
    assert.doesNotThrow(() => new Function(sem));
    process.env[CHAVE_CADASTRAR_AGENDAR] = 'doutor-hernia-parauapebas';
    const com = montarMenuJs(AGENTE);
    assert.ok(com.includes(MARCA));
    assert.doesNotThrow(() => new Function(com), 'o menu.js inteiro continua parseando (um erro de sintaxe derrubaria o menu todo)');
    assert.ok(com.includes(`;try{\n(function(){\n  if (window.top !== window || window.${MARCA})`), 'bloco independente: dentro do próprio try');
  } finally {
    if (antes === undefined) delete process.env[CHAVE_CADASTRAR_AGENDAR];
    else process.env[CHAVE_CADASTRAR_AGENDAR] = antes;
  }
});

const js = cadastrarAgendarJs(ORIGEM, true);

test('o bloco parseia e a origem do servidor entra uma vez só, como texto', () => {
  assert.doesNotThrow(() => new Function(js));
  assert.ok(!js.includes('__AGENTE__') && !js.includes('__FONTE__') && !js.includes('__CSS__'), 'nenhum marcador sobrou');
  assert.ok(js.includes(`var AGENTE = ${ORIGEM}`));
});

test('a fonte é a DM Sans do nosso servidor: nada de Google Fonts nem de endereço de fora', () => {
  assert.ok(js.includes(`${AGENTE}${CAMINHO_DA_FONTE}`), 'a URL da fonte é a do agente');
  assert.ok(js.includes('DM Sans DD'));
  assert.doesNotMatch(js, /googleapis|gstatic|fonts\.google|@import/i);
  const urls = [...js.matchAll(/https?:\/\/[^\s"'\\)]+/g)].map((m) => m[0]).filter((u) => !u.startsWith(AGENTE) && !u.startsWith('http://www.w3.org'));
  assert.deepEqual(urls, [], 'nenhum endereço externo');
});

test('o texto que vem do servidor entra por textContent: a tela nunca monta HTML', () => {
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/);
  assert.match(js, /textContent/);
});

test('só fala com as 4 rotas do agendamento, por UM fetch, sempre com o login em cabeçalhos próprios', () => {
  assert.equal((js.match(/\bfetch\(/g) ?? []).length, 1, 'um único ponto de saída para a rede');
  const rotas = new Set([...js.matchAll(/\/api\/public\/[a-z/]+/g)].map((m) => m[0]));
  assert.deepEqual([...rotas].sort(), ['/api/public/agendar', '/api/public/agendar/dados', '/api/public/agendar/estado', '/api/public/agendar/horarios']);
  assert.match(js, /'X-CW-Token'/);
  assert.match(js, /'X-CW-Client'/);
  assert.match(js, /'X-CW-Uid'/);
});

test('a confirmação vai para a caixa de texto e NÃO é enviada: a tela não aperta Enter nem o botão de enviar', () => {
  assert.match(js, /\.reply-box \.ProseMirror/);
  assert.doesNotMatch(js, /KeyboardEvent|keyCode|key:\s*'Enter'|\.submit\(|type="submit"|\[type=submit\]|enviar-mensagem|send-message|data-testid=.send/i);
  // os únicos `click` programáticos permitidos: nenhum (a tela só ESCUTA cliques)
  assert.doesNotMatch(js, /\.click\(\)/);
  assert.match(js, /revise e envie/);
});

test('os ouvintes do cartão entram uma vez só (redesenhar depois de uma recusa não pode dobrar os cliques)', () => {
  assert.match(js, /function ligar\(A\)\{\s*if \(A\.ligado\) return; A\.ligado = true;/);
  assert.equal((js.match(/closest\('\.ops\[data-g\] button'\)/g) ?? []).length, 1, 'um só ouvinte para as pílulas');
  assert.equal((js.match(/p\.addEventListener\('input'/g) ?? []).length, 1);
});

test('não há campo livre de horário: só os horários livres que o servidor devolve viram botões', () => {
  assert.doesNotMatch(js, /type\s*=\s*'time'|type="time"|\.type = 'time'/);
  assert.match(js, /\/api\/public\/agendar\/horarios\?conversa=/);
  assert.match(js, /Horário livre/);
});

test('o 📅 é o ícone Phosphor de 14 px, traço fino, na cor dos ícones do campo, depois do ⚡', () => {
  assert.match(js, /setAttribute\('width', '14'\)/);
  assert.match(js, /setAttribute\('viewBox', '0 0 256 256'\)/);
  assert.match(js, /setAttribute\('stroke-width', '16'\)/);
  assert.match(js, /\[data-ap-resp\]/);
  assert.match(js, /a\.depois\.after\(b\)/);
  assert.match(js, /#54656f/);
});

test('o cartão cobre as decisões aprovadas: origem em pílulas + «Outra origem…», tipo, dia, horário, valor, quem agendou, pagamento, observação para o GAC, Remarcar', () => {
  for (const t of ['Outra origem…', 'Origem ', 'Consulta', 'Horário livre', 'Valor (R$)', 'Quem agendou', 'Pagou antecipado', 'Aguardando pagamento', 'Paga no dia', 'Recado para a central de agendamento, o GAC (opcional)', 'como o paciente chegou', 'Telefone (vem da conversa', 'Remarcar', 'Agendar', 'Cadastrar e agendar']) {
    assert.ok(js.includes(t), `falta «${t}»`);
  }
});

// ── a fonte ──────────────────────────────────────────────────────────────────────────────────────

test('a rota da fonte devolve o woff2 de verdade, com cache de 1 ano (o CORS é do servidor, por origem do Chatwoot)', () => {
  const cab: Record<string, string> = {};
  let tipo = '';
  let corpo: Buffer | null = null;
  const res = { set(o: Record<string, string>) { Object.assign(cab, o); return res; }, type(t: string) { tipo = t; return res; }, send(b: Buffer) { corpo = b; return res; } };
  fonteDmSansHandler({} as never, res as never);
  assert.equal(tipo, 'font/woff2');
  assert.match(cab['Cache-Control'] ?? '', /max-age=31536000/);
  assert.equal(cab['Access-Control-Allow-Origin'], undefined, 'o CORS vem do cors() do servidor (só as origens do Chatwoot), não de um «*» do handler');
  assert.equal((corpo as Buffer | null)?.subarray(0, 4).toString('latin1'), 'wOF2', 'é um woff2');
  assert.equal((corpo as Buffer | null)?.length, _bytesDaFonte());
  assert.ok(_bytesDaFonte() > 20_000 && _bytesDaFonte() < 80_000);
});

test('o CORS da fonte vale só para as origens do Chatwoot; as rotas do 📅 aceitam o login em cabeçalhos próprios só dessas origens', () => {
  const chatwoot = ['https://chatwoot.exemplo.test'];
  assert.deepEqual(corsDoApp(CAMINHO_DA_FONTE, 'https://chatwoot.exemplo.test', chatwoot)?.methods, ['GET', 'HEAD', 'OPTIONS']);
  assert.equal(corsDoApp(CAMINHO_DA_FONTE, 'https://estranho.exemplo.test', chatwoot), null);
  assert.equal(corsDoApp('/funil/fonte/outra.woff2', 'https://chatwoot.exemplo.test', chatwoot), null);
  for (const [rota, metodo] of [['/api/public/agendar/estado', 'GET'], ['/api/public/agendar/dados', 'GET'], ['/api/public/agendar/horarios', 'GET'], ['/api/public/agendar', 'POST']] as const) {
    const c = corsDoAssistente(rota, 'https://chatwoot.exemplo.test', chatwoot);
    assert.ok(c, rota);
    assert.ok(c!.methods.includes(metodo), `${rota} aceita ${metodo}`);
    assert.ok(c!.allowedHeaders.includes('X-CW-Token') && c!.allowedHeaders.includes('X-CW-Uid'));
    assert.equal(c!.credentials, false);
    assert.equal(corsDoAssistente(rota, 'https://estranho.exemplo.test', chatwoot), null, 'origem de fora é recusada');
  }
  assert.ok(corsDoAssistente('/api/public/agendar', 'https://chatwoot.exemplo.test', chatwoot)!.allowedHeaders.includes('Content-Type'));
});

// ── o catálogo ───────────────────────────────────────────────────────────────────────────────────

test('o catálogo de automações aceita a chave nova: nasce DESLIGADA, sem modo seco, com texto para leigas', () => {
  assert.deepEqual(verificarCatalogo(AUTOMACOES), []);
  const a = automacaoPorId(ID_CADASTRAR_AGENDAR);
  assert.ok(a);
  assert.equal(a!.chave, CHAVE_CADASTRAR_AGENDAR);
  assert.equal(a!.quandoVazio, 'desligado');
  assert.equal(a!.temSeco, false, 'sem «seco»: o seco não pode gravar');
  assert.equal(a!.risco, 'escreve-campo');
  assert.ok(a!.resumo.length <= 120);
});

test('a tela mostra o aviso do cadastro parecido (com o nome da franquia) e trata «não se remarca por aqui», sempre por textContent', () => {
  assert.ok(js.includes("d.parecido) c.appendChild(el('p', 'aviso erro', d.parecido.aviso))"), 'o aviso do dados aparece no topo do cartão');
  assert.ok(js.includes("j.codigo === 'nao-remarcavel'"), 'a recusa «não é avaliação» reabre o cartão sem oferecer Remarcar');
  assert.doesNotMatch(js, /innerHTML\s*=\s*[^'"]*parecido/);
});
