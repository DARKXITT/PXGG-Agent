# Migrações Supabase

O PXGG Agent usa a tabela `public.app_accounts` do site ModHub. A migração
`20261201000000_pxgg_agent_access.sql` garante:

- a coluna `can_access_pxgg_agent` (desligada por predefinição);
- RLS com leitura apenas da própria conta;
- a tabela de auditoria `pxgg_agent_audit`;
- a RPC `set_pxgg_agent_access`, que valida o administrador dentro da função
  e devolve JSON (`success` / `error`) ao painel do site.

## Estado atual

A migração **já foi aplicada** ao projeto
[`rsujhjupkhuinyzfdhoc`](https://supabase.com/dashboard/project/rsujhjupkhuinyzfdhoc).
O Diagnóstico da app confirma a RPC com uma chamada segura de argumentos nulos,
por isso não depende mais do OpenAPI em `/rest/v1/` — esse endpoint passou a
exigir uma secret key e devolvia 401 com a chave publishable.

## Como aplicar num ambiente novo

1. Abre o projeto no [dashboard Supabase](https://supabase.com/dashboard/project/rsujhjupkhuinyzfdhoc).
2. Vai a **SQL Editor**, cola o conteúdo da migração e executa.
3. Confirma em **Table Editor** que `app_accounts` tem `auth_user_id` e
   `can_access_pxgg_agent`.
4. Na app, abre **Definições → Diagnóstico** e corre os testes.

O build não aplica SQL automaticamente; a migração é idempotente e pode ser
reaplicada sem duplicar colunas, políticas ou funções.

> Se a tabela do site usar outra chave primária ou outro nome para a conta,
> revê o `create table` antes de executar. A migração não apaga dados.

## URLs de autenticação

O **Site URL** do projeto tem de ser o site público, não o servidor de
desenvolvimento:

- **Site URL:** `https://modhub-tan.vercel.app`
- **Redirect URLs:**
  - `https://modhub-tan.vercel.app/**`
  - `http://localhost:3000/**` (desenvolvimento)
  - `http://localhost:5173/**` (desenvolvimento)

Se o link de recuperação abrir `http://localhost:3000`, o Site URL está
errado ou o `redirectTo` não está na allowlist. O Supabase ignora o
`redirectTo` e usa o Site URL como fallback. Isto não se resolve no código da
app: corrige-se em **Authentication → URL Configuration** ou pela Management
API (`site_url` e `uri_allow_list`).

## Email de recuperação com a marca PXGG

O template pronto está em [`email-templates/recovery.html`](email-templates/recovery.html)
e usa `{{ .ConfirmationURL }}`, `{{ .Email }}` e `{{ .SiteURL }}`.

### Bloqueio atual: plano free + envio predefinido

O projeto está no plano free e usa o envio predefinido da Supabase. Neste
estado, a Management API recusa alterações ao email com HTTP 400
`entitlement_required`:

> Email template modification is not available for free tier projects using
> the default email provider.

Não é falta de permissão do token: o dashboard aplica a mesma restrição.
Assunto, corpo e nome do remetente só podem ser gravados depois de configurar
**SMTP próprio** ou fazer upgrade de plano.

Além disso, o envio predefinido só entrega a endereços que pertencem à equipa
do projeto e tem um limite muito baixo (atualmente 2 mensagens por hora). Para
utilizadores reais, o SMTP próprio é obrigatório de qualquer forma.

### Como desbloquear

1. **Authentication → Emails → SMTP Settings** no dashboard.
2. Preenche host, porta, utilizador, palavra-passe e o email remetente do
   domínio (por exemplo, `noreply@pxgg.pt`).
3. Define o nome do remetente como `PXGG` e guarda.
4. Aplica o template pela API ou pelo dashboard:
   **Authentication → Emails → Templates → Reset password**.

Para aplicar pela API, sem copiar HTML à mão:

```powershell
# Cria um token em https://supabase.com/dashboard/account/tokens
# Scope: Project settings → Read and write
$env:SUPABASE_ACCESS_TOKEN="sbp_..."
npm.cmd run auth:email -- --dry-run
npm.cmd run auth:email
```

O script atualiza o assunto e o corpo do email **Reset password** e tenta
definir o nome do remetente para `PXGG`. O token não é guardado no projeto.
Se a API recusar por entitlement, o script explica o bloqueio e não altera
nada.

### Endereço do remetente

Só é possível mudar de `noreply@mail.app.supabase.io` para algo como
`PXGG <noreply@pxgg.pt>` com **SMTP próprio** e um domínio verificado. Sem
SMTP, o endereço da Supabase não desaparece.
