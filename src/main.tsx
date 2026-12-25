import '@mantine/core/styles.css'
import './ui/studio.css'
import { localStorageColorSchemeManager, MantineProvider } from '@mantine/core'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { installShortcuts } from './app/shortcuts'
import { theme } from './ui/theme'

// Other pages on the same domain share localStorage, so use a key of our own.
const colorSchemeManager = localStorageColorSchemeManager({ key: 'webcut.color-scheme' })

installShortcuts()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MantineProvider
      theme={theme}
      defaultColorScheme="dark"
      colorSchemeManager={colorSchemeManager}
    >
      <App />
    </MantineProvider>
  </StrictMode>,
)
