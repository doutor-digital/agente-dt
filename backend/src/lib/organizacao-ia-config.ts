/**
 * Os parâmetros da organização do cartão pela IA, POR UNIDADE (Salto e Tatuí, 22/12/2026).
 *
 * NENHUM VALOR DE REGRA FICA FIXO NO CÓDIGO DE PRODUÇÃO. As respostas da Dra. Luana podem mudar o que se sugeriu; por isso:
 *  - o valor mora em `units.pipeline_intents.organizacao_ia` (JSON; muda por SQL, sem deploy; mesmo lugar de `origem_por_texto`);
 *  - EM PRODUÇÃO (`parametrosParaProducao`) a automação só roda se `parametros_confirmados` for `true` e TODA chave estiver presente e
 *    válida. Sem isso ela não lê conversa, não chama a IA e não grava nada — nem em seco. Assim o dia em seco e os exemplos só
 *    começam depois que o João carregar os parâmetros dela (`ops/organizacao-ia/parametros.json` + `carregar-parametros.sh`);
 *  - as SUGESTÕES enviadas a ela (`SUGESTOES_DA_UNIDADE`) existem para o arquivo de parâmetros nascer preenchido e para os TESTES
 *    automatizados; produção nunca cai nelas por omissão.
 */

/** Minúscula, sem acento, só letras e números separados por espaço (cópia local: este arquivo não pode puxar o servidor, o script de parâmetros o importa). */
export function normalizarTexto(s: string | null | undefined): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export interface ConfigDaUnidade {
  /** cidades que a clínica atende (como escritas; a comparação é sem acento e caixa). Vazia = nenhuma cidade conta como «da região» (ninguém é Quente). */
  cidades: string[];
  /** dores EXTRAS que também contam como «a dor que a clínica trata» (além de coluna/hérnia/ciático). Vazia = só coluna. */
  doresExtras: string[];
  /** horas desde a última mensagem do paciente, sem o paciente dizer nada além do anúncio, para PERDIDO «Não interagiu» */
  horasNaoInteragiu: number;
  /** dias sem mensagem, de quem conversou e parou, para PERDIDO «Não deu continuidade ao atendimento» */
  diasNaoDeuContinuidade: number;
  /** horas do paciente calado antes de PERDIDO por «sem dinheiro» ou «só plano de saúde» (fechar no meio da conversa não vale) */
  horasEncerrado: number;
  /** dias até «Retomar em» quando o paciente não deu data; null = sem data combinada não se preenche «Retomar em» (Dra. Luana, 29/12) */
  diasRetomarPadrao: number | null;
  /** teto da data que o paciente dá para voltar */
  maxDiasRetomar: number;
  /** hora local (HH:MM) da varredura do fim do dia; null = fim da agenda da clínica + 30 min */
  horaVarreduraFinal: string | null;
  /** deixa uma nota curta no cartão dizendo o que mudou */
  notaNoCartao: boolean;
  /** reescreve «Quente» que já está no cartão e a conversa não sustenta */
  rebaixaQuente: boolean;
  /** «Não interagiu» exige que a clínica tenha falado (senão o paciente está esperando resposta, não ignorando) */
  exigeRespostaDaClinica: boolean;
  /** o que fazer com quem diz «sem dinheiro agora»: `voltando` («vou me organizar») e `encerrou` (desistiu) — `espera`/`perdido` ou `nada` */
  regraDinheiro: { voltando: 'espera' | 'nada'; encerrou: 'perdido' | 'nada' };
  /** o que fazer com quem só aceita plano de saúde */
  regraPlano: 'perdido' | 'nada';
  /** os motivos de perda (nome EXATO do motivo de perda da Kommo e da opção do ⊘ Motivo do não agendamento) */
  motivos: { naoInteragiu: string; naoDeuContinuidade: string; semCondicoes: string; planoDeSaude: string };
  /** as opções do ⊘ Motivo da espera */
  motivosDaEspera: { vaiDecidir: string; financeiro: string };
  /** grupo de WhatsApp da secretária (…@g.us) para o relatório de ajustes; OPCIONAL: sem ele nada é enviado */
  grupoDoRelatorio: string | null;
}

/** As SUGESTÕES enviadas à Dra. Luana. Tatuí: lista de cidades vazia, à espera dela. Só para o arquivo de parâmetros e para teste. */
export const SUGESTOES_DA_UNIDADE: Readonly<Record<string, ConfigDaUnidade>> = {
  'doutor-hernia-salto': { ...sugestao(['Salto', 'Itu', 'Indaiatuba', 'Itupeva']), grupoDoRelatorio: '120363415681041746@g.us' },
  'doutor-hernia-tatui': sugestao([]),
};

function sugestao(cidades: string[]): ConfigDaUnidade {
  return {
    cidades,
    doresExtras: [],
    horasNaoInteragiu: 24,
    diasNaoDeuContinuidade: 3,
    horasEncerrado: 24,
    diasRetomarPadrao: 7,
    maxDiasRetomar: 180,
    horaVarreduraFinal: null,
    notaNoCartao: false,
    rebaixaQuente: false,
    exigeRespostaDaClinica: true,
    regraDinheiro: { voltando: 'espera', encerrou: 'perdido' },
    regraPlano: 'perdido',
    motivos: { naoInteragiu: 'Não interagiu', naoDeuContinuidade: 'Não deu continuidade ao atendimento', semCondicoes: 'Sem condições financeira', planoDeSaude: 'Plano de Saúde' },
    motivosDaEspera: { vaiDecidir: 'Vai decidir', financeiro: 'Financeiro agora não' },
    grupoDoRelatorio: null,
  };
}

export const UNIDADES_DA_ORGANIZACAO: readonly string[] = Object.keys(SUGESTOES_DA_UNIDADE);

// ─── o formato do arquivo/JSON (snake_case, em português) ────────────────────────────────────────────────────

/** Cada chave do JSON com o que é — o carregador mostra esta tabela e o arquivo de parâmetros a repete. */
export const CHAVES_DOS_PARAMETROS: ReadonlyArray<{ chave: string; oQueE: string }> = [
  { chave: 'parametros_confirmados', oQueE: 'true só depois que a Dra. Luana respondeu. Enquanto for false a automação NÃO roda (nem em seco).' },
  { chave: 'cidades', oQueE: 'cidades da região atendida (para o Quente). Lista vazia = ninguém é Quente.' },
  { chave: 'dores_extras', oQueE: 'dores além de coluna/hérnia/ciático que contam (ex.: joelho, ombro, quadril, fibromialgia). Vazia = só coluna.' },
  { chave: 'horas_nao_interagiu', oQueE: 'horas desde a última mensagem do paciente, sem ele dizer nada além do anúncio, para PERDIDO «Não interagiu».' },
  { chave: 'dias_nao_deu_continuidade', oQueE: 'dias parado, de quem conversou, para PERDIDO «Não deu continuidade».' },
  { chave: 'horas_encerrado', oQueE: 'horas de silêncio antes de fechar por «sem dinheiro» ou «só plano de saúde».' },
  { chave: 'dias_retomar_padrao', oQueE: 'dias até «Retomar em» quando o paciente não deu data; null = não preenche (vai para EM ESPERA só com o motivo).' },
  { chave: 'max_dias_retomar', oQueE: 'a data que o paciente der só vale até tantos dias; além disso usa o padrão (padrão null = fica sem «Retomar em»).' },
  { chave: 'hora_varredura_final', oQueE: 'hora local «HH:MM» da varredura do fim do dia; null = fim da agenda + 30 min.' },
  { chave: 'nota_no_cartao', oQueE: 'true = deixa uma nota curta no cartão dizendo o que mudou.' },
  { chave: 'rebaixa_quente', oQueE: 'true = pode baixar um «Quente» que a conversa não sustenta (false = nunca rebaixa).' },
  { chave: 'exige_resposta_da_clinica', oQueE: 'true = «Não interagiu» só se a clínica chegou a responder.' },
  { chave: 'sem_dinheiro_voltando', oQueE: '«espera» = EM ESPERA («Retomar em» só se houver data); «nada» = não mexe na etapa.' },
  { chave: 'sem_dinheiro_encerrou', oQueE: '«perdido» = PERDIDO com o motivo de sem condições; «nada» = não mexe na etapa.' },
  { chave: 'so_plano_de_saude', oQueE: '«perdido» = Frio + PERDIDO «Plano de Saúde»; «nada» = não mexe na etapa.' },
  { chave: 'motivo_nao_interagiu', oQueE: 'nome EXATO do motivo de perda (Kommo e ⊘ Motivo do não agendamento).' },
  { chave: 'motivo_nao_deu_continuidade', oQueE: 'idem, para quem conversou e parou.' },
  { chave: 'motivo_sem_condicoes', oQueE: 'idem, para sem dinheiro.' },
  { chave: 'motivo_plano_de_saude', oQueE: 'idem, para só plano de saúde.' },
  { chave: 'espera_vai_decidir', oQueE: 'opção do ⊘ Motivo da espera para «vou pensar / ver com a família».' },
  { chave: 'espera_financeiro', oQueE: 'opção do ⊘ Motivo da espera para «sem dinheiro agora, vou me organizar».' },
  { chave: 'grupo_relatorio', oQueE: 'opcional: grupo da secretária (…@g.us) que recebe o relatório de ajustes; null = ninguém. Só envia com a chave «organizacao-ia-relatorio» ligada.' },
];

export type ResultadoDaConfig = { ok: true; config: ConfigDaUnidade } | { ok: false; motivo: string };

type Bruto = Record<string, unknown>;
const isObj = (v: unknown): v is Bruto => !!v && typeof v === 'object' && !Array.isArray(v);

/** Lê UM objeto de parâmetros (já tirado de `organizacao_ia`). `problemas` junta tudo o que falta ou está inválido; com `problemas` vazio o resultado vale. */
export function lerParametros(j: Bruto): { config: ConfigDaUnidade; problemas: string[] } {
  const problemas: string[] = [];
  const base = sugestao([]); // só para o tipo: cada campo abaixo é exigido do JSON
  const texto = (k: string, max = 80): string => {
    const v = j[k];
    if (typeof v === 'string' && normalizarTexto(v) !== '' && v.trim().length <= max) return v.trim();
    problemas.push(`«${k}»: texto obrigatório (até ${max} letras)`);
    return '';
  };
  const lista = (k: string): string[] => {
    const v = j[k];
    if (Array.isArray(v) && v.every((x) => typeof x === 'string' && normalizarTexto(x) !== '' && x.trim().length <= 60) && v.length <= 60) return v.map((x: string) => x.trim());
    problemas.push(`«${k}»: lista de textos (pode ser vazia: [])`);
    return [];
  };
  const num = (k: string, min: number, max: number): number => {
    const v = j[k];
    if (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max) return v;
    problemas.push(`«${k}»: número entre ${min} e ${max}`);
    return min;
  };
  const bool = (k: string): boolean => {
    const v = j[k];
    if (typeof v === 'boolean') return v;
    problemas.push(`«${k}»: true ou false`);
    return false;
  };
  const opcao = <T extends string>(k: string, validas: readonly T[]): T => {
    const v = j[k];
    if (typeof v === 'string' && (validas as readonly string[]).includes(v)) return v as T;
    problemas.push(`«${k}»: ${validas.map((x) => `«${x}»`).join(' ou ')}`);
    return validas[0];
  };
  let hora: string | null = null;
  if (!('hora_varredura_final' in j)) problemas.push('«hora_varredura_final»: «HH:MM» ou null');
  else if (j.hora_varredura_final === null) hora = null;
  else if (typeof j.hora_varredura_final === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(j.hora_varredura_final)) hora = j.hora_varredura_final;
  else problemas.push('«hora_varredura_final»: «HH:MM» (00:00 a 23:59) ou null');
  const grupo = j.grupo_relatorio ?? null;
  if (grupo !== null && !(typeof grupo === 'string' && /^\d+(-\d+)?@g\.us$/.test(grupo))) problemas.push('«grupo_relatorio»: id de grupo «…@g.us» ou null');
  const config: ConfigDaUnidade = {
    ...base,
    cidades: lista('cidades'),
    doresExtras: lista('dores_extras'),
    horasNaoInteragiu: num('horas_nao_interagiu', 1, 720),
    diasNaoDeuContinuidade: num('dias_nao_deu_continuidade', 1, 90),
    horasEncerrado: num('horas_encerrado', 1, 720),
    // null é resposta válida («não retomar sem nada combinado»); chave AUSENTE continua sendo problema
    diasRetomarPadrao: j.dias_retomar_padrao === null ? null : num('dias_retomar_padrao', 1, 60),
    maxDiasRetomar: num('max_dias_retomar', 7, 365),
    horaVarreduraFinal: hora,
    notaNoCartao: bool('nota_no_cartao'),
    rebaixaQuente: bool('rebaixa_quente'),
    exigeRespostaDaClinica: bool('exige_resposta_da_clinica'),
    regraDinheiro: { voltando: opcao('sem_dinheiro_voltando', ['espera', 'nada'] as const), encerrou: opcao('sem_dinheiro_encerrou', ['perdido', 'nada'] as const) },
    regraPlano: opcao('so_plano_de_saude', ['perdido', 'nada'] as const),
    motivos: { naoInteragiu: texto('motivo_nao_interagiu'), naoDeuContinuidade: texto('motivo_nao_deu_continuidade'), semCondicoes: texto('motivo_sem_condicoes'), planoDeSaude: texto('motivo_plano_de_saude') },
    motivosDaEspera: { vaiDecidir: texto('espera_vai_decidir'), financeiro: texto('espera_financeiro') },
    grupoDoRelatorio: typeof grupo === 'string' ? grupo : null,
  };
  return { config, problemas };
}

/** O objeto de uma unidade no formato do JSON (o inverso de `lerParametros`) — usado para gerar o arquivo de parâmetros e para o teste de ida e volta. */
export function parametrosDe(c: ConfigDaUnidade, confirmados: boolean): Bruto {
  return {
    parametros_confirmados: confirmados,
    cidades: c.cidades,
    dores_extras: c.doresExtras,
    horas_nao_interagiu: c.horasNaoInteragiu,
    dias_nao_deu_continuidade: c.diasNaoDeuContinuidade,
    horas_encerrado: c.horasEncerrado,
    dias_retomar_padrao: c.diasRetomarPadrao,
    max_dias_retomar: c.maxDiasRetomar,
    hora_varredura_final: c.horaVarreduraFinal,
    nota_no_cartao: c.notaNoCartao,
    rebaixa_quente: c.rebaixaQuente,
    exige_resposta_da_clinica: c.exigeRespostaDaClinica,
    sem_dinheiro_voltando: c.regraDinheiro.voltando,
    sem_dinheiro_encerrou: c.regraDinheiro.encerrou,
    so_plano_de_saude: c.regraPlano,
    motivo_nao_interagiu: c.motivos.naoInteragiu,
    motivo_nao_deu_continuidade: c.motivos.naoDeuContinuidade,
    motivo_sem_condicoes: c.motivos.semCondicoes,
    motivo_plano_de_saude: c.motivos.planoDeSaude,
    espera_vai_decidir: c.motivosDaEspera.vaiDecidir,
    espera_financeiro: c.motivosDaEspera.financeiro,
    grupo_relatorio: c.grupoDoRelatorio,
  };
}

/**
 * A config que vale EM PRODUÇÃO: só com `parametros_confirmados: true` e todas as chaves válidas. Qualquer outra coisa (chave ausente, valor
 * inválido, ainda sugestão) = a automação não roda, e o motivo diz o que falta. Unidade fora de Salto/Tatuí: null.
 */
export function parametrosParaProducao(slug: string, pipelineIntents: unknown): ResultadoDaConfig | null {
  if (!SUGESTOES_DA_UNIDADE[slug]) return null;
  const bruto = isObj(pipelineIntents) ? pipelineIntents.organizacao_ia : undefined;
  if (!isObj(bruto)) return { ok: false, motivo: 'aguardando os parâmetros da Dra. Luana: `pipeline_intents.organizacao_ia` não foi carregado' };
  if (bruto.parametros_confirmados !== true) return { ok: false, motivo: 'aguardando os parâmetros da Dra. Luana: `parametros_confirmados` não é true' };
  const { config, problemas } = lerParametros(bruto);
  if (problemas.length) return { ok: false, motivo: `parâmetros incompletos ou inválidos: ${problemas.join('; ')}` };
  return { ok: true, config };
}

/**
 * SÓ PARA TESTE: o que estiver no JSON por cima das SUGESTÕES (chave ausente = sugestão). Produção usa `parametrosParaProducao`, que
 * nunca completa nada sozinha.
 */
export function lerConfigDaUnidade(slug: string, pipelineIntents: unknown): ConfigDaUnidade | null {
  const padrao = SUGESTOES_DA_UNIDADE[slug];
  if (!padrao) return null;
  const bruto = isObj(pipelineIntents) && isObj(pipelineIntents.organizacao_ia) ? (pipelineIntents.organizacao_ia as Bruto) : {};
  const completo = { ...parametrosDe(padrao, true), ...Object.fromEntries(Object.entries(bruto).filter(([, v]) => v !== undefined)) };
  const { config, problemas } = lerParametros(completo);
  if (!problemas.length) return config;
  // valor inválido por cima das sugestões: cai na sugestão daquela chave (comportamento de teste, nunca de produção)
  const limpo: Bruto = { ...parametrosDe(padrao, true) };
  for (const [k, v] of Object.entries(bruto)) {
    if (lerParametros({ ...limpo, [k]: v }).problemas.length === 0) limpo[k] = v;
  }
  return lerParametros(limpo).config;
}
