import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  _limparSeguidas,
  MAX_SEGURADAS_SEGUIDAS,
  atropeladaNoEnvioEstado,
  conferirNoInstanteDoEnvio,
  decidirNoEnvio,
  TITULO_NAO_SEGURADA,
  ferramentasDoTurno,
  turnoConfirmouAlgo,
  TITULO_SECO_NO_ENVIO,
  TITULO_SEGURADA_NO_ENVIO,
  type EntradaDaDecisao,
} from './atropelada-no-envio.js';
import { _limparPausasProprias, registrarPausaPropria } from './pausa-propria.js';
import { _sairDoDesligamento, chegadaDaPrimeiraPendente, drenarCoalescer, scheduleAgentRun, temPendentes } from './agent-coalescer.js';
import { consumirNaoEntregueDetalhe, limparNaoEntregues, respostasSeguradas } from '../agent/entrega-falha.js';
import { guardarPixDoTurno, pixDoSinalDoTurno, turnoTemPixPendente } from '../agent/sinal-pix-tool.js';
import { automacaoPorId, verificarCatalogo } from './automacoes.js';
import { _limparReplyGap, devolverReplyGap, enforceReplyGap } from './reply-gate.js';
import { SO_NO_KOMMO } from './robos-automacoes.js';

const unit = { id: 'u1', slug: 'doutor-hernia-teste', kommoSubdomain: 'testedoutorhernia' };
const INICIO = 1_000_000;

function entrada(o: Partial<EntradaDaDecisao> = {}): EntradaDaDecisao {
  return {
    estado: 'ligado',
    momento: 'antes_do_envio',
    conta: unit,
    leadId: 777,
    inicioDoTurno: INICIO,
    chegadaDaPendente: INICIO + 4_000,
    turnoComEscrita: false,
    redeDeSeguranca: true,
    reply: 'Oi! Posso te ajudar com a hérnia de disco.',
    mensagemId: 'msg-1',
    agora: INICIO + 9_500,
    ...o,
  };
}

beforeEach(() => {
  _limparSeguidas();
  _limparPausasProprias();
  limparNaoEntregues();
});

// ── a decisão ────────────────────────────────────────────────────────────────────────────────

test('chave DESLIGADA: envia, não grava passo e nem olha a fila (comportamento de hoje)', async () => {
  assert.deepEqual(decidirNoEnvio(entrada({ estado: 'desligado' })), { acao: 'enviar', passo: null });

  let perguntouAFila = false;
  const passos: unknown[] = [];
  const seguro = await conferirNoInstanteDoEnvio({
    unit,
    leadId: 777,
    inicioDoTurno: INICIO,
    momento: 'antes_do_envio',
    reply: 'oi',
    mensagemId: () => 'm',
    turnoComEscrita: () => false,
    recorder: { step: async (p) => void passos.push(p) },
    estado: 'desligado',
    chegadaDaPendente: () => {
      perguntouAFila = true;
      return INICIO + 1;
    },
  });
  assert.equal(seguro, false);
  assert.equal(perguntouAFila, false);
  assert.deepEqual(passos, []);
  assert.equal(consumirNaoEntregueDetalhe(unit.id, 777), null);
  assert.deepEqual(respostasSeguradas(unit.id, 777), []);
});

test('sem mensagem nova na fila: envia, com a chave ligada ou no papel, e sem passo', () => {
  for (const estado of ['ligado', 'seco'] as const) {
    assert.deepEqual(decidirNoEnvio(entrada({ estado, chegadaDaPendente: null })), { acao: 'enviar', passo: null });
  }
});

test('ligada + mensagem nova chegou: segura, com o mesmo prefixo que a recuperação do start restaura', () => {
  const d = decidirNoEnvio(entrada());
  assert.equal(d.acao, 'segurar');
  assert.ok(d.passo!.title.startsWith(TITULO_SEGURADA_NO_ENVIO));
  // `seguradasPendentes` (recuperar-turnos.ts) lê o passo THINKING com título que começa assim e o payload {reply, mensagemId}
  assert.ok(d.passo!.title.startsWith('⏭ Resposta segurada'));
  assert.equal(d.passo!.kind, 'THINKING');
  assert.equal(d.passo!.payload.reply, 'Oi! Posso te ajudar com a hérnia de disco.');
  assert.equal(d.passo!.payload.mensagemId, 'msg-1');
  assert.equal(d.passo!.payload.motivo, 'atropelada');
  assert.equal(d.passo!.payload.atrasoMs, 5_500);
});

test('SECO: só registra «seguraria», com o atraso medido, e envia', () => {
  const d = decidirNoEnvio(entrada({ estado: 'seco' }));
  assert.equal(d.acao, 'enviar');
  assert.ok(d.passo!.title.startsWith(TITULO_SECO_NO_ENVIO));
  assert.equal(d.passo!.payload.atrasoMs, 5_500);
  assert.match(d.passo!.title, /6 s/); // 5,5 s arredondado
});

test('turno com escrita (marcou/remarcou/cancelou, Pix): NUNCA segura, nem ligada; deixa o registro', () => {
  for (const estado of ['ligado', 'seco'] as const) {
    const d = decidirNoEnvio(entrada({ estado, turnoComEscrita: true }));
    assert.equal(d.acao, 'enviar');
    assert.ok(d.passo!.title.startsWith(TITULO_NAO_SEGURADA));
    assert.equal(d.passo!.payload.motivo, 'turno_com_escrita');
  }
});

test('a própria Sofia pausou neste turno: a resposta é o último aviso, sai (o turno seguinte seria pulado)', () => {
  registrarPausaPropria(unit, 777, INICIO + 2_000);
  assert.deepEqual(decidirNoEnvio(entrada()), { acao: 'enviar', passo: null });
});

test('tabela completa: só segura com chave ligada + mensagem nova + sem escrita + sem pausa própria', () => {
  for (const estado of ['desligado', 'seco', 'ligado'] as const) {
    for (const chegada of [null, INICIO + 100]) {
      for (const escrita of [false, true]) {
        for (const pausou of [false, true]) {
          _limparPausasProprias();
          if (pausou) registrarPausaPropria(unit, 777, INICIO + 2_000);
          const d = decidirNoEnvio(entrada({ estado, chegadaDaPendente: chegada, turnoComEscrita: escrita }));
          const devia = estado === 'ligado' && chegada !== null && !escrita && !pausou;
          assert.equal(d.acao === 'segurar', devia, JSON.stringify({ estado, chegada, escrita, pausou }));
          if (estado === 'desligado') assert.equal(d.passo, null);
        }
      }
    }
  }
});

// ── os efeitos ───────────────────────────────────────────────────────────────────────────────

test('ligada: segura de verdade — a resposta fica presa para o próximo turno e o id vai para as «seguradas»', async () => {
  const passos: Array<{ title: string }> = [];
  const seguro = await conferirNoInstanteDoEnvio({
    unit,
    leadId: 777,
    inicioDoTurno: Date.now() - 20_000,
    momento: 'antes_do_envio',
    reply: 'Resposta velha',
    mensagemId: () => 'msg-velha',
    turnoComEscrita: () => false,
    recorder: { step: async (p) => void passos.push(p) },
    estado: 'ligado',
    redeDeSeguranca: true,
    chegadaDaPendente: () => Date.now() - 3_000,
  });
  assert.equal(seguro, true);
  assert.equal(passos.length, 1);
  assert.ok(passos[0].title.startsWith('⏭ Resposta segurada'));
  const presa = consumirNaoEntregueDetalhe(unit.id, 777);
  assert.deepEqual(presa, { texto: 'Resposta velha', motivo: 'atropelada' });
  assert.deepEqual(respostasSeguradas(unit.id, 777), ['msg-velha']);
});

test('SECO: nada fica preso e nada é segurado (só o passo)', async () => {
  const passos: Array<{ title: string }> = [];
  const seguro = await conferirNoInstanteDoEnvio({
    unit,
    leadId: 777,
    inicioDoTurno: Date.now() - 20_000,
    momento: 'depois_do_audio',
    reply: 'Resposta',
    mensagemId: () => 'm',
    turnoComEscrita: () => false,
    recorder: { step: async (p) => void passos.push(p) },
    estado: 'seco',
    chegadaDaPendente: () => Date.now() - 1_000,
  });
  assert.equal(seguro, false);
  assert.equal(passos.length, 1);
  assert.ok(passos[0].title.startsWith(TITULO_SECO_NO_ENVIO));
  assert.equal(consumirNaoEntregueDetalhe(unit.id, 777), null);
  assert.deepEqual(respostasSeguradas(unit.id, 777), []);
});

test('turno que gerou Pix: a conferência olha sem consumir (o envio do código segue possível)', async () => {
  guardarPixDoTurno('trace-pix', '000201...pix');
  assert.equal(turnoTemPixPendente('trace-pix'), true);
  assert.equal(turnoTemPixPendente('trace-pix'), true, 'olhar não consome');
  const passos: Array<{ title: string }> = [];
  const seguro = await conferirNoInstanteDoEnvio({
    unit,
    leadId: 777,
    inicioDoTurno: Date.now() - 20_000,
    momento: 'antes_do_envio',
    reply: 'Segue o Pix do sinal',
    mensagemId: () => 'm',
    turnoComEscrita: () => turnoTemPixPendente('trace-pix'),
    recorder: { step: async (p) => void passos.push(p) },
    estado: 'ligado',
    redeDeSeguranca: true,
    chegadaDaPendente: () => Date.now() - 1_000,
  });
  assert.equal(seguro, false, 'turno com Pix sai como hoje');
  assert.ok(passos[0].title.startsWith(TITULO_NAO_SEGURADA));
  assert.equal(consumirNaoEntregueDetalhe(unit.id, 777), null);
  assert.equal(pixDoSinalDoTurno('trace-pix'), '000201...pix', 'o código continua lá para o envio');
  assert.equal(turnoTemPixPendente('trace-pix'), false);
});

// ── o que o review achou ─────────────────────────────────────────────────────────────────────

function conferencia(o: Partial<Parameters<typeof conferirNoInstanteDoEnvio>[0]> & { passos?: Array<{ title: string; payload?: unknown }> } = {}) {
  const passos = o.passos ?? [];
  return conferirNoInstanteDoEnvio({
    unit,
    leadId: 777,
    inicioDoTurno: Date.now() - 20_000,
    momento: 'antes_do_envio',
    reply: 'resposta',
    mensagemId: () => 'm',
    turnoComEscrita: () => false,
    recorder: { step: async (p) => void passos.push(p) },
    estado: 'ligado',
    redeDeSeguranca: true,
    chegadaDaPendente: () => Date.now() - 2_000,
    ...o,
  });
}

test('áudio aceito pelo Kommo sem confirmação: NUNCA segura (o paciente pode ter ouvido); só registra', async () => {
  const passos: Array<{ title: string; payload?: unknown }> = [];
  assert.equal(await conferencia({ audioTentado: true, momento: 'depois_do_audio', passos }), false);
  assert.ok(passos[0].title.startsWith(TITULO_NAO_SEGURADA));
  assert.equal((passos[0].payload as { motivo: string }).motivo, 'audio_tentado');
  assert.equal(consumirNaoEntregueDetalhe(unit.id, 777), null);
});

test('teto: depois de duas seguradas seguidas a terceira SAI; e quem saiu zera a sequência', async () => {
  assert.equal(MAX_SEGURADAS_SEGUIDAS, 2);
  const passos: Array<{ title: string; payload?: unknown }> = [];
  assert.equal(await conferencia({ passos }), true);
  assert.equal(await conferencia({ passos }), true);
  assert.equal(await conferencia({ passos }), false, 'a terceira sai');
  assert.equal((passos[2].payload as { motivo: string }).motivo, 'teto_de_seguradas_seguidas');
  // a sequência zerou: volta a segurar
  assert.equal(await conferencia({ passos }), true);
  // uma conferência sem mensagem nova (a resposta sai normalmente) também zera
  assert.equal(await conferencia({ chegadaDaPendente: () => null }), false);
  assert.equal(await conferencia({ passos }), true);
  assert.equal(await conferencia({ passos }), true);
  assert.equal(await conferencia({ passos }), false);
});

test('teto não vale no seco (lá nada é segurado): o seco registra todas', async () => {
  const passos: Array<{ title: string }> = [];
  for (let i = 0; i < 4; i++) await conferencia({ estado: 'seco', passos });
  assert.equal(passos.length, 4);
  assert.ok(passos.every((p) => p.title.startsWith(TITULO_SECO_NO_ENVIO)));
});

test('atraso medido não passa do tempo do turno (pedido velho devolvido pela recuperação do start)', () => {
  const d = decidirNoEnvio(entrada({ chegadaDaPendente: INICIO - 20 * 60_000, agora: INICIO + 9_000 }));
  assert.equal(d.passo!.payload.atrasoMs, 9_000);
});

test('as duas conferências do mesmo turno gravam UM passo só (a contagem do seco não infla)', async () => {
  const passos: Array<{ title: string }> = [];
  const registro = { gravou: false };
  await conferencia({ estado: 'seco', passos, registro });
  await conferencia({ estado: 'seco', passos, registro, momento: 'depois_do_audio' });
  assert.equal(passos.length, 1);
});

test('erro dentro da conferência NUNCA custa a resposta: devolve «não segurou» e segue', async () => {
  const seguro = await conferencia({
    chegadaDaPendente: () => {
      throw new Error('falha de leitura');
    },
  });
  assert.equal(seguro, false);
  assert.equal(consumirNaoEntregueDetalhe(unit.id, 777), null);
});

test('sem a rede de segurança (alerta «paciente sem resposta» desligado) a chave ligada NÃO segura; o seco avisa que não seguraria', async () => {
  const passos: Array<{ title: string; payload?: unknown }> = [];
  assert.equal(await conferencia({ redeDeSeguranca: false, passos }), false);
  assert.equal((passos[0].payload as { motivo: string }).motivo, 'sem_rede_de_seguranca');
  assert.equal(consumirNaoEntregueDetalhe(unit.id, 777), null);
  const seco: Array<{ title: string; payload?: unknown }> = [];
  await conferencia({ estado: 'seco', redeDeSeguranca: false, passos: seco });
  assert.equal((seco[0].payload as { redeDeSeguranca: boolean }).redeDeSeguranca, false);
});

test('o teto que liberou a resposta vale para o turno todo: a 2ª conferência não a segura de novo', async () => {
  const registro = { gravou: false, liberadaPeloTeto: false };
  await conferencia({});
  await conferencia({});
  assert.equal(await conferencia({ registro }), false, '1ª conferência do 3º turno: o teto libera');
  assert.equal(registro.liberadaPeloTeto, true);
  assert.equal(await conferencia({ registro, momento: 'depois_do_audio' }), false, '2ª conferência do mesmo turno: continua liberada');
});

test('com a chave desligada nada do turno é lido (nem o id da mensagem, nem as ferramentas)', async () => {
  let leu = false;
  const seguro = await conferencia({
    estado: 'desligado',
    mensagemId: () => { leu = true; return 'x'; },
    turnoComEscrita: () => { leu = true; return false; },
  });
  assert.equal(seguro, false);
  assert.equal(leu, false);
});

test('ferramentas do TURNO: só o que veio depois da última fala do paciente; as que confirmam algo contam', () => {
  const humana = { getType: () => 'human' };
  const ia = (nome: string) => ({ getType: () => 'ai', tool_calls: [{ name: nome }] });
  const historico = [humana, ia('agendar_consulta'), humana, ia('consultar_horarios')];
  assert.deepEqual(ferramentasDoTurno(historico), ['consultar_horarios']);
  assert.equal(turnoConfirmouAlgo(historico), false, 'o agendamento é de um turno ANTERIOR');
  for (const nome of ['agendar_consulta', 'remarcar_consulta', 'cancelar_consulta', 'confirmar_presenca', 'cadastrar_paciente', 'gerar_sinal_pix']) {
    assert.equal(turnoConfirmouAlgo([humana, ia(nome)]), true, nome);
  }
  assert.equal(turnoConfirmouAlgo([humana, ia('registrar_campo')]), false);
  assert.equal(turnoConfirmouAlgo(undefined), false);
});

test('se o passo não grava, NÃO segura (a recuperação do start depende dele): a resposta sai e nada fica preso', async () => {
  const seguro = await conferencia({
    recorder: {
      step: async () => {
        throw new Error('banco fora');
      },
    },
  });
  assert.equal(seguro, false);
  assert.equal(consumirNaoEntregueDetalhe(unit.id, 777), null);
  assert.deepEqual(respostasSeguradas(unit.id, 777), []);
  // e a tentativa que falhou não conta para o teto
  assert.equal(await conferencia({}), true);
  assert.equal(await conferencia({}), true);
});

test('resposta segurada devolve a vaga do intervalo mínimo: o turno seguinte não espera por quem não saiu', async () => {
  _limparReplyGap();
  const t0 = Date.now();
  await enforceReplyGap('u-gap', 1, 30); // reserva: a próxima só em t0+30 s
  devolverReplyGap('u-gap', 1, 30);
  const t1 = Date.now();
  await enforceReplyGap('u-gap', 1, 30); // sem a devolução esperaria ~30 s
  assert.ok(Date.now() - t1 < 1_000, 'o 2º turno não esperou');
  assert.ok(t1 - t0 < 1_000);
  // sem reserva nenhuma, devolver é inofensivo; gap 0 também
  devolverReplyGap('u-nunca', 9, 30);
  devolverReplyGap('u-gap', 1, 0);
  _limparReplyGap();
});

// ── a fila de verdade: mensagem nova durante a espera de digitação, o intervalo mínimo e depois do áudio ──────

/** Abre um turno em curso no coalescer (o `run` só termina quando o teste manda) e devolve como fechá-lo. */
async function turnoEmCurso(slug: string, leadId: number) {
  let terminar!: () => void;
  const run = () => new Promise<void>((r) => { terminar = r; });
  scheduleAgentRun({ unitSlug: slug, leadId, traceId: `t0-${leadId}`, humanMessage: 'primeira', audioUrl: null, imageUrl: null, run });
  // Dispara a janela já (como o SIGTERM faz) para o turno começar a rodar.
  const drenagem = drenarCoalescer(5_000);
  await new Promise((r) => setTimeout(r, 60));
  return { terminar: () => terminar(), drenagem };
}

for (const momento of ['durante a espera de digitação (personaResponseDelaySec)', 'durante o intervalo mínimo (enforceReplyGap)', 'depois do áudio'] as const) {
  test(`mensagem nova chega ${momento}: a conferência do instante do envio a vê e, ligada, segura`, async () => {
    const slug = `slug-${momento.length}`;
    const { terminar, drenagem } = await turnoEmCurso(slug, 901);
    try {
      // Antes de o paciente escrever de novo: nada pendente, a resposta sairia.
      assert.equal(chegadaDaPrimeiraPendente(slug, 901), null);
      assert.equal(temPendentes(slug, 901), false);

      // O paciente escreve DEPOIS da primeira conferência (a de antes da espera) — é o vazamento medido.
      scheduleAgentRun({ unitSlug: slug, leadId: 901, traceId: 't1-901', humanMessage: 'e outra coisa', audioUrl: null, imageUrl: null, run: async () => undefined });
      assert.equal(temPendentes(slug, 901), true);
      const chegou = chegadaDaPrimeiraPendente(slug, 901);
      assert.ok(chegou !== null && Date.now() - chegou < 2_000);

      const passos: Array<{ title: string; payload?: unknown }> = [];
      const m = momento === 'depois do áudio' ? 'depois_do_audio' : 'antes_do_envio';
      const ligada = await conferirNoInstanteDoEnvio({
        unit: { ...unit, slug },
        leadId: 901,
        inicioDoTurno: Date.now() - 10_000,
        momento: m,
        reply: 'resposta à primeira',
        mensagemId: () => 'id-1',
        turnoComEscrita: () => false,
        recorder: { step: async (p) => void passos.push(p) },
        estado: 'ligado',
        redeDeSeguranca: true,
      });
      assert.equal(ligada, true);
      assert.equal((passos[0].payload as { momento: string }).momento, m);
      assert.equal(consumirNaoEntregueDetalhe(unit.id, 901)?.motivo, 'atropelada');

      // Mesma situação, chave em seco: só registra.
      limparNaoEntregues();
      passos.length = 0;
      const seco = await conferirNoInstanteDoEnvio({
        unit: { ...unit, slug },
        leadId: 901,
        inicioDoTurno: Date.now() - 10_000,
        momento: m,
        reply: 'resposta à primeira',
        mensagemId: () => 'id-1',
        turnoComEscrita: () => false,
        recorder: { step: async (p) => void passos.push(p) },
        estado: 'seco',
      });
      assert.equal(seco, false);
      assert.ok(passos[0].title.startsWith(TITULO_SECO_NO_ENVIO));
      assert.equal(consumirNaoEntregueDetalhe(unit.id, 901), null);
    } finally {
      terminar();
      // a mensagem nova roda no turno encadeado (sem janela, porque estamos drenando) e termina sozinha
      await drenagem;
      _sairDoDesligamento();
    }
  });
}

// ── a chave e a ordem no controller ──────────────────────────────────────────────────────────

test('a chave nasce DESLIGADA em toda unidade e liga por unidade pela lista do ambiente', () => {
  assert.equal(atropeladaNoEnvioEstado('doutor-hernia-salto', undefined), 'desligado');
  assert.equal(atropeladaNoEnvioEstado('doutor-hernia-salto', ''), 'desligado');
  assert.equal(atropeladaNoEnvioEstado('doutor-hernia-salto', 'doutor-hernia-canaa'), 'desligado');
  assert.equal(atropeladaNoEnvioEstado('doutor-hernia-canaa', 'doutor-hernia-canaa'), 'ligado');
  const a = automacaoPorId('resposta-atropelada-no-envio');
  assert.ok(a);
  assert.equal(a!.quandoVazio, 'desligado');
  assert.equal(a!.temSeco, true);
  assert.equal(a!.exigeSecoAntes, true);
  assert.deepEqual(verificarCatalogo(), []);
  assert.ok(SO_NO_KOMMO.includes('resposta-atropelada-no-envio'), 'só vale no caminho do Kommo (webhook)');
});

test('no controller a conferência vem DEPOIS da espera, do intervalo mínimo e da trava, e ANTES de qualquer envio', () => {
  const fonte = readFileSync(fileURLToPath(new URL('../controllers/webhook.controller.ts', import.meta.url)), 'utf8');
  const i = (s: string, de = 0) => {
    const k = fonte.indexOf(s, de);
    assert.ok(k >= 0, `não achei: ${s}`);
    return k;
  };
  const inicio = i('let segurada =');
  const espera = i('personaResponseDelaySec ?? 0', inicio);
  const intervalo = i('await enforceReplyGap(', inicio);
  assert.ok(i('devolverReplyGap(unit.id, leadId', inicio) > i("await conferirAtropelada('antes_do_envio')", inicio), 'a vaga volta quando segura');
  const trava = i('let travaDoEnvio = vaiEnviar', inicio);
  const antes = i("await conferirAtropelada('antes_do_envio')");
  const botoes = i('await tentarBotoes({', antes);
  assert.ok(espera < antes && intervalo < antes && trava < antes, 'conferir só depois de esperar');
  assert.ok(antes < botoes, 'conferir antes de qualquer envio');
  const voz = i('await tentarNotaDeVoz(tentativaDeVoz)', botoes);
  const depoisDoAudio = i("await conferirAtropelada('depois_do_audio', true)", voz);
  const texto = i('await deliver(reply)', depoisDoAudio);
  assert.ok(voz < depoisDoAudio && depoisDoAudio < texto, 'depois do áudio e antes do texto');
});
