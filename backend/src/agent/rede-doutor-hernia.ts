/**
 * O que a Sofia de uma clínica Doutor Hérnia precisa saber da REDE (lista de prioridades da IA, 21/10/2026).
 *
 * Três coisas, todas só para unidade Doutor Hérnia (o Instituto Trauma, a HM Tecnologia e o escritório de
 * advocacia também têm Sofia, e nada disto vale para eles):
 *
 *  1. "É MÉDICO?" (item 5). A resposta é uma frase fixa: "Somos fisioterapeutas especialistas no tratamento da
 *     coluna pelo método Doutor Hérnia." Até 21/10 ela aparecia 0 vezes. Os prompts próprios de Taubaté, Mossoró
 *     e Boa Vista chamam a fisioterapeuta de "Dra." — por isso a regra diz que vale acima do texto da unidade.
 *     Lista de Marabá (21/10): só a PERGUNTA disparava a frase. A paciente que dá o médico por certo (lead 28264328,
 *     "quero ver se o dr passa uma medicação mas potente") ouviu o preço e foi marcada sem saber que não sai receita.
 *
 *  2. "AVALIAÇÃO" → "CONSULTA COM O NOSSO ESPECIALISTA" (item 16, decisão do João em 21/10). 4,8% das mensagens
 *     usavam "avaliação". O nome da consulta é fixo e vai no masculino, mesmo quando quem atende é uma mulher.
 *
 *  3. A REDE DE UNIDADES (item 7). A Sofia de Marabá disse que não existe unidade em Canaã (lead 28491142) e a de
 *     Parauapebas negou Marabá (lead 28691340): não havia lista nenhuma no prompt. A lista sai da tabela `units`
 *     do agente, em tempo de execução (unidade nova entra sozinha), com cache curto. A tabela não tem cidade/UF:
 *     o rótulo vem de `VALOR_POR_UNIDADE` (o mesmo "Cidade/UF" que o robô do ⌂ Unidade grava no cartão) e, se a
 *     unidade não estiver lá, do nome dela ("Doutor Hérnia Divinópolis" → "Divinópolis").
 *     A rede da franquia é MAIOR que as unidades atendidas pela Sofia — cidade fora da lista nunca vira "não temos".
 *
 *  4. CIDADE SEM UNIDADE → AS DO MESMO ESTADO (auditoria de Araguaína, 21/10/2026). Paciente de Belém/Castanhal
 *     ouviu "não tenho informação de unidade em Belém ou Castanhal" (lead 28778230), e a equipe completou com "não
 *     temos unidades nesses locais" — sem que ninguém dissesse que no Pará há Marabá, Parauapebas e Canaã dos
 *     Carajás. Pedido do João: a lista vai agrupada por estado, e a Sofia diz quais unidades existem no estado
 *     dele (e a mais próxima, se souber) e oferece o encaminhamento; a tarefa para a equipe continua.
 */
import type { Unit } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { VALOR_POR_UNIDADE, falaDaCidade } from '../lib/unidade-no-cartao.js';
import { estadoDaAutomacao } from '../lib/automacoes-estado.js';

/** A resposta para "é médico?" — exatamente esta, pedido do João. */
export const FRASE_E_MEDICO = 'Somos fisioterapeutas especialistas no tratamento da coluna pelo método Doutor Hérnia.';

/** Como a consulta se chama para o paciente (no lugar de "avaliação"). */
export const NOME_DA_CONSULTA = 'consulta com o nosso especialista';

const PREFIXO_DH = 'doutor-hernia-';
/** `acailandia-resgate`, `imperatriz-financeiro`…: dividem a conta da unidade dona, não são outra clínica. */
const CONTA_COMPARTILHADA = /-(resgate|tratamento|financeiro)$/;

/**
 * A unidade dona da conta: `acailandia-resgate` → `doutor-hernia-acailandia`; a unidade que não divide conta volta igual.
 * Quem precisa contar clínicas (e não contas) usa esta, não um regex próprio.
 */
export function unidadeDona(slug: string): string {
  const s = String(slug ?? '').trim().toLowerCase();
  if (!CONTA_COMPARTILHADA.test(s)) return s;
  const base = s.replace(CONTA_COMPARTILHADA, '');
  return base.startsWith(PREFIXO_DH) ? base : PREFIXO_DH + base;
}

const DH_NO_NOME = /doutor\s*h[eé]rnia/i;
const DH_NO_KOMMO = /doutorhernia/i;

export interface UnidadeDaRede {
  id: string;
  slug: string;
  /** "Marabá/PA"; sem UF quando a unidade não está no mapa do ⌂ Unidade. */
  cidade: string;
  kommoSubdomain: string | null;
  /** Dona do Kommo quando a unidade divide o CRM com outra (Caxias → Petrópolis). */
  contaDoCrm: string | null;
  /** WhatsApp público da unidade, já no formato de mostrar: "(94) 99123-4567". */
  whatsapp: string | null;
  endereco: string | null;
  /** O `clinicMapUrl` da unidade: serve só para a trava de saída reconhecer o link de mapa de OUTRA clínica como cadastrado (não vai ao prompt). */
  mapa?: string | null;
}

type UnidadeParaDH = Pick<Unit, 'slug' | 'name' | 'personaCompanyName' | 'kommoSubdomain'> & {
  id?: string;
  /** Nome da IA desta unidade (`units.persona_agent_name`). Vazio = "Sofia". */
  personaAgentName?: string | null;
  /** Como chamar quem atende (`units.professional_title`). Vazio/NULL = o padrão da rede ("fisioterapeuta"). */
  professionalTitle?: string | null;
};

/**
 * O tratamento de quem atende, pronto para entrar no prompt: espaços colapsados (inclusive quebra de linha) e sem aspas, que fechariam a citação onde ele
 * entra. `null` quando não há (NULL, undefined, '' ou só espaços). É O ÚNICO lugar que limpa o campo: prompt, cartão e ferramenta de agenda usam esta função.
 */
export function tratamentoDeQuemAtende(bruto: string | null | undefined): string | null {
  return (bruto ?? '').replace(/["“”]/g, '').replace(/\s+/g, ' ').trim() || null;
}

/** O tratamento da unidade para quem atende (ver `tratamentoDeQuemAtende`). */
export function tratamentoDaUnidade(unit: Pick<UnidadeParaDH, 'professionalTitle'> | null | undefined): string | null {
  return tratamentoDeQuemAtende(unit?.professionalTitle);
}

/** O nome da IA numa clínica Doutor Hérnia: o da unidade, se cadastrado, ou "Sofia". Sempre sem "Dra."/"Doutora". */
export function nomeDaIaDH(unit: Pick<UnidadeParaDH, 'personaAgentName'> | null | undefined): string {
  const nome = semTituloDeDoutora(unit?.personaAgentName?.trim() ?? '');
  return nome || 'Sofia';
}

/**
 * A unidade é uma clínica Doutor Hérnia? Pelo slug (`doutor-hernia-*`), pelo nome/empresa da persona, pelo
 * subdomínio do Kommo ou — para os slugs que dividem a conta (`acailandia-resgate`) — por dividir o Kommo com
 * uma unidade da rede.
 */
export function ehDoutorHernia(unit: UnidadeParaDH, rede: ReadonlyArray<UnidadeDaRede> = []): boolean {
  if (unit.slug?.startsWith(PREFIXO_DH)) return true;
  if (DH_NO_NOME.test(unit.name ?? '') || DH_NO_NOME.test(unit.personaCompanyName ?? '')) return true;
  if (DH_NO_KOMMO.test(unit.kommoSubdomain ?? '')) return true;
  // `imperatriz-resgate` → `doutor-hernia-imperatriz`: a dona da conta é da rede (no mapa do ⌂ Unidade ou na lista).
  if (unit.slug && CONTA_COMPARTILHADA.test(unit.slug)) {
    const dona = PREFIXO_DH + unit.slug.replace(CONTA_COMPARTILHADA, '');
    if (dona in VALOR_POR_UNIDADE || rede.some((r) => r.slug === dona)) return true;
  }
  const sub = unit.kommoSubdomain?.trim();
  return !!sub && rede.some((r) => r.kommoSubdomain === sub);
}

function semAcento(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/** "Doutor Hérnia Açailândia" → "Açailândia"; nome que não diz a cidade cai no slug. */
function nomeCurto(nome: string | null | undefined, slug: string): string {
  const curto = String(nome ?? '').replace(/^\s*doutor\s+h[eé]rnia\s*[-–·:]?\s*/i, '').trim();
  if (curto && !['comercial', 'unidade', 'clinica'].includes(semAcento(curto))) return curto;
  return slug
    .replace(new RegExp(`^${PREFIXO_DH}`), '')
    .split('-')
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ');
}

/**
 * Unidades da rede que o robô do ⌂ Unidade não cobre (e por isso não estão em VALOR_POR_UNIDADE): só a UF, para a
 * lista por estado. Fica aqui, e não no mapa do robô, para não fazer o robô passar a escrever nesses cartões.
 */
const CIDADE_FORA_DO_MAPA: Record<string, string> = {
  divinopolis: 'Divinópolis/MG',
  timbo: 'Timbó/SC',
};

/** "Cidade/UF" da unidade: o mapa do ⌂ Unidade primeiro; depois o nome (procurando também nas contas divididas). */
export function cidadeDaUnidade(slug: string, nome: string | null | undefined): string {
  const regra = VALOR_POR_UNIDADE[slug];
  if (regra && 'fixo' in regra) return regra.fixo;
  const curto = nomeCurto(nome, slug);
  for (const r of Object.values(VALOR_POR_UNIDADE)) {
    if (!('porAtendimento' in r)) continue;
    for (const [rotulo, valor] of Object.entries(r.porAtendimento)) {
      if (semAcento(rotulo) === semAcento(curto) || falaDaCidade(curto, valor)) return valor;
    }
  }
  return CIDADE_FORA_DO_MAPA[semAcento(curto)] ?? curto;
}

const NOME_DO_ESTADO: Record<string, string> = {
  AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia', CE: 'Ceará', DF: 'Distrito Federal',
  ES: 'Espírito Santo', GO: 'Goiás', MA: 'Maranhão', MT: 'Mato Grosso', MS: 'Mato Grosso do Sul',
  MG: 'Minas Gerais', PA: 'Pará', PB: 'Paraíba', PR: 'Paraná', PE: 'Pernambuco', PI: 'Piauí',
  RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul', RO: 'Rondônia', RR: 'Roraima',
  SC: 'Santa Catarina', SP: 'São Paulo', SE: 'Sergipe', TO: 'Tocantins',
};

/** "Marabá/PA" → "PA"; sem UF reconhecida → null. */
export function ufDaCidade(cidade: string): string | null {
  const uf = /\/\s*([A-Za-z]{2})\s*$/.exec(cidade)?.[1]?.toUpperCase();
  return uf && uf in NOME_DO_ESTADO ? uf : null;
}

/** "PA" → "Pará" (sigla desconhecida volta como veio). */
export function nomeDoEstado(uf: string): string {
  return NOME_DO_ESTADO[uf] ?? uf;
}

/** "5594991234567" → "(94) 99123-4567". Número que não parece brasileiro sai como veio. */
export function telefoneParaPaciente(bruto: string | null | undefined): string | null {
  const d = String(bruto ?? '').replace(/\D/g, '');
  if (!d) return null;
  const local = d.length >= 12 && d.startsWith('55') ? d.slice(2) : d;
  if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  return String(bruto).trim();
}

export interface LinhaDeUnidade {
  id: string;
  slug: string;
  name: string | null;
  isActive?: boolean | null;
  kommoSubdomain: string | null;
  clinicAddress: string | null;
  clinicMapUrl?: string | null;
  igWhatsappNumber: string | null;
  fbWhatsappNumber: string | null;
  crmCompartilhado?: { contaUnitId: string; ativo: boolean } | null;
}

/** Puro. Da tabela de unidades para a lista da rede: só Doutor Hérnia ativa, uma por cidade, em ordem alfabética. */
export function montarRede(linhas: ReadonlyArray<LinhaDeUnidade>): UnidadeDaRede[] {
  const porCidade = new Map<string, UnidadeDaRede>();
  for (const u of linhas) {
    if (u.isActive === false) continue;
    if (!u.slug.startsWith(PREFIXO_DH) || CONTA_COMPARTILHADA.test(u.slug)) continue;
    const cidade = cidadeDaUnidade(u.slug, u.name);
    const chave = semAcento(cidade);
    if (!chave) continue;
    const whatsapp = telefoneParaPaciente(u.igWhatsappNumber) ?? telefoneParaPaciente(u.fbWhatsappNumber);
    const endereco = u.clinicAddress?.trim() || null;
    const mapa = u.clinicMapUrl?.trim() || null;
    const ja = porCidade.get(chave);
    if (ja) {
      // Duas linhas da mesma cidade: fica a primeira, mas o contato que só a outra tem não se perde.
      ja.whatsapp ??= whatsapp;
      ja.endereco ??= endereco;
      ja.mapa ??= mapa;
      continue;
    }
    porCidade.set(chave, {
      id: u.id,
      slug: u.slug,
      cidade,
      kommoSubdomain: u.kommoSubdomain?.trim() || null,
      contaDoCrm: u.crmCompartilhado?.ativo ? u.crmCompartilhado.contaUnitId : null,
      whatsapp,
      endereco,
      mapa,
    });
  }
  return [...porCidade.values()].sort((a, b) => a.cidade.localeCompare(b.cidade, 'pt-BR'));
}

// ── cache: a lista muda quando entra unidade nova, não a cada mensagem ───────────────────────────────────────

const VALIDADE_MS = 10 * 60_000;
let guardada: { em: number; rede: UnidadeDaRede[] } | null = null;
let buscando: Promise<UnidadeDaRede[]> | null = null;

async function buscarNoBanco(): Promise<LinhaDeUnidade[]> {
  return prisma.unit.findMany({
    where: { isActive: true, slug: { startsWith: PREFIXO_DH } },
    select: {
      id: true,
      slug: true,
      name: true,
      isActive: true,
      kommoSubdomain: true,
      clinicAddress: true,
      clinicMapUrl: true,
      igWhatsappNumber: true,
      fbWhatsappNumber: true,
      crmCompartilhado: { select: { contaUnitId: true, ativo: true } },
    },
    orderBy: { slug: 'asc' },
  });
}

/**
 * A rede, com cache de 10 min. Banco fora: devolve a última lista boa (ou vazia) — a Sofia continua respondendo,
 * só sem a lista, e a regra "nunca negue que uma unidade existe" vale do mesmo jeito.
 */
export async function carregarRede(
  buscar: () => Promise<ReadonlyArray<LinhaDeUnidade>> = buscarNoBanco,
  agora: number = Date.now(),
): Promise<UnidadeDaRede[]> {
  if (guardada && agora - guardada.em < VALIDADE_MS) return guardada.rede;
  if (buscando) return buscando;
  buscando = (async () => {
    try {
      const rede = montarRede(await buscar());
      guardada = { em: agora, rede };
      return rede;
    } catch (err) {
      logger.warn({ err: String(err) }, 'rede-doutor-hernia: não deu para ler as unidades — segue com a última lista');
      return guardada?.rede ?? [];
    } finally {
      buscando = null;
    }
  })();
  return buscando;
}

/** Só para teste. */
export function esquecerRede(): void {
  guardada = null;
  buscando = null;
}

// ── "Dra. Sofia" → "Sofia" ──────────────────────────────────────────────────────────────────────────────────

/**
 * Nas clínicas Doutor Hérnia a IA é só "Sofia" (decisão do João, 21/10/2026): "Dra. Sofia" fazia o paciente
 * achar que estava falando com uma médica. Tira o título que vem antes de "Sofia" — da saudação cadastrada e da
 * resposta que sai. Instrução reduz, porta de saída resolve (ver `lib/sem-intimidade.ts`).
 * "a Dra. Sofia" → "a Sofia"; "Sou a Doutora Sofia" → "Sou a Sofia". Outros nomes não são tocados.
 */
const TITULO_ANTES_DE_SOFIA = /(?<!\p{L})(?:dra|drª|doutora)\.?\s+(?=sofia(?!\p{L}))/giu;
const TITULO_NO_INICIO = /^(?:dra|drª|doutora|dr|doutor)\.?\s+/iu;

/** "Dra. Aline" → "Aline": o nome cadastrado na unidade nunca leva título (a mesma regra da Sofia). */
function semTituloDeDoutora(nome: string): string {
  return nome.replace(TITULO_NO_INICIO, '').trim();
}

export function semDraSofia(texto: string): string {
  return texto.replace(TITULO_ANTES_DE_SOFIA, '');
}

/** A trava de saída: só nas clínicas Doutor Hérnia. */
export function semDraSofiaNaDH(texto: string, unit: UnidadeParaDH, rede: ReadonlyArray<UnidadeDaRede> = []): string {
  return ehDoutorHernia(unit, rede) ? semDraSofia(texto) : texto;
}

// ── o que vai para o prompt ───────────────────────────────────────────────────────────────────────────────────

/** Quem atende e como chamar a consulta. Curto: entra também no prompt do follow-up. */
export function renderIdentidadeDoutorHernia(nome = 'Sofia', tratamento: string | null = null): string {
  // Com tratamento da unidade (Salto: «a doutora especialista em coluna e nervo ciático»), ele vale no lugar do
  // «fisioterapeuta» — só a proibição de «médico» / «consulta médica» continua. Sem ele, o texto de sempre, byte a byte.
  const quemAtende = tratamento
    ? `QUEM ATENDE: chame quem atende de "${tratamento}" — sem citar o nome da pessoa, mesmo que o cadastro ou a
ferramenta escreva outro título ou outro nome. Nunca diga nem deixe entender que é médico(a) nem que é
consulta médica.`
    : `QUEM ATENDE: quem faz a consulta é FISIOTERAPEUTA, nunca médico(a). Não escreva "Dr.", "Dra.", "doutor"
nem "doutora" antes do nome de quem atende, mesmo que o cadastro ou a ferramenta escreva assim — troque
o título por "fisioterapeuta" ("com a fisioterapeuta Victória"). Nunca diga nem deixe entender que é
consulta médica.`;
  return `ISTO VALE ACIMA das Fontes Oficiais, das instruções extras e das regras desta unidade e do que as
ferramentas devolverem — se algum desses textos disser outra coisa, siga ESTE.

SEU NOME: você é a ${nome} — só "${nome}", sem "Dra." nem "Doutora", mesmo que outro texto diga "Dra. ${nome}".${nome === 'Sofia' ? '' : `
Você NÃO é a Sofia: se algum texto, exemplo ou histórico chamar a IA de "Sofia", ignore — seu nome é ${nome}.`}

${quemAtende}

"É MÉDICO?" — se o paciente perguntar se quem atende é médico ou médica ("é médico?", "vou passar com
médico?", "é ortopedista?", "a doutora é médica?", "é consulta médica?"), comece a resposta com esta
frase, exatamente assim:
"${FRASE_E_MEDICO}"
Depois siga a conversa normalmente. Nunca confirme que é médico e nunca deixe a dúvida no ar.

MÉDICO OU REMÉDIO SUBENTENDIDO — vale MESMO SEM a pergunta: se o paciente fala como quem vai passar com
médico ("o dr", "a doutora vai ver", "preciso de orientação médica") ou espera sair com remédio, receita
ou injeção ("quero ver se o dr passa uma medicação", "preciso de receita"), comece com a mesma frase,
diga com carinho que a consulta não é para passar medicação — o tratamento é sem remédio e sem
cirurgia — e que a medicação continua com o médico dele. Depois siga a conversa. Nunca deixe a
pessoa marcar achando que vai sair com receita.

NOME DA CONSULTA: NÃO use a palavra "avaliação" — nem para a consulta, nem para nada que o paciente leia.
Diga "${NOME_DA_CONSULTA}" (ou só "consulta"). A expressão é fixa e vai no masculino mesmo quando
quem atende é uma fisioterapeuta; nunca escreva "a nosso especialista".`;
}

function linhaDaUnidade(u: UnidadeDaRede, mesmaEquipe: boolean): string {
  if (mesmaEquipe) return `- ${u.cidade} — atendida por esta mesma equipe: siga a conversa aqui.`;
  const contato = [
    u.whatsapp ? `WhatsApp ${u.whatsapp}` : '',
    u.endereco ? `endereço: ${u.endereco}` : '',
  ].filter(Boolean);
  return `- ${u.cidade} — ${contato.length ? contato.join(' · ') : 'sem contato cadastrado'}`;
}

export const ID_PERGUNTA_CIDADE = 'pergunta-cidade';

/** A chave `pergunta-cidade` está ligada nesta unidade? (Caxias e Petrópolis nunca: recusado em código, como as outras chaves novas.) */
export function perguntaCidadeLigada(slug: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (slug === 'doutor-hernia-caxias' || slug === 'doutor-hernia-petropolis') return false;
  return estadoDaAutomacao(slug, ID_PERGUNTA_CIDADE, env.PERGUNTA_CIDADE_SLUGS) === 'ligado';
}

/**
 * PERGUNTAR A CIDADE CEDO (Petrópolis, 14/11–02/12/2026: «lead de Centro do Rio, Tijuca e Volta Redonda só descobre que é longe quando recebe o
 * endereço; a clínica perde tempo»). Medido em produção: a cidade só ficou gravada em 5% dos leads de Petrópolis em 14 dias (11 de 244) e, dos 15
 * que disseram, 9 eram de fora (Rio, Ilha do Governador, Magé, Belford Roxo, Campos, Araruama). O bloco da rede acima só entra em cena DEPOIS de o
 * paciente dizer a cidade; aqui a Sofia pergunta primeiro e, se é longe, conta onde a clínica fica ANTES de oferecer horário.
 * Nunca inventa endereço, telefone nem distância de outra unidade: só o que está na lista da rede.
 */
export function renderOndeMora(propria: UnidadeDaRede): string {
  const cidade = propria.cidade.replace(/\/[A-Z]{2}$/, ''); // «Araguaína/TO» → «Araguaína» (o paciente não fala assim)
  // o endereço cadastrado costuma terminar na cidade («…, Araguaína/TO»): tira, para o paciente ler «fica em Araguaína (Rua 7, 100 — Centro)»
  const rua = propria.endereco?.replace(new RegExp(`[\\s,—–-]*${cidade.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s*\\/\\s*[A-Z]{2})?\\s*$`, 'i'), '').trim() || null;
  const ondeFica = rua ? `${cidade} (${rua})` : cidade;
  return `ONDE O PACIENTE MORA — complementa as regras acima (que seguem valendo para a cidade que ele disser):
- Se você ainda não sabe a cidade (e o bairro, em cidade grande) de onde ele vem — nem pela conversa, nem pela memória, nem pelo cartão —, pergunte com
  naturalidade logo depois do nome e da queixa, ANTES de falar de horário, de endereço ou do sinal: "E você mora em qual cidade (ou bairro)? Pergunto pra ver a melhor opção de unidade pra você 😊".
  Uma vez só: se ele já disse, não pergunte de novo; se o roteiro da unidade já pergunta a cidade, vale a ordem dele (nunca duas vezes).
- A clínica que você atende fica em ${ondeFica}.
- Se ele mora em OUTRA cidade (ou num bairro de outra cidade), diga isso ANTES de oferecer horário, sem alarme e sem decidir por ele: "Nossa clínica fica em
  ${ondeFica}. Dá pra seguir por aqui, ou, se ficar longe pra você, posso ver uma unidade mais perto. O que prefere?" Depois siga as regras acima
  (cidade da lista: o contato copiado; cidade fora da lista: UMA criar_tarefa só, com o texto que elas mandam — não abra uma segunda).
  · NÃO invente endereço, telefone, nem distância ("fica a X km"): só o que está escrito acima.
  · Se ele quer seguir aqui, siga normalmente — muita gente vem de fora.`;
}

/** A lista da rede e o que fazer com paciente de outra cidade. */
export function renderRedeDeUnidades(unit: UnidadeParaDH & { id: string }, rede: ReadonlyArray<UnidadeDaRede>, perguntarCidade = false): string {
  const sub = unit.kommoSubdomain?.trim() || null;
  const propria = rede.find((r) => r.id === unit.id) ?? (sub ? rede.find((r) => r.kommoSubdomain === sub) : undefined);
  // A "equipe" de uma unidade é a conta do Kommo: a dona dela (CRM dividido) ou ela mesma. Vale dos dois lados —
  // Petrópolis vê Caxias e Caxias vê Petrópolis (e qualquer outra irmã da mesma conta) como a mesma equipe.
  const equipe = (r: UnidadeDaRede) => r.contaDoCrm ?? r.id;
  const minha = propria ? equipe(propria) : null;
  const outras = rede.filter((r) => r !== propria && !(sub && r.kommoSubdomain === sub));
  const mesmaEquipe = (r: UnidadeDaRede) => !!minha && equipe(r) === minha;

  const onde = propria ? `Você atende a unidade de ${propria.cidade}.` : '';
  const lista = outras.length
    ? `Outras unidades da rede atendidas por nós (lidas do cadastro agora), por estado:\n${listaPorEstado(outras, mesmaEquipe, propria)}`
    : 'A lista das outras unidades não está disponível agora.';

  return `UNIDADES DA REDE DOUTOR HÉRNIA. ${onde}
${lista}

- NUNCA diga que não existe unidade numa cidade, nem "não temos unidade aí". A rede é maior que esta lista.
- PACIENTE DE UMA CIDADE QUE ESTÁ NA LISTA: confirme que existe ("Temos sim, unidade em {cidade}!") e
  pergunte se ele prefere ser atendido lá ou aqui. Se preferir aqui, siga normalmente.
  Se preferir lá:
  · unidade COM WhatsApp ou endereço na lista → passe o contato copiado exatamente como está e se coloque
    à disposição. Não marque, não remarque e não consulte horário de outra unidade: a sua agenda é só desta.
  · unidade SEM contato cadastrado → diga que vai pedir para a equipe encaminhar o atendimento dele para a
    unidade de {cidade}; chame criar_tarefa com o texto
    "Paciente é de {cidade} — transferir para a unidade de {cidade da lista}"
    e depois pausar_ia com esse mesmo motivo. Não invente telefone nem endereço.
- CIDADE QUE NÃO ESTÁ NA LISTA: não negue, e nunca "não tenho informação de unidade aí". Veja o estado
  da cidade dele:
  · HÁ UNIDADE NO MESMO ESTADO (na lista acima, ou esta mesma) → diga quais são ("No Pará a gente tem
    unidade em Canaã dos Carajás, Marabá e Parauapebas"), diga qual fica mais perto dele se você souber,
    e pergunte se ele quer ser encaminhado para uma delas ou atendido aqui. Se escolher uma da lista,
    siga o caminho de "se preferir lá" acima.
  · NÃO HÁ UNIDADE DA LISTA NO ESTADO DELE → diga que vai pedir pra equipe responder qual a unidade mais
    próxima (sem prometer retorno) e ofereça o atendimento aqui, se ele puder vir; se ele não puder, passe a conversa
    para a equipe (pausar_ia).
  Nos dois casos chame criar_tarefa com o texto "Paciente pergunta se há unidade em {cidade} —
  confirmar e responder": a rede é maior que esta lista, e a equipe confirma.${perguntarCidade && propria ? `\n\n${renderOndeMora(propria)}` : ''}`;
}

/** As outras unidades agrupadas por UF ("PA — Pará:"), estados em ordem; sem UF reconhecida, no fim. */
function listaPorEstado(
  outras: ReadonlyArray<UnidadeDaRede>,
  mesmaEquipe: (r: UnidadeDaRede) => boolean,
  propria: UnidadeDaRede | undefined,
): string {
  const grupos = new Map<string, UnidadeDaRede[]>();
  for (const r of outras) {
    const uf = ufDaCidade(r.cidade) ?? '';
    grupos.set(uf, [...(grupos.get(uf) ?? []), r]);
  }
  const ufPropria = propria ? ufDaCidade(propria.cidade) : null;
  const ufs = [...grupos.keys()].sort((a, b) => (!a ? 1 : !b ? -1 : a.localeCompare(b)));
  return ufs
    .map((uf) => {
      const titulo = !uf
        ? 'Estado não cadastrado:'
        : `${uf} — ${nomeDoEstado(uf)}${uf === ufPropria ? ' (o mesmo estado desta unidade)' : ''}:`;
      return [titulo, ...grupos.get(uf)!.map((r) => linhaDaUnidade(r, mesmaEquipe(r)))].join('\n');
    })
    .join('\n');
}

/** O bloco inteiro do prompt da conversa: identidade + rede. Vazio para quem não é Doutor Hérnia. */
export function renderDoutorHernia(unit: UnidadeParaDH & { id: string }, rede: ReadonlyArray<UnidadeDaRede> = []): string {
  if (!ehDoutorHernia(unit, rede)) return '';
  return `<rede_doutor_hernia>\n${renderIdentidadeDoutorHernia(nomeDaIaDH(unit), tratamentoDaUnidade(unit))}\n\n${renderRedeDeUnidades(unit, rede, perguntaCidadeLigada(unit.slug))}\n</rede_doutor_hernia>`;
}

/**
 * As mesmas regras numa linha, para o prompt do follow-up — que é enxuto de propósito (é o maior consumidor de
 * token sem cache da rede; teto de 8.000 caracteres preso em teste) e não leva a lista da rede. "Nunca médico"
 * já está nas regras gerais (PROFISSIONAL), que o follow-up também recebe.
 */
export function renderIdentidadeCurta(tratamento: string | null = null): string {
  const quemAtende = tratamento
    ? `Chame quem atende de "${tratamento}", sem citar o nome da pessoa; nunca de médico(a). `
    : 'Nunca "Dr."/"Dra." para quem atende. ';
  return `Se perguntarem se é médico: "${FRASE_E_MEDICO}" ${quemAtende}` +
    `Nunca diga "avaliação": diga "${NOME_DA_CONSULTA}".`;
}

/** Só a identidade curta (sem a lista) — para o prompt do follow-up. */
export function renderDoutorHerniaCurto(unit: UnidadeParaDH, rede: ReadonlyArray<UnidadeDaRede> = []): string {
  if (!ehDoutorHernia(unit, rede)) return '';
  return renderIdentidadeCurta(tratamentoDaUnidade(unit));
}
