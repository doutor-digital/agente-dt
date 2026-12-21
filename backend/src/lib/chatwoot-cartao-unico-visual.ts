/**
 * UM CARTÃO POR PESSOA — a TELA (visual aprovado pelo João em 15/12/2026, prévia «cartão único» limpa).
 *
 * O cartão em si (etapa e campos iguais nas duas conversas da pessoa) é feito pela automação `chatwoot-cartao-unico` (#782). Aqui é a APARÊNCIA: a pessoa que fala pelo número oficial (Kapso, «0153») e
 * pelo não oficial (Evolution, «5883») é UM cartão só. Nada de conversa nova: cada número continua sendo uma conversa do Chatwoot, a tela é que as mostra como uma.
 *  - ESCOLHER O NÚMERO = trocar a conversa por baixo (router), nunca «Nova conversa». A barra «Enviar por» é a de sempre (chatwoot-modo-whatsapp.ts, `barraVia`), só com os rótulos «API oficial · 0153» e
 *    «API não oficial · 5883»; o clique no outro número chama `window.__ddCartaoUnico.trocar(caixa)` (a 1ª linha de `abrirNovaConversa`). O compositor é o NATIVO da conversa aberta: anexo, áudio, modelo da Meta,
 *    nota privada, responder, janela de 24 h, tudo igual. Sem conversa ABERTA da pessoa no outro número, `trocar` devolve false e fica «Nova conversa», como hoje.
 *  - O NÚMERO QUE JÁ VEM ESCOLHIDO é o último que o PACIENTE usou: ao entrar no cartão (vindo de outra pessoa ou da lista) a tela vai para a conversa onde ele escreveu por último (router.replace, uma vez,
 *    só nos primeiros 10 s, nunca com texto já digitado). Quem trocou o número de propósito não é puxado de volta.
 *  - LINHA DO TEMPO MISTURADA: as mensagens da OUTRA conversa entram entre as nativas, na posição do horário, com o balão igual ao nativo (mesmas classes) e, ao lado da hora, a etiqueta «API oficial» (verde)
 *    ou «API não oficial» (amarelo) — nas nativas também. Anexo: imagem com miniatura, áudio e vídeo tocáveis, arquivo como link. As da outra conversa são SÓ LEITURA (responder/citar e o menu da mensagem
 *    são das nativas). Rolou para cima: carrega mais da outra conversa (`before`). Mensagem nova na outra conversa aparece sozinha (o estado do Chatwoot avisa pelo websocket; senão, leitura a cada 7–20 s).
 *  - LISTA: UMA linha por pessoa (a da conversa mais recente), com «API oficial 0153 · API não oficial 5883» no lugar do rótulo de 1 número e as NÃO LIDAS DAS DUAS somadas na bolinha: quem escreveu no
 *    outro número nunca some da vista. A linha da lista é achada pelo COMPONENTE Vue (`props.chat.id`), nunca por texto. Clicar na linha abre a conversa do último número que o paciente usou.
 *  - Marcar como lida: com o cartão aberto e as mensagens do outro número na tela, a tela chama `update_last_seen` DA OUTRA conversa (a mesma chamada que o Chatwoot faz ao abrir uma), senão a bolinha
 *    do outro número ficaria acesa para sempre. É a ÚNICA escrita deste bloco; nunca envia mensagem.
 *  - TELA DE CONVERSAS DO CONTATO (rota /contacts/<id>…): esconde SÓ as linhas das conversas RESOLVIDAS (nunca as abertas), e só as que casam com uma conversa resolvida só (como no #784).
 *  - Todo texto da outra conversa entra por `textContent`/`createTextNode` (nunca innerHTML).
 *
 * Chaves: o bloco SÓ entra no `menu.js` com `CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS` (ids de conta) E com pelo menos um par em `CHATWOOT_CARTAO_UNICO_CAIXAS` (`slug:2+10`, a mesma variável da automação #782:
 * só os pares de caixas dela são unidos). Vazio = nada muda, nem um byte; só na aparência «WhatsApp Web» (`html[data-dd-wap]`). As contas e os pares vão dentro do script. LIGUE DEPOIS da automação
 * `chatwoot-cartao-unico` (senão as duas conversas teriam cartões diferentes). Bloco INDEPENDENTE (`;try{ … }catch(e){}`).
 */

import { paresDoCartaoUnicoNaLista } from './chatwoot-cartao-unico-caixas.js';

/** As contas do Chatwoot com a tela ligada (`CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS`): ids inteiros positivos, únicos; lixo é ignorado. Vazio/ausente (padrão) = desligada em todas. */
export function contasDoCartaoUnicoVisual(env: NodeJS.ProcessEnv = process.env): number[] {
  return [...new Set(String(env.CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS ?? '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0))];
}

/** Os pares de caixas unidos (`CHATWOOT_CARTAO_UNICO_CAIXAS`, a mesma variável da automação #782). */
export function paresDoCartaoUnicoVisual(env: NodeJS.ProcessEnv = process.env): number[][] {
  return paresDoCartaoUnicoNaLista(env.CHATWOOT_CARTAO_UNICO_CAIXAS);
}

/**
 * A lógica PURA (sem DOM), testável: devolve um objeto de funções. Sem crases nem «${» aqui dentro (String.raw).
 * `caixas`: { [inbox_id]: { tipo: 'of'|'no'|'', nome, quatro, texto, ponto } } vindo de `rotuloDaCaixa`. `pares`: [[2, 10], …].
 */
export const LOGICA_CARTAO_UNICO_VISUAL_JS = String.raw`
  function ultimos4(nome){ var m = /(\d{4})(?!.*\d)/.exec(String(nome == null ? '' : nome)); return m ? m[1] : ''; }
  // pelo TIPO do canal: Channel::Whatsapp (Kapso) = «API oficial»; Channel::Api (Evolution) = «API não oficial»; mais os 4 últimos dígitos do número da caixa
  function rotuloDaCaixa(inbox){
    var nome = String((inbox && inbox.name) || ''), canal = String((inbox && inbox.channel_type) || '');
    var q = ultimos4((inbox && inbox.phone_number) || nome);
    var tipo = canal === 'Channel::Whatsapp' ? 'of' : canal === 'Channel::Api' ? 'no' : '';
    var rot = tipo === 'of' ? 'API oficial' : tipo === 'no' ? 'API não oficial' : (nome.replace(/\s+/g, ' ').trim() || 'WhatsApp');
    return { tipo: tipo, nome: rot, quatro: q, texto: rot + (q ? ' ' + q : ''), ponto: rot + (q ? ' · ' + q : '') };
  }
  function parDaCaixa(pares, caixa){
    for (var i = 0; i < (pares || []).length; i++) if ((pares[i] || []).indexOf(Number(caixa)) >= 0) return pares[i];
    return null;
  }
  function ehGrupo(c){
    var s = (c && c.meta && c.meta.sender) || {}, ad = (c && c.additional_attributes) || {};
    return /@g\.us$/i.test(String(s.identifier || '')) || String(ad.type || '').toLowerCase() === 'group' || ad.group === true;
  }
  function aberta(c){ return !!c && c.status !== 'resolved' && !ehGrupo(c); }
  function atividade(c){ return Number(c && c.last_activity_at) || 0; }
  // as conversas ABERTAS da pessoa nas caixas do par, a mais recente de cada caixa, da mais recente para a mais antiga; menos de 2 caixas = [] (não há o que unir)
  function grupoDaPessoa(convs, par){
    var porCaixa = {}, i, c, k, lista = [];
    if (!par) return [];
    for (i = 0; i < (convs || []).length; i++) {
      c = convs[i]; if (!aberta(c) || par.indexOf(Number(c.inbox_id)) < 0) continue;
      k = String(c.inbox_id); if (!porCaixa[k] || atividade(c) > atividade(porCaixa[k]) || (atividade(c) === atividade(porCaixa[k]) && Number(c.id) > Number(porCaixa[k].id))) porCaixa[k] = c;
    }
    for (k in porCaixa) if (Object.prototype.hasOwnProperty.call(porCaixa, k)) lista.push(porCaixa[k]);
    lista.sort(function(a, b){ return atividade(b) - atividade(a) || Number(b.id) - Number(a.id); });
    return lista.length >= 2 ? lista : [];
  }
  // os grupos de pessoas (contato) dentro das conversas que a tela tem: só pessoa com conversa ABERTA em 2 ou mais caixas do MESMO par
  function gruposDaLista(convs, pares){
    var porPessoa = {}, i, c, id, saida = [], k, p, g;
    for (i = 0; i < (convs || []).length; i++) {
      c = convs[i]; id = c && c.meta && c.meta.sender && c.meta.sender.id; if (!id) continue;
      (porPessoa[id] = porPessoa[id] || []).push(c);
    }
    for (k in porPessoa) if (Object.prototype.hasOwnProperty.call(porPessoa, k)) for (p = 0; p < (pares || []).length; p++) { g = grupoDaPessoa(porPessoa[k], pares[p]); if (g.length) saida.push(g); }
    return saida;
  }
  // A PESSOA NA LISTA, NO FILTRO E NA BUSCA (21/12): UMA linha, também quando uma das conversas está ARQUIVADA (o cartão aberto continua só com as abertas, acima). Vale as conversas que a tela já tem
  // (numa lista filtrada ou na busca, só as que casam): a que fica é a ABERTA (a que a equipe atende) e, entre iguais, a mais recente; se só uma casa, a pessoa aparece por ela (nunca some).
  function melhorDaCaixa(a, b){
    var ab = a.status !== 'resolved', bb = b.status !== 'resolved';
    if (ab !== bb) return ab ? a : b;
    return atividade(b) > atividade(a) || (atividade(b) === atividade(a) && Number(b.id) > Number(a.id)) ? b : a;
  }
  function grupoDaPessoaNaLista(convs, par){
    var porCaixa = {}, i, c, k, lista = [];
    if (!par) return [];
    for (i = 0; i < (convs || []).length; i++) {
      c = convs[i]; if (!c || ehGrupo(c) || par.indexOf(Number(c.inbox_id)) < 0) continue;
      k = String(c.inbox_id); porCaixa[k] = porCaixa[k] ? melhorDaCaixa(porCaixa[k], c) : c;
    }
    for (k in porCaixa) if (Object.prototype.hasOwnProperty.call(porCaixa, k)) lista.push(porCaixa[k]);
    lista.sort(function(a, b){ var x = a.status !== 'resolved', y = b.status !== 'resolved'; return x !== y ? (x ? -1 : 1) : atividade(b) - atividade(a) || Number(b.id) - Number(a.id); });
    return lista.length >= 2 ? lista : [];
  }
  function gruposDaListaVista(convs, pares){
    var porPessoa = {}, i, c, id, saida = [], k, p, g;
    for (i = 0; i < (convs || []).length; i++) {
      c = convs[i]; id = c && c.meta && c.meta.sender && c.meta.sender.id; if (!id) continue;
      (porPessoa[id] = porPessoa[id] || []).push(c);
    }
    for (k in porPessoa) if (Object.prototype.hasOwnProperty.call(porPessoa, k)) for (p = 0; p < (pares || []).length; p++) { g = grupoDaPessoaNaLista(porPessoa[k], pares[p]); if (g.length) saida.push(g); }
    return saida;
  }
  // a BUSCA (/search): itens = [{ id, contato, caixa, quando, status }] (um por conversa achada). Por pessoa com 2 ou mais caixas do MESMO par: fica UMA (as outras somem) e o rótulo mostra as caixas.
  // A regra é a da lista: a ABERTA (a que a equipe atende) primeiro; entre iguais, a de maior «quando». SEM o status de uma das conversas do par (a busca nem sempre o traz) NÃO se esconde nada: a pessoa aparece como está.
  // Quem tem uma conversa só (ou nas caixas de pares diferentes) e resultado sem contato (nem se sabe se é a mesma pessoa) ficam como estão: nada some sem outra linha da mesma pessoa à vista.
  function statusConhecido(x){ return typeof x.status === 'string' && x.status !== ''; }
  function melhorDaBusca(a, b){
    var ab = a.status !== 'resolved', bb = b.status !== 'resolved';
    if (ab !== bb) return ab ? a : b;
    return Number(b.quando) > Number(a.quando) || (Number(b.quando) === Number(a.quando) && Number(b.id) > Number(a.id)) ? b : a;
  }
  function gruposDaBusca(itens, pares){
    var porPessoa = {}, i, it, saida = [], k, p, par, doPar, porCaixa, c, lista, fica, esconde, caixas;
    for (i = 0; i < (itens || []).length; i++) { it = itens[i]; if (!it || !it.contato) continue; (porPessoa[it.contato] = porPessoa[it.contato] || []).push(it); }
    for (k in porPessoa) if (Object.prototype.hasOwnProperty.call(porPessoa, k)) for (p = 0; p < (pares || []).length; p++) {
      par = pares[p]; doPar = porPessoa[k].filter(function(x){ return par.indexOf(Number(x.caixa)) >= 0; }); porCaixa = {};
      for (i = 0; i < doPar.length; i++) { c = doPar[i]; porCaixa[c.caixa] = porCaixa[c.caixa] ? melhorDaBusca(porCaixa[c.caixa], c) : c; }
      lista = []; for (var cx in porCaixa) if (Object.prototype.hasOwnProperty.call(porCaixa, cx)) lista.push(porCaixa[cx]);
      if (lista.length < 2) continue;
      if (!doPar.every(statusConhecido)) continue; // sem saber quem está aberta e quem está arquivada, não se escolhe (podia esconder a aberta e mostrar a arquivada)
      lista.sort(function(a, b){ return melhorDaBusca(a, b) === a ? -1 : 1; });
      fica = lista[0].id; esconde = doPar.filter(function(x){ return x.id !== fica; }).map(function(x){ return x.id; }); caixas = lista.map(function(x){ return x.caixa; });
      saida.push({ fica: fica, esconde: esconde, caixas: caixas });
    }
    return saida;
  }
  // o rótulo das caixas de um grupo da busca («API oficial 0153 · API não oficial 5883»); caixa desconhecida fica de fora
  function rotuloDasCaixas(ids, caixas){
    var l = [], i, cx; for (i = 0; i < (ids || []).length; i++) { cx = caixas && caixas[ids[i]]; if (cx) l.push(cx); }
    l.sort(function(a, b){ return (a.tipo === 'of' ? 0 : 1) - (b.tipo === 'of' ? 0 : 1); });
    return l.map(function(x){ return x.texto; }).join(' · ');
  }
  // a lista: fica a linha da conversa MAIS RECENTE (grupo[0]); as outras somem; a que fica soma as não lidas de TODAS (quem escreveu no outro número nunca some da vista).
  // GUARDA (a do #784): só esconde se a linha que FICA está desenhada agora (linhasPresentes = { [id da conversa]: true } das linhas que a tela mostra): numa lista filtrada
  // («Minhas», uma caixa, uma pasta) ou virtual, a que ficaria pode não estar lá, e esconder a outra faria a pessoa sumir. Sem a que fica na tela: null (as duas ficam como estão).
  function decidirLista(grupo, linhasPresentes){
    if (!grupo || grupo.length < 2) return null;
    if (!linhasPresentes || !linhasPresentes[grupo[0].id]) return null;
    var esconder = [], soma = 0, i;
    for (i = 0; i < grupo.length; i++) { soma += Math.max(0, Number(grupo[i].unread_count) || 0); if (i > 0 && linhasPresentes[grupo[i].id]) esconder.push(grupo[i].id); }
    return { mostrar: grupo[0].id, esconder: esconder, naoLidas: soma };
  }
  // a bolinha da linha que fica quando a conversa dela não tem não lida própria: leva a MESMA classe da nativa (bg-n-teal-9), porque o chip «Não lidas»
  // (chatwoot-aparencia-filtros.ts) esconde toda linha sem span.bg-n-teal-9 — a pessoa com recado no outro número não pode sumir nesse chip
  var CLASSE_BADGE = 'dd-cu-badge bg-n-teal-9';
  // o que fazer com a bolinha: 'nenhuma' (soma zero), 'nativa' (a linha já tem a dela: o número vai no atributo se a soma for outra), 'nossa' (a linha não tem: criamos)
  function planoDaBolinha(soma, temNativa){ return !(soma > 0) ? 'nenhuma' : temNativa ? 'nativa' : 'nossa'; }
  // a seleção, passo a passo (o Chatwoot muda a ROTA antes da LOJA: no ciclo do meio rota e loja discordam, e nada pode ser zerado ali).
  // est = { sel, pessoa, trocaPara } (o que a tela sabe); rotaId = id da conversa na URL (ou null); sel = { id, pessoa } da loja (ou null).
  // 'nada' | 'sair' (saiu de toda conversa: zera tudo) | 'esperar' (rota e loja discordam: só limpa o que é desenhado, NÃO zera pessoa nem trocaPara) | 'igual' | 'entrar'
  function passoDaSelecao(est, rotaId, sel){
    if (!rotaId) return { acao: est.sel == null ? 'nada' : 'sair' };
    if (!sel || sel.id !== rotaId) return { acao: est.sel == null ? 'nada' : 'esperar' };
    if (est.sel === sel.id) return { acao: 'igual' };
    return { acao: 'entrar', entrouNovo: est.pessoa !== sel.pessoa && est.trocaPara !== sel.id };
  }
  // a linha que fica ganhou «active» de nós quando a conversa aberta é a da outra linha; ao desfazer, só se tira o que é nosso e a linha NÃO virou a seleção de verdade (o «active» é do Vue)
  // Sem seleção (selId nulo/zero/vazio: desmontou, trocou de aparência ou de conta) TODA marca nossa sai: Number(null) e Number(0) são iguais, então o nulo é tratado antes.
  function tirarAtiva(idDaLinha, selId){ if (selId == null || selId === '' || !(Number(selId) > 0)) return true; return Number(idDaLinha) !== Number(selId); }
  // a rota da outra conversa: mantém o caminho de agora (etiqueta, equipe, pasta, menções…) e a busca, trocando SÓ o id. Só sob o filtro de uma CAIXA (/inbox/N/…) vai para a rota da conta:
  // a conversa do outro número não pertence à lista daquela caixa.
  function rotaDaConversa(pathname, search, conta, id){
    var p = String(pathname || ''), noConta = '/app/accounts/' + conta + '/conversations/' + id;
    if (/\/inbox\/\d+(\/|$)/.test(p) || !/\/conversations\/\d+/.test(p)) return noConta;
    return p.replace(/(\/conversations\/)\d+/, '$1' + id) + String(search || '');
  }
  // o «Enviar por» para a pessoa com 1 conversa lida: uma conversa ABERTA dela no outro número que a loja já tem (chegou depois da última leitura) também vale
  function acharAlvo(grupo, convsDaLoja, pessoa, caixa, selId){
    var i, c;
    for (i = 0; i < (grupo || []).length; i++) if (Number(grupo[i].inbox_id) === Number(caixa) && grupo[i].id !== selId) return grupo[i];
    var melhor = null;
    for (i = 0; i < (convsDaLoja || []).length; i++) {
      c = convsDaLoja[i];
      if (!aberta(c) || c.id === selId || Number(c.inbox_id) !== Number(caixa) || !(c.meta && c.meta.sender && String(c.meta.sender.id) === String(pessoa))) continue;
      if (!melhor || atividade(c) > atividade(melhor)) melhor = c;
    }
    return melhor;
  }
  // a outra conversa só é relida de tempos em tempos: com a pessoa em 2 caixas, 7 s (20 s depois de 3 min parado); pessoa com uma caixa só, 60 s
  function intervaloDeLeitura(temGrupo, agora, mudouEm){ return !temGrupo ? 60000 : (agora - mudouEm < 180000 ? 7000 : 20000); }
  // «API oficial 0153 · API não oficial 5883»: a oficial primeiro, uma vez por caixa
  function rotuloDaLinha(grupo, caixas){
    var vistas = {}, l = [], i, cx;
    for (i = 0; i < (grupo || []).length; i++) { cx = caixas && caixas[grupo[i].inbox_id]; if (cx && !vistas[grupo[i].inbox_id]) { vistas[grupo[i].inbox_id] = 1; l.push(cx); } }
    l.sort(function(a, b){ return (a.tipo === 'of' ? 0 : 1) - (b.tipo === 'of' ? 0 : 1); });
    return l.map(function(x){ return x.texto; }).join(' · ');
  }
  // o número que já vem escolhido: a conversa onde o PACIENTE escreveu por último (itens = [{ id, entrada: carimbo da última mensagem dele, atividade }]); ninguém escreveu = a mais recente
  function numeroPadrao(itens){
    var melhor = null, i, x;
    for (i = 0; i < (itens || []).length; i++) {
      x = itens[i]; if (!(Number(x.entrada) > 0)) continue;
      if (!melhor || Number(x.entrada) > Number(melhor.entrada) || (Number(x.entrada) === Number(melhor.entrada) && Number(x.atividade) > Number(melhor.atividade))) melhor = x;
    }
    if (melhor) return melhor.id;
    for (i = 0; i < (itens || []).length; i++) { x = itens[i]; if (!melhor || Number(x.atividade) > Number(melhor.atividade)) melhor = x; }
    return melhor ? melhor.id : null;
  }
  var EMOJI = /^[\p{Extended_Pictographic}‍️\s]{1,16}$/u;
  function urlSegura(u){ return /^(https?:)?\/\//i.test(String(u || '')) || /^\/(?!\/)/.test(String(u || '')); }
  function tipoDoAnexo(a){ var t = String((a && a.file_type) || ''); return t === 'image' || t === 'audio' || t === 'video' ? t : 'file'; }
  // as mensagens de uma conversa como a tela as desenha: públicas e notas de gente (a nota do robô, a atividade, a apagada e a reação soltas nunca), em ordem de horário
  function mensagensDaOutra(payload){
    var l = [], i, m, ca, priv, quem, anexos, texto, j, a, url;
    for (i = 0; i < (payload || []).length; i++) {
      m = payload[i]; if (!m || (m.message_type !== 0 && m.message_type !== 1)) continue;
      ca = m.content_attributes || {}; if (ca.deleted) continue;
      priv = m.private === true; quem = String((m.sender && m.sender.name) || '');
      if (priv && (!m.sender || m.sender.type !== 'user' || /rob[oô] autom/i.test(quem))) continue; // nota privada só de gente da equipe (nunca de robô, conector ou sem autor)
      texto = String(m.content == null ? '' : m.content);
      anexos = [];
      for (j = 0; j < (m.attachments || []).length; j++) {
        a = m.attachments[j]; url = a && (a.data_url || a.thumb_url || '');
        if (urlSegura(url)) anexos.push({ tipo: tipoDoAnexo(a), url: String(a.data_url || a.thumb_url), thumb: urlSegura(a.thumb_url) ? String(a.thumb_url) : '', nome: String((a.extension ? 'arquivo.' + a.extension : '') || 'arquivo') });
      }
      if (!texto.trim() && !anexos.length) continue;
      if (!priv && ca.in_reply_to && !anexos.length && EMOJI.test(texto)) continue;
      l.push({ id: Number(m.id), entrada: m.message_type === 0, nota: priv, texto: texto, anexos: anexos, quando: Number(m.created_at) || 0, nome: quem });
    }
    l.sort(function(a, b){ return a.quando - b.quando || a.id - b.id; });
    return l;
  }
  // a janela: da outra conversa só aparece o que está dentro do trecho que a nativa já carregou (da mais antiga nativa para a frente); nativa TODA carregada = tudo o que já veio da outra
  function visiveisDaOutra(lista, nativaMaisAntiga, nativaTodaCarregada){
    var o = [], i;
    if (!nativaTodaCarregada && !(Number(nativaMaisAntiga) > 0)) return o;
    for (i = 0; i < (lista || []).length; i++) if (nativaTodaCarregada || lista[i].quando >= nativaMaisAntiga) o.push(lista[i]);
    return o;
  }
  // buscar mais da outra? Sempre a 1ª página; depois, até cobrir o início do trecho nativo (teto 10 páginas); nativa toda carregada = só a 1ª (o resto vem ao rolar para cima)
  function precisaMais(o, nativaMaisAntiga, nativaTodaCarregada){
    if (!o || o.fim) return false;
    if (!(o.paginas > 0)) return true;
    if (nativaTodaCarregada || !(Number(nativaMaisAntiga) > 0)) return false;
    if (o.paginas >= 10) return false;
    return !(Number(o.maisAntiga) > 0) || o.maisAntiga > nativaMaisAntiga;
  }
  // posição na linha do tempo: para cada mensagem da outra, o índice da PRIMEIRA nativa mais nova que ela (ela entra antes); igual vai depois; nenhuma mais nova = nativas.length (no fim)
  function ancoras(carimbosNativos, outras){
    var r = [], i, j, achou;
    for (i = 0; i < outras.length; i++) {
      achou = carimbosNativos.length;
      for (j = 0; j < carimbosNativos.length; j++) if (carimbosNativos[j] > outras[i].quando) { achou = j; break; }
      r.push(achou);
    }
    return r;
  }
  function chaveDia(ts){ var d = new Date(Number(ts) * 1000); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); }
  // quem leva o rótulo do dia: a 1ª VISÍVEL de cada dia (itens = [{ ts, visivel }] na ordem da tela)
  function planoDosDias(itens){
    var anterior = null, r = [], i, k;
    for (i = 0; i < (itens || []).length; i++) {
      if (!itens[i].visivel || !(Number(itens[i].ts) > 0)) { r.push(false); continue; }
      k = chaveDia(itens[i].ts); r.push(k !== anterior); anterior = k;
    }
    return r;
  }
  function rotuloDoDia(ts, agoraMs, idioma){
    var d = new Date(Number(ts) * 1000), a = new Date(agoraMs);
    function inicio(x){ return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(); }
    function cap(t){ return t ? t.charAt(0).toUpperCase() + t.slice(1) : t; }
    try {
      var dif = Math.round((inicio(a) - inicio(d)) / 86400000);
      if (dif === 0 || dif === 1) return cap(new Intl.RelativeTimeFormat(idioma, { numeric: 'auto' }).format(-dif, 'day'));
      if (dif > 1 && dif < 7) return cap(new Intl.DateTimeFormat(idioma, { weekday: 'long' }).format(d));
      return new Intl.DateTimeFormat(idioma, { day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
    } catch (e) { return d.toLocaleDateString(); }
  }
  function iniciais(nome){
    var p = String(nome || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
    return ((p[0] || '').charAt(0) + (p.length > 1 ? p[p.length - 1].charAt(0) : '')).toUpperCase();
  }
  // ── a tela do contato (como no #784): casar a linha com UMA conversa resolvida pelo nome + final do número + prévia ──
  function limpar(t){ return String(t == null ? '' : t).replace(/\s+/g, ' ').trim().toLowerCase(); }
  var PREVIA_MIN = 7; // prévia curta («oi», «ok», «imagem») não identifica conversa nenhuma
  function previa(c){ var m = c && c.last_non_activity_message; return limpar(m && m.content).slice(0, 24); }
  function casa(linha, c, caixas){
    var cx = caixas && caixas[c && c.inbox_id], nome = c && c.meta && c.meta.sender && c.meta.sender.name, p = previa(c), t = limpar(linha && linha.texto), n = limpar(linha && linha.nome);
    return !!cx && !!cx.quatro && p.length >= PREVIA_MIN && !!n && n === limpar(nome) && t.indexOf(cx.quatro) >= 0 && t.indexOf(p) >= 0;
  }
  function casarLinha(linha, candidatas, caixas, todas){
    var pool = [], vistas = {}, i, c, achadas = [];
    var lista = (todas || []).concat(candidatas || []);
    for (i = 0; i < lista.length; i++) { c = lista[i]; if (!c || vistas[c.id]) continue; vistas[c.id] = 1; pool.push(c); }
    for (i = 0; i < pool.length; i++) if (casa(linha, pool[i], caixas)) achadas.push(pool[i]);
    if (achadas.length !== 1) return null;
    var m = achadas[0], nomeM = limpar(m.meta && m.meta.sender && m.meta.sender.name);
    for (i = 0; i < pool.length; i++) {
      c = pool[i];
      if (c.id !== m.id && c.inbox_id === m.inbox_id && limpar(c.meta && c.meta.sender && c.meta.sender.name) === nomeM && previa(c).length < PREVIA_MIN) return null;
    }
    return (candidatas || []).some(function(x){ return x.id === achadas[0].id; }) ? achadas[0] : null;
  }
  function resolvidasAEsconder(linhas, convsDoContato, caixas, todas){
    var saida = [], i, c;
    for (i = 0; i < linhas.length; i++) {
      c = casarLinha(linhas[i], convsDoContato, caixas, todas);
      if (c && c.status === 'resolved' && Number(c.unread_count) === 0) saida.push(linhas[i].chave);
    }
    return saida;
  }
  return { grupoDaPessoaNaLista: grupoDaPessoaNaLista, gruposDaListaVista: gruposDaListaVista, gruposDaBusca: gruposDaBusca, rotuloDasCaixas: rotuloDasCaixas, ultimos4: ultimos4, rotuloDaCaixa: rotuloDaCaixa, parDaCaixa: parDaCaixa, grupoDaPessoa: grupoDaPessoa, gruposDaLista: gruposDaLista, decidirLista: decidirLista,
    rotuloDaLinha: rotuloDaLinha, classeDoBadge: function(){ return CLASSE_BADGE; }, planoDaBolinha: planoDaBolinha, passoDaSelecao: passoDaSelecao, tirarAtiva: tirarAtiva, rotaDaConversa: rotaDaConversa, acharAlvo: acharAlvo, intervaloDeLeitura: intervaloDeLeitura, numeroPadrao: numeroPadrao, mensagensDaOutra: mensagensDaOutra, visiveisDaOutra: visiveisDaOutra, precisaMais: precisaMais, ancoras: ancoras,
    chaveDia: chaveDia, planoDosDias: planoDosDias, rotuloDoDia: rotuloDoDia, iniciais: iniciais, urlSegura: urlSegura, casarLinha: casarLinha, resolvidasAEsconder: resolvidasAEsconder };
`;

// String.raw: o que está aqui é o JavaScript que o navegador recebe. Sem crases nem «${» aqui dentro.
const VISUAL_JS = String.raw`(function(){
  if (window.top !== window || window.__cartaoUnicoVisualDD) return; window.__cartaoUnicoVisualDD = 1;
  var CONTAS = __CONTAS__, PARES = __PARES__, MARCA = 'data-dd-cu', ESTILO = 'data-dd-cu-estilo';
  var L = (function(){ __LOGICA__ })();
  // S = o que a tela sabe da conversa aberta: a pessoa, o grupo (as conversas abertas dela nos 2 números) e as mensagens da OUTRA conversa
  var S = { sel: null, pessoa: null, entrouNovo: false, entrouEm: 0, grupo: [], carregado: false, outras: {}, trocaPara: null, decidiu: false, ultimoContato: 0, lidoLocal: {}, sig: '' };
  var cacheContato = {}, ocupado = false, pollEm = 0, mudouEm = 0;

  function sessao(){
    var m = document.cookie.match(/(?:^|; )cw_d_session_info=([^;]*)/); if (!m) return null;
    try { var j = JSON.parse(decodeURIComponent(m[1])); return j['access-token'] && j.client && j.uid ? { 'access-token': j['access-token'], client: j.client, uid: j.uid } : null; } catch (e) { return null; }
  }
  function contaDaUrl(){ var m = location.pathname.match(/\/accounts\/(\d+)/); return m ? m[1] : null; }
  function ligado(){ var c = contaDaUrl(); return document.documentElement.hasAttribute('data-dd-wap') && c !== null && CONTAS.indexOf(Number(c)) >= 0 && PARES.length > 0; }
  // toda leitura tem prazo (15 s): uma que trava não pode segurar «ocupado» e parar a tela inteira
  function comTempo(faz, ler){ // ler = o que se faz com a resposta (ex.: ler o corpo): o prazo vale até ele acabar
    var ctl = typeof AbortController === 'function' ? new AbortController() : null, t = ctl ? setTimeout(function(){ ctl.abort(); }, 15000) : 0;
    var p = faz(ctl ? ctl.signal : undefined);
    if (ler) p = p.then(ler);
    return p.then(function(r){ if (t) clearTimeout(t); return r; }, function(e){ if (t) clearTimeout(t); throw e; });
  }
  function api(caminho){
    var s = sessao(), c = contaDaUrl(); if (!s || !c) return Promise.reject(new Error('sem sessão'));
    return comTempo(function(sinal){ return fetch('/api/v1/accounts/' + c + '/' + caminho, { headers: s, signal: sinal }); }, function(r){ if (!r.ok) throw new Error('http ' + r.status); return r.json(); });
  }
  // a ÚNICA escrita: marcar a OUTRA conversa como lida (o que o Chatwoot faz ao abrir uma). Nunca envia mensagem.
  function marcarLida(id){
    var s = sessao(), c = contaDaUrl(); if (!s || !c) return Promise.reject(new Error('sem sessão'));
    return comTempo(function(sinal){ return fetch('/api/v1/accounts/' + c + '/conversations/' + id + '/update_last_seen', { method: 'POST', headers: s, signal: sinal }); }).then(function(r){ if (!r.ok) throw new Error('http ' + r.status); });
  }
  function app(){ var a = document.getElementById('app'); return a && a.__vue_app__; }
  function loja(){ try { var v = app(); return v && v.config && v.config.globalProperties && v.config.globalProperties.$store; } catch (e) { return null; } }
  function roteador(){ try { var v = app(); return v && v.config && v.config.globalProperties && v.config.globalProperties.$router; } catch (e) { return null; } }
  function idioma(){ return document.documentElement.lang || 'pt-BR'; }
  function caixasDaLoja(st){
    var mapa = {}, l = [];
    try { l = st.getters['inboxes/getInboxes'] || []; } catch (e) {}
    for (var i = 0; i < l.length; i++) mapa[l[i].id] = L.rotuloDaCaixa(l[i]);
    return mapa;
  }
  function convsDaLoja(st){
    var l = []; try { l = st.getters.getAllConversations || []; } catch (e) {}
    // o que já marquei como lido (a outra conversa) vale zero na tela até o Chatwoot avisar
    return l.map(function(c){ return S.lidoLocal[c.id] && S.lidoLocal[c.id] >= (Number(c.last_activity_at) || 0) && c.unread_count ? Object.assign({}, c, { unread_count: 0 }) : c; });
  }
  function irPara(id, substituir){
    var r = roteador(); if (!r) return false;
    var alvo = L.rotaDaConversa(location.pathname, location.search, contaDaUrl(), id);
    try { var p = substituir ? r.replace(alvo) : r.push(alvo); if (p && p.catch) p.catch(function(){}); return true; } catch (e) { return false; }
  }

  // ── CSS ──
  function css(){
    var P = 'html[data-dd-wap] ', D = 'html[data-dd-wap][data-wap-escuro] ';
    return P + '[data-dd-cu-oculta],' + P + '[data-dd-cu-oculta-c]{display:none!important}'
      + P + '[data-dd-cu-via] time::before{display:inline-block;margin-right:6px;padding:1px 6px;border-radius:4px;font-size:10.5px;line-height:15px;font-weight:600;letter-spacing:.2px;vertical-align:middle}'
      + P + '[data-dd-cu-via="of"] time::before{content:"API oficial";color:#00795f;background:#e2f6ef}'
      + P + '[data-dd-cu-via="no"] time::before{content:"API não oficial";color:#8a5a00;background:#fbeed3}'
      + D + '[data-dd-cu-via="of"] time::before{color:#7ee2a8;background:rgba(33,192,99,.18)}'
      + D + '[data-dd-cu-via="no"] time::before{color:#ffcb6b;background:rgba(245,166,35,.2)}'
      + P + '[data-dd-cu-pai] > :not([data-dd-cu-num]){display:none!important}'
      + P + '[data-dd-cu-num]{min-width:0;font-size:12px;line-height:16px}'
      + P + '[data-dd-via][data-dd-cu] > button::after{content:none!important;display:none!important}'
      + P + 'span.bg-n-teal-9[data-dd-cu-nl]{font-size:0!important}'
      + P + 'span.bg-n-teal-9[data-dd-cu-nl]::after{content:attr(data-dd-cu-nl);font-size:12px;line-height:20px;font-weight:600;color:#fff}'
      + P + '.dd-cu-badge{display:inline-block;margin-top:6px;min-width:20px;height:20px;padding:0 4px;border-radius:9999px;background:var(--dd-wa-verde,#1daa61);color:#fff;font:600 12px/20px sans-serif;text-align:center;box-sizing:border-box}'
      + P + '.dd-cu-selo{display:inline-block;margin-left:8px;padding:1px 7px;border-radius:4px;background:#e2f6ef;color:#00795f;font-size:11.5px;line-height:16px;font-weight:600;vertical-align:middle}'
      + D + '.dd-cu-selo{background:rgba(33,192,99,.18);color:#7ee2a8}'
      + P + '.dd-cu-nome{font-size:12.5px;font-weight:600;margin-bottom:2px;opacity:.75}'
      + P + '.dd-cu-anexos{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px;max-width:100%;min-width:0}'
      + P + '.dd-cu-anexos img{display:block;max-width:min(240px,100%);max-height:240px;border-radius:12px;object-fit:cover}'
      + P + '.dd-cu-anexos audio{display:block;max-width:100%;width:260px;min-width:0}'
      + P + '.dd-cu-anexos video{display:block;max-width:min(260px,100%);max-height:240px;border-radius:12px}'
      + P + '.dd-cu-anexos a.dd-cu-arq{display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border-radius:8px;background:rgba(0,0,0,.06);font-size:13px;font-weight:600;color:inherit;text-decoration:underline}'
      + P + '[data-dd-cu-m] [data-wap-seta]{display:none!important}'
      + P + '[data-dd-cu-m] .prose p{margin:0 0 .6em;white-space:pre-wrap;overflow-wrap:anywhere}'
      + P + '[data-dd-cu-m] .prose p:last-child{margin-bottom:0}'
      + P + '[data-dd-cu-m] .prose a{text-decoration:underline}';
  }
  function garantirEstilo(){
    if (document.querySelector('style[' + ESTILO + ']')) return;
    var st = document.createElement('style'); st.setAttribute(ESTILO, '1'); st.textContent = css();
    (document.head || document.documentElement).appendChild(st);
  }
  function el(tag, classe, texto){ var e = document.createElement(tag); if (classe) e.className = classe; if (texto != null) e.textContent = texto; return e; }

  // ── leitura: conversas do contato e mensagens da outra conversa ──
  function conversasDoContato(cid, idadeMax){
    var c = cacheContato[cid], agora = Date.now();
    if (c && agora - c.em < (idadeMax == null ? 30000 : idadeMax)) return c.p;
    var p = api('contacts/' + cid + '/conversations').then(function(r){ return Array.isArray(r && r.payload) ? r.payload : []; });
    cacheContato[cid] = { em: agora, p: p };
    p.catch(function(){ delete cacheContato[cid]; });
    return p;
  }
  function novaOutra(c){ return { id: c.id, inbox: c.inbox_id, msgs: {}, maisAntiga: 0, menorId: 0, fim: false, paginas: 0, carregando: false, atividadeVista: 0, lista: [] }; }
  function juntar(o, payload, ehPaginaAntiga){
    for (var i = 0; i < payload.length; i++) {
      var m = payload[i]; if (!m || m.id == null) continue;
      o.msgs[m.id] = m;
      if (!(o.menorId > 0) || Number(m.id) < o.menorId) o.menorId = Number(m.id);
    }
    if (ehPaginaAntiga) { o.paginas++; if (payload.length < 20) o.fim = true; }
    var l = []; for (var k in o.msgs) if (Object.prototype.hasOwnProperty.call(o.msgs, k)) l.push(o.msgs[k]);
    o.lista = L.mensagensDaOutra(l);
    // «mais antiga» = a mais antiga de QUALQUER mensagem lida (as escondidas contam: foi até ali que a leitura chegou)
    var mn = 0; for (var j = 0; j < l.length; j++) { var t = Number(l[j].created_at) || 0; if (t > 0 && (!mn || t < mn)) mn = t; }
    o.maisAntiga = mn;
  }
  function paginaDaOutra(o, antes){
    o.carregando = true;
    return api('conversations/' + o.id + '/messages' + (antes ? '?before=' + antes : '')).then(function(r){
      var l = Array.isArray(r && r.payload) ? r.payload : []; juntar(o, l, true); o.carregando = false; return l.length;
    }, function(e){ o.carregando = false; throw e; });
  }
  function recentesDaOutra(o){
    return api('conversations/' + o.id + '/messages').then(function(r){ juntar(o, Array.isArray(r && r.payload) ? r.payload : [], false); });
  }

  // ── a conversa aberta no Chatwoot: carimbos das nativas ──
  function nativasDe(sel){
    var por = {}, mn = 0, ms = sel.messages || [], i, t;
    for (i = 0; i < ms.length; i++) {
      t = Number(ms[i].created_at) || 0; por[ms[i].id] = t;
      if (t > 0 && ms[i].id != null && (typeof ms[i].id !== 'number' || ms[i].id > 0) && (!mn || t < mn)) mn = t;
    }
    return { por: por, maisAntiga: mn, toda: sel.allMessagesLoaded === true };
  }
  function ultimaEntradaNativa(sel){
    var ms = sel.messages || [], t = 0, i;
    for (i = 0; i < ms.length; i++) if (ms[i].message_type === 0 && ms[i].private !== true) t = Math.max(t, Number(ms[i].created_at) || 0);
    return t;
  }
  function ultimaEntradaDe(o){
    var t = 0; for (var k in o.msgs) if (Object.prototype.hasOwnProperty.call(o.msgs, k) && o.msgs[k].message_type === 0 && o.msgs[k].private !== true) t = Math.max(t, Number(o.msgs[k].created_at) || 0);
    return t;
  }

  // ── o balão da outra conversa: as MESMAS classes do nativo (a aparência «WhatsApp Web» já cobre) ──
  function paragrafos(pai, texto){
    var blocos = String(texto).split(/\n{2,}/);
    for (var i = 0; i < blocos.length; i++) {
      if (!blocos[i].trim()) continue;
      var p = el('p'), linhas = blocos[i].split('\n');
      for (var j = 0; j < linhas.length; j++) {
        if (j) p.appendChild(el('br'));
        // links no formato do Chatwoot: [texto](https://…) e endereço solto; só http(s)
        var partes = linhas[j].split(/(\[[^\]]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s<>"'()]+)/);
        for (var k = 0; k < partes.length; k++) {
          if (!partes[k]) continue;
          var md = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(partes[k]);
          if (md || /^https?:\/\//.test(partes[k])) { var a = el('a', 'link', md ? md[1] : partes[k]); a.href = md ? md[2] : partes[k]; a.target = '_blank'; a.rel = 'noreferrer noopener nofollow'; p.appendChild(a); }
          else p.appendChild(document.createTextNode(partes[k]));
        }
      }
      pai.appendChild(p);
    }
  }
  function anexosDe(m){
    var caixa = el('div', 'dd-cu-anexos');
    for (var i = 0; i < m.anexos.length; i++) {
      var a = m.anexos[i], n;
      if (a.tipo === 'image') { var lk = el('a'); lk.href = a.url; lk.target = '_blank'; lk.rel = 'noreferrer noopener'; n = el('img'); n.src = a.thumb || a.url; n.loading = 'lazy'; n.alt = 'Imagem'; lk.appendChild(n); caixa.appendChild(lk); }
      else if (a.tipo === 'audio') { n = el('audio'); n.controls = true; n.preload = 'none'; n.src = a.url; caixa.appendChild(n); }
      else if (a.tipo === 'video') { n = el('video'); n.controls = true; n.preload = 'none'; n.src = a.url; caixa.appendChild(n); }
      else { n = el('a', 'dd-cu-arq', '📎 ' + a.nome); n.href = a.url; n.target = '_blank'; n.rel = 'noreferrer noopener'; caixa.appendChild(n); }
    }
    return caixa;
  }
  function balao(m, tipo){
    var saida = !m.entrada;
    var c = el('div', 'flex w-full mb-2 message-bubble-container ' + (saida ? 'justify-end' : 'justify-start'));
    c.setAttribute('data-dd-cu-m', String(m.id)); c.setAttribute('data-dd-cu-ts', String(m.quando)); if (tipo) c.setAttribute('data-dd-cu-via', tipo);
    var g = el('div', saida ? 'grid grid-cols-[1fr_24px] gap-x-2' : 'grid grid-cols-1fr gap-x-2');
    g.style.gridTemplateAreas = saida ? '"bubble avatar" "meta spacer"' : '"bubble" "meta"';
    if (saida) {
      var av = el('div', '[grid-area:avatar] flex items-end'), sp = el('span', 'relative inline-flex items-center justify-center overflow-hidden rounded-md bg-n-slate-3 font-medium text-n-slate-11', L.iniciais(m.nome));
      sp.style.cssText = 'width:24px;height:24px;font-size:9.6px'; av.appendChild(sp); g.appendChild(av);
    }
    var area = el('div', '[grid-area:bubble] flex min-w-0 ' + (saida ? 'ltr:ml-8 rtl:mr-8 justify-end' : 'ltr:mr-8 rtl:ml-8'));
    var b = el('div', 'text-sm min-w-0 ' + (m.nota ? 'bg-n-solid-amber text-n-amber-12' : saida ? 'bg-n-solid-blue text-n-slate-12' : 'bg-n-slate-4 text-n-slate-12')
      + (saida ? ' right-bubble rounded-xl ltr:rounded-br-sm rtl:rounded-bl-sm' : ' left-bubble rounded-xl ltr:rounded-bl-sm rtl:rounded-br-sm') + ' max-w-lg px-4 py-3');
    b.setAttribute('data-bubble-name', 'text'); if (!m.nota) b.setAttribute('data-wap-rabo', '');
    var col = el('div', 'gap-3 flex flex-col');
    if (m.nota) col.appendChild(el('div', 'dd-cu-nome', 'Nota · ' + (m.nome || 'equipe')));
    var corpo = el('div', 'overflow-hidden'), d1 = el('div'), d2 = el('div'), pr = el('span', 'prose prose-bubble');
    paragrafos(pr, m.texto); d2.appendChild(pr); d1.appendChild(d2); corpo.appendChild(d1); col.appendChild(corpo);
    if (m.anexos.length) col.appendChild(anexosDe(m));
    b.appendChild(col);
    var meta = el('div', 'text-xs flex items-center gap-1.5 mt-2 ' + (saida ? 'justify-end' : 'justify-start') + (m.nota ? ' text-n-amber-12/50' : ' text-n-slate-11')), box = el('div', 'inline');
    var d = new Date(m.quando * 1000), tx = ''; try { tx = d.toLocaleString(idioma(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch (e) { tx = d.toLocaleString(); }
    var t = el('time', 'inline', tx);
    var hh = ''; try { hh = new Intl.DateTimeFormat(idioma(), { hour: '2-digit', minute: '2-digit' }).format(d); } catch (e) {}
    if (hh) t.setAttribute('data-dd-hora', hh);
    box.appendChild(t); meta.appendChild(box); b.appendChild(meta);
    area.appendChild(b); g.appendChild(area); c.appendChild(g);
    return c;
  }

  // ── a mistura na conversa aberta ──
  function nosDaMistura(p){ return Array.prototype.slice.call(p.querySelectorAll('[data-dd-cu-m]')); }
  function limparMistura(){
    var p = document.querySelector('.conversation-panel'), i, l;
    l = document.querySelectorAll('[data-dd-cu-m]'); for (i = 0; i < l.length; i++) l[i].remove();
    l = document.querySelectorAll('[data-dd-cu-via]'); for (i = 0; i < l.length; i++) l[i].removeAttribute('data-dd-cu-via');
    l = document.querySelectorAll('[data-dd-cu-dia-orig]'); for (i = 0; i < l.length; i++) { var o0 = l[i].getAttribute('data-dd-cu-dia-orig'); if (o0) l[i].setAttribute('data-dd-dia', o0); else l[i].removeAttribute('data-dd-dia'); l[i].removeAttribute('data-dd-cu-dia-orig'); }
    S.sig = '';
    limparBarra();
  }
  function marcarDias(p, nat){
    var cs = p.querySelectorAll('.message-bubble-container'), itens = [], i, c, ts;
    for (i = 0; i < cs.length; i++) {
      c = cs[i]; ts = c.hasAttribute('data-dd-cu-m') ? Number(c.getAttribute('data-dd-cu-ts')) : (nat.por[c.getAttribute('data-message-id')] || 0);
      itens.push({ c: c, ts: ts, visivel: ts > 0 && c.getClientRects().length > 0 });
    }
    var plano = L.planoDosDias(itens), agora = Date.now();
    for (i = 0; i < itens.length; i++) {
      c = itens[i].c;
      // toda mudança num balão NATIVO guarda antes o que ele tinha («» = nenhum rótulo), para devolver ao sair da mistura
      var nativo = !c.hasAttribute('data-dd-cu-m');
      if (plano[i]) {
        var r = L.rotuloDoDia(itens[i].ts, agora, idioma());
        if (c.getAttribute('data-dd-dia') !== r) { if (nativo && !c.hasAttribute('data-dd-cu-dia-orig')) c.setAttribute('data-dd-cu-dia-orig', c.getAttribute('data-dd-dia') || ''); c.setAttribute('data-dd-dia', r); }
      } else if (c.hasAttribute('data-dd-dia') && itens[i].visivel) {
        if (nativo && !c.hasAttribute('data-dd-cu-dia-orig')) c.setAttribute('data-dd-cu-dia-orig', c.getAttribute('data-dd-dia') || '');
        c.removeAttribute('data-dd-dia');
      }
    }
  }
  function pintarMistura(sel, caixas){
    var p = document.querySelector('.conversation-panel'); if (!p) return;
    var tipoSel = (caixas[sel.inbox_id] && caixas[sel.inbox_id].tipo) || '', nat = nativasDe(sel), i, j, k;
    var cs = Array.prototype.slice.call(p.querySelectorAll('.message-bubble-container[data-message-id]'));
    for (i = 0; i < cs.length; i++) if (tipoSel && cs[i].getAttribute('data-dd-cu-via') !== tipoSel) cs[i].setAttribute('data-dd-cu-via', tipoSel);
    // o que mostrar: as mensagens visíveis de TODAS as outras conversas do grupo, em ordem de horário
    var desejadas = [];
    for (k in S.outras) if (Object.prototype.hasOwnProperty.call(S.outras, k) && Number(k) !== sel.id) {
      var o = S.outras[k], tp = (caixas[o.inbox] && caixas[o.inbox].tipo) || '', vis = L.visiveisDaOutra(o.lista, nat.maisAntiga, nat.toda);
      for (j = 0; j < vis.length; j++) desejadas.push({ m: vis[j], tipo: tp });
    }
    desejadas.sort(function(a, b){ return a.m.quando - b.m.quando || a.m.id - b.m.id; });
    var ids = {}; for (i = 0; i < desejadas.length; i++) ids[desejadas[i].m.id] = 1;
    var perto = p.scrollHeight - p.scrollTop - p.clientHeight < 140, mexeu = false, topo = p.getBoundingClientRect().top, ref = null, refTop = 0;
    for (i = 0; i < cs.length; i++) { var rc = cs[i].getBoundingClientRect(); if (rc.bottom > topo + 4) { ref = cs[i]; refTop = rc.top; break; } } // a 1ª nativa à vista: fica onde está
    var existentes = {}, velhos = nosDaMistura(p);
    for (i = 0; i < velhos.length; i++) { var id0 = velhos[i].getAttribute('data-dd-cu-m'); if (!ids[id0]) { velhos[i].remove(); mexeu = true; } else existentes[id0] = velhos[i]; }
    // carimbos das nativas na ordem da tela (a que não está no estado herda a anterior)
    var carimbos = [], ultT = 0;
    for (i = 0; i < cs.length; i++) { var t = nat.por[cs[i].getAttribute('data-message-id')]; if (t > 0) ultT = t; carimbos.push(ultT); }
    var ancs = L.ancoras(carimbos, desejadas.map(function(x){ return x.m; }));
    // a ordem desejada de TUDO (nativas e da outra), e só os nós da outra se mexem
    var ordem = [], d = 0, n;
    for (n = 0; n <= cs.length; n++) {
      while (d < desejadas.length && ancs[d] === n) {
        var x = desejadas[d], no = existentes[x.m.id];
        if (!no) { no = balao(x.m, x.tipo); existentes[x.m.id] = no; mexeu = true; }
        ordem.push(no); d++;
      }
      if (n < cs.length) ordem.push(cs[n]);
    }
    // coloca os NOSSOS nós na ordem: de trás para frente os que têm uma nativa depois (o vizinho de trás já está na tela); depois, para a frente, os que ficam depois da última nativa
    var ult = -1, nn = ordem.length;
    for (i = 0; i < nn; i++) if (!ordem[i].hasAttribute('data-dd-cu-m')) ult = i;
    if (ult < 0) return;
    for (i = ult - 1; i >= 0; i--) {
      if (!ordem[i].hasAttribute('data-dd-cu-m')) continue;
      if (ordem[i].nextElementSibling !== ordem[i + 1] || ordem[i].parentNode !== p) { ordem[i + 1].before(ordem[i]); mexeu = true; }
    }
    for (i = ult + 1; i < nn; i++) {
      if (ordem[i].previousElementSibling !== ordem[i - 1] || ordem[i].parentNode !== p) { ordem[i - 1].after(ordem[i]); mexeu = true; }
    }
    marcarDias(p, nat);
    if (mexeu && perto) p.scrollTop = p.scrollHeight;
    else if (mexeu && ref && ref.isConnected) p.scrollTop += ref.getBoundingClientRect().top - refTop; // entrou coisa acima: a tela não pula
    ligarRolagem(p);
  }
  // rolou até o topo: carrega mais da outra conversa (before); a tela não pula
  function ligarRolagem(p){
    if (p.hasAttribute('data-dd-cu-sc-ok')) return; p.setAttribute('data-dd-cu-sc-ok', '1');
    var livre = true;
    p.addEventListener('scroll', function(){
      if (!livre || p.scrollTop > 160 || !S.sel) return;
      var o = null, k; for (k in S.outras) if (Object.prototype.hasOwnProperty.call(S.outras, k) && Number(k) !== S.sel) o = S.outras[k];
      if (!o || o.fim || o.carregando || !(o.menorId > 0)) return;
      livre = false;
      var sel = S.sel;
      paginaDaOutra(o, o.menorId).then(function(){ if (S.sel === sel) { var st = loja(); if (st) pintarMistura(st.getters.getSelectedChat, caixasDaLoja(st)); } }).catch(function(){}).then(function(){ setTimeout(function(){ livre = true; }, 400); });
    }, { passive: true });
  }

  // ── «Enviar por»: os rótulos do cartão único ──
  function cuidarDaBarra(caixas){
    var v = document.querySelector('[data-dd-via]'); if (!v) return;
    if (!S.grupo.length) { limparBarra(); return; }
    var bs = v.querySelectorAll('button[data-dd-via-caixa]'), i, cx, b, t;
    for (i = 0; i < bs.length; i++) {
      b = bs[i]; cx = caixas[Number(b.getAttribute('data-dd-via-caixa'))];
      if (!cx || !cx.tipo || !S.grupo.some(function(g){ return g.inbox_id === Number(b.getAttribute('data-dd-via-caixa')); })) continue;
      t = b.lastChild;
      if (t && t.nodeType === 3 && t.textContent !== cx.ponto) { if (!b.hasAttribute('data-dd-cu-orig')) b.setAttribute('data-dd-cu-orig', t.textContent); t.textContent = cx.ponto; }
    }
    if (!v.hasAttribute('data-dd-cu')) v.setAttribute('data-dd-cu', '1');
  }
  function limparBarra(){
    var l = document.querySelectorAll('[data-dd-via][data-dd-cu]'), i, j, bs;
    for (i = 0; i < l.length; i++) {
      bs = l[i].querySelectorAll('button[data-dd-cu-orig]');
      for (j = 0; j < bs.length; j++) { if (bs[j].lastChild && bs[j].lastChild.nodeType === 3) bs[j].lastChild.textContent = bs[j].getAttribute('data-dd-cu-orig'); bs[j].removeAttribute('data-dd-cu-orig'); }
      l[i].removeAttribute('data-dd-cu');
    }
  }
  function compositorComTexto(){
    var e = document.querySelector('.reply-box .ProseMirror, .reply-box textarea'); return !!e && String(e.value != null ? e.value : e.textContent || '').trim().length > 0;
  }

  // ── a conversa aberta: o grupo, a outra conversa, o número padrão, a leitura ──
  function trocouSelecao(sel){
    var pessoa = sel ? sel.meta.sender.id : null;
    S.entrouNovo = !!sel && L.passoDaSelecao(S, sel.id, { id: sel.id, pessoa: pessoa }).entrouNovo === true;
    S.trocaPara = null; // sempre, DEPOIS de calcular entrouNovo: um pulo que ficou pendente (a atendente foi para outra pessoa no meio) não pode calar a próxima entrada
    S.pessoa = pessoa; S.sel = sel ? sel.id : null; S.entrouEm = Date.now(); S.grupo = []; S.carregado = false; S.outras = {}; S.decidiu = false; mudouEm = Date.now(); pollEm = 0;
    limparMistura();
  }
  function cobrir(o, sel, rodada){
    var nat = nativasDe(sel);
    if (!L.precisaMais(o, nat.maisAntiga, nat.toda) || rodada > 12) return Promise.resolve();
    return paginaDaOutra(o, o.paginas > 0 ? o.menorId : null).then(function(){ return cobrir(o, sel, rodada + 1); });
  }
  function lerGrupo(sel, st){
    var idade = S.carregado ? 30000 : 0;
    return conversasDoContato(sel.meta.sender.id, idade).then(function(convs){
      if (S.sel !== sel.id) return null;
      var g = L.grupoDaPessoa(convs, L.parDaCaixa(PARES, sel.inbox_id));
      if (!g.some(function(c){ return c.id === sel.id; })) g = [];
      S.grupo = g; S.carregado = true; return g;
    });
  }
  function decidirPadrao(sel){
    if (S.decidiu || !S.entrouNovo) return; S.decidiu = true;
    if (Date.now() - S.entrouEm > 10000 || compositorComTexto()) return;
    var itens = [], g;
    for (var i = 0; i < S.grupo.length; i++) {
      g = S.grupo[i];
      itens.push({ id: g.id, entrada: g.id === sel.id ? Math.max(ultimaEntradaNativa(sel), S.outras[g.id] ? ultimaEntradaDe(S.outras[g.id]) : 0) : ultimaEntradaDe(S.outras[g.id] || novaOutra(g)), atividade: Number(g.last_activity_at) || 0 });
    }
    var id = L.numeroPadrao(itens);
    var rt = location.pathname.match(/\/conversations\/(\d+)/);
    if (!rt || Number(rt[1]) !== sel.id) return; // a rota já mudou (a atendente foi para outro lugar enquanto lia): nada de replace
    if (id && id !== sel.id) { S.trocaPara = id; irPara(id, true); }
  }
  function cuidarDaOutraLida(sel, st){
    // com o cartão aberto e as mensagens do outro número na tela, a bolinha do outro número não pode ficar acesa
    if (Date.now() - S.entrouEm < 2500 || document.visibilityState !== 'visible') return;
    var convs = []; try { convs = st.getters.getAllConversations || []; } catch (e) {}
    S.grupo.forEach(function(g){ // forEach: cada volta tem o SEU «g» (o catch abaixo roda depois e não pode ver o da última volta)
      if (g.id === sel.id) return;
      var rec = convs.filter(function(c){ return c.id === g.id; })[0] || g, ativ = Number(rec.last_activity_at) || 0;
      if (!(Number(rec.unread_count) > 0) || (S.lidoLocal[g.id] && S.lidoLocal[g.id] >= ativ)) return;
      if (!document.querySelector('[data-dd-cu-m="' + (S.outras[g.id] && S.outras[g.id].lista.length ? S.outras[g.id].lista[S.outras[g.id].lista.length - 1].id : '0') + '"]')) return;
      var idDela = g.id; S.lidoLocal[idDela] = ativ; marcarLida(idDela).catch(function(){ delete S.lidoLocal[idDela]; });
    });
  }
  function cuidarDaConversa(st, caixas){
    var sel = null; try { sel = st.getters.getSelectedChat; } catch (e) {}
    var naRota = location.pathname.match(/\/conversations\/(\d+)/);
    var passo = L.passoDaSelecao(S, naRota ? Number(naRota[1]) : null, sel && sel.id && sel.meta && sel.meta.sender ? { id: sel.id, pessoa: sel.meta.sender.id } : null);
    if (passo.acao === 'sair') trocouSelecao(null);
    else if (passo.acao === 'esperar') limparMistura(); // a rota já mudou e a loja ainda não: tira só o que desenhamos; pessoa e trocaPara ficam (quem trocou de propósito não é puxado de volta)
    if (passo.acao === 'nada' || passo.acao === 'sair' || passo.acao === 'esperar') return Promise.resolve();
    if (passo.acao === 'entrar') trocouSelecao(sel);
    if (!L.parDaCaixa(PARES, sel.inbox_id)) return Promise.resolve();
    var agora = Date.now(), ativOutra = 0, k;
    // o websocket do Chatwoot já atualiza a conversa da outra caixa no estado: mudou a atividade, lê já; senão a leitura é a cada 7 s (20 s sem novidade há 3 min)
    if (S.carregado) {
      var convs = []; try { convs = st.getters.getAllConversations || []; } catch (e) {}
      for (k = 0; k < S.grupo.length; k++) if (S.grupo[k].id !== sel.id) {
        var rec = convs.filter(function(c){ return c.id === S.grupo[k].id; })[0]; if (rec) ativOutra = Math.max(ativOutra, Number(rec.last_activity_at) || 0);
        var oo = S.outras[S.grupo[k].id]; if (oo && ativOutra > oo.atividadeVista) { oo.atividadeVista = ativOutra; pollEm = 0; }
      }
    }
    var intervalo = L.intervaloDeLeitura(S.grupo.length > 0, agora, mudouEm), devePoll = S.carregado && agora - pollEm >= intervalo;
    if (S.carregado && !devePoll) { if (S.grupo.length) { pintarMistura(sel, caixas); cuidarDaBarra(caixas); cuidarDaOutraLida(sel, st); } return Promise.resolve(); }
    pollEm = agora;
    return lerGrupo(sel, st).then(function(g){
      if (!g) return;
      if (!g.length) { limparMistura(); return; }
      var tarefas = [];
      g.forEach(function(c){
        var o = S.outras[c.id] || (S.outras[c.id] = novaOutra(c));
        o.atividadeVista = Math.max(o.atividadeVista, Number(c.last_activity_at) || 0);
        if (c.id === sel.id && !S.entrouNovo) return;
        if (c.id === sel.id) { tarefas.push(o.paginas > 0 ? Promise.resolve() : paginaDaOutra(o, null)); return; } // só para decidir o número padrão
        tarefas.push((o.paginas > 0 ? recentesDaOutra(o) : Promise.resolve()).then(function(){ return cobrir(o, sel, 0); }));
      });
      return Promise.all(tarefas).then(function(){
        if (S.sel !== sel.id) return;
        var atual = null; try { atual = st.getters.getSelectedChat; } catch (e) {}
        if (!atual || atual.id !== sel.id) return;
        decidirPadrao(atual);
        if (S.sel === sel.id && S.trocaPara == null) { pintarMistura(atual, caixas); cuidarDaBarra(caixas); cuidarDaOutraLida(atual, st); }
      });
    });
  }

  // ── LISTA: uma linha por pessoa; a linha é achada pelo componente Vue (props.chat.id), nunca pelo texto ──
  function linhasDaLista(){
    var a = document.getElementById('app'), v = a && a._vnode, achadas = [], pilha = [], vistos = 0;
    if (!v) return achadas; pilha.push(v);
    while (pilha.length && vistos < 80000) {
      var x = pilha.pop(); vistos++;
      if (!x || typeof x !== 'object') continue;
      if (x.component) {
        var pr = x.component.props, no = x.el;
        if (pr && pr.chat && pr.chat.id && no && no.nodeType === 1 && no.classList && no.classList.contains('conversation') && no.closest('.conversations-list')) achadas.push({ no: no, id: Number(pr.chat.id) });
        if (x.component.subTree) pilha.push(x.component.subTree);
      }
      if (Array.isArray(x.children)) for (var i = 0; i < x.children.length; i++) if (x.children[i] && typeof x.children[i] === 'object') pilha.push(x.children[i]);
      if (x.suspense && x.suspense.activeBranch) pilha.push(x.suspense.activeBranch);
    }
    return achadas;
  }
  // esconder = um atributo NOSSO + CSS (nunca o estilo em linha da linha: outro bloco do menu.js também mexe na visibilidade das linhas e não pode ser desfeito por nós).
  // A lista e a tela do contato têm cada uma o seu atributo: nenhuma das duas desfaz a marca da outra.
  var OCULTA_LISTA = MARCA + '-oculta', OCULTA_CONTATO = MARCA + '-oculta-c';
  function esconder(no, attr){ if (!no.hasAttribute(attr)) no.setAttribute(attr, '1'); }
  function limparLinha(no, idDaLinha, selAgora){
    if (no.hasAttribute(OCULTA_LISTA)) no.removeAttribute(OCULTA_LISTA);
    var pai = no.querySelector('[data-dd-cu-pai]'); if (pai) { var m = pai.querySelector('[data-dd-cu-num]'); if (m) m.remove(); pai.removeAttribute('data-dd-cu-pai'); }
    var b = no.querySelector('[data-dd-cu-badge]'); if (b) b.remove();
    var nl = no.querySelector('[data-dd-cu-nl]'); if (nl) nl.removeAttribute('data-dd-cu-nl');
    if (no.hasAttribute('data-dd-cu-ativa')) { no.removeAttribute('data-dd-cu-ativa'); if (L.tirarAtiva(idDaLinha, selAgora)) no.classList.remove('active'); }
  }
  function numeroDaLinha(no, texto){
    var sp = no.querySelector('[data-dd-num-pintado]') || no.querySelector('.truncate.text-label-small'), pai = sp && sp.parentElement; if (!pai) return;
    var meu = pai.querySelector('[data-dd-cu-num]');
    if (!meu) { meu = el('span', 'truncate text-label-small text-n-slate-11'); meu.setAttribute('data-dd-cu-num', '1'); meu.setAttribute('data-dd-num', 'cartao'); pai.appendChild(meu); } // data-dd-num: o CSS do modo WhatsApp só mostra a linha dos números se ela leva essa marca
    if (!pai.hasAttribute('data-dd-cu-pai')) pai.setAttribute('data-dd-cu-pai', '1');
    if (meu.textContent !== texto) meu.textContent = texto;
    if (meu.getAttribute('data-dd-num-pintado') !== texto) meu.setAttribute('data-dd-num-pintado', texto); // a rotina dos números da lista reconhece o texto como «nosso» e o deixa quieto
    if (pai.getAttribute('title') !== texto) pai.setAttribute('title', texto);
  }
  function naoLidasDaLinha(no, soma, proprias){
    var ab = no.querySelector('div.absolute'), nat = ab && ab.querySelector('span.bg-n-teal-9:not([data-dd-cu-badge])'), meu = no.querySelector('[data-dd-cu-badge]'), txt = soma > 99 ? '99+' : String(soma);
    var plano = L.planoDaBolinha(soma, !!nat);
    if (plano === 'nenhuma') { if (meu) meu.remove(); if (nat) nat.removeAttribute('data-dd-cu-nl'); return; }
    if (plano === 'nativa') {
      if (meu) meu.remove();
      if (soma !== proprias) { if (nat.getAttribute('data-dd-cu-nl') !== txt) nat.setAttribute('data-dd-cu-nl', txt); } else if (nat.hasAttribute('data-dd-cu-nl')) nat.removeAttribute('data-dd-cu-nl');
    } else if (ab) { // plano 'nossa'
      if (!meu) { meu = el('span', L.classeDoBadge()); meu.setAttribute('data-dd-cu-badge', '1'); ab.appendChild(meu); }
      if (meu.textContent !== txt) meu.textContent = txt;
    }
  }
  function cuidarDaLista(st, caixas){
    var convs = convsDaLoja(st), grupos = L.gruposDaListaVista(convs, PARES), dec = {}, i, g, d, sel = null;
    // a conversa aberta AGORA (loja e rota de acordo), não a que a passada anterior guardou: o «active» tem de seguir a seleção real no mesmo ciclo
    try { var sc = st.getters.getSelectedChat, rt = location.pathname.match(/\/conversations\/(\d+)/); if (sc && sc.id && rt && Number(rt[1]) === sc.id) sel = sc.id; } catch (e) {}
    // ninguém para unir e nada nosso na tela: nem percorre as linhas
    if (!grupos.length && !document.querySelector('[data-dd-cu-oculta],[data-dd-cu-pai],[data-dd-cu-badge],[data-dd-cu-ativa]')) return;
    var linhas = linhasDaLista(), presentes = {};
    for (i = 0; i < linhas.length; i++) presentes[linhas[i].id] = true;
    for (i = 0; i < grupos.length; i++) {
      g = grupos[i]; d = L.decidirLista(g, presentes); if (!d) continue; // a que ficaria não está desenhada (lista filtrada/virtual): as duas linhas ficam como estão
      dec[d.mostrar] = { fica: true, d: d, g: g };
      for (var j = 0; j < d.esconder.length; j++) dec[d.esconder[j]] = { fica: false };
    }
    for (i = 0; i < linhas.length; i++) {
      var l = linhas[i], x = dec[l.id];
      if (!x) { limparLinha(l.no, l.id, sel); continue; }
      if (!x.fica) { esconder(l.no, OCULTA_LISTA); continue; }
      if (l.no.hasAttribute(OCULTA_LISTA)) l.no.removeAttribute(OCULTA_LISTA);
      numeroDaLinha(l.no, L.rotuloDaLinha(x.g, caixas));
      var proprias = 0; for (var k = 0; k < x.g.length; k++) if (x.g[k].id === l.id) proprias = Math.max(0, Number(x.g[k].unread_count) || 0);
      naoLidasDaLinha(l.no, x.d.naoLidas, proprias);
      // a conversa aberta é a da outra linha (escondida): a linha que fica aparece como a aberta. Se a linha que fica É a seleção, o «active» é do Vue e nunca é tirado
      var abertaNoGrupo = !!sel && x.g.some(function(c){ return c.id === sel; }) && sel !== l.id;
      if (abertaNoGrupo) { if (!l.no.classList.contains('active')) { l.no.classList.add('active'); l.no.setAttribute('data-dd-cu-ativa', '1'); } }
      else if (l.no.hasAttribute('data-dd-cu-ativa')) { l.no.removeAttribute('data-dd-cu-ativa'); if (L.tirarAtiva(l.id, sel)) l.no.classList.remove('active'); }
    }
  }

  // ── a BUSCA (/search): uma linha por pessoa que está nos 2 números ──
  // os resultados vêm do componente da seção «Conversas» (props.conversations: id, contact.id, inbox.id): nunca por texto. O resultado que fica ganha o selo com os números; os outros somem (atributo nosso + CSS).
  function resultadosDaBusca(){
    var a = document.getElementById('app'), v = a && a._vnode, pilha = [], vistos = 0; if (!v) return null; pilha.push(v);
    while (pilha.length && vistos < 80000) {
      var x = pilha.pop(); vistos++;
      if (!x || typeof x !== 'object') continue;
      if (x.component) {
        var pr = x.component.props; if (pr && Array.isArray(pr.conversations) && pr.conversations.length && pr.conversations[0] && pr.conversations[0].contact) return pr.conversations;
        if (x.component.subTree) pilha.push(x.component.subTree);
      }
      if (Array.isArray(x.children)) for (var i = 0; i < x.children.length; i++) if (x.children[i] && typeof x.children[i] === 'object') pilha.push(x.children[i]);
    }
    return null;
  }
  function linhaDaBusca(id){
    var as = document.querySelectorAll('main a[href*="/conversations/' + id + '"]');
    // a seção «Mensagens» (vem ANTES de «Conversas» na busca do Chatwoot 4.19.1) também liga à conversa, mas com ?messageId=: não é a linha da conversa
    for (var i = 0; i < as.length; i++) { var h = String(as[i].getAttribute('href') || ''); if (/[?&]messageId=/i.test(h)) continue; if (new RegExp('/conversations/' + id + '(?!\\d)').test(h)) return as[i].closest('li') || as[i]; }
    return null;
  }
  var buscaMarcou = false; // a busca já escondeu alguma linha (o selo pode nem existir: linha sem h5)
  function limparBusca(){
    var ss = document.querySelectorAll('[data-dd-cu-selo]'); for (var i = 0; i < ss.length; i++) ss[i].remove();
    var os = document.querySelectorAll('main [' + OCULTA_LISTA + ']'); for (i = 0; i < os.length; i++) os[i].removeAttribute(OCULTA_LISTA);
  }
  function cuidarDaBusca(caixas, lojaConvs){
    if (!/\/search(\/|$|\?)/.test(location.pathname)) { if (buscaMarcou || document.querySelector('[data-dd-cu-selo]')) { limparBusca(); buscaMarcou = false; } return; } // sai da busca: tira o que ela pôs, com ou sem selo (a linha sem h5 fica escondida e sem selo)
    var rs = resultadosDaBusca();
    if (!rs) { if (buscaMarcou) { limparBusca(); buscaMarcou = false; } return; } // sem resultados à vista (outra busca carregando, ou nenhum): o que a busca anterior escondeu volta
    var daLoja = {}; (lojaConvs || []).forEach(function(x){ daLoja[x.id] = x; });
    var itens = rs.map(function(c){ var st = typeof c.status === 'string' && c.status ? c.status : (daLoja[c.id] && typeof daLoja[c.id].status === 'string' ? daLoja[c.id].status : ''); return { id: Number(c.id), contato: c.contact && c.contact.id, caixa: c.inbox && c.inbox.id, quando: Number((c.message && c.message.createdAt) || c.createdAt) || 0, status: st }; });
    var gs = L.gruposDaBusca(itens, PARES), viva = {}, i, j, g, li, h5, selo, tx;
    for (i = 0; i < gs.length; i++) {
      g = gs[i]; li = linhaDaBusca(g.fica); if (!li) continue; // a que ficaria não está na tela: as duas ficam
      viva[g.fica] = true;
      for (j = 0; j < g.esconde.length; j++) { var lo = linhaDaBusca(g.esconde[j]); if (lo) { esconder(lo, OCULTA_LISTA); buscaMarcou = true; } }
      h5 = li.querySelector('h5'); if (!h5) continue; tx = L.rotuloDasCaixas(g.caixas, caixas); selo = h5.querySelector('[data-dd-cu-selo]');
      if (!selo) { selo = el('span', 'dd-cu-selo'); selo.setAttribute('data-dd-cu-selo', '1'); h5.appendChild(selo); }
      if (selo.textContent !== tx) selo.textContent = tx;
    }
    // quem deixou de ser da busca atual (outro texto digitado): selo e «oculta» saem das linhas que já não são de grupo
    var ss = document.querySelectorAll('[data-dd-cu-selo]'); for (i = 0; i < ss.length; i++) { var l2 = ss[i].closest('li') || ss[i].closest('a[href*="/conversations/"]'), ida = l2 && (l2.matches('a[href*="/conversations/"]') ? l2 : l2.querySelector('a[href*="/conversations/"]')), m2 = ida && /\/conversations\/(\d+)/.exec(String(ida.getAttribute('href'))); if (!m2 || !viva[Number(m2[1])]) ss[i].remove(); }
    var oc = document.querySelectorAll('main [' + OCULTA_LISTA + ']'); for (i = 0; i < oc.length; i++) { var a2 = oc[i].matches('a[href*="/conversations/"]') ? oc[i] : oc[i].querySelector('a[href*="/conversations/"]'), m3 = a2 && /\/conversations\/(\d+)/.exec(String(a2.getAttribute('href'))), esc = false; if (m3) for (j = 0; j < gs.length; j++) if (gs[j].esconde.indexOf(Number(m3[1])) >= 0 && viva[gs[j].fica]) esc = true; if (!esc) oc[i].removeAttribute(OCULTA_LISTA); }
  }

  // ── tela do contato (como no #784): só as resolvidas saem ──
  function linhasDaTela(){
    var rs = document.querySelectorAll('.conversations-list .conversation'), l = [];
    for (var i = 0; i < rs.length; i++) { var nm = rs[i].querySelector('.conversation--user'); l.push({ no: rs[i], texto: String(rs[i].innerText || rs[i].textContent || ''), nome: nm ? String(nm.textContent || '') : '' }); }
    return l;
  }
  function cuidarDoContato(caixas, todasDaLoja){
    var m = location.pathname.match(/\/contacts?\/(\d+)/); if (!m) return Promise.resolve();
    return conversasDoContato(m[1], 5000).then(function(convs){
      var linhas = linhasDaTela(), itens = [], i;
      for (i = 0; i < linhas.length; i++) itens.push({ chave: i, texto: linhas[i].texto, nome: linhas[i].nome });
      var sai = L.resolvidasAEsconder(itens, convs, caixas, todasDaLoja), quem = {};
      for (i = 0; i < sai.length; i++) quem[sai[i]] = true;
      // só mexe no que MUDOU (o atributo é só da tela do contato): nenhuma linha pisca entre um ciclo e outro
      for (i = 0; i < linhas.length; i++) { if (quem[i]) { if (!linhas[i].no.classList.contains('active')) esconder(linhas[i].no, OCULTA_CONTATO); } else if (linhas[i].no.hasAttribute(OCULTA_CONTATO)) linhas[i].no.removeAttribute(OCULTA_CONTATO); }
    });
  }

  // a 1ª linha de abrirNovaConversa (chatwoot-modo-whatsapp.ts) pergunta aqui: true = esta tela trocou de conversa (ou engoliu o clique), nada de «Nova conversa»
  window.__ddCartaoUnico = {
    trocar: function(caixa){
      if (!ligado() || !S.sel) return false;
      var st = loja(), sel = st && st.getters && st.getters.getSelectedChat;
      if (!sel || sel.id !== S.sel || !L.parDaCaixa(PARES, sel.inbox_id)) return false;
      var par = L.parDaCaixa(PARES, sel.inbox_id);
      if (par.indexOf(Number(caixa)) < 0) return false; // número fora do par desta pessoa (a caixa 3, por exemplo): Nova conversa, como hoje
      if (!S.carregado) return Date.now() - S.entrouEm < 6000; // ainda lendo a pessoa: engole o clique em vez de abrir um cartão novo; a leitura falhou há mais de 6 s: Nova conversa, como hoje
      var convsLoja = []; try { convsLoja = st.getters.getAllConversations || []; } catch (e) {}
      var alvo = L.acharAlvo(S.grupo, convsLoja, S.pessoa, caixa, sel.id);
      if (!alvo) return false; // sem conversa ABERTA da pessoa nesse número: Nova conversa, como hoje
      S.trocaPara = alvo.id; return irPara(alvo.id, false);
    }
  };

  // trocou para a aparência clássica (ou saiu da conta ligada) sem recarregar: devolve a tela ao que o Chatwoot desenha
  var montado = false;
  function desmontar(){
    if (!montado) return; montado = false;
    limparMistura(); S.sel = null; S.pessoa = null; S.grupo = []; S.outras = {};
    var ls = document.querySelectorAll('.conversations-list .conversation'); for (var i = 0; i < ls.length; i++) { limparLinha(ls[i], 0, null); ls[i].removeAttribute(OCULTA_CONTATO); }
    try { limparBusca(); } catch (e2) {}
    var e = document.querySelector('style[' + ESTILO + ']'); if (e) e.remove();
  }
  function passada(){
    if (!ligado()) { desmontar(); return; }
    if (ocupado || document.visibilityState !== 'visible') return;
    montado = true;
    var st = loja(); if (!st) return;
    ocupado = true; garantirEstilo();
    var caixas = caixasDaLoja(st);
    try { cuidarDaLista(st, caixas); } catch (e) {}
    try { cuidarDaBusca(caixas, convsDaLoja(st)); } catch (e) {}
    Promise.resolve().then(function(){ return cuidarDaConversa(st, caixas); }).then(function(){ return cuidarDoContato(caixas, convsDaLoja(st)); }).catch(function(){}).then(function(){ ocupado = false; });
  }
  setInterval(passada, 1000);
  passada();
})();`;

/** O JavaScript da tela, pronto para ir no `menu.js`; VAZIO sem `CHATWOOT_CARTAO_UNICO_VISUAL_CONTAS` e sem par em `CHATWOOT_CARTAO_UNICO_CAIXAS` (o menu.js então não muda um byte). */
export function cartaoUnicoVisualJs(env: NodeJS.ProcessEnv = process.env): string {
  const contas = contasDoCartaoUnicoVisual(env);
  const pares = paresDoCartaoUnicoVisual(env);
  if (contas.length === 0 || pares.length === 0) return '';
  return _cartaoUnicoVisualJsSemChave(contas, pares);
}

/** Só para a prévia e os testes: o script sem olhar as chaves (as contas e os pares entram por parâmetro). */
export function _cartaoUnicoVisualJsSemChave(contas: readonly number[] = [1], pares: ReadonlyArray<readonly number[]> = [[2, 10]]): string {
  return VISUAL_JS.split('__CONTAS__').join(JSON.stringify(contas)).split('__PARES__').join(JSON.stringify(pares)).split('__LOGICA__').join(LOGICA_CARTAO_UNICO_VISUAL_JS);
}
