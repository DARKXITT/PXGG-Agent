import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent
} from 'react'
import ModelPicker from './ModelPicker'
import JailbreakPicker from './JailbreakPicker'
import ContextWindow from './ContextWindow'
import { IMAGE_ASPECTS, IMAGE_COUNTS, IMAGE_MODELS, IMAGE_RESOLUTIONS } from '../config'
import {
  IconBolt,
  IconClose,
  IconCode,
  IconFile,
  IconFolder,
  IconImage,
  IconPaperclip,
  IconPause,
  IconPlay,
  IconSend,
  IconSparkle,
  IconStop
} from './Icons'
import type {
  AgentInfo,
  Attachment,
  ChatMode,
  ImageStudioSettings,
  JailbreakState,
  ModelInfo,
  ModelRef,
  PausedInfo,
  ProviderInfo
} from '../types'

interface Props {
  models: ModelInfo[]
  providers: ProviderInfo[]
  agents: AgentInfo[]
  model: ModelRef | null
  variant: string | null
  agent: string
  busy: boolean
  disabled: boolean
  mode: ChatMode
  onMode: (mode: ChatMode) => void
  isNewChat: boolean
  directory: string | null
  onPickDirectory: () => void
  image: ImageStudioSettings
  onImage: (patch: Partial<ImageStudioSettings>) => void
  imageBusy: boolean
  /** O modelo selecionado aceita imagens? Controla o que pode ser anexado. */
  imagesSupported: boolean
  notice?: string | null
  onModel: (ref: ModelRef, model: ModelInfo) => void
  onVariant: (variant: string | null) => void
  onAgent: (agent: string) => void
  jbState: JailbreakState | null
  onJbState: (state: JailbreakState) => void
  onSend: (text: string, attachments: Attachment[]) => void
  onStop: () => void
  onPause: () => void
  paused?: PausedInfo | null
  onResume: () => void
  onDiscardPause: () => void
  context?: {
    used: number
    limit: number
    compacting: boolean
    compacted?: boolean
    disabled: boolean
  }
  onCompact: () => void
  studioImageCount?: number
}

const MAX_FILE_BYTES = 12 * 1024 * 1024
const MAX_ENCODED_BYTES = 16 * 1024 * 1024
const MAX_ATTACHMENTS = 6

function extensionFor(mime: string): string {
  const map: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/bmp': 'bmp',
    'text/plain': 'txt',
    'application/pdf': 'pdf',
    'application/json': 'json'
  }
  return map[mime] ?? 'bin'
}

function encodedSize(bytes: number): number {
  return Math.ceil((bytes * 4) / 3)
}

function readAttachment(file: File): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const uri = String(reader.result ?? '')
      if (!uri.startsWith('data:')) {
        reject(new Error('leitura vazia'))
        return
      }
      const kind = file.type.startsWith('image/') ? 'image' : 'file'
      resolve({
        id: crypto.randomUUID(),
        name: file.name || `ficheiro-${Date.now()}.${extensionFor(file.type)}`,
        mime: file.type || (kind === 'image' ? 'image/png' : 'application/octet-stream'),
        size: file.size,
        uri,
        kind
      })
    }
    reader.onerror = () => reject(new Error('falha ao ler ficheiro'))
    reader.readAsDataURL(file)
  })
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function pausedAgo(ts: number): string {
  const seconds = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (seconds < 60) return 'agora'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `há ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `há ${hours} h`
  return `há ${Math.floor(hours / 24)} d`
}

export default function Composer(props: Props): JSX.Element {
  const [text, setText] = useState('')
  const drafts = useRef<Record<ChatMode, string>>({ text: '', image: '' })
  const [attachments, setAttachments] = useState<Attachment[]>([])
  const [attachError, setAttachError] = useState<string | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const attachmentsRef = useRef<Attachment[]>([])

  const isImage = props.mode === 'image'
  const working = isImage ? props.imageBusy : props.busy
  const paused = props.paused
  const needDirectory = !isImage && !props.directory

  useEffect(() => {
    attachmentsRef.current = attachments
  }, [attachments])

  const currentModel = props.models.find(
    (m) => m.id === props.model?.id && m.providerID === props.model?.providerID
  )
  const variants = currentModel?.variants?.map((v) => v.id) ?? []
  const imageModel = IMAGE_MODELS.find((model) => model.id === props.image.modelID)

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`
  }, [text])

  useEffect(() => {
    const focus = (): void => inputRef.current?.focus()
    window.addEventListener('pxgg:focus-composer', focus)
    return () => window.removeEventListener('pxgg:focus-composer', focus)
  }, [])

  const updateText = (value: string): void => {
    drafts.current[props.mode] = value
    setText(value)
  }

  useEffect(() => {
    setText(drafts.current[props.mode])
    inputRef.current?.focus()
    setAttachError(null)
  }, [props.mode])

  const addFiles = async (files: File[]): Promise<void> => {
    // O Pollinations não recebe as imagens anexadas; evitar prometer
    // image-to-image que não existe.
    if (isImage) {
      setAttachError('O estúdio gera a partir do texto — imagens de referência ainda não são usadas.')
      return
    }
    const usable = files.filter((file) => file.size > 0)
    if (!usable.length) return

    const errors: string[] = []
    const accepted = usable.filter((file) => {
      if (props.imagesSupported || !file.type.startsWith('image/')) return true
      errors.push('O modelo atual não aceita imagens. Escolhe um modelo com visão.')
      return false
    })
    if (!accepted.length) {
      setAttachError(errors.join(' · '))
      return
    }
    const ready: Attachment[] = []
    let bytes = attachmentsRef.current.reduce((sum, item) => sum + encodedSize(item.size), 0)

    for (const file of accepted) {
      if (file.size > MAX_FILE_BYTES) {
        errors.push(`${file.name || 'ficheiro'} passa de 12 MB`)
        continue
      }
      if (attachmentsRef.current.length + ready.length >= MAX_ATTACHMENTS) {
        errors.push(`limite de ${MAX_ATTACHMENTS} ficheiros por mensagem`)
        break
      }
      const nextBytes = encodedSize(file.size)
      if (bytes + nextBytes > MAX_ENCODED_BYTES) {
        errors.push('limite de 16 MB de dados por mensagem')
        break
      }
      try {
        ready.push(await readAttachment(file))
        bytes += nextBytes
      } catch {
        errors.push(`falha ao ler ${file.name || 'ficheiro'}`)
      }
    }

    if (ready.length) {
      setAttachments((prev) => [...prev, ...ready].slice(0, MAX_ATTACHMENTS))
    }
    setAttachError(errors.length ? errors.join(' · ') : null)
  }

  const onFileInput = (e: ChangeEvent<HTMLInputElement>): void => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    void addFiles(files)
  }

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>): void => {
    const items = Array.from(e.clipboardData?.items ?? [])
    const files = items
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter((file): file is File => !!file)
    if (!files.length) return
    e.preventDefault()
    void addFiles(files)
  }

  const onDrop = (e: DragEvent<HTMLTextAreaElement>): void => {
    const files = Array.from(e.dataTransfer?.files ?? [])
    if (!files.length) return
    e.preventDefault()
    void addFiles(files)
  }

  const onDragOver = (e: DragEvent<HTMLTextAreaElement>): void => {
    if (Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault()
  }

  const removeAttachment = (id: string): void => {
    setAttachments((prev) => prev.filter((item) => item.id !== id))
    setAttachError(null)
  }

  const send = (): void => {
    const t = text.trim()
    if (working || paused) return
    if (isImage && !t) return
    if (!t && !attachments.length) return
 if (!isImage && !props.imagesSupported && attachments.some((item) => item.kind === 'image')) {
 setAttachError('O modelo atual não aceita imagens. Remove os anexos ou escolhe um modelo com visão.')
 return
 }
    if (needDirectory) {
      props.onPickDirectory()
      return
    }
    props.onSend(t, isImage ? [] : attachments)
    updateText('')
    setAttachments([])
    setAttachError(null)
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send()
    }
  }

  return (
    <div className="composer">
      <div className="mode-tabs" role="tablist" aria-label="Modo de trabalho">
        <button
          type="button"
          role="tab"
          aria-selected={!isImage}
          className={`mode-tab${!isImage ? ' active' : ''}`}
          onClick={() => props.onMode('text')}
        >
          <IconCode size={14} />
          <span>Texto e código</span>
          <small>agente</small>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={isImage}
          className={`mode-tab${isImage ? ' active' : ''}`}
          onClick={() => props.onMode('image')}
        >
          <IconImage size={14} />
          <span>Estúdio de imagens</span>
          <small>{imageModel?.label.split(' ').slice(0, 2).join(' ') ?? 'grok'}</small>
        </button>
      </div>

      {paused && (
        <div className={`pause-bar${paused.zone === 'image' ? ' image' : ''}`} role="status">
          <span className="pause-mark"><IconPause size={12} /></span>
          <span className="pause-copy">
            <b>{paused.label}</b>
            <small>{pausedAgo(paused.at)}{paused.detail ? ` · ${paused.detail}` : ''}</small>
          </span>
        </div>
      )}

      {needDirectory && (
        <div className="directory-cta">
          <IconFolder size={15} />
          <span>Nenhum diretório ativo — escolha a pasta do projeto para o agente trabalhar.</span>
          <button type="button" onClick={props.onPickDirectory}>Escolher pasta</button>
        </div>
      )}

      {props.notice && (
        <div className="studio-notice" role="status">
          <IconBolt size={14} />
          <span>{props.notice}</span>
        </div>
      )}

      <div className="composer-box">
        <div className="composer-split">
          <div className="composer-main">
            {!isImage && attachments.length > 0 && (
              <div className="composer-attachments">
                {attachments.map((item) => (
                  <div className="attachment-chip" key={item.id} title={`${item.name} · ${formatSize(item.size)}`}>
                    {item.kind === 'image' ? (
                      <img src={item.uri} alt="" />
                    ) : (
                      <span className="attachment-file-icon"><IconFile size={16} /></span>
                    )}
                    <span>{item.name}</span>
                    <small>{formatSize(item.size)}</small>
                    <button
                      type="button"
                      title="Remover anexo"
                      aria-label="Remover anexo"
                      onClick={() => removeAttachment(item.id)}
                    >
                      <IconClose size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {attachError && <div className="attach-error">{attachError}</div>}
            <textarea
              ref={inputRef}
              className="composer-input"
              placeholder={
                isImage
                  ? 'Descreva a imagem: cena, estilo, luz, proporção…'
                  : props.isNewChat
                    ? 'Pergunte, cole código, peça uma mudança no projeto…'
                    : 'Continua a conversa, cole código ou anexe ficheiros (Ctrl+V)…'
              }
              value={text}
              onChange={(e) => updateText(e.target.value)}
              onKeyDown={onKey}
              onPaste={onPaste}
              onDrop={onDrop}
              onDragOver={onDragOver}
              rows={1}
              aria-label={isImage ? 'Prompt de imagem' : 'Mensagem'}
            />
            {!isImage && (
              <input
                ref={fileRef}
                className="hidden-file-input"
                type="file"
                multiple
                onChange={onFileInput}
                aria-label="Selecionar ficheiros"
              />
            )}
          </div>

          {isImage ? (
            <ContextWindow
              mode="image"
              used={0}
              limit={0}
              compacting={false}
              disabled
              onCompact={() => undefined}
              imageModel={imageModel?.label}
              imageCount={props.studioImageCount}
            />
          ) : props.context ? (
            <ContextWindow
              mode="text"
              used={props.context.used}
              limit={props.context.limit}
              compacting={props.context.compacting}
              compacted={props.context.compacted}
              disabled={props.context.disabled}
              onCompact={props.onCompact}
            />
          ) : null}
        </div>

        <div className="composer-bar">
          <div className="composer-left">
            {!isImage && (
              <button
                className="composer-attach-button"
                type="button"
                title="Anexar ficheiros ou imagens"
                onClick={() => fileRef.current?.click()}
                disabled={working}
              >
                <IconPaperclip size={15} />
                <span>Arquivos</span>
              </button>
            )}

            {isImage ? (
              <>
                <label className="image-model-field" title="Modelo usado no estúdio de imagens">
                  <IconImage size={13} />
                  <select
                    value={props.image.modelID}
                    onChange={(e) => props.onImage({ modelID: e.target.value })}
                    aria-label="Modelo de imagem"
                  >
                    {!imageModel && (
                      <option value={props.image.modelID}>{props.image.modelID}</option>
                    )}
                    {IMAGE_MODELS.map((model) => (
                      <option key={model.id} value={model.id}>
                        {model.label}
                      </option>
                    ))}
                  </select>
                </label>
                <select
                  className="mini-select"
                  value={props.image.aspect}
                  onChange={(e) => props.onImage({ aspect: e.target.value })}
                  title="Proporção"
                  aria-label="Proporção"
                >
                  {IMAGE_ASPECTS.map((a) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
                <select
                  className="mini-select"
                  value={props.image.resolution}
                  onChange={(e) => props.onImage({ resolution: e.target.value })}
                  title="Resolução"
                  aria-label="Resolução"
                >
                  {IMAGE_RESOLUTIONS.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
                <select
                  className="mini-select"
                  value={String(props.image.count)}
                  onChange={(e) => props.onImage({ count: Number(e.target.value) })}
                  title="Quantidade"
                  aria-label="Quantidade"
                >
                  {IMAGE_COUNTS.map((n) => (
                    <option key={n} value={n}>{n}x</option>
                  ))}
                </select>
              </>
            ) : (
              <>
                <span className="composer-tools-label"><IconBolt size={13} /> ferramentas</span>
                <ModelPicker
                  models={props.models}
                  providers={props.providers}
                  selected={props.model}
                  onSelect={props.onModel}
                />
                {variants.length > 0 && (
                  <select
                    className="mini-select"
                    value={props.variant ?? variants[0]}
                    onChange={(e) => props.onVariant(e.target.value)}
                    title="Esforço de raciocínio"
                    aria-label="Esforço de raciocínio"
                  >
                    {variants.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                )}
                {props.agents.length > 0 && (
                  <select
                    className="mini-select"
                    value={props.agent}
                    onChange={(e) => props.onAgent(e.target.value)}
                    title="Agente"
                    aria-label="Agente"
                  >
                    {props.agents
                      .filter((a) => a.mode !== 'subagent')
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                  </select>
                )}
                <JailbreakPicker
                  state={props.jbState}
                  onState={props.onJbState}
                  disabled={props.disabled}
                />
              </>
            )}
          </div>

          <div className="composer-right">
            {!working && (
              <span className="composer-hint">
                {paused ? (
                  <>trabalho pausado · retome para continuar</>
                ) : isImage ? (
                  <><kbd>Enter</kbd> gera</>
                ) : needDirectory ? (
                  <>escolha uma pasta para enviar</>
                ) : (
                  <><kbd>Enter</kbd> envia · <kbd>Shift+Enter</kbd> linha · <kbd>Ctrl+V</kbd> imagem</>
                )}
              </span>
            )}
            {working ? (
              <>
                <button className="btn-send pause" onClick={props.onPause} type="button">
                  <IconPause size={14} />
                  <span>Pausar</span>
                </button>
                <button className="btn-send stop" onClick={props.onStop} type="button">
                  <IconStop size={14} />
                  <span>Parar</span>
                </button>
              </>
            ) : paused ? (
              <>
                <button className="btn-ghost" onClick={props.onDiscardPause} type="button">
                  Descartar
                </button>
                <button className="btn-send resume" onClick={props.onResume} type="button">
                  <IconPlay size={14} />
                  <span>Retomar</span>
                </button>
              </>
            ) : (
              <button
                className="btn-send"
                onClick={send}
                disabled={
                  (isImage ? !text.trim() : !text.trim() && !attachments.length) ||
                  working ||
                  Boolean(paused) ||
                  Boolean(props.context?.compacting)
                }
                type="button"
              >
                {isImage ? <IconImage size={15} /> : <IconSparkle size={15} />}
                <span>{isImage ? 'Gerar' : 'Enviar'}</span>
                {!isImage && <IconSend size={15} />}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}