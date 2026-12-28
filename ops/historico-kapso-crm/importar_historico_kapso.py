#!/usr/bin/env python3
"""Histórico do WhatsApp guardado na KAPSO -> caixa WhatsApp do CRM Atende (Chatwoot), para as viradas Kommo -> CRM.

Por que nada dispara: grava DIRETO no Postgres do Chatwoot (psql, uma transação). Webhook para o agente, automações,
Sofia/agent bot, notificações, ActionCable, jobs do Sidekiq e eventos de relatório nascem nos callbacks do Rails
(after_*_commit); SQL puro não passa por eles. O único gatilho do banco nessas tabelas é o do display_id da conversa.
Nenhuma chamada de envio à Kapso/Meta existe aqui: a Kapso só é LIDA (GET).

Roda no HOSPEDEIRO da VPS do CRM (python3, só biblioteca padrão). Dado de paciente não sai da VPS: o cache fica na
--pasta (crie com chmod 700). A chave da Kapso vem do arquivo --chave-arquivo (600), nunca impressa.

  baixar        --pnid P --pasta D                      baixa TODAS as mensagens do número na Kapso (cache jsonl)
  medir         --pnid P --pasta D --corte ISO          conta o que entraria (só leitura; com --caixa também lê o banco do CRM)
  gravar        --pnid P --pasta D --corte ISO --conta C --caixa X [--so-telefone T] [--limite N] [--seco]
  contatos      (os mesmos argumentos do gravar)        só confere de quem é cada telefone: não insere nada e termina em ROLLBACK
  desfazer-sql  --conta C --caixa X [--marca M]         só IMPRIME o SQL de desfazer (não executa)

--unidade NOME preenche pnid, conta, caixa, pasta e chave (tabela UNIDADES). Sem --corte, vale o created_at da caixa no Chatwoot.

Regras (ver README.md):
- Só entra mensagem ANTES de --corte (instante da virada). Mensagem cujo wamid já está na caixa é pulada (idempotente).
- Uma conversa RESOLVIDA por telefone, etiqueta `historico`, marca additional_attributes.importado=<marca> e
  meta_conversation_id='kapso:<chave>' (faz `ehArquivo` da régua tratá-la como arquivo enquanto resolvida).
- A conversa fica num contact_inbox PRÓPRIO (source_id = '0'+telefone, que nunca é um número de verdade): a caixa trava
  em conversa única e o Chatwoot põe a próxima mensagem do paciente na conversa de MAIOR id do contact_inbox. Num
  contact_inbox separado, o histórico nunca captura mensagem nova nem mexe nas conversas vivas.
- Contato: reaproveita o da conversa viva (source_id na caixa) ou o da conta pelo telefone (com e sem o 9); só cria se não houver.
- Mídia vira texto: «[áudio]», «[imagem] legenda», «[documento: nome]»… (arquivo não é baixado). Reação é pulada.
"""
import argparse, csv, http.client, io, json, os, subprocess, sys, time, urllib.error, urllib.parse, urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timezone

API = 'https://api.kapso.ai/platform/v1/whatsapp/messages'
MARCA_PADRAO = 'kapso_history_20261228'

# viradas de 28/12/2026. Corte = instante em que a caixa entrou no ar = `inboxes.created_at` (lido do banco quando não é passado).
# Imperatriz virou em 23/12 num momento que não é o da criação da caixa: o corte dela é fixo.
UNIDADES = {
    'imperatriz': dict(pnid='1192220830640227', conta=6, caixa=12, pasta='/root/hist-itz', corte='2026-12-23T15:50:00-03:00'),
    'maraba': dict(pnid='1151492601378435', conta=9, caixa=13, pasta='/root/hist-mar'),
    'balsas': dict(pnid='348263228374052', conta=10, caixa=14, pasta='/root/hist-bal'),
    'araguaina': dict(pnid='1026929300507198', conta=13, caixa=15, pasta='/root/hist-ara'),
    'rioverde': dict(pnid='555947407590827', conta=12, caixa=16, pasta='/root/hist-rvd'),
    'acailandia': dict(pnid='932240156628996', conta=8, caixa=17, pasta='/root/hist-aca'),
    'canaa': dict(pnid='1093844343801955', conta=11, caixa=18, pasta='/root/hist-can'),
}


def cache_de(pasta, pnid):
    return os.path.join(pasta, f'kapso-{pnid}.jsonl')


def baixar(a):
    chave = open(a.chave_arquivo).read().strip()
    destino = cache_de(a.pasta, a.pnid)
    tmp = f'{destino}.parcial.{os.getpid()}'  # um por processo: duas baixadas ao mesmo tempo não se corrompem
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    n, pagina, falhas, depois = 0, 1, 0, None
    with os.fdopen(fd, 'w') as f:
        while True:
            # paginação por cursor (a por página para em 50 páginas = 5.000 mensagens: legacy_offset_pagination_limit_exceeded)
            url = f'{API}?phone_number_id={a.pnid}&limit=100' + (f'&after={urllib.parse.quote(depois)}' if depois else '')
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers={'X-API-Key': chave}), timeout=60) as r:
                    d = json.load(r)
            except (OSError, http.client.HTTPException, ValueError) as e:  # rede caída no meio ou resposta cortada
                falhas += 1
                print(f'falha na página {pagina}: {getattr(e, "code", "")} {type(e).__name__}', flush=True)
                if falhas > 5:
                    sys.exit(f'PAROU na página {pagina}')
                time.sleep(10 * falhas)
                continue
            falhas = 0
            dados = d.get('data') or []
            for m in dados:
                f.write(json.dumps(m, ensure_ascii=False) + '\n')
                n += 1
            if pagina % 20 == 0:
                print(f'página {pagina}: {n} mensagens', flush=True)
            pg = d.get('paging') or {}
            depois = (pg.get('cursors') or {}).get('after')
            if not dados or not pg.get('next') or not depois:
                break
            pagina += 1
            time.sleep(0.25)
    os.replace(tmp, destino)
    print(f'BAIXADO {n} mensagens em {pagina} páginas -> {destino}')


def variantes(tel):
    """Celular brasileiro com e sem o 9 (o Chatwoot e a Kommo guardam das duas formas)."""
    t = ''.join(c for c in (tel or '') if c.isdigit())
    if not t:
        return '', ''
    if t.startswith('55') and len(t) == 12 and t[4] in '6789':
        return t, t[:4] + '9' + t[4:]
    if t.startswith('55') and len(t) == 13 and t[4] == '9':
        return t, t[:4] + t[5:]
    return t, t


def canonico(tel):
    """Forma sem o 9: o mesmo celular nunca vira duas conversas."""
    return min(variantes(tel), key=len)


def texto(m):
    k = m.get('kapso') or {}
    tipo = m.get('type') or ''
    cont = (k.get('content') or '').strip()
    corpo = lambda chave: ((m.get(chave) or {}).get('caption') or '').strip()
    if tipo == 'text':
        return ((m.get('text') or {}).get('body') or cont).strip()
    if tipo in ('reaction', 'errors'):
        # errors = 131051 «Message type unknown» do history_sync (mensagem de sistema, enquete, visualização única…): sem conteúdo
        return None
    if tipo == 'media_placeholder':
        return '[mídia]'  # a Kapso não chegou a baixar a mídia antiga («[Media - pending]»): o tipo não é conhecido
    if tipo == 'edit':
        e = (m.get('edit') or {}).get('message') or {}
        return ('[mensagem editada] ' + ((e.get('text') or {}).get('body') or '')).strip()
    if tipo == 'image':
        return ('[imagem] ' + corpo('image')).strip()
    if tipo in ('audio', 'voice'):
        return '[áudio]'
    if tipo == 'video':
        return ('[vídeo] ' + corpo('video')).strip()
    if tipo == 'document':
        nome = ((m.get('document') or {}).get('filename') or '').strip()
        return (f'[documento: {nome}] ' if nome else '[documento] ') + corpo('document')
    if tipo == 'sticker':
        return '[figurinha]'
    if tipo == 'location':
        return '[localização]'
    if tipo == 'contacts':
        return '[contato compartilhado]'
    if tipo == 'button':
        b = m.get('button') or {}
        t = (b.get('text') or '').strip()
        return (t if t and not t.startswith('[') else (b.get('payload') or '').strip()) or '[botão]'
    if tipo == 'interactive':
        i = m.get('interactive') or {}
        r = i.get('button_reply') or i.get('list_reply') or {}
        return (r.get('title') or cont or '[resposta de botão]').strip()
    if tipo == 'template':
        return cont or '[modelo]'
    return cont or f'[{tipo or "mensagem"}]'


def de_quem(m):
    """(telefone como a Kapso entrega, BSUID) da outra ponta da mensagem."""
    k = m.get('kapso') or {}
    entrada = k.get('direction') == 'inbound'
    tel = ''.join(c for c in (k.get('phone_number') or (m.get('from') if entrada else m.get('to')) or '') if c.isdigit())
    return tel, (m.get('from_user_id') if entrada else m.get('to_user_id')) or ''


def ler(a, corte_ts):
    """Mensagens antes do corte, agrupadas por chave (telefone; sem telefone, o BSUID)."""
    por, pulos, tipos, origens = defaultdict(list), Counter(), Counter(), Counter()
    vistos = set()
    fone_do_bsuid = {}  # a mesma pessoa vem ora com telefone, ora só com o BSUID: sem isto viraria duas conversas
    formas = defaultdict(set)  # como a Kapso escreve cada telefone: é assim que o contato pode já existir (celular «9» + 0-5 não volta pelo variantes)
    with open(cache_de(a.pasta, a.pnid)) as f:
        for linha in f:
            m = json.loads(linha)
            tel, bsuid = de_quem(m)
            if tel:
                formas[canonico(tel)].add(tel)
                if bsuid:
                    fone_do_bsuid[bsuid] = tel
    with open(cache_de(a.pasta, a.pnid)) as f:
        for linha in f:
            m = json.loads(linha)
            k = m.get('kapso') or {}
            wamid = m.get('id') or ''
            if not wamid or wamid in vistos:
                pulos['repetida'] += 1
                continue
            vistos.add(wamid)
            ts = int(m.get('timestamp') or 0)
            if ts <= 0 or ts >= corte_ts:
                pulos['depois_do_corte' if ts else 'sem_data'] += 1
                continue
            entrada = k.get('direction') == 'inbound'
            bruto, bsuid = de_quem(m)
            bruto = bruto or fone_do_bsuid.get(bsuid, '')
            tel = canonico(bruto)
            chave = tel or bsuid
            if not chave:
                pulos['sem_contato'] += 1
                continue
            if a.so_telefone is not None and tel not in variantes(a.so_telefone):
                continue
            t = texto(m)
            tipos[m.get('type') or '?'] += 1
            if t is None:
                pulos['sem_conteudo_' + (m.get('type') or '?')] += 1
                continue
            origens[k.get('origin') or '?'] += 1
            por[chave].append(dict(wamid=wamid, tel=tel, bsuid=bsuid, nome=(k.get('contact_name') or '').strip(),
                                   entrada=entrada, texto=t, ts=ts, origem=k.get('origin') or '',
                                   fone=bruto, falhou=k.get('status') == 'failed',
                                   formas=','.join(sorted(formas.get(tel, ())))))
    return por, pulos, tipos, origens


def corte_de(iso):
    return int(datetime.fromisoformat(iso.replace('Z', '+00:00')).timestamp())


def utc(ts):
    return datetime.fromtimestamp(ts, timezone.utc).strftime('%Y-%m-%d %H:%M:%S')


def medir(a):
    if a.caixa and a.conta:
        print(f'corte {a.corte}; depois do corte e fora da caixa: {json.dumps(buraco_apos_o_corte(a, corte_de(a.corte)))}')
    por, pulos, tipos, origens = ler(a, corte_de(a.corte))
    msgs = [m for v in por.values() for m in v]
    if not msgs:
        print(f'NADA antes do corte; pulos {dict(pulos)}'); return
    tss = [m['ts'] for m in msgs]
    tam = sorted(len(v) for v in por.values())
    print(json.dumps(dict(conversas=len(por), mensagens=len(msgs), recebidas=sum(m['entrada'] for m in msgs),
                          de=utc(min(tss)), ate=utc(max(tss)), tipos=dict(tipos), origens=dict(origens), pulos=dict(pulos),
                          msgs_por_conversa=dict(mediana=tam[len(tam) // 2], maior=tam[-1]),
                          sem_telefone=sum(1 for v in por.values() if not v[0]['tel']),
                          sem_telefone_e_sem_nome=sum(1 for v in por.values() if not v[0]['tel'] and not any(m['nome'] for m in v)),
                          por_mes=dict(sorted(Counter(utc(t)[:7] for t in tss).items()))), ensure_ascii=False, indent=1))


SQL = r"""
\set ON_ERROR_STOP on
BEGIN;
CREATE TEMP TABLE kh (wamid text, chave text, v1 text, v2 text, bsuid text, nome text, entrada boolean, conteudo text, em timestamp, origem text, fone text, falhou boolean, formas text) ON COMMIT DROP;
COPY kh FROM STDIN WITH (FORMAT csv);
{dados}\.
-- travas: a caixa tem de ser desta conta e deste número, e não pode ter conversa mais velha que o corte
DO $travas$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM inboxes WHERE id = {caixa} AND account_id = {conta}) THEN
    RAISE EXCEPTION 'TRAVA: a caixa {caixa} não é da conta {conta}';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM inboxes i JOIN channel_whatsapp w ON w.id = i.channel_id AND i.channel_type = 'Channel::Whatsapp'
                 WHERE i.id = {caixa} AND w.provider_config->>'phone_number_id' = '{pnid}') THEN
    RAISE EXCEPTION 'TRAVA: a caixa {caixa} não é a caixa WhatsApp do número {pnid}';
  END IF;
  -- as varreduras do agente param na 1ª página só de histórico (PR #918): conversa mais velha que o histórico ficaria escondida delas
  IF EXISTS (SELECT 1 FROM conversations WHERE account_id = {conta} AND inbox_id = {caixa} AND last_activity_at < '{corte}'
             AND coalesce(additional_attributes->>'importado', '') <> '{marca}') THEN
    RAISE EXCEPTION 'TRAVA: a caixa {caixa} tem conversa (não importada) parada desde antes do corte';
  END IF;
END
$travas$;
-- idempotência: wamid que já está na caixa (de rodada anterior OU da caixa viva) não entra de novo
DELETE FROM kh WHERE EXISTS (SELECT 1 FROM messages m WHERE m.inbox_id = {caixa} AND m.source_id = kh.wamid);
CREATE TEMP TABLE kc ON COMMIT DROP AS
  SELECT chave, COALESCE(max(fone) FILTER (WHERE entrada), max(fone)) fone,
         COALESCE(string_to_array(max(formas), ','), '{{}}') formas, max(v1) v1, max(v2) v2, max(bsuid) bsuid, max(nome) nome, min(em) primeira, max(em) ultima, count(*) n,
         NULL::bigint contact_id, NULL::bigint ci_id, NULL::bigint conv_id, false contato_novo, false conversa_nova
  FROM kh GROUP BY chave;
-- contact_inbox do histórico (rodada anterior)
UPDATE kc SET ci_id = ci.id, contact_id = ci.contact_id FROM contact_inboxes ci
  WHERE ci.inbox_id = {caixa} AND ci.source_id = CASE WHEN kc.v1 <> '' THEN '0' || kc.v1 ELSE 'kh-' || kc.chave END;
-- contato da conversa viva na caixa (pelo wa_id com/sem 9 ou BSUID)
UPDATE kc SET contact_id = (SELECT ci.contact_id FROM contact_inboxes ci WHERE ci.inbox_id = {caixa}
    AND (ci.source_id IN (kc.v1, kc.v2, kc.bsuid) OR ci.source_id = ANY(kc.formas)) AND ci.source_id <> '' ORDER BY ci.id LIMIT 1) WHERE contact_id IS NULL;
-- contato da conta pelo telefone (importação da Kommo ou conversa viva), também como a Kapso o escreve: o CRM exige telefone único por conta
UPDATE kc SET contact_id = (SELECT min(c.id) FROM contacts c WHERE c.account_id = {conta}
    -- um só `= ANY(array)`: com OR e subconsulta o índice do telefone não é usado (2 min em 3.400 pessoas)
    AND c.phone_number = ANY (ARRAY['+' || kc.v1, '+' || kc.v2] || ARRAY(SELECT '+' || f FROM unnest(kc.formas) f)))
  WHERE contact_id IS NULL AND kc.v1 <> '';
-- conferência: `regra_antiga_duplicaria` = sem a forma da Kapso nasceria contato com telefone que já existe; `novos_com_telefone_ja_existente` tem de ser 0
SELECT 'CONTATOS ' || json_build_object('pessoas', count(*), 'achados', count(*) FILTER (WHERE kc.contact_id IS NOT NULL),
  'novos', count(*) FILTER (WHERE kc.contact_id IS NULL),
  'novos_com_telefone_ja_existente', count(*) FILTER (WHERE kc.contact_id IS NULL AND e.ja),
  'regra_antiga_duplicaria', count(*) FILTER (WHERE e.ja AND kc.ci_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM contact_inboxes ci WHERE ci.inbox_id = {caixa} AND ci.source_id IN (kc.v1, kc.v2, kc.bsuid) AND ci.source_id <> '')
     AND NOT EXISTS (SELECT 1 FROM contacts c WHERE c.account_id = {conta} AND kc.v1 <> '' AND c.phone_number IN ('+' || kc.v1, '+' || kc.v2))))
  FROM kc CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM contacts c WHERE c.account_id = {conta}
     AND c.phone_number = NULLIF('+' || COALESCE(NULLIF(kc.fone, ''), kc.v1), '+')) AS ja) e;
--@SO-CONTATOS
-- só cria contato quem não existe em lugar nenhum
WITH ins AS (
  INSERT INTO contacts (name, phone_number, account_id, created_at, updated_at, additional_attributes, custom_attributes, contact_type, last_activity_at)
  SELECT CASE WHEN kc.nome <> '' AND kc.nome !~ '^[0-9+ ]+$' THEN kc.nome
              WHEN kc.v1 <> '' THEN '+' || kc.v1
              ELSE 'WhatsApp sem número (' || right(kc.chave, 4) || ')' END,
         NULLIF('+' || COALESCE(NULLIF(kc.fone, ''), kc.v1), '+'), {conta}, now(), now(),
         jsonb_build_object('importado', '{marca}', 'kapso_hist_chave', kc.chave), '{{}}'::jsonb, 1, kc.ultima
  FROM kc WHERE kc.contact_id IS NULL
  RETURNING id, additional_attributes->>'kapso_hist_chave' AS chave)
UPDATE kc SET contact_id = ins.id, contato_novo = true FROM ins WHERE ins.chave = kc.chave;
WITH ins AS (
  INSERT INTO contact_inboxes (contact_id, inbox_id, source_id, created_at, updated_at, hmac_verified, pubsub_token)
  SELECT kc.contact_id, {caixa}, CASE WHEN kc.v1 <> '' THEN '0' || kc.v1 ELSE 'kh-' || kc.chave END, now(), now(), false,
         md5(random()::text || clock_timestamp()::text || kc.chave)
  FROM kc WHERE kc.ci_id IS NULL
  RETURNING id, source_id)
UPDATE kc SET ci_id = ins.id FROM ins WHERE ins.source_id = CASE WHEN kc.v1 <> '' THEN '0' || kc.v1 ELSE 'kh-' || kc.chave END;
-- conversa do histórico (rodada anterior)
UPDATE kc SET conv_id = c.id FROM conversations c
  WHERE c.account_id = {conta} AND c.inbox_id = {caixa} AND c.additional_attributes->>'kapso_hist_chave' = kc.chave;
-- o Chatwoot rola a conversa para trás por «id menor» em ordem de data: mensagem mais VELHA inserida depois (id maior) some da rolagem.
-- A conversa que traria isso (o sync não tinha terminado) é PULADA e listada; as outras seguem. Para refazê-la: desfazer-sql e gravar de novo.
CREATE TEMP TABLE kpulada ON COMMIT DROP AS
  SELECT DISTINCT kc.chave, kc.conv_id FROM kh JOIN kc USING (chave) WHERE kc.conv_id IS NOT NULL
   AND kh.em < (SELECT max(m.created_at) FROM messages m WHERE m.conversation_id = kc.conv_id AND m.additional_attributes->>'importado' = '{marca}');
DELETE FROM kh WHERE chave IN (SELECT chave FROM kpulada);
DELETE FROM kc WHERE chave IN (SELECT chave FROM kpulada);
SELECT 'PULADAS_FORA_DE_ORDEM ' || count(*) || ' ' || coalesce(string_agg(conv_id::text, ',' ORDER BY conv_id), '') FROM kpulada;
WITH ins AS (
  INSERT INTO conversations (account_id, inbox_id, status, contact_id, contact_inbox_id, created_at, updated_at, last_activity_at,
                             additional_attributes, custom_attributes, agent_last_seen_at, assignee_last_seen_at, contact_last_seen_at,
                             cached_label_list, status_changed_at)
  SELECT {conta}, {caixa}, 1, kc.contact_id, kc.ci_id, kc.primeira, now(), kc.ultima,
         jsonb_build_object('importado', '{marca}', 'kapso_hist_chave', kc.chave, 'meta_conversation_id', 'kapso:' || kc.chave,
                            -- até quando vai o histórico: quem lê a caixa distingue a conversa intocada da que ganhou atividade
                            'kapso_hist_ate', floor(extract(epoch FROM kc.ultima))::bigint),
         '{{}}'::jsonb, now(), now(), kc.ultima, 'historico', now()
  FROM kc WHERE kc.conv_id IS NULL
  RETURNING id, additional_attributes->>'kapso_hist_chave' AS chave)
UPDATE kc SET conv_id = ins.id, conversa_nova = true FROM ins WHERE ins.chave = kc.chave;
-- conversa que já existia (re-rodada) só avança a última atividade se ninguém a reabriu
UPDATE conversations c SET last_activity_at = kc.ultima,
    additional_attributes = c.additional_attributes || jsonb_build_object('kapso_hist_ate', floor(extract(epoch FROM kc.ultima))::bigint) FROM kc
  WHERE c.id = kc.conv_id AND NOT kc.conversa_nova AND c.status = 1 AND c.last_activity_at < kc.ultima;
-- content_attributes vai como TEXTO JSON (o Chatwoot lê com coder JSON; objeto = erro 500 na listagem da caixa, visto no teste de 28/12)
-- etiqueta `historico` (rótulo da conta + tagging), sem callback
INSERT INTO labels (title, description, color, show_on_sidebar, account_id, created_at, updated_at)
  SELECT 'historico', 'Conversa antiga importada (arquivo). Não tire esta etiqueta.', '#9e9e9e', false, {conta}, now(), now()
  WHERE NOT EXISTS (SELECT 1 FROM labels WHERE account_id = {conta} AND title = 'historico');
INSERT INTO tags (name, taggings_count) VALUES ('historico', 0) ON CONFLICT (name) DO NOTHING;
INSERT INTO taggings (tag_id, taggable_type, taggable_id, context, created_at)
  SELECT t.id, 'Conversation', kc.conv_id, 'labels', now() FROM kc, tags t WHERE t.name = 'historico' AND kc.conversa_nova;
INSERT INTO messages (content, account_id, inbox_id, conversation_id, message_type, created_at, updated_at, private, status, source_id,
                      content_type, content_attributes, sender_type, sender_id, additional_attributes)
  SELECT kh.conteudo, {conta}, {caixa}, kc.conv_id, CASE WHEN kh.entrada THEN 0 ELSE 1 END, kh.em, kh.em, false, CASE WHEN kh.falhou THEN 3 ELSE 0 END, kh.wamid,
         0, to_json(json_build_object('importado', '{marca}')::text), CASE WHEN kh.entrada THEN 'Contact' END, CASE WHEN kh.entrada THEN kc.contact_id END,
         jsonb_build_object('importado', '{marca}', 'kapso_origem', kh.origem)
  FROM kh JOIN kc USING (chave) ORDER BY kh.em, kh.wamid;
SELECT 'RESUMO ' || json_build_object('conversas_com_msg_nova', count(*), 'conversas_novas', count(*) FILTER (WHERE conversa_nova),
  'contatos_reaproveitados', count(*) FILTER (WHERE NOT contato_novo), 'contatos_novos', count(*) FILTER (WHERE contato_novo),
  'mensagens', coalesce(sum(n), 0), 'de', min(primeira), 'ate', max(ultima)) FROM kc;
SELECT 'REG ' || json_build_object('chave_fim', right(chave, 4), 'contato', contact_id, 'contato_novo', contato_novo, 'conversa', conv_id, 'msgs', n) FROM kc ORDER BY conv_id;
{fim};
"""


def sem_fim_de_copy(t):
    """Uma linha só com \\. encerra o COPY do psql, mesmo dentro de um campo CSV."""
    t = t.replace('\r\n', '\n').replace('\r', '\n')
    return t.replace('\\.', '\\ .') if '\\.' in t.split('\n') else t


def psql(sql):
    pg = subprocess.run(['docker', 'ps', '-q', '-f', 'name=chatwoot_postgres'], capture_output=True, text=True).stdout.split()
    if not pg:
        sys.exit('não achei o contêiner chatwoot_postgres: rode no hospedeiro da VPS do CRM')
    return subprocess.run(['docker', 'exec', '-i', pg[0], 'sh', '-c',
                           'psql -v ON_ERROR_STOP=1 -X -q -At -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-chatwoot_production}"'],
                          input=sql, text=True, capture_output=True)


def consulta(sql):
    r = psql(sql)
    if r.returncode != 0:
        sys.exit(f'não li o banco do CRM: {r.stderr[-500:]}')
    return r.stdout.split('\n')[:-1]


def corte_da_caixa(conta, caixa):
    # o Chatwoot guarda created_at em UTC sem fuso
    linhas = consulta(f"""SELECT to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS') || '+00:00' FROM inboxes WHERE id = {int(caixa)} AND account_id = {int(conta)};""")
    if not linhas:
        sys.exit(f'a caixa {caixa} não existe na conta {conta}')
    return linhas[0]


def buraco_apos_o_corte(a, corte_ts):
    """Mensagens da Kapso depois do corte que NÃO estão na caixa (caíram entre a caixa nascer e o webhook ligar)."""
    na_caixa = set(consulta(f'SELECT source_id FROM messages WHERE inbox_id = {int(a.caixa)} AND source_id IS NOT NULL;'))
    fora = []
    with open(cache_de(a.pasta, a.pnid)) as f:
        for linha in f:
            m = json.loads(linha)
            ts = int(m.get('timestamp') or 0)
            if ts >= corte_ts and m.get('id') not in na_caixa and texto(m) is not None:
                fora.append(ts)
    return dict(mensagens=len(fora), de=utc(min(fora)), ate=utc(max(fora))) if fora else dict(mensagens=0)


def gravar(a):
    por, pulos, _, _ = ler(a, corte_de(a.corte))
    chaves = sorted(por, key=lambda c: -len(por[c]))
    if a.limite is not None:
        chaves = chaves[:a.limite]
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator='\n')
    for c in chaves:
        for m in sorted(por[c], key=lambda x: x['ts']):
            v1, v2 = variantes(m['tel'])
            w.writerow([m['wamid'], c, v1, v2, m['bsuid'], sem_fim_de_copy(m['nome']), 't' if m['entrada'] else 'f', sem_fim_de_copy(m['texto']), utc(m['ts']), m['origem'], m['fone'], 't' if m['falhou'] else 'f', m['formas']])
    sql = SQL.format(dados=buf.getvalue(), conta=int(a.conta), caixa=int(a.caixa), marca=a.marca.replace("'", ''),
                     pnid=str(int(a.pnid)), corte=utc(corte_de(a.corte)),
                     fim='ROLLBACK' if a.seco else 'COMMIT')
    if a.acao == 'contatos':
        sql = sql[:sql.index('--@SO-CONTATOS')] + 'ROLLBACK;\n'
        print(f'SÓ CONTATOS (não insere nada): {len(chaves)} pessoa(s)', flush=True)
    else:
        print(f'{"SECO (ROLLBACK no fim)" if a.seco else "GRAVANDO"}: {len(chaves)} conversa(s), {sum(len(por[c]) for c in chaves)} mensagem(ns) lidas; pulos {dict(pulos)}', flush=True)
    r = psql(sql)
    sys.stdout.write(r.stdout)
    if r.returncode != 0:
        sys.stderr.write(r.stderr[-3000:])
        sys.exit(f'psql saiu com {r.returncode} (transação desfeita)')


def desfazer_sql(a):
    c, x, m = int(a.conta), int(a.caixa), a.marca.replace("'", '')
    print(f"""-- DESFAZER a importação {m} (conta {c}, caixa {x}). Só apaga o que tem a marca; conversa em que a equipe escreveu fica.
BEGIN;
CREATE TEMP TABLE alvo ON COMMIT DROP AS SELECT id, contact_id, contact_inbox_id FROM conversations
  WHERE account_id = {c} AND inbox_id = {x} AND additional_attributes->>'importado' = '{m}';
-- equipe mexeu (mensagem, nota ou atividade sem a marca): a conversa fica INTEIRA, com o histórico, e a re-rodada a reconhece
DELETE FROM alvo WHERE EXISTS (SELECT 1 FROM messages WHERE conversation_id = alvo.id AND coalesce(additional_attributes->>'importado', '') <> '{m}');
-- ou mexeu sem escrever (campo do cartão, responsável, outra etiqueta)
DELETE FROM alvo WHERE EXISTS (SELECT 1 FROM conversations c WHERE c.id = alvo.id AND (coalesce(c.custom_attributes, '{{}}'::jsonb) <> '{{}}'::jsonb
  OR c.assignee_id IS NOT NULL OR coalesce(c.cached_label_list, '') <> 'historico'));
-- ou entrou como participante, ou alguém foi mencionado nela
DELETE FROM alvo WHERE EXISTS (SELECT 1 FROM conversation_participants WHERE conversation_id = alvo.id)
  OR EXISTS (SELECT 1 FROM mentions WHERE conversation_id = alvo.id);
DELETE FROM messages WHERE inbox_id = {x} AND additional_attributes->>'importado' = '{m}' AND conversation_id IN (SELECT id FROM alvo);
DELETE FROM taggings WHERE taggable_type = 'Conversation' AND taggable_id IN (SELECT id FROM alvo);
DELETE FROM conversations WHERE id IN (SELECT id FROM alvo);
DELETE FROM contact_inboxes ci WHERE ci.id IN (SELECT contact_inbox_id FROM alvo)
  AND NOT EXISTS (SELECT 1 FROM conversations WHERE contact_inbox_id = ci.id);
DELETE FROM contacts ct WHERE ct.account_id = {c} AND ct.additional_attributes->>'importado' = '{m}'
  AND NOT EXISTS (SELECT 1 FROM conversations WHERE contact_id = ct.id) AND NOT EXISTS (SELECT 1 FROM contact_inboxes WHERE contact_id = ct.id)
  AND NOT EXISTS (SELECT 1 FROM notes WHERE contact_id = ct.id)
  -- a equipe preencheu o cadastro: o contato fica
  AND coalesce(ct.custom_attributes, '{{}}'::jsonb) = '{{}}'::jsonb AND coalesce(ct.email, '') = '' AND coalesce(ct.identifier, '') = ''
  AND NOT EXISTS (SELECT 1 FROM taggings WHERE taggable_type = 'Contact' AND taggable_id = ct.id);
-- conferir as contagens antes: troque COMMIT por ROLLBACK na 1ª vez
COMMIT;""")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('acao', choices=['baixar', 'medir', 'contatos', 'gravar', 'desfazer-sql'])
    p.add_argument('--unidade', choices=sorted(UNIDADES))
    p.add_argument('--pnid'); p.add_argument('--pasta'); p.add_argument('--corte', help='ISO com fuso, ex. 2026-12-23T15:50:00-03:00')
    p.add_argument('--conta'); p.add_argument('--caixa'); p.add_argument('--marca', default=MARCA_PADRAO)
    p.add_argument('--chave-arquivo', help='padrão: <pasta>/.k'); p.add_argument('--so-telefone'); p.add_argument('--limite', type=int)
    p.add_argument('--seco', action='store_true')
    a = p.parse_args()
    # variável vazia no terminal não pode virar «importa tudo»
    if a.so_telefone is not None and len(variantes(a.so_telefone)[0]) < 8:
        sys.exit('--so-telefone veio vazio ou incompleto')
    if a.limite is not None and a.limite < 1:
        sys.exit('--limite tem de ser 1 ou mais')
    if a.unidade:
        u = UNIDADES[a.unidade]
        for campo in ('pnid', 'conta', 'caixa', 'pasta'):
            dado = getattr(a, campo)
            if dado is not None and str(dado) != str(u[campo]):
                sys.exit(f'--{campo} {dado} não bate com --unidade {a.unidade} ({u[campo]})')
            setattr(a, campo, u[campo])
        a.corte = a.corte or u.get('corte')
    if not a.corte and a.acao in ('medir', 'contatos', 'gravar') and a.conta and a.caixa:
        a.corte = corte_da_caixa(a.conta, a.caixa)
    if a.acao in ('gravar', 'contatos') and not (a.pnid and a.pasta and a.conta and a.caixa and a.corte):
        sys.exit(f'{a.acao} exige --conta --caixa --corte (e --unidade, ou --pnid --pasta)')
    if a.acao in ('baixar', 'medir') and not (a.pnid and a.pasta):
        sys.exit(f'{a.acao} exige --unidade, ou --pnid --pasta')
    if a.acao == 'medir' and not a.corte:
        sys.exit('medir exige --corte')
    a.chave_arquivo = a.chave_arquivo or os.path.join(a.pasta or '', '.k')
    if a.acao == 'desfazer-sql' and not (a.conta and a.caixa):
        sys.exit('desfazer-sql exige --conta (ou --unidade) e --caixa')
    if a.corte and datetime.fromisoformat(a.corte.replace('Z', '+00:00')).tzinfo is None:
        sys.exit('--corte precisa do fuso (ex. -03:00)')
    {'baixar': baixar, 'medir': medir, 'contatos': gravar, 'gravar': gravar, 'desfazer-sql': desfazer_sql}[a.acao](a)


if __name__ == '__main__':
    main()
