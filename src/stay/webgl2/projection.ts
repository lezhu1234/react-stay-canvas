import type { ViewPoint, ViewRect } from "../../types/coordinates"
import type { Matrix4, Vector3 } from "./math3D"

function validViewport({ x, y, width, height }: ViewRect) {
  return width > 0 && height > 0 &&
    Number.isFinite(x) && Number.isFinite(y) &&
    Number.isFinite(width) && Number.isFinite(height)
}

function divideByW(x: number, y: number, z: number, w: number): Vector3 | undefined {
  if (!Number.isFinite(w) || w <= 0) return undefined
  const point: Vector3 = [x / w, y / w, z / w]
  return point.every(Number.isFinite) ? point : undefined
}

/**
 * Projects a world point into a top-left-origin View rectangle. Depth is WebGL
 * normalized device z (near -1, far +1). Coordinates are not clipped. A point
 * on or behind the camera, or a non-finite projection, yields undefined.
 */
export function projectWorldPoint(
  viewProjection: Matrix4,
  viewport: ViewRect,
  point: Vector3
): (ViewPoint & { depth: number }) | undefined {
  if (viewProjection.length !== 16 || !validViewport(viewport)) return undefined
  const m = viewProjection
  const [x, y, z] = point
  const ndc = divideByW(
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
    m[3] * x + m[7] * y + m[11] * z + m[15]
  )
  if (!ndc) return undefined
  const viewX = viewport.x + (1 + ndc[0]) * 0.5 * viewport.width
  const viewY = viewport.y + (1 - ndc[1]) * 0.5 * viewport.height
  if (!Number.isFinite(viewX) || !Number.isFinite(viewY)) return undefined
  return { x: viewX, y: viewY, depth: ndc[2] }
}

function eliminateColumn(rows: number[][], column: number, previousPivot: number) {
  let pivot = column
  for (let i = column + 1; i < rows.length; i++) {
    if (Math.abs(rows[i][column]) > Math.abs(rows[pivot][column])) pivot = i
  }
  const basis = rows[pivot]
  const pivotValue = basis[column]
  rows[pivot] = rows[column]
  rows[column] = basis
  // Bareiss elimination cancels proportional rows before division. Using the
  // previous pivot keeps both solutions at the same homogeneous scale.
  for (const row of rows) {
    if (row === basis) continue
    for (let i = column + 1; i < row.length; i++) {
      row[i] = (row[i] * pivotValue - row[column] * basis[i]) / previousPivot
    }
  }
  return pivotValue
}

/**
 * Returns the world-space near and far intersections of a View point's picking
 * ray. Returns undefined when the matrix or either endpoint is degenerate.
 */
export function viewRay(
  viewProjection: Matrix4,
  viewport: ViewRect,
  point: ViewPoint
): { near: Vector3; far: Vector3 } | undefined {
  if (viewProjection.length !== 16 || !validViewport(viewport)) return undefined
  const x = (point.x - viewport.x) / viewport.width * 2 - 1
  const y = 1 - (point.y - viewport.y) / viewport.height * 2
  const m = viewProjection
  // Solve M [near far] = [clipNear clipFar] in one pass. Keep the results in
  // double precision until the perspective divide, especially at the far plane.
  const rows = [
    [m[0], m[4], m[8], m[12], x, x],
    [m[1], m[5], m[9], m[13], y, y],
    [m[2], m[6], m[10], m[14], -1, 1],
    [m[3], m[7], m[11], m[15], 1, 1],
  ]
  let pivot = 1
  for (let column = 0; column < rows.length; column++) {
    pivot = eliminateColumn(rows, column, pivot)
    if (!Number.isFinite(pivot) || pivot === 0) return undefined
  }
  const sign = Math.sign(pivot)
  const endpoint = (i: number) => divideByW(
    sign * rows[0][i], sign * rows[1][i], sign * rows[2][i], sign * rows[3][i]
  )
  const near = endpoint(4)
  const far = endpoint(5)
  return near && far ? { near, far } : undefined
}
