# ruleid: agente-rm-com-curinga
rm -f /root/*.mjs
# ruleid: agente-rm-com-curinga
  rm -rf scratchpad/*
# ruleid: agente-rm-com-curinga
rm -f "/tmp/x/arquivo-?.log"
# ok: agente-rm-com-curinga
rm -f /tmp/x/arquivo-1.log
# ok: agente-rm-com-curinga
# rm -f /root/*.mjs  (comentário explicando o que NÃO fazer)
# ok: agente-rm-com-curinga
rm -rf node_modules
# ok: agente-rm-com-curinga
RUN apt-get install -y x && rm -rf /var/lib/apt/lists/*
