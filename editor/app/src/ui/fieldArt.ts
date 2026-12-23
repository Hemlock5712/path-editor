// The 2026 field drawn plain and dark, so the path is the brightest thing on it. Sizes are the field's own, metres
// from its centre; both halves are the same turned half-way round. (View > Field photo shows the picture instead.)

/** The canvas's type, as in theme.css. */
export const FONT = '"Figtree Variable", "Segoe UI", system-ui, sans-serif';

const ART = {
  floor: "#303134",
  middle: "#5d6067",
  red: { fill: "#5a3636", line: "#a86460" },
  blue: { fill: "#33446b", line: "#6d8fd6" },
  hub: { fill: "#46484d", line: "#8b8e95" },
  tower: "#3c3e43",
  fuel: "#b0924a",
};

const HUB_X = 3.645;
const HUB_HALF = 0.597;
/** The bump runs from the hub to here, then the trench's block to BLOCK, then its arm to the wall. */
const BUMP = 2.451;
const BLOCK = 2.756;
const ALLIANCE_LINE = 4.27;
const FUEL_PITCH = 0.155;

/** Draws the field filling w × h px, red on the left and blue on the right. */
export function drawFieldArt(c: CanvasRenderingContext2D, w: number, h: number, lengthMeters: number, widthMeters: number): void {
  const L = lengthMeters / 2;
  const W = widthMeters / 2;
  const k = w / lengthMeters;
  const X = (x: number) => (x + L) * k;
  const Y = (y: number) => (W - y) * k;
  const box = (x0: number, x1: number, y0: number, y1: number, fill: string, edge?: string) => {
    const [a, b] = [Math.min(x0, x1), Math.max(x0, x1)];
    const [lo, hi] = [Math.min(y0, y1), Math.max(y0, y1)];
    c.fillStyle = fill;
    c.fillRect(X(a), Y(hi), (b - a) * k, (hi - lo) * k);
    if (!edge) return;
    c.strokeStyle = edge;
    c.strokeRect(X(a), Y(hi), (b - a) * k, (hi - lo) * k);
  };
  const upright = (x: number, y0: number, y1: number, colour: string, px: number) => {
    c.strokeStyle = colour;
    c.lineWidth = px;
    c.beginPath();
    c.moveTo(X(x), Y(y0));
    c.lineTo(X(x), Y(y1));
    c.stroke();
  };
  const fuel = (x0: number, x1: number, y0: number, y1: number) => {
    c.fillStyle = ART.fuel;
    const across = Math.floor((x1 - x0) / FUEL_PITCH + 0.01);
    const up = Math.floor((y1 - y0) / FUEL_PITCH + 0.01);
    c.beginPath();
    for (let i = 0; i < across; i++) {
      for (let j = 0; j < up; j++) {
        const [x, y] = [X(x0 + (i + 0.5) * FUEL_PITCH), Y(y0 + (j + 0.5) * FUEL_PITCH)];
        c.moveTo(x + 0.066 * k, y);
        c.arc(x, y, 0.066 * k, 0, 2 * Math.PI);
      }
    }
    c.fill();
  };

  c.fillStyle = ART.floor;
  c.fillRect(0, 0, w, h);
  upright(0, -W, W, ART.middle, 2);
  for (const [side, colour] of [[1, ART.blue], [-1, ART.red]] as const) {
    const hub = HUB_X * side;
    upright(ALLIANCE_LINE * side, -W, W, colour.line, 2);
    c.lineWidth = 1;
    for (const up of [1, -1]) {
      box(hub - HUB_HALF, hub + HUB_HALF, up * HUB_HALF, up * BUMP, colour.fill, colour.line);
      upright(hub, up * HUB_HALF, up * BUMP, colour.line, 1);
      box(hub - HUB_HALF, hub + HUB_HALF, up * BUMP, up * BLOCK, colour.line);
      // the trench's arm is overhead: the robot drives under it
      upright(hub, up * BLOCK, up * W, colour.fill, 2);
    }
    c.lineWidth = 1.5;
    box(hub - HUB_HALF, hub + HUB_HALF, -HUB_HALF, HUB_HALF, ART.hub.fill, ART.hub.line);
    c.beginPath();
    for (let i = 0; i < 6; i++) c.lineTo(X(hub) + 0.42 * k * Math.cos((Math.PI / 3) * i), Y(0) + 0.42 * k * Math.sin((Math.PI / 3) * i));
    c.closePath();
    c.fillStyle = colour.fill;
    c.fill();
    c.stroke();
    box(L * side, (L - 1.143) * side, 0.073 * side - 0.625, 0.073 * side + 0.625, ART.tower, colour.line);
    const [d0, d1] = [Math.min(L * side, (L - 0.67) * side), Math.max(L * side, (L - 0.67) * side)];
    const [e0, e1] = [Math.min(-1.4 * side, -2.47 * side), Math.max(-1.4 * side, -2.47 * side)];
    box(d0, d1, e0, e1, ART.floor, colour.line);
    fuel(d0, d1, e0, e1);
  }
  fuel(-0.93, 0.93, -2.325, 2.325);
}
