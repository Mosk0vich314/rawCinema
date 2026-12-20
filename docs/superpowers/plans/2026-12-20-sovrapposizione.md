# Stacking a film stock on a look — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A switch "Sopra il look attuale" in the shelf sheet puts a film stock on top of the look on the photo, drawn in series (the look's layers and colour table, then the stock's), on the photo, the strip, the banco and the export.

**Architecture:** `RenderRecipe` holds a list of colour tables, each with the number of layers drawn before it, and the renderer keeps one 3D texture per table. `stackRecipes(base, over, amount)` joins two recipes. The sala holds one more piece of state, `over`, and composes the recipe wherever it draws; the strip renderer is told the recipe to put on every frame.

**Tech Stack:** React 19, TypeScript, Vite 7, Vitest (jsdom), WebGL2, Playwright (GPU tests and e2e).

**Spec:** `docs/superpowers/specs/2026-12-19-sovrapposizione-design.md` (approved 2026-12-20). Read it; it is the authority.

## Global Constraints

- Anti-goal of the spec: nothing that works today with the switch off may change (reels, the shelf, a stock replacing the look, drafts, export). Existing tests keep passing; where a test only names the old recipe shape (`table`, `tablePosition`) it is rewritten to the new shape with the same meaning, never weakened.
- A single look must render exactly as before: no reference value in `tests/gpu/*.test.mjs` is changed.
- The repository is public. No real file, no value copied from a real file, no title of a real RNI stock or of a user preset in code, tests, fixtures or docs. Made-up names only ("Aurora 200", "Pellicola 3", "Scaffale di prova").
- UI text is Italian, exactly: switch "Sopra il look attuale"; chip text "sopra: <title>"; chip button accessible name "Togli la pellicola sopra"; slider label "Intensità pellicola" while a stock is on top (else "Intensità"); save sheet line "La pellicola sopra non viene salvata nel look."; banco title suffix " + <stock title>".
- Code, comments, commit messages and docs in English. Comments say what the code does or why, in the style of the files touched. Appearance stays within "Sala buia" (the variables of `src/ui/sala/sala.css`).
- Checks before every commit: `npm test` and `npm run typecheck` pass. Commit after each step that leaves the tree green; imperative English subject. Never push.
- Only two levels: one look (or a stock that replaced it) and one stock on top. No saving of the combination.

## Review Focus

1. The stock on top is picked before its recipe has been read: the photo keeps the look alone (no error, no flash of the original) and changes once the recipe arrives; `aria-busy` on the photo stays true until then. (Task 4, test 15)
2. A re-import (`libraryVersion` bumped) that still holds the stock keeps it on top, drawn from the newly stored record; one that deleted it takes it off and returns Intensità to 100. (Task 4, test 13)
3. After an export the strip renderer is made again: the new one must draw its frames through the stock without the user touching anything. (Task 4, test 17)
4. Intensità dragged across many values with a stock on top: the photo follows every value, the strip restarts its frames only once the slider has rested, and never drops the frames it shows while it redraws them. (Task 2 step 5, Task 4 test 6)
5. A lost and restored WebGL context with two tables in the recipe: both textures are uploaded again. (Task 1 step 2; no test can lose a context in jsdom, so the reviewer reads the code path)

---

### Task 1: A list of colour tables in the recipe and the renderer

**Files:**
- Modify: `src/domain/recipe/layer.ts` (`RenderRecipe`), `src/domain/recipe/buildRecipe.ts`, `src/domain/recipe/variants.ts`, `src/domain/compare/ablation.ts`, `src/engine/gl/renderer.ts`, `src/harness/main.ts`
- Modify (tests, to the new shape): `buildRecipe.test.ts`, `variants.test.ts`, `ablation.test.ts`, `src/data/lookRecipes.test.ts`, `src/engine/thumb/stripRenderer.test.ts`, and any other file that `git grep -n -E "tablePosition|\.table\b" -- src tests tools` shows building or reading a `RenderRecipe`
- Test: `tests/gpu/table.test.mjs` (one new test)

**Interfaces:**
- Produces, in `layer.ts`:

```ts
export interface RecipeTable {
  table: RgbTable
  amount: number
  /** Number of layers drawn before this table (0: before every layer; layers.length or more: after all of them). */
  after: number
}

export interface RenderRecipe {
  /** Applied in array order. */
  layers: LayerParams[]
  /** In drawing order: after never decreases along the array. */
  tables: RecipeTable[]
  seed: number
  baseCurveEnabled: boolean
}
```

  `table` and `tablePosition` leave `RenderRecipe`. `RecipeOptions.tablePosition` stays (the comparison tool uses it): `buildRecipe` turns it into `after` — `afterLayers` gives `layers.length`, `betweenLayers` gives `Math.min(1, layers.length)`.
- Harness (`src/harness/main.ts`): the JSON spec keeps `table` and `tablePosition` as shorthand for one table (so no existing GPU test changes) and gains `tables?: (TableSpec & { after?: number })[]` (`after` defaults to the number of layers); giving both `table` and `tables` throws.

- [ ] **Step 1: Change the type and make the domain compile.** `buildRecipe` builds `tables: []` or one entry; `scaleRecipe` multiplies every table's amount by k and keeps `after`; `ablateRecipe` drops every table when `ablation.table`; `NO_LOOK` and `NEUTRAL_RECIPE` have `tables: []`. Rewrite the unit tests' assertions to the new shape with the same meaning (`recipe.table?.amount` becomes `recipe.tables[0]?.amount`, `toBeNull()` becomes `toEqual([])`, the position assertion becomes `tables[0].after`: 1 for `betweenLayers` with two layers, 2 for `afterLayers`). Add to `buildRecipe.test.ts`: a look whose profile is given with `betweenLayers` has `after` 1, and `after` is never above the number of layers.

- [ ] **Step 2: Renderer.** In `renderer.ts`:
  - `setRecipe` validates every table (samples length, as today) and throws when `after` decreases along the array, is negative or is not an integer.
  - One 3D texture, one optional gamma texture and one `TableUniforms` per distinct `RgbTable` object in the current recipe, kept in a `Map` keyed by the table object: a table already uploaded is not uploaded again; one no longer in the recipe is deleted; after a restored context every table of the current recipe is uploaded again; `destroy()` deletes them all. The same `RgbTable` object appearing twice in a recipe uses one texture.
  - `render`: for `i` from 0 to `layers.length`, draw every table whose `after` is `i` (the last iteration also takes any `after` above `layers.length`), in array order, then layer `i`. `drawTable` takes the table entry to draw. Units `UNIT.rgbTable` and `UNIT.gamma` are reused for each table pass.
  - Update the file's header comment to describe the list.

- [ ] **Step 3: Harness spec.** `recipeOf` in `src/harness/main.ts` as in Interfaces.

- [ ] **Step 4: GPU test, two tables in series.** In `tests/gpu/table.test.mjs` add `'two tables are drawn one after the other, in the order of the list'`, with the file's helpers, on `COLOURS`:
  - no layers, `tables: [{ table: table(INVERT_RED), amount: 1 }, { table: table(DESATURATE), amount: 1 }]` differs from the reverse order by more than 8 on at least one channel of at least one colour;
  - each order matches the reference the file's single-table tests compute in JS, applied twice in that order, within the largest tolerance those tests use;
  - `tables: [INVERT_RED at amount 1, DESATURATE at amount 0]` gives the same bytes as `table: INVERT_RED` alone;
  - with two layers that do not commute with the table (use fields the harness's `LayerSpec` really has, for example an exposure layer and a saturation layer), `tables: [{ table: T, amount: 1, after: 1 }]` gives the same bytes as the shorthand `table: T, tablePosition: 'betweenLayers'`.

- [ ] **Step 5: Verify.** `npm test` and `npm run typecheck` pass; `npm run test:gpu` passes with no reference value changed (read `tests/gpu/serve.mjs` for how the harness is built and served; if no GPU browser is available on this machine, say so in the report instead of skipping silently). `tools/compare/*.mjs` read `options.tablePosition`, which is unchanged; run their tests if `npm test` does not collect them (check `vite.config.ts`).

- [ ] **Step 6: Commit** — "Hold a list of colour tables in the render recipe".

---

### Task 2: `stackRecipes` and the strip renderer's stock on top

**Files:**
- Modify: `src/domain/recipe/variants.ts`, `src/domain/recipe/variants.test.ts`, `src/engine/thumb/stripRenderer.ts`, `src/engine/thumb/stripRenderer.test.ts`, `src/ui/sala/strip.testutil.ts` (if it fakes the strip renderer)

**Interfaces:**
- Consumes: `RenderRecipe.tables`, `RecipeTable.after` (Task 1).
- Produces:

```ts
// variants.ts
/**
 * base with over drawn after it: base's layers and tables, then over's, scaled to amount (0..1) as scaleRecipe does.
 * seed and baseCurveEnabled are base's. amount <= 0 returns base itself. Never mutates.
 */
export function stackRecipes(base: RenderRecipe, over: RenderRecipe, amount: number): RenderRecipe

// stripRenderer.ts, added to StripRenderer
/** The recipe drawn on top of every frame (null: none), at amount 0..1. Frames are rendered again; the ones on
 *  screen stay until their replacement arrives. */
setOver(over: { recipe: RenderRecipe; amount: number } | null): void
```

- [ ] **Step 1: Failing tests for `stackRecipes`** in `variants.test.ts` (recipes built with the file's helpers: base with 2 layers and one table with `after: 2`, over with 2 layers and one table with `after: 1` and amount 0.8; stacked at 0.5):
  - `layers` has 4 entries: base's two (the same objects), then entries equal to `scaleLayer(over.layers[i], 0.5)`;
  - `tables` equals `[base.tables[0], { table: over.tables[0].table, amount: 0.4, after: 3 }]` (amount `toBeCloseTo`);
  - `seed` and `baseCurveEnabled` are base's, with over's set to other values;
  - `stackRecipes(base, over, 0)` is `base` (`toBe`);
  - a base with no layers and no table stacked at 1 has over's layers and tables (`after` unchanged) and base's seed;
  - neither argument is mutated (deep-equal to a clone taken before).
- [ ] **Step 2:** Run `npx vitest run src/domain/recipe/variants.test.ts`; expect the new tests to fail on the missing export.
- [ ] **Step 3:** Implement `stackRecipes`.
- [ ] **Step 4:** Run the file; expect PASS. Commit — "Add stackRecipes".

- [ ] **Step 5: Failing tests for `setOver`** in `stripRenderer.test.ts`, with the file's `setup()` fakes:
  - with `setOver({ recipe: OVER, amount: 0.5 })` called before `setReel`, every `setRecipe` call receives `withoutGrain(stackRecipes(lookRecipe, OVER, 0.5))`;
  - `setOver` after a reel of 3 frames is fully rendered: no `(index, null)` report is made and no bitmap is closed at the call; as each frame is rendered again its new bitmap is reported and the old one of that index is closed after that report; at the end the 3 old bitmaps are closed and the 3 new ones are not;
  - `setOver(null)` after that renders the frames again with the look's own recipe;
  - `setOver` with the same recipe object and the same amount as the current ones does nothing (no new `setRecipe` call);
  - with `cap: 2` and a reel of 5 fully settled, `setOver` then a full settle: the old bitmaps of indices not rendered again are reported null and closed, so that afterwards exactly the kept frames' new bitmaps are open;
  - `setReel`, `setPhoto` and `destroy` during a refresh: every old and new bitmap is closed, none twice (count `close` calls per fake bitmap);
  - a frame whose recipe read fails during a refresh: its old bitmap is reported null and closed;
  - the timings restart at `setOver` as they do at `setReel`.
- [ ] **Step 6:** Run `npx vitest run src/engine/thumb/stripRenderer.test.ts`; expect the new tests to fail.
- [ ] **Step 7: Implement.** A refresh is a new generation that does not drop the frames: the bitmaps the receiver holds move to a "stale" map, the queue is reset around the current centre, and `finish` closes a stale bitmap when its index gets a new one (after the report), is given up on, or is dropped by the cap; when the loop of a generation runs out of frames to render, every bitmap still stale is reported null and closed. `dropFrames` also closes the stale ones. Update the file's header comment.
- [ ] **Step 8:** `npm test`, `npm run typecheck`; commit — "Draw the strip frames through a stock on top".

---

### Task 3: The switch, the chip and the banco's two lines

**Files:**
- Modify: `src/ui/sala/ShelfSheet.tsx`, `ShelfSheet.test.tsx`, `src/ui/banco/Banco.tsx` (`BancoTopBar`), `Banco.test.tsx`, `src/ui/banco/SaveSheet.tsx`, `SaveSheet.test.tsx`, `src/ui/sala/sala.css`, `src/ui/banco/banco.css` (if the line needs a rule), `src/ui/sala/Sala.tsx` (only the two new props of `ShelfSheet`, see step 4)
- Create: `src/ui/sala/OverChip.tsx`, `src/ui/sala/OverChip.test.tsx`

**Interfaces:**
- Produces:

```ts
// ShelfSheet: two new required props
stacking: boolean
onStacking(on: boolean): void

// OverChip.tsx
/** The stock on top of the look, named above the card, with the button that takes it off. */
export function OverChip(props: { look: Look; onRemove(): void }): JSX.Element

// BancoTopBar and SaveSheet: one new optional prop each, the title of the stock on top
over?: string | null
```

- [ ] **Step 1: Failing tests.**
  - `ShelfSheet.test.tsx`: the dialog holds `getByRole('switch', { name: 'Sopra il look attuale' })`, before the first family in document order; `aria-checked` is `"false"` with `stacking={false}` and `"true"` with `stacking`; a click calls `onStacking(true)` (`onStacking(false)` when on) and calls neither `onPick` nor `onClose`; the focus on mount still goes to the box it went to before (the existing focus tests pass with only the two new props added).
  - `OverChip.test.tsx`: for a look titled "Aurora 200" in group "Scaffale di prova" the chip's text contains "sopra: Aurora 200"; `getByRole('button', { name: 'Togli la pellicola sopra' })` calls `onRemove` once per click; the root's style variable `--sala-spine` equals `spineColor('Scaffale di prova')`.
  - `Banco.test.tsx`: `BancoTopBar` with `over="Aurora 200"` and a draft titled "Notte" shows a level-2 heading whose text starts with "Notte" and contains " + Aurora 200"; without `over` the heading is as today.
  - `SaveSheet.test.tsx`: with `over="Aurora 200"` the dialog contains "La pellicola sopra non viene salvata nel look."; without it the text is absent.
- [ ] **Step 2:** Run the four files; expect the new tests to fail.
- [ ] **Step 3: Implement.** The switch is a `<button type="button" role="switch" aria-checked>` in a row between the sheet's title and `.sala-shelf-body`, drawn as a small track with a knob (amber when on) with its label beside it; its rules go under `.sala-shelf` so they beat the `.sala button` reset (see how `.sala-shelf-box` does it). `OverChip` follows `StockLabel` for the family and the spine colour (`familyName`, `spineColor`): one line, a narrow spine bar, the text, the ✕ button with a touch target of at least 40 px. A long title ends in an ellipsis; the button stays inside the screen at 360 px width.
- [ ] **Step 4:** In `Sala.tsx` pass `stacking={false}` and a no-op `onStacking` so the tree compiles (Task 4 wires them). `npm test`, `npm run typecheck`. Commit — "Add the stacking switch, the chip of the stock on top and the banco's lines".

---

### Task 4: The sala wires the stock on top

**Files:**
- Modify: `src/ui/sala/Sala.tsx`, `src/ui/sala/Sala.test.tsx`; `src/ui/sala/strip.testutil.ts` if the fake strip needs `setOver`
- If `Sala.tsx` would grow past about 700 lines, move the stock-on-top state and its recipe loading into a hook `src/ui/sala/useOver.ts`; otherwise keep it inline.

**Interfaces:**
- Consumes: `stackRecipes`, `StripRenderer.setOver` (Task 2); `ShelfSheet`'s `stacking` and `onStacking`, `OverChip`, the `over` prop of `BancoTopBar` and `SaveSheet` (Task 3). `exportFileName`: src/engine/export/tiles.test.ts:1, src/engine/export/tiles.test.ts:29, src/engine/export/tiles.test.ts:31, src/engine/export/tiles.test.ts:35, src/engine/export/tiles.test.ts:39, src/engine/export/tiles.test.ts:43, src/engine/export/tiles.ts:28, src/ui/sala/usePhotoSession.ts:14, src/ui/sala/usePhotoSession.ts:264.

**Behaviour (the spec's sections State, The switch, On the photo, Intensità, Banco, Export, Leaving, Notes):**

- State: `over: Look | null` (the stock on top), `stacking: boolean` (the switch; `useState(false)` in `Sala`, so it lasts until the app is closed), and the stock's saved recipe read with `recipes.get(over)` (never its draft). `top` is that recipe once it is the recipe of the current `over`, else null.
- Recipe on the photo: with `top`, `stackRecipes(<the look's or the draft's recipe at full strength>, top.recipe, intensity / 100)` in the sala and in the banco alike; without it, as today. "Prima" in the banco is the saved look with the stock on top at the same amount. `dipKey` changes when a stock goes on or comes off, so the dip plays. `aria-busy` on the photo is true while `over` is set and `top` is null.
- A box picked with the switch on: if the stock is the look on the photo (`applied?.id`), nothing happens and the sheet stays open; otherwise `over` becomes it, Intensità goes to 100, the sheet closes and the focus returns to "Scaffale". `stock`, `applied` and the strip's centre are untouched. With the switch off: as today, and `over` is taken off (Intensità 100 if one was on).
- The sheet's `currentId` is `over?.id` with the switch on, `stock?.id` with it off.
- `OverChip` above the card or the label, with a photo open and not in the banco; its button takes the stock off and sets Intensità to 100.
- The strip is not dimmed by `over` (only by `stock`, as today); moving it changes `applied` after the rest and keeps `over`.
- Intensità: one slider and one `intensity` state. Its label is "Intensità pellicola" while `over` is set.
- Strip frames: `strip.setOver(top ? { recipe: top.recipe, amount: intensity / 100 } : null)` at once whenever `top` changes, and `STRIP_OVER_REST_MS = 250` (exported) after the last change of Intensità while a stock is on top; `startStrip` gives a newly made strip renderer the current value before `setReel`.
- Notes under the card or label: the look's, then the stock's, without repeating an identical line.
- Banco: `BancoTopBar` and `SaveSheet` get `over={over?.title ?? null}`. Saving saves the look underneath only (`saveFromBanco` is not changed), and the stock stays on top afterwards.
- Export: the composed recipe; the title given to the session is the look's title and the stock's joined with `" + "`, the stock's alone on "Originale". Read what `exportFileName` does to those characters and keep the file name the spec asks for, "<photo>-<look> + <stock>".
- `showLooks` (after an import or a save): `over` becomes the stored look with its id, or null with Intensità 100 when it is gone.
- Another photo: `over` stays (Intensità goes to 100 as today, which is the stock at full strength).

- [ ] **Step 1: Failing tests** in a new `describe('Sala with a stock on top')` in `Sala.test.tsx`, reusing the helpers of `describe('Sala with the shelf')` (the made-up family, `recipeOf`, the fake strip, the export mock):
  1. the switch is off when the shelf is first opened; turned on, the sheet closed and opened again, it is still on;
  2. switch on, a box picked: the sheet closes, the chip "sopra: <title>" shows above the card (which still shows the centre frame's look), the strip is not dimmed, the slider is named "Intensità pellicola" and reads 100, and the recipe last drawn on the photo equals `stackRecipes(await recipeOf(look), await recipeOf(stock), 1)`;
  3. Intensità moved to 40: the photo's recipe equals `stackRecipes(look, stock, 0.4)`; moved to 0: it is the look's own recipe;
  4. the strip moved to another frame and rested: the chip stays and the photo's recipe is the new look under the same stock;
  5. the chip's button: the chip goes, the slider is named "Intensità" and reads 100, the photo's recipe is the look alone;
  6. the fake strip's `setOver` is called with `{ recipe: <the stock's recipe>, amount: 1 }` once the stock is on, with `null` when it is taken off, and after changes of Intensità only once `STRIP_OVER_REST_MS` has passed (several changes within that time give one call, with the last amount);
  7. switch on and the stock that is already on the photo as a replacement picked again: nothing changes and the sheet stays open;
  8. a stock replaced the look (switch off, label shown), then switch on and another stock picked: the label stays with the chip above it, and the recipe is the first stock under the second;
  9. with a stock on top, switch off and a box picked: that stock replaces the look, the chip goes, Intensità reads 100;
  10. with the switch on, the sheet marks `aria-current` on the box of the stock on top;
  11. export with a stock on top at Intensità 40: `exportJpeg` receives `stackRecipes(look, stock, 0.4)` and the exported file's name contains both titles joined by " + ";
  12. banco with a stock on top: the top bar's heading contains " + <stock title>"; a slider moved draws `stackRecipes(<the draft's recipe>, stock, 1)`; pressing the photo draws the saved look under the stock, labelled "Prima"; the save sheet shows "La pellicola sopra non viene salvata nel look."; "Salva come nuovo look" stores a look whose settings and profile are the draft's alone, and the chip is still there back in the sala;
  13. an import that still holds the stock keeps the chip; one that deleted it removes the chip, and the slider reads 100 under "Intensità";
  14. another photo opened: the chip stays;
  15. the stock's recipe arriving late (a profile read that resolves on demand): until it arrives the photo keeps the look alone and `aria-busy` is "true"; then the stack is drawn and it is "false";
  16. a stock whose film profile is missing put on top: `MISSING_PROFILE` shows under the card;
  17. after an export (which destroys and remakes the strip renderer) the new fake strip receives `setOver` with the stock before its `setReel`.
- [ ] **Step 2:** Run `npx vitest run src/ui/sala/Sala.test.tsx`; expect the new tests to fail and every existing one to pass.
- [ ] **Step 3: Implement** as described under Behaviour.
- [ ] **Step 4:** `npm test`, `npm run typecheck`, `npm run build`. Commit — "Put a film stock on top of the look in the sala".

---

### Task 5: End-to-end step and docs

**Files:**
- Modify: `tests/e2e/smoke.mjs`, `CLAUDE.md`

- [ ] **Step 1: e2e.** Add a step `stack` right after `shelf` in `tests/e2e/smoke.mjs` (or extend `shelf`, whichever keeps the made-up families' cleanup in one `finally`). With a photo open and the strip resting on a look of the first reel: record the photo's pixels the way the banco step does to tell that the photo changed; open "Scaffale", turn on the switch "Sopra il look attuale", pick `TEST_STOCK`; check that the chip names it, the card (region "Scheda del look") is still shown, the strip is not dimmed and the photo changed after the dip; take the screenshot `sovrapposta.png` in the screenshot folder; set Intensità to 0 with the keyboard and check the photo is back to the recorded one (the file's own comparison and tolerance); set it back to 100; export and check that the download's name contains " + " and both titles and that its size is `FULL_SIZE`; press the chip's button and check that the chip is gone and the slider is named "Intensità". The made-up stocks are copies of a stored look: if a copy on top does not change the photo enough to be told apart, give the made-up stock one changed setting of its own (for example `Saturation: -60` in `settings.values`), a made-up value.
- [ ] **Step 2:** `npm run e2e`: every step passes (it needs `tools/local.json`, present on this machine; without it the real-file steps skip, and the report must say so). Look at `sovrapposta.png` and `scaffale.png` (the switch must be visible in it) and describe them in the report.
- [ ] **Step 3: CLAUDE.md.** In "Commands and layout": the recipe's list of tables and `stackRecipes`, `OverChip` among the sala components, the e2e sentence. In "The film shelf": replace the sentence saying stacking has no design with a paragraph "Stacking (2026-12-20)": what it does, the paths of the design and the plan, the limits (two levels, not saved as a look, exposure summed and grain and vignette combined over all layers, about twice the passes), status "built on branch `sovrapposizione`, not merged, not pushed, not seen on the phone". In "Open items": saving a combination as a look needs its own design; the strip's fluidity with a stock on top is to be checked on the phone.
- [ ] **Step 4:** Commit — "Cover stacking end to end and describe it in CLAUDE.md".
