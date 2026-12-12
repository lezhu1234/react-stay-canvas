// @vitest-environment jsdom
import { describe, expect, it, onTestFinished } from "vitest"
import {
  identityMatrix4,
  projectivePlacementFromQuad,
  Rectangle,
  SpatialBox,
  type ShapeDrawProps,
} from "react-stay-canvas"
import { createStage, md, mu } from "./helpers/stage"

// A consumer-defined plane at z=0. The diamond deliberately leaves all four
// corners of the Rectangle's bounds empty so a bounds fallback is observable.
class Diamond extends Rectangle {
  override isSpatial() { return true }

  override fill({ context, presentSpatial }: ShapeDrawProps) {
    const { x, y, width, height } = this
    context.beginPath()
    context.moveTo(x + width / 2, y)
    context.lineTo(x + width, y + height / 2)
    context.lineTo(x + width / 2, y + height)
    context.lineTo(x, y + height / 2)
    context.closePath()
    context.fill()
    presentSpatial?.({
      viewProjection: identityMatrix4(),
      viewport: this.getBound(),
      intersect: ({ near: [u, v] }) => Math.abs(u) + Math.abs(v) <= 1 ? [u, v, 0] : undefined,
    })
  }
}

const square = { x: 0, y: 0, width: 40, height: 40 }
const center = { x: 20, y: 20 }
const fillConfig = { color: { r: 21, g: 142, b: 75, a: 1 } }

describe("spatial compositing", () => {
  it("picks the exposed portion of a custom spatial shape projected behind a box", () => {
    const { stage, top } = createStage({ width: 100, height: 60, layers: 1 })
    onTestFinished(() => stage.destroy())
    const { tools } = stage
    tools.appendChild({
      id: "box", className: "item",
      shape: new SpatialBox({ ...square, y: 10, yaw: 0, pitch: 0, shade: () => ({ r: 208, g: 47, b: 32 }) }),
    })
    tools.appendChild({
      id: "panel", className: "item",
      shape: new Diamond({ ...square, fillConfig, zIndex: 2, globalConfig: { gco: "destination-over" } }),
      placement: projectivePlacementFromQuad(square, {
        topLeft: { x: 10, y: 0 }, topRight: { x: 80, y: 10 },
        bottomLeft: { x: 10, y: 60 }, bottomRight: { x: 80, y: 50 },
      }),
    })
    stage.draw({})
    const context = top.getContext("2d")!
    expect([...context.getImageData(30, 30, 1, 1).data]).toEqual([208, 47, 32, 255])
    expect(tools.pickSpatial({ x: 30, y: 30 })?.childId).toBe("box")
    // The trapezoid diagonals intersect at (52, 30), the local diamond's centre.
    expect(context.getImageData(52, 30, 1, 1).data[3]).toBeGreaterThan(0)
    const hit = tools.pickSpatial({ x: 52, y: 30 })
    expect(hit?.childId).toBe("panel")
    expect(hit?.world[0]).toBeCloseTo(0)
    expect(hit?.world[1]).toBeCloseTo(0)
  })

  it.each([
    ["source-over", "box", [208, 47, 32, 255]],
    ["destination-over", "diamond", [21, 142, 75, 255]],
  ] as const)("selects the visible part with %s on the same layer", (gco, id, rgba) => {
    const { stage, top } = createStage({ width: 80, height: 40, layers: 1 })
    onTestFinished(() => stage.destroy())
    const { tools } = stage
    tools.appendChild({
      id: "diamond", className: "item", shape: new Diamond({ ...square, fillConfig }),
    })
    tools.appendChild({
      id: "box", className: "item", shape: new SpatialBox({
        ...square, x: 20, zIndex: 2, yaw: 0, pitch: 0,
        globalConfig: { gco }, shade: () => ({ r: 208, g: 47, b: 32 }),
      }),
    })
    stage.draw({})

    const point = { x: 30, y: 20 }
    expect([...top.getContext("2d")!.getImageData(30, 20, 1, 1).data]).toEqual(rgba)
    expect(tools.pickSpatial(point)?.childId).toBe(id)
    expect(tools.getContainPointChildren({ selector: ".item", point }).map(child => child.id))
      .toEqual([id])
    // Even when painted behind, the exposed part remains selectable.
    expect(tools.pickSpatial({ x: 50, y: 20 })?.childId).toBe("box")
  })

  it.each([
    ["destination-out", SpatialBox],
    ["source-in", Diamond],
    ["multiply", Diamond],
  ] as const)("rejects unsupported spatial composition with %s", (gco, Shape) => {
    const { stage } = createStage({ layers: 1 })
    onTestFinished(() => stage.destroy())
    stage.tools.appendChild({
      className: "mask", shape: new Shape({ ...square, fillConfig, globalConfig: { gco } }),
    })
    expect(() => stage.draw({})).toThrow(expect.objectContaining({
      name: "RangeError", message: expect.stringMatching(/composit|source-over|destination-over|spatial/i),
    }))
    expect(stage.tools.pickSpatial(center)).toBeUndefined()
  })

  it("still lets a 2D rectangle erase part of another 2D rectangle", () => {
    const { stage, top } = createStage({ layers: 1 })
    onTestFinished(() => stage.destroy())
    stage.tools.appendChild({
      className: "cutout",
      shape: [
        new Rectangle({ ...square, fillConfig }),
        new Rectangle({ ...square, x: 20, fillConfig, globalConfig: { gco: "destination-out" } }),
      ],
    })
    stage.draw({})
    const context = top.getContext("2d")!
    expect(context.getImageData(10, 20, 1, 1).data[3]).toBe(255)
    expect(context.getImageData(30, 20, 1, 1).data[3]).toBe(0)
  })
})

describe("spatial presentation through the public Shape extension", () => {
  it("routes mouse and content queries through the drawn placement while 2D stays immediate", () => {
    const { stage, top } = createStage({ layers: 1 })
    onTestFinished(() => stage.destroy())
    const { tools } = stage
    tools.viewport.restore({ scale: 2, x: 20, y: 10 })
    const panel = tools.appendChild({
      id: "panel", className: "panel", placement: { type: "affine", x: 30, y: 10 },
      shape: new Map([["inlay", new Diamond({ ...square, fillConfig })]]),
    })
    const label = tools.appendChild({
      id: "label", className: "label", shape: new Rectangle({ ...square, x: 170, y: 10 }),
    })
    const hits = (x: number) => tools.getContainPointChildren({
      selector: () => true, point: { x, y: 30 }, withRoot: false,
    }).map(child => child.id).sort()
    const pressed: string[] = []
    stage.addEventListener({
      name: "pick-panel", event: "mousedown", selector: ".panel",
      callback: ({ e }) => { pressed.push(e.target!.id) },
    })
    const press = (x: number, y: number) => {
      top.dispatchEvent(md(x, y))
      top.dispatchEvent(mu(x, y))
    }

    // Local (30,20) -> Content (60,30) -> View (140,70).
    const drawn = { x: 140, y: 70 }
    expect(tools.pickSpatial(drawn)).toBeUndefined()
    expect(hits(60)).toEqual([])
    stage.draw({})
    expect(tools.pickSpatial(drawn)).toEqual({
      childId: "panel", shapeName: "inlay", view: 0, layer: 0, world: [0.5, 0, 0],
    })
    press(84, 34) // Local (2,2) is inside the bounds but outside the painted diamond.
    expect(pressed).toEqual([])

    panel.update({ placement: { type: "affine", x: 95, y: 10 } })
    tools.viewport.panBy({ x: 20, y: 0 })
    label.shape.update({ x: 40 })
    expect(hits(50)).toEqual(["label", "panel"])
    expect(hits(125)).toEqual([])
    press(140, 70)
    press(290, 70)
    expect(pressed).toEqual(["panel"])

    stage.draw({})
    expect(tools.pickSpatial(drawn)).toBeUndefined()
    expect(hits(50)).toEqual(["label"])
    expect(hits(125)).toEqual(["panel"])
    press(290, 70)
    expect(pressed).toEqual(["panel", "panel"])
  })

  it("publishes no partial geometry when a later shape throws in the same draw", () => {
    const { stage } = createStage({ layers: 1 })
    onTestFinished(() => stage.destroy())
    const { tools } = stage
    const panel = tools.appendChild({
      id: "panel", className: "panel", shape: new Diamond({ ...square, fillConfig }),
    })
    stage.draw({})
    panel.shape.update({ x: 100 })
    const next = { x: 120, y: 20 }
    const failing = tools.appendChild({
      className: "fault", shape: new SpatialBox({
        ...square, x: 200, zIndex: 2, shade() { throw new Error("injected paint failure") },
      }),
    })
    expect(() => stage.draw({})).toThrow("injected paint failure")
    expect(tools.pickSpatial(center)?.childId).toBe("panel")
    expect(tools.pickSpatial(next)).toBeUndefined()

    tools.removeChild(failing.id)
    stage.draw({})
    expect(tools.pickSpatial(center)).toBeUndefined()
    expect(tools.pickSpatial(next)?.childId).toBe("panel")
  })

  it("drops a removed named part immediately without invalidating its sibling", () => {
    const { stage } = createStage({ layers: 1 })
    onTestFinished(() => stage.destroy())
    const { tools } = stage
    const left = new SpatialBox(square)
    const right = new SpatialBox({ ...square, x: 80 })
    const row = tools.appendChild({
      className: "row", shape: new Map([["left", left], ["right", right]]),
    })
    stage.draw({})
    expect(tools.pickSpatial(center)?.shapeName).toBe("left")
    row.update({ shape: new Map([["right", right]]) })
    expect(tools.pickSpatial(center)).toBeUndefined()
    expect(tools.pickSpatial({ x: 100, y: 20 })?.shapeName).toBe("right")
  })

  it("does not transfer a previously painted identity to a replacement child, resize or destroyed canvas", () => {
    const { stage } = createStage({ layers: 1 })
    const { tools } = stage
    const add = () => tools.appendChild({
      id: "slot", className: "bar", shape: new SpatialBox(square),
    })
    add()
    stage.draw({})
    expect(tools.pickSpatial(center)?.childId).toBe("slot")
    tools.removeChild("slot")
    add()
    expect(tools.pickSpatial(center)).toBeUndefined()
    stage.draw({})
    expect(tools.pickSpatial(center)?.childId).toBe("slot")
    stage.resize(320, 200)
    expect(tools.pickSpatial(center)).toBeUndefined()
    stage.draw({})
    expect(tools.pickSpatial(center)?.childId).toBe("slot")
    stage.destroy()
    expect(tools.pickSpatial(center)).toBeUndefined()
  })
})
