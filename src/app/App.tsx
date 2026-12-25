import { AppShell, Text } from '@mantine/core'
import { useHotkeys, useMediaQuery } from '@mantine/hooks'
import { useEffect, useState } from 'react'
import { CutSimulatorBar } from '../ui/CutSimulatorBar'
import { InspectorDrawer } from '../ui/InspectorDrawer'
import { MatViewport } from '../ui/MatViewport'
import { Notices } from '../ui/Notices'
import { SendCutDialog } from '../ui/SendCutDialog'
import { SerialConnectDialog } from '../ui/SerialConnectDialog'
import { LogPanel, StatusBar } from '../ui/StatusBar'
import { ToolRail } from '../ui/ToolRail'
import { TopBar } from '../ui/TopBar'
import { TransmitBar } from '../ui/TransmitBar'
import { isTyping } from '../ui/typing'
import { isBusy, useSerial } from './serial'
import { notify, openFile, redoEdit, undoEdit, useStudio } from './store'

/** Accepts files dropped anywhere, since a miss would make the browser leave the page. */
function useFileDrop(): boolean {
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false
    const onOver = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      setDragging(true)
    }
    const onLeave = (event: DragEvent) => {
      // Only leaving the window has no element to enter next.
      if (event.relatedTarget === null) setDragging(false)
    }
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      setDragging(false)
      const file = event.dataTransfer?.files[0]
      if (file) void openFile(file)
    }
    window.addEventListener('dragover', onOver)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [])
  return dragging
}

/** Tells the user about cutter problems wherever they are in the interface. */
function useSerialNotices(): void {
  const error = useSerial((s) => s.error)
  useEffect(() => {
    if (error) notify('error', 'Cutter problem', error)
  }, [error])
}

/** Leaving the page mid-job would stop the cutter with the blade down. */
function useLeaveGuard(): void {
  const busy = useSerial(isBusy)
  useEffect(() => {
    if (!busy) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy])
}

export function App() {
  const inspectorOpen = useStudio((s) => s.inspectorOpen)
  const simulating = useStudio((s) => s.simulating)
  const logOpen = useStudio((s) => s.logOpen)
  const dragging = useFileDrop()
  // Matches the width at which the top bar wraps onto a second row.
  const twoRows = useMediaQuery('(max-width: 1050px)', false, { getInitialValueInEffect: false })
  useSerialNotices()
  useLeaveGuard()
  // By default these skip every input, which would include switches.
  const unlessTyping = (run: () => void) => (event: KeyboardEvent) => {
    if (isTyping(event.target)) return
    event.preventDefault()
    run()
  }
  useHotkeys(
    [
      ['mod+Z', unlessTyping(undoEdit), { preventDefault: false }],
      ['mod+shift+Z', unlessTyping(redoEdit), { preventDefault: false }],
      ['mod+Y', unlessTyping(redoEdit), { preventDefault: false }],
    ],
    [],
  )

  return (
    <AppShell
      header={{ height: twoRows ? 84 : 50 }}
      navbar={{ width: 52, breakpoint: 0 }}
      aside={{
        width: 340,
        breakpoint: 'sm',
        collapsed: { desktop: !inspectorOpen, mobile: !inspectorOpen },
      }}
      footer={{ height: 28 }}
      transitionDuration={0}
      padding={0}
    >
      <AppShell.Header className="shell-section">
        <TopBar />
      </AppShell.Header>
      <AppShell.Navbar className="shell-section">
        <ToolRail />
      </AppShell.Navbar>
      <AppShell.Main>
        <div className={logOpen ? 'stage log-open' : 'stage'}>
          <MatViewport />
          <div className="stage-dock">
            <TransmitBar />
            {simulating && <CutSimulatorBar />}
          </div>
          {logOpen && <LogPanel />}
          {dragging && (
            <div className="drop-cover">
              <Text fw={600}>Drop an .svg or .webcut.json file</Text>
            </div>
          )}
        </div>
      </AppShell.Main>
      <AppShell.Aside className="shell-section">
        <InspectorDrawer />
      </AppShell.Aside>
      <AppShell.Footer className="shell-section">
        <StatusBar />
      </AppShell.Footer>
      <SerialConnectDialog />
      <SendCutDialog />
      <Notices />
    </AppShell>
  )
}
