-- «Sofia só equipe» POR CAIXA do Chatwoot: a Sofia não responde paciente nem abre atendimento nessa caixa, mas a caixa continua em todos os mapas (régua, demora,
-- rotinas, vigia…) e a transcrição de áudio e a leitura de foto/PDF seguem. Migration aditiva: 1 coluna com padrão false = nenhuma caixa existente muda até alguém
-- gravar true (UPDATE manual, que o João aplica). Repetir é seguro (IF NOT EXISTS).
ALTER TABLE "unit_chatwoot_caixa" ADD COLUMN IF NOT EXISTS "sofia_so_equipe" BOOLEAN NOT NULL DEFAULT false;
