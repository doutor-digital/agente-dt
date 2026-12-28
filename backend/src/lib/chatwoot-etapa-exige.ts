/**
 * O QUE CADA ETAPA EXIGE PARA ENTRAR (decisão do João, 14/12/2026): «antes do lead ser movimentado pra qualquer etapa, é obrigatório ter os campos preenchidos».
 *
 * É a ÚNICA fonte. Quem usa:
 *  - o GUIA da etapa e a trava do menu «Etapa» (chatwoot-aparencia-guia.ts) e o filtro «Faltam dados» (chatwoot-aparencia-filtros.ts), no navegador;
 *  - a GUARDA do servidor (chatwoot-etapa-guarda.ts) e a lista diária da clínica (chatwoot-faltam-dados-lista.ts).
 * A regra mora num trecho de JavaScript PURO (`LOGICA_EXIGE_JS`) que entra, texto por texto, nos blocos do navegador e roda aqui no servidor pelo mesmo texto (`new Function` sobre uma
 * constante deste arquivo, nunca sobre dado de fora). Assim a tela e o servidor nunca discordam, e não há duas tabelas para manter.
 *
 * As etapas são PAPÉIS (chatwoot-etapas.ts): o servidor traduz o nome que a conta usa para o papel antes de perguntar (`papelDaEtapa`). A tela hoje só conhece o molde da rede.
 * Campo que a conta não tem definido NÃO é exigido (`tem(chave)` é de quem chama). Etapas do funil de tratamento e «Novo lead», «Sofia qualifica» e «Compareceu» não exigem nada.
 *
 * Perdido: o motivo E pelo menos 3 ligações; os motivos de `MOTIVOS_SEM_LIGACOES` passam só com o motivo (não há paciente para ligar de novo).
 */
import { PAPEIS_COMERCIAIS } from './chatwoot-etapas.js';
import { motivosSemLigacoes } from './motivos-canonicos.js';

/** O que a etapa NOVA exige para a conversa entrar nela. A ordem é a que a pessoa vê no cartão. */
export const EXIGE_POR_ETAPA: Readonly<Record<string, readonly string[]>> = {
  Agendado: ['data_consulta', 'hora_consulta', 'categoria_consulta', 'quem_agendou'],
  Confirmado: ['data_consulta', 'hora_consulta'],
  'Pós-consulta': ['motivo_nao_fechamento', 'retomar_em'],
  Fechou: ['valor_fechado', 'programa'],
  Frio: ['motivo_nao_agendamento'],
  Resgate: ['retomar_em'],
  'Esperando humano': ['qualificacao'],
  Perdido: ['motivo_nao_agendamento', 'ligacoes'],
};

/**
 * Motivos de Perdido que passam sem as 3 ligações (escritos como estão na lista de `motivo_nao_agendamento`).
 * Vêm da tabela canônica (`motivos-canonicos.ts`, marca `semLigacoes`), mas NÃO são a mesma coisa que «o robô não fala»: esta trava só pergunta «ainda há paciente para
 * ligar?». «Sem interesse», «Plano de saúde» e «Outra cidade» calam o robô e mesmo assim pedem as 3 ligações (decisão da etapa, 14/12), por isso a trava consome a
 * MARCA da tabela e não a classe. O conteúdo (os mesmos 7 de sempre) é fixado por teste.
 */
export const MOTIVOS_SEM_LIGACOES: readonly string[] = motivosSemLigacoes();

/**
 * Tipos de campo que o filtro do Chatwoot NÃO aguenta: `is_present`/`is_not_present` num atributo de MOEDA dá HTTP 500 (medido pelo sênior no Chatwoot real, 14/12/2026: só o ramo de `valor_fechado`, tipo `currency`, quebrava).
 * O filtro «Faltam dados» não monta ramo para esses campos; a trava e o guia CONTINUAM exigindo o campo (só o filtro deixa de olhá-lo).
 */
export const TIPOS_SEM_FILTRO: readonly string[] = ['currency'];

/** Quantas ligações «Perdido» pede (sem a exceção do motivo). */
export const MINIMO_DE_LIGACOES = 3;

/** Como a pessoa lê cada campo (cartão, nota e lista da clínica). */
export const NOME_DOS_CAMPOS: Readonly<Record<string, string>> = {
  origem: 'Origem',
  qualificacao: 'Qualificação',
  data_consulta: 'Data da consulta',
  hora_consulta: 'Hora da consulta',
  categoria_consulta: 'Categoria',
  quem_agendou: 'Quem agendou',
  pagamento_antecipado: 'Pagou o sinal',
  motivo_nao_fechamento: 'Motivo de não fechar',
  retomar_em: 'Voltar a falar em',
  motivo_espera: 'Motivo da espera',
  valor_fechado: 'Valor fechado',
  programa: 'Programa',
  ligacoes: 'Ligações feitas',
  motivo_nao_agendamento: 'Motivo',
};

const J = (v: unknown): string => JSON.stringify(v);

/**
 * Corpo de função (declarações `var`/`function`, sem `return`): entra no `LGU` (guia), no `LFE` (filtros) e no `new Function` do servidor.
 * Cuidados do JS injetado: sem crase, sem `${`, sem innerHTML. Tudo aqui é puro: não toca a tela, a rede nem o relógio.
 *  - exigidos(etapa, valorDe, tem): as chaves que a etapa exige AGORA (campo que a conta não tem e campo dispensado pelo motivo ficam de fora);
 *  - faltam(etapa, valorDe, tem): dessas, as que não estão satisfeitas (`satisfeito`: preenchido; `ligacoes`, pelo menos o mínimo);
 *  - ramosFaltam(tem, motivos, tipoDe): os ramos do filtro «Faltam dados» (cada ramo = etapa E campo vazio; ramos se ligam por OU), no formato [campo, valores, operador] do filtro do CRM.
 *    `tipoDe(chave)` diz o tipo do campo na conta (attribute_display_type); campo de tipo em SEM_FILTRO (moeda) não ganha ramo: o Chatwoot responde 500 a «está vazio» nele.
 */
export const LOGICA_EXIGE_JS = String.raw`
  var EXIGE = ${J(EXIGE_POR_ETAPA)};
  var DISPENSA = { Perdido: { ligacoes: { se: 'motivo_nao_agendamento', em: ${J(MOTIVOS_SEM_LIGACOES)} } } };
  var MINIMO = { ligacoes: ${MINIMO_DE_LIGACOES} };
  var NOME = ${J(NOME_DOS_CAMPOS)};
  var SEM_FILTRO = ${J(TIPOS_SEM_FILTRO)};
  // «preenchido» (✓, barra e trava): texto só com espaço NÃO conta, false («Não») também não (a trava pede um dado), 0 conta. Para saber se há um VALOR a gravar (false é valor) é semValor
  function cheio(v){ return v !== undefined && v !== null && v !== false && (typeof v !== 'string' || v.trim() !== ''); }
  function semAcento(t){ return String(t == null ? '' : t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim(); }
  function temMinimo(k){ return Object.prototype.hasOwnProperty.call(MINIMO, k); }
  // «Ligações feitas» exige um número ≥ ao mínimo; os outros campos só precisam estar preenchidos
  function satisfeito(k, v){
    if (!temMinimo(k)) return cheio(v);
    if (!cheio(v)) return false;
    var n = Number(v); return !isNaN(n) && n >= MINIMO[k];
  }
  // o campo k desta etapa é dispensado pelo valor de outro campo (Perdido: os motivos de «não há quem ligar»)? Sem o valor do outro campo, nada é dispensado
  function dispensado(etapa, k, valorDe){
    var d = DISPENSA[etapa] && DISPENSA[etapa][k]; if (!d) return false;
    var m = semAcento(valorDe(d.se)); if (!m) return false;
    for (var i = 0; i < d.em.length; i++) if (semAcento(d.em[i]) === m) return true;
    return false;
  }
  function exigidos(etapa, valorDe, tem){
    var rq = Object.prototype.hasOwnProperty.call(EXIGE, etapa) ? EXIGE[etapa] : [], r = [], i;
    for (i = 0; i < rq.length; i++) if (tem(rq[i]) && !dispensado(etapa, rq[i], valorDe)) r.push(rq[i]);
    return r;
  }
  function faltam(etapa, valorDe, tem){
    var ex = exigidos(etapa, valorDe, tem), f = [], i;
    for (i = 0; i < ex.length; i++) if (!satisfeito(ex[i], valorDe(ex[i]))) f.push(ex[i]);
    return f;
  }
  function ramosFaltam(tem, motivos, tipoDe){
    var out = [], etapas = Object.keys(EXIGE), e, i, j, k, d, lista, base;
    for (e = 0; e < etapas.length; e++) {
      for (i = 0; i < EXIGE[etapas[e]].length; i++) {
        k = EXIGE[etapas[e]][i]; if (!tem(k)) continue;
        if (tipoDe && SEM_FILTRO.indexOf(tipoDe(k)) >= 0) continue; // moeda: o filtro do CRM quebra (HTTP 500)
        if (!temMinimo(k)) { out.push([['etapa', [etapas[e]]], [k, [], 'is_not_present']]); continue; }
        // campo com mínimo (ligações): vazio ou abaixo do mínimo; os motivos dispensados ficam de fora listando os motivos que SOBRAM (o filtro do CRM não tem «diferente de» confiável em atributo)
        d = DISPENSA[etapas[e]] && DISPENSA[etapas[e]][k]; lista = [null];
        if (d && tem(d.se) && motivos && motivos.length) {
          lista = [];
          for (j = 0; j < motivos.length; j++) { var dispensa = false, x; for (x = 0; x < d.em.length; x++) if (semAcento(d.em[x]) === semAcento(motivos[j])) dispensa = true; if (!dispensa) lista.push(motivos[j]); }
        }
        for (j = 0; j < lista.length; j++) {
          base = [['etapa', [etapas[e]]]]; if (lista[j] !== null) base.push([d.se, [lista[j]]]);
          out.push(base.concat([[k, [], 'is_not_present']]));
          out.push(base.concat([[k, [String(MINIMO[k])], 'is_less_than']]));
        }
      }
    }
    return out;
  }
`;

interface ApiDaLogica {
  EXIGE: Record<string, string[]>;
  exigidos(etapa: string, valorDe: (k: string) => unknown, tem: (k: string) => boolean): string[];
  faltam(etapa: string, valorDe: (k: string) => unknown, tem: (k: string) => boolean): string[];
  satisfeito(k: string, v: unknown): boolean;
  ramosFaltam(tem: (k: string) => boolean, motivos?: string[], tipoDe?: (k: string) => string | undefined): Array<Array<[string, string[], string?]>>;
}

// O mesmo texto que o navegador recebe, rodando aqui (constante deste arquivo: nenhum dado de fora entra no `new Function`).
const L = new Function(`${LOGICA_EXIGE_JS}\nreturn { EXIGE: EXIGE, exigidos: exigidos, faltam: faltam, satisfeito: satisfeito, ramosFaltam: ramosFaltam };`)() as ApiDaLogica;

/** Esta etapa (papel) exige alguma coisa para entrar? */
export const etapaExige = (papel: string): boolean => Object.hasOwn(EXIGE_POR_ETAPA, papel);

/** Os papéis que exigem algo, na ordem do funil. */
export const PAPEIS_QUE_EXIGEM: readonly string[] = PAPEIS_COMERCIAIS.filter((p) => Object.hasOwn(EXIGE_POR_ETAPA, p));

/**
 * O que falta para a conversa estar em regra com a etapa `papel`: as chaves exigidas (menos as que a conta não tem e as dispensadas) que NÃO estão preenchidas.
 * `valores` são os atributos da conversa como estão gravados; `tem(chave)` diz se a conta define o campo.
 */
export function camposQueFaltam(papel: string, valores: Record<string, unknown> | null | undefined, tem: (chave: string) => boolean): string[] {
  const v = valores ?? {};
  return L.faltam(papel, (k) => v[k], tem);
}

/** A lista de «Faltam dados» no formato do filtro do CRM (usada no teste que confere a regra entre tela e servidor). */
export const ramosDeFaltamDados = (tem: (k: string) => boolean, motivos?: string[], tipoDe?: (k: string) => string | undefined) => L.ramosFaltam(tem, motivos, tipoDe);

/** Como a pessoa lê o campo. */
export const nomeDoCampo = (chave: string): string => NOME_DOS_CAMPOS[chave] ?? chave;

/** «Para mudar para Agendado, preencha: Data da consulta, Hora da consulta.» (a nota privada da guarda e o texto do cartão). */
export function textoDeFalta(rotuloDaEtapa: string, chaves: readonly string[]): string {
  return `Para mudar para ${rotuloDaEtapa}, preencha: ${chaves.map(nomeDoCampo).join(', ')}.`;
}
