/**
 * A conduta da Sofia do CRM (auditoria de 17/12/2026, conta 1): nome inventado, mapa de outra unidade, promessa da equipe sem passar a conversa e comprovante de pagamento.
 * Cada caso nasce de uma conversa real (3083, 3084, 3086) com TEXTO E NOMES FICTÍCIOS: os testes de «antes» mostram o erro com o código de antes, os de «depois» o conserto.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import type { Unit } from '@prisma/client';
import { semVocativoInventado, chaveDeSom, comAGrafiaGravada } from '../agent/vocativo-inventado.js';
import { corrigirLinkDeMapa } from '../agent/link-de-mapa.js';
import { aplicarGuardrail } from '../agent/guardrail.js';
import { montarRede, type LinhaDeUnidade } from '../agent/rede-doutor-hernia.js';
import { rodarLacoDoModelo } from '../agent/laco-do-modelo.js';
import {
  citaAEquipe,
  comporTravas,
  comprovanteNaConversa,
  comprovanteNoUltimoTurno,
  condutaLigada,
  criarTravaDaPromessa,
  FERRAMENTA_DA_CONFERENCIA,
  ferramentaDaConferencia,
  guardaDoNome,
  outrasUnidadesParaMapa,
  passagemObrigatoria,
  regrasDeCondutaNoPreambulo,
  textoDaConferencia,
} from './chatwoot-sofia-conduta.js';
import { falasDaConversa } from './chatwoot-ia.js';
import { escritoDe, marcarEscrito } from './chatwoot-fala-escrita.js';
import { montarFerramentas, passarParaEquipeNoChatwoot, rodarSofiaDoChatwoot, RastroEmMemoria, type ConversaLida, type EstadoDaRodada, type PortaDoChatwoot } from './chatwoot-sofia.js';
import type { TravaDaResposta } from './chatwoot-trava-horario.js';

const unidade = (over: Record<string, unknown> = {}): Unit =>
  ({
    id: 'u-parau',
    slug: 'doutor-hernia-parauapebas',
    name: 'Doutor Hérnia Parauapebas',
    category: 'saude',
    spineEnabled: true,
    spineToken: 'tok',
    spineBookingRequiresPayment: false,
    sourceProdutos: 'Consulta: R$ 350 no dia, ou R$ 250 com pagamento antecipado.',
    systemPrompt: '',
    clinicAddress: 'Rua dos Ipês, 10 — Centro, Cidade A/PA — Mapa: https://maps.app.goo.gl/PROPRIOAAA',
    clinicMapUrl: 'https://www.google.com/maps/search/?api=1&query=Rua+dos+Ipes+10+Cidade+A',
    ...over,
  }) as unknown as Unit;

const lida = (nome = 'Maria', over: Partial<ConversaLida> = {}): ConversaLida => ({ id: 5, nome, telefone: '+5594999990000', attrs: {}, etiquetas: [], grupo: false, interno: false, ...over });

const IMAGEM_COMPROVANTE = '[imagem do cliente]: COMPROVANTE: Valor: R$ 200,00; Data e hora: 16 DEZ 2026; Nome de quem pagou: Fulana de Tal Fictícia.';

// ── 1. o nome ────────────────────────────────────────────────────────────────────────────────────

// o prompt do CRM tem milhares de palavras: «análise», «luz», «lugar»… são começo de nome («Ana», «Lu»)
const PROMPT_LONGO = 'Você é a Sofia, da Doutor Hérnia Parauapebas. Faça a análise da queixa e a anamnese; oriente sobre o lugar da clínica e a luz da sala. Lucro não é o objetivo.';
const msg = (tipo: 'human' | 'tool', content: string) => ({ getType: () => tipo, content });

test('ANTES: o vocativo «Ana» passava porque o prompt tem «análise» (começo de palavra); DEPOIS, com a palavra inteira, ele sai', () => {
  const resposta = 'Sinto muito, Ana... ops, desculpe, ainda não sei seu nome. Sinto muito que a dor atrapalhe até o seu caminhar 🙏';
  const conversa = [msg('human', 'Sim até eu andar dói bem na quela junta perto do quadril')];
  // o comportamento de antes (e o do Kommo, que segue como está): o prompt inteiro vale como fonte, inclusive pelo começo da palavra
  assert.deepEqual(semVocativoInventado(resposta, PROMPT_LONGO, conversa).removidos, []);
  // o do CRM: só a palavra inteira
  const r = semVocativoInventado(resposta, PROMPT_LONGO, conversa, { promptSoComPalavraInteira: true });
  assert.deepEqual(r.removidos, ['Ana']);
  assert.match(r.texto, /^Sinto muito\.\.\. ops/);
  assert.doesNotMatch(r.texto, /Ana/);
});

test('guardaDoNome: o nome que o paciente DISSE, que o cadastro tem ou que a agenda devolveu fica; o diminutivo do que ele disse também', () => {
  const base = { prompt: PROMPT_LONGO, resultadosDasFerramentas: [] as string[] };
  // disse na conversa
  const disse = guardaDoNome({ ...base, resposta: 'Prazer, Luciene! 💙 Me conta onde dói?', falas: [{ role: 'user', content: 'Luciene' }] });
  assert.equal(disse.texto, 'Prazer, Luciene! 💙 Me conta onde dói?');
  assert.equal(disse.removidos, 0);
  // diminutivo do que disse
  assert.equal(guardaDoNome({ ...base, resposta: 'Oi, Lu 😊 Faz tempo já', falas: [{ role: 'user', content: 'Luciana' }] }).removidos, 0);
  // está no cadastro do contato
  assert.equal(guardaDoNome({ ...base, resposta: 'Combinado, Marlene! 😊', falas: [{ role: 'user', content: 'ok' }], nomeDoContato: 'Marlene Souza' }).removidos, 0);
  // a agenda devolveu
  assert.equal(guardaDoNome({ ...base, resposta: 'Perfeito, José! Já vi aqui.', falas: [{ role: 'user', content: 'ok' }], resultadosDasFerramentas: ['Paciente achado: JOSÉ CARLOS DA SILVA'] }).removidos, 0);
  // o contato provisório («.», emoji) não vale como nome
  assert.equal(guardaDoNome({ ...base, resposta: 'Combinado, Marlene! 😊', falas: [{ role: 'user', content: 'ok' }], nomeDoContato: '.' }).removidos, 1);
});

test('guardaDoNome: o nome lido DENTRO de uma imagem (quem pagou no comprovante) não é o que o paciente disse', () => {
  const r = guardaDoNome({
    resposta: 'Obrigada, Fulana! Recebi o comprovante 🙏',
    prompt: PROMPT_LONGO,
    resultadosDasFerramentas: [],
    falas: [{ role: 'user', content: `[anexo]\n${IMAGEM_COMPROVANTE}`, digitado: '[anexo]' }],
  });
  assert.equal(r.removidos, 1);
  assert.equal(r.texto, 'Obrigada! Recebi o comprovante 🙏');
});

test('3084: o áudio foi transcrito «Yara» e o contato é «Iara» — a resposta sai com a grafia do cadastro (e só ela)', () => {
  assert.equal(chaveDeSom('Yara'), chaveDeSom('Iara'));
  assert.notEqual(chaveDeSom('Lia'), chaveDeSom('Lea'));
  const falas = [{ role: 'user', content: 'Oi Boa tarde, tudo bem? Meu nome é Yara, queria saber se é consulta médica.' }];
  marcarEscrito(falas[0]!, ''); // a fala é um ÁUDIO transcrito: o paciente não escreveu nada
  const r = guardaDoNome({ resposta: 'Que bom ter você por aqui, Yara! 😊 Entendi, Yara. Imagino como é difícil ver sua mãe sofrendo.', falas, prompt: PROMPT_LONGO, resultadosDasFerramentas: [], nomeDoContato: 'Iara Luna' });
  assert.equal(r.texto, 'Que bom ter você por aqui, Iara! 😊 Entendi, Iara. Imagino como é difícil ver sua mãe sofrendo.');
  assert.equal(r.respelhados, 2);
  // quem soa diferente não é tocado
  assert.deepEqual(comAGrafiaGravada('Combinado, Ana! A Aline já te chama.', ['Alice Souza']).trocados, []);
  assert.deepEqual(comAGrafiaGravada('Combinado, Thais!', ['Tais Lima']).trocados, ['Thais']);
  // sem cadastro, nada muda
  assert.equal(comAGrafiaGravada('Que bom, Yara!', []).texto, 'Que bom, Yara!');
});

test('revisão: o nome do cadastro NÃO troca o nome da própria IA («Sophia» × «Sofia») nem só a acentuação («Joao» × «João»)', () => {
  const r = guardaDoNome({ resposta: 'Oi, Sophia! Eu sou a Sofia, da Doutor Hérnia 😊', falas: [{ role: 'user', content: 'oi' }], prompt: PROMPT_LONGO, resultadosDasFerramentas: [], nomeDoContato: 'Sophia Alves', nomeDaIa: 'Sofia' });
  assert.equal(r.texto, 'Oi, Sophia! Eu sou a Sofia, da Doutor Hérnia 😊');
  assert.equal(comAGrafiaGravada('Prazer, João! O João já está aí.', ['Joao Pereira']).texto, 'Prazer, João! O João já está aí.');
});

test('revisão: «tomo analgésico» / «fiz uma análise» do paciente não prova o nome «Ana» (só a palavra inteira vale); o diminutivo de nome próprio escrito com maiúscula continua valendo', () => {
  const conversa = [msg('human', 'tomo analgésico e fiz uma análise ontem')];
  assert.deepEqual(semVocativoInventado('Sinto muito, Ana, isso pesa.', '', conversa, { promptSoComPalavraInteira: true }).removidos, ['Ana']);
  assert.deepEqual(semVocativoInventado('Entendo, Lu, isso preocupa.', '', [msg('human', 'moro perto do lugar')], { promptSoComPalavraInteira: true }).removidos, ['Lu']);
  assert.deepEqual(semVocativoInventado('Entendo, Lu, isso preocupa.', '', [msg('human', 'Meu nome é Luciana')], { promptSoComPalavraInteira: true }).removidos, []);
  assert.deepEqual(semVocativoInventado('Entendo, Luciana, isso preocupa.', '', [msg('human', 'luciana')], { promptSoComPalavraInteira: true }).removidos, []);
});

test('revisão: a continuação pedida pelo sistema (não é fala do paciente) não leva a trava da promessa nem a ferramenta da conferência', async () => {
  const vistas: any[] = [];
  await rodarSofiaDoChatwoot(
    { caixa: 2, unit: unidade(), falas: [{ role: 'user', content: 'oi' }], conversa: 5, modo: 'ligado', lida: lida(), chat: chatFalso().chat, continuacao: 'lembre a consulta' },
    { rodarTeste: modeloQueDiz('Oi!', { aoRodar: (o) => vistas.push(o) }) },
  );
  assert.ok(!('travaDaResposta' in vistas[0]));
  assert.ok(!(vistas[0].ferramentas({ onCall: () => undefined, tz: 'America/Belem' }) as DynamicStructuredTool[]).some((t) => t.name === FERRAMENTA_DA_CONFERENCIA));
});

// ── 2. o mapa de outra unidade ───────────────────────────────────────────────────────────────────

const LINHAS: LinhaDeUnidade[] = [
  { id: 'u-parau', slug: 'doutor-hernia-parauapebas', name: 'Doutor Hérnia Parauapebas', kommoSubdomain: null, clinicAddress: 'Rua dos Ipês, 10 — Centro, Cidade A/PA — Mapa: https://maps.app.goo.gl/PROPRIOAAA', clinicMapUrl: 'https://www.google.com/maps/search/?api=1&query=Rua+dos+Ipes+10+Cidade+A', igWhatsappNumber: null, fbWhatsappNumber: null },
  { id: 'u-maraba', slug: 'doutor-hernia-maraba', name: 'Doutor Hérnia Marabá', kommoSubdomain: null, clinicAddress: 'Avenida das Acácias, 183 — Bairro Novo, Marabá/PA (perto da praça). — Mapa: https://maps.app.goo.gl/OUTRABBB', clinicMapUrl: 'https://www.google.com/maps/search/?api=1&query=Avenida+das+Acacias+183+Maraba', igWhatsappNumber: '5594991234567', fbWhatsappNumber: null },
  { id: 'u-canaa', slug: 'doutor-hernia-canaa', name: 'Doutor Hérnia Canaã', kommoSubdomain: null, clinicAddress: 'Rua Mogno, 45 — Nova Canaã, Canaã dos Carajás/PA', clinicMapUrl: null, igWhatsappNumber: null, fbWhatsappNumber: null },
];
const REDE = montarRede(LINHAS);
const OUTRAS = outrasUnidadesParaMapa(REDE, { id: 'u-parau', slug: 'doutor-hernia-parauapebas' });

test('a rede guarda o mapa cadastrado de cada unidade, e «as outras» são as que não são esta (nem a conta que ela divide)', () => {
  assert.equal(REDE.find((r) => r.id === 'u-maraba')?.mapa, LINHAS[1]!.clinicMapUrl);
  assert.equal(OUTRAS.length, 2);
  assert.ok(!OUTRAS.some((o) => o.endereco?.includes('Ipês')));
  // `parauapebas-resgate` divide a conta de `doutor-hernia-parauapebas`: não é «outra unidade»
  assert.equal(outrasUnidadesParaMapa(REDE, { id: 'u-resgate', slug: 'parauapebas-resgate' }).length, 2);
});

const RESPOSTA_DE_MARABA = 'Boa! Marabá é uma ótima opção 😊 A unidade fica na Avenida das Acácias, 183, Bairro Novo, Marabá/PA.\n\nMapa: https://maps.app.goo.gl/OUTRABBB\n\nSe quiser, posso te ajudar com mais alguma informação.';

test('3083 ANTES: o mapa de Marabá virava o de Parauapebas; DEPOIS, o link cadastrado de Marabá passa intacto (e a «correção» não repete o erro)', () => {
  const antes = corrigirLinkDeMapa(RESPOSTA_DE_MARABA, unidade());
  assert.equal(antes.trocou, true, 'o código de antes trocava');
  assert.match(antes.texto, /Rua\+dos\+Ipes/, 'e pôs o mapa de Parauapebas na resposta sobre Marabá');
  const depois = corrigirLinkDeMapa(RESPOSTA_DE_MARABA, unidade(), OUTRAS);
  assert.deepEqual(depois, { texto: RESPOSTA_DE_MARABA, trocou: false });
  // o `clinicMapUrl` de Marabá (a busca por endereço) também é cadastro dela
  const t = 'Mapa: https://www.google.com/maps/search/?api=1&query=Avenida+das+Acacias+183+Maraba';
  assert.equal(corrigirLinkDeMapa(t, unidade(), OUTRAS).trocou, false);
  // o guardrail inteiro, como o CRM o chama
  const g = aplicarGuardrail(RESPOSTA_DE_MARABA, unidade(), { outrasUnidades: OUTRAS });
  assert.ok(!g.triggered.includes('mapa:link_inventado'));
  assert.match(g.text, /OUTRABBB/);
});

test('o link da PRÓPRIA unidade segue passando (inclusive o que vem escrito no endereço dela); o montado pela IA, falando da própria unidade, vira o cadastrado', () => {
  assert.equal(corrigirLinkDeMapa('Mapa: https://maps.app.goo.gl/PROPRIOAAA', unidade(), OUTRAS).trocou, false);
  const inventado = 'Fica na Rua dos Ipês, 10: https://www.google.com/maps/search/?api=1&query=Rua+dos+Ipes+10+Centro+Cidade+A+PA+CEP+68000';
  const r = corrigirLinkDeMapa(inventado, unidade(), OUTRAS);
  assert.equal(r.trocou, true);
  assert.match(r.texto, /query=Rua\+dos\+Ipes\+10\+Cidade\+A$/);
});

test('o link MONTADO pela IA numa resposta que fala do endereço de OUTRA unidade: vira o dela, ou sai (nunca o desta, com o rótulo de outra)', () => {
  const montado = 'A unidade fica na Avenida das Acácias, 183, Marabá/PA.\n\nMapa: https://www.google.com/maps/search/?api=1&query=Avenida+das+Acacias+183+Maraba+PA+CEP';
  const comLink = corrigirLinkDeMapa(montado, unidade(), OUTRAS);
  assert.equal(comLink.trocou, true);
  assert.match(comLink.texto, /https:\/\/maps\.app\.goo\.gl\/OUTRABBB/, 'o pino que está no cadastro de Marabá');
  assert.doesNotMatch(comLink.texto, /Rua\+dos\+Ipes/);
  // Canaã não tem mapa cadastrado: o link sai e o endereço escrito fica, sem o «Mapa:» solto
  const semMapa = corrigirLinkDeMapa('Em Canaã fica na Rua Mogno, 45, Nova Canaã.\n\nMapa: https://www.google.com/maps/search/?api=1&query=Rua+Mogno+45', unidade(), OUTRAS);
  assert.equal(semMapa.trocou, true);
  assert.doesNotMatch(semMapa.texto, /google\.com/);
  assert.doesNotMatch(semMapa.texto, /Mapa:/);
  assert.match(semMapa.texto, /Rua Mogno, 45/);
  // falando das DUAS (não dá para saber de qual é o link montado): o de sempre, o cadastrado desta
  const duas = corrigirLinkDeMapa('Marabá: Avenida das Acácias, 183. Canaã: Rua Mogno, 45. Mapa: https://www.google.com/maps/search/?api=1&query=qualquer', unidade(), OUTRAS);
  assert.match(duas.texto, /Rua\+dos\+Ipes/);
});

test('revisão: o link cadastrado de outra unidade só passa quando a resposta FALA dessa unidade (a rua ou a cidade dela); senão vira o desta', () => {
  // pediu o mapa daqui e o modelo colou o de Marabá sem falar de Marabá
  const colado = 'O mapa da nossa clínica é este: https://maps.app.goo.gl/OUTRABBB';
  const r = corrigirLinkDeMapa(colado, unidade(), OUTRAS);
  assert.equal(r.trocou, true);
  assert.match(r.texto, /Rua\+dos\+Ipes/);
  // a «correção» da 3083 (62124): só a CIDADE está no texto, sem a rua
  const correcao = 'Preciso corrigir o link que te mandei antes. O mapa certo da unidade de Marabá é este: https://maps.app.goo.gl/OUTRABBB 🙏';
  assert.deepEqual(corrigirLinkDeMapa(correcao, unidade(), OUTRAS), { texto: correcao, trocou: false });
  // «Maraba» sem acento e dentro de outra palavra
  assert.equal(corrigirLinkDeMapa('Mapa de Maraba: https://maps.app.goo.gl/OUTRABBB', unidade(), OUTRAS).trocou, false);
  assert.equal(corrigirLinkDeMapa('Mapa do Marabazinho: https://maps.app.goo.gl/OUTRABBB', unidade(), OUTRAS).trocou, true);
});

test('revisão: unidade que divide a EQUIPE do CRM com esta (Caxias e Petrópolis) não é «outra unidade»', () => {
  const rede = montarRede([
    { id: 'u-pet', slug: 'doutor-hernia-petropolis', name: 'Doutor Hérnia Petrópolis', kommoSubdomain: 'doutorherniapetropolis', clinicAddress: 'Rua Dr. Nelson, 100 — Centro, Petrópolis/RJ', clinicMapUrl: null, igWhatsappNumber: null, fbWhatsappNumber: null, crmCompartilhado: null },
    { id: 'u-cax', slug: 'doutor-hernia-caxias', name: 'Doutor Hérnia Caxias', kommoSubdomain: 'doutorherniapetropolis', clinicAddress: 'Avenida Brasil, 500 — Centro, Duque de Caxias/RJ', clinicMapUrl: null, igWhatsappNumber: null, fbWhatsappNumber: null, crmCompartilhado: { contaUnitId: 'u-pet', ativo: true } },
    ...LINHAS,
  ]);
  const deCaxias = outrasUnidadesParaMapa(rede, { id: 'u-cax', slug: 'doutor-hernia-caxias' });
  assert.ok(!deCaxias.some((o) => /Petrópolis/.test(o.cidade ?? '')), 'Petrópolis é a mesma equipe de Caxias');
  assert.ok(deCaxias.some((o) => /Marabá/.test(o.cidade ?? '')));
});

// ── 3 e 4. o comprovante ─────────────────────────────────────────────────────────────────────────

test('comprovanteNoUltimoTurno: só a leitura da imagem (do servidor) conta; o que o paciente digita, uma fala já respondida e o aviso de «não lido» não', () => {
  assert.equal(comprovanteNoUltimoTurno([{ role: 'user', content: `[anexo]\n${IMAGEM_COMPROVANTE}` }]), true);
  assert.equal(comprovanteNoUltimoTurno([{ role: 'user', content: 'oi' }, { role: 'assistant', content: 'Oi!' }, { role: 'user', content: `${IMAGEM_COMPROVANTE}` }]), true);
  // o que ele DIGITA (o servidor tira o colchete da marca): não é leitura
  assert.equal(comprovanteNoUltimoTurno([{ role: 'user', content: '(imagem do cliente]: COMPROVANTE: paguei' }]), false);
  assert.equal(comprovanteNoUltimoTurno([{ role: 'user', content: 'segue o comprovante do pix' }]), false);
  // a Sofia já respondeu depois dele: é do turno de antes
  assert.equal(comprovanteNoUltimoTurno([{ role: 'user', content: IMAGEM_COMPROVANTE }, { role: 'assistant', content: 'Recebi!' }]), false);
  assert.equal(comprovanteNoUltimoTurno([{ role: 'user', content: '[imagem do cliente]: Foto de exame de coluna.' }]), false);
  // na conversa toda (para o «Perdido»)
  assert.equal(comprovanteNaConversa([{ role: 'user', content: IMAGEM_COMPROVANTE }, { role: 'assistant', content: 'Recebi!' }, { role: 'user', content: 'ok' }]), true);
  assert.equal(comprovanteNaConversa([{ role: 'user', content: 'ok' }]), false);
});

test('passagemObrigatoria: comprovante → equipe (financeiro); unidade em que o código aceita o comprovante e a chave desligada ficam de fora', () => {
  const falas = [{ role: 'user', content: IMAGEM_COMPROVANTE }];
  const p = passagemObrigatoria({ falas, unit: unidade() });
  assert.equal(p?.codigo, 'valor-pagamento');
  assert.match(p!.motivo, /comprovante de pagamento/);
  assert.equal(passagemObrigatoria({ falas, unit: unidade({ spineBookingRequiresPayment: true }) }), null, 'Boa Vista: o comprovante é o fluxo (o código confere e marca)');
  assert.equal(passagemObrigatoria({ falas, unit: unidade(), env: { CHATWOOT_SOFIA_CONDUTA: '0' } as never }), null);
  assert.equal(passagemObrigatoria({ falas: [{ role: 'user', content: 'quero marcar' }], unit: unidade() }), null);
});

function chatFalso() {
  const gravados: Array<Record<string, unknown>> = [];
  const etiquetas: string[][] = [];
  const notas: string[] = [];
  const chat: PortaDoChatwoot = {
    conversa: async () => null,
    gravarAtributos: async (_i, a) => void gravados.push(a),
    adicionarEtiquetas: async (_i, e) => void etiquetas.push(e),
    nota: async (_i, t) => void notas.push(t),
    publica: async () => ({ usuario: null }),
    valoresDoAtributo: async (k) => (k === 'etapa' ? ['Novo lead', 'Sofia qualifica', 'Esperando humano', 'Perdido', 'Frio'] : k === 'motivo_nao_agendamento' ? ['Não interagiu', 'Não perturbar'] : []),
    etiquetasDaConta: async () => ['esperando-humano'],
  };
  return { chat, gravados, etiquetas, notas };
}

const modeloQueDiz = (reply: string, extra: { aoRodar?: (opts: any) => void; actions?: unknown[] } = {}) =>
  (async (_u: Unit, _f: unknown, opts: any) => {
    extra.aoRodar?.(opts);
    return { ok: true as const, reply, actions: extra.actions ?? [], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } };
  }) as never;

test('3086 — a rodada: comprovante lido + o modelo NÃO passou → o resultado traz a passagem (no ligado quem envia passa); a conversa não vai a «Sofia qualifica» nem a «Perdido»', async () => {
  const ch = chatFalso();
  const r = await rodarSofiaDoChatwoot(
    { caixa: 10, unit: unidade(), falas: [{ role: 'user', content: `[anexo]\n${IMAGEM_COMPROVANTE}`, digitado: '[anexo]' }], conversa: 5, modo: 'ligado', lida: lida('Maria', { attrs: { etapa: 'Novo lead' } }), chat: ch.chat },
    { rodarTeste: modeloQueDiz('Boa noite! Recebi o comprovante, a equipe confere o pagamento 🙏') },
  );
  assert.equal(r?.passagemObrigatoria?.codigo, 'valor-pagamento');
  assert.equal(r?.passouParaEquipe, false, 'no ligado a passagem é de quem envia (o mesmo passarParaEquipe do alerta)');
  assert.deepEqual(ch.gravados, [], 'a etapa não foi mexida pela rodada («Sofia qualifica» ficaria por cima de «Esperando humano»)');
  assert.ok(!r?.devolverAPerdido && !r?.resgatar);
});

test('3086 — SECO: a rodada só anota o que faria (pausar_ia) e não escreve nada; sem comprovante, nada muda', async () => {
  const ch = chatFalso();
  const r = await rodarSofiaDoChatwoot(
    { caixa: 10, unit: unidade(), falas: [{ role: 'user', content: `[anexo]\n${IMAGEM_COMPROVANTE}`, digitado: '[anexo]' }], conversa: 5, modo: 'seco', lida: lida(), chat: ch.chat },
    { rodarTeste: modeloQueDiz('Recebi, a equipe confere 🙏') },
  );
  assert.equal(r?.passouParaEquipe, true);
  assert.equal(r?.motivoDaPassagem, 'valor-pagamento');
  assert.ok(r?.acoes.some((a) => a.tool === 'pausar_ia'));
  assert.equal(r?.passagemObrigatoria, undefined);
  assert.deepEqual([ch.gravados, ch.etiquetas, ch.notas], [[], [], []]);
  const sem = await rodarSofiaDoChatwoot({ caixa: 10, unit: unidade(), falas: [{ role: 'user', content: 'oi' }], conversa: 5, modo: 'ligado', lida: lida(), chat: ch.chat }, { rodarTeste: modeloQueDiz('Oi!') });
  assert.equal(sem?.passagemObrigatoria, undefined);
});

test('3086 — o modelo que JÁ passou (pausar_ia) não é passado de novo; com a chave CHATWOOT_SOFIA_CONDUTA=0 a rodada é a de antes', async () => {
  const falas = [{ role: 'user' as const, content: `[anexo]\n${IMAGEM_COMPROVANTE}`, digitado: '[anexo]' }];
  // o modelo chama pausar_ia de verdade (ferramentas reais montadas pela rodada)
  const ch = chatFalso();
  const r = await rodarSofiaDoChatwoot(
    { caixa: 10, unit: unidade(), falas, conversa: 5, modo: 'ligado', lida: lida('Maria', { attrs: { etapa: 'Novo lead' } }), chat: ch.chat },
    {
      rodarTeste: (async (_u: Unit, _f: unknown, opts: any) => {
        const tools = opts.ferramentas({ onCall: () => undefined, tz: 'America/Belem' }) as DynamicStructuredTool[];
        await tools.find((t) => t.name === 'pausar_ia')!.invoke({ motivo: 'comprovante de pagamento' });
        return { ok: true as const, reply: 'Recebi, a equipe confere 🙏', actions: [], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } };
      }) as never,
    },
  );
  assert.equal(r?.passouParaEquipe, true);
  assert.equal(r?.passagemObrigatoria, undefined);
  assert.equal(ch.notas.length, 1);
  // chave desligada
  const antes = process.env.CHATWOOT_SOFIA_CONDUTA;
  process.env.CHATWOOT_SOFIA_CONDUTA = '0';
  try {
    assert.equal(condutaLigada(), false);
    const off = await rodarSofiaDoChatwoot({ caixa: 10, unit: unidade(), falas, conversa: 5, modo: 'ligado', lida: lida(), chat: chatFalso().chat }, { rodarTeste: modeloQueDiz('Recebi 🙏') });
    assert.equal(off?.passagemObrigatoria, undefined);
    assert.equal(regrasDeCondutaNoPreambulo(), '');
  } finally {
    if (antes === undefined) delete process.env.CHATWOOT_SOFIA_CONDUTA;
    else process.env.CHATWOOT_SOFIA_CONDUTA = antes;
  }
});

test('3086 — mover_etapa recusa «Perdido» (e «Não perturbar») numa conversa em que o paciente mandou comprovante; sem comprovante segue como sempre', async () => {
  const montar = (falas: Array<{ role: 'user' | 'assistant'; content: string }>) => {
    const ch = chatFalso();
    const estado: EstadoDaRodada = { etapa: 'Sofia qualifica', agendou: null, passouParaEquipe: false };
    const tools = montarFerramentas({ unit: unidade(), modo: 'ligado', conversa: 5, telefone: '+5594999990000', chat: ch.chat, recorder: new RastroEmMemoria('cw-5-t', 'u'), estado, onCall: () => undefined, falas });
    return { ch, estado, mover: tools.find((t) => t.name === 'mover_etapa')! };
  };
  const montarBV = () => {
    const ch = chatFalso();
    const estado: EstadoDaRodada = { etapa: 'Sofia qualifica', agendou: null, passouParaEquipe: false };
    const tools = montarFerramentas({ unit: unidade({ spineBookingRequiresPayment: true }), modo: 'ligado', conversa: 5, telefone: '+5594999990000', chat: ch.chat, recorder: new RastroEmMemoria('cw-5-t', 'u'), estado, onCall: () => undefined, falas: [{ role: 'user', content: IMAGEM_COMPROVANTE }] });
    return tools.find((t) => t.name === 'mover_etapa')!;
  };
  const com = montar([{ role: 'user', content: IMAGEM_COMPROVANTE }, { role: 'assistant', content: 'Recebi!' }, { role: 'user', content: 'ok, era só isso' }]);
  const recusa = String(await com.mover.invoke({ etapa: 'Perdido', motivo_nao_agendamento: 'Não perturbar' }));
  assert.match(recusa, /^RECUSADO: o paciente mandou comprovante de pagamento/);
  assert.deepEqual(com.ch.gravados, []);
  assert.equal(com.estado.etapa, 'Sofia qualifica');
  // «Frio» também (o #824 passa a exigir motivo para ele; a recusa vem antes de qualquer outra regra de etapa), e vem ANTES da etapa protegida
  assert.match(String(await com.mover.invoke({ etapa: 'Frio', motivo_nao_agendamento: 'Não perturbar' })), /^RECUSADO: o paciente mandou comprovante de pagamento — «Frio»/);
  assert.match(String(await com.mover.invoke({ etapa: 'Sofia qualifica' })), /Etapa → Sofia qualifica/);
  const protegida = montar([{ role: 'user', content: IMAGEM_COMPROVANTE }]);
  protegida.estado.etapa = 'Agendado';
  assert.match(String(await protegida.mover.invoke({ etapa: 'Perdido', motivo_nao_agendamento: 'Não perturbar' })), /^RECUSADO: o paciente mandou comprovante/);
  // Boa Vista (o código confere o comprovante e marca): o comprovante não impede o «Perdido»
  const bv = montarBV();
  assert.match(String(await bv.invoke({ etapa: 'Perdido', motivo_nao_agendamento: 'Não perturbar' })), /Etapa → Perdido/);
  const sem = montar([{ role: 'user', content: 'não quero mais' }]);
  assert.match(String(await sem.mover.invoke({ etapa: 'Perdido', motivo_nao_agendamento: 'Não perturbar' })), /Etapa → Perdido/);
  assert.deepEqual(sem.ch.gravados, [{ etapa: 'Perdido', motivo_nao_agendamento: 'Não perturbar' }]);
});

// ── 3. a promessa da equipe ──────────────────────────────────────────────────────────────────────

const historico = (...msgs: BaseMessage[]): BaseMessage[] => [new HumanMessage('Bom dia, estou aguardando o reembolso'), ...msgs];

test('citaAEquipe: só gatilho para o modelo conferir (a palavra inteira)', () => {
  for (const t of ['Já já alguém da equipe te responde', 'Equipe financeira cuida disso', 'Vou falar com a atendente']) assert.equal(citaAEquipe(t), true, t);
  // «recepção» da chegada na clínica não é promessa de retorno (revisão): não dispara a pergunta
  // sinônimos de quem retorna (Codex pós-mescla 18/12; medido em produção: 0 casos em 7 dias, é prevenção)
  for (const t of ['A recepção vai te ligar para confirmar', 'O pessoal vai conferir e te avisa', 'O pessoal da recepção vai te retornar', 'Peço para a recepcionista te chamar', 'A secretária te responde ainda hoje',
    'Nossa consultora entra em contato', 'O gerente vai analisar', 'A clínica vai te retornar', 'A clínica irá conferir seu pedido', 'A clínica vão te ligar', 'A recepção te liga amanhã', 'Nossa recepção vai te ligar', 'Alguém da recepção entra em contato', 'A nossa clínica vai te retornar', 'O nosso pessoal vai conferir', 'A recepção entra em contato amanhã', 'A clínica retornará ainda hoje', 'Já já a recepção já vai te ajudar']) assert.equal(citaAEquipe(t), true, t);
  // não exagera: recebimento, chegada e frases que só têm a palavra solta de outra coisa
  for (const t of ['Recebemos seu comprovante', 'Recebemos o comprovante de pagamento, obrigada', 'A clínica fica na Av. Principal', 'Na recepção você faz o cadastro', 'O pessoal que mora longe costuma vir de ônibus', 'A clínica atende de segunda a sexta', 'A clínica te espera às 9h', 'A Secretaria de Saúde publicou o edital', 'A recepção te recebe com um cafezinho']) assert.equal(citaAEquipe(t), false, t);
  for (const t of ['Que bom ter você aqui', 'Sinto muito pela dor', 'Você confirma na recepção quando chegar', 'O especialista examina a coluna', 'Os equipamentos são modernos']) assert.equal(citaAEquipe(t), false, t);
});

test('a trava da promessa: cita a equipe e não chamou pausar_ia → UMA conferência; já chamou, ou sem voltas, ou já conferiu → a resposta sai', () => {
  const trava = criarTravaDaPromessa({ conversa: 5, slug: 'x', ligada: true })!;
  const resposta = 'Fico atenta aqui: já já alguém da equipe te responde 💙';
  const v1 = trava({ texto: resposta, historico: historico(new AIMessage(resposta)), voltasRestantes: 5 });
  assert.equal(v1.acao, 'consultar');
  assert.equal(v1.acao === 'consultar' ? v1.chamada.tool_calls?.[0]?.name : '', FERRAMENTA_DA_CONFERENCIA);
  // só uma vez por rodada
  assert.deepEqual(trava({ texto: resposta, historico: historico(new AIMessage(resposta)), voltasRestantes: 5 }), { acao: 'seguir', texto: resposta });
  // sem a palavra: segue
  const t2 = criarTravaDaPromessa({ conversa: 5, slug: 'x', ligada: true })!;
  assert.equal(t2({ texto: 'Entendi 🙏 Me conta onde dói?', historico: historico(new AIMessage('x')), voltasRestantes: 5 }).acao, 'seguir');
  // já chamou pausar_ia neste turno
  const t3 = criarTravaDaPromessa({ conversa: 5, slug: 'x', ligada: true })!;
  const passou = new AIMessage({ content: '', tool_calls: [{ id: 'a', name: 'pausar_ia', args: { motivo: 'reembolso' }, type: 'tool_call' }] });
  assert.equal(t3({ texto: resposta, historico: historico(passou, new ToolMessage({ tool_call_id: 'a', content: 'Conversa passada' }), new AIMessage(resposta)), voltasRestantes: 5 }).acao, 'seguir');
  // sem voltas para conferir
  const t4 = criarTravaDaPromessa({ conversa: 5, slug: 'x', ligada: true })!;
  assert.equal(t4({ texto: resposta, historico: historico(new AIMessage(resposta)), voltasRestantes: 1 }).acao, 'seguir');
  assert.equal(criarTravaDaPromessa({ conversa: 5, slug: 'x', ligada: false }), null);
});

test('comporTravas: a que pede outra volta vale; senão o texto passa de uma para a outra', () => {
  const corta: TravaDaResposta = ({ texto }) => ({ acao: 'seguir', texto: texto.replace('A', 'B') });
  const consulta: TravaDaResposta = () => ({ acao: 'consultar', chamada: new AIMessage({ content: '', tool_calls: [{ id: 'x', name: 'consultar_horarios', args: {}, type: 'tool_call' }] }) });
  const confere: TravaDaResposta = ({ texto }) => ({ acao: 'seguir', texto: `${texto}!` });
  assert.equal(comporTravas(null, undefined), undefined);
  assert.equal(comporTravas(corta), corta);
  assert.deepEqual(comporTravas(corta, confere)!({ texto: 'A', historico: [], voltasRestantes: 5 }), { acao: 'seguir', texto: 'B!' });
  assert.equal(comporTravas(consulta, confere)!({ texto: 'A', historico: [], voltasRestantes: 5 }).acao, 'consultar');
  assert.equal(comporTravas(corta, consulta)!({ texto: 'A', historico: [], voltasRestantes: 5 }).acao, 'consultar');
});

test('3034/3086 NO LAÇO: o modelo promete a equipe sem passar → o sistema pergunta uma vez → o modelo passa a conversa (pausar_ia) e o recado sai depois', async () => {
  const chamadas: string[] = [];
  const pausar = new DynamicStructuredTool({ name: 'pausar_ia', description: 'passa', schema: z.object({ motivo: z.string() }), func: async ({ motivo }: { motivo: string }) => { chamadas.push(`pausar_ia:${motivo}`); return 'Conversa passada para a equipe.'; } });
  const ferramentas = [pausar, ferramentaDaConferencia()];
  let invocacoes = 0;
  const historicoDoLaco: BaseMessage[] = [new HumanMessage('Bom dia, estou aguardando o reembolso do tratamento que fiz')];
  const visto: string[] = [];
  const r = await rodarLacoDoModelo({
    historico: historicoDoLaco,
    tools: ferramentas,
    maxVoltas: 8,
    travaDaResposta: criarTravaDaPromessa({ conversa: 5, slug: 'x', ligada: true })!,
    invocar: async (h) => {
      invocacoes++;
      const ultimo = h.at(-1)!;
      visto.push(ultimo.getType());
      if (invocacoes === 1) return new AIMessage('Fico atenta: já já alguém da equipe te responde 💙'); // promete sem passar
      if (ultimo.getType() === 'tool' && String(ultimo.content).startsWith('O sistema leu a resposta abaixo')) {
        // a resposta reprovada saiu do histórico, mas VAI DENTRO do resultado da ferramenta: o modelo a tem na frente para decidir
        assert.match(String(ultimo.content), /SUA RESPOSTA:\n«Fico atenta: já já alguém da equipe te responde 💙»/);
        // o modelo, com a pergunta na frente, passa a conversa
        return new AIMessage({ content: '', tool_calls: [{ id: 'p1', name: 'pausar_ia', args: { motivo: 'ex-paciente cobrando reembolso' }, type: 'tool_call' }] });
      }
      return new AIMessage('Já passei o seu caso para a equipe financeira, ela continua por aqui 💙');
    },
  });
  assert.deepEqual(chamadas, ['pausar_ia:ex-paciente cobrando reembolso']);
  assert.equal(r.resposta, 'Já passei o seu caso para a equipe financeira, ela continua por aqui 💙');
  assert.equal(invocacoes, 3);
  // a resposta reprovada saiu do histórico: o modelo não a vê como dele
  assert.ok(!historicoDoLaco.some((m) => String(m.content).startsWith('Fico atenta')));
  assert.equal(await ferramentaDaConferencia().invoke({ resposta: 'Oi' }), textoDaConferencia('Oi'));
});

test('NO LAÇO: o modelo que só CITA a equipe mantém a resposta COPIANDO a que está no resultado da ferramenta: a mesma resposta sai, sem passar a conversa e sem segunda conferência', async () => {
  const original = 'A consulta custa R$ 350. Nossa equipe é especializada em coluna 😊 Quer ver horários?';
  let invocacoes = 0;
  const r = await rodarLacoDoModelo({
    historico: [new HumanMessage('Quero saber o preço')],
    tools: [ferramentaDaConferencia()],
    maxVoltas: 8,
    travaDaResposta: criarTravaDaPromessa({ conversa: 5, slug: 'x', ligada: true })!,
    invocar: async (h) => {
      invocacoes++;
      const ultimo = h.at(-1)!;
      if (ultimo.getType() === 'tool') return new AIMessage(/SUA RESPOSTA:\n«([^»]*)»/.exec(String(ultimo.content))![1]!); // o modelo copia do resultado da ferramenta
      return new AIMessage(original);
    },
  });
  assert.equal(r.resposta, original, 'a resposta que sai é a original, palavra por palavra');
  assert.equal(invocacoes, 2, 'uma volta a mais, só uma');
});

test('a pergunta da conferência: leva a resposta dentro, não manda parar por «pagamento» da venda (preço, Pix antecipado, sinal da própria Sofia) e só passa ex-paciente com assunto financeiro', () => {
  const t = textoDaConferencia('O pagamento antecipado por Pix é R$ 250, e a equipe confere o comprovante 🙏');
  assert.match(t, /SUA RESPOSTA:\n«O pagamento antecipado por Pix é R\$ 250, e a equipe confere o comprovante 🙏»/);
  assert.match(t, /JÁ É ou JÁ FOI paciente e o assunto é pagamento/);
  assert.match(t, /NÃO CONTA como promessa: dizer o preço da consulta, o pagamento antecipado por Pix ou o sinal que VOCÊ mesma gera/);
  assert.doesNotMatch(t, /algo que só a equipe resolve \(pagamento/);
});

test('a rodada do CRM entrega ao laço a trava da promessa, a ferramenta da conferência e o prompt guardado; CHATWOOT_SOFIA_CONDUTA=0 tira os três', async () => {
  const vistas: any[] = [];
  const pedido = { caixa: 2, unit: unidade(), falas: [{ role: 'user' as const, content: 'oi' }], conversa: 5, modo: 'ligado' as const, lida: lida(), chat: chatFalso().chat };
  await rodarSofiaDoChatwoot(pedido, { rodarTeste: modeloQueDiz('Oi!', { aoRodar: (o) => vistas.push(o) }) });
  assert.equal(typeof vistas[0].travaDaResposta, 'function');
  assert.equal(typeof vistas[0].aoMontarPrompt, 'function');
  assert.ok((vistas[0].ferramentas({ onCall: () => undefined, tz: 'America/Belem' }) as DynamicStructuredTool[]).some((t) => t.name === FERRAMENTA_DA_CONFERENCIA));
  assert.match(vistas[0].preambulo, /# CONDUTA/);
  const antes = process.env.CHATWOOT_SOFIA_CONDUTA;
  process.env.CHATWOOT_SOFIA_CONDUTA = '0';
  try {
    await rodarSofiaDoChatwoot(pedido, { rodarTeste: modeloQueDiz('Oi!', { aoRodar: (o) => vistas.push(o) }) });
  } finally {
    if (antes === undefined) delete process.env.CHATWOOT_SOFIA_CONDUTA;
    else process.env.CHATWOOT_SOFIA_CONDUTA = antes;
  }
  assert.ok(!('travaDaResposta' in vistas[1]) && !('aoMontarPrompt' in vistas[1]));
  assert.ok(!(vistas[1].ferramentas({ onCall: () => undefined, tz: 'America/Belem' }) as DynamicStructuredTool[]).some((t) => t.name === FERRAMENTA_DA_CONFERENCIA));
  assert.doesNotMatch(vistas[1].preambulo, /# CONDUTA/);
});

test('3083 — a rodada do CRM: o nome inventado sai da resposta que vai ao paciente, e o link de mapa de Marabá não vira o de Parauapebas', async () => {
  const resposta = 'Sinto muito, Ana... ops, desculpe, ainda não sei seu nome.\n\nMarabá fica na Avenida das Acácias, 183.\n\nMapa: https://maps.app.goo.gl/OUTRABBB';
  const r = await rodarSofiaDoChatwoot(
    { caixa: 10, unit: unidade(), falas: [{ role: 'user', content: 'Sim, até eu andar dói perto do quadril' }], conversa: 5, modo: 'ligado', lida: lida('.'), chat: chatFalso().chat },
    {
      rede: async () => REDE,
      rodarTeste: (async (_u: Unit, _f: unknown, opts: any) => {
        opts.aoMontarPrompt(PROMPT_LONGO);
        return { ok: true as const, reply: resposta, actions: [], timeline: [], meta: { base: 'vivo' as const, model: 'x', iterations: 1, totalLatencyMs: 1, tokens: null, costUsd: null } };
      }) as never,
    },
  );
  assert.doesNotMatch(r!.resposta, /Ana/);
  assert.match(r!.resposta, /^Sinto muito\.\.\./);
  assert.match(r!.resposta, /Mapa: https:\/\/maps\.app\.goo\.gl\/OUTRABBB$/, 'o pino cadastrado de Marabá, como a Sofia o copiou da lista da rede');
  // a mesma resposta com a rede indisponível (banco fora): o comportamento de antes (o link vira o desta unidade)
  const sem = await rodarSofiaDoChatwoot(
    { caixa: 10, unit: unidade(), falas: [{ role: 'user', content: 'Sim, até eu andar dói perto do quadril' }], conversa: 5, modo: 'ligado', lida: lida('.'), chat: chatFalso().chat },
    { rede: async () => { throw new Error('banco fora'); }, rodarTeste: modeloQueDiz(resposta) },
  );
  assert.doesNotMatch(sem!.resposta, /OUTRABBB/);
});

// ── 2ª revisão do sênior (#825 reprovado) ────────────────────────────────────────────────────────

test('sênior 3: a grafia do cadastro só vale no VOCATIVO e contra a do ÁUDIO — o que o paciente ESCREVEU e «Dra. Taís» ficam', () => {
  // digitou «Taís», o contato é «Thaís»: fica «Taís»
  const digitou = guardaDoNome({ resposta: 'Prazer, Taís! A Dra. Taís já te espera.', falas: [{ role: 'user', content: 'Meu nome é Taís' }], prompt: PROMPT_LONGO, resultadosDasFerramentas: [], nomeDoContato: 'Thaís Lima' });
  assert.equal(digitou.texto, 'Prazer, Taís! A Dra. Taís já te espera.');
  // o nome no meio da frase e depois de «Dra.» nunca é tocado, nem quando veio do áudio
  const audio = { role: 'user', content: 'Meu nome é Taís, queria saber da consulta' };
  marcarEscrito(audio, 'oi'); // a fala tem trecho de ÁUDIO: ele escreveu só «oi»
  const r = guardaDoNome({ resposta: 'Prazer, Taís! A Dra. Taís já te espera. Aqui é a Sofia, falando com Taís.', falas: [audio], prompt: PROMPT_LONGO, resultadosDasFerramentas: [], nomeDoContato: 'Thaís Lima' });
  assert.equal(r.texto, 'Prazer, Thaís! A Dra. Taís já te espera. Aqui é a Sofia, falando com Taís.');
  assert.equal(r.respelhados, 1);
});

test('sênior 3: `falasDaConversa` marca o que foi ESCRITO quando a fala tem áudio transcrito (a forma da fala não muda)', () => {
  const m = [
    { message_type: 0, content: 'oi', private: false },
    { message_type: 0, content: '', private: false, attachments: [{ file_type: 'audio' }] },
    { message_type: 1, content: 'Transcrição do áudio', private: true },
  ];
  const f = falasDaConversa(m)!;
  assert.deepEqual(Object.keys(f[0]!).sort(), ['content', 'role'], 'a fala segue com a mesma forma');
  assert.equal(escritoDe(f[0]!), 'oi');
  const sem = falasDaConversa([{ message_type: 0, content: 'só texto', private: false }])!;
  assert.equal(escritoDe(sem[0]!), 'só texto');
});

test('sênior 4: a trava do nome lê as falas que o MODELO leu (`falasDoModelo`, até 60), não só as 24 do pedido', async () => {
  const antigas = [{ role: 'user' as const, content: 'Meu nome é Luciene' }, { role: 'assistant' as const, content: 'Prazer!' }];
  const recentes = [{ role: 'user' as const, content: 'sim' }];
  const rodar = (falasDoModelo?: typeof antigas) =>
    rodarSofiaDoChatwoot(
      { caixa: 10, unit: unidade(), falas: recentes, ...(falasDoModelo ? { falasDoModelo } : {}), conversa: 5, modo: 'ligado', lida: lida('.'), chat: chatFalso().chat },
      { rede: async () => REDE, rodarTeste: modeloQueDiz('Combinado, Luciene! 😊') },
    );
  assert.equal((await rodar([...antigas, ...recentes]))!.resposta, 'Combinado, Luciene! 😊');
  assert.equal((await rodar())!.resposta, 'Combinado! 😊', 'sem o histórico fundo o nome não tem lastro (o lado seguro)');
});

test('sênior 5: a passagem usa a etapa de AGORA — «Agendado» que a recepção acabou de pôr não vira «Esperando humano»', async () => {
  const ch = chatFalso();
  ch.chat.conversa = async () => ({ ...lida(), attrs: { etapa: 'Agendado' } });
  const etapa = await passarParaEquipeNoChatwoot(ch.chat, { conversa: 5, etapa: 'Sofia qualifica', motivo: 'comprovante' });
  assert.equal(etapa, 'Agendado');
  assert.deepEqual(ch.gravados, [], 'nenhuma etapa gravada');
  assert.deepEqual(ch.etiquetas, [['esperando-humano']], 'a etiqueta e a nota avisam a equipe');
  // quem não está em etapa protegida segue indo para «Esperando humano»
  const outra = chatFalso();
  outra.chat.conversa = async () => ({ ...lida(), attrs: { etapa: 'Sofia qualifica' } });
  assert.equal(await passarParaEquipeNoChatwoot(outra.chat, { conversa: 5, etapa: 'Sofia qualifica', motivo: 'x' }), 'Esperando humano');
});

test('sênior 6: o rótulo do mapa só sai quando o link ao lado dele saiu de fato (link só trocado fica com o rótulo)', () => {
  // link montado, falando de uma unidade sem mapa: o link sai e o rótulo colado nele sai junto
  const sai = corrigirLinkDeMapa('Fica na Rua Mogno, 45.\n📍 Localização:\nhttps://www.google.com/maps/search/?api=1&query=Rua+Mogno+45\nTe esperamos!', unidade(), OUTRAS);
  assert.doesNotMatch(sai.texto, /Localização|google/);
  assert.match(sai.texto, /Rua Mogno, 45\.[\s\S]*Te esperamos!/);
  // link só TROCADO pelo desta unidade: o rótulo fica
  const troca = corrigirLinkDeMapa('📍 Localização:\nhttps://www.google.com/maps/search/?api=1&query=qualquer', unidade(), OUTRAS);
  assert.equal(troca.texto, `📍 Localização:\n${unidade().clinicMapUrl}`);
  // e o Kommo (sem outras unidades) nunca perde rótulo
  const kommo = corrigirLinkDeMapa('Mapa: https://www.google.com/maps/search/?api=1&query=x', { clinicMapUrl: 'https://maps.app.goo.gl/CERTO', clinicAddress: 'Rua A, 1' });
  assert.equal(kommo.texto, 'Mapa: https://maps.app.goo.gl/CERTO');
});

test('sênior 7: a 1ª palavra da frase não é nome próprio («Analgésico não resolve mais» não prova «Ana»); a frase de uma palavra só e «Luciana Souza» são', () => {
  const o = { promptSoComPalavraInteira: true };
  assert.deepEqual(semVocativoInventado('Sinto muito, Ana!', '', [msg('human', 'Analgésico não resolve mais. Análise de sangue não adianta')], o).removidos, ['Ana']);
  assert.deepEqual(semVocativoInventado('Entendo, Lu!', '', [msg('human', 'Luciana')], o).removidos, []);
  assert.deepEqual(semVocativoInventado('Entendo, Lu!', '', [msg('human', 'Luciana Souza')], o).removidos, []);
  assert.deepEqual(semVocativoInventado('Entendo, Lu!', '', [msg('human', 'oi\nLuciana')], o).removidos, []);
  assert.deepEqual(semVocativoInventado('Entendo, Lu!', '', [msg('human', 'Luciana não pode ir')], o).removidos, ['Lu'], '1ª palavra de uma frase maior não vale');
});
