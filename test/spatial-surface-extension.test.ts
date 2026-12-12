// @vitest-environment jsdom
import { describe, expect, it, onTestFinished } from "vitest"
import { identityMatrix4, Rectangle, SpatialBox, type ShapeDrawProps } from "react-stay-canvas"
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
