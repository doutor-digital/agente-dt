# frozen_string_literal: true

# Roda SÓ dentro de testar.sh, numa instalação DESCARTÁVEL do Chatwoot 4.19.1-ce (banco vazio, nenhum dado real, nenhuma ligação com a produção), por
# `rails runner`. Faz pedidos HTTP de verdade à API do Chatwoot (ActionDispatch::Integration::Session, com o token de cada usuário), como o navegador faria.
#
#   COM_CONSERTO=0  o initializer NÃO está montado: o teste tem de REPRODUZIR o defeito (o agente de uma unidade vê contato de outra). Sai 0 se reproduziu.
#   COM_CONSERTO=1  o initializer está montado: o agente só vê contato com conversa numa caixa dele; administrador vê tudo. Sai 0 se tudo passou.
require 'json'

COM_CONSERTO = ENV['COM_CONSERTO'] == '1'
$falhas = []
$vazamentos = []
$total = 0

# «controle»: vale nos dois modos (prova que o teste enxerga o que deve). «protege»: só passa com o conserto; sem ele, a falha É a reprodução do defeito.
def controle(nome, condicao, detalhe = nil)
  $total += 1
  puts "#{condicao ? 'PASSOU' : 'FALHOU'}  [controle] #{nome}#{condicao ? '' : " -> #{detalhe}"}"
  $falhas << nome unless condicao
end

def protege(nome, condicao, detalhe = nil)
  $total += 1
  if COM_CONSERTO
    puts "#{condicao ? 'PASSOU' : 'FALHOU'}  #{nome}#{condicao ? '' : " -> #{detalhe}"}"
    $falhas << nome unless condicao
  else
    puts "#{condicao ? 'nao-vazou' : 'VAZA'}  #{nome}#{condicao ? '' : " -> #{detalhe}"}"
    $vazamentos << nome unless condicao
  end
end

ActiveJob::Base.queue_adapter = :test
conta = Account.create!(name: 'Conta unica (varias unidades)')
outra_conta = Account.create!(name: 'Outra conta')

def novo_usuario(conta, nome, papel)
  u = User.new(name: nome, email: "#{nome.downcase.gsub(/\W+/, '.')}@teste.invalid", password: 'Teste1234!x', password_confirmation: 'Teste1234!x')
  u.skip_confirmation!
  u.save!
  AccountUser.create!(account: conta, user: u, role: papel)
  u
end

# o padrão de CHATWOOT_CONTATOS_CONTAS é a conta 1: o teste precisa de uma instalação limpa (a conta principal = 1)
controle('instalação limpa: a conta principal é a 1 (o padrão de CHATWOOT_CONTATOS_CONTAS)', conta.id == 1, conta.id)
salto = Inbox.create!(account: conta, channel: Channel::Api.create!(account: conta), name: 'Salto')
tatui = Inbox.create!(account: conta, channel: Channel::Api.create!(account: conta), name: 'Tatui')
admin = novo_usuario(conta, 'Admin', :administrator)
ag_salto = novo_usuario(conta, 'Atendente Salto', :agent)
ag_tatui = novo_usuario(conta, 'Atendente Tatui', :agent)
ag_dois = novo_usuario(conta, 'Atendente Dois', :agent)
ag_nenhuma = novo_usuario(conta, 'Atendente Sem Caixa', :agent)
InboxMember.create!(inbox: salto, user: ag_salto)
InboxMember.create!(inbox: tatui, user: ag_tatui)
InboxMember.create!(inbox: salto, user: ag_dois)
InboxMember.create!(inbox: tatui, user: ag_dois)

def contato(conta, nome, fone, quando = nil)
  Contact.create!({ account: conta, name: nome, phone_number: fone, contact_type: :lead }.merge(quando ? { created_at: quando, updated_at: quando } : {}))
end

def conversar(conta, caixa, contato, texto)
  ci = ContactInbox.create!(contact: contato, inbox: caixa, source_id: SecureRandom.uuid)
  cv = Conversation.create!(account: conta, inbox: caixa, contact: contato, contact_inbox: ci)
  Message.create!(account: conta, inbox: caixa, conversation: cv, content: texto, message_type: :incoming, sender: contato)
  cv
end

c_salto = contato(conta, 'Zeta Paciente Salto', '+5515999000001')
c_tatui = contato(conta, 'Zeta Paciente Tatui', '+5515999000002')
c_dois = contato(conta, 'Zeta Paciente Nas Duas', '+5515999000003')
c_velho = contato(conta, 'Zeta Importado Sem Conversa', '+5515999000004', 2.days.ago)
c_novo = contato(conta, 'Zeta Recem Criado Sem Conversa', '+5515999000005')
c_ligado = contato(conta, 'Zeta Ligado A Caixa Sem Conversa', '+5515999000010', 2.days.ago)
ContactInbox.create!(contact: c_ligado, inbox: salto, source_id: SecureRandom.uuid)
c_de_fora = contato(outra_conta, 'Zeta De Outra Conta', '+5515999000006')
conversar(conta, salto, c_salto, 'queixa zetaquimica de Salto')
conversar(conta, tatui, c_tatui, 'queixa zetaquimica de Tatui')
conversar(conta, salto, c_dois, 'queixa zetaquimica das duas')
conversar(conta, tatui, c_dois, 'segunda conversa das duas')
Note.create!(account: conta, contact: c_tatui, user: admin, content: 'nota privada de Tatui')

ENV.delete('CHATWOOT_CONTATOS_POR_CAIXA')
$sessao = ActionDispatch::Integration::Session.new(Rails.application)
$sessao.https!
$sessao.host = 'teste.invalid'

def pedir(usuario, metodo, caminho, corpo = nil)
  cab = { 'api_access_token' => usuario.access_token.token, 'Accept' => 'application/json' }
  if corpo
    $sessao.public_send(metodo, "/api/v1/accounts/#{$conta_id}#{caminho}", params: corpo.to_json, headers: cab.merge('Content-Type' => 'application/json'))
  else
    $sessao.public_send(metodo, "/api/v1/accounts/#{$conta_id}#{caminho}", headers: cab)
  end
  json = begin
    JSON.parse($sessao.response.body)
  rescue StandardError
    {}
  end
  [$sessao.response.status, json]
end
$conta_id = conta.id

def nomes_da_lista(json, *chave)
  lista = chave.reduce(json) { |j, k| j.is_a?(Hash) ? j[k] : nil }
  Array(lista).map { |c| c['name'] }.compact.sort
end

TODOS_COM_CONVERSA = ['Zeta Paciente Nas Duas', 'Zeta Paciente Salto', 'Zeta Paciente Tatui'].freeze
# o «ligado à caixa» (contact_inbox em Salto, sem conversa) também é de Salto
SO_SALTO = ['Zeta Ligado A Caixa Sem Conversa', 'Zeta Paciente Nas Duas', 'Zeta Paciente Salto'].freeze
TODOS_DE_SALTO_E_TATUI = (SO_SALTO + ['Zeta Paciente Tatui']).sort.freeze
SO_TATUI = ['Zeta Paciente Nas Duas', 'Zeta Paciente Tatui'].freeze

# ── 1. busca global (a tela «Pesquisar ou começar uma nova conversa») ──
puts '== busca global'
st, j = pedir(admin, :get, '/search?q=Zeta')
controle('admin: a busca global acha os 3 pacientes com conversa (e os sem conversa, que o admin também vê)', st == 200 && (TODOS_COM_CONVERSA - nomes_da_lista(j, 'payload', 'contacts')).empty?, nomes_da_lista(j, 'payload', 'contacts').inspect)
controle('admin: não vaza contato de OUTRA conta', !nomes_da_lista(j, 'payload', 'contacts').include?('Zeta De Outra Conta'))
st, j = pedir(ag_salto, :get, '/search?q=Zeta')
protege('agente de Salto: a busca global (aba Todos) NÃO traz paciente de Tatui nem contato sem conversa', st == 200 && nomes_da_lista(j, 'payload', 'contacts') == SO_SALTO, nomes_da_lista(j, 'payload', 'contacts').inspect)
st, j = pedir(ag_salto, :get, '/search/contacts?q=Zeta')
protege('agente de Salto: a aba Contatos NÃO traz paciente de Tatui', st == 200 && nomes_da_lista(j, 'payload', 'contacts') == SO_SALTO, nomes_da_lista(j, 'payload', 'contacts').inspect)
st, j = pedir(ag_salto, :get, '/search/conversations?q=Zeta')
controle('agente de Salto: a aba Conversas já só traz a caixa dele (o Chatwoot de fábrica já filtra)', st == 200 && Array(j.dig('payload', 'conversations')).map { |c| c.dig('contact', 'name') }.sort == ['Zeta Paciente Nas Duas', 'Zeta Paciente Salto'], j.inspect[0, 200])
st, j = pedir(ag_salto, :get, '/search/messages?q=zetaquimica')
controle('agente de Salto: a aba Mensagens já só traz a caixa dele (o Chatwoot de fábrica já filtra)', st == 200 && Array(j.dig('payload', 'messages')).size == 2, j.inspect[0, 200])
st, j = pedir(ag_tatui, :get, '/search/contacts?q=Zeta')
protege('agente de Tatui: só os dele', nomes_da_lista(j, 'payload', 'contacts') == SO_TATUI, nomes_da_lista(j, 'payload', 'contacts').inspect)
st, j = pedir(ag_dois, :get, '/search/contacts?q=Zeta')
protege('agente das duas caixas: os pacientes das duas, nunca o importado sem conversa nem o recém-criado', nomes_da_lista(j, 'payload', 'contacts') == TODOS_DE_SALTO_E_TATUI, nomes_da_lista(j, 'payload', 'contacts').inspect)
st, j = pedir(ag_nenhuma, :get, '/search/contacts?q=Zeta')
protege('agente sem nenhuma caixa: zero contatos', st == 200 && nomes_da_lista(j, 'payload', 'contacts').empty?, nomes_da_lista(j, 'payload', 'contacts').inspect)
st, j = pedir(ag_salto, :get, '/search/contacts?q=5515999000002')
protege('buscar pelo TELEFONE do paciente de outra unidade: zero', nomes_da_lista(j, 'payload', 'contacts').empty?, nomes_da_lista(j, 'payload', 'contacts').inspect)

# ── 2. lista de contatos, autocompletar, filtro ──
puts '== listas'
st, j = pedir(admin, :get, '/contacts')
controle('admin: /contacts traz todos os contatos da conta (6), nunca os de outra conta', st == 200 && j['payload'].size == 6 && j.dig('meta', 'count') == 6, "#{j['payload']&.size} #{j['meta']}")
st, j = pedir(ag_salto, :get, '/contacts')
protege('agente de Salto: /contacts só os dele', st == 200 && nomes_da_lista(j, 'payload') == SO_SALTO, nomes_da_lista(j, 'payload').inspect)
protege('agente de Salto: o total (meta.count) de /contacts não conta os de outras unidades', j.dig('meta', 'count') == SO_SALTO.size, j['meta'].inspect)
st, j = pedir(ag_salto, :get, '/contacts?sort=name&page=1')
protege('agente de Salto: /contacts com ordenação e página', nomes_da_lista(j, 'payload') == SO_SALTO, nomes_da_lista(j, 'payload').inspect)
st, j = pedir(ag_salto, :get, '/contacts/search?q=Zeta')
protege('agente de Salto: o autocompletar (/contacts/search) só traz os dele', st == 200 && nomes_da_lista(j, 'payload') == SO_SALTO, nomes_da_lista(j, 'payload').inspect)
st, j = pedir(admin, :get, '/contacts/search?q=Zeta')
controle('admin: o autocompletar traz os 6', st == 200 && j['payload'].size == 6, j['payload']&.size)
filtro = { payload: [{ attribute_key: 'name', filter_operator: 'contains', values: ['Zeta'], query_operator: nil }] }
st, j = pedir(ag_salto, :post, '/contacts/filter', filtro)
protege('agente de Salto: o filtro avançado só traz os dele', st == 200 && nomes_da_lista(j, 'payload') == SO_SALTO, "#{st} #{nomes_da_lista(j, 'payload').inspect}")
protege('agente de Salto: a contagem do filtro avançado não conta os de outras unidades', j.dig('meta', 'count') == SO_SALTO.size, j['meta'].inspect)
st, j = pedir(admin, :post, '/contacts/filter', filtro)
controle('admin: o filtro avançado traz os 6', st == 200 && j['payload'].size == 6, "#{st} #{j['payload']&.size}")
st, j = pedir(ag_salto, :get, '/contacts/active')
controle('agente: /contacts/active responde 200', st == 200, st)

# ── 2b. a chave (antes de qualquer escrita, para o estado ser o do começo) ──
puts '== chave'
ENV['CHATWOOT_CONTATOS_POR_CAIXA'] = '0'
st, j = pedir(ag_salto, :get, '/search/contacts?q=Zeta')
controle('chave DESLIGADA (CHATWOOT_CONTATOS_POR_CAIXA=0): volta ao Chatwoot de fábrica, o agente vê os 6 da conta', st == 200 && nomes_da_lista(j, 'payload', 'contacts').size == 6, nomes_da_lista(j, 'payload', 'contacts').inspect)
ENV.delete('CHATWOOT_CONTATOS_POR_CAIXA')
st, j = pedir(ag_salto, :get, '/search/contacts?q=Zeta')
protege('chave de novo no padrão: volta a proteger', nomes_da_lista(j, 'payload', 'contacts').size < 6, nomes_da_lista(j, 'payload', 'contacts').inspect)

# ── 3. por id (show, atualizar, rotas aninhadas) ──
puts '== por id'
st, = pedir(ag_salto, :get, "/contacts/#{c_tatui.id}")
protege('agente de Salto: GET /contacts/<id de Tatui> = 404', st == 404, st)
st, = pedir(ag_salto, :get, "/contacts/#{c_salto.id}")
controle('agente de Salto: GET /contacts/<id de Salto> = 200', st == 200, st)
st, = pedir(ag_dois, :get, "/contacts/#{c_tatui.id}")
controle('agente das duas caixas: GET /contacts/<id de Tatui> = 200', st == 200, st)
st, = pedir(ag_salto, :get, "/contacts/#{c_velho.id}")
protege('agente: GET /contacts/<importado antigo sem conversa> = 404', st == 404, st)
st, = pedir(ag_salto, :get, "/contacts/#{c_ligado.id}")
controle('agente de Salto: GET /contacts/<ligado à caixa de Salto, sem conversa> = 200', st == 200, st)
st, = pedir(ag_tatui, :get, "/contacts/#{c_ligado.id}")
protege('agente de Tatui: GET /contacts/<ligado à caixa de Salto, sem conversa> = 404', st == 404, st)
st, = pedir(ag_salto, :get, "/contacts/#{c_novo.id}")
controle('agente: GET /contacts/<recém-criado sem conversa> = 200 (o «novo contato»/«nova conversa» precisam)', st == 200, st)
st, = pedir(ag_salto, :get, "/contacts/#{c_novo.id}/contactable_inboxes")
controle('agente: contactable_inboxes do recém-criado = 200', st == 200, st)
st, = pedir(admin, :get, "/contacts/#{c_velho.id}")
controle('admin: GET /contacts/<importado antigo sem conversa> = 200', st == 200, st)
st, = pedir(ag_salto, :patch, "/contacts/#{c_tatui.id}", { name: 'Alterado por Salto' })
protege('agente de Salto: PATCH em contato de Tatui = 404 e o nome NÃO muda', st == 404 && c_tatui.reload.name == 'Zeta Paciente Tatui', "#{st} #{c_tatui.reload.name}")
st, j = pedir(ag_salto, :get, "/contacts/#{c_tatui.id}/notes")
protege('agente de Salto: notas do contato de Tatui = 404', st == 404, "#{st} #{j.inspect[0, 120]}")
st, = pedir(ag_salto, :get, "/contacts/#{c_tatui.id}/conversations")
protege('agente de Salto: conversas do contato de Tatui = 404', st == 404, st)
st, = pedir(ag_salto, :get, "/contacts/#{c_tatui.id}/labels")
protege('agente de Salto: etiquetas do contato de Tatui = 404', st == 404, st)
st, = pedir(ag_salto, :get, "/contacts/#{c_salto.id}/notes")
controle('agente de Salto: notas do contato dele = 200', st == 200, st)
st, = pedir(admin, :get, "/contacts/#{c_tatui.id}/notes")
controle('admin: notas de qualquer contato = 200', st == 200, st)

# ── 4. mesclar e abrir conversa com contato de outra unidade ──
puts '== mesclar / abrir conversa'
st, = pedir(ag_salto, :post, '/conversations', { inbox_id: salto.id, contact_id: c_tatui.id })
protege('agente de Salto: abrir conversa na caixa dele com o contato de Tatui = 404 e nenhuma conversa nova', st == 404 && Conversation.where(contact_id: c_tatui.id).count == 1, "#{st} #{Conversation.where(contact_id: c_tatui.id).count}")
st, = pedir(ag_salto, :post, '/conversations', { inbox_id: salto.id, contact_id: c_novo.id })
controle('agente de Salto: abrir conversa com o contato recém-criado (fluxo «nova conversa») = 200', st == 200, st)
st, j = pedir(ag_salto, :get, '/search/contacts?q=Recem')
protege('depois de abrir a conversa, o recém-criado passa a ser dele (e só então aparece na busca)', nomes_da_lista(j, 'payload', 'contacts') == ['Zeta Recem Criado Sem Conversa'], nomes_da_lista(j, 'payload', 'contacts').inspect)
st, = pedir(ag_tatui, :get, "/contacts/#{c_novo.id}")
protege('...e o agente de Tatui deixa de poder abri-lo por id (agora tem conversa só em Salto)', st == 404, st)

st, = pedir(ag_salto, :post, '/actions/contact_merge', { base_contact_id: c_salto.id, mergee_contact_id: c_tatui.id })
protege('agente de Salto: mesclar o contato dele com o de Tatui = 404 e o de Tatui continua existindo', st == 404 && Contact.exists?(c_tatui.id), "#{st} #{Contact.exists?(c_tatui.id)}")

st, = pedir(ag_salto, :post, '/actions/contact_merge', { base_contact_id: c_salto.id, mergee_contact_id: c_velho.id })
protege('agente de Salto: mesclar com o importado antigo sem conversa = 404', st == 404 && Contact.exists?(c_velho.id), "#{st} #{Contact.exists?(c_velho.id)}")
c_novo2 = contato(conta, 'Zeta Recem Criado Dois', '+5515999000007')
st, = pedir(ag_salto, :post, '/actions/contact_merge', { base_contact_id: c_salto.id, mergee_contact_id: c_novo2.id })
protege('agente de Salto: mesclar com contato recém-criado sem conversa (de quem?) = 404: a exceção dos minutos NÃO vale para mesclar', st == 404 && Contact.exists?(c_novo2.id), "#{st} #{Contact.exists?(c_novo2.id)}")

# ── 4b. ações em lote (etiquetar contatos por id) ──
puts '== lote'
def ids_do_ultimo_lote
  job = ActiveJob::Base.queue_adapter.enqueued_jobs.reverse.find { |j| j['job_class'] == 'Contacts::BulkActionJob' }
  job && Array((job['arguments'][2] || {})['ids']).map(&:to_i).sort
end
st, = pedir(ag_salto, :post, '/bulk_actions', { type: 'Contact', ids: [c_salto.id, c_tatui.id, c_velho.id], labels: { add: ['zeta'] } })
protege('agente de Salto: etiquetar em lote [Salto, Tatui, importado] só leva o id que ele vê', st == 200 && ids_do_ultimo_lote == [c_salto.id], "#{st} #{ids_do_ultimo_lote.inspect}")
st, = pedir(admin, :post, '/bulk_actions', { type: 'Contact', ids: [c_salto.id, c_tatui.id, c_velho.id], labels: { add: ['zeta'] } })
controle('admin: etiquetar em lote leva os 3 ids', st == 200 && ids_do_ultimo_lote == [c_salto.id, c_tatui.id, c_velho.id].sort, "#{st} #{ids_do_ultimo_lote.inspect}")

# ── 5. empresas (a lista de contatos de uma empresa) ──
puts '== empresas'
begin
  conta.enable_features!('companies')
  empresa = Company.create!(account: conta, name: 'Empresa Zeta')
  st, j = pedir(ag_salto, :get, "/companies/#{empresa.id}/contacts/search?q=Zeta")
  controle('empresas ligadas na conta de teste e a rota responde 200 ao agente', st == 200, st)
  protege('agente de Salto: a busca de contatos para uma empresa só traz os dele', st == 200 && nomes_da_lista(j, 'payload').all? { |n| SO_SALTO.include?(n) || n.include?('Recem') } && nomes_da_lista(j, 'payload').any?, nomes_da_lista(j, 'payload').inspect)
  c_alheio = contato(conta, 'Zeta Alheio Para Empresa', '+5515999000008', 2.days.ago)
  c_proprio = contato(conta, 'Zeta Proprio Para Empresa', '+5515999000009')
  conversar(conta, salto, c_proprio, 'conversa dele')
  st, = pedir(ag_salto, :post, "/companies/#{empresa.id}/contacts", { contact_id: c_alheio.id })
  protege('agente de Salto: juntar a uma empresa um contato que ele não vê = 404 e o contato não entra na empresa', st == 404 && Contact.find_by(id: c_alheio.id)&.company_id.nil?, "#{st} #{Contact.find_by(id: c_alheio.id)&.company_id.inspect}")
  st, = pedir(ag_salto, :post, "/companies/#{empresa.id}/contacts", { contact_id: c_proprio.id })
  controle('agente de Salto: juntar a uma empresa um contato dele = 200', st == 200, st)
  c_alheio.update_columns(company_id: empresa.id)
  st, = pedir(ag_salto, :delete, "/companies/#{empresa.id}/contacts/#{c_alheio.id}")
  protege('agente de Salto: tirar de uma empresa um contato que ele não vê = 404 e o vínculo continua', st == 404 && Contact.find_by(id: c_alheio.id)&.company_id == empresa.id, "#{st} #{Contact.find_by(id: c_alheio.id)&.company_id.inspect}")
rescue StandardError => e
  controle('empresas: preparar o teste', false, "#{e.class} #{e.message[0, 100]}")
end

# ── 5b. contato criado COM a caixa não é «órfão» de ninguém (sonda do sênior no PR 733) ──
puts '== contato criado com a caixa'
st, j = pedir(ag_tatui, :post, '/contacts', { name: 'Zeta Criado Em Tatui', phone_number: '+5515999000020', inbox_id: tatui.id })
id_tatui = j.dig('payload', 'contact', 'id') || j.dig('payload', 'id')
controle('agente de Tatui cria contato já com a caixa de Tatui (200)', st == 200 && id_tatui, "#{st} #{j.inspect[0, 120]}")
st, = pedir(ag_tatui, :get, "/contacts/#{id_tatui}")
controle('o próprio agente de Tatui abre o contato que criou (200)', st == 200, st)
st, = pedir(ag_salto, :get, "/contacts/#{id_tatui}")
protege('agente de Salto NÃO abre o contato recém-criado na caixa de Tatui (404, mesmo dentro dos 10 min)', st == 404, st)
st, = pedir(ag_salto, :patch, "/contacts/#{id_tatui}", { name: 'Alterado Por Salto' })
protege('agente de Salto NÃO edita o contato recém-criado na caixa de Tatui', st == 404 && Contact.find(id_tatui).name == 'Zeta Criado Em Tatui', "#{st} #{Contact.find(id_tatui).name}")
st, = pedir(ag_salto, :post, '/conversations', { inbox_id: salto.id, contact_id: id_tatui })
protege('agente de Salto NÃO abre conversa na caixa de Salto com o contato recém-criado em Tatui', st == 404 && Conversation.where(contact_id: id_tatui).count.zero?, "#{st} #{Conversation.where(contact_id: id_tatui).count}")
def ids_da_busca(j)
  Array(j.dig('payload', 'contacts')).map { |c| c['id'] }
end
st, j = pedir(ag_salto, :get, '/search/contacts?q=5515999000020')
protege('...nem acha na busca (pelo telefone)', !ids_da_busca(j).include?(id_tatui), ids_da_busca(j).inspect)
st, j = pedir(ag_tatui, :get, '/search/contacts?q=5515999000020')
controle('...e o de Tatui acha (está ligado à caixa dele)', ids_da_busca(j) == [id_tatui], ids_da_busca(j).inspect)

# ── 6. «só a unidade dona vê»: contato importado com o atributo `unidade` (decisão do João, 10/12) ──
puts '== unidade dona'
parau_a = Inbox.create!(account: conta, channel: Channel::Api.create!(account: conta), name: 'Parauapebas 2')
parau_b = Inbox.create!(account: conta, channel: Channel::Api.create!(account: conta), name: 'Parauapebas 3')
treino = Inbox.create!(account: conta, channel: Channel::Api.create!(account: conta), name: 'Treinamento')
ag_parau = novo_usuario(conta, 'Atendente Parauapebas', :agent)
ag_parau_b = novo_usuario(conta, 'Atendente Parauapebas Tres', :agent)
ag_treino = novo_usuario(conta, 'Atendente Treinamento', :agent)
InboxMember.create!(inbox: parau_a, user: ag_parau)
InboxMember.create!(inbox: parau_b, user: ag_parau_b)
InboxMember.create!(inbox: treino, user: ag_treino)
c_import = Contact.create!(account: conta, name: 'Zeta Importado Do Kommo', phone_number: '+5594999000011', contact_type: :lead, created_at: 2.days.ago,
                           custom_attributes: { 'unidade' => 'parauapebas', 'kommo_lead_id' => 123 })
c_import_salto = Contact.create!(account: conta, name: 'Zeta Importado De Salto', phone_number: '+5515999000012', contact_type: :lead, created_at: 2.days.ago,
                                 custom_attributes: { 'unidade' => 'salto', 'kommo_lead_id' => 124 })
ENV.delete('CHATWOOT_UNIDADE_CAIXAS')
st, j = pedir(ag_parau, :get, '/search/contacts?q=Importado+Do+Kommo')
protege('SEM o mapa CHATWOOT_UNIDADE_CAIXAS o atributo `unidade` não abre nada (atendente de Parauapebas não acha o importado)', nomes_da_lista(j, 'payload', 'contacts').empty?, nomes_da_lista(j, 'payload', 'contacts').inspect)
ENV['CHATWOOT_UNIDADE_CAIXAS'] = "parauapebas:#{parau_a.id},#{parau_b.id}"
{ 'ag_parau' => ag_parau, 'ag_parau_b' => ag_parau_b }.each do |quem, usr|
  st, j = pedir(usr, :get, '/search/contacts?q=Importado+Do+Kommo')
  controle("com o mapa: #{quem} (atende uma caixa de Parauapebas) acha o importado pelo NOME", st == 200 && nomes_da_lista(j, 'payload', 'contacts') == ['Zeta Importado Do Kommo'], nomes_da_lista(j, 'payload', 'contacts').inspect)
  st, j = pedir(usr, :get, '/search/contacts?q=5594999000011')
  controle("com o mapa: #{quem} acha o importado pelo TELEFONE", nomes_da_lista(j, 'payload', 'contacts') == ['Zeta Importado Do Kommo'], nomes_da_lista(j, 'payload', 'contacts').inspect)
  st, = pedir(usr, :get, "/contacts/#{c_import.id}")
  controle("com o mapa: #{quem} abre o importado por id (200)", st == 200, st)
  st, j = pedir(usr, :get, '/contacts/search?q=Importado+Do+Kommo')
  controle("com o mapa: #{quem} acha o importado no autocompletar do «Novo contato»/«Nova conversa»", nomes_da_lista(j, 'payload') == ['Zeta Importado Do Kommo'], nomes_da_lista(j, 'payload').inspect)
  st, j = pedir(usr, :get, '/search/contacts?q=Importado+De+Salto')
  protege("com o mapa: #{quem} NÃO vê o importado de OUTRA unidade (unidade=salto)", nomes_da_lista(j, 'payload', 'contacts').empty?, nomes_da_lista(j, 'payload', 'contacts').inspect)
end
st, = pedir(ag_parau, :get, "/contacts/#{c_import_salto.id}")
protege('com o mapa: atendente de Parauapebas NÃO abre por id o importado de Salto (404)', st == 404, st)
st, j = pedir(ag_treino, :get, '/search/contacts?q=Importado')
protege('com o mapa: o atendente SÓ da caixa de Treinamento não vê nenhum importado (busca por nome)', nomes_da_lista(j, 'payload', 'contacts').empty?, nomes_da_lista(j, 'payload', 'contacts').inspect)
st, j = pedir(ag_treino, :get, '/search/contacts?q=5594999000011')
protege('...nem pelo telefone', nomes_da_lista(j, 'payload', 'contacts').empty?, nomes_da_lista(j, 'payload', 'contacts').inspect)
st, = pedir(ag_treino, :get, "/contacts/#{c_import.id}")
protege('...nem abre por id (404)', st == 404, st)
st, = pedir(ag_treino, :patch, "/contacts/#{c_import.id}", { name: 'Alterado Pelo Treino' })
protege('...nem edita', st == 404 && Contact.find(c_import.id).name == 'Zeta Importado Do Kommo', "#{st} #{Contact.find(c_import.id).name}")
st, j = pedir(ag_parau, :get, '/contacts')
protege('com o mapa: /contacts do atendente de Parauapebas traz o importado e nenhum contato de Salto/Tatui', nomes_da_lista(j, 'payload') == ['Zeta Importado Do Kommo'], nomes_da_lista(j, 'payload').inspect)
st, j = pedir(admin, :get, '/search/contacts?q=5594999000011')
st2, j2 = pedir(admin, :get, '/search/contacts?q=5515999000012')
controle('admin continua vendo os dois importados', ids_da_busca(j) == [c_import.id] && ids_da_busca(j2) == [c_import_salto.id], "#{ids_da_busca(j)} #{ids_da_busca(j2)}")
ENV['CHATWOOT_UNIDADE_CAIXAS'] = 'parauapebas:abc,;;salto'
st, j = pedir(ag_parau, :get, '/search/contacts?q=Importado+Do+Kommo')
protege('mapa torto (ids que não são número): ignorado, nada abre', nomes_da_lista(j, 'payload', 'contacts').empty?, nomes_da_lista(j, 'payload', 'contacts').inspect)
ENV.delete('CHATWOOT_UNIDADE_CAIXAS')

# ── 6b. «Parauapebas» com maiúscula no atributo (478 contatos reais): o lower() cobre ──
puts '== unidade com maiúscula'
c_caps = Contact.create!(account: conta, name: 'Zeta Importado Maiusculo', phone_number: '+5594999000013', contact_type: :lead, created_at: 2.days.ago,
                         custom_attributes: { 'unidade' => 'Parauapebas', 'kommo_lead_id' => 125 })
ENV['CHATWOOT_UNIDADE_CAIXAS'] = "parauapebas:#{parau_a.id},#{parau_b.id}"
st, j = pedir(ag_parau, :get, '/search/contacts?q=Importado+Maiusculo')
controle('o atributo «Parauapebas» (maiúsculo) abre para a unidade dona (lower dos dois lados)', nomes_da_lista(j, 'payload', 'contacts') == ['Zeta Importado Maiusculo'], nomes_da_lista(j, 'payload', 'contacts').inspect)
st, j = pedir(ag_treino, :get, '/search/contacts?q=Importado+Maiusculo')
protege('...e não abre para o Treinamento', nomes_da_lista(j, 'payload', 'contacts').empty?, nomes_da_lista(j, 'payload', 'contacts').inspect)
ENV.delete('CHATWOOT_UNIDADE_CAIXAS')

# ── 6c. conta FORA da lista CHATWOOT_CONTATOS_CONTAS: segue como o Chatwoot de fábrica (ex.: conta 4 «Instituto Trauma», sem caixa) ──
puts '== conta fora da lista'
ag_b = novo_usuario(outra_conta, 'Atendente Da Outra Conta', :agent)
c_b_velho = Contact.create!(account: outra_conta, name: 'Zeta Trauma Importado Sem Conversa', phone_number: '+5511999000031', contact_type: :lead, created_at: 3.days.ago)
caixa_b = Inbox.create!(account: outra_conta, channel: Channel::Api.create!(account: outra_conta), name: 'Caixa da outra conta')
c_b_conv = Contact.create!(account: outra_conta, name: 'Zeta Trauma Com Conversa', phone_number: '+5511999000032', contact_type: :lead)
conversar(outra_conta, caixa_b, c_b_conv, 'conversa da outra conta')
def na_conta(id)
  anterior = $conta_id
  $conta_id = id
  yield
ensure
  $conta_id = anterior
end
nomes_b = ['Zeta Trauma Com Conversa', 'Zeta Trauma Importado Sem Conversa']
na_conta(outra_conta.id) do
  st, j = pedir(ag_b, :get, '/search/contacts?q=Zeta+Trauma')
  controle('conta fora da lista (padrão: só a 1): o atendente vê TODOS os contatos da conta dele na busca', nomes_da_lista(j, 'payload', 'contacts') == nomes_b, nomes_da_lista(j, 'payload', 'contacts').inspect)
  st, j = pedir(ag_b, :get, '/contacts?sort=name')
  controle('...em /contacts (e o total bate)', st == 200 && nomes_da_lista(j, 'payload').include?('Zeta Trauma Importado Sem Conversa') && j.dig('meta', 'count') == Contact.where(account_id: outra_conta.id).count, "#{st} #{j['meta'].inspect}")
  st, = pedir(ag_b, :get, "/contacts/#{c_b_velho.id}")
  controle('...abre por id o importado sem conversa (200)', st == 200, st)
  st, = pedir(ag_b, :get, "/contacts/#{c_salto.id}")
  controle('...mas NÃO abre contato de OUTRA conta (404 pelo caminho da conta dele)', st == 404, st)
end
na_conta(conta.id) do
  st, = pedir(ag_b, :get, "/contacts/#{c_salto.id}")
  controle('...nem pelo caminho da outra conta (não é membro: 401/403/404)', [401, 403, 404].include?(st), st)
end
ENV['CHATWOOT_CONTATOS_CONTAS'] = "1,#{outra_conta.id}"
na_conta(outra_conta.id) do
  st, j = pedir(ag_b, :get, '/search/contacts?q=Zeta+Trauma')
  protege('conta LISTADA em CHATWOOT_CONTATOS_CONTAS: o atendente só vê o que tem conversa na caixa dele (nenhuma)', nomes_da_lista(j, 'payload', 'contacts').empty?, nomes_da_lista(j, 'payload', 'contacts').inspect)
  st, = pedir(ag_b, :get, "/contacts/#{c_b_velho.id}")
  protege('...e não abre o importado por id', st == 404, st)
end
ENV['CHATWOOT_CONTATOS_CONTAS'] = 'abc,;'
na_conta(outra_conta.id) do
  st, j = pedir(ag_b, :get, '/search/contacts?q=Zeta+Trauma')
  controle('lista torta volta ao padrão (só a 1): a conta 2 segue livre', nomes_da_lista(j, 'payload', 'contacts') == nomes_b, nomes_da_lista(j, 'payload', 'contacts').inspect)
end
ENV.delete('CHATWOOT_CONTATOS_CONTAS')

# ── 6d. API PÚBLICA de cliente não liga contato existente à caixa do atendente (sonda do sênior no PR 740) ──
puts '== API pública'
def publico(metodo, caminho, corpo = nil)
  cab = { 'Accept' => 'application/json' }
  if corpo
    $sessao.public_send(metodo, caminho, params: corpo.to_json, headers: cab.merge('Content-Type' => 'application/json'))
  else
    $sessao.public_send(metodo, caminho, headers: cab)
  end
  json = begin
    JSON.parse($sessao.response.body)
  rescue StandardError
    {}
  end
  [$sessao.response.status, json]
end
st, j = pedir(ag_salto, :get, '/inboxes')
ident = Array(j['payload']).find { |x| x['id'] == salto.id }&.dig('inbox_identifier')
controle('o atendente de Salto lê o inbox_identifier da caixa dele pela API (o furo da sonda)', ident.present?, "#{st} #{Array(j['payload']).map { |x| x['id'] }.inspect}")
raiz = "/public/api/v1/inboxes/#{ident}/contacts"
c_alvo = Contact.create!(account: conta, name: 'Zeta Alvo Da Api Publica', phone_number: '+5515999000040', email: 'alvo.api@teste.invalid', identifier: 'ID-ALVO-API', contact_type: :lead)
conversar(conta, tatui, c_alvo, 'conversa de Tatui do alvo')
Note.create!(account: conta, contact: c_alvo, user: admin, content: 'nota privada do alvo')
st, = pedir(ag_salto, :get, "/contacts/#{c_alvo.id}")
protege('antes do ataque: o atendente de Salto NÃO abre o alvo de Tatui (404)', st == 404, st)
st, j = publico(:post, raiz, { name: 'Paciente Novo (teste)' })
source_novo = j['source_id']
controle('API pública: criar contato NOVO só com nome segue funcionando (200 e source_id): é o uso dos scripts de treinamento', st == 200 && source_novo.present?, "#{st} #{j.inspect[0, 100]}")
st, j2 = publico(:post, raiz, { source_id: source_novo, name: 'Paciente Novo (teste)' })
controle('...reenviar o MESMO source_id devolve o mesmo contact_inbox (200, nada novo)', st == 200 && j2['source_id'] == source_novo, "#{st} #{j2.inspect[0, 100]}")
{ 'telefone' => { phone_number: '+5515999000040' }, 'e-mail' => { email: 'ALVO.API@teste.invalid' }, 'identificador' => { identifier: 'ID-ALVO-API' } }.each do |como, corpo|
  st, = publico(:post, raiz, corpo)
  protege("API pública: criar contato com o #{como} de um paciente existente é recusado (422)", st == 422, st)
  protege("...e não liga o alvo à caixa de Salto (#{como})", !ContactInbox.where(contact_id: c_alvo.id, inbox_id: salto.id).exists?, ContactInbox.where(contact_id: c_alvo.id, inbox_id: salto.id).count)
end
st, = pedir(ag_salto, :get, "/contacts/#{c_alvo.id}")
protege('depois do ataque: o atendente de Salto continua SEM abrir o alvo por id (404)', st == 404, st)
st, = pedir(ag_salto, :get, "/contacts/#{c_alvo.id}/notes")
protege('...nem lê as notas privadas (404)', st == 404, st)
st, j = pedir(ag_salto, :get, '/search/contacts?q=Alvo+Da+Api')
protege('...nem acha na busca', nomes_da_lista(j, 'payload', 'contacts').empty?, nomes_da_lista(j, 'payload', 'contacts').inspect)
# re-identificar um contato que JÁ está na própria caixa (mesmo telefone, outro source_id) não é recusado
st, = publico(:post, raiz, { phone_number: c_salto.phone_number, source_id: 'outro-source-id-do-salto' })
controle('API pública: re-identificar contato que JÁ está na própria caixa (mesmo telefone, source_id novo) segue 200', st == 200, st)
st, = publico(:patch, "#{raiz}/#{source_novo}", { name: 'Paciente Novo Renomeado (teste)' })
controle('API pública: atualizar o PRÓPRIO contato (só o nome) segue funcionando (200)', st == 200 && Contact.where(name: 'Paciente Novo Renomeado (teste)').exists?, st)
quantos = Contact.where(account_id: conta.id).count
st, = publico(:patch, "#{raiz}/#{source_novo}", { phone_number: '+5515999000040' })
protege('API pública: atualizar o próprio contato com o telefone de um paciente existente (mesclagem) é recusado (422)', st == 422, st)
protege('...e o alvo não ganhou a caixa de Salto nem o contato novo foi mesclado/apagado', !ContactInbox.where(contact_id: c_alvo.id, inbox_id: salto.id).exists? && Contact.where(account_id: conta.id).count == quantos, "#{Contact.where(account_id: conta.id).count} de #{quantos}")
st, = pedir(ag_salto, :get, "/contacts/#{c_alvo.id}")
protege('...e por id o alvo continua 404', st == 404, st)
# a conta FORA da lista não é afetada: a API pública faz o que o Chatwoot de fábrica faz
ident_b = caixa_b.channel.identifier
st, = publico(:post, "/public/api/v1/inboxes/#{ident_b}/contacts", { phone_number: '+5511999000031' })
controle('conta fora da lista: a API pública segue como o Chatwoot de fábrica (liga contato existente, 200)', st == 200, st)

# ── 7. o ambiente tem os ganchos que dizemos ──
if COM_CONSERTO
  s = DoutorDigital::ContatosPorCaixa.status
  controle('o initializer aplicou os 9 ganchos', s[:aplicado].size == 9, s.inspect)
  [['-1', 10], ['0', 0], ['abc', 10], ['7', 7]].each do |valor, esperado|
    ENV['CHATWOOT_CONTATOS_ORFAO_MINUTOS'] = valor
    controle("CHATWOOT_CONTATOS_ORFAO_MINUTOS=#{valor} vira #{esperado} min", DoutorDigital::ContatosPorCaixa.orfao_minutos == esperado, DoutorDigital::ContatosPorCaixa.orfao_minutos)
  end
  ENV.delete('CHATWOOT_CONTATOS_ORFAO_MINUTOS')
  ENV['CHATWOOT_UNIDADE_CAIXAS'] = 'Parauapebas:2,3,7;salto:5;torto:x;:9'
  controle('mapa de unidades: lê vários, minúsculo, e o torto cai fora', DoutorDigital::ContatosPorCaixa.mapa_unidades == { 'parauapebas' => [2, 3, 7], 'salto' => [5] }, DoutorDigital::ContatosPorCaixa.mapa_unidades.inspect)
  ENV.delete('CHATWOOT_UNIDADE_CAIXAS')
  [[nil, [1]], ['', [1]], ['x,;', [1]], ['1, 2', [1, 2]], ['4', [4]]].each do |valor, esperado|
    valor.nil? ? ENV.delete('CHATWOOT_CONTATOS_CONTAS') : ENV['CHATWOOT_CONTATOS_CONTAS'] = valor
    controle("CHATWOOT_CONTATOS_CONTAS=#{valor.inspect} vira #{esperado}", DoutorDigital::ContatosPorCaixa.contas_protegidas == esperado, DoutorDigital::ContatosPorCaixa.contas_protegidas.inspect)
  end
  ENV.delete('CHATWOOT_CONTATOS_CONTAS')
  puts "STATUS #{s.inspect}"
else
  controle('sem o initializer, o módulo nem existe (o teste está mesmo medindo o Chatwoot de fábrica)', !defined?(DoutorDigital::ContatosPorCaixa))
end

puts
if COM_CONSERTO
  puts($falhas.empty? ? "TUDO PASSOU (#{$total} conferências)" : "HOUVE FALHA: #{$falhas.size} de #{$total}: #{$falhas.join(' | ')}")
  exit($falhas.empty? ? 0 : 1)
else
  puts "DEFEITO #{$vazamentos.size >= 5 && $falhas.empty? ? 'REPRODUZIDO' : 'NÃO REPRODUZIDO'}: #{$vazamentos.size} pontos vazam no Chatwoot de fábrica (controles com falha: #{$falhas.size})"
  exit($vazamentos.size >= 5 && $falhas.empty? ? 0 : 1)
end
