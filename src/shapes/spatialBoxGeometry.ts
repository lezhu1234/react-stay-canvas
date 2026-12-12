import type { Vector3 } from "../stay/webgl2/math3D"
import { projectWorldPoint } from "../stay/webgl2/projection"
import type { ViewPoint, ViewRect } from "../types/coordinates"
import type { SpatialSurface } from "../types/shapes"

type Ray = Parameters<SpatialSurface["intersect"]>[0]

/** First surface along a near-to-far segment through an origin-centred box. */
export function intersectSpatialBox({ near, far }: Ray, halfSize: Vector3): Vector3 | undefined {
  let enter = -Infinity
  let exit = Infinity
  for (let axis = 0; axis < 3; axis++) {
    const origin = near[axis]
    const direction = far[axis] - origin
    const radius = halfSize[axis]
    if (radius <= 0) return undefined
    if (direction === 0) {
      if (Math.abs(origin) > radius) return undefined
      continue
    }
    const a = (-radius - origin) / direction
    const b = (radius - origin) / direction
    enter = Math.max(enter, Math.min(a, b))
    exit = Math.min(exit, Math.max(a, b))
    if (exit < enter) return undefined
  }
  const t = enter >= 0 ? enter : exit
  if (!(t >= 0 && t <= 1)) return undefined
  return [
    near[0] + (far[0] - near[0]) * t,
    near[1] + (far[1] - near[1]) * t,
    near[2] + (far[2] - near[2]) * t,
  ]
}

export function boxProjection(
  viewport: ViewRect,
  depth: number,
  yaw: number,
  pitch: number,
  intersect: typeof intersectSpatialBox
) {
  const halfSize: Vector3 = [viewport.width / 2, viewport.height / 2, depth / 2]
  const [x, y, z] = halfSize
  const cy = Math.cos(yaw), sy = Math.sin(yaw)
  const cp = Math.cos(pitch), sp = Math.sin(pitch)
  // Camera-space directions of the positive world axes, before projection.
  const axes: Vector3[] = [[cy, -sy * sp, sy * cp], [0, cp, sp], [-sy, -cy * sp, cy * cp]]
  const extent = (i: number) =>
    Math.abs(axes[0][i]) * x + Math.abs(axes[1][i]) * y + Math.abs(axes[2][i]) * z
  // Fuse rotation and orthographic projection. Fit X/Y exactly and leave
  // clearance at both clip planes so each ray starts outside the solid.
  const scaleX = 1 / extent(0)
  const scaleY = 1 / extent(1)
  const scaleZ = -0.5 / extent(2)
  const viewProjection = new Float32Array([
    axes[0][0] * scaleX, axes[0][1] * scaleY, axes[0][2] * scaleZ, 0,
    axes[1][0] * scaleX, axes[1][1] * scaleY, axes[1][2] * scaleZ, 0,
    axes[2][0] * scaleX, axes[2][1] * scaleY, axes[2][2] * scaleZ, 0,
    0, 0, 0, 1,
  ])
  const surface: SpatialSurface = {
    viewport, viewProjection, intersect: (ray) => intersect(ray, halfSize),
  }
  return { surface, halfSize, axes }
}

// Corner bits choose the positive X, Y and Z bounds respectively.
const faces = [
  { normal: [1, 0, 0], positive: [1, 3, 7, 5], negative: [0, 2, 6, 4] },
  { normal: [0, 1, 0], positive: [2, 3, 7, 6], negative: [0, 1, 5, 4] },
  { normal: [0, 0, 1], positive: [4, 5, 7, 6], negative: [0, 1, 3, 2] },
] as const

function negate([x, y, z]: Vector3): Vector3 { return [-x, -y, -z] }

export function projectBoxFaces(
  { surface, axes, halfSize: [x, y, z] }: ReturnType<typeof boxProjection>,
  draw: (normal: Vector3, viewNormal: Vector3, corners: ViewPoint[], indices: readonly number[]) => void
) {
  const corners: ViewPoint[] = []
  for (let i = 0; i < 8; i++) {
    const point = projectWorldPoint(surface.viewProjection, surface.viewport, [
      i & 1 ? x : -x, i & 2 ? y : -y, i & 4 ? z : -z,
    ])
    if (!point) return false
    corners.push(point)
  }
  // Opposing faces have opposite normals. Only one per axis can face the camera.
  for (let i = 0; i < faces.length; i++) {
    const { normal, positive, negative } = faces[i]
    const axis = axes[i]
    if (axis[2] > 0) draw(normal, axis, corners, positive)
    if (axis[2] < 0) draw(negate(normal), negate(axis), corners, negative)
  }
  return true
}
