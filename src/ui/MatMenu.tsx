import { Menu } from '@mantine/core'
import {
  IconAdjustments,
  IconArrowBackUp,
  IconArrowForwardUp,
  IconBorderCorners,
  IconCircle,
  IconCopy,
  IconBoxMultiple1,
  IconGridDots,
  IconLayersIntersect2,
  IconLayersSubtract,
  IconLayersUnion,
  IconMaximize,
  IconRectangle,
  IconSelectAll,
  IconStack2,
  IconTrash,
  IconZoomScan,
} from '@tabler/icons-react'
import {
  addShape,
  combineSelection,
  duplicateShape,
  editRecipe,
  outlineSelection,
  redoEdit,
  removeSelectedEdits,
  requestFit,
  selectAll,
  selectShape,
  setIsolated,
  showEdit,
  undoEdit,
  useArtwork,
  useProject,
  useSelection,
  useStudio,
} from '../app/store'
import { assignLayer } from '../core/authoring'
import type { ShapeEdit } from '../core/edits'

export interface MatMenuRequest {
  /** Where it was asked for, in window pixels. */
  readonly x: number
  readonly y: number
  /** The same spot measured from the middle of the artwork, if shapes can be put there. */
  readonly place: Pick<ShapeEdit, 'rightMm' | 'upMm'> | null
}

export function MatMenu({ request, onClose }: { request: MatMenuRequest | null; onClose: () => void }) {
  return (
    <Menu
      opened={request !== null}
      onChange={(opened) => !opened && onClose()}
      position="right-start"
      offset={2}
      shadow="md"
      width={250}
      transitionProps={{ duration: 0 }}
      returnFocus={false}
    >
      <Menu.Target>
        <div aria-hidden style={{ position: 'fixed', left: request?.x ?? 0, top: request?.y ?? 0 }} />
      </Menu.Target>
      <Menu.Dropdown aria-label="Mat menu">{request && <Items place={request.place} />}</Menu.Dropdown>
    </Menu>
  )
}

function Items({ place }: Pick<MatMenuRequest, 'place'>) {
  const history = useStudio((s) => s.history)
  const simulating = useStudio((s) => s.simulating)
  const isolated = useStudio((s) => s.isolated)
  const shape = useStudio(selectShape)
  const picked = useStudio((s) => s.selection)
  const { recipe } = useProject()
  const artwork = useArtwork()
  const selection = useSelection()

  const edits = recipe.edits.filter(({ id }) => picked.includes(id))
  const canCombine =
    selection.length >= 2 &&
    artwork.polylines.every((line) => line.closed || !line.id || !selection.includes(line.id))
  const here = place ? ' here' : ''

  return (
    <>
      {!simulating && (
        <>
          {edits.length === 1 && (
            <Menu.Item leftSection={<IconAdjustments size={16} />} onClick={() => showEdit(edits[0]!.id)}>
              Edit settings
            </Menu.Item>
          )}
          {shape && (
            <Menu.Item leftSection={<IconCopy size={16} />} onClick={() => duplicateShape(shape)}>
              Duplicate
            </Menu.Item>
          )}
          {selection.length >= 2 && (
            <>
              <Menu.Item disabled={!canCombine} leftSection={<IconLayersUnion size={16} />} onClick={() => combineSelection('union')}>
                Union
              </Menu.Item>
              <Menu.Item disabled={!canCombine} leftSection={<IconLayersSubtract size={16} />} onClick={() => combineSelection('subtract')}>
                Subtract from the first
              </Menu.Item>
              <Menu.Item disabled={!canCombine} leftSection={<IconLayersIntersect2 size={16} />} onClick={() => combineSelection('intersect')}>
                Intersect
              </Menu.Item>
            </>
          )}
          {selection.length > 0 && recipe.layers.length > 1 && (
            <Menu.Sub>
              <Menu.Sub.Target>
                <Menu.Sub.Item leftSection={<IconStack2 size={16} />}>Move to layer</Menu.Sub.Item>
              </Menu.Sub.Target>
              <Menu.Sub.Dropdown>
                {recipe.layers.map(({ id, name }) => (
                  <Menu.Item key={id} onClick={() => editRecipe('change layer', assignLayer(recipe, selection, id))}>
                    {name}
                  </Menu.Item>
                ))}
              </Menu.Sub.Dropdown>
            </Menu.Sub>
          )}
          <Menu.Item leftSection={<IconBorderCorners size={16} />} onClick={() => outlineSelection()}>
            {selection.length > 0 ? 'Outline the selection' : 'Outline everything'}
          </Menu.Item>
          {edits.length > 0 && (
            <Menu.Item color="red" leftSection={<IconTrash size={16} />} rightSection="Del" onClick={removeSelectedEdits}>
              {edits.length === 1 ? 'Remove edit' : 'Remove edits'}
            </Menu.Item>
          )}
          <Menu.Divider />
          <Menu.Item leftSection={<IconCircle size={16} />} onClick={() => addShape('ellipse', place ?? undefined)}>
            Add circle{here}
          </Menu.Item>
          <Menu.Item leftSection={<IconRectangle size={16} />} onClick={() => addShape('rect', place ?? undefined)}>
            Add rectangle{here}
          </Menu.Item>
          <Menu.Item leftSection={<IconSelectAll size={16} />} onClick={selectAll}>
            Select all
          </Menu.Item>
          <Menu.Divider />
          <Menu.Item disabled={history.past.length === 0} leftSection={<IconArrowBackUp size={16} />} onClick={undoEdit}>
            Undo {history.past.at(-1)?.label}
          </Menu.Item>
          <Menu.Item disabled={history.future.length === 0} leftSection={<IconArrowForwardUp size={16} />} onClick={redoEdit}>
            Redo {history.future[0]?.label}
          </Menu.Item>
          <Menu.Divider />
        </>
      )}
      <Menu.Item
        leftSection={isolated ? <IconGridDots size={16} /> : <IconBoxMultiple1 size={16} />}
        rightSection="I"
        onClick={() => setIsolated(!isolated)}
      >
        {isolated ? 'Show the whole job' : 'Show one copy'}
      </Menu.Item>
      <Menu.Item leftSection={<IconZoomScan size={16} />} rightSection="F" onClick={() => requestFit('job')}>
        {isolated ? 'Fit view to the artwork' : 'Fit view to the job'}
      </Menu.Item>
      {!isolated && (
        <Menu.Item leftSection={<IconMaximize size={16} />} rightSection="Shift+F" onClick={() => requestFit('mat')}>
          Full roll width
        </Menu.Item>
      )}
    </>
  )
}
