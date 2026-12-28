# The look of Ptah

The owner pinned the material: glass and moulded surfaces, a desktop app. This file says how they are used, so that a new screen looks like it belongs.

## Idea

Quiet graphite surfaces, all of one make, and colour that is small and says something, as in the best apps on a Mac. The owner asked for black and grey glass on 25 December 2026 and, the same evening, for colour in it, for polished controls and for nothing bland. A card tinted all over was tried and thrown away: it looked like a neon dashboard. Colour is only ever in a sign, a line or a bar. A test refuses colours that are not on the list below.

## What it says about itself

The owner, 28 December 2026: the interface should clearly communicate the product. So the first page says in one sentence what Ptah does, has the place to begin beside it, and shows for the chosen product the whole way with its own numbers: you say it, it plans, it builds, it tests, it runs it (`Path.tsx`). The recording below is called what it is, a test as it was recorded. With no product yet the same five steps say what will happen. Every other page has to answer within one look: what is this, how does it stand, what can I do.

## The window

`ptah open` shows Ptah in a window of its own (`window/window.py`, Qt's web engine from the system) that paints no ground, so the desktop is seen through it and the compositor blurs it. The sidebar lets the most through and what is read the least. In a browser, where nothing can be seen through, the room in `room.tsx` stands in for the desktop: graphite, with the product's picture as light and shade only. The window has the three buttons of a Mac in their own colours, grey while another window is in front, is moved by its toolbar, and grows by a double click on it.

## The frame

One sidebar for everything (`Side.tsx`): search, the five places of the factory, every product with how it stands, and the open product's pages under its name. One toolbar: the name, what is going on, what waits as one key, how many requirements are met. What is read lies on the window itself, without a box. Only what is broken gets a line across the page. Under 861 px the sidebar gives way to a bar at the top.

## Materials, one job each

- **The room**: see above. It is quiet, because it is never the thing to look at.
- **Everyone at work** (`Agents.tsx`, `Lanes.tsx`, `lanes.css`): the factory, its products and their work as a tree. Each piece of work is one card. Closed it is one line; open it has a lane for each agent on a common clock, the line of now, and lines from whoever asked to whoever did it (the idea of a card with lanes is from a post by Flo, the drawing is ours). Grey behind the line of now is how long such an agent mostly took on this product before; without three earlier times there is none. Whoever works can be told something in the card. Light runs along a branch towards whoever works. The arrow keys walk the tree.
- **Glass** (`.glass`): the controls that float above the content: the sidebar, the keys of the toolbar, the menus. A bright upper edge, blur, one soft shadow. Nothing that is read at length lies on it, and glass never lies on glass.
- **The sheet** (`.sheet`): the calmest ground there is, for what is read: promises, plan, readiness, code. Text has one background everywhere, so its contrast does not depend on the light behind it.
- **Cards** (`--card`, `--rest`): one flat grey with a hairline, for a step, an agent at work, a group of answers. Answers are one list with thin lines between them, not a box each.
- **Keys** (`button`): 32 px high, corners of 8 px, medium weight, all of them. One blue key (`.primary`) per screen: the thing to do next.
- **Wells** (inputs, what a product printed): pressed in. What is typed, printed or selected sits in one.

The product's own window is the brightest thing on the screen. Only a dialog the owner asked for lies over it: glass, a few sentences, one thing to do. Dialogs hang under the page itself.

There is one appearance, dark. It is not a missing light theme.

Glass has to be looked at with a browser that draws it: `--disable-gpu` leaves out the blur.

## The workshop

Home shows one product, large, while its promises are tried on it one after another. The others stand in the sidebar, and on a phone on a shelf, each in small as it looks; one without a screen is a miniature of what it printed. Resting on one brings it up and the whole room changes to its light; pressing goes in. Making something new is one key, not the page. A product with no screen shows what it was asked and what it said; one that is still being made shows its promises and how far it has come.

## How it is built

The product as a machine, in space (`scene/layout.ts` places, `scene/world.ts` draws, `Machine.tsx` puts the names over it; three.js, loaded only when the page is opened).

- A part is a slab; each of its files is a tower, as high as it is long. Nothing is there for decoration: every form stands for something in the code.
- Parts stand on stairs in the order in which the actions reach them. The product's own screen stands behind them, first with what the person did, and at the end with what came back; a product without pages shows what was asked and answered.
- One action at a time: a light goes the way that was observed, one plain sentence for each step, and only that way is drawn. Other connections appear when a part is picked, and then only its own.
- Metal is grey. The one colour is where the light is now. The scene moves aside for the panel that opens over it.
- It rests after half a minute without anybody doing something, and when it is not on the screen. With reduced motion nothing moves and the whole way is lit. Where a computer cannot draw in space, the flat drawing (`Schematic.tsx`) takes its place; `schematic.ts` keeps its lines straight and out of the parts.
- Names are real buttons, so everything works with the keyboard and for a screen reader.

## Proof

One lit pad for one promise, on every screen, always in the same order. Lit is proven, half lit means check again, red with a cross is broken, dark is not tried. Shape as well as colour tells them apart. When everything holds the pads grow small. Pressing a pad opens the recording of that promise being tried.

The promises of a product with pages are a contact sheet: each is the moment that decided it, close up. Pressing a picture lets it grow into its recording, which has the whole room to itself: the rail steps aside until it is closed. A product without pages has nothing to show in pictures, so its promises are a list to read, each with how many things were checked. What is left to prove comes first. The number beside the pads is always "n of m met".

## Who does what

The page Live of a product is one map for agents and people (`Live.tsx`, `live.css`; the idea of a live map of a repository is from a post by Tanbir, the drawing is ours). The line of now divides it: above it stands what waits for the owner and is decided there, below it what happened, newest first. Each piece of work has a lane from the wish to its release. A lane that is open has the colour of the work going on in it, blue while it waits for the owner, and grey once it is over; so no lane has a colour that only tells it from another. Agents have the sign of their trade, people their initials, and nobody is on it who is not in the record: the names on commits and issues.

## Lists

Work, issues, lessons, releases and sessions are rows on a sheet. A row says in one line what the thing is, what became of it and what it cost; opening it shows the rest in place. Rows are never cards. What an agent wrote is given a sentence of our own as its title and kept behind the row. What is not known is called unknown, never zero. The plan reads like a set page: headings, short paragraphs, a measure of about 70 characters.

## Words

What everybody who builds software says already: requirement, test, injected bug, release. A requirement is met, has to be checked again, is broken or was not tried. (The code says claim, check, fault and proven for the same things.) Buttons are a verb and an object. No emoji, no capitals for decoration, no labels above headings. The interface never says that something is met without evidence behind it.

## Colours that mean something

Each is defined once in `base.css` and never stands without a sign and a word.

- **Kinds of work**: planning is violet (`--plan`), design pink (`--shape`), building orange (`--make`), checking cyan (`--check`). They are the same in the process, in the tree of agents, in the bars of who worked when and on the page of time. `marks.tsx` says which agent does which. The four were run through a checker for colour blindness on this ground; the closest pair, violet and cyan, only just passes, which is one more reason for the sign.
- **Blue is the owner** (`--you`): what waits for them, what they press, what they switched on, a step of their own.
- **Lines** in the process run from the colour of the work they leave to that of the work they reach.
- **State**: pale cyan with a tick held, sand is in doubt, soft red is broken.

## Deciding

A decision comes with its case on the same screen: what changes, before and after beside each other, the risk, and one recommendation with its reason. Whatever is still in doubt stands inside the recommendation, in amber, never on another page. An answer is picked first and confirmed where it stands; Enter does both, so nothing is released by a slip. "Try it first" starts the change on a copy of the owner's data. The inbox sorts by urgency, and one line is one question.

Evidence opens large: drag between before and after, or both side by side, through every moment that was recorded, and from there to the whole recording.

## Getting around

The sidebar is the same everywhere, so nothing moves when you go somewhere. P, I, A, T and H go to the five places, 1 to 8 to the pages of the open product, N makes something new, `/` and Ctrl K find anything, `[` puts the sidebar away, Alt with an arrow goes back and forward, `?` shows all keys. Each place is called by what it holds: Products, Inbox, Agents, Timeline, Process. The account is reached from the foot of the sidebar, where the use of the plan stands. On the page of all products, resting on one in the sidebar shows it.

## Activity

What happened to a product, as a line that is read from the top down: what waits, a line for now, then day by day. A change leaves the line, its agents stand on its branch in the colours of their work, and a release joins it again under its number. Beside it stands the one decision that is open. The same record can be played again from the start.

## Settings

Groups of rows: a name and one short line on the left, one control on the right. What is long opens in place. The account page is built the same way: the owner's own Claude account first, an API key folded away.

## The process

The process is a board on which every step is a thing: who works there, what has to be true before work goes on, and whether the owner is asked. Work that fails goes back along a dashed line. Steps of the owner stand among the others and can be written in plain words; the sentence shown is a draft until it is applied.

## Type and size
One scale for everything, in `base.css`: four weights (`--text` to read, `--medium` to choose, `--strong` to name, `--bold` for titles), eight sizes (`--s1` to `--s8`) and three brightnesses (`#fff` for titles, `--ink` for text, `--soft` and `--muted` for what stands behind). Before, 33 weights and as many sizes had each been chosen for one place, and every page looked equally loud. A test refuses new ones.

The system's own face on a Mac, Inter with its display cuts elsewhere, the monospace face only for code, commands and what a product printed. Body text 13 to 15 px, as in an app and not as on a page, headings semibold and only slightly tight. The radius follows the size of the thing: panels are the roundest, then keys and wells, then pads.

## Motion

A product's tile becomes its window when it is opened. Recordings play, slowly enough to read each step. Keys go down. Nothing else moves by itself, and with reduced motion nothing but recordings the owner starts.

## Floor

Text at 4.5:1 on the brightest place its panel can be. Everything reachable by keyboard: 1 to 6 for the places, Ctrl K for everything. Works at 390 px. Solid panels where transparency is turned off.

## The moment of proof
A recording is directed, not replayed. What only prepares runs fast and is one line in the list; so is what repeats with other data. Statements stay long enough to be read. On the one that decides, the picture moves in on the evidence. What was touched is ringed in orange; what a statement rests on is ringed in the light of the product, with a tick. If several things were read together, the ring goes round all of them; it never points at something the statement is not about.

What happens is said in one line under the picture, never on top of it. The line ends on a large key that lights up: "It held", and how much was checked. The home page shows only the scene that decides.

A product without pages, or a check that opens none, shows what was asked and what came back as plain facts; the exact answer is one press away on the promise's own page. What is being watched is never replaced: a newer recording is offered.

The mark of Ptah is a pillar, three bars on a foot: the sign of the craftsman god who made things by naming them. It stands beside the name, at the root of the tree of agents, on what Ptah does itself, and in the browser's tab. It is always drawn in one tone.

Headlines state the verdict and not the name of a page: "Not ready: 23 promises left to prove". Weak checks are part of the verdict. Keys and tokens that a check was handed are not shown, and nothing written for a machine reaches the feed.

## Sizes
Everything is in rem and grows from 15 px at 1440 to 19 px on the largest screens. A product that is meant for the phone first opens its design at that size. On a phone the head of a product is one compact plate, every view fits in one row, and the shelf stays at the bottom edge.
