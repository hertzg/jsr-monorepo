/**
 * Media decode stream: the bytes of a live preview (cmd 3) to media records.
 *
 * The decrypted payloads of a preview's messages, joined in order, form one
 * byte stream of records. Each starts with a 4-byte ASCII magic; all numbers
 * are little-endian:
 *
 * ```
 * "1002"  stream info: u32 length (32), u32 width, u32 height, 16 more bytes
 *
 * "00dc"  video keyframe          "01dc"  video delta frame
 *         +4  codec, "H264" or "H265"
 *         +8  u32 data size
 *         +12 u32 extra header size
 *         +16 u32 timestamp, microseconds
 *         +20 u32 unknown
 *         +24 extra header, data, zero padding
 *
 * "05wb"  AAC audio               "01wb"  ADPCM audio
 *         +4  u16 data size, +6 the same again, +8 data, zero padding
 * ```
 *
 * The padding rounds the data size up to a multiple of 8.
 *
 * Seen on a Video Doorbell PoE. `"01wb"` was not seen there; it is read as
 * the same shape as `"05wb"`, which is how neolink reads it.
 *
 * @example Read an audio record that arrives in two chunks
 * ```ts
 * import { assertEquals } from "@std/assert";
 * import { decodeHex } from "@std/encoding/hex";
 * import { createMediaDecodeStream } from "@hertzg/reolink-api/streams/media";
 *
 * const bytes = decodeHex("3035776203000300" + "aabbcc" + "0000000000");
 *
 * const records = await Array.fromAsync(
 *   ReadableStream.from([bytes.subarray(0, 5), bytes.subarray(5)])
 *     .pipeThrough(createMediaDecodeStream()),
 * );
 *
 * assertEquals(records, [
 *   { type: "audio", codec: "aac", data: Uint8Array.of(0xaa, 0xbb, 0xcc) },
 * ]);
 * ```
 *
 * @module
 */

import { concat } from "@std/bytes";

/** A `"1002"` record: what the stream that follows looks like. */
export type MediaInfo = {
  /** Tells the record kinds apart. */
  type: "info";
  /** Picture width in pixels. */
  width: number;
  /** Picture height in pixels. */
  height: number;
  /**
   * The 16 bytes after the height, as sent. neolink reads a frame rate and
   * two date-times here; that was not checked for this package.
   */
  rest: Uint8Array;
};

/** A `"00dc"` or `"01dc"` record: one encoded video frame. */
export type MediaVideo = {
  /** Tells the record kinds apart. */
  type: "video";
  /** The codec of `data`. */
  codec: "H264" | "H265";
  /** `true` for a keyframe (`"00dc"`), `false` for a delta frame (`"01dc"`). */
  keyframe: boolean;
  /** Frame time in microseconds, the low 32 bits of the camera's clock. */
  timestampMicros: number;
  /** Meaning unknown; always `4` on a Video Doorbell PoE. */
  unknown: number;
  /**
   * Bytes between the header and the frame. On the main stream they carry
   * the AI boxes, see `@hertzg/reolink-api/protocol/extra-header`.
   */
  extraHeader: Uint8Array;
  /** The encoded frame, without its padding. */
  data: Uint8Array;
};

/** A `"05wb"` or `"01wb"` record: one chunk of encoded audio. */
export type MediaAudio = {
  /** Tells the record kinds apart. */
  type: "audio";
  /** `aac` for `"05wb"`, `adpcm` for `"01wb"`. */
  codec: "aac" | "adpcm";
  /** The encoded audio, without its padding. */
  data: Uint8Array;
};

/** One record of a live preview's byte stream. */
export type MediaRecord = MediaInfo | MediaVideo | MediaAudio;

/**
 * Creates a TransformStream that frames a preview's bytes into records.
 *
 * Chunks may split or join records at any byte; the stream buffers until a
 * whole record, padding included, is in.
 *
 * The stream errors on a magic it does not know, and when the input ends
 * partway through a record.
 *
 * @returns A TransformStream from bytes to media records.
 *
 * @example Read a stream info record
 * ```ts
 * import { assertEquals } from "@std/assert";
 * import { decodeHex } from "@std/encoding/hex";
 * import { createMediaDecodeStream } from "@hertzg/reolink-api/streams/media";
 *
 * const bytes = decodeHex(
 *   "31303032" + "20000000" + "000a0000" + "80070000" +
 *     "000f7e0b12040a1e7e0b12040a1f0000",
 * );
 *
 * const [info] = await Array.fromAsync(
 *   ReadableStream.from([bytes]).pipeThrough(createMediaDecodeStream()),
 * );
 *
 * assertEquals(info, {
 *   type: "info",
 *   width: 2560,
 *   height: 1920,
 *   rest: decodeHex("000f7e0b12040a1e7e0b12040a1f0000"),
 * });
 * ```
 */
export function createMediaDecodeStream(): TransformStream<
  Uint8Array,
  MediaRecord
> {
  let buffer = new Uint8Array(0);

  return new TransformStream({
    transform(chunk, controller) {
      // concat allocates, so records may keep views into the old buffer.
      buffer = concat([buffer, chunk]);
      for (;;) {
        const read = readRecord(buffer);
        if (read === undefined) {
          break;
        }
        controller.enqueue(read.record);
        buffer = buffer.subarray(read.length);
      }
    },
    flush(controller) {
      if (buffer.length > 0) {
        controller.error(
          new Error(
            `Baichuan media stream ended with ${buffer.length} bytes of an incomplete record`,
          ),
        );
      }
    },
  });
}

/** Reads the record at the start of `buffer`, once all of it has arrived. */
function readRecord(
  buffer: Uint8Array,
): { record: MediaRecord; length: number } | undefined {
  if (buffer.length < 8) {
    return undefined;
  }
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.length);
  const padded = (size: number) => size + (8 - size % 8) % 8;
  const magic = String.fromCharCode(...buffer.subarray(0, 4));

  switch (magic) {
    case "1002": {
      const length = view.getUint32(4, true);
      if (buffer.length < length) {
        return undefined;
      }
      return {
        record: {
          type: "info",
          width: view.getUint32(8, true),
          height: view.getUint32(12, true),
          rest: buffer.subarray(16, length),
        },
        length,
      };
    }
    case "00dc":
    case "01dc": {
      if (buffer.length < 24) {
        return undefined;
      }
      const dataSize = view.getUint32(8, true);
      const dataStart = 24 + view.getUint32(12, true);
      const length = dataStart + padded(dataSize);
      if (buffer.length < length) {
        return undefined;
      }
      return {
        record: {
          type: "video",
          codec: String.fromCharCode(...buffer.subarray(4, 8)) as
            | "H264"
            | "H265",
          keyframe: magic === "00dc",
          timestampMicros: view.getUint32(16, true),
          unknown: view.getUint32(20, true),
          extraHeader: buffer.subarray(24, dataStart),
          data: buffer.subarray(dataStart, dataStart + dataSize),
        },
        length,
      };
    }
    case "05wb":
    case "01wb": {
      const dataSize = view.getUint16(4, true);
      const length = 8 + padded(dataSize);
      if (buffer.length < length) {
        return undefined;
      }
      return {
        record: {
          type: "audio",
          codec: magic === "05wb" ? "aac" : "adpcm",
          data: buffer.subarray(8, 8 + dataSize),
        },
        length,
      };
    }
    default:
      throw new Error(
        `Baichuan media stream has an unknown record magic ${
          JSON.stringify(magic)
        }`,
      );
  }
}
