/**
 * Service worker. Só liga o painel lateral ao ícone e o limita às abas do WhatsApp Web. Não lê página, não faz rede, não guarda nada.
 *
 * Como sabe que a aba é do WhatsApp Web sem a permissão `tabs`: quem avisa é o content script (que só roda lá). A 1ª leitura dele habilita o painel
 * NAQUELA aba; em todas as outras o painel fica desabilitado.
 */
'use strict';

/** O token mora em chrome.storage.local: o content script (que roda DENTRO do WhatsApp Web) não pode lê-lo, nem por engano num conserto futuro. */
function fecharOArmazenamento() {
  try {
    chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(function () {});
  } catch (e) {
    // navegador sem a chamada: o content script já não toca em storage (regras.test.js)
  }
}
fecharOArmazenamento();

var habilitadas = {}; // abas em que o painel já foi ligado (o content script reenvia a cada mudança de conversa)

function preparar() {
  fecharOArmazenamento();
  if (!chrome.sidePanel) return;
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(function () {});
  chrome.sidePanel.setOptions({ enabled: false }).catch(function () {}); // padrão: fechado em toda aba
}

chrome.runtime.onInstalled.addListener(preparar);
chrome.runtime.onStartup.addListener(preparar);

// aba fechada: sai da lista (senão ela só cresce, e um id reaproveitado nunca teria o painel ligado)
chrome.tabs.onRemoved.addListener(function (id) { delete habilitadas[id]; });

chrome.runtime.onMessage.addListener(function (msg, quem) {
  if (msg && msg.tipo === 'leitura' && quem && quem.tab && typeof quem.tab.id === 'number' && !habilitadas[quem.tab.id]) {
    habilitadas[quem.tab.id] = true;
    chrome.sidePanel.setOptions({ tabId: quem.tab.id, path: 'src/painel.html', enabled: true }).catch(function () {});
  }
});
