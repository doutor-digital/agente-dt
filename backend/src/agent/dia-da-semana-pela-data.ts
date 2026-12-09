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
 *
 * ALCANCE (3ª rodada, reduzido de propósito): a regra só LÊ duas formas, com dia E mês de DOIS dígitos: «<dia>, DD/MM» e «<dia> (DD/MM)» (ano de 4 dígitos opcional). Todo o resto não é lido
 * e nada é trocado: «dia 10/12, quinta», «10/12 é quinta», «quinta 10/12», «terça: 3/10», «sábado: 8/12:00», «5/12», «05/3». Medido em 90 dias: das 8 trocas reais, 7 têm essa forma;
 * perder a oitava é o preço certo de não estragar frase correta (cada forma a mais trouxe um caso novo de barra que não é data).
 * Oráculo parcial (só o lastro que o turno já carrega, ver LASTRO abaixo): se a DATA é que estava errada e o lastro não a pega, a frase fica coerente e errada em vez de contraditória. Por isso nasce em SECO e a leitura é humana.
 *
 * NÃO mexe quando:
 *  - a frase tem mais de uma data ou mais de um dia da semana («quinta, 10/12 ou sexta, 11/12», «segunda a sexta, 10/12»);
 *  - a frase fala de «hoje/amanhã/depois de amanhã/ontem», «próxima sexta», «sexta que vem», «esta sexta», «semana que vem» (aí a palavra relativa é o que ancora o dia, e quem errou pode ser a data);
 *  - a data não traz ano e a frase fala de contagem («sessão», «parcela», «etapa», «ciclo», «dose», «vez», «número», «nº», «passo», «fase»): «terça (3/10)» pode ser a sessão 3 de 10, não 3 de outubro;
 *  - a data não existe (31/02);
 *  - a data resolvida não é FUTURA PRÓXIMA: mais de 7 dias no passado («terça (3/10)» dita em dezembro, «sábado 24/7» dito em dezembro) ou mais de 60 dias à frente (o ano seria palpite e
 *    a barra pode ser fração, código ou contagem). Medido: as 5 trocas reais tinham data futura de 1 a 30 dias;
 *  - a data é seguida de «h», «hs», «hrs» ou «:dd» («8/12hrs», «8/12:00» são horas, não 8 de dezembro);
 *  - a MESMA data aparece mais de uma vez na mensagem («Você pediu sexta, 12/12, certo? Só que 12/12 é sábado.»: a frase já está explicando o erro);
 *  - o dia vem depois de «a/o» sozinho («A segunda, 10/12» é ordinal, «a segunda opção»), de um artigo no plural, ou de uma palavra de gênero que a regra não conhece e o gênero muda;
 *  - o dia da semana já bate (a regra só age no que está errado).
 * REGRA DE CORTE: na dúvida a função NÃO troca e grava o motivo. «Deixou passar um dia errado» custa pouco (cerca de 1 troca a cada 6 dias na rede); «estragou uma frase certa» chega ao paciente.
 * Gênero: sexta/quinta… são femininos e sábado/domingo masculinos, então a troca leva junto o artigo que vem imediatamente antes (na/no, da/do, numa/num, pela/pelo, nesta/neste, à/ao).
 * Sem ano na data: vale o ano que deixa a data MAIS PERTO de hoje (hoje no fuso da unidade), entre o ano anterior, o atual e o seguinte («05/01» escrito em dezembro é janeiro do ano seguinte).
 *
 * LASTRO (PR de 09/12, depois do QA de 180 dias): a data da frase só vale para a troca se TEM LASTRO na agenda, isto é, se é uma das datas que quem chama recebe em `lastro` (AAAA-MM-DD):
 * (a) a que `consultar_horarios` devolveu NESTE turno ou a da consulta marcada/remarcada neste turno; (b) a da consulta já gravada para o cartão, quando quem chama a tem à mão sem ir buscar
 * (o bloco `<consulta_do_paciente>` do prompt no Kommo, `data_consulta` no CRM novo). Sem lastro NÃO troca (`data_sem_lastro`): se a DATA saiu da cabeça do modelo, trocar o dia leva o paciente ao dia errado.
 * Caso espelho só para medir (nada muda no texto): OUTRA data do lastro, a até 7 dias da escrita, cai no DIA da semana da frase, esteja a data escrita no lastro ou não (duas datas consultadas lado a lado não dizem qual errou) («quarta, 08/10» com a agenda em
 * quarta 07/10): `data_diverge_da_agenda`. Medido em 180 dias: de 10 respostas que a regra trocaria, 9 tinham a data certa e o dia errado, 1 (Taubaté) o dia certo e a data errada, sem ferramenta no turno.
 * A checagem do lastro é a ÚLTIMA: `data_sem_lastro` conta só o que a regra TROCARIA se houvesse lastro (as outras regras de corte e o artigo vêm antes e mantêm o motivo delas).
 * Quem chama sem lastro à mão (régua, cutucada, sugestão do assistente, eval) passa nada e fica sem troca: é a direção segura, e buscar o lastro ali custaria uma consulta nova ao banco ou ao Kommo.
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
  | 'artigo_desconhecido'
  | 'data_sem_lastro'
  | 'data_diverge_da_agenda';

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
/**
 * O ÚNICO jeito de ler um par dia×data (alcance reduzido na 3ª rodada): «<dia>, DD/MM» e «<dia> (DD/MM)», com dia E mês de DOIS dígitos (ano, se vier, de quatro).
 * Qualquer outra forma não é lida e nada é trocado: «terça: 3/10», «8/12hrs», «sábado: 8/12:00», «dia 10/12, quinta», «10/12 é quinta», «quinta 10/12», «5/12», «05/3».
 * Depois da data não pode vir dígito, barra, «:» + dígito (hora «8/12:00»), «h», «hs», «hrs» (horas) nem fração («1/2 hora», «1/2 dose»).
 * Grupos: 1 = dia, 2 = «-feira», 3-5 = data na forma da vírgula, 6-8 = data na forma do parêntese.
 */
const PAR_G =
  /(?<![\p{L}\p{N}])(segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)(-feira)?(?![\p{L}\p{N}])(?:,[ ](\d{2})\/(\d{2})(?:\/(\d{4}))?(?![\p{N}/]|:\d|-\d|\s*(?:horas?|doses?|vezes?|litros?|copos?)(?![\p{L}])|\s?h(?:rs?|s)?(?![\p{L}]))|[ ]?\([ ]?(\d{2})\/(\d{2})(?:\/(\d{4}))?[ ]?\))/giu;
/** Qualquer «d/m» solto, só para contar («mais de uma data na frase», «a mesma data duas vezes»): não é leitura de data. */
const BARRA_G = /(?<![\p{N}/])(\d{1,2})\/(\d{1,2})(?![\p{N}])/gu;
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
function naFormaDe(original: string, sufixo: string | undefined, certo: string): string {
  const base = certo.replace(/-feira$/, '');
  const comFeira = !!sufixo && certo.endsWith('-feira'); // `certo` só traz «-feira» onde existe (sábado e domingo vêm sem)
  const caixa = original.length > 1 && original === original.toUpperCase() ? base.toUpperCase() : original[0] === original[0]!.toUpperCase() ? base[0]!.toUpperCase() + base.slice(1) : base;
  return comFeira ? caixa + sufixo : caixa; // o sufixo volta como estava escrito («-Feira», «-FEIRA»)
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

/**
 * `agora` e `tz` decidem o ano da data sem ano (hoje no fuso da unidade, nunca no do servidor). NÃO olha a chave: quem chama decide se usa `texto` (ligado) ou só registra as decisões (seco).
 * `lastro` = as datas (AAAA-MM-DD) que a agenda sustenta neste turno; ausente ou vazio = nenhuma data tem lastro, e nada é trocado.
 */
export function corrigirDiaDaSemana(texto: string, agora: Date, tz: string, lastro: ReadonlyArray<string> = []): DiaDaSemanaCorrigido {
  if (!texto || !texto.includes('/')) return { texto, decisoes: [] };
  const hojeISO = dataLocalISO(agora, tz);
  const decisoes: DecisaoDoDia[] = [];
  const datasDoLastro = new Set(lastro);
  const trocas: Array<{ inicio: number; fim: number; novo: string }> = [];
  // quantas vezes cada dd/mm aparece na mensagem inteira: a mesma data duas vezes é a frase explicando o erro («pediu sexta, 12/12. Só que 12/12 é sábado»)
  const vezesDaData = new Map<string, number>();
  for (const m of texto.matchAll(BARRA_G)) vezesDaData.set(`${Number(m[1])}/${Number(m[2])}`, (vezesDaData.get(`${Number(m[1])}/${Number(m[2])}`) ?? 0) + 1);

  // por frase: o que vale é «um dia colado numa data» sem mais nada disputando a frase
  for (const f of texto.matchAll(/[^.!?\n]+/g)) {
    const frase = f[0];
    if (!frase.includes('/')) continue;
    const desde = f.index ?? 0;
    const nDias = [...frase.matchAll(DIA_G)].length;
    const nDatas = [...frase.matchAll(BARRA_G)].length;

    for (const par of frase.matchAll(PAR_G)) {
      const iniDia = par.index ?? 0;
      const fimDia = iniDia + par[1]!.length + (par[2]?.length ?? 0);
      const dd = par[3] ?? par[6]!;
      const mm = par[4] ?? par[7]!;
      const anoEscrito = par[5] ?? par[8];
      const d = Number(dd);
      const m = Number(mm);
      const escrito = nome(par[1]!);
      const data = `${dd}/${mm}`;
      const ano = resolverAno(d, m, anoEscrito, hojeISO);
      if (!ano) {
        decisoes.push({ de: escrito, para: '', data, motivo: 'data_invalida', trocou: false });
        continue;
      }
      const certo = diaDaSemana(iso(ano.ano, m, d));
      if (nome(certo) === escrito) continue; // já bate: nada a fazer, nada a registrar
      const dupla = { de: escrito, para: nome(certo), data };
      if (nDias > 1) decisoes.push({ ...dupla, motivo: 'mais_de_um_dia', trocou: false });
      else if (nDatas > 1) decisoes.push({ ...dupla, motivo: 'mais_de_uma_data', trocou: false });
      else if (RELATIVA.test(frase)) decisoes.push({ ...dupla, motivo: 'relativa', trocou: false });
      else if (CONTAGEM.test(frase) && !anoEscrito) decisoes.push({ ...dupla, motivo: 'contagem', trocou: false });
      else if (ano.dias < -MAX_PASSADO_DIAS) decisoes.push({ ...dupla, motivo: 'data_no_passado', trocou: false });
      else if (ano.dias > MAX_FUTURO_DIAS) decisoes.push({ ...dupla, motivo: 'data_longe', trocou: false });
      else if ((vezesDaData.get(`${d}/${m}`) ?? 0) > 1) decisoes.push({ ...dupla, motivo: 'data_repetida', trocou: false });
      else {
        const conc = concordarComODia(frase, iniDia, escrito, nome(certo));
        if ('erro' in conc) decisoes.push({ ...dupla, motivo: conc.erro, trocou: false });
        else {
          // ESPELHO (dia certo, data errada, o erro de digitar a data ao lado): outra data do lastro, a até 7 dias da escrita, cai no dia da semana ESCRITO. Vale MESMO com a data escrita no
          // lastro: turno que consultou duas datas próximas (quarta 07/10 e quinta 08/10) e a frase diz «quarta, 08/10» não sabe qual dos dois errou; nada é trocado, só se mede.
          const aEscrita = iso(ano.ano, m, d);
          const escritaMs = Date.UTC(ano.ano, m - 1, d);
          const espelho = [...datasDoLastro].some((l) => l !== aEscrita && nome(diaDaSemana(l)) === escrito && Math.abs(Date.parse(`${l}T00:00:00Z`) - escritaMs) <= 7 * MS_DIA);
          if (espelho) decisoes.push({ ...dupla, motivo: 'data_diverge_da_agenda', trocou: false });
          // sem lastro (a última checagem, para `data_sem_lastro` contar só o que TROCARIA com lastro): a data pode ter saído da cabeça do modelo
          else if (!datasDoLastro.has(aEscrita)) decisoes.push({ ...dupla, motivo: 'data_sem_lastro', trocou: false });
          else {
            decisoes.push({ ...dupla, motivo: 'trocado', trocou: true });
            trocas.push({ inicio: desde + conc.inicio, fim: desde + fimDia, novo: conc.antes + naFormaDe(par[1]!, par[2], certo) });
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
export function diaDaSemanaNaDeclaracao<T extends { mensagem: string }>(resposta: T | null, agora: Date, tz: string, lastro: ReadonlyArray<string> = []): T | null {
  if (!resposta) return resposta;
  const nela = corrigirDiaDaSemana(resposta.mensagem, agora, tz, lastro);
  return nela.decisoes.some((d) => d.trocou) ? { ...resposta, mensagem: nela.texto } : resposta;
}

/**
 * O dia da decisão ainda está no texto, colado à data nas duas formas lidas? Depois da troca (ligado) é o dia NOVO (`para`); em seco a resposta não mudou, é o que o modelo escreveu (`de`).
 * Usada quando uma trava posterior pode ter cortado a frase (guardrail) e no turno de aviso urgente, em que a confirmação padronizada é ANEXADA depois do aviso do modelo.
 */
export function diaSegueNoTexto(texto: string, d: Pick<DecisaoDoDia, 'de' | 'para' | 'data' | 'trocou'>): boolean {
  const dia = (d.trocou ? d.para : d.de).normalize('NFD').replace(/[̀-ͯ]/g, '');
  const sem = texto.normalize('NFD').replace(/[̀-ͯ]/g, '');
  return new RegExp(String.raw`(?<![\p{L}\p{N}])${dia}(?:-feira)?(?![\p{L}\p{N}])(?:,[ ]|[ ]?\([ ]?)${d.data.replace('/', String.raw`\/`)}`, 'iu').test(sem);
}

/**
 * Grava em `automacao_simulacoes` o par «de → para», a data (dd/mm) e o código do motivo (NUNCA o texto da mensagem nem dado do paciente): no SECO é o que a regra trocaria;
 * no LIGADO é o que ela trocou (o `valor` termina em «(trocou)»; sem isso a trava de 1 hora do `registrarSimulacao`, que não olha o motivo, esconderia um «trocou» logo depois de um «trocaria»). Um registro por cartão e por data (a tabela é por unidade+automação+cartão+alvo): vale a última decisão. Nunca lança.
 */
export function registrarDoDia(unit: { id: string; slug: string }, leadId: number, d: DecisaoDoDia, simular: typeof registrarSimulacao = registrarSimulacao): void {
  if (!Number.isFinite(leadId) || leadId <= 0) return; // cartão sem número: não há onde anotar (o registro com 0 só ia ser descartado adiante)
  try {
    const troca = d.motivo === 'trocado';
    simular(unit, ID_AUTOMACAO_DIA_DA_SEMANA, {
      leadId,
      acao: troca ? 'gravaria' : 'pularia',
      alvo: `dia da semana de ${d.data}`,
      valor: troca ? `${d.de} → ${d.para} (${d.data})${d.trocou ? ' (trocou)' : ''}` : `${d.de} em ${d.data} (fica: ${d.motivo})`,
      motivo: `dia_da_semana_nao_bate_com_a_data; ${troca ? (d.trocou ? 'trocou' : 'trocaria') : 'deixou como está'}: ${d.motivo}`,
    });
  } catch {
    // o registro nunca derruba a resposta
  }
}
