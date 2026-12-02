/**
 * The Live view click mapping (`docs/SPEC.md` §10.6).
 *
 * The screencast frame is shown with `object-contain`, so the rendered image can be smaller than its box and
 * centred inside it. A click must be measured from the rendered content rectangle and scaled by the frame's own
 * pixel size; the browser window is rarely the 1280x900 the panel reserves, and a click mapped with a guessed
 * viewport lands on the wrong control.
 */

/** A point in the page's own viewport pixels. */
export interface PagePoint {
  x: number;
  y: number;
}

/** What the mapping needs: the click, the image box, and the frame's own pixel size. */
export interface LiveViewPointInput {
  /** The click's client x. */
  clickX: number;
  /** The click's client y. */
  clickY: number;
  /** The image box's left edge in client pixels. */
  left: number;
  /** The image box's top edge in client pixels. */
  top: number;
  /** The image box width in client pixels. */
  boxWidth: number;
  /** The image box height in client pixels. */
  boxHeight: number;
  /** The frame's pixel width (the page viewport width). */
  pageWidth: number;
  /** The frame's pixel height (the page viewport height). */
  pageHeight: number;
}

/**
 * Maps a click on the letterboxed screenshot to the page's own pixels.
 * @param input The click, the image box and the frame size.
 * @returns The page point, or null when the click landed on a letterbox bar or the frame size is unknown.
 */
export function liveViewPoint(input: LiveViewPointInput): PagePoint | null {
  if (
    input.pageWidth <= 0 ||
    input.pageHeight <= 0 ||
    input.boxWidth <= 0 ||
    input.boxHeight <= 0
  ) {
    return null;
  }

  const scale = Math.min(
    input.boxWidth / input.pageWidth,
    input.boxHeight / input.pageHeight,
  );

  const renderedWidth = input.pageWidth * scale;
  const renderedHeight = input.pageHeight * scale;
  const offsetX = (input.boxWidth - renderedWidth) / 2;
  const offsetY = (input.boxHeight - renderedHeight) / 2;
  const localX = input.clickX - input.left - offsetX;
  const localY = input.clickY - input.top - offsetY;

  if (
    localX < 0 ||
    localY < 0 ||
    localX > renderedWidth ||
    localY > renderedHeight
  ) {
    return null;
  }

  return { x: localX / scale, y: localY / scale };
}
