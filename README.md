# Moinen's Invincible - Plus Ultra

[![Foundry VTT v14](https://img.shields.io/badge/Foundry_VTT-v14-f06a2f)](https://foundryvtt.com)
[![Latest release](https://img.shields.io/github/v/release/Hexnen/invincible-plus-ultra?label=release)](https://github.com/Hexnen/invincible-plus-ultra/releases/latest)

A comic-book layer for the Invincible system in Foundry VTT. It restyles the sheets and chat cards, letters your rolls
with splash words, and adds the tools a table needs around them: a tactical fight mode, a Challenges HUD, a character
generator, a team and base card, an activity log, statistics and an end-of-session review.

![A tactical fight: initiative cards at the top, the Challenges HUD and the GM desk on the right, party cards and the action bar at the bottom](docs/images/tactical-combat.webp)
<sub>A tactical fight in progress on a mech hangar map. Everything on screen except the map comes from this module.</sub>

## Contents

- [Features](#features)
- [Sheets and chat](#sheets-and-chat)
- [Rolls that hit like a comic](#rolls-that-hit-like-a-comic)
- [Tactical combat](#tactical-combat)
- [Character generator](#character-generator)
- [Team, statistics and the end of a session](#team-statistics-and-the-end-of-a-session)
- [Installation](#installation)
- [Getting started](#getting-started)
- [For module developers](#for-module-developers)
- [Credits](#credits)

## Features

| | |
|---|---|
| **Sheets and chat cards** | Character, challenge, vehicle and item sheets, the roll dialog and roll cards in one comic look |
| **Roll splash** | Splash words, a rarity ribbon and sixes and stress badges after every roll, over the token or full screen |
| **Token reactions** | Hits, damage numbers, speed lines and lettered sound words on the map |
| **Challenges HUD** | Challenge Rating and Time Limit of every challenge on the scene, in the top-right corner |
| **Tactical combat** | Initiative cards, an action budget, an action bar, party cards and a GM desk |
| **Character generator** | Roll a whole hero from a code, lock what you like, edit by hand, then apply |
| **Team & base** | One card for the team: base, upgrades, events, gear and vehicles |
| **Log, statistics, review** | An activity log on every sheet, per-hero statistics and a guided end-of-session review |

## Sheets and chat

Every sheet of the system gets the same comic treatment: bold attribute boxes, animated Health and Resolve bars,
and a side rail with the module's tools. The **Log** tab records what happened to the hero: rolls, damage, Resolve
spent, generated builds and your own notes, with filters and search.

![A hero sheet with the attributes on the left and the activity log on the right](docs/images/sheet.webp)
<sub>A hero sheet with its activity log. The pictures in this README hide the system's own artwork, so sheet backgrounds look plainer than they do in play.</sub>

![Left: two roll cards in chat, one collapsed and one with its dice expanded. Right: the roll dialog](docs/images/roll-cards.webp)
<sub>Left: roll cards with **Push** and **Accept**, the second one expanded to show each die. Right: the roll dialog in the module's look.</sub>

## Rolls that hit like a comic

After each roll a splash word appears over the roller's token, sized and coloured by how good the result is. Rare
results get a rarity ribbon ("1 in 115") and a full-screen burst; pushes and stress get their own badges. Each player
picks placement, size, display time and how much motion they want in the settings prefixed "Splash".

![A splash word with a halftone burst over a hero token](docs/images/roll-splash.webp)
<sub>One frame of a rare-result splash. In play it lands, holds and leaves in about two seconds.</sub>

Tokens react on the map too: a hit gets speed lines, a lettered sound word and the damage number.

![Left: the impact frame with speed lines. Right: the sound word and the damage number a moment later](docs/images/token-reactions.webp)
<sub>Left: the impact frame of a hit. Right: a moment later, the sound word and the damage dealt.</sub>

Things a still picture cannot show: the dice effects for Dice So Nice, comic slash transitions between scenes, blood
on sheets with the Splatter module, and the sounds.

## Tactical combat

Press **Tactics** in the combat tracker (or **Begin Combat** below it for an ordinary fight). Tactical combat adds
initiative cards across the top, an action budget and an action bar for whoever acts, party cards for the heroes, and
a GM desk that says who the table is waiting for. The Challenges HUD keeps every challenge's progress and time in view.

![A versus screen: the heroes on a blue side, the enemies on a red side](docs/images/versus.webp)
<sub>The versus screen that opens a tactical fight.</sub>

## Character generator

The generator walks through rank, concept, powers, talents, attributes, life, persona and team. You can roll a whole
hero at once, lock the rows you like and roll the rest again, or edit any row by hand. A hero code (seed plus settings)
always rolls the same hero, so you can share it. Nothing is written to the actor until you apply.

![The character generator on its roll board, with the running totals on the right](docs/images/character-generator.webp)
<sub>The roll board: hero code, roll settings, then one block per step. The right column checks points, slots and warnings as you go.</sub>

## Team, statistics and the end of a session

![The Team & base card with the base tab open](docs/images/team-base.webp)
<sub>The **Team & base** card: members, rank from the members, the base and its upgrades, events, gear and vehicles.</sub>

![Left: statistics for one hero. Right: the end-of-session review](docs/images/stats-session.webp)
<sub>Left: **Statistics** from the Plus Ultra menu, split into tactical and loose rolls. Right: the end-of-session review, one question at a time for every hero.</sub>

## Installation

In Foundry, open **Add-on Modules → Install Module** and paste this manifest URL:

```
https://github.com/Hexnen/invincible-plus-ultra/releases/latest/download/module.json
```

**Requirements**

- Foundry VTT v13 or newer (verified on v14).
- The Invincible system, version 2.1.0 or newer.
- Optional: Dice So Nice (dice effects) and Splatter (blood on sheets).

This module replaces the standalone **Invincible: Comic Splash** module and **Invincible - Sheet Plus** (its old id).
Disable both once Plus Ultra runs; their settings are copied over once.

## Getting started

1. Enable the module in your Invincible world and reload.
2. Open any hero sheet. The tools sit in the side rail; the generator is the wand button in the title bar.
3. Make a roll. The splash appears over your token; tune it under **Configure Settings** ("Splash" settings).
4. For the table-wide options, use the star **Plus Ultra** button in the scene controls and **Plus Ultra: table settings** in **Configure Settings**.
5. Put heroes and enemies on a scene, add them to the combat tracker and press **Tactics**.

## For module developers

The module exposes its parts on `game.modules.get("invincible-plus-ultra").api`, for example `splash.preview()`,
`chargen`, `session`, `stats` and `menu.add()` for your own button in the Plus Ultra menu. These are meant for macros
and companion modules; read the code under `scripts/` for the exact shapes.

Interface languages: English and Polish.

## Credits

This is an unofficial fan module for the Invincible roleplaying game system. The bundled open fonts (Anton, Bangers,
Patrick Hand and the lettering fonts) are under the SIL Open Font License; each `OFL.txt` sits next to its font, and
the lettering fonts are listed in [scripts/letters/ATTRIBUTION.md](scripts/letters/ATTRIBUTION.md).

Made by Hexnen. Bugs and ideas: [issues](https://github.com/Hexnen/invincible-plus-ultra/issues).
