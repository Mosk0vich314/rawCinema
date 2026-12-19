# rawCinema — the film shelf ("scaffale delle pellicole")

Date: 2026-12-19. Status: approved by the user on 2026-12-19. Mockup: `docs/design/stage2/09-scaffale.html` (variant A,
chosen by the user).

## Intent

The app exists to join cinema and photography: the user's "RNI CINEMA" looks, each a film with its card, are the
heart of it. The other RNI preset groups (film stocks) are useful but are not films. Today every group is a reel
like any other, so the sala gives a film stock the same card and the same weight as a film. The user wants to keep
the film stocks and to show them differently, with RNI CINEMA as the hero. The sala and the films stay as they are
(the user's words: "vorrei mantenere la roba dei film com'era").

## Goals

- "Bobine" lists only cinema reels; the start of the app always proposes a cinema reel.
- Film stocks live on a shelf: a sheet opened from the bottom bar, boxes grouped by family.
- A film stock on the photo shows a film-box label, not a film card.

## Non-goals

- Stacking a film stock on top of the look on the photo. The user wants it and approved it as the next step: the
  sheet will get a switch "sopra il look attuale". It gets its own design (it changes the recipe, the strip, the
  export and saving) and is not built here; nothing here should make it harder.
- Previews of every stock on the photo (no strip for the shelf): the user chose the sheet over a browsable strip.
- Editing which group is a reel and which a family by hand.

## Anti-goal

A look the user could reach before must not become unreachable: every look that is on a reel today is, after this
change, either on a reel or on the shelf.

## Approaches

- A, chosen: the shelf in a sheet. The sala stays cinema only; fastest when the user knows which stock they want;
  no browsing one after the other.
- B: a second, lower row of boxes under the film strip. Browsable, but takes the card's room and puts stocks almost
  level with films, against the intent.
- C: a hero entry for RNI CINEMA in the reel list and the shelf behind one row, a family shown as a strip. Keeps
  previews, but changes the reel list and the strip, which the user wants left alone.

## Design

**Reel or family** [call]. A preset group is a reel when at least one of its looks carries a year or was created in
the app (this is the rule `groupLooks` already uses to put the cinema groups first); every other group is a family
of the shelf. An imported look counts by the year of its imported record (`importedOriginal`, when it has one), so a
year typed onto a stock through the banco's "Aggiorna" does not turn its family into a reel. Corrections stay out of
both, as today. `reelsOf` returns only reels; a new `shelfOf(looks)` returns
the families, by name, each with its looks by title.

**Bottom bar.** With a photo open: reel button, "Scaffale", "Banco", "Esporta". "Scaffale" is absent while the
library holds no family. Before a photo is open the bar is unchanged (the shelf needs a photo to act on) [call].

**The sheet.** Same sheet pattern as "Bobine" (`ReelSheet`): title "Scaffale delle pellicole", then for each family
its name as a small heading and a three-column grid of boxes. A box shows a coloured spine, the look's title on up
to two lines, and is a button of at least 44 px; the stock on the photo is marked `aria-current`. The spine colour
is derived from the family name (a stable hash to a hue), so a family keeps its colour [call]. The sheet scrolls
inside itself; with hundreds of stocks the families after the first are collapsed (`<details>`), the one holding
the current stock open [call]. Tapping a box applies it and closes the sheet.

**A stock on the photo.** It replaces the look on the photo, with the dip, exactly as resting the strip on a frame
does. "Intensità", "Banco" (drafts, save, "Prima") and "Esporta" work on it as on any look; a look saved from it
goes to `OWN_GROUP`, since a family is not a reel [call]. The card's place shows the label: spine, title, family
name, and the film profile's name; "· modificato" as on the card. The presets carry no separate sensitivity field,
so the label shows no ISO box unless the title already contains it [call; differs from the mockup].

**Back to the cinema.** While a stock is on the photo the strip stays where it was, dimmed, with no frame marked as
applied. Moving the strip and resting on a frame applies that frame and the stock leaves. Picking a reel in
"Bobine" does the same. Opening another photo keeps the stock on, as it keeps a look today [call].

**Memory.** Only the reel is remembered across sessions, as today; a session always starts on a cinema reel. If the
remembered name is now a family, the first reel is used.

**Readout and frames.** The strip renders only reels, so the largest strips (the RNI families) are no longer
rendered at all; `FRAME_CAP` then only concerns cinema reels.

## Left to the builder

File and component names, the hash, CSS details within the "Sala buia" variables, test structure. Tests must cover
the reel/family rule, the anti-goal (every non-correction look is in exactly one of the two), applying and leaving
a stock, the label, export and banco on a stock, and the e2e smoke with the real library.
