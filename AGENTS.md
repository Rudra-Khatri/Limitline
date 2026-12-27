# Limitline releases

The user wants each completed game update deployed to the existing Limitline site unless they ask to keep it local.

Run `npm test` and `npm run build` before publishing (for minor UI/CSS-only updates, skip `npm test` and run `npm run build` only). Deploy the tested build with `MODAL_PROFILE=limitline modal deploy scripts/modal_app.py`. The `limitline` profile targets the `discordian9639` workspace. The default profile can point to a different workspace.

Verify that the live HTML and main JavaScript bundle at https://discordian9639--limitline.ap-south.modal.run/ match the local files in `dist/`. Report the deployed version or explain what prevented publication.
