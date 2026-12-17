# Release Process

This document describes how releases work in this monorepo.

## Overview

Releases are automated via
[Release Please](https://github.com/googleapis/release-please). On every push
to `main`, Release Please analyzes commits and maintains a release PR with
version bumps and changelogs for affected packages.

## Commit Message Format

Releases are driven by commit messages using
[Conventional Commits](https://www.conventionalcommits.org/):

```
type(scope): description
```

### Types

| Type    | Version Bump | Description           |
| ------- | ------------ | --------------------- |
| `feat`  | Minor        | New feature           |
| `fix`   | Patch        | Bug fix               |
| `chore` | None         | Maintenance (no bump) |

### How Packages Are Identified

Release Please uses **file paths** to determine which packages are affected by a
commit. A commit touching files in `packages/ip/` will bump `@hertzg/ip`,
regardless of the commit scope. Scopes are still used for changelog formatting.

## Releasing

1. Merge feature/fix commits to `main` using Conventional Commits
2. Release Please automatically creates/updates a release PR with:
   - Version bumps in each affected package's `package.json`
   - Per-package `CHANGELOG.md` entries
3. When ready to release, merge the release PR
4. Release Please creates per-package GitHub Releases with tags
5. The same workflow run publishes every package to JSR and to npm, in two
   jobs: `publish-jsr` and `publish-npm`

`package.json` is the only place a version lives. A sibling dependency is
written `workspace:^`, so it follows the sibling's version without a sync step.

## What Gets Published

Both registries ship the same modules: the ones the `files` list in a
package's `package.json` selects.

| Registry | Contents                           | Built by              | Published by      |
| -------- | ---------------------------------- | --------------------- | ----------------- |
| JSR      | TypeScript source                  | `_tools/build_jsr.ts` | `bun x jsr publish` |
| npm      | `.js` + `.d.ts`, bundled `@std/*`  | `_tools/build_npm.ts` | `npm publish <tarball> --provenance` |

- `_tools/build_jsr.ts` writes a `jsr.json` beside each `package.json`. It is
  generated and ignored by git. Never edit or commit one.
- `_tools/build_npm.ts` writes `dist/<scope>/<name>/`. A dependency written as
  `npm:@jsr/...` (every `@std/*` package) is copied into the tarball as a
  bundled dependency, because a consumer installing from the npm registry
  cannot reach npm.jsr.io.
- `_tools/build_npm.ts` also writes the `README.md` npm shows: the name, the
  `description`, the install command and a link to `homepage`, the JSR page
  with the examples and API docs. An npm page only changes with a new version.
- Never run `bun publish` or `npm publish` inside `packages/`. That would ship
  TypeScript source with unresolvable dependencies. Only `dist/` is publishable.
- Both publishes skip versions that already exist (`jsr publish` prints
  "Skipping, already published" and succeeds; the npm loop checks
  `npm view name@version` first). Publishing again is always safe.
- npm packages go out dependencies first. The order is computed from each
  `package.json`, so `@hertzg/binstruct` is published before every
  `@binstruct/*` package. A failure midway never leaves a package on npm whose
  sibling dependency is missing.

Both registries authenticate the workflow through OIDC. No publish token is
stored anywhere, and none should be added: npm is ending direct publishing with
tokens that bypass 2FA.

Permissions are per job. `release-please` gets `contents: write` and
`pull-requests: write`. The two publish jobs get `contents: read` and
`id-token: write`. The workflow runs only on `push` to `main` and on manual
dispatch from `main`, never on `pull_request`.

## Adding a Package to npm

npm only lets a trusted publisher be set on a package that already exists, so a
new package needs one manual step before its first release. It needs npm 11.15
or newer, `npm login`, and 2FA on the account.

1. Publish an empty placeholder, version `0.0.0`, from a scratch folder that
   holds nothing but a `package.json` with the name and version:
   `npm publish --access public`
2. Let the release workflow publish it from then on:
   `npm trust github <name> --repo hertzg/jsr-monorepo --file release-please.yaml --allow-publish`
3. Release the package within 2 days, by merging the release PR or by running
   the workflow by hand. A trusted publisher that has not published by then
   expires and has to be created again.

## Finishing a Half-Done Release

Say JSR published and npm failed, or the reverse. There are two ways to finish:

1. **Re-run failed jobs.** On the workflow run, choose "Re-run failed jobs".
   Only the failed publish job runs again. It keeps the `releases_created`
   result of the first attempt.
2. **Run the workflow by hand.** Choose "Run workflow" on `main` in the Actions
   tab. Release Please is skipped. Both publish jobs build whatever version each
   `package.json` holds and publish only what a registry is missing.

Do not use "Re-run all jobs". Release Please has already tagged the release, so
it reports no new release, and every publish job is skipped.

## Checking a Release Locally

```bash
bun _tools/build_jsr.ts && bun x jsr publish --dry-run   # add --allow-dirty with uncommitted changes
bun _tools/build_npm.ts && bun _tools/verify_npm.ts
```

`verify_npm.ts` packs every built package, installs each tarball into a
throwaway project with `bun` and with `npm`, imports every `exports` entry
under `bun` and `node`, and type-checks them. CI runs both lines on every PR.

## Configuration

- `release-please-config.json` — package definitions and release types
- `.release-please-manifest.json` — current version tracking

## Troubleshooting

### Version Not Bumped

If a package version wasn't bumped:

1. Verify commit type is `feat` or `fix` (not `chore`)
2. Verify the commit touches files within the package's directory
3. Check the release PR for the package's changelog entry

### A Dependency Bump Was Not Released

A dependency range lives in the `package.json` of the package that uses it, so
a bump is a change inside that package's directory. It still needs a `fix` or
`feat` commit to produce a release: a `chore` commit bumps nothing.
