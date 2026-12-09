# ruleid: agente-pkill-f
pkill -f vitest
# ruleid: agente-pkill-f
  pkill -9 -f "node server"
# ok: agente-pkill-f
kill "$(cat /tmp/servidor.pid)"
# ok: agente-pkill-f
# pkill -f x (exemplo do que não fazer)
