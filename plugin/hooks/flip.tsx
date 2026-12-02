// A number that flips when it changes, like a split-flap board: each changed
// digit goes ▀ then ▄ then lands on the new digit, drawn dim while it flips,
// the rightmost first and each next one a frame later. At rest no timer runs.
//
// The terminal and the desktop app draw it (a Client). VS Code and phones get
// the plain number from the hooks module instead.
import type { ClientModule } from 'claude-code'

export type Motion = 'lively' | 'subtle' | 'off'
export type FlipProps = { text: string; color?: string; isDim?: boolean; motion: Motion }

type State = {
  shown: string
  target: string
  frames: string[]
  isFlap: boolean
  stop?: () => void
}

export const FRAME_MS = 45

const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9'

// The frames from one text to the next, the last being the new text. A change
// of length (10m to 9m) or of anything but digits lands at once.
export function flipFrames(from: string, to: string, motion: Motion): string[] {
  if (motion === 'off' || from === to || from.length !== to.length) return [to]
  const changed: number[] = []
  for (let i = to.length - 1; i >= 0; i--) {
    if (to[i] !== from[i]) {
      if (!isDigit(to[i]) || !isDigit(from[i])) return [to]
      changed.push(i)
    }
  }
  const glyphs = motion === 'lively' ? ['▀', '▄'] : ['▄']
  // Digit k (counting from the right) starts k frames late.
  const count = glyphs.length + changed.length
  const frames: string[] = []
  for (let f = 0; f < count; f++) {
    const chars = [...from]
    changed.forEach((pos, k) => {
      const g = f - k
      chars[pos] = g < 0 ? (from[pos] as string) : g < glyphs.length ? (glyphs[g] as string) : (to[pos] as string)
    })
    frames.push(chars.join(''))
  }
  // The last frame has every digit landed: it is `to`.
  return frames
}

const Flip: ClientModule<FlipProps, State> = (props, surface) => {
  const { Text } = surface.elements
  const st = surface.state
  const draw = (text: string, isFlap: boolean) =>
    isFlap || props.isDim ? (
      <Text color={props.color} dimColor>
        {text}
      </Text>
    ) : (
      <Text color={props.color}>{text}</Text>
    )

  if (st === undefined) {
    surface.setState({ shown: props.text, target: props.text, frames: [], isFlap: false })
    return draw(props.text, false)
  }

  if (props.text !== st.target) {
    st.stop?.()
    const motion = surface.isMotionReduced ? 'off' : props.motion
    const frames = flipFrames(st.shown, props.text, motion)
    if (frames.length <= 1) {
      surface.setState({ shown: props.text, target: props.text, frames: [], isFlap: false })
      return draw(props.text, false)
    }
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
    surface.setState({ shown: st.shown, target: props.text, frames, isFlap: true, stop })
    return draw(st.shown, false)
  }

  return draw(st.shown, st.isFlap)
}

export default Flip
