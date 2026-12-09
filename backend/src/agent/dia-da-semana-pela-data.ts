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
 *  - a data não existe (31/02);
 *  - a data resolvida não é FUTURA PRÓXIMA: mais de 7 dias no passado («terça (3/10)» dita em dezembro, «sábado 24/7» dito em dezembro) ou mais de 60 dias à frente (o ano seria palpite e
 *    a barra pode ser fração, código ou contagem). Medido: as 5 trocas reais tinham data futura de 1 a 30 dias;
 *  - a barra é seguida de «h» («das 8/12h» são horas, não 8 de dezembro);
 *  - a MESMA data aparece mais de uma vez na mensagem («Você pediu sexta, 12/12, certo? Só que 12/12 é sábado.»: a frase já está explicando o erro);
 *  - o dia vem depois de «a/o» sozinho («A segunda: 10/12» é ordinal, «a segunda opção»), de um artigo no plural, ou de uma palavra de gênero que a regra não conhece e o gênero muda;
 *  - o dia da semana já bate (a regra só age no que está errado).
 * REGRA DE CORTE: na dúvida a função NÃO troca e grava o motivo. «Deixou passar um dia errado» custa pouco (cerca de 1 troca a cada 6 dias na rede); «estragou uma frase certa» chega ao paciente.
 * Gênero: sexta/quinta… são femininos e sábado/domingo masculinos, então a troca leva junto o artigo que vem imediatamente antes (na/no, da/do, numa/num, pela/pelo, nesta/neste, à/ao).
 * Sem ano na data: vale o ano que deixa a data MAIS PERTO de hoje (hoje no fuso da unidade), entre o ano anterior, o atual e o seguinte («05/01» escrito em dezembro é janeiro do ano seguinte).
 *
 * Atrás da chave `dia-da-semana-pela-data` (nasce desligada; SECO antes de ligar). Em seco a resposta NÃO muda.
 */

export const ID_AUTOMACAO_DIA_DA_SEMANA = 'dia-da-semana-pela-data';

export function diaDaSemanaPelaDataEstado(slug: string | null | undefined, raw = process.env.DIA_DA_SEMANA_PELA_DATA_SLUGS): Estado {
  if (!slug) return 'desligado';
  return estadoDaAutomacao(slug, ID_AUTOMACAO_DIA_DA_SEMANA, raw);
}

export type MotivoDoDia =
  | 'trocado'
  | 'mais_de_um_dia'
  | 'mais_de_uma_data'
  | 'relativa'
  | 'contagem'
  | 'data_invalida'
  | 'data_longe'
  | 'data_no_passado'
  | 'data_repetida'
  | 'artigo_solto'
  | 'artigo_desconhecido';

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
// dd/mm ou dd/mm/aa(aa); não é parte de outro número («99/9999-99», «10/12/2026/3»), nem fração («1/2 hora», «1/2 dose») nem intervalo de horas («das 8/12h»)
const DATA_G = /(?<![\p{N}/.-])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\p{N}/]|-\d|\s*(?:horas?|doses?|vezes?|litros?|copos?)(?![\p{L}])|\s?h(?![\p{L}]))/gu;
// do dia da semana para a data: «quinta, 10/12», «quinta (10/12)», «quinta 10/12», «quinta, dia 10/12», «quinta-feira - 10/12»
const DIA_ANTES = /^(?:\s*[,(:–—-]\s*|\s+)(?:dia\s+)?\(?$/iu;
// da data para o dia da semana: «10/12 (quinta)», «10/12, quinta», «10/12 é quinta», «10/12 cai numa quinta»
const DIA_DEPOIS = /^\)?(?:\s*[,(:–—-]\s*|\s+)\(?(?:é\s+|cai\s+(?:numa|na|num|em)\s+)?$/iu;
// palavras que ancoram o dia por outro caminho que não a data: «hoje», «próxima sexta», «sexta que vem», «esta sexta», «semana que vem»
const RELATIVA = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:hoje|amanh[ãa]|depois de amanh[ãa]|ontem|anteontem|pr[óo]xim[oa]s?|que vem|semana que vem|(?:es[ts][ea]|n[ae]s[ts][ea]|d[ae]s[ts][ea])\s+(?:semana|segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo))(?![\p{L}\p{N}])`,
  'iu',
);
// «sessão 3/10», «parcela 3/10», «terça (3/10)» numa frase que fala de contagem: a barra é «3 de 10», não 3 de outubro
const CONTAGEM = /(?<![\p{L}\p{N}])(?:sess[ãa]o|sess[õo]es|parcelas?|etapas?|ciclos?|doses?|vez(?:es)?|n[úu]mero|n[º°]|passos?|fases?)(?![\p{L}\p{N}])/iu;
/** A data só vale para a troca se fica entre 7 dias atrás e 60 dias à frente de hoje (a regra de corte: fora disso a barra pode ser contagem, fração ou código, ou o ano seria palpite). */
const MAX_PASSADO_DIAS = 7;
const MAX_FUTURO_DIAS = 60;

const MS_DIA = 86_400_000;
const iso = (a: number, m: number, d: number) => `${String(a).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
/** A data existe no calendário? («31/02» e «29/02» fora de ano bissexto não.) */
function existe(a: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  const t = new Date(Date.UTC(a, m - 1, d));
  return t.getUTCFullYear() === a && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** O ano da data: o escrito, ou o que a deixa mais perto de hoje. `null` = a data não existe. `dias` = distância de hoje (negativo = passado). */
function resolverAno(d: number, m: number, anoEscrito: string | undefined, hojeISO: string): { ano: number; dias: number } | null {
  const [ha, hm, hd] = hojeISO.split('-').map(Number) as [number, number, number];
  const hoje = Date.UTC(ha, hm - 1, hd);
  const dist = (ano: number) => Math.round((Date.UTC(ano, m - 1, d) - hoje) / MS_DIA);
  if (anoEscrito) {
    const ano = anoEscrito.length === 2 ? 2000 + Number(anoEscrito) : Number(anoEscrito);
    return existe(ano, m, d) ? { ano, dias: dist(ano) } : null;
  }
  let melhor: { ano: number; dias: number } | null = null;
  for (const ano of [ha - 1, ha, ha + 1]) {
    if (!existe(ano, m, d)) continue;
    const dias = dist(ano);
    if (!melhor || Math.abs(dias) < Math.abs(melhor.dias)) melhor = { ano, dias };
  }
  return melhor;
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

// ── gênero: «na sexta» → «no sábado» ────────────────────────────────────────────────────────
/** Artigos e preposições contraídas no singular, feminino → masculino. Só estes são reconhecidos com certeza. */
const FEM_PARA_MASC: Record<string, string> = { na: 'no', da: 'do', numa: 'num', pela: 'pelo', nesta: 'neste', desta: 'deste', à: 'ao' };
const MASC_PARA_FEM: Record<string, string> = Object.fromEntries(Object.entries(FEM_PARA_MASC).map(([f, m]) => [m, f]));
/** «a/o» sozinhos antes do dia: «A segunda: 10/12» é ordinal («a segunda opção»); não dá para saber, então não troca. */
const ARTIGO_SOLTO = new Set(['a', 'o']);
const PLURAIS = new Set(['as', 'os', 'nas', 'nos', 'das', 'dos', 'pelas', 'pelos', 'nessas', 'nesses', 'dessas', 'desses', 'umas', 'uns', 'às', 'aos']);
/** Palavras que não concordam com o dia (preposições sem artigo, verbos e particípios): antes delas o gênero do dia pode mudar sem acerto. */
const NEUTRAS = new Set([
  'de', 'em', 'para', 'pra', 'até', 'ate', 'dia', 'e', 'ou', 'é', 'por', 'então', 'entao', 'fica', 'ficou', 'ficará', 'seria', 'será', 'tenho', 'temos', 'tem', 'pode', 'confirmo',
  'confirmado', 'confirmada', 'marcado', 'marcada', 'agendado', 'agendada', 'combinado', 'combinada',
]);
const masculino = (dia: string) => dia === 'sábado' || dia === 'domingo';

function naCaixaDe(original: string, novo: string): string {
  if (original.length > 1 && original === original.toUpperCase()) return novo.toUpperCase();
  return original[0] === original[0]!.toUpperCase() ? novo[0]!.toUpperCase() + novo.slice(1) : novo;
}

/**
 * O que vem imediatamente antes do dia da semana, para a troca concordar. Devolve onde começa o trecho a trocar e o que escrever antes do dia novo,
 * ou o motivo de NÃO trocar. Sem palavra antes (início, pontuação, número) ou com palavra neutra: só o dia muda. Com artigo conhecido: o artigo acompanha o gênero do dia novo.
 * Palavra desconhecida: só troca se o gênero NÃO muda (quinta → sexta); se muda, não troca.
 */
function concordarComODia(frase: string, iniDia: number, escrito: string, certo: string): { inicio: number; antes: string } | { erro: 'artigo_solto' | 'artigo_desconhecido' } {
  const prev = /(?<![\p{L}\p{N}])([\p{L}]+)(\s+)$/u.exec(frase.slice(0, iniDia));
  const semMudanca = { inicio: iniDia, antes: '' };
  if (!prev) return semMudanca;
  const palavra = prev[1]!;
  const p = palavra.toLowerCase();
  if (ARTIGO_SOLTO.has(p)) return { erro: 'artigo_solto' };
  if (PLURAIS.has(p)) return { erro: 'artigo_desconhecido' };
  const generoMuda = masculino(escrito) !== masculino(certo);
  const novoEmMasculino = masculino(certo);
  const feminino = p in FEM_PARA_MASC;
  const masc = p in MASC_PARA_FEM;
  if (feminino || masc) {
    // o artigo já concorda com o dia NOVO: nada a mexer nele
    if ((feminino && !novoEmMasculino) || (masc && novoEmMasculino)) return semMudanca;
    const par = feminino ? FEM_PARA_MASC[p]! : MASC_PARA_FEM[p]!;
    return { inicio: prev.index, antes: naCaixaDe(palavra, par) + prev[2]! };
  }
  if (NEUTRAS.has(p)) return semMudanca;
  return generoMuda ? { erro: 'artigo_desconhecido' } : semMudanca;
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
  // quantas vezes cada dd/mm aparece na mensagem inteira: a mesma data duas vezes é a frase explicando o erro («pediu sexta, 12/12. Só que 12/12 é sábado»)
  const vezesDaData = new Map<string, number>();
  for (const m of texto.matchAll(DATA_G)) vezesDaData.set(`${Number(m[1])}/${Number(m[2])}`, (vezesDaData.get(`${Number(m[1])}/${Number(m[2])}`) ?? 0) + 1);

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
        else if (ano.dias < -MAX_PASSADO_DIAS) decisoes.push({ ...par, motivo: 'data_no_passado', trocou: false });
        else if (ano.dias > MAX_FUTURO_DIAS) decisoes.push({ ...par, motivo: 'data_longe', trocou: false });
        else if ((vezesDaData.get(`${d}/${m}`) ?? 0) > 1) decisoes.push({ ...par, motivo: 'data_repetida', trocou: false });
        else {
          const conc = concordarComODia(frase, iniDia, escrito, nome(certo));
          if ('erro' in conc) decisoes.push({ ...par, motivo: conc.erro, trocou: false });
          else {
            decisoes.push({ ...par, motivo: 'trocado', trocou: true });
            trocas.push({ inicio: desde + conc.inicio, fim: desde + fimDia, novo: conc.antes + naFormaDe(dia[1]!, !!dia[2], certo) });
          }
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
