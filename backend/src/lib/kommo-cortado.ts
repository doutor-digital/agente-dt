/**
 * Unidade que SAIU da Kommo: o número de WhatsApp foi para a Kapso e quem atende é o CRM (Chatwoot). Pedido do João em 25/11/2026,
 * no corte de Timbó.
 *
 * A Sofia do CRM e a régua não falam com paciente que tem cartão ATIVO no Kommo da unidade (decisão 31: «duas Sofias falando com a
 * mesma pessoa é o pior dos mundos»). Depois do corte, a Kommo não recebe nem manda mais nada, mas os cartões continuam abertos lá.
 * Sem esta chave, a Sofia do CRM ficaria calada com quase todo paciente atual da unidade.
 *
 * A credencial da Kommo continua na unidade (o importador do histórico e os relatórios ainda leem de lá): por isso a trava é uma
 * chave própria, e não «unidade sem token».
 *
 * Env: `CHATWOOT_KOMMO_CORTADO_SLUGS` — slugs separados por vírgula (ex.: `doutor-hernia-timbo`), sem diferença de maiúscula. Vazio =
 * nenhuma unidade cortada.
 *
 * A trava do cartão também segurava o paciente EM TRATAMENTO (cartão ativo no funil TRATAMENTO). Na unidade cortada quem responde isso
 * é a FRANQUIA (`consultarFranquia`, a mesma pergunta do incidente de 14/11): tratamento ativo ou sessão futura = a Sofia não responde.
 */
import { DIAS_AVALIACAO_RECENTE, type SinalDaFranquia } from './paciente-em-tratamento.js';
export function kommoCortado(slug: string | null | undefined, lista: string | undefined = process.env.CHATWOOT_KOMMO_CORTADO_SLUGS): boolean {
  const alvo = (slug ?? '').trim().toLowerCase();
  if (!alvo || !lista) return false;
  return lista
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .includes(alvo);
}

/**
 * CAIXA que o Kommo não atende (estreito, por caixa; nasce desligado). Caso: o número novo de anúncios de Parauapebas (caixa 10) sai só pela Kapso, o Kommo não
 * recebe nem responde nada dele — mas a campanha é de remarketing e quase todo lead dela já tem cartão ABERTO no Kommo (lista importada). A trava do cartão (decisão 31:
 * «duas Sofias falando com a mesma pessoa») calava a Sofia por uma Sofia do Kommo que nunca fala por aquele número.
 *
 * `kommoCortado` não serve: vale para a UNIDADE inteira e também solta a régua e muda a rota do convite (abriria disparo proativo para quem tem cartão no Kommo).
 * Esta chave só é lida por `chatwoot-ia.ts`, no portão do cartão: régua, convite e vigia NÃO a leem (teste em kommo-cortado.test.ts).
 *
 * Env: `CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS` — pares `slug:caixa` separados por vírgula (ex.: `doutor-hernia-parauapebas:10`), sem diferença de maiúscula e com espaço
 * sobrando. Item sem `:`, sem caixa numérica ou com lixo é IGNORADO (nunca vira «todas as caixas»). Vazio = nenhuma caixa (o comportamento de sempre).
 */
export function kommoNaoAtendeCaixa(
  slug: string | null | undefined,
  caixa: number | string | null | undefined,
  lista: string | undefined = process.env.CHATWOOT_KOMMO_NAO_ATENDE_CAIXAS,
): boolean {
  const alvo = (slug ?? '').trim().toLowerCase();
  const numero = typeof caixa === 'number' ? caixa : /^\s*\d+\s*$/.test(String(caixa ?? '')) ? Number(caixa) : NaN;
  if (!alvo || !lista || !Number.isInteger(numero) || numero <= 0) return false;
  return lista.split(',').some((par) => {
    const corte = par.lastIndexOf(':');
    if (corte < 0) return false;
    const s = par.slice(0, corte).trim().toLowerCase();
    const c = par.slice(corte + 1).trim();
    return s === alvo && /^\d+$/.test(c) && Number(c) === numero;
  });
}

/**
 * A Sofia do CRM e a régua devem conferir «cartão ATIVO no Kommo» desta unidade? Só se ela tem Kommo configurado E não foi cortada.
 * Usada nos dois lugares (chatwoot-ia.ts e chatwoot-regua-worker.ts) para a regra não divergir.
 */
export function confereCartaoNoKommo(
  unit: { slug: string; kommoSubdomain?: string | null; kommoAccessToken?: string | null },
  lista: string | undefined = process.env.CHATWOOT_KOMMO_CORTADO_SLUGS,
): boolean {
  return !!unit.kommoSubdomain && !!unit.kommoAccessToken && !kommoCortado(unit.slug, lista);
}

/**
 * `indisponivel` em que a franquia NÃO achou o telefone (ou nem dava para perguntar): a Sofia segue, com log. Os motivos vêm de
 * `consultarFranquia` (paciente-em-tratamento.ts): unidade sem franquia, telefone ilegível, índice ainda não carregado ou vencido
 * (só chega aqui quando o telefone NÃO estava no índice como paciente).
 */
const SEGUE_SEM_FRANQUIA = /^(unidade sem franquia conectada|telefone ilegível|índice de telefones)/;

/**
 * Puro: o sinal da franquia cala a Sofia? `estrito` (padrão) = regra da unidade cortada (e da caixa que o Kommo não atende, `kommoNaoAtendeCaixa`); `false` = unidade que ainda tem Kommo (só sinal forte). Devolve o motivo (vai para a nota e o Registro) ou null (a Sofia segue).
 *  - paciente com tratamento ativo, sessão futura ou AVALIAÇÃO/RETORNO recente (atendido em 60 dias; sem baixa em 7) → cala: na Kommo o cartão dele estaria em COMPARECEU/
 *    NEGOCIAÇÃO e a Sofia não falava (corte de Timbó, 25/11: a Sofia tratou como lead quem avaliou no mesmo dia);
 *  - lead, não achado, paciente sem tratamento e sem sessão → segue;
 *  - franquia NÃO CONFERIU (ficha que não veio, estouro do tempo, erro): CALA. Na unidade cortada a franquia é a única barreira contra
 *    responder paciente em tratamento — melhor calar que errar, como fazia a trava do Kommo («kommo-indisponivel»);
 *  - índice vencido/não carregado com o telefone NÃO achado, telefone ilegível, unidade sem franquia: segue (quem chama loga).
 */
export function tratamentoNaFranquia(s: SinalDaFranquia, estrito = true): string | null {
  // unidade que AINDA tem Kommo (`estrito = false`): o cartão ativo do Kommo já segura quase todo paciente; a franquia só cobre o que ele deixa passar (cartão
  // fechado em «Perdido», cartão que nunca existiu). Aqui só o sinal FORTE cala — tratamento ativo ou sessão futura (a regra do #335): franquia que não
  // respondeu, avaliação recente e o resto seguem como sempre, para não calar a Sofia com lead de verdade por dúvida.
  if (!estrito) {
    return s.tipo === 'paciente' && (s.tratamentoAtivo || s.sessaoFutura) ? motivoDoPaciente(s) : null;
  }
  if (s.tipo === 'indisponivel') {
    if (SEGUE_SEM_FRANQUIA.test(s.motivo)) return null;
    return `não consegui conferir na franquia se é paciente em tratamento (${s.motivo.slice(0, 120)})`;
  }
  if (s.tipo !== 'paciente' || (!s.tratamentoAtivo && !s.sessaoFutura && !s.avaliacaoRecente)) return null;
  return motivoDoPaciente(s);
}

function motivoDoPaciente(s: Extract<SinalDaFranquia, { tipo: 'paciente' }>): string {
  const por = [s.tratamentoAtivo ? 'tratamento ativo' : '', s.sessaoFutura ? 'sessão futura' : '', s.avaliacaoRecente ? `avaliação/retorno nos últimos ${DIAS_AVALIACAO_RECENTE} dias` : '']
    .filter(Boolean)
    .join(' + ');
  return `paciente da franquia (idClient ${s.idClient}) com ${por}`;
}
