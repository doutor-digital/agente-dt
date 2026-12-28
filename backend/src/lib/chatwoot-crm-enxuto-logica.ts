/**
 * Regras PURAS do «CRM enxuto» (07/12/2026), escritas uma vez e usadas em dois lugares: o `menu.js` (modo WhatsApp, `chatwoot-modo-whatsapp.ts`) e os testes. O texto
 * `LOGICA_CRM_ENXUTO_JS` é o MESMO que o navegador recebe: o teste o executa de verdade (`new Function`), então o que foi testado é o que vai ao ar.
 *
 *  - quais registros da conversa são AUTOMÁTICOS (somem por padrão: mensagens primeiro, como no Intercom). Lista de prefixos num lugar só: `PREFIXOS_REGISTRO_AUTOMATICO`;
 *  - há quanto tempo o paciente espera uma resposta HUMANA (a resposta automática do robô não conta) e a cor dessa espera;
 *  - a data da consulta «seg 07/12 às 19h»;
 *  - o PRÓXIMO PASSO da conversa: responder, «veio na avaliação?», «confirmar a de amanhã» ou «nada pendente».
 *
 * Sem DOM, sem rede: entra o objeto da conversa (do estado do Chatwoot) e a hora; sai um objeto simples. ES5 puro e sem crase nem «${» (vai dentro de um String.raw).
 */

/**
 * Notas privadas que o SISTEMA escreve (agenda, régua, pausa da IA…) e que, por padrão, ficam escondidas. Comparação sem o seletor de emoji (U+FE0F), logo «⏸️ IA pausada»
 * casa com «⏸ IA pausada». Ficam VISÍVEIS: nota escrita por gente e «🎙️ Transcrição do áudio». Mais um padrão fora da lista: o alerta «🔔 @Fulana ⏰ … está esperando resposta».
 */
export const PREFIXOS_REGISTRO_AUTOMATICO: readonly string[] = [
  '📅 Agenda da franquia',
  '🛑 Régua',
  '🤖 Régua',
  '⏸ IA pausada',
  '▶ IA',
  '🤖 Sofia respondeu por aqui',
];

// String.raw: o que está aqui é o JavaScript que o navegador recebe. Sem crases nem «${» aqui dentro.
export const LOGICA_CRM_ENXUTO_JS = String.raw`(function(){
  var PREFIXOS = __PREFIXOS__;
  var DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  function semSeletor(t){ return String(t == null ? '' : t).replace(/\uFE0F/g, '').replace(/^\s+/, ''); }
  function dois(n){ return (n < 10 ? '0' : '') + n; }

  // ── registros automáticos ─────────────────────────────────────────────────────────────────────────────────────────────
  function notaAutomatica(texto){
    var t = semSeletor(texto);
    for (var i = 0; i < PREFIXOS.length; i++) if (t.indexOf(semSeletor(PREFIXOS[i])) === 0) return true;
    return /^🔔\s*@\S+[\s\S]*⏰[\s\S]*esperando resposta/.test(t);
  }
  // m = a mensagem do estado do Chatwoot: message_type 2 = linha de atividade; private = nota. Atividade some, menos «Atribuído a…»; nota some só se for do sistema; o resto nunca
  function registroAutomatico(m){
    if (!m) return false;
    if (m.message_type === 2) return !/^\s*Atribuído a/.test(String(m.content || ''));
    if (m.private === true) return notaAutomatica(m.content);
    return false;
  }

  // ── espera por resposta humana ────────────────────────────────────────────────────────────────────────────────────────
  // só o aviso automático «Recebemos sua mensagem» NÃO tira o paciente da espera. Qualquer outra resposta (a da Sofia, que também sai pelo agent_bot, inclusive) é resposta de verdade
  function respostaAutomatica(m){ return /Recebemos sua mensagem/i.test(String(m.content || '')); }
  // quando o paciente começou a esperar (segundos desde 1970) ou null. A conta parte da 1ª mensagem dele sem resposta HUMANA depois; se a lista carregada acaba antes de achar
  // uma resposta (só as últimas mensagens vêm no estado), o waiting_since do Chatwoot completa
  function esperaDesde(chat){
    if (!chat || chat.status === 'resolved') return null;
    var ms = [], todas = chat.messages || [];
    for (var i = 0; i < todas.length; i++) { var x = todas[i]; if (x && !x.private && (x.message_type === 0 || x.message_type === 1)) ms.push(x); }
    ms.sort(function(a, b){ return (a.created_at || 0) - (b.created_at || 0); });
    var t = null, humano = false;
    for (var k = ms.length - 1; k >= 0; k--) {
      var m = ms[k];
      if (m.message_type === 0) { t = m.created_at; continue; }
      if (respostaAutomatica(m)) continue;
      humano = true; break;
    }
    // conversa aberta pelo lembrete de consulta (etiqueta lembrete-consulta) sem fala do paciente: o waiting_since é o da CRIAÇÃO, não de um paciente esperando
    var marcada = false, rot = chat.labels || [];
    for (var r = 0; r < rot.length; r++) if (String(rot[r]).replace(/^\s+|\s+$/g, '').toLowerCase() === 'lembrete-consulta') marcada = true;
    if (!humano && !marcada) { var ws = Number(chat.waiting_since) || 0; if (ws > 0 && (t === null || ws < t)) t = ws; }
    return t;
  }
  function segundosEsperando(chat, agoraMs){
    var t = esperaDesde(chat); if (t === null) return 0;
    return Math.max(1, Math.round(agoraMs / 1000 - t));
  }
  // «6 min», «4h50», «2d»
  function textoEspera(s){
    var m = Math.max(1, Math.round(s / 60)); if (m < 60) return m + ' min';
    var h = Math.floor(m / 60); if (h < 24) return h + 'h' + dois(m % 60);
    return Math.floor(h / 24) + 'd';
  }
  // verde até 15 min, amarelo até 1 h, vermelho acima
  function corEspera(s){ return s > 3600 ? 'vermelho' : s > 900 ? 'amarelo' : 'verde'; }

  // ── datas da consulta ─────────────────────────────────────────────────────────────────────────────────────────────────
  function isoLocal(d){ return d.getFullYear() + '-' + dois(d.getMonth() + 1) + '-' + dois(d.getDate()); }
  function dia10(v){ var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '')); return m ? m[0] : null; }
  // «19:00» → «19h», «19:30» → «19h30», «9h» → «9h»; texto que não é hora → ''
  function horaCurta(h){
    var m = /^\s*(\d{1,2})\s*(?::|h)\s*(\d{2})?/.exec(String(h || '')); if (!m) return '';
    var hh = String(Number(m[1])); return m[2] && m[2] !== '00' ? hh + 'h' + m[2] : hh + 'h';
  }
  // «9h», «9h30», «14H30», «09:30» e «9:30» → «09:30» (HH:MM, 24 h); incompleto («14:», «14:3») ou texto que não é hora → ''
  function horaNormal(h){
    var m = /^\s*(\d{1,2})\s*(?:(:)\s*(\d{2})|[hH]\s*(\d{2})?)\s*$/.exec(String(h || '')); if (!m) return '';
    var hh = Number(m[1]), mm = m[3] || m[4] || '00'; if (hh > 23 || Number(mm) > 59) return '';
    return (hh < 10 ? '0' : '') + hh + ':' + mm;
  }
  function diaDaSemana(iso){ var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso); return m ? DIAS[new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getDay()] + ' ' + m[3] + '/' + m[2] : ''; }
  // «seg 07/12 às 19h»: da data_consulta (+hora_consulta) ou, sem ela, da proxima_sessao (+hora_sessao). Sem data, null (nada aparece)
  function consultaDe(attrs){
    var a = attrs || {}, d = dia10(a.data_consulta), h = a.hora_consulta;
    if (!d) { d = dia10(a.proxima_sessao); h = a.hora_sessao; }
    if (!d) return null;
    var hc = horaCurta(h);
    return diaDaSemana(d) + (hc ? ' às ' + hc : '');
  }

  // a consulta foi PERDIDA? («Não compareceu» → Faltou, «Desmarcado» → Desmarcou, «Remarcado» → Remarcou): o texto da pílula do topo e se ela é vermelha (faltou/desmarcou) ou âmbar (remarcou).
  // Qualquer outra situação (Agendado, Confirmado, Atendido, vazia): null, e o chip fica como sempre foi
  var SITUACAO_PERDIDA = { 'Não compareceu': ['Faltou', 'vermelho'], 'Desmarcado': ['Desmarcou', 'vermelho'], 'Remarcado': ['Remarcou', 'ambar'] };
  function situacaoPerdidaDe(attrs){
    var s = String((attrs && attrs.situacao_consulta) || '').trim();
    return Object.prototype.hasOwnProperty.call(SITUACAO_PERDIDA, s) ? { texto: SITUACAO_PERDIDA[s][0], tom: SITUACAO_PERDIDA[s][1] } : null;
  }

  // ── próximo passo ─────────────────────────────────────────────────────────────────────────────────────────────────────
  function primeiroNome(chat){
    var n = String((chat && chat.meta && chat.meta.sender && chat.meta.sender.name) || '').trim().split(/\s+/)[0] || '';
    return n ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : 'o paciente';
  }
  // ordem: a) paciente esperando; b) agendado/confirmado com a data já passada e a situação ainda ABERTA («veio?»: vazia, Agendado ou Confirmado; Atendido, Desmarcado,
  // Não compareceu etc. já foram resolvidos); c) consulta amanhã; d) nada
  function proximoPasso(chat, agoraMs){
    var at = (chat && chat.custom_attributes) || {}, nome = primeiroNome(chat), s = segundosEsperando(chat, agoraMs);
    if (s > 0) return { tipo: 'responder', nome: nome, segundos: s, espera: textoEspera(s), cor: corEspera(s) };
    var hoje = new Date(agoraMs), amanha = new Date(agoraMs + 864e5), dc = dia10(at.data_consulta);
    var etapa = String(at.etapa || ''), situ = String(at.situacao_consulta || '').trim();
    var situAberta = situ === '' || situ === 'Agendado' || situ === 'Confirmado';
    if (dc && situAberta && (etapa === 'Agendado' || etapa === 'Confirmado') && dc < isoLocal(hoje)) return { tipo: 'veio', nome: nome, dia: dc.slice(8, 10) + '/' + dc.slice(5, 7) };
    if (dc && dc === isoLocal(amanha)) return { tipo: 'confirmar', nome: nome, hora: horaCurta(at.hora_consulta), dia: diaDaSemana(dc) };
    return { tipo: 'nada', nome: nome };
  }
  // o texto que o botão «Confirmar» põe na caixa de escrever para a atendente REVISAR e enviar (nunca é enviado sozinho)
  function textoDeConfirmacao(passo){
    var nome = /^[A-Za-zÀ-ÖØ-öø-ÿ]/.test(String(passo.nome || '')) && passo.nome !== 'o paciente' ? ', ' + passo.nome : '';
    return 'Olá' + nome + '! Passando para confirmar sua consulta de amanhã (' + passo.dia + ')' + (passo.hora ? ' às ' + passo.hora : '') + '. Pode confirmar sua presença? 😊';
  }
  // o que gravar quando a pessoa diz «Não veio»: situacao_consulta = «Não compareceu» (o de/para de 12/11: a conversa SEGUE na etapa e na régua de falta), só se o valor EXISTIR nas
  // opções do CRM (defs = definições dos atributos). A etapa NUNCA é mexida aqui. Sem a opção, vazio: a tela abre o menu de etapa
  function gravarNaoVeio(defs){
    function tem(chave, valor){ var d = defs && defs[chave], l = d && d.attribute_values; if (!l) return false; for (var i = 0; i < l.length; i++) if (String(l[i]) === valor) return true; return false; }
    var o = {};
    if (tem('situacao_consulta', 'Não compareceu')) o.situacao_consulta = 'Não compareceu';
    return o;
  }

  return { notaAutomatica: notaAutomatica, registroAutomatico: registroAutomatico, respostaAutomatica: respostaAutomatica, esperaDesde: esperaDesde, segundosEsperando: segundosEsperando,
    textoEspera: textoEspera, corEspera: corEspera, consultaDe: consultaDe, situacaoPerdidaDe: situacaoPerdidaDe, horaCurta: horaCurta, horaNormal: horaNormal, proximoPasso: proximoPasso, textoDeConfirmacao: textoDeConfirmacao, gravarNaoVeio: gravarNaoVeio, primeiroNome: primeiroNome };
})()`;

/** O JavaScript das regras, com a lista de prefixos já dentro (vai no `menu.js`; os testes executam este mesmo texto). */
export function logicaCrmEnxutoJs(): string {
  return LOGICA_CRM_ENXUTO_JS.split('__PREFIXOS__').join(JSON.stringify(PREFIXOS_REGISTRO_AUTOMATICO));
}
