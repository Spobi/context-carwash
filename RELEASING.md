# Releasing

1. `npm test`
2. `claude plugin validate plugin && claude plugin test plugin`
3. Add the changes to `CHANGELOG.md`.
4. `npm version patch -m "Release %s"`. Its `version` script gives `plugin/.claude-plugin/plugin.json` the same number and copies the shared rules into the plugin, in the same commit.
5. `npm publish`
6. `git push --follow-tags`

npm goes before the push: plugin users get whatever `main` holds when they update, so a plugin that relies on a new `carwash bridge` field must never reach them before the npm side does. Don't use `claude plugin tag`, which makes `carwash--v…` tags beside the `v…` ones. From 0.3.0 on, anything pushed to `main` is a plugin release, so unfinished plugin work goes on a branch.

## Warning people on a broken version

Everyone on the version sees the warning under their meter, and when a session starts, within a day:

```sh
npm deprecate context-carwash@"<=0.1.6" "Briefs can be lost on /clear. Please update."
```

Publish the fix first, so the update command it shows gets the fixed version. Keep the message short: it is cut at 200 characters. To take a warning back:

```sh
npm deprecate context-carwash@"<=0.1.6" ""
```

npm also shows this message to anyone installing that version.
