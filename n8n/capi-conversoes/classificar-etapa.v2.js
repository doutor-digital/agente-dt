// ═══ ETAPA DA KOMMO → EVENTOS DA META (v2, cadeia com backfill) ══════════════════
// Regra do João (08/09/2026): todo lead QUENTE gera Lead; ao AGENDAR sai Lead (se ainda não
// saiu) + AddToCart; COMPARECEU = InitiateCheckout; GANHO = Purchase. Nunca em dobro: o
// event_id é determinístico (evento + lead) e o UNIQUE de capi_envios segura o repetido.
//
// O que muda em relação à v1:
//  1. Lead sai com Quente em QUALQUER etapa pré-agendamento (Incoming, EM QUALIFICAÇÃO,
//     EM ESPERA) — antes só em EM QUALIFICAÇÃO, e a SDR marca Quente onde o lead estiver.
//  2. Cada etapa emite a CADEIA inteira até ela (cfg.cadeia, montada por nome de etapa no
//     script de aplicação): lead que pulou etapa não fica com Purchase sem Lead/AddToCart.
//  3. Um item de saída por evento (o resto do fluxo já trata lista).
const cfg = $('Config').first().json.cfg;

function corpo(j) {
  if (!j) return {};
  if (typeof j === 'string') { try { return JSON.parse(j); } catch (e) { return {}; } }
  if (typeof j.data === 'string') { try { return JSON.parse(j.data); } catch (e) { return j; } }
  return j;
}

const NOME = { quente: 'LeadSubmitted', qualificado: 'QualifiedLead', agendado: 'AddToCart', compareceu: 'InitiateCheckout', ganho: 'Purchase' };
const agora = Math.floor(Date.now() / 1000);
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

  let eventos = [];
  if (cfg.cadeia && cfg.cadeia[status]) eventos = [...cfg.cadeia[status]];
  else if (quente && (cfg.preAgendado || [cfg.statusQualificacao]).includes(status)) eventos = ['quente'];
  // QualifiedLead (2026-10-30) vem logo depois do Lead na ordem do funil, e evento mais
  // fundo dispara os anteriores: antes do agendamento sai só com o campo Quente (Morno
  // fica no Lead); da cadeia em diante sai sempre, mesmo sem o campo preenchido.
  const temCadeia = !!(cfg.cadeia && cfg.cadeia[status]);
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
