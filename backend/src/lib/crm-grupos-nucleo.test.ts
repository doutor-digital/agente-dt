/**
 * O núcleo dos Grupos do CRM: a chave por unidade, os endereços assinados, o cliente da Evolution (o DESTINO do envio é calculado aqui, sem enviar nada), a importação dos 7 dias e as fotos
 * (devagar, com teto, sem laço). Rede, banco e relógio são falsos. Tudo INVENTADO (o repositório é público).
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ??= 'postgresql://falso:falso@127.0.0.1:1/falso';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';
process.env.CHATWOOT_API_TOKEN = 'token-da-conta';
process.env.CHATWOOT_CONTA_ID = '1';
process.env.CHATWOOT_URL = 'https://chatwoot.exemplo.test';

const K = await import('./crm-grupos-chave.js');
const U = await import('./crm-grupos-url.js');
const EV = await import('./crm-grupos-evolution.js');
const IM = await import('./crm-grupos-importar.js');
const FT = await import('./crm-grupos-fotos.js');
const { bancoFalso } = await import('./crm-grupos-banco-falso.js');
const { aplicarConfigs, SEMENTE_PARAUAPEBAS } = await import('./chatwoot-unidades.js');
const { _esquecerOBancoParaTeste } = await import('./automacoes-estado.js');
import { manterOLacoVivoNoArquivo } from './laco-vivo-de-teste.js';
manterOLacoVivoNoArquivo();

const SLUG = 'doutor-hernia-parauapebas';
const G1 = '120363000000000001@g.us';
const ENV = { CHATWOOT_API_TOKEN: 'token-da-conta', CHATWOOT_CONTA_ID: '1', CHATWOOT_URL: 'https://chatwoot.exemplo.test', CHATWOOT_GRUPOS_SLUGS: SLUG, CHATWOOT_GRUPOS_EVO_CHAVES: `${SLUG}=chave-falsa-de-teste`, SESSION_JWT_SECRET: 'segredo-falso-de-teste-com-tamanho-suficiente-123456' } as NodeJS.ProcessEnv;
beforeEach(() => {
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  _esquecerOBancoParaTeste();
  FT.filaDeFotos.esquecer();
});
afterEach(() => FT.filaDeFotos.esquecer());

// ── a chave ──────────────────────────────────────────────────────────────────────────────────────

test('CHAVE: nasce DESLIGADA em toda unidade; ligada só na que está na lista; a conta só aparece com UMA unidade ligada', () => {
  assert.equal(K.gruposLigadoNaUnidade(SLUG, {}), false);
  assert.equal(K.algumaUnidadeComGrupos({}), false);
  assert.deepEqual(K.contasDosGrupos(1, {}), []);
  assert.equal(K.gruposLigadoNaUnidade(SLUG, ENV), true);
  assert.equal(K.gruposLigadoNaUnidade('outra-unidade', ENV), false);
  assert.deepEqual(K.contasDosGrupos(1, ENV), [1]);
  assert.deepEqual(K.contasDosGrupos(null, ENV), [], 'sem conta do ambiente a unidade sem conta própria não vira número');
});

test('CHAVE: a instância e a chave da unidade saem da CONFIGURAÇÃO e do ambiente; sem uma das duas, null; a lista das fotos serve de reserva', () => {
  const cfg = K.evolutionDaUnidade(SLUG, ENV)!;
  assert.equal(cfg.instancia, 'parauapebas-unidade');
  assert.equal(cfg.caixa, 2);
  assert.equal(cfg.chave, 'chave-falsa-de-teste');
  assert.equal(K.evolutionDaUnidade(SLUG, { ...ENV, CHATWOOT_GRUPOS_EVO_CHAVES: '' }), null);
  assert.equal(K.evolutionDaUnidade(SLUG, { ...ENV, CHATWOOT_GRUPOS_EVO_CHAVES: '', CHATWOOT_FOTOS_EVO_CHAVES: `${SLUG}=reserva` })!.chave, 'reserva');
  assert.equal(K.evolutionDaUnidade('outra', ENV), null);
  assert.deepEqual(K.unidadeDaInstancia('parauapebas-unidade', 1), { slug: SLUG, conta: 1 });
  assert.equal(K.unidadeDaInstancia('de-ninguem', 1), null);
  assert.equal(K.unidadeDaInstancia('parauapebas-unidade', null), null);
});

// ── os endereços assinados ───────────────────────────────────────────────────────────────────────

test('ENDEREÇO ASSINADO: vale na janela, muda com conta/tipo/id, vence, e não vale sem segredo no servidor', () => {
  const agora = Date.UTC(2026, 11, 15, 12, 0, 0);
  const a = U.assinarArquivo(1, 'foto', 'p:5594900000001', agora, ENV)!;
  assert.ok(U.conferirArquivo(1, 'foto', 'p:5594900000001', String(a.e), a.s, agora, ENV));
  assert.ok(U.conferirArquivo(1, 'foto', 'p:5594900000001', String(a.e), a.s, agora + 5 * 3_600_000, ENV));
  assert.equal(U.conferirArquivo(2, 'foto', 'p:5594900000001', String(a.e), a.s, agora, ENV), false, 'outra conta');
  assert.equal(U.conferirArquivo(1, 'midia', 'p:5594900000001', String(a.e), a.s, agora, ENV), false, 'outro tipo');
  assert.equal(U.conferirArquivo(1, 'foto', 'p:5594900000002', String(a.e), a.s, agora, ENV), false, 'outro id');
  assert.equal(U.conferirArquivo(1, 'foto', 'p:5594900000001', String(a.e), a.s, a.e + 1, ENV), false, 'vencido');
  assert.equal(U.conferirArquivo(1, 'foto', 'p:5594900000001', String(a.e + 6 * 3_600_000), a.s, agora, ENV), false, 'validade esticada');
  assert.equal(U.assinarArquivo(1, 'foto', 'x', agora, {}), null);
  assert.equal(U.caminhoDoArquivo(1, 'foto', 'x', agora, {}), null);
  // estável dentro da janela de 6 h: o navegador guarda a imagem
  assert.equal(U.caminhoDoArquivo(1, 'foto', 'x', agora, ENV), U.caminhoDoArquivo(1, 'foto', 'x', agora + 3_600_000, ENV));
});

// ── o cliente da Evolution: o destino do envio, SEM enviar ───────────────────────────────────────

test('CLIENTE: o envio calcula POST /message/sendText/<instância> com {number: jid do grupo, text}, a chave só no cabeçalho — e nada sai (fetch falso)', async () => {
  const pedidos: Array<{ url: string; init: RequestInit }> = [];
  const falso = (async (url: string, init: RequestInit) => { pedidos.push({ url: String(url), init }); return new Response(JSON.stringify({ key: { id: 'ENV99' } }), { status: 201 }); }) as unknown as typeof fetch;
  const ev = EV.clienteDaEvolution(K.evolutionDaUnidade(SLUG, ENV)!, falso);
  const r = await ev.enviarTexto(G1, 'Bom dia, equipe');
  assert.deepEqual(r, { waId: 'ENV99' });
  assert.equal(pedidos.length, 1);
  assert.equal(pedidos[0]!.url, 'https://evolution.doutordigitalconsultoria.com/message/sendText/parauapebas-unidade');
  assert.equal(pedidos[0]!.init.method, 'POST');
  assert.deepEqual(JSON.parse(String(pedidos[0]!.init.body)), { number: G1, text: 'Bom dia, equipe' });
  assert.equal((pedidos[0]!.init.headers as Record<string, string>).apikey, 'chave-falsa-de-teste');
  assert.equal(String(pedidos[0]!.init.body).includes('chave-falsa'), false, 'a chave não vai no corpo');
});

test('CLIENTE: erro vira ErroDaEvolution sem a chave na mensagem; lista de grupos filtra o que não é grupo e recusa foto de host estranho', async () => {
  const resposta = (corpo: unknown, status = 200) => (async () => new Response(JSON.stringify(corpo), { status })) as unknown as typeof fetch;
  const cfg = K.evolutionDaUnidade(SLUG, ENV)!;
  await assert.rejects(EV.clienteDaEvolution(cfg, resposta({}, 401)).enviarTexto(G1, 'x'), (e: any) => e instanceof EV.ErroDaEvolution && e.status === 401 && !String(e.message).includes('chave-falsa'));
  const lista = await EV.clienteDaEvolution(cfg, resposta([
    { id: G1, subject: ' Grupo Um ', size: 5, pictureUrl: 'https://pps.whatsapp.net/v/x.jpg', announce: true },
    { id: '5594900000001@s.whatsapp.net', subject: 'não é grupo' },
    { id: '120363000000000002@g.us', subject: '', size: 'x', pictureUrl: 'https://exemplo.malicioso.test/x.jpg' },
  ])).listarGrupos();
  assert.deepEqual(lista.map((g) => [g.jid, g.nome, g.participantes, g.fotoUrl, g.soAdmins]), [[G1, 'Grupo Um', 5, 'https://pps.whatsapp.net/v/x.jpg', true], ['120363000000000002@g.us', 'Grupo sem nome', null, null, false]]);
  assert.equal(EV.hostDeFotoPermitido('http://pps.whatsapp.net/x.jpg'), false, 'só https');
  assert.equal(EV.hostDeFotoPermitido('https://whatsapp.net.malicioso.test/x'), false);
  assert.equal(EV.hostDeFotoPermitido('https://127.0.0.1/x'), false);
  assert.equal(EV.hostDeFotoPermitido('https://media.fbcdn.net/x'), true);
});

// ── a importação dos 7 dias ──────────────────────────────────────────────────────────────────────

const registro = (id: string, segundosAtras: number, extra: Record<string, unknown> = {}) => ({
  key: { id, fromMe: false, remoteJid: G1, participant: '98765432100001@lid', participantAlt: '5594900000001@s.whatsapp.net' }, pushName: 'Maria', messageTimestamp: Math.floor(Date.now() / 1000) - segundosAtras, message: { conversation: `t ${id}` }, ...extra,
});
const evoComRegistros = (registros: unknown[]): import('./crm-grupos-evolution.js').ClienteDaEvolution => ({
  conectada: async () => true, listarGrupos: async () => [], mensagensDoGrupo: async () => ({ registros: registros as never, truncado: false }), fotoDe: async () => null, arquivoDaMensagem: async () => null, enviarTexto: async () => ({ waId: null }), finalDoNumero: async () => null,
});

test('IMPORTAÇÃO: grava só mensagem de GRUPO, sem duplicar, marca «importado», pede as fotos de quem escreveu; rodar de novo não duplica', async () => {
  const banco = bancoFalso();
  await banco.salvarGrupo({ contaId: 1, unidade: SLUG, jid: G1, nome: 'G', participantes: 1 }, { ligado: true, por: 'x', agora: new Date() });
  const pedidas: string[] = [];
  const registros = [registro('i1', 3600), registro('i2', 1800), registro('i3', 60, { message: { reactionMessage: { text: '👍' } } }), registro('i4', 30, { key: { id: 'i4', remoteJid: '5594900000001@s.whatsapp.net' } })];
  const deps = { banco, evolution: evoComRegistros(registros), agora: Date.now, pedirFoto: (_c: number, _u: string, k: string) => void pedidas.push(k) };
  const r = await IM.importarGrupo({ conta: 1, unidade: SLUG, jid: G1 }, deps);
  assert.deepEqual([r.estado, r.lidas, r.novas], ['ok', 4, 2]);
  assert.deepEqual(banco._msgs.map((m) => m.waId), ['i1', 'i2'], 'em ordem de tempo; reação e conversa individual de fora');
  assert.ok(banco._grupos[0]!.importadoEm);
  assert.deepEqual(pedidas, ['p:5594900000001']);
  const de_novo = await IM.importarGrupo({ conta: 1, unidade: SLUG, jid: G1 }, deps);
  assert.equal(de_novo.novas, 0);
  assert.equal(banco._msgs.length, 2);
});

test('IMPORTAÇÃO: falha da Evolution não derruba nada e NÃO marca «importado»; dois pedidos ao mesmo tempo viram um', async () => {
  const banco = bancoFalso();
  await banco.salvarGrupo({ contaId: 1, unidade: SLUG, jid: G1, nome: 'G', participantes: 1 }, { ligado: true, por: 'x', agora: new Date() });
  const quebrada = { ...evoComRegistros([]), mensagensDoGrupo: async () => { throw new EV.ErroDaEvolution(500, 'x'); } };
  const r = await IM.importarGrupo({ conta: 1, unidade: SLUG, jid: G1 }, { banco, evolution: quebrada, agora: Date.now });
  assert.equal(r.estado, 'falhou');
  assert.equal(banco._grupos[0]!.importadoEm, null);
  let liberar!: () => void;
  const presa = { ...evoComRegistros([registro('j1', 100)]), mensagensDoGrupo: () => new Promise<{ registros: never[]; truncado: boolean }>((ok) => { liberar = () => ok({ registros: [registro('j1', 100)] as never, truncado: false }); }) };
  const p1 = IM.importarGrupo({ conta: 1, unidade: SLUG, jid: G1 }, { banco, evolution: presa, agora: Date.now });
  const p2 = await IM.importarGrupo({ conta: 1, unidade: SLUG, jid: G1 }, { banco, evolution: presa, agora: Date.now });
  assert.equal(p2.estado, 'ja-andando');
  liberar();
  assert.equal((await p1).estado, 'ok');
});

test('IMPORTAÇÃO: mensagem que o webhook gravou ANTES não faz pular os 7 dias (quem decide é «importado», não haver mensagem); falha deixa «importado» vazio e a retomada refaz', async () => {
  const banco = bancoFalso();
  await banco.salvarGrupo({ contaId: 1, unidade: SLUG, jid: G1, nome: 'G', participantes: 1 }, { ligado: true, por: 'x', agora: new Date() });
  await banco.gravarMensagens(1, SLUG, [{ waId: 'novinha', grupoJid: G1, deMim: false, autorChave: '5594900000001', autorNome: 'M', tipo: 'texto', texto: 'agora', arquivoNome: null, mime: null, tamanho: null, citada: null, enviadaEm: new Date(Date.now() - 5000) }]);
  const pedidos: number[] = [];
  let quebrar = true;
  const ev = { ...evoComRegistros([]), mensagensDoGrupo: async (_j: string, desde: number) => { pedidos.push(desde); if (quebrar) throw new EV.ErroDaEvolution(500, 'x'); return { registros: [registro('velha', 3 * 86400)] as never, truncado: false }; } };
  const agora = Date.now();
  assert.equal((await IM.importarGrupo({ conta: 1, unidade: SLUG, jid: G1 }, { banco, evolution: ev, agora: () => agora })).estado, 'falhou');
  assert.equal(pedidos[0], Math.floor((agora - 7 * 86_400_000) / 1000), 'pede os 7 dias, mesmo com mensagem já guardada');
  assert.equal(banco._grupos[0]!.importadoEm, null);
  quebrar = false;
  const feitas = await IM.retomarImportacoes({ env: ENV, banco, evolution: () => ev, agora: () => agora }, 2);
  assert.equal(feitas, 1, 'a retomada refaz só o que está pendente');
  assert.equal(pedidos[1], Math.floor((agora - 7 * 86_400_000) / 1000));
  assert.ok(banco._grupos[0]!.importadoEm);
  assert.ok(banco._msgs.some((m) => m.waId === 'velha'), 'o histórico entrou');
  assert.equal(await IM.retomarImportacoes({ env: ENV, banco, evolution: () => ev, agora: () => agora }, 2), 0, 'nada pendente: nada a fazer');
  assert.equal(await IM.retomarImportacoes({ env: {}, banco, evolution: () => ev, agora: () => agora }, 2), 0, 'chave desligada: não lê nem consulta');
});

test('IMPORTAÇÃO: o pedido à Evolution pede 7 dias na 1ª vez e só o que falta (desde a última guardada) nas seguintes', async () => {
  const banco = bancoFalso();
  await banco.salvarGrupo({ contaId: 1, unidade: SLUG, jid: G1, nome: 'G', participantes: 1 }, { ligado: true, por: 'x', agora: new Date() });
  const pedidos: number[] = [];
  const ev = { ...evoComRegistros([]), mensagensDoGrupo: async (_j: string, desde: number) => (pedidos.push(desde), { registros: [registro('k1', 600)] as never, truncado: false }) };
  const agora = Date.now();
  await IM.importarGrupo({ conta: 1, unidade: SLUG, jid: G1 }, { banco, evolution: ev, agora: () => agora });
  assert.equal(pedidos[0], Math.floor((agora - 7 * 86_400_000) / 1000));
  await IM.importarGrupo({ conta: 1, unidade: SLUG, jid: G1 }, { banco, evolution: ev, agora: () => agora });
  assert.equal(pedidos[1], Math.floor((agora - 600_000) / 1000) - 120, 'completa só o que faltou, com folga de 2 min');
});

// ── as fotos ─────────────────────────────────────────────────────────────────────────────────────

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const buscarFoto = (log: string[], tipo = 'image/jpeg', tamanho = JPEG.length) => (async (url: string) => { log.push(String(url)); return new Response(JPEG, { status: 200, headers: { 'content-type': tipo, 'content-length': String(tamanho) } }); }) as unknown as typeof fetch;
function depsDasFotos(o: { fotoDaPessoa?: string | null; erro?: number; conectada?: boolean; relogio?: { t: number } } = {}) {
  const banco = bancoFalso();
  const cdn: string[] = [];
  const consultas: string[] = [];
  const relogio = o.relogio ?? { t: Date.now() };
  const evo = {
    conectada: async () => o.conectada ?? true,
    listarGrupos: async () => [{ jid: G1, nome: 'G', participantes: 1, fotoUrl: 'https://pps.whatsapp.net/grupo.jpg', soAdmins: false }],
    mensagensDoGrupo: async () => ({ registros: [], truncado: false }),
    fotoDe: async (jid: string) => { consultas.push(jid); if (o.erro) throw new EV.ErroDaEvolution(o.erro, 'x'); return o.fotoDaPessoa === undefined ? 'https://pps.whatsapp.net/pessoa.jpg' : o.fotoDaPessoa; },
    arquivoDaMensagem: async () => null, enviarTexto: async () => ({ waId: null }), finalDoNumero: async () => null,
  };
  return { banco, cdn, consultas, relogio, deps: { env: ENV, agora: () => relogio.t, banco, evolution: () => evo, buscar: buscarFoto(cdn) } as import('./crm-grupos-fotos.js').DepsDasFotos };
}
async function comMensagemDe(banco: ReturnType<typeof bancoFalso>, autores: string[]) {
  await banco.salvarGrupo({ contaId: 1, unidade: SLUG, jid: G1, nome: 'G', participantes: 1 }, { ligado: true, por: 'x', agora: new Date(Date.now() - 86_400_000) });
  await banco.gravarMensagens(1, SLUG, autores.map((a, i) => ({ waId: `f${i}`, grupoJid: G1, deMim: false, autorChave: a, autorNome: 'N', tipo: 'texto' as const, texto: 't', arquivoNome: null, mime: null, tamanho: null, citada: null, enviadaEm: new Date(Date.now() - 1000 * (i + 1)) })));
}

test('FOTOS: a fila só tem o que falta (grupo escolhido e quem escreveu, sem lid), e cada passo faz UMA consulta', async () => {
  const { banco, deps, consultas, cdn } = depsDasFotos();
  await comMensagemDe(banco, ['5594900000001', '5594900000002', 'lid:123456789012']);
  assert.equal(await FT.encherAFila(FT.filaDeFotos, deps), 3, 'o grupo + 2 pessoas (o lid não tem como pedir foto)');
  assert.equal(await FT.passoDasFotos(FT.filaDeFotos, deps), 'foto');
  assert.equal(consultas.length + cdn.length >= 1, true);
  assert.equal(FT.filaDeFotos.tamanho, 2, 'um passo = uma foto: nunca laço sobre a fila');
  assert.equal([...banco._fotos.values()].filter((f) => f.estado === 'ok').length, 1);
});

test('FOTOS: a foto do GRUPO vem do endereço da lista (nenhuma consulta de foto à Evolution); a da PESSOA, de uma consulta por telefone; os bytes ficam no banco', async () => {
  const { banco, deps, consultas, cdn } = depsDasFotos();
  FT.filaDeFotos.pedir({ conta: 1, unidade: SLUG, chave: `g:${G1}` });
  FT.filaDeFotos.pedir({ conta: 1, unidade: SLUG, chave: 'p:5594900000001' });
  FT.filaDeFotos.proximaLeitura = Date.now() + 3_600_000; // só a fila que pedi
  assert.equal(await FT.passoDasFotos(FT.filaDeFotos, deps), 'foto');
  assert.deepEqual(consultas, []);
  assert.deepEqual(cdn, ['https://pps.whatsapp.net/grupo.jpg']);
  assert.equal(await FT.passoDasFotos(FT.filaDeFotos, deps), 'foto');
  assert.deepEqual(consultas, ['5594900000001@s.whatsapp.net']);
  const f = banco._fotos.get(`1|p:5594900000001`)!;
  assert.equal(f.estado, 'ok');
  assert.deepEqual([...f.bytes!], [...JPEG]);
  assert.equal(f.mime, 'image/jpeg');
});

test('FOTOS: teto por HORA (padrão 120, de 10 a 300): passou, o passo diz «teto» e não consulta; uma hora depois volta', async () => {
  assert.equal(FT.porHoraDasFotos({}), 120);
  assert.equal(FT.porHoraDasFotos({ CHATWOOT_GRUPOS_FOTOS_POR_HORA: '1' }), 10);
  assert.equal(FT.porHoraDasFotos({ CHATWOOT_GRUPOS_FOTOS_POR_HORA: '99999' }), 300);
  assert.equal(FT.porHoraDasFotos({ CHATWOOT_GRUPOS_FOTOS_POR_HORA: 'lixo' }), 120);
  const { deps, consultas, relogio } = depsDasFotos();
  (deps as { env: NodeJS.ProcessEnv }).env = { ...ENV, CHATWOOT_GRUPOS_FOTOS_POR_HORA: '10' };
  FT.filaDeFotos.proximaLeitura = Date.now() + 3_600_000;
  for (let i = 0; i < 12; i++) FT.filaDeFotos.pedir({ conta: 1, unidade: SLUG, chave: `p:55949000000${String(i).padStart(2, '0')}` });
  const r: string[] = [];
  for (let i = 0; i < 12; i++) r.push(await FT.passoDasFotos(FT.filaDeFotos, deps));
  assert.equal(r.filter((x) => x === 'foto').length, 10);
  assert.equal(r.at(-1), 'teto');
  assert.equal(consultas.length, 10);
  relogio.t += 3_700_000;
  FT.filaDeFotos.proximaLeitura = relogio.t + 3_600_000;
  assert.equal(await FT.passoDasFotos(FT.filaDeFotos, deps), 'foto');
});

test('FOTOS: recusa da Evolution (401/403/404/429) PAUSA 3 h e NÃO grava nada; instância desconectada não grava nada', async () => {
  for (const erro of [401, 403, 404, 429]) {
    FT.filaDeFotos.esquecer();
    const { banco, deps, relogio, consultas } = depsDasFotos({ erro });
    FT.filaDeFotos.proximaLeitura = Date.now() + 3_600_000;
    FT.filaDeFotos.pedir({ conta: 1, unidade: SLUG, chave: 'p:5594900000001' });
    FT.filaDeFotos.pedir({ conta: 1, unidade: SLUG, chave: 'p:5594900000002' });
    assert.equal(await FT.passoDasFotos(FT.filaDeFotos, deps), 'pausado', String(erro));
    assert.equal(banco._fotos.size, 0);
    assert.equal(await FT.passoDasFotos(FT.filaDeFotos, deps), 'pausado');
    relogio.t += FT.PAUSA_MS + 1;
    const antes = consultas.length;
    await FT.passoDasFotos(FT.filaDeFotos, deps);
    assert.equal(consultas.length, antes + 1, 'passadas as 3 h, consulta de novo');
  }
  const { banco, deps } = depsDasFotos({ conectada: false });
  FT.filaDeFotos.esquecer();
  FT.filaDeFotos.proximaLeitura = Date.now() + 3_600_000;
  FT.filaDeFotos.pedir({ conta: 1, unidade: SLUG, chave: 'p:5594900000001' });
  assert.equal(await FT.passoDasFotos(FT.filaDeFotos, deps), 'desconectada');
  assert.equal(banco._fotos.size, 0);
});

test('FOTOS: 10 respostas «sem foto» seguidas SEM nunca ter visto uma foto real pausam 3 h e ficam como «falha» (1 dia), não «sem foto» (7 dias)', async () => {
  const { banco, deps } = depsDasFotos({ fotoDaPessoa: null });
  FT.filaDeFotos.proximaLeitura = Date.now() + 3_600_000;
  for (let i = 0; i < 12; i++) FT.filaDeFotos.pedir({ conta: 1, unidade: SLUG, chave: `p:55949000000${String(i).padStart(2, '0')}` });
  const r: string[] = [];
  for (let i = 0; i < 12; i++) r.push(await FT.passoDasFotos(FT.filaDeFotos, deps));
  assert.equal(r.filter((x) => x === 'sem-foto').length, 10);
  assert.equal(r[10], 'pausado');
  assert.ok([...banco._fotos.values()].every((f) => f.estado === 'falha'));
});

test('FOTOS: depois de ver uma foto real, «sem foto» é verdade e vale 7 dias; a imagem de host estranho, de tipo estranho ou grande demais é recusada', async () => {
  const a = depsDasFotos({ fotoDaPessoa: null });
  FT.filaDeFotos.proximaLeitura = Date.now() + 3_600_000;
  FT.filaDeFotos.viuFotoReal = true;
  FT.filaDeFotos.pedir({ conta: 1, unidade: SLUG, chave: 'p:5594900000001' });
  assert.equal(await FT.passoDasFotos(FT.filaDeFotos, a.deps), 'sem-foto');
  assert.equal(a.banco._fotos.get('1|p:5594900000001')!.estado, 'sem');
  const log: string[] = [];
  assert.equal(await FT.baixarFoto('https://exemplo.malicioso.test/x.jpg', buscarFoto(log)), null);
  assert.deepEqual(log, [], 'host estranho nem é consultado');
  assert.equal(await FT.baixarFoto('https://pps.whatsapp.net/x.html', buscarFoto(log, 'text/html')), null);
  assert.equal(await FT.baixarFoto('https://pps.whatsapp.net/x.jpg', buscarFoto(log, 'image/jpeg', 5_000_000)), null);
  assert.ok(await FT.baixarFoto('https://pps.whatsapp.net/x.jpg', buscarFoto(log)));
});

test('FOTOS: unidade com a chave DESLIGADA não é consultada (o item sai da fila sem rede)', async () => {
  const { banco, deps, consultas } = depsDasFotos();
  (deps as { env: NodeJS.ProcessEnv }).env = {};
  FT.filaDeFotos.proximaLeitura = Date.now() + 3_600_000;
  FT.filaDeFotos.pedir({ conta: 1, unidade: SLUG, chave: 'p:5594900000001' });
  assert.equal(await FT.passoDasFotos(FT.filaDeFotos, deps), 'sem-evolution');
  assert.deepEqual(consultas, []);
  assert.equal(banco._fotos.size, 0);
});
