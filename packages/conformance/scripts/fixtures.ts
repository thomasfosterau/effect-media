// Regenerates the committed fixtures with sharp: `vp run fixtures` here. The
// outputs are committed so that every backend tests against the same bytes.
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import sharp, { type Sharp } from "sharp";

const out = (file: string) => new URL(`../fixtures/${file}`, import.meta.url);

// A synthetic "photo": smooth gradients for resampling, hard edges and circles
// for detail, so lossy codecs and filters both have something to chew on.
const scene = (width: number, height: number, transparent: boolean) => `
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 1200 800">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1d4e89"/><stop offset="0.6" stop-color="#f4a259"/><stop offset="1" stop-color="#f6d8ae"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="800" fill="url(#sky)" ${transparent ? 'fill-opacity="0.75"' : ""}/>
  <circle cx="300" cy="300" r="160" fill="#bc4b51"/>
  <circle cx="820" cy="420" r="220" fill="#5b8e7d" fill-opacity="0.8"/>
  <rect x="80" y="600" width="1040" height="120" fill="#2e2e3a"/>
  ${Array.from({ length: 24 }, (_, index) => `<rect x="${100 + index * 42}" y="620" width="20" height="80" fill="#f4e285"/>`).join("")}
</svg>`;

const photo = sharp(Buffer.from(scene(1200, 800, false)));
await writeFile(out("photo.jpg"), await photo.clone().jpeg({ quality: 85 }).toBuffer());

const small = sharp(Buffer.from(scene(120, 80, true)));
await writeFile(out("small.png"), await small.clone().png().toBuffer());
await writeFile(out("small.webp"), await small.clone().webp({ lossless: true }).toBuffer());
await writeFile(out("small.avif"), await small.clone().avif({ quality: 70 }).toBuffer());

// The resampling reference: sharp's lanczos3 downscale of the decoded photo.
const decoded = await sharp(out("photo.jpg").pathname)
  .ensureAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true });
await writeFile(
  out("photo-300x200-lanczos3.png"),
  await sharp(decoded.data, {
    raw: { width: decoded.info.width, height: decoded.info.height, channels: 4 },
  })
    .resize(300, 200, { fit: "fill", kernel: "lanczos3" })
    .png()
    .toBuffer(),
);

// Orientation fixtures: upright, the quadrants are red, green / blue, white.
// Each file stores the pixels that its orientation turns upright: EXIF in the
// JPEGs, the container's rotation and mirroring in the AVIFs.
type Rgb = readonly [number, number, number];
const quadrants = (topLeft: Rgb, topRight: Rgb, bottomLeft: Rgb, bottomRight: Rgb) =>
  Buffer.from(
    Array.from({ length: 32 * 64 }, (_, index) => {
      const [left, right] = index < 16 * 64 ? [topLeft, topRight] : [bottomLeft, bottomRight];
      return index % 64 < 32 ? left : right;
    }).flat(),
  );
const upright = quadrants([255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]);
const raw = (data: Buffer, width: number, height: number) =>
  sharp(data, { raw: { width, height, channels: 3 } });
const step = async (
  image: { data: Buffer; width: number; height: number },
  op: (s: Sharp) => Sharp,
) => {
  const { data, info } = await op(raw(image.data, image.width, image.height))
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
};
// The inverse of the display transform for each orientation.
const toStored: ReadonlyArray<readonly [number, ReadonlyArray<(s: Sharp) => Sharp>]> = [
  [1, []],
  [2, [(state) => state.flop()]],
  [3, [(state) => state.rotate(180)]],
  [4, [(state) => state.flip()]],
  [5, [(state) => state.flop(), (state) => state.rotate(270)]],
  [6, [(state) => state.rotate(270)]],
  [7, [(state) => state.flop(), (state) => state.rotate(90)]],
  [8, [(state) => state.rotate(90)]],
];
for (const [orientation, ops] of toStored) {
  let image = { data: upright, width: 64, height: 32 };
  for (const op of ops) {
    image = await step(image, op);
  }
  const jpeg = await raw(image.data, image.width, image.height)
    .withMetadata({ orientation })
    .jpeg({ quality: 95 })
    .toBuffer();
  await writeFile(out(`orientation-${orientation}.jpg`), jpeg);
  // libheif records the orientation in the container, as `irot` and `imir`.
  const avif = await raw(image.data, image.width, image.height)
    .withMetadata({ orientation })
    .avif({ lossless: true })
    .toBuffer();
  await writeFile(out(`orientation-${orientation}.avif`), avif);
}

// Colour fixtures: four sRGB patches, stored as Display P3 numbers with the
// profile that says so. Read as sRGB they would come out visibly duller.
const patches = quadrants([220, 40, 30], [30, 190, 60], [40, 60, 210], [230, 200, 40]);
const p3 = () => raw(patches, 64, 32).withIccProfile("p3");
await writeFile(
  out("display-p3.jpg"),
  await p3().jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer(),
);
await writeFile(out("display-p3.png"), await p3().png().toBuffer());
await writeFile(out("display-p3.webp"), await p3().webp({ lossless: true }).toBuffer());
await writeFile(out("display-p3.avif"), await p3().avif({ lossless: true }).toBuffer());

// The same pixels described by colour codes in place of the profile: sharp
// writes `nclx` with BT.709 primaries (1), changed here to Display P3's (12).
const stored = await sharp(await p3().png().toBuffer(), { ignoreIcc: true })
  .raw()
  .toBuffer();
const coded = await raw(stored, 64, 32).avif({ lossless: true }).toBuffer();
coded.writeUInt16BE(12, coded.indexOf("colrnclx") + 8);
await writeFile(out("display-p3-nclx.avif"), coded);

// Animations: a red, a green and a blue frame. sharp writes no APNG or AVIF
// sequence, so those come from ffmpeg, which needs libaom.
const frames = await Promise.all(
  ["#ff0000", "#00ff00", "#0000ff"].map((background) =>
    sharp({ create: { width: 32, height: 32, channels: 3, background } })
      .png()
      .toBuffer(),
  ),
);
const animation = () => sharp(frames, { join: { animated: true } });
await writeFile(out("animated.gif"), await animation().gif().toBuffer());
await writeFile(out("animated.webp"), await animation().webp({ lossless: true }).toBuffer());
const ffmpeg = (...output: ReadonlyArray<string>) =>
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-i",
    out("animated.gif").pathname,
    "-pix_fmt",
    ...output,
  ]);
ffmpeg("rgb24", "-plays", "0", "-f", "apng", out("animated.png").pathname);
ffmpeg("yuv444p", "-c:v", "libaom-av1", "-crf", "10", out("animated.avif").pathname);

// A HEIC still, which sharp's own build can neither write nor decode: one HEVC
// frame from ffmpeg (which needs libx265), moved from its MP4 into a HEIF file.
const box = (type: string, ...parts: ReadonlyArray<Uint8Array>) => {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, body]);
};
const fullBox = (type: string, version: number, ...parts: ReadonlyArray<Uint8Array>) =>
  box(type, Buffer.from([version, 0, 0, 0]), ...parts);
const u16 = (...values: ReadonlyArray<number>) =>
  Buffer.from(values.flatMap((value) => [value >> 8, value & 0xff]));
const u32 = (...values: ReadonlyArray<number>) =>
  Buffer.concat(values.map((value) => u16(value >>> 16, value & 0xffff)));
const movie = execFileSync(
  "ffmpeg",
  [
    "-v",
    "error",
    "-i",
    "pipe:0",
    "-pix_fmt",
    "yuv420p",
    "-c:v",
    "libx265",
    "-x265-params",
    "log-level=error:info=0",
    "-bitexact",
    "-movflags",
    "empty_moov",
    "-f",
    "mp4",
    "pipe:1",
  ],
  { input: await raw(upright, 64, 32).png().toBuffer() },
);
const boxAt = (type: string) => {
  const start = movie.indexOf(type) - 4;
  return movie.subarray(start, start + movie.readUInt32BE(start));
};
const hevc = boxAt("mdat").subarray(8);
const meta = (offset: number) =>
  fullBox(
    "meta",
    0,
    fullBox("hdlr", 0, u32(0), Buffer.from("pict"), Buffer.alloc(13)),
    fullBox("pitm", 0, u16(1)),
    fullBox("iloc", 0, u16(0x4400, 1, 1, 0, 1), u32(offset, hevc.length)),
    fullBox("iinf", 0, u16(1), fullBox("infe", 2, u16(1, 0), Buffer.from("hvc1\0"))),
    box(
      "iprp",
      box("ipco", boxAt("hvcC"), fullBox("ispe", 0, u32(64, 32))),
      fullBox("ipma", 0, u32(1), u16(1), Buffer.from([2, 0x81, 2])),
    ),
  );
const brand = box("ftyp", Buffer.from("heic\0\0\0\0mif1heic"));
await writeFile(
  out("still.heic"),
  Buffer.concat([brand, meta(brand.length + meta(0).length + 8), box("mdat", hevc)]),
);
