import { ActionIcon, Divider, Menu, Popover, Stack, Text, Tooltip } from '@mantine/core'
import {
  IconArrowsMove,
  IconBorderCorners,
  IconBorderOuter,
  IconFlipVertical,
  IconBoxMultiple1,
  IconGridDots,
  IconLayersIntersect2,
  IconLayersSubtract,
  IconLayersUnion,
  IconLayoutBoard,
  IconLayoutDistributeHorizontal,
  IconListNumbers,
  IconMaximize,
  IconRoute,
  IconShape,
  IconZoomScan,
  type Icon,
} from '@tabler/icons-react'
import {
  addShape,
  combineSelection,
  editRecipe,
  outlineSelection,
  requestFit,
  setIsolated,
  studio,
  toggleNest,
  useArtwork,
  useProject,
  useSelection,
  useStudio,
} from '../app/store'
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

/** Boolean operations and outlines. The Edit tab has their settings. */
function EditTools() {
  const artwork = useArtwork()
  const selection = useSelection()
  const canCombine =
    selection.length >= 2 &&
    artwork.polylines.every((line) => line.closed || !line.id || !selection.includes(line.id))
  const label = canCombine ? 'Combine selected paths' : 'Combine: Shift-click two or more closed paths first'
  return (
    <>
      <Menu position="right-start" withArrow shadow="md">
        <Menu.Target>
          <Tooltip label={label} position="right">
            <ActionIcon size={36} variant="subtle" color="gray" aria-label="Combine paths">
              <IconLayersUnion size={20} stroke={1.6} />
            </ActionIcon>
          </Tooltip>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item disabled={!canCombine} leftSection={<IconLayersUnion size={16} />} onClick={() => combineSelection('union')}>
            Union
          </Menu.Item>
          <Menu.Item disabled={!canCombine} leftSection={<IconLayersSubtract size={16} />} onClick={() => combineSelection('subtract')}>
            Subtract from the first
          </Menu.Item>
          <Menu.Item disabled={!canCombine} leftSection={<IconLayersIntersect2 size={16} />} onClick={() => combineSelection('intersect')}>
            Intersect
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
      <RailButton
        icon={IconBorderCorners}
        label={selection.length > 0 ? 'Outline the selection' : 'Outline everything with a border'}
        onClick={() => outlineSelection()}
      />
      <Menu position="right-start" withArrow shadow="md">
        <Menu.Target>
          <Tooltip label="Add a circle or rectangle" position="right">
            <ActionIcon size={36} variant="subtle" color="gray" aria-label="Add a shape">
              <IconShape size={20} stroke={1.6} />
            </ActionIcon>
          </Tooltip>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item onClick={() => addShape('ellipse')}>Circle</Menu.Item>
          <Menu.Item onClick={() => addShape('rect')}>Rectangle</Menu.Item>
        </Menu.Dropdown>
      </Menu>
    </>
  )
}

export function ToolRail() {
  const { transform, weeding, grid, nest } = useProject().recipe
  const transformTool = useStudio((s) => s.transformTool)
  const isolated = useStudio((s) => s.isolated)
  const showOrder = useStudio((s) => s.showOrder)
  const showTravel = useStudio((s) => s.showTravel)
  const copies = nest.enabled ? 1 : grid.rows * grid.columns
  const weedLines = weeding.lines.betweenRows || weeding.lines.betweenColumns

  return (
    <Stack className="tool-rail" align="center" gap={4} py={8} role="toolbar" aria-orientation="vertical" aria-label="Tools">
      <RailButton
        icon={IconArrowsMove}
        label="Select and transform: click a path, or drag, scale and rotate"
        active={transformTool}
        onClick={() => studio.set({ transformTool: !transformTool })}
      />
      <RailButton
        icon={IconBoxMultiple1}
        label={isolated ? 'Go back to the whole job (I)' : 'Show one copy on its own to edit it (I)'}
        active={isolated}
        onClick={() => setIsolated(!isolated)}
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
          {nest.enabled ? (
            <Text size="sm" c="dimmed">
              Auto-nesting is arranging the copies. Turn it off to use a grid.
            </Text>
          ) : (
            <GridFields />
          )}
        </Popover.Dropdown>
      </Popover>
      <RailButton
        icon={IconLayoutBoard}
        label={nest.enabled ? 'Auto-nest is on' : 'Auto-nest: pack copies closely'}
        active={nest.enabled}
        onClick={() => {
          if (toggleNest() && !nest.enabled) studio.set({ inspectorOpen: true, inspectorTab: 'job' })
        }}
      />
      <RailButton
        icon={IconFlipVertical}
        label="Mirror X, for heat-transfer media"
        active={transform.mirrorX}
        onClick={() => editRecipe('mirror', { transform: { mirrorX: !transform.mirrorX } })}
      />
      <Divider w={24} my={4} />
      <EditTools />
      <Divider w={24} my={4} />
      <RailButton
        icon={IconBorderOuter}
        label="Weeding box"
        active={weeding.box.enabled}
        onClick={() => editRecipe('weeding box', { weedBox: { enabled: !weeding.box.enabled } })}
      />
      <RailButton
        icon={IconLayoutDistributeHorizontal}
        label={
          nest.enabled
            ? 'Weeding lines need a grid'
            : copies > 1 || weedLines
              ? 'Weeding lines between copies'
              : 'Weeding lines need more than one copy'
        }
        active={weedLines && !nest.enabled}
        disabled={nest.enabled || (copies === 1 && !weedLines)}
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
      <RailButton icon={IconZoomScan} label="Fit view to the job (F)" onClick={() => requestFit('job')} />
      <RailButton
        icon={IconMaximize}
        label="Reset zoom to the full roll width (Shift+F)"
        onClick={() => requestFit('mat')}
      />
    </Stack>
  )
}
