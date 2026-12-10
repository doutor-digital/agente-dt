// Roda com: node --experimental-strip-types --disable-warning=ExperimentalWarning --test src/central-ia/dados/useConsulta.test.ts
// O hook `useConsulta` é fino: liga o buscador (`ultimaBusca.ts`) e as regras de estado (`estadoDaConsulta.ts`) ao React.
// Aqui as duas peças reais são ligadas do mesmo jeito que o hook liga, sem React, e o relógio de 30 s roda com relógio falso.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { comHora, estadoAposErro, ouvintesDaConsulta, type EstadoDaConsulta } from './estadoDaConsulta.ts';
import { iniciarRelogioDeFundo, type DocumentoMinimo } from './relogioDeFundo.ts';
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

/**
 * O que o hook guarda (estado, dado, erro, hora) com os MESMOS ouvintes do hook (`ouvintesDaConsulta`) e a mesma busca com hora
 * (`comHora`): o hook só troca este registro pelos `setState` do React. Desfazer um conserto nos ouvintes derruba estes testes.
 */
function montarConsulta(buscas: Array<ReturnType<typeof adiada<string>>>, agora: () => number = () => 0) {
  const tela = { estado: 'carregando' as EstadoDaConsulta, dados: null as string | null, erro: null as unknown, atualizadoEm: null as number | null };
  let n = 0;
  const buscador = criarBuscadorDaUltima(
    comHora(() => buscas[n++]!.promessa, agora),
    ouvintesDaConsulta<string>({
      setDados: (v) => (tela.dados = v),
      setErro: (v) => (tela.erro = v),
      setEstado: (v) => (tela.estado = typeof v === 'function' ? v(tela.estado) : v),
      setAtualizadoEm: (v) => (tela.atualizadoEm = v),
    }),
  );
  return { tela, buscador };
}

test('BLOQUEIO: a atualização de fundo começa antes da primeira resposta e FALHA: a tela vai a «erro», não fica em «carregando» para sempre', async () => {
  const b = [adiada<string>(), adiada<string>()];
  const { tela, buscador } = montarConsulta(b);
  const primeira = buscador.executar(false); // a busca de entrada, lenta
  assert.equal(tela.estado, 'carregando');
  const fundo = buscador.executar(true); // o relógio de 30 s (ou a volta à aba) dispara antes de a primeira chegar
  b[1]!.rejeitar(new Error('404'));
  await fundo;
  assert.equal(tela.estado, 'erro'); // sem o conserto: 'carregando' com erro '404', sem «Tentar de novo»
  assert.equal(String((tela.erro as Error).message), '404');
  // e a primeira, que ainda vale (mesmos parâmetros), recupera a tela quando chega
  b[0]!.resolver('dados');
  await primeira;
  assert.equal(tela.estado, 'ok');
  assert.equal(tela.dados, 'dados');
  assert.equal(tela.erro, null);
});

test('falha silenciosa com dado já na tela NÃO derruba o dado; falha de entrada vira erro', () => {
  assert.equal(estadoAposErro('ok', true), 'ok');
  assert.equal(estadoAposErro('carregando', true), 'erro');
  assert.equal(estadoAposErro('erro', true), 'erro');
  assert.equal(estadoAposErro('carregando', false), 'erro');
  assert.equal(estadoAposErro('ok', false), 'erro');
});

test('com dado na tela, a atualização de fundo que falha mantém o dado e o «ok»', async () => {
  const b = [adiada<string>(), adiada<string>()];
  const { tela, buscador } = montarConsulta(b);
  const a = buscador.executar(false);
  b[0]!.resolver('v1');
  await a;
  const c = buscador.executar(true);
  b[1]!.rejeitar(new Error('rede'));
  await c;
  assert.equal(tela.estado, 'ok');
  assert.equal(tela.dados, 'v1');
});

// ---- o relógio de 30 s, com relógio falso -----------------------------------------------------------------------------

function documentoFalso(): DocumentoMinimo & { esconder: () => void; mostrar: () => void; ouvintes: number } {
  const ouvintes = new Set<() => void>();
  const doc = {
    hidden: false,
    addEventListener: (_: 'visibilitychange', f: () => void) => ouvintes.add(f),
    removeEventListener: (_: 'visibilitychange', f: () => void) => ouvintes.delete(f),
    esconder() {
      doc.hidden = true;
      ouvintes.forEach((f) => f());
    },
    mostrar() {
      doc.hidden = false;
      ouvintes.forEach((f) => f());
    },
    get ouvintes() {
      return ouvintes.size;
    },
  };
  return doc;
}

test('relógio de fundo: atualiza a cada intervalo; aba escondida para; ao voltar atualiza JÁ e religa; parar solta tudo', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const doc = documentoFalso();
  let chamadas = 0;
  const parar = iniciarRelogioDeFundo(30_000, () => chamadas++, doc);
  t.mock.timers.tick(29_999);
  assert.equal(chamadas, 0);
  t.mock.timers.tick(1);
  assert.equal(chamadas, 1);
  t.mock.timers.tick(30_000);
  assert.equal(chamadas, 2);

  doc.esconder(); // aba escondida: nada de busca
  t.mock.timers.tick(5 * 60_000);
  assert.equal(chamadas, 2);

  doc.mostrar(); // voltou: busca na hora, sem esperar 30 s
  assert.equal(chamadas, 3);
  t.mock.timers.tick(30_000);
  assert.equal(chamadas, 4);

  parar();
  assert.equal(doc.ouvintes, 0);
  t.mock.timers.tick(10 * 60_000);
  assert.equal(chamadas, 4);
  t.mock.timers.reset();
});

test('relógio de fundo: aba já escondida ao montar não liga o relógio até voltar', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const doc = documentoFalso();
  doc.hidden = true;
  let chamadas = 0;
  const parar = iniciarRelogioDeFundo(30_000, () => chamadas++, doc);
  t.mock.timers.tick(120_000);
  assert.equal(chamadas, 0);
  doc.mostrar();
  assert.equal(chamadas, 1);
  parar();
  t.mock.timers.reset();
});


test('«atualizado em» é a hora do PEDIDO, não a da chegada (resposta lenta não se passa por «agora»)', async () => {
  const b = [adiada<string>()];
  let relogio = 1_000;
  const { tela, buscador } = montarConsulta(b, () => relogio);
  const p = buscador.executar(false); // pedido às 1.000
  relogio = 91_000; // a resposta demorou 90 s
  b[0]!.resolver('dados');
  await p;
  assert.equal(tela.atualizadoEm, 1_000);
  assert.equal(tela.estado, 'ok');
});
