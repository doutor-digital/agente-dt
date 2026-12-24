/**
 * Aparência «WhatsApp Web» — FILTROS POR ETAPA (prévia aprovada pelo João em 11/12/2026: filtros.js). Só vale com a escolha «WhatsApp Web» do menu do perfil; em «Atual» nada muda.
 *
 * Uma fileira curta acima da lista de conversas: «Tudo · Não lidas · Esperando você · Agendados · Resgate · Retomar hoje · Faltam dados · Etapas ▾ · Arquivadas (fechadas)» (Arquivadas = conversas resolvidas, padrão em todas as clínicas). O menu «Etapas» tem 4 grupos (Etapa, Qualificação, Consulta, Tratamento).
 * Usa o FILTRO NATIVO do CRM, pela loja do Chatwoot (o mesmo do funil): `setConversationFilters` + `conversationPage/reset` + `emptyAllConversations` + `fetchFilteredConversations`.
 * «Tudo» clica em «Limpar filtros» do próprio Chatwoot. Não cria pasta, não grava nada.
 *

 * «Não lidas» (15/12) é o único chip LOCAL: o Chatwoot não tem filtro de não lidas no servidor (unread_count sai da última leitura de cada atendente), então ele só esconde, por CSS, as linhas da lista que não têm a bolinha de não lidas
 * (a nativa, span.bg-n-teal-9; a conversa ABERTA fica, porque o Chatwoot zera as não lidas ao abri-la) e a conta vem das conversas JÁ carregadas na loja (não faz consulta nenhuma): só o que já estava carregado QUANDO o chip foi ligado.
 * A lista do Chatwoot é virtualizada e termina num marcador «carregar mais» (div.h-6.w-full): com as linhas escondidas ele ficaria à vista e puxaria página atrás de página, então o CSS o esconde enquanto o chip está ligado. O título da aba do navegador ganha «(N) » na frente enquanto N > 0, como o WhatsApp Web.
 * As etapas do menu vêm do MOLDE (chatwoot-etapas-molde.ts, a única fonte): este arquivo não repete a lista à mão.
 * «Esperando você» = etapa «Esperando humano» OU etiqueta `esperando-humano`: com consulta marcada a Sofia passa para a equipe só com a etiqueta e não muda a etapa (chatwoot-sofia.ts).
 *
 * A contagem vem de `POST /conversations/filter` (consulta, não grava; `meta.all_count`) e só aparece quando é maior que 0. Os chips são recontados a cada 90 s (com a aba à vista);
 * os números do menu só são pedidos quando o menu abre (e valem 90 s): 24 consultas de uma vez, de tempos em tempos, só para quem abre o menu.
 * A fileira NÃO é recriada a cada passada: só se refaz quando sai da tela ou muda de pai (guarda `isConnected` + mesmo pai da lista). Sem animação de entrada (o João reclamou do pisca).
 *
 * Ordem na coluna: a coluna da lista é flex; com o filtro em ZERO o Chatwoot põe a mensagem de vazio («> p») antes da fileira e ela descia para baixo dela. A mensagem e a lista vão para a ordem 1 e a fileira (ordem 0) fica sempre em cima.
 * Quando o chip fica ativo e passa da borda de uma fileira que rola para o lado, a fileira rola até ele (`feVer`; fileira que quebra em linhas não tem o que rolar).
 *
 * Cuidados: CSS sem barra invertida e escopado em `html[data-dd-wap][data-dd-wa]`; nenhum innerHTML; o ouvinte de teclado e de clique do documento só existe com o menu aberto.
 */
import { ETAPAS_VALORES, ROTULO_DA_ETAPA, rotuloDaEtapa } from './chatwoot-etapas-molde.js';
import { PAPEIS_DO_TRATAMENTO, type PapelComercial } from './chatwoot-etapas.js';
import { LOGICA_EXIGE_JS } from './chatwoot-etapa-exige.js';

// Nomes de etapa usados pelos botões: tipados pelo PAPEL da fonte (chatwoot-etapas.ts): se um papel mudar de nome, isto deixa de compilar. As listas de Qualificação e de Consulta (kommo-historico-crm.ts,
// que puxa a régua inteira) não são importadas aqui: o teste trava a igualdade com `LISTAS_DO_CRM`.
const etapa = (p: PapelComercial): string => p;
const J = (v: unknown): string => JSON.stringify(v);

const P = 'html[data-dd-wap][data-dd-wa]';
const D = `${P}[data-wap-escuro]`;

export const CSS_FILTROS = `
@keyframes ddFeMenu{from{opacity:0;transform:translateY(-4px) scale(.98)}to{opacity:1;transform:none}}
${P} [data-fe-barra]{display:flex!important;flex-wrap:wrap!important;gap:5px!important;padding:0 12px 10px!important}
${P} #app [data-fe-barra][data-fe-grupos]{flex-wrap:wrap!important;overflow:visible!important;row-gap:6px!important;padding-bottom:8px!important;scroll-behavior:auto}
${P} #app [data-fe-barra][data-fe-grupos]:not([data-fe-aberto]) > [data-fe-sec]{display:none!important}
${P} .conversations-list-wrap > p{order:1!important}
${P} .conversations-list-wrap > .conversations-list{order:1!important}
${P} [data-fe-barra] button{flex:0 0 auto!important;display:inline-flex!important;align-items:center!important;gap:5px!important;height:28px!important;padding:0 8px!important;border-radius:999px!important;border:0!important;background:var(--wa-cinza)!important;color:var(--wa-ic)!important;font:500 12.5px/1 var(--dd-wa-fonte)!important;cursor:pointer!important;white-space:nowrap!important;transition:background-color .18s,color .18s,transform .16s var(--dd-ap-mola)!important}
${P} [data-fe-barra] button:hover{background:#e4e8eb!important;color:var(--wa-txt)!important}
${P} [data-fe-barra] button:active{transform:scale(.94)!important}
${P} [data-fe-barra] button:focus-visible{outline:2px solid #00a884!important;outline-offset:2px!important}
${P} [data-fe-barra] button[aria-pressed="true"]{background:#d9fdd3!important;color:#008069!important;font-weight:600!important}
${P} [data-fe-barra] button i{font-style:normal!important;font-size:11.5px!important;color:var(--wa-sub)!important;font-variant-numeric:tabular-nums!important}
${P}[data-fe-nl-on] .conversations-list .conversation:not(.active):not(:has(span.bg-n-teal-9)){display:none!important}
${P}[data-fe-nl-on] .conversations-list > div.h-6.w-full{display:none!important}
${P} [data-fe-barra] button[aria-pressed="true"] i{color:#008069!important}
${P} [data-fe-barra] button .fe-seta{font-size:10px!important;opacity:.7!important}
${P} [data-fe-menu]{position:fixed!important;z-index:9999!important;width:240px!important;max-height:min(60vh,440px)!important;overflow-y:auto!important;scrollbar-width:thin!important;background:var(--wa-in)!important;color:var(--wa-txt)!important;border-radius:12px!important;padding:6px 0!important;box-shadow:0 10px 30px rgba(11,20,26,.18),0 2px 6px rgba(11,20,26,.08)!important;animation:ddFeMenu .16s var(--dd-ap-suave)!important;font:400 14px/1.3 var(--dd-wa-fonte)!important}
${P} [data-fe-menu] h4{margin:8px 16px 4px!important;font:600 11px/1 var(--dd-wa-fonte)!important;letter-spacing:.06em!important;text-transform:uppercase!important;color:var(--wa-sub)!important}
${P} [data-fe-menu] button{display:flex!important;justify-content:space-between!important;align-items:center!important;width:100%!important;min-height:36px!important;padding:9px 16px!important;border:0!important;background:none!important;text-align:left!important;color:var(--wa-txt)!important;cursor:pointer!important;font:inherit!important;transition:background-color .12s!important}
${P} [data-fe-menu] button:hover,${P} [data-fe-menu] button:focus-visible{background:var(--wa-cinza)!important;outline:none!important}
${P} [data-fe-menu] button[aria-pressed="true"]{color:#008069!important;font-weight:600!important}
${P} [data-fe-menu] button i{font-style:normal!important;font-size:12px!important;color:var(--wa-sub)!important;font-variant-numeric:tabular-nums!important}
${P} [data-fe-menu] button[data-zero]{color:var(--wa-sub)!important}
${D} [data-fe-barra] button:hover{background:#2a3942!important}
${D} [data-fe-barra] button[aria-pressed="true"]{background:#103529!important;color:#d9fdd3!important}
@media (prefers-reduced-motion: reduce){
${P} [data-fe-menu]{animation:none!important}
${P} [data-fe-barra] button{transition:none!important}
}
`.trim();

/**
 * Funções puras dos filtros (testadas com `new Function`):
 *  - cada filtro de q é [campo, valores] ou [campo, valores, operador] (padrão `equal_to`; «Retomar hoje» usa `is_less_than` numa data);
 *  - amanhaLocal(): a data de AMANHÃ no relógio do navegador (AAAA-MM-DD). «Retomar hoje» = retomar_em menor que amanhã (hoje ou já passou do dia): o q do chip é calculado na hora (qDoChip), nunca guardado;
 *  - consultaDe(q, ou, st): o corpo do POST de contagem e de busca ({ payload: [...] }), sempre com «status = aberta» na frente (ou o status `st` do chip: «Arquivados» usa `resolved`); q = [[campo, [valores]]].
 *    Com `ou` (outra lista no mesmo formato) a consulta é «q OU ou», e o status é REPETIDO em cada lado: o filtro do Chatwoot não tem parênteses (E pesa mais que OU no SQL), então «status E etapa OU etiqueta»
 *    deixaria entrar conversa resolvida só com a etiqueta. Com q vazio («Arquivados»: só o status) a linha do status fecha a cadeia (operador null);
 *  - filtrosDaTela(q, ou, st): os mesmos filtros no formato que a loja do Chatwoot guarda (`setConversationFilters`);
 *  - rotuloChip(c, ativo, n): o texto do botão. O chip do menu mostra a escolha feita; contagem só quando maior que 0;
 *  - ativoDoChip(c, ativo): o botão está marcado? (o do menu, quando a escolha veio dele);
 *  - naoLidasDe(conversas) / tituloComN(titulo, n): quantas conversas abertas já carregadas têm mensagem por ler, e o título da aba com «(N) » na frente (sem acumular);
 *  - contagemDe(dado): meta.all_count da resposta (ou o tamanho da lista), null quando não dá para saber. NÃO serve para a resposta da contagem leve (lista vazia de propósito: daria 0).
 *  - contagemSoMeta(dado): só meta.all_count (número ≥ 0); sem ele, null. É a que as contagens usam (página 1000000, ver chatwoot-contagem-leve.ts).
 */
export const LOGICA_FILTROS_JS = String.raw`
  ${LOGICA_EXIGE_JS}
  var FE_ETAPAS = ${JSON.stringify(ETAPAS_VALORES)};
  var FE_GRUPOS = [
    { titulo: 'Etapa', campo: 'etapa', valores: FE_ETAPAS },
    { titulo: 'Qualificação', campo: 'qualificacao', valores: ['Quente', 'Morno', 'Frio'] },
    { titulo: 'Consulta', campo: 'situacao_consulta', valores: ['Agendado', 'Confirmado', 'Atendido', 'Não compareceu', 'Remarcado', 'Desmarcado'] },
    { titulo: 'Tratamento', campo: 'etapa_tratamento', valores: ${J(PAPEIS_DO_TRATAMENTO)} }
  ];
  var FE_CHIPS = [
    { id: 'tudo', nome: 'Tudo' },
    // «Não lidas» (15/12): chip LOCAL (sem consulta ao servidor): esconde as linhas sem a bolinha de não lidas; a conta vem da loja
    { id: 'nl', nome: 'Não lidas', local: true, dica: 'Só as conversas com mensagem por ler' },
    // «Esperando atendimento» (21/12): quem a Sofia passou para a equipe (etapa ou etiqueta) MAIS quem escreveu e a EQUIPE ainda não respondeu há 5 min ou mais (feEsperaAtualizar: o servidor mede pela regra da demora, sobre as mensagens)
    { id: 'esp', nome: ${J(rotuloDaEtapa('Esperando humano'))}, q: [['etapa', [${J(etapa('Esperando humano'))}]]], ou: [['labels', ['esperando-humano']]], espera: true, dica: 'Quem a Sofia passou para a equipe e quem escreveu e está há mais de 5 minutos sem resposta' },
    { id: 'ag', nome: 'Agendados', q: [['etapa', [${J(etapa('Agendado'))}, ${J(etapa('Confirmado'))}]]], dica: 'Consulta marcada ou confirmada' },
    { id: 'resg', nome: 'Resgate', q: [['etapa', [${J(etapa('Resgate'))}]]], dica: 'Pacientes na régua de resgate' },
    { id: 'ret', nome: 'Retomar hoje', agora: function(){ return [['retomar_em', [amanhaLocal()], 'is_less_than']]; }, dica: 'Combinou de falar de novo hoje (ou já passou do dia)' },
    // «Faltam dados» (pedido do João, 14/12): as conversas abertas que estão numa etapa e sem o que ela exige (a regra é a de chatwoot-etapa-exige.ts, a mesma do cartão e do servidor). Os ramos dependem dos campos que a CONTA tem
    // (faltam: true; a cola os monta com as definições lidas)
    { id: 'falta', nome: 'Faltam dados', sec: true, faltam: true, dica: 'Está numa etapa, mas falta preencher algo que ela pede' },
    { id: 'etapa', nome: 'Etapas', menu: true, sec: true },
    // «Arquivados» (pedido do João, 14/12: padrão em todas as clínicas do CRM): as conversas resolvidas (o botão «Arquivar» é o «Resolver» do Chatwoot). Sem número no botão: a conta de todas as arquivadas não diz nada
    { id: 'arq', nome: 'Arquivadas (fechadas)', q: [], status: 'resolved', semConta: true, sec: true, dica: 'Aqui ficam as conversas já fechadas (arquivadas). Se o paciente escrever de novo, a conversa volta sozinha para as abertas' }
  ];
  // o nome que a pessoa lê por etapa (fonte única: chatwoot-etapas-molde.ts); o VALOR gravado e consultado continua o do cartão
  var FE_ROT_ETAPA = ${J(ROTULO_DA_ETAPA)};
  function rotuloDoValor(campo, v){ return campo === 'etapa' && Object.prototype.hasOwnProperty.call(FE_ROT_ETAPA, v) ? FE_ROT_ETAPA[v] : v; }
  // a escolha do menu «Etapas» vem como «campo:valor»: o texto do botão mostra o nome de exibição
  function rotuloDaEscolha(ch){ var i = String(ch).indexOf(':'); return i < 0 ? String(ch) : rotuloDoValor(String(ch).slice(0, i), String(ch).slice(i + 1)); }
  var FE_NOME_STATUS = { open: 'Aberta', resolved: 'Arquivada' };
  function dois(n){ return (n < 10 ? '0' : '') + n; }
  function amanhaLocal(){ var d = new Date(); d.setDate(d.getDate() + 1); return d.getFullYear() + '-' + dois(d.getMonth() + 1) + '-' + dois(d.getDate()); }
  function qDoChip(c){ return typeof c.agora === 'function' ? c.agora() : (c.q || null); }
  // «ou» pode ser UMA lista (o ramo de «Esperando você») ou {ramos: [...]} (vários ramos, o «Faltam dados»): cada ramo é uma lista E, os ramos se ligam por OU
  function ramosDe(q, ou){ return ou && ou.ramos ? [q].concat(ou.ramos) : ou && ou.length ? [q, ou] : [q]; }
  function ramosFaltamDados(tem, motivos, tipoDe){ return ramosFaltam(tem, motivos, tipoDe); }
  function consultaDe(q, ou, st){
    var ramos = ramosDe(q, ou), l = [], r, i, fim;
    for (r = 0; r < ramos.length; r++) {
      l.push({ attribute_key: 'status', filter_operator: 'equal_to', values: [st || 'open'], query_operator: ramos[r].length ? 'AND' : r < ramos.length - 1 ? 'OR' : null });
      for (i = 0; i < ramos[r].length; i++) {
        fim = i === ramos[r].length - 1;
        l.push({ attribute_key: ramos[r][i][0], filter_operator: ramos[r][i][2] || 'equal_to', values: ramos[r][i][1], query_operator: !fim ? 'AND' : r < ramos.length - 1 ? 'OR' : null });
      }
    }
    return { payload: l };
  }
  function filtrosDaTela(q, ou, st){
    var ramos = ramosDe(q, ou), l = [], r, i, fim, k, v, s = st || 'open';
    for (r = 0; r < ramos.length; r++) {
      l.push({ attribute_key: 'status', filter_operator: 'equal_to', values: [{ id: s, name: FE_NOME_STATUS[s] || s }], query_operator: ramos[r].length ? 'and' : r < ramos.length - 1 ? 'or' : null, attribute_model: 'standard' });
      for (i = 0; i < ramos[r].length; i++) {
        fim = i === ramos[r].length - 1; k = ramos[r][i][0]; v = ramos[r][i][1];
        if (k === 'display_id') l.push({ attribute_key: k, filter_operator: ramos[r][i][2] || 'equal_to', values: v.map(function(x){ return { id: x, name: String(x) }; }), query_operator: !fim ? 'and' : r < ramos.length - 1 ? 'or' : null, attribute_model: 'standard' });
        else if (k === 'labels') l.push({ attribute_key: k, filter_operator: ramos[r][i][2] || 'equal_to', values: v.map(function(x){ return { id: x, name: x }; }), query_operator: !fim ? 'and' : r < ramos.length - 1 ? 'or' : null, attribute_model: 'standard' });
        else l.push({ attribute_key: k, filter_operator: ramos[r][i][2] || 'equal_to', values: v.length === 1 ? v[0] : v, query_operator: !fim ? 'and' : r < ramos.length - 1 ? 'or' : null, attribute_model: 'additional', custom_attribute_type: 'conversation_attribute' });
      }
    }
    return l;
  }
  // ── «ESPERANDO ATENDIMENTO» além do que a Sofia passou: quem escreveu e a EQUIPE ainda não respondeu (21/12). Quem mede é o SERVIDOR (chatwoot-esperando-atendimento.ts, a regra da demora sobre as mensagens: o
  // waiting_since do Chatwoot é zerado pela nossa mensagem de espera e não serve). A tela só recebe os números das conversas e os soma ao filtro nativo («número da conversa é um destes»)
  var FE_ESPERA_VALE_MS = 90000, FE_ESPERA_VALE_PARCIAL_MS = 15000;
  // o que vem do servidor → os números das conversas (só números inteiros positivos, sem repetir, no máximo 200); resposta estranha = lista vazia
  function idsDaEspera(resposta){
    var l = resposta && Array.isArray(resposta.itens) ? resposta.itens : [], ids = [], vistos = {}, i, n;
    for (i = 0; i < l.length && ids.length < 200; i++) { n = Number(l[i] && l[i].id); if (Number.isInteger(n) && n > 0 && !vistos[n]) { vistos[n] = 1; ids.push(n); } }
    return ids;
  }
  // o «ou» do chip somado ao ramo «número da conversa é um destes» (sem números, o «ou» fica como estava)
  function ouComEspera(ou, ids){
    if (!ids || !ids.length) return ou || null;
    var ramo = [['display_id', ids]];
    return ou && ou.ramos ? { ramos: ou.ramos.concat([ramo]) } : ou && ou.length ? { ramos: [ou, ramo] } : { ramos: [ramo] };
  }
  function ativoDoChip(c, ativo){ return c.menu ? String(ativo).indexOf(':') >= 0 : ativo === c.id; }
  function rotuloChip(c, ativo, n){
    var rot = c.menu && ativoDoChip(c, ativo) ? rotuloDaEscolha(ativo) : c.nome;
    return rot + (n > 0 ? ' ' + n : '') + (c.menu ? ' ▾' : '');
  }
  // quantas conversas ABERTAS (as já carregadas na loja) têm mensagem por ler; arquivada não conta
  function naoLidasDe(cs){
    var n = 0, l = Array.isArray(cs) ? cs : [];
    for (var i = 0; i < l.length; i++) if (l[i] && l[i].unread_count > 0 && l[i].status !== 'resolved') n++;
    return n;
  }
  // o título da aba com «(N) » na frente quando N > 0; o prefixo que já estava é trocado, nunca acumulado
  function tituloComN(t, n){
    var limpo = String(t === undefined || t === null ? '' : t).replace(/^\(\d+\)\s*/, '');
    return n > 0 ? '(' + n + ') ' + limpo : limpo;
  }
  function contagemDe(d){
    var m = d && d.meta && d.meta.all_count;
    if (typeof m === 'number') return m;
    return d && Array.isArray(d.payload) ? d.payload.length : null;
  }
  // contagem de uma consulta feita numa página que NÃO existe (lista vazia de propósito): só vale o meta.all_count; sem ele é «não sei» (null), nunca o tamanho da lista (0)
  function contagemSoMeta(d){
    var m = d && d.meta && d.meta.all_count;
    return typeof m === 'number' && isFinite(m) && m >= 0 ? m : null;
  }
  return { FE_GRUPOS: FE_GRUPOS, FE_CHIPS: FE_CHIPS, rotuloDoValor: rotuloDoValor, rotuloDaEscolha: rotuloDaEscolha, ramosFaltamDados: ramosFaltamDados, consultaDe: consultaDe, filtrosDaTela: filtrosDaTela, amanhaLocal: amanhaLocal, qDoChip: qDoChip, naoLidasDe: naoLidasDe, tituloComN: tituloComN, ativoDoChip: ativoDoChip, rotuloChip: rotuloChip, contagemDe: contagemDe, contagemSoMeta: contagemSoMeta, idsDaEspera: idsDaEspera, ouComEspera: ouComEspera, FE_ESPERA_VALE_MS: FE_ESPERA_VALE_MS, FE_ESPERA_VALE_PARCIAL_MS: FE_ESPERA_VALE_PARCIAL_MS };
`;

/**
 * A cola com o DOM. Entra no MESMO bloco do modo (`__FILTROS__`), por isso usa `visualWap()` e `loja()`. Só lê; o que escreve é o filtro nativo da loja (a tela da lista).
 */
export const GLUE_FILTROS_JS = String.raw`
  var feEsperaIds = [], feEsperaEm = 0, feEsperaVoo = false, feEsperaFila = [], feEsperaGer = 0, feEsperaParcial = false, feEsperaAplicados = '', feSeq = 0, feMaisAberto = false, feUltimoN = null, feDefsProx = 0, feAtivo = false, feEscolha = 'tudo', feMenu = null, feBarra = null, feConta = {}, feContaEm = 0, feMenuEm = 0, fePedindo = 0;
  function feNo(tag, texto){ var e = document.createElement(tag); if (texto != null) e.textContent = texto; return e; }
  function feTira(e){ if (e && e.parentNode) e.parentNode.removeChild(e); }
  function feContaId(){ var m = String(location.pathname).match(/\/accounts\/(\d+)/); return m ? m[1] : null; }
  // a contagem é uma CONSULTA (POST /conversations/filter, o mesmo que o filtro nativo faz): não grava nada
  // devolve true quando a consulta SAIU (e o «pronto» será chamado, com ou sem erro); false quando nem saiu (sem axios ou fora de uma conta)
  function feContar(chave, q, pronto, ou){
    var ax = window.axios, conta = feContaId(); if (!ax || !ax.post || !conta) return false;
    // PÁGINA 1000000: só o número interessa (meta.all_count). Uma página que não existe volta VAZIA, mas com a contagem inteira, e o Chatwoot não monta as 25 conversas
    // da página (era o grosso do custo: ~0,06 s no lugar de 0,25 a 1,5 s). O mesmo valor vive em chatwoot-barra-papel.ts e chatwoot-modo-whatsapp.ts (teste amarra os três).
    ax.post('/api/v1/accounts/' + conta + '/conversations/filter?page=1000000', LFE.consultaDe(q, ou), { timeout: 15000 }).then(function(r){ feConta[chave] = LFE.contagemSoMeta(r && r.data); if (pronto) pronto(); }).catch(function(){ feConta[chave] = null; if (pronto) pronto(); });
    return true;
  }
  // a TRAVA: fePedindo guarda a hora em que a rodada saiu e só zera quando a ÚLTIMA consulta volta (certa ou com erro). Antes ela ligava e desligava na mesma volta e não segurava nada.
  // Se alguma consulta ficar sem volta, a trava solta sozinha depois de 20 s.
  // a consulta de um chip: {q, ou} ou null. O «Faltam dados» depende dos campos que a conta tem: sem as definições lidas ainda, é null (e pede a leitura, no máximo 1 vez por minuto)
  function feGarantirDefs(){
    if (defsCw || Date.now() < feDefsProx) return;
    feDefsProx = Date.now() + 60000;
    carregarDefs().then(function(){ feContaEm = 0; }, function(){});
  }
  function feConsultaDe(c){
    if (c.faltam) {
      if (!defsCw) { feGarantirDefs(); return null; }
      var r = LFE.ramosFaltamDados(function(k){ return !!defsCw[k]; }, opcoesDe('motivo_nao_agendamento') || [], function(k){ return defsCw[k] && defsCw[k].attribute_display_type; });
      return r.length ? { q: r[0], ou: { ramos: r.slice(1) } } : null;
    }
    var q = LFE.qDoChip(c); return q ? { q: q, ou: c.espera ? LFE.ouComEspera(c.ou || null, feEsperaIds) : (c.ou || null) } : null;
  }
  // quem espera: UM GET ao nosso servidor (a leitura é por conta e compartilhada por todas as abas; ele só devolve as conversas das caixas desta pessoa), guardado 90 s (15 s se veio parcial). Só LÊ.
  // Falhou? o chip segue com o que a Sofia passou (e o último resultado bom) e tenta de novo em 30 s. «pronto» roda uma vez, com ou sem erro, a menos que a tela tenha voltado a «Atual» no meio (feEsperaGer).
  function feEsperaFim(){ feEsperaVoo = false; var f = feEsperaFila; feEsperaFila = []; for (var i = 0; i < f.length; i++) { try { f[i](); } catch (e) {} } try { fePintar(); } catch (e) {} }
  function feEsperaAtualizar(pronto, forcar){
    var agora = Date.now();
    if (!forcar && !feEsperaVoo && agora - feEsperaEm < (feEsperaParcial ? LFE.FE_ESPERA_VALE_PARCIAL_MS : LFE.FE_ESPERA_VALE_MS)) { if (pronto) pronto(); return; }
    if (pronto) feEsperaFila.push(pronto);
    if (feEsperaVoo) return;
    var s = typeof sessaoCw === 'function' ? sessaoCw() : null, conta = feContaId();
    if (!s || !conta || typeof fetch !== 'function') { feEsperaEm = agora - 60000; feEsperaFim(); return; }
    feEsperaVoo = true;
    var ger = feEsperaGer;
    fetch(AGENTE + '/api/public/funil/esperando?conta=' + conta, { headers: { 'X-CW-Token': s.token, 'X-CW-Client': s.client, 'X-CW-Uid': s.uid } }).then(function(r){
      if (!r.ok) throw new Error('http ' + r.status); return r.json();
    }).then(function(j){
      if (ger !== feEsperaGer) return; // voltou para «Atual» no meio: nada disto vale mais
      feEsperaIds = LFE.idsDaEspera(j); feEsperaParcial = !!(j && j.parcial); feEsperaEm = Date.now(); feEsperaFim();
    }, function(){
      if (ger !== feEsperaGer) return;
      feEsperaEm = Date.now() - 60000; feEsperaFim();
    });
  }
  function feContarChips(){
    var agora = Date.now(); if (document.hidden || (fePedindo && agora - fePedindo < 20000) || agora - feContaEm < 90000) return;
    var falta = 0, i, c, q;
    function volta(){ falta--; fePintar(); if (falta <= 0) fePedindo = 0; }
    feContaEm = agora; fePedindo = agora;
    for (i = 0; i < LFE.FE_CHIPS.length; i++) { c = LFE.FE_CHIPS[i]; q = feConsultaDe(c); if (q && !c.semConta && feContar(c.id, q.q, volta, q.ou)) falta++; }
    if (falta <= 0) fePedindo = 0;
    // quem espera sem resposta: a lista é lida (a cada 90 s, com a aba à vista) e, se os números mudaram, só a conta de «Esperando atendimento» é refeita
    var antes = JSON.stringify(feEsperaIds);
    feEsperaAtualizar(function(){
      if (JSON.stringify(feEsperaIds) === antes) return;
      for (var j = 0; j < LFE.FE_CHIPS.length; j++) if (LFE.FE_CHIPS[j].espera) { var cq = feConsultaDe(LFE.FE_CHIPS[j]); if (cq) feContar(LFE.FE_CHIPS[j].id, cq.q, fePintar, cq.ou); }
    });
  }
  function feContarMenu(){
    var agora = Date.now(); if (agora - feMenuEm < 90000) return; feMenuEm = agora;
    LFE.FE_GRUPOS.forEach(function(g){ g.valores.forEach(function(v){ feContar(g.campo + ':' + v, [[g.campo, [v]]], feMenuPintar); }); });
  }
  // tira o filtro NATIVO do Chatwoot: o botão «Limpar filtros» dele (que também refaz a lista) ou, sem o botão, a ação da loja
  function feLimparNativo(s){
    var limpar = document.querySelector('.conversations-list-wrap button[aria-label="Limpar filtros"]');
    if (limpar) limpar.click(); else s.dispatch('clearConversationFilters');
  }
  // «Não lidas»: chip LOCAL, sem consulta. O 2º clique volta a «Tudo». Se havia um filtro de etapa ligado, ele sai (as duas escolhas não se misturam)
  function feAplicarLocal(id){
    var s = loja(); if (!s) return;
    feFecharMenu();
    if (feEscolha === id) { feAplicar('tudo', null); return; }
    if (feEscolha !== 'tudo') feLimparNativo(s);
    feEscolha = id; feSeq++; fePintar();
  }
  // a marca que liga o CSS de esconder as linhas sem bolinha: só enquanto «Não lidas» é a escolha
  function feMarcarNl(){
    var h = document.documentElement, on = feEscolha === 'nl';
    if (h.hasAttribute('data-fe-nl-on') !== on) { if (on) h.setAttribute('data-fe-nl-on', ''); else h.removeAttribute('data-fe-nl-on'); }
  }
  // o número do chip e o título da aba vêm da loja (conversas já carregadas); o título só é reescrito quando muda
  // com um filtro de etapa ligado a loja só tem as conversas DELE (o número mudaria a cada chip): o número e o título guardam o último valor da lista sem filtro
  function feNaoLidas(){
    var s = loja(), cs = s && s.getters && s.getters.getAllConversations, n;
    if (feEscolha === 'tudo' || feEscolha === 'nl' || feUltimoN === null) { n = LFE.naoLidasDe(cs); feUltimoN = n; } else n = feUltimoN;
    if (feConta.nl !== n) { feConta.nl = n; fePintar(); }
    var t = LFE.tituloComN(document.title, n); if (document.title !== t) document.title = t;
  }
  function feAplicar(id, q, ou, st){
    var s = loja(); if (!s) return;
    feEscolha = id; feSeq++; feMaisAberto = false; feFecharMenu();
    if (!q) { feLimparNativo(s); fePintar(); return; }
    s.dispatch('setConversationFilters', JSON.parse(JSON.stringify(LFE.filtrosDaTela(q, ou, st))));
    s.dispatch('conversationPage/reset');
    s.dispatch('emptyAllConversations');
    s.dispatch('fetchFilteredConversations', { queryData: LFE.consultaDe(q, ou, st), page: 1 });
    fePintar();
  }
  // «Esperando atendimento»: aplica NA HORA com o que já se sabe (o que a Sofia passou + os últimos números do servidor) e atualiza por trás: o clique nunca fica sem reação e uma leitura lenta não segura a lista.
  // O retorno só vale se a escolha ainda é esta (feSeq muda a cada escolha nova e quando a tela volta a «Atual»): clicar em outro chip, ou trocar de aparência, durante a leitura NÃO é sobrescrito.
  function feAplicarEspera(c){
    var q = feConsultaDe(c);
    feAplicar(c.id, q ? q.q : null, q ? q.ou : null, c.status || null);
    feEsperaAplicados = JSON.stringify(feEsperaIds);
    var seq = feSeq;
    feEsperaAtualizar(function(){
      if (feSeq !== seq || feEscolha !== c.id) return;
      if (JSON.stringify(feEsperaIds) === feEsperaAplicados) return;
      var q2 = feConsultaDe(c); feAplicar(c.id, q2 ? q2.q : null, q2 ? q2.ou : null, c.status || null); feEsperaAplicados = JSON.stringify(feEsperaIds);
    }, true);
    fePintar();
  }
  // o texto de cada botão só é reescrito quando muda
  function feTexto(b, rot, n, seta){
    var sig = rot + '|' + (n > 0 ? n : '') + '|' + (seta ? 1 : 0); if (b.getAttribute('data-fe-sig') === sig) return;
    b.setAttribute('data-fe-sig', sig);
    while (b.firstChild) b.removeChild(b.firstChild);
    b.appendChild(document.createTextNode(rot));
    if (n > 0) { var i = feNo('i', String(n)); b.appendChild(document.createTextNode(' ')); b.appendChild(i); }
    if (seta) { var sp = feNo('span', '▾'); sp.className = 'fe-seta'; sp.setAttribute('aria-hidden', 'true'); b.appendChild(document.createTextNode(' ')); b.appendChild(sp); }
  }
  // o chip que acabou de ficar ativo passa da borda da fileira (quando ela rola para o lado)? rola até ele. Fileira que quebra em linhas não tem o que rolar: nada acontece
  function feVer(b){
    var f = feBarra; if (!f || !f.scrollBy || !b.getBoundingClientRect || !f.getBoundingClientRect) return;
    var c = b.getBoundingClientRect(), r = f.getBoundingClientRect(), d = 0;
    if (c.right > r.right) d = c.right - r.right + 8; else if (c.left < r.left) d = c.left - r.left - 8;
    if (!d) return;
    var calmo = false; try { calmo = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) {}
    try { f.scrollBy({ left: d, behavior: calmo ? 'auto' : 'smooth' }); } catch (e) {}
  }
  function fePintar(){
    feMarcarNl();
    if (!feBarra) return;
    var bs = feBarra.querySelectorAll('button[data-id]'), i;
    for (i = 0; i < bs.length; i++) {
      var c = null, k; for (k = 0; k < LFE.FE_CHIPS.length; k++) if (LFE.FE_CHIPS[k].id === bs[i].getAttribute('data-id')) c = LFE.FE_CHIPS[k];
      if (!c) continue;
      var on = LFE.ativoDoChip(c, feEscolha), rot = c.menu && on ? LFE.rotuloDaEscolha(feEscolha) : c.nome, ocupado = !!c.espera && on && feEsperaVoo;
      if (ocupado) rot += '…';
      if (bs[i].hasAttribute('aria-busy') !== ocupado) { if (ocupado) bs[i].setAttribute('aria-busy', 'true'); else bs[i].removeAttribute('aria-busy'); }
      var virou = bs[i].getAttribute('aria-pressed') !== String(on);
      if (virou) bs[i].setAttribute('aria-pressed', String(on));
      feTexto(bs[i], rot, (c.q || c.agora || c.faltam || c.local) && !c.semConta ? feConta[c.id] : 0, !!c.menu);
      if (virou && on) feVer(bs[i]);
    }
    fePintarMais();
  }
  // o botão «Mais ▾»: mostra o nome do filtro de dentro dele que está valendo (ou «Mais»); marcado quando há um valendo; a 2ª linha só abre com ele aberto
  function fePintarMais(){
    var m = feBarra && feBarra.querySelector('button[data-fe-mais]'); if (!m) return;
    var secs = feBarra.querySelectorAll('button[data-fe-sec]'), ativo = null, rot = 'Mais', j; for (j = 0; j < secs.length; j++) if (secs[j].getAttribute('aria-pressed') === 'true') ativo = secs[j];
    if (ativo) { var cid = ativo.getAttribute('data-id'), k, c = null; for (k = 0; k < LFE.FE_CHIPS.length; k++) if (LFE.FE_CHIPS[k].id === cid) c = LFE.FE_CHIPS[k]; rot = c && c.menu ? LFE.rotuloDaEscolha(feEscolha) : (c ? c.nome : 'Mais'); }
    // a conta de «Faltam dados» aparece no botão (o aviso que a atendente mais precisa não pode ficar escondido atrás dele): quando ele é o filtro valendo, ou quando nenhum de dentro vale
    var nFalta = (!ativo || ativo.getAttribute('data-id') === 'falta') && feConta.falta > 0 ? feConta.falta : 0;
    feTexto(m, rot, nFalta, true);
    m.title = 'Mais filtros: Faltam dados' + (feConta.falta > 0 ? ' (' + feConta.falta + ')' : '') + ', Etapas e Arquivadas';
    m.setAttribute('aria-pressed', String(!!ativo)); m.setAttribute('aria-expanded', String(feMaisAberto));
    if (feBarra.hasAttribute('data-fe-aberto') !== feMaisAberto) { if (feMaisAberto) feBarra.setAttribute('data-fe-aberto', ''); else feBarra.removeAttribute('data-fe-aberto'); }
  }
  function feFecharMenu(){
    if (!feMenu) return;
    feTira(feMenu); feMenu = null;
    document.removeEventListener('mousedown', feAoClicar, true); document.removeEventListener('keydown', feAoTeclar, true);
  }
  function feAoClicar(e){ if (feMenu && !feMenu.contains(e.target) && !(e.target.closest && e.target.closest('[data-fe-barra]'))) feFecharMenu(); }
  function feAoTeclar(e){ if (e.key === 'Escape') feFecharMenu(); }
  // o menu é desenhado UMA vez; as contagens que voltam (até 24, uma a uma) só trocam o número, a marca de «zero» e o aria-pressed de cada item: nunca recria botão (recriar com o menu aberto perdia o clique e o foco)
  function feMenuPintar(){
    if (!feMenu) return;
    if (!feMenu.firstChild) {
      LFE.FE_GRUPOS.forEach(function(g){
        feMenu.appendChild(feNo('h4', g.titulo));
        g.valores.forEach(function(v){
          var b = feNo('button'); b.type = 'button'; b.setAttribute('role', 'menuitem'); b.setAttribute('data-chave', g.campo + ':' + v);
          b.appendChild(feNo('span', LFE.rotuloDoValor(g.campo, v))); b.appendChild(feNo('i', '')); feMenu.appendChild(b);
        });
      });
    }
    var bs = feMenu.querySelectorAll('button[data-chave]'), i, b2, ch, n, t, ie;
    for (i = 0; i < bs.length; i++) {
      b2 = bs[i]; ch = b2.getAttribute('data-chave'); n = feConta[ch]; t = String(feEscolha === ch);
      if (b2.getAttribute('aria-pressed') !== t) b2.setAttribute('aria-pressed', t);
      if ((n === 0) !== b2.hasAttribute('data-zero')) { if (n === 0) b2.setAttribute('data-zero', ''); else b2.removeAttribute('data-zero'); }
      ie = b2.querySelector('i'); t = n > 0 ? String(n) : '';
      if (ie && ie.textContent !== t) ie.textContent = t;
    }
  }
  function feAbrirMenu(botao){
    feFecharMenu();
    feMenu = feNo('div'); feMenu.setAttribute('data-fe-menu', ''); feMenu.setAttribute('role', 'menu');
    feMenu.addEventListener('click', function(e){
      var b = e.target.closest && e.target.closest('button[data-chave]'); if (!b) return;
      var ch = b.getAttribute('data-chave'), i = ch.indexOf(':');
      feAplicar(ch, [[ch.slice(0, i), [ch.slice(i + 1)]]]);
    });
    feMenuPintar(); feContarMenu();
    var r = botao.getBoundingClientRect(), larg = window.innerWidth || 1024;
    feMenu.style.left = Math.max(8, Math.min(r.left, larg - 250)) + 'px'; feMenu.style.top = (r.bottom + 6) + 'px';
    document.body.appendChild(feMenu);
    var primeiro = feMenu.querySelector('button'); if (primeiro && primeiro.focus) primeiro.focus();
    document.addEventListener('mousedown', feAoClicar, true); document.addEventListener('keydown', feAoTeclar, true);
  }
  // monta a fileira ANTES de «Todas» (se houver) ou da lista; só refaz quando ela sai da tela ou muda de pai. Nunca a cada passada
  function feMontar(){
    var lista = document.querySelector('.conversations-list-wrap .conversations-list'); if (!lista || !lista.parentNode) return;
    var pai = lista.parentNode, f = feBarra;
    if (f && f.isConnected && f.parentNode === pai) return;
    feTira(f);
    f = feNo('div'); f.setAttribute('data-fe-barra', ''); f.setAttribute('role', 'toolbar'); f.setAttribute('aria-label', 'Filtrar conversas');
    var primeiraSec = null;
    LFE.FE_CHIPS.forEach(function(c){
      if (c.sec && !primeiraSec) {
        // «Mais ▾»: os filtros de uso menos frequente ficam atrás dele, para a fileira caber sem rolar de lado (o nome do filtro escolhido aparece no botão)
        primeiraSec = feNo('button'); primeiraSec.type = 'button'; primeiraSec.setAttribute('data-fe-mais', ''); primeiraSec.setAttribute('aria-haspopup', 'true');
        primeiraSec.title = 'Mais filtros: Faltam dados, Etapas e Arquivadas'; f.appendChild(primeiraSec);
      }
      var b = feNo('button'); b.type = 'button'; b.setAttribute('data-id', c.id); if (c.dica) b.title = c.dica; if (c.sec) b.setAttribute('data-fe-sec', ''); f.appendChild(b);
    });
    f.setAttribute('data-fe-grupos', '');
    f.addEventListener('click', function(e){
      var m = e.target.closest && e.target.closest('button[data-fe-mais]');
      if (m) { e.stopPropagation(); feMaisAberto = !feMaisAberto; if (!feMaisAberto) feFecharMenu(); fePintar(); return; }
      var b = e.target.closest && e.target.closest('button[data-id]'); if (!b) return;
      var c = null, k; for (k = 0; k < LFE.FE_CHIPS.length; k++) if (LFE.FE_CHIPS[k].id === b.getAttribute('data-id')) c = LFE.FE_CHIPS[k];
      if (!c) return;
      if (c.menu) { e.stopPropagation(); if (feMenu) feFecharMenu(); else feAbrirMenu(b); return; }
      if (c.sec && !c.menu) { feMaisAberto = false; fePintar(); } // escolheu um filtro de dentro do «Mais»: a 2ª linha fecha e o nome dele passa a aparecer no botão
      if (c.local) { feAplicarLocal(c.id); return; }
      if (c.espera) { feAplicarEspera(c); return; }
      var cq = feConsultaDe(c);
      if (c.faltam && !cq) { mostrarAviso('Ainda carregando os campos do CRM. Tente de novo em instantes.'); return; }
      feAplicar(c.id, cq ? cq.q : null, cq ? cq.ou : null, c.status || null);
    });
    var todas = pai.querySelector(':scope > [data-dd-filtros]');
    pai.insertBefore(f, todas || lista); feBarra = f; fePintar();
  }
  // o filtro foi limpo por outro caminho (o botão do próprio Chatwoot): a fileira volta para «Tudo»
  function feSincronizar(){
    if (feEscolha === 'tudo' || feEscolha === 'nl') return; // «Não lidas» não usa o filtro nativo: a lista sem filtro não a desfaz
    var s = loja(), g = s && s.getters, ap = g && (g.getAppliedConversationFiltersV2 || g.getAppliedConversationFilters);
    if (Array.isArray(ap) && !ap.length) { feEscolha = 'tudo'; fePintar(); }
  }
  function limparFiltros(){
    // voltou para «Atual»: o filtro que um chip ligou fica na lista do Chatwoot (sem a fileira ninguém consegue tirar); sai junto
    if (feEscolha !== 'tudo' && feEscolha !== 'nl') { try { var s = loja(); if (s) feLimparNativo(s); } catch (e) {} }
    feEscolha = 'tudo'; feMaisAberto = false; feMarcarNl(); document.title = LFE.tituloComN(document.title, 0);
    feFecharMenu(); feTira(feBarra); feBarra = null; feConta = {}; feContaEm = 0; feMenuEm = 0; fePedindo = 0; feDefsProx = 0; feUltimoN = null; feEsperaIds = []; feEsperaEm = 0; feSeq++; feEsperaGer++; feEsperaFila = []; feEsperaVoo = false; feEsperaParcial = false; feEsperaAplicados = '';
    var bs = document.querySelectorAll('[data-fe-barra]'); for (var i = 0; i < bs.length; i++) feTira(bs[i]);
  }
  function atualizarFiltrosEtapa(){
    if (!visualWap()) { if (feAtivo) { feAtivo = false; limparFiltros(); } return; }
    feAtivo = true;
    try { feMontar(); } catch (e) {}
    try { feSincronizar(); } catch (e) {}
    try { feContarChips(); } catch (e) {}
    try { feNaoLidas(); } catch (e) {}
  }
`;

/** O que entra no `menu.js` no lugar de `__FILTROS__`: as funções puras (`LFE`) e a cola com o DOM. */
export const logicaFiltrosJs = () => `var LFE = (function(){${LOGICA_FILTROS_JS}})();${GLUE_FILTROS_JS}`;
