-- A CHAVE da organização do cartão pela IA, por unidade. ESCRITA em produção: só o João roda (a tela de Automações faz o mesmo).
-- Vale em até 30 s, sem deploy. Sem linha = DESLIGADA (padrão).
-- SÓ DEPOIS de carregar os parâmetros da Dra. Luana (ops/organizacao-ia/carregar-parametros.sh): sem `parametros_confirmados: true` a automação não roda, nem em seco.
--   SECO    = lê a conversa, roda a IA e registra o que faria; NÃO toca no Kommo.
--   LIGADO  = escreve campo e etapa.  DESLIGADO = para na hora.
-- Para mudar: troque 'seco' por 'ligado' ou 'desligado' e rode. Desligar uma unidade só: tire a outra do IN.
insert into unit_automacoes (id, unit_id, automacao, estado, atualizado_por, criado_em, atualizado_em)
select 'organizacao-ia-' || u.slug, u.id, 'organizacao-ia', 'seco', 'joao', now(), now()
from units u where u.slug in ('doutor-hernia-salto', 'doutor-hernia-tatui')
on conflict (unit_id, automacao) do update set estado = excluded.estado, atualizado_por = excluded.atualizado_por, atualizado_em = now();
