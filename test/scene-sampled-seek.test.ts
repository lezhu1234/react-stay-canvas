// @vitest-environment jsdom
import { expect, it } from "vitest"
import {
  Rectangle, sceneExitOwner, setSceneExitOwner, wrapSceneShape,
  type SceneStepChild, type SceneStepSubmission, type SceneTransitionShape,
} from "react-stay-canvas"
import { createStage } from "./helpers/stage"

const owner = { childId: "list", shapeName: "surface" }
const revision = { revision: "playback", resourceRevision: "resources" }

function pose(x: number, pointerX?: number): SceneStepChild[] {
  const surface = new Rectangle({
    x, y: 0, width: 100, height: 100,
    transition: { durationMs: 0, type: "linear" },
  })
  const children: SceneStepChild[] = [
    { id: "list", className: "list", shapes: new Map([["surface", surface]]) },
  ]
  if (pointerX !== undefined) {
    const pointer = wrapSceneShape(new Rectangle({
      x: pointerX, y: 30, width: 10, height: 10,
      fillConfig: { color: { r: 255, g: 0, b: 0, a: 1 } },
      transition: { durationMs: 0, type: "linear" },
    }), "crossfade")
    children.push({
      id: "pointer", className: "pointer",
      shapes: new Map([["marker", setSceneExitOwner(pointer, owner)]]),
    })
  }
  return children
}

it.each([
  { source: "moving", positions: [10, 60] },
  { source: "stationary", positions: [60] },
])("seeks from a $source pointer to a sampled exit and continues to the next step", async ({ source, positions }) => {
  const frames: FrameRequestCallback[] = []
  const { stage } = createStage({ raf: (callback) => frames.push(callback) })
  const { scene, progress } = stage.tools
  const signal = new AbortController().signal
  const marker = () => stage.tools.getChildById<SceneTransitionShape>("pointer")!.shapeMap.get("marker")!

  async function sample(before: SceneStepChild[], after: SceneStepChild[], timeMs: number) {
    async function* steps(): AsyncIterable<SceneStepSubmission> {
      yield { ...revision, durationMs: 0, children: before }
      yield { ...revision, durationMs: 800, children: after }
    }
    const prepared = await scene.prepare(scene.beginUpdate(), { ...revision, steps: steps() }, {
      transitionId: "shape", control: { kind: "timeline", durationMs: 0 }, signal,
    })
    try {
      return scene.sample(prepared, timeMs)
    } finally {
      scene.discard(prepared)
    }
  }

  async function transition(children: readonly SceneStepChild[], durationMs: number) {
    const prepared = await scene.prepareTransition(scene.beginUpdate(), {
      ...revision, durationMs, children,
    }, { signal })
    const committed = scene.commit(prepared)
    frames.shift()!(performance.now())
    await committed
  }

  try {
    const step15 = pose(0, 60)
    const step14 = source === "stationary" ? step15 : pose(0, 10)
    const step16 = pose(100)
    // At 14.50 a moving pointer still shows both positions.
    const from = await sample(step14, step15, 400)
    scene.appendStep({ ...revision, durationMs: 0, children: from }, { signal })
    expect(marker().components.map(({ shape }) => shape.getBound().x)).toEqual(positions)
    for (const component of marker().components) expect(component.opacity).toBeCloseTo(1 / positions.length)

    // At 15.60 one pointer is fading while its enclosing list moves 100 pixels.
    const to = await sample(step15, step16, 480)
    const target = to.find(({ id }) => id === "pointer")!.shapes.get("marker")!
    expect(target.getBound().x).toBeCloseTo(120)
    await transition(to, 880)
    const bound = { beforeMs: 0, afterMs: 880 }
    progress({ timeMs: 440, bound })
    expect(sceneExitOwner(marker())).toEqual(owner)
    expect(marker().components.filter(({ opacity, shape }) => opacity > 0 && shape.shouldFill()).length)
      .toBeGreaterThanOrEqual(positions.length)
    progress({ timeMs: 880, bound })
    scene.settleTransition()
    expect(marker().sameAs(target)).toBe(true)
    expect(marker().components[0].shape.fillConfig.color.a).toBeCloseTo(0.4)

    await transition(step16, 320)
    progress({ timeMs: 160 })
    expect(marker().getBound().x).toBeCloseTo(140)
    progress({ timeMs: 320 })
    scene.settleTransition()
    expect(stage.tools.hasChild("pointer")).toBe(false)
  } finally {
    stage.destroy()
  }
})
