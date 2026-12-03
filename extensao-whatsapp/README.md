# Doutor Digital no WhatsApp Web — extensão do Chrome (versão 0.1.0, piloto)

Painel ao lado da conversa aberta no WhatsApp Web que mostra o cartão do paciente e deixa a recepção pausar a IA e avisar o anúncio — **sem sair do WhatsApp**.

**Regras duras (risco de banimento do número):** a extensão **nunca envia mensagem**, **nunca clica nem digita** no WhatsApp e **nunca lê o texto das mensagens nem a lista de conversas**. Ela só lê o nome ou o telefone da conversa aberta (cabeçalho) e fala com o servidor da Doutor Digital. Estas regras são conferidas por teste (`testes/regras.test.js`).

- **Id fixo da extensão:** `mamfhoaacfceaddpgebmdmfpfjobchbh` (vem da chave pública no `manifest.json`; o servidor só aceita o navegador desta extensão em `EXTENSAO_IDS`).
- **Não publicar na Chrome Web Store** nesta fase: o piloto carrega a pasta "sem empacotar".

---

## Para a recepção — como instalar (uma vez por computador)

1. Abra o Chrome (versão 116 ou mais nova).
2. Digite `chrome://extensions` na barra de endereço e aperte Enter.
3. Ligue o botão **Modo do desenvolvedor** (canto de cima, à direita).
4. Clique em **Carregar sem compactação**.
5. Escolha a pasta **`extensao-whatsapp`** (a pasta que a Doutor Digital enviou) e clique em **Selecionar pasta**.
6. A extensão **Doutor Digital no WhatsApp Web** aparece na lista. Clique no ícone de quebra-cabeça do Chrome (canto de cima) e no **alfinete** ao lado dela para deixá-la sempre à vista.
7. Abra o **web.whatsapp.com** e escolha uma conversa. Clique no ícone da extensão: o painel abre do lado direito.
8. Na primeira vez, **entre** com o **mesmo e-mail e a mesma senha do CRM da clínica**. Em **Unidade**, escreva o nome que a Doutor Digital passou (para Parauapebas: `doutor-hernia-parauapebas`).

### No dia a dia

- Troque de conversa no WhatsApp: o painel troca sozinho.
- **O telefone aparece no cabeçalho?** Então o painel já sabe quem é. Se o contato está salvo na agenda (só aparece o nome), o painel pode mostrar uma lista **"Qual é o paciente?"**: escolha a pessoa certa. O painel **não lembra** a escolha: dois pacientes com o mesmo nome são duas pessoas, então toda vez que o WhatsApp mostrar só o nome ele pergunta de novo (digitar o telefone evita a pergunta).
- **Não achou?** Clique em **Digitar o telefone** (no rodapé do painel) e digite.
- **Pausar IA nesta conversa:** a IA para de responder só nesta conversa. **Religar IA** volta ao normal.
- **Lead qualificado** e **Agendou:** avisam o anúncio (no lugar da etiqueta Lead/Pago). Só aparecem se a Doutor Digital liberou na sua unidade. Cada botão vale **uma vez por conversa**.
- **Sair:** botão **Sair** no topo do painel (ou nas opções da extensão).

### Se der problema

| O que você vê | O que fazer |
| --- | --- |
| "Não consegui ler o nome desta conversa. O WhatsApp Web pode ter mudado." | Digite o telefone no painel e siga. **A Doutor Digital já foi avisada automaticamente.** |
| "Sua sessão acabou. Entre de novo." | Entre outra vez com o e-mail e a senha do CRM. |
| "A extensão foi desligada para esta unidade." | Fale com a Doutor Digital. |
| O painel não abre | Recarregue a aba do WhatsApp Web (F5) e clique no ícone de novo. Se a extensão acabou de ser atualizada, recarregue a aba. |

---

## Para a equipe técnica

### Peças

| Arquivo | O que faz | Roda onde |
| --- | --- | --- |
| `src/seletores.js` | **Todos** os seletores do DOM do WhatsApp (cabeçalho e painel "Dados do contato"). Quando o WhatsApp mudar, o conserto é **só aqui**. | no WhatsApp Web |
| `src/leitor.js` | `lerConversa(document)` → `nenhuma` / `ok` / `sem_cabecalho` / `sem_nome`. Função pura. | no WhatsApp Web |
| `src/conteudo.js` | Observa mudança de tela (sem ler o que mudou) e avisa o painel quando a conversa muda. Sem rede. | no WhatsApp Web |
| `src/fundo.js` | Liga o painel ao ícone, só nas abas do WhatsApp Web. | service worker |
| `src/painel.*` | O painel: cartão, pausa, sinais, entrar. Tudo entra na tela por `textContent`. | painel lateral |
| `src/api.js` | A conversa com `/api/extensao/*` (token no cabeçalho, sem cookie). | painel |
| `src/visao.js` | Textos para a recepção (puro, testado). | painel |

### O que o servidor precisa (uma vez)

1. Backend com as rotas `/api/extensao/*` (PR do backend) e a tabela `extensao_tokens` (migration).
2. No `.env` do agente: `EXTENSAO_IDS=mamfhoaacfceaddpgebmdmfpfjobchbh`.
3. Na tela **Automações** da unidade: ligar `extensao-whatsapp` (nasce desligada). Desligar derruba as sessões na hora.
4. Para os botões de sinal: `capi-whatsapp` (nasce desligada; **comece em "só no papel"**) e a `CAPI_WHATSAPP_CONFIG` (ver o PR do módulo CAPI).
5. Revogar o acesso de alguém: `POST /api/extensao/revogar { "email": "..." }` (sessão do painel, super-administrador) ou `DELETE /api/extensao/tokens/:id`.

### Testes

```bash
cd extensao-whatsapp
npm install
npm test
```

- `testes/leitor.test.js` — a camada de seletores contra HTML de exemplo (`testes/fixtures/`): contato salvo, contato fora da agenda, painel de contato aberto, nenhuma conversa, DOM mudado (sem cabeçalho / sem nome) e uma tela com mensagens e lista cheias de números que **não podem** ser lidos.
- `testes/regras.test.js` — as regras duras como teste: permissões mínimas, content script só em `web.whatsapp.com`, nada de clicar/digitar/escrever na página/fazer rede de dentro do WhatsApp, nenhum seletor para mensagens ou lista de conversas, painel sem `innerHTML`.
- `testes/visao.test.js`, `testes/api.test.js` — textos da recepção e o contrato com o servidor.

> As fixtures **imitam** o DOM do WhatsApp Web (dez/2026); não são cópia do real. Os seletores precisam ser validados no **teste de 1 dia na recepção do piloto** (abrir 10 conversas: contato salvo, contato fora da agenda, grupo; com e sem o painel "Dados do contato" aberto).

### O que quebra quando o WhatsApp Web mudar o DOM — e como a extensão avisa

| Mudança do WhatsApp | O que a extensão faz |
| --- | --- |
| Sai `#main` ou `<header>` do cabeçalho | Leitura `sem_cabecalho` → depois de **3 leituras ruins seguidas**, o painel mostra o aviso amarelo/vermelho com a saída (**digitar o telefone**) e manda `POST /api/extensao/saude` (vira um `warn` no log do servidor com a unidade, o motivo e o e-mail, **no máximo 1 por 10 min por unidade**). |
| O nome some do cabeçalho (virou imagem) | Leitura `sem_nome`: o mesmo aviso. |
| O número deixa de aparecer no painel "Dados do contato" | **Silencioso**: o painel cai no nome e na lista "Qual é o paciente?" (o painel de contato é só um atalho). Contato fora da agenda continua pelo cabeçalho. |
| O número do cabeçalho muda de formato | `ehTelefone` não reconhece → vira "nome" → a busca por nome não acha → "digite o telefone". |
| Mudança que **não** quebra nada visível | Nada a fazer. |

**Ninguém é avisado por e-mail ou Telegram ainda** (só log): ver "Fora do MVP". O sintoma para a recepção é sempre o mesmo aviso no painel, e a saída (digitar o telefone) funciona sem seletor nenhum.

### Dois pacientes com o mesmo nome

O painel nunca escolhe pelo nome nem lembra a escolha. O cartão mostra o **final do telefone** ao lado do nome (confira com o paciente). O content script reenvia a leitura quando o **elemento** do cabeçalho é remontado (WhatsApp ao abrir outra conversa), mesmo com o mesmo nome. **Não provado no WhatsApp real**: se o WhatsApp reaproveitar o mesmo elemento ao trocar entre duas pessoas de mesmo nome, o painel não percebe a troca; por isso a conferência do final do telefone. Telefone vindo do painel «Dados do contato» só vale se o nome do painel bate com o do cabeçalho (com dois contatos de mesmo nome e o painel ainda aberto da anterior, isso não distingue; mesmo cuidado).

### Fora do MVP

- Unidades do **Kommo** (o cartão só existe para o CRM novo/Chatwoot; Kommo responde `409`).
- Aviso proativo (Telegram) quando `saude` dispara; hoje é `warn` no log.
- Detecção de **grupo** (o painel tenta achar um contato com o nome do grupo e não acha: cai em "não achou").
- Foto do paciente, resumo por IA, fila do dia, respostas prontas (a extensão **Ponte** do Kommo, em `extensao-ponte/`, tem; esta é outra, com regras mais duras: **não lê mensagem, não abre conversa por link, não clica**).
- Gatilho automático de "Lead qualificado" pela triagem da IA.
- Firefox, publicação na Chrome Web Store e atualização automática (hoje: baixar a pasta nova e clicar em "Recarregar" em `chrome://extensions`).
