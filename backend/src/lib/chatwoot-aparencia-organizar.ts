/**
 * Aparência «WhatsApp Web» — RODAPÉ DA LISTA «Período | Copiar lista» (aprovado pelo João em 11/12/2026: rodapé Período/Copiar).
 *
 * No fim da lista, o rodapé `.dd-org-pe`: «Período» à esquerda (qualquer data, hoje, última semana, último mês, últimos 3 meses, último ano, escolher datas; o menu abre para cima) e
 * «Copiar lista» à direita (copia o relatório da lista visível para colar no grupo: sem a caixa de Treinamento e sem pessoa repetida). No celular o rodapé sobe o que a barra fixa de baixo do Chatwoot cobre.
 * A fileira de filtros em UMA linha e o botão «Todos ▾» NÃO são daqui: são do módulo `chatwoot-aparencia-linha` (este módulo só LÊ as abas nativas para dizer «Minhas», «Não atribuídas» no relatório).
 *
 * O PERÍODO é um filtro por data de chegada (`created_at`) somado ao filtro que já está na lista, pela loja do Chatwoot (o mesmo caminho do filtro nativo). O que vai pela API (`/conversations/filter`,
 * lista e relatório) passa por `paraApi`, que põe `values` SEMPRE em array. Trocar de chip («Tudo», «Agendados»…) tira a data do filtro: ela é recolocada. Nada é gravado no Chatwoot além disso.
 *
 * Cuidados: nenhum elemento duplica ao reaplicar (rodapé e botões são únicos; a sobra é removida); texto de conversa só por `textContent`; o ouvinte de teclado e de clique do documento
 * só existe com o menu aberto; CSS escopado em `html[data-dd-wap][data-dd-wa]`, sem barra invertida, imagens só `data:`.
 */
import { ROTULO_DA_ETAPA } from './chatwoot-etapas-molde.js';

const J = (v: unknown): string => JSON.stringify(v);
const P = 'html[data-dd-wap][data-dd-wa]';
const ico = (corpo: string, cor: string, larg = 2) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${cor}' stroke-width='${larg}' stroke-linecap='round' stroke-linejoin='round'>${corpo}</svg>`)}")`;
const CAL = "<path d='M8 2v4'/><path d='M16 2v4'/><rect width='18' height='18' x='3' y='4' rx='2'/><path d='M3 10h18'/>";
const COPIA = "<rect width='14' height='14' x='8' y='8' rx='2'/><path d='M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'/>";
const OK = "<path d='M20 6 9 17l-5-5'/>";
const PE = `${P} .dd-org-pe`;
const POP = `${P} #dd-org-pop`;

export const CSS_ORGANIZAR = `
@keyframes ddOrgEntra{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:none}}
${PE}{order:99;flex-shrink:0;display:flex;align-items:center;justify-content:space-between;gap:8px;box-sizing:border-box;height:46px;padding:0 10px;border-top:1px solid #e9edef;background:#fff}
${PE} button{display:inline-flex;align-items:center;height:32px;padding:0 12px 0 34px;border:0;border-radius:16px;background:transparent 11px center/16px no-repeat;color:#54656f;font:inherit;font-size:13px;font-weight:500;cursor:pointer;white-space:nowrap}
${PE} button:hover{background-color:#f5f6f6}
${PE} button:focus-visible{outline:2px solid #00a884;outline-offset:1px}
${PE} .dd-org-cal{background-image:${ico(CAL, '#54656f')}}
${PE} .dd-org-cp{background-image:${ico(COPIA, '#54656f')}}
${PE} .dd-org-cp.ok{background-image:${ico(OK, '#00a884', 3)};color:#008069}
${PE} .dd-org-cal.on{background-color:#e7f8f2;color:#00664f;font-weight:600;background-image:${ico(CAL, '#00664f')}}
${PE} .dd-org-cal.on b{margin-left:6px;font-weight:400;opacity:.7;cursor:pointer}
${POP}{position:fixed;z-index:9003;box-sizing:border-box;width:252px;max-width:calc(100vw - 16px);padding:6px 0;border:1px solid #e9edef;border-radius:12px;background:#fff;box-shadow:0 2px 6px rgba(11,20,26,.06),0 12px 32px rgba(11,20,26,.16);font-family:var(--dd-wa-fonte);font-size:13.5px;color:#111b21;animation:ddOrgEntra .14s ease-out}
${POP} .t{padding:8px 16px 6px;font-size:12px;color:#667781}
${POP} button.o{display:flex;align-items:center;gap:10px;width:100%;min-height:40px;padding:0 16px;border:0;background:none;font:inherit;color:inherit;text-align:left;cursor:pointer}
${POP} button.o:hover{background:#f5f6f6}
${POP} button.o::before{content:"";flex:0 0 16px;height:16px;box-sizing:border-box;border-radius:50%;border:1.5px solid #c4ccd1}
${POP} button.o[aria-checked="true"]::before{border:5px solid #00a884}
${POP} button.o small{margin-left:auto;font-size:12px;color:#667781}
${POP} .dt{display:flex;flex-direction:column;gap:8px;padding:6px 16px 10px}
${POP} .dt div{display:flex;align-items:center;gap:8px;font-size:12.5px;color:#667781}
${POP} .dt input{flex:1;min-width:0;height:34px;box-sizing:border-box;padding:0 8px;border:1px solid #d1d7db;border-radius:8px;font:inherit;font-size:13px;color:#111b21}
${POP} .ap{height:36px;border:0;border-radius:18px;background:#008069;color:#fff;font:inherit;font-weight:600;cursor:pointer}
${POP} .ap:hover{background:#006a56}
${POP} .sep{height:1px;margin:4px 0;background:#f0f2f5}
${POP} button:focus-visible,${POP} input:focus{outline:none;box-shadow:0 0 0 3px rgba(0,168,132,.22)}
${P} #dd-org-toast{position:fixed;z-index:9004;box-sizing:border-box;max-width:260px;padding:7px 11px;border-radius:8px;background:#233138;color:#e9edef;box-shadow:0 4px 14px rgba(11,20,26,.3);font-family:var(--dd-wa-fonte);font-size:12.5px;line-height:17px;pointer-events:none;animation:ddOrgEntra .14s ease-out}
@media (prefers-reduced-motion: reduce){
${POP},${P} #dd-org-toast{animation:none}
}
`.trim();

/**
 * Funções puras do organizar (testadas com `new Function`; no navegador entram no MESMO bloco do modo, como `LORG`). Nada aqui toca o DOM nem a rede. Datas sempre pelo dia local ao meio-dia.
 *  - PER: as 7 opções do período; faixa(per, de, ate, agora): [início, fim] ou null (qualquer data); rotPer(...): o texto do botão;
 *  - ramos(aplicados): o filtro atual SEM a data, repartido nos ramos «ou» (o chip «Esperando você» tem dois); condPer(faixa, agora): as condições de data;
 *  - montar(aplicados, extras, padrao): o filtro atual sem a data + as condições extras em CADA ramo (and dentro, or entre os ramos);
 *  - paraApi(lista): o corpo da API (`values` SEMPRE em array: valor solto vira [valor], objeto da tela vira [id], vazio vira []; operadores em MAIÚSCULA, como o PR 1 manda);
 *  - filtrarRelatorio(tudo, faixa, foraInbox): sem Treinamento, só a faixa, sem pessoa repetida; relatorioTexto(cs, ctx): o texto para colar no grupo.
 */
export const LOGICA_ORGANIZAR_JS = String.raw`
  var PER = [['qualquer', 'Qualquer data'], ['hoje', 'Hoje'], ['7d', 'Última semana'], ['1m', 'Último mês'], ['3m', 'Últimos 3 meses'], ['1a', 'Último ano'], ['esc', 'Escolher datas…']];
  var ETQ = ${J(ROTULO_DA_ETAPA)}; // o nome que a pessoa lê (fonte: chatwoot-etapas-molde.ts); o valor guardado não muda
  var ORDEM = ['Novo lead', 'Sofia qualifica', 'Esperando humano', 'Agendado', 'Confirmado', 'Compareceu', 'Pós-consulta', 'Fechou', 'Resgate', 'Frio', 'Perdido'];
  function pad2(n){ return (n < 10 ? '0' : '') + n; }
  function iso(d){ return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  // o dia é o de SÃO PAULO (UTC-3 o ano todo, sem horário de verão), como no resto do CRM: à noite o relógio do aparelho/UTC já está no dia seguinte e «Hoje» não pode virar amanhã
  function diaSP(ms){ var d = new Date(Number(ms) - 10800000); return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()); }
  function dia(n, base, agora){ var d = base ? new Date(base) : deIso(diaSP(agora)); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return d; }
  function deIso(s){ var p = String(s).split('-'); return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]), 12); }
  function curta(d){ return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1); }
  // recua N meses sem estourar o dia: 31/12 menos 1 mês é 30/11 (e não 01/12); 29/02 menos 1 ano é 28/02
  function recuar(d, meses){
    var dd = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() - meses);
    var max = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); d.setDate(Math.min(dd, max)); return d;
  }
  function faixa(per, de, ate, agora){
    var h = dia(0, null, agora), d = dia(0, null, agora);
    if (per === 'hoje') return [h, h];
    if (per === '7d') return [dia(-6, null, agora), h];
    if (per === '1m') return [recuar(d, 1), h];
    if (per === '3m') return [recuar(d, 3), h];
    if (per === '1a') return [recuar(d, 12), h];
    if (per === 'esc') return [deIso(de), deIso(ate)];
    return null;
  }
  function nomeDoPer(per){ for (var i = 0; i < PER.length; i++) if (PER[i][0] === per) return PER[i][1]; return ''; }
  function rotPer(per, de, ate, agora){ var f = faixa(per, de, ate, agora); if (!f) return ''; return per === 'esc' ? curta(f[0]) + ' a ' + curta(f[1]) : nomeDoPer(per); }
  function copia(o){ var r = {}, k; for (k in o) if (Object.prototype.hasOwnProperty.call(o, k) && k !== 'query_operator') r[k] = o[k]; return r; }
  // o filtro do Chatwoot não tem parênteses: «E» pesa mais que «OU». Um chip com dois ramos («etapa OU etiqueta») vira dois ramos separados por «or»; a data (e o que mais a gente junta) entra em CADA ramo
  function ramos(ap){
    var l = Array.isArray(ap) ? ap : [], r = [[]], i;
    for (i = 0; i < l.length; i++) {
      if (l[i].attribute_key !== 'created_at') r[r.length - 1].push(copia(l[i]));
      if (String(l[i].query_operator || '').toLowerCase() === 'or') r.push([]);
    }
    return r.filter(function(x){ return x.length; });
  }
  // a mesma condição (chave, operador e valores)? Serve para nunca repetir a caixa/etiqueta/time que a gente mesmo pôs no filtro
  function igual(a, b){ return a.attribute_key === b.attribute_key && a.filter_operator === b.filter_operator && JSON.stringify(valoresEmLista(a.values)) === JSON.stringify(valoresEmLista(b.values)); }
  // o filtro atual SEM a data + as condições extras em cada ramo, com «and» dentro do ramo e «or» entre eles; o «padrao» vale quando não há filtro nenhum
  function montar(ap, extras, padrao){
    var rs = ramos(ap), out = [], i, j;
    if (!extras.length) { if (!rs.length) return []; }
    else if (!rs.length) rs = [(padrao || []).map(copia)];
    for (i = 0; i < rs.length; i++) {
      var ramo = rs[i].concat(extras.filter(function(e){ return !rs[i].some(function(x){ return igual(x, e); }); }).map(copia));
      for (j = 0; j < ramo.length; j++) { var o = ramo[j]; o.query_operator = j < ramo.length - 1 ? 'and' : (i < rs.length - 1 ? 'or' : null); out.push(o); }
    }
    return out;
  }
  // sobra só o status da tela (ou nada) depois de tirar o escopo da tela (caixa, etiqueta, time)? Então o filtro é o da própria tela e o certo é limpar. st = o status que a lista mostra (padrão «open»)
  function soEscopo(l, escopo, st){ var r = l.filter(function(c){ return !escopo.some(function(e){ return igual(e, c); }); }); return !r.length || soAbertas(r, st); }
  // a lista só com o status da tela (aberta, resolvida…) é a lista sem filtro nenhum (o que o botão «Tudo» faz): não vale a pena (nem é igual) deixar um filtro de status solto
  function soAbertas(l, st){ var v = l.length === 1 && l[0].attribute_key === 'status' ? valoresEmLista(l[0].values) : null; return !!v && v.length === 1 && String(v[0]) === (st || 'open'); }
  // o status que a lista da tela mostra (conversationFilters.status do 4.19.1): só os cinco que o Chatwoot conhece; qualquer outra coisa vale «open»
  var STATUS = { open: 'Aberta', resolved: 'Resolvida', pending: 'Pendente', snoozed: 'Adiada', all: 'Todas' };
  function statusDe(v){ var s = String(v == null ? '' : v); return Object.prototype.hasOwnProperty.call(STATUS, s) ? s : 'open'; }
  // o filtro de partida quando a lista não tem filtro nenhum: o status que a pessoa está vendo (o nativo faz o mesmo ao abrir o filtro avançado)
  function padraoDe(st){ var k = statusDe(st); return [{ attribute_key: 'status', filter_operator: 'equal_to', values: [{ id: k, name: STATUS[k] }], attribute_model: 'standard' }]; }
  // o fuso do Período é SEMPRE São Paulo (decisão 11/12): o rótulo «Hoje» e o recorte do «Copiar» contam o dia de São Paulo, então o servidor tem de contar o mesmo dia,
  // ainda que o navegador esteja em outro fuso (Manaus, Cuiabá, PC em UTC). O Chatwoot só completa o fuso do navegador onde falta «timezone», então a página 2 em diante herda este
  function fuso(){ return 'America/Sao_Paulo'; }
  // COM «timezone» o servidor compara a meia-noite LOCAL (date_filter_helper.rb): «depois do dia X» vira «a partir da meia-noite de X+1» e «antes do dia Y» vira «antes da meia-noite de Y».
  // Sem ele compararia o dia em UTC e sumiria quem chegou das 21h às 23h59 de São Paulo. O fuso é o mesmo que o filtro nativo põe (é ele que monta a página 2 em diante), então as páginas concordam
  function condPer(f, agora, tz){
    if (!f) return [];
    var z = tz || fuso();
    var l = [{ attribute_key: 'created_at', filter_operator: 'is_greater_than', values: iso(dia(-1, f[0], agora)), attribute_model: 'standard', timezone: z, query_operator: 'and' }];
    if (iso(f[1]) < iso(dia(0, null, agora))) l.push({ attribute_key: 'created_at', filter_operator: 'is_less_than', values: iso(dia(1, f[1], agora)), attribute_model: 'standard', timezone: z, query_operator: 'and' });
    return l;
  }
  function valoresEmLista(v){
    if (Array.isArray(v)) return v.map(function(y){ return y && typeof y === 'object' ? y.id : y; });
    if (v && typeof v === 'object') return [v.id];
    if (v === undefined || v === null || v === '') return [];
    return [v];
  }
  // «timezone» (só nas condições de data) segue até a API: sem ele a data seria comparada em UTC
  function paraApi(l){
    return l.map(function(x, i){
      var o = { attribute_key: x.attribute_key, filter_operator: x.filter_operator, values: valoresEmLista(x.values), query_operator: i === l.length - 1 ? null : String(x.query_operator || 'and').toUpperCase() };
      if (x.attribute_model) o.attribute_model = x.attribute_model;
      if (x.custom_attribute_type) o.custom_attribute_type = x.custom_attribute_type;
      if (x.timezone) o.timezone = x.timezone;
      return o;
    });
  }
  // lê as páginas da consulta de filtro (25 por página) até acabar ou até o teto de páginas (1.000 conversas com 40). buscar(p) devolve uma promessa de { payload, meta: { all_count } }.
  // Resposta: { tudo, total (0 = o servidor não disse), cortado (parou no teto com conversa sobrando) }. NUNCA corta calado: quem chama escreve «N de TOTAL» no texto e avisa na tela
  function lerPaginas(buscar, maxPag){
    var tudo = [], total = 0;
    function pagina(p){
      return buscar(p).then(function(r){
        var lote = r && Array.isArray(r.payload) ? r.payload : []; for (var i = 0; i < lote.length; i++) tudo.push(lote[i]);
        var t = Number(r && r.meta && r.meta.all_count); if (t > 0) total = t;
        if (!lote.length) return { tudo: tudo, total: total, cortado: false };
        if (total && tudo.length >= total) return { tudo: tudo, total: total, cortado: false }; // sem total na resposta só uma página vazia encerra: página «curta» não prova que acabou
        if (p >= maxPag) return { tudo: tudo, total: total, cortado: true };
        return pagina(p + 1);
      });
    }
    return pagina(1);
  }
  function ca(c){ return c.custom_attributes || {}; }
  function pessoa(c){ return String((c.meta && c.meta.sender && c.meta.sender.id) || 'c' + c.id); }
  function filtrarRelatorio(tudo, f, fora){
    var vistos = {}, r = [];
    for (var i = 0; i < tudo.length; i++) {
      var c = tudo[i];
      if (fora.indexOf(c.inbox_id) >= 0) continue;
      if (f) { var d = diaSP(c.created_at * 1000); if (d < iso(f[0]) || d > iso(f[1])) continue; }
      var k = pessoa(c); if (vistos[k]) continue; vistos[k] = 1; r.push(c);
    }
    return r;
  }
  function relatorioTexto(cs, ctx){
    var f = ctx.faixa, aba = ctx.aba || '', L = [];
    L.push('*' + ctx.nome + (aba && aba.indexOf('Todos') !== 0 ? ' · ' + aba.replace(/\s*\d+$/, '').toLowerCase() : '') + (f ? ' · ' + (ctx.per === 'esc' ? '' : ctx.rotulo.toLowerCase() + ' ') + '(' + curta(f[0]) + (iso(f[0]) !== iso(f[1]) ? ' a ' + curta(f[1]) : '') + ')' : '') + '*');
    L.push(cs.length + ' ' + (cs.length === 1 ? 'conversa' : 'conversas'));
    if (ctx.cortado) L.push('⚠ Lista incompleta: só ' + ctx.lidas + (ctx.total ? ' de ' + ctx.total : '') + ' conversas foram lidas' + (ctx.total ? '' : ' (o total não veio)') + '. Escolha um período menor para ver todas.');
    if (cs.length) {
      var et = {}, i, k; for (i = 0; i < cs.length; i++) { k = String(ca(cs[i]).etapa || 'Novo lead'); et[k] = (et[k] || 0) + 1; }
      var ks = ORDEM.slice(), extra = Object.keys(et); for (i = 0; i < extra.length; i++) if (ks.indexOf(extra[i]) < 0) ks.push(extra[i]);
      ks = ks.filter(function(x){ return et[x]; });
      if (ks.length > 1) { L.push('', '*Por etapa*'); ks.forEach(function(x){ L.push('• ' + (ETQ[x] || x) + ': ' + et[x]); }); }
      if (cs.length <= 40) {
        L.push('', '*Lista*');
        cs.forEach(function(c){
          var a = ca(c), cons = a.data_consulta ? 'consulta ' + curta(deIso(String(a.data_consulta).slice(0, 10))) + (a.hora_consulta ? ' ' + a.hora_consulta : '') : '';
          L.push('• ' + [String((c.meta && c.meta.sender && c.meta.sender.name) || 'Sem nome').trim(), ETQ[a.etapa] || a.etapa || '', cons].filter(Boolean).join(' · '));
        });
      }
    }
    return L.join('\n');
  }
  return { PER: PER, STATUS: STATUS, statusDe: statusDe, padraoDe: padraoDe, fuso: fuso, lerPaginas: lerPaginas, faixa: faixa, rotPer: rotPer, nomeDoPer: nomeDoPer, ramos: ramos, montar: montar, soAbertas: soAbertas, soEscopo: soEscopo, igual: igual, condPer: condPer, paraApi: paraApi, filtrarRelatorio: filtrarRelatorio, relatorioTexto: relatorioTexto, iso: iso, diaSP: diaSP, dia: dia, curta: curta };
`;

/**
 * A cola com o DOM. Entra no MESMO bloco do modo, por isso usa `loja()` e `cwApi()`. A única escrita é o filtro nativo da loja (a tela da lista); o relatório e a lista só consultam (POST de filtro).
 */
export const GLUE_ORGANIZAR_JS = String.raw`
  var orgSig = '', orgTudo = 0, orgOuv = false, orgPer = 'qualquer', orgDe = '', orgAte = '', orgPop = null, orgCal = null, orgCp = null, orgToastEl = null, orgToastT = 0, orgAplicando = 0, orgPendente = 0, orgPeEl = null, orgPopOuv = false, orgRasc = false, orgSeq = 0;
  function orgNo(tag, cls, txt){ var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function orgTira(e){ if (e && e.parentNode) e.parentNode.removeChild(e); }
  function orgDatas(){ if (!orgDe) { orgDe = LORG.iso(LORG.dia(-30, null, Date.now())); orgAte = LORG.iso(LORG.dia(0, null, Date.now())); } }
  function orgFaixa(){ orgDatas(); return LORG.faixa(orgPer, orgDe, orgAte, Date.now()); }
  // o status que a lista da tela mostra («Abertas», «Resolvidas»…): vem de conversationFilters.status da loja (o mesmo que o nativo usa no ChatList.vue); sem ele, a loja guarda o último escolhido; sem nenhum, «open»
  function orgStatus(){
    var s = loja(), g = s && s.getters, f = g && g.getChatListFilters, v = f && typeof f === 'object' ? f.status : '';
    return LORG.statusDe(v || (g && g.getChatStatusFilter) || 'open');
  }
  // o Chatwoot 4.19.1 entrega o getter V2 em camelCase (attributeKey, filterOperator…): lê o filtro CRU (snake_case, o que a loja guardou) e, na falta dele, o V2 com as chaves trazidas de volta para snake_case
  function orgSnake(o){ var r = {}, k; for (k in o) if (Object.prototype.hasOwnProperty.call(o, k)) r[k.replace(/[A-Z]/g, function(m){ return '_' + m.toLowerCase(); })] = o[k]; return r; }
  function orgAplicados(){
    var s = loja(), g = s && s.getters, a = g && (Array.isArray(g.getAppliedConversationFilters) ? g.getAppliedConversationFilters : g.getAppliedConversationFiltersV2);
    return Array.isArray(a) ? a.map(function(x){ return x && typeof x === 'object' ? orgSnake(x) : x; }) : [];
  }
  // a tela em que a lista está (caixa, etiqueta, time, PASTA): o filtro por data tem de carregar isso junto, senão a lista passa a mostrar as conversas de TODAS as caixas.
  // A rota de pasta (/custom_view/:id) NÃO grava a pasta em appliedFilters nem a caixa em conversationFilters: a pasta ativa vem de customViews/getActiveConversationFolder (query.payload)
  function orgEscopo(){
    var s = loja(), g = s && s.getters, f = (g && g.getChatListFilters) || {}, c = [], pasta = g && g['customViews/getActiveConversationFolder'], pl = null, pq = null, pid = 0, ok = !f.conversationType;
    if (typeof f !== 'object') f = {};
    if (f.inboxId) c.push({ attribute_key: 'inbox_id', filter_operator: 'equal_to', values: [f.inboxId], attribute_model: 'standard', query_operator: 'and' });
    if (f.teamId) c.push({ attribute_key: 'team_id', filter_operator: 'equal_to', values: [f.teamId], attribute_model: 'standard', query_operator: 'and' });
    if (Array.isArray(f.labels) && f.labels.length) c.push({ attribute_key: 'labels', filter_operator: 'equal_to', values: f.labels.slice(), attribute_model: 'standard', query_operator: 'and' });
    if (pasta && typeof pasta === 'object') {
      pid = pasta.id || 'x'; var q = pasta.query && pasta.query.payload;
      if (Array.isArray(q) && q.length) { pl = q.map(function(x){ return x && typeof x === 'object' ? orgSnake(x) : x; }).filter(function(x){ return x && x.attribute_key; }); pq = pasta.query; if (!pl.length) { pl = null; ok = false; } }
      else ok = false; // pasta ativa e a consulta não pôde ser lida: sem Período nem Copiar (listaria fora da pasta)
    }
    return { ok: ok, conds: c, pasta: pl, pastaQuery: pq, sig: JSON.stringify([f.inboxId || 0, f.teamId || 0, f.labels || [], f.conversationType || '', pid]) }; // menções, participando…: não dá para dizer isso no filtro: sem Período ali
  }
  function orgAbas(){ return document.querySelectorAll('.conversations-list-wrap > div.h-10 li > a'); }
  function orgAbaAtiva(){ var as = orgAbas(); for (var i = 0; i < as.length; i++) if (/after:opacity-100/.test(String(as[i].className))) return as[i]; return null; }
  // volta a lista a «sem filtro» e BUSCA de novo. A ação da loja «clearConversationFilters» só tira o filtro (não busca), então: 1) o «Tudo» do funil, 2) o «Limpar filtros» nativo do Chatwoot,
  // 3) sem nenhum dos dois na tela (a barra do funil já saiu nesta passada), o que o botão nativo faz (ChatList.resetAndFetchData): zera a página, esvazia, limpa e busca com o filtro básico (status, caixa…) que a loja já guarda
  function orgLimparLista(s, pastaQuery){
    var t = document.querySelector('[data-fe-barra] button[data-id="tudo"]'); if (t) { t.click(); return; }
    var n = document.querySelector('.conversations-list-wrap button[aria-label="Limpar filtros"]'); if (n) { n.click(); return; }
    s.dispatch('conversationPage/reset'); s.dispatch('emptyAllConversations'); s.dispatch('clearConversationFilters');
    if (pastaQuery) { s.dispatch('fetchFilteredConversations', { queryData: pastaQuery, page: 1 }); return; } // numa pasta, «limpar» é voltar à busca da própria pasta (o que o nativo faz), não a todas as conversas
    s.dispatch('updateChatListFilters', { page: 1 }); s.dispatch('fetchAllConversations');
  }
  function orgAplicar(){
    var s = loja(); if (!s) return;
    var esc = orgEscopo(), ap = orgAplicados(); if (!ap.length && esc.pasta) ap = esc.pasta; // na pasta a consulta dela é o filtro de partida
    var l = LORG.montar(ap, esc.conds.concat(LORG.condPer(orgFaixa(), Date.now())), LORG.padraoDe(orgStatus()));
    orgAplicando = Date.now(); orgSeq++; orgSig = esc.sig;
    if (!l.length || LORG.soEscopo(l, esc.conds.concat(esc.pasta || []), orgStatus())) {
      orgLimparLista(s, esc.pastaQuery); orgPintar(); return;
    }
    s.dispatch('setConversationFilters', JSON.parse(JSON.stringify(l)));
    s.dispatch('conversationPage/reset'); s.dispatch('emptyAllConversations');
    s.dispatch('fetchFilteredConversations', { queryData: { payload: LORG.paraApi(l) }, page: 1 });
    orgPintar();
  }
  // o chip (Tudo, Agendados…) trocou o filtro e tirou a data: põe a data de volta (uma vez, sem brigar com a própria aplicação)
  function orgChecarData(){
    if (orgPer === 'qualquer') { if (orgOuv) { orgOuv = false; document.removeEventListener('click', orgCliqueDoc, true); } return; }
    if (!orgOuv) { orgOuv = true; document.addEventListener('click', orgCliqueDoc, true); }
    // trocou de caixa, etiqueta ou time: o Chatwoot limpa o filtro e busca a lista nova. O Período não vale mais para esta tela: volta a «Período», sem reaplicar nada
    var esc = orgEscopo(); if (!esc.ok || esc.sig !== orgSig) { orgPeriodoZero(); return; }
    if (orgPendente || Date.now() - orgAplicando < 400) return;
    var s = loja(), g = s && s.getters; if (!g) return;
    if (g.getChatListLoadingStatus) return; // a lista ainda está buscando (o chip acabou de pedir): espera acabar, para nunca haver duas buscas no ar
    var ap = orgAplicados(); for (var i = 0; i < ap.length; i++) if (ap[i].attribute_key === 'created_at') return;
    var seq = orgSeq;
    orgPendente = setTimeout(function(){ orgPendente = 0; if (orgPer !== 'qualquer' && seq === orgSeq) orgAplicar(); }, 60); // outro pedido saiu no meio: este está velho, não sai
  }
  function orgPeriodoZero(){ orgPer = 'qualquer'; orgRasc = false; orgSeq++; if (orgPendente) { clearTimeout(orgPendente); orgPendente = 0; } orgPintar(); }
  // o botão nativo «Limpar filtros» zera o Período (o Chatwoot limpou e buscou). O «Tudo» do funil NÃO: ele clica o nativo por dentro (marcado em orgTudo) e o Período é recolocado
  function orgCliqueDoc(e){
    var t = e.target && e.target.closest ? e.target.closest('[data-fe-barra] button[data-id="tudo"], .conversations-list-wrap button[aria-label="Limpar filtros"]') : null; if (!t) return;
    if (t.getAttribute('data-id') === 'tudo') { orgTudo = Date.now(); return; }
    if (Date.now() - orgTudo < 1500 || Date.now() - orgAplicando < 600) return;
    orgPeriodoZero();
  }
  // ── relatório da lista que está na tela (copiar) ──
  function orgTreino(){ var s = loja(), l = s && s.getters && s.getters['inboxes/getInboxes'], r = []; if (Array.isArray(l)) for (var i = 0; i < l.length; i++) if (/treinamento/i.test(l[i].name || '')) r.push(l[i].id); return r; }
  function orgChipAtivo(){ var b = document.querySelector('[data-fe-barra] button[aria-pressed="true"]:not([data-id="tudo"])'); return b ? String(b.textContent || '').replace(/[▾\d]+/g, '').trim() : ''; }
  function orgRelatorio(){
    var esc = orgEscopo(), ap = orgAplicados(), f = orgFaixa(), per = LORG.condPer(f, Date.now()), aba = orgAbaAtiva(), abaTxt = aba ? String(aba.firstChild && aba.firstChild.textContent || '').trim() : 'Todos';
    var s = loja(), eu = s && s.getters && s.getters.getCurrentUser && s.getters.getCurrentUser.id, extras = esc.conds.concat(per);
    if (!ap.length && esc.pasta) ap = esc.pasta; // na pasta a consulta dela é o filtro de partida
    if (abaTxt.indexOf('Minhas') === 0 && eu) extras.push({ attribute_key: 'assignee_id', filter_operator: 'equal_to', values: [eu] });
    if (abaTxt.indexOf('Não atribu') === 0) extras.push({ attribute_key: 'assignee_id', filter_operator: 'is_not_present', values: [] });
    var st = orgStatus(), base = LORG.ramos(ap), api = LORG.paraApi(LORG.montar(ap, extras, LORG.padraoDe(st)));
    if (!api.length) api = LORG.paraApi(LORG.padraoDe(st)); // lista sem filtro nenhum: o status que a pessoa está vendo (resolvidas continuam resolvidas)
    // até 40 páginas de 25 (1.000 conversas); se passar disso o relatório diz «N de TOTAL» e a tela avisa (nunca corta calado)
    return LORG.lerPaginas(function(p){ return cwApi('POST', 'conversations/filter?page=' + p, { payload: api }); }, 40).then(function(lida){
      var cs = LORG.filtrarRelatorio(lida.tudo, f, orgTreino());
      var nome = orgChipAtivo() || (base.length || per.length ? 'Conversas' : st === 'open' ? 'Conversas abertas' : st === 'all' ? 'Conversas' : 'Conversas ' + (LORG.STATUS[st] || '').toLowerCase() + 's');
      return { txt: LORG.relatorioTexto(cs, { nome: nome, aba: abaTxt, faixa: f, per: orgPer, rotulo: LORG.rotPer(orgPer, orgDe, orgAte, Date.now()), cortado: lida.cortado, lidas: lida.tudo.length, total: lida.total }), n: cs.length, cortado: lida.cortado, lidas: lida.tudo.length, total: lida.total };
    });
  }
  function orgToast(alvo, t, ms){
    if (orgToastT) clearTimeout(orgToastT); orgTira(orgToastEl);
    orgToastEl = orgNo('div', '', t); orgToastEl.id = 'dd-org-toast'; orgToastEl.setAttribute('role', 'status'); document.body.appendChild(orgToastEl);
    var r = alvo.getBoundingClientRect(), h = orgToastEl.offsetHeight || 0, w = orgToastEl.offsetWidth || 0, vh = window.innerHeight || 768, vw = window.innerWidth || 1024;
    orgToastEl.style.top = Math.round(r.bottom + 8 + h > vh - 8 ? r.top - 8 - h : r.bottom + 8) + 'px';
    orgToastEl.style.left = Math.round(Math.max(8, Math.min(r.left + r.width / 2 - w / 2, vw - w - 8))) + 'px';
    orgToastT = setTimeout(function(){ orgTira(orgToastEl); orgToastEl = null; }, ms || 2600);
  }
  function orgCopiar(b){
    if (b.getAttribute('aria-busy') === 'true') return; b.setAttribute('aria-busy', 'true');
    orgRelatorio().then(function(r){
      return navigator.clipboard.writeText(r.txt).then(function(){
        b.className += ' ok';
        orgToast(b, r.cortado ? 'Copiado, mas a lista está INCOMPLETA: só ' + r.lidas + (r.total ? ' de ' + r.total : '') + ' conversas foram lidas. Escolha um período menor.' : 'Copiado: ' + r.n + ' ' + (r.n === 1 ? 'conversa' : 'conversas') + '. É só colar no grupo.', r.cortado ? 8000 : 2600);
        setTimeout(function(){ b.className = String(b.className).replace(/\s*\bok\b/, ''); }, 2000);
      });
    }).then(function(){ b.removeAttribute('aria-busy'); }, function(){ orgToast(b, 'Não deu para copiar agora. Tente de novo.'); b.removeAttribute('aria-busy'); });
  }
  // ── os menus (só escutam o documento enquanto abertos) ──
  function orgFecharPop(){
    orgTira(orgPop); orgPop = null;
    if (orgPopOuv) { document.removeEventListener('mousedown', orgFora, true); document.removeEventListener('keydown', orgTecla, true); orgPopOuv = false; }
  }
  // fechar sem escolher descarta o rascunho de datas: o período e o rótulo ficam como estavam
  function orgDescartar(){ orgRasc = false; orgFecharPop(); }
  function orgFora(e){ if (orgPop && !orgPop.contains(e.target) && !(e.target.closest && e.target.closest('.dd-org-cal'))) orgDescartar(); }
  function orgTecla(e){ if (orgPop && e.key === 'Escape') orgDescartar(); }
  function orgPosicionar(b, abrirAcima){
    var r = b.getBoundingClientRect(), h = orgPop.offsetHeight || 0, w = orgPop.offsetWidth || 252, vh = window.innerHeight || 768, vw = window.innerWidth || 1024;
    orgPop.style.top = Math.round(abrirAcima && r.top - 8 - h >= 8 ? r.top - 8 - h : (r.bottom + 8 + h > vh - 8 ? Math.max(8, r.top - 8 - h) : r.bottom + 8)) + 'px';
    orgPop.style.left = Math.round(Math.max(8, Math.min(r.left, vw - w - 8))) + 'px';
  }
  function orgAbrirPop(b, rotulo){
    orgFecharPop();
    orgPop = orgNo('div'); orgPop.id = 'dd-org-pop'; orgPop.setAttribute('role', 'dialog'); orgPop.setAttribute('aria-label', rotulo);
    document.addEventListener('mousedown', orgFora, true); document.addEventListener('keydown', orgTecla, true); orgPopOuv = true;
  }
  function orgAbrirPeriodo(b){
    if (orgPop) { orgDescartar(); return; }
    orgAbrirPop(b, 'Período'); orgDatas();
    orgPop.appendChild(orgNo('div', 't', 'Conversas que chegaram em'));
    LORG.PER.forEach(function(p, i){
      var k = p[0];
      if (i === 1 || i === 6) orgPop.appendChild(orgNo('div', 'sep'));
      var o = orgNo('button', 'o', p[1]); o.type = 'button'; o.setAttribute('role', 'menuitemradio'); o.setAttribute('aria-checked', String(orgPer === k || (k === 'esc' && orgRasc)));
      var f = k === 'qualquer' ? null : LORG.faixa(k, orgDe, orgAte, Date.now());
      if (f && k !== 'esc' && k !== 'hoje') o.appendChild(orgNo('small', '', LORG.curta(f[0]) + ' a hoje'));
      o.addEventListener('click', function(){ if (k === 'esc') { orgFecharPop(); orgRasc = true; orgAbrirPeriodo(b); return; } orgRasc = false; orgPer = k; orgFecharPop(); orgAplicar(); }); // «Escolher datas…» só abre o formulário: nada muda até «Aplicar»
      orgPop.appendChild(o);
    });
    if (orgPer === 'esc' || orgRasc) {
      var dt = orgNo('div', 'dt'), ln = orgNo('div'), i1 = orgNo('input'), i2 = orgNo('input'), hoje = LORG.iso(LORG.dia(0, null, Date.now()));
      i1.type = 'date'; i1.setAttribute('value', orgDe); i1.max = hoje; i1.setAttribute('aria-label', 'De');
      i2.type = 'date'; i2.setAttribute('value', orgAte); i2.max = hoje; i2.setAttribute('aria-label', 'Até');
      ln.appendChild(i1); ln.appendChild(orgNo('span', '', 'até')); ln.appendChild(i2);
      var ap = orgNo('button', 'ap', 'Aplicar'); ap.type = 'button';
      ap.addEventListener('click', function(){
        var a = String(i1.value), z = String(i2.value);
        if (!a || !z || a > z) { i1.focus(); return; }
        orgDe = a; orgAte = z; orgPer = 'esc'; orgRasc = false; orgFecharPop(); orgAplicar();
      });
      dt.appendChild(ln); dt.appendChild(ap); orgPop.appendChild(dt);
    }
    document.body.appendChild(orgPop); orgPosicionar(b, true);
    var f1 = orgPop.querySelector('[aria-checked="true"]') || orgPop.querySelector('button'); if (f1 && f1.focus) f1.focus();
  }
  function orgPintar(){
    if (orgCal) {
      var on = orgPer !== 'qualquer', rot = on ? LORG.rotPer(orgPer, orgDe, orgAte, Date.now()) : 'Período', sig = on ? rot : '';
      if (orgCal.getAttribute('data-sig') !== sig + '|' + on) {
        orgCal.setAttribute('data-sig', sig + '|' + on);
        orgCal.className = 'dd-org-cal' + (on ? ' on' : ''); while (orgCal.firstChild) orgCal.removeChild(orgCal.firstChild);
        orgCal.appendChild(document.createTextNode(rot));
        if (on) { var x = orgNo('b', '', '×'); x.title = 'Tirar o período'; x.addEventListener('click', function(e){ e.stopPropagation(); orgPer = 'qualquer'; orgAplicar(); }); orgCal.appendChild(x); }
        var dica = on ? 'Período: ' + rot : 'Filtrar por período (quando chegaram)'; orgCal.title = dica; orgCal.setAttribute('aria-label', dica);
      }
    }
  }
  function orgNovoBotao(cls, fn){ var b = orgNo('button', cls); b.type = 'button'; b.addEventListener('click', function(e){ e.stopPropagation(); fn(b); }); return b; }
  // o rodapé sobe o que uma barra fixa de baixo (o menu do celular) cobre; no computador a margem é 0
  function orgMargemDoRodape(pe, wl){
    var mb = 0, wr = wl.getBoundingClientRect(), ns = document.querySelectorAll('nav');
    for (var i = 0; i < ns.length; i++) {
      var q = ns[i].getBoundingClientRect();
      if (q.height && getComputedStyle(ns[i]).position === 'fixed' && q.top < wr.bottom && q.bottom >= (window.innerHeight || 0) - 2 && q.left < wr.right && q.right > wr.left) mb = Math.max(mb, Math.round(wr.bottom - q.top));
    }
    var v = mb ? mb + 'px' : ''; if (pe.style.marginBottom !== v) pe.style.marginBottom = v;
  }
  function orgMontar(){
    var wl = document.querySelector('.conversations-list-wrap'), i;
    if (!wl) return;
    if (!orgCal) { orgCal = orgNovoBotao('dd-org-cal', orgAbrirPeriodo); orgCal.setAttribute('aria-haspopup', 'dialog'); orgCal.setAttribute('data-sig', ''); }
    if (!orgCp) { orgCp = orgNovoBotao('dd-org-cp', orgCopiar); orgCp.title = 'Copiar o relatório desta lista (para colar no grupo)'; orgCp.setAttribute('aria-label', orgCp.title); orgCp.textContent = 'Copiar lista'; }
    var pes = document.querySelectorAll('.dd-org-pe'), pe = pes[0] || null;
    for (i = 1; i < pes.length; i++) orgTira(pes[i]); // sobra de reaplicação: nunca dois rodapés
    if (!orgEscopo().ok) { if (pe) { orgTira(pe); if (orgPeEl === pe) orgPeEl = null; } pe = undefined; } // menções e «participando»: o filtro não diz isso, então não há Período nem Copiar ali
    if (pe === undefined) { /* sem rodapé nesta tela */ }
    else if (!pe) { pe = orgPeEl && orgPeEl.parentNode ? orgPeEl : orgNo('div', 'dd-org-pe'); wl.appendChild(pe); }
    else if (pe.parentNode !== wl) wl.appendChild(pe);
    orgPeEl = pe;
    if (pe) { if (orgCal.parentNode !== pe || orgCp.parentNode !== pe) { pe.appendChild(orgCal); pe.appendChild(orgCp); } orgMargemDoRodape(pe, wl); }
    orgPintar();
  }
  function orgAtualizar(){ orgMontar(); orgChecarData(); }
  function orgLimpar(){
    // voltar a «Atual»: a data que este pacote pôs no filtro da lista sai junto (reaplica sem ela, ou limpa o filtro se só restava a data)
    if (orgPer !== 'qualquer') { orgPer = 'qualquer'; try { orgAplicar(); } catch (e) {} }
    orgRasc = false; orgFecharPop(); if (orgPendente) clearTimeout(orgPendente); orgPendente = 0;
    if (orgOuv) { orgOuv = false; document.removeEventListener('click', orgCliqueDoc, true); }
    if (orgToastT) clearTimeout(orgToastT); orgToastT = 0; orgTira(orgToastEl); orgToastEl = null;
    orgTira(orgPeEl); orgPeEl = null;
    var l = document.querySelectorAll('.dd-org-pe'); for (var i = 0; i < l.length; i++) orgTira(l[i]);
    orgCal = null; orgCp = null; orgPer = 'qualquer';
  }
`;

/** O que entra no `menu.js` no lugar de `__PACOTE2__`: as funções puras (`LORG`) e a cola com o DOM. */
export const logicaOrganizarJs = () => `var LORG = (function(){${LOGICA_ORGANIZAR_JS}})();${GLUE_ORGANIZAR_JS}`;
