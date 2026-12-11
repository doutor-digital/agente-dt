/**
 * Privacidade de contatos do Atende (ops/crm-privacidade-contatos): o initializer Ruby que restringe o contato por caixa e o script que o João roda na VPS.
 * O comportamento do Chatwoot (a busca, /contacts, rotas por id) se prova com `bash ops/crm-privacidade-contatos/testar.sh` (instalação descartável do
 * Chatwoot 4.19.1-ce, pedidos HTTP de verdade; precisa de Docker). Aqui ficam as travas que NÃO precisam de Docker nem de Ruby: o arquivo continua
 * LIGADO por padrão, o script sem `--executar` não muda nada, o que ele monta é o MESMO arquivo, somente leitura, no caminho certo, e só na imagem testada.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OPS = join(dirname(fileURLToPath(import.meta.url)), '../../../ops/crm-privacidade-contatos');
const INITIALIZER = join(OPS, 'zz_contatos_por_caixa.rb');
const SCRIPT = join(OPS, 'aplicar-na-vps-joao.sh');
const ruby = readFileSync(INITIALIZER, 'utf8');

const temporarios: string[] = [];
after(() => {
  for (const d of temporarios) rmSync(d, { recursive: true, force: true });
});

/** `ssh` de mentira: guarda os argumentos e tudo que o script manda pelo stdin, e não faz mais nada. */
function rodar(args: string[], extraEnv: Record<string, string> = {}): { status: number | null; stdout: string; stderr: string; argsSsh: string; stdinSsh: string } {
  const d = mkdtempSync(join(tmpdir(), 'priv-contatos-'));
  temporarios.push(d);
  const bin = join(d, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'ssh'), `#!/usr/bin/env bash\necho "$@" > "${d}/ssh-args"\ncat > "${d}/ssh-stdin"\n`);
  chmodSync(join(bin, 'ssh'), 0o755);
  const r = spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, ...extraEnv, PATH: `${bin}:${process.env.PATH ?? ''}`, HOME: d } });
  const ler = (n: string): string => (existsSync(join(d, n)) ? readFileSync(join(d, n), 'utf8') : '');
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, argsSsh: ler('ssh-args'), stdinSsh: ler('ssh-stdin') };
}

test('o initializer nasce LIGADO: sem a variável de ambiente, a proteção vale; só 0/false/off/nao desligam', () => {
  assert.match(ruby, /ENV\.fetch\('CHATWOOT_CONTATOS_POR_CAIXA', '1'\)/);
  assert.match(ruby, /DESLIGADO = %w\[0 false off nao não no\]/);
});

test('o initializer falha FECHADO: só administrador passa livre; papel vazio ou desconhecido é tratado como agente', () => {
  assert.match(ruby, /!\(conta_usuario&\.administrator\?\)/);
  assert.doesNotMatch(ruby, /\.agent\?/);
});

test('o initializer embrulha os 9 pontos do Chatwoot 4.19.1 que expõem contato, e não aplica pela metade', () => {
  const alvos = [...ruby.matchAll(/^\s+\['([A-Za-z:0-9]+)', [A-Za-z]+\],?$/gm)].map((m) => m[1]);
  assert.deepEqual(alvos.sort(), [
    'Api::V1::Accounts::Actions::ContactMergesController',
    'Api::V1::Accounts::BulkActionsController',
    'Api::V1::Accounts::Companies::ContactsController',
    'Api::V1::Accounts::Contacts::BaseController',
    'Api::V1::Accounts::ContactsController',
    'Api::V1::Accounts::ConversationsController',
    'Contacts::FilterService',
    'Public::Api::V1::Inboxes::ContactsController',
    'SearchService',
  ]);
  assert.ok(ruby.indexOf('alvos = GANCHOS.map') < ruby.indexOf('alvos.each do'), 'confere TUDO antes de aplicar qualquer gancho');
  assert.match(ruby, /raise "#\{nome\} não tem/);
});

test('contato recém-criado sem conversa só abre por id (nunca em lista/busca): `orfaos: true` só nas rotas por id (nunca em lista, busca nem mesclagem)', () => {
  const comOrfao = [...ruby.matchAll(/orfaos: true\)/g)].length;
  assert.equal(comOrfao, 1, 'só exigir_visivel! (rotas por id)');
  assert.match(ruby, /ENV\.fetch\('CHATWOOT_CONTATOS_ORFAO_MINUTOS', '10'\)/);
  assert.match(ruby, /\(n\.nil\? \|\| n\.negative\?\) \? 10 : n/, 'texto torto ou negativo volta a 10; só o 0 desliga a janela');
  // o «órfão» não pode ter conversa NEM caixa: contato criado já com a caixa de Tatuí não é aberto pelo atendente de Salto (sonda do sênior, PR 733)
  assert.match(ruby, /NOT EXISTS \(SELECT 1 FROM conversations dd_c2 WHERE dd_c2\.contact_id = contacts\.id\) ' \\\s*'AND NOT EXISTS \(SELECT 1 FROM contact_inboxes dd_c3 WHERE dd_c3\.contact_id = contacts\.id\)/, 'o órfão exige NÃO ter conversa E NÃO ter contact_inbox, na mesma cláusula');
  assert.match(ruby, /def visiveis\(escopo, user, account, orfaos: false\)/);
});

test('«só a unidade dona vê»: o atributo `unidade` só abre com o mapa CHATWOOT_UNIDADE_CAIXAS, e só para quem atende uma caixa daquela unidade', () => {
  assert.match(ruby, /ENV\.fetch\('CHATWOOT_UNIDADE_CAIXAS', ''\)/, 'sem o mapa a env vem vazia e nada abre');
  assert.match(ruby, /partes << "lower\(contacts\.custom_attributes ->> 'unidade'\) IN \(:unidades\)" if unidades\.any\?/);
  assert.match(ruby, /\(ids & caixas\)\.any\?/, 'a unidade vale para quem tem alguma caixa dela');
  assert.match(ruby, /next unless lista\.all\? \{ \|i\| i\.match\?\(\/\\A\\d\+\\z\/\) \}/, 'mapa torto é ignorado');
});

test('o filtro é escrito para o planejador do Postgres: listas literais de caixas e IN não correlacionado (a versão com EXISTS correlacionado custava 579 mil e ligava o JIT)', () => {
  assert.doesNotMatch(ruby, /dd_cv\.contact_id = contacts\.id/, 'sem subconsulta correlacionada larga nas conversas');
  assert.match(ruby, /contacts\.id IN \(SELECT dd_cv\.contact_id FROM conversations dd_cv WHERE dd_cv\.account_id = :conta AND dd_cv\.inbox_id IN \(:caixas\)\)/);
  assert.match(ruby, /InboxMember\.joins\(:inbox\)\.where\(user_id: user\.id, inboxes: \{ account_id: account\.id \}\)\.pluck\(:inbox_id\)/);
});

test('o script SEM --executar não muda nada na VPS (padrão é só conferir) e recusa modo desconhecido', () => {
  const r = rodar([]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdinSsh, /^MODO='--conferir'$/m, 'o modo padrão é só conferir');
  assert.match(r.stdinSsh, /--conferir\) estado;/, 'e o --conferir só lê (chama estado, sem service update)');
  const mau = rodar(['--apagar-tudo']);
  assert.equal(mau.status, 2);
  assert.equal(mau.argsSsh, '', 'nem chega a abrir ssh');
});

test('o script --executar monta o MESMO arquivo, somente leitura, no caminho dos initializers, só na imagem v4.19.1-ce, depois de testar em contêiner descartável', () => {
  const r = rodar(['--executar']);
  assert.equal(r.status, 0, r.stderr);
  const b64 = /^B64='([A-Za-z0-9+/=]+)'/m.exec(r.stdinSsh)?.[1] ?? '';
  assert.equal(Buffer.from(b64, 'base64').toString('utf8'), ruby, 'o que vai para a VPS é exatamente o arquivo do repositório');
  assert.match(r.stdinSsh, /ALVO=\/app\/config\/initializers\/zz_contatos_por_caixa\.rb/);
  assert.match(r.stdinSsh, /--mount-add "type=bind,source=\$FONTE,target=\$ALVO,readonly"/);
  assert.match(r.stdinSsh, /\*v4\.19\.1-ce\*\) ;;/);
  assert.ok(r.stdinSsh.indexOf('--network none') < r.stdinSsh.indexOf('--mount-add'), 'testa em contêiner descartável ANTES de montar no serviço');
  assert.ok(r.stdinSsh.indexOf('if ! conferir_tokens; then') < r.stdinSsh.indexOf('--mount-add'), 'confere o papel dos tokens de serviço ANTES de montar');
  assert.match(r.stdinSsh, /^CONFIRMO=''$/m, 'sem a confirmação explícita, token que não é de administrador barra');
  assert.match(rodar(['--executar', '--confirmo-tokens-de-servico']).stdinSsh, /^CONFIRMO='--confirmo-tokens-de-servico'$/m);
  assert.match(r.stdinSsh, /--update-order start-first/);
  assert.doesNotMatch(r.stdinSsh, /rm -rf|DROP|TRUNCATE|DELETE FROM/i);
  // a única conversa com o banco do Chatwoot são SELECTs de contagem/aviso (contas, contatos que somem, caixas API): nada de escrita
  const psql = r.stdinSsh.split('\n').filter((l) => /psql/.test(l));
  assert.equal(psql.length, 4, 'contas, contatos por unidade, caixas API, caixas de site e nada mais');
  assert.ok(psql.every((l) => /-c "select /i.test(l) && !/\b(insert|update|delete|drop|truncate|alter|create|grant|copy)\b/i.test(l)), psql.join('\n'));
});

test('o 2º argumento vai para um shell de root: só o valor exato; o mapa e a conta são validados; o mapa vai junto no mesmo update', () => {
  assert.equal(rodar(['--executar', '$(rm -rf /)']).status, 2);
  assert.equal(rodar(['--executar', '--confirmo-tokens-de-servico; id']).status, 2);
  assert.equal(rodar(['--conferir', '--confirmo-tokens-de-servico']).status, 2, 'a confirmação só existe com --executar');
  assert.equal(rodar(['--executar', '--confirmo-tokens-de-servico']).status, 0);
  const sem = (v: Record<string, string>): number | null => rodar(['--conferir'], v).status;
  assert.equal(sem({ UNIDADE_CAIXAS: "x'; id; echo '" }), 2);
  assert.equal(sem({ UNIDADE_CAIXAS: 'parauapebas:2,3;salto:5' }), 0);
  const r = rodar(['--executar']);
  assert.match(r.stdinSsh, /^UNIDADE_CAIXAS='parauapebas:2,3,7,8,10'$/m);
  assert.equal((r.stdinSsh.match(/--env-add "CHATWOOT_UNIDADE_CAIXAS=\$UNIDADE_CAIXAS"/g) ?? []).length, 2, 'nos dois caminhos do update (primeira montagem e remontagem)');
  assert.match(r.stdinSsh, /from accounts a order by a\.id/, 'a contagem passa por TODAS as contas, uma linha por conta');
  assert.match(r.stdinSsh, /NÃO protegida \(segue como o Chatwoot de fábrica/, 'e marca quais contas estão protegidas');
});

test('desligar e religar mexem só na chave; desfazer só tira a montagem', () => {
  assert.match(rodar(['--desligar']).stdinSsh, /--env-add CHATWOOT_CONTATOS_POR_CAIXA=0/);
  assert.match(rodar(['--religar']).stdinSsh, /--env-rm CHATWOOT_CONTATOS_POR_CAIXA/);
  assert.match(rodar(['--desfazer']).stdinSsh, /--mount-rm "\$ALVO"/);
  assert.match(rodar(['--desfazer']).stdinSsh, /--mount-rm "\$ALVO" --env-rm CHATWOOT_UNIDADE_CAIXAS/, 'desfazer também tira o mapa');
});

/** Roda `conferir_tokens` (a função que o script manda para a VPS) com `docker` e `curl` de mentira: o papel de cada token, sem nunca imprimir o token. */
function conferirTokens(envs: string, respostas: Record<string, unknown>): { status: number | null; saida: string } {
  const d = mkdtempSync(join(tmpdir(), 'priv-tokens-'));
  temporarios.push(d);
  const bin = join(d, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'docker'), `#!/usr/bin/env bash\ncat "${d}/envs"\n`);
  writeFileSync(join(d, 'envs'), envs);
  // o token chega no stdin do curl, como `-H @-`; a resposta é escolhida pelo token
  writeFileSync(
    join(bin, 'curl'),
    `#!/usr/bin/env bash\nlinha=$(cat)\ntok="\${linha#api_access_token: }"\ncat "${d}/resp-$tok" 2>/dev/null || true\n`,
  );
  for (const [tok, corpo] of Object.entries(respostas)) writeFileSync(join(d, `resp-${tok}`), JSON.stringify(corpo));
  chmodSync(join(bin, 'docker'), 0o755);
  chmodSync(join(bin, 'curl'), 0o755);
  const stdin = rodar([]).stdinSsh;
  const funcao = /^conferir_tokens\(\) \{[\s\S]*?^\}$/m.exec(stdin)?.[0] ?? '';
  assert.ok(funcao, 'a função conferir_tokens vai junto no script');
  const r = spawnSync('bash', ['-c', `${funcao}\nconferir_tokens`], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}` } });
  return { status: r.status, saida: r.stdout + r.stderr };
}

test('conferir_tokens: todos administradores = 0; um agente = 1; token que não responde = 1; o token nunca aparece na saída', () => {
  const envs = 'CHATWOOT_URL=https://crm.invalido\nCHATWOOT_API_TOKEN=SEGREDO-ADM\nCHATWOOT_API_TOKEN_TRAUMA=SEGREDO-AG\nOUTRA=1\n';
  const adm = { email: 'conector@x', accounts: [{ id: 1, role: 'administrator' }, { id: 4, role: 'administrator' }] };
  const ag = { email: 'atendente@x', accounts: [{ id: 4, role: 'agent' }] };
  const ok = conferirTokens('CHATWOOT_API_TOKEN=SEGREDO-ADM\n', { 'SEGREDO-ADM': adm });
  assert.equal(ok.status, 0, ok.saida);
  assert.match(ok.saida, /ok \(administrador\)/);
  const mau = conferirTokens(envs, { 'SEGREDO-ADM': adm, 'SEGREDO-AG': ag });
  assert.equal(mau.status, 1, mau.saida);
  assert.match(mau.saida, /CHATWOOT_API_TOKEN_TRAUMA .*NAO E ADMINISTRADOR/);
  assert.match(mau.saida, /CHATWOOT_API_TOKEN +conector@x .*ok/);
  assert.doesNotMatch(mau.saida, /SEGREDO/, 'o token nunca é impresso');
  const mudo = conferirTokens('CHATWOOT_API_TOKEN=SEGREDO-X\n', {});
  assert.equal(mudo.status, 1, 'sem resposta válida não dá para afirmar que é administrador');
  assert.match(mudo.saida, /não consegui conferir/);
  const nenhum = conferirTokens('OUTRA=1\n', {});
  assert.equal(nenhum.status, 1);
  assert.match(nenhum.saida, /nenhum CHATWOOT_API_TOKEN\*/);
});

test('o aviso de persistência exige o mount E o mapa no stack-chatwoot.yml, e a contagem não morre por SIGPIPE', () => {
  const r = rodar(['--executar']);
  assert.match(r.stdinSsh, /grep -q 'zz_contatos_por_caixa' \/root\/stack-chatwoot\.yml 2>\/dev\/null && yml_tem_mapa "\$UNIDADE_CAIXAS"/);
  assert.doesNotMatch(r.stdinSsh, /psql[^\n]*\| head/, 'head fecha o pipe antes do fim e o set -o pipefail mata o script remoto');
  assert.match(r.stdinSsh, /ATENÇÃO: a unidade «\$un» do mapa não bate/, 'avisa quando a grafia do mapa não bate com o atributo');
});

test('conta fora de CHATWOOT_CONTATOS_CONTAS segue como o Chatwoot de fábrica (conta de uma clínica só, sem caixa); lista vazia ou torta volta ao padrão 1', () => {
  assert.match(ruby, /ENV\.fetch\('CHATWOOT_CONTATOS_CONTAS', '1'\)/);
  assert.match(ruby, /ids\.empty\? \? \[1\] : ids/, 'lista torta = só a conta 1 (falha fechada), nunca «nenhuma»');
  assert.match(ruby, /return false unless conta_protegida\?\(account\)/, 'restrito? é o portão único: conta fora da lista nunca é limitada');
});

test('API pública de cliente: create e update recusam (422) ligar ou mesclar contato EXISTENTE, só nas contas protegidas, e reenviar o mesmo source_id não conta', () => {
  assert.match(ruby, /module ApiPublicaContatos/);
  assert.match(ruby, /\['Public::Api::V1::Inboxes::ContactsController', ApiPublicaContatos\]/);
  assert.match(ruby, /conta_protegida\?\(caixa\.account_id\) && dd_recusa_contato_existente\?\(caixa\)/);
  assert.match(ruby, /contato_existente\?\(caixa\.account, params, ignorar_id: @contact_inbox&\.contact_id, caixa: caixa\)/, 'update: igual a si mesmo, ou já da própria caixa, não é mesclagem');
  assert.match(ruby, /caixa\.contact_inboxes\.exists\?\(source_id: params\[:source_id\]\.to_s\)/);
  assert.match(ruby, /status: :unprocessable_entity/);
  // a busca é a mesma do Chatwoot (ContactInboxWithContactBuilder / ContactIdentifyAction): identificador, e-mail, telefone
  for (const campo of ['identifier', 'email', 'phone_number']) assert.match(ruby, new RegExp(`params\\[:${campo}\\]\\.present\\?`));
});

/** Roda o script remoto (--executar) de verdade, com um `docker` de mentira, e devolve os `docker service update` que ele faria. */
function executarComDockerFalso(mapaDoServico: string, extraEnv: Record<string, string>): { status: number | null; saida: string; updates: string[] } {
  const r = rodar(['--executar', '--confirmo-tokens-de-servico'], extraEnv);
  const d = mkdtempSync(join(tmpdir(), 'priv-exec-'));
  temporarios.push(d);
  const bin = join(d, 'bin');
  mkdirSync(bin);
  mkdirSync(join(d, 'root'));
  const log = join(d, 'docker.log');
  writeFileSync(
    join(bin, 'docker'),
    `#!/usr/bin/env bash
echo "$@" >> "${log}"
case "$1 $2" in
  "service inspect")
    case "$*" in
      *Mounts*) ;;
      *ContainerSpec.Env*) [ -z "${mapaDoServico}" ] || echo "CHATWOOT_UNIDADE_CAIXAS=${mapaDoServico}" ;;
      *Image*) echo chatwoot/chatwoot:v4.19.1-ce ;;
    esac ;;
  "run --rm") echo "[contatos-por-caixa] LIGADO em 9 pontos" ;;
esac
exit 0
`,
  );
  writeFileSync(join(bin, 'sleep'), '#!/usr/bin/env bash\nexit 0\n');
  chmodSync(join(bin, 'docker'), 0o755);
  chmodSync(join(bin, 'sleep'), 0o755);
  const roteiro = r.stdinSsh.split('/root/').join(`${d}/root/`);
  const out = spawnSync('bash', ['-s'], { input: roteiro, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, HOME: d } });
  const updates = (existsSync(log) ? readFileSync(log, 'utf8') : '').split('\n').filter((l) => l.startsWith('service update'));
  return { status: out.status, saida: out.stdout + out.stderr, updates };
}

test('--executar NÃO regrava o mapa: mantém o que o serviço já tem; o padrão só vale na primeira montagem; o explícito vence', () => {
  const mantem = executarComDockerFalso('salto:5;parauapebas:2,3', {});
  assert.equal(mantem.status, 0, mantem.saida);
  assert.match(mantem.saida, /MANTENHO o que o serviço já tem \(salto:5;parauapebas:2,3\)/);
  assert.equal(mantem.updates.length, 1);
  assert.ok(mantem.updates[0].includes('CHATWOOT_UNIDADE_CAIXAS=salto:5;parauapebas:2,3'), mantem.updates[0]);
  assert.ok(!mantem.updates[0].includes('parauapebas:2,3,7,8,10'), 'não volta para o padrão');

  const primeira = executarComDockerFalso('', {});
  assert.equal(primeira.status, 0, primeira.saida);
  assert.ok(primeira.updates[0].includes('CHATWOOT_UNIDADE_CAIXAS=parauapebas:2,3,7,8,10'), primeira.updates[0]);
  assert.match(primeira.saida, /padrão, primeira montagem/);

  const explicito = executarComDockerFalso('salto:5', { UNIDADE_CAIXAS: 'parauapebas:2,3' });
  assert.equal(explicito.status, 0, explicito.saida);
  assert.ok(explicito.updates[0].includes('CHATWOOT_UNIDADE_CAIXAS=parauapebas:2,3'), explicito.updates[0]);

  const torto = executarComDockerFalso('x;;torto', {});
  assert.notEqual(torto.status, 0, 'mapa torto no serviço: recusa, sem montar nada');
  assert.equal(torto.updates.length, 0);
});

test('o valor do mapa no stack-chatwoot.yml é conferido, não só o nome da variável', () => {
  const r = rodar(['--executar']);
  assert.match(r.stdinSsh, /yml_tem_mapa "\$UNIDADE_CAIXAS"/);
});

/** Extrai uma função do script remoto e a roda de verdade (com o yml de mentira num diretório temporário). */
function rodarFuncao(nome: string, corpo: string, yml?: string, env: Record<string, string> = {}): { status: number | null; saida: string } {
  const d = mkdtempSync(join(tmpdir(), 'priv-func-'));
  temporarios.push(d);
  mkdirSync(join(d, 'bin'));
  if (yml !== undefined) writeFileSync(join(d, 'stack.yml'), yml);
  const stdin = rodar(['--executar']).stdinSsh.split('/root/stack-chatwoot.yml').join(join(d, 'stack.yml'));
  const funcao = new RegExp(`^${nome}\\(\\) \\{[\\s\\S]*?^\\}$|^${nome}\\(\\) \\{.*\\}$`, 'm').exec(stdin)?.[0] ?? '';
  assert.ok(funcao, `a função ${nome} vai junto no script`);
  const r = spawnSync('bash', ['-c', `${funcao}\n${corpo}`], { encoding: 'utf8', env: { ...process.env, ...env, PATH: `${join(d, 'bin')}:${process.env.PATH ?? ''}` } });
  return { status: r.status, saida: r.stdout + r.stderr };
}

test('o valor do mapa no yml tem de ser IGUAL ao do serviço (pedaço não vale; aspas e dois-pontos do yaml valem)', () => {
  const sim = (yml: string, valor: string): boolean => rodarFuncao('yml_tem_mapa', `yml_tem_mapa '${valor}' && echo SIM || echo NAO`, yml).saida.trim() === 'SIM';
  assert.equal(sim('    environment:\n      - CHATWOOT_UNIDADE_CAIXAS=parauapebas:2,3,7,8,10\n', 'parauapebas:2,3,7,8,10'), true);
  assert.equal(sim('      - CHATWOOT_UNIDADE_CAIXAS=parauapebas:2,3,7,8,10\n', 'parauapebas:2,3'), false, 'o serviço tem menos que o yml: o deploy alargaria o acesso');
  assert.equal(sim('      CHATWOOT_UNIDADE_CAIXAS: "salto:5"\n', 'salto:5'), true);
  assert.equal(sim('      CHATWOOT_UNIDADE_CAIXAS: "salto:55"\n', 'salto:5'), false);
  assert.equal(sim('      - OUTRA=1\n', 'salto:5'), false);
});

test('contas_protegidas do script lê a lista como o initializer: separa por vírgula, número puro, «1 2» cai fora, vazio = 1', () => {
  const stub = (v: string): string => {
    const d = mkdtempSync(join(tmpdir(), 'priv-contas-'));
    temporarios.push(d);
    mkdirSync(join(d, 'bin'));
    writeFileSync(join(d, 'bin', 'docker'), `#!/usr/bin/env bash\n[ -z "${v}" ] || echo "CHATWOOT_CONTATOS_CONTAS=${v}"\n`);
    chmodSync(join(d, 'bin', 'docker'), 0o755);
    const stdin = rodar(['--executar']).stdinSsh;
    const env = /^env_do_servico\(\) \{[\s\S]*?^\}$/m.exec(stdin)?.[0] ?? '';
    const f = /^contas_protegidas\(\) \{[\s\S]*?^\}$/m.exec(stdin)?.[0] ?? '';
    return spawnSync('bash', ['-c', `${env}\n${f}\ncontas_protegidas`], { encoding: 'utf8', env: { ...process.env, PATH: `${join(d, 'bin')}:${process.env.PATH ?? ''}` } }).stdout.trim();
  };
  assert.equal(stub(''), '1');
  assert.equal(stub('1,4'), '1 4');
  assert.equal(stub('1, 4'), '1 4');
  assert.equal(stub('1 4'), '1', 'item torto (dois números sem vírgula): o Ruby ignora, o script também');
  assert.equal(stub('007,x'), '7');
  assert.equal(stub('abc'), '1');
});
