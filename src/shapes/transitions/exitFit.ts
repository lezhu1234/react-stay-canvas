import { sampleNativeShape } from "./composition"
import { crossfadeTransition } from "./crossfade"
import type { ShapeTransitionModule } from "./types"

const exitFitMode = "scene-exit-fit"

/** A fading composition keeps every visible component and its native geometry. */
export const exitFitTransition = Object.freeze<ShapeTransitionModule>({
  id: exitFitMode,
  contractVersion: 1,
  matches: ({ after }) => after.mode === exitFitMode,
  sample: (sample) => {
    const { before, after } = sample
    // A sampled exit can become a new target for a different composition.
    if (before.components.length !== after.components.length) return crossfadeTransition.sample(sample)
    return before.components.map(({ shape, opacity }, index) => ({
      shape: sampleNativeShape(shape, after.components[index].shape, sample),
      opacity,
    }))
  },
})
