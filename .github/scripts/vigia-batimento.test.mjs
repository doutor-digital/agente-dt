// O script do PC (ops/vigia-batimento-joao.sh) contra um `gh` falso: o que ele grava em cada situação.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, utimesSync, rmSync, readFileSync, chmodSync, existsSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../ops/vigia-batimento-joao.sh', import.meta.url));

function montar() {
  const dir = mkdtempSync(join(tmpdir(), 'bat-'));
  const gh = join(dir, 'gh-falso.sh');
  writeFileSync(gh, '#!/usr/bin/env bash\necho "$@" >> "$(dirname "$0")/chamadas.txt"\n[ -e "$(dirname "$0")/GH_FALHA" ] && exit 1\nexit 0\n');
  chmodSync(gh, 0o755);
  return { dir, gh };
}
const rodar = ({ dir, gh }, extra = {}) => spawnSync('bash', [SCRIPT], { env: { PATH: process.env.PATH, VIGIA_DIR: dir, VIGIA_GH: gh, ...extra }, encoding: 'utf8' });
const ultimaGravacao = (dir) => {
  const linhas = readFileSync(join(dir, 'chamadas.txt'), 'utf8').trim().split('\n');
  return linhas[linhas.length - 1].match(/--body (\S+)/)[1];
};
const lock = (dir, epoch) => { const f = join(dir, '.vigia.lock'); writeFileSync(f, ''); utimesSync(f, epoch, epoch); };

test('grava a hora do lock (não a hora de agora); lock velho grava hora velha em vez de calar', () => {
  const m = montar();
  const agora = Math.floor(Date.now() / 1000);
  lock(m.dir, agora - 60);
  rodar(m);
  assert.equal(ultimaGravacao(m.dir), String(agora - 60));
  lock(m.dir, agora - 3 * 3600); // vigia parado há 3 h: o valor ENVELHECE (o GitHub percebe), o script não sai calado
  rodar(m);
  assert.equal(ultimaGravacao(m.dir), String(agora - 3 * 3600));
  rmSync(m.dir, { recursive: true });
});

test('sem lock grava 0 (sem batimento)', () => {
  const m = montar();
  rodar(m);
  assert.equal(ultimaGravacao(m.dir), '0');
  rmSync(m.dir, { recursive: true });
});

test('PAUSADO grava «pausado»; apagado o PAUSADO o valor VOLTA a ser a hora do lock (não fica «pausado» para sempre)', () => {
  const m = montar();
  const agora = Math.floor(Date.now() / 1000);
  lock(m.dir, agora - 30);
  writeFileSync(join(m.dir, 'PAUSADO'), '');
  rodar(m);
  assert.equal(ultimaGravacao(m.dir), 'pausado');
  rmSync(join(m.dir, 'PAUSADO'));
  rodar(m);
  assert.equal(ultimaGravacao(m.dir), String(agora - 30));
  rmSync(m.dir, { recursive: true });
});

test('sem VIGIA_DIR usa a pasta onde o script está (a cópia instalada na pasta do vigia, fora do repositório)', () => {
  const m = montar();
  const copia = join(m.dir, 'vigia-batimento.sh');
  copyFileSync(SCRIPT, copia);
  const agora = Math.floor(Date.now() / 1000);
  lock(m.dir, agora - 10);
  const r = spawnSync('bash', [copia], { env: { PATH: process.env.PATH, VIGIA_GH: m.gh }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(ultimaGravacao(m.dir), String(agora - 10));
  rmSync(m.dir, { recursive: true });
});

test('gh falhando deixa o erro num arquivo (sem segredo) e não quebra o cron', () => {
  const m = montar();
  writeFileSync(join(m.dir, 'GH_FALHA'), '');
  const r = rodar(m);
  assert.equal(r.status, 0);
  assert.match(readFileSync(join(m.dir, '.batimento-erro.log'), 'utf8'), /gh variable set falhou/);
  assert.ok(existsSync(join(m.dir, 'chamadas.txt')));
  rmSync(m.dir, { recursive: true });
});

test('o cron NÃO tem PATH (env -i PATH=/usr/bin:/bin): o script acha o gh em ~/.local/bin', () => {
  const m = montar();
  const casa = join(m.dir, 'casa');
  mkdirSync(join(casa, '.local/bin'), { recursive: true });
  const gh = join(casa, '.local/bin/gh');
  writeFileSync(gh, '#!/usr/bin/env bash\necho "$@" >> "' + join(m.dir, 'chamadas.txt') + '"\n');
  chmodSync(gh, 0o755);
  const agora = Math.floor(Date.now() / 1000);
  lock(m.dir, agora - 20);
  const r = spawnSync('/usr/bin/env', ['-i', 'PATH=/usr/bin:/bin', `HOME=${casa}`, `VIGIA_DIR=${m.dir}`, 'bash', SCRIPT], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!existsSync(join(m.dir, '.batimento-erro.log')), 'achou o gh: nada de erro no log');
  assert.equal(ultimaGravacao(m.dir), String(agora - 20));
  // e sem o gh em lugar nenhum, o erro fica registrado (o teste prova que a busca é mesmo pelo PATH do cron)
  rmSync(gh);
  rmSync(join(m.dir, 'chamadas.txt'));
  spawnSync('/usr/bin/env', ['-i', 'PATH=/usr/bin:/bin', `HOME=${casa}`, `VIGIA_DIR=${m.dir}`, 'bash', SCRIPT], { encoding: 'utf8' });
  assert.match(readFileSync(join(m.dir, '.batimento-erro.log'), 'utf8'), /gh variable set falhou/);
  rmSync(m.dir, { recursive: true });
});
