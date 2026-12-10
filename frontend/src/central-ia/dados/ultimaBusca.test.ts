// Roda com: node --experimental-strip-types --disable-warning=ExperimentalWarning --test src/central-ia/dados/ultimaBusca.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { criarBuscadorDaUltima } from './ultimaBusca.ts';

function adiada<T>() {
  let resolver!: (v: T) => void;
  let rejeitar!: (e: unknown) => void;
  const promessa = new Promise<T>((ok, ruim) => {
    resolver = ok;
    rejeitar = ruim;
  });
  return { promessa, resolver, rejeitar };
}

test('resposta VELHA que chega depois da nova é descartada (esconder e mostrar a aba rápido)', async () => {
  const pendentes = [adiada<string>(), adiada<string>()];
  let n = 0;
  const vistas: string[] = [];
  const b = criarBuscadorDaUltima(() => pendentes[n++]!.promessa, { aoOk: (r) => vistas.push(r), aoErro: () => assert.fail('sem erro') });
  const primeira = b.executar(true);
  const segunda = b.executar(true); // a aba voltou: busca de novo
  pendentes[1]!.resolver('nova');
  await segunda;
  pendentes[0]!.resolver('velha'); // chega atrasada
  await primeira;
  assert.deepEqual(vistas, ['nova']);
});

test('na ordem normal a última vale; erro velho também é descartado', async () => {
  const p = [adiada<string>(), adiada<string>()];
  let n = 0;
  const vistas: string[] = [];
  const erros: unknown[] = [];
  const b = criarBuscadorDaUltima(() => p[n++]!.promessa, { aoOk: (r) => vistas.push(r), aoErro: (e) => erros.push(e) });
  const a = b.executar(false);
  const c = b.executar(true);
  p[0]!.rejeitar(new Error('velho'));
  await a;
  p[1]!.resolver('ok');
  await c;
  assert.deepEqual(vistas, ['ok']);
  assert.deepEqual(erros, []);
});

test('depois de encerrar (trocou o filtro ou saiu da tela) nada chega aos ouvintes; «terminou» só para a última', async () => {
  const p = [adiada<string>(), adiada<string>()];
  let n = 0;
  let terminou = 0;
  const vistas: string[] = [];
  const b = criarBuscadorDaUltima(() => p[n++]!.promessa, { aoOk: (r) => vistas.push(r), aoErro: () => {}, aoTerminarAUltima: () => terminou++ });
  const a = b.executar(true);
  const c = b.executar(true);
  p[0]!.resolver('velha');
  await a;
  assert.equal(terminou, 0); // a velha não desliga o «atualizando» da nova
  b.encerrar();
  p[1]!.resolver('tarde');
  await c;
  assert.deepEqual(vistas, ['velha']); // a boa que chegou ANTES de encerrar valeu; a que chegou depois, não
  assert.equal(terminou, 0);
});

test('resposta boa mais velha que chega ANTES da última busca terminar é aproveitada (mesmos parâmetros), e a nova a substitui', async () => {
  const p = [adiada<string>(), adiada<string>()];
  let n = 0;
  const vistas: string[] = [];
  const b = criarBuscadorDaUltima(() => p[n++]!.promessa, { aoOk: (r) => vistas.push(r), aoErro: () => assert.fail('sem erro') });
  const a = b.executar(false);
  const c = b.executar(true);
  p[0]!.resolver('primeira');
  await a;
  assert.deepEqual(vistas, ['primeira']);
  p[1]!.resolver('segunda');
  await c;
  assert.deepEqual(vistas, ['primeira', 'segunda']);
});

test('erro da busca mais velha continua descartado quando já há uma mais nova em andamento', async () => {
  const p = [adiada<string>(), adiada<string>()];
  let n = 0;
  const erros: unknown[] = [];
  const b = criarBuscadorDaUltima(() => p[n++]!.promessa, { aoOk: () => {}, aoErro: (e) => erros.push(e) });
  const a = b.executar(false);
  const c = b.executar(true);
  p[0]!.rejeitar(new Error('velho'));
  await a;
  assert.deepEqual(erros, []);
  p[1]!.resolver('ok');
  await c;
});
