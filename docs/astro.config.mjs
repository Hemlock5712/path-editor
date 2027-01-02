import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { unified } from '@astrojs/markdown-remark';

// The docs are served from the editor's site, under /docs (see ../vercel.json).
const site = process.env.DOCS_SITE ?? 'https://paths.frc5712.com';
const base = process.env.DOCS_BASE ?? '/docs';

// Pages link to each other with root-absolute paths ("/guides/events/"). This puts the base in front of
// them, in Markdown links and in components' href attributes, so the pages never have to know it.
function withBase() {
  const prefix = base.replace(/\/$/, '');
  const fix = (url) => (typeof url === 'string' && url.startsWith('/') && !url.startsWith('//') ? prefix + url : url);
  const visit = (node) => {
    if (node.type === 'link') node.url = fix(node.url);
    if (node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement') {
      for (const attr of node.attributes ?? []) {
        if (attr.type === 'mdxJsxAttribute' && attr.name === 'href') attr.value = fix(attr.value);
      }
    }
    for (const child of node.children ?? []) visit(child);
  };
  return (tree) => visit(tree);
}

/** Reference pages that are gone, by package and class, all sent to one page. */
const to = (page, classes) => Object.fromEntries(classes.split(' ').map((c) => [`reference/${c}`, page]));

const sub = (label, items) => ({ label, collapsed: true, items });

export default defineConfig({
  site,
  base,
  trailingSlash: 'always',
  // Pages that were folded into others: their old addresses still land somewhere.
  redirects: {
    '/start/overview/': `${base.replace(/\/$/, '')}/`,
    '/concepts/overview/': `${base.replace(/\/$/, '')}/`,
    // four pages became Get started, and two went to where they are looked up
    '/start/install/': `${base.replace(/\/$/, '')}/start/`,
    '/start/drivetrain/': `${base.replace(/\/$/, '')}/start/`,
    '/start/first-path/': `${base.replace(/\/$/, '')}/start/`,
    '/start/project-files/': `${base.replace(/\/$/, '')}/files/`,
    // the guides became one page for each thing to do, the concepts three pages, and the classes robot code never
    // names are read in the source
    ...Object.fromEntries(
      Object.entries({
        'guides/chaining-paths': 'guides/follow-a-path/#run-one-after-another',
        'guides/alliances': 'guides/follow-a-path/#red-and-blue',
        'guides/pathfinding': 'guides/drive-to-pose/#go-around-obstacles',
        'guides/wheel-forces': 'guides/tuning/#3-send-wheel-forces',
        'guides/commands-v2': 'start/#on-commands-v2',
        'concepts/the-curve': 'concepts/planning/#the-curve',
        'concepts/heading': 'concepts/planning/#the-heading',
        'concepts/speed-plan': 'concepts/planning/#the-speed',
        'concepts/traction': 'concepts/planning/#the-traction-limit',
        'concepts/field-frame': 'concepts/planning/#the-field-frame',
        'concepts/the-follower': 'concepts/following/',
        'concepts/stopping-law': 'concepts/following/#the-stop',
        'concepts/output-limiter': 'concepts/following/#the-limiter',
        'concepts/feed-forward': 'concepts/following/#wheel-forces',
        'concepts/path-events': 'concepts/following/#each-loop',
        'concepts/moving-goals': 'concepts/following/#a-goal-that-moves',
        'concepts/pathfinder': 'concepts/on-the-fly/#finding-a-route',
        'concepts/footprints': 'concepts/on-the-fly/#keeping-clear',
        ...to('files/robot-file/', 'core/robotconfig core/robotfile core/motor core/footprint'),
        ...to('files/path-file/', 'core/pathfile core/pathspec core/waypoint core/constraintzone core/facepointzone core/rotationtarget core/headingmode core/pathevent'),
        ...to('files/field-file/', 'plan/fieldmap plan/convexpolygon'),
        ...to('concepts/planning/', 'core/fieldframe core/headingprofile core/pathgeometry core/quinticspline core/velocityprofile'),
        ...to('concepts/on-the-fly/', 'plan/onthefly plan/plannerconfig plan/planresult plan/poseplanner'),
        ...to(
          'reference/myelin/myelin/#the-other-classes',
          'core/json core/path core/samples core/small-types follow/outputlimiter follow/pathfollower follow/stoppinglaw follow/wheelforces sim/followersim sim/simdrivetrain',
        ),
      }).map(([from, page]) => [`/${from}/`, `${base.replace(/\/$/, '')}/${page}`]),
    ),
    // the tag filter, the piece filter, the piece assist and the rail moved into robot code (lib/MIGRATION.md)
    ...Object.fromEntries(
      Object.entries({
        'guides/tag-alignment': 'tag-alignment',
        'concepts/tag-filter': 'tag-alignment',
        'reference/follow/tagfilter': 'tag-alignment',
        'reference/myelin/taggoal': 'tag-alignment',
        'reference/wpilib/taggoal': 'tag-alignment',
        'reference/follow/piecefilter': 'piece-tracking',
        'reference/myelin/piecemap': 'piece-tracking',
        'reference/wpilib/piecemap': 'piece-tracking',
        'guides/intake-assist': 'intake-assist',
        'concepts/piece-assist': 'intake-assist',
        'reference/follow/pieceassist': 'intake-assist',
        'guides/rails': 'rails',
        'concepts/rail-law': 'rails',
        'reference/follow/rail': 'rails',
        'reference/follow/raillaw': 'rails',
        'reference/follow/railfollower': 'rails',
        'reference/myelin/rail': 'rails',
        'reference/wpilib/raildrive': 'rails',
      }).map(([from, to]) => [`/${from}/`, `${base.replace(/\/$/, '')}/robot/${to}/`]),
    ),
    // the setup guide went from 20 steps to 18
    ...Object.fromEntries(
      Object.entries({ 'no-pathplanner': 'build', 'grip-limit': 'stick-limiter', 'piece-camera': 'find-the-piece' }).map(([from, to]) => [
        `/setup/${from}/`,
        `${base.replace(/\/$/, '')}/setup/${to}/`,
      ]),
    ),
    // the robot-code package was renamed and shrunk (lib/MIGRATION.md)
    ...Object.fromEntries(
      Object.entries({
        pathlibrary: 'myelin',
        pathfinding: 'myelin',
        followpathcommand: 'pathcommand',
        pathfindcommand: 'pathcommand',
        drivelimiter: 'driverassist',
        wheelforcedrive: 'wheelforcedrive',
        'name-ids': 'name-ids',
        pathtelemetry: 'myelin',
        conversions: 'myelin',
      }).map(([from, to]) => [`/reference/wpilib/${from}/`, `${base.replace(/\/$/, '')}/reference/myelin/${to}/`]),
    ),
  },
  markdown: { processor: unified({ remarkPlugins: [withBase] }) },
  integrations: [
    starlight({
      title: 'Myelin',
      description: "Team 5712's path library for WPILib 2027: draw a path, follow it, and plan one on the field.",
      logo: { src: './src/assets/mark.svg', alt: '' },
      favicon: '/favicon.svg',
      social: [
        { icon: 'github', label: 'Source on GitHub', href: 'https://github.com/Hemlock5712/Mylein' },
        { icon: 'external', label: 'Open the path editor', href: 'https://paths.frc5712.com/' },
      ],
      customCss: [
        '@fontsource-variable/newsreader/opsz.css',
        '@fontsource-variable/newsreader/opsz-italic.css',
        '@fontsource-variable/instrument-sans/wdth.css',
        '@fontsource-variable/jetbrains-mono/wght.css',
        './src/styles/theme.css',
      ],
      routeMiddleware: './src/route-data.ts',
      components: {
        Footer: './src/components/Footer.astro',
        Hero: './src/components/Hero.astro',
      },
      lastUpdated: false,
      pagination: true,
      tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 3 },
      expressiveCode: {
        // Code stays dark in both themes, as on the workshop site: a code block is a terminal.
        themes: ['github-dark-default'],
        useStarlightDarkModeSwitch: false,
        useStarlightUiThemeColors: false,
        styleOverrides: {
          borderRadius: '3px',
          borderColor: 'var(--rule)',
          codeBackground: 'var(--code-bg)',
          codeFontFamily: 'var(--sl-font-mono)',
          codeFontSize: '0.84rem',
          codeLineHeight: '1.7',
          uiFontFamily: 'var(--sl-font-mono)',
          uiFontSize: '0.7rem',
          frames: {
            shadowColor: 'transparent',
            editorBackground: 'var(--code-bg)',
            terminalBackground: 'var(--code-bg)',
            editorTabBarBackground: 'var(--code-bg)',
            editorTabBarBorderBottomColor: 'var(--code-rule)',
            editorActiveTabBackground: 'var(--code-bg)',
            editorActiveTabForeground: 'var(--code-tx2)',
            editorActiveTabBorderColor: 'transparent',
            editorActiveTabIndicatorTopColor: 'var(--code-accent)',
            editorActiveTabIndicatorBottomColor: 'transparent',
            terminalTitlebarBackground: 'var(--code-bg)',
            terminalTitlebarForeground: 'var(--code-tx2)',
            terminalTitlebarBorderBottomColor: 'var(--code-rule)',
            terminalTitlebarDotsOpacity: '0',
            frameBoxShadowCssValue: 'none',
          },
        },
      },
      // Four groups, by what the reader wants: get started, do one thing, look something up, know why. "How do
      // I" has one entry for each question on the home page, in the same order. The pages' addresses do not
      // follow the groups, so regrouping never breaks a link.
      sidebar: [
        { label: 'Get started', slug: 'start' },
        {
          label: 'How do I...',
          items: [
            'guides/draw-a-path',
            'guides/follow-a-path',
            'guides/events',
            'guides/autos',
            'guides/drive-to-pose',
            'guides/moving-goals',
            'guides/teleop-limiter',
            'guides/claude',
            'guides/compare-alliances',
            'guides/tuning',
            'guides/troubleshooting',
          ],
        },
        {
          label: 'Look it up',
          items: [
            { label: 'Robot settings', slug: 'files/robot-file' },
            'reference/follow/followerconfig',
            'guides/telemetry',
            sub('Project files', [
              { label: 'All the files', slug: 'files' },
              'files/path-file',
              'files/auto-file',
              'files/field-file',
              'files/project-file',
              'files/generated-names',
            ]),
            sub('Robot code API', [
              'reference/myelin/myelin',
              'reference/myelin/pathcommand',
              'reference/myelin/driverassist',
              'reference/myelin/wheelforcedrive',
              'reference/myelin/name-ids',
            ]),
            'versions',
            'glossary',
          ],
        },
        { label: 'How it works', items: ['concepts/planning', 'concepts/following', 'concepts/on-the-fly'] },
        // A course of its own: src/route-data.ts shows it only on its own pages, and finds it by this label.
        {
          label: 'Build a robot',
          items: [
            { autogenerate: { directory: 'setup' } },
            { label: 'Code to copy', items: ['robot/tag-alignment', 'robot/piece-tracking', 'robot/intake-assist', 'robot/rails'] },
          ],
        },
      ],
    }),
  ],
});
