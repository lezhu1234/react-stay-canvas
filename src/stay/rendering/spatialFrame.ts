import { BACK_DRAW } from "../../shapes/instantShape"
import type { DrawCanvasContext } from "../../types/canvas"
import type { ContentPoint, ViewPoint } from "../../types/coordinates"
import type { PointType, Rect } from "../../types/geometry"
import type { SpatialHit, SpatialSurface } from "../../types/shapes"
import type { CoordinateFrame, CoordinateSystem } from "../coordinates/coordinateSystem"
import { placementToLocalPoint, type ChildPlacementRuntime } from "../placements/childPlacement"
import { viewRay } from "../webgl2/projection"
import type { RenderItem } from "./renderPlan"

interface PresentedPart extends SpatialSurface {
  readonly childId: string
  readonly shapeName: string
  readonly placement: ChildPlacementRuntime
}

export type RecordSpatialPart = (part: PresentedPart, behind: boolean) => void

// Resolve the placement and identity at draw time. A reusable camera matrix or
// viewport may be changed by the author as soon as the drawing callback returns.
export function spatialPresenter(
  { child, shapeName }: RenderItem,
  record: RecordSpatialPart,
  context: DrawCanvasContext
) {
  const placement = child.getDrawPlacement()
  const childId = child.id
  return ({ viewProjection, viewport, intersect }: SpatialSurface) => record({
    childId, shapeName, placement, intersect,
    viewProjection: viewProjection.slice(),
    viewport: { ...viewport },
  }, context.globalCompositeOperation === BACK_DRAW)
}

export interface ProjectedPresentation {
  readonly item: RenderItem
  readonly record: RecordSpatialPart
}

// A projected item first composites its parts on an isolated raster. Stacking
// the completed raster behind the layer must not reverse its internal order.
export function projectedPresenter({ item, record }: ProjectedPresentation, context: DrawCanvasContext) {
  const behind = item.shape.globalConfig.gco === BACK_DRAW
  const forward: PresentedPart[] = []
  const reverse: PresentedPart[] = []
  const collect: RecordSpatialPart = (part, localBehind) => {
    const stack = localBehind === behind ? forward : reverse
    stack.push(part)
  }
  return {
    presentSpatial: spatialPresenter(item, collect, context),
    commit() {
      for (let i = reverse.length - 1; i >= 0; i--) record(reverse[i], behind)
      for (const part of forward) record(part, behind)
    },
  }
}

function inViewport({ x, y }: PointType, rect: Rect) {
  return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height
}

function intersectPart(part: PresentedPart, content: ContentPoint) {
  const local = placementToLocalPoint(part.placement, content)
  if (!local || !inViewport(local, part.viewport)) return
  const ray = viewRay(part.viewProjection, part.viewport, local)
  return ray && part.intersect(ray)
}

/** One successful Canvas2D pass. Separate composited surfaces use painter order. */
export class SpatialFrame {
  private readonly front: PresentedPart[] = []
  private readonly back: PresentedPart[] = []

  get empty() { return !this.front.length && !this.back.length }

  add(part: PresentedPart, behind: boolean) {
    const stack = behind ? this.back : this.front
    stack.push(part)
  }

  constructor(
    readonly coordinates: CoordinateSystem,
    private readonly frame: CoordinateFrame
  ) {}

  discard(removed: (childId: string, shapeName: string) => boolean) {
    for (const stack of [this.front, this.back]) {
      let keep = 0
      for (const part of stack) {
        if (!removed(part.childId, part.shapeName)) stack[keep++] = part
      }
      stack.length = keep
    }
  }

  pick(point: ViewPoint, view: number, layer: number): SpatialHit | undefined {
    if (!inViewport(point, this.frame.viewBounds)) return
    const content = this.coordinates.viewToContent(point, this.frame)
    // Front draws cover prior draws. Back draws only fill uncovered pixels.
    const hit = (part: PresentedPart) => {
      const world = intersectPart(part, content)
      if (world) return { childId: part.childId, shapeName: part.shapeName, view, layer, world }
    }
    for (let i = this.front.length - 1; i >= 0; i--) {
      const result = hit(this.front[i])
      if (result) return result
    }
    for (const part of this.back) {
      const result = hit(part)
      if (result) return result
    }
  }
}
