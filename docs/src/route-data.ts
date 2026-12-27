import { defineRouteMiddleware, type StarlightRouteData } from '@astrojs/starlight/route-data';

type Entry = StarlightRouteData['sidebar'][number];

/** The sidebar group in astro.config.mjs that is a course of its own. */
const COURSE = 'Build a robot';

const links = (entry: Entry): Extract<Entry, { type: 'link' }>[] =>
  entry.type === 'link' ? [entry] : entry.entries.flatMap(links);

// The course has its own sidebar: its pages show only the course and a way back, and every other page leaves it
// out. "Next" and "Previous" stay on the same side.
export const onRequest = defineRouteMiddleware((context) => {
  const route = context.locals.starlightRoute;
  const course = route.sidebar.find((e) => e.type === 'group' && e.label === COURSE);
  if (!course) throw new Error(`astro.config.mjs has no "${COURSE}" group in the sidebar`);

  if (links(course).some((l) => l.isCurrent)) {
    const home = `${import.meta.env.BASE_URL.replace(/\/$/, '')}/`;
    route.sidebar = [
      { type: 'link', label: '← Myelin docs', href: home, isCurrent: false, badge: undefined, attrs: {} },
      course,
    ];
  } else {
    route.sidebar = route.sidebar.filter((e) => e !== course);
  }

  const shown = new Set(route.sidebar.flatMap(links).map((l) => l.href));
  if (route.pagination.prev && !shown.has(route.pagination.prev.href)) route.pagination.prev = undefined;
  if (route.pagination.next && !shown.has(route.pagination.next.href)) route.pagination.next = undefined;
});
