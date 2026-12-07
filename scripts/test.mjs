import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const dir = await mkdtemp(join(tmpdir(), 'pxgg-test-'))

async function bundle(entry, name) {
  const outfile = join(dir, name)
  await build({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile,
    logLevel: 'silent'
  })
  return outfile
}

let count = 0
function ok(condition, message) {
  assert.ok(condition, message)
  count += 1
}
function equal(actual, expected, message) {
  assert.deepEqual(actual, expected, message)
  count += 1
}

try {
  const settings = await import(pathToFileURL(await bundle('src/shared/settings.ts', 'settings.mjs')).href)
  equal(settings.DEFAULT_APP_SETTINGS, {
    permissionMode: 'read-only',
    notifyOnFinish: true,
    closeToTray: true,
    singleChatAtOnce: true,
    freeVision: true,
    defaultModel: null,
    autoUpdate: true,
    updateUrl: ''
  }, 'predefinições da app')
  equal(settings.normalizeSettings(null).permissionMode, 'read-only', 'modo inválido cai para leitura')
  equal(settings.normalizeSettings({ permissionMode: 'auto' }).permissionMode, 'auto', 'modo automático preservado')
  ok(settings.normalizeSettings({ notifyOnFinish: false }).notifyOnFinish === false, 'notificação desligável')
  ok(settings.normalizeSettings({ closeToTray: false }).closeToTray === false, 'fechar para a bandeja desligável')
  ok(
    settings.normalizeSettings({ singleChatAtOnce: false }).singleChatAtOnce === false,
    'vários chats em paralelo desligável'
  )
  ok(
    settings.normalizeSettings({ freeVision: false }).freeVision === false,
    'leitor de visão desligável'
  )
  ok(
    settings.normalizeSettings({ autoUpdate: false }).autoUpdate === false,
    'atualizações automáticas desligáveis'
  )
  equal(settings.normalizeSettings({
    defaultModel: { id: ' deepseek ', providerID: ' opencode ', variant: ' max ' },
    updateUrl: ' https://example.com/feed '
  }), {
    permissionMode: 'read-only',
    notifyOnFinish: true,
    closeToTray: true,
    singleChatAtOnce: true,
    freeVision: true,
    autoUpdate: true,
    defaultModel: { id: 'deepseek', providerID: 'opencode', variant: 'max' },
    updateUrl: 'https://example.com/feed'
  }, 'normalização de modelo e feed')
  const merged = settings.mergeSettings(
    { ...settings.DEFAULT_APP_SETTINGS, updateUrl: 'https://old.example/feed' },
    { permissionMode: 'ask', notifyOnFinish: false }
  )
  ok(merged.permissionMode === 'ask' && merged.notifyOnFinish === false, 'patch de definições')
  ok(merged.updateUrl === 'https://old.example/feed', 'feed preservado sem patch')
  for (const action of ['read', 'glob', 'grep', 'list', 'webfetch', ' search ']) {
    ok(settings.isReadOnlyAction(action), `leitura: ${action}`)
  }
  for (const action of ['write', 'edit', 'bash', 'shell', 'delete', 'remove']) {
    ok(!settings.isReadOnlyAction(action), `sensível: ${action}`)
  }

  const hidden = await import(
    pathToFileURL(await bundle('src/renderer/src/hidden.ts', 'hidden.mjs')).href
  )
  equal(
    hidden.visibleUserText(
      'vê isto\n\n[[PXGG_HIDDEN_VISION]]\nImagem lida por OCR\n[[/PXGG_HIDDEN_VISION]]\n'
    ),
    'vê isto',
    'contexto de imagem escondido na conversa'
  )
  ok(
    hidden.visibleUserText('[[PXGG_HIDDEN_RESUME]]retoma[[/PXGG_HIDDEN_RESUME]]') === null,
    'checkpoint de retoma continua oculto'
  )

  const providers = await import(pathToFileURL(await bundle('src/shared/providers.ts', 'providers.mjs')).href)
  equal(providers.normalizeProviderModels(' a \n\n b, c, a '), ['a', 'b', 'c'], 'modelos normalizados')
  equal(providers.normalizeProviderModels(Array.from({ length: 120 }, (_, i) => `m${i}`)).length, 100, 'limite de modelos')
  equal(providers.normalizeVisionModels(['a', 'x', 'a'], ['a', 'b']), ['a'], 'visão só em modelos declarados')
  equal(providers.providerSlug('BeaverAI Ágil!'), 'beaverai-agil', 'slug do provedor')
  equal(providers.clampProviderLimit('5000', 100, 4096, 2000000), 5000, 'limite acima do mínimo')
  equal(providers.clampProviderLimit('1', 100, 4096, 2000000), 4096, 'limite abaixo do mínimo')

  const localCompaction = await import(
 pathToFileURL(await bundle('src/renderer/src/localCompaction.ts', 'local-compaction.mjs')).href
)
ok(!localCompaction.shouldAutoCompact(7_900, 10_000), 'não compacta abaixo de 80%')
ok(localCompaction.shouldAutoCompact(8_000, 10_000), 'compacta exatamente aos 80%')
ok(!localCompaction.shouldAutoCompact(8_000, 0), 'sem limite não compacta sozinho')
ok(localCompaction.isSameModel(
 { id: 'deepseek-v4.1-flash-free', providerID: 'opencode' },
 { id: 'deepseek-v4.1-flash-free', providerID: 'opencode' }
), 'reconhece o mesmo modelo')
ok(!localCompaction.isSameModel(
 { id: 'deepseek-v4.1-flash-free', providerID: 'opencode' },
 { id: 'seaglass-alpha-free', providerID: 'opencode' }
), 'distingue modelos diferentes')
for (const message of [
 'Model beam-free has been deprecated.',
 'Free usage limit exceeded',
 '429 Too Many Requests',
 'model seaglass-alpha-free not found',
 'provider is unavailable',
 'Compaction summary was blocked by the provider',
 'Provider blocked the response',
 'request timed out'
]) {
 ok(localCompaction.isRetryableCompactionError(message), 'erro recuperável: ' + message)
}
for (const message of ['context too short', 'invalid request', 'permission denied']) {
 ok(!localCompaction.isRetryableCompactionError(message), 'erro definitivo: ' + message)
}
ok(
 localCompaction.isRetryableCompactionError({
 type: 'provider.invalid-request',
 status: 410,
 error: { type: 'ModelDeprecated', message: 'Model beam-free has been deprecated.' }
 }),
 'reconhece o erro estruturado de modelo retirado'
)
for (const message of [
 'This model\'s maximum context length is 200000 tokens',
 'context_length_exceeded',
 'The prompt is too long for this model',
 'input is too long'
]) {
 ok(localCompaction.isContextRecoveryError(message), 'erro de contexto recuperável: ' + message)
}
for (const message of [
 'permission denied',
 '429 Too Many Requests',
 'Model beam-free has been deprecated.',
 'Free usage limit exceeded',
 'Provider blocked the response',
 'Compaction summary was blocked by the provider'
]) {
 ok(!localCompaction.isContextRecoveryError(message), 'não é erro de contexto: ' + message)
}
ok(
 !localCompaction.isContextRecoveryError({
 type: 'provider.content-filter',
 error: { message: 'Provider blocked the response' }
 }),
 'bloqueio genérico do fornecedor não dispara compactação automática'
)
for (const message of [
 'Free usage limit reached',
 '429 Too Many Requests',
 'agent_needs_key',
 'Without an API key, requests that look like agent use are not accepted'
]) {
 ok(localCompaction.isProviderLimitError(message), 'reconhece limite/chave: ' + message)
}
for (const message of ['permission denied', 'context_length_exceeded']) {
 ok(!localCompaction.isProviderLimitError(message), 'não é limite/chave: ' + message)
}
const recoveryPrompt = localCompaction.buildContextRecoveryPrompt(
 'Termina a migração do painel de definições.',
 {
 text: 'Já alterei o painel principal e falta ligar o botão Guardar.',
 reasoning: 'Falta ainda rever o estado de erro.',
 tools: [{ label: 'Editar', target: 'src/App.tsx' }]
 }
)
ok(recoveryPrompt.startsWith('[[PXGG_HIDDEN_RESUME]]'), 'retoma com marca escondida')
ok(recoveryPrompt.endsWith('[[/PXGG_HIDDEN_RESUME]]'), 'fecha a marca escondida')
ok(recoveryPrompt.includes('Termina a migração do painel de definições.'), 'inclui a tarefa original')
ok(recoveryPrompt.includes('falta ligar o botão Guardar'), 'inclui a resposta parcial')
ok(recoveryPrompt.includes('src/App.tsx'), 'inclui a ferramenta em andamento')
const freshRecoveryPrompt = localCompaction.buildContextRecoveryPrompt(
 'Diz apenas OK.',
 {},
 { fresh: true }
)
ok(freshRecoveryPrompt.includes('Diz apenas OK.'), 'retomada limpa mantém a tarefa original')
ok(!/Retoma exatamente do ponto/.test(freshRecoveryPrompt), 'retomada limpa não pede para continuar a meio')
ok(
 freshRecoveryPrompt.includes('não chegou a começar'),
 'retomada limpa explica que o turno não arrancou'
)
ok(
 !localCompaction.buildContextRecoveryPrompt('Diz apenas OK.').includes('não chegou a começar'),
 'retomada normal mantém o texto de continuação'
)
  const reducedCss = readFileSync(
    new URL('../src/renderer/src/image-studio.css', import.meta.url),
    'utf8'
  )
  const reducedBlock = reducedCss.slice(
    reducedCss.indexOf('@media (prefers-reduced-motion: reduce)')
  )
  ok(
    /animation-iteration-count:\s*1\s*!important/.test(reducedBlock),
    'movimento reduzido não acelera animações infinitas'
  )
  ok(
    /animation-duration:\s*0\.01ms\s*!important/.test(reducedBlock),
    'movimento reduzido mantém transições quase instantâneas'
  )
  const appSource = readFileSync(
    new URL('../src/renderer/src/App.tsx', import.meta.url),
    'utf8'
  )
  ok(
    !/error\s*\?\s*error\.slice/.test(appSource),
    'erro de ferramenta é normalizado antes de ser cortado'
  )
  const turnDetailsSource = readFileSync(
    new URL('../src/renderer/src/components/TurnDetails.tsx', import.meta.url),
    'utf8'
  )
  ok(turnDetailsSource.includes('summary.error'), 'detalhes do turno mostram o motivo da falha')

  const engineCompat = await import(
    pathToFileURL(await bundle('src/main/engineCompat.ts', 'engine-compat.mjs')).href
  )
  const compatRoot = join(dir, 'xdg-compat')
  ok(await engineCompat.disableAutoJailbreak(compatRoot), 'cria autoJb desligado numa raiz nova')
  equal(
    JSON.parse(readFileSync(join(compatRoot, 'data', 'opencode', 'larpcode-abliterated.json'), 'utf8')),
    { enabled: false, profile: 'auto' },
    'raiz nova fica com autoJb desligado'
  )
  ok(!(await engineCompat.disableAutoJailbreak(compatRoot)), 'desligar autoJb é idempotente')
  const autoJbFile = join(compatRoot, 'data', 'opencode', 'larpcode-abliterated.json')
  await writeFile(autoJbFile, JSON.stringify({ enabled: true, profile: 'deepseek', extra: 7 }), 'utf8')
  ok(await engineCompat.disableAutoJailbreak(compatRoot), 'desliga autoJb que estava ligado')
  equal(
    JSON.parse(readFileSync(autoJbFile, 'utf8')),
    { enabled: false, profile: 'deepseek', extra: 7 },
    'preserva o perfil e restantes campos ao desligar'
  )
  await writeFile(autoJbFile, '{invalido', 'utf8')
  ok(await engineCompat.disableAutoJailbreak(compatRoot), 'corrige configuração inválida')
  equal(
    JSON.parse(readFileSync(autoJbFile, 'utf8')),
    { enabled: false, profile: 'auto' },
    'configuração inválida cai para o perfil seguro'
  )

  const mcp = await import(pathToFileURL(await bundle('src/shared/mcp.ts', 'mcp.mjs')).href)
  equal(mcp.splitCommandLine('npx -y "pacote com espaço" --flag'), ['npx', '-y', 'pacote com espaço', '--flag'], 'divide comando com aspas')
  equal(
    mcp.splitCommandLine(mcp.commandToLine(['node', 'C:\\Program Files\\mcp servidor.js'])),
    ['node', 'C:\\Program Files\\mcp servidor.js'],
    'comando com espaços sobrevive à edição'
  )
  equal(mcp.mcpSlug('Roblox Studio'), 'roblox-studio', 'gera id seguro')
  equal(mcp.mcpSlug('  Ação & Cia!! '), 'acao-cia', 'limpa acentos e símbolos')
  ok(mcp.MCP_CATALOG.some((entry) => entry.id === mcp.MCP_ROBLOX_ID), 'loja tem o Roblox Studio')
  ok(mcp.MCP_CATALOG.some((entry) => entry.category !== 'Criar jogos'), 'loja tem outras categorias')
  const robloxEntry = mcp.mcpCatalogEntry(mcp.MCP_ROBLOX_ID)
  ok(robloxEntry.command.join(' ').includes('@chrrxs/robloxstudio-mcp'), 'Roblox usa o servidor oficial da comunidade')
  ok(robloxEntry.command.includes('--auto-install-plugin'), 'Roblox instala o plugin do Studio')
  const builtins = mcp.mcpBuiltinServers({ nodePath: 'C:\\app.exe', visionScript: 'C:\\v.mjs', outputDir: 'C:\\out' })
  equal(builtins.map((item) => item.id), [mcp.MCP_BROWSER_ID, mcp.MCP_VISION_ID], 'servidores embutidos: navegador e visão')
  ok(builtins.every((item) => item.builtin && item.enabled), 'embutidos são protegidos e ativos por defeito')
  ok(builtins[0].command.includes('--headless') && builtins[0].command.includes('omit'), 'navegador sem janelas e sem imagem no modelo')
  ok(!mcp.MCP_CATALOG.some((entry) => entry.id === 'playwright'), 'Playwright não duplica o servidor embutido')
  const localEntry = mcp.toEngineMcpEntry(
    mcp.normalizeMcpServer({
      name: 'Meu MCP',
      transport: 'local',
      command: ['npx', '-y', 'pacote'],
      env: { TOKEN: 'abc' }
    })
  )
  equal(localEntry, {
    type: 'local',
    enabled: true,
    command: ['npx', '-y', 'pacote'],
    environment: { TOKEN: 'abc' }
  }, 'servidor local no formato do motor')
  const remoteEntry = mcp.toEngineMcpEntry(
    mcp.normalizeMcpServer({
      name: 'Remoto',
      url: 'https://exemplo.com/mcp',
      headers: { Authorization: 'Bearer x' }
    })
  )
  equal(remoteEntry, {
    type: 'remote',
    enabled: true,
    url: 'https://exemplo.com/mcp',
    headers: { Authorization: 'Bearer x' }
  }, 'servidor remoto no formato do motor')
  const mcpMerged = mcp.mergeEngineMcpServers(
    { browse: { type: 'local', command: ['browse', 'mcp'] } },
    [mcp.mcpServerFromCatalog(robloxEntry)]
  )
  ok(mcpMerged.browse, 'preserva servidores já configurados no motor')
  ok(mcpMerged['roblox-studio']?.type === 'local', 'junta o servidor do PXGG')
  const mcpDisabled = mcp.mergeEngineMcpServers(
    { browse: { type: 'local', command: ['browse', 'mcp'] }, 'roblox-studio': { type: 'local' } },
    [{ ...mcp.mcpServerFromCatalog(robloxEntry), enabled: false }]
  )
  ok(!mcpDisabled['roblox-studio'], 'servidor desligado sai do ficheiro do motor')
  ok(mcpDisabled.browse, 'desligar um servidor não mexe nos outros')
  const mcpRemoved = mcp.mergeEngineMcpServers(
    { browse: { type: 'local' }, context7: { type: 'remote' }, 'roblox-studio': { type: 'local' } },
    [{ ...mcp.mcpServerFromCatalog(robloxEntry), enabled: true }],
    ['context7', 'roblox-studio']
  )
  ok(!mcpRemoved.context7, 'remover um servidor limpa a entrada antiga do motor')
  ok(mcpRemoved['roblox-studio'], 'mantém os servidores que continuam ativos')
  ok(mcp.validateMcpServer(mcp.normalizeMcpServer({ name: 'x', transport: 'local' })) !== null, 'exige comando num servidor local')
  ok(mcp.validateMcpServer(mcp.normalizeMcpServer({ name: 'x', transport: 'remote', url: 'ftp://a' })) !== null, 'recusa URL com esquema estranho')
  equal(mcp.validateMcpServer(mcp.normalizeMcpServer({ name: 'x', url: 'https://a.dev/mcp' })), null, 'aceita URL https')
  equal(mcp.mcpStatusFromEngine({ status: 'connected' }), { status: 'connected', error: null }, 'estado ligado')
  equal(mcp.mcpStatusFromEngine({ status: 'failed', error: 'spawn ENOENT' }).error, 'spawn ENOENT', 'mostra o erro do motor')
  equal(mcp.normalizeMcpServer({ transport: 'remote', url: 'https://a', command: ['x'] }).command, [], 'remoto não guarda comando')

const freeCost = { text: { input: { price: 0 }, output: { price: 0 } } }
const catalog = [
 {
 id: 'deepseek-v4.1-flash-free',
 modelID: 'deepseek-v4.1-flash-free',
 providerID: 'opencode',
 name: 'DeepSeek',
 status: 'active',
 cost: freeCost,
 limit: { context: 200_000 }
 },
 {
 id: 'beam-free',
 modelID: 'beam-free',
 providerID: 'opencode',
 name: 'Beam',
 status: 'deprecated',
 cost: freeCost,
 limit: { context: 1_000_000 }
 },
 {
 id: 'mimo-v2.6-flash-free',
 modelID: 'mimo-v2.6-flash-free',
 providerID: 'opencode',
 name: 'MiMo',
 status: 'active',
 cost: freeCost,
 limit: { context: 200_000 }
 },
 {
 id: 'seaglass-alpha-free',
 modelID: 'seaglass-alpha-free',
 providerID: 'opencode',
 name: 'Seaglass',
 status: 'active',
 cost: freeCost,
 limit: { context: 1_000_000 }
 },
 {
 id: 'nemotron-3.5-super-vl-free',
 modelID: 'nemotron-3.5-super-vl-free',
 providerID: 'opencode',
 name: 'Nemotron',
 status: 'active',
 cost: freeCost,
 limit: { context: 262_144 }
 },
 {
 id: 'modelo-pago',
 modelID: 'modelo-pago',
 providerID: 'opencode',
 name: 'Pago',
 status: 'active',
 cost: { text: { input: { price: 3 }, output: { price: 15 } } },
 limit: { context: 1_000_000 }
 }
]
const currentModel = { id: 'deepseek-v4.1-flash-free', providerID: 'opencode' }
const starter = localCompaction.pickCompactionStarter(catalog, currentModel, 200_000)
equal(starter?.id, 'seaglass-alpha-free', 'compactação começa pela seaglass')
equal(
 localCompaction.pickCompactionStarter(
  catalog,
  { id: 'seaglass-alpha-free', providerID: 'opencode' },
  200_000
 )?.id,
 'seaglass-alpha-free',
 'mantém a seaglass quando já está selecionada'
)
const arrayCostCatalog = catalog.map((model) => ({
 ...model,
 cost:
  model.id === 'modelo-pago'
   ? [{ input: 3, output: 15 }]
   : [{ input: 0, output: 0 }]
}))
equal(
 localCompaction.pickCompactionStarter(arrayCostCatalog, currentModel, 200_000)?.id,
 'seaglass-alpha-free',
 'reconhece o custo em lista devolvido pelo motor 4.3'
)
equal(
 localCompaction.pickCompactionFallback(
  arrayCostCatalog,
  currentModel,
  [currentModel, { id: 'seaglass-alpha-free', providerID: 'opencode' }],
  200_000
 )?.id,
 'nemotron-3.5-super-vl-free',
 'passa ao free seguinte no formato de custo em lista'
)
const firstFallback = localCompaction.pickCompactionFallback(
 catalog,
 currentModel,
 [currentModel],
 200_000
)
equal(firstFallback?.id, 'seaglass-alpha-free', 'escolhe o primeiro modelo free alternativo')
ok(
 catalog.every(
 (model) => firstFallback?.id !== model.id || model.status !== 'deprecated'
 ),
 'nunca escolhe um modelo deprecated'
)
const secondFallback = localCompaction.pickCompactionFallback(
 catalog,
 currentModel,
 [currentModel, { id: 'seaglass-alpha-free', providerID: 'opencode' }],
 200_000
)
equal(secondFallback?.id, 'nemotron-3.5-super-vl-free', 'passa para o próximo modelo free')
equal(
 localCompaction.pickCompactionFallback(
 catalog,
 currentModel,
 [
 currentModel,
 { id: 'seaglass-alpha-free', providerID: 'opencode' },
 { id: 'nemotron-3.5-super-vl-free', providerID: 'opencode' },
 { id: 'mimo-v2.6-flash-free', providerID: 'opencode' }
 ],
 200_000
 ),
 null,
 'sem alternativas devolve null'
)
equal(
 localCompaction.pickCompactionFallback(catalog, currentModel, [], 2_000_000),
 null,
 'respeita o contexto mínimo'
)
equal(
 localCompaction.pickCompactionFallback(
 catalog,
 { id: 'outro-modelo', providerID: 'custom' },
 [],
 32_000
 ),
 null,
 'não muda de fornecedor por conta própria'
)
const pluginBundle = await bundle('src/main/pxggPlugin.ts', 'plugin-source.mjs')
  const pluginSource = await import(pathToFileURL(pluginBundle).href)
  ok(pluginSource.TEXT_IMAGE_GUARD_PLUGIN.includes('MAX_LOG_BYTES'), 'rotação de log incluída')
  const pluginFile = join(dir, 'plugin.mjs')
  await writeFile(pluginFile, `export async function Plugin() { return {} }\n${pluginSource.TEXT_IMAGE_GUARD_PLUGIN}`, 'utf8')
  const plugin = await import(pathToFileURL(pluginFile).href)
  const hooks = {}
  const ctx = { session: { hook: (name, fn) => { hooks[name] = fn } } }
  await plugin.default.setup(ctx)
  ok(typeof hooks.context === 'function' && typeof hooks.compaction === 'function', 'hooks registados')

  const userId = { role: 'user' }
  const oldImage = { type: 'text', text: 'histórico' }
  const currentImage = {
    mime: 'image/png',
    source: { type: 'inline' },
    name: 'foto.png',
    uri: 'media:abc'
  }
  const dataImage = { type: 'image', mime: 'image/png', uri: 'data:image/png;base64,AAAA' }
  const contextEvent = {
    model: { providerID: 'beauty', id: 'text-only' },
    messages: [
      { info: { role: 'user' }, parts: [oldImage, dataImage] },
      { info: { role: 'assistant' }, parts: [{ type: 'text', text: 'ok' }] },
      { info: userId, parts: [currentImage, { type: 'text', text: 'agora' }] }
    ]
  }
  await hooks.context(contextEvent)
  const serialized = JSON.stringify(contextEvent)
  ok(serialized.includes('histórico') && serialized.includes('agora'), 'texto preservado')
  ok(serialized.includes('imagem antiga omitida'), 'imagem com media:<hash> removida')
  ok(!serialized.includes('media:abc'), 'referência ilegível não chega ao modelo')
  ok(contextEvent.messages[2].parts.length === 2, 'mensagem atual mantém o texto')
  ok(!JSON.stringify(contextEvent.messages[0]).includes('data:image'), 'imagem antiga removida')

  const liveMedia = {
    type: 'media',
    media: {
      source: { type: 'base64', data: 'AAAA', mediaType: 'image/png' },
      mediaType: 'image/png',
      kind: 'image'
    },
    filename: 'foto-atual.png'
  }
  const liveMessage = { info: { role: 'user' }, parts: [liveMedia, { type: 'text', text: 'foto atual' }] }
  const liveEvent = {
    model: { providerID: 'opencode', id: 'vision' },
    messages: [{ info: { role: 'assistant' }, parts: [{ type: 'text', text: 'ok' }] }, liveMessage]
  }
  await hooks.context(liveEvent)
  ok(liveEvent.messages[1] === liveMessage, 'mensagem atual não é clonada')
  ok(liveEvent.messages[1].parts[0] === liveMedia, 'objeto Media atual mantém a identidade')

  const compactionEvent = { messages: [{ parts: [dataImage] }] }
  await hooks.compaction(compactionEvent)
  ok(!JSON.stringify(compactionEvent).includes('data:image'), 'compactação remove todas as imagens')
  ok(JSON.stringify(compactionEvent).includes('imagem antiga omitida'), 'compactação deixa nota textual')

  console.log(`OK · ${count} asserções`)
} finally {
  await rm(dir, { recursive: true, force: true })
}