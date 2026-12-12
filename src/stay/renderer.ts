import { Canvas } from "../canvas"
import type { DrawReturn, StayDrawProps } from "../types/tools"
import {
  isStayInstantChild,
  isStayWebGLChild,
  type StayChild,
  stayChildLayers,
} from "./children/stayChild"
import {
  CoordinateSystem,
  type CoordinateFrame,
} from "./coordinates/coordinateSystem"
import { executeCanvas2DRenderPlan } from "./rendering/canvas2DExecutor"
import { resolveCanvas2DProjectiveQuality } from "./rendering/canvas2DProjectiveQuality"
import { createLayerRenderPlan } from "./rendering/renderPlan"
import { SpatialFrame } from "./rendering/spatialFrame"
import { ChildLayerScheduler } from "./rendering/childLayerScheduler"

interface DrawLayer {
  forceUpdate: boolean
}

interface FrameAction {
  run: (frame: number, now: number) => void
  reject: (error: unknown) => void
}

export interface RendererFrameClock {
  now(): number
  requestFrame(callback: (frameTime: number) => void): number
  cancelFrame(frameId: number): void
}

function globalRendererFrameClock(): RendererFrameClock {
  return {
    now: () => globalThis.performance.now(),
    requestFrame: (callback) => globalThis.requestAnimationFrame(callback),
    cancelFrame: (frameId) => globalThis.cancelAnimationFrame(frameId),
  }
}

// Owns the render loop, per-layer dirty tracking, the layer draw pass, and the
// nextTick queue. Extracted from Stay so "rendering" is one focused concern.
// Reads the children to paint via an injected provider (the non-root children).
export class Renderer {
  #frameId: number | undefined
  #layers: DrawLayer[]
  #nextTick: (() => void)[] = []
  #running = false
  #frameNumber = 0
  #frameActions: FrameAction[] = []
  #lastRenderedFrames: CoordinateFrame[] = []
  readonly #childLayers = new ChildLayerScheduler(stayChildLayers)

  constructor(
    private readonly root: Canvas,
    private readonly getRenderChildren: () => StayChild[],
    coordinates: CoordinateSystem,
    private readonly beforeFrame: (now: number) => void = () => {},
    private readonly frameClock: RendererFrameClock = globalRendererFrameClock(),
    private readonly coordinatesForView: (view: number) => CoordinateSystem = () => coordinates,
    private readonly isRemovedPart: (id: string, name: string) => boolean = () => false
  ) {
    this.#layers = Array.from(
      { length: root.layerCount },
      () => ({ forceUpdate: false })
    )
  }

  forceUpdateLayer(layerIndex: number) {
    this.#layers[layerIndex].forceUpdate = true
  }

  // Force every layer to repaint on the next draw — the honest replacement for
  // the old dead `draw({ forceDraw })` flag. Used by refresh()/progress().
  forceUpdateAllLayers() {
    for (let layerIndex = 0; layerIndex < this.root.layerCount; layerIndex++) {
      this.forceUpdateLayer(layerIndex)
    }
  }

  nextTick(fn: () => void) {
    this.#nextTick.push(fn)
  }

  // Repaints only the layers flagged dirty (own forceUpdate, or a child's
  // updatedLayers), clearing + redrawing each such layer's own canvas.
  draw({ now = Date.now(), beforeDrawCallback, afterDrawCallback }: StayDrawProps): DrawReturn {
    beforeDrawCallback?.()

    const frames: CoordinateFrame[] = []
    const dirtyLayers = this.#layers.map((layer, layerIndex) => {
      const view = this.root.getLayerView(layerIndex)
      const frame = frames[view] ??= this.coordinatesForView(view).getFrame(
        this.root.getSurfaceMetrics(view)
      )
      const viewportChanged = frame !== this.#lastRenderedFrames[view]
      const dirty = layer.forceUpdate || (
        viewportChanged && this.root.getLayerBackend(layerIndex) === "canvas2d"
      )
      layer.forceUpdate = false
      return dirty
    })

    const children = this.getRenderChildren()

    this.#childLayers.collectDirtyLayers(children, dirtyLayers)

    const updatedLayers: number[] = []
    const updatedChilds: DrawReturn["updatedChilds"] = []

    try {
      for (let layerIndex = 0; layerIndex < dirtyLayers.length; layerIndex++) {
        if (!dirtyLayers[layerIndex] || !this.root.isLayerDrawable(layerIndex)) {
          continue
        }

        const frame = frames[this.root.getLayerView(layerIndex)]
        if (frame.viewBounds.width <= 0 || frame.viewBounds.height <= 0) continue
        updatedLayers.push(layerIndex)
        updatedChilds.push(...this.#drawLayer(layerIndex, frame, children, now))
        this.#childLayers.acknowledgeLayer(children, layerIndex)
      }
      this.#lastRenderedFrames = frames
    } catch (error) {
      this.forceUpdateAllLayers()
      throw error
    }

    if (afterDrawCallback) {
      afterDrawCallback(this.root)
    }

    this.#drainNextTick()

    return { updatedLayers, updatedChilds }
  }

  #drawLayer(layerIndex: number, frame: CoordinateFrame, children: StayChild[], now: number) {
    if (this.root.getLayerBackend(layerIndex) === "webgl2") {
      const canvas2DChild = children
        .filter(isStayInstantChild)
        .find((child) => stayChildLayers.occupiedLayers(child).has(layerIndex))
      if (canvas2DChild) {
        throw new Error(`Canvas2D Child ${canvas2DChild.id} cannot target layer ${layerIndex}`)
      }
      const meshes = children
        .filter(isStayWebGLChild)
        .filter((child) => child.layer === layerIndex)
        .flatMap((child) => [...child.meshes])
      this.root.renderWebGL2Layer(layerIndex, meshes)
      return []
    }

    const webGLChild = children.find((child) => isStayWebGLChild(child) && child.layer === layerIndex)
    if (webGLChild) {
      throw new Error(`WebGL Child ${webGLChild.id} cannot target layer ${layerIndex}`)
    }
    const plan = createLayerRenderPlan(
      children.filter(isStayInstantChild),
      layerIndex,
      frame.visibleContentArea
    )
    this.#drawCanvas2DLayer(layerIndex, frame, plan.items, now)
    return plan.updatedChildren
  }

  #drawCanvas2DLayer(
    layerIndex: number,
    frame: CoordinateFrame,
    items: ReturnType<typeof createLayerRenderPlan>["items"],
    now: number
  ) {
    const quality = (mapping: Parameters<typeof resolveCanvas2DProjectiveQuality>[0]["mapping"]) => {
      const layer = this.root.getLayerSurfaceSize(layerIndex)
      return resolveCanvas2DProjectiveQuality({
        mapping,
        outputWidth: layer.width,
        outputHeight: layer.height,
        contentScaleX:
          layer.width / frame.viewBounds.width * frame.contentToView.scale,
        contentScaleY:
          layer.height / frame.viewBounds.height * frame.contentToView.scale,
      })
    }

    let presented: SpatialFrame | undefined
    this.root.withLayerFrame(layerIndex, frame.contentToView, (context) => {
      executeCanvas2DRenderPlan({
        recordSpatial: (part, behind) => {
          presented ??= new SpatialFrame(this.coordinatesForView(this.root.getLayerView(layerIndex)), frame)
          presented.add(part, behind)
        },
        context,
        items,
        getNow: () => now,
        width: frame.viewBounds.width,
        height: frame.viewBounds.height,
        getProjectiveQuality: ({ projection }) => {
          if (!projection) {
            throw new Error("projective quality requires a projective RenderItem")
          }
          return quality(projection.mapping)
        },
      })
    })
    // Exit copies and parts removed by a later draw callback may still have painted.
    if (!presented) return
    presented.discard(this.isRemovedPart)
    this.root.presentSpatialFrame(layerIndex, presented)
  }

  // The continuous render loop. Incremental: draw() only repaints dirty layers,
  // so an idle frame paints nothing.
  start() {
    if (this.#running) return

    this.#running = true
    this.#runFrame()
  }

  stop() {
    this.#running = false
    if (this.#frameId !== undefined) {
      this.frameClock.cancelFrame(this.#frameId)
      this.#frameId = undefined
    }
    this.#nextTick = []
    this.#rejectFrameActions(this.#frameActions.splice(0), new Error("Canvas was destroyed"))
  }

  atNextFrame<T>(action: (frame: number, now: number) => T): Promise<T> {
    if (!this.#running) return Promise.reject(new Error("Canvas is not running"))
    return new Promise<T>((resolve, reject) => {
      this.#frameActions.push({
        run: (frame, now) => {
          try {
            resolve(action(frame, now))
          } catch (error) {
            reject(error)
          }
        },
        reject,
      })
    })
  }

  #runFrame(now = this.frameClock.now()) {
    if (!this.#running) return

    this.#frameId = undefined
    const frame = ++this.#frameNumber
    const actions = this.#frameActions.splice(0)
    try {
      // Retargeting captures the old scene at this frame's time. Commands queued
      // while sampling belong to the next frame, so the batch is frozen first.
      this.beforeFrame(now)
      this.#runFrameActions(actions, frame, now)
      if (!this.#running) return
      this.draw({ now: Date.now() })
    } catch (error) {
      // A failed frame has no scheduled successor. Keep the lifecycle state
      // honest so an explicit invalidation such as WebGL context restoration
      // can start a fresh loop after the error has propagated.
      this.#running = false
      this.#rejectFrameActions(actions, error)
      this.#rejectFrameActions(this.#frameActions.splice(0), error)
      throw error
    }
    if (!this.#running) return

    this.#frameId = this.frameClock.requestFrame((frameTime) => this.#runFrame(frameTime))
  }

  #runFrameActions(actions: FrameAction[], frame: number, now: number) {
    for (const [index, action] of actions.entries()) {
      if (!this.#running) {
        this.#rejectFrameActions(actions.slice(index), new Error("Canvas was destroyed"))
        return
      }
      action.run(frame, now)
    }
  }

  #rejectFrameActions(actions: FrameAction[], error: unknown) {
    actions.forEach(({ reject }) => reject(error))
  }

  #drainNextTick() {
    try {
      requestIdleCallback(
        (idle) => {
          while (this.#nextTick.length > 0 && (idle.timeRemaining() > 0 || idle.didTimeout)) {
            const fn = this.#nextTick.shift()
            if (fn) fn()
          }
        },
        { timeout: 1000 }
      )
    } catch (e) {
      while (this.#nextTick.length > 0) {
        const fn = this.#nextTick.shift()
        if (fn) fn()
      }
    }
  }
}
