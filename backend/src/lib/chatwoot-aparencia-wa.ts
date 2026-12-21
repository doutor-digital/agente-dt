/**
 * Aparência «WhatsApp Web» do CRM (Chatwoot 4.19.1, conta com o modo WhatsApp ligado) — aprovada pelo João ao vivo em 08/12/2026 (prévia: previa-whatsapp-web.js).
 *
 * Vale para TODOS nas contas do modo WhatsApp, sem volta (decisão do João em 11/12/2026: «novo para todos, sem volta»). Até 11/12 era opcional, por uma chave
 * «Atual | WhatsApp Web» no menu do perfil e o localStorage `dd-aparencia`; a chave saiu e o valor guardado (inclusive «atual») não conta mais.
 * O item «Aparência» do menu do perfil (logo depois de «Alterar Tema») ficou só como lugar da chave «Tema: Claro | Escuro» (chatwoot-aparencia-tema.ts) e do «Instalar no celular».
 *
 * Tudo aqui só vale com `html[data-dd-wap]` E `html[data-dd-wa]` (o modo WhatsApp): sem um dos dois a tela é a de hoje. O JS (dentro do bloco do modo WhatsApp, em
 * `chatwoot-modo-whatsapp.ts`) só liga/desliga o atributo, marca o cabeçalho, põe a busca em pílula e o «rabinho» do 1º balão de cada sequência. Nada é gravado no Chatwoot.
 *
 * O visual é claro: com o tema escuro do Chatwoot (`body.dark`) o atributo não é ligado (o CSS foi desenhado para fundo claro; misturar com o escuro deixaria texto claro em fundo branco).
 *
 * Cuidados que já custaram caro na prévia (cada um tem teste):
 *  - NÃO mexer no `font-size` dos filhos da hora (o modo esconde a data longa com isso);
 *  - NÃO trocar a grade do balão por `display:block` (o `max-width` vira 65 % de 200 px e o «!» de falha sai do lugar); só a coluna do avatar some;
 *  - respeitar o `margin-top` de `[data-dd-dia]` (44 px). O de `[data-dd-rotulo]` (24 px) saiu: o nome de quem escreveu agora é a 1ª linha DENTRO do balão e a pílula não existe mais, então o vão de 24 px (e os 22 px que o chatwoot-rotulo-robo põe sem escopo) ficava vazio em cima do 1º balão de cada autor: o balão com autor tem o mesmo respiro de início de sequência (10 px);
 *  - o trilho só fica claro vencendo `aside.bg-n-background.z-40.dark` (o tema azul-marinho do menu do Chatwoot);
 *  - a altura do editor vem de `.resizable-editor-split` (clamp em 7.5rem): os pais dentro de `.reply-box__top` soltam a altura;
 *  - NÃO restilizar os botões de `[data-dd-pausar]` (a etiqueta «Sofia respondendo» deforma);
 *  - `\/` dentro de template literal vira `/` e derruba a regra inteira: usa-se `[class*="group/avatar"]`.
 */

/** A logo DD colorida (64×64), embutida: sem endereço, sem rede. */
export const LOGO_DD_BASE64 = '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';

/** O ladrilho do fundo da conversa (360×360): desenhos de linha azul + a logo DD colorida (5 vezes, 30 % de opacidade). */
const svgFundo = `<svg xmlns='http://www.w3.org/2000/svg' width='360' height='360' viewBox='0 0 360 360'><defs><image id='lg' width='26' height='26' href='data:image/png;base64,${LOGO_DD_BASE64}'/></defs><g fill='none' stroke='#1d4f8a' stroke-opacity='.13' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'><g transform='translate(10.0 6.9) rotate(-21 12.5 12.5) scale(1.05)'><path d='M4 5h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z'/></g><path d='M41.1 -0.1h6M44.1 -3.1v6'/><g transform='translate(60.3 6.6) rotate(-13 11.7 11.7) scale(0.98)'><path d='M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z'/></g><g transform='translate(107.0 13.3) rotate(7 13.6 13.6) scale(1.13)'><path d='M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.5 6.7 19.4l1.2-6-4.5-4.1 6-.7z'/></g><g transform='translate(161.7 16.9) rotate(-14 10.4 10.4) scale(0.86)'><rect x='7' y='2' width='10' height='20' rx='2'/><path d='M11 18h2'/></g><g transform='translate(212.7 12.1) rotate(4 12.1 12.1) scale(1.01)'><circle cx='12' cy='12' r='9'/><path d='M12 7v5l3 2'/></g><g transform='translate(314.8 17.3) rotate(6 12.2 12.2) scale(1.02)'><rect x='3' y='5' width='18' height='16' rx='2'/><path d='M3 10h18M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2'/></g><circle cx='348.6' cy='49.1' r='2.5'/><g transform='translate(12.4 61.8) rotate(14 10.8 10.8) scale(0.90)'><path d='M2 13l4 4 8-9M10 17l1 0 9-9'/></g><path d='M41.8 92.2h6M44.8 89.2v6'/><g transform='translate(116.4 71.0) rotate(-1 10.7 10.7) scale(0.90)'><path d='M6 3v6a5 5 0 0 0 10 0V3M11 14v2a4 4 0 0 0 8 0v-2'/><circle cx='19' cy='12' r='2'/></g><circle cx='105.5' cy='101.3' r='2.0'/><g transform='translate(169.5 72.0) rotate(-20 10.4 10.4) scale(0.87)'><rect x='8' y='2' width='8' height='4' rx='2'/><rect x='7' y='8' width='10' height='4' rx='2'/><rect x='7.5' y='14' width='9' height='4' rx='2'/><rect x='8.5' y='20' width='7' height='3' rx='1.5'/></g><path d='M155.3 62.9h6M158.3 59.9v6'/><g transform='translate(215.3 65.9) rotate(-3 12.7 12.7) scale(1.05)'><path d='M12 5v14M5 12h14'/></g><g transform='translate(276.2 60.8) rotate(-7 13.6 13.6) scale(1.13)'><circle cx='12' cy='12' r='9'/><path d='M8 14s1.5 2 4 2 4-2 4-2M9 9.5h.01M15 9.5h.01'/></g><g transform='translate(322.9 60.8) rotate(12 11.2 11.2) scale(0.94)'><path d='M9 18V5l11-2v13'/><circle cx='6' cy='18' r='3'/><circle cx='17' cy='16' r='3'/></g><circle cx='355.8' cy='52.5' r='2.0'/><g transform='translate(10.0 110.3) rotate(3 11.7 11.7) scale(0.98)'><rect x='3' y='7' width='18' height='13' rx='2'/><path d='M8 7l2-3h4l2 3'/><circle cx='12' cy='13.5' r='3.5'/></g><g transform='translate(74.3 120.3) rotate(-13 11.6 11.6) scale(0.96)'><path d='M5 19c0-8 6-14 15-14 0 9-6 15-14 15M5 19l8-8'/></g><path d='M61.3 112.3h6M64.3 109.3v6'/><g transform='translate(108.9 123.7) rotate(-11 10.9 10.9) scale(0.90)'><circle cx='12' cy='12' r='4'/><path d='M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4'/></g><path d='M138.4 154.1h6M141.4 151.1v6'/><g transform='translate(171.0 116.4) rotate(9 12.4 12.4) scale(1.04)'><path d='M4 8h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 9h2a2 2 0 0 1 0 4h-2M8 2v3M12 2v3'/></g><circle cx='205.0' cy='148.4' r='1.7'/><g transform='translate(223.4 110.2) rotate(-15 10.4 10.4) scale(0.87)'><path d='M22 2L11 13M22 2l-7 20-4-9-9-4z'/></g><circle cx='255.4' cy='101.1' r='2.2'/><g transform='translate(271.1 124.2) rotate(-21 12.4 12.4) scale(1.03)'><rect x='9' y='2' width='6' height='12' rx='3'/><path d='M5 11a7 7 0 0 0 14 0M12 18v4'/></g><path d='M302.1 117.1h6M305.1 114.1v6'/><g transform='translate(330.6 118.5) rotate(-19 11.9 11.9) scale(0.99)'><path d='M12 22s7-6.1 7-12a7 7 0 0 0-14 0c0 5.9 7 12 7 12z'/><circle cx='12' cy='10' r='2.5'/></g><circle cx='364.1' cy='150.0' r='1.7'/><g transform='translate(7.4 166.0) rotate(16 11.2 11.2) scale(0.93)'><path d='M12 3v5M12 16v5M3 12h5M16 12h5'/></g><path d='M-6.0 157.6h6M-3.0 154.6v6'/><g transform='translate(65.5 161.5) rotate(-24 12.2 12.2) scale(1.01)'><path d='M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9a4.5 4.5 0 0 0 1 9z'/></g><path d='M53.1 193.2h6M56.1 190.2v6'/><g transform='translate(124.9 166.4) rotate(2 11.0 11.0) scale(0.92)'><path d='M10.5 3.5a5 5 0 0 1 7 7l-7 7a5 5 0 0 1-7-7zM7 10l7 7'/></g><path d='M111.3 157.9h6M114.3 154.9v6'/><g transform='translate(174.7 173.3) rotate(1 11.0 11.0) scale(0.92)'><path d='M4 5h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z'/></g><path d='M161.1 164.8h6M164.1 161.8v6'/><g transform='translate(277.0 172.6) rotate(24 11.5 11.5) scale(0.95)'><path d='M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z'/></g><circle cx='266.8' cy='164.5' r='1.9'/><g transform='translate(321.6 176.3) rotate(-25 12.4 12.4) scale(1.03)'><path d='M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.5 6.7 19.4l1.2-6-4.5-4.1 6-.7z'/></g><g transform='translate(9.7 220.8) rotate(-19 13.2 13.2) scale(1.10)'><rect x='7' y='2' width='10' height='20' rx='2'/><path d='M11 18h2'/></g><path d='M-1.7 253.5h6M1.3 250.5v6'/><g transform='translate(65.4 223.4) rotate(22 10.5 10.5) scale(0.88)'><circle cx='12' cy='12' r='9'/><path d='M12 7v5l3 2'/></g><g transform='translate(117.4 225.3) rotate(-17 10.5 10.5) scale(0.88)'><rect x='3' y='5' width='18' height='16' rx='2'/><path d='M3 10h18M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2'/></g><g transform='translate(159.6 221.2) rotate(8 11.9 11.9) scale(0.99)'><path d='M2 13l4 4 8-9M10 17l1 0 9-9'/></g><g transform='translate(219.6 217.4) rotate(-17 13.6 13.6) scale(1.13)'><path d='M6 3v6a5 5 0 0 0 10 0V3M11 14v2a4 4 0 0 0 8 0v-2'/><circle cx='19' cy='12' r='2'/></g><path d='M208.6 211.4h6M211.6 208.4v6'/><g transform='translate(274.0 211.4) rotate(-18 12.9 12.9) scale(1.07)'><rect x='8' y='2' width='8' height='4' rx='2'/><rect x='7' y='8' width='10' height='4' rx='2'/><rect x='7.5' y='14' width='9' height='4' rx='2'/><rect x='8.5' y='20' width='7' height='3' rx='1.5'/></g><g transform='translate(318.5 227.9) rotate(-14 10.3 10.3) scale(0.86)'><path d='M12 5v14M5 12h14'/></g><path d='M347.4 257.7h6M350.4 254.7v6'/><g transform='translate(18.9 262.1) rotate(20 12.9 12.9) scale(1.07)'><circle cx='12' cy='12' r='9'/><path d='M8 14s1.5 2 4 2 4-2 4-2M9 9.5h.01M15 9.5h.01'/></g><g transform='translate(69.6 270.0) rotate(19 13.2 13.2) scale(1.10)'><path d='M9 18V5l11-2v13'/><circle cx='6' cy='18' r='3'/><circle cx='17' cy='16' r='3'/></g><path d='M58.2 263.6h6M61.2 260.6v6'/><g transform='translate(162.9 274.4) rotate(-22 10.6 10.6) scale(0.89)'><rect x='3' y='7' width='18' height='13' rx='2'/><path d='M8 7l2-3h4l2 3'/><circle cx='12' cy='13.5' r='3.5'/></g><g transform='translate(219.0 269.5) rotate(19 13.0 13.0) scale(1.08)'><path d='M5 19c0-8 6-14 15-14 0 9-6 15-14 15M5 19l8-8'/></g><circle cx='210.4' cy='302.1' r='1.7'/><g transform='translate(268.6 260.9) rotate(-22 13.4 13.4) scale(1.12)'><circle cx='12' cy='12' r='4'/><path d='M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4'/></g><circle cx='260.4' cy='293.9' r='2.1'/><g transform='translate(321.2 278.1) rotate(19 12.7 12.7) scale(1.06)'><path d='M4 8h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 9h2a2 2 0 0 1 0 4h-2M8 2v3M12 2v3'/></g><g transform='translate(7.8 321.8) rotate(17 13.6 13.6) scale(1.13)'><path d='M22 2L11 13M22 2l-7 20-4-9-9-4z'/></g><circle cx='-0.2' cy='354.9' r='1.7'/><g transform='translate(59.9 314.0) rotate(14 12.6 12.6) scale(1.05)'><rect x='9' y='2' width='6' height='12' rx='3'/><path d='M5 11a7 7 0 0 0 14 0M12 18v4'/></g><g transform='translate(109.8 325.6) rotate(-18 12.6 12.6) scale(1.05)'><path d='M12 22s7-6.1 7-12a7 7 0 0 0-14 0c0 5.9 7 12 7 12z'/><circle cx='12' cy='10' r='2.5'/></g><g transform='translate(174.8 315.6) rotate(-5 13.6 13.6) scale(1.14)'><path d='M12 3v5M12 16v5M3 12h5M16 12h5'/></g><path d='M163.8 309.7h6M166.8 306.7v6'/><g transform='translate(228.6 320.8) rotate(-7 11.7 11.7) scale(0.98)'><path d='M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9a4.5 4.5 0 0 0 1 9z'/></g><circle cx='261.9' cy='313.0' r='2.1'/><g transform='translate(274.5 320.1) rotate(-10 12.1 12.1) scale(1.01)'><path d='M10.5 3.5a5 5 0 0 1 7 7l-7 7a5 5 0 0 1-7-7zM7 10l7 7'/></g></g><g opacity='.30'><use href='#lg' x='272.4' y='4.9' width='27.4' height='27.4' transform='rotate(-9 286.1 18.6)'/><use href='#lg' x='66.3' y='58.4' width='29.9' height='29.9' transform='rotate(-11 81.3 73.3)'/><use href='#lg' x='217.1' y='160.7' width='27.6' height='27.6' transform='rotate(-4 230.9 174.5)'/><use href='#lg' x='119.2' y='270.5' width='28.7' height='28.7' transform='rotate(-10 133.5 284.8)'/><use href='#lg' x='314.6' y='329.1' width='25.4' height='25.4' transform='rotate(11 327.3 341.8)'/></g></svg>`;
const papel = `url("data:image/svg+xml,${encodeURIComponent(svgFundo)}")`;
const boneco = `url("data:image/svg+xml,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 212 212'><defs><clipPath id='c'><circle cx='106' cy='106' r='106'/></clipPath></defs><circle cx='106' cy='106' r='106' fill='#dfe5e7'/><g clip-path='url(#c)' fill='#fff'><circle cx='106' cy='86' r='40'/><path d='M30 212c4-46 40-74 76-74s72 28 76 74z'/></g></svg>")}")`;

/** O selo roxo «IA» (escolha do João): ícone do selo «Sofia atendendo» no cartão e das linhas da lista cujo resumo veio da IA. */
const seloIA = `url("data:image/svg+xml,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 26 16'><rect width='26' height='16' rx='5' fill='#7c3aed'/><text x='13' y='12' text-anchor='middle' font-family='Segoe UI,Arial,sans-serif' font-weight='700' font-size='10.5' fill='#fff'>IA</text></svg>")}")`;
// os dois tracinhos (✓✓) cinza do WhatsApp, antes do nome de quem mandou a nossa última mensagem na lista
const ticksWA = `url("data:image/svg+xml,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 11'><path fill='#8696a0' d='M11.07.65 10.4.12a.37.37 0 0 0-.52.06L4.5 7.07 2.1 4.86a.37.37 0 0 0-.52.02l-.48.5a.37.37 0 0 0 .02.53l3.13 2.9c.16.14.41.12.54-.05L11.13 1.2a.37.37 0 0 0-.06-.55Zm3.9 0-.67-.53a.37.37 0 0 0-.52.06L8.4 7.07l-.86-.8-.98 1.24 1.48 1.37c.16.14.41.12.54-.05L15.03 1.2a.37.37 0 0 0-.06-.55Z'/></svg>")}")`;
/** Os tracinhos do visto na lista (15/12): ✓✓ azul = lido, ✓ cinza = só saiu; entregue (✓✓ cinza) é o `ticksWA` de sempre. Mesmo desenho do `ticksWA`, só a cor e o 1º tracinho. */
const TICK_D1 = 'M11.07.65 10.4.12a.37.37 0 0 0-.52.06L4.5 7.07 2.1 4.86a.37.37 0 0 0-.52.02l-.48.5a.37.37 0 0 0 .02.53l3.13 2.9c.16.14.41.12.54-.05L11.13 1.2a.37.37 0 0 0-.06-.55Z';
const TICK_D2 = 'm3.9 0-.67-.53a.37.37 0 0 0-.52.06L8.4 7.07l-.86-.8-.98 1.24 1.48 1.37c.16.14.41.12.54-.05L15.03 1.2a.37.37 0 0 0-.06-.55Z';
const tique = (cor: string, dois: boolean): string => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 11'><path fill='${cor}' d='${TICK_D1}${dois ? TICK_D2 : ''}'/></svg>`)}")`;
const ticksAzul = tique('#53bdeb', true);
/** A setinha ⌄ cinza do canto do balão (abre o menu nativo: Responder, Copiar, Traduzir…). */
const setaBalao = `url("data:image/svg+xml,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><path fill='#8696a0' d='M7.4 8.6 12 13.2l4.6-4.6L18 10l-6 6-6-6z'/></svg>")}")`;
const tickUm = tique('#8696a0', false);

/** Os ícones do botão redondo da Sofia no cabeçalho: pausa (lilás, enquanto ela atende) e «play» (âmbar, enquanto está pausada). */
const svgUrl = (corpo: string): string => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'>${corpo}</svg>`)}")`;
/** Ícones Lucide (ISC) do topo da conversa (versão «Botão claro»): robô roxo ao lado de «Sofia atendendo», pausa roxa e play verde dentro do botão escrito, robô branco no selinho do rosto; a pausa branca é do selinho âmbar. */
const ROBO_ROXO = `url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%236d28d9%22%20stroke-width%3D%222.2%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Cpath%20d%3D%22M12%208V4H8%22%20%2F%3E%3Crect%20width%3D%2216%22%20height%3D%2212%22%20x%3D%224%22%20y%3D%228%22%20rx%3D%222%22%20%2F%3E%3Cpath%20d%3D%22M2%2014h2%22%20%2F%3E%3Cpath%20d%3D%22M20%2014h2%22%20%2F%3E%3Cpath%20d%3D%22M15%2013v2%22%20%2F%3E%3Cpath%20d%3D%22M9%2013v2%22%20%2F%3E%3C%2Fsvg%3E")`;
const PAUSA_BOTAO = `url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22%236d28d9%22%20stroke%3D%22%236d28d9%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Crect%20x%3D%2214%22%20y%3D%223%22%20width%3D%225%22%20height%3D%2218%22%20rx%3D%221%22%20%2F%3E%3Crect%20x%3D%225%22%20y%3D%223%22%20width%3D%225%22%20height%3D%2218%22%20rx%3D%221%22%20%2F%3E%3C%2Fsvg%3E")`;
const PLAY_VERDE = `url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22%2315803d%22%20stroke%3D%22%2315803d%22%20stroke-width%3D%222%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Cpath%20d%3D%22M5%205a2%202%200%200%201%203.008-1.728l11.997%206.998a2%202%200%200%201%20.003%203.458l-12%207A2%202%200%200%201%205%2019z%22%20%2F%3E%3C%2Fsvg%3E")`;
const ROBO_BRANCO = `url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23ffffff%22%20stroke-width%3D%222.2%22%20stroke-linecap%3D%22round%22%20stroke-linejoin%3D%22round%22%20%3E%3Cpath%20d%3D%22M12%208V4H8%22%20%2F%3E%3Crect%20width%3D%2216%22%20height%3D%2212%22%20x%3D%224%22%20y%3D%228%22%20rx%3D%222%22%20%2F%3E%3Cpath%20d%3D%22M2%2014h2%22%20%2F%3E%3Cpath%20d%3D%22M20%2014h2%22%20%2F%3E%3Cpath%20d%3D%22M15%2013v2%22%20%2F%3E%3Cpath%20d%3D%22M9%2013v2%22%20%2F%3E%3C%2Fsvg%3E")`;
const PAUSA_BRANCA = svgUrl("<g fill='#ffffff' stroke='#ffffff' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><rect x='14' y='3' width='5' height='18' rx='1'/><rect x='5' y='3' width='5' height='18' rx='1'/></g>");

/** Os ícones de linha da tela «Dados do contato» (celular): seta, telefone, lista de tarefas, lápis e relógio (máscaras/fundos embutidos, sem rede). */
const linha = (d: string): string => svgUrl2(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='#111b21' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>${d}</svg>`);
const svgUrl2 = (x: string): string => `url("data:image/svg+xml,${encodeURIComponent(x)}")`;
const seta = linha("<path d='M19 12H5'/><path d='M12 19l-7-7 7-7'/>");
const fone = linha("<path d='M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.8 2z'/>");
const icoLista = linha("<path d='M9 6h11'/><path d='M9 12h11'/><path d='M9 18h11'/><path d='M4 6l1 1 2-2'/><path d='M4 12l1 1 2-2'/><path d='M4 18l1 1 2-2'/>");
const relogio = linha("<circle cx='12' cy='12' r='9'/><path d='M12 7v5l3 2'/>");

const R = 'html[data-dd-wa]';
/** Toda regra do visual começa aqui: sem `data-dd-wap` (tema escuro do próprio Chatwoot) ou sem o modo WhatsApp, nada muda. */
const P = 'html[data-dd-wap][data-dd-wa]';

/** O CSS do visual «WhatsApp Web» (uma regra por linha). Os únicos `url(...)` são imagens EMBUTIDAS (data:). */
export const CSS_APARENCIA_WA = `${P}{--dd-wa-fonte:"Inter","InterVariable","Segoe UI",Helvetica,Arial,sans-serif;--wa-verde:#1daa61;--wa-verde-esc:#008069;--wa-in:#fff;--wa-out:#d9fdd3;--wa-txt:#111b21;--wa-sub:#667781;--wa-ic:#54656f;--wa-cinza:#f0f2f5;--wa-linha:#e9edef;--wa-borda:#d1d7db}
${P} body,${P} #app,${P} #app *{font-family:var(--dd-wa-fonte)!important}
${P} [class*="i-lucide"],${P} [class*="i-ph-"]{font-family:inherit}

/* trilho da esquerda (como a barra de ícones do WhatsApp Web) */
${P} aside{background:var(--wa-cinza)!important;border-right:1px solid var(--wa-borda)!important;color:var(--wa-ic)!important}
${P} aside a,${P} aside button,${P} aside span:not(.select-none){color:var(--wa-ic)!important}
${P} aside[data-wap-fechado] a{border-radius:50%!important}
${P} aside:not([data-wap-fechado]) a{border-radius:8px!important}
${P} aside a:hover{background:rgba(11,20,26,.08)!important}
${P} aside a.router-link-active,${P} aside a[aria-current]{background:rgba(11,20,26,.10)!important;color:var(--wa-txt)!important}

/* lista de conversas */
${P} .conversations-list-wrap{background:#fff!important;border-right:1px solid var(--wa-borda)!important}
${P} .conversations-list-wrap h1{color:var(--wa-txt)!important;font-size:20px!important;font-weight:600!important;letter-spacing:-.2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
${P} .conversations-list-wrap h1 + span{display:none!important}
${P} .conversations-list-wrap > div:first-child button{background:transparent!important;border:0!important;box-shadow:none!important;color:var(--wa-ic)!important;border-radius:50%!important}
${P} .conversations-list-wrap > div:first-child button:hover{background:rgba(11,20,26,.08)!important}
${R} [data-wap-busca]{display:none}
${P} [data-wap-busca]{display:flex;align-items:center;gap:14px;margin:2px 12px 8px;height:40px;padding:0 14px;border-radius:20px;background:var(--wa-cinza);color:var(--wa-sub);font-size:15px;cursor:text;user-select:none}
${P} [data-wap-busca]:hover{background:#e9edef}
${P} [data-wap-busca] svg{flex:none}
${P} .conversations-list-wrap > div.border-b{border:0!important}
${P} .conversations-list .relative.flex.items-start{min-height:72px;align-items:center!important;padding-left:13px!important;padding-right:15px!important;background:#fff;cursor:pointer}
${P} .conversations-list .relative.flex.items-start:hover{background:#f5f6f6!important}
${P} .conversations-list .active .relative.flex.items-start,${P} .conversations-list .relative.flex.items-start.active,${P} .conversations-list .selected .relative.flex.items-start{background:var(--wa-cinza)!important}
${P} .conversations-list .relative.flex.items-start > span:first-child,${P} .conversations-list .relative.flex.items-start > span:first-child > span{width:49px!important;height:49px!important;border-radius:50%!important;font-size:17px}
${P} .conversations-list .relative.flex.items-start [class*="border-b"]{border-color:var(--wa-linha)!important}
${P} .conversations-list .relative.flex.items-start h4,${P} .conversations-list .relative.flex.items-start .text-sm.font-medium,${P} .conversations-list .relative.flex.items-start [class*="font-medium"]{font-size:17px!important;font-weight:400!important;color:var(--wa-txt)!important}
${P} .conversations-list .relative.flex.items-start p,${P} .conversations-list .relative.flex.items-start [class*="text-n-slate-11"]{font-size:14px!important;color:var(--wa-sub)!important}

/* cabeçalho da conversa */
${P} .conversation-details-wrap{background:#e3eefb!important}
${P} [data-wap-cab]{background:var(--wa-cinza)!important;min-height:60px;border-bottom:1px solid var(--wa-linha)!important;border-left:1px solid var(--wa-borda)!important}
${P} [data-wap-cab] span.text-sm.font-medium.truncate{font-size:16px!important;font-weight:500!important;color:var(--wa-txt)!important}
${P} [data-wap-cab] .conversation--header--actions,${P} [data-wap-cab] .conversation--header--actions *{font-size:13px!important;color:var(--wa-sub)!important}
/* pílula da consulta perdida («Faltou», «Desmarcou», «Remarcou»; aprovada em 14/12): a regra de cima pinta TODO filho da linha de cinza com !important; estas têm um seletor a mais (o atributo da pílula e o do tom) e vencem. O tamanho do texto é o da pílula (12 px) */
${P} [data-wap-cab] .conversation--header--actions [data-dd-wa-sit-pilula][data-tom]{font-size:12px!important}
${P} [data-wap-cab] .conversation--header--actions [data-dd-wa-sit-pilula][data-tom="vermelho"]{color:#b42318!important}
${P} [data-wap-cab] .conversation--header--actions [data-dd-wa-sit-pilula][data-tom="ambar"]{color:#9a5b00!important}
${P} [data-wap-cab] [class*="group/avatar"] > span{width:40px!important;height:40px!important;border-radius:50%!important}
${P} [data-wap-cab] button{background:transparent!important;border-color:transparent!important;box-shadow:none!important;color:var(--wa-ic)!important;border-radius:20px!important}
${P} [data-wap-cab] button:hover{background:rgba(11,20,26,.08)!important}
${P} [data-wap-cab] .resolve-actions > div{box-shadow:none!important}

/* faixa da Sofia: discreta, como os avisos do WhatsApp */
${P} [data-dd-pausar]{background:#fff!important;border:0!important;border-bottom:1px solid var(--wa-linha)!important;box-shadow:none!important;color:var(--wa-ic)!important}

/* fundo do chat: bege com desenhos */
${P} :has(> ul.conversation-panel),${P} ul.conversation-panel{background-color:#e3eefb!important;background-image:linear-gradient(rgba(227,238,251,.66),rgba(227,238,251,.66)),${papel}!important;background-size:360px 360px!important;background-repeat:repeat!important}
${P} ul.conversation-panel{padding-left:6%!important;padding-right:6%!important}
${P} .message-bubble-container{margin-bottom:2px!important}
${P} .message-bubble-container[data-wap-inicio]:not([data-dd-dia]),${P} .message-bubble-container[data-dd-rotulo]:not([data-dd-dia]){margin-top:10px!important}
${P} .message-bubble-container[data-dd-dia],${P} .message-bubble-container[data-dd-dia][data-dd-rotulo]{margin-top:44px!important}
${P} .message-bubble-container[data-dd-dia][data-dd-rotulo]::after{top:-34px!important}
/* o selo de quem escreveu (Sofia, Robô, equipe) deixou de ser uma pílula em cima do balão: virou a 1ª linha DENTRO do balão (ver chatwoot-aparencia-aperfeicoar.ts) */
${P} .message-bubble-container [class*="grid-area:avatar"]{visibility:hidden!important}
${P} .message-bubble-container > .grid[class*="grid-cols-[1fr_24px]"]{grid-template-columns:1fr 0!important;column-gap:0!important}

/* balões */
${P} .left-bubble,${P} .right-bubble{border-radius:7.5px!important;box-shadow:0 1px .5px rgba(11,20,26,.13)!important;border:0!important;padding:6px 7px 8px 9px!important;color:var(--wa-txt)!important;position:relative;overflow:visible!important}
${P} .left-bubble{background:var(--wa-in)!important}
/* texto ocupa a bolha; hora e 👍👎 descem para o canto, como no WhatsApp (a bolha é flex em linha: sem isto o texto fica com ~90 px e quebra palavra por palavra) */
${P} :is(.left-bubble,.right-bubble){flex-wrap:wrap!important;align-items:flex-end!important;column-gap:6px!important;row-gap:2px!important}
${P} :is(.left-bubble,.right-bubble) > div.flex-col{flex:1 1 auto!important;min-width:0!important;max-width:100%!important}
${P} :is(.left-bubble,.right-bubble) > div.text-xs{margin-left:auto!important;flex:none!important}
${P} :is(.left-bubble,.right-bubble) > [data-dd-aval]{flex:none!important}
${P} .right-bubble:not([class~="bg-n-solid-amber"]){background:var(--wa-out)!important}
${P} .right-bubble[class~="bg-n-solid-amber"]{background:#fff5c4!important;color:#54656f!important}
${P} .left-bubble .overflow-hidden,${P} .right-bubble .overflow-hidden{font-size:14.2px!important;line-height:19px!important}
${P} .left-bubble > div.text-xs,${P} .right-bubble > div.text-xs{color:var(--wa-sub)!important}
${P} .right-bubble .i-lucide-check-check[class*="7EB6FF"]{color:#53bdeb!important}
${P} .right-bubble .i-lucide-check-check:not([class*="7EB6FF"]),${P} .right-bubble .i-lucide-check:not([class*="7EB6FF"]){color:#8696a0!important}
${P} .left-bubble[data-wap-rabo]{border-top-left-radius:0!important}
${P} .right-bubble[data-wap-rabo]{border-top-right-radius:0!important}
${P} .left-bubble[data-wap-rabo]::after,${P} .right-bubble[data-wap-rabo]::after{content:"";position:absolute;top:0;width:8px;height:13px;background:inherit}
${P} .left-bubble[data-wap-rabo]::after{left:-8px;clip-path:polygon(0 0,100% 0,100% 100%)}
${P} .right-bubble[data-wap-rabo]::after{right:-8px;clip-path:polygon(0 0,100% 0,0 100%)}

/* avisos do sistema e separador de dia */
${P} [data-bubble-name="activity"]{background:#fff!important;color:var(--wa-ic)!important;border:0!important;border-radius:7.5px!important;box-shadow:0 1px .5px rgba(11,20,26,.13)!important;font-size:12.5px!important;padding:5px 12px 6px!important}
${P} [data-bubble-name="activity"] *{font-weight:400!important;color:var(--wa-ic)!important}

/* rodapé: caixa de escrever em pílula, como o WhatsApp */
${P} :has(> .reply-box){background:var(--wa-cinza)!important}
${P} .reply-box{background:var(--wa-cinza)!important;border:0!important;border-radius:0!important;box-shadow:none!important;margin:0!important}
${P} .reply-box > div:first-child{height:38px!important}
${P} .reply-box__top{background:#fff!important;border-radius:24px!important;margin:0 12px!important;padding:3px 16px!important;min-height:44px;box-shadow:none!important}
${P} .reply-box__top .ProseMirror{font-size:15px!important;color:var(--wa-txt)!important}
${P} .reply-box > div.flex.justify-between.p-3{padding:6px 12px 8px!important}
${P} .reply-box button:not([data-dd-enviar]):not([type=submit]){border-radius:20px!important}
${P} :is([data-dd-enviar],.reply-box .right-wrap button[type=submit]){background:var(--wa-verde)!important;border-color:var(--wa-verde)!important;color:#fff!important;border-radius:22px!important;font-weight:500!important}
${P} :is([data-dd-enviar],.reply-box .right-wrap button[type=submit]):disabled{background:#a7d8b8!important;border-color:#a7d8b8!important}


/* v2: trilho claro (vence o tema escuro do menu) */
${P} aside.bg-n-background,${P} aside.bg-n-background.z-40.dark{background:var(--wa-cinza)!important;border-color:var(--wa-borda)!important;--background-color:240 242 245}
${P} aside.bg-n-background.dark nav a,${P} aside.bg-n-background.dark nav [class*="i-lucide"],${P} aside.bg-n-background.dark nav [class*="i-ph"],${P} aside.bg-n-background.dark > button,${P} aside.bg-n-background.dark section > div > a,${P} aside.bg-n-background.dark section > div > a *{color:var(--wa-ic)!important}
${P} aside .n-dropdown-body{background:#fff!important;border:1px solid var(--wa-linha)!important;box-shadow:0 2px 5px rgba(11,20,26,.26),0 2px 10px rgba(11,20,26,.16)!important;border-radius:12px!important;backdrop-filter:none!important}
${P} aside .n-dropdown-body,${P} aside .n-dropdown-body *:not(.seg button[data-on]){color:#3b4a54!important}
${P} aside .n-dropdown-body button:not([role=switch]):not(.seg button){background:transparent!important}
${P} aside .n-dropdown-body li button:hover,${P} aside .n-dropdown-body .lin:hover{background:#f5f6f6!important}
${P} aside .n-dropdown-body .border-n-strong{border-color:var(--wa-linha)!important}
${P} aside.bg-n-background.dark .bg-n-alpha-2{background:rgba(11,20,26,.10)!important;color:var(--wa-txt)!important}
${P} aside.bg-n-background.dark a:hover{background:rgba(11,20,26,.06)!important}

/* abas Minhas / Não atribuídas / Todos como os chips do WhatsApp */
${P} .conversations-list-wrap > div.border-b{padding:0 12px 6px!important;margin:0!important}
${P} .conversations-list-wrap > div.border-b ul{padding:0!important;gap:8px;border:0!important}
${P} .conversations-list-wrap > div.border-b li{margin:0!important}
${P} .conversations-list-wrap > div.border-b li a{background:var(--wa-cinza)!important;color:var(--wa-ic)!important;border-radius:16px!important;padding:5px 12px!important;font-size:14px!important;font-weight:400!important}
${P} .conversations-list-wrap > div.border-b li a:hover{background:#e9edef!important}
${P} .conversations-list-wrap > div.border-b li a.text-n-blue-11{background:#d9fdd3!important;color:#008069!important;font-weight:500!important}
${P} .conversations-list-wrap > div.border-b li a::after{display:none!important}
${P} .conversations-list-wrap > div.border-b li a span{background:transparent!important;color:inherit!important}

/* Etapa e Tarefas: texto simples, sem moldura, como os ícones do topo do WhatsApp */
${P} [data-dd-wa-etapa] .abre,${P} .conversation-details-wrap > div.border-b a{border:0!important;box-shadow:none!important;background:transparent!important;color:var(--wa-ic)!important;border-radius:20px!important}
${P} [data-dd-wa-etapa] .abre:hover,${P} .conversation-details-wrap > div.border-b a:hover{background:rgba(11,20,26,.08)!important}
${P} .conversation-details-wrap > div.border-b{background:var(--wa-cinza)!important;border-color:var(--wa-linha)!important}

/* rodapé numa linha só: ícones | pílula | enviar */
${P} .reply-box{display:grid!important;grid-template-columns:auto minmax(0,1fr) auto;align-items:end;column-gap:8px;padding:4px 14px 10px!important}
${P} .reply-box > div:first-child{grid-column:1/-1;height:32px!important;padding:0 2px!important}
${P} .reply-box > .reply-box__top{grid-column:2;grid-row:2;margin:0!important;min-height:44px!important;display:flex;align-items:center}
${P} .reply-box > div.flex.justify-between.p-3{display:contents!important}
${P} .reply-box .left-wrap{grid-column:1;grid-row:2;display:flex!important;align-items:center;gap:2px;padding-bottom:4px}
${P} .reply-box .right-wrap{grid-column:3;grid-row:2;padding-bottom:1px}
${P} .reply-box .left-wrap button{background:transparent!important;border:0!important;color:var(--wa-ic)!important;width:40px;height:40px;justify-content:center;border-radius:50%!important}
${P} .reply-box .left-wrap button:hover{background:rgba(11,20,26,.08)!important}
${P} [data-dd-prontas] .r,${P} [data-dd-modelos] .r{display:none!important}
${P} .reply-box__top .resizable-editor-body,${P} .reply-box__top .ProseMirror{min-height:22px!important;height:auto!important;max-height:170px;overflow-y:auto}
${P} .reply-box__top > *{width:100%}
${P} :is([data-dd-enviar],.reply-box .right-wrap button[type=submit]){width:44px!important;height:44px!important;min-width:44px;padding:0!important;border-radius:50%!important;justify-content:center!important}
${P} :is([data-dd-enviar],.reply-box .right-wrap button[type=submit]) > span{display:none!important}
${P} :is([data-dd-enviar],.reply-box .right-wrap button[type=submit])::before{content:"";width:22px;height:22px;background:#fff;-webkit-mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M1.1 21.76 23.8 12.03 1.1 2.3l.01 7.91 13.62 1.82-13.62 1.81z'/%3E%3C/svg%3E") center/contain no-repeat;mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M1.1 21.76 23.8 12.03 1.1 2.3l.01 7.91 13.62 1.82-13.62 1.81z'/%3E%3C/svg%3E") center/contain no-repeat}

/* «Enviar por» no mesmo cinza do rodapé */
${P} [data-dd-via],${P} :has(> [data-dd-via]){background:var(--wa-cinza)!important}


/* v8: mais respiro no título da lista (pedido do João) */
${P} .conversations-list-wrap > div:first-child{height:auto!important;min-height:68px!important;padding:16px 16px 10px 20px!important;align-items:center!important}
${P} .conversations-list-wrap h1{line-height:28px!important}

/* v5: topo da lista */
${P} .conversations-list-wrap > div[data-wap-busca]{margin:6px 12px 10px!important;padding:0 14px!important;height:40px!important;border-radius:20px!important;background:var(--wa-cinza)!important}
${P} .conversations-list-wrap > div.border-b{margin-top:0!important;height:auto!important;padding:0 12px 8px!important}
${P} .conversations-list-wrap > div.border-b li a div.rounded-full{background:transparent!important;color:inherit!important;padding:0!important;margin-left:4px!important;font-weight:400!important}
${P} .conversations-list-wrap > div.border-b li a{height:32px!important;padding:0 12px!important;display:flex!important;align-items:center!important}
${P} .conversations-list-wrap > [data-dd-filtros]{padding:0 12px 8px!important;border:0!important}
${P} .conversations-list-wrap > [data-dd-filtros] a{height:32px!important;border-radius:16px!important}
${P} .conversations-list{padding-top:0!important;border-top:1px solid var(--wa-linha)!important}
${P} .conversations-list .relative.flex.items-start{margin:0!important;border-radius:0!important}
${P} .conversations-list .relative.flex.items-start:not(:hover){background:#fff!important}
${P} .conversations-list .active .relative.flex.items-start,${P} .conversations-list .relative.flex.items-start.active{background:var(--wa-cinza)!important}
/* item «Aparência» no menu do perfil: só guarda a linha «Tema» (chatwoot-aparencia-tema.ts); vazio, enquanto ela não entra, não ocupa espaço */
${R} [data-wap-menu]:empty{display:none!important}
${R} [data-wap-menu] .lin{display:flex;align-items:center;gap:12px;padding:8px;border-radius:8px;font-size:14px}

${R} [data-wap-instalar] .lin{display:flex;align-items:center;gap:12px;width:100%;min-height:44px;padding:8px;border:0;border-radius:8px;background:transparent;color:inherit;font-size:14px;text-align:left;cursor:pointer}
${R} [data-wap-instalar] .lin:hover{background:rgba(127,127,127,.14)}
${R} [data-wap-instalar] .lin:focus-visible{outline:2px solid #008069;outline-offset:2px}
${R} [data-wap-instalar] small{display:block;margin:0 8px 8px 36px;font-size:12.5px;line-height:1.4;opacity:.85}
${R} [data-wap-instalar] small[hidden]{display:none}
/* v6: caixa de escrever começa com 1 linha */
${P} .reply-box__top .resizable-editor-body,${P} .reply-box__top .ProseMirror{--editor-min-allowed:22px!important;--editor-height:22px!important;--editor-max-allowed:170px!important}
${P} .reply-box__top{min-height:44px!important;padding:8px 16px!important}
${P} .resizable-editor-wrapper .reply-box .reply-box__top .ProseMirror.resizable-editor-body{height:auto!important;min-height:22px!important;max-height:170px!important}
${P} :is([data-dd-enviar],.reply-box .right-wrap button[type=submit]){font-size:0!important;color:transparent!important}
${P} .reply-box__top .resizable-editor-split,${P} .reply-box__top .editor-mount,${P} .reply-box__top .ProseMirror-menubar-wrapper,${P} .reply-box__top > div{height:auto!important;min-height:0!important}
${P} .reply-box__top .ProseMirror{flex:0 0 auto!important}
${P} .reply-box__top .ProseMirror p{margin:0!important}
/* celular: pílula + enviar numa linha, ícones embaixo */
@media (max-width:767px){
${P} .reply-box{grid-template-columns:minmax(0,1fr) auto!important;padding:4px 8px 8px!important}
${P} .reply-box > .reply-box__top{grid-column:1!important;grid-row:2!important}
${P} .reply-box .right-wrap{grid-column:2!important;grid-row:2!important}
${P} .reply-box .left-wrap{grid-column:1/-1!important;grid-row:3!important;padding:4px 0 0!important}
${P} .reply-box .left-wrap button{width:36px;height:36px}
}
${P} .reply-box__top .input:not(.cursor-not-allowed) .ProseMirror p.empty-node::before{content:"Digite uma mensagem"!important}
${P} .reply-box__top .ProseMirror p.empty-node::before{white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important;display:block;max-width:100%;color:#8696a0!important}
${P} .reply-box__top .ProseMirror{scrollbar-width:thin}
/* fora das 24 h: botão claro «Escolher modelo» e a pílula inteira abre os modelos */
${P} .reply-box:has(.reply-box__top .cursor-not-allowed) :is([data-dd-modelos],[data-dd-wa-modelo-nativo]){width:auto!important;height:36px!important;padding:0 14px!important;border-radius:18px!important;background:#d9fdd3!important;color:#008069!important;font:500 14px var(--dd-wa-fonte)!important;gap:6px;display:inline-flex!important;align-items:center;white-space:nowrap;margin:0 4px 0 2px}
${P} .reply-box:has(.reply-box__top .cursor-not-allowed) [data-dd-modelos] .r{display:none!important}
${P} .reply-box:has(.reply-box__top .cursor-not-allowed) :is([data-dd-modelos],[data-dd-wa-modelo-nativo])::after{content:"Escolher modelo";color:#008069;font:500 14px var(--dd-wa-fonte)}
${P} .reply-box:has(.reply-box__top .cursor-not-allowed) :is([data-dd-modelos],[data-dd-wa-modelo-nativo]):hover{background:#c6f5be!important}
${P} .reply-box:has(.reply-box__top .cursor-not-allowed) .reply-box__top{cursor:pointer!important}
${P} .reply-box:has(.reply-box__top .cursor-not-allowed) .right-wrap{display:none!important}
${P} .reply-box__top .cursor-not-allowed .ProseMirror p.empty-node::before{content:"O paciente não escreve há mais de 24 h. Para falar com ele, clique aqui e escolha um modelo."!important}
/* trilho (menu fechado): ícones de linha, iguais, com o nome embaixo; o ativo ganha uma pílula na cor da marca; bolinha verde = conversas não lidas */
${P} aside [data-wap-canais]{display:flex;flex-direction:column;align-items:stretch;gap:12px;margin:12px 0;align-self:stretch;width:100%}
${P} aside [data-wap-canais][hidden]{display:none!important}
${P} aside [data-wap-canais] a,${P} aside [data-wap-canais] a:hover{display:flex!important;flex-direction:column;align-items:center;gap:3px;width:100%!important;margin:0!important;padding:0!important;border-radius:0!important;background:transparent!important;opacity:1!important;filter:none!important;cursor:pointer;text-decoration:none}
${P} aside [data-wap-canais] a[data-c=zap]{--wapt:#d9fdd3;--wapc:#008069}
${P} aside [data-wap-canais] a[data-c=ig]{--wapt:#fce7f1;--wapc:#c13584}
${P} aside [data-wap-canais] a[data-c=fb]{--wapt:#e5efff;--wapc:#1665d8}
${P} aside [data-wap-canais] a[data-c=ia]{--wapt:#ede9fe;--wapc:#6d28d9}
${P} aside [data-wap-canais] a .t{width:52px;height:32px;border-radius:16px;display:grid;place-items:center;background:transparent;color:#54656f!important;font-style:normal;opacity:1!important;transition:background .15s ease,color .15s ease}
${P} aside [data-wap-canais] a:hover .t{background:rgba(11,20,26,.06)}
${P} aside [data-wap-canais] a[data-on] .t{background:var(--wapt);color:var(--wapc)!important}
${P} aside [data-wap-canais] a .t{position:relative}
${P} aside [data-wap-canais] a .t[data-n]::after{content:attr(data-n);position:absolute;top:-3px;right:3px;min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:#25d366;color:#fff;font:600 11px/18px var(--dd-wa-fonte);text-align:center;box-shadow:0 0 0 2px var(--wa-cinza)}
${P} aside [data-wap-canais] a .t svg{width:22px!important;height:22px!important;flex:none;opacity:1!important;color:inherit!important}
${P} aside [data-wap-canais] a .t svg *{stroke:currentColor!important;fill:none!important}
${P} aside [data-wap-canais] a b{font:400 11px/1.15 var(--dd-wa-fonte)!important;color:#667781!important;white-space:nowrap;opacity:1!important}
${P} aside [data-wap-canais] a[data-on] b{color:var(--wapc)!important;font-weight:600!important}
${P} aside [data-wap-canais] a:focus-visible{outline:2px solid var(--wa-verde-esc);outline-offset:2px;border-radius:12px!important}
${P} aside [data-wap-canais] a[data-c=ia]{margin-top:2px!important;padding-top:12px!important;border-top:1px solid var(--wa-borda)!important;width:40px!important;align-self:center}
/* itens do próprio Chatwoot no trilho fechado (Contatos, Relatórios…): o mesmo desenho dos canais acima — pílula de 52×32, ícone de linha de 22 px cinza e o nome embaixo (o nome vem do data-dd-wa-nome que o modo WhatsApp grava); o ativo ganha a pílula cinza e o nome em negrito (João 11/12: «os de baixo estão diferentes»). Só com o menu FECHADO (sem data-dd-wa-menu no <html>): o data-wap-fechado é recalculado a cada 1 s e, sem isso, o ☰ aberto pegaria este desenho por até 1 s. Sem «display» aqui: itens que outras regras escondem (painel, #agente) continuam escondidos; os canais (li[data-wap-canais]) têm regra própria */
${P}:not([data-dd-wa-menu]) aside[data-wap-fechado] nav>ul>li:not([data-wap-canais])>a[data-dd-wa-nome]{flex-direction:column!important;align-items:center!important;gap:3px!important;width:100%!important;height:auto!important;min-height:0!important;margin:0!important;padding:0!important;border-radius:0!important;background:transparent!important;opacity:1!important;filter:none!important;box-shadow:none!important;outline:none!important}
${P}:not([data-dd-wa-menu]) aside[data-wap-fechado] nav>ul>li:not([data-wap-canais])>a[data-dd-wa-nome]>div:first-child{width:52px;height:32px;border-radius:16px;display:grid!important;place-items:center;background:transparent;color:#54656f!important;transition:background .15s ease,color .15s ease}
${P}:not([data-dd-wa-menu]) aside[data-wap-fechado] nav>ul>li:not([data-wap-canais])>a[data-dd-wa-nome]>div:first-child>:is(span,svg){width:22px!important;height:22px!important;color:inherit!important;opacity:1!important}
${P}:not([data-dd-wa-menu]) aside[data-wap-fechado] nav>ul>li:not([data-wap-canais])>a[data-dd-wa-nome]>div:first-child>svg *{stroke:currentColor!important}
${P}:not([data-dd-wa-menu]) aside[data-wap-fechado] nav>ul>li:not([data-wap-canais])>a[data-dd-wa-nome]>div:nth-child(2){display:none!important}
${P}:not([data-dd-wa-menu]) aside[data-wap-fechado] nav>ul>li:not([data-wap-canais])>a[data-dd-wa-nome]::after{content:attr(data-dd-wa-nome);font:400 11px/1.15 var(--dd-wa-fonte);color:#667781;white-space:nowrap}
/* «Conversas» com o contador vermelho da barra por papel (chatwoot-modo-whatsapp.ts: a bolinha mora no ::after do mesmo <a>): o ::after fica com o nome e a bolinha passa para o ::before, no canto da pílula */
${P}:not([data-dd-wa-menu]) aside[data-wap-fechado] nav>ul>li:has(a[data-dd-conta])>a[data-dd-wa-nome]::after{position:static!important;width:auto!important;height:auto!important;border-radius:0!important;background:none!important;box-shadow:none!important}
${P}:not([data-dd-wa-menu]) aside[data-wap-fechado] nav>ul>li:has(a[data-dd-conta])>a[data-dd-wa-nome]::before{content:"";position:absolute;top:-2px;left:calc(50% + 14px);width:12px;height:12px;border-radius:50%;background:#DC2626;box-shadow:0 0 0 2px var(--dd-wa-trilho)}
${P}:not([data-dd-wa-menu]) aside[data-wap-fechado] nav>ul>li:not([data-wap-canais])>a[data-dd-wa-nome]:hover>div:first-child{background:rgba(11,20,26,.06)}
${P}:not([data-dd-wa-menu]) aside[data-wap-fechado] nav>ul>li:not([data-wap-canais])>a[data-dd-wa-nome]:is(.font-medium,[aria-current],.router-link-active)>div:first-child{background:#e9edef;color:#111b21!important}
${P}:not([data-dd-wa-menu]) aside[data-wap-fechado] nav>ul>li:not([data-wap-canais])>a[data-dd-wa-nome]:is(.font-medium,[aria-current],.router-link-active)::after{color:#111b21;font-weight:600}
${P}:not([data-dd-wa-menu]) aside[data-wap-fechado] nav>ul>li:not([data-wap-canais])>a[data-dd-wa-nome]:focus-visible{outline:2px solid var(--wa-verde-esc)!important;outline-offset:2px;border-radius:12px!important}
${P} aside[data-wap-fechado]:has([data-wap-canais]) a[href="#agente"]{display:none!important}
${P} aside[data-wap-fechado]:has([data-wap-canais]) a[href="#grupos"]{display:none!important}
${P} .reply-box:has(.reply-box__top .cursor-not-allowed) .left-wrap{display:flex!important;align-items:center!important}
${P} aside[data-wap-fechado]:has([data-wap-canais]) a[href$="/dashboard"]{display:none!important}
${P} .conversations-list-wrap > :first-child button:has(.i-lucide-pen-line),${P} .conversations-list-wrap > :first-child button:has(.i-lucide-trash-2){display:none!important}
${P} aside a[href="#agente"],${P} aside a[href="#agente"] *{color:#54656f!important}
${P} aside a[href="#grupos"],${P} aside a[href="#grupos"] *{color:#54656f!important}
/* lista arejada como no WhatsApp Web: nome, mensagem e, pequenina, a caixa */
${P} .conversations-list .relative.flex.items-start{min-height:90px!important;border-bottom:0!important}
${P} .conversations-list .relative.flex.items-start > .relative{align-self:center;height:auto!important}
${P} .conversations-list .relative.flex.items-start [class*="group/avatar"]{margin-top:0!important}
${P} .conversations-list .relative.flex.items-start > div.py-3{display:flex!important;flex-direction:column;justify-content:center;gap:2px;padding:13px 0 16px 2px!important;min-height:90px;border-bottom:1px solid var(--wa-linha)!important}
${P} .conversations-list .relative.flex.items-start > div.py-3 > h4{order:1;text-transform:none!important;font-size:16px!important;line-height:21px!important;color:var(--wa-txt)!important;font-weight:400!important;margin:0!important;padding:0 88px 0 0!important}
${P} .conversations-list .relative.flex.items-start > div.py-3 > div.leading-6{order:2;flex:none!important;font-size:14px!important;line-height:20px!important;height:20px!important;color:var(--wa-sub)!important;font-weight:400!important;margin:0!important;padding-right:40px!important}
${P} .conversations-list .relative.flex.items-start > div.py-3 > div.leading-6 *{font-size:14px!important;color:inherit!important;font-weight:400!important}
${P} .conversations-list .relative.flex.items-start > div.py-3 > div:first-child{order:3;margin:1px 0 0!important}
${P} .conversations-list .relative.flex.items-start > div.py-3 > div:first-child,${P} .conversations-list .relative.flex.items-start > div.py-3 > div:first-child *{font-size:12px!important;line-height:16px!important;color:#8696a0!important;font-weight:400!important}
${P} .conversations-list .relative.flex.items-start > div.py-3 > div.absolute{top:15px!important;bottom:auto!important;right:15px!important;height:auto!important;gap:4px!important;align-items:flex-end!important;justify-content:flex-start!important}
${P} .conversations-list .relative.flex.items-start:hover > div.py-3,${P} .conversations-list .active .relative.flex.items-start > div.py-3{border-bottom-color:transparent!important}
${P} .conversations-list .relative.flex.items-start > div.py-3 > div.leading-6[data-wap-ult] > *{display:none!important}
${P} .conversations-list .relative.flex.items-start > div.py-3 > div.leading-6[data-wap-ult]::before{content:attr(data-wap-ult);display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* quem mandou a última (João, 15/12): a NOSSA ganha «✓✓ Sofia:» / «✓✓ Maria:» em cinza (a flecha do Chatwoot sai); a do PACIENTE fica sem nada e em preto, como no WhatsApp. Nota interna tem o resumo próprio e fica de fora */
${P} .conversations-list .relative.flex.items-start > div.py-3 > div.leading-6[data-wap-quem]:not([data-wap-ult]) > svg{display:none!important}
${P} .conversations-list .relative.flex.items-start > div.py-3 > div.leading-6[data-wap-quem]:not([data-wap-ult])::before{content:attr(data-wap-quem) ":";padding-left:20px;margin-right:4px;background:${ticksWA} no-repeat 0 center/16px 11px;font-weight:500}
/* mensagem que não saiu (status failed) ou ainda saindo (progress): SEM o ✓✓ (o WhatsApp não mostra visto nelas); a que falhou ganha o ⚠ vermelho, como no balão */
${P} .conversations-list .relative.flex.items-start > div.py-3 > div.leading-6[data-wap-quem][data-wap-quem-st]:not([data-wap-ult])::before{background:none;padding-left:0}
${P} .conversations-list .relative.flex.items-start > div.py-3 > div.leading-6[data-wap-quem][data-wap-quem-st="falhou"]:not([data-wap-ult])::before{content:"⚠ " attr(data-wap-quem) ":";color:#ea0038}
${P} .conversations-list .relative.flex.items-start > div.py-3 > div.leading-6[data-wap-pac]:not([data-wap-ult]){color:var(--wa-txt)!important}
/* o VISTO na lista (João, 15/12): lido = ✓✓ azul, entregue = ✓✓ cinza (o de sempre), só saiu = ✓ cinza; o status vem da própria mensagem (data-wap-tk). Com o nome de quem mandou a cor/forma troca no mesmo desenho; sem nome (autor que não se sabe) entra só o visto, no lugar da flecha nativa */
${P} .conversations-list .relative.flex.items-start > div.py-3 > div.leading-6[data-wap-quem][data-wap-tk="read"]:not([data-wap-ult]):not([data-wap-quem-st])::before{background-image:${ticksAzul}}
${P} .conversations-list .relative.flex.items-start > div.py-3 > div.leading-6[data-wap-quem][data-wap-tk="sent"]:not([data-wap-ult]):not([data-wap-quem-st])::before{background-image:${tickUm}}
${P} .conversations-list .relative.flex.items-start > div.py-3 > div.leading-6[data-wap-tk]:not([data-wap-quem]):not([data-wap-ult]) > svg{display:none!important}
${P} .conversations-list .relative.flex.items-start > div.py-3 > div.leading-6[data-wap-tk]:not([data-wap-quem]):not([data-wap-ult])::before{content:"";display:inline-block;width:16px;height:11px;margin-right:4px;vertical-align:-1px;background:${ticksWA} no-repeat center/contain}
${P} .conversations-list .relative.flex.items-start > div.py-3 > div.leading-6[data-wap-tk="read"]:not([data-wap-quem]):not([data-wap-ult])::before{background-image:${ticksAzul}}
${P} .conversations-list .relative.flex.items-start > div.py-3 > div.leading-6[data-wap-tk="sent"]:not([data-wap-quem]):not([data-wap-ult])::before{background-image:${tickUm}}
/* a bolinha de não lidas é a NATIVA do Chatwoot (UnreadBadge: span.bg-n-teal-9, que só mostra «9+»): verde do WhatsApp, e acima de 9 o JS põe o número (até «99+») em data-wap-nl; o nome em negrito está em chatwoot-aparencia-aperfeicoar */
${P} .conversations-list .relative.flex.items-start span.bg-n-teal-9{background:#25d366!important;color:#fff!important}
${P} .conversations-list .relative.flex.items-start span.bg-n-teal-9[data-wap-nl]{font-size:0!important}
${P} .conversations-list .relative.flex.items-start span.bg-n-teal-9[data-wap-nl]::after{content:attr(data-wap-nl);font-size:12px;line-height:20px;font-weight:600;color:#fff}
/* MENSAGEM APAGADA (15/12): content_attributes.deleted vira «🚫 Esta mensagem foi apagada» (a que chega) ou «🚫 Você apagou esta mensagem» (a nossa), em itálico cinza; o texto original do Chatwoot («Esta mensagem foi excluída») fica escondido (font-size:0), o JS só marca o contêiner (data-wap-apagada = eu | ele) */
${P} [data-wap-apagada] [data-bubble-name] .prose p{font-size:0!important}
${P} [data-wap-apagada] [data-bubble-name] .prose p:not(:first-child){display:none!important}
${P} [data-wap-apagada] [data-bubble-name] .prose p::before{content:"🚫 Esta mensagem foi apagada";font-size:14.2px!important;line-height:19px!important;font-style:italic;color:#667781}
${P} [data-wap-apagada="eu"] [data-bubble-name] .prose p::before{content:"🚫 Você apagou esta mensagem"}
/* SETINHA ⌄ no canto do balão (15/12): aparece com o mouse em cima, com fundo em degradê da cor do balão (verde no que sai, branco no que chega; a nota privada não tem: lá o botão desfaria a regra que esconde a hora); o clique abre o menu NATIVO do Chatwoot. É um <button> filho do balão: o ::after é do rabinho e o ::before é do selo da reação */
${P} [data-bubble-name]:has(> [data-wap-seta]){position:relative}
${P} [data-wap-seta]{display:none;position:absolute;top:2px;right:3px;width:26px;height:22px;border:0;padding:0;cursor:pointer;z-index:3;border-radius:0 8px 0 12px;background:${setaBalao} center/22px no-repeat,radial-gradient(at top right,var(--wap-seta-bg,#fff) 55%,transparent 75%)}
${P} [data-bubble-name]:hover > [data-wap-seta]{display:block}
${P} .left-bubble > [data-wap-seta]{--wap-seta-bg:var(--wa-in,#fff)}
${P} .right-bubble > [data-wap-seta]{--wap-seta-bg:var(--wa-out,#d9fdd3)}
/* REAÇÃO com emoji (15/12): o balão-alvo ganha o selinho branco embaixo (no ::before do balão: o ::after é do rabinho); o balão solto do emoji só some quando o alvo está na tela */
${P} [data-wap-rx-oculta]{display:none!important}
${P} [data-bubble-name][data-wap-rx]{position:relative!important;margin-bottom:16px!important}
${P} [data-bubble-name][data-wap-rx]::before{content:attr(data-wap-rx);position:absolute;bottom:-17px;z-index:1;background:#fff;border-radius:12px;padding:1px 6px;box-shadow:0 1px 3px rgba(11,20,26,.25);font-size:14px;line-height:20px;color:#111b21;white-space:nowrap}
${P} .left-bubble[data-wap-rx]::before{left:10px}
${P} .right-bubble[data-wap-rx]::before{right:10px}
/* selo «Sofia atendendo»: pílula lilás no canto de baixo, sem cobrir o nome */
${P} .conversations-list .conversation[data-dd-sofia]{padding-top:0!important;background-image:none!important;box-shadow:none!important}
${P} .conversations-list .conversation[data-dd-sofia]::after{top:auto!important;left:auto!important;content:"Sofia atendendo"!important;right:15px!important;bottom:15px!important;border-radius:9px!important;font:600 11px/18px var(--dd-wa-fonte)!important;padding:0 8px!important;background:#ede9fe ${seloIA} no-repeat 5px center/20px 12px!important;padding-left:29px!important;color:#6d28d9!important}
/* IA na lista: o selo roxo «IA» antes do resumo (escolha do João) */
${P} .conversations-list .relative.flex.items-start > div.py-3 > div.leading-6[data-wap-ultia]::before{padding-left:25px;background:${seloIA} no-repeat 0 center/20px 12px;color:#6d28d9}
/* topo da conversa limpo: só o cabeçalho */
${P} .conversation-details-wrap > [data-dd-sofia-barra]{display:none!important}
${P} .conversation-details-wrap > [data-dd-pausar][data-wap-escondida]{display:none!important}
${P} [data-wap-cab] > div:first-child > div.flex-col > div:nth-child(2) > button.truncate:first-of-type,${P} [data-wap-cab] > div:first-child > div.flex-col > div:nth-child(2) > button.truncate + span:not([data-dd-wa-consulta]){display:none!important}
/* chip 📅 da consulta depois do «#id» (escondido): se faltar espaço, encolhe com reticências em vez de ser cortado (o texto inteiro fica na dica do chip). «~», não «+»: quem vê 2 ou mais caixas tem «•» e o nome da caixa no meio, e o JS põe o chip no FIM da linha */
${P} [data-wap-cab] > div:first-child > div.flex-col > div:nth-child(2) > button.truncate:first-of-type ~ [data-dd-wa-consulta]{display:block;flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
/* a regra acima (mais específica) vencia o «flex:0 20» de quem vem depois de «Sofia não atende este paciente» (#648, regra do data-fixo): com a pílula fixa antes, o chip volta a ceder espaço 20 vezes mais rápido que o texto da Sofia. O atributo repetido é de propósito: sem ele a regra do chip, com mais seletores de tipo, ganha de novo */
${P} [data-wap-cab] > div:first-child > div.flex-col > div:nth-child(2) > [data-wap-sofia][data-fixo] ~ [data-dd-wa-consulta][data-dd-wa-consulta]{flex-shrink:20}
/* o separador do chip (o «•» do modo; o «·» da Sofia, mais abaixo, é outra regra) só some quando NÃO há nada visível antes dele além do «#id» (que está escondido): sem a pílula da Sofia e sem o texto do adiamento (um span depois de outro span: o 1º é o «•» colado ao «#id»). Com um dos dois ele fica: «Sofia · 📅» e «Adiado até… • 📅» */
${P} [data-wap-cab] > div:first-child > div.flex-col > div:nth-child(2):not(:has(> [data-wap-sofia])):not(:has(> span + span:not([data-dd-wa-consulta]))) > button.truncate:first-of-type ~ [data-dd-wa-consulta]::before{display:none!important}
/* 2+ caixas e adiado: o «•» que vem logo depois do nome da caixa (escondido) ficava solto na frente do «Adiado até…». Só o span SEM classe (o «•» do Chatwoot não tem; o texto do adiamento tem), nunca a pílula da Sofia nem o chip */
${P} [data-wap-cab] > div:first-child > div.flex-col > div:nth-child(2) > div:has(> span > [class*="i-woot"]) + span:not([class],[data-wap-sofia],[data-dd-wa-consulta]){display:none!important}
/* topo da conversa (versão escolhida pelo João, «Botão claro»): ícone de robô roxo + «Sofia atendendo» + botão «Pausar» escrito; pausada ou calada: robô âmbar e botão verde «Voltar a Sofia» */
${P} [data-wap-sofia]{display:inline-flex;align-items:center;gap:8px;flex:none}
${P} [data-wap-sofia]::before{content:"";flex:0 0 16px;width:16px;height:16px;background:${ROBO_ROXO} center/contain no-repeat}
${P} [data-wap-sofia] .st{display:inline-block!important;padding:0!important;background:none!important;color:#6d28d9!important;font:600 13px/20px var(--dd-wa-fonte)!important;white-space:nowrap;border:0!important;box-shadow:none!important}
${P} [data-wap-sofia] .ic{display:inline-flex!important;align-items:center;gap:5px;width:auto!important;height:24px!important;margin:0!important;padding:0 10px 0 8px!important;border-radius:8px!important;border:1px solid #d9c7fb!important;background:#fff!important;box-shadow:none!important;color:#6d28d9;font:600 12px/1 var(--dd-wa-fonte)!important;cursor:pointer!important;transition:background-color .15s}
${P} [data-wap-sofia] .ic::before{content:"";width:10px;height:10px;background:${PAUSA_BOTAO} center/contain no-repeat}
${P} [data-wap-sofia] .ic::after{content:"Pausar"}
${P} [data-wap-sofia] .ic:hover{background:#f3edff!important;filter:none!important}
${P} [data-wap-sofia][data-fixo] .ic{display:none!important}
${P} [data-wap-sofia]:is([data-m=calada],[data-m=pausada])::before{filter:hue-rotate(150deg) saturate(1.4)}
${P} [data-wap-sofia]:is([data-m=calada],[data-m=pausada]) .st{color:#b45309!important}
${P} [data-wap-sofia]:is([data-m=calada],[data-m=pausada]) .ic{border-color:#bbe5c8!important;color:#15803d}
${P} [data-wap-sofia]:is([data-m=calada],[data-m=pausada]) .ic::before{background:${PLAY_VERDE} center/contain no-repeat}
${P} [data-wap-sofia]:is([data-m=calada],[data-m=pausada]) .ic::after{content:"Voltar a Sofia"}
${P} [data-wap-sofia][data-fixo]{flex:0 1 auto;min-width:0;max-width:100%}
${P} [data-wap-sofia][data-fixo] .st{min-width:0;overflow:hidden;text-overflow:ellipsis}
${P} [data-wap-sofia][data-fixo] ~ span:not([data-wap-sofia]){flex:0 20 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@media (prefers-reduced-motion: reduce){
${P} [data-wap-sofia] .ic{transition:none}
}
/* mensagem que não saiu: «Não enviada» em vermelho no lugar do reloginho (o «!» vermelho do lado já existe) */
${P} [data-dd-nao-saiu][data-dd-nao-saiu] :is(.left-bubble,.right-bubble) > div.text-xs [class*=i-lucide-clock]{display:none!important}
${P} [data-dd-nao-saiu] :is(.left-bubble,.right-bubble) > div.text-xs::after{content:"Não enviada";color:#d92d20;font:600 12px/1 var(--dd-wa-fonte);margin-left:2px}
${P} [data-wap-sofia] .ic:focus-visible{outline:2px solid var(--wa-verde-esc);outline-offset:2px}
${P} [data-wap-cab] > div:first-child > div.flex-col > div:nth-child(2) > div:has(> span > [class*="i-woot"]){display:none!important}
${P} [data-wap-cab] > div:first-child > div.flex-col > div:nth-child(2) > [data-wap-sofia] ~ span:not([data-wap-sofia]){color:#667781!important;font-size:13px!important}
${P} [data-wap-cab] > div:first-child > div.flex-col > div:nth-child(2) > [data-wap-sofia] ~ span:not([data-wap-sofia])::before{content:"·";color:#8696a0;margin:0 7px}
/* a bolinha no rosto: lilás = Sofia atendendo, âmbar = pausada */
${P} [data-wap-cab][data-wap-sm] [class*="group/avatar"]{position:relative}
${P} [data-wap-cab][data-wap-sm] [class*="group/avatar"]::after{content:"";position:absolute;right:-3px;bottom:-3px;width:16px;height:16px;border-radius:50%;background:#7c3aed ${ROBO_BRANCO} no-repeat center/10px;box-shadow:0 0 0 2px #fff;z-index:3}
${P} [data-wap-cab]:is([data-wap-sm=calada],[data-wap-sm=pausada]) [class*="group/avatar"]::after{background:#f59e0b ${PAUSA_BRANCA} no-repeat center/8px}
/* enviar como no WhatsApp: vazio = microfone (grava áudio); com texto = enviar */
${P} .reply-box .left-wrap button:has(.i-ph-microphone),${P} .reply-box .left-wrap button:has(.i-ph-signature){display:none!important}
${P} :is([data-dd-enviar],.reply-box .right-wrap button[type=submit]):disabled{pointer-events:none!important;background:transparent!important;border-color:transparent!important}
${P} :is([data-dd-enviar],.reply-box .right-wrap button[type=submit]):disabled::before{background:#54656f!important;-webkit-mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M12 14.94c2 0 3.53-1.53 3.53-3.53V4.35C15.53 2.35 14 .82 12 .82S8.47 2.35 8.47 4.35v7.06c0 2 1.53 3.53 3.53 3.53zm6.24-3.53c0 3.53-2.94 6-6.24 6s-6.24-2.47-6.24-6H3.76c0 4 3.18 7.3 7.06 7.89v3.88h2.36V19.3c3.88-.59 7.06-3.89 7.06-7.89h-2z'/%3E%3C/svg%3E") center/22px 22px no-repeat!important;mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M12 14.94c2 0 3.53-1.53 3.53-3.53V4.35C15.53 2.35 14 .82 12 .82S8.47 2.35 8.47 4.35v7.06c0 2 1.53 3.53 3.53 3.53zm6.24-3.53c0 3.53-2.94 6-6.24 6s-6.24-2.47-6.24-6H3.76c0 4 3.18 7.3 7.06 7.89v3.88h2.36V19.3c3.88-.59 7.06-3.89 7.06-7.89h-2z'/%3E%3C/svg%3E") center/22px 22px no-repeat!important}
${P} .reply-box .right-wrap:has(button[type=submit]:disabled){cursor:pointer}
${P} .reply-box .right-wrap:has(button[type=submit]:disabled):hover button{background:rgba(11,20,26,.06)!important}
@media (max-width:767px){
/* topo do app: ← foto nome/status … ✓ ⋮ */
${P} [data-wap-cab]{flex-direction:row!important;flex-wrap:nowrap!important;align-items:center!important;gap:2px!important;padding:6px 4px 6px 0!important;min-height:58px!important;background:#fff!important}
${P} [data-wap-cab] > div:first-child{flex:1 1 auto!important;min-width:0!important;width:auto!important}
${P} [data-wap-cab] > div:first-child > button:first-child{font-size:0!important;gap:0!important;padding:8px 4px 8px 6px!important;margin:0!important;flex:none}
${P} [data-wap-cab] > div:first-child > button:first-child [class*="i-"]{width:22px!important;height:22px!important;color:#111b21!important}
${P} [data-wap-cab] > div:first-child span.text-sm.font-medium{font-size:16.5px!important}
${P} [data-wap-cab] > div:nth-child(2){flex:none!important;width:auto!important;margin:0!important}
${P} [data-wap-cab] .resolve-actions button{font-size:0!important;min-width:40px!important;height:40px!important;padding:0!important;background:transparent!important;border:0!important;box-shadow:none!important;border-radius:50%!important;justify-content:center!important}
${P} [data-wap-cab] .resolve-actions button > *{display:none!important}
${P} [data-wap-cab] .resolve-actions button:first-of-type::before{content:"";width:22px;height:22px;background:#54656f;-webkit-mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 6 9 17l-5-5'/%3E%3C/svg%3E") center/22px 22px no-repeat;mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 6 9 17l-5-5'/%3E%3C/svg%3E") center/22px 22px no-repeat}
${P} [data-wap-cab] .resolve-actions button:not(:first-of-type){display:none!important}
${P} .conversation-details-wrap > div.border-b{height:36px!important;background:#fff!important;border-bottom:1px solid var(--wa-linha)!important}
/* rodapé do app: [😊 campo 📎 modelo] (🎤/➤) */
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)){grid-template-columns:auto minmax(0,1fr) auto auto auto!important;padding:2px 6px 8px!important;background:transparent!important}
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)) > div:first-child{grid-column:1/-1!important;grid-row:1!important}
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)) .left-wrap{display:contents!important}
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)) .left-wrap > *{grid-row:2!important;background:#fff!important;border-radius:0!important;align-self:stretch!important;display:flex!important;align-items:flex-end!important;padding-bottom:6px!important}
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)) .left-wrap > :first-child{grid-column:1!important;border-radius:24px 0 0 24px!important;padding-left:6px!important}
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)) .left-wrap > .file-uploads{grid-column:3!important}
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)) .left-wrap > [data-dd-wa-modelo-nativo]{grid-column:4!important;border-radius:0 24px 24px 0!important;padding-right:6px!important}
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)) .left-wrap > :is([data-dd-atalhos],[style*="display: none"],.fixed,button:has(.i-ph-microphone),button:has(.i-ph-signature)){display:none!important}
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)) > .reply-box__top{grid-column:2!important;grid-row:2!important;border-radius:0!important;padding-left:2px!important;min-height:48px!important;display:flex!important;align-items:center!important}
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)) .right-wrap{grid-column:5!important;grid-row:2!important;margin-left:6px!important;align-items:flex-end!important}
${P} :is([data-dd-enviar],.reply-box .right-wrap button[type=submit]){width:48px!important;height:48px!important;min-width:48px!important;background:#1daa61!important;border-color:#1daa61!important}
${P} :is([data-dd-enviar],.reply-box .right-wrap button[type=submit]):disabled{background:#1daa61!important;border-color:#1daa61!important}
${P} :is([data-dd-enviar],.reply-box .right-wrap button[type=submit]):disabled::before{background:#fff!important}
${P} .reply-box .left-wrap button{width:40px!important;height:40px!important}
${P} div:has(+ .reply-box){font-size:12px!important;padding:2px 10px!important}
${P} [data-wap-cab] .resolve-actions,${P} [data-wap-cab] .resolve-actions *{border:0!important;box-shadow:none!important;outline:0!important;background:transparent!important}
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)) .left-wrap > *{height:auto!important;min-height:48px!important;align-items:center!important;padding-bottom:0!important}
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)) > .reply-box__top{padding-top:0!important;padding-bottom:0!important;min-height:48px!important}
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)) > .reply-box__top .input{min-height:48px!important;display:flex!important;align-items:center!important}
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)) .right-wrap{align-items:center!important}
${P} :is([data-dd-enviar],.reply-box .right-wrap button[type=submit]){opacity:1!important}
${P} .reply-box__top .input:not(.cursor-not-allowed) .ProseMirror p.empty-node::before{content:"Mensagem"!important}
/* lista como o app */
${P} .conversations-list-wrap h1{color:#1daa61!important;font-size:24px!important;font-weight:600!important}
${P} .conversations-list-wrap > div.border-b li a{background:#fff!important;border:1px solid #d1d7db!important}
${P} .conversations-list-wrap > div.border-b li a.text-n-blue-11{background:#d9fdd3!important;border-color:#d9fdd3!important}
${P} .conversations-list{padding-bottom:84px!important}
/* conversa limpa: abas, etapa e botões flutuantes só na tela do contato */
${P} .conversation-details-wrap > div.border-b.h-10{display:none!important}
${P} .conversation-details-wrap > div.border-b.h-10:not(:has(li:first-child a.text-n-blue-11)){display:flex!important}
${P} [data-dd-wa-etapa],${P} [data-dd-wa-reg-btn],${P} div.absolute.top-36:has(> button[class*="!rounded-full"]){display:none!important}
${P} [data-wap-cab] > div:first-child{cursor:pointer}
/* lista sem etiquetas em cima do nome (igual ao app) */
${P} .conversation div:has(> div > div.label){display:none!important}
/* rodapé: Responder/Nota interna e o número na mesma linha fina (o nome «Nota interna» vem do JS dos restos: a aba «Mensagem Privada» do Chatwoot é reescrita nos dois tamanhos de tela) */
${P} .reply-box > div:first-child{height:40px!important;min-height:40px!important;padding:0 10px!important}
${P} .reply-box > div:first-child > button{font-size:12.5px!important;height:28px!important}
/* «Enviar por»: a escolha simples (○ / ● antes do número, «oficial» depois do nome) mora em chatwoot-aparencia-aperfeicoar.ts */
/* tela do contato = «Dados do contato» do Android */
${P} section > div.max-w-sm.fixed{max-width:none!important;width:100vw!important;background:#f0f2f5!important;box-shadow:none!important;border:0!important;z-index:70!important}
${P} section > div.max-w-sm.fixed .h-12.border-b{border:0!important;height:56px!important;background:#fff!important;padding:0 6px!important}
${P} section > div.max-w-sm.fixed .h-12.border-b > div{flex-direction:row-reverse!important;justify-content:flex-end!important}
${P} section > div.max-w-sm.fixed .h-12.border-b span.font-medium{display:none!important}
${P} section > div.max-w-sm.fixed .h-12.border-b button[aria-label=Fechar]{width:44px!important;height:44px!important;border-radius:50%!important;background:transparent!important}
${P} section > div.max-w-sm.fixed .h-12.border-b button[aria-label=Fechar] span{-webkit-mask-image:${seta}!important;mask-image:${seta}!important;-webkit-mask-size:100% 100%!important;mask-size:100% 100%!important;background-color:#111b21!important;width:24px!important;height:24px!important}
${P} section > div.max-w-sm.fixed [channel-type]{background:#fff!important;padding:0 16px 14px!important}
${P} section > div.max-w-sm.fixed [channel-type] > div{align-items:center!important;text-align:center!important;gap:4px!important}
${P} section > div.max-w-sm.fixed [channel-type] > div > div:first-child{justify-content:center!important;width:100%!important}
${P} section > div.max-w-sm.fixed [channel-type] > div > div:first-child span[role=img],${P} section > div.max-w-sm.fixed [channel-type] > div > div:first-child > span{width:120px!important;height:120px!important;border-radius:50%!important}
${P} section > div.max-w-sm.fixed [channel-type] > div > div:first-child span[role=img] .select-none{font-size:44px!important}
${P} section > div.max-w-sm.fixed [channel-type] > div > div:nth-child(2){align-items:center!important}
${P} section > div.max-w-sm.fixed [channel-type] > div > div:nth-child(2) > div:first-child{justify-content:center!important}
${P} section > div.max-w-sm.fixed [channel-type] h3{font-size:24px!important;font-weight:500!important;color:#111b21!important;margin:8px 0 0!important}
${P} section > div.max-w-sm.fixed [channel-type] [class*="group/name"] ~ div,${P} section > div.max-w-sm.fixed [channel-type] [class*="group/name"] button,${P} section > div.max-w-sm.fixed [channel-type] [data-dd-wa-extra]{display:none!important}
${P} section > div.max-w-sm.fixed [channel-type] [class*="group/row"]:not([data-dd-wa-extra]){height:auto!important;margin:0!important;display:flex!important;justify-content:center!important}
${P} section > div.max-w-sm.fixed [channel-type] a[href^="tel:"]{justify-content:center!important}
${P} section > div.max-w-sm.fixed [channel-type] a[href^="tel:"] > svg,${P} section > div.max-w-sm.fixed [channel-type] a[href^="tel:"] button{display:none!important}
${P} section > div.max-w-sm.fixed [channel-type] a[href^="tel:"] span{font-size:18px!important;color:#54656f!important}
${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots){justify-content:center!important;gap:10px!important;margin-top:16px!important}
${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) > span.inline-flex{display:contents!important}
${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) button,${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) [data-wap-bt]{position:relative!important;isolation:isolate;display:flex!important;flex-direction:column!important;align-items:center!important;justify-content:flex-start!important;width:84px!important;height:80px!important;padding:12px 0 0!important;margin:0!important;background:none!important;border:0!important;outline:0!important;box-shadow:none!important;color:#111b21!important;font-size:0!important;cursor:pointer}
${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) button::before,${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) [data-wap-bt]::before{content:"";position:absolute;top:0;left:10px;width:64px;height:48px;border-radius:24px;background:#f0f2f5 no-repeat center/24px;z-index:-1}
${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) button > span[class*=i-ph-]{width:24px!important;height:24px!important;color:#111b21!important}
${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) button::after,${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) [data-wap-bt]::after{font:400 14px/1 var(--dd-wa-fonte);color:#111b21;margin-top:auto;padding-bottom:6px;white-space:nowrap}
${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) [data-dd-wa-ligar]::before{background-image:${fone}}
${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) [data-dd-wa-ligar]::after{content:"Ligar"}
${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) [data-wap-bt=tarefas]::before{background-image:${icoLista}}
${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) [data-wap-bt=tarefas]::after{content:"Tarefas"}
${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) button:has(.i-ph-pencil-simple)::after{content:"Editar"}
${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) button:has(.i-ph-chat-circle-dots),${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) button:has(.i-ph-arrows-merge),${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) button:has(.i-ph-trash),${P} section > div.max-w-sm.fixed div.w-full:has(> span > button > .i-ph-chat-circle-dots) button:has(.i-ph-clock-counter-clockwise){display:none!important}
${P} section > div.max-w-sm.fixed [data-wap-ct]{background:#fff;margin:8px 0 0;padding:4px 0}
${P} section > div.max-w-sm.fixed [data-wap-ct] label{display:flex;align-items:center;gap:24px;padding:14px 24px;cursor:pointer;font:400 16px/1.3 var(--dd-wa-fonte);color:#111b21}
${P} section > div.max-w-sm.fixed [data-wap-ct] label i{width:24px;height:24px;flex:none;background:${relogio} no-repeat center/24px;opacity:.65}
${P} section > div.max-w-sm.fixed [data-wap-ct] label small{display:block;font-size:13.5px;color:#667781;margin-top:2px}
${P} section > div.max-w-sm.fixed [data-wap-ct] label b{font-weight:400;flex:1}
${P} section > div.max-w-sm.fixed [data-wap-ct] .sw{width:36px;height:20px;border-radius:10px;background:#c4cbd0;position:relative;flex:none;transition:background .15s}
${P} section > div.max-w-sm.fixed [data-wap-ct] .sw::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;transition:left .15s}
${P} section > div.max-w-sm.fixed [data-wap-ct][data-on] .sw{background:#1daa61}
${P} section > div.max-w-sm.fixed [data-wap-ct][data-on] .sw::after{left:18px}
@media (min-width:768px){ ${P} [data-wap-ct],${P} [data-wap-bt=tarefas]{display:none!important} }
${P} section > div.max-w-sm.fixed .list-group{padding:8px 0 40px!important}
${P} section > div.max-w-sm.fixed .list-group [data-draggable]{margin:0!important}
${P} .reply-box__top .cursor-not-allowed .ProseMirror p.empty-node::before{content:"Passou de 24 h. Toque e escolha um modelo."!important}
${P} section > div.max-w-sm.fixed .list-group > div.flex-col{gap:8px!important}
${P} section > div.max-w-sm.fixed .list-group [data-draggable] > div.text-sm{background:#fff!important;border:0!important;border-radius:0!important}
${P} section > div.max-w-sm.fixed .list-group [data-draggable] > div.text-sm > button{background:#fff!important;border-radius:0!important;padding:16px 22px 8px!important;height:auto!important}
${P} section > div.max-w-sm.fixed .list-group [data-draggable] > div.text-sm > button h5{font-size:14.5px!important;color:#667781!important;font-weight:500!important}
${P} section > div.max-w-sm.fixed .list-group [data-draggable] > div.text-sm > div{outline:0!important;border:0!important;border-radius:0!important;background:#fff!important;margin:0!important;box-shadow:none!important}
${P} [data-wap-nav]{display:flex!important}
${P} [data-wap-nav][data-dentro]{display:none!important}
/* a foto não passa da largura da tela (330 px de teto vale no computador) */
${P} .left-bubble img,${P} .right-bubble img{max-width:min(330px,60vw)!important}
}
/* barra de baixo do celular (escondida no computador; só existe com a aparência ligada) */
${P} [data-wap-nav]{display:none;position:fixed;left:0;right:0;bottom:0;z-index:60;height:78px;padding:8px 4px 12px;background:#fff;border-top:1px solid #e9edef;justify-content:space-around;align-items:flex-start}
${P} [data-wap-nav] a{display:flex;flex-direction:column;align-items:center;gap:4px;flex:1;cursor:pointer;text-decoration:none;-webkit-tap-highlight-color:transparent}
${P} [data-wap-nav] .t{position:relative;width:64px;height:32px;border-radius:16px;display:grid;place-items:center;color:#3b4a54;font-style:normal;transition:background .15s}
${P} [data-wap-nav] .t svg{width:24px;height:24px}
${P} [data-wap-nav] .t svg *{stroke:currentColor}
${P} [data-wap-nav] a[data-on] .t{background:#d9fdd3;color:#111b21}
${P} [data-wap-nav] b{font:500 12.5px/1.1 var(--dd-wa-fonte);color:#3b4a54}
${P} [data-wap-nav] a{min-width:0;min-height:56px}
${P} [data-wap-nav] b{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
${P} [data-wap-nav]:has(a:nth-child(6)) b{font-size:11px}
${P} [data-wap-nav]:has(a:nth-child(6)) .t{width:46px}
${P} [data-wap-nav] a[data-on] b{font-weight:700;color:#111b21}
${P} [data-wap-nav] .t[data-n]::after{content:attr(data-n);position:absolute;top:-6px;left:36px;min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:#25d366;color:#fff;font:600 11.5px/20px var(--dd-wa-fonte);text-align:center;box-shadow:0 0 0 2px #fff}
/* fotos no tamanho do WhatsApp */
${P} .left-bubble img,${P} .right-bubble img{max-width:330px!important;max-height:330px!important;width:auto!important;height:auto!important;border-radius:6px!important;object-fit:cover}
${P} :is(.left-bubble,.right-bubble):has(img){padding:3px 3px 6px!important}



/* v7: mais WhatsApp */
/* foto padrão do WhatsApp (boneco cinza) quando não tem foto */
${P} .conversations-list [class*="group/avatar"] > span:has(> span.select-none),${P} [data-wap-cab] [class*="group/avatar"] > span:has(> span.select-none){background:${boneco} center/cover no-repeat!important;outline:0!important}
${P} .conversations-list [class*="group/avatar"] span.select-none,${P} [data-wap-cab] [class*="group/avatar"] span.select-none{visibility:hidden!important}
/* separador de dia sem negrito */
${P} .message-bubble-container[data-dd-dia]::after{font:400 12.5px/16px var(--dd-wa-fonte)!important;color:var(--wa-ic)!important;background:#fff!important;box-shadow:0 1px .5px rgba(11,20,26,.13)!important;border-radius:7.5px!important;padding:5px 12px 6px!important;text-transform:none!important}
/* caixa de escrever: ícones DENTRO da pílula branca */
${P} .reply-box{column-gap:0!important;align-items:stretch!important}
${P} .reply-box .left-wrap{background:#fff!important;border-radius:24px 0 0 24px!important;padding:0 0 4px 6px!important;align-items:flex-end!important}
${P} .reply-box > .reply-box__top{border-radius:0 24px 24px 0!important;padding-left:6px!important}
${P} .reply-box .right-wrap{margin-left:8px!important;display:flex!important;align-items:flex-end!important}
${P} .reply-box > div:first-child{padding:0 4px!important}
@media (max-width:767px){
${P} .reply-box .left-wrap{border-radius:0 0 18px 18px!important;background:transparent!important}
${P} .reply-box > .reply-box__top{border-radius:24px!important}
/* lista do celular (21/12, 10 de 10): a foto redonda, com respiro até o nome, e o nome colado na mensagem (o h4 do Chatwoot cresce e abria um vão de 17 px que fazia a foto parecer descida) */
${P} .conversations-list .relative.flex.items-start > div.py-3{padding-left:14px!important}
${P} .conversations-list .relative.flex.items-start > div.py-3 > h4{flex:none!important}
${P} .conversations-list .relative.flex.items-start [class*="group/avatar"] > span{border-radius:50%!important}
/* alvo de toque de 44 px no celular (10 de 10; o Poco C85 é lido com o dedo): a seta de voltar e o ⋮ crescem de verdade; as abas «Responder / Nota interna» ganham área de toque invisível (o desenho não muda) */
${P} [data-wap-cab] > div:first-child > button:first-child{min-width:44px!important;min-height:44px!important;margin:0 0 0 -8px!important;justify-content:center!important}
${P} [data-wap-cab] div.group > button.rounded-md{min-width:44px!important;min-height:44px!important;justify-content:center!important}
/* a data da consulta no topo do celular cabe inteira em 360 px (sem o «às…» cortado) */
${P} [data-wap-cab] [data-dd-wa-consulta]{font-size:11.5px!important}
/* emoji, clipe e modelo da caixa de resposta: 44 px de toque (eram 40) */
${P} .reply-box .left-wrap button{min-width:44px!important;min-height:44px!important;justify-content:center!important}
${P} .reply-box > div:first-child > button{position:relative}
${P} .reply-box > div:first-child > button::before{content:"";position:absolute;inset:-8px -4px}
}
/* caixa de escrever, conserto urgente. (a altura da pílula no computador, margem do parágrafo do editor, é de outro PR) */
/* (1) no celular o último bloco branco da pílula (o clipe) fecha o canto direito; se o botão de modelo vier depois dele, é ele que fecha */
@media (max-width:767px){
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)) .left-wrap > .file-uploads{border-radius:0 24px 24px 0!important;padding-right:6px!important}
${P} .reply-box:not(:has(.reply-box__top .cursor-not-allowed)) .left-wrap > .file-uploads:has(~ [data-dd-wa-modelo-nativo]){border-radius:0!important;padding-right:0!important}
}
/* (2) abas «Responder | Nota»: o Chatwoot mede a largura do marcador branco uma vez, e às vezes mede antes do texto assentar (cobria só «Respon»). Sem o marcador: a aba ativa (a que o Chatwoot marca pelo deslocamento) leva o fundo branco e a largura é sempre a do texto */
${P} .reply-box > div:first-child > button > div.absolute{display:none!important}
${P} .reply-box > div:first-child > button > div:not(.absolute){height:24px;border-radius:9999px}
${P} .reply-box > div:first-child > button:has(> div.absolute[style*="--translate-x: 0px"]) > div:first-child,${P} .reply-box > div:first-child > button:has(> div.absolute[style*="--translate-x:"]:not([style*="--translate-x: 0px"])) > div:nth-child(2){background:var(--wa-in);box-shadow:0 1px 2px rgba(11,20,26,.18)}
`.trim();

/**
 * As regras puras da aparência (o JS que vai no `menu.js` e que os testes executam, o mesmo texto):
 *  - rabos(itens): quais itens recebem o «rabinho» (cantinho do 1º balão de cada sequência). itens = [{dir:'d'|'e'|'c', dia:boolean}]
 *    (d = direita/saída, e = esquerda/entrada, c = centro: aviso, data); o 1º de cada sequência do mesmo lado, ou o 1º do dia, ganha o rabo; item central nunca;
 *  - canal(tipo) / agrupar(caixas): a qual dos 3 ícones do trilho cada caixa pertence (Instagram → ig, Facebook → fb, o resto → zap); a caixa de Treinamento (pelo nome) não entra em nenhum;
 *  - pasta(ids): o corpo do POST que cria a pasta «WhatsApp» (filtro: caixa de entrada igual a uma das caixas de WhatsApp);
 *  - fechado(largura): o menu lateral está fechado (só o trilho) quando tem menos de 100 px;
 *  - ativo(c, caminho, pastaId, ids): o ícone do canal c é o da tela de agora (a pasta, ou uma das caixas do canal);
 *  - naoLidas(lista, grupos) / rotuloN(n): quantas conversas não lidas por canal (a bolinha verde do ícone) e o rótulo («99+»);
 *  - visto(mensagem): o status da mensagem que SAIU para o visto da lista ('read' | 'delivered' | 'sent', senão ''); reacoes(mensagens): as reações em emoji ({alvos, soltas}, ver acima);
 *  - ultimaMsg(conversa) / quemMandou(mensagem, tipo): a última mensagem que a lista mostra (a mais nova, como o getLastMessage do Chatwoot) e quem a mandou, pela MESMA regra
 *    do rótulo do balão (`tipo` = TIPO_DA_MENSAGEM_JS do chatwoot-rotulo-robo): {lado:'paciente'} | {lado:'ia'|'nos', nome, st} («Sofia», «Robô», o 1º nome da atendente,
 *    «Celular»; st = 'falhou'/'enviando' tira o ✓✓); nota interna, atividade e CSAT = null;
 *  - resumoNota(texto): a prévia da lista quando a última coisa é uma NOTA privada: um resumo curto («📅 Consulta ter 08/12 às 13:30 · Remarcado», «Sofia respondeu», «🔒 Nota interna»…), sem buscar mensagem;
 *  - claroCss(pares): as variáveis do tema claro, lidas do próprio Chatwoot, em texto de regra CSS (o menu aberto deixa de ser azul-marinho);
 *  - ehIos(agente, plataforma, toques): é iPhone/iPad (o item «Instalar no celular» então só mostra o aviso de como adicionar à tela de início);
 *  - fonePt(texto): o telefone no jeito do Android (+55 11 5555-0100); outra forma fica como veio;
 *  - ICONES: os desenhos (tag + atributos) dos 4 ícones do trilho: o JS os monta com createElementNS, sem HTML injetado.
 */
export const LOGICA_APARENCIA_JS = String.raw`(function(){
  function rabos(itens){
    var out = [], prev = null;
    for (var i = 0; i < itens.length; i++) {
      var it = itens[i] || {}, dir = it.dir === 'd' || it.dir === 'e' ? it.dir : 'c';
      out.push(dir !== 'c' && (prev !== dir || !!it.dia));
      prev = dir;
    }
    return out;
  }
  function canal(tipo){ return tipo === 'Channel::Instagram' ? 'ig' : tipo === 'Channel::FacebookPage' ? 'fb' : 'zap'; }
  function agrupar(caixas){
    var o = { zap: [], ig: [], fb: [] }, l = Array.isArray(caixas) ? caixas : [], tr = [];
    for (var i = 0; i < l.length; i++) {
      var c = l[i]; if (!c || c.id === undefined || c.id === null) continue;
      if (/treinamento/i.test(String(c.name || ''))) { tr.push(c); continue; } // a caixa de Treinamento não é conversa de paciente: fora da pasta «WhatsApp» e do trilho
      o[canal(c.channel_type)].push(c.id);
    }
    // quem só tem a caixa de Treinamento (as gravações de treino) não pode ficar sem ícone nenhum no trilho: nesse caso ela entra
    if (!o.zap.length && !o.ig.length && !o.fb.length) for (var k = 0; k < tr.length; k++) o[canal(tr[k].channel_type)].push(tr[k].id);
    return o;
  }
  // a pasta «WhatsApp» criada antes de a caixa de Treinamento sair do filtro ainda a leva: devolve o corpo do conserto ou null quando não há o que (ou não se deve) mexer.
  // Só mexe em pasta no formato que NÓS criamos (1 condição: inbox_id, «igual a», sem outra condição). Tira só os ids de Treinamento; se sobrar nada (a pasta era só de Treinamento)
  // e a pessoa JÁ tem caixa de WhatsApp de clínica (zap), a pasta passa a ter essas caixas; se ela segue só com a Treinamento, a pasta fica como está.
  function pastaSemTreinamento(p, caixas, zap){
    var cx = Array.isArray(caixas) ? caixas : [], tr = {}, i;
    for (i = 0; i < cx.length; i++) if (cx[i] && /treinamento/i.test(String(cx[i].name || ''))) tr[cx[i].id] = 1;
    var pl = p && p.query && p.query.payload; if (!Array.isArray(pl) || pl.length !== 1) return null;
    var f = pl[0];
    if (!f || f.attribute_key !== 'inbox_id' || f.filter_operator !== 'equal_to' || f.query_operator !== null || !Array.isArray(f.values)) return null;
    var vs = f.values.filter(function(v){ return !tr[v]; });
    if (vs.length === f.values.length) return null;
    if (!vs.length) { vs = (Array.isArray(zap) ? zap : []).filter(function(v){ return !tr[v]; }); if (!vs.length) return null; }
    var g = {}; for (var k in f) g[k] = f[k]; g.values = vs;
    return { custom_filter: { name: p.name, filter_type: 'conversation', query: { payload: [g] } } };
  }
  // a pasta «WhatsApp» só traz conversa ABERTA: a consulta tem a condição de status (o mesmo formato que o Chatwoot grava ao salvar uma pasta: valores simples, operador «and»).
  // Sem ela a pasta devolvia aberta + resolvida, e o chip «Tudo» (que só limpa o filtro e volta para a pasta) mostrava as arquivadas junto; «Arquivados» tem consulta própria (status resolvida).
  function soAbertas(){ return { attribute_key: 'status', attribute_model: 'standard', filter_operator: 'equal_to', values: ['open'], query_operator: null, custom_attribute_type: '' }; }
  function pasta(ids){
    return { custom_filter: { name: 'WhatsApp', filter_type: 'conversation', query: { payload: [{ attribute_key: 'inbox_id', attribute_model: 'standard', filter_operator: 'equal_to', values: ids, query_operator: 'and', custom_attribute_type: '' }, soAbertas()] } } };
  }
  // a pasta «WhatsApp» criada ANTES do status (só «inbox_id») ganha a condição «status = aberta»; devolve o corpo do PATCH ou null quando não há o que (ou não se deve) mexer. Faz de uma vez também o
  // conserto da Treinamento («pastaSemTreinamento», que só olha pasta de 1 condição): uma pasta antiga com os dois defeitos sai com UM PATCH. Só mexe no formato que NÓS criamos (1 condição: inbox_id,
  // «igual a», sem operador); pasta que já tem qualquer condição de status (a nossa nova ou uma que a pessoa montou) não é tocada. Não altera o objeto do Chatwoot (o estado dele).
  function pastaSoAbertas(p, caixas, zap){
    var t = pastaSemTreinamento(p, caixas, zap), base = t ? { name: t.custom_filter.name, query: t.custom_filter.query } : p;
    var pl = base && base.query && base.query.payload; if (!Array.isArray(pl) || pl.length !== 1) return t;
    var f = pl[0];
    if (!f || f.attribute_key !== 'inbox_id' || f.filter_operator !== 'equal_to' || f.query_operator !== null || !Array.isArray(f.values)) return t;
    // pasta SÓ de Treinamento (a pessoa ainda não tem caixa de clínica): não mexe agora; quando a caixa chegar, a pasta de 1 condição ainda entra no conserto da Treinamento e ganha o status junto
    var cx = Array.isArray(caixas) ? caixas : [], tr = {}, i, soTreino = f.values.length > 0;
    for (i = 0; i < cx.length; i++) if (cx[i] && /treinamento/i.test(String(cx[i].name || ''))) tr[cx[i].id] = 1;
    for (i = 0; i < f.values.length; i++) if (!tr[f.values[i]]) soTreino = false;
    if (soTreino) return t;
    var g = {}; for (var k in f) g[k] = f[k]; g.query_operator = 'and';
    return { custom_filter: { name: base.name, filter_type: 'conversation', query: { payload: [g, soAbertas()] } } };
  }
  function fechado(largura){ return typeof largura === 'number' && largura < 100; }
  function ativo(c, caminho, pastaId, ids){
    var p = String(caminho || '');
    function bate(rota, id){ var i = p.indexOf(rota + id); if (i < 0) return false; var fim = p.charAt(i + rota.length + String(id).length); return fim === '' || fim === '/' || fim === '?'; }
    if (c === 'zap') return pastaId !== null && pastaId !== undefined && bate('/custom_view/', pastaId);
    if (c !== 'ig' && c !== 'fb') return false;
    for (var k = 0; k < (ids || []).length; k++) if (bate('/inbox/', ids[k])) return true;
    return false;
  }
  function claroCss(pares){
    var v = [];
    for (var i = 0; i < (pares || []).length; i++) { var n = pares[i][0], x = String(pares[i][1] === undefined || pares[i][1] === null ? '' : pares[i][1]).trim(); if (n && x) v.push(n + ':' + x); }
    return v.length ? 'html[data-dd-wap][data-dd-wa] aside.bg-n-background.z-40.dark{' + v.join(';') + '}' : '';
  }
  function noGrupo(ids, id){ for (var i = 0; i < (ids || []).length; i++) if (ids[i] === id) return true; return false; }
  function naoLidas(lista, g){
    var o = { zap: 0, ig: 0, fb: 0 }, l = Array.isArray(lista) ? lista : [];
    for (var i = 0; i < l.length; i++) { var c = l[i]; if (!c || !(c.unread_count > 0)) continue; o[noGrupo(g && g.ig, c.inbox_id) ? 'ig' : noGrupo(g && g.fb, c.inbox_id) ? 'fb' : 'zap']++; }
    return o;
  }
  function rotuloN(n){ return n > 99 ? '99+' : String(n); }
  // o visto da mensagem que SAIU (a nota interna e a entrada não têm): 'read' | 'delivered' | 'sent'; failed/progress/outro = '' (sem visto)
  function visto(m){
    if (!m || m.private) return '';
    var mt = Number(m.message_type); if (mt !== 1 && mt !== 3) return '';
    return m.status === 'read' || m.status === 'delivered' || m.status === 'sent' ? m.status : '';
  }
  // REAÇÕES com emoji: no banco elas NÃO vêm marcadas; chegam como mensagem curta só de 1–2 emojis, sem anexo, respondendo (content_attributes.in_reply_to) à mensagem alvo.
  // Só contam as do PACIENTE (entrada) e o eco do celular da clínica (saída com external_echo): a equipe que responde «👍» citando pelo Atende está RESPONDENDO, e essa mensagem continua com o balão dela.
  // Cada lado tem UMA reação por alvo (a última troca a anterior: «👍» e depois «❤️» é só «❤️»). Devolve { alvos: { idDoAlvo: '👍❤️' }, soltas: { idDaMensagemDoEmoji: idDoAlvo } };
  // nota interna, texto com mais que emoji, símbolo comum (© ® ™ ‼) e mensagem com anexo não contam
  var EMOJI_REACAO = /^(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}\uFE0F?)*){1,2}$/u;
  function reacoes(msgs){
    var por = {}, alvos = {}, soltas = {}, l = Array.isArray(msgs) ? msgs : [];
    for (var i = 0; i < l.length; i++) {
      var m = l[i]; if (!m || m.private || (m.attachments && m.attachments.length)) continue;
      var ca = m.content_attributes, alvo = ca && ca.in_reply_to, t = String(m.content === undefined || m.content === null ? '' : m.content).trim();
      if (!alvo || !t || t.length > 12 || !EMOJI_REACAO.test(t) || /[\u00A9\u00AE\u203C\u2049\u2122]/.test(t)) continue;
      var mt = Number(m.message_type), lado = mt === 0 ? 'p' : (mt === 1 && ca.external_echo ? 'e' : '');
      if (!lado) continue;
      (por[alvo] = por[alvo] || {})[lado] = t; soltas[m.id] = alvo;
    }
    for (var k in por) alvos[k] = (por[k].p || '') + (por[k].e || '');
    return { alvos: alvos, soltas: soltas };
  }
  // o resumo rápido da última NOTA INTERNA na lista (a atendente leiga não precisa ler o texto técnico); nunca busca mensagem nenhuma
  function resumoNota(t){
    t = String(t || '');
    var d = t.match(/data\s*=\s*(\d{2})\/(\d{2})\/(\d{4})/i), h = t.match(/hora\s*=\s*(\d{1,2}:\d{2})/i), si = t.match(/situa[cç][aã]o\s*=\s*([^·\n]+)/i);
    if (/Agenda da franquia/i.test(t)) {
      if (d) { var dw = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'][new Date(+d[3], +d[2] - 1, +d[1]).getDay()]; return '📅 Consulta ' + dw + ' ' + d[1] + '/' + d[2] + (h ? ' às ' + h[1] : '') + (si ? ' · ' + si[1].trim() : ''); }
      return '📅 Consulta' + (si ? ': ' + si[1].trim() : ' atualizada');
    }
    if (/IA reativada/i.test(t)) return 'Sofia voltou a atender';
    if (/Sofia respondeu/i.test(t)) return 'Sofia respondeu';
    if (/IA pausada|Sofia NÃO responde/i.test(t)) return '⏸ Sofia pausada nesta conversa';
    if (/consulta-vespera/i.test(t) && /NÃO enviei/i.test(t)) return '🛑 Lembrete da véspera não enviado';
    var sr = t.match(/sem-resposta-(\d+)h/i); if (sr) return '⏰ Paciente sem resposta há ' + sr[1] + ' h';
    if (/alerta-sem-resposta|sem resposta/i.test(t)) return '⏰ Paciente sem resposta';
    var mn = t.match(/\[@([^\]]+)\]/); if (mn && /esperando/i.test(t)) return '🔔 ' + mn[1] + ': paciente esperando resposta';
    if (/^🤖 Régua/.test(t)) return 'Mensagem automática';
    return '🔒 Nota interna';
  }
  // as linhas cujo resumo veio da IA ganham o selo roxo «IA» antes do texto
  // o telefone da tela «Dados do contato» (celular) como no Android: +5511555501000 -> +55 11 5555-0100 (qualquer outra forma fica como veio)
  function fonePt(t){ var m = String(t || '').trim().match(/^\+55(\d{2})(\d{4,5})(\d{4})$/); return m ? '+55 ' + m[1] + ' ' + m[2] + '-' + m[3] : String(t || '').trim(); }
  // iPhone/iPad (Safari não tem o convite de instalação): pelo agente do navegador; o iPad novo se diz «Macintosh», mas tem tela de toque
  function ehIos(ua, plat, toques){ return /iPad|iPhone|iPod/.test(String(ua || '')) || (String(plat || '') === 'MacIntel' && Number(toques) > 1); }
  // a última mensagem que a linha da lista mostra, como o getLastMessage do Chatwoot 4.19: a mais nova (created_at) entre a última não-atividade carregada na conversa
  // e a «last_non_activity_message» da lista (a conversa pode ter só mensagens VELHAS carregadas; a da lista é então a mais nova). Empate: a carregada
  function ultimaMsg(c){
    var ms = c && Array.isArray(c.messages) ? c.messages : [], loja = null, api = (c && c.last_non_activity_message) || null;
    for (var i = ms.length - 1; i >= 0; i--) if (ms[i] && Number(ms[i].message_type) !== 2) { loja = ms[i]; break; }
    if (!loja) return api;
    if (!api) return loja;
    return Number(loja.created_at || 0) >= Number(api.created_at || 0) ? loja : api;
  }
  // o nome curto da equipe: o 1º nome («Maria Souza» → «Maria»), o título fica («Dra. Fulana Souza» → «Dra. Fulana»), o celular da unidade → «Celular»;
  // o usuário conector sem marca («🤖 Robô automático», «Conector <unidade>» do kit) → «Robô» (é o robô, nunca uma pessoa)
  function nomeCurto(n){
    var cru = String(n || '').trim();
    if (/^📱/.test(cru)) return 'Celular';
    if (/^🤖/.test(cru)) return 'Robô';
    n = cru.replace(/^[^A-Za-zÀ-ÿ0-9]+/, '').trim();
    if (/^celular(?![A-Za-zÀ-ÿ0-9])/i.test(n)) return 'Celular';
    if (/^(rob[oô]|conector)(?![A-Za-zÀ-ÿ0-9])/i.test(n)) return 'Robô';
    var p = n.split(/\s+/);
    if (/^(dra?|dr\.?a?)\.?$/i.test(p[0] || '') && p[1]) return p[0] + ' ' + p[1];
    return p[0] || '';
  }
  // quem mandou: o paciente (entrada) ou, na saída, a MESMA regra do rótulo do balão (tipo = função do chatwoot-rotulo-robo: {t, nome} ou null):
  //  sofia → «Sofia» (o nome do robô de conversa, quando ele tem); robo/auto (modelo da régua, espera da demora, convite) → «Robô»; gente → o nome curto.
  //  Nota interna, atividade, CSAT e remetente desconhecido = null (sem prefixo: autor que não se sabe não se inventa).
  //  st: 'falhou' (status failed) | 'enviando' (progress) — a lista então NÃO mostra o ✓✓ (o WhatsApp não mostra visto em mensagem que não saiu)
  function quemMandou(m, tipo){
    if (!m || m.private) return null;
    var mt = Number(m.message_type);
    if (mt === 0) return { lado: 'paciente', nome: '' };
    if (mt !== 1 && mt !== 3) return null;
    var r = typeof tipo === 'function' ? tipo(m) : null; if (!r) return null;
    var st = m.status === 'failed' ? 'falhou' : m.status === 'progress' ? 'enviando' : '';
    var s = m.sender || {}, ehBot = String(s.type || '').toLowerCase().replace(/[^a-z]/g, '') === 'agentbot';
    if (r.t === 'sofia') return { lado: 'ia', nome: (ehBot && nomeCurto(s.available_name || s.name)) || 'Sofia', st: st };
    if (r.t === 'robo' || r.t === 'auto') return { lado: 'nos', nome: 'Robô', st: st };
    var n = nomeCurto(r.nome);
    return n ? { lado: 'nos', nome: n, st: st } : null;
  }
  function ehIA(resumo){ return /^(Sofia voltou|Sofia respondeu|Mensagem automática)/.test(String(resumo || '')); }
  var ICONES = {
    zap: [['path', { d: 'M3.4 20.6l1.25-4.1a8.7 8.7 0 1 1 3.05 3z' }], ['path', { d: 'M9.1 8.6c.2-.5.5-.6.8-.6h.4c.2 0 .4.1.5.4l.6 1.5c.1.2 0 .4-.1.6l-.5.6c.6 1.2 1.5 2.1 2.7 2.7l.6-.5c.2-.1.4-.2.6-.1l1.5.6c.3.1.4.3.4.5v.4c0 .3-.1.6-.6.8-.6.3-1.4.4-2.3.1-2.2-.7-4-2.5-4.7-4.7-.3-.9-.2-1.7.1-2.3z' }]],
    ig: [['rect', { width: '18', height: '18', x: '3', y: '3', rx: '5' }], ['circle', { cx: '12', cy: '12', r: '3.8' }], ['path', { d: 'M17.2 6.8h.01' }]],
    fb: [['path', { d: 'M17 3h-2.6A4.4 4.4 0 0 0 10 7.4V10H7.5v3.6H10V21h3.6v-7.4h2.7l.7-3.6h-3.4V7.6c0-.6.4-1 1-1H17z' }]],
    gr: [['path', { d: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2' }], ['circle', { cx: '9', cy: '7', r: '4' }], ['path', { d: 'M22 21v-2a4 4 0 0 0-3-3.87' }], ['path', { d: 'M16 3.13a4 4 0 0 1 0 7.75' }]],
    rs: [['path', { d: 'M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z' }]],
    ct: [['path', { d: 'M16 2v2M8 2v2' }], ['path', { d: 'M7 22v-2a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v2' }], ['circle', { cx: '12', cy: '11', r: '3' }], ['rect', { width: '18', height: '20', x: '3', y: '2', rx: '2' }]],
    ia: [['path', { d: 'M10 4.5l1.3 3.7a3 3 0 0 0 1.9 1.9L17 11.4l-3.8 1.3a3 3 0 0 0-1.9 1.9L10 18.3l-1.3-3.7a3 3 0 0 0-1.9-1.9L3 11.4l3.8-1.3a3 3 0 0 0 1.9-1.9z' }], ['path', { d: 'M18 3v4M20 5h-4M19 16v3M20.5 17.5h-3' }]]
  };
  var NOMES = { zap: 'WhatsApp', gr: 'Grupos', ig: 'Instagram', fb: 'Facebook', rs: 'Resgate', ct: 'Contatos', ia: 'Sofia' };
  var DICAS = { zap: 'Conversas do WhatsApp', gr: 'Grupos do WhatsApp da clínica', ig: 'Mensagens do Instagram', fb: 'Mensagens do Facebook', rs: 'Resgate: pacientes para voltar a chamar', ct: 'Contatos: buscar um paciente', ia: 'Sofia, a IA da clínica' };
  return { ehIos: ehIos, fonePt: fonePt, rabos: rabos, canal: canal, agrupar: agrupar, pastaSemTreinamento: pastaSemTreinamento, pastaSoAbertas: pastaSoAbertas, pasta: pasta, fechado: fechado, ativo: ativo, claroCss: claroCss, naoLidas: naoLidas, rotuloN: rotuloN, visto: visto, reacoes: reacoes, resumoNota: resumoNota, ehIA: ehIA, ultimaMsg: ultimaMsg, nomeCurto: nomeCurto, quemMandou: quemMandou, ICONES: ICONES, NOMES: NOMES, DICAS: DICAS };
})()`;

export function logicaAparenciaJs(): string { return LOGICA_APARENCIA_JS; }
