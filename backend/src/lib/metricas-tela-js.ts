/**
 * Os textos e as contas de tela da página «Métricas» do CRM (`lib/metricas-pagina.ts`): dinheiro com a moeda, «dados até DD/MM», o que cada situação de fonte
 * quer dizer em português simples e o que dizer quando a API recusa. UMA cópia só: a página tem o marcador `/*__METRICAS_JS__*\/` e `paginaDasMetricas` chama
 * `comMetricasNaPagina`. Fica fora do texto da página para os testes poderem rodá-lo de verdade (`vm`) com a RESPOSTA REAL dos handlers de `/api/v1`.
 *
 * Regras que isto garante para a tela:
 *  - dinheiro SEMPRE com a moeda («US$ 12,34», «R$ 1.234,56»), nunca um número solto; USD e BRL nunca viram um total só;
 *  - dia que não chegou da Meta NÃO é zero: vira «dados até DD/MM» (ou «a partir de DD/MM» quando a clínica começou a ser lida depois do início);
 *  - nada de jargão para quem não é técnico (WABA, token, insights, endpoint…): cada estado da API vira uma frase de gente.
 *
 * Sem crase nem `${` (a página é um String.raw) e sem sintaxe nova demais (iPhone antigo derruba o script inteiro).
 */

export const MARCADOR_DAS_METRICAS = '/*__METRICAS_JS__*/';

export const METRICAS_NA_PAGINA_JS = String.raw`var SIMBOLO_DA_MOEDA = { BRL: 'R$', USD: 'US$', EUR: '€' };
  var NOME_DA_MOEDA = { BRL: 'real (BRL)', USD: 'dólar (USD)', EUR: 'euro (EUR)' };
  var NOME_DA_FONTE = { whatsapp_custo: 'Custo do WhatsApp', whatsapp_modelos: 'Modelos de mensagem do WhatsApp', meta_ads: 'Anúncios (Facebook e Instagram)', instagram: 'Instagram' };
  var NOME_DA_CATEGORIA = { MARKETING: 'Marketing (promoções e convites)', UTILITY: 'Utilidade (avisos e lembretes)', AUTHENTICATION: 'Autenticação (códigos)', SERVICE: 'Atendimento (o paciente escreveu primeiro)' };

  function numeroTxt(n, casas){
    if (typeof n !== 'number' || !isFinite(n)) return '—';
    var c = casas || 0;
    try { return new Intl.NumberFormat('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c }).format(n); } catch (e) { return String(n); }
  }
  // dinheiro SEMPRE com a moeda; sem valor ou sem moeda vira traço (nunca «0»). casas: 2 (padrão) ou 4 (preço de uma mensagem)
  function dinheiroTxt(d, casas){
    if (!d || typeof d.valor !== 'number' || !isFinite(d.valor) || !d.moeda) return '—';
    var m = String(d.moeda).toUpperCase();
    return (SIMBOLO_DA_MOEDA[m] || m) + ' ' + numeroTxt(d.valor, casas || 2);
  }
  function moedaNome(m){ var k = String(m || '').toUpperCase(); return NOME_DA_MOEDA[k] || k || 'moeda desconhecida'; }
  // «2026-11-14» → «14/11»
  function diaCurto(s){ var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? m[3] + '/' + m[2] : ''; }
  // «2026-11-14T03:00:00Z» → «14/11 às 00:00» (no relógio de quem está olhando)
  function quandoTxt(iso){
    var t = new Date(iso); if (!iso || isNaN(t.getTime())) return '';
    function z(n){ return (n < 10 ? '0' : '') + n; }
    return z(t.getDate()) + '/' + z(t.getMonth() + 1) + ' às ' + z(t.getHours()) + ':' + z(t.getMinutes());
  }
  function nomeDaFonte(f){ return NOME_DA_FONTE[f] || 'Outra fonte'; }
  function nomeDaCategoria(c){ var k = String(c || '').toUpperCase(); return NOME_DA_CATEGORIA[k] || (c ? String(c).toLowerCase().split('_').join(' ') : 'Sem categoria'); }
  // a variação em palavras (a conta é do servidor; aqui só a frase). null = não há base para comparar (nunca «0%»)
  function variacaoTxt(p){
    if (typeof p !== 'number' || !isFinite(p)) return 'não tem base para comparar';
    if (p === 0) return 'ficou igual ao do período anterior';
    return (p > 0 ? 'subiu ' : 'caiu ') + numeroTxt(Math.abs(p), 1) + '% em relação ao período anterior';
  }
  // Quando o período NÃO chegou inteiro da Meta, diz o intervalo que chegou: «dados a partir de 03/11 e até 30/11». Vazio quando chegou tudo.
  // 'desde'/'ate' = completoDesde/completoAte da unidade; 'periodo' = o da resposta. Nunca devolve «0»: o que não chegou é dito em palavras.
  function dadosParcialTxt(completo, desde, ate, periodo){
    if (completo !== false) return '';
    var p = [];
    if (desde && periodo && periodo.de && desde > periodo.de) p.push('a partir de ' + diaCurto(desde));
    if (ate && periodo && periodo.ate && ate < periodo.ate) p.push('até ' + diaCurto(ate));
    if (p.length) return 'dados ' + p.join(' e ');
    return desde || ate ? 'dados de só parte do período' : 'ainda sem dados da Meta';
  }

  // O mesmo aviso com a gravidade: leve = só falta o ÚLTIMO dia do período (o dia de hoje, que a Meta ainda não fechou) — o normal de toda manhã; não é alarme.
  function avisoDeDados(completo, desde, ate, periodo){
    var t = dadosParcialTxt(completo, desde, ate, periodo); if (!t) return null;
    var semInicio = !(desde && periodo && periodo.de && desde > periodo.de);
    var umDia = !!(ate && periodo && periodo.ate && Date.parse(periodo.ate + 'T00:00:00Z') - Date.parse(ate + 'T00:00:00Z') === 86400000);
    return { txt: t, leve: semInicio && umDia };
  }

  var TEXTO_INSIGHTS_DESLIGADOS = 'A Meta ainda não está liberando os números dos modelos de mensagem desta clínica. Para liberar, é preciso ligar os «insights de modelos» no WhatsApp Manager da clínica (peça à Doutor Digital). Até lá não há número de modelo para mostrar — isso não quer dizer que nenhuma mensagem foi enviada.';
  var TEXTO_SEM_CONEXAO = {
    whatsapp_custo: 'O WhatsApp desta clínica ainda não foi ligado às métricas. A Doutor Digital precisa conectar a conta do WhatsApp Business dela.',
    whatsapp_modelos: 'O WhatsApp desta clínica ainda não foi ligado às métricas. A Doutor Digital precisa conectar a conta do WhatsApp Business dela.',
    meta_ads: 'A conta de anúncios desta clínica ainda não foi ligada. A Doutor Digital precisa conectar.',
    instagram: 'O Instagram desta clínica ainda não foi ligado. A Doutor Digital precisa conectar.'
  };

  // O estado de UMA fonte de UMA unidade ('fontes[]' de /v1/fontes) em frase de gente: { rotulo, classe (vivo|seco|off|ruim), texto }
  function situacaoDaFonte(f){
    var motivo = String((f && f.motivo) || ''), nome = f && f.fonte, quando = f && f.atualizadoEm ? quandoTxt(f.atualizadoEm) : '';
    if (!f) return { rotulo: 'Sem informação', classe: 'off', texto: 'Não consegui saber a situação desta fonte.' };
    if (f.estado === 'ok') {
      if (f.naApi === false) return { rotulo: 'Conectado', classe: 'vivo', texto: 'Já está ligado. Os números ainda não aparecem nesta tela (em breve).' };
      return { rotulo: 'Funcionando', classe: 'vivo', texto: quando ? 'Último número recebido da Meta: ' + quando + '.' : 'Funcionando.' };
    }
    if (f.estado === 'conectar') return { rotulo: 'Falta ligar', classe: 'off', texto: TEXTO_SEM_CONEXAO[nome] || 'Esta fonte ainda não foi ligada. A Doutor Digital precisa conectar.' };
    if (f.estado === 'parcial') {
      if (motivo.indexOf('desligados') >= 0) return { rotulo: 'Desligado na Meta', classe: 'seco', texto: TEXTO_INSIGHTS_DESLIGADOS };
      if (motivo.indexOf('48 h') >= 0) return { rotulo: 'Atrasado', classe: 'seco', texto: (nome === 'whatsapp_modelos' ? 'A Meta não manda número de modelos' : 'A Meta não manda custo novo') + ' há mais de 2 dias.' + (quando ? ' Último recebido: ' + quando + '.' : '') };
      if (motivo.indexOf('ainda não') >= 0) return { rotulo: 'Esperando a Meta', classe: 'seco', texto: 'Está ligado, mas ainda não chegou nenhum número da Meta.' };
      return { rotulo: 'Atenção', classe: 'seco', texto: 'Está ligado, mas há algo a conferir nesta fonte.' };
    }
    return { rotulo: 'Com problema', classe: 'ruim', texto: 'Não consegui ler esta fonte agora. Tente de novo em instantes; se continuar, avise a Doutor Digital.' };
  }

  // O que dizer dos modelos de UMA unidade ('dados.unidades[].insights' de /v1/whatsapp/modelos): { ok, rotulo, classe, texto }
  function situacaoDosModelos(ins){
    var e = ins && ins.estado;
    if (e === 'ok') return { ok: true, rotulo: 'Com números', classe: 'vivo', texto: '' };
    if (e === 'desligados') return { ok: false, rotulo: 'Desligado na Meta', classe: 'seco', texto: TEXTO_INSIGHTS_DESLIGADOS };
    if (e === 'sem_dados') return { ok: false, rotulo: 'Sem envio', classe: 'off', texto: 'Nenhum modelo de mensagem aparece como enviado neste período (ou os números ainda não chegaram da Meta).' };
    if (e === 'conectar') return { ok: false, rotulo: 'Falta ligar', classe: 'off', texto: TEXTO_SEM_CONEXAO.whatsapp_modelos };
    if (e === 'indisponivel') return { ok: false, rotulo: 'Sem resposta da Meta', classe: 'ruim', texto: 'Não consegui consultar a Meta agora. Toque em «Atualizar» em alguns minutos.' };
    return { ok: false, rotulo: 'Sem informação', classe: 'off', texto: 'Não consegui saber a situação dos modelos.' };
  }

  // A resposta da API que NÃO foi 200 → o que mostrar. tipo: sem-permissao (a tela some) | sessao | tente | outro
  function mensagemDoErro(status, corpo){
    var c = corpo || {};
    if (status === 403 && c.semPermissao) return { tipo: 'sem-permissao', texto: 'Esta tela é só para a gestão da clínica (administradora ou gestor). Se você precisa dela, peça acesso à administradora.' };
    if (status === 403 && c.sessao === 'sem-conta') return { tipo: 'sem-permissao', texto: 'Você não tem acesso a esta clínica no CRM.' };
    if (status === 401 || status === 403) return { tipo: 'sessao', texto: 'Sua sessão do CRM expirou. Entre no CRM de novo.' };
    if (status === 429) return { tipo: 'tente', texto: 'Muitos acessos agora. Espere 1 minuto e toque em «Atualizar».' };
    if (status === 404) return { tipo: 'outro', texto: 'Esta clínica não foi encontrada nas métricas.' };
    return { tipo: 'tente', texto: 'Não consegui buscar os números agora. Toque em «Atualizar» em instantes.' };
  }

  // A conta inteira, por moeda: soma o que cada unidade já trouxe nos dois períodos (só unidades DESTA moeda) e diz a variação.
  // Sem comparação em alguma unidade da moeda = sem variação (não inventa). Trecho cortado = «só os dias que já chegaram».
  function variacaoDaMoeda(unidades, moeda){
    var atual = 0, anterior = 0, n = 0, inteira = true, faltou = false;
    for (var i = 0; i < unidades.length; i++) {
      var u = unidades[i];
      if (u.moeda !== moeda) continue;
      var c = u.comparacao;
      if (!c || !c.atual || !c.anterior) { faltou = true; continue; }
      atual += c.atual.custo.valor; anterior += c.anterior.custo.valor; n++;
      if (!c.completo) inteira = false;
    }
    if (!n || faltou) return { pct: null, inteira: inteira };
    return { pct: anterior > 0 ? Math.round(((atual - anterior) / anterior) * 10000) / 100 : null, inteira: inteira };
  }`;

/** Troca o marcador pela cópia única. */
export const comMetricasNaPagina = (html: string): string => html.split(MARCADOR_DAS_METRICAS).join(METRICAS_NA_PAGINA_JS);
