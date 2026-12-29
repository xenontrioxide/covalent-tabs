# Developing Covalent Tabs

## Build and test

Use Node.js 22 and npm, matching the GitHub Actions build. Run the following commands from the repository root.

```sh
npm ci --ignore-scripts
npm run package
```

Microsoft’s VSIX packager (`@vscode/vsce`) runs `npm test` through the `vscode:prepublish` hook. The build checks the extension and webview with strict TypeScript settings, checks formatting and runs the tests. It writes `covalent-tabs.vsix` to the repository root after all checks pass.

- `npm run compile` type-checks the webview and compiles the extension against the minimum supported VS Code API. Keep `@types/vscode` aligned with `engines.vscode`.
- `npm test` runs the same checks without packaging.
- `npm run format` applies Prettier. Run `npm run lint` to check ESLint rules and formatting.

The tests simulate VS Code and the webview DOM. The CMake File API fixture in [test/fixture.cjs](test/fixture.cjs) defines two projects and a pair of targets that share source files. The default test suite runs without a CMake installation.

For a visual check, install the VSIX in VS Code and open a configured CMake workspace. Check that shared files retain their file icons and display the same blended color under each target.

## Debugging

Select **Test Covalent Tabs in VS Code** in Run and Debug to check view activation and refresh in a real extension host. This separate smoke test requires a desktop session. Branch pushes and pull requests run the Node test suites and package the VSIX.

Open the repository in VS Code and press **F5** to compile and launch the Extension Development Host. Open a CMake workspace in that window and select Covalent Tabs. Set breakpoints in `src/` in the original window. For the webview, run **Developer: Toggle Developer Tools** in the development window and inspect `media/tabs.js`.

## Folder icons

The folder icons are CSS masks. Edit `media/folder-open.svg` and `media/folder-closed.svg` directly. The stylesheet selects the icon based on `aria-expanded` and applies the group color.

## Publishing a release
1. Run `npm version patch --no-git-tag-version` to update both `package.json` and `package-lock.json`. Use `minor` or `major` for larger releases.
2. Commit the changes and push the branch to GitHub.
3. Tag that commit with the version prefixed by `v`. For example, for version 0.5.3, run `git tag v0.5.3` and then `git push origin v0.5.3`.

The workflow checks the version, runs the tests, builds the VSIX and attaches it to a new GitHub release.