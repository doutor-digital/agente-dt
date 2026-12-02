/**
 * A aba «Do anúncio até a venda» da tela «Métricas» do CRM (P5): o funil do dinheiro (investido → contatos → agendamentos → comparecimentos → vendas) com as taxas entre as
 * etapas, o custo de cada etapa, o lado da Meta ao lado (sem chamar de lead) e a tabela por campanha. Lê só `GET /api/v1/funil`.
 *
 * Mesmas regras das outras abas: dinheiro sempre com a moeda; o que não existe vira «—» (nunca zero inventado); todo texto do servidor entra por textContent;
 * JS sem crase, `${`, `?.`, `??`.
 */

export const MARCADOR_FUNIL_CSS = '/*__FUNIL_CSS__*/';
export const MARCADOR_FUNIL_JS = '/*__FUNIL_JS__*/';

export const FUNIL_CSS = String.raw`
.fn{display:grid;gap:8px;margin-top:12px}
.fn-l{display:grid;grid-template-columns:minmax(120px,190px) minmax(0,1fr) minmax(130px,auto);gap:4px 14px;align-items:center}
.fn-n{font-weight:600;font-size:13.5px;overflow-wrap:anywhere}
.fn-b{position:relative;height:30px;border-radius:8px;background:var(--suave);overflow:hidden}
.fn-b i{position:absolute;left:0;top:0;bottom:0;border-radius:8px;background:var(--serie);min-width:3px}
.fn-b b{position:absolute;left:10px;top:50%;transform:translateY(-50%);font-size:13px;color:var(--txt);font-variant-numeric:tabular-nums;text-shadow:0 0 3px var(--painel),0 0 3px var(--painel)}
.fn-b.din i{background:var(--c2)}
.fn-d{text-align:right;font-size:12px;color:var(--fraco);font-variant-numeric:tabular-nums;line-height:1.35}
.fn-d span{display:block}
.fn-d b{color:var(--txt);font-weight:600}
.modo{display:flex;gap:6px 12px;align-items:center;flex-wrap:wrap}
.lado{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-top:10px}
@media (max-width:640px){.fn-l{grid-template-columns:minmax(0,1fr)}.fn-d{text-align:left;display:flex;gap:2px 12px;flex-wrap:wrap}.fn-d span{display:inline}}
`;

export const FUNIL_JS = String.raw`
  // ── aba: do anúncio até a venda (P5) ──
  var MODO_DO_FUNIL = 'coorte';
  var NOME_DO_MODO = [['coorte', 'Quem chegou no período'], ['evento', 'O que aconteceu no período']];
  function caminhosDoFunil(){ return ['/api/v1/funil?periodo=' + PERIODO + '&modo=' + MODO_DO_FUNIL + '&por=' + (MODO_DO_FUNIL === 'coorte' ? 'campanha' : 'total')]; }
  // o seletor mora na barra de filtros (junto do período): se a leitura de um modo falhar, ele continua lá para voltar ao outro
  function modoDoFunilNoFiltro(box){
    var m = el('div', 'modo'); m.appendChild(el('span', 'rot', 'Como contar'));
    var s = el('div', 'seg'); s.setAttribute('role', 'group'); s.setAttribute('aria-label', 'Como contar');
    NOME_DO_MODO.forEach(function(x){
      var b = el('button', 'seg-bt', x[1]); b.type = 'button'; b.setAttribute('aria-pressed', MODO_DO_FUNIL === x[0] ? 'true' : 'false');
      b.onclick = function(){ if (MODO_DO_FUNIL === x[0]) return; MODO_DO_FUNIL = x[0]; mostrar(false); };
      s.appendChild(b);
    });
    m.appendChild(s); box.appendChild(m);
  }
  // uma etapa do funil: nome, barra (proporção dos contatos) e, à direita, as taxas e o custo
  function linhaDaEtapa(e, contatos, moeda){
    var l = el('div', 'fn-l'); l.appendChild(el('div', 'fn-n', e.rotulo));
    var b = el('div', 'fn-b' + (e.etapa === 'investimento' ? ' din' : '')), i = el('i'), t;
    if (e.etapa === 'investimento') { i.style.width = '100%'; t = dinheiroTxt(e.valor); }
    else { var p = contatos > 0 && typeof e.quantidade === 'number' ? Math.min(100, (e.quantidade / contatos) * 100) : 0; i.style.width = p + '%'; t = e.quantidade == null ? '—' : numeroTxt(e.quantidade); }
    b.appendChild(i); b.appendChild(el('b', null, t)); b.setAttribute('role', 'img'); b.setAttribute('aria-label', e.rotulo + ': ' + t); l.appendChild(b);
    var d = el('div', 'fn-d');
    if (e.etapa !== 'investimento') {
      if (e.etapa !== 'contato') { var s1 = el('span', null, ''); s1.appendChild(el('b', null, pctTxt(e.taxaDaAnterior))); s1.appendChild(el('span', null, ' da etapa anterior')); d.appendChild(s1); }
      var s2 = el('span', null, ''); s2.appendChild(el('b', null, e.custoPorUnidade ? dinheiroTxt(e.custoPorUnidade) : '—')); s2.appendChild(el('span', null, e.etapa === 'venda' ? ' por venda (CAC)' : ' por ' + (e.etapa === 'contato' ? 'contato' : e.etapa === 'agendamento' ? 'agendamento' : 'comparecimento'))); d.appendChild(s2);
    }
    l.appendChild(d); return l;
  }
  function tabelaDoFunil(camps){
    var rolar = el('div', 'rolar'), t = el('table', 'tab-anu'), th = el('thead'), tr = el('tr');
    ['Campanha', 'Investido', 'Contatos', 'Agendamentos', 'Compareceram', 'Vendas', 'Faturado', 'CAC'].forEach(function(x){ tr.appendChild(el('th', null, x)); }); th.appendChild(tr); t.appendChild(th);
    var tb = el('tbody');
    camps.forEach(function(x){
      var r = el('tr'), nm = el('td', 'nm'); nm.appendChild(el('b', null, x.nome)); r.appendChild(nm);
      var q = {}; (x.etapas || []).forEach(function(e){ q[e.etapa] = e.quantidade; });
      [dinheiroTxt(x.investido), numeroTxt(q.contato), numeroTxt(q.agendamento), numeroTxt(q.comparecimento), numeroTxt(q.venda), dinheiroTxt(x.faturado), dinheiroTxt(x.cac)].forEach(function(v){ r.appendChild(el('td', null, v)); });
      tb.appendChild(r);
    });
    t.appendChild(tb); rolar.appendChild(t); return rolar;
  }
  function desenharFunil(d){
    var box = limpar($('conteudo')), r = d[0], dd = (r && r.dados) || {}, f = dd.funil || {}, moeda = dd.moeda;
    cabecalho(r.periodo, null);
    var c = el('div', 'painel'), top = el('div', 'clinica-topo');
    top.appendChild(el('h2', null, 'Do anúncio até a venda')); top.appendChild(el('span', 'moeda', moeda ? String(moeda).toUpperCase() : 'sem moeda')); c.appendChild(top);
    var etapas = f.etapas || [], contatos = 0; etapas.forEach(function(e){ if (e.etapa === 'contato' && typeof e.quantidade === 'number') contatos = e.quantidade; });
    var fn = el('div', 'fn'); etapas.forEach(function(e){ fn.appendChild(linhaDaEtapa(e, contatos, moeda)); }); c.appendChild(fn);
    if (!moeda) c.appendChild(info('A Meta não está lida para esta clínica: o investimento e o custo de cada etapa aparecem como «—». Os contatos, agendamentos e vendas continuam (vêm do CRM).', 'aten'));
    var ind = f.indicadores || {};
    c.appendChild(el('h3', 'sec-t', 'O resultado em dinheiro'));
    var g = el('div', 'kpis');
    g.appendChild(tileDe('Faturado', dinheiroTxt(f.faturado), f.faturadoFonte === 'franquia' ? 'tratamentos da franquia' : (f.faturadoFonte === 'conversas' ? 'valor fechado nas conversas' : 'sem fonte'), null, true));
    g.appendChild(tileDe('Retorno', ind.retorno == null ? '—' : numeroTxt(ind.retorno, 1) + '×', 'faturado ÷ investido', null));
    g.appendChild(tileDe('Custo por venda (CAC)', dinheiroTxt(ind.cac), 'investido ÷ vendas', null));
    g.appendChild(tileDe('Custo por consulta', dinheiroTxt(ind.custoPorConsulta), 'investido ÷ agendamentos', null));
    c.appendChild(g);
    if (f.meta) {
      c.appendChild(el('h3', 'sec-t', 'Do lado da Meta (não é o mesmo que contato do CRM)'));
      var l = el('div', 'kpis');
      l.appendChild(tileDe('Conversas iniciadas', numeroTxt(f.meta.conversasIniciadas), 'quem tocou no anúncio e abriu o WhatsApp', null));
      l.appendChild(tileDe('Leads (Meta)', numeroTxt(f.meta.leadsMeta), 'formulário, site ou lead marcado', null));
      l.appendChild(tileDe('Cliques', numeroTxt(f.meta.cliques), null, null));
      l.appendChild(tileDe('Impressões', numeroTxt(f.meta.impressoes), null, null));
      c.appendChild(l);
    }
    box.appendChild(c);
    if (dd.campanhas && dd.campanhas.length) { var p2 = el('div', 'painel'); p2.appendChild(el('h3', 'sec-t', 'Por campanha')); p2.appendChild(tabelaDoFunil(dd.campanhas)); if (dd.campanhasOmitidas > 0) p2.appendChild(info(dd.campanhasOmitidas + ' campanhas menores ficaram de fora da tabela.', 'leve')); box.appendChild(p2); }
    if (MODO_DO_FUNIL === 'evento') box.appendChild(vazioComIcone('info', 'No modo «O que aconteceu no período» não há tabela por campanha: a conversa entra na etapa de hoje, não no dia em que chegou.'));
    (r.avisos || []).slice(1).forEach(function(a){ box.appendChild(info(a, 'leve')); });
    var def = el('details', 'def painel'); def.appendChild(el('summary', null, 'O que cada número quer dizer')); var dl = el('dl');
    (dd.definicoes || []).forEach(function(x){ dl.appendChild(el('dt', null, x.campo)); dl.appendChild(el('dd', null, x.texto)); });
    def.appendChild(dl); box.appendChild(def);
    box.appendChild(el('p', 'nota-fim', 'Investimento e conversas iniciadas são da Meta; contatos, agendamentos, comparecimentos e vendas são do CRM e da franquia — por isso não fecham «certinho» entre si. O que não existe aparece como «—», nunca como zero inventado.'));
  }
`;

export const comFunilNaPagina = (html: string): string => html.split(MARCADOR_FUNIL_CSS).join(FUNIL_CSS).split(MARCADOR_FUNIL_JS).join(FUNIL_JS);
