import { test } from "node:test";
import { assertEquals, assertRejects } from "@std/assert";
import { createClient } from "./client.ts";
import { encodeSentence } from "./encoding/sentence.ts";

test("createClient - send resolves with no rows when the router answers !empty", async (t) => {
  const inboxTag = "inbox-print-0000-0000-0001";
  t.mock.method(crypto, "randomUUID", () => inboxTag);
  const fromRouter = new TransformStream<Uint8Array, Uint8Array>();
  const router = fromRouter.writable.getWriter();
  const client = createClient({
    readable: fromRouter.readable,
    writable: new WritableStream(),
  });

  const inbox = client.send({ command: "/tool/sms/inbox/print" });
  router.write(encodeSentence(["!empty", `.tag=${inboxTag}`]));
  router.write(encodeSentence(["!done", `.tag=${inboxTag}`]));

  assertEquals(await inbox, []);
});

test("createClient - an unknown reply word fails only the send it belongs to", async (t) => {
  const interfacesTag = "interfaces-print-0000-0000-0001";
  const addressesTag = "addresses-print-0000-0000-0002";
  const tags = [interfacesTag, addressesTag].values();
  t.mock.method(crypto, "randomUUID", () => tags.next().value);
  const fromRouter = new TransformStream<Uint8Array, Uint8Array>();
  const router = fromRouter.writable.getWriter();
  const client = createClient({
    readable: fromRouter.readable,
    writable: new WritableStream(),
  });

  const interfaces = client.send({ command: "/interface/print" });
  const addresses = client.send({ command: "/ip/address/print" });
  router.write(encodeSentence(["!future", `.tag=${interfacesTag}`]));
  router.write(
    encodeSentence(["!re", "=address=10.0.0.1/24", `.tag=${addressesTag}`]),
  );
  router.write(encodeSentence(["!done", `.tag=${addressesTag}`]));
  router.write(encodeSentence(["!done", `.tag=${interfacesTag}`]));

  await assertRejects(() => interfaces, Error, "Unsupported reply: !future");
  assertEquals(await addresses, [
    {
      type: "re",
      attributes: { address: "10.0.0.1/24", ".tag": addressesTag },
    },
  ]);
});

test("createClient - a send still resolves after a failed send gets another unknown reply word", async (t) => {
  const interfacesTag = "interfaces-print-0000-0000-0001";
  const identityTag = "identity-print-0000-0000-0002";
  const tags = [interfacesTag, identityTag].values();
  t.mock.method(crypto, "randomUUID", () => tags.next().value);
  const fromRouter = new TransformStream<Uint8Array, Uint8Array>();
  const router = fromRouter.writable.getWriter();
  const client = createClient({
    readable: fromRouter.readable,
    writable: new WritableStream(),
  });

  const interfaces = client.send({ command: "/interface/print" });
  router.write(encodeSentence(["!future", `.tag=${interfacesTag}`]));
  await assertRejects(() => interfaces, Error, "Unsupported reply: !future");

  router.write(encodeSentence(["!future", `.tag=${interfacesTag}`]));
  const identity = client.send({ command: "/system/identity/print" });
  router.write(encodeSentence(["!re", "=name=router", `.tag=${identityTag}`]));
  router.write(encodeSentence(["!done", `.tag=${identityTag}`]));

  assertEquals(await identity, [
    { type: "re", attributes: { name: "router", ".tag": identityTag } },
  ]);
});

test("createClient - a connection reset fails the pending send and nothing else", async () => {
  const connectionReset = new Error("read ECONNRESET");
  const fromRouter = new TransformStream<Uint8Array, Uint8Array>();
  const router = fromRouter.writable.getWriter();
  const client = createClient({
    readable: fromRouter.readable,
    writable: new WritableStream({
      write: () => {
        throw connectionReset;
      },
    }),
  });

  const interfaces = client.send({ command: "/interface/print" });
  router.abort(connectionReset);

  await assertRejects(() => interfaces, Error, "read ECONNRESET");
});

test("createClient - a send stuck behind a full socket fails when the connection resets", async () => {
  const fromRouter = new TransformStream<Uint8Array, Uint8Array>();
  const router = fromRouter.writable.getWriter();
  const fullSocket = new WritableStream<Uint8Array>({}, { highWaterMark: 0 });
  const client = createClient({
    readable: fromRouter.readable,
    writable: fullSocket,
  });

  const interfaces = client.send({ command: "/interface/print" });
  router.abort(new Error("read ECONNRESET"));

  await assertRejects(() => interfaces, Error, "read ECONNRESET");
});

test("createClient - quit resolves when closing the socket fails with a reset", async () => {
  const fromRouter = new TransformStream<Uint8Array, Uint8Array>();
  const router = fromRouter.writable.getWriter();
  const client = createClient({
    readable: fromRouter.readable,
    writable: new WritableStream({
      close: () => {
        throw new Error("read ECONNRESET");
      },
    }),
  });

  const quitting = client.quit();
  router.close();

  await quitting;
});

test("createClient - when the router closes the connection, the pending send and later sends fail", async () => {
  const fromRouter = new TransformStream<Uint8Array, Uint8Array>();
  const router = fromRouter.writable.getWriter();
  const client = createClient({
    readable: fromRouter.readable,
    writable: new WritableStream(),
  });

  const interfaces = client.send({ command: "/interface/print" });
  router.close();
  await assertRejects(() => interfaces, Error, "Connection closed");

  await assertRejects(
    () => client.send({ command: "/ip/address/print" }),
    Error,
    "Connection closed",
  );
});

test("createClient - an untagged !fatal fails every pending send with its message", async () => {
  const fromRouter = new TransformStream<Uint8Array, Uint8Array>();
  const router = fromRouter.writable.getWriter();
  const client = createClient({
    readable: fromRouter.readable,
    writable: new WritableStream(),
  });

  const interfaces = client.send({ command: "/interface/print" });
  const addresses = client.send({ command: "/ip/address/print" });
  router.write(
    encodeSentence(["!fatal", "=message=session terminated on request"]),
  );

  await assertRejects(
    () => interfaces,
    Error,
    "session terminated on request",
  );
  await assertRejects(
    () => addresses,
    Error,
    "session terminated on request",
  );
});

test("createClient - quit resolves when the router answers /quit with !fatal and closes", async () => {
  const fromRouter = new TransformStream<Uint8Array, Uint8Array>();
  const router = fromRouter.writable.getWriter();
  const client = createClient({
    readable: fromRouter.readable,
    writable: new WritableStream(),
  });

  const quitting = client.quit();
  router.write(
    encodeSentence(["!fatal", "=message=session terminated on request"]),
  );
  router.close();

  await quitting;
});

test("createClient - when the write side fails, the send and later sends fail", async () => {
  const client = createClient({
    readable: new ReadableStream(),
    writable: new WritableStream({
      write: () => {
        throw new Error("write EPIPE");
      },
    }),
  });

  await assertRejects(
    () => client.send({ command: "/interface/print" }),
    Error,
    "write EPIPE",
  );

  await assertRejects(
    () => client.send({ command: "/ip/address/print" }),
    Error,
    "write EPIPE",
  );
});
