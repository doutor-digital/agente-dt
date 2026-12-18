-- DESFAZ 2026-12-18-pasta-whatsapp-so-abertas.sql: devolve o `query` das pastas 137, 138 e 139 ao texto de antes (backup_custom_filters_whatsapp_20261218). Não apaga o backup.
-- Efeito: a pasta «WhatsApp» volta a não filtrar por status (o chip «Tudo» volta a mostrar as arquivadas) — e o menu.js a corrige de novo no próximo clique da pessoa em «WhatsApp».
-- Como rodar: igual ao script de ida (scp + docker exec -i … psql -U chatwoot -d chatwoot -v ON_ERROR_STOP=1 < arquivo).
begin;

do $$
begin
  if to_regclass('backup_custom_filters_whatsapp_20261218') is null then
    raise exception 'não achei backup_custom_filters_whatsapp_20261218 — o script de ida não rodou; nada foi alterado';
  end if;
end $$;

update custom_filters c set query = b.query, updated_at = now()
from backup_custom_filters_whatsapp_20261218 b
where b.id = c.id;

select id, user_id, jsonb_array_length(query -> 'payload') as condicoes from custom_filters where id in (137, 138, 139) order by id;

commit;
