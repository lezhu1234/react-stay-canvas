import type { Vector3 } from "../stay/webgl2/math3D"
import { viewRay } from "../stay/webgl2/projection"
import type { EasingFunction } from "../types/animation"
import type { PointType, Rect } from "../types/geometry"
import type { AnimatedShapeProps, ShapeDrawProps } from "../types/shapes"
import { rgbaToString, type RGB } from "../vendor/w3color"
import { AnimatedShape } from "./animatedShape"
import { boxProjection, intersectSpatialBox, projectBoxFaces } from "./spatialBoxGeometry"

export { intersectSpatialBox } from "./spatialBoxGeometry"

export interface SpatialBoxFace {
  readonly color: Readonly<RGB>
  /** Outward unit normal in the box's world and in camera space. */
  readonly normal: Vector3
  readonly viewNormal: Vector3
}

/** Directional light from above left, with a soft Blinn–Phong highlight. */
export function shadeSpatialBoxFace({ color, viewNormal: [x, y, z] }: SpatialBoxFace): RGB {
  const light = -0.36 * x + 0.8 * y + 0.48 * z
  const diffuse = 0.55 + 0.55 * Math.max(0, light)
  const half = (light + z) / Math.sqrt(2 + 2 * 0.48)
  const highlight = light > 0 ? 70 * Math.pow(half, 6) : 0
  const shade = (channel: number) => Math.min(255, channel * diffuse + highlight)
  return { r: shade(color.r), g: shade(color.g), b: shade(color.b) }
}

export interface SpatialBoxProps extends AnimatedShapeProps, Rect {
  /** Box depth in world units. Defaults to the initial width. */
  depth?: number
  /** Camera azimuth and elevation in radians, measured from +Z. */
  yaw?: number
  pitch?: number
  /** Controls face RGB. Opacity belongs to fillConfig and the timeline. */
  shade?: typeof shadeSpatialBoxFace
  /** Receives the displayed frame's ray and half extents, centred at the origin. */
  intersect?: typeof intersectSpatialBox
}

/** A solid box projected into its layout rectangle. Uses fillConfig only. */
export class SpatialBox extends AnimatedShape {
  x: number
  y: number
  width: number
  height: number
  depth: number
  yaw: number
  pitch: number
  shade: typeof shadeSpatialBoxFace
  intersect: typeof intersectSpatialBox

  constructor(props: SpatialBoxProps) {
    super(props)
    this.x = props.x
    this.y = props.y
    this.width = props.width
    this.height = props.height
    this.depth = props.depth ?? props.width
    this.yaw = props.yaw ?? 0.42
    this.pitch = props.pitch ?? 0.32
    this.shade = props.shade ?? shadeSpatialBoxFace
    this.intersect = props.intersect ?? intersectSpatialBox
    this.area = this.width * this.height
    if (!props.fillConfig?.color) this.fillConfig.color = { r: 70, g: 144, b: 233, a: 1 }
  }

  override isSpatial() { return true }
  override shouldStroke() { return false }
  override shouldFill() {
    return this.width > 0 && this.height > 0 && this.depth > 0 && this.fillConfig.color.a > 0
  }
  commonDraw() {}
  stroke() {}

  private projection() {
    return boxProjection(this.getBound(), this.depth, this.yaw, this.pitch, this.intersect)
  }

  fill({ context, presentSpatial }: ShapeDrawProps) {
    if (context.globalAlpha === 0) return
    const projection = this.projection()
    const { color } = this.fillConfig
    const painted = projectBoxFaces(projection, (normal, viewNormal, corners, indices) => {
      const { r, g, b } = this.shade({ normal, viewNormal, color })
      context.fillStyle = rgbaToString({ r, g, b, a: color.a })
      context.beginPath()
      const first = corners[indices[0]]
      context.moveTo(first.x, first.y)
      for (let i = 1; i < indices.length; i++) {
        const point = corners[indices[i]]
        context.lineTo(point.x, point.y)
      }
      context.closePath()
      context.fill()
    })
    if (painted) presentSpatial?.(projection.surface)
  }

  override contains(point: PointType) {
    if (!this.shouldFill()) return false
    const { surface } = this.projection()
    const ray = viewRay(surface.viewProjection, surface.viewport, point)
    return !!ray && surface.intersect(ray) !== undefined
  }

  getBound(): Rect {
    return { x: this.x, y: this.y, width: this.width, height: this.height }
  }

  getTransProps() { return ["x", "y", "width", "height", "depth", "yaw", "pitch"] }

  override getNonTransitionState() {
    return { ...super.getNonTransitionState(), shade: this.shade, intersect: this.intersect }
  }

  intermediateState(
    before: SpatialBox,
    after: SpatialBox,
    ratio: number,
    transitionType: EasingFunction | undefined
  ) {
    return new SpatialBox(this.getIntermediateObj(before, after, ratio, transitionType))
  }

  childSameAs(shape: SpatialBox) {
    return this.x === shape.x && this.y === shape.y &&
      this.width === shape.width && this.height === shape.height && this.depth === shape.depth &&
      this.yaw === shape.yaw && this.pitch === shape.pitch &&
      this.shade === shape.shade && this.intersect === shape.intersect
  }

  private dimensions() {
    return { ...this.getBound(), depth: this.depth, yaw: this.yaw, pitch: this.pitch }
  }

  copy() {
    return new SpatialBox({
      ...this.copyProps(), ...this.dimensions(), shade: this.shade, intersect: this.intersect,
    })
  }

  zeroShape() {
    return new SpatialBox({ ...this.getZeroConfig(), ...this.dimensions() })
  }

  move(offsetX: number, offsetY: number) {
    this.update({ x: this.x + offsetX, y: this.y + offsetY })
  }

  zoom(scale: number) {
    this.update({
      ...this.getZoomPoint(scale, this),
      width: this.width * scale, height: this.height * scale, depth: this.depth * scale,
    })
  }

  private updateGeometry(props: Partial<SpatialBoxProps>) {
    this.x = props.x ?? this.x
    this.y = props.y ?? this.y
    this.width = props.width ?? this.width
    this.height = props.height ?? this.height
    this.depth = props.depth ?? this.depth
    this.yaw = props.yaw ?? this.yaw
    this.pitch = props.pitch ?? this.pitch
    this.area = this.width * this.height
  }

  update(props: Partial<SpatialBoxProps>): this {
    this.updateGeometry(props)
    this.shade = props.shade ?? this.shade
    this.intersect = props.intersect ?? this.intersect
    if (props.transition) this.transition = { ...this.transition, ...props.transition }
    this.globalConfig.gco = props.globalConfig?.gco ?? this.globalConfig.gco
    return this.applyUpdate(props)
  }
}
