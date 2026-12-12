import { describe, expect, it } from "vitest"
import {
  PerspectiveCamera,
  identityMatrix4,
  projectWorldPoint,
  viewRay,
} from "react-stay-canvas"
import * as worker from "../src/worker"

const viewport = { x: 35.5, y: 70.25, width: 400, height: 200 }

describe("world and View coordinates", () => {
  it("shares the same projection and picking functions between public entrypoints", () => {
    expect(worker.projectWorldPoint).toBe(projectWorldPoint)
    expect(worker.viewRay).toBe(viewRay)
  })

  it("respects camera translation, roll, aspect and a nonzero viewport origin", () => {
    // The camera looks down -X. Its right is +Y and its up is +Z.
    const camera = new PerspectiveCamera({
      position: [3, 2, 5], target: [2, 2, 5], up: [0, 0, 1],
      verticalFieldOfView: Math.PI / 2, near: 1, far: 3,
    })
    const matrix = camera.getViewProjection(2)
    const original = matrix.slice()
    const pixel = { x: 335.5, y: 120.25 }
    expect(projectWorldPoint(matrix, viewport, [1, 4, 6])).toEqual({ ...pixel, depth: 0.5 })
    const ray = worker.viewRay(matrix, viewport, pixel)!
    expect(ray.near).toEqual([2, 3, 5.5])
    expect(ray.far).toEqual([0, 5, 6.5])
    expect(projectWorldPoint(matrix, viewport, ray.near)).toEqual({ ...pixel, depth: -1 })
    expect(projectWorldPoint(matrix, viewport, ray.far)).toEqual({ ...pixel, depth: 1 })
    expect(matrix).toEqual(original)
    expect(projectWorldPoint(matrix, viewport, [3, 2, 5])).toBeUndefined()
    expect(projectWorldPoint(matrix, viewport, [4, 2, 5])).toBeUndefined()
  })

  it("allows off-screen geometry and reads a reused custom matrix on every call", () => {
    const matrix = identityMatrix4()
    const point = [1, -1, 0] as const
    const pixel = { x: 435.5, y: 270.25 }
    expect(projectWorldPoint(matrix, viewport, point)).toEqual({ ...pixel, depth: 0 })
    expect(viewRay(matrix, viewport, pixel)?.near).toEqual([1, -1, -1])
    matrix[12] = 0.5
    expect(projectWorldPoint(matrix, viewport, point)).toEqual({ ...pixel, x: 535.5, depth: 0 })
    expect(viewRay(matrix, viewport, pixel)?.near).toEqual([0.5, -1, -1])
  })

  it("has no View or ray result for invalid geometry", () => {
    const matrix = identityMatrix4()
    for (const rect of [{ ...viewport, width: 0 }, { ...viewport, y: NaN }]) {
      expect(projectWorldPoint(matrix, rect, [0, 0, 0])).toBeUndefined()
      expect(viewRay(matrix, rect, { x: 0, y: 0 })).toBeUndefined()
    }
    expect(projectWorldPoint(matrix, viewport, [Infinity, 0, 0])).toBeUndefined()
    expect(viewRay(matrix, viewport, { x: 0, y: NaN })).toBeUndefined()
    matrix[10] = 0
    expect(viewRay(matrix, viewport, { x: 0, y: 0 })).toBeUndefined()
  })
})
