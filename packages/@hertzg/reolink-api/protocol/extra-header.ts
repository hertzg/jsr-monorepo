/**
 * The extra header of a live video frame: the AI object boxes the Reolink
 * app draws over the picture.
 *
 * Seen on a Video Doorbell PoE, on the main stream only. Its sub stream sends
 * an 8-byte extra header on keyframes and none on delta frames, with no
 * boxes. Whether other models send the same header is unknown.
 *
 * A keyframe's extra header starts with 8 bytes a delta frame does not have.
 * Then comes one TLV (`u8 tag, u16le length, value`), then zero padding:
 *
 * ```
 * u32 Unix time, seconds  + 4 unknown bytes      keyframes only
 * tag 0xff
 *  ├─ tag 1
 *  │   └─ tag 1   u64 frame time, microseconds
 *  └─ tag 2
 *      ├─ tag 1   "lz4 "
 *      └─ tag 2   an LZ4 frame
 * ```
 *
 * The LZ4 frame inflates to more TLVs:
 *
 * ```
 * tag 1, tag 2, tag 3     three groups with the same boxes
 *  └─ one entry per object class; tags seen, in order: 1, 4, 2, 3, 3, 5
 *      ├─ tag 1   u64 inference time, microseconds
 *      ├─ tag 5   u64 counter, one up per inference
 *      ├─ tag 3   u16 grid width, u16 grid height (544, 416)
 *      ├─ tag 4   one per detected object:
 *      │           u16 x1, u16 y1, u16 x2, u16 y2, u16 unknown, 0-4 more bytes
 *      └─ tag 7   1 byte, seen in group 3 under class tag 5
 * tag 4                   8 bytes under tag 0xfc
 * ```
 *
 * What is known: class tag 2 is a vehicle, and box corners are in the grid
 * of tag 3. To place a box on a picture, scale x by `pictureWidth /
 * gridWidth` and y by `pictureHeight / gridHeight`, each on its own, because
 * the grid is not exactly the picture's shape.
 *
 * What is not known: which class tags are person, animal, face and package;
 * why there are three groups; the fifth number of a box (`97` was seen,
 * maybe a score) and the bytes after it (maybe a track id); tag 7; tag 4 of
 * the inflated data; the 4 bytes after a keyframe's Unix time.
 *
 * The AI runs at half the frame rate. On the frames in between, every class
 * entry is empty and {@link AiClass.result} is `undefined`. That means "no
 * new result", not "no objects": keep showing the last boxes. Boxes arrive
 * even when the alarm push (cmd 33) reports no AI event.
 *
 * @example Read the boxes of a main stream delta frame
 * ```ts
 * import { assertEquals } from "@std/assert";
 * import { decodeHex } from "@std/encoding/hex";
 * import {
 *   AI_CLASS_TAG,
 *   parseExtraHeader,
 * } from "@hertzg/reolink-api/protocol/extra-header";
 *
 * const extraHeader = decodeHex(
 *   "ffbd00010b000108009251d5be0400000002ac000104006c7a342002a2000422" +
 *     "4d186440a78f000000f00901cd00011d000108004e8ed4be04000000050800b0" +
 *     "1b030001008f0304002002a0010420000c2f022a40000cdf0a005800bd003201" +
 *     "6a016100034d000c0f20000d1f0540000c2f02d1d0002f1f2ed0000c170ed000" +
 *     "3f010000d4004e2f03d4d4002f1f2dd4000c1a0dd4000f87010d0f20000d2f05" +
 *     "2170000bf00307010000040b00fc08000105e8030700b108000000009f69b0bf",
 * );
 *
 * const header = parseExtraHeader({ keyframe: false, extraHeader });
 * const vehicle = header?.groups[0].classes.find((entry) =>
 *   entry.tag === AI_CLASS_TAG.VEHICLE
 * );
 *
 * assertEquals(header?.frameTimeMicros, 0x04bed55192);
 * assertEquals(vehicle?.result?.gridWidth, 544);
 * assertEquals(vehicle?.result?.gridHeight, 416);
 * assertEquals(vehicle?.result?.boxes, [
 *   { x1: 88, y1: 189, x2: 306, y2: 362, unknown: 97, rest: new Uint8Array(0) },
 * ]);
 * ```
 *
 * @module
 */

import { decodeLz4Frame } from "../encoding/lz4.ts";

/**
 * The object class tags whose meaning is proven. The camera's other detect
 * types (people, dog_cat, face, package) are not mapped to tags yet.
 *
 * @example Check what a class entry is
 * ```ts
 * import { assertEquals } from "@std/assert";
 * import { AI_CLASS_TAG } from "@hertzg/reolink-api/protocol/extra-header";
 *
 * assertEquals(AI_CLASS_TAG.VEHICLE, 2);
 * ```
 */
export const AI_CLASS_TAG = {
  /** A vehicle. */
  VEHICLE: 2,
} as const;

/** One detected object. */
export type AiBox = {
  /** Left edge, in grid units. */
  x1: number;
  /** Top edge, in grid units. */
  y1: number;
  /** Right edge, in grid units. */
  x2: number;
  /** Bottom edge, in grid units. */
  y2: number;
  /** Meaning unknown; `97` was seen, maybe a score. */
  unknown: number;
  /**
   * Bytes after the five numbers, meaning unknown, maybe a track id. None in
   * group 1, `01 00 00 00` in group 2 and `01 00 00` in group 3 were seen.
   */
  rest: Uint8Array;
};

/** What one inference found for one object class. */
export type AiResult = {
  /**
   * When the inference ran, in microseconds on the camera's clock. It is the
   * frame time of the frame before the one that carries the result.
   */
  inferenceTimeMicros: number;
  /** Goes up by one per inference. */
  counter: number;
  /** Width of the grid the box corners are in. */
  gridWidth: number;
  /** Height of the grid the box corners are in. */
  gridHeight: number;
  /** The detected objects; empty when the class sees nothing. */
  boxes: AiBox[];
  /** The value of tag 7 when present, meaning unknown. */
  tag7?: Uint8Array;
};

/** One object class entry of a group. */
export type AiClass = {
  /**
   * The raw class tag, see {@link AI_CLASS_TAG}. One group can hold the same
   * tag twice.
   */
  tag: number;
  /**
   * The inference result. `undefined` on the frames between two inferences:
   * no new result, the previous one still stands.
   */
  result?: AiResult;
};

/** One of the three groups that repeat the same boxes. */
export type AiGroup = {
  /** The raw group tag: 1, 2 or 3. What sets the groups apart is unknown. */
  tag: number;
  /** The class entries, in the order sent. */
  classes: AiClass[];
};

/** A decoded extra header, from {@link parseExtraHeader}. */
export type ExtraHeader = {
  /** Keyframes only: the camera's Unix time in seconds. */
  keyframeUnixSeconds?: number;
  /** Keyframes only: the 4 bytes after the Unix time, meaning unknown. */
  keyframeUnknown?: Uint8Array;
  /** The frame's time in microseconds on the camera's clock. */
  frameTimeMicros: number;
  /** The groups, in the order sent. */
  groups: AiGroup[];
  /**
   * Top-level entries of the inflated data that are not groups, as sent.
   * Tag 4 holding `fc 08 00` and 8 more bytes was seen; meaning unknown.
   */
  others: { tag: number; value: Uint8Array }[];
};

/**
 * Decodes a video frame's extra header into its frame time and AI boxes.
 *
 * It takes a video record of `@hertzg/reolink-api/streams/media` as is. The
 * keyframe flag matters: only keyframes carry the 8 leading bytes.
 *
 * The 64-bit times and the counter are returned as numbers, exact up to
 * `Number.MAX_SAFE_INTEGER`.
 *
 * @param video The frame's keyframe flag and extra header bytes.
 * @returns The decoded header, or `undefined` when the extra header carries
 *   no AI data, as on the sub stream.
 * @throws {Error} When the AI data is compressed with anything but LZ4.
 *
 * @example The sub stream's short header carries nothing
 * ```ts
 * import { assertEquals } from "@std/assert";
 * import { decodeHex } from "@std/encoding/hex";
 * import { parseExtraHeader } from "@hertzg/reolink-api/protocol/extra-header";
 *
 * assertEquals(
 *   parseExtraHeader({
 *     keyframe: true,
 *     extraHeader: decodeHex("7e3f1c6b00000000"),
 *   }),
 *   undefined,
 * );
 * assertEquals(
 *   parseExtraHeader({ keyframe: false, extraHeader: new Uint8Array(0) }),
 *   undefined,
 * );
 * ```
 */
export function parseExtraHeader(
  video: { keyframe: boolean; extraHeader: Uint8Array },
): ExtraHeader | undefined {
  const { keyframe, extraHeader } = video;
  const prefixLength = keyframe ? 8 : 0;
  const [root] = readTlvs(extraHeader.subarray(prefixLength));
  if (root?.tag !== 0xff) {
    return undefined;
  }

  const sections = readTlvs(root.value);
  const time = findTlv(readTlvs(findTlv(sections, 1).value), 1);
  const packed = readTlvs(findTlv(sections, 2).value);
  const compression = String.fromCharCode(...findTlv(packed, 1).value);
  if (compression !== "lz4 ") {
    throw new Error(
      `Baichuan extra header is compressed with ${
        JSON.stringify(compression)
      }, not "lz4 "`,
    );
  }
  const entries = readTlvs(decodeLz4Frame(findTlv(packed, 2).value));
  const isGroup = (entry: Tlv) => entry.tag >= 1 && entry.tag <= 3;

  return {
    ...(keyframe
      ? {
        keyframeUnixSeconds: viewOf(extraHeader).getUint32(0, true),
        keyframeUnknown: extraHeader.subarray(4, 8),
      }
      : {}),
    frameTimeMicros: readU64(time.value),
    groups: entries.filter(isGroup).map((group) => ({
      tag: group.tag,
      classes: readTlvs(group.value).map(parseClass),
    })),
    others: entries.filter((entry) => !isGroup(entry)),
  };
}

function parseClass(entry: Tlv): AiClass {
  const fields = readTlvs(entry.value);
  const time = fields.find((field) => field.tag === 1);
  if (time === undefined) {
    return { tag: entry.tag };
  }
  const grid = viewOf(findTlv(fields, 3).value);
  const tag7 = fields.find((field) => field.tag === 7);
  return {
    tag: entry.tag,
    result: {
      inferenceTimeMicros: readU64(time.value),
      counter: readU64(findTlv(fields, 5).value),
      gridWidth: grid.getUint16(0, true),
      gridHeight: grid.getUint16(2, true),
      boxes: fields.filter((field) => field.tag === 4).map(({ value }) => {
        const box = viewOf(value);
        return {
          x1: box.getUint16(0, true),
          y1: box.getUint16(2, true),
          x2: box.getUint16(4, true),
          y2: box.getUint16(6, true),
          unknown: box.getUint16(8, true),
          rest: value.subarray(10),
        };
      }),
      ...(tag7 === undefined ? {} : { tag7: tag7.value }),
    },
  };
}

/** A `u8 tag, u16le length, value` entry. */
type Tlv = { tag: number; value: Uint8Array };

function readTlvs(bytes: Uint8Array): Tlv[] {
  const entries: Tlv[] = [];
  let offset = 0;
  while (offset + 3 <= bytes.length) {
    const end = offset + 3 + (bytes[offset + 1] | (bytes[offset + 2] << 8));
    entries.push({
      tag: bytes[offset],
      value: bytes.subarray(offset + 3, end),
    });
    offset = end;
  }
  return entries;
}

function findTlv(entries: Tlv[], tag: number): Tlv {
  return entries.find((entry) => entry.tag === tag)!;
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function readU64(bytes: Uint8Array): number {
  return Number(viewOf(bytes).getBigUint64(0, true));
}
