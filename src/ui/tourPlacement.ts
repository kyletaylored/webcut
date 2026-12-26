/** Where the tour card goes, in screen pixels. */

export interface Box {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

type Size = Pick<Box, 'width' | 'height'>

/** Space between the card and its target, and between the card and the window's edge. */
const GAP = 14

const clamp = (value: number, max: number) => Math.max(GAP, Math.min(value, max - GAP))

/** Puts the card beside its target, or over a target that leaves no room around it. */
export function placeCard(target: Box | null, card: Size, view: Size): { left: number; top: number } {
  const centered = { left: (view.width - card.width) / 2, top: (view.height - card.height) / 2 }
  const at = ({ left, top }: { left: number; top: number }) => ({
    left: clamp(left, view.width - card.width),
    top: clamp(top, view.height - card.height),
  })
  if (!target) return at(centered)
  const right = target.left + target.width
  const bottom = target.top + target.height
  const middle = { left: target.left + (target.width - card.width) / 2, top: target.top + 24 }
  const places = [
    { fits: bottom + card.height + 2 * GAP <= view.height, left: middle.left, top: bottom + GAP },
    { fits: right + card.width + 2 * GAP <= view.width, left: right + GAP, top: middle.top },
    { fits: target.left - card.width - 2 * GAP >= 0, left: target.left - card.width - GAP, top: middle.top },
    { fits: target.top - card.height - 2 * GAP >= 0, left: middle.left, top: target.top - card.height - GAP },
  ]
  return at(places.find((place) => place.fits) ?? { left: middle.left, top: bottom - card.height - 2 * GAP })
}
