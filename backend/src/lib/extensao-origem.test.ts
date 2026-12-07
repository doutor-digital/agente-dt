import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { idsDaExtensao, origemDaExtensaoPermitida } from './extensao-origem.js';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const OUTRO = 'ponmlkjihgfedcbaponmlkjihgfedcba';

describe('origem da extensão (CORS)', () => {
  it('lista vazia = ninguém (fecha por padrão)', () => {
    assert.equal(origemDaExtensaoPermitida(`chrome-extension://${ID}`, {}), false);
    assert.deepEqual(idsDaExtensao({}), []);
  });
  it('só o id da lista passa; outro id, outro esquema e site comum não', () => {
    const e = { EXTENSAO_IDS: ID } as NodeJS.ProcessEnv;
    assert.equal(origemDaExtensaoPermitida(`chrome-extension://${ID}`, e), true);
    assert.equal(origemDaExtensaoPermitida(`chrome-extension://${OUTRO}`, e), false);
    assert.equal(origemDaExtensaoPermitida(`moz-extension://${ID}`, e), false);
    assert.equal(origemDaExtensaoPermitida('https://web.whatsapp.com', e), false);
    assert.equal(origemDaExtensaoPermitida(`chrome-extension://${ID}/`, e), false, 'origem não leva barra: não aceita variação');
    assert.equal(origemDaExtensaoPermitida(undefined, e), false);
  });
  it('aceita mais de um id (piloto + produção) e ignora lixo na lista', () => {
    const e = { EXTENSAO_IDS: ` ${ID}, ${OUTRO} ,curto,ZZZ` } as NodeJS.ProcessEnv;
    assert.deepEqual(idsDaExtensao(e), [ID, OUTRO]);
  });
});
