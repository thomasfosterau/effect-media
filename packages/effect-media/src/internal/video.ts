// What the container readers have in common: the shape of a track, and the
// names of codecs.
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Option from "effect/Option";
import type * as Geometry from "../Geometry.ts";

export type Codec =
  | "aac"
  | "ac3"
  | "alac"
  | "av1"
  | "eac3"
  | "flac"
  | "h264"
  | "hevc"
  | "mjpeg"
  | "mp3"
  | "mpeg4"
  | "opus"
  | "pcm"
  | "prores"
  | "vorbis"
  | "vp8"
  | "vp9";

export type Rotation = 0 | 90 | 180 | 270;

export type Track = Data.TaggedEnum<{
  Video: {
    readonly id: number;
    readonly codec: Option.Option<Codec>;
    readonly codecId: string;
    readonly codedSize: Option.Option<Geometry.Size>;
    readonly displayedSize: Option.Option<Geometry.Size>;
    readonly rotation: Rotation;
  };
  Audio: {
    readonly id: number;
    readonly codec: Option.Option<Codec>;
    readonly codecId: string;
    readonly channels: Option.Option<number>;
    readonly sampleRate: Option.Option<number>;
  };
  Other: {
    readonly id: number;
    readonly codecId: string;
    readonly mayHoldLocation: boolean;
  };
}>;

export const Track = Data.taggedEnum<Track>();

const CODECS: ReadonlyArray<readonly [RegExp, Codec]> = [
  [/^(?:avc[1-4]|V_MPEG4\/ISO\/AVC)$/, "h264"],
  // `dvh1` and `dvhe` are Dolby Vision over HEVC.
  [/^(?:hvc1|hev1|dvh1|dvhe|V_MPEGH\/ISO\/HEVC)$/, "hevc"],
  [/^(?:av01|dav1|V_AV1)$/, "av1"],
  [/^(?:vp09|V_VP9)$/, "vp9"],
  [/^(?:vp08|V_VP8)$/, "vp8"],
  [/^(?:mp4v|V_MPEG4\/ISO\/(?:SP|ASP|AP))$/, "mpeg4"],
  [/^(?:jpeg|mjp[ab]|V_MJPEG)$/, "mjpeg"],
  [/^(?:ap(?:c[nhso]|4[hx])|V_PRORES)$/, "prores"],
  [/^(?:mp4a|A_AAC(?:\/.*)?)$/, "aac"],
  [/^(?:\.mp3|A_MPEG\/L3)$/, "mp3"],
  [/^(?:ac-3|A_AC3(?:\/.*)?)$/, "ac3"],
  [/^(?:ec-3|A_EAC3)$/, "eac3"],
  [/^(?:Opus|A_OPUS)$/, "opus"],
  [/^A_VORBIS$/, "vorbis"],
  [/^(?:fLaC|A_FLAC)$/, "flac"],
  [/^(?:alac|A_ALAC)$/, "alac"],
  [/^(?:sowt|twos|lpcm|ipcm|fpcm|in24|in32|fl32|fl64|raw |A_PCM\/.*)$/, "pcm"],
];

/** The codec that an MP4 sample entry or a Matroska codec ID names. */
export const codecOf = (codecId: string): Option.Option<Codec> =>
  Option.map(
    Array.findFirst(CODECS, ([pattern]) => pattern.test(codecId)),
    ([, codec]) => codec,
  );

/** The right-angle turn nearest to an angle in degrees, clockwise. */
export const rotationOf = (degrees: number): Rotation => {
  const turns = Number.isFinite(degrees) ? ((Math.round(degrees / 90) % 4) + 4) % 4 : 0;
  return ([0, 90, 180, 270] as const)[turns] ?? 0;
};
