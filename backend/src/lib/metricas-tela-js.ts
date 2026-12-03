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
  // dinheiro SEMPRE com a moeda; sem valor ou sem moeda vira traço (nunca «0»). casas: 2 (padrão), 4 (preço de uma mensagem) ou 0 (marca de eixo com passo inteiro)
  function dinheiroTxt(d, casas){
    if (!d || typeof d.valor !== 'number' || !isFinite(d.valor) || !d.moeda) return '—';
    var m = String(d.moeda).toUpperCase();
    return (SIMBOLO_DA_MOEDA[m] || m) + ' ' + numeroTxt(d.valor, casas == null ? 2 : casas);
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

  function umDiaAntes(ate, periodo){ return !!(ate && periodo && periodo.ate && Date.parse(periodo.ate + 'T00:00:00Z') - Date.parse(ate + 'T00:00:00Z') === 86400000); }
  function maiuscula(t){ return t ? t.charAt(0).toUpperCase() + t.slice(1) : t; }
  // O mesmo aviso, em frase pronta e com a gravidade, para UMA clínica. leve = só falta o ÚLTIMO dia (o que a Meta ainda não fechou) — o normal de toda manhã.
  // Clínica que começou a ser lida depois do início do período: «sem dados antes de DD/MM» (não é «ainda não chegou»: nunca houve dado). Dia que falta no fim: «ainda não chegou».
  function avisoDeDados(completo, desde, ate, periodo){
    var t = dadosParcialTxt(completo, desde, ate, periodo); if (!t) return null;
    var inicio = !!(desde && periodo && periodo.de && desde > periodo.de), fim = !!(ate && periodo && periodo.ate && ate < periodo.ate), um = umDiaAntes(ate, periodo);
    if (!inicio && um) return { txt: t, leve: true, frase: 'Dados até ' + diaCurto(ate) + ': o último dia ainda não chegou da Meta.' };
    var p = [];
    if (inicio) p.push('sem dados antes de ' + diaCurto(desde) + ' (a clínica começou a ser lida nessa data)');
    if (fim) p.push(um ? 'o último dia ainda não chegou da Meta' : 'dados só até ' + diaCurto(ate) + ' (os dias seguintes ainda não chegaram da Meta)');
    return { txt: t, leve: false, frase: p.length ? maiuscula(p.join('; ')) + '.' : maiuscula(t) + '.' };
  }
  // O aviso do cartão de total de UMA moeda: calculado SÓ com as clínicas desta moeda (a data da conta inteira mistura moedas: o dólar em dia
  // apareceria como atrasado por causa do real parado). Nunca devolve null se alguma clínica da moeda está incompleta.
  function avisoDaMoeda(unidades, moeda, periodo){
    var n = 0, incompleta = 0, tardias = 0, desde = null, ate = null;
    for (var i = 0; i < unidades.length; i++) {
      var u = unidades[i]; if (u.moeda !== moeda) continue;
      n++; if (u.completo === false) incompleta++;
      if (u.completoDesde && periodo && periodo.de && u.completoDesde > periodo.de) { tardias++; if (!desde || u.completoDesde > desde) desde = u.completoDesde; }
      if (u.completoAte && (!ate || u.completoAte < ate)) ate = u.completoAte;
    }
    if (!incompleta) return null;
    var fim = !!(ate && periodo && periodo.ate && ate < periodo.ate), um = umDiaAntes(ate, periodo);
    if (!tardias && fim && um) return { leve: true, ate: ate, frase: 'Dados até ' + diaCurto(ate) + ': o último dia ainda não chegou da Meta.' };
    var p = [], so = n === 1;
    if (tardias) p.push(so ? 'sem dados antes de ' + diaCurto(desde) + ' (a clínica começou a ser lida nessa data)' : 'há clínica sem dados antes de ' + diaCurto(desde));
    if (fim) p.push(um ? 'o último dia ainda não chegou da Meta' : (so ? 'dados só até ' + diaCurto(ate) : 'há clínica com dados só até ' + diaCurto(ate)) + ' (os dias seguintes ainda não chegaram da Meta)');
    if (!p.length) p.push('alguma clínica ainda não tem dados neste período');
    return { leve: false, ate: ate, frase: maiuscula(p.join('; ')) + (so ? '.' : ' (veja cada clínica abaixo).') };
  }

  var TEXTO_INSIGHTS_DESLIGADOS = 'A Meta ainda não está liberando os números dos modelos de mensagem desta clínica. Para liberar, é preciso ligar os «insights de modelos» no WhatsApp Manager da clínica (peça à Doutor Digital). Até lá não há número de modelo para mostrar — isso não quer dizer que nenhuma mensagem foi enviada.';
  var TEXTO_MODELOS_APP_BUSINESS = 'A Meta não fornece números de modelos de mensagem para contas do aplicativo WhatsApp Business, que é o caso desta clínica. Os números mostrados são os envios registrados pelo CRM: o que o CRM mandou e o status de entrega que o WhatsApp devolveu.';
  // «ainda não há envio» SÓ quando o CRM foi lido e deu zero de verdade; se a leitura do CRM está desligada ou falhou, a tela diz isso (não afirma um zero que ninguém contou)
  var TEXTO_MODELOS_APP_BUSINESS_VAZIO = 'A Meta não fornece números de modelos de mensagem para contas do aplicativo WhatsApp Business, que é o caso desta clínica. Os números vêm dos envios registrados pelo CRM, e ainda não há envio de modelo registrado neste período.';
  var TEXTO_MODELOS_APP_BUSINESS_SEM_LEITURA = 'A Meta não fornece números de modelos de mensagem para contas do aplicativo WhatsApp Business, que é o caso desta clínica. Os números viriam dos envios registrados pelo CRM, mas não consegui lê-los agora.';
  var TEXTO_MODELOS_APP_BUSINESS_FONTE = 'A Meta não fornece números de modelos de mensagem para contas do aplicativo WhatsApp Business. Os números de modelos desta clínica vêm dos envios registrados pelo CRM: veja a aba «Modelos de mensagem».';
  var TEXTO_DO_REGISTRO_CRM = {
    desligada: 'A leitura dos envios registrados pelo CRM ainda não está ligada neste servidor (a Doutor Digital precisa ligar).',
    indisponivel: 'Não consegui ler os envios registrados pelo CRM agora. Toque em «Atualizar» em instantes.',
    varias_unidades: 'Esta conta do CRM atende mais de uma clínica, então não dá para dizer de qual é cada envio.',
    sem_conta: 'Esta clínica não tem conta no CRM.'
  };
  var TEXTO_MODELOS_PELO_CRM = 'Estes números são os envios de modelo registrados pelo CRM, com o status de entrega que o WhatsApp devolveu (a Meta ainda não está liberando os números de modelo desta clínica).';
  var TEXTO_WABA_DIVIDIDA_COM_CRM = 'Esta clínica divide o número de WhatsApp com outra, e os números da Meta aparecem só na clínica titular. Estes são os envios de modelo registrados pelo CRM desta clínica.';
  var TEXTO_SEM_WABA_COM_CRM = 'O WhatsApp desta clínica ainda não está ligado às métricas da Meta. Estes são os envios de modelo registrados pelo CRM.';
  // por que os números desta clínica são os do CRM (cada motivo tem a sua frase; nunca «a Meta não está liberando» para quem nem tem a conta ligada)
  function textoPeloCrm(estado){
    if (estado === 'conta_app_business') return TEXTO_MODELOS_APP_BUSINESS;
    if (estado === 'waba_compartilhada') return TEXTO_WABA_DIVIDIDA_COM_CRM;
    if (estado === 'conectar') return TEXTO_SEM_WABA_COM_CRM;
    return TEXTO_MODELOS_PELO_CRM;
  }
  var TEXTO_WABA_DIVIDIDA = 'Esta clínica divide o número de WhatsApp com outra: o custo e os modelos aparecem uma vez só, na clínica titular, para não serem somados duas vezes.';
  var TEXTO_SEM_CONEXAO = {
    whatsapp_custo: 'O WhatsApp desta clínica ainda não foi ligado às métricas. A Doutor Digital precisa conectar a conta do WhatsApp Business dela.',
    whatsapp_modelos: 'O WhatsApp desta clínica ainda não foi ligado às métricas. A Doutor Digital precisa conectar a conta do WhatsApp Business dela.',
    meta_ads: 'A conta de anúncios desta clínica ainda não foi ligada. A Doutor Digital precisa conectar.',
    instagram: 'O Instagram desta clínica ainda não foi ligado. A Doutor Digital precisa conectar.'
  };

  // O estado de UMA fonte de UMA unidade ('fontes[]' de /v1/fontes) em frase de gente: { rotulo, classe (vivo|seco|off|ruim), texto }.
  // Decide pelo CÓDIGO fixo que a API manda ('codigo'), nunca pelo texto livre de 'motivo' (que a API pode reescrever). Código desconhecido = frase neutra.
  function situacaoDaFonte(f){
    if (!f) return { rotulo: 'Sem informação', classe: 'off', texto: 'Não consegui saber a situação desta fonte.' };
    var nome = f.fonte, cod = f.codigo || '', quando = f.atualizadoEm ? quandoTxt(f.atualizadoEm) : '';
    if (f.estado === 'ok') {
      if (cod === 'configurada') return { rotulo: 'Conectado', classe: 'vivo', texto: 'Já está ligado. Os números ao vivo aparecem na aba «Anúncios».' };
      if (f.naApi === false || cod === 'sem_endpoint') return { rotulo: 'Conectado', classe: 'vivo', texto: 'Já está ligado. Os números ainda não aparecem nesta tela (em breve).' };
      if (cod === 'custo_estimado_kapso') return { rotulo: 'Estimativa', classe: 'vivo', texto: 'Custo ESTIMADO: mensagens cobráveis da Kapso × a tarifa pública da Meta para o Brasil (não é a fatura).' + (quando ? ' Última atualização: ' + quando + '.' : '') };
      return { rotulo: 'Funcionando', classe: 'vivo', texto: quando ? 'Último número recebido da Meta: ' + quando + '.' : 'Funcionando.' };
    }
    if (f.estado === 'conectar' && cod === 'escolher_conta') return { rotulo: 'Escolher a conta', classe: 'seco', texto: 'O acesso aos anúncios já está ligado, mas falta escolher qual é a conta de anúncios desta clínica. A gestão escolhe na aba «Anúncios».' };
    // o Instagram tem os próprios textos (conectar no CRM, reconectar, sem permissão de alcance): vêm de metricas-tela-instagram.ts
    if (nome === 'instagram' && typeof situacaoDoInstagram === 'function') return situacaoDoInstagram(f);
    if (cod === 'falta_chave_da_kapso') return { rotulo: 'Falta ligar', classe: 'off', texto: 'O custo do WhatsApp desta clínica vem da Kapso, e a chave da Kapso ainda não está configurada neste servidor (a Doutor Digital precisa ligar).' };
    if (f.estado === 'conectar') return { rotulo: 'Falta ligar', classe: 'off', texto: TEXTO_SEM_CONEXAO[nome] || 'Esta fonte ainda não foi ligada. A Doutor Digital precisa conectar.' };
    if (f.estado === 'parcial') {
      if (cod === 'insights_desligados') return { rotulo: 'Desligado na Meta', classe: 'seco', texto: TEXTO_INSIGHTS_DESLIGADOS };
      if (cod === 'modelos_conta_app_business') return { rotulo: 'Pelo CRM', classe: 'seco', texto: TEXTO_MODELOS_APP_BUSINESS_FONTE };
      if (cod === 'waba_compartilhada') return { rotulo: 'WABA dividida', classe: 'off', texto: TEXTO_WABA_DIVIDIDA };
      // a tabela de modelos está vazia: a API desta tela NÃO sabe se é «desligado» ou «ninguém enviou»; quem confere na Meta é a aba «Modelos de mensagem»
      if (cod === 'modelos_sem_dado') return { rotulo: 'Esperando a Meta', classe: 'seco', texto: 'Ainda não chegou nenhum número de modelos da Meta. Pode ser que nenhum modelo tenha sido enviado, ou que os «insights de modelos» estejam desligados no WhatsApp Manager: a aba «Modelos de mensagem» confere.' };
      if (cod === 'parada') return { rotulo: 'Atrasado', classe: 'seco', texto: (nome === 'whatsapp_modelos' ? 'A Meta não manda número de modelos' : 'A Meta não manda custo novo') + ' há mais de 2 dias.' + (quando ? ' Último recebido: ' + quando + '.' : '') };
      if (cod === 'nunca_sincronizou') return { rotulo: 'Esperando a Meta', classe: 'seco', texto: 'Está ligado, mas ainda não chegou nenhum número da Meta.' };
      return { rotulo: 'Atenção', classe: 'seco', texto: 'Está ligado, mas há algo a conferir nesta fonte.' };
    }
    if (cod === 'meta_indisponivel') return { rotulo: 'Sem resposta da Meta', classe: 'ruim', texto: 'Não consegui consultar a Meta agora. Toque em «Atualizar» em alguns minutos.' };
    return { rotulo: 'Com problema', classe: 'ruim', texto: 'Não consegui ler esta fonte agora. Tente de novo em instantes; se continuar, avise a Doutor Digital.' };
  }

  // O que dizer dos modelos de UMA unidade ('dados.unidades[].insights' de /v1/whatsapp/modelos): { ok, rotulo, classe, texto }
  function situacaoDosModelos(ins, registros){
    var e = ins && ins.estado;
    if (e === 'ok') return { ok: true, rotulo: 'Com números', classe: 'vivo', texto: '' };
    if (e === 'desligados') return { ok: false, rotulo: 'Desligado na Meta', classe: 'seco', texto: TEXTO_INSIGHTS_DESLIGADOS };
    if (e === 'sem_dados') return { ok: false, rotulo: 'Sem envio', classe: 'off', texto: 'Nenhum modelo de mensagem aparece como enviado neste período (ou os números ainda não chegaram da Meta).' };
    if (e === 'conectar') return { ok: false, rotulo: 'Falta ligar', classe: 'off', texto: TEXTO_SEM_CONEXAO.whatsapp_modelos };
    if (e === 'conta_app_business') {
      if (registros && registros.estado && registros.estado !== 'ok') return { ok: false, rotulo: 'Sem os envios do CRM', classe: 'seco', texto: TEXTO_MODELOS_APP_BUSINESS_SEM_LEITURA + ' ' + (TEXTO_DO_REGISTRO_CRM[registros.estado] || '') };
      return { ok: false, rotulo: 'Conta do aplicativo', classe: 'seco', texto: TEXTO_MODELOS_APP_BUSINESS_VAZIO };
    }
    if (e === 'waba_compartilhada') return { ok: false, rotulo: 'WABA dividida', classe: 'off', texto: TEXTO_WABA_DIVIDIDA };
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
    if (c.formato) return { tipo: 'tente', texto: 'O servidor respondeu de um jeito que a tela não entendeu (pode ser uma manutenção). Toque em «Atualizar» em instantes.' };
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
  }

  // a variação em curto, para o selo ao lado do número: seta + frase. Custo que SOBE é vermelho, que CAI é verde (a classe diz; o texto também)
  function variacaoCurta(p){
    if (typeof p !== 'number' || !isFinite(p)) return { seta: '–', classe: 'sem', txt: 'sem base para comparar' };
    if (p === 0) return { seta: '=', classe: 'igual', txt: 'igual ao anterior' };
    return p > 0 ? { seta: '▲', classe: 'sobe', txt: 'subiu ' + numeroTxt(p, 1) + '%' } : { seta: '▼', classe: 'cai', txt: 'caiu ' + numeroTxt(-p, 1) + '%' };
  }

  // ── pedaços do visual (contas puras: o desenho em si mora na página) ──
  var MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  var DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  // «2026-11-26» → «26 nov»
  function diaMes(s){ var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? Number(m[3]) + ' ' + MESES_CURTOS[Number(m[2]) - 1] : ''; }
  // «2026-11-26» → «qui» (o dia da semana do próprio dia da Meta, sem fuso)
  function diaSemana(s){ var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? DIAS_SEMANA[new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()] : ''; }
  // o período em destaque: «26 nov a 2 dez» (um dia só: «2 dez»)
  function periodoTxt(p){ if (!p || !p.de) return ''; return p.de === p.ate ? diaMes(p.de) : diaMes(p.de) + ' a ' + diaMes(p.ate); }

  // A série diária de UMA moeda: soma, dia a dia, só as clínicas desta moeda. estado: ok (todas chegaram) | parcial (só parte das clínicas) | pendente (nenhuma chegou: NÃO é zero).
  // motivo do pendente: 'antes' (todas as clínicas só começaram a ser lidas depois deste dia: não existe dado, 'antesDe' diz desde quando) | 'depois' (a Meta ainda não entregou).
  function serieDaMoeda(unidades, moeda){
    var dias = {}, ordem = [];
    for (var i = 0; i < unidades.length; i++) {
      var u = unidades[i];
      if (u.moeda !== moeda || !u.serie) continue;
      for (var j = 0; j < u.serie.length; j++) {
        var p = u.serie[j], d = dias[p.data];
        if (!d) { d = dias[p.data] = { data: p.data, valor: 0, volume: 0, chegaram: 0, total: 0, antes: 0, antesDe: null }; ordem.push(p.data); }
        d.total++;
        if (p.custo && typeof p.custo.valor === 'number') { d.chegaram++; d.valor += p.custo.valor; d.volume += p.volume || 0; }
        else if (u.completoDesde && p.data < u.completoDesde) { d.antes++; if (!d.antesDe || u.completoDesde < d.antesDe) d.antesDe = u.completoDesde; }
      }
    }
    ordem.sort();
    return ordem.map(function(k){
      var d = dias[k], pendente = d.chegaram === 0;
      return { data: d.data, valor: d.chegaram ? d.valor : null, volume: d.chegaram ? d.volume : null, chegaram: d.chegaram, total: d.total, estado: pendente ? 'pendente' : d.chegaram < d.total ? 'parcial' : 'ok',
        motivo: pendente ? (d.antes === d.total ? 'antes' : 'depois') : null, antesDe: pendente && d.antes === d.total ? d.antesDe : null };
    });
  }

  // Escala do eixo: topo «redondo» (1, 2, 2,5, 5 × 10^k) e 3 divisões iguais (4 marcas, de 0 ao topo). Sem dado (máximo 0) vale 1.
  function escalaDoGrafico(max){
    var m = typeof max === 'number' && isFinite(max) && max > 0 ? max : 1, pot = Math.pow(10, Math.floor(Math.log(m) / Math.LN10)), base = [1, 2, 2.5, 3, 4, 5, 6, 8, 10], passo = pot * 10;
    for (var i = 0; i < base.length; i++) { if (base[i] * pot * 3 >= m) { passo = base[i] * pot; break; } }
    var marcas = []; for (var k = 0; k <= 3; k++) marcas.push(Math.round(passo * k * 1e6) / 1e6);
    return { topo: marcas[3], marcas: marcas };
  }
  // o idioma do modelo em palavras (para separar o mesmo modelo em dois idiomas)
  var NOME_DO_IDIOMA = { pt_BR: 'português (Brasil)', pt_PT: 'português (Portugal)', en_US: 'inglês (EUA)', en: 'inglês', es: 'espanhol', es_ES: 'espanhol (Espanha)', es_MX: 'espanhol (México)' };
  function idiomaTxt(i){ return NOME_DO_IDIOMA[i] || String(i || ''); }
  // marca do eixo com a moeda; sem casas quando o passo é inteiro
  function marcaTxt(v, moeda, topo){
    var passo = topo / 3, casas = Math.abs(passo - Math.round(passo)) < 1e-9 ? 0 : Math.abs(passo * 10 - Math.round(passo * 10)) < 1e-9 ? 1 : 2;
    return dinheiroTxt({ valor: v, moeda: moeda }, casas);
  }

  // A cor de cada tipo de mensagem segue o TIPO (nunca a posição): Marketing 1, Utilidade 2, Atendimento 3, Autenticação 4, o resto 5.
  var SLOT_DA_CATEGORIA = { MARKETING: 1, UTILITY: 2, SERVICE: 3, AUTHENTICATION: 4 };
  function slotDaCategoria(c){ return SLOT_DA_CATEGORIA[String(c || '').toUpperCase()] || 5; }
  // as fatias de uma barra empilhada: cada uma com a sua parte (%) do total; total zero = sem fatias (nunca divide por zero)
  function fatiasDeCategoria(lista){
    var total = 0, i; for (i = 0; i < lista.length; i++) total += lista[i].custo && typeof lista[i].custo.valor === 'number' ? lista[i].custo.valor : 0;
    if (!(total > 0)) return [];
    return lista.map(function(x){ var v = x.custo.valor; return { categoria: x.categoria, volume: x.volume, custo: x.custo, pct: Math.round((v / total) * 1000) / 10, slot: slotDaCategoria(x.categoria) }; });
  }`;

/** Troca o marcador pela cópia única. */
export const comMetricasNaPagina = (html: string): string => html.split(MARCADOR_DAS_METRICAS).join(METRICAS_NA_PAGINA_JS);
