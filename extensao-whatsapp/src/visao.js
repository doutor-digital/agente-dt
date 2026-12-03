/**
 * Do que o servidor responde ao que o painel escreve na tela. Puro (sem DOM): testado com respostas de exemplo.
 * Texto para a RECEPÇÃO: simples, sem «erro do sistema».
 */
(function (raiz, fabrica) {
  var api = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.DDVisao = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** O que dizer quando a leitura da conversa não deu certo. `null` = nada a dizer (ok). */
  function avisoDaLeitura(leitura) {
    if (!leitura) return { tipo: 'espera', texto: 'Abra o WhatsApp Web nesta aba e escolha uma conversa.' };
    switch (leitura.estado) {
      case 'nenhuma':
        return { tipo: 'espera', texto: 'Abra uma conversa no WhatsApp Web.' };
      case 'lendo':
        return { tipo: 'espera', texto: 'Lendo a conversa…' };
      case 'sem_cabecalho':
      case 'sem_nome':
        return {
          tipo: 'dom_mudou',
          texto: 'Não consegui ler o nome desta conversa. O WhatsApp Web pode ter mudado. Digite o telefone abaixo para continuar — e avise a Doutor Digital (já avisamos automaticamente).',
        };
      default:
        return null;
    }
  }

  /** Paciente × lead novo × «não deu para conferir» (tipo null: a franquia não respondeu — palpite nunca vira fato). */
  function rotuloDoTipo(tipo, semInformacao) {
    if (tipo === 'paciente') return 'Paciente';
    if (tipo === 'lead') return 'Lead novo';
    return semInformacao || 'Não deu para conferir na franquia';
  }

  var ROTULO_FRANQUIA = {
    paciente: 'Paciente na franquia',
    lead: 'Só como lead na franquia',
    nao_achou: 'Não está na franquia',
    indisponivel: 'Franquia sem resposta agora',
  };

  function linhasDaFranquia(f) {
    if (!f) return [{ rotulo: 'Franquia', valor: 'Sem resposta agora' }];
    if (f.conectada === false) return [{ rotulo: 'Franquia', valor: 'Esta unidade não está ligada à franquia' }];
    var l = [{ rotulo: 'Franquia', valor: ROTULO_FRANQUIA[f.situacao] || 'Sem resposta agora' }];
    if (f.situacao !== 'paciente') return l;
    if (f.proximaConsulta) l.push({ rotulo: 'Avaliação marcada', valor: quando(f.proximaConsulta) });
    else if (f.ultimaConsulta) l.push({ rotulo: 'Última avaliação', valor: quando(f.ultimaConsulta) + (f.ultimaConsulta.status ? ' · ' + f.ultimaConsulta.status : '') });
    if (f.tratamento) l.push({ rotulo: 'Tratamento', valor: [f.tratamento.tipo, f.tratamento.status].filter(Boolean).join(' · ') || '—' });
    if (f.sessoes) l.push({ rotulo: 'Sessões', valor: f.sessoes.realizadas + ' feitas · ' + f.sessoes.faltas + ' faltas · ' + f.sessoes.futuras + ' marcadas' });
    if (f.proximaSessao) l.push({ rotulo: 'Próxima sessão', valor: quando(f.proximaSessao) });
    return l;
  }

  function quando(c) {
    return [c.dia, c.hora].filter(Boolean).join(' às ') + (c.fisioterapeuta ? ' · ' + c.fisioterapeuta : '');
  }

  /** A linha da IA: o que a pessoa precisa saber para decidir se pausa. */
  function linhaDaIa(ia) {
    if (!ia) return { estado: 'desconhecido', texto: 'Sem informação da IA' };
    if (ia.pausadaNaConversa) return { estado: 'pausada', texto: 'IA pausada nesta conversa' + (ia.pausadaPor ? ' por ' + ia.pausadaPor : '') };
    if (ia.unidadePausada) return { estado: 'pausada_unidade', texto: 'IA pausada na clínica toda' };
    if (ia.naUnidade === 'seco') return { estado: 'seco', texto: 'IA em teste (não responde de verdade)' };
    if (ia.naUnidade === 'desligado') return { estado: 'desligada', texto: 'IA desligada nesta unidade' };
    return { estado: 'ativa', texto: 'IA ativa nesta conversa' };
  }

  /** O texto do botão de sinal e se ele ainda pode ser apertado (já enviado = não). */
  function botaoDoSinal(base, estado) {
    if (estado === 'enviado') return { texto: base + ' ✓ enviado', desabilitado: true };
    if (estado === 'recusado') return { texto: base + ' (recusado pela Meta)', desabilitado: true }; // recusa definitiva: sem nova tentativa
    if (estado === 'incerto') return { texto: base + ' (sem confirmação)', desabilitado: true };
    if (estado === 'seco') return { texto: base + ' (teste)', desabilitado: false };
    return { texto: base, desabilitado: false };
  }

  /** Mensagem para cada resposta de erro do servidor. */
  function mensagemDeErro(r) {
    if (r.status === 0) return 'Sem conexão com o servidor. Confira a internet e tente de novo.';
    if (r.status === 401) return r.corpo && r.corpo.motivo === 'extensao_desligada_na_unidade' ? 'A extensão foi desligada para esta unidade. Fale com a Doutor Digital.' : 'Sua sessão acabou. Entre de novo.';
    if (r.status === 404) return 'Esta conversa não foi encontrada no CRM desta unidade.';
    if (r.status === 409) return 'Esta unidade ainda não está liberada para a extensão.';
    if (r.status === 429) return 'Muitos pedidos seguidos. Espere um minuto.';
    return 'Não consegui falar com o CRM agora. Tente de novo em instantes.';
  }

  return { rotuloDoTipo: rotuloDoTipo, avisoDaLeitura: avisoDaLeitura, linhasDaFranquia: linhasDaFranquia, linhaDaIa: linhaDaIa, botaoDoSinal: botaoDoSinal, mensagemDeErro: mensagemDeErro };
});
