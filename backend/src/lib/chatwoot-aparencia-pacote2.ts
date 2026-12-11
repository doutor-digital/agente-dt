/**
 * PACOTE 2 do front do CRM Atende (aparência «WhatsApp Web»): o que o João aprovou na prévia ao vivo de 11/12/2026 e mandou pôr em produção.
 * Cada peça mora no seu módulo; este arquivo só junta o CSS e o JavaScript e dá ao modo DOIS pontos de entrada:
 *  - `atualizarPacote2()`: chamada a cada passada do modo (laço de 1 s e observador); só age com `visualWap()` ligado e chama cada peça dentro do seu try;
 *  - `limparPacote2()`: tira TUDO o que o pacote pôs na tela quando a aparência volta a «Atual».
 *
 * As peças do PACOTE 2a (NÃO leem nem escrevem filtro da lista e NÃO gravam atributo): prévia «Só a última» (chatwoot-aparencia-previa), início da conversa em linha e espaço dos avisos do sistema (…-inicio),
 * fileira de filtros em uma linha com «Todos ▾» (…-linha), extras (…-extras; só leem, nenhum grava) e a faixa «Consulta hoje» (…-consulta).
 * As peças do PACOTE 3 (essas escrevem): o guia da etapa «Compacto» com a trava e a gravação dos campos junto com a etapa (…-guia) e o rodapé da lista, «Período» (filtro de data de chegada pela loja) e «Copiar lista» (…-organizar).
 * Nenhum seletor de versão (#dd-prov, #dd-org-v, #dd-x-bt) existe aqui. Tudo idempotente: o modo reaplica a cada passada e nada se duplica.
 */
import { CSS_PREVIA, logicaPreviaJs } from './chatwoot-aparencia-previa.js';
import { CSS_INICIO, logicaInicioJs } from './chatwoot-aparencia-inicio.js';
import { CSS_LINHA, logicaLinhaJs } from './chatwoot-aparencia-linha.js';
import { CSS_GUIA, logicaGuiaJs } from './chatwoot-aparencia-guia.js';
import { CSS_ORGANIZAR, logicaOrganizarJs } from './chatwoot-aparencia-organizar.js';
import { CSS_EXTRAS, logicaExtrasJs } from './chatwoot-aparencia-extras.js';
import { CSS_CONSULTA, logicaConsultaJs } from './chatwoot-aparencia-consulta.js';

export const CSS_PACOTE2 = [CSS_PREVIA, CSS_INICIO, CSS_LINHA, CSS_GUIA, CSS_ORGANIZAR, CSS_EXTRAS, CSS_CONSULTA].join('\n');

/** As duas pontes do modo: cada peça roda no seu try, para uma falha nunca derrubar as outras nem o resto da passada. */
export const GLUE_PACOTE2_JS = String.raw`
  var p2Ativo = false;
  function atualizarPacote2(){
    if (!visualWap()) { if (p2Ativo) { p2Ativo = false; limparPacote2(); } return; }
    p2Ativo = true;
    try { pvAtualizar(); } catch (e) {}
    try { inAtualizar(); } catch (e) {}
    try { lnAtualizar(); } catch (e) {}
    try { guAtualizar(); } catch (e) {}
    try { orgAtualizar(); } catch (e) {}
    try { exAtualizar(); } catch (e) {}
    try { csAtualizar(); } catch (e) {}
  }
  function limparPacote2(){
    try { pvLimpar(); } catch (e) {}
    try { inLimpar(); } catch (e) {}
    try { lnLimpar(); } catch (e) {}
    try { guLimpar(); } catch (e) {}
    try { orgLimpar(); } catch (e) {}
    try { exLimpar(); } catch (e) {}
    try { csLimpar(); } catch (e) {}
  }
`;

/** O que entra no `menu.js` no lugar de `__PACOTE2__`. */
export const logicaPacote2Js = () => [logicaPreviaJs(), logicaInicioJs(), logicaLinhaJs(), logicaGuiaJs(), logicaOrganizarJs(), logicaExtrasJs(), logicaConsultaJs(), GLUE_PACOTE2_JS].join('\n');
