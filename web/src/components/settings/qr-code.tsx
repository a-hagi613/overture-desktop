import makeQrCode from "qrcode-generator";

import { pairingCopy } from "../../lib/pairing-copy.ts";

const QUIET_ZONE = 4;

/**
 * Draws a QR code as SVG from its module grid. The text is never parsed as markup: each dark module is a rectangle.
 * @param props The pairing text to encode.
 * @param props.text The QR payload from the engine.
 * @returns The QR code.
 */
export function QrCode({ text }: { text: string }) {
  const code = makeQrCode(0, "M");

  code.addData(text);
  code.make();

  const count = code.getModuleCount();
  const size = count + QUIET_ZONE * 2;
  const path: string[] = [];

  for (let row = 0; row < count; row += 1) {
    for (let column = 0; column < count; column += 1) {
      if (code.isDark(row, column)) {
        path.push(`M${column + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`);
      }
    }
  }

  // Dark modules on a light tile in both themes: phone cameras read an inverted code poorly, so these two colours
  // are fixed on purpose rather than taken from the theme.
  return (
    <svg
      aria-label={pairingCopy.qrLabel}
      className="h-56 w-56 rounded"
      role="img"
      viewBox={`0 0 ${size} ${size}`}
    >
      <rect fill="#ffffff" height={size} width={size} />
      <path d={path.join("")} fill="#000000" />
    </svg>
  );
}
