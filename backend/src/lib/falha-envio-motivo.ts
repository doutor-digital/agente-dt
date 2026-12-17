/**
 * «Por que não foi enviada?» — o motivo de uma mensagem que falhou, em português e sem termo técnico (pedido do João, 17/12/2026).
 *
 * A fonte é o `external_error` que o próprio Chatwoot grava na mensagem (`content_attributes.external_error`). Medido em produção (17/12, 90 dias, 9 falhas no CRM inteiro) o texto
 * chega em 4 formatos, e os 4 são tratados aqui:
 *   - Kapso / WhatsApp oficial:  `130472: User's number is part of an experiment`
 *   - Cloud API pelo Chatwoot:   `(#131000) Something went wrong`
 *   - Evolution («Não oficial»): `Net::ReadTimeout with #<TCPSocket:(closed)>`  (erro de rede do Chatwoot ao chamar a Evolution, não é da Meta)
 *   - Instagram:                 `10 - To use 'Human Agent', your use of this endpoint must be reviewed and approved by Facebook…`
 *
 * Os códigos da Meta foram conferidos um a um na documentação oficial da Cloud API («Error codes», developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes),
 * e o 130472 na página «Experiments» do WhatsApp (grupo de experimento de mensagens de MARKETING: a Meta não envia, não cobra, e repetir dá o mesmo erro).
 *
 * MÓDULO COMPARTILHADO: o `menu.js` (caixinha na tela da conversa, `chatwoot-motivo-falha.ts`) e o servidor (avisos do sino, PR seguinte) usam a MESMA tabela.
 * A tela só roda JavaScript puro, então `classificarJs()` é o mesmo algoritmo escrito para o navegador; o teste confere as duas versões contra os mesmos casos.
 *
 * Só texto: nada aqui lê banco, rede nem conversa. O texto original que sobe para o suporte tem os números longos (telefone) trocados por «…».
 */

export interface RegraMotivo {
  /** «Por que não foi»: uma ou duas frases, sem jargão. */
  porque: string;
  /** «O que fazer»: o próximo passo, na ordem em que a pessoa deve tentar. */
  fazer: string[];
}

export interface MotivoTraduzido extends RegraMotivo {
  /** O código numérico (Meta), ou null quando o erro não tem. */
  codigo: string | null;
  /** O que vai em letra pequena para o suporte: `130472 · User's number is part of an experiment`. Sem telefone. */
  tecnico: string;
  /** false = não temos tradução própria (código desconhecido, erro sem código ou sem erro nenhum). */
  conhecido: boolean;
}

const SUPORTE = 'Avise o suporte da Doutor Digital e mande o código que aparece embaixo.';

/** Códigos da Cloud API da Meta (WhatsApp oficial). Chave = o código como texto. */
export const MOTIVOS_META: Readonly<Record<string, RegraMotivo>> = {
  '130472': {
    porque: 'A Meta, dona do WhatsApp, colocou este paciente num pequeno grupo de teste: ele não recebe mensagem de divulgação (modelo) da clínica, a não ser que tenha escrito nas últimas 24 horas. Não é falta de crédito nem erro do CRM, e a mensagem não foi cobrada.',
    fazer: [
      'Tentar de novo dá o mesmo erro.',
      'Fale com o paciente por outro meio (ligação, ou «Enviar por» → «Não oficial», se a unidade tiver) e peça que ele escreva para a clínica.',
      'Quando ele responder, a conversa abre e dá para seguir por aqui.',
    ],
  },
  '131047': {
    porque: 'O paciente não escreve há mais de 24 horas. Depois disso, o WhatsApp só deixa enviar um modelo aprovado.',
    fazer: ['Clique em «Escolher modelo» e mande um modelo aprovado.', 'Quando o paciente responder, a conversa abre de novo por 24 horas.'],
  },
  '131026': {
    porque: 'O WhatsApp não conseguiu entregar. O número pode não ter WhatsApp, estar com o aplicativo muito desatualizado ou o paciente ainda não aceitou os termos novos do WhatsApp.',
    fazer: ['Confira o número com o paciente por ligação.', 'Se o número estiver errado, corrija no contato e mande de novo.'],
  },
  '131049': {
    porque: 'A Meta segurou a mensagem de divulgação para não cansar o paciente: ele já recebeu muitas mensagens de empresas nos últimos dias.',
    fazer: ['Espere o paciente responder ou tente de novo só depois de 24 horas.', 'Se for urgente, mande pelo celular da unidade.'],
  },
  '131050': {
    porque: 'O paciente pediu para não receber mais mensagens de divulgação desta clínica no WhatsApp.',
    fazer: ['Não tente de novo: ele não vai receber.', 'Só dá para falar com ele se ele escrever primeiro.'],
  },
  '131042': {
    porque: 'Há um problema de pagamento na conta do WhatsApp oficial da clínica.',
    fazer: ['Avise o suporte da Doutor Digital agora: enquanto isso os envios pelo número oficial podem falhar.', 'Use o celular da unidade para o que for urgente.'],
  },
  '131048': {
    porque: 'O número da clínica foi limitado pela Meta porque muita gente bloqueou ou denunciou mensagens recentes.',
    fazer: ['Avise o suporte da Doutor Digital.', 'Enquanto isso, use o celular da unidade.'],
  },
  '131056': {
    porque: 'Foram muitas mensagens seguidas, em pouco tempo, para o mesmo paciente.',
    fazer: ['Espere alguns minutos e tente de novo (botão ↻).', 'Para outros pacientes o envio segue normal.'],
  },
  '130429': {
    porque: 'O número oficial atingiu o limite de envios por segundo.',
    fazer: ['Espere um minuto e tente de novo (botão ↻).'],
  },
  '131021': {
    porque: 'O número do paciente é o mesmo número da clínica.',
    fazer: ['Corrija o telefone no contato do paciente.'],
  },
  '132000': { porque: 'O modelo foi enviado com um número de campos variáveis diferente do que ele pede (por exemplo, faltou o nome).', fazer: ['Escolha o modelo de novo e preencha todos os campos.', SUPORTE] },
  '132001': {
    porque: 'O modelo escolhido não existe no idioma pedido ou ainda não foi aprovado pela Meta.',
    fazer: ['Escolha outro modelo da lista.', 'Se continuar, avise o suporte da Doutor Digital e mande o código que aparece embaixo.'],
  },
  '132005': { porque: 'O texto do modelo, traduzido para o idioma pedido, ficou grande demais.', fazer: ['Escolha outro modelo da lista.', SUPORTE] },
  '132007': { porque: 'O conteúdo do modelo vai contra uma regra do WhatsApp e a Meta não deixa enviar.', fazer: ['Escolha outro modelo da lista.', SUPORTE] },
  '132012': { porque: 'Os campos preenchidos no modelo estão num formato que ele não aceita.', fazer: ['Escolha o modelo de novo e confira o que foi preenchido.', SUPORTE] },
  '132015': { porque: 'A Meta pausou este modelo por baixa qualidade (muitas pessoas bloquearam ou denunciaram).', fazer: ['Escolha outro modelo da lista.', 'Avise o suporte da Doutor Digital para revisar este modelo.'] },
  '132016': { porque: 'A Meta desligou este modelo para sempre depois de pausas repetidas por baixa qualidade.', fazer: ['Escolha outro modelo da lista.', 'Avise o suporte da Doutor Digital: é preciso criar um modelo novo.'] },
  '131051': { porque: 'O WhatsApp não aceita este tipo de mensagem (por exemplo, um tipo de arquivo que ele não envia).', fazer: ['Mande como texto, foto ou PDF.', 'Se continuar, avise o suporte com o código abaixo.'] },
  '131052': { porque: 'Não foi possível baixar a mídia (foto, áudio ou arquivo) que o paciente mandou.', fazer: ['Peça ao paciente para mandar o arquivo de novo, ou por outro meio.'] },
  '131053': { porque: 'Não foi possível enviar a mídia (foto, áudio ou arquivo): o tipo ou o tamanho não é aceito pelo WhatsApp.', fazer: ['Tente com um arquivo menor ou em outro formato (foto em JPG ou PNG, documento em PDF).', 'Se continuar, avise o suporte com o código abaixo.'] },
  '131031': { porque: 'A conta do WhatsApp oficial da clínica está bloqueada ou restrita pela Meta, ou a Meta não conseguiu confirmar os dados da conta.', fazer: ['Avise o suporte da Doutor Digital agora.', 'Enquanto isso, use o celular da unidade.'] },
  '368': { porque: 'A Meta bloqueou temporariamente a conta do WhatsApp oficial da clínica por uma regra de uso.', fazer: ['Avise o suporte da Doutor Digital agora.', 'Enquanto isso, use o celular da unidade.'] },
  '131005': { porque: 'O sistema perdeu a permissão de enviar pelo número oficial.', fazer: ['Avise o suporte da Doutor Digital.', 'Enquanto isso, use o celular da unidade.'] },
  '190': { porque: 'A chave de acesso do número oficial venceu.', fazer: ['Avise o suporte da Doutor Digital.', 'Enquanto isso, use o celular da unidade.'] },
  '131000': {
    porque: 'O WhatsApp recusou a mensagem por um erro que ele mesmo não detalhou.',
    fazer: ['Tente de novo em alguns minutos (botão ↻).', 'Se continuar, mande o código abaixo para o suporte.'],
  },
};

/** Código da Meta que não está na tabela. */
export const META_SEM_DETALHE: RegraMotivo = {
  porque: 'A Meta recusou e não explicou em detalhe.',
  fazer: ['Tente de novo em alguns minutos (botão ↻).', 'Se continuar, mande o código abaixo para o suporte.'],
};

/** Falha sem nenhum texto de erro gravado. */
export const SEM_MOTIVO: RegraMotivo = {
  porque: 'O WhatsApp não confirmou que a mensagem saiu, e não mandou o motivo.',
  fazer: ['Tente de novo (botão ↻) ou mande pelo outro número.', 'Se continuar, avise o suporte.'],
};

/** Texto de erro sem código e que não reconhecemos. */
export const ERRO_SEM_CODIGO: RegraMotivo = {
  porque: 'O envio falhou e o sistema não explicou o motivo.',
  fazer: ['Tente de novo (botão ↻) ou mande pelo outro número.', 'Se continuar, mande o texto que aparece embaixo para o suporte.'],
};

/** Erros que não vêm da Meta, reconhecidos pelo texto. `re` é a fonte de uma RegExp sem flag além de «i». A ordem importa: vale a primeira. */
export const PADROES_TEXTO: ReadonlyArray<{ re: string; regra: RegraMotivo }> = [
  {
    // Evolution («Não oficial»): o Chatwoot não recebeu resposta a tempo. Medido: em 16/12 a mensagem falhou assim e DEPOIS saiu no celular (ver #823)
    re: 'Net::(?:Read|Open|Write)Timeout|execution expired|timed? ?out',
    regra: {
      porque: 'O envio pelo número «Não oficial» demorou demais para responder. A mensagem pode ter saído mesmo assim.',
      fazer: ['Antes de reenviar, olhe no celular da unidade se a mensagem saiu, para não mandar duas vezes.', 'Se não saiu, tente de novo (botão ↻).', 'Se acontecer muito, avise o suporte com o texto abaixo.'],
    },
  },
  {
    re: 'Failed to open TCP connection|ECONNREFUSED|ECONNRESET|SocketError|getaddrinfo|Connection (?:refused|reset)|Net::HTTPFatalError|503 Service',
    regra: {
      porque: 'O serviço de envio não estava no ar na hora. A mensagem não saiu.',
      fazer: ['Tente de novo em alguns minutos (botão ↻).', 'Se continuar, avise o suporte com o texto abaixo.'],
    },
  },
  {
    // Instagram: o erro 10 «Human Agent» = resposta fora das 24 h padrão sem a permissão extra da Meta
    re: 'Human Agent',
    regra: {
      porque: 'Já passaram 24 horas desde a última mensagem do paciente no Instagram e a Meta ainda não liberou esta conta para responder depois desse prazo.',
      fazer: ['Espere o paciente escrever de novo para responder por aqui.', 'Se precisar falar já, use outro canal (ligação ou WhatsApp).'],
    },
  },
];

/** Troca números longos (telefone, id) por «…»: o código da Meta (até 6 dígitos) fica. */
export function semNumerosLongos(texto: string): string {
  return texto.replace(/\+?\d[\d\s().-]{7,}\d/g, (m) => (m.replace(/\D/g, '').length >= 9 ? '…' : m));
}

const RE_COD = /^\s*(?:\(#?(\d{1,6})\)|#?(\d{1,6})\s*[:\-–])\s*([\s\S]*)$/;

/** Separa `130472: texto`, `(#131000) texto` e `10 - texto` em código e texto. Sem código no começo, o texto vai inteiro. */
export function separarCodigo(cru: unknown): { codigo: string | null; texto: string } {
  const s = typeof cru === 'string' ? cru.trim().slice(0, 300) : '';
  const m = RE_COD.exec(s);
  if (!m) return { codigo: null, texto: semNumerosLongos(s) };
  return { codigo: String(m[1] ?? m[2]), texto: semNumerosLongos(m[3]!.trim()) };
}

/** A tradução de um `external_error`. Nunca lança; entrada vazia, de outro tipo ou desconhecida devolve uma resposta honesta. */
export function motivoDaFalha(cru: unknown): MotivoTraduzido {
  const { codigo, texto } = separarCodigo(cru);
  const tecnico = codigo && texto ? `${codigo} · ${texto}` : codigo ?? texto;
  if (!codigo && !texto) return { ...SEM_MOTIVO, codigo: null, tecnico: 'sem código', conhecido: false };
  const meta = codigo ? MOTIVOS_META[codigo] : undefined;
  if (meta) return { ...meta, codigo, tecnico, conhecido: true };
  for (const p of PADROES_TEXTO) if (new RegExp(p.re, 'i').test(`${codigo ?? ''} ${texto}`)) return { ...p.regra, codigo, tecnico, conhecido: true };
  if (codigo) return { ...META_SEM_DETALHE, codigo, tecnico, conhecido: false };
  return { ...ERRO_SEM_CODIGO, codigo: null, tecnico, conhecido: false };
}

/**
 * O MESMO algoritmo em JavaScript puro para o `menu.js` (o navegador não compila TypeScript). Devolve o texto de `function(){…}` pronto para ir dentro de um bloco:
 * define `LFM.traduzir(cru)` com os mesmos campos de `motivoDaFalha`. Os dados (tabela e padrões) são serializados daqui: há UMA tabela só.
 */
export function logicaMotivoFalhaCliente(): string {
  const dados = JSON.stringify({ meta: MOTIVOS_META, semDetalhe: META_SEM_DETALHE, semMotivo: SEM_MOTIVO, erroSemCodigo: ERRO_SEM_CODIGO, padroes: PADROES_TEXTO }).replace(/</g, '\\u003c');
  return String.raw`
  var D = ${dados};
  var RE_COD = /^\s*(?:\(#?(\d{1,6})\)|#?(\d{1,6})\s*[:\-–])\s*([\s\S]*)$/;
  function semLongos(t){ return t.replace(/\+?\d[\d\s().-]{7,}\d/g, function(m){ return m.replace(/\D/g, '').length >= 9 ? '…' : m; }); }
  function separar(cru){
    var s = typeof cru === 'string' ? cru.replace(/^\s+|\s+$/g, '').slice(0, 300) : '', m = RE_COD.exec(s);
    if (!m) return { codigo: null, texto: semLongos(s) };
    return { codigo: String(m[1] != null ? m[1] : m[2]), texto: semLongos(m[3].replace(/^\s+|\s+$/g, '')) };
  }
  function com(regra, codigo, tecnico, conhecido){ return { porque: regra.porque, fazer: regra.fazer.slice(), codigo: codigo, tecnico: tecnico, conhecido: conhecido }; }
  function traduzir(cru){
    var p = separar(cru), codigo = p.codigo, texto = p.texto, tecnico = codigo && texto ? codigo + ' · ' + texto : (codigo || texto);
    if (!codigo && !texto) return com(D.semMotivo, null, 'sem código', false);
    if (codigo && Object.prototype.hasOwnProperty.call(D.meta, codigo)) return com(D.meta[codigo], codigo, tecnico, true);
    for (var i = 0; i < D.padroes.length; i++) if (new RegExp(D.padroes[i].re, 'i').test((codigo || '') + ' ' + texto)) return com(D.padroes[i].regra, codigo, tecnico, true);
    if (codigo) return com(D.semDetalhe, codigo, tecnico, false);
    return com(D.erroSemCodigo, null, tecnico, false);
  }
  return { traduzir: traduzir, separar: separar };
`;
}
