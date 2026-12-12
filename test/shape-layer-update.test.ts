// @vitest-environment jsdom
import { describe, expect, it, onTestFinished } from "vitest"
import { PerspectiveCamera, Polygon, Rectangle } from "react-stay-canvas"
import { createStage } from "./helpers/stage"
import { createRecordingWebGL2Context } from "./helpers/webgl"

function mount(shape: Rectangle | Polygon) {
  const { stage } = createStage({
    width: 120, height: 80,
    layers: [
      { backend: "canvas2d" },
      {
        backend: "webgl2",
        camera: new PerspectiveCamera({ position: [0, 0, 3], target: [0, 0, 0], near: 0.1, far: 20 }),
        context: canvas => createRecordingWebGL2Context(canvas).context,
      },
      { backend: "canvas2d" },
    ],
  })
  onTestFinished(() => stage.destroy())
  stage.tools.appendChild({ className: "drawing", shape })
  stage.draw({})
  return stage
}

const rejectedLayers = [
  { layer: 1, error: /cannot target layer 1/ },
  { layer: 3, error: /layer is out of range/ },
]
const style = { layer: 0, filter: "none", fillConfig: { color: { r: 90, g: 30, b: 45, a: 1 } } }

describe("Canvas2D geometry and layer updates", () => {
  it.each(rejectedLayers)("keeps the entire Rectangle when layer $layer is rejected", ({ layer, error }) => {
    const original = { x: 10, y: 10, width: 20, height: 30 }
    const rect = new Rectangle({ ...original, ...style })
    const stage = mount(rect)
    const border = rect.rightBorder
    const next = { x: 60, y: 20, width: 40, height: 20, filter: "blur(2px)" }

    expect(() => rect.update({ ...next, layer })).toThrow(error)
    expect(rect.getBound()).toEqual(original)
    expect(rect).toMatchObject({ layer: 0, filter: "none", area: 600, center: { x: 20, y: 25 } })
    expect(border).toMatchObject({ x1: 30, y1: 10, x2: 30, y2: 40 })
    expect(stage.draw({}).updatedLayers).toEqual([])

    rect.update({ ...next, layer: 2 })
    expect(rect).toMatchObject({ ...next, layer: 2, area: 800, center: { x: 80, y: 30 } })
    expect(border).toMatchObject({ x1: 100, y1: 20, x2: 100, y2: 40 })
    expect(stage.draw({}).updatedLayers).toEqual([0, 2])
  })

  it.each(rejectedLayers)("keeps the entire Polygon when layer $layer is rejected", ({ layer, error }) => {
    const points = [{ x: 10, y: 10 }, { x: 40, y: 10 }, { x: 10, y: 40 }]
    const polygon = new Polygon({ points, ...style })
    const stage = mount(polygon)
    const next = {
      points: [{ x: 60, y: 20 }, { x: 90, y: 20 }, { x: 60, y: 35 }],
      fillRule: "evenodd" as const, filter: "blur(2px)",
    }

    expect(() => polygon.update({ ...next, layer })).toThrow(error)
    expect(polygon).toMatchObject({ points, layer: 0, filter: "none", fillRule: "nonzero", area: 450 })
    expect(polygon.getBound()).toEqual({ x: 10, y: 10, width: 30, height: 30 })
    expect(polygon.getCenterPoint()).toEqual({ x: 20, y: 20 })
    expect(polygon.contains({ x: 20, y: 20 })).toBe(true)
    expect(stage.draw({}).updatedLayers).toEqual([])

    polygon.update({ ...next, layer: 2 })
    expect(polygon).toMatchObject({ ...next, layer: 2, area: 225 })
    expect(polygon.getBound()).toEqual({ x: 60, y: 20, width: 30, height: 15 })
    expect(polygon.getCenterPoint()).toEqual({ x: 70, y: 25 })
    expect(polygon.contains({ x: 20, y: 20 })).toBe(false)
    expect(stage.draw({}).updatedLayers).toEqual([0, 2])
  })
})
