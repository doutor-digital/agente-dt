/**
 * O MOLDE das etapas do CRM no menu «Mudar a etapa» (botão «Etapa» da conversa): 11 etapas em 4 grupos, na ordem do funil.
 * É a ÚNICA fonte: o JS do modo (chatwoot-modo-whatsapp.ts) recebe esta lista e o CSS dos ícones sai dela. `grava` é o valor EXATO que vai para
 * `custom_attributes.etapa` (o mesmo texto das opções do atributo no CRM); `rot` é só o que a pessoa lê na tela. Os ícones são do Lucide (licença ISC), como máscara SVG data:.
 * Nada aqui cria efeito novo no servidor: Agendado/Confirmado → AddToCart, Compareceu → InitiateCheckout, Purchase só com fechou_tratamento; as outras etapas não disparam CAPI.
 */
export type EtapaMolde = { grava: string; rot: string; dica: string; ic: string; ico: string; cor: string; fundo: string };
export type GrupoMolde = { tit: string; itens: EtapaMolde[] };

export const ETAPAS_GRUPOS: GrupoMolde[] = [
  {
    "tit": "Antes da consulta",
    "itens": [
      {
        "grava": "Novo lead",
        "rot": "Novo lead",
        "dica": "chegou agora",
        "ic": "🆕",
        "ico": "user-plus",
        "cor": "#4f46e5",
        "fundo": "#eef0ff"
      },
      {
        "grava": "Sofia qualifica",
        "rot": "Sofia qualifica",
        "dica": "a Sofia está conversando",
        "ic": "🤖",
        "ico": "bot",
        "cor": "#7c3aed",
        "fundo": "#f3edff"
      },
      {
        "grava": "Esperando humano",
        "rot": "Esperando a equipe",
        "dica": "precisa de alguém de vocês",
        "ic": "✋",
        "ico": "hand",
        "cor": "#d97706",
        "fundo": "#fff4e0"
      }
    ]
  },
  {
    "tit": "Consulta",
    "itens": [
      {
        "grava": "Agendado",
        "rot": "Agendou",
        "dica": "marcou a avaliação",
        "ic": "📅",
        "ico": "calendar-check",
        "cor": "#0284c7",
        "fundo": "#e6f4fc"
      },
      {
        "grava": "Confirmado",
        "rot": "Confirmou",
        "dica": "confirmou que vem",
        "ic": "📞",
        "ico": "phone-call",
        "cor": "#0891b2",
        "fundo": "#e3f6f9"
      },
      {
        "grava": "Compareceu",
        "rot": "Veio",
        "dica": "compareceu à avaliação",
        "ic": "✅",
        "ico": "user-check",
        "cor": "#059669",
        "fundo": "#e3f7ef"
      }
    ]
  },
  {
    "tit": "Depois da consulta",
    "itens": [
      {
        "grava": "Pós-consulta",
        "rot": "Pós-consulta",
        "dica": "avaliou e está decidindo",
        "ic": "🩺",
        "ico": "stethoscope",
        "cor": "#9333ea",
        "fundo": "#f5ecfe"
      },
      {
        "grava": "Fechou",
        "rot": "Fechou",
        "dica": "fechou o tratamento",
        "ic": "💰",
        "ico": "handshake",
        "cor": "#15803d",
        "fundo": "#e4f6e9"
      },
      {
        "grava": "Resgate",
        "rot": "Resgate",
        "dica": "voltar a chamar",
        "ic": "🔄",
        "ico": "refresh-ccw",
        "cor": "#ea580c",
        "fundo": "#fff0e6"
      }
    ]
  },
  {
    "tit": "Saída",
    "itens": [
      {
        "grava": "Frio",
        "rot": "Frio",
        "dica": "sem interesse agora",
        "ic": "❄️",
        "ico": "snowflake",
        "cor": "#64748b",
        "fundo": "#eef1f5"
      },
      {
        "grava": "Perdido",
        "rot": "Perdido",
        "dica": "pergunta só o motivo",
        "ic": "✖",
        "ico": "circle-x",
        "cor": "#dc2626",
        "fundo": "#fdecec"
      }
    ]
  }
];

/** Os 11 valores que o menu grava, na ordem da tela. */
export const ETAPAS_VALORES: string[] = ETAPAS_GRUPOS.flatMap((g) => g.itens.map((x) => x.grava));

/** Ícones Lucide (ISC) como máscara SVG (data:), por nome. */
export const ICONES_ETAPA: Record<string, string> = {
  "user-plus": "url(\"data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23000%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Cpath%20d%3D%22M16%2021v-2a4%204%200%200%200-4-4H6a4%204%200%200%200-4%204v2%22%20%2F%3E%3Ccircle%20cx%3D%229%22%20cy%3D%227%22%20r%3D%224%22%20%2F%3E%3Cline%20x1%3D%2219%22%20x2%3D%2219%22%20y1%3D%228%22%20y2%3D%2214%22%20%2F%3E%3Cline%20x1%3D%2222%22%20x2%3D%2216%22%20y1%3D%2211%22%20y2%3D%2211%22%20%2F%3E%3C%2Fsvg%3E\")",
  "bot": "url(\"data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23000%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Cpath%20d%3D%22M12%208V4H8%22%20%2F%3E%3Crect%20width%3D%2216%22%20height%3D%2212%22%20x%3D%224%22%20y%3D%228%22%20rx%3D%222%22%20%2F%3E%3Cpath%20d%3D%22M2%2014h2%22%20%2F%3E%3Cpath%20d%3D%22M20%2014h2%22%20%2F%3E%3Cpath%20d%3D%22M15%2013v2%22%20%2F%3E%3Cpath%20d%3D%22M9%2013v2%22%20%2F%3E%3C%2Fsvg%3E\")",
  "hand": "url(\"data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23000%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Cpath%20d%3D%22M18%2011V6a2%202%200%200%200-2-2%202%202%200%200%200-2%202%22%20%2F%3E%3Cpath%20d%3D%22M14%2010V4a2%202%200%200%200-2-2%202%202%200%200%200-2%202v2%22%20%2F%3E%3Cpath%20d%3D%22M10%2010.5V6a2%202%200%200%200-2-2%202%202%200%200%200-2%202v8%22%20%2F%3E%3Cpath%20d%3D%22M18%208a2%202%200%201%201%204%200v6a8%208%200%200%201-8%208h-2c-2.8%200-4.5-.86-5.99-2.34l-3.6-3.6a2%202%200%200%201%202.83-2.82L7%2015%22%20%2F%3E%3C%2Fsvg%3E\")",
  "calendar-check": "url(\"data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23000%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Cpath%20d%3D%22M8%202v3%22%20%2F%3E%3Cpath%20d%3D%22M16%202v3%22%20%2F%3E%3Crect%20x%3D%223%22%20y%3D%223%22%20width%3D%2218%22%20height%3D%2218%22%20rx%3D%222%22%20%2F%3E%3Cpath%20d%3D%22M3%209h18%22%20%2F%3E%3Cpath%20d%3D%22m9%2015%202%202%204-4%22%20%2F%3E%3C%2Fsvg%3E\")",
  "phone-call": "url(\"data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23000%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Cpath%20d%3D%22M13%202a9%209%200%200%201%209%209%22%20%2F%3E%3Cpath%20d%3D%22M13%206a5%205%200%200%201%205%205%22%20%2F%3E%3Cpath%20d%3D%22M13.832%2016.568a1%201%200%200%200%201.213-.303l.355-.465A2%202%200%200%201%2017%2015h3a2%202%200%200%201%202%202v3a2%202%200%200%201-2%202A18%2018%200%200%201%202%204a2%202%200%200%201%202-2h3a2%202%200%200%201%202%202v3a2%202%200%200%201-.8%201.6l-.468.351a1%201%200%200%200-.292%201.233%2014%2014%200%200%200%206.392%206.384%22%20%2F%3E%3C%2Fsvg%3E\")",
  "user-check": "url(\"data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23000%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Cpath%20d%3D%22m16%2011%202%202%204-4%22%20%2F%3E%3Cpath%20d%3D%22M16%2021v-2a4%204%200%200%200-4-4H6a4%204%200%200%200-4%204v2%22%20%2F%3E%3Ccircle%20cx%3D%229%22%20cy%3D%227%22%20r%3D%224%22%20%2F%3E%3C%2Fsvg%3E\")",
  "stethoscope": "url(\"data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23000%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Cpath%20d%3D%22M11%202v2%22%20%2F%3E%3Cpath%20d%3D%22M5%202v2%22%20%2F%3E%3Cpath%20d%3D%22M5%203H4a2%202%200%200%200-2%202v4a6%206%200%200%200%2012%200V5a2%202%200%200%200-2-2h-1%22%20%2F%3E%3Cpath%20d%3D%22M8%2015a6%206%200%200%200%2012%200v-3%22%20%2F%3E%3Ccircle%20cx%3D%2220%22%20cy%3D%2210%22%20r%3D%222%22%20%2F%3E%3C%2Fsvg%3E\")",
  "handshake": "url(\"data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23000%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Cpath%20d%3D%22m11%2017%202%202a1%201%200%201%200%203-3%22%20%2F%3E%3Cpath%20d%3D%22m14%2014%202.5%202.5a1%201%200%201%200%203-3l-3.88-3.88a3%203%200%200%200-4.24%200l-.88.88a1%201%200%201%201-3-3l2.81-2.81a5.79%205.79%200%200%201%207.06-.87l.47.28a2%202%200%200%200%201.42.25L21%204%22%20%2F%3E%3Cpath%20d%3D%22m21%203%201%2011h-2%22%20%2F%3E%3Cpath%20d%3D%22M3%203%202%2014l6.5%206.5a1%201%200%201%200%203-3%22%20%2F%3E%3Cpath%20d%3D%22M3%204h8%22%20%2F%3E%3C%2Fsvg%3E\")",
  "refresh-ccw": "url(\"data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23000%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Cpath%20d%3D%22M21%2012a9%209%200%200%200-9-9%209.75%209.75%200%200%200-6.74%202.74L3%208%22%20%2F%3E%3Cpath%20d%3D%22M3%203v5h5%22%20%2F%3E%3Cpath%20d%3D%22M3%2012a9%209%200%200%200%209%209%209.75%209.75%200%200%200%206.74-2.74L21%2016%22%20%2F%3E%3Cpath%20d%3D%22M16%2016h5v5%22%20%2F%3E%3C%2Fsvg%3E\")",
  "snowflake": "url(\"data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23000%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Cpath%20d%3D%22m10%2020-1.25-2.5L6%2018%22%20%2F%3E%3Cpath%20d%3D%22M10%204%208.75%206.5%206%206%22%20%2F%3E%3Cpath%20d%3D%22m14%2020%201.25-2.5L18%2018%22%20%2F%3E%3Cpath%20d%3D%22m14%204%201.25%202.5L18%206%22%20%2F%3E%3Cpath%20d%3D%22m17%2021-3-6h-4%22%20%2F%3E%3Cpath%20d%3D%22m17%203-3%206%201.5%203%22%20%2F%3E%3Cpath%20d%3D%22M2%2012h6.5L10%209%22%20%2F%3E%3Cpath%20d%3D%22m20%2010-1.5%202%201.5%202%22%20%2F%3E%3Cpath%20d%3D%22M22%2012h-6.5L14%2015%22%20%2F%3E%3Cpath%20d%3D%22m4%2010%201.5%202L4%2014%22%20%2F%3E%3Cpath%20d%3D%22m7%2021%203-6-1.5-3%22%20%2F%3E%3Cpath%20d%3D%22m7%203%203%206h4%22%20%2F%3E%3C%2Fsvg%3E\")",
  "circle-x": "url(\"data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23000%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Ccircle%20cx%3D%2212%22%20cy%3D%2212%22%20r%3D%2210%22%20%2F%3E%3Cpath%20d%3D%22m15%209-6%206%22%20%2F%3E%3Cpath%20d%3D%22m9%209%206%206%22%20%2F%3E%3C%2Fsvg%3E\")",
  "check": "url(\"data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23000%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Cpath%20d%3D%22M20%206%209%2017l-5-5%22%20%2F%3E%3C%2Fsvg%3E\")"
};

const P = 'html[data-dd-wa]';
const M = `${P} [data-dd-wa-etapa]>.menu`;
const CHECK = ICONES_ETAPA['check'];

const porIcone = ETAPAS_GRUPOS.flatMap((g) => g.itens).map((x) =>
  `${M} button[data-ico="${x.ico}"]{--dd-etp-cor:${x.cor};--dd-etp-fundo:${x.fundo}}\n${M} button[data-ico="${x.ico}"] .dd-etp-ic::after{-webkit-mask:${ICONES_ETAPA[x.ico]} center/contain no-repeat;mask:${ICONES_ETAPA[x.ico]} center/contain no-repeat}`).join('\n');

/** O CSS do menu (entra no CSS do modo, escopo `html[data-dd-wa]`). Sem barra invertida; imagens só data:. */
export const CSS_MENU_ETAPAS = `
${M}{width:288px;min-width:288px;max-height:calc(100vh - 90px);overflow-y:auto;padding:6px;border-radius:16px;box-shadow:0 12px 32px rgba(11,20,26,.14),0 2px 6px rgba(11,20,26,.06);scrollbar-width:thin;transform-origin:top right;animation:ddEtpAbre .22s cubic-bezier(.2,.9,.25,1)}
@keyframes ddEtpAbre{from{opacity:0;transform:translateY(-6px) scale(.97)}}
${M} > .tit{display:flex;align-items:baseline;justify-content:space-between;padding:8px 10px 6px;font-size:14px;font-weight:600;line-height:18px}
${M} > .tit .dd-etp-agora{font-size:11.5px;font-weight:500;color:var(--dd-wa-texto2)}
${M} .dd-etp-grupo{margin:4px 0 0;padding:8px 10px 4px;border-top:1px solid var(--dd-wa-linha);color:var(--dd-wa-texto2);font-size:10.5px;font-weight:600;line-height:14px;letter-spacing:.07em;text-transform:uppercase}
${M} .dd-etp-grupo:first-of-type{border-top:0;margin-top:0}
${M} button[role=menuitem]{gap:12px;min-height:44px;padding:6px 10px;border-radius:10px;font-weight:400;transition:background-color .15s}
${M} button[role=menuitem] > span:not(.dd-etp-ic):not(.dd-etp-ok){display:flex;flex-direction:column;min-width:0;flex:1;order:1;font-size:14px;font-weight:500;line-height:18px}
${M} button[role=menuitem] small{font-size:12px;font-weight:400;line-height:15px;color:var(--dd-wa-texto2)}
${M} .dd-etp-ic{flex:0 0 32px;width:32px;height:32px;border-radius:9px;background:var(--dd-etp-fundo,transparent);position:relative;font-size:0;transition:transform .2s cubic-bezier(.2,.9,.25,1)}
${M} .dd-etp-ic::after{content:"";position:absolute;inset:7px;background:var(--dd-etp-cor,currentColor)}
${M} button[role=menuitem]:hover .dd-etp-ic{transform:scale(1.08)}
${M} .dd-etp-ok{display:none;order:2;flex:0 0 18px;width:18px;height:18px;background:#00a884;-webkit-mask:${CHECK} center/contain no-repeat;mask:${CHECK} center/contain no-repeat}
${M} button[role=menuitem][data-on]{background:#f0faf7;color:#00775f;font-weight:600}
${M} button[role=menuitem][data-on] > span:not(.dd-etp-ic):not(.dd-etp-ok){font-weight:600}
${M} button[role=menuitem][data-on] .dd-etp-ok{display:block}
${P}[data-wap-escuro] [data-dd-wa-etapa]>.menu button[role=menuitem][data-on]{background:#103529;color:#d9fdd3}
${porIcone}
@media (prefers-reduced-motion: reduce){
${M}{animation:none}
${M} .dd-etp-ic{transition:none}
}
`.trim();
