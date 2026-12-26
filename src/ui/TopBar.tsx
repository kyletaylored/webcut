import {
  ActionIcon,
  Badge,
  Button,
  FileButton,
  Menu,
  TextInput,
  Tooltip,
  useMantineColorScheme,
  type ButtonProps,
} from '@mantine/core'
import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconChevronDown,
  IconDeviceFloppy,
  IconDownload,
  IconFileImport,
  IconFolderOpen,
  IconHelpCircle,
  IconInfoCircle,
  IconLink,
  IconLayoutSidebarRight,
  IconMoon,
  IconPlayerPlay,
  IconPlugConnected,
  IconPlugConnectedX,
  IconRoute,
  IconSend,
  IconSticker,
  IconSun,
  IconTarget,
  type Icon,
} from '@tabler/icons-react'
import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from 'react'
import { faqUrl } from '../app/about'
import { downloadHpgl, downloadProject, shareProject } from '../app/files'
import { sampleCommand, testCutCommand } from '../app/sample'
import { isBusy, serial, useSerial } from '../app/serial'
import { toggleSimulation } from '../app/simulation'
import {
  dispatch,
  loadAndFit,
  openFile,
  redoEdit,
  studio,
  undoEdit,
  useJob,
  useProject,
  useStudio,
} from '../app/store'
import { startTour } from '../app/tour'

type BarButtonProps = ButtonProps &
  Omit<ComponentPropsWithoutRef<'button'>, keyof ButtonProps> & {
    icon: Icon
    label: string
    hint?: string
    /** Keeps its text label for longer as the bar narrows. */
    main?: boolean
  }

/** Shows only its icon when the bar is narrow, so the tooltip repeats the label. */
function BarButton({ icon: Glyph, label, hint, main, ...rest }: BarButtonProps) {
  return (
    <Tooltip label={hint ?? label}>
      <Button
        size="xs"
        variant="default"
        aria-label={label}
        leftSection={<Glyph size={16} stroke={1.7} />}
        classNames={{ root: main ? 'collapsible main-action' : 'collapsible' }}
        {...rest}
      >
        {label}
      </Button>
    </Tooltip>
  )
}

function ProjectName() {
  const name = useProject().recipe.name
  const [draft, setDraft] = useState(name)
  useEffect(() => setDraft(name), [name])
  const commit = () => {
    const next = draft.trim()
    if (next === '' || next === name) setDraft(name)
    else dispatch({ type: 'rename', name: next })
  }
  return (
    <TextInput
      className="project-name"
      size="xs"
      aria-label="Project name"
      maxLength={200}
      value={draft}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
    />
  )
}

function ProjectMenu() {
  const reset = useRef<() => void>(null)
  const busy = useSerial(isBusy)
  return (
    <FileButton resetRef={reset} accept=".json,application/json" onChange={pick(reset)}>
      {(props) => (
        <Menu position="bottom-start" shadow="md">
          <Menu.Target>
            <Tooltip label="Project and app menu">
              <ActionIcon variant="subtle" color="gray" size={30} aria-label="Project and app menu" data-tour="menu">
                <IconChevronDown size={16} />
              </ActionIcon>
            </Tooltip>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<IconFolderOpen size={16} />} onClick={props.onClick}>
              Open project…
            </Menu.Item>
            <Menu.Item leftSection={<IconDeviceFloppy size={16} />} onClick={downloadProject}>
              Save as .webcut.json
            </Menu.Item>
            <Menu.Item leftSection={<IconLink size={16} />} onClick={() => void shareProject()}>
              Copy share link
            </Menu.Item>
            <Menu.Divider />
            <Menu.Item leftSection={<IconRoute size={16} />} disabled={busy} onClick={startTour}>
              Take the tour
            </Menu.Item>
            <Menu.Item
              component="a"
              href={faqUrl}
              target="_blank"
              leftSection={<IconHelpCircle size={16} />}
            >
              Questions and answers
            </Menu.Item>
            <Menu.Item
              leftSection={<IconInfoCircle size={16} />}
              onClick={() => studio.set({ dialog: 'about' })}
            >
              About webcut
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      )}
    </FileButton>
  )
}

/** Clears the picker afterwards, so choosing the same file again works. */
const pick = (reset: { current: (() => void) | null }) => (file: File | null) => {
  if (file) void openFile(file)
  reset.current?.()
}

const PILL = {
  connected: { label: 'Connected', color: 'teal' },
  connecting: { label: 'Connecting', color: 'yellow' },
  disconnected: { label: 'Disconnected', color: 'gray' },
  unsupported: { label: 'Unsupported Browser', color: 'orange' },
} as const

function StatusPill() {
  const status = useSerial((s) => (s.support === 'supported' ? s.status : 'unsupported'))
  const { label, color } = PILL[status]
  return (
    <Badge
      className="status-pill"
      variant="dot"
      color={color}
      tt="none"
      fw={500}
      size="lg"
      role="status"
      aria-label={`Cutter: ${label}`}
      style={{ cursor: 'pointer' }}
      onClick={() => studio.set({ dialog: 'connect' })}
    >
      {label}
    </Badge>
  )
}

export function TopBar() {
  const history = useStudio((s) => s.history)
  const simulating = useStudio((s) => s.simulating)
  const inspectorOpen = useStudio((s) => s.inspectorOpen)
  const canCut = useJob().output !== null
  const connected = useSerial((s) => s.status === 'connected')
  const busy = useSerial(isBusy)
  const { colorScheme, setColorScheme } = useMantineColorScheme()
  const dark = colorScheme !== 'light'
  const resetImport = useRef<() => void>(null)

  const undoLabel = history.past.at(-1)?.label
  const redoLabel = history.future[0]?.label

  return (
    <div className="topbar">
      <div className="topbar-group topbar-start">
        <h1 className="wordmark">webcut</h1>
        <ProjectName />
        <ProjectMenu />
      </div>

      <div className="topbar-group topbar-center">
        <Tooltip label={undoLabel ? `Undo ${undoLabel} (Ctrl+Z)` : 'Nothing to undo'}>
          <ActionIcon
            variant="default"
            size={30}
            aria-label="Undo"
            disabled={!undoLabel}
            onClick={undoEdit}
          >
            <IconArrowBackUp size={17} stroke={1.7} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label={redoLabel ? `Redo ${redoLabel} (Ctrl+Shift+Z)` : 'Nothing to redo'}>
          <ActionIcon
            variant="default"
            size={30}
            aria-label="Redo"
            disabled={!redoLabel}
            onClick={redoEdit}
          >
            <IconArrowForwardUp size={17} stroke={1.7} />
          </ActionIcon>
        </Tooltip>
        <FileButton resetRef={resetImport} accept=".svg,.png,.jpg,.jpeg,.webp,image/svg+xml" onChange={pick(resetImport)}>
          {(props) => (
            <BarButton
              main
              data-tour="import"
              icon={IconFileImport}
              label="Import"
              hint="Import an SVG or image, or drop one on the mat"
              onClick={props.onClick}
            />
          )}
        </FileButton>
        <BarButton
          icon={IconSticker}
          label="Load Sample"
          onClick={() => loadAndFit(sampleCommand)}
        />
        <BarButton
          icon={IconTarget}
          label="Test Cut"
          hint="Replace the artwork with a small square and diamond test pattern"
          onClick={() => loadAndFit(testCutCommand)}
        />
      </div>

      <div className="topbar-group topbar-end">
        <StatusPill />
        <BarButton
          main
          icon={connected ? IconPlugConnectedX : IconPlugConnected}
          label={connected ? 'Disconnect' : 'Connect Cutter'}
          disabled={busy}
          onClick={() =>
            connected ? void serial.disconnect() : studio.set({ dialog: 'connect' })
          }
        />
        <BarButton
          data-tour="simulate"
          icon={IconPlayerPlay}
          label="Simulate"
          hint="Simulate the cut (S)"
          variant={simulating ? 'light' : 'default'}
          aria-pressed={simulating}
          onClick={toggleSimulation}
        />
        <BarButton
          icon={IconDownload}
          label="Export .hpgl"
          disabled={!canCut}
          onClick={() => downloadHpgl()}
        />
        <BarButton
          main
          data-tour="send"
          icon={IconSend}
          label="Send Cut"
          hint={busy ? 'A job is already being sent' : 'Review and send this job'}
          variant="filled"
          disabled={busy}
          // Everything is sent, so show all of it behind the dialog.
          onClick={() => studio.set({ dialog: 'send', isolated: false })}
        />
        <Tooltip label={dark ? 'Use light colors' : 'Use dark colors'}>
          <ActionIcon
            className="color-toggle"
            variant="subtle"
            color="gray"
            size={30}
            aria-label={dark ? 'Use light colors' : 'Use dark colors'}
            onClick={() => setColorScheme(dark ? 'light' : 'dark')}
          >
            {dark ? <IconSun size={17} stroke={1.7} /> : <IconMoon size={17} stroke={1.7} />}
          </ActionIcon>
        </Tooltip>
        <Tooltip label={inspectorOpen ? 'Hide inspector' : 'Show inspector'}>
          <ActionIcon
            variant={inspectorOpen ? 'light' : 'subtle'}
            color={inspectorOpen ? 'cyan' : 'gray'}
            size={30}
            aria-label="Inspector"
            aria-pressed={inspectorOpen}
            onClick={() => studio.set({ inspectorOpen: !inspectorOpen })}
          >
            <IconLayoutSidebarRight size={17} stroke={1.7} />
          </ActionIcon>
        </Tooltip>
      </div>
    </div>
  )
}
