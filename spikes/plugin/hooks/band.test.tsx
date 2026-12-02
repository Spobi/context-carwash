// Spike question 13: does `claude plugin test` run without signing in?
import { expect, test } from 'claude-code/testing'

const BAND = {
  plugin: 'carwash-spike',
  component: 'AbovePrompt',
  // The props a live 80x30 session handed the band (spikes/PLUGIN-FINDINGS.md).
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 30,
    bodyColumns: 75,
    scroll: { offset: 0, bodyRows: 29 },
    view: {},
  },
} as const

test('the band draws the wash button on every surface', async ($, on) => {
  // The spike logs every band it draws: the hooks here stand in for the host.
  on('clock.now', () => ({ value: 0 }))
  on('env.get', () => ({ value: undefined }))
  on('fs.write', () => ({ value: undefined }))
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ key: 'wash' })) !== undefined).toBe(true)
    await ui.unmount()
  }
})

test('the click cue says Tap on a phone and Click on desktop', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  on('env.get', () => ({ value: undefined }))
  on('fs.write', () => ({ value: undefined }))
  const phone = await $.ui.mount({ ...BAND, surface: 'mobile' })
  expect((await phone.find({ type: 'Text', text: /Tap →/ })) !== undefined).toBe(true)
  await phone.unmount()
  const desk = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await desk.find({ type: 'Text', text: /Click →/ })) !== undefined).toBe(true)
  await desk.unmount()
})
