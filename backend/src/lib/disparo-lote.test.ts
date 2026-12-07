import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FREIOS_PADRAO, freiosDaUnidade, type Freios } from './disparo/freios.js';
import { rodarUnidade, rodadasSemAndar, motivoDaMeta, textoDoEspelho, quandoEmTexto, NOTA_MAX, type DadosDeGravacao, type Destino, type Modo, type OndaNoLote, type Porto, type UnidadeNoLote } from './disparo/lote.js';
import type { ResultadoDoTemplate } from './whatsapp-meta.js';
import type { SituacaoNaFranquia } from './disparo/regras.js';

// Quarta 21/10/2026, 09h30 em São Paulo (dentro da janela).
const AGORA = new Date(Date.UTC(2026, 9, 21, 12, 30));
const MADRUGADA = new Date(Date.UTC(2026, 9, 21, 6, 0));
const sem_pausa: Freios = { ...FREIOS_PADRAO, pausaMs: 0 };
const UNIDADE: UnidadeNoLote = { id: 'u1', slug: 'doutor-hernia-canaa', nome: 'Doutor Hérnia Canaã', fuso: 'America/Sao_Paulo' };
const ONDA: OndaNoLote = { id: 'o1', campanhaId: 'c1', campanhaNome: 'Campanha de teste', aprovadaEm: new Date(Date.UTC(2026, 9, 20, 15)), aprovadaModo: 'ligado', template: 'canaa_resgate', idioma: 'pt_BR', textoModelo: 'Oi {{1}}!', variaveis: ['primeiroNome'], cabecalho: null };

function destino(n: number): Destino {
  return { id: `d${n}`, ondaId: 'o1', campanhaId: 'c1', unitId: 'u1', telefone: `55639910210${String(n).padStart(2, '0')}`, chave: `6391021${String(n).padStart(3, '0')}`, nome: `Pessoa${n}`, nomeCompleto: `Pessoa${n} Silva`, kommoLeadId: 1000 + n };
}

/** Um Porto de mentira que registra TUDO que sai da casa. */
function montar(opcoes: { numero?: { unidades: string[]; ondas: string[] }; modo: Modo; quantos?: number; agora?: Date; franquia?: (d: Destino) => SituacaoNaFranquia; sairam?: number; naHora?: number; noDia?: number; teste?: string[] | null; envio?: (d: Destino) => ResultadoDoTemplate | Promise<ResultadoDoTemplate>; pediuSair?: (d: Destino) => boolean; reivindicar?: (d: Destino) => boolean; ultimos?: Array<'enviado' | 'falhou'>; ondaViva?: (chamada: number) => boolean }) {
  const estados = new Map<string, Omit<DadosDeGravacao, 'estado'> & { estado: string }>();
  const todos = Array.from({ length: opcoes.quantos ?? 3 }, (_, i) => destino(i + 1));
  todos.forEach((d) => estados.set(d.id, { estado: 'pendente' }));
  let consultasDeOnda = 0;
  // A fila do banco é por "última atualização" (quem foi adiado vai para o fim): a falsa imita isso.
  const toque = new Map<string, number>();
  let relogio = 0;
  const desdeDasFalhas: Date[] = [];
  let limitesSeguidos = 0;
  const numeroPausado = opcoes.numero ?? { unidades: [UNIDADE.slug], ondas: ['o1'] };
  const chamadas = { desdeDasFalhas, enviar: [] as string[], espelhar: [] as string[], pausas: [] as string[], causas: [] as Array<string | undefined>, devolvidas: [] as string[], concluidas: [] as string[], logs: [] as string[], avisos: [] as string[] };
  const porto: Porto = {
    agora: () => opcoes.agora ?? AGORA,
    modoDaUnidade: () => opcoes.modo,
    listaDeTeste: () => (opcoes.teste ? new Set(opcoes.teste) : null),
    contarNaJanela: async (_u, desde) => (AGORA.getTime() - desde.getTime() <= 3_600_000 ? (opcoes.naHora ?? 0) : (opcoes.noDia ?? 0)),
    pendentes: async (_o, modo, limite, so) =>
      todos
        .filter((d) => estados.get(d.id)!.estado === 'pendente' && (modo === 'ligado' || !estados.get(d.id)!.simuladoEm) && (!so || so.has(d.telefone)))
        .sort((a, b) => (toque.get(a.id) ?? 0) - (toque.get(b.id) ?? 0))
        .slice(0, limite),
    sobram: async (_o, modo, so) => todos.filter((d) => estados.get(d.id)!.estado === 'pendente' && (modo === 'ligado' || !estados.get(d.id)!.simuladoEm) && (!so || so.has(d.telefone))).length,
    quantosSairam: async () => opcoes.sairam ?? 0,
    ultimosResultados: async (_u, _n, desde) => {
      desdeDasFalhas.push(desde);
      return opcoes.ultimos ?? [];
    },
    ondaAprovada: async () => opcoes.ondaViva?.(++consultasDeOnda) ?? true,
    reivindicar: async (id) => {
      const d = todos.find((x) => x.id === id)!;
      if (opcoes.reivindicar && !opcoes.reivindicar(d)) return false;
      Object.assign(estados.get(id)!, { estado: 'enviando', enviadoEm: AGORA });
      return true;
    },
    gravar: async (id, dados) => void (Object.assign(estados.get(id)!, dados), toque.set(id, ++relogio)),
    pausarOndas: async (_u, _c, motivo, causa) => void (chamadas.pausas.push(motivo), chamadas.causas.push(causa)),
    pausarOnda: async (_id, motivo, causa) => void (chamadas.pausas.push(motivo), chamadas.causas.push(causa)),
    devolverParaAprovacao: async (id, motivo) => void chamadas.devolvidas.push(`${id}|${motivo}`),
    concluirOnda: async (id) => void chamadas.concluidas.push(id),
    pediuSair: async (d) => opcoes.pediuSair?.(d) ?? false,
    franquia: async (d) => opcoes.franquia?.(d) ?? 'livre',
    enviar: async (_o, d) => {
      chamadas.enviar.push(d.telefone);
      return opcoes.envio ? opcoes.envio(d) : { ok: true, wamid: `wamid.${d.id}`, detalhe: {}, incerto: false };
    },
    espelhar: async (d, texto) => void chamadas.espelhar.push(`${d.kommoLeadId}|${texto}`),
    pausarNumero: async (_u, motivo, causa) => (chamadas.pausas.push(motivo), chamadas.causas.push(causa), numeroPausado),
    avisar: async (texto) => void chamadas.avisos.push(texto),
    linkDoPainel: (id) => `https://painel.teste/api/disparo/ondas/${id}/painel`,
    limiteDeTaxa: async (_u, houve) => (limitesSeguidos = houve ? limitesSeguidos + 1 : 0),
    dormir: async () => undefined,
    log: (n, _d, msg) => void chamadas.logs.push(n === 'error' ? `ERRO ${msg}` : msg),
  };
  return { porto, estados, chamadas, todos };
}

// ── MODO SECO ───────────────────────────────────────────────────────────────────────────────────────────────

test('SECO: decide e grava quem RECEBERIA, mas não manda nada e não escreve no Kommo', async () => {
  const t = montar({ modo: 'seco', quantos: 3 });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(r.receberia, 3);
  assert.equal(r.mandou, 0);
  assert.deepEqual(t.chamadas.enviar, [], 'enviarTemplate NUNCA é chamado em seco');
  assert.deepEqual(t.chamadas.espelhar, [], 'nenhuma nota no Kommo em seco');
  assert.deepEqual(t.chamadas.concluidas, [], 'seco não conclui a onda: ela continua esperando alguém ligar a unidade');
  for (const e of t.estados.values()) {
    assert.equal(e.estado, 'pendente', 'continua pendente para um futuro envio real');
    assert.ok(e.simuladoEm, 'mas o "receberia" ficou gravado');
    assert.equal(e.enviadoEm, undefined);
    assert.equal(e.wamid, undefined);
  }
  assert.ok(t.chamadas.logs.includes('disparo [seco]: receberia'));
});

test('SECO: uma segunda rodada não regrava quem já foi simulado', async () => {
  const t = montar({ modo: 'seco', quantos: 3 });
  await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  const r2 = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(r2.processados, 0);
});

test('SECO: aplica as mesmas regras — consulta futura e SAIR saem da lista e nada é enviado', async () => {
  const t = montar({ modo: 'seco', quantos: 3, franquia: (d) => (d.id === 'd2' ? 'consulta-futura' : 'livre'), pediuSair: (d) => d.id === 'd3' });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.deepEqual([r.receberia, r.descartados, r.saiu], [1, 1, 1]);
  assert.equal(t.estados.get('d2')!.estado, 'descartado');
  assert.equal(t.estados.get('d3')!.estado, 'saiu');
  assert.deepEqual(t.chamadas.enviar, []);
});

test('SECO: "ja-cliente" (unidade sem franquia, regra do Kommo) é descartado na reconferência com motivo escrito; nada é enviado', async () => {
  const t = montar({ modo: 'seco', quantos: 2, franquia: (d) => (d.id === 'd2' ? 'ja-cliente' : 'livre') });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.deepEqual([r.receberia, r.descartados], [1, 1]);
  assert.equal(t.estados.get('d2')!.estado, 'descartado');
  assert.match(t.estados.get('d2')!.motivo ?? '', /já é cliente/);
  assert.deepEqual(t.chamadas.enviar, []);
});

test('SECO: "lead-inexistente" é descartado de vez na reconferência (não fica adiado para sempre)', async () => {
  const t = montar({ modo: 'seco', quantos: 2, franquia: (d) => (d.id === 'd2' ? 'lead-inexistente' : 'livre') });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.deepEqual([r.receberia, r.descartados, r.adiados], [1, 1, 0]);
  assert.equal(t.estados.get('d2')!.estado, 'descartado');
  assert.match(t.estados.get('d2')!.motivo ?? '', /não existe mais no Kommo/);
});

test('SECO: obedece a janela e os tetos (é assim que o seco prova os freios)', async () => {
  const noite = montar({ modo: 'seco', agora: MADRUGADA });
  const r = await rodarUnidade(noite.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(r.processados, 0);
  assert.match(r.parou ?? '', /fora da janela/);

  const teto = montar({ modo: 'seco', naHora: 28, quantos: 10 });
  const r2 = await rodarUnidade(teto.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(r2.receberia, 2, 'só cabem 2 até os 30/h');
});

test('DESLIGADO: não faz nada, nem consulta', async () => {
  const t = montar({ modo: 'desligado' });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(r.processados, 0);
  assert.deepEqual(t.chamadas.enviar, []);
  assert.ok([...t.estados.values()].every((e) => !e.simuladoEm));
});

// ── MODO LIGADO ─────────────────────────────────────────────────────────────────────────────────────────────

test('LIGADO: manda, grava o id da Meta, deixa nota no cartão e conclui a onda quando acaba', async () => {
  const t = montar({ modo: 'ligado', quantos: 3 });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(r.mandou, 3);
  assert.equal(t.chamadas.enviar.length, 3);
  assert.equal(t.estados.get('d1')!.estado, 'enviado');
  assert.equal(t.estados.get('d1')!.wamid, 'wamid.d1');
  assert.ok(t.estados.get('d1')!.enviadoEm);
  assert.equal(t.chamadas.espelhar.length, 3);
  assert.match(t.chamadas.espelhar[0]!, /^1001\|.*Mensagem enviada:\nOi Pessoa1!.*Se o paciente responder, é resposta a esta mensagem\./s);
  assert.deepEqual(t.chamadas.concluidas, ['o1']);
});

test('LIGADO: respeita o teto por hora da unidade e não conclui enquanto sobra gente', async () => {
  const t = montar({ modo: 'ligado', quantos: 10, naHora: 27 });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(r.mandou, 3, '27 de 30 já foram nesta hora');
  assert.deepEqual(t.chamadas.concluidas, []);
  const cheio = montar({ modo: 'ligado', naHora: 30 });
  const r2 = await rodarUnidade(cheio.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(r2.mandou, 0);
  assert.match(r2.parou ?? '', /teto atingido/);
});

test('LIGADO: o teto de 24 h é POR UNIDADE — a Magalhães para em 200 e quem não está na lista para em 100 (mesma fila, mesmo histórico)', async () => {
  const env = { DISPARO_TETO_DIA_POR_UNIDADE: 'magalhaes-advocacia=200' } as NodeJS.ProcessEnv;
  const comPausa0 = (slug: string): Freios => ({ ...freiosDaUnidade(slug, env), pausaMs: 0 });
  const MAGALHAES: UnidadeNoLote = { ...UNIDADE, slug: 'magalhaes-advocacia', nome: 'Magalhães Advocacia' };

  // 195 nas últimas 24 h: a Magalhães ainda tem 5 vagas (200), Canaã já passou do seu teto (100)
  const mag = montar({ modo: 'ligado', quantos: 10, noDia: 195 });
  const rMag = await rodarUnidade(mag.porto, comPausa0(MAGALHAES.slug), MAGALHAES, [ONDA]);
  assert.equal(rMag.mandou, 5, '195 de 200 já foram: cabem 5');
  assert.equal(mag.chamadas.enviar.length, 5);
  assert.deepEqual(mag.chamadas.concluidas, [], 'sobra gente: a onda não conclui');

  const canaa = montar({ modo: 'ligado', quantos: 10, noDia: 195 });
  const rCanaa = await rodarUnidade(canaa.porto, comPausa0(UNIDADE.slug), UNIDADE, [ONDA]);
  assert.equal(rCanaa.mandou, 0, 'Canaã continua em 100: 195 já passa do teto');
  assert.equal(canaa.chamadas.enviar.length, 0);
  assert.match(rCanaa.parou ?? '', /teto atingido/);

  // no limite exato: 200 para a Magalhães; 100 para a outra
  const magCheia = montar({ modo: 'ligado', quantos: 3, noDia: 200 });
  const rCheia = await rodarUnidade(magCheia.porto, comPausa0(MAGALHAES.slug), MAGALHAES, [ONDA]);
  assert.equal(rCheia.mandou, 0);
  assert.match(rCheia.parou ?? '', /teto atingido/);
  const canaaNoLimite = montar({ modo: 'ligado', quantos: 3, noDia: 99 });
  assert.equal((await rodarUnidade(canaaNoLimite.porto, comPausa0(UNIDADE.slug), UNIDADE, [ONDA])).mandou, 1, '99 de 100: cabe 1');
});

test('LIGADO: o teto é reconferido a cada envio — se outro processo gastou as vagas no meio, para', async () => {
  const t = montar({ modo: 'ligado', quantos: 6 });
  let chamadas = 0;
  t.porto.contarNaJanela = async (_u, desde) => {
    chamadas += 1;
    // 1ª rodada de contagem (início): 0. Depois que 2 saíram, "outro processo" encheu a hora.
    return t.chamadas.enviar.length >= 2 ? 30 : 0;
  };
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(t.chamadas.enviar.length, 2);
  assert.match(r.parou ?? '', /teto atingido durante a rodada/);
  assert.ok(chamadas > 2);
});

test('LIGADO: fora da janela não manda nada', async () => {
  const t = montar({ modo: 'ligado', agora: MADRUGADA });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(r.mandou, 0);
  assert.deepEqual(t.chamadas.enviar, []);
});

test('LIGADO: com lista de teste só esses números recebem, e a onda não conclui', async () => {
  const t = montar({ modo: 'ligado', quantos: 3, teste: [destino(2).telefone] });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.deepEqual(t.chamadas.enviar, [destino(2).telefone]);
  assert.equal(r.mandou, 1);
  assert.equal(t.estados.get('d1')!.estado, 'pendente');
  assert.deepEqual(t.chamadas.concluidas, []);
});

test('LIGADO sem lista de teste (vazia/ausente/ilegível) = ninguém recebe, e o log diz por quê', async () => {
  const t = montar({ modo: 'ligado', quantos: 3, teste: [] });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.deepEqual(t.chamadas.enviar, []);
  assert.match(r.parou ?? '', /ligada sem lista de teste/);
  assert.ok(t.chamadas.logs.some((l) => /sem lista de teste/.test(l)));
  assert.ok([...t.estados.values()].every((e) => e.estado === 'pendente'));
});

test('LIGADO: quem outro processo já reivindicou não recebe de novo', async () => {
  const t = montar({ modo: 'ligado', quantos: 3, reivindicar: (d) => d.id !== 'd2' });
  await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(t.chamadas.enviar.length, 2);
  assert.ok(!t.chamadas.enviar.includes(destino(2).telefone));
});

test('LIGADO: reconfere na hora — consulta marcada depois da montagem e SAIR recente seguram o envio', async () => {
  const t = montar({ modo: 'ligado', quantos: 3, franquia: (d) => (d.id === 'd1' ? 'tratamento-aberto' : 'livre'), pediuSair: (d) => d.id === 'd2' });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.deepEqual(t.chamadas.enviar, [destino(3).telefone]);
  assert.equal(t.estados.get('d1')!.estado, 'descartado');
  assert.equal(t.estados.get('d2')!.estado, 'saiu');
  assert.equal(r.mandou, 1);
});

test('LIGADO: franquia fora do ar na hora do envio = não manda, e a pessoa VOLTA para a fila (não é descartada)', async () => {
  const t = montar({ modo: 'ligado', quantos: 5, franquia: () => 'indisponivel' });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.deepEqual(t.chamadas.enviar, []);
  for (const id of ['d1', 'd2', 'd3']) {
    assert.equal(t.estados.get(id)!.estado, 'pendente', 'um soluço da franquia não condena a pessoa');
    assert.ok(!t.estados.get(id)!.enviadoEm, 'e não gasta teto (nem chegou a ser reivindicada)');
  }
  assert.match(r.parou ?? '', /sistema instável: 3 pessoas adiadas/, 'não martela as 5: para na 3ª');
  assert.equal(t.estados.get('d4')!.estado, 'pendente');
  // quando a franquia volta, a mesma pessoa recebe
  const volta = montar({ modo: 'ligado', quantos: 1 });
  assert.equal((await rodarUnidade(volta.porto, sem_pausa, UNIDADE, [ONDA])).mandou, 1);
});

test('SECO: franquia fora do ar não grava nada (nem "receberia", nem descarte)', async () => {
  const t = montar({ modo: 'seco', quantos: 2, franquia: () => 'indisponivel' });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(r.receberia + r.descartados, 0);
  assert.ok([...t.estados.values()].every((e) => e.estado === 'pendente' && !e.simuladoEm));
});

test('LIGADO: erro ANTES de chamar a Meta (banco, Kommo) devolve a pessoa à fila e não conta como falha da Meta', async () => {
  const t = montar({ modo: 'ligado', quantos: 2, pediuSair: (d) => { if (d.id === 'd1') throw new Error('timeout do banco'); return false; } });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(t.estados.get('d1')!.estado, 'pendente');
  assert.ok(!t.estados.get('d1')!.enviadoEm);
  assert.equal(r.falhou, 0);
  assert.equal(r.mandou, 1);
  assert.equal(t.chamadas.pausas.length, 0);
});

test('LIGADO: as conferências vêm ANTES da reivindicação (quem é barrado ou adiado nunca fica "enviando")', async () => {
  const ordem: string[] = [];
  const t = montar({ modo: 'ligado', quantos: 1, franquia: () => { ordem.push('franquia'); return 'livre'; }, reivindicar: () => { ordem.push('reivindicar'); return true; } });
  const enviar = t.porto.enviar;
  t.porto.enviar = async (...a) => { ordem.push('enviar'); return enviar(...a); };
  await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.deepEqual(ordem, ['franquia', 'reivindicar', 'enviar']);
  const barrado = montar({ modo: 'ligado', quantos: 1, franquia: () => 'consulta-futura', reivindicar: () => { throw new Error('não podia reivindicar quem foi barrado'); } });
  await rodarUnidade(barrado.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(barrado.estados.get('d1')!.estado, 'descartado');
});

test('LIGADO: cancelar ou pausar no MEIO da rodada vale para a próxima pessoa', async () => {
  const t = montar({ modo: 'ligado', quantos: 6, ondaViva: (chamada) => chamada <= 2 });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(r.mandou, 2, 'a 3ª consulta já viu a onda parada');
  assert.equal(t.estados.get('d3')!.estado, 'pendente');
  assert.deepEqual(t.chamadas.concluidas, []);
});

test('LIGADO: quem perdeu a disputa para outro processo não gasta vaga nem tempo', async () => {
  const t = montar({ modo: 'ligado', quantos: 3, naHora: 27, reivindicar: (d) => d.id !== 'd1' });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(r.processados, 3 - 1, 'só d2 e d3 contam; d1 foi pulado');
  assert.equal(r.mandou, 2);
});

test('falhas seguidas só valem DEPOIS da aprovação mais recente (consertou o token e aprovou de novo, começa limpo)', async () => {
  const t = montar({ modo: 'ligado', quantos: 1 });
  await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.deepEqual(t.chamadas.desdeDasFalhas, [ONDA.aprovadaEm]);
});

test('LIGADO: mais de 3 SAIR para a unidade — nada sai e as ondas são pausadas com o motivo', async () => {
  const t = montar({ modo: 'ligado', sairam: 4 });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(r.mandou, 0);
  assert.deepEqual(t.chamadas.enviar, []);
  assert.equal(t.chamadas.pausas.length, 1);
  assert.match(t.chamadas.pausas[0]!, /4 pessoas responderam SAIR/);
  // exatamente 3 ainda não para
  const ok = montar({ modo: 'ligado', sairam: 3 });
  assert.equal((await rodarUnidade(ok.porto, sem_pausa, UNIDADE, [ONDA])).mandou, 3);
});

test('o freio de SAIR vale também em SECO (a decisão não muda por não estar mandando)', async () => {
  const t = montar({ modo: 'seco', sairam: 4 });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(r.receberia, 0);
  assert.equal(t.chamadas.pausas.length, 1);
});

test('LIGADO: 5 falhas seguidas da Meta pausam a unidade no meio da rodada (token vencido não queima a lista)', async () => {
  const t = montar({ modo: 'ligado', quantos: 9, envio: () => ({ ok: false, wamid: null, detalhe: { error: { code: 190, message: 'token expirado' } }, incerto: false }) });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(t.chamadas.enviar.length, 5, 'parou na 5ª, não foi até a 9ª');
  assert.equal(r.falhou, 5);
  assert.equal(t.chamadas.pausas.length, 1);
  assert.equal(t.estados.get('d1')!.estado, 'falhou');
  assert.match(t.estados.get('d1')!.motivo ?? '', /Meta 190: token expirado/);
  assert.equal(t.estados.get('d1')!.enviadoEm, null, 'recusa definitiva não conta no teto: a Meta não aceitou');
});

test('LIGADO: já havia 5 falhas seguidas da rodada anterior — não manda nem a primeira', async () => {
  const t = montar({ modo: 'ligado', ultimos: ['falhou', 'falhou', 'falhou', 'falhou', 'falhou'] });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(r.parou, 'parada por falhas seguidas');
  assert.deepEqual(t.chamadas.enviar, []);
});

test('LIGADO: envio incerto (timeout) fica marcado, conta no teto e NÃO é reenviado', async () => {
  const t = montar({ modo: 'ligado', quantos: 1, envio: () => ({ ok: false, wamid: null, detalhe: 'TimeoutError', incerto: true }) });
  await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  const e = t.estados.get('d1')!;
  assert.equal(e.estado, 'falhou');
  assert.match(e.motivo ?? '', /^INCERTO/);
  assert.ok(e.enviadoEm, 'conta no teto: pode ter saído');
  await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(t.chamadas.enviar.length, 1, 'a segunda rodada não tenta de novo');
});

test('LIGADO: erro inesperado com uma pessoa não derruba as outras e fica marcado como incerto', async () => {
  const t = montar({ modo: 'ligado', quantos: 3, envio: (d) => { if (d.id === 'd1') throw new Error('boom'); return { ok: true, wamid: `w.${d.id}`, detalhe: {}, incerto: false }; } });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(r.mandou, 2);
  assert.match(t.estados.get('d1')!.motivo ?? '', /^INCERTO: erro interno/);
});

test('LIGADO: enviou mas a nota no Kommo falhou — continua enviado, só avisa no log', async () => {
  const t = montar({ modo: 'ligado', quantos: 1 });
  t.porto.espelhar = async () => {
    throw new Error('kommo fora');
  };
  await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(t.estados.get('d1')!.estado, 'enviado');
  assert.ok(t.chamadas.logs.some((l) => /não consegui espelhar/.test(l)));
});

test('LIGADO: aprovação com mais de 7 dias não sai (lista velha); em SECO a idade não importa', async () => {
  const velha = { ...ONDA, aprovadaEm: new Date(Date.UTC(2026, 9, 10, 15)) };
  const t = montar({ modo: 'ligado' });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [velha]);
  assert.equal(r.parou, 'aprovação vencida');
  assert.deepEqual(t.chamadas.enviar, []);
  assert.match(t.chamadas.pausas[0]!, /passou de 7 dias/);
  const seco = montar({ modo: 'seco' });
  assert.equal((await rodarUnidade(seco.porto, sem_pausa, UNIDADE, [velha])).receberia, 3);
});

test('a mensagem de erro da Meta vira uma linha legível', () => {
  assert.equal(motivoDaMeta({ ok: false, wamid: null, incerto: false, detalhe: { error: { code: 131049, message: 'm', error_data: { details: 'ecossistema saudável' } } } }), 'Meta 131049: ecossistema saudável');
  assert.match(motivoDaMeta({ ok: false, wamid: null, incerto: true, detalhe: 'TimeoutError' }), /^INCERTO: TimeoutError/);
});

// ── Retomada da onda pausada por SAIR (decisão do João, 26/10) ────────────────────────────────────────────

test('a pausa por SAIR diz a causa "sair"; falhas seguidas e aprovação vencida têm a sua (só "sair" pode ser retomada)', async () => {
  const sair = montar({ modo: 'ligado', sairam: 4, teste: null });
  await rodarUnidade(sair.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.deepEqual(sair.chamadas.causas, ['sair']);

  const falhas = montar({ modo: 'ligado', ultimos: ['falhou', 'falhou', 'falhou', 'falhou', 'falhou'], teste: null });
  await rodarUnidade(falhas.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.deepEqual(falhas.chamadas.causas, ['falhas']);

  const velha = montar({ modo: 'ligado', teste: null });
  await rodarUnidade(velha.porto, sem_pausa, UNIDADE, [{ ...ONDA, aprovadaEm: new Date(AGORA.getTime() - 8 * 86_400_000) }]);
  assert.deepEqual(velha.chamadas.causas, ['vencida']);
});

test('onda RETOMADA: os SAIR que o João já viu não pausam de novo; mais de 3 NOVOS pausam', async () => {
  const retomada = { ...ONDA, sairAceitos: 4 };
  const mesmos = montar({ modo: 'ligado', sairam: 4, teste: null, quantos: 2 });
  const r = await rodarUnidade(mesmos.porto, sem_pausa, UNIDADE, [retomada]);
  assert.deepEqual(mesmos.chamadas.pausas, [], 'os 4 já foram vistos');
  assert.equal(r.mandou, 2, 'e a onda anda');

  const tres = montar({ modo: 'ligado', sairam: 7, teste: null });
  await rodarUnidade(tres.porto, sem_pausa, UNIDADE, [retomada]);
  assert.deepEqual(tres.chamadas.pausas, [], '3 novos ainda não passam do limite (mais de 3)');

  const quatro = montar({ modo: 'ligado', sairam: 8, teste: null });
  const r4 = await rodarUnidade(quatro.porto, sem_pausa, UNIDADE, [retomada]);
  assert.equal(quatro.chamadas.pausas.length, 1, '4 novos param de novo');
  assert.match(quatro.chamadas.pausas[0]!, /8 pessoas responderam SAIR .*além das 4 que o João já viu/);
  assert.equal(r4.mandou, 0);
});

test('uma onda NOVA na mesma campanha não herda a folga de outra retomada (vale a menor base)', async () => {
  const t = montar({ modo: 'ligado', sairam: 4, teste: null });
  await rodarUnidade(t.porto, sem_pausa, UNIDADE, [{ ...ONDA, sairAceitos: 4 }, { ...ONDA, id: 'o2', sairAceitos: 0 }]);
  assert.equal(t.chamadas.pausas.length, 1);
  assert.deepEqual(t.chamadas.causas, ['sair']);
});

// ── o que o sênior achou no #126 (26/10) ──────────────────────────────────────────────────────────────────

test('3 pessoas que a franquia não deixa conferir NÃO travam a onda: vão para o fim da fila e as outras 17 andam (antes: 0 de 20 em 5 rodadas)', async () => {
  const presas = new Set(['d1', 'd2', 'd3']);
  const t = montar({ modo: 'seco', quantos: 20, franquia: (d) => (presas.has(d.id) ? 'indisponivel' : 'livre') });
  let receberia = 0;
  for (let rodada = 1; rodada <= 5; rodada++) receberia += (await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA])).receberia;
  assert.equal(receberia, 17, 'as 17 que dá para conferir foram todas processadas');
  for (const id of presas) assert.equal(t.estados.get(id)!.estado, 'pendente', 'e as 3 continuam na fila, não descartadas');
  assert.match(String(t.estados.get('d1')!.motivo), /^adiado: a franquia não respondeu/, 'com o motivo gravado');
});

test('adiado em LIGADO também vai para o fim e fica registrado; ninguém é enviado sem conferência', async () => {
  const t = montar({ modo: 'ligado', quantos: 8, teste: null, franquia: (d) => (d.id === 'd1' ? 'indisponivel' : 'livre') });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(r.adiados, 1);
  assert.equal(r.mandou, 7);
  assert.ok(!t.chamadas.enviar.includes(destino(1).telefone));
  assert.equal(t.estados.get('d1')!.estado, 'pendente');
});

test('rodadasSemAndar: conta rodadas só com gente adiada; zera quando alguém anda; rodada que não tentou ninguém não conta nem zera', () => {
  const vazia = { adiados: 0, mandou: 0, receberia: 0, falhou: 0, saiu: 0, descartados: 0 };
  assert.equal(rodadasSemAndar(0, { ...vazia, adiados: 3 }), 1);
  assert.equal(rodadasSemAndar(4, { ...vazia, adiados: 3 }), 5);
  assert.equal(rodadasSemAndar(4, vazia), 4, 'fora da janela: nem conta nem zera');
  for (const campo of ['mandou', 'receberia', 'falhou', 'saiu', 'descartados'] as const) assert.equal(rodadasSemAndar(4, { ...vazia, adiados: 2, [campo]: 1 }), 0, campo);
});

test('APROVAÇÃO DADA EM SECO NÃO VALE PARA ENVIO REAL: ao ligar a unidade a onda volta para aprovação e nada sai', async () => {
  for (const modo of ['seco', 'desligado', null]) {
    const t = montar({ modo: 'ligado', quantos: 3, teste: null });
    const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [{ ...ONDA, aprovadaModo: modo }]);
    assert.deepEqual(t.chamadas.enviar, [], `aprovada em ${modo}: nada é enviado`);
    assert.deepEqual(t.chamadas.espelhar, []);
    assert.equal(r.mandou, 0);
    assert.equal(t.chamadas.devolvidas.length, 1, `aprovada em ${modo}: devolvida para o João aprovar de novo`);
    assert.match(t.chamadas.devolvidas[0]!, /^o1\|.*LIGADA.*aprove de novo/);
    assert.match(r.parou ?? '', /aprovação dada em modo seco/);
  }
});

test('aprovada com a unidade LIGADA continua valendo; em SECO a modalidade da aprovação não importa (o seco nunca manda)', async () => {
  const ligada = montar({ modo: 'ligado', quantos: 2, teste: null });
  assert.equal((await rodarUnidade(ligada.porto, sem_pausa, UNIDADE, [ONDA])).mandou, 2);
  assert.deepEqual(ligada.chamadas.devolvidas, []);
  const seca = montar({ modo: 'seco', quantos: 2 });
  const r = await rodarUnidade(seca.porto, sem_pausa, UNIDADE, [{ ...ONDA, aprovadaModo: 'seco' }]);
  assert.equal(r.receberia, 2);
  assert.deepEqual(seca.chamadas.devolvidas, [], 'seco não devolve nada');
});

test('na mesma unidade, só a onda aprovada em seco volta; a aprovada ligada segue', async () => {
  const t = montar({ modo: 'ligado', quantos: 2, teste: null });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [{ ...ONDA, id: 'o-seco', aprovadaModo: 'seco' }, ONDA]);
  assert.equal(t.chamadas.devolvidas.length, 1);
  assert.match(t.chamadas.devolvidas[0]!, /^o-seco\|/);
  assert.equal(r.mandou, 2);
});

test('LIMITE DE TAXA da Meta = tentar de novo depois: a pessoa fica na fila, não é falha, não pausa a unidade e a rodada acaba', async () => {
  const limite: ResultadoDoTemplate = { ok: false, wamid: null, detalhe: { error: { code: 130429, message: 'Rate limit hit' } }, incerto: false, limiteDeTaxa: true };
  const t = montar({ modo: 'ligado', quantos: 5, teste: null, envio: () => limite });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.match(r.parou ?? '', /limite de taxa/);
  assert.equal(t.chamadas.enviar.length, 1, 'parou na primeira, sem martelar a Meta');
  assert.equal(r.falhou, 0, 'não conta como falha');
  assert.deepEqual(t.chamadas.pausas, [], 'nem pausa a unidade');
  const d1 = t.estados.get('d1')!;
  assert.equal(d1.estado, 'pendente');
  assert.equal(d1.enviadoEm, null, 'e não conta no teto: nada saiu');
  assert.match(String(d1.motivo), /limite de taxa da Meta: tento de novo depois/);
  // depois a Meta libera e a mesma pessoa sai
  const livre = montar({ modo: 'ligado', quantos: 1, teste: null });
  assert.equal((await rodarUnidade(livre.porto, sem_pausa, UNIDADE, [ONDA])).mandou, 1);
});

test('uma recusa DEFINITIVA da Meta (não é limite de taxa) continua sendo falha', async () => {
  const recusa: ResultadoDoTemplate = { ok: false, wamid: null, detalhe: { error: { code: 131026, message: 'Message undeliverable' } }, incerto: false };
  const t = montar({ modo: 'ligado', quantos: 1, teste: null, envio: () => recusa });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(r.falhou, 1);
  assert.equal(t.estados.get('d1')!.estado, 'falhou');
});

// ── a 2ª revisão do sênior (26/10): 131048 pausa, limite de taxa tem teto, wamid primeiro ──────────────────

const restrito: ResultadoDoTemplate = { ok: false, wamid: null, detalhe: { error: { code: 131048, message: 'Spam rate limit hit' } }, incerto: false, limiteDeTaxa: true, restrito: true };
const devagar: ResultadoDoTemplate = { ok: false, wamid: null, detalhe: { error: { code: 130429, message: 'Rate limit hit' } }, incerto: false, limiteDeTaxa: true };

test('131048 (número RESTRITO por spam) PAUSA a unidade e alerta; não fica tentando todo minuto', async () => {
  const t = montar({ modo: 'ligado', quantos: 5, teste: null, envio: () => restrito });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(t.chamadas.enviar.length, 1, 'uma tentativa e para');
  assert.equal(t.chamadas.pausas.length, 1);
  assert.match(t.chamadas.pausas[0]!, /RESTRINGIU o número.*131048/);
  assert.deepEqual(t.chamadas.causas, ['meta'], 'e não é pausa por SAIR: não tem retomada');
  assert.match(r.parou ?? '', /número restrito/);
  assert.ok(t.chamadas.logs.some((l) => /^ERRO disparo: número RESTRITO/.test(l)), 'alerta em nível de erro');
  assert.equal(r.falhou, 0);
  assert.equal(t.estados.get('d1')!.estado, 'pendente', 'a pessoa não é queimada');
});

test('limite de taxa comum: tenta de novo nas rodadas seguintes, mas na 10ª rodada seguida PAUSA a unidade e alerta', async () => {
  const t = montar({ modo: 'ligado', quantos: 5, teste: null, envio: () => devagar });
  for (let i = 1; i <= 9; i++) {
    const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
    assert.match(r.parou ?? '', /tento de novo/, `rodada ${i}`);
  }
  assert.deepEqual(t.chamadas.pausas, [], 'até a 9ª só espera');
  const r10 = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(t.chamadas.pausas.length, 1);
  assert.match(t.chamadas.pausas[0]!, /10 rodadas seguidas/);
  assert.deepEqual(t.chamadas.causas, ['meta']);
  assert.match(r10.parou ?? '', /unidades do número pausadas/);
  assert.ok(t.chamadas.logs.some((l) => /^ERRO disparo: limite de taxa da Meta por rodadas demais/.test(l)));
});

test('um envio que passa ZERA a contagem do limite de taxa', async () => {
  let n = 0;
  const t = montar({ modo: 'ligado', quantos: 40, teste: null, envio: (d) => (++n % 4 === 0 ? { ok: true, wamid: `w${d.id}`, detalhe: {}, incerto: false } : devagar) });
  for (let i = 0; i < 30; i++) await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.deepEqual(t.chamadas.pausas, [], 'a cada 4ª tentativa passa: nunca chega a 10 seguidas');
});

test('o teto de rodadas com limite de taxa vem do ambiente (DISPARO_LIMITE_DE_TAXA_SEGUIDOS) e vale 3 quando pedido', async () => {
  const t = montar({ modo: 'ligado', quantos: 5, teste: null, envio: () => devagar });
  const f3 = { ...sem_pausa, limiteDeTaxaSeguidos: 3 };
  await rodarUnidade(t.porto, f3, UNIDADE, [ONDA]);
  await rodarUnidade(t.porto, f3, UNIDADE, [ONDA]);
  assert.deepEqual(t.chamadas.pausas, []);
  await rodarUnidade(t.porto, f3, UNIDADE, [ONDA]);
  assert.equal(t.chamadas.pausas.length, 1);
});

test('o wamid vai para o log ANTES de qualquer gravação; se o banco falhar depois, a pessoa fica INCERTA com o wamid no motivo', async () => {
  const t = montar({ modo: 'ligado', quantos: 1, teste: null });
  const ordem: string[] = [];
  const gravarOriginal = t.porto.gravar;
  const logOriginal = t.porto.log;
  t.porto.log = (n, d, m) => { ordem.push(`log:${m}`); logOriginal(n, d, m); };
  t.porto.gravar = async (id, dados) => { ordem.push(`gravar:${dados.estado ?? '-'}`); return gravarOriginal(id, dados); };
  await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  const iLog = ordem.findIndex((x) => x === 'log:disparo: a Meta aceitou o envio');
  const iGravaEnviado = ordem.findIndex((x) => x === 'gravar:enviado');
  assert.ok(iLog >= 0 && iGravaEnviado > iLog, ordem.join(' | '));

  // o banco cai justo na gravação do "enviado"
  const t2 = montar({ modo: 'ligado', quantos: 1, teste: null });
  const g2 = t2.porto.gravar;
  t2.porto.gravar = async (id, dados) => { if (dados.estado === 'enviado') throw new Error('banco caiu'); return g2(id, dados); };
  const r = await rodarUnidade(t2.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(r.falhou, 1);
  assert.match(String(t2.estados.get('d1')!.motivo), /INCERTO: erro interno DEPOIS de a Meta aceitar \(wamid wamid\.d1\)/);
  assert.ok(t2.estados.get('d1')!.enviadoEm, 'conta no teto e nunca é reenviado');
});

test('TELEGRAM: 131048 avisa o João UMA vez, com unidade, onda, motivo e o que fazer; aviso que falha não desfaz a pausa', async () => {
  const t = montar({ modo: 'ligado', quantos: 5, teste: null, envio: () => restrito });
  await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(t.chamadas.avisos.length, 1);
  const msg = t.chamadas.avisos[0]!;
  for (const trecho of ['doutor-hernia-canaa', 'o1', '131048', 'O que fazer']) assert.ok(msg.includes(trecho), trecho);

  const quebrado = montar({ modo: 'ligado', quantos: 5, teste: null, envio: () => restrito });
  quebrado.porto.avisar = async () => { throw new Error('telegram fora'); };
  const r = await rodarUnidade(quebrado.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(quebrado.chamadas.pausas.length, 1, 'a unidade pausou mesmo assim');
  assert.match(r.parou ?? '', /número restrito/);
});

test('TELEGRAM: limite de taxa avisa só na rodada que PAUSA (a 10ª), não nas 9 de espera', async () => {
  const t = montar({ modo: 'ligado', quantos: 5, teste: null, envio: () => devagar });
  for (let i = 1; i <= 9; i++) await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.deepEqual(t.chamadas.avisos, []);
  await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(t.chamadas.avisos.length, 1);
  assert.match(t.chamadas.avisos[0]!, /doutor-hernia-canaa[\s\S]*o1[\s\S]*10 rodadas seguidas[\s\S]*O que fazer/);
});

test('TELEGRAM: nada de aviso nas pausas que não pedem o João agora nem em rodada normal', async () => {
  const t = montar({ modo: 'ligado', quantos: 3, teste: null });
  await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.deepEqual(t.chamadas.avisos, []);
});

test('TELEGRAM: pausa por SAIR avisa UMA vez com quantos pediram e o link do painel (só o João retoma); sem texto de paciente', async () => {
  const t = montar({ modo: 'ligado', quantos: 5, teste: null, sairam: 4 });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.match(r.parou ?? '', /parada por SAIR/);
  assert.equal(t.chamadas.avisos.length, 1);
  const msg = t.chamadas.avisos[0]!;
  for (const trecho of ['doutor-hernia-canaa', '4 pessoas pediram SAIR', 'acima de 3', 'o1 — https://painel.teste/api/disparo/ondas/o1/painel', 'Só você retoma']) assert.ok(msg.includes(trecho), trecho);
  assert.deepEqual(t.chamadas.causas, ['sair']);
  // em seco o freio também pausa, e o João também precisa saber
  const seco = montar({ modo: 'seco', quantos: 5, sairam: 4 });
  await rodarUnidade(seco.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(seco.chamadas.avisos.length, 1);
});

test('TELEGRAM: SAIR abaixo do limite não avisa; aviso que falha não desfaz a pausa', async () => {
  const t = montar({ modo: 'ligado', quantos: 3, teste: null, sairam: 3 });
  await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.deepEqual(t.chamadas.avisos, []);
  const q = montar({ modo: 'ligado', quantos: 3, teste: null, sairam: 4 });
  q.porto.avisar = async () => { throw new Error('telegram fora'); };
  await rodarUnidade(q.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(q.chamadas.pausas.length, 1);
});

test('TELEGRAM: onda retomada que passa do limite de NOVOS SAIR avisa com o total e o limite', async () => {
  const t = montar({ modo: 'ligado', quantos: 3, teste: null, sairam: 8 });
  await rodarUnidade(t.porto, sem_pausa, UNIDADE, [{ ...ONDA, sairAceitos: 4 }]);
  assert.equal(t.chamadas.avisos.length, 1);
  assert.match(t.chamadas.avisos[0]!, /8 pessoas pediram SAIR/);
});

test('TELEGRAM: pausa por falhas seguidas avisa UMA vez (no começo da rodada e no meio dela)', async () => {
  const antes = montar({ modo: 'ligado', quantos: 3, teste: null, ultimos: ['falhou', 'falhou', 'falhou', 'falhou', 'falhou'] });
  await rodarUnidade(antes.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(antes.chamadas.avisos.length, 1);
  for (const trecho of ['doutor-hernia-canaa', '5 envios seguidos recusados', 'https://painel.teste/api/disparo/ondas/o1/painel', 'O que fazer']) assert.ok(antes.chamadas.avisos[0]!.includes(trecho), trecho);
  assert.deepEqual(antes.chamadas.causas, ['falhas']);

  const recusa: ResultadoDoTemplate = { ok: false, wamid: null, detalhe: { error: { code: 131026, message: 'x' } }, incerto: false };
  const meio = montar({ modo: 'ligado', quantos: 10, teste: null, envio: () => recusa });
  await rodarUnidade(meio.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(meio.chamadas.pausas.length, 1);
  assert.equal(meio.chamadas.avisos.length, 1, 'uma só, mesmo com 10 pessoas na fila');
});

test('TELEGRAM: rodada normal e poucas falhas não avisam ninguém', async () => {
  const t = montar({ modo: 'ligado', quantos: 3, teste: null, ultimos: ['falhou', 'falhou', 'enviado', 'falhou', 'falhou'] });
  await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.deepEqual(t.chamadas.avisos, []);
});

// ── a restrição da Meta é do NÚMERO, não da unidade ────────────────────────────────────────────────────────────

test('131048 pausa TODAS as unidades do número (Caxias não segue mandando pelo número de Petrópolis) e avisa UMA vez citando as duas', async () => {
  const t = montar({ modo: 'ligado', quantos: 5, teste: null, envio: () => restrito, numero: { unidades: ['doutor-hernia-canaa', 'doutor-hernia-caxias'], ondas: ['o1', 'o9'] } });
  const r = await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(t.chamadas.pausas.length, 1, 'uma pausa por número (feita pelo porto, para todas as unidades dele)');
  assert.deepEqual(t.chamadas.causas, ['meta']);
  assert.equal(t.chamadas.avisos.length, 1, 'um aviso por número');
  for (const trecho of ['doutor-hernia-canaa + doutor-hernia-caxias', 'o1, o9', 'pausadas juntas']) assert.ok(t.chamadas.avisos[0]!.includes(trecho), trecho);
  assert.match(r.parou ?? '', /unidades do número pausadas/);
});

test('limite de taxa na 10ª rodada também pausa o NÚMERO e avisa citando as unidades; a unidade que levou o erro sempre aparece', async () => {
  const t = montar({ modo: 'ligado', quantos: 5, teste: null, envio: () => devagar, numero: { unidades: ['doutor-hernia-caxias'], ondas: ['o7'] } });
  for (let i = 1; i <= 10; i++) await rodarUnidade(t.porto, sem_pausa, UNIDADE, [ONDA]);
  assert.equal(t.chamadas.avisos.length, 1);
  assert.ok(t.chamadas.avisos[0]!.includes('doutor-hernia-canaa + doutor-hernia-caxias'), t.chamadas.avisos[0]);
  assert.ok(t.chamadas.avisos[0]!.includes('o7'));
});

// ── A NOTA NO CARTÃO (o que a SDR lê) ───────────────────────────────────────────────────────────────────────

const CABECALHO = { tipo: 'image' as const, link: 'https://drive.kommo.com/s/abc123' };
const ONDA_CANAA: OndaNoLote = { ...ONDA, campanhaNome: 'Canaã — Resgate de outubro', template: 'canaa_ciatico_onde_doi_0sllyt', textoModelo: 'Oi {{1}}, tudo bem? Falamos de dor ciática.' };
// 28/10/2026 17:05 UTC = 14:05 em São Paulo
const QUANDO = new Date(Date.UTC(2026, 9, 28, 17, 5));

test('NOTA: com cabeçalho de mídia, tem campanha, hora, mensagem, link da imagem e a frase da resposta', () => {
  const nota = textoDoEspelho({ ...ONDA_CANAA, cabecalho: CABECALHO }, 'Oi Maria, tudo bem? Falamos de dor ciática.', QUANDO, 'America/Sao_Paulo');
  assert.equal(
    nota,
    '📲 Campanha "Canaã — Resgate de outubro" — enviada em 28/10 às 14:05 pelo WhatsApp oficial.\n\n' +
      'Mensagem enviada:\nOi Maria, tudo bem? Falamos de dor ciática.\n\n' +
      'Imagem enviada junto: https://drive.kommo.com/s/abc123\n\n' +
      'Se o paciente responder, é resposta a esta mensagem.',
  );
});

test('NOTA: sem cabeçalho de mídia, a linha da imagem some', () => {
  const nota = textoDoEspelho(ONDA_CANAA, 'Oi Maria!', QUANDO, 'America/Sao_Paulo');
  assert.ok(!/junto/.test(nota));
  assert.ok(!/https?:/.test(nota));
  assert.equal(nota, '📲 Campanha "Canaã — Resgate de outubro" — enviada em 28/10 às 14:05 pelo WhatsApp oficial.\n\nMensagem enviada:\nOi Maria!\n\nSe o paciente responder, é resposta a esta mensagem.');
});

test('NOTA: vídeo e documento têm o nome certo; o link vai como está (sem texto inventado de validade)', () => {
  const link = 'https://drive.kommo.com/s/xyz?x=1&y=2';
  assert.ok(textoDoEspelho({ ...ONDA_CANAA, cabecalho: { tipo: 'video', link } }, 'x', QUANDO, 'America/Sao_Paulo').includes(`Vídeo enviado junto: ${link}\n`));
  const doc = textoDoEspelho({ ...ONDA_CANAA, cabecalho: { tipo: 'document', link, nomeArquivo: 'guia.pdf' } }, 'x', QUANDO, 'America/Sao_Paulo');
  assert.match(doc, /Documento enviado junto: https:\/\/drive\.kommo\.com\/s\/xyz\?x=1&y=2\n/);
  assert.ok(!/expir|validade|v[aá]lid/i.test(doc));
});

test('NOTA: a hora é a do fuso (São Paulo; Boa Vista uma hora a menos) e vira o dia certo', () => {
  assert.equal(quandoEmTexto(QUANDO, 'America/Sao_Paulo'), '28/10 às 14:05');
  assert.equal(quandoEmTexto(QUANDO, 'America/Boa_Vista'), '28/10 às 13:05');
  // 02:30 UTC de 29/10 ainda é noite de 28/10 em São Paulo
  assert.equal(quandoEmTexto(new Date(Date.UTC(2026, 9, 29, 2, 30)), 'America/Sao_Paulo'), '28/10 às 23:30');
  assert.equal(quandoEmTexto(new Date(Date.UTC(2026, 9, 29, 3, 0)), 'America/Sao_Paulo'), '29/10 às 00:00');
  assert.equal(quandoEmTexto(QUANDO, 'Fuso/Invalido'), '28/10 às 14:05', 'fuso inválido cai em São Paulo, não derruba o envio');
});

test('NOTA: sem telefone, sem wamid, sem nome do modelo da Meta e sem o texto de SAIR', async () => {
  const t = montar({ modo: 'ligado', quantos: 2 });
  await rodarUnidade(t.porto, sem_pausa, UNIDADE, [{ ...ONDA_CANAA, cabecalho: CABECALHO }]);
  assert.equal(t.chamadas.espelhar.length, 2);
  for (const n of t.chamadas.espelhar) {
    assert.ok(!/wamid/i.test(n), n);
    assert.ok(!/5563991021\d\d/.test(n) && !/\d{8,}/.test(n), n);
    assert.ok(!/canaa_ciatico|_0sllyt/.test(n), 'nome interno do modelo');
    assert.ok(!/SAIR/.test(n));
    assert.ok(!/Esta nota existe|Kommo não mostra/.test(n), 'frase técnica antiga');
  }
  assert.match(t.chamadas.espelhar[0]!, /Canaã — Resgate de outubro/);
  assert.match(t.chamadas.espelhar[0]!, /enviada em 21\/10 às 09:30/, 'a hora vem do relógio do porto, no fuso da unidade');
});

test('NOTA: nome de campanha com quebra de linha vira uma linha só', () => {
  const nota = textoDoEspelho({ ...ONDA, campanhaNome: '  Resgate\n  de outubro ' }, 'Oi!', QUANDO, 'America/Sao_Paulo');
  assert.ok(nota.startsWith('📲 Campanha "Resgate de outubro" — enviada em 28/10 às 14:05 pelo WhatsApp oficial.\n\n'));
});

test('NOTA: corte do teto não parte emoji ao meio', () => {
  const nota = textoDoEspelho(ONDA_CANAA, '😀'.repeat(NOTA_MAX), QUANDO, 'America/Sao_Paulo');
  assert.ok(nota.length <= NOTA_MAX);
  assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])/.test(nota), 'sem surrogate solto');
});

test('NOTA: nunca passa do teto; se estourar, encurta a mensagem e preserva o link e a frase final', () => {
  const link = 'https://drive.kommo.com/s/' + 'a'.repeat(1500);
  const nota = textoDoEspelho({ ...ONDA_CANAA, cabecalho: { tipo: 'image', link } }, 'palavra '.repeat(1000), QUANDO, 'America/Sao_Paulo');
  assert.ok(nota.length <= NOTA_MAX, `${nota.length}`);
  assert.ok(nota.includes(link));
  assert.ok(nota.endsWith('Se o paciente responder, é resposta a esta mensagem.'));
  assert.ok(nota.includes('…'));
});

test('LIGADO: Rio Verde manda 80 entre 8h e 9h com o lote padrão (10 por rodada, 8 rodadas) e para no 80º; fora da janela e a Magalhães às 8h não mandam', async () => {
  const RV = 'doutor-hernia-rioverde';
  const env = { DISPARO_JANELA_POR_UNIDADE: `${RV}=8-9`, DISPARO_TETO_HORA_POR_UNIDADE: `${RV}=80`, DISPARO_TETO_DIA_POR_UNIDADE: `${RV}=80/magalhaes-advocacia=250` } as NodeJS.ProcessEnv;
  const rioVerde: UnidadeNoLote = { ...UNIDADE, slug: RV, nome: 'Doutor Hérnia Rio Verde' };
  const freios = (slug: string): Freios => ({ ...freiosDaUnidade(slug, env), pausaMs: 0 });
  const as8h05 = new Date(Date.UTC(2026, 9, 21, 11, 5)); // quarta, 08h05 em São Paulo

  const t = montar({ modo: 'ligado', quantos: 100, agora: as8h05 });
  // a contagem acompanha o que saiu de verdade (hora e 24 h), como o banco faz
  t.porto.contarNaJanela = async () => t.chamadas.enviar.length;
  const rodadas: number[] = [];
  for (let i = 0; i < 12; i += 1) rodadas.push((await rodarUnidade(t.porto, freios(RV), rioVerde, [ONDA])).mandou);
  assert.deepEqual(rodadas.slice(0, 8), Array(8).fill(10), 'lote padrão: 10 por rodada, 80 em 8 rodadas');
  assert.equal(t.chamadas.enviar.length, 80, 'nunca passa de 80');
  assert.deepEqual(rodadas.slice(8), Array(4).fill(0));
  assert.equal(freios(RV).lote, 10);

  // 9h00 em ponto: fora da janela do Rio Verde
  const as9h = montar({ modo: 'ligado', quantos: 5, agora: new Date(Date.UTC(2026, 9, 21, 12, 0)) });
  const rFora = await rodarUnidade(as9h.porto, freios(RV), rioVerde, [ONDA]);
  assert.equal(rFora.mandou, 0);
  assert.match(rFora.parou ?? '', /fora da janela 8h–9h/);

  // a Magalhães às 8h05 continua fora da janela (9h–18h)
  const mag = montar({ modo: 'ligado', quantos: 5, agora: as8h05 });
  const rMag = await rodarUnidade(mag.porto, freios('magalhaes-advocacia'), { ...UNIDADE, slug: 'magalhaes-advocacia' }, [ONDA]);
  assert.equal(rMag.mandou, 0);
  assert.match(rMag.parou ?? '', /fora da janela 9h–18h/);
});
