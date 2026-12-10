# frozen_string_literal: true

# Medida de DESEMPENHO do filtro de contatos, só dentro de `testar.sh --desempenho` (instalação descartável, dados inventados no tamanho da conta 1 de
# produção: ~18 mil contatos, ~2,8 mil com conversa, ~15,1 mil importados sem conversa e com o atributo `unidade`). Compara o SQL ANTIGO (PR 733 até a1690755,
# subconsultas EXISTS correlacionadas) com o NOVO (listas literais de caixas + IN não correlacionado), com EXPLAIN (ANALYZE) e o JIT do jeito que o Postgres vem.
ActiveJob::Base.queue_adapter = :test
conn = ActiveRecord::Base.connection
conta = Account.create!(name: 'Conta 1 (medida)')
caixas = Array.new(6) { |i| Inbox.create!(account: conta, channel: Channel::Api.create!(account: conta), name: "Caixa #{i + 1}") }
u = User.new(name: 'Atendente', email: 'atendente@teste.invalid', password: 'Teste1234!x', password_confirmation: 'Teste1234!x')
u.skip_confirmation!
u.save!
AccountUser.create!(account: conta, user: u, role: :agent)
caixas.first(5).each { |c| InboxMember.create!(inbox: c, user: u) }
cid = conta.id
conn.execute(<<~SQL)
  INSERT INTO contacts (account_id, name, phone_number, email, identifier, custom_attributes, additional_attributes, last_activity_at, created_at, updated_at)
  SELECT #{cid}, 'Paciente ' || g, '+5594' || (900000000 + g), NULL, NULL,
         CASE WHEN g > 2800 THEN '{"unidade":"parauapebas","kommo_lead_id":1}'::jsonb ELSE '{}'::jsonb END, '{}'::jsonb,
         now() - (g || ' minutes')::interval, now() - interval '2 days', now()
  FROM generate_series(1, 18000) g
SQL
conn.execute(<<~SQL)
  INSERT INTO contact_inboxes (contact_id, inbox_id, source_id, created_at, updated_at)
  SELECT c.id, (c.id % 5) + (SELECT min(id) FROM inboxes WHERE account_id = #{cid}), 'src-' || c.id, now(), now()
  FROM contacts c WHERE c.account_id = #{cid} AND c.name ~ '^Paciente [0-9]{1,4}$' AND substring(c.name from 10)::int <= 2800
SQL
conn.execute(<<~SQL)
  INSERT INTO conversations (account_id, inbox_id, contact_id, contact_inbox_id, status, created_at, updated_at, last_activity_at)
  SELECT #{cid}, ci.inbox_id, ci.contact_id, ci.id, 0, now(), now(), now() FROM contact_inboxes ci
SQL
conn.execute('ANALYZE contacts; ANALYZE conversations; ANALYZE contact_inboxes; ANALYZE inbox_members; ANALYZE inboxes')
puts "DADOS contatos=#{Contact.where(account_id: cid).count} conversas=#{Conversation.where(account_id: cid).count} contact_inboxes=#{ContactInbox.count} caixas_do_atendente=5 jit=#{conn.select_value('show jit')} jit_above_cost=#{conn.select_value('show jit_above_cost')} versao=#{conn.select_value('show server_version')}"

ENV['CHATWOOT_UNIDADE_CAIXAS'] = "parauapebas:#{caixas.first(5).map(&:id).join(',')}"
Current.account = conta
Current.user = u
Current.account_user = conta.account_users.find_by(user_id: u.id)
M = DoutorDigital::ContatosPorCaixa

# o SQL de ANTES (a1690755), para comparar
antigo = lambda do |escopo, orfaos|
  cx = 'SELECT dd_im.inbox_id FROM inbox_members dd_im INNER JOIN inboxes dd_ib ON dd_ib.id = dd_im.inbox_id WHERE dd_im.user_id = :usuario AND dd_ib.account_id = :conta'
  sql = "(EXISTS (SELECT 1 FROM conversations dd_cv WHERE dd_cv.contact_id = contacts.id AND dd_cv.account_id = :conta AND dd_cv.inbox_id IN (#{cx})) " \
        "OR EXISTS (SELECT 1 FROM contact_inboxes dd_ci WHERE dd_ci.contact_id = contacts.id AND dd_ci.inbox_id IN (#{cx}))"
  b = { conta: cid, usuario: u.id }
  if orfaos
    sql += ' OR (contacts.created_at >= :desde AND NOT EXISTS (SELECT 1 FROM conversations dd_c2 WHERE dd_c2.contact_id = contacts.id))'
    b[:desde] = 10.minutes.ago
  end
  escopo.where("#{sql})", b)
end

base = -> { Contact.where(account_id: cid).where("contacts.email <> '' OR contacts.phone_number <> '' OR contacts.identifier <> ''") }
consultas = {
  'página de /contacts (15 por página, ordem last_activity_at)' => ->(r) { r.order('last_activity_at DESC NULLS LAST').limit(15).offset(0) },
  'contagem de /contacts e do filtro' => ->(r) { r.select('count(*)').unscope(:order) },
  'busca por nome (ILIKE, 15)' => ->(r) { r.where('name ILIKE ?', '%Paciente 12%').order('last_activity_at DESC NULLS LAST').limit(15) },
  'abrir por id (exists?)' => ->(r) { r.where(id: Contact.where(account_id: cid).offset(3000).limit(1).pick(:id)).select('1').limit(1) }
}
ok = true
consultas.each do |nome, f|
  [['ANTES', antigo.call(base.call, nome.start_with?('abrir'))], ['DEPOIS', M.visiveis(base.call, u, conta, orfaos: nome.start_with?('abrir'))]].each do |rotulo, rel|
    sql = f.call(rel).to_sql
    tempos = Array.new(3) do
      linhas = conn.select_values("EXPLAIN (ANALYZE) #{sql}")
      exec = linhas.grep(/Execution Time/).first.to_s[/[\d.]+/].to_f
      [exec, linhas.first[/cost=[\d.]+\.\.([\d.]+)/, 1].to_f, linhas.any? { |l| l.include?('JIT:') }, linhas.grep(/Timing:.*Total/).first.to_s[/Total ([\d.]+) ms/, 1].to_f]
    end
    exec = tempos.map(&:first).min
    puts format('MEDIDA %-60s %-6s execução=%8.2f ms  custo-estimado=%10.0f  JIT=%s (%.0f ms)', nome, rotulo, exec, tempos.last[1], tempos.last[2] ? 'sim' : 'não', tempos.last[3])
    ok &&= exec < 50 if rotulo == 'DEPOIS'
  end
end
puts(ok ? 'DESEMPENHO OK (cada consulta nova < 50 ms)' : 'DESEMPENHO RUIM')
exit(ok ? 0 : 1)
