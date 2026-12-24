import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  conferirEtiquetasDoContato,
  etiquetaDoContatoQueSegura,
  MAX_LEITURAS_DE_CONTATO_POR_CICLO,
  VALIDADE_DA_FALHA_MS,
  VALIDADE_DO_LIVRE_MS,
  VALIDADE_DO_MARCADO_MS,
  type MemoriaDoContato,
} from './chatwoot-regua-contato.js';

const base = (o: Partial<Parameters<typeof conferirEtiquetasDoContato>[0]> & { ler: (id: number) => Promise<string[] | null> }) => ({
  chave: '12|1',
  contatoId: 1,
  memoria: new Map() as MemoriaDoContato,
  leituras: { feitas: 0 },
  agora: 1_000_000,
  ...o,
});

test('as quatro etiquetas seguram, sem diferença de caixa/espaço; as outras não', () => {
  for (const e of ['ia-pausada', 'sem-follow-up', 'nao-perturbar', 'não-perturbar', ' Sem-Follow-Up ']) assert.ok(etiquetaDoContatoQueSegura(['x', e]), e);
  assert.equal(etiquetaDoContatoQueSegura(['vip', 'importado', 'ia-ativa', 'sofia-atendendo']), null);
  assert.equal(etiquetaDoContatoQueSegura([]), null);
});

test('marcado segura por 30 min; livre vale 5 min; falha vale 1 min (e nunca vira «livre»)', async () => {
  let chamadas = 0;
  let etiquetas: string[] | null | Error = ['ia-pausada'];
  const ler = async () => {
    chamadas++;
    if (etiquetas instanceof Error) throw etiquetas;
    return etiquetas;
  };
  const memoria: MemoriaDoContato = new Map();
  const v = (agora: number) => conferirEtiquetasDoContato(base({ ler, memoria, agora }));
  assert.deepEqual(await v(0), { tipo: 'segura', etiqueta: 'ia-pausada' });
  assert.deepEqual(await v(VALIDADE_DO_MARCADO_MS - 1), { tipo: 'segura', etiqueta: 'ia-pausada' });
  assert.equal(chamadas, 1);
  etiquetas = [];
  assert.deepEqual(await v(VALIDADE_DO_MARCADO_MS + 1), { tipo: 'livre' });
  assert.equal(chamadas, 2);
  assert.deepEqual(await v(VALIDADE_DO_MARCADO_MS + VALIDADE_DO_LIVRE_MS - 1), { tipo: 'livre' });
  assert.equal(chamadas, 2);
  etiquetas = new Error('502');
  const t = VALIDADE_DO_MARCADO_MS + VALIDADE_DO_LIVRE_MS + 1;
  assert.equal((await v(t)).tipo, 'sem-leitura');
  assert.equal((await v(t + VALIDADE_DA_FALHA_MS - 1)).tipo, 'sem-leitura');
  assert.equal(chamadas, 3, 'a falha não martela o Chatwoot');
  etiquetas = null;
  assert.equal((await v(t + VALIDADE_DA_FALHA_MS + 1)).tipo, 'sem-leitura');
});

test('teto de leituras por ciclo: passou dele, não lê e não deixa mandar (sem-leitura); quem já está na memória não gasta o teto', async () => {
  let chamadas = 0;
  const ler = async () => {
    chamadas++;
    return [];
  };
  const memoria: MemoriaDoContato = new Map();
  const leituras = { feitas: 0 };
  for (let i = 1; i <= MAX_LEITURAS_DE_CONTATO_POR_CICLO; i++) assert.equal((await conferirEtiquetasDoContato(base({ ler, memoria, leituras, chave: `12|${i}`, contatoId: i }))).tipo, 'livre');
  const estourou = await conferirEtiquetasDoContato(base({ ler, memoria, leituras, chave: '12|999', contatoId: 999 }));
  assert.equal(estourou.tipo, 'sem-leitura');
  assert.equal(chamadas, MAX_LEITURAS_DE_CONTATO_POR_CICLO);
  assert.equal((await conferirEtiquetasDoContato(base({ ler, memoria, leituras, chave: '12|1', contatoId: 1 }))).tipo, 'livre'); // da memória
  assert.equal(chamadas, MAX_LEITURAS_DE_CONTATO_POR_CICLO);
});

test('a memória é por caixa+contato: o mesmo id de contato em outra conta não herda o veredicto', async () => {
  const memoria: MemoriaDoContato = new Map();
  await conferirEtiquetasDoContato(base({ ler: async () => ['ia-pausada'], memoria, chave: '12|5', contatoId: 5 }));
  const outra = await conferirEtiquetasDoContato(base({ ler: async () => [], memoria, chave: '3|5', contatoId: 5 }));
  assert.equal(outra.tipo, 'livre');
});
