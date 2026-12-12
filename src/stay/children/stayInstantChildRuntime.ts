import type { ChildLayerRuntime, ChildPointHitRuntime } from "./runtimeContracts"
import type { StayInstantChild } from "./stayInstantChild"

export const stayInstantChildLayers: ChildLayerRuntime<StayInstantChild> = {
  dirtyLayers: (child) => child.getUpdatedLayers(),
  drawn: (child, layerIndex) => child.layerDraw(layerIndex),
  occupiedLayers: (child) => child.getLayers(),
}

/** Root and empty selections never need to run a user's intersection callback. */
export function includesPointerCandidate<T>(candidates: readonly T[], root: T) {
  return candidates.some((child) => child !== root)
}

export const stayInstantChildPointHits: ChildPointHitRuntime<StayInstantChild> = {
  contains: (child, point, view, spatialId) => child.containsAt(point, view, spatialId),
}
