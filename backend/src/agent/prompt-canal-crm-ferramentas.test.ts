/**
 * Conversa 2854 da caixa 10 (Parauapebas, 09/12/2026): o paciente respondeu só o primeiro nome e a IA escreveu a ELE, como primeiro parágrafo,
 * que ia chamar a ferramenta de título e que ela não existe no canal (o raciocínio dela, entregue como fala). Causa: o prompt do canal do CRM
 * (Chatwoot) trazia duas ordens que se contradizem — o bloco `<coleta_nome>` mandava chamar `atualizar_titulo_lead` e o preâmbulo do canal diz que
 * essa ferramenta não existe aqui.
 *
 * O que estes testes prendem, contra a CLASSE inteira (não só esse nome):
 *  - o prompt montado para o canal do CRM não cita nenhuma ferramenta do registro que o canal não tenha;
 *  - a lista de ferramentas do canal que o compositor recebe é a que `montarFerramentas` monta de verdade;
 *  - o prompt do caminho do Kommo (sem `ferramentasDoCanal`) segue citando as ferramentas do Kommo (a mudança é só do canal do CRM).
 *
 * A unidade é a de Parauapebas como está em produção (lida em 10/12/2026, só leitura): chaves de comportamento e regras por unidade (só os tipos de ação, sem texto).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Unit, UnitAction } from '@prisma/client';

import { _esquecerOBancoParaTeste, _semearParaTeste } from '../lib/automacoes-estado.js';
import { DEFAULTS } from './config.js';
import { composeSystemPromptEmPartes } from './prompt-composer.js';
import { DEFAULT_TOOL_DESCRIPTIONS } from './tools.js';
import {
  construirAgendaReal,
  FERRAMENTAS_DO_CHATWOOT,
  montarFerramentas,
  preambuloDoChatwoot,
  RastroEmMemoria,
  type DepsDasFerramentas,
  type PortaDoChatwoot,
} from '../lib/chatwoot-sofia.js';

const SLUG = 'doutor-hernia-parauapebas';

/** As chaves por unidade que Parauapebas tinha em 10/12/2026 (tabela `unit_automacoes`, estado diferente de «desligado»). */
const CHAVES_DE_PARAUAPEBAS: Array<[string, 'ligado' | 'seco']> = [
  ['cadastro-lead-primeiro-contato', 'ligado'], ['chatwoot-agenda', 'ligado'], ['chatwoot-agendamento-perdido', 'ligado'], ['chatwoot-agenda-so-com-sim', 'ligado'],
  ['chatwoot-aviso-agendamento', 'ligado'], ['chatwoot-contexto-paciente', 'seco'], ['chatwoot-ia', 'ligado'], ['chatwoot-origem', 'ligado'], ['chatwoot-preco-unico', 'ligado'],
  ['chatwoot-prometeu-sem-marcar', 'ligado'], ['chatwoot-sofia-resgate', 'ligado'], ['chatwoot-sofia-retomada', 'seco'], ['chatwoot-trava-horario', 'ligado'],
  ['chatwoot-um-cerebro', 'ligado'], ['confirmar-sessao', 'ligado'], ['dia-da-semana-pela-data', 'seco'], ['erro-passa-a-equipe', 'ligado'], ['etapa-no-estado', 'ligado'],
  ['hora-no-turno', 'ligado'], ['resposta-estruturada', 'ligado'], ['saudacao-pela-hora', 'seco'], ['validar-antes-de-enviar', 'ligado'],
];

/** Parauapebas em produção (booleanos e tipos lidos em 10/12/2026): coleta de nome ligada, triagem, follow-up e handoff ligados, Claude como modelo. */
function parauapebas(over: Record<string, unknown> = {}): Unit {
  return {
    id: 'u-parau', slug: SLUG, name: 'Doutor Hérnia Parauapebas', category: 'saude', systemPrompt: '', llmProvider: 'anthropic',
    personaResponseLength: 'normal', personaLanguage: 'pt-BR', personaEmojis: [], handoffKeywords: [], pipelineIntents: null,
    collectNameEnabled: true, collectSourceEnabled: false, qualificationEnabled: false, triageEnabled: true, followUpEnabled: true, followUpAfterHours: 24,
    handoffEnabled: true, contactCollectionEnabled: false, reactivationEnabled: true, singlePromptMode: false, welcomeCouponEnabled: false,
    spineEnabled: true, spineToken: 'tok', spineAiPaused: false, spineBookingRequiresPayment: false, acceptsAdvancePayment: true,
    spineAgendaDays: [1, 2, 3, 4, 5], businessHoursTimezone: 'America/Belem', spineTimezone: 'America/Belem',
    sourcePapel: 'Você é a Sofia, atendente da clínica.', sourceDemografia: null, sourceNegocio: null, sourceProdutos: 'Consulta: R$ 350 no dia, ou R$ 250 com pagamento antecipado.',
    clinicAddress: 'Rua A, 10', clinicMapUrl: null,
    ...over,
  } as unknown as Unit;
}

/** Um exemplo de CADA tipo de ação por unidade que o compositor sabe escrever (os 7 de Parauapebas em produção + os outros que o painel oferece): a classe inteira. */
const TIPOS_DE_ACAO: Array<{ kind: string; params: Record<string, unknown> }> = [
  { kind: 'add_tag', params: { tags: ['quente'] } },
  { kind: 'add_tag', params: { tags: ['quente', 'indicacao'] } },
  { kind: 'move_stage', params: { statusId: 111, statusLabel: 'Etapa X' } },
  { kind: 'transfer_with_permission', params: {} },
  { kind: 'transfer_without_permission', params: {} },
  { kind: 'summarize_to_note', params: { focusHint: 'o essencial' } },
  { kind: 'respond_with_intent', params: { instruction: 'Acolha e oriente.' } },
  { kind: 'create_task', params: { text: 'Ligar', deadlineMinutes: 30, responsibleUserId: 9 } },
  { kind: 'assign_responsible', params: { userId: 9, userName: 'Fulana' } },
  { kind: 'remove_tag', params: { tag: 'frio' } },
  { kind: 'set_lead_value', params: { price: 350 } },
  { kind: 'mark_lead_status', params: { status: 'won' } },
  { kind: 'mark_lead_status', params: { status: 'lost', lossReasonId: 5 } },
  { kind: 'move_pipeline', params: { pipelineId: 7, statusId: 8 } },
  { kind: 'pause_ai', params: {} },
  { kind: 'pause_ai', params: { moveToStageId: 12, moveToStageLabel: 'Esperando' } },
  { kind: 'send_message', params: { text: 'Mensagem fixa.' } },
];

function acoesDaUnidade(): UnitAction[] {
  const uma = (i: number, condicao: string, passos: Array<{ kind: string; params: Record<string, unknown> }>) =>
    ({ id: `a${i}`, unitId: 'u-parau', conditionDescription: condicao, actions: passos, actionKind: '', actionParams: {}, notes: null, enabled: true }) as unknown as UnitAction;
  return [
    ...TIPOS_DE_ACAO.map((s, i) => uma(i, `condição ${i}`, [s])),
    // regras com vários passos, como as de Parauapebas (etiqueta + tarefa + passagem): só os passos do canal ficam
    uma(90, 'Sinal GRAVE da coluna confirmado pelo paciente (um sinal por pergunta)', [{ kind: 'add_tag', params: { tags: ['alerta'] } }, { kind: 'create_task', params: { text: 'Ligar agora', deadlineMinutes: 5 } }, { kind: 'transfer_without_permission', params: {} }]),
    // regra de SINAL DE ALERTA só com passos do Kommo: não pode sair do prompt do CRM, sobra a passagem à equipe
    uma(92, 'Sinal de alerta confirmado pelo paciente (um sinal por pergunta)', [{ kind: 'summarize_to_note', params: {} }, { kind: 'create_task', params: { text: 'Ligar agora', deadlineMinutes: 5 } }]),
    uma(91, 'Paciente pediu para marcar', [{ kind: 'summarize_to_note', params: {} }, { kind: 'create_task', params: { text: 'Ligar', deadlineMinutes: 30 } }]),
  ];
}

/** O prompt que o canal do CRM manda ao modelo: o do compositor (como `rodarTesteDaSofia` o monta: estável + resto) mais o preâmbulo do canal. */
function promptDoCanalCrm(unit: Unit, o: { ferramentasDoCanal?: ReadonlySet<string> | null; chavesExtras?: string[]; primeiroTurno?: boolean; semRegrasNemLicoes?: boolean; leituraDeAnexo?: boolean } = {}): string {
  semear(o.chavesExtras ?? []);
  const ferramentasDoCanal = o.ferramentasDoCanal === null ? undefined : (o.ferramentasDoCanal ?? FERRAMENTAS_DO_CHATWOOT);
  const p = composeSystemPromptEmPartes({
    unit,
    actions: o.semRegrasNemLicoes ? [] : acoesDaUnidade(),
    horaNoTurno: true,
    isFirstTurn: o.primeiroTurno ?? false,
    userMessage: 'Luiz',
    lessons: o.semRegrasNemLicoes ? [] : [{ id: 'l1', unitId: 'u-parau', content: 'Quando o paciente falar de febre com dor, a equipe liga na hora.', source: 'manual', enabled: true, createdAt: new Date(0), updatedAt: new Date(0) } as never],
    ...(ferramentasDoCanal ? { ferramentasDoCanal } : {}),
  });
  const preambulo = preambuloDoChatwoot({ modo: 'ligado', unitNome: unit.name, telefone: '+5594999990000', ...(o.leituraDeAnexo ? { leituraDeAnexo: true } : {}) });
  return `${p.estavel}\n\n${[p.resto, preambulo].filter(Boolean).join('\n\n')}`;
}

/** O registro: toda ferramenta que algum caminho do agente monta (nomes lidos do código-fonte e dos registros, para uma ferramenta nova entrar sozinha). */
function registroDeFerramentas(): Set<string> {
  const nomes = new Set<string>([...Object.keys(DEFAULT_TOOL_DESCRIPTIONS), ...DEFAULTS.tools.map((t) => t.name)]);
  const aqui = fileURLToPath(new URL('.', import.meta.url));
  for (const arq of ['tools.ts', 'agenda-tools.ts', 'sinal-pix-tool.ts', '../lib/chatwoot-sofia.ts']) {
    const fonte = readFileSync(`${aqui}${arq}`, 'utf8');
    for (const m of fonte.matchAll(/^\s*name: '([a-z]+(?:_[a-z]+)+)',?\s*$/gm)) nomes.add(m[1]!);
  }
  return nomes;
}

function citadas(prompt: string, nomes: Iterable<string>): string[] {
  return [...nomes].filter((n) => new RegExp(`(?<![A-Za-z_])${n}(?![A-Za-z_])`).test(prompt)).sort();
}

/** As chaves de Parauapebas + as extras (ligadas) que mudam o texto do prompt: as de conversa-direta.ts e o roteiro. */
function semear(extras: string[]): void {
  _semearParaTeste([...CHAVES_DE_PARAUAPEBAS.map(([automacao, estado]) => ({ slug: SLUG, automacao, estado })), ...extras.map((automacao) => ({ slug: SLUG, automacao, estado: 'ligado' as const }))]);
}
after(() => _esquecerOBancoParaTeste());

test('o registro lê as ferramentas dos arquivos de verdade (vigia o próprio teste)', () => {
  const r = registroDeFerramentas();
  for (const n of ['atualizar_titulo_lead', 'resumir_lead_para_sdr', 'criar_tarefa', 'registrar_campo', 'confirmar_presenca', 'gerar_sinal_pix', 'registrar_qualificacao', 'pausar_ia']) assert.ok(r.has(n), `o registro não achou ${n}`);
});

test('a lista de ferramentas do canal do CRM é a que montarFerramentas monta de verdade (agenda real, com e sem sinal)', () => {
  const deps: DepsDasFerramentas = {
    construirAgenda: construirAgendaReal,
    contaDividida: async () => null,
    grade: async () => ({ erro: null, slots: [] }),
    consulta: async () => null,
  };
  const chat = {} as PortaDoChatwoot;
  const nomes = (unit: Unit) =>
    montarFerramentas({ unit, modo: 'ligado', conversa: 1, telefone: null, chat, recorder: new RastroEmMemoria('cw-1-t', 'u-parau'), estado: { etapa: '', agendou: null, passouParaEquipe: false }, onCall: () => undefined, deps })
      .map((t) => t.name)
      .sort();
  const semSinal = nomes(parauapebas());
  const comSinal = nomes(parauapebas({ sinalPixCentavos: 5000 }));
  const todas = [...FERRAMENTAS_DO_CHATWOOT].sort();
  assert.deepEqual(comSinal, todas, 'com sinal: o canal tem todas as da lista');
  assert.deepEqual(semSinal, todas.filter((n) => n !== 'gerar_sinal_pix'), 'sem sinal: a lista menos gerar_sinal_pix (que o preâmbulo já diz «se a unidade usa sinal»)');
});

test('o preâmbulo do canal diz as mesmas ferramentas que o canal tem', () => {
  const preambulo = preambuloDoChatwoot({ modo: 'ligado', unitNome: 'X', telefone: null });
  const linha = preambulo.split('\n').find((l) => l.startsWith('Ferramentas deste canal:'));
  assert.ok(linha, 'o preâmbulo perdeu a linha «Ferramentas deste canal»');
  const ditas = citadas(linha, registroDeFerramentas());
  assert.deepEqual(ditas, [...FERRAMENTAS_DO_CHATWOOT].sort());
});

/**
 * O que o prompt do canal do CRM AINDA cita e o canal não tem, e de onde vem (lido em 10/12/2026). Estas são instruções em PROSA dos módulos abaixo, cada uma
 * com o que fazer no CRM por decidir (o CRM não tem `resumir_lead_para_sdr`; o `pausar_ia` dele não tem `sinalDeAlerta`; a tarefa «ligar» não existe lá):
 * mexer nelas é decidir o fluxo do paciente no CRM, não trocar uma linha — fica para o PR seguinte, que usa o mesmo `ferramentasDoCanal` e REMOVE a linha daqui.
 * O teste é uma catraca: ferramenta NOVA fora do canal reprova; entrada daqui que deixou de aparecer também reprova (a lista só encolhe).
 */
const AINDA_CITADAS_NO_CANAL_CRM: Record<string, string> = {
  resumir_lead_para_sdr: 'prompt-composer.ts (4 trechos: pagar antes, transferir com contexto, 2 de passagem), conversa-direta.ts (chave sem-pergunta-de-alerta), confirmacao-so-com-crm.ts (2); convenio-no-turno.ts (chama travaDaRegraDeSinalDeAlerta sem semResumo; entra pelo compositor do CRM em avisoDeConvenioParaOTurno, mas a chave sem-promessa-reembolso está desligada na unidade do CRM, então hoje não chega)',
  criar_tarefa: 'rede-doutor-hernia.ts (2, cidade sem unidade), atende-pelo-plano.ts (2)',
  marcar_nao_paciente: 'prompt-composer.ts renderNaoPaciente (currículo)',
  confirmar_presenca: 'prompt-composer.ts (botões «Confirmar presença»)',
};

function foraDoCanal(): string[] {
  return [...registroDeFerramentas()].filter((n) => !FERRAMENTAS_DO_CHATWOOT.has(n));
}

/** A unidade como está + as variações em que outras unidades do CRM e as chaves de jeito de conversa (conversa-direta.ts) mudam o texto do prompt. */
const VARIACOES_DA_UNIDADE: Array<{ over: Record<string, unknown>; chavesExtras?: string[]; leituraDeAnexo?: boolean }> = [
  { over: {} },
  // a conversa traz leitura de foto/PDF: o preâmbulo ganha a linha de `AVISO_DA_LEITURA` (chatwoot-leitura-de-anexo.ts), que também não pode mandar chamar ferramenta que o canal não tem
  { over: {}, leituraDeAnexo: true },
  { over: { sinalPixCentavos: 5000 } },
  { over: { collectNameEnabled: false } },
  { over: { collectSourceEnabled: true, qualificationEnabled: true } },
  { over: {}, chavesExtras: ['nome-na-hora-de-marcar'] },
  { over: {}, chavesExtras: ['conduzir-direto'] },
  { over: {}, chavesExtras: ['sem-pergunta-de-alerta'] },
  { over: {}, chavesExtras: ['nome-na-hora-de-marcar', 'conduzir-direto', 'sem-pergunta-de-alerta', 'roteiro-conversao', 'emoji-da-unidade'] },
];

test('o prompt do canal do CRM (Parauapebas e variações) não cita ferramenta nova que o canal não tem', () => {
  for (const v of VARIACOES_DA_UNIDADE) {
    const citadasAgora = citadas(promptDoCanalCrm(parauapebas(v.over), v), foraDoCanal());
    const novas = citadasAgora.filter((n) => !(n in AINDA_CITADAS_NO_CANAL_CRM));
    assert.deepEqual(novas, [], `ferramenta fora do canal no prompt do CRM (${JSON.stringify(v)}): troque a instrução ou passe pelo ferramentasDoCanal`);
  }
});

test('a lista das ainda citadas só encolhe: entrada que deixou de aparecer sai da lista', () => {
  const todas = new Set<string>();
  for (const v of VARIACOES_DA_UNIDADE) for (const n of citadas(promptDoCanalCrm(parauapebas(v.over), v), foraDoCanal())) todas.add(n);
  assert.deepEqual([...todas].sort(), Object.keys(AINDA_CITADAS_NO_CANAL_CRM).sort());
});

test('as ferramentas do Kommo que o canal do CRM já NÃO manda chamar (regras da unidade e título do nome)', () => {
  const prompt = promptDoCanalCrm(parauapebas());
  const consertadas = ['atualizar_titulo_lead', 'atribuir_responsavel', 'definir_valor_lead', 'fechar_lead', 'mover_funil', 'remover_tag'];
  assert.deepEqual(citadas(prompt, consertadas), []);
  // a regra só com passos do Kommo sai; a de passos mistos fica com os do canal, numeração sem buraco
  assert.match(prompt, /<acoes>/);
  assert.doesNotMatch(prompt, /Quando Paciente pediu para marcar/);
  assert.match(prompt, /Quando Sinal GRAVE da coluna confirmado pelo paciente[^\n]*, dispare TODAS as ações abaixo, em ordem: \(1\) chame aplicar_tag\(\{ tag: "alerta" \}\); \(2\) TRANSFIRA/);
  // sem o resumo ao SDR, «TRANSFIRA» é pausar_ia: o resumo sai na nota da passagem, escrita pelo sistema
  assert.match(prompt, /"TRANSFIRA" — chame pausar_ia com o motivo, sem pedir confirmação\./);
});

/**
 * Onde o prompt do CRM AINDA manda chamar `resumir_lead_para_sdr` (a catraca, só estes seis trechos; ver `AINDA_CITADAS_NO_CANAL_CRM`). Qualquer outra ocorrência é uma
 * ordem nova que o CRM não executa. Cada item é a janela de texto em volta da ocorrência.
 */
const RESUMO_AINDA_PERMITIDO: RegExp[] = [
  /chame resumir_lead_para_sdr \(a promessa fica registrada\)/, // prompt-composer.ts: pagar antes
  /chame resumir_lead_para_sdr e pausar_ia, pra a/, // prompt-composer.ts: sem horário que sirva
  /confirma e chame resumir_lead_para_sdr e pausar_ia\./, // prompt-composer.ts: 2 trechos de passagem
  /confirmação e chame resumir_lead_para_sdr\./, // confirmacao-so-com-crm.ts
  /chame resumir_lead_para_sdr para a equipe acompanhar/, // confirmacao-so-com-crm.ts
];

/** Cada linha do prompt que cita `texto` (com o número da linha), para o teste dizer ONDE a ordem contrária está. */
function linhasCom(prompt: string, texto: RegExp): string[] {
  return prompt.split('\n').map((l, i) => ({ l, i })).filter(({ l }) => texto.test(l)).map(({ l, i }) => `linha ${i + 1}: ${l.trim().slice(0, 140)}`);
}

test('PROMPT INTEIRO do CRM (todas as variações, primeiro turno ou não, com e sem regras e lições): 0 `sinalDeAlerta` e 0 `resumir_lead_para_sdr` fora da catraca', () => {
  const achados: string[] = [];
  for (const v of VARIACOES_DA_UNIDADE) for (const primeiroTurno of [false, true]) for (const semRegrasNemLicoes of [false, true]) {
    const prompt = promptDoCanalCrm(parauapebas(v.over), { ...v, primeiroTurno, semRegrasNemLicoes });
    const onde = `${JSON.stringify(v)} primeiroTurno=${primeiroTurno} semRegras=${semRegrasNemLicoes}`;
    for (const l of linhasCom(prompt, /sinalDeAlerta/)) achados.push(`[sinalDeAlerta] ${onde} ${l}`);
    for (const m of prompt.matchAll(/resumir_lead_para_sdr/g)) {
      const janela = prompt.slice(Math.max(0, m.index! - 40), m.index! + 70).replace(/\s+/g, ' ');
      if (!RESUMO_AINDA_PERMITIDO.some((re) => re.test(janela))) achados.push(`[resumir_lead_para_sdr] ${onde} …${janela}…`);
    }
  }
  // o mesmo achado repetido em várias variações aparece uma vez
  assert.deepEqual([...new Set(achados.map((a) => a.replace(/^(\[[^\]]+\]) .*? (linha \d+: |…)/, '$1 $2').replace(/linha \d+: /, '')))], []);
});

/** O bloco que ABRE numa linha (as tags também aparecem citadas no meio de outros textos, como «das <acoes>»). */
function bloco(prompt: string, tag: string): string {
  return new RegExp(`(?:^|\\n)<${tag}>\\n[\\s\\S]*?\\n</${tag}>`).exec(prompt)?.[0] ?? '';
}

test('sinal de alerta no CRM: a moldura, a trava da regra, o bloco <sinal_de_alerta> e os aprendizados não se contradizem (nenhum manda chamar o resumo ao SDR)', () => {
  const prompt = promptDoCanalCrm(parauapebas());
  const acoes = bloco(prompt, 'acoes');
  const sinal = bloco(prompt, 'sinal_de_alerta');
  const aprendizados = bloco(prompt, 'aprendizados');
  assert.ok(acoes && sinal && aprendizados, 'faltou algum bloco no prompt do CRM');
  for (const [nome, texto] of [['acoes', acoes], ['sinal_de_alerta', sinal], ['aprendizados', aprendizados]] as const) {
    assert.deepEqual(citadas(texto, ['resumir_lead_para_sdr']), [], `<${nome}> manda chamar resumir_lead_para_sdr, que o CRM não tem`);
    assert.doesNotMatch(texto, /sinalDeAlerta: true/, `<${nome}> manda pausar_ia com sinalDeAlerta, que o pausar_ia do CRM não recebe`);
  }
  // a regra da unidade de sinal de alerta continua no prompt, sem o passo do Kommo, com a passagem à equipe
  const regra = /\d+\. Quando Sinal de alerta confirmado pelo paciente[^\n]*/.exec(acoes)?.[0] ?? '';
  assert.ok(regra, 'a regra de sinal de alerta sumiu do prompt do CRM');
  assert.match(regra, /, chame pausar_ia com o motivo \(que COMEÇA com «SINAL DE ALERTA: » seguido do que o paciente relatou\) \[REGRA DA REDE/);
  assert.match(regra, /chame pausar_ia com o motivo que COMEÇA com «SINAL DE ALERTA: » seguido do que o paciente relatou \(o resumo para a equipe sai sozinho na nota da passagem\)/);
  // e a moldura diz o mesmo que o bloco: o resumo sai na nota da passagem
  assert.match(acoes, /"TRANSFIRA" — chame pausar_ia com o motivo, sem pedir confirmação\. O resumo para a equipe sai sozinho na nota da passagem\./);
});

const PEDIDO_DO_MOTIVO = 'que COMEÇA com «SINAL DE ALERTA: » seguido do que o paciente relatou';

test('sinal de alerta no CRM: a urgência só existe no texto do motivo, então todo lugar que manda pausar_ia por sinal pede que ele comece com «SINAL DE ALERTA: »', () => {
  const prompt = promptDoCanalCrm(parauapebas());
  // a trava da regra da unidade, o bloco <sinal_de_alerta> (a ordem e a linha «já avisou quem») e a tabela do <conversao>
  assert.ok(bloco(prompt, 'acoes').includes(`chame pausar_ia com o motivo ${PEDIDO_DO_MOTIVO} (o resumo para a equipe`), 'a trava da regra de sinal de alerta não pede o começo do motivo');
  const sinal = bloco(prompt, 'sinal_de_alerta');
  assert.match(sinal, /\(1\) pausar_ia com o motivo que COMEÇA com «SINAL DE ALERTA: »/);
  assert.match(sinal, /Trate como sinal de alerta — pausar_ia com o motivo que COMEÇA com «SINAL DE ALERTA: »/);
  assert.match(bloco(prompt, 'conversao'), /sinal de alerta clínico +→ +acolher em UMA frase e PARAR: pausar_ia com\n +o motivo \(que COMEÇA com «SINAL DE ALERTA: » seguido do que o paciente relatou\)/);
  // a moldura dos aprendizados da clínica
  assert.ok(bloco(prompt, 'aprendizados').includes(`<sinal_de_alerta> (parar e chamar pausar_ia com o motivo ${PEDIDO_DO_MOTIVO})`), 'a moldura dos aprendizados não pede o começo do motivo');
  // a conversa direta (chave sem-pergunta-de-alerta)
  const direta = promptDoCanalCrm(parauapebas(), { chavesExtras: ['sem-pergunta-de-alerta'] });
  assert.match(direta, /a regra <sinal_de_alerta> vale inteira: pare e chame pausar_ia com o motivo que COMEÇA com «SINAL DE ALERTA: »/);
  // e o Kommo não ganha nada disso
  for (const chavesExtras of [[], ['sem-pergunta-de-alerta']]) {
    assert.doesNotMatch(promptDoCanalCrm(parauapebas(), { ferramentasDoCanal: null, chavesExtras }), /SINAL DE ALERTA: /);
  }
});

test('fiação (só confere o texto-fonte): o rodarTesteDaSofia entrega ferramentasDoCanal ao compositor e o compositor o leva até os blocos', () => {
  const playground = readFileSync(new URL('../controllers/playground.controller.ts', import.meta.url), 'utf8');
  assert.match(playground, /composeSystemPromptEmPartesForUnit\(\{[\s\S]*?ferramentasDoCanal: opts\.ferramentasDoCanal/, 'sem isto o CRM volta a receber o prompt do Kommo e nenhum outro teste cai');
  const composer = readFileSync(new URL('./prompt-composer.ts', import.meta.url), 'utf8');
  // loadComposeInput devolve `...input`: é por ele que a lista chega ao ComposeInput
  assert.match(composer, /return \{\n    \.\.\.input,\n    unit: unitDoTurno,/);
});

test('o bloco <coleta_nome> do canal do CRM mantém a saudação, o pedido do nome e o teto de pedidos', () => {
  const prompt = promptDoCanalCrm(parauapebas());
  const bloco = /<coleta_nome>[\s\S]*?<\/coleta_nome>/.exec(prompt)?.[0] ?? '';
  assert.ok(bloco, 'o bloco <coleta_nome> sumiu do canal do CRM');
  assert.match(bloco, /Como posso te chamar\?/);
  assert.match(bloco, /NO MÁXIMO 2 PEDIDOS/);
  assert.match(bloco, /passe a chamá-lo por ele, com moderação/);
  assert.doesNotMatch(bloco, /atualizar_titulo_lead|chame IMEDIATAMENTE|Sequência obrigatória/);
});

test('o caminho do Kommo (sem a lista do canal) continua mandando chamar as ferramentas do cartão', () => {
  const prompt = promptDoCanalCrm(parauapebas(), { ferramentasDoCanal: null });
  const doKommo = ['atualizar_titulo_lead', 'resumir_lead_para_sdr', 'criar_tarefa'];
  assert.deepEqual(citadas(prompt, doKommo), [...doKommo].sort());
  assert.match(prompt, /chame IMEDIATAMENTE atualizar_titulo_lead/);
  assert.match(prompt, /chame resumir_lead_para_sdr e depois pausar_ia com sinalDeAlerta: true/, 'a trava de sinal de alerta do Kommo segue como era');
  assert.match(prompt, /\(1\) resumir_lead_para_sdr; \(2\) pausar_ia com sinalDeAlerta: true/, 'o bloco <sinal_de_alerta> do Kommo segue como era');
});
