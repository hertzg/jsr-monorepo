/**
 * Reolink camera client over Baichuan, Reolink's own TCP protocol (port 9000).
 *
 * Logs in, streams the camera's push events (doorbell presses, motion,
 * tamper and AI detections), and controls the camera: siren, privacy mode,
 * snapshots, PTZ and the live stream with its AI object boxes. Battery
 * cameras and doorbells without an HTTP API speak only this protocol. The
 * client is environment-agnostic: the caller opens the socket and passes in
 * its streams, and reconnects by building a new client on a new socket.
 *
 * ```
 * TCP :9000 ─> nonce (cmd 1) ─> login (cmd 1) ─> AES session key
 *           ─> subscribe (cmd 31) ─> cmd 33 pushes ─> AlarmEvent stream
 *           ─> siren (263), privacy mode (574/575), snapshot (109),
 *              PTZ (18, 19, 190)
 *           ─> preview (cmd 3) ─> media records ─> parseExtraHeader ─> AI boxes
 *           ─> any of the firmware's 225 commands: client.call(COMMANDS.X)
 *           ─> every push, typed by PUSHES: client.pushes()
 * ```
 *
 * Every layer is its own entry point: `encoding/header`, `encoding/cipher`,
 * `encoding/lz4`, `protocol/message`, `protocol/login`, `protocol/event`,
 * `protocol/siren`, `protocol/privacy`, `protocol/snapshot`, `protocol/ptz`,
 * `protocol/extra-header`, `protocol/xml`, `protocol/command`,
 * `protocol/params`, `protocol/commands`, `streams/encode`, `streams/decode`,
 * `streams/media` and `client`.
 *
 * The live stream and its AI boxes were seen on a Video Doorbell PoE only;
 * `protocol/extra-header` lists what is still unknown.
 *
 * @example Stream doorbell and motion events
 * ```ts ignore
 * import { connect } from "node:net";
 * import { Duplex } from "node:stream";
 * import { createClient } from "@hertzg/reolink-api";
 *
 * const conn = connect({ host: "192.168.1.10", port: 9000 });
 * const client = createClient(Duplex.toWeb(conn));
 *
 * await client.login({ username: "admin", password: "secret" });
 * const events = await client.subscribe();
 *
 * for await (const event of events) {
 *   // { channel: 0, motion: true, visitor: false, tamper: false, ai: ["people"] }
 *   console.log(event);
 * }
 *
 * await client.close();
 * conn.destroy();
 * ```
 *
 * @example Read a setting with any command
 * ```ts ignore
 * import { connect } from "node:net";
 * import { Duplex } from "node:stream";
 * import { COMMANDS, createClient } from "@hertzg/reolink-api";
 *
 * const conn = connect({ host: "192.168.1.10", port: 9000 });
 * const client = createClient(Duplex.toWeb(conn));
 *
 * await client.login({ username: "admin", password: "secret" });
 * const { body } = await client.call(COMMANDS.GET_NTPCFG_V20);
 * console.log(body.Ntp);
 *
 * await client.close();
 * conn.destroy();
 * ```
 *
 * @example Take a snapshot and sound the siren
 * ```ts ignore
 * import { writeFile } from "node:fs/promises";
 * import { connect } from "node:net";
 * import { Duplex } from "node:stream";
 * import { createClient } from "@hertzg/reolink-api";
 *
 * const conn = connect({ host: "192.168.1.10", port: 9000 });
 * const client = createClient(Duplex.toWeb(conn));
 *
 * await client.login({ username: "admin", password: "secret" });
 * await writeFile("front-door.jpg", await client.snapshot());
 * await client.playSiren({ times: 2 });
 *
 * await client.close();
 * conn.destroy();
 * ```
 *
 * @example Read the AI boxes of the live stream
 * ```ts ignore
 * import { connect } from "node:net";
 * import { Duplex } from "node:stream";
 * import { createClient, parseExtraHeader } from "@hertzg/reolink-api";
 *
 * const conn = connect({ host: "192.168.1.10", port: 9000 });
 * const client = createClient(Duplex.toWeb(conn));
 *
 * await client.login({ username: "admin", password: "secret" });
 * const records = await client.preview({ stream: "main" });
 *
 * for await (const record of records) {
 *   if (record.type !== "video") {
 *     continue;
 *   }
 *   for (const entry of parseExtraHeader(record)?.groups[0].classes ?? []) {
 *     // entry.result is undefined between two inferences: keep the last boxes
 *     console.log(entry.tag, entry.result?.boxes);
 *   }
 * }
 *
 * await client.close();
 * conn.destroy();
 * ```
 *
 * @module
 */

export { createClient } from "./client.ts";
export type {
  CallOptions,
  CallReply,
  ChannelOptions,
  Client,
  ClientOptions,
  LoginOptions,
  Push,
  SubscribeOptions,
} from "./client.ts";
export { COMMANDS, PUSHES } from "./protocol/commands.ts";
export type { Commands, Pushes } from "./protocol/commands.ts";
export type { Command, CommandBody } from "./protocol/command.ts";
export type { AlarmEvent } from "./protocol/event.ts";
export { AI_CLASS_TAG, parseExtraHeader } from "./protocol/extra-header.ts";
export type {
  AiBox,
  AiClass,
  AiGroup,
  AiResult,
  ExtraHeader,
} from "./protocol/extra-header.ts";
export { PTZ_COMMAND } from "./protocol/ptz.ts";
export type { PtzCommand, PtzPosition, PtzPreset } from "./protocol/ptz.ts";
export type {
  MediaAudio,
  MediaInfo,
  MediaRecord,
  MediaVideo,
} from "./streams/media.ts";
