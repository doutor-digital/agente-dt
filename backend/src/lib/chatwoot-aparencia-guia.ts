/**
 * Aparência «WhatsApp Web» — GUIA DA ETAPA, versão 4 «Compacto», com os campos DENTRO, e TRAVA DE ETAPA (aprovados pelo João em 11/12/2026: provador.js, escolha gu=4; «Sim, em qualquer conversa»).
 *
 * O que a pessoa vê: um botão REDONDO de 32 px logo embaixo do 🕘 (no celular, onde o 🕘 fica escondido, no lugar dele), com a bolinha laranja do número que falta (ou ✓ verde quando está tudo certo); o texto («Sofia qualifica · falta 1») é a dica escura à esquerda no mouse/foco e o aria-label. O botão abre um cartão (largura min(312px, 100vw - 32px)): «O que fazer agora», a barra «N de M preenchidos»,
 * o que fazer na etapa, os campos da etapa e o botão «Próximo: …». Fecha com o «–», com a pílula de novo ou com Esc. Trocar de conversa fecha o cartão (nunca se grava no paciente errado).
 *
 * GRAVA DE VERDADE, só com o clique/escolha da pessoa, pelo caminho do modo (`gravarAtributos`: lê a conversa, junta, POST `custom_attributes`; o contato, só a «Origem», GET + PUT mesclando).
 * Cada gravação oferece «Desfazer» por 8 s (a mesma barra única do modo: nunca há duas). Nada grava sozinho.
 *
 * TRAVA: no menu «Etapa», escolher uma etapa que exige campos (Agendou, Confirmou, Pós-consulta, Fechou, Frio, Resgate, Esperando atendimento, Perdido; a lista está em chatwoot-etapa-exige.ts, a única fonte) com campo GRAVADO faltando não passa: o cartão abre pedindo o que falta e o botão
 * «Mudar para …» só liga com tudo preenchido. Aí os campos e a etapa (e a situação da consulta que a etapa marca sozinha, só se o CRM tem essa opção) vão num POST SÓ: data solta não dispara a régua.
 * «Fechou» NÃO marca «Fechou tratamento» sozinha: isso viraria Purchase na Meta pela CAPI e compra falsa não tem desfazer (decisão da coordenação em 11/12; o João decide de manhã).
 * Sem as definições dos atributos lidas (falha de rede) a trava NÃO segura nada: o menu segue como sempre foi. Campo que o CRM da conta não tem não é exigido.
 *
 * Cuidados: texto só por `textContent`; sem `.value =` (o valor inicial do campo vai por atributo); CSS escopado em `html[data-dd-wap][data-dd-wa]`, sem barra invertida, imagens só `data:`.
 */
import { LOGICA_EXIGE_JS } from './chatwoot-etapa-exige.js';

const P = 'html[data-dd-wap][data-dd-wa]';
const ico = (corpo: string, cor: string, larg = 2) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${cor}' stroke-width='${larg}' stroke-linecap='round' stroke-linejoin='round'>${corpo}</svg>`)}")`;
const LISTA = "<path d='M13 5h8'/><path d='M13 12h8'/><path d='M13 19h8'/><path d='m3 17 2 2 4-4'/><path d='m3 7 2 2 4-4'/>";
const OK = "<path d='M20 6 9 17l-5-5'/>";
const SETA = "<path d='M5 12h14'/><path d='m12 5 7 7-7 7'/>";
const CADEADO = "<rect width='18' height='11' x='3' y='11' rx='2'/><path d='M7 11V7a5 5 0 0 1 10 0v4'/>";
const G = '#dd-gu';

export const CSS_GUIA = `
@keyframes ddGuEntra{from{opacity:0;transform:translateY(-4px) scale(.98)}to{opacity:1;transform:none}}
${P} ${G}{position:fixed;z-index:30;display:flex;flex-direction:column;align-items:flex-end;gap:8px;box-sizing:border-box;color:#111b21;font-family:var(--dd-wa-fonte);font-size:13px;line-height:18px}
${P} ${G} .pill{position:relative;display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;padding:0;box-sizing:border-box;border:1px solid rgba(0,0,0,.12);border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(11,20,26,.16);font:inherit;cursor:pointer}
${P} ${G} .pill:hover,${P} ${G} .pill[aria-expanded="true"]{background:#f5f6f6}
${P} ${G} .pill::before{content:"";width:16px;height:16px;background:${ico(LISTA, '#008069')} center/contain no-repeat}
${P} ${G} .pill b{position:absolute;top:-5px;right:-5px;min-width:17px;height:17px;padding:0 4px;box-sizing:border-box;border-radius:9px;background:#b45f06;color:#fff;font-size:10.5px;line-height:17px;font-weight:700;text-align:center;box-shadow:0 0 0 2px #fff;font-variant-numeric:tabular-nums}
${P} ${G} .pill b.ok{background:#008069}
${P} ${G} .pill::after{content:"Guia";position:absolute;top:calc(100% + 2px);left:50%;transform:translateX(-50%);height:14px;padding:0 5px;border-radius:7px;background:rgba(255,255,255,.94);color:#3b4a54;font:600 10.5px/14px var(--dd-wa-fonte);white-space:nowrap;pointer-events:none;box-shadow:0 1px 2px rgba(17,27,33,.18)}
${P} ${G} .pill .dica{position:absolute;right:calc(100% + 8px);top:50%;transform:translateY(-50%);padding:6px 10px;border-radius:8px;background:#233138;color:#fff;font-size:12.5px;font-weight:500;line-height:16px;white-space:nowrap;pointer-events:none;opacity:0;transition:opacity .12s}
${P} ${G} .pill:hover .dica,${P} ${G} .pill:focus-visible .dica{opacity:1}
${P} ${G}.ab .pill .dica{display:none}
${P} ${G} .pill:focus-visible,${P} ${G} .min:focus-visible,${P} ${G} .ir:focus-visible,${P} ${G} .ir2:focus-visible,${P} ${G} .cancel:focus-visible{outline:2px solid #00a884;outline-offset:2px}
${P} ${G} .card{display:none;box-sizing:border-box;width:min(312px,calc(100vw - 32px));overflow:hidden auto;overscroll-behavior:contain;scrollbar-width:thin;border:1px solid #e9edef;border-radius:14px;background:#fff;box-shadow:0 1px 2px rgba(11,20,26,.06),0 8px 24px rgba(11,20,26,.10)}
${P} ${G}.ab .card{display:block;margin-top:14px;animation:ddGuEntra .18s cubic-bezier(.2,.8,.2,1)}
${P} ${G}[data-modo="doca"] .card{position:fixed;width:auto;margin:0}
${P}[data-dd-gu="lado"] ul.conversation-panel{padding-right:var(--dd-gu-reserva,16px)!important}
${P}[data-dd-gu="doca"] ul.conversation-panel{margin-bottom:var(--dd-gu-reserva,0px)!important}
${P} ${G} .cab{display:flex;align-items:center;gap:10px;padding:14px 8px 0 16px}
${P} ${G} .ic{flex:0 0 32px;height:32px;border-radius:10px;background:#e7f8f2 ${ico(LISTA, '#008069')} center/17px no-repeat}
${P} ${G} .tt{flex:1;min-width:0}
${P} ${G} .sup{display:block;font-size:12px;line-height:15px;color:#667781}
${P} ${G} .et{display:block;overflow:hidden;font-size:16px;line-height:21px;font-weight:600;color:#111b21;white-space:nowrap;text-overflow:ellipsis}
${P} ${G} .min{flex:0 0 32px;height:32px;align-self:flex-start;padding:0;border:0;border-radius:50%;background:none;font:inherit;font-size:18px;line-height:32px;color:#667781;cursor:pointer}
${P} ${G} .min:hover{background:#f0f2f5;color:#54656f}
${P} ${G} .bar{display:flex;align-items:center;gap:10px;padding:12px 16px 0}
${P} ${G} .tr{flex:1;height:6px;overflow:hidden;border-radius:3px;background:#e9edef}
${P} ${G} .tr i{display:block;height:100%;border-radius:3px;background:#00a884;transition:width .4s ease}
${P} ${G} .bar span{font-size:12px;color:#667781;white-space:nowrap;font-variant-numeric:tabular-nums}
${P} ${G} .faz{margin:12px 16px 4px;font-size:13px;line-height:19px;color:#3b4a54}
${P} ${G} .fds{display:flex;flex-wrap:wrap;column-gap:10px;padding:4px 16px 2px}
${P} ${G} .fd{flex:1 1 100%;min-width:0;padding:8px 0 6px;border-top:1px dashed #e9edef}
${P} ${G} .fd.meia{flex:1 1 calc(50% - 5px)}
${P} ${G} .fd:first-child,${P} ${G} .fd.meia + .fd.meia,${P} ${G} .fd.meia:first-child + .fd.meia{border-top:0}
${P} ${G} .fd label{display:flex;align-items:center;gap:7px;margin-bottom:6px;font-size:12.5px;line-height:16px;font-weight:500;color:#3b4a54}
${P} ${G} .fd label::before{content:"";flex:0 0 15px;height:15px;box-sizing:border-box;border-radius:50%;border:1.5px solid #c4ccd1}
${P} ${G} .fd.ok label::before{border-color:#00a884;background:#00a884 ${ico(OK, '#fff', 3.4)} center/9px no-repeat}
${P} ${G} .fd label em{margin-left:auto;font-style:normal;font-weight:400;font-size:12px;color:#667781}
${P} ${G} .fd label em.sv{color:#667781}
${P} ${G} .fd label em.ok{color:#00664f;font-weight:600}
${P} ${G} .fd label em.erro{color:#b5401f;font-weight:600}
${P} ${G} .fd label em.rasc{color:#7a4f00}
${P} ${G} .seg{display:flex;flex-wrap:wrap;gap:6px}
${P} ${G} .seg button{flex:1 1 0;min-width:56px;height:32px;padding:0 8px;border:1px solid #d1d7db;border-radius:8px;background:#fff;font:inherit;font-size:13px;color:#111b21;cursor:pointer;transition:background .12s,border-color .12s}
${P} ${G} .seg button:hover{background:#f5f6f6}
${P} ${G} .seg button[aria-pressed="true"]{border-color:#00a884;background:#e7f8f2;color:#00664f;font-weight:600}
${P} ${G} .in{width:100%;height:34px;box-sizing:border-box;padding:0 10px;border:1px solid #d1d7db;border-radius:8px;background:#fff;font:inherit;font-size:13.5px;color:#111b21}
${P} ${G} select.in{padding-right:6px}
${P} ${G} .in:focus,${P} ${G} .seg button:focus-visible,${P} ${G} .ch button:focus-visible{outline:none;border-color:#00a884;box-shadow:0 0 0 3px rgba(0,168,132,.18)}
${P} ${G} .lin{position:relative}
${P} ${G} .lin.com-ch{display:flex;align-items:center;gap:6px}
${P} ${G} .rs::before{content:"R$";position:absolute;left:10px;top:0;line-height:34px;font-size:13px;color:#667781;pointer-events:none}
${P} ${G} .rs .in{padding-left:32px}
${P} ${G} .ch{display:flex;gap:6px;margin-top:6px}
${P} ${G} .lin.com-ch .ch{margin:0}
${P} ${G} .ch button{height:28px;padding:0 10px;border:1px solid #d1d7db;border-radius:14px;background:#fff;font:inherit;font-size:12px;color:#3b4a54;cursor:pointer}
${P} ${G} .lin.com-ch .ch button{height:34px;border-radius:8px}
${P} ${G} .ch button:hover{background:#f0f2f5}
${P} ${G} .msg{margin:12px 16px 0;padding:8px 10px;border-radius:8px;background:#fff3d6;color:#6b4600;font-size:12.5px;line-height:17px}
${P} ${G} .auto{margin:6px 16px 0;padding:7px 10px;border-radius:8px;background:#f0f2f5;color:#54656f;font-size:12px;line-height:16px}
${P} ${G} .acoes{position:sticky;bottom:0;display:flex;gap:8px;padding:12px;border-top:1px solid #f0f2f5;background:#fff}
${P} ${G} .ir{display:flex;align-items:center;justify-content:center;gap:6px;flex:1;height:36px;border:0;border-radius:18px;background:#008069;color:#fff;font:inherit;font-weight:600;font-size:13.5px;cursor:pointer;transition:background .15s}
${P} ${G} .ir:hover{background:#006a56}
${P} ${G} .ir::after{content:"";width:16px;height:16px;background:${ico(SETA, '#fff', 2.4)} center/contain no-repeat}
${P} ${G} .ir:disabled{background:#8a979f;cursor:not-allowed}
${P} ${G} .ir:disabled::after{background:${ico(CADEADO, '#fff', 2.4)} center/contain no-repeat}
${P} ${G} .cancel{height:36px;padding:0 14px;border:1px solid #d1d7db;border-radius:18px;background:#fff;font:inherit;font-size:13.5px;font-weight:500;color:#3b4a54;cursor:pointer}
${P} ${G} .cancel:hover{background:#f5f6f6}
${P} ${G} .pr{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:8px 12px 12px;padding:10px 10px 10px 12px;border-radius:12px;background:#f7f8fa}
${P} ${G} .pr small{flex:1;min-width:0;font-size:12px;line-height:16px;color:#667781}
${P} ${G} .ir2{flex:0 0 auto;height:32px;padding:0 12px;border:1px solid #00a884;border-radius:16px;background:#fff;font:inherit;font-size:13px;font-weight:600;color:#00664f;cursor:pointer}
${P} ${G} .ir2:hover{background:#e7f8f2}
${P} ${G} .fim{margin:8px 16px 14px;font-size:12px;color:#667781}
@media (max-width:767px){
${P} ${G} .pill{width:44px;height:44px}
${P} ${G} .min{flex-basis:44px;height:44px;line-height:44px}
${P} ${G} .seg button,${P} ${G} .ir,${P} ${G} .cancel{height:44px}
${P} ${G} .in,${P} ${G} .lin.com-ch .ch button{height:44px;font-size:16px}
${P} ${G} .rs::before{line-height:44px}
${P} ${G} .ch button,${P} ${G} .ir2{height:44px}
}
/* CELULAR PEQUENO (≤ 480 px; o Poco C85 tem 360): fica DEPOIS das regras base de mesmo peso (.cab, .bar, .faz, .fds, .fim), senão elas vencem pela ordem e só o .cab mudava */
@media (max-width:480px){
${P} ${G} .cab{padding:10px 6px 0 12px}
${P} ${G} .bar{padding:8px 12px 0}
${P} ${G} .faz{margin:8px 12px 2px;font-size:12.5px;line-height:17px}
${P} ${G} .fds{padding:2px 12px 2px}
${P} ${G} .fim{margin:6px 12px 10px}
}
@media (prefers-reduced-motion: reduce){
${P} ${G}.ab .card{animation:none}
${P} ${G} .tr i{transition:none}
}
`.trim();

/**
 * Funções puras do guia (testadas com `new Function`; no navegador entram no MESMO bloco do modo, como `LGU`). Nada aqui toca o DOM nem a rede.
 *  - GUIA[etapa]: o que fazer, os campos da etapa ([chave, opcional]) e o próximo passo; REQ[etapa]: o que a etapa NOVA exige antes de mudar; AUTOV[etapa]: o que a etapa marca sozinha;
 *  - ONDE[chave]: 'p' = atributo do contato (só a Origem); o resto é da conversa;
 *  - dadosGuia(etapa, alvo, valorDe, tem): a lista de campos, quantos obrigatórios e quantos já preenchidos;
 *  - faltaPara(novo, realDe, tem): chaves exigidas pela etapa nova que NÃO estão gravadas (a trava olha só o que está gravado, nunca o rascunho);
 *  - mudancaDaEtapa(novo, valorDe, realDe, tem, valido): o objeto do POST único: campos novos/alterados + o que a etapa marca sozinha (só se `valido`) + a etapa;
 *  - autoDaEtapa(novo, valido): o texto «Ao mudar, …» (ou '' quando a etapa não marca nada ou o CRM não tem a opção);
 *  - textoFalta, pilula, percentual, mostraV, cheio, tipoDoCampo, juntar.
 */
export const LOGICA_GUIA_JS = String.raw`
  ${LOGICA_EXIGE_JS}
  // campos: [chave, opcional]. Os OBRIGATÓRIOS de cada etapa não são escritos aqui: vêm de EXIGE (chatwoot-etapa-exige.ts, a única fonte) e entram na frente; aqui só ficam os opcionais (extras)
  var GUIA = {
    'Novo lead': { faz: 'Chegou agora. A Sofia dá as boas-vindas sozinha: acompanhe.', extras: [['origem', true]], prox: ['Sofia qualifica', 'quando a Sofia começar a conversar'] },
    'Sofia qualifica': { faz: 'A Sofia está conversando. Acompanhe e só entre se ela chamar a equipe.', extras: [['qualificacao', true]], prox: ['Agendado', 'quando o paciente marcar a avaliação'] },
    'Esperando humano': { faz: 'O paciente espera alguém de vocês. Responda agora e ofereça os horários.', extras: [], prox: ['Agendado', 'quando o paciente marcar a avaliação'] },
    Agendado: { faz: 'Avaliação marcada. Com a data e a hora certas, os lembretes saem sozinhos.', extras: [['pagamento_antecipado', true]], prox: ['Confirmado', 'quando o paciente confirmar que vem'] },
    Confirmado: { faz: 'Confirmou que vem. Confira a data e a hora.', extras: [], prox: ['Compareceu', 'quando o paciente chegar'] },
    Compareceu: { faz: 'Veio à avaliação. Agora é a decisão do tratamento.', extras: [], prox: ['Pós-consulta', 'se ainda está decidindo'] },
    'Pós-consulta': { faz: 'Avaliou e está decidindo. Anote o motivo e o dia de voltar a falar.', extras: [['motivo_espera', true]], prox: ['Fechou', 'quando fechar o tratamento'] },
    Fechou: { faz: 'Fechou o tratamento. O programa vai na mensagem de boas-vindas.', extras: [], prox: null, fim: 'Quando o tratamento começar, mude a etapa para «Entrada» no botão «Etapa».' },
    Resgate: { faz: 'Voltar a chamar: até 3 ligações, em dias diferentes, antes de Perdido.', extras: [['ligacoes', true], ['motivo_espera', true]], prox: ['Agendado', 'se o paciente marcar'] },
    Frio: { faz: 'Sem interesse agora. Anote o motivo e quando voltar a falar.', extras: [['retomar_em', true]], prox: ['Resgate', 'no dia de voltar a falar'] },
    Perdido: { faz: 'Perdido. Anote o motivo e as ligações (3, salvo os motivos em que não há quem ligar).', extras: [], prox: null, fim: 'Se o paciente voltar, mude a etapa no botão «Etapa».' },
    // o funil TRATAMENTO (etapa_tratamento): conversa que já fechou. Sem campos e SEM «Próximo»: o botão do guia grava a etapa COMERCIAL (o atributo etapa), e quem muda a etapa do tratamento é o menu «Etapa» (conversa 2843, 18/12/2026:
    // o cabeçalho dizia «Em tratamento» e o guia «Novo lead» porque só lia o atributo etapa)
    Entrada: { faz: 'Fechou o tratamento e vai começar. Combine a 1ª sessão.', extras: [], prox: null, fim: 'Quando começarem as sessões, mude para «Em tratamento» no botão «Etapa».' },
    'Em tratamento': { faz: 'Fazendo as sessões.', extras: [], prox: null, fim: 'Ao terminar as sessões, mude para «Alta» no botão «Etapa».' },
    Alta: { faz: 'Terminou o tratamento. A régua cuida do retorno.', extras: [], prox: null, fim: 'Não há mais etapa depois da Alta.' },
    'Tratamento cancelado': { faz: 'Parou o tratamento e não volta.', extras: [], prox: null, fim: 'Não há mais etapa depois desta.' }
  };
  (function(){ for (var e in GUIA) if (Object.prototype.hasOwnProperty.call(GUIA, e)) { var rq = Object.prototype.hasOwnProperty.call(EXIGE, e) ? EXIGE[e] : [], c = [], i; for (i = 0; i < rq.length; i++) c.push([rq[i], false]); GUIA[e].campos = c.concat(GUIA[e].extras || []); } })();
  var REQ = EXIGE;
  var AUTOV = {
    Agendado: { k: 'situacao_consulta', v: 'Agendado', txt: 'a situação da consulta vira «Agendado»' },
    Confirmado: { k: 'situacao_consulta', v: 'Confirmado', txt: 'a situação da consulta vira «Confirmado»' },
    Compareceu: { k: 'situacao_consulta', v: 'Atendido', txt: 'a situação da consulta vira «Atendido»', aviso: 'Atenção: isso também libera as mensagens de pós-consulta ao paciente.' }
  };
  var ONDE = { origem: 'p' };
  function mostraV(v){
    if (v === true) return 'Sim'; if (v === false) return 'Não';
    var s = String(v), d = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); return d ? d[3] + '/' + d[2] + '/' + d[1] : s;
  }
  // «14:30» (ou «9h», «9h30», «14H30») → «14:30»; incompleto, fora de 00:00–23:59 ou texto → ''. Só isto vai para o CRM
  function horaGravavel(t){
    var m = /^\s*(\d{1,2})\s*(?:(:)\s*(\d{2})|[hH]\s*(\d{2})?)\s*$/.exec(String(t == null ? '' : t)); if (!m) return '';
    var hh = Number(m[1]), mm = m[3] || m[4] || '00'; if (hh > 23 || Number(mm) > 59) return '';
    return (hh < 10 ? '0' : '') + hh + ':' + mm;
  }
  // AAAA-MM-DD que existe no calendário e com ano entre 2000 e 2100 (o Chrome passa por 0002-12-20 enquanto se digita o ano)
  function dataValida(t){
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(t == null ? '' : t)); if (!m) return false;
    var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]); if (y < 2000 || y > 2100) return false;
    var x = new Date(y, mo - 1, d); return x.getFullYear() === y && x.getMonth() === mo - 1 && x.getDate() === d;
  }
  // o dia de um valor gravado: «2026-12-05» ou o instante que o Chatwoot grava («2026-12-05T03:00:00.000Z») → «2026-12-05»; senão ''
  function dataDe(v){ var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v == null ? '' : v)); return m ? m[0] : ''; }
  // nulo, indefinido e vazio são «sem valor»; false (o «Não» de um Sim/Não) é um valor
  function semValor(v){ return v === undefined || v === null || (typeof v === 'string' && v.trim() === ''); }
  function guiaDa(etapa){ return GUIA[etapa] || GUIA['Novo lead']; }
  // a hora vira campo de hora só quando o valor gravado já é HH:MM (ou está vazio): «9h» ou «9h30» ficam num campo de texto, com o valor como está (nada se perde)
  function tipoDoCampo(k, def, valor){ if (k === 'hora_consulta') return valor && !/^\d{2}:\d{2}$/.test(String(valor)) ? 'text' : 'hora'; return (def && def.attribute_display_type) || 'text'; }
  // alvo = a etapa para a qual a trava pede os campos (só os EXIGIDOS agora); sem alvo, os campos da etapa atual. Campo que o motivo dispensa (Perdido: ligações) não conta como falta
  function dadosGuia(etapa, alvo, valorDe, tem){
    var G = guiaDa(etapa), lista = [], i;
    if (alvo) { var rq = exigidos(alvo, valorDe, tem); for (i = 0; i < rq.length; i++) lista.push([rq[i], false]); }
    else for (i = 0; i < G.campos.length; i++) if (tem(G.campos[i][0])) lista.push(G.campos[i]);
    var total = 0, feitos = 0;
    for (i = 0; i < lista.length; i++) if (!lista[i][1] && (alvo || !dispensado(etapa, lista[i][0], valorDe))) { total++; if (satisfeito(lista[i][0], valorDe(lista[i][0]))) feitos++; }
    return { G: G, lista: lista, total: total, feitos: feitos, falta: total - feitos };
  }
  function faltaPara(novo, realDe, tem){ return faltam(novo, realDe, tem); }
  function mudancaDaEtapa(novo, valorDe, realDe, tem, valido){
    var mud = {}, rq = Object.prototype.hasOwnProperty.call(REQ, novo) ? REQ[novo] : [], i;
    for (i = 0; i < rq.length; i++) if (tem(rq[i])) { var v = valorDe(rq[i]); if (v !== realDe(rq[i])) mud[rq[i]] = v; }
    var a = AUTOV[novo]; if (a && valido(a.k, a.v)) mud[a.k] = a.v;
    mud.etapa = novo; return mud;
  }
  function autoDaEtapa(novo, valido){
    var a = AUTOV[novo]; if (!a || !valido(a.k, a.v)) return '';
    return 'Ao mudar, ' + a.txt + ' sozinha.' + (a.aviso ? ' ' + a.aviso : '');
  }
  // ONDE o cartão aberto fica, para nunca cobrir mensagem: LADO (área das mensagens com 820 px ou mais: o cartão vive numa coluna à direita e as mensagens ganham uma folga igual) ou
  // DOCA (área mais estreita: ficha aberta, tablet, celular: o cartão encosta embaixo, logo acima da caixa de resposta, e a LISTA de mensagens ENCOLHE do tamanho dele: margem embaixo, nada fica por trás do cartão, esteja a lista no fim ou não)
  var GU_LARGURA_LADO = 820, GU_VAO = 12, GU_CARTAO_MIN = 160;
  function modoDoGuia(larguraDaArea){ return larguraDaArea >= GU_LARGURA_LADO ? 'lado' : 'doca'; }
  // a folga (px) que a lista de mensagens reserva: no LADO, da borda esquerda do cartão até a borda direita da área; na DOCA, a altura do cartão
  function reservaDoGuia(modo, areaDireita, cartaoEsquerda, cartaoAltura){
    var v = modo === 'lado' ? areaDireita - cartaoEsquerda + GU_VAO : cartaoAltura + GU_VAO;
    return v > 0 ? Math.round(v) : 0;
  }
  // a altura máxima do cartão (ele rola por dentro): no LADO vai do topo dele até um vão acima da caixa de resposta; na DOCA, no máximo 40% da área (a lista encolhe esse tanto) e sempre deixando 120 px de mensagens à vista
  // CELULAR (área de até 480 px de largura, o Poco C85 tem 360): o cartão fecha em 32% da área, não 40% (em 360 px ele tomava um terço da tela e as mensagens ficavam espremidas); ele rola por dentro
  function alturaMaxDoGuia(modo, areaTopo, areaAltura, baseTopo, cartaoTopo, areaLargura){
    var fracao = areaLargura > 0 && areaLargura <= 480 ? 0.32 : 0.4;
    var h = modo === 'lado' ? baseTopo - 8 - cartaoTopo : Math.min(Math.round(areaAltura * fracao), baseTopo - areaTopo - 120);
    return Math.max(GU_CARTAO_MIN, Math.round(h));
  }
  function textoFalta(rotuloDaEtapa, nomes){ return 'Para mudar para ' + rotuloDaEtapa + ' falta' + (nomes.length > 1 ? 'm' : '') + ': ' + nomes.join(', ') + '.'; }
  function pilula(falta){ return falta ? 'falta' + (falta > 1 ? 'm' : '') + ' ' + falta : 'pronto'; }
  function percentual(total, feitos){ return total ? Math.round(feitos / total * 100) : 100; }
  function rotuloBarra(total, feitos){ return total ? (feitos < total ? feitos + ' de ' + total + ' preenchidos' : 'Tudo preenchido') : 'Nada para preencher'; }
  function juntar(atual, mud){
    var antes = {}, novo = {}, k;
    for (k in atual) if (Object.prototype.hasOwnProperty.call(atual, k)) novo[k] = atual[k];
    for (k in mud) if (Object.prototype.hasOwnProperty.call(mud, k)) { antes[k] = Object.prototype.hasOwnProperty.call(atual, k) ? atual[k] : undefined; novo[k] = mud[k]; }
    return { antes: antes, novo: novo };
  }
  return { modoDoGuia: modoDoGuia, reservaDoGuia: reservaDoGuia, alturaMaxDoGuia: alturaMaxDoGuia, GUIA: GUIA, REQ: REQ, EXIGE: EXIGE, satisfeito: satisfeito, dispensado: dispensado, exigidos: exigidos, faltam: faltam, ramosFaltam: ramosFaltam, AUTOV: AUTOV, ONDE: ONDE, NOME: NOME, cheio: cheio, mostraV: mostraV, guiaDa: guiaDa, tipoDoCampo: tipoDoCampo, horaGravavel: horaGravavel, dataValida: dataValida, dataDe: dataDe, semValor: semValor, dadosGuia: dadosGuia, faltaPara: faltaPara, mudancaDaEtapa: mudancaDaEtapa, autoDaEtapa: autoDaEtapa, textoFalta: textoFalta, pilula: pilula, percentual: percentual, rotuloBarra: rotuloBarra, juntar: juntar };
`;

/**
 * A cola com o DOM. Entra no MESMO bloco do modo, por isso usa `conversa()`, `chatComSobre()`, `etapaAtual()`, `emTratamento()`, `etapaDoTrat()`, `nomeDaEtapa()`, `carregarDefs()`, `defsCw`, `cwApi()`, `gravarAtributos()`,
 * `mostrarDesfazer()`, `mostrarAviso()`, `salvando`, `fecharEtapa()`, `telaDeCelular()`. As ÚNICAS escritas: `gravarAtributos` (conversa) e o PUT do contato (só a Origem), sempre depois de um clique.
 */
export const GLUE_GUIA_JS = String.raw`
  var guEl = null, guAssin = '', guAberto = false, guAlvo = null, guChat = 0, guMsg = '', guFoco = '', guSim = {}, guEstado = {}, guDefsC = null, guDefsCEm = 0, guDefsCPend = false, guSobreC = {}, guOuvindo = false, guVolta = false, guSujo = false, guDe = 0, guOtim = {}, guFila = [], guVoo = null, guFilaT = 0, guTent = 0, guParou = false, guDefsLendo = false, guDefsEsp = 0, guDefsProx = 0;
  // estado de gravação e valor otimista são POR CONVERSA e campo (a chave junta os dois): o que está no ar para A nunca aparece em B nem se confunde com o mesmo campo de B
  function guKk(c, k){ return (c && c.id) + '|' + k; }
  function guEstadoDe(c){ var r = {}, p = c.id + '|', k; for (k in guEstado) if (Object.prototype.hasOwnProperty.call(guEstado, k) && k.indexOf(p) === 0) r[k] = guEstado[k]; return r; }
  function guNo(tag, cls, txt){ var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function guTirar(){ var l = document.querySelectorAll('#dd-gu'); for (var i = 0; i < l.length; i++) if (l[i].parentNode) l[i].parentNode.removeChild(l[i]); guEl = null; guAssin = ''; guSujo = false; guDe = 0; guSemReserva(); }
  function guRotulo(grava){ return nomeDaEtapa(grava); }
  // a etapa que o guia mostra: a MESMA regra do cabeçalho, do menu «Etapa» e dos extras (funil Tratamento = a etapa do tratamento; senão a comercial, ou «Novo lead» quando ainda não tem)
  function guEtapaDe(c){ return emTratamento(c) ? etapaDoTrat(c) : (etapaAtual(c) || 'Novo lead'); }
  // as definições dos atributos DO CONTATO (só para a Origem): uma leitura a cada 10 min, no máximo
  function guCarregarContato(){
    if (guDefsCPend || (guDefsC && Date.now() - guDefsCEm < 600000)) return;
    guDefsCPend = true;
    cwApi('GET', 'custom_attribute_definitions?attribute_model=1').then(function(l){
      var m = {}; (Array.isArray(l) ? l : []).forEach(function(d){ if (d && d.attribute_key) m[d.attribute_key] = d; });
      var mudou = JSON.stringify(m) !== JSON.stringify(guDefsC);
      guDefsC = m; guDefsCEm = Date.now(); guDefsCPend = false; if (mudou) guAssin = '';
    }, function(){ guDefsCPend = false; guDefsCEm = Date.now(); if (!guDefsC) guDefsC = {}; });
  }
  // o campo existe no CRM desta conta? (campo que a conta não tem não é mostrado nem exigido)
  function guTem(k){ return LGU.ONDE[k] === 'p' ? !!(guDefsC && guDefsC[k]) : !!(defsCw && defsCw[k]); }
  function guDef(k){ return LGU.ONDE[k] === 'p' ? guDefsC && guDefsC[k] : defsCw && defsCw[k]; }
  function guAtributosContato(c){
    var cid = c && c.meta && c.meta.sender && c.meta.sender.id, base = (c && c.meta && c.meta.sender && c.meta.sender.custom_attributes) || {}, o = cid && guSobreC[cid];
    if (!o || Date.now() >= o.ate) return base;
    var r = {}, k; for (k in base) if (Object.prototype.hasOwnProperty.call(base, k)) r[k] = base[k];
    for (k in o.attrs) if (Object.prototype.hasOwnProperty.call(o.attrs, k)) r[k] = o.attrs[k];
    return r;
  }
  function guReal(c, k){ var o = LGU.ONDE[k] === 'p' ? guAtributosContato(c) : (chatComSobre(c).custom_attributes || {}); return o[k]; }
  function guValor(c, k){ if (!guAlvo && Object.prototype.hasOwnProperty.call(guOtim, guKk(c, k))) return guOtim[guKk(c, k)]; var s = guAlvo ? guSim[c.id] : null; return s && Object.prototype.hasOwnProperty.call(s, k) ? s[k] : guReal(c, k); } // rascunho só vale com a trava aberta (guAlvo): fora dela, o que aparece é o que está salvo
  // a opção que a etapa marca sozinha só vale se o CRM da conta a tem
  function guValido(k, v){
    var d = defsCw && defsCw[k]; if (!d) return false;
    var l = d.attribute_values; return !(Array.isArray(l) && l.length) || l.indexOf(v) >= 0;
  }
  function guEu(){ var s = loja(), u = s && s.getters && s.getters.getCurrentUser; return String((u && (u.available_name || u.name)) || '').trim(); }
  function guIsoDia(n){ var d = new Date(); d.setDate(d.getDate() + n); var m = d.getMonth() + 1, dd = d.getDate(); return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (dd < 10 ? '0' : '') + dd; }

  // ── gravação: a conversa pelo caminho do modo; o contato (só a Origem) no mesmo molde: lê, junta, grava, e oferece Desfazer por 8 s ──
  function guGravarContato(c, k, v){
    var cid = c && c.meta && c.meta.sender && c.meta.sender.id;
    if (!cid || salvando) return Promise.resolve(false);
    salvando = true; atualizarEtapa();
    var mud = {}; mud[k] = v;
    return cwApi('GET', 'contacts/' + cid).then(function(r){
      var ct = (r && r.payload) || r || {}, j = LGU.juntar(copiaAtributos(ct), mud);
      return cwApi('PUT', 'contacts/' + cid, { custom_attributes: j.novo }).then(function(){
        salvando = false;
        try {
          guSobreC[cid] = { ate: Date.now() + 15000, attrs: mud }; atualizarEtapa();
          mostrarDesfazer(LGU.NOME[k] + ':', LGU.mostraV(v), function(){ guDesfazerContato(cid, j.antes); });
        } catch (e) {}
        return true;
      });
    }).then(function(ok){ return ok; }, function(e){ salvando = false; try { atualizarEtapa(); mostrarAviso(porQueFalhou(e)); } catch (x) {} return false; });
  }
  // desfazer: o PUT do contato MESCLA (apagar a chave do objeto não tira o valor). O que já existia volta pelo PUT; o que NÃO existia sai pela rota própria
  // do Chatwoot (POST contacts/ID/destroy_custom_attributes). «Desfeito.» só aparece depois de reler o contato e conferir.
  function guDesfazerContato(cid, antes){
    var ks = Object.keys(antes), volta = {}, apagar = [], temVolta = false;
    ks.forEach(function(k){ if (antes[k] === undefined) apagar.push(k); else { volta[k] = antes[k]; temVolta = true; } });
    var p = Promise.resolve();
    if (temVolta) p = p.then(function(){ return cwApi('PUT', 'contacts/' + cid, { custom_attributes: volta }); });
    if (apagar.length) p = p.then(function(){ return cwApi('POST', 'contacts/' + cid + '/destroy_custom_attributes', { custom_attributes: apagar }); });
    return p.then(function(){ return cwApi('GET', 'contacts/' + cid); }).then(function(r){
      var at = copiaAtributos((r && r.payload) || r || {}), certo = true;
      ks.forEach(function(k){ if (antes[k] === undefined ? LGU.cheio(at[k]) : String(at[k]) !== String(antes[k])) certo = false; });
      if (!certo) throw new Error('nao desfez');
      var s = {}; ks.forEach(function(k){ s[k] = antes[k] === undefined ? '' : antes[k]; });
      guSobreC[cid] = { ate: Date.now() + 15000, attrs: s }; guAssin = ''; mostrarAviso('Desfeito.');
    }).then(function(){}, function(){ try { mostrarAviso('Não consegui desfazer agora.'); } catch (x) {} });
  }
  // forcar = true só quando a pessoa CLICOU num botão do cartão (o clique já é o pedido de refazer). Gravação que volta, temporizador, leitura de definições e o «change»/«blur» de um CAMPO nunca forçam:
  // o campo só grava e marca o cartão «sujo»; quem refaz é o focusout (pelo destino do foco) ou a primeira passada sem foco dentro. fim(ok) avisa quando a gravação terminou (ou já, no rascunho da trava)
  function guGuardar(c, k, v, forcar, fim){
    if (guParou) return; // o modo foi desligado («Atual»): nada de gravar nem de redesenhar por conta de um temporizador que sobrou
    if (guAlvo && c.id === guChat) { // na trava os campos só viram rascunho: gravam JUNTO com a etapa, num POST só
      var s = guSim[c.id] || (guSim[c.id] = {}); s[k] = v; guMsg = ''; guAssin = '';
      if (forcar) guDesenhar(true); else { guSujo = true; guNoLugar(c); }
      if (fim) fim(true); return;
    }
    if (LGU.semValor(v) && LGU.semValor(guReal(c, k))) return; // nada mudou
    if (v === false && guReal(c, k) === false) return;
    if (guVoo && guVoo.c.id === c.id && guVoo.k === k && guVoo.v === v) return; // este mesmo valor, NESTA conversa, já está sendo gravado
    // FILA, em série e só o último valor de cada campo: gravar dois campos ao mesmo tempo perderia o segundo (o modo recusa enquanto salva)
    guFila = guFila.filter(function(x){ return !(x.c.id === c.id && x.k === k); }); guFila.push({ c: c, k: k, v: v, fim: fim });
    guEstado[guKk(c, k)] = 'salvando'; guOtim[guKk(c, k)] = v; guAssin = ''; if (c.id === guChat) guMsg = '';
    if (c.id !== guChat) { /* a conversa já não é a aberta (o seletor de A disparou depois da troca): grava em A e não pinta nada no cartão de B */ }
    else if (forcar) guDesenhar(true); else { guSujo = true; guNoLugar(c); }
    guRodaFila();
  }
  function guRodaFila(){
    if (guVoo || !guFila.length) return;
    if (salvando) { // outra gravação (a de uma etapa, pelo menu) está no ar: espera a vez, uns 6 s no máximo; depois disso o campo mostra «Não salvou»
      if (guFilaT) return;
      if (++guTent <= 40) { guFilaT = setTimeout(function(){ guFilaT = 0; guRodaFila(); }, 150); return; }
      guTent = 0; var d0 = guFila.shift();
      if (!guFila.some(function(x){ return x.c.id === d0.c.id && x.k === d0.k; })) { delete guOtim[guKk(d0.c, d0.k)]; if (d0.c.id === guChat) guEstado[guKk(d0.c, d0.k)] = 'erro'; else delete guEstado[guKk(d0.c, d0.k)]; }
      guAssin = ''; if (d0.c.id === guChat) { guSujo = true; guNoLugar(d0.c); } if (d0.fim) d0.fim(false); guRodaFila(); return;
    }
    guTent = 0; var it = guFila.shift(); guVoo = it;
    var mud = {}; mud[it.k] = it.v;
    var p = LGU.ONDE[it.k] === 'p' ? guGravarContato(it.c, it.k, it.v) : gravarAtributos(it.c, mud, LGU.NOME[it.k] + ':', LGU.mostraV(it.v));
    p.then(function(ok){
      guVoo = null; var k = it.k, kk = guKk(it.c, k), mesma = it.c.id === guChat;
      var ainda = guFila.some(function(x){ return x.c.id === it.c.id && x.k === k; });
      if (!ainda) { delete guOtim[kk]; if (mesma && !guParou) guEstado[kk] = ok ? 'salvo' : 'erro'; else delete guEstado[kk]; } // erro só na tela da conversa que está aberta
      guAssin = ''; if (!guParou) guDesenhar(); // uma gravação que já estava no ar termina, mas depois do «Atual» não redesenha nada
      if (it.fim) it.fim(!!ok);
      if (ok && !ainda && !guParou) setTimeout(function(){ if (guEstado[kk] === 'salvo') { delete guEstado[kk]; guAssin = ''; guSelos(); } }, 1800);
      guRodaFila();
    });
  }
  // o selo de estado ao lado do rótulo do campo: [classe, texto] ou nulo
  function guSeloDe(k){
    var e = guEstado[guChat + '|' + k];
    return e === 'salvando' ? ['sv', 'Salvando…'] : e === 'salvo' ? ['ok', 'Salvo'] : e === 'erro' ? ['erro', 'Não salvou. Tente de novo'] : e === 'confira' ? ['erro', 'Confira o valor'] : null;
  }
  // com o foco dentro do cartão (ou com um campo só gravando) ele NÃO é refeito: selos, barra, ✓, pílula e o botão «Mudar» mudam no lugar; o resto se acerta quando o foco sair
  function guSelos(){
    if (!guEl) return;
    var fs = guEl.querySelectorAll('.fd[data-k]');
    for (var i = 0; i < fs.length; i++) {
      var lb = fs[i].querySelector('label'); if (!lb) continue;
      var ems = lb.querySelectorAll('em'), j;
      for (j = 0; j < ems.length; j++) if (/^(sv|ok|erro)$/.test(ems[j].className)) lb.removeChild(ems[j]);
      var se = guSeloDe(fs[i].getAttribute('data-k')); if (se) lb.appendChild(guNo('em', se[0], se[1]));
    }
  }
  function guNoLugar(c){
    if (!guEl || !c) return;
    var etapa = guEtapaDe(c), d = LGU.dadosGuia(etapa, guAlvo, function(k){ return guValor(c, k); }, guTem), i;
    var ir = guEl.querySelector('.ir'); if (ir && guAlvo) ir.disabled = d.falta > 0 || salvando;
    var sp = guEl.querySelector('.bar span'); if (sp) sp.textContent = LGU.rotuloBarra(d.total, d.feitos);
    var fi = guEl.querySelector('.bar .tr i'); if (fi) fi.style.width = LGU.percentual(d.total, d.feitos) + '%';
    var pb = guEl.querySelector('.pill b'); if (pb) { pb.className = d.falta ? '' : 'ok'; pb.textContent = d.falta ? String(d.falta) : '✓'; }
    var rotP = guRotulo(etapa) + ' · ' + LGU.pilula(d.falta), pd = guEl.querySelector('.pill .dica'); if (pd) pd.textContent = rotP;
    var pl = guEl.querySelector('.pill'); if (pl) pl.setAttribute('aria-label', 'Guia da etapa: ' + rotP);
    var fs = guEl.querySelectorAll('.fd[data-k]');
    for (i = 0; i < fs.length; i++) {
      var k = fs[i].getAttribute('data-k'), v = guValor(c, k), df = guDef(k) || {}, cheio = LGU.tipoDoCampo(k, df, v) === 'date' ? !!LGU.dataDe(v) : LGU.satisfeito(k, v);
      fs[i].className = String(fs[i].className).replace(/\s*\bok\b/g, '') + (cheio ? ' ok' : '');
    }
    guSelos();
  }
  // o foco está dentro do cartão?
  function guFocoDentro(){
    if (!guEl || !guEl.parentNode) return false;
    var a = document.activeElement; return !!(a && a !== document.body && guEl.contains(a));
  }
  function guMudarEtapa(c){
    var novo = guAlvo; if (!novo || salvando) return;
    var mud = LGU.mudancaDaEtapa(novo, function(k){ return guValor(c, k); }, function(k){ return guReal(c, k); }, guTem, guValido);
    // conversa do Tratamento indo para etapa COMERCIAL (menu, trava ou botão «Próximo»: qualquer caminho do cartão): grava junto a saída do Tratamento (funil volta a Comercial, etapa_tratamento sai), num POST só; o Desfazer devolve todos os campos
    if (emTratamento(c)) mud = Object.assign(mud, mudancasDeSaida());
    var fim = function(ok){
      if (guParou) return;
      if (ok) { delete guSim[c.id]; guAlvo = null; guMsg = ''; guAberto = false; }
      else guMsg = 'Não deu para mudar a etapa agora. Tente de novo.';
      guAssin = ''; guDesenhar(true); // quem clicou em «Mudar» espera o resultado: aqui o cartão refaz (e o botão volta, sem ficar em «Mudando…»)
    };
    gravarAtributos(c, mud, 'Etapa:', guRotulo(novo)).then(fim, function(){ fim(false); });
  }
  function guCancelarTrava(c){ if (c) delete guSim[c.id]; guAlvo = null; guMsg = ''; guAberto = guVolta; guVolta = false; guAssin = ''; guDesenhar(true); }

  // ── um campo de verdade, dentro do guia ──
  function guCampo(c, k, op){
    var def = guDef(k) || {}, v = guValor(c, k), tipo = LGU.tipoDoCampo(k, def, v), ok = tipo === 'date' ? !!LGU.dataDe(v) : LGU.satisfeito(k, v), rasc = guAlvo && guSim[c.id] && Object.prototype.hasOwnProperty.call(guSim[c.id], k) && guSim[c.id][k] !== guReal(c, k);
    var w = guNo('div', 'fd' + (ok ? ' ok' : '') + (op ? ' op' : '') + (k === 'data_consulta' || k === 'hora_consulta' ? ' meia' : '')); w.setAttribute('data-k', k);
    var id = 'dd-gu-' + k, lb = guNo('label'); lb.setAttribute('for', id); lb.appendChild(guNo('span', '', LGU.NOME[k] || k));
    var selo = guSeloDe(k);
    if (selo) lb.appendChild(guNo('em', selo[0], selo[1]));
    else if (rasc) lb.appendChild(guNo('em', 'rasc', 'grava ao mudar'));
    else if (op) lb.appendChild(guNo('em', '', 'opcional'));
    w.appendChild(lb);
    var vals = Array.isArray(def.attribute_values) ? def.attribute_values : [];
    if (tipo === 'list' && vals.length && vals.length <= 4) {
      var sg = guNo('div', 'seg'); sg.setAttribute('role', 'group'); sg.setAttribute('aria-label', LGU.NOME[k] || k);
      vals.forEach(function(o, i){ var b = guNo('button', '', String(o)); b.type = 'button'; if (i === 0) b.id = id; b.setAttribute('aria-pressed', String(String(v) === String(o))); b.addEventListener('click', function(){ guGuardar(c, k, String(o), true); }); sg.appendChild(b); });
      w.appendChild(sg);
    } else if (tipo === 'list') {
      var s = guNo('select', 'in'); s.id = id; var o0 = guNo('option', '', 'Escolha…'); o0.setAttribute('value', ''); s.appendChild(o0);
      vals.forEach(function(o){ var op2 = guNo('option', '', String(o)); op2.setAttribute('value', String(o)); if (String(v) === String(o)) op2.selected = true; s.appendChild(op2); });
      s.addEventListener('change', function(){ guGuardar(c, k, String(s.value), false); }); w.appendChild(s);
    } else if (tipo === 'checkbox') {
      var sg2 = guNo('div', 'seg'); sg2.setAttribute('role', 'group'); sg2.setAttribute('aria-label', LGU.NOME[k] || k);
      [['Sim', true], ['Não', false]].forEach(function(p, i){ var b = guNo('button', '', p[0]); b.type = 'button'; if (i === 0) b.id = id; b.setAttribute('aria-pressed', String(v === p[1])); b.addEventListener('click', function(){ guGuardar(c, k, p[1], true); }); sg2.appendChild(b); });
      w.appendChild(sg2);
    } else {
      var lin = guNo('div', 'lin' + (tipo === 'currency' ? ' rs' : '')), i = guNo('input', 'in'); i.id = id;
      i.type = tipo === 'date' ? 'date' : tipo === 'hora' ? 'time' : (tipo === 'number' || tipo === 'currency') ? 'number' : 'text';
      if (tipo === 'currency') { i.step = '0.01'; i.min = '0'; i.inputMode = 'decimal'; }
      if (k === 'quem_agendou') i.placeholder = 'Seu nome'; if (k === 'programa') i.placeholder = 'Nome do programa';
      if (ok) i.setAttribute('value', tipo === 'date' ? LGU.dataDe(v) : String(v));
      // data e hora NÃO gravam no «change» da digitação (o Chrome dispara com 14:03 a caminho de 14:30 e com o ano 0002): gravam ao sair do campo ou no Enter,
      // e só se o valor estiver completo e válido. O que vem do seletor nativo (sem teclado) passa pela mesma conferência
      var dh = tipo === 'date' || k === 'hora_consulta', digitando = false, pend = null, ultimo = tipo === 'date' ? LGU.dataDe(v) : k === 'hora_consulta' ? (LGU.horaGravavel(v) || String(v == null ? '' : v)) : '';
      var gravaDH = function(){
        digitando = false; if (pend) { clearTimeout(pend); pend = null; } var t = String(i.value); if (t === '') return; // vazio ou meio digitado: nunca grava (apagaria o que já está lá)
        var x = tipo === 'date' ? (LGU.dataValida(t) ? t : '') : LGU.horaGravavel(t);
        if (!x) { guEstado[guKk(c, k)] = 'confira'; guSelos(); setTimeout(function(){ if (guEstado[guKk(c, k)] === 'confira') { delete guEstado[guKk(c, k)]; guSelos(); } }, 3000); return; }
        if (x === ultimo) return;
        guFoco = ''; guGuardar(c, k, x, false, function(ok){ if (ok) ultimo = x; }); // «ultimo» só vale depois de gravar: se falhar, o Enter de novo tenta outra vez
      };
      i.addEventListener('change', function(){
        // sem tecla antes = seletor nativo: grava depois de meio segundo (qualquer tecla ou sair do campo antes disso assume); digitando, só ao sair
        if (dh) { if (!digitando) { if (pend) clearTimeout(pend); pend = setTimeout(function(){ pend = null; gravaDH(); }, 500); } return; }
        guFoco = ''; var t = String(i.value); guGuardar(c, k, i.type === 'number' ? (t === '' ? '' : Number(t)) : t.trim(), false);
      });
      i.addEventListener('blur', function(){ if (dh) gravaDH(); });
      // na trava o «Mudar» liga assim que o último campo tem valor bom, sem esperar a pessoa sair dele (só valor completo e válido vira rascunho)
      i.addEventListener('input', function(){
        if (!guAlvo) return; var t = String(i.value), x = dh ? (tipo === 'date' ? (LGU.dataValida(t) ? t : '') : LGU.horaGravavel(t)) : i.type === 'number' ? (t === '' || isNaN(Number(t)) ? '' : Number(t)) : t.trim();
        var sm = guSim[c.id] || (guSim[c.id] = {});
        if (x === '' || x === undefined) delete sm[k]; else sm[k] = x; // vazio ou meio digitado: o rascunho antigo sai (nunca gravar um valor que não está na tela)
        guNoLugar(c);
      });
      i.addEventListener('keydown', function(e){
        if (e.key === 'Enter') { e.preventDefault(); if (dh) gravaDH(); i.blur(); return; }
        if (dh && e.key !== 'Tab' && e.key !== 'Shift') { digitando = true; if (pend) { clearTimeout(pend); pend = null; } }
      });
      lin.appendChild(i); w.appendChild(lin);
      var atalhos = tipo === 'date' ? [['Hoje', guIsoDia(0)], ['Amanhã', guIsoDia(1)]] : k === 'quem_agendou' && guEu() ? [['Eu', guEu()]] : [];
      if (atalhos.length) {
        var ch = guNo('div', 'ch'); atalhos.forEach(function(a){ var b = guNo('button', '', a[0]); b.type = 'button'; b.addEventListener('click', function(){ guGuardar(c, k, a[1], true); }); ch.appendChild(b); });
        if (tipo === 'date') w.appendChild(ch); else { lin.className += ' com-ch'; lin.appendChild(ch); }
      }
    }
    return w;
  }

  // onde o cartão fica: embaixo do 🕘; no celular o 🕘 é escondido pelo visual, então o cartão ocupa o lugar dele (o 2º lugar, logo abaixo do perfil). Sem área de mensagens à vista = sem âncora
  function guAncora(){
    var b = document.querySelector('[data-dd-wa-reg-btn]'); if (!b || b.hidden) return null;
    var r = b.getBoundingClientRect();
    if (r && r.width > 0) return { top: Math.round(r.bottom + 24), right: Math.max(0, Math.round((window.innerWidth || 0) - r.right)) }; // 24 = 10 de vão + 14 do nome «Registros» escrito embaixo do 🕘
    var st = document.documentElement.style, topo = parseFloat(st.getPropertyValue('--dd-wa-ferr-topo')), dir = parseFloat(st.getPropertyValue('--dd-wa-ferr-dir'));
    if (!(topo >= 0) || !(dir >= 0)) return null;
    return { top: Math.round(topo + 56), right: Math.round(dir) };
  }
  function guPosicionar(anc){
    if (!guEl) return;
    var t = anc.top + 'px', r = anc.right + 'px';
    if (guEl.style.top !== t) guEl.style.top = t;
    if (guEl.style.right !== r) guEl.style.right = r;
    guEncaixar();
  }
  // o cartão ABERTO nunca cobre mensagem nem a caixa de resposta (21/12): LADO ou DOCA (LGU.modoDoGuia), a lista de mensagens reserva a folga (marca data-dd-gu e variável --dd-gu-reserva no <html>) e o cartão rola por dentro
  function guSemReserva(){
    var h = document.documentElement; if (h.hasAttribute('data-dd-gu')) h.removeAttribute('data-dd-gu'); if (h.style && h.style.removeProperty && h.style.getPropertyValue('--dd-gu-reserva')) h.style.removeProperty('--dd-gu-reserva');
  }
  function guEncaixar(){
    var cd = guEl && guEl.querySelector('.card'), area = document.querySelector('.conversation-details-wrap > div.h-full.min-h-0'), aberto = !!guEl && /(^|\s)ab(\s|$)/.test(guEl.className);
    if (!cd) { guSemReserva(); return; }
    var ar = area && area.getBoundingClientRect();
    if (!aberto || !ar || !(ar.width > 0)) { guSemReserva(); return; }
    var resp = document.querySelector('.reply-box'), rr = resp && resp.getBoundingClientRect(), base = rr && rr.height > 0 && rr.top > ar.top ? rr.top : ar.bottom, modo = LGU.modoDoGuia(ar.width), est = cd.style;
    if (guEl.getAttribute('data-modo') !== modo) guEl.setAttribute('data-modo', modo);
    var larg = window.innerWidth || 0, alt = window.innerHeight || 0, mh;
    if (modo === 'doca') {
      var e = Math.round(ar.left + 8) + 'px', d = Math.round(larg - ar.right + 8) + 'px', b = Math.round(alt - base + 8) + 'px';
      if (est.left !== e) est.left = e; if (est.right !== d) est.right = d; if (est.bottom !== b) est.bottom = b; if (est.top) est.top = '';
      mh = LGU.alturaMaxDoGuia('doca', ar.top, ar.height, base, 0, ar.width);
    } else {
      if (est.left) est.left = ''; if (est.right) est.right = ''; if (est.bottom) est.bottom = '';
      mh = LGU.alturaMaxDoGuia('lado', ar.top, ar.height, base, cd.getBoundingClientRect().top);
    }
    var mhs = mh + 'px'; if (est.maxHeight !== mhs) est.maxHeight = mhs;
    var cr = cd.getBoundingClientRect(), v = LGU.reservaDoGuia(modo, ar.right, cr.left, cr.height) + 'px', h = document.documentElement;
    if (h.getAttribute('data-dd-gu') === modo && h.style.getPropertyValue('--dd-gu-reserva') === v) return;
    // a lista de mensagens está colada no fim? então continua colada no fim depois da folga (a última mensagem não fica atrás do cartão)
    var ul = document.querySelector('ul.conversation-panel'), colada = !!ul && ul.scrollHeight - ul.scrollTop - ul.clientHeight < 48;
    h.setAttribute('data-dd-gu', modo); h.style.setProperty('--dd-gu-reserva', v);
    if (colada && ul) ul.scrollTop = ul.scrollHeight;
  }
  function guFechar(foco){
    if (guAlvo) { var c = conversa(); if (c) delete guSim[c.id]; guAlvo = null; guMsg = ''; }
    guAberto = false; guAssin = ''; guDesenhar(true);
    if (foco && guEl) { var p = guEl.querySelector('.pill'); if (p && p.focus) p.focus(); }
  }
  // forcar = a pessoa acabou de clicar num botão do cartão. Sem isso, com o foco DENTRO do cartão ele nunca é refeito: marca «sujo» e refaz quando o foco sair
  function guDesenhar(forcar){
    var c = conversa(), anc = guAncora(), cel = telaDeCelular();
    if (guParou || !visualWap() || !c || !c.id || !anc || !defsCw || (cel && document.querySelector('section > div.max-w-sm.fixed'))) { guTirar(); return; }
    if (guChat !== c.id) { guChat = c.id; guAlvo = null; guMsg = ''; guAberto = false; guSim = {}; } // outro paciente: nada do anterior (rascunho) vem junto; selos e valores no ar são por conversa e não vazam
    var etapa = guEtapaDe(c), d = LGU.dadosGuia(etapa, guAlvo, function(k){ return guValor(c, k); }, guTem);
    var ass = [c.id, etapa, guAberto, guAlvo, guMsg, JSON.stringify(guSim[c.id] || {}), JSON.stringify(guEstadoDe(c)), JSON.stringify(chatComSobre(c).custom_attributes || {}), JSON.stringify(guAtributosContato(c)), !!guDefsC, salvando].join('|');
    var existentes = document.querySelectorAll('#dd-gu'), i;
    for (i = 1; i < existentes.length; i++) if (existentes[i].parentNode) existentes[i].parentNode.removeChild(existentes[i]); // sobra de reaplicação: nunca dois
    if (existentes.length) guEl = existentes[0];
    if (guEl && !guEl.parentNode) guEl = null;
    if (guEl && ass === guAssin) { guSujo = false; guPosicionar(anc); return; }
    // nunca refaz embaixo de quem digita ou escolhe (nem com a assinatura zerada): só o selo muda no lugar. Outra conversa é a exceção: o cartão velho gravaria no paciente errado
    if (!forcar && guEl && guDe === c.id && guFocoDentro()) { guSujo = true; guNoLugar(c); guPosicionar(anc); return; }
    guAssin = ass; guSujo = false; guDe = c.id; if (guEl && guEl.parentNode) guEl.parentNode.removeChild(guEl);
    var gu = guNo('div'); gu.id = 'dd-gu'; gu.setAttribute('role', 'complementary'); gu.setAttribute('aria-label', 'Guia da etapa');
    if (guAberto || guAlvo) gu.className = 'ab';
    if (guAlvo) gu.setAttribute('data-trava', '1');
    var p = guNo('button', 'pill'); p.type = 'button'; p.setAttribute('aria-expanded', String(!!(guAberto || guAlvo))); 
    var rotP = guRotulo(etapa) + ' · ' + LGU.pilula(d.falta); p.setAttribute('aria-label', 'Guia da etapa: ' + rotP); p.removeAttribute('title');
    p.appendChild(guNo('span', 'dica', rotP)); p.appendChild(guNo('b', d.falta ? '' : 'ok', d.falta ? String(d.falta) : '✓'));
    p.addEventListener('click', function(){ if (guAberto || guAlvo) guFechar(false); else { guAberto = true; guAssin = ''; guDesenhar(true); } });
    gu.appendChild(p);
    var card = guNo('div', 'card'), cab = guNo('div', 'cab'), tt = guNo('div', 'tt');
    tt.appendChild(guNo('span', 'sup', guAlvo ? 'Para mudar a etapa para' : 'O que fazer agora')); tt.appendChild(guNo('span', 'et', guRotulo(guAlvo || etapa)));
    var mn = guNo('button', 'min', guAlvo ? '×' : '–'); mn.type = 'button'; mn.title = guAlvo ? 'Cancelar' : 'Recolher o guia'; mn.setAttribute('aria-label', mn.title);
    mn.addEventListener('click', function(){ guFechar(true); });
    cab.appendChild(guNo('i', 'ic')); cab.appendChild(tt); cab.appendChild(mn); card.appendChild(cab);
    // conversa do Tratamento: o aviso vale para QUALQUER caminho que abre o cartão com um destino comercial (menu, trava, «Próximo»)
    var msgTxt = (guAlvo && emTratamento(c) ? 'Esta conversa está no funil Tratamento: ao mudar, ela volta para o Comercial. ' : '') + guMsg;
    if (msgTxt.trim()) { var mg = guNo('div', 'msg', msgTxt.trim()); mg.setAttribute('role', 'alert'); card.appendChild(mg); }
    var bar = guNo('div', 'bar'), tr = guNo('div', 'tr'), fi = guNo('i'); fi.style.width = LGU.percentual(d.total, d.feitos) + '%'; tr.appendChild(fi);
    bar.appendChild(tr); bar.appendChild(guNo('span', '', LGU.rotuloBarra(d.total, d.feitos))); card.appendChild(bar);
    if (!guMsg) card.appendChild(guNo('div', 'faz', guAlvo ? 'Preencha e clique em mudar: os campos e a etapa gravam juntos.' : d.G.faz));
    var fds = guNo('div', 'fds'); d.lista.forEach(function(it){ fds.appendChild(guCampo(c, it[0], it[1])); }); card.appendChild(fds);
    if (guAlvo) {
      var at = LGU.autoDaEtapa(guAlvo, guValido); if (at) card.appendChild(guNo('div', 'auto', at));
      var ac = guNo('div', 'acoes'), cn = guNo('button', 'cancel', 'Cancelar'); cn.type = 'button'; cn.addEventListener('click', function(){ guCancelarTrava(c); });
      var ir = guNo('button', 'ir', 'Mudar para ' + guRotulo(guAlvo)); ir.type = 'button'; ir.disabled = d.falta > 0 || salvando; if (d.falta) ir.title = 'Preencha os campos acima para liberar';
      ir.addEventListener('click', function(){ if (ir.disabled) return; if (salvando) { guNoLugar(c); return; } ir.disabled = true; ir.textContent = 'Mudando…'; guMudarEtapa(c); }); // gravando outra coisa: não troca o texto (ficaria preso em «Mudando…» sem POST); o botão desliga e a passada seguinte o religa
      ac.appendChild(cn); ac.appendChild(ir); card.appendChild(ac);
    } else if (d.G.prox) {
      if (guValido('etapa', d.G.prox[0])) { // o próximo só aparece se a etapa existe no CRM desta conta (nunca grava uma etapa que não existe)
      var pr = guNo('div', 'pr'), ir2 = guNo('button', 'ir2', 'Próximo: ' + guRotulo(d.G.prox[0])); ir2.type = 'button';
      ir2.addEventListener('click', function(){ guVolta = true; guAlvo = d.G.prox[0]; guMsg = ''; guAssin = ''; guDesenhar(true); });
      pr.appendChild(guNo('small', '', d.G.prox[1].charAt(0).toUpperCase() + d.G.prox[1].slice(1))); pr.appendChild(ir2); card.appendChild(pr);
      }
    } else card.appendChild(guNo('div', 'fim', d.G.fim || 'Não há próximo passo nesta etapa.'));
    gu.appendChild(card);
    // o foco saiu do cartão (e não foi para outro lugar dentro dele): se ficou algo por refazer, refaz agora
    gu.addEventListener('focusout', function(e){
      var r = e && e.relatedTarget; if (!guSujo || (r && gu.contains(r))) return;
      setTimeout(function(){ if (guSujo && !guFocoDentro()) guDesenhar(); }, 120);
    });
    gu.addEventListener('keydown', function(e){ if (e.key === 'Escape' && (guAberto || guAlvo)) { e.stopPropagation(); guFechar(true); } });
    guEl = gu; document.body.appendChild(gu); guPosicionar(anc);
    if (guFoco) { var f = gu.querySelector('#dd-gu-' + guFoco); if (f && f.focus) f.focus(); guFoco = ''; }
  }
  // a trava: o clique num item do menu «Etapa» com campo GRAVADO faltando não passa; o cartão abre pedindo o que falta
  function guTrava(ev){
    var b = ev.target && ev.target.closest ? ev.target.closest('[data-dd-wa-etapa] > .menu button[data-grava]') : null; if (!b) return;
    var novo = b.getAttribute('data-grava'), c = conversa();
    if (!c || !LGU.REQ[novo] || !defsCw || !guDefsC) return; // sem as definições lidas a trava não segura nada
    var falta = LGU.faltaPara(novo, function(k){ return guReal(c, k); }, guTem);
    // Perdido passa SEMPRE pelo cartão: o motivo escolhido no submenu antigo não conferia as ligações (com o motivo e as 3 ligações já gravados o cartão só pede o «Mudar»)
    if (!falta.length && novo !== 'Perdido') return;
    ev.stopImmediatePropagation(); ev.preventDefault();
    fecharEtapa(false);
    guVolta = guAberto; guAlvo = novo; guChat = c.id; guAberto = true; guFoco = falta[0] || ''; // «Cancelar» devolve o cartão ao que era: fechado, se foi o menu que o abriu
    guMsg = falta.length ? LGU.textoFalta(guRotulo(novo), falta.map(function(k){ return LGU.NOME[k] || k; })) : ''; // Perdido com tudo já gravado abre o cartão sem aviso (antes dizia «falta: .»)
    guAssin = ''; guDesenhar();
  }
  // as definições da conta: o modo guarda 10 min quando LEEM; quando a leitura FALHA ele tentaria de novo a cada passada (1 GET por segundo). Aqui, depois de uma falha: espera 60 s, dobrando até 10 min
  function guLerDefs(){
    if (guDefsLendo || Date.now() < guDefsProx) return;
    guDefsLendo = true; var antes = JSON.stringify(defsCw);
    carregarDefs().then(function(){
      guDefsLendo = false; guDefsEsp = 0; guDefsProx = 0;
      if (JSON.stringify(defsCw) !== antes) guAssin = '';
    }, function(){
      guDefsLendo = false; guDefsEsp = guDefsEsp ? Math.min(guDefsEsp * 2, 600000) : 60000; guDefsProx = Date.now() + guDefsEsp;
    });
  }
  function guAtualizar(){
    guParou = false;
    if (!guOuvindo) { guOuvindo = true; document.addEventListener('click', guTrava, true); }
    var c = conversa();
    // o guia vive junto do botão «Etapa»: sem ele na tela (sem conversa aberta, menu da barra aberto, celular) não há o que ler, nenhuma rede
    // refaz o cartão só quando as definições MUDAM (1ª leitura ou campo novo no CRM): zerar a assinatura a cada passada refazia o cartão todo segundo e apagava o que a pessoa digitava
    if (c && c.id && document.querySelector('[data-dd-wa-etapa]')) { guLerDefs(); guCarregarContato(); }
    guDesenhar();
  }
  function guLimpar(){
    if (guOuvindo) document.removeEventListener('click', guTrava, true);
    guOuvindo = false; guTirar(); guAberto = false; guAlvo = null; guMsg = ''; guSim = {}; guEstado = {}; guOtim = {}; guChat = 0; guSujo = false; guDe = 0;
    guParou = true; guFila = []; guTent = 0; if (guFilaT) { clearTimeout(guFilaT); guFilaT = 0; } // zera a fila e o temporizador; a gravação já no ar (guVoo) termina sem redesenhar
  }
`;

/** O que entra no `menu.js` no lugar de `__PACOTE2__`: as funções puras (`LGU`) e a cola com o DOM. */
export const logicaGuiaJs = () => `var LGU = (function(){${LOGICA_GUIA_JS}})();${GLUE_GUIA_JS}`;
