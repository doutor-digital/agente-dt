/**
 * A entrada dos Grupos: o aviso `messages.upsert` da Evolution vira linha SÓ para grupo ESCOLHIDO, com a chave ligada. Nada vai ao Chatwoot (a rede aqui é proibida) e nenhum robô enxerga grupo.
 * Tudo INVENTADO (o repositório é público).
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

process.env.DATABASE_URL ??= 'postgresql://falso:falso@127.0.0.1:1/falso';
process.env.KOMMO_SUBDOMAIN ??= 'teste';
process.env.KOMMO_ACCESS_TOKEN ??= 'token-falso-de-teste';
process.env.OPENAI_API_KEY ??= 'sk-falso-de-teste-123';
process.env.SESSION_JWT_SECRET ??= 'segredo-falso-de-teste-com-tamanho-suficiente-123456';
process.env.CHATWOOT_API_TOKEN = 'token-da-conta';
process.env.CHATWOOT_CONTA_ID = '1';
process.env.CHATWOOT_URL = 'https://chatwoot.exemplo.test';

const chamadasDeRede: string[] = [];
globalThis.fetch = (async (url: string | URL | Request) => {
  chamadasDeRede.push(String(url));
  throw new Error('rede proibida neste teste');
}) as typeof fetch;

const E = await import('./crm-grupos-entrada.js');
const { bancoFalso } = await import('./crm-grupos-banco-falso.js');
const { aplicarConfigs, SEMENTE_PARAUAPEBAS } = await import('./chatwoot-unidades.js');
const { esquecerContextoDoAmbiente } = await import('../mcp-remoto/chatwoot.js');
const { _esquecerParaTeste } = await import('./automacoes-estado.js').then((m) => ({ _esquecerParaTeste: m._esquecerOBancoParaTeste }));
const Lida = await import('./chatwoot-lida.js');
import { manterOLacoVivoNoArquivo } from './laco-vivo-de-teste.js';
manterOLacoVivoNoArquivo();

const SLUG = 'doutor-hernia-parauapebas';
const G1 = '120363000000000001@g.us';
const G2 = '120363000000000002@g.us';
const TS = Math.floor(Date.now() / 1000) - 600;
const upsert = (jid: string, id: string, extra: Record<string, unknown> = {}, instancia = 'parauapebas-unidade', evento = 'messages.upsert') => ({
  event: evento,
  instance: instancia,
  data: { key: { id, fromMe: false, remoteJid: jid, participant: '98765432100001@lid', participantAlt: '5594900000001@s.whatsapp.net' }, pushName: 'Maria Teste', messageType: 'conversation', messageTimestamp: TS, message: { conversation: `texto ${id}` }, ...extra },
});

let banco: ReturnType<typeof bancoFalso>;
let fotosPedidas: string[];
const deps = (env: NodeJS.ProcessEnv = { CHATWOOT_GRUPOS_SLUGS: SLUG }) => ({ env, agora: () => Date.now(), banco, contaDoAmbiente: () => 1, pedirFoto: (_c: number, _u: string, chave: string) => void fotosPedidas.push(chave) });
const SALVO = { ...process.env };

beforeEach(async () => {
  aplicarConfigs([SEMENTE_PARAUAPEBAS]);
  esquecerContextoDoAmbiente();
  _esquecerParaTeste();
  E.gruposLigados._esquecer();
  E._esquecerOsContadoresDosGrupos();
  banco = bancoFalso();
  fotosPedidas = [];
  chamadasDeRede.length = 0;
  process.env.CHATWOOT_GRUPOS_SLUGS = SLUG;
  await banco.salvarGrupo({ contaId: 1, unidade: SLUG, jid: G1, nome: 'Grupo Um', participantes: 5 }, { ligado: true, por: 'Ana (1)', agora: new Date(Date.now() - 86_400_000) });
  await banco.salvarGrupo({ contaId: 1, unidade: SLUG, jid: G2, nome: 'Grupo Dois', participantes: 7 }, null); // conhecido, NÃO escolhido
  banco.chamadas.length = 0;
});
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in SALVO)) delete process.env[k];
  Object.assign(process.env, SALVO);
});

test('grupo ESCOLHIDO: a mensagem é gravada (uma vez só); o aviso repetido não duplica; a foto de quem escreveu é pedida', async () => {
  assert.equal(await E.registrarGrupoDoWebhook(upsert(G1, 'M1'), deps()), 1);
  assert.equal(await E.registrarGrupoDoWebhook(upsert(G1, 'M1'), deps()), 0, 'o mesmo aviso de novo');
  assert.equal(banco._msgs.length, 1);
  assert.equal(banco._msgs[0]!.texto, 'texto M1');
  assert.equal(banco._msgs[0]!.autorChave, '5594900000001');
  assert.deepEqual(fotosPedidas, ['p:5594900000001']);
});

test('a gestão liga um grupo ENQUANTO a lista dos escolhidos está sendo relida: a mensagem seguinte já vale (a leitura velha não decide)', async () => {
  const velho = banco.todosLigados.bind(banco);
  let soltar!: () => void;
  banco.todosLigados = () => new Promise((ok) => { soltar = () => void velho().then(ok); });
  const lendo = E.gruposLigados.tem(banco, 1, SLUG, G2, Date.now()); // começa a leitura (do estado de ANTES: só o G1 está ligado)
  await banco.salvarGrupo({ contaId: 1, unidade: SLUG, jid: G2, nome: 'Grupo Dois', participantes: 7 }, { ligado: true, por: 'Ana (1)', agora: new Date() });
  E.gruposLigados.invalidar();
  banco.todosLigados = velho;
  const depois = E.gruposLigados.tem(banco, 1, SLUG, G2, Date.now());
  soltar();
  assert.equal(await lendo, false, 'a pergunta que já estava no ar vê o estado velho (inevitável)');
  assert.equal(await depois, true, 'a seguinte espera a leitura nova');
});

test('grupo NÃO escolhido (mesmo conhecido): nada é gravado e nada é pedido', async () => {
  assert.equal(await E.registrarGrupoDoWebhook(upsert(G2, 'M2'), deps()), 0);
  assert.equal(await E.registrarGrupoDoWebhook(upsert('120363000000000099@g.us', 'M3'), deps()), 0);
  assert.equal(banco._msgs.length, 0);
  assert.deepEqual(fotosPedidas, []);
  assert.equal(E._contadoresDosGrupos().naoEscolhido, 2);
});

test('conversa INDIVIDUAL e todo outro evento (leitura, presença, entrega) são ignorados sem tocar no banco', async () => {
  assert.equal(await E.registrarGrupoDoWebhook(upsert('5594900000001@s.whatsapp.net', 'I1'), deps()), 0);
  assert.equal(E._contadoresDosGrupos().individual, 1);
  for (const ev of ['messages.update', 'presence.update', 'send.message', 'connection.update']) assert.equal(await E.registrarGrupoDoWebhook(upsert(G1, 'M9', {}, 'parauapebas-unidade', ev), deps()), 0, ev);
  assert.equal(banco._msgs.length, 0);
  assert.deepEqual(banco.chamadas, [], 'nenhum desses leu o banco');
});

test('chave DESLIGADA (padrão): nem lê o corpo, nem toca no banco', async () => {
  assert.equal(await E.registrarGrupoDoWebhook(upsert(G1, 'M1'), deps({})), 0);
  assert.equal(await E.registrarGrupoDoWebhook(upsert(G1, 'M1'), deps({ CHATWOOT_GRUPOS_SLUGS: 'outra-unidade' })), 0);
  assert.deepEqual(banco.chamadas, []);
  assert.equal(banco._msgs.length, 0);
});

test('instância desconhecida (de outra clínica ou de ninguém): ignorada', async () => {
  assert.equal(await E.registrarGrupoDoWebhook(upsert(G1, 'M1', {}, 'instancia-de-outra-clinica'), deps()), 0);
  assert.equal(await E.registrarGrupoDoWebhook({ event: 'messages.upsert', data: {} }, deps()), 0);
  assert.equal(banco._msgs.length, 0);
});

test('mensagem NOSSA (fromMe) entra como «de mim», sem pedir foto; reação e mensagem que não abriu ficam de fora', async () => {
  assert.equal(await E.registrarGrupoDoWebhook(upsert(G1, 'M5', { key: { id: 'M5', fromMe: true, remoteJid: G1 } }), deps()), 1);
  assert.equal(banco._msgs[0]!.deMim, true);
  assert.deepEqual(fotosPedidas, []);
  assert.equal(await E.registrarGrupoDoWebhook(upsert(G1, 'M6', { message: { reactionMessage: { text: '👍' } } }), deps()), 0);
  assert.equal(await E.registrarGrupoDoWebhook(upsert(G1, 'M7', { message: { secretEncryptedMessage: {} } }), deps()), 0);
  assert.equal(banco._msgs.length, 1);
});

test('lista de avisos em `data` (várias mensagens de uma vez) também é tratada', async () => {
  const corpo = { event: 'messages.upsert', instance: 'parauapebas-unidade', data: [upsert(G1, 'L1').data, upsert(G2, 'L2').data, upsert(G1, 'L3').data] };
  assert.equal(await E.registrarGrupoDoWebhook(corpo, deps()), 2);
});

test('o aviso passa pelo webhook real (`lidaEvolutionHandler`) sem tocar na rede (chave desligada: o padrão)', () => {
  const chamar = (corpo: unknown) => {
    const r = { status: 200, corpo: undefined as unknown };
    const res = { status: (n: number) => ((r.status = n), { json: (c: unknown) => void (r.corpo = c) }), json: (c: unknown) => void (r.corpo = c) };
    Lida.lidaEvolutionHandler({ query: { k: Lida.chaveDaLida('token-da-conta') }, body: corpo } as never, res as never);
    return r;
  };
  delete process.env.CHATWOOT_GRUPOS_SLUGS;
  assert.equal(chamar(upsert(G1, 'W1')).status, 200);
  assert.equal(chamar({ ...upsert(G1, 'W2'), instance: 'parauapebas-unidade' }).status, 200);
  assert.deepEqual(chamadasDeRede, [], 'um aviso de grupo nunca vira chamada ao Chatwoot nem a ninguém');
  // e os OUTROS leitores do mesmo webhook (leitura, entrega, contagem de status) nem olham um `messages.upsert`: a lista de eventos da instância pode crescer sem mudar o que eles fazem
  const aviso = upsert(G1, 'W3');
  assert.equal(Lida.avisoDaLeitura(aviso), null);
  assert.deepEqual(Lida.avisosDaEntrega(aviso), []);
  assert.deepEqual(Lida.contarStatus(aviso), { entregas: 0, leituras: 0 });
});

test('NENHUM ROBÔ ENXERGA GRUPO: os módulos dos Grupos não importam Sofia, régua, demora, CAPI, cartão, Kommo nem agente, e nada escreve no Chatwoot', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const arquivos = [...readdirSync(dir).filter((f) => /^crm-grupos-.*\.ts$/.test(f) && !/\.test\.ts$|banco-falso/.test(f)).map((f) => join(dir, f)), join(dir, '..', 'controllers', 'crm-grupos.controller.ts')];
  assert.ok(arquivos.length >= 8);
  for (const a of arquivos) {
    const fonte = readFileSync(a, 'utf8');
    const imports = [...fonte.matchAll(/from '([^']+)'/g)].map((m) => m[1]!);
    for (const i of imports) assert.ok(!/chatwoot-(ia|sofia|regua|demora|capi|cartao|origem|agenda|contexto|trava|lista|duplicados|rodizio|presenca)|crm-demora|crm-tarefas|kommo|\/agent\/|webhook\.controller|alerta-whatsapp/.test(i), `${a} importa ${i}`);
    assert.ok(!/\bchamar\b|chamarDireto/.test(fonte.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), `${a} escreve/lê o Chatwoot por «chamar»`);
  }
});
