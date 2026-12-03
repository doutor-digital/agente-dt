/**
 * Endereço do servidor do Doutor Digital (o mesmo backend do agente). Trocar aqui exige trocar também `host_permissions` no manifest.json.
 * O token de acesso NÃO mora aqui: fica em `chrome.storage.local`, depois do login.
 */
self.DD_CONFIG = Object.freeze({
  BASE: 'https://agente-vps.doutordigitalconsultoria.com',
  /** a unidade que este pacote atende (preenche o campo no login; a recepção pode trocar nas opções) */
  UNIDADE_PADRAO: '',
});
