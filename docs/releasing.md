# How to release Genta

Push a version tag, and [release.yml](../.github/workflows/release.yml) builds the Windows installer, checks it, and publishes it on the [releases page](https://github.com/mafiefa02/genta/releases).

## Cut a release

1. In a pull request, set `version` in `apps/desktop/package.json`, such as `2.0.0-alpha.2`. A part after a hyphen makes the release a pre-release.
2. In the same pull request, read [release-text.md](../.github/release-text.md) and correct what is no longer true. The workflow writes the version in place of `{{version}}`. Before the first version without a pre-release part, remove the paragraph about an early version.
3. Wait for CI. Open the **Release files** job in the run summary, and read the file names, the checksum, and the text that the release would have.
4. Merge the pull request.
5. Tag the merged commit, and push the tag:

   ```bash
   git fetch origin
   git tag v2.0.0-alpha.2 origin/main
   git push origin v2.0.0-alpha.2
   ```

6. Watch the **Release** run on GitHub. When it ends, open the releases page and download the installer once.

If a check fails for a reason outside Genta, use **Re-run failed jobs**. If the code needs a fix, merge the fix with a new version, and tag that version. Do not move a tag that already has a release, because people may have its installer.

## What the workflow checks

The tag runs the whole [CI workflow](../.github/workflows/ci.yml), the same one that a pull request runs. The **Publish** job starts only when all of it passes:

- The tag is `v` and the version in `apps/desktop/package.json`. Otherwise the **Version** job fails and names both.
- Format, lint, types, unused code, tests, and the build pass.
- The installer installs silently on Windows, and the installed app passes the smoke checks.
- The installer has the version in its name, and its SHA-256 checksum file matches it.

**Publish** uploads the same installer that the smoke checks ran on. It is the only job that may write to the repository, and it runs no code from it.

A pull request runs everything except **Publish**, and it has no tag to compare. The `genta-release` artifact of its run holds the files that a release would have.

## Which release is "Latest"

GitHub shows one release as **Latest**, and never a pre-release. The workflow also passes `--latest=false` for a pre-release. Version 1.4.1 therefore stays **Latest** until the first version 2 without a pre-release part, which takes the mark.

Link people to the releases page, not to `/releases/latest`, for as long as version 2 is a pre-release.

## Code signing

The installer is not signed, so Windows warns about an unknown publisher. Signing needs a paid certificate, and nothing is built for it.

It would go in the **Build the installer** step of the `windows` job, because `electron-builder` signs the app and the installer while it builds them. The settings belong under `win` in [electron-builder.ts](../apps/desktop/electron-builder.ts), and the credentials in GitHub secrets. A called workflow does not receive secrets by itself, so `release.yml` would have to pass them to `ci.yml`. After that, remove the section about the warning from the release text only when a fresh download no longer shows it.
