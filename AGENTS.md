# Limitline workflow & releases

## Git checkpoints (always save every step)

- Create a local git commit checkpoint after every meaningful completed step so any regression can be reverted quickly and cleanly (`git revert` / `git checkout`).
- Before starting a new major feature or visual overhaul, ensure the current working state is committed (and pushed to `origin/main` when requested or at milestone releases).
- Keep commit messages concise and scoped to what changed (e.g., `gt7-hud: minimalist pedals, steering wheel bar, radar, top-left map`).

## Fast verification & builds

Avoid running the full 60-file test suite (~6 min) on small or localized updates:

- **CSS / UI styling / static assets only:** run `npm run build:fast` (`vite build`) or `npm run build` (incremental `tsc --noEmit && vite build`). Skip `npm test`.
- **Scoped feature updates (HUD logic, track/forest rendering, studio tools, single physics module):** run `npx vitest run <relevant test files>` (or `npm run test:changed`) and `npm run build`.
- **Core physics, simulation, or cross-cutting refactors:** run `npm test` (fast unit suite) and `npm run build`.
- **Circuit geometry, woodland, or studio releases:** also run `npm run test:audit` (heavy 30-circuit / multi-circuit suites) or `npm run test:all` (both fast + audit suites).

## Releases

The user wants each completed game update deployed to the existing Limitline site unless they ask to keep it local.

Deploy the verified build with `MODAL_PROFILE=limitline modal deploy scripts/modal_app.py`. The `limitline` profile targets the `discordian9639` workspace. The default profile can point to a different workspace.

Verify that the live HTML and main JavaScript bundle at https://discordian9639--limitline.ap-south.modal.run/ match the local files in `dist/`. Report the deployed version or explain what prevented publication.
