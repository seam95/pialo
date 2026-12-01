# Locale runtime and text direction

## Ownership

This module owns locale selection, message formatting, locale loading and shared direction helpers. Message catalogs own translated strings; components own the layout that consumes the current direction.

## Invariants

- The active locale sets document direction and the Base UI direction provider because menus and sliders read provider state independently of the document. Physical OS window controls retain their edge through logical mapping.
- Element direction reads the nearest explicit `dir` attribute so older WebKit can use the same contract without unsupported selector syntax. Retired Hebrew locale `iw` normalizes to the supported locale, and host language applies before a user choice.
- Inserted string values use Unicode first-strong isolation only where RTL text and letters require it, preventing reordering without adding invisible characters to ordinary LTR or numeric values. Numbers retain numeric formatting behavior instead of string isolation.
- Prose direction counts words instead of letters so long quoted Latin terms do not override RTL prose; ties favor RTL, and inline code and URLs do not count. This avoids first-letter direction errors for paragraphs beginning with a product name.
- Numeric display uses Western digits alongside code, token counts and identifiers.


## A dictionary that cannot load

### Ownership

`store.ts` loads a locale chunk and applies it only after it arrives. `lib/settings/appearanceLocale.ts` applies a locale for settings and writes `<html lang>` and `dir`.

### Invariants

- A failed chunk keeps the active locale and its dictionary. It is not replaced with the English dictionary, and the stored preference is not overwritten.
- The stored preference is written only after the target dictionary loads, so the next launch does not restore a language this build could not show.
- Only the newest request may apply its dictionary; a slower earlier request cannot replace a later choice.
- The settings mirror drops a locale that is not the active one.

### Why the switch waits for the dictionary

Showing the new locale in the picker while the page still renders the previous language made the two disagree. The wait is one chunk, and a failure leaves the previous language intact.
