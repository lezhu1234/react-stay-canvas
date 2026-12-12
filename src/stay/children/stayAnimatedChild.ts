import { AnimatedShape } from "../../shapes/animatedShape"
import type {
  FrameBoundInfo,
  ProgressBound,
  ShapeBound,
  StayShapeTransitionConfig,
} from "../../types/animation"
import type {
  StayAnimatedChildProps,
  StayAnimatedChildUpdateProps,
} from "../../types/children"
import { uuid4 } from "../../utils/identifiers"
import { StayInstantChild } from "./stayInstantChild"
import { Canvas } from "../../canvas"
import { SetShapeChildCurrentTime } from "../types"
import type { SceneExitShapeFactory } from "../scene/exitOwner"

function heldTimelineFrame(index: number, beforeTime: number, afterTime = beforeTime): ShapeBound {
  return { beforeIndex: index, afterIndex: index, beforeTime, afterTime, ratio: 0 }
}

function isInstantTimelineFrame(shape: AnimatedShape | undefined): boolean {
  const transition = shape?.transition
  if (!transition) return false
  return (transition.durationMs ?? 0) + (transition.delayMs ?? 0) === 0
}

function checkTimelineTime(timeMs: number) {
  if (timeMs < 0) {
    throw new Error("time cannot be negative")
  }
}

/**
 * Contract for changes — visualization master §§14.2, 14.6, 23.3:
 * Canvas supplies time; this Child resolves slices and samples native Shapes.
 * Cursor holds retain the selected frame; explicit bounds define their own interval.
 * Progress and capture reuse this sampling owner; application policies stay in callers.
 * Preserving behavior is no reason to ignore or copy existing contract/quality
 * defects; report them and ask about repair unless already authorized (AGENTS.md).
 */
export class StayAnimatedChild<
  T extends AnimatedShape = AnimatedShape
> extends StayInstantChild<T> {
  canvas: Canvas
  id: any
  className: string
  shapeFramesMap: Map<string, T[]>
  totalDurationMs: number

  private intermidateShapeCache = new WeakMap<
    T[],
    Map<string, { shape: T; hit: number }>
  >()
  private intermidateShapeCacheSize = 10

  private frameMapInfo: Map<string, FrameBoundInfo<T>> = new Map<string, FrameBoundInfo<T>>()
  // Only append-owned slices need an end time. Legacy edits invalidate it.
  private stepSliceEnds = new WeakMap<T[], number>()
  constructor(props: StayAnimatedChildProps<T>) {
    super({
      ...props,
      shape: [],
    })
    const { id, className, canvas } = props
    this.id = id ?? uuid4()
    this.className = className
    this.canvas = canvas
    this.shapeFramesMap = new Map<string, T[]>()
    this.totalDurationMs = 0
  }

  getSlice(name: string): T[] {
    if (!this.hasSlice(name)) {
      return []
    }

    const slice = this.shapeFramesMap.get(name)
    return slice!
  }

  getTimelineShapeByBound(slice: T[], bound: ShapeBound): T {
    const ratio = bound.ratio
    const beforeShape = slice[bound.beforeIndex]
    const afterShape = slice[bound.afterIndex]
    const transition = slice[bound.afterIndex].transition

    if (ratio === 0) {
      return beforeShape
    }
    if (ratio === 1) {
      return afterShape
    }

    const transitionType = transition?.type ?? "linear"

    const key = `${bound.beforeIndex}-${bound.afterIndex}-${ratio}-${transitionType}`
    const sliceCache = this.intermidateShapeCache.get(slice) ?? new Map()
    this.intermidateShapeCache.set(slice, sliceCache)

    const cachedShape = sliceCache.get(key)
    if (cachedShape) {
      cachedShape.hit++
      return cachedShape.shape
    }
    if (sliceCache.size > this.intermidateShapeCacheSize) {
      let minCacheHit = Infinity,
        minCacheHitKey = ""
      sliceCache.forEach((value, key) => {
        if (value.hit < minCacheHit) {
          minCacheHit = value.hit
          minCacheHitKey = key
        }
      })
      sliceCache.delete(minCacheHitKey)
    }

    const intermediateShape = afterShape.intermediateState(
      beforeShape,
      afterShape,
      ratio,
      transitionType
    ) as T
    sliceCache.set(key, { shape: intermediateShape, hit: 1 })
    return intermediateShape
  }

  getTimelineIndexBound(slice: T[], timeMs: number): ShapeBound {
    checkTimelineTime(timeMs)

    let stepStartTime = 0
    for (let index = 0; index < slice.length; index++) {
      const { transition } = slice[index]
      const duration = transition.durationMs ?? 0
      const delay = transition.delayMs ?? 0

      const stepDelayEndTime = stepStartTime + delay
      const stepEndTime = stepStartTime + duration + delay
      if (stepDelayEndTime > timeMs) {
        return heldTimelineFrame(index - 1, stepStartTime, stepDelayEndTime)
      }

      if (stepEndTime > timeMs) {
        const ratio = (timeMs - stepDelayEndTime) / (stepEndTime - stepDelayEndTime)
        return {
          ratio,
          beforeIndex: index - 1,
          afterIndex: index,
          beforeTime: stepDelayEndTime,
          afterTime: stepEndTime,
        }
      }

      // An instantaneous successor takes precedence at a shared endpoint.
      if (stepEndTime === timeMs && !isInstantTimelineFrame(slice[index + 1])) {
        return heldTimelineFrame(index, stepEndTime)
      }
      stepStartTime = stepEndTime
    }

    return heldTimelineFrame(slice.length - 1, timeMs)
  }

  // Timeline children are excluded from undo/redo history: a snapshot would
  // freeze the current interpolated frame and undo/redo would restore it as a
  // plain static child, destroying the timeline. (Overrides the base's `true`.)
  get participatesInHistory(): boolean {
    return false
  }

  override update(props: StayAnimatedChildUpdateProps): this {
    if ("shape" in props) {
      throw new Error("Animated Child composition is timeline-owned; use replaceSlice()")
    }
    return super.update(props)
  }

  onChildShapeChange(shape: T, _previousLayer: number) {
    shape.layer = this.resolveChildShapeLayer(shape.layer, shape)
    console.warn("change property of AnimatedShape may cause unexpected behavior")
  }

  /** @internal Includes unpainted layout surfaces in the current native projection. */
  currentShape(name: string): T | undefined {
    return this.shapeMap.get(name) ?? this.frameMapInfo.get(name)?.shape
  }

  /** @internal Handoff overrides the displayed projection, including its owner surfaces. */
  applyCurrentProjection(shapes: ReadonlyMap<string, T>): void {
    const visible = new Map<string, T>()
    const currentFrameMapInfo = new Map<string, FrameBoundInfo<T>>()
    shapes.forEach((shape, name) => {
      shape.parent = this
      if (shape.shouldFill() || shape.shouldStroke()) visible.set(name, shape)
      const info = this.frameMapInfo.get(name)
      currentFrameMapInfo.set(name, info ? { ...info, shape } : {
        beforeTime: 0, afterTime: 0, beforeShape: shape, afterShape: shape, ratio: 0, shape,
      })
    })
    this.frameMapInfo = currentFrameMapInfo
    this.shapeMap = visible
  }

  setCurrentTime({ time, bound }: SetShapeChildCurrentTime) {
    if (bound && bound.afterMs < bound.beforeMs) {
      const temp = bound.afterMs
      bound.afterMs = bound.beforeMs
      bound.beforeMs = temp
    }

    const currentShapeMap = new Map<string, T>()
    const currentFrameMapInfo = new Map<string, FrameBoundInfo<T>>()

    // Helper functions to improve readability
    const hasFrameBoundInfoChanged = (
      currentInfo: FrameBoundInfo<T>,
      lastInfo?: FrameBoundInfo<T>
    ) => {
      // If no previous info exists, we need to update
      if (!lastInfo) return true

      // Check if both time AND shape changed for the "before" state
      const beforeStateChanged = () =>
        lastInfo.beforeTime !== currentInfo.beforeTime &&
        !lastInfo.beforeShape.sameAs(currentInfo.beforeShape)

      // Check if both time AND shape changed for the "after" state
      const afterStateChanged = () =>
        lastInfo.afterTime !== currentInfo.afterTime &&
        !lastInfo.afterShape.sameAs(currentInfo.afterShape)

      // Check if ratio changed when before and after shapes are different
      const ratioChanged = () =>
        !lastInfo.beforeShape.sameAs(lastInfo.afterShape) && lastInfo.ratio !== currentInfo.ratio

      return beforeStateChanged() || afterStateChanged() || ratioChanged()
    }
    const updateCurrentShape = (name: string, frameBoundInfo: FrameBoundInfo<T>) => {
      const { shape } = frameBoundInfo

      shape.parent = this

      // ignore unvisiable shape
      if (shape.shouldStroke() || shape.shouldFill()) {
        currentShapeMap.set(name, shape)
      }

      const lastFrameBoundInfo = this.frameMapInfo.get(name)
      // A replaced slice loses its timing bounds before its visible shape changes.
      const previousLayer = lastFrameBoundInfo?.shape.layer ?? this.shapeMap.get(name)?.layer
      const layerChanged = previousLayer !== undefined && previousLayer !== shape.layer

      if (hasFrameBoundInfoChanged(frameBoundInfo, lastFrameBoundInfo) || layerChanged) {
        if (layerChanged) this.updatedLayers.add(previousLayer)
        this.updatedLayers.add(shape.layer)
      }
      currentFrameMapInfo.set(name, frameBoundInfo)
    }

    this.shapeFramesMap.forEach((slice, name) => {
      updateCurrentShape(name, this.sampleSliceFrame(slice, time, bound))
    })

    // A refresh between timeline replacement and sampling can consume the
    // original invalidation while the previous projection is still on screen.
    if (!this.frameMapInfo.size) {
      this.shapeMap.forEach(shape => this.updatedLayers.add(shape.layer))
    }
    this.frameMapInfo = currentFrameMapInfo
    this.shapeMap = currentShapeMap
  }

  private resolveSliceInterval(slice: T[], time: number, bound?: ProgressBound) {
    if (!bound) {
      const { beforeIndex, afterIndex, beforeTime, afterTime } =
        this.getTimelineIndexBound(slice, time)
      return {
        beforeTime,
        afterTime,
        beforeShape: slice[beforeIndex],
        afterShape: slice[afterIndex],
        transitionType: slice[afterIndex].transition.type,
        holdsTimelineFrame: beforeIndex === afterIndex,
      }
    }

    // An explicit bound declares its own interval, even while the cursor holds.
    checkTimelineTime(time)
    const beforeBound = this.getTimelineIndexBound(slice, bound.beforeMs)
    const beforeShape = this.getTimelineShapeByBound(slice, beforeBound)
    const afterBound = this.getTimelineIndexBound(slice, bound.afterMs)
    const afterShape = this.getTimelineShapeByBound(slice, afterBound)
    const transitionType = slice[afterBound.afterIndex].transition.type
      || slice[this.getTimelineIndexBound(slice, time).afterIndex].transition.type
    return {
      beforeTime: bound.beforeMs,
      afterTime: bound.afterMs,
      beforeShape,
      afterShape,
      transitionType,
      holdsTimelineFrame: false,
    }
  }

  private sampleSliceFrame(slice: T[], time: number, bound?: ProgressBound): FrameBoundInfo<T> {
    const { beforeTime, afterTime, beforeShape, afterShape, transitionType, holdsTimelineFrame } =
      this.resolveSliceInterval(slice, time, bound)

    if (beforeTime > afterTime) {
      throw new Error("beforeTime must be less than afterTime")
    }
    if (time < beforeTime) {
      throw new Error("time must be greater than beforeTime")
    }
    if (time > afterTime) {
      throw new Error("time must be less than afterTime")
    }

    const ratio = holdsTimelineFrame ? 0 : (time - beforeTime) / (afterTime - beforeTime + 1e-9)
    let shape: T
    if (holdsTimelineFrame || beforeTime === afterTime || time === afterTime) {
      shape = afterShape
    } else if (time === beforeTime) {
      shape = beforeShape
    } else {
      shape = afterShape.intermediateState(beforeShape, afterShape, ratio, transitionType) as T
    }
    return { beforeTime, afterTime, beforeShape, afterShape, ratio, shape }
  }

  /** @internal Projects a timeline and returns the matching restoration step. */
  override beginCurrentTimeProjection(props: SetShapeChildCurrentTime): () => void {
    const previousShapeMap = this.shapeMap
    const previousFrameMapInfo = this.frameMapInfo
    const previousUpdatedLayers = this.updatedLayers
    const restore = () => {
      this.shapeMap = previousShapeMap
      this.frameMapInfo = previousFrameMapInfo
      this.updatedLayers = previousUpdatedLayers
    }

    this.frameMapInfo = new Map(previousFrameMapInfo)
    this.updatedLayers = new Set(previousUpdatedLayers)
    try {
      this.setCurrentTime(props)
    } catch (error) {
      restore()
      throw error
    }
    return restore
  }

  checkShape(shape: T) {
    if (isNaN(shape.transition.delayMs) || isNaN(shape.transition.durationMs)) {
      throw new Error("transition delayMs or durationMs is NaN")
    }
    return shape
  }

  private compileSlice(
    name: string,
    frames: T[],
    prependZeroShape: boolean,
    sourceFramesMap: Map<string, T[]> = this.shapeFramesMap
  ): T[] {
    if (frames.length === 0) {
      throw new Error("slice must contain at least one keyframe")
    }

    const previousLayers = frames.map(({ layer }) => layer)
    const resolvedLayers = frames.map((frame) => {
      this.checkShape(frame)
      return this.resolveChildShapeLayer(frame.layer, frame)
    })
    const previousParents = frames.map(({ parent }) => parent)
    frames.forEach((frame, index) => {
      frame.layer = resolvedLayers[index]
      frame.parent = this
    })
    try {
      const compiledFrames = [...frames]
      if (prependZeroShape) {
        const otherSlices = new Map(sourceFramesMap)
        otherSlices.delete(name)
        const zeroShape = this.checkShape(frames[0]._zeroShape(otherSlices) as T)
        zeroShape.layer = this.resolveChildShapeLayer(zeroShape.layer, zeroShape)
        zeroShape.parent = this
        compiledFrames.unshift(zeroShape)
      }
      return compiledFrames
    } catch (error) {
      frames.forEach((frame, index) => {
        frame.layer = previousLayers[index]
        frame.parent = previousParents[index]
      })
      throw error
    }
  }

  private compileTimeline(
    frameMap: Map<string, T[]>,
    prependZeroShape: boolean
  ): Map<string, T[]> {
    const previousFrameStates = new Map<
      T,
      { layer: number; parent: T["parent"] }
    >()
    frameMap.forEach((frames) => {
      frames.forEach((frame) => {
        if (!previousFrameStates.has(frame)) {
          previousFrameStates.set(frame, {
            layer: frame.layer,
            parent: frame.parent,
          })
        }
      })
    })

    try {
      const compiledTimeline = new Map<string, T[]>()
      frameMap.forEach((frames, name) => {
        compiledTimeline.set(
          name,
          this.compileSlice(name, frames, prependZeroShape, frameMap)
        )
      })
      return compiledTimeline
    } catch (error) {
      previousFrameStates.forEach(({ layer, parent }, frame) => {
        frame.layer = layer
        frame.parent = parent
      })
      throw error
    }
  }

  private refreshTotalDurationMs() {
    this.totalDurationMs = 0
    this.shapeFramesMap.forEach((_, name) => {
      this.totalDurationMs = Math.max(this.totalDurationMs, this.getSliceTotalDurationMs(name))
    })
  }

  appendKeyFrame(name: string, shape: T, prependZeroShape: boolean = true) {
    const shapeFrames = this.shapeFramesMap.get(name)
    if (shapeFrames) this.stepSliceEnds.delete(shapeFrames)
    if (!shapeFrames) {
      this.shapeFramesMap.set(name, this.compileSlice(name, [shape], prependZeroShape))
    } else {
      this.checkShape(shape)
      shape.layer = this.resolveChildShapeLayer(shape.layer, shape)
      shape.parent = this
      shapeFrames.push(shape)
    }
    this.totalDurationMs = Math.max(this.totalDurationMs, this.getSliceTotalDurationMs(name))
    const currentShape = this.shapeMap.get(name)
    if (currentShape) this.updatedLayers.add(currentShape.layer)
    this.frameMapInfo.delete(name)
  }

  /** @internal Prepares only new keyframes; no existing timeline is copied or changed. */
  prepareStepAppend(shapes: ReadonlyMap<string, T>, startTimeMs: number, durationMs: number,
    exitShape?: SceneExitShapeFactory):
    (sample: SetShapeChildCurrentTime) => () => void {
    const additions = new Map<string, T[]>()
    const names = new Set([...this.shapeFramesMap.keys(), ...shapes.keys()])
    names.forEach((name) => {
      const slice = this.shapeFramesMap.get(name)
      const previous = slice?.[slice.length - 1]
      const target = shapes.get(name)
      if (!target && (!previous || (!previous.shouldFill() && !previous.shouldStroke()))) return
      if (target && previous?.sameAs(target)) return
      const next = target ? target.copy() as T
        : (exitShape ? exitShape(previous!, () => previous!._zeroShape(this.shapeFramesMap))
          : previous!._zeroShape(this.shapeFramesMap)) as T
      const frames = this.compileSlice(name, [next], !slice)
      if (previous?.sameAs(next)) return
      const lastEndMs = slice ? this.stepSliceEnds.get(slice) ?? this.getSliceTotalDurationMs(name) : 0
      next.transition = {
        ...next.transition,
        durationMs,
        delayMs: startTimeMs - lastEndMs,
      }
      additions.set(name, frames)
    })
    const endTimeMs = startTimeMs + durationMs
    return (sample) => this.acceptStepAppend(additions, startTimeMs, endTimeMs, sample)
  }

  private acceptStepAppend(
    additions: Map<string, T[]>, startTimeMs: number, endTimeMs: number,
    sample: SetShapeChildCurrentTime
  ): () => void {
    const previousDuration = this.totalDurationMs
    if (additions.size === 0) {
      this.totalDurationMs = Math.max(previousDuration, endTimeMs)
      return () => { this.totalDurationMs = previousDuration }
    }
    const previousInfo = this.frameMapInfo
    const previousLayers = this.updatedLayers
    const previousSlices = new Map([...additions.keys()].map((name) => {
      const slice = this.shapeFramesMap.get(name)
      return [name, { slice, length: slice?.length ?? 0, end: slice && this.stepSliceEnds.get(slice) }] as const
    }))
    let restoreProjection: (() => void) | undefined
    const restore = () => {
      restoreProjection?.()
      previousSlices.forEach(({ slice, length, end }, name) => {
        if (!slice) this.shapeFramesMap.delete(name)
        else {
          slice.length = length
          this.intermidateShapeCache.delete(slice)
          if (end === undefined) this.stepSliceEnds.delete(slice)
          else this.stepSliceEnds.set(slice, end)
        }
      })
      this.totalDurationMs = previousDuration
      this.frameMapInfo = previousInfo
      this.updatedLayers = previousLayers
    }
    try {
      this.frameMapInfo = new Map(previousInfo)
      this.updatedLayers = new Set(previousLayers)
      additions.forEach((frames, name) => {
        const slice = this.shapeFramesMap.get(name)
        const accepted = slice ?? frames
        if (slice) slice.push(...frames)
        else this.shapeFramesMap.set(name, accepted)
        this.stepSliceEnds.set(accepted, endTimeMs)
        this.frameMapInfo.delete(name)
        const current = this.shapeMap.get(name)
        if (current) this.updatedLayers.add(current.layer)
        frames.forEach((frame) => this.updatedLayers.add(frame.layer))
      })
      this.totalDurationMs = Math.max(this.totalDurationMs, endTimeMs)
      // A future interval cannot change the current projection. Fractional,
      // bounded samples touching this interval still use the native sampler.
      const sampledEnd = Math.max(sample.time, sample.bound?.beforeMs ?? 0, sample.bound?.afterMs ?? 0)
      if (additions.size > 0 && sampledEnd >= startTimeMs) {
        restoreProjection = this.beginCurrentTimeProjection(sample)
      }
      return restore
    } catch (error) {
      restore()
      throw error
    }
  }

  replaceSlice(name: string, frames: T[], prependZeroShape: boolean = true) {
    const compiledFrames = this.compileSlice(name, frames, prependZeroShape)
    const currentShape = this.shapeMap.get(name)

    if (currentShape) {
      this.updatedLayers.add(currentShape.layer)
    }
    this.shapeFramesMap.set(name, compiledFrames)
    this.frameMapInfo.delete(name)
    this.refreshTotalDurationMs()
  }

  replaceTimeline(
    frameMap: Map<string, T[]>,
    prependZeroShape: boolean = true
  ) {
    const compiledTimeline = this.compileTimeline(frameMap, prependZeroShape)

    this.getLayers().forEach((layer) => this.updatedLayers.add(layer))
    this.shapeFramesMap = compiledTimeline
    this.frameMapInfo = new Map()
    this.refreshTotalDurationMs()
  }

  /** @internal Retains already-owned native shapes without copying or recompiling them. */
  retainTimelineShapes(shapes: ReadonlyMap<string, T>): void {
    const frames = new Map<string, T[]>()
    shapes.forEach((shape, name) => {
      shape.transition = { ...shape.transition, durationMs: 0, delayMs: 0 }
      frames.set(name, [shape])
      this.updatedLayers.add(shape.layer)
    })
    this.shapeFramesMap = frames
    this.frameMapInfo = new Map()
    this.totalDurationMs = 0
    this.setCurrentTime({ time: 0 })
  }

  getSliceTotalDurationMs(name: string) {
    const slice = this.shapeFramesMap.get(name) ?? []
    return slice.reduce((acc, cur) => {
      const duration = cur.transition?.durationMs ?? 0
      const delay = cur.transition?.delayMs ?? 0
      return acc + duration + delay
    }, 0)
  }

  hasSlice(name: string) {
    return this.shapeFramesMap.has(name)
  }

  appendKeyFrames(frameMap: Map<string, T | T[]>, prependZeroShape: boolean = true) {
    frameMap.forEach((frames, name) => {
      if (!Array.isArray(frames)) {
        frames = [frames]
      }
      frames.forEach((frame) => {
        this.appendKeyFrame(name, frame, prependZeroShape)
      })
    })
  }
  appendDefaultFrame(shape: T, prependZeroShape: boolean = true) {
    this.appendKeyFrame("default", shape, prependZeroShape)
  }

  disappear(transition?: StayShapeTransitionConfig, mode: "afterEach" | "afterAll" = "afterEach") {
    const keys = this.shapeFramesMap.keys()

    const totalDurationMs = this.totalDurationMs
    for (const key of keys) {
      const slice = this.shapeFramesMap.get(key)!
      const lastShape = slice[slice.length - 1]
      const zs = lastShape._zeroShape(this.shapeFramesMap) as T

      const _transition = {
        ...zs.transition,
        ...transition,
      }

      if (mode === "afterAll") {
        const sliceDuration = this.getSliceTotalDurationMs(key)
        _transition.delayMs += totalDurationMs - sliceDuration
      }

      zs.transition = _transition
      this.appendKeyFrame(key, zs)
    }
  }
}
