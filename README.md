# MacroPrep

MacroPrep is a meal-prep planner for turning nutrition targets and ingredients into portions, a shopping list, and a cooking checklist. I built it independently as a browser app and adapted it for iOS, keeping the planning logic shared across both platforms. The app uses a bundled ingredient catalog and stores plans and settings locally, so it runs without an account or an API key.

## Key features

- **Meal planning.** Calculate portions from per-meal calorie and protein goals, or plan around a quantity of protein already on hand. Advanced mode supports additional macro targets, ingredient limits, fixed weights, linked ratios, and pantry constraints.
- **Shopping and prep.** Combine plans into a grocery list, account for pantry stock and user-entered prices, and follow a resumable prep checklist. Enter measured cooked batch weights to update the portions to serve.
- **Saved plans and ingredients.** Save, edit, and duplicate plans, search the bundled catalog, add ingredients from nutrition labels, and export or restore a local JSON backup.
- **iOS label scanning.** Use on-device text recognition to prefill a custom ingredient. Review the extracted values and complete any missing fields before saving.

## Technologies

- **Web:** HTML, CSS, and vanilla JavaScript, with browser storage and a bundled JSON catalog.
- **Development:** Node.js, npm, a build script for packaging web assets, and the built-in Node test runner.
- **iOS:** Capacitor 8, Swift, Swift Package Manager, and Apple Vision. Capacitor plugins provide keyboard handling, preferences, and sharing.

## Project architecture

| Path | Responsibility |
| --- | --- |
| [`index.html`](index.html), [`style.css`](style.css), [`script.js`](script.js) | App shell, responsive styles, basic planning, and UI initialization |
| [`planning.js`](planning.js) | Advanced portion solver, cooking yields, and plan adjustments |
| [`ingredients.js`](ingredients.js), [`foods.json`](foods.json) | Catalog search, custom ingredients, label parsing, and source records |
| [`shopping.js`](shopping.js), [`prep.js`](prep.js) | Shopping aggregation, cost estimates, and guided prep |
| [`persistence.js`](persistence.js), [`native.js`](native.js) | Plan snapshots, JSON backup validation and restore, and the iOS storage adapter |
| [`scripts/build.mjs`](scripts/build.mjs), [`capacitor.config.json`](capacitor.config.json), [`ios/`](ios/) | Web asset packaging and the Capacitor iOS project |
| [`tests/`](tests/) | Node tests and a browser workflow suite |

## Local setup

Clone or download the repository and open a terminal in its root. Use Node.js 22 or newer and npm to install the locked development dependencies.

```sh
npm ci
```

Serve the repository root over HTTP so the browser can load `foods.json`. For example, with Python 3 installed, run the following and open [localhost:8080](http://localhost:8080/). On Windows, use `py -3` in place of `python3` if you have the Python launcher.

```sh
python3 -m http.server 8080 --bind 127.0.0.1
```

## Testing

Run the automated Node suite from the repository root.

```sh
npm test
```

The suite covers portion calculations, catalog data, shopping totals, backup validation, and recovery after interrupted iOS storage writes. With the local server running, open [the browser workflow suite](http://localhost:8080/tests/browser.html) to exercise the UI with isolated test data.

## iOS development

Use macOS with Xcode 26 or newer and the Xcode Command Line Tools. The project's deployment target is iOS 15.4. After `npm ci`, run:

```sh
npm run ios
```

This builds the web bundle into `www/`, syncs it with Capacitor, and opens the existing Xcode project. Run the **App** scheme in a simulator, or select your own signing team and bundle identifier for a physical device. Use `npm run sync` to refresh the native project after web changes. [Capacitor 8 environment setup](https://capacitorjs.com/docs/v8/getting-started/environment-setup#ios-requirements)

The iOS build initializes Capacitor Preferences before loading the shared app. A [custom Swift plugin](ios/App/App/PrepDevice.swift) handles on-device label recognition and presents the native share sheet for backup files.

## Nutrition data and attribution

The bundled nutrient data comes from **USDA FoodData Central**, published by the U.S. Department of Agriculture, Agricultural Research Service, Beltsville Human Nutrition Research Center under CC0 1.0. The catalog includes SR Legacy, Foundation Foods, and Branded Foods records, with FoodData Central IDs and source links in [`foods.json`](foods.json). [USDA FoodData Central](https://fdc.nal.usda.gov/)

Select cooking yield estimates reference USDA Agricultural Research Service tables and the USDA Food Buying Guide. The catalog records the applicable weight basis and source so a dry, raw, or prepared ingredient can be weighed in the form its nutrition data describes. [USDA cooking yield tables](https://www.ars.usda.gov/ARSUserFiles/80400525/data/retn/usda_cookingyields_meatpoultry.pdf) · [USDA Food Buying Guide](https://foodbuyingguide.fns.usda.gov/)

## Technical challenges

- **Balancing competing constraints.** I implemented a simplex-based solver that prioritizes closeness to the selected nutrition targets before considering cost. It reports gaps when the chosen limits prevent an exact match.
- **Keeping prep weights consistent.** I tracked each food's reference weight separately from its estimated or measured cooked weight. That lets a measured batch update serving weights while keeping nutrition tied to the original ingredients.
- **Recovering local data across platforms.** I added versioned backups, snapshot validation, and rollback for interrupted iOS restores. Saved plans retain their original nutrition values when reopened, and tests cover older records and partial writes.
