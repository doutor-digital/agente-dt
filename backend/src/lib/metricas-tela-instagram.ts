/**
 * A aba «Instagram» da tela «Métricas» do CRM (`lib/metricas-pagina.ts`): números grandes (seguidores, seguindo, posts), alcance e visualizações quando a
 * Meta libera, o gráfico de seguidores por dia (a foto diária) e os posts que mais funcionaram. Só LÊ `/api/v1/instagram/*`.
 *
 * UMA cópia só: a página tem o marcador `/*__METRICAS_INSTAGRAM_JS__*\/` e `paginaDasMetricas` chama `comInstagramNaPagina`. As funções de DESENHO usam o que a
 * página já define (`el`, `limpar`, `sv`, `icone`, `info`, `selo`, `vazioComIcone`, `GRAFICOS`…) e só rodam depois que a página carregou; as de TEXTO e CONTA
 * (`situacaoDoInstagram`, `igSerieDoGrafico`, `igMiniaturaViva`…) são puras e os testes as rodam de verdade (`vm`) com a RESPOSTA REAL dos handlers.
 *
 * Mesmas regras do resto da tela: texto do servidor só por textContent; sem crase nem `${`, sem `?.`, `??`, spread (iPhone antigo derruba o script inteiro);
 * dia sem foto aparece HACHURADO (nunca como zero); cores e modo escuro pelas variáveis da página.
 */

export const MARCADOR_DO_INSTAGRAM = '/*__METRICAS_INSTAGRAM_JS__*/';

export const INSTAGRAM_NA_PAGINA_JS = String.raw`var NOME_DO_TIPO_IG = { imagem: 'Foto', video: 'Vídeo', carrossel: 'Carrossel', outro: 'Post' };
  var ONDE_CONECTAR_IG = 'Configurações → Caixas de entrada → Instagram';
  var TEXTO_IG = {
    falta_credencial: 'O Instagram desta clínica ainda não está conectado ao CRM. Conecte em ' + ONDE_CONECTAR_IG + '.',
    leitura_do_crm_desligada: 'A Doutor Digital ainda está ligando a leitura do Instagram deste CRM. Por enquanto não há nada a fazer pela clínica.',
    conta_com_varias_unidades: 'Esta conta do CRM atende mais de uma clínica, então o Instagram dela não pode ser mostrado em uma só. Fale com a Doutor Digital.',
    token_vencido: 'A conexão do Instagram com o CRM venceu. Reconecte em ' + ONDE_CONECTAR_IG + '.',
    instagram_sem_permissao_basica: 'A conexão do Instagram com o CRM não tem a permissão para ler o perfil e os posts. Reconecte em ' + ONDE_CONECTAR_IG + '.',
    token_invalido: 'A Meta recusou a conexão do Instagram com o CRM. Reconecte em ' + ONDE_CONECTAR_IG + '.',
    crm_indisponivel: 'Não consegui ler a conexão do Instagram no CRM agora. Toque em «Atualizar» em alguns minutos.',
    meta_indisponivel: 'Não consegui consultar o Instagram agora. Toque em «Atualizar» em alguns minutos.',
    meta_limite: 'O Instagram pediu para esperar um pouco (limite de uso). Toque em «Atualizar» em alguns minutos.'
  };
  var TEXTO_IG_SEM_ALCANCE = 'A Meta ainda não liberou alcance e visualizações para o app do CRM. Seguidores, posts e curtidas já aparecem aqui.';
  var TEXTO_IG_SEM_ALCANCE_ADMIN = TEXTO_IG_SEM_ALCANCE + ' Para liberar, toque em «Ligar alcance e visualizações» e entre com o Instagram da clínica.';
  var TEXTO_IG_SEM_ALCANCE_OUTROS = TEXTO_IG_SEM_ALCANCE + ' Peça à administradora da conta do CRM para ligar o alcance nesta tela.';
  var TEXTO_IG_RECONECTAR_ALCANCE = 'A conexão do alcance venceu ou foi recusada pelo Instagram. A administradora da conta do CRM precisa ligar de novo, tocando em «Ligar alcance e visualizações».';
  var TEXTO_IG_LIGAR_FALHOU = 'Não consegui abrir a conexão com o Instagram agora. Toque de novo em alguns instantes; se continuar, avise a Doutor Digital.';
  var TEXTO_IG_LIGAR_ABRIU = 'Termine a conexão na janela que abriu e entre com o Instagram da clínica. Depois volte aqui e toque em «Atualizar».';

  // O estado da fonte Instagram de UMA unidade (fontes[] de /v1/fontes ou o 'estado'+'codigo' da unidade) em frase de gente: { rotulo, classe (vivo|seco|off|ruim), texto }.
  // Decide pelo CÓDIGO fixo da API, nunca pelo texto livre de 'motivo'. Código desconhecido = frase neutra.
  function situacaoDoInstagram(f){
    if (!f) return { rotulo: 'Sem informação', classe: 'off', texto: 'Não consegui saber a situação do Instagram.' };
    var cod = f.codigo || '';
    if (cod === 'instagram_sem_permissao_insights') return { rotulo: 'Sem alcance', classe: 'seco', texto: TEXTO_IG_SEM_ALCANCE };
    if (f.estado === 'ok') return { rotulo: 'Funcionando', classe: 'vivo', texto: f.atualizadoEm ? 'Última foto diária de seguidores: ' + quandoTxt(f.atualizadoEm) + '.' : 'Funcionando.' };
    if (f.estado === 'conectar') return { rotulo: cod === 'token_vencido' || cod === 'token_invalido' || cod === 'instagram_sem_permissao_basica' ? 'Reconectar' : 'Falta ligar', classe: 'off', texto: TEXTO_IG[cod] || TEXTO_IG.falta_credencial };
    return { rotulo: 'Sem resposta', classe: 'ruim', texto: TEXTO_IG[cod] || 'Não consegui ler o Instagram agora. Toque em «Atualizar» em alguns minutos.' };
  }

  // «+12 seguidores no período» (a conta é do servidor; aqui só a frase). Sem a variação (menos de 2 dias de foto) diz isso, nunca «0».
  function igVariacaoTxt(v){
    if (!v || typeof v.valor !== 'number') return 'A variação aparece depois de 2 dias de fotos diárias.';
    if (v.valor === 0) return 'Mesmo número de seguidores desde ' + diaCurto(v.de) + '.';
    return (v.valor > 0 ? '+' : '−') + numeroTxt(Math.abs(v.valor)) + ' seguidores desde ' + diaCurto(v.de) + (v.base === 'primeira_foto_do_periodo' ? ' (1ª foto do período)' : '');
  }
  // ganho de público é BOM: sobe = verde, cai = vermelho (o inverso do custo). A classe diz; o texto também.
  function igDelta(p){
    if (typeof p !== 'number' || !isFinite(p)) return null;
    var c = p > 0 ? 'cai' : p < 0 ? 'sobe' : 'igual', d = el('span', 'delta ' + c);
    d.appendChild(el('i', null, p > 0 ? '▲' : p < 0 ? '▼' : '='));
    d.appendChild(el('span', null, p === 0 ? 'igual ao anterior' : (p > 0 ? 'subiu ' : 'caiu ') + numeroTxt(Math.abs(p), 1) + '%'));
    d.title = 'em relação ao período anterior';
    return d;
  }
  // O dia de um post no relógio de Belém (UTC-3, sem horário de verão): um post das 22h30 não pode aparecer no dia seguinte
  function igDiaDoPost(iso){
    var t = Date.parse(iso);
    return isNaN(t) ? '' : diaCurto(new Date(t - 3 * 3600000).toISOString().slice(0, 10));
  }
  function igFormatoTxt(p){
    var t = NOME_DO_TIPO_IG[p && p.tipo] || 'Post';
    return p && p.formato === 'reels' ? 'Reel' : t;
  }
  // A miniatura só vale se a Meta ainda não a venceu (o endereço é assinado e expira): vencida = sem imagem, nunca um quadrado quebrado.
  function igMiniaturaViva(m, agoraMs){
    if (!m || !m.url) return false;
    if (!m.expiraEm) return true;
    var t = Date.parse(m.expiraEm);
    return isNaN(t) ? true : t > agoraMs;
  }
  // Os pontos do gráfico de seguidores: só os dias COM foto viram ponto (dia sem foto é buraco hachurado, nunca zero). Linha só com 2 pontos ou mais.
  function igSerieDoGrafico(serie){
    var pts = [], i, min = null, max = null, comFoto = 0, antes = 0;
    for (i = 0; i < serie.length; i++) {
      var p = serie[i];
      if (p.estado === 'ok' && typeof p.seguidores === 'number') { comFoto++; pts.push({ i: i, data: p.data, v: p.seguidores }); if (min === null || p.seguidores < min) min = p.seguidores; if (max === null || p.seguidores > max) max = p.seguidores; }
      else if (p.motivo === 'antes') antes++;
    }
    return { pontos: pts, comFoto: comFoto, antes: antes, min: min, max: max, temLinha: comFoto >= 2 };
  }
  // Escala do eixo dos seguidores: NÃO começa do zero (seguidor mexe pouco; do zero a linha ficaria reta). 4 marcas redondas entre o piso e o teto.
  function igEscala(min, max){
    var m0 = typeof min === 'number' ? min : 0, m1 = typeof max === 'number' ? max : m0, amp = Math.max(4, m1 - m0);
    // o MENOR passo «redondo» (1, 2, 5 × 10^k) para o qual o piso (múltiplo do passo, não acima do menor valor) + 3 passos ainda cobre o maior valor
    var pot = Math.pow(10, Math.floor(Math.log(amp / 3) / Math.LN10)), base = [1, 2, 5, 10], passo = 10 * pot, piso = 0, k;
    for (k = 0; k < base.length; k++) {
      var p = base[k] * pot, pi = Math.floor(m0 / p) * p;
      if (pi + p * 3 >= m1) { passo = p; piso = pi; break; }
    }
    if (piso + passo * 3 < m1) piso = Math.floor(m0 / passo) * passo;
    var marcas = [], j;
    for (j = 0; j <= 3; j++) marcas.push(piso + passo * j);
    return { piso: marcas[0], topo: marcas[3], marcas: marcas };
  }

  // ── desenho ──
  var ESTILO_IG_PRONTO = false;
  function estiloDoInstagram(){
    if (ESTILO_IG_PRONTO) return; ESTILO_IG_PRONTO = true;
    var s = document.createElement('style');
    s.textContent = '.ig-grade{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:12px;margin-top:14px}' +
      '.ig-num{border:1px solid var(--linha);border-radius:12px;padding:14px;background:var(--fundo);min-width:0;display:grid;gap:3px;align-content:start}' +
      '.ig-num>span{font-size:12.5px;color:var(--fraco)}.ig-num b{font-size:34px;line-height:1.1;font-weight:700;letter-spacing:-.03em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}' +
      '.ig-num.menor b{font-size:24px}.ig-num .delta{justify-self:start;margin-top:3px}.ig-num small{color:var(--fraco);font-size:12px}' +
      '.ig-post{display:grid;grid-template-columns:56px minmax(0,1fr) auto;gap:2px 12px;align-items:center;padding:10px 0;border-bottom:1px solid var(--linha)}.ig-post:last-child{border-bottom:0}' +
      '.ig-mini{width:56px;height:56px;border-radius:10px;background:var(--suave);display:grid;place-items:center;color:var(--fraco);overflow:hidden}.ig-mini img{width:100%;height:100%;object-fit:cover;display:block}.ig-mini svg{width:22px;height:22px}' +
      '.ig-tit{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-weight:600}.ig-tit a{color:var(--link);font-size:12.5px;font-weight:600;text-decoration:none}.ig-tit a:hover{text-decoration:underline}' +
      '.ig-sub{color:var(--fraco);font-size:12.5px;font-variant-numeric:tabular-nums}.ig-eng{text-align:right;font-variant-numeric:tabular-nums}.ig-eng b{display:block;font-size:17px}.ig-eng small{color:var(--fraco);font-size:12px}' +
      '.ig-barra{height:6px;border-radius:999px;background:var(--suave);margin-top:6px;overflow:hidden}.ig-barra i{display:block;height:100%;border-radius:999px;background:var(--serie)}' +
      '.ig-linha{fill:none;stroke:var(--serie);stroke-width:2.2;stroke-linejoin:round;stroke-linecap:round}.ig-pt{fill:var(--painel);stroke:var(--serie);stroke-width:2}.ig-pt.on{fill:var(--serie-forte);stroke:var(--serie-forte)}' +
      '@media (max-width:640px){.ig-post{grid-template-columns:48px minmax(0,1fr)}.ig-mini{width:48px;height:48px}.ig-eng{grid-column:2;text-align:left}.ig-num b{font-size:28px}}';
    document.head.appendChild(s);
  }
  function igNumero(rotulo, valor, delt, menor, nota){
    var n = el('div', 'ig-num' + (menor ? ' menor' : '')); n.appendChild(el('span', null, rotulo)); n.appendChild(el('b', null, valor));
    if (delt) n.appendChild(delt);
    if (nota) n.appendChild(el('small', null, nota));
    return n;
  }
  function textoDoPonto(p){
    var dia = diaSemana(p.data) + ', ' + diaCurto(p.data);
    if (p.estado === 'pendente') return { dia: dia, valor: p.motivo === 'antes' ? 'a clínica ainda não era fotografada' : 'a foto deste dia não foi tirada' };
    return { dia: dia, valor: numeroTxt(p.seguidores) + ' seguidores' };
  }
  // Seguidores por dia: linha com um ponto por dia que TEM foto; dia sem foto é faixa hachurada (nunca zero). O eixo não começa do zero (dito na chave).
  function graficoSeguidores(cont, serie){
    limpar(cont);
    var n = serie.length; if (!n) return;
    var g = igSerieDoGrafico(serie); if (!g.pontos.length) return;
    var W = Math.max(240, cont.clientWidth || 320), H = 178, mt = 12, mb = 26, mr = 8, esc = igEscala(g.min, g.max), ml = 34, i;
    esc.marcas.forEach(function(v){ ml = Math.max(ml, numeroTxt(v).length * 6.6 + 14); });
    var ch = H - mt - mb, slot = (W - ml - mr) / n, svg = sv('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Seguidores por dia, de ' + diaCurto(serie[0].data) + ' a ' + diaCurto(serie[n - 1].data) }, cont);
    function yDe(v){ return mt + ch - ((v - esc.piso) / (esc.topo - esc.piso)) * ch; }
    esc.marcas.forEach(function(v){ var y = yDe(v); sv('line', { x1: ml, x2: W - mr, y1: y, y2: y, 'class': 'gr' }, svg); sv('text', { x: ml - 8, y: y + 4, 'text-anchor': 'end', 'class': 'eixo' }, svg).textContent = numeroTxt(v); });
    // dias sem foto: faixa hachurada (um retângulo por trecho seguido)
    var ini = -1;
    for (i = 0; i <= n; i++) {
      var sem = i < n && serie[i].estado === 'pendente';
      if (sem && ini < 0) ini = i;
      if (!sem && ini >= 0) { sv('rect', { x: ml + ini * slot + 1, y: mt, width: Math.max(2, (i - ini) * slot - 2), height: ch, rx: 4, 'class': 'pend', style: 'animation:none' }, svg); ini = -1; }
    }
    // a linha liga só dias vizinhos (um buraco no meio quebra a linha)
    var d = '', anterior = -2;
    g.pontos.forEach(function(p){ var x = ml + p.i * slot + slot / 2, y = yDe(p.v); d += (p.i === anterior + 1 ? 'L' : 'M') + x + ' ' + y + ' '; anterior = p.i; });
    if (g.temLinha) sv('path', { d: d, 'class': 'ig-linha' }, svg);
    var dica = el('div', 'dica-g'); dica.hidden = true;
    var marcas = [], cada = Math.max(1, Math.ceil(n / Math.max(1, Math.floor((W - ml) / 46))));
    function mostrar(k, y){ var t = textoDoPonto(serie[k]); limpar(dica); dica.appendChild(el('b', null, t.dia)); dica.appendChild(el('span', null, t.valor)); dica.hidden = false; dica.style.left = Math.max(70, Math.min(W - 70, ml + k * slot + slot / 2)) + 'px'; dica.style.top = (y - 8) + 'px'; for (var b = 0; b < marcas.length; b++) { if (marcas[b]) marcas[b].setAttribute('class', 'ig-pt' + (b === k ? ' on' : '')); } }
    function esconder(){ dica.hidden = true; for (var b = 0; b < marcas.length; b++) { if (marcas[b]) marcas[b].setAttribute('class', 'ig-pt'); } }
    for (i = 0; i < n; i++) {
      (function(k){
        var p = serie[k], x = ml + k * slot + slot / 2, y = p.estado === 'ok' && typeof p.seguidores === 'number' ? yDe(p.seguidores) : mt + 14;
        if (p.estado === 'ok' && typeof p.seguidores === 'number') marcas[k] = sv('circle', { cx: x, cy: y, r: 3.6, 'class': 'ig-pt' }, svg);
        if (k % cada === 0 || k === n - 1 && (n - 1) % cada >= cada / 2) sv('text', { x: x, y: H - 7, 'text-anchor': 'middle', 'class': 'eixo' }, svg).textContent = diaCurto(p.data);
        var t = textoDoPonto(p), hit = sv('rect', { x: ml + k * slot, y: mt, width: slot, height: ch, 'class': 'hit', tabindex: '0', role: 'img', 'aria-label': t.dia + ': ' + t.valor }, svg);
        hit.addEventListener('mouseenter', function(){ mostrar(k, y); }); hit.addEventListener('focus', function(){ mostrar(k, y); }); hit.addEventListener('click', function(){ mostrar(k, y); });
        hit.addEventListener('mouseleave', esconder); hit.addEventListener('blur', esconder);
      })(i);
    }
    cont.appendChild(dica);
  }
  function chaveDoGraficoIg(g){
    var c = el('div', 'chave'), a = el('span'); a.appendChild(el('i', 'sw')); a.appendChild(el('span', null, 'Seguidores no dia (a escala não começa do zero)')); c.appendChild(a);
    var b = el('span'), s = sv('svg', { viewBox: '0 0 12 12', 'aria-hidden': 'true' }); sv('rect', { x: 0.5, y: 0.5, width: 11, height: 11, rx: 3, 'class': 'pend', style: 'animation:none' }, s); b.appendChild(s);
    b.appendChild(el('span', null, 'Dia sem foto (não é zero)')); c.appendChild(b);
    return c;
  }
  function tabelaDosSeguidores(serie){
    var d = el('details', 'tab'); d.appendChild(el('summary', null, 'Ver os números dia a dia'));
    var l = el('div', 'linhas-t');
    serie.forEach(function(p){ var r = el('div'); r.appendChild(el('span', null, diaSemana(p.data) + ' ' + diaCurto(p.data))); r.appendChild(el('b', null, p.estado === 'pendente' ? 'sem foto' : numeroTxt(p.seguidores))); l.appendChild(r); });
    d.appendChild(l); return d;
  }
  function desenharSerieDoInstagram(card, serieDaUnidade){
    if (!serieDaUnidade) return;
    var serie = serieDaUnidade.serie || [], g = igSerieDoGrafico(serie);
    card.appendChild(el('h3', 'sec-t', 'Seguidores por dia'));
    if (!g.comFoto) { card.appendChild(vazioComIcone('relogio', 'A foto diária de seguidores ainda não começou para esta clínica. O gráfico aparece a partir da primeira foto (uma por dia).', 'seco')); return; }
    if (!g.temLinha) card.appendChild(info('Só há ' + numeroTxt(g.comFoto) + ' dia com foto' + (serieDaUnidade.primeiraFoto ? ' (desde ' + diaCurto(serieDaUnidade.primeiraFoto) + ')' : '') + ': a linha aparece a partir do 2º dia. A Meta não guarda a história de seguidores; o servidor tira uma foto por dia.', 'leve'));
    var box = el('div', 'graf'); card.appendChild(box);
    GRAFICOS.push(function(){ graficoSeguidores(box, serie); });
    card.appendChild(chaveDoGraficoIg(g)); card.appendChild(tabelaDosSeguidores(serie));
  }
  // O botão «Ligar alcance e visualizações»: pede o endereço de autorização à API (só GET, com o login do CRM de quem clicou) e abre o login do Instagram numa janela NOVA
  // (ele não roda dentro do iframe do CRM). Só a administradora da conta vê o botão; quem manda é o servidor (os outros levam 403).
  function botaoLigarAlcance(slug, rotulo){
    var caixa = el('div'), b = el('button', 'bt', rotulo), msg = el('p', 'info aten');
    b.type = 'button'; b.style.marginLeft = '0'; b.style.marginTop = '10px'; msg.hidden = true;
    function falhar(w){ b.disabled = false; if (w) { try { w.close(); } catch (e) {} } limpar(msg); msg.appendChild(el('span', null, TEXTO_IG_LIGAR_FALHOU)); msg.hidden = false; }
    b.onclick = function(){
      b.disabled = true; msg.hidden = true;
      var w = null; try { w = window.open('about:blank', '_blank'); if (w) w.opener = null; } catch (e) { w = null; }
      fetch(comConta('/api/v1/instagram/conectar?unidade=' + encodeURIComponent(slug)), { method: 'GET', headers: cab() }).then(function(r){
        return r.json().then(function(j){ return { ok: r.ok, j: j }; }, function(){ return { ok: false, j: null }; });
      }).then(function(x){
        // só o endereço de autorização do Instagram é aberto (nada que o servidor mande de outro lugar)
        if (!(x.ok && x.j && typeof x.j.url === 'string' && x.j.url.indexOf('https://www.instagram.com/oauth/authorize?') === 0)) return falhar(w);
        b.disabled = false;
        if (w) { w.location.href = x.j.url; } else { window.open(x.j.url, '_blank', 'noopener'); }
        limpar(msg); msg.appendChild(el('span', null, TEXTO_IG_LIGAR_ABRIU)); msg.hidden = false;
      }, function(){ falhar(w); });
    };
    caixa.appendChild(b); caixa.appendChild(msg);
    return caixa;
  }
  function desenharAlcance(card, ins, cx, slug){
    card.appendChild(el('h3', 'sec-t', 'Alcance e visualizações'));
    var pode = !!(cx && cx.disponivel && cx.podeConectar);
    if (!ins || ins.estado !== 'ok') {
      var sem = ins && ins.estado === 'sem_permissao', recon = !!(cx && cx.estado === 'reconectar');
      var txt = sem ? (recon ? TEXTO_IG_RECONECTAR_ALCANCE : pode ? TEXTO_IG_SEM_ALCANCE_ADMIN : cx && cx.disponivel ? TEXTO_IG_SEM_ALCANCE_OUTROS : TEXTO_IG_SEM_ALCANCE) : ins && ins.estado === 'periodo_vazio' ? 'Ainda não há alcance para este período: ele acabou de começar.' : TEXTO_IG.meta_indisponivel;
      card.appendChild(vazioComIcone(sem ? 'alerta' : 'relogio', txt, 'seco'));
      if (sem && pode) card.appendChild(botaoLigarAlcance(slug, recon ? 'Ligar o alcance de novo' : 'Ligar alcance e visualizações'));
      return;
    }
    if (cx && cx.origemDoToken === 'proprio' && cx.expiraEm) card.appendChild(info('Alcance ligado pela administradora da conta. A conexão vale até ' + diaCurto(String(cx.expiraEm).slice(0, 10)) + ' e é renovada sozinha.', 'leve'));
    if (cx && cx.origemDoToken === 'proprio' && cx.verificada === false) card.appendChild(info('Esta conexão não pôde ser conferida com o Instagram do CRM: confirme que é o Instagram da clínica.', 'aten'));
    var m = ins.metricas || {}, v = ins.variacaoPct || {}, g = el('div', 'ig-grade');
    g.appendChild(igNumero('Alcance (pessoas diferentes)', numeroTxt(m.alcance), igDelta(v.alcance)));
    g.appendChild(igNumero('Visualizações', numeroTxt(m.visualizacoes), igDelta(v.visualizacoes)));
    g.appendChild(igNumero('Interações', numeroTxt(m.interacoes), igDelta(v.interacoes)));
    g.appendChild(igNumero('Contas que interagiram', numeroTxt(m.contasEngajadas), igDelta(v.contasEngajadas), true));
    g.appendChild(igNumero('Toques nos links do perfil', numeroTxt(m.cliquesNoPerfil), igDelta(v.cliquesNoPerfil), true));
    card.appendChild(g);
    if (ins.periodo && ins.periodo.recortado) card.appendChild(info('A Meta entrega alcance de no máximo 30 dias por consulta: estes números valem de ' + diaCurto(ins.periodo.de) + ' a ' + diaCurto(ins.periodo.ate) + '.', 'leve'));
  }
  function desenharPostsDoInstagram(card, postsDaUnidade){
    card.appendChild(el('h3', 'sec-t', 'Posts que mais funcionaram'));
    // sem a lista (não conectado, ou a Meta falhou): diz o PORQUÊ, nunca «nenhum post neste período» (isso seria afirmar um zero que ninguém contou)
    if (!postsDaUnidade || !postsDaUnidade.posts) {
      var sp = postsDaUnidade ? situacaoDoInstagram({ estado: postsDaUnidade.estado, codigo: postsDaUnidade.codigo }) : null;
      card.appendChild(vazioComIcone(sp && sp.classe === 'ruim' ? 'alerta' : 'relogio', sp ? sp.texto : TEXTO_IG.meta_indisponivel, 'seco'));
      return;
    }
    var lista = postsDaUnidade.posts;
    if (!lista.length) { card.appendChild(vazioComIcone('camera', 'Nenhum post neste período.')); return; }
    var maior = 0, agora = Date.now(); lista.forEach(function(p){ if (p.engajamento > maior) maior = p.engajamento; });
    lista.forEach(function(p){
      var r = el('div', 'ig-post'), mini = el('div', 'ig-mini');
      if (igMiniaturaViva(p.miniatura, agora)) { var im = document.createElement('img'); im.alt = ''; im.loading = 'lazy'; im.referrerPolicy = 'no-referrer'; im.src = p.miniatura.url; im.onerror = function(){ limpar(mini); mini.appendChild(icone('camera')); }; mini.appendChild(im); }
      else mini.appendChild(icone('camera'));
      r.appendChild(mini);
      var meio = el('div'), tit = el('div', 'ig-tit'); tit.appendChild(el('span', null, igFormatoTxt(p)));
      if (p.link) { var a = document.createElement('a'); a.href = p.link; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = 'Ver no Instagram'; tit.appendChild(a); }
      meio.appendChild(tit);
      meio.appendChild(el('div', 'ig-sub', (p.data ? igDiaDoPost(p.data) + ' · ' : '') + (p.curtidasOcultas ? 'curtidas escondidas · ' : numeroTxt(p.curtidas) + ' curtidas · ') + numeroTxt(p.comentarios) + ' comentários'));
      var bar = el('div', 'ig-barra'), fill = document.createElement('i'); fill.style.width = (maior > 0 ? Math.max(2, Math.round((p.engajamento / maior) * 100)) : 0) + '%'; bar.appendChild(fill); meio.appendChild(bar);
      r.appendChild(meio);
      var eng = el('div', 'ig-eng'); eng.appendChild(el('b', null, numeroTxt(p.engajamento))); eng.appendChild(el('small', null, 'curtidas + comentários')); r.appendChild(eng);
      card.appendChild(r);
    });
    if (postsDaUnidade.completo === false) card.appendChild(info('A lista cobre só os 50 posts mais recentes; pode haver posts mais antigos dentro do período.', 'leve'));
  }
  function desenharInstagram(resumo, serie, posts){
    estiloDoInstagram();
    var box = limpar($('conteudo')), un = (resumo.dados && resumo.dados.unidades) || [], porSlug = function(r){ var m = {}; if (r && r.dados) (r.dados.unidades || []).forEach(function(u){ m[u.unidade] = u; }); return m; };
    var serieDe = porSlug(serie), postsDe = porSlug(posts), anterior = null;
    cabecalho(resumo.periodo, anterior);
    un.forEach(function(u){
      var card = el('div', 'painel'), top = el('div', 'clinica-topo'), s = situacaoDoInstagram({ estado: u.estado, codigo: u.codigo });
      top.appendChild(el('h2', null, u.nome)); top.appendChild(selo(u.perfil ? (u.codigo === 'instagram_sem_permissao_insights' ? 'Sem alcance' : 'Conectado') : s.rotulo, u.perfil ? (u.codigo ? 'seco' : 'vivo') : s.classe)); card.appendChild(top);
      if (!u.perfil) {
        card.appendChild(vazioComIcone(s.classe === 'ruim' ? 'alerta' : 'ligar', s.texto, s.classe === 'ruim' ? 'ruim' : s.classe === 'seco' ? 'seco' : ''));
        // a conexão própria resolve também estes casos (sem Instagram no CRM, conexão vencida, conta com várias unidades): a administradora pode ligar direto daqui (menos quando é falha passageira da Meta)
        var cx0 = u.conexaoDoAlcance, passageira = u.codigo === 'meta_indisponivel' || u.codigo === 'meta_limite';
        if (cx0 && cx0.disponivel && cx0.podeConectar && !passageira) {
          card.appendChild(info('A administradora da conta também pode ligar o Instagram desta clínica direto por aqui, já com alcance e visualizações.', 'leve'));
          card.appendChild(botaoLigarAlcance(u.unidade, cx0.estado === 'reconectar' ? 'Ligar o Instagram de novo' : 'Ligar o Instagram desta clínica'));
        }
        box.appendChild(card); return;
      }
      var g = el('div', 'ig-grade'), vz = u.seguidores && u.seguidores.variacao;
      g.appendChild(igNumero('Seguidores', numeroTxt(u.perfil.seguidores), null, false, igVariacaoTxt(vz)));
      g.appendChild(igNumero('Seguindo', numeroTxt(u.perfil.seguindo)));
      g.appendChild(igNumero('Posts publicados', numeroTxt(u.perfil.posts)));
      card.appendChild(g);
      desenharAlcance(card, u.insights, u.conexaoDoAlcance, u.unidade);
      desenharSerieDoInstagram(card, serieDe[u.unidade]);
      desenharPostsDoInstagram(card, postsDe[u.unidade] || null);
      box.appendChild(card);
    });
    if (!un.length) box.appendChild(vazioComIcone('camera', 'Nenhuma clínica nesta conta.'));
    box.appendChild(el('p', 'nota-fim', 'Seguidores, posts e curtidas vêm do Instagram da clínica conectado ao CRM. A variação e o gráfico de seguidores vêm de uma foto tirada uma vez por dia (a Meta só guarda 30 dias). Dia sem foto aparece hachurado, nunca como zero. O endereço das imagens vence depois de um tempo: é só tocar em «Atualizar».'));
  }`;

/** Troca o marcador pela cópia única. */
export const comInstagramNaPagina = (html: string): string => html.split(MARCADOR_DO_INSTAGRAM).join(INSTAGRAM_NA_PAGINA_JS);
