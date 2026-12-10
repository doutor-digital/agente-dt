/**
 * A lógica da «Visão da rede» (aba Automações), sem React: decodificar a resposta do servidor, contar, filtrar e dizer de onde vem cada estado.
 * Fica fora do componente para ser TESTADA (`automacoes-rede-logica.test.ts`, rodado no CI com `node --test`) — o front não tem outro runner.
 * Por isso: sem enum, sem import de valor de módulo com alias, só `import type` do que é tipo.
 */
import type { VisaoDaRedeBruta } from './api';
import { FUSO_DA_OPERACAO, diaEm } from './fusos.ts';

export type EstadoRede = 'ligado' | 'seco' | 'desligado';
export type TipoDaUnidade = 'clinica' | 'auxiliar';
/** `banco` = alguém decidiu pela tela (tem autor e data) · `ambiente` = a unidade está na lista do .env do servidor · `padrao` = padrão do catálogo · `fora` = regra do código. */
export type OrigemRede = 'banco' | 'ambiente' | 'padrao' | 'fora';

export interface CelulaRede {
  slug: string;
  tipo: TipoDaUnidade;
  estado: EstadoRede;
  origem: OrigemRede;
  atualizadoPor: string | null;
  atualizadoEm: string | null;
}

export interface AutomacaoRede {
  id: string;
  nome: string;
  /** UMA frase de gente (até 120 caracteres): o que a clínica percebe com a chave ligada. A linha da tela mostra esta; o `oQueFaz` fica no «Detalhe técnico». */
  resumo: string;
  oQueFaz: string;
  pegadinha: string | null;
  risco: string;
  temSeco: boolean;
  exigeSecoAntes: boolean;
  quandoVazio: 'desligado' | 'todas' | 'seco';
  /** Todas as unidades (clínicas e contas auxiliares), na ordem da resposta. Quem mostra escolhe com `celulasVisiveis`. */
  porUnidade: CelulaRede[];
}

export const HORA = 3_600_000;
export const DIA = 24 * HORA;
/** Papel de mais de 1 dia = «vencido»: «só no papel» não pode virar lugar onde a chave mora. */
export const LIMITE_PAPEL_VENCIDO_MS = DIA;

const ESTADO_DA_LETRA: Record<string, EstadoRede> = { l: 'ligado', s: 'seco', d: 'desligado' };
const ORIGEM_DA_LETRA: Record<string, OrigemRede> = { b: 'banco', a: 'ambiente', p: 'padrao', f: 'fora' };

/** A resposta compacta do servidor → uma lista de automações com as células já legíveis. Código desconhecido vira «desligado / padrão» (o lado seguro). */
export function decodificar(v: VisaoDaRedeBruta): AutomacaoRede[] {
  const mudanca = new Map(v.mudancas.map((m) => [`${m.a}:${m.u}`, m]));
  return v.automacoes.map((a, i) => ({
    ...a,
    porUnidade: v.unidades.map((u, j): CelulaRede => {
      const codigo = v.estados[i]?.[j] ?? '';
      const origem = ORIGEM_DA_LETRA[codigo[1] ?? ''] ?? 'padrao';
      const m = origem === 'banco' ? mudanca.get(`${i}:${j}`) : undefined;
      return {
        slug: u.slug,
        tipo: u.tipo,
        estado: ESTADO_DA_LETRA[codigo[0] ?? ''] ?? 'desligado',
        origem,
        atualizadoPor: m?.por ?? null,
        atualizadoEm: m?.em ?? null,
      };
    }),
  }));
}

/** Só as clínicas, ou também as contas auxiliares — tudo o que a tela conta (placar, avisos, filtros) passa por aqui. */
export function celulasVisiveis(a: AutomacaoRede, incluirAuxiliares: boolean): CelulaRede[] {
  return incluirAuxiliares ? a.porUnidade : a.porUnidade.filter((c) => c.tipo === 'clinica');
}

/** `desligado` NÃO inclui as unidades «fora» (regra do código: a chave nunca liga ali) — essas vão em `naoSeAplica`, que não é o mesmo que escolher desligar. */
export type ResumoDeEstados = Record<EstadoRede, number> & { naoSeAplica: number };

export const ehForaDaChave = (c: CelulaRede): boolean => c.origem === 'fora';

export function resumoDe(cs: CelulaRede[]): ResumoDeEstados {
  const r: ResumoDeEstados = { ligado: 0, seco: 0, desligado: 0, naoSeAplica: 0 };
  for (const c of cs) {
    if (ehForaDaChave(c)) r.naoSeAplica++;
    else r[c.estado]++;
  }
  return r;
}

/** Quantas contas auxiliares têm a chave LIGADA — é o que a linha avisa («+ ligada em N contas auxiliares») quando as auxiliares estão escondidas. */
export const auxiliaresLigadas = (a: AutomacaoRede): number => a.porUnidade.filter((c) => c.tipo === 'auxiliar' && c.estado === 'ligado').length;

/** O aviso a mostrar na linha: só com as auxiliares escondidas e só quando N > 0 (com elas à mostra, a conta já as inclui). */
export function avisoDeAuxiliares(a: AutomacaoRede, incluirAuxiliares: boolean): string | null {
  const n = incluirAuxiliares ? 0 : auxiliaresLigadas(a);
  if (n === 0) return null;
  return `+ ligada em ${n} ${n === 1 ? 'conta auxiliar' : 'contas auxiliares'}`;
}

export function idadeMs(c: CelulaRede, agora: number): number | null {
  return c.atualizadoEm ? Math.max(0, agora - new Date(c.atualizadoEm).getTime()) : null;
}

/** «no papel» com DATA (alguém pôs pela tela) há mais de 1 dia: é o «pus no papel e esqueci». */
export function papelVencido(c: CelulaRede, agora: number): boolean {
  const i = idadeMs(c, agora);
  return c.estado === 'seco' && i !== null && i > LIMITE_PAPEL_VENCIDO_MS;
}

/** «no papel» SEM data (ninguém gravou: nasceu no papel pelo padrão, ou vem do .env): é «nasceu no papel e nunca foi ligada» — outra coisa que o vencido. */
export function papelSemData(c: CelulaRede): boolean {
  return c.estado === 'seco' && c.atualizadoEm === null;
}

export type Janela = 'hoje' | '7d';

/** «hoje» = o dia de Brasília (o relógio da operação), não o do navegador de quem olha. */
export function mudouNaJanela(c: CelulaRede, janela: Janela, agora: number): boolean {
  if (!c.atualizadoEm) return false;
  const t = new Date(c.atualizadoEm).getTime();
  if (janela === '7d') return agora - t <= 7 * DIA && t <= agora + HORA;
  return diaEm(FUSO_DA_OPERACAO, t) === diaEm(FUSO_DA_OPERACAO, agora);
}

export function haQuanto(ms: number): string {
  if (ms < 60_000) return 'agora há pouco';
  if (ms < HORA) return `há ${Math.floor(ms / 60_000)} min`;
  if (ms < DIA) return `há ${Math.floor(ms / HORA)} h`;
  const d = Math.floor(ms / DIA);
  return `há ${d} ${d === 1 ? 'dia' : 'dias'}`;
}

/** O rótulo de onde vem o estado de uma célula que NÃO tem data (as de origem «banco» mostram data e autor). */
export function rotuloDaOrigem(o: OrigemRede): string | null {
  if (o === 'ambiente') return 'pelo .env do servidor';
  if (o === 'padrao') return 'padrão do catálogo';
  if (o === 'fora') return 'fora (regra do código)';
  return null;
}

/**
 * O rótulo de uma célula SEM data. Quem é «banco» mas chega sem data é quem mudou entre as duas leituras do servidor (voltou ao padrão pela seta
 * «devolver ao .env», ou foi gravado agora): a linha de `unit_automacoes` não estava mais lá (ou ainda não estava) quando as datas foram lidas.
 */
export function rotuloDaCelula(c: CelulaRede): string | null {
  if (c.origem === 'banco' && c.atualizadoEm === null) return 'sem data: mudou durante a leitura';
  return rotuloDaOrigem(c.origem);
}

// ── filtros ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type FiltroEstado = 'todas' | 'ligadas' | 'papel';
/** Dentro de «No papel»: tudo, só o vencido (com data, > 1 dia) ou só o sem data. */
export type FiltroPapel = 'todos' | 'vencido' | 'semData';
export interface Filtros {
  busca: string;
  estado: FiltroEstado;
  papel: FiltroPapel;
  janela: Janela | null;
  soMensagem: boolean;
}
export const SEM_FILTROS: Filtros = { busca: '', estado: 'todas', papel: 'todos', janela: null, soMensagem: false };

/** Tira acento e caixa — a busca acha «mensagem» em «Mensagém» e «confirmacao» em «confirmação». */
export const semAcento = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** O filtro vale sobre o que está VISÍVEL: com as contas auxiliares escondidas, uma chave que só está no papel numa delas não aparece em «No papel». */
export function passa(a: AutomacaoRede, f: Filtros, agora: number, incluirAuxiliares: boolean): boolean {
  const cs = celulasVisiveis(a, incluirAuxiliares);
  if (f.soMensagem && a.risco !== 'manda-mensagem') return false;
  // «Ligadas» mantém a chave que só está ligada numa conta auxiliar escondida (a linha avisa «+ ligada em N contas auxiliares»)
  if (f.estado === 'ligadas' && !cs.some((c) => c.estado === 'ligado') && avisoDeAuxiliares(a, incluirAuxiliares) === null) return false;
  if (f.estado === 'papel') {
    const certa = f.papel === 'vencido' ? (c: CelulaRede) => papelVencido(c, agora) : f.papel === 'semData' ? papelSemData : (c: CelulaRede) => c.estado === 'seco';
    if (!cs.some(certa)) return false;
  }
  const j = f.janela;
  if (j && !cs.some((c) => mudouNaJanela(c, j, agora))) return false;
  const q = semAcento(f.busca.trim());
  if (q && !semAcento(`${a.nome} ${a.resumo} ${a.oQueFaz} ${a.pegadinha ?? ''}`).includes(q)) return false;
  return true;
}

export interface Placar {
  /** automações ligadas em ao menos uma unidade visível — ou só numa conta auxiliar escondida (o mesmo critério do filtro «Ligadas») */
  ligadas: number;
  papel: number;
  /** automações com papel vencido (com data) / quantas células (chave × unidade) */
  vencidas: number;
  vencidasCelulas: number;
  /** automações no papel sem data / células */
  semData: number;
  semDataCelulas: number;
  hoje: number;
  semana: number;
  mensagem: number;
}

export function placarDaRede(automacoes: AutomacaoRede[], agora: number, incluirAuxiliares: boolean): Placar {
  const p: Placar = { ligadas: 0, papel: 0, vencidas: 0, vencidasCelulas: 0, semData: 0, semDataCelulas: 0, hoje: 0, semana: 0, mensagem: 0 };
  for (const a of automacoes) {
    const cs = celulasVisiveis(a, incluirAuxiliares);
    if (cs.some((c) => c.estado === 'ligado') || avisoDeAuxiliares(a, incluirAuxiliares) !== null) p.ligadas++;
    if (cs.some((c) => c.estado === 'seco')) p.papel++;
    const v = cs.filter((c) => papelVencido(c, agora)).length;
    if (v > 0) {
      p.vencidas++;
      p.vencidasCelulas += v;
    }
    const sd = cs.filter(papelSemData).length;
    if (sd > 0) {
      p.semData++;
      p.semDataCelulas += sd;
    }
    if (cs.some((c) => mudouNaJanela(c, 'hoje', agora))) p.hoje++;
    if (cs.some((c) => mudouNaJanela(c, '7d', agora))) p.semana++;
    if (a.risco === 'manda-mensagem') p.mensagem++;
  }
  return p;
}

// ── ordem da lista ──────────────────────────────────────────────────────────────────────────────────────────────────

const tempo = (c: CelulaRede): number | null => (c.atualizadoEm ? new Date(c.atualizadoEm).getTime() : null);

/**
 * A ordem da lista quando há filtro (sem filtro a tela agrupa por tipo de risco e mantém a do catálogo):
 *  - «mudou hoje / em 7 dias»: o que mudou por último primeiro;
 *  - «no papel, sem data»: quem está sem data em MAIS clínicas primeiro (sem data não há «mais antigo»: o critério é o tamanho do esquecimento);
 *  - «no papel» e «vencido»: o papel mais antigo primeiro; quem não tem nenhuma data vem depois, ordenado pelo número de unidades no papel.
 * Nunca devolve NaN ao comparar (Infinity − Infinity quebrava a ordem): empate mantém a ordem do catálogo (o `sort` do JS é estável).
 */
export function ordenarLista(lista: AutomacaoRede[], f: Filtros, agora: number, incluirAuxiliares: boolean): AutomacaoRede[] {
  const visiveis = (a: AutomacaoRede) => celulasVisiveis(a, incluirAuxiliares);
  const copia = [...lista];
  if (f.janela) {
    const j = f.janela;
    const ultima = (a: AutomacaoRede) => Math.max(...visiveis(a).filter((c) => mudouNaJanela(c, j, agora)).map((c) => tempo(c) ?? 0));
    return copia.sort((x, y) => ultima(y) - ultima(x));
  }
  if (f.estado !== 'papel') return copia;
  if (f.papel === 'semData') {
    const n = (a: AutomacaoRede) => visiveis(a).filter(papelSemData).length;
    return copia.sort((x, y) => n(y) - n(x));
  }
  const certa = f.papel === 'vencido' ? (c: CelulaRede) => papelVencido(c, agora) : (c: CelulaRede) => c.estado === 'seco';
  const maisAntigo = (a: AutomacaoRede) => Math.min(Infinity, ...visiveis(a).filter(certa).map((c) => tempo(c) ?? Infinity));
  const quantas = (a: AutomacaoRede) => visiveis(a).filter(certa).length;
  return copia.sort((x, y) => {
    const tx = maisAntigo(x);
    const ty = maisAntigo(y);
    if (tx !== ty) return tx < ty ? -1 : 1; // Infinity === Infinity cai no empate; nunca subtrai
    return quantas(y) - quantas(x);
  });
}

/** O modo com que a aba abre, e para o qual volta quando a pessoa troca de unidade: sem unidade escolhida («ver todas») só a rede faz sentido. */
export type ModoDaAba = 'unidade' | 'rede';
export const modoParaUnidade = (unidadeEscolhida: string | null | undefined): ModoDaAba => (unidadeEscolhida ? 'unidade' : 'rede');

// ── texto ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Abreviações que terminam em ponto sem terminar a frase («Dr.», «Dra.»). */
const ABREVIACOES = new Set(['dr', 'dra', 'drs', 'sr', 'sra', 'srs', 'prof', 'profa', 'ex', 'ref', 'vs', 'obs', 'tel', 'nº', 'no', 'art', 'cap', 'fl']);

/** A primeira frase do texto (até o primeiro ponto final seguido de espaço, pulando «Dr.»); o resto vira «mais» no clique. */
export function primeiraFrase(texto: string): { frase: string; temMais: boolean } {
  const t = texto.trim();
  const fim = /[.!?](?=\s|$)/g;
  let m: RegExpExecArray | null;
  while ((m = fim.exec(t)) !== null) {
    const antes = /([\p{L}º]+)$/u.exec(t.slice(0, m.index))?.[1]?.toLowerCase() ?? '';
    if (m[0] === '.' && ABREVIACOES.has(antes)) continue;
    const frase = t.slice(0, m.index + 1);
    return { frase, temMais: frase.length < t.length };
  }
  return { frase: t, temMais: false };
}

/** «Doutor Hérnia Serra» → «Serra»: a rede toda tem o mesmo prefixo, e repeti-lo só atrapalha a leitura. */
export const nomeCurto = (nome: string): string => nome.replace(/^Doutor H[ée]rnia\s+/i, '');
