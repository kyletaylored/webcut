import { Anchor, Group, Modal, Stack, Text } from '@mantine/core'
import { aboutLinks, versionLabel } from '../app/about'
import { studio, useStudio } from '../app/store'

export function AboutDialog() {
  const opened = useStudio((s) => s.dialog === 'about')
  return (
    <Modal opened={opened} onClose={() => studio.set({ dialog: null })} title="About webcut" centered>
      <Stack>
        <Text size="sm" className="mono">
          {versionLabel}
        </Text>
        <Text size="sm">
          An open-source vinyl cutting studio that runs entirely in your browser. Your artwork is not
          uploaded anywhere.
        </Text>
        <Group gap="lg">
          {aboutLinks.map(({ label, href }) => (
            <Anchor key={label} href={href} target="_blank" rel="noreferrer" size="sm">
              {label}
            </Anchor>
          ))}
        </Group>
        <Text size="xs" c="dimmed">
          Released under the MIT License, with no warranty. You are responsible for your cutter: stay
          with it while it runs.
        </Text>
      </Stack>
    </Modal>
  )
}
