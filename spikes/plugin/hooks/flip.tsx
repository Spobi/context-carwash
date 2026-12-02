// Spike question 5: a Client that flips changed digits, then stops its timer.
// At rest no timer runs, so CPU should be about zero while idle.
import type { ClientModule } from 'claude-code'

type Props = { value: string; motion: 'lively' | 'subtle' | 'off' }
type State = {
  // What is on screen now.
  shown: string
  // The value the frames end on.
  target: string
  // Frames still to show, one per tick.
  frames: string[]
  isFlap: boolean
  stop?: () => void
}

const FRAME_MS = 45
const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9'

// Every changed digit goes ▀ then ▄ then the new digit ("subtle" skips ▀).
function framesFor(from: string, to: string, motion: Props['motion']): string[] {
  if (motion === 'off' || from.length !== to.length) return [to]
  const mask = (glyph: string) =>
    [...to].map((c, i) => (c !== from[i] && isDigit(c) && isDigit(from[i]) ? glyph : c)).join('')
  return motion === 'lively' ? [mask('▀'), mask('▄'), to] : [mask('▄'), to]
}

const Flip: ClientModule<Props, State> = (props, surface) => {
  const { Text } = surface.elements
  const st = surface.state

  if (st === undefined) {
    surface.setState({ shown: props.value, target: props.value, frames: [], isFlap: false })
    surface.onPointer(e => {
      if (e.type === 'down') surface.post({ action: 'click', x: e.x, y: e.y })
    })
    return <Text>{props.value}</Text>
  }

  if (props.value !== st.target && st.frames.length === 0) {
    const motion = surface.isMotionReduced ? 'off' : props.motion
    const frames = framesFor(st.shown, props.value, motion)
    const tick = () => {
      const now = surface.state
      if (now === undefined) return
      const [next, ...rest] = now.frames
      if (next === undefined) {
        now.stop?.()
        surface.setState({ ...now, isFlap: false, stop: undefined })
        return
      }
      surface.setState({ ...now, shown: next, frames: rest, isFlap: rest.length > 0 })
    }
    const stop = surface.every(FRAME_MS, tick)
    surface.setState({ ...st, target: props.value, frames, stop })
  }

  return st.isFlap ? <Text dimColor>{st.shown}</Text> : <Text>{st.shown}</Text>
}

export default Flip
