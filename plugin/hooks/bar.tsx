// The context bar, filling or emptying one cell at a time when the reading
// changes after a reply, then still. Each lit cell keeps the status line's
// colour for its position; the hooks module hands the colours over.
import type { ClientModule } from 'claude-code'

import type { Motion } from './flip'

export type BarProps = { lit: number; colors: string[]; motion: Motion }

type State = { lit: number; target: number; stop?: () => void }

// Milliseconds a cell: the lively fill reads as a pour, the subtle one as a
// quick settle.
export const CELL_MS = { lively: 28, subtle: 14 } as const

const Bar: ClientModule<BarProps, State> = (props, surface) => {
  const { Text } = surface.elements
  const st = surface.state
  const cells = props.colors.length
  const draw = (lit: number) => (
    <Text>
      [{props.colors.slice(0, lit).map((color) => <Text color={color}>█</Text>)}
      {lit < cells ? <Text dimColor>{'░'.repeat(cells - lit)}</Text> : null}]
    </Text>
  )

  if (st === undefined) {
    surface.setState({ lit: props.lit, target: props.lit })
    return draw(props.lit)
  }

  if (props.lit !== st.target) {
    st.stop?.()
    const motion = surface.isMotionReduced ? 'off' : props.motion
    if (motion === 'off') {
      surface.setState({ lit: props.lit, target: props.lit })
      return draw(props.lit)
    }
    const tick = () => {
      const now = surface.state
      if (now === undefined) return
      if (now.lit === now.target) {
        now.stop?.()
        surface.setState({ lit: now.lit, target: now.target })
        return
      }
      surface.setState({ ...now, lit: now.lit + Math.sign(now.target - now.lit) })
    }
    const stop = surface.every(CELL_MS[motion], tick)
    surface.setState({ lit: st.lit, target: props.lit, stop })
    return draw(st.lit)
  }

  return draw(st.lit)
}

export default Bar
