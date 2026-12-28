/**
 * Contagem «leve» das telas do menu.js (22/12/2026, diagnóstico de carga para 300 usuários).
 *
 * Os chips de filtro, o contador da barra por papel e o «Responder» contam com `POST /conversations/filter` e só leem `meta.all_count`. Com `page=1`, o
 * Chatwoot monta também as 25 conversas da página (jbuilder, ~13 consultas por conversa): ~0,25 a 1,5 s de CPU do Rails por contagem, medido. Uma página que
 * NÃO existe volta com `payload: []` e a contagem inteira (`meta.all_count` calculada antes de paginar): ~0,06 s medido em produção (22/12, mesmo filtro: 12 conversas,
 * 0,25-0,55 s na página 1 contra 0,055-0,072 s na página 1000000, mesmo `all_count`). Com ~7 contagens por aba a cada 90 s, são 300 abas = ~23 pedidos/s de filtro.
 *
 * O número aparece escrito à mão no JavaScript das três telas (cada uma é um texto de navegador, sem import). O teste lê os três arquivos e confere que usam ESTE valor.
 * Quem ler a resposta dessa chamada NÃO pode usar `payload`: ela vem vazia de propósito (use só `meta.all_count`).
 */
export const PAGINA_SO_PARA_CONTAR = 1_000_000;
