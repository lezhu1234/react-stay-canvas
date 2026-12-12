import {
  PredefinedEventList,
  type CanvasRuntimeTools,
  type EventProps,
  type PointerRelease,
  type StayCanvasProps,
} from "react-stay-canvas"

const quickRelease = {
  ...PredefinedEventList.ClickEvent,
  conditionCallback: ({ release }) => {
    const facts: PointerRelease | undefined = release
    return facts !== undefined && facts.durationMs <= 500
  },
} satisfies EventProps<string>

const custom: StayCanvasProps<"click"> = { eventList: [quickRelease] }

const composed: EventProps<string> = {
  ...PredefinedEventList.ClickEvent,
  conditionCallback: (props) =>
    !props.store.get("panning") && PredefinedEventList.ClickEvent.conditionCallback(props),
  successCallback: ({ store }) => { store.set("selected", true) },
}

declare const worker: CanvasRuntimeTools
worker.registerEvent(quickRelease)
worker.registerEvent({
  ...PredefinedEventList.ClickEvent,
  name: "tap",
  conditionCallback: ({ release }) =>
    release !== undefined && !release.dragActivated && release.viewDistance < 4,
})

void custom
void composed
