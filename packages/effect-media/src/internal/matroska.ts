// Matroska and WebM (RFC 9559): what describes the video comes before its data.
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Geometry from "../Geometry.ts";
import * as Ebml from "./ebml.ts";
import { scan } from "./scan.ts";
import { codecOf, rotationOf, Track } from "./video.ts";

export const Id = {
  EBML: 0x1a45dfa3,
  DocType: 0x4282,
  Segment: 0x18538067,
  Info: 0x1549a966,
  TimestampScale: 0x2ad7b1,
  Duration: 0x4489,
  DateUTC: 0x4461,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  TrackNumber: 0xd7,
  TrackType: 0x83,
  CodecID: 0x86,
  Video: 0xe0,
  PixelWidth: 0xb0,
  PixelHeight: 0xba,
  DisplayWidth: 0x54b0,
  DisplayHeight: 0x54ba,
  DisplayUnit: 0x54b2,
  Projection: 0x7670,
  ProjectionPoseRoll: 0x7675,
  Audio: 0xe1,
  SamplingFrequency: 0xb5,
  Channels: 0x9f,
  Cluster: 0x1f43b675,
  Timestamp: 0xe7,
  SimpleBlock: 0xa3,
  BlockGroup: 0xa0,
  Block: 0xa1,
} as const;

export interface Info {
  /** Nanoseconds in one unit of the file's timestamps. */
  readonly scale: number;
  readonly seconds: Option.Option<number>;
  /** Milliseconds since 1970. */
  readonly created: Option.Option<number>;
}

// The start of 2001, in milliseconds since 1970.
const EPOCH_2001 = 978_307_200_000;
const DEFAULT_SCALE = 1_000_000;

export const readInfo = (bytes: Uint8Array, info: Ebml.Element): Info => {
  const scale = Ebml.child(bytes, info, Id.TimestampScale).pipe(
    Option.map((element) => Ebml.uint(bytes, element)),
    Option.filter((value) => value > 0),
    Option.getOrElse(() => DEFAULT_SCALE),
  );
  return {
    scale,
    seconds: Ebml.child(bytes, info, Id.Duration).pipe(
      Option.flatMap((element) => Ebml.float(bytes, element)),
      Option.map((units) => (units * scale) / 1e9),
      Option.filter((seconds) => Number.isFinite(seconds) && seconds > 0),
    ),
    created: Option.map(
      Ebml.child(bytes, info, Id.DateUTC),
      (element) => EPOCH_2001 + Ebml.int(bytes, element) / 1e6,
    ),
  };
};

const size = (
  width: Option.Option<number>,
  height: Option.Option<number>,
): Option.Option<Geometry.Size> =>
  Option.zipWith(width, height, Geometry.size).pipe(
    Option.filter((state) => state.width > 0 && state.height > 0),
  );

const videoTrack = (bytes: Uint8Array, id: number, codecId: string, video: Ebml.Element): Track => {
  const number = (element: number) =>
    Option.map(Ebml.child(bytes, video, element), (found) => Ebml.uint(bytes, found));
  const codedSize = size(number(Id.PixelWidth), number(Id.PixelHeight));
  // Units other than pixels give only the shape.
  const inPixels = Option.getOrElse(number(Id.DisplayUnit), () => 0) === 0;
  const shown = Option.orElse(
    inPixels ? size(number(Id.DisplayWidth), number(Id.DisplayHeight)) : Option.none(),
    () => codedSize,
  );
  const rotation = Ebml.child(bytes, video, Id.Projection).pipe(
    Option.flatMap((projection) => Ebml.child(bytes, projection, Id.ProjectionPoseRoll)),
    Option.flatMap((roll) => Ebml.float(bytes, roll)),
    // The roll turns the other way.
    Option.match({ onNone: () => 0 as const, onSome: (roll) => rotationOf(-roll) }),
  );
  return Track.Video({
    id,
    codec: codecOf(codecId),
    codecId,
    codedSize,
    displayedSize:
      rotation % 180 === 0
        ? shown
        : Option.map(shown, (state) => Geometry.size(state.height, state.width)),
    rotation,
  });
};

const audioTrack = (bytes: Uint8Array, id: number, codecId: string, audio: Ebml.Element): Track =>
  Track.Audio({
    id,
    codec: codecOf(codecId),
    codecId,
    channels: Option.orElseSome(
      Option.map(Ebml.child(bytes, audio, Id.Channels), (found) => Ebml.uint(bytes, found)),
      () => 1,
    ),
    sampleRate: Option.flatMap(Ebml.child(bytes, audio, Id.SamplingFrequency), (found) =>
      Ebml.float(bytes, found),
    ),
  });

export const segmentTracks = (bytes: Uint8Array, tracks: Ebml.Element): ReadonlyArray<Track> =>
  Ebml.elements(bytes, tracks.start, tracks.end)
    .filter((element) => element.id === Id.TrackEntry)
    .map((entry) => {
      const id = Option.match(Ebml.child(bytes, entry, Id.TrackNumber), {
        onNone: () => 0,
        onSome: (found) => Ebml.uint(bytes, found),
      });
      const codecId = Option.match(Ebml.child(bytes, entry, Id.CodecID), {
        onNone: () => "",
        onSome: (found) => Ebml.string(bytes, found),
      });
      return Option.match(Ebml.child(bytes, entry, Id.Video), {
        onSome: (video) => videoTrack(bytes, id, codecId, video),
        onNone: () =>
          Option.match(Ebml.child(bytes, entry, Id.Audio), {
            onSome: (audio) => audioTrack(bytes, id, codecId, audio),
            onNone: () => Track.Other({ id, codecId, mayHoldLocation: false }),
          }),
      });
    });

const isCluster = (bytes: Uint8Array, at: number): boolean =>
  bytes[at] === 0x1f && bytes[at + 1] === 0x43 && bytes[at + 2] === 0xb6 && bytes[at + 3] === 0x75;

// A block's time after its cluster's: two signed bytes, past the track number.
const blockTime = (bytes: Uint8Array, block: Ebml.Element): number => {
  const first = bytes[block.start] ?? 0;
  const at = block.start + (first === 0 ? 1 : Math.clz32(first) - 23);
  const value = ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
  return value >= 0x8000 ? value - 0x1_0000 : value;
};

const frameOf = (bytes: Uint8Array, element: Ebml.Element): Option.Option<Ebml.Element> =>
  element.id === Id.BlockGroup
    ? Ebml.child(bytes, element, Id.Block)
    : element.id === Id.SimpleBlock
      ? Option.some(element)
      : Option.none();

// The time of the last frame in a cluster that starts with its timestamp, as
// they all do: the same four bytes inside a frame are not followed by one.
const clusterEnd = (tail: Uint8Array, at: number): Option.Option<number> =>
  Ebml.header(tail, at).pipe(
    Option.flatMap((cluster) => {
      const end = Math.min(cluster.end, tail.length);
      return Ebml.header(tail, cluster.start).pipe(
        Option.filter((first) => first.id === Id.Timestamp && first.end <= end),
        Option.map((timestamp) => {
          const base = Ebml.uint(tail, timestamp);
          return Array.reduce(Ebml.elements(tail, timestamp.end, end), base, (latest, element) =>
            Option.match(frameOf(tail, element), {
              onNone: () => latest,
              onSome: (block) => Math.max(latest, base + blockTime(tail, block)),
            }),
          );
        }),
      );
    }),
  );

/**
 * When the last frame in the tail of a file starts, in the file's units. Takes
 * the last cluster that begins there; `None` when there is none.
 */
export const lastTimestamp = (tail: Uint8Array): Option.Option<number> =>
  // Backwards: `behind` is how many bytes at the end have been looked at.
  scan(0, (behind) => {
    const at = behind >= tail.length ? -1 : tail.lastIndexOf(0x1f, tail.length - 1 - behind);
    if (at === -1) {
      return Option.none();
    }
    const time = isCluster(tail, at) ? clusterEnd(tail, at) : Option.none();
    return Option.isSome(time) ? time : tail.length - at;
  });
