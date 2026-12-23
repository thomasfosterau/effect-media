import { assert, describe, it } from "@effect/vitest";
import { assertNone, assertSome } from "@effect/vitest/utils";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as CaptureTime from "../src/CaptureTime.ts";
import * as Exif from "../src/Exif.ts";
import { concat, encodeText, toBe32 } from "../src/internal/bytes.ts";
import * as Xmp from "../src/Xmp.ts";
import * as packets from "./xmpPackets.ts";

const xmp = (text: string): Xmp.Xmp =>
  Option.getOrElse(Xmp.fromPacket(Uint8Array.from(encodeText(text))), () =>
    assert.fail("not read as XMP"),
  );

const rdf = (description: string): string =>
  `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" ` +
  `xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" ` +
  `xmlns:exif="http://ns.adobe.com/exif/1.0/">${description}</rdf:RDF>`;

// A TIFF of one directory with one entry: tag 700, of bytes, stored after it.
const tiffWith = (text: string): Uint8Array => {
  const packet = encodeText(text);
  return concat([
    [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x02, 0xbc, 0, 1],
    toBe32(packet.length),
    [0, 0, 0, 26, 0, 0, 0, 0],
    packet,
  ]);
};

describe("Xmp", () => {
  it("reads what ExifTool wrote", () => {
    const read = xmp(packets.exiftool);
    assertSome(Xmp.rating(read), 4);
    assertSome(Xmp.title(read), "Sydney <dawn>");
    assertSome(Xmp.description(read), 'A "quiet" morning');
    assert.deepStrictEqual(Xmp.creators(read), ["Ana Pérez"]);
    assert.deepStrictEqual(Xmp.keywords(read), ["harbour", "café & bar"]);
    assert.deepStrictEqual(Xmp.get(read, Xmp.Namespace.dc, "title"), [
      { text: "Sydney <dawn>", language: Option.some("x-default") },
      { text: "Aube", language: Option.some("fr") },
    ]);
  });

  it("reads what Adobe's toolkit wrote through Exiv2", () => {
    const read = xmp(packets.exiv2);
    assertSome(Xmp.rating(read), 3);
    assertSome(Xmp.title(read), "Quay");
    assertSome(Xmp.description(read), "A quay");
    assert.deepStrictEqual(Xmp.creators(read), ["Ana"]);
    assert.deepStrictEqual(Xmp.keywords(read), ["harbour", "boats"]);
  });

  it("reads what darktable wrote, without its edit history", () => {
    const read = xmp(packets.darktable);
    assertSome(Xmp.rating(read), 4);
    assertSome(Xmp.description(read), 'A "quiet" morning');
    assert.deepStrictEqual(Xmp.creators(read), ["Ana Pérez"]);
    assert.deepStrictEqual(Xmp.keywords(read), ["café & bar", "harbour"]);
    assert.isFalse(Array.some(read.properties, ({ name }) => name === "history"));
  });

  it("finds the packet inside a TIFF, and stripLocation does not pass over it", () => {
    const quiet = tiffWith(rdf(`<rdf:Description xmp:Rating="2"/>`));
    assertSome(Option.flatMap(Xmp.read(quiet), Xmp.rating), 2);
    assert.isTrue(Result.isSuccess(Exif.stripLocation(quiet)));
    const located = tiffWith(rdf(`<rdf:Description exif:GPSLatitude="33,52.3S"/>`));
    assert.isTrue(Result.isFailure(Exif.stripLocation(located)));
  });

  it("skips what it cannot use and keeps the rest", () => {
    const read = xmp(
      rdf(
        `<!-- > --><rdf:Description><xmp:Label><![CDATA[a<b]]></xmp:Label>` +
          `<xmp:Rating>many</xmp:Rating><dc:title><rdf:Alt><rdf:li xml:lang="en">&#x1F30A;&bad;</rdf:li></rdf:Alt></dc:title>` +
          `<unbound:Thing>x</unbound:Thing><dc:source rdf:resource="https://example.com/"/>` +
          `<dc:creator><rdf:Seq><rdf:li/></rdf:Seq></dc:creator></rdf:Description>`,
      ),
    );
    assert.deepStrictEqual(
      Array.map(Xmp.get(read, Xmp.Namespace.xmp, "Label"), ({ text }) => text),
      ["a<b"],
    );
    assertNone(Xmp.rating(read));
    assertSome(Xmp.title(read), "\u{1F30A}&bad;");
    assert.deepStrictEqual(
      Array.map(Xmp.get(read, Xmp.Namespace.dc, "source"), ({ text }) => text),
      ["https://example.com/"],
    );
    assert.deepStrictEqual(Xmp.creators(read), []);
    assert.strictEqual(read.properties.length, 4);
  });

  it("keeps the properties before a tag that breaks off", () => {
    const whole = rdf(`<rdf:Description xmp:Rating="5"/><rdf:Description><dc:title>`);
    assertSome(Xmp.rating(xmp(whole)), 5);
    assertSome(Xmp.rating(xmp(whole.replace("<dc:title>", '<dc:title a="'))), 5);
  });

  it("gives None for bytes that are not XMP", () => {
    assertNone(Xmp.fromPacket(new Uint8Array(0)));
    assertNone(Xmp.fromPacket(Uint8Array.from(encodeText("<svg><title>x</title></svg>"))));
    assertNone(Xmp.read(Uint8Array.from([1, 2, 3])));
  });

  it("takes time in proportion to a hostile packet's size", { timeout: 5000 }, () => {
    const repeats = 200_000;
    const hostile = ["<a>", "</a>", "<!--", "<![CDATA[", "<a b='", "&#1", '<a "', "a ", "<"];
    Array.forEach(hostile, (part) => {
      const start = "<x:xmpmeta>";
      assertNone(Xmp.fromPacket(Uint8Array.from(encodeText(start + part.repeat(repeats)))));
      assertNone(
        Xmp.fromPacket(Uint8Array.from(encodeText(`${start}<b ${part.repeat(repeats)}>`))),
      );
    });
  });
});

const text = (value: string) => Exif.Value.Text({ value });
const empty = new Exif.Exif({
  littleEndian: true,
  directories: Exif.fromTiff(Uint8Array.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 0, 0])).pipe(
    Option.map(({ directories }) => directories),
    Option.getOrElse(() => assert.fail("not a TIFF")),
  ),
  thumbnail: Option.none(),
});

const time = (local: string, source: CaptureTime.Source, offset: Option.Option<string>) => ({
  local,
  source,
  offset,
});

describe("CaptureTime", () => {
  it("prefers the most direct source, and says which it used", () => {
    const gps = Exif.set(empty, "gps", Exif.Tag.GPSDateStamp, text("2024:04:30")).pipe(
      Exif.set(
        "gps",
        Exif.Tag.GPSTimeStamp,
        Exif.Value.Rationals({
          signed: false,
          values: [
            { numerator: 20, denominator: 1 },
            { numerator: 30, denominator: 1 },
            { numerator: 1525, denominator: 100 },
          ],
        }),
      ),
    );
    const digitized = Exif.set(
      gps,
      "exif",
      Exif.Tag.DateTimeDigitized,
      text("2024:05:01 06:30:16"),
    ).pipe(Exif.set("exif", Exif.Tag.SubSecTimeDigitized, text("5")));
    const original = Exif.set(
      digitized,
      "exif",
      Exif.Tag.DateTimeOriginal,
      text("2024:05:01 06:30:15"),
    );
    const none = Option.none();
    const cases = [
      [original, packets.exiv2, time("2024-05-01T06:30:15", "DateTimeOriginal", none)],
      [digitized, packets.exiv2, time("2024-05-01T06:30:16.5", "DateTimeDigitized", none)],
      [
        gps,
        packets.exiv2,
        time("2024-05-01T06:30:15", "XmpDateTimeOriginal", Option.some("+10:00")),
      ],
      [gps, packets.exiftool, time("2024-05-01T06:30:15.25", "XmpDateCreated", none)],
      [
        gps,
        rdf(`<rdf:Description xmp:CreateDate="2024-05-01T06:30Z"/>`),
        time("2024-05-01T06:30", "XmpCreateDate", Option.some("+00:00")),
      ],
      [
        gps,
        rdf(`<rdf:Description xmp:CreateDate="2024-13-01" xmp:ModifyDate="2024-06-01"/>`),
        time("2024-04-30T20:30:15.250", "GpsTime", Option.some("+00:00")),
      ],
    ] as const;
    Array.forEach(cases, ([exif, packet, expected]) => {
      assertSome(
        CaptureTime.from({ exif: Option.some(exif), xmp: Option.some(xmp(packet)) }),
        expected,
      );
    });
  });

  it("gives None without any date", () => {
    assertNone(CaptureTime.from({ exif: Option.some(empty), xmp: Option.none() }));
    assertNone(CaptureTime.read(new Uint8Array(0)));
  });
});
