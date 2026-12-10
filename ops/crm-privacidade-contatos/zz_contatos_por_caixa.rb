# frozen_string_literal: true

# PRIVACIDADE DO ATENDE (Chatwoot 4.19.1-ce, conta com várias unidades/caixas): o agente (papel `agent`, não administrador) só enxerga CONTATOS que
# tenham conversa numa caixa da qual ele é membro. Sem isto, o Chatwoot filtra conversa e mensagem por caixa, mas CONTATO é por conta: a busca global,
# /contacts, o autocompletar de «nova conversa» e o filtro devolvem os pacientes de todas as unidades (nome, telefone, e-mail).
#
# Onde o Chatwoot 4.19.1 ignora a caixa (arquivo:linha na imagem v4.19.1-ce):
#   app/services/search_service.rb:166                 filter_contacts          -> current_account.contacts (conversa/mensagem já usam accessable_inbox_ids)
#   app/controllers/api/v1/accounts/contacts_controller.rb:  index/active/search/filter -> fetch_contacts(_with_has_more); show/update/avatar/... -> fetch_contact
#   app/services/contacts/filter_service.rb            base_relation            -> a CONTAGEM do filtro vinha de todos os contatos
#   app/controllers/api/v1/accounts/contacts/base_controller.rb  ensure_contact -> notas, etiquetas, anexos, conversas do contato por id
#   app/controllers/api/v1/accounts/actions/contact_merges_controller.rb  contacts -> mesclar dois contatos quaisquer da conta
#   app/controllers/api/v1/accounts/conversations_controller.rb  contact       -> abrir conversa para qualquer contact_id da conta
#   app/controllers/api/v1/accounts/companies/contacts_controller.rb  fetch_contacts/create/destroy -> lista/busca de contatos de uma empresa e juntar contato a empresa
#   app/controllers/api/v1/accounts/bulk_actions_controller.rb  contact_params -> etiquetar/desetiquetar contatos em lote por id
#   app/policies/contact_policy.rb                     show?/update?/search?... -> `true` para todo mundo (a política não sabe de caixa)
#
# Como entra: arquivo montado em /app/config/initializers/zz_contatos_por_caixa.rb (somente leitura) nos serviços chatwoot_rails (o sidekiq não precisa:
# job não tem usuário logado e não é filtrado). Sem imagem nova. LEIA ops/crm-privacidade-contatos/README.md antes de aplicar.
#
# Chave: CHATWOOT_CONTATOS_POR_CAIXA (padrão LIGADO; `0`, `false`, `off` ou `nao` desligam e o Chatwoot volta a ser o de fábrica).
#        CHATWOOT_CONTATOS_ORFAO_MINUTOS (padrão 10; número inteiro; `0` desliga a janela; texto torto ou negativo volta a 10): contato recém-criado, SEM conversa e SEM caixa
#        (contact_inbox), pode ser aberto por id (o «novo contato» e o «nova conversa» criam o contato antes da conversa). Nunca aparece em lista nem na
#        busca, só por id (abrir/editar), nunca para mesclar, e só nesses minutos. Contato criado já com uma caixa (contact_inbox) é da unidade dessa caixa.
#
# Visível = o contato tem conversa numa caixa do agente OU está ligado (contact_inbox) a uma caixa dele OU (decisão do João, 10/12: «só a unidade dona
# vê») tem o atributo `unidade` de uma unidade que o agente atende. O Chatwoot não sabe qual caixa é de qual unidade: o mapa vem da env
#        CHATWOOT_UNIDADE_CAIXAS=parauapebas:2,3,7,8,10   (várias unidades separadas por `;`: `parauapebas:2,3;salto:5`)
# Sem o mapa, o atributo `unidade` não abre nada. A regra é POR CONTATO, não por conversa: paciente que conversou com duas unidades aparece para as duas.
#        CHATWOOT_CONTATOS_CONTAS=1   (padrão `1`; ids de conta separados por vírgula): a regra SÓ vale nessas contas. Conta fora da lista segue como o
#        Chatwoot de fábrica (conta de uma clínica só não tem outra unidade para vazar, e muitas nem têm caixa: o atendente veria 0 contatos). Lista
#        vazia ou torta volta ao padrão `1`. ATENÇÃO: conta que NÃO está na lista fica livre (como o Chatwoot de fábrica): o `--conferir` avisa conta
#        com 2 ou mais caixas fora da lista.
#
# API PÚBLICA DE CLIENTE (public/api/v1/inboxes/<identificador>/contacts), sem login: o identificador da caixa API é entregue a qualquer atendente da
# caixa (`_inbox.json.jbuilder`), e `ContactInboxWithContactBuilder` / `ContactIdentifyAction` ACHAM o contato existente pelo telefone/e-mail/identificador
# e o LIGAM à caixa (contact_inbox). Isso fazia o contato de outra unidade passar a ser «da caixa» do atendente. Nas contas protegidas, `create` e
# `update` da API pública devolvem 422 quando o pedido casaria com um contato JÁ EXISTENTE que não é desta caixa (criar contato novo, reenviar o mesmo
# source_id e re-identificar um contato que já está na própria caixa seguem como são). Limite: o 422 (contato existe) × 200 (não existe) é um oráculo de
# existência para quem lê o identificador; só HMAC obrigatório fecha.
# (`hmac_token` só aparece para administrador; com `hmac_mandatory` ligado o atendente não consegue assinar o pedido.)
#
# Quem NÃO é limitado: administrador da conta, token de bot, job/webhook (sem Current.user). Falha fechada quanto ao PAPEL: papel que não é
# `administrator` (inclusive vazio, ou sem registro na conta) é tratado como agente. Se os ganchos não puderem ser aplicados (versão nova do Chatwoot),
# o Chatwoot sobe igual, SEM a proteção, e grita no log (`NÃO APLICADO`): derrubar o CRM inteiro seria pior.

module DoutorDigital
  module ContatosPorCaixa
    VERSAO_TESTADA = '4.19.1'
    DESLIGADO = %w[0 false off nao não no].freeze

    module_function

    def ligado?
      !DESLIGADO.include?(ENV.fetch('CHATWOOT_CONTATOS_POR_CAIXA', '1').to_s.strip.downcase)
    end

    # Inteiro em minutos; texto que não é número ou negativo vira 10; só o zero desliga a janela.
    def orfao_minutos
      n = Integer(ENV.fetch('CHATWOOT_CONTATOS_ORFAO_MINUTOS', '10').to_s.strip, exception: false)
      (n.nil? || n.negative?) ? 10 : n
    end

    # CHATWOOT_UNIDADE_CAIXAS=parauapebas:2,3,7;salto:5 -> { 'parauapebas' => [2, 3, 7], 'salto' => [5] }. Entrada torta é ignorada (nada abre).
    def mapa_unidades
      ENV.fetch('CHATWOOT_UNIDADE_CAIXAS', '').to_s.split(';').each_with_object({}) do |par, mapa|
        nome, ids = par.split(':', 2).map { |x| x.to_s.strip }
        next if nome.to_s.empty? || ids.to_s.empty?

        lista = ids.split(',').map(&:strip)
        next unless lista.all? { |i| i.match?(/\A\d+\z/) }

        mapa[nome.downcase] = ((mapa[nome.downcase] || []) + lista.map(&:to_i)).uniq
      end
    end

    # Caixas (ids) de que o usuário é membro nesta conta: resolvidas AQUI e mandadas como lista literal, para o planejador do Postgres estimar certo
    # (subconsulta correlacionada larga dava custo de 579 mil, acima do limite do JIT: a contagem de /contacts foi de 2,6 ms para 228-635 ms).
    def caixas_do_usuario(user, account)
      InboxMember.joins(:inbox).where(user_id: user.id, inboxes: { account_id: account.id }).pluck(:inbox_id)
    end

    # Unidades (nomes, minúsculos) que o usuário atende: as do mapa com alguma caixa em comum com as dele.
    def unidades_do_usuario(caixas)
      mapa_unidades.select { |_nome, ids| (ids & caixas).any? }.keys
    end

    # Contas (ids) em que a regra vale. Lista vazia ou torta volta ao padrão `1` (nunca «nenhuma» por engano).
    def contas_protegidas
      ids = ENV.fetch('CHATWOOT_CONTATOS_CONTAS', '1').to_s.split(',').map(&:strip).select { |x| x.match?(/\A\d+\z/) }.map(&:to_i).uniq
      ids.empty? ? [1] : ids
    end

    def conta_protegida?(conta)
      id = conta.respond_to?(:id) ? conta.id : conta.to_i
      contas_protegidas.include?(id)
    end

    # Só o usuário (User) que não é administrador da conta, e só numa conta protegida, é limitado.
    def restrito?(user, account)
      return false unless ligado?
      return false unless user.is_a?(User) && account
      return false unless conta_protegida?(account)

      conta_usuario = Current.account_user if Current.account_user&.user_id == user.id && Current.account_user&.account_id == account.id
      conta_usuario ||= AccountUser.find_by(account_id: account.id, user_id: user.id)
      !(conta_usuario&.administrator?)
    end

    # Restringe uma relação de Contact (a tabela tem de ser `contacts`, sem apelido). `orfaos: true` só para busca por id.
    # SQL pensado para o planejador: listas literais de caixas e `IN (subconsulta)` não correlacionada (o Postgres resolve uma vez, em hash).
    def visiveis(escopo, user, account, orfaos: false)
      return escopo unless restrito?(user, account)

      caixas = caixas_do_usuario(user, account)
      unidades = unidades_do_usuario(caixas)
      binds = { conta: account.id, caixas: caixas.presence || [0], unidades: unidades.presence || [''] }
      partes = [
        'contacts.id IN (SELECT dd_cv.contact_id FROM conversations dd_cv WHERE dd_cv.account_id = :conta AND dd_cv.inbox_id IN (:caixas))',
        'contacts.id IN (SELECT dd_ci.contact_id FROM contact_inboxes dd_ci WHERE dd_ci.inbox_id IN (:caixas))'
      ]
      # «só a unidade dona vê»: o atributo `unidade` do contato (importação do Kommo) abre para quem atende alguma caixa daquela unidade
      partes << "lower(contacts.custom_attributes ->> 'unidade') IN (:unidades)" if unidades.any?
      if orfaos && orfao_minutos.positive?
        # recém-criado e sem NADA (nem conversa nem caixa): quem criou ainda vai ligar a uma caixa. Com contact_inbox é da unidade dessa caixa.
        partes << 'contacts.created_at >= :desde AND NOT EXISTS (SELECT 1 FROM conversations dd_c2 WHERE dd_c2.contact_id = contacts.id) ' \
                  'AND NOT EXISTS (SELECT 1 FROM contact_inboxes dd_c3 WHERE dd_c3.contact_id = contacts.id)'
        binds[:desde] = orfao_minutos.minutes.ago
        partes[-1] = "(#{partes[-1]})"
      end
      escopo.where("(#{partes.join(' OR ')})", binds)
    end

    # Para rotas por id: o contato que o agente não pode ver «não existe» (404, igual a um id inexistente).
    def exigir_visivel!(contato, user, account)
      return contato if contato.nil? || !restrito?(user, account)
      return contato if visiveis(Contact.where(id: contato.id), user, account, orfaos: true).exists?

      raise ActiveRecord::RecordNotFound, "Couldn't find Contact with 'id'=#{contato.id}"
    end

    # O pedido da API pública casaria com um contato que JÁ EXISTE na conta (mesma busca de ContactInboxWithContactBuilder e ContactIdentifyAction:
    # identificador, e-mail, telefone)? `ignorar_id`: o próprio contato do pedido (no `update`, igual a si mesmo não é mesclagem).
    # `caixa`: contato que já está ligado a ESTA caixa não conta (re-identificar o próprio contato não leva nada para outra unidade).
    def contato_existente?(conta, params, ignorar_id: nil, caixa: nil)
      achados = []
      achados << conta.contacts.find_by(identifier: params[:identifier].to_s) if params[:identifier].present?
      achados << conta.contacts.from_email(params[:email].to_s) if params[:email].present?
      achados << conta.contacts.find_by(phone_number: params[:phone_number].to_s) if params[:phone_number].present?
      achados.compact.any? { |c| c.id != ignorar_id && !(caixa && caixa.contact_inboxes.exists?(contact_id: c.id)) }
    end

    def status
      {
        ligado: ligado?, orfao_minutos: orfao_minutos, unidades: mapa_unidades, contas: contas_protegidas, chatwoot: Chatwoot.config[:version], testado_em: VERSAO_TESTADA,
        aplicado: Array(@aplicado).sort
      }
    end

    def registrar(nome)
      @aplicado = (@aplicado || []) | [nome]
    end

    # ── os ganchos (cada um só embrulha o método original e o troca por uma relação mais estreita) ──
    module BuscaGlobal
      private

      def filter_contacts
        DoutorDigital::ContatosPorCaixa.visiveis(super, current_user, current_account)
      end
    end

    module FiltroDeContatos
      def base_relation
        DoutorDigital::ContatosPorCaixa.visiveis(super, @user, @account)
      end
    end

    module ListaDeContatos
      private

      def fetch_contacts(contacts)
        super(DoutorDigital::ContatosPorCaixa.visiveis(contacts, Current.user, Current.account))
      end

      def fetch_contacts_with_has_more(contacts)
        super(DoutorDigital::ContatosPorCaixa.visiveis(contacts, Current.user, Current.account))
      end

      def fetch_contact
        super
        DoutorDigital::ContatosPorCaixa.exigir_visivel!(@contact, Current.user, Current.account)
      end
    end

    module ContatoDaRota
      private

      def ensure_contact
        super
        DoutorDigital::ContatosPorCaixa.exigir_visivel!(@contact, Current.user, Current.account)
      end
    end

    module ContatoDaConversa
      private

      def contact
        super
        DoutorDigital::ContatosPorCaixa.exigir_visivel!(@contact, Current.user, Current.account)
      end
    end

    module MesclarContatos
      private

      def contacts
        DoutorDigital::ContatosPorCaixa.visiveis(super, Current.user, Current.account)
      end
    end

    module ContatosDaEmpresa
      def self.prepended(base)
        base.before_action :dd_exigir_contato_visivel, only: [:create, :destroy]
      end

      private

      def fetch_contacts(contacts)
        super(DoutorDigital::ContatosPorCaixa.visiveis(contacts, Current.user, Current.account))
      end

      # `create` acha o contato por `Current.account.contacts.find(params[:contact_id])` dentro do método: o gancho é um before_action
      def dd_exigir_contato_visivel
        contato = Current.account.contacts.find_by(id: params[:contact_id] || params[:id])
        DoutorDigital::ContatosPorCaixa.exigir_visivel!(contato, Current.user, Current.account)
      end
    end

    module AcoesEmLote
      private

      # etiquetar/desetiquetar contatos em lote por id: os ids que o agente não pode ver saem da lista (o lote segue com os que ele pode)
      def contact_params
        base = super
        return base unless DoutorDigital::ContatosPorCaixa.restrito?(Current.user, Current.account)

        ids = Array(base['ids'] || base[:ids]).map(&:to_i)
        visiveis = DoutorDigital::ContatosPorCaixa.visiveis(Contact.where(account_id: Current.account.id, id: ids), Current.user, Current.account).pluck(:id)
        base.to_h.with_indifferent_access.merge(ids: visiveis)
      end
    end

    # API pública de cliente (sem login): nas contas protegidas não deixa ligar/mesclar um contato JÁ EXISTENTE a uma caixa. Ver o cabeçalho.
    module ApiPublicaContatos
      def create
        caixa = @inbox_channel.inbox
        if DoutorDigital::ContatosPorCaixa.conta_protegida?(caixa.account_id) && dd_recusa_contato_existente?(caixa)
          return dd_recusa_api_publica(caixa)
        end

        super
      end

      def update
        caixa = @inbox_channel.inbox
        if DoutorDigital::ContatosPorCaixa.conta_protegida?(caixa.account_id) &&
           DoutorDigital::ContatosPorCaixa.contato_existente?(caixa.account, params, ignorar_id: @contact_inbox&.contact_id, caixa: caixa)
          return dd_recusa_api_publica(caixa)
        end

        super
      end

      private

      def dd_recusa_contato_existente?(caixa)
        # reenviar o MESMO source_id da caixa devolve o contact_inbox que já existe: não liga nada novo
        return false if params[:source_id].present? && caixa.contact_inboxes.exists?(source_id: params[:source_id].to_s)

        DoutorDigital::ContatosPorCaixa.contato_existente?(caixa.account, params, caixa: caixa)
      end

      def dd_recusa_api_publica(caixa)
        Rails.logger.warn("[contatos-por-caixa] API pública recusou ligar contato existente à caixa #{caixa.id} (conta #{caixa.account_id})")
        render json: { error: 'Contato já existe nesta conta: a API pública não liga contato existente a uma caixa.' }, status: :unprocessable_entity
      end
    end

    GANCHOS = [
      ['SearchService', BuscaGlobal],
      ['Contacts::FilterService', FiltroDeContatos],
      ['Api::V1::Accounts::ContactsController', ListaDeContatos],
      ['Api::V1::Accounts::Contacts::BaseController', ContatoDaRota],
      ['Api::V1::Accounts::ConversationsController', ContatoDaConversa],
      ['Api::V1::Accounts::Actions::ContactMergesController', MesclarContatos],
      ['Api::V1::Accounts::Companies::ContactsController', ContatosDaEmpresa],
      ['Api::V1::Accounts::BulkActionsController', AcoesEmLote],
      ['Public::Api::V1::Inboxes::ContactsController', ApiPublicaContatos]
    ].freeze

    def aplicar!
      return Rails.logger.warn('[contatos-por-caixa] DESLIGADO por CHATWOOT_CONTATOS_POR_CAIXA: o Chatwoot segue o de fábrica') unless ligado?

      Rails.logger.warn("[contatos-por-caixa] Chatwoot #{Chatwoot.config[:version]}, testado em #{VERSAO_TESTADA}") if Chatwoot.config[:version] != VERSAO_TESTADA
      # 1º confere TUDO (o método embrulhado tem de existir, privado ou não: se uma versão nova o renomear, o gancho viraria um método novo sem
      # efeito, em silêncio); 2º aplica. Nunca fica aplicado pela metade.
      alvos = GANCHOS.map do |nome, modulo|
        alvo = nome.constantize
        metodos = (modulo.private_instance_methods(false) + modulo.public_instance_methods(false)).reject { |m| m.to_s.start_with?('dd_') }
        faltam = alvo.ancestors.include?(modulo) ? [] : metodos.reject { |m| alvo.method_defined?(m) || alvo.private_method_defined?(m) }
        raise "#{nome} não tem #{faltam.join(', ')}" if faltam.any?

        [nome, alvo, modulo]
      end
      alvos.each do |nome, alvo, modulo|
        alvo.prepend(modulo) unless alvo.ancestors.include?(modulo)
        registrar(nome)
      end
      Rails.logger.warn("[contatos-por-caixa] LIGADO em #{GANCHOS.size} pontos (órfão por id: #{orfao_minutos} min)")
    rescue StandardError => e
      # não derruba o Chatwoot, mas FAZ BARULHO: sem os ganchos a busca volta a mostrar contatos de todas as unidades
      Rails.logger.error("[contatos-por-caixa] NÃO APLICADO (#{e.class}: #{e.message}). A privacidade dos contatos NÃO está ativa.")
      @aplicado = nil
    end
  end
end

Rails.application.config.to_prepare { DoutorDigital::ContatosPorCaixa.aplicar! }
