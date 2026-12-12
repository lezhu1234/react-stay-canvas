import type { ViewPoint } from "../../types/coordinates"
import type { SpatialHit, SpatialSurface } from "../../types/shapes"
import type { CoordinateFrame } from "../coordinates/coordinateSystem"
import { placementToLocalPoint, type ChildPlacementRuntime } from "../placements/childPlacement"
import { viewRay } from "../webgl2/projection"
import type { RenderItem } from "./renderPlan"

interface PresentedPart extends SpatialSurface {
  readonly childId: string
  readonly shapeName: string
  readonly placement: ChildPlacementRuntime
}

export type RecordSpatialPart = (part: PresentedPart) => void

// Resolve the placement and identity at draw time. A reusable camera matrix or
// viewport may be changed by the author as soon as the drawing callback returns.
export function spatialPresenter({ child, shapeName }: RenderItem, record: RecordSpatialPart) {
  const placement = child.getDrawPlacement()
  const childId = child.id
  return ({ viewProjection, viewport, intersect }: SpatialSurface) => record({
    childId, shapeName, placement, intersect,
    viewProjection: viewProjection.slice(),
    viewport: { ...viewport },
  })
}

/** One successful Canvas2D pass. Separate composited surfaces use painter order. */
export class SpatialFrame {
  readonly parts: PresentedPart[] = []

  constructor(
    private readonly transform: CoordinateFrame["contentToView"],
    private readonly width: number,
    private readonly height: number
  ) {}

  discard(removed: (childId: string, shapeName: string) => boolean) {
    let keep = 0
    for (const part of this.parts) {
      if (!removed(part.childId, part.shapeName)) this.parts[keep++] = part
    }
    this.parts.length = keep
  }

  pick({ x, y }: ViewPoint, view: number, layer: number): SpatialHit | undefined {
    if (x < 0 || y < 0 || x > this.width || y > this.height) return
    const { offsetX, offsetY, scale } = this.transform
    const content = { x: (x - offsetX) / scale, y: (y - offsetY) / scale }
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const part = this.parts[i]
      const local = placementToLocalPoint(part.placement, content)
      if (!local) continue
      const rect = part.viewport
      if (local.x < rect.x || local.x > rect.x + rect.width ||
          local.y < rect.y || local.y > rect.y + rect.height) continue
      const ray = viewRay(part.viewProjection, rect, local)
      if (!ray) continue
      const world = part.intersect(ray)
      if (world) return { childId: part.childId, shapeName: part.shapeName, view, layer, world }
    }
  }
}
