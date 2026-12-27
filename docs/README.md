# docs: the Myelin documentation site

The website that explains the vendordep to students: how to install it, how to use it from robot code, how each
piece works, and a reference page for every public class. Built with Astro Starlight; the pages are Markdown in
`src/content/docs/`.

## Running it

```
cd docs
npm install
npm run dev        # http://localhost:4321/docs/
npm run build      # static site in docs/dist, with the search index
npm run preview    # serves docs/dist
npm run check:links  # after a build: every internal link and anchor
```

It needs Node 22.12 or newer.

## Where it is served

At https://paths.frc5712.com/docs/, from the same Vercel deployment as the editor. The root `tools/vercel-build.sh` builds
the editor, builds this site with the base path `/docs`, and `tools/merge-docs.mjs` copies `docs/dist` into
`editor/app/dist/docs`. The editor's catch-all rewrite leaves `/docs` alone, and its service worker never caches
anything under it. To try the whole thing on one machine:

```
npm --prefix editor/app run build && npm --prefix docs run build && node tools/merge-docs.mjs
npm --prefix editor/app run preview      # http://localhost:5713 and http://localhost:5713/docs/
```

Pages link to each other without the base (`/guides/events/`); `astro.config.mjs` adds it. To serve the site
somewhere else, set `DOCS_BASE` (for example `/`) and `DOCS_SITE` when building.

## Where things go

| Folder (in `src/content/docs/`) | What | Reader |
| --- | --- | --- |
| `start/` | Install it, the files, the first path | A student on day one |
| `guides/` | One robot-code task per page | A student writing robot code |
| `concepts/` | How each piece works, in order: plan, follow, on the fly | A student who wants to know why |
| `files/` | Every key of every file the library reads | Anyone editing a file by hand |
| `reference/<package>/` | One page per public class | Anyone looking up a method |

The home page (`index.mdx`) is the overview: what the library does, which group of pages to read, and what to
know before relying on it. There is no separate overview page in `start/` or `concepts/`; do not add one.

The sidebar is not these folders. It is grouped by what the reader is doing (autonomous paths, driving to a spot,
teleop, on the robot; then how it works, by stage) and is written out in `astro.config.mjs`. A new guide or
concept page must be added there. Regrouping never changes a page's address. `start/`, `files/` and `reference/`
are still listed from their folders, ordered by `sidebar.order` in each page's frontmatter.

The look (colours, type, spacing) is `src/styles/theme.css`. It borrows the workshop site's tokens
(frc5712.com): dark navy, warm paper in light mode, one orange accent, Newsreader for reading, Instrument Sans for
the interface, JetBrains Mono for code and labels.

## Pictures and animations

A page that needs a component is `.mdx`. Four kinds of visual, in the order to reach for them:

| Component | What it is | Where its numbers come from |
| --- | --- | --- |
| `<Scene name="..." caption="..." />` | An animation: the field, a robot driving its recorded run, an optional speed chart, a play bar | `src/lib/scenes.ts`, at build time, from `editor/core` (the real spline, speed plan and follower) and the Rust planner; or `src/data/assists.json` for the rail, the intake assist and the tag goal |
| `<FieldFrames />`, `<StoppingCurve />`, `<TractionBars />`, `<SpeedPlan />` | A drawing | Computed in the component from the library's own functions and defaults |
| `<Clip name="..." caption="..." />` | A screen recording of the editor, looping like a GIF | `editor/app/e2e-screens/clip.spec.ts` records it into `public/clips/` |
| `<Image />` | A screenshot | `editor/app/screenshots/` |

Nothing in a scene is drawn by hand. To add one, write a function in `src/lib/scenes.ts` that builds a path,
drives it with `runFollowerSim` and returns the lines, marks and tracks; then name it in a page. The player
(`src/lib/player.ts`) is one script for every scene: it follows the theme, plays when scrolled into view, and
opens on its last frame for a reader who has asked for reduced motion.

The rail and tag scenes in `src/data/assists.json` are frozen. The Java tool that wrote them
(`DocScenes`) was removed when the rail, the piece assist and the filters moved out of the library into
Precision-Drive's own code (`lib/MIGRATION.md`). They show the default numbers of that time. The rail's have not changed;
the tag tracker has since been rewritten, and the tag page's caption says so. The intake-assist scene in the same file was recorded
from Precision-Drive-2027's code in its simulator (2026-12-23).

To record the editor clip again (it builds the editor and drives Edge):

```
cd editor/app && npx playwright test --config playwright.screens.config.ts clip
```

A caption says what the reader is looking at and where the run came from: the simulated drivetrain, never a
robot.

## Writing rules

The reader is 11 to 18 years old and is probably standing next to a robot. These are the workshop site's rules,
and every page follows them.

**Short** (this comes first: a page that is too long does not get read)

The pattern is PathPlanner's docs: a sentence or two, then a commented code example. The model pages are
`guides/follow-a-path.mdx` and `guides/events.mdx`. Copy their shape.

- Open with one or two sentences. Then the picture, if the page has one. Then code.
- No paragraph longer than two sentences. Most sections are one sentence and a code block, a table or a list.
- The explanation goes in the code's comments, beside the line it explains.
- One idea per section, and the heading says what the reader will do: "Bind it to a command", not "Bindings".
- Facts that are not steps go in a "Good to know" list: a bold lead, then one short sentence.
- A guide does not explain why. It links to the "How it works" page that does.
- If a sentence can go without losing a step, a number or a warning, it goes.

| Kind of page | Prose, not counting code and tables |
| --- | --- |
| Start and guide pages | 150 to 350 words |
| How it works | 250 to 450 words: numbered steps, then a table of the numbers |
| Files | A sentence per section, the tables, one example file |
| Reference | One sentence, where you meet it, an example, then tables only |

**Truth**

- Never invent an API. Every class, method, parameter, default and number comes from the source in `lib/src`
  (or `lib/README.md`, which the code backs). If the source and the README disagree, the source wins.
- Say what has not been checked. The library has not run on a real robot; numbers come from the simulator and the
  bench. Do not write that something "works on the robot".
- No gains to copy. Show the library's defaults (they are in the source); never present a tuned value as the
  answer for a team's robot.

**Voice**

- Flat and procedural, like the CTRE Phoenix 6 docs. Second person. No opinions, no jokes, no hype.
- Plain words first. Name the technical term once, in bold, the first time, with what it means.
- No em dashes, and no parentheses standing in for them. End the sentence or use a comma.
- No emoji. No exclamation marks.
- American spelling: meters, center, color, behavior. The code says `positionToleranceMeters`.
- Units always: meters, seconds, radians or degrees, m/s, m/s². Say which.

**Shape**

- Frontmatter: `title` (a noun phrase, five words at most; a reference page's title is the class name),
  `description` (one sentence, 18 words at most), `sidebar: { order: N }`.
- Do not repeat the title as an `#` heading. Sections are `##`, sub-sections `###`.
- Code blocks are fenced with a language (`java`, `json`, `text`, `bash`). Java examples are Commands v3 on
  WPILib 2027: `Mechanism`, `Command`, `ChassisVelocities`, `Pose2d`. Commands v2 only on its own page,
  `guides/commands-v2.md`. Never `RobotContainer`.
  Lambdas are written `() -> drive.getPose()`, not `drive::getPose`. The drivetrain variable is `drive` and the
  library object is `myelin`.
- Asides are `:::note`, `:::tip`, `:::caution` and `:::danger`. Two per page, three at most. An aside is for
  something that will bite; an explanation belongs in the paragraph.
- Links to other pages are root-absolute with a trailing slash: `/guides/events/`,
  `/reference/myelin/myelin/`. Slugs are the lower-case file names.
- Tables for anything with more than three parallel items: settings, keys, methods, telemetry entries.
- Plain `.md` unless a page needs a component (then `.mdx`). In `.mdx`, a bare `<` or `{` in prose must be inside code.

**A reference page** has, in this order: one sentence on what the class is for, one on where a student meets it,
a short example, then every public constructor, method, field and constant in tables, with units, defaults and
what it throws. No prose paragraphs after the example. Package-private members are left out.

**A concept page** says what problem the piece solves in two sentences, shows what it does as numbered steps,
gives its numbers in a table, and ends with a short list of what it does not do. It links to the reference pages
of the classes it describes.
