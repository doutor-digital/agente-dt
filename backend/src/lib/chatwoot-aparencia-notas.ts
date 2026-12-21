/**
 * NOTA PRIVADA da aparência «WhatsApp Web» (versão «2 · Etiqueta», escolhida pelo João), em TODA nota privada (`.bg-n-solid-amber`):
 *  - cartão creme com o selo «Nota privada · o paciente não vê» em cima (no lugar do «🔒 » do modo), letra de 14,5 px, no máximo 3 linhas; passou disso, o rodapé ganha «Ver nota inteira ›»;
 *  - clicar (ou Enter/Espaço na nota) abre um MODAL com a nota inteira (clonada do `.prose`: links seguem clicáveis; nunca innerHTML), «Copiar texto» e «Fechar»;
 *    fecha com Esc, clique no fundo, ✕ e «Fechar», e devolve o foco; não abre se o clique caiu em link/botão/imagem/vídeo/áudio/campo, nem com texto selecionado;
 *  - a nota «Veio do anúncio» (1ª linha com «título», «Campanha:» e «· Conjunto:») vira, na conversa, selo + chip azul «Anúncio» + título + setinha; o modal mostra a foto, o título,
 *    a hora, Campanha e Conjunto, o texto do anúncio (sem as linhas só de link) e «Abrir anúncio ↗» (fb.me ou facebook.com).
 *  - as notas «🖼️ Leitura da imagem» / «📄 Leitura do arquivo» (a leitura da visão, uma por anexo do paciente) ficam numa LINHA SÓ («🖼️ Imagem lida: «começo do texto…» ›»), abrem no modal ao clicar; e a leitura da
 *    MINIATURA DO ANÚNCIO (a 1ª mensagem do clique no anúncio traz o link fb.me e a foto do anúncio; a leitura dizia «Não é possível extrair informações relevantes») some da conversa (21/12).
 * Só LÊ a tela: nada é gravado no Chatwoot. Ícones: Lucide embutidos (data:), sem rede. `prefers-reduced-motion` respeitado.
 * O clique e o teclado da nota passam pelos MESMOS ouvintes do modo (`clicou` e `tecladoEnxuto` chamam `ntAbrir`); o único ouvinte novo é o Esc do modal, que só existe com o modal aberto.
 */
import { ENDERECO_DE_ANUNCIO_FONTE } from './chatwoot-endereco-de-anuncio.js';

const P = 'html[data-dd-wap][data-dd-wa]';
const D = `${P}[data-wap-escuro]`;

const LINHAS_NOTA = [
  `${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber{display:block!important;max-width:560px!important}`,
  `${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber::after{display:none!important}`,
  `${P} #app .conversation-panel .message-bubble-container:has(.bg-n-solid-amber) [class*="grid-area:bubble"]{max-width:100%!important;min-width:0!important}`,
  `${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber .prose > p:first-child::before{content:none!important}`,
  `${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber :is(.prose,.prose p,.prose li){color:inherit!important}`,
  `${P} #app .conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber > .gap-3.flex.flex-col > .overflow-hidden{display:none!important}`,
  `${P} #app .conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber > .gap-3.flex.flex-col > .dd-anc{display:flex!important;margin:0!important}`,
  `${P} #app .conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber > .gap-3.flex.flex-col > .dd-anc > *{margin:0!important}`,
  `${P} #app .conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber > .gap-3.flex.flex-col{flex-direction:row!important;flex-wrap:wrap!important;align-items:flex-start!important;gap:12px!important}`,
  `${P} #app .conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber > .gap-3.flex.flex-col > .dd-anc{order:1!important;flex:1 1 0!important;min-width:0!important;flex-direction:column!important;gap:2px!important}`,
  `${P} #app .conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber > .gap-3.flex.flex-col > .dd-anc > .dd-anc-tit{font-size:14.5px!important;font-weight:600!important;line-height:19px!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important}`,
  `${P} #app .conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber{max-width:440px!important}`,
  `${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber{padding:8px 12px 6px!important;border:1px solid #f3e2a6!important;border-radius:12px!important;background:#fff8e1!important;box-shadow:none!important;color:#3d3200!important}`,
  `${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber > .text-xs{margin-top:4px!important;font-size:11px!important;color:#a08a3c!important}`,
  `${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber::before{content:url("data:image/svg+xml,%3Csvg%20class%3D%22lucide%20lucide-lock%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2212%22%20height%3D%2212%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%237a5d00%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%20%3Crect%20width%3D%2218%22%20height%3D%2211%22%20x%3D%223%22%20y%3D%2211%22%20rx%3D%222%22%20ry%3D%222%22%20%2F%3E%20%3Cpath%20d%3D%22M7%2011V7a5%205%200%200%201%2010%200v4%22%20%2F%3E%20%3C%2Fsvg%3E") " Nota privada · o paciente não vê"!important;display:flex!important;align-items:center!important;gap:5px!important;width:auto!important;height:auto!important;position:static!important;margin:0 0 5px!important;padding:0!important;background:none!important;font-size:11px!important;font-weight:700!important;line-height:14px!important;letter-spacing:.02em!important;color:#7a5d00!important;width:max-content!important;padding:3px 10px 3px 8px!important;border-radius:999px!important;background:#fdeaa7!important;margin-bottom:6px!important;font-size:11.5px!important}`,
  `${P} #app .conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber{display:block!important;max-width:460px!important;padding:8px 14px 8px 10px!important;border-radius:18px!important;cursor:pointer!important;transition:box-shadow .18s,transform .18s,border-color .18s!important}`,
  `${P} #app .conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber:hover{border-color:#e9cf74!important;box-shadow:0 4px 14px rgba(122,93,0,.14)!important;transform:translateY(-1px)!important}`,
  `${P} #app .conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber::before{margin:0 0 7px!important}`,
  `${P} #app .conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber > .gap-3.flex.flex-col{display:flex!important;flex-direction:row!important;align-items:center!important;gap:8px!important;min-width:0!important;flex-wrap:nowrap!important}`,
  `${P} #app .conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber > .gap-3.flex.flex-col > .gap-2.flex.flex-wrap{display:none!important}`,
  `${P} #app .conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber > .gap-3.flex.flex-col > .dd-anc{flex-direction:row!important;align-items:center!important;gap:8px!important;min-width:0!important;flex:1 1 auto!important}`,
  `${P} #app .conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber > .gap-3.flex.flex-col > .dd-anc > .dd-anc-rot{flex:0 0 auto!important;display:inline-flex!important;align-items:center!important;gap:5px!important;padding:4px 10px 4px 8px!important;border-radius:999px!important;background:#e7f0ff!important;color:#1557c0!important;font-size:0!important;font-weight:600!important}`,
  `${P} #app .conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber > .gap-3.flex.flex-col > .dd-anc > .dd-anc-rot::before{content:""!important;flex:0 0 14px!important;width:14px!important;height:14px!important;background:url("data:image/svg+xml,%3Csvg%20class%3D%22lucide%20lucide-megaphone%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%231557c0%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%20%3Cpath%20d%3D%22M11%206a13%2013%200%200%200%208.4-2.8A1%201%200%200%201%2021%204v12a1%201%200%200%201-1.6.8A13%2013%200%200%200%2011%2014H5a2%202%200%200%201-2-2V8a2%202%200%200%201%202-2z%22%20%2F%3E%20%3Cpath%20d%3D%22M6%2014a12%2012%200%200%200%202.4%207.2%202%202%200%200%200%203.2-2.4A8%208%200%200%201%2010%2014%22%20%2F%3E%20%3Cpath%20d%3D%22M8%206v8%22%20%2F%3E%20%3C%2Fsvg%3E") center/14px no-repeat!important}`,
  `${P} #app .conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber > .gap-3.flex.flex-col > .dd-anc > .dd-anc-rot::after{content:"Anúncio"!important;font-size:12.5px!important}`,
  `${P} #app .conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber > .gap-3.flex.flex-col > .dd-anc > .dd-anc-tit{flex:1 1 auto!important;min-width:0!important;font-size:16px!important;font-weight:700!important;line-height:22px!important;color:#111b21!important}`,
  `${P} #app .conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber > .gap-3.flex.flex-col > .dd-anc::after{content:""!important;flex:0 0 22px!important;width:22px!important;height:22px!important;border-radius:999px!important;background:#fdeaa7 url("data:image/svg+xml,%3Csvg%20class%3D%22lucide%20lucide-chevron-right%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%237a5d00%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%20%3Cpath%20d%3D%22m9%2018%206-6-6-6%22%20%2F%3E%20%3C%2Fsvg%3E") center/14px no-repeat!important}`,
  `${P} #app .conversation-panel .message-bubble-container.dd-ap-anuncio .bg-n-solid-amber > .text-xs{display:none!important}`,
  `${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber{cursor:pointer!important;padding:10px 14px 8px!important;border-radius:14px!important;transition:box-shadow .18s,transform .18s,border-color .18s!important}`,
  `${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber:hover{border-color:#e9cf74!important;box-shadow:0 4px 14px rgba(122,93,0,.14)!important;transform:translateY(-1px)!important}`,
  `${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber .prose{display:-webkit-box!important;-webkit-box-orient:vertical!important;-webkit-line-clamp:3!important;overflow:hidden!important;font-size:14.5px!important;line-height:21px!important}`,
  `${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber .prose p{margin:0!important}`,
  `${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber.dd-nota-corta > .text-xs{display:flex!important;align-items:center!important}`,
  `${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber.dd-nota-corta > .text-xs::before{content:"Ver nota inteira"!important;display:inline-flex!important;align-items:center!important;margin-right:auto!important;padding-right:14px!important;background:url("data:image/svg+xml,%3Csvg%20class%3D%22lucide%20lucide-chevron-right%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%237a5d00%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%20%3Cpath%20d%3D%22m9%2018%206-6-6-6%22%20%2F%3E%20%3C%2Fsvg%3E") right center/12px no-repeat!important;color:#7a5d00!important;font-size:12px!important;font-weight:600!important}`,
  `${D} #app .conversation-panel .message-bubble-container .bg-n-solid-amber{background:#3b3320!important;border-color:#5c4a1d!important;color:#e9d9a6!important}`,
  `${D} #app .conversation-panel .message-bubble-container .bg-n-solid-amber::before{content:url("data:image/svg+xml,%3Csvg%20class%3D%22lucide%20lucide-lock%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2212%22%20height%3D%2212%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23ffd279%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%20%3Crect%20width%3D%2218%22%20height%3D%2211%22%20x%3D%223%22%20y%3D%2211%22%20rx%3D%222%22%20ry%3D%222%22%20%2F%3E%20%3Cpath%20d%3D%22M7%2011V7a5%205%200%200%201%2010%200v4%22%20%2F%3E%20%3C%2Fsvg%3E") " Nota privada · o paciente não vê"!important;background:#5a4a1a!important;color:#ffd279!important}`,
  `${D} #app .conversation-panel .message-bubble-container .bg-n-solid-amber > .text-xs{color:#b9a35a!important}`,
  `${D} #app .conversation-panel .message-bubble-container .bg-n-solid-amber:hover{border-color:#7a6128!important;box-shadow:0 4px 14px rgba(0,0,0,.35)!important}`,
  `${D} #app .conversation-panel .message-bubble-container .bg-n-solid-amber.dd-nota-corta > .text-xs::before{color:#ffd279!important;background-image:url("data:image/svg+xml,%3Csvg%20class%3D%22lucide%20lucide-chevron-right%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23ffd279%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%20%3Cpath%20d%3D%22m9%2018%206-6-6-6%22%20%2F%3E%20%3C%2Fsvg%3E")!important}`,
  `${D} #app .conversation-panel .message-bubble-container .bg-n-solid-amber .prose a{color:#53bdeb!important}`,
  `${P} #app .conversation-panel .message-bubble-container[data-dd-nt-oculta]{display:none!important}`,
  `${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber.dd-nota-leitura{padding:6px 12px!important;max-width:460px!important}`,
  `${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber.dd-nota-leitura::before,${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber.dd-nota-leitura > .text-xs{display:none!important}`,
  `${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber.dd-nota-leitura > .gap-3.flex.flex-col > .overflow-hidden,${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber.dd-nota-leitura > .gap-3.flex.flex-col > .gap-2.flex.flex-wrap{display:none!important}`,
  `${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber.dd-nota-leitura > .gap-3.flex.flex-col > .dd-leit{display:block!important;margin:0!important;overflow:hidden!important;white-space:nowrap!important;text-overflow:ellipsis!important;font-size:13.5px!important;line-height:20px!important;font-weight:500!important}`,
  `${D} #app .conversation-panel .message-bubble-container .bg-n-solid-amber.dd-nota-leitura > .gap-3.flex.flex-col > .dd-leit{color:#e9d9a6!important}`,
  `@media (prefers-reduced-motion:reduce){${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber{transition:none!important}${P} #app .conversation-panel .message-bubble-container .bg-n-solid-amber:hover{transform:none!important}}`,
];

const LINHAS_MODAL = [
  `${P} #dd-anc-modal{position:fixed;inset:0;z-index:2147483100;display:flex;align-items:center;justify-content:center;font-family:"Inter","Segoe UI",Helvetica,Arial,sans-serif}`,
  `${P} #dd-anc-modal .dd-m-fundo{position:absolute;inset:0;background:rgba(11,20,26,.42);backdrop-filter:blur(2px);animation:ddMFundo .18s ease-out both}`,
  `${P} #dd-anc-modal .dd-m-caixa{position:relative;width:min(480px,92vw);max-height:86vh;overflow:auto;border-radius:18px;background:#fff;box-shadow:0 24px 60px rgba(11,20,26,.28);animation:ddMCaixa .24s cubic-bezier(.2,.9,.25,1) both}`,
  `${P} #dd-anc-modal.dd-m-saindo .dd-m-fundo{animation:ddMFundo .16s ease-in reverse both}`,
  `${P} #dd-anc-modal.dd-m-saindo .dd-m-caixa{animation:ddMCaixa .16s ease-in reverse both}`,
  `@keyframes ddMFundo{from{opacity:0}}`,
  `@keyframes ddMCaixa{from{opacity:0;transform:translateY(10px) scale(.97)}}`,
  `${P} #dd-anc-modal .dd-m-topo{display:flex;align-items:center;justify-content:space-between;padding:14px 14px 6px 20px}`,
  `${P} #dd-anc-modal .dd-m-priv{display:inline-flex;align-items:center;gap:6px;padding:4px 10px 4px 8px;border-radius:999px;background:#fdeaa7;color:#7a5d00;font-size:12px;font-weight:600}`,
  `${P} #dd-anc-modal .dd-m-priv::before{content:"";width:13px;height:13px;background:url("data:image/svg+xml,%3Csvg%20class%3D%22lucide%20lucide-lock%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%237a5d00%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%20%3Crect%20width%3D%2218%22%20height%3D%2211%22%20x%3D%223%22%20y%3D%2211%22%20rx%3D%222%22%20ry%3D%222%22%20%2F%3E%20%3Cpath%20d%3D%22M7%2011V7a5%205%200%200%201%2010%200v4%22%20%2F%3E%20%3C%2Fsvg%3E") center/13px no-repeat}`,
  `${P} #dd-anc-modal .dd-m-x{width:34px;height:34px;border:0;border-radius:999px;background:transparent url("data:image/svg+xml,%3Csvg%20class%3D%22lucide%20lucide-x%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%2354656f%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%20%3Cpath%20d%3D%22M18%206%206%2018%22%20%2F%3E%20%3Cpath%20d%3D%22m6%206%2012%2012%22%20%2F%3E%20%3C%2Fsvg%3E") center/18px no-repeat;cursor:pointer;transition:background-color .15s}`,
  `${P} #dd-anc-modal .dd-m-x:hover{background-color:#f0f2f5}`,
  `${P} #dd-anc-modal .dd-m-cab{display:flex;align-items:center;gap:14px;padding:10px 20px 14px}`,
  `${P} #dd-anc-modal .dd-m-foto{flex:0 0 76px;width:76px;height:76px;border-radius:14px;object-fit:cover;background:#f0f2f5}`,
  `${P} #dd-anc-modal .dd-m-cabtx{min-width:0}`,
  `${P} #dd-anc-modal .dd-m-rot{display:inline-flex;align-items:center;gap:6px;color:#1557c0;font-size:12.5px;font-weight:600}`,
  `${P} #dd-anc-modal .dd-m-rot::before{content:"";width:14px;height:14px;background:url("data:image/svg+xml,%3Csvg%20class%3D%22lucide%20lucide-megaphone%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%231557c0%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%20%3Cpath%20d%3D%22M11%206a13%2013%200%200%200%208.4-2.8A1%201%200%200%201%2021%204v12a1%201%200%200%201-1.6.8A13%2013%200%200%200%2011%2014H5a2%202%200%200%201-2-2V8a2%202%200%200%201%202-2z%22%20%2F%3E%20%3Cpath%20d%3D%22M6%2014a12%2012%200%200%200%202.4%207.2%202%202%200%200%200%203.2-2.4A8%208%200%200%201%2010%2014%22%20%2F%3E%20%3Cpath%20d%3D%22M8%206v8%22%20%2F%3E%20%3C%2Fsvg%3E") center/14px no-repeat}`,
  `${P} #dd-anc-modal .dd-m-tit{margin:3px 0 0;font-size:19px;font-weight:700;line-height:1.3;color:#111b21}`,
  `${P} #dd-anc-modal .dd-m-hora{margin-top:3px;font-size:12.5px;color:#8696a0}`,
  `${P} #dd-anc-modal .dd-m-dados{display:grid;grid-template-columns:92px minmax(0,1fr);margin:0 20px;border-top:1px solid #f0f2f5}`,
  `${P} #dd-anc-modal .dd-m-dados dt, ${P} #dd-anc-modal .dd-m-dados dd{margin:0;padding:10px 0;border-bottom:1px solid #f0f2f5;font-size:13.5px;line-height:1.45}`,
  `${P} #dd-anc-modal .dd-m-dados dt{color:#8696a0;font-weight:500}`,
  `${P} #dd-anc-modal .dd-m-dados dd{color:#111b21}`,
  `${P} #dd-anc-modal .dd-m-texto{margin:14px 20px 0;padding:12px 14px;max-height:34vh;overflow:auto;border-radius:12px;background:#f7f8fa;color:#3b4a54;font-size:13.5px;line-height:1.5}`,
  `${P} #dd-anc-modal .dd-m-texto-rot{margin-bottom:6px;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#8696a0}`,
  `${P} #dd-anc-modal .dd-m-texto p{margin:0 0 8px}`,
  `${P} #dd-anc-modal .dd-m-pe{display:flex;justify-content:flex-end;gap:8px;padding:16px 20px 18px}`,
  `${P} #dd-anc-modal .dd-m-btn{display:inline-flex;align-items:center;gap:6px;height:38px;padding:0 16px;border:0;border-radius:10px;background:#f0f2f5;color:#111b21;font:600 14px/1 inherit;text-decoration:none;cursor:pointer;transition:background-color .15s,transform .12s}`,
  `${P} #dd-anc-modal .dd-m-btn:hover{background:#e4e8eb}`,
  `${P} #dd-anc-modal .dd-m-btn:active{transform:scale(.97)}`,
  `${P} #dd-anc-modal .dd-m-prim{background:#00a884;color:#fff}`,
  `${P} #dd-anc-modal .dd-m-prim:hover{background:#019474}`,
  `${P} #dd-anc-modal .dd-m-prim::after{content:"";width:13px;height:13px;background:url("data:image/svg+xml,%3Csvg%20class%3D%22lucide%20lucide-external-link%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23ffffff%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%20%3Cpath%20d%3D%22M15%203h6v6%22%20%2F%3E%20%3Cpath%20d%3D%22M10%2014%2021%203%22%20%2F%3E%20%3Cpath%20d%3D%22M18%2013v6a2%202%200%200%201-2%202H5a2%202%200%200%201-2-2V8a2%202%200%200%201%202-2h6%22%20%2F%3E%20%3C%2Fsvg%3E") center/13px no-repeat}`,
  `${P} #dd-anc-modal :focus-visible{outline:2px solid #00a884;outline-offset:2px}`,
  `${P} #dd-anc-modal .dd-m-quem{padding:2px 20px 8px;font-size:12.5px;color:#8696a0}`,
  `${P} #dd-anc-modal .dd-m-nota{margin:4px 20px 0;padding:14px 16px;max-height:56vh;overflow:auto;border:1px solid #f3e2a6;border-radius:12px;background:#fff8e1;color:#3d3200;font-size:14.5px;line-height:1.55}`,
  `${P} #dd-anc-modal .dd-m-nota p{margin:0 0 8px}`,
  `${P} #dd-anc-modal .dd-m-nota p:last-child{margin-bottom:0}`,
  `${P} #dd-anc-modal .dd-m-nota a{color:#027eb5;text-decoration:underline}`,
  `${P} #dd-anc-modal .dd-m-nota ul, ${P} #dd-anc-modal .dd-m-nota ol{margin:0 0 8px;padding-left:20px}`,
  `${P} #dd-anc-modal .dd-m-sem-seta::after{content:none!important}`,
  `@media (prefers-reduced-motion:reduce){${P} #dd-anc-modal *{animation:none!important;transition:none!important}}`,
  `${D} #dd-anc-modal .dd-m-caixa{background:#202c33}`,
  `${D} #dd-anc-modal .dd-m-priv{background:#5a4a1a;color:#ffd279}`,
  `${D} #dd-anc-modal .dd-m-priv::before{background-image:url("data:image/svg+xml,%3Csvg%20class%3D%22lucide%20lucide-lock%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2212%22%20height%3D%2212%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23ffd279%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%20%3Crect%20width%3D%2218%22%20height%3D%2211%22%20x%3D%223%22%20y%3D%2211%22%20rx%3D%222%22%20ry%3D%222%22%20%2F%3E%20%3Cpath%20d%3D%22M7%2011V7a5%205%200%200%201%2010%200v4%22%20%2F%3E%20%3C%2Fsvg%3E")}`,
  `${D} #dd-anc-modal .dd-m-x{background-image:url("data:image/svg+xml,%3Csvg%20class%3D%22lucide%20lucide-x%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23aebac1%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%20%3Cpath%20d%3D%22M18%206%206%2018%22%20%2F%3E%20%3Cpath%20d%3D%22m6%206%2012%2012%22%20%2F%3E%20%3C%2Fsvg%3E")}`,
  `${D} #dd-anc-modal .dd-m-x:hover{background-color:#2a3942}`,
  `${D} #dd-anc-modal .dd-m-tit,${D} #dd-anc-modal .dd-m-dados dd{color:#e9edef}`,
  `${D} #dd-anc-modal .dd-m-dados,${D} #dd-anc-modal .dd-m-dados dt,${D} #dd-anc-modal .dd-m-dados dd{border-color:#2a3942}`,
  `${D} #dd-anc-modal .dd-m-texto{background:#1b262c;color:#c9d3d8}`,
  `${D} #dd-anc-modal .dd-m-nota{background:#3b3320;border-color:#5c4a1d;color:#e9d9a6}`,
  `${D} #dd-anc-modal .dd-m-nota a{color:#53bdeb}`,
  `${D} #dd-anc-modal .dd-m-btn{background:#2a3942;color:#e9edef}`,
  `${D} #dd-anc-modal .dd-m-btn:hover{background:#34464f}`,
  `${D} #dd-anc-modal .dd-m-prim{background:#00a884;color:#fff}`,
  `${D} #dd-anc-modal .dd-m-prim:hover{background:#019474}`,
  `${D} #dd-anc-modal .dd-m-rot{color:#8fb8ff}`,
];

export const CSS_NOTAS = `${LINHAS_NOTA.join('\n')}
${LINHAS_MODAL.join('\n')}`;

/**
 * Lógica PURA (testável sem tela):
 *  - lerAnuncio(texto): {titulo, campanha, conjunto} da 1ª linha da nota «Veio do anúncio», ou null se não for essa nota (ou sem título e sem campanha);
 *  - textoDoAnuncio(paragrafos): os parágrafos depois do 1º, sem vazios e sem os que só têm link;
 *  - linkDoAnuncio(hrefs): o 1º endereço fb.me ou facebook.com (https), ou '';
 *  - quemEscreveu(autor, hora): «Escrita por X às HH:MM» (só a hora, só o autor, ou vazio);
 *  - passouDeTres(rolagem, altura): o texto passa do limite de 3 linhas?
 *  - cliqueAbreNota(emInterativo, temSelecao): abre o modal só se o clique não caiu em controle e não há texto selecionado.
 */
export const LOGICA_NOTAS_JS = String.raw`
  function lerAnuncio(texto){
    var t = String(texto == null ? '' : texto);
    if (!/Veio do an[uú]ncio/.test(t)) return null;
    var a = /«([^»]+)»/.exec(t), b = /Campanha:\s*([^\n]*?)(?:\s+·\s+Conjunto:|\n|$)/.exec(t), c = /Conjunto:\s*([^\n]*)/.exec(t);
    var titulo = a ? a[1].replace(/^\s+|\s+$/g, '') : '', campanha = b ? b[1].replace(/^\s+|\s+$/g, '') : '', conjunto = c ? c[1].replace(/^\s+|\s+$/g, '') : '';
    if (!titulo && !campanha) return null;
    return { titulo: titulo, campanha: campanha, conjunto: conjunto };
  }
  function textoDoAnuncio(paragrafos){
    var out = [], l = paragrafos || [], i;
    for (i = 1; i < l.length; i++) { var x = String(l[i] == null ? '' : l[i]).replace(/^\s+|\s+$/g, ''); if (x && !/^(https?:\/\/\S+\s*)+$/.test(x)) out.push(x); }
    return out;
  }
  function linkDoAnuncio(hrefs){
    var l = hrefs || [], i; for (i = 0; i < l.length; i++) if (/^${ENDERECO_DE_ANUNCIO_FONTE}/i.test(String(l[i]))) return String(l[i]);
    return '';
  }
  function quemEscreveu(autor, hora){
    var a = String(autor == null ? '' : autor).replace(/^\s+|\s+$/g, ''), h = String(hora == null ? '' : hora).replace(/^\s+|\s+$/g, '');
    if (a && h) return 'Escrita por ' + a + ' às ' + h;
    if (a) return 'Escrita por ' + a;
    if (h) return 'Escrita às ' + h;
    return '';
  }
  // a nota da leitura da visão: «🖼️ Leitura da imagem:\n«texto»» (ou «📄 Leitura do arquivo»). Devolve { tipo, corpo } com o texto sem as aspas e numa linha só, ou null se a nota é outra coisa
  function leituraDaNota(texto){
    var t = String(texto == null ? '' : texto).replace(/^\s+/, ''), m = /^(?:🖼\uFE0F?|📄)\s*Leitura d[ao] (imagem|arquivo)\s*:?\s*/.exec(t);
    if (!m) return null;
    var c = t.slice(m[0].length).replace(/^«\s*/, '').replace(/\s*»\s*$/, '').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
    return { tipo: m[1] === 'arquivo' ? 'arquivo' : 'imagem', corpo: c };
  }
  // a linha única da nota: «🖼️ Imagem lida: começo do texto… ›» (o começo vai até «max» letras, cortado numa palavra inteira; o CSS ainda põe reticências se a linha não couber)
  function linhaDaLeitura(l, max){
    var rot = l && l.tipo === 'arquivo' ? '📄 Arquivo lido' : '🖼️ Imagem lida', c = l ? String(l.corpo) : '', lim = max > 0 ? max : 70;
    if (!c) return rot + ' ›';
    if (c.length > lim) { var corte = c.slice(0, lim), esp = corte.lastIndexOf(' '); c = (esp > lim * 0.5 ? corte.slice(0, esp) : corte).replace(/[\s.,;:!?-]+$/, '') + '…'; }
    return rot + ': ' + c + ' ›';
  }
  // a mensagem do paciente que a leitura leu é a MINIATURA DO ANÚNCIO? A MESMA regra do servidor (ehMiniaturaDeAnuncio, chatwoot-leitura-de-anexo.ts): o servidor só deixa de ler a foto nesse formato, então a tela só esconde a nota nele
  // (senão a nota de uma foto de exame que o servidor LEU sumiria da tela). Valem ao mesmo tempo: mensagem do paciente; UM anexo só, imagem; a ÚLTIMA linha é o endereço do anúncio, sozinha; antes dela há o título em negrito (**título**)
  function mensagemDeAnuncio(m){
    if (!m || (m.message_type !== 0 && m.message_type !== 'incoming')) return false; // o servidor aceita as duas formas de «paciente»
    var anexos = Array.isArray(m.attachments) ? m.attachments : [];
    if (anexos.length !== 1 || !anexos[0] || anexos[0].file_type !== 'image') return false;
    if (typeof m.content !== 'string') return false;
    var linhas = m.content.replace(/\s+$/, '').split(/\r?\n/), ultima = String(linhas[linhas.length - 1] == null ? '' : linhas[linhas.length - 1]).replace(/^\s+|\s+$/g, '');
    if (!/^\S+$/.test(ultima) || !/^${ENDERECO_DE_ANUNCIO_FONTE}/i.test(ultima)) return false;
    return linhas.slice(0, -1).some(function(l){ return /^\s*\*\*[^*\n]+\*\*\s*$/.test(l); });
  }
  function passouDeTres(rolagem, altura){ return Number(rolagem) > Number(altura) + 2; }
  function cliqueAbreNota(emInterativo, temSelecao){ return !emInterativo && !temSelecao; }
  return { leituraDaNota: leituraDaNota, linhaDaLeitura: linhaDaLeitura, mensagemDeAnuncio: mensagemDeAnuncio, lerAnuncio: lerAnuncio, textoDoAnuncio: textoDoAnuncio, linkDoAnuncio: linkDoAnuncio, quemEscreveu: quemEscreveu, passouDeTres: passouDeTres, cliqueAbreNota: cliqueAbreNota };
`;

/**
 * A cola com o DOM (no MESMO bloco do modo, `__NOTAS__`). Só atributos, classes e 1 nó nosso no <body> (o modal). Nada de MutationObserver próprio: roda na passada (laço de 1 s ou observador do modo).
 */
export const GLUE_NOTAS_JS = String.raw`
  var ntAtivo = false, ntModal = null, ntVolta = null, ntSaiT = 0;
  var NT_NOTAS = '.conversation-panel .message-bubble-container .bg-n-solid-amber';
  function ntEl(tag, cls, txt){ var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function ntHora(b){ var t = b.querySelector('time[data-dd-hora]'); return t ? (t.getAttribute('data-dd-hora') || '') : ''; }
  function ntFechar(rapido){
    if (!ntModal) return; var m = ntModal; ntModal = null;
    document.removeEventListener('keydown', ntTecla, true);
    if (rapido) { if (m.parentNode) m.parentNode.removeChild(m); }
    else { m.classList.add('dd-m-saindo'); ntSaiT = setTimeout(function(){ if (m.parentNode) m.parentNode.removeChild(m); }, 160); }
    var v = ntVolta; ntVolta = null; if (!rapido && v && v.focus) { try { v.focus(); } catch (e) {} }
  }
  function ntTecla(ev){ if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); ntFechar(false); } }
  function ntCaixa(rotulo){
    ntFechar(true); ntVolta = document.activeElement;
    var m = ntEl('div'); m.id = 'dd-anc-modal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
    if (rotulo) m.setAttribute('aria-label', rotulo); else m.setAttribute('aria-labelledby', 'dd-m-tit');
    var fundo = ntEl('div', 'dd-m-fundo'); fundo.addEventListener('click', function(){ ntFechar(false); });
    var cx = ntEl('div', 'dd-m-caixa');
    var topo = ntEl('div', 'dd-m-topo'); topo.appendChild(ntEl('span', 'dd-m-priv', 'Nota privada · o paciente não vê'));
    var x = ntEl('button', 'dd-m-x'); x.type = 'button'; x.setAttribute('aria-label', 'Fechar'); x.addEventListener('click', function(){ ntFechar(false); }); topo.appendChild(x);
    m.appendChild(fundo); m.appendChild(cx);
    return { m: m, cx: cx, topo: topo, x: x };
  }
  function ntMostrar(c){ document.body.appendChild(c.m); ntModal = c.m; document.addEventListener('keydown', ntTecla, true); try { c.x.focus(); } catch (e) {} }
  function ntBotaoFechar(pe, extra){ var f = ntEl('button', 'dd-m-btn' + (extra || ''), 'Fechar'); f.type = 'button'; f.addEventListener('click', function(){ ntFechar(false); }); pe.appendChild(f); return f; }
  // a nota «Veio do anúncio»: foto, título, hora, campanha e conjunto em lista, o texto do anúncio e «Abrir anúncio»
  function ntAbrirAnuncio(b, anc){
    var c = ntCaixa(''), cx = c.cx, i;
    var tit = anc.getAttribute('data-tit') || '', camp = anc.getAttribute('data-camp') || '', conj = anc.getAttribute('data-conj') || '', link = anc.getAttribute('data-link') || '';
    var im = b.querySelector('[class*="size-[72px]"] img'), foto = im && im.src ? im.src : '', hora = ntHora(b);
    var ps = b.querySelectorAll('.prose > p'), paras = []; for (i = 0; i < ps.length; i++) paras.push(ps[i].innerText || ps[i].textContent || '');
    var cab = ntEl('div', 'dd-m-cab');
    if (foto) { var f = ntEl('img', 'dd-m-foto'); f.src = foto; f.alt = ''; cab.appendChild(f); }
    var tx = ntEl('div', 'dd-m-cabtx'); tx.appendChild(ntEl('div', 'dd-m-rot', 'Veio do anúncio'));
    var h = ntEl('h3', 'dd-m-tit', tit || 'Anúncio'); h.id = 'dd-m-tit'; tx.appendChild(h);
    if (hora) tx.appendChild(ntEl('div', 'dd-m-hora', 'Chegou às ' + hora));
    cab.appendChild(tx);
    var dl = ntEl('dl', 'dd-m-dados');
    if (camp) { dl.appendChild(ntEl('dt', '', 'Campanha')); dl.appendChild(ntEl('dd', '', camp)); }
    if (conj) { dl.appendChild(ntEl('dt', '', 'Conjunto')); dl.appendChild(ntEl('dd', '', conj)); }
    cx.appendChild(c.topo); cx.appendChild(cab); cx.appendChild(dl);
    var corpo = LNT.textoDoAnuncio(paras);
    if (corpo.length) { var tt = ntEl('div', 'dd-m-texto'); tt.appendChild(ntEl('div', 'dd-m-texto-rot', 'Texto do anúncio')); for (i = 0; i < corpo.length; i++) tt.appendChild(ntEl('p', '', corpo[i])); cx.appendChild(tt); }
    var pe = ntEl('div', 'dd-m-pe'); ntBotaoFechar(pe, '');
    if (link) { var a = ntEl('a', 'dd-m-btn dd-m-prim', 'Abrir anúncio'); a.href = link; a.target = '_blank'; a.rel = 'noopener noreferrer'; pe.appendChild(a); }
    cx.appendChild(pe); ntMostrar(c);
  }
  // a nota comum: quem escreveu e a hora, a nota inteira (clone do texto, com os links), «Copiar texto» e «Fechar»
  function ntAbrirNota(b){
    var prose = b.querySelector('.prose'); if (!prose) return;
    var c = ntCaixa('Nota privada'), cx = c.cx;
    var bc = b.closest('.message-bubble-container'), av = bc && bc.querySelector('[class*="grid-area:avatar"] img');
    var quem = LNT.quemEscreveu(av ? av.getAttribute('alt') : '', ntHora(b));
    cx.appendChild(c.topo); if (quem) cx.appendChild(ntEl('div', 'dd-m-quem', quem));
    var corpo = ntEl('div', 'dd-m-nota'), cl = prose.cloneNode(true); cl.removeAttribute('class'); corpo.appendChild(cl); cx.appendChild(corpo);
    var pe = ntEl('div', 'dd-m-pe');
    var copiar = ntEl('button', 'dd-m-btn', 'Copiar texto'); copiar.type = 'button';
    copiar.addEventListener('click', function(){
      var v = String(prose.innerText || prose.textContent || '').replace(/^\s+|\s+$/g, '');
      try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(v).then(function(){ copiar.textContent = 'Copiado ✓'; setTimeout(function(){ copiar.textContent = 'Copiar texto'; }, 1600); }, function(){}); } catch (e) {}
    });
    pe.appendChild(copiar); ntBotaoFechar(pe, ' dd-m-prim dd-m-sem-seta');
    cx.appendChild(pe); ntMostrar(c);
  }
  // chamada pelo clique e pelo teclado do modo: true = a nota foi tratada aqui (modal); false = segue o caminho de antes (linha que abre e fecha)
  function ntAbrir(b){
    if (!b || !b.closest || !b.closest('.message-bubble-container')) return false;
    var anc = b.querySelector('.dd-anc'); if (anc) { ntAbrirAnuncio(b, anc); return true; }
    // nota SÓ com anexo (foto, áudio, arquivo) não tem texto: segue o caminho de antes, porque um player clonado no modal perde os ouvintes e não toca
    if (!b.querySelector('.prose')) return false;
    ntAbrirNota(b); return true;
  }
  function ntClique(alvo){
    var interativo = !!(alvo && alvo.closest && alvo.closest('a, button, img, video, audio, input, textarea'));
    var sel = ''; try { sel = window.getSelection ? String(window.getSelection()) : ''; } catch (e) {}
    return LNT.cliqueAbreNota(interativo, !!sel.replace(/\s/g, ''));
  }
  function ntMontar(){
    var l = document.querySelectorAll('.conversation-panel > .message-bubble-container .bg-n-solid-amber'), i;
    for (i = 0; i < l.length; i++) {
      var b = l[i];
      if (b.getAttribute('aria-haspopup') !== 'dialog') b.setAttribute('aria-haspopup', 'dialog');
      var f = b.querySelector(':scope > .gap-3.flex.flex-col'), p1 = b.querySelector('.prose > p'); if (!f || !p1 || f.querySelector(':scope > .dd-anc')) continue;
      var d = LNT.lerAnuncio(p1.innerText || p1.textContent || ''); if (!d) continue;
      var c = b.closest('.message-bubble-container'); if (c && !c.classList.contains('dd-ap-anuncio')) c.classList.add('dd-ap-anuncio');
      var hrefs = [], as = b.querySelectorAll('a.link'), k; for (k = 0; k < as.length; k++) hrefs.push(as[k].href);
      var el = ntEl('div', 'dd-anc');
      el.setAttribute('data-tit', d.titulo); el.setAttribute('data-camp', d.campanha); el.setAttribute('data-conj', d.conjunto); el.setAttribute('data-link', LNT.linkDoAnuncio(hrefs));
      el.title = [d.titulo && 'Anúncio: ' + d.titulo, d.campanha && 'Campanha: ' + d.campanha, d.conjunto && 'Conjunto: ' + d.conjunto].filter(Boolean).join('\n');
      el.appendChild(ntEl('div', 'dd-anc-rot', 'Veio do anúncio'));
      if (d.titulo) el.appendChild(ntEl('div', 'dd-anc-tit', d.titulo));
      f.insertBefore(el, f.firstChild);
    }
  }
  // as notas de leitura da visão: a da miniatura do anúncio some; as outras viram UMA linha (o modal mostra a leitura inteira)
  function ntLeituras(){
    var cs = document.querySelectorAll('.conversation-panel > .message-bubble-container'), i, porId = null;
    for (i = 0; i < cs.length; i++) {
      var c = cs[i], b = c.querySelector('.bg-n-solid-amber');
      if (!b) { if (c.hasAttribute('data-dd-nt-oculta')) c.removeAttribute('data-dd-nt-oculta'); continue; } // o Vue reaproveitou o contêiner escondido para uma mensagem que NÃO é nota (sem âmbar): ela não pode continuar escondida
      var p = b.querySelector('.prose'), lt = p ? LNT.leituraDaNota(p.innerText || p.textContent || '') : null;
      if (!lt) { // o Vue reaproveitou o contêiner para uma nota que NÃO é leitura: o que pusemos nele sai (senão o CSS esconderia o texto da nota comum)
        if (b.classList.contains('dd-nota-leitura')) {
          b.classList.remove('dd-nota-leitura'); var ff = b.querySelector(':scope > .gap-3.flex.flex-col'), velho = ff && ff.querySelector(':scope > .dd-leit'); if (velho) ff.removeChild(velho);
        }
        if (c.hasAttribute('data-dd-nt-oculta')) c.removeAttribute('data-dd-nt-oculta');
        continue;
      }
      if (porId === null) {
        porId = {}; try { var ch = conversa(); var ms = (ch && ch.messages) || []; for (var k = 0; k < ms.length; k++) porId[ms[k].id] = ms[k]; } catch (e) {}
      }
      var id = String(c.id || '').replace(/^message/, ''), m = porId[id], de = m && m.content_attributes && m.content_attributes.dd_leitura_de, origem = de != null ? porId[de] : null;
      if (origem && LNT.mensagemDeAnuncio(origem)) { if (!c.hasAttribute('data-dd-nt-oculta')) c.setAttribute('data-dd-nt-oculta', '1'); continue; }
      if (c.hasAttribute('data-dd-nt-oculta')) c.removeAttribute('data-dd-nt-oculta');
      var f = b.querySelector(':scope > .gap-3.flex.flex-col'); if (!f) continue;
      var tx = LNT.linhaDaLeitura(lt, 70), no = f.querySelector(':scope > .dd-leit');
      if (!no) { no = ntEl('div', 'dd-leit'); f.insertBefore(no, f.firstChild); }
      if (no.textContent !== tx) no.textContent = tx;
      if (!b.classList.contains('dd-nota-leitura')) b.classList.add('dd-nota-leitura');
    }
  }
  function ntCortes(){
    var l = document.querySelectorAll(NT_NOTAS), i;
    for (i = 0; i < l.length; i++) {
      var p = l[i].querySelector('.prose'); if (!p) continue;
      var corta = LNT.passouDeTres(p.scrollHeight, p.clientHeight);
      if (l[i].classList.contains('dd-nota-corta') !== corta) l[i].classList.toggle('dd-nota-corta', corta);
    }
  }
  function limparNotas(){
    clearTimeout(ntSaiT); ntFechar(true);
    var m = document.getElementById('dd-anc-modal'); if (m && m.parentNode) m.parentNode.removeChild(m);
    var l = document.querySelectorAll('.dd-anc'), i; for (i = 0; i < l.length; i++) if (l[i].parentNode) l[i].parentNode.removeChild(l[i]);
    l = document.querySelectorAll('.dd-leit'); for (i = 0; i < l.length; i++) if (l[i].parentNode) l[i].parentNode.removeChild(l[i]);
    l = document.querySelectorAll('[data-dd-nt-oculta]'); for (i = 0; i < l.length; i++) l[i].removeAttribute('data-dd-nt-oculta');
    l = document.querySelectorAll('.dd-ap-anuncio, .dd-nota-corta, .dd-nota-leitura'); for (i = 0; i < l.length; i++) l[i].classList.remove('dd-ap-anuncio', 'dd-nota-corta', 'dd-nota-leitura');
    l = document.querySelectorAll('.bg-n-solid-amber[aria-haspopup]'); for (i = 0; i < l.length; i++) l[i].removeAttribute('aria-haspopup');
  }
  function atualizarNotas(){
    if (!visualWap()) { if (ntAtivo) { ntAtivo = false; limparNotas(); } return; }
    ntAtivo = true;
    try { ntMontar(); } catch (e) {}
    try { ntLeituras(); } catch (e) {}
    try { ntCortes(); } catch (e) {}
  }
`;

export const logicaNotasJs = () => `var LNT = (function(){${LOGICA_NOTAS_JS}})();${GLUE_NOTAS_JS}`;
