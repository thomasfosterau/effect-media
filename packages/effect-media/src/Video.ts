/**
 * Reads what a video file says about itself: its duration, tracks and codecs,
 * and when and where it was taken. Nothing is decoded, so it works on every
 * runtime. MP4, QuickTime (MOV), WebM and Matroska.
 */
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as ByteSource from "./ByteSource.ts";
import type * as Exif from "./Exif.ts";
import * as Ebml from "./internal/ebml.ts";
import { ascii, be32, be64, concat } from "./internal/bytes.ts";
import type { Box } from "./internal/isobmff.ts";
import * as Matroska from "./internal/matroska.ts";
import * as Mp4 from "./internal/mp4.ts";
import * as Tracks from "./internal/video.ts";
import {
  DecodeError,
  ResourceLimitExceeded,
  UnsupportedFormat,
  UnsupportedOperation,
} from "./MediaError.ts";
import * as MediaType from "./MediaType.ts";

/** The codecs known by name. */
export type Codec = Tracks.Codec;

/** A clockwise turn, in degrees. */
export type Rotation = Tracks.Rotation;

/**
 * A track. `codecId` is the container's own name for its codec, such as `avc1`
 * or `V_VP9`.
 *
 * - `Video`: `codedSize` is the size of the stored frames. `displayedSize` is
 *   the size they are shown at, after `rotation`, which players apply.
 * - `Audio`.
 * - `Other`: subtitles, timecodes or timed metadata. `mayHoldLocation` is true
 *   for a track of measurements that can include the camera's position over
 *   time, as action cameras and drones record.
 */
export type Track = Tracks.Track;

/** Constructors, guards and matching for {@link Track}. */
export const Track = Tracks.Track;

export type Container = "mp4" | "quicktime" | "webm" | "matroska";

/** What a video file says about itself. */
export class Video extends Data.Class<{
  readonly container: Container;
  /**
   * How long it lasts. A browser's recording does not say, so this is then
   * when its last frame starts (WebM) or ends (MP4). `None` where even that
   * cannot be found.
   */
  readonly duration: Option.Option<Duration.Duration>;
  readonly tracks: ReadonlyArray<Track>;
  /**
   * When it was recorded. iPhones give the local time and its offset; most
   * others only the time in UTC, and some cameras write their local time there.
   */
  readonly captureTime: Option.Option<Exif.CaptureTime>;
  /** Where it was taken. Personal data: see {@link stripLocation}. */
  readonly location: Option.Option<Exif.Location>;
}> {}

/** A change to part of a file that keeps its length. */
export interface Patch {
  readonly offset: number;
  readonly bytes: Uint8Array;
}

/** Any error reading a video can fail with, besides the source's own. */
export type ReadError = DecodeError | UnsupportedFormat | ResourceLimitExceeded;

// Far above the index of a feature film, and below what would exhaust memory.
const MAX_INDEX_BYTES = 256 * 1024 * 1024;
// A hostile file could hold a box every 8 bytes.
const MAX_PARTS = 1_000_000;

const failed = (reason: string): DecodeError => new DecodeError({ backend: "core", reason });

const checkSize = (length: number): Effect.Effect<void, ResourceLimitExceeded> =>
  length > MAX_INDEX_BYTES
    ? Effect.fail(
        new ResourceLimitExceeded({
          backend: "core",
          limit: "metadata bytes",
          value: length,
          maximum: MAX_INDEX_BYTES,
        }),
      )
    : Effect.void;

const readAll = <E, R>(source: ByteSource.ByteSource<E, R>, start: number, end: number) =>
  Effect.andThen(checkSize(end - start), source.read(start, end - start));

// --- MP4 ---------------------------------------------------------------------------

// The box at `at`, with offsets into the file.
const boxAt = <E, R>(
  source: ByteSource.ByteSource<E, R>,
  at: number,
): Effect.Effect<Option.Option<Box>, E, R> =>
  Effect.map(source.read(at, 16), (head) => {
    const size = be32(head, 0);
    const header = size === 1 ? 16 : 8;
    const length = size === 0 ? source.size - at : size === 1 ? be64(head, 8) : size;
    return head.length < header || length < header
      ? Option.none()
      : Option.some({
          type: ascii(head, 4, 4),
          at,
          start: at + header,
          end: Math.min(source.size, at + length),
        });
  });

// The top-level boxes from `at` on, up to and including the first that `isLast`.
const topLevel = <E, R>(
  source: ByteSource.ByteSource<E, R>,
  at: number,
  isLast: (box: Box) => boolean,
): Effect.Effect<ReadonlyArray<Box>, E | DecodeError, R> => {
  const found: Array<Box> = [];
  const from = (next: number): Effect.Effect<ReadonlyArray<Box>, E | DecodeError, R> =>
    next >= source.size
      ? Effect.succeed(found)
      : Effect.flatMap(boxAt(source, next), (box) => {
          if (Option.isNone(box)) {
            return Effect.succeed(found);
          }
          if (found.length >= MAX_PARTS) {
            return Effect.fail(failed("the file is in too many parts"));
          }
          found.push(box.value);
          return isLast(box.value) ? Effect.succeed(found) : from(box.value.end);
        });
  return from(at);
};

interface Movie {
  readonly bytes: Uint8Array;
  readonly moov: Box;
  /** Where `bytes` starts in the file. */
  readonly base: number;
}

const loadMovie = <E, R>(
  source: ByteSource.ByteSource<E, R>,
  box: Box,
): Effect.Effect<Movie, E | ResourceLimitExceeded, R> =>
  Effect.map(readAll(source, box.at, box.end), (bytes): Movie => ({
    bytes,
    base: box.at,
    moov: { type: box.type, at: 0, start: box.start - box.at, end: bytes.length },
  }));

const isMovie = (box: Box): boolean => box.type === "moov";

const readMovie = <E, R>(
  source: ByteSource.ByteSource<E, R>,
): Effect.Effect<Movie, E | ReadError, R> =>
  Effect.flatMap(topLevel(source, 0, isMovie), (found) =>
    Option.match<Box, Effect.Effect<Movie, E | ReadError, R>>(Array.findFirst(found, isMovie), {
      onNone: () => Effect.fail(failed("it has no index (`moov`), so the recording is incomplete")),
      onSome: (box) => loadMovie(source, box),
    }),
  );

// A fragmented file can leave its duration out, to be added up from the fragments.
const fragmentedSeconds = <E, R>(
  source: ByteSource.ByteSource<E, R>,
  { base, bytes, moov }: Movie,
) =>
  Effect.gen(function* () {
    const tracks = Mp4.timings(bytes, moov);
    const rest = yield* topLevel(source, base + bytes.length, () => false);
    const ends = yield* Effect.forEach(
      rest.filter((box) => box.type === "moof"),
      (box) =>
        Effect.map(loadMovie(source, box), (fragment) =>
          Mp4.fragmentEnd(fragment.bytes, fragment.moov, tracks),
        ),
      { concurrency: 1 },
    );

    return Option.filter(
      Option.some(ends.reduce((latest, end) => Math.max(latest, end), 0)),
      (seconds) => seconds > 0,
    );
  });

const inUtc = (milliseconds: number): Option.Option<Exif.CaptureTime> =>
  Option.map(DateTime.make(milliseconds), (time) => ({
    local: DateTime.formatIso(time)
      .slice(0, -1)
      .replace(/\.000$/, ""),
    offset: Option.some("+00:00"),
  }));

const DATE_TEXT = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?)(?:(Z)|([+-]\d{2}):?(\d{2}))?$/;

const fromText = (text: string): Option.Option<Exif.CaptureTime> =>
  Option.map(
    Option.fromNullishOr(DATE_TEXT.exec(text.trim())),
    ([, local = "", utc, hours, minutes]) => ({
      local,
      offset:
        utc !== undefined
          ? Option.some("+00:00")
          : hours === undefined
            ? Option.none()
            : Option.some(`${hours}:${minutes ?? "00"}`),
    }),
  );

const readMp4 = <E, R>(source: ByteSource.ByteSource<E, R>, container: Container) =>
  Effect.gen(function* () {
    const movie = yield* readMovie(source);
    const { bytes, moov } = movie;
    const header = Option.map(Mp4.at(bytes, moov, "mvhd"), (mvhd) => Mp4.readHeader(bytes, mvhd));
    const declared = Option.flatMap(header, ({ seconds }) => seconds);
    const seconds =
      Option.isNone(declared) && Mp4.isFragmented(bytes, moov)
        ? yield* fragmentedSeconds(source, movie)
        : declared;

    return new Video({
      container,
      duration: Option.map(seconds, Duration.seconds),
      tracks: Mp4.movieTracks(bytes, moov),
      captureTime: Option.orElse(Array.findFirst(Mp4.creationTexts(bytes, moov), fromText), () =>
        Option.flatMap(
          Option.flatMap(header, ({ created }) => created),
          inUtc,
        ),
      ),
      location: Mp4.readLocation(bytes, moov),
    });
  });

// --- Matroska ------------------------------------------------------------------------

const elementAt = <E, R>(source: ByteSource.ByteSource<E, R>, at: number) =>
  Effect.map(source.read(at, Ebml.MAX_HEADER), (head) =>
    Option.map(Ebml.header(head, 0), (element) => ({
      ...element,
      start: at + element.start,
      end: Math.min(source.size, at + element.end),
    })),
  );

interface Described {
  readonly info: Option.Option<Matroska.Info>;
  readonly tracks: Option.Option<ReadonlyArray<Track>>;
}

// Reads the segment's parts until both are found, or a cluster of unknown length.
const describe = <E, R>(
  source: ByteSource.ByteSource<E, R>,
  at: number,
  found: Described,
  parts: number,
): Effect.Effect<Described, E | ReadError, R> =>
  at >= source.size ||
  parts > MAX_PARTS ||
  (Option.isSome(found.info) && Option.isSome(found.tracks))
    ? Effect.succeed(found)
    : Effect.gen(function* () {
        const next = yield* elementAt(source, at);
        if (Option.isNone(next) || next.value.isOpen) {
          return found;
        }
        const { id, start, end } = next.value;
        if (id !== Matroska.Id.Info && id !== Matroska.Id.Tracks) {
          return yield* describe(source, end, found, parts + 1);
        }
        const bytes = yield* readAll(source, start, end);
        const whole = { id, start: 0, end: bytes.length, isOpen: false };
        const added =
          id === Matroska.Id.Info
            ? { ...found, info: Option.some(Matroska.readInfo(bytes, whole)) }
            : { ...found, tracks: Option.some(Matroska.segmentTracks(bytes, whole)) };
        return yield* describe(source, end, added, parts + 1);
      });

// How much of the end to look in for the last cluster, widening each time.
const TAILS = [1, 8, 64].map((megabytes) => megabytes * 1024 * 1024);

const lastTimestamp = <E, R>(
  source: ByteSource.ByteSource<E, R>,
  tails: ReadonlyArray<number> = TAILS,
): Effect.Effect<Option.Option<number>, E, R> =>
  Array.matchLeft(tails, {
    onEmpty: () => Effect.succeedNone,
    onNonEmpty: (tail, wider) => {
      const start = Math.max(0, source.size - tail);
      return Effect.flatMap(source.read(start, source.size - start), (bytes) => {
        const found = Matroska.lastTimestamp(bytes);
        return Option.isSome(found) || start === 0
          ? Effect.succeed(found)
          : lastTimestamp(source, wider);
      });
    },
  });

const readMatroska = <E, R>(source: ByteSource.ByteSource<E, R>, head: Uint8Array) =>
  Effect.gen(function* () {
    const ebml = Ebml.header(head, 0);
    const docType = ebml.pipe(
      Option.flatMap((element) =>
        Ebml.child(
          head,
          { ...element, end: Math.min(element.end, head.length) },
          Matroska.Id.DocType,
        ),
      ),
      Option.map((element) => Ebml.string(head, element)),
    );
    const segment = Option.isSome(ebml) ? yield* elementAt(source, ebml.value.end) : Option.none();
    if (Option.isNone(segment) || segment.value.id !== Matroska.Id.Segment) {
      return yield* failed("it has no Matroska segment");
    }
    const nothing: Described = { info: Option.none(), tracks: Option.none() };
    const { info, tracks } = yield* describe(source, segment.value.start, nothing, 0);
    if (Option.isNone(tracks)) {
      return yield* failed("it does not say what tracks it has");
    }
    const declared = Option.flatMap(info, ({ seconds }) => seconds);
    const seconds = Option.isSome(declared)
      ? declared
      : Option.zipWith(
          yield* lastTimestamp(source),
          info,
          (time, { scale }) => (time * scale) / 1e9,
        );

    return new Video({
      container: Option.contains(docType, "webm") ? "webm" : "matroska",
      duration: Option.map(seconds, Duration.seconds),
      tracks: tracks.value,
      captureTime: Option.flatMap(
        Option.flatMap(info, ({ created }) => created),
        inUtc,
      ),
      location: Option.none(),
    });
  });

// --- either ----------------------------------------------------------------------------

// QuickTime files from before `ftyp` existed start with one of these.
const OLD_QUICKTIME = /^(?:moov|mdat|wide|free|skip|pnot)$/;

const containerOf = (head: Uint8Array): Option.Option<Container> => {
  if (be32(head, 0) === Matroska.Id.EBML) {
    return Option.some("matroska");
  }
  const type = ascii(head, 4, 4);
  if (OLD_QUICKTIME.test(type)) {
    return Option.some("quicktime");
  }
  return MediaType.sniff(head).pipe(
    Option.filter((mediaType) => type === "ftyp" && MediaType.kind(mediaType) !== "image"),
    Option.map((mediaType) => (mediaType === "video/quicktime" ? "quicktime" : "mp4")),
  );
};

const identify = <E, R>(source: ByteSource.ByteSource<E, R>) =>
  Effect.flatMap(source.read(0, 4096), (head) =>
    Option.match(containerOf(head), {
      onNone: () => Effect.fail(new UnsupportedFormat({ backend: "core", direction: "decode" })),
      onSome: (container) => Effect.succeed({ head, container }),
    }),
  );

/**
 * Reads what a video file says about itself, fetching only the parts that
 * describe it. Use `ByteSource.fromBytes` for a file in memory. An MP4 with
 * sound alone is read too.
 *
 * Fails with `UnsupportedFormat` for anything else, and `DecodeError` for a
 * recording that was cut off before its index was written.
 */
export const read = <E, R>(
  source: ByteSource.ByteSource<E, R>,
): Effect.Effect<Video, E | ReadError, R> =>
  Effect.flatMap(identify(source), ({ head, container }) =>
    container === "matroska" ? readMatroska(source, head) : readMp4(source, container),
  );

/**
 * The changes that remove where an MP4 or MOV was taken, to apply to the file in
 * place: its length stays the same, and nothing is re-encoded. None when it holds
 * no location.
 *
 * It covers the places phones and editors write one: Apple's metadata keys, the
 * user data, 3GPP's location box and XMP. Tracks that may record a location over
 * time, as action cameras and drones make, are removed whole. A camera maker's
 * private data elsewhere in the file is not understood, and is kept.
 *
 * Fails with `UnsupportedOperation` for WebM and Matroska, and for such a track in a
 * fragmented file.
 */
export const locationPatches = <E, R>(
  source: ByteSource.ByteSource<E, R>,
): Effect.Effect<ReadonlyArray<Patch>, E | ReadError | UnsupportedOperation, R> =>
  Effect.gen(function* () {
    const { container } = yield* identify(source);
    if (container === "matroska") {
      return yield* cannotStrip("Matroska and WebM files");
    }
    const parts = yield* topLevel(source, 0, () => false);
    if (!parts.some(isMovie)) {
      return yield* failed("it has no index (`moov`), so the recording is incomplete");
    }
    const patches = yield* Effect.forEach(
      parts.filter((box) => isMovie(box) || box.type === "uuid"),
      (box) =>
        Effect.flatMap(loadMovie(source, box), ({ bytes, moov, base }) =>
          isMovie(box)
            ? moviePatches(source, { bytes, moov, base })
            : Effect.succeed(Mp4.isXmpBox(bytes, moov) ? Mp4.cleanXmp(bytes, moov, base) : []),
        ),
      { concurrency: 1 },
    );

    return Array.flatten(patches);
  });

const cannotStrip = (detail: string): UnsupportedOperation =>
  new UnsupportedOperation({ backend: "core", operation: "Video.stripLocation", detail });

const moviePatches = <E, R>(
  source: ByteSource.ByteSource<E, R>,
  { bytes, moov, base }: Movie,
): Effect.Effect<
  ReadonlyArray<Patch>,
  DecodeError | UnsupportedOperation | ResourceLimitExceeded
> =>
  Option.match(Mp4.withoutLocation(bytes, moov, base), {
    onNone: () =>
      Effect.fail(cannotStrip("a track that may hold a location, whose samples cannot be found")),
    onSome: ({ patches, samples }) => {
      const total = samples.reduce((sum, { length }) => sum + length, 0);
      return samples.some(({ offset, length }) => offset + length > source.size) ||
        total > source.size
        ? Effect.fail(failed("a track's samples lie outside the file"))
        : Effect.as(
            checkSize(total),
            Array.appendAll(
              patches,
              samples.map(({ offset, length }) => ({ offset, bytes: new Uint8Array(length) })),
            ),
          );
    },
  });

/**
 * Removes where an MP4 or MOV in memory was taken: {@link locationPatches},
 * applied. Returns the same bytes when it holds no location.
 */
export const stripLocation = (
  bytes: Uint8Array,
): Effect.Effect<Uint8Array, ReadError | UnsupportedOperation> =>
  Effect.map(locationPatches(ByteSource.fromBytes(bytes)), (patches) => {
    if (Array.isReadonlyArrayEmpty(patches)) {
      return bytes;
    }
    const copy = concat([bytes]);
    patches.forEach((patch) => copy.set(patch.bytes, patch.offset));
    return copy;
  });
