import type { ReactNode, SVGProps } from 'react'

interface IconProps extends SVGProps<SVGSVGElement> {
  size?: number
}

function Icon({ size = 16, children, ...rest }: IconProps & { children: ReactNode }): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  )
}

export const IconPlus = (p: IconProps): JSX.Element => (
  <Icon {...p}><path d="M12 5v14M5 12h14" /></Icon>
)

export const IconFolder = (p: IconProps): JSX.Element => (
  <Icon {...p}><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v8A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5z" /></Icon>
)

export const IconFolderOpen = (p: IconProps): JSX.Element => (
  <Icon {...p}>
    <path d="M3 8.5A2.5 2.5 0 0 1 5.5 6H9l2 2h7.5A2.5 2.5 0 0 1 21 10.5V11" />
    <path d="M3 11h18l-2 7.5a2 2 0 0 1-1.94 1.5H5a2 2 0 0 1-1.94-1.5z" />
  </Icon>
)

export const IconChevronDown = (p: IconProps): JSX.Element => (
  <Icon {...p}><path d="m6 9 6 6 6-6" /></Icon>
)

export const IconClose = (p: IconProps): JSX.Element => (
  <Icon {...p}><path d="M18 6 6 18M6 6l12 12" /></Icon>
)

export const IconTrash = (p: IconProps): JSX.Element => (
  <Icon {...p}>
    <path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13M10 11v6M14 11v6" />
  </Icon>
)

export const IconSparkle = (p: IconProps): JSX.Element => (
  <Icon {...p}>
    <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
    <path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" />
  </Icon>
)

export const IconSend = (p: IconProps): JSX.Element => (
  <Icon {...p}>
    <path d="M4.5 12h14M13 6.5 18.5 12 13 17.5" />
  </Icon>
)

export const IconStop = (p: IconProps): JSX.Element => (
  <Icon {...p}><rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none" /></Icon>
)

export const IconChat = (p: IconProps): JSX.Element => (
  <Icon {...p}><path d="M20 15a3 3 0 0 1-3 3H9l-5 3V7a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3z" /></Icon>
)

export const IconTerminal = (p: IconProps): JSX.Element => (
  <Icon {...p}><path d="m5 7 5 5-5 5M12 17h7" /></Icon>
)

export const IconBrain = (p: IconProps): JSX.Element => (
  <Icon {...p}>
    <path d="M12 6.5a3 3 0 0 0-5.6-1.4A3 3 0 0 0 4 9.2c-.7 1.2-.3 2.6.8 3.4-.4 1.4.3 2.9 1.7 3.5.2 1.6 1.5 2.8 3.1 2.9A2.8 2.8 0 0 0 12 16.9z" />
    <path d="M12 6.5a3 3 0 0 1 5.6-1.4A3 3 0 0 1 20 9.2c.7 1.2.3 2.6-.8 3.4.4 1.4-.3 2.9-1.7 3.5-.2 1.6-1.5 2.8-3.1 2.9A2.8 2.8 0 0 1 12 16.9z" />
  </Icon>
)

export const IconShield = (p: IconProps): JSX.Element => (
  <Icon {...p}><path d="M12 3 5 6v5.5c0 4.3 2.9 7.9 7 9.5 4.1-1.6 7-5.2 7-9.5V6z" /><path d="m9 12 2 2 4-4" /></Icon>
)

export const IconCopy = (p: IconProps): JSX.Element => (
  <Icon {...p}><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" /></Icon>
)

export const IconCheck = (p: IconProps): JSX.Element => (
  <Icon {...p}><path d="m5 12 4.5 4.5L19 7" /></Icon>
)

export const IconSearch = (p: IconProps): JSX.Element => (
  <Icon {...p}><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></Icon>
)

export const IconCube = (p: IconProps): JSX.Element => (
  <Icon {...p}><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z" /><path d="M4 7.5 12 12l8-4.5M12 12v9" /></Icon>
)

export const IconClock = (p: IconProps): JSX.Element => (
  <Icon {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7.5V12l3 2" /></Icon>
)

export const IconBolt = (p: IconProps): JSX.Element => (
  <Icon {...p}><path d="M13 3 5.5 13.5H11L10 21l7.5-10.5H12z" /></Icon>
)

export const IconArrowUpRight = (p: IconProps): JSX.Element => (
  <Icon {...p}><path d="M7 17 17 7M8 7h9v9" /></Icon>
)

export const IconMenu = (p: IconProps): JSX.Element => (
  <Icon {...p}><path d="M4 7h16M4 12h16M4 17h16" /></Icon>
)

export const IconGridPlus = (p: IconProps): JSX.Element => (
  <Icon {...p}>
    <rect x="4" y="4" width="6" height="6" rx="1.5" />
    <rect x="14" y="4" width="6" height="6" rx="1.5" />
    <rect x="4" y="14" width="6" height="6" rx="1.5" />
    <path d="M17 14v6M14 17h6" />
  </Icon>
)

export const IconGrip = (p: IconProps): JSX.Element => (
  <Icon {...p} strokeWidth={2.4}>
    <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" />
  </Icon>
)

export const IconMinus = (p: IconProps): JSX.Element => (
  <Icon {...p}><path d="M5 12h14" /></Icon>
)

export const IconPaperclip = (p: IconProps): JSX.Element => (
  <Icon {...p}>
    <path d="M20 11.5 12.2 19a5 5 0 0 1-7.1-7.1l8.5-8.5a3.4 3.4 0 0 1 4.8 4.8l-8.5 8.5a1.8 1.8 0 0 1-2.5-2.5l7.8-7.8" />
  </Icon>
)

export const IconImage = (p: IconProps): JSX.Element => (
  <Icon {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <circle cx="8.5" cy="9.5" r="1.7" />
    <path d="m4 17 4.5-4.5 3.5 3.5 3-3L20 18" />
  </Icon>
)

export const IconFile = (p: IconProps): JSX.Element => (
  <Icon {...p}>
    <path d="M6 3h8l4 4v14H6z" />
    <path d="M14 3v4h4" />
  </Icon>
)

export const IconDownload = (p: IconProps): JSX.Element => (
  <Icon {...p}>
    <path d="M12 4v11M7.5 11 12 15.5 16.5 11M5 19h14" />
  </Icon>
)

export const IconCode = (p: IconProps): JSX.Element => (
  <Icon {...p}>
    <path d="m8.5 8-4 4 4 4M15.5 8l4 4-4 4M13.5 5l-3 14" />
  </Icon>
)

export const IconMaximize = (p: IconProps): JSX.Element => (
  <Icon {...p}><rect x="5" y="5" width="14" height="14" rx="1.5" /></Icon>
)

export const IconRestore = (p: IconProps): JSX.Element => (
  <Icon {...p}>
    <rect x="8" y="8" width="11" height="11" rx="1.5" />
    <path d="M5 16V6.5A1.5 1.5 0 0 1 6.5 5H16" />
  </Icon>
)

export const IconPause = (p: IconProps): JSX.Element => (
  <Icon {...p}>
    <rect x="7" y="5" width="3.5" height="14" rx="1.2" fill="currentColor" stroke="none" />
    <rect x="13.5" y="5" width="3.5" height="14" rx="1.2" fill="currentColor" stroke="none" />
  </Icon>
)

export const IconPlay = (p: IconProps): JSX.Element => (
  <Icon {...p}>
    <path d="M8 5.5v13l10-6.5z" fill="currentColor" stroke="none" />
  </Icon>
)

export const IconEdit = (p: IconProps): JSX.Element => (
  <Icon {...p}>
    <path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z" />
    <path d="m13.5 6.5 4 4" />
  </Icon>
)
export const IconSettings = (p: IconProps): JSX.Element => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.1-1.55 1.7 1.7 0 0 0-1.88.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.9a1.7 1.7 0 0 0-.34-1.88l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 8.9 4.6 1.7 1.7 0 0 0 10 3.05V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.88-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 8.9a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1.1z" />
  </Icon>
)

export const IconPin = (p: IconProps): JSX.Element => (
  <Icon {...p}><path d="m9 3 6 6-2 2 4 4-3 3-4-4-2 2-6-6z" /><path d="m3 21 6-6" /></Icon>
)

export const IconArchive = (p: IconProps): JSX.Element => (
  <Icon {...p}><rect x="3" y="4" width="18" height="5" rx="1.5" /><path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4" /></Icon>
)

export const IconActivity = (p: IconProps): JSX.Element => (
  <Icon {...p}><path d="M3 12h4l2.5-6 5 12 2.5-6h4" /></Icon>
)

export const IconRefresh = (p: IconProps): JSX.Element => (
  <Icon {...p}><path d="M20 7v5h-5M4 17v-5h5" /><path d="M6.1 8a7 7 0 0 1 11.5-1L20 12M4 12l2.4 5A7 7 0 0 0 18 16" /></Icon>
)

export const IconPlug = (p: IconProps): JSX.Element => (
  <Icon {...p}>
    <path d="M9 3v5M15 3v5" />
    <path d="M6 8h12v3a6 6 0 0 1-12 0z" />
    <path d="M12 17v4" />
  </Icon>
)
