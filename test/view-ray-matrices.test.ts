import { describe, expect, it } from "vitest"
import { PerspectiveCamera, projectWorldPoint, viewRay } from "react-stay-canvas"
import * as worker from "../src/worker"

const viewport = { x: 40, y: 25, width: 800, height: 400 }
const vector = (...values: number[]) => values.map(value => expect.closeTo(value, 10))

describe("picking with caller-supplied view projections", () => {
  it("resolves the same off-axis point on the main and worker entries with a rolled camera", () => {
    const camera = new PerspectiveCamera({
      position: [2, 4, 1], target: [3, 4, 1], up: [0, 0, 1],
      verticalFieldOfView: Math.PI / 2, near: 1, far: 3,
    })
    const matrix = camera.getViewProjection(2)
    // Forward is +X, right is -Y and up is +Z. At 75% across and 25% down,
    // each unit of forward distance adds (1, -1, 1/2) in world space.
    const point = { x: 640, y: 125 }
    const ray = { near: vector(3, 3, 1.5), far: vector(5, 1, 2.5) }
    for (const api of [{ projectWorldPoint, viewRay }, worker]) {
      expect(api.projectWorldPoint(matrix, viewport, [4, 2, 2])).toEqual({ ...point, depth: 0.5 })
      expect(api.viewRay(matrix, viewport, point)).toEqual(ray)
    }
  })

  it.each([
    { dependency: "rows", xColumn: [11, 11], yColumn: [15, 15] },
    { dependency: "columns", xColumn: [49, 1], yColumn: [49, 1] },
  ])("rejects a collapsed screen axis with identical $dependency", ({ xColumn, yColumn }) => {
    // Clip X is a multiple of clip Y. No world point projects to (0.5, 0).
    const collapsed = new Float32Array([
      ...xColumn, 0, 0,
      ...yColumn, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1,
    ])
    expect(viewRay(collapsed, viewport, { x: 640, y: 225 })).toBeUndefined()
  })

  it("keeps a shifted frustum valid under homogeneous rescaling", () => {
    // On the center ray at depth d the frustum shift gives x=d/2 and y=-d/4.
    const matrix = new Float32Array([
      1, 0, 0, 0,
      0, 1, 0, 0,
      0.5, -0.25, -2, -1,
      0, 0, -3, 0,
    ]).map(value => value * 2 ** -60)
    const center = { x: 440, y: 225 }
    expect(projectWorldPoint(matrix, viewport, [1, -0.5, -2])).toEqual({ ...center, depth: 0.5 })
    expect(viewRay(matrix, viewport, center)).toEqual({
      near: vector(0.5, -0.25, -1), far: vector(1.5, -0.75, -3),
    })
  })
})
