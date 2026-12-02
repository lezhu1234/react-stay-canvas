import type { ActionEvent } from "../../../types/events"
import type { NormalizedActionEvent } from "../contracts"

const optionalScalars = [
  "x", "y", "view", "key", "deltaX", "deltaY", "deltaZ",
  "pointerId", "pointerType", "cancelled", "cancelReason",
] as const satisfies readonly (keyof NormalizedActionEvent<string>)[]

function copyDefined<T, Key extends keyof T>(target: T, source: T, key: Key) {
  const value = source[key]
  if (value !== undefined) target[key] = value
}

export function createActionEventEnvelope<EventName extends string>(
  source: NormalizedActionEvent<EventName>,
  eventName: EventName
): ActionEvent<EventName> {
  const envelope: ActionEvent<EventName> = {
    state: source.state,
    name: eventName,
    pressedKeys: new Set(source.pressedKeys),
    isMouseEvent: source.isMouseEvent,
  }

  for (const field of optionalScalars) copyDefined(envelope, source, field)
  if (source.point) envelope.point = { ...source.point }
  if (source.movement) envelope.movement = { ...source.movement }
  return envelope
}
