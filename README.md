# Codeword Fill

Type `--/` in any form field in Firefox, pick one of your codewords, press Enter.

## Try it (until Firefox closes)
1. Open `about:debugging#/runtime/this-firefox`
2. **Load Temporary Add-on**, then choose `extension/manifest.json`

Firefox removes temporary add-ons when it closes, so do not enter all your details yet.

## Install it permanently
Normal Firefox only keeps add-ons signed by Mozilla. Signing is free and can stay unlisted:
1. Sign in at https://addons.mozilla.org/developers/
2. **Submit a New Add-on**, then **On your own**
3. Upload `dist/codeword-fill-1.1.0.zip`. No separate source code is needed: nothing is minified.
4. Download the signed `.xpi` and open it with Firefox

For a later update, raise `version` in `extension/manifest.json`, zip the contents of
`extension/` again and upload that as a new version.

## Practice form
One field per scenario, each with its own result. Codeword Fill cannot run on pages opened
straight from disk, so serve it:

    python3 -m http.server 8765 --bind 127.0.0.1 --directory ~/codeword-fill/practice

1. In the settings page, use **Restore backup** with `practice/sample-details.json`
   (made-up details; every codeword starts with `test_`), then press **Save**
2. Open http://localhost:8765/practice-form.html

## Limits
- Does not run on password fields, `about:` pages, addons.mozilla.org or Google Docs.
- Checkboxes, radio buttons and file uploads are still yours to click.
- For private windows, allow it in `about:addons`.
- Do not save passwords or card numbers (see below).

## Where details are stored
In one unencrypted file inside the Firefox profile folder (`about:support`, Profile Directory).
The settings page shows the exact file:

    storage/default/moz-extension+++<id>^userContextId=4294967295/idb/3647222921wleabcEoxlt-eengsairo.sqlite

## Test
`GECKODRIVER=/snap/firefox/current/usr/lib/firefox/geckodriver node test/run.mjs`

Add `practice` at the end to check the practice form instead.
