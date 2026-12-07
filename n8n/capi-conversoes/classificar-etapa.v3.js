// ═══ ETAPA DA KOMMO → EVENTOS DA META (v3, cadeia com backfill + funil TRATAMENTO) ═══
// Regra do João (08/09/2026): todo lead QUENTE gera Lead; ao AGENDAR sai Lead (se ainda não
// saiu) + AddToCart; COMPARECEU = InitiateCheckout; GANHO = Purchase. Nunca em dobro: o
// event_id é determinístico (evento + lead) e o UNIQUE de capi_envios segura o repetido.
//
// v3 (07/12/2026): o fechamento que PULA o GANHO também vira Purchase.
//   Semana 30/11–06/12: dos pacientes com clique de anúncio que fecharam, 2 não geraram Purchase
//   porque a SDR levou o cartão de COMPARECEU direto para EM TRATAMENTO (funil TRATAMENTO). Na v2
//   esse status não está em `cfg.cadeia` (que só conhece o funil COMERCIAL): nenhum item sai daqui
//   e o "Montar evento" nem chega a ver o lead. O efeito é o mesmo: fechamento sem Purchase.
//   Agora, no funil TRATAMENTO, EM TRATAMENTO emite a cadeia até o Purchase.
//
//   A ALTA (status 142 do funil TRATAMENTO) NÃO emite, de propósito: ex-paciente vai para a ALTA sem
//   passar pelo GANHO justamente para não gerar Purchase (franquia-move.ts, alta.controller.ts). Se a
//   ALTA emitisse, ex-paciente com cartão novo de anúncio viraria um Purchase falso de R$ 3.500. (Na v2
//   o 142 do funil TRATAMENTO cai na cadeia do GANHO e é descartado como `unidade_fora_do_mapa`:
//   432 descartes de Purchase / 102 leads em 30 dias nos funis TRATAMENTO das 17 unidades. Aqui o 142 do
//   TRATAMENTO simplesmente não emite.)
//
//   O UNIQUE de capi_envios impede o repetido de quem passou pelo GANHO antes.
//   Trava contra rajada de paciente antigo: o sincronizador da franquia mexe nos cartões do funil
//   TRATAMENTO o tempo todo, e cada mexida chega aqui pelo webhook. Só emite se o CARTÃO foi criado
//   há no máximo `cfg.tratamento.maxIdadeDias` (padrão 21). Quem fechou depois disso fica sem evento
//   de propósito: melhor perder um fechamento tardio do que mandar à Meta paciente de meses atrás.
//
// Sem `cfg.tratamento` (unidade ainda não migrada) o nó se comporta exatamente como a v2.
const cfg = $('Config').first().json.cfg;

function corpo(j) {
  if (!j) return {};
  if (typeof j === 'string') { try { return JSON.parse(j); } catch (e) { return {}; } }
  if (typeof j.data === 'string') { try { return JSON.parse(j.data); } catch (e) { return j; } }
  return j;
}

const NOME = { quente: 'LeadSubmitted', qualificado: 'QualifiedLead', agendado: 'AddToCart', compareceu: 'InitiateCheckout', ganho: 'Purchase' };
const agora = Math.floor(Date.now() / 1000);
const trat = cfg.tratamento || null;
const saida = [];

for (const item of $input.all()) {
  const lead = corpo(item.json);
  if (!lead || !lead.id) continue;

  const campos = new Map();
  for (const f of (lead.custom_fields_values || [])) campos.set(Number(f.field_id), (f.values || [])[0] || {});
  const clid = (campos.get(cfg.cfCtwaClid) || {}).value || null;
  // Desde 2026-10-30 Morno também gera Lead. Mesmo event_id (quente-<lead>), então quem
  // passa de Morno para Quente não conta duas vezes.
  const qualif = Number((campos.get(cfg.cfQualificacao) || {}).enum_id);
  const soQuente = qualif === cfg.enumQuente;
  const quente = soQuente || (cfg.enumMorno != null && qualif === cfg.enumMorno);
  const status = String(lead.status_id);
  const noTratamento = !!trat && String(lead.pipeline_id) === String(trat.pipelineId);

  let eventos = [];
  let temCadeia = false;
  if (noTratamento) {
    // Status 142 existe nos dois funis (GANHO no COMERCIAL, ALTA no TRATAMENTO): aqui a chave é
    // o status DENTRO do funil TRATAMENTO, nunca a `cfg.cadeia` do COMERCIAL. ALTA não está na cadeia.
    const idadeDias = (agora - Number(lead.created_at || 0)) / 86400;
    const novo = Number(lead.created_at) > 0 && idadeDias <= Number(trat.maxIdadeDias || 21);
    if (novo && trat.cadeia && trat.cadeia[status]) eventos = [...trat.cadeia[status]];
    temCadeia = eventos.length > 0;
  } else {
    if (cfg.cadeia && cfg.cadeia[status]) eventos = [...cfg.cadeia[status]];
    else if (quente && (cfg.preAgendado || [cfg.statusQualificacao]).includes(status)) eventos = ['quente'];
    temCadeia = !!(cfg.cadeia && cfg.cadeia[status]);
  }
  // QualifiedLead (2026-10-30) vem logo depois do Lead na ordem do funil, e evento mais
  // fundo dispara os anteriores: antes do agendamento sai só com o campo Quente (Morno
  // fica no Lead); da cadeia em diante sai sempre, mesmo sem o campo preenchido.
  if (eventos.includes('quente') && (temCadeia || soQuente)) eventos.splice(eventos.indexOf('quente') + 1, 0, 'qualificado');

  for (const ev of eventos) {
    saida.push({ json: {
      event_name: NOME[ev],
      event_id: ev + '-' + lead.id,
      event_time: agora,
      ctwa_clid: clid,
      kommo_lead_id: String(lead.id),
      pipeline_id: String(lead.pipeline_id),
      telefone: null,
      wamid: null,
      valor: ev === 'ganho' ? Number(lead.price || 0) : null,
    }});
  }
}

return saida;
