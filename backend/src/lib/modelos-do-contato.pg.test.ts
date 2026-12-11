/**
 * A função `modelos_do_contato` (ops/sql/2026-12-11-modelos-do-contato.sql, #731) contra um Postgres de VERDADE, com um mini Chatwoot inventado (as duas tabelas com os nomes e
 * os tipos de coluna que o SQL usa: `messages.additional_attributes` jsonb, `messages.content_attributes` json, `created_at` timestamp sem fuso).
 *
 * Prova o que o texto do SQL e os testes com banco de mentira não provam: o que o Chatwoot 4.19.1 GRAVA como «modelo» (saída, tipo 1, `template_params` OBJETO em
 * `additional_attributes`) conta, e o que NÃO é modelo não conta: a mensagem AUTOMÁTICA do Chatwoot (tipo 3: fora do expediente, pesquisa de satisfação…), nota privada,
 * texto livre, mensagem recebida. Também as bordas dos cortes (3 e 30 dias), o contato e a conta que não vazam, e que o usuário de leitura chama a função mas NÃO lê as tabelas.
 *
 * Só roda com `RELATORIO_TESTE_PG=1` e um DATABASE_URL LOCAL de um Postgres onde se pode criar banco (o da CI «Postgres de verdade»):
 *   RELATORIO_TESTE_PG=1 DATABASE_URL=postgresql://postgres:teste@127.0.0.1:5432/postgres pnpm exec tsx --test --test-concurrency=1 src/lib/modelos-do-contato.pg.test.ts
 * Cria o próprio banco `modelos_teste_<número>` e o apaga no fim (só esse). O papel `agente_metricas_leitura` é do cluster inteiro e o `relatorio-leads.pg.test.ts` também o cria e
 * apaga: por isso a CI roda estes arquivos um de cada vez (`--test-concurrency=1`). Nenhum dado real.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { _esquecerLeitorDoCrm, _fecharLeitorDoCrm, leitorDoCrmDoAmbiente } from './instagram-credencial.js';

const base = process.env.DATABASE_URL ?? '';
const ligado = process.env.RELATORIO_TESTE_PG === '1' && /127\.0\.0\.1|localhost/.test(base);

/** Lê o arquivo SQL só quando o teste roda (o `skip` não pode quebrar por falta do `ops/` fora do repositório inteiro). */
const lerSql = (nome: string) => readFileSync(fileURLToPath(new URL(`../../../ops/sql/${nome}`, import.meta.url)), 'utf8').replace(/--.*$/gm, '');
/** Parte o arquivo em comandos sem quebrar os corpos `$function$ … $function$` (têm «;» dentro). */
function comandos(sql: string): string[] {
  const corpos: string[] = [];
  const sem = sql.replace(/\$function\$[\s\S]*?\$function\$/g, (m) => `__CORPO${corpos.push(m) - 1}__`);
  return sem.split(';').map((s) => s.trim()).filter(Boolean).map((s) => s.replace(/__CORPO(\d+)__/g, (_, i) => corpos[Number(i)]!));
}

const ESQUEMA = [
  `CREATE TABLE conversations (id int primary key, account_id int, contact_id bigint)`,
  `CREATE TABLE messages (id int primary key, account_id int, conversation_id int, message_type int, private boolean default false, created_at timestamp, additional_attributes jsonb default '{}', content_attributes json default '{}')`,
];

// «agora» do teste e os dois cortes que o agente manda: 3 e 30 dias para trás
const AGORA = Date.UTC(2026, 11, 11, 12, 0, 0);
const DIA = 24 * 60 * 60 * 1000;
const CORTE_CURTO = new Date(AGORA - 3 * DIA);
const CORTE_LONGO = new Date(AGORA - 30 * DIA);
const quando = (ms: number) => new Date(ms).toISOString().replace('T', ' ').replace('Z', '');

let seq = 0;
/** uma mensagem; `adicional`/`conteudo` já em JSON de texto */
function msg(o: { conta?: number; conversa: number; tipo: number; privada?: boolean; em: number; adicional?: string; conteudo?: string }): string {
  return `(${++seq},${o.conta ?? 1},${o.conversa},${o.tipo},${o.privada ?? false},'${quando(o.em)}','${o.adicional ?? '{}'}','${o.conteudo ?? '{}'}')`;
}
const MODELO = `{"template_params":{"name":"parau_lembrete","category":"UTILITY","language":"pt_BR","processed_params":{"1":"Maria"}}}`;

// contato 10 da conta 1 tem as conversas 100 e 101; contato 11 (outro contato) a 102; a conta 2 tem o MESMO número de contato (10) na conversa 200
const CONVERSAS = `INSERT INTO conversations VALUES (100,1,10),(101,1,10),(102,1,11),(200,2,10)`;
const MENSAGENS = [
  // ---- CONTAM ----
  msg({ conversa: 100, tipo: 1, em: AGORA - 1 * DIA, adicional: MODELO }),                              // 1: modelo de ontem (3 dias e 30 dias)
  msg({ conversa: 101, tipo: 1, em: CORTE_CURTO.getTime(), adicional: MODELO }),                        // 2: exatamente no corte de 3 dias (>= conta), em OUTRA conversa do mesmo contato
  msg({ conversa: 100, tipo: 1, em: AGORA - 10 * DIA, adicional: MODELO }),                             // 3: de 10 dias atrás (só 30 dias)
  msg({ conversa: 100, tipo: 1, em: CORTE_CURTO.getTime() - 1000, adicional: MODELO }),                 // 4: 1 s antes do corte de 3 dias (só 30 dias)
  msg({ conversa: 101, tipo: 1, em: CORTE_LONGO.getTime(), adicional: MODELO }),                        // 5: exatamente no corte de 30 dias (conta)
  // ---- NÃO CONTAM ----
  msg({ conversa: 100, tipo: 1, em: CORTE_LONGO.getTime() - 1000, adicional: MODELO }),                 // 6: 1 s antes do corte de 30 dias
  msg({ conversa: 100, tipo: 3, em: AGORA - 1 * DIA }),                                                 // 7: tipo 3 = mensagem AUTOMÁTICA do Chatwoot (fora do expediente: `out_of_office.rb`)
  msg({ conversa: 100, tipo: 3, em: AGORA - 1 * DIA, conteudo: `{"submitted_values":{"csat_survey_response":{"rating":5}}}` }), // 8: pesquisa de satisfação (também tipo 3)
  msg({ conversa: 100, tipo: 3, em: AGORA - 2 * DIA, adicional: `{}` }),                                 // 9: saudação / coleta de e-mail / resolução automática (tipo 3)
  msg({ conversa: 100, tipo: 1, privada: true, em: AGORA - 1 * DIA, adicional: MODELO }),               // 10: nota privada, mesmo com `template_params`
  msg({ conversa: 100, tipo: 1, em: AGORA - 1 * DIA }),                                                 // 11: saída de texto livre (sem `template_params`)
  msg({ conversa: 100, tipo: 1, em: AGORA - 1 * DIA, adicional: `{"template_params":null}` }),          // 12: `template_params` nulo
  msg({ conversa: 100, tipo: 1, em: AGORA - 1 * DIA, adicional: `{"template_params":"parau_lembrete"}` }), // 13: `template_params` que não é objeto (texto)
  msg({ conversa: 100, tipo: 1, em: AGORA - 1 * DIA, adicional: `{"template_params":[{"name":"x"}]}` }),    // 14: `template_params` lista
  msg({ conversa: 100, tipo: 1, em: AGORA - 1 * DIA, conteudo: MODELO }),                               // 15: `template_params` só em `content_attributes` (o Chatwoot 4.19.1 não grava lá)
  msg({ conversa: 100, tipo: 0, em: AGORA - 1 * DIA, adicional: MODELO }),                              // 16: mensagem RECEBIDA
  msg({ conversa: 100, tipo: 2, em: AGORA - 1 * DIA, adicional: MODELO }),                              // 17: atividade do sistema
  msg({ conversa: 102, tipo: 1, em: AGORA - 1 * DIA, adicional: MODELO }),                              // 18: modelo para OUTRO contato
  msg({ conta: 2, conversa: 200, tipo: 1, em: AGORA - 1 * DIA, adicional: MODELO }),                    // 19: modelo na OUTRA conta (mesmo número de contato, 10)
  msg({ conta: 2, conversa: 100, tipo: 1, em: AGORA - 1 * DIA, adicional: MODELO }),                    // 20: mensagem da conta 2 «dentro» da conversa 100 da conta 1 (cruzada): o JOIN pela conta não deixa vazar
].join(',');

test('modelos_do_contato contra Postgres real: só o modelo (tipo 1 + template_params objeto) conta; automática, nota, texto livre, recebida, outro contato/conta e fora do corte não', { skip: !ligado && 'defina RELATORIO_TESTE_PG=1 e um DATABASE_URL local' }, async (t) => {
  const nome = `modelos_teste_${process.pid}`;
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
  // o usuário de leitura da produção pode ter outro fuso de sessão: as bordas dos cortes não podem depender disso
  await admin.$executeRawUnsafe(`ALTER ROLE agente_metricas_leitura SET timezone = 'America/Belem'`);
  for (const c of ESQUEMA) await dono.$executeRawUnsafe(c);
  await dono.$executeRawUnsafe(CONVERSAS);
  await dono.$executeRawUnsafe(`INSERT INTO messages (id,account_id,conversation_id,message_type,private,created_at,additional_attributes,content_attributes) VALUES ${MENSAGENS}`);
  const SQL = lerSql('2026-12-11-modelos-do-contato.sql');
  // o arquivo aplica, e aplicar DE NOVO também funciona (CREATE OR REPLACE)
  for (const c of comandos(SQL)) await dono.$executeRawUnsafe(c);
  for (const c of comandos(SQL)) await dono.$executeRawUnsafe(c);

  // o leitor REAL do agente (Prisma + a função), com o usuário só-leitura
  const urlLeitura = new URL(url.toString());
  urlLeitura.username = 'agente_metricas_leitura';
  urlLeitura.password = 'leitura';
  _esquecerLeitorDoCrm();
  const leitor = leitorDoCrmDoAmbiente({ CHATWOOT_DB_LEITURA_URL: urlLeitura.toString() } as NodeJS.ProcessEnv)!;
  assert.ok(leitor.modelosDoContato);

  // contato 10 da conta 1: nas 2 conversas dele. 3 dias = mensagens 1 e 2 (a 2 está EXATAMENTE no corte e conta). 30 dias = 1, 2, 3, 4 e 5 (a 5 está exatamente no corte de 30 dias).
  // Nada de tipo 3 (7, 8, 9), nota (10), texto livre (11–15), recebida (16), atividade (17), outro contato (18), outra conta (19, 20) nem a 6 (1 s além dos 30 dias).
  assert.deepEqual(await leitor.modelosDoContato!(1, 10, CORTE_CURTO, CORTE_LONGO), { emCurto: 2, emLongo: 5 });

  // as bordas: 1 ms depois do corte curto a mensagem 2 (e só ela) sai dos 3 dias; 1 ms depois do corte longo a 5 sai dos 30 dias
  assert.deepEqual(await leitor.modelosDoContato!(1, 10, new Date(CORTE_CURTO.getTime() + 1), CORTE_LONGO), { emCurto: 1, emLongo: 5 });
  assert.deepEqual(await leitor.modelosDoContato!(1, 10, CORTE_CURTO, new Date(CORTE_LONGO.getTime() + 1)), { emCurto: 2, emLongo: 4 });
  assert.deepEqual(await leitor.modelosDoContato!(1, 10, new Date(CORTE_CURTO.getTime() - 1000), CORTE_LONGO), { emCurto: 3, emLongo: 5 }, 'um corte curto 1 s mais velho pega a mensagem 4');

  // o que é só automático/privado/texto livre sozinho dá ZERO: o paciente que escreveu à noite e recebeu o «fora do expediente» NÃO está barrado
  await dono.$executeRawUnsafe(`INSERT INTO conversations VALUES (300,1,30)`);
  await dono.$executeRawUnsafe(`INSERT INTO messages (id,account_id,conversation_id,message_type,private,created_at,additional_attributes,content_attributes) VALUES ${[
    msg({ conversa: 300, tipo: 0, em: AGORA - 2 * 60 * 60 * 1000 }),
    msg({ conversa: 300, tipo: 3, em: AGORA - 2 * 60 * 60 * 1000 }),
    msg({ conversa: 300, tipo: 3, em: AGORA - 1 * 60 * 60 * 1000 }),
  ].join(',')}`);
  assert.deepEqual(await leitor.modelosDoContato!(1, 30, CORTE_CURTO, CORTE_LONGO), { emCurto: 0, emLongo: 0 }, 'só a mensagem automática do Chatwoot (tipo 3): nenhum modelo');

  // a outra conta enxerga só a dela; contato e conta que não existem dão zero (quem chama trata «contato desconhecido» por fora)
  assert.deepEqual(await leitor.modelosDoContato!(2, 10, CORTE_CURTO, CORTE_LONGO), { emCurto: 1, emLongo: 1 });
  assert.deepEqual(await leitor.modelosDoContato!(1, 11, CORTE_CURTO, CORTE_LONGO), { emCurto: 1, emLongo: 1 }, 'o outro contato tem o dele');
  assert.deepEqual(await leitor.modelosDoContato!(1, 999, CORTE_CURTO, CORTE_LONGO), { emCurto: 0, emLongo: 0 });
  assert.deepEqual(await leitor.modelosDoContato!(99, 10, CORTE_CURTO, CORTE_LONGO), { emCurto: 0, emLongo: 0 });

  // o usuário de leitura chama a função, mas NÃO lê as tabelas do Chatwoot
  leitorPrisma = new PrismaClient({ datasourceUrl: urlLeitura.toString(), log: [] });
  await assert.rejects(leitorPrisma.$queryRawUnsafe(`SELECT * FROM messages`), /permission denied|permissão negada/i);
  await assert.rejects(leitorPrisma.$queryRawUnsafe(`SELECT * FROM conversations`), /permission denied|permissão negada/i);
  await assert.rejects(leitorPrisma.$executeRawUnsafe(`DELETE FROM messages`), /permission denied|permissão negada/i);
  // e ninguém mais (PUBLIC) executa; a função é SECURITY DEFINER com o caminho de busca fixo
  const f = await dono.$queryRawUnsafe<Array<{ acl: string; definer: boolean; config: string }>>(`SELECT proacl::text AS acl, prosecdef AS definer, proconfig::text AS config FROM pg_proc WHERE proname = 'modelos_do_contato'`);
  assert.equal(f.length, 1);
  assert.ok(!/(^|[{,])=X\//.test(f[0]!.acl) && f[0]!.acl.includes('agente_metricas_leitura=X/'), `PUBLIC não pode executar: ${f[0]!.acl}`);
  assert.equal(f[0]!.definer, true);
  assert.match(f[0]!.config, /search_path=public, pg_temp/);

  // o «desfazer» só apaga a função e nenhuma mensagem
  for (const c of comandos(lerSql('2026-12-11-modelos-do-contato-desfazer.sql'))) await dono.$executeRawUnsafe(c);
  assert.equal((await dono.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'modelos_do_contato'`))[0]!.n, 0);
  assert.ok((await dono.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM messages`))[0]!.n >= 20);
  // sem a função, o leitor LANÇA (quem chama trata como «não manda»), nunca devolve zero
  await assert.rejects(leitor.modelosDoContato!(1, 10, CORTE_CURTO, CORTE_LONGO));
});
