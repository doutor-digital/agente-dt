# Corrige as DATAS que a importação do Kommo de Parauapebas gravou nos contatos do Chatwoot como número unix cru (ex.: «1782323114»): vira «dd/mm/aaaa» (e «dd/mm/aaaa HH:MM»
# na hora da 1ª resposta), que é o que a tela «Dados do contato» mostra («Paciente desde 24/06/2026»). 08/12/2026.
#
# Roda por `docker exec -i <chatwoot_rails> bundle exec rails runner` com MODO=seco (padrão: só conta), MODO=aplicar ou MODO=restaurar. Sempre na conta 1 e só nos contatos
# que têm `kommo_lead_id` (os da importação). IDEMPOTENTE: só mexe em valor que ainda é número unix; valor já em dd/mm/aaaa fica como está.
# BACKUP: antes de mudar, cada valor original vai para o arquivo $BACKUP (uma linha JSON por contato: id + chave + valor original). `restaurar` lê esse arquivo e devolve.
# Usa update_columns (sem callbacks, sem webhook, sem evento do Chatwoot): nada dispara, nenhuma conversa é tocada.
require 'json'
require 'time'
ACC = 1
MODO = (ENV['MODO'] || 'seco')
BACKUP = ENV['BACKUP'] || '/root/migracao-parauapebas/backup-datas-contato-20261208.jsonl'
abort("MODO invalido: #{MODO}") unless %w[seco aplicar restaurar].include?(MODO)

# Data só do dia (a Kommo guarda a meia-noite do dia: 03:00 UTC = 00:00 em Belém, ou 00:00 UTC): o dia é o dia UTC do valor
DIA_UTC = %w[kommo_data-da-perda kommo_data-da-consulta kommo_data-de-fechamento].freeze
# Instante de verdade (quando o cartão nasceu, foi mexido, 1º contato): a data em Belém (UTC-3)
DIA_BELEM = %w[kommo_criado_em kommo_atualizado_em kommo_data-do-primeiro-contato kommo_data-de-criacao-lead].freeze
# Instante com hora
DIA_E_HORA_BELEM = %w[kommo_data-hora-da-1a-resposta].freeze
CHAVES = DIA_UTC + DIA_BELEM + DIA_E_HORA_BELEM

UNIX = /\A\d{9,11}\z/
def dois(n) = format('%02d', n)
def formatar(chave, v)
  s = v.to_i
  return nil if s <= 0
  if DIA_UTC.include?(chave)
    t = Time.at(s).utc
    "#{dois(t.day)}/#{dois(t.month)}/#{t.year}"
  else
    t = Time.at(s - 3 * 3600).utc
    d = "#{dois(t.day)}/#{dois(t.month)}/#{t.year}"
    DIA_E_HORA_BELEM.include?(chave) ? "#{d} #{dois(t.hour)}:#{dois(t.min)}" : d
  end
end

escopo = Contact.where(account_id: ACC).where("custom_attributes ? 'kommo_lead_id'")

if MODO == 'restaurar'
  abort("sem backup em #{BACKUP}") unless File.exist?(BACKUP)
  n = 0
  File.foreach(BACKUP) do |l|
    r = JSON.parse(l)
    c = Contact.find_by(id: r['id'], account_id: ACC)
    next unless c
    attrs = (c.custom_attributes || {}).merge(r['chave'] => r['original'])
    c.update_columns(custom_attributes: attrs)
    n += 1
  end
  puts "RESTAURADOS #{n} valores"
  exit
end

vistos = 0
mudar = Hash.new(0)
ja_formatados = 0
sem_valor = 0
invalidos = 0
bak = MODO == 'aplicar' ? File.open(BACKUP, 'a') : nil
bak&.sync = true # cada linha de backup vai ao disco ANTES do update do contato
escopo.find_each(batch_size: 500) do |c|
  vistos += 1
  atual = c.custom_attributes || {}
  novos = {}
  CHAVES.each do |k|
    v = atual[k]
    if v.nil? || v.to_s.strip.empty? then sem_valor += 1; next; end
    if v.to_s =~ UNIX
      f = formatar(k, v)
      if f.nil? then invalidos += 1; next; end
      novos[k] = f
      mudar[k] += 1
      bak&.puts({ id: c.id, chave: k, original: v }.to_json)
    else
      ja_formatados += 1
    end
  end
  next if novos.empty?
  c.update_columns(custom_attributes: atual.merge(novos)) if MODO == 'aplicar'
end
bak&.close
puts "MODO=#{MODO} contatos_da_importacao=#{vistos} ja_formatados=#{ja_formatados} sem_valor=#{sem_valor} invalidos=#{invalidos}"
mudar.sort.each { |k, n| puts "  #{MODO == 'aplicar' ? 'convertidos' : 'converteria'} #{k} = #{n}" }
puts "BACKUP em #{BACKUP}" if MODO == 'aplicar'
