# Covalent Tabs

Covalent Tabs groups open editors by CMake target in VS Code. For example, an application and its test suite can each have a `main.cpp`. The target names distinguish the two files, while the **2 targets** label identifies the files they share.

```text
Metrics (1)
  CMakeLists.txt
metrics_cli (3) Metrics
  main.cpp
  version.cpp   2 targets
  version.hpp   2 targets
metrics_tests (3) Metrics
  main.cpp
  version.cpp   2 targets
  version.hpp   2 targets
Miscellaneous (1)
  hello.py
```

In `metrics_tests (3) Metrics`, the number counts open tabs for the target and `Metrics` is the parent project. CMake configuration files appear under their project. **Miscellaneous** collects unmatched files at the bottom of the list.

## Installation

Requires VS Code 1.106 or later.

### Install a release

Download the `.vsix` under **Assets** on the GitHub release page. In VS Code, run **Extensions: Install from VSIX…** and select the file.

### Build from source

With Node.js 22 and npm installed, run these commands from the repository root.

```sh
npm ci --ignore-scripts
npm run package
code --install-extension ./covalent-tabs.vsix
```

The package is written to the repository root. **Extensions: Install from VSIX…** also works if the `code` command is unavailable.

## Open the view

Open a CMake workspace and run **View: Open View…** → **Covalent Tabs**. Drag the view title to move it. Only open files appear in the list.

If all files appear under **Miscellaneous**, check the [CMake configuration](#cmake-configuration).

## Shared files

In the example above, both targets use `version.cpp`. The two rows open the same tab. Closing it removes both rows.

To display a shared file under one target, click the diamond beside the file (or the × followed by the target count when color mixing is off), then select a target. This choice applies to that file in the current workspace. Select **Use workspace setting** to clear it.

Set `covalentTabs.multipleTargets` to `project` to list shared files once under their common project. Files without a common project still appear under each target. These display settings have no effect on CMake or clangd.

## Folder shortcuts

Right-click a target or project to reveal its source directory in Explorer, open it in the system file manager, or start a terminal there. The directory comes from the `CMakeLists.txt` that defines the target or project. **Miscellaneous** has no single source directory, so these shortcuts are hidden.

**Close All** closes unpinned tabs across all editor groups. To close just one folder’s tabs, choose **Close All in Target**.

## Pinning

Right-click a file and choose **Pin Tab** to pin it in VS Code. A shared tab shows the same pin under each target.

**Pin Target** moves a target to the top of Covalent Tabs and protects the tabs listed under it from bulk close commands in this view. The pin is saved per workspace and also applies to files opened later. Closing the last tab hides the target until a file in it opens again.

Click a pin icon to unpin the tab or target. Unpinning a target preserves individual tab pins. Explicitly closing a single tab still works with either kind of pin.

## CMake configuration

Covalent Tabs reads the CMake File API codemodel from an existing build directory. It does not run CMake.

Set `covalentTabs.buildDirectory` to the directory used by CMake, such as `build` (the default) or `out/debug`. Each workspace folder can have its own build directory.

If the build directory lacks a codemodel reply, create a query and configure the project again. This example uses a POSIX shell in the project root and a build directory named `build`.

```sh
mkdir -p build/.cmake/api/v1/query
touch build/.cmake/api/v1/query/codemodel-v2
cmake -S . -B build
```

Run **Covalent Tabs: Refresh** after CMake finishes. If configuration or refresh fails, the view can still show the last successful result.

If only a few files stay in **Miscellaneous**, check whether CMake lists them as target sources. Headers included only through `#include` can be missing from that list. Covalent Tabs skips utility targets, and paths through symlinks or outside the workspace may fail to match.

## Settings

Search for `@ext:local.covalent-tabs` in VS Code Settings.

| Setting | Default | Options |
| --- | --- | --- |
| `covalentTabs.buildDirectory` | `build` | Use a relative or absolute path. Leave empty to turn off target discovery. |
| `covalentTabs.configuration` | Empty | Choose a configuration such as `Debug`. Empty uses the first one CMake lists. |
| `covalentTabs.multipleTargets` | `all` | Show shared files under each target or use `project` to group them under a common project. |
| `covalentTabs.projectLabel` | `description` | Show the project beside the count, use `title` for `metrics_tests/Metrics`, or hide it with `off`. |
| `covalentTabs.showFileBars` | `true` | Show a colored bar beside each file. |
| `covalentTabs.mixColors` | `true` | Turn off to use each folder’s color for shared files and hide the diamond. |

To customize the palette, set `covalentTabs.group1` through `covalentTabs.group16` in `workbench.colorCustomizations` using six-digit hex colors. Groups reuse colors once all 16 are in use.

## Development

The repository’s `DEVELOPMENT.md` covers tests, formatting, folder icons and releases.

## License

Covalent Tabs uses the [Zero-Clause BSD license](https://opensource.org/license/0bsd). Anyone can use, modify and distribute it, including commercially, without attribution.
