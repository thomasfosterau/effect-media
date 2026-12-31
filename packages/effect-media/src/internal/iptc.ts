// IPTC-IIM in a JPEG's Photoshop APP13 segment, and removing the datasets that
// say where a photo was taken. A structure this cannot read is reported as
// `None`, so callers drop it rather than publish it unread.
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import { ascii, asciiBytes, be16, be32, concat, startsWith, toBe32 } from "./bytes.ts";
import { scan } from "./scan.ts";

// The header that starts a Photoshop image-resource segment.
const PHOTOSHOP_HEADER = [...asciiBytes("Photoshop 3.0"), 0];

const IPTC_RESOURCE = 0x0404;
// An MD5 of the IPTC block; stale once the block changes.
const IPTC_DIGEST_RESOURCE = 0x0425;

// Record 2 datasets: content location code and name, city, sub-location,
// province or state, country code and country name.
const LOCATION_DATASETS: ReadonlyArray<number> = [26, 27, 90, 92, 95, 100, 101];

interface Resource {
  readonly id: number;
  /** The whole resource, signature to padding. */
  readonly bytes: Uint8Array;
  readonly data: Uint8Array;
}

const even = (count: number): number => count + (count % 2);

const resources = (payload: Uint8Array): Option.Option<ReadonlyArray<Resource>> => {
  const found: Array<Resource> = [];
  return scan(0, (at) => {
    if (at === payload.length) {
      return Option.some(found);
    }
    if (at + 12 > payload.length || ascii(payload, at, 4) !== "8BIM") {
      return Option.none();
    }
    // A Pascal-string name, padded so that its length byte and text are even.
    const sizeAt = at + 6 + even(1 + (payload[at + 6] ?? 0));
    const dataAt = sizeAt + 4;
    const end = dataAt + even(be32(payload, sizeAt));
    if (end > payload.length) {
      return Option.none();
    }
    found.push({
      id: be16(payload, at + 4),
      bytes: payload.subarray(at, end),
      data: payload.subarray(dataAt, dataAt + be32(payload, sizeAt)),
    });
    return end;
  });
};

interface Dataset {
  readonly record: number;
  readonly number: number;
  readonly bytes: Uint8Array;
}

// A dataset's value length, and how many bytes give it. Lengths of 32 KB or
// more are "extended": the low bits count the length's own bytes.
const lengthAt = (data: Uint8Array, at: number): Option.Option<readonly [number, number]> => {
  const length = be16(data, at);
  if ((length & 0x8000) === 0) {
    return Option.some([length, 0]);
  }
  const count = length & 0x7fff;
  const bytes = Array.makeBy(count, (index) => data[at + 2 + index] ?? 0);
  return count === 0 || count > 4
    ? Option.none()
    : Option.some([Array.reduce(bytes, 0, (total, byte) => total * 256 + byte), count]);
};

const datasets = (data: Uint8Array): Option.Option<ReadonlyArray<Dataset>> => {
  const found: Array<Dataset> = [];
  return scan(0, (at) => {
    // Resource data may be padded with zeros after the last dataset.
    if (at >= data.length || data.subarray(at).every((byte) => byte === 0)) {
      return Option.some(found);
    }
    const end = Option.filter(
      Option.map(
        Option.filter(lengthAt(data, at + 3), () => data[at] === 0x1c && at + 5 <= data.length),
        ([size, extra]) => at + 5 + extra + size,
      ),
      (stop) => stop <= data.length,
    );
    if (Option.isNone(end)) {
      return Option.none();
    }
    found.push({
      record: data[at + 1] ?? 0,
      number: data[at + 2] ?? 0,
      bytes: data.subarray(at, end.value),
    });
    return end.value;
  });
};

const isLocation = (dataset: Dataset): boolean =>
  dataset.record === 2 && Array.contains(LOCATION_DATASETS, dataset.number);

const rebuild = (resource: Resource, data: Uint8Array): Uint8Array => {
  // Everything up to the size field is unchanged: signature, id and name.
  const head = resource.bytes.subarray(0, resource.bytes.length - even(resource.data.length) - 4);
  return concat([head, toBe32(data.length), data, data.length % 2 === 1 ? [0] : []]);
};

/** Whether an APP13 payload (after its marker and length) is a Photoshop segment. */
export const isPhotoshop = (payload: Uint8Array): boolean => startsWith(payload, PHOTOSHOP_HEADER);

/**
 * A Photoshop segment's payload without IPTC location datasets: the same
 * array when there are none, and `None` when it cannot be read.
 */
export const withoutLocation = (payload: Uint8Array): Option.Option<Uint8Array> =>
  Option.flatMap(resources(payload.subarray(PHOTOSHOP_HEADER.length)), (all) => {
    const iptc = all.filter((resource) => resource.id === IPTC_RESOURCE);
    const parsed = Option.all(iptc.map((resource) => datasets(resource.data)));
    return Option.map(parsed, (lists) => {
      if (!lists.some((list) => list.some(isLocation))) {
        return payload;
      }
      const rebuilt = all
        .filter((resource) => resource.id !== IPTC_DIGEST_RESOURCE)
        .map((resource) =>
          resource.id === IPTC_RESOURCE
            ? rebuild(
                resource,
                concat(
                  Option.getOrElse(datasets(resource.data), () => [])
                    .filter((dataset) => !isLocation(dataset))
                    .map((dataset) => dataset.bytes),
                ),
              )
            : resource.bytes,
        );
      return concat([PHOTOSHOP_HEADER, ...rebuilt]);
    });
  });
