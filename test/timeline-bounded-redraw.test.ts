// @vitest-environment jsdom
import { describe, expect, it, onTestFinished } from "vitest"
import {
  createShapeTransitionRegistry, Rectangle, SpatialBox, wrapSceneShape,
} from "react-stay-canvas"
import { createStage } from "./helpers/stage"

const blink = createShapeTransitionRegistry([{
  id: "blink",
  contractVersion: 1,
  matches: ({ after }) => after.mode === "blink",
  sample: ({ after, progress }) => [{
    shape: after.components[0].shape,
    opacity: progress > 0.4 && progress < 0.6 ? 0 : 1,
  }],
}])

function frames(Shape: typeof Rectangle | typeof SpatialBox, layer: number) {
  return [0, 80].map(durationMs => wrapSceneShape(new Shape({
    x: 10, y: 10, width: 40, height: 40, layer,
    fillConfig: { color: { r: 42, g: 86, b: 210, a: 1 } },
    transition: { type: "linear", delayMs: durationMs ? 20 : 0, durationMs },
  }), "blink", blink))
}

const bound = { beforeMs: 30, afterMs: 70 }

function timeline() {
  const { stage, layers } = createStage({ width: 80, height: 80, layers: 3 })
  onTestFinished(() => stage.destroy())
  const child = stage.tools.createChild({ className: "indicator" })
  const painted = (layer: number) =>
    layers[layer].getContext("2d")!.getImageData(30, 30, 1, 1).data[3] > 0
  return { child, tools: stage.tools, painted }
}

describe("redrawing equal endpoints inside a bounded timeline", () => {
  it.each([
    { name: "Rectangle", Shape: Rectangle },
    { name: "SpatialBox", Shape: SpatialBox },
  ])("uses actual $name visibility across repeated and reverse seeks", ({ Shape }) => {
    const { child, tools, painted } = timeline()
    const [start, end] = frames(Shape, 1)
    expect(start.sameAs(end)).toBe(true)
    child.replaceSlice("light", [start, end], false)
    expect(child.totalDurationMs).toBe(100)
    tools.progress({ timeMs: 10 })
    expect(child.shape).toBe(start)
    expect(painted(1)).toBe(true)

    expect(tools.progress({ timeMs: 30, bound }).updatedLayers).toEqual([])
    const lower = child.shape
    expect(lower).toBeDefined()
    // At 50 ms the bounded interval is halfway through, but the native one is only 3/8 through.
    expect(tools.progress({ timeMs: 50, bound }).updatedLayers).toEqual([1])
    expect(child.shapeMap.has("light")).toBe(false)
    expect(painted(1)).toBe(false)
    expect(tools.progress({ timeMs: 51, bound }).updatedLayers).toEqual([])
    expect(tools.progress({ timeMs: 50 }).updatedLayers).toEqual([1])
    expect(painted(1)).toBe(true)

    expect(tools.progress({ timeMs: 60 }).updatedLayers).toEqual([1])
    expect(painted(1)).toBe(false)
    expect(tools.progress({ timeMs: 30, bound }).updatedLayers).toEqual([1])
    expect(child.shape).toBe(lower)
    expect(painted(1)).toBe(true)
    expect(tools.progress({ timeMs: 100 }).updatedLayers).toEqual([])
    expect(child.shape).toBe(end)
  })

  it("keeps the old projection until seek and replaces only the edited slice's cached sample", () => {
    const { child, tools, painted } = timeline()
    child.replaceSlice("fixed", frames(Rectangle, 0), false)
    child.replaceSlice("moving", frames(SpatialBox, 1), false)
    tools.progress({ timeMs: 30, bound })
    const fixed = child.shapeMap.get("fixed")
    const moving = child.shapeMap.get("moving")
    expect(fixed?.layer).toBe(0)
    expect(moving?.layer).toBe(1)
    child.replaceSlice("moving", frames(SpatialBox, 2), false)
    tools.refresh()
    expect(child.shapeMap.get("moving")).toBe(moving)
    expect([painted(1), painted(2)]).toEqual([true, false])

    expect(tools.progress({ timeMs: 30, bound }).updatedLayers).toEqual([1, 2])
    expect(child.shapeMap.get("fixed")).toBe(fixed)
    expect(child.shapeMap.get("moving")?.layer).toBe(2)
    expect([painted(1), painted(2)]).toEqual([false, true])
    expect(tools.progress({ timeMs: 30, bound }).updatedLayers).toEqual([])
  })
})
