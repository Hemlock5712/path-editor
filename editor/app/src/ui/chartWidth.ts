// A chart is drawn in real pixels, so its text is the size the styles say however wide the chart is.

import { useLayoutEffect, useState, type RefObject } from "react";

/** The charts' height, px (theme.css gives the svg the same). */
export const CHART_HEIGHT = 140;

/** How wide the chart is now, px. */
export function useChartWidth(ref: RefObject<SVGSVGElement | null>): number {
  const [width, setWidth] = useState(300);
  useLayoutEffect(() => {
    const measure = () => setWidth(Math.max(120, Math.round(ref.current?.getBoundingClientRect().width ?? 300)));
    measure();
    const o = new ResizeObserver(measure);
    o.observe(ref.current!);
    return () => o.disconnect();
  }, [ref]);
  return width;
}
