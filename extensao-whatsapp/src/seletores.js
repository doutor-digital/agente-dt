/**
 * TODOS os seletores do DOM do WhatsApp Web ficam AQUI, e só aqui. O WhatsApp muda o HTML sem aviso (classes ofuscadas trocam a cada versão);
 * por isso esta lista prefere atributos que ele precisa manter (`id="main"`, `header`, `title`, `dir`, `role`). Quando um quebrar, o conserto é neste arquivo.
 *
 * O QUE SE LÊ (e nada além): o CABEÇALHO da conversa aberta (nome, ou o número quando o contato não está salvo) e, se a pessoa abriu, o painel
 * «Dados do contato» (o número). NÃO há seletor para mensagens, para o texto delas, para a lista de conversas nem para a caixa de digitação —
 * e o teste `regras.test.js` falha se aparecer um. Só LEITURA: nenhum seletor daqui é usado para clicar, digitar, focar ou marcar como lida.
 *
 * TUDO AQUI É SUPOSIÇÃO a validar no teste de 1 dia na recepção do piloto (ver README). As fixtures em `testes/fixtures/` imitam o que se sabe do
 * DOM; não são cópia do WhatsApp real. O painel avisa (e o servidor fica sabendo) quando um seletor deixa de achar o que devia.
 */
(function (raiz, fabrica) {
  var api = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.DDSeletores = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  return Object.freeze({
    /** O painel da conversa aberta. Sem ele, nenhuma conversa está aberta (isto é NORMAL, não é erro). */
    PAINEL_CONVERSA: '#main',

    /** O cabeçalho da conversa aberta. Com o painel aberto e sem cabeçalho, o WhatsApp mudou: é erro. */
    CABECALHO: '#main header',

    /** O nome (ou número) no cabeçalho, do mais específico para o mais genérico: o primeiro com texto vale. */
    NOME_CABECALHO: Object.freeze([
      '[data-testid="conversation-info-header-chat-title"]',
      'span[dir="auto"][title]',
      'div[role="button"] span[dir="auto"]',
      'span[dir="auto"]',
    ]),

    /** Os primeiros seletores de NOME_CABECALHO são específicos (título do cabeçalho): o que eles acham é o nome, mesmo que o contato se chame «Online». O filtro de status só vale nos genéricos. */
    NOME_CABECALHO_ESPECIFICOS: 2,

    /** Texto de ESTADO que mora ao lado do nome no cabeçalho («online», «digitando…»): nunca é o nome da pessoa.
     *  É uma lista de frases CONHECIDAS (pt/en): se o WhatsApp trouxer outra, ela ainda pode ser lida como nome (e o servidor devolve «sem conversa» ou a pergunta de candidatos); manter em dia no teste de 1 dia. */
    TEXTO_DE_STATUS: /^(online|digitando(\.{3}|…)?|gravando( [aá]udio)?(\.{3}|…)?|typing(\.{3}|…)?|recording( audio)?(\.{3}|…)?|vis(to|ta) por [uú]ltimo.*|[uú]ltima vez.*|last seen.*|clique (aqui )?para.*|click (here )?(for|to).*|.+ (est[áa]|est[ãa]o) (digitando|gravando).*|.+ (is|are) (typing|recording).*)$/i,

    /** O painel «Dados do contato», só se a pessoa abriu (clicando no cabeçalho). Onde mora o número de quem está salvo na agenda. */
    PAINEL_CONTATO: Object.freeze(['[data-testid="contact-info-drawer"]']),

    /** Painel de GRUPO (ou outro que não é de uma pessoa): o telefone dele nunca vale, os números ali são de participantes. */
    PAINEL_DE_GRUPO: /dados do grupo|group info|\d+\s+participantes|\d+\s+participants/i,

    /** Dentro do painel de contato, os textos que podem ser o número. */
    TEXTO_NO_PAINEL_CONTATO: 'span[dir="auto"], span[title], div[dir="auto"]',

    /** Um telefone como o WhatsApp o mostra: «+55 94 98432-5883». */
    TELEFONE: /^\+\d[\d\s().-]{9,}$/,
  });
});
