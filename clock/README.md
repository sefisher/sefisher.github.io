# International clocks

A standalone, buildless clock for https://fishydiy.com/clock/ and GitHub Pages.

Open the page to see Washington DC, Abbey Wood, Perth, Yokosuka, and Canberra. Choose **Configure** (or press **Esc**) to change display names and timezones, add or remove locations, choose 12/24-hour time, hide seconds, or select the reference timezone for date differences. Save applies the draft; Cancel/Esc discards it. **Ctrl+S** saves while settings are open. **F** or the Full screen button opens full-screen mode where supported.

Settings are stored only in this browser, under `fishydiy.world-clock.v1`. They do not change the Raspberry Pi or other visitors' settings. Times use the device's clock and the browser's timezone database, including automatic daylight saving transitions. No account, API key, server process, tracking, or external runtime dependency is required. Initial loading requires access to the website.

Each clock shows a current time zone indicator (such as EST/EDT, GMT/BST, AWST, JST, or AEST/AEDT) beside its UTC offset. Hover over the indicator for the full current time zone name and IANA identifier. Labels follow the date's timezone rules, including daylight saving transitions; some regions use a GMT offset where the browser has no localized abbreviation.

## Hosting

Copy this folder's contents into `clock/` in the GitHub Pages publishing repository. For FishyDIY's Hugo source, the same files belong under `static/clock/`, which Hugo copies to the generated site unchanged. Keep paths relative inside the clock folder. The existing homepage, domain/CNAME, and other projects remain intact.

To preview locally: `python -m http.server 8766` in this folder, then open http://localhost:8766/. JavaScript modules require HTTP hosting, rather than opening index.html as a local file.

## Checks

Run `node --test core.test.mjs` from this folder to check daylight saving transitions, midnight/date comparisons, validation, timezone aliases, and flag availability. Browser checks cover editing, persistence after reload, cancellation, invalid zones, and narrow-screen overflow.

## Assets

Country flags: flag-icons 7.3.2 by Panayiotis Lipiridis, https://github.com/lipis/flag-icons (MIT). License and attribution are in assets/flags/. Converted to circular PNGs; US star SVG markers were expanded for correct rasterization. Fonts: DejaVu Sans and DejaVu Sans Mono, with their license in assets/FONT-LICENSE.txt. Timezone-to-country mappings use the public-domain IANA timezone database; browser support determines which timezone choices are shown.
