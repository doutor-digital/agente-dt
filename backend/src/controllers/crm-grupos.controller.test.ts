/**
 * As rotas dos Grupos do CRM, com o banco e a Evolution FALSOS: chave desligada não muda nada; a unidade sai da conta/login; grupo não escolhido não é lido nem recebe mensagem; escolher é só da gestão;
 * o envio vai ao jid do grupo do BANCO (nunca a um número do pedido) e NUNCA sai nos testes (a rede é proibida); foto e arquivo só por endereço assinado.
 * Tudo INVENTADO (o repositório é público).
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';

process.env.CHATWOOT_API_TOKEN = 'token-da-conta';
process.env.CHATWOOT_CONTA_ID = '1';
process.env.CHATWOOT_URL = 'https://chatwoot.exemplo.test';
process.env.DATABASE_URL ??= 'postgresql://falso:falso@127.0.0.1:1/falso';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';

const PERFIS: Record<string, unknown> = {
  bia: { id: 2, name: 'Bia Atendente', email: 'bia@exemplo.test', accounts: [{ id: 1, role: 'agent' }] },
  cida: { id: 5, name: 'Cida Outra', email: 'cida@exemplo.test', accounts: [{ id: 1, role: 'agent' }] },
  ana: { id: 1, name: 'Ana Gerente', email: 'ana@exemplo.test', accounts: [{ id: 1, role: 'administrator' }] },
  caio: { id: 3, name: 'Caio', email: 'caio@exemplo.test', accounts: [{ id: 9, role: 'administrator' }] },
  // o login de TREINAMENTO: agente só da caixa 5 (vídeos). Já leu 32 grupos reais de Parauapebas por ser da conta (18/12/2026)
  treino: { id: 20, name: 'Atendente Treinamento', email: 'treino@exemplo.test', accounts: [{ id: 1, role: 'agent' }] },
};
// o que o Chatwoot devolve em GET /inboxes para cada login: agente = as caixas de que é membro; administrador = todas
const CAIXAS_DO_LOGIN: Record<string, number[]> = { bia: [2, 3, 10], cida: [2, 3, 10], ana: [2, 3, 5, 7, 10], caio: [2], treino: [5] };
let caixasFalham = false;
const pedidosDeCaixas: string[] = [];
const redeProibida: string[] = [];
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = String(url);
  const headers = (init?.headers ?? {}) as Record<string, string>;
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
  if (u.endsWith('/api/v1/profile')) return PERFIS[headers['access-token'] ?? ''] ? json(PERFIS[headers['access-token']!]) : json({}, 401);
  redeProibida.push(u);
  throw new Error('rede proibida neste teste');
}) as typeof fetch;

const { _esquecerSessoesConferidas } = await import('../lib/chatwoot-sessao.js');
const C = await import('./crm-grupos.controller.js');
const { bancoFalso } = await import('../lib/crm-grupos-banco-falso.js');
const { aplicarConfigs, SEMENTE_PARAUAPEBAS } = await import('../lib/chatwoot-unidades.js');
const { esquecerContextoDoAmbiente } = await import('../mcp-remoto/chatwoot.js');
const { _esquecerOBancoParaTeste } = await import('../lib/automacoes-estado.js');
const { caminhoDoArquivo } = await import('../lib/crm-grupos-url.js');
const { ErroDaEvolution } = await import('../lib/crm-grupos-evolution.js');
import type { ClienteDaEvolution } from '../lib/crm-grupos-evolution.js';
import { manterOLacoVivoNoArquivo } from '../lib/laco-vivo-de-teste.js';
manterOLacoVivoNoArquivo();

const SLUG = 'doutor-hernia-parauapebas';
const G1 = '120363000000000001@g.us';
const G2 = '120363000000000002@g.us';
const G3 = '120363000000000003@g.us';

function resp() {
  const r = {
    codigo: 200, corpo: undefined as any, tipo: '', cab: {} as Record<string, string>, enviado: undefined as unknown, terminou: false,
    status(n: number) { r.codigo = n; return r; }, json(c: unknown) { r.corpo = c; r.terminou = true; return r; }, type(t: string) { r.tipo = t; return r; },
    set(k: string | Record<string, string>, v?: string) { if (typeof k === 'string') r.cab[k.toLowerCase()] = v!; else for (const [a, b] of Object.entries(k)) r.cab[a.toLowerCase()] = b; return r; },
    setHeader(k: string, v: string) { r.cab[k.toLowerCase()] = v; return r; }, vary() { return r; }, send(c: unknown) { r.enviado = c; r.terminou = true; return r; }, end() { r.terminou = true; return r; },
    headersSent: false,
  };
  return r;
}
const asRes = (r: ReturnType<typeof resp>) => r as unknown as Response;
const pedido = (login: string | null, corpo: unknown = {}, query: Record<string, string> = { conta: '1' }) => {
  const h: Record<string, string> = {};
  if (login) Object.assign(h, { 'x-cw-token': login, 'x-cw-client': 'c', 'x-cw-uid': 'u@exemplo.test' });
  return { query, body: corpo, ip: '1.1.1.1', get: (n: string) => h[n.toLowerCase()] } as unknown as Request;
};

interface Falsa extends ClienteDaEvolution { enviados: Array<{ jid: string; texto: string }>; baixados: string[]; listaChamadas: number; falharEnvio: number | null }
function evolutionFalsa(): Falsa {
  const f: Falsa = {
    enviados: [], baixados: [], listaChamadas: 0, falharEnvio: null,
    async conectada() { return true; },
    async listarGrupos() {
      f.listaChamadas++;
      return [
        { jid: G1, nome: 'Grupo Um', participantes: 5, fotoUrl: 'https://pps.whatsapp.net/a.jpg', soAdmins: false },
        { jid: G2, nome: 'Grupo Dois', participantes: 7, fotoUrl: null, soAdmins: false },
        { jid: G3, nome: 'Grupo Três', participantes: 9, fotoUrl: null, soAdmins: true },
      ];
    },
    async mensagensDoGrupo() { return { registros: [], truncado: false }; },
    async fotoDe() { return null; },
    async arquivoDaMensagem(id) { f.baixados.push(id); return { base64: Buffer.from('conteudo-do-arquivo').toString('base64'), mime: 'image/jpeg', nome: 'foto.jpg', tamanho: 19 }; },
    async enviarTexto(jid, texto) {
      if (f.falharEnvio) throw new ErroDaEvolution(f.falharEnvio, 'x');
      f.enviados.push({ jid, texto });
      return { waId: `ENV${f.enviados.length}` };
    },
    async finalDoNumero() { return '5883'; },
  };
  return f;
}

let banco: ReturnType<typeof bancoFalso>;
let evo: Falsa;
let importacoes: string[];
let agora = Date.now();
const SALVO = { ...process.env };
const msg = (g: string, id: string, minutosAtras: number, extra: Record<string, unknown> = {}) => ({
  waId: id, grupoJid: g, deMim: false, autorChave: '5594900000001', autorNome: 'Maria Teste', tipo: 'texto' as const, texto: `texto ${id}`, arquivoNome: null, mime: null, tamanho: null, citada: null, enviadaEm: new Date(agora - minutosAtras * 60_000), ...extra,
});

beforeEach(async () => {
  agora = Date.now();
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  esquecerContextoDoAmbiente();
  _esquecerOBancoParaTeste();
  _esquecerSessoesConferidas();
  C._esquecerOsGrupos();
  process.env.CHATWOOT_GRUPOS_SLUGS = SLUG;
  process.env.CHATWOOT_GRUPOS_EVO_CHAVES = `${SLUG}=chave-falsa-de-teste`;
  redeProibida.length = 0;
  banco = bancoFalso();
  evo = evolutionFalsa();
  importacoes = [];
  C.portas.banco = banco;
  C.portas.evolution = () => evo;
  C.portas.agora = () => agora;
  C.portas.pedirFoto = () => {};
  caixasFalham = false; pedidosDeCaixas.length = 0;
  C.portas.caixasDaPessoa = async (a) => { pedidosDeCaixas.push(a.sessao.token); if (caixasFalham) throw new Error('CRM fora'); return CAIXAS_DO_LOGIN[a.sessao.token] ?? []; };
  C.portas.importar = async (o) => { importacoes.push(o.jid); await banco.marcarImportado(o.conta, o.unidade, o.jid, new Date(agora)); return { estado: 'ok', lidas: 0, novas: 0, truncado: false }; };
  await banco.salvarGrupo({ contaId: 1, unidade: SLUG, jid: G1, nome: 'Grupo Um', participantes: 5 }, { ligado: true, por: 'Ana (1)', agora: new Date(agora - 2 * 86_400_000) });
  await banco.salvarGrupo({ contaId: 1, unidade: SLUG, jid: G2, nome: 'Grupo Dois', participantes: 7 }, { ligado: true, por: 'Ana (1)', agora: new Date(agora - 2 * 86_400_000) });
  await banco.salvarGrupo({ contaId: 1, unidade: SLUG, jid: G3, nome: 'Grupo Três', participantes: 9 }, null); // conhecido, NÃO escolhido
  await banco.gravarMensagens(1, SLUG, [msg(G1, 'a1', 30), msg(G1, 'a2', 20), msg(G1, 'a3', 10, { deMim: true, autorChave: null, autorNome: null }), msg(G2, 'b1', 5), msg(G3, 'c1', 5)]);
});
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in SALVO)) delete process.env[k];
  Object.assign(process.env, SALVO);
});

const chamar = async (h: (q: Request, r: Response) => Promise<void>, login: string | null, corpo: unknown = {}, query?: Record<string, string>) => {
  const r = resp();
  await h(pedido(login, corpo, query), asRes(r));
  return r;
};

test('CHAVE DESLIGADA: toda rota responde 404 «desligado», sem tocar no banco nem na Evolution', async () => {
  delete process.env.CHATWOOT_GRUPOS_SLUGS;
  for (const h of [C.gruposListaHandler, C.gruposMensagensHandler, C.gruposNaoLidasHandler, C.gruposLidaHandler, C.gruposEnviarHandler, C.gruposDisponiveisHandler, C.gruposEscolherHandler]) {
    const r = await chamar(h, 'ana', { grupo: G1, texto: 'oi', jid: G1, ligado: true }, { conta: '1', grupo: G1 });
    assert.equal(r.codigo, 404);
    assert.equal(r.corpo.error, 'desligado');
  }
  assert.deepEqual(banco.chamadas, []);
  assert.equal(evo.enviados.length, 0);
});

test('sem login = 401; login de OUTRA conta = recusado (não lê a unidade desta)', async () => {
  assert.equal((await chamar(C.gruposListaHandler, null)).codigo, 401);
  const r = await chamar(C.gruposListaHandler, 'caio');
  assert.ok(r.codigo === 401 || r.codigo === 403 || r.codigo === 404, `código ${r.codigo}`);
  assert.equal(r.corpo?.grupos, undefined);
});

test('LISTA: só os grupos ESCOLHIDOS, o mais recente primeiro, com a última mensagem, «Fulano:» e as não lidas desta pessoa', async () => {
  const r = await chamar(C.gruposListaHandler, 'bia');
  assert.equal(r.codigo, 200);
  assert.deepEqual(r.corpo.grupos.map((g: any) => g.jid), [G2, G1], 'G3 não está escolhido; G2 tem a mensagem mais nova');
  const g1 = r.corpo.grupos.find((g: any) => g.jid === G1);
  assert.equal(g1.ultima.quem, 'Celular', 'a última foi do celular da unidade (deMim sem pessoa do CRM)');
  assert.equal(g1.naoLidas, 2, 'a1 e a2 são dos outros; a3 é nossa (não conta)');
  assert.equal(r.corpo.totalNaoLidas, 3);
  assert.equal(r.corpo.podeEscolher, false);
  assert.equal(r.corpo.numeroFinal, null, 'o número final vem por trás; no 1º pedido ainda não está');
  const de2 = await chamar(C.gruposListaHandler, 'ana');
  assert.equal(de2.corpo.podeEscolher, true);
  assert.equal(JSON.stringify(r.corpo).includes(G3), false, 'o grupo não escolhido não aparece nem por engano');
});

test('LIDA é POR PESSOA: a Bia lê o G1 e as não lidas dela zeram; as da Cida seguem', async () => {
  assert.equal((await chamar(C.gruposLidaHandler, 'bia', { grupo: G1 })).codigo, 200);
  agora += 60_000;
  const bia = await chamar(C.gruposListaHandler, 'bia');
  const cida = await chamar(C.gruposListaHandler, 'cida');
  assert.equal(bia.corpo.grupos.find((g: any) => g.jid === G1).naoLidas, 0);
  assert.equal(cida.corpo.grupos.find((g: any) => g.jid === G1).naoLidas, 2);
  // uma mensagem nova depois da leitura volta a contar
  await banco.gravarMensagens(1, SLUG, [msg(G1, 'a9', -1)]);
  assert.equal((await chamar(C.gruposNaoLidasHandler, 'bia')).corpo.total, 1 + 1 /* G2 */);
  assert.equal((await chamar(C.gruposLidaHandler, 'bia', { grupo: G3 })).codigo, 404, 'não escolhido: nem marca como lido');
});

test('NÃO LIDAS (a bolinha): só o total, e o que foi importado antes de «ligado» não conta', async () => {
  await banco.salvarGrupo({ contaId: 1, unidade: SLUG, jid: G2, nome: 'Grupo Dois', participantes: 7 }, { ligado: true, por: 'Ana (1)', agora: new Date(agora) });
  await banco.gravarMensagens(1, SLUG, [msg(G2, 'velha', 60 * 24)]);
  const r = await chamar(C.gruposNaoLidasHandler, 'bia');
  assert.equal(r.corpo.total, 2, 'só G1 (a1, a2); G2 foi religado agora e a história dele não conta');
  assert.deepEqual(Object.keys(r.corpo), ['total']);
});

test('MENSAGENS: grupo não escolhido = 404; escolhido traz quem escreveu, foto assinada só de quem TEM foto, e o arquivo assinado', async () => {
  assert.equal((await chamar(C.gruposMensagensHandler, 'bia', {}, { conta: '1', grupo: G3 })).codigo, 404);
  assert.equal((await chamar(C.gruposMensagensHandler, 'bia', {}, { conta: '1', grupo: '5594900000001@s.whatsapp.net' })).codigo, 400);
  await banco.gravarFoto(1, 'p:5594900000001', { estado: 'ok', bytes: Buffer.from('jpg'), mime: 'image/jpeg', consultadaEm: new Date(agora) });
  await banco.gravarMensagens(1, SLUG, [msg(G1, 'img1', 2, { tipo: 'imagem', texto: 'Comprovante', mime: 'image/jpeg', tamanho: 5000 }), msg(G1, 'doc1', 1, { tipo: 'documento', arquivoNome: 'x.pdf', tamanho: 480_000_000 }), msg(G1, 'sem-foto', 1, { autorChave: '5594900000007', autorNome: null })]);
  const r = await chamar(C.gruposMensagensHandler, 'bia', {}, { conta: '1', grupo: G1 });
  assert.equal(r.codigo, 200);
  const m = r.corpo.mensagens;
  assert.deepEqual(m.map((x: any) => x.id), ['a1', 'a2', 'a3', 'img1', 'doc1', 'sem-foto']);
  assert.equal(m[0].quem, 'Maria Teste');
  assert.match(m[0].foto, /^\/api\/public\/grupos-arquivo\?conta=1&t=foto&id=p%3A5594900000001&e=\d+&s=/);
  assert.equal(m[2].deMim, true);
  assert.equal(m[2].quem, 'Celular');
  assert.equal(m[2].foto, null);
  assert.equal(m[5].foto, null, 'sem foto guardada = iniciais na tela');
  assert.equal(m[5].quem, '+55 94 90000-0007', 'sem nome de perfil: o telefone, bonito');
  assert.match(m[3].arquivo.url, /t=midia/);
  assert.equal(m[4].arquivo.grande, true);
  assert.equal(m[4].arquivo.url, null, 'o documento de 480 MB não ganha endereço');
  assert.equal(r.corpo.temMais, false);
});

test('MENSAGENS: paginação (limite, «temMais», antes) e «depois» para só o novo', async () => {
  const muitas = Array.from({ length: 30 }, (_, i) => msg(G2, `p${i}`, 100 - i));
  await banco.gravarMensagens(1, SLUG, muitas);
  const r1 = await chamar(C.gruposMensagensHandler, 'bia', {}, { conta: '1', grupo: G2, limite: '10' });
  assert.equal(r1.corpo.mensagens.length, 10);
  assert.equal(r1.corpo.temMais, true);
  assert.equal(r1.corpo.mensagens.at(-1).id, 'b1', 'a última é a mais nova');
  const r2 = await chamar(C.gruposMensagensHandler, 'bia', {}, { conta: '1', grupo: G2, limite: '10', antes: r1.corpo.mensagens[0].em });
  assert.equal(r2.corpo.mensagens.length, 10);
  assert.ok(r2.corpo.mensagens.at(-1).em <= r1.corpo.mensagens[0].em, 'o segundo da fronteira entra de novo (a tela tira a repetida): nenhuma mensagem do mesmo segundo fica de fora');
  const r3 = await chamar(C.gruposMensagensHandler, 'bia', {}, { conta: '1', grupo: G2, depois: r1.corpo.mensagens.at(-2).em });
  assert.deepEqual(r3.corpo.mensagens.map((x: any) => x.id), ['b1']);
  assert.equal(r3.corpo.temMais, false);
  // MUITO novo de uma vez (aba parada): devolve as mais ANTIGAS depois do ponto e avisa que há mais para a frente
  await banco.gravarMensagens(1, SLUG, Array.from({ length: 25 }, (_, i) => msg(G2, `n${i}`, -1 - i / 100)));
  const r4 = await chamar(C.gruposMensagensHandler, 'bia', {}, { conta: '1', grupo: G2, limite: '10', depois: r1.corpo.mensagens.at(-1).em });
  assert.equal(r4.corpo.mensagens.length, 10);
  assert.equal(r4.corpo.temMais, true);
  assert.equal(r4.corpo.mensagens[0].id, 'n0', 'a mais antiga depois do ponto');
});

test('ENVIAR: sai pelo Evolution para o JID DO GRUPO do banco; quem mandou fica gravado; texto repetido em 8 s conta um só; nada sai para um número do pedido', async () => {
  const r = await chamar(C.gruposEnviarHandler, 'bia', { grupo: G1, texto: '  Bom dia  ', numero: '5594999999999', number: '5594999999999' });
  assert.equal(r.codigo, 200);
  assert.deepEqual(evo.enviados, [{ jid: G1, texto: 'Bom dia' }], 'o destino é o grupo; o «numero» do pedido é ignorado');
  const gravada = banco._msgs.find((m) => m.waId === 'ENV1')!;
  assert.equal(gravada.deMim, true);
  assert.equal(gravada.porUsuarioId, 2);
  assert.equal(gravada.porNome, 'Bia Atendente');
  assert.equal(gravada.origem, 'crm');
  const dupla = await chamar(C.gruposEnviarHandler, 'bia', { grupo: G1, texto: 'Bom dia' });
  assert.equal(dupla.corpo.repetida, true);
  assert.equal(evo.enviados.length, 1);
  const lista = await chamar(C.gruposListaHandler, 'cida');
  assert.equal(lista.corpo.grupos.find((g: any) => g.jid === G1).ultima.quem, 'Bia', 'para a Cida a última é «Bia»; para a própria Bia seria «Você»');
  assert.equal((await chamar(C.gruposListaHandler, 'bia')).corpo.grupos.find((g: any) => g.jid === G1).ultima.quem, 'Você');
  assert.deepEqual(redeProibida, [], 'nenhuma chamada de rede de verdade');
});

test('ENVIAR: o eco da Evolution que chega ANTES da resposta do envio não duplica e ainda recebe «quem mandou»', async () => {
  await banco.gravarMensagens(1, SLUG, [msg(G1, 'ENV1', 0, { deMim: true, autorChave: null, autorNome: null, texto: 'Oi!' })]);
  await chamar(C.gruposEnviarHandler, 'bia', { grupo: G1, texto: 'Oi!' });
  const todas = banco._msgs.filter((m) => m.waId === 'ENV1');
  assert.equal(todas.length, 1);
  assert.equal(todas[0]!.porNome, 'Bia Atendente');
});

test('ENVIAR: grupo não escolhido = 404 (nada sai); vazio ou longo demais = 400; Evolution recusando = 502 e NADA gravado', async () => {
  assert.equal((await chamar(C.gruposEnviarHandler, 'bia', { grupo: G3, texto: 'oi' })).codigo, 404);
  assert.equal((await chamar(C.gruposEnviarHandler, 'bia', { grupo: '5594900000001@s.whatsapp.net', texto: 'oi' })).codigo, 400);
  assert.equal((await chamar(C.gruposEnviarHandler, 'bia', { grupo: G1, texto: '   ' })).codigo, 400);
  assert.equal((await chamar(C.gruposEnviarHandler, 'bia', { grupo: G1, texto: 'x'.repeat(C.MAX_TEXTO_ENVIADO + 1) })).codigo, 400);
  assert.equal(evo.enviados.length, 0);
  evo.falharEnvio = 400;
  const antes = banco._msgs.length;
  const r = await chamar(C.gruposEnviarHandler, 'bia', { grupo: G1, texto: 'oi de novo' });
  assert.equal(r.codigo, 502);
  assert.match(r.corpo.error, /recusou/);
  assert.equal(banco._msgs.length, antes);
  evo.falharEnvio = 404;
  const r404 = await chamar(C.gruposEnviarHandler, 'bia', { grupo: G1, texto: 'outra' });
  assert.match(r404.corpo.error, /NÃO saiu/);
  assert.equal(r404.corpo.incerto, false, 'recusa clara: a pessoa pode tentar de novo na hora');
  evo.falharEnvio = null;
  assert.equal((await chamar(C.gruposEnviarHandler, 'bia', { grupo: G1, texto: 'outra' })).corpo.repetida, undefined, 'depois de uma recusa o mesmo texto PODE ser enviado de novo');
  assert.equal(evo.enviados.length, 1);
});

test('ENVIAR: erro SEM resposta ou 5xx não afirma que «não saiu» (pode ter saído): manda conferir no grupo e barra o reenvio imediato do mesmo texto', async () => {
  evo.falharEnvio = 500;
  const r = await chamar(C.gruposEnviarHandler, 'bia', { grupo: G1, texto: 'talvez saiu' });
  assert.equal(r.codigo, 502);
  assert.match(r.corpo.error, /PODE ter saído/);
  assert.equal(r.corpo.incerto, true);
  assert.doesNotMatch(r.corpo.error, /NÃO saiu/);
  evo.falharEnvio = null;
  const de_novo = await chamar(C.gruposEnviarHandler, 'bia', { grupo: G1, texto: 'talvez saiu' });
  assert.equal(de_novo.corpo.repetida, true, 'dentro de 8 s o mesmo texto não vai de novo');
  assert.equal(evo.enviados.length, 0);
});

test('ENVIAR: dois pedidos AO MESMO TEMPO com o mesmo texto mandam UMA mensagem só (a marca vai antes do envio)', async () => {
  const [a, b] = await Promise.all([chamar(C.gruposEnviarHandler, 'bia', { grupo: G1, texto: 'clique duplo' }), chamar(C.gruposEnviarHandler, 'bia', { grupo: G1, texto: 'clique duplo' })]);
  assert.equal(evo.enviados.length, 1);
  assert.deepEqual([a.codigo, b.codigo], [200, 200]);
  assert.equal([a, b].filter((x) => x.corpo.repetida === true).length, 1);
});

test('ENVIAR: a mensagem SAIU mas o banco falhou ao gravá-la: a resposta continua «enviada» (nunca «não saiu»)', async () => {
  C.portas.banco = { ...banco, gravarEnviada: async () => { throw new Error('banco fora'); } } as typeof banco;
  const r = await chamar(C.gruposEnviarHandler, 'bia', { grupo: G1, texto: 'saiu e não gravou' });
  assert.equal(r.codigo, 200);
  assert.deepEqual(evo.enviados, [{ jid: G1, texto: 'saiu e não gravou' }]);
});

test('ENVIAR: se o banco falha ao conferir o grupo a resposta é 502 (a tela não fica esperando), e nada sai', async () => {
  C.portas.banco = { ...banco, grupos: async () => { throw new Error('banco fora'); } } as typeof banco;
  const r = await chamar(C.gruposEnviarHandler, 'bia', { grupo: G1, texto: 'oi' });
  assert.equal(r.codigo, 502);
  assert.match(r.corpo.error, /NÃO saiu/);
  assert.equal(evo.enviados.length, 0);
});

test('ENVIAR: teto de 20 por minuto por pessoa (429) — a 21ª não sai', async () => {
  for (let i = 0; i < 20; i++) assert.equal((await chamar(C.gruposEnviarHandler, 'bia', { grupo: G1, texto: `mensagem ${i}` })).codigo, 200);
  assert.equal((await chamar(C.gruposEnviarHandler, 'bia', { grupo: G1, texto: 'mensagem 21' })).codigo, 429);
  assert.equal(evo.enviados.length, 20);
  assert.equal((await chamar(C.gruposEnviarHandler, 'cida', { grupo: G1, texto: 'a Cida ainda pode' })).codigo, 200);
});

test('ENVIAR: sem a chave/instância da unidade = 503 (nada sai)', async () => {
  delete process.env.CHATWOOT_GRUPOS_EVO_CHAVES;
  delete process.env.CHATWOOT_FOTOS_EVO_CHAVES;
  const r = await chamar(C.gruposEnviarHandler, 'bia', { grupo: G1, texto: 'oi' });
  assert.equal(r.codigo, 503);
  assert.equal(evo.enviados.length, 0);
});

test('ESCOLHER é SÓ da gestão: a atendente recebe 403 (e a Evolution nem é consultada)', async () => {
  const d = await chamar(C.gruposDisponiveisHandler, 'bia');
  assert.equal(d.codigo, 403);
  const e = await chamar(C.gruposEscolherHandler, 'bia', { jid: G3, ligado: true });
  assert.equal(e.codigo, 403);
  assert.equal(evo.listaChamadas, 0);
  assert.equal(banco._grupos.find((g) => g.jid === G3)!.ligado, false);
});

test('DISPONÍVEIS (gestão): todos os grupos do número, com o liga/desliga de cada um; a lista da Evolution fica guardada 60 s', async () => {
  const r = await chamar(C.gruposDisponiveisHandler, 'ana');
  assert.equal(r.codigo, 200);
  assert.deepEqual(r.corpo.grupos.map((g: any) => [g.nome, g.ligado]), [['Grupo Dois', true], ['Grupo Um', true], ['Grupo Três', false]]);
  assert.equal(r.corpo.ligados, 2);
  assert.equal(r.corpo.total, 3);
  await chamar(C.gruposDisponiveisHandler, 'ana');
  assert.equal(evo.listaChamadas, 1);
});

test('ESCOLHER: ligar um grupo grava quem e quando, dispara a importação dos 7 dias UMA vez e o grupo passa a aparecer; religar o mesmo não reimporta', async () => {
  const r = await chamar(C.gruposEscolherHandler, 'ana', { jid: G3, ligado: true });
  assert.equal(r.codigo, 200);
  assert.equal(r.corpo.importacao, 'iniciada');
  await new Promise((ok) => setImmediate(ok));
  assert.deepEqual(importacoes, [G3]);
  const g = banco._grupos.find((x) => x.jid === G3)!;
  assert.equal(g.ligado, true);
  assert.equal(g.ligadoPor, 'Ana Gerente (1)');
  assert.ok(g.ligadoEm);
  assert.ok((await chamar(C.gruposListaHandler, 'bia')).corpo.grupos.some((x: any) => x.jid === G3));
  const de_novo = await chamar(C.gruposEscolherHandler, 'ana', { jid: G3, ligado: true });
  assert.equal(de_novo.corpo.importacao, 'nao-precisa');
  assert.deepEqual(importacoes, [G3]);
  // importação que NÃO terminou (a 1ª falhou: importadoEm vazio) é refeita quando a gestão salva de novo
  banco._grupos.find((x) => x.jid === G3)!.importadoEm = null;
  const refaz = await chamar(C.gruposEscolherHandler, 'ana', { jid: G3, ligado: true });
  assert.equal(refaz.corpo.importacao, 'iniciada');
  await new Promise((ok) => setImmediate(ok));
  assert.deepEqual(importacoes, [G3, G3]);
});

test('ESCOLHER: desligar tira da tela e NÃO apaga as mensagens; jid que o número não tem é recusado; pedido torto = 400', async () => {
  const r = await chamar(C.gruposEscolherHandler, 'ana', { jid: G1, ligado: false });
  assert.equal(r.codigo, 200);
  assert.equal(banco._msgs.filter((m) => m.grupoJid === G1).length, 3, 'nada apagado');
  assert.equal((await chamar(C.gruposListaHandler, 'bia')).corpo.grupos.some((g: any) => g.jid === G1), false);
  assert.equal((await chamar(C.gruposMensagensHandler, 'bia', {}, { conta: '1', grupo: G1 })).codigo, 404);
  assert.equal((await chamar(C.gruposEscolherHandler, 'ana', { jid: '120363999999999999@g.us', ligado: true })).codigo, 404);
  assert.equal((await chamar(C.gruposEscolherHandler, 'ana', { jid: '5594900000001@s.whatsapp.net', ligado: true })).codigo, 400);
  assert.equal((await chamar(C.gruposEscolherHandler, 'ana', { jid: G1, ligado: 'sim' })).codigo, 400);
});

test('ARQUIVO: sem assinatura, vencida ou adulterada = 404; foto guardada é servida; foto de outra chave não', async () => {
  await banco.gravarFoto(1, 'p:5594900000001', { estado: 'ok', bytes: Buffer.from('bytes-da-foto'), mime: 'image/jpeg', consultadaEm: new Date(agora) });
  const caminho = caminhoDoArquivo(1, 'foto', 'p:5594900000001', agora)!;
  const q = Object.fromEntries(new URL(`http://x${caminho}`).searchParams);
  const ok = resp();
  await C.gruposArquivoHandler({ query: q } as unknown as Request, asRes(ok));
  assert.equal(ok.codigo, 200);
  assert.equal(String(ok.enviado), 'bytes-da-foto');
  assert.equal(ok.cab['content-type'], 'image/jpeg');
  assert.equal(ok.cab['x-content-type-options'], 'nosniff');
  for (const ruim of [{ ...q, s: 'x'.repeat(32) }, { ...q, id: 'p:5594900000002' }, { ...q, e: String(agora - 1000) }, { ...q, s: undefined }, { ...q, conta: '2' }]) {
    const r = resp();
    await C.gruposArquivoHandler({ query: ruim } as unknown as Request, asRes(r));
    assert.equal(r.codigo, 404, JSON.stringify(ruim));
  }
});

test('ARQUIVO (mídia): baixa da Evolution UMA vez e guarda; grupo não escolhido, documento gigante e tipo perigoso são tratados', async () => {
  await banco.gravarMensagens(1, SLUG, [
    msg(G1, 'img1', 2, { tipo: 'imagem', mime: 'image/jpeg', tamanho: 5000 }),
    msg(G1, 'html1', 2, { tipo: 'documento', arquivoNome: 'a.html', mime: 'text/html', tamanho: 100 }),
    msg(G1, 'gigante', 2, { tipo: 'documento', arquivoNome: 'g.mp4', tamanho: 480_000_000 }),
    msg(G1, 'semtam', 2, { tipo: 'documento', arquivoNome: 's.bin', tamanho: null }),
    msg(G3, 'c-img', 2, { tipo: 'imagem', tamanho: 10 }),
  ]);
  const pegar = async (jid: string, waId: string) => {
    const c = caminhoDoArquivo(1, 'midia', `${jid}|${waId}`, agora)!;
    const r = resp();
    await C.gruposArquivoHandler({ query: Object.fromEntries(new URL(`http://x${c}`).searchParams) } as unknown as Request, asRes(r));
    return r;
  };
  const a = await pegar(G1, 'img1');
  assert.equal(a.codigo, 200);
  assert.equal(a.cab['content-type'], 'image/jpeg');
  await pegar(G1, 'img1');
  assert.deepEqual(evo.baixados, ['img1'], 'a 2ª vez vem do banco, sem nova ida à Evolution');
  assert.equal((await pegar(G1, 'gigante')).codigo, 413);
  assert.equal((await pegar(G1, 'semtam')).codigo, 413, 'documento sem tamanho conhecido não é baixado às cegas');
  assert.equal((await pegar(G3, 'c-img')).codigo, 404, 'grupo não escolhido');
  evo.arquivoDaMensagem = async (id) => (evo.baixados.push(id), { base64: Buffer.from('<script>alert(1)</script>').toString('base64'), mime: 'text/html', nome: 'a.html', tamanho: 25 });
  const h = await pegar(G1, 'html1');
  assert.equal(h.cab['content-type'], 'application/octet-stream', 'html nunca é servido como html');
  assert.match(h.cab['content-disposition']!, /^attachment/);
  assert.match(h.cab['content-security-policy']!, /sandbox/);
});

test('CAIXAS (segurança 18/12): o login de treinamento (agente só da caixa 5) NÃO vê grupo, mensagem, bolinha nem envia; a Evolution e o banco nem são consultados; a atendente real e a administradora seguem vendo', async () => {
  const avisoEsperado = /Seu usuário ainda não tem acesso aos Grupos desta clínica\. Fale com o suporte da Doutor Digital\./;
  const lista = await chamar(C.gruposListaHandler, 'treino'); assert.equal(lista.codigo, 403); assert.match(lista.corpo.error, avisoEsperado); assert.equal(lista.corpo.grupos, undefined, 'nenhum grupo na resposta');
  const msgs = await chamar(C.gruposMensagensHandler, 'treino', {}, { conta: '1', grupo: G1 }); assert.equal(msgs.codigo, 403); assert.equal(msgs.corpo.mensagens, undefined);
  const nl = await chamar(C.gruposNaoLidasHandler, 'treino'); assert.equal(nl.codigo, 403);
  const env = await chamar(C.gruposEnviarHandler, 'treino', { grupo: G1, texto: 'oi' }); assert.equal(env.codigo, 403); assert.equal(evo.enviados.length, 0, 'nada saiu pelo número da clínica');
  const lida = await chamar(C.gruposLidaHandler, 'treino', { grupo: G1 }); assert.equal(lida.codigo, 403);
  const disp = await chamar(C.gruposDisponiveisHandler, 'treino'); assert.equal(disp.codigo, 403); assert.equal(evo.listaChamadas, 0, 'nem a lista de grupos do número foi pedida');
  assert.deepEqual(redeProibida, []);
  const real = await chamar(C.gruposListaHandler, 'bia'); assert.equal(real.codigo, 200); assert.equal(real.corpo.grupos.length, 2);
  const adm = await chamar(C.gruposListaHandler, 'ana'); assert.equal(adm.codigo, 200); assert.equal(adm.corpo.grupos.length, 2);
});

test('CAIXAS: falha FECHADA — se o CRM não devolve as caixas da pessoa, nada é lido (502); a falha não fica guardada; e a lista de caixas vale 60 s por pessoa (a bolinha pergunta de poucos em poucos segundos)', async () => {
  caixasFalham = true;
  const r = await chamar(C.gruposListaHandler, 'bia'); assert.equal(r.codigo, 502); assert.equal(r.corpo.grupos, undefined);
  caixasFalham = false;
  for (let i = 0; i < 3; i++) assert.equal((await chamar(C.gruposListaHandler, 'bia')).codigo, 200);
  assert.deepEqual(pedidosDeCaixas, ['bia', 'bia'], 'uma que falhou + uma que valeu para as três seguintes');
  assert.equal((await chamar(C.gruposListaHandler, 'treino')).codigo, 403, 'o cache é por pessoa: o treinamento continua barrado');
});

test('CAIXAS: qualquer caixa da unidade vale (inclusive a do WhatsApp oficial de anúncios, que a régua não lista); caixa de OUTRA unidade ou só a de treinamento não', async () => {
  // a caixa 10 (o 0153 de anúncios) tem LISTA de automações: fica fora de CAIXAS_REGUA, mas é caixa de paciente da unidade
  aplicarConfigs([{ ...SEMENTE_PARAUAPEBAS, caixas: [...SEMENTE_PARAUAPEBAS.caixas, { id: 10, tipo: 'cloud', automacoes: ['chatwoot-capi'] }] }]);
  PERFIS.so_anuncios = { id: 8, name: 'Dora', email: 'dora@exemplo.test', accounts: [{ id: 1, role: 'agent' }] }; CAIXAS_DO_LOGIN.so_anuncios = [10];
  assert.equal((await chamar(C.gruposListaHandler, 'so_anuncios')).codigo, 200, 'só a caixa 10 (0153) já basta');
  PERFIS.de_fora = { id: 9, name: 'Edu', email: 'edu@exemplo.test', accounts: [{ id: 1, role: 'agent' }] }; CAIXAS_DO_LOGIN.de_fora = [5, 11];
  assert.equal((await chamar(C.gruposListaHandler, 'de_fora')).codigo, 403, 'treinamento + caixa de outra unidade');
  for (const k of ['so_anuncios', 'de_fora']) { delete CAIXAS_DO_LOGIN[k]; delete PERFIS[k]; }
});
