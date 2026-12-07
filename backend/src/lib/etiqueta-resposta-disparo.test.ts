/**
 * Etiqueta da resposta ao disparo (Magalhães). Sem banco e sem Kommo: as dependências são trocadas e as falas são as reais das ondas.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { _semearParaTeste, type Estado } from './automacoes-estado.js';
import { automacaoPorId, verificarCatalogo } from './automacoes.js';
import type { Simulacao } from './so-no-papel.js';
import {
  ID_ETIQUETA_RESPOSTA_DISPARO,
  REGRAS_DE_RESPOSTA,
  aplicarEtiquetaDeResposta,
  estadoDaEtiquetaDeResposta,
  HORAS_DA_AUTOMATICA,
  type DepsDaResposta,
  type Destinatario,
} from './etiqueta-resposta-disparo.js';

const SEM_KOMMO = { kommoSubdomain: null, kommoAccessToken: null, kommoSalesbotId: null, kommoReplyFieldId: null, kommoBypassSalesbot: false, kommoSalesbotExecuteEnabled: false };
const MAG = { id: 'u-mag', slug: 'magalhaes-advocacia', ...SEM_KOMMO };
const AGORA = new Date('2026-12-07T15:00:00Z');
const LEAD_DA_CONVERSA = 27_386_002;
const LEAD_DA_LISTA = 8_924_334;
const AUTOMATICA = '‎Climed agradece o seu contato, como podemos ajudar?';

beforeEach(() => _semearParaTeste([]));

interface Cenario {
  estado?: Estado;
  destinatario?: Destinatario | null;
  telefone?: string | null;
  /** etiquetas que cada cartão já tem */
  tags?: Record<number, string[]>;
  falhaNoKommo?: boolean;
  /** só a leitura deste cartão falha (apagado, mesclado ou de outra conta: 404) */
  falhaNoCartao?: number;
  /** etiquetas que a CONTA já tem, com a caixa dela (o Kommo ignora o nome com caixa diferente) */
  contaTem?: string[];
  /** há quantas horas o disparo saiu (padrão: 1 h) */
  enviadoHaHoras?: number;
  /** quantas mensagens o paciente escreveu desde o envio, contando a de agora (padrão: 1 = a primeira) */
  mensagensDesdeOEnvio?: number;
  /** o Kommo responde OK ao gravar mas não grava (nome com caixa diferente) */
  kommoIgnoraAGravacao?: boolean;
  /** o Kommo responde OK ao tirar mas não tira */
  kommoIgnoraARemocao?: boolean;
  /** cada chamada ao Kommo demora (ms): faz duas mensagens quase juntas se atropelarem se não houver fila */
  atrasoMs?: number;
}

function montar(c: Cenario = {}) {
  const gravou: Array<{ leadId: number; tag: string }> = [];
  const tirou: Array<{ leadId: number; tag: string }> = [];
  const simulou: Simulacao[] = [];
  const consultas: Array<{ unitId: string; leadId: number; chave: string | null }> = [];
  const deps: DepsDaResposta = {
    estado: () => c.estado ?? 'ligado',
    telefoneDaConversa: async () => (c.telefone === undefined ? '+55 63 99999-1234' : c.telefone),
    destinatarioRecente: async (unitId, leadId, chave) => {
      consultas.push({ unitId, leadId, chave });
      if (c.destinatario === null) return null;
      return { kommoLeadId: LEAD_DA_LISTA, enviadoEm: new Date(AGORA.getTime() - (c.enviadoHaHoras ?? 1) * 3_600_000), ...(c.destinatario ?? {}) };
    },
    mensagensDoPacienteDesde: async () => c.mensagensDesdeOEnvio ?? 1,
    kommo: () => ({
      tagsDoLead: async (id: number) => {
        if (c.atrasoMs) await new Promise((r) => setTimeout(r, c.atrasoMs));
        if (c.falhaNoKommo || c.falhaNoCartao === id) throw new Error('kommo fora');
        // depois de gravar, o cartão mostra o que foi gravado (como o Kommo faz)
        const tiradas = c.kommoIgnoraARemocao ? [] : tirou.filter((t) => t.leadId === id).map((t) => t.tag);
        const base = [...(c.tags?.[id] ?? [])].filter((n) => !tiradas.includes(n));
        return [...base, ...(c.kommoIgnoraAGravacao ? [] : gravou.filter((g) => g.leadId === id).map((g) => g.tag))];
      },
      addTag: async ({ leadId, tag }: { leadId: number; tag?: string }) => {
        if (c.atrasoMs) await new Promise((r) => setTimeout(r, c.atrasoMs));
        gravou.push({ leadId, tag: tag! });
      },
      removeTag: async (leadId: number, tag: string) => {
        tirou.push({ leadId, tag });
      },
      buscarEtiquetas: async (texto: string) => (c.contaTem ?? []).filter((n) => n.toLowerCase().includes(texto.toLowerCase().slice(0, 4))).map((name, i) => ({ id: i + 1, name })),
    }),
    simular: (_u, _a, s) => void simulou.push(s),
  };
  return { deps, gravou, tirou, simulou, consultas };
}

const rodar = (texto: string, deps: DepsDaResposta, unit = MAG) => aplicarEtiquetaDeResposta({ unit, leadId: LEAD_DA_CONVERSA, texto, agora: AGORA }, deps);

test('botão → «Respondeu disparo» no cartão da conversa E no da lista', async () => {
  const { deps, gravou } = montar();
  assert.equal(await rodar('Quero saber mais', deps), 'etiquetou');
  assert.deepEqual(gravou, [
    { leadId: LEAD_DA_CONVERSA, tag: 'Respondeu disparo' },
    { leadId: LEAD_DA_LISTA, tag: 'Respondeu disparo' },
  ]);
});

test('mensagem automática de empresa → «Número errado» nos dois cartões', async () => {
  const { deps, gravou } = montar();
  assert.equal(await rodar(AUTOMATICA, deps), 'etiquetou');
  assert.deepEqual(gravou, [
    { leadId: LEAD_DA_CONVERSA, tag: 'Número errado' },
    { leadId: LEAD_DA_LISTA, tag: 'Número errado' },
  ]);
});

test('o cartão da lista é o mesmo da conversa: uma gravação só', async () => {
  const { deps, gravou } = montar({ destinatario: { kommoLeadId: LEAD_DA_CONVERSA, enviadoEm: new Date(AGORA.getTime() - 3_600_000) } });
  assert.equal(await rodar('Quero saber mais', deps), 'etiquetou');
  assert.equal(gravou.length, 1);
});

test('só em quem recebeu um disparo: conversa avulsa com saudação de empresa não é etiquetada', async () => {
  const { deps, gravou } = montar({ destinatario: null });
  assert.equal(await rodar(AUTOMATICA, deps), 'nao-recebeu');
  assert.equal(await rodar('Quero saber mais', deps), 'nao-recebeu');
  assert.deepEqual(gravou, []);
});

test('o vínculo com o envio usa o cartão E a chave do telefone (a resposta chega em cartão novo)', async () => {
  const { deps, consultas } = montar();
  await rodar('Quero saber mais', deps);
  assert.equal(consultas[0]!.unitId, MAG.id);
  assert.equal(consultas[0]!.leadId, LEAD_DA_CONVERSA);
  assert.match(consultas[0]!.chave ?? '', /\d{8,}/);
  const sem = montar({ telefone: null });
  await rodar('Quero saber mais', sem.deps);
  assert.equal(sem.consultas[0]!.chave, null, 'sem telefone, só o cartão');
});

test('fala de gente, botão que recusa e mensagem que não é resposta: nenhuma consulta, nenhuma gravação', async () => {
  const { deps, gravou, consultas } = montar();
  for (const t of ['Boa tarde', 'Quem é', 'Não é comigo', 'Agora não', 'Sair', 'Olá, vim pelo site e gostaria de mais informações.']) {
    assert.equal(await rodar(t, deps), 'nao-e-resposta', t);
  }
  assert.deepEqual([gravou, consultas], [[], []]);
});

test('quem já tem «Respondeu disparo» nunca vira «Número errado» (é gente)', async () => {
  const { deps, gravou } = montar({ tags: { [LEAD_DA_LISTA]: ['Respondeu disparo'] } });
  assert.equal(await rodar(AUTOMATICA, deps), 'conflito');
  assert.deepEqual(gravou, []);
});

test('já tem a etiqueta: não grava de novo; só falta num dos cartões: grava nele', async () => {
  const tudo = montar({ tags: { [LEAD_DA_CONVERSA]: ['Número errado'], [LEAD_DA_LISTA]: ['Número errado'] } });
  assert.equal(await rodar(AUTOMATICA, tudo.deps), 'ja-tem');
  assert.deepEqual(tudo.gravou, []);
  const metade = montar({ tags: { [LEAD_DA_CONVERSA]: ['Número errado'] } });
  assert.equal(await rodar(AUTOMATICA, metade.deps), 'etiquetou');
  assert.deepEqual(metade.gravou, [{ leadId: LEAD_DA_LISTA, tag: 'Número errado' }]);
});

test('a conta já tem «número errado» em minúscula: grava com o nome DELA (o Kommo ignora, com 200, o nome com outra caixa)', async () => {
  const { deps, gravou } = montar({ contaTem: ['número errado'] });
  assert.equal(await rodar(AUTOMATICA, deps), 'etiquetou');
  assert.deepEqual(gravou.map((g) => g.tag), ['número errado', 'número errado']);
  // e quem já tem a etiqueta com a caixa da conta não é gravado de novo
  const jaTem = montar({ contaTem: ['número errado'], tags: { [LEAD_DA_CONVERSA]: ['número errado'], [LEAD_DA_LISTA]: ['número errado'] } });
  assert.equal(await rodar(AUTOMATICA, jaTem.deps), 'ja-tem');
  assert.deepEqual(jaTem.gravou, []);
  // «Respondeu disparo» em outra caixa também segura o «Número errado»
  const conflito = montar({ contaTem: ['número errado'], tags: { [LEAD_DA_LISTA]: ['respondeu DISPARO'] } });
  assert.equal(await rodar(AUTOMATICA, conflito.deps), 'conflito');
});

test('só no papel: decide e anota na tela, não grava no Kommo', async () => {
  const { deps, gravou, simulou } = montar({ estado: 'seco' });
  assert.equal(await rodar('Quero saber mais', deps), 'seco');
  assert.deepEqual(gravou, []);
  assert.deepEqual(
    simulou.map((s) => [s.leadId, s.acao, s.alvo]),
    [
      [LEAD_DA_CONVERSA, 'etiquetaria', 'Respondeu disparo'],
      [LEAD_DA_LISTA, 'etiquetaria', 'Respondeu disparo'],
    ],
  );
  assert.ok(simulou.every((s) => !JSON.stringify(s).includes('Quero saber mais')), 'o texto da pessoa não vai para a tela');
});

test('desligada ou unidade sem regra: nada acontece, nem consulta', async () => {
  const off = montar({ estado: 'desligado' });
  assert.equal(await rodar('Quero saber mais', off.deps), 'desligada');
  assert.deepEqual([off.gravou, off.consultas], [[], []]);
  const outra = montar();
  assert.equal(await rodar('Quero saber mais', outra.deps, { id: 'u-x', slug: 'doutor-hernia-canaa', ...SEM_KOMMO }), 'sem-regra');
  assert.deepEqual([outra.gravou, outra.consultas], [[], []]);
});

test('cartão inválido é ignorado; falha do Kommo nunca lança', async () => {
  const { deps } = montar();
  assert.equal(await aplicarEtiquetaDeResposta({ unit: MAG, leadId: 0, texto: 'Quero saber mais' }, deps), 'ignorada');
  const falha = montar({ falhaNoKommo: true });
  assert.equal(await rodar('Quero saber mais', falha.deps), 'erro');
  assert.deepEqual(falha.gravou, []);
});

test('catálogo: nasce desligada, tem modo seco, exige seco antes e só a Magalhães tem regra', () => {
  assert.deepEqual(verificarCatalogo(), []);
  const a = automacaoPorId(ID_ETIQUETA_RESPOSTA_DISPARO)!;
  assert.equal(a.chave, 'ETIQUETA_RESPOSTA_DISPARO_SLUGS');
  assert.deepEqual([a.temSeco, a.exigeSecoAntes, a.quandoVazio], [true, true, 'desligado']);
  assert.deepEqual(Object.keys(REGRAS_DE_RESPOSTA), ['magalhaes-advocacia']);
  assert.equal(estadoDaEtiquetaDeResposta('magalhaes-advocacia', undefined), 'desligado');
  assert.equal(estadoDaEtiquetaDeResposta('magalhaes-advocacia', 'magalhaes-advocacia'), 'ligado');
});

test('«Número errado» só na primeira mensagem depois do envio ou nas primeiras horas: semanas depois, no meio da conversa, não', async () => {
  const cedo = montar({ enviadoHaHoras: HORAS_DA_AUTOMATICA - 1, mensagensDesdeOEnvio: 4 });
  assert.equal(await rodar(AUTOMATICA, cedo.deps), 'etiquetou', 'dentro das primeiras horas vale mesmo que não seja a primeira');
  const primeira = montar({ enviadoHaHoras: 24 * 5, mensagensDesdeOEnvio: 1 });
  assert.equal(await rodar(AUTOMATICA, primeira.deps), 'etiquetou', 'é a primeira mensagem depois do envio');
  const tarde = montar({ enviadoHaHoras: 24 * 5, mensagensDesdeOEnvio: 3 });
  assert.equal(await rodar(AUTOMATICA, tarde.deps), 'tarde-demais');
  assert.deepEqual(tarde.gravou, []);
  // o botão não tem essa trava: tocar no botão dias depois é resposta de verdade
  const botao = montar({ enviadoHaHoras: 24 * 5, mensagensDesdeOEnvio: 3 });
  assert.equal(await rodar('Quero saber mais', botao.deps), 'etiquetou');
});

test('o que vence: clique no botão = é gente, em QUALQUER ordem', async () => {
  // saudação automática DEPOIS do clique: não põe «Número errado»
  const clicouAntes = montar({ tags: { [LEAD_DA_CONVERSA]: ['Respondeu disparo'] } });
  assert.equal(await rodar(AUTOMATICA, clicouAntes.deps), 'conflito');
  assert.deepEqual([clicouAntes.gravou, clicouAntes.tirou], [[], []]);
  // clique DEPOIS da saudação: põe «Respondeu disparo» e TIRA o «Número errado» dos dois cartões (pelo nome que o cartão tem)
  const clicouDepois = montar({ contaTem: ['número errado'], tags: { [LEAD_DA_CONVERSA]: ['número errado'], [LEAD_DA_LISTA]: ['número errado'] } });
  assert.equal(await rodar('Quero saber mais', clicouDepois.deps), 'etiquetou');
  assert.deepEqual(clicouDepois.gravou.map((g) => [g.leadId, g.tag]), [[LEAD_DA_CONVERSA, 'Respondeu disparo'], [LEAD_DA_LISTA, 'Respondeu disparo']]);
  assert.deepEqual(clicouDepois.tirou.map((g) => [g.leadId, g.tag]), [[LEAD_DA_CONVERSA, 'número errado'], [LEAD_DA_LISTA, 'número errado']]);
  // quem já tem «Respondeu disparo» e «Número errado»: só tira o errado
  const sobrou = montar({ tags: { [LEAD_DA_CONVERSA]: ['Respondeu disparo', 'Número errado'], [LEAD_DA_LISTA]: ['Respondeu disparo'] } });
  assert.equal(await rodar('Quero saber mais', sobrou.deps), 'etiquetou');
  assert.deepEqual([sobrou.gravou, sobrou.tirou.map((t) => t.leadId)], [[], [LEAD_DA_CONVERSA]]);
});

test('só no papel: o que tiraria também é só anotado, nada vai ao Kommo', async () => {
  const { deps, gravou, tirou, simulou } = montar({ estado: 'seco', tags: { [LEAD_DA_CONVERSA]: ['Número errado'] } });
  assert.equal(await rodar('Quero saber mais', deps), 'seco');
  assert.deepEqual([gravou, tirou], [[], []]);
  assert.ok(simulou.some((s) => s.acao === 'etiquetaria' && s.alvo === 'sem Número errado' && /TIRARIA/.test(s.motivo ?? '')));
});

test('o Kommo responde OK mas a etiqueta não está no cartão: o resultado é ERRO, nunca «etiquetou»', async () => {
  const { deps, gravou } = montar({ kommoIgnoraAGravacao: true });
  assert.equal(await rodar(AUTOMATICA, deps), 'erro');
  assert.ok(gravou.length > 0, 'tentou gravar');
  const botao = montar({ kommoIgnoraAGravacao: true });
  assert.equal(await rodar('Quero saber mais', botao.deps), 'erro');
  // tirar o «Número errado» e o Kommo não tirar: também erro
  const naoTirou = montar({ kommoIgnoraARemocao: true, tags: { [LEAD_DA_LISTA]: ['Número errado'] } });
  assert.equal(await rodar('Quero saber mais', naoTirou.deps), 'erro');
});

test('saudação e clique quase juntos (webhooks separados): o cartão NUNCA fica com as duas etiquetas, em qualquer ordem de chegada', async () => {
  for (const ordem of ['saudacao-primeiro', 'clique-primeiro'] as const) {
    const { deps, gravou, tirou } = montar({ atrasoMs: 5, contaTem: ['número errado'] });
    const chamadas = ordem === 'saudacao-primeiro' ? [AUTOMATICA, 'Quero saber mais'] : ['Quero saber mais', AUTOMATICA];
    await Promise.all(chamadas.map((t) => rodar(t, deps)));
    // estado final de cada cartão = o que foi gravado menos o que foi tirado
    for (const id of [LEAD_DA_CONVERSA, LEAD_DA_LISTA]) {
      const final = gravou.filter((g) => g.leadId === id).map((g) => g.tag);
      for (const t of tirou.filter((x) => x.leadId === id)) final.splice(final.indexOf(t.tag), 1);
      assert.ok(!(final.includes('Respondeu disparo') && final.includes('número errado')), `${ordem}: cartão ${id} ficou com as duas: ${final.join(' + ')}`);
      assert.ok(final.includes('Respondeu disparo'), `${ordem}: o clique vence`);
    }
  }
});

test('uma falha não trava a fila da conversa: a mensagem seguinte é tratada', async () => {
  const quebra = montar({ falhaNoKommo: true });
  assert.equal(await rodar('Quero saber mais', quebra.deps), 'erro');
  const ok = { ...montar(), deps: quebra.deps };
  assert.equal(await rodar('Boa tarde', ok.deps), 'nao-e-resposta');
});

test('o cartão da lista foi apagado ou mesclado (404): o cartão da conversa recebe a etiqueta mesmo assim, e o resultado é ERRO (visível)', async () => {
  const { deps, gravou } = montar({ falhaNoCartao: LEAD_DA_LISTA });
  assert.equal(await rodar('Quero saber mais', deps), 'erro');
  assert.deepEqual(gravou, [{ leadId: LEAD_DA_CONVERSA, tag: 'Respondeu disparo' }]);
});
