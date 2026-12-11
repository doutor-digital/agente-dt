/**
 * A leitura do rastreio do n8n pelo chatwoot-capi, sem banco: o casamento do telefone (12 e 13 dígitos), a escolha do clique (janela de 7 dias antes da conversa)
 * e a pergunta «o Kommo já mandou?». Os números e ids são inventados.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chaveDoTelefone,
  comNoMaximoDuasConexoes,
  DIAS_DA_TRAVA_DO_KOMMO,
  diasDaTravaDoKommo,
  ehDaMesmaPessoa,
  escolherCliqueDoRastreio,
  finalDoTelefone,
  rastreioDoAmbiente,
  rastreioDoCapi,
  type FonteDoRastreio,
  type LinhaDeClique,
} from './chatwoot-capi-rastreio.js';

const NASCEU = new Date('2026-12-09T10:00:00Z');
const antes = (horas: number) => new Date(NASCEU.getTime() - horas * 3600_000);
const FONE = '5594900000001'; // 13 dígitos (com o 9)
const FONE_12 = '559400000001'; // o mesmo número como o WhatsApp o entrega (sem o 9)

test('telefone: 12 e 13 dígitos, com e sem 55, com máscara, são a MESMA chave (DDD + 8 últimos); DDD diferente não', () => {
  const k = chaveDoTelefone(FONE);
  assert.equal(k, '9400000001');
  for (const f of [FONE_12, '+55 (94) 90000-0001', '94900000001', '9400000001', '+559400000001']) assert.equal(chaveDoTelefone(f), k, f);
  assert.notEqual(chaveDoTelefone('5591900000001'), k, 'mesmo final, outro DDD');
  assert.equal(chaveDoTelefone('12345'), null);
  assert.equal(chaveDoTelefone(null), null);
  assert.equal(chaveDoTelefone(''), null);
  assert.equal(finalDoTelefone(FONE), '00000001');
});

const clique = (o: Partial<LinhaDeClique>): LinhaDeClique => ({ telefone: FONE_12, ctwaClid: 'clid-1', anuncio: '999', quando: antes(1), ...o });

test('clique do rastreio: o mais recente ANTES da conversa, para a mesma pessoa; o anúncio vai junto', () => {
  const r = escolherCliqueDoRastreio([clique({ ctwaClid: 'velho', quando: antes(48) }), clique({ ctwaClid: 'novo', quando: antes(2), anuncio: '777' }), clique({ ctwaClid: 'meio', quando: antes(24) })], FONE, NASCEU);
  assert.deepEqual(r, { ctwaClid: 'novo', anuncio: '777' });
});

test('clique do rastreio: quem volta por um anúncio NOVO numa conversa velha — vale o clique até a hora do evento (o mais recente), não só o do nascimento da conversa', () => {
  const depois = new Date(NASCEU.getTime() + 20 * 24 * 3600_000); // o evento, 20 dias depois
  const cliques = [clique({ ctwaClid: 'do-nascimento', quando: antes(1) }), clique({ ctwaClid: 'anuncio-novo', quando: new Date(depois.getTime() - 3 * 3600_000) })];
  assert.equal(escolherCliqueDoRastreio(cliques, FONE, NASCEU, depois)?.ctwaClid, 'anuncio-novo');
  assert.equal(escolherCliqueDoRastreio(cliques, FONE, NASCEU)?.ctwaClid, 'do-nascimento', 'sem a hora do evento, vale a janela do nascimento');
  assert.equal(escolherCliqueDoRastreio([clique({ quando: new Date(depois.getTime() + 2 * 3600_000) })], FONE, NASCEU, depois), null, 'depois do evento não conta');
});

test('clique do rastreio: fora da janela NÃO casa — mais de 7 dias antes (pessoa que voltou meses depois), ou mais de 1 h depois da conversa', () => {
  assert.equal(escolherCliqueDoRastreio([clique({ quando: antes(24 * 7 + 1) })], FONE, NASCEU), null);
  assert.deepEqual(escolherCliqueDoRastreio([clique({ quando: antes(24 * 7 - 1) })], FONE, NASCEU)?.ctwaClid, 'clid-1');
  assert.equal(escolherCliqueDoRastreio([clique({ quando: new Date(NASCEU.getTime() + 61 * 60_000) })], FONE, NASCEU), null);
  assert.deepEqual(escolherCliqueDoRastreio([clique({ quando: new Date(NASCEU.getTime() + 30 * 60_000) })], FONE, NASCEU)?.ctwaClid, 'clid-1', 'relógios diferentes: até 1 h depois vale');
});

test('clique do rastreio: TETO DE IDADE contado a partir do EVENTO — conversa nascida há 60 dias (uma conversa por paciente) com um único clique, o do nascimento, NÃO casa; clique de 3 dias antes do evento casa', () => {
  const dia = 24 * 3600_000;
  const evento = new Date(NASCEU.getTime() + 60 * dia); // o paciente volta 60 dias depois, sem clique novo
  assert.equal(escolherCliqueDoRastreio([clique({ ctwaClid: 'do-nascimento', quando: antes(1) })], FONE, NASCEU, evento), null, 'clique de 60 dias atrás não vale');
  assert.equal(escolherCliqueDoRastreio([clique({ ctwaClid: 'do-nascimento', quando: new Date(NASCEU.getTime() + 1 * dia) })], FONE, NASCEU, evento), null, 'nem o do dia seguinte ao nascimento: o que conta é a idade na hora do evento');
  assert.equal(escolherCliqueDoRastreio([clique({ ctwaClid: 'de-3-dias', quando: new Date(evento.getTime() - 3 * dia) })], FONE, NASCEU, evento)?.ctwaClid, 'de-3-dias');
  assert.equal(escolherCliqueDoRastreio([clique({ quando: new Date(evento.getTime() - 7 * dia - 60_000) })], FONE, NASCEU, evento), null, 'um minuto além dos 7 dias');
  assert.equal(escolherCliqueDoRastreio([clique({ quando: new Date(evento.getTime() - 7 * dia + 60_000) })], FONE, NASCEU, evento)?.ctwaClid, 'clid-1', 'um minuto aquém dos 7 dias');
  // o clique velho não esconde um novo: vale o de 3 dias, mesmo com o do nascimento na lista
  assert.equal(escolherCliqueDoRastreio([clique({ ctwaClid: 'do-nascimento', quando: antes(1) }), clique({ ctwaClid: 'de-3-dias', quando: new Date(evento.getTime() - 3 * dia) })], FONE, NASCEU, evento)?.ctwaClid, 'de-3-dias');
});

test('clique do rastreio: outra pessoa, sem ctwa_clid ou sem telefone comparável = null (nunca «o primeiro resultado»)', () => {
  assert.equal(escolherCliqueDoRastreio([clique({ telefone: '5591900000001' })], FONE, NASCEU), null);
  assert.equal(escolherCliqueDoRastreio([clique({ ctwaClid: '  ' }), clique({ ctwaClid: null })], FONE, NASCEU), null);
  assert.equal(escolherCliqueDoRastreio([clique({})], 'sem-telefone', NASCEU), null);
  assert.equal(escolherCliqueDoRastreio([clique({})], FONE, new Date(0)), null);
  assert.equal(escolherCliqueDoRastreio([], FONE, NASCEU), null);
});

test('mesma pessoa: pelo telefone (qualquer formato) ou pelo mesmo clique; telefone vazio não casa com telefone vazio', () => {
  assert.equal(ehDaMesmaPessoa([{ telefone: FONE_12, ctwaClid: null }], FONE, null), true);
  assert.equal(ehDaMesmaPessoa([{ telefone: '5591900000000', ctwaClid: 'X' }], '', 'X'), true, 'sem telefone, o clique basta');
  assert.equal(ehDaMesmaPessoa([{ telefone: '5591900000000', ctwaClid: 'Y' }], FONE, 'X'), false);
  assert.equal(ehDaMesmaPessoa([{ telefone: null, ctwaClid: null }], '', null), false);
});

function fonteFalsa(linhas: Array<Record<string, unknown>>) {
  const pedidos: Array<{ sql: string; params: unknown[] }> = [];
  const fonte: FonteDoRastreio = {
    async consultar<T>(sql: string, ...params: unknown[]) {
      pedidos.push({ sql, params });
      return linhas as T[];
    },
  };
  return { fonte, pedidos };
}

const AGORA = new Date('2026-12-11T12:00:00Z');
const pergunta = (o: Partial<Parameters<ReturnType<typeof rastreioDoCapi>['jaMandadoPeloKommo']>[0]> = {}) => ({ telefone: FONE, ctwaClid: 'meu', evento: 'AddToCart' as const, unidade: 'parauapebas', desde: new Date('2026-11-10T00:00:00Z'), agora: AGORA, ...o });

test('«o Kommo já mandou?»: pergunta o evento certo, os 8 últimos dígitos, a unidade e a data de corte; confirma pela chave inteira (DDD diferente com o mesmo final NÃO conta)', async () => {
  const { fonte, pedidos } = fonteFalsa([{ telefone: '5591900000001', ctwa_clid: 'outro' }]);
  assert.equal(await rastreioDoCapi(fonte).jaMandadoPeloKommo(pergunta()), null);
  assert.match(pedidos[0]!.sql, /from capi_envios/);
  assert.deepEqual(pedidos[0]!.params, ['AddToCart', new Date('2026-11-10T00:00:00Z'), '00000001', 'meu', 'parauapebas', new Date(AGORA.getTime() - 24 * 3600_000), new Date(AGORA.getTime() - 3600_000)]);
  const certo = fonteFalsa([{ telefone: FONE_12, ctwa_clid: 'outro', status: 'enviado' }]);
  assert.equal(await rastreioDoCapi(certo.fonte).jaMandadoPeloKommo(pergunta({ evento: 'Purchase' })), 'enviado');
  const peloClique = fonteFalsa([{ telefone: null, ctwa_clid: 'meu', status: 'enviado' }]);
  assert.equal(await rastreioDoCapi(peloClique.fonte).jaMandadoPeloKommo(pergunta({ telefone: '', evento: 'Purchase' })), 'enviado');
  const vazia = fonteFalsa([]);
  assert.equal(await rastreioDoCapi(vazia.fonte).jaMandadoPeloKommo(pergunta({ evento: 'InitiateCheckout' })), null);
  // só falhou/reservado = «pendente» (o n8n ainda mexe); com um enviado junto, vale o enviado
  const pendente = fonteFalsa([{ telefone: FONE_12, ctwa_clid: 'x', status: 'falhou' }, { telefone: '5591900000001', ctwa_clid: 'y', status: 'enviado' }]);
  assert.equal(await rastreioDoCapi(pendente.fonte).jaMandadoPeloKommo(pergunta()), 'pendente');
  const misto = fonteFalsa([{ telefone: FONE_12, ctwa_clid: 'x', status: 'reservado' }, { telefone: FONE_12, ctwa_clid: 'z', status: 'enviado' }]);
  assert.equal(await rastreioDoCapi(misto.fonte).jaMandadoPeloKommo(pergunta()), 'enviado');
});

test('«o Kommo já mandou?»: o SQL segue o critério do n8n — enviado sempre; falhou só por 24 h (ele reenvia); reservado só por 1 h (depois é execução morta); telefone só da MESMA unidade, clique de qualquer uma', async () => {
  const { fonte, pedidos } = fonteFalsa([]);
  await rastreioDoCapi(fonte).jaMandadoPeloKommo(pergunta());
  const sql = pedidos[0]!.sql.replace(/\s+/g, ' ');
  assert.match(sql, /status = 'enviado'/);
  assert.match(sql, /status = 'falhou' and reservado_em > \$6::timestamptz/);
  assert.match(sql, /status = 'reservado' and reservado_em > \$7::timestamptz/);
  assert.match(sql, /ctwa_clid = \$4 or \(unidade = \$5 and right\(/);
  assert.match(sql, /order by \(status = 'enviado'\) desc.*limit 50/, 'o limit 50 não pode cortar o «enviado»: ele vem primeiro');
  assert.doesNotMatch(sql, /'simulado'/, 'ensaio seco do n8n nunca chegou à Meta: não conta');
});

test('«o Kommo já mandou?»: sem telefone nem clique não há o que comparar (nem consulta); erro de leitura LANÇA', async () => {
  const { fonte, pedidos } = fonteFalsa([]);
  assert.equal(await rastreioDoCapi(fonte).jaMandadoPeloKommo(pergunta({ telefone: undefined, ctwaClid: null })), null);
  assert.equal(pedidos.length, 0);
  const quebrada: FonteDoRastreio = { consultar: async () => Promise.reject(new Error('banco fora')) };
  await assert.rejects(() => rastreioDoCapi(quebrada).jaMandadoPeloKommo(pergunta()), /banco fora/);
  await assert.rejects(() => rastreioDoCapi(quebrada).cliqueDoTelefone({ telefone: FONE, numero: '1', conversaCriadaEm: NASCEU }), /banco fora/);
});

test('clique pelo rastreio: consulta o NÚMERO da caixa e a janela [evento − 7 dias, evento + 1 h] (sem a hora do evento, o nascimento da conversa), e escolhe pelo casamento inteiro', async () => {
  const { fonte, pedidos } = fonteFalsa([
    { telefone: '5591900000001', ctwa_clid: 'outra-pessoa-mesmo-final', ad_id: '1', quando: antes(1) },
    { telefone: FONE_12, ctwa_clid: 'certo', ad_id: '2', quando: antes(3) },
  ]);
  const r = await rastreioDoCapi(fonte).cliqueDoTelefone({ telefone: FONE, numero: '1143000000001', conversaCriadaEm: NASCEU });
  assert.deepEqual(r, { ctwaClid: 'certo', anuncio: '2' });
  assert.match(pedidos[0]!.sql, /from ctwa_eventos/);
  assert.match(pedidos[0]!.sql, /phone_number_id = \$1/);
  assert.deepEqual(pedidos[0]!.params, ['1143000000001', new Date(NASCEU.getTime() - 7 * 24 * 3600_000), new Date(NASCEU.getTime() + 3600_000), '00000001']);
  // com a hora do evento a janela vai até ela (+1 h)
  const ate = new Date(NASCEU.getTime() + 5 * 24 * 3600_000);
  await rastreioDoCapi(fonte).cliqueDoTelefone({ telefone: FONE, numero: '1143000000001', conversaCriadaEm: NASCEU, ate });
  assert.deepEqual(pedidos[1]!.params[2], new Date(ate.getTime() + 3600_000));
  assert.deepEqual(pedidos[1]!.params[1], new Date(ate.getTime() - 7 * 24 * 3600_000), 'o começo da janela também anda com o evento (teto de idade de 7 dias)');
  assert.match(pedidos[0]!.sql.replace(/\s+/g, ' '), /order by 4 desc limit 50/);
  // telefone que não dá para comparar: nem consulta
  const nada = fonteFalsa([]);
  assert.equal(await rastreioDoCapi(nada.fonte).cliqueDoTelefone({ telefone: '', numero: '1', conversaCriadaEm: NASCEU }), null);
  assert.equal(nada.pedidos.length, 0);
});

test('o rastreio do ambiente: sem RASTREIO_DATABASE_URL é null; o prazo da trava é 30 dias e aceita só 1 a 365', () => {
  assert.equal(rastreioDoAmbiente({} as NodeJS.ProcessEnv), null);
  assert.equal(rastreioDoAmbiente({ RASTREIO_DATABASE_URL: '  ' } as unknown as NodeJS.ProcessEnv), null);
  assert.equal(DIAS_DA_TRAVA_DO_KOMMO, 30);
  assert.equal(diasDaTravaDoKommo({} as NodeJS.ProcessEnv), 30);
  assert.equal(diasDaTravaDoKommo({ CHATWOOT_CAPI_TRAVA_KOMMO_DIAS: '14' } as unknown as NodeJS.ProcessEnv), 14);
  for (const ruim of ['0', '-3', '400', 'abc', '2.5', '']) assert.equal(diasDaTravaDoKommo({ CHATWOOT_CAPI_TRAVA_KOMMO_DIAS: ruim } as unknown as NodeJS.ProcessEnv), 30, ruim);
});

test('banco do rastreio: connection_limit=2 entra na URL (e só se ela não trouxer um), sem mexer na senha nem no resto; URL que não dá para ler segue como veio', () => {
  const base = 'postgresql://leitor:s%40nha%2Fcom%23simbolos@127.0.0.1:5432/falso';
  const com = new URL(comNoMaximoDuasConexoes(base));
  assert.equal(com.searchParams.get('connection_limit'), '2');
  assert.equal(com.password, 's%40nha%2Fcom%23simbolos', 'a senha com símbolos continua igual');
  assert.equal(com.username, 'leitor');
  assert.equal(com.host, '127.0.0.1:5432');
  assert.equal(com.pathname, '/falso');
  assert.equal(new URL(comNoMaximoDuasConexoes(`${base}?sslmode=require`)).searchParams.get('sslmode'), 'require');
  assert.equal(new URL(comNoMaximoDuasConexoes(`${base}?connection_limit=5`)).searchParams.get('connection_limit'), '5', 'quem já escolheu um limite fica com o dele');
  assert.equal(comNoMaximoDuasConexoes('isto não é uma url'), 'isto não é uma url');
});
