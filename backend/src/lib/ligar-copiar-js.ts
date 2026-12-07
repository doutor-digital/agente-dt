/**
 * «Copiar número» das telas do CRM (a aba da conversa e a lista da Oportunidades): UMA cópia só do JavaScript, que cada página recebe no lugar do seu
 * marcador. Dentro do iframe do CRM `navigator.clipboard` costuma ser barrado (política de permissões), então tenta primeiro o jeito antigo
 * (`execCommand`, que vale dentro do clique) e só depois a API nova. Sem texto com crase nem `${`, nem `?.`/`??` (iPhone antigo derruba o script
 * inteiro): a página é um String.raw.
 *
 * `copiarNumero(texto, fim)` — `fim(true|false)` diz se copiou. Nada de innerHTML; o campo de apoio sai da página na hora.
 */
export const MARCADOR_DO_COPIAR = '/*__COPIAR_JS__*/';

export const COPIAR_NUMERO_JS = String.raw`
  function copiarNumero(txt, fim){
    var voltar = document.activeElement, ok = false;
    try {
      var t = document.createElement('textarea'); t.value = txt; t.setAttribute('readonly', ''); t.setAttribute('aria-hidden', 'true');
      t.style.position = 'fixed'; t.style.top = '0'; t.style.left = '-9999px'; t.style.opacity = '0';
      document.body.appendChild(t); t.select(); try { t.setSelectionRange(0, txt.length); } catch (e1) {}
      ok = document.execCommand('copy'); document.body.removeChild(t);
    } catch (e) { ok = false; }
    try { if (voltar && voltar.focus) voltar.focus(); } catch (e2) {}
    if (ok) { fim(true); return; }
    try { navigator.clipboard.writeText(txt).then(function(){ fim(true); }, function(){ fim(false); }); } catch (e3) { fim(false); }
  }
`;

/** Troca o marcador pela cópia única. */
export const comCopiarNaPagina = (html: string): string => html.split(MARCADOR_DO_COPIAR).join(COPIAR_NUMERO_JS);
