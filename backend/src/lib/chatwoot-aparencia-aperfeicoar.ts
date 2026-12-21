/**
 * Aparência «WhatsApp Web» — APERFEIÇOAR (prévia aprovada pelo João em 11/12/2026: «Aprovo, vira PR»; as prévias eram aperfeicoar.js e sdr.js). Só vale com o visual
 * «WhatsApp Web» ligado (para todos desde 11/12; no tema escuro do próprio Chatwoot nada muda). Sem o atributo `html[data-dd-wap]` o JS desfaz tudo o que marcou ou criou.
 *
 * Parte visual (CSS):
 *  - movimento: a lista entra em escada, o balão entra pelo lado de quem fala, o topo desliza ao trocar de conversa, menus/janelas/painel/avisos entram suaves,
 *    botões reagem ao toque; tudo desligado com `prefers-reduced-motion`;
 *  - contagem de não lidas no jeito do WhatsApp: bolinha de 20 px na linha da última mensagem, hora verde, nome em negrito, o número «pula» quando muda;
 *  - o marcador da Sofia vira um tracinho curto no canto da linha (antes era uma faixa roxa contínua, via box-shadow, no chatwoot-aparencia-wa.ts);
 *  - a linha pisca em verde-claro quando chega mensagem nova; véu sobre o fundo de desenhos (no chatwoot-aparencia-wa.ts);
 *  - a linha «Todas» some quando está sozinha; a busca cabe numa linha; o texto do campo é compacto; tela vazia sem os atalhos de Mac; lista vazia com orientação.
 * Fonte Inter: a troca é na ORIGEM (a variável `--dd-wa-fonte` e a regra `#app *` do chatwoot-aparencia-wa.ts); aqui não há regra de fonte.
 *
 * Parte de ajudas (JS), só lê e só escreve no CAMPO de mensagem (nunca envia, nunca grava no Chatwoot):
 *  - ícone ⚡ «Respostas rápidas» dentro do campo: lista (GET /api/v1/accounts/:conta/canned_responses pelo axios do próprio Chatwoot), procura e escreve a resposta no
 *    campo SEM enviar, já com o nome do paciente e do atendente no lugar das variáveis; só no computador (no celular os ícones novos ficam fora do campo);
 *  - botão redondo «próxima não lida» no canto da lista, com o número de conversas esperando;
 *  - «Macros» do painel do contato SAI da tela (decisão do João em 11/12/2026: «n precisa das meninas verem»; trocou a de 12/11, que as mantinha). Só visual, quem esconde é o modo (SECOES_EXTRA); nada é apagado no Chatwoot.
 * FICA DE FORA (outro PR, junto do servidor que marca de verdade na franquia): o ícone 📅 «Marcar consulta» e a gaveta dele.
 *
 * Cuidados: CSS sem barra invertida e só imagens `data:` embutidas; este bloco não cria observador nenhum (quem o chama é a passada do modo: o laço de 1 s e o ÚNICO MutationObserver do modo, que pede uma passada no quadro seguinte); nenhuma escrita no Chatwoot.
 */
const P = 'html[data-dd-wap][data-dd-wa]';
const D = `${P}[data-wap-escuro]`;
const LISTA = `${P} .conversations-list`;
const ROW = `${LISTA} .conversation`;
const BADGE = `${ROW} span.bg-n-teal-9`;
// a coluna da hora e da bolinha: filha direta do miolo da linha, com ou sem as classes top-4/top-8 (o Chatwoot troca conforme a linha)
const COL = `${ROW} > div.py-3 > div.absolute`;

const svg = (d: string, cor = '#54656f', w = 2) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${cor}' stroke-width='${w}' stroke-linecap='round' stroke-linejoin='round'>${d}</svg>`)}")`;
const ICO_CONVERSA = svg("<path d='M21 11.5a8.4 8.4 0 0 1-9 8.4 8.8 8.8 0 0 1-3.9-.9L3 20l1.1-4.4A8.4 8.4 0 1 1 21 11.5z'/><path d='M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01'/>", 'black', 1.6);
// o ⚡ como o ícone nativo do campo: Phosphor «lightning» (grade de 256), traço fino (16 em 256 = cerca de 1 px a 14 px)
const ICO_RAIO = `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 256 256' fill='none' stroke='black' stroke-width='16' stroke-linecap='round' stroke-linejoin='round'><polygon points='160 16 144 96 208 120 96 240 112 160 48 136 160 16'/></svg>`)}")`;
const ICO_SETA = svg("<path d='M12 5v14M6 13l6 6 6-6'/>", 'black', 2.2);

/** Os blocos que NÃO levam `!important`: os quadros da animação e a variável com a imagem embutida. */
const CRU = `
${P}{--dd-ap-ico:${ICO_CONVERSA};--dd-ap-raio:${ICO_RAIO};--dd-ap-seta:${ICO_SETA}}
@keyframes ddApEntra{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes ddApMsg{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@keyframes ddApMsgEsq{from{opacity:0;transform:translate(-14px,6px) scale(.96)}to{opacity:1;transform:none}}
@keyframes ddApMsgDir{from{opacity:0;transform:translate(14px,6px) scale(.96)}to{opacity:1;transform:none}}
@keyframes ddApPop{0%{opacity:0;transform:scale(0)}60%{opacity:1;transform:scale(1.2)}100%{opacity:1;transform:scale(1)}}
@keyframes ddApConta{0%{transform:scale(1)}35%{transform:scale(1.35)}100%{transform:scale(1)}}
@keyframes ddApPulso{0%{box-shadow:0 0 0 0 rgba(29,170,97,.5)}100%{box-shadow:0 0 0 9px rgba(29,170,97,0)}}
@keyframes ddApCab{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}
@keyframes ddApMenu{from{opacity:0;transform:translateY(-4px) scale(.97)}to{opacity:1;transform:none}}
@keyframes ddApModal{from{opacity:0;transform:scale(.94)}to{opacity:1;transform:none}}
@keyframes ddApPainel{from{opacity:0;transform:translateX(28px)}to{opacity:1;transform:none}}
@keyframes ddApToast{from{opacity:0;transform:translateY(14px) scale(.96)}to{opacity:1;transform:none}}
@keyframes ddApFlash{0%{background-color:var(--wa-out,#d9fdd3)}100%{background-color:transparent}}
@keyframes ddApFlutua{0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}
@keyframes ddApSobe{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
`.trim();

// a linha de cada conversa entra com 32 ms de atraso a mais que a anterior (as 14 primeiras)
const ATRASOS = Array.from({ length: 14 }, (_, i) => `${LISTA} > div > div:nth-child(${i + 1}) > .conversation{animation-delay:${i * 32}ms}`).join('\n');

/** Regras que levam `!important` (a aparência já usa `!important` por toda parte; aqui ele só garante que a prévia aprovada fique igual em produção). */
const REGRAS = `
/* ---------- fonte: texto pequeno e número alinhado (a família vem de --dd-wa-fonte, no chatwoot-aparencia-wa.ts) ---------- */
${P} body{-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;text-rendering:optimizeLegibility}
${ROW} h4.conversation--user{font-size:15.5px;font-weight:500;letter-spacing:-.011em;color:var(--wa-txt)}
${ROW} [data-wap-ult]{font-size:13.5px;letter-spacing:-.003em}
${ROW} [data-dd-esp],${BADGE}{font-variant-numeric:tabular-nums}
${P} [data-wap-cab] h1,${P} [data-wap-cab] h2,${P} [data-wap-cab] h3,${P} [data-wap-cab] h4{letter-spacing:-.012em}
${P} .conversation-panel{font-size:14.2px}

/* ---------- lista: entrada, passar o mouse, clicar ---------- */
${ROW}{transition:background-color .2s var(--dd-ap-suave),transform .18s var(--dd-ap-suave);animation:ddApEntra .42s var(--dd-ap-suave) backwards}
${ATRASOS}
${ROW}:hover{background-color:#f5f6f6}
${ROW}:active{transform:scale(.992)}
${ROW} > div.relative{align-self:center;margin-top:0;transition:transform .35s var(--dd-ap-mola)}
${ROW} > div.relative > span{margin-top:0;width:48px;height:48px}
${ROW} > div.relative > span > span{width:48px;height:48px}
${ROW}:hover > div.relative{transform:scale(1.06)}
/* marcador da Sofia: um tracinho curto no meio da borda da linha (a faixa roxa contínua era um box-shadow inset, trocado em chatwoot-aparencia-wa.ts). O modo esconde o ::before da linha (display:none), por isso o display:block */
${ROW}[data-dd-sofia]::before{content:"";display:block;position:absolute;left:0;top:50%;right:auto;bottom:auto;width:3px;height:24px;margin-top:-12px;border-radius:0 3px 3px 0;background:#7c3aed;opacity:.45;transition:opacity .25s;pointer-events:none}
${ROW}[data-dd-sofia]:hover::before{opacity:.8}
${ROW} > div.py-3 > div.leading-6[data-wap-ultia]::before{color:var(--wa-sub)}

/* ---------- contagem de não lidas (jeito do WhatsApp): hora e bolinha na primeira linha, bolinha de 20 px, hora verde ---------- */
/* a coluna sobe para a linha do nome (top:15px, gap:4px) no chatwoot-aparencia-wa.ts; aqui só se zera a margem de cima dos filhos (o modo põe 17 px e 6 px) */
${COL} > *{margin-top:0}
${ROW}:has(span.bg-n-teal-9) ${COL} [data-dd-esp],${ROW}:has(span.bg-n-teal-9) ${COL} .text-n-slate-10{color:#1daa61;font-weight:600}
${BADGE}{height:20px;min-width:20px;max-width:none;width:auto;padding:0 6px;border-radius:999px;display:inline-flex;align-items:center;justify-content:center;font-size:12px;font-weight:600;line-height:20px;color:#fff;background:#1daa61;margin-left:auto;animation:ddApPop .45s var(--dd-ap-mola) .22s backwards,ddApPulso 1.6s ease-out .75s 2}
${BADGE}[data-ap-conta]{animation:ddApConta .42s var(--dd-ap-mola),ddApPulso 1.4s ease-out .1s 1}
${ROW}:has(span.bg-n-teal-9) h4.conversation--user{font-weight:650;color:var(--wa-txt)}
${ROW}:has(span.bg-n-teal-9) [data-wap-ult]{color:var(--wa-txt)}

/* ---------- a linha «Todas» sozinha some; lista vazia orienta ---------- */
${P} [data-dd-filtros]:not(:has(a:not([data-dd-filtro-todas]))){display:none}
${P} [data-ap-vazio]{display:flex;flex-direction:column;align-items:center;gap:6px;padding:44px 24px;text-align:center;color:var(--wa-sub);font-size:14px;line-height:1.45;animation:ddApEntra .4s var(--dd-ap-suave) backwards}
${P} [data-ap-vazio]::before{content:"";width:44px;height:44px;background:#b7c2c9;-webkit-mask:var(--dd-ap-ico) center/contain no-repeat;mask:var(--dd-ap-ico) center/contain no-repeat;animation:ddApFlutua 3.6s ease-in-out infinite}
${P} [data-ap-vazio]{font-weight:600;color:var(--wa-txt)}
${P}[data-ap-lista-vazia] [data-ap-tela-vazia] > span:first-of-type{visibility:hidden}

/* ---------- tela sem conversa aberta: sem os atalhos de Mac ---------- */
${P} .flex.flex-col.items-center.justify-center.h-full > .flex.flex-col.gap-2.mt-9{display:none}
${P} [data-ap-tela-vazia] > img,${P} [data-ap-tela-vazia] > svg{animation:ddApFlutua 4.2s ease-in-out infinite}
${P} [data-ap-tela-vazia]{animation:ddApEntra .5s var(--dd-ap-suave) backwards}

/* ---------- conversa: balões entram pelo lado de quem fala ---------- */
${P} .conversation-panel > .message-bubble-container{animation:ddApMsg .36s var(--dd-ap-suave) backwards}
${P} .conversation-panel > .message-bubble-container.justify-start{animation-name:ddApMsgEsq;transform-origin:left bottom}
${P} .conversation-panel > .message-bubble-container.justify-end{animation-name:ddApMsgDir;transform-origin:right bottom}
${P} .conversation-panel > .message-bubble-container:nth-last-child(1){animation-delay:.15s}
${P} .conversation-panel > .message-bubble-container:nth-last-child(2){animation-delay:.11s}
${P} .conversation-panel > .message-bubble-container:nth-last-child(3){animation-delay:.07s}
${P} .conversation-panel > .message-bubble-container:nth-last-child(4){animation-delay:.035s}
${P} .conversation-panel{scrollbar-width:thin;scrollbar-color:transparent transparent}
${P} .conversation-panel:hover{scrollbar-color:rgba(11,20,26,.22) transparent}
${LISTA}{scrollbar-width:thin;scrollbar-color:transparent transparent}
${LISTA}:hover{scrollbar-color:rgba(11,20,26,.2) transparent}
/* troca de conversa: o topo desliza */
${P}[data-ap-troca] [data-wap-cab]{animation:ddApCab .38s var(--dd-ap-suave) backwards}

/* ---------- campo de mensagem: texto compacto, sem campo alto ---------- */
${P} .reply-box .ProseMirror p{margin:0}
${P} .reply-box .ProseMirror{line-height:1.45}
/* ---------- mensagem nova: a linha pisca em verde-claro (nos dois blocos da linha, para a entrada da lista não repetir) ---------- */
${ROW}[data-ap-nova] > div{animation:ddApFlash 1.8s ease-out}
/* ---------- balão reage ao mouse ---------- */
${P} .conversation-panel > .message-bubble-container > div{transition:transform .2s var(--dd-ap-suave)}
${P} .conversation-panel > .message-bubble-container:hover > div{transform:translateY(-1px)}
/* ---------- painel do contato: o bloco abre deslizando ---------- */
${P} .flex.flex-col.gap-3 > div > .text-sm > :not(button){animation:ddApEntra .3s var(--dd-ap-suave) backwards}
/* ---------- campo de mensagem: o brilho no foco NÃO entra (ficava torto, raio assimétrico; o João não gostou) ---------- */
${P} .reply-box__top{transition:background-color .25s}
${P} .reply-box button{transition:transform .18s var(--dd-ap-mola),background-color .2s,color .2s,opacity .2s}
${P} .reply-box button:hover:not(:disabled){transform:translateY(-1px)}
${P} .reply-box button:active:not(:disabled){transform:scale(.9)}

/* ---------- busca numa linha só ---------- */
${P} [data-wap-busca]{min-width:0}
${P} [data-wap-busca] > span{display:block;min-width:0;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
/* ---------- botões, abas e busca ---------- */
${P} .conversations-list-wrap a,${P} .conversations-list-wrap button{transition:background-color .2s,color .2s,transform .16s var(--dd-ap-mola),box-shadow .2s}
${P} .conversations-list-wrap a:active,${P} .conversations-list-wrap button:active{transform:scale(.94)}
${P} .conversations-list-wrap button:hover{transform:translateY(-1px)}
${P} [data-wap-cab] button,${P} [data-wap-cab] a{transition:background-color .2s,color .2s,transform .16s var(--dd-ap-mola)}
${P} [data-wap-cab] button:active,${P} [data-wap-cab] a:active{transform:scale(.93)}
${P} [data-dd-wa-reg-btn],${P} [data-dd-wa-amplo-btn]{transition:transform .25s var(--dd-ap-mola),box-shadow .25s}
${P} [data-dd-wa-reg-btn]:hover,${P} [data-dd-wa-amplo-btn]:hover{transform:scale(1.1);box-shadow:0 4px 14px rgba(11,20,26,.18)}
${P} [data-dd-wa-reg-btn]:active,${P} [data-dd-wa-amplo-btn]:active{transform:scale(.9)}
${P} aside a,${P} aside button{transition:transform .2s var(--dd-ap-mola),background-color .2s,color .2s}
${P} aside a:active,${P} aside button:active{transform:scale(.9)}
${P} aside a:hover svg,${P} aside a:hover [class*="i-"]{transform:scale(1.12)}
${P} aside a svg,${P} aside a [class*="i-"]{transition:transform .25s var(--dd-ap-mola)}

/* ---------- menus, janelas, painel do contato, avisos ---------- */
/* só os menus e janelas do Chatwoot: o menu «Etapa», o menu dos filtros e o modal da nota têm animação própria (entrada e saída) e ficam FORA desta regra */
${P} .v-popper__popper--shown .v-popper__wrapper,${P} [role="menu"]:not([data-fe-menu]):not([data-dd-wa-etapa] > .menu),${P} .dropdown-pane{animation:ddApMenu .16s var(--dd-ap-suave) backwards;transform-origin:top center}
${P} .modal-container,${P} [role="dialog"]:not(#dd-anc-modal) > div{animation:ddApModal .24s var(--dd-ap-mola) backwards}
${P} section > div.max-w-sm{animation:ddApPainel .32s var(--dd-ap-suave) backwards}
${P} .ui-notification-container > *,${P} [class*="snackbar"]{animation:ddApToast .3s var(--dd-ap-mola) backwards}

/* ---------- «Enviar por»: escolha simples. ○ antes do número, ● verde no número desta conversa; «oficial» miúdo depois do nome (o número de API já se chama «Não oficial · …») ---------- */
${P} body [data-dd-via][data-dd-via][role=group]{display:flex;align-items:center;gap:2px;flex-wrap:wrap;height:auto;min-height:0;padding:6px 12px 2px;margin:0;border:0;position:static;background:transparent;font-size:12px;color:var(--wa-sub);font-weight:500;justify-content:flex-start}
${P} body [data-dd-via][data-dd-via][hidden]{display:none}
${P} [data-dd-via] > button{display:inline-flex;align-items:center;gap:6px;height:28px;min-height:28px;margin:0;padding:0 10px 0 8px;border:0;border-radius:8px;background:transparent;color:var(--wa-sub);font-size:13px;font-weight:500;cursor:pointer;box-shadow:none;transition:background-color .18s,color .18s}
${P} [data-dd-via] > button:hover{background:var(--wa-cinza);color:var(--wa-txt)}
${P} [data-dd-via] > button::before{content:"";order:-1;flex:0 0 auto;width:14px;height:14px;box-sizing:border-box;border-radius:999px;border:2px solid #aebac1;background:var(--wa-in);transition:border-color .2s,box-shadow .2s}
${P} [data-dd-via] > button[aria-pressed="true"]{background:transparent;color:var(--wa-txt);font-weight:600}
${P} [data-dd-via] > button[aria-pressed="true"]::before{border-color:#00a884;box-shadow:inset 0 0 0 2px var(--wa-in),inset 0 0 0 7px #00a884}
${P} [data-dd-via] > button[aria-pressed="true"]::after{content:none}
${P} [data-dd-via] > button[data-ap-via]::after{content:attr(data-ap-via);order:5;margin:0;font-size:11.5px;font-weight:400;color:var(--wa-sub);background:none;padding:0;opacity:1}
${P} [data-dd-via] > button[data-ap-via][aria-pressed="true"]::after{content:attr(data-ap-via)}

/* cartão do anúncio, versão escolhida pelo João (Etiqueta): uma linha, foto redonda pequena + selo «Anúncio» + título; o cartão inteiro abre o anúncio */
${P} [data-testid="whatsapp-referral"]{width:auto!important;max-width:360px!important;padding:4px 14px 4px 4px!important;border:0!important;border-radius:999px!important;background:var(--wa-in,#fff)!important;box-shadow:0 1px .5px rgba(11,20,26,.13)!important;overflow:hidden!important}
${P} [data-testid="whatsapp-referral"] > a{display:flex!important;align-items:center!important;gap:8px!important;padding:0!important;border:0!important;border-radius:999px!important;background:transparent!important}
${P} [data-testid="whatsapp-referral"] > a:hover p.font-medium{text-decoration:underline!important}
${P} [data-testid="whatsapp-referral"] > a > div.aspect-video{flex:0 0 30px!important;width:30px!important;height:30px!important;aspect-ratio:auto!important;border-radius:999px!important}
${P} [data-testid="whatsapp-referral"] > a > div.aspect-video > div{display:none!important}
${P} [data-testid="whatsapp-referral"] > a > div.p-3{flex:1 1 auto!important;min-width:0!important;display:flex!important;align-items:center!important;gap:6px!important;padding:0!important}
${P} [data-testid="whatsapp-referral"] > a > div.p-3 > div{flex:0 0 auto!important;gap:4px!important;padding:2px 8px 2px 6px!important;border-radius:999px!important;background:#e7f0ff!important;color:#1557c0!important;font-size:11.5px!important;font-weight:600!important;letter-spacing:.02em!important}
${P} [data-testid="whatsapp-referral"] > a > div.p-3 > div::before{content:""!important;width:12px!important;height:12px!important;background:url("data:image/svg+xml,%3Csvg%20class%3D%22lucide%20lucide-megaphone%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%231557c0%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%20%3Cpath%20d%3D%22M11%206a13%2013%200%200%200%208.4-2.8A1%201%200%200%201%2021%204v12a1%201%200%200%201-1.6.8A13%2013%200%200%200%2011%2014H5a2%202%200%200%201-2-2V8a2%202%200%200%201%202-2z%22%20%2F%3E%20%3Cpath%20d%3D%22M6%2014a12%2012%200%200%200%202.4%207.2%202%202%200%200%200%203.2-2.4A8%208%200%200%201%2010%2014%22%20%2F%3E%20%3Cpath%20d%3D%22M8%206v8%22%20%2F%3E%20%3C%2Fsvg%3E") center/12px no-repeat!important}
${P} [data-testid="whatsapp-referral"] > a > div.p-3 > div .i-lucide-external-link{display:none!important}
${P} [data-testid="whatsapp-referral"] > a > div.p-3 > p.font-medium{margin:0!important;min-width:0!important;font-size:13.5px!important;font-weight:600!important;line-height:18px!important;color:var(--wa-txt,#111b21)!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important}
${P} [data-testid="whatsapp-referral"] > a > div.p-3 > p.line-clamp-3{display:none!important}
${D} [data-testid="whatsapp-referral"] > a > div.p-3 > div{background:#16243d!important;color:#9ec1ff!important}
/* o #app vence as regras da aparência (.relative.flex.items-start.active) sem repetir atributo. lista de conversas, versão escolhida pelo João (Barra verde): sem o traço sob o texto, linha clarinha de ponta a ponta, conversa aberta com fundo verde-claro e barra verde à esquerda */
${P} #app .conversations-list .conversation > .border-line{border-bottom-color:transparent!important}
${P} #app .conversations-list .conversation{isolation:isolate!important;box-shadow:inset 0 -1px 0 #f0f2f5!important}
${P} #app .conversations-list .conversation:hover{background:#f7f8f9!important}
${P} #app .conversations-list .conversation.active{background:#f0faf7!important}
${P} #app .conversations-list .conversation.active::before{content:""!important;display:block!important;position:absolute!important;inset:12px auto 12px 0!important;width:3px!important;height:auto!important;border-radius:0 3px 3px 0!important;background:#00a884!important;pointer-events:none!important}
${D} #app .conversations-list .conversation{box-shadow:inset 0 -1px 0 #222d34!important}
${D} #app .conversations-list .conversation:hover{background:#202c33!important}
${D} #app .conversations-list .conversation.active{background:#1f2c34!important}

/* a linha crua «número@s.whatsapp.net» (identificador do contato da API não oficial) não aparece; o telefone formatado continua */
${P} #app [data-ap-perfil] [data-ap-id]{display:none!important}

/* ---------- painel do contato no jeito do WhatsApp (computador; no celular a tela «Dados do contato» já tem desenho próprio) ---------- */
@media (min-width:768px){
${P} [data-ap-painel]{--ap-fundo:#f7f8fa;--ap-cartao:#fff;--ap-borda:#e9edef;--ap-txt:#111b21;--ap-sub:#667781;background:var(--ap-fundo)}
${D} [data-ap-painel]{--ap-fundo:#111b21;--ap-cartao:#202c33;--ap-borda:#2a3942;--ap-txt:#e9edef;--ap-sub:#8696a0}
${P} [data-ap-perfil]{background:var(--ap-cartao);padding:22px 16px 18px;margin-bottom:8px;box-shadow:0 1px 2px rgba(11,20,26,.06)}
${P} [data-ap-perfil] > .flex.flex-col{align-items:center;text-align:center;gap:12px}
${P} [data-ap-perfil] > .flex.flex-col > .flex.flex-row{justify-content:center;width:100%}
${P} [data-ap-perfil] [class*="group/avatar"],${P} [data-ap-perfil] [class*="group/avatar"] > span{width:88px;height:88px;border-radius:999px;font-size:30px;outline:0;animation:ddApPop .45s var(--dd-ap-mola) backwards}
${P} [data-ap-perfil] .flex.flex-col.items-start{align-items:center}
${P} [data-ap-perfil] .flex.items-center.w-full.min-w-0{justify-content:center}
${P} [data-ap-perfil] h3{font-size:19px;font-weight:500;color:var(--ap-txt);letter-spacing:-.01em}
${P} [data-ap-perfil] [class*="group/row"]:not([data-dd-wa-extra]){display:flex;justify-content:center;margin-left:0;margin-right:0;height:auto;color:var(--ap-sub)}
${P} #app [data-ap-perfil] [class*="group/row"] > a, ${P} #app [data-ap-perfil] [class*="group/row"] > div{justify-content:center;gap:6px}
${P} #app [data-ap-perfil] [class*="group/row"] button:has(> .i-lucide-pencil){display:none}
${P} #app [data-ap-perfil] [class*="group/row"] button:has(> .i-lucide-clipboard){margin:0;width:20px;height:20px;opacity:.55;transition:opacity .15s}
${P} #app [data-ap-perfil] [class*="group/row"] button:has(> .i-lucide-clipboard):hover{opacity:1}
${P} #app [data-ap-perfil] span[data-ap-tel]{font-size:0;line-height:0;height:auto;display:inline-flex;align-items:center}
${P} #app [data-ap-perfil] span[data-ap-tel]::after{content:attr(data-ap-tel);font-size:14.5px;line-height:20px;letter-spacing:.01em;color:var(--ap-sub)}
${P} #app [data-ap-perfil] a[href^="tel:"]{align-items:center;height:22px}
${P} #app [data-ap-perfil] a[href^="tel:"] > svg{width:14px;height:14px;flex:0 0 14px}
${P} #app [data-ap-perfil] [class*="group/name"] + div{opacity:.55;transition:opacity .15s}
${P} #app [data-ap-perfil] [class*="group/name"] + div:hover{opacity:1}
/* a fileira cabe SEMPRE na largura do painel (280 a 480 px) com 4, 5 ou 6 botões: colunas iguais que encolhem juntas (no máximo 72 px cada), sem sair da borda nem rolar de lado */
${P} [data-ap-acoes]{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,72px);justify-content:center;gap:8px;margin-top:14px;width:100%;max-width:100%;min-width:0;box-sizing:border-box}
${P} [data-ap-acoes] > span:not(:has(.i-ph-trash)){display:contents}
${P} [data-ap-acoes] > :has(> button > .i-ph-trash){display:none}
${P} [data-ap-acoes] button{display:inline-flex;flex-direction:column;justify-content:center;align-items:center;gap:6px;width:100%;min-width:0;max-width:100%;overflow:hidden;box-sizing:border-box;height:60px;padding:0;border-radius:14px;background:var(--ap-cartao);border:1px solid var(--ap-borda);outline:0;color:#008069;font-size:11.5px;font-weight:500;line-height:1;box-shadow:none;transition:background-color .18s,border-color .18s,transform .16s var(--dd-ap-mola)}
/* os botões «Tarefas» e «Pesquisar» que o modo põe nesta fileira no celular ficam escondidos no computador (a regra de display acima não pode trazê-los de volta como quadrados em branco) */
${P} [data-ap-acoes] button[data-wap-bt]{display:none!important}
${P} [data-ap-acoes] button:hover{background:var(--wa-cinza);border-color:#d1d7db;transform:translateY(-2px)}
${P} [data-ap-acoes] button:active{transform:scale(.93)}
${P} [data-ap-acoes] button > [class*="i-ph-"]{width:19px;height:19px;flex:0 0 19px}
${P} [data-ap-acoes] button::after{display:block;max-width:100%;box-sizing:border-box;padding:0 2px;font-size:10.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
${P} [data-ap-acoes] button:has(> .i-ph-chat-circle-dots)::after{content:"Conversa"}
${P} [data-ap-acoes] button:has(> .i-ph-pencil-simple)::after{content:"Editar"}
${P} [data-ap-acoes] button:has(> .i-ph-arrows-merge)::after{content:"Mesclar"}
${P} [data-ap-acoes] button[data-dd-wa-ligar]{font-size:0;color:#008069}
${P} [data-ap-acoes] button[data-dd-wa-ligar]::before{content:"📞";font-size:17px;line-height:1}
${P} [data-ap-acoes] button[data-dd-wa-ligar]::after{content:"Ligar";font-size:10.5px}
${P} [data-ap-painel] [data-wap-midia]{border:0;border-radius:12px;margin:0 10px 8px;width:auto;max-width:calc(100% - 20px);box-shadow:0 1px 2px rgba(11,20,26,.06)}
${P} [data-ap-painel] .list-group > .flex.flex-col > div > .text-sm > button{background:var(--ap-cartao);outline:0;border-radius:12px;padding:12px 14px;box-shadow:0 1px 2px rgba(11,20,26,.06);transition:background-color .15s}
${P} [data-ap-painel] .list-group > .flex.flex-col > div > .text-sm > button:hover{background:var(--wa-cinza)}
${P} [data-ap-painel] .list-group > .flex.flex-col > div > .text-sm:has(> div) > button{border-radius:12px 12px 0 0;box-shadow:none}
${P} [data-ap-painel] .list-group > .flex.flex-col > div > .text-sm > div{background:var(--ap-cartao);outline:0;border:0;border-radius:0 0 12px 12px;box-shadow:0 1px 2px rgba(11,20,26,.06)}
${P} [data-ap-painel] .list-group > .flex.flex-col > div > .text-sm > button h5{font-size:14.5px;font-weight:500;color:var(--ap-txt)}
/* o painel vira uma coluna: cabeçalho, perfil, agente e etiquetas (logo abaixo do perfil), mídia e o resto; sem rolagem para o lado */
${P} [data-ap-painel]{display:flex;flex-direction:column;overflow-x:hidden;box-sizing:border-box}
${P} [data-ap-painel] > *,${P} [data-ap-painel] .list-group > .flex.flex-col > *{box-sizing:border-box;min-width:0;max-width:100%}
${P} [data-ap-painel] > *{order:4}
${P} [data-ap-painel] > :first-child{order:0}
${P} [data-ap-painel] > [data-ap-perfil]{order:1}
${P} [data-ap-painel] > [data-wap-midia]{order:3}
${P} [data-ap-painel] .list-group,${P} [data-ap-painel] .list-group > .flex.flex-col{display:contents}
${P} [data-ap-painel] .list-group > .flex.flex-col > *{order:4;margin:0 10px 8px;width:auto;max-width:calc(100% - 20px)}
${P} [data-ap-painel] .list-group > .flex.flex-col > .conversation--actions{order:2}
${P} [data-ap-painel] .conversation--actions > .text-sm:has(> div) > button{display:none}
${P} [data-ap-painel] .conversation--actions > .text-sm > div{border-radius:12px;padding:12px 14px 6px}
${P} [data-ap-painel] .conversation--actions span.text-sm.font-medium{font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--ap-sub)}
${P} [data-ap-painel] .conversation--actions .items-center.flex.justify-between button{color:#008069;font-weight:600}
${P} [data-ap-painel] .conversation--actions .relative.w-full.mb-2 > button{height:38px;border-radius:10px;background:var(--ap-fundo);border:1px solid var(--ap-borda);outline:0;transition:border-color .15s,background-color .15s}
${P} [data-ap-painel] .conversation--actions .relative.w-full.mb-2 > button:hover{border-color:#00a884;background:var(--ap-cartao)}
}
/* ---------- etiquetas: pílula clara na cor da etiqueta, nome legível, × só no passar do mouse, «+ Etiqueta» tracejado no fim ---------- */
${P} .sidebar-labels-wrap .label-wrap{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
${P} .sidebar-labels-wrap .label{display:inline-flex;align-items:center;gap:6px;height:26px;margin:0;padding:0 11px;border:0;border-radius:999px;background:color-mix(in srgb,var(--dd-ap-cor,#8696a0) 13%,var(--ap-cartao,#fff));color:color-mix(in srgb,var(--dd-ap-cor,#8696a0) 62%,var(--ap-txt,#111b21));font-size:12.5px;font-weight:500;line-height:1;box-shadow:none;transition:background-color .15s}
${P} .sidebar-labels-wrap .label:hover{background:color-mix(in srgb,var(--dd-ap-cor,#8696a0) 20%,var(--ap-cartao,#fff))}
${P} .sidebar-labels-wrap .label-color-dot{width:7px;height:7px;border-radius:50%;margin:0}
${P} .sidebar-labels-wrap .label > span[data-ap-rot]{font-size:0;overflow:visible}
${P} .sidebar-labels-wrap .label > span[data-ap-rot]::after{content:attr(data-ap-rot);font-size:12.5px}
${P} .sidebar-labels-wrap .label-close--button{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;margin:0;padding:0;border-radius:50%;opacity:.5;transition:opacity .15s,width .15s}
${P} .sidebar-labels-wrap .label-close--button:hover{opacity:1;background:rgba(11,20,26,.08)}
${P} .sidebar-labels-wrap .label-close--button svg{width:10px;height:10px}
${P} .sidebar-labels-wrap .label-wrap > button{order:99;height:26px;margin:0;padding:0 11px;gap:4px;border-radius:999px;background:transparent;outline:0;border:1px dashed #c4cdd2;color:var(--ap-sub,#54656f);font-size:0}
${P} .sidebar-labels-wrap .label-wrap > button:hover{border-color:#00a884;color:#008069;background:var(--wa-cinza)}
${P} .sidebar-labels-wrap .label-wrap > button > .i-lucide-plus{width:13px;height:13px}
${P} .sidebar-labels-wrap .label-wrap > button::after{content:"Etiqueta";font-size:12.5px;font-weight:500}
@media (hover:hover){
${P} .sidebar-labels-wrap .label .label-close--button{width:0;opacity:0;overflow:hidden}
${P} .sidebar-labels-wrap .label:hover .label-close--button{width:14px;opacity:.6}
}

/* ---------- hora encostada à direita no balão; a avaliação da Sofia (👍/👎, só no hover) vai para a esquerda e não divide mais o espaço da hora ---------- */
${P} #app .conversation-panel .message-bubble-container [data-bubble-name]:not([data-bubble-name=audio]) > [data-dd-aval]{order:5;margin-left:0;margin-right:auto}
${P} #app .conversation-panel .message-bubble-container [data-bubble-name]:not([data-bubble-name=audio]) > div.text-xs{order:6;margin-left:auto}
/* ---------- risquinhos de entregue/lido mais grossos (as cores seguem as da produção) ---------- */
${P} #app .conversation-panel .message-bubble-container .i-lucide-check-check{width:18px!important;height:12px!important;-webkit-mask:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2018%2012%22%20fill%3D%22none%22%20stroke%3D%22%23000%22%20stroke-width%3D%221.9%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22M1.6%206.6l3.2%203.2%206.6-7.4%22%2F%3E%3Cpath%20d%3D%22M8.4%209.4l.4.4%206.6-7.4%22%2F%3E%3C%2Fsvg%3E") center/contain no-repeat!important;mask:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2018%2012%22%20fill%3D%22none%22%20stroke%3D%22%23000%22%20stroke-width%3D%221.9%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22M1.6%206.6l3.2%203.2%206.6-7.4%22%2F%3E%3Cpath%20d%3D%22M8.4%209.4l.4.4%206.6-7.4%22%2F%3E%3C%2Fsvg%3E") center/contain no-repeat!important}
${P} #app .conversation-panel .message-bubble-container .i-lucide-check{width:14px!important;height:12px!important;-webkit-mask:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2014%2012%22%20fill%3D%22none%22%20stroke%3D%22%23000%22%20stroke-width%3D%221.9%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22M2.2%206.6l3.2%203.2%206.6-7.4%22%2F%3E%3C%2Fsvg%3E") center/contain no-repeat!important;mask:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2014%2012%22%20fill%3D%22none%22%20stroke%3D%22%23000%22%20stroke-width%3D%221.9%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%3E%3Cpath%20d%3D%22M2.2%206.6l3.2%203.2%206.6-7.4%22%2F%3E%3C%2Fsvg%3E") center/contain no-repeat!important}
/* ---------- áudio como no WhatsApp Web: barras do próprio áudio, a parte tocada em verde (o desenho vem do JS, só no arquivo que já está na conversa) ---------- */
${P} #app [data-bubble-name=audio] .skip-context-menu > div > .flex-1[data-ap-onda]{position:relative;padding:0 2px 0 0}
${P} #app [data-bubble-name=audio] .flex-1[data-ap-onda]::before{content:"";position:absolute;left:6px;right:8px;top:50%;height:26px;margin-top:-13px;pointer-events:none;background:linear-gradient(90deg,#00a884 var(--dd-ap-p,0%),#aeb9bf var(--dd-ap-p,0%));-webkit-mask:var(--dd-ap-onda) center/100% 100% no-repeat;mask:var(--dd-ap-onda) center/100% 100% no-repeat}
${P} #app [data-bubble-name=audio] .flex-1[data-ap-onda] input[type=range]{position:relative;z-index:1;background:none;outline:none}
${P} #app [data-bubble-name=audio] .flex-1[data-ap-onda] input[type=range]::-webkit-slider-thumb{width:13px;height:13px;margin-top:6.5px;border-radius:50%;background:#00a884;box-shadow:0 0 0 2px var(--wa-in,#fff)}
/* nome de quem escreveu DENTRO do balão, 1ª linha, só no 1º balão da sequência (como num grupo do WhatsApp). flex:0 0 auto + width:100% (e não flex:0 0 100%): no balão de MÍDIA, que é coluna com wrap, o 100% do flex virava ALTURA e o nome virava uma coluna ao lado da foto */
${P} #app [data-dd-rotulo]::before{content:none!important;display:none!important}
${P} #app [data-ap-autor]::before{order:-1!important;flex:0 0 auto!important;width:100%!important;max-width:100%!important;box-sizing:border-box!important;display:flex!important;align-items:center!important;gap:5px!important;margin:0 0 3px!important;font-size:12.5px!important;font-weight:600!important;line-height:16px!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important}
${P} #app [data-ap-autor="sofia"]::before{content:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2213%22%20height%3D%2213%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%237c3aed%22%20stroke-width%3D%222.2%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Cpath%20d%3D%22M11.017%202.814a1%201%200%200%201%201.966%200l1.051%205.558a2%202%200%200%200%201.594%201.594l5.558%201.051a1%201%200%200%201%200%201.966l-5.558%201.051a2%202%200%200%200-1.594%201.594l-1.051%205.558a1%201%200%200%201-1.966%200l-1.051-5.558a2%202%200%200%200-1.594-1.594l-5.558-1.051a1%201%200%200%201%200-1.966l5.558-1.051a2%202%200%200%200%201.594-1.594z%22%20%2F%3E%3Cpath%20d%3D%22M20%202v4%22%20%2F%3E%3Cpath%20d%3D%22M22%204h-4%22%20%2F%3E%3Ccircle%20cx%3D%224%22%20cy%3D%2220%22%20r%3D%222%22%20%2F%3E%3C%2Fsvg%3E") " Sofia"!important;color:#7c3aed!important}
${P} #app [data-ap-autor="robo"]::before{content:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2213%22%20height%3D%2213%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23667781%22%20stroke-width%3D%222.2%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Cpath%20d%3D%22M12%208V4H8%22%20%2F%3E%3Crect%20width%3D%2216%22%20height%3D%2212%22%20x%3D%224%22%20y%3D%228%22%20rx%3D%222%22%20%2F%3E%3Cpath%20d%3D%22M2%2014h2%22%20%2F%3E%3Cpath%20d%3D%22M20%2014h2%22%20%2F%3E%3Cpath%20d%3D%22M15%2013v2%22%20%2F%3E%3Cpath%20d%3D%22M9%2013v2%22%20%2F%3E%3C%2Fsvg%3E") " Robô · modelo automático"!important;color:#667781!important}
${P} #app [data-ap-autor="auto"]::before{content:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2213%22%20height%3D%2213%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23667781%22%20stroke-width%3D%222.2%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Cpath%20d%3D%22M12%208V4H8%22%20%2F%3E%3Crect%20width%3D%2216%22%20height%3D%2212%22%20x%3D%224%22%20y%3D%228%22%20rx%3D%222%22%20%2F%3E%3Cpath%20d%3D%22M2%2014h2%22%20%2F%3E%3Cpath%20d%3D%22M20%2014h2%22%20%2F%3E%3Cpath%20d%3D%22M15%2013v2%22%20%2F%3E%3Cpath%20d%3D%22M9%2013v2%22%20%2F%3E%3C%2Fsvg%3E") " Robô · mensagem automática"!important;color:#667781!important}
${P} #app [data-ap-autor="gente"]::before{content:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2213%22%20height%3D%2213%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%231f7a55%22%20stroke-width%3D%222.2%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Ccircle%20cx%3D%2212%22%20cy%3D%228%22%20r%3D%225%22%20%2F%3E%3Cpath%20d%3D%22M20%2021a8%208%200%200%200-16%200%22%20%2F%3E%3C%2Fsvg%3E") " " attr(data-ap-nome)!important;color:#1f7a55!important}
/* ---------- ajudas: ⚡ respostas rápidas (no campo), próxima não lida (na lista) ---------- */
${P} [data-ap-resp]{position:relative;transition:color .18s,background-color .18s,transform .18s var(--dd-ap-mola)}
/* uns 10 px de folga entre a fila de ícones (😊 📎 ⚡ 📅) e o texto digitado */
${P} .reply-box__top .ProseMirror{padding-left:10px}
${P} [data-ap-resp]::before{content:"";width:14px;height:14px;background:currentColor;-webkit-mask:var(--dd-ap-raio) center/contain no-repeat;mask:var(--dd-ap-raio) center/contain no-repeat}
/* o seletor é forte de propósito: o campo em grade (chatwoot-aparencia-wa.ts) põe display:flex em todo filho da .left-wrap */
${P} .reply-box:has(.reply-box__top .cursor-not-allowed) .left-wrap > [data-ap-resp][data-ap-resp]{display:none}
${P} [data-ap-prox]{position:absolute;right:16px;bottom:16px;z-index:20;width:42px;height:42px;border-radius:999px;border:0;padding:0;display:flex;align-items:center;justify-content:center;background:var(--wa-in);color:var(--wa-ic);cursor:pointer;box-shadow:0 2px 8px rgba(11,20,26,.18);transition:transform .2s var(--dd-ap-mola),box-shadow .2s,color .2s;animation:ddApSobe .35s backwards}
${P} [data-ap-prox]::before{content:"";width:22px;height:22px;background:currentColor;-webkit-mask:var(--dd-ap-seta) center/contain no-repeat;mask:var(--dd-ap-seta) center/contain no-repeat}
${P} [data-ap-prox]:hover{color:#00a884;transform:translateY(-2px);box-shadow:0 6px 16px rgba(11,20,26,.2)}
${P} [data-ap-prox]:active{transform:scale(.9)}
${P} [data-ap-prox][hidden]{display:none}
${P} [data-ap-prox] b{position:absolute;top:-4px;right:-4px;min-width:20px;height:20px;padding:0 5px;border-radius:999px;background:#1daa61;color:#fff;font:600 11.5px/20px var(--dd-wa-fonte);text-align:center;box-shadow:0 0 0 2px var(--wa-in)}
${P} [data-ap-lista]{position:fixed;z-index:9999;width:360px;max-width:calc(100vw - 16px);max-height:min(56vh,460px);display:flex;flex-direction:column;background:var(--wa-in);color:var(--wa-txt);border-radius:14px;box-shadow:0 12px 32px rgba(11,20,26,.2);overflow:hidden;animation:ddApSobe .18s var(--dd-ap-suave);font:400 14px/1.4 var(--dd-wa-fonte)}
${P} [data-ap-lista] input{flex:0 0 auto;box-sizing:border-box;display:block;width:auto;min-height:38px;height:38px;margin:12px 12px 6px;border-radius:999px;border:0;background:var(--wa-cinza);padding:0 16px;font:400 14px/38px var(--dd-wa-fonte);color:var(--wa-txt);outline:none;box-shadow:none}
${P} [data-ap-lista] input:focus-visible{box-shadow:0 0 0 2px rgba(0,168,132,.3)}
${P} [data-ap-lista] ul{flex:1 1 auto;min-height:0;list-style:none;margin:0;padding:2px 0 8px;overflow-y:auto;scrollbar-width:thin;scrollbar-color:rgba(11,20,26,.2) transparent}
${P} [data-ap-lista] li button{display:block;width:100%;min-height:44px;text-align:left;border:0;background:none;padding:10px 18px;border-radius:0;cursor:pointer;color:var(--wa-txt);transition:background-color .12s}
${P} [data-ap-lista] li button:hover,${P} [data-ap-lista] li button:focus-visible{background:var(--wa-cinza);outline:none}
${P} [data-ap-lista] li b{display:block;font-size:14px;color:var(--wa-txt);font-weight:600;margin-bottom:2px}
${P} [data-ap-lista] li span{display:block;font-size:13px;color:var(--wa-sub);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
${P} [data-ap-lista] li[data-ap-nada]{padding:14px 16px;color:var(--wa-sub)}

@media (max-width:720px){
${ROW} > div.relative > span,${ROW} > div.relative > span > span{width:46px;height:46px}
${P} .reply-box .left-wrap > [data-ap-resp][data-ap-resp][data-ap-resp]{display:none}
}
@media (prefers-reduced-motion: reduce){
${P} *,${P} *::before,${P} *::after{animation-duration:.01ms;animation-iteration-count:1;animation-delay:0s;transition-duration:.01ms}
}
`.trim();

/** Põe `!important` em toda declaração (menos nos quadros da animação, que ficam no bloco CRU). */
const comImportant = (css: string): string =>
  css.replace(/\{([^{}]*)\}/g, (_m, corpo: string) => '{' + corpo.split(';').map((d) => {
    const t = d.trim();
    if (!t || !t.includes(':') || /!important$/.test(t)) return d;
    return d.replace(/\s*$/, '') + '!important';
  }).join(';') + '}');

// as variáveis de tempo e de mola entram junto, no mesmo escopo
const VARS = `${P}{--dd-ap-suave:cubic-bezier(.22,.8,.24,1);--dd-ap-mola:cubic-bezier(.34,1.56,.64,1)}`;

export const CSS_APERFEICOAR = `${CRU}\n${VARS}\n${comImportant(REGRAS)}`;

/**
 * Funções puras das ajudas (testadas com `new Function`; no navegador entram no MESMO bloco do modo):
 *  - limparNome / primeiroNome: o nome do contato sem a data que o Kommo põe no fim («Fulana 10/12») e só o primeiro nome, com a inicial maiúscula;
 *  - preencherVariaveis(texto, paciente, agente): troca {{contact.first_name}}, {{contact.name}}, {{contact.last_name}}, {{contact.phone_number}}, {{agent.first_name}}
 *    e {{agent.name}}; variável desconhecida fica como está;
 *  - rotuloResposta(r): o atalho («saudacao-inicial») vira «Saudacao inicial»; sem atalho usa o começo do texto;
 *  - filtrarRespostas(lista, consulta): procura no atalho e no texto, sem caixa, até 60;
 *  - listaDeRespostas(dado): aceita a lista pura ou { payload: [...] }; o resto vira lista vazia;
 *  - contarNaoLidas / proximaNaoLida: quantas linhas têm bolinha (fora a aberta) e qual vem primeiro.
 */
export const LOGICA_APERFEICOAR_JS = String.raw`
  function limparNome(s){ return String(s == null ? '' : s).replace(/\s+\d{1,2}\/\d{1,2}(\/\d{2,4})?\s*$/, '').replace(/^\s+|\s+$/g, ''); }
  function primeiroNome(s){ var n = limparNome(s).split(/\s+/)[0] || ''; return n ? n.charAt(0).toUpperCase() + n.slice(1).toLowerCase() : ''; }
  function preencherVariaveis(texto, p, a){
    p = p || {}; a = a || {};
    var nome = limparNome(p.nome), ag = String(a.name || '');
    return String(texto == null ? '' : texto)
      .replace(/\{\{\s*contact\.first_name\s*\}\}/gi, function(){ return primeiroNome(p.nome); })
      .replace(/\{\{\s*contact\.last_name\s*\}\}/gi, function(){ return nome.split(/\s+/).slice(1).join(' '); })
      .replace(/\{\{\s*contact\.name\s*\}\}/gi, function(){ return nome; })
      .replace(/\{\{\s*contact\.phone(_number)?\s*\}\}/gi, function(){ return String(p.tel || ''); })
      .replace(/\{\{\s*agent\.first_name\s*\}\}/gi, function(){ return ag.split(/\s+/)[0] || ''; })
      .replace(/\{\{\s*agent\.name\s*\}\}/gi, function(){ return ag; });
  }
  function rotuloResposta(r){
    var s = String((r && r.short_code) || '').replace(/[-_]+/g, ' ').replace(/^\s+|\s+$/g, '');
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : String((r && r.content) || '').slice(0, 24);
  }
  function filtrarRespostas(lista, consulta){
    var q = String(consulta == null ? '' : consulta).replace(/^\s+|\s+$/g, '').toLowerCase(), out = [], l = lista || [];
    for (var i = 0; i < l.length && out.length < 60; i++) {
      var r = l[i]; if (!r) continue;
      if (!q || (String(r.short_code || '') + ' ' + String(r.content || '')).toLowerCase().indexOf(q) >= 0) out.push(r);
    }
    return out;
  }
  function listaDeRespostas(d){
    if (Array.isArray(d)) return d;
    return d && Array.isArray(d.payload) ? d.payload : [];
  }
  // linhas: [{ ativa, naoLida }] na ordem da tela
  function contarNaoLidas(linhas){ var n = 0, l = linhas || []; for (var i = 0; i < l.length; i++) if (l[i] && !l[i].ativa && l[i].naoLida) n++; return n; }
  function proximaNaoLida(linhas){ var l = linhas || []; for (var i = 0; i < l.length; i++) if (l[i] && !l[i].ativa && l[i].naoLida) return i; return -1; }
  // o que vai depois do nome no «Enviar por»: o rótulo vem do TIPO do número (o do canal da caixa), nunca de outra caixa com o mesmo final de 4 dígitos.
  // Caixa de WhatsApp oficial = «oficial»; o número de canal API já se chama «Não oficial · 1234» no nome: nada se repete. (Antes, qualquer caixa API com o mesmo final fazia a OFICIAL virar «não oficial».)
  function rotuloVia(tipo){
    return tipo === 'clinica' || tipo === 'anuncios' ? 'oficial' : '';
  }
  // nome legível da etiqueta (só na tela; a etiqueta continua igual no sistema): «sofia-atendendo» vira «Sofia atendendo», «anuncio» vira «Anúncio»
  var NOMES_ETIQ = { 'anuncio': 'Anúncio', 'sofia-atendendo': 'Sofia atendendo' };
  var PALAVRAS_ETIQ = { nao: 'não', anuncio: 'anúncio', sessao: 'sessão', avaliacao: 'avaliação', reavaliacao: 'reavaliação', remarcacao: 'remarcação', atencao: 'atenção', clinica: 'clínica', medico: 'médico', pos: 'pós' };
  function rotuloEtiqueta(t){
    t = String(t == null ? '' : t).replace(/^\s+|\s+$/g, '');
    if (NOMES_ETIQ.hasOwnProperty(t)) return NOMES_ETIQ[t];
    var r = t.split(/[-_\s]+/).filter(Boolean).map(function(w){ var k = w.toLowerCase(); return PALAVRAS_ETIQ.hasOwnProperty(k) ? PALAVRAS_ETIQ[k] : w; }).join(' ');
    return r.charAt(0).toUpperCase() + r.slice(1);
  }
  // telefone legível (só na tela): +5594900005555 vira +55 94 90000-5555; número fora do padrão do Brasil não muda
  // o identificador cru do WhatsApp (dígitos@s.whatsapp.net, @c.us ou @lid): só ele some da tela; qualquer outro identificador fica
  function ehIdWhats(t){ return /^\d{5,}(?::\d+)?@(s\.whatsapp\.net|c\.us|lid)$/i.test(String(t == null ? '' : t).trim()); }
  function telBonito(t){
    var d = String(t == null ? '' : t).replace(/\D/g, ''), m = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(d);
    return m ? '+55 ' + m[1] + ' ' + m[2] + '-' + m[3] : '';
  }
  // onda do áudio: 120 volumes (0 a 1) tirados do canal do áudio (só leitura); sem o áudio, uma onda falsa e ESTÁVEL feita do endereço (a mesma a cada vez)
  var ONDA_PASSO = 5.5, ONDA_ALTA = 26, ONDA_PICOS = 120;
  function picosDoCanal(ch){
    var n = ch && ch.length ? ch.length : 0, passo = Math.max(1, Math.floor(n / ONDA_PICOS)), out = [], i, j, max = 0;
    for (i = 0; i < ONDA_PICOS; i++) {
      var ini = i * passo, fim = Math.min(n, ini + passo), soma = 0, q = 0;
      for (j = ini; j < fim; j += 8) { soma += ch[j] * ch[j]; q++; }
      var v = Math.sqrt(soma / Math.max(1, q)); out.push(v); if (v > max) max = v;
    }
    if (!max) max = 1;
    return out.map(function(v){ return v / max; });
  }
  function picosFalsos(src){
    var h = 0, s = String(src == null ? '' : src), i, out = [];
    for (i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) >>> 0;
    for (i = 0; i < ONDA_PICOS; i++) { h = (Math.imul(h, 1103515245) + 12345) >>> 0; out.push(0.25 + (h % 1000) / 1333); }
    return out;
  }
  // quantas barras cabem na largura (cada barra ocupa 5,5 px; mínimo 12)
  function barrasDaOnda(largura){ return Math.max(12, Math.floor(Math.max(60, (Number(largura) || 0) - 16) / ONDA_PASSO)); }
  // o desenho (SVG em texto, vira imagem data: no CSS): barras de 3 px, altura de 4 a 24 conforme o volume
  function desenhoDaOnda(picos, largura){
    var n = barrasDaOnda(largura), vb = n * ONDA_PASSO, vals = [], i, k, r = '';
    for (i = 0; i < n; i++) {
      var a = Math.floor(i * picos.length / n), b = Math.max(a + 1, Math.floor((i + 1) * picos.length / n)), m = 0;
      for (k = a; k < b; k++) if (picos[k] > m) m = picos[k];
      vals.push(m);
    }
    var ord = vals.slice().sort(function(x, y){ return x - y; }), piso = ord[Math.floor(n * 0.08)] || 0, teto = ord[Math.floor(n * 0.97)] || 1;
    for (i = 0; i < n; i++) {
      var v = Math.min(1, Math.max(0, (vals[i] - piso) / Math.max(0.0001, teto - piso))), alt = Math.round((4 + Math.pow(v, 1.3) * 20) * 10) / 10;
      r += '<rect x="' + (i * ONDA_PASSO).toFixed(1) + '" y="' + ((ONDA_ALTA - alt) / 2).toFixed(1) + '" width="3" height="' + alt + '" rx="1.5"/>';
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + vb.toFixed(1) + ' ' + ONDA_ALTA + '" preserveAspectRatio="none">' + r + '</svg>';
  }
  // «quem escreveu» dentro do balão (como num grupo do WhatsApp): só no 1º balão de cada sequência do MESMO autor, do lado de SAÍDA. msgs na ordem da tela:
  // [{ saida, tipo, nome, audio }] (tipo = a marca do rótulo: sofia, robo, auto, gente; vazio = sem autor). Entrada ou centro zera a sequência.
  // ÁUDIO não mostra o nome (o balão do áudio não tem lugar para a 1ª linha) e NÃO conta como «já dito»: a mensagem de texto que vem depois do mesmo autor leva o nome, uma vez só.
  // Um áudio de OUTRO autor interrompe a sequência (quem lê não sabe mais de quem era a anterior).
  function autoresDaSequencia(msgs){
    var antes = null, out = [], l = msgs || [], i;
    for (i = 0; i < l.length; i++) {
      var m = l[i] || {}, quem = m.saida && m.tipo ? m.tipo + '|' + (m.nome || '') : null;
      if (m.audio && quem) { out.push(false); if (quem !== antes) antes = null; continue; }
      out.push(!!(m.tipo && m.saida && quem !== antes && !m.audio));
      antes = m.saida ? quem : null;
    }
    return out;
  }
  // o nome da equipe já vem com «👤 » na frente (o selo antigo); o ícone agora é desenhado pelo CSS
  // o nome que a produção entrega vem com um ícone colado («👤 Fulano», «📱 …»): o ícone do balão é o NOSSO (CSS), então tira do começo tudo que não é letra nem número
  function nomeDoAutor(n){ return String(n == null ? '' : n).replace(/^[^\p{L}\p{N}]+/u, ''); }
  // a frase única da lista vazia, conforme o filtro que está valendo (id do chip) e o escopo («Minhas»). Um filtro desconhecido cai na frase de «Tudo»
  var FRASE_VAZIA = { esp: 'Ninguém esperando atendimento agora.', nl: 'Nenhuma mensagem por ler.', ag: 'Nenhuma consulta marcada.', resg: 'Nenhum paciente no resgate agora.', ret: 'Ninguém para retomar hoje.',
    falta: 'Nenhuma conversa com dado faltando.', arq: 'Nenhuma conversa arquivada. Aqui ficam as conversas já fechadas.', etapa: 'Nenhuma conversa nesta etapa.', tudo: 'Nenhuma conversa por aqui ainda.' };
  function fraseVazia(id, soMinhas){
    if (soMinhas && (!id || id === 'tudo')) return 'Nenhuma conversa sua agora. Em «Minhas» você pode trocar para «Todos».';
    return Object.prototype.hasOwnProperty.call(FRASE_VAZIA, id) ? FRASE_VAZIA[id] : FRASE_VAZIA.tudo;
  }
  return { fraseVazia: fraseVazia, autoresDaSequencia: autoresDaSequencia, nomeDoAutor: nomeDoAutor, telBonito: telBonito, ehIdWhats: ehIdWhats, picosDoCanal: picosDoCanal, picosFalsos: picosFalsos, barrasDaOnda: barrasDaOnda, desenhoDaOnda: desenhoDaOnda, rotuloEtiqueta: rotuloEtiqueta, rotuloVia: rotuloVia, limparNome: limparNome, primeiroNome: primeiroNome, preencherVariaveis: preencherVariaveis, rotuloResposta: rotuloResposta, filtrarRespostas: filtrarRespostas, listaDeRespostas: listaDeRespostas, contarNaoLidas: contarNaoLidas, proximaNaoLida: proximaNaoLida };
`;

/**
 * A cola com o DOM. Entra no MESMO bloco do modo (`__APERF__`), por isso usa `visualWap()`, `conversa()` e `loja()`. Só marca atributos `data-ap-*`, cria 3 nós nossos
 * (⚡, a lista de respostas e o botão «próxima não lida») e escreve ao DOM só quando o valor muda. A rede é só de LEITURA: um GET das respostas rápidas (axios do Chatwoot) e um GET do arquivo de cada áudio da conversa (desenho da onda, no máximo 2 ao mesmo tempo).
 * O ouvinte de teclado e de clique do documento só existe enquanto a lista de respostas está aberta.
 */
export const GLUE_APERFEICOAR_JS = String.raw`
  var apAtivo = false, apLista = null, apBotao = null, apResp = { itens: null, em: 0, pedindo: 0 }, apConv = null, apTrocaEm = 0;
  function apNo(tag, texto){ var e = document.createElement(tag); if (texto != null) e.textContent = texto; return e; }
  function apTira(e){ if (e && e.parentNode) e.parentNode.removeChild(e); }
  function apTodos(sel, f){ var ns = document.querySelectorAll(sel); for (var i = 0; i < ns.length; i++) f(ns[i]); }
  function apMarca(e, a, on){ if (e.hasAttribute(a) !== !!on) { if (on) e.setAttribute(a, ''); else e.removeAttribute(a); } }
  function apReiniciar(e, a, v){ e.removeAttribute(a); void e.offsetWidth; e.setAttribute(a, v == null ? '' : v); } // tira, deixa a tela medir e põe de novo: a animação recomeça
  function apConvId(){ var m = String(location.pathname).match(/\/conversations\/(\d+)/); return m ? m[1] : null; }
  function apContaId(){ var m = String(location.pathname).match(/\/accounts\/(\d+)/); return m ? m[1] : null; }
  function apNaoLida(r){ return !!r.querySelector('span.bg-n-teal-9'); }

  // ── detalhes da lista: o número «pula» quando muda, a linha pisca quando chega mensagem, o topo desliza ao trocar de conversa ──
  function apLista1(){
    var rows = document.querySelectorAll('.conversations-list .conversation'), agora = Date.now(), i;
    for (i = 0; i < rows.length; i++) {
      var r = rows[i], b = r.querySelector('span.bg-n-teal-9');
      if (b) { var t = String(b.textContent || '').replace(/^\s+|\s+$/g, ''), ant = b.getAttribute('data-ap-n'); if (ant === null) b.setAttribute('data-ap-n', t); else if (ant !== t) { b.setAttribute('data-ap-n', t); apReiniciar(b, 'data-ap-conta'); } }
      // a linha pisca quando a última mensagem MUDA na mesma conversa (o nome é a chave: linha reaproveitada para outra conversa não pisca)
      var u = r.querySelector('[data-wap-ult]'), h = r.querySelector('h4'), chave = (h ? String(h.textContent || '') : '') + '|' + (u ? u.getAttribute('data-wap-ult') : '');
      if (u && h) {
        var velho = r.getAttribute('data-ap-ult'), nome = r.getAttribute('data-ap-nome'), nomeAgora = String(h.textContent || '');
        if (velho !== null && nome === nomeAgora && velho !== chave) apReiniciar(r, 'data-ap-nova', String(agora));
        if (velho !== chave) r.setAttribute('data-ap-ult', chave);
        if (nome !== nomeAgora) r.setAttribute('data-ap-nome', nomeAgora);
      }
      var nv = r.getAttribute('data-ap-nova'); if (nv !== null && agora - Number(nv) > 1900) r.removeAttribute('data-ap-nova');
    }
    var id = apConvId();
    if (apConv !== null && id !== apConv && id) { apReiniciar(document.documentElement, 'data-ap-troca', '1'); apTrocaEm = agora; }
    apConv = id;
    if (apTrocaEm && agora - apTrocaEm > 700) { document.documentElement.removeAttribute('data-ap-troca'); apTrocaEm = 0; }
  }

  // ── textos: lista vazia com orientação e tela sem conversa com a ilustração flutuando ──
  function apTextos(){
    apTodos('.flex.flex-col.items-center.justify-center.h-full', function(box){ apMarca(box, 'data-ap-tela-vazia', !!box.querySelector(':scope > .flex.flex-col.gap-2.mt-9')); });
    var vazia = false;
    apTodos('.conversations-list-wrap p', function(p){
      if (p.children.length) return;
      // a frase do Chatwoot («Não há conversas ativas neste grupo») ou a que ESTA função pôs (o texto ainda é o dela). Texto que o Chatwoot trocou depois (outra mensagem no mesmo <p>) não é mais vazio
      var eh = /Não há conversas|Nenhuma conversa|There are no/i.test(p.textContent || '') || (p.__apFrase !== undefined && p.textContent === p.__apFrase);
      apMarca(p, 'data-ap-vazio', eh);
      if (!eh) { if (p.__apFrase !== undefined) { p.__apFrase = undefined; p.__apOrig = undefined; } return; }
      vazia = true; apFrase(p);
    });
    // lista vazia: sobra UMA frase só (a da esquerda); a da direita («Oh oh! … caixa de entrada») some enquanto a da esquerda existe
    var h = document.documentElement; if (h.hasAttribute('data-ap-lista-vazia') !== vazia) { if (vazia) h.setAttribute('data-ap-lista-vazia', ''); else h.removeAttribute('data-ap-lista-vazia'); }
  }
  // a frase conforme o filtro valendo (chip marcado da fileira) e o escopo da aba («Minhas…»); só troca o texto do nó (sem HTML) e guarda o original para desfazer
  function apFrase(p){
    var b = document.querySelector('[data-fe-barra]'), at = b && b.querySelector('button[data-id][aria-pressed="true"]'), esc = b && b.querySelector('.dd-ln-at');
    if (!b) return; // fileira de filtros ainda não montada: fica a frase do Chatwoot (a conversa certa é a do filtro que vale, e ainda não sei qual é)
    var f = LAP.fraseVazia(at ? at.getAttribute('data-id') : 'tudo', !!esc && /^Minhas/i.test(String(esc.textContent || '').replace(/^\s+/, '')));
    var no = p.firstChild; while (no && no.nodeType !== 3) no = no.nextSibling; if (!no) return;
    if (p.__apFrase === undefined) p.__apOrig = no.nodeValue;
    if (no.nodeValue !== f) no.nodeValue = f;
    p.__apFrase = f;
  }
  function apFraseDesfaz(){
    apTodos('.conversations-list-wrap p', function(p){ if (p.__apFrase !== undefined && p.textContent === p.__apFrase && p.firstChild && p.firstChild.nodeType === 3) p.firstChild.nodeValue = p.__apOrig; p.__apFrase = undefined; p.__apOrig = undefined; });
    document.documentElement.removeAttribute('data-ap-lista-vazia');
  }

  // ── botão redondo «próxima não lida», no canto da lista ──
  function apLinhas(){
    var rs = document.querySelectorAll('.conversations-list .conversation'), l = [], i;
    for (i = 0; i < rs.length; i++) l.push({ ativa: rs[i].classList.contains('active'), naoLida: apNaoLida(rs[i]), el: rs[i] });
    return l;
  }
  function apProxima(){
    var wrap = document.querySelector('.conversations-list-wrap'); if (!wrap) { if (apBotao) { apTira(apBotao); apBotao = null; } return; }
    if (!apBotao || apBotao.parentNode !== wrap) {
      apTira(apBotao); apBotao = apNo('button'); apBotao.type = 'button'; apBotao.setAttribute('data-ap-prox', ''); apBotao.appendChild(apNo('b', '0'));
      apBotao.title = 'Ir para a próxima não lida';
      apBotao.addEventListener('click', function(){
        var l = apLinhas(), i = LAP.proximaNaoLida(l);
        if (i >= 0) { l[i].el.click(); if (l[i].el.scrollIntoView) l[i].el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
      });
      wrap.appendChild(apBotao);
    }
    var n = LAP.contarNaoLidas(apLinhas()), b = apBotao.querySelector('b');
    apBotao.hidden = n === 0;
    if (b && b.textContent !== String(n)) b.textContent = String(n);
    var rot = 'Próxima não lida (' + n + ')'; if (apBotao.getAttribute('aria-label') !== rot) apBotao.setAttribute('aria-label', rot);
  }

  // ── ⚡ respostas rápidas: lê a lista (GET), procura e ESCREVE no campo, sem enviar ──
  function apPaciente(){ var c = conversa(), s = (c && c.meta && c.meta.sender) || {}; return { nome: s.name || '', tel: s.phone_number || '' }; }
  function apAgente(){ var s = loja(), u = s && s.getters && s.getters.getCurrentUser; return u || {}; }
  // GET de leitura; só com a aba visível; refaz de 5 em 5 minutos; pedido pendurado há mais de 20 s não segura o seguinte
  function apPedir(){
    var ax = window.axios, conta = apContaId(), agora = Date.now();
    if (document.hidden || !ax || !ax.get || !conta) return;
    if (apResp.pedindo && agora - apResp.pedindo < 20000) return;
    if (apResp.itens && agora - apResp.em < 300000) return;
    var tk = agora; apResp.pedindo = tk;
    ax.get('/api/v1/accounts/' + conta + '/canned_responses', { timeout: 15000 }).then(function(r){
      if (apResp.pedindo !== tk) return; apResp.itens = LAP.listaDeRespostas(r && r.data); apResp.em = Date.now(); apResp.pedindo = 0; if (apLista) apPintar();
    }).catch(function(){ if (apResp.pedindo !== tk) return; apResp.pedindo = 0; if (!apResp.itens) apResp.em = Date.now() - 270000; if (apLista) apPintar(); }); // falhou: tenta de novo em ~30 s
  }
  function apAviso(txt){
    apTodos('[data-ap-aviso]', apTira);
    var t = apNo('div', txt); t.setAttribute('data-ap-aviso', ''); t.setAttribute('role', 'status'); document.body.appendChild(t);
  }
  // escreve no campo de mensagem (NÃO envia): põe o texto no fim, com um espaço antes se já havia texto
  function apEscrever(txt){
    var ed = document.querySelector('.reply-box .ProseMirror');
    if (!ed) { apAviso('Abra uma conversa para escrever'); return; }
    ed.focus();
    var sel = window.getSelection && window.getSelection(), r = document.createRange();
    if (sel) { r.selectNodeContents(ed); r.collapse(false); sel.removeAllRanges(); sel.addRange(r); }
    var vazio = !String(ed.textContent || '').replace(/^\s+|\s+$/g, '');
    document.execCommand('insertText', false, (vazio ? '' : ' ') + txt);
  }
  function apFecharLista(){
    if (!apLista) return;
    apTira(apLista); apLista = null;
    document.removeEventListener('keydown', apAoTeclar, true); document.removeEventListener('mousedown', apAoClicar, true);
  }
  function apAoTeclar(e){ if (e.key === 'Escape') apFecharLista(); }
  function apAoClicar(e){ if (apLista && !apLista.contains(e.target) && !(e.target.closest && e.target.closest('[data-ap-resp]'))) apFecharLista(); }
  function apPintar(){
    if (!apLista) return;
    var ul = apLista.querySelector('ul'), inp = apLista.querySelector('input'), itens = LAP.filtrarRespostas(apResp.itens || [], inp.value), p = apPaciente(), a = apAgente();
    while (ul.firstChild) ul.removeChild(ul.firstChild);
    if (!itens.length) { var vz = apNo('li', apResp.itens ? 'Nenhuma resposta com esse nome.' : 'Carregando as respostas…'); vz.setAttribute('data-ap-nada', ''); ul.appendChild(vz); return; }
    for (var i = 0; i < itens.length; i++) {
      var li = apNo('li'), bt = apNo('button'), tit = apNo('b', LAP.rotuloResposta(itens[i])), pre = apNo('span', LAP.preencherVariaveis(itens[i].content, p, a));
      bt.type = 'button'; bt.setAttribute('data-id', String(itens[i].id)); bt.appendChild(tit); bt.appendChild(pre); li.appendChild(bt); ul.appendChild(li);
    }
  }
  function apAbrirLista(botao){
    apFecharLista(); apPedir();
    apLista = apNo('div'); apLista.setAttribute('data-ap-lista', ''); apLista.setAttribute('role', 'dialog'); apLista.setAttribute('aria-label', 'Respostas rápidas');
    var inp = apNo('input'); inp.type = 'search'; inp.placeholder = 'Procurar resposta…'; inp.setAttribute('aria-label', 'Procurar resposta'); var ul = apNo('ul');
    apLista.appendChild(inp); apLista.appendChild(ul);
    inp.addEventListener('input', apPintar);
    ul.addEventListener('click', function(e){
      var b = e.target.closest && e.target.closest('button[data-id]'); if (!b) return;
      var itens = apResp.itens || [], r = null; for (var i = 0; i < itens.length; i++) if (String(itens[i].id) === b.getAttribute('data-id')) r = itens[i];
      apFecharLista(); if (r) apEscrever(LAP.preencherVariaveis(r.content, apPaciente(), apAgente()));
    });
    apPintar();
    var rr = botao.getBoundingClientRect(), larg = window.innerWidth || 1024, alt = window.innerHeight || 768;
    apLista.style.left = Math.max(8, Math.min(rr.left, larg - 350)) + 'px'; apLista.style.bottom = (alt - rr.top + 8) + 'px';
    document.body.appendChild(apLista); inp.focus();
    document.addEventListener('keydown', apAoTeclar, true); document.addEventListener('mousedown', apAoClicar, true);
  }
  function apRaio(){
    var wrap = document.querySelector('.reply-box .left-wrap'), b = document.querySelector('[data-ap-resp]');
    if (!wrap) { if (b) apTira(b); apFecharLista(); return; }
    if (b && b.parentNode === wrap) return;
    apTira(b);
    var modelo = wrap.querySelector('button'); b = apNo('button'); b.type = 'button'; b.className = modelo ? modelo.className : '';
    b.setAttribute('data-ap-resp', ''); b.title = 'Respostas rápidas'; b.setAttribute('aria-label', 'Respostas rápidas');
    b.addEventListener('click', function(e){ e.preventDefault(); e.stopPropagation(); if (apLista) apFecharLista(); else apAbrirLista(b); });
    wrap.appendChild(b); apPedir();
  }


  // ── «Enviar por»: depois do nome, «oficial» (caixa de WhatsApp oficial); o número de canal API já se chama «Não oficial · …» ──
  function apVia(){
    var bs = document.querySelectorAll('[data-dd-via] > button[data-dd-via-caixa]'); if (!bs.length) return;
    var i;
    for (i = 0; i < bs.length; i++) {
      var b = bs[i], tipo = b.getAttribute('data-dd-via-tipo');
      var tag = LAP.rotuloVia(tipo), dica = b.getAttribute('aria-pressed') === 'true' ? 'Esta conversa está neste número' : 'Abrir conversa com o paciente por este número';
      if (tag) { if (b.getAttribute('data-ap-via') !== tag) b.setAttribute('data-ap-via', tag); } else if (b.hasAttribute('data-ap-via')) b.removeAttribute('data-ap-via');
      if (b.title !== dica) b.title = dica;
    }
  }
  // ── painel do contato (computador): marca as partes para o desenho ──
  function apPainel(){
    apTodos('.list-group', function(lg){
      var painel = lg.parentElement; if (!painel || painel.hasAttribute('data-ap-painel')) return;
      if (!painel.querySelector('[data-dd-wa-ligar], h3')) return;
      painel.setAttribute('data-ap-painel', '');
    });
    apTodos('[data-ap-painel]', function(painel){
      var h3 = painel.querySelector('h3'), perfil = h3 && h3.closest('.relative.items-center.w-full');
      if (perfil && !perfil.hasAttribute('data-ap-perfil')) perfil.setAttribute('data-ap-perfil', '');
      var lig = painel.querySelector('[data-dd-wa-ligar]'), acoes = lig && lig.closest('.flex.items-center.w-full');
      if (acoes && !acoes.hasAttribute('data-ap-acoes')) acoes.setAttribute('data-ap-acoes', '');
    });
  }
  // ── etiquetas: cor da bolinha vira a cor da pílula; nome legível por atributo (o texto do Vue não é tocado) ──
  function apEtiquetas(){
    apTodos('.sidebar-labels-wrap .label', function(lab){
      var dot = lab.querySelector('.label-color-dot'), cor = dot && dot.style && dot.style.background;
      if (cor && lab.style.getPropertyValue('--dd-ap-cor') !== cor) lab.style.setProperty('--dd-ap-cor', cor);
      var sp = lab.querySelector(':scope > span:not(.label-color-dot)'); if (!sp) return;
      var r = LAP.rotuloEtiqueta(sp.textContent || ''); if (sp.getAttribute('data-ap-rot') !== r) sp.setAttribute('data-ap-rot', r);
    });
  }

  // ── telefone legível no perfil do contato (só na tela; o número no sistema não muda) ──
  function apTelefone(){
    apTodos('[data-ap-perfil] a[href^="tel:"] > span', function(sp){
      var t = LAP.telBonito(sp.textContent || '');
      if (t && sp.getAttribute('data-ap-tel') !== t) sp.setAttribute('data-ap-tel', t);
    });
  }
  // ── identificador cru do WhatsApp no perfil (só esconde a LINHA dele; o telefone formatado segue): marca a linha pelo texto, que é a única pista que o Chatwoot dá ──
  function apIdentificador(){
    apTodos('[data-ap-perfil] [class*="group/row"] span', function(sp){
      if (sp.children.length || sp.hasAttribute('data-ap-tel')) return;
      var linha = sp.closest('[class*="group/row"]'); if (linha) apMarca(linha, 'data-ap-id', LAP.ehIdWhats(sp.textContent));
    });
  }
  // ── áudio como no WhatsApp Web: o desenho das barras vem do PRÓPRIO áudio da conversa (um GET de leitura, no máximo 2 ao mesmo tempo, guardado por endereço) ──
  var apOndas = {}, apOndaOrdem = [], apOndaFila = 0;
  function apPicosDe(src){
    if (apOndas[src]) return apOndas[src];
    var p = new Promise(function(resolve){
      function tenta(){
        if (apOndaFila >= 2) { setTimeout(tenta, 150); return; }
        apOndaFila++;
        var fim = function(v){ apOndaFila--; resolve(v); };
        try {
          fetch(src, { credentials: 'same-origin' }).then(function(r){ if (!r.ok) throw new Error('audio'); return r.arrayBuffer(); })
            .then(function(b){ return new OfflineAudioContext(1, 1, 44100).decodeAudioData(b); })
            .then(function(au){ fim(LAP.picosDoCanal(au.getChannelData(0))); })
            .catch(function(){ fim(LAP.picosFalsos(src)); });
        } catch (e) { fim(LAP.picosFalsos(src)); }
      }
      tenta();
    });
    apOndas[src] = p; apOndaOrdem.push(src);
    if (apOndaOrdem.length > 60) delete apOndas[apOndaOrdem.shift()];
    return p;
  }
  // a parte já tocada fica verde: o tempo vem do próprio <audio> (ou do controle, quando a pessoa arrasta)
  function apProgresso(ev){
    var el = ev && ev.target, bol = el && el.closest && el.closest('[data-bubble-name=audio]'), w = bol && bol.querySelector('.flex-1[data-ap-onda]');
    if (!w) return;
    var p = 0;
    if (el.tagName === 'AUDIO') p = el.duration ? el.currentTime / el.duration : 0;
    else if (el.tagName === 'INPUT') p = Number(el.max) ? Number(el.value) / Number(el.max) : 0;
    w.style.setProperty('--dd-ap-p', (Math.min(1, Math.max(0, p)) * 100).toFixed(2) + '%');
  }
  function apOuvirAudio(bol){
    var a = bol.querySelector('audio'), r = bol.querySelector('.flex-1[data-ap-onda] input[type=range]');
    if (a && !a.hasAttribute('data-ap-ouve')) { a.setAttribute('data-ap-ouve', ''); a.addEventListener('timeupdate', apProgresso); }
    if (r && !r.hasAttribute('data-ap-ouve')) { r.setAttribute('data-ap-ouve', ''); r.addEventListener('input', apProgresso); }
  }
  function apOndaDesenha(bol, w, picos){
    w.style.setProperty('--dd-ap-onda', 'url("data:image/svg+xml,' + encodeURIComponent(LAP.desenhoDaOnda(picos, w.clientWidth)) + '")');
    w.setAttribute('data-ap-onda', String(w.clientWidth));
    apOuvirAudio(bol);
    var a = bol.querySelector('audio');
    if (a && a.duration) w.style.setProperty('--dd-ap-p', (a.currentTime / a.duration * 100).toFixed(2) + '%');
  }
  function apOnda(){
    if (typeof fetch !== 'function') return;
    apTodos('[data-bubble-name=audio]', function(bol){
      var w = bol.querySelector('.skip-context-menu > div > .flex-1'), a = bol.querySelector('audio'), so = a && a.querySelector('source');
      var src = (so && so.getAttribute('src')) || (a && a.getAttribute('src'));
      if (!w || !src || w.clientWidth < 40) return;
      var feito = w.getAttribute('data-ap-onda');
      if (feito) apOuvirAudio(bol);
      if (w.getAttribute('data-ap-onda-src') === src && (!feito || Math.abs(Number(feito) - w.clientWidth) < 12)) return;
      w.setAttribute('data-ap-onda-src', src);
      apPicosDe(src).then(function(p){ if (w.isConnected && w.getAttribute('data-ap-onda-src') === src) apOndaDesenha(bol, w, p); });
    });
  }

  // ── nome de quem escreveu: o atributo do contêiner (data-dd-rotulo) é espelhado no balão; o CSS desenha a 1ª linha ──
  function apAutores(){
    var cs = document.querySelectorAll('.conversation-panel > .message-bubble-container'), msgs = [], bols = [], i;
    for (i = 0; i < cs.length; i++) {
      var c = cs[i], bol = c.querySelector('[data-bubble-name]'), tipo = c.getAttribute('data-dd-rotulo');
      bols.push(bol);
      msgs.push({ saida: c.classList.contains('justify-end'), tipo: tipo || '', nome: c.getAttribute('data-dd-nome') || '', audio: !!bol && bol.getAttribute('data-bubble-name') === 'audio' });
    }
    var mostrar = LAP.autoresDaSequencia(msgs);
    for (i = 0; i < bols.length; i++) {
      var b = bols[i]; if (!b) continue;
      if (mostrar[i]) {
        if (b.getAttribute('data-ap-autor') !== msgs[i].tipo) b.setAttribute('data-ap-autor', msgs[i].tipo);
        var nm = LAP.nomeDoAutor(msgs[i].nome); if (b.getAttribute('data-ap-nome') !== nm) b.setAttribute('data-ap-nome', nm);
      } else if (b.hasAttribute('data-ap-autor')) { b.removeAttribute('data-ap-autor'); b.removeAttribute('data-ap-nome'); }
    }
  }

  function limparAperfeicoar(){
    apFecharLista();
    apTira(apBotao); apBotao = null;
    apTodos('[data-ap-resp],[data-ap-prox],[data-ap-aviso]', apTira);
    apTodos('[data-ap-via]', function(e){ e.removeAttribute('data-ap-via'); });
    apTodos('.sidebar-labels-wrap .label', function(e){ e.style.removeProperty('--dd-ap-cor'); });
    apTodos('audio[data-ap-ouve]', function(e){ e.removeEventListener('timeupdate', apProgresso); e.removeAttribute('data-ap-ouve'); });
    apTodos('input[data-ap-ouve]', function(e){ e.removeEventListener('input', apProgresso); e.removeAttribute('data-ap-ouve'); });
    apTodos('[data-ap-onda],[data-ap-onda-src]', function(e){ e.removeAttribute('data-ap-onda'); e.removeAttribute('data-ap-onda-src'); e.style.removeProperty('--dd-ap-onda'); e.style.removeProperty('--dd-ap-p'); });
    try { apFraseDesfaz(); } catch (e) {}
    var marcas = ['data-ap-painel', 'data-ap-perfil', 'data-ap-acoes', 'data-ap-id', 'data-ap-rot', 'data-ap-tel', 'data-ap-autor', 'data-ap-nome', 'data-ap-n', 'data-ap-conta', 'data-ap-ult', 'data-ap-nome', 'data-ap-nova', 'data-ap-vazio', 'data-ap-tela-vazia'];
    for (var i = 0; i < marcas.length; i++) apTodos('[' + marcas[i] + ']', function(e){ e.removeAttribute(marcas[i]); });
    document.documentElement.removeAttribute('data-ap-troca'); apConv = null; apTrocaEm = 0;
  }
  function atualizarAperfeicoar(){
    if (!visualWap()) { if (apAtivo) { apAtivo = false; limparAperfeicoar(); } return; }
    apAtivo = true;
    try { apLista1(); } catch (e) {}
    try { apTextos(); } catch (e) {}
    try { apProxima(); } catch (e) {}
    try { apRaio(); } catch (e) {}
    try { apVia(); } catch (e) {}
    try { apPainel(); } catch (e) {}
    try { apEtiquetas(); } catch (e) {}
    try { apTelefone(); } catch (e) {}
    try { apIdentificador(); } catch (e) {}
    try { apOnda(); } catch (e) {}
    try { apAutores(); } catch (e) {}
  }
`;

/** O que entra no `menu.js` no lugar de `__APERF__`: as funções puras (`LAP`) e a cola com o DOM. */
export const logicaAperfeicoarJs = () => `var LAP = (function(){${LOGICA_APERFEICOAR_JS}})();${GLUE_APERFEICOAR_JS}`;
