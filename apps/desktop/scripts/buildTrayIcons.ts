// Rebuilds the tray icons from the drawings beside them. Run it after an edit of a drawing:
// `node scripts/buildTrayIcons.ts`
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

const FOLDER = NodePath.join(import.meta.dirname, "../build/tray");
const ICONS = ["working", "silent", "wrong"];
// What Windows asks for at a scaling of 100, 125, 150, and 200 percent.
const SIZES = [16, 20, 24, 32] as const;

const PATH = /<path fill="#([\da-f]{6})"(?: fill-opacity="([\d.]+)")? d="([^"]+)"\/>/g;
const BLOCK = /M(\d+) (\d+)h(\d+)v1h-\3z/g;

/** The drawings hold only rows of pixels, so anything else in one is a mistake. */
const readPixels = (icon: string, size: number) => {
  const file = NodePath.join(FOLDER, `${icon}-${size}.svg`);
  const svg = NodeFS.readFileSync(file, "utf8");
  if (!svg.includes(`viewBox="0 0 ${size} ${size}"`)) throw new Error(`${file} has another size.`);
  if (svg.replaceAll(PATH, "").includes("<path")) throw new Error(`${file} has an unknown path.`);

  const pixels = Buffer.alloc(size * size * 4);
  for (const [, color = "", opacity = "1", blocks = ""] of svg.matchAll(PATH)) {
    if (blocks.replaceAll(BLOCK, "") !== "") throw new Error(`${file} has an unknown shape.`);
    const alpha = Math.round(Number(opacity) * 255);
    const pixel = Buffer.concat([Buffer.from(color, "hex"), Buffer.of(alpha)]);
    for (const [, x, y, width] of blocks.matchAll(BLOCK)) {
      const start = (Number(y) * size + Number(x)) * 4;
      pixels.fill(pixel, start, start + Number(width) * 4);
    }
  }
  return pixels;
};

const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(NodeZlib.crc32(body));
  return Buffer.concat([length, body, checksum]);
};

const encodePng = (pixels: Buffer, size: number) => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  // 8 bits for each of red, green, blue, and alpha.
  header.set([8, 6], 8);
  const rows = Array.from({ length: size }, (_, y) =>
    // Each row starts with the number of its filter, and 0 is none.
    Buffer.concat([Buffer.of(0), pixels.subarray(y * size * 4, (y + 1) * size * 4)]),
  );
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    chunk("IHDR", header),
    chunk("IDAT", NodeZlib.deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

const encodeIco = (images: ReadonlyArray<{ readonly size: number; readonly png: Buffer }>) => {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  for (const [index, { size, png }] of images.entries()) {
    const entry = 6 + 16 * index;
    header.set([size, size], entry);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  }
  return Buffer.concat([header, ...images.map(({ png }) => png)]);
};

for (const icon of ICONS) {
  const images = SIZES.map((size) => ({ size, png: encodePng(readPixels(icon, size), size) }));
  const write = (name: string, data: Buffer) =>
    NodeFS.writeFileSync(NodePath.join(FOLDER, name), data);
  write(`${icon}.ico`, encodeIco(images));
  // macOS, where Genta is only developed, takes the size from these names.
  for (const { size, png } of images) {
    if (size === 16) write(`${icon}.png`, png);
    if (size === 32) write(`${icon}@2x.png`, png);
  }
}
