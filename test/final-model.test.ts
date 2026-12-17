import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { test } from "node:test";
import { DictationController } from "../src/dictation-controller.js";
import { encodeWav, transcribeWithFinalModel } from "../src/final-model.js";
import { settingsForModel } from "../src/settings.js";
import { FakeMicrophone, fakeDictationService } from "./dictation-helper.js";
import { nextTurn } from "./helpers.js";

function readBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

async function withServer(
  handler: (request: IncomingMessage, response: ServerResponse, body: Buffer) => void,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = createServer((request, response) => {
    void readBody(request).then((body) => handler(request, response, body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  try {
    await run(`http://127.0.0.1:${address.port}/v1`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

test("encodeWav writes a 16 kHz mono 16-bit RIFF header", () => {
  const wav = encodeWav(Float32Array.of(0, 0.5, -0.5, 1));
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const ascii = (offset: number) => String.fromCharCode(...wav.slice(offset, offset + 4));
  assert.equal(ascii(0), "RIFF");
  assert.equal(ascii(8), "WAVE");
  assert.equal(ascii(12), "fmt ");
  assert.equal(ascii(36), "data");
  assert.equal(view.getUint16(20, true), 1);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), 8);
  assert.equal(view.getInt16(44, true), 0);
  assert.equal(view.getInt16(46, true), Math.round(0.5 * 32767));
  assert.equal(view.getInt16(48, true), Math.round(-0.5 * 32767));
  assert.equal(view.getInt16(50, true), 32767);
});

test("final model posts multipart audio and returns the remote text", async () => {
  let seenUrl = "";
  let seenAuth = "";
  let seenBody = "";
  await withServer(
    (request, response, body) => {
      seenUrl = request.url ?? "";
      seenAuth = String(request.headers.authorization ?? "");
      seenBody = body.toString("latin1");
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ text: "  remote words  " }));
    },
    async (baseUrl) => {
      const result = await transcribeWithFinalModel(
        { type: "openai-audio", baseUrl, model: "Systran/faster-whisper-large-v3", apiKey: "secret" },
        Float32Array.of(0.25, -0.25),
        { language: "en" },
      );
      assert.equal(result, "remote words");
    },
  );
  assert.equal(seenUrl, "/v1/audio/transcriptions");
  assert.equal(seenAuth, "Bearer secret");
  assert.match(seenBody, /Systran\/faster-whisper-large-v3/);
  assert.match(seenBody, /filename="audio\.wav"/);
  assert.match(seenBody, /RIFF/);
  assert.match(seenBody, /name="language"\r\n\r\nen/);
});

test("final model surfaces HTTP errors", async () => {
  await withServer(
    (_request, response) => {
      response.statusCode = 503;
      response.end("gpu busy");
    },
    async (baseUrl) => {
      await assert.rejects(
        transcribeWithFinalModel(
          { type: "openai-audio", baseUrl, model: "m" },
          Float32Array.of(0.1),
        ),
        /HTTP 503: gpu busy/,
      );
    },
  );
});

test("dictation uses the final model and releases the preview reservation", async () => {
  await withServer(
    (_request, response) => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ text: "high quality final" }));
    },
    async (baseUrl) => {
      const service = fakeDictationService();
      const mic = new FakeMicrophone();
      const controller = new DictationController(service, { openCapture: mic.open });
      const configured = {
        ...settingsForModel("parakeet-unified-en-0.6b", "/tmp/model", { shortcut: "ctrl+alt+z" }),
        finalModel: { type: "openai-audio" as const, baseUrl, model: "faster-whisper-large-v3" },
      };
      await controller.start(configured);
      mic.captures[0]!.feed(Float32Array.of(0.1, 0.2));
      mic.captures[0]!.pcm = Float32Array.of(0.1, 0.2);
      const result = await controller.stop();
      assert.equal(result?.text, "high quality final");
      assert.equal(service.reservations[0]!.submissions, 0);
      assert.equal(service.reservations[0]!.cancelled, 1);
      await controller.dispose();
    },
  );
});

test("dictation falls back to the local stream when the final model fails", async () => {
  await withServer(
    (_request, response) => {
      response.statusCode = 500;
      response.end("down");
    },
    async (baseUrl) => {
      const service = fakeDictationService();
      const mic = new FakeMicrophone();
      const controller = new DictationController(service, { openCapture: mic.open });
      const configured = {
        ...settingsForModel("parakeet-unified-en-0.6b", "/tmp/model", { shortcut: "ctrl+alt+z" }),
        finalModel: { type: "openai-audio" as const, baseUrl, model: "faster-whisper-large-v3" },
      };
      await controller.start(configured);
      const capture = mic.captures[0]!;
      capture.feed(Float32Array.of(0.1, 0.2));
      capture.pcm = Float32Array.of(0.1, 0.2);
      const stopping = controller.stop();
      await nextTurn();
      service.reservations[0]!.result.resolve("local fallback");
      const result = await stopping;
      assert.equal(result?.text, "local fallback");
      assert.equal(service.reservations[0]!.submissions, 1);
      await controller.dispose();
    },
  );
});
