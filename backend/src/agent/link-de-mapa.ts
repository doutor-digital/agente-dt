/**
 * Link de mapa que a IA monta sozinha a partir do endereço escrito — e o Google erra o pino.
 *
 * Rio Verde, 21/10/2026 (lead 6271810): a paciente pediu o mapa e a Sofia mandou
 * `google.com/maps/search/?api=1&query=R.+Abel+Pereira+de+Castro,+792…`. O Google põe esse texto alguns quarteirões
 * acima; a clínica fica na esquina com a Almiro de Moraes, onde está a ficha dela no Google. A unidade reclamou.
 *
 * Só vale o link cadastrado (`clinicMapUrl`). Qualquer outro link do Google Maps na resposta vira o cadastrado; sem
 * cadastro, vira o endereço escrito — sem fingir que é um pino.
 *
 * EXCEÇÃO (conversa 3083, Parauapebas, 16/12/2026): o paciente de Itaituba escolheu Marabá, a Sofia copiou do cadastro de Marabá (da lista da rede) o endereço e o link, e esta
 * troca pôs o mapa de PARAUAPEBAS no lugar — duas vezes, e a «correção» repetiu o mesmo link. O link que é CADASTRADO em outra unidade da rede passa intacto: ele é mapa de
 * clínica de verdade (a regra é contra o link que a IA monta sozinha). E o link montado, quando a resposta fala do endereço de OUTRA unidade, não vira o desta: vira o dessa
 * unidade (se ela tem) ou sai — nunca o mapa de uma clínica com o rótulo de outra.
 */

const LINK_DO_GOOGLE_MAPS =
  /\bhttps?:\/\/(?:(?:www\.)?google\.[a-z.]+\/maps\b|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl\/maps)\S*/gi;

/** Pontuação colada no fim do link não é dele ("…/maps/xyz." no fim da frase). */
function semPontuacaoFinal(link: string): { link: string; resto: string } {
  const m = /[.,;:!?)\]»”"']+$/.exec(link);
  return m ? { link: link.slice(0, m.index), resto: m[0] } : { link, resto: '' };
}

/** Uma outra unidade da rede, como `corrigirLinkDeMapa` precisa dela. */
export interface OutraUnidadeParaMapa {
  /** a cidade dela («Marabá/PA»): a resposta que a cita está falando dela */
  cidade?: string | null;
  /** o endereço cadastrado dela (pode trazer um «— Mapa: https://…» no fim, como em produção) */
  endereco?: string | null;
  /** o `clinicMapUrl` dela */
  mapa?: string | null;
}

const semAcentoNemCaixa = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Os links de mapa cadastrados de uma unidade: o que vem escrito no endereço (o pino de verdade, quando há) e o `clinicMapUrl`. */
export function linksDeMapaDe(u: { clinicMapUrl?: string | null; clinicAddress?: string | null; mapa?: string | null; endereco?: string | null }): string[] {
  const dentroDoEndereco = (u.clinicAddress ?? u.endereco ?? '').match(LINK_DO_GOOGLE_MAPS) ?? [];
  const lista = [...dentroDoEndereco.map((l) => semPontuacaoFinal(l).link), u.clinicMapUrl?.trim() ?? u.mapa?.trim() ?? ''];
  return [...new Set(lista.map((l) => l.trim()).filter(Boolean))];
}

/** O começo do endereço (a rua, até a 1ª vírgula, o travessão ou o parêntese), só quando é comprido o bastante para não bater em outra clínica («Rua C» e «Rua 7» não servem). */
function ruaDe(endereco: string | null | undefined): string | null {
  const rua = semAcentoNemCaixa(String(endereco ?? '').split(/[,—–(]/)[0] ?? '');
  return rua.length >= 8 ? rua : null;
}

/** marca (que nunca aparece numa resposta) do lugar onde um link saiu; o rótulo colado nela sai junto */
const LINK_RETIRADO = '\u0000LINK_RETIRADO\u0000';

const semUF = (cidade: string | null | undefined): string => semAcentoNemCaixa(String(cidade ?? '').replace(/\/\s*[A-Za-z]{2}\s*$/, ''));

export function corrigirLinkDeMapa(
  texto: string,
  unidade: { clinicMapUrl?: string | null; clinicAddress?: string | null },
  outras: ReadonlyArray<OutraUnidadeParaMapa> = [],
): { texto: string; trocou: boolean } {
  const certo = unidade.clinicMapUrl?.trim() || null;
  const endereco = unidade.clinicAddress?.trim() || null;
  // o que a própria unidade cadastrou (o `clinicMapUrl` e o link que vem escrito no endereço dela)
  const proprios = new Set(linksDeMapaDe(unidade).map((l) => semPontuacaoFinal(l).link));
  const textoSemAcento = semAcentoNemCaixa(texto);
  // as outras unidades de que a resposta FALA: a rua dela está escrita (a mais precisa) ou a cidade dela é citada («o mapa certo da unidade de Marabá»)
  const aRua = (o: OutraUnidadeParaMapa): boolean => {
    const rua = ruaDe(o.endereco);
    return !!rua && textoSemAcento.includes(rua);
  };
  const aCidade = (o: OutraUnidadeParaMapa): boolean => {
    const cidade = semUF(o.cidade);
    return cidade.length >= 4 && new RegExp(`(?<![a-z])${cidade.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z])`).test(textoSemAcento);
  };
  const faladas = outras.filter((o) => aRua(o) || aCidade(o));
  // o link CADASTRADO de uma outra unidade passa só quando a resposta fala dessa unidade (sem isso o mapa de Marabá sairia para quem pediu o de Parauapebas)
  const dasFaladas = new Set(faladas.flatMap((o) => linksDeMapaDe(o)).map((l) => semPontuacaoFinal(l).link));
  // o link montado, quando a resposta escreve o endereço de UMA outra unidade: é o mapa dela que o paciente espera
  const pelaRua = outras.filter(aRua);
  const dessaUnidade = pelaRua.length === 1 ? pelaRua[0]! : null;
  let trocou = false;
  const novo = texto.replace(LINK_DO_GOOGLE_MAPS, (bruto) => {
    const { link, resto } = semPontuacaoFinal(bruto);
    // o cadastrado passa pela mesma limpeza: link que termina em ")" ou "," não pode deixar de ser reconhecido
    if (certo && bruto === certo) return bruto;
    if (proprios.has(link)) return bruto;
    if (dasFaladas.has(link)) return bruto;
    if (dessaUnidade) {
      const dela = linksDeMapaDe(dessaUnidade)[0];
      trocou = true;
      // sem mapa cadastrado dela, o link sai e o endereço escrito fica (o rótulo «Mapa:» que ficou sozinho sai junto: SÓ o que estava colado no link que saiu)
      return dela ? dela + resto : `${LINK_RETIRADO}${resto}`;
    }
    const troca = certo ?? endereco;
    if (!troca) return bruto;
    trocou = true;
    return troca + resto;
  });
  // o rótulo («Mapa:», «📍 Localização:») só sai quando o link ao lado dele saiu de fato; link só trocado por outro fica com o rótulo
  return { texto: novo.includes(LINK_RETIRADO) ? novo.replace(new RegExp(`(?:\\b(?:Mapa|Como chegar|Localiza[cç][aã]o)\\s*:\\s*)?${LINK_RETIRADO}`, 'gi'), '').replace(/[ \t]+(?=\n|$)/g, '') : novo, trocou };
}
