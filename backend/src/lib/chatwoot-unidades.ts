/**
 * CONFIGURAÇÃO DO CRM (CHATWOOT) POR UNIDADE (kit de unidade nova, 14/11/2026).
 *
 * Até aqui "qual caixa é de qual unidade", o gerente da caixa, o usuário do celular, o prefixo dos modelos do WhatsApp (`parau_`),
 * o número do Kapso e a WABA estavam escritos no código, só para Parauapebas. Aqui moram como DADO, por unidade: a tabela
 * `unit_chatwoot` (+ `unit_chatwoot_caixa`), lida no boot e revalidada, no mesmo desenho de `automacoes-estado.ts` — as portas
 * continuam SÍNCRONAS (mapa em memória), porque são chamadas no meio de laços de worker e de webhook.
 *
 * COMPATIBILIDADE: os mapas antigos (`CAIXAS_REGUA`, `CAIXAS_CLOUD`, `CAIXAS_HISTORICO`, `GERENTE_DA_CAIXA`,
 * `META_AGENDAMENTOS_POR_CAIXA`, `INSTANCIA_CAIXA`, `CAIXAS_CAPI`) seguem existindo com o mesmo nome e o mesmo formato, mas
 * agora são DERIVADOS da configuração e atualizados NO LUGAR (mesmo objeto): quem os importou enxerga a mudança sem mudar uma linha.
 *
 * SEGURANÇA DO CAMINHO ANTIGO: `SEMENTE_PARAUAPEBAS` é exatamente o que estava no código. Sem linha no banco para Parauapebas
 * (tabela vazia, migration ainda não rodou, banco fora do ar), ela vale — comportamento idêntico ao de antes. Linha no banco VENCE a
 * semente da mesma unidade. Linha inválida (caixa repetida em duas unidades, prefixo repetido, sem caixa) é ignorada com aviso.
 *
 * Este arquivo é PURO (sem banco nem rede), como `chatwoot-regua.ts`, que o importa. A leitura do banco está em `chatwoot-unidades-banco.ts`.
 *
 * SEGREDO NUNCA MORA AQUI: o token da Meta e o dataset ficam no ambiente (`META_ADS_TOKEN_<SUFIXO>`); aqui só o SUFIXO.
 */

import { JANELA_DA_REDE_SUZANNE, lerJanelaConfigurada, type ConfigDaJanela } from './chatwoot-regua-janela.js';

export type TipoDeCaixa = 'cloud' | 'evolution' | 'historico';

export interface CaixaConfig {
  /** id da caixa (inbox) no Chatwoot — único na conta */
  id: number;
  tipo: TipoDeCaixa;
  /** instância do Evolution que alimenta a caixa (só `evolution`) */
  instanciaEvolution?: string | null;
  /**
   * NÚMERO, WABA e PREFIXO PRÓPRIOS da caixa (opcionais). Uma caixa pode ter número de OUTRA WABA que o da unidade (o 0153 de anúncios de Parauapebas):
   * então a régua, os modelos, o CAPI e a consulta ao Kapso usam o dela. Vazio/ausente = vale o da unidade (o comportamento de sempre).
   */
  kapsoPhoneNumberId?: string | null;
  wabaId?: string | null;
  prefixoModelos?: string | null;
  /**
   * AUTOMAÇÕES DESTA CAIXA (opcional). Ausente/null = TODAS as automações da unidade valem na caixa (o comportamento de sempre: as caixas 2, 3 e 4 de
   * Parauapebas). Uma LISTA = só as automações listadas rodam nela (ids do catálogo, ex.: `chatwoot-ia`, `chatwoot-contexto-paciente`); o resto fica de FORA:
   * a caixa não entra nos mapas que régua, rotinas, vigia, demora, tarefas, avisos e disparos leem (`CAIXAS_REGUA`, `CAIXAS_CLOUD`). A agenda entra se a lista a citar.
   * Só valem na lista os ids de `AUTOMACOES_POR_CAIXA` (as que têm o ponto de entrada ligado à lista); outro id não faz nada (nunca liga sozinho).
   */
  automacoes?: readonly string[] | null;
  /**
   * «SOFIA SÓ EQUIPE» (opcional; ausente/false = a caixa é como sempre foi). `true` = a Sofia NÃO responde paciente nesta caixa: não abre o atendimento, não põe `sofia-atendendo`, a rodada cala.
   * É OUTRA coisa que `automacoes`: a caixa NÃO sai de nenhum mapa (régua, rotinas, vigia, demora, tarefas, avisos, agenda seguem), e a transcrição de áudio e a leitura de foto/PDF na chegada continuam.
   */
  soEquipe?: boolean;
}

/**
 * As automações que PODEM ser listadas numa caixa: as que têm o ponto de entrada conferido e testado contra a lista (`automacaoNaCaixa`/`caixasDaAutomacao`).
 * A Sofia (`chatwoot-ia`, com o pause/reativar e o «Sofia atendendo» que a acompanham) e o contexto por paciente nascem juntos; as demais entram só se alguém listar.
 * `chatwoot-ja-respondido` (o bloco «o que o paciente já respondeu») vale SÓ onde a lista a cita: caixa sem lista não a recebe (`caixaListaAutomacao`). `chatwoot-enxerga-paciente` (a ficha do paciente) valia assim até 15/12/2026; desde a decisão «Memória no CRM todo» segue a regra comum (`automacaoNaCaixa`: caixa sem lista recebe, caixa com lista só se a citar).
 * `chatwoot-demora-equipe` põe a caixa SÓ nos avisos de demora à EQUIPE (10 e 30 min: WhatsApp e nota com menção); a mensagem de espera ao paciente (5 min) não vale em caixa com lista.
 * `chatwoot-agenda` (11/12/2026, o 0153): a agenda da franquia preenche data, hora, situação e categoria da consulta no cartão e move a etapa (`varrerAgenda` lê `caixasDaAutomacao`).
 */
export const AUTOMACOES_POR_CAIXA = ['chatwoot-ia', 'chatwoot-contexto-paciente', 'chatwoot-sofia-parou', 'chatwoot-sofia-retomada', 'chatwoot-sofia-modelo', 'chatwoot-aviso-agendamento', 'chatwoot-capi', 'chatwoot-origem', 'chatwoot-demora-equipe', 'registro-do-contexto', 'chatwoot-enxerga-paciente', 'chatwoot-agenda', 'chatwoot-ja-respondido', 'chatwoot-nome-no-contato', 'chatwoot-trava-etapa', 'chatwoot-lista-faltam-dados', 'chatwoot-organiza-cartao'] as const;

/** Os dados que entram NO TEXTO dos modelos do WhatsApp (ficam gravados no corpo aprovado na Meta). */
export interface DadosDosModelos {
  /** "Doutor Hérnia Parauapebas" */
  nome: string;
  /** "Parauapebas" */
  cidade: string;
  /** endereço completo, como vai no modelo */
  endereco: string;
  /** link do mapa ("Como chegar") */
  mapa: string;
  telefone?: string;
  /**
   * PREFIXO CURTO DOS MODELOS NA META («imp_»), para a unidade cujos modelos foram criados pela Kapso: ela nomeia `<curto>_<chave>_<6 letras/dígitos aleatórios>`
   * (`imp_consulta_lembrete_vespera_5avbzs`) em vez do `<prefixo>_<chave>` da régua (`imperatriz_consulta_lembrete_vespera`). Só vale se estiver escrito AQUI: o
   * sistema nunca adivinha o prefixo pelos modelos da caixa (duas unidades na mesma WABA mandariam o endereço da outra). Mora neste JSON, como o `demo`, para não
   * exigir migration. Minúsculas/dígitos terminando em «_»; igual ao de OUTRA unidade, ou inválido, é ignorado (`prefixoCurtoDaCaixa`).
   */
  prefixoMetaCurto?: string;
  /** "R$ 350" — só os modelos que citarem valor fixo usam; a régua atual manda o valor por variável */
  valorConsulta?: string;
  valorComSinal?: string;
  /**
   * MODO DEMONSTRAÇÃO (clínica de vitrine, 17/12/2026). `true` = a unidade é fictícia: a agenda da franquia é de MENTIRA (`agenda-demo.ts`, nada chama nem grava na franquia real), a Meta
   * (CAPI e botão do CRM) NUNCA recebe evento e o Pix do sinal é de mentira. Mora aqui (JSON `dados_modelos`) e não numa coluna para não exigir migration na tabela que TODAS as
   * unidades leem: a chave tem que ser o booleano `true` — qualquer outra coisa (texto «true», 1) NÃO liga. Só vale em unidade de conta PRÓPRIA e sem caixa oficial (`problemasDaConfig`).
   */
  demo?: true;
  /** quem atende na agenda de mentira (só tem efeito com `demo: true`): sai da configuração da unidade, nunca fixo no código genérico */
  demoProfissional?: string;
}

export interface ConfigChatwootUnidade {
  slug: string;
  /**
   * Conta do Chatwoot da unidade (1 conta por clínica vendida). `null` = a conta do ambiente (`CHATWOOT_CONTA_ID`, a 1): Parauapebas e qualquer
   * unidade que ainda mora na conta de sempre. A URL e o token são os mesmos para todas; só o id da conta muda.
   */
  contaId: number | null;
  /** subdomínio do CRM da clínica (<sub>.doutordigitalconsultoria.com); null/ausente = só a origem principal do Chatwoot */
  subdominio?: string | null;
  /** prefixo dos modelos na Meta, com o "_" no fim ("parau_") */
  prefixoModelos: string;
  usuarioCelularId: number | null;
  gerenteId: number | null;
  metaAgendamentosDia: number | null;
  kapsoPhoneNumberId: string | null;
  wabaId: string | null;
  /** sufixo das variáveis META_ADS_TOKEN_<SUFIXO> / META_DATASET_ID_<SUFIXO> */
  envSufixo: string;
  dadosModelos: DadosDosModelos;
  caixas: CaixaConfig[];
  /**
   * Janela de envio de follow-up/resgate da régua do CRM (`unit_chatwoot.regua_janela`): `{ dias: [0..6], inicio: 8, fim: 21, feriados: false }` (rede da Suzanne desde 26/12/2026). Ausente = a de sempre
   * (seg–sáb, 08–20 h). Serviço (lembrete, confirmação, sinal) NÃO usa esta janela. Ver `chatwoot-regua-janela.ts`.
   */
  reguaJanela?: ConfigDaJanela;
}

/** O que estava escrito no código antes desta mudança. Não editar para "ajustar": o teste compara com o comportamento antigo. */
export const SEMENTE_PARAUAPEBAS: ConfigChatwootUnidade = {
  slug: 'doutor-hernia-parauapebas',
  contaId: null,
  // este endereço já existe e a equipe pode estar usando: a origem dele é aceita pelas telas por iframe (migration 20261115150000 grava o mesmo no banco, só se estiver nulo)
  subdominio: 'drherniaparauapebas',
  prefixoModelos: 'parau_',
  usuarioCelularId: 7,
  gerenteId: 4,
  metaAgendamentosDia: 5,
  kapsoPhoneNumberId: '1212928641906230',
  wabaId: '2146287749563217',
  envSufixo: 'PARAUAPEBAS',
  dadosModelos: {
    nome: 'Doutor Hérnia Parauapebas',
    cidade: 'Parauapebas',
    endereco: 'Rua C, 455-A, Sala 101 e 103 — Cidade Nova, Parauapebas/PA, 68515-000',
    mapa: 'https://share.google/LzWt0AQhG4HWTpWOq',
  },
  caixas: [
    { id: 2, tipo: 'evolution', instanciaEvolution: 'parauapebas-unidade' }, // Evolution (desconectado desde 13/11: o número entrou no Kapso)
    { id: 3, tipo: 'cloud' }, // WhatsApp Cloud via Kapso (13/11/2026)
    { id: 4, tipo: 'historico' }, // histórico antigo do app do celular, importado do Kapso (canal API, não envia nada)
  ],
  // Parauapebas é da rede da Suzanne: sem linha no banco (boot, banco fora do ar) a régua dela usa a mesma janela de follow-up da rede (todo dia, 08–21 h; o banco foi ajustado em 26/12/2026)
  reguaJanela: JANELA_DA_REDE_SUZANNE,
};

// ── validação (pura) ─────────────────────────────────────────────────────────────────────────────

/** Problemas de uma configuração SOZINHA. Vazio = ok. */
export function problemasDaConfig(c: ConfigChatwootUnidade): string[] {
  const p: string[] = [];
  if (!/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(c.slug)) p.push(`slug inválido (${c.slug})`);
  if (c.contaId !== null && c.contaId !== undefined && (!Number.isInteger(c.contaId) || c.contaId <= 0)) p.push(`conta do Chatwoot inválida (${String(c.contaId)})`);
  if (c.subdominio !== null && c.subdominio !== undefined && !/^[a-z0-9]{3,40}$/.test(c.subdominio)) p.push(`subdomínio inválido (${String(c.subdominio)})`);
  if (!/^[a-z][a-z0-9]{1,15}_$/.test(c.prefixoModelos)) p.push(`prefixo dos modelos inválido (${c.prefixoModelos}): minúsculas/dígitos terminando em "_"`);
  if (!/^[A-Z][A-Z0-9_]*$/.test(c.envSufixo)) p.push(`sufixo das variáveis inválido (${c.envSufixo}): maiúsculas, dígitos e "_"`);
  if (!c.caixas.length) p.push('sem nenhuma caixa');
  const ids = new Set<number>();
  for (const cx of c.caixas) {
    if (!Number.isInteger(cx.id) || cx.id <= 0) p.push(`caixa com id inválido (${cx.id})`);
    if (ids.has(cx.id)) p.push(`caixa ${cx.id} repetida`);
    ids.add(cx.id);
    if (cx.tipo !== 'cloud' && cx.tipo !== 'evolution' && cx.tipo !== 'historico') p.push(`caixa ${cx.id}: tipo inválido (${String(cx.tipo)})`);
  }
  // demonstração é fictícia: nunca na conta do ambiente (a de clínica de verdade) e nunca com número oficial (WhatsApp Cloud/Kapso + CAPI = clínica real)
  if (c.dadosModelos?.demo === true) {
    if (c.contaId === null || c.contaId === undefined) p.push('unidade de demonstração exige conta própria do Chatwoot (nunca a conta do ambiente)');
    if (c.caixas.some((cx) => cx.tipo === 'cloud')) p.push('unidade de demonstração não pode ter caixa cloud (WhatsApp oficial)');
    if (c.kapsoPhoneNumberId || c.wabaId) p.push('unidade de demonstração não pode ter número do Kapso nem WABA');
    // a chave mora num JSON editável: uma clínica de verdade com Evolution e conta própria não vira «demonstração» (agenda, Pix e CAPI de mentira) por engano de gravação ou cópia do kit
    if (!/^demo-|-demo$/.test(c.slug)) p.push(`unidade de demonstração precisa de slug começando com «demo-» ou terminando com «-demo» (${c.slug})`);
  }
  for (const k of ['nome', 'cidade', 'endereco', 'mapa'] as const) if (!c.dadosModelos?.[k]?.trim()) p.push(`dados dos modelos: falta ${k}`);
  if (c.dadosModelos?.mapa && !/^https:\/\/\S+$/.test(c.dadosModelos.mapa)) p.push('dados dos modelos: o mapa precisa ser um link https');
  if (c.kapsoPhoneNumberId && !/^\d{5,25}$/.test(c.kapsoPhoneNumberId)) p.push('número do Kapso (phone_number_id) inválido');
  if (c.wabaId && !/^\d{5,25}$/.test(c.wabaId)) p.push('WABA inválida');
  for (const cx of c.caixas) {
    if (cx.kapsoPhoneNumberId && !/^\d{5,25}$/.test(cx.kapsoPhoneNumberId)) p.push(`caixa ${cx.id}: número do Kapso (phone_number_id) inválido`);
    if (cx.wabaId && !/^\d{5,25}$/.test(cx.wabaId)) p.push(`caixa ${cx.id}: WABA inválida`);
    if (cx.prefixoModelos && !/^[a-z][a-z0-9]{1,15}_$/.test(cx.prefixoModelos)) p.push(`caixa ${cx.id}: prefixo dos modelos inválido (${cx.prefixoModelos})`);
  }
  return p;
}

/**
 * Problemas ENTRE unidades: a mesma caixa ou o mesmo prefixo em duas unidades. Vale a ORDEM da lista (quem vem antes fica; quem vem
 * depois é descartado) e unidade descartada não segura caixa nem prefixo de ninguém. Devolve slug → motivo dos descartados.
 */
export function conflitosEntreUnidades(lista: readonly ConfigChatwootUnidade[]): Map<string, string> {
  const ruins = new Map<string, string>();
  const caixaDe = new Map<number, string>();
  const prefixoDe = new Map<string, string>();
  for (const c of lista) {
    let motivo: string | null = null;
    for (const cx of c.caixas) {
      const dono = caixaDe.get(cx.id);
      if (dono && dono !== c.slug) {
        motivo = `a caixa ${cx.id} já é de ${dono}`;
        break;
      }
    }
    const donoDoPrefixo = prefixoDe.get(c.prefixoModelos);
    if (!motivo && donoDoPrefixo && donoDoPrefixo !== c.slug) motivo = `o prefixo ${c.prefixoModelos} já é de ${donoDoPrefixo}`;
    if (motivo) {
      ruins.set(c.slug, motivo);
      continue; // descartada: não reserva caixa nem prefixo
    }
    for (const cx of c.caixas) caixaDe.set(cx.id, c.slug);
    prefixoDe.set(c.prefixoModelos, c.slug);
  }
  return ruins;
}

// ── os mapas derivados (objetos VIVOS: atualizados no lugar) ─────────────────────────────────────

// Por dentro são mapas mutáveis (`aplicarConfigs` os atualiza NO LUGAR); por fora têm o tipo somente-leitura de sempre.
const caixasRegua: Record<number, string> = {};
const caixasCloud: Set<number> = new Set();
const caixasHistorico: Set<number> = new Set();
const gerenteDaCaixa: Record<number, number> = {};
const metaPorCaixa: Record<number, number> = {};
const instanciaCaixa: Record<string, number> = {};
const caixasCapi: Record<number, { slug: string; waba: string; propria?: true }> = {};
/** caixa → unidade de TODAS as caixas que falam com paciente (cloud/evolution), com ou sem lista de automações: só `caixasDaAutomacao` lê */
const caixasTodas: Record<number, string> = {};
const caixasCloudTodas: Set<number> = new Set();
/** caixa → as automações liberadas nela (SÓ as caixas com lista; a caixa que não está aqui roda tudo, como sempre) */
const listaDaCaixa: Record<number, ReadonlySet<string>> = {};
/** caixa → o que é PRÓPRIO dela (só as caixas que têm algum valor próprio): número do Kapso, WABA, prefixo dos modelos */
const proprioDaCaixa: Record<number, { numero: string | null; waba: string | null; prefixo: string | null }> = {};
const usuariosCelular: Set<number> = new Set();
/** caixa → unidade dona (TODAS as caixas, inclusive as de histórico): quem diz de que conta é a caixa. */
const donoDaCaixa: Record<number, string> = {};
/** as caixas marcadas «Sofia só equipe» (só as que falam com paciente) */
const caixasSoEquipe: Set<number> = new Set();

/** caixa → slug da unidade (só caixas que falam com paciente: cloud e evolution). */
export const CAIXAS_REGUA: Readonly<Record<number, string>> = caixasRegua;
/** Caixas de canal WhatsApp Cloud (oficial, via Kapso): fora da janela de 24 h só vai TEMPLATE aprovado. */
export const CAIXAS_CLOUD: ReadonlySet<number> = caixasCloud;
/** Caixas só de HISTÓRICO: arquivo, fora da régua, da agenda, do funil e do Hoje. */
export const CAIXAS_HISTORICO: ReadonlySet<number> = caixasHistorico;
/** caixa → agente gerente no Chatwoot (lead quente parado vai para ela). */
export const GERENTE_DA_CAIXA: Readonly<Record<number, number>> = gerenteDaCaixa;
/** caixa → meta de agendamentos por dia. */
export const META_AGENDAMENTOS_POR_CAIXA: Readonly<Record<number, number>> = metaPorCaixa;
/** instância do Evolution → caixa do Chatwoot. */
export const INSTANCIA_CAIXA: Readonly<Record<string, number>> = instanciaCaixa;
/** caixa (só oficial) → unidade e a WABA da caixa. */
export const CAIXAS_CAPI: Readonly<Record<number, { slug: string; waba: string; propria?: true }>> = caixasCapi;
// `propria`: a WABA é DESTA caixa e não a da unidade — o dataset que a unidade guarda em META_DATASET_ID_<SUFIXO> é o da outra WABA e NÃO vale para ela

let configs: ReadonlyMap<string, ConfigChatwootUnidade> = new Map();

function esvaziar(o: Record<string | number, unknown>): void {
  for (const k of Object.keys(o)) delete o[k];
}

/**
 * Recalcula todos os mapas a partir da lista. Pura em relação ao banco; síncrona do começo ao fim (nenhum `await`), então quem lê
 * os mapas nunca vê um estado pela metade.
 */
export function aplicarConfigs(lista: readonly ConfigChatwootUnidade[]): void {
  esvaziar(caixasRegua);
  esvaziar(gerenteDaCaixa);
  esvaziar(metaPorCaixa);
  esvaziar(instanciaCaixa);
  esvaziar(caixasCapi);
  esvaziar(caixasTodas);
  esvaziar(listaDaCaixa);
  caixasCloudTodas.clear();
  esvaziar(proprioDaCaixa);
  esvaziar(donoDaCaixa);
  caixasSoEquipe.clear();
  caixasCloud.clear();
  caixasHistorico.clear();
  usuariosCelular.clear();
  const porSlug = new Map<string, ConfigChatwootUnidade>();
  for (const c of lista) {
    porSlug.set(c.slug, c);
    if (c.usuarioCelularId) usuariosCelular.add(c.usuarioCelularId);
    for (const cx of c.caixas) {
      donoDaCaixa[cx.id] = c.slug;
      if (cx.kapsoPhoneNumberId || cx.wabaId || cx.prefixoModelos) proprioDaCaixa[cx.id] = { numero: cx.kapsoPhoneNumberId ?? null, waba: cx.wabaId ?? null, prefixo: cx.prefixoModelos ?? null };
      if (cx.tipo === 'historico') {
        caixasHistorico.add(cx.id);
        continue;
      }
      caixasTodas[cx.id] = c.slug;
      if (cx.soEquipe === true) caixasSoEquipe.add(cx.id); // só marca: a caixa segue em TODOS os mapas abaixo (é o que a distingue de `automacoes`)
      if (cx.tipo === 'cloud') caixasCloudTodas.add(cx.id);
      // caixa COM LISTA de automações: fica FORA dos mapas que o resto do sistema lê (régua, rotinas, vigia, demora, tarefas, avisos, disparos…) — quem precisa
      // dela (a Sofia, o CAPI, a origem, a agenda) a pede por `caixasDaAutomacao(<id>)`. Sem lista: tudo como sempre.
      const liberadas = Array.isArray(cx.automacoes) ? new Set(cx.automacoes.map(String)) : null;
      if (liberadas) listaDaCaixa[cx.id] = liberadas;
      else caixasRegua[cx.id] = c.slug;
      // a gerente da unidade vale em toda caixa (é para ela que a Sofia passa a conversa quando não há atendente); a META de agendamentos é da UNIDADE: a caixa com lista (o 0153) não a herda, senão o painel «Hoje» somaria a meta duas vezes
      if (c.gerenteId) gerenteDaCaixa[cx.id] = c.gerenteId;
      if (!liberadas && c.metaAgendamentosDia) metaPorCaixa[cx.id] = c.metaAgendamentosDia;
      if (cx.tipo === 'cloud') {
        if (!liberadas) caixasCloud.add(cx.id);
        // a WABA da CAIXA (o 0153 é de outra WABA que o 5883): o CAPI desta caixa sai por ela, nunca pela da unidade
        const waba = cx.wabaId ?? c.wabaId;
        if (waba && (!liberadas || liberadas.has('chatwoot-capi'))) caixasCapi[cx.id] = { slug: c.slug, waba, ...(cx.wabaId && cx.wabaId !== c.wabaId ? { propria: true as const } : {}) };
      }
      if (cx.tipo === 'evolution' && cx.instanciaEvolution) instanciaCaixa[cx.instanciaEvolution] = cx.id;
    }
  }
  configs = porSlug;
}

aplicarConfigs([SEMENTE_PARAUAPEBAS]);

// ── leitura ───────────────────────────────────────────────────────────────────────────────────────

export function configDaUnidade(slug: string): ConfigChatwootUnidade | undefined {
  return configs.get(slug);
}

/**
 * A unidade está em MODO DEMONSTRAÇÃO (chave explícita `demo: true` na configuração dela)? Unidade desconhecida, descartada por configuração inválida ou sem a chave: NÃO.
 * Quem protege o mundo de fora (franquia, Meta, Asaas) pergunta aqui; a pergunta é síncrona e sem banco.
 */
export function ehUnidadeDemo(slug: string | null | undefined): boolean {
  return !!slug && configs.get(slug)?.dadosModelos.demo === true;
}

/**
 * O slug PARECE de demonstração (`demo-…`, `…-demo`, ou o nome antigo `clinica-demonstracao`)? Só pelo nome: não depende da configuração carregada em memória.
 */
export function slugDeDemonstracao(slug: string | null | undefined): boolean {
  const s = String(slug ?? '').toLowerCase();
  return s === 'clinica-demonstracao' || /^demo-|-demo$/.test(s);
}

/**
 * A unidade é de demonstração PELO CADASTRO, sem depender da configuração do Chatwoot em memória (que pode estar velha, fora do ar ou ainda sem `demo: true`): vale a chave `demo: true`
 * carregada, OU o slug de demonstração, OU a franquia de mentira (endereço de domínio `.invalid`, reservado, nunca resolve). É o que as travas de relatório e de lista da rede usam.
 */
export function ehDemonstracaoPeloCadastro(u: { slug?: string | null; spineBaseUrl?: string | null }): boolean {
  if (ehUnidadeDemo(u.slug) || slugDeDemonstracao(u.slug)) return true;
  try {
    return new URL(String(u.spineBaseUrl ?? '')).hostname.toLowerCase().endsWith('.invalid');
  } catch {
    return false;
  }
}

/** As unidades em modo demonstração que o servidor tem carregadas agora (slugs, em ordem). */
export function unidadesDemo(): string[] {
  return [...configs.values()].filter((c) => c.dadosModelos.demo === true).map((c) => c.slug).sort();
}

export function unidadesConfiguradas(): ConfigChatwootUnidade[] {
  return [...configs.values()];
}

/**
 * A conta do Chatwoot da unidade. TRÊS respostas, e a diferença importa:
 *  - um número: a conta própria da unidade;
 *  - `null`: a unidade existe e mora na conta do AMBIENTE (`CHATWOOT_CONTA_ID`, a 1) — Parauapebas;
 *  - `undefined`: unidade DESCONHECIDA (ou cuja configuração foi descartada por `conta_id` inválido, caixa ou prefixo repetido). Quem recebe
 *    `undefined` RECUSA e não chama o Chatwoot: tratar como «conta do ambiente» faria a escrita de uma clínica cair na conta de outra.
 */
export function contaDaUnidade(slug: string): number | null | undefined {
  const c = configs.get(slug);
  if (!c) return undefined;
  if (c.contaId === null || c.contaId === undefined) return null;
  return Number.isInteger(c.contaId) && c.contaId > 0 ? c.contaId : undefined; // conta_id inválido nunca vira «conta do ambiente»
}

/** A unidade dona da caixa (qualquer tipo, inclusive histórico), ou `undefined`. */
/** A caixa fala com paciente de alguma unidade (cloud/evolution), COM ou sem lista de automações? Devolve o slug. (CAIXAS_REGUA só tem as caixas SEM lista: a de anúncios fica de fora dela.) */
export function unidadeDaCaixaDePaciente(caixa: number): string | undefined {
  return caixasTodas[caixa];
}

export function unidadeDaCaixa(caixa: number): string | undefined {
  return donoDaCaixa[caixa];
}

/**
 * TODA caixa de WhatsApp OFICIAL (Cloud/Kapso) que fala com paciente, COM ou SEM lista de automações, com o número do Kapso dela. É o que o alarme de número caído vigia:
 * a lista (`automacoes`) só decide régua e rotinas, nunca se o número está de pé — `CAIXAS_REGUA`/`CAIXAS_CLOUD` deixam de fora a caixa com lista (o 0153 de Parauapebas) e
 * por isso o vigia de caixa nunca a viu. Caixa de histórico, Evolution e caixa sem número do Kapso (a da clínica de demonstração) não entram.
 */
export function caixasOficiaisDePaciente(): Array<{ caixa: number; slug: string; numero: string }> {
  const l: Array<{ caixa: number; slug: string; numero: string }> = [];
  for (const caixa of caixasCloudTodas) {
    const slug = caixasTodas[caixa];
    const numero = numeroDaCaixa(caixa);
    if (slug && numero) l.push({ caixa, slug, numero });
  }
  return l.sort((a, b) => a.caixa - b.caixa);
}

/**
 * Esta automação roda NESTA caixa? Caixa sem lista (as de sempre): sim, toda automação da unidade. Caixa com lista: só as listadas. Caixa que não fala com
 * paciente (histórico) ou de ninguém: não. O estado da automação na UNIDADE (ligado/seco/desligado) continua mandando: isto só diz se a CAIXA entra.
 */
export function automacaoNaCaixa(caixa: number, id: string): boolean {
  if (!caixasTodas[caixa]) return false;
  const lista = listaDaCaixa[caixa];
  return !lista || lista.has(id);
}

/**
 * A caixa está marcada «Sofia só equipe»? Sim = a Sofia não responde paciente nela (nem pelo timer, nem pela retomada, nem pela espera perdida); o resto da caixa (régua, demora, vigia, transcrição, leitura de
 * anexo, sugestão ao atendente) segue como é. Caixa desconhecida, de histórico ou sem a marca: não.
 */
export function sofiaSoEquipeNaCaixa(caixa: number): boolean {
  return caixasSoEquipe.has(caixa);
}

/** As caixas marcadas «Sofia só equipe» que o servidor tem carregadas agora (números, em ordem): é o que o log de «caixas só equipe carregadas» confere. */
export function caixasSoEquipeCarregadas(): number[] {
  return [...caixasSoEquipe].sort((a, b) => a - b);
}

/**
 * Esta caixa CITA esta automação na lista dela, explicitamente? Diferente de `automacaoNaCaixa`: caixa SEM lista devolve FALSE aqui (lá devolve true, «roda tudo»). Serve às chaves
 * que valem SÓ nas caixas que as pedem pelo nome (hoje: `chatwoot-ja-respondido`; só vale onde a lista da caixa a cita). Caixa de histórico ou de ninguém nunca tem lista carregada (`aplicarConfigs` só a guarda para caixa que fala com paciente): false.
 */
export function caixaListaAutomacao(caixa: number, id: string): boolean {
  return listaDaCaixa[caixa]?.has(id) === true;
}

/** As caixas COM lista de automações e o que cada uma roda (ids em ordem): o que o servidor tem carregado agora. É o que o log de «caixas carregadas» e o `aplicar` do script conferem. */
export function listasDasCaixas(): Record<number, string[]> {
  const o: Record<number, string[]> = {};
  for (const [cx, l] of Object.entries(listaDaCaixa)) o[Number(cx)] = [...l].sort();
  return o;
}

/** A lista de automações da caixa; null = a caixa roda tudo (sem lista). */
export function automacoesDaCaixa(caixa: number): readonly string[] | null {
  const l = listaDaCaixa[caixa];
  return l ? [...l] : null;
}

/** caixa → unidade das caixas em que ESTA automação roda (as sem lista, mais as que a listam). É o mapa que o ponto de entrada de uma automação deve ler. */
export function caixasDaAutomacao(id: string): Readonly<Record<number, string>> {
  const o: Record<number, string> = {};
  for (const [c, slug] of Object.entries(caixasTodas)) if (automacaoNaCaixa(Number(c), id)) o[Number(c)] = slug;
  return o;
}

/** As caixas de WhatsApp oficial em que ESTA automação roda. */
export function caixasCloudDaAutomacao(id: string): ReadonlySet<number> {
  return new Set([...caixasCloudTodas].filter((c) => automacaoNaCaixa(c, id)));
}

/** A conta da CAIXA (pela unidade dona): número, `null` = a do ambiente, `undefined` = caixa que nenhuma unidade configurada tem (recusar). */
export function contaDaCaixa(caixa: number): number | null | undefined {
  const slug = donoDaCaixa[caixa];
  return slug ? contaDaUnidade(slug) : undefined;
}

/**
 * As contas EXPLÍCITAS (as que têm unidade apontando para elas), sem repetir. Quem precisa da lista completa soma a do ambiente
 * (`contaChatwootDoAmbiente`): `contasDoChatwoot` em `mcp-remoto/chatwoot.ts`.
 */
export function contasExplicitas(): number[] {
  const l: number[] = [];
  for (const c of configs.values()) if (c.contaId && !l.includes(c.contaId)) l.push(c.contaId);
  return l;
}

/**
 * As caixas das unidades que moram na conta `contaId` (`contaDoAmbiente` = o número da conta do ambiente, que é a das unidades sem conta
 * própria). Serve a quem guarda dado por (caixa, conversa): o id da conversa é POR CONTA, a caixa é única na instalação.
 */
export function caixasDaConta(contaId: number, contaDoAmbiente: number | null): number[] {
  const l: number[] = [];
  for (const c of configs.values()) if ((c.contaId ?? contaDoAmbiente) === contaId) for (const x of c.caixas) if (!l.includes(x.id)) l.push(x.id);
  return l;
}

/** As caixas das unidades que NÃO moram na conta do ambiente (de contas próprias). */
export function caixasDeContasProprias(): number[] {
  const l: number[] = [];
  for (const c of configs.values()) if (c.contaId) for (const x of c.caixas) if (!l.includes(x.id)) l.push(x.id);
  return l;
}

/** O domínio dos CRMs das clínicas: <subdominio>.doutordigitalconsultoria.com. */
export const DOMINIO_DOS_CRMS = 'doutordigitalconsultoria.com';

/** Subdomínio aceito: o mesmo formato de `problemasDaConfig` (minúsculas e dígitos), nunca algo que vire caminho, porta ou outro host. */
export const subdominioValido = (s: unknown): s is string => typeof s === 'string' && /^[a-z0-9]{3,40}$/.test(s);

/**
 * TODA linha de `unit_chatwoot` com subdomínio, MESMO a que ainda não vale como configuração (sem caixa = inerte: os workers a ignoram, e continuam ignorando).
 * O endereço da clínica existe desde o dia em que a conta foi criada (Timbó, conta 3, 25/11/2026): as telas por iframe têm de aceitar a origem dele
 * (o `menu.js` também precisará da conta dele: outro PR). Só leitura de endereço; não entra em `configDaUnidade` nem em nenhum mapa de caixa.
 */
let dominiosDasLinhas: ReadonlyArray<{ subdominio: string; contaId: number | null }> = [];
export function aplicarDominios(linhas: ReadonlyArray<{ subdominio?: string | null; contaId?: number | null }>): void {
  // todas as linhas, repetidas inclusive: o mapa decide o que é ambíguo
  dominiosDasLinhas = linhas.filter((l) => subdominioValido(l.subdominio)).map((l) => ({ subdominio: l.subdominio as string, contaId: Number.isInteger(l.contaId) && (l.contaId as number) > 0 ? (l.contaId as number) : null }));
}

/**
 * subdomínio → conta, das clínicas válidas E das inertes (o `menu.js` leva só isto: subdomínio e número). Conta nula = a do ambiente (`contaDoAmbiente`) SÓ para a
 * configuração válida (Parauapebas, que mora na conta do ambiente); uma linha crua sem conta própria NUNCA é atribuída à conta do ambiente (ficaria com os dados de
 * outra clínica). Subdomínio repetido com contas diferentes é ambíguo: fica de fora.
 */
export function dominiosDasClinicas(contaDoAmbiente: number | null): Record<string, number> {
  const contas = new Map<string, Set<number>>();
  // `comAmbiente`: só a configuração VÁLIDA usa «conta nula = a do ambiente» (é a regra da semente de Parauapebas); linha crua sem conta própria fica de fora
  const pôr = (sub: string | null | undefined, conta: number | null | undefined, comAmbiente: boolean): void => {
    if (!subdominioValido(sub)) return;
    const c = conta ?? (comAmbiente ? contaDoAmbiente : null);
    if (typeof c !== 'number' || !Number.isInteger(c) || c <= 0) return;
    contas.set(sub, (contas.get(sub) ?? new Set<number>()).add(c));
  };
  for (const c of dominiosDasLinhas) pôr(c.subdominio, c.contaId, false);
  for (const c of configs.values()) pôr(c.subdominio, c.contaId, true);
  const m: Record<string, number> = {};
  // o mesmo subdomínio com contas diferentes (linhas ou configurações) é ambíguo: fica de fora, nunca decide pela ordem
  for (const [sub, set] of contas) if (set.size === 1) m[sub] = [...set][0]!;
  return m;
}

/** As origens https dos CRMs das clínicas CADASTRADAS (subdomínio gravado em `unit_chatwoot`, com ou sem caixa). Quem não tem subdomínio não entra. */
export function origensDasClinicas(): string[] {
  const subs = new Set<string>([...configs.values()].map((c) => c.subdominio).filter(subdominioValido));
  for (const d of dominiosDasLinhas) subs.add(d.subdominio);
  return [...subs].map((s) => `https://${s}.${DOMINIO_DOS_CRMS}`).sort();
}

/** As unidades SEM conta própria (as da conta do ambiente), em ordem alfabética. */
export function unidadesSemConta(): string[] {
  return [...configs.values()].filter((c) => c.contaId === null || c.contaId === undefined).map((c) => c.slug).sort();
}

/** As unidades que moram na conta própria `contaId`, em ordem ALFABÉTICA do slug (a mesma em toda chamada: quem pega a primeira pega sempre a mesma). */
export function unidadesDaConta(contaId: number): string[] {
  return [...configs.values()].filter((c) => c.contaId === contaId).map((c) => c.slug).sort();
}

/**
 * O usuário é o "📱 Celular da unidade" DESTA unidade? Cada clínica tem o seu usuário (na conta dela): o do celular de uma não é «celular» na
 * conversa de outra, mesmo que alguém configure o mesmo id nas duas por engano. Unidade desconhecida: nunca é celular.
 */
export function ehUsuarioCelular(id: number | null | undefined, slug: string): boolean {
  const u = configs.get(slug)?.usuarioCelularId;
  return typeof id === 'number' && typeof u === 'number' && u === id;
}

/**
 * `doutor-hernia-parauapebas` → `PARAUAPEBAS` (o sufixo das variáveis do rastreio). Unidade com configuração usa o sufixo dela;
 * sem configuração, a regra de sempre (tira o "doutor-hernia-" do começo).
 */
export function sufixoEnvDaUnidade(slug: string): string {
  const c = configs.get(slug);
  if (c) return c.envSufixo;
  return slug.replace(/^doutor-hernia-/, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
}

/**
 * O `phone_number_id` do Kapso DA CAIXA: o próprio dela, ou o da unidade dona quando a caixa não tem número próprio. null = caixa que não é WhatsApp Cloud
 * (Evolution, histórico, Instagram…), de nenhuma unidade configurada, ou sem número em lugar nenhum. Nunca cai no número de OUTRA unidade.
 */
export function numeroDaCaixa(caixa: number): string | null {
  const slug = donoDaCaixa[caixa];
  if (!slug) return null;
  const cfg = configs.get(slug);
  if (cfg?.caixas.find((x) => x.id === caixa)?.tipo !== 'cloud') return null;
  return proprioDaCaixa[caixa]?.numero ?? cfg.kapsoPhoneNumberId ?? null;
}

/** A WABA DA CAIXA (a própria, ou a da unidade). null = a caixa não tem. */
export function wabaDaCaixa(caixa: number): string | null {
  const slug = donoDaCaixa[caixa];
  if (!slug) return null;
  return proprioDaCaixa[caixa]?.waba ?? configs.get(slug)?.wabaId ?? null;
}

/** O prefixo dos modelos NESTA caixa (o próprio, ou o da unidade). undefined = caixa de nenhuma unidade configurada. */
export function prefixoDaCaixa(caixa: number): string | undefined {
  const slug = donoDaCaixa[caixa];
  if (!slug) return undefined;
  return proprioDaCaixa[caixa]?.prefixo ?? configs.get(slug)?.prefixoModelos;
}

/** Os `phone_number_id` do Kapso de todas as unidades configuradas E das caixas com número próprio (sem repetir). */
export function numerosDoKapsoConfigurados(): string[] {
  const l: string[] = [];
  const somar = (n: string | null | undefined) => {
    if (n && !l.includes(n)) l.push(n);
  };
  for (const c of configs.values()) {
    somar(c.kapsoPhoneNumberId);
    for (const cx of c.caixas) if (cx.tipo === 'cloud') somar(cx.kapsoPhoneNumberId);
  }
  return l;
}

/** Dos números das unidades configuradas, os que NÃO estão na lista dada (a variável de ambiente que manda sobre a configuração). */
export function numerosForaDaLista(lista: readonly string[]): string[] {
  return numerosDoKapsoConfigurados().filter((n) => !lista.includes(n));
}

/** O nome do modelo na Meta: o nome base da régua (`parau_x`) com o prefixo da unidade. */
export const PREFIXO_BASE_DOS_MODELOS = 'parau_';
export function nomeDoModeloNaMeta(nomeBase: string, prefixoDaUnidade: string | undefined | null): string {
  if (!prefixoDaUnidade || prefixoDaUnidade === PREFIXO_BASE_DOS_MODELOS) return nomeBase;
  return nomeBase.startsWith(PREFIXO_BASE_DOS_MODELOS) ? prefixoDaUnidade + nomeBase.slice(PREFIXO_BASE_DOS_MODELOS.length) : nomeBase;
}

const FORMATO_DO_PREFIXO = /^[a-z][a-z0-9]{1,15}_$/;

/**
 * O prefixo curto dos modelos da Kapso NESTA caixa (`dadosModelos.prefixoMetaCurto`). undefined quando: a caixa não é de unidade nenhuma; a caixa tem prefixo PRÓPRIO
 * (outra WABA, outra convenção de nome: o curto da unidade não vale nela); o valor é inválido; ou OUTRA unidade usa o mesmo curto (não dá para saber de quem é o modelo).
 */
export function prefixoCurtoDaCaixa(caixa: number): string | undefined {
  const slug = donoDaCaixa[caixa];
  if (!slug || proprioDaCaixa[caixa]?.prefixo) return undefined;
  return prefixoCurtoDaUnidade(slug);
}

export function prefixoCurtoDaUnidade(slug: string): string | undefined {
  const curto = configs.get(slug)?.dadosModelos?.prefixoMetaCurto;
  if (typeof curto !== 'string' || !FORMATO_DO_PREFIXO.test(curto)) return undefined;
  for (const [outro, c] of configs) if (outro !== slug && (c.dadosModelos?.prefixoMetaCurto === curto || c.prefixoModelos === curto)) return undefined;
  return curto;
}

/** Os 6 caracteres que a Kapso põe no fim do nome de um modelo criado por ela. */
const SUFIXO_DA_KAPSO = /^[a-z0-9]{6}$/;

/**
 * O nome REAL do modelo na Meta, dentre os aprovados da caixa. Ordem: (1) o nome da régua com o prefixo da unidade (`imperatriz_consulta_lembrete_vespera`, o de sempre);
 * (2) só se a unidade tem `prefixoCurto`: `<curto><chave>` (`imp_espera_caro`) e `<curto><chave>_<6 letras/dígitos>` (`imp_consulta_lembrete_vespera_5avbzs`). A cauda tem de ter
 * EXATAMENTE 6 caracteres sem «_», então `consulta_falta` nunca pega `imp_consulta_falta_48h_aq2cmt`. Mais de uma versão aprovada da mesma chave: a que pede
 * `variaveis` variáveis, depois a primeira em ordem alfabética (decisão estável entre ciclos). Nenhuma achada: devolve (1), que é o que a mensagem «não aprovado» cita. Puro.
 */
export function nomeDoModeloAprovado(nomeBase: string, prefixoDaUnidade: string | undefined | null, prefixoCurto: string | undefined | null, aprovados: ReadonlyMap<string, number | null>, variaveis?: number): string {
  const exato = nomeDoModeloNaMeta(nomeBase, prefixoDaUnidade);
  if (aprovados.has(exato) || !prefixoCurto || !FORMATO_DO_PREFIXO.test(prefixoCurto) || !nomeBase.startsWith(PREFIXO_BASE_DOS_MODELOS)) return exato;
  const alvo = prefixoCurto + nomeBase.slice(PREFIXO_BASE_DOS_MODELOS.length);
  if (aprovados.has(alvo)) return alvo;
  const candidatos = [...aprovados.keys()].filter((n) => n.startsWith(`${alvo}_`) && SUFIXO_DA_KAPSO.test(n.slice(alvo.length + 1))).sort();
  if (!candidatos.length) return exato;
  return candidatos.find((n) => variaveis !== undefined && aprovados.get(n) === variaveis) ?? candidatos[0]!;
}

// ── do banco para a configuração (puro) ──────────────────────────────────────────────────────────

export type LinhaDoBanco = {
  unitId: string;
  /** coluna nova (passo 1): linha lida antes dela existir vem sem o campo */
  contaId?: number | null;
  subdominio?: string | null;
  /** coluna nova (etapas por conta): ver `chatwoot-etapas.ts` */
  etapas?: unknown;
  /** coluna nova (janela da régua por unidade): ver `chatwoot-regua-janela.ts`; linha lida antes dela existir vem sem o campo */
  reguaJanela?: unknown;
  prefixoModelos: string;
  usuarioCelularId: number | null;
  gerenteId: number | null;
  metaAgendamentosDia: number | null;
  kapsoPhoneNumberId: string | null;
  wabaId: string | null;
  envSufixo: string;
  dadosModelos: unknown;
  unit: { slug: string };
  /** `kapsoPhoneNumberId`/`wabaId`/`prefixoModelos`: colunas novas da caixa (linha lida antes delas existirem vem sem o campo) */
  caixas: Array<{ caixaId: number; tipo: string; instanciaEvolution: string | null; kapsoPhoneNumberId?: string | null; wabaId?: string | null; prefixoModelos?: string | null; automacoes?: string[] | null; sofiaSoEquipe?: boolean | null }>;
};

export function configDaLinha(l: LinhaDoBanco): ConfigChatwootUnidade {
  const d = (l.dadosModelos && typeof l.dadosModelos === 'object' ? l.dadosModelos : {}) as Partial<DadosDosModelos>;
  // janela de follow-up: só entra se for VÁLIDA (a inválida some e a unidade segue com a de sempre, nunca uma janela absurda); sem ela o objeto é IDÊNTICO ao de antes
  const janela = lerJanelaConfigurada(l.reguaJanela);
  return {
    ...(janela ? { reguaJanela: janela } : {}),
    slug: l.unit.slug,
    contaId: l.contaId ?? null,
    subdominio: l.subdominio ?? null,
    prefixoModelos: l.prefixoModelos,
    usuarioCelularId: l.usuarioCelularId,
    gerenteId: l.gerenteId,
    metaAgendamentosDia: l.metaAgendamentosDia,
    kapsoPhoneNumberId: l.kapsoPhoneNumberId,
    wabaId: l.wabaId,
    envSufixo: l.envSufixo,
    dadosModelos: {
      nome: String(d.nome ?? ''),
      cidade: String(d.cidade ?? ''),
      endereco: String(d.endereco ?? ''),
      mapa: String(d.mapa ?? ''),
      ...(d.telefone ? { telefone: String(d.telefone) } : {}),
      ...(d.valorConsulta ? { valorConsulta: String(d.valorConsulta) } : {}),
      ...(d.valorComSinal ? { valorComSinal: String(d.valorComSinal) } : {}),
      // o prefixo curto da Kapso só entra no formato certo; fora dele a chave some (a unidade segue com o nome exato, como sempre)
      ...(typeof d.prefixoMetaCurto === 'string' && FORMATO_DO_PREFIXO.test(d.prefixoMetaCurto) ? { prefixoMetaCurto: d.prefixoMetaCurto } : {}),
      // só o booleano `true` de verdade liga a demonstração (ver DadosDosModelos.demo)
      ...(d.demo === true ? { demo: true as const } : {}),
      ...(d.demo === true && typeof d.demoProfissional === 'string' && d.demoProfissional.trim() ? { demoProfissional: d.demoProfissional.trim().slice(0, 80) } : {}),
    },
    caixas: l.caixas.map((x) => ({
      id: x.caixaId,
      tipo: x.tipo as TipoDeCaixa,
      instanciaEvolution: x.instanciaEvolution,
      // só entram os valores próprios que existem: a caixa sem eles continua IGUAL ao que sempre foi (deepEqual dos testes antigos)
      ...(x.kapsoPhoneNumberId ? { kapsoPhoneNumberId: x.kapsoPhoneNumberId } : {}),
      ...(x.wabaId ? { wabaId: x.wabaId } : {}),
      ...(x.prefixoModelos ? { prefixoModelos: x.prefixoModelos } : {}),
      // lista de automações da caixa: SÓ a coluna NULL (ou ausente) = sem a chave (a caixa roda tudo, IDÊNTICA à de antes). Qualquer outra coisa é uma lista que alguém
      // quis pôr: um nome malformado é DESCARTADO e um valor que nem é lista (texto, objeto) vira lista VAZIA (nada roda na caixa). Nunca vira «problema» da configuração
      // (derrubaria a unidade inteira para a semente) e nunca solta a caixa: lista menor liga MENOS.
      ...(x.automacoes === null || x.automacoes === undefined
        ? {}
        : { automacoes: Array.isArray(x.automacoes) ? [...new Set(x.automacoes.map((a) => String(a).trim()).filter((a) => /^[a-z0-9][a-z0-9-]{1,58}$/.test(a)))] : [] }),
      // «Sofia só equipe»: só o `true` de verdade entra (a coluna é boolean not null; null/ausente/qualquer outra coisa = a caixa como sempre foi, IDÊNTICA à de antes)
      ...(x.sofiaSoEquipe === true ? { soEquipe: true as const } : {}),
    })),
  };
}

/**
 * As linhas cujo ENDEREÇO entra nas origens aceitas além das configurações vivas: só a INERTE (o ÚNICO problema é «sem nenhuma caixa» — a clínica já existe, falta ligar o canal)
 * e que não colide com ninguém: o prefixo dos modelos não pode ser de OUTRA unidade viva (nem de outra inerte que veio antes, por slug) — a mesma regra que descarta uma
 * configuração em `mesclarComSemente`. Linha VÁLIDA mas descartada por conflito (prefixo ou caixa repetidos) NÃO entra: o sistema a ignorou, não é origem confiável.
 * Quem já está viva (`vivas`) entra pelas configurações, não por aqui.
 */
export function linhasInertasSemConflito(linhas: readonly LinhaDoBanco[], vivas: readonly ConfigChatwootUnidade[]): LinhaDoBanco[] {
  const vivasPorSlug = new Set(vivas.map((c) => c.slug));
  const prefixoDe = new Map<string, string>(vivas.map((c) => [c.prefixoModelos, c.slug]));
  const inertas = linhas
    .map((l) => ({ l, c: configDaLinha(l) }))
    .filter(({ c }) => {
      const p = problemasDaConfig(c);
      return p.length > 0 && p.every((m) => m === 'sem nenhuma caixa') && !vivasPorSlug.has(c.slug);
    })
    .sort((a, b) => (a.c.slug < b.c.slug ? -1 : a.c.slug > b.c.slug ? 1 : 0));
  const aceitas: LinhaDoBanco[] = [];
  for (const { l, c } of inertas) {
    const dono = prefixoDe.get(c.prefixoModelos);
    if (dono && dono !== c.slug) continue; // o prefixo já é de outra unidade
    prefixoDe.set(c.prefixoModelos, c.slug);
    aceitas.push(l);
  }
  return aceitas;
}

/** A lista final: o que está no banco (válido) + a semente de Parauapebas se o banco não tem linha válida para ela. */
export function mesclarComSemente(doBanco: readonly ConfigChatwootUnidade[], aviso: (msg: string, slug: string) => void = () => {}): ConfigChatwootUnidade[] {
  const validas: ConfigChatwootUnidade[] = [];
  for (const c of doBanco) {
    const p = problemasDaConfig(c);
    if (p.length) aviso(`configuração ignorada: ${p.join('; ')}`, c.slug);
    else validas.push(c);
  }
  // ORDEM FIXA (o `findMany` não tem ordem): Parauapebas primeiro (a linha do banco, se for válida; senão a semente), depois as outras por slug.
  // Assim uma linha nova nunca derruba a unidade que já está no ar por causa de um conflito de caixa ou de prefixo.
  const propria = validas.find((c) => c.slug === SEMENTE_PARAUAPEBAS.slug) ?? SEMENTE_PARAUAPEBAS;
  const outras = validas.filter((c) => c.slug !== SEMENTE_PARAUAPEBAS.slug).sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const lista = [propria, ...outras];
  const ruins = conflitosEntreUnidades(lista);
  for (const [slug, motivo] of ruins) aviso(`configuração ignorada: ${motivo}`, slug);
  return lista.filter((c) => !ruins.has(c.slug));
}

