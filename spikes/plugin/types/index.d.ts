// State the spike band reads while drawing.
declare module 'claude-code' {
  interface PluginState {
    'carwash-spike': {
      // Show six extra rows, to see how tall the band may grow (question 8).
      tall: boolean
      // Count the demo timer down every few seconds, to judge the flip (question 5).
      demo: boolean
      // The demo timer's seconds left.
      left: number
    }
  }
}
