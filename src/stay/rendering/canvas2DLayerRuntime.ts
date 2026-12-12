import type { SpatialFrame } from "./spatialFrame"
import type { DrawCanvasContext } from "../../types/canvas"
import type { CoordinateFrame } from "../coordinates/coordinateSystem"
import {
  resizeLayerSurface,
  type CanvasLayerSurface,
  type LayerSurfaceResize,
} from "./layerSurface"

/** @internal */
export type DrawCanvas2DFrame = (context: DrawCanvasContext, view: number) => SpatialFrame | undefined

function clearContext(
  context: DrawCanvasContext,
  width: number,
  height: number
) {
  context.save()
  try {
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, width, height)
  } finally {
    context.restore()
  }
}

/** @internal Owns the Canvas2D lifecycle of one existing canvas surface. */
export class Canvas2DLayerRuntime {
  readonly backend = "canvas2d"
  context!: DrawCanvasContext
  #spatial?: SpatialFrame

  get spatial() { return this.#spatial }

  discardSpatial(removed: (id: string, name: string) => boolean) {
    if (!this.#spatial) return
    this.#spatial.discard(removed)
    if (this.#spatial.empty) this.#spatial = undefined
  }

  constructor(
    readonly surface: CanvasLayerSurface,
    private readonly resolveConfiguredContext: (
      surface: CanvasLayerSurface
    ) => DrawCanvasContext | null,
    private readonly index: number
  ) {}

  resizeBackingStore(resize: LayerSurfaceResize) {
    this.#spatial = undefined
    resizeLayerSurface(this.surface, resize)
  }

  isDrawable() {
    return true
  }

  destroy() { this.#spatial = undefined }

  resolveContext() {
    const context = this.resolveConfiguredContext(this.surface)
    if (!context) {
      throw new Error(`Unable to get drawing context for layer ${this.index}`)
    }
    this.context = context
    return context
  }

  clear(context: DrawCanvasContext) {
    this.context = context
    this.#spatial = undefined
    clearContext(
      context,
      this.surface.width,
      this.surface.height
    )
  }

  withFrame(
    view: number,
    logicalWidth: number,
    logicalHeight: number,
    transform: CoordinateFrame["contentToView"],
    draw: DrawCanvas2DFrame
  ) {
    const context = this.context
    const backingScaleX = this.surface.width / logicalWidth
    const backingScaleY = this.surface.height / logicalHeight

    let spatial: SpatialFrame | undefined
    context.save()
    try {
      context.setTransform(1, 0, 0, 1, 0, 0)
      context.clearRect(0, 0, this.surface.width, this.surface.height)
      context.setTransform(
        backingScaleX * transform.scale,
        0,
        0,
        backingScaleY * transform.scale,
        backingScaleX * transform.offsetX,
        backingScaleY * transform.offsetY
      )
      spatial = draw(context, view)
    } finally {
      context.restore()
    }
    this.#spatial = spatial?.empty ? undefined : spatial
  }
}

/** @internal Preserves Canvas.clear() behavior for an unowned context. */
export function clearUnownedCanvas2DContext(
  context: DrawCanvasContext,
  width: number,
  height: number
) {
  clearContext(context, width, height)
}
