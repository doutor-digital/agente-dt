/**
 * Tela «Relatórios»: as regras puras (lead novo × retorno, rótulos, período pedido, contas ligadas) e os guardas do SQL da leitura (fuso, canais, só leitura).
 * Todos os nomes e números abaixo são inventados.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  MAX_DIAS,
  contasDosRelatorios,
  diaValido,
  ehCaixaDeAnuncio,
  ehRetorno,
  hojeEmBelem,
  montarLinha,
  relatoriosLigadosNaConta,
  resolverPeriodo,
  rotuloDoCanal,
  type LinhaBruta,
} from './relatorio-leads.js';

const bruta = (o: Partial<LinhaBruta> = {}): LinhaBruta => ({
  id: 1, t: '2026-12-07 21:24', u: '2026-12-08 08:22', nome: 'Maria Teste', canalId: 3, canalTipo: 'Channel::Whatsapp', canalNome: 'WhatsApp oficial · 11 1111-1111',
  etapa: null, atendente: null, anuncio: false, kommo: false, kommoCriadoEm: null, anterior: false, ...o,
});

// ── lead novo × retorno ─────────────────────────────────────────────────────────────────────────────

test('lead que nunca conversou antes e não veio do Kommo é NOVO', () => {
  assert.equal(ehRetorno(bruta()), false);
});

test('contato com conversa mais antiga na conta é RETORNO', () => {
  assert.equal(ehRetorno(bruta({ anterior: true })), true);
});

test('paciente antigo do Kommo (lead criado num dia ANTERIOR ao da conversa) é RETORNO', () => {
  assert.equal(ehRetorno(bruta({ kommo: true, kommoCriadoEm: '2026-05-28' })), true);
  // o dia anterior já conta: a data do Kommo traz só o dia, não a hora
  assert.equal(ehRetorno(bruta({ kommo: true, kommoCriadoEm: '2026-12-06' })), true);
});

test('lead que nasceu no Kommo NO MESMO DIA da conversa (o MESMO primeiro contato) continua NOVO: a migração só pôs o marcador depois', () => {
  assert.equal(ehRetorno(bruta({ kommo: true, kommoCriadoEm: '2026-12-07' })), false);
  // criado no Kommo DEPOIS do dia da conversa também é o mesmo contato
  assert.equal(ehRetorno(bruta({ kommo: true, kommoCriadoEm: '2026-12-08' })), false);
});

test('o dia vem do fuso de Belém: conversa às 00:05 de 08/12 com lead do Kommo de 07/12 é retorno; às 23:55 de 07/12 é novo', () => {
  assert.equal(ehRetorno(bruta({ t: '2026-12-08 00:05', kommo: true, kommoCriadoEm: '2026-12-07' })), true);
  assert.equal(ehRetorno(bruta({ t: '2026-12-07 23:55', kommo: true, kommoCriadoEm: '2026-12-07' })), false);
});

test('marcado como do Kommo mas sem a data de criação: vale o marcador (retorno)', () => {
  assert.equal(ehRetorno(bruta({ kommo: true, kommoCriadoEm: null })), true);
});

test('a conversa anterior vale mesmo quando o Kommo diz que o lead é de agora', () => {
  assert.equal(ehRetorno(bruta({ anterior: true, kommo: true, kommoCriadoEm: '2026-12-07' })), true);
});

test('uma data do Kommo que não é AAAA-MM-DD não derruba a regra (vale o marcador)', () => {
  assert.equal(ehRetorno(bruta({ kommo: true, kommoCriadoEm: '28/05/2026' })), true);
  assert.equal(ehRetorno(bruta({ kommo: true, kommoCriadoEm: 'lixo' })), true);
  assert.equal(ehRetorno(bruta({ kommo: true, kommoCriadoEm: '2026-12-31', t: '2027-01-02 10:00' })), true);
  assert.equal(ehRetorno(bruta({ kommo: true, kommoCriadoEm: '2026-02-31', t: '2026-12-07 10:00' })), true, '31/02 não existe: vale o marcador, não uma comparação de texto');
  assert.equal(ehRetorno(bruta({ kommo: true, kommoCriadoEm: '2026-02-31', t: '2026-02-20 10:00' })), true, 'mesmo com a conversa ANTES do «31/02»: sem data legível = retorno');
});

// ── a linha que a tela recebe ───────────────────────────────────────────────────────────────────────

test('rótulo do canal: WhatsApp e Anúncios com os 4 últimos dígitos do NOME da caixa; Instagram e Facebook pelo tipo', () => {
  assert.equal(rotuloDoCanal('Channel::Whatsapp', 'WhatsApp oficial · 11 1111-5883'), 'WhatsApp · 5883');
  assert.equal(rotuloDoCanal('Channel::Whatsapp', 'WhatsApp anúncios · 11 2222-0153'), 'Anúncios · 0153');
  assert.equal(rotuloDoCanal('Channel::Whatsapp', 'Caixa sem número'), 'WhatsApp');
  assert.equal(rotuloDoCanal('Channel::Instagram', 'qualquer'), 'Instagram');
  assert.equal(rotuloDoCanal('Channel::FacebookPage', 'qualquer'), 'Facebook');
});

test('origem: «Anúncio» pela etiqueta OU pela caixa de anúncios; senão «Orgânico»', () => {
  assert.equal(montarLinha(bruta({ anuncio: true })).o, 'Anúncio');
  assert.equal(montarLinha(bruta({ canalNome: 'WhatsApp anúncios · 11 2222-0153' })).o, 'Anúncio');
  assert.equal(montarLinha(bruta()).o, 'Orgânico');
  assert.equal(ehCaixaDeAnuncio('WhatsApp ANUNCIOS'), true);
});

test('etapa e atendente vazios viram «Sem etapa» e «Sem atendente»; nome vazio vira «Sem nome» e passa de 40 letras é cortado', () => {
  const l = montarLinha(bruta({ etapa: '  ', atendente: null, nome: '   ' }));
  assert.equal(l.e, 'Sem etapa');
  assert.equal(l.a, 'Sem atendente');
  assert.equal(l.n, 'Sem nome');
  assert.equal(montarLinha(bruta({ nome: 'x'.repeat(90) })).n.length, 40);
  const cheia = montarLinha(bruta({ etapa: 'Agendado', atendente: 'Bia da Silva' }));
  assert.deepEqual([cheia.e, cheia.a], ['Agendado', 'Bia da Silva']);
});

test('a linha tem exatamente os campos da prévia aprovada (id,t,u,n,c,o,e,a) mais r, e NENHUM telefone ou e-mail', () => {
  const l = montarLinha(bruta({ kommo: true, kommoCriadoEm: '2026-10-28' }));
  assert.deepEqual(Object.keys(l).sort(), ['a', 'c', 'e', 'id', 'n', 'o', 'r', 't', 'u']);
  assert.equal(l.r, true);
});

// ── o período pedido ────────────────────────────────────────────────────────────────────────────────

test('hoje em Belém: 01:30 UTC de 08/12 ainda é 07/12 em Belém; 03:00 UTC já é 08/12', () => {
  assert.equal(hojeEmBelem(Date.parse('2026-12-08T01:30:00Z')), '2026-12-07');
  assert.equal(hojeEmBelem(Date.parse('2026-12-08T03:00:00Z')), '2026-12-08');
  assert.equal(hojeEmBelem(Date.parse('2026-12-08T14:00:00Z')), '2026-12-08');
});

test('dia válido é só AAAA-MM-DD que existe', () => {
  assert.equal(diaValido('2026-12-07'), '2026-12-07');
  for (const ruim of ['2026-02-30', '2026-13-01', '07/12/2026', '', null, undefined, 20261207, '2026-12-07T10:00:00Z']) assert.equal(diaValido(ruim), null, String(ruim));
});

test('período: de depois de ate troca os dois; o que passa de hoje vira hoje; datas ruins são erro', () => {
  assert.deepEqual(resolverPeriodo('2026-12-07', '2026-12-01', '2026-12-08'), { ok: true, de: '2026-12-01', ate: '2026-12-07' });
  assert.deepEqual(resolverPeriodo('2026-12-01', '2027-01-30', '2026-12-08'), { ok: true, de: '2026-12-01', ate: '2026-12-08' });
  assert.equal(resolverPeriodo('2030-01-01', '2030-02-01', '2026-12-08').ok, false, 'período inteiro no futuro: erro, não os dados de hoje');
  assert.deepEqual(resolverPeriodo('2026-12-08', '2030-02-01', '2026-12-08'), { ok: true, de: '2026-12-08', ate: '2026-12-08' });
  assert.equal(resolverPeriodo('lixo', '2026-12-01', '2026-12-08').ok, false);
  assert.equal(resolverPeriodo(undefined, undefined, '2026-12-08').ok, false);
});

test('período: até 400 dias passa; 401 é recusado', () => {
  const hoje = '2026-12-08';
  const fim = hoje;
  const ini400 = new Date(Date.parse(`${fim}T12:00:00Z`) - (MAX_DIAS - 1) * 86_400_000).toISOString().slice(0, 10);
  const ini401 = new Date(Date.parse(`${fim}T12:00:00Z`) - MAX_DIAS * 86_400_000).toISOString().slice(0, 10);
  assert.equal(resolverPeriodo(ini400, fim, hoje).ok, true);
  assert.equal(resolverPeriodo(ini401, fim, hoje).ok, false);
});

// ── as contas com a tela ────────────────────────────────────────────────────────────────────────────

test('CHATWOOT_RELATORIOS_CONTAS: lista de ids; vazia, ausente ou com lixo = desligada', () => {
  assert.deepEqual(contasDosRelatorios({ CHATWOOT_RELATORIOS_CONTAS: '1, 7;3 1' } as NodeJS.ProcessEnv), [1, 7, 3]);
  assert.deepEqual(contasDosRelatorios({} as NodeJS.ProcessEnv), []);
  assert.deepEqual(contasDosRelatorios({ CHATWOOT_RELATORIOS_CONTAS: ' ' } as NodeJS.ProcessEnv), []);
  assert.deepEqual(contasDosRelatorios({ CHATWOOT_RELATORIOS_CONTAS: 'a,0,-2,1.5' } as NodeJS.ProcessEnv), []);
  assert.equal(relatoriosLigadosNaConta(1, { CHATWOOT_RELATORIOS_CONTAS: '1' } as NodeJS.ProcessEnv), true);
  assert.equal(relatoriosLigadosNaConta(2, { CHATWOOT_RELATORIOS_CONTAS: '1' } as NodeJS.ProcessEnv), false);
  assert.equal(relatoriosLigadosNaConta(1, {} as NodeJS.ProcessEnv), false);
});

// ── o SQL da leitura (o arquivo que o João aplica no banco) ─────────────────────────────────────────

const SQL = readFileSync(fileURLToPath(new URL('../../../ops/sql/2026-12-08-relatorio-leads-funcoes.sql', import.meta.url)), 'utf8');
const SQL_SEM_COMENTARIO = SQL.replace(/--.*$/gm, '');

test('SQL, FUSO: toda conversão de hora diz primeiro «isto é UTC» e só depois mostra em Belém (só `AT TIME ZONE America/Belem` somaria 3 h: 29 leads em vez de 37 em 07/12)', () => {
  const todas = SQL_SEM_COMENTARIO.match(/AT TIME ZONE 'America\/Belem'/g) ?? [];
  assert.ok(todas.length >= 5, 'a conversão para Belém tem de estar nas horas e nos limites do dia');
  // cada «AT TIME ZONE 'America/Belem'» de MOSTRAR a hora vem logo depois de «AT TIME ZONE 'UTC')»
  const mostrando = SQL_SEM_COMENTARIO.match(/AT TIME ZONE 'UTC'\) AT TIME ZONE 'America\/Belem'/g) ?? [];
  // os que não são «UTC → Belém» são os limites do dia («p_de::timestamp AT TIME ZONE 'America/Belem'», Belém → UTC), que é o sentido certo ali
  const limites = SQL_SEM_COMENTARIO.match(/::timestamp AT TIME ZONE 'America\/Belem'\) AT TIME ZONE 'UTC'/g) ?? [];
  assert.equal(mostrando.length + limites.length, todas.length, 'nenhuma conversão ficou só com America/Belem');
  assert.ok(mostrando.length >= 3, 't, u e o início da conta passam por UTC → Belém');
  assert.equal(limites.length, 2, 'os dois limites do dia (início e fim) vão de Belém para UTC');
});

test('SQL, CANAIS: só WhatsApp, Instagram e Facebook (canal API = treinamento, histórico e número desligado ficam fora) e só a conta pedida', () => {
  assert.equal((SQL_SEM_COMENTARIO.match(/i\.channel_type IN \('Channel::Whatsapp', 'Channel::Instagram', 'Channel::FacebookPage'\)/g) ?? []).length, 2, 'as duas funções filtram o canal');
  assert.ok(!/Channel::Api/.test(SQL_SEM_COMENTARIO));
  assert.ok(/c\.account_id = p_conta/.test(SQL_SEM_COMENTARIO));
});

test('SQL, SÓ LEITURA: nada de INSERT/UPDATE/DELETE/DROP/TRUNCATE/ALTER dentro das funções; só o usuário de leitura executa; sem telefone nem e-mail nas colunas', () => {
  assert.ok(!/\b(INSERT|UPDATE|DELETE|TRUNCATE|ALTER)\b/i.test(SQL_SEM_COMENTARIO.replace(/CREATE OR REPLACE/g, '')));
  // o único DROP é o da própria função (a assinatura mudou durante a revisão); nenhum DROP de tabela, índice, papel ou dado
  assert.ok(!/DROP\s/i.test(SQL_SEM_COMENTARIO.replace(/DROP FUNCTION IF EXISTS public\.relatorio_leads\(integer, date, date\);/i, '')));
  assert.match(SQL_SEM_COMENTARIO, /REVOKE ALL ON FUNCTION public\.relatorio_leads\(integer, date, date\) FROM PUBLIC/);
  assert.match(SQL_SEM_COMENTARIO, /GRANT EXECUTE ON FUNCTION public\.relatorio_leads\(integer, date, date\) TO agente_metricas_leitura/);
  assert.ok(!/phone_number|\bemail\b|identifier/i.test(SQL_SEM_COMENTARIO), 'a leitura não toca telefone nem e-mail');
  assert.ok(/SECURITY DEFINER/.test(SQL_SEM_COMENTARIO) && /SET search_path/.test(SQL_SEM_COMENTARIO));
});

test('SQL, NOVO × RETORNO: a função devolve os FATOS (conversa anterior, marcador do Kommo e a data dele); a decisão fica no TS testado acima', () => {
  assert.match(SQL_SEM_COMENTARIO, /kommo_lead_id/);
  assert.match(SQL_SEM_COMENTARIO, /kommo_criado_em/);
  assert.match(SQL_SEM_COMENTARIO, /\(p\.created_at, p\.id\) < \(c\.created_at, c\.id\)/);
  assert.match(SQL_SEM_COMENTARIO, /tg\.name LIKE 'kommo-%'/);
});
