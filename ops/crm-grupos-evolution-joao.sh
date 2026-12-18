#!/usr/bin/env bash
# Põe o evento MESSAGES_UPSERT na lista de eventos do WEBHOOK da instância Evolution do número NÃO OFICIAL de Parauapebas (`parauapebas-unidade`, o 5883), para a aba «Grupos» do CRM receber
# as mensagens de grupo (mesmo endereço que já recebe leitura e presença: /api/public/evolution/lida). Roda no COMPUTADOR DO JOÃO (faz o ssh sozinho).
# NUNCA imprime chave, token nem o endereço completo do webhook (ele leva a chave `?k=`); NUNCA envia mensagem; NÃO mexe na integração Evolution→Chatwoot (o `ignoreJids: ["@g.us"]` dela continua como está).
#
#   bash ops/crm-grupos-evolution-joao.sh medir                 # SÓ LEITURA: conexão, eventos do webhook, ignoreJids, quantos grupos, mensagens/dia (só contagem) e quantos avisos a mais o webhook passa a receber
#   bash ops/crm-grupos-evolution-joao.sh aplicar --confirmo    # 1) confere que o agente JÁ TEM a rota nova (deploy feito), 2) guarda os eventos de antes, 3) acrescenta MESSAGES_UPSERT, 4) confere o resultado e, se algo saiu diferente do esperado, DEVOLVE o que estava
#   bash ops/crm-grupos-evolution-joao.sh desfazer --confirmo   # volta aos eventos de antes (os do arquivo de estado); recusa se não achar o que o aplicar deixou
#
# ORDEM (por que): (1) deploy do PR do backend (a tabela e a rota nascem no deploy); (2) ligar a chave `chatwoot-grupos` em Parauapebas (tela de automações); (3) `aplicar`; (4) a gerente abre «Grupos» → «Escolher grupos».
# Com a chave DESLIGADA o agente ignora todo aviso de grupo sem nem ler o corpo; com ela ligada e NENHUM grupo escolhido também não grava nada. Então aplicar antes da hora não faz mal, só gasta uns 180 avisos por dia.
# O que muda para o agente: o webhook passa a receber TAMBÉM as mensagens novas (as de conversa individual chegam e são descartadas na porta; medido em 15/12: ~1.270 mensagens em 7 dias = ~180/dia, ~0,13 por minuto).
# Repetir é seguro: o `aplicar` não faz nada se MESSAGES_UPSERT já está na lista; o `desfazer` recusa se não houver estado guardado.
# Variáveis: VPS (padrão root@89.116.214.130), CHAVE_SSH (padrão ~/.ssh/doutordigital_vps), INSTANCIA (padrão parauapebas-unidade), AGENTE (padrão https://agente-vps.doutordigitalconsultoria.com).
set -euo pipefail

VPS="${VPS:-root@89.116.214.130}"
CHAVE="${CHAVE_SSH:-$HOME/.ssh/doutordigital_vps}"
INSTANCIA="${INSTANCIA:-parauapebas-unidade}"
AGENTE="${AGENTE:-https://agente-vps.doutordigitalconsultoria.com}"
ESTADO="${ESTADO:-$HOME/.local/state/crm-grupos/eventos-antes-${INSTANCIA}.txt}"

[[ "$VPS" =~ ^[A-Za-z0-9._@-]+$ ]] || { echo "VPS inválida: $VPS"; exit 2; }
[[ "$INSTANCIA" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "INSTANCIA inválida: $INSTANCIA"; exit 2; }
[ -r "$CHAVE" ] || { echo "RECUSO: não achei a chave ssh em $CHAVE. Este comando roda no computador do João (que tem a chave da VPS), não aqui."; exit 1; }
MODO="${1:-}"; shift || true
CONFIRMO=0; for a in "$@"; do [ "$a" = "--confirmo" ] && CONFIRMO=1; done
case "$MODO" in medir|aplicar|desfazer) ;; *) echo "uso: $0 medir | aplicar --confirmo | desfazer --confirmo"; exit 2 ;; esac
if [ "$MODO" != "medir" ] && [ "$CONFIRMO" != 1 ]; then echo "RECUSO: $MODO muda o webhook da Evolution em produção. Rode de novo com --confirmo depois de ler o «medir»."; exit 2; fi

ssh_vps() { ssh -i "$CHAVE" -o ConnectTimeout=15 -o BatchMode=yes "$VPS" "$@"; }

# o código que roda DENTRO do contêiner da Evolution (que já tem a chave global no ambiente dela; ela nunca sai de lá). Lê e, só no aplicar/desfazer, escreve o webhook.
JS="$(mktemp)"; trap 'rm -f "$JS"' EXIT
cat > "$JS" <<'JSEOF'
const KEY = process.env.AUTHENTICATION_API_KEY;
const B = 'http://localhost:8080';
const INST = process.env.INSTANCIA;
const MODO = process.env.MODO;
const ALVO = (process.env.EVENTOS_ALVO || '').split(',').filter(Boolean);
const h = { apikey: KEY, 'Content-Type': 'application/json' };
const j = async (p, o = {}) => { const r = await fetch(B + p, { ...o, headers: h }); const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t.slice(0, 200); } return { s: r.status, d }; };
const lugar = (u) => { try { const x = new URL(u); return x.origin + x.pathname; } catch { return '(endereço ilegível)'; } };
const mesmo = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const lerWebhook = async () => { const w = await j('/webhook/find/' + INST); if (w.s !== 200 || !w.d || typeof w.d !== 'object') throw new Error('não consegui ler o webhook (status ' + w.s + ')'); return w.d; };
const gravar = async (w, eventos) => {
  const corpo = { webhook: { enabled: w.enabled !== false, url: w.url, byEvents: w.webhookByEvents === true, base64: w.webhookBase64 === true, events: eventos } };
  if (w.headers && typeof w.headers === 'object' && Object.keys(w.headers).length) corpo.webhook.headers = w.headers;
  return j('/webhook/set/' + INST, { method: 'POST', body: JSON.stringify(corpo) });
};
const conferir = async (antes, eventos) => {
  const depois = await lerWebhook();
  const ok = mesmo(depois.events || [], eventos) && depois.url === antes.url && (depois.webhookByEvents === true) === (antes.webhookByEvents === true) && (depois.webhookBase64 === true) === (antes.webhookBase64 === true) && depois.enabled !== false;
  return { ok, depois };
};

const w = await lerWebhook();
const eventos = Array.isArray(w.events) ? w.events : [];
const tem = eventos.includes('MESSAGES_UPSERT');
if (MODO === 'medir') {
  const inst = await j('/instance/connectionState/' + INST);
  const cw = await j('/chatwoot/find/' + INST);
  const grupos = await j(`/group/fetchAllGroups/${INST}?getParticipants=false`);
  console.log(`instancia=${INST} conexao=${inst.d?.instance?.state ?? inst.s}`);
  console.log(`webhook: ativo=${w.enabled !== false} destino=${lugar(w.url)} (a chave ?k= não é impressa) byEvents=${w.webhookByEvents === true} base64=${w.webhookBase64 === true}`);
  console.log(`eventos agora: ${eventos.join(',') || '(nenhum)'}`);
  console.log(`MESSAGES_UPSERT ja esta na lista: ${tem ? 'SIM (o aplicar nao faz nada)' : 'NAO'}`);
  console.log(`integracao Evolution->Chatwoot: ativa=${cw.d?.enabled} ignoreJids=${JSON.stringify(cw.d?.ignoreJids)} (o script NAO mexe nisto)`);
  console.log(`grupos do numero: ${Array.isArray(grupos.d) ? grupos.d.length : 'sem leitura'}`);
  // volume: só contagem por dia dos últimos 7 dias (nenhum texto, nome ou telefone é lido além do que a contagem precisa)
  const corte = Math.floor(Date.now() / 1000) - 7 * 86400;
  let page = 1, grupo = 0, individual = 0, lid = 0; const porDia = {};
  for (;;) {
    const r = await j(`/chat/findMessages/${INST}`, { method: 'POST', body: JSON.stringify({ where: {}, page, offset: 500 }) });
    const m = r.d?.messages; if (!m) break;
    const rec = m.records ?? []; if (!rec.length) break;
    let novo = false;
    for (const x of rec) { const ts = Number(x.messageTimestamp); if (ts < corte) continue; novo = true; const jid = x.key?.remoteJid ?? ''; if (jid.endsWith('@g.us')) grupo++; else if (jid.endsWith('@lid')) lid++; else individual++; const d = new Date((ts - 10800) * 1000).toISOString().slice(0, 10); porDia[d] = (porDia[d] ?? 0) + 1; }
    if (!novo || page >= m.pages || page >= 30) break; page++;
  }
  const tot = grupo + individual + lid;
  console.log(`mensagens nos ultimos 7 dias: total=${tot} (grupo=${grupo} individual=${individual + lid}) => ~${(tot / 7).toFixed(0)} avisos novos por dia no webhook; por dia: ${JSON.stringify(porDia)}`);
} else if (MODO === 'aplicar') {
  if (tem) { console.log('MESSAGES_UPSERT já está na lista: nada a fazer.'); process.exit(0); }
  const novos = [...eventos, 'MESSAGES_UPSERT'];
  console.log('ANTES_EVENTOS=' + eventos.join(','));
  const r = await gravar(w, novos);
  console.log('webhook/set status=' + r.s);
  const c = await conferir(w, novos);
  if (r.s >= 300 || !c.ok) {
    console.log('ALGO SAIU DIFERENTE DO ESPERADO — devolvendo o que estava.');
    const volta = await gravar(w, eventos);
    const v = await conferir(w, eventos);
    console.log('devolvido: status=' + volta.s + ' conferido=' + v.ok + ' eventos agora: ' + (v.depois.events || []).join(','));
    process.exit(3);
  }
  console.log('OK: eventos agora = ' + (c.depois.events || []).join(',') + ' | destino igual ao de antes: sim');
} else if (MODO === 'desfazer') {
  if (!ALVO.length) { console.log('RECUSO: sem eventos de antes.'); process.exit(4); }
  if (!tem) { console.log('MESSAGES_UPSERT já não está na lista: nada a fazer.'); process.exit(0); }
  const r = await gravar(w, ALVO);
  const c = await conferir(w, ALVO);
  console.log('webhook/set status=' + r.s + ' conferido=' + c.ok + ' eventos agora: ' + (c.depois.events || []).join(','));
  if (r.s >= 300 || !c.ok) process.exit(3);
}
JSEOF

rodar_js() { # $1 = modo ; $2 = eventos alvo (opcional)
  ssh_vps "C=\$(docker ps -qf name=evolution_api | head -1); [ -n \"\$C\" ] || { echo 'RECUSO: não achei o contêiner da Evolution'; exit 5; }; docker exec -i -e MODO='$1' -e INSTANCIA='$INSTANCIA' -e EVENTOS_ALVO='${2:-}' \$C node --input-type=module -" < "$JS"
}

case "$MODO" in
  medir)
    rodar_js medir
    echo "--- o agente já tem a rota nova? (404 sem corpo = sim, o deploy foi feito; 401 «unauthenticated» = ainda não: a rota não existe)"
    echo "GET $AGENTE/api/public/grupos-arquivo sem assinatura -> $(curl -s -o /dev/null -m 15 -w '%{http_code}' "$AGENTE/api/public/grupos-arquivo" || echo falhou)"
    ;;
  aplicar)
    # a rota nova existe quando `/arquivo` sem assinatura responde 404 SEM corpo; rota que não existe cai no 401 «unauthenticated» do porteiro da API (medido em 15/12: qualquer caminho inexistente dá 401)
    COD="$(curl -s -o /tmp/.crm-grupos-prova.$$ -m 15 -w '%{http_code}' "$AGENTE/api/public/grupos-arquivo" || echo 000)"; CORPO="$(head -c 80 /tmp/.crm-grupos-prova.$$ 2>/dev/null || true)"; rm -f /tmp/.crm-grupos-prova.$$
    { [ "$COD" = "404" ] && [ -z "$CORPO" ]; } || { echo "RECUSO: o agente respondeu $COD em /api/public/grupos-arquivo (esperado 404 sem corpo = rota nova no ar). Faça o deploy do PR dos Grupos primeiro; nada foi alterado."; exit 1; }
    mkdir -p "$(dirname "$ESTADO")"
    SAIDA="$(rodar_js aplicar)" || { echo "$SAIDA"; echo "O aplicar terminou com erro (ver acima)."; exit 3; }
    echo "$SAIDA"
    ANTES="$(printf '%s\n' "$SAIDA" | sed -n 's/^ANTES_EVENTOS=//p' | head -1)"
    if [ -n "$ANTES" ]; then
      [ -s "$ESTADO" ] || { printf '%s\n' "$ANTES" > "$ESTADO"; chmod 600 "$ESTADO"; echo "estado guardado em $ESTADO (só os nomes dos eventos de antes)"; }
    fi
    ;;
  desfazer)
    [ -s "$ESTADO" ] || { echo "RECUSO: não achei $ESTADO (o que o aplicar deixou). Nada foi alterado."; exit 1; }
    rodar_js desfazer "$(head -1 "$ESTADO")" && mv "$ESTADO" "$ESTADO.desfeito-$(date +%Y%m%d%H%M%S)"
    ;;
esac
