import type Canvas from "../canvas"
import type { CoordinateSystem } from "./coordinates/coordinateSystem"
import { AnimatedShape } from "../shapes/animatedShape"
import { InstantShape } from "../shapes/instantShape"
import { Rectangle } from "../shapes/rectangle"
import { ALLSTATE, SUPPORT_OPRATOR } from "../userConstants"
import type { ProgressProps } from "../types/animation"
import type {
  AppendChildProps,
  ChildSortFunction,
  CreateChildProps,
  CaptureSceneProps,
  getContainPointChildrenProps,
  SceneFragment,
  RegionToTargetCanvasProps,
  SelectorFunc,
} from "../types/children"
import type { Dict } from "../types/common"
import type {
  ClientPoint,
  ContentRect,
  ContentPoint,
  ContentVector,
  ViewPoint,
  ViewVector,
} from "../types/coordinates"
import type { ManualTriggerEvents } from "../types/manualActions"
import type { Area, PointType } from "../types/geometry"
import type { Cursor, StayCoordinates, StayTools } from "../types/tools"
import { assert } from "../utils/assertions"
import { numberAlmostEqual } from "../utils/geometry"
import { infixExpressionParser } from "../utils/selectors"
import { StayAnimatedChild } from "./children/stayAnimatedChild"
import { isStayInstantChild, isStayWebGLChild } from "./children/stayChild"
import { StayInstantChild } from "./children/stayInstantChild"
import { stayInstantChildPointHits } from "./children/stayInstantChildRuntime"
import {
  diffHistoryChild,
  materializeHistoryShapes,
  stayInstantChildHistory,
  captureHistoryChildren,
  type StayHistoryChildSnapshot,
} from "./historySnapshot"
import { captureScene, materializeSceneChild } from "./sceneTransfer"
import { normalizeManualActions } from "./events/input/manualActionAdapter"
import { renderRegionToSurface } from "./rendering/regionCapture"
import {
  areaPlacementMatrix,
  invertMatrix2D,
} from "./transforms/affine2D"
import {
  copyChildPlacementInput,
  placeChildPlacement,
} from "./placements/childPlacement"
import Stay from "./stay"
import type { StepProps } from "./types"
import { createStayWebGLTools } from "./stayWebGLTools"
import { materializeWebGLSnapshotMeshes } from "./webgl2/stayWebGLChildSnapshot"

function placeImportedGeometry(
  child: StayInstantChild,
  offset: PointType,
  scale: number,
  center: PointType
) {
  child.shapeMap.forEach((shape) => {
    shape.moveInit()
    shape.move(...shape.applyMove(offset.x, offset.y))
    shape.zoom(shape._zoom((scale - 1) * -1000, center))
  })
}

export function createViewTools(
  root: Canvas,
  coordinates: CoordinateSystem,
  view = 0
): Pick<StayTools, "coordinates" | "viewport"> {
  const currentCoordinateFrame = () => {
    const metrics = root.getSurfaceMetrics(view)
    return { metrics, frame: coordinates.getFrame(metrics) }
  }

  const coordinateTools: StayCoordinates = {
    clientToView: (point: ClientPoint) =>
      coordinates.clientToView(point, root.getSurfaceMetrics(view)),
    viewToClient: (point: ViewPoint) =>
      coordinates.viewToClient(point, root.getSurfaceMetrics(view)),
    viewToContent: (point: ViewPoint) => {
      const { frame } = currentCoordinateFrame()
      return coordinates.viewToContent(point, frame)
    },
    contentToView: (point: ContentPoint) => {
      const { frame } = currentCoordinateFrame()
      return coordinates.contentToView(point, frame)
    },
    clientToContent: (point: ClientPoint) => {
      const { metrics, frame } = currentCoordinateFrame()
      return coordinates.clientToContent(point, metrics, frame)
    },
    contentToClient: (point: ContentPoint) => {
      const { metrics, frame } = currentCoordinateFrame()
      return coordinates.contentToClient(point, metrics, frame)
    },
    viewVectorToContent: (vector: ViewVector) => {
      const { frame } = currentCoordinateFrame()
      return coordinates.viewVectorToContent(vector, frame)
    },
    contentVectorToView: (vector: ContentVector) => {
      const { frame } = currentCoordinateFrame()
      return coordinates.contentVectorToView(vector, frame)
    },
  }

  return {
    coordinates: coordinateTools,
    viewport: {
      get: () => coordinates.getViewport(),
      panBy: (viewMovement: ViewVector) => coordinates.panBy(viewMovement),
      zoomBy: (factor: number, contentAnchor?: ContentPoint) => {
        const metrics = root.getSurfaceMetrics(view)
        const frame = coordinates.getFrame(metrics)
        const resolvedAnchor = contentAnchor ??
          coordinates.viewCenterToContent(metrics, frame)
        return coordinates.zoomBy(factor, resolvedAnchor)
      },
      fit: (contentBounds: ContentRect, { padding = 0 } = {}) =>
        coordinates.fit(contentBounds, root.getSurfaceMetrics(view), padding),
      reset: () => coordinates.reset(),
      restore: (state: { x: number; y: number; scale: number }) =>
        coordinates.restore(state),
      toClientPoint: (contentPoint: ContentPoint) =>
        coordinateTools.contentToClient(contentPoint),
    },
  }
}

// One factory, one unified tool surface. Every stage gets all tools.
export function stayTools<Origin>(this: Stay<any, any, Origin>): StayTools<Origin> {
  const webglTools = createStayWebGLTools.call(this as Stay<any, any, any>)

  const appendHistoryChild = (snapshot: StayHistoryChildSnapshot) => {
    if (snapshot.kind === "canvas2d") {
      return this.tools.appendChild({
        id: snapshot.id,
        shape: materializeHistoryShapes(snapshot.shape),
        className: snapshot.className,
        placement: snapshot.placement,
      })
    }
    return webglTools.appendChild({
      id: snapshot.id,
      className: snapshot.className,
      layer: snapshot.layer,
      meshes: materializeWebGLSnapshotMeshes(snapshot.meshes),
    })
  }

  const applyHistoryChild = (snapshot: StayHistoryChildSnapshot) => {
    const child = this.children.get(snapshot.id)
    if (!child) throw new Error(`History Child ${snapshot.id} is missing`)
    if (snapshot.kind === "canvas2d" && isStayInstantChild(child)) {
      child.restoreHistorySnapshot({
        className: snapshot.className,
        shape: materializeHistoryShapes(snapshot.shape),
        placement: snapshot.placement,
      })
      return
    }
    if (snapshot.kind === "webgl2" && isStayWebGLChild(child)) {
      child.setClassName(snapshot.className)
      child.setLayer(snapshot.layer)
      child.setMeshes(materializeWebGLSnapshotMeshes(snapshot.meshes))
      return
    }
    throw new Error(`History Child ${snapshot.id} changed backend`)
  }

  const animatedTools = {
    progress: ({ timeMs: time, bound, beforeDrawCallback, afterDrawCallback }: ProgressProps) => {
      this.setCurrentSample({ time, bound })
      this.sceneTransactions.advance(performance.now())
      // Drawing callbacks can paint directly without marking a Child dirty.
      if (beforeDrawCallback || afterDrawCallback) this.forceUpdateAllLayers()
      return this.draw({
        now: Date.now(),
        beforeDrawCallback,
        afterDrawCallback,
      })
    },
    createChild: ({ id, className, placement }: CreateChildProps) => {
      const child = new StayAnimatedChild({
        id,
        className,
        placement,
        canvas: this.root,
      })
      this.pushToChildren(child)
      // A timeline is not a static undo/redo state. History captures only
      // children whose participatesInHistory contract opts in.
      return child
    },
  }

  const instantTools = {
    // appendChild: ({ id, className, shape }: AppendChildProps<InstantShape>) => {
    //   const child = new StayInstantChild({
    //     id,
    //     className,
    //     shape,
    //     canvas: this.root,
    //   })
    //   const childProxy = new Proxy(child, {
    //     set: (target, prop, value) => {
    //       if (prop === "update") {
    //         target.update(value)
    //         this.unLogedChildrenIds.add(child.id)
    //       }
    //       return Reflect.set(target, prop, value)
    //     },
    //   })

    //   this.pushToChildren(childProxy)
    //   this.unLogedChildrenIds.add(childProxy.id)

    //   return childProxy
    // },
    canRedo: () => this.history.canRedo(),
    canUndo: () => this.history.canUndo(),
    log: () => {
      this.history.assertOperationAllowed()
      const steps = [...this.unLogedChildrenIds]
        // A removed child is absent from the store, so it remains eligible here;
        // its prior snapshot determines the remove step.
        .filter((id) => {
          const child = this.children.get(id)
          if (!child) return true
          return isStayInstantChild(child)
            ? stayInstantChildHistory.participates(child)
            : true
        })
        .map((id) => {
          const child = this.children.get(id)
          return diffHistoryChild(
            this.historyChildren.get(id),
            child ? captureHistoryChildren([child]).get(id) : undefined
          )
        })
        .filter((step): step is StepProps<StayHistoryChildSnapshot> => Boolean(step))
      this.history.commit(this.state, steps)
    },
    redo: () => {
      const stepItem = this.history.peekRedo()
      if (!stepItem) {
        console.log("no more operations")
        return
      }
      const externalState = this.history.restoreExternal(stepItem, "redo")
      this.forceUpdateAllLayers()

      stepItem.steps.forEach((step) => {
        if (step.action === "append") {
          appendHistoryChild(step.child)
        } else if (step.action === "remove") {
          this.removeChildById(step.child.id)
        } else if (step.action === "update") {
          applyHistoryChild(step.child)
        }
      })

      this.tools.switchState(stepItem.state)
      this.history.completeRedo(externalState)
    },

    resetHistory: () => {
      this.history.reset()
    },

    undo: () => {
      const stepItem = this.history.peekUndo()
      if (!stepItem) {
        console.log("no more operations")
        return
      }
      const externalState = this.history.restoreExternal(stepItem, "undo")
      this.forceUpdateAllLayers()

      stepItem.steps.forEach((step) => {
        if (step.action === "append") {
          this.removeChildById(step.child.id)
        } else if (step.action === "remove") {
          appendHistoryChild(step.child)
        } else if (step.action === "update") {
          if (!step.before) throw new Error("update history step requires before state")
          applyHistoryChild(step.before)
        }
      })
      this.tools.switchState(stepItem.state)
      this.history.completeUndo(externalState)
    },
  }

  const stayTools = {
    ...createViewTools(this.root, this.coordinates),
    refresh: () => {
      this.forceUpdateAllLayers()
      this.draw({ now: Date.now() })
    },
    appendChild: <T extends InstantShape>({
      id,
      className,
      shape,
      placement,
    }: AppendChildProps<T>) => {
      if (id && this.children.has(id)) {
        throw new Error(`Child id ${id} already exists`)
      }
      const child = new StayInstantChild<T>({
        id,
        className,
        shape,
        placement,
        canvas: this.root,
        onShapeChange: (childId) => this.markHistoryChildChanged(childId),
      })
      this.pushToChildren(child)
      this.unLogedChildrenIds.add(child.id)

      return child
    },
    hasChild: (id: string) => {
      return this.getChildren().has(id)
    },

    removeChild: (childId: string): Promise<void> | void => {
      if (childId === this.rootChild.id) {
        throw new Error("root cannot be removed")
      }
      const child = this.getChildById(childId)
      if (!child) return
      this.removeChildById(child.id)
      // Only history-participating children are tracked for undo/redo. `child` is
      // still the live instance here, so the check is reliable even though after
      // removal getChildById()/the degraded snapshot clone no longer could be.
      if (stayInstantChildHistory.participates(child)) {
        this.unLogedChildrenIds.add(child.id)
      }
      return new Promise<void>((resolve) => {
        this.nextTick(resolve)
      })
    },
    getChildrenWithoutRoot: () => {
      return [...this.getChildren().values()].filter((child) => child.id !== this.rootChild.id)
    },
    getChildById: <T extends InstantShape>(id: string): StayInstantChild<T> | undefined => {
      const child = this.getChildById(id)
      return child as StayInstantChild<T>
    },
    getChildBySelector: <T extends InstantShape>(
      selector: string | SelectorFunc
    ): StayInstantChild<T> | void => {
      const children = this.tools.getChildrenBySelector(selector)
      if (children.length !== 0) {
        return children[0] as StayInstantChild<T>
      }
    },
    getChildrenByArea: (area: Area, selector?: string | SelectorFunc) => {
      const children = this.getChildrenBySelector(selector)
      const selectedChildren: StayInstantChild[] = []
      children.forEach((child) => {
        if (child.inArea(area)) {
          selectedChildren.push(child)
        }
      })
      return selectedChildren
    },
    getChildrenBySelector: <T extends InstantShape = InstantShape>(
      selector: string | SelectorFunc,
      sortBy?: ChildSortFunction
    ): StayInstantChild<T>[] => {
      const children = this.getChildrenBySelector(selector)

      if (sortBy) {
        children.sort(sortBy)
      }

      return children as StayInstantChild<T>[]
    },
    getAvailiableStates: (selector: string): string[] => {
      const stateSelectors = selector
        .split(new RegExp(`([${Object.values(SUPPORT_OPRATOR).join("")}])`))
        .map((s) => (s === ALLSTATE ? `(${[...this.stateSet].join(SUPPORT_OPRATOR.OR)})` : s))
        .join("")
      try {
        return infixExpressionParser<string>({
          selector: stateSelectors,
          fullSet: [...this.stateSet],
          elemntEqualFunc: (a: string, b: string) => a === b,
          selectorConvertFunc: (s: string) => [s],
        })
      } catch (e) {
        throw new Error(
          "please check your selector, support oprators: " +
            Object.values(SUPPORT_OPRATOR).join(",") +
            "here is your selector: " +
            selector
        )
      }
    },
    pickSpatial: (point: ViewPoint, view?: number) => this.root.pickSpatial(point, view),
    getContainPointChildren: <T extends InstantShape = InstantShape>({
      point,
      view,
      selector,
      sortBy,
      returnFirst = false,
      withRoot = true,
    }: getContainPointChildrenProps): StayInstantChild<T>[] => {
      let _selector = selector

      if (selector && Array.isArray(selector)) {
        _selector = selector.join("|")
      }

      assert(_selector, "no className or id")
      const selectorChildren = this.tools.getChildrenBySelector(
        _selector as string | SelectorFunc,
        sortBy
      )

      const spatial = this.root.pickSpatial(() => {
        const coordinates = this.coordinatesForView(view ?? 0)
        const frame = coordinates.getFrame(this.root.getSurfaceMetrics(view))
        return coordinates.contentToView(point, frame)
      }, view)
      let hitChildren: StayInstantChild[] = selectorChildren.filter((c: StayInstantChild) =>
        c.id === spatial?.childId || stayInstantChildPointHits.contains(c, point, view)
      )

      if (!withRoot) {
        hitChildren = hitChildren.filter((c) => c.id !== this.rootId)
      }

      return (
        returnFirst && hitChildren.length > 0 ? [hitChildren[0]] : hitChildren
      ) as StayInstantChild<T>[]
    },
    changeCursor: (cursor: Cursor) => {
      this.root.setCursor(cursor)
    },
    switchState: (state: string) => {
      this.checkName(state, [ALLSTATE])
      if (!this.stateSet.has(state)) {
        this.stateSet.add(state)
      }
      this.state = state
      this.stateStore.clear()
    },
    moveStart: () => {
      this.getChildren().forEach((child) => {
        child.moveInit()
      })
    },
    move: (
      offsetX: number,
      offsetY: number,
      filter: (child: StayInstantChild) => boolean = () => true
    ): Promise<void> => {
      this.getChildren().forEach((child) => {
        if (child.id !== this.rootId && !filter(child)) {
          return
        }
        child.move(offsetX, offsetY)
      })
      this.forceUpdateAllLayers()
      return new Promise<void>((resolve) => {
        this.nextTick(resolve)
      })
    },
    zoom: (
      deltaY: number,
      center: PointType,
      filter: (child: StayInstantChild) => boolean = () => true
    ): Promise<void> => {
      this.getChildren().forEach((child) => {
        if (child.id !== this.rootId && !filter(child)) {
          return
        }
        child.zoom(deltaY, center)
      })
      this.forceUpdateAllLayers()
      return new Promise<void>((resolve) => {
        this.nextTick(resolve)
      })
    },
    reset: (): Promise<void> => {
      const rootChildShape = this.rootChild.getShape() as Rectangle
      const [offsetX, offsetY] = [-rootChildShape.leftTop.x, -rootChildShape.leftTop.y]

      const scale = this.width / rootChildShape.width
      this.getChildren().forEach((child) => {
        child.move(offsetX, offsetY)
        child.zoom((scale - 1) * -1000, { x: 0, y: 0 })
      })
      this.forceUpdateAllLayers()
      return new Promise<void>((resolve) => {
        this.nextTick(resolve)
      })
    },
    exportChildren: ({ children, area }: CaptureSceneProps) => {
      const rootChildShape = this.rootChild.getShape() as Rectangle
      area = area ?? { x: 0, y: 0, width: rootChildShape.width, height: rootChildShape.height }
      return captureScene(children, area)
    },
    importChildren: ({ children, area }: SceneFragment, targetArea?: Area) => {
      const rootChildShape = this.rootChild.getShape() as Rectangle
      targetArea = targetArea ?? {
        x: 0,
        y: 0,
        width: rootChildShape.width,
        height: rootChildShape.height,
      }

      assert(
        numberAlmostEqual(targetArea.width / area.width, targetArea.height / area.height),
        "area not match"
      )

      const [offsetX, offsetY] = [targetArea.x - area.x, targetArea.y - area.y]
      const scale = targetArea.width / area.width
      const placement = areaPlacementMatrix(area, targetArea)
      const inversePlacement = invertMatrix2D(placement)

      children.forEach((fragment) => {
        const importedChild = materializeSceneChild(fragment, this.root)
        placeImportedGeometry(
          importedChild,
          { x: offsetX, y: offsetY },
          scale,
          { x: targetArea.x, y: targetArea.y }
        )
        const importedPlacement = placeChildPlacement(
          fragment.placement,
          placement,
          inversePlacement
        )
        importedChild.setPlacement(copyChildPlacementInput(importedPlacement))
        this.tools.appendChild({
          id: importedChild.id,
          shape: importedChild.shapeMap,
          className: importedChild.className,
          placement: copyChildPlacementInput(importedChild.placement),
        })
      })
    },
    regionToTargetCanvas: async (props: RegionToTargetCanvasProps): Promise<HTMLCanvasElement> =>
      renderRegionToSurface(document.createElement("canvas"), props, {
        width: this.width, height: this.height, layerCount: this.root.layerCount,
      }),
    triggerAction: <T extends string>(
      originEvent: Origin,
      triggerEvents: ManualTriggerEvents<T>,
      payload: Dict
    ): void =>
      this.actionRouter.dispatchManual(
        originEvent,
        normalizeManualActions(triggerEvents, this.state),
        payload
      ),
    deleteListener: (name: string) => this.actionRouter.deleteListener(name),
  }

  // Unified surface: every mode gets all tools (see StayTools). The three groups
  // have no overlapping keys, so the merge is unambiguous — no branch, no cast.
  return {
    ...stayTools,
    ...instantTools,
    ...animatedTools,
    scene: this.sceneTransactions,
    webgl: webglTools,
  }
}
