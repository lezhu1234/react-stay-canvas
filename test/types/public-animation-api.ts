import { Rectangle, type EasingFunction } from "react-stay-canvas"

const shape = new Rectangle({
  x: 0, y: 0, width: 10, height: 10,
  transition: { type: undefined },
})

function consumeTransition(value: Rectangle) {
  const easing: EasingFunction = value.transition.type ?? "linear"
  const duration: number = value.transition.durationMs
  const delay: number = value.transition.delayMs

  // @ts-expect-error The public easing value can be undefined, so consumers must handle it.
  const requiredEasing: EasingFunction = value.transition.type
  // @ts-expect-error An optional easing does not make the resolved duration optional.
  value.transition.durationMs = undefined
  // @ts-expect-error An optional easing does not make the resolved delay optional.
  value.transition.delayMs = undefined

  return { easing, duration, delay, requiredEasing }
}

shape.transition.type = undefined
void consumeTransition(shape)
