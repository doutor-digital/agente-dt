#!/usr/bin/env bash
# BATIMENTO DO VIGIA DE MENÇÕES (E4, 17/12/2026) — roda no PC do João por cron a cada 5 min:
#   */5 * * * * /usr/bin/env bash $HOME/agente-dt/ops/vigia-batimento-joao.sh
# O vigia (cron de 1 min) reabre .vigia.lock a cada rodada; se o lock tem até 3 min, grava a hora na variável de repositório
# VIGIA_BATIMENTO, que o vigia-externo (GitHub) confere. Vigia parado = NÃO bate, e o GitHub percebe a falta (só de 08h às 20h).
# PAUSADO de propósito = grava «pausado» (não alerta). Não lê nem imprime segredo; usa o `gh` já logado. Desfazer: tirar a linha do cron.
set -u
D="${VIGIA_DIR:-$HOME/Kommo-Integracao/_replicacao/vigia-mencoes}"
if [ -e "$D/PAUSADO" ]; then
  V="pausado"
else
  idade=$(( $(date +%s) - $(stat -c %Y "$D/.vigia.lock" 2>/dev/null || echo 0) ))
  [ "$idade" -le 180 ] || exit 0
  V="$(date +%s)"
fi
# se o `gh` perdeu o login (ou não está no PATH do cron), o batimento para de subir e o GitHub acusaria o vigia: deixa a prova do erro num arquivo (sem segredo)
timeout 30 gh variable set VIGIA_BATIMENTO --body "$V" -R doutor-digital/agente-dt >/dev/null 2>&1 || echo "$(date -Is) gh variable set falhou (login do gh? PATH do cron?)" >> "$D/.batimento-erro.log" 
