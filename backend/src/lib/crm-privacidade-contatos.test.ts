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
function rodar(args: string[]): { status: number | null; stdout: string; stderr: string; argsSsh: string; stdinSsh: string } {
  const d = mkdtempSync(join(tmpdir(), 'priv-contatos-'));
  temporarios.push(d);
  const bin = join(d, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'ssh'), `#!/usr/bin/env bash\necho "$@" > "${d}/ssh-args"\ncat > "${d}/ssh-stdin"\n`);
  chmodSync(join(bin, 'ssh'), 0o755);
  const r = spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, HOME: d } });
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

test('o initializer embrulha os 7 pontos do Chatwoot 4.19.1 que expõem contato, e não aplica pela metade', () => {
  const alvos = [...ruby.matchAll(/^\s+\['([A-Za-z:0-9]+)', [A-Za-z]+\],?$/gm)].map((m) => m[1]);
  assert.deepEqual(alvos.sort(), [
    'Api::V1::Accounts::Actions::ContactMergesController',
    'Api::V1::Accounts::Companies::ContactsController',
    'Api::V1::Accounts::Contacts::BaseController',
    'Api::V1::Accounts::ContactsController',
    'Api::V1::Accounts::ConversationsController',
    'Contacts::FilterService',
    'SearchService',
  ]);
  assert.ok(ruby.indexOf('alvos = GANCHOS.map') < ruby.indexOf('alvos.each do'), 'confere TUDO antes de aplicar qualquer gancho');
  assert.match(ruby, /raise "#\{nome\} não tem/);
});

test('contato recém-criado sem conversa só abre por id (nunca em lista/busca): `orfaos: true` só nas rotas por id e na mesclagem', () => {
  const comOrfao = [...ruby.matchAll(/orfaos: true\)/g)].length;
  assert.equal(comOrfao, 2, 'exigir_visivel! e MesclarContatos');
  assert.match(ruby, /def visiveis\(escopo, user, account, orfaos: false\)/);
});

test('o script SEM --executar não muda nada na VPS (padrão é só conferir) e recusa modo desconhecido', () => {
  const r = rodar([]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.argsSsh, /MODO=--conferir/, 'o modo padrão é só conferir');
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
  assert.match(r.stdinSsh, /--update-order start-first/);
  assert.doesNotMatch(r.stdinSsh, /rm -rf|DROP|TRUNCATE|DELETE FROM/i);
  assert.doesNotMatch(r.stdinSsh, /psql/, 'não toca no banco do Chatwoot');
});

test('desligar e religar mexem só na chave; desfazer só tira a montagem', () => {
  assert.match(rodar(['--desligar']).stdinSsh, /--env-add CHATWOOT_CONTATOS_POR_CAIXA=0/);
  assert.match(rodar(['--religar']).stdinSsh, /--env-rm CHATWOOT_CONTATOS_POR_CAIXA/);
  assert.match(rodar(['--desfazer']).stdinSsh, /--mount-rm "\$ALVO"/);
});
