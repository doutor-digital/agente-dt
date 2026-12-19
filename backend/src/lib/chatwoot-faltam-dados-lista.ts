/**
 * LISTA DIÁRIA «FALTAM DADOS» NO GRUPO DA CLÍNICA (automação `chatwoot-lista-faltam-dados`, pedido do João em 14/12/2026): de manhã, o grupo de WhatsApp da clínica recebe a lista dos pacientes
 * que estão numa etapa mas sem os dados que ela pede (a mesma regra do cartão e da guarda: chatwoot-etapa-exige.ts), para a equipe preencher.
 *
 * NASCE DESLIGADA em toda unidade e manda mensagem: só a Doutor Digital liga, primeiro em «só no papel» (decide, anota «mandaria…» e não envia nada).
 *
 *  - O TEXTO é uma função PURA (`textoDaLista`), sem rede nem relógio: simples, sem termo técnico, só o PRIMEIRO nome do paciente (LGPD: nome inteiro, telefone e fala dele nunca vão para o grupo).
 *  - Só conversas ABERTAS, só de segunda a sábado, das 8h30 às 11h no fuso da unidade, uma vez por dia por unidade (a marca do dia é uma linha única em `chatwoot_regua_disparo`: dois processos
 *    ou um reinício nunca mandam duas vezes). Sem ninguém para listar, não manda nada. Sem grupo configurado (`CRM_DEMORA_GRUPOS`), não manda (só o log).
 *  - A lista é decidida AQUI pela regra pura, não pelo filtro do CRM: o Chatwoot devolve as conversas abertas das etapas que exigem algo e o código confere cada uma.
 *  - `nao_saiu`/`recusado` desfaz a marca (tenta de novo no próximo ciclo, ainda dentro da janela); `incerto` (a mensagem PODE ter saído) mantém a marca: nunca em dobro.
 */
import { camposQueFaltam, PAPEIS_QUE_EXIGEM } from './chatwoot-etapa-exige.js';
import { ehMolde, nomeParaGravar, papelDaEtapa, type MapaDeEtapas } from './chatwoot-etapas.js';
import { ETAPAS_GRUPOS } from './chatwoot-etapas-molde.js';

export const ID_LISTA_FALTAM_DADOS = 'chatwoot-lista-faltam-dados';
export const REGRA_DA_LISTA = 'faltam-dados-lista';
/** Quantos pacientes cabem na mensagem; o resto vira «e mais N». */
export const MAXIMO_NA_LISTA = 12;
/** Janela do dia (hora local da unidade): a partir de 8h30 e antes das 11h; domingo não. */
export const JANELA_DA_LISTA = { deMinutos: 8 * 60 + 30, ateMinutos: 11 * 60 } as const;

export interface ConversaDaLista {
  id: number;
  /** o nome do contato como está no CRM (só o primeiro nome vai para o grupo) */
  nome: string;
  /** a etapa como a conta a escreve */
  etapa: string;
  atributos: Record<string, unknown>;
}

export interface ItemDaLista {
  conversa: number;
  nome: string;
  papel: string;
  falta: string[];
}

/** Como a pessoa lê cada coisa que falta (frase curta, sem termo técnico). */
const FRASE_DO_CAMPO: Readonly<Record<string, string>> = {
  data_consulta: 'a data da consulta',
  hora_consulta: 'a hora da consulta',
  categoria_consulta: 'o tipo da consulta',
  quem_agendou: 'quem agendou',
  motivo_nao_fechamento: 'o motivo de não ter fechado',
  retomar_em: 'o dia de voltar a falar',
  valor_fechado: 'o valor fechado',
  programa: 'o programa',
  motivo_nao_agendamento: 'o motivo',
  ligacoes: 'as ligações (pelo menos 3)',
  qualificacao: 'a qualificação',
};

/** O verbo concorda com o que falta: mais de uma coisa, ou uma coisa no plural («as ligações»). */
const PLURAL = new Set(['ligacoes']);
const verbo = (falta: readonly string[]): string => (falta.length > 1 || PLURAL.has(falta[0] ?? '') ? 'faltam' : 'falta');

const juntar = (l: string[]): string => (l.length <= 1 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}`);

/** O primeiro nome, com a inicial maiúscula; nome que não é de gente (número, vazio) vira «Paciente». */
export function primeiroNomeDaLista(nome: string): string {
  const p = String(nome ?? '').trim().split(/\s+/)[0] ?? '';
  if (!/^[A-Za-zÀ-ÖØ-öø-ÿ]{2,}/.test(p)) return 'Paciente';
  return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
}

/** Do que o Chatwoot devolveu para quem está na lista: a regra pura, na ordem do funil e, dentro da etapa, da conversa mais nova para a mais antiga. */
export function itensDaLista(conversas: readonly ConversaDaLista[], o: { mapa: MapaDeEtapas; tem: (chave: string) => boolean }): ItemDaLista[] {
  const itens: ItemDaLista[] = [];
  for (const c of conversas) {
    const papel = papelDaEtapa(o.mapa, c.etapa);
    const falta = camposQueFaltam(papel, c.atributos, o.tem);
    if (falta.length) itens.push({ conversa: c.id, nome: primeiroNomeDaLista(c.nome), papel, falta });
  }
  const ordem = (p: string): number => {
    const i = PAPEIS_QUE_EXIGEM.indexOf(p);
    return i < 0 ? 99 : i;
  };
  return itens.sort((a, b) => ordem(a.papel) - ordem(b.papel) || b.conversa - a.conversa);
}

/** O nome da etapa como a clínica a lê: o do molde («Agendou», «Esperando atendimento»…) ou, em conta com nomes próprios, o nome dela. */
export function rotuloDaEtapaNaLista(mapa: MapaDeEtapas, papel: string): string {
  if (!ehMolde(mapa)) return nomeParaGravar(mapa, papel) ?? papel;
  for (const g of ETAPAS_GRUPOS) for (const e of g.itens) if (e.grava === papel) return e.rot;
  return papel;
}

/**
 * A mensagem do grupo, ou null quando não há ninguém para listar. `rotuloDaEtapa(papel)` dá o nome da etapa; `linkDe(id)` (opcional) dá o endereço da conversa.
 * Cabe em ~1.400 caracteres (a Evolution corta em 1.500): se não couber, tira pacientes do FIM e diz quantos faltam.
 */
export function textoDaLista(itens: readonly ItemDaLista[], o: { rotuloDaEtapa: (papel: string) => string; linkDe?: (conversa: number) => string | null; maximo?: number }): string | null {
  if (!itens.length) return null;
  const monta = (n: number): string => {
    const vistos = itens.slice(0, n);
    const linhas: string[] = ['Bom dia! 📋 Estes pacientes estão numa etapa, mas ainda faltam dados para preencher:'];
    let atual = '';
    for (const it of vistos) {
      if (it.papel !== atual) {
        atual = it.papel;
        const total = itens.filter((x) => x.papel === it.papel).length;
        linhas.push('', `${o.rotuloDaEtapa(it.papel)} (${total})`);
      }
      const link = o.linkDe?.(it.conversa);
      linhas.push(`• ${it.nome}: ${verbo(it.falta)} ${juntar(it.falta.map((k) => FRASE_DO_CAMPO[k] ?? k))}${link ? `\n  ${link}` : ''}`);
    }
    const resto = itens.length - vistos.length;
    if (resto > 0) linhas.push('', `… e mais ${resto} ${resto === 1 ? 'paciente' : 'pacientes'}.`);
    linhas.push('', itens.length === 1 ? 'Abra a conversa e preencha para sair desta lista.' : 'Abra cada conversa e preencha para sair desta lista.');
    return linhas.join('\n');
  };
  let n = Math.min(itens.length, o.maximo ?? MAXIMO_NA_LISTA);
  let texto = monta(n);
  while (texto.length > 1400 && n > 1) texto = monta(--n);
  return texto;
}

/** É hora da lista desta unidade? Segunda a sábado, das 8h30 às 11h, no fuso dela. `dia` = AAAA-MM-DD local (a chave do dia). */
export function horaDaLista(partes: { ano: number; mes: number; dia: number; hora: number; min: number }): { vale: boolean; dia: string } {
  const dia = `${partes.ano}-${String(partes.mes).padStart(2, '0')}-${String(partes.dia).padStart(2, '0')}`;
  const diaDaSemana = new Date(Date.UTC(partes.ano, partes.mes - 1, partes.dia)).getUTCDay(); // 0 = domingo
  const minutos = partes.hora * 60 + partes.min;
  return { vale: diaDaSemana !== 0 && minutos >= JANELA_DA_LISTA.deMinutos && minutos < JANELA_DA_LISTA.ateMinutos, dia };
}

/** Os nomes das etapas desta conta que exigem algo (para pedir só essas conversas ao CRM). Papel que a conta não tem fica de fora. */
export function etapasParaPedir(mapa: MapaDeEtapas): string[] {
  // conta com mapa: só as etapas que ELA tem (o «substituto» de um papel que a conta não tem, como «Esperando humano» → «Sofia qualifica», não exige nada e só traria conversa à toa)
  const nomes = ehMolde(mapa) ? PAPEIS_QUE_EXIGEM.map((p) => nomeParaGravar(mapa, p)) : mapa.comercial.filter((e) => PAPEIS_QUE_EXIGEM.includes(e.papel)).map((e) => e.nome);
  return [...new Set(nomes.filter((x): x is string => !!x))];
}

/**
 * O corpo do `POST conversations/filter`: conversas ABERTAS (status E etapa, uma linha por etapa ligadas por OU; o filtro do Chatwoot não tem parênteses).
 * Conta sem NENHUMA etapa que exija algo: null (o filtro vazio seria recusado pelo CRM; não há o que consultar, a lista é «nada a listar»).
 */
export function consultaDasEtapas(nomesDeEtapa: readonly string[]): { payload: Array<Record<string, unknown>> } | null {
  if (!nomesDeEtapa.length) return null;
  const l: Array<Record<string, unknown>> = [];
  nomesDeEtapa.forEach((nome, i) => {
    const fim = i === nomesDeEtapa.length - 1;
    l.push({ attribute_key: 'status', filter_operator: 'equal_to', values: ['open'], query_operator: 'AND' });
    l.push({ attribute_key: 'etapa', filter_operator: 'equal_to', values: [nome], query_operator: fim ? null : 'OR' });
  });
  return { payload: l };
}

// ── o ciclo de uma unidade, com portas de mentira nos testes ────────────────────────────────────

export interface LeituraDaLista {
  conversas: ConversaDaLista[];
  mapa: MapaDeEtapas;
  tem: (chave: string) => boolean;
  linkDe: (conversa: number) => string | null;
}

/** O teto de conversas da lista: conta SÓ as da caixa/unidade certa (as de outras caixas da mesma conta não gastam o teto). */
export const TETO_DE_CONVERSAS = 200;
/** Páginas de 25 que se pede no máximo (rede de segurança: uma conta cheia de outras caixas não faz o laço rodar sem fim). */
export const PAGINAS_NO_MAXIMO = 40;

/**
 * Lê as páginas do CRM até acabar ou até `TETO_DE_CONVERSAS` conversas DA UNIDADE: `aceita(bruta)` devolve a conversa da unidade (ou null para as de outra caixa, do histórico…).
 * Página com menos de 25 é a última. Devolve também se bateu no teto.
 */
export async function lerPaginasDaUnidade(buscar: (pagina: number) => Promise<unknown[]>, aceita: (bruta: any) => ConversaDaLista | null): Promise<{ conversas: ConversaDaLista[]; noTeto: boolean }> {
  const conversas: ConversaDaLista[] = [];
  for (let pagina = 1; pagina <= PAGINAS_NO_MAXIMO; pagina++) {
    const lote = await buscar(pagina);
    for (const bruta of lote) {
      const c = aceita(bruta);
      if (!c) continue;
      conversas.push(c);
      if (conversas.length >= TETO_DE_CONVERSAS) return { conversas, noTeto: true };
    }
    if (lote.length < 25) break;
  }
  return { conversas, noTeto: false };
}

export interface PortasDaLista {
  /** o canal dos avisos (Evolution) está configurado neste servidor? Sem ele, ligada, a lista não tem como sair: anota o dia e pára (nada de reler o CRM a cada ciclo) */
  canalPronto(): boolean;
  /** a marca do dia já existe (a lista deste dia já foi mandada, ou anotada em seco)? Perguntado ANTES de ler o CRM: depois de enviar, nada mais é lido naquele dia */
  jaFeita(chave: string, modo: 'seco' | 'ligado'): Promise<boolean>;
  /** as conversas abertas das etapas que exigem algo + as definições da conta; null = não deu para ler (nada é mandado) */
  ler(): Promise<LeituraDaLista | null>;
  /** o grupo de WhatsApp da clínica; null = não configurado */
  grupo(): string | null;
  /** a marca do dia: true = é a primeira (pode agir); false = já existe */
  reivindicar(chave: string, modo: 'seco' | 'ligado', resumo: string): Promise<boolean>;
  desfazer(chave: string, modo: 'seco' | 'ligado'): Promise<void>;
  enviar(grupo: string, texto: string): Promise<'ok' | 'nao_saiu' | 'incerto' | 'recusado'>;
}

export type DesfechoDaLista = 'fora-da-janela' | 'sem-leitura' | 'nada-a-listar' | 'sem-grupo' | 'sem-canal' | 'ja-feita' | 'seco' | 'enviada' | 'nao-saiu' | 'incerto';

/**
 * Um ciclo da lista para UMA unidade (`estado` nunca é `desligado` aqui). Nunca lança. Em seco decide, anota a marca (`~seco`) e escreve no log o que mandaria (a contagem, nunca os nomes).
 */
export async function cicloDaLista(slug: string, estado: 'seco' | 'ligado', partes: Parameters<typeof horaDaLista>[0], p: PortasDaLista, aviso: (msg: string, dados: Record<string, unknown>) => void = () => undefined): Promise<DesfechoDaLista> {
  const h = horaDaLista(partes);
  if (!h.vale) return 'fora-da-janela';
  const chave = `${slug}|${h.dia}`;
  try {
    if (await p.jaFeita(chave, estado)) return 'ja-feita'; // a marca do dia vem ANTES da leitura do CRM
    // ligada e SEM para onde mandar (canal dos avisos ou grupo não configurado): registra UMA vez no dia e pára; os ciclos seguintes do dia caem na marca e não leem o CRM. Configurar depois vale a partir do dia seguinte
    if (estado === 'ligado' && (!p.canalPronto() || !p.grupo())) {
      const semCanal = !p.canalPronto();
      if (!(await p.reivindicar(chave, estado, semCanal ? 'canal dos avisos não configurado: nada enviado' : 'grupo da clínica não configurado: nada enviado'))) return 'ja-feita';
      aviso(`lista-faltam-dados: ${semCanal ? 'o canal dos avisos (Evolution) não está configurado' : 'sem grupo configurado para a unidade'}; nada será mandado hoje`, { unit: slug });
      return semCanal ? 'sem-canal' : 'sem-grupo';
    }
    const leitura = await p.ler();
    if (!leitura) return 'sem-leitura';
    const itens = itensDaLista(leitura.conversas, leitura);
    const texto = textoDaLista(itens, { rotuloDaEtapa: (papel) => rotuloDaEtapaNaLista(leitura.mapa, papel), linkDe: leitura.linkDe });
    if (!texto) return 'nada-a-listar';
    const grupo = p.grupo();
    if (!(await p.reivindicar(chave, estado, `${estado === 'seco' ? 'mandaria' : 'mandou'} a lista de ${itens.length} paciente(s)`))) return 'ja-feita';
    if (estado === 'seco') {
      aviso('lista-faltam-dados: mandaria a lista (só no papel, nada foi enviado)', { unit: slug, pacientes: itens.length, temGrupo: !!grupo, caracteres: texto.length });
      return 'seco';
    }
    const r = await p.enviar(grupo!, texto);
    if (r === 'ok') {
      aviso('lista-faltam-dados: lista enviada ao grupo', { unit: slug, pacientes: itens.length });
      return 'enviada';
    }
    if (r === 'incerto') {
      aviso('lista-faltam-dados: o envio ficou incerto; a marca do dia fica (não repete)', { unit: slug });
      return 'incerto';
    }
    await p.desfazer(chave, estado); // não saiu: tenta de novo no próximo ciclo, dentro da janela
    aviso(`lista-faltam-dados: o envio não saiu (${r}); tenta de novo no próximo ciclo`, { unit: slug });
    return 'nao-saiu';
  } catch (err) {
    aviso(`lista-faltam-dados: falhou (${String(err)})`, { unit: slug });
    return 'sem-leitura';
  }
}
