/**
 * «Data sem fuso» no painel «Informação da conversa» do CRM (Chatwoot 4.19.1) — defeito achado em 09/12/2026 na caixa de treino (conversa 2855):
 * o servidor gravou `data_consulta = "2026-12-05"` e o perfil mostrou «04/12/2026» (o chip 📅 do cabeçalho, que é nosso, mostrou «sáb 05/12», certo).
 *
 * Causa (Chatwoot v4.19.1, `app/javascript/dashboard/components/CustomAttribute.vue`):
 *  - l.49-52 `displayValue`: `new Date(this.value).toLocaleDateString()`; l.60-62 `formattedValue` (o que vai na caixinha ao editar): `format(new Date(this.value), 'yyyy-MM-dd')`.
 *  - `new Date('2026-12-05')` (só data, sem hora) é MEIA-NOITE UTC; no Brasil (UTC-3 a UTC-5) isso é 21h–19h do dia ANTERIOR → o perfil mostra o dia anterior.
 *  - Quem salva pelo próprio Chatwoot grava um instante («2026-12-05T03:00:00.000Z», `parseISO` da caixinha, l.183-186) e esse mostra certo; o defeito é de TODO valor só-data,
 *    que é exatamente o que o servidor grava (`chatwoot-agenda.ts`, `s.dayLocal`; a Sofia; a importação do Kommo).
 *  - Pior que ler errado: abrir o lápis e salvar SEM mexer regrava o dia anterior (a caixinha já abre com o dia errado).
 *
 * Conserto (só EXIBIÇÃO, no navegador): para cada atributo de DATA da conversa cujo valor é só-data («AAAA-MM-DD»), troca o texto mostrado pelo dia certo e, ao abrir a
 * edição, põe o dia certo na caixinha. NADA muda no que está gravado: a régua, os avisos, o Hoje e o gestor continuam lendo a mesma string «AAAA-MM-DD».
 * (Gravar «meio-dia» no servidor foi descartado: todo escritor e todo leitor teriam de mudar, e as linhas já gravadas ficariam como estão.)
 *
 * Como: pelo ESTADO do Chatwoot (`getSelectedChat.custom_attributes` e as definições `attributes/getAttributesByModel('conversation_attribute')`), nunca por texto solto: acha o
 * rótulo da linha (o texto próprio do `<span>` do título), vê que é atributo de data e que o valor é só-data, e só troca o texto quando ele é EXATAMENTE o que o Chatwoot
 * errou (`new Date(valor).toLocaleDateString()`): se o navegador já estiver certo (fuso UTC ou o Chatwoot corrigir), não toca em nada. Muda o `nodeValue` do texto, sem criar nó
 * no que o Vue controla. Sem escrita nenhuma (nem requisição).
 *
 * Chave: `CHATWOOT_DATA_SEM_FUSO=0` tira o bloco do `menu.js` (vale em até 5 min, o cache do navegador). Padrão: ligado (só exibição, vale para todas as contas).
 * Bloco INDEPENDENTE dentro do `menu.js` (`;try{ … }catch(e){}`): se falhar ao executar, o menu, a assistente, o guia e o selo seguem.
 * Dependências do Chatwoot 4.19.1 (o que quebra se atualizar): `h4 > … > span` com o rótulo, `div.px-4` da linha, `<p>` do valor, `input[type=date]` da edição; tudo falha «aberto».
 */

export const dataSemFusoLigada = (env: NodeJS.ProcessEnv = process.env): boolean => String(env.CHATWOOT_DATA_SEM_FUSO ?? '').trim() !== '0';

// String.raw: o que está aqui é o JavaScript que o navegador recebe. Sem crases nem «${» aqui dentro.
const DATA_SEM_FUSO_JS = String.raw`(function(){
  if (window.top !== window || window.__dataSemFusoDD) return; window.__dataSemFusoDD = 1;
  var MARCA = 'data-dd-dia', MARCA_P = 'data-dd-dia-p', espera = null;
  function dois(n){ return (n < 10 ? '0' : '') + n; }
  function isoLocal(d){ return d.getFullYear() + '-' + dois(d.getMonth() + 1) + '-' + dois(d.getDate()); }
  function norm(t){ return String(t || '').replace(/\s+/g, ' ').trim(); }
  // só o valor PURO «AAAA-MM-DD» e que exista no calendário; quem o Chatwoot gravou (instante com hora) já aparece certo e não entra aqui
  function dia(v){
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof v === 'string' ? v.trim() : ''); if (!m) return null;
    var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]), t = new Date(y, mo - 1, d);
    if (t.getFullYear() !== y || t.getMonth() !== mo - 1 || t.getDate() !== d) return null;
    var iso = m[0], torto = new Date(iso);
    // certo = o dia civil no relógio local; torto = o que o Chatwoot mostra (meia-noite UTC no fuso local) e o que põe na caixinha da edição
    return { iso: iso, certo: norm(t.toLocaleDateString()), tortoTexto: norm(torto.toLocaleDateString()), tortoCaixa: isoLocal(torto) };
  }
  function loja(){
    try { var app = document.getElementById('app'), v = app && app.__vue_app__; return v && v.config && v.config.globalProperties && v.config.globalProperties.$store; } catch (e) { return null; }
  }
  // o texto PRÓPRIO do título (sem o balão de ajuda que vem dentro do mesmo <span>)
  function proprio(el){
    var t = '', n = el.childNodes || [];
    for (var i = 0; i < n.length; i++) if (n[i].nodeType === 3) t += n[i].nodeValue;
    return norm(t);
  }
  // o que o Chatwoot mostra para um valor que NÃO é só-data (instante gravado pelo próprio Chatwoot): new Date(valor).toLocaleDateString(); vazio/ilegível = null
  function natural(v){
    if (typeof v !== 'string' || !v) return null;
    var t = new Date(v); return isNaN(t.getTime()) ? null : norm(t.toLocaleDateString());
  }
  function trocar(p, texto){ var no = p.firstChild; if (no && no.nodeType === 3) no.nodeValue = texto; else p.textContent = texto; }
  function passar(){
    espera = null;
    if (document.hidden || !/\/app\/accounts\//.test(location.pathname)) return;
    var s = loja(), g = s && s.getters; if (!g) return;
    var chat = g.getSelectedChat, f = g['attributes/getAttributesByModel'];
    if (!chat || !chat.custom_attributes || typeof f !== 'function') return;
    var defs = f('conversation_attribute'); if (!Array.isArray(defs)) return;
    // rótulo que também existe como atributo de DATA do contato é ambíguo (o painel do contato tem linhas iguais): fica de fora
    var doContato = {}, dc = f('contact_attribute');
    if (Array.isArray(dc)) for (var c = 0; c < dc.length; c++) if (dc[c] && dc[c].attribute_display_type === 'date') doContato[norm(dc[c].attribute_display_name)] = 1;
    var chaves = {}, repetido = {}, tem = false;
    for (var i = 0; i < defs.length; i++) {
      var d = defs[i]; if (!d || d.attribute_display_type !== 'date') continue;
      var nome = norm(d.attribute_display_name);
      if (!nome || Object.prototype.hasOwnProperty.call(doContato, nome)) continue;
      if (Object.prototype.hasOwnProperty.call(chaves, nome)) { repetido[nome] = 1; continue; } // dois atributos com o mesmo rótulo: não dá para saber qual é a linha
      chaves[nome] = d.attribute_key; if (chat.custom_attributes[d.attribute_key]) tem = true;
    }
    for (var r in repetido) if (Object.prototype.hasOwnProperty.call(repetido, r)) delete chaves[r];
    // sem valor de data na conversa e nenhum texto nosso por desfazer: nada a fazer (e nada de varrer a tela)
    if (!tem && !document.querySelector('p[' + MARCA_P + ']')) return;
    var titulos = document.querySelectorAll('h4 span');
    for (var j = 0; j < titulos.length; j++) {
      var rot = proprio(titulos[j]); if (!rot || !Object.prototype.hasOwnProperty.call(chaves, rot)) continue;
      var valor = chat.custom_attributes[chaves[rot]], x = dia(valor);
      var linha = titulos[j].closest && titulos[j].closest('div.px-4'); if (!linha) continue;
      // a linha tem de ser UM atributo só (se o Chatwoot mudar o HTML e o contêiner juntar várias, não se mexe em nada)
      var hs = linha.querySelectorAll('h4'); if (hs && hs.length > 1) continue;
      var esperado = x ? x.certo : natural(valor), ps = linha.querySelectorAll('p');
      for (var k = 0; k < ps.length; k++) {
        var txt = norm(ps[k].textContent);
        if (x && x.tortoTexto !== x.certo && txt === x.tortoTexto) { trocar(ps[k], x.certo); ps[k].setAttribute(MARCA_P, '1'); }
        // o Vue só reescreve o texto quando o que ELE calcula muda; se este <p> já foi trocado por nós e o valor agora é outro (conversa nova), devolve o que o Chatwoot mostraria
        else if (esperado && ps[k].hasAttribute(MARCA_P) && txt !== esperado) trocar(ps[k], esperado);
      }
      // a edição: a caixinha abre com o dia anterior; se a pessoa salvar sem mexer, regravaria o dia errado. Corrige UMA vez por caixinha, só se ela ainda tem o valor errado
      var cx = x && linha.querySelector('input[type="date"]');
      if (cx && cx.value && cx.getAttribute(MARCA) !== x.iso) { // a marca guarda o dia-base: o Vue pode reaproveitar a mesma caixinha ao trocar de conversa
        cx.setAttribute(MARCA, x.iso);
        if (x.tortoCaixa !== x.iso && cx.value === x.tortoCaixa) { cx.value = x.iso; cx.dispatchEvent(new Event('input', { bubbles: true })); }
      }
    }
  }
  // freio: uma passada a cada 150 ms no máximo, por mais que o Chatwoot mexa na tela
  function agendar(){ if (!espera) espera = setTimeout(passar, 150); }
  new MutationObserver(agendar).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('visibilitychange', agendar);
  agendar();
})();`;

/** O JavaScript da correção de exibição, pronto para ir no `menu.js`; vazio quando `CHATWOOT_DATA_SEM_FUSO=0`. */
export function dataSemFusoJs(env: NodeJS.ProcessEnv = process.env): string {
  return dataSemFusoLigada(env) ? DATA_SEM_FUSO_JS : '';
}
