#!/usr/bin/env bash
# BATIMENTO DO VIGIA DE MENÇÕES (E4) — roda no PC do João por cron a cada 5 min.
#
# INSTALAÇÃO (uma cópia FORA do repositório, na pasta do vigia-mencoes; NÃO aponte o cron para um checkout do agente-dt: o checkout
# compartilhado fica em outros branches, o arquivo some e o cron falha calado → alerta falso de «vigia parado»):
#   cp ops/vigia-batimento-joao.sh ~/Kommo-Integracao/_replicacao/vigia-mencoes/vigia-batimento.sh
#   */5 * * * * /usr/bin/env bash $HOME/Kommo-Integracao/_replicacao/vigia-mencoes/vigia-batimento.sh
# (o script descobre sozinho a pasta onde está: é a pasta do vigia; VIGIA_DIR só para teste). Desfazer: tirar a linha do cron.
#
# O que faz: o vigia (cron de 1 min) reabre .vigia.lock a cada rodada (vigia.py abre o lock antes de qualquer trabalho). Aqui grava na variável de
# repositório VIGIA_BATIMENTO a HORA DO LOCK (epoch, `stat -c %Y`), sempre: lock velho grava hora velha, e o vigia-externo (GitHub) vê o atraso.
# Existindo PAUSADO (parado de propósito) grava «pausado» (não alerta); apagado o PAUSADO, a próxima rodada volta a gravar a hora do lock.
# Sem lock grava 0 (= sem batimento). Não lê nem imprime segredo; usa o `gh` já logado (VIGIA_GH só para teste).
set -u
D="${VIGIA_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}"
# o cron roda sem PATH (só /usr/bin:/bin): o `gh` do João fica em ~/.local/bin
export PATH="${HOME:-/root}/.local/bin:/usr/local/bin:$PATH"
GH="${VIGIA_GH:-gh}"
if [ -e "$D/PAUSADO" ]; then
  V="pausado"
else
  V="$(stat -c %Y "$D/.vigia.lock" 2>/dev/null || echo 0)"
fi
# se o `gh` perdeu o login (ou não está no PATH do cron), o batimento para de subir e o GitHub acusaria o vigia: deixa a prova do erro num arquivo (sem segredo)
timeout 30 "$GH" variable set VIGIA_BATIMENTO --body "$V" -R doutor-digital/agente-dt >/dev/null 2>&1 || echo "$(date -Is) gh variable set falhou (login do gh? PATH do cron?)" >> "$D/.batimento-erro.log"
