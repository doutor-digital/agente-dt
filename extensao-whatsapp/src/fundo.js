/**
 * Service worker. Só liga o painel lateral ao ícone e o limita às abas do WhatsApp Web. Não lê página, não faz rede, não guarda nada.
 *
 * Como sabe que a aba é do WhatsApp Web sem a permissão `tabs`: quem avisa é o content script (que só roda lá). A 1ª leitura dele habilita o painel
 * NAQUELA aba; em todas as outras o painel fica desabilitado.
 */
'use strict';

function preparar() {
  if (!chrome.sidePanel) return;
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(function () {});
  chrome.sidePanel.setOptions({ enabled: false }).catch(function () {}); // padrão: fechado em toda aba
}

chrome.runtime.onInstalled.addListener(preparar);
chrome.runtime.onStartup.addListener(preparar);

chrome.runtime.onMessage.addListener(function (msg, quem) {
  if (msg && msg.tipo === 'leitura' && quem && quem.tab && typeof quem.tab.id === 'number') {
    chrome.sidePanel.setOptions({ tabId: quem.tab.id, path: 'src/painel.html', enabled: true }).catch(function () {});
  }
});
