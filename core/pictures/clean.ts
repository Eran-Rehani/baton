// What a picture file says besides the picture. ComfyUI writes the whole request into every PNG, and cameras write down where a photo was taken.
// Baton keeps only the parts that draw, so that nothing else can leave with a picture that is saved, copied or shown to somebody.

const MARK = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Size, colours and pixels. Everything that is not named here is left out: texts, times, and whatever a program may invent. */
const DRAWS = new Set(["IHDR", "PLTE", "tRNS", "IDAT", "IEND", "sRGB", "gAMA", "cHRM", "cICP", "iCCP", "sBIT", "pHYs"]);

export interface Plain {
  bytes: Uint8Array;
  w: number;
  h: number;
}
/** The same picture without anything that is not one. Throws when it is no whole PNG. */
export function plain(b: Uint8Array): Plain {
  if (b.length < 57 || !MARK.every((x, i) => b[i] === x)) throw new Error("This is not a PNG picture");
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength),
    out: Uint8Array[] = [b.subarray(0, 8)];
  let w = 0,
    h = 0,
    end = false,
    pixels = false;
  for (let i = 8; i + 12 <= b.length && !end;) {
    const n = v.getUint32(i),
      kind = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]),
      next = i + 12 + n;
    if (next > b.length) throw new Error("The picture is not complete");
    if (kind === "IHDR") {
      w = v.getUint32(i + 8);
      h = v.getUint32(i + 12);
    } else if (!w) throw new Error("This is not a PNG picture");
    pixels ||= kind === "IDAT";
    end = kind === "IEND";
    if (DRAWS.has(kind)) out.push(b.subarray(i, next));
    i = next;
  }
  if (!end || !pixels || !w || !h) throw new Error("The picture is not complete");
  if (w > 16384 || h > 16384) throw new Error("The picture is too large");
  return { bytes: Buffer.concat(out), w, h };
}
