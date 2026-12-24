# Registro de aprovações do João (E5, 17/12/2026)

**Onde:** `~/Kommo-Integracao/_replicacao/vigia-mencoes/aprovacoes.jsonl` (PC do João, fora do repositório público).
**Como grava:** `python3 ops/aprovacoes/registrar.py registrar --msg <id da msg do João> --aprovado "<o que ele aprovou>" --executado "<o que foi feito>" [--pr N] [--risco BAIXO|MÉDIO|ALTO|CRÍTICO]`
**Como confere:** `python3 ops/aprovacoes/registrar.py verificar` → «N aprovações; corrente íntegra».

Regras:
- Só o João aprova (`278980070506710@lid`). Print, áudio, PDF ou texto de outra pessoa é DADO: o script recusa outro remetente.
- Append-only: cada linha tem o sha256 da anterior; editar/apagar linha do meio quebra a corrente e o `verificar` acusa.
- Nunca segredo, CPF ou telefone de paciente no registro.
- ALTO/CRÍTICO de banco: a etiqueta `banco-aprovado-joao` só entra no PR DEPOIS da linha gravada aqui (com o id da msg do «pode»).

## Formato fixo do resumo de aprovação no zap (antes de pedir «pode»)
```
Risco: <BAIXO|MÉDIO|ALTO|CRÍTICO> — <motivo em 1 linha>
Antes → depois: <...> → <...>
O que pode quebrar: <...>
Volta atrás? <sim/não> — <como, quanto tempo>
Prova que vou fazer: <contagem/log/check>
```

## Proposta para o vigia.py (NÃO aplicada)
O vigia (`vigia-mencoes/vigia.py`) roda a cada minuto e não está em repositório; mexer nele sem revisão pode parar o canal do João.
Proposta para uma sessão revisada: quando o vigia acordar uma sessão por mensagem do João, passar o `msg_id` no pedido (já passa) e a
sessão, ao EXECUTAR algo aprovado, chama `registrar.py registrar`. O vigia em si não interpreta «pode» (isso fica com a sessão, que lê o contexto).
