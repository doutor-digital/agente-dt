/**
 * Tradução do `external_error` de mensagem que falhou («Por que não foi enviada»): a tabela da Meta, os 4 formatos reais medidos em produção (17/12/2026),
 * a versão do navegador igual à do servidor e nenhum telefone no texto que sobe para o suporte.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ERRO_SEM_CODIGO,
  META_SEM_DETALHE,
  MOTIVOS_META,
  PADROES_TEXTO,
  SEM_MOTIVO,
  logicaMotivoFalhaCliente,
  motivoDaFalha,
  separarCodigo,
  semNumerosLongos,
} from './falha-envio-motivo.js';

type Cliente = { traduzir(cru: unknown): ReturnType<typeof motivoDaFalha>; separar(cru: unknown): { codigo: string | null; texto: string } };
const cliente = new Function(logicaMotivoFalhaCliente())() as Cliente;

// os códigos pedidos no brief (17/12), conferidos na documentação oficial da Cloud API
const PEDIDOS = ['130472', '131047', '131026', '131049', '131042', '131048', '131056', '130429', '132000', '132001', '132005', '132007', '132012', '132015', '132016', '131051', '131052', '131053', '131031', '368', '131000'];

// formatos REAIS medidos em produção (90 dias, 9 falhas no CRM inteiro)
const REAIS = [
  "130472: User's number is part of an experiment",
  '(#131000) Something went wrong',
  'Net::ReadTimeout with #<TCPSocket:(closed)>',
  "10 - To use 'Human Agent', your use of this endpoint must be reviewed and approved by Facebook. To submit this 'Human Agent' feature for review please read our documentation",
];

test('a tabela cobre TODOS os códigos pedidos, cada um com motivo e pelo menos um passo, em frases curtas e sem jargão', () => {
  for (const c of PEDIDOS) {
    const r = MOTIVOS_META[c];
    assert.ok(r, `falta o código ${c}`);
    assert.ok(r!.porque.length > 20 && r!.porque.length < 330, `motivo do ${c}`);
    assert.ok(r!.fazer.length >= 1 && r!.fazer.every((f) => f.length > 5 && f.length < 200), `passos do ${c}`);
  }
  // nada de termo técnico na tela da secretária
  const jargao = /\b(API|webhook|template|payload|token|endpoint|HTTP|JSON|Cloud|WABA|Kapso|Evolution|Chatwoot|status code|timeout)\b/i;
  const tudo: string[] = [];
  for (const r of [...Object.values(MOTIVOS_META), META_SEM_DETALHE, SEM_MOTIVO, ERRO_SEM_CODIGO, ...PADROES_TEXTO.map((p) => p.regra)]) tudo.push(r.porque, ...r.fazer);
  for (const t of tudo) assert.ok(!jargao.test(t), `jargão em: ${t}`);
});

test('130472 (o caso real da Cleia, conversa 3106): motivo em português, sem culpar crédito nem o CRM, e o passo certo: falar por outro meio e esperar o paciente responder', () => {
  const m = motivoDaFalha("130472: User's number is part of an experiment");
  assert.equal(m.codigo, '130472');
  assert.equal(m.conhecido, true);
  assert.equal(m.tecnico, "130472 · User's number is part of an experiment");
  assert.match(m.porque, /grupo de teste/);
  assert.match(m.porque, /não foi cobrada/);
  assert.ok(m.fazer.some((f) => /Tentar de novo dá o mesmo erro/.test(f)), 'a doc diz que repetir dá o mesmo erro');
  assert.ok(m.fazer.some((f) => /outro meio/.test(f)) && m.fazer.some((f) => /Não oficial/.test(f)) && m.fazer.some((f) => /responder/.test(f)));
});

test('os 4 formatos reais: código com «:», «(#código)», erro de rede da Evolution (sem código) e Instagram «10 - … Human Agent»', () => {
  const a = motivoDaFalha(REAIS[0]); assert.deepEqual([a.codigo, a.conhecido], ['130472', true]);
  const b = motivoDaFalha(REAIS[1]); assert.deepEqual([b.codigo, b.conhecido, b.tecnico], ['131000', true, '131000 · Something went wrong']);
  assert.equal(b.porque, MOTIVOS_META['131000']!.porque);
  const c = motivoDaFalha(REAIS[2]);
  assert.deepEqual([c.codigo, c.conhecido], [null, true]);
  assert.match(c.porque, /demorou demais/);
  assert.ok(c.fazer[0]!.includes('para não mandar duas vezes'), 'a mensagem pode ter saído (#823): olhar o celular ANTES de reenviar');
  assert.equal(c.tecnico, 'Net::ReadTimeout with #<TCPSocket:(closed)>');
  const d = motivoDaFalha(REAIS[3]); assert.deepEqual([d.codigo, d.conhecido], ['10', true]);
  assert.match(d.porque, /Instagram/);
  assert.match(d.tecnico, /^10 · To use 'Human Agent'/);
});

test('código que não está na tabela: «A Meta recusou e não explicou em detalhe» + o texto original; erro sem código desconhecido e falha sem erro nenhum também são honestos', () => {
  const x = motivoDaFalha('(#131055) Method not allowed');
  assert.deepEqual([x.codigo, x.conhecido, x.porque], ['131055', false, 'A Meta recusou e não explicou em detalhe.']);
  assert.equal(x.tecnico, '131055 · Method not allowed');
  const y = motivoDaFalha('algo que ninguém previu');
  assert.deepEqual([y.codigo, y.conhecido, y.tecnico], [null, false, 'algo que ninguém previu']);
  assert.equal(y.porque, ERRO_SEM_CODIGO.porque);
  for (const vazio of [undefined, null, '', '   ', 0, {}, [], true]) {
    const z = motivoDaFalha(vazio);
    assert.deepEqual([z.codigo, z.conhecido, z.tecnico, z.porque], [null, false, 'sem código', SEM_MOTIVO.porque], `entrada ${JSON.stringify(vazio)}`);
  }
});

test('o texto que sobe para o suporte NUNCA leva telefone (≥ 9 dígitos), mas mantém o código; entrada enorme é cortada', () => {
  assert.equal(semNumerosLongos('o número +55 63 99102-1043 não tem WhatsApp'), 'o número … não tem WhatsApp');
  assert.equal(semNumerosLongos('5563991021043'), '…');
  assert.equal(semNumerosLongos('código 131047 e 2026'), 'código 131047 e 2026');
  const m = motivoDaFalha('(#131026) Message undeliverable to 5563991021043 (+55 63 99102-1043)');
  assert.ok(!/\d{7,}/.test(m.tecnico) && !m.tecnico.includes('99102'), m.tecnico);
  assert.ok(m.tecnico.startsWith('131026 · '));
  assert.ok(motivoDaFalha('x'.repeat(5000)).tecnico.length <= 300);
  assert.deepEqual(separarCodigo('130472: a: b'), { codigo: '130472', texto: 'a: b' });
  assert.deepEqual(separarCodigo('130472'), { codigo: null, texto: '130472' }, 'só o número, sem «:», não é código (não chuta)');
});

test('o código só vale no COMEÇO do texto: um número no meio nunca vira código', () => {
  assert.equal(motivoDaFalha('erro 131047 no meio').codigo, null);
  assert.equal(motivoDaFalha('400 Bad Request').codigo, null);
});

// ── a versão do navegador (menu.js) tem de dar o MESMO resultado que a do servidor ──────────────────────────────────────────
test('PARIDADE: a versão do navegador e a do servidor dão o mesmo resultado em todo o código da tabela e nos formatos reais', () => {
  const casos: unknown[] = [
    ...REAIS,
    ...Object.keys(MOTIVOS_META).flatMap((c) => [`${c}: texto`, `(#${c}) texto`, `${c} - texto`, `${c}:`]),
    '(#131055) Method not allowed', 'algo que ninguém previu', '', '   ', undefined, null, 5, {},
    'Failed to open TCP connection to evolution:8080 (Connection refused)', 'Net::OpenTimeout', 'execution expired',
    '(#131026) Message undeliverable to 5563991021043', 'x'.repeat(500), "130472: User's number is part of an experiment",
  ];
  for (const c of casos) assert.deepEqual(JSON.parse(JSON.stringify(cliente.traduzir(c))), JSON.parse(JSON.stringify(motivoDaFalha(c))), `entrada ${JSON.stringify(c)?.slice(0, 80)}`);
  assert.equal(PADROES_TEXTO.length, 3);
});

test('a versão do navegador: sem backtick nem «${», sem innerHTML/eval/rede, e a tabela inteira vai junto (uma só)', () => {
  const j = logicaMotivoFalhaCliente();
  for (const proibido of ['`', '${', 'innerHTML', 'eval(', 'fetch(', 'XMLHttpRequest', 'document.', 'window.']) assert.ok(!j.includes(proibido), proibido);
  for (const c of PEDIDOS) assert.ok(j.includes(`"${c}"`), `a tabela do navegador tem o ${c}`);
  assert.ok(!j.includes('</') && !/<!--/.test(j), 'nada fecha uma tag <script> por acidente');
  assert.doesNotThrow(() => new Function(j));
});
