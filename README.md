<<<<<<< HEAD
# PXGG Agent

Aplicação desktop de agente de código, construída sobre o motor do **OpenCode** (v4.3) — a mesma base do GambiarraInfinite. Interface própria em React, seletor de modelos por provedor e streaming de sessões tool-calling direto contra o servidor OpenCode local.

## O que faz

- **Chat com agente real** — lê, escreve, roda comandos no diretório escolhido.
- **Mesmos modelos** do ecossistema OpenCode: `opencode` (free), `beaverai`, `pollinations`.
- **Seletor de modelos** agrupado por provedor, com busca.
- **Variantes de raciocínio** (low/high/max…) por modelo.
- **Sessões** por projeto/diretório, com histórico persistido no motor.
- **Servidores MCP** — Roblox Studio e outros servidores locais ou remotos, numa loja com categorias.
- **Streaming** em tempo real (texto, raciocínio, ferramentas) via SSE.
- **Estúdio de imagens separado** — zona própria, com modelos de imagem (Grok Imagine 2.0 por padrão), proporção, resolução (1K/2K) e quantidade.
- **Reaproveita** um servidor OpenCode já em execução; se não houver, sobe o seu.

## Estúdio de imagens

A aba **Estúdio de imagens** é independente do agente de texto:

- não exige diretório de projeto;
- usa o catálogo `src/renderer/src/config.ts` (`IMAGE_MODELS`), com **Grok Imagine 2.0** (`grok-imagine-image-2.0`) como padrão;
- permite proporção, resolução e 1, 2 ou 4 imagens por pedido;
- mostra as imagens geradas no chat com botão de download;
- gera a partir do texto (imagens de referência ainda não são enviadas ao provedor).

O motor OpenCode local não expõe rota de geração de imagem (a rota experimental responde 404), então o estúdio fala com a API clássica do **Pollinations** (`image.pollinations.ai`). Ela é gratuita e sem chave, mas limita **1 imagem a cada 45 segundos por IP**; pedidos com quantidade maior podem voltar parciais, com um aviso na interface. Se a API estiver sobrecarregada (HTTP 503), o app tenta de novo automaticamente antes de mostrar o erro.

> **Grok Imagine 2.0:** hoje o plano gratuito do Pollinations atende o alias com o backend **Sana** (o cabeçalho `x-model-used` confirma). O Grok Imagine real fica na rota paga `gen.pollinations.ai`; para usá-lo, defina a variável de ambiente `POLLINATIONS_API_KEY` (chave `sk_*`) antes de abrir o app. Com a chave, o estúdio troca de rota automaticamente; sem ela, continua gerando no plano gratuito.

Para trocar o modelo de imagem, edite `IMAGE_MODELS` e o padrão `IMAGE_MODEL` em `src/renderer/src/config.ts`; o processo main valida os ids em `POLLINATION_MODELS` (`src/main/index.ts`).

## Imagens no chat

Os provedores personalizados guardam os modelos que aceitam imagens (visão) por modelo, além do contexto e da saída máxima. O seletor de modelos mostra o selo **visão** e permite filtrar; ao enviar imagens para um modelo só de texto, o compositor bloqueia o envio em vez de trocar de modelo. **Testar ligação** consulta `GET /models`, permite importar os ids encontrados e nunca guarda a chave usada no teste. A chave existente pode ser mostrada ou removida sem apagar o provedor.

O compositor aceita imagens (colar ou anexar). Quando há uma imagem nova, o Agent verifica apenas se o modelo escolhido declara aceitar imagem; se não declarar, bloqueia o envio e pede para escolher um modelo com visão. **O modelo escolhido nunca é trocado automaticamente**, nem por causa de imagens antigas no histórico: uma conversa que já tem imagens continua a aceitar mensagens de texto no modelo atual.

Para os modelos de texto, o processo main instala no motor o plugin `pxgg-text-image-guard.js` (`src/main/pxggPlugin.ts`). Antes de cada pedido, ele substitui apenas as partes de imagem antigas por uma nota textual; o histórico guardado, os anexos recentes e o modelo escolhido não são alterados. Assim, uma conversa com imagens antigas deixa de rebentar com o erro "este modelo só aceita texto".

## Contexto e compactação

Quando a janela de contexto chega ou passa dos **80%**, a app compacta automaticamente, uma vez por sessão. A compactação acontece sempre **na conversa aberta**, com o modelo atual; nunca cria, importa ou muda para uma conversa de continuação. Se a compactação falhar por limite gratuito, excesso de pedidos (`429`), indisponibilidade ou modelo retirado (por exemplo, `beam-free`), a app tenta até quatro modelos free do mesmo fornecedor com contexto suficiente, sempre na mesma sessão. No fim restaura o modelo escolhido; se o modelo original já não existir, corrige a seleção para um modelo atual em vez de o usar. Falhas não entram em ciclo: a tentativa automática só repete quando a utilização volta a descer e a subir outra vez. O botão **Compactar** continua disponível para uma tentativa manual e o histórico fica sempre preservado na mesma conversa.

## Servidores MCP

Em **Servidores MCP** (barra lateral, paleta de comandos ou no rodapé do painel) ligas ferramentas externas ao agente pelo protocolo MCP. A app guarda os servidores em `mcp.json` e escreve-os em `mcp.servers` do `opencode.json` do motor, que os liga sem reiniciar; servidores já configurados por outro cliente são preservados.

- **Loja** — categorias prontas. **Criar jogos** traz o *Roblox Studio* (`@chrrxs/robloxstudio-mcp`, com instalação automática do plugin do Studio) e a versão só de leitura (`robloxstudio-mcp-inspector`, não uses as duas ao mesmo tempo). Requer Node.js e o Roblox Studio; depois de ligar, reinicia o Studio e confirma que o plugin mostra **Connected**.
- **Os meus servidores** — liga e desliga cada servidor, vê o estado (`Ligado`, `A ligar`, `Falhou`, `Desligado`) e o erro dado pelo motor, edita ou remove.
- **Outros servidores** — qualquer MCP funciona: local (stdio) com `npx -y pacote@latest` e variáveis de ambiente `CHAVE=valor`, ou remoto (HTTP) com URL e headers, por exemplo `Authorization=Bearer …`. Os da Loja estão em *Utilidades* (ficheiros, memória, GitHub, Brave, Playwright, Context7), mas podes adicionar qualquer outro à mão.


## Permissões de ferramentas

O motor pode pedir autorização antes de ferramentas sensíveis. A política é configurável em **Definições → Permissões**:

- **Leitura automática** (predefinição) — autoriza apenas leitura, pesquisa, listagem e fetch; escrita, shell, edição e remoção pedem confirmação.
- **Perguntar sempre** — mostra o pedido para todas as ferramentas, com **Permitir uma vez**, **Sempre** ou **Recusar**.
- **Automático** — autoriza tudo sem interromper o turno; é opt-in e deve ser usado com cuidado.

O processo main aplica a política antes de encaminhar o evento para a interface, por isso não há respostas duplicadas nem prompts para pedidos já autorizados. Ao abrir uma sessão, os pedidos pendentes são recuperados e resolvidos pela mesma política. Sem esta resposta, o turno ficava indefinidamente em "Pensando".

Se o fornecedor recusar uma imagem mesmo com um modelo que anuncia visão, o Agent mostra uma mensagem clara em vez do erro cru. A disponibilidade de visão depende do provedor; no plano gratuito do `opencode`, o catálogo pode anunciar `image` e o upstream recusar. Nesse caso é preciso configurar uma chave de um provedor com visão (por exemplo, `beaverai`) ou remover a imagem. O histórico de imagens fica no motor OpenCode, não no renderer.

## Acesso e licenciamento

O app só abre depois de validar a conta do site **ModHub** ([modhub-tan.vercel.app](https://modhub-tan.vercel.app/)) no Supabase (`https://rsujhjupkhuinyzfdhoc.supabase.co`):

1. o utilizador entra com email e palavra-passe (a mesma conta do site);
2. o app consulta `app_accounts` pelo `auth_user_id`;
3. o acesso só é liberado quando **`authorized === true`** e **`can_access_pxgg_agent === true`**;
4. sem linha, sem `authorized` ou sem `can_access_pxgg_agent`, o app mostra o motivo e não inicia o motor nem carrega projetos/sessões;
5. o perfil do Agent usa a mesma linha de `app_accounts` do site: nome de exibição, `@username`, avatar e função são sincronizados no arranque, ao focar a janela e na revalidação periódica.

O administrador do site controla a permissão pela página de utilizadores, que chama a RPC `set_pxgg_agent_access({ p_auth_user_id, p_allowed })`. O app não precisa de `service_role`: usa apenas a chave pública `anon`, e todas as consultas correm com o JWT do utilizador (RLS). A migração que garante a coluna, a política de leitura, a auditoria e a RPC está em [`supabase/migrations/20261201000000_pxgg_agent_access.sql`](supabase/migrations/20261201000000_pxgg_agent_access.sql), já aplicada a este projeto; o README em [`supabase/`](supabase/README.md) explica como a reaplicar num ambiente novo.

A sessão é renovada ao abrir, ao focar a janela e a cada minuto. O refresh token é guardado cifrado com `safeStorage` (DPAPI no Windows); a palavra-passe nunca é persistida. Logout ou revogação a meio da sessão fecha o app para o ecrã de login e abafa as conversas abertas em todas as janelas.

O ecrã de login permite pedir a recuperação da palavra-passe sem sair do app: o utilizador indica o email, o Supabase envia o link do ModHub e a nova palavra-passe é definida na página de recuperação do site. A resposta é sempre genérica para não revelar se o email existe.

Para produção é necessário configurar SMTP próprio (ver [`supabase/README.md`](supabase/README.md)): o envio predefinido da Supabase só entrega a endereços da equipa do projeto e tem um limite de 2 mensagens por hora.

Para apontar para outro projeto Supabase, defina `PXGG_SUPABASE_URL` e `PXGG_SUPABASE_ANON_KEY` antes de abrir o app.

## Definições, diagnóstico e atualizações

O botão de engrenagem na barra de título (ou **Ctrl+,**) abre as definições, guardadas em `settings.json` na pasta de dados do utilizador:

- política de permissões;
- notificação nativa quando um turno termina em segundo plano;
- fechar a janela para a bandeja do sistema em vez de terminar a app (ligado por predefinição);
- modelo predefinido para conversas novas;
- **Procurar atualizações automaticamente** (ligado por predefinição) — consulta os GitHub Releases do repositório ao abrir e de 6 em 6 horas;
- URL de um feed `generic` alternativo do electron-updater. Sem feed próprio, a app usa o release mais recente de [`DARKXITT/PXGG-Agent`](https://github.com/DARKXITT/PXGG-Agent/releases).

Com **Fechar para a bandeja** ligado, o × esconde a janela e mantém o motor e as conversas ativos; o ícone do PXGG Agent na bandeja permite reabrir, criar outra janela ou sair por completo. Ao desligar esta opção, o × termina a app como antes.

**Diagnóstico** (na mesma janela ou na paleta de comandos) testa Supabase/auth, tabela `app_accounts`, RPC, motor, catálogo de modelos, API de sessões, ficheiro de definições e atualizações. Os detalhes não incluem chaves, tokens ou palavras-passes.

O motor mostra a versão em `motor v…` na barra de título; a versão da app aparece no rodapé das definições e no diagnóstico.

O diagnóstico inclui o estado do processo do motor (`PID`, reinícios automáticos e último código de saída), o estado dos registos e um botão **Reiniciar motor**. **Exportar diagnóstico** grava um relatório Markdown com as verificações e o fim dos registos `pxgg-app.log`, `pxgg-engine.log` e `pxgg-plugin.log`; **Ver registos** abre a pasta temporária. Os registos rodam para `.1` ao passar 1 MB.

### Compactação e continuação automática

Aos 80% da janela de contexto, a conversa é compactada em segundo plano. Se o fornecedor bloquear a resposta porque o contexto já não caberia, o Agent faz uma pausa controlada, compacta o histórico e volta a enviar sozinho o resto do trabalho, sem ser preciso pedir "continua". A retomada usa uma mensagem escondida (não aparece como mensagem do utilizador) e preserva a tarefa original, a resposta parcial e as ferramentas em andamento. Há no máximo duas tentativas consecutivas para evitar ciclos; uma nova mensagem tua reinicia esse contador.

### Recuperação do motor

Se o processo do motor sair inesperadamente, o Agent limpa o handle morto e tenta **um** reinício automático após 1,5 s. O contador volta a zero depois de 30 s estáveis. Se o motor for externo (Gambiarra/OpenCode já em execução), o Agent não o mata; **Reiniciar motor** só reinicia processos geridos pelo próprio Agent.

### Atualizações e assinatura

As versões são publicadas como **GitHub Releases** do repositório `DARKXITT/PXGG-Agent` (ver abaixo). A verificação lê a API do GitHub para saber a versão exata e usa o feed `generic` do mesmo release (`latest.yml`) para transferir; o feed tem de usar **HTTPS** e não pode incluir credenciais no URL. A app mostra o progresso da transferência e, quando termina, oferece **Reiniciar e instalar**. Em modo de desenvolvimento a atualização fica desativada.

A verificação automática não interrompe o trabalho: só aparece um aviso quando existe uma versão mais recente, e nada é transferido nem instalado sem um clique. Podes desligá-la em **Definições → Atualizações**.

Para publicar uma versão nova:

```bash
npm version patch                     # atualiza package.json e package-lock.json
$env:GH_TOKEN = 'github_pat_…'        # token com acesso ao repositório
$env:ELECTRON_RUN_AS_NODE = $null     # o electron-builder falha com esta variável herdada
npm run dist -- --publish always      # build + release no GitHub (DARKXITT/PXGG-Agent)
```

O `electron-builder` cria o release `v1.0.5` com o instalador, o portátil, o `latest.yml` e o `.blockmap` — é esse feed que a app lê. Sem `GH_TOKEN`, `npm run dist` gera os executáveis em `release/` e não publica nada.

Existe também um workflow para GitHub Actions em [`.github/workflows/release.yml`](.github/workflows/release.yml), que compila e publica ao empurrar uma tag `v*`. Para o usar, o repositório tem de ter o workflow no `main` — o GitHub só aceita ficheiros de workflow de tokens com o escopo **Workflow**.

A assinatura de código não pode ser gerada pelo repositório sem um certificado Windows. Para assinar o instalador e o executável, define antes do `npm run dist`:

- `CSC_LINK` — caminho para o `.pfx` ou URL do certificado;
- `CSC_KEY_PASSWORD` — palavra-passe do certificado.

O `electron-builder` aplica a assinatura automaticamente quando estas variáveis existem. Sem certificado, o instalador continua a ser gerado, mas o Windows pode mostrar o aviso SmartScreen; não inventes nem confirmes uma assinatura que não existe.

## Sessões e pesquisa

A barra lateral permite pesquisar por título ou id, fixar conversas no topo e arquivar conversas (guardado localmente em `localStorage`). A primeira mensagem de uma conversa vazia ou ainda chamada "Nova sessão" gera automaticamente um título curto; títulos escolhidos pelo utilizador nunca são substituídos.

## Testes

```bash
npm.cmd test # 128 asserções: definições, provedores, MCP, imagens, compactação, autoJb, movimento reduzido e segredos
npm.cmd typecheck   # main, preload e renderer
```

## Arquitetura

```
src/
  main/      processo Electron: lifecycle do servidor OpenCode + IPC
    server.ts   descoberta do serviço, spawn, auth Basic, client HTTP, stream SSE
    auth.ts     login/refresh Supabase, consulta app_accounts, safeStorage
    settings.ts  definições persistentes e política de permissões
    diagnostics.ts / updates.ts / notifications.ts
    index.ts    janela, handlers IPC, encaminhamento de eventos
  preload/   bridge seguro (window.oc)
  shared/    tipos partilhados entre main, preload e renderer
    auth.ts     contratos de autenticação e URL do site
  renderer/  UI React (Vite)
    AuthGate.tsx     login, validação, ecrãs de acesso negado e contexto da conta
    auth.css         estilos do gate e bloco de conta
    config.ts        catálogo do estúdio de imagens e constantes
    image-studio.css modos, anexos e layout do estúdio
```

O processo main encontra o binário do motor (`opencode-cli.exe`) nesta ordem:
1. `OC_CLI_PATH`
2. `resources/opencode-cli.exe` (copiado do Gambiarra/OpenCode)
3. instalação do GambiarraCode

Depois procura um serviço rodando lendo `service-local.json` (XDG state) e valida com `/api/info`. Autenticação: `Basic base64("opencode:<password>")`.

O processo do motor arranca com `LARPCODE_RICH_PRESENCE=0`, para o Agent não publicar atividade do projeto na conta Discord do utilizador.

O Agent publica a sua própria presença através da aplicação oficial **PXGG Agent** (`1577054105988235356`), registada no Portal do Desenvolvedor do Discord. O cartão mostra o nome/ícone oficiais, `Dono: SIZZE · @.sizzehl_`, o projeto ou sessão ativos, o tempo decorrido e um botão para o PXGG Hub. A implementação vive em `src/main/presence.ts`; o renderer envia o projeto/sessão por `presence:update`. A presença do motor Gambiarra continua desativada para não duplicar o cartão.

## Uso

```bash
npm install
npm run setup-cli     # copia o opencode-cli.exe para ./resources
npm run dev           # abre em modo dev
```

Build de produção:

```bash
npm run build
npm run dist          # gera instalador NSIS em ./release
```

## Requisitos

- Node 18+
- Motor OpenCode/Gambiarra instalado (o `setup-cli` copia o binário).

## Endpoints usados

| Rota | Uso |
|---|---|
| `GET /api/info` | health / versão |
| `GET /api/model` | catálogo de modelos |
| `GET /api/provider` | provedores |
| `GET /api/agent` | agentes |
| `GET /api/project` | projetos/diretórios |
| `GET/POST /api/session` | listar / criar sessão |
| `GET /api/session/:id/message` | histórico |
| `POST /api/session/:id/prompt` | enviar mensagem |
| `POST /api/session/:id/model` `/agent` | trocar modelo/agente |
| `POST /api/session/:id/interrupt` | parar |
| `GET /api/event` | stream SSE |

Geração de imagem (fora do motor): `GET https://image.pollinations.ai/prompt/{prompt}?width=&height=&model=&nologo=true&seed=`.
=======
# PXGG Agent

Aplicação desktop de agente de código, construída sobre o motor do **OpenCode** (v4.3) — a mesma base do GambiarraInfinite. Interface própria em React, seletor de modelos por provedor e streaming de sessões tool-calling direto contra o servidor OpenCode local.

## O que faz

- **Chat com agente real** — lê, escreve, roda comandos no diretório escolhido.
- **Mesmos modelos** do ecossistema OpenCode: `opencode` (free), `beaverai`, `pollinations`.
- **Seletor de modelos** agrupado por provedor, com busca.
- **Variantes de raciocínio** (low/high/max…) por modelo.
- **Sessões** por projeto/diretório, com histórico persistido no motor.
- **Servidores MCP** — Roblox Studio e outros servidores locais ou remotos, numa loja com categorias.
- **Streaming** em tempo real (texto, raciocínio, ferramentas) via SSE.
- **Estúdio de imagens separado** — zona própria, com modelos de imagem (Grok Imagine 2.0 por padrão), proporção, resolução (1K/2K) e quantidade.
- **Reaproveita** um servidor OpenCode já em execução; se não houver, sobe o seu.

## Estúdio de imagens

A aba **Estúdio de imagens** é independente do agente de texto:

- não exige diretório de projeto;
- usa o catálogo `src/renderer/src/config.ts` (`IMAGE_MODELS`), com **Grok Imagine 2.0** (`grok-imagine-image-2.0`) como padrão;
- permite proporção, resolução e 1, 2 ou 4 imagens por pedido;
- mostra as imagens geradas no chat com botão de download;
- gera a partir do texto (imagens de referência ainda não são enviadas ao provedor).

O motor OpenCode local não expõe rota de geração de imagem (a rota experimental responde 404), então o estúdio fala com a API clássica do **Pollinations** (`image.pollinations.ai`). Ela é gratuita e sem chave, mas limita **1 imagem a cada 45 segundos por IP**; pedidos com quantidade maior podem voltar parciais, com um aviso na interface. Se a API estiver sobrecarregada (HTTP 503), o app tenta de novo automaticamente antes de mostrar o erro.

> **Grok Imagine 2.0:** hoje o plano gratuito do Pollinations atende o alias com o backend **Sana** (o cabeçalho `x-model-used` confirma). O Grok Imagine real fica na rota paga `gen.pollinations.ai`; para usá-lo, defina a variável de ambiente `POLLINATIONS_API_KEY` (chave `sk_*`) antes de abrir o app. Com a chave, o estúdio troca de rota automaticamente; sem ela, continua gerando no plano gratuito.

Para trocar o modelo de imagem, edite `IMAGE_MODELS` e o padrão `IMAGE_MODEL` em `src/renderer/src/config.ts`; o processo main valida os ids em `POLLINATION_MODELS` (`src/main/index.ts`).

## Imagens no chat

Os provedores personalizados guardam os modelos que aceitam imagens (visão) por modelo, além do contexto e da saída máxima. O seletor de modelos mostra o selo **visão** e permite filtrar; ao enviar imagens para um modelo só de texto, o compositor bloqueia o envio em vez de trocar de modelo. **Testar ligação** consulta `GET /models`, permite importar os ids encontrados e nunca guarda a chave usada no teste. A chave existente pode ser mostrada ou removida sem apagar o provedor.

O compositor aceita imagens (colar ou anexar). Quando há uma imagem nova, o Agent verifica apenas se o modelo escolhido declara aceitar imagem; se não declarar, bloqueia o envio e pede para escolher um modelo com visão. **O modelo escolhido nunca é trocado automaticamente**, nem por causa de imagens antigas no histórico: uma conversa que já tem imagens continua a aceitar mensagens de texto no modelo atual.

Para os modelos de texto, o processo main instala no motor o plugin `pxgg-text-image-guard.js` (`src/main/pxggPlugin.ts`). Antes de cada pedido, ele substitui apenas as partes de imagem antigas por uma nota textual; o histórico guardado, os anexos recentes e o modelo escolhido não são alterados. Assim, uma conversa com imagens antigas deixa de rebentar com o erro "este modelo só aceita texto".

## Contexto e compactação

Quando a janela de contexto chega ou passa dos **80%**, a app compacta automaticamente, uma vez por sessão. A compactação acontece sempre **na conversa aberta**, com o modelo atual; nunca cria, importa ou muda para uma conversa de continuação. Se a compactação falhar por limite gratuito, excesso de pedidos (`429`), indisponibilidade ou modelo retirado (por exemplo, `beam-free`), a app tenta até quatro modelos free do mesmo fornecedor com contexto suficiente, sempre na mesma sessão. No fim restaura o modelo escolhido; se o modelo original já não existir, corrige a seleção para um modelo atual em vez de o usar. Falhas não entram em ciclo: a tentativa automática só repete quando a utilização volta a descer e a subir outra vez. O botão **Compactar** continua disponível para uma tentativa manual e o histórico fica sempre preservado na mesma conversa.

## Servidores MCP

Em **Servidores MCP** (barra lateral, paleta de comandos ou no rodapé do painel) ligas ferramentas externas ao agente pelo protocolo MCP. A app guarda os servidores em `mcp.json` e escreve-os em `mcp.servers` do `opencode.json` do motor, que os liga sem reiniciar; servidores já configurados por outro cliente são preservados.

- **Loja** — categorias prontas. **Criar jogos** traz o *Roblox Studio* (`@chrrxs/robloxstudio-mcp`, com instalação automática do plugin do Studio) e a versão só de leitura (`robloxstudio-mcp-inspector`, não uses as duas ao mesmo tempo). Requer Node.js e o Roblox Studio; depois de ligar, reinicia o Studio e confirma que o plugin mostra **Connected**.
- **Os meus servidores** — liga e desliga cada servidor, vê o estado (`Ligado`, `A ligar`, `Falhou`, `Desligado`) e o erro dado pelo motor, edita ou remove.
- **Outros servidores** — qualquer MCP funciona: local (stdio) com `npx -y pacote@latest` e variáveis de ambiente `CHAVE=valor`, ou remoto (HTTP) com URL e headers, por exemplo `Authorization=Bearer …`. Os da Loja estão em *Utilidades* (ficheiros, memória, GitHub, Brave, Playwright, Context7), mas podes adicionar qualquer outro à mão.


## Permissões de ferramentas

O motor pode pedir autorização antes de ferramentas sensíveis. A política é configurável em **Definições → Permissões**:

- **Leitura automática** (predefinição) — autoriza apenas leitura, pesquisa, listagem e fetch; escrita, shell, edição e remoção pedem confirmação.
- **Perguntar sempre** — mostra o pedido para todas as ferramentas, com **Permitir uma vez**, **Sempre** ou **Recusar**.
- **Automático** — autoriza tudo sem interromper o turno; é opt-in e deve ser usado com cuidado.

O processo main aplica a política antes de encaminhar o evento para a interface, por isso não há respostas duplicadas nem prompts para pedidos já autorizados. Ao abrir uma sessão, os pedidos pendentes são recuperados e resolvidos pela mesma política. Sem esta resposta, o turno ficava indefinidamente em "Pensando".

Se o fornecedor recusar uma imagem mesmo com um modelo que anuncia visão, o Agent mostra uma mensagem clara em vez do erro cru. A disponibilidade de visão depende do provedor; no plano gratuito do `opencode`, o catálogo pode anunciar `image` e o upstream recusar. Nesse caso é preciso configurar uma chave de um provedor com visão (por exemplo, `beaverai`) ou remover a imagem. O histórico de imagens fica no motor OpenCode, não no renderer.

## Acesso e licenciamento

O app só abre depois de validar a conta do site **ModHub** ([modhub-tan.vercel.app](https://modhub-tan.vercel.app/)) no Supabase (`https://rsujhjupkhuinyzfdhoc.supabase.co`):

1. o utilizador entra com email e palavra-passe (a mesma conta do site);
2. o app consulta `app_accounts` pelo `auth_user_id`;
3. o acesso só é liberado quando **`authorized === true`** e **`can_access_pxgg_agent === true`**;
4. sem linha, sem `authorized` ou sem `can_access_pxgg_agent`, o app mostra o motivo e não inicia o motor nem carrega projetos/sessões;
5. o perfil do Agent usa a mesma linha de `app_accounts` do site: nome de exibição, `@username`, avatar e função são sincronizados no arranque, ao focar a janela e na revalidação periódica.

O administrador do site controla a permissão pela página de utilizadores, que chama a RPC `set_pxgg_agent_access({ p_auth_user_id, p_allowed })`. O app não precisa de `service_role`: usa apenas a chave pública `anon`, e todas as consultas correm com o JWT do utilizador (RLS). A migração que garante a coluna, a política de leitura, a auditoria e a RPC está em [`supabase/migrations/20261201000000_pxgg_agent_access.sql`](supabase/migrations/20261201000000_pxgg_agent_access.sql), já aplicada a este projeto; o README em [`supabase/`](supabase/README.md) explica como a reaplicar num ambiente novo.

A sessão é renovada ao abrir, ao focar a janela e a cada minuto. O refresh token é guardado cifrado com `safeStorage` (DPAPI no Windows); a palavra-passe nunca é persistida. Logout ou revogação a meio da sessão fecha o app para o ecrã de login e abafa as conversas abertas em todas as janelas.

O ecrã de login permite pedir a recuperação da palavra-passe sem sair do app: o utilizador indica o email, o Supabase envia o link do ModHub e a nova palavra-passe é definida na página de recuperação do site. A resposta é sempre genérica para não revelar se o email existe.

Para produção é necessário configurar SMTP próprio (ver [`supabase/README.md`](supabase/README.md)): o envio predefinido da Supabase só entrega a endereços da equipa do projeto e tem um limite de 2 mensagens por hora.

Para apontar para outro projeto Supabase, defina `PXGG_SUPABASE_URL` e `PXGG_SUPABASE_ANON_KEY` antes de abrir o app.

## Definições, diagnóstico e atualizações

O botão de engrenagem na barra de título (ou **Ctrl+,**) abre as definições, guardadas em `settings.json` na pasta de dados do utilizador:

- política de permissões;
- notificação nativa quando um turno termina em segundo plano;
- fechar a janela para a bandeja do sistema em vez de terminar a app (ligado por predefinição);
- modelo predefinido para conversas novas;
- **Procurar atualizações automaticamente** (ligado por predefinição) — consulta os GitHub Releases do repositório ao abrir e de 6 em 6 horas;
- URL de um feed `generic` alternativo do electron-updater. Sem feed próprio, a app usa o release mais recente de [`DARKXITT/PXGG-Agent`](https://github.com/DARKXITT/PXGG-Agent/releases).

Com **Fechar para a bandeja** ligado, o × esconde a janela e mantém o motor e as conversas ativos; o ícone do PXGG Agent na bandeja permite reabrir, criar outra janela ou sair por completo. Ao desligar esta opção, o × termina a app como antes.

**Diagnóstico** (na mesma janela ou na paleta de comandos) testa Supabase/auth, tabela `app_accounts`, RPC, motor, catálogo de modelos, API de sessões, ficheiro de definições e atualizações. Os detalhes não incluem chaves, tokens ou palavras-passes.

O motor mostra a versão em `motor v…` na barra de título; a versão da app aparece no rodapé das definições e no diagnóstico.

O diagnóstico inclui o estado do processo do motor (`PID`, reinícios automáticos e último código de saída), o estado dos registos e um botão **Reiniciar motor**. **Exportar diagnóstico** grava um relatório Markdown com as verificações e o fim dos registos `pxgg-app.log`, `pxgg-engine.log` e `pxgg-plugin.log`; **Ver registos** abre a pasta temporária. Os registos rodam para `.1` ao passar 1 MB.

### Compactação e continuação automática

Aos 80% da janela de contexto, a conversa é compactada em segundo plano. Se o fornecedor bloquear a resposta porque o contexto já não caberia, o Agent faz uma pausa controlada, compacta o histórico e volta a enviar sozinho o resto do trabalho, sem ser preciso pedir "continua". A retomada usa uma mensagem escondida (não aparece como mensagem do utilizador) e preserva a tarefa original, a resposta parcial e as ferramentas em andamento. Há no máximo duas tentativas consecutivas para evitar ciclos; uma nova mensagem tua reinicia esse contador.

### Recuperação do motor

Se o processo do motor sair inesperadamente, o Agent limpa o handle morto e tenta **um** reinício automático após 1,5 s. O contador volta a zero depois de 30 s estáveis. Se o motor for externo (Gambiarra/OpenCode já em execução), o Agent não o mata; **Reiniciar motor** só reinicia processos geridos pelo próprio Agent.

### Atualizações e assinatura

As versões são publicadas como **GitHub Releases** do repositório `DARKXITT/PXGG-Agent` (ver abaixo). A verificação lê a API do GitHub para saber a versão exata e usa o feed `generic` do mesmo release (`latest.yml`) para transferir; o feed tem de usar **HTTPS** e não pode incluir credenciais no URL. A app mostra o progresso da transferência e, quando termina, oferece **Reiniciar e instalar**. Em modo de desenvolvimento a atualização fica desativada.

A verificação automática não interrompe o trabalho: só aparece um aviso quando existe uma versão mais recente, e nada é transferido nem instalado sem um clique. Podes desligá-la em **Definições → Atualizações**.

Para publicar uma versão nova:

```bash
npm version patch                     # atualiza package.json e package-lock.json
$env:GH_TOKEN = 'github_pat_…'        # token com acesso ao repositório
$env:ELECTRON_RUN_AS_NODE = $null     # o electron-builder falha com esta variável herdada
npm run dist -- --publish always      # build + release no GitHub (DARKXITT/PXGG-Agent)
```

O `electron-builder` cria o release `v1.0.5` com o instalador, o portátil, o `latest.yml` e o `.blockmap` — é esse feed que a app lê. Sem `GH_TOKEN`, `npm run dist` gera os executáveis em `release/` e não publica nada.

Existe também um workflow para GitHub Actions em [`.github/workflows/release.yml`](.github/workflows/release.yml), que compila e publica ao empurrar uma tag `v*`. Para o usar, o repositório tem de ter o workflow no `main` — o GitHub só aceita ficheiros de workflow de tokens com o escopo **Workflow**.

A assinatura de código não pode ser gerada pelo repositório sem um certificado Windows. Para assinar o instalador e o executável, define antes do `npm run dist`:

- `CSC_LINK` — caminho para o `.pfx` ou URL do certificado;
- `CSC_KEY_PASSWORD` — palavra-passe do certificado.

O `electron-builder` aplica a assinatura automaticamente quando estas variáveis existem. Sem certificado, o instalador continua a ser gerado, mas o Windows pode mostrar o aviso SmartScreen; não inventes nem confirmes uma assinatura que não existe.

## Sessões e pesquisa

A barra lateral permite pesquisar por título ou id, fixar conversas no topo e arquivar conversas (guardado localmente em `localStorage`). A primeira mensagem de uma conversa vazia ou ainda chamada "Nova sessão" gera automaticamente um título curto; títulos escolhidos pelo utilizador nunca são substituídos.

## Testes

```bash
npm.cmd test # 128 asserções: definições, provedores, MCP, imagens, compactação, autoJb, movimento reduzido e segredos
npm.cmd typecheck   # main, preload e renderer
```

## Arquitetura

```
src/
  main/      processo Electron: lifecycle do servidor OpenCode + IPC
    server.ts   descoberta do serviço, spawn, auth Basic, client HTTP, stream SSE
    auth.ts     login/refresh Supabase, consulta app_accounts, safeStorage
    settings.ts  definições persistentes e política de permissões
    diagnostics.ts / updates.ts / notifications.ts
    index.ts    janela, handlers IPC, encaminhamento de eventos
  preload/   bridge seguro (window.oc)
  shared/    tipos partilhados entre main, preload e renderer
    auth.ts     contratos de autenticação e URL do site
  renderer/  UI React (Vite)
    AuthGate.tsx     login, validação, ecrãs de acesso negado e contexto da conta
    auth.css         estilos do gate e bloco de conta
    config.ts        catálogo do estúdio de imagens e constantes
    image-studio.css modos, anexos e layout do estúdio
```

O processo main encontra o binário do motor (`opencode-cli.exe`) nesta ordem:
1. `OC_CLI_PATH`
2. `resources/opencode-cli.exe` (copiado do Gambiarra/OpenCode)
3. instalação do GambiarraCode

Depois procura um serviço rodando lendo `service-local.json` (XDG state) e valida com `/api/info`. Autenticação: `Basic base64("opencode:<password>")`.

O processo do motor arranca com `LARPCODE_RICH_PRESENCE=0`, para o Agent não publicar atividade do projeto na conta Discord do utilizador.

O Agent publica a sua própria presença através da aplicação oficial **PXGG Agent** (`1577054105988235356`), registada no Portal do Desenvolvedor do Discord. O cartão mostra o nome/ícone oficiais, `Dono: SIZZE · @.sizzehl_`, o projeto ou sessão ativos, o tempo decorrido e um botão para o PXGG Hub. A implementação vive em `src/main/presence.ts`; o renderer envia o projeto/sessão por `presence:update`. A presença do motor Gambiarra continua desativada para não duplicar o cartão.

## Uso

```bash
npm install
npm run setup-cli     # copia o opencode-cli.exe para ./resources
npm run dev           # abre em modo dev
```

Build de produção:

```bash
npm run build
npm run dist          # gera instalador NSIS em ./release
```

## Requisitos

- Node 18+
- Motor OpenCode/Gambiarra instalado (o `setup-cli` copia o binário).

## Endpoints usados

| Rota | Uso |
|---|---|
| `GET /api/info` | health / versão |
| `GET /api/model` | catálogo de modelos |
| `GET /api/provider` | provedores |
| `GET /api/agent` | agentes |
| `GET /api/project` | projetos/diretórios |
| `GET/POST /api/session` | listar / criar sessão |
| `GET /api/session/:id/message` | histórico |
| `POST /api/session/:id/prompt` | enviar mensagem |
| `POST /api/session/:id/model` `/agent` | trocar modelo/agente |
| `POST /api/session/:id/interrupt` | parar |
| `GET /api/event` | stream SSE |

Geração de imagem (fora do motor): `GET https://image.pollinations.ai/prompt/{prompt}?width=&height=&model=&nologo=true&seed=`.
>>>>>>> origin/main
```