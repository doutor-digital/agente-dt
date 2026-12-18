# Proteção da main — estado e proposta (E3, 17/12/2026)

## Como está (medido 17/12 23h pela API do GitHub)
- Checks obrigatórios: `backend (tsc + suíte)`, `backend (Node 22, 5 arquivos)`, `frontend (tsc -b)`; `strict` desligado.
- Revisão obrigatória: **0** aprovações; `require_code_owner_reviews` desligado.
- `enforce_admins` ligado; force-push e apagar a main bloqueados.
- Contas com escrita no repositório: `doutor-digital` (dono, admin — é a conta que o João e os agentes usam) e `suzannemychelly1-sudo` (**write**). Conferir se essa segunda conta ainda precisa de escrita: menor privilégio.

## O que este PR liga
- `.github/CODEOWNERS`: banco (`backend/prisma/`, `ops/sql/`), CI (`.github/`), imagem/infra (`Dockerfile`, `docker-compose.yml`, `.env.deploy.example`) e regras de segurança (`.gitleaks.toml`, `.semgrep/`) passam a pedir revisão de `@doutor-digital` automaticamente. **Não bloqueia nada** enquanto a revisão obrigatória estiver desligada.

## Proposta (NÃO aplicada — decisão do João)
1. **Revisão obrigatória do dono** (`require_code_owner_reviews` + 1 aprovação): só faz sentido com uma SEGUNDA pessoa revisora. Hoje o João e os agentes usam a mesma conta `doutor-digital`, e o GitHub não deixa o autor aprovar o próprio PR → ligar isso trava todo merge. Alternativas: (a) conta de máquina separada para os agentes abrirem PR e o João aprovar com a dele; (b) manter desligado e confiar no check `guarda-migration` + sênior.
2. **`guarda-de-migration` como check obrigatório**: depois de verde em 2 PRs reais (regra do João). Comando, quando chegar a hora:
   ```
   gh api -X POST repos/doutor-digital/agente-dt/branches/main/protection/required_status_checks/contexts -f 'contexts[]=guarda-de-migration'
   ```
   Desfazer: o mesmo endereço com `-X DELETE`.

Regra que não muda: ALTO/CRÍTICO de banco só com o «pode» do João registrado (vigia-mencoes/aprovacoes.jsonl) + etiqueta `banco-aprovado-joao` + `-- rollback:` no SQL.
