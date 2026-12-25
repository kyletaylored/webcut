import { createTheme, type MantineColorsTuple } from '@mantine/core'

const cyan: MantineColorsTuple = [
  '#e3fafc', '#c5f1f5', '#98e4eb', '#66d4df', '#3fc4d1',
  '#25aebd', '#14909e', '#107582', '#125d68', '#124b54',
]

/** Neutral graphite, a little cool, for the dark scheme's surfaces and text. */
const dark: MantineColorsTuple = [
  '#d5dadd', '#b3bbc0', '#8d979d', '#667077', '#3b444a',
  '#2c3439', '#1e2529', '#161b1e', '#101416', '#0b0e10',
]

export const theme = createTheme({
  primaryColor: 'cyan',
  primaryShade: { light: 7, dark: 7 },
  colors: { cyan, dark },
  defaultRadius: 'sm',
  fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
  fontFamilyMonospace: 'ui-monospace, "Cascadia Mono", Consolas, Menlo, monospace',
  components: {
    Tooltip: { defaultProps: { openDelay: 350, withArrow: true, fz: 'xs' } },
    NumberInput: { defaultProps: { size: 'xs' } },
    Select: { defaultProps: { size: 'xs', allowDeselect: false } },
    Switch: { defaultProps: { size: 'xs' } },
  },
})
