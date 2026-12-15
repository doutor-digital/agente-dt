/**
 * O que o `chatwoot-capi` precisa saber do banco de rastreio do n8n (`n8n_rastreio`: `capi_envios` e `ctwa_eventos`), SÓ LENDO
 * (`RASTREIO_DATABASE_URL`, usuário com SELECT; o mesmo que as ferramentas `meta_*` do conector usam). Duas perguntas:
 *
 *  1. O KOMMO JÁ MANDOU ESTE EVENTO PARA ESTA PESSOA? Enquanto o n8n do Kommo (`capi-conversoes-parauapebas`) roda, quem tem cartão antigo e volta
 *     pelo 0153 aparece nos dois caminhos; a Meta NÃO deduplica o caminho do CRM (o `event_id` dele é outro), então a trava é nossa. Mesmo evento
 *     (AddToCart/InitiateCheckout/Purchase) + mesma pessoa (telefone, na MESMA unidade do n8n) ou mesmo clique (`ctwa_clid`) nos últimos `DIAS_DA_TRAVA_DO_KOMMO` dias = não manda.
 *     Conta o que o n8n já mandou, o que falhou há menos de 24 h (o relógio dele ainda reenvia) e o que está reservado há menos de 1 h; reserva velha é execução morta e não segura nada.
 *     Medido em 11/12/2026 em `capi_envios` de Parauapebas: entre o AddToCart e o InitiateCheckout da mesma pessoa a mediana é 1,2 dia, o p90 4,3 e o
 *     máximo 7,8; 30 dias cobre a jornada inteira com folga e ainda deixa uma volta de outro episódio (meses depois) valer como conversão nova.
 *     LIMITE CONHECIDO: a trava é de um sentido só (CRM olha o Kommo). O n8n não olha o CRM nem esta leitura tem permissão de escrever em `capi_envios`; se o CRM mandar primeiro e o
 *     cartão do Kommo andar depois, o n8n manda o mesmo evento. Some quando o Kommo deixar de mexer nos cartões do 0153.
 *  2. QUAL FOI O CLIQUE DO ANÚNCIO DESTA PESSOA NESTE NÚMERO? O Chatwoot e o Kapso já trazem o `ctwa_clid` na maioria das conversas do 0153 (74 de 131),
 *     mas o n8n guarda o clique de TODA mensagem de anúncio em `ctwa_eventos`. Só vale quando o casamento é seguro: mesmo número da caixa
 *     (`phone_number_id`), mesma pessoa e o clique MAIS RECENTE nos 7 dias que antecedem o EVENTO (até 1 h depois dele: relógios diferentes). O teto de idade conta do EVENTO, não do nascimento
 *     da conversa: a caixa 10 tem `lock_to_single_conversation` (uma conversa por paciente, para sempre), então quem clicou ao nascer e volta meses depois SEM clique novo não pode mandar
 *     o evento com o clique velho (e esse clique ficaria guardado para os eventos seguintes). Pega quem clicou dias antes de escrever e quem volta por um anúncio novo numa conversa velha.
 *     Nada de pegar «o primeiro resultado»: clique mais velho que a janela não casa.
 *
 * Telefone: o mesmo número aparece com 12 e com 13 dígitos (com e sem o 9 de celular, com e sem o 55) conforme a fonte. A chave de comparação é
 * DDD + os 8 últimos dígitos.
 *
 * Sem a variável o módulo devolve `null` e o CAPI ligado NÃO manda (não dá para saber se o Kommo já mandou). Nunca escreve nada.
 */
import { PrismaClient } from '@prisma/client';
import type { CliqueDoAnuncio, EventoCapi } from './chatwoot-capi.js';

/** Quantos dias para trás vale «o Kommo já mandou este evento para esta pessoa». */
export const DIAS_DA_TRAVA_DO_KOMMO = 30;
/** Idade máxima do clique na hora do EVENTO: 7 dias (a janela de atribuição da Meta). Contada do evento, não do nascimento da conversa (ver `escolherCliqueDoRastreio`). */
export const JANELA_DO_CLIQUE_DO_RASTREIO_MS = 7 * 24 * 3600_000;
/** Folga de 1 hora para o fim da janela (o relógio do webhook do clique e o da conversa não são o mesmo). */
export const TOLERANCIA_DO_CLIQUE_MS = 3600_000;

/** O relógio do n8n reenvia o que falhou por 24 h («Cliques e reenvios»)… */
const REFAZ_FALHA_DO_KOMMO_MS = 24 * 3600_000;
/** …e trata como execução morta a reserva com mais de 1 h («Reservar envio»). */
const RESERVA_VIVA_DO_KOMMO_MS = 3600_000;

/** DDD + 8 últimos dígitos do celular/fixo brasileiro; null = não é um telefone que dê para comparar. */
export function chaveDoTelefone(fone: unknown): string | null {
  let d = String(fone ?? '').replace(/\D/g, '');
  if (d.startsWith('55') && d.length >= 12) d = d.slice(2);
  if (d.length === 11 && d[2] === '9') d = d.slice(0, 2) + d.slice(3);
  return d.length === 10 ? d : null;
}

/** Os 8 últimos dígitos (o que o SQL usa para trazer candidatos; a decisão é pela chave inteira, em JS). */
export const finalDoTelefone = (fone: unknown): string | null => {
  const k = chaveDoTelefone(fone);
  return k ? k.slice(2) : null;
};

export interface LinhaDeEnvio {
  telefone: string | null;
  ctwaClid: string | null;
}

/** Alguma das linhas é desta pessoa (mesmo telefone) ou deste clique? */
export function ehDaMesmaPessoa(linhas: readonly LinhaDeEnvio[], telefone: unknown, ctwaClid: string | null): boolean {
  const chave = chaveDoTelefone(telefone);
  return linhas.some((l) => (!!ctwaClid && l.ctwaClid === ctwaClid) || (!!chave && chaveDoTelefone(l.telefone) === chave));
}

export interface LinhaDeClique {
  telefone: string | null;
  ctwaClid: string | null;
  anuncio: string | null;
  quando: Date;
}

/**
 * O clique desta pessoa para esta conversa: o MAIS RECENTE entre 7 dias antes do momento do evento (`ate`, o instante em que o worker viu a conversa entrar no estado; sem ele, o
 * nascimento da conversa) e 1 h depois dele. A ponta de lá cobre a pessoa que clicou dias antes de escrever; a de cá é o TETO DE IDADE: clique com mais de 7 dias na hora do evento
 * não casa (quem voltou meses depois numa conversa velha sem clique novo fica «sem clique»), e um anúncio NOVO dentro da conversa velha vale. Sem telefone comparável, sem `ctwa_clid` ou fora da janela: null (sem clique — a regra de sempre do CAPI).
 */
export function escolherCliqueDoRastreio(linhas: readonly LinhaDeClique[], telefone: unknown, conversaCriadaEm: Date, ate: Date = conversaCriadaEm): CliqueDoAnuncio | null {
  const chave = chaveDoTelefone(telefone);
  const t0 = conversaCriadaEm.getTime();
  const tFim = Math.max(t0, ate.getTime());
  if (!chave || !Number.isFinite(t0) || t0 <= 0 || !Number.isFinite(tFim)) return null;
  let melhor: LinhaDeClique | null = null;
  for (const l of linhas) {
    if (!l.ctwaClid?.trim() || chaveDoTelefone(l.telefone) !== chave) continue;
    const t = l.quando.getTime();
    if (!Number.isFinite(t) || t > tFim + TOLERANCIA_DO_CLIQUE_MS || t < tFim - JANELA_DO_CLIQUE_DO_RASTREIO_MS) continue;
    if (!melhor || t > melhor.quando.getTime()) melhor = l;
  }
  return melhor ? { ctwaClid: melhor.ctwaClid!.trim(), anuncio: melhor.anuncio?.trim() || null } : null;
}

/** `enviado` = o n8n mandou (definitivo); `pendente` = ele ainda vai mandar ou refazer (falhou há menos de 24 h, ou reservado há menos de 1 h): ESPERA, sem decidir nada; null = não consta. */
export type SituacaoNoKommo = 'enviado' | 'pendente' | null;

export interface RastreioDoCapi {
  /**
   * O n8n do Kommo já mandou (ou vai mandar) este evento para esta pessoa — o mesmo telefone NA MESMA UNIDADE (`unidade` = a chave do n8n: `parauapebas`) — ou para este clique (vale em
   * qualquer unidade: o clique é único), desde `desde`? Conta: `enviado`; `falhou` há menos de 24 h (o relógio do n8n ainda reenvia); `reservado` há menos de 1 h (em andamento; passada 1 h o
   * n8n o considera morto e refaz, e nós também). Erro de leitura LANÇA (quem chama não manda).
   */
  jaMandadoPeloKommo(a: { telefone: string | null | undefined; ctwaClid: string | null; evento: EventoCapi; unidade: string; desde: Date; agora: Date }): Promise<SituacaoNoKommo>;
  /** O clique do anúncio desta pessoa neste número (`phone_number_id` da caixa) para a conversa que nasceu em `conversaCriadaEm`; null = não achei com segurança. */
  cliqueDoTelefone(a: { telefone: string | null | undefined; numero: string; conversaCriadaEm: Date; ate?: Date }): Promise<CliqueDoAnuncio | null>;
}

/** A porta de leitura (o teste põe uma falsa). */
export interface FonteDoRastreio {
  consultar<T>(sql: string, ...params: unknown[]): Promise<T[]>;
}

export function rastreioDoCapi(fonte: FonteDoRastreio): RastreioDoCapi {
  return {
    async jaMandadoPeloKommo({ telefone, ctwaClid, evento, unidade, desde, agora }) {
      const final = finalDoTelefone(telefone);
      if (!final && !ctwaClid) return null; // sem como reconhecer a pessoa: nada a comparar
      // o mesmo critério do n8n (nós «Reservar envio» e «Cliques e reenvios»): `enviado` nunca é refeito; `falhou` é refeito por 24 h; `reservado` por mais de 1 h é execução morta
      const linhas = await fonte.consultar<{ telefone: string | null; ctwa_clid: string | null; status: string }>(
        `select telefone, ctwa_clid, status from capi_envios
          where event_name = $1 and coalesce(enviado_em, reservado_em) >= $2::timestamptz
            and (status = 'enviado'
                 or (status = 'falhou' and reservado_em > $6::timestamptz)
                 or (status = 'reservado' and reservado_em > $7::timestamptz))
            and (ctwa_clid = $4 or (unidade = $5 and right(regexp_replace(coalesce(telefone, ''), '\\D', '', 'g'), 8) = $3))
          order by (status = 'enviado') desc, coalesce(enviado_em, reservado_em) desc
          limit 50`,
        evento,
        desde,
        final ?? '-',
        ctwaClid ?? '-',
        unidade,
        new Date(agora.getTime() - REFAZ_FALHA_DO_KOMMO_MS),
        new Date(agora.getTime() - RESERVA_VIVA_DO_KOMMO_MS),
      );
      // o SQL traz candidatos pelo final do telefone (e já filtrou a unidade para eles); a decisão é pela chave inteira (DDD + 8 dígitos) ou pelo clique igual
      const dela = linhas.filter((l) => ehDaMesmaPessoa([{ telefone: l.telefone, ctwaClid: l.ctwa_clid }], telefone, ctwaClid));
      if (!dela.length) return null;
      return dela.some((l) => l.status === 'enviado') ? 'enviado' : 'pendente';
    },
    async cliqueDoTelefone({ telefone, numero, conversaCriadaEm, ate: atePedido }) {
      const final = finalDoTelefone(telefone);
      if (!final) return null;
      const fimDoEvento = Math.max(conversaCriadaEm.getTime(), atePedido?.getTime() ?? 0);
      const de = new Date(fimDoEvento - JANELA_DO_CLIQUE_DO_RASTREIO_MS); // o mesmo teto de idade do `escolherCliqueDoRastreio`
      const ate = new Date(fimDoEvento + TOLERANCIA_DO_CLIQUE_MS);
      const linhas = await fonte.consultar<{ telefone: string | null; ctwa_clid: string | null; ad_id: string | null; quando: Date }>(
        `select coalesce(telefone_digits, telefone) as telefone, ctwa_clid, ad_id, coalesce(primeiro_contato_em, recebido_em) as quando
           from ctwa_eventos
          where phone_number_id = $1 and ctwa_clid is not null and ctwa_clid <> ''
            and coalesce(primeiro_contato_em, recebido_em) between $2::timestamptz and $3::timestamptz
            and right(regexp_replace(coalesce(telefone_digits, telefone, ''), '\\D', '', 'g'), 8) = $4
          order by 4 desc limit 50`,
        numero,
        de,
        ate,
        final,
      );
      return escolherCliqueDoRastreio(
        linhas.map((l) => ({ telefone: l.telefone, ctwaClid: l.ctwa_clid, anuncio: l.ad_id, quando: new Date(l.quando) })),
        telefone,
        conversaCriadaEm,
        atePedido,
      );
    },
  };
}

/**
 * A URL do banco do rastreio com `connection_limit=2` (como o leitor do CRM em `instagram-credencial.ts`: o padrão do Prisma abriria núcleos×2+1 conexões num banco que não é nosso).
 * Respeita um `connection_limit` que já venha na URL. URL que o `URL` não entende segue como veio (a consulta falha, lança, e o ciclo não manda — como antes).
 */
export function comNoMaximoDuasConexoes(url: string): string {
  try {
    const u = new URL(url);
    if (!u.searchParams.has('connection_limit')) u.searchParams.set('connection_limit', '2');
    return u.toString();
  } catch {
    return url;
  }
}

let fonteDoAmbiente: FonteDoRastreio | null | undefined;
/** A leitura crua do rastreio (uma conexão só, preguiçosa, SÓ SELECT); null = `RASTREIO_DATABASE_URL` não está neste servidor. Quem mais lê o rastreio usa ESTA conexão. */
export function fonteDoRastreioDoAmbiente(env: NodeJS.ProcessEnv = process.env): FonteDoRastreio | null {
  const url = env.RASTREIO_DATABASE_URL?.trim();
  if (!url) return null;
  if (fonteDoAmbiente) return fonteDoAmbiente;
  const cliente = new PrismaClient({ datasourceUrl: comNoMaximoDuasConexoes(url) });
  fonteDoAmbiente = { consultar: (sql, ...params) => cliente.$queryRawUnsafe(sql, ...params) };
  return fonteDoAmbiente;
}

let doAmbiente: RastreioDoCapi | null | undefined;
/** O rastreio de verdade (uma conexão só, preguiçosa); null = `RASTREIO_DATABASE_URL` não está neste servidor. */
export function rastreioDoAmbiente(env: NodeJS.ProcessEnv = process.env): RastreioDoCapi | null {
  if (doAmbiente) return doAmbiente;
  const fonte = fonteDoRastreioDoAmbiente(env);
  if (!fonte) return null;
  doAmbiente = rastreioDoCapi(fonte);
  return doAmbiente;
}

/** Quantos dias vale a trava do Kommo: `CHATWOOT_CAPI_TRAVA_KOMMO_DIAS` (1 a 365) ou o padrão. */
export function diasDaTravaDoKommo(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.CHATWOOT_CAPI_TRAVA_KOMMO_DIAS);
  return Number.isInteger(n) && n >= 1 && n <= 365 ? n : DIAS_DA_TRAVA_DO_KOMMO;
}
