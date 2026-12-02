// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import { Rectangle, type RectangleAttr } from "react-stay-canvas"
import { createStage } from "./helpers/stage"

type Easing = NonNullable<RectangleAttr["transition"]>["type"]

function frame(x: number, durationMs: number, type: Easing) {
  return new Rectangle({
    x, y: 10, width: 10, height: 10,
    fillConfig: { color: { r: 20, g: 80, b: 180, a: 1 } },
    transition: { durationMs, delayMs: 0, type },
  })
}

function timeline(endpointEasing: Easing = "linear") {
  const { stage } = createStage()
  const child = stage.tools.createChild({ className: "bounded-timeline" })
  child.appendKeyFrames(new Map([
    ["body", [frame(0, 0, "linear"), frame(100, 300, "easeInQuad"), frame(300, 600, endpointEasing)]],
  ]), false)
  return { stage, child }
}

describe("bounded timeline sampling", () => {
  it.each([
    { beforeMs: 0, afterMs: 900 },
    { beforeMs: 900, afterMs: 0 },
  ])("looks up only the two endpoints when the endpoint supplies easing: %j", (bound) => {
    const { stage, child } = timeline("easeOutQuad")
    try {
      const lookup = vi.spyOn(child, "getTimelineIndexBound")
      stage.tools.progress({ timeMs: 150, bound: { ...bound } })

      expect(lookup.mock.calls.map(([, time]) => time)).toEqual([0, 900])
      // Bound progress is 1/6, so easeOutQuad gives 1-(5/6)^2.
      expect((child.shapeMap.get("body") as Rectangle).x).toBeCloseTo(300 * (1 - (5 / 6) ** 2))
    } finally { stage.destroy() }
  })

  it("retains the cursor's easing when the endpoint explicitly omits its easing", () => {
    const { stage, child } = timeline()
    try {
      // The public transition config permits an explicitly undefined type.
      child.replaceSlice("body", [frame(0, 0, "linear"), frame(100, 300, "easeInQuad"), frame(300, 600, undefined)], false)
      stage.tools.progress({ timeMs: 150, bound: { beforeMs: 0, afterMs: 900 } })

      // At 150ms the native segment supplies easeInQuad, not linear.
      expect((child.shapeMap.get("body") as Rectangle).x).toBeCloseTo(300 * (1 / 6) ** 2)
    } finally { stage.destroy() }
  })

  it.each([
    { time: -1, bound: { beforeMs: 0, afterMs: 900 }, error: /negative/ },
    { time: 150, bound: { beforeMs: -1, afterMs: 900 }, error: /negative/ },
    { time: 150, bound: { beforeMs: 900, afterMs: -1 }, error: /negative/ },
    { time: 150, bound: { beforeMs: 200, afterMs: 900 }, error: /greater than beforeTime/ },
    { time: 950, bound: { beforeMs: 0, afterMs: 900 }, error: /less than afterTime/ },
  ])("preserves time validation for %j", ({ time, bound, error }) => {
    const { stage, child } = timeline()
    try {
      expect(() => child.setCurrentTime({ time, bound: { ...bound } })).toThrow(error)
    } finally { stage.destroy() }
  })
})
