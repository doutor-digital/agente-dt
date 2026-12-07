/**
 * A aba «Anúncios» da tela «Métricas» do CRM (P4): quanto foi investido, quantas pessoas viram, quantos cliques e quanto custou cada contato, por campanha e por
 * anúncio, lido de `/api/v1/anuncios/*`. Mora num arquivo próprio (a página `metricas-pagina.ts` só tem os dois marcadores) para os testes poderem rodar o JS de verdade.
 *
 * Escolher a conta (plug and play): quando a clínica ainda não tem conta de anúncios, a aba mostra «Escolher a conta de anúncio desta clínica» com a lista que o
 * acesso da clínica à Meta enxerga (nome, moeda, situação — NUNCA o token). A escolha é o ÚNICO POST da tela (`/api/v1/anuncios/conta`); o servidor recusa o que não está na lista.
 *
 * Regras de tela (as mesmas das outras abas): dinheiro sempre com a moeda; o que não existe vira «—» (nunca 0 inventado); alcance nunca é somado; todo texto do
 * servidor entra por textContent; JS sem crase, `${`, `?.`, `??` (iPhone antigo derruba o script inteiro).
 */

export const MARCADOR_ANUNCIOS_CSS = '/*__ANUNCIOS_CSS__*/';
export const MARCADOR_ANUNCIOS_JS = '/*__ANUNCIOS_JS__*/';

export const ANUNCIOS_CSS = String.raw`
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(168px,1fr));gap:10px;margin-top:14px}
.kpi-t{border:1px solid var(--linha);border-radius:12px;background:var(--fundo);padding:11px 14px;display:grid;gap:3px;align-content:start;min-width:0}
.kpi-t.forte{background:var(--azul-suave)}
.kpi-t-rot{font-size:12.5px;font-weight:600;color:var(--fraco)}
.kpi-t-val{font-size:24px;line-height:1.15;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.kpi-t.forte .kpi-t-val{font-size:28px}
.kpi-t-sub{font-size:12px;color:var(--fraco)}
.kpi-t .delta{justify-self:start;margin-top:2px;font-size:11.5px;padding:2px 8px}
.conta-linha{display:flex;gap:6px 12px;align-items:center;flex-wrap:wrap;margin-top:8px;color:var(--fraco);font-size:12.5px}
.bt-solta{margin-left:0;min-height:32px;padding:0 12px;font-size:12.5px;box-shadow:none}
.conta-linha .bt-solta{margin-left:auto}
.rolar{overflow-x:auto;-webkit-overflow-scrolling:touch;margin-top:6px}
table.tab-anu{border-collapse:collapse;width:100%;min-width:640px;font-size:13px;font-variant-numeric:tabular-nums}
table.tab-anu th{font-size:11.5px;font-weight:600;color:var(--fraco);text-align:right;padding:6px 8px;border-bottom:1px solid var(--linha);white-space:nowrap}
table.tab-anu th:first-child,table.tab-anu td:first-child{text-align:left}
table.tab-anu td{padding:9px 8px;border-bottom:1px solid var(--linha);text-align:right;vertical-align:top}
table.tab-anu tr:last-child td{border-bottom:0}
table.tab-anu td.nm{min-width:200px;white-space:normal;overflow-wrap:anywhere}
table.tab-anu td.nm b{font-weight:600}
.parte{display:block;height:4px;border-radius:999px;background:var(--suave);margin-top:5px;overflow:hidden}
.parte i{display:block;height:100%;background:var(--serie);border-radius:999px}
.top-an{display:grid;gap:0}
.an{display:grid;grid-template-columns:56px minmax(0,1fr);gap:12px;align-items:start;padding:11px 0;border-bottom:1px solid var(--linha)}
.an:last-child{border-bottom:0}
.an .mini{width:56px;height:56px;border-radius:10px;object-fit:cover;background:var(--suave);border:1px solid var(--linha);display:grid;place-items:center;color:var(--fraco)}
.an .mini svg{width:22px;height:22px}
.an-n{font-weight:600;overflow-wrap:anywhere}
.an-c{color:var(--fraco);font-size:12.5px;overflow-wrap:anywhere}
.an-d{display:flex;gap:2px 16px;flex-wrap:wrap;margin-top:4px;font-size:12.5px;color:var(--fraco);font-variant-numeric:tabular-nums}
.an-d b{color:var(--txt);font-weight:600}
.escolha{margin-top:12px;display:grid;gap:8px}
.escolha .sec-t{margin:6px 0 0}
.opcao{display:flex;gap:8px 14px;align-items:center;flex-wrap:wrap;padding:10px 12px;border:1px solid var(--linha);border-radius:12px;background:var(--fundo)}
.opcao.em-uso{border-color:var(--azul)}
.opcao .op-n{flex:1 1 220px;min-width:0}
.opcao .op-n b{display:block;font-weight:600;overflow-wrap:anywhere}
.opcao .op-n span{color:var(--fraco);font-size:12.5px}
.opcao .bt{margin-left:auto}
.def{margin-top:10px;font-size:13px}
.def summary{cursor:pointer;color:var(--link);font-weight:600}
.def dl{display:grid;grid-template-columns:minmax(120px,max-content) minmax(0,1fr);gap:6px 14px;margin:8px 0 0}
.def dt{font-weight:600}
.def dd{margin:0;color:var(--fraco)}
@media (max-width:640px){.def dl{grid-template-columns:minmax(0,1fr)}.def dt{margin-top:6px}.kpi-t-val{font-size:21px}.kpi-t.forte .kpi-t-val{font-size:24px}}
`;

export const ANUNCIOS_JS = String.raw`
  // ── aba: anúncios (P4) ──
  var NOME_DA_METRICA = { investido: 'Investido', alcance: 'Alcance', cliques: 'Cliques', ctr: 'CTR', cpc: 'Custo por clique', conversas: 'Conversas iniciadas', custoPorConversa: 'Custo por contato' };
  function pctTxt(p){ return p == null ? '—' : numeroTxt(p, 2) + '%'; }
  // a variação com a cor do JEITO CERTO: boaSubida true = subir é bom (verde), false = subir é ruim (vermelho), null = neutro (cinza)
  function deltaDeAnuncio(p, boaSubida){
    var v = variacaoCurta(p), classe = v.classe;
    if (boaSubida === null) classe = 'sem'; else if (boaSubida === true) classe = classe === 'sobe' ? 'cai' : classe === 'cai' ? 'sobe' : classe;
    var d = el('span', 'delta ' + classe); d.appendChild(el('i', null, v.seta)); d.appendChild(el('span', null, v.txt)); d.title = v.txt + ' em relação ao período anterior'; return d;
  }
  function tileDe(rotulo, valor, sub, delta, forte){
    var t = el('div', 'kpi-t' + (forte ? ' forte' : '')); t.appendChild(el('span', 'kpi-t-rot', rotulo)); t.appendChild(el('b', 'kpi-t-val', valor));
    if (delta) t.appendChild(delta); if (sub) t.appendChild(el('span', 'kpi-t-sub', sub)); return t;
  }
  // os números grandes de UMA conta (ou do total de uma moeda): m = metricas da API; cp = comparacao (ou null)
  function numerosGrandes(m, cp, alcanceMotivo){
    var g = el('div', 'kpis'), v = cp && cp.variacao ? cp.variacao : null;
    g.appendChild(tileDe('Investido', dinheiroTxt(m.investido), null, v ? deltaDeAnuncio(v.investido, null) : null, true));
    g.appendChild(tileDe('Pessoas alcançadas', numeroTxt(m.alcance), m.alcance == null ? (alcanceMotivo || 'sem o número da Meta') : (m.frequencia != null ? 'cada uma viu ' + numeroTxt(m.frequencia, 1) + ' vezes, em média' : null), null));
    g.appendChild(tileDe('Impressões', numeroTxt(m.impressoes), 'vezes que o anúncio apareceu', v ? deltaDeAnuncio(v.impressoes, true) : null));
    g.appendChild(tileDe('Cliques', numeroTxt(m.cliques), numeroTxt(m.cliquesNoLink) + ' no link', v ? deltaDeAnuncio(v.cliques, true) : null));
    g.appendChild(tileDe('CTR', pctTxt(m.ctr), 'cliques ÷ impressões', null));
    g.appendChild(tileDe('Custo por clique', dinheiroTxt(m.cpc), null, null));
    g.appendChild(tileDe('Conversas iniciadas', numeroTxt(m.conversasIniciadas), 'pelo WhatsApp, contagem da Meta', v ? deltaDeAnuncio(v.conversasIniciadas, true) : null));
    g.appendChild(tileDe('Custo por contato', dinheiroTxt(m.custoPorConversa), 'investido ÷ conversas iniciadas', v ? deltaDeAnuncio(v.custoPorConversa, false) : null, true));
    g.appendChild(tileDe('Leads (Meta)', numeroTxt(m.leadsMeta), m.custoPorLead ? dinheiroTxt(m.custoPorLead) + ' por lead' : 'formulário, site ou lead marcado', null));
    return g;
  }
  function porUnidadeDe(resp){ var m = {}; if (resp && resp.dados) (resp.dados.unidades || []).forEach(function(u){ m[u.unidade] = u; }); return m; }
  function postarConta(slug, id){
    var h = cab(); h['Content-Type'] = 'application/json';
    return fetch(comConta('/api/v1/anuncios/conta'), { method: 'POST', headers: h, body: JSON.stringify({ unidade: slug, conta: id }) }).then(function(r){
      return r.json().then(function(j){ return { status: r.status, j: j }; }, function(){ return { status: r.status, j: null }; });
    }, function(){ return { status: 0, j: null }; });
  }
  // «Nome <e-mail>» nunca chega aqui (a API só manda o nome); quem escolheu e quando, em frase
  function quemEscolheuTxt(ca){ return ca && ca.origem === 'tabela' && ca.escolhidoPor ? 'escolhida por ' + ca.escolhidoPor + (ca.escolhidoEm ? ' em ' + quandoTxt(ca.escolhidoEm).split(' às ')[0] : '') : (ca && ca.origem === 'ambiente' ? 'definida pela Doutor Digital' : ''); }

  // A lista de onde a gestão escolhe a conta de anúncios da clínica. O servidor só aceita uma conta que o acesso da clínica enxerga.
  function blocoEscolha(u, trocando){
    var b = el('div', 'escolha'), lista = el('div'), aviso2 = el('p', 'info leve'); aviso2.hidden = true;
    b.appendChild(el('h3', 'sec-t', trocando ? 'Trocar a conta de anúncio desta clínica' : 'Escolher a conta de anúncio desta clínica'));
    b.appendChild(el('p', 'kpi-sub', 'São as contas de anúncio que o acesso da clínica à Meta enxerga. A escolha vale para as telas Marketing, Gestor e Métricas.'));
    b.appendChild(lista); b.appendChild(aviso2);
    function dizer(txt, classe){ limpar(aviso2); aviso2.hidden = !txt; if (txt) { aviso2.className = 'info ' + (classe || 'leve'); aviso2.appendChild(icone(classe === 'aten' ? 'alerta' : 'info')); aviso2.appendChild(el('span', null, txt)); } }
    function escolher(o, botoes){
      botoes.forEach(function(x){ x.disabled = true; }); dizer('Gravando a escolha…', 'leve');
      postarConta(u.unidade, o.id).then(function(r){
        if (r.status >= 200 && r.status < 300) { esquecerCache(); mostrar(true); return; }
        botoes.forEach(function(x){ x.disabled = false; });
        var m = r.j && typeof r.j.error === 'string' && r.status !== 401 && r.status !== 403 ? r.j.error : mensagemDoErro(r.status, r.j).texto;
        dizer(m, 'aten');
      });
    }
    function desenharLista(resp){
      limpar(lista);
      var d = resp && resp.dados ? resp.dados : {}, ops = d.opcoes;
      if (!ops) { lista.appendChild(vazioComIcone(d.motivo && d.motivo.indexOf('token') >= 0 && d.motivo.indexOf('recusou') < 0 ? 'ligar' : 'alerta', d.motivo || 'Não consegui ver as contas agora. Tente de novo em instantes.', 'seco')); return; }
      if (!ops.length) { lista.appendChild(vazioComIcone('ligar', d.motivo || 'Nenhuma conta de anúncios encontrada.', 'seco')); return; }
      var botoes = [];
      ops.forEach(function(o){
        var l = el('div', 'opcao' + (o.escolhida ? ' em-uso' : '')), n = el('div', 'op-n');
        n.appendChild(el('b', null, o.nome)); n.appendChild(el('span', null, (o.moeda ? o.moeda + ' · ' : '') + o.situacao));
        l.appendChild(n);
        if (o.escolhida) l.appendChild(selo('Em uso', 'vivo'));
        else { var bt = el('button', 'bt bt-solta', 'Usar esta conta'); bt.type = 'button'; botoes.push(bt); bt.onclick = function(){ escolher(o, botoes); }; l.appendChild(bt); }
        lista.appendChild(l);
      });
      if (resp.avisos && resp.avisos.length) dizer(resp.avisos[0], 'leve');
    }
    lista.appendChild(el('p', 'kpi-sub', 'Buscando as contas na Meta…'));
    pegar('/api/v1/anuncios/contas?unidade=' + encodeURIComponent(u.unidade), true).then(function(x){ desenharLista(x.d); }, function(e){ limpar(lista); lista.appendChild(vazioComIcone('alerta', e.message || 'Não consegui ver as contas agora.', 'ruim')); });
    return b;
  }

  function linhaDaConta(c, u, ca){
    var l = el('div', 'conta-linha'), t = [];
    if (ca.nome) t.push('Conta: ' + ca.nome); if (ca.situacao) t.push(ca.situacao); var q = quemEscolheuTxt(ca); if (q) t.push(q);
    l.appendChild(el('span', null, t.join(' · ')));
    var bt = el('button', 'bt bt-solta', 'Trocar a conta'); bt.type = 'button';
    bt.onclick = function(){ bt.hidden = true; c.appendChild(blocoEscolha(u, true)); };
    l.appendChild(bt); return l;
  }
  function tabelaDeCampanhas(camp, moeda){
    var rolar = el('div', 'rolar'), t = el('table', 'tab-anu'), th = el('thead'), tr = el('tr');
    ['Campanha', 'Investido', 'Conversas', 'Custo por contato', 'Cliques', 'CTR', 'Alcance'].forEach(function(x){ tr.appendChild(el('th', null, x)); }); th.appendChild(tr); t.appendChild(th);
    var tb = el('tbody');
    (camp.campanhas || []).forEach(function(x){
      var r = el('tr'), nm = el('td', 'nm'); nm.appendChild(el('b', null, x.nome));
      if (x.parteDoGasto != null) { var p = el('span', 'parte'), i = el('i'); i.style.width = Math.min(100, x.parteDoGasto) + '%'; p.title = numeroTxt(x.parteDoGasto, 1) + '% do investimento'; p.appendChild(i); nm.appendChild(p); }
      r.appendChild(nm);
      [dinheiroTxt(x.investido), numeroTxt(x.conversasIniciadas), dinheiroTxt(x.custoPorConversa), numeroTxt(x.cliques), pctTxt(x.ctr), numeroTxt(x.alcance)].forEach(function(v){ r.appendChild(el('td', null, v)); });
      tb.appendChild(r);
    });
    t.appendChild(tb); rolar.appendChild(t); return rolar;
  }
  // o link da miniatura só vale enquanto não venceu (a Meta dá o expiraEm); vencida ou ausente = o ícone no lugar
  function miniaturaDe(x){
    var m = x.miniatura, vale = m && m.url && (!m.expiraEm || Date.parse(m.expiraEm) > Date.now());
    if (vale) { var im = el('img', 'mini'); im.src = m.url; im.alt = ''; im.width = 56; im.height = 56; im.loading = 'lazy'; im.referrerPolicy = 'no-referrer'; im.onerror = function(){ var ph = el('span', 'mini'); ph.appendChild(icone('camera')); if (im.parentNode) im.parentNode.replaceChild(ph, im); }; return im; }
    var ph = el('span', 'mini'); ph.appendChild(icone('camera')); return ph;
  }
  function listaDeAnuncios(an){
    var l = el('div', 'top-an');
    (an.anuncios || []).forEach(function(x){
      var a = el('div', 'an'), c = el('div'); a.appendChild(miniaturaDe(x));
      c.appendChild(el('div', 'an-n', x.nome)); if (x.campanhaNome) c.appendChild(el('div', 'an-c', 'Campanha: ' + x.campanhaNome));
      var d = el('div', 'an-d');
      [['Investido', dinheiroTxt(x.investido)], ['Conversas', numeroTxt(x.conversasIniciadas)], ['Custo por contato', dinheiroTxt(x.custoPorConversa)], ['CTR', pctTxt(x.ctr)]].forEach(function(y){ var s = el('span', null, y[0] + ' '); s.appendChild(el('b', null, y[1])); d.appendChild(s); });
      c.appendChild(d); a.appendChild(c); l.appendChild(a);
    });
    return l;
  }
  function graficoDeInvestimento(c, serie, moeda){
    if (!moeda) return; // sem moeda não há dinheiro para desenhar (nunca barras de zero inventadas)
    var pts = (serie.serie || []).map(function(p){ return { data: p.data, valor: p.investido ? p.investido.valor : 0, estado: 'ok', extra: numeroTxt(p.conversasIniciadas) + ' conversas' }; });
    if (!pts.length) return;
    var g = el('div', 'graf'); c.appendChild(el('h3', 'sec-t', 'Investido por dia')); c.appendChild(g);
    GRAFICOS.push(function(){ graficoDiario(g, pts, moeda, 'Investido por dia'); });
    var ch = el('div', 'chave'), s1 = el('span'); s1.appendChild(el('i', 'sw')); s1.appendChild(el('span', null, 'Investido no dia (passe o mouse ou toque para ver as conversas)')); ch.appendChild(s1); c.appendChild(ch);
    c.appendChild(tabelaDoGrafico(pts, moeda));
  }
  function desenharUnidadeDeAnuncios(u, serie, camp, an, box){
    var c = el('div', 'painel'), top = el('div', 'clinica-topo'), ca = u.contaDeAnuncio || {}, e = ca.estado;
    top.appendChild(el('h2', null, u.nome));
    if (e === 'ok' && ca.moeda) top.appendChild(el('span', 'moeda', String(ca.moeda).toUpperCase() + ' · em ' + moedaNome(ca.moeda)));
    else if (e === 'escolher') top.appendChild(selo('Falta escolher a conta', 'seco'));
    else if (e === 'sem_token') top.appendChild(selo('Falta ligar', 'off'));
    else if (e === 'ok') top.appendChild(selo('Moeda não informada', 'seco'));
    else top.appendChild(selo('Com problema', 'ruim'));
    c.appendChild(top);
    if (e === 'sem_token') { c.appendChild(vazioComIcone('ligar', 'A Meta desta clínica ainda não foi ligada. A Doutor Digital precisa conectar o acesso aos anúncios.')); box.appendChild(c); return; }
    if (e === 'escolher') { c.appendChild(blocoEscolha(u, false)); box.appendChild(c); return; }
    if (e === 'erro' || !u.metricas) {
      c.appendChild(vazioComIcone('alerta', (u.motivo || 'Não consegui ler os anúncios agora.') + ' Toque em «Atualizar» em instantes.', 'ruim'));
      c.appendChild(linhaDaConta(c, u, ca)); box.appendChild(c); return;
    }
    c.appendChild(linhaDaConta(c, u, ca));
    c.appendChild(numerosGrandes(u.metricas, u.comparacao, null));
    if (u.comparacao && u.comparacao.periodo) c.appendChild(info('Variação comparada com ' + periodoTxt(u.comparacao.periodo) + ': investido ' + dinheiroTxt(u.comparacao.anterior.investido) + ', ' + numeroTxt(u.comparacao.anterior.conversasIniciadas) + ' conversas iniciadas.', 'leve'));
    if (!u.metricas.investido || u.metricas.investido.valor === 0) c.appendChild(vazioComIcone('relogio', 'Nenhum anúncio gastou nada neste período (ou a Meta ainda não registrou). Isto é zero de verdade, não número que falta chegar.', 'seco'));
    if (serie) graficoDeInvestimento(c, serie, ca.moeda || u.moeda);
    if (camp && (camp.campanhas || []).length) {
      c.appendChild(el('h3', 'sec-t', 'Campanhas')); c.appendChild(tabelaDeCampanhas(camp, ca.moeda));
      if (camp.total > camp.campanhas.length) c.appendChild(info('Mostrando as ' + camp.campanhas.length + ' campanhas que mais investiram, de ' + camp.total + '. O alcance de cada linha é o da própria campanha: não se soma.', 'leve'));
      else c.appendChild(info('O alcance de cada linha é o da própria campanha no período: não se soma (a mesma pessoa pode ter visto mais de uma).', 'leve'));
    } else if (camp && camp.motivo) c.appendChild(info('Campanhas: ' + camp.motivo, 'aten'));
    if (an && (an.anuncios || []).length) { c.appendChild(el('h3', 'sec-t', 'Anúncios que mais investiram')); c.appendChild(listaDeAnuncios(an)); }
    else if (an && an.motivo) c.appendChild(info('Anúncios: ' + an.motivo, 'aten'));
    box.appendChild(c);
  }
  // com várias clínicas: um total por moeda (real e dólar nunca viram um número só; o alcance só existe com uma clínica na moeda)
  function totaisDeAnuncios(r, box){
    var t = (r.dados && r.dados.totaisPorMoeda) || []; if (!t.length) return;
    var grade = el('div', 'grade-kpi');
    t.forEach(function(x){
      var k = el('div', 'painel'), tp = el('div', 'kpi-topo'); tp.appendChild(el('span', 'moeda', String(x.moeda).toUpperCase())); tp.appendChild(el('span', 'kpi-rot', 'Total em ' + moedaNome(x.moeda) + ' · ' + x.unidades + (x.unidades === 1 ? ' clínica' : ' clínicas'))); k.appendChild(tp);
      k.appendChild(numerosGrandes(x, null, x.alcanceMotivo)); grade.appendChild(k);
    });
    box.appendChild(grade);
  }
  function definicoesDosAnuncios(r, box){
    var ds = (r.dados && r.dados.definicoes) || [];
    var NOMES = { investido: 'Investido', impressoes: 'Impressões', alcance: 'Alcance', cliques: 'Cliques', ctr: 'CTR', cpc: 'Custo por clique', conversasIniciadas: 'Conversas iniciadas', custoPorConversa: 'Custo por contato', leadsMeta: 'Leads (Meta)', dias: 'Dias' };
    var d = el('details', 'def painel'); d.appendChild(el('summary', null, 'O que cada número quer dizer')); var dl = el('dl');
    ds.forEach(function(x){ dl.appendChild(el('dt', null, NOMES[x.campo] || x.campo)); dl.appendChild(el('dd', null, x.texto)); });
    d.appendChild(dl); box.appendChild(d);
  }
  function desenharAnuncios(d){
    var box = limpar($('conteudo')), r = d[0], unidades = (r && r.dados && r.dados.unidades) || [], anterior = null;
    unidades.forEach(function(u){ if (!anterior && u.comparacao && u.comparacao.periodo) anterior = u.comparacao.periodo; });
    cabecalho(r.periodo, anterior);
    var series = porUnidadeDe(d[1]), camps = porUnidadeDe(d[2]), ans = porUnidadeDe(d[3]);
    if (unidades.length > 1) totaisDeAnuncios(r, box);
    unidades.forEach(function(u){ desenharUnidadeDeAnuncios(u, series[u.unidade], camps[u.unidade], ans[u.unidade], box); });
    if (!unidades.length) box.appendChild(vazioComIcone('ligar', 'Nenhuma clínica nesta conta.'));
    else definicoesDosAnuncios(r, box);
    box.appendChild(el('p', 'nota-fim', 'Estes são os números da Meta (o que o Gerenciador de Anúncios mostra): conversas iniciadas e leads da Meta não são os contatos do CRM. Os contatos, agendamentos e vendas de cada campanha ficam na tela «Marketing». Os dias são os do fuso da conta de anúncios; hoje ainda está andando. O que não existe aparece como «—», nunca como zero inventado.'));
  }
  function caminhosDeAnuncios(){
    var q = 'periodo=' + PERIODO;
    return ['/api/v1/anuncios/resumo?' + q + '&comparar=anterior', '/api/v1/anuncios/serie?' + q + '&granularidade=dia', '/api/v1/anuncios/campanhas?' + q + '&limite=20', '/api/v1/anuncios/anuncios?' + q + '&limite=8'];
  }
`;

/** Troca os dois marcadores da página pela cópia única. */
export const comAnunciosNaPagina = (html: string): string => html.split(MARCADOR_ANUNCIOS_CSS).join(ANUNCIOS_CSS).split(MARCADOR_ANUNCIOS_JS).join(ANUNCIOS_JS);
