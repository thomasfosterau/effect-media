import { assert, describe, it } from "@effect/vitest";
import { assertNone, assertSome } from "@effect/vitest/utils";
import * as Array from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as ByteSource from "../src/ByteSource.ts";
import * as Geometry from "../src/Geometry.ts";
import { asciiBytes, be32, concat, encodeText, startsWith, toBe32 } from "../src/internal/bytes.ts";
import * as Mp4 from "../src/internal/mp4.ts";
import * as MediaError from "../src/MediaError.ts";
import * as Video from "../src/Video.ts";
import { fixture } from "./fixture.ts";

const read = (bytes: Uint8Array) => Video.read(ByteSource.fromBytes(bytes));

const millis = (video: Video.Video) => Option.map(video.duration, Duration.toMillis);

const indexOf = (bytes: Uint8Array, text: string, from = 0): number => {
  const signature = asciiBytes(text);
  return bytes.findIndex((_, index) => index >= from && startsWith(bytes, signature, index));
};

const h264 = (rotation: Video.Rotation, displayedSize: Geometry.Size) =>
  Video.Track.Video({
    id: 1,
    codec: Option.some("h264"),
    codecId: "avc1",
    codedSize: Option.some(Geometry.size(64, 32)),
    displayedSize: Option.some(displayedSize),
    rotation,
  });

const aac = Video.Track.Audio({
  id: 2,
  codec: Option.some("aac"),
  codecId: "mp4a",
  channels: Option.some(1),
  sampleRate: Option.some(48_000),
});

// `android.mp4` with its sound relabelled as the measurements a GoPro records.
const withMeasurements = (): Uint8Array => {
  const bytes = fixture("android.mp4").slice();
  const handler = indexOf(bytes, "soun");
  bytes.set(asciiBytes("meta"), handler);
  bytes.set(asciiBytes("gpmd"), indexOf(bytes, "mp4a", handler));
  return bytes;
};

describe("Video.read", () => {
  it.effect("reads a phone's MP4", () =>
    Effect.gen(function* () {
      const video = yield* read(fixture("android.mp4"));
      assert.strictEqual(video.container, "mp4");
      assertSome(millis(video), 1000);
      assert.deepStrictEqual(video.tracks, [h264(270, Geometry.size(32, 64)), aac]);
      assertSome(video.captureTime, {
        local: "2024-05-01T06:30:15",
        offset: Option.some("+00:00"),
      });
      const location = Option.getOrElse(video.location, () => assert.fail("no location"));
      assert.closeTo(location.latitude, 33.8688, 1e-4);
      assert.closeTo(location.longitude, -151.2093, 1e-4);
    }),
  );

  it.effect("prefers an iPhone's own keys, with the local time and its offset", () =>
    Effect.gen(function* () {
      const video = yield* read(fixture("ios.mov"));
      assert.strictEqual(video.container, "quicktime");
      assert.deepStrictEqual(video.tracks, [h264(270, Geometry.size(32, 64)), aac]);
      assertSome(video.captureTime, {
        local: "2024-05-01T16:30:15",
        offset: Option.some("+10:00"),
      });
      assertSome(video.location, {
        latitude: -33.8688,
        longitude: 151.2093,
        altitude: Option.some(12),
      });
    }),
  );

  it.effect("works out how long a browser's recording lasts", () =>
    Effect.gen(function* () {
      const webm = yield* read(fixture("chromium.webm"));
      assert.strictEqual(webm.container, "webm");
      assertSome(millis(webm), 1899);
      assert.deepStrictEqual(webm.tracks, [
        Video.Track.Video({
          id: 1,
          codec: Option.some("vp8"),
          codecId: "V_VP8",
          codedSize: Option.some(Geometry.size(64, 32)),
          displayedSize: Option.some(Geometry.size(64, 32)),
          rotation: 0,
        }),
      ]);
      // FFmpeg agrees with both of these.
      assertSome(millis(yield* read(fixture("chromium.mp4"))), 1933);
      assertSome(millis(yield* read(fixture("fragmented.mp4"))), 1200);
    }),
  );

  it.effect("reads a WebM that declares its duration and date", () =>
    Effect.gen(function* () {
      const video = yield* read(fixture("tagged.webm"));
      assertSome(millis(video), 1008);
      assertSome(video.captureTime, {
        local: "2024-05-01T06:30:15",
        offset: Option.some("+00:00"),
      });
      assert.deepStrictEqual(video.tracks.map(Video.Track.$is("Audio")), [false, true]);
    }),
  );

  it.effect("does not touch the media of a file too large for memory", () =>
    Effect.gen(function* () {
      const bytes = fixture("android.mp4");
      const movie = bytes.subarray(indexOf(bytes, "moov") - 4);
      const media = 10_000_000_000;
      // The media's 64-bit length, of which the low half alone fits 32 bits.
      const head = concat([
        bytes.subarray(0, 32),
        [...toBe32(1), ...asciiBytes("mdat")],
        toBe32(Math.floor(media / 2 ** 32)),
        toBe32(media % 2 ** 32),
      ]);
      const end = 32 + media;
      const wanted: Array<number> = [];
      const video = yield* Video.read({
        size: end + movie.length,
        read: (offset, length) =>
          Effect.sync(() => {
            wanted.push(length);
            return offset >= end
              ? movie.subarray(offset - end, offset - end + length)
              : head.subarray(offset, offset + length);
          }),
      });
      assertSome(millis(video), 1000);
      assert.isBelow(
        wanted.reduce((sum, length) => sum + length, 0),
        10_000,
      );
    }),
  );

  it.effect("fails for a recording cut off before its index, and for other files", () =>
    Effect.gen(function* () {
      const bytes = fixture("android.mp4");
      const cut = yield* Effect.flip(read(bytes.subarray(0, indexOf(bytes, "moov") - 4)));
      assert.instanceOf(cut, MediaError.DecodeError);
      const other = yield* Effect.flip(read(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])));
      assert.instanceOf(other, MediaError.UnsupportedFormat);
      const empty = yield* Effect.flip(read(new Uint8Array(0)));
      assert.instanceOf(empty, MediaError.UnsupportedFormat);
    }),
  );

  it.effect("ends without a defect wherever a file is cut or damaged", () =>
    Effect.forEach(
      ["android.mp4", "ios.mov", "chromium.webm", "fragmented.mp4"],
      (file) =>
        Effect.gen(function* () {
          const bytes = fixture(file);
          const cuts = Array.makeBy(50, (index) => bytes.subarray(0, (index * 149) % bytes.length));
          const damaged = Array.makeBy(200, (index) => {
            const copy = bytes.slice();
            copy.set([(index * 89) % 256, 0xff, 0xff], (index * 7919) % (bytes.length - 3));
            return copy;
          });
          yield* Effect.forEach(
            [...cuts, ...damaged],
            (input) =>
              Effect.gen(function* () {
                assert.isFalse(Exit.hasDies(yield* Effect.exit(read(input))), file);
                assert.isFalse(Exit.hasDies(yield* Effect.exit(Video.stripLocation(input))), file);
              }),
            { concurrency: 1, discard: true },
          );
        }),
      { concurrency: 1, discard: true },
    ),
  );
});

describe("Video.stripLocation", () => {
  it.effect("removes every location in place and keeps the rest", () =>
    Effect.gen(function* () {
      const bytes = fixture("ios.mov");
      const out = yield* Video.stripLocation(bytes);
      assert.strictEqual(out.length, bytes.length);
      const before = yield* read(bytes);
      const after = yield* read(out);
      assertNone(after.location);
      assert.deepStrictEqual(after.tracks, before.tracks);
      assert.deepStrictEqual(after.captureTime, before.captureTime);
      // Its keys' values, its `loci`, and the XMP copy; but not the rating beside that.
      Array.forEach(["-33.8688", "+33.8688", "Sydney", "GPSLatitude"], (text) => {
        assert.strictEqual(indexOf(out, text), -1, text);
      });
      assert.isAbove(indexOf(out, "<xmp:Rating>3"), 0);
      assert.strictEqual(yield* Video.stripLocation(out), out);
    }),
  );

  it.effect("returns the same bytes when there is no location", () =>
    Effect.gen(function* () {
      const bytes = fixture("chromium.mp4");
      assert.strictEqual(yield* Video.stripLocation(bytes), bytes);
    }),
  );

  it.effect("removes a track of measurements, and only its samples", () =>
    Effect.gen(function* () {
      const bytes = withMeasurements();
      const { tracks } = yield* read(bytes);
      assert.deepStrictEqual(
        tracks[1],
        Video.Track.Other({ id: 2, codecId: "gpmd", mayHoldLocation: true }),
      );
      const patches = yield* Video.locationPatches(ByteSource.fromBytes(bytes));
      const index = indexOf(bytes, "moov");
      const samples = patches.filter(({ offset }) => offset < index);
      // FFmpeg counts the same number of bytes in the track's packets.
      assert.strictEqual(
        samples.reduce((sum, patch) => sum + patch.bytes.length, 0),
        2035,
      );
      const after = yield* read(yield* Video.stripLocation(bytes));
      assert.deepStrictEqual(after.tracks, [h264(270, Geometry.size(32, 64))]);
    }),
  );

  it.effect("refuses what it cannot clean", () =>
    Effect.gen(function* () {
      const webm = yield* Effect.flip(Video.stripLocation(fixture("tagged.webm")));
      assert.instanceOf(webm, MediaError.UnsupportedOperation);
      // Samples said to lie past the end of the file.
      const bytes = withMeasurements();
      const chunks = indexOf(bytes, "stco", indexOf(bytes, "gpmd"));
      assert.isBelow(be32(bytes, chunks + 12), bytes.length);
      bytes.set([0x7f, 0xff, 0xff, 0xff], chunks + 12);
      const outside = yield* Effect.flip(Video.stripLocation(bytes));
      assert.instanceOf(outside, MediaError.DecodeError);
    }),
  );
});

const position = (latitude: number, longitude: number, altitude: Option.Option<number>) => ({
  latitude,
  longitude,
  altitude,
});

describe("ISO 6709", () => {
  it("reads degrees, minutes and seconds", () => {
    assertSome(
      Mp4.parseIso6709("-33.8688+151.2093+012.500/"),
      position(-33.8688, 151.2093, Option.some(12.5)),
    );
    assertSome(Mp4.parseIso6709("+4030.0-07415.0/"), position(40.5, -74.25, Option.none()));
    assertSome(Mp4.parseIso6709("+403000-0741500/"), position(40.5, -74.25, Option.none()));
    assertNone(Mp4.parseIso6709("+99.0+151.0/"));
    assertNone(Mp4.parseIso6709("Sydney"));
  });

  it("reads 3GPP's box with a UTF-16 name", () => {
    const loci = concat([
      [0, 0, 0, 0, 0x15, 0xc7],
      [0xfe, 0xff, 0, 0x53, 0, 0x79, 0, 0],
      [0],
      [0, 151, 0x80, 0],
      [0xff, 0xde, 0x80, 0],
      [0, 5, 0, 0],
    ]);
    const box = concat([toBe32(loci.length + 8), encodeText("loci"), loci]);
    const udta = concat([toBe32(box.length + 8), encodeText("udta"), box]);
    assertSome(Mp4.readLocation(udta, { type: "moov", at: 0, start: 0, end: udta.length }), {
      latitude: -33.5,
      longitude: 151.5,
      altitude: Option.some(5),
    });
  });
});
