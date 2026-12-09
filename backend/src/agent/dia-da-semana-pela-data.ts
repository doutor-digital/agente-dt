import { estadoDaAutomacao } from '../lib/automacoes-estado.js';
import type { Estado } from '../lib/automacoes-estado.js';
import { dataLocalISO, diaDaSemana } from '../lib/feriados.js';
import { registrarSimulacao } from '../lib/so-no-papel.js';

/**
 * DIA DA SEMANA QUE NÃO BATE COM A DATA: «sexta-feira, 05/12» quando 05/12 é sábado.
 *
 * Medido em 30 dias até 09/12/2026 (anexo 8 da auditoria): 6 mensagens em 2.459 que trazem o par dia+data (0,24%), em 2 conversas (Bebedouro 02/12 e Imperatriz 04/12).
 * Nos 3 casos com origem identificável a DATA era a verdadeira e o dia da semana o errado (a ferramenta de agenda e a equipe diziam a data; o «terça» sobrou de outra consulta);
 * em Imperatriz o próprio paciente confirmou «sábado, 05/12». Nenhuma das 6 teve `consultar_horarios` no turno. Texto de ferramenta e de régua em código: 0 erros em 405 pares.
 *
 * Regra («a data manda», a mesma convenção de `horario-oferecido.ts`: «a data escrita manda; o dia da semana colado nela não conta de novo»): quando o texto traz UM dia da semana
 * colado a UMA data dd/mm numa mesma frase e os dois não batem no calendário, troca o dia da semana pelo que o calendário diz para aquela data. Só ele; a data nunca muda.
 * Sem oráculo (sem conferir a agenda): se a DATA é que estava errada, a frase fica coerente e errada em vez de contraditória. Por isso nasce em SECO e a leitura é humana.
 *
 * NÃO mexe quando:
 *  - a frase tem mais de uma data ou mais de um dia da semana («quinta, 10/12 ou sexta, 11/12», «segunda a sexta, 10/12»);
 *  - a frase fala de «hoje/amanhã/depois de amanhã/ontem», «próxima sexta», «sexta que vem», «esta sexta», «semana que vem» (aí a palavra relativa é o que ancora o dia, e quem errou pode ser a data);
 *  - a data não traz ano e a frase fala de contagem («sessão», «parcela», «etapa», «ciclo», «dose», «vez», «número», «nº», «passo», «fase»): «terça (3/10)» pode ser a sessão 3 de 10, não 3 de outubro;
 *  - a data não existe (31/02) ou, sem ano escrito, a mais próxima de hoje fica a mais de 150 dias (o ano seria palpite);
 *  - o dia da semana já bate (a regra só age no que está errado).
 * Sem ano na data: vale o ano que deixa a data MAIS PERTO de hoje (hoje no fuso da unidade), entre o ano anterior, o atual e o seguinte («05/01» escrito em dezembro é janeiro do ano seguinte).
 *
 * Atrás da chave `dia-da-semana-pela-data` (nasce desligada; SECO antes de ligar). Em seco a resposta NÃO muda.
 */

export const ID_AUTOMACAO_DIA_DA_SEMANA = 'dia-da-semana-pela-data';

export function diaDaSemanaPelaDataEstado(slug: string | null | undefined, raw = process.env.DIA_DA_SEMANA_PELA_DATA_SLUGS): Estado {
  if (!slug) return 'desligado';
  return estadoDaAutomacao(slug, ID_AUTOMACAO_DIA_DA_SEMANA, raw);
}

export type MotivoDoDia = 'trocado' | 'mais_de_um_dia' | 'mais_de_uma_data' | 'relativa' | 'contagem' | 'data_invalida' | 'data_longe';

/** O que a regra decidiu para UM par dia+data: SÓ códigos, o par «de → para» e a data (dd/mm), nunca o texto da mensagem. */
export interface DecisaoDoDia {
  /** o dia da semana escrito (sem «-feira», minúsculo) */
  de: string;
  /** o que o calendário diz para a data */
  para: string;
  /** dd/mm da data escrita */
  data: string;
  motivo: MotivoDoDia;
  /** a resposta foi mesmo alterada (só no ligado, e só com motivo `trocado`) */
  trocou: boolean;
}

const DIAS = String.raw`(segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)(-feira)?`;
// fim de palavra à mão: o \b do JS não enxerga letra acentuada como letra
const DIA_G = new RegExp(String.raw`(?<![\p{L}\p{N}])${DIAS}(?![\p{L}\p{N}])`, 'giu');
// dd/mm ou dd/mm/aa(aa); não é parte de outro número («99/9999-99», «10/12/2026/3») nem fração («1/2 hora», «1/2 dose»)
const DATA_G = /(?<![\p{N}/.-])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\p{N}/]|-\d|\s*(?:horas?|doses?|vezes?|litros?|copos?)(?![\p{L}]))/gu;
// do dia da semana para a data: «quinta, 10/12», «quinta (10/12)», «quinta 10/12», «quinta, dia 10/12», «quinta-feira - 10/12»
const DIA_ANTES = /^(?:\s*[,(:–—-]\s*|\s+)(?:dia\s+)?\(?$/u;
// da data para o dia da semana: «10/12 (quinta)», «10/12, quinta», «10/12 é quinta», «10/12 cai numa quinta»
const DIA_DEPOIS = /^\)?(?:\s*[,(:–—-]\s*|\s+)\(?(?:é\s+|cai\s+(?:numa|na|num|em)\s+)?$/u;
// palavras que ancoram o dia por outro caminho que não a data: «hoje», «próxima sexta», «sexta que vem», «esta sexta», «semana que vem»
const RELATIVA = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:hoje|amanh[ãa]|depois de amanh[ãa]|ontem|anteontem|pr[óo]xim[oa]s?|que vem|semana que vem|(?:es[ts][ea]|n[ae]s[ts][ea]|d[ae]s[ts][ea])\s+(?:semana|segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo))(?![\p{L}\p{N}])`,
  'iu',
);
// «sessão 3/10», «parcela 3/10», «terça (3/10)» numa frase que fala de contagem: a barra é «3 de 10», não 3 de outubro
const CONTAGEM = /(?<![\p{L}\p{N}])(?:sess[ãa]o|sess[õo]es|parcelas?|etapas?|ciclos?|doses?|vez(?:es)?|n[úu]mero|n[º°]|passos?|fases?)(?![\p{L}\p{N}])/iu;
const LIMITE_SEM_ANO_DIAS = 150;

const MS_DIA = 86_400_000;
const iso = (a: number, m: number, d: number) => `${String(a).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
/** A data existe no calendário? («31/02» e «29/02» fora de ano bissexto não.) */
function existe(a: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  const t = new Date(Date.UTC(a, m - 1, d));
  return t.getUTCFullYear() === a && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** O ano da data: o escrito, ou o que a deixa mais perto de hoje. `null` = a data não existe; `longe` = sem ano escrito e a mais próxima passa de 150 dias. */
function resolverAno(d: number, m: number, anoEscrito: string | undefined, hojeISO: string): { ano: number; longe: boolean } | null {
  if (anoEscrito) {
    const ano = anoEscrito.length === 2 ? 2000 + Number(anoEscrito) : Number(anoEscrito);
    return existe(ano, m, d) ? { ano, longe: false } : null;
  }
  const [ha, hm, hd] = hojeISO.split('-').map(Number) as [number, number, number];
  const hoje = Date.UTC(ha, hm - 1, hd);
  let melhor: { ano: number; dist: number } | null = null;
  for (const ano of [ha - 1, ha, ha + 1]) {
    if (!existe(ano, m, d)) continue;
    const dist = Math.abs(Date.UTC(ano, m - 1, d) - hoje) / MS_DIA;
    if (!melhor || dist < melhor.dist) melhor = { ano, dist };
  }
  return melhor ? { ano: melhor.ano, longe: melhor.dist > LIMITE_SEM_ANO_DIAS } : null;
}

/** «Terça-Feira», «terca», «TERÇA» → «terça»: o nome canônico, minúsculo, sem «-feira» e COM acento (é o que vai para o registro). */
const NOMES: Record<string, string> = { segunda: 'segunda', terca: 'terça', quarta: 'quarta', quinta: 'quinta', sexta: 'sexta', sabado: 'sábado', domingo: 'domingo' };
const nome = (dia: string) =>
  NOMES[
    dia
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/-feira$/, '')
  ] ?? dia.toLowerCase();

/** O dia da semana novo na forma do que estava escrito: «-feira» só se havia e só onde existe (sábado e domingo não têm), e a caixa do original. */
function naFormaDe(original: string, comFeira: boolean, certo: string): string {
  const semFeira = certo.replace(/-feira$/, '');
  const novo = comFeira ? certo : semFeira; // `certo` só traz «-feira» onde existe (sábado e domingo vêm sem)
  if (original.length > 1 && original === original.toUpperCase()) return novo.toUpperCase();
  return original[0] === original[0]!.toUpperCase() ? novo[0]!.toUpperCase() + novo.slice(1) : novo;
}

export interface DiaDaSemanaCorrigido {
  texto: string;
  /** uma decisão por par dia+data que NÃO bate (os que batem não entram); vazio = nada a fazer nem a registrar */
  decisoes: DecisaoDoDia[];
}

/** `agora` e `tz` decidem o ano da data sem ano (hoje no fuso da unidade, nunca no do servidor). NÃO olha a chave: quem chama decide se usa `texto` (ligado) ou só registra as decisões (seco). */
export function corrigirDiaDaSemana(texto: string, agora: Date, tz: string): DiaDaSemanaCorrigido {
  if (!texto || !texto.includes('/')) return { texto, decisoes: [] };
  const hojeISO = dataLocalISO(agora, tz);
  const decisoes: DecisaoDoDia[] = [];
  const trocas: Array<{ inicio: number; fim: number; novo: string }> = [];

  // por frase: o que vale é «um dia colado numa data» sem mais nada disputando a frase
  for (const f of texto.matchAll(/[^.!?\n]+/g)) {
    const frase = f[0];
    if (!frase.includes('/')) continue;
    const desde = f.index ?? 0;
    const dias = [...frase.matchAll(DIA_G)];
    const datas = [...frase.matchAll(DATA_G)];
    if (dias.length === 0 || datas.length === 0) continue;

    const decididos = new Set<number>(); // um dia da semana colado a duas datas vale UMA decisão (a contagem do seco não infla)
    for (const dt of datas) {
      const iniData = dt.index ?? 0;
      const fimData = iniData + dt[0].length;
      for (const dia of dias) {
        const iniDia = dia.index ?? 0;
        const fimDia = iniDia + dia[0].length;
        const entre = iniDia >= fimData ? frase.slice(fimData, iniDia) : frase.slice(fimDia, iniData);
        const colados = iniDia >= fimData ? DIA_DEPOIS.test(entre) : iniData >= fimDia && DIA_ANTES.test(entre);
        if (!colados || decididos.has(iniDia)) continue;
        decididos.add(iniDia);

        const d = Number(dt[1]);
        const m = Number(dt[2]);
        const escrito = nome(dia[1]!);
        const data = `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
        const ano = resolverAno(d, m, dt[3], hojeISO);
        if (!ano) {
          decisoes.push({ de: escrito, para: '', data, motivo: 'data_invalida', trocou: false });
          continue;
        }
        const certo = diaDaSemana(iso(ano.ano, m, d));
        if (nome(certo) === escrito) continue; // já bate: nada a fazer, nada a registrar
        const par = { de: escrito, para: nome(certo), data };
        if (dias.length > 1) decisoes.push({ ...par, motivo: 'mais_de_um_dia', trocou: false });
        else if (datas.length > 1) decisoes.push({ ...par, motivo: 'mais_de_uma_data', trocou: false });
        else if (RELATIVA.test(frase)) decisoes.push({ ...par, motivo: 'relativa', trocou: false });
        else if (CONTAGEM.test(frase) && !dt[3]) decisoes.push({ ...par, motivo: 'contagem', trocou: false });
        else if (ano.longe) decisoes.push({ ...par, motivo: 'data_longe', trocou: false });
        else {
          decisoes.push({ ...par, motivo: 'trocado', trocou: true });
          trocas.push({ inicio: desde + iniDia, fim: desde + fimDia, novo: naFormaDe(dia[1]!, !!dia[2], certo) });
        }
      }
    }
  }

  if (trocas.length === 0) return { texto, decisoes };
  let saida = texto;
  for (const t of trocas.sort((a, b) => b.inicio - a.inicio)) saida = saida.slice(0, t.inicio) + t.novo + saida.slice(t.fim);
  return { texto: saida, decisoes };
}

/**
 * A declaração do `responder` leva a MESMA mensagem. O `validar` só confere as declarações (passaAEquipe, marcação, horário) quando `mesmoTexto(declarada, texto que sai)` dá pelo
 * menos 0,85: trocar uma palavra numa mensagem curta derrubaria a conferência. Por isso a MESMA troca vai para a mensagem declarada (mesma data de hoje, mesma regra).
 */
export function diaDaSemanaNaDeclaracao<T extends { mensagem: string }>(resposta: T | null, agora: Date, tz: string): T | null {
  if (!resposta) return resposta;
  const nela = corrigirDiaDaSemana(resposta.mensagem, agora, tz);
  return nela.decisoes.some((d) => d.trocou) ? { ...resposta, mensagem: nela.texto } : resposta;
}

/**
 * Grava em `automacao_simulacoes` o par «de → para», a data (dd/mm) e o código do motivo (NUNCA o texto da mensagem nem dado do paciente): no SECO é o que a regra trocaria;
 * no LIGADO é o que ela trocou. Um registro por cartão e por data (a tabela é por unidade+automação+cartão+alvo): vale a última decisão. Nunca lança.
 */
export function registrarDoDia(unit: { id: string; slug: string }, leadId: number, d: DecisaoDoDia, simular: typeof registrarSimulacao = registrarSimulacao): void {
  try {
    const troca = d.motivo === 'trocado';
    simular(unit, ID_AUTOMACAO_DIA_DA_SEMANA, {
      leadId,
      acao: troca ? 'gravaria' : 'pularia',
      alvo: `dia da semana de ${d.data}`,
      valor: troca ? `${d.de} → ${d.para} (${d.data})` : `${d.de} em ${d.data} (fica: ${d.motivo})`,
      motivo: `dia_da_semana_nao_bate_com_a_data; ${troca ? (d.trocou ? 'trocou' : 'trocaria') : 'deixou como está'}: ${d.motivo}`,
    });
  } catch {
    // o registro nunca derruba a resposta
  }
}
