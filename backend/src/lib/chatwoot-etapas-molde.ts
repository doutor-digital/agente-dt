/**
 * O MOLDE das etapas do CRM no menu «Mudar a etapa» (botão «Etapa» da conversa): 11 etapas em 4 grupos, na ordem do funil.
 * É a ÚNICA fonte da TELA (os VALORES vêm de chatwoot-etapas.ts): o JS do modo (chatwoot-modo-whatsapp.ts) recebe esta lista e o CSS dos ícones sai dela. `grava` é o valor EXATO que vai para
 * `custom_attributes.etapa` (o mesmo texto das opções do atributo no CRM); `rot` é só o que a pessoa lê na tela. Os ícones são do Lucide (licença ISC), como máscara SVG data:.
 * Nada aqui cria efeito novo no servidor: Agendado/Confirmado → AddToCart, Compareceu → InitiateCheckout, Purchase só com fechou_tratamento; as outras etapas não disparam CAPI.
 */
import { PAPEIS_COMERCIAIS, PAPEIS_DO_TRATAMENTO } from './chatwoot-etapas.js';

export type EtapaMolde = { grava: string; rot: string; dica: string; ic: string; ico: string; cor: string; fundo: string; confirma?: boolean };
export type GrupoMolde = { tit: string; itens: EtapaMolde[] };

// Os 11 valores NÃO são redigitados: vêm do molde da rede (`PAPEIS_COMERCIAIS`, as 11 primeiras posições = `ETAPAS_DO_MOLDE.comercial`, em chatwoot-etapas.ts, a fonte). Aqui só mora o que a TELA tem a mais
// (grupo, texto, dica, ícone, cor), em ordem de funil. O teste trava a igualdade com a fonte (o conjunto e o texto de cada uma).
const [NOVO_LEAD, SOFIA_QUALIFICA, ESPERANDO_HUMANO, AGENDADO, CONFIRMADO, COMPARECEU, FECHOU, POS_CONSULTA, RESGATE, PERDIDO, FRIO] = PAPEIS_COMERCIAIS;
/**
 * O NOME QUE A PESSOA LÊ, por etapa: a FONTE ÚNICA da exibição (menu «Mudar a etapa», cabeçalho, ficha, filtros, menu ☰, lista do grupo). Só ROTULO: o valor que fica guardado no cartão
 * (`custom_attributes.etapa`, etiquetas, régua, CAPI, Sofia, relatórios) é o `grava` e NÃO muda. Etapa fora desta tabela se mostra com o próprio valor.
 * Decisão do João (18/12/2026): «Esperando humano» aparece como «Esperando atendimento» e «Fechou» como «Fechou o tratamento».
 */
export const ROTULO_DA_ETAPA: Readonly<Record<string, string>> = {
  'Esperando humano': 'Esperando atendimento',
  Agendado: 'Agendou',
  Confirmado: 'Confirmou',
  Compareceu: 'Veio',
  Fechou: 'Fechou o tratamento',
};
/** O nome de exibição de um valor de etapa (o próprio valor quando não há nome à parte). */
export const rotuloDaEtapa = (valor: string): string => ROTULO_DA_ETAPA[valor] ?? valor;

/**
 * As etiquetas antigas `etapa-…` (vindas da importação da Kommo, mostradas no menu ☰ do Chatwoot) -> o nome de exibição. A etiqueta não é etapa: é só um nome na lista; trocar o que se LÊ não mexe em nada guardado.
 * Etiqueta que não está aqui vira o próprio texto sem o prefixo, com a 1ª letra maiúscula.
 */
export const ROTULO_DA_ETIQUETA_ETAPA: Readonly<Record<string, string>> = {
  'etapa-em-qualificacao': 'Sofia qualifica',
  'etapa-em-espera': 'Em espera',
  'etapa-esperando-humano': rotuloDaEtapa('Esperando humano'),
  'etapa-agendado': rotuloDaEtapa('Agendado'),
  'etapa-confirmado': rotuloDaEtapa('Confirmado'),
  'etapa-compareceu': rotuloDaEtapa('Compareceu'),
  'etapa-em-negociacao': 'Pós-consulta',
  'etapa-ganho-concluido': rotuloDaEtapa('Fechou'),
  'etapa-perdido': 'Perdido',
  'etapa-nao-compareceu': 'Faltou',
  'etapa-em-tratamento': 'Em tratamento',
  'etapa-alta': 'Alta',
  'etapa-retorno-pos-tratamento': 'Retorno após tratamento',
  'etapa-conferir-na-franquia': 'Conferir na franquia',
};

const etapa = (grava: string, rot: string, dica: string, ic: string, ico: string, cor: string, fundo: string): EtapaMolde => ({ grava, rot, dica, ic, ico, cor, fundo });

export const ETAPAS_GRUPOS: GrupoMolde[] = [
  {
    tit: "Antes da consulta",
    itens: [
      etapa(NOVO_LEAD, "Novo lead", "chegou agora", "🆕", "user-plus", "#4f46e5", "#eef0ff"),
      etapa(SOFIA_QUALIFICA, "Sofia qualifica", "a Sofia está conversando", "🤖", "bot", "#7c3aed", "#f3edff"),
      etapa(ESPERANDO_HUMANO, rotuloDaEtapa(ESPERANDO_HUMANO), "precisa de alguém de vocês", "✋", "hand", "#d97706", "#fff4e0"),
    ],
  },
  {
    tit: "Consulta",
    itens: [
      etapa(AGENDADO, rotuloDaEtapa(AGENDADO), "marcou a avaliação", "📅", "calendar-check", "#0284c7", "#e6f4fc"),
      etapa(CONFIRMADO, rotuloDaEtapa(CONFIRMADO), "confirmou que vem", "📞", "phone-call", "#0891b2", "#e3f6f9"),
      etapa(COMPARECEU, rotuloDaEtapa(COMPARECEU), "compareceu à avaliação", "✅", "user-check", "#059669", "#e3f7ef"),
    ],
  },
  {
    tit: "Depois da consulta",
    itens: [
      etapa(POS_CONSULTA, "Pós-consulta", "avaliou e está decidindo", "🩺", "stethoscope", "#9333ea", "#f5ecfe"),
      etapa(FECHOU, rotuloDaEtapa(FECHOU), "aceitou o plano de tratamento", "💰", "handshake", "#15803d", "#e4f6e9"),
      etapa(RESGATE, "Resgate", "voltar a chamar", "🔄", "refresh-ccw", "#ea580c", "#fff0e6"),
    ],
  },
  {
    tit: "Saída",
    itens: [
      etapa(FRIO, "Frio", "sem interesse agora", "❄️", "snowflake", "#64748b", "#eef1f5"),
      etapa(PERDIDO, "Perdido", "pergunta só o motivo", "✖", "circle-x", "#dc2626", "#fdecec"),
    ],
  },
];

/**
 * O 2º grupo do menu: o funil TRATAMENTO (atributo `etapa_tratamento`: Entrada, Em tratamento, Alta, Tratamento cancelado). Escolher uma grava `funil` = Tratamento + `etapa_tratamento`, o mesmo efeito do
 * funilMoverHandler (funil.controller.ts); NÃO cria valor em `etapa`. `confirma`: a RÉGUA observa Alta e Tratamento cancelado e manda mensagem ao paciente, então o menu pergunta antes (como o /funil, que exige `confirmar`).
 * Os 4 valores vêm de `PAPEIS_DO_TRATAMENTO` (chatwoot-etapas.ts); aqui só mora o que a tela tem a mais. Os ícones reaproveitam os do Lucide já acima (chaves `trat-*`).
 */
const [ENTRADA, EM_TRATAMENTO, ALTA, CANCELADO] = PAPEIS_DO_TRATAMENTO;
export const ETAPAS_TRATAMENTO_GRUPO: GrupoMolde = {
  tit: "Tratamento",
  itens: [
    etapa(ENTRADA, "Entrada", "fechou, vai começar", "🚪", "trat-entrada", "#4f46e5", "#eef0ff"),
    etapa(EM_TRATAMENTO, "Em tratamento", "fazendo as sessões", "🩹", "trat-em", "#059669", "#e3f7ef"),
    { ...etapa(ALTA, "Alta", "terminou o tratamento", "🎓", "trat-alta", "#15803d", "#e4f6e9"), confirma: true },
    { ...etapa(CANCELADO, "Tratamento cancelado", "parou e não volta", "⛔", "trat-cancelado", "#dc2626", "#fdecec"), confirma: true },
  ],
};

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
// os ícones do grupo TRATAMENTO reaproveitam os já desenhados (outro nome só para ter a própria cor no CSS)
ICONES_ETAPA['trat-entrada'] = ICONES_ETAPA['user-plus']!;
ICONES_ETAPA['trat-em'] = ICONES_ETAPA['stethoscope']!;
ICONES_ETAPA['trat-alta'] = ICONES_ETAPA['user-check']!;
ICONES_ETAPA['trat-cancelado'] = ICONES_ETAPA['circle-x']!;

const P = 'html[data-dd-wa]';
const M = `${P} [data-dd-wa-etapa]>.menu`;
const CHECK = ICONES_ETAPA['check'];

const porIcone = [...ETAPAS_GRUPOS, ETAPAS_TRATAMENTO_GRUPO].flatMap((g) => g.itens).map((x) =>
  `${M} button[data-ico="${x.ico}"]{--dd-etp-cor:${x.cor};--dd-etp-fundo:${x.fundo}}\n${M} button[data-ico="${x.ico}"] .dd-etp-ic::after{-webkit-mask:${ICONES_ETAPA[x.ico]} center/contain no-repeat;mask:${ICONES_ETAPA[x.ico]} center/contain no-repeat}`).join('\n');

/** O CSS do menu (entra no CSS do modo, escopo `html[data-dd-wa]`). Sem barra invertida; imagens só data:. */
export const CSS_MENU_ETAPAS = `
${M}{width:288px;min-width:288px;max-height:calc(100vh - 90px);overflow-y:auto;padding:6px;border-radius:16px;box-shadow:0 12px 32px rgba(11,20,26,.14),0 2px 6px rgba(11,20,26,.06);scrollbar-width:thin;transform-origin:top right;animation:ddEtpAbre .22s cubic-bezier(.2,.9,.25,1)}
@keyframes ddEtpAbre{from{opacity:0;transform:translateY(-6px) scale(.97)}}
${M} > .tit{display:flex;align-items:baseline;justify-content:space-between;padding:8px 10px 6px;font-size:14px;font-weight:600;line-height:18px}
${M} > .tit .dd-etp-agora{font-size:11.5px;font-weight:500;color:var(--dd-wa-texto2)}
${M} .dd-etp-grupo{margin:4px 0 0;padding:8px 10px 4px;border-top:1px solid var(--dd-wa-linha);color:var(--dd-wa-texto2);font-size:10.5px;font-weight:600;line-height:14px;letter-spacing:.07em;text-transform:uppercase}
${M} > .tit + .dd-etp-grupo{border-top:0;margin-top:0}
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
