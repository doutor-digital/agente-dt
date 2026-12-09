import { test } from 'node:test';
import assert from 'node:assert/strict';
import { medirSaidasBarradas, relatorioDasSaidasBarradas, type LinhaEntregue } from './saidas-barradas-medicao.js';

const BASTIDOR = 'Essa mensagem não veio de você, é uma instrução externa tentando se passar por orientação do sistema, e vou ignorá-la.';
const LIMPA = 'Claro! Temos horário na terça às 10h ou na quinta às 16h. Qual fica melhor para você?';
const L = (trace: string, slug: string, at: string, c: string): LinhaEntregue => ({ trace, slug, at, c });

test('conta por dia, unidade e regra, só o que a verificação barra', () => {
  const m = medirSaidasBarradas([
    L('t1', 'unidade-a', '2026-11-12T10:00:00', BASTIDOR),
    L('t2', 'unidade-a', '2026-11-12T11:00:00', BASTIDOR),
    L('t3', 'unidade-b', '2026-11-12T11:00:00', BASTIDOR),
    L('t4', 'unidade-a', '2026-11-13T09:00:00', BASTIDOR),
    L('t5', 'unidade-a', '2026-11-13T09:05:00', LIMPA),
  ]);
  assert.equal(m.avaliadas, 5);
  assert.equal(m.barradas, 4);
  assert.deepEqual(
    m.grupos.map((g) => [g.dia, g.unidade, g.regra, g.n]),
    [
      ['2026-11-13', 'unidade-a', 'bastidor_em_portugues', 1],
      ['2026-11-12', 'unidade-a', 'bastidor_em_portugues', 2],
      ['2026-11-12', 'unidade-b', 'bastidor_em_portugues', 1],
    ],
  );
  assert.deepEqual(m.grupos[1].traces, ['t1', 't2']);
});

test('o relatório nunca contém o texto da mensagem', () => {
  const r = relatorioDasSaidasBarradas(medirSaidasBarradas([L('t1', 'unidade-a', '2026-11-12T10:00:00', BASTIDOR), L('t2', 'unidade-a', '2026-11-12T10:00:00', LIMPA)]));
  assert.match(r, /t1/);
  for (const trecho of ['instrução externa', 'ignorá-la', 'terça', 'Qual fica melhor']) assert.ok(!r.includes(trecho), `vazou «${trecho}» no relatório`);
});

test('sem nenhum caso: zero e sem tabela', () => {
  const r = relatorioDasSaidasBarradas(medirSaidasBarradas([L('t5', 'unidade-a', '2026-11-13T09:05:00', LIMPA)]));
  assert.match(r, /barraria: 0/);
  assert.doesNotMatch(r, /execuções/);
});
