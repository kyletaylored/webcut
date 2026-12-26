# Contributing to webcut

The path of every change is the same: a branch, a pull request, `main`, and then
a release. Merging to `main` does not change the live site. Releasing does.

## Make a change

1. Create a branch from `main`.
2. Make the change, with tests for anything the engine does differently.
3. Add a line under **Unreleased** in [CHANGELOG.md](CHANGELOG.md) if someone
   using webcut would notice the change.
4. Run the checks:

   ```sh
   npm run typecheck
   npm test
   npm run check:profiles
   npm run check:release
   npm run build
   ```

5. Open a pull request. The same checks run there, and must pass before merging.

### Rules

- Keep code, docs, fixtures and interface text vendor-neutral: no third-party
  brand names, product names or logos.
- Keep `src/core/` and `src/drivers/hpgl.ts` free of browser APIs.
- webcut is a static site. Do not add anything that needs a server.
- If a golden snapshot changes, check the machine moves before you update it, and
  list the change in the changelog.

## Changelog

The changelog follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Write for the person using webcut, not as a list of commits. Group entries under
**Added**, **Changed**, **Deprecated**, **Removed**, **Fixed** or **Security**.

## Versions

Versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html). What
counts is saved projects, machine profiles and the HPGL sent to a cutter.

| Release | When |
| --- | --- |
| `patch` | Fixes only |
| `minor` | New features. Before 1.0.0, also changes that break saved projects or profiles, or alter the cut of an existing project |
| `major` | From 1.0.0, those breaking changes |

## Release

1. On a branch from an up-to-date `main`, run one of these:

   ```sh
   npm run release -- patch
   npm run release -- minor
   npm run release -- major
   ```

   It moves the **Unreleased** entries under the new version with today's date,
   and updates the version in `package.json` and `package-lock.json`.

2. Check the result, commit it as `Release v1.2.3`, and merge it to `main`.

GitHub Actions does the rest. When `main` has a version with no tag yet, it runs
the checks, deploys the site, then creates the `v1.2.3` tag and a release with
that version's changelog entry. Do not create tags by hand: a version that
already has a tag is not deployed.

## Deploy

The live site is always a release, so the version it shows is exact. To deploy a
release again, or go back to an older one, run the **Check and release** workflow
by hand from `main` and give it the tag, such as `v1.2.3`. That does not create a
new release.
