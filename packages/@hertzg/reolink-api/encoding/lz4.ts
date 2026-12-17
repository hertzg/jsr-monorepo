/**
 * LZ4 frame decoding, enough to inflate the AI data a camera packs into a
 * video frame's extra header, see `@hertzg/reolink-api/protocol/extra-header`.
 *
 * ```
 * 04 22 4d 18   magic
 * FLG BD        flags; an 8-byte content size and a 4-byte dictionary id
 *               follow when their flag bits are set
 * HC            header checksum, not checked
 * blocks        u32le size (top bit set: stored, not compressed), data,
 *               then a block checksum when its flag bit is set, not checked
 * 00 00 00 00   end mark
 * checksum      content checksum when its flag bit is set, not checked
 * ```
 *
 * Dictionaries are not supported.
 *
 * @example Inflate a frame with one compressed block
 * ```ts
 * import { assertEquals } from "@std/assert";
 * import { decodeHex } from "@std/encoding/hex";
 * import { decodeLz4Frame } from "@hertzg/reolink-api/encoding/lz4";
 *
 * const frame = decodeHex(
 *   "04224d18604082" + "09000000" + "1461010040" + "61616161" + "00000000",
 * );
 *
 * assertEquals(new TextDecoder().decode(decodeLz4Frame(frame)), "aaaaaaaaaaaaa");
 * ```
 *
 * @module
 */

/**
 * Inflates one LZ4 frame.
 *
 * No checksum is verified, and a frame cut short gives undefined output. A
 * match may reach back into an earlier block, so linked blocks work.
 *
 * @param frame The whole frame, from its magic to its end mark or checksum.
 * @returns The inflated bytes.
 * @throws {Error} When the frame does not start with the LZ4 magic.
 *
 * @example Read a stored (uncompressed) block
 * ```ts
 * import { assertEquals } from "@std/assert";
 * import { decodeHex } from "@std/encoding/hex";
 * import { decodeLz4Frame } from "@hertzg/reolink-api/encoding/lz4";
 *
 * const frame = decodeHex(
 *   "04224d18604082" + "03000080" + "010203" + "00000000",
 * );
 *
 * assertEquals(decodeLz4Frame(frame), Uint8Array.of(1, 2, 3));
 * ```
 */
export function decodeLz4Frame(frame: Uint8Array): Uint8Array {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  if (view.getUint32(0, true) !== 0x184d2204) {
    throw new Error("LZ4 frame does not start with the magic 04 22 4d 18");
  }
  const flags = frame[4];
  const hasContentSize = (flags & 0x08) !== 0;
  const hasDictionaryId = (flags & 0x01) !== 0;
  const hasBlockChecksum = (flags & 0x10) !== 0;

  let output = new Uint8Array(frame.length * 4);
  let length = 0;
  const reserve = (extra: number) => {
    if (length + extra <= output.length) {
      return;
    }
    const grown = new Uint8Array(Math.max(output.length * 2, length + extra));
    grown.set(output.subarray(0, length));
    output = grown;
  };

  let offset = 7 + (hasContentSize ? 8 : 0) + (hasDictionaryId ? 4 : 0);
  for (;;) {
    const word = view.getUint32(offset, true);
    offset += 4;
    if (word === 0) {
      break;
    }
    const size = word & 0x7fffffff;
    const block = frame.subarray(offset, offset + size);
    offset += size + (hasBlockChecksum ? 4 : 0);

    if (word !== size) {
      reserve(size);
      output.set(block, length);
      length += size;
      continue;
    }

    let at = 0;
    const readLength = (nibble: number) => {
      let total = nibble;
      if (nibble === 15) {
        let byte: number;
        do {
          byte = block[at++];
          total += byte;
        } while (byte === 255);
      }
      return total;
    };
    while (at < block.length) {
      const token = block[at++];
      const literals = readLength(token >> 4);
      reserve(literals);
      output.set(block.subarray(at, at + literals), length);
      length += literals;
      at += literals;
      // The last sequence of a block is literals only.
      if (at >= block.length) {
        break;
      }
      const distance = block[at] | (block[at + 1] << 8);
      at += 2;
      const match = readLength(token & 15) + 4;
      reserve(match);
      // Byte by byte: a match may overlap the bytes it is writing.
      for (let i = 0; i < match; i++, length++) {
        output[length] = output[length - distance];
      }
    }
  }
  return output.subarray(0, length);
}
