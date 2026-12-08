/**
 * Número, WABA e prefixo de modelos POR CAIXA. O 0153 (caixa de anúncios de Parauapebas) é de OUTRA WABA que o 5883: a régua, os modelos, o CAPI e a consulta ao
 * Kapso têm de usar o número DA CAIXA da conversa — e, sem valor próprio na caixa, o da unidade, exatamente como era antes (a regressão que mais importa).
 * Os números abaixo são inventados.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  aplicarConfigs,
  CAIXAS_CAPI,
  configDaLinha,
  nomeDoModeloNaMeta,
  numeroDaCaixa,
  numerosDoKapsoConfigurados,
  prefixoDaCaixa,
  problemasDaConfig,
  SEMENTE_PARAUAPEBAS,
  wabaDaCaixa,
  type ConfigChatwootUnidade,
  type LinhaDoBanco,
} from './chatwoot-unidades.js';
import { cicloDaCaixa, dadosDaUnidadeDaRegua, SUFIXO_SEM_TEMPLATE, type Armazem, type Chat, type DepsDoCiclo, type LinhaVista } from './chatwoot-regua-worker.js';
import type { DadosDaUnidade, Mudanca } from './chatwoot-regua.js';

const SLUG = SEMENTE_PARAUAPEBAS.slug;
const NUMERO_UNIDADE = SEMENTE_PARAUAPEBAS.kapsoPhoneNumberId as string;
const WABA_UNIDADE = SEMENTE_PARAUAPEBAS.wabaId as string;
const NUMERO_ANUNCIOS = '5550001112223334';
const WABA_ANUNCIOS = '7770001112223334';

/** Parauapebas com a caixa 10 (anúncios) de outra WABA, outro número e outro prefixo; a 11 é uma caixa oficial SEM valor próprio */
const COM_ANUNCIOS: ConfigChatwootUnidade = {
  ...SEMENTE_PARAUAPEBAS,
  caixas: [...SEMENTE_PARAUAPEBAS.caixas, { id: 10, tipo: 'cloud', kapsoPhoneNumberId: NUMERO_ANUNCIOS, wabaId: WABA_ANUNCIOS, prefixoModelos: 'anun_' }, { id: 11, tipo: 'cloud' }],
};

afterEach(() => aplicarConfigs([SEMENTE_PARAUAPEBAS]));

test('sem valor próprio: a caixa vale o da unidade, como sempre (5883 e a que não tem nada)', () => {
  aplicarConfigs([COM_ANUNCIOS]);
  assert.equal(numeroDaCaixa(3), NUMERO_UNIDADE);
  assert.equal(wabaDaCaixa(3), WABA_UNIDADE);
  assert.equal(prefixoDaCaixa(3), 'parau_');
  assert.equal(numeroDaCaixa(11), NUMERO_UNIDADE, 'caixa oficial sem número próprio herda o da unidade');
  assert.equal(CAIXAS_CAPI[3]?.waba, WABA_UNIDADE);
  assert.equal(CAIXAS_CAPI[11]?.waba, WABA_UNIDADE);
});

test('com valor próprio: a caixa 10 usa o dela e o CAPI sai pela WABA dela, sem mexer na 3', () => {
  aplicarConfigs([COM_ANUNCIOS]);
  assert.equal(numeroDaCaixa(10), NUMERO_ANUNCIOS);
  assert.equal(wabaDaCaixa(10), WABA_ANUNCIOS);
  assert.equal(prefixoDaCaixa(10), 'anun_');
  assert.deepEqual(CAIXAS_CAPI[10], { slug: SLUG, waba: WABA_ANUNCIOS, propria: true });
  assert.deepEqual(CAIXAS_CAPI[3], { slug: SLUG, waba: WABA_UNIDADE });
  // o número das duas entra na lista do tradutor de mídia / referral
  assert.deepEqual(numerosDoKapsoConfigurados(), [NUMERO_UNIDADE, NUMERO_ANUNCIOS]);
});

test('caixa que não é WhatsApp oficial (Evolution, histórico) ou de ninguém: sem número, nunca o de outra unidade', () => {
  const OUTRA: ConfigChatwootUnidade = { ...SEMENTE_PARAUAPEBAS, slug: 'doutor-hernia-outra', prefixoModelos: 'outra_', envSufixo: 'OUTRA', kapsoPhoneNumberId: null, wabaId: null, caixas: [{ id: 30, tipo: 'cloud' }] };
  aplicarConfigs([COM_ANUNCIOS, OUTRA]);
  assert.equal(numeroDaCaixa(2), null, 'evolution');
  assert.equal(numeroDaCaixa(4), null, 'histórico');
  assert.equal(numeroDaCaixa(999), null, 'caixa de ninguém');
  assert.equal(numeroDaCaixa(30), null, 'a caixa da outra unidade, sem número, NÃO cai no número de Parauapebas');
  assert.equal(wabaDaCaixa(30), null);
  assert.equal(prefixoDaCaixa(999), undefined);
});

test('configDaLinha: a caixa sem valor próprio fica IDÊNTICA à de antes; só os valores que existem entram', () => {
  const base = { ...SEMENTE_PARAUAPEBAS, unitId: 'u1', unit: { slug: SLUG }, caixas: [] } as unknown as LinhaDoBanco;
  const l: LinhaDoBanco = {
    ...base,
    caixas: [
      { caixaId: 3, tipo: 'cloud', instanciaEvolution: null, kapsoPhoneNumberId: null, wabaId: null, prefixoModelos: null },
      { caixaId: 10, tipo: 'cloud', instanciaEvolution: null, kapsoPhoneNumberId: NUMERO_ANUNCIOS, wabaId: WABA_ANUNCIOS, prefixoModelos: 'anun_' },
    ],
  };
  const c = configDaLinha(l);
  assert.deepEqual(c.caixas[0], { id: 3, tipo: 'cloud', instanciaEvolution: null });
  assert.deepEqual(c.caixas[1], { id: 10, tipo: 'cloud', instanciaEvolution: null, kapsoPhoneNumberId: NUMERO_ANUNCIOS, wabaId: WABA_ANUNCIOS, prefixoModelos: 'anun_' });
  // linha lida antes das colunas existirem (sem os campos)
  const velha = configDaLinha({ ...base, caixas: [{ caixaId: 3, tipo: 'cloud', instanciaEvolution: null }] });
  assert.deepEqual(velha.caixas, [{ id: 3, tipo: 'cloud', instanciaEvolution: null }]);
});

test('validação: número, WABA e prefixo da caixa malformados tornam a configuração inválida (nunca valem pela metade)', () => {
  assert.deepEqual(problemasDaConfig(COM_ANUNCIOS), []);
  const ruim = (cx: Partial<ConfigChatwootUnidade['caixas'][number]>) => problemasDaConfig({ ...SEMENTE_PARAUAPEBAS, caixas: [{ id: 10, tipo: 'cloud', ...cx }] });
  assert.ok(ruim({ kapsoPhoneNumberId: '12a' }).some((m) => m.includes('caixa 10') && m.includes('número')));
  assert.ok(ruim({ wabaId: 'x' }).some((m) => m.includes('caixa 10') && m.includes('WABA')));
  assert.ok(ruim({ prefixoModelos: 'Anun' }).some((m) => m.includes('caixa 10') && m.includes('prefixo')));
});

// ── a régua usa o prefixo da CAIXA, e sem o modelo NA caixa não manda por outro caminho ──────────────────────

const unit = { name: 'Doutor Hérnia Parauapebas', pixKey: 'pix@x.com', sourceProdutos: '', systemPrompt: '' };

test('dadosDaUnidadeDaRegua: com a caixa, o prefixo é o dela; sem a caixa ou sem prefixo próprio, o da unidade', () => {
  aplicarConfigs([COM_ANUNCIOS]);
  assert.equal(dadosDaUnidadeDaRegua(unit, SLUG, 10).prefixoModelos, 'anun_');
  assert.equal(dadosDaUnidadeDaRegua(unit, SLUG, 3).prefixoModelos, 'parau_');
  assert.equal(dadosDaUnidadeDaRegua(unit, SLUG, 11).prefixoModelos, 'parau_');
  assert.equal(dadosDaUnidadeDaRegua(unit, SLUG, null).prefixoModelos, 'parau_');
  assert.equal(nomeDoModeloNaMeta('parau_consulta_lembrete_vespera', dadosDaUnidadeDaRegua(unit, SLUG, 10).prefixoModelos), 'anun_consulta_lembrete_vespera');
});

const unix = (s: string) => Math.floor(new Date(s).getTime() / 1000);
function armazemFalso() {
  const disparos: Array<{ caixa: number; conversationId: number; regra: string; chave: string; modo: string; texto: string }> = [];
  const vistos: LinhaVista[] = [];
  const armazem: Armazem = {
    async vistos() {
      return vistos.map((v) => ({ ...v }));
    },
    async salvar(_c, mudancas: Array<Mudanca & { conversationId: number }>) {
      for (const m of mudancas) if (m.tipo === 'criar') vistos.push({ conversationId: m.conversationId, campo: m.campo, valor: m.valor, desde: m.desde, inicial: m.inicial });
    },
    async feitos() {
      return disparos.map((d) => ({ conversationId: d.conversationId, regra: d.regra, chave: d.chave, modo: d.modo }));
    },
    async registrar(l) {
      if (disparos.some((d) => d.conversationId === l.conversationId && d.regra === l.regra && d.chave === l.chave)) return false;
      disparos.push(l);
      return true;
    },
    async enviadasDesde() {
      return 0;
    },
    async desfazer() {},
  };
  return { armazem, disparos };
}
const conversa = {
  id: 1,
  created_at: unix('2026-10-01T12:00:00Z'),
  labels: [],
  custom_attributes: { etapa: 'Agendado', situacao_consulta: 'Agendado', data_consulta: '2026-11-17', hora_consulta: '14:30' },
  meta: { sender: { name: 'Maria da Silva', phone_number: '+5594999990000' }, assignee: { name: 'Ana' } },
  last_non_activity_message: { message_type: 1, private: false, created_at: unix('2026-11-16T10:00:00Z'), sender: { id: 2, type: 'user' } },
};
const ANTES = new Date('2026-11-16T17:20:00Z');
const VESPERA = new Date('2026-11-16T17:30:00Z');

/** dois ciclos na caixa 10 (janela fechada: o paciente escreveu há 2 dias); `aprovados` = os modelos que ESTA caixa tem na Meta */
async function cicloNaCaixa10(aprovados: string[]) {
  const arm = armazemFalso();
  const mensagens: Array<{ texto: string; privada: boolean; template?: { nome: string } }> = [];
  const chat = {
    async atribuir() {},
    async atributos() {},
    async prioridade() {},
    async ultimaPublica() {
      return null;
    },
    async pagina(_c: number, p: number) {
      return p === 1 ? [conversa] : [];
    },
    async mensagem(_id: number, texto: string, privada: boolean, template?: { nome: string }) {
      mensagens.push({ texto, privada, template });
    },
    async ultimaDoPaciente() {
      return new Date('2026-11-14T10:00:00Z');
    },
    async templatesAprovados() {
      return new Map<string, number | null>(aprovados.map((n) => [n, null] as const));
    },
    async etiquetas() {},
  } as unknown as Chat;
  const deps: DepsDoCiclo = { armazem: arm.armazem, chat, pausa: async () => undefined };
  const u: DadosDaUnidade = dadosDaUnidadeDaRegua(unit, SLUG, 10);
  await cicloDaCaixa(deps, 10, SLUG, 'ligado', u, ANTES);
  const resumo = await cicloDaCaixa(deps, 10, SLUG, 'ligado', u, VESPERA);
  return { mensagens, disparos: arm.disparos, resumo };
}

test('caixa 10: o lembrete sai como o modelo DESTA caixa (prefixo anun_), pelo Chatwoot da própria caixa', async () => {
  aplicarConfigs([COM_ANUNCIOS]);
  const r = await cicloNaCaixa10(['anun_consulta_lembrete_vespera']);
  assert.equal(r.mensagens.length, 1);
  assert.equal(r.mensagens[0]!.privada, false);
  assert.equal(r.mensagens[0]!.template?.nome, 'anun_consulta_lembrete_vespera');
  assert.equal(r.resumo.comTemplate, 1);
});

test('caixa 10 SEM o modelo da regra (só os da WABA do 5883 existem): NÃO manda — uma nota com o motivo, e nada pelo outro número', async () => {
  aplicarConfigs([COM_ANUNCIOS]);
  const r = await cicloNaCaixa10(['parau_consulta_lembrete_vespera']); // o modelo do outro número: não vale aqui
  assert.equal(r.mensagens.length, 1);
  assert.equal(r.mensagens[0]!.privada, true, 'só nota privada: nada chega ao paciente');
  assert.equal(r.mensagens[0]!.template, undefined);
  assert.equal(r.mensagens[0]!.texto, '🤖 Régua «consulta-vespera»: template anun_consulta_lembrete_vespera ainda não aprovado na Meta — não enviei');
  assert.equal(r.disparos[0]!.regra, `consulta-vespera${SUFIXO_SEM_TEMPLATE}`);
  assert.equal(r.resumo.semTemplate, 1);
  assert.equal(r.resumo.comTemplate, 0);
});
