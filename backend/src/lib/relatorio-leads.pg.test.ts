/**
 * As funções de leitura da tela «Relatórios» (ops/sql/2026-12-08-relatorio-leads-funcoes.sql) contra um Postgres de VERDADE, com um mini Chatwoot inventado
 * (tabelas com os mesmos nomes e colunas que o SQL usa). Prova o que o texto do SQL não prova: o FUSO nas bordas do dia (23:59:59 e 00:00 de Belém), os canais
 * que ficam fora, a conta que não vaza, os fatos de «novo × retorno» e que o usuário de leitura chama a função mas NÃO lê as tabelas.
 *
 * Só roda com `RELATORIO_TESTE_PG=1` e um DATABASE_URL LOCAL de um Postgres onde se pode criar banco (o da CI «Postgres de verdade»):
 *   RELATORIO_TESTE_PG=1 DATABASE_URL=postgresql://postgres:teste@127.0.0.1:5432/postgres pnpm exec tsx --test src/lib/relatorio-leads.pg.test.ts
 * Cria o próprio banco `relatorio_teste_<número>` e o apaga no fim (só esse). Nenhum dado real.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { _esquecerLeitorDoCrm, _fecharLeitorDoCrm, leitorDoCrmDoAmbiente } from './instagram-credencial.js';
import { montarLinha } from './relatorio-leads.js';

const base = process.env.DATABASE_URL ?? '';
const ligado = process.env.RELATORIO_TESTE_PG === '1' && /127\.0\.0\.1|localhost/.test(base);

const SQL = readFileSync(fileURLToPath(new URL('../../../ops/sql/2026-12-08-relatorio-leads-funcoes.sql', import.meta.url)), 'utf8').replace(/--.*$/gm, '');
/** Parte o arquivo em comandos sem quebrar os corpos `$function$ … $function$` (têm «;» dentro). */
function comandos(sql: string): string[] {
  const corpos: string[] = [];
  const sem = sql.replace(/\$function\$[\s\S]*?\$function\$/g, (m) => `__CORPO${corpos.push(m) - 1}__`);
  return sem.split(';').map((s) => s.trim()).filter(Boolean).map((s) => s.replace(/__CORPO(\d+)__/g, (_, i) => corpos[Number(i)]!));
}

const ESQUEMA = [
  `CREATE TABLE inboxes (id int primary key, account_id int, name varchar, channel_type varchar)`,
  `CREATE TABLE contacts (id int primary key, account_id int, name varchar, custom_attributes jsonb default '{}')`,
  `CREATE TABLE users (id int primary key, name varchar)`,
  `CREATE TABLE conversations (id int primary key, account_id int, inbox_id int, contact_id bigint, assignee_id int, created_at timestamp, last_activity_at timestamp, custom_attributes jsonb default '{}')`,
  `CREATE TABLE tags (id int primary key, name varchar)`,
  `CREATE TABLE taggings (id serial primary key, tag_id int, taggable_type varchar, taggable_id int, context varchar)`,
];
const DADOS = [
  `INSERT INTO inboxes VALUES (3,1,'WhatsApp oficial · 11 1111-5883','Channel::Whatsapp'),(10,1,'WhatsApp anúncios · 11 2222-0153','Channel::Whatsapp'),(7,1,'conta_ig','Channel::Instagram'),(8,1,'Pagina','Channel::FacebookPage'),(5,1,'Treinamento','Channel::Api'),(2,1,'Desligado','Channel::Api'),(20,2,'Outra clínica','Channel::Whatsapp')`,
  `INSERT INTO users VALUES (4,'Bia Atendente')`,
  // contatos: 1 novo; 2 antigo do Kommo; 3 do Kommo que nasceu NO MESMO DIA da conversa (data como o Kommo grava: DD/MM/AAAA); 4 já conversou antes; 5/6 só para as bordas; 9 de outra conta
  `INSERT INTO contacts VALUES (1,1,'Novo Um',default),(2,1,'Antigo Kommo','{"kommo_lead_id":"900","kommo_criado_em":"09/09/2026"}'),(3,1,'Kommo De Agora','{"kommo_lead_id":"901","kommo_criado_em":"07/12/2026"}'),(4,1,'Voltou',default),(5,1,'Borda Meia Noite','{"kommo_lead_id":"902","kommo_criado_em":"31/02/xx"}'),(6,1,'Borda Ontem',default),(7,1,'Instagram',default),(8,1,'Treino',default),(9,2,'Outra Conta',default)`,
  // 07/12 em Belém = de 2026-12-07 03:00 UTC até 2026-12-08 02:59:59 UTC
  `INSERT INTO conversations (id,account_id,inbox_id,contact_id,assignee_id,created_at,last_activity_at,custom_attributes) VALUES
    (1,1,3,1,NULL,'2026-12-08 02:59:59','2026-12-08 11:00:00','{}'),
    (2,1,10,5,NULL,'2026-12-08 03:00:00','2026-12-08 03:10:00','{}'),
    (3,1,7,7,NULL,'2026-12-07 03:00:00','2026-12-07 03:05:00','{}'),
    (4,1,8,6,NULL,'2026-12-07 02:59:59','2026-12-07 03:00:30','{}'),
    (5,1,3,2,4,'2026-12-07 15:00:00','2026-12-07 15:30:00','{"etapa":"Agendado"}'),
    (6,1,10,3,NULL,'2026-12-07 16:00:00','2026-12-07 16:01:00','{}'),
    (7,1,3,4,NULL,'2026-12-01 12:00:00','2026-12-01 12:30:00','{}'),
    (8,1,3,4,NULL,'2026-12-07 17:00:00','2026-12-07 17:30:00','{"etapa":"  "}'),
    (9,1,5,8,NULL,'2026-12-07 12:00:00','2026-12-07 12:00:00','{}'),
    (10,2,20,9,NULL,'2026-12-07 12:00:00','2026-12-07 12:00:00','{}')`,
  `INSERT INTO tags VALUES (1,'anuncio'),(2,'kommo-clinica')`,
  `INSERT INTO taggings (tag_id,taggable_type,taggable_id,context) VALUES (1,'Conversation',2,'labels'),(2,'Contact',2,'labels'),(2,'Contact',3,'labels')`,
];

test('relatorio_leads contra Postgres real: fuso nas bordas do dia, canais fora, conta que não vaza e fatos de novo×retorno', { skip: !ligado && 'defina RELATORIO_TESTE_PG=1 e um DATABASE_URL local' }, async (t) => {
  const nome = `relatorio_teste_${process.pid}`;
  const url = new URL(base);
  const admin = new PrismaClient({ datasourceUrl: base, log: ['error'] });
  await admin.$executeRawUnsafe(`CREATE DATABASE ${nome}`);
  url.pathname = `/${nome}`;
  const dono = new PrismaClient({ datasourceUrl: url.toString(), log: ['error'] });
  let leitorPrisma: PrismaClient | null = null;
  t.after(async () => {
    await leitorPrisma?.$disconnect();
    await _fecharLeitorDoCrm();
    await dono.$disconnect();
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`);
    await admin.$executeRawUnsafe(`DROP ROLE IF EXISTS agente_metricas_leitura`);
    await admin.$disconnect();
  });
  await admin.$executeRawUnsafe(`DROP ROLE IF EXISTS agente_metricas_leitura`);
  await admin.$executeRawUnsafe(`CREATE ROLE agente_metricas_leitura LOGIN PASSWORD 'leitura'`);
  await dono.$executeRawUnsafe(`SET TIME ZONE 'UTC'`);
  for (const c of ESQUEMA) await dono.$executeRawUnsafe(c);
  for (const c of DADOS) await dono.$executeRawUnsafe(c);
  // uma versão ANTERIOR da função (outro tipo de retorno) já aplicada: o arquivo troca por cima sem erro, e repetir o arquivo também funciona
  await dono.$executeRawUnsafe(`CREATE FUNCTION public.relatorio_leads(p_conta integer, p_de date, p_ate date) RETURNS TABLE(id integer, kommo_criado_em bigint, criada_em bigint) LANGUAGE sql AS 'SELECT 1, 2::bigint, 3::bigint'`);
  for (const c of comandos(SQL)) await dono.$executeRawUnsafe(c);
  for (const c of comandos(SQL)) await dono.$executeRawUnsafe(c);

  // o leitor REAL do agente (Prisma + as funções), com o usuário só-leitura
  const urlLeitura = new URL(url.toString());
  urlLeitura.username = 'agente_metricas_leitura';
  urlLeitura.password = 'leitura';
  _esquecerLeitorDoCrm();
  const leitor = leitorDoCrmDoAmbiente({ CHATWOOT_DB_LEITURA_URL: urlLeitura.toString() } as NodeJS.ProcessEnv)!;
  assert.ok(leitor.leadsDaConta && leitor.inicioDaConta);

  // 07/12 inteiro: as duas bordas (00:00 e 23:59:59 de Belém) ENTRAM; 06/12 23:59:59 e 08/12 00:00 NÃO; canal API e outra conta NÃO
  const dia = await leitor.leadsDaConta!(1, '2026-12-07', '2026-12-07');
  assert.deepEqual(dia.map((l) => l.id), [1, 8, 6, 5, 3], 'mais recente primeiro; sem a 2 (08/12 00:00), a 4 (06/12 23:59), a 7 (01/12), a 9 (canal API) e a 10 (outra conta)');
  assert.equal(dia.find((l) => l.id === 1)!.t, '2026-12-07 23:59');
  assert.equal(dia.find((l) => l.id === 3)!.t, '2026-12-07 00:00');
  assert.equal(dia.find((l) => l.id === 1)!.u, '2026-12-08 08:00', 'a última atividade também sai em hora de Belém (11:00 UTC = 08:00)');

  // os dois dias vizinhos: 08/12 só tem a conversa 2; 06/12 só a 4 — a soma dos três dias fecha com os 6 do intervalo todo
  assert.deepEqual((await leitor.leadsDaConta!(1, '2026-12-08', '2026-12-08')).map((l) => l.id), [2]);
  assert.deepEqual((await leitor.leadsDaConta!(1, '2026-12-06', '2026-12-06')).map((l) => l.id), [4]);
  assert.equal((await leitor.leadsDaConta!(1, '2026-12-06', '2026-12-08')).length, 7);
  assert.deepEqual((await leitor.leadsDaConta!(2, '2026-12-07', '2026-12-07')).map((l) => l.id), [10], 'a outra conta só enxerga a dela');

  // a regra de novo × retorno sobre os fatos que a função devolveu
  const linhas = Object.fromEntries(dia.map((l) => [l.id, montarLinha(l)]));
  assert.equal(linhas[1]!.r, false, 'contato novo');
  assert.equal(linhas[3]!.r, false, 'Instagram novo');
  assert.equal(linhas[5]!.r, true, 'paciente antigo do Kommo (lead de 09/09/2026, conversa em 12/2026)');
  assert.equal(dia.find((l) => l.id === 6)!.kommoCriadoEm, '2026-12-07', 'DD/MM/AAAA do contato vira AAAA-MM-DD');
  assert.equal(dia.find((l) => l.id === 5)!.kommoCriadoEm, '2026-09-09');
  assert.equal(linhas[6]!.r, false, 'lead do Kommo que nasceu no mesmo dia da conversa: mesmo primeiro contato');
  assert.equal(linhas[8]!.r, true, 'o contato já tinha a conversa 7');
  assert.equal(linhas[7], undefined);
  assert.equal(linhas[5]!.e, 'Agendado');
  assert.equal(linhas[8]!.e, 'Sem etapa', 'etapa só com espaços = sem etapa');
  assert.equal(linhas[5]!.a, 'Bia Atendente');
  assert.equal(linhas[1]!.a, 'Sem atendente');
  assert.equal(linhas[1]!.c, 'WhatsApp · 5883');
  assert.equal(linhas[6]!.c, 'Anúncios · 0153');
  assert.equal(linhas[6]!.o, 'Anúncio', 'caixa de anúncios');
  const c2 = (await leitor.leadsDaConta!(1, '2026-12-08', '2026-12-08'))[0]!;
  assert.equal(montarLinha(c2).o, 'Anúncio', 'etiqueta «anuncio»');
  assert.equal(c2.kommoCriadoEm, null, 'data do Kommo ilegível (31/02/xx) vira nula, sem derrubar a função');
  assert.equal(montarLinha(c2).r, true, 'marcado como do Kommo e sem data legível: vale o marcador');

  assert.equal(await leitor.inicioDaConta!(1), '2026-12-01', 'a conversa mais antiga das caixas que contam (a de canal API não conta)');
  assert.equal(await leitor.inicioDaConta!(99), null);

  // o usuário de leitura chama a função, mas NÃO lê as tabelas do Chatwoot
  leitorPrisma = new PrismaClient({ datasourceUrl: urlLeitura.toString(), log: [] });
  await assert.rejects(leitorPrisma.$queryRawUnsafe(`SELECT * FROM conversations`), /permission denied|permissão negada/i);
  await assert.rejects(leitorPrisma.$queryRawUnsafe(`SELECT * FROM contacts`), /permission denied|permissão negada/i);
  await assert.rejects(leitorPrisma.$executeRawUnsafe(`DELETE FROM conversations`), /permission denied|permissão negada/i);
  // e ninguém mais (PUBLIC) executa
  const acl = await dono.$queryRawUnsafe<Array<{ acl: string }>>(`SELECT proacl::text AS acl FROM pg_proc WHERE proname IN ('relatorio_leads','relatorio_leads_inicio')`);
  assert.equal(acl.length, 2);
  for (const a of acl) assert.ok(!/(^|[{,])=X\//.test(a.acl) && a.acl.includes('agente_metricas_leitura=X/'), `PUBLIC não pode executar: ${a.acl}`);
});
