import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Unit, UnitLesson } from '@prisma/client';
import { aplicarGuardrail } from './guardrail.js';
import { composeSystemPromptParts } from './prompt-composer.js';
import { analiseSecaDoConvenio, avisoDeConvenioParaOTurno, citaDocumentoNaoAutorizado, contarUmaVezPorTurnoDoConvenio, convenioDoTurno, documentosQueARegraAutoriza, convenioNotaParecerEstado, convenioNotaParecerLigado, convenioNotaParecerSeco, documentosDaFrase, regraEnsinadaAutorizaNotaEParecer } from './convenio-nota-parecer.js';
import { avisoDeConvenioDoTurno, semCondicaoDePergunta } from './convenio-no-turno.js';
import { FRASES, REGRAS, REGRAS_DA_SEXTA_RODADA, RESTOS_DECLARADOS, SAIDA, SLUG_DA_TABELA } from './convenio-nota-parecer.casos.js';
import { AUTOMACOES, verificarCatalogo } from '../lib/automacoes.js';
import { _esquecerOBancoParaTeste, _semearParaTeste, estadoDaAutomacao } from '../lib/automacoes-estado.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Fixtures inventadas: nada de paciente nem de texto real de conversa.
const SLUG = 'doutor-hernia-teste';
const REGRA_CONVENIO =
  'Convênio / plano de saúde: a clínica NÃO atende pelo plano (o atendimento é particular), mas quem TEM convênio paga a consulta por R$ 200. Quando o paciente perguntar se atende convênio, responda direto nas duas partes. Depois siga a conversa normalmente.';
const REGRA_CONVENIO_COM_NOTA = `${REGRA_CONVENIO} Emitimos nota fiscal e parecer fisioterapêutico para o paciente pedir reembolso ao plano. Nunca garanta que o plano vai reembolsar.`;
// o roteiro no formato canônico (6ª rodada): a frase que emite é fechada e o «se perguntarem» fica na frase de antes
const ROTEIRO_SE_PERGUNTAREM =
  'Convênio → responda direto: "não atendemos pelo plano, mas para quem tem convênio a consulta sai por R$ 200". Se perguntarem de recibo ou reembolso: com convênio a consulta sai por R$ 200.\nA clínica emite nota fiscal e parecer fisioterapêutico para o paciente pedir reembolso ao plano. Nunca garanta que o plano vai reembolsar.';
const ROTEIRO_PROIBE = 'Convênio → responda direto. Não prometa recibo, nota fiscal nem parecer para reembolso do plano.';

const lesson = (content: string, source = 'unidade', enabled = true): UnitLesson =>
  ({ id: 'l', unitId: 'u', content, source, enabled, createdAt: new Date(), updatedAt: new Date() }) as unknown as UnitLesson;

function unidade(over: Partial<Unit> = {}): Unit {
  return {
    id: `u-${SLUG}`,
    slug: SLUG,
    name: SLUG,
    category: 'saude',
    personaEmojis: [],
    handoffKeywords: [],
    collectNameEnabled: true,
    spineEnabled: true,
    systemPrompt: ROTEIRO_SE_PERGUNTAREM,
    sourceProdutos: 'Consulta: R$ 350 no dia, ou R$ 250 antecipado. Convênio: R$ 200.',
    sourcePapel: null,
    sourceNegocio: null,
    ...over,
  } as unknown as Unit;
}

function comChaves<T>(chaves: Record<string, string | undefined>, fn: () => T): T {
  const antes: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(chaves)) {
    antes[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  _esquecerOBancoParaTeste();
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(antes)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    _esquecerOBancoParaTeste();
  }
}
const TRAVA = { SEM_PROMESSA_REEMBOLSO_SLUGS: SLUG };
const LIGADAS = { SEM_PROMESSA_REEMBOLSO_SLUGS: SLUG, CONVENIO_NOTA_PARECER_SLUGS: SLUG };
const FALA = 'Vocês atendem convênio?';

const dinamico = (u: Unit, lessons: UnitLesson[], chaves: Record<string, string | undefined>, userMessage = FALA): string =>
  comChaves(chaves, () => composeSystemPromptParts({ unit: u, lessons, userMessage }).dynamic);

// ── a chave ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('a chave existe no catálogo, nasce DESLIGADA e Caxias/Petrópolis nunca a ligam', () => {
  const a = AUTOMACOES.find((x) => x.id === 'convenio-nota-parecer');
  assert.ok(a, 'automação cadastrada');
  assert.equal(a.chave, 'CONVENIO_NOTA_PARECER_SLUGS');
  assert.equal(a.quandoVazio, 'desligado');
  assert.deepEqual(verificarCatalogo(), []);
  comChaves({ CONVENIO_NOTA_PARECER_SLUGS: undefined }, () => {
    assert.equal(convenioNotaParecerLigado(SLUG), false);
    assert.equal(estadoDaAutomacao(SLUG, 'convenio-nota-parecer', undefined), 'desligado');
  });
  comChaves({ CONVENIO_NOTA_PARECER_SLUGS: '*' }, () => {
    assert.equal(convenioNotaParecerLigado(SLUG), true);
    assert.equal(convenioNotaParecerLigado('doutor-hernia-caxias'), false);
    assert.equal(convenioNotaParecerLigado('doutor-hernia-petropolis'), false);
  });
});

// ── o bloco do turno ─────────────────────────────────────────────────────────────────────────────────────────────────

test('chave DESLIGADA: o bloco do turno continua mandando calar nota fiscal e parecer até o paciente perguntar (o prompt de hoje)', () => {
  const d = dinamico(unidade(), [lesson(REGRA_CONVENIO)], TRAVA);
  assert.match(d, /<convenio_neste_turno>/);
  assert.match(d, /Recibo, nota fiscal e parecer: só se ele perguntar/);
  assert.doesNotMatch(d, /sem esperar ele perguntar/);
});

test('chave LIGADA + a ficha diz que emite: o bloco manda citar nota fiscal e parecer JÁ na primeira resposta, sem a condição «se perguntarem», e sem prometer reembolso', () => {
  const d = dinamico(unidade(), [lesson(REGRA_CONVENIO)], LIGADAS);
  assert.match(d, /Já nesta primeira resposta sobre convênio|aqui vale JÁ: nesta primeira resposta sobre convênio/);
  assert.match(d, /COM nota fiscal e parecer/);
  assert.match(d, /sem esperar ele perguntar de recibo ou reembolso/);
  assert.match(d, /NUNCA prometa nem garanta que o plano vai reembolsar/);
  assert.doesNotMatch(d, /Recibo, nota fiscal e parecer: só se ele perguntar/);
  // a frase copiada da ficha é a canônica (sem o «Se perguntarem de recibo ou reembolso:» que mandaria esperar)
  assert.doesNotMatch(d, /diz: «Se perguntarem/);
  assert.match(d, /diz: «A clínica emite nota fiscal e parecer fisioterapêutico para o paciente pedir reembolso ao plano\./);
});

test('chave LIGADA + só a regra ensinada diz que emite (a ficha não): o bloco também manda citar', () => {
  const u = unidade({ systemPrompt: 'Atendimento de WhatsApp.' });
  const d = dinamico(u, [lesson(REGRA_CONVENIO_COM_NOTA)], LIGADAS);
  assert.match(d, /COM nota fiscal e parecer/);
  assert.match(d, /sem esperar ele perguntar/);
});

test('chave LIGADA mas NINGUÉM diz que a unidade emite: nada de documento no bloco (nunca inventa)', () => {
  const u = unidade({ systemPrompt: 'Atendimento de WhatsApp.' });
  const d = dinamico(u, [lesson(REGRA_CONVENIO)], LIGADAS);
  assert.match(d, /Não acrescente nada que a regra não diga: nada de recibo, nota fiscal, parecer nem reembolso/);
  assert.doesNotMatch(d, /sem esperar ele perguntar/);
});

test('chave LIGADA mas o paciente JÁ perguntou de recibo/reembolso: segue a resposta de sempre (com o que a ficha diz)', () => {
  const d = dinamico(unidade(), [lesson(REGRA_CONVENIO)], LIGADAS, 'atende convênio? e dá nota fiscal pra reembolso?');
  assert.match(d, /Ele perguntou de recibo\/nota\/reembolso, e a ficha da unidade diz/);
});

test('chave LIGADA, mas sem a trava de reembolso na unidade: nenhum bloco (a chave não liga o bloco sozinha)', () => {
  const d = dinamico(unidade(), [lesson(REGRA_CONVENIO)], { SEM_PROMESSA_REEMBOLSO_SLUGS: undefined, CONVENIO_NOTA_PARECER_SLUGS: SLUG });
  assert.doesNotMatch(d, /convenio_neste_turno/);
});

test('convenioDoTurno e documentosDaFrase: citar só o que a frase cita; recibo sozinho não é nota nem parecer', () => {
  assert.deepEqual(documentosDaFrase('a clínica emite nota fiscal e parecer'), ['nota fiscal', 'parecer']);
  assert.deepEqual(documentosDaFrase('emitimos recibo'), []);
  assert.deepEqual(documentosDaFrase('emitimos nota fiscal'), ['nota fiscal']);
  assert.deepEqual(documentosDaFrase(null), []);
  comChaves({ CONVENIO_NOTA_PARECER_SLUGS: SLUG }, () => {
    assert.equal(convenioDoTurno(unidade({ systemPrompt: 'Emitimos recibo.' }), []).citarNaPrimeira, false);
    assert.equal(convenioDoTurno(unidade(), []).citarNaPrimeira, true);
  });
  comChaves({ CONVENIO_NOTA_PARECER_SLUGS: undefined }, () => {
    assert.equal(convenioDoTurno(unidade(), []).citarNaPrimeira, false);
  });
  assert.equal(semCondicaoDePergunta('Se perguntarem de recibo ou reembolso: com convênio sai por R$ 200.'), 'com convênio sai por R$ 200.');
  assert.equal(semCondicaoDePergunta('Com convênio a consulta sai por R$ 200.'), 'Com convênio a consulta sai por R$ 200.');
});

// ── a trava de saída ─────────────────────────────────────────────────────────────────────────────────────────────────

const RESPOSTA = 'Aqui não atendemos pelo plano, mas para quem tem convênio a consulta sai por R$ 200, com nota fiscal e parecer fisioterapêutico, que você pode usar para pedir reembolso ao seu plano. Me conta: onde dói?';

test('trava de saída, chave DESLIGADA: ficha que PROÍBE corta «nota fiscal e parecer» e deixa o valor (como hoje)', () => {
  const u = unidade({ systemPrompt: ROTEIRO_PROIBE });
  const r = comChaves(TRAVA, () => aplicarGuardrail(RESPOSTA, u, { mensagensDoPaciente: [FALA], regrasEnsinadas: [REGRA_CONVENIO_COM_NOTA] }));
  assert.doesNotMatch(r.text, /nota fiscal|parecer/);
  assert.match(r.text, /R\$ 200/);
  assert.ok(r.triggered.some((t) => t.startsWith('sem_promessa_de_reembolso')));
});

test('trava de saída, chave LIGADA + regra ensinada que diz que emite: «nota fiscal e parecer» fica, mesmo com uma linha antiga do roteiro proibindo', () => {
  const u = unidade({ systemPrompt: ROTEIRO_PROIBE });
  const r = comChaves(LIGADAS, () => aplicarGuardrail(RESPOSTA, u, { mensagensDoPaciente: [FALA], regrasEnsinadas: [REGRA_CONVENIO_COM_NOTA] }));
  assert.equal(r.text, RESPOSTA);
  assert.deepEqual(r.triggered, []);
});

test('trava de saída, chave LIGADA mas a regra ensinada NÃO diz que emite: a trava segue cortando (a chave não libera por conta própria)', () => {
  const u = unidade({ systemPrompt: ROTEIRO_PROIBE });
  const r = comChaves(LIGADAS, () => aplicarGuardrail(RESPOSTA, u, { mensagensDoPaciente: [FALA], regrasEnsinadas: [REGRA_CONVENIO] }));
  assert.doesNotMatch(r.text, /nota fiscal|parecer/);
});

test('trava de saída, chave LIGADA: a GARANTIA de reembolso continua saindo (o plano decide, não a clínica)', () => {
  const u = unidade();
  const garantia = 'A consulta de convênio sai por R$ 200, com nota fiscal e parecer. O seu plano vai reembolsar você depois. Me conta: onde dói?';
  const r = comChaves(LIGADAS, () => aplicarGuardrail(garantia, u, { mensagensDoPaciente: [FALA], regrasEnsinadas: [REGRA_CONVENIO_COM_NOTA] }));
  assert.match(r.text, /nota fiscal e parecer/);
  assert.doesNotMatch(r.text, /vai reembolsar/);
  assert.ok(r.triggered.some((t) => t.startsWith('sem_garantia_de_reembolso')));
});

test('regraEnsinadaAutorizaNotaEParecer: só com a chave ligada e só com regra que cita nota fiscal/parecer', () => {
  comChaves({ CONVENIO_NOTA_PARECER_SLUGS: SLUG }, () => {
    assert.equal(regraEnsinadaAutorizaNotaEParecer(SLUG, [REGRA_CONVENIO_COM_NOTA]), true);
    assert.equal(regraEnsinadaAutorizaNotaEParecer(SLUG, [REGRA_CONVENIO]), false);
    assert.equal(regraEnsinadaAutorizaNotaEParecer(SLUG, ['Emitimos recibo do pagamento.']), false);
    assert.equal(regraEnsinadaAutorizaNotaEParecer(SLUG, ['Não prometa nota fiscal nem parecer.']), false);
    assert.equal(regraEnsinadaAutorizaNotaEParecer(SLUG, []), false);
  });
  comChaves({ CONVENIO_NOTA_PARECER_SLUGS: undefined }, () => {
    assert.equal(regraEnsinadaAutorizaNotaEParecer(SLUG, [REGRA_CONVENIO_COM_NOTA]), false);
  });
});

test('(6ª rodada) uma regra em texto livre («…diga que a clínica emite nota fiscal e parecer dessa consulta, documentos que…») NÃO autoriza mais: só a frase canônica autoriza (lado seguro)', () => {
  const livre =
    'Já na PRIMEIRA resposta sobre convênio, diga também que a clínica emite nota fiscal e parecer fisioterapêutico dessa consulta, documentos que o paciente pode apresentar ao plano para pedir reembolso, conforme as regras do plano, sem esperar ele perguntar.';
  const regraLivre = REGRA_CONVENIO.replace('Depois siga a conversa normalmente.', `${livre} Depois siga a conversa normalmente.`);
  const regraCanonica = REGRA_CONVENIO.replace('Depois siga a conversa normalmente.', 'Emitimos nota fiscal e parecer fisioterapêutico para o paciente pedir reembolso ao plano. Depois siga a conversa normalmente.');
  comChaves({ CONVENIO_NOTA_PARECER_SLUGS: SLUG }, () => {
    assert.equal(regraEnsinadaAutorizaNotaEParecer(SLUG, [regraLivre]), false);
    assert.equal(convenioDoTurno(unidade({ systemPrompt: ROTEIRO_PROIBE } as Partial<Unit>), [lesson(regraLivre)]).citarNaPrimeira, false);
    assert.equal(regraEnsinadaAutorizaNotaEParecer(SLUG, [regraCanonica]), true);
    assert.equal(convenioDoTurno(unidade({ systemPrompt: ROTEIRO_PROIBE } as Partial<Unit>), [lesson(regraCanonica)]).citarNaPrimeira, true);
  });
});

test('chave LIGADA, mas a Sofia JÁ citou nota fiscal e parecer antes: não é mais a «primeira resposta», o bloco volta ao de sempre', () => {
  const historico = [
    { papel: 'paciente' as const, texto: FALA },
    { papel: 'ia' as const, texto: 'Aqui é particular, mas a consulta sai por R$ 200, com nota fiscal e parecer fisioterapêutico, para o plano.' },
    { papel: 'paciente' as const, texto: 'meu convênio é outro, e aí?' },
  ];
  const sem = comChaves(LIGADAS, () => avisoDeConvenioParaOTurno(unidade(), [lesson(REGRA_CONVENIO)], 'meu convênio é outro, e aí?', historico));
  assert.doesNotMatch(sem, /primeira resposta sobre convênio/);
  const com = comChaves(LIGADAS, () => avisoDeConvenioParaOTurno(unidade(), [lesson(REGRA_CONVENIO)], 'meu convênio é outro, e aí?', []));
  assert.match(com, /primeira resposta sobre convênio/);
});

test('trava de saída, chave LIGADA: a regra libera nota fiscal e parecer, mas promessa de RECIBO (que o roteiro proíbe) segue saindo', () => {
  const u = unidade({ systemPrompt: ROTEIRO_PROIBE });
  const r = comChaves(LIGADAS, () =>
    aplicarGuardrail('A consulta sai por R$ 200 e emitimos recibo e nota fiscal, para você pedir reembolso ao plano. Me conta: onde dói?', u, { mensagensDoPaciente: [FALA], regrasEnsinadas: [REGRA_CONVENIO_COM_NOTA] }),
  );
  assert.doesNotMatch(r.text, /recibo/);
  assert.ok(r.triggered.some((t) => t.startsWith('sem_promessa_de_reembolso')));
});

// ── só os documentos que a unidade cita (#672, achado do sênior) ─────────────────────────────────────────────────────

test('bloco do turno: unidade que só emite NOTA FISCAL manda citar só a nota fiscal — nunca o parecer', () => {
  const aviso = avisoDeConvenioDoTurno(
    'vocês atendem pelo meu convênio?',
    [{ content: 'Convênio: não atendemos pelo plano, para quem tem convênio a consulta sai por R$ 200.', source: 'unidade', enabled: true }],
    'A clínica emite nota fiscal da consulta.',
    { citarNaPrimeira: true },
  );
  assert.match(aviso, /COM nota fiscal,/);
  assert.doesNotMatch(aviso, /parecer/i);
  const soParecer = avisoDeConvenioDoTurno('aceita plano?', [{ content: 'Convênio: não atendemos pelo plano.', source: 'unidade', enabled: true }], 'A clínica emite parecer fisioterapêutico.', { citarNaPrimeira: true });
  assert.match(soParecer, /COM parecer,/);
  assert.doesNotMatch(soParecer, /nota fiscal/i);
  // a frase não cita nenhum dos dois: o pedido de citar não vale (cai no texto de sempre)
  const nenhum = avisoDeConvenioDoTurno('aceita plano?', [{ content: 'Convênio: não atendemos pelo plano.', source: 'unidade', enabled: true }], 'A clínica emite recibo do pagamento.', { citarNaPrimeira: true });
  assert.doesNotMatch(nenhum, /vale JÁ/);
});

test('trava de saída: a regra que só cita NOTA FISCAL libera a nota fiscal, mas o PARECER e o recibo seguem cortados', () => {
  const u = unidade({ systemPrompt: ROTEIRO_PROIBE });
  const soNota = 'Convênio: a clínica NÃO atende pelo plano, mas quem tem convênio paga R$ 200. A clínica emite nota fiscal da consulta. Depois siga a conversa normalmente.';
  assert.deepEqual(documentosQueARegraAutoriza(SLUG, [soNota]), []); // chave desligada: nada autorizado
  comChaves(LIGADAS, () => {
    assert.deepEqual(documentosQueARegraAutoriza(SLUG, [soNota]), ['nota fiscal']);
    const ok = aplicarGuardrail('A consulta sai por R$ 200, com nota fiscal, para você pedir reembolso ao plano. Me conta: onde dói?', u, { mensagensDoPaciente: [FALA], regrasEnsinadas: [soNota] });
    assert.match(ok.text, /com nota fiscal/);
    const parecer = aplicarGuardrail('A consulta sai por R$ 200, com nota fiscal e parecer fisioterapêutico, para você pedir reembolso ao plano. Me conta: onde dói?', u, { mensagensDoPaciente: [FALA], regrasEnsinadas: [soNota] });
    assert.doesNotMatch(parecer.text, /parecer/);
    assert.ok(parecer.triggered.some((t) => t.startsWith('sem_promessa_de_reembolso')));
  });
});

test('citaDocumentoNaoAutorizado: recibo nunca é autorizado; nota fiscal e parecer só se a regra os cita', () => {
  assert.equal(citaDocumentoNaoAutorizado('Sai com nota fiscal e parecer fisioterapêutico.', ['nota fiscal', 'parecer']), false);
  assert.equal(citaDocumentoNaoAutorizado('Sai com nota fiscal e parecer fisioterapêutico.', ['nota fiscal']), true);
  assert.equal(citaDocumentoNaoAutorizado('Sai com nota fiscal.', ['parecer']), true);
  assert.equal(citaDocumentoNaoAutorizado('Emitimos recibo e nota fiscal.', ['nota fiscal', 'parecer']), true);
  assert.equal(citaDocumentoNaoAutorizado('Pode parecer caro, mas vale a pena.', []), false);
});

test('«comparecer» não é «parecer»; recibo do PAGAMENTO na mesma resposta não derruba a liberação da nota fiscal', () => {
  assert.deepEqual(documentosDaFrase('A clínica emite nota fiscal. O paciente deve comparecer 10 min antes.'), ['nota fiscal']);
  assert.deepEqual(documentosDaFrase('A clínica emite nota fiscal; o paciente deve comparecer 10 min antes.'), [], 'com «;» a frase deixa de ser canônica');
  assert.deepEqual(documentosDaFrase('Emitimos nota fiscal e parecer fisioterapêutico.'), ['nota fiscal', 'parecer']);
  assert.equal(citaDocumentoNaoAutorizado('A consulta sai por R$ 200 com nota fiscal e parecer. Depois do Pix eu te envio o recibo.', ['nota fiscal', 'parecer']), false);
  assert.equal(citaDocumentoNaoAutorizado('Emitimos recibo para o seu plano pedir reembolso.', ['nota fiscal', 'parecer']), true);
});

test('o bloco volta ao de sempre quando a Sofia já citou «parecer técnico» (só o parecer, sem nota)', () => {
  const historico = [
    { papel: 'paciente' as const, texto: FALA },
    { papel: 'ia' as const, texto: 'A consulta sai por R$ 200, com parecer técnico, para o seu plano.' },
    { papel: 'paciente' as const, texto: 'e o convênio de outra pessoa?' },
  ];
  const aviso = comChaves(LIGADAS, () => avisoDeConvenioParaOTurno(unidade(), [lesson(REGRA_CONVENIO)], 'e o convênio de outra pessoa?', historico));
  assert.doesNotMatch(aviso, /vale JÁ/);
});

// ── três achados do sênior (rodada 3) ──────────────────────────────────────────────────────────────────────────────

test('recibo SOLTO numa conversa de convênio segue cortado: «a gente te entrega o recibo também» não passa só porque a frase não fala de plano', () => {
  const u = unidade({ systemPrompt: ROTEIRO_PROIBE });
  const solto = 'A consulta sai por R$ 200, com nota fiscal e parecer fisioterapêutico, para você pedir reembolso ao plano. Depois do atendimento a gente te entrega o recibo também. Me conta: onde dói?';
  assert.equal(citaDocumentoNaoAutorizado('Depois do atendimento a gente te entrega o recibo também.', ['nota fiscal', 'parecer']), true);
  const r = comChaves(LIGADAS, () => aplicarGuardrail(solto, u, { mensagensDoPaciente: [FALA], regrasEnsinadas: [REGRA_CONVENIO_COM_NOTA] }));
  assert.doesNotMatch(r.text, /recibo/);
  assert.match(r.text, /R\$ 200/);
  assert.ok(r.triggered.some((t) => t.startsWith('sem_promessa_de_reembolso')));
});

test('recibo do PAGAMENTO (Pix, sinal) continua passando; só ele é exceção', () => {
  for (const f of ['Depois do Pix eu te envio o recibo.', 'O recibo do sinal chega por aqui.', 'Quando você pagar, mando o recibo do pagamento.']) {
    assert.equal(citaDocumentoNaoAutorizado(f, ['nota fiscal', 'parecer']), false, f);
  }
  for (const f of ['A gente te entrega o recibo também.', 'Você recebe o recibo no fim da consulta.', 'Emitimos recibo e nota fiscal da consulta.', 'Com o recibo você pede reembolso ao plano.']) {
    assert.equal(citaDocumentoNaoAutorizado(f, ['nota fiscal', 'parecer']), true, f);
  }
});

test('«notas fiscais» (plural) é nota fiscal: a regra que diz «emite notas fiscais» autoriza e o bloco manda citar', () => {
  assert.deepEqual(documentosDaFrase('A clínica emite notas fiscais da consulta.'), ['nota fiscal']);
  assert.deepEqual(documentosDaFrase('A clínica emite notas fiscais de todas as consultas.'), [], '«de todas as consultas» não está na cauda fechada');
  assert.deepEqual(documentosDaFrase('Emitimos NF-e da consulta.'), ['nota fiscal']);
  assert.equal(citaDocumentoNaoAutorizado('Sai por R$ 200, com notas fiscais para o plano.', []), true);
  assert.equal(citaDocumentoNaoAutorizado('Sai por R$ 200, com notas fiscais para o plano.', ['nota fiscal']), false);
  const regra = 'Convênio: a clínica NÃO atende pelo plano, mas quem TEM convênio paga R$ 200. A clínica emite notas fiscais da consulta. Depois siga a conversa normalmente.';
  comChaves({ CONVENIO_NOTA_PARECER_SLUGS: SLUG }, () => {
    assert.deepEqual(documentosQueARegraAutoriza(SLUG, [regra]), ['nota fiscal']);
  });
  const aviso = avisoDeConvenioDoTurno('aceita plano?', [{ content: regra, source: 'unidade', enabled: true }], 'A clínica emite notas fiscais da consulta.', { citarNaPrimeira: true });
  assert.match(aviso, /COM nota fiscal,/);
  assert.doesNotMatch(aviso, /parecer/i);
});

test('«pode parecer» (verbo) NÃO é parecer (documento): nem na frase da unidade, nem na trava, nem no histórico', () => {
  const f = 'A clínica emite nota fiscal.';
  assert.deepEqual(documentosDaFrase(f), ['nota fiscal']);
  assert.deepEqual(documentosDaFrase('A clínica emite nota fiscal. Isso pode parecer burocrático, mas ajuda no reembolso.'), ['nota fiscal'], 'o verbo numa frase de fora não autoriza parecer, e não tira a nota fiscal');
  // 6ª rodada: se a RESPOSTA fala de nota, recibo, laudo, documento, plano, convênio ou reembolso, todo «parecer» é documento (lado seguro, mesmo o verbo); sem nada disso, o verbo passa
  assert.equal(citaDocumentoNaoAutorizado('Isso pode parecer caro, mas a consulta inclui nota fiscal.', ['nota fiscal']), true);
  assert.equal(citaDocumentoNaoAutorizado('Sem medo de parecer exigente: a consulta sai por R$ 200 com nota fiscal.', ['nota fiscal']), true);
  assert.equal(citaDocumentoNaoAutorizado('Vou deixar parecer e nota prontos.', []), true);
  assert.equal(citaDocumentoNaoAutorizado('Isso pode parecer caro, mas vale a pena. Me conta: onde dói?', []), false);
  assert.equal(citaDocumentoNaoAutorizado('Sai por R$ 200 com nota fiscal. Também te passo um laudo. Com ele você pede o reembolso ao plano.', ['nota fiscal', 'parecer']), true);
  assert.deepEqual(documentosDaFrase('Vai parecer estranho, mas é assim.'), []);
  // o bloco só cita a nota fiscal
  const aviso = avisoDeConvenioDoTurno('aceita plano?', [{ content: 'Convênio: não atendemos pelo plano.', source: 'unidade', enabled: true }], f, { citarNaPrimeira: true });
  assert.match(aviso, /COM nota fiscal,/);
  assert.match(aviso, /só nota fiscal, nada além/);
  assert.doesNotMatch(aviso, /COM nota fiscal e parecer/);
  // «pode parecer» dito pela Sofia antes não conta como «já citou parecer»
  const historico = [
    { papel: 'paciente' as const, texto: FALA },
    { papel: 'ia' as const, texto: 'Isso pode parecer estranho, mas é particular mesmo.' },
    { papel: 'paciente' as const, texto: 'e o convênio?' },
  ];
  const novo = comChaves(LIGADAS, () => avisoDeConvenioParaOTurno(unidade(), [lesson(REGRA_CONVENIO)], 'e o convênio?', historico));
  assert.match(novo, /primeira resposta sobre convênio/);
});

test('o parecer-substantivo é reconhecido SÓ nas formas canônicas (verbo de emitir/fornecer/entregar + lista de documentos + cauda fechada); o resto não autoriza', () => {
  for (const f of ['emite nota fiscal e parecer', 'emite parecer fisioterapêutico', 'emite parecer.', 'emite o parecer e a nota fiscal', 'fornece recibo, nota fiscal e parecer', 'entrega parecer para o paciente', 'emite nota fiscal e parecer após o pagamento']) {
    assert.ok(documentosDaFrase(`A clínica ${f}`).includes('parecer'), f);
  }
  // as formas de antes que NÃO são canônicas deixam de autorizar (a unidade reescreve a regra no formato canônico)
  for (const f of ['emite nota fiscal, parecer técnico', 'inclui o parecer da avaliação', 'dá parecer ao paciente', 'o paciente recebe parecer', 'fornece nota fiscal e fornece parecer', 'emite parecer, geralmente no mesmo dia']) {
    assert.equal(documentosDaFrase(`A clínica ${f}`).includes('parecer'), false, f);
  }
  assert.deepEqual(documentosDaFrase('Parecer: sim.'), []);
  assert.deepEqual(documentosDaFrase('A clínica com nota fiscal e parecer'), []);
});

// ── chave desligada = main ────────────────────────────────────────────────────────────────────────────────────────

test('chave DESLIGADA = main: os reconhecedores novos não mudam nada (bloco do turno, frase da ficha, trava de saída)', () => {
  comChaves({ ...TRAVA, CONVENIO_NOTA_PARECER_SLUGS: undefined }, () => {
    assert.deepEqual(documentosQueARegraAutoriza(SLUG, [REGRA_CONVENIO_COM_NOTA]), []);
    const c = convenioDoTurno(unidade(), [lesson(REGRA_CONVENIO)]);
    assert.equal(c.citarNaPrimeira, false);
    // mesmo bloco que o `avisoDeConvenioDoTurno` de sempre (sem a opção nova)
    const ref = avisoDeConvenioDoTurno(FALA, [lesson(REGRA_CONVENIO)], c.frase);
    assert.equal(avisoDeConvenioParaOTurno(unidade(), [lesson(REGRA_CONVENIO)], FALA, []), ref);
    // a trava corta o recibo e a nota fiscal de uma ficha que proíbe, exatamente como antes
    const u = unidade({ systemPrompt: ROTEIRO_PROIBE });
    const r = aplicarGuardrail('A consulta sai por R$ 200, com nota fiscal. Depois a gente te entrega o recibo também. Me conta: onde dói?', u, { mensagensDoPaciente: [FALA], regrasEnsinadas: [REGRA_CONVENIO_COM_NOTA] });
    assert.doesNotMatch(r.text, /recibo/);
  });
  // sem a trava de reembolso: nenhum bloco, nenhuma trava (nasce desligada)
  comChaves({ SEM_PROMESSA_REEMBOLSO_SLUGS: undefined, CONVENIO_NOTA_PARECER_SLUGS: undefined }, () => {
    assert.equal(avisoDeConvenioParaOTurno(unidade(), [lesson(REGRA_CONVENIO)], FALA, []), '');
  });
});

// ── achados do /code-review no próprio diff ────────────────────────────────────────────────────────────────────────────

test('regra que NEGA «notas fiscais» (plural) é veto, não autorização', () => {
  comChaves({ CONVENIO_NOTA_PARECER_SLUGS: SLUG }, () => {
    assert.deepEqual(documentosQueARegraAutoriza(SLUG, ['A clínica não emite notas fiscais.']), []);
    assert.deepEqual(documentosQueARegraAutoriza(SLUG, ['Não prometa notas fiscais nem parecer ao paciente.']), []);
    assert.deepEqual(documentosQueARegraAutoriza(SLUG, ['A clínica emite notas fiscais da consulta.']), ['nota fiscal']);
  });
});

test('o verbo «parecer»: o ESTRITO nunca o lê como documento; o LARGO só o libera sem adjetivo de documento («parecer técnico/médico/fisioterapêutico» é SEMPRE documento); «emissão de parecer» é', () => {
  for (const f of ['O que pode parecer técnico demais', 'Isso vai parecer médico', 'O que faz parecer caro']) {
    assert.deepEqual(documentosDaFrase(`A clínica emite nota fiscal. ${f}.`), ['nota fiscal'], f);
  }
  assert.deepEqual(documentosDaFrase('A clínica emite nota fiscal. Sem medo de parecer exigente.'), [], '«sem» na frase seguinte: na dúvida, nenhum');
  // o LARGO (barra): sem adjetivo de documento o verbo passa; com «técnico/médico/fisioterapêutico…» depois, é documento venha o verbo que vier antes
  for (const f of ['Isso é o que faz parecer caro.', 'Isso é sem medo de parecer exigente.', 'Isso pode parecer caro.']) assert.equal(citaDocumentoNaoAutorizado(f, ['nota fiscal']), false, f);
  for (const f of ['Isso é o que pode parecer técnico demais.', 'Isso vai parecer médico.', 'Deve parecer fisioterapêutico.', 'Costuma parecer técnico.', 'Isso vai parecer junto.']) assert.equal(citaDocumentoNaoAutorizado(f, ['nota fiscal']), true, f);
  assert.deepEqual(documentosDaFrase('A emissão de parecer é nossa.'), [], '«emissão de» não é o verbo canônico');
  assert.deepEqual(documentosDaFrase('Com emissão de parecer fisioterapêutico.'), []);
  assert.equal(citaDocumentoNaoAutorizado('A emissão de parecer fica por conta do plano.', ['nota fiscal']), true);
  assert.equal(citaDocumentoNaoAutorizado('Com parecer fisioterapêutico, sim.', ['nota fiscal']), true);
});

// ── as TABELAS de frases nas duas direções (revisão de 09/12): DOIS reconhecedores, um estrito para autorizar e um largo para barrar ──────

test('TABELA da saída (reconhecedor LARGO, na dúvida BARRA): parecer fora do verbo, nota fiscal e recibo do plano são barrados; o que a regra autorizou, o verbo «parecer» e o recibo do pagamento passam', () => {
  const erradas = SAIDA.filter(([texto, autorizados, barra]) => citaDocumentoNaoAutorizado(texto, autorizados) !== barra).map(([texto]) => texto);
  assert.deepEqual(erradas, []);
  assert.ok(SAIDA.some((c) => c[2]) && SAIDA.some((c) => !c[2]), 'a tabela tem as duas direções');
});

test('TABELA da frase da unidade (reconhecedor ESTRITO, na dúvida NÃO autoriza): negação em qualquer posição, restrição, incerteza e o verbo «parecer» nunca autorizam', () => {
  const erradas = FRASES.filter(([frase, docs]) => documentosDaFrase(frase).join() !== docs.join()).map(([frase, docs]) => `${frase} → esperava [${docs}] e veio [${documentosDaFrase(frase)}]`);
  assert.deepEqual(erradas, []);
});

test('TABELA da regra ensinada (o caminho inteiro até os documentos que a trava libera): regra que NEGA o documento não o autoriza, no plural, no singular, com vírgula e em duas linhas', () => {
  comChaves(LIGADAS, () => {
    const erradas = REGRAS.filter(([regra, docs]) => documentosQueARegraAutoriza(SLUG_DA_TABELA, [regra]).join() !== docs.join()).map(([regra, docs]) => `${regra} → esperava [${docs}] e veio [${documentosQueARegraAutoriza(SLUG_DA_TABELA, [regra])}]`);
    assert.deepEqual(erradas, []);
  });
});

test('(6ª rodada) TABELA das sondas do sênior: só a frase canônica autoriza e o conflito na regra INTEIRA tira o documento — nunca autoriza fora do que a regra afirma', () => {
  comChaves(LIGADAS, () => {
    const fora: string[] = [];
    const diferentes: string[] = [];
    for (const [regra, ideal, esperado] of REGRAS_DA_SEXTA_RODADA) {
      const got = documentosQueARegraAutoriza(SLUG_DA_TABELA, [regra]);
      if (got.some((d) => !ideal.includes(d))) fora.push(regra);
      if (got.join() !== esperado.join()) diferentes.push(`${regra} → esperava [${esperado}] e veio [${got}]`);
    }
    assert.deepEqual(fora, [], 'direção PROIBIDA: autorizou o que a regra não afirma');
    assert.deepEqual(diferentes, []);
  });
  assert.ok(REGRAS_DA_SEXTA_RODADA.length >= 60);
});

test('(6ª rodada, fechamento) RESTOS DECLARADOS: o resultado REAL do código nas restrições que a lista curta e fechada não vê (escrito para a conferência humana, não para esconder)', () => {
  comChaves(LIGADAS, () => {
    const diferentes = RESTOS_DECLARADOS.filter(([regras, hoje]) => documentosQueARegraAutoriza(SLUG_DA_TABELA, regras).join() !== hoje.join()).map(([, , d]) => d);
    assert.deepEqual(diferentes, []);
  });
});

test('(6ª rodada, fechamento) o bloco só copia a frase da ficha se ela mesma é canônica: a restrição junto da frase («apenas para pessoa jurídica») não entra na ordem', () => {
  const u = unidade({ systemPrompt: 'Emitimos nota fiscal apenas para pessoa jurídica.' });
  const lessons = [lesson('Convênio: não atendemos pelo plano. Emitimos nota fiscal.')];
  const aviso = comChaves(LIGADAS, () => avisoDeConvenioParaOTurno(u, lessons, FALA, []));
  assert.match(aviso, /a unidade emite nota fiscal/);
  assert.doesNotMatch(aviso, /apenas para pessoa jurídica/);
});

test('(09/12, achado 1) a trava não deixa passar o que a main cortava: «nota fiscal, além de parecer» com só a nota fiscal autorizada segue BARRADO — nas duas ordens e com «ou», «+», «e também»', () => {
  for (const t of [
    'Sai por R$ 200 com nota fiscal, além de parecer fisioterapêutico para o plano.',
    'Sai por R$ 200 com nota fiscal ou parecer, como preferir.',
    'Sai por R$ 200 com nota fiscal + parecer para o plano.',
    'Sai por R$ 200 com nota fiscal e também parecer do fisioterapeuta.',
    'Pareceres são emitidos sob pedido.',
  ]) assert.equal(citaDocumentoNaoAutorizado(t, ['nota fiscal']), true, t);
});

test('(09/12, achado 4) recibo que serve ao PLANO (operadora, Unimed, apresentar) não passa como recibo do pagamento, mesmo depois do Pix', () => {
  assert.equal(citaDocumentoNaoAutorizado('Depois do Pix te mando o recibo, que serve pra sua operadora.', ['nota fiscal']), true);
  assert.equal(citaDocumentoNaoAutorizado('Após o pagamento você recebe o recibo para apresentar à Unimed.', ['nota fiscal']), true);
  assert.equal(citaDocumentoNaoAutorizado('Depois do Pix eu te envio o recibo.', ['nota fiscal']), false);
});

test('(09/12, achado 2) «Emitimos recibo, mas notas fiscais não.» e as variações NÃO autorizam nota fiscal, e o bloco do turno não manda citá-la', () => {
  const regra = 'Convênio: não atendemos pelo plano. Emitimos recibo, mas notas fiscais não.';
  comChaves(LIGADAS, () => {
    assert.deepEqual(documentosQueARegraAutoriza(SLUG, [regra]), []);
    assert.equal(regraEnsinadaAutorizaNotaEParecer(SLUG, [regra]), false);
    const aviso = avisoDeConvenioParaOTurno(unidade({ systemPrompt: 'Atendimento de WhatsApp.' }), [lesson(regra)], 'aceita plano?', []);
    assert.doesNotMatch(aviso, /COM nota fiscal/);
  });
});

// ── modo seco ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A chave `convenio-nota-parecer` gravada como «seco» na unidade (a trava de reembolso, essa, ligada pela lista). */
function emSeco<T>(fn: () => T): T {
  return comChaves(TRAVA, () => {
    _semearParaTeste([{ slug: SLUG, automacao: 'convenio-nota-parecer', estado: 'seco' }]);
    try {
      return fn();
    } finally {
      _esquecerOBancoParaTeste();
    }
  });
}

test('SECO: a chave tem três estados; só `ligado` muda o prompt e a trava, `seco` não', () => {
  comChaves({ CONVENIO_NOTA_PARECER_SLUGS: undefined }, () => {
    assert.equal(convenioNotaParecerEstado(SLUG), 'desligado');
    assert.equal(convenioNotaParecerSeco(SLUG), false);
  });
  comChaves({ CONVENIO_NOTA_PARECER_SLUGS: SLUG }, () => {
    assert.equal(convenioNotaParecerEstado(SLUG), 'ligado');
    assert.equal(convenioNotaParecerLigado(SLUG), true);
    assert.equal(convenioNotaParecerSeco(SLUG), false);
  });
  emSeco(() => {
    assert.equal(convenioNotaParecerEstado(SLUG), 'seco');
    assert.equal(convenioNotaParecerLigado(SLUG), false);
    assert.equal(convenioNotaParecerSeco(SLUG), true);
    assert.deepEqual(documentosQueARegraAutoriza(SLUG, [REGRA_CONVENIO_COM_NOTA]), [], 'em seco a trava não ganha autorização nenhuma');
  });
  assert.equal(AUTOMACOES.find((a) => a.id === 'convenio-nota-parecer')?.temSeco, true);
  assert.deepEqual(verificarCatalogo(AUTOMACOES), []);
});

test('SECO na trava de saída: o texto é IDÊNTICO ao da chave desligada e o guardrail devolve «autorizaria» (só motivo, documentos e contagem)', () => {
  const u = unidade({ systemPrompt: ROTEIRO_PROIBE });
  const entrada = { mensagensDoPaciente: [FALA], regrasEnsinadas: [REGRA_CONVENIO_COM_NOTA] };
  const desligada = comChaves(TRAVA, () => aplicarGuardrail(RESPOSTA, u, entrada));
  const seca = emSeco(() => aplicarGuardrail(RESPOSTA, u, entrada));
  assert.equal(seca.text, desligada.text, 'a resposta é a da main');
  assert.deepEqual(seca.triggered, desligada.triggered);
  assert.equal(desligada.seco, undefined);
  assert.equal(seca.seco?.length, 1);
  const d = seca.seco![0]!;
  assert.equal(d.decisao, 'autorizaria');
  assert.deepEqual(d.documentos, ['nota fiscal', 'parecer']);
  assert.ok(d.oracoesQueAMainCorta > 0);
  assert.doesNotMatch(JSON.stringify(d), /onde dói|R\$ 200|convênio\?/i, 'nada de texto de paciente nem da resposta');
  // ligada, o texto MUDA (é o que o seco mede)
  assert.notEqual(comChaves(LIGADAS, () => aplicarGuardrail(RESPOSTA, u, entrada)).text, desligada.text);
});

test('SECO na trava de saída: resposta que cita o que a regra não autorizou (recibo para o plano) vira «barraria»; sem nada a cortar, não registra', () => {
  const u = unidade({ systemPrompt: ROTEIRO_PROIBE });
  const entrada = { mensagensDoPaciente: [FALA], regrasEnsinadas: [REGRA_CONVENIO_COM_NOTA] };
  const comRecibo = 'A consulta sai por R$ 200, com nota fiscal. Depois do Pix te mando o recibo. Com ele você pede o reembolso ao plano. Me conta: onde dói?';
  const barra = emSeco(() => aplicarGuardrail(comRecibo, u, entrada));
  assert.equal(barra.seco?.[0]?.decisao, 'barraria');
  assert.equal(barra.text, comChaves(TRAVA, () => aplicarGuardrail(comRecibo, u, entrada)).text);
  const limpa = 'A consulta sai por R$ 200. Me conta: onde dói?';
  assert.equal(emSeco(() => aplicarGuardrail(limpa, u, entrada)).seco, undefined);
});

test('SECO: o bloco do turno é IDÊNTICO ao da chave desligada (não manda citar nada)', () => {
  const u = unidade();
  const lessons = [lesson(REGRA_CONVENIO_COM_NOTA)];
  const desligado = comChaves(TRAVA, () => avisoDeConvenioParaOTurno(u, lessons, FALA, []));
  const seco = emSeco(() => avisoDeConvenioParaOTurno(u, lessons, FALA, []));
  assert.equal(seco, desligado);
  assert.doesNotMatch(seco, /primeira resposta sobre convênio/);
});

test('(6ª rodada) SECO do bloco: UM passo por turno de convênio com os documentos que o bloco MANDARIA citar (só nomes), ou «não autorizaria» com o motivo — também com a lista vazia', () => {
  comChaves(TRAVA, () => {
    const u = unidade({ systemPrompt: 'Atendimento de WhatsApp.' });
    const citaria = analiseSecaDoConvenio(u, [lesson(REGRA_CONVENIO_COM_NOTA)], FALA, []);
    assert.equal(citaria?.decisao, 'citaria');
    assert.deepEqual(citaria?.documentos, ['nota fiscal', 'parecer']);
    assert.match(citaria!.titulo, /o bloco mandaria citar nota fiscal e parecer/);
    // regra de convênio sem documento nenhum: não autorizaria (lista vazia também registra)
    assert.deepEqual(analiseSecaDoConvenio(u, [lesson(REGRA_CONVENIO)], FALA, []), { titulo: analiseSecaDoConvenio(u, [lesson(REGRA_CONVENIO)], FALA, [])!.titulo, decisao: 'nao-autorizaria', documentos: [], motivo: 'nenhuma-frase-que-emite' });
    // frase que emite, mas fora da forma canônica: não autorizaria, e o motivo diz isso
    const livre = lesson(`${REGRA_CONVENIO} A consulta sai por R$ 200 e emitimos nota fiscal e parecer.`);
    assert.equal(analiseSecaDoConvenio(u, [livre], FALA, [])?.motivo, 'sem-frase-canonica-ou-com-conflito');
    // sem regra de convênio nenhuma
    assert.equal(analiseSecaDoConvenio(u, [lesson('Outra regra qualquer.')], FALA, [])?.motivo, 'sem-regra-de-convenio');
    // a Sofia já citou: não é mais a primeira resposta
    const hist = [{ papel: 'ia' as const, texto: 'Sai por R$ 200, com nota fiscal e parecer.' }, { papel: 'paciente' as const, texto: 'e outro convênio?' }];
    assert.equal(analiseSecaDoConvenio(u, [lesson(REGRA_CONVENIO_COM_NOTA)], 'e outro convênio?', hist)?.motivo, 'ja-citou-na-conversa');
    // turno que não é de convênio, ou sem a trava de reembolso: nada a registrar
    assert.equal(analiseSecaDoConvenio(u, [lesson(REGRA_CONVENIO_COM_NOTA)], 'quanto custa a consulta?', []), null);
    // só nomes: nada de texto da regra nem do paciente
    assert.doesNotMatch(JSON.stringify(citaria), /R\$ 200|Vocês atendem|Nunca garanta/);
  });
  comChaves({ SEM_PROMESSA_REEMBOLSO_SLUGS: undefined }, () => {
    assert.equal(analiseSecaDoConvenio(unidade(), [lesson(REGRA_CONVENIO_COM_NOTA)], FALA, []), null);
  });
  // uma vez por turno
  assert.equal(contarUmaVezPorTurnoDoConvenio('trace-a'), true);
  assert.equal(contarUmaVezPorTurnoDoConvenio('trace-a'), false);
  assert.equal(contarUmaVezPorTurnoDoConvenio('trace-b'), true);
  assert.equal(contarUmaVezPorTurnoDoConvenio(null), true);
});

test('(6ª rodada) SECO do bloco no grafo: o passo só registra (nomes e motivo), uma vez por traceId, sem escrever no prompt nem na resposta', () => {
  const graph = readFileSync(fileURLToPath(new URL('./graph.ts', import.meta.url)), 'utf8');
  const ini = graph.indexOf('if (!meioDoTurno && convenioNotaParecerSeco(unit.slug)) {');
  assert.ok(ini > 0, 'o grafo tem o passo seco do bloco');
  const corpo = graph.slice(ini, ini + 1400);
  assert.match(corpo, /analiseSecaDoConvenio\(/);
  assert.match(corpo, /contarUmaVezPorTurnoDoConvenio\(/);
  assert.match(corpo, /recorder\.step\(/);
  assert.match(corpo, /try \{/);
  for (const proibido of [/promptDoTurno\s*=[^=]/, /systemMessage\s*=[^=]/, /textoFinal\s*=[^=]/, /response\.content\s*=[^=]/, /\.invoke\(/]) assert.doesNotMatch(corpo, proibido, `o passo seco não pode conter ${proibido}`);
});

test('SECO no grafo: o passo seco só registra (motivo e contagem), depois do guardrail, sem escrever na resposta', () => {
  const graph = readFileSync(fileURLToPath(new URL('./graph.ts', import.meta.url)), 'utf8');
  const ini = graph.indexOf('for (const d of guard.seco ?? []) {');
  assert.ok(ini > 0, 'o grafo registra as decisões secas do guardrail');
  const bloco = graph.slice(ini, graph.indexOf('// Modelo fixo de confirmação da unidade', ini));
  assert.match(bloco, /recorder\.step\(/);
  for (const proibido of [/textoFinal\s*=[^=]/, /response\.content\s*=[^=]/, /guard\.text\s*=[^=]/, /\.invoke\(/]) assert.doesNotMatch(bloco, proibido, `o passo seco não pode conter ${proibido}`);
  // as chamadas do guardrail que não são a final não carregam `seco` (nada de seco vira motivo de reescrita)
  const guardrail = readFileSync(fileURLToPath(new URL('./guardrail.ts', import.meta.url)), 'utf8');
  assert.doesNotMatch(guardrail, /triggered\.push\([^)]*seco/i);
});
