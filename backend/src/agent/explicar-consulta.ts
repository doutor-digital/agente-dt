/**
 * Explicar a consulta quando o paciente ACEITA o horário (Taubaté, 08/12/2026).
 *
 * A ficha da unidade tem um texto «COMO É A CONSULTA» que só era usado quando o paciente PERGUNTA («quando o paciente perguntar como é a consulta…»). Quem nunca pergunta marcava sem
 * saber o que vai acontecer nela: 0 de 3 casos reais mediram a explicação antes da confirmação. O momento certo é o do aceite: ele já decidiu vir, a Sofia vai pedir o nome ou confirmar
 * o horário, e duas frases sobre a consulta deixam a decisão firme (e evitam o «não sabia que era assim» no dia).
 *
 * Quem decide é o CÓDIGO, em três conferências que o modelo não precisa adivinhar:
 *   1. a unidade tem esse texto cadastrado (ficha/roteiro) — `textoDaConsultaDaUnidade`;
 *   2. a conversa AINDA não contém a explicação (a Sofia ainda não a escreveu) — `conversaJaExplicouAConsulta`;
 *   3. a fala deste turno ACEITA um horário que a Sofia acabou de oferecer — `pacienteAceitouHorario`.
 * Só então o bloco `<explicar_consulta>` entra no prompt do turno, com o texto da própria unidade copiado (nada inventado). Atrás da chave `explicar-consulta-ao-marcar` (por unidade,
 * nasce desligada). Unidade sem o texto, conversa que já explicou, ou fala que não é aceite: bloco vazio, prompt idêntico ao de antes.
 */
import { estadoDaAutomacao } from '../lib/automacoes-estado.js';
import { horariosOferecidos } from './horario-oferecido.js';
import type { Fala } from './repeticao.js';

export const ID_EXPLICAR_CONSULTA = 'explicar-consulta-ao-marcar';

export function explicarConsultaLigado(slug: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!slug) return false;
  return estadoDaAutomacao(slug, ID_EXPLICAR_CONSULTA, env.EXPLICAR_CONSULTA_AO_MARCAR_SLUGS) === 'ligado';
}

// ── 1. o texto da unidade ────────────────────────────────────────────────────────────────────────────────────────────

const ROTULO = /(?:^|\n)[ \t]*(?:[-*#]+\s*)?COMO\s+[ÉE]\s+A\s+CONSULTA\s*(?::|(?=\n|$))([^\n]*)\n?/i;
/** Início de outro rótulo da ficha em maiúsculas («FORMAS DE PAGAMENTO:»). */
const OUTRO_ROTULO = /^[ \t]*[A-ZÀ-Ý][A-ZÀ-Ý0-9 /()-]{5,}:/;
/** O resto do rótulo é instrução para a IA («quando o paciente perguntar… responda com este texto:»), não a explicação. */
const INSTRUCAO = /\b(?:quando|se)\s+o\s+paciente|\bresponda\b|\busar?\s+(?:este|esse)\s+texto|\bcom\s+este\s+texto\b/i;

/** Aspas de abrir/fechar que cercam o texto na ficha. */
const ASPAS = /^[\s"“”']+|[\s"“”']+$/g;

/**
 * O texto «COMO É A CONSULTA» da unidade (ficha de produtos, de negócio ou roteiro), sem as aspas e sem a instrução que o antecede; null se a unidade não tem ou se o texto
 * é curto demais para explicar alguma coisa (< 60 caracteres).
 */
export function textoDaConsultaDaUnidade(unit: { [K in 'systemPrompt' | 'sourceProdutos' | 'sourceNegocio' | 'sourcePapel']?: string | null }): string | null {
  for (const fonte of [unit.sourceProdutos, unit.sourceNegocio, unit.sourcePapel, unit.systemPrompt]) {
    if (!fonte) continue;
    const m = ROTULO.exec(fonte);
    if (!m) continue;
    const mesmaLinha = (m[1] ?? '').trim();
    const depois = fonte.slice(m.index + m[0].length);
    let corpo = '';
    const entreAspas = mesmaLinha ? /[«"“]([^»"”]{40,})[»"”]/.exec(mesmaLinha)?.[1] : undefined;
    if (mesmaLinha && !INSTRUCAO.test(mesmaLinha)) {
      corpo = mesmaLinha;
    } else if (entreAspas) {
      corpo = entreAspas; // «quando o paciente perguntar, responda: «A consulta é…»»: o texto é o que está entre aspas
    } else {
      // o texto vem nas linhas de baixo: para no primeiro branco depois dele ou no próximo rótulo da ficha, e uma linha que já é OUTRO rótulo não é o texto
      const linhas: string[] = [];
      for (const linha of depois.split('\n')) {
        if (linha.trim() === '') {
          if (linhas.length > 0) break;
          continue;
        }
        if (OUTRO_ROTULO.test(linha)) break;
        linhas.push(linha.trimEnd());
      }
      corpo = linhas.join('\n');
    }
    const limpo = corpo.replace(ASPAS, '').slice(0, 1500).trim();
    if (limpo.length >= 60) return limpo;
  }
  return null;
}

// ── 2. a conversa já explicou? ───────────────────────────────────────────────────────────────────────────────────────

const semAcento = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const palavrasDe = (s: string): string[] => semAcento(s).split(/[^a-z0-9]+/).filter((w) => w.length > 0);
const trigramas = (s: string): Set<string> => {
  const p = palavrasDe(s);
  const out = new Set<string>();
  for (let i = 0; i + 2 < p.length; i++) out.add(`${p[i]} ${p[i + 1]} ${p[i + 2]}`);
  return out;
};

/** Quantos trechos de 3 palavras a fala da Sofia precisa dividir com o texto da unidade para contar como «a explicação já foi dada». */
export const TRIGRAMAS_QUE_PROVAM = 3;

/**
 * A Sofia já escreveu a explicação nesta conversa? Mede pelo que ELA disse (falas `ia`): se alguma delas divide pelo menos TRIGRAMAS_QUE_PROVAM trechos de 3 palavras com o texto da
 * unidade, a explicação foi dada (com as palavras da ficha ou quase). «Na consulta o especialista vai entender de onde vem a dor» NÃO é a explicação: é promessa vaga.
 */
export function conversaJaExplicouAConsulta(historico: ReadonlyArray<Fala>, textoDaUnidade: string): boolean {
  const alvo = trigramas(textoDaUnidade);
  if (alvo.size === 0) return false;
  return historico
    .filter((f) => f.papel === 'ia')
    .some((f) => {
      let em = 0;
      for (const t of trigramas(f.texto)) if (alvo.has(t) && ++em >= TRIGRAMAS_QUE_PROVAM) return true;
      return false;
    });
}

// ── 3. o paciente aceitou um horário? ────────────────────────────────────────────────────────────────────────────────

/** Fala curta que escolhe/aceita: «pode ser as 9», «12h», «sim», «fechado», «o primeiro», «quero». */
const ACEITE = /(?<![\p{L}\p{N}])(?:pode(?:\s+ser)?|sim|quero|fechad[oa]|combinad[oa]|ok|beleza|perfeito|certo|vamos|bora|topo|confirmo|esse|essa|o\s+primeiro|o\s+segundo|a\s+primeira|a\s+segunda|[àa]s\s+\d|\d{1,2}\s*(?:h|:)\d{0,2}|\d{1,2}\s+horas?)(?![\p{L}])/iu;
/** Fala que NÃO aceita: pede outro, recusa, adia. */
const NAO_ACEITA = /(?<![\p{L}\p{N}])(?:n[aã]o|nenhum|nenhuma|outro|outra|outros|outras|prefiro|depois|semana\s+que\s+vem|mais\s+tarde|talvez)(?![\p{L}])/iu;

/**
 * A fala do paciente neste turno (as mensagens dele desde a última da Sofia) aceita um horário que essa última mensagem da Sofia ofereceu? A Sofia precisa ter oferecido horário
 * (`horariosOferecidos` ou os botões), e a fala dele é curta, sem pergunta e sem recusa.
 */
export function pacienteAceitouHorario(historico: ReadonlyArray<Fala>, agoraLocal: string): boolean {
  let fim = historico.length - 1;
  while (fim >= 0 && historico[fim]!.papel !== 'paciente') fim--;
  if (fim < 0) return false;
  let ini = fim;
  while (ini - 1 >= 0 && historico[ini - 1]!.papel === 'paciente') ini--;
  const oferta = ini - 1 >= 0 ? historico[ini - 1] : undefined;
  if (!oferta || oferta.papel !== 'ia') return false;
  if (!/\[\[\s*botoes\s*:/i.test(oferta.texto) && horariosOferecidos(oferta.texto, agoraLocal).length === 0) return false;
  const fala = historico.slice(ini, fim + 1).map((f) => f.texto).join(' ').trim();
  if (!fala || fala.length > 120 || fala.includes('?')) return false;
  return ACEITE.test(fala) && !NAO_ACEITA.test(fala);
}

// ── o bloco do turno ─────────────────────────────────────────────────────────────────────────────────────────────────

/** O corpo do bloco `<explicar_consulta>` ('' = nada a avisar neste turno). */
export function avisoDeExplicarConsulta(
  unit: Parameters<typeof textoDaConsultaDaUnidade>[0],
  historico: ReadonlyArray<Fala> | undefined,
  agoraLocal: string,
): string {
  if (!historico || historico.length === 0) return '';
  const texto = textoDaConsultaDaUnidade(unit);
  if (!texto) return '';
  if (!pacienteAceitouHorario(historico, agoraLocal)) return '';
  if (conversaJaExplicouAConsulta(historico, texto)) return '';
  return [
    'O paciente acabou de ACEITAR um horário e esta conversa AINDA NÃO explicou como é a consulta.',
    'Na mensagem que você vai escrever agora (a que pede o que falta para marcar ou confirma o horário), explique a consulta em 1 ou 2 frases curtas, só com o que o texto da unidade abaixo diz:',
    ...texto.split('\n').map((l) => `> ${l}`),
    'Regras: junte a explicação ao passo de agora (não faça uma segunda mensagem, não faça lista, não cole o texto inteiro); não invente nada além do texto; não mude o que a mensagem precisa trazer (o pedido do que falta, ou o dia, a hora e o endereço da confirmação).',
  ].join('\n');
}
