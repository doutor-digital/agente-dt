/**
 * A reativação pós-handoff (A2) ganha as travas da régua da Sofia (24/12/2026).
 *
 * Medido em 30 dias (nosso banco): 49 envios da reativação em 6 unidades. O código não olhava o pedido de SAIR nem o opt-out do cartão, não tinha o último portão
 * antes do envio, não passava pelo portão `follow-up-um-cerebro` e TIRAVA «Pausar IA» do cartão ANTES de qualquer conferência — se uma trava barrasse depois, o cartão
 * já tinha ficado sem pausa. Em 29 dos 49 envios a última fala antes era do paciente (o handoff acontece logo depois de ele falar): o último portão da régua exigia
 * «última fala é nossa» e precisou de um ajuste para a reativação (`reativacao: true`: só isso muda).
 * No código antigo `reabrirContato` não existe: este arquivo nem importa.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { anotarFalhaDeEnvio, esquecerFalhasDaConversa, esquecerFalhasDeEnvio, unidadeTemCanalDeEnvio, INTENCAO_DA_REABERTURA, MAX_FALHAS_POR_CONVERSA, reabrirContato, reativacaoPermitida, type DepsDaReabertura } from './reactivation-worker.js';
import { motivoQueBarraAReativacao } from './follow-up-worker.js';
import { MOTIVO_OPT_OUT_NO_CARTAO, MOTIVO_PEDIU_PARA_SAIR, vereditoNaHoraDoEnvio, type EstadoNaHoraDoEnvio } from './follow-up-trava-final.js';

const MANDAR = { decisao: { tipo: 'mandar', motivo: 'ok' }, aplicar: { tipo: 'mandar', motivo: 'ok' } } as const;

/** deps que anotam a ordem das chamadas; cada teste troca só o que quer provar */
function montar(over: Partial<DepsDaReabertura> = {}) {
  const chamadas: string[] = [];
  const deps: DepsDaReabertura = {
    textosDoPaciente: async () => ['Oi, quero marcar a consulta'],
    cartaoNaoContatar: false,
    motivoDeParada: null,
    escrever: async () => {
      chamadas.push('escrever');
      return 'Oi Maria, aqui é a Sofia. Quer que eu veja as opções?';
    },
    portao: async () => {
      chamadas.push('portao');
      return MANDAR;
    },
    veredito: async () => {
      chamadas.push('veredito');
      return { tipo: 'mandar' };
    },
    despausar: async () => {
      chamadas.push('despausar');
    },
    repausar: async () => {
      chamadas.push('repausar');
    },
    enviar: async () => {
      chamadas.push('enviar');
      return 'entregue';
    },
    agora: () => new Date('2026-12-24T14:00:00Z'),
    ...over,
  };
  return { deps, chamadas };
}

test('tudo limpo: escreve, passa nos dois portões e SÓ DEPOIS tira a pausa e envia', async () => {
  const { deps, chamadas } = montar();
  const r = await reabrirContato(deps);
  assert.equal(r.tipo, 'enviada');
  assert.deepEqual(chamadas, ['escrever', 'portao', 'veredito', 'despausar', 'enviar']);
});

test('SAIR em qualquer fala: nada é escrito, a pausa NÃO é tirada, nada é enviado', async () => {
  for (const falas of [['Não quero receber'], ['Bom dia', 'SAIR'], ['quero me descadastrar', 'oi']]) {
    const { deps, chamadas } = montar({ textosDoPaciente: async () => falas });
    assert.deepEqual(await reabrirContato(deps), { tipo: 'parada', motivo: MOTIVO_PEDIU_PARA_SAIR, quando: 'decisao' });
    assert.deepEqual(chamadas, []);
  }
});

test('opt-out no cartão: nada é escrito, a pausa NÃO é tirada, nada é enviado', async () => {
  const { deps, chamadas } = montar({ cartaoNaoContatar: true });
  assert.deepEqual(await reabrirContato(deps), { tipo: 'parada', motivo: MOTIVO_OPT_OUT_NO_CARTAO, quando: 'decisao' });
  assert.deepEqual(chamadas, []);
});

test('conversa com motivo de parada (irritação, consulta marcada, equipe assumiu…): nem chama o modelo, nem mexe na pausa', async () => {
  for (const motivo of ['paciente pediu para parar', 'consulta marcada', 'equipe assumiu a conversa (rota oficial)', 'motivo de perda não recebe follow-up']) {
    const { deps, chamadas } = montar({ motivoDeParada: motivo });
    const r = await reabrirContato(deps);
    assert.equal(r.tipo, 'encerrada', motivo);
    assert.deepEqual(chamadas, [], motivo);
  }
});

test('quais motivos de parada barram a reativação: decisão sobre o paciente barra; estado da escada não', () => {
  // decisão sobre o paciente (nunca limpa): barra
  for (const m of [MOTIVO_PEDIU_PARA_SAIR, MOTIVO_OPT_OUT_NO_CARTAO, 'paciente pediu para parar', 'paciente: já é paciente', 'motivo de perda não recebe follow-up']) {
    assert.equal(motivoQueBarraAReativacao(m), m, m);
  }
  // o que a ESCADA grava sobre si mesma: o paciente que terminou a escada, voltou e foi para a equipe PODE ser reativado
  for (const m of ['escada concluída', 'janela de 24h do WhatsApp fechou', 'consulta marcada', 'equipe assumiu a conversa (rota oficial)', 'última mensagem não entregue (rota oficial)', 'paciente respondeu por fora (rota oficial)']) {
    assert.equal(motivoQueBarraAReativacao(m), null, m);
  }
  assert.equal(motivoQueBarraAReativacao(null), null);
});

test('o envio falhou depois de tirar a pausa: a pausa volta e o erro sobe (não fica Sofia solta e muda)', async () => {
  const { deps, chamadas } = montar({
    enviar: async () => {
      chamadas.push('enviar');
      throw new Error('janela fechada');
    },
  });
  await assert.rejects(reabrirContato(deps), /janela fechada/);
  assert.deepEqual(chamadas, ['escrever', 'portao', 'veredito', 'despausar', 'enviar', 'repausar']);
});

test('o Kommo não tem canal (só grava NOTA no cartão): a pausa volta e a reabertura ACABA — não vira laço de 5 em 5 minutos', async () => {
  const { deps, chamadas } = montar({
    enviar: async () => {
      chamadas.push('enviar');
      return 'sem_canal';
    },
  });
  assert.deepEqual(await reabrirContato(deps), { tipo: 'sem_canal' });
  assert.deepEqual(chamadas, ['escrever', 'portao', 'veredito', 'despausar', 'enviar', 'repausar']);
});

test('quem recebe `sem_canal` no worker encerra a conversa (handoffAt = null): ela não volta na varredura seguinte', () => {
  const fonte = readFileSync(new URL('./reactivation-worker.ts', import.meta.url), 'utf8');
  assert.match(fonte, /case 'sem_canal':[\s\S]*?await encerrar\(conv\.id\);\s+continue;/);
  // canal configurado que falhou na hora NÃO é «sem canal»: lança (a pausa volta e a conversa tenta na próxima volta)
  assert.match(fonte, /if \(unidadeTemCanalDeEnvio\(unit\)\) throw new Error\('o canal do Kommo falhou na hora/);
  assert.match(fonte, /return 'sem_canal';/);
});

test('só é «sem canal» de verdade quem não tem salesbot/bypass + campo de resposta configurados', () => {
  assert.equal(unidadeTemCanalDeEnvio({ kommoBypassSalesbot: false, kommoSalesbotId: null, kommoReplyFieldId: null }), false);
  assert.equal(unidadeTemCanalDeEnvio({ kommoBypassSalesbot: false, kommoSalesbotId: 123, kommoReplyFieldId: null }), false, 'salesbot sem campo de resposta');
  assert.equal(unidadeTemCanalDeEnvio({ kommoBypassSalesbot: false, kommoSalesbotId: null, kommoReplyFieldId: 9 }), false, 'campo sem salesbot nem bypass');
  assert.equal(unidadeTemCanalDeEnvio({ kommoBypassSalesbot: true, kommoSalesbotId: null, kommoReplyFieldId: 9 }), true);
  assert.equal(unidadeTemCanalDeEnvio({ kommoBypassSalesbot: false, kommoSalesbotId: 123, kommoReplyFieldId: 9 }), true);
});

test('falha de envio repetida: depois de 3 na mesma conversa o worker desiste dela (contador)', () => {
  esquecerFalhasDeEnvio();
  assert.equal(MAX_FALHAS_POR_CONVERSA, 3);
  assert.equal(anotarFalhaDeEnvio('c1'), 1);
  assert.equal(anotarFalhaDeEnvio('c1'), 2);
  assert.equal(anotarFalhaDeEnvio('c2'), 1);
  assert.equal(anotarFalhaDeEnvio('c1'), 3);
  // volta sem exceção: zera; falha antiga (mais de 30 min) recomeça a conta — três falhas espalhadas ao longo do dia não encerram
  esquecerFalhasDaConversa('c1');
  assert.equal(anotarFalhaDeEnvio('c1', 0), 1);
  assert.equal(anotarFalhaDeEnvio('c1', 5 * 60_000), 2);
  assert.equal(anotarFalhaDeEnvio('c1', 3 * 3600_000), 1, 'falha de 3 h depois recomeça');
  esquecerFalhasDeEnvio();
  const fonte = readFileSync(new URL('./reactivation-worker.ts', import.meta.url), 'utf8');
  assert.match(fonte, /anotarFalhaDeEnvio\(conv\.id\) >= MAX_FALHAS_POR_CONVERSA\) \{[\s\S]*?await encerrar\(conv\.id\);/);
  assert.match(fonte, /esquecerFalhasDaConversa\(conv\.id\);/);
});

test('a unidade é relida antes de CADA conversa: desligar a reativação ou pausar a unidade no meio da varredura vale na hora', () => {
  const base = { reactivationEnabled: true, pausaDesde: null, pausaAte: null };
  assert.equal(reativacaoPermitida(base), true);
  assert.equal(reativacaoPermitida({ ...base, reactivationEnabled: false }), false);
  const daquiUmaHora = new Date(Date.now() + 3600_000);
  assert.equal(reativacaoPermitida({ ...base, pausaAte: daquiUmaHora }), false, 'unidade pausada no meio da varredura');
  const fonte = readFileSync(new URL('./reactivation-worker.ts', import.meta.url), 'utf8');
  assert.match(fonte, /for \(const conv of candidatas\) \{[\s\S]*?prisma\.unit\.findUnique\(\{ where: \{ id: unit\.id \} \}\)[\s\S]*?reativacaoPermitida\(unitAgora\)[\s\S]*?return;[\s\S]*?unit = unitAgora;/);
});

test('a intenção da reabertura não manda a IA falar em «encaixe»/«vaga» (o portão ligado em Araguaína recusa como promessa de vaga)', () => {
  assert.doesNotMatch(INTENCAO_DA_REABERTURA, /encaix|vaga|surgiu|consegui/i);
  assert.match(INTENCAO_DA_REABERTURA, /conduza pro agendamento/);
});

test('a IA não escreveu: segura, sem mexer na pausa', async () => {
  const { deps, chamadas } = montar({ escrever: async () => null });
  assert.equal((await reabrirContato(deps)).tipo, 'segurada');
  assert.deepEqual(chamadas, []);
});

test('portão follow-up-um-cerebro recusa (1ª vez): segura para reescrever; a pausa fica', async () => {
  const { deps, chamadas } = montar({
    portao: async () => ({ decisao: { tipo: 'calar', motivo: 'hora-errada', tentarDeNovo: true }, aplicar: { tipo: 'calar', motivo: 'hora-errada', tentarDeNovo: true } }),
  });
  assert.equal((await reabrirContato(deps)).tipo, 'segurada');
  assert.ok(!chamadas.includes('despausar') && !chamadas.includes('enviar'));
});

test('portão recusa pela 2ª vez: encerra a reabertura; a pausa fica', async () => {
  const { deps, chamadas } = montar({
    portao: async () => ({ decisao: { tipo: 'calar', motivo: 'data-errada', tentarDeNovo: false }, aplicar: { tipo: 'calar', motivo: 'data-errada', tentarDeNovo: false } }),
  });
  assert.equal((await reabrirContato(deps)).tipo, 'encerrada');
  assert.ok(!chamadas.includes('despausar') && !chamadas.includes('enviar'));
});

test('portão só no papel: a decisão é registrada pelo portão e o envio não muda (aplicar = mandar)', async () => {
  const { deps, chamadas } = montar({
    portao: async () => ({ decisao: { tipo: 'calar', motivo: 'hora-errada', tentarDeNovo: true }, aplicar: { tipo: 'mandar', motivo: 'só no papel: o envio não muda' } }),
  });
  assert.equal((await reabrirContato(deps)).tipo, 'enviada');
  assert.ok(chamadas.includes('enviar'));
});

test('último portão manda parar (o paciente pediu para sair enquanto a IA escrevia): para de vez, a pausa fica', async () => {
  const { deps, chamadas } = montar({ veredito: async () => ({ tipo: 'parar', motivo: MOTIVO_PEDIU_PARA_SAIR }) });
  assert.deepEqual(await reabrirContato(deps), { tipo: 'parada', motivo: MOTIVO_PEDIU_PARA_SAIR, quando: 'envio' });
  assert.ok(!chamadas.includes('despausar') && !chamadas.includes('enviar'));
});

test('último portão manda esperar (chegou mensagem nova / pausa com data): não envia e a pausa fica', async () => {
  const { deps, chamadas } = montar({ veredito: async () => ({ tipo: 'esperar', motivo: 'chegou mensagem nova enquanto a IA escrevia', devolverPasso: true }) });
  assert.equal((await reabrirContato(deps)).tipo, 'segurada');
  assert.ok(!chamadas.includes('despausar') && !chamadas.includes('enviar'));
});

test('o worker só mexe na pausa dentro de `despausar` e `repausar` (as únicas chamadas de setLeadFieldFlag), e usa o portão da régua', () => {
  const fonte = readFileSync(new URL('./reactivation-worker.ts', import.meta.url), 'utf8');
  assert.equal((fonte.match(/setLeadFieldFlag/g) ?? []).length, 2);
  assert.match(fonte, /despausar: async \(\) => \{[\s\S]*?setLeadFieldFlag\(leadId, unit\.kommoPausedFieldId, false\)[\s\S]*?\},\s+repausar:/);
  assert.match(fonte, /repausar: async \(\) => \{[\s\S]*?setLeadFieldFlag\(leadId, unit\.kommoPausedFieldId, true\)[\s\S]*?\},\s+enviar:/);
  assert.match(fonte, /r\.via !== 'lead_note'/);
  assert.match(fonte, /motivoParaEvitar\(unit\.slug, conv\.id,/);
  assert.match(fonte, /vereditoAgora\(/);
  assert.match(fonte, /passarPeloPortaoDoDegrau\(/);
});

// ── o último portão com o ajuste da reativação ──────────────────────────────────────────────────────────────────────

const RESERVA = new Date('2026-12-24T14:00:00Z');
const limpo = (o: Partial<EstadoNaHoraDoEnvio> = {}): EstadoNaHoraDoEnvio => ({
  conversa: { followUpStoppedReason: null, followUpStep: 0 },
  passoReservado: 0,
  // o caso comum da reativação: o handoff veio logo depois da fala do PACIENTE
  ultima: { role: 'user', createdAt: new Date('2026-12-24T12:00:00Z') },
  reservadoEm: RESERVA,
  textosDoPaciente: ['Quero marcar a consulta'],
  unidade: { followUpEnabled: true, emPausa: false },
  cartao: { pausada: false, naoContatar: false },
  reativacao: true,
  ...o,
});

test('portão final, reativação: última fala do paciente NÃO bloqueia (na régua, sim)', () => {
  assert.deepEqual(vereditoNaHoraDoEnvio(limpo()), { tipo: 'mandar' });
  assert.equal(vereditoNaHoraDoEnvio(limpo({ reativacao: false })).tipo, 'esperar');
});

test('portão final, reativação: mensagem que chegou DURANTE a escrita ainda segura o envio', () => {
  const v = vereditoNaHoraDoEnvio(limpo({ ultima: { role: 'user', createdAt: new Date('2026-12-24T14:00:05Z') } }));
  assert.equal(v.tipo, 'esperar');
});

test('portão final, reativação: SAIR e opt-out param de vez; motivo de parada da conversa segura igual à régua', () => {
  assert.deepEqual(vereditoNaHoraDoEnvio(limpo({ textosDoPaciente: ['SAIR'] })), { tipo: 'parar', motivo: MOTIVO_PEDIU_PARA_SAIR });
  assert.deepEqual(vereditoNaHoraDoEnvio(limpo({ cartao: { pausada: false, naoContatar: true } })), { tipo: 'parar', motivo: MOTIVO_OPT_OUT_NO_CARTAO });
  for (const motivo of ['paciente pediu para parar', 'consulta marcada', 'motivo de perda não recebe follow-up']) {
    assert.equal(vereditoNaHoraDoEnvio(limpo({ conversa: { followUpStoppedReason: motivo, followUpStep: 0 } })).tipo, 'esperar', motivo);
  }
});

test('portão final, reativação: cartão ilegível, pausa com data e unidade em pausa seguram', () => {
  assert.equal(vereditoNaHoraDoEnvio(limpo({ cartao: null })).tipo, 'esperar');
  assert.equal(vereditoNaHoraDoEnvio(limpo({ cartao: { pausada: true, naoContatar: false } })).tipo, 'esperar');
  assert.equal(vereditoNaHoraDoEnvio(limpo({ unidade: { followUpEnabled: true, emPausa: true } })).tipo, 'esperar');
});
