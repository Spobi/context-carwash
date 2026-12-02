# Records docs/plugin.gif. Run from the repo root: vhs docs/demo/plugin.tape
Output docs/plugin.gif

Set Shell "bash"
Set FontSize 16
Set Width 1100
Set Height 620
Set Padding 24
Set Theme "Builtin Dark"
Set TypingSpeed 0

# Build the plugin's rows code first, off camera.
Hide
Type "node docs/demo/plugin.mjs build" Enter
Sleep 10s
Type "clear && node docs/demo/plugin.mjs" Enter
Sleep 400ms
Show
Sleep 27s
