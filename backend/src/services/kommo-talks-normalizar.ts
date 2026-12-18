/**
 * A parte pura da conversa oficial do Kommo: quem falou (paciente, Sofia, equipe), a lista normalizada e o
 * histórico juntando todas as conversas do lead. Sem importar o cliente do Kommo nem o ambiente, para o
 * conector do claude.ai e os testes usarem. O serviço `kommo-talks.service.ts` reexporta tudo daqui.
 */
import type { KommoClient, KommoTalkMessage } from './kommo.service.js';
import { AVISO_DO_SISTEMA, NOMES_DOS_APPS_DO_CELULAR, ehRoboConhecidoDoLite } from '../lib/fala-automatica.js';

export type AutorOficial = 'paciente' | 'sofia' | 'equipe';

export interface MensagemOficial {
  id: string;
  em: Date;
  direcao: 'entrada' | 'saida';
  autor: AutorOficial;
  autorNome: string;
  texto: string;
  anexo: { tipo: string; link: string | null } | null;
  status: string | null;
  /**
   * Saiu por um USUÁRIO do Kommo com nome da Sofia ("Doutor Digital"), não por robô. É a sessão da nota de
   * voz dela — mas, em Canaã, é também o login com que a equipe escreve. Só o envio registrado pelo agente
   * decide de quem é (`separarSessaoDaEquipe`).
   */
  pelaSessao?: boolean;
}

/** Usuários do Kommo pelos quais a Sofia fala (nota de voz sai como o usuário da sessão). */
const NOMES_DA_SOFIA = ['doutor digital', 'i.a sofia', 'ia sofia', 'sofia'];

/**
 * Os apps do celular da clínica: WhatsApp Business (coexistência) e WhatsApp Lite (QR code). O Kommo marca a
 * mensagem como de robô, mas quem escreve ali é gente: tratada como Sofia, a IA não via "Agendada consulta para
 * 19/10 às 11h" da equipe e seguiu pedindo confirmação (Canaã, lead 28339048, 17/10).
 * O Lite entrou em 18/11/2026 (Caxias, lead 3526512): a secretária Jéssica respondeu pelo celular às 08:10, 08:11 e 08:12
 * e a Sofia falou por cima de cada fala dela, porque "WhatsApp Lite" caía em `tipo === 'bot'` e virava 'sofia'. Medido em
 * Caxias e Petrópolis: nenhum envio do agente sai com esse autor (saem como "Salesbot"); a ausência automática do app e os
 * robôs que saem assim são separados em `fala-automatica.ts` / `ehRespostaAutomatica`, não aqui.
 */
const APPS_DA_EQUIPE = NOMES_DOS_APPS_DO_CELULAR;

export function classificarAutor(m: Pick<KommoTalkMessage, 'type' | 'author'>): AutorOficial {
  const tipo = (m.author?.type ?? '').toLowerCase();
  if (m.type === 'incoming' || tipo === 'external') return 'paciente';
  const nome = (m.author?.name ?? '').trim().toLowerCase();
  if (APPS_DA_EQUIPE.includes(nome)) return 'equipe';
  if (tipo === 'bot') return 'sofia';
  if (NOMES_DA_SOFIA.includes(nome)) return 'sofia';
  return 'equipe';
}

/** Folga entre o envio que o agente registrou e a mensagem aparecer no Kommo (a voz sobe depois do texto). */
export const JANELA_DO_ENVIO_MS = 3 * 60_000;

/**
 * Mensagem pela sessão "da Sofia" só é dela se bate com um envio do agente nessa janela; senão foi a equipe
 * usando o mesmo login. Robô (Salesbot) e os demais autores não mudam.
 */
export function separarSessaoDaEquipe(msgs: MensagemOficial[], enviosDaSofia: Date[], janelaMs = JANELA_DO_ENVIO_MS): MensagemOficial[] {
  return msgs.map((m) => {
    if (m.autor !== 'sofia' || !m.pelaSessao) return m;
    const t = m.em.getTime();
    return enviosDaSofia.some((e) => Math.abs(e.getTime() - t) <= janelaMs) ? m : { ...m, autor: 'equipe' as const };
  });
}

/**
 * A CLÍNICA já falou nesta conversa? Qualquer saída pública (equipe humana, o celular da clínica, o salesbot de boas-vindas, a ausência/«fora do horário» do app, a própria Sofia
 * de antes), não só a que aparece no bloco `<conversa_oficial>` do prompt (que esconde a fala automática do Lite). Só o aviso do sistema («Unable to open this message…»,
 * «messageContextInfo») e a saída vazia, sem texto nem anexo, não são fala de ninguém. Serve à regra da saudação: a 1ª resposta da Sofia só ganha «Bom dia/Boa tarde/Boa noite» quando isto é FALSO.
 * Lista nula (a leitura da rota oficial falhou) = não se sabe: devolve verdadeiro, porque o cumprimento é um detalhe e um segundo «Boa tarde» na mesma conversa é um defeito.
 */
export function clinicaJaFalouNaConversa(msgs: readonly MensagemOficial[] | null | undefined): boolean {
  if (!msgs) return true;
  return msgs.some((m) => m.direcao === 'saida' && (!!m.anexo || (m.texto !== '' && !AVISO_DO_SISTEMA.test(m.texto.trim()))));
}

export function normalizar(raw: KommoTalkMessage[]): MensagemOficial[] {
  return raw
    .map((m) => {
      // robô de Retomada do Kommo que sai assinado pelo celular (Caxias, "WhatsApp Lite"): é robô, tratado como Salesbot/Sofia — não é equipe
      const autor = m.type !== 'incoming' && ehRoboConhecidoDoLite({ texto: m.text ?? '', autorNome: m.author?.name ?? '', anexo: m.attachment?.type }) ? 'sofia' : classificarAutor(m);
      return {
        id: String(m.id),
        em: new Date((m.created_at ?? 0) * 1000),
        direcao: (m.type === 'incoming' ? 'entrada' : 'saida') as 'entrada' | 'saida',
        autor,
        autorNome: (m.author?.name ?? '').trim(),
        texto: (m.text ?? '').trim(),
        anexo: m.attachment?.type ? { tipo: String(m.attachment.type), link: m.attachment.link ?? null } : null,
        status: m.delivery_status ?? null,
        ...(autor === 'sofia' && (m.author?.type ?? '').toLowerCase() !== 'bot' ? { pelaSessao: true } : {}),
      };
    })
    .sort((a, b) => a.em.getTime() - b.em.getTime());
}

/** Teto do histórico inteiro de um lead: acima disso a resposta enche a conversa do claude.ai e o Kommo divide a fila com a Sofia. */
export const TETO_HISTORICO = 500;
const POR_PAGINA = 250;
const PAGINAS_POR_CONVERSA = 4;

/**
 * Mensagens do lead somando TODAS as conversas (talks), não só a viva: quem volta depois de semanas abre
 * conversa nova, e o histórico de antes ficava de fora. Mais recente primeiro, até completar `limite`.
 * Com período (`desde`/`ate`, epoch s), pula as conversas fora dele e devolve só as mensagens dentro.
 * `total` conta o que foi lido; `truncado` diz que havia mais do que `limite` (ou do que o teto lido).
 */
export async function historicoOficial(
  kommo: Pick<KommoClient, 'listTalks' | 'listTalkMessages'>,
  leadId: number,
  limite = 30,
  periodo: { desde?: number; ate?: number } = {},
): Promise<{ mensagens: MensagemOficial[]; conversas: number; total: number; truncado: boolean }> {
  const talks = [...(await kommo.listTalks(leadId))].sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0));
  const comPeriodo = periodo.desde != null || periodo.ate != null;
  const vistos = new Set<string>();
  const juntas: KommoTalkMessage[] = [];
  let sobrou = false;
  for (const t of talks) {
    if (periodo.desde != null && (t.updated_at ?? Infinity) < periodo.desde) continue;
    if (periodo.ate != null && (t.created_at ?? 0) > periodo.ate) continue;
    if (!comPeriodo && juntas.length >= limite) { sobrou = true; break; }
    for (let pagina = 1; pagina <= PAGINAS_POR_CONVERSA; pagina++) {
      const lote = await kommo.listTalkMessages(t.talk_id, POR_PAGINA, pagina);
      const novos = lote.filter((m) => !vistos.has(String(m.id)));
      for (const m of novos) { vistos.add(String(m.id)); juntas.push(m); }
      // página cheia de mensagens novas: pode haver mais; senão a conversa acabou (ou a API ignora a página)
      if (lote.length < POR_PAGINA || novos.length === 0) break;
      if (pagina === PAGINAS_POR_CONVERSA) sobrou = true;
    }
  }
  const dentro = normalizar(juntas).filter((m) => {
    const seg = m.em.getTime() / 1000;
    return (periodo.desde == null || seg >= periodo.desde) && (periodo.ate == null || seg <= periodo.ate);
  });
  const mensagens = dentro.slice(-limite);
  return { mensagens, conversas: talks.length, total: dentro.length, truncado: sobrou || dentro.length > mensagens.length };
}
