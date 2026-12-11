/**
 * Encryption orchestration for TP-Link router API
 */

import { md5 } from "@noble/hashes/legacy.js";
import { decodeBase64, encodeBase64 } from "@std/encoding/base64";
import { encodeHex } from "@std/encoding/hex";
import { createCipher } from "./cipher/cipher.ts";

export interface EncryptionOptions {
  modulus: Uint8Array;
  exponent: Uint8Array;
  /**
   * Account the credential hash is bound to. Required: the per-firmware
   * default lives on the dialect's `defaultUsername`, so defaulting it here
   * too would let a caller silently hash against the wrong account.
   */
  username: string;
  password: string;
}

export interface EncryptedPayload {
  data: string;
  sign: string;
}

export interface Encryption {
  key: Uint8Array;
  iv: Uint8Array;
  encrypt: (
    data: Uint8Array,
    sequence: number,
    signature?: Record<string, string>,
  ) => EncryptedPayload;
  decrypt: (data: string) => string;
}

/** Create an encryption instance for TP-Link router communication */
export function createEncryption(options: EncryptionOptions): Encryption {
  const { modulus, exponent, username, password } = options;
  const cipher = createCipher({ modulus, exponent });
  const hash = encodeHex(
    md5(new TextEncoder().encode(`${username}${password}`)),
  );

  return {
    key: cipher.key,
    iv: cipher.iv,
    encrypt: (
      data: Uint8Array,
      sequence: number,
      signature: Record<string, string> = {},
    ): EncryptedPayload => {
      const encryptedData = cipher.aesEncrypt(data);
      const dataBase64 = encodeBase64(encryptedData);

      const signed = new URLSearchParams(signature);
      signed.set("h", hash);
      signed.set("s", String(sequence + dataBase64.length));
      const signString = signed.toString();

      const signBytes = new TextEncoder().encode(signString);
      const encryptedSignature = cipher.rsaEncrypt(signBytes);

      return {
        data: dataBase64,
        sign: encodeHex(encryptedSignature),
      };
    },
    decrypt: (data: string): string => {
      const decrypted = cipher.aesDecrypt(decodeBase64(data));
      return new TextDecoder().decode(decrypted);
    },
  };
}
