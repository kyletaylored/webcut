import { ActionIcon, Divider, Popover, Stack, Text, Tooltip } from '@mantine/core'
import {
  IconArrowsMove,
  IconBorderOuter,
  IconFlipVertical,
  IconGridDots,
  IconLayoutDistributeHorizontal,
  IconListNumbers,
  IconMaximize,
  IconRoute,
  IconZoomScan,
  type Icon,
} from '@tabler/icons-react'
import { editRecipe, requestFit, studio, useProject, useStudio } from '../app/store'
import { GridFields } from './fields'

interface RailButtonProps {
  icon: Icon
  label: string
  active?: boolean
  disabled?: boolean
  onClick: () => void
}

function RailButton({ icon: Glyph, label, active, disabled, onClick }: RailButtonProps) {
  return (
    <Tooltip label={label} position="right">
      <ActionIcon
        className="rail-button"
        size={36}
        variant={active ? 'light' : 'subtle'}
        color={active ? 'cyan' : 'gray'}
        aria-label={label}
        {...(active === undefined ? {} : { 'aria-pressed': active })}
        // A truly disabled button would hide the tooltip that explains why.
        data-disabled={disabled || undefined}
        aria-disabled={disabled || undefined}
        onClick={disabled ? undefined : onClick}
      >
        <Glyph size={20} stroke={1.6} />
      </ActionIcon>
    </Tooltip>
  )
}

export function ToolRail() {
  const { transform, weeding, grid } = useProject().recipe
  const transformTool = useStudio((s) => s.transformTool)
  const showOrder = useStudio((s) => s.showOrder)
  const showTravel = useStudio((s) => s.showTravel)
  const copies = grid.rows * grid.columns
  const weedLines = weeding.lines.betweenRows || weeding.lines.betweenColumns

  return (
    <Stack align="center" gap={4} py={8} role="toolbar" aria-orientation="vertical" aria-label="Tools">
      <RailButton
        icon={IconArrowsMove}
        label="Select and transform: drag, scale or rotate"
        active={transformTool}
        onClick={() => studio.set({ transformTool: !transformTool })}
      />
      <Popover position="right-start" withArrow trapFocus shadow="md" width={250}>
        <Popover.Target>
          <Tooltip label="Grid: step and repeat" position="right">
            <ActionIcon
              size={36}
              variant={copies > 1 ? 'light' : 'subtle'}
              color={copies > 1 ? 'cyan' : 'gray'}
              aria-label="Grid: step and repeat"
            >
              <IconGridDots size={20} stroke={1.6} />
            </ActionIcon>
          </Tooltip>
        </Popover.Target>
        <Popover.Dropdown>
          <Text size="sm" fw={600} mb="xs">
            Step and repeat
          </Text>
          <GridFields />
        </Popover.Dropdown>
      </Popover>
      <RailButton
        icon={IconFlipVertical}
        label="Mirror X, for heat-transfer media"
        active={transform.mirrorX}
        onClick={() => editRecipe('mirror', { transform: { mirrorX: !transform.mirrorX } })}
      />
      <Divider w={24} my={4} />
      <RailButton
        icon={IconBorderOuter}
        label="Weeding box"
        active={weeding.box.enabled}
        onClick={() => editRecipe('weeding box', { weedBox: { enabled: !weeding.box.enabled } })}
      />
      <RailButton
        icon={IconLayoutDistributeHorizontal}
        label={copies > 1 || weedLines ? 'Weeding lines between copies' : 'Weeding lines need more than one copy'}
        active={weedLines}
        disabled={copies === 1 && !weedLines}
        onClick={() =>
          editRecipe('weeding lines', {
            weedLines: { betweenRows: !weedLines, betweenColumns: !weedLines },
          })
        }
      />
      <Divider w={24} my={4} />
      <RailButton
        icon={IconListNumbers}
        label="Show cut order"
        active={showOrder}
        onClick={() => studio.set({ showOrder: !showOrder })}
      />
      <RailButton
        icon={IconRoute}
        label="Show blade-up travel"
        active={showTravel}
        onClick={() => studio.set({ showTravel: !showTravel })}
      />
      <Divider w={24} my={4} />
      <RailButton icon={IconZoomScan} label="Fit view to the job" onClick={() => requestFit('job')} />
      <RailButton
        icon={IconMaximize}
        label="Reset zoom to the full roll width"
        onClick={() => requestFit('mat')}
      />
    </Stack>
  )
}
