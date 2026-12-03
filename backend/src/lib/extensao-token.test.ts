import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TOQUE_MINIMO_MS, emitirToken, hashDoToken, novoToken, tokenDoCabecalho, validarToken } from './extensao-token.js';
import { armazemEmMemoria } from './extensao-apoio-teste.js';

const AGORA = new Date('2026-12-03T15:00:00Z');
const dados = { unitId: 'u1', origem: 'chatwoot' as const, agenteId: 7, email: 'Recepcao@Clinica.com', nome: 'Ana' };

describe('token da extensão', () => {
  it('o token tem prefixo e tamanho fixos, e o hash NÃO é o token', () => {
    const { token, hash } = novoToken();
    assert.match(token, /^dde_[A-Za-z0-9_-]{43}$/);
    assert.notEqual(hash, token);
    assert.equal(hash, hashDoToken(token));
    assert.notEqual(novoToken().token, token);
  });

  it('só `Bearer dde_…` com o formato certo passa pelo cabeçalho', () => {
    const { token } = novoToken();
    assert.equal(tokenDoCabecalho(`Bearer ${token}`), token);
    for (const ruim of [undefined, '', token, `Basic ${token}`, 'Bearer dde_curto', `Bearer ${token}x`, `Bearer ${token.replace('dde_', 'xxx_')}`]) assert.equal(tokenDoCabecalho(ruim), null, String(ruim));
  });

  it('o banco guarda só o hash (e o e-mail em minúsculas)', async () => {
    const arm = armazemEmMemoria();
    const { token } = await emitirToken(arm, dados, AGORA);
    assert.equal(arm.linhas.length, 1);
    assert.ok(!JSON.stringify(arm.linhas).includes(token), 'o token não pode estar em nenhum campo gravado');
    assert.equal(arm.linhas[0]!.email, 'recepcao@clinica.com');
  });

  it('vale 30 dias: no último minuto vale, no vencimento não', async () => {
    const arm = armazemEmMemoria();
    const { token, expiraEm } = await emitirToken(arm, dados, AGORA);
    assert.equal(expiraEm.getTime() - AGORA.getTime(), 30 * 86_400_000);
    assert.ok(await validarToken(arm, token, new Date(expiraEm.getTime() - 60_000)));
    assert.equal(await validarToken(arm, token, expiraEm), null);
  });

  it('revogado, desconhecido e vazio dão a mesma resposta: null', async () => {
    const arm = armazemEmMemoria();
    const { token } = await emitirToken(arm, dados, AGORA);
    assert.ok(await validarToken(arm, token, AGORA));
    assert.equal(await arm.revogar(arm.linhas[0]!.id, AGORA), true);
    assert.equal(await validarToken(arm, token, AGORA), null);
    assert.equal(await arm.revogar(arm.linhas[0]!.id, AGORA), false, 'revogar de novo não finge que revogou');
    assert.equal(await validarToken(arm, novoToken().token, AGORA), null);
    assert.equal(await validarToken(arm, null, AGORA), null);
  });

  it('devolve a UNIDADE do token (é ela que limita o que a pessoa vê)', async () => {
    const arm = armazemEmMemoria();
    const { token } = await emitirToken(arm, { ...dados, unitId: 'unidade-A' }, AGORA);
    assert.equal((await validarToken(arm, token, AGORA))?.unitId, 'unidade-A');
  });

  it('o «último uso» só é regravado a cada 5 minutos', async () => {
    const arm = armazemEmMemoria();
    const { token } = await emitirToken(arm, dados, AGORA);
    await validarToken(arm, token, AGORA);
    await new Promise((r) => setImmediate(r));
    const primeiro = arm.linhas[0]!.ultimoUsoEm;
    assert.deepEqual(primeiro, AGORA);
    await validarToken(arm, token, new Date(AGORA.getTime() + 60_000));
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(arm.linhas[0]!.ultimoUsoEm, AGORA, 'um minuto depois não regrava');
    const depois = new Date(AGORA.getTime() + TOQUE_MINIMO_MS);
    await validarToken(arm, token, depois);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(arm.linhas[0]!.ultimoUsoEm, depois);
  });

  it('revogar por e-mail revoga todos os ativos daquele e-mail, só na unidade pedida', async () => {
    const arm = armazemEmMemoria();
    const a = await emitirToken(arm, { ...dados, unitId: 'A' }, AGORA);
    const b = await emitirToken(arm, { ...dados, unitId: 'B' }, AGORA);
    assert.equal(await arm.revogarDoEmail('recepcao@clinica.com', 'A', AGORA), 1);
    assert.equal(await validarToken(arm, a.token, AGORA), null);
    assert.ok(await validarToken(arm, b.token, AGORA));
  });
});
