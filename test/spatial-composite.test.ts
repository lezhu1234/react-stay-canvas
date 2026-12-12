// @vitest-environment jsdom
import { describe, expect, it, onTestFinished } from "vitest"
import {
  projectivePlacementFromQuad,
  Rectangle,
  SceneTransitionShape,
  SpatialBox,
  type ShapeDrawProps,
} from "react-stay-canvas"
import { createStage } from "./helpers/stage"

const area = { x: 0, y: 0, width: 60, height: 40 }
const red = () => ({ r: 255, g: 0, b: 0 })
const blue = () => ({ r: 0, g: 0, b: 255 })
const green = () => ({ r: 0, g: 255, b: 0 })

function panels(first: GlobalCompositeOperation, second: GlobalCompositeOperation) {
  const rect = { ...area, width: 40, yaw: 0, pitch: 0 }
  return [
    new SpatialBox({ ...rect, depth: 10, shade: red, globalConfig: { gco: first } }),
    new SpatialBox({ ...rect, x: 20, depth: 30, shade: blue, globalConfig: { gco: second } }),
  ]
}

// A consumer-defined composite, using only the public Shape drawing contract.
class PanelPair extends Rectangle {
  constructor(readonly parts: SpatialBox[], gco: GlobalCompositeOperation = "source-over") {
    super({ ...area, layer: 1, zIndex: 2, globalConfig: { gco } })
  }

  override isSpatial() { return true }

  override requiresIsolatedCapture() {
    return super.requiresIsolatedCapture() || this.parts.some(part => part.requiresIsolatedCapture())
  }

  override commonDraw(props: ShapeDrawProps) {
    for (const part of this.parts) part.draw({ ...props, forchDraw: true })
  }
}

function color(canvas: HTMLCanvasElement, x: number, y: number) {
  const [r, g, b] = canvas.getContext("2d")!.getImageData(x, y, 1, 1).data
  return { r, g, b }
}

describe("spatial composites through the public Shape API", () => {
  it.each([
    ["source-over", "destination-over", red, 5, "pair"],
    ["destination-over", "source-over", blue, 15, "strip"],
  ] as const)("places a projected pair with %s while its parts use %s", (outer, inner, ink, z, left) => {
    const { stage, top } = createStage({ width: 80, height: 50, layers: 2 })
    onTestFinished(() => stage.destroy())
    const { tools } = stage
    tools.appendChild({
      id: "strip", className: "panel",
      shape: new SpatialBox({ ...area, width: 30, layer: 1, yaw: 0, pitch: 0, shade: green }),
    })
    tools.appendChild({
      id: "pair", className: "panel",
      shape: new Map([["body", new PanelPair(panels(inner, inner), outer)]]),
      placement: projectivePlacementFromQuad(area, {
        topLeft: { x: 10, y: 0 }, topRight: { x: 70, y: 5 },
        bottomLeft: { x: 10, y: 50 }, bottomRight: { x: 70, y: 45 },
      }),
    })
    stage.draw({})

    // Both parts share one identity. Their front faces have different world Z.
    expect(color(top, 42, 21)).toEqual(ink())
    const hit = tools.pickSpatial({ x: 42, y: 21 })
    expect(hit).toMatchObject({ childId: "pair", shapeName: "body" })
    expect(hit?.world[2]).toBeCloseTo(z)
    expect(color(top, 21, 18)).toEqual(left === "strip" ? green() : red())
    expect(tools.pickSpatial({ x: 21, y: 18 })?.childId).toBe(left)
  })

  it.each(["custom", "built-in"])("keeps the %s composite's back part above lower layers on export", async kind => {
    const { stage, top } = createStage({ ...area, layers: 2 })
    onTestFinished(() => stage.destroy())
    const { tools } = stage
    const base = tools.appendChild({
      className: "base", shape: new SpatialBox({ ...area, yaw: 0, pitch: 0, shade: green }),
    })
    const parts = panels("source-over", "destination-over")
    const shape = kind === "custom" ? new PanelPair(parts) : new SceneTransitionShape({
      mode: "crossfade", layer: 1, globalConfig: { gco: "source-over" },
      components: parts.map(shape => ({ shape, opacity: 1 })),
    })
    const pair = tools.appendChild({ className: "pair", shape })
    stage.draw({})

    const saved = await tools.regionToTargetCanvas({ area, children: [base, pair] })
    for (const [x, ink, z] of [[30, red, 5], [50, blue, 15]] as const) {
      expect(color(top, x, 20)).toEqual(ink())
      expect(color(saved, x, 20)).toEqual(ink())
      expect(tools.pickSpatial({ x, y: 20 })?.world[2]).toBeCloseTo(z)
    }
  })

  it("rejects an unsupported nested operation both on screen and on export", async () => {
    const { stage } = createStage({ ...area, layers: 2 })
    onTestFinished(() => stage.destroy())
    const { tools } = stage
    const pair = tools.appendChild({
      className: "pair", shape: new PanelPair(panels("source-over", "xor")),
    })
    expect(() => stage.draw({})).toThrow(RangeError)
    expect(tools.pickSpatial({ x: 10, y: 20 })).toBeUndefined()
    await expect(tools.regionToTargetCanvas({ area, children: [pair] })).rejects.toThrow(RangeError)
  })
})
