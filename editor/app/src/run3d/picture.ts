// The field's picture for the 3D floor, apart from what loads it so the viewer in Claude (editor/mcp) can give its own.

import { IMAGE_FIELD } from "../ui/draw.ts";

export const FIELD_PICTURE = "/field-2026.png";

/** The part of a picture that is the field, pixels. */
export interface PicturePart {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

let picture = FIELD_PICTURE;
let part: PicturePart = IMAGE_FIELD;

/** The copy already downloaded, once there is one. */
export const fieldPicture = () => ({ url: picture, part });

export function setFieldPicture(url: string, field: PicturePart = IMAGE_FIELD): void {
  picture = url;
  part = field;
}
