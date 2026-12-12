import type {
  CanvasLayerConfig,
  CanvasSurfaceMetrics,
  DrawCanvasContext,
  OffscreenCanvasLayerConfig,
  OffscreenCanvasSurfaceOptions,
} from "./types/canvas"
import type { ContentPoint, ViewPoint } from "./types/coordinates"
import type { SpatialHit } from "./types/shapes"
import type { SpatialFrame } from "./stay/rendering/spatialFrame"
import type { Rect } from "./types/geometry"
import { clientToView, type CoordinateFrame, type SurfaceMetrics } from "./stay/coordinates/coordinateSystem"
import { clearUnownedCanvas2DContext, type DrawCanvas2DFrame } from "./stay/rendering/canvas2DLayerRuntime"
import {
  createLayerRuntime,
  createOffscreenLayerRuntime,
  type LayerRuntime,
} from "./stay/rendering/layerRuntime"
import {
  createDOMSurfacePlatform,
  createOffscreenSurfacePlatform,
  type CanvasLayerSurface,
  type CanvasSurfacePlatform,
} from "./stay/rendering/layerSurface"
import { parseLayer } from "./utils/stage"
import type { Mesh } from "./stay/webgl2/mesh"

type CanvasRenderContext = DrawCanvasContext | WebGL2RenderingContext

interface OffscreenView {
  readonly surfaces: OffscreenCanvas[]
  readonly metrics: CanvasSurfaceMetrics
  readonly options?: OffscreenCanvasSurfaceOptions
}

interface OffscreenCanvasInitialization extends OffscreenView {
  readonly layerConfigs: OffscreenCanvasLayerConfig[]
  readonly additionalViews?: readonly OffscreenView[]
}

export class Canvas {
  contexts: CanvasRenderContext[]
  height: number
  status: string
  width: number
  bound: Rect
  private readonly surfacePlatforms: readonly CanvasSurfacePlatform[]
  private readonly layerViews: readonly number[]
  private readonly surfaces: readonly CanvasLayerSurface[]
  private readonly layerRuntimes: LayerRuntime[]
  private layerInvalidationListener?: (layerIndex: number) => void

  constructor(
    layers: HTMLCanvasElement[],
    layerConfigs: CanvasLayerConfig[],
    width: number,
    height: number
  )
  /** @internal Construct OffscreenCanvas through Canvas.createOffscreen(). */
  constructor(initialization: OffscreenCanvasInitialization)
  constructor(
    layersOrInitialization: HTMLCanvasElement[] | OffscreenCanvasInitialization,
    domLayerConfigs?: CanvasLayerConfig[],
    domWidth?: number,
    domHeight?: number
  ) {
    let layerConfigs: readonly (CanvasLayerConfig | OffscreenCanvasLayerConfig)[]
    let createRuntime: (surface: CanvasLayerSurface, index: number) => LayerRuntime
    const invalidate = (index: number) => this.layerInvalidationListener?.(index)
    if (Array.isArray(layersOrInitialization)) {
      this.surfacePlatforms = [createDOMSurfacePlatform(layersOrInitialization)]
      const domConfigs = domLayerConfigs ?? []
      layerConfigs = domConfigs
      this.width = domWidth ?? 0
      this.height = domHeight ?? 0
      createRuntime = (_, index) => createLayerRuntime(
        layersOrInitialization[index], domConfigs[index], index, () => invalidate(index)
      )
    } else {
      const { additionalViews = [], metrics, layerConfigs: offscreenConfigs } = layersOrInitialization
      const views = [layersOrInitialization, ...additionalViews]
      this.surfacePlatforms = views.map(({ surfaces, metrics: viewMetrics, options }) =>
        createOffscreenSurfacePlatform(surfaces, viewMetrics, options)
      )
      layerConfigs = offscreenConfigs
      this.width = metrics.logicalWidth
      this.height = metrics.logicalHeight
      createRuntime = (surface, index) => createOffscreenLayerRuntime(
        surface as OffscreenCanvas, offscreenConfigs[index], index, () => invalidate(index)
      )
    }
    this.surfaces = this.surfacePlatforms.flatMap((platform) => platform.surfaces)
    this.layerViews = this.surfacePlatforms.flatMap((platform, view) => platform.surfaces.map(() => view))

    if (this.surfacePlatforms.some((platform) => platform.surfaces.length === 0)) {
      throw new Error("Canvas must have at least one layer")
    }
    if (layerConfigs.length !== this.surfaces.length) {
      throw new Error("Canvas layer configuration count must match its elements")
    }
    const layerRuntimes: LayerRuntime[] = []
    try {
      this.surfaces.forEach((surface, index) => {
        layerRuntimes.push(createRuntime(surface, index))
      })
    } catch (error) {
      layerRuntimes.forEach((layer) => layer.destroy())
      throw error
    }
    this.layerRuntimes = layerRuntimes
    this.status = "default"
    this.contexts = []

    this.bound = {
      x: 0,
      y: 0,
      width: this.width,
      height: this.height,
    }

    try {
      this.init()
    } catch (error) {
      this.layerRuntimes.forEach((layer) => layer.destroy())
      throw error
    }
  }

  static createOffscreen(
    surfaces: OffscreenCanvas[],
    layerConfigs: OffscreenCanvasLayerConfig[],
    metrics: CanvasSurfaceMetrics,
    options?: OffscreenCanvasSurfaceOptions,
    additionalViews?: readonly OffscreenView[]
  ) {
    return new Canvas({ surfaces, layerConfigs, metrics, options, additionalViews })
  }

  /** DOM elements are intentionally unavailable to an OffscreenCanvas owner. */
  get layers(): HTMLCanvasElement[] {
    if (this.surfacePlatforms[0].kind !== "dom") {
      throw new Error("DOM canvas layers are unavailable for an OffscreenCanvas runtime")
    }
    return this.surfacePlatforms[0].surfaces as HTMLCanvasElement[]
  }

  resolveLayer(layer?: number): number {
    const primary = this.surfacePlatforms[0].surfaces.length
    return parseLayer(layer === undefined || layer < 0 ? primary : this.layerCount, layer)
  }

  get layerCount() {
    return this.layerRuntimes.length
  }

  get x(): number {
    return this.getSurfaceMetrics().clientRect.left
  }
  get y(): number {
    return this.getSurfaceMetrics().clientRect.top
  }

  clientToCanvasPoint(clientX: number, clientY: number): ViewPoint {
    const { clientRect } = this.getSurfaceMetrics()
    return clientToView({ x: clientX, y: clientY }, {
      clientRect,
      logicalWidth: this.width,
      logicalHeight: this.height,
    })
  }

  public clear(context: DrawCanvasContext) {
    const layerRuntime = this.layerRuntimes[this.contexts.indexOf(context)]
    if (layerRuntime?.backend === "canvas2d") {
      layerRuntime.clear(context)
      return
    }
    clearUnownedCanvas2DContext(context, this.width, this.height)
  }

  getSurfaceMetrics(view = 0): SurfaceMetrics {
    return this.#platform(view).getMetrics(this.width, this.height)
  }

  getLayerView(layerIndex: number): number {
    return this.layerViews[layerIndex]
  }

  getLayerSurfaceSize(
    layerIndex: number
  ): Readonly<{ width: number; height: number }> {
    const surface = this.surfaces[layerIndex]
    if (!surface) throw new RangeError(`Layer ${layerIndex} does not exist`)
    return { width: surface.width, height: surface.height }
  }

  setCursor(cursor: string, view = 0) {
    this.#platform(view).setCursor(cursor)
  }

  #platform(view: number): CanvasSurfacePlatform {
    const platform = this.surfacePlatforms[view]
    if (!platform) throw new RangeError(`Canvas view ${view} does not exist`)
    return platform
  }

  withLayerFrame(
    layerIndex: number,
    transform: { offsetX: number; offsetY: number; scale: number },
    draw: (context: DrawCanvasContext) => void
  ) {
    this.renderLayerFrame(layerIndex, transform, (context) => {
      draw(context)
      return undefined
    })
  }

  /** @internal Only the renderer supplies spatial records for a layer pass. */
  renderLayerFrame(
    layerIndex: number,
    transform: CoordinateFrame["contentToView"],
    draw: DrawCanvas2DFrame
  ) {
    const runtime = this.layerRuntimes[layerIndex]
    if (runtime.backend !== "canvas2d") {
      throw new Error(`Layer ${layerIndex} is not a Canvas2D layer`)
    }
    const view = this.getLayerView(layerIndex)
    const metrics = view === 0 ? undefined : this.getSurfaceMetrics(view)
    runtime.withFrame(
      view,
      metrics?.logicalWidth ?? this.width,
      metrics?.logicalHeight ?? this.height,
      transform,
      draw
    )
  }

  /** @internal Resolve content coordinates only in views with spatial parts. */
  pickSpatialAtContent(point: ContentPoint, view = 0) {
    return this.pickSpatial((frame) => frame.coordinates.contentToView(
      point, frame.coordinates.getFrame(this.getSurfaceMetrics(view))
    ), view)
  }

  /** @internal Each input queries the uppermost painted surfaces first. */
  pickSpatial(point: ViewPoint | ((frame: SpatialFrame) => ViewPoint), view = 0): SpatialHit | undefined {
    for (let layer = this.layerCount - 1; layer >= 0; layer--) {
      const runtime = this.layerRuntimes[layer]
      if (runtime.backend !== "canvas2d" || !runtime.spatial || this.layerViews[layer] !== view) continue
      if (typeof point === "function") point = point(runtime.spatial)
      const hit = runtime.spatial.pick(point, view, layer)
      if (hit) return hit
    }
  }

  /** @internal Removal ends pick eligibility even before the next paint. */
  discardSpatial(removed: (childId: string, shapeName: string) => boolean) {
    for (const runtime of this.layerRuntimes) {
      if (runtime.backend === "canvas2d") runtime.discardSpatial(removed)
    }
  }

  getLayerBackend(layerIndex: number) {
    return this.layerRuntimes[layerIndex].backend
  }

  renderWebGL2Layer(layerIndex: number, meshes: readonly Mesh[]) {
    const runtime = this.layerRuntimes[layerIndex]
    if (runtime.backend !== "webgl2") {
      throw new Error(`Layer ${layerIndex} is not a WebGL2 layer`)
    }
    runtime.render(meshes)
  }

  isLayerDrawable(layerIndex: number) {
    return this.layerRuntimes[layerIndex].isDrawable()
  }

  setLayerInvalidationListener(listener: (layerIndex: number) => void) {
    this.layerInvalidationListener = listener
  }

  init() {
    this.#resizeSurfaces(this.width, this.height, 0)
    for (let view = 1; view < this.surfacePlatforms.length; view++) {
      const { logicalWidth, logicalHeight } = this.getSurfaceMetrics(view)
      this.#resizeSurfaces(logicalWidth, logicalHeight, view)
    }
  }

  resize(width: number, height: number) {
    if (this.surfacePlatforms[0].kind === "offscreen") {
      throw new Error("Resize an OffscreenCanvas runtime with resizeFromSurfaceMetrics()")
    }
    this.#resizeSurfaces(width, height, 0)
  }

  resizeFromSurfaceMetrics(metrics: CanvasSurfaceMetrics, view = 0) {
    const platform = this.#platform(view)
    if (platform.kind !== "offscreen") {
      throw new Error("DOM canvas metrics are measured during resize()")
    }
    platform.updateMetrics(metrics)
    this.#resizeSurfaces(metrics.logicalWidth, metrics.logicalHeight, view)
  }

  updateSurfaceMetrics(metrics: CanvasSurfaceMetrics, view = 0) {
    const platform = this.#platform(view)
    if (platform.kind !== "offscreen") {
      throw new Error("DOM canvas metrics are measured from its rendered element")
    }
    const current = this.getSurfaceMetrics(view)
    const sizeChanged =
      current.logicalWidth !== metrics.logicalWidth ||
      current.logicalHeight !== metrics.logicalHeight ||
      current.backingWidth !== metrics.backingWidth ||
      current.backingHeight !== metrics.backingHeight
    platform.updateMetrics(metrics)
    if (sizeChanged) {
      this.#resizeSurfaces(metrics.logicalWidth, metrics.logicalHeight, view)
    }
  }

  #resizeSurfaces(width: number, height: number, view: number) {
    if (view === 0) {
      this.width = width
      this.height = height
      this.bound = { x: 0, y: 0, width, height }
    }

    const resize = this.#platform(view).getResize(width, height)
    const first = this.layerViews.indexOf(view)
    const end = first + this.#platform(view).surfaces.length
    for (let index = first; index < end; index++) {
      this.layerRuntimes[index].resizeBackingStore(resize)
    }
    // Resize resets backing stores. Reuse each affected layer's context resolver.
    for (let index = first; index < end; index++) {
      this.contexts[index] = this.layerRuntimes[index].resolveContext()
    }
    for (let index = first; index < end; index++) {
      this.layerInvalidationListener?.(index)
    }
  }

  destroy() {
    this.layerInvalidationListener = undefined
    this.layerRuntimes.forEach((layer) => layer.destroy())
  }
}

export default Canvas
