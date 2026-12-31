// The colour space an image declares, and converting its pixels to sRGB. Covers
// ICC profiles made of a matrix and tone curves (sRGB, Display P3, Adobe RGB,
// ProPhoto) or a grey curve, and the coded colour spaces of AVIF and PNG.
import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Schema from "effect/Schema";
import type * as MediaType from "../MediaType.ts";
import { ascii, asciiBytes, be16, be32, concat, startsWith } from "./bytes.ts";
import { pngChunks, webpChunks } from "./containers.ts";
import { primaryProperties } from "./dimensions.ts";
import { inflate } from "./inflate.ts";
import { jpegSegments } from "./jpeg.ts";
import { convertColours, type ColourMatrix } from "./kernels.ts";

// --- where each format keeps it ------------------------------------------------------

/** Colour codes from ITU-T H.273. */
interface Coded {
  readonly primaries: number;
  readonly transfer: number;
}

interface Declared {
  readonly icc: Option.Option<Uint8Array>;
  readonly coded: Option.Option<Coded>;
  /** Which one to believe when a file has both. */
  readonly prefers: "icc" | "coded";
}

const ICC_HEADER = [...asciiBytes("ICC_PROFILE"), 0];

// A profile over 64 KB is split across APP2 segments, numbered from 1.
const jpeg = (bytes: Uint8Array): Declared => {
  const parts = Option.match(jpegSegments(bytes), {
    onNone: () => [],
    onSome: ({ segments }) =>
      segments
        .filter(({ marker, start }) => marker === 0xe2 && startsWith(bytes, ICC_HEADER, start + 4))
        .map(({ start, end }) => {
          const at = start + 4 + ICC_HEADER.length;
          return { index: bytes[at] ?? 0, data: bytes.subarray(at + 2, end) };
        }),
  });
  const sorted = Array.sort(
    parts,
    Order.mapInput(Order.Number, (part: { readonly index: number }) => part.index),
  );
  return {
    icc: Array.isReadonlyArrayNonEmpty(sorted)
      ? Option.some(concat(sorted.map(({ data }) => data)))
      : Option.none(),
    coded: Option.none(),
    prefers: "icc",
  };
};

// Room for any real profile; a compressed one cannot ask for more.
const MAX_PROFILE = 4_000_000;

const png = (bytes: Uint8Array): Declared => {
  const { chunks } = pngChunks(bytes);
  const chunk = (type: string) =>
    Option.map(
      Array.findFirst(chunks, (current) => current.type === type),
      ({ start, dataEnd }) => bytes.subarray(start + 8, dataEnd),
    );
  return {
    // The profile's name and a NUL, the compression method, then zlib data.
    icc: Option.flatMap(chunk("iCCP"), (data) =>
      inflate(data.subarray(data.indexOf(0) + 2), MAX_PROFILE),
    ),
    coded: Option.map(chunk("cICP"), (data) => ({
      primaries: data[0] ?? 0,
      transfer: data[1] ?? 0,
    })),
    prefers: "coded",
  };
};

const webp = (bytes: Uint8Array): Declared => ({
  icc: Option.map(
    Array.findFirst(webpChunks(bytes), ({ type }) => type === "ICCP"),
    ({ data }) => data,
  ),
  coded: Option.none(),
  prefers: "icc",
});

const avif = (bytes: Uint8Array): Declared => {
  const colours = primaryProperties(bytes)
    .filter(({ type }) => type === "colr")
    .map(({ start, end }) => ({ type: ascii(bytes, start, 4), at: start + 4, end }));
  const first = (...types: ReadonlyArray<string>) =>
    Array.findFirst(colours, ({ type }) => types.includes(type));
  return {
    icc: Option.map(first("prof", "rICC"), ({ at, end }) => bytes.subarray(at, end)),
    coded: Option.map(first("nclx"), ({ at }) => ({
      primaries: be16(bytes, at),
      transfer: be16(bytes, at + 2),
    })),
    prefers: "icc",
  };
};

type Readers = {
  readonly [F in MediaType.ImageFormat]?: (bytes: Uint8Array) => Declared;
};

const readers: Readers = {
  avif,
  jpeg,
  png,
  webp,
};

// --- conversions ---------------------------------------------------------------------

type Curve = (value: number) => number;

interface Conversion {
  /** From stored channels in `[0, 1]` to linear light. */
  readonly curves: readonly [Curve, Curve, Curve];
  /** From linear light in the image's space to linear sRGB. */
  readonly matrix: ColourMatrix;
}

const srgbCurve: Curve = (code) =>
  code <= 0.04045 ? code / 12.92 : ((code + 0.055) / 1.055) ** 2.4;

const IDENTITY: ColourMatrix = [1, 0, 0, 0, 1, 0, 0, 0, 1];

// CIE XYZ to linear sRGB, from the D50 white that ICC profiles are adapted to.
const XYZ_D50_TO_SRGB: ColourMatrix = [
  3.1341359569958707, -1.6173863321612538, -0.4906619460083532, -0.978795502912089,
  1.916254567259524, 0.03344273116131949, 0.07195537988411677, -0.2289768264158322,
  1.405386058324125,
];

const multiply = (left: ColourMatrix, right: ColourMatrix): ColourMatrix => {
  const cell = (row: 0 | 3 | 6, column: 0 | 1 | 2) =>
    left[row] * right[column] +
    (left[row + 1] ?? 0) * (right[column + 3] ?? 0) +
    (left[row + 2] ?? 0) * (right[column + 6] ?? 0);
  return [
    cell(0, 0),
    cell(0, 1),
    cell(0, 2),
    cell(3, 0),
    cell(3, 1),
    cell(3, 2),
    cell(6, 0),
    cell(6, 1),
    cell(6, 2),
  ];
};

// Linear Display P3 (12) and BT.2020 (9) to linear sRGB, by H.273 code.
const PRIMARIES: ReadonlyArray<readonly [number, ColourMatrix]> = [
  [
    12,
    [
      1.22494017628056, -0.22494017628056, 0, -0.0420569547096882, 1.04205695470969, 0,
      -0.0196375545903344, -0.0786360455506318, 1.09827360014097,
    ],
  ],
  [
    9,
    [
      1.66049100210843, -0.587641138788549, -0.0728498633198849, -0.124550474521591,
      1.13289989712596, -0.0083494226043694, -0.0181507633549052, -0.100578898008007,
      1.11872966136291,
    ],
  ],
];

// sRGB's transfer function, and the BT.709 family that displays treat like it.
const isSdr = Schema.is(Schema.Literals([1, 6, 13, 14, 15]));

const fromCoded = ({ primaries, transfer }: Coded): Option.Option<Conversion> =>
  Array.findFirst(PRIMARIES, ([code]) => code === primaries && isSdr(transfer)).pipe(
    Option.map(([, matrix]) => ({ curves: [srgbCurve, srgbCurve, srgbCurve], matrix })),
  );

const s15Fixed16 = (bytes: Uint8Array, at: number): number => (be32(bytes, at) | 0) / 0x1_0000;

// A tone curve: `curv`, a gamma or a table, or `para`, one of five formulas
// (ICC.1:2022, 10.6 and 10.18).
const curveAt = (icc: Uint8Array, at: number): Option.Option<Curve> => {
  const type = ascii(icc, at, 4);
  if (type === "curv") {
    const count = be32(icc, at + 8);
    if (at + 12 + count * 2 > icc.length) {
      return Option.none();
    }
    if (count === 0) {
      return Option.some((xValue) => xValue);
    }
    if (count === 1) {
      const gamma = be16(icc, at + 12) / 256;
      return Option.some((xValue) => xValue ** gamma);
    }
    const entry = (index: number) => be16(icc, at + 12 + index * 2) / 0xffff;
    return Option.some((xValue) => {
      const position = xValue * (count - 1);
      const low = Math.min(Math.floor(position), count - 2);
      return entry(low) + (entry(low + 1) - entry(low)) * (position - low);
    });
  }
  if (type !== "para") {
    return Option.none();
  }
  const predicate = (index: number) => s15Fixed16(icc, at + 12 + index * 4);
  const [group, first, second, third, delta, end, value] = [
    predicate(0),
    predicate(1),
    predicate(2),
    predicate(3),
    predicate(4),
    predicate(5),
    predicate(6),
  ];
  const power = (xValue: number) => Math.max(0, first * xValue + second) ** group;
  return Match.value(be16(icc, at + 8)).pipe(
    Match.when(0, () => Option.some<Curve>((xValue) => xValue ** group)),
    Match.when(1, () =>
      Option.some<Curve>((xValue) => (xValue >= -second / first ? power(xValue) : 0)),
    ),
    Match.when(2, () =>
      Option.some<Curve>((xValue) => (xValue >= -second / first ? power(xValue) + third : third)),
    ),
    Match.when(3, () =>
      Option.some<Curve>((xValue) => (xValue >= delta ? power(xValue) : third * xValue)),
    ),
    Match.when(4, () =>
      Option.some<Curve>((xValue) =>
        xValue >= delta ? power(xValue) + end : third * xValue + value,
      ),
    ),
    Match.orElse(() => Option.none()),
  );
};

/** What a profile asks for: a conversion, or why this library cannot do it. */
type Read = { readonly conversion: Conversion } | { readonly problem: string };

const HEADER_LENGTH = 128;

// `None` for bytes that are not an ICC profile.
const fromIcc = (icc: Uint8Array): Option.Option<Read> => {
  if (icc.length < HEADER_LENGTH + 4 || ascii(icc, 36, 4) !== "acsp") {
    return Option.none();
  }
  const count = Math.min(be32(icc, HEADER_LENGTH), Math.floor((icc.length - HEADER_LENGTH) / 12));
  const tags = Array.makeBy(count, (index) => {
    const at = HEADER_LENGTH + 4 + index * 12;
    return { name: ascii(icc, at, 4), offset: be32(icc, at + 4) };
  });
  const tag = (name: string) =>
    Option.map(
      Array.findFirst(tags, (target) => target.name === name),
      ({ offset }) => offset,
    );
  const curve = (name: string) => Option.flatMap(tag(name), (at) => curveAt(icc, at));
  const xyz = (name: string) =>
    Option.filter(tag(name), (at) => ascii(icc, at, 4) === "XYZ ").pipe(
      Option.map((at) => [
        s15Fixed16(icc, at + 8),
        s15Fixed16(icc, at + 12),
        s15Fixed16(icc, at + 16),
      ]),
    );
  const space = ascii(icc, 16, 4);
  const isXyz = ascii(icc, 20, 4) === "XYZ ";
  const conversion: Option.Option<Conversion> = !isXyz
    ? Option.none()
    : space === "GRAY"
      ? Option.map(curve("kTRC"), (key) => ({ curves: [key, key, key], matrix: IDENTITY }))
      : space === "RGB "
        ? Option.map(
            Option.all([
              xyz("rXYZ"),
              xyz("gXYZ"),
              xyz("bXYZ"),
              curve("rTRC"),
              curve("gTRC"),
              curve("bTRC"),
            ]),
            ([result, group, bound, ...curves]) => ({
              curves,
              matrix: multiply(XYZ_D50_TO_SRGB, [
                result[0] ?? 0,
                group[0] ?? 0,
                bound[0] ?? 0,
                result[1] ?? 0,
                group[1] ?? 0,
                bound[1] ?? 0,
                result[2] ?? 0,
                group[2] ?? 0,
                bound[2] ?? 0,
              ]),
            }),
          )
        : Option.none();
  return Option.some(
    Option.match(conversion, {
      onNone: () => ({
        problem: `its ${space.trim()} colour profile needs more than a matrix and curves to convert`,
      }),
      onSome: (found) => ({ conversion: found }),
    }),
  );
};

const LEVELS = Array.makeBy(256, (index) => index / 255);

// Whether a conversion is sRGB itself, so that running it could only add rounding.
const isSrgb = ({ curves, matrix }: Conversion): boolean =>
  matrix.every((cell, index) => Math.abs(cell - (IDENTITY[index] ?? 0)) < 0.003) &&
  curves.every((curve) =>
    LEVELS.every((xValue) => Math.abs(curve(xValue) - srgbCurve(xValue)) < 0.002),
  );

// Which of a file's declarations to follow.
const choose = ({ icc, coded, prefers }: Declared): Option.Option<Read> => {
  const fromCodes = Option.map(Option.flatMap(coded, fromCoded), (conversion): Read => ({
    conversion,
  }));
  return prefers === "coded" && Option.isSome(coded)
    ? fromCodes
    : Option.orElse(Option.flatMap(icc, fromIcc), () => fromCodes);
};

const run = (rgba: Uint8Array, conversion: Conversion): void => {
  if (!isSrgb(conversion)) {
    const [firstCurve, secondCurve, thirdCurve] = conversion.curves;
    convertColours(
      rgba,
      [
        Float64Array.from(LEVELS, firstCurve),
        Float64Array.from(LEVELS, secondCurve),
        Float64Array.from(LEVELS, thirdCurve),
      ],
      conversion.matrix,
    );
  }
};

/**
 * Converts RGBA pixels in place to sRGB from the colour space the image
 * declares, or returns why it cannot. `iccDone` says the decoder has applied
 * any ICC profile already.
 */
export const convert = (
  bytes: Uint8Array,
  format: MediaType.ImageFormat,
  rgba: Uint8Array,
  iccDone: boolean,
): Option.Option<string> =>
  Option.map(Option.fromUndefinedOr(readers[format]), (reader) => reader(bytes)).pipe(
    Option.filter(({ icc }) => !(iccDone && Option.isSome(icc))),
    Option.flatMap(choose),
    Option.flatMap((read) => {
      if ("problem" in read) {
        return Option.some(read.problem);
      }
      run(rgba, read.conversion);
      return Option.none();
    }),
  );
