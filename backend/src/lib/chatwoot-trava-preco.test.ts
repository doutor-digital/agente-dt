/**
 * A trava do VALOR DA CONSULTA na Sofia do CRM (`preco-depois-da-dor`, regra da Suzanne, 18/12/2026) — a mesma decisão do Kommo, no laço do CRM.
 *
 * Provado aqui, com o laço de verdade (`rodarLacoDoModelo`) e um modelo de mentira (nomes e telefones inventados):
 *  - o caso `dor-depois-preco`: contou a hérnia, perguntou «Quanto é a consulta?» e o modelo respondeu «Só me conta antes…» → o modelo é chamado DE NOVO com a instrução e a resposta sai com o valor;
 *  - de cara (1ª pergunta, sem dor): a resposta sai como veio, sem 2ª chamada;
 *  - 2ª pergunta, recusa de contar e `queixa` do cartão (dado estruturado) também disparam;
 *  - valor do TRATAMENTO nunca dispara;
 *  - a refeita TAMBÉM sem o valor: sai a resposta original, UMA volta só, o passo diz «refeita sem o valor»;
 *  - desligada = o laço nem recebe o gancho; «só no papel» = nada muda e fica uma linha («mandaria») + o passo SECO.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import type { Unit } from '@prisma/client';
import { carimboDaConsulta } from '../agent/horario-oferecido.js';
import { rodarLacoDoModelo } from '../agent/laco-do-modelo.js';
import type { Estado } from './automacoes-estado.js';
import { criarTravaDoValor, ferramentaDoValor, FERRAMENTA_DO_VALOR, type PedidoDaTravaDoValor } from './chatwoot-trava-preco.js';
import { comporTravas } from './chatwoot-sofia-conduta.js';
import { leadDaConversaChatwoot } from './chatwoot-lead.js';

const CONVERSA = 7788;
// quarta-feira, 09/12/2026, 10:00 em Belém (UTC−3)
const AGORA = new Date('2026-12-09T13:00:00Z');
const unidade = (over: Record<string, unknown> = {}): Unit =>
  ({
    id: 'u-parau',
    slug: 'doutor-hernia-parauapebas',
    name: 'Doutor Hérnia Parauapebas',
    sourceProdutos: 'Consulta com o especialista: R$ 350 no dia ou R$ 250 antecipado no Pix. Atendimento particular.',
    systemPrompt: '',
    ...over,
  }) as unknown as Unit;

type Fala = { role: 'user' | 'assistant'; content: string };
const DOR_E_PRECO: Fala[] = [
  { role: 'user', content: 'Oi, bom dia' },
  { role: 'assistant', content: 'Bom dia! Como posso te ajudar?' },
  { role: 'user', content: 'Olá, tenho hérnia de disco na lombar, dói muito para andar' },
  { role: 'assistant', content: 'Sinto muito! Há quanto tempo você sente isso?' },
  { role: 'user', content: 'Quanto é a consulta?' },
];
const SEM_VALOR = 'Só me conta antes: há quanto tempo você sente essa dor?';
const COM_VALOR = 'A consulta com o nosso especialista é R$ 350 no dia, ou R$ 250 pagando antes no Pix. Quer que eu veja os horários para você?';

interface Passo {
  title: string;
  payload: Record<string, unknown>;
}

/** O laço do CRM com um modelo de mentira que responde o roteiro, e a trava do valor (mais a ferramenta de sistema). */
async function rodar(opts: { foraDoCartao?: boolean; unidadeSemValores?: boolean; falas?: Fala[]; roteiro: Array<string | { chamar: string; args: Record<string, unknown> }>; extras?: Array<{ name: string; invoke: (a: unknown) => Promise<string> }>; agora?: () => Date; estado?: Estado; attrs?: Record<string, unknown>; maxVoltas?: number; continuacao?: boolean; antes?: BaseMessage[] }) {
  const passos: Passo[] = [];
  const simulacoes: Array<{ automacao: string; acao: string; alvo: string }> = [];
  const pedidos: BaseMessage[][] = [];
  const u = opts.unidadeSemValores ? unidade({ sourceProdutos: 'Consulta com o especialista. Valor sob consulta.' }) : unidade();
  const trava = criarTravaDoValor({
    unit: u,
    conversa: CONVERSA,
    falas: opts.falas ?? DOR_E_PRECO,
    attrs: opts.attrs ?? {},
    estado: opts.estado ?? 'ligado',
    continuacao: opts.continuacao,
    foraDoCartao: opts.foraDoCartao,
    agora: opts.agora ?? (() => AGORA),
    registrarPasso: (p) => passos.push({ title: p.title, payload: p.payload }),
    simular: ((_unit: unknown, automacao: string, s: { acao: string; alvo: string }) => simulacoes.push({ automacao, acao: s.acao, alvo: s.alvo })) as never,
  });
  const roteiro = [...opts.roteiro];
  const historico: BaseMessage[] = [...(opts.antes ?? [])];
  const r = await rodarLacoDoModelo({
    historico,
    tools: [...(trava ? [ferramentaDoValor(u)] : []), ...(opts.extras ?? [])] as never,
    maxVoltas: opts.maxVoltas ?? 8,
    invocar: async (h) => {
      pedidos.push([...h]);
      const passo = roteiro.shift() ?? 'fim do roteiro';
      return typeof passo === 'string' ? new AIMessage(passo) : new AIMessage({ content: '', tool_calls: [{ id: `t${pedidos.length}`, name: passo.chamar, args: passo.args, type: 'tool_call' }] });
    },
    travaDaResposta: comporTravas(trava),
  });
  return { r, passos, simulacoes, pedidos, trava, historico };
}

test('dor-depois-preco no CRM: contou a hérnia, perguntou o valor, o modelo segurou → volta UMA vez e sai com o valor', async () => {
  const { r, passos, pedidos } = await rodar({ roteiro: [SEM_VALOR, COM_VALOR] });
  assert.equal(r.resposta, COM_VALOR);
  assert.equal(pedidos.length, 2, 'o modelo foi chamado de novo');
  // a 2ª chamada vê a instrução (com a resposta reprovada dentro e o valor da unidade), vinda do resultado da ferramenta de sistema
  const ultimaDoSegundoPedido = pedidos[1]![pedidos[1]!.length - 1]!;
  assert.equal(ultimaDoSegundoPedido.getType(), 'tool');
  const instrucao = String(ultimaDoSegundoPedido.content);
  assert.match(instrucao, /SUA RESPOSTA:/);
  assert.match(instrucao, new RegExp(SEM_VALOR.slice(0, 20)));
  assert.match(instrucao, /R\$ 350 no dia, ou R\$ 250 pagando antes no Pix/);
  assert.match(instrucao, /consultar_horarios/);
  assert.equal(passos.length, 2);
  assert.match(passos[0]!.title, /pedi uma nova versão/);
  assert.match(passos[1]!.title, /refeita com o valor/);
});

test('de cara (1ª pergunta, sem dor): a resposta sai como veio, sem 2ª chamada e sem passo', async () => {
  const { r, passos, pedidos } = await rodar({ falas: [{ role: 'user', content: 'Qual o valor da consulta?' }], roteiro: ['Me conta um pouquinho o que você sente: onde dói?'] });
  assert.equal(r.resposta, 'Me conta um pouquinho o que você sente: onde dói?');
  assert.equal(pedidos.length, 1);
  assert.deepEqual(passos, []);
});

test('2ª pergunta de valor, mesmo sem ter contado a dor, dispara', async () => {
  const falas: Fala[] = [
    { role: 'user', content: 'Qual o valor da consulta?' },
    { role: 'assistant', content: 'Me conta um pouquinho o que você sente?' },
    { role: 'user', content: 'E o valor?' },
  ];
  const { r, pedidos } = await rodar({ falas, roteiro: [SEM_VALOR, COM_VALOR] });
  assert.equal(r.resposta, COM_VALOR);
  assert.equal(pedidos.length, 2);
});

test('a queixa do CARTÃO (atributo `queixa`, estruturado) vale como dor contada', async () => {
  const falas: Fala[] = [{ role: 'user', content: 'Oi' }, { role: 'assistant', content: 'Olá! Como posso ajudar?' }, { role: 'user', content: 'Quanto custa a consulta?' }];
  const { r, pedidos } = await rodar({ falas, attrs: { queixa: 'dor lombar há 2 meses' }, roteiro: [SEM_VALOR, COM_VALOR] });
  assert.equal(r.resposta, COM_VALOR);
  assert.equal(pedidos.length, 2);
  // sem o atributo, a mesma conversa é «de cara»
  const sem = await rodar({ falas, roteiro: [SEM_VALOR] });
  assert.equal(sem.r.resposta, SEM_VALOR);
  assert.equal(sem.pedidos.length, 1);
});

test('pedido de valor do TRATAMENTO não dispara', async () => {
  const falas: Fala[] = [...DOR_E_PRECO.slice(0, 4), { role: 'user', content: 'Quanto custa o tratamento?' }];
  const { r, pedidos, passos } = await rodar({ falas, roteiro: ['O valor do tratamento é definido na consulta, depois que o especialista examina.'] });
  assert.equal(pedidos.length, 1);
  assert.deepEqual(passos, []);
  assert.match(r.resposta, /definido na consulta/);
});

const FRASE_DO_VALOR = 'A consulta com o nosso especialista é R$ 350 no dia, ou R$ 250 pagando antes no Pix.';

test('a refeita TAMBÉM sem o valor: o CÓDIGO põe a frase do valor da unidade antes da original (o caminho seguro); só uma volta extra', async () => {
  const { r, passos, pedidos } = await rodar({ roteiro: [SEM_VALOR, 'Entendi! Pode me contar mais sobre a sua dor?', 'terceira não deveria existir'] });
  assert.equal(pedidos.length, 2, 'não refaz uma 2ª vez');
  assert.equal(r.resposta, `${FRASE_DO_VALOR}\n\n${SEM_VALOR}`, 'a ORIGINAL com a frase das fontes na frente');
  assert.match(passos[passos.length - 1]!.title, /o código pôs a frase do valor/);
});

test('a refeita também sem o valor, em unidade SEM os dois valores nas fontes: sai a original, sem número inventado', async () => {
  const { r, passos } = await rodar({ unidadeSemValores: true, roteiro: [SEM_VALOR, 'Entendi! Pode me contar mais sobre a sua dor?'] });
  assert.equal(r.resposta, SEM_VALOR);
  assert.doesNotMatch(r.resposta, /R\$/);
  assert.match(passos[passos.length - 1]!.title, /as fontes não dão os dois valores/);
});

test('sem voltas sobrando para refazer: o código põe a frase do valor antes da resposta (não precisa de modelo)', async () => {
  const { r, passos, pedidos } = await rodar({ roteiro: [SEM_VALOR], maxVoltas: 2 });
  assert.equal(pedidos.length, 1);
  assert.equal(r.resposta, `${FRASE_DO_VALOR}\n\n${SEM_VALOR}`);
  assert.match(passos[0]!.title, /o código pôs a frase do valor/);
});

test('passou a conversa à equipe no turno (pausar_ia): a regra do valor sai de cena', async () => {
  const antes = [new AIMessage({ content: '', tool_calls: [{ id: 'p1', name: 'pausar_ia', args: { motivo: 'x' }, type: 'tool_call' }] })];
  const { pedidos } = await rodar({ antes, roteiro: [SEM_VALOR] });
  assert.equal(pedidos.length, 1);
});

test('sinal de alerta na rajada de AGORA: não cobra o valor (o passe cuida); uma fala antiga de sinal não desliga a regra para sempre', async () => {
  const comAlerta: Fala[] = [{ role: 'user', content: 'Tenho dor na lombar e perdi a força nas pernas, não consigo segurar o xixi\nQuanto é a consulta?' }];
  const a = await rodar({ falas: comAlerta, roteiro: ['Vou pedir para a equipe te ligar agora.'] });
  assert.equal(a.pedidos.length, 1);
  const antigo: Fala[] = [{ role: 'user', content: 'Oi' }, { role: 'assistant', content: 'Olá!' }, { role: 'user', content: 'Estou com dor na lombar e perdi a força nas pernas' }, { role: 'assistant', content: 'Sinto muito. Vou chamar a equipe.' }, { role: 'user', content: 'Quanto é a consulta?' }];
  const b = await rodar({ falas: antigo, roteiro: [SEM_VALOR, COM_VALOR] });
  assert.equal(b.pedidos.length, 2, 'a regra do valor segue valendo (como no Kommo, que olha só o turno)');
});

test('desligada (o padrão): a trava é nula e o laço nem recebe o gancho', async () => {
  const { r, trava, pedidos } = await rodar({ estado: 'desligado', roteiro: [SEM_VALOR] });
  assert.equal(trava, null);
  assert.equal(r.resposta, SEM_VALOR);
  assert.equal(pedidos.length, 1);
});

test('continuação pedida pelo sistema (régua/cutucada): sem trava', async () => {
  const { trava } = await rodar({ continuacao: true, roteiro: [SEM_VALOR] });
  assert.equal(trava, null);
});

test('«só no papel»: a resposta sai igual, SEM 2ª chamada; fica a linha «mandaria» e o passo SECO', async () => {
  const { r, passos, simulacoes, pedidos } = await rodar({ estado: 'seco', roteiro: [SEM_VALOR, COM_VALOR] });
  assert.equal(r.resposta, SEM_VALOR);
  assert.equal(pedidos.length, 1);
  assert.deepEqual(simulacoes, [{ automacao: 'preco-depois-da-dor', acao: 'mandaria', alvo: 'mensagem' }]);
  assert.match(passos[0]!.title, /SECO/);
});

test('o passo no rastro não leva texto de paciente nem da Sofia (só o motivo, a via e a unidade)', async () => {
  const { passos } = await rodar({ roteiro: [SEM_VALOR, COM_VALOR] });
  for (const p of passos) {
    const json = JSON.stringify(p);
    assert.doesNotMatch(json, /hérnia|disco|lombar|Só me conta/i);
  }
  assert.equal(passos[0]!.payload.motivo, 'contou-a-dor');
  assert.equal(passos[0]!.payload.dorVia, 'conversa');
});

test('a ferramenta de sistema devolve a instrução com o valor DA UNIDADE (das fontes) e com a resposta reprovada dentro', async () => {
  const f = ferramentaDoValor(unidade());
  assert.equal(f.name, FERRAMENTA_DO_VALOR);
  const out = String(await f.invoke({ resposta: 'Me conta antes?', motivo: 'perguntou_de_novo' }));
  assert.match(out, /Me conta antes\?/);
  assert.match(out, /R\$ 350 no dia, ou R\$ 250 pagando antes no Pix/);
  // o motivo vai neutro ao modelo (#870: «2ª vez» ensinava a Sofia a comentar a repetição); a única menção é a da proibição
  assert.match(out, /ele quer saber o valor agora/);
  assert.doesNotMatch(out.split('NÃO comente que o paciente já perguntou')[0]!, /2ª vez|segunda vez/);
  // unidade sem os dois valores nas fontes: nenhum número escrito pelo código
  const semFontes = String(await ferramentaDoValor(unidade({ sourceProdutos: 'Consulta com o especialista. Valor sob consulta.' })).invoke({ resposta: 'x', motivo: 'contou-a-dor' }));
  assert.doesNotMatch(semFontes, /R\$ \d/);
});

test('a linha do «só no papel» usa o lead sintético da conversa (o mesmo das outras automações do CRM)', () => {
  assert.ok(leadDaConversaChatwoot(CONVERSA) > 0);
});

// montar o conjunto de falas não pode mudar as falas de quem chama
test('as falas de quem chama não são alteradas', async () => {
  const falas = DOR_E_PRECO.map((f) => ({ ...f }));
  await rodar({ falas, roteiro: [SEM_VALOR, COM_VALOR] });
  assert.deepEqual(falas, DOR_E_PRECO);
});

test('PedidoDaTravaDoValor aceita só o que o CRM tem à mão', () => {
  const p: PedidoDaTravaDoValor = { unit: unidade(), conversa: 1, falas: [], attrs: {} };
  assert.equal(criarTravaDoValor({ ...p, estado: 'desligado' }), null);
});

// ── achados da revisão (18/12) ────────────────────────────────────────────────────────────────

const agendaDeMentira = { name: 'consultar_horarios', invoke: async () => `Horários CONFIRMADOS com a clínica em quinta-feira, 10/12/2026 (2026-12-10): 08:00, 09:30, 15:00. Ofereça no máximo 2 ou 3 deles. ${carimboDaConsulta('2026-12-09T10:00')}` };

test('a refeita que oferece horário SEM consultar a agenda neste turno não vale (a trava do horário pode estar desligada): sai a original com a frase do valor', async () => {
  const { r, passos } = await rodar({ roteiro: [SEM_VALOR, 'A consulta é R$ 350 no dia, ou R$ 250 antes no Pix. Tenho amanhã às 9h ou às 10h30, qual fica melhor?'] });
  assert.equal(r.resposta, `${FRASE_DO_VALOR}\n\n${SEM_VALOR}`, 'o horário inventado não chega ao paciente: sai a original com a frase do valor');
  assert.doesNotMatch(r.resposta, /9h/);
  assert.match(passos[passos.length - 1]!.title, /o código pôs a frase do valor/);
});

test('a refeita que consultou a agenda e oferece horários da agenda, com o valor, sai', async () => {
  const COM_AGENDA = 'A consulta é R$ 350 no dia, ou R$ 250 pagando antes no Pix. Tenho amanhã às 8h ou às 9h30, qual fica melhor?';
  const { r, passos, pedidos } = await rodar({ roteiro: [SEM_VALOR, { chamar: 'consultar_horarios', args: {} }, COM_AGENDA], extras: [agendaDeMentira] });
  assert.equal(r.resposta, COM_AGENDA);
  assert.equal(pedidos.length, 3);
  assert.match(passos[passos.length - 1]!.title, /refeita com o valor/);
});

test('resposta que só cita o sinal (R$ 50) não é «o valor da consulta»: a trava dispara', async () => {
  const { r, pedidos } = await rodar({ roteiro: ['O sinal para garantir a vaga é R$ 50. Me conta há quanto tempo?', COM_VALOR] });
  assert.equal(r.resposta, COM_VALOR);
  assert.equal(pedidos.length, 2);
});

test('cartão com consulta de pé ou conversa do funil Tratamento: sem trava (o valor não é a pergunta e horário novo seria remarcação)', async () => {
  const { trava, r, pedidos } = await rodar({ foraDoCartao: true, roteiro: [SEM_VALOR] });
  assert.equal(trava, null);
  assert.equal(r.resposta, SEM_VALOR);
  assert.equal(pedidos.length, 1);
});

// ── a garantia DEPOIS do guardrail (revisão do Codex, 18/12) ───────────────────────────────────

test('garantirOValor: o guardrail reescreveu e levou o valor que a trava garantiu → a frase das fontes volta; antes de a trava agir, ou em «só no papel», nada muda', async () => {
  const sem = 'Entendi! Me conta há quanto tempo você sente isso?';
  // a trava ainda não agiu (nenhuma resposta passou por ela): a garantia não mexe
  const virgem = criarTravaDoValor({ unit: unidade(), conversa: CONVERSA, falas: DOR_E_PRECO, attrs: {}, estado: 'ligado', agora: () => AGORA })!;
  assert.equal(virgem.garantirOValor(sem), sem);
  // agiu: a resposta sem valor volta com a frase na frente; com valor fica como está
  const t2 = criarTravaDoValor({ unit: unidade(), conversa: CONVERSA, falas: DOR_E_PRECO, attrs: {}, estado: 'ligado', agora: () => AGORA })!;
  const v = t2({ texto: SEM_VALOR, historico: [new AIMessage(SEM_VALOR)], voltasRestantes: 6 });
  assert.equal(v.acao, 'consultar');
  assert.equal(t2.garantirOValor(sem), `${FRASE_DO_VALOR}\n\n${sem}`);
  assert.equal(t2.garantirOValor(COM_VALOR), COM_VALOR);
  // só no papel: a trava só anota, a garantia não põe frase
  const seco = criarTravaDoValor({ unit: unidade(), conversa: CONVERSA, falas: DOR_E_PRECO, attrs: {}, estado: 'seco', simular: (() => undefined) as never, agora: () => AGORA })!;
  seco({ texto: SEM_VALOR, historico: [new AIMessage(SEM_VALOR)], voltasRestantes: 6 });
  assert.equal(seco.garantirOValor(sem), sem);
});

test('texto pronto do anúncio («Tenho hérnia de disco e gostaria de agendar…») → Sofia cumprimenta → «quanto custa?»: de cara, NÃO dispara; contar a dor DEPOIS da 1ª fala da Sofia dispara', async () => {
  const anuncio: Fala[] = [
    { role: 'user', content: 'Olá! Tenho hérnia de disco e gostaria de agendar uma consulta!' },
    { role: 'assistant', content: 'Olá! Aqui é a Sofia. Como posso te chamar?' },
    { role: 'user', content: 'Quanto custa a consulta?' },
  ];
  const a = await rodar({ falas: anuncio, roteiro: ['Já te explico! Onde dói e há quanto tempo?'] });
  assert.equal(a.pedidos.length, 1);
  assert.deepEqual(a.passos, []);
  const depois: Fala[] = [...anuncio.slice(0, 2), { role: 'user', content: 'Me chamo Maria, sinto dor forte na lombar há 2 anos' }, { role: 'assistant', content: 'Sinto muito, Maria!' }, { role: 'user', content: 'Quanto custa a consulta?' }];
  const b = await rodar({ falas: depois, roteiro: [SEM_VALOR, COM_VALOR] });
  assert.equal(b.pedidos.length, 2);
});

// ── reprovação do sênior (18/12) ──────────────────────────────────────────────────────────────

test('(1) a refeita MARCOU a consulta: a resposta dela («Marquei… quinta 9h») sai como veio, sem valor posto nem volta à original; a garantia do fim também a deixa', async () => {
  const { r, passos, trava } = await rodar({
    falas: [...DOR_E_PRECO.slice(0, 4), { role: 'user', content: 'Quanto é a consulta? Pode marcar quinta às 9h' }],
    roteiro: [SEM_VALOR, { chamar: 'agendar_consulta', args: { horario: '2026-12-10T09:00' } }, 'Pronto! Marquei sua consulta para quinta, 10/12, às 9h. Te espero!'],
    extras: [{ name: 'agendar_consulta', invoke: async () => 'Consulta marcada: quinta 10/12 09:00' }],
  });
  assert.equal(r.resposta, 'Pronto! Marquei sua consulta para quinta, 10/12, às 9h. Te espero!');
  assert.doesNotMatch(r.resposta, /Só me conta antes/);
  assert.match(passos[passos.length - 1]!.title, /usou uma ferramenta que grava/);
  assert.equal(trava!.garantirOValor(r.resposta), r.resposta, 'a garantia depois do guardrail não mexe');
});

test('(1) a refeita PASSOU À EQUIPE (pausar_ia): sai como veio', async () => {
  const { r } = await rodar({
    roteiro: [SEM_VALOR, { chamar: 'pausar_ia', args: { motivo: 'pediu a equipe' } }, 'Vou passar você para a equipe agora, tudo bem?'],
    extras: [{ name: 'pausar_ia', invoke: async () => 'OK — IA pausada' }],
  });
  assert.equal(r.resposta, 'Vou passar você para a equipe agora, tudo bem?');
});

test('(1) a ferramenta de sistema com motivo inválido não escreve «undefined» na instrução', async () => {
  const out = String(await ferramentaDoValor(unidade()).invoke({ resposta: 'x', motivo: 'inventado' }));
  assert.doesNotMatch(out, /undefined/);
  assert.match(out, /ele já contou o que sente/);
});
