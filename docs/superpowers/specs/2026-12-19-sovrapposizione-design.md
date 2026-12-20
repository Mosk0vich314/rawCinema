# rawCinema — stacking a film stock on a look ("sopra il look attuale")

Date: 2026-12-19. Status: approved by the user on 2026-12-20; built on branch `sovrapposizione` (2026-12-20). Follows `2026-12-19-scaffale-design.md`, which named this as
the next step.

## Intent

The user sometimes gets striking results by putting one filter on top of another and wants that in the app. The film
(the cinema look) stays the hero; a film stock from the shelf can be laid over it, the way a photo is printed through a
second film.

## Goals

- A switch "Sopra il look attuale" in the shelf sheet. Off: a stock replaces the look, as today. On: the stock goes on
  top of the look on the photo.
- With a stock on top, the strip stays alive: the user browses the films and sees each one through the stock.
- Intensità mixes the stock on top over the look underneath.
- The export is what the photo shows.

## Non-goals

- More than two levels (one look, one stock on top).
- Saving the combination as a look. A stored look has one film profile; storing a pair changes the look model, the
  import rules and the banco, and gets its own design once the user has tried stacking. Until then the combination
  lives for the session and in the exported JPEG.
- Reproducing Lightroom's behaviour when a second preset is applied (it overwrites the sliders it carries and replaces
  the profile). The user was shown the difference and went with real stacking; whether the results they remember came
  from Lightroom was not established.
- Editing the stock on top in the banco. The banco edits the look underneath.

## Anti-goal

Nothing that works today with the switch off may change: reels, the shelf, a stock replacing the look, drafts, export.

## Approaches

- A, chosen: in series. The photo goes through the whole look (its sliders, its film profile's sliders, its colour
  table), then through the whole stock in the same way: two colour tables one after the other. New to the engine,
  which holds one table today; gives results Lightroom cannot.
- B: merge, as Lightroom does. The stock's sliders overwrite the look's and its profile replaces the look's. Needs no
  engine change, but it is not "on top": the first film's colour table is lost.
- C: both, behind a second switch. Rejected: two modes for one idea, and nobody asked for it.

## Design

**Recipe** [call]. `RenderRecipe` holds a list of tables, each with its amount and the number of layers drawn before
it, in place of one table and one position. A look alone gives one table after its two layers, as today. A stack is
the look's layers and table followed by the stock's layers and table: `stackRecipes(base, over, amount)` in
`src/domain/recipe/variants.ts`, where `amount` (0..1) scales the stock's layers and table as `scaleRecipe` does.
The renderer draws the adjust passes and the table passes in that order and keeps one 3D texture per table. As for
the two layers of a look today, exposure of every layer is summed in the base pass, and grain and vignette are
combined over all layers; this is a limit of "in series" to state, not to fix here.

**State.** The sala gets one more piece of state, the stock on top (`over`), next to the look on the photo
(`applied`, which may itself be a stock that replaced the look). The photo, the strip frames, "Prima" in the banco
and the export all draw `applied` (or its draft) with `over` on top.

**The switch.** At the top of the shelf sheet, a switch (`role="switch"`) "Sopra il look attuale", off at the start
of a session and remembered until the app is closed. With it on, a tap on a box puts that stock on top and closes the
sheet; the box of the stock on top is the one marked current. Putting a stock on top of itself is refused quietly
(the box does nothing).

**On the photo** [call]. The film's card stays, since the film is still what is being shown. Above it a small chip
names the stock, with its spine colour, and removes it:

    ▍ sopra: Aurora 200   ✕

The strip is not dimmed. Moving it changes the look underneath; the stock stays on top, and the frames are rendered
again through it (at most `FRAME_CAP` frames, as today). When `applied` is itself a stock that replaced the look,
the label shows as today, with the chip above it.

**Intensità** [call]. With a stock on top the slider mixes the stock: 0 is the look alone, 100 the stock at full
strength; the look underneath stays at 100. Its label reads "Intensità pellicola" while a stock is on top. Putting a
stock on top sets it to 100; taking it off returns the slider to the look, at 100.

**Banco.** It edits the look underneath, as today; the photo shows the draft with the stock on top at the Intensità
it had, so the edit is judged in the combination. The top bar's title gains " + <stock title>". Saving saves the look
underneath only, and the save sheet says so in one line ("La pellicola sopra non viene salvata nel look.").

**Export.** The composed recipe, at the Intensità shown. The file name carries both titles: "<photo>-<look> + <stock>".

**Leaving.** The chip's ✕ takes the stock off. Picking a stock with the switch off replaces the look and takes the
stock on top off too. Opening another photo keeps it. A re-import that no longer holds it takes it off. The stock on
top is drawn as saved: a draft of that stock, if one exists, is not used [call].

**Notes.** The card's notes (missing profile, unsupported table) of both the look and the stock are shown.

**Cost.** About twice the passes per draw (four adjust passes and two tables). To be seen on the phone, on the
preview, the strip and the full-size export; if the strip suffers, its frames may be drawn through the stock only
when the strip rests.

## Left to the builder

Names, the renderer's texture bookkeeping, CSS within "Sala buia", test structure. Tests must cover: one look alone
renders exactly as before (the GPU tests' reference values unchanged); the order of passes for a stack; amount 0
equals the look alone; the switch off behaves as today; chip, Intensità, banco, export and re-import with a stock on
top; and an e2e step with made-up families that stacks, checks the photo changed, and exports.
