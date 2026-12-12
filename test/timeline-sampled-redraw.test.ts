// @vitest-environment jsdom
import { describe, expect, it, onTestFinished } from "vitest"
import {
  Rectangle,
  SpatialBox,
  createShapeTransitionRegistry,
  wrapSceneShape,
} from "react-stay-canvas"
import { createStage } from "./helpers/stage"

describe("timeline redraw follows the displayed sample", () => {
  it.each([
    ["Rectangle with equal endpoints", Rectangle, 10],
    ["SpatialBox with equal endpoints", SpatialBox, 10],
    ["Rectangle with distinct endpoints", Rectangle, 130],
  ] as const)("paints changes and skips held samples for %s", (_, Shape, endX) => {
    const { stage, top } = createStage({ width: 160, height: 40, layers: 2 })
    onTestFinished(() => stage.destroy())
    const { tools } = stage
    const child = tools.createChild({ id: "actor", className: "piece" })
    const shapeAt = (x: number, durationMs: number) => new Shape({
      x, y: 10, width: 20, height: 20, layer: 1,
      fillConfig: { color: { r: 25, g: 90, b: 210, a: 1 } },
      transition: { durationMs, type: "linear" },
    })
    const registry = createShapeTransitionRegistry([{
      id: "two-stops", contractVersion: 1,
      matches: ({ after }) => after.mode === "two-stops",
      sample: ({ progress }) => [{ shape: shapeAt(progress < 0.5 ? 50 : 90, 0), opacity: 1 }],
    }])
    const start = wrapSceneShape(shapeAt(10, 0), "two-stops", registry)
    const end = wrapSceneShape(shapeAt(endX, 100), "two-stops", registry)
    expect(start.sameAs(end)).toBe(endX === 10)
    child.replaceSlice("body", [start, end], false)

    const context = top.getContext("2d")!
    const centers = [20, 60, 100, 140]
    const expectDisplayed = (center: number) => {
      expect(child.shapeMap.get("body")?.getBound().x).toBe(center - 10)
      expect(centers.filter(x => context.getImageData(x, 20, 1, 1).data[3] > 0)).toEqual([center])
      expect(centers.filter(x => tools.getContainPointChildren({
        point: { x, y: 20 }, selector: ".piece",
      }).length > 0)).toEqual([center])
    }

    tools.progress({ timeMs: 0 })
    expectDisplayed(20)
    const firstStop = tools.progress({ timeMs: 25 })
    expectDisplayed(60)
    expect(firstStop.updatedLayers).toEqual([1])
    expect(tools.progress({ timeMs: 40 }).updatedLayers).toEqual([])
    expectDisplayed(60)
    expect(tools.progress({ timeMs: 75 }).updatedLayers).toEqual([1])
    expectDisplayed(100)
    expect(tools.progress({ timeMs: 100 }).updatedLayers).toEqual([1])
    expectDisplayed(endX + 10)
    expect(tools.progress({ timeMs: 100 }).updatedLayers).toEqual([])
  })
})
