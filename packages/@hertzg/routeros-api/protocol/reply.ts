/**
 * MikroTik API reply parser
 *
 * Parses reply sentences into structured data.
 */

/**
 * Done reply (!done)
 *
 * Indicates successful completion of a command. May contain optional
 * attributes with additional information.
 */
export type DoneReply = {
  /** Reply type discriminator */
  type: "done";
  /** Optional attributes returned with the done reply */
  attributes?: Record<string, string>;
};

/**
 * Data reply (!re)
 *
 * Contains data returned by a command (e.g., list of interfaces).
 * Multiple data replies may be sent before a done reply.
 */
export type DataReply = {
  /** Reply type discriminator */
  type: "re";
  /** Attributes containing the reply data */
  attributes: Record<string, string>;
};

/**
 * Empty reply (!empty)
 *
 * Sent by RouterOS 7.18 and later when a command has no data to reply with,
 * for example a print on an empty menu. A done reply follows it.
 */
export type EmptyReply = {
  /** Reply type discriminator */
  type: "empty";
  /** Attributes sent with the empty reply, such as `.tag` */
  attributes: Record<string, string>;
};

/**
 * Trap reply (!trap)
 *
 * Indicates a non-fatal error occurred during command execution.
 * The command may continue or be terminated depending on the error.
 */
export type TrapReply = {
  /** Reply type discriminator */
  type: "trap";
  /** Human-readable error message */
  message: string;
  /** Optional numeric error category */
  category?: number;
  /** Optional additional attributes */
  attributes?: Record<string, string>;
};

/**
 * Fatal reply (!fatal)
 *
 * Indicates a fatal error that terminates the connection.
 * The client should close the connection after receiving this.
 */
export type FatalReply = {
  /** Reply type discriminator */
  type: "fatal";
  /** Human-readable error message */
  message: string;
};

/**
 * Unknown reply (any other word that starts with `!`)
 *
 * A reply word this parser does not know, such as a reply type added in a
 * newer RouterOS. Nothing is known about what it means: it may report an
 * error.
 */
export type UnknownReply = {
  /** Reply type discriminator */
  type: "unknown";
  /** The reply word as the router sent it, such as `!future` */
  word: string;
  /** Attributes sent with the reply, such as `.tag` */
  attributes: Record<string, string>;
};

/**
 * Union of all possible reply types
 *
 * Use type guards (isDone, isData, isEmpty, isTrap, isFatal, isUnknown) to
 * narrow the type.
 */
export type Reply =
  | DoneReply
  | DataReply
  | EmptyReply
  | TrapReply
  | FatalReply
  | UnknownReply;

/**
 * Parses a reply sentence into a structured Reply object
 *
 * Converts an array of words from a sentence into a typed Reply object.
 * The first word determines the reply type (!done, !re, !empty, !trap,
 * !fatal). Any other first word that starts with `!` parses into an
 * UnknownReply. A first word without the `!`, or a bare `!`, is not a reply
 * and throws.
 *
 * @param words - Array of words from the decoded sentence
 * @returns Parsed reply object with appropriate type
 *
 * @example Parse a done reply
 * ```ts
 * import { assertEquals } from "@std/assert";
 * import { parseReply, isDone } from "@hertzg/routeros-api/protocol/reply";
 *
 * const reply = parseReply(["!done"]);
 * assertEquals(reply.type, "done");
 * if (isDone(reply)) {
 *   assertEquals(reply.attributes, undefined);
 * }
 * ```
 *
 * @example Parse a data reply
 * ```ts
 * import { assertEquals } from "@std/assert";
 * import { parseReply, isData } from "@hertzg/routeros-api/protocol/reply";
 *
 * const reply = parseReply(["!re", "=name=ether1", "=type=ether"]);
 * assertEquals(reply.type, "re");
 * if (isData(reply)) {
 *   assertEquals(reply.attributes.name, "ether1");
 *   assertEquals(reply.attributes.type, "ether");
 * }
 * ```
 *
 * @example Parse an empty reply
 * ```ts
 * import { assertEquals } from "@std/assert";
 * import { parseReply } from "@hertzg/routeros-api/protocol/reply";
 *
 * const reply = parseReply(["!empty", ".tag=abc123"]);
 * assertEquals(reply, { type: "empty", attributes: { ".tag": "abc123" } });
 * ```
 *
 * @example Parse a trap (error) reply
 * ```ts
 * import { assertEquals } from "@std/assert";
 * import { parseReply, isTrap } from "@hertzg/routeros-api/protocol/reply";
 *
 * const reply = parseReply(["!trap", "=message=no such item"]);
 * assertEquals(reply.type, "trap");
 * if (isTrap(reply)) {
 *   assertEquals(reply.message, "no such item");
 * }
 * ```
 *
 * @example Parse a reply word this parser does not know
 * ```ts
 * import { assertEquals } from "@std/assert";
 * import { parseReply } from "@hertzg/routeros-api/protocol/reply";
 *
 * const reply = parseReply(["!future", "=detail=new", ".tag=abc123"]);
 * assertEquals(reply, {
 *   type: "unknown",
 *   word: "!future",
 *   attributes: { detail: "new", ".tag": "abc123" },
 * });
 * ```
 *
 * @example A sentence that is not a reply throws
 * ```ts
 * import { assertThrows } from "@std/assert";
 * import { parseReply } from "@hertzg/routeros-api/protocol/reply";
 *
 * assertThrows(
 *   () => parseReply(["/login", "=name=admin"]),
 *   Error,
 *   "Not a reply word: /login",
 * );
 * ```
 */
export function parseReply(words: string[]): Reply {
  if (words.length === 0) {
    throw new Error("Cannot parse empty reply");
  }

  const replyType = words[0];

  // Parse attributes from words (=key=value and .key=value formats)
  const attributes: Record<string, string> = {};
  for (let i = 1; i < words.length; i++) {
    const word = words[i];
    // Handle both regular attributes (=key=value) and API attributes (.key=value)
    if (word.startsWith("=") || word.startsWith(".")) {
      const equalsIndex = word.indexOf("=", 1);
      if (equalsIndex > 0) {
        const key = word.substring(word.startsWith(".") ? 0 : 1, equalsIndex);
        const value = word.substring(equalsIndex + 1);
        attributes[key] = value;
      }
    }
  }

  switch (replyType) {
    case "!done":
      return Object.keys(attributes).length > 0
        ? { type: "done", attributes }
        : { type: "done" };

    case "!re":
      return { type: "re", attributes };

    case "!empty":
      return { type: "empty", attributes };

    case "!trap": {
      const message = attributes["message"] ?? "Unknown error";
      const category = attributes["category"]
        ? parseInt(attributes["category"], 10)
        : undefined;

      // Remove message and category from attributes
      const { message: _, category: __, ...restAttributes } = attributes;

      return Object.keys(restAttributes).length > 0
        ? { type: "trap", message, category, attributes: restAttributes }
        : { type: "trap", message, category };
    }

    case "!fatal": {
      const message = attributes["message"] ?? "Fatal error";
      return { type: "fatal", message };
    }
  }

  if (replyType.length > 1 && replyType.startsWith("!")) {
    return { type: "unknown", word: replyType, attributes };
  }

  throw new Error(`Not a reply word: ${replyType}`);
}

/**
 * Checks if a reply is a done reply
 *
 * Type guard function that narrows the Reply type to DoneReply.
 *
 * @param reply - The reply to check
 * @returns True if the reply is a DoneReply
 *
 * @example Use type guard to narrow reply type
 * ```ts
 * import { assertEquals } from "@std/assert";
 * import { parseReply, isDone } from "@hertzg/routeros-api/protocol/reply";
 *
 * const reply = parseReply(["!done", ".tag=abc123"]);
 * if (isDone(reply)) {
 *   // TypeScript knows reply is DoneReply here
 *   assertEquals(reply.attributes?.[".tag"], "abc123");
 * }
 * ```
 */
export function isDone(reply: Reply): reply is DoneReply {
  return reply.type === "done";
}

/**
 * Checks if a reply is a data reply
 *
 * Type guard function that narrows the Reply type to DataReply.
 *
 * @param reply - The reply to check
 * @returns True if the reply is a DataReply
 *
 * @example Use type guard to access data attributes
 * ```ts
 * import { assertEquals } from "@std/assert";
 * import { parseReply, isData } from "@hertzg/routeros-api/protocol/reply";
 *
 * const reply = parseReply(["!re", "=name=ether1"]);
 * if (isData(reply)) {
 *   // TypeScript knows reply.attributes is defined here
 *   assertEquals(reply.attributes.name, "ether1");
 * }
 * ```
 */
export function isData(reply: Reply): reply is DataReply {
  return reply.type === "re";
}

/**
 * Checks if a reply is an empty reply
 *
 * Type guard function that narrows the Reply type to EmptyReply.
 *
 * @param reply - The reply to check
 * @returns True if the reply is an EmptyReply
 *
 * @example Recognize a command that returned no data
 * ```ts
 * import { assertEquals } from "@std/assert";
 * import { parseReply, isEmpty } from "@hertzg/routeros-api/protocol/reply";
 *
 * assertEquals(isEmpty(parseReply(["!empty"])), true);
 * assertEquals(isEmpty(parseReply(["!re", "=name=ether1"])), false);
 * ```
 */
export function isEmpty(reply: Reply): reply is EmptyReply {
  return reply.type === "empty";
}

/**
 * Checks if a reply is a trap (error) reply
 *
 * Type guard function that narrows the Reply type to TrapReply.
 *
 * @param reply - The reply to check
 * @returns True if the reply is a TrapReply
 *
 * @example Handle trap errors
 * ```ts
 * import { assertEquals } from "@std/assert";
 * import { parseReply, isTrap } from "@hertzg/routeros-api/protocol/reply";
 *
 * const reply = parseReply(["!trap", "=message=no such item"]);
 * if (isTrap(reply)) {
 *   // TypeScript knows reply has message property here
 *   assertEquals(reply.message, "no such item");
 * }
 * ```
 */
export function isTrap(reply: Reply): reply is TrapReply {
  return reply.type === "trap";
}

/**
 * Checks if a reply is a fatal reply
 *
 * Type guard function that narrows the Reply type to FatalReply.
 *
 * @param reply - The reply to check
 * @returns True if the reply is a FatalReply
 *
 * @example Handle fatal errors
 * ```ts
 * import { assertEquals } from "@std/assert";
 * import { parseReply, isFatal } from "@hertzg/routeros-api/protocol/reply";
 *
 * const reply = parseReply(["!fatal", "=message=connection terminated"]);
 * if (isFatal(reply)) {
 *   // TypeScript knows reply has message property here
 *   assertEquals(reply.message, "connection terminated");
 * }
 * ```
 */
export function isFatal(reply: Reply): reply is FatalReply {
  return reply.type === "fatal";
}

/**
 * Checks if a reply is an unknown reply
 *
 * Type guard function that narrows the Reply type to UnknownReply.
 *
 * @param reply - The reply to check
 * @returns True if the reply is an UnknownReply
 *
 * @example Recognize a reply word this parser does not know
 * ```ts
 * import { assertEquals } from "@std/assert";
 * import { parseReply, isUnknown } from "@hertzg/routeros-api/protocol/reply";
 *
 * assertEquals(isUnknown(parseReply(["!future", ".tag=abc123"])), true);
 * assertEquals(isUnknown(parseReply(["!re", "=name=ether1"])), false);
 * ```
 */
export function isUnknown(reply: Reply): reply is UnknownReply {
  return reply.type === "unknown";
}
