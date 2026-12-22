/**
 * «Modo WhatsApp» no CRM (Chatwoot 4.19.1) — ideia do Gabriel (GAC), aprovada pelo João (04/12/2026); etapa 2: formato medido, não chutado.
 *
 * Por quê: as secretárias vivem no WhatsApp Web e acham o Kommo poluído (3 colunas). Aqui o Chatwoot fica com SÓ 2 colunas, no formato que elas já conhecem:
 *   lista de conversas à esquerda + a conversa à direita. Medidas e cores vêm de `tokens.json` (engenharia reversa só de ESTRUTURA e estilos computados, sem ler
 *   conversa, nome ou foto). NÃO entram aqui: código, CSS ou JS deles, ícones SVG, papel de parede, logo, o nome na tela, sons nem o arquivo da fonte deles
 *   (só a pilha de fontes do sistema, em texto: Helvetica Neue/Helvetica/Arial; nenhum arquivo de fonte é servido).
 *
 * O que muda (só VISUAL e atalhos; tudo é CSS escopado em `html[data-dd-wa]`):
 *  - a barra lateral vira um trilho fino só de ícones (64 px). Ela só abre no CLIQUE, como no WhatsApp Web (decisão do João, 05/12): um botão ☰ no topo do trilho abre a barra POR CIMA
 *    da lista (com sombra, borda e uma camada que escurece o resto); passar o mouse NÃO abre, nem o foco do teclado — o mouse parado num ícone mostra só o NOME dele (dica).
 *    Fecha com: clique fora (inclusive na camada escura), Esc, o ☰ de novo e depois de escolher um item que leva para outra tela; abrir/fechar um grupo (Conversas, Pastas, Canais…) não fecha.
 *    No celular (< 768 px) segue o menu do próprio Chatwoot;
 *  - a lista (largura 40% até 1300 px, 30% acima, mínimo 346), cabeçalho de 64 px com título verde, abas em «chips», linhas de 72 px com foto redonda de 48 px;
 *  - a conversa: fundo liso, cabeçalho de 64 px, balões com cantinho reto, hora DENTRO do balão (HH:MM), separador por dia («Hoje», «Ontem», dia da semana, data);
 *  - a aparência «WhatsApp Web» vale para TODOS nas contas do modo, sem volta (João, 11/12/2026); só o tema escuro do próprio Chatwoot fica sem ela: ver `chatwoot-aparencia-wa.ts`;
 *  - claro e escuro (`body.dark`, a classe que o Chatwoot põe no <body>) pelas mesmas variáveis `--dd-wa-*`;
 *  - o painel do contato/campos (a 3ª coluna) vira uma GAVETA: fechado por padrão, abre por cima da conversa pelo ícone do próprio Chatwoot; na primeira vez
 *    em que a tela abre, se o Chatwoot lembrava a gaveta aberta, ela é fechada (uma única vez por carregamento);
 *  - atalhos (só computador): Esc fecha a gaveta; Ctrl+Alt+P abre/fecha a gaveta. Botão «ir para o fim» com contador de mensagens novas (um botão no <body>, fora da árvore do Vue).
 *    Enter envia e Shift+Enter quebra linha (OK do João, 04/12): clica o botão «Enviar» do próprio Chatwoot (nota privada vai como nota), só ≥ 768 px, nunca durante IME,
 *    com lista aberta (@, /, emoji, variável) ou campo vazio; o rótulo do botão vira «Enviar (↵)». Não mexe na preferência Enter/Ctrl+Enter do perfil.
 *
 * Escritas: NENHUMA em conversa, contato ou etiqueta. A única gravação é a da gaveta (`updateUISettings`): o servidor do Chatwoot TROCA o `ui_settings` inteiro (sem merge),
 * então vai o objeto COMPLETO da pessoa com só `is_contact_sidebar_open` mudado, e só depois de as preferências terem carregado (o getter devolve `{}` antes disso).
 * O layout expandido da lista é só LIDO (marca `data-dd-wa-exp`); a preferência da pessoa nunca é trocada.
 *
 * Chave (por CONTA do Chatwoot): `CHATWOOT_MODO_WHATSAPP_CONTAS=1,7` — lista de ids de conta separada por vírgula. Vazia/ausente (padrão) = o bloco NÃO ENTRA no `menu.js`
 * e o arquivo sai BYTE A BYTE igual ao de antes. Granularidade de CAIXA não existe: a tela do Chatwoot é uma só para todas as caixas da conta.
 * Cada pessoa pode sair do modo no próprio navegador: abrir qualquer tela com `?modo=padrao` (volta com `?modo=whatsapp`); fica guardado no localStorage.
 *
 * Bloco INDEPENDENTE dentro do `menu.js` (`;try{ … }catch(e){}`): se falhar ao executar, o menu, a assistente, o guia e o selo seguem.
 * Dependências do Chatwoot 4.19.1 (o que quebra se atualizar): ver os seletores em CSS_MODO_WHATSAPP e o JS; todos falham «aberto» (sem efeito, nunca sem tela).
 */

import { CSS_LOTE3, logicaLote3Js } from './chatwoot-aparencia-lote3.js';
import { tipoDaMensagemJs } from './chatwoot-rotulo-robo.js';
import { CSS_MIDIA, logicaMidiaJs } from './chatwoot-aparencia-midia.js';
import { CSS_PC, logicaPcJs } from './chatwoot-aparencia-pc.js';
import { CSS_TEMA, logicaTemaJs } from './chatwoot-aparencia-tema.js';
import { CSS_PESQUISA, logicaPesquisaJs } from './chatwoot-aparencia-pesquisa.js';
import { CSS_APERFEICOAR, logicaAperfeicoarJs } from './chatwoot-aparencia-aperfeicoar.js';
import { CSS_FILTROS, logicaFiltrosJs } from './chatwoot-aparencia-filtros.js';
import { CSS_ANIMA, logicaAnimaJs } from './chatwoot-aparencia-anima.js';
import { CSS_RESP, logicaRespJs } from './chatwoot-aparencia-resp.js';
import { CSS_NOTAS, logicaNotasJs } from './chatwoot-aparencia-notas.js';
import { CSS_MOTIVO_FALHA, logicaMotivoFalhaJs } from './chatwoot-motivo-falha.js';
import { ETAPAS_GRUPOS, ETAPAS_TRATAMENTO_GRUPO, CSS_MENU_ETAPAS } from './chatwoot-etapas-molde.js';
import { CSS_PACOTE2, logicaPacote2Js } from './chatwoot-aparencia-pacote2.js';
import { CSS_VENDA, logicaVendaJs } from './chatwoot-aparencia-venda.js';
import { CSS_RESTOS, logicaRestosJs } from './chatwoot-aparencia-restos.js';

import { logicaCrmEnxutoJs } from './chatwoot-crm-enxuto-logica.js';
import { CSS_APARENCIA_WA, logicaAparenciaJs } from './chatwoot-aparencia-wa.js';

/** Lê `CHATWOOT_MODO_WHATSAPP_CONTAS`: ids inteiros positivos, únicos; lixo é ignorado. Vazio = desligado. */
export function modoWhatsappContas(env: NodeJS.ProcessEnv = process.env): number[] {
  const ids = String(env.CHATWOOT_MODO_WHATSAPP_CONTAS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^[1-9]\d{0,9}$/.test(s))
    .map(Number);
  return [...new Set(ids)].sort((a, b) => a - b);
}

/** Lê `CRM_CAIXAS_SEM_ENVIO` (ex.: "3" ou "3,7"): ids das caixas que NÃO enviam mais (número desligado). Elas não aparecem em «Enviar por» nem nas etiquetas. Vazio = nenhuma. */
export function caixasSemEnvio(env: NodeJS.ProcessEnv = process.env): number[] {
  const ids = String(env.CRM_CAIXAS_SEM_ENVIO ?? '').split(',').map((x) => x.trim()).filter((x) => /^[1-9]\d{0,9}$/.test(x)).map(Number);
  return [...new Set(ids)].sort((a, b) => a - b);
}

export const modoWhatsappLigado = (env: NodeJS.ProcessEnv = process.env): boolean => modoWhatsappContas(env).length > 0;

const R = 'html[data-dd-wa]';
// SÓ a barra principal: a <aside> que tem um <main> como irmão seguinte (Captain, automações e painéis laterais também são <aside> e não podem encolher para 64 px)
const BARRA = 'aside:has(~main)';
// a barra só abre pelo clique no ☰: o JS grava `data-dd-wa-menu` no <html> (nunca `:hover` nem `:focus-within`, que abriam por cima da lista só de passar o mouse)
const MENU = 'data-dd-wa-menu';
// DOIS degraus de z-index. Normal (nenhuma tela do menu.js aberta): ABAIXO do balão «Nova conversa» do Chatwoot (9999, colado no <body>) e das janelas dele (9990), para o
// balão e as janelas nunca ficarem escurecidos nem com o clique caindo na camada. Com uma tela do menu.js aberta (o menu.js põe `dd-tela-aberta` no <html>; ela fica em z-index 2147483000,
// `cam.style.cssText` em funil.controller.ts, e um teste lê o valor do código): a barra aberta, a camada, o ☰ e a dica sobem ACIMA dela, senão o ☰ parece morto; aí o balão e as
// janelas do Chatwoot sobem junto (ficam acima da camada), senão abririam escondidos atrás da tela. O teto do navegador é 2147483647.
const Z_CAMADA = 9000, Z_BARRA = 9010, Z_DICA = 9020;
const Z_CAMADA_TELA = 2147483010, Z_BARRA_TELA = 2147483020, Z_SOBRE_TELA = 2147483030, Z_DICA_TELA = 2147483040;
// o balão (Popover.vue) e a janela (modal-mask) do Chatwoot: contam como «dentro» para o clique e o foco, e nunca ficam atrás da camada
const SOBRE = '[data-popover-content],.modal-mask';
const TELA = `${R}.dd-tela-aberta`;
const RECOLHIDA = `${R}:not([${MENU}]) ${BARRA}`;
const ABERTA = `${R}[${MENU}] ${BARRA}`;
// o layout EXPANDIDO da lista (preferência do usuário no Chatwoot: linha única `grid h-12`, lista em tela cheia e conversa em outra tela) NÃO é reformatado: o JS marca
// `data-dd-wa-exp` no <html> e o que depende do formato condensado (largura da lista e linhas de 2 linhas) só vale sem essa marca. Não trocamos a preferência da pessoa.
const COND = 'html[data-dd-wa]:not([data-dd-wa-exp])';
const LISTA = `${R} .conversations-list-wrap`;
const LISTA_C = `${COND} .conversations-list-wrap`;
// os botões do cabeçalho da lista (filtro, ordenar, recolher; o «voltar» do filtro aplicado): nunca os de dentro dos balões que abrem deles
const CAB_BTN = [`${LISTA}>div:first-child>div>button`, `${LISTA}>div:first-child>div>div>button`];
const LINHA = `${COND} .conversations-list .conversation`;
// o cabeçalho de verdade da conversa (Chatwoot 4.19.1, medido no DOM) é o filho direto da coluna que CONTÉM `.actions--container` (resolver, mais ações) — não «o 1º filho»: a faixa roxa
// do selo da Sofia (`data-dd-sofia-barra`, chatwoot-selo-sofia) e a faixa «Pausar a Sofia» (`data-dd-pausar`, chatwoot-botao-pausar) entram como 1º filho da conversa e NÃO são cabeçalho;
// no estado vazio («selecione uma conversa») não há `.actions--container`, então a ilustração também não ganha altura de 64 px
const CABEC = `${R} .conversation-details-wrap>div:has(.actions--container):not([data-dd-sofia-barra]):not([data-dd-pausar])`;
const BAL = `${R} .left-bubble,${R} .right-bubble`;

/**
 * O CSS inteiro, uma regra por item. TODA regra começa em `html[data-dd-wa]` (ou está dentro de um @media): sem o atributo no <html>, nada muda (um teste confere).
 * Sem `url(...)`, sem imagem, sem fonte externa. Valores = `tokens.json` (medidos); o escuro troca só as variáveis.
 */
const REGRAS: string[] = [
  // ── paleta (medida): claro; o escuro (a classe `dark` fica no <body> do Chatwoot, não no <html>) só troca as variáveis ────────────────────────────────────────────────────────────────
  `${R}{--dd-wa-verde:#1DAA61;--dd-wa-verde-claro:#D9FDD3;--dd-wa-verde-texto:#15603E;--dd-wa-verde-hover:#e7f3ec;--dd-wa-hover:rgba(194,189,184,.15);--dd-wa-trilho:#F7F5F3;--dd-wa-lista:#fff;--dd-wa-texto:#0A0A0A;--dd-wa-texto2:rgba(0,0,0,.6);--dd-wa-chat:#EAEBEB;--dd-wa-linha:rgba(0,0,0,.2);--dd-wa-in:#fff;--dd-wa-out:#D9FDD3;--dd-wa-pilula:rgba(255,255,255,.9);--dd-wa-nao-lida-texto:#fff;--dd-wa-borda:rgba(0,0,0,.08);--dd-wa-fonte:"Helvetica Neue",Helvetica,Arial,sans-serif;--dd-wa-foco:#0F7A43;--dd-wa-nota-fundo:#FFF5D6;--dd-wa-nota-texto:#6B5B2E;--dd-wa-citacao:rgba(11,20,26,.05)}`,
  `${R} body.dark,${R}[data-wap-escuro] body{--dd-wa-verde:#21C063;--dd-wa-verde-claro:#103529;--dd-wa-verde-texto:#D9FDD3;--dd-wa-verde-hover:#103529;--dd-wa-hover:rgba(255,255,255,.1);--dd-wa-trilho:#1D1F1F;--dd-wa-lista:#161717;--dd-wa-texto:#FAFAFA;--dd-wa-texto2:rgba(255,255,255,.6);--dd-wa-chat:#0A0A0A;--dd-wa-linha:rgba(255,255,255,.1);--dd-wa-in:#242626;--dd-wa-out:#103529;--dd-wa-pilula:#1D1F1F;--dd-wa-nao-lida-texto:#0A0A0A;--dd-wa-borda:rgba(255,255,255,.08);--dd-wa-foco:#21C063;--dd-wa-nota-fundo:rgba(245,166,35,.18);--dd-wa-nota-texto:#F3DFA8;--dd-wa-citacao:rgba(255,255,255,.08)}`,
  // ── trilho de ícones: 64 px, botões redondos de 40 (só telas de computador; no celular vale o menu do Chatwoot) ───────────────
  '@media (min-width:768px){',
  // SEM `margin` na transição: o flex-basis troca 64→224 na hora e a margem de -160 px animada fazia a LISTA pular (225 px e voltar) a cada clique no ☰; nem `flex-basis`
  // animado: a borda levaria 160 ms para voltar a 64 e o margem() do menu.js (funil.controller.ts) poderia ler 224 e abrir a tela fora do lugar
  `${R} ${BARRA}{width:64px!important;min-width:64px;flex:0 0 64px;position:relative;z-index:50;background:var(--dd-wa-trilho)!important;border-width:0!important;transition:width .16s ease,box-shadow .16s ease}`,
  // aberta pelo ☰: 224 px POR CIMA da lista (a coluna segue com 64 px: margem negativa), acima da camada escura, com borda e sombra bem visíveis
  `${ABERTA}{width:224px!important;flex-basis:224px!important;margin-right:-160px;z-index:${Z_BARRA};border-width:0 1px 0 0!important;border-style:solid;border-color:var(--dd-wa-linha);box-shadow:8px 0 32px rgba(16,24,40,.32)}`,
  // menu azul-marinho do DASHBOARD_SCRIPTS (ele põe a classe `dark` na própria <aside>, mesmo no tema claro, e pinta o fundo de #0b122b): as variáveis do trilho são
  // refeitas AQUI, para o ícone, o realce, o anel da bolinha vermelha e o fundo seguirem o azul-marinho sem depender de seletor de fora nem de `!important`
  `${R} ${BARRA}.dark{--dd-wa-trilho:#0B122B;--dd-wa-texto:#fff;--dd-wa-texto2:rgba(255,255,255,.74);--dd-wa-hover:rgba(255,255,255,.1)}`,
  `${R} ${BARRA}>section:first-of-type{margin:0;padding:10px 12px 0;gap:0}`,
  `${R} ${BARRA}>section:first-of-type>div:first-child{padding:0}`,
  `${R} ${BARRA} nav{padding:0 12px 10px;gap:4px;overflow-x:clip}`,
  `${R} ${BARRA} nav>ul{gap:4px}`,
  `${RECOLHIDA} nav a{width:40px;height:40px;margin:0 auto;padding:0;justify-content:center;border-radius:9999px}`,
  `${RECOLHIDA} nav a>div:first-child{margin:0}`,
  `${RECOLHIDA} nav a>div:first-child>*{width:24px;height:24px}`,
  `${RECOLHIDA} nav a>div:not(:first-child),${RECOLHIDA} nav a>span[class*="chevron"]{display:none}`,
  // a setinha «v» que o menu.js põe dentro do <a> de «Hoje» (button[data-hoje-seta], funil.controller.ts; só a atendente a tem escondida) empurrava o ícone para fora do centro no
  // trilho fechado. Com o painel aberto pelo ☰ ela volta, para abrir e fechar o grupo.
  `${RECOLHIDA} nav [data-hoje-seta]{display:none}`,
  `${RECOLHIDA} nav li>ul,${RECOLHIDA} nav li>div{display:none}`,
  `${RECOLHIDA} nav [data-oport-menu],${RECOLHIDA} nav [data-mkt-menu],${RECOLHIDA} nav [data-gestor-menu],${RECOLHIDA} nav [data-metricas-menu]{display:none}`,
  `${RECOLHIDA}>section:first-of-type>div:first-child>div:not(:first-child),${RECOLHIDA}>section:first-of-type>div:nth-child(2){display:none}`,
  `${RECOLHIDA}>section:first-of-type>div:first-child{justify-content:center;height:40px}`,
  `${RECOLHIDA}>section:last-of-type button>div{display:none}`,
  `${RECOLHIDA} nav a:focus-visible{outline:2px solid var(--dd-wa-foco);outline-offset:1px}`,
  // botão ☰: o 1º filho da própria barra (no fluxo, 40 px, acima do cabeçalho do Chatwoot: acompanha o aviso de versão nova e não deixa vão); as 3 barras são desenhadas em CSS, sem ícone de terceiros.
  // A camada que escurece o resto com a barra aberta é um nó no <body>, fora da árvore do Vue
  `${R} ${BARRA}>[data-dd-wa-menu-btn]{flex:none;width:40px;height:40px;margin:10px 12px 0;padding:0;border:0;border-radius:9999px;cursor:pointer;color:var(--dd-wa-texto2);background:linear-gradient(currentColor,currentColor) center 13px/18px 2px no-repeat,linear-gradient(currentColor,currentColor) center 19px/18px 2px no-repeat,linear-gradient(currentColor,currentColor) center 25px/18px 2px no-repeat}`,
  `${R} ${BARRA}>[data-dd-wa-menu-btn]:hover,${R}[${MENU}] ${BARRA}>[data-dd-wa-menu-btn]{background-color:var(--dd-wa-hover);color:var(--dd-wa-texto)}`,
  `${R} ${BARRA}>[data-dd-wa-menu-btn]:focus-visible{outline:2px solid var(--dd-wa-foco);outline-offset:2px}`,
  `${R} [data-dd-wa-scrim]{position:fixed;inset:0;z-index:${Z_CAMADA};background:rgba(0,0,0,.4)}`,
  // com uma tela do menu.js aberta: tudo sobe acima dela; o balão e as janelas do Chatwoot sobem acima da camada e da barra
  `${TELA}[${MENU}] ${BARRA}{z-index:${Z_BARRA_TELA}}`,
  `${TELA} [data-dd-wa-scrim]{z-index:${Z_CAMADA_TELA}}`,
  `${TELA} [data-dd-wa-dica]{z-index:${Z_DICA_TELA}}`,
  `${TELA}[${MENU}] [data-popover-content],${TELA}[${MENU}] .modal-mask{z-index:${Z_SOBRE_TELA}!important}`,
  `${R} ${BARRA}>[data-dd-wa-menu-btn]:not([hidden]){display:block}`,
  `${R}[${MENU}] [data-dd-wa-scrim]{display:block}`,
  `${R} ${BARRA} nav a:hover{background:var(--dd-wa-hover)!important}`,
  `${R} ${BARRA} nav a.bg-n-alpha-2,${R} ${BARRA} nav a.text-n-slate-12.font-medium{background:var(--dd-wa-hover)!important}`,
  `${R} ${BARRA} nav a svg,${R} ${BARRA} nav a [class*="i-lucide"]{color:var(--dd-wa-texto2)}`,
  `${R} ${BARRA} nav a.bg-n-alpha-2 svg,${R} ${BARRA} nav a.bg-n-alpha-2 [class*="i-lucide"]{color:var(--dd-wa-texto)}`,
  // a barra por papel (chatwoot-barra-papel.ts): sem o rótulo «Ferramentas» no trilho; o contador vermelho das pastas (escondidas no trilho) vira uma bolinha no ícone de «Conversas»
  `${RECOLHIDA} nav [data-dd-ferramentas]{display:none}`,
  `${RECOLHIDA} nav li:has(a[data-dd-conta])>a:first-child{position:relative}`,
  `${RECOLHIDA} nav li:has(a[data-dd-conta])>a:first-child::after{content:"";position:absolute;top:4px;right:4px;width:12px;height:12px;border-radius:50%;background:#DC2626;box-shadow:0 0 0 2px var(--dd-wa-trilho)}`,
  // ── lista: 40% da janela até 1300 px, 30% acima (mín. 346); cabeçalho 64 px; chips; linhas de 72 px ─────────────────────────────
  `${LISTA}{background:var(--dd-wa-lista);border-width:0 1px 0 0;border-style:solid;border-color:var(--dd-wa-borda);font-family:var(--dd-wa-fonte)}`,
  `${LISTA_C}{width:40vw!important;min-width:346px;flex:0 0 auto}`,
  `${LISTA}>div:first-child{height:64px;padding:10px 20px;gap:0}`,
  `${LISTA}>div:first-child>div>h1{font-size:22px;line-height:28px;font-weight:700;color:var(--dd-wa-verde)}`,
  // SÓ os botões do próprio cabeçalho (ChatListHeader.vue do 4.19.1): filho direto do grupo, ou do `div.relative` que embrulha o filtro/ordenar. Os balões «Filtrar conversas» e
  // «Ordenar» moram MAIS FUNDO (div.absolute dentro do div.relative): com `button` solto, o círculo de 40 px pegava os selects e as opções deles («Res», «Per», «Aplicar filtros» num círculo)
  `${CAB_BTN.join(',')}{width:40px;height:40px;border-radius:9999px;justify-content:center;color:var(--dd-wa-texto)}`,
  `${CAB_BTN.map((b) => `${b}:hover`).join(',')}{background:var(--dd-wa-hover)}`,
  `${CAB_BTN.map((b) => `${b} span[class*="i-lucide"]`).join(',')}{width:24px;height:24px}`,
  `${LISTA}>div:first-child>div:last-child{gap:0}`,
  `${LISTA}>div:nth-child(2){height:42px;padding:4px 10px 6px 20px;margin:0;border:0}`,
  `${LISTA}>div:nth-child(2) ul{gap:8px;padding:0;min-width:0}`,
  `${LISTA}>div:nth-child(2) li{margin:0}`,
  `${LISTA}>div:nth-child(2) li>a{height:32px;padding:0 8px 0 12px;border:1px solid var(--dd-wa-linha);border-radius:9999px;font-size:14px;line-height:20px;letter-spacing:.16px;font-weight:600;color:var(--dd-wa-texto2);gap:4px}`,
  `${LISTA}>div:nth-child(2) li>a::after{display:none}`,
  `${LISTA}>div:nth-child(2) li>a[class*="text-n-blue-11"]{background:var(--dd-wa-verde-claro);color:var(--dd-wa-verde-texto)}`,
  `${LISTA}>div:nth-child(2) li>a>div{background:transparent;color:inherit;min-width:0;height:16px;padding:0;margin:0;font-size:12px;line-height:16px;font-weight:600}`,
  `${R} .conversations-list{padding-top:8px}`,
  `${LINHA}{height:72px;margin:0 10px 4px;padding:0;border:0!important;border-radius:12px;align-items:stretch;background:transparent;max-width:none}`,
  `${LINHA}::before{display:none}`,
  // selo «Sofia atendendo» (chatwoot-selo-sofia, ligado por padrão): a regra da linha acima ganha dele por especificidade, então ele é refeito aqui para a linha de 72 px:
  // fundo roxo leve + faixa de 5 px na esquerda; a etiqueta (::after) fica na faixa de cima, na altura do nome, e o texto da linha desce para não ficar por baixo dela
  `${LINHA}[data-dd-sofia]{background-image:linear-gradient(rgba(124,58,237,.10),rgba(124,58,237,.10));box-shadow:inset 5px 0 0 #7C3AED}`,
  `${LINHA}[data-dd-sofia]::after{top:0;left:76px}`,
  `${LINHA}[data-dd-sofia]>div:nth-child(2){justify-content:flex-end;padding-bottom:6px;box-sizing:border-box}`,
  `${LINHA}:hover,${LINHA}.active{background-color:var(--dd-wa-hover)!important}`,
  `${LINHA}>div:first-child{width:76px;flex:0 0 76px;height:72px;display:flex;align-items:center;justify-content:center;padding:0 15px 0 13px}`,
  `${LINHA}>div:first-child>span{margin:0}`,
  `${LINHA} [class*="group/avatar"],${LINHA} [class*="group/avatar"]>span{border-radius:9999px!important}`,
  `${LINHA} [class*="group/avatar"]{width:48px!important;height:48px!important;margin:0!important;font-size:18px!important}`,
  `${LINHA} [class*="group/avatar"]>span{width:48px!important;height:48px!important;font-size:18px!important}`,
  `${LINHA}>div:nth-child(2){padding:0 15px 0 0;display:flex;flex-direction:column;justify-content:center;height:72px}`,
  `${LINHA}>div:nth-child(2)>div:first-child{display:none}`,
  // as pílulas de etiqueta (3ª linha do cartão) não cabem nas 72 px: ficam só no DOM (o selo da Sofia as lê de lá); a pessoa as vê na conversa e no painel do contato
  `${LINHA}>div:nth-child(2)>div.absolute~div{display:none}`,
  `${LINHA} h4.conversation--user{flex:0 0 auto;height:24px;margin:0;padding:0 56px 0 0;font-size:16px;line-height:24px;font-weight:400;color:var(--dd-wa-texto);text-transform:none}`,
  `${LINHA} h4.conversation--user+div{flex:0 0 auto;margin:0;padding:0 28px 0 0;height:20px;line-height:20px;font-size:14px;font-weight:400;color:var(--dd-wa-texto2)}`,
  `${LINHA} h4.conversation--user+div span{font-weight:400}`,
  `${LINHA}>div:nth-child(2)>div.absolute{top:0;right:15px;height:100%;align-items:flex-end;justify-content:flex-start;gap:0;left:auto}`,
  `${LINHA}>div:nth-child(2)>div.absolute>span:first-child{margin-top:17px;font-size:12px;line-height:16px;color:var(--dd-wa-texto2)}`,
  `${LINHA}>div:nth-child(2)>div.absolute>span:first-child *{font-size:12px;line-height:16px;color:inherit}`,
  `${LINHA}>div:nth-child(2)>div.absolute>span.bg-n-teal-9{margin-top:6px;min-width:20px;max-width:none;height:20px;padding:0 4px;background:var(--dd-wa-verde);color:var(--dd-wa-nao-lida-texto);font-size:12px;line-height:16px;font-weight:600}`,
  '}',
  '@media (min-width:1300px){',
  `${LISTA_C}{width:30vw!important}`,
  `${CABEC}{height:64px;min-height:64px}`,
  '}',
  // o ☰ e a camada só existem em tela de computador (no celular vale o menu do próprio Chatwoot); a dica com o NOME do ícone vale só com o trilho fechado
  `${R} [data-dd-wa-menu-btn],${R} [data-dd-wa-scrim]{display:none}`,
  `${R} [data-dd-wa-dica]{position:fixed;z-index:${Z_DICA};transform:translateY(-50%);pointer-events:none;padding:6px 10px;border-radius:6px;background:var(--dd-wa-texto);color:var(--dd-wa-lista);font:600 13px/18px var(--dd-wa-fonte);white-space:nowrap;box-shadow:0 2px 8px rgba(11,20,26,.35)}`,
  // ── a conversa: fundo liso, cabeçalho 64 px, balões, separador por dia ────────────────────────────────────────────────────────
  `${R} .conversation-details-wrap{background:var(--dd-wa-chat);font-family:var(--dd-wa-fonte)}`,
  `${R} .conversation-panel{background:var(--dd-wa-chat)}`,
  // estado vazio («selecione uma conversa»): o único filho da coluna ocupa tudo e herda o fundo da conversa (a ilustração e as teclas seguem inteiras)
  `${R} .conversation-details-wrap>div:only-child,${R} .conversation-details-wrap>div:only-child>div:first-child{background:var(--dd-wa-chat)}`,
  `${CABEC}{min-height:64px;padding:0 16px!important;background:var(--dd-wa-lista);border-bottom:0!important;align-items:center}`,
  `${CABEC} [class*="group/avatar"],${CABEC} [class*="group/avatar"]>span{width:40px!important;height:40px!important;border-radius:9999px!important}`,
  `${CABEC} [class*="group/avatar"]>span{font-size:16px!important}`,
  `${CABEC} span.font-medium{font-size:16px;line-height:21px;font-weight:400;color:var(--dd-wa-texto)}`,
  `${CABEC} .conversation--header--actions,${CABEC} .conversation--header--actions button{font-size:13px;line-height:20px;color:var(--dd-wa-texto2)}`,
  `${R} .message-bubble-container{margin-bottom:2px}`,
  `${R} .message-bubble-container>div{grid-template-columns:minmax(0,1fr)!important}`,
  `${R} .message-bubble-container [class*="grid-area:avatar"]{display:none}`,
  `${R} .message-bubble-container [class*="grid-area:bubble"]{margin-left:0!important;margin-right:0!important}`,
  // max-width em vw (não em %): % de um pai que se ajusta ao conteúdo estrangula o balão
  `${BAL}{display:flex;flex-wrap:nowrap;align-items:flex-end;column-gap:4px;padding:6px 7px 8px 9px!important;border-radius:7.5px;max-width:min(560px,65vw)!important;box-shadow:0 1px .5px rgba(11,20,26,.13);font-size:14px;line-height:20px;letter-spacing:.16px;color:var(--dd-wa-texto)}`,
  `${R} .left-bubble{border-top-left-radius:0;background:var(--dd-wa-in)!important}`,
  `${R} .right-bubble{border-top-right-radius:0}`,
  `${R} .right-bubble.bg-n-solid-blue{background:var(--dd-wa-out)!important}`,
  `${R} .left-bubble .prose-bubble,${R} .right-bubble .prose-bubble{color:var(--dd-wa-texto);font-size:14px;line-height:20px;letter-spacing:.16px}`,
  `${R} .left-bubble .prose-bubble p,${R} .right-bubble .prose-bubble p{line-height:20px}`,
  `${R} .left-bubble .prose-bubble>p:first-child,${R} .right-bubble .prose-bubble>p:first-child{margin-top:0}`,
  `${R} .left-bubble .prose-bubble>p:last-child,${R} .right-bubble .prose-bubble>p:last-child{margin-bottom:0}`,
  `${R} .left-bubble>div:first-child,${R} .right-bubble>div:first-child{flex:1 1 auto;min-width:0}`,
  `${R} .left-bubble>div:not(:first-child),${R} .right-bubble>div:not(:first-child){margin:0 0 -3px auto!important;font-size:12px;line-height:16px;flex:0 0 auto;padding-top:0;color:var(--dd-wa-texto2)}`,
  // RESPOSTA COM CITAÇÃO (07/12, «tá meio quebrado»): o 1º filho do balão é o bloco citado (div.cursor-pointer.rounded-lg). Com o balão em linha, a citação ficava
  // ao lado e o texto (2º filho) pegava o estilo da hora. Igual ao WhatsApp: citação em cima, largura toda, barra verde à esquerda; o texto embaixo, tamanho normal.
  `${R} :is(.left-bubble,.right-bubble):has(>div.cursor-pointer.rounded-lg:first-child){flex-wrap:wrap!important}`,
  `${R} :is(.left-bubble,.right-bubble)>div.cursor-pointer.rounded-lg:first-child{flex:0 0 100%!important;margin:0 0 4px!important;padding:5px 8px!important;border-left:4px solid #06cf9c;border-radius:7.5px!important;background:var(--dd-wa-citacao)!important;color:var(--dd-wa-texto2);font-size:13px;line-height:18px}`,
  `${R} :is(.left-bubble,.right-bubble):has(>div.cursor-pointer.rounded-lg:first-child)>div:nth-child(2){flex:1 1 auto!important;margin:0!important;font-size:14px!important;line-height:20px!important;color:var(--dd-wa-texto)!important;min-width:0;overflow-wrap:anywhere}`,
  `${R} :is(.left-bubble,.right-bubble)>div.cursor-pointer.rounded-lg:first-child .prose-bubble{font-size:13px!important;line-height:18px!important;color:var(--dd-wa-texto2)!important}`,
  // a hora do balão vira só HH:MM (o JS grava `data-dd-hora`); sem o atributo vale o texto do Chatwoot
  `${R} time[data-dd-hora]{font-size:0}`,
  `${R} time[data-dd-hora]::after{content:attr(data-dd-hora);font-size:12px;line-height:16px;color:var(--dd-wa-texto2)}`,
  // separador por dia: o JS grava `data-dd-dia` na 1ª mensagem de cada dia; a pílula nasce no ::after (o ::before é do rótulo «quem respondeu», do chatwoot-rotulo-robo)
  `${R} .message-bubble-container[data-dd-dia]{position:relative;margin-top:44px!important}`,
  `${R} .message-bubble-container[data-dd-dia]::after{content:attr(data-dd-dia);position:absolute;top:-34px;left:50%;transform:translateX(-50%);padding:4px 12px;border-radius:6px;background:var(--dd-wa-pilula);color:var(--dd-wa-texto2);font:600 12px/16px var(--dd-wa-fonte);box-shadow:0 0 1px 1px rgba(0,0,0,.06),0 1px 0 0 rgba(0,0,0,.05);white-space:nowrap;pointer-events:none}`,
  // a 1ª mensagem do dia pode ter também o rótulo de quem respondeu (::before em -19 px): a pílula sobe mais para não sobrepor. O `!important` é de propósito: o
  // chatwoot-rotulo-robo põe `margin-top:22px!important` em todo balão com rótulo, e sem ele a pílula do dia caía POR CIMA do balão anterior (visto em 07/12, conversa 2722)
  `${R} .message-bubble-container[data-dd-dia][data-dd-rotulo]{margin-top:64px!important}`,
  `${R} .message-bubble-container[data-dd-dia][data-dd-rotulo]::after{top:-54px}`,
  // o rótulo «Enviar (CTRL + ↵)» mentiria com o Enter enviando: o JS grava `data-dd-enviar` («Enviar (↵)») só em tela de computador
  `${R} .reply-box button[type="submit"][data-dd-enviar]>span{display:none}`,
  `${R} .reply-box button[type="submit"][data-dd-enviar]::after{content:attr(data-dd-enviar);white-space:nowrap}`,
  // botão «ir para o fim» (criado pelo JS no <body>, fora da árvore do Vue; chevron desenhado em CSS, sem ícone de terceiros)
  `${R} [data-dd-wa-fim]{position:fixed;z-index:55;width:40px;height:40px;padding:0;border:0;border-radius:9999px;background:var(--dd-wa-lista);color:var(--dd-wa-texto2);box-shadow:0 1px 3px rgba(11,20,26,.3);cursor:pointer}`,
  `${R} [data-dd-wa-fim][hidden]{display:none}`,
  `${R} [data-dd-wa-fim]::before{content:"";position:absolute;left:50%;top:50%;width:9px;height:9px;border:solid currentColor;border-width:0 2px 2px 0;transform:translate(-50%,-70%) rotate(45deg)}`,
  `${R} [data-dd-wa-fim]:focus-visible{outline:2px solid var(--dd-wa-foco);outline-offset:2px}`,
  `${R} [data-dd-wa-fim] span{position:absolute;top:-8px;right:-4px;min-width:20px;height:20px;padding:0 4px;border-radius:9999px;background:var(--dd-wa-verde);color:var(--dd-wa-nao-lida-texto);font:600 12px/20px var(--dd-wa-fonte);text-align:center}`,
  `${R} [data-dd-wa-fim] span:empty{display:none}`,
  // ── o painel do contato vira gaveta por cima da conversa (a conversa não encolhe) ──────────────────────────────────────────
  `${R} .conversation-details-wrap~div.fixed,${R} .conversation-details-wrap~div[class*="transition-transform"]{position:fixed!important;top:0;right:0;height:100%;width:min(380px,100vw)!important;min-width:0!important;max-width:100vw;z-index:60;box-shadow:-14px 0 36px rgba(16,24,40,.18)}`,
  // ── conversa mais AMPLA (pedido da Suzanne, 07/12/2026: «muito compacta a parte de mensagens») ─────────────────────────────────────────────
  // «Caixa de Entrada» (a lista de AVISOS do Chatwoot, rota inbox_view) sai do menu: as conversas ficam em «Conversas». Só esconde o item; a rota e os avisos seguem.
  `${R} ${BARRA} nav li:has(>a[href$="/inbox-view"]){display:none!important}`,
  // faixa «Pausar a Sofia» (chatwoot-botao-pausar) numa linha só, ~39 px (prévia aprovada pelo João, 07/12): título em 1 linha com reticências, a frase de ajuda (`.dd-sub`)
  // fica escondida até clicar em «▾ ver detalhes» (o botão `.dd-ver`, feito pelo chatwoot-botao-pausar, alterna `data-dd-aberto` e `aria-expanded`) e «Devolver/Pausar» fica mais baixo, sempre na mesma linha.
  // Resultado («Pronto!»), erro («Não consegui…») e «Um instante…» (`.dd-ok`, `.dd-erro`, `.dd-fixa`) NUNCA ficam escondidos: a pessoa precisa ver o que aconteceu.
  `${R} [data-dd-pausar]{flex-wrap:nowrap;align-items:center;gap:10px;padding:3px 8px 3px 12px;border-left-width:4px}`,
  `${R} [data-dd-pausar] .dd-txt{display:flex;flex:1 1 auto;flex-wrap:wrap;align-items:baseline;column-gap:6px;min-width:0}`,
  `${R} [data-dd-pausar] .dd-tit{display:block;max-width:100%;min-width:0;font-size:13px;line-height:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`,
  `${R} [data-dd-pausar] .dd-tit:has(~ .dd-ver){max-width:calc(100% - 104px)}`,
  // a pergunta «Pausar?» tem de ser lida inteira: só ela quebra linha
  `${R} [data-dd-pausar="confirmar"] .dd-tit{white-space:normal;overflow:visible}`,
  `${R} [data-dd-pausar] button.dd-ver{display:inline-block;flex:0 0 auto;min-height:24px;padding:0 4px;border:0;border-radius:6px;background:none;color:var(--dd-wa-verde-texto,#15603E);font-size:12px;line-height:24px;font-weight:500;opacity:.9;white-space:nowrap}`,
  `${R} [data-dd-pausar] button.dd-ver:hover{background:none;text-decoration:underline;opacity:1}`,
  `${R} [data-dd-pausar]:not([data-dd-aberto]) .dd-sub:not(.dd-ok):not(.dd-erro):not(.dd-fixa),${R} [data-dd-pausar]:not([data-dd-aberto]) button.dd-link{display:none}`,
  `${R} [data-dd-pausar] .dd-sub{flex-basis:100%;margin-top:2px;font-size:12px;line-height:16px}`,
  `${R} [data-dd-pausar] button.dd-link{padding:0;margin:0;font-size:12px}`,
  `${R} [data-dd-pausar] .dd-bts{flex:0 0 auto;flex-wrap:nowrap;margin:0}`,
  `${R} [data-dd-pausar] .dd-bts button{min-height:0;height:26px;padding:0 10px;border-radius:8px;font-size:12.5px;line-height:22px}`,
  // o aviso vermelho da janela de 24 h (Banner «alert» do MessagesView) repete o que a caixa de resposta já diz: sai do topo enquanto a caixa de resposta existe
  // SÓ ele: o JS marca `data-dd-wa-aviso24` no banner cujo texto fala de 24 h; outro aviso vermelho (caixa desconectada etc.) continua na tela
  `${R} .conversation-details-wrap:has(.reply-box) .woot-banner.alert[data-dd-wa-aviso24]{display:none}`,
  // caixa de resposta BAIXA enquanto está vazia e sem foco (o Chatwoot começa em 120 px e só cresce); ao clicar nela volta ao tamanho dele e cresce ao digitar
  // (medido no 4.19.1: na caixa do WhatsApp a altura do Chatwoot fica no `.resizable-editor-split`, com o corpo em height:auto; nas outras, no `.resizable-editor-body` — por isso os dois, com !important para vencer o clamp() dele)
  `${R} .resizable-editor-wrapper:not(:focus-within):has(.ProseMirror>p.empty-node:only-child) .resizable-editor-body,${R} .resizable-editor-wrapper:not(:focus-within):has(.ProseMirror>p.empty-node:only-child) .resizable-editor-split{height:48px!important}`,
  // o ícone nativo de modelos (WhatsApp) e o nosso «📋 Modelos do WhatsApp» (chatwoot-assistente-ui, que só CLICA nele) faziam a mesma coisa lado a lado: o ícone some
  // SÓ enquanto o nosso está visível (se o nosso não couber na linha ou estiver desligado, o ícone volta e o acesso aos modelos nunca some). Escondido ele continua clicável pelo nosso.
  `${R} .reply-box:has([data-dd-atalhos]:not([hidden]) [data-dd-modelos]:not([hidden])) [data-dd-wa-modelo-nativo]{display:none}`,
  // ── SIMPLES para a secretária (pedido da Suzanne, 07/12: «informação demais pra secretária»; queixas C4 campo demais e C5 não sabem usar) ──────
  // menu ENXUTO (07/12, «deixar apenas conversas + sofia»): TODOS (atendente e administradora) veem só «Conversas» e «Sofia»; a administradora traz o resto de volta com
  // «Mostrar tudo (gestão)» (marca `data-dd-wa-tudo`: botão da gaveta ou Ctrl+Alt+G). O ☰ e o avatar/perfil ficam fora de `nav>ul>li`. Antes: quem é ATENDENTE (papel `agent` do Chatwoot; o JS marca `data-dd-wa-simples`) vê só «Conversas» e «Sofia» (Cuidar da Sofia: ensinar e testar),
  // escolha da Suzanne em 07/12 («Hoje» também sai); administradora vê tudo como antes. Pela ESTRUTURA (o ícone do grupo de conversas e a marca
  // `data-ia-menu` do menu.js), não pelo texto: Chatwoot noutro idioma não deixa o menu vazio
  // «Relatórios» (08/12) é a 3ª exceção: o menu.js só cria o item (`data-relatorios-menu`) para a ADMINISTRADORA das contas ligadas (CHATWOOT_RELATORIOS_CONTAS); a atendente nunca o tem no menu
  // «Números» (11/12) é a 5ª exceção, igual a Relatórios: o menu.js só cria o item (`data-numeros-menu`) para a GESTÃO da conta; a atendente nunca o tem no menu
  // «Resgate» (14/12) é a 6ª exceção: o menu.js só cria o item (`data-resgate-menu`) nas contas cuja unidade tem a chave do Resgate LIGADA (CONTAS_RES); para todos os papéis da conta (as atendentes), nunca onde está desligada
  // «Contatos» (11/12, João: «deixe a aba Contato do lado esquerdo também para as SDRs») é a 4ª exceção, pelo ícone do grupo (`i-lucide-contact`), para todo mundo
  `${R}:not([data-dd-wa-tudo]) ${BARRA} nav>ul>li:not(:has(.i-lucide-message-circle)):not(:has(.i-lucide-contact)):not([data-ia-menu]):not(:has([data-ia-menu])):not([data-relatorios-menu]):not(:has([data-relatorios-menu])):not([data-numeros-menu]):not(:has([data-numeros-menu])):not([data-resgate-menu]):not(:has([data-resgate-menu])){display:none!important}`,
  // gaveta do contato ENXUTA para todo mundo: o JS marca `data-dd-wa-extra` em Atributos do contato, Anexos, Participantes, Time, Prioridade, Funil,
  // Etapa do tratamento, «Mostrar todos os campos» e nos «Indisponível»; apagar e mesclar contato também saem. Nada é apagado: só sai da tela.
  // A administradora tem «Mostrar tudo» no fim da gaveta (marca `data-dd-wa-tudo` no <html>, só neste carregamento da página)
  `${R}:not([data-dd-wa-tudo]) [data-dd-wa-extra]{display:none!important}`,
  // apagar e mesclar SÓ na fileira de botões do contato (a do «conversar»): a lixeira das notas e a de limpar campo ficam
  `${R}:not([data-dd-wa-tudo]) .conversation-details-wrap~div div:has(>button .i-ph-chat-circle-dots)>button:has(.i-ph-trash),${R}:not([data-dd-wa-tudo]) .conversation-details-wrap~div div:has(>button .i-ph-chat-circle-dots)>button:has(.i-ph-arrows-merge){display:none!important}`,
  `${R} [data-dd-wa-tudo-btn]{display:block;width:100%;margin:8px 0 0;padding:8px;border:0;background:none;color:var(--dd-wa-texto2);font:500 13px/18px var(--dd-wa-fonte);text-decoration:underline;cursor:pointer}`,
  `${R} [data-dd-wa-tudo-btn][hidden]{display:none}`,
  // «📞 Ligar» na fileira de botões do contato: leva à aba «Tarefas» da conversa, onde já está o bloco de ligar (copiar número, ligar pelo computador, QR, atendeu/não atendeu)
  `${R} [data-dd-wa-ligar]{height:32px;padding:0 12px;border:1px solid var(--dd-wa-verde-texto);border-radius:8px;background:var(--dd-wa-verde-claro);color:var(--dd-wa-verde-texto);font:600 13px/30px var(--dd-wa-fonte);cursor:pointer;white-space:nowrap}`,
  `${R} [data-dd-wa-ligar]:focus-visible,${R} [data-dd-wa-tudo-btn]:focus-visible{outline:2px solid var(--dd-wa-foco);outline-offset:2px}`,
  // «⤢ Ampliar»: o JS liga `data-dd-wa-amplo` no <html> e a conversa fica só com as mensagens (sem faixas e sem caixa de resposta) até clicar em «✍️ Responder»;
  // trocar de conversa sempre volta ao normal (ninguém cai numa conversa sem a caixa de resposta). Some a caixa de resposta INTEIRA (anexo, ⚡, 📋 e «Enviar»
  // junto): nada de mandar um rascunho que não está à vista
  `${R}[data-dd-wa-amplo] [data-dd-pausar],${R}[data-dd-wa-amplo] [data-dd-sofia-barra],${R}[data-dd-wa-amplo] .conversation-details-wrap .woot-banner,${R}[data-dd-wa-amplo] .reply-box{display:none!important}`,
  // as FERRAMENTAS da conversa: três ícones redondos de 32 px EMPILHADOS no canto de cima das mensagens — 👤 perfil (o botão do próprio Chatwoot), ⤢ Ampliar e 🕘 registros automáticos.
  // O JS só mede a área das mensagens e grava `--dd-wa-ferr-topo` / `--dd-wa-ferr-dir` no <html>; quem põe o botão no lugar é o CSS (com !important: nada de brigar com `style.top`)
  `${R} [data-dd-wa-amplo-btn],${R} [data-dd-wa-reg-btn]{position:fixed;z-index:55;right:var(--dd-wa-ferr-dir,16px)!important;width:32px;height:32px;padding:0;border:1px solid var(--dd-wa-linha);border-radius:9999px;background:var(--dd-wa-lista);color:var(--dd-wa-texto2);font:600 16px/30px var(--dd-wa-fonte);text-align:center;box-shadow:0 1px 3px rgba(11,20,26,.2);cursor:pointer;white-space:nowrap}`,
  `${R} [data-dd-wa-amplo-btn]{top:calc(var(--dd-wa-ferr-topo,113px) + 56px)!important}`,
  `${R} [data-dd-wa-reg-btn]{top:calc(var(--dd-wa-ferr-topo,113px) + 112px)!important;font-size:14px;filter:grayscale(1)}`,
  // celular: não há «Ampliar», então o 🕘 sobe para o 2º lugar (logo abaixo do perfil). Os círculos ficam 56 px um do outro (era 40): cabe o nome curto escrito embaixo de cada um (chatwoot-aparencia-venda.ts)
  '@media (max-width:767px){',
  `${R} [data-dd-wa-reg-btn]{top:calc(var(--dd-wa-ferr-topo,113px) + 56px)!important}`,
  '}',
  `${R} [data-dd-wa-amplo-btn][hidden],${R} [data-dd-wa-reg-btn][hidden],${R} [data-dd-wa-resp-btn][hidden]{display:none}`,
  `${R} [data-dd-wa-amplo-btn]:hover,${R} [data-dd-wa-reg-btn]:hover{background:var(--dd-wa-hover);color:var(--dd-wa-texto)}`,
  `${R} [data-dd-wa-amplo-btn]:focus-visible,${R} [data-dd-wa-reg-btn]:focus-visible,${R} [data-dd-wa-resp-btn]:focus-visible{outline:2px solid var(--dd-wa-foco);outline-offset:2px}`,
  // ligados (ampliado / registros à mostra): verde, igual ao «Enviar por» escolhido
  `${R}[data-dd-wa-amplo] [data-dd-wa-amplo-btn],${R} [data-dd-wa-reg-btn][aria-pressed="true"]{background:var(--dd-wa-verde-claro);border-color:var(--dd-wa-verde-texto);color:var(--dd-wa-verde-texto);filter:none}`,
  // ampliado não tem caixa de resposta: a pílula «✍️ Responder» embaixo, no meio, devolve a caixa (com o cursor já nela)
  `${R} [data-dd-wa-resp-btn]{position:fixed;z-index:55;transform:translateX(-50%);height:36px;padding:0 18px;border:1px solid var(--dd-wa-verde-texto);border-radius:9999px;background:var(--dd-wa-verde-texto);color:var(--dd-wa-verde-claro);font:600 14px/34px var(--dd-wa-fonte);box-shadow:0 1px 3px rgba(11,20,26,.25);cursor:pointer;white-space:nowrap}`,
  // registros AUTOMÁTICOS (agenda da franquia, régua, IA pausada/reativada, alerta «esperando resposta» e linhas de atividade menos «Atribuído a…») ficam escondidos por padrão: as mensagens vêm primeiro.
  // O JS só marca `data-dd-auto`; o 🕘 liga `data-dd-wa-reg` no <html> e eles voltam. Nada é apagado.
  `${R}:not([data-dd-wa-reg]) [data-dd-auto]{display:none!important}`,
  // ── ETAPA (um botão só, à esquerda do «Tarefas») + aviso e DESFAZER de 8 s (prévia aprovada em 07/12) ──────────────────────────────────────────────────────────────
  // O botão é um nó no <body>; o JS só mede o «Tarefas» e grava `--dd-wa-etapa-topo` com `--dd-wa-etapa-esq` (LINHA: à direita do «Tarefas», na mesma fileira) ou `--dd-wa-etapa-dir` (SOBE: à esquerda dele, no cabeçalho)
  `${R} [data-dd-wa-etapa]{position:fixed;z-index:56;top:var(--dd-wa-etapa-topo,14px)!important;right:auto!important;left:var(--dd-wa-etapa-esq,120px)!important;max-width:calc(100vw - var(--dd-wa-etapa-esq,120px) - 12px);font-family:var(--dd-wa-fonte)}`,
  `${R}:not([data-dd-wa-cab-linha]) [data-dd-wa-etapa]{left:auto!important;right:var(--dd-wa-etapa-dir,200px)!important;max-width:none}`,
  `${R} [data-dd-wa-etapa][hidden]{display:none}`,
  `${R} [data-dd-wa-etapa]>button.abre{display:inline-flex;align-items:center;gap:0;height:34px;max-width:100%;padding:0 14px;border:1px solid var(--dd-wa-linha);border-radius:9999px;background:var(--dd-wa-lista);color:var(--dd-wa-texto);font:600 13px/1 var(--dd-wa-fonte);cursor:pointer;white-space:nowrap}`,
  `${R} [data-dd-wa-etapa]>button.abre:hover{background:var(--dd-wa-hover)}`,
  `${R} [data-dd-wa-etapa]>button.abre[aria-expanded="true"]{background:var(--dd-wa-verde-claro);border-color:var(--dd-wa-verde-texto);color:var(--dd-wa-verde-texto)}`,
  `${R} [data-dd-wa-etapa]>button.abre .v{min-width:0;overflow:hidden;text-overflow:ellipsis;color:var(--dd-wa-verde-texto)}`,
  `${R} [data-dd-wa-etapa]>button.abre .seta{flex:none;margin-left:6px;color:var(--dd-wa-texto2);font-size:10px}`,
  // o menu abre para o lado em que há espaço: LINHA = para a direita (e se não couber na janela, recua o que faltar); SOBE = para a esquerda, a partir da borda direita do botão
  `${R} [data-dd-wa-etapa]>.menu{position:absolute;top:40px;left:min(0px,calc(100vw - var(--dd-wa-etapa-esq,120px) - 256px));min-width:248px;max-width:calc(100vw - 16px);padding:6px;border:1px solid var(--dd-wa-linha);border-radius:12px;background:var(--dd-wa-lista);color:var(--dd-wa-texto);box-shadow:0 8px 28px rgba(11,20,26,.22)}`,
  `${R}:not([data-dd-wa-cab-linha]) [data-dd-wa-etapa]>.menu{left:auto;right:0}`,
  // CELULAR (21/12): o «Etapa ▾» vai para uma faixa logo abaixo do cabeçalho da conversa, a 1 toque (antes só aparecia na tela do contato, com o nome tocado e a ficha rolada). O JS marca `data-dd-wa-etapa-cel` no <html>
  // e grava `--dd-wa-etapa-cel-topo`; o cabeçalho ganha 54 px embaixo (botão de 44 px de toque, 10 de 10) para a faixa não cobrir mensagem. Maior especificidade que a regra «só na tela do contato» do aparencia-wa (que esconde o botão no celular)
  '@media (max-width:767px){',
  `${R}[data-dd-wap][data-dd-wa-etapa-cel] .conversation-details-wrap>div:has(.actions--container):not([data-dd-sofia-barra]):not([data-dd-pausar]){flex:none!important;height:auto!important;padding-bottom:54px!important}`,
  `${R}[data-dd-wap][data-dd-wa-etapa-cel] .conversation-details-wrap>div.h-full.min-h-0{height:auto!important;flex:1 1 0!important}`,
  `${R}[data-dd-wap][data-dd-wa-etapa-cel] [data-dd-wa-etapa]{display:block!important;top:var(--dd-wa-etapa-cel-topo,64px)!important;left:12px!important;right:auto!important;max-width:calc(100vw - 24px)}`,
  `${R}[data-dd-wap][data-dd-wa-etapa-cel] [data-dd-wa-etapa]>button.abre{height:44px;font-size:14px}`,
  `${R}[data-dd-wap][data-dd-wa-etapa-cel] [data-dd-wa-etapa]>.menu{left:0!important;right:auto!important;width:min(320px,calc(100vw - 24px));max-height:calc(100vh - var(--dd-wa-etapa-cel-topo,64px) - 56px);overflow-y:auto}`,
  '}',
  `${R} [data-dd-wa-etapa]>.menu[hidden]{display:none}`,
  `${R} [data-dd-wa-etapa]>.menu button{display:flex;width:100%;align-items:center;gap:10px;min-height:44px;padding:6px 10px;border:0;border-radius:8px;background:none;color:var(--dd-wa-texto);font:500 14px/1.25 var(--dd-wa-fonte);text-align:left;cursor:pointer}`,
  `${R} [data-dd-wa-etapa]>.menu button:hover{background:var(--dd-wa-hover)}`,
  `${R} [data-dd-wa-etapa]>.menu button[data-on]{background:var(--dd-wa-verde-claro);color:var(--dd-wa-verde-texto);font-weight:600}`,
  `${R} [data-dd-wa-etapa]>.menu button:disabled{opacity:.55;cursor:default}`,
  `${R} [data-dd-wa-etapa]>.menu small{display:block;color:var(--dd-wa-texto2);font-size:12px;font-weight:400}`,
  `${R} [data-dd-wa-etapa]>.menu .tit{padding:6px 10px 4px;color:var(--dd-wa-texto2);font:600 12px/16px var(--dd-wa-fonte)}`,
  `${R} [data-dd-wa-etapa]>.menu button.voltar{min-height:36px;color:var(--dd-wa-texto2)}`,
  `${R} [data-dd-wa-etapa] button:focus-visible{outline:2px solid var(--dd-wa-foco);outline-offset:2px}`,
  // aviso rápido (erro que ensina a sair, «Desfeito») e a barra de DESFAZER: 8 s com a barrinha andando; sem animação para quem pede menos movimento
  `${R} [data-dd-wa-aviso]{position:fixed;left:50%;bottom:76px;transform:translateX(-50%);z-index:70;max-width:min(520px,calc(100vw - 24px));padding:8px 14px;border-radius:10px;background:#111b21;color:#fff;font:500 13px/1.4 var(--dd-wa-fonte);box-shadow:0 6px 20px rgba(0,0,0,.25)}`,
  `${R} [data-dd-wa-desfazer]{position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 22px);transform:translateX(-50%);z-index:71;display:flex;align-items:center;gap:14px;max-width:calc(100vw - 24px);padding:10px 8px 10px 16px;border-radius:10px;background:#111b21;color:#fff;font:500 14px/1.3 var(--dd-wa-fonte);box-shadow:0 8px 24px rgba(0,0,0,.28);overflow:hidden}`,
  // celular: a barra de DESFAZER sobe para cima da caixa de resposta (e do «Enviar por»); o JS mede a caixa e grava --dd-wa-desf-baixo
  '@media (max-width:767px){',
  `${R} [data-dd-wa-desfazer]{bottom:calc(env(safe-area-inset-bottom,0px) + var(--dd-wa-desf-baixo,200px))}`,
  '}',
  `${R} [data-dd-wa-aviso][hidden],${R} [data-dd-wa-desfazer][hidden]{display:none}`,
  `${R} [data-dd-wa-desfazer] .t{min-width:0}`,
  `${R} [data-dd-wa-desfazer] button{flex:none;min-height:36px;padding:0 12px;border:0;border-radius:8px;background:none;color:var(--dd-wa-verde);font:700 14px/1 var(--dd-wa-fonte);cursor:pointer}`,
  `${R} [data-dd-wa-desfazer] button:hover{background:rgba(255,255,255,.12)}`,
  `${R} [data-dd-wa-desfazer] button:focus-visible{outline:2px solid #fff;outline-offset:-2px}`,
  `${R} [data-dd-wa-desfazer] .barra{position:absolute;left:0;bottom:0;height:3px;width:100%;background:var(--dd-wa-verde)}`,
  '@media (prefers-reduced-motion:reduce){',
  `${R} [data-dd-wa-desfazer] .barra{display:none}`,
  '}',
  // ── PRÓXIMO PASSO na faixa da Sofia, consulta embaixo do nome e RELÓGIO na lista (prévia aprovada em 07/12) ──────────────────────────────────────────────────────────
  // cores da espera por resposta (verde até 15 min, amarelo até 1 h, vermelho acima): texto com contraste ≥ 4,5:1 sobre o fundo suave, nos dois temas
  `${R}{--dd-wa-esp-verde:#00694f;--dd-wa-esp-verde-f:#e7fce3;--dd-wa-esp-amarelo:#8a4f00;--dd-wa-esp-amarelo-f:#fff4e0;--dd-wa-esp-vermelho:#b3201c;--dd-wa-esp-vermelho-f:#fde8e8}`,
  `${R} body.dark,${R}[data-wap-escuro] body{--dd-wa-esp-verde:#7ee2a8;--dd-wa-esp-verde-f:rgba(33,192,99,.18);--dd-wa-esp-amarelo:#ffcb6b;--dd-wa-esp-amarelo-f:rgba(245,166,35,.2);--dd-wa-esp-vermelho:#ff9a95;--dd-wa-esp-vermelho-f:rgba(239,68,68,.22)}`,
  // «📅 seg 07/12 às 19h» na linha de baixo do nome (a mesma de «#47 • WhatsApp oficial…»): nunca encolhe, o número da caixa é quem corta
  `${R} [data-dd-wa-consulta]{flex:none;display:inline-flex;align-items:center;gap:4px;color:var(--dd-wa-verde-texto);font-weight:600;white-space:nowrap}`,
  `${R} [data-dd-wa-consulta]::before{content:"•";margin-inline-end:4px;color:var(--dd-wa-texto2);font-weight:400}`,
  // consulta PERDIDA (aprovado pelo João em 14/12): ao lado da data, a pílula «Faltou» / «Desmarcou» (vermelha) ou «Remarcou» (âmbar) e a data riscada. A pílula é um <b>, não um span: as regras da Sofia/do cabeçalho
  // mandam em «span depois do nome» (cor cinza com !important) e o <b> escapa delas sem briga de especificidade; a cor leva !important para vencer a cor do container
  `${R} [data-dd-wa-consulta][data-dd-wa-sit]{text-decoration:line-through;text-decoration-color:rgba(102,119,129,.6)}`,
  `${R} [data-dd-wa-sit-pilula]{flex:0 0 auto;margin-left:6px;padding:1px 8px;border-radius:10px;font-size:12px;line-height:18px;font-weight:700;white-space:nowrap}`,
  `${R} [data-dd-wa-sit-pilula][data-tom="vermelho"]{background:#fdecea;color:#b42318!important}`,
  `${R} [data-dd-wa-sit-pilula][data-tom="ambar"]{background:#fff4e0;color:#9a5b00!important}`,
  // a faixa da Sofia vira UMA linha: à esquerda o próximo passo, à direita o estado da Sofia (✋/🤖) e o botão (contorno). O título e a ajuda da Sofia só aparecem com «Pausar?», resultado, erro ou o detalhe aberto
  // (o JS só põe `data-dd-passo-on` quando NÃO há pergunta/resultado/erro: aqueles nunca ficam escondidos). A faixa é um «container»: o que cabe decide, não a janela
  // mensagem que não saiu (21/12): o balão do «!» (nosso) já explica o motivo; o ⚠ abre a mesma caixa em português, então a dica CRUA em inglês do Chatwoot («130472: User's number…») fica escondida (o texto continua no DOM: é de onde o motivo é lido)
  `${R} [data-dd-nao-saiu] .text-n-ruby-11 .relative.group > div.absolute{opacity:0!important;visibility:hidden!important;pointer-events:none!important}`,
  // o ↻ ganha NOME escrito (antes: só o ícone, título «Refresh»)
  `${R} [data-dd-nao-saiu] button[data-dd-tentar]{width:auto!important;padding:0 8px!important;gap:4px;display:inline-flex!important;align-items:center;min-height:24px}`,
  `${R} [data-dd-nao-saiu] button[data-dd-tentar]::after{content:"Tentar de novo";font-size:11.5px;font-weight:600;color:inherit;white-space:nowrap}`,
  `${R} [data-dd-pausar]{container:dd-aviso/inline-size}`,
  `${R} [data-dd-pausar][data-dd-passo-on]{flex-wrap:wrap;row-gap:2px}`,
  `${R} [data-dd-pausar][data-dd-passo-on]>[data-dd-passo]{flex:1 1 300px;min-width:0;display:flex;align-items:center;gap:8px}`,
  `${R} [data-dd-pausar][data-dd-passo-on] .dd-txt{display:none}`,
  `${R} [data-dd-pausar][data-dd-passo-on][data-dd-aberto] .dd-txt{display:flex;order:9;flex:1 0 100%}`,
  `${R} [data-dd-pausar][data-dd-passo-on][data-dd-aberto] .dd-tit{white-space:normal;overflow:visible}`,
  `${R} [data-dd-pausar][data-dd-passo-on] button.dd-ver{display:none}`,
  `${R} [data-dd-pausar][data-dd-passo-on]>.dd-bts{margin-inline-start:auto}`,
  `${R} [data-dd-pausar][data-dd-passo-on] .dd-bts button{height:24px;background:transparent;color:var(--dd-wa-verde-texto);border:1px solid var(--dd-wa-verde-texto);font-size:12px;font-weight:600;box-shadow:none}`,
  `${R} [data-dd-pausar][data-dd-passo-on] .dd-bts button:hover:not(:disabled){background:var(--dd-wa-verde-claro)}`,
  `${R} [data-dd-passo] .lado{display:flex;align-items:center;gap:8px;flex:1 1 auto;min-width:0}`,
  `${R} [data-dd-passo] .txt{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dd-wa-texto);font:600 13px/18px var(--dd-wa-fonte)}`,
  `${R} [data-dd-passo] .txt.ok{color:var(--dd-wa-texto2);font-weight:500}`,
  `${R} [data-dd-passo] .esp{flex:none;padding:2px 8px;border-radius:9999px;font:600 12px/16px var(--dd-wa-fonte);white-space:nowrap}`,
  `${R} [data-dd-cor="verde"]{background:var(--dd-wa-esp-verde-f);color:var(--dd-wa-esp-verde)}`,
  `${R} [data-dd-cor="amarelo"]{background:var(--dd-wa-esp-amarelo-f);color:var(--dd-wa-esp-amarelo)}`,
  `${R} [data-dd-cor="vermelho"]{background:var(--dd-wa-esp-vermelho-f);color:var(--dd-wa-esp-vermelho)}`,
  // botão da linha de passos: SÓ contorno verde, igual ao «Pausar a Sofia» (11/12/2026: «só n gostei desse botão verde»); «Não veio» (neutra) segue cinza. min-height:0 porque a faixa da Sofia dá min-height:40px a todo botão dela (chatwoot-botao-pausar) e o height:24px nunca valeu
  `${R} [data-dd-passo] button.acao{flex:none;height:24px;min-height:0;padding:0 10px;border:1px solid var(--dd-wa-verde-texto);border-radius:8px;background:transparent;color:var(--dd-wa-verde-texto);font:600 12px/22px var(--dd-wa-fonte);cursor:pointer;white-space:nowrap}`,
  `${R} [data-dd-passo] button.acao:hover:not(:disabled):not(.neutra){background:var(--dd-wa-verde-hover)}`,
  `${R} [data-dd-passo] button.acao.neutra{border-color:transparent;background:var(--dd-wa-hover);color:var(--dd-wa-texto)}`,
  `${R} [data-dd-passo] button.acao:disabled{opacity:.55;cursor:default}`,
  `${R} [data-dd-passo] button.sofia{flex:none;display:inline-flex;align-items:center;gap:4px;height:24px;margin-inline-start:auto;padding:0 8px;border:0;border-radius:9999px;background:none;color:var(--dd-wa-texto2);font:500 12px/1 var(--dd-wa-fonte);cursor:pointer;white-space:nowrap}`,
  `${R} [data-dd-passo] button.sofia:hover,${R} [data-dd-passo] button.sofia[aria-expanded="true"]{background:var(--dd-wa-hover);color:var(--dd-wa-texto)}`,
  `${R} [data-dd-passo] button:focus-visible{outline:2px solid var(--dd-wa-foco);outline-offset:2px}`,
  '@container dd-aviso (max-width:560px){',
  `${R} [data-dd-passo] button.sofia .rot{display:none}`,
  '}',
  '@container dd-aviso (max-width:430px){',
  `${R} [data-dd-passo] .esp .pre{display:none}`,
  '}',
  // relógio na lista: «⏱ 6 min» (verde/amarelo/vermelho) quando o paciente espera resposta; senão a última atividade em cinza («5m»). O Vue reescreve o texto da hora, então o texto novo
  // vem de um atributo e é desenhado por ::after (o texto dele fica com fonte 0)
  `${R} .conversations-list [data-dd-esp]{font-size:0!important;background:none!important}`,
  `${R} .conversations-list [data-dd-esp]::after{content:attr(data-dd-esp);display:inline-block;padding:3px 7px;border-radius:9999px;font:600 11.5px/1 var(--dd-wa-fonte);white-space:nowrap}`,
  `${R} .conversations-list [data-dd-esp][data-dd-cor="cinza"]::after{padding:3px 0;background:none;color:var(--dd-wa-texto2);font-weight:500}`,
  `${R} .conversations-list [data-dd-esp][data-dd-cor="verde"]::after{background:var(--dd-wa-esp-verde-f);color:var(--dd-wa-esp-verde)}`,
  `${R} .conversations-list [data-dd-esp][data-dd-cor="amarelo"]::after{background:var(--dd-wa-esp-amarelo-f);color:var(--dd-wa-esp-amarelo)}`,
  `${R} .conversations-list [data-dd-esp][data-dd-cor="vermelho"]::after{background:var(--dd-wa-esp-vermelho-f);color:var(--dd-wa-esp-vermelho)}`,
  // ── FILTROS em botões grandes acima da lista (pedido da Suzanne, 07/12: «pense nelas como crianças de 5 anos»; prévia aprovada) ─────────────
  // linha: Todas · Responder · Novos · Quentes · «＋ Avançado» (abre uma grade com as outras pastas). Cada botão só ABRE uma pasta que já existe na conta.
  `${R} [data-dd-filtros]{flex-shrink:0;height:auto!important;padding:12px 16px 14px;border-bottom:1px solid var(--dd-wa-linha)}`,
  `${R} [data-dd-filtros-linha]{display:flex;flex-wrap:wrap;gap:10px 8px}`,
  `${R} [data-dd-filtros-grade]{display:grid;grid-template-columns:1fr 1fr;gap:10px 8px;margin-top:10px}`,
  `${R} [data-dd-filtros-grade][hidden]{display:none}`,
  // ícones Phosphor fill embutidos (a Suzanne reprovou emoji, traço e 3D em 07/12), cinza claro como os filtros do próprio WhatsApp; ativo em verde claro
  `${R} [data-dd-filtros] a,${R} [data-dd-filtros] button{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;height:34px;gap:7px;padding:0 14px 0 11px;border:0;border-radius:9999px;background:#f0f2f5;color:#54656f;font:500 14px/1 var(--dd-wa-fonte);text-decoration:none;cursor:pointer;white-space:nowrap}`,
  `${R} [data-dd-filtros-grade] a{border-radius:10px;white-space:normal}`,
  `${R} [data-dd-filtros] svg{flex:none;width:18px;height:18px}`,
  `${R} [data-dd-filtros] button[data-dd-filtros-mais]{padding:0 16px}`,
  `${R} [data-dd-filtros] [aria-current="page"],${R} [data-dd-filtros] button[aria-expanded="true"],${R} [data-dd-filtros] button[data-dd-filtros-ativo]{background:#d9fdd3;color:#008069;font-weight:600}`,
  `${R} [data-dd-filtros] [data-dd-filtro-cont]{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;min-width:19px;height:19px;padding:0 5px;border-radius:9999px;background:#25d366;color:#fff;font:700 11px/1 var(--dd-wa-fonte)}`,
  `${R} [data-dd-filtros] a:focus-visible,${R} [data-dd-filtros] button:focus-visible{outline:2px solid var(--dd-wa-foco);outline-offset:2px}`,
  `${R} [data-dd-wa-aviso-assin]{display:none!important}`,
  // ── MENSAGEM QUE NÃO SAIU (07/12, «igual ao WhatsApp»): só um círculo vermelho «!» à esquerda do balão (o JS marca `data-dd-nao-saiu`); nada de faixa, contorno ou texto ──
  `${R} .message-bubble-container{margin-bottom:10px!important}`,
  // o «!» é um <span data-dd-nao-saiu-bolha> injetado pelo JS como 1º filho do contêiner (o ::before do contêiner é do rótulo «quem respondeu» e o ::after, da pílula do dia). Área de toque de 32 px; o círculo vermelho de 22 px é o ::before do próprio span
  `${R} .message-bubble-container[data-dd-nao-saiu]{align-items:center}`,
  `${R} .message-bubble-container>.left-bubble,${R} .message-bubble-container>.right-bubble{min-width:0}`,
  `${R} [data-dd-nao-saiu-bolha]{display:flex;align-items:center;justify-content:center;flex:none;align-self:center;width:32px;height:32px;margin-right:4px;cursor:pointer;-webkit-tap-highlight-color:transparent}`,
  `${R} [data-dd-nao-saiu-bolha]::before{content:"!";display:flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:9999px;background:#ea0038;color:#fff;font:700 14px/1 var(--dd-wa-fonte)}`,
  `${R} [data-dd-nao-saiu-bolha]:focus-visible{outline:2px solid var(--dd-wa-foco);border-radius:9999px}`,
  `${R} [data-dd-nao-saiu-pop]{position:fixed;z-index:9030;box-sizing:border-box;width:260px;max-width:calc(100vw - 24px);max-height:calc(100vh - 24px);overflow:auto;padding:12px;border-radius:10px;background:#fff;color:var(--dd-wa-texto);box-shadow:0 4px 18px rgba(11,20,26,.25);font:400 14px/20px var(--dd-wa-fonte)}`,
  `${R} [data-dd-nao-saiu-pop][hidden]{display:none}`,
  `${R} [data-dd-nao-saiu-pop] button{display:block;width:100%;min-height:44px;margin-top:10px;padding:8px 12px;border:0;border-radius:9999px;background:#00a884;color:#fff;font:600 14px/18px var(--dd-wa-fonte);cursor:pointer}`,
  `${R} [data-dd-nao-saiu-pop] button:focus-visible{outline:2px solid var(--dd-wa-foco);outline-offset:2px}`,
  // a secretária não edita nem apaga pasta (lápis e lixeira do cabeçalho da pasta); a administradora continua vendo
  `${R}[data-dd-wa-simples] .conversations-list-wrap button:has(.i-lucide-trash-2),${R}[data-dd-wa-simples] .conversations-list-wrap button:has(.i-lucide-pen-line){display:none!important}`,
  // ── QUAL NÚMERO (pedido da Suzanne, 07/12; prévia aprovada): só com 2+ números de envio na conta (senão nada aparece: tela limpa) ───────────────
  // na lista, o nome da caixa (que o modo esconde) volta como uma etiqueta pequena com ícone e cor: Clínica (prédio, verde), Anúncios (megafone, azul),
  // Não oficial (celular, laranja); o responsável que mora na mesma linha continua escondido
  `${R} .conversation div:has(>div>[data-dd-num]){display:flex!important;height:auto!important;margin:0 0 2px!important}`,
  `${R} .conversation div:has(>div>[data-dd-num])>:not(:has([data-dd-num])),${R} .conversation div:has(>[data-dd-num])>:not([data-dd-num]){display:none!important}`,
  `${R} [data-dd-num]{display:inline-flex!important;align-items:center;gap:5px;height:18px;padding:0 8px;border-radius:9999px;font:600 11px/18px var(--dd-wa-fonte)!important;white-space:nowrap}`,
  `${R} [data-dd-num="clinica"]{background:#d9fdd3;color:#005c4b!important}`,
  `${R} [data-dd-num="anuncios"]{background:#dbeafe;color:#1e40af!important}`,
  `${R} [data-dd-num="naooficial"]{background:#ffedd5;color:#9a3412!important}`,
  `${R} [data-dd-num-ico]{display:inline-block;width:13px;height:13px;flex-shrink:0}`,
  `${R} [data-dd-via] [data-dd-num-ico]{width:15px;height:15px}`,
  `${R} [data-dd-num="clinica"] [data-dd-num-ico],${R} [data-dd-via] button[data-dd-via-tipo="clinica"] [data-dd-num-ico]{color:#00a884}`,
  `${R} [data-dd-num="anuncios"] [data-dd-num-ico],${R} [data-dd-via] button[data-dd-via-tipo="anuncios"] [data-dd-num-ico]{color:#2563eb}`,
  `${R} [data-dd-num="naooficial"] [data-dd-num-ico],${R} [data-dd-via] button[data-dd-via-tipo="naooficial"] [data-dd-num-ico]{color:#ea580c}`,
  // na LISTA o número é só texto cinza («Clínica · 5883»), sem selo colorido (prévia aprovada em 07/12); o ícone acompanha o cinza. O «Enviar por» (abaixo) mantém as cores
  `${R} .conversations-list-wrap [data-dd-num]{background:none!important;padding:0!important;height:auto!important;color:var(--dd-wa-texto2)!important;font-weight:500!important;border:0!important;box-shadow:none!important}`,
  `${R} .conversations-list-wrap [data-dd-num] [data-dd-num-ico]{color:var(--dd-wa-texto2)!important}`,
  // «Enviar por:» acima da caixa de resposta: o número da conversa fica marcado; tocar em OUTRO abre a «Nova conversa» do Chatwoot já com aquele número
  // COMPACTO (prévia aprovada em 07/12): uma linha miúda, sem borda; o número escolhido fica em verde, os outros são só texto (alvo de toque de 24 px, o mínimo da WCAG 2.2)
  `${R} [data-dd-via]{display:flex;align-items:center;gap:2px;flex-wrap:wrap;padding:2px 12px;border:0;background:var(--dd-wa-lista);color:var(--dd-wa-texto2);font:500 12px/18px var(--dd-wa-fonte)}`,
  `${R} [data-dd-via][hidden]{display:none}`,
  `${R} [data-dd-via] button{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 8px;border:0;border-radius:9999px;background:transparent;color:var(--dd-wa-texto2);font:500 12px/1 var(--dd-wa-fonte);cursor:pointer;white-space:nowrap}`,
  `${R} [data-dd-via] button:hover{background:var(--dd-wa-hover)}`,
  `${R} [data-dd-via] button[aria-pressed="true"]{cursor:default;background:var(--dd-wa-verde-claro);color:var(--dd-wa-verde-texto);font-weight:600}`,
  `${R} [data-dd-via] button:focus-visible{outline:2px solid var(--dd-wa-foco);outline-offset:2px}`,
  `${R}[data-dd-wa-amplo] [data-dd-via]{display:none!important}`,
  // na lista «Via» da Nova conversa, a atendente não vê as caixas que não enviam (Treinamento, Antigo desligado): o JS marca, o CSS esconde
  `${R}[data-dd-wa-simples] [data-dd-via-oculta]{display:none!important}`,
  // ── CRM ENXUTO (prévia aprovada pelo João em 07/12/2026) ──────────────────────────────────────────────────────────────────────────────────
  // 1) «Conteúdo da mensagem indisponível» (1ª mensagem de contato novo na coexistência, erro 131060): balão branco como os outros, só «📱 Mensagem só no celular» + a dica.
  // `:first-of-type:not(:only-of-type)` só pega o balão de 3 parágrafos: o de uma linha (Facebook/Instagram) segue com o texto dele. O balão do modo é flex (texto | hora): o 1º parágrafo cresce e a hora fica à direita.
  `${R} [data-bubble-name="unsupported"]{flex-wrap:wrap;border:0!important;background:var(--dd-wa-in)!important;color:var(--dd-wa-texto2)!important;padding:6px 10px 7px!important;box-shadow:0 1px .5px rgba(11,20,26,.13)}`,
  `${R} [data-bubble-name="unsupported"]>p:first-of-type:not(:only-of-type){flex:1 1 auto;min-width:0;font-size:0!important;line-height:0!important;margin:0!important}`,
  `${R} [data-bubble-name="unsupported"]>p:first-of-type:not(:only-of-type)::before{content:"📱 Mensagem só no celular";display:block;white-space:nowrap;font-size:14px;line-height:20px;font-weight:400;font-style:italic;color:var(--dd-wa-texto2)}`,
  `${R} [data-bubble-name="unsupported"]>p:first-of-type:not(:only-of-type)::after{content:"Abra esta conversa no WhatsApp Business para ler.";display:block;font-size:12px;line-height:16px;font-weight:400;margin-top:1px;color:var(--dd-wa-texto2)}`,
  `${R} [data-bubble-name="unsupported"]>p:first-of-type:not(:only-of-type)~p{display:none!important}`,
  // hora FORA do balão de áudio, vídeo e imagem (o balão é flex em linha e o player ocupa 100%: a hora saía à direita e, nas enviadas, era cortada): nesses balões a coluna manda e a hora fica
  // embaixo, à direita, DENTRO do balão. Balão só de texto não tem <audio>/<video>/<img> e não muda. Versão FINAL (prévia aprovada em 07/12): no áudio sai a moldura `div.p-2` do player
  // (borda e fundo próprios que cobriam a hora) e a hora fica ABAIXO do player, sem sobrepor.
  `${R} :is(.left-bubble,.right-bubble):has(audio,video,img){display:flex!important;flex-direction:column!important;align-items:stretch!important}`,
  `${R} :is(.left-bubble,.right-bubble):has(audio)>div.p-2:where(:not(.cursor-pointer)){border:0!important;background:transparent!important;box-shadow:none!important;padding:4px 6px 0!important}`,
  `${R} :is(.left-bubble,.right-bubble):has(audio,video,img)>div.text-xs{align-self:flex-end!important;height:14px!important;min-height:0!important;line-height:14px!important;font-size:11px!important;margin:0 12px 6px 0!important;position:static!important;float:none!important}`,
  `${R} :is(.left-bubble,.right-bubble):has(audio,video,img)>div.text-xs *{line-height:14px!important}`,
  // RESPOSTA COM CITAÇÃO num balão de áudio, vídeo ou imagem (13/12, «front quebrado»): o balão é coluna e a quebra fica ligada pela regra da citação; com a citação em «flex:0 0 100%»
  // (feito para o balão em linha), ela tomava a ALTURA inteira e o player, a transcrição e a hora iam para uma 2ª coluna, fora do balão. Aqui a coluna não quebra e a citação tem a altura dela.
  // align-self:stretch: o visual «WhatsApp Web» alinha os filhos do balão à direita (align-items:flex-end) e a citação curta ficava estreita, colada à direita.
  // A moldura do player acima (div.p-2) também pegava a citação (o Chatwoot põe p-2 nas duas) e apagava a barra verde: por isso o «:where(:not(.cursor-pointer))» (o :where não muda a força da regra: a bolha sem citação fica igual, medido).
  `${R} :is(.left-bubble,.right-bubble):has(audio,video,img):has(>div.cursor-pointer.rounded-lg:first-child){flex-wrap:nowrap!important}`,
  `${R} :is(.left-bubble,.right-bubble):has(audio,video,img)>div.cursor-pointer.rounded-lg:first-child{flex:none!important;align-self:stretch!important}`,
  // 2) «Atribuído a…»: pílula verde; as outras linhas de sistema não mudam
  `${R} [data-bubble-name="activity"][content^="Atribuído a"]{background:var(--dd-wa-verde-claro)!important;color:var(--dd-wa-verde-texto)!important;font-weight:600;border:1px solid rgba(29,170,97,.35);padding:5px 14px!important;box-shadow:0 1px .5px rgba(11,20,26,.08)}`,
  `${R} [data-bubble-name="activity"][content^="Atribuído a"]>span::before{content:"👤 ";font-weight:400}`,
  // 3) nota privada = linha discreta CENTRALIZADA (o token exato `bg-n-solid-amber`: o balão indisponível usa `bg-n-solid-amber/70` e NÃO entra). Só o 1º filho do container é centrado
  // (o `.context-menu-wrap` irmão quebra o centro). Sem rótulo de quem escreveu e sem hora. Fechada mostra 2 linhas; clicar (ou Enter/Espaço) abre e fecha o texto todo (`data-dd-nota-aberta`).
  `${R} .message-bubble-container:has(.right-bubble[class~="bg-n-solid-amber"]){justify-content:center!important;margin-top:8px!important;margin-bottom:8px!important}`,
  `${R} .message-bubble-container:has(.right-bubble[class~="bg-n-solid-amber"])>div:first-child{justify-items:center!important;margin:0 auto!important}`,
  `${R} .right-bubble[class~="bg-n-solid-amber"]{background:var(--dd-wa-nota-fundo)!important;color:var(--dd-wa-nota-texto)!important;border:0!important;border-radius:8px!important;padding:4px 12px!important;max-width:560px!important;box-shadow:none!important;text-align:left!important;cursor:pointer}`,
  `${R} .right-bubble[class~="bg-n-solid-amber"]:focus-visible{outline:2px solid var(--dd-wa-foco);outline-offset:2px}`,
  `${R} .right-bubble[class~="bg-n-solid-amber"] .prose-bubble{font-size:12.5px!important;line-height:17px!important;color:var(--dd-wa-nota-texto)!important}`,
  `${R} .right-bubble[class~="bg-n-solid-amber"] .prose-bubble>p:first-child::before{content:"🔒 ";font-size:11px}`,
  `${R} .right-bubble[class~="bg-n-solid-amber"]>div:last-child:not(:first-child){display:none!important}`,
  `${R} .right-bubble[class~="bg-n-solid-amber"]:not([data-dd-nota-aberta]) .prose-bubble{display:-webkit-box!important;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}`,
  `${R} .right-bubble[class~="bg-n-solid-amber"]:not([data-dd-nota-aberta]) .prose-bubble>p{display:inline;margin:0!important}`,
  `${R} .right-bubble[class~="bg-n-solid-amber"]:not([data-dd-nota-aberta]) .prose-bubble>p+p::before{content:" "}`,
  // 5) caixa de escrever mais baixa («Enviar por» e os chips estão em [data-dd-via], acima)
  `${R} .reply-box>div:first-child{height:38px!important}`,
  `${R} .reply-box>div:last-child{padding:4px 12px 6px!important}`,
  // 6) as abas «Mensagens | Tarefas» viram o botão «Tarefas» no cabeçalho (ícone «list-checks» do Lucide, desenhado por máscara); o painel do Dashboard App abre como JANELA por cima da conversa
  // (as mensagens seguem atrás: o Vue esconde a conversa com v-show, por isso o `display:flex!important`). O fundo escuro e o ✕ são nós do menu.js (`#dd-modal-fundo`, `#dd-modal-x`)
  // até 1279 px (o `xl` do Chatwoot) o cabeçalho dele tem 2 linhas (nome e «Resolver») e o modo o prendia em 64 px (medido: o conteúdo tem ~85 px): a 2ª linha vazava por cima da faixa de baixo. Aqui ele tem 88 px no mínimo e cresce se precisar
  '@media (max-width:1279px){',
  `${CABEC}{height:auto;min-height:88px}`,
  '}',
  // «Tarefas» e «Etapa» têm DOIS jeitos, escolhidos pelo JS (`data-dd-wa-cab-linha` no <html>, ver marcarCabecalhoLinha): LINHA (padrão: celular, tablet e conversa estreita) = uma fileira própria logo abaixo do cabeçalho,
  // no fluxo normal, sem cobrir nada; SOBE (conversa com ≥ 860 px de largura, sem a marca) = os botões sobem para a linha do nome, no cabeçalho, e o JS reserva o espaço deles (`--dd-wa-cab-reserva`) para o nome terminar em reticências antes
  `${R} .conversation-details-wrap>div.border-b.h-10{height:auto!important;padding:4px 12px;border:0!important;background:transparent!important}`,
  `${R}:not([data-dd-wa-cab-linha]) .conversation-details-wrap>div.border-b.h-10{position:absolute!important;top:calc(var(--dd-wa-cab-topo,0px) + 14px);right:180px;height:36px!important;padding:0;z-index:6}`,
  `${R}:not([data-dd-wa-cab-linha]) ${CABEC.slice(R.length + 1)}>div:has(.conversation--header--actions){padding-inline-end:var(--dd-wa-cab-reserva,0px)}`,
  `${R} .conversation-details-wrap>div.border-b.h-10 ul{padding:0!important;min-width:0!important;border:0!important}`,
  `${R} .conversation-details-wrap>div.border-b.h-10 li:first-child{display:none!important}`,
  `${R} .conversation-details-wrap>div.border-b.h-10 li{margin:0!important}`,
  `${R} .conversation-details-wrap>div.border-b.h-10 li a{height:34px!important;padding:0 14px!important;border:1px solid var(--dd-wa-linha);border-radius:9999px;font-size:13px;font-weight:600;color:var(--dd-wa-texto)!important;background:var(--dd-wa-lista)}`,
  `${R} .conversation-details-wrap>div.border-b.h-10 li a:hover{background:var(--dd-wa-hover)}`,
  `${R} .conversation-details-wrap>div.border-b.h-10 li a:focus-visible{outline:2px solid var(--dd-wa-foco);outline-offset:2px}`,
  `${R} .conversation-details-wrap>div.border-b.h-10 li a::after{display:none!important}`,
  `${R} .conversation-details-wrap>div.border-b.h-10 li a::before{content:"";display:inline-block;width:17px;height:17px;margin-right:7px;vertical-align:-3px;background:var(--dd-wa-verde);-webkit-mask:url("data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m3 17 2 2 4-4'/%3E%3Cpath d='m3 7 2 2 4-4'/%3E%3Cpath d='M13 6h8'/%3E%3Cpath d='M13 12h8'/%3E%3Cpath d='M13 18h8'/%3E%3C/svg%3E") center/contain no-repeat;mask:url("data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m3 17 2 2 4-4'/%3E%3Cpath d='m3 7 2 2 4-4'/%3E%3Cpath d='M13 6h8'/%3E%3Cpath d='M13 12h8'/%3E%3Cpath d='M13 18h8'/%3E%3C/svg%3E") center/contain no-repeat}`,
  `${R} .conversation-details-wrap:has(>.dashboard-app--container)>div.h-full.min-h-0{display:flex!important}`,
  // o botão redondo do contato (abre o painel do contato) é `absolute top-24` da COLUNA INTEIRA: com o aviso da Sofia ou a faixa roxa ele ficava meio coberto e encostava no «⤢ Ampliar».
  // Agora ele é do topo da ÁREA DAS MENSAGENS (a área vira o ponto de referência) e o «Ampliar» fica à esquerda dele, na mesma linha (o JS mede os dois)
  `${R} .conversation-details-wrap>div.h-full.min-h-0{position:relative}`,
  `${R} .conversation-details-wrap>div.h-full.min-h-0>div.absolute:has(.i-ph-user-bold){top:8px!important;right:8px!important;width:32px;height:32px;padding:0!important;gap:0!important;border:1px solid var(--dd-wa-linha)!important;border-radius:9999px!important;background:var(--dd-wa-lista)!important;box-shadow:0 1px 3px rgba(11,20,26,.2)!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important}`,
  `${R} .conversation-details-wrap>div.h-full.min-h-0>div.absolute:has(.i-ph-user-bold)>button{width:30px;height:30px;border:0!important;outline:0!important;background:transparent!important;box-shadow:none!important}`,
  // a janela das tarefas fica ACIMA da ficha do contato (z-index 60) e abaixo dos avisos e do «Desfazer» (70/71): 64/65/66
  `${R} .conversation-details-wrap>.dashboard-app--container{position:fixed!important;top:7vh!important;left:50%!important;transform:translateX(-50%);width:min(920px,86vw)!important;height:min(560px,80vh)!important;z-index:65;background:var(--dd-wa-lista);border-radius:14px;overflow:hidden;box-shadow:0 12px 40px rgba(0,0,0,.28)}`,
  `${R} #dd-modal-fundo{position:fixed;inset:0;background:rgba(11,20,26,.45);z-index:64}`,
  `${R} #dd-modal-x{position:fixed;z-index:66;top:max(6px,calc(7vh - 40px));left:calc(50% + min(460px,43vw) - 34px);width:34px;height:34px;padding:0;border-radius:50%;border:0;background:var(--dd-wa-lista);color:var(--dd-wa-texto);box-shadow:0 1px 4px rgba(0,0,0,.25);cursor:pointer;font-size:16px;line-height:34px;text-align:center}`,
  // o item «Resgate» do ☰/trilho de quem o servidor recusou (403): fora da vista (o item continua no menu.js; só some da tela)
  `${R} [data-dd-rs-sem]{display:none!important}`,
  `${R} #dd-modal-x:focus-visible{outline:2px solid var(--dd-wa-foco);outline-offset:2px}`,
  // computador (21/12, 10 de 10): o ✕ ficava em cima do canto da janela, por cima do botão «Tarefas» do cabeçalho; agora fica FORA da janela, ao lado do canto de cima (sobre o fundo escuro, sem cobrir nada). No celular a janela ocupa quase a tela toda e o ✕ segue acima dela
  '@media (min-width:768px){',
  `${R} #dd-modal-x{top:7vh;left:calc(50% + min(460px,43vw) + 8px);width:40px;height:40px;line-height:40px}`,
  '}',
  // pedido do João (08/12): sem o botão azul redondo «Assistente» no visual «WhatsApp Web» (em «Atual» ele continua). Só o botão flutuante (e o painel que ele abriria) some da tela;
  // a lógica do servidor, o 👍/👎 das respostas da Sofia e os atalhos da caixa seguem como estavam (chatwoot-assistente-ui.ts não muda)
  `${R}[data-dd-wap] [data-assistente-botao],${R}[data-dd-wap] [data-assistente-painel]{display:none!important}`,
];

export const CSS_MODO_WHATSAPP = REGRAS.join('\n');

// String.raw: o que está aqui é o JavaScript que o navegador recebe. Sem crases nem «${» aqui dentro.
const MODO_JS = String.raw`(function(){
  if (window.top !== window || window.__modoWhatsappDD) return; window.__modoWhatsappDD = 1;
  var CONTAS = __CONTAS__, CSS = __CSS__, LOGICA = __LOGICA__, APAR = __APAR__, TIPO_MSG = __TIPO_MSG__, AGENTE = __AGENTE__, SEM_ENVIO = __SEM_ENVIO__;
  var ATRIBUTO = 'data-dd-wa', ESTILO = 'data-dd-wa-estilo', SAIDA = 'dd:modo-whatsapp';
  var fechou = false, estava = false, botao = null, vistoAte = 0, conversaVista = null;

  function contaDaUrl(){ var m = location.pathname.match(/\/accounts\/(\d+)/); return m ? Number(m[1]) : null; }
  // ?modo=padrao sai do modo neste navegador; ?modo=whatsapp volta (fica no localStorage, só deste navegador)
  function escolhaDaUrl(){
    try {
      var m = String(location.search || '').match(/[?&]modo=(padrao|whatsapp)(?:&|$)/); if (!m) return;
      if (m[1] === 'padrao') localStorage.setItem(SAIDA, 'off'); else localStorage.removeItem(SAIDA);
    } catch (e) {}
  }
  function saiu(){ try { return localStorage.getItem(SAIDA) === 'off'; } catch (e) { return false; } }
  function ligado(){ var c = contaDaUrl(); return c !== null && CONTAS.indexOf(c) >= 0 && !saiu(); }
  // Enter envia e Shift+Enter quebra linha (OK do João, 04/12): vale com o modo ligado na conta, só em tela de computador
  function desktop(){ return !!(window.matchMedia && window.matchMedia('(min-width:768px)').matches); }
  function enterLigado(){ return ligado() && desktop(); }

  // ── LOTE 3 da aparência «WhatsApp Web» (só com a escolha ligada: html[data-dd-wap]): áudio do Android, «Rascunho:», Arquivar e data flutuante ───────────────
  // O código mora em chatwoot-aparencia-lote3.ts (GLUE_LOTE3_JS). Só marca atributos nos nós do Chatwoot; nenhuma escrita no Chatwoot. Tudo some quando a escolha volta a «Atual».
  __LOTE3__

  // ── MÍDIA da aparência «WhatsApp Web»: cartão na tela do contato, visor e galeria. O código mora em chatwoot-aparencia-midia.ts; só leitura (um GET de anexos) ──
  __MIDIA__
  // ── TEMA ESCURO da aparência «WhatsApp Web»: a chave Claro | Escuro no menu do perfil. O código mora em chatwoot-aparencia-tema.ts; só guarda a escolha neste navegador ──
  __PC__
  __TEMA__

  // ── PESQUISA NA CONVERSA da aparência «WhatsApp Web»: lupa, pílula e destaque. O código mora em chatwoot-aparencia-pesquisa.ts; só lê o texto já na tela ──
  __PESQUISA__

  // ── APERFEIÇOAR da aparência «WhatsApp Web»: movimento, não lidas, ⚡ respostas rápidas, «próxima não lida». O código mora em chatwoot-aparencia-aperfeicoar.ts; só lê (um GET das respostas) e só escreve no campo ──
  __APERF__

  // ── FILTROS POR ETAPA da aparência «WhatsApp Web»: a fileira «Tudo · Esperando você · Agendados · Resgate · Etapas» acima da lista. O código mora em chatwoot-aparencia-filtros.ts; usa o filtro nativo do CRM ──
  __FILTROS__

  // ── ANIMAÇÕES PRÓPRIAS da aparência «WhatsApp Web» (lista que desliza, conversa que entra, número que rola, onda no toque, pulso da etapa). O código mora em chatwoot-aparencia-anima.ts; sem biblioteca.
  __ANIMA__
  // ── NOTA PRIVADA «Etiqueta» + modal (a nota inteira e o cartão «Veio do anúncio»). O código mora em chatwoot-aparencia-notas.ts; o clique e o teclado da nota (abaixo) chamam ntAbrir. ──
  __NOTAS__
  // ── RESPONSIVO por largura do painel da conversa (marcas data-dd-painel e data-dd-cab-apertado no <html>; o topo «Sofia atendendo» + Pausar encolhe). O código mora em chatwoot-aparencia-resp.ts; usa visualWap().
  __RESP__
  // ── PACOTE 2 da aparência «WhatsApp Web»: prévia «Só a última», início em linha, fileira de filtros em uma linha, extras e a faixa «Consulta hoje» (o guia da etapa e o Período/Copiar ficam para um PR à parte). O código mora em chatwoot-aparencia-pacote2.ts (e nos módulos dele) ──
  __PACOTE2__
  // ── ARRUMAÇÃO PARA A VENDA (18/12): um nome por etapa na ficha e no menu ☰, nome nos 4 círculos da conversa e o guia aberto na 1ª vez. O código mora em chatwoot-aparencia-venda.ts; só tela, nada grava ──
  __VENDA__
  // ── RESTOS DO SISTEMA ANTIGO (21/12): um par «Arquivar/Desarquivar», frases do histórico em português, etiquetas técnicas e jargão do ☰/⋮ fora, busca com o nome do paciente. Código em chatwoot-aparencia-restos.ts; só tela ──
  __RESTOS__
  // ── «POR QUE NÃO FOI ENVIADA»: caixinha de motivo traduzido no «!» e no ⚠ da mensagem que falhou (e dentro do menu «Reenviar pelo …»). O código mora em chatwoot-motivo-falha.ts; só leitura ──
  __MOTIVO__
  function garantirEstilo(){
    if (document.querySelector('style[' + ESTILO + ']')) return;
    var st = document.createElement('style'); st.setAttribute(ESTILO, '1'); st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  // ── o estado do Chatwoot (só leitura, exceto a gaveta) ─────────────────────────────────────────────────────────────────────
  function loja(){
    try { var app = document.getElementById('app'), vue = app && app.__vue_app__; return (vue && vue.config && vue.config.globalProperties && vue.config.globalProperties.$store) || null; }
    catch (e) { return null; }
  }
  function conversa(){ var s = loja(); return (s && s.getters && s.getters.getSelectedChat) || null; }
  function gavetaAberta(){ var s = loja(), ui = s && s.getters && s.getters.getUISettings; return !!(ui && ui.is_contact_sidebar_open === true); }
  // as preferências da pessoa só estão «carregadas» quando o usuário do Chatwoot já veio (antes disso o getter devolve {}): gravar {} apagaria tudo
  function uiPronto(){
    var s = loja(), g = s && s.getters, ui = g && g.getUISettings; if (!ui) return null;
    var u = g.getCurrentUser;
    return ((u && u.id) || Object.keys(ui).length > 0) ? ui : null;
  }
  // a ÚNICA escrita do bloco (Esc, Ctrl+Alt+P, o fechamento inicial e o «Enviar por», que abre a gaveta): a mesma ação do botão da gaveta do próprio Chatwoot. O servidor TROCA o ui_settings inteiro (sem merge), por isso vai o objeto
  // COMPLETO da pessoa com só a chave da gaveta mudada — igual ao que o próprio Chatwoot manda.
  function gaveta(aberta){ if (!ligado()) return; var s = loja(), ui = uiPronto(); if (s && ui) s.dispatch('updateUISettings', { uiSettings: Object.assign({}, ui, { is_contact_sidebar_open: aberta }) }); }
  // a gaveta do contato começa FECHADA: se o Chatwoot lembrava «aberta», fecha uma vez. Espera as preferências carregarem de verdade.
  function fecharGaveta(){
    if (fechou) return;
    try {
      var ui = uiPronto();
      if (!ui) return; // o Chatwoot ainda não carregou: tenta na próxima passada
      fechou = true;
      if (ui.is_contact_sidebar_open === true) gaveta(false);
    } catch (e) { fechou = true; }
  }

  // ── separador por dia e hora HH:MM: só atributos nos nós do Chatwoot; o desenho é CSS ──────────────────────────────────────────
  function idioma(){ try { return document.documentElement.lang || (typeof navigator !== 'undefined' && navigator.language) || 'pt-BR'; } catch (e) { return 'pt-BR'; } }
  function inicioDoDia(d){ return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); }
  function chaveDia(ts){ var d = new Date(ts * 1000); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); }
  function maiuscula(t){ return t ? t.charAt(0).toUpperCase() + t.slice(1) : t; }
  // formatadores criados UMA vez por idioma (criar Intl a cada mensagem a cada segundo era caro)
  var FMT = { L: null }, rotulos = {}, rotHoje = null, assinatura = null;
  function fmts(){
    var L = idioma();
    if (FMT.L !== L) {
      FMT = { L: L, rel: null, sem: null, data: null, hora: null }; rotulos = {};
      try {
        FMT.rel = new Intl.RelativeTimeFormat(L, { numeric: 'auto' }); FMT.sem = new Intl.DateTimeFormat(L, { weekday: 'long' });
        FMT.data = new Intl.DateTimeFormat(L, { day: '2-digit', month: '2-digit', year: 'numeric' }); FMT.hora = new Intl.DateTimeFormat(L, { hour: '2-digit', minute: '2-digit' });
      } catch (e) {}
    }
    return FMT;
  }
  function rotuloDia(ts){
    var d = new Date(ts * 1000), f = fmts();
    try {
      var dif = Math.round((inicioDoDia(new Date()) - inicioDoDia(d)) / 86400000);
      if (dif === 0 || dif === 1) return maiuscula(f.rel.format(-dif, 'day'));
      if (dif > 1 && dif < 7) return maiuscula(f.sem.format(d));
      return f.data.format(d);
    } catch (e) { return d.toLocaleDateString(); }
  }
  function horaCurta(ts){ try { return fmts().hora.format(new Date(ts * 1000)); } catch (e) { return ''; } }
  function marcarMensagens(){
    if (document.hidden) return;
    var chat = conversa(); if (!chat || !chat.messages) return;
    var cs = document.querySelectorAll('.message-bubble-container[data-message-id]'); if (!cs.length) return;
    var hoje = chaveDia(Date.now() / 1000); if (hoje !== rotHoje) { rotHoje = hoje; rotulos = {}; assinatura = null; }
    // nada mudou desde a última passada (mesma conversa, mesmas mensagens, nós já marcados): não refaz nada
    var a = cs[0], z = cs[cs.length - 1];
    // registros automáticos escondidos não levam o rótulo do dia: ele vai para a 1ª mensagem que aparece. O que muda no esconder/mostrar entra na assinatura
    var ocultaAuto = !document.documentElement.hasAttribute(REG), nAuto = ocultaAuto ? document.querySelectorAll('[data-dd-auto]').length : 0;
    // a reação escondida (data-wap-rx-oculta, só entra depois desta passada) também não leva o rótulo do dia: ele vai para a 1ª mensagem que aparece; o número de escondidas entra na assinatura
    var nRx = document.querySelectorAll('[data-wap-rx-oculta]').length;
    var sig = chat.id + '|' + chat.messages.length + '|' + cs.length + '|' + a.getAttribute('data-message-id') + '|' + z.getAttribute('data-message-id') + '|' + FMT.L + '|' + nAuto + '|' + nRx;
    if (sig === assinatura && a.hasAttribute('data-dd-m') && z.hasAttribute('data-dd-m')) return;
    var criada = {}; chat.messages.forEach(function(m){ criada[m.id] = m.created_at; });
    var anterior = null;
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i], id = c.getAttribute('data-message-id'), ts = criada[id]; if (!ts) continue;
      if ((ocultaAuto && c.hasAttribute('data-dd-auto')) || c.hasAttribute('data-wap-rx-oculta')) { if (c.hasAttribute('data-dd-dia')) c.removeAttribute('data-dd-dia'); }
      else {
        var k = chaveDia(ts);
        if (k !== anterior) { var r = rotulos[k] || (rotulos[k] = rotuloDia(ts)); if (c.getAttribute('data-dd-dia') !== r) c.setAttribute('data-dd-dia', r); }
        else if (c.hasAttribute('data-dd-dia')) c.removeAttribute('data-dd-dia');
        anterior = k;
      }
      if (c.getAttribute('data-dd-m') !== id) {
        c.setAttribute('data-dd-m', id);
        var t = c.querySelector('time'), h = horaCurta(ts);
        if (t && h && t.getAttribute('data-dd-hora') !== h) t.setAttribute('data-dd-hora', h);
      }
    }
    assinatura = sig;
  }
  // layout da lista (preferência do usuário no Chatwoot, só LEITURA): expandido → o CSS de lista/linha condensada não vale
  function marcarLayout(){
    var s = loja(), ui = s && s.getters && s.getters.getUISettings, html = document.documentElement;
    var exp = !!(ui && ui.conversation_display_type === 'expanded');
    if (exp && html.getAttribute('data-dd-wa-exp') !== '1') html.setAttribute('data-dd-wa-exp', '1');
    else if (!exp && html.hasAttribute('data-dd-wa-exp')) html.removeAttribute('data-dd-wa-exp');
  }
  // rótulo do botão de enviar sem «CTRL +», já que o Enter envia (só ≥ 768 px, onde o Enter envia)
  function marcarEnviar(){
    var bs = document.querySelectorAll('.reply-box button[type="submit"]'), desk = enterLigado();
    for (var i = 0; i < bs.length; i++) {
      var b = bs[i], t = String(b.textContent || '').trim(), novo = desk && /\([^)]*↵[^)]*\)\s*$/.test(t) ? t.replace(/\s*\([^)]*↵[^)]*\)\s*$/, '') + ' (↵)' : null;
      if (novo) { if (b.getAttribute('data-dd-enviar') !== novo) b.setAttribute('data-dd-enviar', novo); }
      else if (b.hasAttribute('data-dd-enviar')) b.removeAttribute('data-dd-enviar');
    }
  }
  function limparMarcas(){
    var a = document.querySelectorAll('[data-dd-dia],[data-dd-hora],[data-dd-enviar],[data-dd-m]');
    for (var i = 0; i < a.length; i++) { a[i].removeAttribute('data-dd-dia'); a[i].removeAttribute('data-dd-hora'); a[i].removeAttribute('data-dd-enviar'); a[i].removeAttribute('data-dd-m'); }
    assinatura = null;
    if (botao) botao.hidden = true;
    if (btnAmplo) btnAmplo.hidden = true;
    document.documentElement.removeAttribute(AMPLO);
    document.documentElement.removeAttribute(SIMPLES); document.documentElement.removeAttribute(TUDO); tudoRestaurado = false;
    var ex = document.querySelectorAll('[data-dd-wa-extra]'); for (var k = 0; k < ex.length; k++) ex[k].removeAttribute('data-dd-wa-extra');
    var nossos = document.querySelectorAll('[data-dd-wa-ligar],[data-dd-wa-tudo-btn]'); for (var q = 0; q < nossos.length; q++) if (nossos[q].parentNode) nossos[q].parentNode.removeChild(nossos[q]);
    var av = document.querySelectorAll('[data-dd-wa-aviso24]'); for (var w = 0; w < av.length; w++) av[w].removeAttribute('data-dd-wa-aviso24');
    var fl = document.querySelectorAll('[data-dd-filtros]'); for (var f = 0; f < fl.length; f++) if (fl[f].parentNode) fl[f].parentNode.removeChild(fl[f]);
    filtrosAssin = null;
    try { limparNumeros(); } catch (e) {}
    try { limparNaoSaiu(); } catch (e) {}
    try { limparMotivoFalha(); } catch (e) {}
    try { limparBarra(); } catch (e) {}
    try { limparEnxuto(); } catch (e) {}
    try { limparAparencia(); } catch (e) {}
  }

  // ── a barra lateral: só abre no CLIQUE do ☰ (como no WhatsApp Web); o mouse ou o teclado parado num ícone mostra só o NOME dele ─────────────
  var BARRA = 'aside:has(~main)', ITEM = 'aside:has(~main) nav>ul>li>a', MENU = 'data-dd-wa-menu', SOBRE = '[data-popover-content],.modal-mask';
  var menuBtn = null, camada = null, dica = null;
  function menuAberto(){ return document.documentElement.hasAttribute(MENU); }
  function menu(abrir){
    var html = document.documentElement;
    if (abrir) { if (html.getAttribute(MENU) !== '1') html.setAttribute(MENU, '1'); }
    else if (html.hasAttribute(MENU)) html.removeAttribute(MENU);
    if (menuBtn) { menuBtn.setAttribute('aria-expanded', abrir ? 'true' : 'false'); menuBtn.setAttribute('aria-label', abrir ? 'Fechar menu' : 'Abrir menu'); }
    esconderDica();
  }
  // o ☰ é o 1º filho da própria barra do Chatwoot (no fluxo: acompanha o aviso de versão nova no topo e é o 1º do Tab); se o Vue refizer a barra, volta na próxima passada.
  // A camada é um nó no <body>, fora da árvore do Vue. Só nascem quando a barra do Chatwoot está na tela.
  function garantirMenu(){
    var barra = document.querySelector(BARRA); if (!barra) return null;
    if (!menuBtn) {
      var b = document.createElement('button'); b.type = 'button'; b.hidden = true;
      b.setAttribute('data-dd-wa-menu-btn', '1'); b.setAttribute('aria-label', menuAberto() ? 'Fechar menu' : 'Abrir menu'); b.setAttribute('aria-expanded', menuAberto() ? 'true' : 'false');
      var c = document.createElement('div'); c.setAttribute('data-dd-wa-scrim', '1'); c.setAttribute('aria-hidden', 'true');
      document.body.appendChild(c);
      menuBtn = b; camada = c;
    }
    if (menuBtn.parentNode !== barra || barra.firstChild !== menuBtn) barra.insertBefore(menuBtn, barra.firstChild);
    return barra;
  }
  function atualizarMenu(){
    var dk = desktop(), barra = garantirMenu();
    if (menuBtn) menuBtn.hidden = !(dk && barra);
    if (!dk && menuAberto()) menu(false); // a janela encolheu para celular: o menu do próprio Chatwoot assume
    else if (!barra && menuAberto()) menu(false); // a barra saiu da tela (login, outra rota) com o menu aberto: a camada some junto
  }
  // o nome de cada ícone do trilho vem do texto do próprio item (os itens do menu.js herdam um title errado, «Contatos»): vira aria-label e dica; o title nativo sai (guardado, volta ao sair do modo)
  function marcarNomes(){
    var as = document.querySelectorAll(ITEM);
    for (var i = 0; i < as.length; i++) {
      // o nome é o do 1º <span> do rótulo (o contador de não lidas mora ao lado dele, no mesmo rótulo); sem <span>, o texto do rótulo
      var a = as[i], l = a.children && a.children[1], sp = l && l.querySelector && l.querySelector('span');
      var t = String((sp && sp.textContent) || (l && l.textContent) || a.getAttribute('data-dd-wa-titulo') || a.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
      if (!t) continue;
      // title presente = o Vue (re)escreveu: guarda o novo, nunca o velho
      if (a.hasAttribute('title')) { a.setAttribute('data-dd-wa-titulo', a.getAttribute('title')); a.removeAttribute('title'); }
      if (a.getAttribute('data-dd-wa-nome') !== t) { a.setAttribute('data-dd-wa-nome', t); a.setAttribute('aria-label', t); }
    }
  }
  function limparBarra(){
    menu(false);
    if (menuBtn) menuBtn.hidden = true;
    var as = document.querySelectorAll('[data-dd-wa-nome]');
    for (var i = 0; i < as.length; i++) {
      var a = as[i];
      if (a.hasAttribute('data-dd-wa-titulo')) { a.setAttribute('title', a.getAttribute('data-dd-wa-titulo')); a.removeAttribute('data-dd-wa-titulo'); }
      a.removeAttribute('data-dd-wa-nome'); a.removeAttribute('aria-label');
    }
  }
  function esconderDica(){ if (dica) dica.hidden = true; }
  function mostrarDica(alvo, texto){
    if (!texto || menuAberto() || !desktop()) { esconderDica(); return; }
    if (!dica) { dica = document.createElement('div'); dica.setAttribute('data-dd-wa-dica', '1'); dica.setAttribute('role', 'tooltip'); dica.hidden = true; document.body.appendChild(dica); }
    var r = alvo.getBoundingClientRect();
    dica.textContent = texto; dica.style.left = Math.round(r.right + 10) + 'px'; dica.style.top = Math.round(r.top + r.height / 2) + 'px'; dica.hidden = false;
  }
  function alvoDaDica(t){
    if (!t || !t.closest) return null;
    var b = t.closest('[data-dd-wa-menu-btn]'); if (b) return { el: b, nome: 'Menu' };
    var a = t.closest(ITEM); return a ? { el: a, nome: a.getAttribute('data-dd-wa-nome') } : null;
  }
  // com a barra aberta, o foco que SAI dela (Tab além do último item) a fecha: o foco tem de ter estado DENTRO da barra e ido para fora dela (clique não dá foco a botão no Safari/Firefox do Mac:
  // sem essa 1ª condição qualquer troca de foco fora da barra a fecharia). Foco que vai para lugar nenhum (clique na camada) fica com o clique; o balão/janela do Chatwoot não conta como «fora»
  function focoSaiu(e){
    esconderDica();
    try {
      var de = e && e.target, para = e && e.relatedTarget;
      if (menuAberto() && ligado() && de && de.closest && de.closest(BARRA) && para && para.closest && !para.closest(BARRA) && !para.closest(SOBRE)) menu(false);
    } catch (er) {}
  }
  function sobreIcone(e){ try { if (!ligado()) return; var alvo = alvoDaDica(e.target); if (alvo) mostrarDica(alvo.el, alvo.nome); else esconderDica(); } catch (er) {} }
  function focoNoIcone(e){ try { if (!ligado()) return; var t = e.target, alvo = alvoDaDica(t); if (alvo && (!t.matches || t.matches(':focus-visible'))) mostrarDica(alvo.el, alvo.nome); else esconderDica(); } catch (er) {} }
  // o clique: ☰ abre/fecha; fora da barra (a camada escura inclusive) fecha; um item que leva a outra tela fecha; abrir/fechar um GRUPO (cabeçalho com sublista, ou botão com aria-expanded) NÃO fecha
  function clicou(e){
    try {
      if (!ligado() || !desktop()) return;
      var t = e.target; if (!t || !t.closest) return;
      if (t.closest('[data-dd-wa-menu-btn]')) { menu(!menuAberto()); return; }
      if (!menuAberto()) return;
      if (t.closest(SOBRE)) return; // o balão «Nova conversa» e as janelas do Chatwoot são «dentro»: o clique neles não fecha a barra
      if (!t.closest(BARRA)) { menu(false); return; }
      if (t.closest('button[aria-expanded]')) return;
      var a = t.closest('a[href]');
      if (a && !(a.nextElementSibling && a.nextElementSibling.tagName === 'UL')) menu(false);
    } catch (er) {}
  }

  // ── botão «ir para o fim» com contador de mensagens novas (um nó no <body>, fora da árvore do Vue) ─────────────────────────────
  function ultimoId(chat){ var m = 0; if (chat && chat.messages) chat.messages.forEach(function(x){ if (typeof x.id === 'number' && x.id > m) m = x.id; }); return m; }
  function criarBotao(){
    var b = document.createElement('button'); b.type = 'button'; b.hidden = true;
    b.setAttribute('data-dd-wa-fim', '1'); b.setAttribute('aria-label', 'Ir para o fim da conversa');
    b.appendChild(document.createElement('span'));
    b.addEventListener('click', function(){ var p = document.querySelector('.conversation-panel'); if (p) p.scrollTo({ top: p.scrollHeight, behavior: 'smooth' }); });
    document.body.appendChild(b); return b;
  }
  function atualizarFim(){
    if (document.hidden) return; // aba escondida: nada a desenhar
    var p = document.querySelector('.conversation-panel');
    if (!p) { if (botao) botao.hidden = true; return; }
    if (!botao) botao = criarBotao();
    var chat = conversa(), cid = chat ? chat.id : null, longe = p.scrollHeight - p.scrollTop - p.clientHeight, r = p.getBoundingClientRect();
    if (cid !== conversaVista) { conversaVista = cid; vistoAte = ultimoId(chat); }
    if (longe <= 40) vistoAte = ultimoId(chat);
    var novas = 0; if (chat && chat.messages) chat.messages.forEach(function(m){ if (typeof m.id === 'number' && m.id > vistoAte && m.message_type === 0) novas++; });
    botao.firstChild.textContent = novas > 0 ? (novas > 99 ? '99+' : String(novas)) : '';
    // o guia aberto reserva espaço (chatwoot-aparencia-guia.ts: data-dd-gu = lado/doca): no LADO a lista ganha folga à direita e o botão recua; na DOCA a lista encolhe e o botão já acompanha o fim dela
    var gm = document.documentElement.getAttribute('data-dd-gu'), gr = gm ? parseFloat(document.documentElement.style.getPropertyValue('--dd-gu-reserva')) || 0 : 0;
    botao.style.left = Math.round(r.right - 56 - (gm === 'lado' ? gr : 0)) + 'px'; botao.style.top = Math.round(r.bottom - 56) + 'px'; // na doca a lista JÁ encolheu (margem embaixo): r.bottom é o fim visível dela
    botao.hidden = longe <= 240;
  }

  // ── «⤢ Ampliar» (só computador): um botão redondo no <body>, fora da árvore do Vue, empilhado com o perfil e o 🕘 (o CSS o põe no lugar, ver «--dd-wa-ferr-*»). Ligado, o <html> ganha
  // data-dd-wa-amplo (o botão vira «⤡») e o CSS esconde as faixas e a caixa de resposta; a pílula «✍️ Responder» embaixo, no meio, devolve tudo (com o cursor já na caixa).
  // Trocar de conversa sempre volta ao normal. Nada é gravado.
  var AMPLO = 'data-dd-wa-amplo', btnAmplo = null, btnResp = null, amploConversa = null;
  function criarAmplo(){
    var b = document.createElement('button'); b.type = 'button'; b.hidden = true;
    b.setAttribute('data-dd-wa-amplo-btn', '1');
    b.addEventListener('click', function(){ try { amplo(!document.documentElement.hasAttribute(AMPLO)); } catch (e) {} });
    document.body.appendChild(b); return b;
  }
  function criarResponder(){
    var b = document.createElement('button'); b.type = 'button'; b.hidden = true; b.textContent = '✍️ Responder';
    b.setAttribute('data-dd-wa-resp-btn', '1'); b.setAttribute('aria-label', 'Voltar a caixa de resposta');
    b.addEventListener('click', function(){ try { amplo(false); } catch (e) {} });
    document.body.appendChild(b); return b;
  }
  function amplo(ligar){
    var html = document.documentElement;
    if (ligar) html.setAttribute(AMPLO, '1'); else html.removeAttribute(AMPLO);
    atualizarAmplo();
    if (!ligar && typeof setTimeout === 'function') setTimeout(function(){ try { var ed = document.querySelector('.reply-box .ProseMirror'); if (ed && ed.focus) ed.focus(); } catch (e) {} }, 60);
  }
  function atualizarAmplo(){
    var html = document.documentElement, p = document.querySelector('.conversation-panel'), chat = conversa(), cid = chat ? chat.id : null;
    if (cid !== amploConversa) { amploConversa = cid; html.removeAttribute(AMPLO); }
    if (!p || !desktop()) { if (btnAmplo) btnAmplo.hidden = true; if (btnResp) btnResp.hidden = true; html.removeAttribute(AMPLO); return; }
    if (!btnAmplo) btnAmplo = criarAmplo();
    var on = html.hasAttribute(AMPLO), r = p.getBoundingClientRect(), b = btnAmplo;
    var rotulo = on ? '⤡' : '⤢', dica = on ? 'Voltar ao normal (mostra as faixas e a caixa de resposta)' : 'Ampliar as mensagens (esconde as faixas e a caixa de resposta)';
    if (b.textContent !== rotulo) b.textContent = rotulo;
    if (b.getAttribute('aria-label') !== dica) { b.setAttribute('aria-label', dica); b.setAttribute('title', dica); }
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.hidden = false;
    if (on) {
      if (!btnResp) btnResp = criarResponder();
      btnResp.style.left = Math.round(r.left + r.width / 2) + 'px'; btnResp.style.top = Math.round(r.bottom - 52) + 'px'; btnResp.hidden = false;
    } else if (btnResp) btnResp.hidden = true;
  }

  // ── SIMPLES para a secretária: menu só «Conversas» (papel agent), gaveta enxuta (marca data-dd-wa-extra), «Mostrar tudo» da administradora e «📞 Ligar» ──
  // só marca atributos e põe 2 botões nossos na gaveta (recriados se o Vue os tirar). Os textos são os do Chatwoot 4.19.1 em português: texto diferente = nada some (falha aberto).
  var SIMPLES = 'data-dd-wa-simples', EXTRA = 'data-dd-wa-extra', TUDO = 'data-dd-wa-tudo';
  // «Macros» SAI (decisão do João em 11/12/2026: «n precisa das meninas verem»; troca a de 12/11, que a mantinha por causa dos botões «Perdido: …», «Faltou» e «Assumir conversa»).
  // É só visual: as macros seguem no Chatwoot, e a administradora as traz de volta com «Mostrar tudo (gestão)», como as outras seções
  var SECOES_EXTRA = ['Atributos do contato', 'Anexos', 'Participantes da conversa', 'Macros'];
  var LINHAS_EXTRA = ['Time atribuído', 'Prioridade'];
  var CAMPOS_EXTRA = ['Funil', 'Etapa do tratamento'];
  function papel(){ var s = loja(), g = s && s.getters; return (g && g.getCurrentRole) || null; }
  // «Mostrar tudo (gestão)» lembra a escolha da administradora neste navegador (localStorage); só ela, e nada é gravado no Chatwoot
  var TUDO_CHAVE = 'dd-wa-tudo', tudoRestaurado = false;
  function alternarTudo(){
    var h = document.documentElement, on = !h.hasAttribute(TUDO);
    if (on) h.setAttribute(TUDO, '1'); else h.removeAttribute(TUDO);
    tudoRestaurado = true;
    try { if (on) localStorage.setItem(TUDO_CHAVE, '1'); else localStorage.removeItem(TUDO_CHAVE); } catch (e) {}
  }
  function restaurarTudo(){
    if (tudoRestaurado || papel() !== 'administrator') return;
    tudoRestaurado = true;
    try { if (localStorage.getItem(TUDO_CHAVE) === '1') document.documentElement.setAttribute(TUDO, '1'); } catch (e) {}
  }
  function marcarSimples(){
    restaurarTudo();
    var html = document.documentElement, sim = papel() === 'agent';
    if (sim) { if (html.getAttribute(SIMPLES) !== '1') html.setAttribute(SIMPLES, '1'); }
    else if (html.hasAttribute(SIMPLES)) html.removeAttribute(SIMPLES);
  }
  function txt(e){ return String((e && e.textContent) || '').trim(); }
  function marcarExtra(el){ if (el && el.getAttribute(EXTRA) !== '1') el.setAttribute(EXTRA, '1'); }
  function cadaUm(raiz, sel, fn){ var l = raiz.querySelectorAll(sel); for (var i = 0; i < l.length; i++) fn(l[i], txt(l[i])); }
  // o botão nativo de modelos (ícone na caixa de resposta) ganha uma marca; o CSS só o esconde com o nosso «📋» visível
  function marcarModeloNativo(){ cadaUm(document, '.reply-box button', function(b){ if (!b.hasAttribute('data-dd-modelos') && b.querySelector('.i-ph-whatsapp-logo') && !b.hasAttribute('data-dd-wa-modelo-nativo')) b.setAttribute('data-dd-wa-modelo-nativo', '1'); }); }
  // o banner vermelho da janela de 24 h ganha uma marca (o CSS só esconde ESTE aviso); refeita a cada passada
  function marcarAviso24(){
    cadaUm(document, '.conversation-details-wrap .woot-banner.alert', function(b, t){
      var e = /(^|\D)24\s*h/i.test(t);
      if (e && !b.hasAttribute('data-dd-wa-aviso24')) b.setAttribute('data-dd-wa-aviso24', '1');
      else if (!e && b.hasAttribute('data-dd-wa-aviso24')) b.removeAttribute('data-dd-wa-aviso24');
    });
  }
  // o aviso do editor «A assinatura da mensagem não está configurada…» (ninguém usa assinatura): ganha marca e o CSS o esconde. Sem classe estável no Chatwoot 4.19.1,
  // então vale o texto em português (outro idioma = nada some, falha aberto). Sobe até o último pai com o MESMO texto, sem nunca marcar a caixa de resposta inteira.
  function marcarAvisoAssinatura(){
    var velhas = document.querySelectorAll('[data-dd-wa-aviso-assin]'); for (var v = 0; v < velhas.length; v++) velhas[v].removeAttribute('data-dd-wa-aviso-assin');
    var RE = /^A assinatura da mensagem n[aã]o est[aá] configurada/;
    cadaUm(document, '.reply-box *', function(e, t){
      if (!RE.test(t) || e.classList.contains('reply-box')) return;
      // vale o elemento MAIS FUNDO cujo texto começa com a frase: no Chatwoot 4.19.1 é um <p> com um <Button> dentro (o texto do <p> inclui o do botão)
      for (var c = 0; c < e.children.length; c++) if (RE.test(txt(e.children[c]))) return;
      var alvo = e;
      // NUNCA sobe para um pai que contém o editor: com o editor vazio o texto do pai (.reply-box__top) é igual ao do aviso e o campo de digitar sumia junto
      while (alvo.parentElement && !alvo.parentElement.classList.contains('reply-box') && !alvo.parentElement.querySelector('[contenteditable],.ProseMirror,textarea,input') && txt(alvo.parentElement) === t) alvo = alvo.parentElement;
      if (alvo.querySelector('[contenteditable],.ProseMirror,textarea,input')) return;
      alvo.setAttribute('data-dd-wa-aviso-assin', '1');
    });
  }
  function marcarGaveta(){
    var g = document.querySelector('.conversation-details-wrap~div.fixed,.conversation-details-wrap~div[class*="transition-transform"]');
    if (!g || !g.closest) return;
    // as marcas são REFEITAS a cada passada: o Vue reaproveita linhas entre contatos, e uma marca velha esconderia o telefone de outro contato
    var velhas = g.querySelectorAll('[' + EXTRA + ']'); for (var v = 0; v < velhas.length; v++) velhas[v].removeAttribute(EXTRA);
    cadaUm(g, 'h5', function(e, t){ if (SECOES_EXTRA.indexOf(t) >= 0) marcarExtra(e.closest('.px-2.pb-8>.flex.flex-col>div')); });
    // a linha de Time/Prioridade é o PAI do .overflow-auto (o rótulo fica num, a caixa de escolha no outro; medido no 4.19.1)
    cadaUm(g, '.conversation--actions span', function(e, t){ if (LINHAS_EXTRA.indexOf(t) >= 0) { var o = e.closest('.overflow-auto'); marcarExtra(o && o.parentElement); } });
    // o h4 do campo traz o nome E a descrição no mesmo texto («Etapa Etapa do funil…»): vale o 1º pedaço de texto
    cadaUm(g, '.conversation--details h4', function(e){ if (CAMPOS_EXTRA.indexOf(primeiroTexto(e)) >= 0) marcarExtra(e.closest('.drag-handle')); });
    cadaUm(g, '.conversation--details button', function(e, t){ if (/^Mostrar todos os campos/.test(t)) marcarExtra(e); });
    cadaUm(g, '[class*="group/row"] span', function(e, t){ if (t === 'Indisponível') marcarExtra(e.closest('[class*="group/row"]')); });
    // «📞 Ligar» vai na fileira de botões do contato, ao lado do «conversar» (a linha do telefone tem 20 px e o botão ficava por cima dos ícones)
    var conversar = null; cadaUm(g, 'button', function(b){ if (!conversar && b.querySelector('.i-ph-chat-circle-dots')) conversar = b; });
    botaoTudo(g); botaoLigar(conversar && conversar.parentElement);
  }
  function primeiroTexto(el){ var l = el.childNodes || []; for (var i = 0; i < l.length; i++) { var n = l[i], t = n.nodeType === 3 ? String(n.nodeValue || '').trim() : primeiroTexto(n); if (t) return t; } return ''; }
  function botaoTudo(g){
    var lista = g.querySelector('.px-2.pb-8>.flex.flex-col'); if (!lista) return;
    var b = lista.querySelector('[data-dd-wa-tudo-btn]'), admin = papel() === 'administrator';
    if (!b) {
      if (!admin) return;
      b = document.createElement('button'); b.type = 'button'; b.setAttribute('data-dd-wa-tudo-btn', '1');
      b.addEventListener('click', function(){ alternarTudo(); rotuloTudo(b); });
      lista.appendChild(b);
    }
    b.hidden = !admin; rotuloTudo(b);
  }
  function rotuloTudo(b){ var t = document.documentElement.hasAttribute(TUDO) ? 'Mostrar menos' : 'Mostrar tudo (gestão)'; if (b.textContent !== t) b.textContent = t; }
  // a aba «Tarefas» da conversa (Dashboard App) já tem o bloco de ligar: o botão só a abre e fecha a gaveta
  function abaTarefas(){
    var l = document.querySelectorAll('.conversation-details-wrap button,.conversation-details-wrap a,.conversation-details-wrap [role="tab"]');
    for (var i = 0; i < l.length; i++) if (txt(l[i]) === 'Tarefas') return l[i];
    return null;
  }
  function botaoLigar(linha){
    if (!linha || !abaTarefas() || linha.querySelector('[data-dd-wa-ligar]')) return;
    var b = document.createElement('button'); b.type = 'button'; b.setAttribute('data-dd-wa-ligar', '1');
    b.textContent = '📞 Ligar'; b.setAttribute('aria-label', 'Ligar para o paciente (abre a aba Tarefas com o número e o QR)');
    b.addEventListener('click', function(){ try { var t = abaTarefas(); if (t) t.click(); gaveta(false); } catch (e) {} });
    linha.appendChild(b);
  }

  // ── FILTROS: botões grandes acima da lista que abrem as pastas da conta (customViews do Chatwoot, só LEITURA) ────────────────────────────
  // a pasta é achada pelo NOME sem o prefixo («🔥 Quentes», «7 · Pagou antecipado» → «Quentes», «Pagou antecipado»); com dois nomes iguais vale a ÚLTIMA (as com emoji,
  // mais novas, já filtram só abertas). Pasta que não existe = botão não aparece (falha aberto). Navegar = o mesmo router do Chatwoot.
  // ícones: Phosphor Icons 2.1.1, estilo FILL (https://phosphoricons.com, licença MIT, Copyright Phosphor Icons), paths EMBUTIDOS (sem CDN), viewBox 256, currentColor.
  var ICO = {
    todas: ['M232.07,186.76a80,80,0,0,0-62.5-114.17A80,80,0,1,0,23.93,138.76l-7.27,24.71a16,16,0,0,0,19.87,19.87l24.71-7.27a80.39,80.39,0,0,0,25.18,7.35,80,80,0,0,0,108.34,40.65l24.71,7.27a16,16,0,0,0,19.87-19.86Zm-16.25,1.47L224,216l-27.76-8.17a8,8,0,0,0-6,.63,64.05,64.05,0,0,1-85.87-24.88A79.93,79.93,0,0,0,174.7,89.71a64,64,0,0,1,41.75,92.48A8,8,0,0,0,215.82,188.23Z'],
    responder: ['M232,200a8,8,0,0,1-16,0,88.1,88.1,0,0,0-88-88H88v40a8,8,0,0,1-13.66,5.66l-48-48a8,8,0,0,1,0-11.32l48-48A8,8,0,0,1,88,56V96h40A104.11,104.11,0,0,1,232,200Z'],
    novos: ['M208,144a15.78,15.78,0,0,1-10.42,14.94L146,178l-19,51.62a15.92,15.92,0,0,1-29.88,0L78,178l-51.62-19a15.92,15.92,0,0,1,0-29.88L78,110l19-51.62a15.92,15.92,0,0,1,29.88,0L146,110l51.62,19A15.78,15.78,0,0,1,208,144ZM152,48h16V64a8,8,0,0,0,16,0V48h16a8,8,0,0,0,0-16H184V16a8,8,0,0,0-16,0V32H152a8,8,0,0,0,0,16Zm88,32h-8V72a8,8,0,0,0-16,0v8h-8a8,8,0,0,0,0,16h8v8a8,8,0,0,0,16,0V96h8a8,8,0,0,0,0-16Z'],
    quentes: ['M143.38,17.85a8,8,0,0,0-12.63,3.41l-22,60.41L84.59,58.26a8,8,0,0,0-11.93.89C51,87.53,40,116.08,40,144a88,88,0,0,0,176,0C216,84.55,165.21,36,143.38,17.85Zm40.51,135.49a57.6,57.6,0,0,1-46.56,46.55A7.65,7.65,0,0,1,136,200a8,8,0,0,1-1.32-15.89c16.57-2.79,30.63-16.85,33.44-33.45a8,8,0,0,1,15.78,2.68Z'],
    agendados: ['M208,32H184V24a8,8,0,0,0-16,0v8H88V24a8,8,0,0,0-16,0v8H48A16,16,0,0,0,32,48V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V48A16,16,0,0,0,208,32ZM169.66,133.66l-48,48a8,8,0,0,1-11.32,0l-24-24a8,8,0,0,1,11.32-11.32L116,164.69l42.34-42.35a8,8,0,0,1,11.32,11.32ZM48,80V48H72v8a8,8,0,0,0,16,0V48h80v8a8,8,0,0,0,16,0V48h24V80Z'],
    faltaram: ['M208,32H184V24a8,8,0,0,0-16,0v8H88V24a8,8,0,0,0-16,0v8H48A16,16,0,0,0,32,48V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V48A16,16,0,0,0,208,32ZM157.66,170.34a8,8,0,0,1-11.32,11.32L128,163.31l-18.34,18.35a8,8,0,0,1-11.32-11.32L116.69,152,98.34,133.66a8,8,0,0,1,11.32-11.32L128,140.69l18.34-18.35a8,8,0,0,1,11.32,11.32L139.31,152ZM208,80H48V48H72v8a8,8,0,0,0,16,0V48h80v8a8,8,0,0,0,16,0V48h24Z'],
    vieram: ['M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm45.66,85.66-56,56a8,8,0,0,1-11.32,0l-24-24a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35a8,8,0,0,1,11.32,11.32Z'],
    depois: ['M208,96a12,12,0,1,1,12,12A12,12,0,0,1,208,96ZM196,72a12,12,0,1,0-12-12A12,12,0,0,0,196,72Zm28.66,56a8,8,0,0,0-8.63,7.31A88.12,88.12,0,1,1,120.66,40,8,8,0,0,0,119.34,24,104.12,104.12,0,1,0,232,136.66,8,8,0,0,0,224.66,128ZM128,56a72,72,0,1,1-72,72A72.08,72.08,0,0,1,128,56Zm-8,72a8,8,0,0,0,8,8h48a8,8,0,0,0,0-16H136V80a8,8,0,0,0-16,0Zm40-80a12,12,0,1,0-12-12A12,12,0,0,0,160,48Z'],
    semresposta: ['M232,56V184a15.93,15.93,0,0,1-4.82,11.42,4,4,0,0,1-5.68-.25L86.52,46.69a4,4,0,0,1,3-6.69H216A16,16,0,0,1,232,56ZM53.92,34.62A8,8,0,0,0,40,40h0A16,16,0,0,0,24,56V184a16,16,0,0,0,16,16h60.43l13.68,23.94a16,16,0,0,0,27.78,0L155.57,200h27.07l19.44,21.38a8,8,0,1,0,11.84-10.76Z'],
    urgentes: ['M236.8,188.09,149.35,36.22h0a24.76,24.76,0,0,0-42.7,0L19.2,188.09a23.51,23.51,0,0,0,0,23.72A24.35,24.35,0,0,0,40.55,224h174.9a24.35,24.35,0,0,0,21.33-12.19A23.51,23.51,0,0,0,236.8,188.09ZM120,104a8,8,0,0,1,16,0v40a8,8,0,0,1-16,0Zm8,88a12,12,0,1,1,12-12A12,12,0,0,1,128,192Z'],
    pagou: ['M168,128a40,40,0,1,1-40-40A40,40,0,0,1,168,128Zm80-64V192a8,8,0,0,1-8,8H16a8,8,0,0,1-8-8V64a8,8,0,0,1,8-8H240A8,8,0,0,1,248,64Zm-16,46.35A56.78,56.78,0,0,1,193.65,72H62.35A56.78,56.78,0,0,1,24,110.35v35.3A56.78,56.78,0,0,1,62.35,184h131.3A56.78,56.78,0,0,1,232,145.65Z'],
    resgate: ['M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24ZM96,128a32,32,0,1,1,32,32A32,32,0,0,1,96,128Zm88.28-67.6L155.79,88.9a47.84,47.84,0,0,0-55.58,0L71.72,60.4a87.83,87.83,0,0,1,112.56,0ZM71.72,195.6l28.49-28.5a47.84,47.84,0,0,0,55.58,0l28.49,28.5a87.83,87.83,0,0,1-112.56,0Z'],
    retorno: ['M224,128a96,96,0,0,1-94.71,96H128A95.38,95.38,0,0,1,62.1,197.8a8,8,0,0,1,11-11.63A80,80,0,1,0,71.43,71.39a3.07,3.07,0,0,1-.26.25L60.63,81.29l17,17A8,8,0,0,1,72,112H24a8,8,0,0,1-8-8V56A8,8,0,0,1,29.66,50.3L49.31,70,60.25,60A96,96,0,0,1,224,128Z'],
    perdidos: ['M224,48H32A16,16,0,0,0,16,64V88a16,16,0,0,0,16,16v88a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V104a16,16,0,0,0,16-16V64A16,16,0,0,0,224,48Zm-72,96H104a8,8,0,0,1,0-16h48a8,8,0,0,1,0,16Zm72-56H32V64H224V88Z']
  };
  function icone(nome){
    var NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), f = ICO[nome] || [];
    svg.setAttribute('viewBox', '0 0 256 256'); svg.setAttribute('width', '18'); svg.setAttribute('height', '18'); svg.setAttribute('fill', 'currentColor'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
    f.forEach(function(d){ var e = document.createElementNS(NS, 'path'); e.setAttribute('d', d); svg.appendChild(e); });
    return svg;
  }
  var FILTROS_PRINC = [['responder', 'Responder', 'Esperando humano'], ['novos', 'Novos', 'Novos leads'], ['quentes', 'Quentes', 'Quentes']];
  var FILTROS_AVANC = [['agendados', 'Agendados', 'Agendados'], ['faltaram', 'Faltaram', 'Faltaram'], ['vieram', 'Vieram na consulta', 'Compareceram (fechar tratamento)'], ['depois', 'Ver depois', 'Ficou de ver depois'],
    ['semresposta', 'Sem resposta', 'Sem resposta'], ['urgentes', 'Urgentes', 'Urgentes'], ['pagou', 'Pagou antecipado', 'Pagou antecipado'], ['resgate', 'Resgate', 'Resgate'],
    ['retorno', 'Retorno 2 meses', 'Retorno 2 meses'], ['perdidos', 'Perdidos', 'Perdidos']];
  var filtrosAssin = null;
  function nomePasta(n){ return String(n || '').replace(/^[^A-Za-zÀ-ÿ]+/, '').trim(); }
  function pastas(){ var s = loja(), g = s && s.getters, v = g && g['customViews/getConversationCustomViews']; return Array.isArray(v) ? v : []; }
  function acharPasta(vs, nome){ var achou = null; for (var i = 0; i < vs.length; i++) if (nomePasta(vs[i].name) === nome) achou = vs[i]; return achou; }
  function irPara(url){
    try { var app = document.getElementById('app'), r = app && app.__vue_app__ && app.__vue_app__.config.globalProperties.$router; if (r) { r.push(url); return; } } catch (e) {}
    location.href = url;
  }
  function botaoFiltro(ico, rotulo, url, id){
    var a = document.createElement('a'); a.href = url; a.setAttribute('data-dd-filtro-nome', rotulo); if (id) a.setAttribute('data-dd-filtro-id', String(id)); else a.setAttribute('data-dd-filtro-todas', '1');
    if (ico) a.appendChild(icone(ico)); a.appendChild(document.createTextNode(rotulo));
    a.addEventListener('click', function(ev){ if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button) return; ev.preventDefault(); var gr = a.closest('[data-dd-filtros]'), g2 = gr && gr.querySelector('[data-dd-filtros-grade]'); if (g2 && g2.contains(a)) abrirAvancado(gr, false); irPara(url); });
    return a;
  }
  function abrirAvancado(caixa, abrir){ var g = caixa.querySelector('[data-dd-filtros-grade]'), b = caixa.querySelector('[data-dd-filtros-mais]'); if (!g || !b) return; g.hidden = !abrir; b.setAttribute('aria-expanded', abrir ? 'true' : 'false'); }
  function montarFiltros(conta, vs){
    var caixa = document.createElement('div'); caixa.setAttribute('data-dd-filtros', '1'); caixa.setAttribute('role', 'navigation'); caixa.setAttribute('aria-label', 'Filtros das conversas');
    var linha = document.createElement('div'); linha.setAttribute('data-dd-filtros-linha', '1');
    var grade = document.createElement('div'); grade.setAttribute('data-dd-filtros-grade', '1'); grade.hidden = true; grade.id = 'dd-filtros-grade';
    var base = '/app/accounts/' + conta;
    linha.appendChild(botaoFiltro('todas', 'Todas', base + '/dashboard', null));
    FILTROS_PRINC.forEach(function(f){ var p = acharPasta(vs, f[2]); if (p) linha.appendChild(botaoFiltro(f[0], f[1], base + '/custom_view/' + p.id, p.id)); });
    FILTROS_AVANC.forEach(function(f){ var p = acharPasta(vs, f[2]); if (p) grade.appendChild(botaoFiltro(f[0], f[1], base + '/custom_view/' + p.id, p.id)); });
    if (grade.children.length) {
      var mais = document.createElement('button'); mais.type = 'button'; mais.setAttribute('data-dd-filtros-mais', '1'); mais.setAttribute('aria-expanded', 'false'); mais.setAttribute('aria-controls', 'dd-filtros-grade');
      mais.textContent = '＋ Avançado';
      mais.addEventListener('click', function(){ abrirAvancado(caixa, grade.hidden); });
      linha.appendChild(mais); caixa.appendChild(linha); caixa.appendChild(grade);
    } else caixa.appendChild(linha);
    return caixa;
  }
  function marcarFiltroAtivo(caixa){
    var p = location.pathname, m = p.match(/\/custom_view\/(\d+)(?:\/|$)/), ativa = m ? m[1] : null;
    var todas = !ativa && /\/accounts\/\d+\/(dashboard|conversations)(?:\/|$)/.test(p);
    var l = caixa.querySelectorAll('a'), escolhida = null;
    for (var i = 0; i < l.length; i++) {
      var a = l[i], on = a.hasAttribute('data-dd-filtro-todas') ? todas : a.getAttribute('data-dd-filtro-id') === ativa;
      if (on) { if (a.getAttribute('aria-current') !== 'page') a.setAttribute('aria-current', 'page'); if (a.parentElement && a.parentElement.hasAttribute('data-dd-filtros-grade')) escolhida = a; }
      else if (a.hasAttribute('aria-current')) a.removeAttribute('aria-current');
    }
    var mais = caixa.querySelector('[data-dd-filtros-mais]'); if (!mais) return;
    var t = escolhida ? '＋ Avançado: ' + escolhida.getAttribute('data-dd-filtro-nome') : '＋ Avançado';
    if (mais.textContent !== t) mais.textContent = t;
    if (escolhida) mais.setAttribute('data-dd-filtros-ativo', '1'); else mais.removeAttribute('data-dd-filtros-ativo');
  }
  // ── contador do filtro «Responder»: quantas conversas a pasta «Esperando humano» tem (bolinha verde; sem número, sem bolinha). SÓ LEITURA: a pasta é refeita como
  // consulta (POST conversations/filter, o mesmo que a tela do Chatwoot faz ao abrir a pasta; não grava nada). Atualiza a cada troca de rota e a cada 60 s.
  var contResp = { n: null, em: 0, rota: '', pend: false };
  function contarResponder(){
    var p = acharPasta(pastas(), 'Esperando humano'), rota = location.pathname;
    if (!p || !p.query || contResp.pend) return;
    if (document.hidden) return; // aba escondida não consulta (mesma regra do contador de não lidas)
    if (!document.querySelector('[data-dd-filtros] a[data-dd-filtro-nome="Responder"]')) return; // sem o botão «Responder» na tela, ninguém vê o número
    if (rota === contResp.rota && Date.now() - contResp.em < 60000) return;
    if (Date.now() - contResp.em < 10000) return;
    contResp.pend = true; contResp.em = Date.now(); contResp.rota = rota;
    cwApi('POST', 'conversations/filter?page=1', p.query).then(function(r){
      var m = r && (r.meta || (r.payload && r.payload.meta)), n = m && Number(m.all_count);
      contResp.n = n > 0 ? n : null; contResp.pend = false;
    }, function(){ contResp.n = null; contResp.pend = false; });
  }
  function pintarContador(){
    var a = document.querySelector('[data-dd-filtros] a[data-dd-filtro-nome="Responder"]'); if (!a) return;
    var b = a.querySelector('[data-dd-filtro-cont]'), n = contResp.n;
    if (!n) { if (b) a.removeChild(b); return; }
    if (!b) { b = document.createElement('span'); b.setAttribute('data-dd-filtro-cont', '1'); b.setAttribute('aria-label', 'conversas esperando'); a.appendChild(b); }
    var t = String(n > 99 ? '99+' : n); if (b.textContent !== t) b.textContent = t;
  }
  function atualizarFiltros(){
    // visual «WhatsApp Web»: só a fileira de cima, que rola para o lado (chatwoot-aparencia-filtros.ts). Esta, de botões grandes, sai (pedido do João, 13/12); volta no visual «Atual»
    if (visualWap()) { var velhas = document.querySelectorAll('[data-dd-filtros]'); for (var v = 0; v < velhas.length; v++) if (velhas[v].parentNode) velhas[v].parentNode.removeChild(velhas[v]); filtrosAssin = null; return; }
    var wrap = document.querySelector('.conversations-list-wrap'), lista = wrap && wrap.querySelector(':scope>.conversations-list'), conta = contaDaUrl();
    if (!wrap || !lista || conta === null) return;
    var vs = pastas(), assin = conta + '|' + vs.map(function(v){ return v.id + ':' + v.name; }).join(',');
    var caixa = wrap.querySelector(':scope>[data-dd-filtros]');
    if (caixa && assin !== filtrosAssin) { caixa.parentNode.removeChild(caixa); caixa = null; }
    if (!caixa) { caixa = montarFiltros(conta, vs); filtrosAssin = assin; }
    if (caixa.nextElementSibling !== lista) wrap.insertBefore(caixa, lista);
    marcarFiltroAtivo(caixa);
  }

  // ── QUAL NÚMERO: etiqueta na lista + «Enviar por:» acima da caixa de resposta (caixas do Chatwoot, só LEITURA do estado) ──────────────────
  // tipo pela caixa: WhatsApp oficial com «anúncio» no nome = anuncios; outro WhatsApp oficial = clinica; canal API com «não oficial» no nome OU com um número de telefone no nome
  // (o número que hoje roda na API não oficial, ex.: «WhatsApp da unidade · 94 0000-0000») = naooficial.
  // O resto (Instagram, Facebook, Treinamento, Antigo, Desligado, Histórico) não ganha etiqueta. Com menos de 2 números de envio nada aparece.
  // Quando o mesmo número aparece em duas caixas (a aposentada e a de hoje), vale a ativa: caixa com «antigo» ou «desligad» no nome nunca é número de envio.
  var NUM_ROTULO = { clinica: 'Clínica', anuncios: 'Anúncios', naooficial: 'Não oficial' };
  var NUM_ICONE = { clinica: 'i-lucide-building-2', anuncios: 'i-lucide-megaphone', naooficial: 'i-lucide-smartphone' };
  var NAO_ENVIA = /desligad|antigo|treinamento|hist[oó]rico/i;
  function caixas(){ var s = loja(), g = s && s.getters, v = g && g['inboxes/getInboxes']; return Array.isArray(v) ? v : []; }
  // «tem número de telefone»: o campo phone_number da caixa (10 a 15 dígitos) OU um telefone de verdade no nome (DDD + 8 ou 9 dígitos, com ou sem +55, parênteses, espaço ou traço, cercado por não-dígitos).
  // Dígitos soltos (ano, código, id) NÃO valem: antes, qualquer caixa API com 8 ou mais dígitos no nome virava «Não oficial».
  var TEL_NOME = /(^|\D)(\+?55[\s.-]?)?\(?\d{2}\)?[\s.-]?9?\d{4}[\s.-]?\d{4}(\D|$)/;
  function ehTelefoneDaCaixa(cx){ return /^\+?\d{10,15}$/.test(String(cx.phone_number || '').replace(/[\s().-]/g, '')) || TEL_NOME.test(String(cx.name || '')); }
  function tipoDaCaixa(cx){
    var n = String(cx.name || '');
    if (SEM_ENVIO.indexOf(cx.id) >= 0 || NAO_ENVIA.test(n)) return null;
    if (cx.channel_type === 'Channel::Whatsapp') return /an[uú]ncio/i.test(n) ? 'anuncios' : 'clinica';
    if (cx.channel_type === 'Channel::Api' && (/n[aã]o oficial/i.test(n) || ehTelefoneDaCaixa(cx))) return 'naooficial';
    return null;
  }
  function finalDoNumero(cx){ var d = String(cx.phone_number || cx.name || '').replace(/\D/g, ''); return d.length >= 4 ? d.slice(-4) : ''; }
  function numerosDeEnvio(){ var l = []; caixas().forEach(function(cx){ var t = tipoDaCaixa(cx); if (t) l.push({ cx: cx, tipo: t, rotulo: NUM_ROTULO[t] + (finalDoNumero(cx) ? ' · ' + finalDoNumero(cx) : '') }); }); return l; }
  function pintarNumero(el, n){
    while (el.firstChild) el.removeChild(el.firstChild);
    var i = document.createElement('span'); i.className = NUM_ICONE[n.tipo]; i.setAttribute('data-dd-num-ico', '1'); i.setAttribute('aria-hidden', 'true');
    el.appendChild(i); el.appendChild(document.createTextNode(n.rotulo)); el.setAttribute('data-dd-num-pintado', n.rotulo);
  }
  // na lista: o <span> do nome da caixa (que o Chatwoot já põe em cada cartão) vira a etiqueta; o nome original fica guardado para voltar ao sair
  function marcarNumerosNaLista(ns){
    var porNome = {}; ns.forEach(function(n){ porNome[String(n.cx.name || '').trim()] = n; });
    cadaUm(document, '.conversation .truncate.text-label-small', function(el, t){
      // o texto só é «nosso» se ainda for o que pintamos; se o Vue reescreveu/reaproveitou a linha, o texto atual é o nome NOVO da caixa
      var nosso = el.hasAttribute('data-dd-num-pintado') && t === el.getAttribute('data-dd-num-pintado');
      var orig = nosso ? el.getAttribute('data-dd-num-orig') : t, n = porNome[orig];
      if (!n) { if (!nosso) tirarMarcasNumero(el); return; }
      if (el.getAttribute('data-dd-num-orig') !== orig) el.setAttribute('data-dd-num-orig', orig);
      if (el.getAttribute('data-dd-num') !== n.tipo) el.setAttribute('data-dd-num', n.tipo);
      if (el.getAttribute('data-dd-num-pintado') !== n.rotulo) pintarNumero(el, n);
    });
  }
  // «Nova conversa» do Chatwoot com o número já escolhido: abre a gaveta (a mesma ação do botão dela), clica o 💬 do contato, abre «Via» e escolhe a caixa.
  // Se algum passo não achar o que espera, para ali: a janela fica aberta e a pessoa escolhe o número (falha aberto). NADA é enviado sozinho.
  // A janela «Nova conversa» do Chatwoot 4.19.1 mora num balão [data-popover-content] e cada número da lista «Via» é um <button> lá dentro (medido 07/12):
  // as buscas ficam SÓ dentro do balão. Trocou de conversa no meio, a sequência para; toque repetido enquanto abre é ignorado.
  var abrindoVia = false, BALAO = '[data-popover-content]';
  function abrirNovaConversa(cx){
    // cartão único (chatwoot-cartao-unico-visual.ts): a pessoa que já tem conversa ABERTA no outro número troca de conversa por baixo, sem cartão novo; sem a chave o gancho não existe
    try { if (window.__ddCartaoUnico && window.__ddCartaoUnico.trocar(cx.id)) return; } catch (e) {}
    if (abrindoVia) return; abrindoVia = true;
    var chat0 = conversa(), id0 = chat0 ? chat0.id : null;
    var fim = function(){ abrindoVia = false; };
    var passo = function(fn, ms){ setTimeout(function(){ try { var c = conversa(); if ((c ? c.id : null) !== id0) return fim(); fn(); } catch (e) { fim(); } }, ms); };
    if (!gavetaAberta()) gaveta(true);
    passo(function(){
      var b = null; cadaUm(document, '.conversation-details-wrap~div button', function(x){ if (!b && x.querySelector('.i-ph-chat-circle-dots')) b = x; });
      if (!b) return fim(); b.click();
      passo(function(){
        var via = null; cadaUm(document, BALAO + ' button', function(e, t){ if (!via && /^Mostrar Caixas de Entrada$|^Show Inboxes$/.test(t)) via = e; });
        if (!via) return fim(); via.click();
        passo(function(){
          var alvo = null, nome = String(cx.name || '').trim();
          cadaUm(document, BALAO + ' button', function(e, t){ if (!alvo && t.indexOf(nome) === 0 && !e.querySelector('button') && e.getClientRects().length) alvo = e; });
          if (alvo) alvo.click();
          fim();
        }, 350);
      }, 450);
    }, 350);
  }
  function barraVia(ns){
    var rb = document.querySelector('.conversation-details-wrap .reply-box'), chat = conversa();
    var v = document.querySelector('[data-dd-via]');
    // conversa de Instagram/Facebook (caixa que não é número de envio): sem «Enviar por»
    var daLista = !!chat && ns.some(function(n){ return n.cx.id === chat.inbox_id; });
    if (!rb || !chat || ns.length < 2 || !daLista) { if (v) v.hidden = true; return; }
    var assin = ns.map(function(n){ return n.cx.id + ':' + n.rotulo + ':' + n.cx.name; }).join(',');
    if (v && (v.getAttribute('data-dd-via-assin') !== assin || v.nextElementSibling !== rb)) { v.parentNode.removeChild(v); v = null; }
    if (!v) {
      v = document.createElement('div'); v.setAttribute('data-dd-via', '1'); v.setAttribute('data-dd-via-assin', assin); v.setAttribute('role', 'group'); v.setAttribute('aria-label', 'Enviar por qual número');
      v.appendChild(document.createTextNode('Enviar por:'));
      ns.forEach(function(n){
        var b = document.createElement('button'); b.type = 'button'; b.setAttribute('data-dd-via-tipo', n.tipo); b.setAttribute('data-dd-via-caixa', String(n.cx.id));
        pintarNumero(b, n);
        b.addEventListener('click', function(){ if (b.getAttribute('aria-pressed') === 'true') return; abrirNovaConversa(n.cx); });
        v.appendChild(b);
      });
      rb.parentNode.insertBefore(v, rb);
    }
    v.hidden = false;
    var bs = v.querySelectorAll('button');
    for (var i = 0; i < bs.length; i++) { var on = bs[i].getAttribute('data-dd-via-caixa') === String(chat.inbox_id); if (bs[i].getAttribute('aria-pressed') !== String(on)) bs[i].setAttribute('aria-pressed', String(on)); }
  }
  // as opções da lista «Via» que não enviam (Treinamento, Antigo desligado) ganham marca; o CSS só as esconde para a atendente
  // SÓ dentro do balão da Nova conversa, e refeitas a cada passada (filtros, menus e o resto da tela nunca são tocados)
  function marcarViaOculta(){
    var velhas = document.querySelectorAll('[data-dd-via-oculta]'); for (var v = 0; v < velhas.length; v++) velhas[v].removeAttribute('data-dd-via-oculta');
    var nomes = []; caixas().forEach(function(cx){ var n = String(cx.name || '').trim(); if (n && (NAO_ENVIA.test(n) || SEM_ENVIO.indexOf(cx.id) >= 0)) nomes.push(n); });
    if (!nomes.length) return;
    cadaUm(document, BALAO + ' button', function(e, t){
      for (var i = 0; i < nomes.length; i++) if (t.indexOf(nomes[i]) === 0 && t.length < nomes[i].length + 40) { e.setAttribute('data-dd-via-oculta', '1'); return; }
    });
  }
  // ── MENSAGEM QUE NÃO SAIU: saída (message_type 1), não privada, SEM source_id (a Meta/Kapso devolve um quando entrega), com mais de 60 s. Só LEITURA do estado ──
  // marca o balão (data-dd-nao-saiu); o CSS desenha o «!» vermelho. O toque no «!» abre um balão pequeno; reenviar NÃO envia sozinho: copia o texto e abre a «Nova conversa» no outro número.
  var NAO_SAIU = 'data-dd-nao-saiu', BOLHA = 'data-dd-nao-saiu-bolha', popNaoSaiu = null, popChat = null;
  // «oficial»: o critério «sem source_id» só vale em caixa do canal oficial (Kapso/Whatsapp); a Evolution («Não oficial») nunca devolve source_id e marcaria TODA mensagem.
  // status «failed» (falha de janela de 24 h etc.) vale em qualquer caixa.
  function naoSaiu(m, agoraMs, oficial){
    if (!m || m.message_type !== 1 || m.private === true || m.private === 'true') return false;
    if (m.status === 'failed' || m.status === 3) return true;
    if (!oficial) return false;
    if (m.source_id !== undefined && m.source_id !== null && String(m.source_id) !== '') return false;
    var t = Number(m.created_at); if (!t) return false;
    return agoraMs - t * 1000 > 60000;
  }
  // pelo TIPO do canal (WhatsApp oficial), não pela lista de números de envio: a caixa de CRM_CAIXAS_SEM_ENVIO sai da lista «Enviar por», mas segue sendo canal oficial — e perderia o «!» e o «Reenviar pelo»
  function oficialDaCaixa(chat){
    var cs = caixas();
    for (var i = 0; i < cs.length; i++) if (cs[i].id === chat.inbox_id) return cs[i].channel_type === 'Channel::Whatsapp';
    return false;
  }
  function marcarNaoSaiu(){
    var chat = conversa(), cs = document.querySelectorAll('.message-bubble-container[data-message-id]');
    if (popNaoSaiu && !popNaoSaiu.hidden && (!chat || chat.id !== popChat)) fecharNaoSaiu();
    var porId = {}; if (chat && chat.messages) for (var k = 0; k < chat.messages.length; k++) porId[chat.messages[k].id] = chat.messages[k];
    var agora = Date.now(), oficial = !!chat && oficialDaCaixa(chat);
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i], m = porId[c.getAttribute('data-message-id')], sim = !!chat && naoSaiu(m, agora, oficial), b = null;
      for (var f = c.firstElementChild; f; f = f.nextElementSibling) if (f.hasAttribute(BOLHA)) { b = f; break; }
      if (sim) {
        if (!c.hasAttribute(NAO_SAIU)) c.setAttribute(NAO_SAIU, '1');
        if (!b) {
          b = document.createElement('span'); b.setAttribute(BOLHA, '1'); b.setAttribute('role', 'button'); b.setAttribute('tabindex', '0'); b.setAttribute('aria-label', 'Mensagem não enviada: ver opções');
          c.insertBefore(b, c.firstChild);
        }
        // o ↻ do Chatwoot (título «Refresh») ganha NOME («Tentar de novo») e, quando o motivo se repete (ex.: 130472), uma pergunta antes: tentar de novo dá o mesmo erro e a pessoa já sabe por quê
        var ic = c.querySelector('button .i-lucide-refresh-ccw'), rb = ic && ic.closest ? ic.closest('button') : null;
        if (rb && !rb.hasAttribute('data-dd-tentar')) {
          rb.setAttribute('data-dd-tentar', '1'); rb.setAttribute('title', 'Tentar enviar de novo'); rb.setAttribute('aria-label', 'Tentar enviar de novo');
          rb.addEventListener('click', function(ev){
            try {
              var mot = typeof mfMotivo === 'function' ? mfMotivo(c) : null;
              if (mot && mot.fazer && /mesmo erro/.test(String(mot.fazer[0] || '')) && !window.confirm('Esta mensagem não saiu por um motivo que costuma se repetir (' + String(mot.tecnico || '').split(' · ')[0] + '). Tentar de novo quase sempre dá o mesmo erro; clique no «!» para ver o que fazer. Tentar mesmo assim?')) { ev.preventDefault(); ev.stopPropagation(); if (ev.stopImmediatePropagation) ev.stopImmediatePropagation(); }
            } catch (e) {}
          }, true);
        }
      } else {
        if (c.hasAttribute(NAO_SAIU)) c.removeAttribute(NAO_SAIU);
        if (b && b.parentNode) b.parentNode.removeChild(b);
      }
    }
  }
  function outroNumero(){
    var chat = conversa(), ns = numerosDeEnvio(), outro = null;
    ns.forEach(function(n){ if (chat && n.cx.id !== chat.inbox_id && (!outro || (n.tipo === 'clinica' && outro.tipo !== 'clinica'))) outro = n; });
    return outro;
  }
  function fecharNaoSaiu(){ if (popNaoSaiu) popNaoSaiu.hidden = true; popChat = null; }
  function abrirNaoSaiu(c, x, y){
    var chat = conversa(), id = c.getAttribute('data-message-id'), m = null;
    if (chat && chat.messages) for (var k = 0; k < chat.messages.length; k++) if (String(chat.messages[k].id) === id) m = chat.messages[k];
    var outro = outroNumero(), chatId = chat ? chat.id : null; popChat = chatId;
    if (!popNaoSaiu) { popNaoSaiu = document.createElement('div'); popNaoSaiu.setAttribute('data-dd-nao-saiu-pop', '1'); popNaoSaiu.setAttribute('role', 'dialog'); popNaoSaiu.setAttribute('aria-label', 'Mensagem não enviada'); document.body.appendChild(popNaoSaiu); }
    while (popNaoSaiu.firstChild) popNaoSaiu.removeChild(popNaoSaiu.firstChild);
    var p = document.createElement('div'); p.textContent = 'Esta mensagem não foi enviada.'; popNaoSaiu.appendChild(p);
    // o motivo traduzido (chatwoot-motivo-falha.ts): entra entre o aviso e o botão; se falhar, o menu é o de sempre
    try { var mfb = mfBlocoMenu(c); if (mfb) popNaoSaiu.appendChild(mfb); } catch (e) {}
    if (outro) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = 'Reenviar pelo ' + outro.rotulo;
      b.addEventListener('click', function(){
        // LGPD: o texto e a «Nova conversa» são desta conversa; se a atendente já trocou de conversa, nada é copiado nem aberto
        var atual = conversa();
        if (!atual || atual.id !== chatId || popChat !== chatId) { fecharNaoSaiu(); return; }
        var texto = m && m.content ? String(m.content) : '';
        try { if (texto && navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(texto); } catch (e) {}
        fecharNaoSaiu(); abrirNovaConversa(outro.cx);
      });
      popNaoSaiu.appendChild(b);
      var d = document.createElement('div'); d.textContent = 'O texto é copiado: cole e envie.'; d.style.cssText = 'margin-top:6px;font-size:12px;color:var(--dd-wa-texto2,#54656f)'; popNaoSaiu.appendChild(d);
    }
    var w = window.innerWidth || 360;
    var h = window.innerHeight || 640;
    popNaoSaiu.hidden = false;
    var larg = Math.min(popNaoSaiu.offsetWidth || 260, w - 24), alt = popNaoSaiu.offsetHeight || 150;
    popNaoSaiu.style.left = Math.max(12, Math.min(x, w - larg - 12)) + 'px'; popNaoSaiu.style.top = Math.max(12, Math.min(y + 12, h - alt - 12)) + 'px';
  }
  // delegado e no capture: o alvo do toque é o <span> do «!» (1º filho do contêiner do balão)
  function cliqueNaoSaiu(e){
    try {
      if (!ligado()) return;
      var t = e.target, pop = popNaoSaiu;
      if (pop && !pop.hidden && !(t && t.closest && t.closest('[data-dd-nao-saiu-pop]'))) fecharNaoSaiu();
      var bo = t && t.closest && t.closest('[' + BOLHA + ']'), c = bo && bo.closest && bo.closest('.message-bubble-container'); if (!c) return;
      e.preventDefault(); e.stopPropagation(); abrirNaoSaiu(c, e.clientX, e.clientY);
    } catch (x) {}
  }
  function limparNaoSaiu(){
    var l = document.querySelectorAll('[' + NAO_SAIU + ']'); for (var i = 0; i < l.length; i++) l[i].removeAttribute(NAO_SAIU);
    var bl = document.querySelectorAll('[' + BOLHA + ']'); for (var q = 0; q < bl.length; q++) if (bl[q].parentNode) bl[q].parentNode.removeChild(bl[q]);
    if (popNaoSaiu && popNaoSaiu.parentNode) popNaoSaiu.parentNode.removeChild(popNaoSaiu); popNaoSaiu = null; popChat = null;
  }

  function atualizarNumeros(){
    var ns = numerosDeEnvio();
    if (ns.length >= 2) marcarNumerosNaLista(ns); else limparEtiquetas();
    barraVia(ns);
    marcarViaOculta();
  }
  function tirarMarcasNumero(el){ el.removeAttribute('data-dd-num-orig'); el.removeAttribute('data-dd-num'); el.removeAttribute('data-dd-num-pintado'); }
  // devolve o nome original SÓ se o texto ainda é o que pintamos (se o Vue já reescreveu, o texto dele é o certo e fica)
  function limparEtiquetas(){
    var l = document.querySelectorAll('[data-dd-num-orig]');
    for (var i = 0; i < l.length; i++) {
      var el = l[i];
      if (txt(el) === el.getAttribute('data-dd-num-pintado')) { while (el.firstChild) el.removeChild(el.firstChild); el.appendChild(document.createTextNode(el.getAttribute('data-dd-num-orig'))); }
      tirarMarcasNumero(el);
    }
  }
  function limparNumeros(){
    limparEtiquetas();
    var v = document.querySelectorAll('[data-dd-via]'); for (var i = 0; i < v.length; i++) if (v[i].parentNode) v[i].parentNode.removeChild(v[i]);
    var o = document.querySelectorAll('[data-dd-via-oculta]'); for (var k = 0; k < o.length; k++) o[k].removeAttribute('data-dd-via-oculta');
  }

  // ── CRM ENXUTO: nota privada que abre e fecha, e a aba «Tarefas» (Dashboard App) como JANELA por cima da conversa ──────────────────────────────────
  // Só atributos e 2 nós nossos no <body> (o fundo e o ✕, fora da árvore do Vue). Nada é gravado. O desenho é todo CSS (CSS_MODO_WHATSAPP).
  var NOTA = '.right-bubble[class~="bg-n-solid-amber"]', ABERTA_NOTA = 'data-dd-nota-aberta';
  var PAINEL_APP = '.conversation-details-wrap>.dashboard-app--container', ABA_MENSAGENS = '.conversation-details-wrap>div.border-b.h-10 li:first-child a', ABA_OUTRA = '.conversation-details-wrap>div.border-b.h-10 li:not(:first-child) a';
  var modalFoi = false;
  // a nota vira um «botão» para o teclado: Tab chega nela, Enter/Espaço abre e fecha; aria-expanded diz o estado
  function marcarNotas(){
    var l = document.querySelectorAll(NOTA);
    for (var i = 0; i < l.length; i++) {
      var n = l[i], a = n.hasAttribute(ABERTA_NOTA) ? 'true' : 'false';
      if (n.getAttribute('role') !== 'button') n.setAttribute('role', 'button');
      if (n.getAttribute('tabindex') !== '0') n.setAttribute('tabindex', '0');
      if (n.getAttribute('aria-expanded') !== a) n.setAttribute('aria-expanded', a);
    }
  }
  function alternarNota(n){
    var abrir = !n.hasAttribute(ABERTA_NOTA);
    if (abrir) n.setAttribute(ABERTA_NOTA, '1'); else n.removeAttribute(ABERTA_NOTA);
    n.setAttribute('aria-expanded', abrir ? 'true' : 'false');
  }
  // a faixa roxa do selo da Sofia (e avisos do Chatwoot) entram ANTES do cabeçalho e o empurram para baixo: o botão «Tarefas» (position:absolute) acompanha a linha do nome pelo topo REAL do cabeçalho
  function marcarTopoCabecalho(){
    var w = document.querySelector('.conversation-details-wrap'); if (!w) return;
    var cab = null;
    for (var c = w.firstElementChild; c; c = c.nextElementSibling) { if (c.querySelector && c.querySelector('.actions--container') && !c.hasAttribute('data-dd-sofia-barra') && !c.hasAttribute('data-dd-pausar')) { cab = c; break; } }
    var v = (cab ? cab.offsetTop : 0) + 'px';
    if (w.style.getPropertyValue('--dd-wa-cab-topo') !== v) w.style.setProperty('--dd-wa-cab-topo', v);
  }
  // o Chatwoot esconde o painel com v-show (display:none) e não o tira da tela: «aberto» = tem algum painel de Dashboard App À VISTA (qualquer um, se houver mais de um)
  function modalAberto(){
    var l = document.querySelectorAll(PAINEL_APP);
    for (var i = 0; i < l.length; i++) if (l[i].getClientRects().length > 0) return true;
    return false;
  }
  // fechar = clicar na aba «Mensagens» (escondida pelo CSS): é o jeito do próprio Chatwoot trocar o painel de volta para a conversa
  function fecharModal(){ var a = document.querySelector(ABA_MENSAGENS); if (a) a.click(); }
  function atualizarModal(){
    var f = document.getElementById('dd-modal-fundo'), x = document.getElementById('dd-modal-x');
    if (!modalAberto() || !ligado()) {
      if (f && f.parentNode) f.parentNode.removeChild(f);
      if (x && x.parentNode) { var tinha = document.activeElement === x; x.parentNode.removeChild(x); if (tinha) { var volta = document.querySelector(ABA_OUTRA); if (volta && volta.focus) volta.focus(); } }
      modalFoi = false; return;
    }
    if (!f) { f = document.createElement('div'); f.id = 'dd-modal-fundo'; f.setAttribute('aria-hidden', 'true'); document.body.appendChild(f); }
    if (!x) {
      x = document.createElement('button'); x.id = 'dd-modal-x'; x.type = 'button'; x.setAttribute('aria-label', 'Fechar as tarefas (Esc)'); x.title = 'Fechar (Esc)'; x.textContent = '✕';
      document.body.appendChild(x);
    }
    if (!modalFoi) { modalFoi = true; if (x.focus) x.focus(); } // o teclado já cai no ✕: Esc e Enter fecham
  }
  // o Esc dentro da página das tarefas (o iframe) não chega aqui: a página avisa (postMessage) e só vale se vier do iframe DO PRÓPRIO painel aberto
  function avisoDoPainel(e){
    try {
      var d = e && e.data; if (!ligado() || !d || d.event !== 'dd:fechar-janela') return;
      var l = document.querySelectorAll(PAINEL_APP + ' iframe');
      for (var i = 0; i < l.length; i++) if (l[i].contentWindow === e.source && modalAberto()) { fecharModal(); return; }
    } catch (x) {}
  }
  function cliqueEnxuto(e){
    try {
      if (!ligado()) return;
      cliqueAparencia(); // o menu do perfil (a chave «Aparência») é desenhado depois do clique no avatar
      var t = e.target; if (!t || !t.closest) return;
      abrirModeloDaPilula(t);
      if (visualWap()) {
        var tratado = false;
        try { tratado = gravarAudioDoEnviar(e, t); } catch (x) {}
        if (!tratado) try { tratado = abrirContatoDoCelular(e, t); } catch (x) {}
        // «Enviar por» no celular: são RÁDIOS (○ / ●, aperfeiçoar). Tocar no número atual não faz nada e tocar em outro segue o clique do próprio botão: o desvio da pílula ⇄ antiga saiu
        if (tratado) return;
      }
      if (t.id === 'dd-modal-fundo' || t.closest('#dd-modal-x')) { fecharModal(); return; }
      if (etapaAberta() && !t.closest('[data-dd-wa-etapa]')) fecharEtapa(false); // clique fora fecha o menu da etapa
      var n = t.closest(NOTA);
      if (n) {
        if (t.closest('a,button')) return; // link e botão dentro da nota seguem o caminho deles
        var sel = window.getSelection ? String(window.getSelection()) : ''; if (sel) return; // arrastar para copiar o texto não abre nem fecha
        if (visualWap()) {
          // aparência «WhatsApp Web»: a nota abre o modal (a linha que abre e fecha fica para o modo sem ela). Clique em foto, vídeo, áudio ou campo da nota é da MÍDIA (galeria): não abre o modal junto
          if (!ntClique(t)) return;
          if (ntAbrir(n)) return;
        }
        alternarNota(n); return;
      }
      if (t.closest('.conversation-details-wrap>div.border-b.h-10 li a')) { setTimeout(atualizarModal, 80); setTimeout(atualizarModal, 400); }
    } catch (x) {}
  }
  function tecladoEnxuto(e){
    try {
      if (!ligado() || e.isComposing) return;
      if (midiaTeclado(e)) return; // visor e galeria da aparência «WhatsApp Web»
      if (pesquisaTeclado(e)) return; // o Esc dentro da pesquisa da aparência «WhatsApp Web»; fora dela o Esc segue para o resto
      if (e.key === 'Escape' && popNaoSaiu && !popNaoSaiu.hidden) { e.preventDefault(); e.stopImmediatePropagation(); fecharNaoSaiu(); return; }
      if ((e.key === 'Enter' || e.key === ' ') && !e.ctrlKey && !e.altKey && !e.metaKey && e.target && e.target.hasAttribute && e.target.hasAttribute(BOLHA)) { var bc = e.target.closest('.message-bubble-container'), br = e.target.getBoundingClientRect(); if (bc) { e.preventDefault(); e.stopImmediatePropagation(); abrirNaoSaiu(bc, br.left, br.top); return; } }
      if (e.key === 'Escape' && etapaAberta()) { e.preventDefault(); e.stopImmediatePropagation(); fecharEtapa(true); return; }
      if (e.key === 'Escape' && modalAberto()) { e.preventDefault(); e.stopImmediatePropagation(); fecharModal(); return; }
      if ((e.key === 'Enter' || e.key === ' ') && !e.ctrlKey && !e.altKey && !e.metaKey && e.target && e.target.matches && e.target.matches(NOTA)) { e.preventDefault(); e.stopImmediatePropagation(); if (!(visualWap() && ntAbrir(e.target))) alternarNota(e.target); }
    } catch (x) {}
  }
  function limparEnxuto(){
    var ab = document.querySelectorAll('[' + ABERTA_NOTA + ']'); for (var i = 0; i < ab.length; i++) ab[i].removeAttribute(ABERTA_NOTA);
    var ns = document.querySelectorAll(NOTA); for (var k = 0; k < ns.length; k++) { ns[k].removeAttribute('role'); ns[k].removeAttribute('tabindex'); ns[k].removeAttribute('aria-expanded'); }
    var w = document.querySelector('.conversation-details-wrap'); if (w) w.style.removeProperty('--dd-wa-cab-topo');
    var au = document.querySelectorAll('[' + AUTO_MARCA + ']'); for (var q = 0; q < au.length; q++) au[q].removeAttribute(AUTO_MARCA);
    var h = document.documentElement; h.removeAttribute(REG);
    if (h.style && h.style.removeProperty) { h.style.removeProperty('--dd-wa-ferr-topo'); h.style.removeProperty('--dd-wa-ferr-dir'); h.style.removeProperty('--dd-wa-desf-baixo'); }
    if (btnReg) btnReg.hidden = true; if (btnResp) btnResp.hidden = true;
    if (areaObs) { try { areaObs.disconnect(); } catch (e) {} obsArea = null; }
    if (etapaRaiz) { fecharEtapa(false); etapaRaiz.hidden = true; }
    document.documentElement.removeAttribute('data-dd-wa-etapa-cel'); document.documentElement.removeAttribute('data-dd-wa-cab-linha'); document.documentElement.removeAttribute('data-dd-wa-cab-compacto'); document.documentElement.removeAttribute('data-dd-wa-cab-estreito'); reservarCabecalho();
    esconderDesfazer(); if (avisoNo) avisoNo.hidden = true;
    var ch = document.querySelector('[' + CONSULTA + ']'); if (ch && ch.parentNode) ch.parentNode.removeChild(ch);
    var ps = document.querySelector('[' + PASSO + ']'); if (ps && ps.parentNode) ps.parentNode.removeChild(ps);
    var po = document.querySelectorAll('[data-dd-passo-on]'); for (var z = 0; z < po.length; z++) po[z].removeAttribute('data-dd-passo-on');
    var es = document.querySelectorAll('[data-dd-esp]'); for (var y = 0; y < es.length; y++) { es[y].removeAttribute('data-dd-esp'); es[y].removeAttribute('data-dd-cor'); }
    atualizarModal();
  }

  // ── CRM ENXUTO (2): registros automáticos escondidos (o 🕘 os mostra) e a posição das 3 ferramentas redondas ─────────────────────────────────────
  // «Automático» é o que o SISTEMA escreve (lista de prefixos e regras em chatwoot-crm-enxuto-logica.ts, uma só e testada): só ganha o atributo «data-dd-auto»; o CSS esconde. Nota escrita por gente,
  // «Transcrição do áudio» e a linha «Atribuído a…» ficam sempre. O 🕘 lembra a escolha neste navegador (localStorage); nada é apagado nem gravado no Chatwoot.
  var REG = 'data-dd-wa-reg', REG_CHAVE = 'dd:wa-registros', AUTO_MARCA = 'data-dd-auto', btnReg = null, regMem = null, obsArea = null, areaObs = null;
  function registrosAbertos(){
    if (regMem !== null) return regMem;
    try { regMem = localStorage.getItem(REG_CHAVE) === '1'; } catch (e) { regMem = false; }
    return regMem;
  }
  // a mensagem que o estado do Chatwoot não conhece (acabou de chegar): lê o balão
  function registroDoDom(c){
    var at = c.querySelector('[data-bubble-name="activity"]');
    if (at) return LOGICA.registroAutomatico({ message_type: 2, content: at.getAttribute('content') || txt(at) });
    var n = c.querySelector(NOTA);
    if (n) return LOGICA.registroAutomatico({ message_type: 1, private: true, content: n.textContent });
    return false;
  }
  function marcarRegistros(){
    var chat = conversa(), cs = document.querySelectorAll('.message-bubble-container[data-message-id]');
    var porId = {}; if (chat && chat.messages) for (var k = 0; k < chat.messages.length; k++) porId[chat.messages[k].id] = chat.messages[k];
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i], m = porId[c.getAttribute('data-message-id')], auto = false;
      try { auto = m ? LOGICA.registroAutomatico(m) : registroDoDom(c); } catch (e) {}
      if (auto) { if (!c.hasAttribute(AUTO_MARCA)) c.setAttribute(AUTO_MARCA, '1'); }
      else if (c.hasAttribute(AUTO_MARCA)) c.removeAttribute(AUTO_MARCA);
    }
  }
  function criarRegistros(){
    var b = document.createElement('button'); b.type = 'button'; b.hidden = true; b.textContent = '🕘';
    b.setAttribute('data-dd-wa-reg-btn', '1');
    b.addEventListener('click', function(){ try { alternarRegistros(); } catch (e) {} });
    document.body.appendChild(b); return b;
  }
  function alternarRegistros(){
    regMem = !registrosAbertos();
    try { localStorage.setItem(REG_CHAVE, regMem ? '1' : '0'); } catch (e) {}
    atualizarRegistros();
  }
  function atualizarRegistros(){
    var html = document.documentElement, on = registrosAbertos();
    if (on && html.getAttribute(REG) !== '1') html.setAttribute(REG, '1'); else if (!on && html.hasAttribute(REG)) html.removeAttribute(REG);
    if (!btnReg) return;
    var dica = on ? 'Esconder os registros automáticos (agenda, régua, robôs)' : 'Mostrar os registros automáticos (agenda, régua, robôs)';
    if (btnReg.getAttribute('aria-label') !== dica) { btnReg.setAttribute('aria-label', dica); btnReg.setAttribute('title', dica); }
    var p = on ? 'true' : 'false'; if (btnReg.getAttribute('aria-pressed') !== p) btnReg.setAttribute('aria-pressed', p);
  }
  // o canto de cima da área das mensagens: o JS só MEDE e grava duas variáveis no <html>; o CSS põe o ⤢ e o 🕘 embaixo do perfil (nativo, que já mora na área). Um ResizeObserver
  // refaz a medida na hora (a faixa da Sofia aparecendo empurra a área para baixo), sem esperar o relógio de 1 s
  function posicionarFerramentas(){
    var html = document.documentElement, area = document.querySelector('.conversation-details-wrap>div.h-full.min-h-0'), chat = conversa();
    var r = area && area.getBoundingClientRect(), ok = !!(r && r.width > 0 && r.height > 0 && chat);
    if (!btnReg) btnReg = criarRegistros();
    btnReg.hidden = !ok;
    atualizarRegistros();
    if (!ok || !html.style || !html.style.setProperty) return;
    var topo = Math.round(r.top) + 8 + 'px', dir = Math.max(0, Math.round((window.innerWidth || 0) - r.right)) + 8 + 'px';
    if (html.style.getPropertyValue('--dd-wa-ferr-topo') !== topo) html.style.setProperty('--dd-wa-ferr-topo', topo);
    if (html.style.getPropertyValue('--dd-wa-ferr-dir') !== dir) html.style.setProperty('--dd-wa-ferr-dir', dir);
    if (typeof ResizeObserver === 'function' && area !== obsArea) {
      try {
        if (!areaObs) areaObs = new ResizeObserver(function(){ try { posicionarFerramentas(); } catch (e) {} });
        if (obsArea) areaObs.unobserve(obsArea);
        areaObs.observe(area); obsArea = area;
      } catch (e) {}
    }
  }

  // ── ETAPA: um botão só, à esquerda do «Tarefas»; grava no Chatwoot com a sessão da PRÓPRIA pessoa e sempre oferece DESFAZER por 8 s ──────────────────────────────────────────────────
  // As únicas escritas deste bloco: POST conversations/ID/custom_attributes (o Chatwoot TROCA o objeto inteiro, por isso lê a conversa de novo, junta e manda tudo) — na etapa, no motivo da perda e no «Não veio».
  // Nunca envia mensagem, nunca resolve nem atribui a conversa. Lê a etapa de custom_attributes.etapa; os motivos, das opções do atributo motivo_nao_agendamento no próprio CRM (nada inventado).
  // as 11 etapas do molde (chatwoot-etapas-molde.ts, a ÚNICA fonte; «grava» é o valor exato de custom_attributes.etapa), em 4 grupos. o marcador abaixo vira o JSON dessa lista
  var ETAPA_GRUPOS = __ETAPAS__;
  var ETAPAS = [];
  ETAPA_GRUPOS.forEach(function(g){ g.itens.forEach(function(x){ ETAPAS.push(x); }); });
  function nomeDaEtapa(v){ for (var i = 0; i < ETAPAS.length; i++) if (ETAPAS[i].grava === v) return ETAPAS[i].rot; return v; }
  // o 2º grupo do menu: o funil TRATAMENTO (etapa_tratamento). Escolher uma grava funil = Tratamento + etapa_tratamento (o efeito do funilMoverHandler); nunca cria valor em «etapa»
  var TRAT_GRUPO = __ETAPAS_TRAT__;
  function nomeDoTrat(v){ for (var i = 0; i < TRAT_GRUPO.itens.length; i++) if (TRAT_GRUPO.itens[i].grava === v) return TRAT_GRUPO.itens[i].rot; return v; }
  var etapaRaiz = null, etapaPend = null, saiDoTrat = false, etapaVista = 'menu', etapaChat = null, salvando = false, defsCw = null, defsEm = 0, defsPend = null, defsErro = false, sobre = {};
  var desfBarra = null, desfTempo = null, desfFn = null, avisoNo = null, avisoTempo = null;

  function sessaoCw(){
    var m = document.cookie && document.cookie.match(/(?:^|; )cw_d_session_info=([^;]*)/); if (!m) return null;
    try { var j = JSON.parse(decodeURIComponent(m[1])); return j['access-token'] && j.client && j.uid ? { token: j['access-token'], client: j.client, uid: j.uid } : null; } catch (e) { return null; }
  }
  // a API do próprio Chatwoot, no mesmo endereço da tela e com a sessão da pessoa (os mesmos cabeçalhos que a tela dele manda)
  function cwApi(metodo, caminho, corpo){
    var s = sessaoCw(), c = contaDaUrl();
    if (!s || c === null || typeof fetch !== 'function') return Promise.reject(new Error('sem-sessao'));
    var h = { 'access-token': s.token, client: s.client, uid: s.uid, Accept: 'application/json' };
    if (corpo) h['Content-Type'] = 'application/json';
    return fetch('/api/v1/accounts/' + c + '/' + caminho, { method: metodo, headers: h, body: corpo ? JSON.stringify(corpo) : undefined, credentials: 'same-origin' })
      .then(function(r){ if (!r.ok) { var e = new Error('http ' + r.status); e.status = r.status; throw e; } return r.status === 204 ? null : r.json(); });
  }
  // as definições dos atributos da conta (opções de etapa e de motivo): uma leitura a cada 10 min, no máximo
  function carregarDefs(){
    if (defsCw && Date.now() - defsEm < 600000) return Promise.resolve(defsCw);
    if (defsPend) return defsPend;
    defsErro = false;
    defsPend = cwApi('GET', 'custom_attribute_definitions?attribute_model=0').then(function(l){
      var m = {}; (Array.isArray(l) ? l : []).forEach(function(d){ if (d && d.attribute_key) m[d.attribute_key] = d; });
      defsCw = m; defsEm = Date.now(); defsPend = null; return m;
    }, function(e){ defsPend = null; defsErro = true; throw e; });
    return defsPend;
  }
  function opcoesDe(chave){ var d = defsCw && defsCw[chave], l = d && d.attribute_values; return Array.isArray(l) ? l : null; }

  // o que o CRM ainda não devolveu (acabamos de gravar) vale por 15 s; depois manda o do Chatwoot
  function marcarSobre(id, attrs){ var o = sobre[id] && Date.now() < sobre[id].ate ? sobre[id].attrs : {}; for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) o[k] = attrs[k] === undefined ? '' : attrs[k]; sobre[id] = { ate: Date.now() + 15000, attrs: o }; }
  function chatComSobre(chat){
    var o = chat && sobre[chat.id]; if (!o || Date.now() >= o.ate) return chat;
    var at = {}, a = chat.custom_attributes || {}, k; for (k in a) if (Object.prototype.hasOwnProperty.call(a, k)) at[k] = a[k];
    for (k in o.attrs) if (Object.prototype.hasOwnProperty.call(o.attrs, k)) at[k] = o.attrs[k];
    var c = {}; for (k in chat) if (Object.prototype.hasOwnProperty.call(chat, k)) c[k] = chat[k];
    c.custom_attributes = at; return c;
  }
  function etapaAtual(chat){ var c = chatComSobre(chat); return String((c && c.custom_attributes && c.custom_attributes.etapa) || ''); }
  // do Tratamento = a MESMA regra da régua, da Sofia e do /funil (funilDaConversa): funil = Tratamento OU etapa_tratamento preenchida. Etapa vazia no Tratamento vale a 1ª («Entrada»), como o /funil
  function emTratamento(chat){
    var c = chatComSobre(chat), a = (c && c.custom_attributes) || {};
    return String(a.funil || '').trim().toLowerCase() === 'tratamento' || !!String(a.etapa_tratamento || '').trim();
  }
  function etapaDoTrat(chat){ var c = chatComSobre(chat), a = (c && c.custom_attributes) || {}; return String(a.etapa_tratamento || '').trim() || TRAT_GRUPO.itens[0].grava; }
  function nomeLogado(){ var s = loja(), u = s && s.getters && s.getters.getCurrentUser; return u && u.name ? String(u.name).trim() : ''; }

  function mostrarAviso(texto){
    if (!avisoNo) {
      avisoNo = document.createElement('div'); avisoNo.setAttribute('data-dd-wa-aviso', '1'); avisoNo.setAttribute('role', 'status'); avisoNo.setAttribute('aria-live', 'polite'); avisoNo.hidden = true;
      document.body.appendChild(avisoNo);
    }
    avisoNo.textContent = texto; avisoNo.hidden = false;
    if (typeof setTimeout === 'function') { if (avisoTempo && typeof clearTimeout === 'function') clearTimeout(avisoTempo); avisoTempo = setTimeout(function(){ if (avisoNo) avisoNo.hidden = true; }, 5000); }
  }
  // celular: a barra fica logo acima da caixa de resposta (40 px acima do topo dela, o que livra o «Enviar por»); a caixa cresce e encolhe, então o JS mede de novo a cada volta
  function posicionarDesfazer(){
    var h = document.documentElement; if (!h.style || !h.style.setProperty) return;
    var cx = document.querySelector('.reply-box'); if (!cx || !cx.getBoundingClientRect) return;
    var r = cx.getBoundingClientRect(); if (!r || !r.height) return;
    var v = Math.max(16, Math.round((window.innerHeight || 0) - r.top + 40)) + 'px';
    if (h.style.getPropertyValue('--dd-wa-desf-baixo') !== v) h.style.setProperty('--dd-wa-desf-baixo', v);
  }
  function esconderDesfazer(){
    if (desfBarra) desfBarra.hidden = true;
    if (desfTempo && typeof clearTimeout === 'function') clearTimeout(desfTempo);
    desfTempo = null; desfFn = null;
  }
  // «Etapa: Agendado · Desfazer»: 8 s com uma barrinha que anda (sem animar para quem pede menos movimento); Desfazer volta o valor de antes pela API
  function mostrarDesfazer(rotulo, valor, volta){
    if (!desfBarra) {
      var d = document.createElement('div'); d.setAttribute('data-dd-wa-desfazer', '1'); d.setAttribute('role', 'status'); d.setAttribute('aria-live', 'polite'); d.hidden = true;
      var t = document.createElement('span'); t.className = 't';
      var b = document.createElement('button'); b.type = 'button'; b.textContent = 'Desfazer';
      var br = document.createElement('span'); br.className = 'barra'; br.setAttribute('aria-hidden', 'true');
      b.addEventListener('click', function(){ var f = desfFn; esconderDesfazer(); if (f) f(); });
      d.appendChild(t); d.appendChild(b); d.appendChild(br);
      document.body.appendChild(d); desfBarra = d;
    }
    var tx = desfBarra.firstChild; while (tx.firstChild) tx.removeChild(tx.firstChild);
    tx.appendChild(document.createTextNode(rotulo + ' ')); var st = document.createElement('strong'); st.textContent = valor; tx.appendChild(st);
    desfFn = volta; desfBarra.hidden = false; posicionarDesfazer();
    var barra = desfBarra.lastChild, reduz = false;
    try { reduz = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) {}
    if (barra.style) { barra.style.transition = 'none'; barra.style.width = '100%'; if (!reduz) { void barra.offsetWidth; barra.style.transition = 'width 8s linear'; barra.style.width = '0'; } }
    if (typeof setTimeout === 'function') { if (desfTempo && typeof clearTimeout === 'function') clearTimeout(desfTempo); desfTempo = setTimeout(esconderDesfazer, 8000); }
  }
  function copiaAtributos(c){ var o = {}, a = (c && c.custom_attributes) || {}; for (var k in a) if (Object.prototype.hasOwnProperty.call(a, k)) o[k] = a[k]; return o; }
  function porQueFalhou(e){ return e && (e.status === 401 || e.status === 403) ? 'Você não tem permissão para mudar isso.' : 'Não consegui gravar agora. Nada foi mudado: tente de novo.'; }
  // lê a conversa de novo (o Chatwoot TROCA o objeto inteiro), muda só as chaves pedidas e grava; devolve o que valia antes para o Desfazer
  function gravarAtributos(chat, mudancas, rotulo, valor){
    if (salvando || !chat) return Promise.resolve(false);
    var id = chat.id; salvando = true; atualizarEtapa();
    return cwApi('GET', 'conversations/' + id).then(function(c){
      var atual = copiaAtributos(c), novo = copiaAtributos(c), antes = {}, k;
      for (k in mudancas) if (Object.prototype.hasOwnProperty.call(mudancas, k)) { antes[k] = Object.prototype.hasOwnProperty.call(atual, k) ? atual[k] : undefined; novo[k] = mudancas[k]; }
      return cwApi('POST', 'conversations/' + id + '/custom_attributes', { custom_attributes: novo }).then(function(){
        salvando = false;
        try { marcarSobre(id, mudancas); atualizarEtapa(); mostrarDesfazer(rotulo, valor, function(){ desfazerAtributos(id, antes); }); } catch (e) {}
        return true;
      });
    }).then(function(ok){ return ok; }, function(e){ salvando = false; try { atualizarEtapa(); mostrarAviso(porQueFalhou(e)); } catch (x) {} return false; });
  }
  function desfazerAtributos(id, antes){
    return cwApi('GET', 'conversations/' + id).then(function(c){
      var novo = copiaAtributos(c), k;
      for (k in antes) if (Object.prototype.hasOwnProperty.call(antes, k)) { if (antes[k] === undefined) delete novo[k]; else novo[k] = antes[k]; }
      return cwApi('POST', 'conversations/' + id + '/custom_attributes', { custom_attributes: novo });
    }).then(function(){ try { marcarSobre(id, antes); atualizarEtapa(); mostrarAviso('Desfeito.'); } catch (e) {} }, function(){ try { mostrarAviso('Não consegui desfazer agora. Escolha a etapa de novo pelo botão «Etapa».'); } catch (x) {} });
  }

  function etapaAberta(){ var m = etapaRaiz && etapaRaiz.lastChild; return !!(m && !m.hidden); }
  function fecharEtapa(foco){
    if (!etapaRaiz) return;
    var m = etapaRaiz.lastChild, ab = etapaRaiz.firstChild; if (m) m.hidden = true;
    if (ab) { ab.setAttribute('aria-expanded', 'false'); if (foco && ab.focus) ab.focus(); }
    etapaVista = 'menu'; etapaPend = null; saiDoTrat = false;
  }
  function item(rotulo, dica, ic){
    var b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'menuitem');
    if (ic) { var i = document.createElement('span'); i.className = 'dd-etp-ic'; i.setAttribute('aria-hidden', 'true'); i.textContent = ic; b.appendChild(i); }
    var t = document.createElement('span'); t.appendChild(document.createTextNode(rotulo));
    if (dica) { var sm = document.createElement('small'); sm.textContent = dica; t.appendChild(sm); }
    b.appendChild(t); return b;
  }
  function titulo(texto, agora){
    var d = document.createElement('div'); d.className = 'tit'; d.textContent = texto;
    if (agora) { var a = document.createElement('span'); a.className = 'dd-etp-agora'; a.textContent = agora; d.appendChild(a); }
    return d;
  }
  function desenharMenu(){
    var m = etapaRaiz && etapaRaiz.lastChild; if (!m) return;
    while (m.firstChild) m.removeChild(m.firstChild);
    var chat = conversa(), atual = chat ? etapaAtual(chat) : '', trat = !!(chat && emTratamento(chat)), atualTrat = trat ? etapaDoTrat(chat) : '';
    if (etapaVista === 'confirma' && etapaPend) {
      m.appendChild(titulo('Mover para «' + etapaPend.rot + '»?'));
      var av = document.createElement('div'); av.className = 'tit'; av.textContent = etapaPend.comercial ? 'Esta conversa está no funil Tratamento. Ela volta para o funil Comercial.' : 'O CRM pode mandar uma mensagem ao paciente quando ele entra nesta etapa. Depois de enviada, o Desfazer não recolhe a mensagem.'; m.appendChild(av);
      var sim = item('Sim, mover', '', ''); sim.setAttribute('data-confirma', '1');
      sim.addEventListener('click', function(){
        var x = etapaPend, ch = conversa(); etapaPend = null; // relê a conversa: o objeto do Chatwoot é trocado por inteiro e a etapa pode ter mudado com o menu aberto
        if (!x || !ch || ch.id !== etapaChat) { fecharEtapa(false); return; }
        if (x.comercial) { saiDoTrat = true; etapaVista = 'menu'; escolherEtapa(x.comercial); return; }
        fecharEtapa(true); gravarTrat(ch, x);
      }); m.appendChild(sim);
      var nao = item('← Voltar', '', ''); nao.className = 'voltar'; nao.addEventListener('click', function(){ etapaPend = null; etapaVista = 'menu'; desenharMenu(); }); m.appendChild(nao);
      return;
    }
    if (etapaVista === 'motivo') {
      var lista = opcoesDe('motivo_nao_agendamento'), at = chat && chat.custom_attributes ? chat.custom_attributes.motivo_nao_agendamento : '';
      var semLista = !lista && (defsErro || !!defsCw); // leu as definições e o atributo não existe, ou não conseguiu ler: não fica «carregando» para sempre
      m.appendChild(titulo(lista ? 'Qual o motivo de ter perdido?' : semLista ? 'Não achei a lista de motivos.' : 'Carregando os motivos…'));
      if (lista) lista.forEach(function(op){
        var b = item(String(op), '', ''); b.setAttribute('data-motivo', String(op)); if (String(op) === String(at || '')) b.setAttribute('data-on', '1');
        b.addEventListener('click', function(){ confirmarPerdido(String(op)); }); m.appendChild(b);
      });
      else if (semLista) { var e1 = document.createElement('div'); e1.className = 'tit'; e1.textContent = 'Use o botão «Perdido: …» na ficha do contato.'; m.appendChild(e1); }
      var v = item('← Voltar', '', ''); v.className = 'voltar'; v.addEventListener('click', function(){ etapaVista = 'menu'; saiDoTrat = false; desenharMenu(); }); m.appendChild(v);
      return;
    }
    m.appendChild(titulo('Mudar a etapa', trat ? 'agora: ' + nomeDoTrat(atualTrat) : atual ? 'agora: ' + nomeDaEtapa(atual) : ''));
    var validas = opcoesDe('etapa'); // com as opções do CRM na mão, só aparece o que existe nele; sem elas (falha ao ler), aparecem todas
    ETAPA_GRUPOS.forEach(function(g){
      var vis = g.itens.filter(function(x){ return !(validas && validas.indexOf(x.grava) < 0); });
      if (!vis.length) return; // grupo sem nenhuma etapa que o CRM tenha: nem o título aparece
      var h = document.createElement('div'); h.className = 'dd-etp-grupo'; h.textContent = g.tit; m.appendChild(h);
      vis.forEach(function(x){
        var b = item(x.rot, x.dica, x.ic); b.setAttribute('data-grava', x.grava); b.setAttribute('data-ico', x.ico);
        // o ✓ da etapa atual fica ANTES do texto no HTML (o CSS o põe à direita) para o texto seguir sendo o último filho do botão
        var ok = document.createElement('span'); ok.className = 'dd-etp-ok'; ok.setAttribute('aria-hidden', 'true'); b.insertBefore(ok, b.lastChild);
        if (!trat && atual === x.grava) b.setAttribute('data-on', '1');
        if (salvando) b.disabled = true;
        b.addEventListener('click', function(){ escolherEtapa(x.grava); }); m.appendChild(b);
      });
    });
    // TRATAMENTO: só com as opções de etapa_tratamento lidas do CRM (conta sem o atributo não vê o grupo; ainda não leu = não mostra, o menu se refaz quando as definições chegam)
    var vt = opcoesDe('etapa_tratamento');
    var visT = vt ? TRAT_GRUPO.itens.filter(function(x){ return vt.indexOf(x.grava) >= 0; }) : [];
    if (visT.length) {
      var ht = document.createElement('div'); ht.className = 'dd-etp-grupo'; ht.textContent = TRAT_GRUPO.tit; m.appendChild(ht);
      visT.forEach(function(x){
        var b = item(x.rot, x.dica, x.ic); b.setAttribute('data-grava', x.grava); b.setAttribute('data-ico', x.ico); b.setAttribute('data-funil', 'tratamento');
        var ok = document.createElement('span'); ok.className = 'dd-etp-ok'; ok.setAttribute('aria-hidden', 'true'); b.insertBefore(ok, b.lastChild);
        if (trat && atualTrat === x.grava) b.setAttribute('data-on', '1');
        if (salvando) b.disabled = true;
        b.addEventListener('click', function(){ escolherTrat(x); }); m.appendChild(b);
      });
    }
  }
  function abrirEtapa(){
    var chat = conversa(); if (!chat || !etapaRaiz || salvando) return;
    etapaChat = chat.id; etapaVista = 'menu'; desenharMenu();
    etapaRaiz.lastChild.hidden = false; etapaRaiz.firstChild.setAttribute('aria-expanded', 'true');
    carregarDefs().then(function(){ if (etapaAberta() && etapaVista === 'menu') desenharMenu(); }, function(){});
    var p = etapaRaiz.lastChild.querySelector('button'); if (p && p.focus) p.focus();
  }
  function escolherEtapa(valor){
    var chat = conversa(); if (!chat || chat.id !== etapaChat) { fecharEtapa(false); return; }
    // conversa do Tratamento escolhendo etapa COMERCIAL: sem isto o clique não mudaria nada na tela (o botão segue dizendo a etapa do tratamento). Pergunta, e a conversa volta ao funil Comercial
    if (emTratamento(chat) && !saiDoTrat) { etapaPend = { rot: nomeDaEtapa(valor), comercial: valor }; etapaVista = 'confirma'; desenharMenu(); return; }
    if (valor === 'Perdido') {
      // a perda pergunta SÓ o motivo (obrigatório no CRM), com as opções que o próprio CRM tem
      etapaVista = 'motivo'; desenharMenu();
      carregarDefs().then(function(){ if (etapaAberta() && etapaVista === 'motivo') desenharMenu(); }, function(){ if (etapaAberta() && etapaVista === 'motivo') desenharMenu(); });
      return;
    }
    var saiu = saiDoTrat; fecharEtapa(true);
    gravarAtributos(chat, Object.assign({ etapa: valor }, saiu ? mudancasDeSaida() : {}), 'Etapa:', nomeDaEtapa(valor)); // o 4º argumento é só o texto da barra «Desfazer» (o nome que a pessoa lê); o que se grava é o valor
  }
  // sair do Tratamento: o funil volta a «Comercial» (a grafia que o CRM tem na lista; sem ela, o atributo sai) e a etapa_tratamento sai (undefined = a chave some, e o Desfazer devolve os dois)
  function mudancasDeSaida(){
    var fl = opcoesDe('funil'), fv, i; if (fl) for (i = 0; i < fl.length; i++) if (String(fl[i]).toLowerCase() === 'comercial') fv = String(fl[i]);
    return { funil: fv, etapa_tratamento: undefined };
  }
  // grava funil = Tratamento + etapa_tratamento (o que o funilMoverHandler grava) e deixa a MESMA nota interna do /funil («📋 Etapa do tratamento: de → para (por …) — pelo funil»: o prefixo é o que o histórico lê)
  function escolherTrat(x){
    var chat = conversa(); if (!chat || chat.id !== etapaChat) { fecharEtapa(false); return; }
    if (x.confirma && !(emTratamento(chat) && etapaDoTrat(chat) === x.grava)) { etapaPend = x; etapaVista = 'confirma'; desenharMenu(); return; }
    fecharEtapa(true);
    gravarTrat(chat, x);
  }
  function gravarTrat(chat, x){
    // quem ainda não estava no Tratamento sai de «Entrada» (a 1ª etapa, como o /funil); escolher a própria «Entrada» não vira nota «Entrada → Entrada»
    var de = emTratamento(chat) ? etapaDoTrat(chat) : x.grava === TRAT_GRUPO.itens[0].grava ? '(fora do tratamento)' : TRAT_GRUPO.itens[0].grava;
    if (emTratamento(chat) && de === x.grava) { mostrarAviso('Já está em «' + x.rot + '».'); return Promise.resolve(false); }
    var mudar = { etapa_tratamento: x.grava }, fl = opcoesDe('funil'), fv = null;
    // «Tratamento» com a grafia que o CRM tem na lista do atributo funil; sem a opção na lista, só a etapa do tratamento é gravada (como o /funil)
    if (fl) for (var i = 0; i < fl.length; i++) if (String(fl[i]).toLowerCase() === 'tratamento') fv = String(fl[i]);
    if (fv) mudar.funil = fv;
    var quem = nomeLogado();
    return gravarAtributos(chat, mudar, 'Etapa do tratamento:', x.rot).then(function(ok){
      if (ok) cwApi('POST', 'conversations/' + chat.id + '/messages', { content: '📋 Etapa do tratamento: ' + de + ' → ' + x.grava + (quem ? ' (por ' + quem + ')' : '') + ' — pelo funil', private: true, message_type: 'outgoing' }).catch(function(){});
      return ok;
    });
  }
  function confirmarPerdido(motivo){
    var chat = conversa(); if (!chat || chat.id !== etapaChat) { fecharEtapa(false); return; }
    var saiu = saiDoTrat; fecharEtapa(true);
    gravarAtributos(chat, Object.assign({ etapa: 'Perdido', motivo_nao_agendamento: motivo }, saiu ? mudancasDeSaida() : {}), 'Etapa:', nomeDaEtapa('Perdido'));
  }
  function criarEtapa(){
    var r = document.createElement('div'); r.setAttribute('data-dd-wa-etapa', '1'); r.hidden = true;
    var ab = document.createElement('button'); ab.type = 'button'; ab.className = 'abre'; ab.setAttribute('aria-haspopup', 'menu'); ab.setAttribute('aria-expanded', 'false');
    var e = document.createElement('span'); e.className = 'e'; e.textContent = 'Etapa';
    var v = document.createElement('span'); v.className = 'v';
    var sa = document.createElement('span'); sa.className = 'seta'; sa.setAttribute('aria-hidden', 'true'); sa.textContent = '▾';
    ab.appendChild(e); ab.appendChild(v); ab.appendChild(sa);
    ab.addEventListener('click', function(){ if (etapaAberta()) fecharEtapa(true); else abrirEtapa(); });
    var m = document.createElement('div'); m.className = 'menu'; m.setAttribute('role', 'menu'); m.hidden = true;
    r.appendChild(ab); r.appendChild(m);
    document.body.appendChild(r); return r;
  }
  // LINHA ou SOBE (ver o CSS): em «Atual» os botões só sobem para o cabeçalho quando a conversa tem folga (≥ 860 px de largura e o cabeçalho do Chatwoot em 1 linha, a partir de 1280 px de janela); em «WhatsApp Web» a conta é a de baixo;
  // senão ficam numa fileira própria, sem cobrir o nome. No SOBE o JS reserva o espaço dos botões (do «Etapa» até o «Resolver») para o nome terminar em reticências antes deles
  function marcarCabecalhoLinha(){
    var w = document.querySelector('.conversation-details-wrap'), html = document.documentElement; if (!w) return;
    var lw = w.getBoundingClientRect().width; if (!(lw > 0)) return;
    // «Atual» não muda: a regra antiga (≥ 1280 px de janela e ≥ 860 px de conversa) segue valendo sem data-dd-wap (medido: em 1280 px com a lista aberta os botões iam para o cabeçalho também em «Atual»).
    // «WhatsApp Web» (data-dd-wap), computador (≥ 768 px): o cabeçalho fica numa linha só e os botões sobem com a conversa a partir de 560 px (abaixo: LINHA própria); até 800 px de conversa os rótulos viram ícones, com a conversa em linha própria ou não (marca data-dd-wa-cab-compacto)
    var wap = aparenciaLigada(), xl = !!(window.matchMedia && window.matchMedia('(min-width:1280px)').matches);
    var comp = !!(window.matchMedia && window.matchMedia('(min-width:768px)').matches), linha = wap ? (!comp || lw < 560) : (!xl || lw < 860), compacto = wap && comp && lw < 800, estreito = wap && comp && lw < 360; // medido: abaixo de ~560 px de conversa a barra que sobe deixava ao nome 34–72 px; compacta também em LINHA; abaixo de 360 px some o avatar para o nome caber
    if (linha) { if (html.getAttribute('data-dd-wa-cab-linha') !== '1') html.setAttribute('data-dd-wa-cab-linha', '1'); }
    else if (html.hasAttribute('data-dd-wa-cab-linha')) html.removeAttribute('data-dd-wa-cab-linha');
    if (compacto) { if (html.getAttribute('data-dd-wa-cab-compacto') !== '1') html.setAttribute('data-dd-wa-cab-compacto', '1'); }
    else if (html.hasAttribute('data-dd-wa-cab-compacto')) html.removeAttribute('data-dd-wa-cab-compacto');
    if (estreito) { if (html.getAttribute('data-dd-wa-cab-estreito') !== '1') html.setAttribute('data-dd-wa-cab-estreito', '1'); }
    else if (html.hasAttribute('data-dd-wa-cab-estreito')) html.removeAttribute('data-dd-wa-cab-estreito');
  }
  function reservarCabecalho(){
    var w = document.querySelector('.conversation-details-wrap'), html = document.documentElement; if (!w || !w.style) return;
    var et = etapaRaiz && !etapaRaiz.hidden ? etapaRaiz.getBoundingClientRect() : null, res = document.querySelector('.conversation-details-wrap .actions--container'), rr = res && res.getBoundingClientRect();
    // o fim da coluna do nome: com a ficha aberta (conversa estreita) ela termina ANTES dos botões da direita; medir até os botões reservava 60 px a mais e cortava «sáb 05/12 às…». Vale o menor dos dois
    var nc = document.querySelector('.conversation-details-wrap>div:has(.actions--container)>div:has(.conversation--header--actions)'), nr = nc && nc.getBoundingClientRect ? nc.getBoundingClientRect() : null, fim = rr && nr && nr.width > 0 && nr.right > 0 ? Math.min(rr.left, nr.right) : rr ? rr.left : 0;
    var valor = !html.hasAttribute('data-dd-wa-cab-linha') && et && rr && rr.width > 0 && fim > et.left ? Math.round(fim - et.left) + 8 + 'px' : '';
    if (valor) { if (w.style.getPropertyValue('--dd-wa-cab-reserva') !== valor) w.style.setProperty('--dd-wa-cab-reserva', valor); }
    else if (w.style.getPropertyValue('--dd-wa-cab-reserva')) w.style.removeProperty('--dd-wa-cab-reserva');
  }
  // mede o «Tarefas» (a etapa fica à esquerda dele no SOBE e à direita na LINHA) e escreve o que a pessoa vê
  // CELULAR: a faixa «Etapa ▾» embaixo do cabeçalho (ver o CSS). Só com a conversa aberta, na aparência «WhatsApp Web» e fora da tela do contato (que já mostra o botão com as abas)
  function etapaCelular(chat){
    var html = document.documentElement, cab = document.querySelector('.conversation-details-wrap>div:has(.actions--container):not([data-dd-sofia-barra]):not([data-dd-pausar])'), cr = cab && cab.getBoundingClientRect(), pad = html.getAttribute('data-dd-wa-etapa-cel') === '1' ? 54 : 0;
    var ok = !!(chat && telaDeCelular() && visualWap() && cr && cr.width > 0 && cr.height > pad && !document.querySelector('section > div.max-w-sm.fixed'));
    if (!ok) { if (html.hasAttribute('data-dd-wa-etapa-cel')) html.removeAttribute('data-dd-wa-etapa-cel'); if (html.style && html.style.removeProperty && html.style.getPropertyValue('--dd-wa-etapa-cel-topo')) html.style.removeProperty('--dd-wa-etapa-cel-topo'); return false; }
    if (!pad) html.setAttribute('data-dd-wa-etapa-cel', '1');
    var topo = Math.round(cr.top + cr.height - pad + 5) + 'px';
    if (html.style.getPropertyValue('--dd-wa-etapa-cel-topo') !== topo) html.style.setProperty('--dd-wa-etapa-cel-topo', topo);
    return true;
  }
  function atualizarEtapa(){
    var chat = conversa(), a = document.querySelector(ABA_OUTRA), ra = a && a.getBoundingClientRect(), ok = !!(chat && ra && ra.width > 0), cel = false;
    if (!etapaRaiz) etapaRaiz = criarEtapa();
    var r = etapaRaiz, ab = r.firstChild;
    if (!ok) cel = etapaCelular(chat); else if (document.documentElement.hasAttribute('data-dd-wa-etapa-cel')) etapaCelular(null);
    if (!ok && !cel) { if (!r.hidden) { fecharEtapa(false); r.hidden = true; } reservarCabecalho(); return; }
    if (r.hidden) r.hidden = false;
    if (etapaChat !== null && chat.id !== etapaChat && etapaAberta()) fecharEtapa(false); // trocou de conversa com o menu aberto: fecha
    var html = document.documentElement;
    if (!cel && html.style && html.style.setProperty) {
      var vs = { '--dd-wa-etapa-topo': Math.round(ra.top + (ra.height - 34) / 2) + 'px', '--dd-wa-etapa-dir': Math.round((window.innerWidth || 0) - ra.left) + 8 + 'px', '--dd-wa-etapa-esq': Math.round(ra.right) + 8 + 'px' };
      for (var k in vs) if (html.style.getPropertyValue(k) !== vs[k]) html.style.setProperty(k, vs[k]);
    }
    var tr = emTratamento(chat), et = tr ? etapaDoTrat(chat) : etapaAtual(chat), eNome = et ? (tr ? nomeDoTrat(et) : nomeDaEtapa(et)) : '', v = ab.childNodes[1], texto = salvando ? ': gravando…' : et ? ': ' + eNome : ''; // o botão diz o MESMO nome do menu («Veio», não «Compareceu»)
    if (v.textContent !== texto) v.textContent = texto;
    var nome = 'Etapa' + (et ? ': ' + eNome : '') + '. Mudar a etapa';
    if (ab.getAttribute('aria-label') !== nome) { ab.setAttribute('aria-label', nome); ab.setAttribute('title', nome); }
    if (salvando) { if (!ab.disabled) ab.disabled = true; } else if (ab.disabled) ab.disabled = false;
    reservarCabecalho();
  }

  // ── CONSULTA embaixo do nome, PRÓXIMO PASSO na faixa da Sofia e RELÓGIO na lista (regras puras em chatwoot-crm-enxuto-logica.ts: testadas e as mesmas que rodam aqui) ───────────────────────────
  var CONSULTA = 'data-dd-wa-consulta', PASSO = 'data-dd-passo';
  function marcarConsulta(){
    var chat = conversa(), linha = document.querySelector('.conversation-details-wrap .conversation--header--actions'), chip = document.querySelector('[' + CONSULTA + ']');
    var texto = chat ? LOGICA.consultaDe(chatComSobre(chat).custom_attributes) : null;
    if (!texto || !linha) {
      var ps = document.querySelectorAll('[data-dd-wa-sit-pilula]'), j; // sem data nada de consulta fica: nem a pílula (nem uma que o chip deixou para trás)
      for (j = 0; j < ps.length; j++) if (ps[j].parentNode) ps[j].parentNode.removeChild(ps[j]);
      if (chip && chip.parentNode) chip.parentNode.removeChild(chip);
      return;
    }
    if (!chip || chip.parentNode !== linha) {
      if (chip && chip.parentNode) chip.parentNode.removeChild(chip);
      chip = document.createElement('span'); chip.setAttribute(CONSULTA, '1'); linha.appendChild(chip);
    }
    var t = '📅 ' + texto;
    if (chip.textContent !== t) { chip.textContent = t; chip.setAttribute('title', 'Consulta: ' + texto); }
    marcarSituacaoPerdida(chip, chat);
  }
  // consulta perdida: a pílula logo depois da data (UMA só, refeita só quando o texto muda) e a data riscada pelo atributo (o CSS risca). Outra situação: nada disso fica
  function marcarSituacaoPerdida(chip, chat){
    var sit = chat ? LOGICA.situacaoPerdidaDe(chatComSobre(chat).custom_attributes) : null, pil = chip.nextSibling && chip.nextSibling.hasAttribute && chip.nextSibling.hasAttribute('data-dd-wa-sit-pilula') ? chip.nextSibling : null, velhas = document.querySelectorAll('[data-dd-wa-sit-pilula]'), i;
    for (i = 0; i < velhas.length; i++) if (velhas[i] !== pil && velhas[i].parentNode) velhas[i].parentNode.removeChild(velhas[i]); // nunca sobra uma de outra conversa
    if (!sit) { if (pil && pil.parentNode) pil.parentNode.removeChild(pil); if (chip.hasAttribute('data-dd-wa-sit')) chip.removeAttribute('data-dd-wa-sit'); return; }
    if (chip.getAttribute('data-dd-wa-sit') !== sit.texto) chip.setAttribute('data-dd-wa-sit', sit.texto);
    if (!pil) { pil = document.createElement('b'); pil.setAttribute('data-dd-wa-sit-pilula', ''); if (chip.nextSibling) chip.parentNode.insertBefore(pil, chip.nextSibling); else chip.parentNode.appendChild(pil); }
    if (pil.textContent !== sit.texto) { pil.textContent = sit.texto; pil.setAttribute('title', 'Consulta ' + sit.texto.toLowerCase()); }
    if (pil.getAttribute('data-tom') !== sit.tom) pil.setAttribute('data-tom', sit.tom);
  }

  // Confirmar a consulta de amanhã: o texto só vai para a CAIXA de escrever (a atendente revisa e envia). Nunca envia; caixa com texto ou em nota privada não é mexida
  function colocarNaCaixa(texto){
    if (document.documentElement.hasAttribute(AMPLO)) amplo(false);
    var ed = document.querySelector('.reply-box .ProseMirror[contenteditable="true"]');
    if (!ed) { mostrarAviso('Não achei a caixa de resposta. Abra a conversa e tente de novo.'); return false; }
    if (document.querySelector('.reply-box.is-private, .reply-box--private')) { mostrarAviso('A caixa está em «Nota interna». Troque para «Responder» e clique em «Confirmar» de novo.'); return false; }
    ed.focus();
    if (String(ed.innerText || ed.textContent || '').trim()) { mostrarAviso('A caixa já tem texto escrito: nada foi trocado. Envie ou apague e clique de novo.'); return false; }
    var ok = false; try { ok = document.execCommand('insertText', false, texto); } catch (e) {}
    if (!ok) { mostrarAviso('Não consegui colocar o texto na caixa. Escreva a confirmação à mão.'); return false; }
    mostrarAviso('Texto na caixa. Revise e envie quando quiser: nada foi enviado.');
    return true;
  }
  function focarCaixa(){
    if (document.documentElement.hasAttribute(AMPLO)) { amplo(false); return; }
    var ed = document.querySelector('.reply-box .ProseMirror'); if (ed && ed.focus) ed.focus();
  }
  function agirPasso(acao, id, passo){
    var chat = conversa(); if (!chat || chat.id !== id) return;
    if (acao === 'responder') { focarCaixa(); return; }
    if (acao === 'veio') { gravarAtributos(chat, { etapa: 'Compareceu' }, 'Etapa:', nomeDaEtapa('Compareceu')); return; }
    if (acao === 'confirmar') { colocarNaCaixa(LOGICA.textoDeConfirmacao(passo)); return; }
    if (acao === 'naoveio') {
      // «Não compareceu» (situacao_consulta) só se existir nas opções do CRM, e a etapa NÃO muda; sem a opção, a pessoa escolhe a etapa no menu
      carregarDefs().then(function(d){ return d; }, function(){ return null; }).then(function(d){
        var c = conversa(); if (!c || c.id !== id) return;
        var o = LOGICA.gravarNaoVeio(d || {});
        if (!o.situacao_consulta) { mostrarAviso('Escolha a etapa certa no botão «Etapa».'); abrirEtapa(); return; }
        gravarAtributos(c, o, 'Situação:', o.situacao_consulta);
      });
    }
  }
  function botaoPasso(texto, acao, neutra, id, passo){
    var b = document.createElement('button'); b.type = 'button'; b.className = 'acao' + (neutra ? ' neutra' : ''); b.textContent = texto; b.disabled = salvando;
    b.addEventListener('click', function(){ agirPasso(acao, id, passo); });
    return b;
  }
  function spanCom(classe, texto){ var e = document.createElement('span'); e.className = classe; e.textContent = texto; return e; }
  var NOMES_SOFIA = { ativa: ['🤖', 'Sofia respondendo'], pausada: ['✋', 'Sofia pausada'], calada: ['🔕', 'Sofia calada'] };
  function montarPasso(p, av, chat, passo, modo, detalhe){
    while (p.firstChild) p.removeChild(p.firstChild);
    var id = chat.id, lado = document.createElement('div'); lado.className = 'lado';
    p.setAttribute(PASSO, passo.tipo); // o tipo do passo («confirmar»…): a faixa «Consulta amanhã» (#dd-cs) lê isto para trazer o botão «Confirmar» para dentro dela
    if (passo.tipo === 'responder') {
      var t = spanCom('txt', 'Responder '); var nm = document.createElement('strong'); nm.textContent = passo.nome; t.appendChild(nm); lado.appendChild(t);
      var e = document.createElement('span'); e.className = 'esp'; e.setAttribute('data-dd-cor', passo.cor);
      var pre = spanCom('pre', 'esperando '); e.appendChild(pre); e.appendChild(document.createTextNode('há ' + passo.espera)); lado.appendChild(e);
      lado.appendChild(botaoPasso('Responder', 'responder', false, id, passo));
    } else if (passo.tipo === 'veio') {
      lado.appendChild(spanCom('txt', passo.nome + ' veio na avaliação de ' + passo.dia + '?'));
      lado.appendChild(botaoPasso('Sim, veio', 'veio', false, id, passo)); lado.appendChild(botaoPasso('Não veio', 'naoveio', true, id, passo));
    } else if (passo.tipo === 'confirmar') {
      lado.appendChild(spanCom('txt', 'Confirmar a consulta de amanhã' + (passo.hora ? ' às ' + passo.hora : '')));
      lado.appendChild(botaoPasso('Confirmar', 'confirmar', false, id, passo));
    } else lado.appendChild(spanCom('txt ok', '✓ Nada pendente nesta conversa'));
    p.appendChild(lado);
    var nome = NOMES_SOFIA[modo] || NOMES_SOFIA.ativa;
    var sof = document.createElement('button'); sof.type = 'button'; sof.className = 'sofia'; sof.setAttribute('aria-expanded', av.hasAttribute('data-dd-aberto') ? 'true' : 'false');
    sof.setAttribute('aria-label', nome[1] + '. Ver detalhes'); sof.setAttribute('title', detalhe || nome[1]);
    var ic = document.createElement('span'); ic.setAttribute('aria-hidden', 'true'); ic.textContent = nome[0]; sof.appendChild(ic); sof.appendChild(spanCom('rot', nome[1]));
    sof.addEventListener('click', function(){
      var a = document.querySelector('.conversation-details-wrap>[data-dd-pausar]'); if (!a) return;
      if (a.hasAttribute('data-dd-aberto')) a.removeAttribute('data-dd-aberto'); else a.setAttribute('data-dd-aberto', '1');
      sof.setAttribute('aria-expanded', a.hasAttribute('data-dd-aberto') ? 'true' : 'false');
    });
    p.appendChild(sof);
  }
  function atualizarPasso(){
    var chat = conversa(), av = document.querySelector('.conversation-details-wrap>[data-dd-pausar]'), p = document.querySelector('[' + PASSO + ']');
    var modo = av ? av.getAttribute('data-dd-pausar') : '';
    // pergunta «Pausar?», resultado, erro e «Um instante…» nunca ficam escondidos: nesses momentos o próximo passo sai da frente e a faixa volta ao que era
    var avisando = !!(av && av.querySelector('.dd-sub.dd-ok,.dd-sub.dd-erro,.dd-sub.dd-fixa'));
    if (!chat || !av || !modo || modo === 'confirmar' || avisando) {
      if (p && p.parentNode) p.parentNode.removeChild(p);
      if (av && av.hasAttribute('data-dd-passo-on')) av.removeAttribute('data-dd-passo-on');
      return;
    }
    var passo = LOGICA.proximoPasso(chatComSobre(chat), Date.now());
    var tit = av.querySelector('.dd-tit'), sub = av.querySelector('.dd-sub'), detalhe = txt(tit) + (txt(sub) ? ' — ' + txt(sub) : '');
    var sig = [chat.id, passo.tipo, passo.nome, passo.espera || '', passo.cor || '', passo.dia || '', passo.hora || '', modo, detalhe, salvando ? 1 : 0].join('|');
    if (!p || p.parentNode !== av) {
      if (p && p.parentNode) p.parentNode.removeChild(p);
      p = document.createElement('div'); p.setAttribute(PASSO, '1'); av.insertBefore(p, av.firstChild);
    }
    if (p.getAttribute('data-dd-sig') !== sig) { p.setAttribute('data-dd-sig', sig); montarPasso(p, av, chat, passo, modo, detalhe); }
    var sof = p.lastChild, aberto = av.hasAttribute('data-dd-aberto') ? 'true' : 'false';
    if (sof && sof.getAttribute && sof.getAttribute('aria-expanded') !== aberto) sof.setAttribute('aria-expanded', aberto);
    if (!av.hasAttribute('data-dd-passo-on')) av.setAttribute('data-dd-passo-on', '1');
  }

  // relógio na lista: «⏱ 6 min» quando o paciente espera uma resposta HUMANA (o robô «Recebemos sua mensagem» não conta); senão a última atividade em cinza. O cartão não traz o número da
  // conversa: liga pelo nome do contato, e se dois contatos têm o mesmo nome a linha fica com a hora cinza (nunca mostra a espera de outra pessoa)
  function relogioNaLista(){
    if (document.hidden) return;
    var sps = document.querySelectorAll('.conversations-list div.ml-auto.leading-4.text-xxs > span'); if (!sps.length) return;
    var s = loja(), todas = s && s.getters && s.getters.getAllConversations, por = {}, agora = Date.now();
    if (Array.isArray(todas)) for (var k = 0; k < todas.length; k++) {
      var c = todas[k], n = String((c && c.meta && c.meta.sender && c.meta.sender.name) || '').trim(); if (!n) continue;
      (por[n] = por[n] || []).push(c);
    }
    for (var i = 0; i < sps.length; i++) {
      var sp = sps[i], card = sp.closest ? sp.closest('div.relative.flex.items-start') : null; if (!card) continue;
      var ult = String(sp.textContent || '').split('•').pop().trim(); if (!ult) continue;
      var linhas = String(card.innerText || '').split('\n'), conv = null;
      for (var j = 0; j < linhas.length; j++) { var l = linhas[j].trim(); if (por[l]) { conv = por[l].length === 1 ? por[l][0] : null; break; } }
      var seg = conv ? LOGICA.segundosEsperando(chatComSobre(conv), agora) : 0;
      var texto = seg > 0 ? '⏱ ' + LOGICA.textoEspera(seg) : ult, cor = seg > 0 ? LOGICA.corEspera(seg) : 'cinza';
      if (sp.getAttribute('data-dd-esp') !== texto) sp.setAttribute('data-dd-esp', texto);
      if (sp.getAttribute('data-dd-cor') !== cor) sp.setAttribute('data-dd-cor', cor);
    }
  }

  // ── atalhos (só computador): Esc fecha a gaveta; Ctrl+Alt+P alterna a gaveta; Enter envia pelo botão «Enviar» do Chatwoot (com o modo ligado, ≥ 768 px) ──
  function enviarComEnter(e){
    var t = e.target, ed = t && t.closest && t.closest('.ProseMirror'), caixa = ed && ed.closest('.reply-box');
    if (!caixa) return;
    // lista aberta (respostas prontas, menção, emoji): o Enter é dela. Essas listas são role=listbox e visíveis
    var ls = document.querySelectorAll('[role="listbox"]');
    for (var i = 0; i < ls.length; i++) if (ls[i].getClientRects && ls[i].getClientRects().length > 0) return;
    var enviar = caixa.querySelector('button[type="submit"]');
    if (!enviar) return; // sem botão «Enviar» (ex.: Copiloto aberto): o Enter segue para o Chatwoot, nada é engolido
    e.preventDefault(); e.stopImmediatePropagation();
    if (!enviar.disabled) enviar.click();
  }
  // Esc é de quem estiver aberto por cima (lista, menu, janela): só fecha a gaveta se não houver nada mais aberto e visível fora dela
  function algoAberto(){
    // SOBRE = o balão «Nova conversa» (Popover.vue) e as janelas antigas do Chatwoot (.modal-mask): com eles abertos o Esc é DELES (o Chatwoot o escuta no document)
    var q = document.querySelectorAll('[role="listbox"],[role="dialog"],[role="menu"],[aria-modal="true"],dialog[open],' + SOBRE);
    for (var i = 0; i < q.length; i++) {
      var el = q[i]; if (!el.getClientRects || el.getClientRects().length === 0) continue;
      if (el.closest && el.closest('.conversation-details-wrap~div')) continue; // a própria gaveta não conta
      return true;
    }
    return false;
  }
  function teclado(e){
    try {
      if (!ligado() || e.isComposing || e.keyCode === 229) return; // 229 = tecla do IME (teclado de celular/asiático): o Enter é dele
      var k = e.key;
      if (k === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (enterLigado()) enviarComEnter(e);
      } else if (k === 'Escape') {
        esconderDica(); // a dica some com o Esc (WCAG 1.4.13) e só volta quando o mouse/foco chegar a outro ícone
        // com a barra aberta o Esc é dela (e devolve o foco ao ☰ se ele estava dentro da barra); senão, da gaveta
        if (menuAberto()) { if (!algoAberto()) { var ativo = document.activeElement, dentro = ativo && ativo.closest && ativo.closest(BARRA); menu(false); e.stopPropagation(); if (dentro && menuBtn && menuBtn.focus) menuBtn.focus(); } }
        else if (gavetaAberta() && !algoAberto()) gaveta(false);
      }
      else if (e.ctrlKey && e.altKey && !e.shiftKey && (e.code === 'KeyG' || k === 'g' || k === 'G')) { if (papel() === 'administrator') { e.preventDefault(); alternarTudo(); } }
      else if (e.ctrlKey && e.altKey && !e.shiftKey && (e.code === 'KeyP' || k === 'p' || k === 'P')) { e.preventDefault(); gaveta(!gavetaAberta()); }
    } catch (x) {}
  }

  // «Resgate» (atalho da barra de baixo e item do ☰/trilho) só para quem PODE abrir: o servidor decide (GET .../resgate/acesso, a mesma conferência da lista, sem ler paciente). Uma pergunta por conta e a resposta fica guardada:
  // 200 = mostra; 403 (e 401/404/409, que não mudam sozinhos) = esconde; falha de rede, 429 ou 5xx não decide nada e tenta de novo em 60 s. Enquanto não sabe, o atalho da barra de baixo NÃO aparece (nunca mostra e some)
  var rsAcesso = null, rsConta = null, rsVoo = false, rsTentaEm = 0;
  function conferirResgate(){
    var conta = contaDaUrl(), s = sessaoCw();
    if (conta !== rsConta) { rsConta = conta; rsAcesso = null; rsVoo = false; rsTentaEm = 0; }
    if (rsAcesso !== null || rsVoo || !s || conta === null || !AGENTE || typeof fetch !== 'function' || Date.now() < rsTentaEm) return;
    rsVoo = true; var minha = rsConta;
    fetch(AGENTE + '/api/public/funil/resgate/acesso?conta=' + conta, { headers: { 'X-CW-Token': s.token, 'X-CW-Client': s.client, 'X-CW-Uid': s.uid } }).then(function(r){
      if (minha !== rsConta) return;
      if (r.ok) rsAcesso = true; else if (r.status === 429 || r.status >= 500) rsTentaEm = Date.now() + 60000; else rsAcesso = false;
    }, function(){ if (minha === rsConta) rsTentaEm = Date.now() + 60000; }).then(function(){ if (minha === rsConta) rsVoo = false; });
  }
  function esconderResgateSemAcesso(as){
    var ls = as.querySelectorAll('a[href="#resgate"]'), i, li;
    for (i = 0; i < ls.length; i++) { li = ls[i].closest ? ls[i].closest('li') : null; li = li || ls[i]; if (rsAcesso === false) { if (!li.hasAttribute('data-dd-rs-sem')) li.setAttribute('data-dd-rs-sem', ''); } else if (li.hasAttribute('data-dd-rs-sem')) li.removeAttribute('data-dd-rs-sem'); }
  }
  // ── CANAIS NO TRILHO + MENU CLARO (só no visual «WhatsApp Web»; o CSS e as regras puras estão em chatwoot-aparencia-wa.ts) ───────────────────────────────────
  // Menu fechado = o trilho com 3 ícones e o nome embaixo: WhatsApp, Instagram, Facebook (+ Sofia). A caixa de entrada decide o ícone (Instagram e Facebook pelo tipo; o resto é WhatsApp); canal sem caixa não aparece.
  // Instagram e Facebook vão para a caixa deles. WhatsApp abre a pasta «WhatsApp» da pessoa (filtro: caixas de WhatsApp); se não existir, ela é CRIADA na hora (POST custom_filters, o único novo ponto
  // de escrita) e a lista de pastas do Chatwoot é relida. As caixas e as pastas vêm do estado do próprio Chatwoot (nenhuma leitura nova de rede).
  var WAP_CANAIS = 'data-wap-canais', WAP_NAV = 'data-wap-nav', WAP_FECHADO = 'data-wap-fechado', WAP_CLARO = 'data-wap-claro', WAP_ULT = 'data-wap-ult', WAP_ULT_IA = 'data-wap-ultia', WAP_QUEM = 'data-wap-quem', WAP_QUEM_ST = 'data-wap-quem-st', WAP_VIS = 'data-wap-tk', WAP_NL = 'data-wap-nl', WAP_RX = 'data-wap-rx', WAP_RX_OCULTA = 'data-wap-rx-oculta', WAP_SETA = 'data-wap-seta', WAP_APAGADA = 'data-wap-apagada', WAP_PAC = 'data-wap-pac', WAP_SOFIA = 'data-wap-sofia', WAP_ESC = 'data-wap-escondida', WAP_SM = 'data-wap-sm', criandoPasta = false, claroTentou = 0, claroOk = false;
  var naoLidasCanal = { zap: 0, ig: 0, fb: 0 }, contouEm = 0, contando = false;
  function pastaZap(){ var vs = pastas(), p = null; for (var i = 0; i < vs.length; i++) if (nomePasta(vs[i].name) === 'WhatsApp') p = vs[i]; return p; }
  function irRota(caminho){
    var app = document.getElementById('app'), vue = app && app.__vue_app__, gp = vue && vue.config && vue.config.globalProperties, r = gp && gp.$router;
    if (r && r.push) r.push(caminho); else if (location.assign) location.assign(caminho);
  }
  function irCanal(c){
    var conta = contaDaUrl(); if (conta === null) return;
    var base = '/app/accounts/' + conta;
    if (c === 'ia') { var sofia = document.querySelector('aside a[href="#agente"]'); if (sofia && sofia.click) sofia.click(); return; }
    if (c === 'gr') { var gr = document.querySelector('aside a[href="#grupos"]'); if (gr && gr.click) gr.click(); return; }
    if (c === 'rs') { var rs = document.querySelector('aside a[href="#resgate"]'); if (rs && rs.click) rs.click(); return; }
    if (c === 'ct') { var ct = document.querySelector('aside a[href*="contacts?page"]'); if (ct && ct.getAttribute('href')) irRota(ct.getAttribute('href')); return; } // a tela dos contatos é só LIDA; o endereço é o do próprio item do menu
    var g = APAR.agrupar(caixas());
    if (c !== 'zap') { if (g[c] && g[c].length) irRota(base + '/inbox/' + g[c][0]); return; }
    var p = pastaZap();
    if (p) {
      // a pasta é consertada ANTES de abrir, mas o clique nunca espera mais que ~1,5 s (a rede pode demorar): abre quando o conserto termina ou passa o prazo, o que vier primeiro,
      // e só se a rota não mudou desde o clique (a pessoa pode ter ido para outro lugar enquanto isso)
      var rota0 = location.pathname, aberta = false;
      var abrir = function(){ if (aberta) return; aberta = true; if (location.pathname !== rota0) return; irRota(base + '/custom_view/' + p.id); };
      var feito = consertarPasta(p, g.zap);
      if (feito) { feito.then(abrir); if (typeof setTimeout === 'function') setTimeout(abrir, 1500); } else abrir();
      return;
    }
    if (criandoPasta || !g.zap.length) return;
    criandoPasta = true;
    cwApi('POST', 'custom_filters', APAR.pasta(g.zap)).then(function(nova){
      return Promise.resolve(relerPastas()).catch(function(){}).then(function(){ if (nova && nova.id) irRota(base + '/custom_view/' + nova.id); });
    }).catch(function(){}).then(function(){ criandoPasta = false; });
  }
  function relerPastas(){ var s = loja(); try { return s && s.dispatch ? s.dispatch('customViews/get', 'conversation') : null; } catch (e) { return null; } }
  // a pasta «WhatsApp» de antes (1) levava a caixa de Treinamento no filtro e (2) não tinha o status «aberta» (o chip «Tudo» mostrava as arquivadas): na abertura corrige os dois de uma vez, só nisso
  // (a ÚNICA alteração, na pasta da própria pessoa, no formato que nós criamos; só dá por vista quando o PATCH deu certo, ou quando não há o que mexer; PATCH que falha 2 vezes na página desiste até recarregar)
  var pastasVistas = {}, pastasFalhas = {}, consertandoPasta = 0; // consertandoPasta = a hora em que o PATCH saiu (0 = nenhum): uma chamada que nunca volta não trava os próximos cliques depois de 10 s
  // devolve uma promessa que se resolve quando já dá para abrir a pasta (a pasta é consertada ANTES de abrir); sem a lista de caixas carregada não dá para saber qual é a Treinamento: não conta como vista
  function consertarPasta(p, zap){
    if (!p || pastasVistas[p.id] || (pastasFalhas[p.id] || 0) >= 2 || (consertandoPasta && Date.now() - consertandoPasta < 10000)) return null;
    var cx = caixas(); if (!cx.length) return null;
    var corpo = APAR.pastaSoAbertas(p, cx, zap); if (!corpo) { pastasVistas[p.id] = true; return null; }
    consertandoPasta = Date.now();
    return cwApi('PATCH', 'custom_filters/' + p.id, corpo).then(function(){ pastasVistas[p.id] = true; return relerPastas(); }).catch(function(){ pastasFalhas[p.id] = (pastasFalhas[p.id] || 0) + 1; }).then(function(){ consertandoPasta = 0; });
  }
  // a bolinha verde de «não lidas» de cada canal: UMA leitura (a 1ª página das conversas abertas) a cada 20 s, só com o menu fechado e a aparência ligada. Sem timer: o laço de 1 s confere a hora
  function contarNaoLidas(){
    if (contando || document.hidden || Date.now() - contouEm < 20000) return; // aba escondida não consulta
    contando = true; contouEm = Date.now();
    cwApi('GET', 'conversations?status=open&assignee_type=all&page=1').then(function(r){
      var lista = r && r.data && r.data.payload;
      naoLidasCanal = APAR.naoLidas(lista, APAR.agrupar(caixas()));
    }).catch(function(){}).then(function(){ contando = false; });
  }
  function svgDoCanal(c){
    var NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), ds = APAR.ICONES[c] || [];
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
    ds.forEach(function(d){ var el = document.createElementNS(NS, d[0]); for (var k in d[1]) el.setAttribute(k, d[1][k]); svg.appendChild(el); });
    return svg;
  }
  function criarCanais(ordem, tag, marca){
    var cx = document.createElement(tag || 'div'); cx.setAttribute(marca || WAP_CANAIS, '1'); cx.setAttribute('data-assin', ordem.join(','));
    ordem.forEach(function(c){
      var a = document.createElement('a'); a.setAttribute('data-c', c); a.setAttribute('role', 'link'); a.setAttribute('tabindex', '0'); a.title = APAR.DICAS[c]; a.setAttribute('aria-label', APAR.NOMES[c]);
      var t = document.createElement('i'); t.className = 't'; t.appendChild(svgDoCanal(c));
      var nome = document.createElement('b'); nome.textContent = APAR.NOMES[c];
      a.appendChild(t); a.appendChild(nome);
      a.addEventListener('click', function(ev){ if (ev && ev.preventDefault) ev.preventDefault(); try { irCanal(c); } catch (e) {} });
      a.addEventListener('keydown', function(ev){ if (ev && (ev.key === 'Enter' || ev.key === ' ')) { if (ev.preventDefault) ev.preventDefault(); try { irCanal(c); } catch (e) {} } });
      cx.appendChild(a);
    });
    return cx;
  }
  function marcarCanais(){
    var as = document.querySelector('aside.bg-n-background.z-40'); if (!as) return;
    var fechado = APAR.fechado(as.getBoundingClientRect ? as.getBoundingClientRect().width : 999);
    if (as.hasAttribute(WAP_FECHADO) !== fechado) { if (fechado) as.setAttribute(WAP_FECHADO, ''); else as.removeAttribute(WAP_FECHADO); }
    var g = APAR.agrupar(caixas()), ordem = ['zap', 'ig', 'fb'].filter(function(c){ return g[c].length > 0; });
    var temCanal = ordem.length > 0; if (temCanal && as.querySelector('a[href="#agente"]')) ordem.push('ia');
    // «Grupos» (15/12): a tela dos grupos do WhatsApp não oficial entra no trilho logo depois do WhatsApp (só existe quando o item do menu existe: conta com a chave ligada)
    if (temCanal && as.querySelector('a[href="#grupos"]')) { var iz = ordem.indexOf('zap'); ordem.splice(iz < 0 ? 0 : iz + 1, 0, 'gr'); }
    var cx = as.querySelector('[' + WAP_CANAIS + ']'), dash = as.querySelector('a[href$="/dashboard"]');
    if (cx && (!temCanal || cx.getAttribute('data-assin') !== ordem.join(','))) { if (cx.parentNode) cx.parentNode.removeChild(cx); cx = null; }
    if (!cx && temCanal && dash) {
      var li = dash.closest ? dash.closest('li') : null, onde = li || dash;
      if (onde.parentNode) { cx = criarCanais(ordem); onde.parentNode.insertBefore(cx, onde.nextSibling || null); }
    }
    var movel = telaDeCelular();
    if (fechado || movel) contarNaoLidas(); // a barra de baixo do celular mostra as mesmas bolinhas
    if (cx) { if (cx.hidden !== !fechado) cx.hidden = !fechado; atualizarCanais(cx, g); }
    // a barra de baixo do celular leva também os dois atalhos que a recepção mais usa e que no computador moram no trilho: «Resgate» e «Contatos» (só se a pessoa tem o item no menu), antes da Sofia
    var ordemNav = temCanal ? ordem.slice() : [], extrasNav = [];
    if (as.querySelector('a[href="#resgate"]')) { try { conferirResgate(); } catch (e) {} try { esconderResgateSemAcesso(as); } catch (e) {} }
    if (temCanal && rsAcesso === true && as.querySelector('a[href="#resgate"]')) extrasNav.push('rs');
    if (temCanal && as.querySelector('a[href*="contacts?page"]')) extrasNav.push('ct');
    if (extrasNav.length) { var iia = ordemNav.indexOf('ia'); ordemNav.splice.apply(ordemNav, [iia < 0 ? ordemNav.length : iia, 0].concat(extrasNav)); }
    marcarNav(ordemNav, g);
  }
  // marca o ativo e a bolinha de não lidas de cada ícone (do trilho e da barra de baixo)
  function atualizarCanais(cx, g){
    var p = pastaZap(), pid = p ? p.id : null, as2 = cx.querySelectorAll('a');
    for (var i = 0; i < as2.length; i++) {
      var c = as2[i].getAttribute('data-c'), on = APAR.ativo(c, location.pathname, pid, g[c]), n = naoLidasCanal[c] || 0, bola = as2[i].querySelector('.t');
      // «Grupos»: a bolinha vem do total de mensagens novas de grupo (window.__ddGruposN, posto pelo bloco dos Grupos), não das conversas do Chatwoot; fica «ligado» enquanto a tela dos grupos está aberta
      if (c === 'gr') { n = Number(window.__ddGruposN) > 0 ? Math.floor(Number(window.__ddGruposN)) : 0; on = !!document.querySelector('aside a[href="#grupos"][data-dd-ativo]'); }
      if (c === 'rs') on = !!document.querySelector('aside a[href="#resgate"][data-dd-ativo]');
      if (c === 'ct') on = String(location.pathname).indexOf('contacts') >= 0;
      if (bola) { var rot = n ? APAR.rotuloN(n) : null; if (bola.getAttribute('data-n') !== rot) { if (rot) bola.setAttribute('data-n', rot); else bola.removeAttribute('data-n'); as2[i].setAttribute('aria-label', APAR.NOMES[c] + (n ? ', ' + n + (n === 1 ? ' conversa não lida' : ' conversas não lidas') : '')); } }
      if (as2[i].hasAttribute('data-on') !== on) { if (on) as2[i].setAttribute('data-on', ''); else as2[i].removeAttribute('data-on'); }
    }
  }
  function telaDeCelular(){ return typeof window.innerWidth === 'number' && window.innerWidth < 768; }
  // a barra de baixo do celular (WhatsApp / Instagram / Facebook / Sofia, como no app): os mesmos canais do trilho; fica escondida dentro de uma conversa
  function marcarNav(ordem, g){
    var nav = document.querySelector('[' + WAP_NAV + ']');
    if (nav && (!ordem.length || nav.getAttribute('data-assin') !== ordem.join(','))) { if (nav.parentNode) nav.parentNode.removeChild(nav); nav = null; }
    if (!nav && ordem.length && document.body) { nav = criarCanais(ordem, 'nav', WAP_NAV); document.body.appendChild(nav); }
    if (!nav) return;
    var dentro = /\/conversations\/\d+/.test(location.pathname);
    if (nav.hasAttribute('data-dentro') !== dentro) { if (dentro) nav.setAttribute('data-dentro', ''); else nav.removeAttribute('data-dentro'); }
    atualizarCanais(nav, g);
  }
  // o menu aberto fica claro: as variáveis do tema CLARO (as que o Chatwoot redefine em «.dark») valem também dentro do menu escuro, só no visual WhatsApp
  function variaveisClaras(){
    var nomes = {}, lista = [], folhas = document.styleSheets || [];
    for (var i = 0; i < folhas.length; i++) {
      var rs; try { rs = folhas[i].cssRules; } catch (e) { continue; }
      for (var j = 0; rs && j < rs.length; j++) {
        var r = rs[j]; if (!r.selectorText || !r.style || !/(^|,)\s*\.dark\s*(,|$)/.test(r.selectorText)) continue;
        for (var k = 0; k < r.style.length; k++) { var n = r.style[k]; if (n.indexOf('--') === 0 && !nomes[n]) { nomes[n] = 1; lista.push(n); } }
      }
    }
    // as variáveis CLARAS: se o tema escuro nosso pôs a classe «dark» no <html>, ela sai só durante a leitura (senão o «claro» gravado seria o escuro)
    var h = document.documentElement, nossa = h.hasAttribute('data-wap-escuro') && h.classList.contains('dark');
    if (nossa) h.classList.remove('dark');
    var cs = getComputedStyle(h), vs = lista.map(function(n){ return [n, cs.getPropertyValue(n)]; });
    if (nossa) h.classList.add('dark');
    return vs;
  }
  function garantirClaro(){
    if (claroOk || claroTentou >= 5) return;
    claroTentou++;
    var css = APAR.claroCss(variaveisClaras()); if (!css) return;
    var st = document.createElement('style'); st.setAttribute(WAP_CLARO, '1'); st.textContent = css;
    (document.head || document.documentElement).appendChild(st); claroOk = true;
  }
  function limparCanais(){
    var rss = document.querySelectorAll('[data-dd-rs-sem]'); for (var rz = 0; rz < rss.length; rz++) rss[rz].removeAttribute('data-dd-rs-sem');
    var nos = document.querySelectorAll('[' + WAP_CANAIS + '],[' + WAP_NAV + '],[' + WAP_CLARO + ']'); for (var i = 0; i < nos.length; i++) if (nos[i].parentNode) nos[i].parentNode.removeChild(nos[i]);
    var fs = document.querySelectorAll('[' + WAP_FECHADO + ']'); for (var j = 0; j < fs.length; j++) fs[j].removeAttribute(WAP_FECHADO);
    var ss = document.querySelectorAll('[' + WAP_SOFIA + ']'); for (var w = 0; w < ss.length; w++) if (ss[w].parentNode) ss[w].parentNode.removeChild(ss[w]);
    var es = document.querySelectorAll('[' + WAP_ESC + ']'); for (var z = 0; z < es.length; z++) es[z].removeAttribute(WAP_ESC);
    var sm = document.querySelectorAll('[' + WAP_SM + ']'); for (var y = 0; y < sm.length; y++) sm[y].removeAttribute(WAP_SM);
    var ap2 = document.querySelectorAll('[' + WAP_APAGADA + ']'); for (var u = 0; u < ap2.length; u++) ap2[u].removeAttribute(WAP_APAGADA);
    var st2 = document.querySelectorAll('[' + WAP_SETA + ']'); for (var v = 0; v < st2.length; v++) if (st2[v].parentNode) st2[v].parentNode.removeChild(st2[v]);
    var us = document.querySelectorAll('[' + WAP_ULT + ']'); for (var q = 0; q < us.length; q++) { us[q].removeAttribute(WAP_ULT); us[q].removeAttribute(WAP_ULT_IA); }
    var qs = document.querySelectorAll('[' + WAP_QUEM + '],[' + WAP_QUEM_ST + '],[' + WAP_PAC + '],[' + WAP_VIS + '],[' + WAP_NL + '],[' + WAP_RX + '],[' + WAP_RX_OCULTA + ']'); for (var x = 0; x < qs.length; x++) { qs[x].removeAttribute(WAP_QUEM); qs[x].removeAttribute(WAP_QUEM_ST); qs[x].removeAttribute(WAP_PAC); qs[x].removeAttribute(WAP_VIS); qs[x].removeAttribute(WAP_NL); qs[x].removeAttribute(WAP_RX); qs[x].removeAttribute(WAP_RX_OCULTA); }
    naoLidasCanal = { zap: 0, ig: 0, fb: 0 }; contouEm = 0;
    claroOk = false; claroTentou = 0;
  }
  // a prévia da lista quando a última coisa da conversa é uma NOTA INTERNA: um resumo curto no lugar do texto técnico (o texto fica no atributo e o CSS o desenha: sobrevive ao re-render do Vue).
  // A linha é ligada à conversa pelo NOME do contato (a lista não traz o número); com nome repetido não se arrisca: fica a prévia de sempre. Nada é buscado: só o que o estado do Chatwoot já tem
  function marcarPrevias(){
    var s = loja(), cs = s && s.getters && s.getters.getAllConversations; if (!Array.isArray(cs)) return;
    var linhas = document.querySelectorAll('.conversations-list .relative.flex.items-start'); if (!linhas.length) return;
    var por = {};
    for (var j = 0; j < cs.length; j++) { var m = cs[j] && cs[j].meta, sn = 'n:' + String((m && m.sender && m.sender.name) || '').trim().toLowerCase(); if (sn !== 'n:') por[sn] = por[sn] ? 'dup' : cs[j]; }
    for (var i = 0; i < linhas.length; i++) {
      var h = linhas[i].querySelector('h4'), pv = linhas[i].querySelector('div.leading-6'); if (!h || !pv) continue;
      var c = por['n:' + txt(h).toLowerCase()], l = c && c !== 'dup' ? APAR.ultimaMsg(c) : null; // a mais nova (a da lista OU a que chegou pelo websocket): senão a linha fica presa em «🔒 Nota interna»
      var v = l && l.private ? APAR.resumoNota(l.content) : null;
      var ia = !!v && APAR.ehIA(v);
      if (v) { if (pv.getAttribute(WAP_ULT) !== v) pv.setAttribute(WAP_ULT, v); }
      else if (pv.hasAttribute(WAP_ULT)) pv.removeAttribute(WAP_ULT);
      if (pv.hasAttribute(WAP_ULT_IA) !== ia) { if (ia) pv.setAttribute(WAP_ULT_IA, ''); else pv.removeAttribute(WAP_ULT_IA); }
      // quem mandou a última: a nossa ganha «✓✓ nome:» (atributo + CSS); a do paciente fica sem nada e mais escura; nome repetido não arrisca
      var q = c && c !== 'dup' ? APAR.quemMandou(APAR.ultimaMsg(c), TIPO_MSG) : null, qn = q && q.lado !== 'paciente' ? q.nome : null, qst = (qn && q.st) || '', pac = !!q && q.lado === 'paciente';
      if (qn) { if (pv.getAttribute(WAP_QUEM) !== qn) pv.setAttribute(WAP_QUEM, qn); }
      else if (pv.hasAttribute(WAP_QUEM)) pv.removeAttribute(WAP_QUEM);
      if (qst) { if (pv.getAttribute(WAP_QUEM_ST) !== qst) pv.setAttribute(WAP_QUEM_ST, qst); }
      else if (pv.hasAttribute(WAP_QUEM_ST)) pv.removeAttribute(WAP_QUEM_ST);
      if (pv.hasAttribute(WAP_PAC) !== pac) { if (pac) pv.setAttribute(WAP_PAC, ''); else pv.removeAttribute(WAP_PAC); }
      // o visto da última que SAIU (lido ✓✓ azul / entregue ✓✓ cinza / só saiu ✓ cinza): a nota interna e a entrada ficam sem
      var vis = c && c !== 'dup' && !v ? APAR.visto(l) : '';
      if (vis) { if (pv.getAttribute(WAP_VIS) !== vis) pv.setAttribute(WAP_VIS, vis); }
      else if (pv.hasAttribute(WAP_VIS)) pv.removeAttribute(WAP_VIS);
      // a bolinha de não lidas é a NATIVA (span.bg-n-teal-9): o Chatwoot só escreve «9+» acima de 9; aqui o número vai até «99+» (o CSS troca o texto por este atributo)
      var bol = linhas[i].querySelector('span.bg-n-teal-9'), nao = bol && c && c !== 'dup' && c.unread_count > 9 ? APAR.rotuloN(c.unread_count) : '';
      if (bol) { if (nao) { if (bol.getAttribute(WAP_NL) !== nao) bol.setAttribute(WAP_NL, nao); } else if (bol.hasAttribute(WAP_NL)) bol.removeAttribute(WAP_NL); }
    }
  }
  // REAÇÕES com emoji: o selinho no balão-alvo (data-wap-rx) e, SÓ quando o alvo está na tela, o balão solto do emoji some (data-wap-rx-oculta); alvo que não carregou = a reação segue visível como antes.
  // A conversa aberta vem do estado do Chatwoot (nada é buscado); idempotente: só escreve o que mudou
  // SÓ nas caixas da API (Evolution): medido no banco, é lá que a reação chega como mensagem de emoji com in_reply_to. No WhatsApp oficial a reação chega SEM texto (e o emoji com in_reply_to é resposta de verdade); nas caixas oficiais nada muda
  function apiDaCaixa(chat){
    var cs = caixas();
    for (var i = 0; i < cs.length; i++) if (cs[i].id === chat.inbox_id) return cs[i].channel_type === 'Channel::Api';
    return false;
  }
  function marcarReacoes(){
    var chat = conversa(), r = APAR.reacoes(chat && apiDaCaixa(chat) ? chat.messages : null), desejo = {}, id;
    for (id in r.alvos) {
      var cont = document.getElementById('message' + id), bal = cont && cont.querySelector ? cont.querySelector('[data-bubble-name]') : null;
      if (bal) { desejo[id] = true; if (bal.getAttribute(WAP_RX) !== r.alvos[id]) bal.setAttribute(WAP_RX, r.alvos[id]); }
    }
    var marcados = document.querySelectorAll('[' + WAP_RX + ']');
    for (var i = 0; i < marcados.length; i++) { var ct = marcados[i].closest ? marcados[i].closest('.message-bubble-container') : null, cid = ct && ct.id ? ct.id.replace('message', '') : ''; if (!desejo[cid]) marcados[i].removeAttribute(WAP_RX); }
    var soltas = {}; for (id in r.soltas) if (desejo[r.soltas[id]]) soltas[id] = true;
    var ocultos = document.querySelectorAll('[' + WAP_RX_OCULTA + ']');
    for (var j = 0; j < ocultos.length; j++) if (!soltas[ocultos[j].id ? ocultos[j].id.replace('message', '') : '']) ocultos[j].removeAttribute(WAP_RX_OCULTA);
    for (id in soltas) { var e = document.getElementById('message' + id); if (e && !e.hasAttribute(WAP_RX_OCULTA)) e.setAttribute(WAP_RX_OCULTA, ''); }
  }
  // a Sofia no CABEÇALHO, como o «online» do WhatsApp: o texto «Sofia atendendo» (ou «Sofia pausada») e um botão redondo de 24 px (pausa lilás / play âmbar) entram na linha de baixo do nome, e uma bolinha no rosto (lilás / âmbar) mostra o estado de longe.
  // A faixa «Pausar a Sofia» (chatwoot-botao-pausar) NÃO é movida nem copiada: quando está tudo em ordem (modo ativa/calada, sem pendência, sem pergunta nem aviso) só fica escondida, e o botão novo CLICA no botão original dela.
  // Com pendência (próximo passo), no modo «confirmar», ou com pergunta/resultado/erro na faixa, ela continua à vista
  function filhosEl(n){ var r = [], l = n && n.childNodes ? n.childNodes : []; for (var i = 0; i < l.length; i++) if (l[i] && l[i].hasAttribute) r.push(l[i]); return r; }
  function linhaDeBaixoDoNome(wc){
    var cab = wc.querySelector('[' + WAP_CAB + ']'), a = cab ? filhosEl(cab)[0] : null, col = null, fs = filhosEl(a);
    for (var i = 0; i < fs.length; i++) if (fs[i].classList && fs[i].classList.contains('flex-col')) { col = fs[i]; break; }
    return col ? (filhosEl(col)[1] || null) : null;
  }
  // o motivo curto (cabeçalho) de a Sofia NÃO responder este paciente: os 12 casos do servidor (chatwoot-sofia-responde.ts), sempre em português simples; a frase inteira fica na dica do texto
  function motivoCurtoDaSofia(m, ate){
    var hora = ''; if (ate) { var d = new Date(ate); if (!isNaN(d.getTime()) && d.getTime() - Date.now() < 400 * 86400000) hora = ' até ' + ('0' + d.getDate()).slice(-2) + '/' + ('0' + (d.getMonth() + 1)).slice(-2) + ' ' + ('0' + d.getHours()).slice(-2) + 'h'; }
    var mapa = { 'so-equipe': 'Neste número só a equipe atende', 'em-tratamento': 'Em tratamento: a equipe atende', 'ja-compareceu': 'Já passou pela avaliação: a equipe atende', 'esperando-humano': 'Passada à equipe: a equipe atende', 'pausa-da-clinica': 'Sofia pausada na clínica toda' + hora, 'kommo': 'Atendido pelo Kommo: a equipe responde', 'kommo-indisponivel': 'Não deu para conferir o Kommo: a equipe responde', 'teto': 'Limite de mensagens do dia: a equipe responde', 'franquia': 'Já é paciente: a equipe responde', 'fora-do-horario': 'Fora do horário da Sofia: a equipe atende', 'sem-telefone': 'Falta o telefone: a equipe atende', 'sem-unidade': 'Sofia fora do ar nesta clínica: a equipe atende' };
    return mapa[m] || 'A Sofia não responde agora: a equipe atende';
  }
  function marcarSofiaCabecalho(){
    var wc = document.querySelector('.conversation-details-wrap'); if (!wc) return;
    var fx = null, ws = filhosEl(wc);
    for (var i = 0; i < ws.length; i++) if (ws[i].hasAttribute('data-dd-pausar')) { fx = ws[i]; break; }
    var sub = linhaDeBaixoDoNome(wc), modo = fx ? fx.getAttribute('data-dd-pausar') : null;
    var passo = fx ? fx.querySelector('[data-dd-passo]') : null, btO = fx ? fx.querySelector('.dd-bts button') : null;
    var nada = !passo || /\|(nada|responder)\|/.test(passo.getAttribute('data-dd-sig') || ''), avisando = !!(fx && fx.querySelector('.dd-sub.dd-ok,.dd-sub.dd-erro,.dd-sub.dd-fixa'));
    var compacto = !!(fx && sub && nada && !avisando && ((btO && (modo === 'ativa' || modo === 'calada' || modo === 'pausada')) || (!btO && modo === 'calada')));
    if (fx && fx.hasAttribute(WAP_ESC) !== compacto) { if (compacto) fx.setAttribute(WAP_ESC, ''); else fx.removeAttribute(WAP_ESC); }
    var pl = wc.querySelector('[' + WAP_SOFIA + ']'), cabW = wc.querySelector('[' + WAP_CAB + ']');
    if (!compacto) { if (pl && pl.parentNode) pl.parentNode.removeChild(pl); if (cabW && cabW.hasAttribute(WAP_SM)) cabW.removeAttribute(WAP_SM); return; }
    if (!pl || pl.parentNode !== sub) {
      if (pl && pl.parentNode) pl.parentNode.removeChild(pl);
      pl = document.createElement('span'); pl.setAttribute(WAP_SOFIA, '1');
      var st = document.createElement('span'); st.className = 'st'; var ac = document.createElement('button'); ac.type = 'button'; ac.className = 'ic';
      ac.addEventListener('click', function(ev){ if (ev && ev.stopPropagation) ev.stopPropagation(); var b = document.querySelector('.conversation-details-wrap > [data-dd-pausar] .dd-bts button'); if (b && b.click) b.click(); });
      pl.appendChild(st); pl.appendChild(ac); sub.insertBefore(pl, sub.firstChild || null);
    }
    if (pl.getAttribute('data-m') !== modo) pl.setAttribute('data-m', modo);
    var mot = fx ? fx.getAttribute('data-dd-motivo') : '', motAte = fx ? fx.getAttribute('data-dd-motivo-ate') : '', ass = fx ? (fx.getAttribute('data-dd-ass') || '') : '';
    var cel = !!(window.matchMedia && !window.matchMedia('(min-width:768px)').matches);
    var t1 = (!btO || modo === 'calada') && mot ? motivoCurtoDaSofia(mot, motAte) : !btO ? 'Sofia não atende este paciente' : modo === 'ativa' ? 'Sofia atendendo' : (cel && /volta sozinha/.test(ass) ? 'Sofia pausada: volta quando você resolver' : 'Sofia pausada');
    var st2 = pl.firstChild, ac2 = pl.lastChild, t2 = modo === 'ativa' ? 'Pausar a Sofia' : (txt(btO) || 'Devolver para a Sofia');
    var tit = fx ? fx.querySelector('.dd-tit') : null, sub2 = fx ? fx.querySelector('.dd-sub') : null, longo = (tit ? txt(tit) : '') + (sub2 && modo !== 'ativa' ? ' ' + txt(sub2) : '');
    if (st2.getAttribute('title') !== longo) { if (longo) st2.setAttribute('title', longo); else st2.removeAttribute('title'); }
    if (pl.hasAttribute('data-fixo') === !!btO) { if (btO) pl.removeAttribute('data-fixo'); else pl.setAttribute('data-fixo', ''); } // sem botão (a Sofia não atende este paciente): só o texto, sem o botão redondo
    if (st2.textContent !== t1) st2.textContent = t1;
    if (ac2.getAttribute('title') !== t2) { ac2.setAttribute('title', t2); ac2.setAttribute('aria-label', t2); }
    if (cabW && cabW.getAttribute(WAP_SM) !== modo) cabW.setAttribute(WAP_SM, modo);
  }
  // fora das 24 h a pílula inteira vale como o botão «Escolher modelo»: o clique em qualquer parte dela clica no botão de modelos que está visível (nunca envia nada)
  function abrirModeloDaPilula(t){
    if (document.documentElement.getAttribute(WAP) !== '1' || !t.closest) return;
    var topo = t.closest('.reply-box__top'); if (!topo || !topo.querySelector('.cursor-not-allowed')) return;
    if (t.closest('[data-dd-wa-modelo-nativo],[data-dd-modelos]')) return;
    var bs = document.querySelectorAll('.reply-box [data-dd-wa-modelo-nativo], .reply-box [data-dd-modelos]');
    for (var i = 0; i < bs.length; i++) if (bs[i].offsetWidth > 0) { if (bs[i].click) bs[i].click(); return; }
  }

  // ── CELULAR («WhatsApp Web» ligado, tela < 768 px): o toque que faz o app do celular — tudo no MESMO ouvinte de clique do modo (nenhum ouvinte novo), só com a aparência ligada ──────────
  // 1) o botão de enviar, vazio, é o microfone: o toque nele clica no microfone original (que o CSS esconde)
  // 2) tocar na foto ou no nome (no topo) abre os dados do contato; 3) tocar no número de envio troca para o outro número (a barra mostra só o escolhido)
  function visualWap(){ return document.documentElement.getAttribute(WAP) === '1'; }
  function gravarAudioDoEnviar(e, t){
    var rw = t.closest('.right-wrap'); if (!rw || !rw.querySelector || !rw.closest || !rw.closest('.reply-box')) return false;
    var sb = rw.querySelector('button[type="submit"]'); if (!sb || !sb.disabled) return false;
    var bs = document.querySelectorAll('.reply-box .left-wrap button');
    for (var i = 0; i < bs.length; i++) if (bs[i].querySelector && bs[i].querySelector('.i-ph-microphone')) { if (e.preventDefault) e.preventDefault(); if (bs[i].click) bs[i].click(); return true; }
    return false;
  }
  function filhoDireto(pai, no){ var n = no; while (n && n.parentNode !== pai) n = n.parentNode; return n || null; }
  function abrirContatoDoCelular(e, t){
    if (!telaDeCelular()) return false;
    var cab = t.closest('[' + WAP_CAB + ']'); if (!cab) return false;
    var lado = filhosEl(cab)[0]; if (!lado || filhoDireto(cab, t) !== lado) return false;
    if (t.closest('button, a, [' + WAP_SOFIA + ']')) return false;
    var is = document.querySelectorAll('.i-ph-user-bold');
    for (var i = 0; i < is.length; i++) { var bt = is[i].closest ? is[i].closest('button') : null; if (bt && String(bt.className).indexOf('!rounded-full') >= 0) { if (e.preventDefault) e.preventDefault(); if (e.stopPropagation) e.stopPropagation(); /* o nome também abre/fecha o painel no Chatwoot: sem parar o toque, os dois cliques se anulam */ if (bt.click) bt.click(); return true; } }
    return false;
  }
  // a tela «Dados do contato» do celular (o painel do contato em tela cheia): o botão «Tarefas» entre Ligar e Editar, a chave «Registros automáticos» e o telefone no jeito do Android.
  // O botão Tarefas fecha o painel e clica na aba Tarefas da conversa (o clique espera ~250 ms, contados por data, sem timer)
  var WAP_BT = 'data-wap-bt', WAP_CT = 'data-wap-ct', tarefasDesde = 0;
  function abaTarefas(){ var l = document.querySelectorAll('.conversation-details-wrap > div.border-b.h-10 li a'); for (var i = 0; i < l.length; i++) if (/Tarefas/.test(txt(l[i]))) return l[i]; return null; }
  function tentarTarefas(){
    if (!tarefasDesde) return;
    var d = Date.now() - tarefasDesde; if (d > 5000) { tarefasDesde = 0; return; }
    if (d < 250) return;
    var a = abaTarefas(); if (a) { tarefasDesde = 0; if (a.click) a.click(); }
  }
  function irParaTarefas(){
    tarefasDesde = Date.now();
    if (typeof requestAnimationFrame !== 'function') return;
    var n = 0; (function volta(){ try { tentarTarefas(); } catch (x) {} if (tarefasDesde && ++n < 400) requestAnimationFrame(volta); })();
  }
  function criarBotaoTarefas(pn){
    var b = document.createElement('button'); b.type = 'button'; b.setAttribute(WAP_BT, 'tarefas'); b.setAttribute('aria-label', 'Tarefas'); b.title = 'Tarefas';
    b.addEventListener('click', function(ev){
      if (ev && ev.preventDefault) ev.preventDefault(); if (ev && ev.stopPropagation) ev.stopPropagation();
      var f = pn.querySelector('button[aria-label="Fechar"]'); if (f && f.click) f.click();
      irParaTarefas();
    });
    return b;
  }
  function criarChaveRegistros(){
    var ct = document.createElement('div'); ct.setAttribute(WAP_CT, '1');
    var lb = document.createElement('label'); lb.setAttribute('role', 'switch'); lb.setAttribute('tabindex', '0'); lb.setAttribute('aria-checked', 'false');
    var ic = document.createElement('i'); ic.setAttribute('aria-hidden', 'true');
    var nome = document.createElement('b'); nome.appendChild(document.createTextNode('Registros automáticos'));
    var peq = document.createElement('small'); peq.textContent = 'Agenda, régua e robôs no meio da conversa'; nome.appendChild(peq);
    var sw = document.createElement('span'); sw.className = 'sw'; sw.setAttribute('aria-hidden', 'true');
    lb.appendChild(ic); lb.appendChild(nome); lb.appendChild(sw); ct.appendChild(lb);
    var alterna = function(ev){ if (ev && ev.preventDefault) ev.preventDefault(); var r = document.querySelector('[data-dd-wa-reg-btn]'); if (r && r.click) r.click(); };
    lb.addEventListener('click', alterna);
    lb.addEventListener('keydown', function(ev){ if (ev && (ev.key === 'Enter' || ev.key === ' ')) alterna(ev); });
    return ct;
  }
  function marcarContato(){
    tentarTarefas();
    var pn = telaDeCelular() ? document.querySelector('section > div.max-w-sm.fixed') : null; if (!pn) return;
    var ic = pn.querySelector('.i-ph-chat-circle-dots'), linha = ic && ic.closest ? ic.closest('div.w-full') : null;
    if (linha && !linha.querySelector('[' + WAP_BT + '="tarefas"]')) {
      var b = criarBotaoTarefas(pn), lg = linha.querySelector('[data-dd-wa-ligar]'), pai = lg && lg.parentNode;
      if (pai && pai.parentNode === linha) linha.insertBefore(b, pai.nextSibling || null); else linha.appendChild(b);
    }
    var rb = document.querySelector('[data-dd-wa-reg-btn]'), ct = pn.querySelector('[' + WAP_CT + ']');
    if (rb && !ct) { var cab = pn.querySelector('[channel-type]'); if (cab && cab.parentNode) { ct = criarChaveRegistros(); cab.parentNode.insertBefore(ct, cab.nextSibling || null); } }
    if (ct && rb) {
      var on = rb.getAttribute('aria-pressed') === 'true';
      if (ct.hasAttribute('data-on') !== on) { if (on) ct.setAttribute('data-on', ''); else ct.removeAttribute('data-on'); }
      var lbl = ct.firstChild; if (lbl && lbl.getAttribute && lbl.getAttribute('aria-checked') !== String(on)) lbl.setAttribute('aria-checked', String(on));
    }
    var tel = pn.querySelector('[channel-type] a[href^="tel:"] span'), tn = tel && tel.firstChild;
    if (tn && tn.nodeType === 3) { var f = APAR.fonePt(tn.nodeValue); if (f !== tn.nodeValue) tn.nodeValue = f; }
  }
  // o app instalável: o Chatwoot serve um manifesto de «Chatwoot» azul, sem ícone grande. SÓ com o visual «WhatsApp Web» ligado, o link troca para o manifesto do «Doutor Digital Atende» (servido pelo nosso servidor, com CORS
  // só para as origens do Chatwoot), e entram o ícone e o título da Apple. Em «Atual» nada muda; ao voltar para «Atual» (limparAparencia) tudo volta ao que o Chatwoot tinha.
  var appFeito = false, appOrig = null;
  function instalarApp(){
    if (appFeito || !AGENTE || !document.head || !document.querySelector || !visualWap()) return;
    appFeito = true;
    appOrig = { lk: null, lkNovo: false, hrefLk: null, crossLk: null, ics: [], alNovo: null, mt: null, mtNovo: false, mtTxt: null };
    var url = AGENTE + '/funil/app.webmanifest?o=' + encodeURIComponent(location.origin);
    var lk = document.querySelector('link[rel="manifest"]');
    if (!lk) { lk = document.createElement('link'); lk.setAttribute('rel', 'manifest'); document.head.appendChild(lk); appOrig.lkNovo = true; }
    else { appOrig.hrefLk = lk.getAttribute('href'); appOrig.crossLk = lk.getAttribute('crossorigin'); }
    appOrig.lk = lk;
    lk.setAttribute('crossorigin', 'anonymous'); lk.setAttribute('href', url);
    var ic = AGENTE + '/funil/app-icone/180.png', ts = document.querySelectorAll('link[rel="apple-touch-icon"]');
    if (ts.length) { for (var i = 0; i < ts.length; i++) { appOrig.ics.push({ el: ts[i], href: ts[i].getAttribute('href'), sizes: ts[i].getAttribute('sizes') }); ts[i].setAttribute('href', ic); ts[i].removeAttribute('sizes'); } }
    else { var al = document.createElement('link'); al.setAttribute('rel', 'apple-touch-icon'); al.setAttribute('href', ic); document.head.appendChild(al); appOrig.alNovo = al; }
    var mt = document.querySelector('meta[name="apple-mobile-web-app-title"]');
    if (!mt) { mt = document.createElement('meta'); mt.setAttribute('name', 'apple-mobile-web-app-title'); document.head.appendChild(mt); appOrig.mtNovo = true; }
    else appOrig.mtTxt = mt.getAttribute('content');
    appOrig.mt = mt;
    mt.setAttribute('content', 'DD Atende');
  }
  // volta ao manifesto, ao ícone da Apple e ao título que a página tinha antes (e apaga o que nós criamos)
  function desfazerApp(){
    if (!appFeito || !appOrig) return;
    var o = appOrig; appFeito = false; appOrig = null;
    if (o.lk) {
      if (o.lkNovo) { if (o.lk.parentNode) o.lk.parentNode.removeChild(o.lk); }
      else { if (o.hrefLk === null) o.lk.removeAttribute('href'); else o.lk.setAttribute('href', o.hrefLk); if (o.crossLk === null) o.lk.removeAttribute('crossorigin'); else o.lk.setAttribute('crossorigin', o.crossLk); }
    }
    for (var i = 0; i < o.ics.length; i++) { var x = o.ics[i]; if (x.href === null) x.el.removeAttribute('href'); else x.el.setAttribute('href', x.href); if (x.sizes !== null) x.el.setAttribute('sizes', x.sizes); }
    if (o.alNovo && o.alNovo.parentNode) o.alNovo.parentNode.removeChild(o.alNovo);
    if (o.mt) { if (o.mtNovo) { if (o.mt.parentNode) o.mt.parentNode.removeChild(o.mt); } else if (o.mtTxt === null) o.mt.removeAttribute('content'); else o.mt.setAttribute('content', o.mtTxt); }
  }

  // ── APARÊNCIA «WhatsApp Web» (para todos desde 11/12; o CSS e as regras puras estão em chatwoot-aparencia-wa.ts) ───────────────────────────────────────────────
  // Liga para TODOS nas contas do modo (João, 11/12/2026: «novo para todos, sem volta»): não há mais a chave «Atual | WhatsApp Web», e o «dd-aparencia» guardado
  // por quem escolheu antes (inclusive «atual») não conta. Ligado = o atributo data-dd-wap no <html>, a busca em pílula, o cabeçalho e o rabinho do 1º balão de cada sequência.
  // O item «Aparência» continua DENTRO do menu do perfil (ul.n-dropdown-body), logo depois de «Alterar Tema», só para guardar a chave «Tema: Claro | Escuro» e o «Instalar no celular».
  // Só marcas e 2 nós nossos (a busca e o item do menu); nada é gravado no Chatwoot. O tema escuro do Chatwoot (body.dark) não recebe o visual: ele foi desenhado para fundo claro.
  var WAP = 'data-dd-wap', WAP_BUSCA = 'data-wap-busca', WAP_MENU = 'data-wap-menu', WAP_CAB = 'data-wap-cab', WAP_RABO = 'data-wap-rabo', WAP_INICIO = 'data-wap-inicio';
  function temaEscuro(){ var b = document.body; return !!(b && b.classList && b.classList.contains('dark')); }
  function aparenciaLigada(){ return !temaEscuro(); }
  function lupaWap(){
    var NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '20'); svg.setAttribute('height', '20'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
    p.setAttribute('fill', '#54656f'); p.setAttribute('d', 'M15.9 14.3H15l-.3-.3c1-1.1 1.6-2.7 1.6-4.3 0-3.7-3-6.7-6.7-6.7S3 6 3 9.7s3 6.7 6.7 6.7c1.6 0 3.2-.6 4.3-1.6l.3.3v.8l5.1 5.1 1.5-1.5-5-5.2zm-6.2 0c-2.6 0-4.6-2.1-4.6-4.6s2.1-4.6 4.6-4.6 4.6 2.1 4.6 4.6-2 4.6-4.6 4.6z');
    svg.appendChild(p); return svg;
  }
  // o clique abre a busca NATIVA do Chatwoot (o link «Pesquisar» da barra); só existe no visual WhatsApp
  function abrirBuscaNativa(){ var a = document.querySelector('aside a[href*="search"]'); if (a && a.click) a.click(); }
  function criarBuscaWap(){
    var b = document.createElement('div'); b.setAttribute(WAP_BUSCA, '1'); b.setAttribute('role', 'button'); b.setAttribute('tabindex', '0'); b.setAttribute('aria-label', 'Pesquisar ou começar uma nova conversa');
    var t = document.createElement('span'); t.textContent = 'Pesquisar ou começar uma nova conversa';
    b.appendChild(lupaWap()); b.appendChild(t);
    b.addEventListener('click', abrirBuscaNativa);
    b.addEventListener('keydown', function(e){ if (e && (e.key === 'Enter' || e.key === ' ')) { if (e.preventDefault) e.preventDefault(); abrirBuscaNativa(); } });
    return b;
  }
  function marcarAparencia(){
    // o cabeçalho de verdade da conversa (o filho da coluna que tem o nome do contato; a faixa «Pausar a Sofia» não é cabeçalho)
    var wrap = document.querySelector('.conversation-details-wrap');
    if (wrap && wrap.childNodes) for (var i = 0; i < wrap.childNodes.length; i++) {
      var f = wrap.childNodes[i];
      if (f.hasAttribute && !f.hasAttribute('data-dd-pausar') && f.querySelector && f.querySelector('span.text-sm.font-medium.truncate')) { if (!f.hasAttribute(WAP_CAB)) f.setAttribute(WAP_CAB, ''); break; }
    }
    var lw = document.querySelector('.conversations-list-wrap');
    if (lw && lw.querySelector && !lw.querySelector('[' + WAP_BUSCA + ']')) { var cab = lw.firstElementChild; if (cab) lw.insertBefore(criarBuscaWap(), cab.nextSibling || null); }
    try { marcarCanais(); } catch (e) {}
    try { garantirClaro(); } catch (e) {}
    try { marcarPrevias(); } catch (e) {}
    try { marcarReacoes(); } catch (e) {}
    try { marcarApagadas(); } catch (e) {}
    try { marcarSeta(); } catch (e) {}
    try { marcarSofiaCabecalho(); } catch (e) {}
    try { marcarContato(); } catch (e) {}
    // rabinho no 1º balão de cada sequência (do mesmo lado) e no 1º do dia
    var cs = document.querySelectorAll('ul.conversation-panel > .message-bubble-container'), vis = [], itens = [];
    for (var k = 0; k < cs.length; k++) {
      var c = cs[k]; if (c.offsetParent === null) continue;
      var cl = c.classList, dir = cl && cl.contains('justify-end') ? 'd' : cl && cl.contains('justify-start') ? 'e' : 'c';
      vis.push(c); itens.push({ dir: dir, dia: c.hasAttribute('data-dd-dia') });
    }
    var rabos = APAR.rabos(itens);
    for (var j = 0; j < vis.length; j++) {
      var cj = vis[j], bal = cj.querySelector ? cj.querySelector('.left-bubble, .right-bubble') : null, novo = rabos[j];
      if (bal && bal.hasAttribute(WAP_RABO) !== novo) { if (novo) bal.setAttribute(WAP_RABO, ''); else bal.removeAttribute(WAP_RABO); }
      if (cj.hasAttribute(WAP_INICIO) !== novo) { if (novo) cj.setAttribute(WAP_INICIO, ''); else cj.removeAttribute(WAP_INICIO); }
    }
  }
  // MENSAGEM APAGADA: o Chatwoot marca content_attributes.deleted e escreve o texto dele («Esta mensagem foi excluída»); aqui só se marca o contêiner (eu = a nossa, ele = a que chegou) e o CSS troca o texto, como no WhatsApp
  function marcarApagadas(){
    var chat = conversa(), ms = chat && Array.isArray(chat.messages) ? chat.messages : [], desejo = {}, i;
    for (i = 0; i < ms.length; i++) {
      var m = ms[i]; if (!m || !m.content_attributes || !m.content_attributes.deleted) continue;
      var c = document.getElementById('message' + m.id), v = Number(m.message_type) === 1 || Number(m.message_type) === 3 ? 'eu' : 'ele';
      if (!c) continue;
      desejo[m.id] = true; if (c.getAttribute(WAP_APAGADA) !== v) c.setAttribute(WAP_APAGADA, v);
    }
    var marcadas = document.querySelectorAll('[' + WAP_APAGADA + ']');
    for (i = 0; i < marcadas.length; i++) if (!desejo[marcadas[i].id ? marcadas[i].id.replace('message', '') : '']) marcadas[i].removeAttribute(WAP_APAGADA);
  }
  // SETINHA ⌄ no balão (15/12): um <button> nosso, filho do balão, que no clique dispara o «contextmenu» do próprio Chatwoot no TEXTO do balão (o Chatwoot ignora o evento no balão em si, em <a>, <img> e no que tem skip-context-menu; no texto abre
  // o menu nativo: Responder, Copiar, Traduzir…). Só nasce onde há texto (.prose): áudio, imagem e anexo sem texto ficam sem setinha, porque lá o menu não abriria. Não escreve nada no Chatwoot além de abrir o menu dele
  // o ÚLTIMO texto do balão (a citação da mensagem respondida vem antes do texto da própria mensagem: o menu tem de abrir para esta, não para a citada)
  function textoDoBalao(b){
    if (!b || !b.querySelector) return null;
    var l = b.querySelectorAll ? b.querySelectorAll('.prose p, span.prose') : [];
    return l.length ? l[l.length - 1] : b.querySelector('.prose');
  }
  function abrirMenuDoBalao(ev){
    if (ev && ev.preventDefault) ev.preventDefault(); if (ev && ev.stopPropagation) ev.stopPropagation();
    var seta = ev && ev.currentTarget, alvo = textoDoBalao(seta && seta.parentNode); if (!alvo || !alvo.dispatchEvent || typeof MouseEvent !== 'function') return;
    var r = seta.getBoundingClientRect ? seta.getBoundingClientRect() : { left: 0, bottom: 0 };
    // o Chatwoot não abre o menu com texto selecionado (getSelection): a seleção sai antes
    try { var sel = window.getSelection && window.getSelection(); if (sel && sel.removeAllRanges) sel.removeAllRanges(); } catch (e) {}
    alvo.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left, clientY: r.bottom, button: 2, buttons: 2, view: window }));
  }
  function marcarSeta(){
    var bs = document.querySelectorAll('.message-bubble-container [data-bubble-name]');
    for (var i = 0; i < bs.length; i++) {
      // sem setinha em: mensagem apagada (não tem Responder/Copiar) e NOTA PRIVADA (balão amarelo). Na nota o botão viraria o último filho do balão e a regra que esconde a linha «10:00 🔒» (>div:last-child:not(:first-child)) deixaria de valer
      var b = bs[i], s = null, fs = filhosEl(b), nota = !!(b.classList && b.classList.contains && b.classList.contains('bg-n-solid-amber'));
      var tem = !nota && !!textoDoBalao(b) && !(b.closest && b.closest('[' + WAP_APAGADA + ']'));
      for (var k = 0; k < fs.length; k++) if (fs[k].hasAttribute(WAP_SETA)) { s = fs[k]; break; }
      if (tem && !s) {
        s = document.createElement('button'); s.type = 'button'; s.setAttribute(WAP_SETA, ''); s.setAttribute('aria-label', 'Mais opções da mensagem'); s.title = 'Mais opções';
        s.addEventListener('click', abrirMenuDoBalao); b.appendChild(s);
      } else if (!tem && s && s.parentNode) s.parentNode.removeChild(s);
    }
  }
  function limparAparencia(){
    var h = document.documentElement; h.removeAttribute(WAP);
    var nos = document.querySelectorAll('[' + WAP_BUSCA + ']'); for (var i = 0; i < nos.length; i++) if (nos[i].parentNode) nos[i].parentNode.removeChild(nos[i]);
    var ms = document.querySelectorAll('[' + WAP_MENU + '],[' + WAP_INST + ']'); for (var j = 0; j < ms.length; j++) if (ms[j].parentNode) ms[j].parentNode.removeChild(ms[j]);
    var marcas = document.querySelectorAll('[' + WAP_CAB + '],[' + WAP_RABO + '],[' + WAP_INICIO + ']');
    for (var k = 0; k < marcas.length; k++) { marcas[k].removeAttribute(WAP_CAB); marcas[k].removeAttribute(WAP_RABO); marcas[k].removeAttribute(WAP_INICIO); }
    limparCanais();
    tarefasDesde = 0;
    desfazerApp();
    if (l3Ativo) { l3Ativo = false; limparLote3(); }
    if (mdAtivo) { mdAtivo = false; limparMidia(); }
    if (pcAtivo) { pcAtivo = false; limparPc(); }
    if (tmAtivo) { tmAtivo = false; limparTema(); }
    if (apAtivo) { apAtivo = false; try { limparAperfeicoar(); } catch (e) {} }
    if (feAtivo) { feAtivo = false; try { limparFiltros(); } catch (e) {} }
    if (anAtivo) { anAtivo = false; try { limparAnima(); } catch (e) {} }
    if (ntAtivo) { ntAtivo = false; try { limparNotas(); } catch (e) {} }
    if (rsAtivo) { rsAtivo = false; try { limparResp(); } catch (e) {} }
    if (p2Ativo) { p2Ativo = false; try { limparPacote2(); } catch (e) {} }
    if (psAtivo) { psAtivo = false; limparPesquisa(); }

    var cs2 = document.querySelectorAll('[' + WAP_BT + '],[' + WAP_CT + ']'); for (var w = 0; w < cs2.length; w++) if (cs2[w].parentNode) cs2[w].parentNode.removeChild(cs2[w]);
  }
  // o item «Aparência» do menu do perfil: um <li> vazio que a chave «Tema: Claro | Escuro» (chatwoot-aparencia-tema.ts) preenche; vazio, o CSS o esconde.
  // A chave «Atual | WhatsApp Web» saiu em 11/12/2026 (João: «novo para todos, sem volta»).
  function criarChave(){
    var li = document.createElement('li'); li.setAttribute(WAP_MENU, '1'); li.className = 'n-dropdown-item'; li.style.listStyle = 'none';
    return li;
  }
  // «Instalar no celular»: um item DENTRO do menu do perfil, logo depois da chave Aparência (nenhum botão novo na tela).
  // Android/Chrome: guarda o evento «beforeinstallprompt» e abre o convite de instalação no clique. iPhone/Safari não tem o evento: o item mostra o aviso curto de como adicionar à tela de início.
  // Já instalado (tela cheia, sem barra do navegador) ou sem suporte: o item não aparece
  var WAP_INST = 'data-wap-instalar', eventoInstalar = null, instalouAgora = false;
  function jaInstalado(){ try { return !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || (window.navigator && window.navigator.standalone === true) || instalouAgora; } catch (e) { return false; } }
  function noIos(){ var n = window.navigator || {}; return APAR.ehIos(n.userAgent, n.platform, n.maxTouchPoints); }
  function podeInstalar(){ return visualWap() && !jaInstalado() && (!!eventoInstalar || noIos()); }
  function antesDeInstalar(e){ if (!ligado() || !visualWap()) return; if (e && e.preventDefault) e.preventDefault(); eventoInstalar = e; }
  function depoisDeInstalar(){ instalouAgora = true; eventoInstalar = null; }
  function iconeBaixar(){
    var NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), d = ['M12 3v12', 'M7 11l5 5 5-5', 'M5 21h14'];
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '16'); svg.setAttribute('height', '16'); svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
    d.forEach(function(x){ var p = document.createElementNS(NS, 'path'); p.setAttribute('d', x); svg.appendChild(p); });
    return svg;
  }
  function criarItemInstalar(){
    var li = document.createElement('li'); li.setAttribute(WAP_INST, '1'); li.className = 'n-dropdown-item'; li.style.listStyle = 'none';
    var b = document.createElement('button'); b.type = 'button'; b.className = 'lin';
    var t = document.createElement('span'); t.textContent = 'Instalar no celular'; b.appendChild(iconeBaixar()); b.appendChild(t);
    var aviso = document.createElement('small'); aviso.setAttribute('role', 'status'); aviso.hidden = true; aviso.textContent = 'Toque em Compartilhar ⬆ e depois em "Adicionar à Tela de Início"';
    b.addEventListener('click', function(ev){
      if (ev && ev.stopPropagation) ev.stopPropagation();
      var e0 = eventoInstalar;
      if (e0) {
        eventoInstalar = null; // o convite só vale uma vez
        try { e0.prompt(); var r = e0.userChoice; if (r && r.then) r.then(function(x){ if (x && x.outcome === 'accepted') instalouAgora = true; }).catch(function(){}); } catch (x) {}
      } else aviso.hidden = !aviso.hidden;
    });
    li.appendChild(b); li.appendChild(aviso);
    return li;
  }
  function marcarInstalar(ul){
    var fs = ul.childNodes, it = null, ch = null;
    for (var k = 0; k < fs.length; k++) { var f = fs[k]; if (f.hasAttribute && f.hasAttribute(WAP_INST)) it = f; else if (f.hasAttribute && f.hasAttribute(WAP_MENU)) ch = f; }
    var pode = podeInstalar();
    if (it && !pode) { ul.removeChild(it); return; }
    if (!it && pode && ch) ul.insertBefore(criarItemInstalar(), ch.nextSibling || null);
  }
  // devolve true quando o menu do perfil está na tela com o item dentro (sem o visual, como no tema escuro do Chatwoot, o item não entra)
  function menuAparencia(){
    if (!aparenciaLigada()) return false;
    var uls = document.querySelectorAll('ul.n-dropdown-body'), achou = false;
    for (var i = 0; i < uls.length; i++) {
      var ul = uls[i], fs = ul.childNodes, tema = null, tem = false;
      for (var k = 0; k < fs.length; k++) { var f = fs[k]; if (f.hasAttribute && f.hasAttribute(WAP_MENU)) tem = true; else if (!tema && /Alterar Tema/.test(txt(f))) tema = f; }
      if (tem) { achou = true; marcarInstalar(ul); continue; }
      if (!tema) continue; // outro menu (não é o do perfil)
      ul.insertBefore(criarChave(), tema.nextSibling || null); achou = true; marcarInstalar(ul);
    }
    return achou;
  }
  function atualizarAparencia(){
    var h = document.documentElement, liga = aparenciaLigada();
    if (liga) { if (h.getAttribute(WAP) !== '1') h.setAttribute(WAP, '1'); marcarAparencia(); }
    else if (h.hasAttribute(WAP) || document.querySelector('[' + WAP_BUSCA + ']')) limparAparencia();
    menuAparencia();
  }
  // o menu do perfil é desenhado DEPOIS do clique no avatar: confere a cada quadro de tela (até ~330 ms) até a chave entrar; o laço de 1 s também confere. Sem timer, sem observar o DOM do Chatwoot
  function cliqueAparencia(){
    if (!ligado() || typeof requestAnimationFrame !== 'function') return;
    var n = 0;
    (function volta(){ try { if (menuAparencia()) return; } catch (e) {} if (++n < 20) requestAnimationFrame(volta); })();
  }

  function passar(){
    escolhaDaUrl();
    var on = ligado(), html = document.documentElement;
    if (on) {
      garantirEstilo();
      if (html.getAttribute(ATRIBUTO) !== '1') html.setAttribute(ATRIBUTO, '1');
      if (!estava) fechou = false;
      fecharGaveta();
      try { marcarLayout(); } catch (e) {}
      try { marcarRegistros(); } catch (e) {}
      try { marcarMensagens(); } catch (e) {}
      try { marcarEnviar(); } catch (e) {}
      try { atualizarFim(); } catch (e) {}
      try { atualizarAmplo(); } catch (e) {}
      try { marcarSimples(); } catch (e) {}
      try { marcarGaveta(); } catch (e) {}
      try { marcarModeloNativo(); } catch (e) {}
      try { marcarAviso24(); } catch (e) {}
      try { marcarAvisoAssinatura(); } catch (e) {}
      try { atualizarFiltros(); } catch (e) {}
      try { contarResponder(); pintarContador(); } catch (e) {}
      try { atualizarNumeros(); } catch (e) {}
      try { marcarNaoSaiu(); } catch (e) {}
      try { atualizarMotivoFalha(); } catch (e) {}
      try { marcarNomes(); } catch (e) {}
      try { atualizarMenu(); } catch (e) {}
      try { marcarNotas(); } catch (e) {}
      try { atualizarModal(); } catch (e) {}
      try { marcarTopoCabecalho(); } catch (e) {}
      try { posicionarFerramentas(); } catch (e) {}
      try { marcarCabecalhoLinha(); } catch (e) {}
      try { atualizarEtapa(); } catch (e) {}
      try { marcarConsulta(); } catch (e) {}
      try { atualizarPasso(); } catch (e) {}
      try { if (desfBarra && !desfBarra.hidden) posicionarDesfazer(); } catch (e) {}
      try { relogioNaLista(); } catch (e) {}
      try { atualizarAparencia(); } catch (e) {} // ANTES do app: é ela que liga o data-dd-wap de que o app precisa (senão a troca do manifesto atrasa 1 s)
      try { instalarApp(); } catch (e) {}
      try { atualizarLote3(); } catch (e) {}
      try { atualizarMidia(); } catch (e) {}
      try { atualizarPc(); } catch (e) {}
      try { atualizarTema(); } catch (e) {}
      try { atualizarAperfeicoar(); } catch (e) {}
      try { atualizarFiltrosEtapa(); } catch (e) {}
      try { atualizarAnima(); } catch (e) {}
      try { atualizarNotas(); } catch (e) {}
      try { atualizarResp(); } catch (e) {}
      try { atualizarPacote2(); } catch (e) {}
      try { atualizarVenda(); } catch (e) {}
      try { atualizarRestos(); } catch (e) {}
      // a lupa e a medida da barra Etapa/Tarefas nascem aqui, DEPOIS de atualizarEtapa(): quando a medida muda (lupa nova, grupo Resolver/Arquivar mais largo ou mais estreito) o «Tarefas» se move, então a Etapa é refeita na mesma volta
      // (sem pintura no meio) em vez de ficar 1 s por cima do «Tarefas»
      try { if (atualizarPesquisa()) atualizarEtapa(); } catch (e) {}
    } else if (html.hasAttribute(ATRIBUTO)) { html.removeAttribute(ATRIBUTO); html.removeAttribute('data-dd-wa-exp'); try { limparMarcas(); } catch (e) {} try { if (l3Ativo) { l3Ativo = false; limparLote3(); } } catch (e) {} try { if (mdAtivo) { mdAtivo = false; limparMidia(); } } catch (e) {} try { if (pcAtivo) { pcAtivo = false; limparPc(); } } catch (e) {} try { if (tmAtivo) { tmAtivo = false; limparTema(); } } catch (e) {} try { if (psAtivo) { psAtivo = false; limparPesquisa(); } } catch (e) {} try { if (apAtivo) { apAtivo = false; limparAperfeicoar(); } } catch (e) {} try { if (feAtivo) { feAtivo = false; limparFiltros(); } } catch (e) {} try { if (rxAtivo) { rxAtivo = false; limparRestos(); } } catch (e) {} try { if (anAtivo) { anAtivo = false; limparAnima(); } } catch (e) {} try { if (ntAtivo) { ntAtivo = false; limparNotas(); } } catch (e) {} try { if (rsAtivo) { rsAtivo = false; limparResp(); } } catch (e) {} try { if (p2Ativo) { p2Ativo = false; limparPacote2(); } } catch (e) {} try { if (vdAtivo) { vdAtivo = false; limparVenda(); } } catch (e) {} }
    estava = on;
    fimDaPassada();
  }
  try {
    document.addEventListener('keydown', tecladoEnxuto, true); // antes do «teclado»: o Esc da janela de tarefas e o Enter da nota são dela
    document.addEventListener('keydown', teclado, true);
    document.addEventListener('click', cliqueNaoSaiu, true);
    document.addEventListener('click', clicou, true);
    document.addEventListener('click', cliqueEnxuto, true);
    document.addEventListener('mouseover', sobreIcone, true);
    document.addEventListener('mouseout', esconderDica, true);
    document.addEventListener('focusin', focoNoIcone, true);
    document.addEventListener('focusout', focoSaiu, true);
    document.addEventListener('scroll', function(e){ var a = e.target; if (ligado() && a && a.classList && a.classList.contains('conversation-panel')) { try { atualizarFim(); } catch (x) {} try { dataFlutuante(a); } catch (x) {} } }, { capture: true, passive: true });
  } catch (e) {}
  try { if (window.addEventListener) window.addEventListener('message', avisoDoPainel, false); } catch (e) {}
  try { if (window.addEventListener) { window.addEventListener('beforeinstallprompt', antesDeInstalar, false); window.addEventListener('appinstalled', depoisDeInstalar, false); } } catch (e) {}
  // uma checagem barata por segundo (endereço, um atributo e as marcas das mensagens): nada de observar o DOM inteiro do Chatwoot
  // o estado do observador nasce ANTES da 1ª passada: o «var … obsRota = false» ficava depois dela e zerava a marca «o gancho da rota já entrou» (o afterEach era registrado 2 vezes)
  var obsPendente = false, obsUltima = 0, obsMO = null, obsRota = false, OBS_JANELA = 100;
  setInterval(passar, 1000);
  passar();
  // REAGE NA HORA: o laço de 1 s sozinho deixava tudo o que o modo desenha (botões Ligar/Conversa do painel do contato, mídia, transcrição, etiquetas...) nascer até 1 s depois de o Vue
  // desenhar, e a tela aparecia crua e «pulava» («às vezes demora para a injeção funcionar»; medido: 730 a 970 ms depois do clique no perfil). Agora um observador de entrada e saída de nós pede UMA passada
  // no próximo quadro (o requestAnimationFrame roda antes da pintura: as marcas entram antes de a pessoa ver a tela crua). O laço de 1 s continua sendo a rede de segurança.
  // Trava contra laço: (1) no máximo uma passada pendente; (2) se a última passada foi há menos de 100 ms, espera o fim da janela; (3) a passada termina descartando (takeRecords) as mudanças que
  // ela mesma fez, então ela nunca chama a si mesma; sem characterData e sem attributes (só childList + subtree).
  function passadaDoQuadro(){ obsPendente = false; try { passar(); } catch (e) {} }
  function agendarPassada(){
    if (obsPendente) return; obsPendente = true;
    var espera = OBS_JANELA - (Date.now() - obsUltima);
    var quadro = function(){ if (typeof requestAnimationFrame === 'function') requestAnimationFrame(passadaDoQuadro); else passadaDoQuadro(); };
    if (espera > 0 && typeof setTimeout === 'function') setTimeout(quadro, espera); else quadro();
  }
  // o fim de toda passada (do laço ou do observador): marca a hora e joga fora o que a própria passada mexeu na tela; liga o gancho da troca de rota assim que o roteador existir
  function fimDaPassada(){
    obsUltima = Date.now();
    try { if (obsMO) obsMO.takeRecords(); } catch (e) {}
    if (!obsRota) {
      try {
        var app = document.getElementById('app'), vue = app && app.__vue_app__, rt = vue && vue.config && vue.config.globalProperties && vue.config.globalProperties.$router;
        if (rt && rt.afterEach) { rt.afterEach(function(para, de){ try { anRota(para, de); } catch (e) {} agendarPassada(); }); obsRota = true; }
      } catch (e) {}
    }
  }
  try {
    if (typeof MutationObserver === 'function' && document.body) {
      obsMO = new MutationObserver(function(){ if (estava || ligado()) agendarPassada(); });
      obsMO.observe(document.body, { childList: true, subtree: true });
    }
  } catch (e) {}
})();`;

/** O JavaScript do modo WhatsApp, pronto para ir no `menu.js`; VAZIO sem `CHATWOOT_MODO_WHATSAPP_CONTAS` (o menu.js então não muda um byte). */
export function modoWhatsappJs(env: NodeJS.ProcessEnv = process.env, agente = ''): string {
  const contas = modoWhatsappContas(env);
  if (contas.length === 0) return '';
  // JSON dentro de <script>: «<» escapado para o CSS/ids nunca fecharem a tag por acidente
  const seguro = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');
  return MODO_JS.split('__CONTAS__').join(seguro(contas)).split('__CSS__').join(seguro(CSS_MODO_WHATSAPP + '\n' + CSS_APARENCIA_WA + '\n' + CSS_LOTE3 + '\n' + CSS_MIDIA + '\n' + CSS_PC + '\n' + CSS_TEMA + '\n' + CSS_PESQUISA + '\n' + CSS_APERFEICOAR + '\n' + CSS_FILTROS + '\n' + CSS_ANIMA + '\n' + CSS_NOTAS + '\n' + CSS_RESP + '\n' + CSS_MENU_ETAPAS + '\n' + CSS_PACOTE2 + '\n' + CSS_VENDA + '\n' + CSS_RESTOS + '\n' + CSS_MOTIVO_FALHA)).split('__LOGICA__').join(logicaCrmEnxutoJs()).split('__APAR__').join(logicaAparenciaJs()).split('__TIPO_MSG__').join(tipoDaMensagemJs(env)).split('__LOTE3__').join(logicaLote3Js()).split('__MIDIA__').join(logicaMidiaJs()).split('__PC__').join(logicaPcJs()).split('__TEMA__').join(logicaTemaJs()).split('__PESQUISA__').join(logicaPesquisaJs()).split('__APERF__').join(logicaAperfeicoarJs()).split('__FILTROS__').join(logicaFiltrosJs()).split('__ANIMA__').join(logicaAnimaJs()).split('__NOTAS__').join(logicaNotasJs()).split('__RESP__').join(logicaRespJs()).split('__PACOTE2__').join(logicaPacote2Js()).split('__VENDA__').join(logicaVendaJs()).split('__RESTOS__').join(logicaRestosJs(env.CHATWOOT_MENU_SEM_ETAPAS !== '0')).split('__MOTIVO__').join(logicaMotivoFalhaJs(env)).split('__ETAPAS_TRAT__').join(JSON.stringify(ETAPAS_TRATAMENTO_GRUPO).replace(/</g, '\\u003c')).split('__ETAPAS__').join(JSON.stringify(ETAPAS_GRUPOS).replace(/</g, '\\u003c')).split('__AGENTE__').join(seguro(agente)).split('__SEM_ENVIO__').join(seguro(caixasSemEnvio(env)));
}
