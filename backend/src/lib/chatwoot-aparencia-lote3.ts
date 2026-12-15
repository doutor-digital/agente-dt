/**
 * Aparência «WhatsApp Web» — LOTE 3 (prévia aprovada pelo João em 08/12/2026: previa-lote3.js), parte «áudio e conversa»:
 *  - ÁUDIO igual ao WhatsApp do Android: foto com microfone, ▶ grande, onda com bolinha, duração embaixo, hora à direita e a
 *    transcrição solta dentro do balão (a nota «Transcrição do áudio» deixa de aparecer como nota separada);
 *  - lista da conversa sem estourar 20 px no celular (`min-width:0`);
 *  - «Rascunho:» na lista quando há texto digitado e não enviado (o Chatwoot guarda no navegador);
 *  - «Arquivar» / «Desarquivar» no lugar de «Resolver» / «Reabrir» (só o rótulo: a ação é a mesma do Chatwoot);
 *  - data flutuante ao rolar a conversa.
 *
 * Tudo escopado em `html[data-dd-wap][data-dd-wa]` (a escolha «WhatsApp Web» do menu do perfil): sem ela nada aparece e o JS desfaz o que marcou.
 * Só marca atributos e cria 1 nó nosso (a data flutuante) e 1 div de transcrição por balão: nenhuma escrita no Chatwoot.
 * Cuidados: CSS sem barra invertida (o `\00a0` virou um espaço inseparável de verdade) e só imagens `data:` embutidas.
 */
const P = 'html[data-dd-wap][data-dd-wa]';
const F = 'var(--dd-wa-fonte)';
const LIN = '.conversations-list .relative.flex.items-start';
const svg = (d: string, cor = '#54656f', w = 2) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${cor}' stroke-width='${w}' stroke-linecap='round' stroke-linejoin='round'>${d}</svg>`)}")`;
const ARQ = "<rect width='20' height='5' x='2' y='3' rx='1'/><path d='M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8'/><path d='M10 12h4'/>";
const DESARQ = "<rect width='20' height='5' x='2' y='3' rx='1'/><path d='M4 8v11a2 2 0 0 0 2 2h2'/><path d='M20 8v11a2 2 0 0 1-2 2h-2'/><path d='m9 15 3-3 3 3'/><path d='M12 12v9'/>";
const MIC = `url("data:image/svg+xml,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><path fill='#1daa61' d='M12 15a3.5 3.5 0 0 0 3.5-3.5v-6a3.5 3.5 0 1 0-7 0v6A3.5 3.5 0 0 0 12 15zm6.5-3.5a.9.9 0 1 0-1.8 0 4.7 4.7 0 0 1-9.4 0 .9.9 0 1 0-1.8 0 6.5 6.5 0 0 0 5.6 6.4V20H9.6a.9.9 0 1 0 0 1.8h4.8a.9.9 0 1 0 0-1.8h-1.5v-2.1a6.5 6.5 0 0 0 5.6-6.4z'/></svg>")}")`;
const PESSOA = `url("data:image/svg+xml,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><circle cx='12' cy='8' r='4.2' fill='#fff'/><path fill='#fff' d='M3.5 21c.6-4.6 4.2-7.3 8.5-7.3s7.9 2.7 8.5 7.3z'/></svg>")}")`;
const ONDA = (() => {
  let b = '', x = 0;
  const h = [6, 10, 16, 9, 13, 20, 11, 7, 15, 22, 12, 8, 17, 10, 6, 13, 19, 9, 14, 8, 11, 18, 7, 12, 16, 9, 6, 14, 10, 8, 12, 15, 7, 10, 13, 6];
  for (const v of h) { b += `<rect x='${x}' y='${(24 - v) / 2}' width='2' height='${v}' rx='1'/>`; x += 4.4; }
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${x} 24' preserveAspectRatio='none' fill='#a5b0b7'>${b}</svg>`)}")`;
})();

export const CSS_LOTE3 = `
/* a lista não estoura a tela no celular (20 px a mais hoje) */
@media (max-width:767px){ ${P} .conversations-list-wrap{min-width:0!important;max-width:100vw!important} }
/* Arquivar / Desarquivar no lugar de Resolver / Reabrir: o texto aparece (no computador dentro do botão, no celular embaixo do ícone) e «desarquivar» tem o ícone próprio (caixa com seta para cima) */
${P} .resolve-actions[data-wap-arq] > div > button:first-of-type > span.truncate{font-size:0!important}
${P} .resolve-actions[data-wap-arq] > div > button:first-of-type > span.truncate::after{font-size:14px;content:"Arquivar"}
${P} .resolve-actions[data-wap-arq=des] > div > button:first-of-type > span.truncate::after{content:"Desarquivar"}
${P} .resolve-actions[data-wap-arq] > div > button:first-of-type::before{content:"";width:16px;height:16px;flex:none;background:currentColor;-webkit-mask:${svg(ARQ, 'black')} center/16px no-repeat;mask:${svg(ARQ, 'black')} center/16px no-repeat}
${P} .resolve-actions[data-wap-arq=des] > div > button:first-of-type::before{-webkit-mask:${svg(DESARQ, 'black')} center/16px no-repeat;mask:${svg(DESARQ, 'black')} center/16px no-repeat}
@media (max-width:767px){
${P} [data-wap-cab] .resolve-actions[data-wap-arq] button:first-of-type{flex-direction:column!important;gap:1px!important;height:44px!important;min-width:44px!important;padding:2px 4px!important}
${P} [data-wap-cab] .resolve-actions[data-wap-arq] button:first-of-type::before{width:22px!important;height:22px!important;background:#54656f!important;-webkit-mask:${svg(ARQ, 'black', 2)} center/22px no-repeat!important;mask:${svg(ARQ, 'black', 2)} center/22px no-repeat!important}
${P} [data-wap-cab] .resolve-actions[data-wap-arq=des] button:first-of-type::before{-webkit-mask:${svg(DESARQ, 'black', 2)} center/22px no-repeat!important;mask:${svg(DESARQ, 'black', 2)} center/22px no-repeat!important}
${P} [data-wap-cab] .resolve-actions[data-wap-arq] button:first-of-type::after{content:"Arquivar";font:500 10px/1 ${F};color:#54656f;white-space:nowrap}
${P} [data-wap-cab] .resolve-actions[data-wap-arq=des] button:first-of-type::after{content:"Desarquivar"}
}
/* áudio igual ao WhatsApp: foto com microfone, ▶, onda, duração embaixo e o texto transcrito solto no balão */
${P} [data-wap-tr-nota]{display:none!important}
${P} [data-bubble-name=audio]{position:relative!important;min-width:min(330px,82vw)!important;padding:6px 8px 6px 6px!important;row-gap:0!important}
${P} [data-bubble-name=audio] .skip-context-menu{padding:0!important;width:100%;background:none!important;box-shadow:none!important}
${P} [data-bubble-name=audio] .skip-context-menu > div{display:grid!important;grid-template-columns:56px 38px minmax(0,1fr);grid-template-rows:32px 20px;column-gap:2px;align-items:center;width:100%}
${P} [data-bubble-name=audio] .skip-context-menu > div::before{content:"";grid-row:1/3;grid-column:1;width:52px;height:52px;border-radius:50%;background:${MIC} right -1px bottom -1px/20px no-repeat,${PESSOA} center 62%/34px no-repeat,#dfe5e7}
${P} [data-bubble-name=audio] .skip-context-menu > div > button:first-child{grid-row:1;grid-column:2;width:38px!important;height:32px!important;display:grid!important;place-content:center;background:none!important;color:#54656f!important}
${P} [data-bubble-name=audio] .skip-context-menu > div > button:first-child span{width:44px!important;height:44px!important;color:#54656f!important}
${P} [data-bubble-name=audio] .skip-context-menu > div > .tabular-nums{grid-row:2;grid-column:3;align-self:start;font-size:0!important;padding-left:2px}
${P} [data-bubble-name=audio] .skip-context-menu > div > .tabular-nums::after{content:attr(data-wap-dur);font:400 12px/1 ${F};color:#667781}
${P} [data-bubble-name=audio] .skip-context-menu > div > .flex-1{grid-row:1;grid-column:3;padding:0 2px 0 0!important}
${P} [data-bubble-name=audio] .skip-context-menu > div > button:not(:first-child){display:none!important}
/* VELOCIDADE igual ao WhatsApp (15/12): enquanto o áudio TOCA (o ▶ vira ⏸), a bolinha da foto dá lugar à pílula cinza com «1x / 1.5x / 2x», que é o botão nativo de velocidade do Chatwoot (o clique troca); parado, volta a foto */
${P} [data-bubble-name=audio] .skip-context-menu > div:has(> button:first-child [class*=pause]) > button.w-10{display:grid!important;grid-row:1/3;grid-column:1;justify-self:center;align-self:center;place-content:center;width:46px!important;height:28px!important;border-radius:14px!important;background:#54656f!important;z-index:2;position:relative}
${P} [data-bubble-name=audio] .skip-context-menu > div:has(> button:first-child [class*=pause]) > button.w-10 span{color:#fff!important;font:600 13px/1 ${F}!important}
${P} [data-bubble-name=audio] .skip-context-menu > div:has(> button:first-child [class*=pause])::before{opacity:0}
${P} [data-bubble-name=audio] input[type=range]{-webkit-appearance:none!important;appearance:none!important;width:100%!important;height:26px!important;margin:0!important;background:${ONDA} left center/100% 24px no-repeat!important;cursor:pointer}
${P} [data-bubble-name=audio] input[type=range]::-webkit-slider-runnable-track{height:26px;background:transparent}
${P} [data-bubble-name=audio] input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:13px;height:13px;border-radius:50%;background:#54656f;margin-top:6.5px;border:0}
${P} [data-bubble-name=audio] input[type=range]::-moz-range-thumb{width:13px;height:13px;border-radius:50%;background:#54656f;border:0}
${P} [data-bubble-name=audio] > div.text-xs{order:11;margin:2px 0 0 auto!important}
${P} [data-bubble-name=audio]:not(:has([data-wap-tr])) > div.text-xs{position:absolute!important;right:8px;bottom:6px;margin:0!important}
${P} [data-bubble-name=audio] > [data-dd-aval]{order:12}
${P} [data-wap-tr]{order:9;display:block;max-height:2.9em;overflow:hidden;width:100%;box-sizing:content-box;flex-basis:100%;margin:8px 4px 0;padding:8px 0 0;border-top:1px solid rgba(11,20,26,.08);background:none!important;font:400 13.5px/1.45 ${F};color:#3b4a54}
${P} [data-wap-tr]::before{content:"Transcrição · ";font-size:12px;font-weight:600;color:#8696a0}
${P} [data-wap-tr]::after{content:none}
${P} [data-wap-tr][data-wap-tr-corta]{cursor:pointer;-webkit-mask:linear-gradient(#000,#000) top/100% calc(100% - 1.45em) no-repeat,linear-gradient(90deg,#000 55%,transparent 96%) bottom/100% 1.45em no-repeat;mask:linear-gradient(#000,#000) top/100% calc(100% - 1.45em) no-repeat,linear-gradient(90deg,#000 55%,transparent 96%) bottom/100% 1.45em no-repeat}
${P} [data-wap-tr][data-wap-tr-aberta]{max-height:none;-webkit-mask:none;mask:none;cursor:text}
/* a transcrição mostra 2 linhas que ESMAECEM (máscara) e, só quando o texto é maior que isso, «Ver tudo» / «Ver menos» no canto de baixo à esquerda, na linha da hora; curta não tem botão nem cursor de mão */
${P} [data-bubble-name=audio]:has(> [data-wap-tr-mais]){position:relative}
${P} [data-wap-tr-mais]{position:absolute;left:12px;bottom:6px;z-index:1;margin:0;padding:0;border:0;background:none;color:#027eb5;font:600 12.5px/16px ${F};cursor:pointer;text-align:left}
${P} [data-wap-tr-mais]:hover{text-decoration:underline}
/* FOTO DO PACIENTE no áudio que ele manda (13/12, João: «cadê a foto do paciente?»): o JS põe a foto do contato da conversa aberta numa variável no <html> (data-dd-foto-pac) */
/* sem foto (ou foto que não carrega: o boneco fica por baixo), fica o boneco. Só no balão da esquerda (o que o paciente manda); o microfone continua por cima, no canto */
${P}[data-dd-foto-pac] .left-bubble[data-bubble-name=audio] .skip-context-menu > div::before{background:${MIC} right -1px bottom -1px/20px no-repeat,var(--dd-foto-pac) center/cover no-repeat,${PESSOA} center 62%/34px no-repeat,#dfe5e7}
/* texto da transcrição com 3 px de folga das bordas (13/12) */
${P} [data-bubble-name=audio] > [data-wap-tr]{padding-left:3px!important;padding-right:3px!important}
/* «Rascunho:» na lista */
${P} ${LIN} > div.py-3 > div.leading-6[data-wap-rasc]{display:flex!important;white-space:nowrap;overflow:hidden}
${P} ${LIN} > div.py-3 > div.leading-6[data-wap-rasc] > *{display:none!important}
${P} ${LIN} > div.py-3 > div.leading-6[data-wap-rasc][data-wap-rasc]::before{content:"Rascunho: "!important;display:inline!important;color:#1daa61!important;font-weight:600!important;padding:0!important;background:none!important;flex:none;white-space:pre}
${P} ${LIN} > div.py-3 > div.leading-6[data-wap-rasc]::after{content:attr(data-wap-rasc);overflow:hidden;text-overflow:ellipsis;min-width:0;color:#667781}
/* data flutuante ao rolar */
${P} [data-wap-dataflut]{position:fixed;z-index:25;transform:translateX(-50%);background:#fff;color:#54656f;font:500 12.5px/1 ${F};padding:6px 12px;border-radius:8px;box-shadow:0 1px .5px rgba(11,20,26,.13);pointer-events:none;opacity:0;transition:opacity .25s}
${P} [data-wap-dataflut][data-on]{opacity:1}
`.trim();

/**
 * Funções puras do lote 3 (testadas com `new Function`; no navegador entram no MESMO bloco do modo):
 *  - duracaoDe(texto): «0:03 / 0:07» -> «0:07» (parado) ou o tempo que corre (tocando); vazio enquanto o navegador ainda não sabe a duração (0:00);
 *  - textoDaTranscricao(nota): o que está entre « e » depois de «Transcrição do áudio:» (a hora que o paciente falou, «às 14:30», fica);
 *  - casarTranscricoes(msgs): quem é a transcrição de quem. Cada webhook transcreve o seu áudio sozinho, então a ordem das notas NÃO é a dos áudios.
 *    Nota NOVA leva o id do áudio (`content_attributes.dd_transcricao_de`): casa por id, sem dúvida (e a de um áudio que não está na tela não casa com outro).
 *    Nota ANTIGA (sem id) só casa quando não há dúvida: no trecho de áudios e notas seguidos, a cada nota há UM só áudio
 *    esperando (áudio no fim do trecho que ainda espera a sua nota não atrapalha); senão nenhuma nota antiga do trecho casa e todas ficam visíveis (que é o certo na dúvida);
 *  - duracaoDe aceita também horas («1:02:03 / 1:05:00»);
 *  - rascunhosDe(json): { idDaConversa: 'texto limpo (até 120)' } só das caixas «Responder» (draft-<id>-REPLY);
 *  - rotuloArquivar(texto): 'arq' para «Resolver…», 'des' para «Reabrir…», '' para o resto.
 */
export const LOGICA_LOTE3_JS = String.raw`
  function segundosDe(t){
    var p = String(t).split(':'), n = 0;
    for (var i = 0; i < p.length; i++) n = n * 60 + Number(p[i]);
    return n;
  }
  function duracaoDe(texto){
    var m = String(texto || '').match(/(\d+(?::\d+){1,2})\s*\/\s*(\d+(?::\d+){1,2})/); if (!m) return '';
    var pos = segundosDe(m[1]), tot = segundosDe(m[2]), v = pos > 0 ? pos : tot;
    if (!(v > 0)) return '';
    var h = Math.floor(v / 3600), mi = Math.floor((v % 3600) / 60), se = v % 60;
    return h > 0 ? h + ':' + ('0' + mi).slice(-2) + ':' + ('0' + se).slice(-2) : mi + ':' + ('0' + se).slice(-2);
  }
  function textoDaTranscricao(nota){
    var s = String(nota || ''), i = s.search(/Transcrição do áudio:?/i); if (i < 0) return '';
    var r = s.slice(i).replace(/^Transcrição do áudio:?/i, ''), a = r.indexOf('«'), z = r.lastIndexOf('»');
    // dentro das aspas tudo é fala do paciente (inclusive «amanhã às 14:30»); fora delas não há o que cortar
    if (a >= 0 && z > a) return r.slice(a + 1, z).replace(/^\s+|\s+$/g, '');
    return r.replace(/^[\s"]+|[\s"]+$/g, '');
  }
  // msgs: [{ id, t, de }] na ordem da tela; t = 'a' áudio, 'n' nota de transcrição, 'o' qualquer outra coisa (quebra o trecho); de = id do áudio que a nota declara (notas novas), '' nas antigas.
  // Devolve [{ nota, audio }].
  function casarTranscricoes(msgs){
    var l = msgs || [], pares = [], porId = {}, i;
    for (i = 0; i < l.length; i++) if (l[i].t === 'a') porId[l[i].id] = true;
    // 1) nota NOVA: leva o id do áudio, casa sem dúvida (e a nota de um áudio que não está na tela não casa com nenhum outro)
    var usadoA = {}, tiraN = {};
    for (i = 0; i < l.length; i++) {
      if (l[i].t !== 'n' || !l[i].de) continue;
      tiraN[l[i].id] = true;
      if (porId[l[i].de] && !usadoA[l[i].de]) { usadoA[l[i].de] = true; pares.push({ nota: l[i].id, audio: l[i].de }); }
    }
    // 2) nota ANTIGA (sem id): só casa quando não há dúvida. No trecho de áudios e notas seguidos, a cada nota tem de haver
    // exatamente UM áudio esperando (áudio no fim, ainda sem nota, não atrapalha); senão NENHUMA nota antiga do trecho casa (e fica visível)
    var rest = [];
    for (i = 0; i < l.length; i++) if (!(l[i].t === 'n' && tiraN[l[i].id]) && !(l[i].t === 'a' && usadoA[l[i].id])) rest.push(l[i]);
    i = 0;
    while (i < rest.length) {
      if (rest[i].t === 'o') { i++; continue; }
      var fila = [], achados = [], notas = 0, ok = true;
      while (i < rest.length && rest[i].t !== 'o') {
        if (rest[i].t === 'a') fila.push(rest[i].id);
        else { notas++; if (fila.length === 1) achados.push({ nota: rest[i].id, audio: fila.shift() }); else ok = false; }
        i++;
      }
      if (ok && notas === achados.length) for (var k = 0; k < achados.length; k++) pares.push(achados[k]); // áudio que ainda espera a nota (no fim do trecho) não atrapalha
    }
    return pares;
  }
  function rascunhosDe(json){
    var o = {}; var d; try { d = JSON.parse(json || '{}'); } catch (e) { return o; }
    if (!d || typeof d !== 'object') return o;
    for (var k in d) {
      var m = String(k).match(/^draft-(\d+)-REPLY$/); if (!m) continue;
      var t = String(d[k] || '').replace(/[*_\u0060>#]/g, '').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
      if (t) o[m[1]] = t.slice(0, 120);
    }
    return o;
  }
  function rotuloArquivar(texto){
    var t = String(texto || '').replace(/^\s+|\s+$/g, '');
    return /^Resolver/.test(t) ? 'arq' : /^Reabrir/.test(t) ? 'des' : '';
  }
  // a transcrição corta quando o texto inteiro é mais alto que a caixa de 2 linhas (2 px de folga para o arredondamento)
  function cortaTranscricao(alturaTotal, alturaCaixa){ return Number(alturaTotal) > Number(alturaCaixa) + 2; }
  return { cortaTranscricao: cortaTranscricao, duracaoDe: duracaoDe, textoDaTranscricao: textoDaTranscricao, casarTranscricoes: casarTranscricoes, rascunhosDe: rascunhosDe, rotuloArquivar: rotuloArquivar };
`;

/**
 * A parte do lote 3 que toca a tela (vai no MESMO bloco do modo; usa `loja`, `conversa` e `visualWap` do bloco). Só marca atributos nos nós do Chatwoot,
 * cria 1 div de transcrição por balão de áudio e 1 nó para a data flutuante; escreve ao DOM só quando o valor muda; nenhuma escrita no Chatwoot.
 */
export const GLUE_LOTE3_JS = String.raw`
  var l3Ativo = false, pillDF = null, pillAte = 0, dfConv = -1, dfDesde = 0, dfNoFim = false;
  function duracaoAudios(){
    var ts = document.querySelectorAll('[data-bubble-name=audio] .skip-context-menu > div > .tabular-nums');
    for (var i = 0; i < ts.length; i++) { var d = L3.duracaoDe(ts[i].textContent); if (d) { if (ts[i].getAttribute('data-wap-dur') !== d) ts[i].setAttribute('data-wap-dur', d); } else if (ts[i].hasAttribute('data-wap-dur')) ts[i].removeAttribute('data-wap-dur'); }
  }
  // só o áudio que o PACIENTE manda (message_type 0) é transcrito; o áudio da clínica não ganha nota e por isso não entra na conta (é pulado)
  function temAnexoAudio(m){
    var as = m && m.attachments; if (!as || !as.length) return false;
    for (var i = 0; i < as.length; i++) if (as[i] && String(as[i].file_type) === 'audio') return true;
    return false;
  }
  function ehAudioMsg(m){ return !!m && !m.private && m.message_type === 0 && temAnexoAudio(m); }
  // fora da conta do casamento: atividade e áudio da própria clínica (não ganham nota). Usado pela bolha e pela galeria de mídia
  function foraDaConta(m){ return !!m && (m.message_type === 2 || (m.message_type === 1 && !m.private && temAnexoAudio(m))); }
  // 'a' = áudio do paciente, 'n' = nota «Transcrição do áudio», 'o' = outra
  function tipoNaConta(m){ return ehAudioMsg(m) ? 'a' : ehNotaTranscricao(m) ? 'n' : 'o'; }
  // só a nota privada que COMEÇA com «🎙️ Transcrição do áudio:» (o emoji pode vir sem o seletor de variação)
  function ehNotaTranscricao(m){ return !!m && m.private === true && /^\s*\uD83C\uDF99\uFE0F?\s*Transcrição do áudio:/.test(String(m.content || '')); }
  function audioDaNota(m){ var ca = m && m.content_attributes, v = ca && ca.dd_transcricao_de; return v ? String(v) : ''; }
  // o texto da transcrição de UM áudio (pelo id da mensagem) a partir das mensagens da loja, pelo MESMO casamento da bolha (L3.casarTranscricoes); '' na dúvida. Usado pela galeria de mídia
  function transcricaoDoAudio(msgs, audioId){
    var seq = [], porId = {}, i;
    for (i = 0; i < msgs.length; i++) {
      var m = msgs[i]; if (!m || foraDaConta(m)) continue;
      var t = tipoNaConta(m), id = String(m.id);
      seq.push({ id: id, t: t, de: t === 'n' ? audioDaNota(m) : '' }); porId[id] = m;
    }
    var pares = L3.casarTranscricoes(seq);
    for (i = 0; i < pares.length; i++) if (pares[i].audio === String(audioId)) return L3.textoDaTranscricao(porId[pares[i].nota].content);
    return '';
  }
  // a nota privada «Transcrição do áudio» passa para DENTRO do balão do áudio dela. O casamento vem do store (ordem na tela), nunca do texto da tela:
  // só some a nota que entrou num balão; na dúvida a nota continua visível.
  function transcricaoNoBalao(){
    var chat = conversa(), cs = document.querySelectorAll('.message-bubble-container[data-message-id]'), porId = {}, i;
    if (chat && chat.messages) for (i = 0; i < chat.messages.length; i++) porId[chat.messages[i].id] = chat.messages[i];
    // trocando de conversa a tela ainda tem os balões da anterior e a loja já tem as da nova (ou ainda nenhuma): nenhum balão se resolve, e então não se mexe em nada (senão o texto some e volta)
    var achadas = 0; for (i = 0; i < cs.length; i++) if (porId[cs[i].getAttribute('data-message-id')]) achadas++;
    if (cs.length && !achadas) return;
    var seq = [], info = {};
    for (i = 0; i < cs.length; i++) {
      var id = cs[i].getAttribute('data-message-id'), m = porId[id];
      if (foraDaConta(m)) continue;
      var t = tipoNaConta(m);
      seq.push({ id: id, t: t, de: t === 'n' ? audioDaNota(m) : '' }); info[id] = { c: cs[i], m: m };
    }
    var pares = L3.casarTranscricoes(seq), notaDe = {}, p;
    // a nota que é a 1ª do dia carrega o selo do dia no mesmo item: esconder a nota esconderia o selo, então ela fica visível (e o texto não vai para o balão)
    for (p = 0; p < pares.length; p++) { var nt = info[pares[p].nota]; if (nt.c.hasAttribute('data-dd-dia')) continue; var tx = L3.textoDaTranscricao(nt.m.content); if (tx) notaDe[pares[p].audio] = { nota: pares[p].nota, texto: tx }; }
    var escondidas = {};
    for (i = 0; i < cs.length; i++) {
      var c = cs[i], cid = c.getAttribute('data-message-id'), bolha = c.querySelector('.left-bubble') || c.querySelector('.right-bubble'), d = bolha && bolha.querySelector('[data-wap-tr]'), w = notaDe[cid];
      if (!bolha) continue;
      if (w && ehAudioMsg(info[cid] && info[cid].m)) {
        if (!d) { d = document.createElement('div'); d.setAttribute('data-wap-tr', ''); d.textContent = w.texto; d.addEventListener('click', trAlternar); bolha.appendChild(d); }
        else if (d.textContent !== w.texto) d.textContent = w.texto;
        escondidas[w.nota] = true;
      } else if (d && d.parentNode) d.parentNode.removeChild(d);
    }
    for (i = 0; i < cs.length; i++) {
      var tem = cs[i].hasAttribute('data-wap-tr-nota'), quer = !!escondidas[cs[i].getAttribute('data-message-id')];
      if (quer && !tem) cs[i].setAttribute('data-wap-tr-nota', ''); else if (!quer && tem) cs[i].removeAttribute('data-wap-tr-nota');
    }
  }
  // transcrição longa: abre e fecha no clique (no texto ou no «Ver tudo» / «Ver menos»). O botão só existe quando o texto corta (ou já está aberto) e fica logo depois do texto, dentro do balão
  function trAlternar(ev){
    var alvo = ev && ev.currentTarget, tr = alvo && alvo.hasAttribute('data-wap-tr-mais') ? alvo.previousElementSibling : alvo;
    if (!tr || !tr.hasAttribute('data-wap-tr')) return;
    if (!tr.hasAttribute('data-wap-tr-corta') && !tr.hasAttribute('data-wap-tr-aberta')) return; // curta (cabe em 2 linhas): nada abre
    if (tr.hasAttribute('data-wap-tr-aberta')) tr.removeAttribute('data-wap-tr-aberta'); else tr.setAttribute('data-wap-tr-aberta', '');
    trBotoes();
  }
  function trBotoes(){
    var orfaos = document.querySelectorAll('[data-wap-tr-mais]');
    for (var o = 0; o < orfaos.length; o++) { var ant = orfaos[o].previousElementSibling; if ((!ant || !ant.hasAttribute('data-wap-tr')) && orfaos[o].parentNode) orfaos[o].parentNode.removeChild(orfaos[o]); }
    var ts = document.querySelectorAll('[data-wap-tr]');
    for (var i = 0; i < ts.length; i++) {
      var tr = ts[i], prox = tr.nextElementSibling, bt = prox && prox.hasAttribute('data-wap-tr-mais') ? prox : null, aberta = tr.hasAttribute('data-wap-tr-aberta');
      var corta = aberta || L3.cortaTranscricao(tr.scrollHeight, tr.clientHeight);
      if (corta !== tr.hasAttribute('data-wap-tr-corta')) { if (corta) tr.setAttribute('data-wap-tr-corta', ''); else tr.removeAttribute('data-wap-tr-corta'); } // a marca liga o esmaecer e o cursor de mão
      if (corta && !bt) { bt = document.createElement('button'); bt.type = 'button'; bt.setAttribute('data-wap-tr-mais', ''); bt.addEventListener('click', trAlternar); tr.parentNode.insertBefore(bt, tr.nextSibling); }
      else if (!corta && bt) { bt.parentNode.removeChild(bt); bt = null; }
      if (bt) { var rot = aberta ? 'Ver menos' : 'Ver tudo'; if (bt.textContent !== rot) bt.textContent = rot; }
    }
  }
  // «Rascunho:» só na linha que tem CERTEZA de ser daquela conversa: dois contatos com o mesmo nome = nenhum dos dois recebe o rascunho do outro
  function rascunhosNaLista(){
    var rs; try { rs = L3.rascunhosDe(localStorage.getItem('draftMessages')); } catch (e) { rs = {}; }
    var s = loja(), cs = (s && s.getters && s.getters.getAllConversations) || [], porNome = {}, i;
    for (i = 0; i < cs.length; i++) { var nm = String(((cs[i].meta || {}).sender || {}).name || '').replace(/^\s+|\s+$/g, '').toLowerCase(); if (nm) porNome[nm] = porNome[nm] ? 'dup' : cs[i]; }
    var linhas = document.querySelectorAll('.conversations-list .relative.flex.items-start');
    for (i = 0; i < linhas.length; i++) {
      var pv = linhas[i].querySelector('div.leading-6'); if (!pv) continue;
      var h = linhas[i].querySelector('h4'), c = h && porNome[String(h.textContent || '').replace(/^\s+|\s+$/g, '').toLowerCase()], t = c && c !== 'dup' && rs[c.id];
      if (t) { if (pv.getAttribute('data-wap-rasc') !== t) pv.setAttribute('data-wap-rasc', t); } else if (pv.hasAttribute('data-wap-rasc')) pv.removeAttribute('data-wap-rasc');
    }
  }
  function rotuloResolver(){
    var ras = document.querySelectorAll('.resolve-actions');
    for (var i = 0; i < ras.length; i++) {
      var sp = ras[i].querySelector('button:first-of-type > span.truncate'), r = L3.rotuloArquivar(sp ? sp.textContent : '');
      if (r) { if (ras[i].getAttribute('data-wap-arq') !== r) ras[i].setAttribute('data-wap-arq', r); } else if (ras[i].hasAttribute('data-wap-arq')) ras[i].removeAttribute('data-wap-arq');
    }
  }
  // data flutuante: chamada pelo ouvinte de rolagem que já existe; some sozinha na próxima passada depois de ~1,3 s (sem timer)
  function dataFlutuante(sc){
    if (!visualWap() || !sc || !sc.getBoundingClientRect) return;
    // rolagem que o próprio Chatwoot faz (abrir a conversa, acompanhar mensagem nova no fim) não é a pessoa rolando: não mostra a data
    var chat = conversa(), cid = chat ? chat.id : 0, noFim = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 8, seguiu = noFim && dfNoFim;
    if (cid !== dfConv) { dfConv = cid; dfDesde = Date.now(); }
    dfNoFim = noFim;
    if (Date.now() - dfDesde < 1500 || seguiu) return;
    var r = sc.getBoundingClientRect(), rot = null, cs = sc.querySelectorAll('[data-dd-dia]');
    for (var i = 0; i < cs.length; i++) { if (cs[i].getBoundingClientRect().top <= r.top + 40) rot = cs[i].getAttribute('data-dd-dia'); else break; }
    if (!pillDF) { pillDF = document.createElement('div'); pillDF.setAttribute('data-wap-dataflut', ''); document.body.appendChild(pillDF); }
    if (!rot) { pillDF.removeAttribute('data-on'); pillAte = 0; return; }
    var esq = Math.round(r.left + r.width / 2) + 'px', topo = Math.round(r.top + 10) + 'px';
    if (pillDF.textContent !== rot) pillDF.textContent = rot;
    if (pillDF.style.left !== esq) pillDF.style.left = esq;
    if (pillDF.style.top !== topo) pillDF.style.top = topo;
    pillDF.setAttribute('data-on', ''); pillAte = Date.now() + 1300;
  }
  // FOTO DO PACIENTE no áudio (13/12): a foto do contato da conversa aberta, a mesma do topo (loja do Chatwoot: meta.sender.thumbnail), vira a variável --dd-foto-pac no <html>.
  // Só endereço http(s); aspas, barra invertida e espaço são codificados (a variável vai dentro de url("...")). Sem foto (ou contato sem foto), sai a marca e fica o boneco. Só leitura.
  var fotoPac = '';
  function fotoDoPaciente(){
    var c = conversa(), snd = c && c.meta && c.meta.sender, u = snd && typeof snd.thumbnail === 'string' ? snd.thumbnail : '', h = document.documentElement;
    if (!/^https?:\/\//i.test(u)) u = '';
    if (/@g\.us$/i.test(String((snd && snd.identifier) || ''))) u = ''; // conversa de GRUPO: a foto é do grupo, não de quem mandou o áudio
    if (u === fotoPac) return;
    fotoPac = u;
    if (u) { h.style.setProperty('--dd-foto-pac', 'url("' + u.replace(/["\\\s]/g, function(x){ return encodeURIComponent(x); }) + '")'); h.setAttribute('data-dd-foto-pac', ''); }
    else { h.style.removeProperty('--dd-foto-pac'); h.removeAttribute('data-dd-foto-pac'); }
  }
  function limparLote3(){
    var bs = document.querySelectorAll('[data-wap-tr-mais]'); for (var b = 0; b < bs.length; b++) if (bs[b].parentNode) bs[b].parentNode.removeChild(bs[b]);
    var ts = document.querySelectorAll('[data-wap-tr]'); for (var i = 0; i < ts.length; i++) if (ts[i].parentNode) ts[i].parentNode.removeChild(ts[i]);
    var as = document.querySelectorAll('[data-wap-tr-nota],[data-wap-rasc],[data-wap-arq],[data-wap-dur]');
    for (var k = 0; k < as.length; k++) { as[k].removeAttribute('data-wap-tr-nota'); as[k].removeAttribute('data-wap-rasc'); as[k].removeAttribute('data-wap-arq'); as[k].removeAttribute('data-wap-dur'); }
    if (pillDF && pillDF.parentNode) pillDF.parentNode.removeChild(pillDF); pillDF = null; pillAte = 0;
    if (fotoPac) { fotoPac = ''; document.documentElement.style.removeProperty('--dd-foto-pac'); document.documentElement.removeAttribute('data-dd-foto-pac'); }
  }
  function atualizarLote3(){
    if (!visualWap()) { if (l3Ativo) { l3Ativo = false; limparLote3(); } return; }
    l3Ativo = true;
    duracaoAudios(); transcricaoNoBalao(); trBotoes(); rascunhosNaLista(); rotuloResolver(); fotoDoPaciente();
    if (pillDF && pillAte && Date.now() > pillAte) { pillDF.removeAttribute('data-on'); pillAte = 0; }
  }
`;

/** Cola o lote 3 dentro do JS do modo: a lógica pura vira `var L3 = (function(){ ... })();` e a parte que usa a tela vem logo depois. */
export const logicaLote3Js = () => `var L3 = (function(){${LOGICA_LOTE3_JS}})();${GLUE_LOTE3_JS}`;
