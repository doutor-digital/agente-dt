/**
 * O aviso «a Sofia ofereceu horário e não fechou» passa a LER COMO A CONVERSA TERMINOU (R-146, Salto, 25/11/2026).
 *
 * A Dra. Luana: «Vocês estão pedindo para retomar, mas vocês estão vendo o contexto? A IA falhou no atendimento, ela reclamou e marcou em outra
 * unidade. Perdemos.» O aviso de antes (vigia de agendamento perdido, PR #450) só olhava se a recepção já tinha marcado e se o paciente tinha
 * respondido: dizia «vale retomar» sem dizer o que foi oferecido nem o que o paciente falou por último, e a quem já virou paciente em outra unidade.
 *
 * Chave `aviso-clinica-com-contexto` (AVISO_CLINICA_COM_CONTEXTO_SLUGS), nasce DESLIGADA. Desligada, o vigia fica EXATAMENTE como era.
 *  - «só no papel»: o aviso sai como sempre e a tela anota o que a chave faria («pularia — <motivo>» ou o texto novo);
 *  - ligada: o aviso NÃO sai (nem a nota no cartão, nem o Telegram, nem o grupo da recepção) quando o telefone virou paciente em outra unidade; quando sai, diz o que foi
 *    oferecido e o que o paciente disse por último, e manda LER a conversa antes de retomar.
 *
 * O que conta como desfecho (SÓ UM, e vem do índice, não de regex de fala):
 *  - o telefone virou PACIENTE em OUTRA unidade da rede depois da oferta (índice local de telefones da franquia, `franquia_telefones`: uma consulta no
 *    banco, sem chamar a franquia). Telefone que só virou LEAD em outra unidade não cala o aviso: ele só ganha a frase «O paciente também falou com outra unidade da rede depois da oferta.»
 *
 * O que NÃO cala o aviso (tirado nas revisões do sênior, 10/12/2026, porque calava paciente que queria marcar): o que o paciente DISSE. «Desisti», «não tenho interesse»,
 * «já marquei em outra clínica», «não quero mais» e afins não são reconhecidos por regex; a última fala do paciente aparece NO TEXTO do aviso e a recepção decide.
 * Também não cala «já é paciente pelo cartão». Errar para o lado do aviso custa um telefonema a mais; errar para o lado do silêncio custa um paciente.
 *
 * Nada aqui lança: qualquer falha de leitura = sem desfecho (o aviso sai).
 */
import { prisma } from './prisma.js';
import { logger } from './logger.js';
import { estadoDaAutomacao, type Estado } from './automacoes-estado.js';
import { HORARIO_NA_RESPOSTA_FONTE } from './horario-na-resposta.js';
import { AGORA_UTC } from './sql-tempo.js';

export const ID_DA_AUTOMACAO_CONTEXTO = 'aviso-clinica-com-contexto';

export function estadoDoContexto(slug: string, raw: string | undefined = process.env.AVISO_CLINICA_COM_CONTEXTO_SLUGS): Estado {
  return estadoDaAutomacao(slug, ID_DA_AUTOMACAO_CONTEXTO, raw);
}

export interface DesfechoDaConversa {
  codigo: 'paciente-em-outra-unidade';
  texto: string;
}

// ── O que foi oferecido ───────────────────────────────────────────────────────────────────────────────────────────

// «segunda consulta», «quarta vez» não são dia da semana; a borda de palavra impede achar «sexta» dentro de outra palavra
const DIA_DA_SEMANA = /(?<![a-zà-ú])(?:(?:segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)(?:-feira)?(?!\s+(?:consulta|opini[ãa]o|vez|parte|sess[ãa]o|etapa|dose|op[cç][aã]o))|amanh[ãa]|hoje)(?![a-zà-ú])/gi;
const DATA = /(?<![\d/])\d{1,2}\/\d{1,2}(?![\d/])/g;
// a mesma família de horários que o vigia reconhece como OFERTA (`HORARIO_NA_RESPOSTA_FONTE`, agendamento-perdido-worker.ts), sem a âncora do começo
const HORA = /\b(?:[01]?\d|2[0-3]):[0-5]\d\b|\b(?:[01]?\d|2[0-3]) ?h(?:rs?|s)?(?: ?[0-5]\d)?(?![a-zà-ú])/gi;

const FAIXA_DE_FUNCIONAMENTO = /\b(?:das|entre|de)\s+\d{1,2}(?::\d{2}|\s?h)\s*(?:às|as|a|e|até|-|–)\s*\d{1,2}/i;
const limpo = (s: string): string => s.replace(/\s+/g, ' ').trim();

/**
 * Do texto em que a Sofia ofereceu horário, até 3 «dia hora» em uma linha: «sábado 28/11 às 09:00, 16:30». Só sai o que foi achado por padrão
 * (dia da semana, dd/mm, hh:mm) — nunca um pedaço solto do texto, então não carrega nome, telefone nem CPF. Sem horário reconhecível = null.
 */
export function resumoDaOferta(texto: string | null | undefined): string | null {
  const t = String(texto ?? '').replace(/[*_~`]/g, '');
  if (!t.trim()) return null;
  // «atendemos das 8h às 18h» / «entre 8h e 18h»: faixa de funcionamento no meio do texto — não dá para separar do que foi oferecido, então não resume
  if (FAIXA_DE_FUNCIONAMENTO.test(t)) return null;
  const achados: Array<{ dia: string | null; data: string | null; hora: string }> = [];
  let diaAtual: string | null = null;
  let dataAtual: string | null = null;
  let fim = 0;
  for (const m of t.matchAll(HORA)) {
    const ini = m.index ?? 0;
    // o que veio entre o horário anterior e este: dia da semana e data valem para os horários seguintes até aparecer outro
    const trecho = t.slice(fim, ini);
    // o dia e a data MAIS PERTO do horário (a saudação e o aparte vêm antes: «Hoje a agenda está lotada, mas tenho amanhã às 9h» → amanhã)
    const dia = [...trecho.matchAll(DIA_DA_SEMANA)].pop();
    const data = [...trecho.matchAll(DATA)].pop();
    if (dia || data) {
      diaAtual = dia ? dia[0].toLowerCase() : null;
      dataAtual = data ? data[0] : null;
    }
    achados.push({ dia: diaAtual, data: dataAtual, hora: horaNormal(m[0]) });
    fim = ini + m[0].length;
  }
  if (achados.length === 0) return null;
  const vistos = new Set<string>();
  const partes: string[] = [];
  let ultimoDia = '';
  for (const a of achados) {
    const dia = limpo([a.dia, a.data].filter(Boolean).join(' '));
    const chave = `${dia}|${a.hora}`;
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    if (partes.length >= 3) break;
    if (dia && dia !== ultimoDia) {
      partes.push(`${dia} às ${a.hora}`);
      ultimoDia = dia;
    } else {
      partes.push(a.hora);
    }
  }
  return partes.join(', ');
}

/** «9h» → «09:00»; «9h30» → «09:30»; «09:00» fica. */
function horaNormal(bruto: string): string {
  const s = bruto.toLowerCase().replace(/\s+/g, '');
  const m = s.match(/^(\d{1,2})(?::([0-5]\d)|h(?:rs?|s)?([0-5]\d)?)$/);
  if (!m) return bruto.trim();
  return `${m[1].padStart(2, '0')}:${m[2] ?? m[3] ?? '00'}`;
}

// ── O que se lê do banco e do cartão ──────────────────────────────────────────────────────────────────────────────

export interface ContextoDoAviso {
  /** quando preenchido, o aviso NÃO deve sair (chave ligada) / «pularia» (chave em seco) */
  desfecho: DesfechoDaConversa | null;
  /** «sábado 28/11 às 09:00, 16:30»; null se o texto da oferta não foi achado */
  oferta: string | null;
  /** a última fala do paciente (texto bruto; quem monta o aviso passa por `trechoSeguro`) */
  ultimaFala: string | null;
  /** o telefone virou lead em outra unidade da rede depois da oferta (só informa; não cala) */
  falouComOutraUnidade: boolean;
}

export interface LeituraDoBanco {
  /** as (até 40) falas MAIS NOVAS do paciente depois da última oferta, da mais antiga para a mais nova (mesma conta Kommo) */
  falasDepois(a: { unitId: string; subdominio: string | null; leadId: string }): Promise<string[]>;
  /** o texto da resposta da IA que trouxe o horário (a última oferta), ou null */
  textoDaOferta(a: { unitId: string; leadId: string }): Promise<string | null>;
  /** cadastros deste telefone em OUTRAS clínicas depois da última oferta: origem 'paciente' ou 'lead' */
  cadastrosEmOutraUnidade(a: { unitId: string; subdominio: string | null; leadId: string }): Promise<Array<'paciente' | 'lead'>>;
}

/**
 * A ÚLTIMA OFERTA = o último passo «IA respondeu» do cartão cujo texto traz horário (a mesma definição do vigia, `HORARIO_NA_RESPOSTA_FONTE`). Ela é achada
 * DENTRO do SQL e comparada coluna com coluna: o `created_at` dos rastros é `timestamp` sem fuso (UTC do Prisma) e a sessão do banco roda em São Paulo — um Date
 * levado de fora para cá deslocaria 3 h e traria, como «depois da oferta», falas de antes dela.
 */
const ULTIMA_OFERTA_SQL = `
  select max(s.created_at) as em
    from execution_steps s
    join execution_traces t on t.id = s.trace_id
   where t.unit_id = $2 and t.lead_id = $1
     and s.kind = 'THINKING' and s.title like 'IA respondeu%'
     and (s.payload->>'text') ~* $3
     and s.created_at > ${AGORA_UTC} - interval '72 hours'`;

export const leituraPadrao: LeituraDoBanco = {
  async falasDepois({ unitId, subdominio, leadId }) {
    const linhas = await prisma.$queryRawUnsafe<Array<{ content: string | null }>>(
      `with oferta as (${ULTIMA_OFERTA_SQL})
       select m.content as content
         from messages m
         join conversations c on c.id = m.conversation_id
         join units cu        on cu.id = c.unit_id
         cross join oferta o
        where c.lead_id = $1
          and (cu.id = $2 or ($4::text is not null and cu.kommo_subdomain = $4))
          and m.role = 'user'
          and m.created_at > o.em
        order by m.created_at desc
        limit 40`,
      leadId,
      unitId,
      HORARIO_NA_RESPOSTA_FONTE,
      subdominio,
    );
    // as 40 mais novas (a última fala é a mais nova de verdade), devolvidas da mais antiga para a mais nova
    return linhas.map((l) => l.content ?? '').reverse();
  },
  async textoDaOferta({ unitId, leadId }) {
    const linhas = await prisma.$queryRawUnsafe<Array<{ texto: string | null }>>(
      `with oferta as (${ULTIMA_OFERTA_SQL})
       select s.payload->>'text' as texto
         from execution_steps s
         join execution_traces t on t.id = s.trace_id
         cross join oferta o
        where t.unit_id = $2 and t.lead_id = $1
          and s.kind = 'THINKING' and s.title like 'IA respondeu%'
          and s.created_at = o.em
        limit 1`,
      leadId,
      unitId,
      HORARIO_NA_RESPOSTA_FONTE,
    );
    return linhas[0]?.texto ?? null;
  },
  async cadastrosEmOutraUnidade({ unitId, subdominio, leadId }) {
    const linhas = await prisma.$queryRawUnsafe<Array<{ origem: string }>>(
      `with oferta as (${ULTIMA_OFERTA_SQL}),
            fone as (
              select right(regexp_replace(c.phone, '\\D', '', 'g'), 8) as chave
                from conversations c
               where c.unit_id = $2 and c.lead_id = $1 and c.phone is not null
                 and length(regexp_replace(c.phone, '\\D', '', 'g')) >= 8
               order by c.last_message_at desc
               limit 1)
       select f.origem as origem
         from franquia_telefones f
         join units u2 on u2.id = f.unit_id
         cross join oferta o
         cross join fone
        where f.chave = fone.chave
          and f.unit_id <> $2
          and ($4::text is null or u2.kommo_subdomain is distinct from $4)
          and f.criado_na_franquia > o.em
        limit 20`,
      leadId,
      unitId,
      HORARIO_NA_RESPOSTA_FONTE,
      subdominio,
    );
    // a outra Sofia da MESMA clínica (mesma conta Kommo) já ficou de fora no SQL: aqui só sobra «outra unidade»
    return linhas.map((l) => (l.origem === 'paciente' ? 'paciente' : 'lead'));
  },
};

/**
 * Lê o contexto do aviso. NUNCA lança: leitura que falha vira «sem esse dado» (o aviso sai, sem a frase que faltou).
 * O único desfecho que cala: o telefone virou paciente em outra unidade. A fala do paciente só vai para o texto.
 */
export async function lerContextoDoAviso(
  a: {
    unit: { id: string; slug: string; kommoSubdomain: string | null };
    leadId: string;
  },
  deps: { leitura?: LeituraDoBanco } = {},
): Promise<ContextoDoAviso> {
  const leitura = deps.leitura ?? leituraPadrao;
  const sub = a.unit.kommoSubdomain?.trim() || null;
  const seguro = async <T>(f: () => Promise<T>, vazio: T, o: string): Promise<T> => {
    try {
      return await f();
    } catch (err) {
      logger.warn({ err: String(err), unit: a.unit.slug, leadId: a.leadId }, `aviso-clinica-contexto: não li ${o} (o aviso sai sem isso)`);
      return vazio;
    }
  };
  const [falas, textoOferta, cadastros] = await Promise.all([
    seguro(() => leitura.falasDepois({ unitId: a.unit.id, subdominio: sub, leadId: a.leadId }), [] as string[], 'as falas do paciente'),
    seguro(() => leitura.textoDaOferta({ unitId: a.unit.id, leadId: a.leadId }), null as string | null, 'o texto da oferta'),
    seguro(
      () => leitura.cadastrosEmOutraUnidade({ unitId: a.unit.id, subdominio: sub, leadId: a.leadId }),
      [] as Array<'paciente' | 'lead'>,
      'os cadastros em outra unidade',
    ),
  ]);

  const desfecho: DesfechoDaConversa | null = cadastros.includes('paciente')
    ? { codigo: 'paciente-em-outra-unidade', texto: 'o telefone virou paciente em outra unidade da rede depois da oferta' }
    : null;
  return {
    desfecho,
    oferta: resumoDaOferta(textoOferta),
    ultimaFala: falas.length > 0 ? falas[falas.length - 1] : null,
    falouComOutraUnidade: cadastros.length > 0,
  };
}

/**
 * O que o vigia faz com o contexto, por estado da chave. Pura (é onde «desligada = igual a antes» se prova):
 *  - desligado: nada muda (`pula` falso, sem anotação, sem texto novo) — e quem chama nem lê o contexto;
 *  - seco: o aviso sai como sempre; `anotaPularia` leva o motivo para a tela «só no papel» quando haveria desfecho;
 *  - ligado: conversa com desfecho = `pula` (nenhum aviso); sem desfecho, o aviso sai `comContexto`.
 */
export function decisaoDoContexto(estado: Estado, ctx: Pick<ContextoDoAviso, 'desfecho'> | null): { pula: boolean; anotaPularia: string | null; comContexto: boolean } {
  if (estado === 'desligado' || !ctx) return { pula: false, anotaPularia: null, comContexto: false };
  if (ctx.desfecho) return estado === 'ligado' ? { pula: true, anotaPularia: null, comContexto: false } : { pula: false, anotaPularia: ctx.desfecho.texto, comContexto: false };
  return { pula: false, anotaPularia: null, comContexto: estado === 'ligado' };
}
